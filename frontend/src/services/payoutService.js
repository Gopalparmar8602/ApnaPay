import api from './api';

const payoutService = {
  initiateUpiPayout: async ({ vpa, mobile, accountName, amount, mpin, idempotencyKey }) => {
    const res = await api.post('/payout/upi', {
      vpa,
      mobile,
      accountName,
      amount,
      mpin,
      idempotencyKey
    });
    return res.data;
  },

  checkUpiStatus: async ({ agentId, tlid } = {}) => {
    const res = await api.get('/payout/upi/status', {
      params: {
        ...(agentId ? { agent_id: agentId } : {}),
        ...(tlid ? { tlid } : {})
      }
    });
    return res.data;
  },

  initiateBankPayout: async ({ account, accountName, ifsc, paymentType = 'IMPS', mobile, email, amount, remark, mpin, idempotencyKey }) => {
    const res = await api.post('/payout/bank', {
      account,
      accountName,
      ifsc,
      paymentType,
      mobile,
      email,
      amount,
      remark,
      mpin,
      idempotencyKey
    });
    return res.data;
  },

  checkBankStatus: async ({ agentId, tlid } = {}) => {
    const res = await api.get('/payout/bank/status', {
      params: {
        ...(agentId ? { agent_id: agentId } : {}),
        ...(tlid ? { tlid } : {})
      }
    });
    return res.data;
  },

  getHistory: async () => {
    const res = await api.get('/payout/history');
    return res.data;
  }
};

export default payoutService;
