import api from './api';

const digigoldService = {
  getMarketRates: async (refresh = false) => {
    const res = await api.get('/digital-gold/market-rates', {
      params: refresh ? { refresh: '1' } : undefined
    });
    return res.data;
  },

  getMarketHistory: async (limit = 20) => {
    const res = await api.get('/digital-gold/market-history', { params: { limit } });
    return res.data;
  },

  getSyncStatus: async () => {
    const res = await api.get('/digital-gold/sync-status');
    return res.data;
  },

  syncMarketRates: async () => {
    const res = await api.post('/digital-gold/sync');
    return res.data;
  },

  getLiveRate: async (rateSource = 'ibja') => {
    const res = await api.get('/digigold/live-rate', {
      params: rateSource ? { rateSource } : undefined
    });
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
