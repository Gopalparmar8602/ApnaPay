const crypto = require('crypto');
const db = require('../config/db');
const zuelpayService = require('../services/zuelpayService');
const { debitWalletWithMpin, refundOrderSafely } = require('../services/walletTxnHelper');
const NotificationService = require('../services/notificationService');

let travelSchemaReady = false;
const travelCache = {
  flightCities: null,
  flightCitiesAt: 0,
  busCities: null,
  busCitiesAt: 0
};
const TRAVEL_CACHE_TTL = 30 * 60 * 1000;

async function ensureTravelSchema() {
  if (travelSchemaReady) return;
  try {
    await db.execute(`
      CREATE TABLE IF NOT EXISTS travel_bookings (
        id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
        agent_id VARCHAR(40) NOT NULL UNIQUE,
        user_id BIGINT UNSIGNED NOT NULL,
        travel_type VARCHAR(20) NOT NULL,
        origin VARCHAR(100) NULL,
        destination VARCHAR(100) NULL,
        journey_date VARCHAR(30) NULL,
        amount DECIMAL(15,2) NOT NULL,
        status VARCHAR(20) NOT NULL DEFAULT 'pending',
        tlid VARCHAR(100) NULL,
        utr VARCHAR(100) NULL,
        pnr VARCHAR(80) NULL,
        ets_ticket_no VARCHAR(80) NULL,
        block_ticket_key VARCHAR(100) NULL,
        booking_payload LONGTEXT NULL,
        failure_reason VARCHAR(255) NULL,
        transaction_id BIGINT UNSIGNED NULL,
        idempotency_key VARCHAR(80) NULL,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
        INDEX idx_trv_user (user_id, created_at),
        INDEX idx_trv_idemp (user_id, idempotency_key)
      )
    `);
    travelSchemaReady = true;
  } catch (err) {
    console.warn('[TravelSchema] Warning:', err.message);
  }
}

