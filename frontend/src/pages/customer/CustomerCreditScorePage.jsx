import React, { useState, useEffect, useCallback } from 'react';
import creditScoreService from '../../services/creditScoreService';
import {
  ShieldCheckIcon,
  ShieldIcon,
  TrendingUpIcon,
  RefreshCwIcon,
  CheckCircleIcon,
  AlertCircleIcon,
  HistoryIcon,
  DownloadIcon,
  CreditCardIcon,
  UserIcon,
  SmartphoneIcon,
  FileTextIcon,
  ChevronRightIcon,
  ArrowLeftIcon,
  CheckIcon
} from '../../components/Icons';

const formatINR = (val) => {
  const num = Number(val || 0);
  if (!Number.isFinite(num)) return '₹0';
  return `₹${num.toLocaleString('en-IN')}`;
};

const getScoreColor = (score) => {
  const s = Number(score || 0);
  if (s >= 750) return '#00E599';
  if (s >= 700) return '#00D5FF';
  if (s >= 650) return '#F59E0B';
  return '#FB7185';
};

const ScoreGauge = ({ score = 0, category = 'N/A', bureau = 'Experian' }) => {
  const clamped = Math.max(300, Math.min(900, Number(score || 300)));
  const pct = (clamped - 300) / 600;
  const radius = 78;
  const circumference = Math.PI * radius;
  const dashOffset = circumference * (1 - pct);
  const color = getScoreColor(clamped);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
      <svg width="210" height="126" viewBox="0 0 210 126" aria-label="Credit Score Gauge">
        <defs>
          <linearGradient id="scoreArcGrad" x1="0%" y1="0%" x2="100%" y2="0%">
            <stop offset="0%" stopColor="#FB7185" />
            <stop offset="45%" stopColor="#F59E0B" />
            <stop offset="75%" stopColor="#00D5FF" />
            <stop offset="100%" stopColor="#00E599" />
          </linearGradient>
        </defs>
        <path
          d="M 27 108 A 78 78 0 0 1 183 108"
          fill="none"
          stroke="rgba(148, 163, 184, 0.2)"
          strokeWidth="14"
          strokeLinecap="round"
        />
        <path
          d="M 27 108 A 78 78 0 0 1 183 108"
          fill="none"
          stroke="url(#scoreArcGrad)"
          strokeWidth="14"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          style={{ transition: 'stroke-dashoffset 0.8s ease' }}
        />
        <text x="105" y="84" textAnchor="middle" fill="#FFFFFF" fontSize="36" fontWeight="900">
          {score || '--'}
        </text>
        <text x="105" y="106" textAnchor="middle" fill={color} fontSize="13" fontWeight="800">
          {category} • {bureau}
        </text>
        <text x="27" y="124" textAnchor="middle" fill="#64748B" fontSize="10" fontWeight="700">300</text>
        <text x="183" y="124" textAnchor="middle" fill="#64748B" fontSize="10" fontWeight="700">900</text>
      </svg>
    </div>
  );
};

