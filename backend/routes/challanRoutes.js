const express = require('express');
const rateLimit = require('express-rate-limit');
const router = express.Router();
const authMiddleware = require('../middleware/authMiddleware');
const challanController = require('../controllers/challanController');

const challanLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many requests. Please try again in a minute.' }
});

router.use(authMiddleware);

router.post('/rc-details', challanLimiter, challanController.getRcDetails);
router.post('/fetch', challanLimiter, challanController.fetchChallans);
router.post('/pay', challanLimiter, challanController.payChallan);
router.get('/orders', challanController.getOrders);

module.exports = router;
