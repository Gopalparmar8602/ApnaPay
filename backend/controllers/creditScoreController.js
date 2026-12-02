const crypto = require('crypto');
const db = require('../config/db');
const zuelpayService = require('../services/zuelpayService');

let creditSchemaReady = false;

async function ensureCreditScoreSchema() {
  if (creditSchemaReady) return;
  try {
    await db.execute(`
      CREATE TABLE IF NOT EXISTS credit_score_requests (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        request_reference VARCHAR(64) NOT NULL UNIQUE,
        user_id BIGINT UNSIGNED NOT NULL,
        customer_name VARCHAR(150) NOT NULL,
        mobile VARCHAR(20) NOT NULL,
        pan_masked VARCHAR(20) NOT NULL,
        dob DATE NULL,
        credit_bureau VARCHAR(40) NOT NULL DEFAULT 'Experian',
        client_id VARCHAR(120) NULL,
        credit_score INT NULL,
        score_category VARCHAR(30) NULL,
        payment_history_pct DECIMAL(5,2) NULL,
        credit_utilization_pct DECIMAL(5,2) NULL,
        active_accounts INT UNSIGNED NOT NULL DEFAULT 0,
        closed_accounts INT UNSIGNED NOT NULL DEFAULT 0,
        default_accounts INT UNSIGNED NOT NULL DEFAULT 0,
        outstanding_balance DECIMAL(15,2) NOT NULL DEFAULT 0.00,
        total_enquiries INT UNSIGNED NOT NULL DEFAULT 0,
        report_date DATE NULL,
        consent_status VARCHAR(30) NOT NULL DEFAULT 'Consented',
        request_status VARCHAR(30) NOT NULL DEFAULT 'Successful',
        failure_reason VARCHAR(255) NULL,
        report_payload LONGTEXT NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_csr_user (user_id, created_at),
        INDEX idx_csr_status (request_status)
      )
    `);
    creditSchemaReady = true;
  } catch (err) {
    console.warn('[CreditScoreSchema] Initialization warning:', err.message);
  }
}

function maskPan(pan = '') {
  const s = String(pan || '').trim().toUpperCase();
  if (s.length !== 10) return '**********';
  return `${s.slice(0, 3)}****${s.slice(-3)}`;
}

function generateRequestRef() {
  return `CR-ZPL-${Date.now().toString().slice(-8)}-${crypto.randomInt(1000, 9999)}`;
}

function parseStoredPayload(raw) {
  if (!raw) return null;
  if (typeof raw === 'object') return raw;
  try {
    return JSON.parse(raw);
  } catch (_) {
    return null;
  }
}

exports.ensureCreditScoreSchema = ensureCreditScoreSchema;

/**
 * GET /api/credit-score/prefill
 * Returns logged-in customer's safe profile defaults + provider configuration status
 */
exports.getPrefill = async (req, res) => {
  await ensureCreditScoreSchema();
  try {
    const userId = req.user?.userId || req.user?.id;
    let userRow = {};

    try {
      const [rows] = await db.execute(
        `SELECT u.id, u.full_name, u.phone, p.date_of_birth
         FROM users u
         LEFT JOIN user_profiles p ON u.id = p.user_id
         WHERE u.id = ?
         LIMIT 1`,
        [userId]
      );
      if (rows.length > 0) userRow = rows[0];
    } catch (_) {
      // Fallback to basic users lookup
      const [rows] = await db.execute(
        'SELECT id, full_name, phone FROM users WHERE id = ? LIMIT 1',
        [userId]
      ).catch(() => [[]]);
      if (rows.length > 0) userRow = rows[0];
    }

    const [recentRows] = await db.execute(
      `SELECT id, request_reference, customer_name, mobile, pan_masked, credit_bureau,
              client_id, credit_score, score_category, payment_history_pct,
              credit_utilization_pct, active_accounts, closed_accounts, default_accounts,
              outstanding_balance, report_date, request_status, failure_reason, created_at
       FROM credit_score_requests
       WHERE user_id = ?
       ORDER BY created_at DESC
       LIMIT 10`,
      [userId]
    ).catch(() => [[]]);

    const latestSuccess = recentRows.find((r) => r.request_status === 'Successful' && r.credit_score);

    return res.status(200).json({
      success: true,
      data: {
        configured: zuelpayService.isConfigured(),
        prefill: {
          name: userRow.full_name || '',
          mobile: String(userRow.phone || '').replace(/\D/g, '').slice(-10),
          dob: userRow.date_of_birth ? String(userRow.date_of_birth).slice(0, 10) : ''
        },
        latestSummary: latestSuccess || null,
        recentRequests: recentRows
      }
    });
  } catch (err) {
    console.error('Credit score prefill error:', err.message);
    return res.status(500).json({
      success: false,
      message: 'Failed to load credit score profile defaults.'
    });
  }
};

