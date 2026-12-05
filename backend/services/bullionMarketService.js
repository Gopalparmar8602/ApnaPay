const crypto = require('crypto');
const db = require('../config/db');

const BULLION_API_URL = 'https://api.dharun.dev/v1/bullion';
const SPOT_XAU_URL = process.env.SPOT_XAU_API_URL || 'https://api.gold-api.com/price/XAU';
const SPOT_XAG_URL = process.env.SPOT_XAG_API_URL || 'https://api.gold-api.com/price/XAG';
const FX_PRIMARY_URL = process.env.FX_USD_INR_PRIMARY_URL || 'https://open.er-api.com/v6/latest/USD';
const FX_FALLBACK_URL = process.env.FX_USD_INR_FALLBACK_URL || 'https://api.frankfurter.app/latest?from=USD&to=INR';

const NDTV_REFERENCE_URL =
  'https://www.ndtvprofit.com/markets/gold-silver-rates-live-updates-silver-gold-prices-on-december-3-mcx-latest-rates-in-mumbai-delhi-chennai-hyderabad-bengaluru-and-kolkata-12409964';

const TROY_OUNCE_GRAMS = 31.1034768;
const CONFIGURED_IBJA_INTERVAL_SECONDS = process.env.BULLION_SYNC_INTERVAL_SECONDS
  ? Math.max(30, Number(process.env.BULLION_SYNC_INTERVAL_SECONDS))
  : null;
const MIN_IBJA_POLL_SECONDS = Math.max(30, Number(process.env.BULLION_MIN_POLL_SECONDS || 30));
const MAX_IBJA_POLL_SECONDS = Math.max(60, Number(process.env.BULLION_MAX_POLL_SECONDS || 1800));
const MIN_SPOT_POLL_SECONDS = Math.max(15, Number(process.env.SPOT_MIN_POLL_SECONDS || 15));
const MAX_SPOT_POLL_SECONDS = Math.max(60, Number(process.env.SPOT_MAX_POLL_SECONDS || 300));
const SPOT_PROVIDER_ENABLED = String(process.env.SPOT_PROVIDER_ENABLED || 'true').toLowerCase() !== 'false';

const BUY_SPREAD_PCT = Number(process.env.DIGIGOLD_BUY_SPREAD_PCT || 1.5);
const SELL_SPREAD_PCT = Number(process.env.DIGIGOLD_SELL_SPREAD_PCT || 1.5);
const GST_TAX_PCT = 3;

const SUPPORTED_CITIES = [
  'Mumbai',
  'Delhi',
  'Chennai',
  'Bengaluru',
  'Hyderabad',
  'Kolkata',
  'Indore'
];

let bullionSchemaReady = false;
let ibjaTimerHandle = null;
let spotTimerHandle = null;
let schedulerActive = false;
let inFlightSyncPromise = null;
let inFlightSpotPromise = null;

const ibjaHttpState = {
  etag: null,
  cacheMaxAgeSeconds: null,
  rateLimitLimit: null,
  rateLimitRemaining: null,
  rateLimitResetSeconds: null,
  nextScheduledSyncAt: null,
  lastConditionalStatus: null,
  lastAttemptMs: 0
};

const spotRuntimeState = {
  enabled: SPOT_PROVIDER_ENABLED,
  connected: false,
  stale: false,
  error: null,
  cacheMaxAgeSeconds: null,
  nextScheduledSyncAt: null,
  consecutiveFailures: 0,
  lastAttemptAt: null,
  lastSuccessAt: null,
  snapshot: null
};

const fxCacheState = {
  rate: null,
  provider: null,
  updatedAt: null,
  expiresAtMs: 0
};

const round2 = (n) => Number((Number(n || 0)).toFixed(2));
const clamp = (val, min, max) => Math.min(max, Math.max(min, val));

