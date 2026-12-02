const crypto = require('crypto');
const db = require('../../config/db');
const zuelpayService = require('../zuelpayService');
const { verifyUserMpin } = require('../mpinService');
const NotificationService = require('../notificationService');

let billSchemaReady = false;
const cache = {
  categories: null,
  categoriesFetchedAt: 0,
  billersByType: new Map()
};
const CACHE_TTL_MS = 30 * 60 * 1000;

async function ensureZuelpayBillSchema() {
  if (billSchemaReady) return;
  try {
    await db.execute(`
      CREATE TABLE IF NOT EXISTS zuelpay_bill_orders (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        agent_id VARCHAR(40) NOT NULL UNIQUE,
        user_id BIGINT UNSIGNED NOT NULL,
        biller_code VARCHAR(40) NOT NULL,
        biller_name VARCHAR(150) NULL,
        category_type VARCHAR(50) NULL,
        param_primary VARCHAR(150) NOT NULL,
        optionals_json TEXT NULL,
        amount DECIMAL(15,2) NOT NULL,
        status VARCHAR(20) NOT NULL DEFAULT 'pending',
        tlid VARCHAR(100) NULL,
        utr VARCHAR(100) NULL,
        failure_reason VARCHAR(255) NULL,
        transaction_id BIGINT UNSIGNED NULL,
        idempotency_key VARCHAR(80) NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_zpb_user (user_id, created_at),
        INDEX idx_zpb_idemp (user_id, idempotency_key)
      )
    `);
    billSchemaReady = true;
  } catch (err) {
    console.warn('[ZuelpayBillSchema] Warning:', err.message);
  }
}

function generateBillAgentId() {
  const ts = Date.now().toString().slice(-10);
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `ZLPBL${ts}${rand}`; // 21 chars (within 5-28 char limit)
}

async function getCategories() {
  if (cache.categories && (Date.now() - cache.categoriesFetchedAt) < CACHE_TTL_MS) {
    return { ok: true, source: 'zuelpay_cache', categories: cache.categories };
  }
  const resp = await zuelpayService.getBillCategories();
  if (resp.ok && Array.isArray(resp.categories) && resp.categories.length > 0) {
    cache.categories = resp.categories;
    cache.categoriesFetchedAt = Date.now();
    return { ok: true, source: 'zuelpay', categories: resp.categories };
  }
  return resp;
}

async function getBillersByType(type = 'ELECTRICITY') {
  const cleanType = String(type || 'ELECTRICITY').trim().toUpperCase();
  const cached = cache.billersByType.get(cleanType);
  if (cached && (Date.now() - cached.fetchedAt) < CACHE_TTL_MS) {
    return { ok: true, source: 'zuelpay_cache', type: cleanType, billers: cached.billers };
  }
  const resp = await zuelpayService.getBillersByType(cleanType);
  if (resp.ok) {
    cache.billersByType.set(cleanType, { billers: resp.billers, fetchedAt: Date.now() });
    return { ok: true, source: 'zuelpay', type: cleanType, billers: resp.billers };
  }
  return resp;
}

async function fetchBill({ code, paramPrimary, optional1 = '', optional2 = '', optional3 = '', optional4 = '', optional5 = '' }) {
  const agentId = generateBillAgentId();
  const resp = await zuelpayService.fetchUtilityBill({
    code,
    agentId,
    paramPrimary,
    optional1,
    optional2,
    optional3,
    optional4,
    optional5
  });
  return { ...resp, agentId };
}

