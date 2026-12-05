const crypto = require('crypto');
const db = require('../config/db');

const RAZORPAY_API_BASE = 'https://api.razorpay.com/v1';

let schemaInitialized = false;

function getCredentials() {
  const keyId = String(process.env.RAZORPAY_KEY_ID || '').trim();
  const keySecret = String(process.env.RAZORPAY_KEY_SECRET || '').trim();
  return { keyId, keySecret };
}

function isConfigured() {
  const { keyId, keySecret } = getCredentials();
  return Boolean(keyId && keySecret);
}

function getKeyId() {
  return getCredentials().keyId;
}

function getMode() {
  const keyId = getKeyId();
  if (!keyId) return 'unconfigured';
  return keyId.startsWith('rzp_live_') ? 'live' : 'test';
}

function getAuthHeader() {
  const { keyId, keySecret } = getCredentials();
  if (!keyId || !keySecret) {
    const err = new Error('Razorpay API credentials are not configured on the server.');
    err.status = 500;
    throw err;
  }
  return 'Basic ' + Buffer.from(`${keyId}:${keySecret}`).toString('base64');
}

async function ensureRazorpaySchema() {
  if (schemaInitialized) return;
  try {
    await db.execute(`
      CREATE TABLE IF NOT EXISTS razorpay_orders (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        user_id BIGINT UNSIGNED NOT NULL,
        razorpay_order_id VARCHAR(100) NOT NULL UNIQUE,
        razorpay_payment_id VARCHAR(100) NULL,
        razorpay_signature VARCHAR(255) NULL,
        purpose VARCHAR(50) NOT NULL DEFAULT 'general',
        amount DECIMAL(19,4) NOT NULL,
        amount_paise BIGINT UNSIGNED NOT NULL,
        currency CHAR(3) NOT NULL DEFAULT 'INR',
        receipt VARCHAR(64) NOT NULL,
        status VARCHAR(30) NOT NULL DEFAULT 'created',
        payment_method_used VARCHAR(50) NULL,
        metadata LONGTEXT NULL,
        verified_at DATETIME NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_rzp_user_status (user_id, status)
      )
    `);

    const [provRows] = await db.execute(
      `SELECT id FROM payment_providers WHERE LOWER(provider_name) = 'razorpay' LIMIT 1`
    );
    if (provRows.length === 0) {
      await db.execute(
        `INSERT INTO payment_providers (provider_name, provider_type, status) VALUES ('Razorpay', 'payment_gateway', 'active')`
      );
    }
    schemaInitialized = true;
  } catch (err) {
    console.warn('[RazorpayService] Schema init warning:', err.message);
  }
}

async function getRazorpayProviderId(conn = db) {
  try {
    const [rows] = await conn.execute(
      `SELECT id FROM payment_providers WHERE LOWER(provider_name) = 'razorpay' LIMIT 1`
    );
    return rows.length > 0 ? rows[0].id : null;
  } catch (_) {
    return null;
  }
}

/**
 * Create a live/test Razorpay Order via Razorpay REST API and persist it in MySQL
 */
