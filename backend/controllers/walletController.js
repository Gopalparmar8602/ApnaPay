const db = require('../config/db');
const { verifyUserMpin } = require('../services/mpinService');
const razorpayService = require('../services/razorpayService');
const { getCentralKycEligibility } = require('../services/kycService');

// Helper: Format amount as Indian Rupee string
const formatCurrency = (amount, currency = 'INR') => {
    const num = parseFloat(amount) || 0;
    return `₹${num.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

// Helper: Ensure 2 decimal places float
const toDecimal = (num) => {
    return parseFloat(parseFloat(num || 0).toFixed(2));
};

// Helper: Validate YYYY-MM-DD date string
const isValidDateString = (dateStr) => {
    if (!dateStr || typeof dateStr !== 'string') return false;
    const regex = /^\d{4}-\d{2}-\d{2}$/;
    if (!regex.test(dateStr)) return false;
    const date = new Date(dateStr);
    return date instanceof Date && !isNaN(date.getTime());
};

// ==========================================
// 1. GET /api/wallet - Wallet Overview
// ==========================================
exports.getWalletOverview = async (req, res) => {
    try {
        const userId = req.user?.userId;

        if (!userId) {
            return res.status(401).json({
                success: false,
                message: 'Unauthorized access.'
            });
        }

        // 1. Fetch wallet
        const [wallets] = await db.execute(
            `SELECT id, user_id, currency, available_balance, status, created_at, updated_at
             FROM wallets
             WHERE user_id = ?
             LIMIT 1`,
            [userId]
        );

        if (wallets.length === 0) {
            return res.status(404).json({
                success: false,
                message: 'Wallet not found for this user.'
            });
        }

        const wallet = wallets[0];
        const balance = toDecimal(wallet.available_balance);

        // 2. Fetch aggregate stats from ledger_entries for this wallet
        const [statsRows] = await db.execute(
            `SELECT 
                COUNT(*) AS total_entries,
                COALESCE(SUM(CASE WHEN entry_type = 'credit' THEN amount ELSE 0 END), 0) AS total_credit,
                COALESCE(SUM(CASE WHEN entry_type = 'debit' THEN amount ELSE 0 END), 0) AS total_debit,
                COUNT(CASE WHEN entry_type = 'credit' THEN 1 END) AS credit_count,
                COUNT(CASE WHEN entry_type = 'debit' THEN 1 END) AS debit_count
             FROM ledger_entries
             WHERE wallet_id = ?`,
            [wallet.id]
        );

        const stats = statsRows[0] || {};
        const totalCredit = toDecimal(stats.total_credit);
        const totalDebit = toDecimal(stats.total_debit);
        const totalTransactions = parseInt(stats.total_entries || 0, 10);
        const creditCount = parseInt(stats.credit_count || 0, 10);
        const debitCount = parseInt(stats.debit_count || 0, 10);

        // 3. Fetch central KYC status & eligibility
        const kycEligibility = await getCentralKycEligibility(userId);
        const kycStatus = kycEligibility.kycStatus;

        // 3b. Fetch owner identity & primary UPI VPA for Wallet QR
        let ownerName = 'ApnaPay User';
        let ownerPhone = '';
        let walletVpa = '';
        try {
            const [uRows] = await db.execute('SELECT full_name, phone FROM users WHERE id = ? LIMIT 1', [userId]);
            if (uRows.length > 0) {
                ownerName = uRows[0].full_name || ownerName;
                ownerPhone = uRows[0].phone || '';
            }
            const [upiRows] = await db.execute(
                'SELECT upi_id FROM upi_handles WHERE user_id = ? ORDER BY is_primary DESC, id ASC LIMIT 1',
                [userId]
            );
            if (upiRows.length > 0) {
                walletVpa = upiRows[0].upi_id;
            } else if (ownerPhone) {
                const digits = ownerPhone.replace(/\D/g, '').slice(-10);
                walletVpa = `${digits || userId}@apnapay`;
            } else {
                walletVpa = `wallet${wallet.id}@apnapay`;
            }
        } catch (_) {
            walletVpa = `wallet${wallet.id}@apnapay`;
        }

        // 4. Return clean, structured overview
        return res.status(200).json({
            success: true,
            message: 'Wallet overview retrieved successfully.',
            data: {
                walletId: wallet.id,
                userId: wallet.user_id,
                ownerName,
                ownerPhone,
                walletVpa,
                currency: wallet.currency,
                availableBalance: balance,
                formattedBalance: formatCurrency(balance, wallet.currency),
                status: wallet.status,
                kycStatus,
                kycEligibility,
                stats: {
                    totalCredit,
                    formattedTotalCredit: formatCurrency(totalCredit, wallet.currency),
                    totalDebit,
                    formattedTotalDebit: formatCurrency(totalDebit, wallet.currency),
                    netFlow: toDecimal(totalCredit - totalDebit),
                    totalTransactions,
                    creditCount,
                    debitCount
                },
                createdAt: wallet.created_at,
                updatedAt: wallet.updated_at
            }
        });

    } catch (error) {
        console.error('Wallet Overview Error:', error);
        return res.status(500).json({
            success: false,
            message: 'Failed to retrieve wallet overview. Please try again.'
        });
    }
};

// ==========================================
// 2. GET /api/wallet/balance - Get Available Wallet Balance
// ==========================================
exports.getWalletBalance = async (req, res) => {
    try {
        const userId = req.user?.userId;

        if (!userId) {
            return res.status(401).json({
                success: false,
                message: 'Unauthorized access.'
            });
        }

        const [wallets] = await db.execute(
            `SELECT id, user_id, currency, available_balance, status, updated_at
             FROM wallets
             WHERE user_id = ?
             LIMIT 1`,
            [userId]
        );

        if (wallets.length === 0) {
            return res.status(404).json({
                success: false,
                message: 'Wallet not found for this user.'
            });
        }

        const wallet = wallets[0];
        const balance = toDecimal(wallet.available_balance);

        return res.status(200).json({
            success: true,
            message: 'Wallet balance retrieved successfully.',
            data: {
                walletId: wallet.id,
                userId: wallet.user_id,
                currency: wallet.currency,
                availableBalance: balance,
                formattedBalance: formatCurrency(balance, wallet.currency),
                status: wallet.status,
                lastUpdated: wallet.updated_at
            }
        });

    } catch (error) {
        console.error('Wallet Balance Error:', error);
        return res.status(500).json({
            success: false,
            message: 'Failed to retrieve wallet balance. Please try again.'
        });
    }
};

// ==========================================
// 3. GET /api/wallet/ledger - Get Debit and Credit Entries
// ==========================================
exports.getWalletLedger = async (req, res) => {
    try {
        const userId = req.user?.userId;

        if (!userId) {
            return res.status(401).json({
                success: false,
                message: 'Unauthorized access.'
            });
        }

        // Verify wallet exists for this user
        const [wallets] = await db.execute(
            `SELECT id, currency FROM wallets WHERE user_id = ? LIMIT 1`,
            [userId]
        );

        if (wallets.length === 0) {
            return res.status(404).json({
                success: false,
                message: 'Wallet not found for this user.'
            });
        }

        const wallet = wallets[0];

        // Parse and validate query parameters
        const page = Math.max(1, parseInt(req.query.page, 10) || 1);
        const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 10));
        const offset = (page - 1) * limit;

        const entryType = req.query.type ? String(req.query.type).trim().toLowerCase() : 'all';
        if (!['all', 'credit', 'debit'].includes(entryType)) {
            return res.status(400).json({
                success: false,
                message: "Invalid entry type filter. Allowed values: 'all', 'credit', 'debit'."
            });
        }

        const sortOrder = req.query.sort && String(req.query.sort).trim().toLowerCase() === 'asc' ? 'ASC' : 'DESC';

        const startDate = req.query.startDate ? String(req.query.startDate).trim() : null;
        const endDate = req.query.endDate ? String(req.query.endDate).trim() : null;

        if (startDate && !isValidDateString(startDate)) {
            return res.status(400).json({
                success: false,
                message: 'Invalid startDate format. Please use YYYY-MM-DD.'
            });
        }

        if (endDate && !isValidDateString(endDate)) {
            return res.status(400).json({
                success: false,
                message: 'Invalid endDate format. Please use YYYY-MM-DD.'
            });
        }

        if (startDate && endDate && new Date(startDate) > new Date(endDate)) {
            return res.status(400).json({
                success: false,
                message: 'startDate cannot be after endDate.'
            });
        }

        const statusFilter = req.query.status ? String(req.query.status).trim().toLowerCase() : 'all';

        // Build dynamic query
        const whereClauses = ['le.wallet_id = ?'];
        const queryParams = [wallet.id];

        if (entryType !== 'all') {
            whereClauses.push('le.entry_type = ?');
            queryParams.push(entryType);
        }

        if (startDate) {
            whereClauses.push('le.created_at >= ?');
            queryParams.push(`${startDate} 00:00:00`);
        }

        if (endDate) {
            whereClauses.push('le.created_at <= ?');
            queryParams.push(`${endDate} 23:59:59`);
        }

        if (statusFilter !== 'all') {
            whereClauses.push('lt.status = ?');
            queryParams.push(statusFilter);
        }

        const whereSql = whereClauses.join(' AND ');

        // 1. Count total matching rows
        const countSql = `
            SELECT COUNT(*) AS total
            FROM ledger_entries le
            LEFT JOIN ledger_transactions lt ON le.ledger_transaction_id = lt.id
            WHERE ${whereSql}
        `;
        const [countResult] = await db.execute(countSql, queryParams);
        const totalRecords = countResult[0]?.total || 0;
        const totalPages = Math.ceil(totalRecords / limit);

        // 2. Fetch paginated records
        const dataSql = `
            SELECT 
                le.id,
                le.ledger_transaction_id,
                le.wallet_id,
                le.entry_type,
                le.amount,
                le.created_at,
                lt.reference_type,
                lt.reference_id,
                lt.transaction_type,
                lt.status,
                lt.description
            FROM ledger_entries le
            LEFT JOIN ledger_transactions lt ON le.ledger_transaction_id = lt.id
            WHERE ${whereSql}
            ORDER BY le.created_at ${sortOrder}, le.id ${sortOrder}
            LIMIT ${Number(limit)} OFFSET ${Number(offset)}
        `;

        const [rows] = await db.execute(dataSql, queryParams);

        const records = rows.map((r) => {
            const amountVal = toDecimal(r.amount);
            return {
                id: r.id,
                ledgerTransactionId: r.ledger_transaction_id,
                entryType: r.entry_type,
                amount: amountVal,
                formattedAmount: `${r.entry_type === 'credit' ? '+' : '-'}₹${amountVal.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
                referenceType: r.reference_type || 'wallet_operation',
                referenceId: r.reference_id || null,
                transactionType: r.transaction_type || 'standard_entry',
                status: r.status || 'completed',
                description: r.description || (r.entry_type === 'credit' ? 'Wallet Credit' : 'Wallet Debit'),
                createdAt: r.created_at
            };
        });

        return res.status(200).json({
            success: true,
            message: 'Wallet ledger records retrieved successfully.',
            data: {
                walletId: wallet.id,
                currency: wallet.currency,
                pagination: {
                    totalRecords,
                    page,
                    limit,
                    totalPages,
                    hasNextPage: page < totalPages,
                    hasPrevPage: page > 1
                },
                filters: {
                    type: entryType,
                    status: statusFilter,
                    startDate: startDate || null,
                    endDate: endDate || null,
                    sort: sortOrder.toLowerCase()
                },
                records,
                ledger: records // Dual alias for frontend compatibility
            }
        });

    } catch (error) {
        console.error('Wallet Ledger Error:', error);
        return res.status(500).json({
            success: false,
            message: 'Failed to retrieve ledger entries. Please try again.'
        });
    }
};

