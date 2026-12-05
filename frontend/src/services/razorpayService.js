import api from './api';

const razorpayService = {
  getConfig: async () => {
    const res = await api.get('/payment/razorpay/config');
    return res.data;
  },

  // Generic payment orders
  createOrder: async (payload) => {
    const res = await api.post('/payment/razorpay/create-order', payload);
    return res.data;
  },
  verifyOrder: async (payload) => {
    const res = await api.post('/payment/razorpay/verify', payload);
    return res.data;
  },

  // Wallet Top-Up
  createWalletOrder: async (amount, paymentMethod = 'Razorpay') => {
    const res = await api.post('/wallet/razorpay/create-order', { amount, paymentMethod });
    return res.data;
  },
  verifyWalletTopup: async (payload) => {
    const res = await api.post('/wallet/razorpay/verify', payload);
    return res.data;
  },

  // Bill Payments
  createBillOrder: async (payload) => {
    const res = await api.post('/bills/razorpay/create-order', payload);
    return res.data;
  },
  verifyBillPayment: async (payload) => {
    const res = await api.post('/bills/razorpay/verify', payload);
    return res.data;
  },

  // Mobile & DTH Recharge
  createRechargeOrder: async (payload) => {
    const res = await api.post('/recharge/razorpay/create-order', payload);
    return res.data;
  },
  verifyRechargePayment: async (payload) => {
    const res = await api.post('/recharge/razorpay/verify', payload);
    return res.data;
  },

  // SIP & Wealth
  createSipOrder: async (payload) => {
    const res = await api.post('/sip/razorpay/create-order', payload);
    return res.data;
  },

  // Digital Land
  createLandOrder: async (payload) => {
    const res = await api.post('/land/razorpay/create-order', payload);
    return res.data;
  },
  verifyLandPayment: async (payload) => {
    const res = await api.post('/land/razorpay/verify', payload);
    return res.data;
  },

  // Money Transfer (Mobile / UPI)
  createTransferOrder: async (payload) => {
    const res = await api.post('/wallet/transfer/razorpay/create-order', payload);
    return res.data;
  },
  verifyTransfer: async (payload) => {
    const res = await api.post('/wallet/transfer/razorpay/verify', payload);
    return res.data;
  }
};

export default razorpayService;
