const express = require('express');
const rateLimit = require('express-rate-limit');
const router = express.Router();
const authMiddleware = require('../middleware/authMiddleware');
const travelController = require('../controllers/travelController');

const bookingLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 15,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, message: 'Too many booking requests. Please wait a minute.' }
});

router.use(authMiddleware);

// Flights
router.get('/flights/cities', travelController.getFlightCities);
router.post('/flights/search', travelController.searchFlights);
router.post('/flights/reprice', travelController.repriceFlight);
router.post('/flights/book', bookingLimiter, travelController.bookFlight);

// Buses
router.get('/bus/cities', travelController.getBusCities);
router.post('/bus/search', travelController.searchBuses);
router.post('/bus/seat-layout', travelController.getBusSeatLayout);
router.post('/bus/block', bookingLimiter, travelController.blockBusSeat);
router.post('/bus/book', bookingLimiter, travelController.bookBusSeat);
router.post('/bus/cancel', travelController.cancelBusTicket);

// Shared User Travel History
router.get('/bookings', travelController.getBookings);

module.exports = router;
