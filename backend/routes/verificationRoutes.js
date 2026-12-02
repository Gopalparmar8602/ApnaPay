const express = require('express');
const rateLimit = require('express-rate-limit');
const router = express.Router();
const authMiddleware = require('../middleware/authMiddleware');
const verifyCtrl = require('../controllers/verificationController');

const verifyLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many verification requests. Please wait a minute.' }
});

router.use(authMiddleware, verifyLimiter);

router.post('/pan', verifyCtrl.verifyPan);
router.post('/voter', verifyCtrl.verifyVoter);
router.post('/aadhaar-otp', verifyCtrl.generateAadhaarOtp);
router.post('/aadhaar-verify', verifyCtrl.verifyAadhaarOtp);
router.post('/upi', verifyCtrl.verifyUpi);
router.post('/bank', verifyCtrl.verifyBank);
router.post('/license', verifyCtrl.verifyLicense);
router.post('/passport', verifyCtrl.verifyPassport);
router.post('/gstin', verifyCtrl.verifyGstin);
router.post('/fastag', verifyCtrl.verifyFastag);
router.post('/fund-request', verifyCtrl.submitFundRequest);

module.exports = router;