/**
 * POST /api/credit-score/check
 * Calls ZuelPay POST /verification/experian_report (or equifax_report) with user consent
 */
exports.checkCreditScore = async (req, res) => {
  await ensureCreditScoreSchema();
  const userId = req.user?.userId || req.user?.id;

  const {
    name,
    mobile,
    pan,
    dob = null,
    bureau = 'EXPERIAN',
    consentAccepted
  } = req.body || {};

  const cleanName = String(name || '').trim();
  const cleanMobile = String(mobile || '').replace(/\D/g, '').slice(-10);
  const cleanPan = String(pan || '').trim().toUpperCase();
  const cleanDob = dob ? String(dob).trim().slice(0, 10) : null;
  const selectedBureau = String(bureau || 'EXPERIAN').trim().toUpperCase() === 'EQUIFAX' ? 'Equifax' : 'Experian';

  if (cleanName.length < 2 || cleanName.length > 120) {
    return res.status(400).json({
      success: false,
      code: 'INVALID_NAME',
      message: 'Please enter a valid full name as per your PAN card.'
    });
  }

  if (!/^[6-9]\d{9}$/.test(cleanMobile)) {
    return res.status(400).json({
      success: false,
      code: 'INVALID_MOBILE',
      message: 'Please enter a valid 10-digit Indian mobile number.'
    });
  }

  if (!/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/.test(cleanPan)) {
    return res.status(400).json({
      success: false,
      code: 'INVALID_PAN',
      message: 'Please enter a valid 10-character PAN number (e.g., ABCDE1234F).'
    });
  }

  if (cleanDob && !/^\d{4}-\d{2}-\d{2}$/.test(cleanDob)) {
    return res.status(400).json({
      success: false,
      code: 'INVALID_DOB',
      message: 'Date of birth must be in YYYY-MM-DD format.'
    });
  }

  if (consentAccepted !== true) {
    return res.status(400).json({
      success: false,
      code: 'CONSENT_REQUIRED',
      message: 'Customer consent is mandatory before fetching a credit bureau report.'
    });
  }

  const requestReference = generateRequestRef();
  const panMasked = maskPan(cleanPan);

  try {
    const providerResult = selectedBureau === 'Equifax'
      ? await zuelpayService.fetchEquifaxReport({ pan: cleanPan, name: cleanName, mobile: cleanMobile })
      : await zuelpayService.fetchExperianReport({ pan: cleanPan, name: cleanName, mobile: cleanMobile });

    if (!providerResult.ok) {
      const failureReason = String(providerResult.message || 'ZuelPay verification request failed.').slice(0, 250);
      await db.execute(
        `INSERT INTO credit_score_requests
         (request_reference, user_id, customer_name, mobile, pan_masked, dob, credit_bureau,
          consent_status, request_status, failure_reason, report_date)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'Consented', 'Failed', ?, CURDATE())`,
        [requestReference, userId, cleanName, cleanMobile, panMasked, cleanDob, selectedBureau, failureReason]
      ).catch(() => {});

      const status = providerResult.code === 'ZUELPAY_TIMEOUT' ? 504 : 502;
      return res.status(status).json({
        success: false,
        code: providerResult.code || 'ZUELPAY_CREDIT_REPORT_FAILED',
        detectedIp: providerResult.detectedIp || null,
        requestReference,
        message: failureReason
      });
    }

    const report = providerResult.normalized;
    const summary = report.summary || {};
    const storedReport = {
      ...report,
      pan: panMasked,
      requestReference,
      dob: cleanDob
    };

    const [insertRes] = await db.execute(
      `INSERT INTO credit_score_requests
       (request_reference, user_id, customer_name, mobile, pan_masked, dob, credit_bureau,
        client_id, credit_score, score_category, payment_history_pct, credit_utilization_pct,
        active_accounts, closed_accounts, default_accounts, outstanding_balance, total_enquiries,
        report_date, consent_status, request_status, report_payload)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Consented', 'Successful', ?)`,
      [
        requestReference,
        userId,
        report.name || cleanName,
        cleanMobile,
        panMasked,
        cleanDob,
        report.bureau || selectedBureau,
        report.clientId || null,
        report.creditScore || null,
        report.scoreCategory || null,
        summary.onTimePaymentPct ?? null,
        summary.creditUtilizationPct ?? null,
        summary.activeAccounts ?? 0,
        summary.closedAccounts ?? 0,
        summary.defaultAccounts ?? 0,
        summary.outstandingAll ?? 0,
        1,
        report.reportDate || new Date().toISOString().slice(0, 10),
        JSON.stringify(storedReport)
      ]
    );

    return res.status(200).json({
      success: true,
      message: `${selectedBureau} credit report retrieved successfully.`,
      data: {
        id: insertRes.insertId,
        requestReference,
        report: storedReport
      }
    });
  } catch (err) {
    const status = err.status || 502;
    const errMsg = String(err.message || 'Credit bureau gateway error.').slice(0, 250);

    await db.execute(
      `INSERT INTO credit_score_requests
       (request_reference, user_id, customer_name, mobile, pan_masked, dob, credit_bureau,
        consent_status, request_status, failure_reason, report_date)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'Consented', 'Failed', ?, CURDATE())`,
      [requestReference, userId, cleanName, cleanMobile, panMasked, cleanDob, selectedBureau, errMsg]
    ).catch(() => {});

    return res.status(status).json({
      success: false,
      code: err.code || 'CREDIT_SCORE_GATEWAY_ERROR',
      requestReference,
      message: errMsg
    });
  }
};