function parseHeaderInt(headers, name) {
  if (!headers || typeof headers.get !== 'function') return null;
  const raw = headers.get(name);
  if (raw === null || raw === undefined || raw === '') return null;
  const parsed = parseInt(String(raw).trim(), 10);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseCacheControlMaxAge(headers) {
  if (!headers || typeof headers.get !== 'function') return null;
  const cc = headers.get('cache-control');
  if (!cc) return null;
  const m = String(cc).match(/max-age\s*=\s*(\d+)/i);
  return m ? parseInt(m[1], 10) : null;
}

function extractHttpPolicy(headers) {
  return {
    cacheMaxAgeSeconds: parseCacheControlMaxAge(headers),
    etag: typeof headers?.get === 'function' ? headers.get('etag') || null : null,
    rateLimitLimit: parseHeaderInt(headers, 'ratelimit-limit'),
    rateLimitRemaining: parseHeaderInt(headers, 'ratelimit-remaining'),
    rateLimitResetSeconds: parseHeaderInt(headers, 'ratelimit-reset'),
    retryAfterSeconds: parseHeaderInt(headers, 'retry-after')
  };
}

async function safeParseJson(resp) {
  if (typeof resp.json === 'function') {
    return resp.json();
  }
  const text = await resp.text();
  return JSON.parse(text);
}

async function fetchWithPolicy(url, { timeoutMs = 8000, etag = null } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const headers = {
    Accept: 'application/json',
    'Cache-Control': 'no-cache'
  };
  if (etag) {
    headers['If-None-Match'] = etag;
  }

  let resp;
  try {
    resp = await fetch(url, {
      method: 'GET',
      headers,
      signal: controller.signal
    });
  } finally {
    clearTimeout(timer);
  }

  const policy = extractHttpPolicy(resp.headers);
  if (resp.status === 304) {
    return { notModified: true, status: 304, policy, json: null };
  }
  if (!resp.ok) {
    const err = new Error(`Provider returned HTTP ${resp.status}`);
    err.code = resp.status === 429 ? 'PROVIDER_RATE_LIMITED' : 'BULLION_HTTP_ERROR';
    err.statusCode = resp.status;
    err.policy = policy;
    throw err;
  }

  const json = await safeParseJson(resp);
  return { notModified: false, status: resp.status, policy, json };
}

function makeSnapshotHash(parts) {
  return crypto.createHash('sha256').update(parts.map((v) => String(v ?? '')).join('|')).digest('hex');
}

async function ensureBullionSchema() {
  if (bullionSchemaReady) return;
  try {
    await db.execute(`
      CREATE TABLE IF NOT EXISTS bullion_market_history (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        rate_date VARCHAR(20) NOT NULL,
        session_name VARCHAR(20) NOT NULL DEFAULT 'AM',
        previous_date VARCHAR(20) NULL,
        source_name VARCHAR(150) NULL,
        source_url VARCHAR(255) NULL,
        source_version VARCHAR(64) NULL,
        source_retrieved_at VARCHAR(64) NULL,
        gold_24k_10g DECIMAL(12,2) NOT NULL,
        gold_24k_gram DECIMAL(12,2) NOT NULL,
        gold_24k_change DECIMAL(12,2) NOT NULL DEFAULT 0.00,
        gold_22k_10g DECIMAL(12,2) NOT NULL,
        gold_22k_gram DECIMAL(12,2) NOT NULL,
        gold_22k_change DECIMAL(12,2) NOT NULL DEFAULT 0.00,
        gold_18k_10g DECIMAL(12,2) NOT NULL,
        gold_18k_gram DECIMAL(12,2) NOT NULL,
        gold_18k_change DECIMAL(12,2) NOT NULL DEFAULT 0.00,
        silver_999_1kg DECIMAL(12,2) NOT NULL,
        silver_999_gram DECIMAL(12,2) NOT NULL,
        silver_999_change DECIMAL(12,2) NOT NULL DEFAULT 0.00,
        indicative_buy_gram DECIMAL(12,2) NOT NULL,
        indicative_sell_gram DECIMAL(12,2) NOT NULL,
        raw_payload LONGTEXT NULL,
        synced_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_bullion_date (rate_date, synced_at)
      )
    `);

    await db.execute(`
      CREATE TABLE IF NOT EXISTS bullion_metal_price_history (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        snapshot_hash CHAR(64) NOT NULL UNIQUE,
        rate_type VARCHAR(32) NOT NULL,
        provider_name VARCHAR(150) NOT NULL,
        source_url VARCHAR(255) NULL,
        metal VARCHAR(20) NOT NULL,
        karat VARCHAR(10) NULL,
        purity VARCHAR(10) NOT NULL,
        unit VARCHAR(20) NOT NULL,
        price_per_unit DECIMAL(12,2) NOT NULL,
        price_per_gram DECIMAL(12,2) NOT NULL,
        price_change DECIMAL(12,2) NOT NULL DEFAULT 0.00,
        previous_price_per_unit DECIMAL(12,2) NULL,
        market_session VARCHAR(20) NOT NULL DEFAULT 'AM',
        rate_date VARCHAR(20) NOT NULL,
        source_published_at VARCHAR(64) NULL,
        retrieved_at VARCHAR(64) NULL,
        synced_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        INDEX idx_metal_hist_lookup (rate_type, metal, purity, synced_at)
      )
    `);

    await db.execute(`
      CREATE TABLE IF NOT EXISTS bullion_sync_status (
        id TINYINT UNSIGNED PRIMARY KEY,
        status VARCHAR(20) NOT NULL DEFAULT 'pending',
        last_attempt_at DATETIME NULL,
        last_success_at DATETIME NULL,
        source_retrieved_at VARCHAR(64) NULL,
        rate_date VARCHAR(20) NULL,
        session_name VARCHAR(20) NULL,
        last_error VARCHAR(255) NULL,
        consecutive_failures INT UNSIGNED NOT NULL DEFAULT 0,
        scheduler_interval_minutes INT UNSIGNED NOT NULL DEFAULT 10,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
      )
    `);

    await db.execute(
      `INSERT IGNORE INTO bullion_sync_status (id, status, scheduler_interval_minutes) VALUES (1, 'pending', ?)`,
      [Math.max(1, Math.round((CONFIGURED_IBJA_INTERVAL_SECONDS || 600) / 60))]
    );

    bullionSchemaReady = true;
  } catch (err) {
    console.warn('[BullionMarketService] Schema init warning:', err.message);
  }
}

/**
 * Map the documented https://api.dharun.dev/v1/bullion IBJA benchmark response
 */
function mapBullionPayload(payload) {
  const rates = payload?.data?.rates;
  if (!Array.isArray(rates) || rates.length === 0) {
    const err = new Error('Unexpected response format from bullion API (missing data.rates array).');
    err.code = 'BULLION_INVALID_RESPONSE';
    throw err;
  }

  const findRate = (predicate) => rates.find(predicate);
  const g24 = findRate((r) => r.metal === 'gold' && (r.karat === '24K' || r.purity === '999'));
  const g22 = findRate((r) => r.metal === 'gold' && (r.karat === '22K' || r.purity === '916'));
  const g18 = findRate((r) => r.metal === 'gold' && (r.karat === '18K' || r.purity === '750'));
  const s999 = findRate((r) => r.metal === 'silver' && r.purity === '999');

  if (!g24 || !g22 || !g18 || !s999) {
    const err = new Error('Bullion API response missing one or more required benchmarks (24K/22K/18K Gold, Silver 999).');
    err.code = 'BULLION_INCOMPLETE_RATES';
    throw err;
  }

  const rateDate = String(payload?.data?.date || '').trim() || new Date().toISOString().slice(0, 10);
  const sessionName = String(g24.session || s999.session || 'AM').trim();
  const previousDate = g24.previousDate || s999.previousDate || null;

  const gold24PerGram = round2(g24.perGram ?? Number(g24.rupees) / 10);
  const gold22PerGram = round2(g22.perGram ?? Number(g22.rupees) / 10);
  const gold18PerGram = round2(g18.perGram ?? Number(g18.rupees) / 10);
  const silverPerGram = round2(s999.perGram ?? Number(s999.rupees) / 1000);

  const indicativeBuyGram = round2(gold24PerGram * (1 + BUY_SPREAD_PCT / 100));
  const indicativeSellGram = round2(gold24PerGram * (1 - SELL_SPREAD_PCT / 100));

  const metaSource = payload?.meta?.source || {};
  const retrievedIso = new Date().toISOString();

  return {
    rateDate,
    sessionName,
    previousDate,
    sourceName: metaSource.name || 'India Bullion & Jewellers Association (IBJA)',
    sourceUrl: metaSource.url || 'https://ibjarates.com/',
    sourceVersion: metaSource.version || null,
    sourceRetrievedAt: metaSource.retrieved || null,
    retrievedAt: retrievedIso,
    attribution: metaSource.attribution || 'Rates as published by IBJA (ibjarates.com), before GST and making charges.',
    note: payload?.meta?.note || 'IBJA benchmark rates before 3% GST and making charges.',
    benchmarks: {
      gold24k: {
        label: 'Gold 24K (999)',
        karat: '24K',
        purity: g24.purity || '999',
        unit: g24.unit || '10 grams',
        pricePerUnit: round2(g24.rupees),
        pricePerGram: gold24PerGram,
        change: round2(g24.change),
        session: g24.session || sessionName,
        previousDate: g24.previousDate || previousDate
      },
      gold22k: {
        label: 'Gold 22K (916)',
        karat: '22K',
        purity: g22.purity || '916',
        unit: g22.unit || '10 grams',
        pricePerUnit: round2(g22.rupees),
        pricePerGram: gold22PerGram,
        change: round2(g22.change),
        session: g22.session || sessionName,
        previousDate: g22.previousDate || previousDate
      },
      gold18k: {
        label: 'Gold 18K (750)',
        karat: '18K',
        purity: g18.purity || '750',
        unit: g18.unit || '10 grams',
        pricePerUnit: round2(g18.rupees),
        pricePerGram: gold18PerGram,
        change: round2(g18.change),
        session: g18.session || sessionName,
        previousDate: g18.previousDate || previousDate
      },
      silver999: {
        label: 'Silver 999',
        purity: s999.purity || '999',
        unit: s999.unit || '1 kg',
        pricePerUnit: round2(s999.rupees),
        pricePerGram: silverPerGram,
        change: round2(s999.change),
        session: s999.session || sessionName,
        previousDate: s999.previousDate || previousDate
      }
    },
    indicativeQuotes: {
      isIndicative: true,
      benchmark24kPerGram: gold24PerGram,
      buyRatePerGram: indicativeBuyGram,
      sellRatePerGram: indicativeSellGram,
      buySpreadPct: BUY_SPREAD_PCT,
      sellSpreadPct: SELL_SPREAD_PCT,
      gstPct: GST_TAX_PCT,
      disclaimer:
        'Indicative quote computed from IBJA 24K benchmark with configured spread (+1.5% buy / -1.5% sell) + 3% GST on buy. Benchmark rates are not guaranteed executable prices.'
    }
  };
}

async function getLatestMetalSnapshotsMap(rateType) {
  await ensureBullionSchema();
  const [rows] = await db.execute(
    `SELECT metal, purity, price_per_unit
     FROM bullion_metal_price_history
     WHERE rate_type = ?
     ORDER BY id DESC
     LIMIT 24`,
    [rateType]
  ).catch(() => [[]]);

  const map = new Map();
  for (const r of rows) {
    const key = `${r.metal}:${r.purity}`;
    if (!map.has(key)) map.set(key, round2(r.price_per_unit));
  }
  return map;
}

async function recordNormalizedMetalSnapshots({
  rateType,
  providerName,
  sourceUrl,
  rateDate,
  marketSession,
  sourcePublishedAt,
  retrievedAt,
  items
}) {
  const prevPrices = await getLatestMetalSnapshotsMap(rateType);
  let insertedCount = 0;

  for (const item of items) {
    const key = `${item.metal}:${item.purity}`;
    const prevUnitPrice = prevPrices.has(key) ? prevPrices.get(key) : null;
    const computedChange = item.priceChange !== undefined && item.priceChange !== null
      ? round2(item.priceChange)
      : prevUnitPrice !== null
        ? round2(item.pricePerUnit - prevUnitPrice)
        : 0;

    if (prevUnitPrice !== null && prevUnitPrice === round2(item.pricePerUnit) && item.skipIfSamePrice) {
      continue;
    }

    const hash = makeSnapshotHash([
      rateType,
      providerName,
      item.metal,
      item.purity,
      rateDate,
      marketSession,
      sourcePublishedAt,
      round2(item.pricePerUnit)
    ]);

    try {
      const [res] = await db.execute(
        `INSERT IGNORE INTO bullion_metal_price_history (
          snapshot_hash, rate_type, provider_name, source_url, metal, karat, purity, unit,
          price_per_unit, price_per_gram, price_change, previous_price_per_unit,
          market_session, rate_date, source_published_at, retrieved_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          hash,
          rateType,
          providerName,
          sourceUrl,
          item.metal,
          item.karat || null,
          item.purity,
          item.unit,
          round2(item.pricePerUnit),
          round2(item.pricePerGram),
          computedChange,
          prevUnitPrice,
          marketSession,
          rateDate,
          sourcePublishedAt || null,
          retrievedAt || new Date().toISOString()
        ]
      );
      if (res?.affectedRows > 0) insertedCount += 1;
    } catch (_) {
      // ignore duplicate / mock handler mismatch
    }
  }

  return insertedCount;
}

function getLiveSpotView() {
  if (!spotRuntimeState.enabled) {
    return {
      enabled: false,
      connected: false,
      stale: false,
      error: 'Live international spot provider disabled by configuration.',
      benchmarks: null
    };
  }
  const snap = spotRuntimeState.snapshot;
  return {
    enabled: true,
    connected: Boolean(snap && spotRuntimeState.connected),
    stale: Boolean(spotRuntimeState.stale),
    error: spotRuntimeState.error || null,
    providerName: snap?.providerName || 'Gold-API Spot (XAU/XAG) + Open Exchange Rates (USD/INR)',
    sourceUrls: [SPOT_XAU_URL, SPOT_XAG_URL, fxCacheState.provider || FX_PRIMARY_URL],
    cacheMaxAgeSeconds: spotRuntimeState.cacheMaxAgeSeconds,
    nextCheckAt: spotRuntimeState.nextScheduledSyncAt,
    lastSuccessAt: spotRuntimeState.lastSuccessAt,
    fxProvider: snap?.fxProvider || null,
    fxRate: snap?.fxRate || null,
    fxUpdatedAt: snap?.fxUpdatedAt || null,
    rawSpot: snap?.rawSpot || null,
    updatedAt: snap?.sourceUpdatedAt || null,
    sourceUpdatedAt: snap?.sourceUpdatedAt || null,
    retrievedAt: snap?.retrievedAt || null,
    benchmarks: snap?.benchmarks || null,
    indicativeQuotes: snap?.indicativeQuotes || null,
    disclaimer:
      'Live international spot rates converted to INR using current USD/INR FX. Excludes Indian customs duty, MCX basis & 3% GST — distinct from official IBJA National Benchmark Rates.'
  };
}

function getIbjaProviderMetadata(row = null, syncStatus = null, extra = {}) {
  const effectiveInterval = getEffectiveIbjaIntervalSeconds();
  return {
    type: 'IBJA_NATIONAL_BENCHMARK',
    rateClassification: 'Official Benchmark (AM & PM Sessions)',
    apiEndpoint: BULLION_API_URL,
    cacheMaxAgeSeconds: ibjaHttpState.cacheMaxAgeSeconds,
    etag: ibjaHttpState.etag,
    rateLimitLimit: ibjaHttpState.rateLimitLimit,
    rateLimitRemaining: ibjaHttpState.rateLimitRemaining,
    rateLimitResetSeconds: ibjaHttpState.rateLimitResetSeconds,
    lastConditionalStatus: ibjaHttpState.lastConditionalStatus,
    effectivePollSeconds: effectiveInterval,
    updatedAt: row?.source_retrieved_at || syncStatus?.source_retrieved_at || null,
    retrievedAt: syncStatus?.last_success_at || row?.synced_at || null,
    nextCheckAt: ibjaHttpState.nextScheduledSyncAt,
    stale: Boolean(extra?.stale)
  };
}

function rowToSnapshot(row, syncStatus = null, extra = {}) {
  const gold24PerGram = round2(row.gold_24k_gram);
  const indicativeBuyGram = round2(row.indicative_buy_gram || gold24PerGram * (1 + BUY_SPREAD_PCT / 100));
  const indicativeSellGram = round2(row.indicative_sell_gram || gold24PerGram * (1 - SELL_SPREAD_PCT / 100));

  return {
    rateDate: row.rate_date,
    sessionName: row.session_name,
    previousDate: row.previous_date || null,
    sourceName: row.source_name || 'India Bullion & Jewellers Association (IBJA)',
    sourceUrl: row.source_url || 'https://ibjarates.com/',
    sourceVersion: row.source_version || null,
    sourceRetrievedAt: row.source_retrieved_at || null,
    syncedAt: row.synced_at || null,
    apiEndpoint: BULLION_API_URL,
    ndtvReferenceUrl: NDTV_REFERENCE_URL,
    cityDataAvailable: false,
    supportedCities: SUPPORTED_CITIES,
    cityDisclaimer:
      'City-wise retail jeweller rates are not provided by api.dharun.dev/v1/bullion. Showing official IBJA National Benchmark Rates without manufactured city markups.',
    benchmarks: {
      gold24k: {
        label: 'Gold 24K (999)',
        karat: '24K',
        purity: '999',
        unit: '10 grams',
        pricePerUnit: round2(row.gold_24k_10g),
        pricePerGram: gold24PerGram,
        change: round2(row.gold_24k_change),
        session: row.session_name,
        previousDate: row.previous_date
      },
      gold22k: {
        label: 'Gold 22K (916)',
        karat: '22K',
        purity: '916',
        unit: '10 grams',
        pricePerUnit: round2(row.gold_22k_10g),
        pricePerGram: round2(row.gold_22k_gram),
        change: round2(row.gold_22k_change),
        session: row.session_name,
        previousDate: row.previous_date
      },
      gold18k: {
        label: 'Gold 18K (750)',
        karat: '18K',
        purity: '750',
        unit: '10 grams',
        pricePerUnit: round2(row.gold_18k_10g),
        pricePerGram: round2(row.gold_18k_gram),
        change: round2(row.gold_18k_change),
        session: row.session_name,
        previousDate: row.previous_date
      },
      silver999: {
        label: 'Silver 999',
        purity: '999',
        unit: '1 kg',
        pricePerUnit: round2(row.silver_999_1kg),
        pricePerGram: round2(row.silver_999_gram),
        change: round2(row.silver_999_change),
        session: row.session_name,
        previousDate: row.previous_date
      }
    },
    indicativeQuotes: {
      isIndicative: true,
      benchmark24kPerGram: gold24PerGram,
      buyRatePerGram: indicativeBuyGram,
      sellRatePerGram: indicativeSellGram,
      buySpreadPct: BUY_SPREAD_PCT,
      sellSpreadPct: SELL_SPREAD_PCT,
      gstPct: GST_TAX_PCT,
      disclaimer:
        'Indicative quote computed from IBJA 24K benchmark with configured spread + 3% GST on buy. Not a guaranteed executable transaction price.'
    },
    ibjaProvider: getIbjaProviderMetadata(row, syncStatus, extra),
    liveSpot: getLiveSpotView(),
    syncStatus: syncStatus || null,
    stale: Boolean(extra.stale),
    apiError: extra.apiError || null
  };
}

async function getLatestHistoryRow() {
  await ensureBullionSchema();
  const [rows] = await db.execute(
    `SELECT * FROM bullion_market_history ORDER BY id DESC LIMIT 1`
  ).catch(() => [[]]);
  return rows[0] || null;
}

async function getSyncStatusRow() {
  await ensureBullionSchema();
  const [rows] = await db.execute(
    `SELECT * FROM bullion_sync_status WHERE id = 1 LIMIT 1`
  ).catch(() => [[]]);
  return rows[0] || null;
}

function getEffectiveIbjaIntervalSeconds() {
  if (CONFIGURED_IBJA_INTERVAL_SECONDS) return CONFIGURED_IBJA_INTERVAL_SECONDS;
  if (ibjaHttpState.cacheMaxAgeSeconds && ibjaHttpState.cacheMaxAgeSeconds > 0) {
    return clamp(ibjaHttpState.cacheMaxAgeSeconds + 2, MIN_IBJA_POLL_SECONDS, MAX_IBJA_POLL_SECONDS);
  }
  return clamp(60, MIN_IBJA_POLL_SECONDS, MAX_IBJA_POLL_SECONDS);
}

function computeIbjaNextDelayMs({ failed = false, failures = 0, policy = null } = {}) {
  if (policy?.retryAfterSeconds) {
    return clamp(policy.retryAfterSeconds, 15, MAX_IBJA_POLL_SECONDS) * 1000;
  }
  if (policy?.rateLimitRemaining !== null && policy.rateLimitRemaining <= 5 && policy?.rateLimitResetSeconds) {
    return clamp(policy.rateLimitResetSeconds + 2, 15, MAX_IBJA_POLL_SECONDS) * 1000;
  }
  if (failed) {
    const backoff = Math.min(MAX_IBJA_POLL_SECONDS, 30 * Math.pow(2, Math.max(0, failures - 1)));
    return clamp(backoff, MIN_IBJA_POLL_SECONDS, MAX_IBJA_POLL_SECONDS) * 1000;
  }
  return getEffectiveIbjaIntervalSeconds() * 1000;
}

async function getUsdInrRate({ forceRefresh = false } = {}) {
  const now = Date.now();
  if (!forceRefresh && fxCacheState.rate && fxCacheState.expiresAtMs > now) {
    return {
      rate: fxCacheState.rate,
      provider: fxCacheState.provider,
      updatedAt: fxCacheState.updatedAt
    };
  }

  try {
    const primary = await fetchWithPolicy(FX_PRIMARY_URL, { timeoutMs: 5000 });
    const inr = Number(primary?.json?.rates?.INR);
    if (Number.isFinite(inr) && inr > 0) {
      const nextUnix = Number(primary?.json?.time_next_update_unix);
      const nextMs = Number.isFinite(nextUnix) && nextUnix * 1000 > now
        ? nextUnix * 1000
        : now + 3600 * 1000;
      fxCacheState.rate = inr;
      fxCacheState.provider = 'ExchangeRate-API (open.er-api.com)';
      fxCacheState.updatedAt = primary.json.time_last_update_utc || new Date().toISOString();
      fxCacheState.expiresAtMs = nextMs;
      return { rate: inr, provider: fxCacheState.provider, updatedAt: fxCacheState.updatedAt };
    }
  } catch (_) {
    // fallback below
  }

  try {
    const fb = await fetchWithPolicy(FX_FALLBACK_URL, { timeoutMs: 5000 });
    const inr = Number(fb?.json?.rates?.INR);
    if (Number.isFinite(inr) && inr > 0) {
      fxCacheState.rate = inr;
      fxCacheState.provider = 'Frankfurter ECB Reference (frankfurter.app)';
      fxCacheState.updatedAt = fb.json.date || new Date().toISOString();
      fxCacheState.expiresAtMs = now + 3600 * 1000;
      return { rate: inr, provider: fxCacheState.provider, updatedAt: fxCacheState.updatedAt };
    }
  } catch (_) {
    // ignore
  }

  if (fxCacheState.rate) {
    return { rate: fxCacheState.rate, provider: fxCacheState.provider, updatedAt: fxCacheState.updatedAt };
  }
  const err = new Error('Unable to fetch live USD/INR conversion rate for international spot.');
  err.code = 'FX_UNAVAILABLE';
  throw err;
}

/**
 * Sync live international spot rates (XAU/XAG in USD + USD/INR FX) safely & modularly
 */
async function syncLiveSpotRates({ forceRefresh = false } = {}) {
  if (!spotRuntimeState.enabled) {
    return { connected: false, disabled: true };
  }
  if (inFlightSpotPromise) return inFlightSpotPromise;

  inFlightSpotPromise = (async () => {
    spotRuntimeState.lastAttemptAt = new Date().toISOString();
    try {
      const [xauRes, xagRes, fxRes] = await Promise.all([
        fetchWithPolicy(SPOT_XAU_URL, { timeoutMs: 5000 }),
        fetchWithPolicy(SPOT_XAG_URL, { timeoutMs: 5000 }),
        getUsdInrRate({ forceRefresh })
      ]);

      const xauPrice = Number(xauRes?.json?.price);
      const xagPrice = Number(xagRes?.json?.price);
      if (!Number.isFinite(xauPrice) || xauPrice <= 0 || !Number.isFinite(xagPrice) || xagPrice <= 0) {
        throw new Error('Spot bullion provider returned invalid XAU/XAG price values.');
      }

      const spotMaxAge = xauRes?.policy?.cacheMaxAgeSeconds ?? xagRes?.policy?.cacheMaxAgeSeconds ?? null;
      if (spotMaxAge && spotMaxAge > 0) {
        spotRuntimeState.cacheMaxAgeSeconds = spotMaxAge;
      }

      const retrievedIso = new Date().toISOString();
      const sourceUpdatedAt = xauRes.json.updatedAt || xagRes.json.updatedAt || null;
      const fxRate = fxRes.rate;

      const gold24PerGram = round2((xauPrice / TROY_OUNCE_GRAMS) * fxRate);
      const gold22PerGram = round2(gold24PerGram * (916 / 999));
      const gold18PerGram = round2(gold24PerGram * (750 / 999));
      const silverPerGram = round2((xagPrice / TROY_OUNCE_GRAMS) * fxRate);

      const prevSpot = spotRuntimeState.snapshot?.benchmarks || null;
      const benchmarks = {
        gold24k: {
          label: 'Gold 24K (999 Spot)',
          karat: '24K',
          purity: '999',
          unit: '10 grams',
          pricePerUnit: round2(gold24PerGram * 10),
          pricePerGram: gold24PerGram,
          change: prevSpot?.gold24k ? round2(gold24PerGram * 10 - prevSpot.gold24k.pricePerUnit) : 0
        },
        gold22k: {
          label: 'Gold 22K (916 Spot)',
          karat: '22K',
          purity: '916',
          unit: '10 grams',
          pricePerUnit: round2(gold22PerGram * 10),
          pricePerGram: gold22PerGram,
          change: prevSpot?.gold22k ? round2(gold22PerGram * 10 - prevSpot.gold22k.pricePerUnit) : 0
        },
        gold18k: {
          label: 'Gold 18K (750 Spot)',
          karat: '18K',
          purity: '750',
          unit: '10 grams',
          pricePerUnit: round2(gold18PerGram * 10),
          pricePerGram: gold18PerGram,
          change: prevSpot?.gold18k ? round2(gold18PerGram * 10 - prevSpot.gold18k.pricePerUnit) : 0
        },
        silver999: {
          label: 'Silver 999 (Spot)',
          purity: '999',
          unit: '1 kg',
          pricePerUnit: round2(silverPerGram * 1000),
          pricePerGram: silverPerGram,
          change: prevSpot?.silver999 ? round2(silverPerGram * 1000 - prevSpot.silver999.pricePerUnit) : 0
        }
      };

      const changed = !spotRuntimeState.snapshot ||
        spotRuntimeState.snapshot.rawSpot.xauUsdPerOz !== round2(xauPrice) ||
        spotRuntimeState.snapshot.rawSpot.xagUsdPerOz !== round2(xagPrice) ||
        spotRuntimeState.snapshot.sourceUpdatedAt !== sourceUpdatedAt;

      spotRuntimeState.snapshot = {
        providerName: 'Gold-API Spot (XAU/XAG) + FX USD/INR',
        fxProvider: fxRes.provider,
        fxRate: round2(fxRate),
        fxUpdatedAt: fxRes.updatedAt,
        rawSpot: {
          xauUsdPerOz: round2(xauPrice),
          xagUsdPerOz: round2(xagPrice),
          xauUpdatedAt: xauRes.json.updatedAt || null,
          xagUpdatedAt: xagRes.json.updatedAt || null
        },
        sourceUpdatedAt,
        retrievedAt: retrievedIso,
        benchmarks,
        indicativeQuotes: {
          isIndicative: true,
          rateSource: 'spot',
          benchmark24kPerGram: gold24PerGram,
          buyRatePerGram: round2(gold24PerGram * (1 + BUY_SPREAD_PCT / 100)),
          sellRatePerGram: round2(gold24PerGram * (1 - SELL_SPREAD_PCT / 100)),
          buySpreadPct: BUY_SPREAD_PCT,
          sellSpreadPct: SELL_SPREAD_PCT,
          gstPct: GST_TAX_PCT,
          disclaimer:
            'Indicative quote computed strictly from Live International Spot 24K rate converted via USD/INR with configured spread (+1.5% buy / -1.5% sell) + 3% GST on buy. Excludes customs duty/MCX basis.'
        }
      };

      spotRuntimeState.connected = true;
      spotRuntimeState.stale = false;
      spotRuntimeState.error = null;
      spotRuntimeState.consecutiveFailures = 0;
      spotRuntimeState.lastSuccessAt = retrievedIso;

      if (changed) {
        const rateDate = (sourceUpdatedAt || retrievedIso).slice(0, 10);
        await recordNormalizedMetalSnapshots({
          rateType: 'live_spot_indicative',
          providerName: 'Gold-API Spot (XAU/XAG)',
          sourceUrl: SPOT_XAU_URL,
          rateDate,
          marketSession: 'SPOT',
          sourcePublishedAt: sourceUpdatedAt,
          retrievedAt: retrievedIso,
          items: [
            { metal: 'gold', karat: '24K', purity: '999', unit: '10 grams', pricePerUnit: benchmarks.gold24k.pricePerUnit, pricePerGram: gold24PerGram, skipIfSamePrice: true },
            { metal: 'gold', karat: '22K', purity: '916', unit: '10 grams', pricePerUnit: benchmarks.gold22k.pricePerUnit, pricePerGram: gold22PerGram, skipIfSamePrice: true },
            { metal: 'gold', karat: '18K', purity: '750', unit: '10 grams', pricePerUnit: benchmarks.gold18k.pricePerUnit, pricePerGram: gold18PerGram, skipIfSamePrice: true },
            { metal: 'silver', karat: null, purity: '999', unit: '1 kg', pricePerUnit: benchmarks.silver999.pricePerUnit, pricePerGram: silverPerGram, skipIfSamePrice: true }
          ]
        });
      }

      return { connected: true, changed, spot: getLiveSpotView() };
    } catch (err) {
      spotRuntimeState.consecutiveFailures += 1;
      spotRuntimeState.error = String(err?.message || 'Live spot feed unavailable.').slice(0, 200);
      spotRuntimeState.stale = Boolean(spotRuntimeState.snapshot);
      if (!spotRuntimeState.snapshot) {
        spotRuntimeState.connected = false;
      }
      return { connected: spotRuntimeState.connected, stale: spotRuntimeState.stale, error: spotRuntimeState.error };
    } finally {
      inFlightSpotPromise = null;
    }
  })();

  return inFlightSpotPromise;
}

/**
 * Sync IBJA rates from https://api.dharun.dev/v1/bullion (ETag / Cache-Control aware)
 * and optionally refresh live international spot rates cleanly
 */
async function syncBullionRates({ trigger = 'manual', forceRefresh = false, includeSpot = true } = {}) {
  if (inFlightSyncPromise) return inFlightSyncPromise;

  inFlightSyncPromise = (async () => {
    await ensureBullionSchema();
    ibjaHttpState.lastAttemptMs = Date.now();
    const effectiveIntervalMin = Math.max(1, Math.round(getEffectiveIbjaIntervalSeconds() / 60));

    await db.execute(
      `UPDATE bullion_sync_status SET last_attempt_at = NOW(), scheduler_interval_minutes = ? WHERE id = 1`,
      [effectiveIntervalMin]
    ).catch(() => {});

    let lastPolicy = null;
    const spotPromise = includeSpot ? syncLiveSpotRates({ forceRefresh }).catch(() => null) : Promise.resolve(null);

    try {
      const latestBefore = await getLatestHistoryRow();
      const useEtag = !forceRefresh && latestBefore ? ibjaHttpState.etag : null;
      const result = await fetchWithPolicy(BULLION_API_URL, { timeoutMs: 8000, etag: useEtag });
      lastPolicy = result.policy;

      if (result.policy?.cacheMaxAgeSeconds) ibjaHttpState.cacheMaxAgeSeconds = result.policy.cacheMaxAgeSeconds;
      if (result.policy?.etag) ibjaHttpState.etag = result.policy.etag;
      if (result.policy?.rateLimitLimit !== null) ibjaHttpState.rateLimitLimit = result.policy.rateLimitLimit;
      if (result.policy?.rateLimitRemaining !== null) ibjaHttpState.rateLimitRemaining = result.policy.rateLimitRemaining;
      if (result.policy?.rateLimitResetSeconds !== null) ibjaHttpState.rateLimitResetSeconds = result.policy.rateLimitResetSeconds;
      ibjaHttpState.lastConditionalStatus = result.status;

      let inserted = false;
      let notModified = false;

      if (result.notModified && latestBefore) {
        notModified = true;
        await db.execute(
          `UPDATE bullion_sync_status
           SET status = 'ok',
               last_success_at = NOW(),
               last_error = NULL,
               consecutive_failures = 0,
               scheduler_interval_minutes = ?
           WHERE id = 1`,
          [Math.max(1, Math.round(getEffectiveIbjaIntervalSeconds() / 60))]
        ).catch(() => {});
      } else {
        const mapped = mapBullionPayload(result.json);
        const unchanged = Boolean(
          latestBefore &&
            latestBefore.rate_date === mapped.rateDate &&
            latestBefore.session_name === mapped.sessionName &&
            (latestBefore.source_retrieved_at || null) === (mapped.sourceRetrievedAt || null) &&
            round2(latestBefore.gold_24k_10g) === mapped.benchmarks.gold24k.pricePerUnit &&
            round2(latestBefore.gold_22k_10g) === mapped.benchmarks.gold22k.pricePerUnit &&
            round2(latestBefore.gold_18k_10g) === mapped.benchmarks.gold18k.pricePerUnit &&
            round2(latestBefore.silver_999_1kg) === mapped.benchmarks.silver999.pricePerUnit
        );

        if (!unchanged) {
          await db.execute(
            `INSERT INTO bullion_market_history (
              rate_date, session_name, previous_date, source_name, source_url, source_version, source_retrieved_at,
              gold_24k_10g, gold_24k_gram, gold_24k_change,
              gold_22k_10g, gold_22k_gram, gold_22k_change,
              gold_18k_10g, gold_18k_gram, gold_18k_change,
              silver_999_1kg, silver_999_gram, silver_999_change,
              indicative_buy_gram, indicative_sell_gram, raw_payload
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              mapped.rateDate,
              mapped.sessionName,
              mapped.previousDate,
              mapped.sourceName,
              mapped.sourceUrl,
              mapped.sourceVersion,
              mapped.sourceRetrievedAt,
              mapped.benchmarks.gold24k.pricePerUnit,
              mapped.benchmarks.gold24k.pricePerGram,
              mapped.benchmarks.gold24k.change,
              mapped.benchmarks.gold22k.pricePerUnit,
              mapped.benchmarks.gold22k.pricePerGram,
              mapped.benchmarks.gold22k.change,
              mapped.benchmarks.gold18k.pricePerUnit,
              mapped.benchmarks.gold18k.pricePerGram,
              mapped.benchmarks.gold18k.change,
              mapped.benchmarks.silver999.pricePerUnit,
              mapped.benchmarks.silver999.pricePerGram,
              mapped.benchmarks.silver999.change,
              mapped.indicativeQuotes.buyRatePerGram,
              mapped.indicativeQuotes.sellRatePerGram,
              JSON.stringify(result.json)
            ]
          );
          inserted = true;

          await recordNormalizedMetalSnapshots({
            rateType: 'ibja_benchmark',
            providerName: mapped.sourceName,
            sourceUrl: mapped.sourceUrl,
            rateDate: mapped.rateDate,
            marketSession: mapped.sessionName,
            sourcePublishedAt: mapped.sourceRetrievedAt,
            retrievedAt: mapped.retrievedAt,
            items: [
              {
                metal: 'gold',
                karat: '24K',
                purity: '999',
                unit: mapped.benchmarks.gold24k.unit,
                pricePerUnit: mapped.benchmarks.gold24k.pricePerUnit,
                pricePerGram: mapped.benchmarks.gold24k.pricePerGram,
                priceChange: mapped.benchmarks.gold24k.change
              },
              {
                metal: 'gold',
                karat: '22K',
                purity: '916',
                unit: mapped.benchmarks.gold22k.unit,
                pricePerUnit: mapped.benchmarks.gold22k.pricePerUnit,
                pricePerGram: mapped.benchmarks.gold22k.pricePerGram,
                priceChange: mapped.benchmarks.gold22k.change
              },
              {
                metal: 'gold',
                karat: '18K',
                purity: '750',
                unit: mapped.benchmarks.gold18k.unit,
                pricePerUnit: mapped.benchmarks.gold18k.pricePerUnit,
                pricePerGram: mapped.benchmarks.gold18k.pricePerGram,
                priceChange: mapped.benchmarks.gold18k.change
              },
              {
                metal: 'silver',
                karat: null,
                purity: '999',
                unit: mapped.benchmarks.silver999.unit,
                pricePerUnit: mapped.benchmarks.silver999.pricePerUnit,
                pricePerGram: mapped.benchmarks.silver999.pricePerGram,
                priceChange: mapped.benchmarks.silver999.change
              }
            ]
          });
        }

        await db.execute(
          `UPDATE bullion_sync_status
           SET status = 'ok',
               last_success_at = NOW(),
               source_retrieved_at = ?,
               rate_date = ?,
               session_name = ?,
               last_error = NULL,
               consecutive_failures = 0
           WHERE id = 1`,
          [mapped.sourceRetrievedAt, mapped.rateDate, mapped.sessionName]
        ).catch(() => {});
      }

      await spotPromise;
      const freshRow = await getLatestHistoryRow();
      const syncStatus = await getSyncStatusRow();

      return {
        synced: true,
        notModified,
        insertedHistoryRow: inserted,
        duplicateSkipped: !inserted,
        trigger,
        lastPolicy,
        snapshot: freshRow
          ? rowToSnapshot(freshRow, syncStatus, { stale: false })
          : null
      };
    } catch (err) {
      await spotPromise;
      lastPolicy = err?.policy || lastPolicy;
      const errMsg = String(err?.message || 'Unable to reach bullion API.').slice(0, 250);
      await db.execute(
        `UPDATE bullion_sync_status
         SET status = 'error',
             last_error = ?,
             consecutive_failures = COALESCE(consecutive_failures, 0) + 1
         WHERE id = 1`,
        [errMsg]
      ).catch(() => {});

      const fallbackRow = await getLatestHistoryRow();
      const syncStatus = await getSyncStatusRow();
      if (fallbackRow) {
        return {
          synced: false,
          staleFallback: true,
          trigger,
          lastPolicy,
          error: errMsg,
          snapshot: rowToSnapshot(fallbackRow, syncStatus, { stale: true, apiError: errMsg })
        };
      }

      const outErr = new Error(errMsg);
      outErr.code = err?.code || 'BULLION_API_UNAVAILABLE';
      outErr.status = 503;
      throw outErr;
    } finally {
      inFlightSyncPromise = null;
    }
  })();

  return inFlightSyncPromise;
}

