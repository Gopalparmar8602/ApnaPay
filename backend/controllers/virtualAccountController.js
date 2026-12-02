const crypto = require('crypto');
const db = require('../config/db');
const zuelpayService = require('../services/zuelpayService');
const NotificationService = require('../services/notificationService');

let virtualSchemaReady = false;

async function ensureVirtualAccountSchema() {
  if (virtualSchemaReady) return;
  try {
    await db.execute(`
      CREATE TABLE IF NOT EXISTS virtual_accounts (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        user_id BIGINT UNSIGNED NOT NULL UNIQUE,
        account_number VARCHAR(50) NULL,
        ifsc_code VARCHAR(25) NULL,
        bank_name VARCHAR(120) NULL,
        collection_name VARCHAR(150) NULL,
        upi_deeplink TEXT NULL,
        customer_name VARCHAR(150) NULL,
        customer_mobile VARCHAR(20) NULL,
        customer_email VARCHAR(150) NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      )
    `);
    await db.execute(`
      CREATE TABLE IF NOT EXISTS virtual_utr_deposits (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        user_id BIGINT UNSIGNED NOT NULL,
        deposit_type VARCHAR(20) NOT NULL,
        utr VARCHAR(100) NOT NULL UNIQUE,
        amount DECIMAL(15,2) NOT NULL,
        provider_txn_id VARCHAR(100) NULL,
        received_from VARCHAR(180) NULL,
        transaction_id BIGINT UNSIGNED NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      )
    `);
    await db.execute(`
      CREATE TABLE IF NOT EXISTS virtual_collection_orders (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        merchant_order_id VARCHAR(50) NOT NULL UNIQUE,
        user_id BIGINT UNSIGNED NOT NULL,
        order_type VARCHAR(20) NOT NULL,
        amount DECIMAL(15,2) NOT NULL,
        status VARCHAR(20) NOT NULL DEFAULT 'pending',
        provider_order_id VARCHAR(80) NULL,
        tlid VARCHAR(100) NULL,
        utr VARCHAR(100) NULL,
        deeplink TEXT NULL,
        paytm_link TEXT NULL,
        payment_link TEXT NULL,
        wallet_credited TINYINT(1) NOT NULL DEFAULT 0,
        transaction_id BIGINT UNSIGNED NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_vco_user (user_id, created_at)
      )
    `);
    virtualSchemaReady = true;
  } catch (err) {
    console.warn('[VirtualAccountSchema] Warning:', err.message);
  }
}

async function resolveUserDetails(userId, body = {}) {
  const [rows] = await db.execute('SELECT full_name, phone, email FROM users WHERE id = ? LIMIT 1', [userId]).catch(() => [[]]);
  const u = rows[0] || {};
  return {
    name: String(body.name || u.full_name || '').trim(),
    mobile: String(body.mobile || u.phone || '').replace(/\D/g, '').slice(-10),
    email: String(body.email || u.email || '').trim()
  };
}

exports.getMyVirtualDetails = async (req, res) => {
  await ensureVirtualAccountSchema();
  const userId = req.user?.userId || req.user?.id;
  try {
    const [vaRows] = await db.execute('SELECT * FROM virtual_accounts WHERE user_id = ? LIMIT 1', [userId]);
    const [utrRows] = await db.execute(
      'SELECT id, deposit_type, utr, amount, provider_txn_id, received_from, created_at FROM virtual_utr_deposits WHERE user_id = ? ORDER BY created_at DESC LIMIT 20',
      [userId]
    );
    const [colRows] = await db.execute(
      'SELECT id, merchant_order_id, order_type, amount, status, provider_order_id, tlid, utr, deeplink, paytm_link, payment_link, wallet_credited, created_at FROM virtual_collection_orders WHERE user_id = ? ORDER BY created_at DESC LIMIT 20',
      [userId]
    ).catch(() => [[]]);
    const defaults = await resolveUserDetails(userId);
    return res.status(200).json({
      success: true,
      data: {
        virtualAccount: vaRows[0] || null,
        utrDeposits: utrRows,
        collectionOrders: colRows,
        prefill: defaults
      }
    });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to load virtual account details.' });
  }
};

/**
 * POST /api/virtual-account/upi-deeplink
 * Calls ZuelPay POST https://api.zuelpay.in/finance/virtual/crate_upi_qr
 */
