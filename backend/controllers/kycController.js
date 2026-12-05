const crypto = require("crypto");
const db = require("../config/db");
const { sendOtpSms, maskPhone } = require("../services/smsService");
const emailService = require("../services/emailService");
const adminKycController = require("./adminKycController");
const zuelpayService = require("../services/zuelpayService");
const BankVerificationService = require("../services/bankVerificationService");
const NotificationService = require("../services/notificationService");
const {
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
} = require("../services/kycService");

ensureUnifiedKycSchema().catch(() => { });

function isProviderUnavailableCode(code = '') {
  const c = String(code || '').toUpperCase();
  return [
    'ZUELPAY_MODULE_NOT_AUTHORIZED',
    'ZUELPAY_IP_NOT_WHITELISTED',
    'ZUELPAY_AUTH_FAILED',
    'ZUELPAY_TIMEOUT',
    'ZUELPAY_NETWORK_ERROR',
    'MISSING_ZUELPAY_TOKEN',
    'MISSING_ZUELPAY_CHECKSUM'
  ].includes(c);
}

function getAuthenticatedUserId(req, res) {
  const userId = Number(req.user?.userId || req.user?.id);
  if (!Number.isSafeInteger(userId) || userId <= 0) {
    res.status(401).json({ success: false, message: "Authentication required for KYC operations." });
    return null;
  }
  return userId;
}

