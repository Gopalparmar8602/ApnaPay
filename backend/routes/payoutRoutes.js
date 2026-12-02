const express = require('express');
const rateLimit = require('express-rate-limit');
const router = express.Router();
const authMiddleware = require('../middleware/authMiddleware');
const payoutController = require('../controllers/payoutController');

const payoutLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many payout requests. Please wait a minute before trying again.'
  }
});

router.use(authMiddleware);

router.post('/upi', payoutLimiter, payoutController.initiateUpiPayout);
router.get('/upi/status', payoutController.checkUpiStatus);
router.post('/bank', payoutLimiter, payoutController.initiateBankPayout);
router.get('/bank/status', payoutController.checkBankStatus);
router.get('/history', payoutController.getPayoutHistory);

module.exports = router;
