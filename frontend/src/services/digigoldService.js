import api from './api';

const digigoldService = {
  getLiveRate: async () => {
    const res = await api.get('/digigold/live-rate');
    return res.data;
  },

  getAccount: async () => {
    const res = await api.get('/digigold/account');
    return res.data;
  },

  registerCustomer: async (payload) => {
    const res = await api.post('/digigold/register', payload);
    return res.data;
  },

  calculateRate: async (payload) => {
    const res = await api.post('/digigold/calculate', payload);
    return res.data;
  },

  buyGold: async (payload) => {
    const res = await api.post('/digigold/buy', payload);
    return res.data;
  },

  addBankAccount: async (payload) => {
    const res = await api.post('/digigold/add-bank', payload);
    return res.data;
  },

  sellGold: async (payload) => {
    const res = await api.post('/digigold/sell', payload);
    return res.data;
  }
};

export default digigoldService;
