import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ShieldCheck,
  CreditCard,
  Smartphone,
  User,
  Landmark,
  FileText,
  History,
  CheckCircle2,
  AlertCircle,
  Clock,
  XCircle,
  RefreshCw,
  ArrowRight,
  Lock,
  Upload,
  Trash2,
  Wallet
} from 'lucide-react';
import api from '../../services/api';
import {
  pageStackStyle,
  heroBannerStyle,
  cardStyle,
  subCardStyle,
  labelStyle,
  inputStyle,
  selectStyle,
  primaryBtnStyle,
  emeraldBtnStyle,
  secondaryBtnStyle,
  tabBtnStyle,
  walletPillStyle,
  errorBannerStyle,
  successBannerStyle
} from '../../utils/apnaTheme';

const TABS = [
  { id: 'dashboard', label: 'KYC Dashboard', icon: ShieldCheck },
  { id: 'pan', label: 'PAN Verification', icon: CreditCard },
  { id: 'aadhaar', label: 'Aadhaar Verification', icon: Smartphone },
  { id: 'personal', label: 'Personal Details', icon: User },
  { id: 'bank', label: 'Bank Account', icon: Landmark },
  { id: 'application', label: 'Application Status', icon: FileText },
  { id: 'history', label: 'Verification History', icon: History }
];

function getStatusBadgeMeta(rawStatus) {
  const s = String(rawStatus || 'not_started').toLowerCase();
  if (s === 'verified' || s === 'approved') {
    return {
      label: 'Verified',
      bg: 'rgba(0, 229, 153, 0.14)',
      color: '#00E599',
      border: 'rgba(0, 229, 153, 0.40)',
      Icon: CheckCircle2
    };
  }
  if (s === 'rejected') {
    return {
      label: 'Rejected',
      bg: 'rgba(255, 77, 77, 0.14)',
      color: '#FCA5A5',
      border: 'rgba(255, 77, 77, 0.40)',
      Icon: XCircle
    };
  }
  if (s === 'failed') {
    return {
      label: 'Failed',
      bg: 'rgba(255, 77, 77, 0.14)',
      color: '#FCA5A5',
      border: 'rgba(255, 77, 77, 0.40)',
      Icon: AlertCircle
    };
  }
  if (s === 'pending' || s === 'under_review') {
    return {
      label: s === 'under_review' ? 'Under Review' : 'Pending',
      bg: 'rgba(245, 158, 11, 0.14)',
      color: '#FBBF24',
      border: 'rgba(245, 158, 11, 0.40)',
      Icon: Clock
    };
  }
  if (s === 'in_progress') {
    return {
      label: 'In Progress',
      bg: 'rgba(0, 168, 255, 0.14)',
      color: '#38BDF8',
      border: 'rgba(0, 168, 255, 0.40)',
      Icon: Clock
    };
  }
  return {
    label: 'Not Started',
    bg: 'rgba(148, 163, 184, 0.12)',
    color: '#94A3B8',
    border: 'rgba(148, 163, 184, 0.30)',
    Icon: AlertCircle
  };
}

function StatusPill({ status }) {
  const meta = getStatusBadgeMeta(status);
  const Icon = meta.Icon;
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '5px',
        padding: '4px 10px',
        borderRadius: '999px',
        fontSize: '11px',
        fontWeight: '800',
        textTransform: 'uppercase',
        letterSpacing: '0.3px',
        background: meta.bg,
        color: meta.color,
        border: `1px solid ${meta.border}`
      }}
    >
      <Icon size={12} />
      {meta.label}
    </span>
  );
}

