const express = require('express');
const rateLimit = require('express-rate-limit');
const router = express.Router();
const authMiddleware = require('../middleware/authMiddleware');

const {
  getPrefill,
  checkCreditScore,
  getHistory,
  getReportById
} = require('../controllers/creditScoreController');

const creditRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    success: false,
    message: 'Too many credit score requests. Please wait a minute before trying again.'
  }
});

router.use(authMiddleware);

router.get('/prefill', getPrefill);
router.post('/check', creditRateLimiter, checkCreditScore);
router.get('/history', getHistory);
router.get('/reports/:id', getReportById);

module.exports = router;