async function ensureDraftKycRecord(userId) {
  await ensureUnifiedKycSchema();
  const [rows] = await db.execute(
    `SELECT * FROM kyc_records WHERE user_id = ? ORDER BY id DESC LIMIT 1`,
    [userId]
  );
  if (rows && rows.length > 0) return rows[0];
  const appRef = `APKYC-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
  const [ins] = await db.execute(
    `INSERT INTO kyc_records (user_id, application_ref_id, verification_status, kyc_type, kyc_step)
     VALUES (?, ?, 'not_started', 'Full KYC', 1)`,
    [userId, appRef]
  );
  const [created] = await db.execute(`SELECT * FROM kyc_records WHERE id = ? LIMIT 1`, [ins.insertId]);
  return created[0] || { id: ins.insertId, user_id: userId, application_ref_id: appRef, verification_status: 'not_started' };
}

// In-memory state fallback only (never holds plaintext Aadhaar or raw OTPs)
const kycMemoryStore = {
  otps: new Map(),
  userStatus: new Map(),
  personalDetails: new Map(),
  documents: new Map(),
  panSessions: new Map(),
  aadhaarSessions: new Map()
};

/**
 * Helper: Retrieve current user details from DB or memory fallback
 */
async function getUserRecord(userId) {
  let user = null;
  try {
    const [rows] = await db.execute(
      "SELECT id, full_name, email, phone, status, gender, phone_verified_at FROM users WHERE id = ?",
      [userId]
    );
    if (rows && rows.length > 0) {
      user = { ...rows[0] };
      user.mobile_verified = Boolean(user.phone_verified_at);
      user.mobile_verified_at = user.phone_verified_at;
    }
  } catch (err) {
    try {
      const [basicRows] = await db.execute(
        "SELECT id, full_name, email, phone, status, gender FROM users WHERE id = ?",
        [userId]
      );
      if (basicRows && basicRows.length > 0) {
        user = { ...basicRows[0] };
        user.mobile_verified = 0;
        user.mobile_verified_at = null;
      }
    } catch (e) {
      // Ignore
    }
  }

  if (!user) {
    user = {
      id: userId,
      full_name: "Customer",
      email: "user@example.com",
      phone: "+91 99812 80069",
      status: "active",
      gender: "Male",
      mobile_verified: 0,
      mobile_verified_at: null
    };
  }

  // Sync memory status if available
  const mem = kycMemoryStore.userStatus.get(userId);
  if (mem) {
    if (mem.mobile_verified !== undefined) {
      user.mobile_verified = mem.mobile_verified ? 1 : 0;
    }
    if (mem.mobile_verified_at !== undefined) {
      user.mobile_verified_at = mem.mobile_verified_at;
    }
    if (mem.phone) {
      user.phone = mem.phone;
    }
  }

  return user;
}

// ======================================
// 1. GET UNIFIED KYC DASHBOARD STATUS
// GET /api/v1/kyc/status
// ======================================
exports.getKycStatus = async (req, res) => {
  try {
    await ensureUnifiedKycSchema();
    const userId = getAuthenticatedUserId(req, res);
    if (!userId) return;

    const user = await getUserRecord(userId);
    const masked = maskPhone(user.phone);

    let kycRecord = null;
    let documents = [];
    let history = [];

    try {
      const [records] = await db.execute(
        `SELECT id, user_id, application_ref_id, verification_status, kyc_type, document_type,
                provider_reference, rejection_reason, remarks, kyc_step, submission_date, verified_at, created_at, updated_at,
                pan_number, pan_name, pan_dob, pan_verification_status, pan_provider_ref, pan_provider_message, pan_verified_at,
                aadhaar_number, aadhaar_client_id, aadhaar_consent_accepted, aadhaar_consent_at, aadhaar_verification_status, aadhaar_provider_ref, aadhaar_provider_message, aadhaar_verified_at,
                personal_details_status, parent_relation, parent_name,
                bank_account_holder, bank_name, bank_account_masked, bank_ifsc, bank_verification_status, bank_provider_ref, bank_provider_message, bank_verified_at,
                completion_percentage, kyc_consent_accepted, kyc_consent_at,
                marital_status, occupation_type, annual_income, nominee_relation, nominee_name, nominee_dob,
                wallet_limit, wallet_yearly_limit, wallet_tier
         FROM kyc_records
         WHERE user_id = ?
         ORDER BY id DESC
         LIMIT 1`,
        [userId]
      );

      if (records && records.length > 0) {
        kycRecord = records[0];
        const [docs] = await db.execute(
          `SELECT id, document_type, secure_storage_key, document_status, created_at
           FROM kyc_documents
           WHERE kyc_record_id = ?
           ORDER BY id ASC`,
          [kycRecord.id]
        ).catch(() => [[]]);
        documents = docs || [];

        const [hist] = await db.execute(
          `SELECT id, action, previous_status, new_status, remarks, admin_id, created_at
           FROM kyc_history
           WHERE user_id = ?
           ORDER BY id DESC
           LIMIT 30`,
          [userId]
        ).catch(() => [[]]);
        history = hist || [];
      }
    } catch (_) { }

    const isMobileVerified = Boolean(user.mobile_verified === 1 || user.mobile_verified === true || user.phone_verified_at);

    // Get personal details
    let personal = null;
    try {
      const [profileRows] = await db.execute(
        "SELECT date_of_birth, address, city, state, postal_code FROM user_profiles WHERE user_id = ?",
        [userId]
      );
      if (profileRows && profileRows.length > 0) {
        const prof = profileRows[0];
        personal = {
          full_name: user.full_name || "",
          date_of_birth: prof.date_of_birth ? new Date(prof.date_of_birth).toISOString().split('T')[0] : "",
          gender: user.gender || "Male",
          father_name: kycRecord?.parent_name || "",
          address: prof.address || "",
          city: prof.city || "",
          state: prof.state || "",
          postal_code: prof.postal_code || ""
        };
      }
    } catch (_) { }

    if (!personal) {
      personal = kycMemoryStore.personalDetails.get(userId) || {
        full_name: user.full_name || "",
        date_of_birth: kycRecord?.pan_dob ? String(kycRecord.pan_dob).slice(0, 10) : "",
        gender: user.gender || "Male",
        father_name: kycRecord?.parent_name || "",
        address: "",
        city: "",
        state: "",
        postal_code: ""
      };
    }

    const panStatus = normalizeStatus(kycRecord?.pan_verification_status);
    const aadhaarStatus = normalizeStatus(kycRecord?.aadhaar_verification_status);
    const personalStatus = normalizeStatus(kycRecord?.personal_details_status || (personal.address && personal.postal_code && personal.date_of_birth ? 'verified' : 'not_started'));
    const bankStatus = normalizeStatus(kycRecord?.bank_verification_status);

    let overallStatus = normalizeStatus(kycRecord?.verification_status);
    if (overallStatus === 'not_started' && (panStatus !== 'not_started' || aadhaarStatus !== 'not_started' || personalStatus === 'verified' || bankStatus !== 'not_started')) {
      overallStatus = 'in_progress';
    }

    const completionPct = computeCompletionPercentage({
      ...(kycRecord || {}),
      personal_details_status: personalStatus
    });

    const eligibility = await getCentralKycEligibility(userId);

    let nextRequiredAction = 'Complete PAN Verification';
    if (overallStatus === 'verified') {
      nextRequiredAction = 'All KYC checks verified. Wallet & services unlocked.';
    } else if (overallStatus === 'rejected') {
      nextRequiredAction = `Fix rejected details (${kycRecord?.rejection_reason || 'see admin remarks'}) and resubmit KYC.`;
    } else if (overallStatus === 'failed') {
      nextRequiredAction = 'Retry failed third-party verification steps before resubmitting.';
    } else if (overallStatus === 'pending' || overallStatus === 'under_review') {
      nextRequiredAction = 'Application submitted — awaiting authorized provider / compliance verification.';
    } else if (panStatus === 'not_started') {
      nextRequiredAction = 'Step 1: Verify your PAN Card';
    } else if (aadhaarStatus === 'not_started') {
      nextRequiredAction = 'Step 2: Complete Aadhaar Verification with Consent';
    } else if (personalStatus !== 'verified') {
      nextRequiredAction = 'Step 3: Save Personal & Address Details';
    } else if (bankStatus === 'not_started') {
      nextRequiredAction = 'Step 4: Verify your Bank Account & IFSC';
    } else {
      nextRequiredAction = 'Step 5: Review & Submit KYC Application';
    }

    let walletInfo = { available_balance: 0.0, status: 'active' };
    try {
      const [walletRows] = await db.execute('SELECT available_balance, status FROM wallets WHERE user_id = ?', [userId]);
      if (walletRows && walletRows.length > 0) {
        walletInfo = {
          available_balance: Number(walletRows[0].available_balance) || 0.0,
          status: walletRows[0].status || 'active'
        };
      }
    } catch (_) { }

    const statusLabelMap = {
      not_started: 'Not Started',
      in_progress: 'In Progress',
      pending: 'Pending Verification',
      under_review: 'Under Review',
      verified: 'Verified (Full KYC)',
      rejected: 'Rejected',
      failed: 'Verification Failed'
    };

    return res.status(200).json({
      success: true,
      message: "Unified KYC status retrieved successfully",
      data: {
        user: {
          id: user.id,
          full_name: user.full_name,
          email: user.email,
          masked_phone: masked.masked,
          phone_last4: masked.last4
        },
        overall_status: overallStatus,
        overall_status_label: statusLabelMap[overallStatus] || 'In Progress',
        completion_percentage: completionPct,
        last_verification_date: kycRecord?.updated_at || kycRecord?.verified_at || kycRecord?.pan_verified_at || null,
        pan: {
          status: panStatus,
          masked_number: kycRecord?.pan_number || null,
          verified_name: kycRecord?.pan_name || null,
          dob: kycRecord?.pan_dob ? String(kycRecord.pan_dob).slice(0, 10) : null,
          provider_ref: kycRecord?.pan_provider_ref || null,
          provider_message: kycRecord?.pan_provider_message || null,
          verified_at: kycRecord?.pan_verified_at || null
        },
        aadhaar: {
          status: aadhaarStatus,
          masked_number: kycRecord?.aadhaar_number || null,
          consent_accepted: Boolean(kycRecord?.aadhaar_consent_accepted),
          client_id: kycRecord?.aadhaar_client_id || null,
          provider_ref: kycRecord?.aadhaar_provider_ref || null,
          provider_message: kycRecord?.aadhaar_provider_message || null,
          verified_at: kycRecord?.aadhaar_verified_at || null
        },
        personal_details: {
          status: personalStatus,
          ...personal
        },
        bank: {
          status: bankStatus,
          account_holder_name: kycRecord?.bank_account_holder || null,
          bank_name: kycRecord?.bank_name || null,
          masked_account_number: kycRecord?.bank_account_masked || null,
          ifsc: kycRecord?.bank_ifsc || null,
          provider_ref: kycRecord?.bank_provider_ref || null,
          provider_message: kycRecord?.bank_provider_message || null,
          verified_at: kycRecord?.bank_verified_at || null
        },
        application: {
          id: kycRecord?.id || null,
          application_ref_id: kycRecord?.application_ref_id || (kycRecord?.id ? `APKYC-${kycRecord.id}` : null),
          status: overallStatus,
          submission_date: kycRecord?.submission_date || null,
          verified_at: kycRecord?.verified_at || null,
          rejection_reason: kycRecord?.rejection_reason || null,
          remarks: kycRecord?.remarks || null,
          next_required_action: nextRequiredAction
        },
        documents,
        history,
        wallet_eligibility: eligibility,
        mobile_verification: {
          status: isMobileVerified ? "Verified" : "Not Verified",
          is_verified: isMobileVerified,
          verified_at: user.mobile_verified_at,
          masked_phone: masked.masked
        },
        kyc: {
          id: kycRecord?.id || null,
          application_ref_id: kycRecord?.application_ref_id || null,
          verification_status: overallStatus,
          status_label: statusLabelMap[overallStatus] || 'In Progress',
          pan_number: kycRecord?.pan_number || null,
          pan_verification_status: panStatus,
          aadhaar_number: kycRecord?.aadhaar_number || null,
          aadhaar_verification_status: aadhaarStatus,
          bank_verification_status: bankStatus,
          submission_date: kycRecord?.submission_date || null,
          verified_at: kycRecord?.verified_at || null,
          rejection_reason: kycRecord?.rejection_reason || null,
          wallet_tier: eligibility.walletTier,
          wallet_limit: eligibility.maxWalletBalance,
          documents
        },
        wallet: walletInfo
      }
    });
  } catch (error) {
    console.error("Get KYC Status Error:", error.message);
    return res.status(500).json({
      success: false,
      message: "Internal server error fetching KYC status."
    });
  }
};

// ======================================
// 2. SEND MOBILE OTP
// POST /api/v1/kyc/send-otp
// ======================================
exports.sendMobileOtp = async (req, res) => {
  try {
    const userId = getAuthenticatedUserId(req, res);
    if (!userId) return;
    const user = await getUserRecord(userId);

    // If mobile is already verified, disallow resending unless requested with new phone
    const hasNewPhone = req.body?.phone && String(req.body.phone).trim() !== "" && String(req.body.phone).trim() !== user.phone;
    if ((user.mobile_verified === 1 || user.mobile_verified === true) && !hasNewPhone) {
      return res.status(400).json({
        success: false,
        message: "Mobile number is already verified."
      });
    }

    let phone = user.phone;
    if (hasNewPhone) {
      const raw = String(req.body.phone).trim();
      const digits = raw.replace(/\D/g, "");
      if (digits.length < 10) {
        return res.status(400).json({
          success: false,
          message: "Please enter a valid 10-digit mobile number."
        });
      }
      phone = raw.startsWith("+") ? raw : `+91 ${digits.slice(-10)}`;
      // Save pending phone change
      const currentMem = kycMemoryStore.userStatus.get(userId) || {};
      kycMemoryStore.userStatus.set(userId, {
        ...currentMem,
        pending_phone: phone
      });
    }

    const cleanPhone = String(phone).trim();
    const { masked, last4 } = maskPhone(cleanPhone);

    // 1. Rate Limiting Check (Memory store or DB)
    const existingOtp = kycMemoryStore.otps.get(userId);
    const now = Date.now();

    if (existingOtp) {
      const elapsedSeconds = Math.floor((now - existingOtp.lastSentAt) / 1000);
      if (elapsedSeconds < 60) {
        const remainingCooldown = 60 - elapsedSeconds;
        return res.status(429).json({
          success: false,
          message: `Please wait ${remainingCooldown} seconds before requesting a new OTP.`,
          cooldown_remaining_seconds: remainingCooldown
        });
      }

      // Max 4 requests in 15 minutes window
      if (existingOtp.requestCount >= 4 && (now - existingOtp.windowStart) < 15 * 60 * 1000) {
        return res.status(429).json({
          success: false,
          message: "Too many OTP requests. Please wait 15 minutes before requesting again."
        });
      }
    }

    // 2. Generate cryptographically secure 6-digit OTP
    const rawOtp = crypto.randomInt(100000, 1000000).toString();

    // 3. Generate SHA-256 hash with phone salt
    const otpHash = crypto
      .createHash("sha256")
      .update(`${cleanPhone}:${rawOtp}`)
      .digest("hex");

    const expiresAt = new Date(Date.now() + 5 * 60 * 1000); // 5 minutes expiry

    // 4. Save to DB or memory
    try {
      await db.execute(
        `INSERT INTO otp_verifications
          (user_id, phone, otp_hash, purpose, expires_at, attempts)
         VALUES (?, ?, ?, 'kyc_mobile_verification', ?, 0)`,
        [userId, cleanPhone, otpHash, expiresAt]
      );
    } catch (dbErr) {
      // Memory fallback handles table absence or DB failure
    }

    // Update memory cache
    const windowStart = existingOtp && (now - existingOtp.windowStart) < 15 * 60 * 1000 ? existingOtp.windowStart : now;
    const requestCount = existingOtp && (now - existingOtp.windowStart) < 15 * 60 * 1000 ? (existingOtp.requestCount + 1) : 1;

    kycMemoryStore.otps.set(userId, {
      cleanPhone,
      otpHash,
      expiresAt: expiresAt.getTime(),
      attempts: 0,
      lastSentAt: now,
      windowStart,
      requestCount,
      purpose: "kyc_mobile_verification"
    });

    // 5. Send via configured SMS gateway
    const smsResult = await sendOtpSms({
      phone: cleanPhone,
      otp: rawOtp,
      purpose: "kyc_mobile_verification"
    });

    if (!smsResult.success) {
      return res.status(503).json({
        success: false,
        message: smsResult.message || "Failed to dispatch SMS through gateway."
      });
    }

    // Response must NEVER leak the OTP
    return res.status(200).json({
      success: true,
      message: `OTP sent successfully via SMS to ${cleanPhone}.`,
      data: {
        masked_phone: masked,
        phone_last4: last4,
        registered_phone: cleanPhone,
        expires_in_seconds: 300,
        resend_cooldown_seconds: 60
      }
    });

  } catch (error) {
    console.error("Send Mobile OTP Error:", error.message);
    return res.status(500).json({
      success: false,
      message: "Internal server error while sending OTP."
    });
  }
};

// ======================================
// 3. VERIFY MOBILE OTP
// POST /api/v1/kyc/verify-otp
// ======================================
exports.verifyMobileOtp = async (req, res) => {
  try {
    const userId = getAuthenticatedUserId(req, res);
    if (!userId) return;
    const { otp } = req.body;

    if (!otp || !/^\d{6}$/.test(String(otp).trim())) {
      return res.status(400).json({
        success: false,
        message: "Invalid OTP format. Please enter a 6-digit verification code."
      });
    }

    const cleanOtp = String(otp).trim();
    const user = await getUserRecord(userId);

    // Check DB first for active OTP
    let storedHash = null;
    let expiresAtTime = null;
    let currentAttempts = 0;
    let otpRecordId = null;
    let targetPhone = user.phone;

    try {
      const [rows] = await db.execute(
        `SELECT id, phone, otp_hash, expires_at, attempts
         FROM otp_verifications
         WHERE user_id = ?
           AND purpose = 'kyc_mobile_verification'
           AND verified_at IS NULL
         ORDER BY id DESC
         LIMIT 1`,
        [userId]
      );

      if (rows && rows.length > 0) {
        otpRecordId = rows[0].id;
        storedHash = rows[0].otp_hash;
        expiresAtTime = new Date(rows[0].expires_at).getTime();
        currentAttempts = Number(rows[0].attempts || 0);
        targetPhone = rows[0].phone || user.phone;
      }
    } catch (e) {
      // Fall through to memory
    }

    // If not found in DB, check memory
    if (!storedHash) {
      const memOtp = kycMemoryStore.otps.get(userId);
      if (memOtp && memOtp.purpose === "kyc_mobile_verification") {
        storedHash = memOtp.otpHash;
        expiresAtTime = memOtp.expiresAt;
        currentAttempts = memOtp.attempts;
        targetPhone = memOtp.cleanPhone;
      }
    }

    if (!storedHash) {
      return res.status(400).json({
        success: false,
        message: "No active OTP request found. Please request an OTP first."
      });
    }

    // Check expiration (5 minutes)
    if (Date.now() > expiresAtTime) {
      return res.status(400).json({
        success: false,
        message: "The OTP has expired. Please request a new verification code."
      });
    }

    // Check max attempts (3 attempts)
    if (currentAttempts >= 3) {
      return res.status(429).json({
        success: false,
        message: "Maximum incorrect verification attempts exceeded. Please request a new OTP."
      });
    }

    // Compare hash with timing-safe comparison
    const inputHash = crypto
      .createHash("sha256")
      .update(`${targetPhone}:${cleanOtp}`)
      .digest("hex");

    const isMatch = crypto.timingSafeEqual(
      Buffer.from(inputHash, "utf8"),
      Buffer.from(storedHash, "utf8")
    );

    if (!isMatch) {
      const newAttempts = currentAttempts + 1;
      const remainingAttempts = Math.max(0, 3 - newAttempts);

      if (otpRecordId) {
        try {
          await db.execute(
            "UPDATE otp_verifications SET attempts = ? WHERE id = ?",
            [newAttempts, otpRecordId]
          );
        } catch (e) { }
      }
      const mem = kycMemoryStore.otps.get(userId);
      if (mem) mem.attempts = newAttempts;

      return res.status(400).json({
        success: false,
        message: remainingAttempts > 0
          ? `Invalid verification code. ${remainingAttempts} attempt(s) remaining.`
          : "Invalid verification code. Maximum attempts reached. Please request a new OTP.",
        remaining_attempts: remainingAttempts
      });
    }

    // OTP is valid! Mark as verified
    const verifiedTimestamp = new Date().toISOString();

    // 1. Update otp_verifications
    if (otpRecordId) {
      try {
        await db.execute(
          "UPDATE otp_verifications SET verified_at = NOW() WHERE id = ?",
          [otpRecordId]
        );
      } catch (e) { }
    }

    // 2. Check if user was changing phone number
    const memStatus = kycMemoryStore.userStatus.get(userId) || {};
    const finalPhone = memStatus.pending_phone || targetPhone || user.phone;

    // 3. Update users table with phone_verified_at and phone
    try {
      await db.execute(
        "UPDATE users SET phone = ?, phone_verified_at = NOW() WHERE id = ?",
        [finalPhone, userId]
      );
    } catch (e) {
      try {
        await db.execute(
          "UPDATE users SET phone = ?, mobile_verified = 1, mobile_verified_at = NOW() WHERE id = ?",
          [finalPhone, userId]
        );
      } catch (colErr) { }
    }

    // 4. Update memory status
    kycMemoryStore.userStatus.set(userId, {
      mobile_verified: true,
      mobile_verified_at: verifiedTimestamp,
      phone: finalPhone
    });
    kycMemoryStore.otps.delete(userId); // clear used OTP

    // Also update admin memoryStore if user exists there
    if (adminKycController.memoryStore) {
      const app = adminKycController.memoryStore.applications.find(
        (a) => Number(a.user_id) === Number(userId)
      );
      if (app) {
        app.mobile = finalPhone;
        app.mobile_verified = true;
        app.mobile_verified_at = verifiedTimestamp;
      }
    }

    return res.status(200).json({
      success: true,
      message: "Mobile number verified successfully! Step 2 is now unlocked.",
      data: {
        mobile_verified: true,
        mobile_verified_at: verifiedTimestamp,
        phone: finalPhone
      }
    });

  } catch (error) {
    console.error("Verify Mobile OTP Error:", error.message);
    return res.status(500).json({
      success: false,
      message: "Internal server error while verifying OTP."
    });
  }
};

// ======================================
// 4. RESEND MOBILE OTP
// POST /api/v1/kyc/resend-otp
// ======================================
exports.resendMobileOtp = async (req, res) => {
  return exports.sendMobileOtp(req, res);
};

// ======================================
// 5. STEP 3: PERSONAL DETAILS (UNIFIED)
// PUT /api/v1/kyc/personal-details
// ======================================
exports.updatePersonalDetails = async (req, res) => {
  try {
    const userId = getAuthenticatedUserId(req, res);
    if (!userId) return;
    const draft = await ensureDraftKycRecord(userId);

    const {
      full_name,
      date_of_birth,
      gender = "Male",
      father_name,
      address,
      state,
      city,
      postal_code
    } = req.body || {};

    if (!full_name || String(full_name).trim().length < 2) {
      return res.status(400).json({ success: false, message: "Full Legal Name is required (min 2 chars)." });
    }
    if (!date_of_birth) {
      return res.status(400).json({ success: false, message: "Date of Birth is required." });
    }
    const dobDate = new Date(date_of_birth);
    if (isNaN(dobDate.getTime())) {
      return res.status(400).json({ success: false, message: "Valid Date of Birth (YYYY-MM-DD) is required." });
    }
    const age = (Date.now() - dobDate.getTime()) / (365.25 * 24 * 60 * 60 * 1000);
    if (age < 18 || age > 110) {
      return res.status(400).json({ success: false, message: "Applicant must be between 18 and 110 years old." });
    }
    if (!father_name || String(father_name).trim().length < 2) {
      return res.status(400).json({ success: false, message: "Father's Name is required." });
    }
    if (!["Male", "Female", "Other"].includes(String(gender).trim())) {
      return res.status(400).json({ success: false, message: "Valid gender (Male, Female, or Other) is required." });
    }
    if (!address || String(address).trim().length < 5) {
      return res.status(400).json({ success: false, message: "Complete residential address is required." });
    }
    if (!postal_code || !/^[1-9]\d{5}$/.test(String(postal_code).trim())) {
      return res.status(400).json({ success: false, message: "Please enter a valid 6-digit Indian PIN code." });
    }

    const saved = {
      full_name: String(full_name).trim(),
      date_of_birth: String(date_of_birth).trim(),
      gender: String(gender).trim(),
      father_name: String(father_name).trim(),
      address: String(address).trim(),
      city: city ? String(city).trim() : "",
      state: state ? String(state).trim() : "",
      postal_code: String(postal_code).trim()
    };

    kycMemoryStore.personalDetails.set(userId, saved);

    await db.execute(
      `UPDATE users SET full_name = ?, gender = ? WHERE id = ?`,
      [saved.full_name, saved.gender, userId]
    ).catch(() => { });

    await db.execute(
      `INSERT INTO user_profiles (user_id, date_of_birth, address, city, state, postal_code)
       VALUES (?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE date_of_birth = VALUES(date_of_birth), address = VALUES(address), city = VALUES(city), state = VALUES(state), postal_code = VALUES(postal_code)`,
      [userId, saved.date_of_birth, saved.address, saved.city, saved.state, saved.postal_code]
    ).catch(() => { });

    await db.execute(
      `UPDATE kyc_records
       SET parent_relation = 'Father',
           parent_name = ?,
           personal_details_status = 'verified',
           verification_status = IF(verification_status = 'not_started', 'in_progress', verification_status)
       WHERE id = ?`,
      [saved.father_name, draft.id]
    );

    const [updatedRows] = await db.execute(`SELECT * FROM kyc_records WHERE id = ? LIMIT 1`, [draft.id]);
    if (updatedRows[0]) {
      const pct = computeCompletionPercentage(updatedRows[0]);
      await db.execute(`UPDATE kyc_records SET completion_percentage = ? WHERE id = ?`, [pct, draft.id]);
    }

    await appendKycHistory({
      kycRecordId: draft.id,
      userId,
      action: 'PERSONAL_DETAILS_SAVED',
      previousStatus: draft.personal_details_status || 'not_started',
      newStatus: 'verified',
      remarks: 'Personal demographic and residential address details saved.'
    });

    return res.status(200).json({
      success: true,
      message: "Personal details saved successfully.",
      data: saved
    });
  } catch (error) {
    console.error("Update Personal Details Error:", error.message);
    return res.status(500).json({
      success: false,
      message: "Internal server error saving personal details."
    });
  }
};

// ======================================
// 6. FINAL KYC APPLICATION SUBMISSION (STEP 5)
// POST /api/v1/kyc/submit
// ======================================
exports.submitKyc = async (req, res) => {
  try {
    const userId = getAuthenticatedUserId(req, res);
    if (!userId) return;
    const draft = await ensureDraftKycRecord(userId);
    const consentAccepted = Boolean(req.body?.consentAccepted ?? req.body?.consent_accepted ?? true);

    if (!consentAccepted) {
      return res.status(400).json({
        success: false,
        message: "Explicit user consent declaration is mandatory before final KYC submission."
      });
    }

    const currentStatus = normalizeStatus(draft.verification_status);
    if (currentStatus === 'verified') {
      return res.status(409).json({
        success: false,
        code: 'DUPLICATE_SUBMISSION',
        message: "Your KYC is already verified. Duplicate submission is not required."
      });
    }
    if (currentStatus === 'pending') {
      return res.status(409).json({
        success: false,
        code: 'DUPLICATE_SUBMISSION',
        message: "Your KYC application is already submitted and pending verification."
      });
    }

    // Verify all 4 sections are entered/attempted before submission
    const panSt = normalizeStatus(draft.pan_verification_status);
    const aadhaarSt = normalizeStatus(draft.aadhaar_verification_status);
    const personalSt = normalizeStatus(draft.personal_details_status);
    const bankSt = normalizeStatus(draft.bank_verification_status);

    if (!draft.pan_number || panSt === 'not_started') {
      return res.status(400).json({ success: false, message: "Complete Step 1 (PAN Verification) before final submission." });
    }
    if (!draft.aadhaar_number || aadhaarSt === 'not_started') {
      return res.status(400).json({ success: false, message: "Complete Step 2 (Aadhaar Verification) before final submission." });
    }
    if (personalSt !== 'verified') {
      return res.status(400).json({ success: false, message: "Complete Step 3 (Personal Details) before final submission." });
    }
    if (!draft.bank_account_masked || bankSt === 'not_started') {
      return res.status(400).json({ success: false, message: "Complete Step 4 (Bank Account Verification) before final submission." });
    }

    // Honest status calculation:
    // ONLY 'verified' if ALL 3 external provider verifications (PAN, Aadhaar, Bank) genuinely succeeded!
    let finalStatus = 'pending';
    let remarks = 'KYC application submitted and awaiting authorized provider / compliance review.';
    if (panSt === 'failed' || aadhaarSt === 'failed' || bankSt === 'failed') {
      finalStatus = 'failed';
      remarks = 'KYC submission flagged: One or more third-party provider checks failed.';
    } else if (panSt === 'verified' && aadhaarSt === 'verified' && bankSt === 'verified') {
      finalStatus = 'verified';
      remarks = 'All authorized third-party verifications (PAN, Aadhaar, Bank) succeeded.';
    }

    const appRefId = draft.application_ref_id || `APKYC-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    const completionPct = computeCompletionPercentage(draft);

    await db.execute(
      `UPDATE kyc_records
       SET application_ref_id = ?,
           verification_status = ?,
           provider_reference = COALESCE(pan_provider_ref, aadhaar_provider_ref, bank_provider_ref, ?),
           kyc_consent_accepted = 1,
           kyc_consent_at = NOW(),
           submission_date = NOW(),
           verified_at = IF(? = 'verified', NOW(), NULL),
           rejection_reason = NULL,
           remarks = ?,
           completion_percentage = ?
       WHERE id = ?`,
      [appRefId, finalStatus, appRefId, finalStatus, remarks, completionPct, draft.id]
    );

    await appendKycHistory({
      kycRecordId: draft.id,
      userId,
      action: 'SUBMITTED',
      previousStatus: currentStatus,
      newStatus: finalStatus,
      remarks
    });

    NotificationService.notify({
      userId,
      title: finalStatus === 'verified' ? 'KYC Verified' : finalStatus === 'failed' ? 'KYC Verification Failed' : 'KYC Application Submitted',
      message: `${remarks} Application ID: ${appRefId}`,
      category: 'kyc',
      type: finalStatus === 'verified' ? 'success' : finalStatus === 'failed' ? 'warning' : 'info'
    }).catch(() => { });

    return res.status(201).json({
      success: true,
      message: finalStatus === 'verified'
        ? "KYC application verified and Wallet Full KYC unlocked!"
        : finalStatus === 'failed'
          ? "KYC submitted with failed verification check(s). Please review and retry."
          : "KYC application submitted! Status is Pending provider/compliance verification.",
      data: {
        kyc_record_id: draft.id,
        application_ref_id: appRefId,
        application_id: appRefId,
        verification_status: finalStatus,
        submission_date: new Date().toISOString(),
        completion_percentage: completionPct,
        remarks
      }
    });
  } catch (error) {
    console.error("Submit KYC Error:", error.message);
    return res.status(500).json({
      success: false,
      message: "Internal server error while submitting KYC."
    });
  }
};

