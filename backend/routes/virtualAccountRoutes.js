const express = require('express');
const rateLimit = require('express-rate-limit');
const router = express.Router();
const authMiddleware = require('../middleware/authMiddleware');
const vaController = require('../controllers/virtualAccountController');

const vaLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many requests. Please wait a minute.' }
});

router.use(authMiddleware);

router.get('/me', vaController.getMyVirtualDetails);
router.post('/upi-deeplink', vaLimiter, vaController.createUpiDeeplink);
router.post('/bank-account', vaLimiter, vaController.generateVirtualBankAccount);
router.post('/verify-utr', vaLimiter, vaController.verifyAndCreditUtr);
router.post('/upi-order', vaLimiter, vaController.createUpiCollectionOrder);
router.post('/upi-link', vaLimiter, vaController.createUpiIntentLink);
router.get('/collection-status', vaController.checkCollectionStatus);

module.exports = router;
