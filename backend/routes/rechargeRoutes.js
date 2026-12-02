const express = require("express");
const rateLimit = require("express-rate-limit");
const router = express.Router();
const authMiddleware = require("../middleware/authMiddleware");

const {
    getCircles,
    getOperators,
    detectOperator,
    getOperatorById,
    getPlans,
    getPlanById,
    getZuelpayBalance,
    createRecharge,
    getRechargeById,
    getUserRecharges,
    updateRechargeStatus,
    createRazorpayOrder,
    verifyRazorpayRecharge,
    handleZuelpayWebhook
} = require("../controllers/rechargeController");

const rechargeRateLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 15,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
        success: false,
        message: "Too many recharge requests. Please wait a minute before trying again."
    }
});

// Circles & Operators
router.get("/circles", getCircles);
router.get("/operators", getOperators);
router.get("/operators/:id", getOperatorById);
router.post("/operator-lookup", authMiddleware, rechargeRateLimiter, detectOperator);

// Recharge Plans (supports GET & POST for live ZuelPay lookup + local catalog fallback)
router.get("/plans", getPlans);
router.post("/live-plans", authMiddleware, getPlans);
router.get("/plans/:id", getPlanById);

// ZuelPay Merchant Balance Check (Protected)
router.get("/zuelpay/balance", authMiddleware, getZuelpayBalance);

// ZuelPay Async Callback Webhook (Checksum-verified)
router.post("/zuelpay/webhook", handleZuelpayWebhook);

// Create & Execute Recharge (Protected + Rate Limited)
router.post("/payment", authMiddleware, rechargeRateLimiter, createRecharge);
router.post("/create", authMiddleware, rechargeRateLimiter, createRecharge);
router.post("/razorpay/create-order", authMiddleware, rechargeRateLimiter, createRazorpayOrder);
router.post("/razorpay/verify", authMiddleware, verifyRazorpayRecharge);

// User Recharge History (Protected / Params supported)
router.get("/history", authMiddleware, getUserRecharges);
router.get("/user/:userId", getUserRecharges);

// Admin Overview & Aggregated Analytics (Module 10)
const adminOps = require("../controllers/adminOperationsController");
router.get("/admin/overview", adminOps.getRechargeOverview);

// Recharge Details (supports read-only status check)
router.get("/:id", authMiddleware, getRechargeById);

// Update Status (Testing only)
router.put("/:id/status", updateRechargeStatus);

module.exports = router;