// ======================================
// 7. ADD KYC DOCUMENT / UPLOAD DOCUMENT
// POST /api/v1/kyc/documents & /upload-document
// ======================================
exports.addKycDocument = async (req, res) => {
  try {
    const userId = getAuthenticatedUserId(req, res);
    if (!userId) return;
    const { document_type, document_image } = req.body;

    if (!document_type || String(document_type).trim() === "") {
      return res.status(400).json({
        success: false,
        message: "Document type is required."
      });
    }

    const cleanDocType = document_type.trim();
    const record = await ensureDraftKycRecord(userId);
    let insertedId = Date.now();
    try {
      const [ins] = await db.execute(
        `INSERT INTO kyc_documents (kyc_record_id, user_id, document_type, secure_storage_key, document_status)
         VALUES (?, ?, ?, ?, 'pending')`,
        [record.id, userId, cleanDocType, document_image || null]
      );
      if (ins?.insertId) insertedId = ins.insertId;
      await appendKycHistory({
        kycRecordId: record.id,
        userId,
        action: "DOCUMENT_UPLOADED",
        previousStatus: record.verification_status || "in_progress",
        newStatus: record.verification_status || "in_progress",
        remarks: `Uploaded ${cleanDocType}`
      });
    } catch (_) {}

    const docObj = {
      id: insertedId,
      kyc_record_id: record.id,
      document_type: cleanDocType,
      secure_storage_key: document_image || "",
      document_status: "pending",
      created_at: new Date().toISOString()
    };

    const currentDocs = kycMemoryStore.documents.get(userId) || [];
    currentDocs.push(docObj);
    kycMemoryStore.documents.set(userId, currentDocs);

    return res.status(201).json({
      success: true,
      message: "Document uploaded successfully.",
      document: docObj
    });

  } catch (error) {
    console.error("Add KYC Document Error:", error.message);
    return res.status(500).json({
      success: false,
      message: "Internal server error adding document."
    });
  }
};