/**
 * Get current market rates (checks provider freshness dynamically via Cache-Control & ETag)
 */
async function getMarketRates({ forceRefresh = false } = {}) {
  await ensureBullionSchema();
  const latest = await getLatestHistoryRow();
  const syncStatus = await getSyncStatusRow();

  const effectiveIntervalSec = getEffectiveIbjaIntervalSeconds();
  const lastSuccessMs = syncStatus?.last_success_at ? new Date(syncStatus.last_success_at).getTime() : 0;
  const ibjaFresh = Boolean(latest && lastSuccessMs && Date.now() - lastSuccessMs < effectiveIntervalSec * 1000);

  if (SPOT_PROVIDER_ENABLED) {
    const spotLastMs = spotRuntimeState.lastSuccessAt ? new Date(spotRuntimeState.lastSuccessAt).getTime() : 0;
    const spotMaxSec = spotRuntimeState.cacheMaxAgeSeconds
      ? Math.max(MIN_SPOT_POLL_SECONDS, spotRuntimeState.cacheMaxAgeSeconds + 1)
      : MIN_SPOT_POLL_SECONDS;
    if (forceRefresh || !spotLastMs || Date.now() - spotLastMs >= spotMaxSec * 1000) {
      await syncLiveSpotRates({ forceRefresh }).catch(() => null);
    }
  }

  if (!forceRefresh && ibjaFresh && syncStatus?.status === 'ok') {
    return rowToSnapshot(latest, syncStatus, { stale: false });
  }

  const syncRes = await syncBullionRates({
    trigger: forceRefresh ? 'manual_refresh' : 'provider_ttl_expired',
    forceRefresh,
    includeSpot: false
  });
  return syncRes.snapshot;
}

