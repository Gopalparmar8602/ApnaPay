import api from './api';

const verificationService = {
  verifyPan: async (pan) => (await api.post('/verification/pan', { pan })).data,
  verifyVoter: async (voterId) => (await api.post('/verification/voter', { voterId })).data,
  generateAadhaarOtp: async (aadhaarNumber) => (await api.post('/verification/aadhaar-otp', { aadhaarNumber })).data,
  verifyAadhaarOtp: async (payload) => (await api.post('/verification/aadhaar-verify', payload)).data,
  verifyUpi: async (upiId) => (await api.post('/verification/upi', { upiId })).data,
  verifyBank: async (payload) => (await api.post('/verification/bank', payload)).data,
  verifyLicense: async (payload) => (await api.post('/verification/license', payload)).data,
  verifyPassport: async (payload) => (await api.post('/verification/passport', payload)).data,
  verifyGstin: async (payload) => (await api.post('/verification/gstin', payload)).data,
  verifyFastag: async (rcNumber) => (await api.post('/verification/fastag', { rcNumber })).data,
  submitFundRequest: async (payload) => (await api.post('/verification/fund-request', payload)).data
};

export default verificationService;
