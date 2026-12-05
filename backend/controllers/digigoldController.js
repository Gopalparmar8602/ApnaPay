const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const db = require('../config/db');
const zuelpayService = require('../services/zuelpayService');
const bullionMarketService = require('../services/bullionMarketService');
const { verifyUserMpin } = require('../services/mpinService');

let dgSchemaReady = false;

async function ensureDigiGoldSchema() {
  if (dgSchemaReady) return;
  try {
    await bullionMarketService.ensureBullionSchema();

    await db.execute(`
      CREATE TABLE IF NOT EXISTS digigold_accounts (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        user_id BIGINT UNSIGNED NOT NULL UNIQUE,
        customer_id VARCHAR(64) NOT NULL,
        customer_name VARCHAR(150) NULL,
        pan_masked VARCHAR(20) NULL,
        aadhaar_last4 VARCHAR(10) NULL,
        customer_mobile VARCHAR(20) NULL,
        customer_email VARCHAR(150) NULL,
        customer_address VARCHAR(255) NULL,
        kyc_status VARCHAR(30) NOT NULL DEFAULT 'pending',
        bank_id VARCHAR(64) NULL,
        bank_account_masked VARCHAR(40) NULL,
        bank_ifsc VARCHAR(20) NULL,
        bank_name VARCHAR(120) NULL,
        gold_balance_grams DECIMAL(15,4) NOT NULL DEFAULT 0.0000,
        silver_balance_grams DECIMAL(15,4) NOT NULL DEFAULT 0.0000,
        is_demo TINYINT(1) NOT NULL DEFAULT 1,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      )
    `);
    try {
      const [cols] = await db.execute('DESCRIBE digigold_accounts');
      const colNames = cols.map((c) => c.Field);
      const extraAccCols = [
        ['pan_masked', 'VARCHAR(20) NULL'],
        ['aadhaar_last4', 'VARCHAR(10) NULL'],
        ['customer_mobile', 'VARCHAR(20) NULL'],
        ['customer_email', 'VARCHAR(150) NULL'],
        ['customer_address', 'VARCHAR(255) NULL'],
        ['kyc_status', "VARCHAR(30) NOT NULL DEFAULT 'pending'"],
        ['gold_balance_grams', 'DECIMAL(15,4) NOT NULL DEFAULT 0.0000'],
        ['silver_balance_grams', 'DECIMAL(15,4) NOT NULL DEFAULT 0.0000'],
        ['is_demo', 'TINYINT(1) NOT NULL DEFAULT 1']
      ];
      for (const [cName, cDef] of extraAccCols) {
        if (!colNames.includes(cName)) {
          await db.execute(`ALTER TABLE digigold_accounts ADD COLUMN ${cName} ${cDef}`);
        }
      }
    } catch (_) {}

    await db.execute(`
      CREATE TABLE IF NOT EXISTS digigold_rates (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        block_id VARCHAR(64) NOT NULL UNIQUE,
        buy_rate DECIMAL(12,2) NOT NULL,
        sell_rate DECIMAL(12,2) NOT NULL,
        tax_pct DECIMAL(5,2) NOT NULL DEFAULT 3.00,
        is_demo TINYINT(1) NOT NULL DEFAULT 1,
        expires_at DATETIME NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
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
        rate_per_gram DECIMAL(12,2) NULL,
        quantity_grams VARCHAR(30) NULL,
        net_amount DECIMAL(15,2) NULL,
        amount DECIMAL(15,2) NOT NULL,
        gst_amount DECIMAL(15,2) NULL,
        status VARCHAR(20) NOT NULL DEFAULT 'simulated',
        tlid VARCHAR(100) NULL,
        utr VARCHAR(100) NULL,
        failure_reason VARCHAR(255) NULL,
        transaction_id BIGINT UNSIGNED NULL,
        idempotency_key VARCHAR(80) NULL,
        is_demo TINYINT(1) NOT NULL DEFAULT 1,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_dg_user (user_id, created_at),
        INDEX idx_dg_idemp (user_id, idempotency_key)
      )
    `);
    try {
      const [ordCols] = await db.execute('DESCRIBE digigold_orders');
      const ordNames = ordCols.map((c) => c.Field);
      const extraOrdCols = [
        ['rate_per_gram', 'DECIMAL(12,2) NULL'],
        ['net_amount', 'DECIMAL(15,2) NULL'],
        ['is_demo', 'TINYINT(1) NOT NULL DEFAULT 1']
      ];
      for (const [cName, cDef] of extraOrdCols) {
        if (!ordNames.includes(cName)) {
          await db.execute(`ALTER TABLE digigold_orders ADD COLUMN ${cName} ${cDef}`);
        }
      }
    } catch (_) {}

    dgSchemaReady = true;
  } catch (err) {
    console.warn('[DigiGoldSchema] Warning:', err.message);
  }
}