async function getMarketHistory({ limit = 30 } = {}) {
  await ensureBullionSchema();
  const safeLimit = Math.min(100, Math.max(1, parseInt(limit, 10) || 30));
  const [rows] = await db.execute(
    `SELECT id, rate_date, session_name, previous_date, source_name, source_retrieved_at,
            gold_24k_10g, gold_24k_gram, gold_24k_change,
            gold_22k_10g, gold_22k_gram, gold_22k_change,
            gold_18k_10g, gold_18k_gram, gold_18k_change,
            silver_999_1kg, silver_999_gram, silver_999_change,
            indicative_buy_gram, indicative_sell_gram, synced_at
     FROM bullion_market_history
     ORDER BY id DESC
     LIMIT ${safeLimit}`
  );
  return rows.map((r) => ({
    id: r.id,
    rateDate: r.rate_date,
    sessionName: r.session_name,
    previousDate: r.previous_date,
    sourceName: r.source_name,
    sourceRetrievedAt: r.source_retrieved_at,
    gold24k10g: round2(r.gold_24k_10g),
    gold24kGram: round2(r.gold_24k_gram),
    gold24kChange: round2(r.gold_24k_change),
    gold22k10g: round2(r.gold_22k_10g),
    gold22kGram: round2(r.gold_22k_gram),
    gold22kChange: round2(r.gold_22k_change),
    gold18k10g: round2(r.gold_18k_10g),
    gold18kGram: round2(r.gold_18k_gram),
    gold18kChange: round2(r.gold_18k_change),
    silver9991kg: round2(r.silver_999_1kg),
    silver999Gram: round2(r.silver_999_gram),
    silver999Change: round2(r.silver_999_change),
    indicativeBuyGram: round2(r.indicative_buy_gram),
    indicativeSellGram: round2(r.indicative_sell_gram),
    syncedAt: r.synced_at
  }));
}

