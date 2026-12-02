const crypto = require('crypto');
const db = require('../config/db');
const zuelpayService = require('../services/zuelpayService');
const { debitWalletWithMpin, refundOrderSafely } = require('../services/walletTxnHelper');
const NotificationService = require('../services/notificationService');

let dgSchemaReady = false;

async function ensureDigiGoldSchema() {
  if (dgSchemaReady) return;
  try {
    await db.execute(`
      CREATE TABLE IF NOT EXISTS digigold_accounts (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        user_id BIGINT UNSIGNED NOT NULL UNIQUE,
        customer_id VARCHAR(64) NOT NULL,
        customer_name VARCHAR(150) NULL,
        bank_id VARCHAR(64) NULL,
        bank_account_masked VARCHAR(40) NULL,
        bank_ifsc VARCHAR(20) NULL,
        bank_name VARCHAR(120) NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      )
    `);
    await db.execute(`
      CREATE TABLE IF NOT EXISTS digigold_orders (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        agent_id VARCHAR(40) NOT NULL UNIQUE,
        user_id BIGINT UNSIGNED NOT NULL,
        order_type VARCHAR(15) NOT NULL,
        customer_id VARCHAR(64) NOT NULL,
        block_id VARCHAR(40) NULL,
        quantity_grams VARCHAR(30) NULL,
        amount DECIMAL(15,2) NOT NULL,
        gst_amount DECIMAL(15,2) NULL,
        status VARCHAR(20) NOT NULL DEFAULT 'pending',
        tlid VARCHAR(100) NULL,
        utr VARCHAR(100) NULL,
        failure_reason VARCHAR(255) NULL,
        transaction_id BIGINT UNSIGNED NULL,
        idempotency_key VARCHAR(80) NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_dg_user (user_id, created_at),
        INDEX idx_dg_idemp (user_id, idempotency_key)
      )
    `);
    dgSchemaReady = true;
  } catch (err) {
    console.warn('[DigiGoldSchema] Warning:', err.message);
  }
}

