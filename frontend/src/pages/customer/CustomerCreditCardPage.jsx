import React, { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../../context/AuthContext';
import creditCardService from '../../services/creditCardService';
import walletService from '../../services/walletService';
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
  successBannerStyle,
  statusBadgeStyle
} from '../../utils/apnaTheme';
import {
  CreditCard,
  Building2,
  Link2,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  Wallet,
  Copy,
  Check,
  ExternalLink,
  History,
  Search
} from 'lucide-react';

const formatINR = (val) => `₹${Number(val || 0).toLocaleString('en-IN')}`;

export default function CustomerCreditCardPage() {
  const { user } = useAuth();
  const [activeTab, setActiveTab] = useState('bill'); // 'bill' | 'tobank' | 'history'
  const [walletBalance, setWalletBalance] = useState(0);
  const [orders, setOrders] = useState([]);
  const [errorBox, setErrorBox] = useState(null);
  const [successBox, setSuccessBox] = useState(null);
  const [copiedText, setCopiedText] = useState('');

  // CC Bill Pay state
  const [billers, setBillers] = useState([]);
  const [loadingBillers, setLoadingBillers] = useState(false);
  const [billForm, setBillForm] = useState({
    code: '',
    cardNumber: '',
    registeredMobile: '',
    customerName: '',
    customerPan: '',
    customerAadhaar: '',
    customerMobile: '',
    customerEmail: ''
  });
  const [fetchingBill, setFetchingBill] = useState(false);
  const [fetchedBill, setFetchedBill] = useState(null);
  const [payAmount, setPayAmount] = useState('');
  const [billMpin, setBillMpin] = useState('');
  const [payingBill, setPayingBill] = useState(false);

  // CC to Bank state
  const [ccBankBalance, setCcBankBalance] = useState(null);
  const [loadingBalance, setLoadingBalance] = useState(false);
  const [linkForm, setLinkForm] = useState({
    customerName: '',
    customerMobile: '',
    customerEmail: '',
    customerPan: '',
    customerAadhaar: '',
    amount: '',
    pgType: 'OPENMONEY'
  });
  const [creatingLink, setCreatingLink] = useState(false);
  const [generatedLink, setGeneratedLink] = useState(null);

  const [payoutForm, setPayoutForm] = useState({
    account: '',
    accountName: '',
    ifsc: '',
    email: '',
    mobile: '',
    amount: '',
    remark: 'Credit Card to Bank',
    paymentType: 'IMPS',
    mpin: ''
  });
  const [payingToBank, setPayingToBank] = useState(false);

  const [statusQuery, setStatusQuery] = useState('');
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [statusResult, setStatusResult] = useState(null);

  const copyVal = (txt) => {
    navigator.clipboard?.writeText(txt);
    setCopiedText(txt);
    setTimeout(() => setCopiedText(''), 1800);
  };

  const loadBaseData = useCallback(async () => {
    walletService.getBalance()
      .then((r) => setWalletBalance(parseFloat(r?.data?.availableBalance ?? r?.data?.balance ?? 0) || 0))
      .catch(() => {});
    creditCardService.getOrders()
      .then((r) => {
        if (r?.success && Array.isArray(r.data)) setOrders(r.data);
      })
      .catch(() => {});
  }, []);

  const loadBillers = useCallback(async () => {
    setLoadingBillers(true);
    try {
      const r = await creditCardService.getBillers();
      if (r?.success && Array.isArray(r.data)) {
        setBillers(r.data);
        if (!billForm.code && r.data.length > 0) {
          setBillForm((p) => ({ ...p, code: p.code || r.data[0].code || r.data[0].biller_code || '' }));
        }
      }
    } catch {
      // handled on retry
    } finally {
      setLoadingBillers(false);
    }
  }, [billForm.code]);

  useEffect(() => {
    loadBaseData();
    loadBillers();
    if (user) {
      const mob = String(user.phone || '').replace(/\D/g, '').slice(-10);
      const name = user.fullName || user.full_name || '';
      const email = user.email || '';
      setBillForm((p) => ({ ...p, registeredMobile: p.registeredMobile || mob, customerName: p.customerName || name, customerMobile: p.customerMobile || mob, customerEmail: p.customerEmail || email }));
      setLinkForm((p) => ({ ...p, customerName: p.customerName || name, customerMobile: p.customerMobile || mob, customerEmail: p.customerEmail || email }));
      setPayoutForm((p) => ({ ...p, accountName: p.accountName || name, mobile: p.mobile || mob, email: p.email || email }));
    }
  }, [loadBaseData, loadBillers, user]);

  const handleFetchBill = async (e) => {
    e.preventDefault();
    setErrorBox(null);
    setSuccessBox(null);
    setFetchedBill(null);
    setFetchingBill(true);
    try {
      const res = await creditCardService.fetchBill(billForm);
      if (res?.success && res.data) {
        setFetchedBill(res.data);
        if (res.data.billAmount > 0) setPayAmount(String(res.data.billAmount));
      } else {
        setErrorBox({ code: res?.code, detectedIp: res?.detectedIp, message: res?.message || 'Unable to fetch credit card bill.' });
      }
    } catch (err) {
      const d = err?.response?.data || {};
      setErrorBox({ code: d.code, detectedIp: d.detectedIp, message: d.message || 'Bill fetch failed.' });
    } finally {
      setFetchingBill(false);
    }
  };

  const handlePayBill = async (e) => {
    e.preventDefault();
    setErrorBox(null);
    setSuccessBox(null);
    if (!/^\d{4,6}$/.test(billMpin)) {
      return setErrorBox({ message: 'Enter your 4-6 digit MPIN to confirm bill payment.' });
    }
    setPayingBill(true);
    try {
      const selectedBillerObj = billers.find((b) => (b.code || b.biller_code) === billForm.code);
      const res = await creditCardService.payBill({
        ...billForm,
        billerName: selectedBillerObj?.name || selectedBillerObj?.biller_name || billForm.code,
        refid: fetchedBill?.refid || '',
        amount: Number(payAmount),
        mpin: billMpin,
        idempotencyKey: `CCBILL-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
      });
      if (res?.success) {
        setSuccessBox({
          title: res.status === 'PENDING' ? 'Credit Card Bill Payment Pending' : 'Credit Card Bill Paid!',
          message: res.message,
          ref: res.data?.utr || res.data?.agentId,
          tlid: res.data?.tlid
        });
        setBillMpin('');
        loadBaseData();
      } else {
        setErrorBox({ code: res?.code, detectedIp: res?.detectedIp, message: res?.message });
      }
    } catch (err) {
      const d = err?.response?.data || {};
      setErrorBox({ code: d.code, detectedIp: d.detectedIp, message: `${d.message || 'Credit Card bill payment failed.'}${d.refunded ? ' (Wallet auto-refunded)' : ''}` });
    } finally {
      setPayingBill(false);
    }
  };

  const loadToBankBalance = async () => {
    setLoadingBalance(true);
    setErrorBox(null);
    try {
      const res = await creditCardService.getToBankBalance();
      if (res?.success) setCcBankBalance(res.data?.balance ?? 0);
      else setErrorBox({ code: res?.code, detectedIp: res?.detectedIp, message: res?.message });
    } catch (err) {
      const d = err?.response?.data || {};
      setErrorBox({ code: d.code, detectedIp: d.detectedIp, message: d.message || 'Unable to load balance.' });
    } finally {
      setLoadingBalance(false);
    }
  };

  const handleCreateLink = async (e) => {
    e.preventDefault();
    setErrorBox(null);
    setSuccessBox(null);
    setGeneratedLink(null);
    setCreatingLink(true);
    try {
      const res = await creditCardService.createPaymentLink(linkForm);
      if (res?.success && res.data) {
        setGeneratedLink(res.data);
        loadBaseData();
      } else {
        setErrorBox({ code: res?.code, detectedIp: res?.detectedIp, message: res?.message || 'Unable to generate payment link.' });
      }
    } catch (err) {
      const d = err?.response?.data || {};
      setErrorBox({ code: d.code, detectedIp: d.detectedIp, message: d.message || 'Payment link generation failed.' });
    } finally {
      setCreatingLink(false);
    }
  };

  const handlePayoutToBank = async (e) => {
    e.preventDefault();
    setErrorBox(null);
    setSuccessBox(null);
    if (!/^\d{4,6}$/.test(payoutForm.mpin)) {
      return setErrorBox({ message: 'Enter your 4-6 digit MPIN to confirm payout.' });
    }
    setPayingToBank(true);
    try {
      const res = await creditCardService.payoutToBank({
        ...payoutForm,
        idempotencyKey: `C2B-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
      });
      if (res?.success) {
        setSuccessBox({
          title: res.status === 'PENDING' ? 'Bank Payout Initiated (Pending)' : 'Credit Card to Bank Transfer Complete!',
          message: res.message,
          ref: res.data?.utr || res.data?.agentId,
          tlid: res.data?.tlid
        });
        setPayoutForm((p) => ({ ...p, mpin: '' }));
        loadBaseData();
      } else {
        setErrorBox({ code: res?.code, detectedIp: res?.detectedIp, message: res?.message });
      }
    } catch (err) {
      const d = err?.response?.data || {};
      setErrorBox({ code: d.code, detectedIp: d.detectedIp, message: `${d.message || 'Bank payout failed.'}${d.refunded ? ' (Wallet auto-refunded)' : ''}` });
    } finally {
      setPayingToBank(false);
    }
  };

  const handleCheckStatus = async (refVal) => {
    const q = String(refVal || statusQuery || '').trim();
    if (!q) return;
    setCheckingStatus(true);
    setStatusResult(null);
    setErrorBox(null);
    try {
      const res = await creditCardService.getToBankStatus(q.startsWith('ZLP') ? { agent_id: q } : { tlid: q });
      if (res?.success) {
        setStatusResult(res.data);
        loadBaseData();
      } else {
        setErrorBox({ code: res?.code, detectedIp: res?.detectedIp, message: res?.message });
      }
    } catch (err) {
      const d = err?.response?.data || {};
      setErrorBox({ code: d.code, detectedIp: d.detectedIp, message: d.message || 'Status lookup failed.' });
    } finally {
      setCheckingStatus(false);
    }
  };

  return (
    <div style={pageStackStyle}>
      {/* Hero Banner */}
      <div style={heroBannerStyle}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
          <div style={{ width: '48px', height: '48px', borderRadius: '12px', background: 'rgba(129, 140, 248, 0.16)', border: '1px solid rgba(129, 140, 248, 0.38)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#A5B4FC' }}>
            <CreditCard size={24} />
          </div>
          <div>
            <span style={{ fontSize: '11px', fontWeight: '800', color: '#00D5FF', textTransform: 'uppercase' }}>
              ZuelPay Credit Card BBPS &amp; Settlement
            </span>
            <h2 style={{ margin: '2px 0 0', fontSize: '21px', fontWeight: '900', color: '#FFFFFF' }}>
              Credit Card Hub
            </h2>
            <p style={{ margin: '2px 0 0', fontSize: '12.5px', color: '#A9BDD7' }}>
              Fetch &amp; pay Credit Card bills or transfer Credit Card limit to Bank via IMPS/NEFT
            </p>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          <div style={walletPillStyle}>
            <Wallet size={16} style={{ color: '#00D5FF' }} />
            <span>Wallet:</span>
            <strong style={{ color: '#00E599' }}>{formatINR(walletBalance)}</strong>
          </div>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            {[
              { id: 'bill', label: 'CC Bill Pay', icon: CreditCard },
              { id: 'tobank', label: 'CC to Bank', icon: Building2 },
              { id: 'history', label: `History (${orders.length})`, icon: History }
            ].map((t) => {
              const Icon = t.icon;
              return (
                <button key={t.id} type="button" onClick={() => { setActiveTab(t.id); setErrorBox(null); }} style={tabBtnStyle(activeTab === t.id)}>
                  <Icon size={14} /> {t.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {errorBox && (
        <div style={errorBannerStyle}>
          <AlertCircle size={18} style={{ color: '#FF4D4D', flexShrink: 0, marginTop: '2px' }} />
          <div>
            <div style={{ fontWeight: '800', color: '#FFFFFF' }}>{errorBox.message}</div>
            {errorBox.detectedIp && <div style={{ fontSize: '12px', marginTop: '4px' }}>Detected Server IP: <code style={{ color: '#00D5FF' }}>{errorBox.detectedIp}</code></div>}
          </div>
        </div>
      )}

      {successBox && (
        <div style={successBannerStyle}>
          <CheckCircle2 size={20} style={{ color: '#00E599', flexShrink: 0, marginTop: '2px' }} />
          <div>
            <div style={{ fontWeight: '800', color: '#FFFFFF' }}>{successBox.title}</div>
            <div style={{ fontSize: '12.5px', marginTop: '2px' }}>{successBox.message}</div>
            {successBox.ref && <div style={{ fontSize: '12px', fontFamily: 'monospace', color: '#00E599', marginTop: '3px' }}>UTR / Ref: <strong>{successBox.ref}</strong></div>}
            {successBox.tlid && <div style={{ fontSize: '11.5px', fontFamily: 'monospace', color: '#A9BDD7' }}>TLID: {successBox.tlid}</div>}
          </div>
        </div>
      )}

      {/* TAB 1: CC BILL PAY */}
      {activeTab === 'bill' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '20px', alignItems: 'start' }}>
          <form onSubmit={handleFetchBill} style={cardStyle}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ fontSize: '15px', fontWeight: '800', color: '#FFFFFF' }}>1. Card &amp; Holder Details</span>
              <button type="button" onClick={loadBillers} style={secondaryBtnStyle(loadingBillers)}>
                <RefreshCw size={12} className={loadingBillers ? 'animate-spin' : ''} /> Reload Billers
              </button>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '12px' }}>
              <div style={{ gridColumn: '1 / -1' }}>
                <label style={labelStyle}>Credit Card Bank / Biller</label>
                {billers.length > 0 ? (
                  <select value={billForm.code} onChange={(e) => setBillForm({ ...billForm, code: e.target.value })} style={selectStyle} required>
                    {billers.map((b, i) => (
                      <option key={i} value={b.code || b.biller_code}>{b.name || b.biller_name} ({b.code || b.biller_code})</option>
                    ))}
                  </select>
                ) : (
                  <input value={billForm.code} onChange={(e) => setBillForm({ ...billForm, code: e.target.value })} placeholder="Enter Biller Code (e.g., CCRD)" style={inputStyle} required />
                )}
              </div>

              <div>
                <label style={labelStyle}>Last 4 Digits of Card</label>
                <input value={billForm.cardNumber} maxLength={4} onChange={(e) => setBillForm({ ...billForm, cardNumber: e.target.value.replace(/\D/g, '') })} placeholder="4321" style={{ ...inputStyle, fontFamily: 'monospace' }} required />
              </div>
              <div>
                <label style={labelStyle}>Registered Mobile</label>
                <input value={billForm.registeredMobile} maxLength={10} onChange={(e) => setBillForm({ ...billForm, registeredMobile: e.target.value.replace(/\D/g, '') })} placeholder="10-digit Mobile" style={inputStyle} required />
              </div>
              <div>
                <label style={labelStyle}>Cardholder Name</label>
                <input value={billForm.customerName} onChange={(e) => setBillForm({ ...billForm, customerName: e.target.value })} placeholder="Full Name as on PAN" style={inputStyle} required />
              </div>
              <div>
                <label style={labelStyle}>PAN Number</label>
                <input value={billForm.customerPan} maxLength={10} onChange={(e) => setBillForm({ ...billForm, customerPan: e.target.value.toUpperCase() })} placeholder="ABCDE1234F" style={{ ...inputStyle, textTransform: 'uppercase', fontFamily: 'monospace' }} required />
              </div>
              <div>
                <label style={labelStyle}>Aadhaar (12 Digits)</label>
                <input value={billForm.customerAadhaar} maxLength={12} onChange={(e) => setBillForm({ ...billForm, customerAadhaar: e.target.value.replace(/\D/g, '') })} placeholder="12-digit Aadhaar" style={{ ...inputStyle, fontFamily: 'monospace' }} required />
              </div>
              <div>
                <label style={labelStyle}>Customer Mobile</label>
                <input value={billForm.customerMobile} maxLength={10} onChange={(e) => setBillForm({ ...billForm, customerMobile: e.target.value.replace(/\D/g, '') })} placeholder="10-digit Mobile" style={inputStyle} required />
              </div>
              <div style={{ gridColumn: '1 / -1' }}>
                <label style={labelStyle}>Customer Email</label>
                <input type="email" value={billForm.customerEmail} onChange={(e) => setBillForm({ ...billForm, customerEmail: e.target.value })} placeholder="name@email.com" style={inputStyle} required />
              </div>
            </div>

            <button type="submit" disabled={fetchingBill} style={primaryBtnStyle(fetchingBill)}>
              {fetchingBill ? 'Fetching Due Bill...' : 'Fetch Credit Card Bill'}
            </button>
          </form>

          <form onSubmit={handlePayBill} style={cardStyle}>
            <div style={{ fontSize: '15px', fontWeight: '800', color: '#FFFFFF' }}>2. Review Due Amount &amp; Pay Bill</div>

            {fetchedBill ? (
              <div style={{ background: 'rgba(0, 213, 255, 0.1)', border: '1px solid rgba(0, 213, 255, 0.35)', borderRadius: '12px', padding: '14px', fontSize: '12.5px', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}><span style={{ color: '#A9BDD7' }}>Biller:</span><strong style={{ color: '#FFFFFF' }}>{fetchedBill.biller}</strong></div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}><span style={{ color: '#A9BDD7' }}>Cardholder:</span><strong style={{ color: '#FFFFFF' }}>{fetchedBill.customerName}</strong></div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}><span style={{ color: '#A9BDD7' }}>Fetched Due Amount:</span><strong style={{ color: '#00E599', fontSize: '15px' }}>{formatINR(fetchedBill.billAmount)}</strong></div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}><span style={{ color: '#A9BDD7' }}>REFID:</span><span style={{ fontFamily: 'monospace', color: '#00D5FF' }}>{fetchedBill.refid || 'N/A'}</span></div>
              </div>
            ) : (
              <div style={{ ...subCardStyle, fontSize: '12.5px', color: '#6B87A8' }}>
                Fetch your statement first to auto-fill REFID and exact bill amount, or enter a custom amount below.
              </div>
            )}

            <div>
              <label style={labelStyle}>Bill Payment Amount (₹)</label>
              <input type="number" min={10} max={200000} step="0.01" value={payAmount} onChange={(e) => setPayAmount(e.target.value)} placeholder="₹10 - ₹2,00,000" style={{ ...inputStyle, fontWeight: '800' }} required />
            </div>

            <div>
              <label style={labelStyle}>Wallet MPIN</label>
              <input type="password" maxLength={6} value={billMpin} onChange={(e) => setBillMpin(e.target.value.replace(/\D/g, ''))} placeholder="Enter 4-6 digit MPIN" style={{ ...inputStyle, borderColor: 'rgba(0, 213, 255, 0.45)' }} required />
            </div>

            <button type="submit" disabled={payingBill} style={emeraldBtnStyle(payingBill)}>
              {payingBill ? 'Processing Payment...' : `Pay ${payAmount ? formatINR(payAmount) : 'Credit Card Bill'}`}
            </button>
          </form>
        </div>
      )}

      {/* TAB 2: CC TO BANK */}
      {activeTab === 'tobank' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
          <div style={{ ...cardStyle, flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center' }}>
            <div>
              <div style={{ fontSize: '12px', color: '#A9BDD7' }}>Credit Card-to-Bank Settlement Pool Balance</div>
              <div style={{ fontSize: '20px', fontWeight: '900', color: '#FFFFFF' }}>{ccBankBalance !== null ? formatINR(ccBankBalance) : 'Click Balance to check'}</div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
              <input value={statusQuery} onChange={(e) => setStatusQuery(e.target.value)} placeholder="Agent ID or TLID" style={{ ...inputStyle, width: '210px', height: '38px' }} />
              <button type="button" onClick={() => handleCheckStatus()} disabled={checkingStatus} style={secondaryBtnStyle(checkingStatus)}>
                <Search size={13} /> {checkingStatus ? 'Checking...' : 'Status'}
              </button>
              <button type="button" onClick={loadToBankBalance} disabled={loadingBalance} style={{ ...primaryBtnStyle(loadingBalance), width: 'auto', height: '38px', fontSize: '12.5px' }}>
                <RefreshCw size={13} className={loadingBalance ? 'animate-spin' : ''} /> Balance
              </button>
            </div>
          </div>

          {statusResult && (
            <div style={{ background: 'rgba(0, 213, 255, 0.1)', border: '1px solid rgba(0, 213, 255, 0.35)', borderRadius: '12px', padding: '14px', display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px', fontSize: '13px', color: '#FFFFFF' }}>
              <span>Status: <strong style={{ color: '#00E599' }}>{statusResult.status}</strong></span>
              <span>Agent ID: <strong style={{ fontFamily: 'monospace' }}>{statusResult.agentId}</strong></span>
              <span>UTR: <strong style={{ fontFamily: 'monospace' }}>{statusResult.utr || 'Pending'}</strong></span>
              <span>Amount: <strong>{formatINR(statusResult.amount)}</strong></span>
            </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '20px', alignItems: 'start' }}>
            <form onSubmit={handleCreateLink} style={cardStyle}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '15px', fontWeight: '800', color: '#FFFFFF' }}>
                <Link2 size={17} style={{ color: '#00D5FF' }} />
                <span>Step 1: Create Credit Card Collection Link</span>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '10px' }}>
                <input value={linkForm.customerName} onChange={(e) => setLinkForm({ ...linkForm, customerName: e.target.value })} placeholder="Cardholder Name" style={{ ...inputStyle, gridColumn: '1 / -1' }} required />
                <input value={linkForm.customerPan} maxLength={10} onChange={(e) => setLinkForm({ ...linkForm, customerPan: e.target.value.toUpperCase() })} placeholder="PAN (ABCDE1234F)" style={{ ...inputStyle, textTransform: 'uppercase', fontFamily: 'monospace' }} required />
                <input value={linkForm.customerAadhaar} maxLength={12} onChange={(e) => setLinkForm({ ...linkForm, customerAadhaar: e.target.value.replace(/\D/g, '') })} placeholder="12-digit Aadhaar" style={{ ...inputStyle, fontFamily: 'monospace' }} required />
                <input value={linkForm.customerMobile} maxLength={10} onChange={(e) => setLinkForm({ ...linkForm, customerMobile: e.target.value.replace(/\D/g, '') })} placeholder="10-digit Mobile" style={inputStyle} required />
                <input type="email" value={linkForm.customerEmail} onChange={(e) => setLinkForm({ ...linkForm, customerEmail: e.target.value })} placeholder="Email" style={inputStyle} required />
                <input type="number" min={10} value={linkForm.amount} onChange={(e) => setLinkForm({ ...linkForm, amount: e.target.value })} placeholder="Amount (₹)" style={inputStyle} required />
                <select value={linkForm.pgType} onChange={(e) => setLinkForm({ ...linkForm, pgType: e.target.value })} style={selectStyle}>
                  <option value="OPENMONEY">OPENMONEY PG</option>
                  <option value="CASHFREE">CASHFREE PG</option>
                </select>
              </div>
              <button type="submit" disabled={creatingLink} style={primaryBtnStyle(creatingLink)}>
                {creatingLink ? 'Generating Link...' : 'Generate Credit Card Payment Link'}
              </button>

              {generatedLink?.linkUrl && (
                <div style={{ background: 'rgba(0, 229, 153, 0.1)', border: '1px solid rgba(0, 229, 153, 0.35)', borderRadius: '10px', padding: '12px', display: 'flex', flexDirection: 'column', gap: '6px', fontSize: '12.5px' }}>
                  <strong style={{ color: '#00E599' }}>Payment Link Ready ({generatedLink.agentId})</strong>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', background: '#050D1B', borderRadius: '8px', padding: '8px 10px' }}>
                    <span style={{ fontFamily: 'monospace', color: '#FFFFFF', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{generatedLink.linkUrl}</span>
                    <div style={{ display: 'flex', gap: '8px', flexShrink: 0 }}>
                      <button type="button" onClick={() => copyVal(generatedLink.linkUrl)} style={{ background: 'transparent', border: 'none', color: '#00D5FF', cursor: 'pointer' }}>
                        {copiedText === generatedLink.linkUrl ? <Check size={14} /> : <Copy size={14} />}
                      </button>
                      <a href={generatedLink.linkUrl} target="_blank" rel="noreferrer" style={{ color: '#00E599' }}><ExternalLink size={14} /></a>
                    </div>
                  </div>
                </div>
              )}
            </form>

            <form onSubmit={handlePayoutToBank} style={cardStyle}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '15px', fontWeight: '800', color: '#FFFFFF' }}>
                <Building2 size={17} style={{ color: '#00E599' }} />
                <span>Step 2: Bank Settlement Payout (IMPS / NEFT)</span>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '10px' }}>
                <input value={payoutForm.accountName} onChange={(e) => setPayoutForm({ ...payoutForm, accountName: e.target.value })} placeholder="Account Holder Name" style={{ ...inputStyle, gridColumn: '1 / -1' }} required />
                <input value={payoutForm.account} onChange={(e) => setPayoutForm({ ...payoutForm, account: e.target.value.replace(/\D/g, '') })} placeholder="Bank Account Number" style={{ ...inputStyle, fontFamily: 'monospace' }} required />
                <input value={payoutForm.ifsc} maxLength={11} onChange={(e) => setPayoutForm({ ...payoutForm, ifsc: e.target.value.toUpperCase() })} placeholder="IFSC (SBIN0001234)" style={{ ...inputStyle, textTransform: 'uppercase', fontFamily: 'monospace' }} required />
                <input value={payoutForm.mobile} maxLength={10} onChange={(e) => setPayoutForm({ ...payoutForm, mobile: e.target.value.replace(/\D/g, '') })} placeholder="10-digit Mobile" style={inputStyle} required />
                <select value={payoutForm.paymentType} onChange={(e) => setPayoutForm({ ...payoutForm, paymentType: e.target.value })} style={selectStyle}>
                  <option value="IMPS">IMPS</option>
                  <option value="NEFT">NEFT</option>
                </select>
                <input type="number" min={1} value={payoutForm.amount} onChange={(e) => setPayoutForm({ ...payoutForm, amount: e.target.value })} placeholder="Amount (₹)" style={inputStyle} required />
                <input type="password" maxLength={6} value={payoutForm.mpin} onChange={(e) => setPayoutForm({ ...payoutForm, mpin: e.target.value.replace(/\D/g, '') })} placeholder="Wallet MPIN" style={inputStyle} required />
              </div>
              <button type="submit" disabled={payingToBank} style={emeraldBtnStyle(payingToBank)}>
                {payingToBank ? 'Sending Payout...' : 'Initiate Bank Payout'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* TAB 3: HISTORY */}
      {activeTab === 'history' && (
        <div style={cardStyle}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div style={{ fontSize: '15px', fontWeight: '800', color: '#FFFFFF' }}>Credit Card Orders &amp; Payouts</div>
            <button type="button" onClick={loadBaseData} style={secondaryBtnStyle(false)}>
              <RefreshCw size={13} /> Refresh
            </button>
          </div>
          {orders.length === 0 ? (
            <div style={{ ...subCardStyle, textAlign: 'center', color: '#6B87A8', fontSize: '13px', padding: '24px' }}>
              No Credit Card transactions yet.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {orders.map((o) => (
                <div key={o.id} style={{ ...subCardStyle, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      <span style={statusBadgeStyle('pending')}>{o.order_type}</span>
                      <strong style={{ color: '#FFFFFF', fontSize: '13.5px' }}>{o.biller_name || o.biller_code}</strong>
                      {o.card_last4 && <span style={{ fontFamily: 'monospace', color: '#A9BDD7', fontSize: '12px' }}>XX{o.card_last4}</span>}
                      {o.account_masked && <span style={{ fontFamily: 'monospace', color: '#A9BDD7', fontSize: '12px' }}>{o.account_masked} ({o.ifsc_code})</span>}
                    </div>
                    <div style={{ fontFamily: 'monospace', color: '#6B87A8', fontSize: '11.5px', marginTop: '4px' }}>
                      Ref: {o.agent_id} {o.utr ? `| UTR: ${o.utr}` : ''}
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                    <div style={{ textAlign: 'right' }}>
                      <div style={{ fontWeight: '800', color: '#FFFFFF', fontSize: '14px' }}>{formatINR(o.amount)}</div>
                      <span style={statusBadgeStyle(o.status)}>{o.status}</span>
                    </div>
                    {o.link_url && (
                      <a href={o.link_url} target="_blank" rel="noreferrer" style={secondaryBtnStyle(false)}>
                        <ExternalLink size={12} /> Link
                      </a>
                    )}
                    {o.order_type === 'CC_TO_BANK_PAYOUT' && (
                      <button type="button" onClick={() => { setActiveTab('tobank'); handleCheckStatus(o.agent_id); }} style={secondaryBtnStyle(false)}>
                        Check Status
                      </button>
                    )}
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