async function getMetalPriceHistory({ limit = 40, rateType = null } = {}) {
  await ensureBullionSchema();
  const safeLimit = Math.min(120, Math.max(1, parseInt(limit, 10) || 40));
  const params = [];
  let whereSql = '';
  if (rateType === 'ibja_benchmark' || rateType === 'live_spot_indicative') {
    whereSql = 'WHERE rate_type = ?';
    params.push(rateType);
  }
  const [rows] = await db.execute(
    `SELECT id, rate_type, provider_name, source_url, metal, karat, purity, unit,
            price_per_unit, price_per_gram, price_change, previous_price_per_unit,
            market_session, rate_date, source_published_at, retrieved_at, synced_at
     FROM bullion_metal_price_history
     ${whereSql}
     ORDER BY id DESC
     LIMIT ${safeLimit}`,
    params
  ).catch(() => [[]]);

  return rows.map((r) => ({
    id: r.id,
    rateType: r.rate_type,
    providerName: r.provider_name,
    sourceUrl: r.source_url,
    metal: r.metal,
    karat: r.karat,
    purity: r.purity,
    unit: r.unit,
    pricePerUnit: round2(r.price_per_unit),
    pricePerGram: round2(r.price_per_gram),
    priceChange: round2(r.price_change),
    previousPricePerUnit: r.previous_price_per_unit !== null ? round2(r.previous_price_per_unit) : null,
    marketSession: r.market_session,
    rateDate: r.rate_date,
    sourcePublishedAt: r.source_published_at,
    retrievedAt: r.retrieved_at,
    syncedAt: r.synced_at
  }));
}

