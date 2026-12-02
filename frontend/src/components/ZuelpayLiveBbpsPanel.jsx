import React, { useState, useEffect } from 'react';
import billService from '../services/billService';
import {
  ZapIcon,
  RefreshCwIcon,
  CheckCircleIcon,
  AlertCircleIcon,
  SearchIcon,
  ShieldCheckIcon
} from './Icons';

export default function ZuelpayLiveBbpsPanel({ walletBalance = 0, onWalletUpdated }) {
  const [categories, setCategories] = useState([]);
  const [selectedType, setSelectedType] = useState('ELECTRICITY');
  const [billers, setBillers] = useState([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedBiller, setSelectedBiller] = useState(null);

  // Dynamic parameter inputs mapped from biller.fields
  const [fieldValues, setFieldValues] = useState({});
  const [fetchedBill, setFetchedBill] = useState(null);
  const [payAmount, setPayAmount] = useState('');
  const [mpin, setMpin] = useState('');

  const [loadingCats, setLoadingCats] = useState(true);
  const [loadingBillers, setLoadingBillers] = useState(false);
  const [fetchingBill, setFetchingBill] = useState(false);
  const [paying, setPaying] = useState(false);
  const [errorBox, setErrorBox] = useState(null);
  const [payResult, setPayResult] = useState(null);

  const loadCategories = async () => {
    setLoadingCats(true);
    setErrorBox(null);
    try {
      const res = await billService.getZuelpayCategories();
      if (res?.success && Array.isArray(res.data)) {
        setCategories(res.data);
        if (res.data.length > 0 && !res.data.find((c) => c.type === selectedType)) {
          setSelectedType(res.data[0].type);
        }
      } else {
        setErrorBox({ code: res?.code, detectedIp: res?.detectedIp, message: res?.message || 'Unable to load ZuelPay BBPS categories.' });
      }
    } catch (err) {
      const d = err?.response?.data || {};
      setErrorBox({ code: d.code, detectedIp: d.detectedIp, message: d.message || err?.message || 'Failed to fetch ZuelPay BBPS categories.' });
    } finally {
      setLoadingCats(false);
    }
  };

  useEffect(() => {
    loadCategories();
  }, []);

  const loadBillers = async (type) => {
    if (!type) return;
    setLoadingBillers(true);
    setSelectedBiller(null);
    setFetchedBill(null);
    setPayResult(null);
    try {
      const res = await billService.getZuelpayBillers(type);
      if (res?.success && Array.isArray(res.data)) {
        setBillers(res.data);
      } else {
        setBillers([]);
        setErrorBox({ code: res?.code, detectedIp: res?.detectedIp, message: res?.message || 'Unable to fetch billers.' });
      }
    } catch (err) {
      const d = err?.response?.data || {};
      setBillers([]);
      setErrorBox({ code: d.code, detectedIp: d.detectedIp, message: d.message || err?.message || 'Failed to load ZuelPay biller list.' });
    } finally {
      setLoadingBillers(false);
    }
  };

  useEffect(() => {
    if (selectedType) loadBillers(selectedType);
  }, [selectedType]);

  const buildParamPayload = () => {
    const fields = Array.isArray(selectedBiller?.fields) ? selectedBiller.fields : [];
    if (fields.length === 0) {
      return { paramPrimary: fieldValues.paramPrimary || '' };
    }
    const sorted = [...fields].sort((a, b) => Number(a.sequence || 1) - Number(b.sequence || 1));
    const primaryField = sorted.find((f) => f.isPrimary) || sorted[0];
    const others = sorted.filter((f) => f !== primaryField);
    return {
      paramPrimary: String(fieldValues[primaryField?.name || 'primary'] || '').trim(),
      optional1: String(fieldValues[others[0]?.name] || '').trim(),
      optional2: String(fieldValues[others[1]?.name] || '').trim(),
      optional3: String(fieldValues[others[2]?.name] || '').trim(),
      optional4: String(fieldValues[others[3]?.name] || '').trim(),
      optional5: String(fieldValues[others[4]?.name] || '').trim()
    };
  };

  const handleFetchBill = async (e) => {
    e.preventDefault();
    if (!selectedBiller || fetchingBill) return;
    setErrorBox(null);
    setPayResult(null);
    const params = buildParamPayload();
    if (!params.paramPrimary) {
      setErrorBox({ message: 'Please enter the primary consumer/customer number.' });
      return;
    }

    setFetchingBill(true);
    try {
      const res = await billService.fetchZuelpayBill({
        code: selectedBiller.code,
        ...params
      });
      if (res?.success && res?.data) {
        setFetchedBill(res.data);
        if (res.data.billAmount > 0) setPayAmount(String(res.data.billAmount));
      } else {
        setErrorBox({ code: res?.code, detectedIp: res?.detectedIp, message: res?.message || 'Unable to fetch bill.' });
      }
    } catch (err) {
      const d = err?.response?.data || {};
      setErrorBox({ code: d.code, detectedIp: d.detectedIp, message: d.message || err?.message || 'Failed to fetch bill from ZuelPay.' });
    } finally {
      setFetchingBill(false);
    }
  };

  const handlePayBill = async (e) => {
    e.preventDefault();
    if (!selectedBiller || paying) return;
    setErrorBox(null);
    const params = buildParamPayload();
    const amt = parseFloat(payAmount);
    if (!amt || amt < 1) {
      setErrorBox({ message: 'Please enter a valid payment amount.' });
      return;
    }
    if (!/^\d{4}$/.test(mpin)) {
      setErrorBox({ message: 'Please enter your 4-digit ApnaPay Payment MPIN.' });
      return;
    }

    setPaying(true);
    try {
      const res = await billService.payZuelpayBill({
        code: selectedBiller.code,
        billerName: selectedBiller.service,
        categoryType: selectedType,
        ...params,
        amount: amt,
        mpin,
        idempotencyKey: `ZPB-${Date.now()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`
      });
      setPayResult(res?.data || { status: 'SUCCESS', message: res?.message });
      setMpin('');
      if (onWalletUpdated) onWalletUpdated();
    } catch (err) {
      const d = err?.response?.data || {};
      setErrorBox({
        code: d.code,
        detectedIp: d.detectedIp,
        message: `${d.message || err?.message || 'Bill payment failed.'}${d.refunded ? ' Amount auto-refunded to Wallet.' : ''}`
      });
      if (onWalletUpdated) onWalletUpdated();
    } finally {
      setPaying(false);
    }
  };

  const filteredBillers = billers.filter((b) => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      String(b.service || '').toLowerCase().includes(q) ||
      String(b.code || '').toLowerCase().includes(q) ||
      String(b.state || '').toLowerCase().includes(q)
    );
  });

  const sortedFields = selectedBiller?.fields
    ? [...selectedBiller.fields].sort((a, b) => Number(a.sequence || 1) - Number(b.sequence || 1))
    : [{ name: 'Customer / Consumer Number', isPrimary: true, msg: 'Enter Consumer Number', sequence: 1 }];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '18px' }}>
      <div
        style={{
          background: 'linear-gradient(135deg, #071E3D 0%, #0B1B32 100%)',
          border: '1px solid rgba(0, 213, 255, 0.28)',
          borderRadius: '16px',
          padding: '18px 20px',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '12px'
        }}
      >
        <div>
          <span style={{ fontSize: '11px', fontWeight: '800', color: '#00D5FF', textTransform: 'uppercase' }}>
            ZuelPay Live BBPS Gateway
          </span>
          <h3 style={{ margin: '2px 0 0', fontSize: '18px', fontWeight: '900', color: '#FFFFFF' }}>
            Live Utility Bill Categories, Fetch &amp; Payment
          </h3>
          <p style={{ margin: '2px 0 0', fontSize: '12.5px', color: '#A9BDD7' }}>
            Wallet Balance: <strong style={{ color: '#00E599' }}>₹{Number(walletBalance || 0).toLocaleString('en-IN', { minimumFractionDigits: 2 })}</strong>
          </p>
        </div>
        <button
          type="button"
          onClick={loadCategories}
          disabled={loadingCats}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: '6px',
            background: '#071426',
            border: '1px solid #17385D',
            color: '#00D5FF',
            padding: '8px 14px',
            borderRadius: '10px',
            fontSize: '12.5px',
            fontWeight: '700',
            cursor: 'pointer'
          }}
        >
          <RefreshCwIcon size={14} className={loadingCats ? 'spin' : ''} /> Reload Categories
        </button>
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

      {/* Categories strip */}
      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
        {(categories.length > 0
          ? categories
          : [
              { type: 'ELECTRICITY', name: 'Electricity' },
              { type: 'GAS', name: 'Piped Gas Bill' },
              { type: 'WATER', name: 'Water' },
              { type: 'POSTPAID', name: 'Mobile (Postpaid)' },
              { type: 'BROADBAND', name: 'Broadband' },
              { type: 'CABLE', name: 'Cable TV' },
              { type: 'FASTAG', name: 'FASTag' }
            ]
        ).map((cat) => {
          const active = selectedType === cat.type;
          return (
            <button
              key={cat.type}
              type="button"
              onClick={() => setSelectedType(cat.type)}
              style={{
                padding: '8px 14px',
                borderRadius: '999px',
                border: active ? '1px solid #00D5FF' : '1px solid #17385D',
                background: active ? 'linear-gradient(90deg, #087BFF, #00A8FF)' : '#0B1B32',
                color: '#FFFFFF',
                fontSize: '12.5px',
                fontWeight: '700',
                cursor: 'pointer'
              }}
            >
              {cat.name || cat.type}
            </button>
          );
        })}
      </div>

      {/* Biller Selection & Fetch/Pay Grid */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '18px' }}>
        {/* Left: Biller List */}
        <div style={{ background: '#0B1B32', border: '1px solid #17385D', borderRadius: '14px', padding: '16px' }}>
          <div style={{ position: 'relative', marginBottom: '12px' }}>
            <SearchIcon size={15} style={{ position: 'absolute', left: '12px', top: '13px', color: '#64748B' }} />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={`Search ${selectedType} billers...`}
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

          {loadingBillers ? (
            <div style={{ padding: '24px', textAlign: 'center', color: '#94A3B8', fontSize: '13px' }}>
              Loading live {selectedType} billers from ZuelPay...
            </div>
          ) : filteredBillers.length === 0 ? (
            <div style={{ padding: '24px', textAlign: 'center', color: '#94A3B8', fontSize: '13px' }}>
              No live billers loaded for {selectedType}. Ensure your backend IP is whitelisted in ZuelPay.
            </div>
          ) : (
            <div style={{ maxHeight: '380px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {filteredBillers.slice(0, 80).map((b) => {
                const isSelected = selectedBiller?.code === b.code;
                return (
                  <button
                    key={b.code}
                    type="button"
                    onClick={() => {
                      setSelectedBiller(b);
                      setFieldValues({});
                      setFetchedBill(null);
                      setPayAmount('');
                      setPayResult(null);
                      setErrorBox(null);
                    }}
                    style={{
                      textAlign: 'left',
                      background: isSelected ? 'rgba(0, 213, 255, 0.14)' : '#071426',
                      border: `1px solid ${isSelected ? '#00D5FF' : '#17385D'}`,
                      borderRadius: '10px',
                      padding: '10px 12px',
                      cursor: 'pointer'
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                      <strong style={{ color: '#FFFFFF', fontSize: '13px' }}>{b.service}</strong>
                      <code style={{ fontSize: '11px', color: '#00D5FF' }}>{b.code}</code>
                    </div>
                    <div style={{ fontSize: '11px', color: '#94A3B8', marginTop: '3px' }}>
                      {b.state || 'National'} • Fetch: {b.bill_fetch === 'Y' ? 'Yes' : 'Direct'} • ₹{b.mina || 1}–₹{b.maxa || 199999}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Right: Fetch & Pay Form */}
        <div style={{ background: '#0B1B32', border: '1px solid #17385D', borderRadius: '14px', padding: '18px' }}>
          {!selectedBiller ? (
            <div style={{ padding: '40px 16px', textAlign: 'center', color: '#94A3B8', fontSize: '13.5px' }}>
              Select a biller from the list to enter consumer parameters, fetch live BBPS bill, and pay.
            </div>
          ) : payResult ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', textAlign: 'center' }}>
              <CheckCircleIcon size={40} style={{ color: payResult.status === 'PENDING' ? '#F59E0B' : '#00E599', margin: '0 auto' }} />
              <h4 style={{ margin: 0, fontSize: '18px', color: '#FFFFFF' }}>
                {payResult.status === 'PENDING' ? 'Bill Payment Queued' : 'Bill Paid Successfully!'}
              </h4>
              <div style={{ fontSize: '13px', color: '#A9BDD7' }}>{payResult.message}</div>
              <div style={{ background: '#071426', border: '1px solid #17385D', borderRadius: '10px', padding: '12px', fontSize: '12.5px', textAlign: 'left', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                <div>Biller: <strong style={{ color: '#FFFFFF' }}>{payResult.billerName}</strong></div>
                <div>Amount: <strong style={{ color: '#00E599' }}>₹{Number(payResult.amount || 0).toFixed(2)}</strong></div>
                <div>Agent ID: <code style={{ color: '#00D5FF' }}>{payResult.agentId}</code></div>
                {payResult.tlid && <div>ZuelPay TLID: <code style={{ color: '#FFFFFF' }}>{payResult.tlid}</code></div>}
                {payResult.utr && <div>Operator UTR: <code style={{ color: '#00E599' }}>{payResult.utr}</code></div>}
              </div>
              <button
                type="button"
                onClick={() => {
                  setPayResult(null);
                  setFetchedBill(null);
                  setPayAmount('');
                }}
                className="auth-button"
                style={{ width: '100%', height: '42px', margin: 0 }}
              >
                Pay Another Bill
              </button>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div>
                <span style={{ fontSize: '11px', fontWeight: '800', color: '#00D5FF' }}>{selectedBiller.code}</span>
                <h4 style={{ margin: '2px 0 0', fontSize: '16px', fontWeight: '800', color: '#FFFFFF' }}>{selectedBiller.service}</h4>
              </div>

              <form onSubmit={selectedBiller.bill_fetch === 'Y' && !fetchedBill ? handleFetchBill : handlePayBill} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                {sortedFields.map((f) => {
                  const fname = f.name || 'primary';
                  return (
                    <div key={fname}>
                      <label style={{ display: 'block', fontSize: '12px', fontWeight: '700', color: '#A9BDD7', marginBottom: '5px' }}>
                        {fname} {!f.isOptional && '*'}
                      </label>
                      <input
                        type="text"
                        value={fieldValues[fname] || ''}
                        onChange={(e) => setFieldValues((prev) => ({ ...prev, [fname]: e.target.value }))}
                        placeholder={f.msg || `Enter ${fname}`}
                        required={!f.isOptional}
                        style={{
                          width: '100%',
                          height: '42px',
                          background: '#071426',
                          border: '1px solid #17385D',
                          borderRadius: '10px',
                          padding: '0 12px',
                          color: '#FFFFFF',
                          fontSize: '13px',
                          boxSizing: 'border-box'
                        }}
                      />
                    </div>
                  );
                })}

                {fetchedBill && Array.isArray(fetchedBill.fetchData) && (
                  <div style={{ background: '#071426', border: '1px solid #00E599', borderRadius: '10px', padding: '12px', fontSize: '12.5px' }}>
                    <div style={{ fontWeight: '800', color: '#00E599', marginBottom: '6px' }}>
                      Fetched Bill Amount: ₹{Number(fetchedBill.billAmount || 0).toFixed(2)}
                    </div>
                    {fetchedBill.fetchData.map((row, idx) => (
                      <div key={idx} style={{ display: 'flex', justifyContent: 'space-between', padding: '3px 0', color: '#CBD5E1' }}>
                        <span>{row.label}</span>
                        <strong style={{ color: '#FFFFFF' }}>{row.value}</strong>
                      </div>
                    ))}
                  </div>
                )}

                {(selectedBiller.bill_fetch !== 'Y' || fetchedBill) && (
                  <>
                    <div>
                      <label style={{ display: 'block', fontSize: '12px', fontWeight: '700', color: '#A9BDD7', marginBottom: '5px' }}>
                        Payable Amount (₹) *
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min={selectedBiller.mina || 1}
                        max={selectedBiller.maxa || 500000}
                        value={payAmount}
                        onChange={(e) => setPayAmount(e.target.value)}
                        readOnly={Boolean(fetchedBill && selectedBiller.isPartialPay === 'N' && fetchedBill.billAmount > 0)}
                        placeholder="Enter amount"
                        required
                        style={{
                          width: '100%',
                          height: '42px',
                          background: '#071426',
                          border: '1px solid #17385D',
                          borderRadius: '10px',
                          padding: '0 12px',
                          color: '#FFFFFF',
                          fontSize: '14px',
                          fontWeight: '700',
                          boxSizing: 'border-box'
                        }}
                      />
                    </div>

                    <div>
                      <label style={{ display: 'block', fontSize: '12px', fontWeight: '700', color: '#A9BDD7', marginBottom: '5px' }}>
                        4-Digit Payment MPIN *
                      </label>
                      <input
                        type="password"
                        maxLength={4}
                        inputMode="numeric"
                        value={mpin}
                        onChange={(e) => setMpin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                        placeholder="••••"
                        required
                        style={{
                          width: '100%',
                          height: '42px',
                          background: '#071426',
                          border: '1px solid #17385D',
                          borderRadius: '10px',
                          padding: '0 12px',
                          color: '#FFFFFF',
                          fontSize: '18px',
                          letterSpacing: '0.35em',
                          textAlign: 'center',
                          boxSizing: 'border-box'
                        }}
                      />
                    </div>
                  </>
                )}

                {selectedBiller.bill_fetch === 'Y' && !fetchedBill ? (
                  <button
                    type="submit"
                    disabled={fetchingBill}
                    className="auth-button"
                    style={{ width: '100%', height: '44px', margin: 0 }}
                  >
                    {fetchingBill ? 'Fetching Live Bill...' : 'Fetch Bill Details'}
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={paying}
                    className="auth-button"
                    style={{ width: '100%', height: '44px', margin: 0 }}
                  >
                    {paying ? 'Processing BBPS Payment...' : `Confirm & Pay ₹${payAmount || 0}`}
                  </button>
                )}
              </form>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