exports.createUpiDeeplink = async (req, res) => {
  await ensureVirtualAccountSchema();
  const userId = req.user?.userId || req.user?.id;
  const info = await resolveUserDetails(userId, req.body || {});
  if (info.name.length < 2) return res.status(400).json({ success: false, message: 'Customer name is required.' });
  if (!/^[6-9]\d{9}$/.test(info.mobile)) return res.status(400).json({ success: false, message: 'Valid 10-digit mobile number is required.' });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(info.email)) return res.status(400).json({ success: false, message: 'Valid email is required.' });

  try {
    const resp = await zuelpayService.createVirtualUpiDeeplink(info);
    if (!resp.ok) {
      return res.status(502).json({ success: false, code: resp.code, detectedIp: resp.detectedIp || null, message: resp.message });
    }
    await db.execute(
      `INSERT INTO virtual_accounts (user_id, upi_deeplink, customer_name, customer_mobile, customer_email)
       VALUES (?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE upi_deeplink = VALUES(upi_deeplink), customer_name = VALUES(customer_name), customer_mobile = VALUES(customer_mobile), customer_email = VALUES(customer_email)`,
      [userId, resp.deeplink || null, info.name, info.mobile, info.email]
    ).catch(() => {});

    return res.status(200).json({ success: true, data: resp });
  } catch (err) {
    return res.status(err.status || 502).json({ success: false, code: err.code, message: err.message });
  }
};
function generateCollectionOrderId(prefix = 'ZLPCOL') {
  return `${prefix}${Date.now().toString().slice(-10)}${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
}

/**
 * POST /api/virtual-account/upi-order
 * Calls ZuelPay POST https://api.zuelpay.in/finance/virtual/upiorder
 */
exports.createUpiCollectionOrder = async (req, res) => {
  await ensureVirtualAccountSchema();
  const userId = req.user?.userId || req.user?.id;
  const info = await resolveUserDetails(userId, req.body || {});
  const amt = parseFloat(req.body?.amount);

  if (info.name.length < 2) return res.status(400).json({ success: false, message: 'Customer name is required.' });
  if (!/^[6-9]\d{9}$/.test(info.mobile)) return res.status(400).json({ success: false, message: 'Valid 10-digit mobile number is required.' });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(info.email)) return res.status(400).json({ success: false, message: 'Valid email is required.' });
  if (!amt || isNaN(amt) || amt < 1 || amt > 100000) {
    return res.status(400).json({ success: false, message: 'Amount must be between ₹1 and ₹1,00,000.' });
  }

  const merchantOrderId = generateCollectionOrderId('ZLPUCO');
  try {
    const resp = await zuelpayService.createVirtualUpiOrder({ ...info, merchantOrderId, amount: amt });
    if (!resp.ok) {
      return res.status(502).json({ success: false, code: resp.code, detectedIp: resp.detectedIp || null, message: resp.message });
    }
    await db.execute(
      `INSERT INTO virtual_collection_orders
       (merchant_order_id, user_id, order_type, amount, status, provider_order_id, tlid, deeplink, paytm_link)
       VALUES (?, ?, 'UPI_ORDER', ?, 'pending', ?, ?, ?, ?)`,
      [resp.merchantOrderId, userId, amt, resp.orderId || null, resp.tlid || null, resp.deeplink || null, resp.paytm || null]
    ).catch(() => {});

    return res.status(200).json({ success: true, data: resp });
  } catch (err) {
    return res.status(err.status || 502).json({ success: false, code: err.code, message: err.message });
  }
};

/**
 * POST /api/virtual-account/upi-link
 * Calls ZuelPay POST https://api.zuelpay.in/finance/virtual/upilink
 */
exports.createUpiIntentLink = async (req, res) => {
  await ensureVirtualAccountSchema();
  const userId = req.user?.userId || req.user?.id;
  const info = await resolveUserDetails(userId, req.body || {});
  const amt = parseFloat(req.body?.amount);

  if (info.name.length < 2) return res.status(400).json({ success: false, message: 'Customer name is required.' });
  if (!/^[6-9]\d{9}$/.test(info.mobile)) return res.status(400).json({ success: false, message: 'Valid 10-digit mobile number is required.' });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(info.email)) return res.status(400).json({ success: false, message: 'Valid email is required.' });
  if (!amt || isNaN(amt) || amt < 1 || amt > 100000) {
    return res.status(400).json({ success: false, message: 'Amount must be between ₹1 and ₹1,00,000.' });
  }

  const merchantOrderId = generateCollectionOrderId('ZLPUIL');
  try {
    const resp = await zuelpayService.createVirtualUpiIntentLink({ ...info, merchantOrderId, amount: amt });
    if (!resp.ok) {
      return res.status(502).json({ success: false, code: resp.code, detectedIp: resp.detectedIp || null, message: resp.message });
    }
    await db.execute(
      `INSERT INTO virtual_collection_orders
       (merchant_order_id, user_id, order_type, amount, status, tlid, payment_link)
       VALUES (?, ?, 'UPI_LINK', ?, 'pending', ?, ?)`,
      [resp.merchantOrderId, userId, amt, resp.tlid || null, resp.paymentLink || null]
    ).catch(() => {});

    return res.status(200).json({ success: true, data: resp });
  } catch (err) {
    return res.status(err.status || 502).json({ success: false, code: err.code, message: err.message });
  }
};

/**
 * GET /api/virtual-account/collection-status?tlid=...&order_id=...&merchant_order_id=...
 * Calls ZuelPay GET https://api.zuelpay.in/finance/virtual/status and credits wallet once atomically on SUCCESS
 */
exports.checkCollectionStatus = async (req, res) => {
  await ensureVirtualAccountSchema();
  const userId = req.user?.userId || req.user?.id;
  const tlid = req.query?.tlid ? String(req.query.tlid).trim() : '';
  const orderId = req.query?.order_id ? String(req.query.order_id).trim() : '';
  const merchantOrderId = req.query?.merchant_order_id ? String(req.query.merchant_order_id).trim() : '';

  if (!tlid && !orderId && !merchantOrderId) {
    return res.status(400).json({ success: false, message: 'Provide tlid, order_id, or merchant_order_id.' });
  }

  try {
    const resp = await zuelpayService.getVirtualCollectionStatus({ tlid, orderId, merchantOrderId });
    if (!resp.ok) {
      return res.status(502).json({ success: false, code: resp.code, detectedIp: resp.detectedIp || null, message: resp.message });
    }

    let creditedNow = false;
    let availableBalance = null;
    if (resp.status === 'SUCCESS' && resp.amount > 0) {
      const conn = await db.getConnection();
      try {
        await conn.beginTransaction();
        const [ordRows] = await conn.execute(
          `SELECT id, user_id, merchant_order_id, wallet_credited
           FROM virtual_collection_orders
           WHERE user_id = ? AND (merchant_order_id = ? OR tlid = ? OR provider_order_id = ?)
           LIMIT 1 FOR UPDATE`,
          [userId, resp.merchantOrderId || merchantOrderId || '__none__', resp.tlid || tlid || '__none__', orderId || '__none__']
        );
        if (ordRows.length > 0 && ordRows[0].wallet_credited === 0) {
          let [wallets] = await conn.execute('SELECT id, available_balance FROM wallets WHERE user_id = ? LIMIT 1 FOR UPDATE', [userId]);
          if (!wallets.length) {
            await conn.execute('INSERT INTO wallets (user_id, currency, available_balance, status) VALUES (?, "INR", 0.00, "active")', [userId]);
            [wallets] = await conn.execute('SELECT id, available_balance FROM wallets WHERE user_id = ? LIMIT 1 FOR UPDATE', [userId]);
          }
          const wallet = wallets[0];
          const newBal = Number((Number(wallet.available_balance || 0) + resp.amount).toFixed(2));
          await conn.execute('UPDATE wallets SET available_balance = ? WHERE id = ?', [newBal, wallet.id]);

          const desc = `UPI Collection Credit (${ordRows[0].merchant_order_id}${resp.utr ? ` | UTR: ${resp.utr}` : ''})`;
          const [txRes] = await conn.execute(
            `INSERT INTO transactions (user_id, transaction_type, amount, status, description, created_at)
             VALUES (?, 'deposit', ?, 'completed', ?, NOW())`,
            [userId, resp.amount, desc]
          );
          const [ltRes] = await conn.execute(
            `INSERT INTO ledger_transactions (reference_type, reference_id, transaction_type, status, description, created_at)
             VALUES ('upi_collection', ?, 'wallet_credit', 'completed', ?, NOW())`,
            [txRes.insertId, desc]
          );
          await conn.execute(
            `INSERT INTO ledger_entries (ledger_transaction_id, wallet_id, entry_type, amount, created_at)
             VALUES (?, ?, 'credit', ?, NOW())`,
            [ltRes.insertId, wallet.id, resp.amount]
          );
          await conn.execute(
            `UPDATE virtual_collection_orders
             SET status = 'success', utr = COALESCE(?, utr), tlid = COALESCE(?, tlid), wallet_credited = 1, transaction_id = ?
             WHERE id = ?`,
            [resp.utr || null, resp.tlid || null, txRes.insertId, ordRows[0].id]
          );
          creditedNow = true;
          availableBalance = newBal;
        } else if (ordRows.length > 0) {
          await conn.execute(`UPDATE virtual_collection_orders SET status = 'success', utr = COALESCE(?, utr) WHERE id = ?`, [resp.utr || null, ordRows[0].id]);
        }
        await conn.commit();
      } catch (txErr) {
        await conn.rollback().catch(() => {});
        throw txErr;
      } finally {
        conn.release();
      }
    } else if (resp.status === 'FAILED') {
      await db.execute(
        `UPDATE virtual_collection_orders SET status = 'failed' WHERE user_id = ? AND (merchant_order_id = ? OR tlid = ? OR provider_order_id = ?) AND status = 'pending'`,
        [userId, resp.merchantOrderId || merchantOrderId || '__none__', resp.tlid || tlid || '__none__', orderId || '__none__']
      ).catch(() => {});
    }

    return res.status(200).json({ success: true, data: { ...resp, creditedNow, availableBalance } });
  } catch (err) {
    return res.status(err.status || 502).json({ success: false, code: err.code, message: err.message });
  }
};

exports.ensureVirtualAccountSchema = ensureVirtualAccountSchema;

/**
 * POST /api/virtual-account/bank-account
 * Calls ZuelPay POST https://api.zuelpay.in/finance/virtual/get_virtual_account
 */
exports.generateVirtualBankAccount = async (req, res) => {
  await ensureVirtualAccountSchema();
  const userId = req.user?.userId || req.user?.id;
  const info = await resolveUserDetails(userId, req.body || {});
  if (info.name.length < 2) return res.status(400).json({ success: false, message: 'Customer name is required.' });
  if (!/^[6-9]\d{9}$/.test(info.mobile)) return res.status(400).json({ success: false, message: 'Valid 10-digit mobile number is required.' });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(info.email)) return res.status(400).json({ success: false, message: 'Valid email is required.' });

  try {
    const resp = await zuelpayService.getVirtualAccount(info);
    if (!resp.ok) {
      return res.status(502).json({ success: false, code: resp.code, detectedIp: resp.detectedIp || null, message: resp.message });
    }
    await db.execute(
      `INSERT INTO virtual_accounts (user_id, account_number, ifsc_code, bank_name, collection_name, customer_name, customer_mobile, customer_email)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
         account_number = COALESCE(VALUES(account_number), account_number),
         ifsc_code = COALESCE(VALUES(ifsc_code), ifsc_code),
         bank_name = COALESCE(VALUES(bank_name), bank_name),
         collection_name = COALESCE(VALUES(collection_name), collection_name)`,
      [userId, resp.account || null, resp.ifsc || null, resp.bankName || null, resp.collectionName || 'E-COLLECTION', info.name, info.mobile, info.email]
    ).catch(() => {});

    return res.status(200).json({ success: true, data: resp });
  } catch (err) {
    return res.status(err.status || 502).json({ success: false, code: err.code, message: err.message });
  }
};
function generateCollectionOrderId(prefix = 'ZLPCOL') {
  return `${prefix}${Date.now().toString().slice(-10)}${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
}

/**
 * POST /api/virtual-account/upi-order
 * Calls ZuelPay POST https://api.zuelpay.in/finance/virtual/upiorder
 */
exports.createUpiCollectionOrder = async (req, res) => {
  await ensureVirtualAccountSchema();
  const userId = req.user?.userId || req.user?.id;
  const info = await resolveUserDetails(userId, req.body || {});
  const amt = parseFloat(req.body?.amount);

  if (info.name.length < 2) return res.status(400).json({ success: false, message: 'Customer name is required.' });
  if (!/^[6-9]\d{9}$/.test(info.mobile)) return res.status(400).json({ success: false, message: 'Valid 10-digit mobile number is required.' });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(info.email)) return res.status(400).json({ success: false, message: 'Valid email is required.' });
  if (!amt || isNaN(amt) || amt < 1 || amt > 100000) {
    return res.status(400).json({ success: false, message: 'Amount must be between ₹1 and ₹1,00,000.' });
  }

  const merchantOrderId = generateCollectionOrderId('ZLPUCO');
  try {
    const resp = await zuelpayService.createVirtualUpiOrder({ ...info, merchantOrderId, amount: amt });
    if (!resp.ok) {
      return res.status(502).json({ success: false, code: resp.code, detectedIp: resp.detectedIp || null, message: resp.message });
    }
    await db.execute(
      `INSERT INTO virtual_collection_orders
       (merchant_order_id, user_id, order_type, amount, status, provider_order_id, tlid, deeplink, paytm_link)
       VALUES (?, ?, 'UPI_ORDER', ?, 'pending', ?, ?, ?, ?)`,
      [resp.merchantOrderId, userId, amt, resp.orderId || null, resp.tlid || null, resp.deeplink || null, resp.paytm || null]
    ).catch(() => {});

    return res.status(200).json({ success: true, data: resp });
  } catch (err) {
    return res.status(err.status || 502).json({ success: false, code: err.code, message: err.message });
  }
};