// ======================================
// 8. GET KYC DOCUMENTS
// GET /api/v1/kyc/documents
// ======================================
exports.getKycDocuments = async (req, res) => {
  try {
    const userId = getAuthenticatedUserId(req, res);
    if (!userId) return;
    let docs = [];
    try {
      await ensureUnifiedKycSchema();
      const [rows] = await db.execute(
        `SELECT id, kyc_record_id, document_type, secure_storage_key, document_status, created_at
         FROM kyc_documents WHERE user_id = ? ORDER BY id DESC`,
        [userId]
      );
      docs = rows || [];
    } catch (_) {
      docs = kycMemoryStore.documents.get(userId) || [];
    }
    return res.status(200).json({
      success: true,
      total: docs.length,
      documents: docs
    });
  } catch (error) {
    console.error("Get KYC Documents Error:", error.message);
    return res.status(500).json({
      success: false,
      message: "Internal server error."
    });
  }
};

// ======================================
// 9. DELETE PENDING DOCUMENT
// DELETE /api/v1/kyc/documents/:id
// ======================================
exports.deleteKycDocument = async (req, res) => {
  try {
    const userId = getAuthenticatedUserId(req, res);
    if (!userId) return;
    const documentId = Number(req.params.id);

    try {
      await db.execute(
        `DELETE FROM kyc_documents WHERE id = ? AND user_id = ? AND LOWER(document_status) = 'pending'`,
        [documentId, userId]
      );
    } catch (_) {}

    const local = kycMemoryStore.documents.get(userId) || [];
    const filtered = local.filter(d => d.id !== documentId);
    kycMemoryStore.documents.set(userId, filtered);

    return res.status(200).json({
      success: true,
      message: "Pending document removed successfully."
    });
  } catch (error) {
    console.error("Delete KYC Document Error:", error.message);
    return res.status(500).json({
      success: false,
      message: "Internal server error."
    });
  }
};