function generateMerchantOrderId(prefix = 'ZLPDG') {
  return `${prefix}${Date.now().toString().slice(-10)}${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
}

exports.getLiveRate = async (req, res) => {
  try {
    const resp = await zuelpayService.getDigiGoldLiveRate();
    if (!resp.ok) {
      return res.status(502).json({ success: false, code: resp.code, detectedIp: resp.detectedIp || null, message: resp.message });
    }
    return res.status(200).json({ success: true, data: resp });
  } catch (err) {
    return res.status(err.status || 502).json({ success: false, code: err.code, message: err.message });
  }
};

exports.getMyAccount = async (req, res) => {
  await ensureDigiGoldSchema();
  const userId = req.user?.userId || req.user?.id;
  try {
    const [accRows] = await db.execute('SELECT * FROM digigold_accounts WHERE user_id = ? LIMIT 1', [userId]);
    const account = accRows[0] || null;
    let providerProfile = null;
    if (account?.customer_id) {
      const cusResp = await zuelpayService.getDigiGoldCustomer({ customerId: account.customer_id }).catch(() => null);
      if (cusResp?.ok) providerProfile = cusResp;
    }
    const [orders] = await db.execute(
      `SELECT id, agent_id, order_type, quantity_grams, amount, gst_amount, status, tlid, utr, failure_reason, created_at
       FROM digigold_orders
       WHERE user_id = ?
       ORDER BY created_at DESC
       LIMIT 25`,
      [userId]
    );
    const [uRows] = await db.execute('SELECT full_name, phone, email FROM users WHERE id = ? LIMIT 1', [userId]).catch(() => [[]]);
    return res.status(200).json({
      success: true,
      data: {
        account,
        providerProfile,
        orders,
        prefill: uRows[0] ? { name: uRows[0].full_name, mobile: uRows[0].phone, email: uRows[0].email } : {}
      }
    });
  } catch {
    return res.status(500).json({ success: false, message: 'Failed to load Digital Gold account.' });
  }
};

exports.registerCustomer = async (req, res) => {
  await ensureDigiGoldSchema();
  const userId = req.user?.userId || req.user?.id;
  const { customerName, customerPan, customerAadhaar, customerMobile, customerEmail, customerAddress = 'India' } = req.body || {};

  if (!customerName || String(customerName).trim().length < 2) {
    return res.status(400).json({ success: false, message: 'Customer full name is required.' });
  }
  if (!/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/.test(String(customerPan || '').trim().toUpperCase())) {
    return res.status(400).json({ success: false, message: 'Valid 10-character PAN is required.' });
  }
  if (!/^\d{12}$/.test(String(customerAadhaar || '').replace(/\D/g, ''))) {
    return res.status(400).json({ success: false, message: 'Valid 12-digit Aadhaar number is required.' });
  }
  if (!/^[6-9]\d{9}$/.test(String(customerMobile || '').replace(/\D/g, '').slice(-10))) {
    return res.status(400).json({ success: false, message: 'Valid 10-digit mobile number is required.' });
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(customerEmail || '').trim())) {
    return res.status(400).json({ success: false, message: 'Valid email is required.' });
  }

  try {
    const resp = await zuelpayService.addDigiGoldCustomer({
      customerName,
      customerPan,
      customerAadhaar,
      customerMobile,
      customerEmail,
      customerAddress
    });
    if (!resp.ok || !resp.customerId) {
      return res.status(502).json({ success: false, code: resp.code, detectedIp: resp.detectedIp || null, message: resp.message });
    }
    await db.execute(
      `INSERT INTO digigold_accounts (user_id, customer_id, customer_name)
       VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE customer_id = VALUES(customer_id), customer_name = VALUES(customer_name)`,
      [userId, resp.customerId, String(customerName).trim()]
    );
    return res.status(200).json({ success: true, message: resp.message, data: { customerId: resp.customerId } });
  } catch (err) {
    return res.status(err.status || 502).json({ success: false, code: err.code, message: err.message });
  }
};

exports.calculateRate = async (req, res) => {
  const { goldRate, type = 'buy', amount } = req.body || {};
  const amt = parseFloat(amount);
  if (!goldRate || !amt || amt <= 0) {
    return res.status(400).json({ success: false, message: 'Valid goldRate and amount are required.' });
  }
  try {
    const resp = await zuelpayService.calculateDigiGoldRate({ goldRate, type, amount: amt });
    if (!resp.ok) {
      return res.status(502).json({ success: false, code: resp.code, detectedIp: resp.detectedIp || null, message: resp.message });
    }
    return res.status(200).json({ success: true, data: resp });
  } catch (err) {
    return res.status(err.status || 502).json({ success: false, code: err.code, message: err.message });
  }
};

exports.buyGold = async (req, res) => {
  await ensureDigiGoldSchema();
  const userId = req.user?.userId || req.user?.id;
  const { customerId: bodyCusId, blockId, amount, mpin, idempotencyKey } = req.body || {};
  const payAmt = parseFloat(amount);

  if (!payAmt || isNaN(payAmt) || payAmt < 10 || payAmt > 200000) {
    return res.status(400).json({ success: false, code: 'INVALID_AMOUNT', message: 'Gold purchase amount must be between ₹10 and ₹2,00,000.' });
  }

  let customerId = bodyCusId ? String(bodyCusId).trim() : '';
  if (!customerId) {
    const [accRows] = await db.execute('SELECT customer_id FROM digigold_accounts WHERE user_id = ? LIMIT 1', [userId]);
    customerId = accRows[0]?.customer_id || '';
  }
  if (!customerId) {
    return res.status(400).json({ success: false, code: 'NO_DIGIGOLD_ACCOUNT', message: 'Please register your Digital Gold KYC profile first.' });
  }
  if (!blockId) {
    return res.status(400).json({ success: false, code: 'MISSING_BLOCK_ID', message: 'Live rate blockId is required. Refresh live gold rate.' });
  }

  const merchantOrderId = generateMerchantOrderId('ZLPDGB');
  let debit;
  try {
    debit = await debitWalletWithMpin({
      userId,
      amount: payAmt,
      mpin,
      txnType: 'investment',
      ledgerRefType: 'digigold_buy',
      description: `24K Digital Gold Purchase (${merchantOrderId})`,
      idempotencyTable: 'digigold_orders',
      idempotencyKey
    });
    if (debit.idempotentReplay) {
      return res.status(200).json({ success: debit.existingRow.status !== 'failed', idempotentReplay: true, data: debit.existingRow });
    }
  } catch (err) {
    return res.status(err.status || 400).json(err);
  }

  const [ordRes] = await db.execute(
    `INSERT INTO digigold_orders (agent_id, user_id, order_type, customer_id, block_id, amount, status, transaction_id, idempotency_key)
     VALUES (?, ?, 'BUY', ?, ?, ?, 'pending', ?, ?)`,
    [merchantOrderId, userId, customerId, String(blockId), payAmt, debit.txnId, idempotencyKey || null]
  );
  const orderId = ordRes.insertId;

  const result = await zuelpayService.buyDigiGold({ customerId, blockId, merchantOrderId, amount: payAmt });
  if (result.outcome === 'SUCCESS') {
    const gstAmt = result.rates?.total_gst ? Number(result.rates.total_gst) : null;
    await db.execute(
      `UPDATE digigold_orders SET status = 'success', tlid = ?, quantity_grams = ?, gst_amount = ? WHERE id = ?`,
      [result.tlid || null, String(result.quantity || '0'), gstAmt, orderId]
    ).catch(() => {});
    await db.execute(`UPDATE transactions SET status = 'completed' WHERE id = ?`, [debit.txnId]).catch(() => {});
    NotificationService.notify({
      userId,
      title: 'Digital Gold Purchased',
      message: `Bought ${result.quantity}g of 24K Digital Gold for ₹${payAmt.toFixed(2)}.`,
      category: 'wealth',
      type: 'success'
    }).catch(() => {});
    return res.status(200).json({
      success: true,
      status: 'SUCCESS',
      message: result.message,
      data: {
        orderId,
        merchantOrderId,
        tlid: result.tlid,
        quantityGrams: result.quantity,
        rates: result.rates,
        amount: payAmt,
        availableBalance: debit.availableBalance
      }
    });
  }

  if (result.outcome === 'PENDING') {
    await db.execute(`UPDATE digigold_orders SET tlid = COALESCE(?, tlid) WHERE id = ?`, [result.tlid || null, orderId]).catch(() => {});
    return res.status(202).json({ success: true, status: 'PENDING', message: result.message, data: { orderId, merchantOrderId, tlid: result.tlid, availableBalance: debit.availableBalance } });
  }

  const refund = await refundOrderSafely({
    tableName: 'digigold_orders',
    orderId,
    ledgerRefType: 'digigold_refund',
    refundDescription: `Auto-refund failed Digital Gold purchase (${merchantOrderId})`,
    reason: result.message,
    tlid: result.tlid
  });
  return res.status(result.code === 'ZUELPAY_IP_NOT_WHITELISTED' ? 502 : 400).json({
    success: false,
    status: 'FAILED',
    code: result.code,
    detectedIp: result.detectedIp || null,
    refunded: refund.refunded,
    message: result.message
  });
};

exports.addBankAccount = async (req, res) => {
  await ensureDigiGoldSchema();
  const userId = req.user?.userId || req.user?.id;
  const { customerId: bodyCusId, bankAccount, bankIfsc } = req.body || {};

  const cleanAcc = String(bankAccount || '').replace(/\D/g, '');
  const cleanIfsc = String(bankIfsc || '').trim().toUpperCase();
  if (!/^\d{9,18}$/.test(cleanAcc)) {
    return res.status(400).json({ success: false, message: 'Valid bank account number (9-18 digits) is required.' });
  }
  if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(cleanIfsc)) {
    return res.status(400).json({ success: false, message: 'Valid 11-character IFSC code is required.' });
  }

  let customerId = bodyCusId ? String(bodyCusId).trim() : '';
  if (!customerId) {
    const [accRows] = await db.execute('SELECT customer_id FROM digigold_accounts WHERE user_id = ? LIMIT 1', [userId]);
    customerId = accRows[0]?.customer_id || '';
  }
  if (!customerId) {
    return res.status(400).json({ success: false, message: 'Register your Digital Gold KYC profile before adding a bank account.' });
  }

  try {
    const resp = await zuelpayService.addDigiGoldBank({ customerId, bankAccount: cleanAcc, bankIfsc: cleanIfsc });
    if (!resp.ok || !resp.bankId) {
      return res.status(502).json({ success: false, code: resp.code, detectedIp: resp.detectedIp || null, message: resp.message });
    }
    const maskedAcc = `XXXX${cleanAcc.slice(-4)}`;
    await db.execute(
      `UPDATE digigold_accounts SET bank_id = ?, bank_account_masked = ?, bank_ifsc = ?, bank_name = ? WHERE user_id = ?`,
      [resp.bankId, maskedAcc, cleanIfsc, resp.bankName || null, userId]
    );
    return res.status(200).json({
      success: true,
      message: resp.message,
      data: { bankId: resp.bankId, bankName: resp.bankName, bankIfsc: cleanIfsc, bankAccountMasked: maskedAcc }
    });
  } catch (err) {
    return res.status(err.status || 502).json({ success: false, code: err.code, message: err.message });
  }
};

exports.sellGold = async (req, res) => {
  await ensureDigiGoldSchema();
  const userId = req.user?.userId || req.user?.id;
  const { customerId: bodyCusId, blockId, quantity, bankId: bodyBankId, mpin } = req.body || {};
  const qty = parseFloat(quantity);

  if (!qty || isNaN(qty) || qty < 0.0001) {
    return res.status(400).json({ success: false, code: 'INVALID_QUANTITY', message: 'Enter a valid gold quantity in grams to sell.' });
  }
  if (!blockId) {
    return res.status(400).json({ success: false, code: 'MISSING_BLOCK_ID', message: 'Live rate blockId is required. Refresh live gold rate.' });
  }

  // Verify user MPIN before selling gold assets
  const bcrypt = require('bcryptjs');
  const cleanMpin = String(mpin || '').trim();
  if (!/^\d{4,6}$/.test(cleanMpin)) {
    return res.status(400).json({ success: false, code: 'MPIN_REQUIRED', message: 'Enter your 4-6 digit MPIN to sell Digital Gold.' });
  }
  const [uRows] = await db.execute('SELECT mpin_hash FROM users WHERE id = ? LIMIT 1', [userId]);
  if (!uRows.length || !uRows[0].mpin_hash || !(await bcrypt.compare(cleanMpin, uRows[0].mpin_hash))) {
    return res.status(401).json({ success: false, code: 'INVALID_MPIN', message: 'Incorrect MPIN.' });
  }

  const [accRows] = await db.execute('SELECT customer_id, bank_id FROM digigold_accounts WHERE user_id = ? LIMIT 1', [userId]);
  const customerId = bodyCusId || accRows[0]?.customer_id || '';
  const bankId = bodyBankId || accRows[0]?.bank_id || '';
  if (!customerId) return res.status(400).json({ success: false, message: 'Digital Gold profile not found.' });
  if (!bankId) return res.status(400).json({ success: false, message: 'Link a bank account first to receive Digital Gold sale payout.' });

  const merchantOrderId = generateMerchantOrderId('ZLPDGS');
  const result = await zuelpayService.sellDigiGold({ customerId, blockId, merchantOrderId, quantity: qty, bankId });

  await db.execute(
    `INSERT INTO digigold_orders (agent_id, user_id, order_type, customer_id, block_id, quantity_grams, amount, status, tlid, utr, failure_reason)
     VALUES (?, ?, 'SELL', ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      merchantOrderId,
      userId,
      customerId,
      String(blockId),
      String(result.quantity || qty),
      Number(result.amount || 0),
      result.outcome === 'SUCCESS' ? 'success' : result.outcome === 'FAILED' ? 'failed' : 'pending',
      result.tlid || null,
      result.bankUtr || null,
      result.outcome === 'FAILED' ? result.message : null
    ]
  ).catch(() => {});

  if (result.outcome === 'SUCCESS') {
    NotificationService.notify({
      userId,
      title: 'Digital Gold Sold',
      message: `Sold ${result.quantity}g Digital Gold for ₹${Number(result.amount || 0).toFixed(2)}. Bank UTR: ${result.bankUtr || merchantOrderId}`,
      category: 'wealth',
      type: 'success'
    }).catch(() => {});
    return res.status(200).json({ success: true, status: 'SUCCESS', message: result.message, data: result });
  }
  if (result.outcome === 'PENDING') {
    return res.status(202).json({ success: true, status: 'PENDING', message: result.message, data: result });
  }
  return res.status(result.code === 'ZUELPAY_IP_NOT_WHITELISTED' ? 502 : 400).json({
    success: false,
    status: 'FAILED',
    code: result.code,
    detectedIp: result.detectedIp || null,
    message: result.message
  });
};

exports.ensureDigiGoldSchema = ensureDigiGoldSchema;