async function createOrder({
  userId,
  amountInRupees,
  currency = 'INR',
  purpose = 'general',
  receiptPrefix = 'APNA',
  notes = {},
  metadata = {}
}) {
  await ensureRazorpaySchema();

  const amountNum = Number(amountInRupees);
  if (!Number.isFinite(amountNum) || amountNum < 1) {
    const err = new Error('Minimum payment amount for Razorpay is ₹1.00.');
    err.status = 400;
    throw err;
  }

  const amountPaise = Math.round(amountNum * 100);
  if (amountPaise < 100) {
    const err = new Error('Minimum payment amount for Razorpay is ₹1.00.');
    err.status = 400;
    throw err;
  }

  const cleanCurrency = String(currency || 'INR').trim().toUpperCase().slice(0, 3);
  const receipt = `${String(receiptPrefix).slice(0, 8)}-${userId}-${Date.now().toString().slice(-8)}-${crypto
    .randomBytes(2)
    .toString('hex')}`.slice(0, 40);

  const sanitizedNotes = {};
  for (const [k, v] of Object.entries({ ...notes, purpose, userId: String(userId) })) {
    if (v !== undefined && v !== null) {
      sanitizedNotes[String(k).slice(0, 40)] = String(v).slice(0, 200);
    }
  }

  const response = await fetch(`${RAZORPAY_API_BASE}/orders`, {
    method: 'POST',
    headers: {
      Authorization: getAuthHeader(),
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      amount: amountPaise,
      currency: cleanCurrency,
      receipt,
      notes: sanitizedNotes
    })
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.id) {
    const msg = data?.error?.description || data?.error?.reason || 'Unable to create Razorpay payment order.';
    const err = new Error(msg);
    err.status = response.status >= 400 && response.status < 500 ? response.status : 502;
    throw err;
  }

  await db.execute(
    `INSERT INTO razorpay_orders (
      user_id, razorpay_order_id, purpose, amount, amount_paise, currency, receipt, status, metadata
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'created', ?)`,
    [
      userId,
      data.id,
      String(purpose).slice(0, 50),
      Number((amountPaise / 100).toFixed(2)),
      amountPaise,
      cleanCurrency,
      receipt,
      JSON.stringify(metadata || {})
    ]
  );

  return {
    keyId: getKeyId(),
    mode: getMode(),
    orderId: data.id,
    amount: Number((amountPaise / 100).toFixed(2)),
    amountPaise,
    currency: data.currency || cleanCurrency,
    receipt,
    status: data.status || 'created'
  };
}

/**
 * Verify Razorpay Checkout HMAC-SHA256 signature safely
 */
function verifySignature({ razorpay_order_id, razorpay_payment_id, razorpay_signature }) {
  const { keySecret } = getCredentials();
  if (!keySecret || !razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
    return false;
  }
  const expected = crypto
    .createHmac('sha256', keySecret)
    .update(`${razorpay_order_id}|${razorpay_payment_id}`)
    .digest('hex');

  const expectedBuf = Buffer.from(expected, 'utf8');
  const receivedBuf = Buffer.from(String(razorpay_signature), 'utf8');
  if (expectedBuf.length !== receivedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, receivedBuf);
}

/**
 * Verify Razorpay webhook signature (x-razorpay-signature)
 */
function verifyWebhookSignature(rawBodyString, receivedSignature) {
  const secret = String(process.env.RAZORPAY_WEBHOOK_SECRET || process.env.RAZORPAY_KEY_SECRET || '').trim();
  if (!secret || !rawBodyString || !receivedSignature) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBodyString).digest('hex');
  const expectedBuf = Buffer.from(expected, 'utf8');
  const receivedBuf = Buffer.from(String(receivedSignature), 'utf8');
  if (expectedBuf.length !== receivedBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, receivedBuf);
}

/**
 * Non-fatal payment details lookup on Razorpay API (e.g., to capture method: upi / card / netbanking)
 */
async function fetchPaymentDetails(razorpay_payment_id) {
  try {
    if (!razorpay_payment_id) return null;
    const response = await fetch(`${RAZORPAY_API_BASE}/payments/${encodeURIComponent(razorpay_payment_id)}`, {
      method: 'GET',
      headers: { Authorization: getAuthHeader() }
    });
    if (!response.ok) return null;
    return await response.json();
  } catch (_) {
    return null;
  }
}

/**
 * Verify signature & lock order row inside caller's DB transaction
 */