// ==========================================================================
// 10. STEP 1 - INITIATE PAN VERIFICATION
// POST /api/v1/kyc/pan/verify
// ==========================================================================
exports.initiatePanVerification = async (req, res) => {
  try {
    const userId = getAuthenticatedUserId(req, res);
    if (!userId) return;
    const { panNumber, fullName, dateOfBirth, consent = true } = req.body;

    if (consent === false || consent === 'false') {
      return res.status(400).json({ success: false, message: 'User consent is required for PAN verification.' });
    }

    if (!panNumber || typeof panNumber !== 'string') {
      return res.status(400).json({ success: false, message: 'PAN Card Number is required.' });
    }
    const cleanPan = panNumber.trim().toUpperCase();
    const panRegex = /^[A-Z]{5}[0-9]{4}[A-Z]{1}$/;
    if (!panRegex.test(cleanPan)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid PAN format. Please enter a valid 10-character PAN (e.g. ABCDE1234F).'
      });
    }

    if (!fullName || typeof fullName !== 'string' || fullName.trim().length < 2) {
      return res.status(400).json({ success: false, message: 'Full Name as per PAN Card is required.' });
    }

    if (!dateOfBirth) {
      return res.status(400).json({ success: false, message: 'Date of Birth is required.' });
    }
    const dobDate = new Date(dateOfBirth);
    if (isNaN(dobDate.getTime())) {
      return res.status(400).json({ success: false, message: 'Please provide a valid Date of Birth (YYYY-MM-DD).' });
    }
    const age = new Date(Date.now() - dobDate.getTime()).getUTCFullYear() - 1970;
    if (age < 18) {
      return res.status(400).json({ success: false, message: 'Applicant must be at least 18 years old to complete KYC.' });
    }

    const record = await ensureDraftKycRecord(userId);
    const maskedPan = maskPan(cleanPan);
    const encryptedPan = encryptSensitive(cleanPan);

    const providerResult = await zuelpayService.verifyPan({ pan: cleanPan });

    let panStatus = 'failed';
    let providerMessage = providerResult.message || 'PAN verification response received.';
    let providerRef = null;

    if (providerResult.ok) {
      panStatus = 'verified';
      providerRef = String(providerResult.data?.reference_id || providerResult.data?.client_id || providerResult.data?.request_id || '');
      providerMessage = providerResult.message || 'PAN verified via authorized provider.';
    } else if (isProviderUnavailableCode(providerResult.code)) {
      panStatus = 'pending';
      providerMessage = providerResult.message || 'PAN verification provider temporarily unavailable. Saved as Pending.';
    } else {
      panStatus = 'failed';
      providerMessage = providerResult.message || 'PAN verification failed with provider.';
    }

    const nextOverall = normalizeStatus(record.verification_status) === 'verified' ? 'verified' : (panStatus === 'failed' ? 'failed' : 'in_progress');
    const completionPct = computeCompletionPercentage({
      ...record,
      pan_verification_status: panStatus,
      pan_number: maskedPan
    });

    await db.execute(
      `UPDATE kyc_records
       SET pan_number = ?,
           pan_encrypted = ?,
           pan_name = ?,
           pan_dob = ?,
           pan_verification_status = ?,
           pan_provider_ref = ?,
           pan_provider_message = ?,
           pan_verified_at = ?,
           verification_status = ?,
           completion_percentage = ?,
           kyc_step = GREATEST(IFNULL(kyc_step, 1), 2)
       WHERE id = ?`,
      [
        maskedPan,
        encryptedPan,
        fullName.trim(),
        dateOfBirth,
        panStatus,
        providerRef,
        providerMessage.slice(0, 255),
        panStatus === 'verified' ? new Date() : null,
        nextOverall,
        completionPct,
        record.id
      ]
    );

    if (dateOfBirth) {
      try {
        await db.execute(
          `INSERT INTO user_profiles (user_id, date_of_birth) VALUES (?, ?) ON DUPLICATE KEY UPDATE date_of_birth = VALUES(date_of_birth)`,
          [userId, dateOfBirth]
        );
      } catch (_) {}
    }

    await appendKycHistory({
      kycRecordId: record.id,
      userId,
      action: `PAN_${panStatus.toUpperCase()}`,
      previousStatus: record.pan_verification_status || 'not_started',
      newStatus: panStatus,
      remarks: providerMessage
    });

    if (panStatus === 'failed') {
      return res.status(400).json({
        success: false,
        message: providerMessage,
        data: {
          pan_verified: false,
          pan_masked: maskedPan,
          verification_status: 'failed',
          code: providerResult.code || 'PAN_VERIFICATION_FAILED'
        }
      });
    }

    return res.status(200).json({
      success: true,
      message: panStatus === 'verified'
        ? 'PAN Card verified successfully via authorized provider.'
        : `PAN saved as Pending (${providerMessage})`,
      data: {
        pan_verified: panStatus === 'verified',
        pan_masked: maskedPan,
        full_name: fullName.trim(),
        verification_status: panStatus,
        provider_unavailable: panStatus === 'pending',
        provider_code: providerResult.code || null,
        provider_message: providerMessage,
        provider_name: providerResult.data?.full_name || providerResult.data?.name || null,
        completion_percentage: completionPct,
        next_step: 2
      }
    });
  } catch (error) {
    console.error('Initiate PAN Verification Error:', error.message);
    return res.status(500).json({ success: false, message: 'Internal server error validating PAN.' });
  }
};

exports.verifyPanOtp = async (req, res) => {
  const userId = getAuthenticatedUserId(req, res);
  if (!userId) return;
  return res.status(400).json({
    success: false,
    message: 'PAN verification uses live provider API at POST /api/v1/kyc/pan/verify. Offline OTP codes are disabled.'
  });
};

exports.resendPanOtp = async (req, res) => {
  const userId = getAuthenticatedUserId(req, res);
  if (!userId) return;
  return res.status(400).json({
    success: false,
    message: 'PAN verification uses live provider API at POST /api/v1/kyc/pan/verify.'
  });
};

