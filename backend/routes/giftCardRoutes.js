const express = require('express');
const rateLimit = require('express-rate-limit');
const router = express.Router();
const authMiddleware = require('../middleware/authMiddleware');
const giftCardController = require('../controllers/giftCardController');

const buyLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many gift card requests. Please wait a minute.'
  }
});

router.get('/categories', giftCardController.getCategories);
router.get('/brands', giftCardController.getBrands);
router.post('/buy', authMiddleware, buyLimiter, giftCardController.buyGiftCard);
router.get('/orders', authMiddleware, giftCardController.getOrders);

module.exports = router;