async function verifyAndLockOrder({
  userId,
  razorpay_order_id,
  razorpay_payment_id,
  razorpay_signature,
  expectedPurpose,
  connection
}) {
  await ensureRazorpaySchema();
  const conn = connection || db;

  if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
    const err = new Error('Missing Razorpay payment verification parameters.');
    err.status = 400;
    throw err;
  }

  const sigValid = verifySignature({ razorpay_order_id, razorpay_payment_id, razorpay_signature });
  if (!sigValid) {
    const err = new Error('Invalid Razorpay payment signature. Payment verification failed.');
    err.status = 400;
    err.code = 'INVALID_RAZORPAY_SIGNATURE';
    throw err;
  }

  const [rows] = await conn.execute(
    `SELECT * FROM razorpay_orders WHERE razorpay_order_id = ? LIMIT 1 FOR UPDATE`,
    [razorpay_order_id]
  );

  if (rows.length === 0) {
    const err = new Error('Razorpay order record not found.');
    err.status = 404;
    throw err;
  }

  const order = rows[0];
  if (Number(order.user_id) !== Number(userId)) {
    const err = new Error('Order does not belong to the authenticated user.');
    err.status = 403;
    throw err;
  }

  if (expectedPurpose && order.purpose !== expectedPurpose) {
    const err = new Error('Razorpay order purpose mismatch.');
    err.status = 400;
    throw err;
  }

  if (order.status === 'paid') {
    return { alreadyProcessed: true, order };
  }

  const paymentDetails = await fetchPaymentDetails(razorpay_payment_id);
  const methodUsed = paymentDetails?.method ? String(paymentDetails.method).slice(0, 50) : 'razorpay';

  await conn.execute(
    `UPDATE razorpay_orders
     SET status = 'paid',
         razorpay_payment_id = ?,
         razorpay_signature = ?,
         payment_method_used = ?,
         verified_at = NOW()
     WHERE id = ?`,
    [razorpay_payment_id, razorpay_signature, methodUsed, order.id]
  );

  return {
    alreadyProcessed: false,
    order: {
      ...order,
      status: 'paid',
      razorpay_payment_id,
      payment_method_used: methodUsed
    },
    paymentDetails
  };
}

/**
 * Record verified gateway transaction in unified payments table
 */
async function recordGatewayPayment({
  connection,
  userId,
  amount,
  currency = 'INR',
  paymentMethod = 'razorpay',
  providerReference,
  description
}) {
  const conn = connection || db;
  const providerId = await getRazorpayProviderId(conn);
  const [res] = await conn.execute(
    `INSERT INTO payments (
      public_id, user_id, provider_id, bank_account_id, payment_method, amount, currency, status, provider_reference, description
    ) VALUES (?, ?, ?, NULL, ?, ?, ?, 'success', ?, ?)`,
    [
      crypto.randomUUID(),
      userId,
      providerId,
      String(paymentMethod || 'razorpay').slice(0, 30),
      Number(amount),
      String(currency || 'INR').toUpperCase().slice(0, 3),
      String(providerReference || '').slice(0, 150),
      String(description || 'Razorpay Live Payment').slice(0, 255)
    ]
  );
  return res.insertId;
}

/**
 * Create a live Razorpay UPI Payment Link / QR target via Razorpay REST API
 * Returns { linkId, shortUrl, mode, keyId, amount, providerSource }
 */
