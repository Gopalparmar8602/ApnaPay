import api from './api';

const billService = {
  // 1. GET /api/bills/categories - All active categories
  getCategories: async () => {
    const res = await api.get('/bills/categories');
    return res.data;
  },

  // 2. GET /api/bills/billers?category=... - Billers for a category
  getBillers: async (category, page = 1, limit = 50, search = '', state = '') => {
    const params = { category, page, limit };
    if (search) params.search = search;
    if (state && state !== 'ALL') params.state = state;
    const res = await api.get('/bills/billers', { params });
    return res.data;
  },

  // 3. POST /api/bills/fetch - Fetch bill details by consumer number
  fetchBill: async ({ billerId, consumerNumber }) => {
    const res = await api.post('/bills/fetch', { billerId, consumerNumber });
    return res.data;
  },

  // 4. POST /api/bills/validate - Server-side verification before payment
  validateBill: async ({ fetchReferenceId, billerId, consumerNumber, amount, billAmount }) => {
    const res = await api.post('/bills/validate', {
      fetchReferenceId,
      billerId,
      consumerNumber,
      amount: amount !== undefined ? amount : billAmount
    });
    return res.data;
  },

  // 5. POST /api/bills/payments - Execute payment (DEMO or WALLET mode)
  payBill: async (payload) => {
    const res = await api.post('/bills/payments', payload);
    return res.data;
  },

  // 6. GET /api/bills/payments/:id - Single payment status & receipt
  getPaymentDetails: async (idOrTxnRef) => {
    const res = await api.get(`/bills/payments/${idOrTxnRef}`);
    return res.data;
  },

  // 7. GET /api/bills/history - User's payment history with filters
  getHistory: async (params = {}) => {
    const res = await api.get('/bills/history', { params });
    return res.data;
  },

  // 8. POST /api/bills/favorites - Save biller & consumer number
  saveFavorite: async ({ billerId, consumerNumber, nickname }) => {
    const res = await api.post('/bills/favorites', { billerId, consumerNumber, nickname });
    return res.data;
  },

  // 9. GET /api/bills/favorites - Retrieve saved favorite billers
  getFavorites: async () => {
    const res = await api.get('/bills/favorites');
    return res.data;
  },

  // 10. DELETE /api/bills/favorites/:id - Remove saved favorite
  deleteFavorite: async (id) => {
    const res = await api.delete(`/bills/favorites/${id}`);
    return res.data;
  },

  // 11. ZuelPay Live BBPS Utility Bill APIs
  getZuelpayCategories: async () => {
    const res = await api.get('/bills/zuelpay/categories');
    return res.data;
  },

  getZuelpayBillers: async (type = 'ELECTRICITY') => {
    const res = await api.get('/bills/zuelpay/lists', { params: { type } });
    return res.data;
  },

  fetchZuelpayBill: async (payload) => {
    const res = await api.post('/bills/zuelpay/fetch', payload);
    return res.data;
  },

  payZuelpayBill: async (payload) => {
    const res = await api.post('/bills/zuelpay/pay', payload);
    return res.data;
  }
};

export default billService;