async function refundBillOrder({ orderId, reason, tlid = null, utr = null }) {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [orders] = await conn.execute(
      `SELECT id, user_id, agent_id, biller_code, biller_name, amount, status, transaction_id
       FROM zuelpay_bill_orders WHERE id = ? LIMIT 1 FOR UPDATE`,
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

      const refundDesc = `Auto-refund for failed bill payment ${order.biller_name || order.biller_code} (${order.agent_id})`;
      const [rTx] = await conn.execute(
        `INSERT INTO transactions (user_id, transaction_type, amount, status, description, created_at)
         VALUES (?, 'refund', ?, 'completed', ?, NOW())`,
        [order.user_id, amt, refundDesc.slice(0, 255)]
      );
      const [rLt] = await conn.execute(
        `INSERT INTO ledger_transactions (reference_type, reference_id, transaction_type, status, description, created_at)
         VALUES ('bill_refund', ?, 'wallet_credit', 'completed', ?, NOW())`,
        [rTx.insertId, refundDesc.slice(0, 255)]
      );
      await conn.execute(
        `INSERT INTO ledger_entries (ledger_transaction_id, wallet_id, entry_type, amount, created_at)
         VALUES (?, ?, 'credit', ?, NOW())`,
        [rLt.insertId, wallet.id, amt]
      );
    }

    await conn.execute(
      `UPDATE zuelpay_bill_orders
       SET status = 'failed', tlid = COALESCE(?, tlid), utr = COALESCE(?, utr), failure_reason = ?
       WHERE id = ?`,
      [tlid, utr, String(reason || 'Bill payment failed').slice(0, 250), order.id]
    );
    if (order.transaction_id) {
      await conn.execute(`UPDATE transactions SET status = 'failed' WHERE id = ?`, [order.transaction_id]);
    }
    await conn.commit();
    return { refunded: true, amount: amt };
  } catch (err) {
    await conn.rollback().catch(() => {});
    console.error('[RefundBillOrder] Error:', err.message);
    return { refunded: false };
  } finally {
    conn.release();
  }
}

