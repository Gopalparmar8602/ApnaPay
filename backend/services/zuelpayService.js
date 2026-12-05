const crypto = require('crypto');
const http = require('http');
const https = require('https');

const DEFAULT_BASE_URL = 'https://api.zuelpay.in';
const DEFAULT_TIMEOUT_MS = 25000;

// Official ZuelPay Circle / State IDs (https://developer.zuelpay.com/)
const ZUELPAY_CIRCLES = [
  { state_id: '1', name: 'Andhra Pradesh' },
  { state_id: '2', name: 'Assam' },
  { state_id: '3', name: 'Bihar & Jharkhand' },
  { state_id: '4', name: 'Chennai' },
  { state_id: '6', name: 'Delhi & NCR' },
  { state_id: '8', name: 'Gujarat' },
  { state_id: '9', name: 'Haryana' },
  { state_id: '10', name: 'Himachal Pradesh' },
  { state_id: '11', name: 'Jammu & Kashmir' },
  { state_id: '13', name: 'Karnataka' },
  { state_id: '14', name: 'Kerala' },
  { state_id: '15', name: 'Kolkata' },
  { state_id: '16', name: 'MP & Chattisgarh' },
  { state_id: '18', name: 'Maharashtra & Goa (except Mumbai)' },
  { state_id: '19', name: 'Mumbai' },
  { state_id: '20', name: 'North East' },
  { state_id: '21', name: 'Orissa' },
  { state_id: '22', name: 'Punjab' },
  { state_id: '23', name: 'Rajasthan' },
  { state_id: '24', name: 'Tamilnadu' },
  { state_id: '25', name: 'UP(EAST)' },
  { state_id: '26', name: 'UP(WEST) & Uttarakhand' },
  { state_id: '27', name: 'West Bengal' },
  { state_id: '28', name: 'All India (except Delhi/Mumbai)' }
];

// Official ZuelPay Operator Codes mapped to ApnaPay operator names
const ZUELPAY_OPERATOR_MAP = {
  RJP: { code: 'RJP', operator: 'Jio Prepaid', type: 'PREPAID', mina: 10, maxa: 10000 },
  ATP: { code: 'ATP', operator: 'Airtel Prepaid', type: 'PREPAID', mina: 10, maxa: 10000 },
  IDP: { code: 'IDP', operator: 'Vi Prepaid', type: 'PREPAID', mina: 10, maxa: 10000 },
  BGP: { code: 'BGP', operator: 'BSNL Prepaid', type: 'PREPAID', mina: 10, maxa: 10000 },
  MTNL: { code: 'MTNL', operator: 'MTNL Mumbai Prepaid', type: 'PREPAID', mina: 10, maxa: 10000 },
  ATV: { code: 'ATV', operator: 'Airtel Digital TV', type: 'DTH', mina: 50, maxa: 9999 },
  VTV: { code: 'VTV', operator: 'D2H', type: 'DTH', mina: 10, maxa: 25000 },
  DTV: { code: 'DTV', operator: 'Dish TV', type: 'DTH', mina: 100, maxa: 25000 },
  STV: { code: 'STV', operator: 'Sun Direct', type: 'DTH', mina: 5, maxa: 20000 },
  TTV: { code: 'TTV', operator: 'Tata Play', type: 'DTH', mina: 200, maxa: 30000 }
};

function mapOperatorNameToCode(operatorName = '') {
  const n = String(operatorName).toLowerCase();
  if (n.includes('jio')) return 'RJP';
  if (n.includes('airtel') && (n.includes('dth') || n.includes('digital tv'))) return 'ATV';
  if (n.includes('airtel')) return 'ATP';
  if (n.includes('vi') || n.includes('vodafone') || n.includes('idea')) return 'IDP';
  if (n.includes('bsnl')) return 'BGP';
  if (n.includes('mtnl')) return 'MTNL';
  if (n.includes('tata')) return 'TTV';
  if (n.includes('dish')) return 'DTV';
  if (n.includes('sun')) return 'STV';
  if (n.includes('d2h') || n.includes('videocon')) return 'VTV';
  return null;
}

function getConfig() {
  const baseUrl = String(process.env.ZUELPAY_API_BASE_URL || process.env.ZUELPAY_API_URL || DEFAULT_BASE_URL).trim().replace(/\/+$/, '');
  const token = String(process.env.ZUELPAY_API_TOKEN || '').trim();
  const clientSecret = String(process.env.ZUELPAY_CLIENT_SECRET || '').trim();
  const checksumSecret = String(process.env.ZUELPAY_CHECKSUM_SECRET || process.env.ZUELPAY_ACCOUNT_PASSWORD || clientSecret).trim();
  const registeredMobile = String(process.env.ZUELPAY_REGISTERED_MOBILE || '').trim();
  const accountPassword = String(process.env.ZUELPAY_ACCOUNT_PASSWORD || '').trim();
  const explicitChecksum = String(process.env.ZUELPAY_CHECKSUM || '').trim();
  return { baseUrl, token, clientSecret, checksumSecret, registeredMobile, accountPassword, explicitChecksum };
}

function isConfigured() {
  const { baseUrl, token, checksumSecret } = getConfig();
  return Boolean(baseUrl && token && checksumSecret);
}

/**
 * ZuelPay official CheckSum formula (https://developer.zuelpay.com/):
 * $string = "Token:Your Register Mobile"
 * $secret = ZUELPAY_CHECKSUM_SECRET / ZUELPAY_ACCOUNT_PASSWORD / Client Secret fallback
 * $sig = hash_hmac('sha256', $string, $secret)
 */
function buildChecksum() {
  const { token, checksumSecret, registeredMobile, explicitChecksum } = getConfig();
  if (explicitChecksum) return explicitChecksum;
  if (!token || !checksumSecret) return '';
  const payloadString = registeredMobile ? `${token}:${registeredMobile}` : token;
  return crypto.createHmac('sha256', checksumSecret).update(payloadString).digest('hex');
}

function buildHeaders() {
  const { token } = getConfig();
  const checkSum = buildChecksum();
  return {
    Token: token,
    checkSum,
    'Content-Type': 'application/json',
    Accept: 'application/json'
  };
}

/**
 * Helper for GET requests carrying a JSON body (e.g. ZuelPay /travel/bus/searchBus & /bookSeat)
 * because Fetch rejects request bodies on GET/HEAD.
 */
function requestWithBodyOnGet(urlStr, headers, bodyObj, timeoutMs) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(urlStr);
    const payload = JSON.stringify(bodyObj);
    const transport = parsed.protocol === 'http:' ? http : https;
    const req = transport.request(
      {
        hostname: parsed.hostname,
        port: parsed.port || (parsed.protocol === 'http:' ? 80 : 443),
        path: `${parsed.pathname}${parsed.search}`,
        method: 'GET',
        headers: {
          ...headers,
          'Content-Length': Buffer.byteLength(payload)
        },
        timeout: timeoutMs
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const rawText = Buffer.concat(chunks).toString('utf8');
          let json = {};
          try {
            json = rawText ? JSON.parse(rawText) : {};
          } catch (_) {
            json = { rawText: rawText.slice(0, 300) };
          }
          resolve({
            httpStatus: res.statusCode || 500,
            ok: (res.statusCode || 500) >= 200 && (res.statusCode || 500) < 300,
            data: json
          });
        });
      }
    );
    req.on('timeout', () => {
      req.destroy(Object.assign(new Error('ZuelPay timeout'), { name: 'AbortError' }));
    });
    req.on('error', reject);
    req.write(payload);
    req.end();
  });
}

/**
 * Safe HTTP wrapper with explicit timeout & sanitized error messages (never exposes secrets)
 */