ensureDigiGoldSchema().catch(() => {});

async function saveRateQuoteToDb({ blockId, buyRate, sellRate, taxPct, isDemo = true }) {
  if (!blockId) return;
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
  await db.execute(
    `INSERT INTO digigold_rates (block_id, buy_rate, sell_rate, tax_pct, is_demo, expires_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE buy_rate = VALUES(buy_rate), sell_rate = VALUES(sell_rate), expires_at = VALUES(expires_at)`,
    [String(blockId), Number(buyRate), Number(sellRate), Number(taxPct ?? 3), isDemo ? 1 : 0, expiresAt]
  ).catch(() => {});
}

async function resolveQuoteRates(blockId) {
  if (blockId) {
    const [rows] = await db.execute(
      `SELECT buy_rate, sell_rate, tax_pct FROM digigold_rates WHERE block_id = ? LIMIT 1`,
      [String(blockId)]
    ).catch(() => [[]]);
    if (rows && rows.length > 0 && Number(rows[0].buy_rate) > 0) {
      return {
        buyRate: Number(rows[0].buy_rate),
        sellRate: Number(rows[0].sell_rate),
        taxPct: Number(rows[0].tax_pct ?? bullionMarketService.GST_TAX_PCT)
      };
    }
  }
  const snapshot = await bullionMarketService.getMarketRates();
  return {
    buyRate: snapshot.indicativeQuotes.buyRatePerGram,
    sellRate: snapshot.indicativeQuotes.sellRatePerGram,
    taxPct: snapshot.indicativeQuotes.gstPct
  };
}