// POST /api/v1/kyc/aadhaar/verify
// ==========================================================================
exports.initiateAadhaarVerification = async (req, res) => {
  try {
    const userId = getAuthenticatedUserId(req, res);
    if (!userId) return;
    const { aadhaarNumber, consent } = req.body;

    if (!(consent === true || consent === 'true' || consent === 1)) {
      return res.status(400).json({
        success: false,
        message: 'Explicit UIDAI Aadhaar consent must be accepted before initiating OTP verification.'
      });
    }

    if (!aadhaarNumber || typeof aadhaarNumber !== 'string') {
      return res.status(400).json({ success: false, message: 'Aadhaar Number is required.' });
    }

    const cleanAadhaar = aadhaarNumber.replace(/\D/g, '');
    if (cleanAadhaar.length !== 12) {
      return res.status(400).json({
        success: false,
        message: 'Invalid Aadhaar Number. Aadhaar must be exactly 12 numeric digits.'
      });
    }

    const existingSession = kycMemoryStore.aadhaarSessions.get(userId);
    const now = Date.now();
    if (existingSession && existingSession.lastSentAt && (now - existingSession.lastSentAt) < 30000) {
      const wait = Math.ceil((30000 - (now - existingSession.lastSentAt)) / 1000);
      return res.status(429).json({
        success: false,
        message: `Please wait ${wait} seconds before requesting another Aadhaar OTP.`
      });
    }

    const record = await ensureDraftKycRecord(userId);
    const maskedAadhaar = maskAadhaar(cleanAadhaar);
    const encryptedAadhaar = encryptSensitive(cleanAadhaar);

    const providerResult = await zuelpayService.generateAadhaarOtp({ aadhaarNumber: cleanAadhaar });

    let aadhaarStatus = 'pending';
    let clientId = '';
    let providerMessage = providerResult.message || 'Aadhaar OTP request processed.';

    if (providerResult.ok) {
      clientId = String(providerResult.data?.client_id || providerResult.data?.clientId || providerResult.data?.reference_id || '');
      aadhaarStatus = 'pending';
      providerMessage = providerResult.message || 'Aadhaar OTP generated via authorized UIDAI provider.';
    } else if (isProviderUnavailableCode(providerResult.code)) {
      aadhaarStatus = 'pending';
      providerMessage = providerResult.message || 'Aadhaar verification provider unavailable. Status saved as Pending.';
    } else {
      aadhaarStatus = 'failed';
      providerMessage = providerResult.message || 'Unable to generate Aadhaar OTP.';
    }

    const expiresAt = now + 10 * 60 * 1000;
    kycMemoryStore.aadhaarSessions.set(userId, {
      aadhaarEncrypted: encryptedAadhaar,
      maskedAadhaar,
      clientId,
      expiresAt,
      attempts: 0,
      lastSentAt: now
    });

    await db.execute(
      `UPDATE kyc_records
       SET aadhaar_number = ?,
           aadhaar_encrypted = ?,
           aadhaar_client_id = ?,
           aadhaar_consent_accepted = 1,
           aadhaar_consent_at = NOW(),
           aadhaar_verification_status = ?,
           aadhaar_provider_message = ?,
           verification_status = IF(verification_status = 'verified', 'verified', 'in_progress'),
           kyc_step = GREATEST(IFNULL(kyc_step, 1), 2)
       WHERE id = ?`,
      [maskedAadhaar, encryptedAadhaar, clientId || null, aadhaarStatus, providerMessage.slice(0, 255), record.id]
    );

    await appendKycHistory({
      kycRecordId: record.id,
      userId,
      action: providerResult.ok ? 'AADHAAR_OTP_SENT' : `AADHAAR_${aadhaarStatus.toUpperCase()}`,
      previousStatus: record.aadhaar_verification_status || 'not_started',
      newStatus: aadhaarStatus,
      remarks: providerMessage
    });

    if (aadhaarStatus === 'failed') {
      return res.status(400).json({
        success: false,
        message: providerMessage,
        data: {
          aadhaar_masked: maskedAadhaar,
          verification_status: 'failed',
          code: providerResult.code || 'AADHAAR_OTP_FAILED'
        }
      });
    }

    return res.status(200).json({
      success: true,
      message: providerResult.ok
        ? 'UIDAI verification OTP sent to your Aadhaar-linked mobile number.'
        : `Aadhaar verification saved as Pending (${providerMessage})`,
      data: {
        aadhaar_masked: maskedAadhaar,
        client_id: clientId || null,
        otp_dispatched: Boolean(providerResult.ok),
        verification_status: 'pending',
        provider_unavailable: !providerResult.ok,
        provider_code: providerResult.code || null,
        provider_message: providerMessage,
        expires_in_seconds: 600,
        resend_cooldown_seconds: 30
      }
    });
  } catch (error) {
    console.error('Initiate Aadhaar Verification Error:', error.message);
    return res.status(500).json({ success: false, message: 'Internal server error initiating Aadhaar verification.' });
  }
};

// POST /api/v1/kyc/aadhaar/verify-otp
// ==========================================================================
exports.verifyAadhaarOtp = async (req, res) => {
  try {
    const userId = getAuthenticatedUserId(req, res);
    if (!userId) return;
    const { otp, clientId: bodyClientId } = req.body;

    if (!otp || typeof otp !== 'string' || !/^\d{6}$/.test(otp.trim())) {
      return res.status(400).json({ success: false, message: 'Please enter a valid 6-digit numeric Aadhaar OTP code.' });
    }
    const cleanOtp = otp.trim();

    const record = await ensureDraftKycRecord(userId);
    const session = kycMemoryStore.aadhaarSessions.get(userId);
    const now = Date.now();

    if (session && session.expiresAt && now > session.expiresAt) {
      return res.status(400).json({ success: false, message: 'Aadhaar OTP has expired. Please request a new OTP.' });
    }
    if (session && session.attempts >= 5) {
      return res.status(400).json({ success: false, message: 'Maximum OTP attempts exceeded. Please request a new Aadhaar OTP.' });
    }

    const clientId = String(bodyClientId || session?.clientId || record.aadhaar_client_id || '').trim();
    const encryptedAadhaar = session?.aadhaarEncrypted || record.aadhaar_encrypted;
    const plainAadhaar = decryptSensitive(encryptedAadhaar);
    const maskedAadhaar = session?.maskedAadhaar || record.aadhaar_number || 'XXXX-XXXX-XXXX';

    if (!plainAadhaar || !clientId) {
      return res.status(400).json({
        success: false,
        message: 'No active Aadhaar OTP session found. Please generate Aadhaar OTP with consent first.'
      });
    }

    const providerResult = await zuelpayService.verifyAadhaarOtp({
      aadhaarNumber: plainAadhaar,
      clientId,
      otp: cleanOtp
    });

    if (providerResult.ok) {
      const providerRef = String(providerResult.data?.reference_id || providerResult.data?.client_id || clientId);
      const msg = providerResult.message || 'Aadhaar verified successfully via authorized UIDAI provider.';
      const completionPct = computeCompletionPercentage({ ...record, aadhaar_verification_status: 'verified', aadhaar_number: maskedAadhaar });

      await db.execute(
        `UPDATE kyc_records
         SET aadhaar_number = ?,
             aadhaar_verification_status = 'verified',
             aadhaar_provider_ref = ?,
             aadhaar_provider_message = ?,
             aadhaar_verified_at = NOW(),
             completion_percentage = ?,
             kyc_step = GREATEST(IFNULL(kyc_step, 2), 3)
         WHERE id = ?`,
        [maskedAadhaar, providerRef, msg.slice(0, 255), completionPct, record.id]
      );

      kycMemoryStore.aadhaarSessions.delete(userId);

      await appendKycHistory({
        kycRecordId: record.id,
        userId,
        action: 'AADHAAR_VERIFIED',
        previousStatus: record.aadhaar_verification_status || 'pending',
        newStatus: 'verified',
        remarks: msg
      });

      return res.status(200).json({
        success: true,
        message: msg,
        data: {
          aadhaar_verified: true,
          aadhaar_masked: maskedAadhaar,
          verification_status: 'verified',
          verified_at: new Date().toISOString(),
          completion_percentage: completionPct,
          next_step: 3
        }
      });
    }

    if (isProviderUnavailableCode(providerResult.code)) {
      const msg = providerResult.message || 'Aadhaar verification provider unavailable.';
      await db.execute(
        `UPDATE kyc_records SET aadhaar_verification_status = 'pending', aadhaar_provider_message = ? WHERE id = ?`,
        [msg.slice(0, 255), record.id]
      );
      await appendKycHistory({
        kycRecordId: record.id,
        userId,
        action: 'AADHAAR_PENDING',
        previousStatus: record.aadhaar_verification_status || 'pending',
        newStatus: 'pending',
        remarks: msg
      });
      return res.status(503).json({
        success: false,
        message: msg,
        data: {
          aadhaar_verified: false,
          verification_status: 'pending',
          provider_unavailable: true,
          code: providerResult.code
        }
      });
    }

    const newAttempts = (session?.attempts || 0) + 1;
    if (session) session.attempts = newAttempts;
    const statusAfterAttempt = newAttempts >= 5 ? 'failed' : 'pending';
    const failMsg = providerResult.message || 'Invalid or rejected Aadhaar OTP.';

    await db.execute(
      `UPDATE kyc_records SET aadhaar_verification_status = ?, aadhaar_provider_message = ? WHERE id = ?`,
      [statusAfterAttempt, failMsg.slice(0, 255), record.id]
    );
    await appendKycHistory({
      kycRecordId: record.id,
      userId,
      action: statusAfterAttempt === 'failed' ? 'AADHAAR_FAILED' : 'AADHAAR_OTP_REJECTED',
      previousStatus: record.aadhaar_verification_status || 'pending',
      newStatus: statusAfterAttempt,
      remarks: failMsg
    });

    return res.status(400).json({
      success: false,
      message: `${failMsg}${newAttempts < 5 ? ` (${5 - newAttempts} attempts remaining)` : ''}`,
      data: {
        aadhaar_verified: false,
        verification_status: statusAfterAttempt,
        attempts_remaining: Math.max(0, 5 - newAttempts)
      }
    });
  } catch (error) {
    console.error('Verify Aadhaar OTP Error:', error.message);
    return res.status(500).json({ success: false, message: 'Internal server error verifying Aadhaar OTP.' });
  }
};

