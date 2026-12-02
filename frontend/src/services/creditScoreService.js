import api from './api';

const creditScoreService = {
  getPrefill: async () => {
    const res = await api.get('/credit-score/prefill');
    return res.data;
  },

  checkScore: async (payload) => {
    const res = await api.post('/credit-score/check', payload);
    return res.data;
  },

  getHistory: async () => {
    const res = await api.get('/credit-score/history');
    return res.data;
  },

  getReportById: async (id) => {
    const res = await api.get(`/credit-score/reports/${id}`);
    return res.data;
  }
};

export default creditScoreService;