function generateMerchantOrderId(prefix = 'DGSIM') {
  return `${prefix}${Date.now().toString().slice(-10)}${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
}

async function verifyMpinSafe(userId, mpin) {
  if (typeof verifyUserMpin === 'function') {
    const res = await verifyUserMpin(userId, mpin);
    if (!res.ok) {
      const err = new Error(res.message || 'Invalid MPIN.');
      err.status = res.status || 401;
      err.code = res.code || 'INVALID_MPIN';
      throw err;
    }
    return true;
  }
  const cleanMpin = String(mpin || '').trim();
  if (!/^\d{4,6}$/.test(cleanMpin)) {
    const err = new Error('Enter your 4-6 digit MPIN.');
    err.status = 400;
    err.code = 'MPIN_REQUIRED';
    throw err;
  }
  const [uRows] = await db.execute('SELECT mpin_hash FROM users WHERE id = ? LIMIT 1', [userId]);
  if (!uRows.length || !uRows[0].mpin_hash || !(await bcrypt.compare(cleanMpin, uRows[0].mpin_hash))) {
    const err = new Error('Incorrect MPIN.');
    err.status = 401;
    err.code = 'INVALID_MPIN';
    throw err;
  }
  return true;
}

/**
 * 1. GET /api/digital-gold/market-rates
 */
exports.getMarketRates = async (req, res) => {
  await ensureDigiGoldSchema();
  try {
    const forceRefresh = req.query?.refresh === '1' || req.query?.force === '1';
    const snapshot = await bullionMarketService.getMarketRates({ forceRefresh });
    return res.status(200).json({
      success: true,
      data: snapshot
    });
  } catch (err) {
    return res.status(err.status || 503).json({
      success: false,
      code: err.code || 'BULLION_API_UNAVAILABLE',
      message: err.message || 'Unable to fetch market bullion rates.'
    });
  }
};

/**
 * 2. GET /api/digital-gold/market-history
 */
exports.getMarketHistory = async (req, res) => {
  await ensureDigiGoldSchema();
  try {
    const limit = Math.min(100, Math.max(1, parseInt(req.query?.limit, 10) || 30));
    const rateType = req.query?.rateType ? String(req.query.rateType).trim() : null;
    const [history, metalHistory] = await Promise.all([
      bullionMarketService.getMarketHistory({ limit }),
      bullionMarketService.getMetalPriceHistory({ limit: Math.min(120, limit * 4), rateType })
    ]);
    return res.status(200).json({
      success: true,
      data: {
        count: history.length,
        history,
        metalHistoryCount: metalHistory.length,
        metalHistory
      }
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      message: err.message || 'Unable to load bullion market history.'
    });
  }
};

/**
 * 3. GET /api/digital-gold/sync-status
 */
exports.getSyncStatus = async (req, res) => {
  await ensureDigiGoldSchema();
  try {
    const status = await bullionMarketService.getSyncStatus();
    return res.status(200).json({
      success: true,
      data: status
    });
  } catch (err) {
    return res.status(500).json({
      success: false,
      message: err.message || 'Unable to load bullion sync status.'
    });
  }
};

/**
 * 4. POST /api/digital-gold/sync
 */
exports.syncMarketRates = async (req, res) => {
  await ensureDigiGoldSchema();
  try {
    const forceRefresh = req.query?.refresh === '1' || req.body?.forceRefresh === true;
    const result = await bullionMarketService.syncBullionRates({
      trigger: 'manual_endpoint',
      forceRefresh,
      includeSpot: true
    });
    return res.status(200).json({
      success: true,
      synced: result.synced,
      notModified: Boolean(result.notModified),
      insertedHistoryRow: Boolean(result.insertedHistoryRow),
      duplicateSkipped: Boolean(result.duplicateSkipped),
      staleFallback: Boolean(result.staleFallback),
      error: result.error || null,
      data: result.snapshot
    });
  } catch (err) {
    return res.status(err.status || 503).json({
      success: false,
      code: err.code || 'BULLION_API_UNAVAILABLE',
      message: err.message || 'Bullion market sync failed.'
    });
  }
};

/**
 * 5. GET /api/digigold/live-rate (Supports ?rateSource=ibja|spot strictly separated)
 */
exports.getLiveRate = async (req, res) => {
  await ensureDigiGoldSchema();
  try {
    const forceRefresh = req.query?.refresh === '1';
    const rateSource = String(req.query?.rateSource || 'ibja').toLowerCase() === 'spot' ? 'spot' : 'ibja';
    const snapshot = await bullionMarketService.getMarketRates({ forceRefresh });

    let quoteSource = snapshot.indicativeQuotes;
    let blockPrefix = 'DGBLK-IBJA';
    let sourceStale = Boolean(snapshot.stale);
    let sourceError = snapshot.apiError || null;

    if (rateSource === 'spot') {
      if (!snapshot.liveSpot?.connected || !snapshot.liveSpot?.indicativeQuotes) {
        return res.status(503).json({
          success: false,
          code: 'SPOT_API_UNAVAILABLE',
          message: snapshot.liveSpot?.error || 'Live international spot feed is currently unavailable.'
        });
      }
      quoteSource = snapshot.liveSpot.indicativeQuotes;
      blockPrefix = 'DGBLK-SPOT';
      sourceStale = Boolean(snapshot.liveSpot.stale);
      sourceError = snapshot.liveSpot.error || null;
    }

    const gBuy = quoteSource.buyRatePerGram;
    const gSell = quoteSource.sellRatePerGram;
    const tax = quoteSource.gstPct;
    const blockId = `${blockPrefix}-${Date.now()}`;

    await saveRateQuoteToDb({
      blockId,
      buyRate: gBuy,
      sellRate: gSell,
      taxPct: tax,
      isDemo: true
    });

    return res.status(200).json({
      success: true,
      data: {
        ok: true,
        isDemo: true,
        isSimulation: true,
        isIndicative: true,
        rateSource,
        gBuy,
        gSell,
        tax,
        benchmark24kPerGram: quoteSource.benchmark24kPerGram,
        buySpreadPct: quoteSource.buySpreadPct,
        sellSpreadPct: quoteSource.sellSpreadPct,
        blockId,
        stale: sourceStale,
        apiError: sourceError,
        spotIndicativeQuotes: snapshot.liveSpot?.indicativeQuotes || null,
        marketSnapshot: snapshot,
        notice: sourceStale
          ? `Showing last valid ${rateSource === 'spot' ? 'Spot' : 'IBJA'} rate; latest refresh failed: ${sourceError}`
          : `${rateSource === 'spot' ? 'Live International Spot' : 'Official IBJA Benchmark'} rate active. Buy/Sell quotes are indicative for Demo Simulation (no real wallet debit or custody).`
      }
    });
  } catch (err) {
    return res.status(err.status || 503).json({
      success: false,
      code: err.code || 'BULLION_API_UNAVAILABLE',
      message: err.message || 'Live bullion market rate temporarily unavailable.'
    });
  }
};

/**
 * 6. GET /api/digigold/account
 */
exports.getMyAccount = async (req, res) => {
  await ensureDigiGoldSchema();
  const userId = req.user?.userId || req.user?.id;
  try {
    const [accRows] = await db.execute('SELECT * FROM digigold_accounts WHERE user_id = ? LIMIT 1', [userId]);
    let account = accRows[0] || null;

    // Cross-check central KYC verification record truthfully
    let centralKycStatus = 'not_started';
    try {
      const [kycRows] = await db.execute(
        'SELECT status, pan_status, aadhaar_status FROM kyc_records WHERE user_id = ? ORDER BY id DESC LIMIT 1',
        [userId]
      );
      if (kycRows.length > 0) {
        centralKycStatus = String(kycRows[0].status || 'not_started').toLowerCase();
      }
    } catch (_) {}

    if (account) {
      // Do not falsely report verified unless central KYC verified or live non-demo provider confirmed it
      const effectiveStatus =
        centralKycStatus === 'verified'
          ? 'verified'
          : account.is_demo === 0 && account.kyc_status === 'verified'
            ? 'verified'
            : account.kyc_status === 'rejected' || centralKycStatus === 'rejected'
              ? 'rejected'
              : 'pending';

      account = {
        ...account,
        kyc_status: effectiveStatus,
        gold_balance_grams: 0,
        silver_balance_grams: 0
      };
    }

    const [orders] = await db.execute(
      `SELECT id, agent_id, order_type, rate_per_gram, quantity_grams, net_amount, amount, gst_amount, status, tlid, utr, failure_reason, is_demo, created_at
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
        centralKycStatus,
        custodyMode: 'SIMULATION_ONLY',
        custodyDisclaimer: 'No physical gold custodian is connected. Holdings are not fabricated and wallet funds are not debited.',
        providerProfile: account
          ? {
              ok: true,
              isDemo: true,
              isSimulation: true,
              kycStatus: account.kyc_status,
              customerName: account.customer_name,
              goldBalance: 0,
              silverBalance: 0,
              bankAccount: account.bank_account_masked,
              bankIfsc: account.bank_ifsc,
              bankName: account.bank_name
            }
          : null,
        orders,
        prefill: uRows[0] ? { name: uRows[0].full_name, mobile: uRows[0].phone, email: uRows[0].email } : {}
      }
    });
  } catch {
    return res.status(500).json({ success: false, message: 'Failed to load Digital Gold account.' });
  }
};

