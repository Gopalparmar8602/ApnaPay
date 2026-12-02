const db = require("../config/db");
const crypto = require("crypto");
const { verifyUserMpin } = require("../services/mpinService");
const razorpayService = require("../services/razorpayService");
const zuelpayService = require("../services/zuelpayService");
const NotificationService = require("../services/notificationService");

let rechargeSchemaInitialized = false;
let zuelOperatorsCache = { data: null, fetchedAt: 0 };
const ZUEL_OPERATORS_CACHE_TTL_MS = 15 * 60 * 1000;

async function addColumnIfMissing(table, colDef) {
    const colName = colDef.trim().split(/\s+/)[0];
    try {
        const [cols] = await db.execute(
            `SELECT COUNT(*) AS cnt
             FROM INFORMATION_SCHEMA.COLUMNS
             WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
            [table, colName]
        );
        if ((cols[0]?.cnt || 0) === 0) {
            await db.execute(`ALTER TABLE \`${table}\` ADD COLUMN ${colDef}`);
        }
    } catch (err) {
        console.warn(`[RechargeSchema] Column add warning (${table}.${colName}):`, err.message);
    }
}

async function ensureRechargeSchema() {
    if (rechargeSchemaInitialized) return;
    try {
        await db.execute(`
            CREATE TABLE IF NOT EXISTS recharge_operators (
              id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
              operator_name VARCHAR(120) NOT NULL,
              service_type VARCHAR(40) NOT NULL,
              operator_code VARCHAR(20) NULL,
              provider_id BIGINT UNSIGNED NULL,
              status VARCHAR(20) NOT NULL DEFAULT 'active'
            )
        `);
        await addColumnIfMissing("recharge_operators", "operator_code VARCHAR(20) NULL");

        const [ops] = await db.execute("SELECT id, operator_name, operator_code FROM recharge_operators");
        if (ops.length === 0) {
            await db.execute(`
                INSERT INTO recharge_operators (id, operator_name, service_type, operator_code, status)
                VALUES
                (1, 'Jio Prepaid', 'prepaid', 'RJP', 'active'),
                (2, 'Airtel Prepaid', 'prepaid', 'ATP', 'active'),
                (3, 'Vodafone Idea (Vi)', 'prepaid', 'IDP', 'active'),
                (4, 'BSNL Prepaid', 'prepaid', 'BGP', 'active'),
                (5, 'Tata Play DTH', 'dth', 'TTV', 'active'),
                (6, 'Airtel Digital TV', 'dth', 'ATV', 'active')
                ON DUPLICATE KEY UPDATE status = 'active'
            `);
        } else {
            for (const op of ops) {
                if (!op.operator_code) {
                    const mapped = zuelpayService.mapOperatorNameToCode(op.operator_name);
                    if (mapped) {
                        await db.execute("UPDATE recharge_operators SET operator_code = ? WHERE id = ?", [mapped, op.id]).catch(() => { });
                    }
                }
            }
        }

        await db.execute(`
            CREATE TABLE IF NOT EXISTS recharge_plans (
              id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
              operator_id BIGINT UNSIGNED NOT NULL,
              plan_name VARCHAR(150) NOT NULL,
              amount DECIMAL(19,4) NOT NULL,
              validity_days INT UNSIGNED NULL,
              benefits JSON NULL,
              status VARCHAR(20) NOT NULL DEFAULT 'active'
            )
        `);

        await db.execute(`
            CREATE TABLE IF NOT EXISTS recharge_orders (
              id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
              user_id BIGINT UNSIGNED NOT NULL,
              operator_id BIGINT UNSIGNED NOT NULL,
              plan_id BIGINT UNSIGNED NULL,
              mobile_number VARCHAR(20) NOT NULL,
              amount DECIMAL(19,4) NOT NULL,
              payment_id BIGINT UNSIGNED NULL,
              provider_reference VARCHAR(150) NULL,
              status VARCHAR(30) NOT NULL DEFAULT 'pending',
              created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
              updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
            )
        `);

        // Add tracking columns cleanly onto existing recharge_orders table
        await addColumnIfMissing("recharge_orders", "operator_code VARCHAR(20) NULL");
        await addColumnIfMissing("recharge_orders", "circle_name VARCHAR(100) NULL");
        await addColumnIfMissing("recharge_orders", "state_id VARCHAR(10) NULL");
        await addColumnIfMissing("recharge_orders", "agent_id VARCHAR(64) NULL");
        await addColumnIfMissing("recharge_orders", "utr_number VARCHAR(120) NULL");
        await addColumnIfMissing("recharge_orders", "failure_reason VARCHAR(255) NULL");
        await addColumnIfMissing("recharge_orders", "refund_status VARCHAR(30) NULL");
        await addColumnIfMissing("recharge_orders", "idempotency_key VARCHAR(120) NULL");
        await addColumnIfMissing("recharge_orders", "payment_source VARCHAR(50) NULL");
        await addColumnIfMissing("recharge_orders", "plan_summary VARCHAR(255) NULL");
        await addColumnIfMissing("recharge_orders", "transaction_id BIGINT UNSIGNED NULL");

        await db.execute(`
            CREATE TABLE IF NOT EXISTS recharge_webhook_events (
              id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
              event_key VARCHAR(150) NOT NULL UNIQUE,
              agent_id VARCHAR(64) NULL,
              tlid VARCHAR(120) NULL,
              status VARCHAR(30) NULL,
              signature_valid TINYINT(1) NOT NULL DEFAULT 0,
              payload LONGTEXT NULL,
              created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
        `);

        rechargeSchemaInitialized = true;
    } catch (err) {
        console.warn("[RechargeSchema] Init warning:", err.message);
    }
}

ensureRechargeSchema().catch(() => { });

function generateAgentId() {
    return ("ZLP" + Date.now() + crypto.randomBytes(3).toString("hex").toUpperCase()).slice(0, 26);
}

/**
 * Shared atomic refund helper (idempotent: prevents duplicate refunds using FOR UPDATE)
 */