async function getSyncStatus() {
  const status = await getSyncStatusRow();
  const latest = await getLatestHistoryRow();
  const effectiveIntervalSec = getEffectiveIbjaIntervalSeconds();
  const lastSuccessMs = status?.last_success_at ? new Date(status.last_success_at).getTime() : 0;
  const isStale = !lastSuccessMs || Date.now() - lastSuccessMs >= effectiveIntervalSec * 1000 || status?.status === 'error';

  const spotMaxSec = spotRuntimeState.cacheMaxAgeSeconds
    ? clamp(spotRuntimeState.cacheMaxAgeSeconds + 1, MIN_SPOT_POLL_SECONDS, MAX_SPOT_POLL_SECONDS)
    : MIN_SPOT_POLL_SECONDS;

  return {
    providerAware: true,
    apiEndpoint: BULLION_API_URL,
    schedulerIntervalSeconds: effectiveIntervalSec,
    schedulerIntervalMinutes: Math.max(1, Math.round(effectiveIntervalSec / 60)),
    recommendedClientPollSeconds: spotRuntimeState.enabled && spotRuntimeState.connected
      ? spotMaxSec
      : clamp(effectiveIntervalSec, 15, 60),
    schedulerRunning: Boolean(schedulerActive),
    status: status?.status || 'pending',
    isStale,
    lastAttemptAt: status?.last_attempt_at || null,
    lastSuccessAt: status?.last_success_at || null,
    sourceRetrievedAt: status?.source_retrieved_at || latest?.source_retrieved_at || null,
    rateDate: status?.rate_date || latest?.rate_date || null,
    sessionName: status?.session_name || latest?.session_name || null,
    lastError: status?.last_error || null,
    consecutiveFailures: Number(status?.consecutive_failures || 0),
    ibjaProvider: getIbjaProviderMetadata(),
    spotProvider: {
      enabled: spotRuntimeState.enabled,
      connected: spotRuntimeState.connected,
      stale: spotRuntimeState.stale,
      error: spotRuntimeState.error,
      cacheMaxAgeSeconds: spotRuntimeState.cacheMaxAgeSeconds,
      effectivePollSeconds: spotMaxSec,
      lastAttemptAt: spotRuntimeState.lastAttemptAt,
      lastSuccessAt: spotRuntimeState.lastSuccessAt,
      nextCheckAt: spotRuntimeState.nextScheduledSyncAt,
      consecutiveFailures: spotRuntimeState.consecutiveFailures
    }
  };
}

