const crypto = require('crypto');
const db = require('../config/db');
const zuelpayService = require('../services/zuelpayService');
const { verifyUserMpin } = require('../services/mpinService');
const NotificationService = require('../services/notificationService');

let payoutSchemaReady = false;

async function ensurePayoutSchema() {
  if (payoutSchemaReady) return;
  try {
    await db.execute(`
      CREATE TABLE IF NOT EXISTS payout_orders (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        agent_id VARCHAR(40) NOT NULL UNIQUE,
        user_id BIGINT UNSIGNED NOT NULL,
        payout_type VARCHAR(20) NOT NULL,
        recipient_vpa VARCHAR(150) NULL,
        account_number VARCHAR(40) NULL,
        account_name VARCHAR(150) NULL,
        ifsc_code VARCHAR(20) NULL,
        mobile VARCHAR(20) NULL,
        amount DECIMAL(15,2) NOT NULL,
        status VARCHAR(20) NOT NULL DEFAULT 'pending',
        tlid VARCHAR(100) NULL,
        utr VARCHAR(100) NULL,
        failure_reason VARCHAR(255) NULL,
        transaction_id BIGINT UNSIGNED NULL,
        idempotency_key VARCHAR(80) NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_payout_user (user_id, created_at),
        INDEX idx_payout_idemp (user_id, idempotency_key)
      )
    `);
    payoutSchemaReady = true;
  } catch (err) {
    console.warn('[PayoutSchema] Warning:', err.message);
  }
}

function generateAgentId(prefix = 'ZLP') {
  const ts = Date.now().toString().slice(-10);
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `${prefix}${ts}${rand}`; // 19 chars (within ZuelPay 5-28 limit)
}

async function refundPayoutOrder({ orderId, reason, tlid = null, utr = null }) {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [orders] = await conn.execute(
      `SELECT id, user_id, agent_id, amount, status, transaction_id, payout_type, recipient_vpa, account_number
       FROM payout_orders WHERE id = ? LIMIT 1 FOR UPDATE`,
      [orderId]
    );
    if (!orders.length) {
      await conn.rollback();
      return { refunded: false };
    }
    const order = orders[0];
    if (order.status === 'failed' || order.status === 'success') {
      await conn.rollback();
      return { refunded: false, alreadyFinalized: true };
    }

    const amt = Number(order.amount || 0);
    const [wallets] = await conn.execute(
      `SELECT id, available_balance FROM wallets WHERE user_id = ? LIMIT 1 FOR UPDATE`,
      [order.user_id]
    );

    if (wallets.length > 0 && amt > 0) {
      const wallet = wallets[0];
      await conn.execute(`UPDATE wallets SET available_balance = available_balance + ? WHERE id = ?`, [amt, wallet.id]);

      const refundDesc = `Auto-refund for failed ${order.payout_type} payout (${order.agent_id})`;
      const [rTx] = await conn.execute(
        `INSERT INTO transactions (user_id, transaction_type, amount, status, description, created_at)
         VALUES (?, 'refund', ?, 'completed', ?, NOW())`,
        [order.user_id, amt, refundDesc.slice(0, 255)]
      );
      const [rLt] = await conn.execute(
        `INSERT INTO ledger_transactions (reference_type, reference_id, transaction_type, status, description, created_at)
         VALUES ('payout_refund', ?, 'wallet_credit', 'completed', ?, NOW())`,
        [rTx.insertId, refundDesc.slice(0, 255)]
      );
      await conn.execute(
        `INSERT INTO ledger_entries (ledger_transaction_id, wallet_id, entry_type, amount, created_at)
         VALUES (?, ?, 'credit', ?, NOW())`,
        [rLt.insertId, wallet.id, amt]
      );
    }

    await conn.execute(
      `UPDATE payout_orders
       SET status = 'failed',
           tlid = COALESCE(?, tlid),
           utr = COALESCE(?, utr),
           failure_reason = ?
       WHERE id = ?`,
      [tlid, utr, String(reason || 'Payout failed').slice(0, 250), order.id]
    );

    if (order.transaction_id) {
      await conn.execute(`UPDATE transactions SET status = 'failed' WHERE id = ?`, [order.transaction_id]);
    }

    await conn.commit();
    return { refunded: true, amount: amt };
  } catch (err) {
    await conn.rollback().catch(() => {});
    console.error('[RefundPayoutOrder] Error:', err.message);
    return { refunded: false };
  } finally {
    conn.release();
  }
}

