const crypto = require('crypto');
const db = require('../config/db');
const zuelpayService = require('../services/zuelpayService');
const payoutController = require('./payoutController');
const zuelpayBillService = require('../services/billPayment/zuelpayBillService');
const giftCardController = require('./giftCardController');
const rechargeController = require('./rechargeController');
const travelController = require('./travelController');
const challanController = require('./challanController');
const digigoldController = require('./digigoldController');
const { refundOrderSafely } = require('../services/walletTxnHelper');

/**
 * POST /api/zuelpay/webhook
 * Unified ZuelPay Callback Handler for RECHARGE, PAYOUT, BILL, GIFTCARD
 * Official ZuelPay webhook sends header: checkSum, body: { webhook_res }
 */
exports.handleUnifiedZuelpayWebhook = async (req, res) => {
  try {
    const body = req.body || {};
    const receivedChecksum = String(req.headers['checksum'] || req.headers['checkSum'] || body.checkSum || '').trim();
    let webhookRes = body.webhook_res || body;
    if (typeof webhookRes === 'string') {
      try { webhookRes = JSON.parse(webhookRes); } catch (_) { }
    }

    if (!zuelpayService.verifyWebhookChecksum(webhookRes, receivedChecksum)) {
      return res.status(401).json({ success: false, message: 'Invalid ZuelPay webhook checkSum signature.' });
    }

    const actionType = String(webhookRes.action_type || '').trim().toUpperCase();
    const agentId = webhookRes.agent_id ? String(webhookRes.agent_id).trim() : null;
    const tlid = webhookRes.tlid ? String(webhookRes.tlid).trim() : null;
    const utr = webhookRes.utr && String(webhookRes.utr) !== '0' ? String(webhookRes.utr).trim() : null;
    const status = String(webhookRes.status || webhookRes.callback_status || '').trim().toUpperCase();

    if (actionType === 'RECHARGE' || (!actionType && agentId && agentId.startsWith('ZLPRCH'))) {
      return rechargeController.handleZuelpayWebhook(req, res);
    }

    if (actionType === 'PAYOUT' || (agentId && (agentId.startsWith('ZLPUPI') || agentId.startsWith('ZLPBNK')))) {
      await payoutController.ensurePayoutSchema();
      const [rows] = await db.execute(
        `SELECT id, status, transaction_id FROM payout_orders WHERE agent_id = ? OR tlid = ? LIMIT 1`,
        [agentId || '__none__', tlid || '__none__']
      );
      if (rows.length && rows[0].status === 'pending') {
        if (status === 'SUCCESS') {
          await payoutController.finalizeSuccessPayout({ orderId: rows[0].id, tlid, utr, transactionId: rows[0].transaction_id });
        } else if (status === 'FAILED') {
          await payoutController.refundPayoutOrder({ orderId: rows[0].id, reason: webhookRes.error || webhookRes.msg || 'Payout failed via webhook', tlid, utr });
        }
      }
      return res.status(200).json({ success: true, actionType: 'PAYOUT', status });
    }

    if (actionType === 'BILL' || actionType === 'UTILITY' || (agentId && agentId.startsWith('ZLPBL'))) {
      await zuelpayBillService.ensureZuelpayBillSchema();
      const [rows] = await db.execute(
        `SELECT id, status, transaction_id FROM zuelpay_bill_orders WHERE agent_id = ? OR tlid = ? LIMIT 1`,
        [agentId || '__none__', tlid || '__none__']
      );
      if (rows.length && rows[0].status === 'pending') {
        if (status === 'SUCCESS') {
          await db.execute(`UPDATE zuelpay_bill_orders SET status = 'success', tlid = COALESCE(?, tlid), utr = COALESCE(?, utr) WHERE id = ?`, [tlid, utr, rows[0].id]);
          if (rows[0].transaction_id) await db.execute(`UPDATE transactions SET status = 'completed' WHERE id = ?`, [rows[0].transaction_id]);
        } else if (status === 'FAILED') {
          await zuelpayBillService.refundBillOrder({ orderId: rows[0].id, reason: webhookRes.error || webhookRes.msg || 'Bill failed via webhook', tlid, utr });
        }
      }
      return res.status(200).json({ success: true, actionType: 'BILL', status });
    }

    if (actionType === 'GIFTCARD' || (agentId && agentId.startsWith('ZLPGC'))) {
      await giftCardController.ensureGiftCardSchema();
      const [rows] = await connOrDbExecute(agentId, tlid);
      if (rows.length && rows[0].status === 'pending') {
        if (status === 'SUCCESS') {
          await db.execute(`UPDATE giftcard_orders SET status = 'success', tlid = COALESCE(?, tlid), utr = COALESCE(?, utr) WHERE id = ?`, [tlid, utr, rows[0].id]);
          if (rows[0].transaction_id) await db.execute(`UPDATE transactions SET status = 'completed' WHERE id = ?`, [rows[0].transaction_id]);
        } else if (status === 'FAILED') {
          await giftCardController.refundGiftCardOrder({ orderId: rows[0].id, reason: webhookRes.error || webhookRes.msg || 'Gift card failed via webhook', tlid, utr });
        }
      }
      return res.status(200).json({ success: true, actionType: 'GIFTCARD', status });
    }

    if (actionType === 'BUS' || actionType === 'FLIGHT' || (agentId && (agentId.startsWith('ZLPBUS') || agentId.startsWith('ZLPFLT')))) {
      await travelController.ensureTravelSchema();
      const [rows] = await db.execute(
        `SELECT id, status, transaction_id, agent_id FROM travel_bookings WHERE agent_id = ? OR tlid = ? LIMIT 1`,
        [agentId || '__none__', tlid || '__none__']
      );
      if (rows.length && rows[0].status === 'pending') {
        if (status === 'SUCCESS') {
          await db.execute(`UPDATE travel_bookings SET status = 'success', tlid = COALESCE(?, tlid) WHERE id = ?`, [tlid, rows[0].id]);
          if (rows[0].transaction_id) await db.execute(`UPDATE transactions SET status = 'completed' WHERE id = ?`, [rows[0].transaction_id]);
        } else if (status === 'FAILED') {
          await refundOrderSafely({
            tableName: 'travel_bookings',
            orderId: rows[0].id,
            ledgerRefType: 'travel_refund',
            refundDescription: `Auto-refund failed Travel booking via webhook (${rows[0].agent_id})`,
            reason: webhookRes.error || webhookRes.msg || 'Failed via webhook',
            tlid,
            utr
          });
        }
      }
      return res.status(200).json({ success: true, actionType: actionType || 'TRAVEL', status });
    }

    if (agentId && agentId.startsWith('ZLPCHL')) {
      await challanController.ensureChallanSchema();
      const [rows] = await db.execute(
        `SELECT id, status, transaction_id, agent_id FROM traffic_challan_orders WHERE agent_id = ? OR tlid = ? LIMIT 1`,
        [agentId || '__none__', tlid || '__none__']
      );
      if (rows.length && rows[0].status === 'pending') {
        if (status === 'SUCCESS') {
          await db.execute(`UPDATE traffic_challan_orders SET status = 'success', tlid = COALESCE(?, tlid), utr = COALESCE(?, utr) WHERE id = ?`, [tlid, utr, rows[0].id]);
          if (rows[0].transaction_id) await db.execute(`UPDATE transactions SET status = 'completed' WHERE id = ?`, [rows[0].transaction_id]);
        } else if (status === 'FAILED') {
          await refundOrderSafely({
            tableName: 'traffic_challan_orders',
            orderId: rows[0].id,
            ledgerRefType: 'challan_refund',
            refundDescription: `Auto-refund failed Traffic E-Challan via webhook (${rows[0].agent_id})`,
            reason: webhookRes.error || webhookRes.msg || 'Failed via webhook',
            tlid,
            utr
          });
        }
      }
      return res.status(200).json({ success: true, actionType: 'CHALLAN', status });
    }

    if (agentId && agentId.startsWith('ZLPDGB')) {
      await digigoldController.ensureDigiGoldSchema();
      const [rows] = await db.execute(
        `SELECT id, status, transaction_id, agent_id FROM digigold_orders WHERE agent_id = ? OR tlid = ? LIMIT 1`,
        [agentId || '__none__', tlid || '__none__']
      );
      if (rows.length && rows[0].status === 'pending') {
        if (status === 'SUCCESS') {
          await db.execute(`UPDATE digigold_orders SET status = 'success', tlid = COALESCE(?, tlid), utr = COALESCE(?, utr) WHERE id = ?`, [tlid, utr, rows[0].id]);
          if (rows[0].transaction_id) await db.execute(`UPDATE transactions SET status = 'completed' WHERE id = ?`, [rows[0].transaction_id]);
        } else if (status === 'FAILED') {
          await refundOrderSafely({
            tableName: 'digigold_orders',
            orderId: rows[0].id,
            ledgerRefType: 'digigold_refund',
            refundDescription: `Auto-refund failed Digital Gold order via webhook (${rows[0].agent_id})`,
            reason: webhookRes.error || webhookRes.msg || 'Failed via webhook',
            tlid,
            utr
          });
        }
      }
      return res.status(200).json({ success: true, actionType: 'DIGIGOLD', status });
    }

    return res.status(200).json({ success: true, received: true, actionType: actionType || 'UNKNOWN', status });
  } catch (err) {
    console.error('[UnifiedZuelPayWebhook] Error:', err.message);
    return res.status(500).json({ success: false, message: 'Webhook processing error.' });
  }
};

async function connOrDbExecute(agentId, tlid) {
  const [rows] = await db.execute(
    `SELECT id, status, transaction_id FROM giftcard_orders WHERE agent_id = ? OR tlid = ? LIMIT 1`,
    [agentId || '__none__', tlid || '__none__']
  );
  return [rows];
}