/**
 * 7. POST /api/digigold/register - Activate Digital Gold Profile & Honest KYC Status
 */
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
    // Check central Unified KYC verification status first
    let centralVerified = false;
    try {
      const [kycRows] = await db.execute(
        'SELECT status FROM kyc_records WHERE user_id = ? ORDER BY id DESC LIMIT 1',
        [userId]
      );
      centralVerified = kycRows[0]?.status === 'verified';
    } catch (_) {}

    let providerVerified = false;
    let customerId = `DG-SIM-${userId}-${crypto.randomInt(1000, 9999)}`;
    let statusMessage = centralVerified
      ? 'Digital Gold profile linked to your verified Unified KYC.'
      : 'Digital Gold profile saved with Pending KYC. Complete Unified KYC Verification to verify your account.';

    if (typeof zuelpayService?.addDigiGoldCustomer === 'function') {
      try {
        const resp = await zuelpayService.addDigiGoldCustomer({
          customerName,
          customerPan,
          customerAadhaar,
          customerMobile,
          customerEmail,
          customerAddress
        });
        if (resp?.ok && resp.customerId) {
          providerVerified = true;
          customerId = resp.customerId;
          statusMessage = resp.message || 'Digital Gold account verified with provider.';
        }
      } catch (_) {}
    }

    const finalKycStatus = providerVerified || centralVerified ? 'verified' : 'pending';
    const cleanPan = String(customerPan || '').trim().toUpperCase();
    const panMasked = `${cleanPan.slice(0, 5)}****${cleanPan.slice(-1)}`;
    const aadhaarLast4 = String(customerAadhaar || '').replace(/\D/g, '').slice(-4);
    const cleanMobile = String(customerMobile || '').replace(/\D/g, '').slice(-10);

    await db.execute(
      `INSERT INTO digigold_accounts (
          user_id, customer_id, customer_name, pan_masked, aadhaar_last4,
          customer_mobile, customer_email, customer_address, kyc_status, is_demo
       )
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE
          customer_id = VALUES(customer_id),
          customer_name = VALUES(customer_name),
          pan_masked = VALUES(pan_masked),
          aadhaar_last4 = VALUES(aadhaar_last4),
          customer_mobile = VALUES(customer_mobile),
          customer_email = VALUES(customer_email),
          customer_address = VALUES(customer_address),
          kyc_status = VALUES(kyc_status),
          is_demo = VALUES(is_demo)`,
      [
        userId,
        customerId,
        String(customerName).trim(),
        panMasked,
        aadhaarLast4,
        cleanMobile,
        String(customerEmail).trim(),
        String(customerAddress || 'India').trim().slice(0, 250),
        finalKycStatus,
        providerVerified ? 0 : 1
      ]
    );

    return res.status(200).json({
      success: true,
      isDemo: !providerVerified,
      kycStatus: finalKycStatus,
      message: statusMessage,
      data: {
        customerId,
        kycStatus: finalKycStatus,
        isDemo: !providerVerified
      }
    });
  } catch (err) {
    return res.status(err.status || 500).json({ success: false, code: err.code, message: err.message });
  }
};