function scheduleNextIbjaSync(delayMs) {
  if (!schedulerActive) return;
  if (ibjaTimerHandle) clearTimeout(ibjaTimerHandle);
  const safeDelay = Math.max(15000, delayMs);
  ibjaHttpState.nextScheduledSyncAt = new Date(Date.now() + safeDelay).toISOString();
  ibjaTimerHandle = setTimeout(async () => {
    let nextDelay = getEffectiveIbjaIntervalSeconds() * 1000;
    try {
      const res = await syncBullionRates({ trigger: 'provider_aware_schedule', includeSpot: false });
      const status = await getSyncStatusRow();
      nextDelay = computeIbjaNextDelayMs({
        failed: !res.synced,
        failures: Number(status?.consecutive_failures || 0),
        policy: res.lastPolicy || null
      });
    } catch (err) {
      console.warn('[BullionScheduler] IBJA adaptive sync notice:', err.message);
      nextDelay = computeIbjaNextDelayMs({ failed: true, failures: 1 });
    }
    scheduleNextIbjaSync(nextDelay);
  }, safeDelay);

  if (typeof ibjaTimerHandle.unref === 'function') {
    ibjaTimerHandle.unref();
  }
}

function scheduleNextSpotSync(delayMs) {
  if (!schedulerActive || !SPOT_PROVIDER_ENABLED) return;
  if (spotTimerHandle) clearTimeout(spotTimerHandle);
  const safeDelay = Math.max(MIN_SPOT_POLL_SECONDS * 1000, delayMs);
  spotRuntimeState.nextScheduledSyncAt = new Date(Date.now() + safeDelay).toISOString();
  spotTimerHandle = setTimeout(async () => {
    let nextDelay = MIN_SPOT_POLL_SECONDS * 1000;
    try {
      const res = await syncLiveSpotRates();
      if (res?.connected && !res?.stale) {
        const ttlSec = spotRuntimeState.cacheMaxAgeSeconds
          ? clamp(spotRuntimeState.cacheMaxAgeSeconds + 1, MIN_SPOT_POLL_SECONDS, MAX_SPOT_POLL_SECONDS)
          : MIN_SPOT_POLL_SECONDS;
        nextDelay = ttlSec * 1000;
      } else {
        const backoff = Math.min(MAX_SPOT_POLL_SECONDS, 30 * Math.pow(2, Math.max(0, spotRuntimeState.consecutiveFailures - 1)));
        nextDelay = clamp(backoff, MIN_SPOT_POLL_SECONDS, MAX_SPOT_POLL_SECONDS) * 1000;
      }
    } catch (_) {
      nextDelay = 60 * 1000;
    }
    scheduleNextSpotSync(nextDelay);
  }, safeDelay);

  if (typeof spotTimerHandle.unref === 'function') {
    spotTimerHandle.unref();
  }
}