async function finalizeSuccessPayout({ orderId, tlid = null, utr = null, transactionId = null }) {
  await db.execute(
    `UPDATE payout_orders
     SET status = 'success',
         tlid = COALESCE(?, tlid),
         utr = COALESCE(?, utr)
     WHERE id = ? AND status = 'pending'`,
    [tlid, utr, orderId]
  );
  if (transactionId) {
    await db.execute(`UPDATE transactions SET status = 'completed' WHERE id = ?`, [transactionId]).catch(() => {});
  }
}

/**
 * POST /api/payout/upi
 * Execute live UPI Payout via ZuelPay POST https://api.zuelpay.in/finance/upi/payment
 */
exports.initiateUpiPayout = async (req, res) => {
  await ensurePayoutSchema();
  const userId = req.user?.userId || req.user?.id;
  const vpa = String(req.body?.vpa || req.body?.recipient || '').trim().toLowerCase();
  const mobile = String(req.body?.mobile || '').replace(/\D/g, '').slice(-10);
  const accountName = String(req.body?.accountName || req.body?.account_name || 'Beneficiary').trim().slice(0, 100);
  const amount = parseFloat(req.body?.amount);
  const mpin = req.body?.mpin;
  const idempotencyKey = req.body?.idempotencyKey ? String(req.body.idempotencyKey).trim().slice(0, 80) : null;

  if (!userId) return res.status(401).json({ success: false, message: 'Unauthorized.' });
  if (!/^[a-z0-9._-]{2,}@[a-z0-9]{2,}$/i.test(vpa)) {
    return res.status(400).json({ success: false, code: 'INVALID_VPA', message: 'Please enter a valid UPI VPA (e.g., name@okicici).' });
  }
  if (!amount || isNaN(amount) || amount < 1 || amount > 100000) {
    return res.status(400).json({ success: false, code: 'INVALID_AMOUNT', message: 'Enter a valid payout amount between ₹1 and ₹1,00,000.' });
  }

  // Fallback mobile from user account if caller didn't pass one
  let effectiveMobile = /^[6-9]\d{9}$/.test(mobile) ? mobile : '';
  if (!effectiveMobile) {
    const [uRows] = await db.execute('SELECT phone FROM users WHERE id = ? LIMIT 1', [userId]).catch(() => [[]]);
    const userPhone = String(uRows[0]?.phone || '').replace(/\D/g, '').slice(-10);
    if (/^[6-9]\d{9}$/.test(userPhone)) effectiveMobile = userPhone;
  }
  if (!/^[6-9]\d{9}$/.test(effectiveMobile)) {
    return res.status(400).json({ success: false, code: 'INVALID_MOBILE', message: 'A valid 10-digit customer mobile number is required for UPI payout.' });
  }

  let conn;
  let orderId;
  let agentId;
  let txnId;
  let newBal = 0;

  try {
    conn = await db.getConnection();
    await conn.beginTransaction();

    if (idempotencyKey) {
      const [existing] = await conn.execute(
        `SELECT * FROM payout_orders WHERE user_id = ? AND idempotency_key = ? LIMIT 1`,
        [userId, idempotencyKey]
      );
      if (existing.length > 0) {
        await conn.rollback();
        const row = existing[0];
        return res.status(200).json({
          success: row.status !== 'failed',
          idempotentReplay: true,
          message: `Payout already ${row.status}.`,
          data: row
        });
      }
    }

    const mpinCheck = await verifyUserMpin(userId, mpin, conn);
    if (!mpinCheck.ok) {
      await conn.rollback();
      return res.status(mpinCheck.status).json({
        success: false,
        code: mpinCheck.code,
        isLocked: Boolean(mpinCheck.isLocked),
        remainingSeconds: mpinCheck.remainingSeconds || 0,
        remainingAttempts: mpinCheck.remainingAttempts,
        message: mpinCheck.message
      });
    }

    const [wallets] = await conn.execute(
      `SELECT id, available_balance FROM wallets WHERE user_id = ? LIMIT 1 FOR UPDATE`,
      [userId]
    );
    if (!wallets.length) {
      await conn.rollback();
      return res.status(404).json({ success: false, message: 'Wallet not found.' });
    }
    const wallet = wallets[0];
    const prevBal = Number(wallet.available_balance || 0);
    if (prevBal < amount) {
      await conn.rollback();
      return res.status(400).json({
        success: false,
        code: 'INSUFFICIENT_BALANCE',
        message: `Insufficient wallet balance (Available: ₹${prevBal.toFixed(2)}).`
      });
    }

    newBal = Number((prevBal - amount).toFixed(2));
    agentId = generateAgentId('ZLPUPI');

    await conn.execute(`UPDATE wallets SET available_balance = ? WHERE id = ?`, [newBal, wallet.id]);

    const desc = `ZuelPay UPI Payout to ${vpa} (${agentId})`;
    const [txRes] = await conn.execute(
      `INSERT INTO transactions (user_id, transaction_type, amount, status, description, created_at)
       VALUES (?, 'transfer', ?, 'pending', ?, NOW())`,
      [userId, amount, desc.slice(0, 255)]
    );
    txnId = txRes.insertId;

    const [ltRes] = await conn.execute(
      `INSERT INTO ledger_transactions (reference_type, reference_id, transaction_type, status, description, created_at)
       VALUES ('upi_payout', ?, 'wallet_debit', 'completed', ?, NOW())`,
      [txnId, desc.slice(0, 255)]
    );
    await conn.execute(
      `INSERT INTO ledger_entries (ledger_transaction_id, wallet_id, entry_type, amount, created_at)
       VALUES (?, ?, 'debit', ?, NOW())`,
      [ltRes.insertId, wallet.id, amount]
    );

    const [orderRes] = await conn.execute(
      `INSERT INTO payout_orders (agent_id, user_id, payout_type, recipient_vpa, account_name, mobile, amount, status, transaction_id, idempotency_key)
       VALUES (?, ?, 'UPI', ?, ?, ?, ?, 'pending', ?, ?)`,
      [agentId, userId, vpa, accountName, effectiveMobile, amount, txnId, idempotencyKey]
    );
    orderId = orderRes.insertId;

    await conn.commit();
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    console.error('[UpiPayout] Debit error:', err);
    return res.status(500).json({ success: false, message: 'Failed to initialize UPI payout.' });
  } finally {
    if (conn) conn.release();
  }

  // Call ZuelPay API outside DB lock (single attempt, never auto-retry!)
  const result = await zuelpayService.executeUpiPayout({
    vpa,
    mobile: effectiveMobile,
    accountName,
    agentId,
    amount
  });

  if (result.outcome === 'SUCCESS') {
    await finalizeSuccessPayout({ orderId, tlid: result.tlid, utr: result.utr, transactionId: txnId });
    NotificationService.notify({
      userId,
      title: 'UPI Payout Successful',
      message: `₹${amount.toFixed(2)} sent to ${vpa} via ZuelPay UPI Payout. UTR: ${result.utr || agentId}`,
      category: 'wallet',
      type: 'success'
    }).catch(() => {});

    return res.status(200).json({
      success: true,
      status: 'SUCCESS',
      message: result.message || `₹${amount.toFixed(2)} sent to ${vpa}.`,
      data: {
        orderId,
        agentId,
        transactionId: txnId,
        transactionCode: `TXN${txnId}`,
        tlid: result.tlid,
        utrNumber: result.utr,
        recipient: vpa,
        recipientIdentifier: vpa,
        recipientName: accountName,
        transferType: 'ZuelPay UPI Payout',
        paymentSource: 'ApnaPay Wallet → ZuelPay UPI',
        transferredAmount: amount,
        totalDebit: amount,
        availableBalance: newBal,
        formattedBalance: `₹${newBal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
        status: 'SUCCESS',
        referenceNumber: agentId,
        timestamp: new Date().toISOString()
      }
    });
  }

  if (result.outcome === 'PENDING') {
    await db.execute(
      `UPDATE payout_orders SET tlid = COALESCE(?, tlid), utr = COALESCE(?, utr) WHERE id = ?`,
      [result.tlid || null, result.utr || null, orderId]
    ).catch(() => {});

    return res.status(202).json({
      success: true,
      status: 'PENDING',
      message: result.message || 'UPI payout is queued with bank/NPCI. Use Check Status to refresh.',
      data: {
        orderId,
        agentId,
        transactionId: txnId,
        transactionCode: `TXN${txnId}`,
        tlid: result.tlid,
        utrNumber: result.utr,
        recipient: vpa,
        recipientIdentifier: vpa,
        recipientName: accountName,
        transferType: 'ZuelPay UPI Payout',
        paymentSource: 'ApnaPay Wallet → ZuelPay UPI',
        transferredAmount: amount,
        totalDebit: amount,
        availableBalance: newBal,
        formattedBalance: `₹${newBal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
        status: 'PENDING',
        referenceNumber: agentId,
        timestamp: new Date().toISOString()
      }
    });
  }

  // Guaranteed failure -> Safe single atomic refund
  const refundInfo = await refundPayoutOrder({
    orderId,
    reason: result.message,
    tlid: result.tlid,
    utr: result.utr
  });

  return res.status(result.code === 'ZUELPAY_IP_NOT_WHITELISTED' ? 502 : 400).json({
    success: false,
    status: 'FAILED',
    code: result.code || 'ZUELPAY_UPI_PAYOUT_FAILED',
    detectedIp: result.detectedIp || null,
    refunded: refundInfo.refunded,
    message: result.message || 'UPI payout failed by provider.',
    data: {
      orderId,
      agentId,
      transactionId: txnId,
      tlid: result.tlid,
      status: 'FAILED',
      refunded: refundInfo.refunded,
      failureReason: result.message,
      referenceNumber: agentId
    }
  });
};

/**
 * POST /api/payout/bank
 * Execute live Bank IMPS/NEFT Payout via ZuelPay POST https://api.zuelpay.in/finance/payout/payment
 */
exports.initiateBankPayout = async (req, res) => {
  await ensurePayoutSchema();
  const userId = req.user?.userId || req.user?.id;
  const account = String(req.body?.account || req.body?.accountNumber || '').trim();
  const accountName = String(req.body?.accountName || req.body?.account_name || '').trim().slice(0, 120);
  const ifsc = String(req.body?.ifsc || '').trim().toUpperCase();
  const paymentType = String(req.body?.paymentType || req.body?.payment_type || 'IMPS').trim().toUpperCase() === 'NEFT' ? 'NEFT' : 'IMPS';
  const remark = String(req.body?.remark || 'ApnaPay Bank Payout').trim().slice(0, 60);
  const amount = parseFloat(req.body?.amount);
  const mpin = req.body?.mpin;
  const idempotencyKey = req.body?.idempotencyKey ? String(req.body.idempotencyKey).trim().slice(0, 80) : null;

  if (!userId) return res.status(401).json({ success: false, message: 'Unauthorized.' });
  if (!/^\d{9,18}$/.test(account)) {
    return res.status(400).json({ success: false, code: 'INVALID_ACCOUNT', message: 'Please enter a valid 9 to 18 digit bank account number.' });
  }
  if (accountName.length < 2) {
    return res.status(400).json({ success: false, code: 'INVALID_NAME', message: 'Beneficiary account holder name is required.' });
  }
  if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) {
    return res.status(400).json({ success: false, code: 'INVALID_IFSC', message: 'Please enter a valid 11-character IFSC code (e.g., SBIN0010538).' });
  }
  if (!amount || isNaN(amount) || amount < 1 || amount > 200000) {
    return res.status(400).json({ success: false, code: 'INVALID_AMOUNT', message: 'Enter a valid payout amount between ₹1 and ₹2,00,000.' });
  }

  let email = String(req.body?.email || '').trim();
  let mobile = String(req.body?.mobile || '').replace(/\D/g, '').slice(-10);
  if (!email || !/^[6-9]\d{9}$/.test(mobile)) {
    const [uRows] = await db.execute('SELECT email, phone FROM users WHERE id = ? LIMIT 1', [userId]).catch(() => [[]]);
    if (!email) email = uRows[0]?.email || 'customer@apnapay.in';
    if (!/^[6-9]\d{9}$/.test(mobile)) mobile = String(uRows[0]?.phone || '').replace(/\D/g, '').slice(-10);
  }
  if (!/^[6-9]\d{9}$/.test(mobile)) {
    return res.status(400).json({ success: false, code: 'INVALID_MOBILE', message: 'A valid 10-digit mobile number is required for bank payout.' });
  }

  const maskedAccount = account.length > 4 ? `XXXX${account.slice(-4)}` : account;
  let conn;
  let orderId;
  let agentId;
  let txnId;
  let newBal = 0;

  try {
    conn = await db.getConnection();
    await conn.beginTransaction();

    if (idempotencyKey) {
      const [existing] = await conn.execute(
        `SELECT * FROM payout_orders WHERE user_id = ? AND idempotency_key = ? LIMIT 1`,
        [userId, idempotencyKey]
      );
      if (existing.length > 0) {
        await conn.rollback();
        const row = existing[0];
        return res.status(200).json({
          success: row.status !== 'failed',
          idempotentReplay: true,
          message: `Payout already ${row.status}.`,
          data: row
        });
      }
    }

    const mpinCheck = await verifyUserMpin(userId, mpin, conn);
    if (!mpinCheck.ok) {
      await conn.rollback();
      return res.status(mpinCheck.status).json({
        success: false,
        code: mpinCheck.code,
        isLocked: Boolean(mpinCheck.isLocked),
        remainingSeconds: mpinCheck.remainingSeconds || 0,
        remainingAttempts: mpinCheck.remainingAttempts,
        message: mpinCheck.message
      });
    }

    const [wallets] = await conn.execute(
      `SELECT id, available_balance FROM wallets WHERE user_id = ? LIMIT 1 FOR UPDATE`,
      [userId]
    );
    if (!wallets.length) {
      await conn.rollback();
      return res.status(404).json({ success: false, message: 'Wallet not found.' });
    }
    const wallet = wallets[0];
    const prevBal = Number(wallet.available_balance || 0);
    if (prevBal < amount) {
      await conn.rollback();
      return res.status(400).json({
        success: false,
        code: 'INSUFFICIENT_BALANCE',
        message: `Insufficient wallet balance (Available: ₹${prevBal.toFixed(2)}).`
      });
    }

    newBal = Number((prevBal - amount).toFixed(2));
    agentId = generateAgentId('ZLPBNK');

    await conn.execute(`UPDATE wallets SET available_balance = ? WHERE id = ?`, [newBal, wallet.id]);

    const desc = `ZuelPay ${paymentType} Bank Payout to ${accountName} (${maskedAccount}, ${ifsc}) (${agentId})`;
    const [txRes] = await conn.execute(
      `INSERT INTO transactions (user_id, transaction_type, amount, status, description, created_at)
       VALUES (?, 'transfer', ?, 'pending', ?, NOW())`,
      [userId, amount, desc.slice(0, 255)]
    );
    txnId = txRes.insertId;

    const [ltRes] = await conn.execute(
      `INSERT INTO ledger_transactions (reference_type, reference_id, transaction_type, status, description, created_at)
       VALUES ('bank_payout', ?, 'wallet_debit', 'completed', ?, NOW())`,
      [txnId, desc.slice(0, 255)]
    );
    await conn.execute(
      `INSERT INTO ledger_entries (ledger_transaction_id, wallet_id, entry_type, amount, created_at)
       VALUES (?, ?, 'debit', ?, NOW())`,
      [ltRes.insertId, wallet.id, amount]
    );

    const [orderRes] = await conn.execute(
      `INSERT INTO payout_orders (agent_id, user_id, payout_type, account_number, account_name, ifsc_code, mobile, amount, status, transaction_id, idempotency_key)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
      [agentId, userId, paymentType, maskedAccount, accountName, ifsc, mobile, amount, txnId, idempotencyKey]
    );
    orderId = orderRes.insertId;

    await conn.commit();
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    console.error('[BankPayout] Debit error:', err);
    return res.status(500).json({ success: false, message: 'Failed to initialize bank payout.' });
  } finally {
    if (conn) conn.release();
  }

  const result = await zuelpayService.executeBankPayout({
    account,
    accountName,
    ifsc,
    amount,
    mobile,
    email,
    agentId,
    paymentType,
    remark
  });

  if (result.outcome === 'SUCCESS') {
    await finalizeSuccessPayout({ orderId, tlid: result.tlid, utr: result.utr, transactionId: txnId });
    return res.status(200).json({
      success: true,
      status: 'SUCCESS',
      message: result.message || `₹${amount.toFixed(2)} sent via ${paymentType}.`,
      data: {
        orderId,
        agentId,
        transactionId: txnId,
        transactionCode: `TXN${txnId}`,
        tlid: result.tlid,
        utrNumber: result.utr,
        recipient: `${accountName} (${maskedAccount})`,
        recipientIdentifier: `${maskedAccount} / ${ifsc}`,
        recipientName: accountName,
        transferType: `ZuelPay ${paymentType} Bank Payout`,
        paymentSource: `ApnaPay Wallet → Bank ${paymentType}`,
        transferredAmount: amount,
        totalDebit: amount,
        availableBalance: newBal,
        formattedBalance: `₹${newBal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
        status: 'SUCCESS',
        referenceNumber: agentId,
        timestamp: new Date().toISOString()
      }
    });
  }

  if (result.outcome === 'PENDING') {
    await db.execute(
      `UPDATE payout_orders SET tlid = COALESCE(?, tlid), utr = COALESCE(?, utr) WHERE id = ?`,
      [result.tlid || null, result.utr || null, orderId]
    ).catch(() => {});

    return res.status(202).json({
      success: true,
      status: 'PENDING',
      message: result.message || `${paymentType} payout is queued. Check status shortly.`,
      data: {
        orderId,
        agentId,
        transactionId: txnId,
        transactionCode: `TXN${txnId}`,
        tlid: result.tlid,
        utrNumber: result.utr,
        recipient: `${accountName} (${maskedAccount})`,
        recipientIdentifier: `${maskedAccount} / ${ifsc}`,
        recipientName: accountName,
        transferType: `ZuelPay ${paymentType} Bank Payout`,
        paymentSource: `ApnaPay Wallet → Bank ${paymentType}`,
        transferredAmount: amount,
        totalDebit: amount,
        availableBalance: newBal,
        formattedBalance: `₹${newBal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
        status: 'PENDING',
        referenceNumber: agentId,
        timestamp: new Date().toISOString()
      }
    });
  }

  const refundInfo = await refundPayoutOrder({
    orderId,
    reason: result.message,
    tlid: result.tlid,
    utr: result.utr
  });

  return res.status(result.code === 'ZUELPAY_IP_NOT_WHITELISTED' ? 502 : 400).json({
    success: false,
    status: 'FAILED',
    code: result.code || 'ZUELPAY_BANK_PAYOUT_FAILED',
    detectedIp: result.detectedIp || null,
    refunded: refundInfo.refunded,
    message: result.message || 'Bank payout failed by provider.',
    data: {
      orderId,
      agentId,
      transactionId: txnId,
      tlid: result.tlid,
      status: 'FAILED',
      refunded: refundInfo.refunded,
      failureReason: result.message,
      referenceNumber: agentId
    }
  });
};

async function handleStatusQuery(req, res, type = 'UPI') {
  await ensurePayoutSchema();
  const userId = req.user?.userId || req.user?.id;
  const agentId = req.query?.agent_id ? String(req.query.agent_id).trim() : '';
  const tlid = req.query?.tlid ? String(req.query.tlid).trim() : '';

  if (!agentId && !tlid) {
    return res.status(400).json({
      success: false,
      message: 'Please provide agent_id or tlid query parameter.'
    });
  }

  // Enforce ownership if matching order exists in DB
  let matchedOrder = null;
  const [orders] = await db.execute(
    `SELECT * FROM payout_orders WHERE (agent_id = ? OR tlid = ?) LIMIT 1`,
    [agentId || '__none__', tlid || '__none__']
  ).catch(() => [[]]);

  if (orders.length > 0) {
    if (Number(orders[0].user_id) !== Number(userId)) {
      return res.status(403).json({ success: false, message: 'Not authorized to inspect this payout order.' });
    }
    matchedOrder = orders[0];
  }

  try {
    const providerStatus = type === 'BANK'
      ? await zuelpayService.getBankPayoutStatus({ agentId: agentId || matchedOrder?.agent_id, tlid: tlid || matchedOrder?.tlid })
      : await zuelpayService.getUpiPayoutStatus({ agentId: agentId || matchedOrder?.agent_id, tlid: tlid || matchedOrder?.tlid });

    if (!providerStatus.ok && providerStatus.code) {
      return res.status(502).json({
        success: false,
        code: providerStatus.code,
        detectedIp: providerStatus.detectedIp || null,
        message: providerStatus.message,
        data: matchedOrder ? { localStatus: matchedOrder.status, agentId: matchedOrder.agent_id } : null
      });
    }

    if (matchedOrder && matchedOrder.status === 'pending') {
      if (providerStatus.status === 'SUCCESS') {
        await finalizeSuccessPayout({
          orderId: matchedOrder.id,
          tlid: providerStatus.tlid,
          utr: providerStatus.utr,
          transactionId: matchedOrder.transaction_id
        });
      } else if (providerStatus.status === 'FAILED') {
        await refundPayoutOrder({
          orderId: matchedOrder.id,
          reason: providerStatus.message || 'Payout failed during status check',
          tlid: providerStatus.tlid,
          utr: providerStatus.utr
        });
      }
    }

    return res.status(200).json({
      success: true,
      data: providerStatus
    });
  } catch (err) {
    return res.status(err.status || 502).json({
      success: false,
      code: err.code || 'PAYOUT_STATUS_ERROR',
      message: err.message || 'Unable to verify payout status.'
    });
  }
}

exports.checkUpiStatus = (req, res) => handleStatusQuery(req, res, 'UPI');
exports.checkBankStatus = (req, res) => handleStatusQuery(req, res, 'BANK');

exports.getPayoutHistory = async (req, res) => {
  await ensurePayoutSchema();
  const userId = req.user?.userId || req.user?.id;
  try {
    const [rows] = await db.execute(
      `SELECT id, agent_id, payout_type, recipient_vpa, account_number, account_name, ifsc_code,
              amount, status, tlid, utr, failure_reason, transaction_id, created_at
       FROM payout_orders
       WHERE user_id = ?
       ORDER BY created_at DESC
       LIMIT 30`,
      [userId]
    );
    return res.status(200).json({ success: true, count: rows.length, data: rows });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to load payout history.' });
  }
};

exports.refundPayoutOrder = refundPayoutOrder;
exports.finalizeSuccessPayout = finalizeSuccessPayout;
exports.ensurePayoutSchema = ensurePayoutSchema;