export default function UserKycCenter() {
  const navigate = useNavigate();

  const [activeTab, setActiveTab] = useState('dashboard');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [kycState, setKycState] = useState(null);
  const [historyList, setHistoryList] = useState([]);
  const [feedback, setFeedback] = useState(null); // { type: 'success'|'error'|'warning', text }

  // Step 1: PAN Verification
  const [panNumber, setPanNumber] = useState('');
  const [panFullName, setPanFullName] = useState('');
  const [panDob, setPanDob] = useState('');
  const [panConsent, setPanConsent] = useState(true);

  // Step 2: Aadhaar Verification
  const [aadhaarNumber, setAadhaarNumber] = useState('');
  const [aadhaarConsent, setAadhaarConsent] = useState(false);
  const [aadhaarOtp, setAadhaarOtp] = useState('');
  const [aadhaarClientId, setAadhaarClientId] = useState('');
  const [aadhaarOtpSent, setAadhaarOtpSent] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);

  // Step 3: Personal Details & Documents
  const [personalForm, setPersonalForm] = useState({
    full_name: '',
    date_of_birth: '',
    gender: 'Male',
    father_name: '',
    address: '',
    city: '',
    state: '',
    postal_code: ''
  });
  const [docType, setDocType] = useState('PAN Card Copy');
  const [docRefInput, setDocRefInput] = useState('');

  // Step 4: Bank Account Verification
  const [bankForm, setBankForm] = useState({
    accountHolderName: '',
    bankName: '',
    accountNumber: '',
    ifscCode: ''
  });

  // Step 5: Final Application Consent
  const [finalConsent, setFinalConsent] = useState(false);

  const loadKycOverview = useCallback(async () => {
    setLoading(true);
    try {
      const [statusRes, histRes] = await Promise.all([
        api.get('/kyc/status'),
        api.get('/kyc/history').catch(() => ({ data: { data: { history: [] } } }))
      ]);

      const payload = statusRes.data?.data || {};
      setKycState(payload);

      if (payload.user?.full_name) {
        setPanFullName((prev) => prev || payload.pan?.verified_name || payload.user.full_name);
        setBankForm((prev) => ({
          ...prev,
          accountHolderName: prev.accountHolderName || payload.bank?.account_holder_name || payload.user.full_name,
          bankName: prev.bankName || payload.bank?.bank_name || '',
          ifscCode: prev.ifscCode || payload.bank?.ifsc || ''
        }));
      }

      if (payload.pan?.dob) setPanDob((prev) => prev || payload.pan.dob);
      if (payload.aadhaar?.client_id) setAadhaarClientId(payload.aadhaar.client_id);

      if (payload.personal_details) {
        setPersonalForm((prev) => ({
          full_name: prev.full_name || payload.personal_details.full_name || payload.user?.full_name || '',
          date_of_birth: prev.date_of_birth || payload.personal_details.date_of_birth || payload.pan?.dob || '',
          gender: prev.gender || payload.personal_details.gender || 'Male',
          father_name: prev.father_name || payload.personal_details.father_name || '',
          address: prev.address || payload.personal_details.address || '',
          city: prev.city || payload.personal_details.city || '',
          state: prev.state || payload.personal_details.state || '',
          postal_code: prev.postal_code || payload.personal_details.postal_code || ''
        }));
      }

      const hist = histRes.data?.data?.history || payload.history || [];
      setHistoryList(hist);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err.response?.data?.message || 'Unable to load KYC status from server.'
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadKycOverview();
  }, [loadKycOverview]);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = setInterval(() => {
      setResendCooldown((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(timer);
  }, [resendCooldown]);

  const showBanner = (type, text) => {
    setFeedback({ type, text });
  };

  // 1. PAN Verification Submit
  const handleVerifyPan = async (e) => {
    e.preventDefault();
    setFeedback(null);
    const cleanPan = panNumber.trim().toUpperCase();
    if (!/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/.test(cleanPan)) {
      return showBanner('error', 'Enter a valid 10-character PAN (e.g. ABCDE1234F).');
    }
    if (panFullName.trim().length < 2) {
      return showBanner('error', 'Full Name as per PAN is required.');
    }
    if (!panDob) {
      return showBanner('error', 'Date of Birth is required.');
    }
    if (!panConsent) {
      return showBanner('error', 'Please accept PAN verification consent.');
    }

    setBusy(true);
    try {
      const res = await api.post('/kyc/pan/verify', {
        panNumber: cleanPan,
        fullName: panFullName.trim(),
        dateOfBirth: panDob,
        consent: panConsent
      });
      const d = res.data?.data || {};
      if (d.provider_unavailable) {
        showBanner('warning', res.data?.message || 'PAN saved as Pending (Verification provider currently unavailable).');
      } else {
        showBanner('success', res.data?.message || 'PAN verified successfully.');
      }
      await loadKycOverview();
    } catch (err) {
      showBanner('error', err.response?.data?.message || 'PAN verification failed.');
      await loadKycOverview();
    } finally {
      setBusy(false);
    }
  };

  // 2A. Initiate Aadhaar OTP
  const handleGenerateAadhaarOtp = async (e) => {
    e.preventDefault();
    setFeedback(null);
    const digits = aadhaarNumber.replace(/\D/g, '');
    if (digits.length !== 12) {
      return showBanner('error', 'Aadhaar number must be exactly 12 numeric digits.');
    }
    if (!aadhaarConsent) {
      return showBanner('error', 'Explicit UIDAI Aadhaar consent must be checked before requesting OTP.');
    }

    setBusy(true);
    try {
      const res = await api.post('/kyc/aadhaar/verify', {
        aadhaarNumber: digits,
        consent: true
      });
      const d = res.data?.data || {};
      if (d.client_id) setAadhaarClientId(d.client_id);
      if (d.otp_dispatched) {
        setAadhaarOtpSent(true);
        setResendCooldown(d.resend_cooldown_seconds || 30);
        showBanner('success', res.data?.message || 'UIDAI OTP sent to your Aadhaar-linked mobile.');
      } else {
        setAadhaarOtpSent(false);
        showBanner('warning', res.data?.message || 'Aadhaar saved as Pending (Provider unavailable).');
      }
      setAadhaarNumber('');
      await loadKycOverview();
    } catch (err) {
      showBanner('error', err.response?.data?.message || 'Failed to initiate Aadhaar verification.');
      await loadKycOverview();
    } finally {
      setBusy(false);
    }
  };

  // 2B. Verify Aadhaar OTP
  const handleVerifyAadhaarOtp = async (e) => {
    e.preventDefault();
    setFeedback(null);
    const cleanOtp = aadhaarOtp.trim();
    if (!/^\d{6}$/.test(cleanOtp)) {
      return showBanner('error', 'Enter a valid 6-digit numeric Aadhaar OTP.');
    }

    setBusy(true);
    try {
      const res = await api.post('/kyc/aadhaar/verify-otp', {
        otp: cleanOtp,
        clientId: aadhaarClientId
      });
      showBanner('success', res.data?.message || 'Aadhaar verified successfully!');
      setAadhaarOtp('');
      setAadhaarOtpSent(false);
      await loadKycOverview();
    } catch (err) {
      showBanner('error', err.response?.data?.message || 'Aadhaar OTP verification failed.');
      await loadKycOverview();
    } finally {
      setBusy(false);
    }
  };

  // 2C. Resend Aadhaar OTP
  const handleResendAadhaarOtp = async () => {
    if (resendCooldown > 0 || busy) return;
    setFeedback(null);
    setBusy(true);
    try {
      const res = await api.post('/kyc/aadhaar/resend-otp');
      const d = res.data?.data || {};
      if (d.client_id) setAadhaarClientId(d.client_id);
      if (d.provider_unavailable) {
        showBanner('warning', res.data?.message || 'Aadhaar provider currently unavailable.');
      } else {
        setResendCooldown(d.resend_cooldown_seconds || 30);
        showBanner('success', res.data?.message || 'New Aadhaar OTP dispatched.');
      }
    } catch (err) {
      showBanner('error', err.response?.data?.message || 'Unable to resend Aadhaar OTP.');
    } finally {
      setBusy(false);
    }
  };

  // 3. Save Personal Details
  const handleSavePersonalDetails = async (e) => {
    e.preventDefault();
    setFeedback(null);
    if (!personalForm.full_name || personalForm.full_name.trim().length < 2) {
      return showBanner('error', 'Full Name is required.');
    }
    if (!personalForm.date_of_birth) {
      return showBanner('error', 'Date of Birth is required.');
    }
    if (!personalForm.father_name || personalForm.father_name.trim().length < 2) {
      return showBanner('error', "Father's Name is required.");
    }
    if (!personalForm.address || personalForm.address.trim().length < 5) {
      return showBanner('error', 'Complete residential address is required.');
    }
    if (!/^\d{6}$/.test(String(personalForm.postal_code || '').trim())) {
      return showBanner('error', 'PIN Code must be a valid 6-digit number.');
    }

    setBusy(true);
    try {
      const res = await api.put('/kyc/personal-details', personalForm);
      showBanner('success', res.data?.message || 'Personal details saved successfully.');
      await loadKycOverview();
    } catch (err) {
      showBanner('error', err.response?.data?.message || 'Failed to save personal details.');
    } finally {
      setBusy(false);
    }
  };

  // Document attachment helper
  const handleUploadDocument = async (e) => {
    e.preventDefault();
    setFeedback(null);
    if (!docType) return;
    setBusy(true);
    try {
      await api.post('/kyc/documents', {
        document_type: docType,
        document_image: docRefInput.trim() || `${docType.toLowerCase().replace(/\s+/g, '_')}_${Date.now()}`
      });
      setDocRefInput('');
      showBanner('success', `${docType} added to your KYC record.`);
      await loadKycOverview();
    } catch (err) {
      showBanner('error', err.response?.data?.message || 'Failed to attach document.');
    } finally {
      setBusy(false);
    }
  };

  const handleDeleteDocument = async (docId) => {
    setBusy(true);
    try {
      await api.delete(`/kyc/documents/${docId}`);
      showBanner('success', 'Pending document removed.');
      await loadKycOverview();
    } catch (err) {
      showBanner('error', err.response?.data?.message || 'Unable to delete document.');
    } finally {
      setBusy(false);
    }
  };

  // 4. Verify Bank Account
  const handleVerifyBank = async (e) => {
    e.preventDefault();
    setFeedback(null);
    const acc = bankForm.accountNumber.replace(/\D/g, '');
    const ifsc = bankForm.ifscCode.trim().toUpperCase();
    if (bankForm.accountHolderName.trim().length < 2) {
      return showBanner('error', 'Account Holder Name is required.');
    }
    if (bankForm.bankName.trim().length < 2) {
      return showBanner('error', 'Bank Name is required.');
    }
    if (acc.length < 9 || acc.length > 18) {
      return showBanner('error', 'Account Number must be between 9 and 18 numeric digits.');
    }
    if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) {
      return showBanner('error', 'Invalid IFSC code format (e.g. HDFC0001234).');
    }

    setBusy(true);
    try {
      const res = await api.post('/kyc/bank/verify', {
        accountHolderName: bankForm.accountHolderName.trim(),
        bankName: bankForm.bankName.trim(),
        accountNumber: acc,
        ifscCode: ifsc
      });
      const d = res.data?.data || {};
      if (d.provider_unavailable) {
        showBanner('warning', res.data?.message || 'Bank details saved as Pending (Provider unavailable).');
      } else {
        showBanner('success', res.data?.message || 'Bank account verified successfully.');
      }
      setBankForm((prev) => ({ ...prev, accountNumber: '' }));
      await loadKycOverview();
    } catch (err) {
      showBanner('error', err.response?.data?.message || 'Bank account verification failed.');
      await loadKycOverview();
    } finally {
      setBusy(false);
    }
  };

  // 5. Final KYC Application Submission
  const handleSubmitApplication = async (e) => {
    e.preventDefault();
    setFeedback(null);
    if (!finalConsent) {
      return showBanner('error', 'Please accept the KYC declaration & regulatory consent before submitting.');
    }
    setBusy(true);
    try {
      const res = await api.post('/kyc/submit', { consent: true });
      showBanner('success', res.data?.message || 'KYC application submitted!');
      await loadKycOverview();
    } catch (err) {
      showBanner('error', err.response?.data?.message || 'Unable to submit KYC application.');
      await loadKycOverview();
    } finally {
      setBusy(false);
    }
  };

  if (loading && !kycState) {
    return (
      <div style={cardStyle}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', color: '#A9BDD7' }}>
          <RefreshCw size={18} className="spin" />
          <span>Loading unified KYC Verification center...</span>
        </div>
      </div>
    );
  }

  const overallStatus = kycState?.overall_status || 'not_started';
  const completionPct = Number(kycState?.completion_percentage || 0);
  const pan = kycState?.pan || {};
  const aadhaar = kycState?.aadhaar || {};
  const personal = kycState?.personal_details || {};
  const bank = kycState?.bank || {};
  const app = kycState?.application || {};
  const docs = kycState?.documents || [];
  const eligibility = kycState?.wallet_eligibility || {};

  return (
    <div style={pageStackStyle}>
      {/* Hero Banner */}
      <div style={heroBannerStyle}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <h2 style={{ margin: 0, fontSize: '20px', fontWeight: '800', color: '#FFFFFF' }}>
              Unified KYC Verification
            </h2>
            <StatusPill status={overallStatus} />
          </div>
          <p style={{ margin: '6px 0 0', fontSize: '13px', color: '#A9BDD7' }}>
            Complete PAN, Aadhaar OTP, Personal Details &amp; Bank verification to unlock Full KYC Wallet Limits.
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          <div style={walletPillStyle}>
            <Wallet size={15} color="#00D5FF" />
            <span>
              Tier: <strong style={{ color: '#FFFFFF' }}>{eligibility.walletTier || 'Minimum KYC'}</strong>
            </span>
          </div>
          <button
            type="button"
            onClick={loadKycOverview}
            disabled={loading || busy}
            style={secondaryBtnStyle(loading || busy)}
          >
            <RefreshCw size={14} className={loading ? 'spin' : ''} /> Refresh
          </button>
        </div>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          style={
            feedback.type === 'success'
              ? successBannerStyle
              : feedback.type === 'warning'
              ? {
                  background: 'rgba(245, 158, 11, 0.12)',
                  border: '1px solid rgba(245, 158, 11, 0.40)',
                  borderRadius: '12px',
                  padding: '14px 16px',
                  display: 'flex',
                  gap: '10px',
                  alignItems: 'flex-start',
                  color: '#FDE68A',
                  fontSize: '13px'
                }
              : errorBannerStyle
          }
        >
          <AlertCircle size={17} style={{ flexShrink: 0, marginTop: '1px' }} />
          <span>{feedback.text}</span>
        </div>
      )}

      {/* Unified Section Tabs */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
        {TABS.map((t) => {
          const Icon = t.icon;
          const active = activeTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setActiveTab(t.id);
                setFeedback(null);
              }}
              style={tabBtnStyle(active)}
            >
              <Icon size={15} />
              {t.label}
            </button>
          );
        })}
      </div>

      {/* ================= 1. KYC DASHBOARD ================= */}
      {activeTab === 'dashboard' && (
        <>
          <div style={cardStyle}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
              <div>
                <div style={{ fontSize: '12px', fontWeight: '700', color: '#A9BDD7', textTransform: 'uppercase' }}>
                  Verification Completion Progress
                </div>
                <div style={{ fontSize: '26px', fontWeight: '800', color: '#FFFFFF', marginTop: '4px' }}>
                  {completionPct}% Complete
                </div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <div style={{ fontSize: '12px', color: '#A9BDD7' }}>Last Verification Date</div>
                <div style={{ fontSize: '13.5px', fontWeight: '700', color: '#FFFFFF', marginTop: '2px' }}>
                  {kycState?.last_verification_date
                    ? new Date(kycState.last_verification_date).toLocaleString('en-IN')
                    : 'Not verified yet'}
                </div>
              </div>
            </div>

            <div style={{ width: '100%', height: '10px', background: '#071426', borderRadius: '999px', overflow: 'hidden', border: '1px solid #17385D' }}>
              <div
                style={{
                  width: `${Math.min(100, Math.max(0, completionPct))}%`,
                  height: '100%',
                  background: completionPct === 100
                    ? 'linear-gradient(90deg, #00C48C, #00E599)'
                    : 'linear-gradient(90deg, #087BFF, #00D5FF)',
                  transition: 'width 0.3s ease'
                }}
              />
            </div>

            <div style={{ ...subCardStyle, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
              <div>
                <div style={{ fontSize: '12px', fontWeight: '700', color: '#00D5FF' }}>
                  NEXT RECOMMENDED ACTION
                </div>
                <div style={{ fontSize: '13.5px', color: '#FFFFFF', fontWeight: '600', marginTop: '3px' }}>
                  {app.next_required_action || 'Complete PAN Verification'}
                </div>
                {eligibility.restrictionMessage && (
                  <div style={{ fontSize: '12px', color: '#A9BDD7', marginTop: '4px' }}>
                    Wallet Note: {eligibility.restrictionMessage}
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => navigate('/app/wallet')}
                style={secondaryBtnStyle(false)}
              >
                <Wallet size={14} /> View Wallet Limits
              </button>
            </div>
          </div>

          {/* 4 Verification Pillars Grid */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))', gap: '16px' }}>
            {[
              {
                key: 'pan',
                title: '1. PAN Verification',
                status: pan.status,
                detail: pan.masked_number ? `PAN: ${pan.masked_number}` : 'Not submitted yet',
                sub: pan.provider_message || 'Income Tax / NSDL PAN Check',
                tab: 'pan'
              },
              {
                key: 'aadhaar',
                title: '2. Aadhaar Verification',
                status: aadhaar.status,
                detail: aadhaar.masked_number ? `Aadhaar: ${aadhaar.masked_number}` : 'Consent + UIDAI OTP required',
                sub: aadhaar.provider_message || 'Encrypted & Masked Storage',
                tab: 'aadhaar'
              },
              {
                key: 'personal',
                title: '3. Personal Details',
                status: personal.status,
                detail: personal.city && personal.postal_code ? `${personal.city} - ${personal.postal_code}` : 'Profile & Address pending',
                sub: personal.father_name ? `S/O / D/O: ${personal.father_name}` : 'Name, DOB, Address, PIN',
                tab: 'personal'
              },
              {
                key: 'bank',
                title: '4. Bank Account',
                status: bank.status,
                detail: bank.masked_account_number ? `${bank.bank_name || 'Bank'} (${bank.masked_account_number})` : 'Account + IFSC check pending',
                sub: bank.ifsc ? `IFSC: ${bank.ifsc}` : 'Penny-drop / Authorized verification',
                tab: 'bank'
              }
            ].map((item) => (
              <div key={item.key} style={cardStyle}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                  <strong style={{ fontSize: '14px', color: '#FFFFFF' }}>{item.title}</strong>
                  <StatusPill status={item.status} />
                </div>
                <div style={{ fontSize: '13px', fontWeight: '700', color: '#00D5FF' }}>{item.detail}</div>
                <div style={{ fontSize: '12px', color: '#A9BDD7', minHeight: '32px' }}>{item.sub}</div>
                <button type="button" onClick={() => setActiveTab(item.tab)} style={secondaryBtnStyle(false)}>
                  Open Step <ArrowRight size={14} />
                </button>
              </div>
            ))}
          </div>

          {/* Summary of Documents & Recent History */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '16px' }}>
            <div style={cardStyle}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong style={{ fontSize: '15px', color: '#FFFFFF' }}>Submitted Documents ({docs.length})</strong>
                <button type="button" onClick={() => setActiveTab('personal')} style={secondaryBtnStyle(false)}>
                  Manage
                </button>
              </div>
              {docs.length === 0 ? (
                <div style={{ fontSize: '13px', color: '#A9BDD7' }}>No supporting documents uploaded yet.</div>
              ) : (
                docs.slice(0, 4).map((d) => (
                  <div key={d.id} style={{ ...subCardStyle, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: '13px', color: '#FFFFFF', fontWeight: '600' }}>{d.document_type}</span>
                    <StatusPill status={d.document_status} />
                  </div>
                ))
              )}
            </div>

            <div style={cardStyle}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong style={{ fontSize: '15px', color: '#FFFFFF' }}>Recent Verification History</strong>
                <button type="button" onClick={() => setActiveTab('history')} style={secondaryBtnStyle(false)}>
                  View All
                </button>
              </div>
              {historyList.length === 0 ? (
                <div style={{ fontSize: '13px', color: '#A9BDD7' }}>No verification events recorded yet.</div>
              ) : (
                historyList.slice(0, 4).map((h) => (
                  <div key={h.id} style={subCardStyle}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', fontWeight: '700', color: '#00D5FF' }}>
                      <span>{h.action || h.action_type}</span>
                      <span style={{ color: '#A9BDD7' }}>{new Date(h.created_at).toLocaleDateString('en-IN')}</span>
                    </div>
                    <div style={{ fontSize: '12px', color: '#E2ECFF', marginTop: '4px' }}>{h.remarks || `Status: ${h.new_status}`}</div>
                  </div>
                ))
              )}
            </div>
          </div>
        </>
      )}

      {/* ================= 2. PAN VERIFICATION ================= */}
      {activeTab === 'pan' && (
        <div style={cardStyle}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
            <div>
              <h3 style={{ margin: 0, fontSize: '17px', fontWeight: '800', color: '#FFFFFF' }}>
                Step 1: PAN Card Verification
              </h3>
              <p style={{ margin: '4px 0 0', fontSize: '13px', color: '#A9BDD7' }}>
                Validated against authorized provider API. Masked &amp; AES-256 encrypted at rest.
              </p>
            </div>
            <StatusPill status={pan.status} />
          </div>

          {pan.masked_number && (
            <div style={subCardStyle}>
              <div style={{ fontSize: '12.5px', color: '#A9BDD7' }}>
                Recorded PAN: <strong style={{ color: '#FFFFFF' }}>{pan.masked_number}</strong> &bull; Name:{' '}
                <strong style={{ color: '#FFFFFF' }}>{pan.verified_name || panFullName}</strong>
              </div>
              {pan.provider_message && (
                <div style={{ fontSize: '12px', color: '#00D5FF', marginTop: '4px' }}>
                  Provider Status: {pan.provider_message}
                </div>
              )}
            </div>
          )}

          <form onSubmit={handleVerifyPan} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '14px' }}>
            <div>
              <label style={labelStyle}>PAN Number</label>
              <input
                type="text"
                maxLength={10}
                placeholder="ABCDE1234F"
                value={panNumber}
                onChange={(e) => setPanNumber(e.target.value.toUpperCase())}
                style={inputStyle}
                required
              />
            </div>
            <div>
              <label style={labelStyle}>Full Name (As per PAN)</label>
              <input
                type="text"
                placeholder="Enter Full Name"
                value={panFullName}
                onChange={(e) => setPanFullName(e.target.value)}
                style={inputStyle}
                required
              />
            </div>
            <div>
              <label style={labelStyle}>Date of Birth</label>
              <input
                type="date"
                value={panDob}
                onChange={(e) => setPanDob(e.target.value)}
                style={inputStyle}
                required
              />
            </div>
            <div style={{ gridColumn: '1 / -1' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px', color: '#A9BDD7', cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={panConsent}
                  onChange={(e) => setPanConsent(e.target.checked)}
                />
                I authorize ApnaPay to verify my PAN details with an authorized NSDL/Income Tax verification provider.
              </label>
            </div>
            <div style={{ gridColumn: '1 / -1', maxWidth: '280px' }}>
              <button type="submit" disabled={busy} style={primaryBtnStyle(busy)}>
                {busy ? 'Verifying PAN...' : 'Verify PAN Now'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ================= 3. AADHAAR VERIFICATION ================= */}
      {activeTab === 'aadhaar' && (
        <div style={cardStyle}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
            <div>
              <h3 style={{ margin: 0, fontSize: '17px', fontWeight: '800', color: '#FFFFFF' }}>
                Step 2: Aadhaar Verification (Authorized UIDAI OTP)
              </h3>
              <p style={{ margin: '4px 0 0', fontSize: '13px', color: '#A9BDD7' }}>
                Explicit consent required. Aadhaar numbers and OTPs are never stored in plain text.
              </p>
            </div>
            <StatusPill status={aadhaar.status} />
          </div>

          <div style={{ ...subCardStyle, display: 'flex', alignItems: 'center', gap: '10px', fontSize: '12.5px', color: '#A9BDD7' }}>
            <Lock size={16} color="#00E599" style={{ flexShrink: 0 }} />
            <span>
              Security Policy: Only masked digits ({aadhaar.masked_number || 'XXXX-XXXX-XXXX'}) are displayed. Full digits are encrypted via AES-256 and OTPs are verified exclusively against the provider.
            </span>
          </div>

          {aadhaar.provider_message && (
            <div style={{ ...subCardStyle, fontSize: '12.5px', color: '#00D5FF' }}>
              Latest Provider Response: {aadhaar.provider_message}
            </div>
          )}

          <form onSubmit={handleGenerateAadhaarOtp} style={{ display: 'flex', flexDirection: 'column', gap: '14px', maxWidth: '520px' }}>
            <div>
              <label style={labelStyle}>12-Digit Aadhaar Number</label>
              <input
                type="password"
                maxLength={12}
                placeholder="Enter 12-digit Aadhaar Number"
                value={aadhaarNumber}
                onChange={(e) => setAadhaarNumber(e.target.value.replace(/\D/g, ''))}
                style={inputStyle}
              />
            </div>

            <label style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', fontSize: '13px', color: '#A9BDD7', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={aadhaarConsent}
                onChange={(e) => setAadhaarConsent(e.target.checked)}
                style={{ marginTop: '3px' }}
              />
              <span>
                I voluntarily give my explicit consent to verify my Aadhaar number via UIDAI/authorized KYC provider OTP authentication.
              </span>
            </label>

            <div style={{ maxWidth: '260px' }}>
              <button type="submit" disabled={busy || !aadhaarConsent} style={primaryBtnStyle(busy || !aadhaarConsent)}>
                {busy ? 'Requesting OTP...' : 'Generate Aadhaar OTP'}
              </button>
            </div>
          </form>

          {(aadhaarOtpSent || aadhaarClientId) && (
            <form
              onSubmit={handleVerifyAadhaarOtp}
              style={{ ...subCardStyle, display: 'flex', flexDirection: 'column', gap: '12px', maxWidth: '520px', marginTop: '6px' }}
            >
              <strong style={{ fontSize: '14px', color: '#FFFFFF' }}>Enter 6-Digit UIDAI Aadhaar OTP</strong>
              <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                <input
                  type="text"
                  maxLength={6}
                  placeholder="6-digit OTP"
                  value={aadhaarOtp}
                  onChange={(e) => setAadhaarOtp(e.target.value.replace(/\D/g, ''))}
                  style={{ ...inputStyle, flex: '1 1 180px' }}
                />
                <button type="submit" disabled={busy} style={{ ...emeraldBtnStyle(busy), width: 'auto', flex: '0 0 auto' }}>
                  Verify OTP
                </button>
                <button
                  type="button"
                  onClick={handleResendAadhaarOtp}
                  disabled={resendCooldown > 0 || busy}
                  style={secondaryBtnStyle(resendCooldown > 0 || busy)}
                >
                  {resendCooldown > 0 ? `Resend in ${resendCooldown}s` : 'Resend OTP'}
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {/* ================= 4. PERSONAL DETAILS & DOCUMENTS ================= */}
      {activeTab === 'personal' && (
        <>
          <div style={cardStyle}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '17px', fontWeight: '800', color: '#FFFFFF' }}>
                  Step 3: Personal &amp; Address Details
                </h3>
                <p style={{ margin: '4px 0 0', fontSize: '13px', color: '#A9BDD7' }}>
                  Saved securely against your authenticated ApnaPay profile and KYC record.
                </p>
              </div>
              <StatusPill status={personal.status} />
            </div>

            <form onSubmit={handleSavePersonalDetails} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '14px' }}>
              <div>
                <label style={labelStyle}>Full Name</label>
                <input
                  type="text"
                  value={personalForm.full_name}
                  onChange={(e) => setPersonalForm({ ...personalForm, full_name: e.target.value })}
                  style={inputStyle}
                  required
                />
              </div>
              <div>
                <label style={labelStyle}>Date of Birth</label>
                <input
                  type="date"
                  value={personalForm.date_of_birth}
                  onChange={(e) => setPersonalForm({ ...personalForm, date_of_birth: e.target.value })}
                  style={inputStyle}
                  required
                />
              </div>
              <div>
                <label style={labelStyle}>Gender</label>
                <select
                  value={personalForm.gender}
                  onChange={(e) => setPersonalForm({ ...personalForm, gender: e.target.value })}
                  style={selectStyle}
                >
                  <option value="Male">Male</option>
                  <option value="Female">Female</option>
                  <option value="Other">Other</option>
                </select>
              </div>
              <div>
                <label style={labelStyle}>Father's Name</label>
                <input
                  type="text"
                  placeholder="Father's Full Name"
                  value={personalForm.father_name}
                  onChange={(e) => setPersonalForm({ ...personalForm, father_name: e.target.value })}
                  style={inputStyle}
                  required
                />
              </div>
              <div style={{ gridColumn: '1 / -1' }}>
                <label style={labelStyle}>Residential Address</label>
                <input
                  type="text"
                  placeholder="House / Street / Locality"
                  value={personalForm.address}
                  onChange={(e) => setPersonalForm({ ...personalForm, address: e.target.value })}
                  style={inputStyle}
                  required
                />
              </div>
              <div>
                <label style={labelStyle}>City</label>
                <input
                  type="text"
                  placeholder="City"
                  value={personalForm.city}
                  onChange={(e) => setPersonalForm({ ...personalForm, city: e.target.value })}
                  style={inputStyle}
                />
              </div>
              <div>
                <label style={labelStyle}>State</label>
                <input
                  type="text"
                  placeholder="State"
                  value={personalForm.state}
                  onChange={(e) => setPersonalForm({ ...personalForm, state: e.target.value })}
                  style={inputStyle}
                />
              </div>
              <div>
                <label style={labelStyle}>PIN Code (6 Digits)</label>
                <input
                  type="text"
                  maxLength={6}
                  placeholder="400001"
                  value={personalForm.postal_code}
                  onChange={(e) => setPersonalForm({ ...personalForm, postal_code: e.target.value.replace(/\D/g, '') })}
                  style={inputStyle}
                  required
                />
              </div>
              <div style={{ gridColumn: '1 / -1', maxWidth: '260px' }}>
                <button type="submit" disabled={busy} style={primaryBtnStyle(busy)}>
                  {busy ? 'Saving...' : 'Save Personal Details'}
                </button>
              </div>
            </form>
          </div>

          {/* Supporting Documents Upload */}
          <div style={cardStyle}>
            <strong style={{ fontSize: '15px', color: '#FFFFFF' }}>Supporting KYC Documents</strong>
            <form onSubmit={handleUploadDocument} style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'flex-end' }}>
              <div style={{ flex: '1 1 200px' }}>
                <label style={labelStyle}>Document Type</label>
                <select value={docType} onChange={(e) => setDocType(e.target.value)} style={selectStyle}>
                  <option value="PAN Card Copy">PAN Card Copy</option>
                  <option value="Aadhaar Front">Aadhaar Front</option>
                  <option value="Aadhaar Back">Aadhaar Back</option>
                  <option value="Bank Passbook / Cancelled Cheque">Bank Passbook / Cancelled Cheque</option>
                </select>
              </div>
              <div style={{ flex: '2 1 240px' }}>
                <label style={labelStyle}>Document Reference / URL (Optional)</label>
                <input
                  type="text"
                  placeholder="Secure document key or reference"
                  value={docRefInput}
                  onChange={(e) => setDocRefInput(e.target.value)}
                  style={inputStyle}
                />
              </div>
              <button type="submit" disabled={busy} style={{ ...secondaryBtnStyle(busy), height: '42px' }}>
                <Upload size={14} /> Attach Document
              </button>
            </form>

            {docs.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {docs.map((d) => (
                  <div key={d.id} style={{ ...subCardStyle, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px' }}>
                    <div>
                      <div style={{ fontSize: '13px', fontWeight: '700', color: '#FFFFFF' }}>{d.document_type}</div>
                      <div style={{ fontSize: '11.5px', color: '#A9BDD7' }}>
                        Uploaded {new Date(d.created_at).toLocaleString('en-IN')}
                      </div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                      <StatusPill status={d.document_status} />
                      {String(d.document_status).toLowerCase() === 'pending' && (
                        <button
                          type="button"
                          onClick={() => handleDeleteDocument(d.id)}
                          disabled={busy}
                          style={secondaryBtnStyle(busy)}
                          title="Remove pending document"
                        >
                          <Trash2 size={13} />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}

      {/* ================= 5. BANK ACCOUNT VERIFICATION ================= */}
      {activeTab === 'bank' && (
        <div style={cardStyle}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
            <div>
              <h3 style={{ margin: 0, fontSize: '17px', fontWeight: '800', color: '#FFFFFF' }}>
                Step 4: Bank Account Verification
              </h3>
              <p style={{ margin: '4px 0 0', fontSize: '13px', color: '#A9BDD7' }}>
                Verify your bank account and IFSC with our authorized verification API. Account numbers are masked &amp; encrypted.
              </p>
            </div>
            <StatusPill status={bank.status} />
          </div>

          {bank.masked_account_number && (
            <div style={subCardStyle}>
              <div style={{ fontSize: '12.5px', color: '#A9BDD7' }}>
                Linked Account: <strong style={{ color: '#FFFFFF' }}>{bank.bank_name}</strong> ({bank.masked_account_number}) &bull; IFSC:{' '}
                <strong style={{ color: '#FFFFFF' }}>{bank.ifsc}</strong>
              </div>
              {bank.provider_message && (
                <div style={{ fontSize: '12px', color: '#00D5FF', marginTop: '4px' }}>
                  Provider Status: {bank.provider_message}
                </div>
              )}
            </div>
          )}

          <form onSubmit={handleVerifyBank} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '14px' }}>
            <div>
              <label style={labelStyle}>Account Holder Name</label>
              <input
                type="text"
                placeholder="Full Name as per Bank"
                value={bankForm.accountHolderName}
                onChange={(e) => setBankForm({ ...bankForm, accountHolderName: e.target.value })}
                style={inputStyle}
                required
              />
            </div>
            <div>
              <label style={labelStyle}>Bank Name</label>
              <input
                type="text"
                placeholder="e.g. HDFC Bank / SBI"
                value={bankForm.bankName}
                onChange={(e) => setBankForm({ ...bankForm, bankName: e.target.value })}
                style={inputStyle}
                required
              />
            </div>
            <div>
              <label style={labelStyle}>Account Number</label>
              <input
                type="password"
                maxLength={18}
                placeholder="9 to 18 digit account number"
                value={bankForm.accountNumber}
                onChange={(e) => setBankForm({ ...bankForm, accountNumber: e.target.value.replace(/\D/g, '') })}
                style={inputStyle}
                required
              />
            </div>
            <div>
              <label style={labelStyle}>IFSC Code</label>
              <input
                type="text"
                maxLength={11}
                placeholder="HDFC0001234"
                value={bankForm.ifscCode}
                onChange={(e) => setBankForm({ ...bankForm, ifscCode: e.target.value.toUpperCase() })}
                style={inputStyle}
                required
              />
            </div>
            <div style={{ gridColumn: '1 / -1', maxWidth: '280px' }}>
              <button type="submit" disabled={busy} style={primaryBtnStyle(busy)}>
                {busy ? 'Verifying Bank Account...' : 'Verify Bank Account'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ================= 6. KYC APPLICATION STATUS ================= */}
      {activeTab === 'application' && (
        <div style={cardStyle}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
            <div>
              <h3 style={{ margin: 0, fontSize: '17px', fontWeight: '800', color: '#FFFFFF' }}>
                Step 5: KYC Application Status &amp; Final Submission
              </h3>
              <p style={{ margin: '4px 0 0', fontSize: '13px', color: '#A9BDD7' }}>
                Review your verification checklist and submit your unified KYC application.
              </p>
            </div>
            <StatusPill status={app.status || overallStatus} />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '12px' }}>
            <div style={subCardStyle}>
              <div style={{ fontSize: '11px', color: '#A9BDD7', textTransform: 'uppercase' }}>Application ID</div>
              <div style={{ fontSize: '14px', fontWeight: '800', color: '#00D5FF', marginTop: '4px' }}>
                {app.application_ref_id || 'Draft (Not Submitted)'}
              </div>
            </div>
            <div style={subCardStyle}>
              <div style={{ fontSize: '11px', color: '#A9BDD7', textTransform: 'uppercase' }}>Submission Date</div>
              <div style={{ fontSize: '14px', fontWeight: '700', color: '#FFFFFF', marginTop: '4px' }}>
                {app.submission_date ? new Date(app.submission_date).toLocaleString('en-IN') : 'Not submitted'}
              </div>
            </div>
            <div style={subCardStyle}>
              <div style={{ fontSize: '11px', color: '#A9BDD7', textTransform: 'uppercase' }}>Next Required Action</div>
              <div style={{ fontSize: '13px', fontWeight: '700', color: '#FFFFFF', marginTop: '4px' }}>
                {app.next_required_action || 'Submit Application'}
              </div>
            </div>
          </div>

          {app.rejection_reason && (
            <div style={errorBannerStyle}>
              <XCircle size={17} style={{ flexShrink: 0 }} />
              <div>
                <strong>Rejection Reason:</strong> {app.rejection_reason}
              </div>
            </div>
          )}

          {app.remarks && (
            <div style={subCardStyle}>
              <div style={{ fontSize: '11px', color: '#A9BDD7', textTransform: 'uppercase' }}>Compliance / Provider Remarks</div>
              <div style={{ fontSize: '13px', color: '#FFFFFF', marginTop: '4px' }}>{app.remarks}</div>
            </div>
          )}

          <form onSubmit={handleSubmitApplication} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <label style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', fontSize: '13px', color: '#A9BDD7', cursor: 'pointer' }}>
              <input
                type="checkbox"
                checked={finalConsent}
                onChange={(e) => setFinalConsent(e.target.checked)}
                style={{ marginTop: '3px' }}
              />
              <span>
                I confirm that all PAN, Aadhaar, Personal, and Bank Account details submitted are accurate and belong to me. I consent to RBI KYC compliance verification.
              </span>
            </label>

            <div style={{ maxWidth: '320px' }}>
              <button
                type="submit"
                disabled={busy || overallStatus === 'verified' || overallStatus === 'pending'}
                style={emeraldBtnStyle(busy || overallStatus === 'verified' || overallStatus === 'pending')}
              >
                {overallStatus === 'verified'
                  ? 'KYC Verified'
                  : overallStatus === 'pending'
                  ? 'Application Submitted (Pending)'
                  : busy
                  ? 'Submitting Application...'
                  : 'Submit Unified KYC Application'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ================= 7. VERIFICATION HISTORY ================= */}
      {activeTab === 'history' && (
        <div style={cardStyle}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div>
              <h3 style={{ margin: 0, fontSize: '17px', fontWeight: '800', color: '#FFFFFF' }}>
                Verification Audit History
              </h3>
              <p style={{ margin: '4px 0 0', fontSize: '13px', color: '#A9BDD7' }}>
                Complete MySQL audit trail of your PAN, Aadhaar, Personal Details, Bank &amp; Compliance decisions.
              </p>
            </div>
          </div>

          {historyList.length === 0 ? (
            <div style={subCardStyle}>No verification events logged yet. Complete Step 1 (PAN Verification) to begin.</div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {historyList.map((h) => (
                <div key={h.id} style={{ ...subCardStyle, display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px' }}>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <strong style={{ fontSize: '13px', color: '#00D5FF' }}>{h.action || h.action_type}</strong>
                      <StatusPill status={h.new_status} />
                    </div>
                    <div style={{ fontSize: '12.5px', color: '#FFFFFF', marginTop: '5px' }}>
                      {h.remarks || `Transitioned from ${h.previous_status || 'initial'} to ${h.new_status}`}
                    </div>
                  </div>
                  <div style={{ fontSize: '12px', color: '#A9BDD7' }}>
                    {new Date(h.created_at).toLocaleString('en-IN')}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