async function callZuelpay(path, { method = 'POST', body = undefined, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const { baseUrl, token, checksumSecret } = getConfig();
  if (!token) {
    const err = new Error('ZUELPAY_API_TOKEN is missing in backend environment configuration.');
    err.status = 500;
    err.code = 'MISSING_ZUELPAY_TOKEN';
    throw err;
  }
  if (!checksumSecret && !getConfig().explicitChecksum) {
    const err = new Error('ZuelPay checksum secret credential is not configured on the backend.');
    err.status = 500;
    err.code = 'MISSING_ZUELPAY_CHECKSUM';
    throw err;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const url = `${baseUrl}${path.startsWith('/') ? path : `/${path}`}`;

  try {
    const upperMethod = String(method || 'POST').toUpperCase();
    const headers = buildHeaders();
    if (upperMethod === 'GET' && body !== undefined) {
      return await requestWithBodyOnGet(url, headers, body, timeoutMs);
    }

    const options = {
      method: upperMethod,
      headers,
      signal: controller.signal
    };
    if (body !== undefined && upperMethod !== 'GET') {
      options.body = JSON.stringify(body);
    }

    const res = await fetch(url, options);
    const rawText = await res.text();
    let json = {};
    try {
      json = rawText ? JSON.parse(rawText) : {};
    } catch (_) {
      json = { rawText: rawText.slice(0, 300) };
    }

    return {
      httpStatus: res.status,
      ok: res.ok,
      data: json
    };
  } catch (err) {
    if (err.name === 'AbortError') {
      const timeoutErr = new Error('ZuelPay API request timed out before receiving operator confirmation.');
      timeoutErr.status = 504;
      timeoutErr.code = 'ZUELPAY_TIMEOUT';
      timeoutErr.isTimeout = true;
      throw timeoutErr;
    }
    const netErr = new Error('Unable to reach ZuelPay gateway. Please verify network connectivity.');
    netErr.status = 502;
    netErr.code = 'ZUELPAY_NETWORK_ERROR';
    throw netErr;
  } finally {
    clearTimeout(timer);
  }
}

function detectProviderBlockReason(data = {}) {
  const msg = String(data?.msg || data?.error || data?.message || '').trim();
  const lower = msg.toLowerCase();
  if (lower.includes('white listed') || lower.includes('whitelisted') || lower.includes('ip is not matching')) {
    return {
      code: 'ZUELPAY_IP_NOT_WHITELISTED',
      detectedIp: data?.clinet_ip || data?.client_ip || null,
      message: `ZuelPay IP whitelist required${data?.clinet_ip ? ` (Server IP: ${data.clinet_ip})` : ''}. Add your backend public IP in ZuelPay Developer Settings.`
    };
  }
  if (
    lower.includes('not authorized to call') ||
    lower.includes('not activated') ||
    lower.includes('service not active') ||
    (lower.includes('not authorized') && lower.includes('contact us'))
  ) {
    return {
      code: 'ZUELPAY_MODULE_NOT_AUTHORIZED',
      message: msg || 'This ZuelPay API module is not yet enabled on your merchant account.'
    };
  }
  if (lower.includes('checksum') || lower.includes('token') || lower.includes('unauthorized')) {
    return {
      code: 'ZUELPAY_AUTH_FAILED',
      message: msg || 'ZuelPay authentication/checksum mismatch. Verify ZUELPAY_REGISTERED_MOBILE and ZUELPAY_ACCOUNT_PASSWORD in backend .env.'
    };
  }
  if (lower.includes('insufficient') || lower.includes('low balance') || lower.includes('wallet balance') || lower.includes('kyc balance')) {
    return {
      code: 'ZUELPAY_INSUFFICIENT_BALANCE',
      message: msg || 'Provider merchant wallet balance is insufficient to execute this request.'
    };
  }
  return null;
}

async function getWalletBalance() {
  const resp = await callZuelpay('/account/balance', { method: 'POST', timeoutMs: 12000 });
  const block = detectProviderBlockReason(resp.data);
  if (block) {
    return { ok: false, ...block, rawStatus: resp.httpStatus };
  }
  if (resp.ok && resp.data?.result === 0) {
    return {
      ok: true,
      balance: Number(resp.data.balance ?? 0),
      kycBalance: Number(resp.data.kyc_balance ?? 0)
    };
  }
  return {
    ok: false,
    code: 'ZUELPAY_BALANCE_ERROR',
    message: resp.data?.msg || resp.data?.error || 'Unable to fetch ZuelPay balance.'
  };
}

async function getOperators() {
  const resp = await callZuelpay('/utility/recharge/operators', { method: 'GET', timeoutMs: 12000 });
  const block = detectProviderBlockReason(resp.data);
  if (block) {
    return { ok: false, ...block, operators: [] };
  }
  if (resp.ok && Array.isArray(resp.data?.operator_lists)) {
    return {
      ok: true,
      operators: resp.data.operator_lists.map((op) => ({
        code: op.code,
        operator: op.operator,
        type: String(op.type || 'PREPAID').toUpperCase(),
        mina: Number(op.mina || 10),
        maxa: Number(op.maxa || 10000),
        state: op.state || ''
      }))
    };
  }
  return {
    ok: false,
    code: 'ZUELPAY_OPERATORS_ERROR',
    message: resp.data?.msg || resp.data?.error || 'Unable to fetch ZuelPay operator list.',
    operators: []
  };
}

async function lookupOperator(mobileNumber) {
  const cleanNum = String(mobileNumber || '').replace(/\D/g, '').slice(-10);
  const resp = await callZuelpay('/utility/addon/operator_lookup', {
    method: 'POST',
    body: { number: cleanNum },
    timeoutMs: 12000
  });
  const block = detectProviderBlockReason(resp.data);
  if (block) {
    return { ok: false, ...block };
  }
  if (resp.ok && (resp.data?.result === 0 || resp.data?.status === 'success') && resp.data?.code) {
    return {
      ok: true,
      code: String(resp.data.code).trim(),
      operatorName: resp.data.opearor || resp.data.operator || ZUELPAY_OPERATOR_MAP[resp.data.code]?.operator || resp.data.code,
      state: resp.data.state || '',
      stateId: resp.data.state_id ? String(resp.data.state_id) : '28',
      type: String(resp.data.type || 'PREPAID').toUpperCase()
    };
  }
  return {
    ok: false,
    code: 'ZUELPAY_LOOKUP_FAILED',
    message: resp.data?.msg || resp.data?.error || 'Could not auto-detect mobile operator.'
  };
}

async function getMobilePlans({ operatorCode, stateId = '28', number }) {
  const payload = {
    code: String(operatorCode || '').trim(),
    state_id: String(stateId || '28').trim()
  };
  if (number) {
    payload.number = String(number).replace(/\D/g, '').slice(-10);
  }
  const resp = await callZuelpay('/utility/addon/mobile_recharge_plans', {
    method: 'POST',
    body: payload,
    timeoutMs: 15000
  });
  const block = detectProviderBlockReason(resp.data);
  if (block) {
    return { ok: false, ...block, categories: [], plans: [] };
  }
  if (resp.ok && resp.data?.result === 0 && Array.isArray(resp.data?.plans)) {
    return {
      ok: true,
      categories: Array.isArray(resp.data.categories) ? resp.data.categories : [],
      plans: resp.data.plans.map((p) => ({
        id: String(p.id || p.planCode || `${payload.code}-${p.amount}`),
        plan_code: p.planCode || null,
        plan_name: p.planName || `₹${p.amount} Plan`,
        description: p.planDescription || '',
        amount: Number(p.amount || 0),
        validity_days: Number(p.validityInDays ?? parseInt(p.validity, 10)) || 0,
        validity_label: p.validity || (p.validityInDays ? `${p.validityInDays} Days` : 'N/A'),
        benefits: {
          data: p.dataBenefit || (p.planDetailItemList?.find((i) => i.key === 'data')?.displayValue) || null,
          talktime: p.talktime ? `₹${p.talktime}` : (p.planDetailItemList?.find((i) => i.key === 'talktime')?.displayValue) || null,
          voice: p.planDescription || '',
          sms: ''
        },
        planTypeList: Array.isArray(p.planTypeList) ? p.planTypeList.map(String) : [String(p.planType || '1')],
        specialTag: p.specialTag || null,
        source: 'zuelpay'
      }))
    };
  }
  return {
    ok: false,
    code: 'ZUELPAY_PLANS_ERROR',
    message: resp.data?.msg || resp.data?.error || 'Unable to fetch operator tariff plans from ZuelPay.',
    categories: [],
    plans: []
  };
}

async function validateRecharge({ operatorCode, number, agentId, amount }) {
  const resp = await callZuelpay('/utility/recharge/validation', {
    method: 'POST',
    body: {
      code: String(operatorCode).trim(),
      number: String(number).replace(/\D/g, '').slice(-10),
      agent_id: String(agentId).trim(),
      amount: Number(amount)
    },
    timeoutMs: 12000
  });
  const block = detectProviderBlockReason(resp.data);
  if (block) {
    return { ok: false, blockedByConfig: true, ...block };
  }
  if (!resp.ok || resp.data?.result === 1 || String(resp.data?.status).toLowerCase() === 'error') {
    return {
      ok: false,
      blockedByConfig: false,
      code: 'RECHARGE_VALIDATION_FAILED',
      message: resp.data?.msg || resp.data?.error || 'Recharge validation failed for selected operator/amount.'
    };
  }
  return { ok: true };
}

/**
 * Execute Recharge Payment on ZuelPay (POST /utility/recharge/payment)
 * Never auto-retries! Returns explicit outcome: 'SUCCESS' | 'PENDING' | 'FAILED' | 'UNCERTAIN'
 */
async function executeRecharge({ operatorCode, number, agentId, amount }) {
  try {
    const resp = await callZuelpay('/utility/recharge/payment', {
      method: 'POST',
      body: {
        code: String(operatorCode).trim(),
        number: String(number).replace(/\D/g, '').slice(-10),
        agent_id: String(agentId).trim(),
        amount: String(amount)
      },
      timeoutMs: DEFAULT_TIMEOUT_MS
    });

    const d = resp.data || {};
    const block = detectProviderBlockReason(d);
    if (block) {
      return {
        outcome: 'FAILED',
        code: block.code,
        detectedIp: block.detectedIp || null,
        tlid: d.tlid || null,
        utr: null,
        biller: d.biller || null,
        message: block.message
      };
    }

    const cbStatus = String(d.callback_status || '').trim().toUpperCase();
    const rawStatus = String(d.status || '').trim().toLowerCase();

    if (cbStatus === 'SUCCESS' || (resp.ok && d.result === 0 && rawStatus === 'success' && cbStatus !== 'PENDING')) {
      return {
        outcome: 'SUCCESS',
        tlid: d.tlid || null,
        utr: d.utr && String(d.utr) !== '0' ? String(d.utr) : null,
        biller: d.biller || null,
        message: d.msg || 'Recharge completed successfully.'
      };
    }

    if (cbStatus === 'PENDING' || (resp.ok && d.result === 0 && String(d.msg || '').toLowerCase().includes('queued'))) {
      return {
        outcome: 'PENDING',
        tlid: d.tlid || null,
        utr: d.utr || null,
        biller: d.biller || null,
        message: d.msg || 'Transaction queued for processing with operator.'
      };
    }

    if (cbStatus === 'FAILED' || rawStatus === 'failed' || d.result === 1 || resp.httpStatus >= 400) {
      return {
        outcome: 'FAILED',
        code: 'ZUELPAY_RECHARGE_FAILED',
        tlid: d.tlid || null,
        utr: null,
        biller: d.biller || null,
        message: d.error || d.msg || d.message || 'Recharge rejected by telecom operator.'
      };
    }

    // Ambiguous response must be treated as PENDING/UNCERTAIN, never failed+refunded blindly
    return {
      outcome: 'PENDING',
      tlid: d.tlid || null,
      utr: d.utr || null,
      biller: d.biller || null,
      message: d.msg || 'Recharge awaiting confirmation from operator.'
    };
  } catch (err) {
    if (err.isTimeout) {
      return {
        outcome: 'PENDING',
        isTimeout: true,
        tlid: null,
        utr: null,
        message: err.message
      };
    }
    return {
      outcome: 'PENDING',
      isUncertainNetwork: true,
      tlid: null,
      utr: null,
      message: err.message || 'Network uncertainty while contacting recharge provider. Awaiting status verification.'
    };
  }
}

/**
 * Verify ZuelPay Webhook checkSum:
 * HMAC-SHA256(JSON.stringify(webhook_res), ZUELPAY_CLIENT_SECRET)
 */
function verifyWebhookChecksum(webhookRes, receivedChecksum, rawWebhookResSlice = null) {
  const { clientSecret } = getConfig();
  if (!clientSecret || !webhookRes || !receivedChecksum) return false;

  const received = String(receivedChecksum).trim().toLowerCase();
  const candidates = new Set();
  const serialized = JSON.stringify(webhookRes);
  candidates.add(serialized);
  // PHP json_encode default escapes forward slashes
  candidates.add(serialized.replace(/\//g, '\\/'));
  if (rawWebhookResSlice) {
    candidates.add(rawWebhookResSlice);
  }

  for (const cand of candidates) {
    const expected = crypto.createHmac('sha256', clientSecret).update(cand).digest('hex').toLowerCase();
    const a = Buffer.from(expected, 'utf8');
    const b = Buffer.from(received, 'utf8');
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      return true;
    }
  }
  return false;
}

const EXPERIAN_ACCOUNT_TYPE_LABELS = {
  1: 'Auto Loan',
  2: 'Housing Loan',
  3: 'Property Loan',
  4: 'Loan Against Shares/Securities',
  5: 'Personal Loan',
  6: 'Consumer Loan',
  7: 'Gold Loan',
  8: 'Education Loan',
  9: 'Loan to Professional',
  10: 'Credit Card',
  11: 'Leasing',
  12: 'Overdraft',
  13: 'Two-Wheeler Loan',
  14: 'Non-Funded Credit Facility',
  15: 'Loan Against Bank Deposits',
  16: 'Fleet Card',
  17: 'Commercial Vehicle Loan',
  31: 'Secured Credit Card',
  32: 'Used Car Loan',
  33: 'Construction Equipment Loan',
  34: 'Tractor Loan',
  35: 'Corporate Credit Card',
  36: 'Kisan Credit Card',
  37: 'Loan on Credit Card',
  51: 'Business Loan (General)',
  52: 'Business Loan (Priority Sector - Small Business)',
  53: 'Business Loan (Priority Sector - Agriculture)',
  54: 'Business Loan (Priority Sector - Others)',
  59: 'Business Loan Against Bank Deposits',
  61: 'Business Loan (Unsecured)',
  69: 'Short-Term Personal Loan'
};

const EXPERIAN_STATUS_LABELS = {
  11: 'Active',
  13: 'Closed',
  21: 'Suit Filed / Default',
  22: 'Willful Default',
  23: 'Suit Filed (Willful Default)',
  24: 'Written-off',
  25: 'Settled',
  53: 'Written-off & Settled',
  71: 'Active (Restructured)',
  78: 'Restructured Loan',
  80: 'Settled / Post Write-off Closed',
  82: 'Sold / Purchased',
  83: 'Post Write-off Settled',
  84: 'Account Sold',
  89: 'Written-off',
  93: 'Suit Filed'
};

function formatCompactYmd(val) {
  const s = String(val || '').replace(/\D/g, '');
  if (s.length === 8) {
    return `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
  }
  return val ? String(val) : null;
}

function getScoreBand(score) {
  const n = Number(score || 0);
  if (n >= 750) return 'Excellent';
  if (n >= 700) return 'Good';
  if (n >= 650) return 'Fair';
  if (n > 0) return 'Poor';
  return 'N/A';
}

function parseExperianReportData(payload = {}, fallbackInput = {}) {
  const data = payload?.data && typeof payload.data === 'object' ? payload.data : payload;
  const creditReport = data?.credit_report && typeof data.credit_report === 'object' ? data.credit_report : {};
  const header = creditReport.CreditProfileHeader || {};
  const cais = creditReport.CAIS_Account || {};
  const summaryRaw = cais.CAIS_Summary || {};
  const creditAcctSummary = summaryRaw.Credit_Account || {};
  const balanceSummary = summaryRaw.Total_Outstanding_Balance || {};
  const rawAccounts = Array.isArray(cais.CAIS_Account_DETAILS) ? cais.CAIS_Account_DETAILS : [];

  let totalHistoryChecks = 0;
  let onTimeChecks = 0;
  let revolvingLimit = 0;
  let revolvingBalance = 0;

  const accounts = rawAccounts.map((acc, idx) => {
    const typeCode = Number(acc.Account_Type);
    const statusCode = Number(acc.Account_Status);
    const currentBalance = Number(acc.Current_Balance || 0) || 0;
    const creditLimit = Number(acc.Credit_Limit_Amount || 0) || 0;
    const sanctioned = Number(acc.Highest_Credit_or_Original_Loan_Amount || 0) || 0;
    const pastDue = Number(acc.Amount_Past_Due || 0) || 0;
    const portfolio = String(acc.Portfolio_Type || '').toUpperCase();

    if ((portfolio === 'R' || typeCode === 10 || typeCode === 31) && creditLimit > 0 && statusCode !== 13) {
      revolvingLimit += creditLimit;
      revolvingBalance += currentBalance;
    }

    const hist = Array.isArray(acc.CAIS_Account_History) ? acc.CAIS_Account_History : [];
    for (const h of hist) {
      if (h && h.Days_Past_Due !== '' && h.Days_Past_Due !== null && h.Days_Past_Due !== undefined) {
        totalHistoryChecks += 1;
        if (Number(h.Days_Past_Due) === 0) onTimeChecks += 1;
      }
    }

    const isClosed = statusCode === 13 || Boolean(acc.Date_Closed);
    return {
      index: idx + 1,
      accountNumber: acc.Account_Number || 'XXXX',
      accountTypeCode: Number.isFinite(typeCode) ? typeCode : null,
      accountTypeLabel: EXPERIAN_ACCOUNT_TYPE_LABELS[typeCode] || `Credit Account (${acc.Account_Type || 'N/A'})`,
      portfolioType: portfolio === 'R' ? 'Revolving' : portfolio === 'I' ? 'Installment' : (portfolio || 'Standard'),
      statusCode: Number.isFinite(statusCode) ? statusCode : null,
      statusLabel: EXPERIAN_STATUS_LABELS[statusCode] || (isClosed ? 'Closed' : 'Active'),
      isClosed,
      openDate: formatCompactYmd(acc.Open_Date),
      closedDate: formatCompactYmd(acc.Date_Closed),
      lastPaymentDate: formatCompactYmd(acc.Date_of_Last_Payment),
      dateReported: formatCompactYmd(acc.Date_Reported),
      sanctionedAmount: sanctioned,
      creditLimit,
      currentBalance,
      amountPastDue: pastDue,
      rateOfInterest: acc.Rate_of_Interest !== '' && acc.Rate_of_Interest !== undefined ? Number(acc.Rate_of_Interest) : null,
      repaymentTenure: Number(acc.Repayment_Tenure || acc.Terms_Duration || 0) || null,
      recentHistory: hist.slice(0, 12).map((h) => ({
        year: h.Year,
        month: h.Month,
        dpd: h.Days_Past_Due === '' || h.Days_Past_Due === null || h.Days_Past_Due === undefined ? null : Number(h.Days_Past_Due),
        assetClass: h.Asset_Classification || '?'
      }))
    };
  });

  const activeFallback = accounts.filter((a) => !a.isClosed).length;
  const closedFallback = accounts.filter((a) => a.isClosed).length;
  const defaultFallback = accounts.filter((a) => a.amountPastDue > 0 || (a.statusCode && [21, 22, 23, 24, 53, 89, 93].includes(a.statusCode))).length;

  const creditScore = Number(data?.credit_score || 0) || 0;
  const totalAccounts = Number(creditAcctSummary.CreditAccountTotal ?? accounts.length) || accounts.length;
  const activeAccounts = Number(creditAcctSummary.CreditAccountActive ?? activeFallback);
  const closedAccounts = Number(creditAcctSummary.CreditAccountClosed ?? closedFallback);
  const defaultAccounts = Number(creditAcctSummary.CreditAccountDefault ?? defaultFallback);

  const outstandingSecured = Number(balanceSummary.Outstanding_Balance_Secured || 0) || 0;
  const outstandingUnsecured = Number(balanceSummary.Outstanding_Balance_UnSecured || 0) || 0;
  const outstandingAll = Number(
    balanceSummary.Outstanding_Balance_All ?? (outstandingSecured + outstandingUnsecured)
  ) || accounts.reduce((sum, a) => sum + (a.currentBalance || 0), 0);

  const onTimePaymentPct = totalHistoryChecks > 0
    ? Number(((onTimeChecks / totalHistoryChecks) * 100).toFixed(1))
    : 100.0;

  const creditUtilizationPct = revolvingLimit > 0
    ? Number(Math.min(100, (revolvingBalance / revolvingLimit) * 100).toFixed(1))
    : null;

  const applicant = creditReport.Current_Application?.Current_Application_Details?.Current_Applicant_Details || {};
  const applicantAddress = creditReport.Current_Application?.Current_Application_Details?.Current_Applicant_Address_Details || {};

  return {
    bureau: 'Experian',
    clientId: data?.client_id || null,
    name: data?.name || [applicant.First_Name, applicant.Last_Name].filter(Boolean).join(' ') || fallbackInput.name || '',
    mobile: String(data?.mobile || applicant.MobilePhoneNumber || fallbackInput.mobile || ''),
    pan: String(data?.pan || applicant.IncomeTaxPan || fallbackInput.pan || '').toUpperCase(),
    creditScore,
    scoreCategory: getScoreBand(creditScore),
    scoreRange: '300 - 900',
    reportNumber: header.ReportNumber ? String(header.ReportNumber) : null,
    reportVersion: header.Version || null,
    reportDate: formatCompactYmd(header.ReportDate) || new Date().toISOString().slice(0, 10),
    summary: {
      totalAccounts,
      activeAccounts,
      closedAccounts,
      defaultAccounts,
      suitFiledBalance: Number(creditAcctSummary.CADSuitFiledCurrentBalance || 0) || 0,
      outstandingSecured,
      outstandingUnsecured,
      outstandingAll,
      unsecuredPct: Number(balanceSummary.Outstanding_Balance_UnSecured_Percentage ?? 0) || 0,
      securedPct: Number(balanceSummary.Outstanding_Balance_Secured_Percentage ?? 0) || 0,
      onTimePaymentPct,
      creditUtilizationPct
    },
    applicantAddress: applicantAddress?.FlatNoPlotNoHouseNo
      ? {
          line1: applicantAddress.FlatNoPlotNoHouseNo,
          city: applicantAddress.City || '',
          pincode: applicantAddress.PINCode ? String(applicantAddress.PINCode) : ''
        }
      : null,
    accounts
  };
}

function parseEquifaxReportData(payload = {}, fallbackInput = {}) {
  const data = payload?.data && typeof payload.data === 'object' ? payload.data : payload;
  const creditReport = data?.credit_report && typeof data.credit_report === 'object' ? data.credit_report : {};
  const header = creditReport.InquiryResponseHeader || {};
  const retail = creditReport.CCRResponse?.CIRReportDataLst?.[0]?.CIRReportData || {};
  const summaryRaw = retail.RetailAccountsSummary || {};
  const rawAccounts = Array.isArray(retail.RetailAccountDetails) ? retail.RetailAccountDetails : [];

  const creditScore = Number(data?.credit_score || 0) || 0;
  const accounts = rawAccounts.map((acc, idx) => ({
    index: idx + 1,
    accountNumber: acc.AccountNumber || 'XXXX',
    accountTypeCode: null,
    accountTypeLabel: acc.AccountType || 'Credit Account',
    portfolioType: acc.OwnershipType || 'Individual',
    statusCode: null,
    statusLabel: acc.Open === 'No' || acc.DateClosed ? 'Closed' : 'Active',
    isClosed: acc.Open === 'No' || Boolean(acc.DateClosed),
    openDate: acc.DateOpened || null,
    closedDate: acc.DateClosed || null,
    lastPaymentDate: acc.LastPaymentDate || null,
    dateReported: acc.DateReported || null,
    sanctionedAmount: Number(acc.SanctionAmount || acc.HighCredit || 0) || 0,
    creditLimit: Number(acc.CreditLimit || 0) || 0,
    currentBalance: Number(acc.Balance || 0) || 0,
    amountPastDue: Number(acc.PastDueAmount || 0) || 0,
    rateOfInterest: acc.InterestRate ? Number(acc.InterestRate) : null,
    repaymentTenure: acc.RepaymentTenure ? Number(acc.RepaymentTenure) : null,
    recentHistory: []
  }));

  return {
    bureau: 'Equifax',
    clientId: data?.client_id || null,
    name: data?.name || fallbackInput.name || '',
    mobile: String(data?.mobile || fallbackInput.mobile || ''),
    pan: String(fallbackInput.pan || '').toUpperCase(),
    creditScore,
    scoreCategory: getScoreBand(creditScore),
    scoreRange: '300 - 900',
    reportNumber: header.ReportOrderNO ? String(header.ReportOrderNO) : null,
    reportVersion: null,
    reportDate: header.Date || new Date().toISOString().slice(0, 10),
    summary: {
      totalAccounts: Number(summaryRaw.NoOfAccounts ?? accounts.length) || accounts.length,
      activeAccounts: Number(summaryRaw.NoOfActiveAccounts ?? accounts.filter((a) => !a.isClosed).length),
      closedAccounts: accounts.filter((a) => a.isClosed).length,
      defaultAccounts: Number(summaryRaw.NoOfPastDueAccounts ?? 0),
      suitFiledBalance: 0,
      outstandingSecured: 0,
      outstandingUnsecured: 0,
      outstandingAll: Number(summaryRaw.TotalBalanceAmount || 0) || 0,
      unsecuredPct: 0,
      securedPct: 0,
      onTimePaymentPct: 100.0,
      creditUtilizationPct: null
    },
    applicantAddress: null,
    accounts
  };
}

/**
 * Fetch Credit Score / CIBIL Report via ZuelPay Experian API
 * Official Endpoint: POST https://api.zuelpay.in/verification/experian_report
 * Always uses process.env.ZUELPAY_API_TOKEN & process.env.ZUELPAY_CLIENT_SECRET
 */
async function fetchExperianReport({ pan, name, mobile }) {
  const cleanPan = String(pan || '').trim().toUpperCase();
  const cleanName = String(name || '').trim();
  const cleanMobile = String(mobile || '').replace(/\D/g, '').slice(-10);

  const resp = await callZuelpay('/verification/experian_report', {
    method: 'POST',
    body: {
      pan: cleanPan,
      name: cleanName,
      mobile: cleanMobile
    },
    timeoutMs: DEFAULT_TIMEOUT_MS
  });

  const block = detectProviderBlockReason(resp.data);
  if (block) {
    return { ok: false, ...block, httpStatus: resp.httpStatus };
  }

  const dataNode = resp.data?.data || (resp.data?.credit_score !== undefined ? resp.data : null);
  if (resp.ok && dataNode && dataNode.credit_score !== undefined && dataNode.credit_score !== null) {
    return {
      ok: true,
      bureau: 'Experian',
      normalized: parseExperianReportData(resp.data, { pan: cleanPan, name: cleanName, mobile: cleanMobile }),
      raw: resp.data
    };
  }

  return {
    ok: false,
    code: 'ZUELPAY_CREDIT_REPORT_FAILED',
    httpStatus: resp.httpStatus,
    message: resp.data?.msg || resp.data?.error || resp.data?.message || 'Unable to retrieve Experian credit report from ZuelPay.'
  };
}

/**
 * Fetch Credit Score Report via ZuelPay Equifax API
 * Official Endpoint: POST https://api.zuelpay.in/verification/equifax_report
 */
async function fetchEquifaxReport({ pan, name, mobile }) {
  const cleanPan = String(pan || '').trim().toUpperCase();
  const cleanName = String(name || '').trim();
  const cleanMobile = String(mobile || '').replace(/\D/g, '').slice(-10);

  const resp = await callZuelpay('/verification/equifax_report', {
    method: 'POST',
    body: {
      pan: cleanPan,
      name: cleanName,
      mobile: cleanMobile
    },
    timeoutMs: DEFAULT_TIMEOUT_MS
  });

  const block = detectProviderBlockReason(resp.data);
  if (block) {
    return { ok: false, ...block, httpStatus: resp.httpStatus };
  }

  const dataNode = resp.data?.data || (resp.data?.credit_score !== undefined ? resp.data : null);
  if (resp.ok && dataNode && dataNode.credit_score !== undefined && dataNode.credit_score !== null) {
    return {
      ok: true,
      bureau: 'Equifax',
      normalized: parseEquifaxReportData(resp.data, { pan: cleanPan, name: cleanName, mobile: cleanMobile }),
      raw: resp.data
    };
  }

  return {
    ok: false,
    code: 'ZUELPAY_CREDIT_REPORT_FAILED',
    httpStatus: resp.httpStatus,
    message: resp.data?.msg || resp.data?.error || resp.data?.message || 'Unable to retrieve Equifax credit report from ZuelPay.'
  };
}

/**
 * Shared outcome classifier for ZuelPay transactional POST endpoints
 * (Bank Payout, UPI Payout, Utility Bill Payment, Gift Card Payment)
 */
function classifyZuelpayTransactionOutcome(resp, defaultSuccessMsg = 'Transaction successful.', defaultFailMsg = 'Transaction failed.') {
  const d = resp?.data || {};
  const block = detectProviderBlockReason(d);
  if (block) {
    return {
      outcome: 'FAILED',
      code: block.code,
      detectedIp: block.detectedIp || null,
      tlid: d.tlid || d.order_id || null,
      utr: null,
      biller: d.biller || null,
      message: block.message,
      raw: d
    };
  }

  const cbStatus = String(d.callback_status || '').trim().toUpperCase();
  const rawStatus = String(d.status || '').trim().toLowerCase();
  const utrVal = d.utr || d.bank_ref;
  const utr = utrVal && String(utrVal) !== '0' ? String(utrVal).trim() : null;
  const tlid = d.tlid || d.order_id || null;

  if (cbStatus === 'SUCCESS' || (resp.ok && (d.result === 0 || rawStatus === 'success') && cbStatus !== 'PENDING' && rawStatus !== 'failed' && d.result !== 1)) {
    return {
      outcome: 'SUCCESS',
      tlid,
      utr,
      biller: d.biller || null,
      chargedAmount: d.charged_amount !== undefined ? Number(d.charged_amount) : undefined,
      voucher: d.voucher || null,
      message: d.msg || d.message || defaultSuccessMsg,
      raw: d
    };
  }

  if (cbStatus === 'PENDING' || rawStatus === 'pending' || (resp.ok && d.result === 0 && String(d.msg || '').toLowerCase().includes('queued'))) {
    return {
      outcome: 'PENDING',
      tlid,
      utr,
      biller: d.biller || null,
      message: d.msg || d.message || 'Transaction queued / pending operator confirmation.',
      raw: d
    };
  }

  if (cbStatus === 'FAILED' || rawStatus === 'failed' || d.result === 1 || resp.httpStatus >= 400) {
    return {
      outcome: 'FAILED',
      code: 'ZUELPAY_TXN_FAILED',
      tlid,
      utr: null,
      biller: d.biller || null,
      message: d.error || d.msg || d.message || defaultFailMsg,
      raw: d
    };
  }

  return {
    outcome: 'PENDING',
    tlid,
    utr,
    biller: d.biller || null,
    message: d.msg || d.message || 'Awaiting final confirmation from provider.',
    raw: d
  };
}

// ==========================================
// ZUELPAY PAYOUT APIs (BANK IMPS/NEFT & UPI)
// ==========================================

async function executeBankPayout({ account, accountName, ifsc, amount, mobile, email, agentId, paymentType = 'IMPS', remark = 'ApnaPay Payout' }) {
  try {
    const resp = await callZuelpay('/finance/payout/payment', {
      method: 'POST',
      body: {
        account: String(account || '').trim(),
        account_name: String(accountName || '').trim(),
        agent_id: String(agentId || '').trim(),
        amount: Number(amount).toFixed(2),
        ifsc: String(ifsc || '').trim().toUpperCase(),
        email: String(email || '').trim(),
        mobile: String(mobile || '').replace(/\D/g, '').slice(-10),
        remark: String(remark || 'ApnaPay Payout').slice(0, 60),
        payment_type: String(paymentType || 'IMPS').trim().toUpperCase()
      },
      timeoutMs: DEFAULT_TIMEOUT_MS
    });
    return classifyZuelpayTransactionOutcome(resp, 'Bank payout processed successfully.', 'Bank payout failed.');
  } catch (err) {
    return {
      outcome: 'PENDING',
      isTimeout: Boolean(err.isTimeout),
      tlid: null,
      utr: null,
      message: err.message || 'Network uncertainty while contacting payout gateway.'
    };
  }
}

async function getBankPayoutStatus({ agentId, tlid } = {}) {
  const qs = new URLSearchParams();
  if (agentId) qs.set('agent_id', String(agentId).trim());
  if (tlid) qs.set('tlid', String(tlid).trim());
  const resp = await callZuelpay(`/finance/payout/status?${qs.toString()}`, { method: 'GET', timeoutMs: 15000 });
  const block = detectProviderBlockReason(resp.data);
  if (block) return { ok: false, ...block, httpStatus: resp.httpStatus };
  const d = resp.data || {};
  const st = String(d.status || d.callback_status || '').trim().toUpperCase();
  return {
    ok: resp.ok && (d.result === 0 || Boolean(st)),
    status: st === 'SUCCESS' ? 'SUCCESS' : st === 'FAILED' ? 'FAILED' : 'PENDING',
    tlid: d.tlid || tlid || null,
    agentId: d.agent_id || agentId || null,
    utr: d.utr || null,
    amount: d.amount !== undefined ? Number(d.amount) : null,
    chargedAmount: d.charged_amount !== undefined ? Number(d.charged_amount) : null,
    bank: d.bank || null,
    account: d.account || null,
    ifsc: d.ifsc || null,
    message: d.msg || d.error || d.message || `Status: ${st || 'PENDING'}`,
    raw: d
  };
}

async function executeUpiPayout({ vpa, mobile, accountName, agentId, amount }) {
  try {
    const resp = await callZuelpay('/finance/upi/payment', {
      method: 'POST',
      body: {
        vpa: String(vpa || '').trim().toLowerCase(),
        mobile: String(mobile || '').replace(/\D/g, '').slice(-10),
        account_name: String(accountName || 'Beneficiary').trim(),
        agent_id: String(agentId || '').trim(),
        amount: String(amount)
      },
      timeoutMs: DEFAULT_TIMEOUT_MS
    });
    return classifyZuelpayTransactionOutcome(resp, 'UPI payout completed successfully.', 'UPI payout failed.');
  } catch (err) {
    return {
      outcome: 'PENDING',
      isTimeout: Boolean(err.isTimeout),
      tlid: null,
      utr: null,
      message: err.message || 'Network uncertainty while contacting UPI payout gateway.'
    };
  }
}

async function getUpiPayoutStatus({ agentId, tlid } = {}) {
  const qs = new URLSearchParams();
  if (agentId) qs.set('agent_id', String(agentId).trim());
  if (tlid) qs.set('tlid', String(tlid).trim());
  const resp = await callZuelpay(`/finance/upi/status?${qs.toString()}`, { method: 'GET', timeoutMs: 15000 });
  const block = detectProviderBlockReason(resp.data);
  if (block) return { ok: false, ...block, httpStatus: resp.httpStatus };
  const d = resp.data || {};
  const st = String(d.status || d.callback_status || '').trim().toUpperCase();
  return {
    ok: resp.ok && (d.result === 0 || Boolean(st)),
    status: st === 'SUCCESS' ? 'SUCCESS' : st === 'FAILED' ? 'FAILED' : 'PENDING',
    tlid: d.tlid || tlid || null,
    agentId: d.agent_id || agentId || null,
    utr: d.utr || null,
    amount: d.amount !== undefined ? Number(d.amount) : null,
    chargedAmount: d.charged_amount !== undefined ? Number(d.charged_amount) : null,
    bank: d.bank || null,
    message: d.msg || d.error || d.message || `Status: ${st || 'PENDING'}`,
    raw: d
  };
}

// ==========================================
// ZUELPAY UTILITY BILL PAY APIs (BBPS)
// ==========================================

async function getBillCategories() {
  const resp = await callZuelpay('/utility/bill/category', { method: 'GET', timeoutMs: 12000 });
  const block = detectProviderBlockReason(resp.data);
  if (block) return { ok: false, ...block, categories: [] };
  if (resp.ok && Array.isArray(resp.data?.categories)) {
    return {
      ok: true,
      categories: resp.data.categories
    };
  }
  return {
    ok: false,
    code: 'ZUELPAY_BILL_CAT_ERROR',
    message: resp.data?.msg || resp.data?.error || 'Unable to fetch bill categories from ZuelPay.',
    categories: []
  };
}

async function getBillersByType(type = 'ELECTRICITY') {
  const cleanType = String(type || 'ELECTRICITY').trim().toUpperCase();
  const resp = await callZuelpay(`/utility/bill/lists?type=${encodeURIComponent(cleanType)}`, { method: 'GET', timeoutMs: 15000 });
  const block = detectProviderBlockReason(resp.data);
  if (block) return { ok: false, ...block, billers: [] };
  if (resp.ok && (resp.data?.result === 0 || Array.isArray(resp.data?.billers))) {
    return {
      ok: true,
      type: resp.data.type || cleanType,
      billers: Array.isArray(resp.data.billers) ? resp.data.billers : []
    };
  }
  return {
    ok: false,
    code: 'ZUELPAY_BILLERS_ERROR',
    message: resp.data?.msg || resp.data?.error || 'Unable to fetch billers from ZuelPay.',
    billers: []
  };
}

async function fetchUtilityBill({ code, agentId, paramPrimary, optional1 = '', optional2 = '', optional3 = '', optional4 = '', optional5 = '' }) {
  const resp = await callZuelpay('/utility/bill/fetchBill', {
    method: 'POST',
    body: {
      code: String(code || '').trim(),
      agent_id: String(agentId || '').trim(),
      param_primary: String(paramPrimary || '').trim(),
      optional1: String(optional1 || ''),
      optional2: String(optional2 || ''),
      optional3: String(optional3 || ''),
      optional4: String(optional4 || ''),
      optional5: String(optional5 || '')
    },
    timeoutMs: 20000
  });
  const block = detectProviderBlockReason(resp.data);
  if (block) return { ok: false, ...block, httpStatus: resp.httpStatus };
  const d = resp.data || {};
  if (resp.ok && (d.result === 0 || String(d.status).toLowerCase() === 'success')) {
    return {
      ok: true,
      billAmount: Number(d.billAmount || d.amount || 0),
      fetchData: Array.isArray(d.fetchdata) ? d.fetchdata : [],
      raw: d
    };
  }
  return {
    ok: false,
    code: 'ZUELPAY_BILL_FETCH_FAILED',
    message: d.msg || d.error || d.message || 'Unable to fetch bill from ZuelPay.'
  };
}

async function payUtilityBill({ code, agentId, paramPrimary, optional1 = '', optional2 = '', optional3 = '', optional4 = '', optional5 = '', amount }) {
  try {
    const resp = await callZuelpay('/utility/bill/payment', {
      method: 'POST',
      body: {
        code: String(code || '').trim(),
        agent_id: String(agentId || '').trim(),
        param_primary: String(paramPrimary || '').trim(),
        optional1: String(optional1 || ''),
        optional2: String(optional2 || ''),
        optional3: String(optional3 || ''),
        optional4: String(optional4 || ''),
        optional5: String(optional5 || ''),
        amount: Number(amount)
      },
      timeoutMs: DEFAULT_TIMEOUT_MS
    });
    return classifyZuelpayTransactionOutcome(resp, 'Utility bill paid successfully.', 'Utility bill payment failed.');
  } catch (err) {
    return {
      outcome: 'PENDING',
      isTimeout: Boolean(err.isTimeout),
      tlid: null,
      utr: null,
      message: err.message || 'Network uncertainty while paying utility bill.'
    };
  }
}

// ==========================================
// ZUELPAY GIFT CARD / BRAND VOUCHER APIs
// ==========================================

async function getGiftCardCategories() {
  const resp = await callZuelpay('/giftcard/category', { method: 'GET', timeoutMs: 12000 });
  const block = detectProviderBlockReason(resp.data);
  if (block) return { ok: false, ...block, categories: [] };
  if (resp.ok && Array.isArray(resp.data?.categories)) {
    return {
      ok: true,
      categories: resp.data.categories.map((c) => c.type || c.name || c).filter(Boolean)
    };
  }
  return {
    ok: false,
    code: 'ZUELPAY_GIFTCARD_CAT_ERROR',
    message: resp.data?.msg || resp.data?.error || 'Unable to fetch gift card categories.',
    categories: []
  };
}

async function getGiftCardBrands(type = 'ALL') {
  const cleanType = String(type || 'ALL').trim() || 'ALL';
  const resp = await callZuelpay(`/giftcard/lists?type=${encodeURIComponent(cleanType)}`, { method: 'GET', timeoutMs: 15000 });
  const block = detectProviderBlockReason(resp.data);
  if (block) return { ok: false, ...block, brands: [] };
  if (resp.ok && (resp.data?.result === 0 || Array.isArray(resp.data?.brands))) {
    return {
      ok: true,
      type: resp.data.type || cleanType,
      brands: Array.isArray(resp.data.brands) ? resp.data.brands : []
    };
  }
  return {
    ok: false,
    code: 'ZUELPAY_GIFTCARD_BRANDS_ERROR',
    message: resp.data?.msg || resp.data?.error || 'Unable to fetch gift card brands.',
    brands: []
  };
}

async function buyGiftCardVoucher({ code, agentId, amount, receiverName, receiverEmail, receiverMobile, giftMessage = '' }) {
  try {
    const resp = await callZuelpay('/giftcard/payment', {
      method: 'POST',
      body: {
        code: String(code || '').trim(),
        agent_id: String(agentId || '').trim(),
        amount: Number(amount),
        receiver_name: String(receiverName || '').trim(),
        receiver_email: String(receiverEmail || '').trim(),
        receiver_mobile: String(receiverMobile || '').replace(/\D/g, '').slice(-10),
        gift_message: String(giftMessage || '').trim()
      },
      timeoutMs: DEFAULT_TIMEOUT_MS
    });
    return classifyZuelpayTransactionOutcome(resp, 'Gift Card voucher purchased successfully.', 'Gift Card purchase failed.');
  } catch (err) {
    return {
      outcome: 'PENDING',
      isTimeout: Boolean(err.isTimeout),
      tlid: null,
      utr: null,
      message: err.message || 'Network uncertainty while purchasing gift card.'
    };
  }
}

// ==========================================
// ZUELPAY FLIGHT BOOKING APIs
// ==========================================

async function getFlightCityList() {
  const resp = await callZuelpay('/travel/flight/cityList', { method: 'GET', timeoutMs: 15000 });
  const block = detectProviderBlockReason(resp.data);
  if (block) return { ok: false, ...block, cities: [] };
  const cities = Array.isArray(resp.data) ? resp.data : (Array.isArray(resp.data?.cities) ? resp.data.cities : resp.data?.data || []);
  if (resp.ok && Array.isArray(cities)) {
    return { ok: true, cities };
  }
  return {
    ok: false,
    code: 'ZUELPAY_FLIGHT_CITIES_ERROR',
    message: resp.data?.msg || resp.data?.error || 'Unable to fetch flight cities.',
    cities: []
  };
}

async function searchFlights({ origin, destination, beginDate, returnDate, tripType = 0, cabin = 0, adults = 1, childs = 0, infants = 0, engineId = [7, 0, 1, 5, 10, 6, 11], flightSearchDetails }) {
  const details = Array.isArray(flightSearchDetails) && flightSearchDetails.length > 0
    ? flightSearchDetails
    : [
        { Origin: String(origin || '').trim().toUpperCase(), Destination: String(destination || '').trim().toUpperCase(), BeginDate: String(beginDate || '').trim() },
        ...(Number(tripType) === 1 && returnDate ? [{ Origin: String(destination || '').trim().toUpperCase(), Destination: String(origin || '').trim().toUpperCase(), BeginDate: String(returnDate).trim() }] : [])
      ];
  const resp = await callZuelpay('/travel/flight/flightList', {
    method: 'POST',
    body: {
      FlightSearchDetails: details,
      EngineID: engineId,
      TripType: Number(tripType) || 0,
      Cabin: Number(cabin) || 0,
      Adults: String(adults || 1),
      Childs: String(childs || 0),
      Infants: String(infants || 0)
    },
    timeoutMs: 30000
  });
  const block = detectProviderBlockReason(resp.data);
  if (block) return { ok: false, ...block, journeys: [] };
  if (resp.ok && (Array.isArray(resp.data?.Journeys) || resp.data?.Errors === null)) {
    return { ok: true, data: resp.data, journeys: resp.data?.Journeys || [] };
  }
  return {
    ok: false,
    code: 'ZUELPAY_FLIGHT_SEARCH_ERROR',
    message: resp.data?.msg || resp.data?.error || resp.data?.Errors || 'Unable to search flights.',
    journeys: []
  };
}

async function repriceFlight({ flightAvailabilityRQ, segment }) {
  const resp = await callZuelpay('/travel/flight/flightRePrice', {
    method: 'POST',
    body: {
      FlightAvailabilityRQ: flightAvailabilityRQ,
      Segment: segment
    },
    timeoutMs: 25000
  });
  const block = detectProviderBlockReason(resp.data);
  if (block) return { ok: false, ...block };
  if (resp.ok && !resp.data?.Errors) {
    return { ok: true, data: resp.data };
  }
  return {
    ok: false,
    code: 'ZUELPAY_FLIGHT_REPRICE_ERROR',
    message: resp.data?.msg || resp.data?.error || resp.data?.Errors || 'Unable to re-price selected flight.'
  };
}

async function bookFlight(bookingPayload) {
  try {
    const resp = await callZuelpay('/travel/flight/flightBook', {
      method: 'POST',
      body: bookingPayload,
      timeoutMs: 35000
    });
    const d = resp.data || {};
    const block = detectProviderBlockReason(d);
    if (block) return { outcome: 'FAILED', ...block, raw: d };
    const cbStatus = String(d.callback_status || '').toUpperCase();
    const rawStatus = String(d.status || '').toLowerCase();
    if (cbStatus === 'SUCCESS' || rawStatus === 'success') {
      return {
        outcome: 'SUCCESS',
        tlid: d.tlid || null,
        pnr: d.onewayPNR || d.PNR || d.BookingDetail?.PNR || null,
        message: d.message || d.msg || 'Flight booking successful.',
        bookingDetail: d.BookingDetail || d,
        raw: d
      };
    }
    if (cbStatus === 'FAILED' || rawStatus === 'failed' || d.result === 1 || resp.httpStatus >= 400) {
      return { outcome: 'FAILED', code: 'ZUELPAY_FLIGHT_BOOK_FAILED', tlid: d.tlid || null, message: d.error || d.msg || d.message || 'Flight booking rejected.', raw: d };
    }
    return { outcome: 'PENDING', tlid: d.tlid || null, message: d.message || 'Flight booking pending confirmation.', raw: d };
  } catch (err) {
    return { outcome: 'PENDING', isTimeout: Boolean(err.isTimeout), tlid: null, message: err.message || 'Network uncertainty while booking flight.' };
  }
}

// ==========================================
// ZUELPAY BUS BOOKING APIs
// ==========================================

async function getBusCityList() {
  const resp = await callZuelpay('/travel/bus/cityList', { method: 'GET', timeoutMs: 15000 });
  const block = detectProviderBlockReason(resp.data);
  if (block) return { ok: false, ...block, cities: [] };
  const cities = Array.isArray(resp.data) ? resp.data : (Array.isArray(resp.data?.cities) ? resp.data.cities : resp.data?.apiAvailableCities || resp.data?.data || []);
  if (resp.ok && Array.isArray(cities)) {
    return { ok: true, cities };
  }
  return {
    ok: false,
    code: 'ZUELPAY_BUS_CITIES_ERROR',
    message: resp.data?.msg || resp.data?.error || 'Unable to fetch bus cities.',
    cities: []
  };
}

async function searchBuses({ sourceCity, destinationCity, doj }) {
  const resp = await callZuelpay('/travel/bus/searchBus', {
    method: 'GET',
    body: {
      sourceCity: String(sourceCity || '').trim(),
      destinationCity: String(destinationCity || '').trim(),
      doj: String(doj || '').trim()
    },
    timeoutMs: 25000
  });
  const block = detectProviderBlockReason(resp.data);
  if (block) return { ok: false, ...block, buses: [] };
  const buses = resp.data?.apiAvailableBuses || [];
  if (resp.ok && (resp.data?.apiStatus?.success || Array.isArray(buses))) {
    return { ok: true, buses, raw: resp.data };
  }
  return {
    ok: false,
    code: 'ZUELPAY_BUS_SEARCH_ERROR',
    message: resp.data?.apiStatus?.message || resp.data?.msg || resp.data?.error || 'Unable to search buses.',
    buses: []
  };
}

async function getBusSeatLayout({ sourceCity, destinationCity, doj, inventoryType, routeScheduleId }) {
  const resp = await callZuelpay('/travel/bus/seatLayout', {
    method: 'POST',
    body: {
      sourceCity: String(sourceCity || '').trim(),
      destinationCity: String(destinationCity || '').trim(),
      doj: String(doj || '').trim(),
      inventoryType: String(inventoryType ?? '0'),
      routeScheduleId: String(routeScheduleId || '').trim()
    },
    timeoutMs: 20000
  });
  const block = detectProviderBlockReason(resp.data);
  if (block) return { ok: false, ...block };
  if (resp.ok && (resp.data?.apiStatus?.success || Array.isArray(resp.data?.seats))) {
    return { ok: true, data: resp.data };
  }
  return {
    ok: false,
    code: 'ZUELPAY_BUS_SEAT_ERROR',
    message: resp.data?.apiStatus?.message || resp.data?.msg || resp.data?.error || 'Unable to load bus seat layout.'
  };
}

async function blockBusSeat(payload) {
  const resp = await callZuelpay('/travel/bus/blockSeat', {
    method: 'POST',
    body: payload,
    timeoutMs: 25000
  });
  const block = detectProviderBlockReason(resp.data);
  if (block) return { ok: false, ...block };
  if (resp.ok && resp.data?.blockTicketKey) {
    return { ok: true, blockTicketKey: resp.data.blockTicketKey, data: resp.data };
  }
  return {
    ok: false,
    code: 'ZUELPAY_BUS_BLOCK_ERROR',
    message: resp.data?.apiStatus?.message || resp.data?.msg || resp.data?.error || 'Unable to block bus seats.'
  };
}

async function bookBusSeat({ blockTicketKey, bookingPayload }) {
  try {
    const resp = await callZuelpay(`/travel/bus/bookSeat?blockTicketKey=${encodeURIComponent(String(blockTicketKey || '').trim())}`, {
      method: 'GET',
      body: bookingPayload || undefined,
      timeoutMs: 30000
    });
    const d = resp.data || {};
    const block = detectProviderBlockReason(d);
    if (block) return { outcome: 'FAILED', ...block, raw: d };
    const cbStatus = String(d.callback_status || '').toUpperCase();
    const rawStatus = String(d.status || '').toLowerCase();
    if (cbStatus === 'SUCCESS' || rawStatus === 'success') {
      return {
        outcome: 'SUCCESS',
        tlid: d.tlid || null,
        busPnr: d.buspnr || d.BookingDetail?.opPNR || null,
        etsTicketNo: d.BookingDetail?.etstnumber || null,
        message: d.message || d.msg || 'Bus ticket booked successfully.',
        bookingDetail: d.BookingDetail || d,
        raw: d
      };
    }
    if (cbStatus === 'FAILED' || rawStatus === 'failed' || d.result === 1 || resp.httpStatus >= 400) {
      return { outcome: 'FAILED', code: 'ZUELPAY_BUS_BOOK_FAILED', tlid: d.tlid || null, message: d.error || d.msg || d.message || 'Bus booking failed.', raw: d };
    }
    return { outcome: 'PENDING', tlid: d.tlid || null, message: d.message || 'Bus booking awaiting confirmation.', raw: d };
  } catch (err) {
    return { outcome: 'PENDING', isTimeout: Boolean(err.isTimeout), tlid: null, message: err.message || 'Network uncertainty while booking bus ticket.' };
  }
}

async function cancelBusTicket({ etsTicketNo, seatNbrsToCancel }) {
  const resp = await callZuelpay('/travel/bus/cancelTicket', {
    method: 'POST',
    body: {
      etsTicketNo: String(etsTicketNo || '').trim(),
      seatNbrsToCancel: Array.isArray(seatNbrsToCancel) ? seatNbrsToCancel : [String(seatNbrsToCancel || '').trim()]
    },
    timeoutMs: 25000
  });
  const block = detectProviderBlockReason(resp.data);
  if (block) return { ok: false, ...block };
  if (resp.ok && (resp.data?.apiStatus?.success || resp.data?.totalRefundAmount !== undefined)) {
    return { ok: true, data: resp.data };
  }
  return {
    ok: false,
    code: 'ZUELPAY_BUS_CANCEL_ERROR',
    message: resp.data?.apiStatus?.message || resp.data?.msg || resp.data?.error || 'Unable to cancel bus ticket.'
  };
}

// ==========================================
// ZUELPAY CREDIT CARD BILL APIs
// ==========================================

async function getCreditCardBillers() {
  const resp = await callZuelpay('/utility/credit/lists', { method: 'GET', timeoutMs: 15000 });
  const block = detectProviderBlockReason(resp.data);
  if (block) return { ok: false, ...block, billers: [] };
  if (resp.ok && (resp.data?.result === 0 || Array.isArray(resp.data?.billers))) {
    return { ok: true, billers: resp.data?.billers || [] };
  }
  return {
    ok: false,
    code: 'ZUELPAY_CC_BILLERS_ERROR',
    message: resp.data?.msg || resp.data?.error || 'Unable to fetch credit card billers.',
    billers: []
  };
}

async function fetchCreditCardBill({ code, agentId, cardNumber, registeredMobile, customerName, customerPan, customerAadhaar, customerMobile, customerEmail }) {
  const resp = await callZuelpay('/utility/credit/fetchBill', {
    method: 'POST',
    body: {
      code: String(code || '').trim(),
      agent_id: String(agentId || '').trim(),
      card_number: String(cardNumber || '').replace(/\D/g, '').slice(-4),
      registered_mobile: String(registeredMobile || '').replace(/\D/g, '').slice(-10),
      customer_name: String(customerName || '').trim(),
      customer_pan: String(customerPan || '').trim().toUpperCase(),
      customer_aadhaar: String(customerAadhaar || '').replace(/\D/g, ''),
      customer_mobile: String(customerMobile || '').replace(/\D/g, '').slice(-10),
      customer_email: String(customerEmail || '').trim()
    },
    timeoutMs: 25000
  });
  const block = detectProviderBlockReason(resp.data);
  if (block) return { ok: false, ...block };
  const d = resp.data || {};
  if (resp.ok && (d.result === 0 || String(d.status).toLowerCase() === 'success')) {
    return {
      ok: true,
      refid: d.REFID || null,
      biller: d.biller || code,
      customerName: d.name || customerName,
      billAmount: Number(d.billAmount || 0),
      fetchData: Array.isArray(d.fetchdata) ? d.fetchdata : [],
      raw: d
    };
  }
  return {
    ok: false,
    code: 'ZUELPAY_CC_FETCH_FAILED',
    message: d.msg || d.error || d.message || 'Unable to fetch credit card bill.'
  };
}

async function payCreditCardBill({ code, agentId, cardNumber, registeredMobile, customerName, customerPan, customerAadhaar, customerMobile, customerEmail, refid, amount }) {
  try {
    const resp = await callZuelpay('/utility/credit/payment', {
      method: 'POST',
      body: {
        code: String(code || '').trim(),
        agent_id: String(agentId || '').trim(),
        card_number: String(cardNumber || '').replace(/\D/g, '').slice(-4),
        registered_mobile: String(registeredMobile || '').replace(/\D/g, '').slice(-10),
        customer_name: String(customerName || '').trim(),
        customer_pan: String(customerPan || '').trim().toUpperCase(),
        customer_aadhaar: String(customerAadhaar || '').replace(/\D/g, ''),
        customer_mobile: String(customerMobile || '').replace(/\D/g, '').slice(-10),
        customer_email: String(customerEmail || '').trim(),
        REFID: String(refid || '').trim(),
        amount: Number(amount)
      },
      timeoutMs: DEFAULT_TIMEOUT_MS
    });
    return classifyZuelpayTransactionOutcome(resp, 'Credit Card bill paid successfully.', 'Credit Card bill payment failed.');
  } catch (err) {
    return { outcome: 'PENDING', isTimeout: Boolean(err.isTimeout), tlid: null, utr: null, message: err.message || 'Network uncertainty while paying credit card bill.' };
  }
}

// ==========================================
// ZUELPAY CREDIT CARD TO BANK APIs
// ==========================================

async function createCreditCardLink({ customerName, customerMobile, customerEmail, customerPan, customerAadhaar, amount, pgType = 'OPENMONEY' }) {
  const resp = await callZuelpay('/finance/credit/createLink', {
    method: 'POST',
    body: {
      customer_name: String(customerName || '').trim(),
      customer_mobile: String(customerMobile || '').replace(/\D/g, '').slice(-10),
      customer_email: String(customerEmail || '').trim(),
      customer_pan: String(customerPan || '').trim().toUpperCase(),
      customer_aadhaar: String(customerAadhaar || '').replace(/\D/g, ''),
      amount: String(amount),
      pg_type: String(pgType || 'OPENMONEY').trim().toUpperCase() === 'CASHFREE' ? 'CASHFREE' : 'OPENMONEY'
    },
    timeoutMs: 20000
  });
  const block = detectProviderBlockReason(resp.data);
  if (block) return { ok: false, ...block };
  const d = resp.data || {};
  if (resp.ok && (d.result === 0 || d.link_url)) {
    return {
      ok: true,
      linkId: d.cf_link_id || null,
      linkUrl: d.link_url || null,
      tlid: d.tlid || null,
      raw: d
    };
  }
  return {
    ok: false,
    code: 'ZUELPAY_CC_LINK_ERROR',
    message: d.msg || d.error || d.message || 'Unable to create credit card payment link.'
  };
}

async function executeCreditToBankPayout({ account, accountName, agentId, amount, ifsc, email, mobile, remark = 'Credit Card to Bank', paymentType = 'IMPS' }) {
  try {
    const resp = await callZuelpay('/finance/credit/payment', {
      method: 'POST',
      body: {
        account: String(account || '').trim(),
        account_name: String(accountName || '').trim(),
        agent_id: String(agentId || '').trim(),
        amount: String(amount),
        ifsc: String(ifsc || '').trim().toUpperCase(),
        email: String(email || '').trim(),
        mobile: String(mobile || '').replace(/\D/g, '').slice(-10),
        remark: String(remark || 'Credit Card to Bank').slice(0, 60),
        payment_type: String(paymentType || 'IMPS').trim().toUpperCase() === 'NEFT' ? 'NEFT' : 'IMPS'
      },
      timeoutMs: DEFAULT_TIMEOUT_MS
    });
    return classifyZuelpayTransactionOutcome(resp, 'Credit Card to Bank payout processed.', 'Credit Card to Bank payout failed.');
  } catch (err) {
    return { outcome: 'PENDING', isTimeout: Boolean(err.isTimeout), tlid: null, utr: null, message: err.message || 'Network uncertainty during payout.' };
  }
}

async function getCreditToBankBalance({ agentId, tlid } = {}) {
  const qs = new URLSearchParams();
  if (agentId) qs.set('agent_id', String(agentId).trim());
  if (tlid) qs.set('tlid', String(tlid).trim());
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  const resp = await callZuelpay(`/finance/credit/balance${suffix}`, { method: 'GET', timeoutMs: 12000 });
  const block = detectProviderBlockReason(resp.data);
  if (block) return { ok: false, ...block };
  if (resp.ok && resp.data?.result === 0) {
    return { ok: true, balance: Number(resp.data.balance ?? 0) };
  }
  return {
    ok: false,
    code: 'ZUELPAY_CC_BALANCE_ERROR',
    message: resp.data?.msg || resp.data?.error || 'Unable to fetch Credit-to-Bank balance.'
  };
}

async function getCreditToBankStatus({ agentId, tlid } = {}) {
  const qs = new URLSearchParams();
  if (agentId) qs.set('agent_id', String(agentId).trim());
  if (tlid) qs.set('tlid', String(tlid).trim());
  const resp = await callZuelpay(`/finance/credit/status?${qs.toString()}`, { method: 'GET', timeoutMs: 15000 });
  const block = detectProviderBlockReason(resp.data);
  if (block) return { ok: false, ...block };
  const d = resp.data || {};
  const st = String(d.status || d.callback_status || '').trim().toUpperCase();
  return {
    ok: resp.ok && (d.result === 0 || Boolean(st)),
    status: st === 'SUCCESS' ? 'SUCCESS' : st === 'FAILED' ? 'FAILED' : 'PENDING',
    tlid: d.tlid || tlid || null,
    agentId: d.agent_id || agentId || null,
    utr: d.utr || null,
    amount: d.amount !== undefined ? Number(d.amount) : null,
    chargedAmount: d.charged_amount !== undefined ? Number(d.charged_amount) : null,
    bank: d.bank || null,
    account: d.account || null,
    ifsc: d.ifsc || null,
    message: d.msg || d.error || d.message || `Status: ${st || 'PENDING'}`,
    raw: d
  };
}

// ==========================================
// ZUELPAY VIRTUAL ACCOUNT & UPI COLLECTION APIs
// ==========================================

async function createVirtualUpiDeeplink({ name, mobile, email }) {
  const resp = await callZuelpay('/finance/virtual/crate_upi_qr', {
    method: 'POST',
    body: {
      name: String(name || '').trim(),
      mobile: String(mobile || '').replace(/\D/g, '').slice(-10),
      email: String(email || '').trim()
    },
    timeoutMs: 15000
  });
  const block = detectProviderBlockReason(resp.data);
  if (block) return { ok: false, ...block };
  const d = resp.data || {};
  if (resp.ok && (d.result === 0 || d.deeplink)) {
    return {
      ok: true,
      status: d.status || 'SUCCESS',
      deeplink: d.deeplink || null,
      raw: d
    };
  }
  return {
    ok: false,
    code: 'ZUELPAY_VIRTUAL_UPI_ERROR',
    message: d.msg || d.error || d.message || 'Unable to generate virtual UPI deeplink.'
  };
}

async function getVirtualAccount({ name, mobile, email }) {
  const resp = await callZuelpay('/finance/virtual/get_virtual_account', {
    method: 'POST',
    body: {
      name: String(name || '').trim(),
      mobile: String(mobile || '').replace(/\D/g, '').slice(-10),
      email: String(email || '').trim()
    },
    timeoutMs: 15000
  });
  const block = detectProviderBlockReason(resp.data);
  if (block) return { ok: false, ...block };
  const d = resp.data || {};
  if (resp.ok && (d.result === 0 || d.account)) {
    return {
      ok: true,
      account: d.account || null,
      ifsc: d.ifsc || null,
      bankName: d.bank_name || null,
      customerName: d.customer_name || name,
      customerMobile: d.customer_mobile || mobile,
      collectionName: d.name || 'E-COLLECTION',
      raw: d
    };
  }
  return {
    ok: false,
    code: 'ZUELPAY_VIRTUAL_ACCOUNT_ERROR',
    message: d.msg || d.error || d.message || 'Unable to fetch dedicated virtual bank account.'
  };
}

async function verifyVirtualUtr({ type = 'UPI', utr }) {
  const cleanType = String(type || 'UPI').trim().toUpperCase() === 'ACCOUNT' ? 'ACCOUNT' : 'UPI';
  const resp = await callZuelpay('/finance/virtual/update_utr', {
    method: 'POST',
    body: {
      type: cleanType,
      utr: String(utr || '').trim()
    },
    timeoutMs: 15000
  });
  const block = detectProviderBlockReason(resp.data);
  if (block) return { ok: false, ...block };
  const d = resp.data || {};
  if (resp.ok && (d.result === 0 || String(d.status).toUpperCase() === 'SUCCESS')) {
    return {
      ok: true,
      amount: Number(d.amount || 0),
      utr: d.utr || utr,
      txnId: d.txn_id || null,
      txnDate: d.txn_date || null,
      receivedFrom: d.received_from || null,
      raw: d
    };
  }
  return {
    ok: false,
    code: 'ZUELPAY_UTR_VERIFY_ERROR',
    message: d.msg || d.error || d.message || 'Unable to verify UTR deposit.'
  };
}

// ==========================================
// ZUELPAY UPI COLLECTION & UPI INTENT LINK APIs
// ==========================================

async function createVirtualUpiOrder({ name, mobile, email, merchantOrderId, amount }) {
  const resp = await callZuelpay('/finance/virtual/upiorder', {
    method: 'POST',
    body: {
      name: String(name || '').trim(),
      mobile: String(mobile || '').replace(/\D/g, '').slice(-10),
      email: String(email || '').trim(),
      merchant_order_id: String(merchantOrderId || '').trim(),
      amount: String(amount)
    },
    timeoutMs: 20000
  });
  const block = detectProviderBlockReason(resp.data);
  if (block) return { ok: false, ...block };
  const d = resp.data || {};
  if (resp.ok && (d.result === 0 || d.deeplink || String(d.status).toUpperCase() === 'SUCCESS')) {
    return {
      ok: true,
      status: d.status || 'SUCCESS',
      orderId: d.order_id || null,
      tlid: d.tlid || null,
      deeplink: d.deeplink || null,
      paytm: d.paytm || null,
      merchantOrderId: d.merchant_order_id || merchantOrderId,
      raw: d
    };
  }
  return {
    ok: false,
    code: 'ZUELPAY_UPI_ORDER_ERROR',
    message: d.msg || d.error || d.message || 'Unable to create UPI collection order.'
  };
}

async function createVirtualUpiIntentLink({ name, mobile, email, merchantOrderId, amount }) {
  const resp = await callZuelpay('/finance/virtual/upilink', {
    method: 'POST',
    body: {
      name: String(name || '').trim(),
      mobile: String(mobile || '').replace(/\D/g, '').slice(-10),
      email: String(email || '').trim(),
      merchant_order_id: String(merchantOrderId || '').trim(),
      amount: String(amount)
    },
    timeoutMs: 20000
  });
  const block = detectProviderBlockReason(resp.data);
  if (block) return { ok: false, ...block };
  const d = resp.data || {};
  if (resp.ok && (d.result === 0 || d.payment_link || String(d.status).toUpperCase() === 'SUCCESS')) {
    return {
      ok: true,
      status: d.status || 'SUCCESS',
      tlid: d.tlid || null,
      paymentLink: d.payment_link || null,
      merchantOrderId: d.merchant_order_id || merchantOrderId,
      raw: d
    };
  }
  return {
    ok: false,
    code: 'ZUELPAY_UPI_LINK_ERROR',
    message: d.msg || d.error || d.message || 'Unable to create UPI payment link.'
  };
}

async function getVirtualCollectionStatus({ tlid, orderId, merchantOrderId } = {}) {
  const qs = new URLSearchParams();
  if (tlid) qs.set('tlid', String(tlid).trim());
  if (orderId) qs.set('order_id', String(orderId).trim());
  if (merchantOrderId) qs.set('merchant_order_id', String(merchantOrderId).trim());
  const resp = await callZuelpay(`/finance/virtual/status?${qs.toString()}`, { method: 'GET', timeoutMs: 15000 });
  const block = detectProviderBlockReason(resp.data);
  if (block) return { ok: false, ...block };
  const d = resp.data || {};
  const st = String(d.status || '').trim().toUpperCase();
  if (resp.ok && (d.result === 0 || st)) {
    return {
      ok: true,
      status: st === 'SUCCESS' ? 'SUCCESS' : st === 'FAILED' ? 'FAILED' : 'PENDING',
      amount: d.amount !== undefined ? Number(d.amount) : 0,
      chargedAmount: d.charged_amount !== undefined ? Number(d.charged_amount) : null,
      tlid: d.tlid || tlid || null,
      merchantOrderId: d.merchant_order_id || merchantOrderId || null,
      agentId: d.agent_id || null,
      utr: d.utr || null,
      bank: d.bank || null,
      account: d.account || null,
      ifsc: d.ifsc || null,
      createdAt: d.created_at || null,
      raw: d
    };
  }
  return {
    ok: false,
    code: 'ZUELPAY_VIRTUAL_STATUS_ERROR',
    message: d.msg || d.error || d.message || 'Unable to fetch collection order status.'
  };
}

// ==========================================
// ZUELPAY TRAFFIC E-CHALLAN & RC APIs
// ==========================================

async function fetchRcDetails({ idNumber }) {
  const rc = String(idNumber || '').trim().toUpperCase().replace(/\s+/g, '');
  const resp = await callZuelpay('/verification/rc_full', {
    method: 'POST',
    body: { id_number: rc },
    timeoutMs: 25000
  });
  const block = detectProviderBlockReason(resp.data);
  if (block) return { ok: false, ...block };
  const data = resp.data?.data || resp.data;
  if (resp.ok && data && (data.rc_number || data.client_id || data.vehicle_chasi_number)) {
    return { ok: true, data };
  }
  return {
    ok: false,
    code: 'ZUELPAY_RC_ERROR',
    message: resp.data?.msg || resp.data?.error || resp.data?.message || 'Unable to fetch vehicle RC details.'
  };
}

async function fetchTrafficChallans({ rcNumber, chassisNumber, engineNumber }) {
  const resp = await callZuelpay('/verification/echallan', {
    method: 'POST',
    body: {
      rc_number: String(rcNumber || '').trim().toUpperCase().replace(/\s+/g, ''),
      chassis_number: String(chassisNumber || '').trim().toUpperCase(),
      engine_number: String(engineNumber || '').trim().toUpperCase()
    },
    timeoutMs: 25000
  });
  const block = detectProviderBlockReason(resp.data);
  if (block) return { ok: false, ...block, challans: [] };
  const root = resp.data?.data || resp.data;
  const challans = root?.challan_details?.challans || root?.challans;
  if (resp.ok && (Array.isArray(challans) || root?.client_id)) {
    return {
      ok: true,
      clientId: root?.client_id || null,
      challans: Array.isArray(challans) ? challans : [],
      raw: root
    };
  }
  return {
    ok: false,
    code: 'ZUELPAY_CHALLAN_FETCH_ERROR',
    message: resp.data?.msg || resp.data?.error || resp.data?.message || 'Unable to fetch Traffic E-Challan details.',
    challans: []
  };
}

async function payTrafficChallan({ code = 'FHDF', agentId, paramPrimary, optional1, amount, remark = 'Traffic E Challan Fine', challanNumber }) {
  try {
    const resp = await callZuelpay('/utility/bill/payment', {
      method: 'POST',
      body: {
        code: String(code || 'FHDF').trim(),
        agent_id: String(agentId || '').trim(),
        param_primary: String(paramPrimary || '').trim().toUpperCase(),
        optional1: String(optional1 || '').replace(/\D/g, '').slice(-10),
        amount: Number(amount),
        remark: String(remark || 'Traffic E Challan Fine').slice(0, 80),
        challan_number: String(challanNumber || '').trim()
      },
      timeoutMs: DEFAULT_TIMEOUT_MS
    });
    return classifyZuelpayTransactionOutcome(resp, 'Traffic E-Challan paid successfully.', 'Traffic E-Challan payment failed.');
  } catch (err) {
    return {
      outcome: 'PENDING',
      isTimeout: Boolean(err.isTimeout),
      tlid: null,
      utr: null,
      message: err.message || 'Network uncertainty while paying Traffic E-Challan.'
    };
  }
}

// ==========================================
// ZUELPAY DIGITAL GOLD APIs
// ==========================================

async function getDigiGoldLiveRate() {
  const resp = await callZuelpay('/finance/digigold/live_rate', { method: 'GET', timeoutMs: 15000 });
  const block = detectProviderBlockReason(resp.data);
  if (block) return { ok: false, ...block };
  const d = resp.data || {};
  if (resp.ok && (d.result === 0 || d.gBuy !== undefined)) {
    return {
      ok: true,
      gBuy: Number(d.gBuy || 0),
      gSell: Number(d.gSell || 0),
      tax: Number(d.tax ?? 3),
      blockId: d.blockId || null,
      raw: d
    };
  }
  return {
    ok: false,
    code: 'ZUELPAY_DIGIGOLD_RATE_ERROR',
    message: d.msg || d.error || d.message || 'Unable to fetch live Digital Gold rate.'
  };
}

async function getDigiGoldCustomer({ customerId }) {
  const qs = new URLSearchParams({ customer_id: String(customerId || '').trim() });
  const resp = await callZuelpay(`/finance/digigold/get_cus?${qs.toString()}`, { method: 'GET', timeoutMs: 15000 });
  const block = detectProviderBlockReason(resp.data);
  if (block) return { ok: false, ...block };
  const d = resp.data || {};
  if (resp.ok && (d.result === 0 || d.customer_name)) {
    return {
      ok: true,
      customerName: d.customer_name || null,
      customerMobile: d.customer_mobile || null,
      goldBalance: Number(d.gold_balance ?? 0),
      silverBalance: Number(d.silver_balance ?? 0),
      bankAccount: d.bank_account || null,
      bankIfsc: d.bank_ifsc || null,
      bankName: d.bank_name || null,
      raw: d
    };
  }
  return {
    ok: false,
    code: 'ZUELPAY_DIGIGOLD_CUSTOMER_ERROR',
    message: d.msg || d.error || d.message || 'Unable to load Digital Gold customer profile.'
  };
}

async function addDigiGoldCustomer({ customerName, customerPan, customerAadhaar, customerMobile, customerEmail, customerAddress = 'India' }) {
  const resp = await callZuelpay('/finance/digigold/add_cus', {
    method: 'POST',
    body: {
      customer_name: String(customerName || '').trim(),
      customer_pan: String(customerPan || '').trim().toUpperCase(),
      customer_aadhaar: String(customerAadhaar || '').replace(/\D/g, ''),
      customer_mobile: String(customerMobile || '').replace(/\D/g, '').slice(-10),
      customer_email: String(customerEmail || '').trim(),
      customer_address: String(customerAddress || 'India').trim()
    },
    timeoutMs: 20000
  });
  const block = detectProviderBlockReason(resp.data);
  if (block) return { ok: false, ...block };
  const d = resp.data || {};
  if (resp.ok && (d.result === 0 || d.customer_id)) {
    return {
      ok: true,
      customerId: d.customer_id,
      message: d.message || 'Digital Gold account registered.',
      raw: d
    };
  }
  return {
    ok: false,
    code: 'ZUELPAY_DIGIGOLD_ADD_CUS_ERROR',
    message: d.msg || d.error || d.message || 'Unable to register Digital Gold KYC account.'
  };
}

async function calculateDigiGoldRate({ goldRate, type = 'buy', amount }) {
  const resp = await callZuelpay('/finance/digigold/calculate', {
    method: 'POST',
    body: {
      gold_rate: String(goldRate),
      type: String(type || 'buy').toLowerCase() === 'sell' ? 'sell' : 'buy',
      amount: String(amount)
    },
    timeoutMs: 15000
  });
  const block = detectProviderBlockReason(resp.data);
  if (block) return { ok: false, ...block };
  const d = resp.data || {};
  if (resp.ok && (d.result === 0 || d.rates)) {
    return {
      ok: true,
      rates: d.rates || {},
      total: Number(d.total ?? amount),
      raw: d
    };
  }
  return {
    ok: false,
    code: 'ZUELPAY_DIGIGOLD_CALC_ERROR',
    message: d.msg || d.error || d.message || 'Unable to calculate Digital Gold rate.'
  };
}

async function buyDigiGold({ customerId, blockId, merchantOrderId, amount }) {
  try {
    const resp = await callZuelpay('/finance/digigold/buy_gold', {
      method: 'POST',
      body: {
        customer_id: String(customerId || '').trim(),
        blockId: String(blockId || '').trim(),
        merchant_order_id: String(merchantOrderId || '').trim(),
        amount: String(amount)
      },
      timeoutMs: DEFAULT_TIMEOUT_MS
    });
    const d = resp.data || {};
    const block = detectProviderBlockReason(d);
    if (block) return { outcome: 'FAILED', ...block, raw: d };
    const st = String(d.status || '').toUpperCase();
    if (st === 'SUCCESS' || (resp.ok && d.result === 0 && d.tlid && st !== 'PENDING' && st !== 'FAILED')) {
      return {
        outcome: 'SUCCESS',
        tlid: d.tlid || null,
        utr: null,
        quantity: d.quantity || d.rates?.final_weight_gram || '0',
        rates: d.rates || null,
        merchantOrderId: d.merchant_order_id || merchantOrderId,
        message: d.message || d.msg || '24K Digital Gold purchased successfully.',
        raw: d
      };
    }
    if (st === 'FAILED' || d.result === 1 || resp.httpStatus >= 400) {
      return {
        outcome: 'FAILED',
        code: 'ZUELPAY_DIGIGOLD_BUY_FAILED',
        tlid: d.tlid || null,
        message: d.error || d.msg || d.message || 'Digital Gold purchase failed.',
        raw: d
      };
    }
    return { outcome: 'PENDING', tlid: d.tlid || null, message: d.message || 'Digital Gold order pending.', raw: d };
  } catch (err) {
    return { outcome: 'PENDING', isTimeout: Boolean(err.isTimeout), tlid: null, message: err.message || 'Network uncertainty while buying Digital Gold.' };
  }
}

async function addDigiGoldBank({ customerId, bankAccount, bankIfsc }) {
  const resp = await callZuelpay('/finance/digigold/add_bank', {
    method: 'POST',
    body: {
      customer_id: String(customerId || '').trim(),
      bank_account: String(bankAccount || '').trim(),
      bank_ifsc: String(bankIfsc || '').trim().toUpperCase()
    },
    timeoutMs: 20000
  });
  const block = detectProviderBlockReason(resp.data);
  if (block) return { ok: false, ...block };
  const d = resp.data || {};
  if (resp.ok && (d.result === 0 || d.bank_id)) {
    return {
      ok: true,
      bankId: d.bank_id,
      bankAccount: d.bank_account || bankAccount,
      bankIfsc: d.bank_ifsc || bankIfsc,
      bankName: d.bank_name || null,
      message: d.message || 'Bank account linked to Digital Gold.',
      raw: d
    };
  }
  return {
    ok: false,
    code: 'ZUELPAY_DIGIGOLD_BANK_ERROR',
    message: d.msg || d.error || d.message || 'Unable to link bank account for Digital Gold.'
  };
}

async function sellDigiGold({ customerId, blockId, merchantOrderId, quantity, bankId }) {
  try {
    const resp = await callZuelpay('/finance/digigold/sell_gold', {
      method: 'POST',
      body: {
        customer_id: String(customerId || '').trim(),
        blockId: String(blockId || '').trim(),
        merchant_order_id: String(merchantOrderId || '').trim(),
        quantity: String(quantity),
        bank_id: String(bankId || '').trim()
      },
      timeoutMs: DEFAULT_TIMEOUT_MS
    });
    const d = resp.data || {};
    const block = detectProviderBlockReason(d);
    if (block) return { outcome: 'FAILED', ...block, raw: d };
    const st = String(d.status || '').toUpperCase();
    if (st === 'SUCCESS' || (resp.ok && d.result === 0 && d.tlid && st !== 'PENDING' && st !== 'FAILED')) {
      return {
        outcome: 'SUCCESS',
        tlid: d.tlid || null,
        bankUtr: d.bank_utr || d.utr || null,
        quantity: String(d.quantity || quantity),
        amount: Number(d.amount || 0),
        merchantOrderId: d.merchant_order_id || merchantOrderId,
        message: d.message || d.msg || '24K Digital Gold sold & payout initiated to bank.',
        raw: d
      };
    }
    if (st === 'FAILED' || d.result === 1 || resp.httpStatus >= 400) {
      return {
        outcome: 'FAILED',
        code: 'ZUELPAY_DIGIGOLD_SELL_FAILED',
        tlid: d.tlid || null,
        message: d.error || d.msg || d.message || 'Digital Gold sell request failed.',
        raw: d
      };
    }
    return { outcome: 'PENDING', tlid: d.tlid || null, message: d.message || 'Digital Gold sell order pending.', raw: d };
  } catch (err) {
    return { outcome: 'PENDING', isTimeout: Boolean(err.isTimeout), tlid: null, message: err.message || 'Network uncertainty while selling Digital Gold.' };
  }
}

// ==========================================
// ZUELPAY ACCOUNT FUND REQUEST & VERIFICATION APIs
// ==========================================

async function submitFundRequest({ amount, bank, utr, category = 'TRANSFER', action = '' }) {
  const resp = await callZuelpay('/account/fund_request', {
    method: 'POST',
    body: {
      lamount: Number(amount),
      bank: String(bank || '').trim(),
      utr: String(utr || '').trim(),
      category: String(category || 'TRANSFER').trim().toUpperCase(),
      ...(action ? { action: String(action).trim().toUpperCase() } : {})
    },
    timeoutMs: 20000
  });
  const block = detectProviderBlockReason(resp.data);
  if (block) return { ok: false, ...block };
  const d = resp.data || {};
  if (resp.ok && (d.result === 0 || String(d.msg || '').toLowerCase().includes('requested'))) {
    return { ok: true, message: d.msg || d.message || 'Fund Requested successfully.', raw: d };
  }
  return {
    ok: false,
    code: 'ZUELPAY_FUND_REQUEST_ERROR',
    message: d.msg || d.error || d.message || 'Unable to submit ZuelPay fund request.'
  };
}

async function callVerificationEndpoint(endpointPath, body, errCode, errMsg) {
  const resp = await callZuelpay(endpointPath, {
    method: 'POST',
    body,
    timeoutMs: 25000
  });
  const block = detectProviderBlockReason(resp.data);
  if (block) return { ok: false, ...block };
  const d = resp.data || {};
  if (resp.ok && (d.success === true || d.result === 0 || d.status_code === 200) && d.data) {
    return {
      ok: true,
      message: d.message || d.msg || 'Verified successfully.',
      data: d.data,
      raw: d
    };
  }
  return {
    ok: false,
    code: errCode,
    message: d.message || d.msg || d.error || errMsg
  };
}

function verifyPan({ pan }) {
  return callVerificationEndpoint('/verification/pan', { id_number: String(pan || '').trim().toUpperCase() }, 'ZUELPAY_PAN_VERIFY_ERROR', 'Unable to verify PAN number.');
}

function verifyVoter({ voterId }) {
  return callVerificationEndpoint('/verification/voter', { id_number: String(voterId || '').trim().toUpperCase() }, 'ZUELPAY_VOTER_VERIFY_ERROR', 'Unable to verify Voter ID.');
}

function generateAadhaarOtp({ aadhaarNumber }) {
  return callVerificationEndpoint('/verification/aadhaar_otp', { id_number: String(aadhaarNumber || '').replace(/\D/g, '') }, 'ZUELPAY_AADHAAR_OTP_ERROR', 'Unable to generate Aadhaar OTP.');
}

function verifyAadhaarOtp({ aadhaarNumber, clientId, otp }) {
  return callVerificationEndpoint('/verification/aadhaar_verify', {
    id_number: String(aadhaarNumber || '').replace(/\D/g, ''),
    client_id: String(clientId || '').trim(),
    otp: String(otp || '').trim()
  }, 'ZUELPAY_AADHAAR_VERIFY_ERROR', 'Unable to verify Aadhaar OTP.');
}

function verifyUpiId({ upiId }) {
  return callVerificationEndpoint('/verification/upi', { id_number: String(upiId || '').trim() }, 'ZUELPAY_UPI_VERIFY_ERROR', 'Unable to verify UPI ID.');
}

function verifyBankAccount({ accountNumber, ifsc }) {
  return callVerificationEndpoint('/verification/bank', {
    id_number: String(accountNumber || '').replace(/\D/g, ''),
    ifsc: String(ifsc || '').trim().toUpperCase()
  }, 'ZUELPAY_BANK_VERIFY_ERROR', 'Unable to verify Bank Account.');
}

function verifyDrivingLicense({ licenseNumber, dob }) {
  return callVerificationEndpoint('/verification/license', {
    id_number: String(licenseNumber || '').trim().toUpperCase(),
    dob: String(dob || '').trim()
  }, 'ZUELPAY_DL_VERIFY_ERROR', 'Unable to verify Driving License.');
}

function verifyPassport({ fileNumber, dob }) {
  return callVerificationEndpoint('/verification/passport', {
    id_number: String(fileNumber || '').trim().toUpperCase(),
    dob: String(dob || '').trim()
  }, 'ZUELPAY_PASSPORT_VERIFY_ERROR', 'Unable to verify Passport.');
}

function verifyGstin({ gstin, filingStatusGet = true }) {
  return callVerificationEndpoint('/verification/gstin', {
    id_number: String(gstin || '').trim().toUpperCase(),
    filing_status_get: Boolean(filingStatusGet)
  }, 'ZUELPAY_GSTIN_VERIFY_ERROR', 'Unable to verify GSTIN.');
}

function verifyFastag({ rcNumber }) {
  return callVerificationEndpoint('/verification/fastag', {
    rc_number: String(rcNumber || '').trim().toUpperCase().replace(/\s+/g, '')
  }, 'ZUELPAY_FASTAG_VERIFY_ERROR', 'Unable to verify FASTag status.');
}

module.exports = {
  ZUELPAY_CIRCLES,
  ZUELPAY_OPERATOR_MAP,
  mapOperatorNameToCode,
  isConfigured,
  getConfig,
  getWalletBalance,
  getOperators,
  lookupOperator,
  getMobilePlans,
  validateRecharge,
  executeRecharge,
  verifyWebhookChecksum,
  parseExperianReportData,
  fetchExperianReport,
  fetchEquifaxReport,
  executeBankPayout,
  getBankPayoutStatus,
  executeUpiPayout,
  getUpiPayoutStatus,
  getBillCategories,
  getBillersByType,
  fetchUtilityBill,
  payUtilityBill,
  getGiftCardCategories,
  getGiftCardBrands,
  buyGiftCardVoucher,
  getFlightCityList,
  searchFlights,
  repriceFlight,
  bookFlight,
  getBusCityList,
  searchBuses,
  getBusSeatLayout,
  blockBusSeat,
  bookBusSeat,
  cancelBusTicket,
  getCreditCardBillers,
  fetchCreditCardBill,
  payCreditCardBill,
  createCreditCardLink,
  executeCreditToBankPayout,
  getCreditToBankBalance,
  getCreditToBankStatus,
  createVirtualUpiDeeplink,
  getVirtualAccount,
  verifyVirtualUtr,
  createVirtualUpiOrder,
  createVirtualUpiIntentLink,
  getVirtualCollectionStatus,
  fetchRcDetails,
  fetchTrafficChallans,
  payTrafficChallan,
  getDigiGoldLiveRate,
  getDigiGoldCustomer,
  addDigiGoldCustomer,
  calculateDigiGoldRate,
  buyDigiGold,
  addDigiGoldBank,
  sellDigiGold,
  submitFundRequest,
  verifyPan,
  verifyVoter,
  generateAadhaarOtp,
  verifyAadhaarOtp,
  verifyUpiId,
  verifyBankAccount,
  verifyDrivingLicense,
  verifyPassport,
  verifyGstin,
  verifyFastag
};
