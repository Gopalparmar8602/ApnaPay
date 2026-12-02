const crypto = require('crypto');
const db = require('../config/db');
const zuelpayService = require('../services/zuelpayService');
const { debitWalletWithMpin, refundOrderSafely } = require('../services/walletTxnHelper');
const NotificationService = require('../services/notificationService');

let ccSchemaReady = false;
let ccBillersCache = { data: null, at: 0 };

async function ensureCreditCardSchema() {
  if (ccSchemaReady) return;
  try {
    await db.execute(`
      CREATE TABLE IF NOT EXISTS credit_card_orders (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        agent_id VARCHAR(40) NOT NULL UNIQUE,
        user_id BIGINT UNSIGNED NOT NULL,
        order_type VARCHAR(30) NOT NULL,
        biller_code VARCHAR(40) NULL,
        biller_name VARCHAR(150) NULL,
        card_last4 VARCHAR(10) NULL,
        account_masked VARCHAR(40) NULL,
        ifsc_code VARCHAR(20) NULL,
        amount DECIMAL(15,2) NOT NULL,
        status VARCHAR(20) NOT NULL DEFAULT 'pending',
        tlid VARCHAR(100) NULL,
        utr VARCHAR(100) NULL,
        refid VARCHAR(120) NULL,
        link_url VARCHAR(255) NULL,
        failure_reason VARCHAR(255) NULL,
        transaction_id BIGINT UNSIGNED NULL,
        idempotency_key VARCHAR(80) NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_cc_user (user_id, created_at),
        INDEX idx_cc_idemp (user_id, idempotency_key)
      )
    `);
    ccSchemaReady = true;
  } catch (err) {
    console.warn('[CreditCardSchema] Warning:', err.message);
  }
}

