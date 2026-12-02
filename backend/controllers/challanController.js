const crypto = require('crypto');
const db = require('../config/db');
const zuelpayService = require('../services/zuelpayService');
const { debitWalletWithMpin, refundOrderSafely } = require('../services/walletTxnHelper');
const NotificationService = require('../services/notificationService');

let challanSchemaReady = false;

async function ensureChallanSchema() {
  if (challanSchemaReady) return;
  try {
    await db.execute(`
      CREATE TABLE IF NOT EXISTS traffic_challan_orders (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        agent_id VARCHAR(40) NOT NULL UNIQUE,
        user_id BIGINT UNSIGNED NOT NULL,
        rc_number VARCHAR(30) NOT NULL,
        challan_number VARCHAR(80) NOT NULL,
        biller_code VARCHAR(30) NULL,
        amount DECIMAL(15,2) NOT NULL,
        status VARCHAR(20) NOT NULL DEFAULT 'pending',
        tlid VARCHAR(100) NULL,
        utr VARCHAR(100) NULL,
        failure_reason VARCHAR(255) NULL,
        transaction_id BIGINT UNSIGNED NULL,
        idempotency_key VARCHAR(80) NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_chl_user (user_id, created_at),
        INDEX idx_chl_idemp (user_id, idempotency_key)
      )
    `);
    challanSchemaReady = true;
  } catch (err) {
    console.warn('[ChallanSchema] Warning:', err.message);
  }
}