function startBullionScheduler() {
  if (schedulerActive) return { ibjaTimerHandle, spotTimerHandle };
  schedulerActive = true;

  // Startup warm sync for IBJA + Live Spot without blocking server startup
  syncBullionRates({ trigger: 'startup', includeSpot: true })
    .then((res) => {
      const ibjaDelay = computeIbjaNextDelayMs({
        failed: !res.synced,
        failures: res.synced ? 0 : 1,
        policy: res.lastPolicy || null
      });
      scheduleNextIbjaSync(ibjaDelay);
      const spotTtl = spotRuntimeState.cacheMaxAgeSeconds
        ? clamp(spotRuntimeState.cacheMaxAgeSeconds + 1, MIN_SPOT_POLL_SECONDS, MAX_SPOT_POLL_SECONDS)
        : MIN_SPOT_POLL_SECONDS;
      scheduleNextSpotSync(spotTtl * 1000);
    })
    .catch((err) => {
      console.warn('[BullionScheduler] Startup sync notice:', err.message);
      scheduleNextIbjaSync(30 * 1000);
      scheduleNextSpotSync(30 * 1000);
    });

  return { ibjaTimerHandle, spotTimerHandle };
}

function stopBullionScheduler() {
  schedulerActive = false;
  if (ibjaTimerHandle) {
    clearTimeout(ibjaTimerHandle);
    ibjaTimerHandle = null;
  }
  if (spotTimerHandle) {
    clearTimeout(spotTimerHandle);
    spotTimerHandle = null;
  }
}

module.exports = {
  BULLION_API_URL,
  SPOT_XAU_URL,
  SPOT_XAG_URL,
  NDTV_REFERENCE_URL,
  SUPPORTED_CITIES,
  BUY_SPREAD_PCT,
  SELL_SPREAD_PCT,
  GST_TAX_PCT,
  ensureBullionSchema,
  mapBullionPayload,
  syncBullionRates,
  syncLiveSpotRates,
  getMarketRates,
  getMarketHistory,
  getMetalPriceHistory,
  getSyncStatus,
  startBullionScheduler,
  stopBullionScheduler
};
