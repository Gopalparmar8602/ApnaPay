import React, { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../../context/AuthContext';
import digigoldService from '../../services/digigoldService';
import walletService from '../../services/walletService';
import {
  pageStackStyle,
  heroBannerStyle,
  cardStyle,
  subCardStyle,
  labelStyle,
  inputStyle,
  primaryBtnStyle,
  emeraldBtnStyle,
  secondaryBtnStyle,
  walletPillStyle,
  errorBannerStyle,
  successBannerStyle,
  statusBadgeStyle
} from '../../utils/apnaTheme';
import {
  Sparkles,
  TrendingUp,
  Landmark,
  Wallet,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  Calculator,
  History,
  ShieldCheck
} from 'lucide-react';

const formatINR = (val) => `₹${Number(val || 0).toLocaleString('en-IN')}`;

export default function CustomerDigiGoldPage() {
  const { user } = useAuth();
  const [walletBalance, setWalletBalance] = useState(0);
  const [liveRate, setLiveRate] = useState(null);
  const [loadingRate, setLoadingRate] = useState(false);

  const [dgAccount, setDgAccount] = useState(null);
  const [providerProfile, setProviderProfile] = useState(null);
  const [orders, setOrders] = useState([]);

  const [regForm, setRegForm] = useState({
    customerName: '',
    customerPan: '',
    customerAadhaar: '',
    customerMobile: '',
    customerEmail: '',
    customerAddress: 'India'
  });
  const [registering, setRegistering] = useState(false);

  const [buyAmount, setBuyAmount] = useState('1000');
  const [buyCalc, setBuyCalc] = useState(null);
  const [buyMpin, setBuyMpin] = useState('');
  const [buying, setBuying] = useState(false);

  const [bankForm, setBankForm] = useState({ bankAccount: '', bankIfsc: '' });
  const [linkingBank, setLinkingBank] = useState(false);

  const [sellQuantity, setSellQuantity] = useState('');
  const [sellMpin, setSellMpin] = useState('');
  const [selling, setSelling] = useState(false);

  const [errorBox, setErrorBox] = useState(null);
  const [successBox, setSuccessBox] = useState(null);

  const loadRate = useCallback(async () => {
    setLoadingRate(true);
    try {
      const r = await digigoldService.getLiveRate();
      if (r?.success && r.data) {
        setLiveRate(r.data);
      } else {
        setErrorBox({ code: r?.code, detectedIp: r?.detectedIp, message: r?.message || 'Unable to load live gold rate.' });
      }
    } catch (err) {
      const d = err?.response?.data || {};
      if (d.code) setErrorBox({ code: d.code, detectedIp: d.detectedIp, message: d.message });
    } finally {
      setLoadingRate(false);
    }
  }, []);

  const loadAccountData = useCallback(async () => {
    walletService.getBalance()
      .then((r) => setWalletBalance(parseFloat(r?.data?.availableBalance ?? r?.data?.balance ?? 0) || 0))
      .catch(() => { });

    try {
      const r = await digigoldService.getAccount();
      if (r?.success && r.data) {
        setDgAccount(r.data.account);
        setProviderProfile(r.data.providerProfile);
        setOrders(Array.isArray(r.data.orders) ? r.data.orders : []);
      }
    } catch {
      // ignore initial load
    }
  }, []);

  useEffect(() => {
    loadRate();
    loadAccountData();
    if (user) {
      setRegForm((p) => ({
        ...p,
        customerName: p.customerName || user.fullName || user.full_name || '',
        customerMobile: p.customerMobile || String(user.phone || '').replace(/\D/g, '').slice(-10),
        customerEmail: p.customerEmail || user.email || ''
      }));
    }
  }, [loadRate, loadAccountData, user]);

  const handleRegister = async (e) => {
    e.preventDefault();
    setErrorBox(null);
    setSuccessBox(null);
    setRegistering(true);
    try {
      const r = await digigoldService.registerCustomer(regForm);
      if (r?.success) {
        setSuccessBox(`Digital Gold KYC account activated! Customer ID: ${r.data?.customerId}`);
        loadAccountData();
      } else {
        setErrorBox({ code: r?.code, detectedIp: r?.detectedIp, message: r?.message });
      }
    } catch (err) {
      const d = err?.response?.data || {};
      setErrorBox({ code: d.code, detectedIp: d.detectedIp, message: d.message || 'Registration failed.' });
    } finally {
      setRegistering(false);
    }
  };

  const handleCalculateBuy = async () => {
    if (!liveRate?.gBuy) return setErrorBox({ message: 'Refresh live gold rate first.' });
    setErrorBox(null);
    try {
      const r = await digigoldService.calculateRate({ goldRate: liveRate.gBuy, type: 'buy', amount: Number(buyAmount) });
      if (r?.success) setBuyCalc(r.data);
      else setErrorBox({ code: r?.code, detectedIp: r?.detectedIp, message: r?.message });
    } catch (err) {
      const d = err?.response?.data || {};
      setErrorBox({ code: d.code, detectedIp: d.detectedIp, message: d.message || 'Rate calculation failed.' });
    }
  };

  const handleBuyGold = async (e) => {
    e.preventDefault();
    setErrorBox(null);
    setSuccessBox(null);
    if (!liveRate?.blockId) return setErrorBox({ message: 'Live rate blockId missing. Click Refresh Rate.' });
    if (!/^\d{4,6}$/.test(buyMpin)) return setErrorBox({ message: 'Enter your 4-6 digit MPIN to buy gold.' });

    setBuying(true);
    try {
      const r = await digigoldService.buyGold({
        customerId: dgAccount?.customer_id,
        blockId: liveRate.blockId,
        amount: Number(buyAmount),
        mpin: buyMpin,
        idempotencyKey: `DGB-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
      });
      if (r?.success) {
        setSuccessBox(`Purchased ${r.data?.quantityGrams || ''}g 24K Gold for ${formatINR(buyAmount)}! Order: ${r.data?.merchantOrderId}`);
        setBuyMpin('');
        loadAccountData();
      } else {
        setErrorBox({ code: r?.code, detectedIp: r?.detectedIp, message: r?.message });
      }
    } catch (err) {
      const d = err?.response?.data || {};
      setErrorBox({ code: d.code, detectedIp: d.detectedIp, message: `${d.message || 'Digital Gold purchase failed.'}${d.refunded ? ' (Wallet auto-refunded)' : ''}` });
    } finally {
      setBuying(false);
    }
  };

  const handleAddBank = async (e) => {
    e.preventDefault();
    setErrorBox(null);
    setSuccessBox(null);
    setLinkingBank(true);
    try {
      const r = await digigoldService.addBankAccount(bankForm);
      if (r?.success) {
        setSuccessBox(`Bank Account linked for Gold redemption! Bank ID: ${r.data?.bankId}`);
        setBankForm({ bankAccount: '', bankIfsc: '' });
        loadAccountData();
      } else {
        setErrorBox({ code: r?.code, detectedIp: r?.detectedIp, message: r?.message });
      }
    } catch (err) {
      const d = err?.response?.data || {};
      setErrorBox({ code: d.code, detectedIp: d.detectedIp, message: d.message || 'Bank linking failed.' });
    } finally {
      setLinkingBank(false);
    }
  };

  const handleSellGold = async (e) => {
    e.preventDefault();
    setErrorBox(null);
    setSuccessBox(null);
    if (!liveRate?.blockId) return setErrorBox({ message: 'Refresh live gold rate before selling.' });
    if (!/^\d{4,6}$/.test(sellMpin)) return setErrorBox({ message: 'Enter your 4-6 digit MPIN to sell gold.' });

    setSelling(true);
    try {
      const r = await digigoldService.sellGold({
        customerId: dgAccount?.customer_id,
        blockId: liveRate.blockId,
        quantity: sellQuantity,
        bankId: dgAccount?.bank_id,
        mpin: sellMpin
      });
      if (r?.success) {
        setSuccessBox(`Sold ${r.data?.quantity || sellQuantity}g 24K Gold! Payout: ${formatINR(r.data?.amount || 0)}${r.data?.bankUtr ? ` | Bank UTR: ${r.data.bankUtr}` : ''}`);
        setSellMpin('');
        loadAccountData();
      } else {
        setErrorBox({ code: r?.code, detectedIp: r?.detectedIp, message: r?.message });
      }
    } catch (err) {
      const d = err?.response?.data || {};
      setErrorBox({ code: d.code, detectedIp: d.detectedIp, message: d.message || 'Digital Gold sell failed.' });
    } finally {
      setSelling(false);
    }
  };

  return (
    <div style={pageStackStyle}>
      {/* Hero Banner */}
      <div style={{ ...heroBannerStyle, borderColor: 'rgba(245, 158, 11, 0.35)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
          <div style={{ width: '48px', height: '48px', borderRadius: '12px', background: 'rgba(245, 158, 11, 0.18)', border: '1px solid rgba(245, 158, 11, 0.42)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#FBBF24' }}>
            <Sparkles size={24} />
          </div>
          <div>
            <span style={{ fontSize: '11px', fontWeight: '800', color: '#FBBF24', textTransform: 'uppercase' }}>
              ZuelPay 24K Pure Digital Gold
            </span>
            <h2 style={{ margin: '2px 0 0', fontSize: '21px', fontWeight: '900', color: '#FFFFFF' }}>
              24K 99.9% Digital Gold Vault
            </h2>
            <p style={{ margin: '2px 0 0', fontSize: '12.5px', color: '#A9BDD7' }}>
              Buy, calculate GST &amp; sell 24K Digital Gold directly to your linked bank account
            </p>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          <div style={{ background: 'rgba(245, 158, 11, 0.12)', border: '1px solid rgba(245, 158, 11, 0.35)', borderRadius: '10px', padding: '8px 14px' }}>
            <div style={{ fontSize: '10px', fontWeight: '800', color: '#FBBF24', textTransform: 'uppercase' }}>Live 24K Buy / Sell</div>
            <div style={{ fontSize: '13.5px', fontWeight: '800', color: '#FFFFFF' }}>
              {liveRate ? `${formatINR(liveRate.gBuy)}/g • ${formatINR(liveRate.gSell)}/g` : 'Rate Unavailable'}
            </div>
          </div>
          <div style={walletPillStyle}>
            <Wallet size={16} style={{ color: '#00D5FF' }} />
            <span>Wallet:</span>
            <strong style={{ color: '#00E599' }}>{formatINR(walletBalance)}</strong>
          </div>
          <button type="button" onClick={loadRate} disabled={loadingRate} style={{ ...secondaryBtnStyle(loadingRate), background: '#F59E0B', color: '#050D1B', border: 'none', height: '40px' }}>
            <RefreshCw size={14} className={loadingRate ? 'animate-spin' : ''} /> Refresh Rate
          </button>
        </div>
      </div>

      {errorBox && (
        <div style={errorBannerStyle}>
          <AlertCircle size={18} style={{ color: '#FF4D4D', flexShrink: 0, marginTop: '2px' }} />
          <div>
            <div style={{ fontWeight: '800', color: '#FFFFFF' }}>{errorBox.message}</div>
            {errorBox.detectedIp && <div style={{ fontSize: '12px', marginTop: '4px' }}>Detected IP: <code style={{ color: '#00D5FF' }}>{errorBox.detectedIp}</code></div>}
          </div>
        </div>
      )}

      {successBox && (
        <div style={successBannerStyle}>
          <CheckCircle2 size={20} style={{ color: '#00E599', flexShrink: 0 }} />
          <div style={{ fontWeight: '700', color: '#FFFFFF' }}>{successBox}</div>
        </div>
      )}

      {!dgAccount?.customer_id ? (
        <form onSubmit={handleRegister} style={cardStyle}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#FFFFFF', fontSize: '15px', fontWeight: '800' }}>
            <ShieldCheck size={17} style={{ color: '#FBBF24' }} />
            <span>Activate Digital Gold Account (One-Time KYC)</span>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '12px' }}>
            <div><label style={labelStyle}>Full Name</label><input value={regForm.customerName} onChange={(e) => setRegForm({ ...regForm, customerName: e.target.value })} placeholder="Full Name" style={inputStyle} required /></div>
            <div><label style={labelStyle}>PAN Number</label><input value={regForm.customerPan} maxLength={10} onChange={(e) => setRegForm({ ...regForm, customerPan: e.target.value.toUpperCase() })} placeholder="ABCDE1234F" style={{ ...inputStyle, textTransform: 'uppercase', fontFamily: 'monospace' }} required /></div>
            <div><label style={labelStyle}>Aadhaar Number</label><input value={regForm.customerAadhaar} maxLength={12} onChange={(e) => setRegForm({ ...regForm, customerAadhaar: e.target.value.replace(/\D/g, '') })} placeholder="12-digit Aadhaar" style={{ ...inputStyle, fontFamily: 'monospace' }} required /></div>
            <div><label style={labelStyle}>Mobile Number</label><input value={regForm.customerMobile} maxLength={10} onChange={(e) => setRegForm({ ...regForm, customerMobile: e.target.value.replace(/\D/g, '') })} placeholder="10-digit Mobile" style={inputStyle} required /></div>
            <div><label style={labelStyle}>Email</label><input type="email" value={regForm.customerEmail} onChange={(e) => setRegForm({ ...regForm, customerEmail: e.target.value })} placeholder="Email" style={inputStyle} required /></div>
            <div><label style={labelStyle}>Address</label><input value={regForm.customerAddress} onChange={(e) => setRegForm({ ...regForm, customerAddress: e.target.value })} placeholder="City, State" style={inputStyle} required /></div>
          </div>
          <button type="submit" disabled={registering} style={{ ...primaryBtnStyle(registering), width: 'auto', alignSelf: 'flex-start', padding: '0 24px', background: '#F59E0B', color: '#050D1B' }}>
            {registering ? 'Registering...' : 'Create Digital Gold Account'}
          </button>
        </form>
      ) : (
        <div style={{ ...cardStyle, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '14px' }}>
          <div style={subCardStyle}><div style={labelStyle}>Gold Customer ID</div><div style={{ fontFamily: 'monospace', fontWeight: '800', color: '#FFFFFF' }}>{dgAccount.customer_id}</div></div>
          <div style={subCardStyle}><div style={labelStyle}>24K Gold Balance</div><div style={{ fontSize: '18px', fontWeight: '900', color: '#FBBF24' }}>{providerProfile?.goldBalance ?? '—'} g</div></div>
          <div style={subCardStyle}><div style={labelStyle}>Silver Balance</div><div style={{ fontSize: '18px', fontWeight: '900', color: '#E2E8F0' }}>{providerProfile?.silverBalance ?? '—'} g</div></div>
          <div style={subCardStyle}><div style={labelStyle}>Linked Payout Bank</div><div style={{ fontFamily: 'monospace', fontWeight: '700', color: '#00E599', fontSize: '12.5px' }}>{dgAccount.bank_id ? `${dgAccount.bank_account_masked} (${dgAccount.bank_ifsc})` : 'Not Linked'}</div></div>
        </div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '20px', alignItems: 'start' }}>
        <form onSubmit={handleBuyGold} style={cardStyle}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#FFFFFF', fontSize: '15px', fontWeight: '800' }}>
            <TrendingUp size={17} style={{ color: '#FBBF24' }} />
            <span>Buy 24K Digital Gold</span>
          </div>

          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
            <input type="number" min={10} value={buyAmount} onChange={(e) => setBuyAmount(e.target.value)} placeholder="Amount in ₹" style={{ ...inputStyle, flex: '1 1 160px', fontWeight: '800' }} required />
            <button type="button" onClick={handleCalculateBuy} style={{ ...secondaryBtnStyle(false), height: '42px', color: '#FBBF24' }}>
              <Calculator size={14} /> Calculate Grams
            </button>
          </div>

          {buyCalc?.rates && (
            <div style={{ background: 'rgba(245, 158, 11, 0.1)', border: '1px solid rgba(245, 158, 11, 0.35)', borderRadius: '10px', padding: '12px', fontSize: '12.5px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}><span style={{ color: '#A9BDD7' }}>Gold Value (excl. GST):</span><strong style={{ color: '#FFFFFF' }}>{formatINR(buyCalc.rates.net_payment)}</strong></div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}><span style={{ color: '#A9BDD7' }}>GST ({liveRate?.tax ?? 3}%):</span><strong style={{ color: '#FFFFFF' }}>{formatINR(buyCalc.rates.total_gst)}</strong></div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}><span style={{ color: '#A9BDD7' }}>Estimated Weight:</span><strong style={{ color: '#FBBF24' }}>{buyCalc.rates.final_weight_gram} g</strong></div>
            </div>
          )}

          <div>
            <label style={labelStyle}>Wallet MPIN</label>
            <input type="password" maxLength={6} value={buyMpin} onChange={(e) => setBuyMpin(e.target.value.replace(/\D/g, ''))} placeholder="4-6 digit MPIN" style={inputStyle} required />
          </div>

          <button type="submit" disabled={buying || !dgAccount?.customer_id} style={{ ...primaryBtnStyle(buying || !dgAccount?.customer_id), background: 'linear-gradient(135deg, #F59E0B, #EAB308)', color: '#050D1B' }}>
            {buying ? 'Purchasing Gold...' : `Buy ${formatINR(buyAmount)} Digital Gold`}
          </button>
        </form>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <form onSubmit={handleAddBank} style={cardStyle}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#FFFFFF', fontSize: '15px', fontWeight: '800' }}>
              <Landmark size={17} style={{ color: '#00D5FF' }} />
              <span>Link Bank Account for Gold Payout</span>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '10px' }}>
              <input value={bankForm.bankAccount} onChange={(e) => setBankForm({ ...bankForm, bankAccount: e.target.value.replace(/\D/g, '') })} placeholder="Bank Account Number" style={{ ...inputStyle, fontFamily: 'monospace' }} required />
              <input value={bankForm.bankIfsc} maxLength={11} onChange={(e) => setBankForm({ ...bankForm, bankIfsc: e.target.value.toUpperCase() })} placeholder="IFSC Code" style={{ ...inputStyle, fontFamily: 'monospace', textTransform: 'uppercase' }} required />
            </div>
            <button type="submit" disabled={linkingBank || !dgAccount?.customer_id} style={{ ...primaryBtnStyle(linkingBank || !dgAccount?.customer_id), width: 'auto', alignSelf: 'flex-start', padding: '0 20px' }}>
              {linkingBank ? 'Linking Bank...' : 'Save Gold Redemption Bank'}
            </button>
          </form>

          <form onSubmit={handleSellGold} style={cardStyle}>
            <div style={{ color: '#FFFFFF', fontSize: '15px', fontWeight: '800' }}>Sell 24K Gold to Linked Bank</div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '10px' }}>
              <input type="number" step="0.0001" min="0.0001" value={sellQuantity} onChange={(e) => setSellQuantity(e.target.value)} placeholder="Grams (e.g. 0.5000)" style={{ ...inputStyle, fontFamily: 'monospace' }} required />
              <input type="password" maxLength={6} value={sellMpin} onChange={(e) => setSellMpin(e.target.value.replace(/\D/g, ''))} placeholder="Wallet MPIN" style={inputStyle} required />
            </div>
            <button type="submit" disabled={selling || !dgAccount?.bank_id} style={emeraldBtnStyle(selling || !dgAccount?.bank_id)}>
              {selling ? 'Processing Sale...' : 'Sell Gold & Payout to Bank'}
            </button>
          </form>
        </div>
      </div>

      {/* History */}
      <div style={cardStyle}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#FFFFFF', fontSize: '15px', fontWeight: '800' }}>
            <History size={17} style={{ color: '#FBBF24' }} />
            <span>Digital Gold Transactions</span>
          </div>
          <button type="button" onClick={loadAccountData} style={secondaryBtnStyle(false)}>
            <RefreshCw size={13} /> Refresh
          </button>
        </div>
        {orders.length === 0 ? (
          <div style={{ ...subCardStyle, textAlign: 'center', color: '#6B87A8', fontSize: '13px', padding: '24px' }}>
            No Digital Gold transactions yet.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {orders.map((o) => (
              <div key={o.id} style={{ ...subCardStyle, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                <div style={{ fontSize: '13px' }}>
                  <span style={{ ...statusBadgeStyle(o.order_type === 'BUY' ? 'pending' : 'success'), marginRight: '8px' }}>{o.order_type}</span>
                  <strong style={{ color: '#FFFFFF' }}>{o.quantity_grams || '—'} g</strong>
                  <span style={{ fontFamily: 'monospace', color: '#6B87A8', marginLeft: '10px' }}>Ref: {o.agent_id}</span>
                  {o.utr && <span style={{ color: '#00E599', marginLeft: '10px', fontFamily: 'monospace' }}>| Bank UTR: {o.utr}</span>}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <strong style={{ color: '#FFFFFF' }}>{formatINR(o.amount)}</strong>
                  <span style={statusBadgeStyle(o.status)}>{o.status}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