function generateAgentId(prefix = 'ZLPCC') {
  return `${prefix}${Date.now().toString().slice(-10)}${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

function validateCardHolderPII({ customerName, customerPan, customerAadhaar, customerMobile, customerEmail }) {
  if (!customerName || String(customerName).trim().length < 2) {
    return 'Customer full name is required.';
  }
  if (!/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/.test(String(customerPan || '').trim().toUpperCase())) {
    return 'Valid 10-character PAN number is required (e.g., ABCDE1234F).';
  }
  if (!/^\d{12}$/.test(String(customerAadhaar || '').replace(/\D/g, ''))) {
    return 'Valid 12-digit Aadhaar number is required.';
  }
  if (!/^[6-9]\d{9}$/.test(String(customerMobile || '').replace(/\D/g, '').slice(-10))) {
    return 'Valid 10-digit customer mobile number is required.';
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(customerEmail || '').trim())) {
    return 'Valid customer email is required.';
  }
  return null;
}

// ---------- CREDIT CARD BILL APIs ----------

exports.getBillers = async (req, res) => {
  try {
    if (ccBillersCache.data && (Date.now() - ccBillersCache.at) < 30 * 60 * 1000) {
      return res.status(200).json({ success: true, source: 'zuelpay_cache', data: ccBillersCache.data });
    }
    const resp = await zuelpayService.getCreditCardBillers();
    if (!resp.ok) {
      return res.status(502).json({ success: false, code: resp.code, detectedIp: resp.detectedIp || null, message: resp.message, data: [] });
    }
    ccBillersCache = { data: resp.billers, at: Date.now() };
    return res.status(200).json({ success: true, source: 'zuelpay', data: resp.billers });
  } catch (err) {
    return res.status(err.status || 502).json({ success: false, code: err.code, message: err.message });
  }
};

exports.fetchBill = async (req, res) => {
  const {
    code,
    cardNumber,
    registeredMobile,
    customerName,
    customerPan,
    customerAadhaar,
    customerMobile,
    customerEmail
  } = req.body || {};

  if (!code) return res.status(400).json({ success: false, message: 'Credit card biller code is required.' });
  const last4 = String(cardNumber || '').replace(/\D/g, '').slice(-4);
  if (!/^\d{4}$/.test(last4)) return res.status(400).json({ success: false, message: 'Enter the last 4 digits of your Credit Card.' });
  if (!/^[6-9]\d{9}$/.test(String(registeredMobile || '').replace(/\D/g, '').slice(-10))) {
    return res.status(400).json({ success: false, message: 'Enter a valid 10-digit card registered mobile number.' });
  }
  const piiErr = validateCardHolderPII({ customerName, customerPan, customerAadhaar, customerMobile, customerEmail });
  if (piiErr) return res.status(400).json({ success: false, message: piiErr });

  try {
    const agentId = generateAgentId('ZLPCCF');
    const resp = await zuelpayService.fetchCreditCardBill({
      code,
      agentId,
      cardNumber: last4,
      registeredMobile,
      customerName,
      customerPan,
      customerAadhaar,
      customerMobile,
      customerEmail
    });
    if (!resp.ok) {
      return res.status(502).json({ success: false, code: resp.code, detectedIp: resp.detectedIp || null, message: resp.message });
    }
    return res.status(200).json({ success: true, data: { ...resp, agentId, cardLast4: last4 } });
  } catch (err) {
    return res.status(err.status || 502).json({ success: false, code: err.code, message: err.message });
  }
};

exports.payBill = async (req, res) => {
  await ensureCreditCardSchema();
  const userId = req.user?.userId || req.user?.id;
  const {
    code,
    billerName = '',
    cardNumber,
    registeredMobile,
    customerName,
    customerPan,
    customerAadhaar,
    customerMobile,
    customerEmail,
    refid = '',
    amount,
    mpin,
    idempotencyKey
  } = req.body || {};

  const last4 = String(cardNumber || '').replace(/\D/g, '').slice(-4);
  const payAmt = parseFloat(amount);
  if (!code || !/^\d{4}$/.test(last4)) {
    return res.status(400).json({ success: false, message: 'Valid biller code and card last 4 digits are required.' });
  }
  if (!payAmt || isNaN(payAmt) || payAmt < 10 || payAmt > 200000) {
    return res.status(400).json({ success: false, message: 'Enter a valid credit card bill amount between ₹10 and ₹2,00,000.' });
  }
  const piiErr = validateCardHolderPII({ customerName, customerPan, customerAadhaar, customerMobile, customerEmail });
  if (piiErr) return res.status(400).json({ success: false, message: piiErr });

  const agentId = generateAgentId('ZLPCCB');
  let debit;
  try {
    debit = await debitWalletWithMpin({
      userId,
      amount: payAmt,
      mpin,
      txnType: 'bill_payment',
      ledgerRefType: 'credit_card_bill',
      description: `Credit Card Bill ${billerName || code} (XX${last4}) (${agentId})`,
      idempotencyTable: 'credit_card_orders',
      idempotencyKey
    });
    if (debit.idempotentReplay) {
      return res.status(200).json({ success: debit.existingRow.status !== 'failed', idempotentReplay: true, data: debit.existingRow });
    }
  } catch (err) {
    return res.status(err.status || 400).json(err);
  }

  const [ordRes] = await db.execute(
    `INSERT INTO credit_card_orders
     (agent_id, user_id, order_type, biller_code, biller_name, card_last4, amount, status, refid, transaction_id, idempotency_key)
     VALUES (?, ?, 'CC_BILL', ?, ?, ?, ?, 'pending', ?, ?, ?)`,
    [agentId, userId, code, billerName || code, last4, payAmt, refid || null, debit.txnId, idempotencyKey || null]
  );
  const orderId = ordRes.insertId;

  const result = await zuelpayService.payCreditCardBill({
    code,
    agentId,
    cardNumber: last4,
    registeredMobile,
    customerName,
    customerPan,
    customerAadhaar,
    customerMobile,
    customerEmail,
    refid,
    amount: payAmt
  });

  if (result.outcome === 'SUCCESS') {
    await db.execute(
      `UPDATE credit_card_orders SET status = 'success', tlid = ?, utr = ? WHERE id = ?`,
      [result.tlid || null, result.utr || null, orderId]
    ).catch(() => {});
    await db.execute(`UPDATE transactions SET status = 'completed' WHERE id = ?`, [debit.txnId]).catch(() => {});
    NotificationService.notify({
      userId,
      title: 'Credit Card Bill Paid',
      message: `₹${payAmt.toFixed(2)} paid to ${result.biller || billerName || code} (XX${last4}). Ref: ${result.utr || agentId}`,
      category: 'payment',
      type: 'success'
    }).catch(() => {});
    return res.status(200).json({
      success: true,
      status: 'SUCCESS',
      message: result.message,
      data: { orderId, agentId, tlid: result.tlid, utr: result.utr, biller: result.biller || billerName || code, amount: payAmt, availableBalance: debit.availableBalance }
    });
  }

  if (result.outcome === 'PENDING') {
    await db.execute(`UPDATE credit_card_orders SET tlid = COALESCE(?, tlid) WHERE id = ?`, [result.tlid || null, orderId]).catch(() => {});
    return res.status(202).json({ success: true, status: 'PENDING', message: result.message, data: { orderId, agentId, tlid: result.tlid, availableBalance: debit.availableBalance } });
  }

  const refund = await refundOrderSafely({
    tableName: 'credit_card_orders',
    orderId,
    ledgerRefType: 'cc_bill_refund',
    refundDescription: `Auto-refund failed CC Bill XX${last4} (${agentId})`,
    reason: result.message,
    tlid: result.tlid,
    utr: result.utr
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

// ---------- CREDIT CARD TO BANK APIs ----------

exports.createPaymentLink = async (req, res) => {
  await ensureCreditCardSchema();
  const userId = req.user?.userId || req.user?.id;
  const { customerName, customerMobile, customerEmail, customerPan, customerAadhaar, amount, pgType = 'OPENMONEY' } = req.body || {};

  const amt = parseFloat(amount);
  if (!amt || isNaN(amt) || amt < 10 || amt > 200000) {
    return res.status(400).json({ success: false, message: 'Enter a valid amount between ₹10 and ₹2,00,000.' });
  }
  const piiErr = validateCardHolderPII({ customerName, customerPan, customerAadhaar, customerMobile, customerEmail });
  if (piiErr) return res.status(400).json({ success: false, message: piiErr });

  try {
    const resp = await zuelpayService.createCreditCardLink({
      customerName,
      customerMobile,
      customerEmail,
      customerPan,
      customerAadhaar,
      amount: amt,
      pgType
    });
    if (!resp.ok) {
      return res.status(502).json({ success: false, code: resp.code, detectedIp: resp.detectedIp || null, message: resp.message });
    }
    const agentId = generateAgentId('ZLPLNK');
    await db.execute(
      `INSERT INTO credit_card_orders (agent_id, user_id, order_type, biller_name, amount, status, tlid, link_url)
       VALUES (?, ?, 'CC_TO_BANK_LINK', ?, ?, 'pending', ?, ?)`,
      [agentId, userId, String(pgType).toUpperCase(), amt, resp.tlid || null, resp.linkUrl || null]
    ).catch(() => {});
    return res.status(200).json({ success: true, data: { ...resp, agentId } });
  } catch (err) {
    return res.status(err.status || 502).json({ success: false, code: err.code, message: err.message });
  }
};

exports.payoutToBank = async (req, res) => {
  await ensureCreditCardSchema();
  const userId = req.user?.userId || req.user?.id;
  const { account, accountName, ifsc, email, mobile, amount, remark = 'Credit Card to Bank', paymentType = 'IMPS', mpin, idempotencyKey } = req.body || {};

  const cleanAcc = String(account || '').replace(/\D/g, '');
  const cleanIfsc = String(ifsc || '').trim().toUpperCase();
  const cleanMobile = String(mobile || '').replace(/\D/g, '').slice(-10);
  const payAmt = parseFloat(amount);

  if (!/^\d{9,18}$/.test(cleanAcc)) return res.status(400).json({ success: false, code: 'INVALID_ACCOUNT', message: 'Valid bank account number is required.' });
  if (!accountName || String(accountName).trim().length < 2) return res.status(400).json({ success: false, code: 'INVALID_NAME', message: 'Beneficiary name is required.' });
  if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(cleanIfsc)) return res.status(400).json({ success: false, code: 'INVALID_IFSC', message: 'Valid 11-char IFSC is required.' });
  if (!/^[6-9]\d{9}$/.test(cleanMobile)) return res.status(400).json({ success: false, code: 'INVALID_MOBILE', message: 'Valid 10-digit mobile is required.' });
  if (!payAmt || isNaN(payAmt) || payAmt < 1 || payAmt > 200000) {
    return res.status(400).json({ success: false, code: 'INVALID_AMOUNT', message: 'Valid payout amount between ₹1 and ₹2,00,000 is required.' });
  }

  const maskedAcc = `XXXX${cleanAcc.slice(-4)}`;
  const agentId = generateAgentId('ZLPC2B');
  let debit;
  try {
    debit = await debitWalletWithMpin({
      userId,
      amount: payAmt,
      mpin,
      txnType: 'transfer',
      ledgerRefType: 'cc_to_bank_payout',
      description: `CC-to-Bank ${paymentType} Payout to ${accountName} (${maskedAcc}) (${agentId})`,
      idempotencyTable: 'credit_card_orders',
      idempotencyKey
    });
    if (debit.idempotentReplay) {
      return res.status(200).json({ success: debit.existingRow.status !== 'failed', idempotentReplay: true, data: debit.existingRow });
    }
  } catch (err) {
    return res.status(err.status || 400).json(err);
  }

  const [ordRes] = await db.execute(
    `INSERT INTO credit_card_orders
     (agent_id, user_id, order_type, biller_name, account_masked, ifsc_code, amount, status, transaction_id, idempotency_key)
     VALUES (?, ?, 'CC_TO_BANK_PAYOUT', ?, ?, ?, ?, 'pending', ?, ?)`,
    [agentId, userId, accountName, maskedAcc, cleanIfsc, payAmt, debit.txnId, idempotencyKey || null]
  );
  const orderId = ordRes.insertId;

  const result = await zuelpayService.executeCreditToBankPayout({
    account: cleanAcc,
    accountName,
    agentId,
    amount: payAmt,
    ifsc: cleanIfsc,
    email: email || 'customer@apnapay.in',
    mobile: cleanMobile,
    remark,
    paymentType
  });

  if (result.outcome === 'SUCCESS') {
    await db.execute(
      `UPDATE credit_card_orders SET status = 'success', tlid = ?, utr = ? WHERE id = ?`,
      [result.tlid || null, result.utr || null, orderId]
    ).catch(() => {});
    await db.execute(`UPDATE transactions SET status = 'completed' WHERE id = ?`, [debit.txnId]).catch(() => {});
    return res.status(200).json({
      success: true,
      status: 'SUCCESS',
      message: result.message,
      data: { orderId, agentId, tlid: result.tlid, utr: result.utr, amount: payAmt, availableBalance: debit.availableBalance }
    });
  }

  if (result.outcome === 'PENDING') {
    await db.execute(`UPDATE credit_card_orders SET tlid = COALESCE(?, tlid) WHERE id = ?`, [result.tlid || null, orderId]).catch(() => {});
    return res.status(202).json({ success: true, status: 'PENDING', message: result.message, data: { orderId, agentId, tlid: result.tlid, availableBalance: debit.availableBalance } });
  }

  const refund = await refundOrderSafely({
    tableName: 'credit_card_orders',
    orderId,
    ledgerRefType: 'cc_to_bank_refund',
    refundDescription: `Auto-refund failed CC-to-Bank payout (${agentId})`,
    reason: result.message,
    tlid: result.tlid,
    utr: result.utr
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

exports.getCreditToBankBalance = async (req, res) => {
  try {
    const resp = await zuelpayService.getCreditToBankBalance({ agentId: req.query?.agent_id, tlid: req.query?.tlid });
    if (!resp.ok) {
      return res.status(502).json({ success: false, code: resp.code, detectedIp: resp.detectedIp || null, message: resp.message });
    }
    return res.status(200).json({ success: true, data: { balance: resp.balance } });
  } catch (err) {
    return res.status(err.status || 502).json({ success: false, code: err.code, message: err.message });
  }
};

exports.getCreditToBankStatus = async (req, res) => {
  await ensureCreditCardSchema();
  const userId = req.user?.userId || req.user?.id;
  const agentId = req.query?.agent_id ? String(req.query.agent_id).trim() : '';
  const tlid = req.query?.tlid ? String(req.query.tlid).trim() : '';
  if (!agentId && !tlid) {
    return res.status(400).json({ success: false, message: 'Provide agent_id or tlid query parameter.' });
  }
  try {
    const [orders] = await db.execute(
      `SELECT * FROM credit_card_orders WHERE user_id = ? AND (agent_id = ? OR tlid = ?) LIMIT 1`,
      [userId, agentId || '__none__', tlid || '__none__']
    ).catch(() => [[]]);
    const resp = await zuelpayService.getCreditToBankStatus({ agentId, tlid });
    if (!resp.ok && resp.code) {
      return res.status(502).json({ success: false, code: resp.code, detectedIp: resp.detectedIp || null, message: resp.message });
    }
    if (orders.length && orders[0].status === 'pending') {
      if (resp.status === 'SUCCESS') {
        await db.execute(`UPDATE credit_card_orders SET status = 'success', tlid = COALESCE(?, tlid), utr = COALESCE(?, utr) WHERE id = ?`, [resp.tlid, resp.utr, orders[0].id]);
        if (orders[0].transaction_id) await db.execute(`UPDATE transactions SET status = 'completed' WHERE id = ?`, [orders[0].transaction_id]);
      } else if (resp.status === 'FAILED') {
        await refundOrderSafely({
          tableName: 'credit_card_orders',
          orderId: orders[0].id,
          ledgerRefType: 'cc_to_bank_refund',
          refundDescription: `Auto-refund failed CC-to-Bank payout (${orders[0].agent_id})`,
          reason: resp.message,
          tlid: resp.tlid,
          utr: resp.utr
        });
      }
    }
    return res.status(200).json({ success: true, data: resp });
  } catch (err) {
    return res.status(err.status || 502).json({ success: false, code: err.code, message: err.message });
  }
};

exports.getOrders = async (req, res) => {
  await ensureCreditCardSchema();
  const userId = req.user?.userId || req.user?.id;
  try {
    const [rows] = await db.execute(
      `SELECT id, agent_id, order_type, biller_code, biller_name, card_last4, account_masked, ifsc_code,
              amount, status, tlid, utr, link_url, failure_reason, created_at
       FROM credit_card_orders
       WHERE user_id = ?
       ORDER BY created_at DESC
       LIMIT 30`,
      [userId]
    );
    return res.status(200).json({ success: true, count: rows.length, data: rows });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to load credit card orders.' });
  }
};

exports.ensureCreditCardSchema = ensureCreditCardSchema;
