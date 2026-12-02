import api from './api';

const giftCardService = {
  getCategories: async () => {
    const res = await api.get('/giftcards/categories');
    return res.data;
  },

  getBrands: async (type = 'ALL') => {
    const res = await api.get('/giftcards/brands', { params: { type } });
    return res.data;
  },

  buyGiftCard: async (payload) => {
    const res = await api.post('/giftcards/buy', payload);
    return res.data;
  },

  getOrders: async () => {
    const res = await api.get('/giftcards/orders');
    return res.data;
  }
};

export default giftCardService;