/**
 * 8. POST /api/digigold/calculate - Transparent Indicative Quote Calculation
 */
exports.calculateRate = async (req, res) => {
  const { goldRate, type = 'buy', amount, rateSource } = req.body || {};
  const amt = parseFloat(amount);
  if (!amt || amt <= 0) {
    return res.status(400).json({ success: false, message: 'Valid positive amount or gram quantity is required.' });
  }

  try {
    const snapshot = await bullionMarketService.getMarketRates();
    const cleanType = String(type || 'buy').toLowerCase() === 'sell' ? 'sell' : 'buy';
    const normalizedSource = rateSource ? (String(rateSource).toLowerCase() === 'spot' ? 'spot' : 'ibja') : null;

    let selectedQuotes = snapshot.indicativeQuotes;
    if (normalizedSource === 'spot') {
      if (!snapshot.liveSpot?.connected || !snapshot.liveSpot?.indicativeQuotes) {
        return res.status(503).json({
          success: false,
          code: 'SPOT_API_UNAVAILABLE',
          message: snapshot.liveSpot?.error || 'Live international spot feed is currently unavailable.'
        });
      }
      selectedQuotes = snapshot.liveSpot.indicativeQuotes;
    }

    const benchmarkPerGram = selectedQuotes.benchmark24kPerGram;
    const defaultIndicativeRate =
      cleanType === 'sell' ? selectedQuotes.sellRatePerGram : selectedQuotes.buyRatePerGram;
    const effectiveRate = !normalizedSource && Number(goldRate) > 0 ? Number(goldRate) : defaultIndicativeRate;
    const gstPct = selectedQuotes.gstPct;
    const spreadPct =
      cleanType === 'sell' ? selectedQuotes.sellSpreadPct : selectedQuotes.buySpreadPct;

    const netPayment =
      cleanType === 'buy' ? Number((amt / (1 + gstPct / 100)).toFixed(2)) : Number((amt * effectiveRate).toFixed(2));
    const totalGst = cleanType === 'buy' ? Number((amt - netPayment).toFixed(2)) : 0;
    const weightGrams = cleanType === 'buy' ? (netPayment / effectiveRate).toFixed(4) : Number(amt).toFixed(4);

    return res.status(200).json({
      success: true,
      data: {
        ok: true,
        isDemo: true,
        isIndicative: true,
        rateSource: normalizedSource || 'ibja',
        benchmarkPerGram,
        indicativeRatePerGram: effectiveRate,
        spreadPct,
        gstPct,
        rates: {
          net_payment: netPayment,
          total_gst: totalGst,
          final_weight_gram: weightGrams
        },
        total: cleanType === 'buy' ? amt : netPayment,
        disclaimer: selectedQuotes.disclaimer
      }
    });
  } catch (err) {
    return res.status(err.status || 503).json({
      success: false,
      code: err.code || 'BULLION_API_UNAVAILABLE',
      message: err.message || 'Unable to compute indicative quote.'
    });
  }
};

