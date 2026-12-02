import api from './api';

const creditCardService = {
  // Credit Card Bill Pay
  getBillers: async () => {
    const res = await api.get('/credit-card/billers');
    return res.data;
  },

  fetchBill: async (payload) => {
    const res = await api.post('/credit-card/fetch-bill', payload);
    return res.data;
  },

  payBill: async (payload) => {
    const res = await api.post('/credit-card/pay-bill', payload);
    return res.data;
  },

  // Credit Card to Bank
  createPaymentLink: async (payload) => {
    const res = await api.post('/credit-card/to-bank/create-link', payload);
    return res.data;
  },

  payoutToBank: async (payload) => {
    const res = await api.post('/credit-card/to-bank/payout', payload);
    return res.data;
  },

  getToBankBalance: async () => {
    const res = await api.get('/credit-card/to-bank/balance');
    return res.data;
  },

  getToBankStatus: async ({ agent_id, tlid }) => {
    const res = await api.get('/credit-card/to-bank/status', { params: { agent_id, tlid } });
    return res.data;
  },

  // History
  getOrders: async () => {
    const res = await api.get('/credit-card/orders');
    return res.data;
  }
};

export default creditCardService;
