const crypto = require('crypto');
const db = require('../config/db');
const zuelpayService = require('../services/zuelpayService');
const { verifyUserMpin } = require('../services/mpinService');
const NotificationService = require('../services/notificationService');

let giftSchemaReady = false;
const gcCache = {
  categories: null,
  catAt: 0,
  brandsByType: new Map()
};
const GC_CACHE_TTL = 20 * 60 * 1000;

async function ensureGiftCardSchema() {
  if (giftSchemaReady) return;
  try {
    await db.execute(`
      CREATE TABLE IF NOT EXISTS giftcard_orders (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        agent_id VARCHAR(40) NOT NULL UNIQUE,
        user_id BIGINT UNSIGNED NOT NULL,
        brand_code VARCHAR(40) NOT NULL,
        brand_name VARCHAR(150) NULL,
        amount DECIMAL(15,2) NOT NULL,
        receiver_name VARCHAR(150) NOT NULL,
        receiver_email VARCHAR(150) NOT NULL,
        receiver_mobile VARCHAR(20) NOT NULL,
        gift_message VARCHAR(255) NULL,
        status VARCHAR(20) NOT NULL DEFAULT 'pending',
        tlid VARCHAR(100) NULL,
        utr VARCHAR(100) NULL,
        voucher_card VARCHAR(150) NULL,
        voucher_pin VARCHAR(150) NULL,
        voucher_exp VARCHAR(80) NULL,
        failure_reason VARCHAR(255) NULL,
        transaction_id BIGINT UNSIGNED NULL,
        idempotency_key VARCHAR(80) NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_gc_user (user_id, created_at),
        INDEX idx_gc_idemp (user_id, idempotency_key)
      )
    `);
    giftSchemaReady = true;
  } catch (err) {
    console.warn('[GiftCardSchema] Warning:', err.message);
  }
}

function generateGiftAgentId() {
  const ts = Date.now().toString().slice(-10);
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `ZLPGC${ts}${rand}`;
}

async function refundGiftCardOrder({ orderId, reason, tlid = null, utr = null }) {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [orders] = await conn.execute(
      `SELECT id, user_id, agent_id, brand_code, brand_name, amount, status, transaction_id
       FROM giftcard_orders WHERE id = ? LIMIT 1 FOR UPDATE`,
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

      const refundDesc = `Auto-refund for failed Gift Card (${order.brand_name || order.brand_code}) (${order.agent_id})`;
      const [rTx] = await conn.execute(
        `INSERT INTO transactions (user_id, transaction_type, amount, status, description, created_at)
         VALUES (?, 'refund', ?, 'completed', ?, NOW())`,
        [order.user_id, amt, refundDesc.slice(0, 255)]
      );
      const [rLt] = await conn.execute(
        `INSERT INTO ledger_transactions (reference_type, reference_id, transaction_type, status, description, created_at)
         VALUES ('giftcard_refund', ?, 'wallet_credit', 'completed', ?, NOW())`,
        [rTx.insertId, refundDesc.slice(0, 255)]
      );
      await conn.execute(
        `INSERT INTO ledger_entries (ledger_transaction_id, wallet_id, entry_type, amount, created_at)
         VALUES (?, ?, 'credit', ?, NOW())`,
        [rLt.insertId, wallet.id, amt]
      );
    }

    await conn.execute(
      `UPDATE giftcard_orders
       SET status = 'failed', tlid = COALESCE(?, tlid), utr = COALESCE(?, utr), failure_reason = ?
       WHERE id = ?`,
      [tlid, utr, String(reason || 'Gift Card purchase failed').slice(0, 250), order.id]
    );
    if (order.transaction_id) {
      await conn.execute(`UPDATE transactions SET status = 'failed' WHERE id = ?`, [order.transaction_id]);
    }
    await conn.commit();
    return { refunded: true, amount: amt };
  } catch (err) {
    await conn.rollback().catch(() => {});
    console.error('[RefundGiftCardOrder] Error:', err.message);
    return { refunded: false };
  } finally {
    conn.release();
  }
}

exports.getCategories = async (req, res) => {
  try {
    if (gcCache.categories && (Date.now() - gcCache.catAt) < GC_CACHE_TTL) {
      return res.status(200).json({ success: true, source: 'zuelpay_cache', data: gcCache.categories });
    }
    const resp = await zuelpayService.getGiftCardCategories();
    if (!resp.ok) {
      return res.status(502).json({
        success: false,
        code: resp.code || 'ZUELPAY_GIFTCARD_CAT_ERROR',
        detectedIp: resp.detectedIp || null,
        message: resp.message,
        data: []
      });
    }
    gcCache.categories = resp.categories;
    gcCache.catAt = Date.now();
    return res.status(200).json({ success: true, source: 'zuelpay', data: resp.categories });
  } catch (err) {
    return res.status(err.status || 502).json({
      success: false,
      code: err.code,
      message: err.message || 'Unable to load Gift Card categories.'
    });
  }
};