// ==========================================
// 4. GET /api/wallet/summary - Get Wallet Balance Summary
// ==========================================
exports.getWalletSummary = async (req, res) => {
    try {
        const userId = req.user?.userId;

        if (!userId) {
            return res.status(401).json({
                success: false,
                message: 'Unauthorized access.'
            });
        }

        // Verify wallet
        const [wallets] = await db.execute(
            `SELECT id, user_id, currency, available_balance, status FROM wallets WHERE user_id = ? LIMIT 1`,
            [userId]
        );

        if (wallets.length === 0) {
            return res.status(404).json({
                success: false,
                message: 'Wallet not found for this user.'
            });
        }

        const wallet = wallets[0];
        const availableBalance = toDecimal(wallet.available_balance);

        // 1. Overall Lifetime Aggregates
        const [lifetimeRows] = await db.execute(
            `SELECT 
                COUNT(*) AS total_count,
                COALESCE(SUM(CASE WHEN entry_type = 'credit' THEN amount ELSE 0 END), 0) AS total_credit,
                COALESCE(SUM(CASE WHEN entry_type = 'debit' THEN amount ELSE 0 END), 0) AS total_debit,
                COUNT(CASE WHEN entry_type = 'credit' THEN 1 END) AS credit_count,
                COUNT(CASE WHEN entry_type = 'debit' THEN 1 END) AS debit_count
             FROM ledger_entries
             WHERE wallet_id = ?`,
            [wallet.id]
        );

        const lifetime = lifetimeRows[0] || {};
        const totalCredit = toDecimal(lifetime.total_credit);
        const totalDebit = toDecimal(lifetime.total_debit);
        const netFlow = toDecimal(totalCredit - totalDebit);
        const totalTransactions = parseInt(lifetime.total_count || 0, 10);
        const creditCount = parseInt(lifetime.credit_count || 0, 10);
        const debitCount = parseInt(lifetime.debit_count || 0, 10);

        // 2. Period Summary (optional: today, week, month, year, or custom range)
        const period = req.query.period ? String(req.query.period).trim().toLowerCase() : null;
        const startDate = req.query.startDate ? String(req.query.startDate).trim() : null;
        const endDate = req.query.endDate ? String(req.query.endDate).trim() : null;

        let periodCondition = null;
        let periodParams = [wallet.id];
        let periodLabel = null;

        if (startDate || endDate) {
            if (startDate && !isValidDateString(startDate)) {
                return res.status(400).json({ success: false, message: 'Invalid startDate format (YYYY-MM-DD).' });
            }
            if (endDate && !isValidDateString(endDate)) {
                return res.status(400).json({ success: false, message: 'Invalid endDate format (YYYY-MM-DD).' });
            }
            if (startDate && endDate && new Date(startDate) > new Date(endDate)) {
                return res.status(400).json({ success: false, message: 'startDate cannot be after endDate.' });
            }

            periodLabel = `Custom (${startDate || 'Start'} to ${endDate || 'Now'})`;
            const conds = [];
            if (startDate) {
                conds.push('created_at >= ?');
                periodParams.push(`${startDate} 00:00:00`);
            }
            if (endDate) {
                conds.push('created_at <= ?');
                periodParams.push(`${endDate} 23:59:59`);
            }
            periodCondition = conds.join(' AND ');
        } else if (period) {
            if (period === 'today') {
                periodLabel = 'Today';
                periodCondition = 'created_at >= CURDATE()';
            } else if (period === 'week') {
                periodLabel = 'Last 7 Days';
                periodCondition = 'created_at >= DATE_SUB(NOW(), INTERVAL 7 DAY)';
            } else if (period === 'month') {
                periodLabel = 'Current Month';
                periodCondition = "created_at >= DATE_FORMAT(NOW(), '%Y-%m-01 00:00:00')";
            } else if (period === 'year') {
                periodLabel = 'Current Year';
                periodCondition = "created_at >= DATE_FORMAT(NOW(), '%Y-01-01 00:00:00')";
            } else if (period === 'all') {
                periodLabel = 'Lifetime';
            } else {
                return res.status(400).json({
                    success: false,
                    message: "Invalid period. Allowed values: 'today', 'week', 'month', 'year', 'all'."
                });
            }
        }

        let periodSummary = null;
        if (periodCondition) {
            const [periodRows] = await db.execute(
                `SELECT 
                    COUNT(*) AS period_count,
                    COALESCE(SUM(CASE WHEN entry_type = 'credit' THEN amount ELSE 0 END), 0) AS period_credit,
                    COALESCE(SUM(CASE WHEN entry_type = 'debit' THEN amount ELSE 0 END), 0) AS period_debit
                 FROM ledger_entries
                 WHERE wallet_id = ? AND ${periodCondition}`,
                periodParams
            );
            const pRow = periodRows[0] || {};
            const pCredit = toDecimal(pRow.period_credit);
            const pDebit = toDecimal(pRow.period_debit);
            periodSummary = {
                period: periodLabel,
                credit: pCredit,
                formattedCredit: formatCurrency(pCredit, wallet.currency),
                debit: pDebit,
                formattedDebit: formatCurrency(pDebit, wallet.currency),
                net: toDecimal(pCredit - pDebit),
                transactionsCount: parseInt(pRow.period_count || 0, 10)
            };
        }

        // 3. Last Transaction Details
        const [lastTxRows] = await db.execute(
            `SELECT 
                le.id,
                le.entry_type,
                le.amount,
                le.created_at,
                lt.transaction_type,
                lt.description,
                lt.status
             FROM ledger_entries le
             LEFT JOIN ledger_transactions lt ON le.ledger_transaction_id = lt.id
             WHERE le.wallet_id = ?
             ORDER BY le.created_at DESC, le.id DESC
             LIMIT 1`,
            [wallet.id]
        );

        let lastTransaction = null;
        if (lastTxRows.length > 0) {
            const lastRow = lastTxRows[0];
            const lastAmt = toDecimal(lastRow.amount);
            lastTransaction = {
                id: lastRow.id,
                entryType: lastRow.entry_type,
                amount: lastAmt,
                formattedAmount: `${lastRow.entry_type === 'credit' ? '+' : '-'}₹${lastAmt.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
                transactionType: lastRow.transaction_type || 'wallet_entry',
                description: lastRow.description || (lastRow.entry_type === 'credit' ? 'Wallet Credit' : 'Wallet Debit'),
                status: lastRow.status || 'completed',
                createdAt: lastRow.created_at
            };
        }

        return res.status(200).json({
            success: true,
            message: 'Wallet balance summary retrieved successfully.',
            data: {
                walletId: wallet.id,
                currency: wallet.currency,
                availableBalance,
                formattedAvailableBalance: formatCurrency(availableBalance, wallet.currency),
                status: wallet.status,
                lifetime: {
                    totalCredit,
                    formattedTotalCredit: formatCurrency(totalCredit, wallet.currency),
                    totalDebit,
                    formattedTotalDebit: formatCurrency(totalDebit, wallet.currency),
                    netFlow,
                    formattedNetFlow: formatCurrency(netFlow, wallet.currency),
                    totalTransactions,
                    creditCount,
                    debitCount
                },
                periodSummary: periodSummary || undefined,
                lastTransaction
            }
        });

    } catch (error) {
        console.error('Wallet Summary Error:', error);
        return res.status(500).json({
            success: false,
            message: 'Failed to retrieve wallet summary. Please try again.'
        });
    }
};

// ==========================================
// 5. GET /api/wallet/limits - Get Transaction Limits
// ==========================================
exports.getWalletLimits = async (req, res) => {
    try {
        const userId = req.user?.userId;

        if (!userId) {
            return res.status(401).json({
                success: false,
                message: 'Unauthorized access.'
            });
        }

        // Verify wallet
        const [wallets] = await db.execute(
            `SELECT id, user_id, currency, available_balance, status FROM wallets WHERE user_id = ? LIMIT 1`,
            [userId]
        );

        if (wallets.length === 0) {
            return res.status(404).json({
                success: false,
                message: 'Wallet not found for this user.'
            });
        }

        const wallet = wallets[0];
        const currentBalance = toDecimal(wallet.available_balance);

        // Fetch central KYC eligibility & financial limits
        const kycEligibility = await getCentralKycEligibility(userId);
        const kycStatus = kycEligibility.kycStatus;
        const isFullKyc = kycEligibility.isFullKyc;

        // Set financial limits based on RBI / PPI fintech guidelines via Central KYC Eligibility
        const walletTier = kycEligibility.walletTier;
        const maxWalletBalance = kycEligibility.maxWalletBalance;
        const perTransactionLimit = kycEligibility.perTransactionLimit;
        const dailyTransactionLimit = kycEligibility.dailyTransactionLimit;
        const monthlyTransactionLimit = kycEligibility.monthlyTransactionLimit;

        // Calculate current utilization for Today and Current Month from ledger_entries
        const [todayDebitRows] = await db.execute(
            `SELECT COALESCE(SUM(amount), 0) AS daily_spent
             FROM ledger_entries
             WHERE wallet_id = ? AND entry_type = 'debit' AND created_at >= CURDATE()`,
            [wallet.id]
        );
        const dailySpent = toDecimal(todayDebitRows[0]?.daily_spent);

        const [monthDebitRows] = await db.execute(
            `SELECT COALESCE(SUM(amount), 0) AS monthly_spent
             FROM ledger_entries
             WHERE wallet_id = ? AND entry_type = 'debit' 
               AND created_at >= DATE_FORMAT(NOW(), '%Y-%m-01 00:00:00')`,
            [wallet.id]
        );
        const monthlySpent = toDecimal(monthDebitRows[0]?.monthly_spent);

        // Calculate remaining headroom
        const dailyRemaining = toDecimal(Math.max(0, dailyTransactionLimit - dailySpent));
        const monthlyRemaining = toDecimal(Math.max(0, monthlyTransactionLimit - monthlySpent));
        const walletCapacityRemaining = toDecimal(Math.max(0, maxWalletBalance - currentBalance));

        return res.status(200).json({
            success: true,
            message: 'Transaction limits retrieved successfully.',
            data: {
                walletId: wallet.id,
                currency: wallet.currency,
                kycStatus,
                walletTier,
                isFullKyc,
                restrictionMessage: kycEligibility.restrictionMessage,
                currentBalance,
                formattedCurrentBalance: formatCurrency(currentBalance, wallet.currency),
                maxBalance: maxWalletBalance,
                formattedMaxBalance: formatCurrency(maxWalletBalance, wallet.currency),
                walletCapacityRemaining,
                formattedWalletCapacityRemaining: formatCurrency(walletCapacityRemaining, wallet.currency),
                limits: {
                    perTransactionLimit,
                    formattedPerTransactionLimit: formatCurrency(perTransactionLimit, wallet.currency),
                    dailyLimit: dailyTransactionLimit,
                    formattedDailyLimit: formatCurrency(dailyTransactionLimit, wallet.currency),
                    monthlyLimit: monthlyTransactionLimit,
                    formattedMonthlyLimit: formatCurrency(monthlyTransactionLimit, wallet.currency)
                },
                utilization: {
                    dailySpent,
                    formattedDailySpent: formatCurrency(dailySpent, wallet.currency),
                    dailyRemaining,
                    formattedDailyRemaining: formatCurrency(dailyRemaining, wallet.currency),
                    monthlySpent,
                    formattedMonthlySpent: formatCurrency(monthlySpent, wallet.currency),
                    monthlyRemaining,
                    formattedMonthlyRemaining: formatCurrency(monthlyRemaining, wallet.currency)
                }
            }
        });

    } catch (error) {
        console.error('Wallet Limits Error:', error);
        return res.status(500).json({
            success: false,
            message: 'Failed to retrieve transaction limits. Please try again.'
        });
    }
};

// ==========================================
// 6. POST /api/wallet/add-money - Deposit / Top-up Funds
// ==========================================
exports.addMoney = async (req, res) => {
    let connection;
    try {
        const userId = req.user?.userId;
        const amount = parseFloat(req.body.amount);
        const paymentMethod = req.body.paymentMethod || 'UPI';
        const sourceLabel = req.body.sourceLabel || '';
        const mpin = req.body.mpin;

        if (!userId) {
            return res.status(401).json({ success: false, message: 'Unauthorized access.' });
        }

        if (!amount || isNaN(amount) || amount <= 0) {
            return res.status(400).json({ success: false, message: 'Please enter a valid amount greater than ₹0.' });
        }

        if (amount > 100000) {
            return res.status(400).json({ success: false, message: 'Maximum top-up amount per transaction is ₹1,00,000.' });
        }

        connection = await db.getConnection();
        await connection.beginTransaction();

        const mpinCheck = await verifyUserMpin(userId, mpin, connection);
        if (!mpinCheck.ok) {
            await connection.rollback();
            return res.status(mpinCheck.status).json({
                success: false,
                code: mpinCheck.code,
                isLocked: Boolean(mpinCheck.isLocked),
                lockedUntil: mpinCheck.lockedUntil || null,
                remainingSeconds: mpinCheck.remainingSeconds || 0,
                remainingAttempts: mpinCheck.remainingAttempts,
                message: mpinCheck.message
            });
        }

        // Get user wallet & KYC cap (locked for atomic update)
        let [wallets] = await connection.execute('SELECT id, currency, available_balance FROM wallets WHERE user_id = ? LIMIT 1 FOR UPDATE', [userId]);
        if (wallets.length === 0) {
            await connection.execute('INSERT INTO wallets (user_id, currency, available_balance, status) VALUES (?, "INR", 0.00, "active")', [userId]);
            [wallets] = await connection.execute('SELECT id, currency, available_balance FROM wallets WHERE user_id = ? LIMIT 1 FOR UPDATE', [userId]);
        }
        const wallet = wallets[0];
        const prevBal = parseFloat(wallet.available_balance) || 0;
        const newBal = toDecimal(prevBal + amount);

        const kycEligibility = await getCentralKycEligibility(userId);
        const maxCap = kycEligibility.isFullKyc ? 200000 : 100000;
        if (newBal > maxCap) {
            await connection.rollback();
            const headroom = Math.max(0, maxCap - prevBal);
            return res.status(400).json({
                success: false,
                message: `Wallet capacity exceeded (${formatCurrency(maxCap)} max). You can add up to ${formatCurrency(headroom)}.${kycEligibility.restrictionMessage ? ' ' + kycEligibility.restrictionMessage : ''}`
            });
        }

        // 1. Update wallet balance
        await connection.execute('UPDATE wallets SET available_balance = ? WHERE id = ?', [newBal, wallet.id]);

        // 2. Create general transaction record first to obtain unique reference_id
        const refNum = `TOPUP-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
        const utrNumber = `UTR${Date.now().toString().slice(-9)}${Math.floor(100 + Math.random() * 900)}`;
        const methodDesc = sourceLabel ? `${paymentMethod} (${sourceLabel})` : paymentMethod;
        const [txRes] = await connection.execute(
            `INSERT INTO transactions (user_id, transaction_type, amount, status, description, created_at)
             VALUES (?, 'deposit', ?, 'completed', ?, NOW())`,
            [userId, amount, `Wallet top-up via ${methodDesc} (${refNum})`]
        );
        const txId = txRes.insertId;

        // 3. Create ledger transaction with unique txId
        const [ltRes] = await connection.execute(
            `INSERT INTO ledger_transactions (reference_type, reference_id, transaction_type, status, description, created_at)
             VALUES ('wallet_topup', ?, 'wallet_credit', 'completed', ?, NOW())`,
            [txId, `Funds added via ${methodDesc} (${refNum})`]
        );
        const ltId = ltRes.insertId;

        // 4. Create ledger entry
        await connection.execute(
            `INSERT INTO ledger_entries (ledger_transaction_id, wallet_id, entry_type, amount, created_at)
             VALUES (?, ?, 'credit', ?, NOW())`,
            [ltId, wallet.id, amount]
        );

        await connection.commit();

        // 5. Send notification
        try {
            const NotificationService = require('../services/notificationService');
            await NotificationService.notify({
                userId,
                title: 'Money Added to Wallet',
                message: `₹${amount.toLocaleString('en-IN', { minimumFractionDigits: 2 })} has been credited to your ApnaPay Wallet via ${methodDesc}.`,
                category: 'wallet',
                type: 'success'
            });
        } catch (_) { }

        return res.status(200).json({
            success: true,
            message: `₹${amount.toLocaleString('en-IN', { minimumFractionDigits: 2 })} successfully added to your wallet!`,
            data: {
                walletId: wallet.id,
                previousBalance: prevBal,
                availableBalance: newBal,
                formattedBalance: `₹${newBal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`,
                addedAmount: amount,
                paymentMethod,
                sourceLabel: methodDesc,
                referenceNumber: refNum,
                utrNumber,
                timestamp: new Date().toISOString()
            }
        });
    } catch (err) {
        if (connection) await connection.rollback().catch(() => {});
        console.error('Add Money Error:', err);
        return res.status(500).json({ success: false, message: 'Failed to add money to wallet.' });
    } finally {
        if (connection) connection.release();
    }
};

// ==========================================
// 12. POST /api/wallet/transfer/razorpay/create-order
// Validate recipient & amount, create Razorpay order for Money Transfer
// ==========================================
exports.createRazorpayTransferOrder = async (req, res) => {
    try {
        const userId = req.user?.userId;
        if (!userId) {
            return res.status(401).json({ success: false, message: 'Unauthorized access.' });
        }

        const rawRecipient = String(req.body?.recipient || '').trim();
        const passedRecipientName = String(req.body?.recipientName || '').trim().slice(0, 120) || null;
        const amount = parseFloat(req.body?.amount);
        const note = String(req.body?.note || '').trim().slice(0, 120);

        const classified = classifyRecipientIdentifier(rawRecipient);
        if (!classified.valid) {
            return res.status(400).json({ success: false, message: classified.reason });
        }
        if (!amount || isNaN(amount) || amount < 1) {
            return res.status(400).json({ success: false, message: 'Minimum transfer amount for Razorpay is ₹1.' });
        }
        if (amount > 100000) {
            return res.status(400).json({ success: false, message: 'Maximum transfer limit per transaction is ₹1,00,000.' });
        }

        const receiverUser = await resolveRecipientUser(classified.normalized);
        if (receiverUser && Number(receiverUser.id) === Number(userId)) {
            return res.status(400).json({ success: false, message: 'Cannot transfer money to your own account.' });
        }

        const effectiveReceiverName = receiverUser?.full_name || passedRecipientName || null;

        const order = await razorpayService.createOrder({
            userId,
            amountInRupees: toDecimal(amount),
            currency: 'INR',
            purpose: 'money_transfer',
            receiptPrefix: 'XFER',
            notes: {
                recipient: classified.normalized,
                recipientName: effectiveReceiverName || classified.normalized,
                transferType: classified.transferType
            },
            metadata: {
                recipient: classified.normalized,
                transferType: classified.transferType,
                receiverUserId: receiverUser?.id || null,
                receiverName: effectiveReceiverName,
                note
            }
        });

        return res.status(201).json({
            success: true,
            message: 'Razorpay money transfer order created.',
            data: order
        });
    } catch (err) {
        console.error('Create Razorpay Transfer Order Error:', err);
        return res.status(err.status || 500).json({
            success: false,
            message: err.message || 'Unable to initiate Razorpay money transfer order.'
        });
    }
};

// ==========================================
// 13. POST /api/wallet/transfer/razorpay/verify
// Verify Razorpay signature and complete Money Transfer atomically
// ==========================================
exports.verifyRazorpayTransfer = async (req, res) => {
    let connection;
    try {
        const userId = req.user?.userId;
        if (!userId) {
            return res.status(401).json({ success: false, message: 'Unauthorized access.' });
        }

        const {
            razorpay_order_id,
            razorpay_payment_id,
            razorpay_signature
        } = req.body || {};

        connection = await db.getConnection();
        await connection.beginTransaction();

        const verified = await razorpayService.verifyAndLockOrder({
            userId,
            razorpay_order_id,
            razorpay_payment_id,
            razorpay_signature,
            expectedPurpose: 'money_transfer',
            connection
        });

        let meta = {};
        try {
            meta = typeof verified.order.metadata === 'string'
                ? JSON.parse(verified.order.metadata)
                : (verified.order.metadata || {});
        } catch (_) {}

        const recipient = String(meta.recipient || req.body?.recipient || '').trim();
        const classified = classifyRecipientIdentifier(recipient);
        const normalizedRecipient = classified.valid ? classified.normalized : recipient;
        const transferType = meta.transferType || (classified.valid ? classified.transferType : 'Mobile Number Transfer');
        const passedRecipientName = String(meta.receiverName || req.body?.recipientName || '').trim().slice(0, 120) || null;
        const note = String(meta.note || req.body?.note || '').trim().slice(0, 120);
        const amount = toDecimal(verified.order.amount);

        if (verified.alreadyProcessed) {
            const [existingTx] = await connection.execute(
                `SELECT t.id, t.created_at FROM transactions t
                 JOIN payments p ON t.payment_id = p.id
                 WHERE p.provider_reference = ? AND t.user_id = ?
                 LIMIT 1`,
                [razorpay_payment_id, userId]
            );
            await connection.commit();
            const existingId = existingTx[0]?.id || null;
            return res.status(200).json({
                success: true,
                idempotentReplay: true,
                message: 'Money transfer already verified and completed.',
                data: {
                    transactionId: existingId,
                    transactionCode: existingId ? `TXN${existingId}` : razorpay_order_id,
                    transferredAmount: amount,
                    fee: 0,
                    totalDebit: amount,
                    recipient: passedRecipientName ? `${passedRecipientName} (${normalizedRecipient})` : normalizedRecipient,
                    recipientName: passedRecipientName || null,
                    recipientIdentifier: normalizedRecipient,
                    transferType,
                    paymentSource: `Razorpay (${String(verified.order.payment_method_used || 'Gateway').toUpperCase()})`,
                    status: 'SUCCESS',
                    note,
                    referenceNumber: verified.order.receipt || razorpay_order_id,
                    utrNumber: razorpay_payment_id,
                    rrn: razorpay_payment_id,
                    razorpayOrderId: razorpay_order_id,
                    razorpayPaymentId: razorpay_payment_id,
                    timestamp: existingTx[0]?.created_at || new Date().toISOString()
                }
            });
        }

        let receiverUser = null;
        try {
            receiverUser = await resolveRecipientUser(normalizedRecipient, connection);
        } catch (_) {}

        const methodUsed = String(verified.order.payment_method_used || 'razorpay').toUpperCase();
        const paymentSourceLabel = `Razorpay (${methodUsed})`;
        const refNum = verified.order.receipt || `RZP-${Date.now()}`;
        const effectiveReceiverName = receiverUser?.full_name || passedRecipientName || null;
        const recipientLabel = effectiveReceiverName ? `${effectiveReceiverName} (${normalizedRecipient})` : normalizedRecipient;

        const gatewayPaymentId = await razorpayService.recordGatewayPayment({
            connection,
            userId,
            amount,
            currency: verified.order.currency || 'INR',
            paymentMethod: 'razorpay',
            providerReference: razorpay_payment_id,
            description: `Money transfer to ${recipientLabel}${note ? ` - ${note}` : ''} (${refNum})`
        });

        const [txRes] = await connection.execute(
            `INSERT INTO transactions (user_id, payment_id, transaction_type, amount, status, description, created_at)
             VALUES (?, ?, 'transfer', ?, 'completed', ?, NOW())`,
            [
                userId,
                gatewayPaymentId,
                amount,
                `Money transfer to ${recipientLabel}${note ? ` - ${note}` : ''} via ${paymentSourceLabel} (${razorpay_payment_id})`.slice(0, 255)
            ]
        );
        const txId = txRes.insertId;

        // Credit receiver's ApnaPay Wallet if receiver is a registered ApnaPay user
        if (receiverUser && Number(receiverUser.id) !== Number(userId)) {
            try {
                let [rWallets] = await connection.execute('SELECT id, available_balance FROM wallets WHERE user_id = ? LIMIT 1 FOR UPDATE', [receiverUser.id]);
                if (rWallets.length === 0) {
                    await connection.execute('INSERT INTO wallets (user_id, currency, available_balance, status) VALUES (?, "INR", 0.00, "active")', [receiverUser.id]);
                    [rWallets] = await connection.execute('SELECT id, available_balance FROM wallets WHERE user_id = ? LIMIT 1 FOR UPDATE', [receiverUser.id]);
                }
                const rWallet = rWallets[0];
                const rNewBal = toDecimal((parseFloat(rWallet.available_balance) || 0) + amount);
                await connection.execute('UPDATE wallets SET available_balance = ? WHERE id = ?', [rNewBal, rWallet.id]);

                const [rTxRes] = await connection.execute(
                    `INSERT INTO transactions (user_id, payment_id, transaction_type, amount, status, description, created_at)
                     VALUES (?, ?, 'deposit', ?, 'completed', ?, NOW())`,
                    [receiverUser.id, gatewayPaymentId, amount, `Transfer received via Razorpay (${razorpay_payment_id})`]
                );
                const [rLtRes] = await connection.execute(
                    `INSERT INTO ledger_transactions (reference_type, reference_id, transaction_type, status, description, created_at)
                     VALUES ('wallet_transfer_in', ?, 'wallet_credit', 'completed', ?, NOW())`,
                    [rTxRes.insertId, `Transfer received via Razorpay (${razorpay_payment_id})`]
                );
                await connection.execute(
                    `INSERT INTO ledger_entries (ledger_transaction_id, wallet_id, entry_type, amount, created_at)
                     VALUES (?, ?, 'credit', ?, NOW())`,
                    [rLtRes.insertId, rWallet.id, amount]
                );
            } catch (_) {}
        }

        await connection.commit();

        try {
            const NotificationService = require('../services/notificationService');
            await NotificationService.notify({
                userId,
                title: 'Money Transfer Sent via Razorpay',
                message: `₹${amount.toLocaleString('en-IN', { minimumFractionDigits: 2 })} sent to ${recipientLabel} via ${paymentSourceLabel}. Payment ID: ${razorpay_payment_id}`,
                category: 'wallet',
                type: 'success'
            });
        } catch (_) {}

        return res.status(200).json({
            success: true,
            message: `₹${amount.toLocaleString('en-IN', { minimumFractionDigits: 2 })} sent to ${recipientLabel} via Razorpay!`,
            data: {
                transactionId: txId,
                transactionCode: `TXN${txId}`,
                transferredAmount: amount,
                fee: 0,
                totalDebit: amount,
                recipient: recipientLabel,
                recipientName: effectiveReceiverName,
                recipientIdentifier: normalizedRecipient,
                transferType,
                paymentSource: paymentSourceLabel,
                status: 'SUCCESS',
                note,
                referenceNumber: refNum,
                utrNumber: razorpay_payment_id,
                rrn: razorpay_payment_id,
                razorpayOrderId: razorpay_order_id,
                razorpayPaymentId: razorpay_payment_id,
                timestamp: new Date().toISOString()
            }
        });
    } catch (err) {
        if (connection) await connection.rollback().catch(() => {});
        console.error('Verify Razorpay Transfer Error:', err);
        return res.status(err.status || 500).json({
            success: false,
            code: err.code,
            message: err.message || 'Razorpay money transfer verification failed.'
        });
    } finally {
        if (connection) connection.release();
    }
};

// ==========================================
// 7. POST /api/wallet/withdraw - Withdraw Funds to Bank
// ==========================================
exports.withdrawMoney = async (req, res) => {
    let connection;
    try {
        const userId = req.user?.userId;
        const amount = parseFloat(req.body.amount);
        let bankName = req.body.bankName || 'Linked Bank Account';
        const bankAccountId = req.body.bankAccountId;
        const transferMode = (req.body.transferMode || 'IMPS').toUpperCase();
        let ifscCode = req.body.ifscCode || '';
        const mpin = req.body.mpin;

        if (!userId) {
            return res.status(401).json({ success: false, message: 'Unauthorized access.' });
        }

        if (!amount || isNaN(amount) || amount < 1) {
            return res.status(400).json({ success: false, message: 'Minimum withdrawal amount is ₹1.' });
        }

        connection = await db.getConnection();
        await connection.beginTransaction();

        const mpinCheck = await verifyUserMpin(userId, mpin, connection);
        if (!mpinCheck.ok) {
            await connection.rollback();
            return res.status(mpinCheck.status).json({
                success: false,
                code: mpinCheck.code,
                isLocked: Boolean(mpinCheck.isLocked),
                lockedUntil: mpinCheck.lockedUntil || null,
                remainingSeconds: mpinCheck.remainingSeconds || 0,
                remainingAttempts: mpinCheck.remainingAttempts,
                message: mpinCheck.message
            });
        }

        // If bankAccountId is provided, verify ownership & pull real bank details
        if (bankAccountId) {
            try {
                const [bankRows] = await connection.execute(
                    'SELECT bank_name, account_last4, ifsc_code FROM bank_accounts WHERE id = ? AND user_id = ? LIMIT 1',
                    [bankAccountId, userId]
                );
                if (bankRows.length > 0) {
                    const acc = bankRows[0];
                    const last4 = String(acc.account_last4 || '').slice(-4);
                    bankName = `${acc.bank_name}${last4 ? ` - XX${last4}` : ''}`;
                    ifscCode = acc.ifsc_code || ifscCode;
                }
            } catch (_) { }
        }

        const [wallets] = await connection.execute('SELECT id, currency, available_balance FROM wallets WHERE user_id = ? LIMIT 1 FOR UPDATE', [userId]);
        if (wallets.length === 0) {
            await connection.rollback();
            return res.status(404).json({ success: false, message: 'Wallet not found.' });
        }

        const wallet = wallets[0];
        const prevBal = parseFloat(wallet.available_balance) || 0;

        if (prevBal < amount) {
            await connection.rollback();
            return res.status(400).json({
                success: false,
                message: `Insufficient wallet balance. Available balance: ₹${prevBal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`
            });
        }

        const newBal = toDecimal(prevBal - amount);

        // 1. Update wallet balance
        await connection.execute('UPDATE wallets SET available_balance = ? WHERE id = ?', [newBal, wallet.id]);

        // 2. Create general transaction record first to obtain unique reference_id
        const refNum = `WTH-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
        const utrNumber = `${transferMode}${Date.now().toString().slice(-9)}${Math.floor(10 + Math.random() * 90)}`;
        const [txRes] = await connection.execute(
            `INSERT INTO transactions (user_id, transaction_type, amount, status, description, created_at)
             VALUES (?, 'withdrawal', ?, 'completed', ?, NOW())`,
            [userId, amount, `${transferMode} withdrawal to ${bankName} (${refNum})`]
        );
        const txId = txRes.insertId;

        // 3. Create ledger transaction with unique txId
        const [ltRes] = await connection.execute(
            `INSERT INTO ledger_transactions (reference_type, reference_id, transaction_type, status, description, created_at)
             VALUES ('wallet_withdrawal', ?, 'wallet_debit', 'completed', ?, NOW())`,
            [txId, `${transferMode} withdrawal to ${bankName} (${refNum})`]
        );
        const ltId = ltRes.insertId;

        // 4. Create ledger entry
        await connection.execute(
            `INSERT INTO ledger_entries (ledger_transaction_id, wallet_id, entry_type, amount, created_at)
             VALUES (?, ?, 'debit', ?, NOW())`,
            [ltId, wallet.id, amount]
        );

        await connection.commit();

        // 5. Send notification
        try {
            const NotificationService = require('../services/notificationService');
            await NotificationService.notify({
                userId,
                title: 'Withdrawal Processed',
                message: `₹${amount.toLocaleString('en-IN', { minimumFractionDigits: 2 })} has been debited from your wallet via ${transferMode} to ${bankName}.`,
                category: 'wallet',
                type: 'success'
            });
        } catch (_) { }

        return res.status(200).json({
            success: true,
            message: `₹${amount.toLocaleString('en-IN', { minimumFractionDigits: 2 })} withdrawn via ${transferMode} to ${bankName}.`,
            data: {
                walletId: wallet.id,
                previousBalance: prevBal,
                availableBalance: newBal,
                formattedBalance: `₹${newBal.toLocaleString('en-IN', { minimumFractionDigits: 2 })}`,
                withdrawnAmount: amount,
                bankName,
                ifscCode,
                transferMode,
                referenceNumber: refNum,
                utrNumber,
                timestamp: new Date().toISOString()
            }
        });
    } catch (err) {
        if (connection) await connection.rollback().catch(() => {});
        console.error('Withdraw Money Error:', err);
        return res.status(500).json({ success: false, message: 'Failed to process withdrawal.' });
    } finally {
        if (connection) connection.release();
    }
};

// ==========================================
// 12. POST /api/wallet/transfer/razorpay/create-order
// Validate recipient & amount, create Razorpay order for Money Transfer
// ==========================================
exports.createRazorpayTransferOrder = async (req, res) => {
    try {
        const userId = req.user?.userId;
        if (!userId) {
            return res.status(401).json({ success: false, message: 'Unauthorized access.' });
        }

        const rawRecipient = String(req.body?.recipient || '').trim();
        const passedRecipientName = String(req.body?.recipientName || '').trim().slice(0, 120) || null;
        const amount = parseFloat(req.body?.amount);
        const note = String(req.body?.note || '').trim().slice(0, 120);

        const classified = classifyRecipientIdentifier(rawRecipient);
        if (!classified.valid) {
            return res.status(400).json({ success: false, message: classified.reason });
        }
        if (!amount || isNaN(amount) || amount < 1) {
            return res.status(400).json({ success: false, message: 'Minimum transfer amount for Razorpay is ₹1.' });
        }
        if (amount > 100000) {
            return res.status(400).json({ success: false, message: 'Maximum transfer limit per transaction is ₹1,00,000.' });
        }

        const receiverUser = await resolveRecipientUser(classified.normalized);
        if (receiverUser && Number(receiverUser.id) === Number(userId)) {
            return res.status(400).json({ success: false, message: 'Cannot transfer money to your own account.' });
        }

        const effectiveReceiverName = receiverUser?.full_name || passedRecipientName || null;

        const order = await razorpayService.createOrder({
            userId,
            amountInRupees: toDecimal(amount),
            currency: 'INR',
            purpose: 'money_transfer',
            receiptPrefix: 'XFER',
            notes: {
                recipient: classified.normalized,
                recipientName: effectiveReceiverName || classified.normalized,
                transferType: classified.transferType
            },
            metadata: {
                recipient: classified.normalized,
                transferType: classified.transferType,
                receiverUserId: receiverUser?.id || null,
                receiverName: effectiveReceiverName,
                note
            }
        });

        return res.status(201).json({
            success: true,
            message: 'Razorpay money transfer order created.',
            data: order
        });
    } catch (err) {
        console.error('Create Razorpay Transfer Order Error:', err);
        return res.status(err.status || 500).json({
            success: false,
            message: err.message || 'Unable to initiate Razorpay money transfer order.'
        });
    }
};

// ==========================================
// 13. POST /api/wallet/transfer/razorpay/verify
// Verify Razorpay signature and complete Money Transfer atomically
// ==========================================
exports.verifyRazorpayTransfer = async (req, res) => {
    let connection;
    try {
        const userId = req.user?.userId;
        if (!userId) {
            return res.status(401).json({ success: false, message: 'Unauthorized access.' });
        }

        const {
            razorpay_order_id,
            razorpay_payment_id,
            razorpay_signature
        } = req.body || {};

        connection = await db.getConnection();
        await connection.beginTransaction();

        const verified = await razorpayService.verifyAndLockOrder({
            userId,
            razorpay_order_id,
            razorpay_payment_id,
            razorpay_signature,
            expectedPurpose: 'money_transfer',
            connection
        });

        let meta = {};
        try {
            meta = typeof verified.order.metadata === 'string'
                ? JSON.parse(verified.order.metadata)
                : (verified.order.metadata || {});
        } catch (_) {}

        const recipient = String(meta.recipient || req.body?.recipient || '').trim();
        const classified = classifyRecipientIdentifier(recipient);
        const normalizedRecipient = classified.valid ? classified.normalized : recipient;
        const transferType = meta.transferType || (classified.valid ? classified.transferType : 'Mobile Number Transfer');
        const passedRecipientName = String(meta.receiverName || req.body?.recipientName || '').trim().slice(0, 120) || null;
        const note = String(meta.note || req.body?.note || '').trim().slice(0, 120);
        const amount = toDecimal(verified.order.amount);

        if (verified.alreadyProcessed) {
            const [existingTx] = await connection.execute(
                `SELECT t.id, t.created_at FROM transactions t
                 JOIN payments p ON t.payment_id = p.id
                 WHERE p.provider_reference = ? AND t.user_id = ?
                 LIMIT 1`,
                [razorpay_payment_id, userId]
            );
            await connection.commit();
            const existingId = existingTx[0]?.id || null;
            return res.status(200).json({
                success: true,
                idempotentReplay: true,
                message: 'Money transfer already verified and completed.',
                data: {
                    transactionId: existingId,
                    transactionCode: existingId ? `TXN${existingId}` : razorpay_order_id,
                    transferredAmount: amount,
                    fee: 0,
                    totalDebit: amount,
                    recipient: passedRecipientName ? `${passedRecipientName} (${normalizedRecipient})` : normalizedRecipient,
                    recipientName: passedRecipientName || null,
                    recipientIdentifier: normalizedRecipient,
                    transferType,
                    paymentSource: `Razorpay (${String(verified.order.payment_method_used || 'Gateway').toUpperCase()})`,
                    status: 'SUCCESS',
                    note,
                    referenceNumber: verified.order.receipt || razorpay_order_id,
                    utrNumber: razorpay_payment_id,
                    rrn: razorpay_payment_id,
                    razorpayOrderId: razorpay_order_id,
                    razorpayPaymentId: razorpay_payment_id,
                    timestamp: existingTx[0]?.created_at || new Date().toISOString()
                }
            });
        }

        let receiverUser = null;
        try {
            receiverUser = await resolveRecipientUser(normalizedRecipient, connection);
        } catch (_) {}

        const methodUsed = String(verified.order.payment_method_used || 'razorpay').toUpperCase();
        const paymentSourceLabel = `Razorpay (${methodUsed})`;
        const refNum = verified.order.receipt || `RZP-${Date.now()}`;
        const effectiveReceiverName = receiverUser?.full_name || passedRecipientName || null;
        const recipientLabel = effectiveReceiverName ? `${effectiveReceiverName} (${normalizedRecipient})` : normalizedRecipient;

        const gatewayPaymentId = await razorpayService.recordGatewayPayment({
            connection,
            userId,
            amount,
            currency: verified.order.currency || 'INR',
            paymentMethod: 'razorpay',
            providerReference: razorpay_payment_id,
            description: `Money transfer to ${recipientLabel}${note ? ` - ${note}` : ''} (${refNum})`
        });

        const [txRes] = await connection.execute(
            `INSERT INTO transactions (user_id, payment_id, transaction_type, amount, status, description, created_at)
             VALUES (?, ?, 'transfer', ?, 'completed', ?, NOW())`,
            [
                userId,
                gatewayPaymentId,
                amount,
                `Money transfer to ${recipientLabel}${note ? ` - ${note}` : ''} via ${paymentSourceLabel} (${razorpay_payment_id})`.slice(0, 255)
            ]
        );
        const txId = txRes.insertId;

        // Credit receiver's ApnaPay Wallet if receiver is a registered ApnaPay user
        if (receiverUser && Number(receiverUser.id) !== Number(userId)) {
            try {
                let [rWallets] = await connection.execute('SELECT id, available_balance FROM wallets WHERE user_id = ? LIMIT 1 FOR UPDATE', [receiverUser.id]);
                if (rWallets.length === 0) {
                    await connection.execute('INSERT INTO wallets (user_id, currency, available_balance, status) VALUES (?, "INR", 0.00, "active")', [receiverUser.id]);
                    [rWallets] = await connection.execute('SELECT id, available_balance FROM wallets WHERE user_id = ? LIMIT 1 FOR UPDATE', [receiverUser.id]);
                }
                const rWallet = rWallets[0];
                const rNewBal = toDecimal((parseFloat(rWallet.available_balance) || 0) + amount);
                await connection.execute('UPDATE wallets SET available_balance = ? WHERE id = ?', [rNewBal, rWallet.id]);

                const [rTxRes] = await connection.execute(
                    `INSERT INTO transactions (user_id, payment_id, transaction_type, amount, status, description, created_at)
                     VALUES (?, ?, 'deposit', ?, 'completed', ?, NOW())`,
                    [receiverUser.id, gatewayPaymentId, amount, `Transfer received via Razorpay (${razorpay_payment_id})`]
                );
                const [rLtRes] = await connection.execute(
                    `INSERT INTO ledger_transactions (reference_type, reference_id, transaction_type, status, description, created_at)
                     VALUES ('wallet_transfer_in', ?, 'wallet_credit', 'completed', ?, NOW())`,
                    [rTxRes.insertId, `Transfer received via Razorpay (${razorpay_payment_id})`]
                );
                await connection.execute(
                    `INSERT INTO ledger_entries (ledger_transaction_id, wallet_id, entry_type, amount, created_at)
                     VALUES (?, ?, 'credit', ?, NOW())`,
                    [rLtRes.insertId, rWallet.id, amount]
                );
            } catch (_) {}
        }

        await connection.commit();

        try {
            const NotificationService = require('../services/notificationService');
            await NotificationService.notify({
                userId,
                title: 'Money Transfer Sent via Razorpay',
                message: `₹${amount.toLocaleString('en-IN', { minimumFractionDigits: 2 })} sent to ${recipientLabel} via ${paymentSourceLabel}. Payment ID: ${razorpay_payment_id}`,
                category: 'wallet',
                type: 'success'
            });
        } catch (_) {}

        return res.status(200).json({
            success: true,
            message: `₹${amount.toLocaleString('en-IN', { minimumFractionDigits: 2 })} sent to ${recipientLabel} via Razorpay!`,
            data: {
                transactionId: txId,
                transactionCode: `TXN${txId}`,
                transferredAmount: amount,
                fee: 0,
                totalDebit: amount,
                recipient: recipientLabel,
                recipientName: effectiveReceiverName,
                recipientIdentifier: normalizedRecipient,
                transferType,
                paymentSource: paymentSourceLabel,
                status: 'SUCCESS',
                note,
                referenceNumber: refNum,
                utrNumber: razorpay_payment_id,
                rrn: razorpay_payment_id,
                razorpayOrderId: razorpay_order_id,
                razorpayPaymentId: razorpay_payment_id,
                timestamp: new Date().toISOString()
            }
        });
    } catch (err) {
        if (connection) await connection.rollback().catch(() => {});
        console.error('Verify Razorpay Transfer Error:', err);
        return res.status(err.status || 500).json({
            success: false,
            code: err.code,
            message: err.message || 'Razorpay money transfer verification failed.'
        });
    } finally {
        if (connection) connection.release();
    }
};

// Helper: Resolve internal ApnaPay recipient by phone, UPI handle, or WLT-ID
async function resolveRecipientUser(recipientInput, conn = db) {
    const recipient = String(recipientInput || '').trim();
    if (!recipient) return null;
    const digits = recipient.replace(/\D/g, '').slice(-10);

    if (recipient.toUpperCase().startsWith('WLT-') || recipient.toUpperCase().startsWith('#WLT-')) {
        const wId = parseInt(recipient.replace(/\D/g, ''), 10);
        if (wId) {
            const [wRows] = await conn.execute(
                'SELECT u.id, u.full_name, u.phone FROM wallets w JOIN users u ON w.user_id = u.id WHERE w.id = ? LIMIT 1',
                [wId]
            );
            if (wRows.length > 0) return { ...wRows[0], matchType: 'ApnaPay Wallet' };
        }
    } else if (recipient.includes('@')) {
        const [uRows] = await conn.execute(
            'SELECT u.id, u.full_name, u.phone FROM upi_handles uh JOIN users u ON uh.user_id = u.id WHERE uh.upi_id = ? LIMIT 1',
            [recipient.toLowerCase()]
        );
        if (uRows.length > 0) return { ...uRows[0], matchType: 'UPI ID' };
    } else if (digits.length === 10) {
        const [uRows] = await conn.execute(
            'SELECT id, full_name, phone FROM users WHERE RIGHT(REPLACE(phone, " ", ""), 10) = ? LIMIT 1',
            [digits]
        );
        if (uRows.length > 0) return { ...uRows[0], matchType: 'Mobile Number' };
    }
    return null;
}

// Helper: Validate and classify recipient identifier (Mobile, UPI ID, Wallet ID)
function classifyRecipientIdentifier(recipientInput) {
    const raw = String(recipientInput || '').trim();
    if (!raw) return { valid: false, reason: 'Recipient mobile number or UPI ID is required.' };

    if (raw.toUpperCase().startsWith('WLT-') || raw.toUpperCase().startsWith('#WLT-')) {
        const wId = parseInt(raw.replace(/\D/g, ''), 10);
        if (!wId) return { valid: false, reason: 'Invalid Wallet ID format (e.g. WLT-12).' };
        return { valid: true, normalized: raw.toUpperCase(), transferType: 'Wallet Transfer' };
    }

    if (raw.includes('@')) {
        const cleanUpi = raw.toLowerCase();
        if (!/^[a-z0-9._-]{2,}@[a-z0-9]{2,}$/i.test(cleanUpi)) {
            return { valid: false, reason: 'Enter a valid UPI ID (e.g. name@apnapay or 9876543210@upi).' };
        }
        return { valid: true, normalized: cleanUpi, transferType: 'UPI Transfer' };
    }

    const digits = raw.replace(/\D/g, '');
    const indianMobile = digits.length === 12 && digits.startsWith('91') ? digits.slice(2) : digits;
    if (!/^[6-9]\d{9}$/.test(indianMobile)) {
        return { valid: false, reason: 'Enter a valid 10-digit Indian mobile number or UPI ID.' };
    }
    return { valid: true, normalized: indianMobile, transferType: 'Mobile Number Transfer' };
}

// ==========================================
// 7B. GET /api/wallet/recipient-lookup - Resolve recipient before confirmation
// ==========================================
exports.lookupRecipient = async (req, res) => {
    try {
        const userId = req.user?.userId;
        if (!userId) {
            return res.status(401).json({ success: false, message: 'Unauthorized access.' });
        }

        const rawRecipient = String(req.query?.recipient || '').trim();
        const classified = classifyRecipientIdentifier(rawRecipient);
        if (!classified.valid) {
            return res.status(400).json({ success: false, message: classified.reason });
        }

        const receiverUser = await resolveRecipientUser(classified.normalized);
        const selfTransfer = Boolean(receiverUser && Number(receiverUser.id) === Number(userId));

        return res.status(200).json({
            success: true,
            data: {
                recipient: classified.normalized,
                transferType: classified.transferType,
                isRegisteredUser: Boolean(receiverUser),
                selfTransfer,
                recipientName: receiverUser?.full_name || null,
                recipientPhone: receiverUser?.phone || (classified.transferType === 'Mobile Number Transfer' ? classified.normalized : null),
                verifiedLabel: selfTransfer
                    ? 'Cannot transfer to your own account'
                    : receiverUser
                        ? 'Verified ApnaPay Recipient'
                        : 'Demo External UPI / Mobile Recipient'
            }
        });
    } catch (err) {
        console.error('Recipient Lookup Error:', err);
        return res.status(500).json({ success: false, message: 'Unable to verify recipient details.' });
    }
};

// ==========================================
// 12. POST /api/wallet/transfer/razorpay/create-order
// Validate recipient & amount, create Razorpay order for Money Transfer
// ==========================================
exports.createRazorpayTransferOrder = async (req, res) => {
    try {
        const userId = req.user?.userId;
        if (!userId) {
            return res.status(401).json({ success: false, message: 'Unauthorized access.' });
        }

        const rawRecipient = String(req.body?.recipient || '').trim();
        const passedRecipientName = String(req.body?.recipientName || '').trim().slice(0, 120) || null;
        const amount = parseFloat(req.body?.amount);
        const note = String(req.body?.note || '').trim().slice(0, 120);

        const classified = classifyRecipientIdentifier(rawRecipient);
        if (!classified.valid) {
            return res.status(400).json({ success: false, message: classified.reason });
        }
        if (!amount || isNaN(amount) || amount < 1) {
            return res.status(400).json({ success: false, message: 'Minimum transfer amount for Razorpay is ₹1.' });
        }
        if (amount > 100000) {
            return res.status(400).json({ success: false, message: 'Maximum transfer limit per transaction is ₹1,00,000.' });
        }

        const receiverUser = await resolveRecipientUser(classified.normalized);
        if (receiverUser && Number(receiverUser.id) === Number(userId)) {
            return res.status(400).json({ success: false, message: 'Cannot transfer money to your own account.' });
        }

        const effectiveReceiverName = receiverUser?.full_name || passedRecipientName || null;

        const order = await razorpayService.createOrder({
            userId,
            amountInRupees: toDecimal(amount),
            currency: 'INR',
            purpose: 'money_transfer',
            receiptPrefix: 'XFER',
            notes: {
                recipient: classified.normalized,
                recipientName: effectiveReceiverName || classified.normalized,
                transferType: classified.transferType
            },
            metadata: {
                recipient: classified.normalized,
                transferType: classified.transferType,
                receiverUserId: receiverUser?.id || null,
                receiverName: effectiveReceiverName,
                note
            }
        });

        return res.status(201).json({
            success: true,
            message: 'Razorpay money transfer order created.',
            data: order
        });
    } catch (err) {
        console.error('Create Razorpay Transfer Order Error:', err);
        return res.status(err.status || 500).json({
            success: false,
            message: err.message || 'Unable to initiate Razorpay money transfer order.'
        });
    }
};

// ==========================================
// 13. POST /api/wallet/transfer/razorpay/verify
// Verify Razorpay signature and complete Money Transfer atomically
// ==========================================
exports.verifyRazorpayTransfer = async (req, res) => {
    let connection;
    try {
        const userId = req.user?.userId;
        if (!userId) {
            return res.status(401).json({ success: false, message: 'Unauthorized access.' });
        }

        const {
            razorpay_order_id,
            razorpay_payment_id,
            razorpay_signature
        } = req.body || {};

        connection = await db.getConnection();
        await connection.beginTransaction();

        const verified = await razorpayService.verifyAndLockOrder({
            userId,
            razorpay_order_id,
            razorpay_payment_id,
            razorpay_signature,
            expectedPurpose: 'money_transfer',
            connection
        });

        let meta = {};
        try {
            meta = typeof verified.order.metadata === 'string'
                ? JSON.parse(verified.order.metadata)
                : (verified.order.metadata || {});
        } catch (_) {}

        const recipient = String(meta.recipient || req.body?.recipient || '').trim();
        const classified = classifyRecipientIdentifier(recipient);
        const normalizedRecipient = classified.valid ? classified.normalized : recipient;
        const transferType = meta.transferType || (classified.valid ? classified.transferType : 'Mobile Number Transfer');
        const passedRecipientName = String(meta.receiverName || req.body?.recipientName || '').trim().slice(0, 120) || null;
        const note = String(meta.note || req.body?.note || '').trim().slice(0, 120);
        const amount = toDecimal(verified.order.amount);

        if (verified.alreadyProcessed) {
            const [existingTx] = await connection.execute(
                `SELECT t.id, t.created_at FROM transactions t
                 JOIN payments p ON t.payment_id = p.id
                 WHERE p.provider_reference = ? AND t.user_id = ?
                 LIMIT 1`,
                [razorpay_payment_id, userId]
            );
            await connection.commit();
            const existingId = existingTx[0]?.id || null;
            return res.status(200).json({
                success: true,
                idempotentReplay: true,
                message: 'Money transfer already verified and completed.',
                data: {
                    transactionId: existingId,
                    transactionCode: existingId ? `TXN${existingId}` : razorpay_order_id,
                    transferredAmount: amount,
                    fee: 0,
                    totalDebit: amount,
                    recipient: passedRecipientName ? `${passedRecipientName} (${normalizedRecipient})` : normalizedRecipient,
                    recipientName: passedRecipientName || null,
                    recipientIdentifier: normalizedRecipient,
                    transferType,
                    paymentSource: `Razorpay (${String(verified.order.payment_method_used || 'Gateway').toUpperCase()})`,
                    status: 'SUCCESS',
                    note,
                    referenceNumber: verified.order.receipt || razorpay_order_id,
                    utrNumber: razorpay_payment_id,
                    rrn: razorpay_payment_id,
                    razorpayOrderId: razorpay_order_id,
                    razorpayPaymentId: razorpay_payment_id,
                    timestamp: existingTx[0]?.created_at || new Date().toISOString()
                }
            });
        }

        let receiverUser = null;
        try {
            receiverUser = await resolveRecipientUser(normalizedRecipient, connection);
        } catch (_) {}

        const methodUsed = String(verified.order.payment_method_used || 'razorpay').toUpperCase();
        const paymentSourceLabel = `Razorpay (${methodUsed})`;
        const refNum = verified.order.receipt || `RZP-${Date.now()}`;
        const effectiveReceiverName = receiverUser?.full_name || passedRecipientName || null;
        const recipientLabel = effectiveReceiverName ? `${effectiveReceiverName} (${normalizedRecipient})` : normalizedRecipient;

        const gatewayPaymentId = await razorpayService.recordGatewayPayment({
            connection,
            userId,
            amount,
            currency: verified.order.currency || 'INR',
            paymentMethod: 'razorpay',
            providerReference: razorpay_payment_id,
            description: `Money transfer to ${recipientLabel}${note ? ` - ${note}` : ''} (${refNum})`
        });

        const [txRes] = await connection.execute(
            `INSERT INTO transactions (user_id, payment_id, transaction_type, amount, status, description, created_at)
             VALUES (?, ?, 'transfer', ?, 'completed', ?, NOW())`,
            [
                userId,
                gatewayPaymentId,
                amount,
                `Money transfer to ${recipientLabel}${note ? ` - ${note}` : ''} via ${paymentSourceLabel} (${razorpay_payment_id})`.slice(0, 255)
            ]
        );
        const txId = txRes.insertId;

        // Credit receiver's ApnaPay Wallet if receiver is a registered ApnaPay user
        if (receiverUser && Number(receiverUser.id) !== Number(userId)) {
            try {
                let [rWallets] = await connection.execute('SELECT id, available_balance FROM wallets WHERE user_id = ? LIMIT 1 FOR UPDATE', [receiverUser.id]);
                if (rWallets.length === 0) {
                    await connection.execute('INSERT INTO wallets (user_id, currency, available_balance, status) VALUES (?, "INR", 0.00, "active")', [receiverUser.id]);
                    [rWallets] = await connection.execute('SELECT id, available_balance FROM wallets WHERE user_id = ? LIMIT 1 FOR UPDATE', [receiverUser.id]);
                }
                const rWallet = rWallets[0];
                const rNewBal = toDecimal((parseFloat(rWallet.available_balance) || 0) + amount);
                await connection.execute('UPDATE wallets SET available_balance = ? WHERE id = ?', [rNewBal, rWallet.id]);

                const [rTxRes] = await connection.execute(
                    `INSERT INTO transactions (user_id, payment_id, transaction_type, amount, status, description, created_at)
                     VALUES (?, ?, 'deposit', ?, 'completed', ?, NOW())`,
                    [receiverUser.id, gatewayPaymentId, amount, `Transfer received via Razorpay (${razorpay_payment_id})`]
                );
                const [rLtRes] = await connection.execute(
                    `INSERT INTO ledger_transactions (reference_type, reference_id, transaction_type, status, description, created_at)
                     VALUES ('wallet_transfer_in', ?, 'wallet_credit', 'completed', ?, NOW())`,
                    [rTxRes.insertId, `Transfer received via Razorpay (${razorpay_payment_id})`]
                );
                await connection.execute(
                    `INSERT INTO ledger_entries (ledger_transaction_id, wallet_id, entry_type, amount, created_at)
                     VALUES (?, ?, 'credit', ?, NOW())`,
                    [rLtRes.insertId, rWallet.id, amount]
                );
            } catch (_) {}
        }

        await connection.commit();

        try {
            const NotificationService = require('../services/notificationService');
            await NotificationService.notify({
                userId,
                title: 'Money Transfer Sent via Razorpay',
                message: `₹${amount.toLocaleString('en-IN', { minimumFractionDigits: 2 })} sent to ${recipientLabel} via ${paymentSourceLabel}. Payment ID: ${razorpay_payment_id}`,
                category: 'wallet',
                type: 'success'
            });
        } catch (_) {}

        return res.status(200).json({
            success: true,
            message: `₹${amount.toLocaleString('en-IN', { minimumFractionDigits: 2 })} sent to ${recipientLabel} via Razorpay!`,
            data: {
                transactionId: txId,
                transactionCode: `TXN${txId}`,
                transferredAmount: amount,
                fee: 0,
                totalDebit: amount,
                recipient: recipientLabel,
                recipientName: effectiveReceiverName,
                recipientIdentifier: normalizedRecipient,
                transferType,
                paymentSource: paymentSourceLabel,
                status: 'SUCCESS',
                note,
                referenceNumber: refNum,
                utrNumber: razorpay_payment_id,
                rrn: razorpay_payment_id,
                razorpayOrderId: razorpay_order_id,
                razorpayPaymentId: razorpay_payment_id,
                timestamp: new Date().toISOString()
            }
        });
    } catch (err) {
        if (connection) await connection.rollback().catch(() => {});
        console.error('Verify Razorpay Transfer Error:', err);
        return res.status(err.status || 500).json({
            success: false,
            code: err.code,
            message: err.message || 'Razorpay money transfer verification failed.'
        });
    } finally {
        if (connection) connection.release();
    }
};

// ==========================================
// 8. POST /api/wallet/transfer - Wallet-to-Wallet Transfer
// ==========================================
exports.transferWallet = async (req, res) => {
    let connection;
    try {
        const userId = req.user?.userId;
        const amount = parseFloat(req.body.amount);
        const rawRecipient = String(req.body.recipient || '').trim();
        const passedRecipientName = String(req.body.recipientName || '').trim().slice(0, 120) || null;
        const note = String(req.body.note || '').trim().slice(0, 120);
        const mpin = req.body.mpin;
        const idempotencyKey = req.body.idempotencyKey ? String(req.body.idempotencyKey).trim().slice(0, 80) : '';

        if (!userId) {
            return res.status(401).json({ success: false, message: 'Unauthorized access.' });
        }

        const classified = classifyRecipientIdentifier(rawRecipient);
        if (!classified.valid) {
            return res.status(400).json({ success: false, message: classified.reason });
        }
        const recipient = classified.normalized;

        if (!amount || isNaN(amount) || amount < 1) {
            return res.status(400).json({ success: false, message: 'Please enter a valid transfer amount (minimum ₹1).' });
        }
        if (amount > 100000) {
            return res.status(400).json({ success: false, message: 'Maximum transfer limit per transaction is ₹1,00,000.' });
        }

        connection = await db.getConnection();
        await connection.beginTransaction();

        const [wallets] = await connection.execute('SELECT id, currency, available_balance FROM wallets WHERE user_id = ? LIMIT 1 FOR UPDATE', [userId]);
        if (wallets.length === 0) {
            await connection.rollback();
            return res.status(404).json({ success: false, message: 'Wallet not found.' });
        }

        const senderWallet = wallets[0];
        const prevBal = parseFloat(senderWallet.available_balance) || 0;

        // Idempotency / duplicate-request prevention inside locked transaction
        if (idempotencyKey) {
            const [dupRows] = await connection.execute(
                `SELECT id, amount, status, description, created_at FROM transactions
                 WHERE user_id = ? AND transaction_type = 'transfer' AND description LIKE ?
                 LIMIT 1`,
                [userId, `%[${idempotencyKey}]%`]
            );
            if (dupRows.length > 0) {
                await connection.rollback();
                const prevTxn = dupRows[0];
                return res.status(200).json({
                    success: true,
                    idempotentReplay: true,
                    message: 'Transfer already processed.',
                    data: {
                        transactionId: prevTxn.id,
                        transactionCode: `TXN${prevTxn.id}`,
                        walletId: senderWallet.id,
                        availableBalance: prevBal,
                        formattedBalance: formatCurrency(prevBal),
                        transferredAmount: Number(prevTxn.amount),
                        fee: 0,
                        totalDebit: Number(prevTxn.amount),
                        recipient,
                        recipientIdentifier: recipient,
                        transferType: classified.transferType,
                        paymentSource: 'ApnaPay Wallet',
                        status: 'SUCCESS',
                        note,
                        referenceNumber: idempotencyKey,
                        utrNumber: `WLT${String(prevTxn.id).padStart(9, '0')}`,
                        rrn: `WLT${String(prevTxn.id).padStart(9, '0')}`,
                        timestamp: prevTxn.created_at
                    }
                });
            }
        }

        const mpinCheck = await verifyUserMpin(userId, mpin, connection);
        if (!mpinCheck.ok) {
            await connection.rollback();
            return res.status(mpinCheck.status).json({
                success: false,
                code: mpinCheck.code,
                isLocked: Boolean(mpinCheck.isLocked),
                lockedUntil: mpinCheck.lockedUntil || null,
                remainingSeconds: mpinCheck.remainingSeconds || 0,
                remainingAttempts: mpinCheck.remainingAttempts,
                message: mpinCheck.message
            });
        }

        if (prevBal < amount) {
            await connection.rollback();
            return res.status(400).json({
                success: false,
                message: `Insufficient wallet balance. Available balance: ${formatCurrency(prevBal)}`
            });
        }

        // Lookup optional internal receiver by phone, UPI handle, or WLT-ID
        let receiverUser = null;
        try {
            receiverUser = await resolveRecipientUser(recipient, connection);
        } catch (_) { }

        if (receiverUser && Number(receiverUser.id) === Number(userId)) {
            await connection.rollback();
            return res.status(400).json({ success: false, message: 'Cannot transfer to your own wallet.' });
        }

        const newBal = toDecimal(prevBal - amount);
        await connection.execute('UPDATE wallets SET available_balance = ? WHERE id = ?', [newBal, senderWallet.id]);

        const refNum = `WLTTR-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
        const utrNumber = `WLT${Date.now().toString().slice(-9)}${Math.floor(10 + Math.random() * 90)}`;
        const effectiveReceiverName = receiverUser?.full_name || passedRecipientName || null;
        const recipientLabel = effectiveReceiverName ? `${effectiveReceiverName} (${recipient})` : recipient;
        const idempTag = idempotencyKey ? ` [${idempotencyKey}]` : '';
        const desc = `Wallet transfer to ${recipientLabel}${note ? ` - ${note}` : ''} (${refNum})${idempTag}`.slice(0, 255);

        const [txRes] = await connection.execute(
            `INSERT INTO transactions (user_id, transaction_type, amount, status, description, created_at)
             VALUES (?, 'transfer', ?, 'completed', ?, NOW())`,
            [userId, amount, desc]
        );
        const txId = txRes.insertId;

        const [ltRes] = await connection.execute(
            `INSERT INTO ledger_transactions (reference_type, reference_id, transaction_type, status, description, created_at)
             VALUES ('wallet_transfer', ?, 'wallet_debit', 'completed', ?, NOW())`,
            [txId, desc]
        );
        await connection.execute(
            `INSERT INTO ledger_entries (ledger_transaction_id, wallet_id, entry_type, amount, created_at)
             VALUES (?, ?, 'debit', ?, NOW())`,
            [ltRes.insertId, senderWallet.id, amount]
        );

        // Credit receiver wallet if internal ApnaPay user
        if (receiverUser) {
            try {
                let [rWallets] = await connection.execute('SELECT id, available_balance FROM wallets WHERE user_id = ? LIMIT 1 FOR UPDATE', [receiverUser.id]);
                if (rWallets.length === 0) {
                    await connection.execute('INSERT INTO wallets (user_id, currency, available_balance, status) VALUES (?, "INR", 0.00, "active")', [receiverUser.id]);
                    [rWallets] = await connection.execute('SELECT id, available_balance FROM wallets WHERE user_id = ? LIMIT 1 FOR UPDATE', [receiverUser.id]);
                }
                const rWallet = rWallets[0];
                const rNewBal = toDecimal((parseFloat(rWallet.available_balance) || 0) + amount);
                await connection.execute('UPDATE wallets SET available_balance = ? WHERE id = ?', [rNewBal, rWallet.id]);

                const [rTxRes] = await connection.execute(
                    `INSERT INTO transactions (user_id, transaction_type, amount, status, description, created_at)
                     VALUES (?, 'deposit', ?, 'completed', ?, NOW())`,
                    [receiverUser.id, amount, `Wallet transfer received (${refNum})`]
                );
                const [rLtRes] = await connection.execute(
                    `INSERT INTO ledger_transactions (reference_type, reference_id, transaction_type, status, description, created_at)
                     VALUES ('wallet_transfer_in', ?, 'wallet_credit', 'completed', ?, NOW())`,
                    [rTxRes.insertId, `Wallet transfer received (${refNum})`]
                );
                await connection.execute(
                    `INSERT INTO ledger_entries (ledger_transaction_id, wallet_id, entry_type, amount, created_at)
                     VALUES (?, ?, 'credit', ?, NOW())`,
                    [rLtRes.insertId, rWallet.id, amount]
                );
            } catch (_) { }
        }

        await connection.commit();

        try {
            const NotificationService = require('../services/notificationService');
            await NotificationService.notify({
                userId,
                title: 'Money Transfer Sent',
                message: `₹${amount.toLocaleString('en-IN', { minimumFractionDigits: 2 })} transferred from your ApnaPay Wallet to ${recipientLabel}. Ref: ${refNum}`,
                category: 'wallet',
                type: 'success'
            });
        } catch (_) { }

        return res.status(200).json({
            success: true,
            message: `₹${amount.toLocaleString('en-IN', { minimumFractionDigits: 2 })} transferred from wallet to ${recipientLabel}.`,
            data: {
                transactionId: txId,
                transactionCode: `TXN${txId}`,
                walletId: senderWallet.id,
                previousBalance: prevBal,
                availableBalance: newBal,
                formattedBalance: formatCurrency(newBal),
                transferredAmount: amount,
                fee: 0,
                totalDebit: amount,
                recipient: recipientLabel,
                recipientName: effectiveReceiverName,
                recipientIdentifier: recipient,
                transferType: classified.transferType,
                paymentSource: 'ApnaPay Wallet',
                status: 'SUCCESS',
                note,
                referenceNumber: refNum,
                utrNumber,
                rrn: utrNumber,
                timestamp: new Date().toISOString()
            }
        });
    } catch (err) {
        if (connection) await connection.rollback().catch(() => {});
        console.error('Wallet Transfer Error:', err);
        return res.status(500).json({ success: false, message: 'Failed to process wallet transfer.' });
    } finally {
        if (connection) connection.release();
    }
};

// ==========================================
// 12. POST /api/wallet/transfer/razorpay/create-order
// Validate recipient & amount, create Razorpay order for Money Transfer
// ==========================================
exports.createRazorpayTransferOrder = async (req, res) => {
    try {
        const userId = req.user?.userId;
        if (!userId) {
            return res.status(401).json({ success: false, message: 'Unauthorized access.' });
        }

        const rawRecipient = String(req.body?.recipient || '').trim();
        const passedRecipientName = String(req.body?.recipientName || '').trim().slice(0, 120) || null;
        const amount = parseFloat(req.body?.amount);
        const note = String(req.body?.note || '').trim().slice(0, 120);

        const classified = classifyRecipientIdentifier(rawRecipient);
        if (!classified.valid) {
            return res.status(400).json({ success: false, message: classified.reason });
        }
        if (!amount || isNaN(amount) || amount < 1) {
            return res.status(400).json({ success: false, message: 'Minimum transfer amount for Razorpay is ₹1.' });
        }
        if (amount > 100000) {
            return res.status(400).json({ success: false, message: 'Maximum transfer limit per transaction is ₹1,00,000.' });
        }

        const receiverUser = await resolveRecipientUser(classified.normalized);
        if (receiverUser && Number(receiverUser.id) === Number(userId)) {
            return res.status(400).json({ success: false, message: 'Cannot transfer money to your own account.' });
        }

        const effectiveReceiverName = receiverUser?.full_name || passedRecipientName || null;

        const order = await razorpayService.createOrder({
            userId,
            amountInRupees: toDecimal(amount),
            currency: 'INR',
            purpose: 'money_transfer',
            receiptPrefix: 'XFER',
            notes: {
                recipient: classified.normalized,
                recipientName: effectiveReceiverName || classified.normalized,
                transferType: classified.transferType
            },
            metadata: {
                recipient: classified.normalized,
                transferType: classified.transferType,
                receiverUserId: receiverUser?.id || null,
                receiverName: effectiveReceiverName,
                note
            }
        });

        return res.status(201).json({
            success: true,
            message: 'Razorpay money transfer order created.',
            data: order
        });
    } catch (err) {
        console.error('Create Razorpay Transfer Order Error:', err);
        return res.status(err.status || 500).json({
            success: false,
            message: err.message || 'Unable to initiate Razorpay money transfer order.'
        });
    }
};

// ==========================================
// 13. POST /api/wallet/transfer/razorpay/verify
// Verify Razorpay signature and complete Money Transfer atomically
// ==========================================
exports.verifyRazorpayTransfer = async (req, res) => {
    let connection;
    try {
        const userId = req.user?.userId;
        if (!userId) {
            return res.status(401).json({ success: false, message: 'Unauthorized access.' });
        }

        const {
            razorpay_order_id,
            razorpay_payment_id,
            razorpay_signature
        } = req.body || {};

        connection = await db.getConnection();
        await connection.beginTransaction();

        const verified = await razorpayService.verifyAndLockOrder({
            userId,
            razorpay_order_id,
            razorpay_payment_id,
            razorpay_signature,
            expectedPurpose: 'money_transfer',
            connection
        });

        let meta = {};
        try {
            meta = typeof verified.order.metadata === 'string'
                ? JSON.parse(verified.order.metadata)
                : (verified.order.metadata || {});
        } catch (_) {}

        const recipient = String(meta.recipient || req.body?.recipient || '').trim();
        const classified = classifyRecipientIdentifier(recipient);
        const normalizedRecipient = classified.valid ? classified.normalized : recipient;
        const transferType = meta.transferType || (classified.valid ? classified.transferType : 'Mobile Number Transfer');
        const passedRecipientName = String(meta.receiverName || req.body?.recipientName || '').trim().slice(0, 120) || null;
        const note = String(meta.note || req.body?.note || '').trim().slice(0, 120);
        const amount = toDecimal(verified.order.amount);

        if (verified.alreadyProcessed) {
            const [existingTx] = await connection.execute(
                `SELECT t.id, t.created_at FROM transactions t
                 JOIN payments p ON t.payment_id = p.id
                 WHERE p.provider_reference = ? AND t.user_id = ?
                 LIMIT 1`,
                [razorpay_payment_id, userId]
            );
            await connection.commit();
            const existingId = existingTx[0]?.id || null;
            return res.status(200).json({
                success: true,
                idempotentReplay: true,
                message: 'Money transfer already verified and completed.',
                data: {
                    transactionId: existingId,
                    transactionCode: existingId ? `TXN${existingId}` : razorpay_order_id,
                    transferredAmount: amount,
                    fee: 0,
                    totalDebit: amount,
                    recipient: passedRecipientName ? `${passedRecipientName} (${normalizedRecipient})` : normalizedRecipient,
                    recipientName: passedRecipientName || null,
                    recipientIdentifier: normalizedRecipient,
                    transferType,
                    paymentSource: `Razorpay (${String(verified.order.payment_method_used || 'Gateway').toUpperCase()})`,
                    status: 'SUCCESS',
                    note,
                    referenceNumber: verified.order.receipt || razorpay_order_id,
                    utrNumber: razorpay_payment_id,
                    rrn: razorpay_payment_id,
                    razorpayOrderId: razorpay_order_id,
                    razorpayPaymentId: razorpay_payment_id,
                    timestamp: existingTx[0]?.created_at || new Date().toISOString()
                }
            });
        }

        let receiverUser = null;
        try {
            receiverUser = await resolveRecipientUser(normalizedRecipient, connection);
        } catch (_) {}

        const methodUsed = String(verified.order.payment_method_used || 'razorpay').toUpperCase();
        const paymentSourceLabel = `Razorpay (${methodUsed})`;
        const refNum = verified.order.receipt || `RZP-${Date.now()}`;
        const effectiveReceiverName = receiverUser?.full_name || passedRecipientName || null;
        const recipientLabel = effectiveReceiverName ? `${effectiveReceiverName} (${normalizedRecipient})` : normalizedRecipient;

        const gatewayPaymentId = await razorpayService.recordGatewayPayment({
            connection,
            userId,
            amount,
            currency: verified.order.currency || 'INR',
            paymentMethod: 'razorpay',
            providerReference: razorpay_payment_id,
            description: `Money transfer to ${recipientLabel}${note ? ` - ${note}` : ''} (${refNum})`
        });

        const [txRes] = await connection.execute(
            `INSERT INTO transactions (user_id, payment_id, transaction_type, amount, status, description, created_at)
             VALUES (?, ?, 'transfer', ?, 'completed', ?, NOW())`,
            [
                userId,
                gatewayPaymentId,
                amount,
                `Money transfer to ${recipientLabel}${note ? ` - ${note}` : ''} via ${paymentSourceLabel} (${razorpay_payment_id})`.slice(0, 255)
            ]
        );
        const txId = txRes.insertId;

        // Credit receiver's ApnaPay Wallet if receiver is a registered ApnaPay user
        if (receiverUser && Number(receiverUser.id) !== Number(userId)) {
            try {
                let [rWallets] = await connection.execute('SELECT id, available_balance FROM wallets WHERE user_id = ? LIMIT 1 FOR UPDATE', [receiverUser.id]);
                if (rWallets.length === 0) {
                    await connection.execute('INSERT INTO wallets (user_id, currency, available_balance, status) VALUES (?, "INR", 0.00, "active")', [receiverUser.id]);
                    [rWallets] = await connection.execute('SELECT id, available_balance FROM wallets WHERE user_id = ? LIMIT 1 FOR UPDATE', [receiverUser.id]);
                }
                const rWallet = rWallets[0];
                const rNewBal = toDecimal((parseFloat(rWallet.available_balance) || 0) + amount);
                await connection.execute('UPDATE wallets SET available_balance = ? WHERE id = ?', [rNewBal, rWallet.id]);

                const [rTxRes] = await connection.execute(
                    `INSERT INTO transactions (user_id, payment_id, transaction_type, amount, status, description, created_at)
                     VALUES (?, ?, 'deposit', ?, 'completed', ?, NOW())`,
                    [receiverUser.id, gatewayPaymentId, amount, `Transfer received via Razorpay (${razorpay_payment_id})`]
                );
                const [rLtRes] = await connection.execute(
                    `INSERT INTO ledger_transactions (reference_type, reference_id, transaction_type, status, description, created_at)
                     VALUES ('wallet_transfer_in', ?, 'wallet_credit', 'completed', ?, NOW())`,
                    [rTxRes.insertId, `Transfer received via Razorpay (${razorpay_payment_id})`]
                );
                await connection.execute(
                    `INSERT INTO ledger_entries (ledger_transaction_id, wallet_id, entry_type, amount, created_at)
                     VALUES (?, ?, 'credit', ?, NOW())`,
                    [rLtRes.insertId, rWallet.id, amount]
                );
            } catch (_) {}
        }

        await connection.commit();

        try {
            const NotificationService = require('../services/notificationService');
            await NotificationService.notify({
                userId,
                title: 'Money Transfer Sent via Razorpay',
                message: `₹${amount.toLocaleString('en-IN', { minimumFractionDigits: 2 })} sent to ${recipientLabel} via ${paymentSourceLabel}. Payment ID: ${razorpay_payment_id}`,
                category: 'wallet',
                type: 'success'
            });
        } catch (_) {}

        return res.status(200).json({
            success: true,
            message: `₹${amount.toLocaleString('en-IN', { minimumFractionDigits: 2 })} sent to ${recipientLabel} via Razorpay!`,
            data: {
                transactionId: txId,
                transactionCode: `TXN${txId}`,
                transferredAmount: amount,
                fee: 0,
                totalDebit: amount,
                recipient: recipientLabel,
                recipientName: effectiveReceiverName,
                recipientIdentifier: normalizedRecipient,
                transferType,
                paymentSource: paymentSourceLabel,
                status: 'SUCCESS',
                note,
                referenceNumber: refNum,
                utrNumber: razorpay_payment_id,
                rrn: razorpay_payment_id,
                razorpayOrderId: razorpay_order_id,
                razorpayPaymentId: razorpay_payment_id,
                timestamp: new Date().toISOString()
            }
        });
    } catch (err) {
        if (connection) await connection.rollback().catch(() => {});
        console.error('Verify Razorpay Transfer Error:', err);
        return res.status(err.status || 500).json({
            success: false,
            code: err.code,
            message: err.message || 'Razorpay money transfer verification failed.'
        });
    } finally {
        if (connection) connection.release();
    }
};

// ==========================================
// 9. POST /api/wallet/link-bank - Quick Link Bank from Wallet Withdraw
// ==========================================
exports.quickLinkBank = async (req, res) => {
    try {
        const userId = req.user?.userId;
        const bankName = String(req.body.bankName || '').trim();
        const ifscPrefix = String(req.body.ifscPrefix || 'APNA').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 4).padEnd(4, 'X');

        if (!userId) {
            return res.status(401).json({ success: false, message: 'Unauthorized access.' });
        }
        if (!bankName || bankName.length < 2) {
            return res.status(400).json({ success: false, message: 'Bank name is required.' });
        }

        // Check if already linked for this user
        const [existing] = await db.execute(
            `SELECT id, bank_name, account_last4, ifsc_code, account_holder_name, is_primary, status
             FROM bank_accounts
             WHERE user_id = ? AND LOWER(bank_name) = LOWER(?) AND status = 'verified'
             LIMIT 1`,
            [userId, bankName]
        );

        if (existing.length > 0) {
            const acc = existing[0];
            return res.status(200).json({
                success: true,
                message: `${acc.bank_name} account fetched successfully.`,
                data: {
                    id: acc.id,
                    bankName: acc.bank_name,
                    accountLast4: acc.account_last4,
                    maskedAccountNumber: `••••••••${acc.account_last4}`,
                    ifscCode: acc.ifsc_code,
                    accountHolderName: acc.account_holder_name,
                    isPrimary: Boolean(acc.is_primary),
                    status: acc.status
                }
            });
        }

        let holderName = 'ApnaPay User';
        try {
            const [uRows] = await db.execute('SELECT full_name FROM users WHERE id = ? LIMIT 1', [userId]);
            if (uRows.length > 0 && uRows[0].full_name) holderName = uRows[0].full_name;
        } catch (_) { }

        const [countRows] = await db.execute('SELECT COUNT(*) AS cnt FROM bank_accounts WHERE user_id = ?', [userId]);
        const isFirst = (countRows[0]?.cnt || 0) === 0 ? 1 : 0;

        const last4 = String(Math.floor(1000 + Math.random() * 9000));
        const ifscCode = `${ifscPrefix}000${Math.floor(1000 + Math.random() * 9000)}`;
        const providerToken = `npci_${Date.now()}_${last4}`;

        const [ins] = await db.execute(
            `INSERT INTO bank_accounts
             (user_id, bank_name, account_number_encrypted, account_last4, ifsc_code, account_holder_name, provider_token, is_primary, status)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'verified')`,
            [userId, bankName, Buffer.from(`ENC_XXXX${last4}`), last4, ifscCode, holderName, providerToken, isFirst]
        );

        return res.status(200).json({
            success: true,
            message: `${bankName} - XX${last4} linked and verified!`,
            data: {
                id: ins.insertId,
                bankName,
                accountLast4: last4,
                maskedAccountNumber: `••••••••${last4}`,
                ifscCode,
                accountHolderName: holderName,
                isPrimary: Boolean(isFirst),
                status: 'verified'
            }
        });
    } catch (err) {
        console.error('Quick Link Bank Error:', err);
        return res.status(500).json({ success: false, message: 'Failed to link bank account.' });
    }
};

// ==========================================
// 10. POST /api/wallet/razorpay/create-order
// Create Razorpay order after verifying amount & wallet KYC cap
// ==========================================
exports.createRazorpayTopupOrder = async (req, res) => {
    try {
        const userId = req.user?.userId;
        const amount = parseFloat(req.body?.amount);

        if (!userId) {
            return res.status(401).json({ success: false, message: 'Unauthorized access.' });
        }
        if (!amount || isNaN(amount) || amount < 1) {
            return res.status(400).json({ success: false, message: 'Please enter a valid amount (minimum ₹1).' });
        }
        if (amount > 100000) {
            return res.status(400).json({ success: false, message: 'Maximum top-up amount per transaction is ₹1,00,000.' });
        }

        const [wallets] = await db.execute(
            'SELECT id, available_balance FROM wallets WHERE user_id = ? LIMIT 1',
            [userId]
        );
        const prevBal = wallets.length > 0 ? parseFloat(wallets[0].available_balance) || 0 : 0;

        const kycEligibility = await getCentralKycEligibility(userId);
        const maxCap = kycEligibility.isFullKyc ? 200000 : 100000;

        if (toDecimal(prevBal + amount) > maxCap) {
            const headroom = Math.max(0, maxCap - prevBal);
            return res.status(400).json({
                success: false,
                message: `Wallet capacity exceeded (${formatCurrency(maxCap)} max). You can add up to ${formatCurrency(headroom)}.${kycEligibility.restrictionMessage ? ' ' + kycEligibility.restrictionMessage : ''}`
            });
        }

        const order = await razorpayService.createOrder({
            userId,
            amountInRupees: toDecimal(amount),
            currency: 'INR',
            purpose: 'wallet_topup',
            receiptPrefix: 'WALLET',
            notes: {
                flow: 'wallet_topup',
                methodHint: req.body?.paymentMethod || 'Razorpay'
            },
            metadata: {
                paymentMethod: req.body?.paymentMethod || 'Razorpay'
            }
        });

        return res.status(201).json({
            success: true,
            message: 'Razorpay wallet top-up order created.',
            data: order
        });
    } catch (err) {
        console.error('Create Razorpay Wallet Top-up Order Error:', err);
        return res.status(err.status || 500).json({
            success: false,
            message: err.message || 'Unable to initiate Razorpay wallet top-up.'
        });
    }
};

// ==========================================
// 11. POST /api/wallet/razorpay/verify
// Verify Razorpay payment signature and atomically credit ApnaPay Wallet
// ==========================================
exports.verifyRazorpayTopup = async (req, res) => {
    let connection;
    try {
        const userId = req.user?.userId;
        if (!userId) {
            return res.status(401).json({ success: false, message: 'Unauthorized access.' });
        }

        const {
            razorpay_order_id,
            razorpay_payment_id,
            razorpay_signature
        } = req.body || {};

        connection = await db.getConnection();
        await connection.beginTransaction();

        const verified = await razorpayService.verifyAndLockOrder({
            userId,
            razorpay_order_id,
            razorpay_payment_id,
            razorpay_signature,
            expectedPurpose: 'wallet_topup',
            connection
        });

        let [wallets] = await connection.execute(
            'SELECT id, currency, available_balance FROM wallets WHERE user_id = ? LIMIT 1 FOR UPDATE',
            [userId]
        );
        if (wallets.length === 0) {
            await connection.execute(
                'INSERT INTO wallets (user_id, currency, available_balance, status) VALUES (?, "INR", 0.00, "active")',
                [userId]
            );
            [wallets] = await connection.execute(
                'SELECT id, currency, available_balance FROM wallets WHERE user_id = ? LIMIT 1 FOR UPDATE',
                [userId]
            );
        }
        const wallet = wallets[0];
        const amount = toDecimal(verified.order.amount);

        if (verified.alreadyProcessed) {
            await connection.rollback();
            const curBal = parseFloat(wallet.available_balance) || 0;
            return res.status(200).json({
                success: true,
                alreadyProcessed: true,
                message: 'Wallet top-up already verified and credited.',
                data: {
                    walletId: wallet.id,
                    availableBalance: curBal,
                    formattedBalance: formatCurrency(curBal),
                    addedAmount: amount,
                    paymentMethod: 'Razorpay',
                    sourceLabel: `Razorpay (${verified.order.payment_method_used || 'Gateway'})`,
                    referenceNumber: verified.order.receipt,
                    utrNumber: razorpay_payment_id,
                    razorpayOrderId: razorpay_order_id,
                    razorpayPaymentId: razorpay_payment_id,
                    timestamp: new Date().toISOString()
                }
            });
        }

        const prevBal = parseFloat(wallet.available_balance) || 0;
        const newBal = toDecimal(prevBal + amount);

        await connection.execute(
            'UPDATE wallets SET available_balance = ? WHERE id = ?',
            [newBal, wallet.id]
        );

        const methodUsed = String(verified.order.payment_method_used || 'razorpay').toUpperCase();
        const methodDesc = `Razorpay (${methodUsed})`;
        const refNum = verified.order.receipt || `RZP-${Date.now()}`;

        const gatewayPaymentId = await razorpayService.recordGatewayPayment({
            connection,
            userId,
            amount,
            currency: verified.order.currency || 'INR',
            paymentMethod: 'razorpay',
            providerReference: razorpay_payment_id,
            description: `Wallet top-up via ${methodDesc} (${refNum})`
        });

        const [txRes] = await connection.execute(
            `INSERT INTO transactions (user_id, payment_id, transaction_type, amount, status, description, created_at)
             VALUES (?, ?, 'deposit', ?, 'completed', ?, NOW())`,
            [userId, gatewayPaymentId, amount, `Wallet top-up via ${methodDesc} (${razorpay_payment_id})`]
        );
        const txId = txRes.insertId;

        const [ltRes] = await connection.execute(
            `INSERT INTO ledger_transactions (reference_type, reference_id, transaction_type, status, description, created_at)
             VALUES ('wallet_topup', ?, 'wallet_credit', 'completed', ?, NOW())`,
            [txId, `Funds added via ${methodDesc} (${razorpay_payment_id})`]
        );
        const ltId = ltRes.insertId;

        await connection.execute(
            `INSERT INTO ledger_entries (ledger_transaction_id, wallet_id, entry_type, amount, created_at)
             VALUES (?, ?, 'credit', ?, NOW())`,
            [ltId, wallet.id, amount]
        );

        await connection.commit();

        try {
            const NotificationService = require('../services/notificationService');
            await NotificationService.notify({
                userId,
                title: 'Money Added via Razorpay',
                message: `₹${amount.toLocaleString('en-IN', { minimumFractionDigits: 2 })} has been credited to your ApnaPay Wallet via ${methodDesc}. Payment ID: ${razorpay_payment_id}`,
                category: 'wallet',
                type: 'success'
            });
        } catch (_) { }

        return res.status(200).json({
            success: true,
            message: `₹${amount.toLocaleString('en-IN', { minimumFractionDigits: 2 })} successfully added to your wallet via Razorpay!`,
            data: {
                walletId: wallet.id,
                previousBalance: prevBal,
                availableBalance: newBal,
                formattedBalance: formatCurrency(newBal),
                addedAmount: amount,
                paymentMethod: 'Razorpay',
                sourceLabel: methodDesc,
                referenceNumber: refNum,
                utrNumber: razorpay_payment_id,
                razorpayOrderId: razorpay_order_id,
                razorpayPaymentId: razorpay_payment_id,
                timestamp: new Date().toISOString()
            }
        });
    } catch (err) {
        if (connection) await connection.rollback().catch(() => {});
        console.error('Verify Razorpay Wallet Top-up Error:', err);
        return res.status(err.status || 500).json({
            success: false,
            code: err.code,
            message: err.message || 'Razorpay payment verification failed.'
        });
    } finally {
        if (connection) connection.release();
    }
};

// ==========================================
// 12. POST /api/wallet/transfer/razorpay/create-order
// Validate recipient & amount, create Razorpay order for Money Transfer
// ==========================================
exports.createRazorpayTransferOrder = async (req, res) => {
    try {
        const userId = req.user?.userId;
        if (!userId) {
            return res.status(401).json({ success: false, message: 'Unauthorized access.' });
        }

        const rawRecipient = String(req.body?.recipient || '').trim();
        const passedRecipientName = String(req.body?.recipientName || '').trim().slice(0, 120) || null;
        const amount = parseFloat(req.body?.amount);
        const note = String(req.body?.note || '').trim().slice(0, 120);

        const classified = classifyRecipientIdentifier(rawRecipient);
        if (!classified.valid) {
            return res.status(400).json({ success: false, message: classified.reason });
        }
        if (!amount || isNaN(amount) || amount < 1) {
            return res.status(400).json({ success: false, message: 'Minimum transfer amount for Razorpay is ₹1.' });
        }
        if (amount > 100000) {
            return res.status(400).json({ success: false, message: 'Maximum transfer limit per transaction is ₹1,00,000.' });
        }

        const receiverUser = await resolveRecipientUser(classified.normalized);
        if (receiverUser && Number(receiverUser.id) === Number(userId)) {
            return res.status(400).json({ success: false, message: 'Cannot transfer money to your own account.' });
        }

        const effectiveReceiverName = receiverUser?.full_name || passedRecipientName || null;

        const order = await razorpayService.createOrder({
            userId,
            amountInRupees: toDecimal(amount),
            currency: 'INR',
            purpose: 'money_transfer',
            receiptPrefix: 'XFER',
            notes: {
                recipient: classified.normalized,
                recipientName: effectiveReceiverName || classified.normalized,
                transferType: classified.transferType
            },
            metadata: {
                recipient: classified.normalized,
                transferType: classified.transferType,
                receiverUserId: receiverUser?.id || null,
                receiverName: effectiveReceiverName,
                note
            }
        });

        return res.status(201).json({
            success: true,
            message: 'Razorpay money transfer order created.',
            data: order
        });
    } catch (err) {
        console.error('Create Razorpay Transfer Order Error:', err);
        return res.status(err.status || 500).json({
            success: false,
            message: err.message || 'Unable to initiate Razorpay money transfer order.'
        });
    }
};

// ==========================================
// 13. POST /api/wallet/transfer/razorpay/verify
// Verify Razorpay signature and complete Money Transfer atomically
// ==========================================
exports.verifyRazorpayTransfer = async (req, res) => {
    let connection;
    try {
        const userId = req.user?.userId;
        if (!userId) {
            return res.status(401).json({ success: false, message: 'Unauthorized access.' });
        }

        const {
            razorpay_order_id,
            razorpay_payment_id,
            razorpay_signature
        } = req.body || {};

        connection = await db.getConnection();
        await connection.beginTransaction();

        const verified = await razorpayService.verifyAndLockOrder({
            userId,
            razorpay_order_id,
            razorpay_payment_id,
            razorpay_signature,
            expectedPurpose: 'money_transfer',
            connection
        });

        let meta = {};
        try {
            meta = typeof verified.order.metadata === 'string'
                ? JSON.parse(verified.order.metadata)
                : (verified.order.metadata || {});
        } catch (_) {}

        const recipient = String(meta.recipient || req.body?.recipient || '').trim();
        const classified = classifyRecipientIdentifier(recipient);
        const normalizedRecipient = classified.valid ? classified.normalized : recipient;
        const transferType = meta.transferType || (classified.valid ? classified.transferType : 'Mobile Number Transfer');
        const passedRecipientName = String(meta.receiverName || req.body?.recipientName || '').trim().slice(0, 120) || null;
        const note = String(meta.note || req.body?.note || '').trim().slice(0, 120);
        const amount = toDecimal(verified.order.amount);

        if (verified.alreadyProcessed) {
            const [existingTx] = await connection.execute(
                `SELECT t.id, t.created_at FROM transactions t
                 JOIN payments p ON t.payment_id = p.id
                 WHERE p.provider_reference = ? AND t.user_id = ?
                 LIMIT 1`,
                [razorpay_payment_id, userId]
            );
            await connection.commit();
            const existingId = existingTx[0]?.id || null;
            return res.status(200).json({
                success: true,
                idempotentReplay: true,
                message: 'Money transfer already verified and completed.',
                data: {
                    transactionId: existingId,
                    transactionCode: existingId ? `TXN${existingId}` : razorpay_order_id,
                    transferredAmount: amount,
                    fee: 0,
                    totalDebit: amount,
                    recipient: passedRecipientName ? `${passedRecipientName} (${normalizedRecipient})` : normalizedRecipient,
                    recipientName: passedRecipientName || null,
                    recipientIdentifier: normalizedRecipient,
                    transferType,
                    paymentSource: `Razorpay (${String(verified.order.payment_method_used || 'Gateway').toUpperCase()})`,
                    status: 'SUCCESS',
                    note,
                    referenceNumber: verified.order.receipt || razorpay_order_id,
                    utrNumber: razorpay_payment_id,
                    rrn: razorpay_payment_id,
                    razorpayOrderId: razorpay_order_id,
                    razorpayPaymentId: razorpay_payment_id,
                    timestamp: existingTx[0]?.created_at || new Date().toISOString()
                }
            });
        }

        let receiverUser = null;
        try {
            receiverUser = await resolveRecipientUser(normalizedRecipient, connection);
        } catch (_) {}

        const methodUsed = String(verified.order.payment_method_used || 'razorpay').toUpperCase();
        const paymentSourceLabel = `Razorpay (${methodUsed})`;
        const refNum = verified.order.receipt || `RZP-${Date.now()}`;
        const effectiveReceiverName = receiverUser?.full_name || passedRecipientName || null;
        const recipientLabel = effectiveReceiverName ? `${effectiveReceiverName} (${normalizedRecipient})` : normalizedRecipient;

        const gatewayPaymentId = await razorpayService.recordGatewayPayment({
            connection,
            userId,
            amount,
            currency: verified.order.currency || 'INR',
            paymentMethod: 'razorpay',
            providerReference: razorpay_payment_id,
            description: `Money transfer to ${recipientLabel}${note ? ` - ${note}` : ''} (${refNum})`
        });

        const [txRes] = await connection.execute(
            `INSERT INTO transactions (user_id, payment_id, transaction_type, amount, status, description, created_at)
             VALUES (?, ?, 'transfer', ?, 'completed', ?, NOW())`,
            [
                userId,
                gatewayPaymentId,
                amount,
                `Money transfer to ${recipientLabel}${note ? ` - ${note}` : ''} via ${paymentSourceLabel} (${razorpay_payment_id})`.slice(0, 255)
            ]
        );
        const txId = txRes.insertId;

        // Credit receiver's ApnaPay Wallet if receiver is a registered ApnaPay user
        if (receiverUser && Number(receiverUser.id) !== Number(userId)) {
            try {
                let [rWallets] = await connection.execute('SELECT id, available_balance FROM wallets WHERE user_id = ? LIMIT 1 FOR UPDATE', [receiverUser.id]);
                if (rWallets.length === 0) {
                    await connection.execute('INSERT INTO wallets (user_id, currency, available_balance, status) VALUES (?, "INR", 0.00, "active")', [receiverUser.id]);
                    [rWallets] = await connection.execute('SELECT id, available_balance FROM wallets WHERE user_id = ? LIMIT 1 FOR UPDATE', [receiverUser.id]);
                }
                const rWallet = rWallets[0];
                const rNewBal = toDecimal((parseFloat(rWallet.available_balance) || 0) + amount);
                await connection.execute('UPDATE wallets SET available_balance = ? WHERE id = ?', [rNewBal, rWallet.id]);

                const [rTxRes] = await connection.execute(
                    `INSERT INTO transactions (user_id, payment_id, transaction_type, amount, status, description, created_at)
                     VALUES (?, ?, 'deposit', ?, 'completed', ?, NOW())`,
                    [receiverUser.id, gatewayPaymentId, amount, `Transfer received via Razorpay (${razorpay_payment_id})`]
                );
                const [rLtRes] = await connection.execute(
                    `INSERT INTO ledger_transactions (reference_type, reference_id, transaction_type, status, description, created_at)
                     VALUES ('wallet_transfer_in', ?, 'wallet_credit', 'completed', ?, NOW())`,
                    [rTxRes.insertId, `Transfer received via Razorpay (${razorpay_payment_id})`]
                );
                await connection.execute(
                    `INSERT INTO ledger_entries (ledger_transaction_id, wallet_id, entry_type, amount, created_at)
                     VALUES (?, ?, 'credit', ?, NOW())`,
                    [rLtRes.insertId, rWallet.id, amount]
                );
            } catch (_) {}
        }

        await connection.commit();

        try {
            const NotificationService = require('../services/notificationService');
            await NotificationService.notify({
                userId,
                title: 'Money Transfer Sent via Razorpay',
                message: `₹${amount.toLocaleString('en-IN', { minimumFractionDigits: 2 })} sent to ${recipientLabel} via ${paymentSourceLabel}. Payment ID: ${razorpay_payment_id}`,
                category: 'wallet',
                type: 'success'
            });
        } catch (_) {}

        return res.status(200).json({
            success: true,
            message: `₹${amount.toLocaleString('en-IN', { minimumFractionDigits: 2 })} sent to ${recipientLabel} via Razorpay!`,
            data: {
                transactionId: txId,
                transactionCode: `TXN${txId}`,
                transferredAmount: amount,
                fee: 0,
                totalDebit: amount,
                recipient: recipientLabel,
                recipientName: effectiveReceiverName,
                recipientIdentifier: normalizedRecipient,
                transferType,
                paymentSource: paymentSourceLabel,
                status: 'SUCCESS',
                note,
                referenceNumber: refNum,
                utrNumber: razorpay_payment_id,
                rrn: razorpay_payment_id,
                razorpayOrderId: razorpay_order_id,
                razorpayPaymentId: razorpay_payment_id,
                timestamp: new Date().toISOString()
            }
        });
    } catch (err) {
        if (connection) await connection.rollback().catch(() => {});
        console.error('Verify Razorpay Transfer Error:', err);
        return res.status(err.status || 500).json({
            success: false,
            code: err.code,
            message: err.message || 'Razorpay money transfer verification failed.'
        });
    } finally {
        if (connection) connection.release();
    }
};