/**
 * 9. POST /api/digigold/buy - DEMO SIMULATION ONLY (No real wallet debit, no fake ownership)
 */
exports.buyGold = async (req, res) => {
  await ensureDigiGoldSchema();
  const userId = req.user?.userId || req.user?.id;
  const { customerId: bodyCusId, blockId, amount, mpin, idempotencyKey } = req.body || {};
  const payAmt = parseFloat(amount);

  if (!payAmt || isNaN(payAmt) || payAmt < 10 || payAmt > 200000) {
    return res.status(400).json({
      success: false,
      code: 'INVALID_AMOUNT',
      message: 'Simulated quote amount must be between ₹10 and ₹2,00,000.'
    });
  }

  let customerId = bodyCusId ? String(bodyCusId).trim() : '';
  if (!customerId) {
    const [accRows] = await db.execute('SELECT customer_id FROM digigold_accounts WHERE user_id = ? LIMIT 1', [userId]);
    customerId = accRows[0]?.customer_id || '';
  }
  if (!customerId) {
    return res.status(400).json({
      success: false,
      code: 'NO_DIGIGOLD_ACCOUNT',
      message: 'Please activate your Digital Gold profile first.'
    });
  }
  if (!blockId) {
    return res.status(400).json({
      success: false,
      code: 'MISSING_BLOCK_ID',
      message: 'Live rate blockId is required. Refresh market rates first.'
    });
  }

  try {
    await verifyMpinSafe(userId, mpin);
  } catch (err) {
    return res.status(err.status || 401).json({ success: false, code: err.code, message: err.message });
  }

  if (idempotencyKey) {
    const [dupRows] = await db.execute(
      `SELECT * FROM digigold_orders WHERE user_id = ? AND idempotency_key = ? LIMIT 1`,
      [userId, String(idempotencyKey)]
    ).catch(() => [[]]);
    if (dupRows.length > 0) {
      return res.status(200).json({
        success: true,
        idempotentReplay: true,
        isSimulation: true,
        walletDebited: false,
        fakeHoldingsCreated: false,
        data: dupRows[0]
      });
    }
  }

  const quoted = await resolveQuoteRates(blockId);
  const netAmt = Number((payAmt / (1 + quoted.taxPct / 100)).toFixed(2));
  const gstAmt = Number((payAmt - netAmt).toFixed(2));
  const qtyStr = (netAmt / quoted.buyRate).toFixed(4);
  const merchantOrderId = generateMerchantOrderId('DGSIMB');
  const simRef = `SIM-${Date.now()}`;

  const [ordRes] = await db.execute(
    `INSERT INTO digigold_orders (
       agent_id, user_id, order_type, customer_id, block_id, rate_per_gram, quantity_grams,
       net_amount, amount, gst_amount, status, tlid, idempotency_key, is_demo
     )
     VALUES (?, ?, 'SIM_BUY', ?, ?, ?, ?, ?, ?, ?, 'simulated', ?, ?, 1)`,
    [merchantOrderId, userId, customerId, String(blockId), quoted.buyRate, qtyStr, netAmt, payAmt, gstAmt, simRef, idempotencyKey || null]
  );

  return res.status(200).json({
    success: true,
    status: 'SIMULATED',
    isSimulation: true,
    walletDebited: false,
    fakeHoldingsCreated: false,
    message: `Demo simulation recorded for ${qtyStr}g indicative 24K Gold quote (₹${payAmt.toFixed(2)}). No wallet balance was debited and no real gold custody was created.`,
    data: {
      orderId: ordRes.insertId,
      merchantOrderId,
      tlid: simRef,
      indicativeRatePerGram: quoted.buyRate,
      quantityGrams: qtyStr,
      rates: {
        net_payment: netAmt,
        total_gst: gstAmt,
        final_weight_gram: qtyStr
      },
      amount: payAmt,
      walletDebited: false,
      fakeHoldingsCreated: false
    }
  });
};