function generateAgentId() {
  return `ZLPCHL${Date.now().toString().slice(-10)}${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

exports.getRcDetails = async (req, res) => {
  const rcNumber = String(req.body?.rcNumber || req.body?.id_number || '').trim().toUpperCase().replace(/\s+/g, '');
  if (!rcNumber || rcNumber.length < 5) {
    return res.status(400).json({ success: false, message: 'Valid vehicle registration (RC) number is required.' });
  }
  try {
    const resp = await zuelpayService.fetchRcDetails({ idNumber: rcNumber });
    if (!resp.ok) {
      return res.status(502).json({ success: false, code: resp.code, detectedIp: resp.detectedIp || null, message: resp.message });
    }
    return res.status(200).json({ success: true, data: resp.data });
  } catch (err) {
    return res.status(err.status || 502).json({ success: false, code: err.code, message: err.message });
  }
};

exports.fetchChallans = async (req, res) => {
  const { rcNumber, chassisNumber, engineNumber } = req.body || {};
  const cleanRc = String(rcNumber || '').trim().toUpperCase().replace(/\s+/g, '');
  if (!cleanRc || !chassisNumber || !engineNumber) {
    return res.status(400).json({ success: false, message: 'RC number, Chassis number, and Engine number are required to fetch challans.' });
  }
  try {
    const resp = await zuelpayService.fetchTrafficChallans({
      rcNumber: cleanRc,
      chassisNumber,
      engineNumber
    });
    if (!resp.ok) {
      return res.status(502).json({ success: false, code: resp.code, detectedIp: resp.detectedIp || null, message: resp.message, data: [] });
    }
    return res.status(200).json({ success: true, clientId: resp.clientId, data: resp.challans });
  } catch (err) {
    return res.status(err.status || 502).json({ success: false, code: err.code, message: err.message });
  }
};

exports.payChallan = async (req, res) => {
  await ensureChallanSchema();
  const userId = req.user?.userId || req.user?.id;
  const {
    code = 'FHDF',
    rcNumber,
    mobile,
    challanNumber,
    amount,
    remark = 'Traffic E Challan Fine',
    mpin,
    idempotencyKey
  } = req.body || {};

  const cleanRc = String(rcNumber || '').trim().toUpperCase().replace(/\s+/g, '');
  const cleanChallan = String(challanNumber || '').trim();
  const cleanMobile = String(mobile || '').replace(/\D/g, '').slice(-10);
  const payAmt = parseFloat(amount);

  if (!cleanRc || !cleanChallan) {
    return res.status(400).json({ success: false, code: 'MISSING_CHALLAN', message: 'Vehicle RC number and Challan number are required.' });
  }
  if (!/^[6-9]\d{9}$/.test(cleanMobile)) {
    return res.status(400).json({ success: false, code: 'INVALID_MOBILE', message: 'Valid 10-digit mobile number is required.' });
  }
  if (!payAmt || isNaN(payAmt) || payAmt < 1 || payAmt > 200000) {
    return res.status(400).json({ success: false, code: 'INVALID_AMOUNT', message: 'Valid challan fine amount between ₹1 and ₹2,00,000 is required.' });
  }

  const agentId = generateAgentId();
  let debit;
  try {
    debit = await debitWalletWithMpin({
      userId,
      amount: payAmt,
      mpin,
      txnType: 'bill_payment',
      ledgerRefType: 'traffic_challan',
      description: `Traffic E-Challan ${cleanChallan} (${cleanRc}) (${agentId})`,
      idempotencyTable: 'traffic_challan_orders',
      idempotencyKey
    });
    if (debit.idempotentReplay) {
      return res.status(200).json({ success: debit.existingRow.status !== 'failed', idempotentReplay: true, data: debit.existingRow });
    }
  } catch (err) {
    return res.status(err.status || 400).json(err);
  }

  const [ordRes] = await db.execute(
    `INSERT INTO traffic_challan_orders
     (agent_id, user_id, rc_number, challan_number, biller_code, amount, status, transaction_id, idempotency_key)
     VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
    [agentId, userId, cleanRc, cleanChallan, String(code || 'FHDF'), payAmt, debit.txnId, idempotencyKey || null]
  );
  const orderId = ordRes.insertId;

  const result = await zuelpayService.payTrafficChallan({
    code,
    agentId,
    paramPrimary: cleanRc,
    optional1: cleanMobile,
    amount: payAmt,
    remark,
    challanNumber: cleanChallan
  });

  if (result.outcome === 'SUCCESS') {
    await db.execute(
      `UPDATE traffic_challan_orders SET status = 'success', tlid = ?, utr = ? WHERE id = ?`,
      [result.tlid || null, result.utr || null, orderId]
    ).catch(() => {});
    await db.execute(`UPDATE transactions SET status = 'completed' WHERE id = ?`, [debit.txnId]).catch(() => {});
    NotificationService.notify({
      userId,
      title: 'Traffic E-Challan Paid',
      message: `₹${payAmt.toFixed(2)} paid for Challan ${cleanChallan} (${cleanRc}). UTR: ${result.utr || agentId}`,
      category: 'payment',
      type: 'success'
    }).catch(() => {});
    return res.status(200).json({
      success: true,
      status: 'SUCCESS',
      message: result.message,
      data: { orderId, agentId, tlid: result.tlid, utr: result.utr, challanNumber: cleanChallan, amount: payAmt, availableBalance: debit.availableBalance }
    });
  }

  if (result.outcome === 'PENDING') {
    await db.execute(`UPDATE traffic_challan_orders SET tlid = COALESCE(?, tlid) WHERE id = ?`, [result.tlid || null, orderId]).catch(() => {});
    return res.status(202).json({
      success: true,
      status: 'PENDING',
      message: result.message,
      data: { orderId, agentId, tlid: result.tlid, availableBalance: debit.availableBalance }
    });
  }

  const refund = await refundOrderSafely({
    tableName: 'traffic_challan_orders',
    orderId,
    ledgerRefType: 'challan_refund',
    refundDescription: `Auto-refund failed Traffic E-Challan (${agentId})`,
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

exports.getOrders = async (req, res) => {
  await ensureChallanSchema();
  const userId = req.user?.userId || req.user?.id;
  try {
    const [rows] = await db.execute(
      `SELECT id, agent_id, rc_number, challan_number, biller_code, amount, status, tlid, utr, failure_reason, created_at
       FROM traffic_challan_orders
       WHERE user_id = ?
       ORDER BY created_at DESC
       LIMIT 25`,
      [userId]
    );
    return res.status(200).json({ success: true, count: rows.length, data: rows });
  } catch {
    return res.status(500).json({ success: false, message: 'Failed to load Traffic E-Challan orders.' });
  }
};

exports.ensureChallanSchema = ensureChallanSchema;