async function payBill({
  userId,
  code,
  billerName = '',
  categoryType = 'UTILITY',
  paramPrimary,
  optional1 = '',
  optional2 = '',
  optional3 = '',
  optional4 = '',
  optional5 = '',
  amount,
  mpin,
  idempotencyKey = null
}) {
  await ensureZuelpayBillSchema();
  const cleanCode = String(code || '').trim();
  const cleanPrimary = String(paramPrimary || '').trim();
  const payAmount = parseFloat(amount);

  if (!userId) throw { status: 401, message: 'Authentication required.' };
  if (!cleanCode) throw { status: 400, message: 'Biller code is required.' };
  if (!cleanPrimary) throw { status: 400, message: 'Primary consumer/account parameter is required.' };
  if (!payAmount || isNaN(payAmount) || payAmount < 1 || payAmount > 500000) {
    throw { status: 400, message: 'Enter a valid bill amount between ₹1 and ₹5,00,000.' };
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
        `SELECT * FROM zuelpay_bill_orders WHERE user_id = ? AND idempotency_key = ? LIMIT 1`,
        [userId, idempotencyKey]
      );
      if (existing.length > 0) {
        await conn.rollback();
        const row = existing[0];
        return {
          idempotentReplay: true,
          status: String(row.status || 'pending').toUpperCase(),
          agentId: row.agent_id,
          tlid: row.tlid,
          utr: row.utr,
          amount: Number(row.amount),
          billerName: row.biller_name || row.biller_code,
          message: `Bill payment already ${row.status}.`
        };
      }
    }

    const mpinCheck = await verifyUserMpin(userId, mpin, conn);
    if (!mpinCheck.ok) {
      await conn.rollback();
      throw {
        status: mpinCheck.status,
        code: mpinCheck.code,
        isLocked: Boolean(mpinCheck.isLocked),
        remainingSeconds: mpinCheck.remainingSeconds || 0,
        remainingAttempts: mpinCheck.remainingAttempts,
        message: mpinCheck.message
      };
    }

    const [wallets] = await conn.execute(
      `SELECT id, available_balance FROM wallets WHERE user_id = ? LIMIT 1 FOR UPDATE`,
      [userId]
    );
    if (!wallets.length) {
      await conn.rollback();
      throw { status: 404, message: 'Wallet not found.' };
    }
    const wallet = wallets[0];
    const prevBal = Number(wallet.available_balance || 0);
    if (prevBal < payAmount) {
      await conn.rollback();
      throw { status: 400, code: 'INSUFFICIENT_BALANCE', message: `Insufficient wallet balance (Available: ₹${prevBal.toFixed(2)}).` };
    }

    newBal = Number((prevBal - payAmount).toFixed(2));
    agentId = generateBillAgentId();

    await conn.execute(`UPDATE wallets SET available_balance = ? WHERE id = ?`, [newBal, wallet.id]);

    const label = billerName || cleanCode;
    const desc = `ZuelPay BBPS Bill Payment: ${label} (${cleanPrimary}) (${agentId})`;
    const [txRes] = await conn.execute(
      `INSERT INTO transactions (user_id, transaction_type, amount, status, description, created_at)
       VALUES (?, 'bill_payment', ?, 'pending', ?, NOW())`,
      [userId, payAmount, desc.slice(0, 255)]
    );
    txnId = txRes.insertId;

    const [ltRes] = await conn.execute(
      `INSERT INTO ledger_transactions (reference_type, reference_id, transaction_type, status, description, created_at)
       VALUES ('zuelpay_bill', ?, 'bill_payment_debit', 'completed', ?, NOW())`,
      [txnId, desc.slice(0, 255)]
    );
    await conn.execute(
      `INSERT INTO ledger_entries (ledger_transaction_id, wallet_id, entry_type, amount, created_at)
       VALUES (?, ?, 'debit', ?, NOW())`,
      [ltRes.insertId, wallet.id, payAmount]
    );

    const [ordRes] = await conn.execute(
      `INSERT INTO zuelpay_bill_orders
       (agent_id, user_id, biller_code, biller_name, category_type, param_primary, optionals_json, amount, status, transaction_id, idempotency_key)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`,
      [
        agentId,
        userId,
        cleanCode,
        label,
        String(categoryType || 'UTILITY').toUpperCase(),
        cleanPrimary,
        JSON.stringify({ optional1, optional2, optional3, optional4, optional5 }),
        payAmount,
        txnId,
        idempotencyKey
      ]
    );
    orderId = ordRes.insertId;

    await conn.commit();
  } catch (err) {
    if (conn) await conn.rollback().catch(() => {});
    throw err;
  } finally {
    if (conn) conn.release();
  }

  const result = await zuelpayService.payUtilityBill({
    code: cleanCode,
    agentId,
    paramPrimary: cleanPrimary,
    optional1,
    optional2,
    optional3,
    optional4,
    optional5,
    amount: payAmount
  });

  if (result.outcome === 'SUCCESS') {
    await db.execute(
      `UPDATE zuelpay_bill_orders SET status = 'success', tlid = COALESCE(?, tlid), utr = COALESCE(?, utr) WHERE id = ?`,
      [result.tlid || null, result.utr || null, orderId]
    ).catch(() => {});
    await db.execute(`UPDATE transactions SET status = 'completed' WHERE id = ?`, [txnId]).catch(() => {});
    NotificationService.notify({
      userId,
      title: 'BBPS Bill Payment Successful',
      message: `₹${payAmount.toFixed(2)} paid to ${result.biller || billerName || cleanCode}. Ref: ${result.utr || agentId}`,
      category: 'payment',
      type: 'success'
    }).catch(() => {});

    return {
      status: 'SUCCESS',
      orderId,
      agentId,
      transactionId: txnId,
      tlid: result.tlid,
      utr: result.utr,
      billerName: result.biller || billerName || cleanCode,
      paramPrimary: cleanPrimary,
      amount: payAmount,
      availableBalance: newBal,
      message: result.message || 'Utility bill paid successfully.'
    };
  }

  if (result.outcome === 'PENDING') {
    await db.execute(
      `UPDATE zuelpay_bill_orders SET tlid = COALESCE(?, tlid), utr = COALESCE(?, utr) WHERE id = ?`,
      [result.tlid || null, result.utr || null, orderId]
    ).catch(() => {});

    return {
      status: 'PENDING',
      orderId,
      agentId,
      transactionId: txnId,
      tlid: result.tlid,
      utr: result.utr,
      billerName: result.biller || billerName || cleanCode,
      paramPrimary: cleanPrimary,
      amount: payAmount,
      availableBalance: newBal,
      message: result.message || 'Bill payment queued with BBPS operator.'
    };
  }

  const refund = await refundBillOrder({
    orderId,
    reason: result.message,
    tlid: result.tlid,
    utr: result.utr
  });

  throw {
    status: result.code === 'ZUELPAY_IP_NOT_WHITELISTED' ? 502 : 400,
    code: result.code || 'ZUELPAY_BILL_PAY_FAILED',
    detectedIp: result.detectedIp || null,
    refunded: refund.refunded,
    agentId,
    message: result.message || 'Bill payment failed by BBPS operator.'
  };
}

module.exports = {
  ensureZuelpayBillSchema,
  getCategories,
  getBillersByType,
  fetchBill,
  payBill,
  refundBillOrder
};