exports.getBrands = async (req, res) => {
  try {
    const type = String(req.query?.type || 'ALL').trim() || 'ALL';
    const cached = gcCache.brandsByType.get(type);
    if (cached && (Date.now() - cached.at) < GC_CACHE_TTL) {
      return res.status(200).json({ success: true, source: 'zuelpay_cache', type, data: cached.brands });
    }
    const resp = await zuelpayService.getGiftCardBrands(type);
    if (!resp.ok) {
      return res.status(502).json({
        success: false,
        code: resp.code || 'ZUELPAY_GIFTCARD_BRANDS_ERROR',
        detectedIp: resp.detectedIp || null,
        message: resp.message,
        data: []
      });
    }
    gcCache.brandsByType.set(type, { brands: resp.brands, at: Date.now() });
    return res.status(200).json({ success: true, source: 'zuelpay', type: resp.type, data: resp.brands });
  } catch (err) {
    return res.status(err.status || 502).json({
      success: false,
      code: err.code,
      message: err.message || 'Unable to load Gift Card brands.'
    });
  }
};

exports.buyGiftCard = async (req, res) => {
  await ensureGiftCardSchema();
  const userId = req.user?.userId || req.user?.id;
  const {
    code,
    brandName = '',
    amount,
    receiverName,
    receiverEmail,
    receiverMobile,
    giftMessage = '',
    mpin,
    idempotencyKey = null
  } = req.body || {};

  const cleanCode = String(code || '').trim();
  const cleanAmount = parseFloat(amount);
  const cleanName = String(receiverName || '').trim();
  const cleanEmail = String(receiverEmail || '').trim();
  const cleanMobile = String(receiverMobile || '').replace(/\D/g, '').slice(-10);

  if (!userId) return res.status(401).json({ success: false, message: 'Unauthorized.' });
  if (!cleanCode) return res.status(400).json({ success: false, code: 'INVALID_CODE', message: 'Brand code is required.' });
  if (!cleanAmount || isNaN(cleanAmount) || cleanAmount < 1 || cleanAmount > 100000) {
    return res.status(400).json({ success: false, code: 'INVALID_AMOUNT', message: 'Enter a valid voucher amount between ₹1 and ₹1,00,000.' });
  }
  if (cleanName.length < 2) return res.status(400).json({ success: false, code: 'INVALID_NAME', message: 'Receiver full name is required.' });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return res.status(400).json({ success: false, code: 'INVALID_EMAIL', message: 'Valid receiver email is required for voucher delivery.' });
  }
  if (!/^[6-9]\d{9}$/.test(cleanMobile)) {
    return res.status(400).json({ success: false, code: 'INVALID_MOBILE', message: 'Valid 10-digit receiver mobile number is required.' });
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
        `SELECT * FROM giftcard_orders WHERE user_id = ? AND idempotency_key = ? LIMIT 1`,
        [userId, idempotencyKey]
      );
      if (existing.length > 0) {
        await conn.rollback();
        return res.status(200).json({
          success: existing[0].status !== 'failed',
          idempotentReplay: true,
          message: `Gift card order already ${existing[0].status}.`,
          data: existing[0]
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
    if (prevBal < cleanAmount) {
      await conn.rollback();
      return res.status(400).json({
        success: false,
        code: 'INSUFFICIENT_BALANCE',
        message: `Insufficient wallet balance (Available: ₹${prevBal.toFixed(2)}).`
      });
    }

    newBal = Number((prevBal - cleanAmount).toFixed(2));
    agentId = generateGiftAgentId();

    await conn.execute(`UPDATE wallets SET available_balance = ? WHERE id = ?`, [newBal, wallet.id]);

    const label = brandName || cleanCode;
    const desc = `Gift Card Purchase: ${label} for ${cleanName} (${agentId})`;
    const [txRes] = await conn.execute(
      `INSERT INTO transactions (user_id, transaction_type, amount, status, description, created_at)
       VALUES (?, 'giftcard', ?, 'pending', ?, NOW())`,
      [userId, cleanAmount, desc.slice(0, 255)]
    );
    txnId = txRes.insertId;

    const [ltRes] = await conn.execute(
      `INSERT INTO ledger_transactions (reference_type, reference_id, transaction_type, status, description, created_at)
       VALUES ('giftcard_purchase', ?, 'wallet_debit', 'completed', ?, NOW())`,
      [txnId, desc.slice(0, 255)]
    );
    await conn.execute(
      `INSERT INTO ledger_entries (ledger_transaction_id, wallet_id, entry_type, amount, created_at)
       VALUES (?, ?, 'debit', ?, NOW())`,
      [ltRes.insertId, wallet.id, cleanAmount]
    );

    const [ordRes] = await conn.execute(
      `INSERT INTO giftcard_orders
       (agent_id, user_id, brand_code, brand_name, amount, receiver_name, receiver_email, receiver_mobile,
        gift_message, status, transaction_id, idempotency_key)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
      [agentId, userId, cleanCode, label, cleanAmount, cleanName, cleanEmail, cleanMobile, String(giftMessage || '').slice(0, 250), txnId, idempotencyKey]
    );
    orderId = ordRes.insertId;

    await conn.commit();
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    console.error('[GiftCard] Debit error:', err);
    return res.status(500).json({ success: false, message: 'Failed to initialize gift card order.' });
  } finally {
    if (conn) conn.release();
  }

  const result = await zuelpayService.buyGiftCardVoucher({
    code: cleanCode,
    agentId,
    amount: cleanAmount,
    receiverName: cleanName,
    receiverEmail: cleanEmail,
    receiverMobile: cleanMobile,
    giftMessage
  });

  if (result.outcome === 'SUCCESS') {
    const voucher = result.voucher || {};
    await db.execute(
      `UPDATE giftcard_orders
       SET status = 'success',
           tlid = COALESCE(?, tlid),
           utr = COALESCE(?, utr),
           voucher_card = ?,
           voucher_pin = ?,
           voucher_exp = ?
       WHERE id = ?`,
      [result.tlid || null, result.utr || null, voucher.card || result.utr || null, voucher.pin || null, voucher.exp || null, orderId]
    ).catch(() => {});
    await db.execute(`UPDATE transactions SET status = 'completed' WHERE id = ?`, [txnId]).catch(() => {});
    NotificationService.notify({
      userId,
      title: 'Gift Voucher Purchased',
      message: `₹${cleanAmount.toFixed(2)} ${result.biller || brandName || cleanCode} voucher issued for ${cleanName}.`,
      category: 'payment',
      type: 'success'
    }).catch(() => {});

    return res.status(200).json({
      success: true,
      status: 'SUCCESS',
      message: result.message || 'Gift Card voucher purchased successfully.',
      data: {
        orderId,
        agentId,
        transactionId: txnId,
        tlid: result.tlid,
        utr: result.utr,
        biller: result.biller || brandName || cleanCode,
        amount: cleanAmount,
        voucher,
        availableBalance: newBal
      }
    });
  }

  if (result.outcome === 'PENDING') {
    await db.execute(
      `UPDATE giftcard_orders SET tlid = COALESCE(?, tlid), utr = COALESCE(?, utr) WHERE id = ?`,
      [result.tlid || null, result.utr || null, orderId]
    ).catch(() => {});

    return res.status(202).json({
      success: true,
      status: 'PENDING',
      message: result.message || 'Gift Card order queued for issuance.',
      data: {
        orderId,
        agentId,
        transactionId: txnId,
        tlid: result.tlid,
        utr: result.utr,
        biller: result.biller || brandName || cleanCode,
        amount: cleanAmount,
        availableBalance: newBal
      }
    });
  }

  const refund = await refundGiftCardOrder({
    orderId,
    reason: result.message,
    tlid: result.tlid,
    utr: result.utr
  });

  return res.status(result.code === 'ZUELPAY_IP_NOT_WHITELISTED' ? 502 : 400).json({
    success: false,
    status: 'FAILED',
    code: result.code || 'ZUELPAY_GIFTCARD_FAILED',
    detectedIp: result.detectedIp || null,
    refunded: refund.refunded,
    message: result.message || 'Gift Card purchase failed.',
    data: { orderId, agentId, refunded: refund.refunded }
  });
};

exports.getOrders = async (req, res) => {
  await ensureGiftCardSchema();
  const userId = req.user?.userId || req.user?.id;
  try {
    const [rows] = await db.execute(
      `SELECT id, agent_id, brand_code, brand_name, amount, receiver_name, receiver_email, receiver_mobile,
              gift_message, status, tlid, utr, voucher_card, voucher_pin, voucher_exp, failure_reason, created_at
       FROM giftcard_orders
       WHERE user_id = ?
       ORDER BY created_at DESC
       LIMIT 30`,
      [userId]
    );
    return res.status(200).json({ success: true, count: rows.length, data: rows });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to load gift card orders.' });
  }
};

exports.refundGiftCardOrder = refundGiftCardOrder;
exports.ensureGiftCardSchema = ensureGiftCardSchema;
