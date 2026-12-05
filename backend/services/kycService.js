const crypto = require('crypto');
const db = require('../config/db');

let schemaSynced = false;

function getEncryptionKey() {
  const secret =
    process.env.KYC_ENCRYPTION_SECRET ||
    process.env.BANK_ENCRYPTION_SECRET ||
    process.env.JWT_SECRET ||
    'apnapay_unified_kyc_secret_key_32bytes';
  return crypto.createHash('sha256').update(String(secret)).digest();
}

function encryptSensitive(plainText) {
  if (!plainText) return null;
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv('aes-256-cbc', getEncryptionKey(), iv);
  const encrypted = Buffer.concat([cipher.update(String(plainText), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, encrypted]);
}

function decryptSensitive(encryptedBuffer) {
  try {
    if (!encryptedBuffer || !Buffer.isBuffer(encryptedBuffer) || encryptedBuffer.length < 17) {
      return null;
    }
    const iv = encryptedBuffer.subarray(0, 16);
    const data = encryptedBuffer.subarray(16);
    const decipher = crypto.createDecipheriv('aes-256-cbc', getEncryptionKey(), iv);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch (_) {
    return null;
  }
}

function maskPan(pan) {
  const clean = String(pan || '').trim().toUpperCase();
  if (clean.length !== 10) return clean ? `${clean.slice(0, 2)}****${clean.slice(-2)}` : null;
  return `${clean.slice(0, 5)}****${clean.slice(-1)}`;
}

function maskAadhaar(aadhaar) {
  const digits = String(aadhaar || '').replace(/\D/g, '');
  if (digits.length < 4) return null;
  return `XXXX-XXXX-${digits.slice(-4)}`;
}

function maskBankAccount(accountNumber) {
  const digits = String(accountNumber || '').replace(/\D/g, '');
  if (digits.length < 4) return null;
  return `${'X'.repeat(Math.max(4, digits.length - 4))}${digits.slice(-4)}`;
}

function normalizeStatus(status) {
  const s = String(status || 'not_started').trim().toLowerCase();
  if (s === 'approved') return 'verified';
  if (s === 'not_submitted' || s === 'unverified') return 'not_started';
  return s;
}

function computeCompletionPercentage(rec) {
  if (!rec) return 0;
  let score = 0;
  const panSt = normalizeStatus(rec.pan_verification_status);
  const aadhaarSt = normalizeStatus(rec.aadhaar_verification_status);
  const personalSt = normalizeStatus(rec.personal_details_status);
  const bankSt = normalizeStatus(rec.bank_verification_status);

  if (panSt === 'verified') score += 25;
  else if (panSt === 'pending' || rec.pan_number) score += 15;

  if (aadhaarSt === 'verified') score += 25;
  else if (aadhaarSt === 'pending' || rec.aadhaar_number) score += 15;

  if (personalSt === 'verified') score += 25;

  if (bankSt === 'verified') score += 25;
  else if (bankSt === 'pending' || rec.bank_account_masked) score += 15;

  return Math.min(100, score);
}

async function ensureUnifiedKycSchema() {
  if (schemaSynced) return;
  try {
    await db.execute(`
      CREATE TABLE IF NOT EXISTS kyc_records (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        user_id BIGINT UNSIGNED NOT NULL,
        application_ref_id VARCHAR(64) NULL,
        verification_status VARCHAR(40) NOT NULL DEFAULT 'not_started',
        kyc_type VARCHAR(50) DEFAULT 'Full KYC',
        document_type VARCHAR(50) DEFAULT 'Aadhaar & PAN',
        provider_reference VARCHAR(120) NULL,
        rejection_reason TEXT NULL,
        remarks TEXT NULL,
        kyc_step INT DEFAULT 1,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_kyc_user (user_id),
        INDEX idx_kyc_app_ref (application_ref_id)
      )
    `);

    const colsToAdd = [
      ['application_ref_id', 'VARCHAR(64) NULL'],
      ['pan_number', 'VARCHAR(30) NULL'],
      ['pan_encrypted', 'VARBINARY(255) NULL'],
      ['pan_name', 'VARCHAR(150) NULL'],
      ['pan_dob', 'DATE NULL'],
      ['pan_verification_status', "VARCHAR(30) DEFAULT 'not_started'"],
      ['pan_provider_ref', 'VARCHAR(120) NULL'],
      ['pan_provider_message', 'VARCHAR(255) NULL'],
      ['pan_verified_at', 'DATETIME NULL'],
      ['aadhaar_number', 'VARCHAR(30) NULL'],
      ['aadhaar_encrypted', 'VARBINARY(255) NULL'],
      ['aadhaar_client_id', 'VARCHAR(120) NULL'],
      ['aadhaar_consent_accepted', 'TINYINT(1) DEFAULT 0'],
      ['aadhaar_consent_at', 'DATETIME NULL'],
      ['aadhaar_verification_status', "VARCHAR(30) DEFAULT 'not_started'"],
      ['aadhaar_provider_ref', 'VARCHAR(120) NULL'],
      ['aadhaar_provider_message', 'VARCHAR(255) NULL'],
      ['aadhaar_verified_at', 'DATETIME NULL'],
      ['personal_details_status', "VARCHAR(30) DEFAULT 'not_started'"],
      ['bank_account_holder', 'VARCHAR(150) NULL'],
      ['bank_name', 'VARCHAR(120) NULL'],
      ['bank_account_masked', 'VARCHAR(40) NULL'],
      ['bank_account_encrypted', 'VARBINARY(255) NULL'],
      ['bank_ifsc', 'VARCHAR(20) NULL'],
      ['bank_verification_status', "VARCHAR(30) DEFAULT 'not_started'"],
      ['bank_provider_ref', 'VARCHAR(120) NULL'],
      ['bank_provider_message', 'VARCHAR(255) NULL'],
      ['bank_verified_at', 'DATETIME NULL'],
      ['completion_percentage', 'TINYINT UNSIGNED DEFAULT 0'],
      ['kyc_consent_accepted', 'TINYINT(1) DEFAULT 0'],
      ['kyc_consent_at', 'DATETIME NULL'],
      ['provider_response_summary', 'JSON NULL'],
      ['submission_date', 'DATETIME NULL'],
      ['verified_at', 'DATETIME NULL'],
      ['parent_relation', 'VARCHAR(50) NULL'],
      ['parent_name', 'VARCHAR(150) NULL']
    ];

    const [existing] = await db.execute('DESCRIBE kyc_records');
    const existingSet = new Set(existing.map((c) => c.Field));
    for (const [col, def] of colsToAdd) {
      if (!existingSet.has(col)) {
        await db.execute(`ALTER TABLE kyc_records ADD COLUMN ${col} ${def}`).catch(() => {});
      }
    }

    await db.execute(`
      CREATE TABLE IF NOT EXISTS kyc_documents (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        kyc_record_id BIGINT UNSIGNED NOT NULL,
        document_type VARCHAR(60) NOT NULL,
        secure_storage_key TEXT NULL,
        document_status VARCHAR(40) NOT NULL DEFAULT 'pending',
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_kyc_doc_rec (kyc_record_id)
      )
    `);

    await db.execute(`
      CREATE TABLE IF NOT EXISTS kyc_history (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        kyc_record_id BIGINT UNSIGNED NOT NULL,
        user_id BIGINT UNSIGNED NOT NULL,
        action VARCHAR(60) NOT NULL,
        previous_status VARCHAR(40) NULL,
        new_status VARCHAR(40) NOT NULL,
        remarks TEXT NULL,
        admin_id BIGINT UNSIGNED NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_kyc_hist_rec (kyc_record_id),
        INDEX idx_kyc_hist_user (user_id)
      )
    `);

    schemaSynced = true;
  } catch (err) {
    // Allow graceful behavior if DB is unavailable in unit-mocked tests
  }
}

async function appendKycHistory({
  kycRecordId,
  userId,
  action,
  actionType,
  previousStatus = null,
  newStatus,
  remarks = '',
  adminId = null,
  actorType = null
}) {
  try {
    const resolvedAction = action || actionType || 'UPDATED';
    const resolvedAdminId = actorType === 'admin' || adminId ? (adminId || null) : null;
    await db.execute(
      `INSERT INTO kyc_history (kyc_record_id, user_id, action, previous_status, new_status, remarks, admin_id)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [kycRecordId, userId, resolvedAction, previousStatus, newStatus, remarks || null, resolvedAdminId]
    );
  } catch (_) {}
}

/**
 * Central Wallet KYC Eligibility Reader.
 * Wallet module reads user's KYC status strictly from central kyc_records table.
 */
async function getCentralKycEligibility(userId) {
  await ensureUnifiedKycSchema();
  let rec = null;
  try {
    const [rows] = await db.execute(
      `SELECT id, application_ref_id, verification_status, rejection_reason,
              pan_verification_status, aadhaar_verification_status,
              personal_details_status, bank_verification_status, verified_at, submission_date
       FROM kyc_records
       WHERE user_id = ?
       ORDER BY id DESC
       LIMIT 1`,
      [userId]
    );
    rec = rows[0] || null;
  } catch (_) {}

  const rawStatus = rec ? normalizeStatus(rec.verification_status) : 'unverified';
  const isFullKyc = rawStatus === 'verified';
  const walletTier = isFullKyc ? 'Full KYC' : 'Minimum KYC';
  const maxWalletBalance = isFullKyc ? 200000.00 : 10000.00;
  const perTransactionLimit = isFullKyc ? 100000.00 : 10000.00;
  const dailyTransactionLimit = isFullKyc ? 200000.00 : 20000.00;
  const monthlyTransactionLimit = isFullKyc ? 500000.00 : 50000.00;

  let restrictionMessage = null;
  if (!isFullKyc) {
    if (rawStatus === 'rejected') {
      restrictionMessage = `KYC was rejected${rec?.rejection_reason ? `: ${rec.rejection_reason}` : ''}. Update your verification details to unlock ₹2,00,000 Full KYC limits.`;
    } else if (rawStatus === 'failed') {
      restrictionMessage = 'One or more third-party KYC checks failed. Please retry verification in KYC Verification to upgrade wallet limits.';
    } else if (rawStatus === 'pending' || rawStatus === 'under_review') {
      restrictionMessage = 'Your KYC application is pending provider/compliance verification. Minimum KYC limits apply until verified.';
    } else {
      restrictionMessage = 'Complete KYC Verification (PAN, Aadhaar, Personal Details & Bank Account) to unlock ₹2,00,000 Full KYC wallet limits.';
    }
  }

  return {
    kycStatus: rawStatus === 'not_started' ? 'unverified' : rawStatus,
    isFullKyc,
    walletTier,
    maxWalletBalance,
    perTransactionLimit,
    dailyTransactionLimit,
    monthlyTransactionLimit,
    applicationRefId: rec?.application_ref_id || null,
    rejectionReason: rec?.rejection_reason || null,
    restrictionMessage,
    verifiedAt: rec?.verified_at || null
  };
}

module.exports = {
  encryptSensitive,
  decryptSensitive,
  maskPan,
  maskAadhaar,
  maskBankAccount,
  normalizeStatus,
  computeCompletionPercentage,
  ensureUnifiedKycSchema,
  appendKycHistory,
  getCentralKycEligibility
};

