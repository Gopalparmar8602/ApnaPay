import React, { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../../context/AuthContext';
import giftCardService from '../../services/giftCardService';
import walletService from '../../services/walletService';
import {
  GiftIcon,
  SearchIcon,
  RefreshCwIcon,
  CheckCircleIcon,
  AlertCircleIcon,
  WalletIcon,
  CopyIcon,
  CheckIcon
} from '../../components/Icons';

const formatINR = (val) => {
  const n = Number(val || 0);
  return `₹${n.toLocaleString('en-IN')}`;
};

export default function CustomerGiftCardsPage() {
  const { user } = useAuth();
  const [activeTab, setActiveTab] = useState('browse'); // 'browse' | 'orders'

  const [categories, setCategories] = useState(['ALL', 'Grocery', 'Shopping', 'Clothing', 'Food', 'Electronics']);
  const [selectedCategory, setSelectedCategory] = useState('ALL');
  const [brands, setBrands] = useState([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedBrand, setSelectedBrand] = useState(null);

  const [amount, setAmount] = useState('');
  const [receiverName, setReceiverName] = useState('');
  const [receiverEmail, setReceiverEmail] = useState('');
  const [receiverMobile, setReceiverMobile] = useState('');
  const [giftMessage, setGiftMessage] = useState('');
  const [mpin, setMpin] = useState('');

  const [walletBalance, setWalletBalance] = useState(0);
  const [orders, setOrders] = useState([]);
  const [loadingBrands, setLoadingBrands] = useState(false);
  const [buying, setBuying] = useState(false);
  const [errorBox, setErrorBox] = useState(null);
  const [purchaseResult, setPurchaseResult] = useState(null);
  const [copiedCode, setCopiedCode] = useState('');

  const loadInitial = useCallback(async () => {
    walletService.getBalance()
      .then((r) => setWalletBalance(parseFloat(r?.data?.availableBalance ?? r?.data?.balance ?? 0) || 0))
      .catch(() => {});

    giftCardService.getCategories()
      .then((r) => {
        if (r?.success && Array.isArray(r.data) && r.data.length > 0) {
          setCategories(r.data);
        }
      })
      .catch(() => {});

    giftCardService.getOrders()
      .then((r) => {
        if (r?.success && Array.isArray(r.data)) setOrders(r.data);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    loadInitial();
    if (user) {
      setReceiverName((p) => p || user.fullName || user.full_name || '');
      setReceiverEmail((p) => p || user.email || '');
      setReceiverMobile((p) => p || String(user.phone || '').replace(/\D/g, '').slice(-10));
    }
  }, [loadInitial, user]);

  const loadBrands = async (catType) => {
    setLoadingBrands(true);
    setErrorBox(null);
    try {
      const res = await giftCardService.getBrands(catType || 'ALL');
      if (res?.success && Array.isArray(res.data)) {
        setBrands(res.data);
      } else {
        setBrands([]);
        setErrorBox({ code: res?.code, detectedIp: res?.detectedIp, message: res?.message || 'Unable to load Gift Card brands.' });
      }
    } catch (err) {
      const d = err?.response?.data || {};
      setBrands([]);
      setErrorBox({ code: d.code, detectedIp: d.detectedIp, message: d.message || err?.message || 'Unable to load Gift Card brands.' });
    } finally {
      setLoadingBrands(false);
    }
  };

  useEffect(() => {
    loadBrands(selectedCategory);
  }, [selectedCategory]);

  const handleCopy = (txt) => {
    if (!txt) return;
    navigator.clipboard?.writeText(String(txt));
    setCopiedCode(String(txt));
    setTimeout(() => setCopiedCode(''), 1800);
  };

  const handleBuy = async (e) => {
    e.preventDefault();
    if (!selectedBrand || buying) return;
    setErrorBox(null);
    const amt = parseFloat(amount);
    if (!amt || amt < 1) {
      setErrorBox({ message: 'Please enter or select a valid voucher amount.' });
      return;
    }
    if (!/^\d{4}$/.test(mpin)) {
      setErrorBox({ message: 'Please enter your 4-digit ApnaPay Payment MPIN.' });
      return;
    }

    setBuying(true);
    try {
      const res = await giftCardService.buyGiftCard({
        code: selectedBrand.code,
        brandName: selectedBrand.provider,
        amount: amt,
        receiverName: receiverName.trim(),
        receiverEmail: receiverEmail.trim(),
        receiverMobile: receiverMobile.replace(/\D/g, '').slice(-10),
        giftMessage: giftMessage.trim(),
        mpin,
        idempotencyKey: `ZPGC-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`
      });
      setPurchaseResult(res?.data || { status: 'SUCCESS', message: res?.message });
      setMpin('');
      loadInitial();
    } catch (err) {
      const d = err?.response?.data || {};
      setErrorBox({
        code: d.code,
        detectedIp: d.detectedIp,
        message: `${d.message || err?.message || 'Gift Card purchase failed.'}${d.refunded ? ' Amount auto-refunded to Wallet.' : ''}`
      });
      loadInitial();
    } finally {
      setBuying(false);
    }
  };

  const primaryField = selectedBrand?.detail?.primaryfields?.[0] || null;
  const isDropdownSlab = primaryField?.type === 'drop_down' && Array.isArray(primaryField?.values) && primaryField.values.length > 0;

  const filteredBrands = brands.filter((b) => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return String(b.provider || '').toLowerCase().includes(q) || String(b.code || '').toLowerCase().includes(q);
  });

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* Header Banner */}
      <div
        style={{
          background: 'linear-gradient(135deg, #071E3D 0%, #0B1B32 100%)',
          border: '1px solid rgba(0, 213, 255, 0.28)',
          borderRadius: '16px',
          padding: '20px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '14px'
        }}
      >
        <div>
          <span style={{ fontSize: '11px', fontWeight: '800', color: '#00D5FF', textTransform: 'uppercase' }}>
            ZuelPay Brand Vouchers &amp; E-Gift Cards
          </span>
          <h2 style={{ margin: '4px 0 0', fontSize: '22px', fontWeight: '900', color: '#FFFFFF' }}>
            Gift Cards &amp; Brand Vouchers
          </h2>
          <p style={{ margin: '4px 0 0', fontSize: '13px', color: '#A9BDD7' }}>
            Wallet Balance: <strong style={{ color: '#00E599' }}>₹{walletBalance.toLocaleString('en-IN', { minimumFractionDigits: 2 })}</strong>
          </p>
        </div>

        <div style={{ display: 'flex', gap: '8px' }}>
          <button
            type="button"
            onClick={() => setActiveTab('browse')}
            style={{
              padding: '9px 16px',
              borderRadius: '10px',
              border: activeTab === 'browse' ? '1px solid #00D5FF' : '1px solid #17385D',
              background: activeTab === 'browse' ? 'linear-gradient(135deg, #087BFF, #00A8FF)' : '#071426',
              color: '#FFFFFF',
              fontSize: '13px',
              fontWeight: '700',
              cursor: 'pointer'
            }}
          >
            Browse Brands
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('orders')}
            style={{
              padding: '9px 16px',
              borderRadius: '10px',
              border: activeTab === 'orders' ? '1px solid #00D5FF' : '1px solid #17385D',
              background: activeTab === 'orders' ? 'linear-gradient(135deg, #087BFF, #00A8FF)' : '#071426',
              color: '#FFFFFF',
              fontSize: '13px',
              fontWeight: '700',
              cursor: 'pointer'
            }}
          >
            My Vouchers ({orders.length})
          </button>
        </div>
      </div>

      {errorBox && (
        <div
          style={{
            background: 'rgba(251, 113, 133, 0.12)',
            border: '1px solid rgba(251, 113, 133, 0.35)',
            borderRadius: '12px',
            padding: '14px 16px',
            display: 'flex',
            gap: '10px',
            alignItems: 'flex-start'
          }}
        >
          <AlertCircleIcon size={18} style={{ color: '#FB7185', flexShrink: 0, marginTop: '2px' }} />
          <div style={{ fontSize: '13px', color: '#FCA5A5' }}>
            <div style={{ fontWeight: '800', color: '#FFFFFF' }}>{errorBox.message}</div>
            {errorBox.detectedIp && (
              <div style={{ fontSize: '12px', color: '#E2E8F0', marginTop: '4px' }}>
                Detected IP: <code style={{ color: '#00D5FF' }}>{errorBox.detectedIp}</code> — Whitelist this IP in ZuelPay Developer Settings.
              </div>
            )}
          </div>
        </div>
      )}

      {activeTab === 'browse' && (
        <>
          {/* Category Chips */}
          <div style={{ display: 'flex', gap: '8px', overflowX: 'auto', paddingBottom: '4px' }}>
            {categories.slice(0, 18).map((cat) => {
              const active = selectedCategory === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => {
                    setSelectedCategory(cat);
                    setSelectedBrand(null);
                    setPurchaseResult(null);
                  }}
                  style={{
                    padding: '7px 14px',
                    borderRadius: '999px',
                    border: active ? '1px solid #00D5FF' : '1px solid #17385D',
                    background: active ? 'rgba(0, 213, 255, 0.16)' : '#0B1B32',
                    color: active ? '#00D5FF' : '#A9BDD7',
                    fontSize: '12px',
                    fontWeight: '700',
                    whiteSpace: 'nowrap',
                    cursor: 'pointer'
                  }}
                >
                  {cat}
                </button>
              );
            })}
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '18px' }}>
            {/* Brand list */}
            <div style={{ background: '#0B1B32', border: '1px solid #17385D', borderRadius: '14px', padding: '16px' }}>
              <div style={{ position: 'relative', marginBottom: '12px' }}>
                <SearchIcon size={15} style={{ position: 'absolute', left: '12px', top: '13px', color: '#64748B' }} />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search Amazon, More, Flipkart brands..."
                  style={{
                    width: '100%',
                    height: '40px',
                    background: '#071426',
                    border: '1px solid #17385D',
                    borderRadius: '10px',
                    padding: '0 12px 0 36px',
                    color: '#FFFFFF',
                    fontSize: '13px',
                    boxSizing: 'border-box'
                  }}
                />
              </div>

              {loadingBrands ? (
                <div style={{ padding: '28px', textAlign: 'center', color: '#94A3B8', fontSize: '13px' }}>
                  Loading Gift Card brands from ZuelPay...
                </div>
              ) : filteredBrands.length === 0 ? (
                <div style={{ padding: '28px', textAlign: 'center', color: '#94A3B8', fontSize: '13px' }}>
                  No Gift Card brands returned for &quot;{selectedCategory}&quot;. Ensure ZuelPay IP whitelisting is enabled.
                </div>
              ) : (
                <div style={{ maxHeight: '420px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {filteredBrands.slice(0, 60).map((b) => {
                    const active = selectedBrand?.code === b.code;
                    return (
                      <button
                        key={b.code}
                        type="button"
                        onClick={() => {
                          setSelectedBrand(b);
                          setPurchaseResult(null);
                          setErrorBox(null);
                          const pf = b?.detail?.primaryfields?.[0];
                          if (pf?.type === 'drop_down' && Array.isArray(pf?.values) && pf.values[0]) {
                            setAmount(String(pf.values[0].id || pf.values[0].value || pf.values[0]));
                          } else {
                            setAmount(String(b?.detail?.minValue || '100'));
                          }
                        }}
                        style={{
                          textAlign: 'left',
                          background: active ? 'rgba(0, 213, 255, 0.14)' : '#071426',
                          border: `1px solid ${active ? '#00D5FF' : '#17385D'}`,
                          borderRadius: '10px',
                          padding: '12px',
                          cursor: 'pointer'
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <strong style={{ color: '#FFFFFF', fontSize: '13.5px' }}>{b.provider}</strong>
                          <code style={{ fontSize: '11px', color: '#00D5FF' }}>{b.code}</code>
                        </div>
                        <div style={{ fontSize: '11px', color: '#94A3B8', marginTop: '3px' }}>
                          ₹{b.detail?.minValue || 10} – ₹{b.detail?.maxValue || 10000} • {b.detail?.expiry || 'Instant E-Gift Card'}
                        </div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Buy Form / Result */}
            <div style={{ background: '#0B1B32', border: '1px solid #17385D', borderRadius: '14px', padding: '18px' }}>
              {!selectedBrand ? (
                <div style={{ padding: '48px 16px', textAlign: 'center', color: '#94A3B8', fontSize: '13.5px' }}>
                  Select a Gift Card brand on the left to view denominations and issue an instant digital voucher.
                </div>
              ) : purchaseResult ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', textAlign: 'center' }}>
                  <CheckCircleIcon size={40} style={{ color: purchaseResult.voucher ? '#00E599' : '#F59E0B', margin: '0 auto' }} />
                  <h3 style={{ margin: 0, color: '#FFFFFF' }}>{purchaseResult.biller} Voucher Issued</h3>
                  <div style={{ background: '#071426', border: '1px solid #17385D', borderRadius: '12px', padding: '14px', textAlign: 'left', fontSize: '13px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    <div>Amount: <strong style={{ color: '#00E599' }}>{formatINR(purchaseResult.amount)}</strong></div>
                    <div>Agent ID: <code style={{ color: '#00D5FF' }}>{purchaseResult.agentId}</code></div>
                    {purchaseResult.voucher?.card && (
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span>Card Number: <strong style={{ color: '#FFFFFF', fontFamily: 'monospace' }}>{purchaseResult.voucher.card}</strong></span>
                        <button type="button" onClick={() => handleCopy(purchaseResult.voucher.card)} style={{ background: 'none', border: 'none', color: '#00D5FF', cursor: 'pointer' }}>
                          {copiedCode === purchaseResult.voucher.card ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
                        </button>
                      </div>
                    )}
                    {purchaseResult.voucher?.pin && (
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span>Voucher PIN: <strong style={{ color: '#00E599', fontFamily: 'monospace' }}>{purchaseResult.voucher.pin}</strong></span>
                        <button type="button" onClick={() => handleCopy(purchaseResult.voucher.pin)} style={{ background: 'none', border: 'none', color: '#00D5FF', cursor: 'pointer' }}>
                          {copiedCode === purchaseResult.voucher.pin ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
                        </button>
                      </div>
                    )}
                    {purchaseResult.voucher?.exp && (
                      <div>Expires: <strong style={{ color: '#FFFFFF' }}>{String(purchaseResult.voucher.exp).slice(0, 10)}</strong></div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setPurchaseResult(null)}
                    className="auth-button"
                    style={{ width: '100%', height: '42px', margin: 0 }}
                  >
                    Buy Another Voucher
                  </button>
                </div>
              ) : (
                <form onSubmit={handleBuy} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  <div>
                    <span style={{ fontSize: '11px', fontWeight: '800', color: '#00D5FF' }}>{selectedBrand.code}</span>
                    <h3 style={{ margin: '2px 0 4px', fontSize: '18px', fontWeight: '900', color: '#FFFFFF' }}>{selectedBrand.provider}</h3>
                    {selectedBrand.detail?.short_description && (
                      <p style={{ margin: 0, fontSize: '12px', color: '#94A3B8', lineHeight: '1.4' }}>
                        {selectedBrand.detail.short_description}
                      </p>
                    )}
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: '700', color: '#A9BDD7', marginBottom: '5px' }}>
                      Voucher Amount (₹) *
                    </label>
                    {isDropdownSlab ? (
                      <select
                        value={amount}
                        onChange={(e) => setAmount(e.target.value)}
                        style={{ width: '100%', height: '42px', background: '#071426', border: '1px solid #17385D', borderRadius: '10px', padding: '0 12px', color: '#FFFFFF' }}
                      >
                        {primaryField.values.map((v, i) => {
                          const val = typeof v === 'object' ? (v.value || v.name || v.id) : v;
                          return <option key={i} value={val}>₹{val}</option>;
                        })}
                      </select>
                    ) : (
                      <input
                        type="number"
                        min={selectedBrand.detail?.minValue || 1}
                        max={selectedBrand.detail?.maxValue || 100000}
                        value={amount}
                        onChange={(e) => setAmount(e.target.value)}
                        required
                        style={{ width: '100%', height: '42px', background: '#071426', border: '1px solid #17385D', borderRadius: '10px', padding: '0 12px', color: '#FFFFFF', boxSizing: 'border-box' }}
                      />
                    )}
                  </div>

                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '10px' }}>
                    <div>
                      <label style={{ display: 'block', fontSize: '12px', fontWeight: '700', color: '#A9BDD7', marginBottom: '5px' }}>Receiver Name *</label>
                      <input type="text" value={receiverName} onChange={(e) => setReceiverName(e.target.value)} required style={{ width: '100%', height: '40px', background: '#071426', border: '1px solid #17385D', borderRadius: '10px', padding: '0 12px', color: '#FFFFFF', boxSizing: 'border-box' }} />
                    </div>
                    <div>
                      <label style={{ display: 'block', fontSize: '12px', fontWeight: '700', color: '#A9BDD7', marginBottom: '5px' }}>Receiver Mobile *</label>
                      <input type="tel" maxLength={10} value={receiverMobile} onChange={(e) => setReceiverMobile(e.target.value.replace(/\D/g, '').slice(0, 10))} required style={{ width: '100%', height: '40px', background: '#071426', border: '1px solid #17385D', borderRadius: '10px', padding: '0 12px', color: '#FFFFFF', boxSizing: 'border-box' }} />
                    </div>
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: '700', color: '#A9BDD7', marginBottom: '5px' }}>Receiver Email *</label>
                    <input type="email" value={receiverEmail} onChange={(e) => setReceiverEmail(e.target.value)} required style={{ width: '100%', height: '40px', background: '#071426', border: '1px solid #17385D', borderRadius: '10px', padding: '0 12px', color: '#FFFFFF', boxSizing: 'border-box' }} />
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: '700', color: '#A9BDD7', marginBottom: '5px' }}>Gift Message</label>
                    <input type="text" maxLength={200} value={giftMessage} onChange={(e) => setGiftMessage(e.target.value)} placeholder="Happy Birthday!" style={{ width: '100%', height: '40px', background: '#071426', border: '1px solid #17385D', borderRadius: '10px', padding: '0 12px', color: '#FFFFFF', boxSizing: 'border-box' }} />
                  </div>

                  <div>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: '700', color: '#A9BDD7', marginBottom: '5px' }}>4-Digit Payment MPIN *</label>
                    <input type="password" maxLength={4} inputMode="numeric" value={mpin} onChange={(e) => setMpin(e.target.value.replace(/\D/g, '').slice(0, 4))} placeholder="••••" required style={{ width: '100%', height: '42px', background: '#071426', border: '1px solid #17385D', borderRadius: '10px', padding: '0 12px', color: '#FFFFFF', textAlign: 'center', fontSize: '18px', letterSpacing: '0.35em', boxSizing: 'border-box' }} />
                  </div>

                  <button type="submit" disabled={buying} className="auth-button" style={{ width: '100%', height: '44px', margin: 0 }}>
                    {buying ? 'Issuing Gift Voucher...' : `Pay ${formatINR(amount)} & Issue Voucher`}
                  </button>
                </form>
              )}
            </div>
          </div>
        </>
      )}

      {activeTab === 'orders' && (
        <div style={{ background: '#0B1B32', border: '1px solid #17385D', borderRadius: '14px', padding: '18px' }}>
          <h3 style={{ margin: '0 0 14px', color: '#FFFFFF', fontSize: '17px' }}>Purchased Gift Vouchers</h3>
          {orders.length === 0 ? (
            <div style={{ padding: '28px', textAlign: 'center', color: '#94A3B8' }}>
              No Gift Card orders yet.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {orders.map((ord) => (
                <div key={ord.id} style={{ background: '#071426', border: '1px solid #17385D', borderRadius: '10px', padding: '12px', display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px' }}>
                  <div>
                    <strong style={{ color: '#FFFFFF' }}>{ord.brand_name || ord.brand_code}</strong> • <span style={{ color: '#00E599', fontWeight: '800' }}>{formatINR(ord.amount)}</span>
                    <div style={{ fontSize: '12px', color: '#94A3B8', marginTop: '2px' }}>
                      For: {ord.receiver_name} ({ord.receiver_email}) • Ref: {ord.agent_id}
                    </div>
                    {ord.voucher_card && (
                      <div style={{ fontSize: '12px', color: '#00D5FF', marginTop: '4px', fontFamily: 'monospace' }}>
                        Card: {ord.voucher_card} {ord.voucher_pin ? `| PIN: ${ord.voucher_pin}` : ''}
                      </div>
                    )}
                  </div>
                  <span style={{ alignSelf: 'center', fontSize: '11px', fontWeight: '800', padding: '3px 10px', borderRadius: '999px', background: ord.status === 'success' ? 'rgba(0, 229, 153, 0.14)' : 'rgba(251, 113, 133, 0.14)', color: ord.status === 'success' ? '#00E599' : '#FB7185', textTransform: 'uppercase' }}>
                    {ord.status}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
