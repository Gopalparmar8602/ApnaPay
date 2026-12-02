const express = require('express');
const rateLimit = require('express-rate-limit');
const router = express.Router();
const authMiddleware = require('../middleware/authMiddleware');
const ccController = require('../controllers/creditCardServicesController');

const payLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many credit card requests. Please wait a minute.' }
});

router.use(authMiddleware);

// Credit Card Bill API
router.get('/billers', ccController.getBillers);
router.post('/fetch-bill', ccController.fetchBill);
router.post('/pay-bill', payLimiter, ccController.payBill);

// Credit Card to Bank API
router.post('/to-bank/create-link', payLimiter, ccController.createPaymentLink);
router.post('/to-bank/payout', payLimiter, ccController.payoutToBank);
router.get('/to-bank/balance', ccController.getCreditToBankBalance);
router.get('/to-bank/status', ccController.getCreditToBankStatus);

router.get('/orders', ccController.getOrders);

module.exports = router;