/**
 * 10. POST /api/digigold/add-bank
 */
exports.addBankAccount = async (req, res) => {
  await ensureDigiGoldSchema();
  const userId = req.user?.userId || req.user?.id;
  const { customerId: bodyCusId, linkedBankAccountId, bankAccount, confirmBankAccount, bankIfsc, bankName } = req.body || {};

  let maskedAcc = '';
  let cleanIfsc = '';
  let cleanBankName = 'Saved Payout Bank Preference';

  if (linkedBankAccountId) {
    const [linkedRows] = await db.execute(
      `SELECT id, bank_name, account_last4, ifsc_code
       FROM bank_accounts
       WHERE id = ? AND user_id = ? AND status IN ('active', 'verified', 'demo_verified')
       LIMIT 1`,
      [Number(linkedBankAccountId), userId]
    );
    if (!linkedRows.length) {
      return res.status(404).json({ success: false, message: 'Selected linked bank account not found or inactive.' });
    }
    const chosen = linkedRows[0];
    maskedAcc = chosen.account_last4 ? `XXXX${String(chosen.account_last4).slice(-4)}` : 'XXXX';
    cleanIfsc = String(chosen.ifsc_code || '').trim().toUpperCase();
    cleanBankName = chosen.bank_name ? String(chosen.bank_name).trim().slice(0, 100) : 'Linked Bank Account';
  } else {
    const cleanAcc = String(bankAccount || '').replace(/\D/g, '');
    const cleanConfirm = confirmBankAccount !== undefined ? String(confirmBankAccount || '').replace(/\D/g, '') : null;
    cleanIfsc = String(bankIfsc || '').trim().toUpperCase();
    if (!/^\d{9,18}$/.test(cleanAcc)) {
      return res.status(400).json({ success: false, message: 'Valid bank account number (9-18 digits) is required.' });
    }
    if (cleanConfirm !== null && cleanConfirm !== cleanAcc) {
      return res.status(400).json({ success: false, message: 'Account numbers do not match.' });
    }
    if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(cleanIfsc)) {
      return res.status(400).json({ success: false, message: 'Valid 11-character IFSC code (Format: 4 letters + 0 + 6 chars) is required.' });
    }
    maskedAcc = `XXXX${cleanAcc.slice(-4)}`;
    cleanBankName = bankName ? String(bankName).trim().slice(0, 100) : 'Saved Payout Bank Preference';
  }

  let customerId = bodyCusId ? String(bodyCusId).trim() : '';
  if (!customerId) {
    const [accRows] = await db.execute('SELECT customer_id FROM digigold_accounts WHERE user_id = ? LIMIT 1', [userId]);
    customerId = accRows[0]?.customer_id || '';
  }
  if (!customerId) {
    return res.status(400).json({ success: false, message: 'Register your Digital Gold profile before adding a payout bank account.' });
  }

  const bankId = `DGBANK-PREF-${crypto.randomInt(100000, 999999)}`;
  await db.execute(
    `UPDATE digigold_accounts SET bank_id = ?, bank_account_masked = ?, bank_ifsc = ?, bank_name = ? WHERE user_id = ?`,
    [bankId, maskedAcc, cleanIfsc, cleanBankName, userId]
  );

  return res.status(200).json({
    success: true,
    isDemo: true,
    message: 'Payout bank preference saved for Digital Gold (Demo Simulation).',
    data: { bankId, bankName: cleanBankName, bankIfsc: cleanIfsc, bankAccountMasked: maskedAcc }
  });
};