/**
 * POST /api/virtual-account/upi-link
 * Calls ZuelPay POST https://api.zuelpay.in/finance/virtual/upilink
 */
exports.createUpiIntentLink = async (req, res) => {
  await ensureVirtualAccountSchema();
  const userId = req.user?.userId || req.user?.id;
  const info = await resolveUserDetails(userId, req.body || {});
  const amt = parseFloat(req.body?.amount);

  if (info.name.length < 2) return res.status(400).json({ success: false, message: 'Customer name is required.' });
  if (!/^[6-9]\d{9}$/.test(info.mobile)) return res.status(400).json({ success: false, message: 'Valid 10-digit mobile number is required.' });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(info.email)) return res.status(400).json({ success: false, message: 'Valid email is required.' });
  if (!amt || isNaN(amt) || amt < 1 || amt > 100000) {
    return res.status(400).json({ success: false, message: 'Amount must be between ₹1 and ₹1,00,000.' });
  }

  const merchantOrderId = generateCollectionOrderId('ZLPUIL');
  try {
    const resp = await zuelpayService.createVirtualUpiIntentLink({ ...info, merchantOrderId, amount: amt });
    if (!resp.ok) {
      return res.status(502).json({ success: false, code: resp.code, detectedIp: resp.detectedIp || null, message: resp.message });
    }
    await db.execute(
      `INSERT INTO virtual_collection_orders
       (merchant_order_id, user_id, order_type, amount, status, tlid, payment_link)
       VALUES (?, ?, 'UPI_LINK', ?, 'pending', ?, ?)`,
      [resp.merchantOrderId, userId, amt, resp.tlid || null, resp.paymentLink || null]
    ).catch(() => {});

    return res.status(200).json({ success: true, data: resp });
  } catch (err) {
    return res.status(err.status || 502).json({ success: false, code: err.code, message: err.message });
  }
};

