import api from './api';

const virtualAccountService = {
  getMyDetails: async () => {
    const res = await api.get('/virtual-account/me');
    return res.data;
  },

  createUpiDeeplink: async (payload) => {
    const res = await api.post('/virtual-account/upi-deeplink', payload);
    return res.data;
  },

  generateBankAccount: async (payload) => {
    const res = await api.post('/virtual-account/bank-account', payload);
    return res.data;
  },

  verifyUtr: async (payload) => {
    const res = await api.post('/virtual-account/verify-utr', payload);
    return res.data;
  },

  createUpiOrder: async (payload) => {
    const res = await api.post('/virtual-account/upi-order', payload);
    return res.data;
  },

  createUpiIntentLink: async (payload) => {
    const res = await api.post('/virtual-account/upi-link', payload);
    return res.data;
  },

  checkCollectionStatus: async ({ tlid, order_id, merchant_order_id }) => {
    const res = await api.get('/virtual-account/collection-status', {
      params: { tlid, order_id, merchant_order_id }
    });
    return res.data;
  }
};

export default virtualAccountService;
