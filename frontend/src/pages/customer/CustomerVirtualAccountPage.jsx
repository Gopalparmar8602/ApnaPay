import React, { useState, useEffect, useCallback } from 'react';
import virtualAccountService from '../../services/virtualAccountService';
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
  Landmark,
  QrCode,
  CheckCircle2,
  AlertCircle,
  Wallet,
  Copy,
  Check,
  ExternalLink,
  RefreshCw,
  ArrowDownLeft
} from 'lucide-react';

const formatINR = (val) => `₹${Number(val || 0).toLocaleString('en-IN')}`;

export default function CustomerVirtualAccountPage() {
  const [walletBalance, setWalletBalance] = useState(0);
  const [virtualAccount, setVirtualAccount] = useState(null);
  const [utrDeposits, setUtrDeposits] = useState([]);
  const [collectionOrders, setCollectionOrders] = useState([]);
  const [profile, setProfile] = useState({ name: '', mobile: '', email: '' });
  const [collectionAmount, setCollectionAmount] = useState('100');
  const [creatingUpiOrder, setCreatingUpiOrder] = useState(false);
  const [creatingUpiLink, setCreatingUpiLink] = useState(false);
  const [latestCollection, setLatestCollection] = useState(null);
  const [checkingColId, setCheckingColId] = useState('');
  const [loadingVa, setLoadingVa] = useState(false);
  const [loadingUpi, setLoadingUpi] = useState(false);

  const [utrForm, setUtrForm] = useState({ type: 'UPI', utr: '' });
  const [verifyingUtr, setVerifyingUtr] = useState(false);

  const [errorBox, setErrorBox] = useState(null);
  const [successBox, setSuccessBox] = useState(null);
  const [copiedKey, setCopiedKey] = useState('');

  const copyVal = (key, value) => {
    if (!value) return;
    navigator.clipboard?.writeText(String(value));
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(''), 1800);
  };

  const loadDetails = useCallback(async () => {
    walletService.getBalance()
      .then((r) => setWalletBalance(parseFloat(r?.data?.availableBalance ?? r?.data?.balance ?? 0) || 0))
      .catch(() => {});

    try {
      const res = await virtualAccountService.getMyDetails();
      if (res?.success && res.data) {
        setVirtualAccount(res.data.virtualAccount);
        setUtrDeposits(Array.isArray(res.data.utrDeposits) ? res.data.utrDeposits : []);
        setCollectionOrders(Array.isArray(res.data.collectionOrders) ? res.data.collectionOrders : []);
        if (res.data.prefill) {
          setProfile((p) => ({
            name: p.name || res.data.prefill.name || '',
            mobile: p.mobile || res.data.prefill.mobile || '',
            email: p.email || res.data.prefill.email || ''
          }));
        }
      }
    } catch {
      // ignore initial error
    }
  }, []);

  useEffect(() => {
    loadDetails();
  }, [loadDetails]);

  const handleCreateUpiCollectionOrder = async () => {
    setErrorBox(null);
    setSuccessBox(null);
    setCreatingUpiOrder(true);
    try {
      const res = await virtualAccountService.createUpiOrder({ ...profile, amount: Number(collectionAmount) });
      if (res?.success && res.data) {
        setLatestCollection({ kind: 'UPI_ORDER', ...res.data });
        setSuccessBox(`UPI Collection Order created (${res.data.merchantOrderId})!`);
        loadDetails();
      } else {
        setErrorBox({ code: res?.code, detectedIp: res?.detectedIp, message: res?.message });
      }
    } catch (err) {
      const d = err?.response?.data || {};
      setErrorBox({ code: d.code, detectedIp: d.detectedIp, message: d.message || 'UPI Collection order failed.' });
    } finally {
      setCreatingUpiOrder(false);
    }
  };

  const handleCreateUpiLink = async () => {
    setErrorBox(null);
    setSuccessBox(null);
    setCreatingUpiLink(true);
    try {
      const res = await virtualAccountService.createUpiIntentLink({ ...profile, amount: Number(collectionAmount) });
      if (res?.success && res.data) {
        setLatestCollection({ kind: 'UPI_LINK', ...res.data });
        setSuccessBox(`UPI Intent Payment Link created (${res.data.merchantOrderId})!`);
        loadDetails();
      } else {
        setErrorBox({ code: res?.code, detectedIp: res?.detectedIp, message: res?.message });
      }
    } catch (err) {
      const d = err?.response?.data || {};
      setErrorBox({ code: d.code, detectedIp: d.detectedIp, message: d.message || 'UPI Intent link failed.' });
    } finally {
      setCreatingUpiLink(false);
    }
  };

  const handleCheckCollectionStatus = async (order) => {
    const key = order.merchant_order_id || order.merchantOrderId || order.tlid;
    setCheckingColId(key || 'check');
    setErrorBox(null);
    setSuccessBox(null);
    try {
      const res = await virtualAccountService.checkCollectionStatus({
        tlid: order.tlid,
        order_id: order.provider_order_id || order.orderId,
        merchant_order_id: order.merchant_order_id || order.merchantOrderId
      });
      if (res?.success && res.data) {
        const d = res.data;
        if (d.creditedNow) {
          setSuccessBox(`Payment Verified (${d.status})! ${formatINR(d.amount)} credited to your wallet.`);
        } else {
          setSuccessBox(`Collection Status: ${d.status}${d.utr ? ` | UTR: ${d.utr}` : ''}`);
        }
        loadDetails();
      } else {
        setErrorBox({ code: res?.code, detectedIp: res?.detectedIp, message: res?.message });
      }
    } catch (err) {
      const d = err?.response?.data || {};
      setErrorBox({ code: d.code, detectedIp: d.detectedIp, message: d.message || 'Status lookup failed.' });
    } finally {
      setCheckingColId('');
    }
  };

  const handleGenerateBankAccount = async (e) => {
    e.preventDefault();
    setErrorBox(null);
    setSuccessBox(null);
    setLoadingVa(true);
    try {
      const res = await virtualAccountService.generateBankAccount(profile);
      if (res?.success) {
        setSuccessBox('Dedicated Virtual Bank Account generated and synced to your profile!');
        loadDetails();
      } else {
        setErrorBox({ code: res?.code, detectedIp: res?.detectedIp, message: res?.message || 'Unable to generate virtual account.' });
      }
    } catch (err) {
      const d = err?.response?.data || {};
      setErrorBox({ code: d.code, detectedIp: d.detectedIp, message: d.message || 'Virtual account request failed.' });
    } finally {
      setLoadingVa(false);
    }
  };

  const handleGenerateUpiDeeplink = async () => {
    setErrorBox(null);
    setSuccessBox(null);
    setLoadingUpi(true);
    try {
      const res = await virtualAccountService.createUpiDeeplink(profile);
      if (res?.success) {
        setSuccessBox('Virtual UPI Collection QR / Deeplink generated!');
        loadDetails();
      } else {
        setErrorBox({ code: res?.code, detectedIp: res?.detectedIp, message: res?.message || 'Unable to generate UPI deeplink.' });
      }
    } catch (err) {
      const d = err?.response?.data || {};
      setErrorBox({ code: d.code, detectedIp: d.detectedIp, message: d.message || 'UPI QR generation failed.' });
    } finally {
      setLoadingUpi(false);
    }
  };

  const handleVerifyUtr = async (e) => {
    e.preventDefault();
    setErrorBox(null);
    setSuccessBox(null);
    setVerifyingUtr(true);
    try {
      const res = await virtualAccountService.verifyUtr(utrForm);
      if (res?.success) {
        setSuccessBox(`${formatINR(res.data?.amount)} credited to your ApnaPay Wallet (UTR: ${res.data?.utr})!`);
        setUtrForm((p) => ({ ...p, utr: '' }));
        loadDetails();
      } else {
        setErrorBox({ code: res?.code, detectedIp: res?.detectedIp, message: res?.message || 'UTR verification failed.' });
      }
    } catch (err) {
      const d = err?.response?.data || {};
      setErrorBox({ code: d.code, detectedIp: d.detectedIp, message: d.message || 'UTR verification failed.' });
    } finally {
      setVerifyingUtr(false);
    }
  };

  return (
    <div style={pageStackStyle}>
      {/* Banner */}
      <div style={heroBannerStyle}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
          <div style={{ width: '48px', height: '48px', borderRadius: '12px', background: 'rgba(0, 229, 153, 0.14)', border: '1px solid rgba(0, 229, 153, 0.35)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#00E599' }}>
            <Landmark size={24} />
          </div>
          <div>
            <span style={{ fontSize: '11px', fontWeight: '800', color: '#00D5FF', textTransform: 'uppercase' }}>
              ZuelPay Virtual Account &amp; E-Collection
            </span>
            <h2 style={{ margin: '2px 0 0', fontSize: '21px', fontWeight: '900', color: '#FFFFFF' }}>
              Virtual Account &amp; UPI Collection
            </h2>
            <p style={{ margin: '2px 0 0', fontSize: '12.5px', color: '#A9BDD7' }}>
              Receive IMPS/NEFT/RTGS bank deposits or UPI collections and verify UTR to credit your wallet
            </p>
          </div>
        </div>
        <div style={walletPillStyle}>
          <Wallet size={16} style={{ color: '#00D5FF' }} />
          <span>Wallet Balance:</span>
          <strong style={{ color: '#00E599', fontSize: '14px' }}>{formatINR(walletBalance)}</strong>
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
          <CheckCircle2 size={20} style={{ color: '#00E599', flexShrink: 0 }} />
          <div style={{ fontWeight: '700', color: '#FFFFFF' }}>{successBox}</div>
        </div>
      )}

      {/* Holder Info + Actions */}
      <form onSubmit={handleGenerateBankAccount} style={cardStyle}>
        <div style={{ fontSize: '15px', fontWeight: '800', color: '#FFFFFF' }}>Virtual Account Holder Profile</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '12px' }}>
          <div><label style={labelStyle}>Full Name</label><input value={profile.name} onChange={(e) => setProfile({ ...profile, name: e.target.value })} placeholder="Full Name" style={inputStyle} required /></div>
          <div><label style={labelStyle}>10-Digit Mobile</label><input value={profile.mobile} maxLength={10} onChange={(e) => setProfile({ ...profile, mobile: e.target.value.replace(/\D/g, '') })} placeholder="10-digit Mobile" style={inputStyle} required /></div>
          <div><label style={labelStyle}>Email Address</label><input type="email" value={profile.email} onChange={(e) => setProfile({ ...profile, email: e.target.value })} placeholder="Email Address" style={inputStyle} required /></div>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px' }}>
          <button type="submit" disabled={loadingVa} style={{ ...primaryBtnStyle(loadingVa), width: 'auto', padding: '0 18px' }}>
            <Landmark size={15} /> {loadingVa ? 'Fetching Virtual Account...' : 'Create / Fetch Virtual Bank Account'}
          </button>
          <button type="button" onClick={handleGenerateUpiDeeplink} disabled={loadingUpi} style={{ ...emeraldBtnStyle(loadingUpi), width: 'auto', padding: '0 18px' }}>
            <QrCode size={15} /> {loadingUpi ? 'Generating UPI Link...' : 'Generate UPI Collection Deeplink'}
          </button>
        </div>
      </form>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '20px', alignItems: 'start' }}>
        {/* Virtual Bank Account Card */}
        <div style={cardStyle}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '15px', fontWeight: '800', color: '#FFFFFF' }}>
            <Landmark size={17} style={{ color: '#00D5FF' }} />
            <span>Dedicated Virtual Bank Details</span>
          </div>

          {virtualAccount?.account_number ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              {[
                { label: 'Bank Account Number', key: 'acc', val: virtualAccount.account_number },
                { label: 'IFSC Code', key: 'ifsc', val: virtualAccount.ifsc_code },
                { label: 'Bank Name', key: 'bank', val: virtualAccount.bank_name || 'Partner Settlement Bank' },
                { label: 'Collection Account Name', key: 'cname', val: virtualAccount.collection_name || 'E-COLLECTION' }
              ].map((item) => (
                <div key={item.key} style={{ ...subCardStyle, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px' }}>
                  <div>
                    <div style={{ fontSize: '11px', color: '#6B87A8' }}>{item.label}</div>
                    <div style={{ fontSize: '14px', fontWeight: '800', fontFamily: 'monospace', color: '#FFFFFF', marginTop: '2px' }}>{item.val}</div>
                  </div>
                  <button type="button" onClick={() => copyVal(item.key, item.val)} style={secondaryBtnStyle(false)}>
                    {copiedKey === item.key ? <Check size={14} /> : <Copy size={14} />}
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <div style={{ ...subCardStyle, color: '#6B87A8', fontSize: '13px', padding: '20px' }}>
              Click &quot;Create / Fetch Virtual Bank Account&quot; above to receive your dedicated NEFT/IMPS/RTGS collection account number.
            </div>
          )}

          {virtualAccount?.upi_deeplink && (
            <div style={{ background: 'rgba(0, 229, 153, 0.1)', border: '1px solid rgba(0, 229, 153, 0.35)', borderRadius: '12px', padding: '14px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <div style={{ fontSize: '12.5px', fontWeight: '800', color: '#00E599', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <QrCode size={14} /> Active UPI Collection Intent Link
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', background: '#050D1B', borderRadius: '8px', padding: '8px 10px', fontSize: '12px' }}>
                <span style={{ fontFamily: 'monospace', color: '#FFFFFF', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{virtualAccount.upi_deeplink}</span>
                <div style={{ display: 'flex', gap: '8px', flexShrink: 0 }}>
                  <button type="button" onClick={() => copyVal('upi', virtualAccount.upi_deeplink)} style={{ background: 'transparent', border: 'none', color: '#00D5FF', cursor: 'pointer' }}>
                    {copiedKey === 'upi' ? <Check size={14} /> : <Copy size={14} />}
                  </button>
                  <a href={virtualAccount.upi_deeplink} style={{ color: '#00E599' }}><ExternalLink size={14} /></a>
                </div>
              </div>
            </div>
          )}
        </div>

        {/* UTR Verification Form */}
        <form onSubmit={handleVerifyUtr} style={cardStyle}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '15px', fontWeight: '800', color: '#FFFFFF' }}>
            <ArrowDownLeft size={17} style={{ color: '#00E599' }} />
            <span>Verify UTR &amp; Credit Wallet</span>
          </div>
          <p style={{ margin: 0, fontSize: '12.5px', color: '#A9BDD7' }}>
            Already transferred funds to your Virtual Account or UPI QR? Submit the 12-digit UTR reference number below to credit your ApnaPay Wallet automatically.
          </p>

          <div>
            <label style={labelStyle}>Transfer Channel</label>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
              {['UPI', 'ACCOUNT'].map((ch) => {
                const active = utrForm.type === ch;
                return (
                  <button
                    key={ch}
                    type="button"
                    onClick={() => setUtrForm({ ...utrForm, type: ch })}
                    style={{
                      height: '40px',
                      borderRadius: '10px',
                      fontSize: '12.5px',
                      fontWeight: '700',
                      cursor: 'pointer',
                      border: `1px solid ${active ? '#00D5FF' : '#17385D'}`,
                      background: active ? 'rgba(0, 213, 255, 0.16)' : '#071426',
                      color: active ? '#00D5FF' : '#A9BDD7'
                    }}
                  >
                    {ch === 'UPI' ? 'UPI Collection QR' : 'Bank Account (IMPS/NEFT)'}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label style={labelStyle}>UTR / Bank Reference Number</label>
            <input value={utrForm.utr} onChange={(e) => setUtrForm({ ...utrForm, utr: e.target.value.trim() })} placeholder="e.g., 423519823412" style={{ ...inputStyle, fontFamily: 'monospace' }} required />
          </div>

          <button type="submit" disabled={verifyingUtr} style={emeraldBtnStyle(verifyingUtr)}>
            {verifyingUtr ? 'Verifying UTR with ZuelPay...' : 'Verify UTR & Credit Wallet'}
          </button>
        </form>
      </div>

      {/* UPI Collection Order & Intent Link */}
      <div style={cardStyle}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '12px' }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '15px', fontWeight: '800', color: '#FFFFFF' }}>
              <QrCode size={17} style={{ color: '#00D5FF' }} />
              <span>UPI Collection Order &amp; Payment Link</span>
            </div>
            <div style={{ fontSize: '12.5px', color: '#A9BDD7', marginTop: '2px' }}>
              Create a fixed-amount UPI Collection QR Order or shareable Payment Link and verify settlement to credit wallet
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <input
              type="number"
              min={1}
              max={100000}
              value={collectionAmount}
              onChange={(e) => setCollectionAmount(e.target.value)}
              placeholder="Amount ₹"
              style={{ ...inputStyle, width: '115px', height: '38px', fontWeight: '800' }}
            />
            <button type="button" onClick={handleCreateUpiCollectionOrder} disabled={creatingUpiOrder} style={{ ...primaryBtnStyle(creatingUpiOrder), width: 'auto', height: '38px', fontSize: '12.5px' }}>
              {creatingUpiOrder ? 'Creating...' : 'Create UPI Order'}
            </button>
            <button type="button" onClick={handleCreateUpiLink} disabled={creatingUpiLink} style={{ ...secondaryBtnStyle(creatingUpiLink), background: '#087BFF', color: '#FFFFFF', border: 'none' }}>
              {creatingUpiLink ? 'Creating...' : 'Create UPI Link'}
            </button>
          </div>
        </div>

        {latestCollection && (
          <div style={{ background: 'rgba(0, 213, 255, 0.1)', border: '1px solid rgba(0, 213, 255, 0.35)', borderRadius: '12px', padding: '14px', display: 'flex', flexDirection: 'column', gap: '8px', fontSize: '12.5px' }}>
            <strong style={{ color: '#00D5FF' }}>
              Latest {latestCollection.kind === 'UPI_ORDER' ? 'UPI Collection Order' : 'UPI Payment Link'} ({latestCollection.merchantOrderId})
            </strong>
            {latestCollection.deeplink && (
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', background: '#050D1B', borderRadius: '8px', padding: '8px 10px' }}>
                <span style={{ fontFamily: 'monospace', color: '#FFFFFF', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{latestCollection.deeplink}</span>
                <button type="button" onClick={() => copyVal('latest_dl', latestCollection.deeplink)} style={{ background: 'transparent', border: 'none', color: '#00D5FF', cursor: 'pointer' }}>
                  {copiedKey === 'latest_dl' ? <Check size={14} /> : <Copy size={14} />}
                </button>
              </div>
            )}
            {latestCollection.paymentLink && (
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', background: '#050D1B', borderRadius: '8px', padding: '8px 10px' }}>
                <span style={{ fontFamily: 'monospace', color: '#FFFFFF', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{latestCollection.paymentLink}</span>
                <div style={{ display: 'flex', gap: '8px', flexShrink: 0 }}>
                  <button type="button" onClick={() => copyVal('latest_pl', latestCollection.paymentLink)} style={{ background: 'transparent', border: 'none', color: '#00D5FF', cursor: 'pointer' }}>
                    {copiedKey === 'latest_pl' ? <Check size={14} /> : <Copy size={14} />}
                  </button>
                  <a href={latestCollection.paymentLink} target="_blank" rel="noreferrer" style={{ color: '#00E599' }}><ExternalLink size={14} /></a>
                </div>
              </div>
            )}
          </div>
        )}

        {collectionOrders.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {collectionOrders.map((co) => (
              <div key={co.id} style={{ ...subCardStyle, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap', fontSize: '12.5px' }}>
                <div>
                  <span style={{ ...statusBadgeStyle('pending'), marginRight: '8px' }}>{co.order_type}</span>
                  <span style={{ fontFamily: 'monospace', color: '#FFFFFF' }}>{co.merchant_order_id}</span>
                  {co.utr && <span style={{ color: '#00E599', marginLeft: '10px', fontFamily: 'monospace' }}>| UTR: {co.utr}</span>}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <strong style={{ color: '#FFFFFF' }}>{formatINR(co.amount)}</strong>
                  <span style={statusBadgeStyle(co.status)}>{co.status}</span>
                  {co.payment_link && (
                    <a href={co.payment_link} target="_blank" rel="noreferrer" style={{ color: '#00D5FF' }}><ExternalLink size={14} /></a>
                  )}
                  <button type="button" onClick={() => handleCheckCollectionStatus(co)} disabled={checkingColId === co.merchant_order_id} style={{ ...secondaryBtnStyle(false), height: '30px', padding: '0 10px', fontSize: '11.5px' }}>
                    {checkingColId === co.merchant_order_id ? 'Checking...' : 'Check & Credit'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Verified UTR Deposits */}
      <div style={cardStyle}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ fontSize: '15px', fontWeight: '800', color: '#FFFFFF' }}>Verified UTR Deposits</div>
          <button type="button" onClick={loadDetails} style={secondaryBtnStyle(false)}>
            <RefreshCw size={13} /> Refresh
          </button>
        </div>
        {utrDeposits.length === 0 ? (
          <div style={{ ...subCardStyle, textAlign: 'center', color: '#6B87A8', fontSize: '13px', padding: '24px' }}>
            No UTR deposits claimed yet.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {utrDeposits.map((d) => (
              <div key={d.id} style={{ ...subCardStyle, display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '12.5px' }}>
                <div>
                  <span style={{ ...statusBadgeStyle('success'), marginRight: '8px' }}>{d.deposit_type}</span>
                  <span style={{ fontFamily: 'monospace', color: '#FFFFFF' }}>UTR: {d.utr}</span>
                  {d.received_from && <span style={{ color: '#A9BDD7', marginLeft: '8px' }}>({d.received_from})</span>}
                </div>
                <strong style={{ color: '#00E599' }}>+{formatINR(d.amount)}</strong>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