/**
 * 11. POST /api/digigold/sell - DEMO SIMULATION ONLY (No fake custody payout or fake gold deductions)
 */
exports.sellGold = async (req, res) => {
  await ensureDigiGoldSchema();
  const userId = req.user?.userId || req.user?.id;
  const { customerId: bodyCusId, blockId, quantity, mpin } = req.body || {};
  const qty = parseFloat(quantity);

  if (!qty || isNaN(qty) || qty < 0.0001 || qty > 1000) {
    return res.status(400).json({
      success: false,
      code: 'INVALID_QUANTITY',
      message: 'Enter a valid simulated gold quantity (0.0001g to 1000g).'
    });
  }
  if (!blockId) {
    return res.status(400).json({
      success: false,
      code: 'MISSING_BLOCK_ID',
      message: 'Live rate blockId is required. Refresh market rates first.'
    });
  }

  try {
    await verifyMpinSafe(userId, mpin);
  } catch (err) {
    return res.status(err.status || 401).json({ success: false, code: err.code, message: err.message });
  }

  const [accRows] = await db.execute(
    `SELECT customer_id, bank_id FROM digigold_accounts WHERE user_id = ? LIMIT 1`,
    [userId]
  );
  const customerId = bodyCusId || accRows[0]?.customer_id || '';
  if (!customerId) {
    return res.status(400).json({ success: false, message: 'Digital Gold profile not found.' });
  }

  const quoted = await resolveQuoteRates(blockId);
  const payoutAmt = Number((qty * quoted.sellRate).toFixed(2));
  const merchantOrderId = generateMerchantOrderId('DGSIMS');
  const simRef = `SIMSELL-${Date.now()}`;

  await db.execute(
    `INSERT INTO digigold_orders (
       agent_id, user_id, order_type, customer_id, block_id, rate_per_gram, quantity_grams,
       net_amount, amount, status, tlid, is_demo
     )
     VALUES (?, ?, 'SIM_SELL', ?, ?, ?, ?, ?, ?, 'simulated', ?, 1)`,
    [merchantOrderId, userId, customerId, String(blockId), quoted.sellRate, qty.toFixed(4), payoutAmt, payoutAmt, simRef]
  );

  return res.status(200).json({
    success: true,
    status: 'SIMULATED',
    isSimulation: true,
    walletDebited: false,
    realBankPayoutExecuted: false,
    message: `Demo sell simulation recorded for ${qty.toFixed(4)}g at indicative rate ₹${quoted.sellRate}/g (Est. ₹${payoutAmt.toFixed(2)}). No real custody sale or bank transfer executed.`,
    data: {
      outcome: 'SIMULATED',
      isDemo: true,
      isSimulation: true,
      tlid: simRef,
      indicativeRatePerGram: quoted.sellRate,
      quantity: qty.toFixed(4),
      amount: payoutAmt,
      merchantOrderId
    }
  });
};

exports.ensureDigiGoldSchema = ensureDigiGoldSchema;