/**
 * GET /api/virtual-account/collection-status?tlid=...&order_id=...&merchant_order_id=...
 * Calls ZuelPay GET https://api.zuelpay.in/finance/virtual/status and credits wallet once atomically on SUCCESS
 */
exports.checkCollectionStatus = async (req, res) => {
  await ensureVirtualAccountSchema();
  const userId = req.user?.userId || req.user?.id;
  const tlid = req.query?.tlid ? String(req.query.tlid).trim() : '';
  const orderId = req.query?.order_id ? String(req.query.order_id).trim() : '';
  const merchantOrderId = req.query?.merchant_order_id ? String(req.query.merchant_order_id).trim() : '';

  if (!tlid && !orderId && !merchantOrderId) {
    return res.status(400).json({ success: false, message: 'Provide tlid, order_id, or merchant_order_id.' });
  }

  try {
    const resp = await zuelpayService.getVirtualCollectionStatus({ tlid, orderId, merchantOrderId });
    if (!resp.ok) {
      return res.status(502).json({ success: false, code: resp.code, detectedIp: resp.detectedIp || null, message: resp.message });
    }

    let creditedNow = false;
    let availableBalance = null;
    if (resp.status === 'SUCCESS' && resp.amount > 0) {
      const conn = await db.getConnection();
      try {
        await conn.beginTransaction();
        const [ordRows] = await conn.execute(
          `SELECT id, user_id, merchant_order_id, wallet_credited
           FROM virtual_collection_orders
           WHERE user_id = ? AND (merchant_order_id = ? OR tlid = ? OR provider_order_id = ?)
           LIMIT 1 FOR UPDATE`,
          [userId, resp.merchantOrderId || merchantOrderId || '__none__', resp.tlid || tlid || '__none__', orderId || '__none__']
        );
        if (ordRows.length > 0 && ordRows[0].wallet_credited === 0) {
          let [wallets] = await conn.execute('SELECT id, available_balance FROM wallets WHERE user_id = ? LIMIT 1 FOR UPDATE', [userId]);
          if (!wallets.length) {
            await conn.execute('INSERT INTO wallets (user_id, currency, available_balance, status) VALUES (?, "INR", 0.00, "active")', [userId]);
            [wallets] = await conn.execute('SELECT id, available_balance FROM wallets WHERE user_id = ? LIMIT 1 FOR UPDATE', [userId]);
          }
          const wallet = wallets[0];
          const newBal = Number((Number(wallet.available_balance || 0) + resp.amount).toFixed(2));
          await conn.execute('UPDATE wallets SET available_balance = ? WHERE id = ?', [newBal, wallet.id]);

          const desc = `UPI Collection Credit (${ordRows[0].merchant_order_id}${resp.utr ? ` | UTR: ${resp.utr}` : ''})`;
          const [txRes] = await conn.execute(
            `INSERT INTO transactions (user_id, transaction_type, amount, status, description, created_at)
             VALUES (?, 'deposit', ?, 'completed', ?, NOW())`,
            [userId, resp.amount, desc]
          );
          const [ltRes] = await conn.execute(
            `INSERT INTO ledger_transactions (reference_type, reference_id, transaction_type, status, description, created_at)
             VALUES ('upi_collection', ?, 'wallet_credit', 'completed', ?, NOW())`,
            [txRes.insertId, desc]
          );
          await conn.execute(
            `INSERT INTO ledger_entries (ledger_transaction_id, wallet_id, entry_type, amount, created_at)
             VALUES (?, ?, 'credit', ?, NOW())`,
            [ltRes.insertId, wallet.id, resp.amount]
          );
          await conn.execute(
            `UPDATE virtual_collection_orders
             SET status = 'success', utr = COALESCE(?, utr), tlid = COALESCE(?, tlid), wallet_credited = 1, transaction_id = ?
             WHERE id = ?`,
            [resp.utr || null, resp.tlid || null, txRes.insertId, ordRows[0].id]
          );
          creditedNow = true;
          availableBalance = newBal;
        } else if (ordRows.length > 0) {
          await conn.execute(`UPDATE virtual_collection_orders SET status = 'success', utr = COALESCE(?, utr) WHERE id = ?`, [resp.utr || null, ordRows[0].id]);
        }
        await conn.commit();
      } catch (txErr) {
        await conn.rollback().catch(() => {});
        throw txErr;
      } finally {
        conn.release();
      }
    } else if (resp.status === 'FAILED') {
      await db.execute(
        `UPDATE virtual_collection_orders SET status = 'failed' WHERE user_id = ? AND (merchant_order_id = ? OR tlid = ? OR provider_order_id = ?) AND status = 'pending'`,
        [userId, resp.merchantOrderId || merchantOrderId || '__none__', resp.tlid || tlid || '__none__', orderId || '__none__']
      ).catch(() => {});
    }

    return res.status(200).json({ success: true, data: { ...resp, creditedNow, availableBalance } });
  } catch (err) {
    return res.status(err.status || 502).json({ success: false, code: err.code, message: err.message });
  }
};

