const zuelpayService = require('../services/zuelpayService');

async function handleVerify(res, promise) {
  try {
    const resp = await promise;
    if (!resp.ok) {
      return res.status(502).json({ success: false, code: resp.code, detectedIp: resp.detectedIp || null, message: resp.message });
    }
    return res.status(200).json({ success: true, message: resp.message, data: resp.data });
  } catch (err) {
    return res.status(err.status || 502).json({ success: false, code: err.code, message: err.message });
  }
}

exports.verifyPan = async (req, res) => {
  const pan = String(req.body?.id_number || req.body?.pan || '').trim().toUpperCase();
  if (!/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/.test(pan)) {
    return res.status(400).json({ success: false, code: 'INVALID_PAN', message: 'Valid 10-character PAN number is required (e.g., AABCZ6645E).' });
  }
  return handleVerify(res, zuelpayService.verifyPan({ pan }));
};

exports.verifyVoter = async (req, res) => {
  const voterId = String(req.body?.id_number || req.body?.voterId || '').trim().toUpperCase();
  if (voterId.length < 6) {
    return res.status(400).json({ success: false, code: 'INVALID_VOTER', message: 'Valid Voter EPIC number is required.' });
  }
  return handleVerify(res, zuelpayService.verifyVoter({ voterId }));
};

exports.generateAadhaarOtp = async (req, res) => {
  const aadhaarNumber = String(req.body?.id_number || req.body?.aadhaarNumber || '').replace(/\D/g, '');
  if (!/^\d{12}$/.test(aadhaarNumber)) {
    return res.status(400).json({ success: false, code: 'INVALID_AADHAAR', message: 'Valid 12-digit Aadhaar number is required.' });
  }
  return handleVerify(res, zuelpayService.generateAadhaarOtp({ aadhaarNumber }));
};

exports.verifyAadhaarOtp = async (req, res) => {
  const aadhaarNumber = String(req.body?.id_number || req.body?.aadhaarNumber || '').replace(/\D/g, '');
  const clientId = String(req.body?.client_id || req.body?.clientId || '').trim();
  const otp = String(req.body?.otp || '').trim();
  if (!/^\d{12}$/.test(aadhaarNumber) || !clientId || !/^\d{4,8}$/.test(otp)) {
    return res.status(400).json({ success: false, code: 'INVALID_AADHAAR_OTP', message: 'Aadhaar number, client_id, and numeric OTP are required.' });
  }
  return handleVerify(res, zuelpayService.verifyAadhaarOtp({ aadhaarNumber, clientId, otp }));
};

exports.verifyUpi = async (req, res) => {
  const upiId = String(req.body?.id_number || req.body?.upiId || '').trim();
  if (!/^[a-zA-Z0-9._-]+@[a-zA-Z0-9]+$/.test(upiId)) {
    return res.status(400).json({ success: false, code: 'INVALID_VPA', message: 'Valid UPI ID (e.g., name@okaxis) is required.' });
  }
  return handleVerify(res, zuelpayService.verifyUpiId({ upiId }));
};

exports.verifyBank = async (req, res) => {
  const accountNumber = String(req.body?.id_number || req.body?.accountNumber || '').replace(/\D/g, '');
  const ifsc = String(req.body?.ifsc || '').trim().toUpperCase();
  if (!/^\d{9,18}$/.test(accountNumber) || !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) {
    return res.status(400).json({ success: false, code: 'INVALID_BANK', message: 'Valid bank account number (9-18 digits) and 11-char IFSC are required.' });
  }
  return handleVerify(res, zuelpayService.verifyBankAccount({ accountNumber, ifsc }));
};

exports.verifyLicense = async (req, res) => {
  const licenseNumber = String(req.body?.id_number || req.body?.licenseNumber || '').trim().toUpperCase();
  const dob = String(req.body?.dob || '').trim();
  if (licenseNumber.length < 8 || !/^\d{4}-\d{2}-\d{2}$/.test(dob)) {
    return res.status(400).json({ success: false, code: 'INVALID_DL', message: 'Valid Driving License number and DOB (YYYY-MM-DD) are required.' });
  }
  return handleVerify(res, zuelpayService.verifyDrivingLicense({ licenseNumber, dob }));
};

exports.verifyPassport = async (req, res) => {
  const fileNumber = String(req.body?.id_number || req.body?.fileNumber || '').trim().toUpperCase();
  const dob = String(req.body?.dob || '').trim();
  if (fileNumber.length < 6 || !/^\d{4}-\d{2}-\d{2}$/.test(dob)) {
    return res.status(400).json({ success: false, code: 'INVALID_PASSPORT', message: 'Valid Passport File Number and DOB (YYYY-MM-DD) are required.' });
  }
  return handleVerify(res, zuelpayService.verifyPassport({ fileNumber, dob }));
};

exports.verifyGstin = async (req, res) => {
  const gstin = String(req.body?.id_number || req.body?.gstin || '').trim().toUpperCase();
  if (!/^\d{2}[A-Z]{5}\d{4}[A-Z]{1}[A-Z\d]{1}[Z]{1}[A-Z\d]{1}$/.test(gstin)) {
    return res.status(400).json({ success: false, code: 'INVALID_GSTIN', message: 'Valid 15-character GSTIN is required.' });
  }
  return handleVerify(res, zuelpayService.verifyGstin({ gstin, filingStatusGet: req.body?.filing_status_get ?? true }));
};

exports.verifyFastag = async (req, res) => {
  const rcNumber = String(req.body?.rc_number || req.body?.rcNumber || '').trim().toUpperCase().replace(/\s+/g, '');
  if (rcNumber.length < 5) {
    return res.status(400).json({ success: false, code: 'INVALID_RC', message: 'Valid vehicle RC number is required.' });
  }
  return handleVerify(res, zuelpayService.verifyFastag({ rcNumber }));
};

exports.submitFundRequest = async (req, res) => {
  const { amount, lamount, bank, utr, category = 'TRANSFER', action = '' } = req.body || {};
  const reqAmt = parseFloat(amount ?? lamount);
  if (!reqAmt || isNaN(reqAmt) || reqAmt < 1) {
    return res.status(400).json({ success: false, code: 'INVALID_AMOUNT', message: 'Valid fund request amount is required.' });
  }
  if (!bank || !utr) {
    return res.status(400).json({ success: false, code: 'MISSING_FIELDS', message: 'Bank name/code and UTR reference number are required.' });
  }
  try {
    const resp = await zuelpayService.submitFundRequest({ amount: reqAmt, bank, utr, category, action });
    if (!resp.ok) {
      return res.status(502).json({ success: false, code: resp.code, detectedIp: resp.detectedIp || null, message: resp.message });
    }
    return res.status(200).json({ success: true, message: resp.message, data: resp.raw });
  } catch (err) {
    return res.status(err.status || 502).json({ success: false, code: err.code, message: err.message });
  }
};