async function refundRechargeOrder({ orderId, reason, utr = null, tlid = null }) {
    let conn;
    try {
        conn = await db.getConnection();
        await conn.beginTransaction();

        const [orders] = await conn.execute(
            `SELECT * FROM recharge_orders WHERE id = ? LIMIT 1 FOR UPDATE`,
            [orderId]
        );
        if (!orders.length) {
            await conn.rollback();
            return { refunded: false, refundStatus: null };
        }
        const order = orders[0];

        // Already refunded or finalized -> no-op
        if (order.refund_status === "refunded") {
            await conn.rollback();
            return { refunded: true, refundStatus: "REFUNDED", alreadyRefunded: true };
        }

        const cleanReason = String(reason || "Recharge failed at telecom operator").slice(0, 255);
        const amount = Number(order.amount || 0);
        let refundStatus = "not_applicable";
        let refundId = null;

        if (order.payment_source === "wallet" && amount > 0) {
            const [wRows] = await conn.execute(
                `SELECT id, available_balance FROM wallets WHERE user_id = ? LIMIT 1 FOR UPDATE`,
                [order.user_id]
            );
            if (wRows.length > 0) {
                const wallet = wRows[0];
                const newBal = Number((parseFloat(wallet.available_balance || 0) + amount).toFixed(2));
                await conn.execute(`UPDATE wallets SET available_balance = ? WHERE id = ?`, [newBal, wallet.id]);

                const refundRef = `RFRCH-${Date.now()}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
                const [refIns] = await conn.execute(
                    `INSERT INTO refunds (payment_id, amount, reason, provider_refund_reference, status)
                     VALUES (?, ?, ?, ?, 'completed')`,
                    [order.payment_id || null, amount, cleanReason, refundRef]
                );
                refundId = refIns.insertId;

                const [txIns] = await conn.execute(
                    `INSERT INTO transactions (user_id, payment_id, refund_id, transaction_type, amount, status, description)
                     VALUES (?, ?, ?, 'refund', ?, 'completed', ?)`,
                    [order.user_id, order.payment_id || null, refundId, amount, `Refund for failed recharge +91 ${order.mobile_number} (${order.agent_id || order.id})`]
                );

                const [ltIns] = await conn.execute(
                    `INSERT INTO ledger_transactions (reference_type, reference_id, transaction_type, status, description)
                     VALUES ('recharge_refund', ?, 'wallet_credit', 'completed', ?)`,
                    [txIns.insertId, `Auto-refund for failed recharge +91 ${order.mobile_number}`]
                );
                await conn.execute(
                    `INSERT INTO ledger_entries (ledger_transaction_id, wallet_id, entry_type, amount)
                     VALUES (?, ?, 'credit', ?)`,
                    [ltIns.insertId, wallet.id, amount]
                );
                refundStatus = "refunded";
            }
        } else if (order.payment_source === "razorpay" && amount > 0) {
            const refundRef = `RZRFR-${Date.now()}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
            await conn.execute(
                `INSERT INTO refunds (payment_id, amount, reason, provider_refund_reference, status)
                 VALUES (?, ?, ?, ?, 'initiated')`,
                [order.payment_id || null, amount, cleanReason, refundRef]
            );
            refundStatus = "refund_initiated";
        }

        await conn.execute(
            `UPDATE recharge_orders
             SET status = 'failed',
                 failure_reason = ?,
                 refund_status = ?,
                 provider_reference = COALESCE(?, provider_reference),
                 utr_number = COALESCE(?, utr_number)
             WHERE id = ?`,
            [cleanReason, refundStatus, tlid || null, utr || null, order.id]
        );

        if (order.transaction_id) {
            await conn.execute(
                `UPDATE transactions SET status = 'failed' WHERE id = ?`,
                [order.transaction_id]
            );
        }

        await conn.commit();

        NotificationService.notify({
            userId: order.user_id,
            title: "Mobile Recharge Failed",
            message:
                refundStatus === "refunded"
                    ? `Recharge of ₹${amount.toFixed(2)} for +91 ${order.mobile_number} failed (${cleanReason}). Amount has been refunded to your ApnaPay Wallet.`
                    : `Recharge of ₹${amount.toFixed(2)} for +91 ${order.mobile_number} failed (${cleanReason}).`,
            category: "payment",
            type: "error",
            referenceId: order.id,
            referenceType: "recharge"
        }).catch(() => { });

        return {
            refunded: refundStatus === "refunded",
            refundStatus: refundStatus.toUpperCase()
        };
    } catch (err) {
        if (conn) await conn.rollback().catch(() => { });
        console.error("[RechargeRefund] Error:", err);
        return { refunded: false, refundStatus: "REFUND_ERROR" };
    } finally {
        if (conn) conn.release();
    }
}

/**
 * Shared finalizer: executes ZuelPay validation + recharge and reconciles order/transactions/wallet safely
 */
async function executeAndFinalizeZuelpayRecharge({ orderId, operatorCode, operatorName, mobileNumber, amount, agentId }) {
    // 1. Optional pre-validation via ZuelPay (if provider rejects amount/plan cleanly, fail & refund without charging)
    const valRes = await zuelpayService.validateRecharge({
        operatorCode,
        number: mobileNumber,
        agentId,
        amount
    });
    if (!valRes.ok && !valRes.blockedByConfig && valRes.code === "RECHARGE_VALIDATION_FAILED") {
        const ref = await refundRechargeOrder({ orderId, reason: valRes.message });
        return {
            status: "failed",
            provider_reference: null,
            utr_number: null,
            message: valRes.message,
            refund_status: ref.refundStatus
        };
    }

    // 2. Hit ZuelPay Recharge Payment endpoint
    const exec = await zuelpayService.executeRecharge({
        operatorCode,
        number: mobileNumber,
        agentId,
        amount
    });

    if (exec.outcome === "SUCCESS") {
        await db.execute(
            `UPDATE recharge_orders
             SET status = 'success',
                 provider_reference = COALESCE(?, provider_reference),
                 utr_number = ?
             WHERE id = ?`,
            [exec.tlid || null, exec.utr || null, orderId]
        );

        const [oRows] = await db.execute(`SELECT user_id, transaction_id FROM recharge_orders WHERE id = ?`, [orderId]);
        if (oRows[0]?.transaction_id) {
            await db.execute(
                `UPDATE transactions SET status = 'completed', description = ? WHERE id = ?`,
                [
                    `Mobile Recharge +91 ${mobileNumber} (${operatorName})${exec.utr ? ` • UTR: ${exec.utr}` : ""}`.slice(0, 255),
                    oRows[0].transaction_id
                ]
            );
        }

        if (oRows[0]?.user_id) {
            NotificationService.notify({
                userId: oRows[0].user_id,
                title: "Mobile Recharge Successful",
                message: `₹${Number(amount).toFixed(2)} recharge for +91 ${mobileNumber} (${operatorName}) succeeded.${exec.utr ? ` Ref: ${exec.utr}` : ""}`,
                category: "payment",
                type: "success",
                referenceId: orderId,
                referenceType: "recharge"
            }).catch(() => { });
        }

        return {
            status: "success",
            provider_reference: exec.tlid || agentId,
            utr_number: exec.utr,
            message: exec.message
        };
    }

    if (exec.outcome === "PENDING") {
        // NEVER auto-refund or mark failed on pending/timeout!
        await db.execute(
            `UPDATE recharge_orders
             SET status = 'pending',
                 provider_reference = COALESCE(?, provider_reference),
                 failure_reason = ?
             WHERE id = ?`,
            [exec.tlid || null, exec.isTimeout || exec.isUncertainNetwork ? exec.message : null, orderId]
        );

        const [oRows] = await db.execute(`SELECT user_id, transaction_id FROM recharge_orders WHERE id = ?`, [orderId]);
        if (oRows[0]?.transaction_id) {
            await db.execute(`UPDATE transactions SET status = 'pending' WHERE id = ?`, [oRows[0].transaction_id]);
        }

        if (oRows[0]?.user_id) {
            NotificationService.notify({
                userId: oRows[0].user_id,
                title: "Mobile Recharge Pending",
                message: `₹${Number(amount).toFixed(2)} recharge for +91 ${mobileNumber} (${operatorName}) is awaiting operator confirmation.`,
                category: "payment",
                type: "info",
                referenceId: orderId,
                referenceType: "recharge"
            }).catch(() => { });
        }

        return {
            status: "pending",
            provider_reference: exec.tlid || agentId,
            utr_number: exec.utr || null,
            message: exec.message
        };
    }

    // Confirmed FAILED by ZuelPay -> safe atomic refund
    const ref = await refundRechargeOrder({
        orderId,
        reason: exec.message,
        tlid: exec.tlid,
        utr: exec.utr
    });

    return {
        status: "failed",
        code: exec.code || "ZUELPAY_RECHARGE_FAILED",
        detectedIp: exec.detectedIp || null,
        provider_reference: exec.tlid || agentId,
        utr_number: null,
        message: exec.message,
        refund_status: ref.refundStatus
    };
}

// 0. Circles / States List (ZuelPay Official)
const getCircles = async (req, res) => {
    return res.status(200).json({
        success: true,
        data: zuelpayService.ZUELPAY_CIRCLES
    });
};

// 1. Get all active operators (caches live ZuelPay list safely & syncs with local DB operator IDs)
const getOperators = async (req, res) => {
    try {
        await ensureRechargeSchema();
        const { service_type } = req.query;

        let providerNotice = null;
        let providerCode = null;
        let detectedIp = null;
        let operatorSource = "database";

        let zuelOps = { ok: false, operators: [] };
        if (zuelOperatorsCache.data && (Date.now() - zuelOperatorsCache.fetchedAt) < ZUEL_OPERATORS_CACHE_TTL_MS) {
            zuelOps = { ok: true, operators: zuelOperatorsCache.data };
            operatorSource = "zuelpay_cache";
        } else {
            zuelOps = await zuelpayService.getOperators().catch((e) => ({ ok: false, code: e.code, message: e.message, operators: [] }));
            if (zuelOps.ok && zuelOps.operators.length > 0) {
                zuelOperatorsCache = { data: zuelOps.operators, fetchedAt: Date.now() };
                operatorSource = "zuelpay";
                for (const zop of zuelOps.operators) {
                    const svcType = String(zop.type || "PREPAID").toLowerCase();
                    const [existing] = await db.execute(
                        `SELECT id FROM recharge_operators WHERE operator_code = ? OR LOWER(operator_name) = LOWER(?) LIMIT 1`,
                        [zop.code, zop.operator]
                    );
                    if (existing.length > 0) {
                        await db.execute(
                            `UPDATE recharge_operators SET operator_code = ?, status = 'active' WHERE id = ?`,
                            [zop.code, existing[0].id]
                        ).catch(() => { });
                    } else {
                        await db.execute(
                            `INSERT INTO recharge_operators (operator_name, service_type, operator_code, status) VALUES (?, ?, ?, 'active')`,
                            [zop.operator, svcType, zop.code]
                        ).catch(() => { });
                    }
                }
            } else {
                providerNotice = zuelOps.message || null;
                providerCode = zuelOps.code || null;
                detectedIp = zuelOps.detectedIp || null;
            }
        }

        let sql = `
            SELECT id, operator_name, service_type, operator_code, provider_id, status
            FROM recharge_operators
            WHERE status = 'active'
        `;
        const values = [];
        if (service_type) {
            sql += " AND service_type = ?";
            values.push(service_type);
        }
        sql += " ORDER BY id ASC";

        const [rows] = await db.execute(sql, values);
        const enriched = rows.map((r) => {
            const code = r.operator_code || zuelpayService.mapOperatorNameToCode(r.operator_name);
            const zMatch = zuelOps.operators?.find((z) => z.code === code) || zuelpayService.ZUELPAY_OPERATOR_MAP[code];
            return {
                ...r,
                operator_code: code,
                mina: zMatch?.mina || 10,
                maxa: zMatch?.maxa || 10000
            };
        });

        return res.status(200).json({
            success: true,
            source: operatorSource,
            providerNotice,
            providerCode,
            detectedIp,
            message: "Operators fetched successfully",
            data: enriched
        });
    } catch (error) {
        return res.status(500).json({
            success: false,
            message: error.message
        });
    }
};

// 1B. POST /api/recharge/operator-lookup - ZuelPay Mobile Operator & Circle Detection
const detectOperator = async (req, res) => {
    try {
        await ensureRechargeSchema();
        const mobile = String(req.body?.mobile_number || req.body?.number || "").replace(/\D/g, "").slice(-10);
        if (!/^[6-9]\d{9}$/.test(mobile)) {
            return res.status(400).json({
                success: false,
                message: "Enter a valid 10-digit Indian mobile number."
            });
        }

        const lookup = await zuelpayService.lookupOperator(mobile);
        if (!lookup.ok) {
            return res.status(200).json({
                success: true,
                detected: false,
                providerNotice: lookup.message,
                code: lookup.code,
                data: null
            });
        }

        const [dbOps] = await db.execute(
            `SELECT id, operator_name, service_type, operator_code
             FROM recharge_operators
             WHERE status = 'active' AND (operator_code = ? OR LOWER(operator_name) LIKE ?)
             LIMIT 1`,
            [lookup.code, `%${String(lookup.operatorName || "").split(" ")[0].toLowerCase()}%`]
        );

        return res.status(200).json({
            success: true,
            detected: true,
            data: {
                mobile_number: mobile,
                operator_id: dbOps[0]?.id || null,
                operator_name: dbOps[0]?.operator_name || lookup.operatorName,
                operator_code: lookup.code,
                service_type: String(lookup.type || "PREPAID").toLowerCase(),
                state: lookup.state,
                state_id: lookup.stateId
            }
        });
    } catch (err) {
        return res.status(500).json({
            success: false,
            message: "Unable to detect operator right now."
        });
    }
};

// 2. Get operator by ID
const getOperatorById = async (req, res) => {
    try {
        await ensureRechargeSchema();
        const { id } = req.params;
        const [rows] = await db.execute(
            `SELECT id, operator_name, service_type, operator_code, provider_id, status
             FROM recharge_operators
             WHERE id = ? AND status = 'active'`,
            [id]
        );
        if (rows.length === 0) {
            return res.status(404).json({ success: false, message: "Operator not found" });
        }
        return res.json({ success: true, data: rows[0] });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

// 3. Get recharge plans (supports ZuelPay live plans when operator_code & state_id provided, with DB catalog fallback)
const getPlans = async (req, res) => {
    try {
        await ensureRechargeSchema();
        const operator_id = req.query.operator_id || req.body?.operator_id;
        let operator_code = req.query.operator_code || req.body?.operator_code;
        const state_id = req.query.state_id || req.body?.state_id || "28";
        const number = req.query.number || req.body?.number;

        if (!operator_code && operator_id) {
            const [opRows] = await db.execute(
                `SELECT operator_code, operator_name FROM recharge_operators WHERE id = ? LIMIT 1`,
                [operator_id]
            );
            if (opRows.length > 0) {
                operator_code = opRows[0].operator_code || zuelpayService.mapOperatorNameToCode(opRows[0].operator_name);
            }
        }

        let providerNotice = null;
        if (operator_code && req.query.live !== "0") {
            const live = await zuelpayService.getMobilePlans({
                operatorCode: operator_code,
                stateId: state_id,
                number
            }).catch((e) => ({ ok: false, message: e.message, plans: [] }));

            if (live.ok && live.plans.length > 0) {
                return res.json({
                    success: true,
                    source: "zuelpay",
                    message: "Live operator tariff plans fetched from ZuelPay",
                    categories: live.categories,
                    count: live.plans.length,
                    data: live.plans.map((p) => ({
                        ...p,
                        operator_id: operator_id ? Number(operator_id) : null,
                        operator_code
                    }))
                });
            }
            if (live.message) providerNotice = live.message;
        }

        let sql = `
            SELECT
                rp.id,
                rp.operator_id,
                ro.operator_name,
                ro.operator_code,
                ro.service_type,
                rp.plan_name,
                rp.amount,
                rp.validity_days,
                rp.benefits
            FROM recharge_plans rp
            INNER JOIN recharge_operators ro ON rp.operator_id = ro.id
            WHERE rp.status = 'active' AND ro.status = 'active'
        `;
        const values = [];
        if (operator_id) {
            sql += " AND rp.operator_id = ?";
            values.push(operator_id);
        }
        sql += " ORDER BY rp.amount ASC";

        const [rows] = await db.execute(sql, values);
        return res.json({
            success: true,
            source: "local_catalog",
            providerNotice,
            message: "Recharge plans fetched successfully",
            count: rows.length,
            data: rows
        });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

// 4. Get plan details
const getPlanById = async (req, res) => {
    try {
        await ensureRechargeSchema();
        const { id } = req.params;
        const [rows] = await db.execute(
            `SELECT rp.*, ro.operator_name, ro.service_type
             FROM recharge_plans rp
             INNER JOIN recharge_operators ro ON rp.operator_id = ro.id
             WHERE rp.id = ? AND rp.status = 'active' AND ro.status = 'active'`,
            [id]
        );
        if (rows.length === 0) {
            return res.status(404).json({ success: false, message: "Recharge plan not found" });
        }
        return res.json({ success: true, data: rows[0] });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

// 4B. Check ZuelPay merchant wallet balance
const getZuelpayBalance = async (req, res) => {
    try {
        const bal = await zuelpayService.getWalletBalance();
        if (!bal.ok) {
            return res.status(400).json({
                success: false,
                code: bal.code,
                detectedIp: bal.detectedIp || null,
                message: bal.message
            });
        }
        return res.status(200).json({
            success: true,
            data: {
                balance: bal.balance,
                kycBalance: bal.kycBalance
            }
        });
    } catch (err) {
        return res.status(500).json({ success: false, message: err.message });
    }
};

// 5. Create & Execute Recharge Order (Wallet / Bank UPI -> ZuelPay API -> Atomic Ledger/Refund)
const createRecharge = async (req, res) => {
    let connection;
    try {
        await ensureRechargeSchema();
        const {
            user_id,
            operator_id,
            operator_code: snakeOpCode,
            operatorCode: camelOpCode,
            plan_id,
            mobile_number: snakeMobile,
            mobileNumber: camelMobile,
            amount,
            state_id = "28",
            circle_name = "All India",
            plan_summary = null,
            payment_source = "wallet",
            idempotency_key
        } = req.body || {};

        const reqOpCode = snakeOpCode || camelOpCode;
        const rawMobile = snakeMobile || camelMobile;

        const effectiveUserId = req.user?.userId || req.user?.id || user_id;
        if (!effectiveUserId) {
            return res.status(401).json({ success: false, code: "UNAUTHORIZED", message: "Authenticated user required." });
        }
        if (!rawMobile || amount === undefined) {
            return res.status(400).json({
                success: false,
                code: "MISSING_FIELDS",
                message: "mobileNumber, operatorCode, and amount are required"
            });
        }

        const cleanMobile = String(rawMobile).replace(/\D/g, "").slice(-10);
        if (!/^[6-9]\d{9}$/.test(cleanMobile)) {
            return res.status(400).json({
                success: false,
                code: "INVALID_MOBILE",
                message: "Enter a valid 10-digit Indian mobile number"
            });
        }

        const rechargeAmount = Number(amount);
        if (!Number.isFinite(rechargeAmount) || rechargeAmount <= 0) {
            return res.status(400).json({
                success: false,
                code: "INVALID_AMOUNT",
                message: "Enter valid recharge amount"
            });
        }

        // Resolve operator against DB + live/mapped ZuelPay operator list
        let targetOperatorId = operator_id ? Number(operator_id) : null;
        let operatorRow = null;
        const cleanOpCodeInput = reqOpCode ? String(reqOpCode).trim().toUpperCase() : "";

        if (targetOperatorId) {
            const [ops] = await db.execute(
                `SELECT id, operator_name, operator_code, service_type FROM recharge_operators WHERE id = ? AND status = 'active' LIMIT 1`,
                [targetOperatorId]
            );
            operatorRow = ops[0] || null;
        } else if (cleanOpCodeInput) {
            const [ops] = await db.execute(
                `SELECT id, operator_name, operator_code, service_type FROM recharge_operators WHERE UPPER(operator_code) = ? AND status = 'active' LIMIT 1`,
                [cleanOpCodeInput]
            );
            operatorRow = ops[0] || null;
            if (!operatorRow) {
                const liveList = zuelOperatorsCache.data || [];
                const liveMatch = liveList.find((o) => String(o.code || "").toUpperCase() === cleanOpCodeInput);
                const mapped = zuelpayService.ZUELPAY_OPERATOR_MAP[cleanOpCodeInput];
                if (liveMatch || mapped) {
                    operatorRow = {
                        id: 1,
                        operator_name: liveMatch?.operator || mapped?.operator || cleanOpCodeInput,
                        operator_code: cleanOpCodeInput,
                        service_type: String(liveMatch?.type || mapped?.type || "PREPAID").toLowerCase()
                    };
                    targetOperatorId = 1;
                }
            } else {
                targetOperatorId = operatorRow.id;
            }
        } else {
            return res.status(400).json({
                success: false,
                code: "INVALID_OPERATOR_CODE",
                message: "Valid operatorCode or operator_id is required."
            });
        }

        if (!operatorRow) {
            return res.status(400).json({
                success: false,
                code: "INVALID_OPERATOR_CODE",
                message: "Invalid or inactive operator code selected."
            });
        }

        const operatorCode = String(cleanOpCodeInput || operatorRow.operator_code || zuelpayService.mapOperatorNameToCode(operatorRow.operator_name) || "").trim().toUpperCase();
        const opBounds = (zuelOperatorsCache.data || []).find((z) => String(z.code || "").toUpperCase() === operatorCode) || zuelpayService.ZUELPAY_OPERATOR_MAP[operatorCode];
        if (!operatorCode || (!opBounds && !operatorRow.operator_code)) {
            return res.status(400).json({
                success: false,
                code: "INVALID_OPERATOR_CODE",
                message: "Unsupported operator code."
            });
        }
        if (opBounds && (rechargeAmount < Number(opBounds.mina || 10) || rechargeAmount > Number(opBounds.maxa || 10000))) {
            return res.status(400).json({
                success: false,
                code: "INVALID_AMOUNT",
                message: `Amount for ${operatorRow.operator_name} must be between ₹${opBounds.mina || 10} and ₹${opBounds.maxa || 10000}.`
            });
        }

        // Validate plan if numeric local DB plan_id is supplied
        let numericPlanId = null;
        let resolvedPlanSummary = plan_summary ? String(plan_summary).slice(0, 255) : null;
        if (plan_id && /^\d+$/.test(String(plan_id))) {
            const [plans] = await db.execute(
                `SELECT id, operator_id, plan_name, amount FROM recharge_plans WHERE id = ? AND status = 'active'`,
                [Number(plan_id)]
            );
            if (plans.length > 0) {
                numericPlanId = plans[0].id;
                if (Number(plans[0].amount) !== rechargeAmount) {
                    return res.status(400).json({
                        success: false,
                        message: "Recharge amount does not match selected plan"
                    });
                }
                if (!resolvedPlanSummary) resolvedPlanSummary = plans[0].plan_name;
            }
        }

        const cleanIdempKey = idempotency_key ? String(idempotency_key).trim().slice(0, 100) : null;

        connection = await db.getConnection();
        await connection.beginTransaction();

        // Idempotency replay check inside transaction
        if (cleanIdempKey) {
            const [existingIdemp] = await connection.execute(
                `SELECT r.*, op.operator_name FROM recharge_orders r
                 LEFT JOIN recharge_operators op ON r.operator_id = op.id
                 WHERE r.user_id = ? AND r.idempotency_key = ? LIMIT 1`,
                [effectiveUserId, cleanIdempKey]
            );
            if (existingIdemp.length > 0) {
                await connection.rollback();
                return res.status(200).json({
                    success: existingIdemp[0].status !== "failed",
                    idempotentReplay: true,
                    message: "Duplicate recharge request prevented; returning existing order.",
                    data: {
                        ...existingIdemp[0],
                        recharge_id: existingIdemp[0].id
                    }
                });
            }
        }

        // Duplicate safety lock (20s window for same user + mobile + amount while pending/processing)
        const [dupRecent] = await connection.execute(
            `SELECT id FROM recharge_orders
             WHERE user_id = ? AND mobile_number = ? AND amount = ? AND status IN ('pending','processing')
               AND created_at >= NOW() - INTERVAL 20 SECOND
             LIMIT 1`,
            [effectiveUserId, cleanMobile, rechargeAmount]
        );
        if (dupRecent.length > 0) {
            await connection.rollback();
            return res.status(409).json({
                success: false,
                code: "DUPLICATE_RECHARGE_IN_PROGRESS",
                message: "A recharge for this mobile number and amount is already in progress. Please wait before retrying."
            });
        }

        // Verify centralized MPIN when paying via ApnaPay Wallet or when mpin is passed
        if (payment_source === "wallet" || req.body.mpin !== undefined) {
            const mpinCheck = await verifyUserMpin(effectiveUserId, req.body.mpin, connection);
            if (!mpinCheck.ok) {
                await connection.rollback();
                return res.status(mpinCheck.status).json({
                    success: false,
                    code: mpinCheck.code,
                    isLocked: Boolean(mpinCheck.isLocked),
                    remainingSeconds: mpinCheck.remainingSeconds || 0,
                    remainingAttempts: mpinCheck.remainingAttempts,
                    message: mpinCheck.message
                });
            }
        }

        let walletRecord = null;
        if (payment_source === "wallet") {
            const [wRows] = await connection.execute(
                `SELECT id, available_balance FROM wallets WHERE user_id = ? LIMIT 1 FOR UPDATE`,
                [effectiveUserId]
            );
            if (!wRows.length) {
                await connection.rollback();
                return res.status(404).json({ success: false, message: "ApnaPay Wallet not found for this user." });
            }
            walletRecord = wRows[0];
            const avail = Number(walletRecord.available_balance || 0);
            if (avail < rechargeAmount) {
                await connection.rollback();
                return res.status(400).json({
                    success: false,
                    code: "INSUFFICIENT_WALLET_BALANCE",
                    message: `Insufficient ApnaPay Wallet balance (Available: ₹${avail.toFixed(2)}, Required: ₹${rechargeAmount.toFixed(2)}).`
                });
            }
            await connection.execute(
                `UPDATE wallets SET available_balance = available_balance - ? WHERE id = ?`,
                [rechargeAmount, walletRecord.id]
            );
        }

        const agentId = generateAgentId();

        // Record transaction + ledger debit atomically before calling ZuelPay
        const [txIns] = await connection.execute(
            `INSERT INTO transactions (user_id, transaction_type, amount, status, description)
             VALUES (?, 'recharge', ?, 'pending', ?)`,
            [
                effectiveUserId,
                rechargeAmount,
                `Mobile Recharge +91 ${cleanMobile} (${operatorRow.operator_name}) [${agentId}]`.slice(0, 255)
            ]
        );
        const txnId = txIns.insertId;

        if (walletRecord) {
            const [ltIns] = await connection.execute(
                `INSERT INTO ledger_transactions (reference_type, reference_id, transaction_type, status, description)
                 VALUES ('recharge', ?, 'wallet_debit', 'completed', ?)`,
                [txnId, `Mobile Recharge +91 ${cleanMobile} (${agentId})`]
            );
            await connection.execute(
                `INSERT INTO ledger_entries (ledger_transaction_id, wallet_id, entry_type, amount)
                 VALUES (?, ?, 'debit', ?)`,
                [ltIns.insertId, walletRecord.id, rechargeAmount]
            );
        }

        const [orderIns] = await connection.execute(
            `INSERT INTO recharge_orders (
                user_id, operator_id, operator_code, plan_id, mobile_number, amount,
                circle_name, state_id, agent_id, provider_reference, status,
                idempotency_key, payment_source, plan_summary, transaction_id
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'processing', ?, ?, ?, ?)`,
            [
                effectiveUserId,
                targetOperatorId,
                operatorCode,
                numericPlanId,
                cleanMobile,
                rechargeAmount,
                String(circle_name || "All India").slice(0, 100),
                String(state_id || "28").slice(0, 10),
                agentId,
                agentId,
                cleanIdempKey,
                String(payment_source || "wallet").slice(0, 50),
                resolvedPlanSummary,
                txnId
            ]
        );
        const orderId = orderIns.insertId;

        await connection.commit();
        connection.release();
        connection = null;

        // Call ZuelPay API outside DB lock & reconcile atomically
        const finalized = await executeAndFinalizeZuelpayRecharge({
            orderId,
            operatorCode,
            operatorName: operatorRow.operator_name,
            mobileNumber: cleanMobile,
            amount: rechargeAmount,
            agentId
        });

        const statusCode = finalized.status === "success" ? 201 : 200;
        return res.status(statusCode).json({
            success: finalized.status !== "failed",
            code: finalized.code || null,
            detectedIp: finalized.detectedIp || null,
            message: finalized.message,
            data: {
                recharge_id: orderId,
                transaction_id: txnId,
                transaction_code: `TXN${txnId}`,
                user_id: effectiveUserId,
                operator_id: targetOperatorId,
                operator_code: operatorCode,
                operator_name: operatorRow.operator_name,
                circle_name: String(circle_name || "All India"),
                plan_id: numericPlanId,
                plan_summary: resolvedPlanSummary,
                mobile_number: cleanMobile,
                amount: rechargeAmount,
                agent_id: agentId,
                provider_reference: finalized.provider_reference,
                utr_number: finalized.utr_number,
                payment_source,
                status: finalized.status,
                refund_status: finalized.refund_status || null,
                failure_reason: finalized.status === "failed" ? finalized.message : null,
                created_at: new Date().toISOString()
            }
        });
    } catch (error) {
        if (connection) await connection.rollback().catch(() => { });
        console.error("Create Recharge Error:", error);
        return res.status(500).json({
            success: false,
            message: error.message || "Unable to process recharge request."
        });
    } finally {
        if (connection) connection.release();
    }
};

// 6. Get recharge details by ID (read-only status check)
const getRechargeById = async (req, res) => {
    try {
        await ensureRechargeSchema();
        const { id } = req.params;
        const reqUserId = req.user?.userId || req.user?.id;

        const [rows] = await db.execute(
            `SELECT
                r.*,
                op.operator_name,
                op.service_type,
                rp.plan_name
             FROM recharge_orders r
             INNER JOIN recharge_operators op ON r.operator_id = op.id
             LEFT JOIN recharge_plans rp ON r.plan_id = rp.id
             WHERE r.id = ?
             LIMIT 1`,
            [id]
        );
        if (rows.length === 0) {
            return res.status(404).json({ success: false, message: "Recharge order not found" });
        }
        if (reqUserId && Number(rows[0].user_id) !== Number(reqUserId) && !req.user?.isAdmin) {
            return res.status(403).json({ success: false, message: "Access denied for this recharge order." });
        }

        const row = rows[0];
        return res.json({
            success: true,
            data: {
                ...row,
                recharge_id: row.id,
                transaction_code: row.transaction_id ? `TXN${row.transaction_id}` : `RCH${row.id}`
            }
        });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

// 7. Get recharge history by user ID
const getUserRecharges = async (req, res) => {
    try {
        await ensureRechargeSchema();
        const userId = req.params.userId || req.user?.userId || req.user?.id;
        if (!userId) {
            return res.status(400).json({ success: false, message: "User ID is required" });
        }

        const [rows] = await db.execute(
            `SELECT
                r.*,
                op.operator_name,
                op.service_type,
                COALESCE(rp.plan_name, r.plan_summary) AS plan_name
             FROM recharge_orders r
             INNER JOIN recharge_operators op ON r.operator_id = op.id
             LEFT JOIN recharge_plans rp ON r.plan_id = rp.id
             WHERE r.user_id = ?
             ORDER BY r.created_at DESC`,
            [userId]
        );

        return res.json({
            success: true,
            count: rows.length,
            data: rows
        });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

// 8. Update recharge status (Admin / testing override)
const updateRechargeStatus = async (req, res) => {
    try {
        await ensureRechargeSchema();
        const { id } = req.params;
        const { status, provider_reference } = req.body;
        const allowedStatuses = ["pending", "processing", "success", "failed"];
        if (!allowedStatuses.includes(status)) {
            return res.status(400).json({ success: false, message: "Invalid recharge status" });
        }
        let sql = `UPDATE recharge_orders SET status = ?`;
        const values = [status];
        if (provider_reference) {
            sql += ", provider_reference = ?";
            values.push(provider_reference);
        }
        sql += " WHERE id = ?";
        values.push(id);
        const [result] = await db.execute(sql, values);
        if (result.affectedRows === 0) {
            return res.status(404).json({ success: false, message: "Recharge order not found" });
        }
        return res.json({ success: true, message: "Recharge status updated successfully", data: { recharge_id: id, status } });
    } catch (error) {
        return res.status(500).json({ success: false, message: error.message });
    }
};

// 9. Create Razorpay Order for Recharge
const createRazorpayOrder = async (req, res) => {
    try {
        await ensureRechargeSchema();
        const effectiveUserId = req.user?.userId || req.user?.id;
        if (!effectiveUserId) {
            return res.status(401).json({ success: false, message: "Unauthorized access." });
        }

        const { operator_id, operator_code, plan_id, mobile_number, amount, state_id = "28", circle_name = "All India", plan_summary = null } = req.body || {};
        if (!mobile_number || amount === undefined) {
            return res.status(400).json({ success: false, message: "mobile_number and amount are required" });
        }
        const cleanMobile = String(mobile_number).replace(/\D/g, "").slice(-10);
        if (!/^[6-9]\d{9}$/.test(cleanMobile)) {
            return res.status(400).json({ success: false, message: "Enter valid 10 digit Indian mobile number" });
        }

        const rechargeAmount = Number(amount);
        if (!Number.isFinite(rechargeAmount) || rechargeAmount < 1) {
            return res.status(400).json({ success: false, message: "Minimum recharge amount for Razorpay is ₹1." });
        }

        let targetOperatorId = Number(operator_id || 1);
        const [operators] = await db.execute(
            `SELECT id, operator_name, operator_code FROM recharge_operators WHERE id = ? AND status = 'active' LIMIT 1`,
            [targetOperatorId]
        );
        if (!operators.length) {
            return res.status(404).json({ success: false, message: "Operator not found or inactive" });
        }
        const opCode = String(operator_code || operators[0].operator_code || zuelpayService.mapOperatorNameToCode(operators[0].operator_name) || "RJP");

        const order = await razorpayService.createOrder({
            userId: effectiveUserId,
            amountInRupees: rechargeAmount,
            currency: "INR",
            purpose: "recharge",
            receiptPrefix: "RCH",
            notes: {
                mobile_number: cleanMobile,
                operator_code: opCode,
                operator_name: operators[0].operator_name
            },
            metadata: {
                operator_id: targetOperatorId,
                operator_code: opCode,
                operator_name: operators[0].operator_name,
                plan_id: plan_id && /^\d+$/.test(String(plan_id)) ? Number(plan_id) : null,
                plan_summary,
                state_id,
                circle_name,
                mobile_number: cleanMobile
            }
        });

        return res.status(201).json({
            success: true,
            message: "Razorpay recharge order created.",
            data: order
        });
    } catch (error) {
        console.error("Create Recharge Razorpay Order Error:", error);
        return res.status(error.status || 500).json({
            success: false,
            message: error.message || "Unable to create Razorpay recharge order."
        });
    }
};

// 10. Verify Razorpay Payment & Execute ZuelPay Recharge
const verifyRazorpayRecharge = async (req, res) => {
    let connection;
    try {
        await ensureRechargeSchema();
        const effectiveUserId = req.user?.userId || req.user?.id;
        if (!effectiveUserId) {
            return res.status(401).json({ success: false, message: "Unauthorized access." });
        }

        const {
            razorpay_order_id,
            razorpay_payment_id,
            razorpay_signature,
            operator_id,
            operator_code,
            plan_id,
            mobile_number
        } = req.body || {};

        connection = await db.getConnection();
        await connection.beginTransaction();

        const verified = await razorpayService.verifyAndLockOrder({
            userId: effectiveUserId,
            razorpay_order_id,
            razorpay_payment_id,
            razorpay_signature,
            expectedPurpose: "recharge",
            connection
        });

        let meta = {};
        try {
            meta = typeof verified.order.metadata === "string"
                ? JSON.parse(verified.order.metadata)
                : (verified.order.metadata || {});
        } catch (_) { }

        const targetOperatorId = Number(meta.operator_id || operator_id || 1);
        const opCode = String(meta.operator_code || operator_code || "RJP");
        const targetPlanId = meta.plan_id || (plan_id && /^\d+$/.test(String(plan_id)) ? Number(plan_id) : null);
        const targetMobile = String(meta.mobile_number || mobile_number || "");
        const rechargeAmount = Number(verified.order.amount);

        if (verified.alreadyProcessed) {
            const [existing] = await connection.execute(
                `SELECT r.*, op.operator_name FROM recharge_orders r
                 LEFT JOIN recharge_operators op ON r.operator_id = op.id
                 WHERE r.idempotency_key = ? LIMIT 1`,
                [razorpay_order_id]
            );
            await connection.commit();
            return res.status(200).json({
                success: existing[0]?.status !== "failed",
                alreadyProcessed: true,
                message: "Recharge already processed.",
                data: existing[0] ? { ...existing[0], recharge_id: existing[0].id } : {
                    operator_id: targetOperatorId,
                    mobile_number: targetMobile,
                    amount: rechargeAmount,
                    provider_reference: razorpay_payment_id,
                    status: "success"
                }
            });
        }

        const gatewayPaymentId = await razorpayService.recordGatewayPayment({
            connection,
            userId: effectiveUserId,
            amount: rechargeAmount,
            currency: verified.order.currency || "INR",
            paymentMethod: verified.order.payment_method_used || "razorpay",
            providerReference: razorpay_payment_id,
            description: `Mobile/DTH Recharge +91 ${targetMobile}`
        });

        const agentId = generateAgentId();
        const [txIns] = await connection.execute(
            `INSERT INTO transactions (user_id, payment_id, transaction_type, amount, status, description)
             VALUES (?, ?, 'recharge', ?, 'pending', ?)`,
            [effectiveUserId, gatewayPaymentId, rechargeAmount, `Razorpay Recharge +91 ${targetMobile} [${agentId}]`]
        );
        const txnId = txIns.insertId;

        const [ins] = await connection.execute(
            `INSERT INTO recharge_orders (
                user_id, operator_id, operator_code, plan_id, mobile_number, amount,
                circle_name, state_id, payment_id, agent_id, provider_reference, status,
                idempotency_key, payment_source, plan_summary, transaction_id
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'processing', ?, 'razorpay', ?, ?)`,
            [
                effectiveUserId,
                targetOperatorId,
                opCode,
                targetPlanId,
                targetMobile,
                rechargeAmount,
                meta.circle_name || "All India",
                meta.state_id || "28",
                gatewayPaymentId,
                agentId,
                razorpay_payment_id,
                razorpay_order_id,
                meta.plan_summary || null,
                txnId
            ]
        );
        const orderId = ins.insertId;

        await connection.commit();
        connection.release();
        connection = null;

        const operatorName = meta.operator_name || "Operator";
        const finalized = await executeAndFinalizeZuelpayRecharge({
            orderId,
            operatorCode: opCode,
            operatorName,
            mobileNumber: targetMobile,
            amount: rechargeAmount,
            agentId
        });

        return res.status(finalized.status === "success" ? 201 : 200).json({
            success: finalized.status !== "failed",
            message: finalized.message,
            data: {
                recharge_id: orderId,
                transaction_id: txnId,
                transaction_code: `TXN${txnId}`,
                user_id: effectiveUserId,
                operator_id: targetOperatorId,
                operator_code: opCode,
                operator_name: operatorName,
                circle_name: meta.circle_name || "All India",
                plan_id: targetPlanId,
                plan_summary: meta.plan_summary || null,
                mobile_number: targetMobile,
                amount: rechargeAmount,
                payment_id: gatewayPaymentId,
                agent_id: agentId,
                provider_reference: finalized.provider_reference,
                utr_number: finalized.utr_number,
                razorpay_order_id,
                razorpay_payment_id,
                payment_source: "razorpay",
                status: finalized.status,
                refund_status: finalized.refund_status || null,
                failure_reason: finalized.status === "failed" ? finalized.message : null,
                created_at: new Date().toISOString()
            }
        });
    } catch (error) {
        if (connection) await connection.rollback().catch(() => { });
        console.error("Verify Razorpay Recharge Error:", error);
        return res.status(error.status || 500).json({
            success: false,
            code: error.code,
            message: error.message || "Unable to verify Razorpay recharge payment."
        });
    } finally {
        if (connection) connection.release();
    }
};

// 11. ZuelPay Webhook Callback Handler (POST /api/recharge/zuelpay/webhook)
const handleZuelpayWebhook = async (req, res) => {
    try {
        await ensureRechargeSchema();
        const body = req.body || {};
        let webhookRes = body.webhook_res || body;
        if (typeof webhookRes === "string") {
            try { webhookRes = JSON.parse(webhookRes); } catch (_) { }
        }
        const receivedChecksum = body.checkSum || body.checksum || req.headers["checksum"] || req.headers["checkSum"];

        if (!webhookRes || typeof webhookRes !== "object" || (!webhookRes.agent_id && !webhookRes.tlid)) {
            return res.status(400).json({ success: false, message: "Missing webhook_res payload." });
        }

        const sigValid = zuelpayService.verifyWebhookChecksum(webhookRes, receivedChecksum);
        if (!sigValid) {
            await db.execute(
                `INSERT IGNORE INTO recharge_webhook_events (event_key, agent_id, tlid, status, signature_valid, payload)
                 VALUES (?, ?, ?, ?, 0, ?)`,
                [
                    `invalid_${Date.now()}_${crypto.randomBytes(2).toString("hex")}`,
                    webhookRes.agent_id || null,
                    webhookRes.tlid || null,
                    webhookRes.status || null,
                    JSON.stringify(body)
                ]
            ).catch(() => { });
            return res.status(401).json({ success: false, message: "Invalid webhook checksum signature." });
        }

        const agentId = webhookRes.agent_id ? String(webhookRes.agent_id).trim() : null;
        const tlid = webhookRes.tlid ? String(webhookRes.tlid).trim() : null;
        const utr = webhookRes.utr && String(webhookRes.utr) !== "0" ? String(webhookRes.utr).trim() : null;
        const cbStatus = String(webhookRes.callback_status || webhookRes.status || "").trim().toUpperCase();
        const eventKey = `${tlid || agentId || Date.now()}_${cbStatus}`;

        // Duplicate webhook check + concurrent duplicate insert safety
        const [dupEvt] = await db.execute(
            `SELECT id FROM recharge_webhook_events WHERE event_key = ? LIMIT 1`,
            [eventKey]
        );
        if (dupEvt.length > 0) {
            return res.status(200).json({ success: true, duplicate: true, message: "Webhook event already processed." });
        }

        try {
            await db.execute(
                `INSERT INTO recharge_webhook_events (event_key, agent_id, tlid, status, signature_valid, payload)
                 VALUES (?, ?, ?, ?, 1, ?)`,
                [eventKey, agentId, tlid, cbStatus, JSON.stringify(body)]
            );
        } catch (insErr) {
            if (insErr && insErr.code === "ER_DUP_ENTRY") {
                return res.status(200).json({ success: true, duplicate: true, message: "Webhook event already processed." });
            }
            throw insErr;
        }

        const [orders] = await db.execute(
            `SELECT id, status, user_id, mobile_number, amount, transaction_id
             FROM recharge_orders
             WHERE (agent_id IS NOT NULL AND agent_id = ?) OR (provider_reference IS NOT NULL AND provider_reference = ?)
             LIMIT 1`,
            [agentId || "__none__", tlid || "__none__"]
        );

        if (!orders.length) {
            return res.status(200).json({ success: true, received: true, matched: false });
        }

        const order = orders[0];
        if (order.status === "success" || order.status === "failed") {
            return res.status(200).json({ success: true, received: true, alreadyFinalized: true });
        }

        if (cbStatus === "SUCCESS") {
            await db.execute(
                `UPDATE recharge_orders
                 SET status = 'success',
                     provider_reference = COALESCE(?, provider_reference),
                     utr_number = COALESCE(?, utr_number)
                 WHERE id = ? AND status IN ('pending', 'processing')`,
                [tlid, utr, order.id]
            );
            if (order.transaction_id) {
                await db.execute(`UPDATE transactions SET status = 'completed' WHERE id = ?`, [order.transaction_id]);
            }
            NotificationService.notify({
                userId: order.user_id,
                title: "Mobile Recharge Confirmed",
                message: `Your recharge of ₹${Number(order.amount).toFixed(2)} for +91 ${order.mobile_number} is now confirmed.${utr ? ` Ref: ${utr}` : ""}`,
                category: "payment",
                type: "success",
                referenceId: order.id,
                referenceType: "recharge"
            }).catch(() => { });
        } else if (cbStatus === "FAILED") {
            await refundRechargeOrder({
                orderId: order.id,
                reason: webhookRes.error || "Failed by operator via callback",
                tlid,
                utr
            });
        }

        return res.status(200).json({ success: true, received: true, status: cbStatus });
    } catch (error) {
        console.error("[ZuelPayWebhook] Error:", error);
        return res.status(500).json({ success: false, message: "Webhook processing failed." });
    }
};

module.exports = {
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
};