exports.ensureVirtualAccountSchema = ensureVirtualAccountSchema;

/**
 * POST /api/virtual-account/verify-utr
 * Calls ZuelPay POST https://api.zuelpay.in/finance/virtual/update_utr and credits wallet once atomically
 */
exports.verifyAndCreditUtr = async (req, res) => {
  await ensureVirtualAccountSchema();
  const userId = req.user?.userId || req.user?.id;
  const type = String(req.body?.type || 'UPI').trim().toUpperCase() === 'ACCOUNT' ? 'ACCOUNT' : 'UPI';
  const utr = String(req.body?.utr || '').trim();

  if (!utr || utr.length < 6) {
    return res.status(400).json({ success: false, message: 'Please enter a valid bank/UPI UTR reference number.' });
  }

  // Prevent duplicate claim before calling provider
  const [dupRows] = await db.execute('SELECT id FROM virtual_utr_deposits WHERE utr = ? LIMIT 1', [utr]).catch(() => [[]]);
  if (dupRows.length > 0) {
    return res.status(409).json({ success: false, message: 'This UTR has already been credited to a wallet.' });
  }

  try {
    const resp = await zuelpayService.verifyVirtualUtr({ type, utr });
    if (!resp.ok || !(resp.amount > 0)) {
      return res.status(502).json({ success: false, code: resp.code || 'UTR_NOT_FOUND', detectedIp: resp.detectedIp || null, message: resp.message });
    }

    const conn = await db.getConnection();
    try {
      await conn.beginTransaction();

      // Re-check uniqueness inside transaction
      const [insideDup] = await conn.execute('SELECT id FROM virtual_utr_deposits WHERE utr = ? LIMIT 1 FOR UPDATE', [utr]);
      if (insideDup.length > 0) {
        await conn.rollback();
        return res.status(409).json({ success: false, message: 'UTR already claimed.' });
      }

      let [wallets] = await conn.execute('SELECT id, available_balance FROM wallets WHERE user_id = ? LIMIT 1 FOR UPDATE', [userId]);
      if (!wallets.length) {
        await conn.execute('INSERT INTO wallets (user_id, currency, available_balance, status) VALUES (?, "INR", 0.00, "active")', [userId]);
        [wallets] = await conn.execute('SELECT id, available_balance FROM wallets WHERE user_id = ? LIMIT 1 FOR UPDATE', [userId]);
      }

      const wallet = wallets[0];
      const newBal = Number((Number(wallet.available_balance || 0) + resp.amount).toFixed(2));
      await conn.execute('UPDATE wallets SET available_balance = ? WHERE id = ?', [newBal, wallet.id]);

      const desc = `Virtual ${type} Collection Credit (UTR: ${utr})`;
      const [txRes] = await conn.execute(
        `INSERT INTO transactions (user_id, transaction_type, amount, status, description, created_at)
         VALUES (?, 'deposit', ?, 'completed', ?, NOW())`,
        [userId, resp.amount, desc]
      );
      const [ltRes] = await conn.execute(
        `INSERT INTO ledger_transactions (reference_type, reference_id, transaction_type, status, description, created_at)
         VALUES ('virtual_collection', ?, 'wallet_credit', 'completed', ?, NOW())`,
        [txRes.insertId, desc]
      );
      await conn.execute(
        `INSERT INTO ledger_entries (ledger_transaction_id, wallet_id, entry_type, amount, created_at)
         VALUES (?, ?, 'credit', ?, NOW())`,
        [ltRes.insertId, wallet.id, resp.amount]
      );
      await conn.execute(
        `INSERT INTO virtual_utr_deposits (user_id, deposit_type, utr, amount, provider_txn_id, received_from, transaction_id)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [userId, type, utr, resp.amount, resp.txnId ? String(resp.txnId) : null, resp.receivedFrom || null, txRes.insertId]
      );

      await conn.commit();

      NotificationService.notify({
        userId,
        title: 'Virtual Collection Credited',
        message: `₹${resp.amount.toFixed(2)} credited to your wallet via UTR ${utr}.`,
        category: 'wallet',
        type: 'success'
      }).catch(() => {});

      return res.status(200).json({
        success: true,
        message: `₹${resp.amount.toFixed(2)} verified & credited to your ApnaPay Wallet!`,
        data: { ...resp, availableBalance: newBal }
      });
    } catch (txErr) {
      await conn.rollback().catch(() => {});
      throw txErr;
    } finally {
      conn.release();
    }
  } catch (err) {
    return res.status(err.status || 502).json({ success: false, code: err.code, message: err.message });
  }
};

function generateCollectionOrderId(prefix = 'ZLPCOL') {
  return `${prefix}${Date.now().toString().slice(-10)}${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
}

/**
 * POST /api/virtual-account/upi-order
 * Calls ZuelPay POST https://api.zuelpay.in/finance/virtual/upiorder
 */
exports.createUpiCollectionOrder = async (req, res) => {
  await ensureVirtualAccountSchema();
  const userId = req.user?.userId || req.user?.id;
  const info = await resolveUserDetails(userId, req.body || {});
  const amt = parseFloat(req.body?.amount);

  if (info.name.length < 2) return res.status(400).json({ success: false, message: 'Customer name is required.' });
  if (!/^[6-9]\d{9}$/.test(info.mobile)) return res.status(400).json({ success: false, message: 'Valid 10-digit mobile number is required.' });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(info.email)) return res.status(400).json({ success: false, message: 'Valid email is required.' });
  if (!amt || isNaN(amt) || amt < 1 || amt > 100000) {
    return res.status(400).json({ success: false, message: 'Amount must be between ₹1 and ₹1,00,000.' });
  }

  const merchantOrderId = generateCollectionOrderId('ZLPUCO');
  try {
    const resp = await zuelpayService.createVirtualUpiOrder({ ...info, merchantOrderId, amount: amt });
    if (!resp.ok) {
      return res.status(502).json({ success: false, code: resp.code, detectedIp: resp.detectedIp || null, message: resp.message });
    }
    await db.execute(
      `INSERT INTO virtual_collection_orders
       (merchant_order_id, user_id, order_type, amount, status, provider_order_id, tlid, deeplink, paytm_link)
       VALUES (?, ?, 'UPI_ORDER', ?, 'pending', ?, ?, ?, ?)`,
      [resp.merchantOrderId, userId, amt, resp.orderId || null, resp.tlid || null, resp.deeplink || null, resp.paytm || null]
    ).catch(() => {});

    return res.status(200).json({ success: true, data: resp });
  } catch (err) {
    return res.status(err.status || 502).json({ success: false, code: err.code, message: err.message });
  }
};

/**
 * POST /api/virtual-account/upi-link
 * Calls ZuelPay POST https://api.zuelpay.in/finance/virtual/upilink
 */
exports.createUpiIntentLink = async (req, res) => {
  await ensureVirtualAccountSchema();
  const userId = req.user?.userId || req.user?.id;
  const info = await resolveUserDetails(userId, req.body || {});
  const amt = parseFloat(req.body?.amount);

  if (info.name.length < 2) return res.status(400).json({ success: false, message: 'Customer name is required.' });
  if (!/^[6-9]\d{9}$/.test(info.mobile)) return res.status(400).json({ success: false, message: 'Valid 10-digit mobile number is required.' });
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(info.email)) return res.status(400).json({ success: false, message: 'Valid email is required.' });
  if (!amt || isNaN(amt) || amt < 1 || amt > 100000) {
    return res.status(400).json({ success: false, message: 'Amount must be between ₹1 and ₹1,00,000.' });
  }

  const merchantOrderId = generateCollectionOrderId('ZLPUIL');
  try {
    const resp = await zuelpayService.createVirtualUpiIntentLink({ ...info, merchantOrderId, amount: amt });
    if (!resp.ok) {
      return res.status(502).json({ success: false, code: resp.code, detectedIp: resp.detectedIp || null, message: resp.message });
    }
    await db.execute(
      `INSERT INTO virtual_collection_orders
       (merchant_order_id, user_id, order_type, amount, status, tlid, payment_link)
       VALUES (?, ?, 'UPI_LINK', ?, 'pending', ?, ?)`,
      [resp.merchantOrderId, userId, amt, resp.tlid || null, resp.paymentLink || null]
    ).catch(() => {});

    return res.status(200).json({ success: true, data: resp });
  } catch (err) {
    return res.status(err.status || 502).json({ success: false, code: err.code, message: err.message });
  }
};

/**
 * GET /api/virtual-account/collection-status?tlid=...&order_id=...&merchant_order_id=...
 * Calls ZuelPay GET https://api.zuelpay.in/finance/virtual/status and credits wallet once atomically on SUCCESS
 */
exports.checkCollectionStatus = async (req, res) => {
  await ensureVirtualAccountSchema();
  const userId = req.user?.userId || req.user?.id;
  const tlid = req.query?.tlid ? String(req.query.tlid).trim() : '';
  const orderId = req.query?.order_id ? String(req.query.order_id).trim() : '';
  const merchantOrderId = req.query?.merchant_order_id ? String(req.query.merchant_order_id).trim() : '';

  if (!tlid && !orderId && !merchantOrderId) {
    return res.status(400).json({ success: false, message: 'Provide tlid, order_id, or merchant_order_id.' });
  }

  try {
    const resp = await zuelpayService.getVirtualCollectionStatus({ tlid, orderId, merchantOrderId });
    if (!resp.ok) {
      return res.status(502).json({ success: false, code: resp.code, detectedIp: resp.detectedIp || null, message: resp.message });
    }

    let creditedNow = false;
    let availableBalance = null;
    if (resp.status === 'SUCCESS' && resp.amount > 0) {
      const conn = await db.getConnection();
      try {
        await conn.beginTransaction();
        const [ordRows] = await conn.execute(
          `SELECT id, user_id, merchant_order_id, wallet_credited
           FROM virtual_collection_orders
           WHERE user_id = ? AND (merchant_order_id = ? OR tlid = ? OR provider_order_id = ?)
           LIMIT 1 FOR UPDATE`,
          [userId, resp.merchantOrderId || merchantOrderId || '__none__', resp.tlid || tlid || '__none__', orderId || '__none__']
        );
        if (ordRows.length > 0 && ordRows[0].wallet_credited === 0) {
          let [wallets] = await conn.execute('SELECT id, available_balance FROM wallets WHERE user_id = ? LIMIT 1 FOR UPDATE', [userId]);
          if (!wallets.length) {
            await conn.execute('INSERT INTO wallets (user_id, currency, available_balance, status) VALUES (?, "INR", 0.00, "active")', [userId]);
            [wallets] = await conn.execute('SELECT id, available_balance FROM wallets WHERE user_id = ? LIMIT 1 FOR UPDATE', [userId]);
          }
          const wallet = wallets[0];
          const newBal = Number((Number(wallet.available_balance || 0) + resp.amount).toFixed(2));
          await conn.execute('UPDATE wallets SET available_balance = ? WHERE id = ?', [newBal, wallet.id]);

          const desc = `UPI Collection Credit (${ordRows[0].merchant_order_id}${resp.utr ? ` | UTR: ${resp.utr}` : ''})`;
          const [txRes] = await conn.execute(
            `INSERT INTO transactions (user_id, transaction_type, amount, status, description, created_at)
             VALUES (?, 'deposit', ?, 'completed', ?, NOW())`,
            [userId, resp.amount, desc]
          );
          const [ltRes] = await conn.execute(
            `INSERT INTO ledger_transactions (reference_type, reference_id, transaction_type, status, description, created_at)
             VALUES ('upi_collection', ?, 'wallet_credit', 'completed', ?, NOW())`,
            [txRes.insertId, desc]
          );
          await conn.execute(
            `INSERT INTO ledger_entries (ledger_transaction_id, wallet_id, entry_type, amount, created_at)
             VALUES (?, ?, 'credit', ?, NOW())`,
            [ltRes.insertId, wallet.id, resp.amount]
          );
          await conn.execute(
            `UPDATE virtual_collection_orders
             SET status = 'success', utr = COALESCE(?, utr), tlid = COALESCE(?, tlid), wallet_credited = 1, transaction_id = ?
             WHERE id = ?`,
            [resp.utr || null, resp.tlid || null, txRes.insertId, ordRows[0].id]
          );
          creditedNow = true;
          availableBalance = newBal;
        } else if (ordRows.length > 0) {
          await conn.execute(`UPDATE virtual_collection_orders SET status = 'success', utr = COALESCE(?, utr) WHERE id = ?`, [resp.utr || null, ordRows[0].id]);
        }
        await conn.commit();
      } catch (txErr) {
        await conn.rollback().catch(() => {});
        throw txErr;
      } finally {
        conn.release();
      }
    } else if (resp.status === 'FAILED') {
      await db.execute(
        `UPDATE virtual_collection_orders SET status = 'failed' WHERE user_id = ? AND (merchant_order_id = ? OR tlid = ? OR provider_order_id = ?) AND status = 'pending'`,
        [userId, resp.merchantOrderId || merchantOrderId || '__none__', resp.tlid || tlid || '__none__', orderId || '__none__']
      ).catch(() => {});
    }

    return res.status(200).json({ success: true, data: { ...resp, creditedNow, availableBalance } });
  } catch (err) {
    return res.status(err.status || 502).json({ success: false, code: err.code, message: err.message });
  }
};

exports.ensureVirtualAccountSchema = ensureVirtualAccountSchema;
