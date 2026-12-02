import api from './api';

const challanService = {
  getRcDetails: async (rcNumber) => {
    const res = await api.post('/challan/rc-details', { rcNumber });
    return res.data;
  },

  fetchChallans: async (payload) => {
    const res = await api.post('/challan/fetch', payload);
    return res.data;
  },

  payChallan: async (payload) => {
    const res = await api.post('/challan/pay', payload);
    return res.data;
  },

  getOrders: async () => {
    const res = await api.get('/challan/orders');
    return res.data;
  }
};

export default challanService;