export default function CustomerCreditScorePage() {
  const [activeTab, setActiveTab] = useState('check'); // 'check' | 'report' | 'history'
  const [loadingPrefill, setLoadingPrefill] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  // Form fields
  const [name, setName] = useState('');
  const [mobile, setMobile] = useState('');
  const [pan, setPan] = useState('');
  const [dob, setDob] = useState('');
  const [bureau, setBureau] = useState('EXPERIAN');
  const [consentAccepted, setConsentAccepted] = useState(false);

  // Provider/request state
  const [configured, setConfigured] = useState(true);
  const [errorBox, setErrorBox] = useState(null);
  const [activeReport, setActiveReport] = useState(null);
  const [history, setHistory] = useState([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [expandedAccountIdx, setExpandedAccountIdx] = useState(null);

  const loadData = useCallback(async () => {
    setLoadingPrefill(true);
    try {
      const [prefillRes, histRes] = await Promise.all([
        creditScoreService.getPrefill(),
        creditScoreService.getHistory().catch(() => ({ history: [] }))
      ]);
      if (prefillRes?.success && prefillRes?.data) {
        const d = prefillRes.data;
        setConfigured(Boolean(d.configured));
        if (d.prefill) {
          setName((prev) => prev || d.prefill.name || '');
          setMobile((prev) => prev || d.prefill.mobile || '');
          setDob((prev) => prev || d.prefill.dob || '');
        }
      }
      if (Array.isArray(histRes?.history)) {
        setHistory(histRes.history);
      }
    } catch (err) {
      console.warn('Credit prefill warning:', err?.message);
    } finally {
      setLoadingPrefill(false);
    }
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const refreshHistory = async () => {
    setHistoryLoading(true);
    try {
      const res = await creditScoreService.getHistory();
      if (res?.success) {
        setHistory(res.history || []);
      }
    } catch (_) {
      // ignore
    } finally {
      setHistoryLoading(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (submitting) return;
    setErrorBox(null);

    const cleanName = name.trim();
    const cleanMobile = mobile.replace(/\D/g, '').slice(-10);
    const cleanPan = pan.trim().toUpperCase();

    if (cleanName.length < 2) {
      setErrorBox({ message: 'Please enter your full name exactly as shown on your PAN card.' });
      return;
    }
    if (!/^[6-9]\d{9}$/.test(cleanMobile)) {
      setErrorBox({ message: 'Please enter a valid 10-digit Indian mobile number.' });
      return;
    }
    if (!/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/.test(cleanPan)) {
      setErrorBox({ message: 'Please enter a valid 10-character PAN card number (e.g., ABCDE1234F).' });
      return;
    }
    if (!consentAccepted) {
      setErrorBox({ message: 'Please authorize ApnaPay to fetch your credit score report from the bureau.' });
      return;
    }

    setSubmitting(true);
    try {
      const res = await creditScoreService.checkScore({
        name: cleanName,
        mobile: cleanMobile,
        pan: cleanPan,
        dob: dob || null,
        bureau,
        consentAccepted: true
      });

      if (res?.success && res?.data?.report) {
        setActiveReport(res.data.report);
        setExpandedAccountIdx(null);
        setActiveTab('report');
        await refreshHistory();
      } else {
        setErrorBox({
          code: res?.code,
          detectedIp: res?.detectedIp,
          requestReference: res?.requestReference,
          message: res?.message || 'Unable to fetch credit report.'
        });
      }
    } catch (err) {
      const errData = err?.response?.data || {};
      setErrorBox({
        code: errData.code,
        detectedIp: errData.detectedIp,
        requestReference: errData.requestReference,
        message: errData.message || err?.message || 'Credit bureau gateway request failed.'
      });
      await refreshHistory();
    } finally {
      setSubmitting(false);
    }
  };

  const handleOpenSavedReport = async (row) => {
    setErrorBox(null);
    try {
      const res = await creditScoreService.getReportById(row.id);
      if (res?.success && res?.data?.report) {
        setActiveReport(res.data.report);
        setExpandedAccountIdx(null);
        setActiveTab('report');
      }
    } catch (err) {
      setErrorBox({
        message: err?.response?.data?.message || 'Unable to open saved report details.'
      });
    }
  };

  const handleDownloadSummary = () => {
    if (!activeReport) return;
    const summary = activeReport.summary || {};
    const lines = [
      '====================================================',
      '        APNAPAY OFFICIAL CREDIT HEALTH REPORT       ',
      '====================================================',
      `Reference ID     : ${activeReport.requestReference || activeReport.clientId || 'N/A'}`,
      `Client ID        : ${activeReport.clientId || 'N/A'}`,
      `Credit Bureau    : ${activeReport.bureau || 'Experian'}`,
      `Applicant Name   : ${activeReport.name || 'N/A'}`,
      `Mobile Number    : ${activeReport.mobile || 'N/A'}`,
      `PAN (Masked)     : ${activeReport.pan || 'N/A'}`,
      `Report Date      : ${activeReport.reportDate || 'N/A'}`,
      `Report Number    : ${activeReport.reportNumber || 'N/A'}`,
      '----------------------------------------------------',
      `CREDIT SCORE     : ${activeReport.creditScore} / 900 (${activeReport.scoreCategory})`,
      `On-Time Payments : ${summary.onTimePaymentPct ?? 100}%`,
      `Utilization Rate : ${summary.creditUtilizationPct !== null && summary.creditUtilizationPct !== undefined ? `${summary.creditUtilizationPct}%` : 'N/A'}`,
      `Total Accounts   : ${summary.totalAccounts ?? 0} (Active: ${summary.activeAccounts ?? 0}, Closed: ${summary.closedAccounts ?? 0}, Default: ${summary.defaultAccounts ?? 0})`,
      `Total Outstanding: ${formatINR(summary.outstandingAll)}`,
      `  Secured        : ${formatINR(summary.outstandingSecured)}`,
      `  Unsecured      : ${formatINR(summary.outstandingUnsecured)}`,
      '----------------------------------------------------',
      'CREDIT ACCOUNTS SUMMARY:',
      ...((activeReport.accounts || []).map((a, i) =>
        `${i + 1}. ${a.accountTypeLabel} (${a.accountNumber}) | ${a.statusLabel} | Sanctioned: ${formatINR(a.sanctionedAmount)} | Balance: ${formatINR(a.currentBalance)} | Past Due: ${formatINR(a.amountPastDue)}`
      )),
      '===================================================='
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `ApnaPay_Credit_Report_${activeReport.requestReference || Date.now()}.txt`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const cardStyle = {
    background: '#0B1B32',
    border: '1px solid #17385D',
    borderRadius: '16px',
    padding: '22px'
  };

  const inputStyle = {
    width: '100%',
    height: '44px',
    background: '#071426',
    border: '1px solid #17385D',
    borderRadius: '10px',
    padding: '0 14px',
    color: '#FFFFFF',
    fontSize: '13.5px',
    outline: 'none',
    boxSizing: 'border-box'
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* Top Hero Banner */}
      <div
        style={{
          ...cardStyle,
          background: 'linear-gradient(135deg, #071E3D 0%, #0B1B32 60%, #071426 100%)',
          border: '1px solid rgba(0, 213, 255, 0.25)',
          display: 'flex',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: '16px'
        }}
      >
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '6px' }}>
            <span
              style={{
                fontSize: '11px',
                fontWeight: '800',
                textTransform: 'uppercase',
                letterSpacing: '0.8px',
                color: '#00D5FF',
                background: 'rgba(0, 213, 255, 0.12)',
                padding: '3px 10px',
                borderRadius: '999px'
              }}
            >
              Experian / CIBIL Bureau Integration
            </span>
            <span
              style={{
                fontSize: '11px',
                fontWeight: '700',
                color: configured ? '#00E599' : '#F59E0B',
                background: configured ? 'rgba(0, 229, 153, 0.12)' : 'rgba(245, 158, 11, 0.12)',
                padding: '3px 10px',
                borderRadius: '999px'
              }}
            >
              {configured ? '● Gateway Configured' : '● Gateway Pending'}
            </span>
          </div>
          <h2 style={{ margin: 0, fontSize: '22px', fontWeight: '900', color: '#FFFFFF' }}>
            Instant Credit Score &amp; Bureau Report
          </h2>
          <p style={{ margin: '4px 0 0', fontSize: '13px', color: '#A9BDD7' }}>
            Check your credit health score, loan accounts, credit utilization, and repayment history securely with explicit consent.
          </p>
        </div>

        {/* Navigation Pills */}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
          {[
            { id: 'check', label: 'Check Score' },
            ...(activeReport ? [{ id: 'report', label: 'Current Report' }] : []),
            { id: 'history', label: `History (${history.length})` }
          ].map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                style={{
                  padding: '9px 16px',
                  borderRadius: '10px',
                  border: active ? '1px solid #00D5FF' : '1px solid #17385D',
                  background: active ? 'linear-gradient(135deg, #087BFF, #00A8FF)' : '#071426',
                  color: '#FFFFFF',
                  fontSize: '13px',
                  fontWeight: '700',
                  cursor: 'pointer'
                }}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Error / Provider Block Notice */}
      {errorBox && (
        <div
          style={{
            background: 'rgba(251, 113, 133, 0.12)',
            border: '1px solid rgba(251, 113, 133, 0.35)',
            borderRadius: '14px',
            padding: '16px 18px',
            display: 'flex',
            alignItems: 'flex-start',
            justifyContent: 'space-between',
            gap: '14px',
            flexWrap: 'wrap'
          }}
        >
          <div style={{ display: 'flex', gap: '12px', alignItems: 'flex-start' }}>
            <AlertCircleIcon size={20} style={{ color: '#FB7185', flexShrink: 0, marginTop: '2px' }} />
            <div>
              <div style={{ fontSize: '14px', fontWeight: '800', color: '#FFFFFF' }}>
                {errorBox.code === 'ZUELPAY_IP_NOT_WHITELISTED'
                  ? 'ZuelPay IP Whitelisting Required'
                  : 'Credit Report Request Failed'}
              </div>
              <div style={{ fontSize: '13px', color: '#FCA5A5', marginTop: '4px' }}>
                {errorBox.message}
              </div>
              {errorBox.detectedIp && (
                <div style={{ fontSize: '12px', color: '#E2E8F0', marginTop: '6px' }}>
                  Detected Server IP: <code style={{ color: '#00D5FF', fontWeight: '700' }}>{errorBox.detectedIp}</code> — Add this IP in ZuelPay Developer Settings to enable live bureau pulls.
                </div>
              )}
              {errorBox.requestReference && (
                <div style={{ fontSize: '11.5px', color: '#94A3B8', marginTop: '4px' }}>
                  Ref: {errorBox.requestReference}
                </div>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setErrorBox(null)}
            style={{
              background: '#071426',
              border: '1px solid #17385D',
              color: '#A9BDD7',
              padding: '6px 12px',
              borderRadius: '8px',
              fontSize: '12px',
              fontWeight: '700',
              cursor: 'pointer'
            }}
          >
            Dismiss
          </button>
        </div>
      )}

      {/* TAB 1: CHECK SCORE FORM */}
      {activeTab === 'check' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(310px, 1fr))', gap: '20px' }}>
          <form onSubmit={handleSubmit} style={cardStyle}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '18px' }}>
              <div
                style={{
                  width: '38px',
                  height: '38px',
                  borderRadius: '10px',
                  background: 'rgba(8, 123, 255, 0.16)',
                  border: '1px solid rgba(0, 213, 255, 0.3)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: '#00D5FF'
                }}
              >
                <ShieldCheckIcon size={20} />
              </div>
              <div>
                <h3 style={{ margin: 0, fontSize: '17px', fontWeight: '800', color: '#FFFFFF' }}>
                  Applicant Details
                </h3>
                <p style={{ margin: '2px 0 0', fontSize: '12px', color: '#A9BDD7' }}>
                  Enter PAN details exactly as registered with credit bureaus
                </p>
              </div>
            </div>

            {loadingPrefill ? (
              <div style={{ padding: '24px 0', color: '#A9BDD7', fontSize: '13px' }}>
                Loading your profile defaults...
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: '700', color: '#A9BDD7', marginBottom: '6px' }}>
                    FULL NAME (AS PER PAN) *
                  </label>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Rahul Sharma"
                    required
                    style={inputStyle}
                  />
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '12px' }}>
                  <div>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: '700', color: '#A9BDD7', marginBottom: '6px' }}>
                      MOBILE NUMBER *
                    </label>
                    <input
                      type="tel"
                      value={mobile}
                      maxLength={10}
                      onChange={(e) => setMobile(e.target.value.replace(/\D/g, '').slice(0, 10))}
                      placeholder="10-digit mobile"
                      required
                      style={inputStyle}
                    />
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: '700', color: '#A9BDD7', marginBottom: '6px' }}>
                      DATE OF BIRTH
                    </label>
                    <input
                      type="date"
                      value={dob}
                      onChange={(e) => setDob(e.target.value)}
                      style={inputStyle}
                    />
                  </div>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '12px' }}>
                  <div>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: '700', color: '#A9BDD7', marginBottom: '6px' }}>
                      PAN CARD NUMBER *
                    </label>
                    <input
                      type="text"
                      value={pan}
                      maxLength={10}
                      onChange={(e) => setPan(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10))}
                      placeholder="ABCDE1234F"
                      required
                      style={{ ...inputStyle, textTransform: 'uppercase', letterSpacing: '1px', fontFamily: 'monospace', fontWeight: '700' }}
                    />
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: '700', color: '#A9BDD7', marginBottom: '6px' }}>
                      CREDIT BUREAU *
                    </label>
                    <select
                      value={bureau}
                      onChange={(e) => setBureau(e.target.value)}
                      style={inputStyle}
                    >
                      <option value="EXPERIAN">Experian (CIBIL / Credit Report)</option>
                      <option value="EQUIFAX">Equifax India Report</option>
                    </select>
                  </div>
                </div>

                {/* Consent Checkbox */}
                <label
                  style={{
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: '10px',
                    background: '#071426',
                    border: consentAccepted ? '1px solid #00E599' : '1px solid #17385D',
                    borderRadius: '10px',
                    padding: '12px',
                    cursor: 'pointer',
                    marginTop: '4px'
                  }}
                >
                  <input
                    type="checkbox"
                    checked={consentAccepted}
                    onChange={(e) => setConsentAccepted(e.target.checked)}
                    style={{ marginTop: '3px', accentColor: '#00D5FF' }}
                  />
                  <span style={{ fontSize: '12px', color: '#CBD5E1', lineHeight: '1.45' }}>
                    I authorize ApnaPay to fetch my credit report and credit score from the selected RBI-licensed Credit Information Company (Experian / Equifax) using my PAN &amp; mobile number. Soft inquiry will not impact my credit score.
                  </span>
                </label>

                <button
                  type="submit"
                  disabled={submitting}
                  className="auth-button"
                  style={{
                    width: '100%',
                    height: '46px',
                    marginTop: '6px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '8px',
                    fontSize: '14px',
                    fontWeight: '800',
                    opacity: submitting ? 0.7 : 1
                  }}
                >
                  {submitting ? (
                    <>
                      <RefreshCwIcon size={16} className="spin" />
                      <span>Fetching Bureau Credit Report...</span>
                    </>
                  ) : (
                    <>
                      <TrendingUpIcon size={16} />
                      <span>Fetch My Credit Score Report</span>
                    </>
                  )}
                </button>
              </div>
            )}
          </form>

          {/* Info & Benefits Side Card */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            <div style={cardStyle}>
              <h3 style={{ margin: '0 0 12px', fontSize: '16px', fontWeight: '800', color: '#FFFFFF' }}>
                What Your Report Includes
              </h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                {[
                  {
                    title: 'Score & Risk Band (300 - 900)',
                    desc: 'Live Experian / Equifax bureau score with Excellent, Good, Fair, or Poor rating.'
                  },
                  {
                    title: 'Loan & Credit Card Accounts',
                    desc: 'Active, closed & past-due summary including sanctioned amount, credit limit & current balance.'
                  },
                  {
                    title: 'Payment History & DPD Insights',
                    desc: 'Monthly Days Past Due (DPD) track record and credit card utilization percentage.'
                  },
                  {
                    title: 'Encrypted & Audited Storage',
                    desc: 'PAN numbers are masked in logs and ZuelPay credentials remain strictly on the backend server.'
                  }
                ].map((item) => (
                  <div
                    key={item.title}
                    style={{
                      display: 'flex',
                      gap: '10px',
                      alignItems: 'flex-start',
                      background: '#071426',
                      border: '1px solid #17385D',
                      borderRadius: '10px',
                      padding: '12px'
                    }}
                  >
                    <CheckCircleIcon size={17} style={{ color: '#00E599', flexShrink: 0, marginTop: '2px' }} />
                    <div>
                      <div style={{ fontSize: '13px', fontWeight: '700', color: '#FFFFFF' }}>{item.title}</div>
                      <div style={{ fontSize: '12px', color: '#94A3B8', marginTop: '2px' }}>{item.desc}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {history.length > 0 && (
              <div style={cardStyle}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
                  <h3 style={{ margin: 0, fontSize: '15px', fontWeight: '800', color: '#FFFFFF' }}>
                    Recent Checks
                  </h3>
                  <button
                    type="button"
                    onClick={() => setActiveTab('history')}
                    style={{ background: 'transparent', border: 'none', color: '#00D5FF', fontSize: '12px', fontWeight: '700', cursor: 'pointer' }}
                  >
                    View All →
                  </button>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {history.slice(0, 3).map((item) => (
                    <div
                      key={item.id}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        padding: '10px 12px',
                        borderRadius: '10px',
                        background: '#071426',
                        border: '1px solid #17385D'
                      }}
                    >
                      <div>
                        <div style={{ fontSize: '13px', fontWeight: '700', color: '#FFFFFF' }}>
                          {item.credit_bureau} • {item.pan_masked}
                        </div>
                        <div style={{ fontSize: '11px', color: '#94A3B8' }}>
                          {item.report_date ? String(item.report_date).slice(0, 10) : String(item.created_at).slice(0, 10)} • {item.request_status}
                        </div>
                      </div>
                      {item.request_status === 'Successful' && item.credit_score ? (
                        <button
                          type="button"
                          onClick={() => handleOpenSavedReport(item)}
                          style={{
                            background: 'rgba(0, 213, 255, 0.14)',
                            border: '1px solid rgba(0, 213, 255, 0.35)',
                            color: getScoreColor(item.credit_score),
                            padding: '5px 12px',
                            borderRadius: '8px',
                            fontSize: '13px',
                            fontWeight: '900',
                            cursor: 'pointer'
                          }}
                        >
                          {item.credit_score}
                        </button>
                      ) : (
                        <span style={{ fontSize: '11px', fontWeight: '700', color: '#FB7185' }}>Failed</span>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: FULL REPORT VIEW */}
      {activeTab === 'report' && activeReport && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
          {/* Score Hero & Key Metrics */}
          <div
            style={{
              ...cardStyle,
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
              gap: '22px',
              alignItems: 'center'
            }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '10px' }}>
              <ScoreGauge
                score={activeReport.creditScore}
                category={activeReport.scoreCategory}
                bureau={activeReport.bureau}
              />
              <div style={{ fontSize: '12px', color: '#94A3B8', textAlign: 'center' }}>
                Report Date: <strong style={{ color: '#FFFFFF' }}>{activeReport.reportDate || 'Today'}</strong>
                {activeReport.reportNumber && <> • #{activeReport.reportNumber}</>}
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px', alignItems: 'flex-start' }}>
                <div>
                  <span style={{ fontSize: '11px', fontWeight: '800', color: '#00D5FF' }}>
                    {activeReport.requestReference || activeReport.clientId}
                  </span>
                  <h3 style={{ margin: '2px 0', fontSize: '20px', fontWeight: '900', color: '#FFFFFF' }}>
                    {activeReport.name}
                  </h3>
                  <div style={{ fontSize: '12.5px', color: '#A9BDD7' }}>
                    PAN: <code style={{ color: '#FFFFFF' }}>{activeReport.pan}</code> • Mobile: {activeReport.mobile}
                  </div>
                </div>

                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    onClick={handleDownloadSummary}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                      background: 'rgba(0, 229, 153, 0.14)',
                      border: '1px solid rgba(0, 229, 153, 0.35)',
                      color: '#00E599',
                      padding: '8px 14px',
                      borderRadius: '10px',
                      fontSize: '12.5px',
                      fontWeight: '700',
                      cursor: 'pointer'
                    }}
                  >
                    <DownloadIcon size={14} /> Download Report
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('check')}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                      background: '#071426',
                      border: '1px solid #17385D',
                      color: '#FFFFFF',
                      padding: '8px 14px',
                      borderRadius: '10px',
                      fontSize: '12.5px',
                      fontWeight: '700',
                      cursor: 'pointer'
                    }}
                  >
                    New Check
                  </button>
                </div>
              </div>

              {/* 4 KPI tiles */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(145px, 1fr))', gap: '10px' }}>
                <div style={{ background: '#071426', border: '1px solid #17385D', borderRadius: '10px', padding: '12px' }}>
                  <div style={{ fontSize: '11px', color: '#94A3B8' }}>On-Time Payments</div>
                  <div style={{ fontSize: '18px', fontWeight: '900', color: '#00E599', marginTop: '2px' }}>
                    {activeReport.summary?.onTimePaymentPct ?? 100}%
                  </div>
                </div>
                <div style={{ background: '#071426', border: '1px solid #17385D', borderRadius: '10px', padding: '12px' }}>
                  <div style={{ fontSize: '11px', color: '#94A3B8' }}>Active / Total Accounts</div>
                  <div style={{ fontSize: '18px', fontWeight: '900', color: '#00D5FF', marginTop: '2px' }}>
                    {activeReport.summary?.activeAccounts ?? 0} / {activeReport.summary?.totalAccounts ?? 0}
                  </div>
                </div>
                <div style={{ background: '#071426', border: '1px solid #17385D', borderRadius: '10px', padding: '12px' }}>
                  <div style={{ fontSize: '11px', color: '#94A3B8' }}>Total Outstanding</div>
                  <div style={{ fontSize: '18px', fontWeight: '900', color: '#FFFFFF', marginTop: '2px' }}>
                    {formatINR(activeReport.summary?.outstandingAll)}
                  </div>
                </div>
                <div style={{ background: '#071426', border: '1px solid #17385D', borderRadius: '10px', padding: '12px' }}>
                  <div style={{ fontSize: '11px', color: '#94A3B8' }}>Credit Utilization</div>
                  <div style={{ fontSize: '18px', fontWeight: '900', color: '#F59E0B', marginTop: '2px' }}>
                    {activeReport.summary?.creditUtilizationPct !== null && activeReport.summary?.creditUtilizationPct !== undefined
                      ? `${activeReport.summary.creditUtilizationPct}%`
                      : 'N/A'}
                  </div>
                </div>
              </div>

              {/* Balance split bar */}
              <div
                style={{
                  background: '#071426',
                  border: '1px solid #17385D',
                  borderRadius: '10px',
                  padding: '10px 14px',
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: '16px',
                  fontSize: '12px',
                  color: '#A9BDD7'
                }}
              >
                <span>Secured Balance: <strong style={{ color: '#FFFFFF' }}>{formatINR(activeReport.summary?.outstandingSecured)}</strong></span>
                <span>Unsecured Balance: <strong style={{ color: '#FFFFFF' }}>{formatINR(activeReport.summary?.outstandingUnsecured)}</strong></span>
                <span>Closed Accounts: <strong style={{ color: '#FFFFFF' }}>{activeReport.summary?.closedAccounts ?? 0}</strong></span>
                <span>Defaults: <strong style={{ color: (activeReport.summary?.defaultAccounts || 0) > 0 ? '#FB7185' : '#00E599' }}>{activeReport.summary?.defaultAccounts ?? 0}</strong></span>
              </div>
            </div>
          </div>

          {/* Credit Accounts Breakdown */}
          <div style={cardStyle}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', flexWrap: 'wrap', gap: '10px' }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '17px', fontWeight: '800', color: '#FFFFFF' }}>
                  Credit Accounts &amp; Trade Lines ({activeReport.accounts?.length || 0})
                </h3>
                <p style={{ margin: '2px 0 0', fontSize: '12px', color: '#94A3B8' }}>
                  Click any account to inspect recent monthly DPD repayment history
                </p>
              </div>
            </div>

            {!activeReport.accounts || activeReport.accounts.length === 0 ? (
              <div style={{ padding: '24px', textAlign: 'center', color: '#94A3B8', background: '#071426', borderRadius: '12px' }}>
                No detailed trade lines were returned in this bureau snapshot.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                {activeReport.accounts.map((acc) => {
                  const expanded = expandedAccountIdx === acc.index;
                  return (
                    <div
                      key={`${acc.index}-${acc.accountNumber}`}
                      style={{
                        background: '#071426',
                        border: acc.amountPastDue > 0 ? '1px solid rgba(251, 113, 133, 0.4)' : '1px solid #17385D',
                        borderRadius: '12px',
                        overflow: 'hidden'
                      }}
                    >
                      <button
                        type="button"
                        onClick={() => setExpandedAccountIdx(expanded ? null : acc.index)}
                        style={{
                          width: '100%',
                          background: 'transparent',
                          border: 'none',
                          padding: '14px 16px',
                          display: 'grid',
                          gridTemplateColumns: 'repeat(auto-fit, minmax(135px, 1fr))',
                          gap: '10px',
                          alignItems: 'center',
                          textAlign: 'left',
                          cursor: 'pointer'
                        }}
                      >
                        <div>
                          <div style={{ fontSize: '13.5px', fontWeight: '800', color: '#FFFFFF' }}>{acc.accountTypeLabel}</div>
                          <div style={{ fontSize: '11.5px', color: '#94A3B8', fontFamily: 'monospace' }}>
                            {acc.accountNumber} • {acc.portfolioType}
                          </div>
                        </div>
                        <div>
                          <div style={{ fontSize: '11px', color: '#94A3B8' }}>Sanctioned / Limit</div>
                          <div style={{ fontSize: '13px', fontWeight: '700', color: '#FFFFFF' }}>
                            {formatINR(acc.creditLimit || acc.sanctionedAmount)}
                          </div>
                        </div>
                        <div>
                          <div style={{ fontSize: '11px', color: '#94A3B8' }}>Current Balance</div>
                          <div style={{ fontSize: '13px', fontWeight: '700', color: '#00D5FF' }}>
                            {formatINR(acc.currentBalance)}
                          </div>
                        </div>
                        <div>
                          <div style={{ fontSize: '11px', color: '#94A3B8' }}>Opened</div>
                          <div style={{ fontSize: '12.5px', color: '#CBD5E1' }}>{acc.openDate || '—'}</div>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                          <span
                            style={{
                              fontSize: '11px',
                              fontWeight: '800',
                              padding: '3px 10px',
                              borderRadius: '999px',
                              background: acc.isClosed ? 'rgba(148, 163, 184, 0.15)' : 'rgba(0, 229, 153, 0.15)',
                              color: acc.isClosed ? '#94A3B8' : '#00E599'
                            }}
                          >
                            {acc.statusLabel}
                          </span>
                          <span style={{ fontSize: '11px', color: '#00D5FF', fontWeight: '700' }}>
                            {expanded ? 'Hide ▲' : 'History ▼'}
                          </span>
                        </div>
                      </button>

                      {expanded && (
                        <div style={{ padding: '0 16px 14px', borderTop: '1px solid rgba(23, 56, 93, 0.6)' }}>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '14px', padding: '10px 0', fontSize: '12px', color: '#A9BDD7' }}>
                            <span>Past Due: <strong style={{ color: acc.amountPastDue > 0 ? '#FB7185' : '#00E599' }}>{formatINR(acc.amountPastDue)}</strong></span>
                            {acc.lastPaymentDate && <span>Last Payment: <strong style={{ color: '#FFFFFF' }}>{acc.lastPaymentDate}</strong></span>}
                            {acc.closedDate && <span>Closed: <strong style={{ color: '#FFFFFF' }}>{acc.closedDate}</strong></span>}
                            {acc.repaymentTenure && <span>Tenure: <strong style={{ color: '#FFFFFF' }}>{acc.repaymentTenure} mo</strong></span>}
                            {acc.rateOfInterest !== null && <span>ROI: <strong style={{ color: '#FFFFFF' }}>{acc.rateOfInterest}%</strong></span>}
                          </div>

                          {acc.recentHistory && acc.recentHistory.length > 0 && (
                            <div>
                              <div style={{ fontSize: '11px', fontWeight: '700', color: '#94A3B8', marginBottom: '6px' }}>
                                RECENT MONTHLY PAYMENT TRACK (DPD = Days Past Due)
                              </div>
                              <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                                {acc.recentHistory.map((h, i) => {
                                  const dpd = h.dpd;
                                  const clean = dpd === 0 || dpd === null;
                                  return (
                                    <span
                                      key={`${h.year}-${h.month}-${i}`}
                                      style={{
                                        fontSize: '11px',
                                        padding: '4px 8px',
                                        borderRadius: '6px',
                                        background: clean ? 'rgba(0, 229, 153, 0.12)' : 'rgba(245, 158, 11, 0.16)',
                                        border: clean ? '1px solid rgba(0, 229, 153, 0.28)' : '1px solid rgba(245, 158, 11, 0.35)',
                                        color: clean ? '#00E599' : '#FBBF24'
                                      }}
                                    >
                                      {String(h.month).padStart(2, '0')}/{h.year}: {dpd === null ? 'STD' : `${dpd} DPD`}
                                    </span>
                                  );
                                })}
                              </div>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 3: HISTORY */}
      {activeTab === 'history' && (
        <div style={cardStyle}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '16px', flexWrap: 'wrap', gap: '10px' }}>
            <div>
              <h3 style={{ margin: 0, fontSize: '17px', fontWeight: '800', color: '#FFFFFF' }}>
                Credit Score Inquiry History
              </h3>
              <p style={{ margin: '2px 0 0', fontSize: '12px', color: '#94A3B8' }}>
                Past credit report pulls and score trajectory across requests
              </p>
            </div>
            <button
              type="button"
              onClick={refreshHistory}
              disabled={historyLoading}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                background: '#071426',
                border: '1px solid #17385D',
                color: '#00D5FF',
                padding: '7px 12px',
                borderRadius: '8px',
                fontSize: '12px',
                fontWeight: '700',
                cursor: 'pointer'
              }}
            >
              <RefreshCwIcon size={13} className={historyLoading ? 'spin' : ''} /> Refresh
            </button>
          </div>

          {history.length === 0 ? (
            <div style={{ padding: '32px', textAlign: 'center', color: '#94A3B8', background: '#071426', borderRadius: '12px' }}>
              No credit score inquiries recorded yet. Submit the Check Score form to generate your first report.
            </div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px', textAlign: 'left' }}>
                <thead>
                  <tr style={{ background: '#071426', color: '#94A3B8', borderBottom: '1px solid #17385D' }}>
                    <th style={{ padding: '11px 12px' }}>Reference</th>
                    <th style={{ padding: '11px 12px' }}>Name / PAN</th>
                    <th style={{ padding: '11px 12px' }}>Bureau</th>
                    <th style={{ padding: '11px 12px' }}>Score</th>
                    <th style={{ padding: '11px 12px' }}>Date</th>
                    <th style={{ padding: '11px 12px' }}>Status</th>
                    <th style={{ padding: '11px 12px', textAlign: 'right' }}>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {history.map((row) => (
                    <tr key={row.id} style={{ borderBottom: '1px solid rgba(23, 56, 93, 0.5)' }}>
                      <td style={{ padding: '12px', color: '#00D5FF', fontWeight: '700', fontFamily: 'monospace' }}>
                        {row.request_reference}
                      </td>
                      <td style={{ padding: '12px' }}>
                        <div style={{ fontWeight: '700', color: '#FFFFFF' }}>{row.customer_name}</div>
                        <div style={{ fontSize: '11px', color: '#94A3B8' }}>{row.pan_masked}</div>
                      </td>
                      <td style={{ padding: '12px', color: '#CBD5E1' }}>{row.credit_bureau}</td>
                      <td style={{ padding: '12px', fontWeight: '900', fontSize: '15px', color: row.credit_score ? getScoreColor(row.credit_score) : '#64748B' }}>
                        {row.credit_score || '—'}
                        {row.score_change !== null && row.score_change !== 0 && (
                          <span style={{ fontSize: '11px', marginLeft: '6px', color: row.score_change > 0 ? '#00E599' : '#FB7185' }}>
                            ({row.score_change > 0 ? `+${row.score_change}` : row.score_change})
                          </span>
                        )}
                      </td>
                      <td style={{ padding: '12px', color: '#94A3B8' }}>
                        {row.report_date ? String(row.report_date).slice(0, 10) : String(row.created_at).slice(0, 10)}
                      </td>
                      <td style={{ padding: '12px' }}>
                        <span
                          style={{
                            fontSize: '11px',
                            fontWeight: '700',
                            padding: '3px 9px',
                            borderRadius: '999px',
                            background: row.request_status === 'Successful' ? 'rgba(0, 229, 153, 0.14)' : 'rgba(251, 113, 133, 0.14)',
                            color: row.request_status === 'Successful' ? '#00E599' : '#FB7185'
                          }}
                        >
                          {row.request_status}
                        </span>
                        {row.failure_reason && (
                          <div style={{ fontSize: '11px', color: '#FCA5A5', marginTop: '3px', maxWidth: '220px' }}>
                            {row.failure_reason}
                          </div>
                        )}
                      </td>
                      <td style={{ padding: '12px', textAlign: 'right' }}>
                        {row.request_status === 'Successful' && row.credit_score ? (
                          <button
                            type="button"
                            onClick={() => handleOpenSavedReport(row)}
                            style={{
                              background: 'rgba(0, 213, 255, 0.14)',
                              border: '1px solid rgba(0, 213, 255, 0.35)',
                              color: '#00D5FF',
                              padding: '6px 12px',
                              borderRadius: '8px',
                              fontSize: '12px',
                              fontWeight: '700',
                              cursor: 'pointer'
                            }}
                          >
                            View Report
                          </button>
                        ) : (
                          <span style={{ fontSize: '11.5px', color: '#64748B' }}>—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