function generateTravelAgentId(prefix = 'ZLPTRV') {
  return `${prefix}${Date.now().toString().slice(-10)}${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

// ---------- FLIGHT ENDPOINTS ----------

exports.getFlightCities = async (req, res) => {
  try {
    if (travelCache.flightCities && (Date.now() - travelCache.flightCitiesAt) < TRAVEL_CACHE_TTL) {
      return res.status(200).json({ success: true, source: 'zuelpay_cache', data: travelCache.flightCities });
    }
    const resp = await zuelpayService.getFlightCityList();
    if (!resp.ok) {
      return res.status(502).json({ success: false, code: resp.code, detectedIp: resp.detectedIp || null, message: resp.message, data: [] });
    }
    travelCache.flightCities = resp.cities;
    travelCache.flightCitiesAt = Date.now();
    return res.status(200).json({ success: true, source: 'zuelpay', data: resp.cities });
  } catch (err) {
    return res.status(err.status || 502).json({ success: false, code: err.code, message: err.message });
  }
};

exports.searchFlights = async (req, res) => {
  try {
    const { origin, destination, beginDate, returnDate, tripType = 0, cabin = 0, adults = 1, childs = 0, infants = 0, engineId, flightSearchDetails } = req.body || {};
    if ((!origin || !destination || !beginDate) && (!Array.isArray(flightSearchDetails) || !flightSearchDetails.length)) {
      return res.status(400).json({ success: false, message: 'Origin, Destination, and BeginDate (YYYY-MM-DD) are required.' });
    }
    const resp = await zuelpayService.searchFlights({
      origin,
      destination,
      beginDate,
      returnDate,
      tripType,
      cabin,
      adults,
      childs,
      infants,
      engineId,
      flightSearchDetails
    });
    if (!resp.ok) {
      return res.status(502).json({ success: false, code: resp.code, detectedIp: resp.detectedIp || null, message: resp.message, data: [] });
    }
    return res.status(200).json({ success: true, data: resp.data });
  } catch (err) {
    return res.status(err.status || 502).json({ success: false, code: err.code, message: err.message });
  }
};

exports.repriceFlight = async (req, res) => {
  try {
    const { flightAvailabilityRQ, segment } = req.body || {};
    if (!flightAvailabilityRQ || !segment) {
      return res.status(400).json({ success: false, message: 'flightAvailabilityRQ and segment payload are required.' });
    }
    const resp = await zuelpayService.repriceFlight({ flightAvailabilityRQ, segment });
    if (!resp.ok) {
      return res.status(502).json({ success: false, code: resp.code, detectedIp: resp.detectedIp || null, message: resp.message });
    }
    return res.status(200).json({ success: true, data: resp.data });
  } catch (err) {
    return res.status(err.status || 502).json({ success: false, code: err.code, message: err.message });
  }
};

exports.bookFlight = async (req, res) => {
  await ensureTravelSchema();
  const userId = req.user?.userId || req.user?.id;
  const { amount, origin, destination, journeyDate, bookingPayload, mpin, idempotencyKey } = req.body || {};
  const payAmt = parseFloat(amount);

  if (!bookingPayload || typeof bookingPayload !== 'object') {
    return res.status(400).json({ success: false, code: 'INVALID_PAYLOAD', message: 'Flight booking segment & passenger details are required.' });
  }
  if (!payAmt || isNaN(payAmt) || payAmt < 100) {
    return res.status(400).json({ success: false, code: 'INVALID_AMOUNT', message: 'Valid flight fare amount is required.' });
  }

  const agentId = generateTravelAgentId('ZLPFLT');
  let debit;
  try {
    debit = await debitWalletWithMpin({
      userId,
      amount: payAmt,
      mpin,
      txnType: 'travel',
      ledgerRefType: 'flight_booking',
      description: `Flight Booking ${origin || ''}->${destination || ''} (${agentId})`,
      idempotencyTable: 'travel_bookings',
      idempotencyKey
    });
    if (debit.idempotentReplay) {
      return res.status(200).json({ success: debit.existingRow.status !== 'failed', idempotentReplay: true, data: debit.existingRow });
    }
  } catch (err) {
    return res.status(err.status || 400).json(err);
  }

  const [ordRes] = await db.execute(
    `INSERT INTO travel_bookings (agent_id, user_id, travel_type, origin, destination, journey_date, amount, status, booking_payload, transaction_id, idempotency_key)
     VALUES (?, ?, 'FLIGHT', ?, ?, ?, ?, 'pending', ?, ?, ?)`,
    [agentId, userId, origin || '', destination || '', journeyDate || '', payAmt, JSON.stringify(bookingPayload), debit.txnId, idempotencyKey || null]
  );
  const orderId = ordRes.insertId;

  const result = await zuelpayService.bookFlight({ ...bookingPayload, agent_id: agentId });
  if (result.outcome === 'SUCCESS') {
    await db.execute(
      `UPDATE travel_bookings SET status = 'success', tlid = ?, pnr = ? WHERE id = ?`,
      [result.tlid || null, result.pnr || null, orderId]
    ).catch(() => {});
    await db.execute(`UPDATE transactions SET status = 'completed' WHERE id = ?`, [debit.txnId]).catch(() => {});
    NotificationService.notify({
      userId,
      title: 'Flight Ticket Booked',
      message: `Flight ${origin || ''} → ${destination || ''} confirmed. PNR: ${result.pnr || agentId}`,
      category: 'payment',
      type: 'success'
    }).catch(() => {});
    return res.status(200).json({ success: true, status: 'SUCCESS', message: result.message, data: { orderId, agentId, pnr: result.pnr, tlid: result.tlid, bookingDetail: result.bookingDetail, availableBalance: debit.availableBalance } });
  }

  if (result.outcome === 'PENDING') {
    await db.execute(`UPDATE travel_bookings SET tlid = COALESCE(?, tlid) WHERE id = ?`, [result.tlid || null, orderId]).catch(() => {});
    return res.status(202).json({ success: true, status: 'PENDING', message: result.message, data: { orderId, agentId, tlid: result.tlid, availableBalance: debit.availableBalance } });
  }

  const refund = await refundOrderSafely({
    tableName: 'travel_bookings',
    orderId,
    ledgerRefType: 'flight_refund',
    refundDescription: `Auto-refund failed Flight Booking (${agentId})`,
    reason: result.message,
    tlid: result.tlid
  });
  return res.status(result.code === 'ZUELPAY_IP_NOT_WHITELISTED' ? 502 : 400).json({
    success: false,
    status: 'FAILED',
    code: result.code,
    detectedIp: result.detectedIp || null,
    refunded: refund.refunded,
    message: result.message
  });
};

// ---------- BUS ENDPOINTS ----------

exports.getBusCities = async (req, res) => {
  try {
    if (travelCache.busCities && (Date.now() - travelCache.busCitiesAt) < TRAVEL_CACHE_TTL) {
      return res.status(200).json({ success: true, source: 'zuelpay_cache', data: travelCache.busCities });
    }
    const resp = await zuelpayService.getBusCityList();
    if (!resp.ok) {
      return res.status(502).json({ success: false, code: resp.code, detectedIp: resp.detectedIp || null, message: resp.message, data: [] });
    }
    travelCache.busCities = resp.cities;
    travelCache.busCitiesAt = Date.now();
    return res.status(200).json({ success: true, source: 'zuelpay', data: resp.cities });
  } catch (err) {
    return res.status(err.status || 502).json({ success: false, code: err.code, message: err.message });
  }
};

exports.searchBuses = async (req, res) => {
  try {
    const { sourceCity, destinationCity, doj } = req.body || {};
    if (!sourceCity || !destinationCity || !doj) {
      return res.status(400).json({ success: false, message: 'sourceCity, destinationCity, and doj (yyyy-MM-dd) are required.' });
    }
    const resp = await zuelpayService.searchBuses({ sourceCity, destinationCity, doj });
    if (!resp.ok) {
      return res.status(502).json({ success: false, code: resp.code, detectedIp: resp.detectedIp || null, message: resp.message, data: [] });
    }
    return res.status(200).json({ success: true, data: resp.buses, raw: resp.raw });
  } catch (err) {
    return res.status(err.status || 502).json({ success: false, code: err.code, message: err.message });
  }
};

exports.getBusSeatLayout = async (req, res) => {
  try {
    const { sourceCity, destinationCity, doj, inventoryType, routeScheduleId } = req.body || {};
    if (!sourceCity || !destinationCity || !doj || !routeScheduleId) {
      return res.status(400).json({ success: false, message: 'sourceCity, destinationCity, doj, and routeScheduleId are required.' });
    }
    const resp = await zuelpayService.getBusSeatLayout({ sourceCity, destinationCity, doj, inventoryType, routeScheduleId });
    if (!resp.ok) {
      return res.status(502).json({ success: false, code: resp.code, detectedIp: resp.detectedIp || null, message: resp.message });
    }
    return res.status(200).json({ success: true, data: resp.data });
  } catch (err) {
    return res.status(err.status || 502).json({ success: false, code: err.code, message: err.message });
  }
};

exports.blockBusSeat = async (req, res) => {
  try {
    const payload = req.body || {};
    if (!payload.sourceCity || !payload.destinationCity || !payload.routeScheduleId || !Array.isArray(payload.blockSeatPaxDetails)) {
      return res.status(400).json({ success: false, message: 'Invalid bus blockSeat payload. Route and passenger seat details are required.' });
    }
    const resp = await zuelpayService.blockBusSeat(payload);
    if (!resp.ok) {
      return res.status(502).json({ success: false, code: resp.code, detectedIp: resp.detectedIp || null, message: resp.message });
    }
    return res.status(200).json({ success: true, data: resp.data });
  } catch (err) {
    return res.status(err.status || 502).json({ success: false, code: err.code, message: err.message });
  }
};

exports.bookBusSeat = async (req, res) => {
  await ensureTravelSchema();
  const userId = req.user?.userId || req.user?.id;
  const { blockTicketKey, bookingPayload, amount, sourceCity, destinationCity, doj, mpin, idempotencyKey } = req.body || {};
  const payAmt = parseFloat(amount);

  if (!blockTicketKey) {
    return res.status(400).json({ success: false, code: 'MISSING_BLOCK_KEY', message: 'blockTicketKey from blockSeat is required.' });
  }
  if (!payAmt || isNaN(payAmt) || payAmt < 10) {
    return res.status(400).json({ success: false, code: 'INVALID_AMOUNT', message: 'Valid total fare amount is required.' });
  }

  const agentId = generateTravelAgentId('ZLPBUS');
  let debit;
  try {
    debit = await debitWalletWithMpin({
      userId,
      amount: payAmt,
      mpin,
      txnType: 'travel',
      ledgerRefType: 'bus_booking',
      description: `Bus Ticket ${sourceCity || ''}->${destinationCity || ''} (${agentId})`,
      idempotencyTable: 'travel_bookings',
      idempotencyKey
    });
    if (debit.idempotentReplay) {
      return res.status(200).json({ success: debit.existingRow.status !== 'failed', idempotentReplay: true, data: debit.existingRow });
    }
  } catch (err) {
    return res.status(err.status || 400).json(err);
  }

  const [ordRes] = await db.execute(
    `INSERT INTO travel_bookings (agent_id, user_id, travel_type, origin, destination, journey_date, amount, status, block_ticket_key, booking_payload, transaction_id, idempotency_key)
     VALUES (?, ?, 'BUS', ?, ?, ?, ?, 'pending', ?, ?, ?, ?)`,
    [agentId, userId, sourceCity || '', destinationCity || '', doj || '', payAmt, blockTicketKey, JSON.stringify(bookingPayload || {}), debit.txnId, idempotencyKey || null]
  );
  const orderId = ordRes.insertId;

  const result = await zuelpayService.bookBusSeat({ blockTicketKey, bookingPayload });
  if (result.outcome === 'SUCCESS') {
    await db.execute(
      `UPDATE travel_bookings SET status = 'success', tlid = ?, pnr = ?, ets_ticket_no = ? WHERE id = ?`,
      [result.tlid || null, result.busPnr || null, result.etsTicketNo || null, orderId]
    ).catch(() => {});
    await db.execute(`UPDATE transactions SET status = 'completed' WHERE id = ?`, [debit.txnId]).catch(() => {});
    NotificationService.notify({
      userId,
      title: 'Bus Ticket Booked',
      message: `Bus ${sourceCity || ''} → ${destinationCity || ''} confirmed. PNR: ${result.busPnr || result.etsTicketNo || agentId}`,
      category: 'payment',
      type: 'success'
    }).catch(() => {});
    return res.status(200).json({
      success: true,
      status: 'SUCCESS',
      message: result.message,
      data: {
        orderId,
        agentId,
        tlid: result.tlid,
        busPnr: result.busPnr,
        etsTicketNo: result.etsTicketNo,
        bookingDetail: result.bookingDetail,
        availableBalance: debit.availableBalance
      }
    });
  }

  if (result.outcome === 'PENDING') {
    await db.execute(`UPDATE travel_bookings SET tlid = COALESCE(?, tlid) WHERE id = ?`, [result.tlid || null, orderId]).catch(() => {});
    return res.status(202).json({ success: true, status: 'PENDING', message: result.message, data: { orderId, agentId, tlid: result.tlid, availableBalance: debit.availableBalance } });
  }

  const refund = await refundOrderSafely({
    tableName: 'travel_bookings',
    orderId,
    ledgerRefType: 'bus_refund',
    refundDescription: `Auto-refund failed Bus Booking (${agentId})`,
    reason: result.message,
    tlid: result.tlid
  });
  return res.status(result.code === 'ZUELPAY_IP_NOT_WHITELISTED' ? 502 : 400).json({
    success: false,
    status: 'FAILED',
    code: result.code,
    detectedIp: result.detectedIp || null,
    refunded: refund.refunded,
    message: result.message
  });
};

exports.cancelBusTicket = async (req, res) => {
  await ensureTravelSchema();
  const userId = req.user?.userId || req.user?.id;
  const { etsTicketNo, seatNbrsToCancel } = req.body || {};
  if (!etsTicketNo || !seatNbrsToCancel) {
    return res.status(400).json({ success: false, message: 'etsTicketNo and seatNbrsToCancel are required.' });
  }
  try {
    const resp = await zuelpayService.cancelBusTicket({ etsTicketNo, seatNbrsToCancel });
    if (!resp.ok) {
      return res.status(502).json({ success: false, code: resp.code, detectedIp: resp.detectedIp || null, message: resp.message });
    }
    await db.execute(
      `UPDATE travel_bookings SET status = 'cancelled' WHERE user_id = ? AND ets_ticket_no = ?`,
      [userId, String(etsTicketNo).trim()]
    ).catch(() => {});
    return res.status(200).json({ success: true, data: resp.data });
  } catch (err) {
    return res.status(err.status || 502).json({ success: false, code: err.code, message: err.message });
  }
};

exports.getBookings = async (req, res) => {
  await ensureTravelSchema();
  const userId = req.user?.userId || req.user?.id;
  try {
    const [rows] = await db.execute(
      `SELECT id, agent_id, travel_type, origin, destination, journey_date, amount, status, tlid, pnr, ets_ticket_no, failure_reason, created_at
       FROM travel_bookings
       WHERE user_id = ?
       ORDER BY created_at DESC
       LIMIT 30`,
      [userId]
    );
    return res.status(200).json({ success: true, count: rows.length, data: rows });
  } catch (err) {
    return res.status(500).json({ success: false, message: 'Failed to load travel bookings.' });
  }
};

exports.ensureTravelSchema = ensureTravelSchema;
