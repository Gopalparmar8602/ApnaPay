import api from './api';

const travelService = {
  // Flights
  getFlightCities: async () => {
    const res = await api.get('/travel/flights/cities');
    return res.data;
  },

  searchFlights: async (payload) => {
    const res = await api.post('/travel/flights/search', payload);
    return res.data;
  },

  repriceFlight: async (payload) => {
    const res = await api.post('/travel/flights/reprice', payload);
    return res.data;
  },

  bookFlight: async (payload) => {
    const res = await api.post('/travel/flights/book', payload);
    return res.data;
  },

  // Bus
  getBusCities: async () => {
    const res = await api.get('/travel/bus/cities');
    return res.data;
  },

  searchBuses: async (payload) => {
    const res = await api.post('/travel/bus/search', payload);
    return res.data;
  },

  getBusSeatLayout: async (payload) => {
    const res = await api.post('/travel/bus/seat-layout', payload);
    return res.data;
  },

  blockBusSeat: async (payload) => {
    const res = await api.post('/travel/bus/block', payload);
    return res.data;
  },

  bookBusSeat: async (payload) => {
    const res = await api.post('/travel/bus/book', payload);
    return res.data;
  },

  cancelBusTicket: async (payload) => {
    const res = await api.post('/travel/bus/cancel', payload);
    return res.data;
  },

  // History
  getBookings: async () => {
    const res = await api.get('/travel/bookings');
    return res.data;
  }
};

export default travelService;
