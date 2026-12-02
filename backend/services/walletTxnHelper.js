const db = require('../config/db');
const { verifyUserMpin } = require('./mpinService');

/**
 * Shared atomic wallet debit + MPIN verification + ledger entry helper
 * for ZuelPay-backed booking & payment modules.
 */
async function debitWalletWithMpin({
  userId,
  amount,
  mpin,
  txnType = 'payment',
  ledgerRefType = 'service_order',
  description,
  idempotencyTable = null,
  idempotencyKey = null
}) {
  const payAmt = Number(amount);
  if (!userId) throw { status: 401, message: 'Unauthorized.' };
  if (!payAmt || isNaN(payAmt) || payAmt < 1) {
    throw { status: 400, code: 'INVALID_AMOUNT', message: 'Enter a valid amount of at least ₹1.' };
  }

  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();

    if (idempotencyTable && idempotencyKey) {
      const [existing] = await conn.execute(
        `SELECT * FROM \`${idempotencyTable}\` WHERE user_id = ? AND idempotency_key = ? LIMIT 1`,
        [userId, idempotencyKey]
      );
      if (existing.length > 0) {
        await conn.rollback();
        return { idempotentReplay: true, existingRow: existing[0] };
      }
    }

    const mpinCheck = await verifyUserMpin(userId, mpin, conn);
    if (!mpinCheck.ok) {
      await conn.rollback();
      throw {
        status: mpinCheck.status,
        code: mpinCheck.code,
        isLocked: Boolean(mpinCheck.isLocked),
        remainingSeconds: mpinCheck.remainingSeconds || 0,
        remainingAttempts: mpinCheck.remainingAttempts,
        message: mpinCheck.message
      };
    }

    const [wallets] = await conn.execute(
      `SELECT id, available_balance FROM wallets WHERE user_id = ? LIMIT 1 FOR UPDATE`,
      [userId]
    );
    if (!wallets.length) {
      await conn.rollback();
      throw { status: 404, message: 'Wallet not found.' };
    }
    const wallet = wallets[0];
    const prevBal = Number(wallet.available_balance || 0);
    if (prevBal < payAmt) {
      await conn.rollback();
      throw {
        status: 400,
        code: 'INSUFFICIENT_BALANCE',
        message: `Insufficient wallet balance (Available: ₹${prevBal.toFixed(2)}).`
      };
    }

    const newBal = Number((prevBal - payAmt).toFixed(2));
    await conn.execute(`UPDATE wallets SET available_balance = ? WHERE id = ?`, [newBal, wallet.id]);

    const safeDesc = String(description || 'ApnaPay Payment').slice(0, 255);
    const [txRes] = await conn.execute(
      `INSERT INTO transactions (user_id, transaction_type, amount, status, description, created_at)
       VALUES (?, ?, ?, 'pending', ?, NOW())`,
      [userId, txnType, payAmt, safeDesc]
    );
    const txnId = txRes.insertId;

    const [ltRes] = await conn.execute(
      `INSERT INTO ledger_transactions (reference_type, reference_id, transaction_type, status, description, created_at)
       VALUES (?, ?, 'wallet_debit', 'completed', ?, NOW())`,
      [ledgerRefType, txnId, safeDesc]
    );
    await conn.execute(
      `INSERT INTO ledger_entries (ledger_transaction_id, wallet_id, entry_type, amount, created_at)
       VALUES (?, ?, 'debit', ?, NOW())`,
      [ltRes.insertId, wallet.id, payAmt]
    );

    await conn.commit();
    return {
      idempotentReplay: false,
      walletId: wallet.id,
      previousBalance: prevBal,
      availableBalance: newBal,
      txnId
    };
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }
}

/**
 * Shared atomic single-refund helper on guaranteed provider failure
 */
async function refundOrderSafely({
  tableName,
  orderId,
  ledgerRefType = 'service_refund',
  refundDescription,
  reason,
  tlid = null,
  utr = null
}) {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [orders] = await conn.execute(
      `SELECT id, user_id, agent_id, amount, status, transaction_id
       FROM \`${tableName}\` WHERE id = ? LIMIT 1 FOR UPDATE`,
      [orderId]
    );
    if (!orders.length) {
      await conn.rollback();
      return { refunded: false };
    }
    const order = orders[0];
    if (order.status === 'failed' || order.status === 'success') {
      await conn.rollback();
      return { refunded: false, alreadyFinalized: true };
    }

    const amt = Number(order.amount || 0);
    const [wallets] = await conn.execute(
      `SELECT id FROM wallets WHERE user_id = ? LIMIT 1 FOR UPDATE`,
      [order.user_id]
    );
    if (wallets.length > 0 && amt > 0) {
      const wallet = wallets[0];
      await conn.execute(`UPDATE wallets SET available_balance = available_balance + ? WHERE id = ?`, [amt, wallet.id]);

      const desc = String(refundDescription || `Auto-refund for failed order (${order.agent_id})`).slice(0, 255);
      const [rTx] = await conn.execute(
        `INSERT INTO transactions (user_id, transaction_type, amount, status, description, created_at)
         VALUES (?, 'refund', ?, 'completed', ?, NOW())`,
        [order.user_id, amt, desc]
      );
      const [rLt] = await conn.execute(
        `INSERT INTO ledger_transactions (reference_type, reference_id, transaction_type, status, description, created_at)
         VALUES (?, ?, 'wallet_credit', 'completed', ?, NOW())`,
        [ledgerRefType, rTx.insertId, desc]
      );
      await conn.execute(
        `INSERT INTO ledger_entries (ledger_transaction_id, wallet_id, entry_type, amount, created_at)
         VALUES (?, ?, 'credit', ?, NOW())`,
        [rLt.insertId, wallet.id, amt]
      );
    }

    await conn.execute(
      `UPDATE \`${tableName}\`
       SET status = 'failed', tlid = COALESCE(?, tlid), utr = COALESCE(?, utr), failure_reason = ?
       WHERE id = ?`,
      [tlid, utr, String(reason || 'Failed by provider').slice(0, 250), order.id]
    );
    if (order.transaction_id) {
      await conn.execute(`UPDATE transactions SET status = 'failed' WHERE id = ?`, [order.transaction_id]);
    }

    await conn.commit();
    return { refunded: true, amount: amt };
  } catch (err) {
    await conn.rollback().catch(() => {});
    console.error(`[Refund:${tableName}] Error:`, err.message);
    return { refunded: false };
  } finally {
    conn.release();
  }
}

module.exports = {
  debitWalletWithMpin,
  refundOrderSafely
};