// POST /api/v1/kyc/aadhaar/resend-otp
// ==========================================================================
exports.resendAadhaarOtp = async (req, res) => {
  try {
    const userId = getAuthenticatedUserId(req, res);
    if (!userId) return;
    const record = await ensureDraftKycRecord(userId);
    const session = kycMemoryStore.aadhaarSessions.get(userId);

    const now = Date.now();
    if (session && session.lastSentAt && (now - session.lastSentAt) < 30000) {
      const wait = Math.ceil((30000 - (now - session.lastSentAt)) / 1000);
      return res.status(429).json({ success: false, message: `Please wait ${wait} seconds before requesting a new OTP.` });
    }

    const encryptedAadhaar = session?.aadhaarEncrypted || record.aadhaar_encrypted;
    const plainAadhaar = decryptSensitive(encryptedAadhaar);
    if (!plainAadhaar) {
      return res.status(400).json({ success: false, message: 'Please submit Aadhaar number with consent first.' });
    }

    const providerResult = await zuelpayService.generateAadhaarOtp({ aadhaarNumber: plainAadhaar });
    const maskedAadhaar = session?.maskedAadhaar || record.aadhaar_number || maskAadhaar(plainAadhaar);

    if (providerResult.ok) {
      const clientId = String(providerResult.data?.client_id || providerResult.data?.clientId || '');
      kycMemoryStore.aadhaarSessions.set(userId, {
        aadhaarEncrypted: encryptedAadhaar,
        maskedAadhaar,
        clientId,
        expiresAt: now + 10 * 60 * 1000,
        attempts: 0,
        lastSentAt: now
      });
      await db.execute(
        `UPDATE kyc_records SET aadhaar_client_id = ?, aadhaar_verification_status = 'pending', aadhaar_provider_message = ? WHERE id = ?`,
        [clientId || null, (providerResult.message || 'OTP resent via UIDAI provider.').slice(0, 255), record.id]
      );
      return res.status(200).json({
        success: true,
        message: 'New Aadhaar OTP dispatched via authorized UIDAI provider.',
        data: {
          client_id: clientId || null,
          aadhaar_masked: maskedAadhaar,
          expires_in_seconds: 600,
          resend_cooldown_seconds: 30
        }
      });
    }

    if (isProviderUnavailableCode(providerResult.code)) {
      return res.status(200).json({
        success: false,
        message: providerResult.message || 'Aadhaar verification provider unavailable.',
        data: {
          verification_status: 'pending',
          provider_unavailable: true,
          code: providerResult.code
        }
      });
    }

    return res.status(400).json({
      success: false,
      message: providerResult.message || 'Failed to resend Aadhaar OTP.'
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Failed to resend Aadhaar OTP.' });
  }
};

// ==========================================================================
// 16. STEP 3 - SUBMIT PROFILE & NOMINEE DETAILS (PhonePe Wallet Details)
// POST /api/v1/kyc/details
// ==========================================================================
exports.submitKycDetails = async (req, res) => {
  try {
    const userId = getAuthenticatedUserId(req, res);
    if (!userId) return;
    const {
      parentRelation = 'Father',
      parentName = '',
      maritalStatus = 'Single',
      occupationType = 'Salaried',
      annualIncome = '1 to 5 Lakhs',
      nomineeRelation = '',
      nomineeName = '',
      nomineeDob = null,
      hasDisability = 'No',
      isTaxResidentIndia = true,
      isPep = false,
      otpEkycDeclaration = true
    } = req.body;

    // Check PAN & Aadhaar verified first
    let isPanVerified = false;
    let isAadhaarVerified = false;
    try {
      const [records] = await db.execute(
        `SELECT pan_verification_status, aadhaar_verification_status FROM kyc_records WHERE user_id = ? ORDER BY id DESC LIMIT 1`,
        [userId]
      );
      if (records && records.length > 0) {
        isPanVerified = records[0].pan_verification_status === 'Verified';
        isAadhaarVerified = records[0].aadhaar_verification_status === 'Verified';
      }
    } catch (_) { }

    if (!isPanVerified || !isAadhaarVerified) {
      return res.status(400).json({
        success: false,
        message: 'Sequential Verification Enforced: Please complete PAN and Aadhaar OTP verification before submitting profile details.'
      });
    }

    if (!parentRelation) {
      return res.status(400).json({ success: false, message: 'Parent details are required.' });
    }
    if (!maritalStatus) {
      return res.status(400).json({ success: false, message: 'Marital status is required.' });
    }
    if (!occupationType) {
      return res.status(400).json({ success: false, message: 'Occupation type is required.' });
    }
    if (!annualIncome) {
      return res.status(400).json({ success: false, message: 'Annual income range is required.' });
    }

    if (!isTaxResidentIndia || isPep || !otpEkycDeclaration) {
      return res.status(400).json({
        success: false,
        message: 'Please accept all standard regulatory declarations to proceed with KYC activation.'
      });
    }

    const cleanNomineeDob = nomineeDob ? new Date(nomineeDob).toISOString().split('T')[0] : null;

    // Update kyc_records with regulatory declarations ONLY (do not forge verified KYC)
    try {
      const record = await ensureDraftKycRecord(userId);
      const completionPct = computeCompletionPercentage({ ...record, personal_details_status: 'verified' });
      await db.execute(
        `UPDATE kyc_records
         SET parent_relation = ?,
             parent_name = ?,
             marital_status = ?,
             occupation_type = ?,
             annual_income = ?,
             nominee_relation = ?,
             nominee_name = ?,
             nominee_dob = ?,
             has_disability = ?,
             is_tax_resident_india = ?,
             is_pep = ?,
             otp_ekyc_declaration = ?,
             personal_details_status = 'verified',
             completion_percentage = ?,
             kyc_step = GREATEST(IFNULL(kyc_step, 3), 4)
         WHERE id = ?`,
        [
          parentRelation,
          parentName.trim(),
          maritalStatus,
          occupationType,
          annualIncome,
          nomineeRelation || null,
          nomineeName ? nomineeName.trim() : null,
          cleanNomineeDob,
          hasDisability || 'No',
          isTaxResidentIndia ? 1 : 0,
          isPep ? 1 : 0,
          otpEkycDeclaration ? 1 : 0,
          completionPct,
          record.id
        ]
      );
    } catch (dbErr) {
      console.warn('[KYC] DB update warning on submitDetails:', dbErr.message);
    }

    return res.status(200).json({
      success: true,
      message: 'Regulatory and nominee details saved. Complete Bank Account verification and final submission to activate Full KYC.',
      data: {
        kyc_status: 'in_progress',
        next_step: 4,
        wallet_ready: false,
        current_limit: 100000.00
      }
    });
  } catch (error) {
    console.error('Submit KYC Details Error:', error.message);
    return res.status(500).json({ success: false, message: 'Internal server error submitting KYC details.' });
  }
};

// ==========================================================================
// 17. UPGRADE WALLET LIMIT (₹1 Lakh vs ₹2 Lakh Comparison Choice)
// POST /api/v1/kyc/wallet/upgrade-limit
// ==========================================================================
exports.upgradeWalletLimit = async (req, res) => {
  try {
    const userId = getAuthenticatedUserId(req, res);
    if (!userId) return;
    const { tier = 'HIGHER_LIMITS' } = req.body;

    const isHigher = tier === 'HIGHER_LIMITS';
    const walletLimit = isHigher ? 200000.00 : 100000.00;
    const yearlyLimit = isHigher ? 0.00 : 200000.00; // 0 = No Limit
    const walletTier = isHigher ? 'HIGHER_LIMITS' : 'STANDARD';

    try {
      await db.execute(
        `UPDATE kyc_records
         SET wallet_limit = ?,
             wallet_yearly_limit = ?,
             wallet_tier = ?,
             kyc_step = 5
         WHERE user_id = ? ORDER BY id DESC LIMIT 1`,
        [walletLimit, yearlyLimit, walletTier, userId]
      );
    } catch (_) { }

    // Send notification
    try {
      const NotificationService = require('../services/notificationService');
      await NotificationService.notify({
        userId,
        title: isHigher ? 'Wallet Upgraded to Higher Limits (₹2 Lakh)' : 'Wallet Activated (₹1 Lakh Limit)',
        message: isHigher
          ? 'Your ApnaPay wallet has been upgraded with lifetime validity, ₹2 Lakh balance limit, and unlimited yearly top-up.'
          : 'Your ApnaPay wallet is activated with ₹1 Lakh balance limit and ₹2 Lakh yearly top-up limit.',
        category: 'wallet',
        type: 'success'
      });
    } catch (_) { }

    return res.status(200).json({
      success: true,
      message: isHigher ? 'Wallet upgraded to Higher Limits (₹2 Lakh) successfully!' : 'Wallet activated with standard limit.',
      data: {
        wallet_tier: walletTier,
        wallet_limit: walletLimit,
        wallet_yearly_limit: yearlyLimit,
        next_step: 5
      }
    });
  } catch (error) {
    console.error('Upgrade Wallet Limit Error:', error.message);
    return res.status(500).json({ success: false, message: 'Internal server error upgrading wallet limit.' });
  }
};

// ==========================================================================
// 18. DEMO RESET KYC (Allows easily testing full flow multiple times)
// POST /api/v1/kyc/reset-demo
// ==========================================================================
exports.resetKycDemo = async (req, res) => {
  try {
    const userId = getAuthenticatedUserId(req, res);
    if (!userId) return;
    try {
      await db.execute('DELETE FROM kyc_records WHERE user_id = ?', [userId]);
      await db.execute("DELETE FROM otp_verifications WHERE user_id = ? AND purpose IN ('kyc_pan_verification', 'kyc_aadhaar_verification')", [userId]);
    } catch (_) { }

    kycMemoryStore.panSessions.delete(userId);
    kycMemoryStore.aadhaarSessions.delete(userId);

    return res.status(200).json({
      success: true,
      message: 'KYC status reset to unverified state for demo testing.'
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: 'Failed to reset KYC demo state.' });
  }
};

// ==========================================================================
// 19. STEP 4 - VERIFY BANK ACCOUNT (Live ZuelPay / Penny-Drop Verification)
// POST /api/v1/kyc/bank/verify
// ==========================================================================
exports.verifyBankAccountKyc = async (req, res) => {
  try {
    const userId = getAuthenticatedUserId(req, res);
    if (!userId) return;

    const { accountHolderName, bankName, accountNumber, ifscCode } = req.body;
    const cleanHolder = String(accountHolderName || '').trim();
    const cleanBank = String(bankName || '').trim();
    const cleanAcc = String(accountNumber || '').replace(/\D/g, '');
    const cleanIfsc = String(ifscCode || '').trim().toUpperCase();

    if (cleanHolder.length < 2) {
      return res.status(400).json({ success: false, message: 'Account Holder Name is required.' });
    }
    if (cleanBank.length < 2) {
      return res.status(400).json({ success: false, message: 'Bank Name is required.' });
    }
    if (cleanAcc.length < 9 || cleanAcc.length > 18) {
      return res.status(400).json({ success: false, message: 'Account Number must be between 9 and 18 numeric digits.' });
    }
    if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(cleanIfsc)) {
      return res.status(400).json({
        success: false,
        message: 'Invalid IFSC format. Expected 11 characters (e.g. HDFC0001234).'
      });
    }

    const record = await ensureDraftKycRecord(userId);
    const maskedAcc = maskBankAccount(cleanAcc);
    const encryptedAcc = encryptSensitive(cleanAcc);

    const providerResult = await zuelpayService.verifyBankAccount({
      accountNumber: cleanAcc,
      ifsc: cleanIfsc
    });

    let bankStatus = 'failed';
    let providerMessage = providerResult.message || 'Bank verification response received.';
    let providerRef = null;

    if (providerResult.ok) {
      bankStatus = 'verified';
      providerRef = String(providerResult.data?.reference_id || providerResult.data?.utr || providerResult.data?.client_id || '');
      providerMessage = providerResult.message || 'Bank account verified via authorized provider.';
    } else if (isProviderUnavailableCode(providerResult.code)) {
      bankStatus = 'pending';
      providerMessage = providerResult.message || 'Bank verification provider temporarily unavailable. Saved as Pending.';
    } else {
      bankStatus = 'failed';
      providerMessage = providerResult.message || 'Bank account verification failed.';
    }

    const completionPct = computeCompletionPercentage({
      ...record,
      bank_verification_status: bankStatus,
      bank_account_masked: maskedAcc
    });

    await db.execute(
      `UPDATE kyc_records
       SET bank_account_holder = ?,
           bank_name = ?,
           bank_account_masked = ?,
           bank_account_encrypted = ?,
           bank_ifsc = ?,
           bank_verification_status = ?,
           bank_provider_ref = ?,
           bank_provider_message = ?,
           bank_verified_at = ?,
           completion_percentage = ?,
           verification_status = IF(verification_status = 'verified', 'verified', ?),
           kyc_step = GREATEST(IFNULL(kyc_step, 1), 5)
       WHERE id = ?`,
      [
        cleanHolder,
        cleanBank,
        maskedAcc,
        encryptedAcc,
        cleanIfsc,
        bankStatus,
        providerRef,
        providerMessage.slice(0, 255),
        bankStatus === 'verified' ? new Date() : null,
        completionPct,
        bankStatus === 'failed' ? 'failed' : 'in_progress',
        record.id
      ]
    );

    await appendKycHistory({
      kycRecordId: record.id,
      userId,
      action: `BANK_${bankStatus.toUpperCase()}`,
      previousStatus: record.bank_verification_status || 'not_started',
      newStatus: bankStatus,
      remarks: providerMessage
    });

    if (bankStatus === 'failed') {
      return res.status(400).json({
        success: false,
        message: providerMessage,
        data: {
          bank_verified: false,
          bank_account_masked: maskedAcc,
          bank_ifsc: cleanIfsc,
          verification_status: 'failed',
          code: providerResult.code || 'BANK_VERIFICATION_FAILED'
        }
      });
    }

    return res.status(200).json({
      success: true,
      message: bankStatus === 'verified'
        ? 'Bank account verified successfully via authorized provider.'
        : `Bank account saved as Pending (${providerMessage})`,
      data: {
        bank_verified: bankStatus === 'verified',
        bank_account_holder: cleanHolder,
        bank_name: cleanBank,
        bank_account_masked: maskedAcc,
        bank_ifsc: cleanIfsc,
        verification_status: bankStatus,
        provider_unavailable: bankStatus === 'pending',
        provider_code: providerResult.code || null,
        provider_message: providerMessage,
        beneficiary_name: providerResult.data?.full_name || providerResult.data?.account_holder_name || cleanHolder,
        completion_percentage: completionPct,
        next_step: 5
      }
    });
  } catch (error) {
    console.error('Bank Verification KYC Error:', error.message);
    return res.status(500).json({ success: false, message: 'Internal server error verifying bank account.' });
  }
};

// ==========================================================================
// 20. FETCH AUTHENTICATED CUSTOMER KYC VERIFICATION HISTORY
// GET /api/v1/kyc/history
// ==========================================================================
exports.getMyKycHistory = async (req, res) => {
  try {
    const userId = getAuthenticatedUserId(req, res);
    if (!userId) return;
    await ensureUnifiedKycSchema();
    const [rows] = await db.execute(
      `SELECT id, kyc_record_id, action, action AS action_type, previous_status, new_status,
              IF(admin_id IS NULL, 'customer', 'admin') AS actor_type, remarks, created_at
       FROM kyc_history
       WHERE user_id = ?
       ORDER BY id DESC
       LIMIT 50`,
      [userId]
    );
    return res.status(200).json({
      success: true,
      data: { history: rows || [] }
    });
  } catch (error) {
    console.error('Get KYC History Error:', error.message);
    return res.status(500).json({ success: false, message: 'Failed to load KYC history.' });
  }
};

module.exports.kycMemoryStore = kycMemoryStore;