async function createUpiQrPaymentLink({
  userId,
  ownerName = 'ApnaPay User',
  contact = '',
  email = '',
  upiId = '',
  amountInRupees = 1,
  description = 'ApnaPay Live UPI QR Payment'
}) {
  await ensureRazorpaySchema();

  await db.execute(`
    CREATE TABLE IF NOT EXISTS razorpay_qr_links (
      id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      user_id BIGINT UNSIGNED NOT NULL,
      razorpay_link_id VARCHAR(100) NOT NULL UNIQUE,
      short_url VARCHAR(255) NOT NULL,
      upi_id VARCHAR(255) NULL,
      owner_name VARCHAR(150) NOT NULL,
      amount DECIMAL(12,2) NULL,
      status VARCHAR(30) NOT NULL DEFAULT 'active',
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      INDEX idx_rzp_qr_user (user_id),
      INDEX idx_rzp_qr_url (short_url)
    )
  `).catch(() => {});

  const numericAmt = Number(amountInRupees);
  const amountPaise = Number.isFinite(numericAmt) && numericAmt >= 1 ? Math.round(numericAmt * 100) : 100;

  // 1. Try Razorpay native QR Codes API first (for open/dynamic Bharat QR if enabled on merchant)
  let shortUrl = null;
  let linkId = null;
  let providerSource = 'razorpay_payment_link';

  try {
    const qrResp = await fetch(`${RAZORPAY_API_BASE}/payments/qr_codes`, {
      method: 'POST',
      headers: {
        Authorization: getAuthHeader(),
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        type: 'upi_qr',
        name: String(ownerName || 'ApnaPay User').slice(0, 80),
        usage: 'multiple_use',
        fixed_amount: Number.isFinite(numericAmt) && numericAmt >= 1,
        ...(Number.isFinite(numericAmt) && numericAmt >= 1 ? { payment_amount: amountPaise } : {}),
        description: String(description || 'ApnaPay UPI QR').slice(0, 200),
        notes: {
          userId: String(userId),
          upiId: String(upiId || '').slice(0, 100)
        }
      })
    });
    const qrData = await qrResp.json().catch(() => ({}));
    if (qrResp.ok && qrData.id && (qrData.image_url || qrData.short_url)) {
      linkId = qrData.id;
      shortUrl = qrData.short_url || qrData.image_url;
      providerSource = 'razorpay_qr_codes';
    }
  } catch (_) {}

  // 2. Fallback / standard Razorpay Live UPI Payment Link (works on all Razorpay Live accounts)
  if (!shortUrl) {
    const customerObj = {
      name: String(ownerName || 'ApnaPay User').slice(0, 80)
    };
    const cleanPhone = String(contact || '').replace(/\D/g, '').slice(-10);
    if (cleanPhone.length === 10) customerObj.contact = `+91${cleanPhone}`;
    if (email && String(email).includes('@')) customerObj.email = String(email).trim();

    const plResp = await fetch(`${RAZORPAY_API_BASE}/payment_links`, {
      method: 'POST',
      headers: {
        Authorization: getAuthHeader(),
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        amount: amountPaise,
        currency: 'INR',
        description: `${String(ownerName || 'ApnaPay').slice(0, 50)} - ${String(description).slice(0, 120)}`,
        upi_link: true,
        customer: customerObj,
        notify: { sms: false, email: false },
        notes: {
          userId: String(userId),
          upiId: String(upiId || '').slice(0, 100),
          ownerName: String(ownerName || '').slice(0, 80)
        }
      })
    });

    const plData = await plResp.json().catch(() => ({}));
    if (!plResp.ok || !plData.id || !plData.short_url) {
      const msg = plData?.error?.description || plData?.error?.reason || 'Unable to generate Razorpay Live QR link.';
      const err = new Error(msg);
      err.status = plResp.status >= 400 && plResp.status < 500 ? plResp.status : 502;
      throw err;
    }

    linkId = plData.id;
    shortUrl = plData.short_url;
    providerSource = 'razorpay_upi_link';
  }

  await db.execute(
    `INSERT INTO razorpay_qr_links (user_id, razorpay_link_id, short_url, upi_id, owner_name, amount, status)
     VALUES (?, ?, ?, ?, ?, ?, 'active')`,
    [
      userId,
      linkId,
      shortUrl,
      upiId || null,
      String(ownerName || 'ApnaPay User').slice(0, 150),
      Number((amountPaise / 100).toFixed(2))
    ]
  ).catch(() => {});

  return {
    linkId,
    shortUrl,
    keyId: getKeyId(),
    mode: getMode(),
    amount: Number((amountPaise / 100).toFixed(2)),
    providerSource
  };
}

module.exports = {
  ensureRazorpaySchema,
  isConfigured,
  getKeyId,
  getMode,
  createOrder,
  verifySignature,
  verifyWebhookSignature,
  fetchPaymentDetails,
  verifyAndLockOrder,
  recordGatewayPayment,
  createUpiQrPaymentLink
};