/**
 * GET /api/credit-score/history
 * Returns authenticated user's credit score checks and longitudinal deltas
 */
exports.getHistory = async (req, res) => {
  await ensureCreditScoreSchema();
  try {
    const userId = req.user?.userId || req.user?.id;
    const [rows] = await db.execute(
      `SELECT id, request_reference, customer_name, mobile, pan_masked, dob, credit_bureau,
              client_id, credit_score, score_category, payment_history_pct, credit_utilization_pct,
              active_accounts, closed_accounts, default_accounts, outstanding_balance,
              report_date, consent_status, request_status, failure_reason, created_at
       FROM credit_score_requests
       WHERE user_id = ?
       ORDER BY created_at DESC
       LIMIT 30`,
      [userId]
    );

    const lastSeenScoreByBureau = {};
    const chronoAsc = [...rows].reverse();
    const enrichedAsc = chronoAsc.map((row) => {
      if (row.request_status !== 'Successful' || !row.credit_score) {
        return { ...row, previous_score: null, score_change: null };
      }
      const key = row.credit_bureau || 'Experian';
      const prev = lastSeenScoreByBureau[key] ?? null;
      const delta = prev !== null ? Number(row.credit_score) - Number(prev) : 0;
      lastSeenScoreByBureau[key] = Number(row.credit_score);
      return {
        ...row,
        previous_score: prev,
        score_change: delta
      };
    });

    return res.status(200).json({
      success: true,
      count: enrichedAsc.length,
      history: enrichedAsc.reverse()
    });
  } catch (err) {
    console.error('Credit score history error:', err.message);
    return res.status(500).json({
      success: false,
      message: 'Failed to load credit score history.'
    });
  }
};

/**
 * GET /api/credit-score/reports/:id
 * Returns full normalized credit report for a saved inquiry owned by the user
 */
exports.getReportById = async (req, res) => {
  await ensureCreditScoreSchema();
  try {
    const userId = req.user?.userId || req.user?.id;
    const { id } = req.params;
    const isNumeric = /^\d+$/.test(String(id || ''));

    const [rows] = await db.execute(
      `SELECT * FROM credit_score_requests
       WHERE user_id = ? AND ${isNumeric ? 'id = ?' : 'request_reference = ?'}
       LIMIT 1`,
      [userId, isNumeric ? Number(id) : String(id)]
    );

    if (rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'Credit report record not found.'
      });
    }

    const row = rows[0];
    const parsed = parseStoredPayload(row.report_payload);

    return res.status(200).json({
      success: true,
      data: {
        id: row.id,
        requestReference: row.request_reference,
        status: row.request_status,
        failureReason: row.failure_reason || null,
        createdAt: row.created_at,
        report: parsed || {
          bureau: row.credit_bureau,
          clientId: row.client_id,
          name: row.customer_name,
          mobile: row.mobile,
          pan: row.pan_masked,
          creditScore: row.credit_score,
          scoreCategory: row.score_category,
          scoreRange: '300 - 900',
          reportDate: row.report_date,
          summary: {
            totalAccounts: (row.active_accounts || 0) + (row.closed_accounts || 0),
            activeAccounts: row.active_accounts || 0,
            closedAccounts: row.closed_accounts || 0,
            defaultAccounts: row.default_accounts || 0,
            outstandingAll: Number(row.outstanding_balance || 0),
            onTimePaymentPct: row.payment_history_pct !== null ? Number(row.payment_history_pct) : null,
            creditUtilizationPct: row.credit_utilization_pct !== null ? Number(row.credit_utilization_pct) : null
          },
          accounts: []
        }
      }
    });
  } catch (err) {
    console.error('Credit score detail error:', err.message);
    return res.status(500).json({
      success: false,
      message: 'Failed to retrieve saved credit report.'
    });
  }
};
