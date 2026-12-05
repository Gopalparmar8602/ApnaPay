const express = require('express');
const rateLimit = require('express-rate-limit');
const router = express.Router();
const authMiddleware = require('../middleware/authMiddleware');
const digigoldController = require('../controllers/digigoldController');

const dgLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many Digital Gold requests. Please try again in a minute.' }
});

router.use(authMiddleware);

router.get('/market-rates', digigoldController.getMarketRates);
router.get('/market-history', digigoldController.getMarketHistory);
router.get('/sync-status', digigoldController.getSyncStatus);
router.post('/sync', dgLimiter, digigoldController.syncMarketRates);

router.get('/live-rate', digigoldController.getLiveRate);
router.get('/account', digigoldController.getMyAccount);
router.post('/register', dgLimiter, digigoldController.registerCustomer);
router.post('/calculate', dgLimiter, digigoldController.calculateRate);
router.post('/buy', dgLimiter, digigoldController.buyGold);
router.post('/add-bank', dgLimiter, digigoldController.addBankAccount);
router.post('/sell', dgLimiter, digigoldController.sellGold);

module.exports = router;
