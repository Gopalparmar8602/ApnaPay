import React, { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../../context/AuthContext';
import challanService from '../../services/challanService';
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
  Car,
  Search,
  FileWarning,
  CheckCircle2,
  AlertCircle,
  Wallet,
  RefreshCw,
  ShieldCheck,
  History
} from 'lucide-react';

const formatINR = (val) => `₹${Number(val || 0).toLocaleString('en-IN')}`;

export default function CustomerChallanPage() {
  const { user } = useAuth();
  const [walletBalance, setWalletBalance] = useState(0);
  const [rcNumber, setRcNumber] = useState('');
  const [chassisNumber, setChassisNumber] = useState('');
  const [engineNumber, setEngineNumber] = useState('');
  const [rcDetails, setRcDetails] = useState(null);

  const [challans, setChallans] = useState([]);
  const [orders, setOrders] = useState([]);

  const [loadingRc, setLoadingRc] = useState(false);
  const [loadingChallans, setLoadingChallans] = useState(false);
  const [paying, setPaying] = useState(false);

  const [payForm, setPayForm] = useState({
    code: 'FHDF',
    challanNumber: '',
    amount: '',
    mobile: '',
    remark: 'Traffic E Challan Fine',
    mpin: ''
  });

  const [errorBox, setErrorBox] = useState(null);
  const [successBox, setSuccessBox] = useState(null);

  const loadBase = useCallback(async () => {
    walletService.getBalance()
      .then((r) => setWalletBalance(parseFloat(r?.data?.availableBalance ?? r?.data?.balance ?? 0) || 0))
      .catch(() => { });
    challanService.getOrders()
      .then((r) => {
        if (r?.success && Array.isArray(r.data)) setOrders(r.data);
      })
      .catch(() => { });
  }, []);

  useEffect(() => {
    loadBase();
    if (user?.phone) {
      setPayForm((p) => ({ ...p, mobile: p.mobile || String(user.phone).replace(/\D/g, '').slice(-10) }));
    }
  }, [loadBase, user]);

  const handleFetchRc = async () => {
    if (!rcNumber.trim()) return setErrorBox({ message: 'Enter your Vehicle Registration Number (e.g. GJ06FK8666).' });
    setErrorBox(null);
    setSuccessBox(null);
    setLoadingRc(true);
    try {
      const res = await challanService.getRcDetails(rcNumber);
      if (res?.success && res.data) {
        setRcDetails(res.data);
        if (res.data.vehicle_chasi_number) setChassisNumber(res.data.vehicle_chasi_number);
        if (res.data.vehicle_engine_number) setEngineNumber(res.data.vehicle_engine_number);
      } else {
        setErrorBox({ code: res?.code, detectedIp: res?.detectedIp, message: res?.message || 'RC lookup failed.' });
      }
    } catch (err) {
      const d = err?.response?.data || {};
      setErrorBox({ code: d.code, detectedIp: d.detectedIp, message: d.message || 'Unable to fetch vehicle RC details.' });
    } finally {
      setLoadingRc(false);
    }
  };

  const handleFetchChallans = async (e) => {
    e.preventDefault();
    setErrorBox(null);
    setSuccessBox(null);
    setLoadingChallans(true);
    try {
      const res = await challanService.fetchChallans({ rcNumber, chassisNumber, engineNumber });
      if (res?.success) {
        setChallans(Array.isArray(res.data) ? res.data : []);
      } else {
        setChallans([]);
        setErrorBox({ code: res?.code, detectedIp: res?.detectedIp, message: res?.message || 'Unable to fetch challans.' });
      }
    } catch (err) {
      const d = err?.response?.data || {};
      setChallans([]);
      setErrorBox({ code: d.code, detectedIp: d.detectedIp, message: d.message || 'Challan fetch failed.' });
    } finally {
      setLoadingChallans(false);
    }
  };

  const selectChallanForPay = (ch) => {
    setPayForm((p) => ({
      ...p,
      challanNumber: ch.challan_number || ch.challanNumber || '',
      amount: String(ch.amount || ch.fine_amount || p.amount || '')
    }));
  };

  const handlePayChallan = async (e) => {
    e.preventDefault();
    setErrorBox(null);
    setSuccessBox(null);
    if (!/^\d{4,6}$/.test(payForm.mpin)) {
      return setErrorBox({ message: 'Enter your 4-6 digit Wallet MPIN to confirm challan payment.' });
    }
    setPaying(true);
    try {
      const res = await challanService.payChallan({
        code: payForm.code || 'FHDF',
        rcNumber,
        mobile: payForm.mobile,
        challanNumber: payForm.challanNumber,
        amount: Number(payForm.amount),
        remark: payForm.remark,
        mpin: payForm.mpin,
        idempotencyKey: `CHL-${payForm.challanNumber}-${Date.now()}`
      });
      if (res?.success) {
        setSuccessBox({
          title: res.status === 'PENDING' ? 'Challan Payment Pending' : 'Traffic E-Challan Paid!',
          message: res.message,
          ref: res.data?.utr || res.data?.agentId
        });
        setPayForm((p) => ({ ...p, mpin: '' }));
        loadBase();
      } else {
        setErrorBox({ code: res?.code, detectedIp: res?.detectedIp, message: res?.message });
      }
    } catch (err) {
      const d = err?.response?.data || {};
      setErrorBox({
        code: d.code,
        detectedIp: d.detectedIp,
        message: `${d.message || 'Challan payment failed.'}${d.refunded ? ' (Wallet auto-refunded)' : ''}`
      });
    } finally {
      setPaying(false);
    }
  };

  return (
    <div style={pageStackStyle}>
      {/* Hero Banner */}
      <div style={heroBannerStyle}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
          <div style={{ width: '48px', height: '48px', borderRadius: '12px', background: 'rgba(245, 158, 11, 0.16)', border: '1px solid rgba(245, 158, 11, 0.38)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#FBBF24' }}>
            <Car size={24} />
          </div>
          <div>
            <span style={{ fontSize: '11px', fontWeight: '800', color: '#00D5FF', textTransform: 'uppercase' }}>
              ZuelPay Vehicle RC &amp; BBPS E-Challan
            </span>
            <h2 style={{ margin: '2px 0 0', fontSize: '21px', fontWeight: '900', color: '#FFFFFF' }}>
              Traffic E-Challan &amp; Vehicle RC
            </h2>
            <p style={{ margin: '2px 0 0', fontSize: '12.5px', color: '#A9BDD7' }}>
              Check live RC details, inspect pending Traffic E-Challans &amp; pay fines via BBPS
            </p>
          </div>
        </div>
        <div style={walletPillStyle}>
          <Wallet size={16} style={{ color: '#00D5FF' }} />
          <span>Wallet:</span>
          <strong style={{ color: '#00E599', fontSize: '14px' }}>{formatINR(walletBalance)}</strong>
        </div>
      </div>

      {errorBox && (
        <div style={errorBannerStyle}>
          <AlertCircle size={18} style={{ color: '#FF4D4D', flexShrink: 0, marginTop: '2px' }} />
          <div>
            <div style={{ fontWeight: '800', color: '#FFFFFF' }}>{errorBox.message}</div>
            {errorBox.detectedIp && (
              <div style={{ fontSize: '12px', marginTop: '4px', color: '#E2E8F0' }}>
                Detected Server IP: <code style={{ color: '#00D5FF', fontWeight: '700' }}>{errorBox.detectedIp}</code> (Whitelist in ZuelPay Developer Settings)
              </div>
            )}
          </div>
        </div>
      )}

      {successBox && (
        <div style={successBannerStyle}>
          <CheckCircle2 size={20} style={{ color: '#00E599', flexShrink: 0, marginTop: '2px' }} />
          <div>
            <div style={{ fontWeight: '800', color: '#FFFFFF' }}>{successBox.title}</div>
            <div style={{ fontSize: '12.5px', marginTop: '2px' }}>{successBox.message}</div>
            {successBox.ref && <div style={{ fontSize: '12px', marginTop: '4px', fontFamily: 'monospace', color: '#00E599' }}>UTR / Ref: <strong>{successBox.ref}</strong></div>}
          </div>
        </div>
      )}

      {/* Main 2-Column Forms */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '20px', alignItems: 'start' }}>
        <form onSubmit={handleFetchChallans} style={cardStyle}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#FFFFFF', fontSize: '15px', fontWeight: '800' }}>
            <Search size={17} style={{ color: '#00D5FF' }} />
            <span>1. Lookup Vehicle RC &amp; Fetch Challans</span>
          </div>

          <div>
            <label style={labelStyle}>Vehicle Registration Number</label>
            <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
              <input
                value={rcNumber}
                onChange={(e) => setRcNumber(e.target.value.toUpperCase())}
                placeholder="e.g., GJ06FK8666"
                style={{ ...inputStyle, flex: '1 1 180px', textTransform: 'uppercase', fontFamily: 'monospace' }}
                required
              />
              <button type="button" onClick={handleFetchRc} disabled={loadingRc} style={{ ...secondaryBtnStyle(loadingRc), height: '42px', whiteSpace: 'nowrap' }}>
                {loadingRc ? 'Fetching RC...' : 'Get RC Details'}
              </button>
            </div>
          </div>

          {rcDetails && (
            <div style={{ background: 'rgba(0, 213, 255, 0.08)', border: '1px solid rgba(0, 213, 255, 0.3)', borderRadius: '10px', padding: '12px', fontSize: '12.5px', color: '#E2E8F0', lineHeight: 1.6 }}>
              <div><strong>Owner:</strong> {rcDetails.owner_name || 'N/A'} &bull; <strong>Model:</strong> {rcDetails.maker_model || rcDetails.maker_description || 'N/A'}</div>
              <div><strong>Fuel:</strong> {rcDetails.fuel_type || 'N/A'} &bull; <strong>Fit Upto:</strong> {rcDetails.fit_up_to || 'N/A'} &bull; <strong>Insurance:</strong> {rcDetails.insurance_upto || 'N/A'}</div>
            </div>
          )}

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '12px' }}>
            <div>
              <label style={labelStyle}>Chassis Number</label>
              <input
                value={chassisNumber}
                onChange={(e) => setChassisNumber(e.target.value.toUpperCase())}
                placeholder="Auto-filled or manual"
                style={{ ...inputStyle, textTransform: 'uppercase', fontFamily: 'monospace', fontSize: '12.5px' }}
                required
              />
            </div>
            <div>
              <label style={labelStyle}>Engine Number</label>
              <input
                value={engineNumber}
                onChange={(e) => setEngineNumber(e.target.value.toUpperCase())}
                placeholder="Auto-filled or manual"
                style={{ ...inputStyle, textTransform: 'uppercase', fontFamily: 'monospace', fontSize: '12.5px' }}
                required
              />
            </div>
          </div>

          <button type="submit" disabled={loadingChallans} style={primaryBtnStyle(loadingChallans)}>
            {loadingChallans ? 'Checking Challan Database...' : 'Fetch Traffic E-Challans'}
          </button>

          {challans.length > 0 && (
            <div style={{ borderTop: '1px solid #17385D', paddingTop: '12px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <div style={{ fontSize: '12.5px', fontWeight: '800', color: '#FBBF24', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <FileWarning size={15} /> Found {challans.length} Challan(s)
              </div>
              {challans.map((ch, idx) => (
                <div key={idx} style={{ ...subCardStyle, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                  <div style={{ fontSize: '12.5px' }}>
                    <div style={{ fontFamily: 'monospace', fontWeight: '800', color: '#FFFFFF' }}>{ch.challan_number || ch.challanNumber}</div>
                    <div style={{ color: '#A9BDD7', marginTop: '2px' }}>{ch.offense_details || 'Traffic Violation'}</div>
                    <div style={{ fontSize: '11px', color: '#6B87A8', marginTop: '2px' }}>{ch.challan_place || ch.rto} &bull; {ch.challan_date}</div>
                  </div>
                  <div style={{ textAlign: 'right' }}>
                    {ch.amount && <div style={{ fontWeight: '800', color: '#FBBF24', marginBottom: '6px' }}>{formatINR(ch.amount)}</div>}
                    <button type="button" onClick={() => selectChallanForPay(ch)} style={{ ...secondaryBtnStyle(false), height: '32px', padding: '0 12px', fontSize: '11.5px', background: '#F59E0B', color: '#050D1B', border: 'none' }}>
                      Select to Pay
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </form>

        <form onSubmit={handlePayChallan} style={cardStyle}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#FFFFFF', fontSize: '15px', fontWeight: '800' }}>
            <ShieldCheck size={17} style={{ color: '#00E599' }} />
            <span>2. Pay Traffic E-Challan Fine</span>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '12px' }}>
            <div>
              <label style={labelStyle}>Biller Code</label>
              <input
                value={payForm.code}
                onChange={(e) => setPayForm({ ...payForm, code: e.target.value })}
                placeholder="FHDF"
                style={{ ...inputStyle, fontFamily: 'monospace' }}
                required
              />
            </div>
            <div>
              <label style={labelStyle}>Mobile Number</label>
              <input
                value={payForm.mobile}
                maxLength={10}
                onChange={(e) => setPayForm({ ...payForm, mobile: e.target.value.replace(/\D/g, '') })}
                placeholder="10-digit Mobile"
                style={inputStyle}
                required
              />
            </div>
          </div>

          <div>
            <label style={labelStyle}>Challan Number</label>
            <input
              value={payForm.challanNumber}
              onChange={(e) => setPayForm({ ...payForm, challanNumber: e.target.value.trim() })}
              placeholder="e.g., GJ4160822241201045021"
              style={{ ...inputStyle, fontFamily: 'monospace' }}
              required
            />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '12px' }}>
            <div>
              <label style={labelStyle}>Fine Amount (₹)</label>
              <input
                type="number"
                min={1}
                value={payForm.amount}
                onChange={(e) => setPayForm({ ...payForm, amount: e.target.value })}
                placeholder="1000"
                style={{ ...inputStyle, fontWeight: '800' }}
                required
              />
            </div>
            <div>
              <label style={labelStyle}>Wallet MPIN</label>
              <input
                type="password"
                maxLength={6}
                value={payForm.mpin}
                onChange={(e) => setPayForm({ ...payForm, mpin: e.target.value.replace(/\D/g, '') })}
                placeholder="4-6 digit MPIN"
                style={{ ...inputStyle, borderColor: 'rgba(0, 213, 255, 0.45)' }}
                required
              />
            </div>
          </div>

          <button type="submit" disabled={paying} style={emeraldBtnStyle(paying)}>
            {paying ? 'Processing Challan Payment...' : `Pay ${payForm.amount ? formatINR(payForm.amount) : 'Challan Fine'}`}
          </button>
        </form>
      </div>

      {/* History */}
      <div style={cardStyle}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#FFFFFF', fontSize: '15px', fontWeight: '800' }}>
            <History size={17} style={{ color: '#00D5FF' }} />
            <span>Recent Traffic Challan Payments</span>
          </div>
          <button type="button" onClick={loadBase} style={secondaryBtnStyle(false)}>
            <RefreshCw size={13} /> Refresh
          </button>
        </div>

        {orders.length === 0 ? (
          <div style={{ ...subCardStyle, textAlign: 'center', color: '#6B87A8', fontSize: '13px', padding: '24px' }}>
            No challan payments yet.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {orders.map((o) => (
              <div key={o.id} style={{ ...subCardStyle, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
                <div style={{ fontSize: '13px' }}>
                  <strong style={{ color: '#FFFFFF', marginRight: '10px' }}>{o.rc_number}</strong>
                  <span style={{ fontFamily: 'monospace', color: '#A9BDD7' }}>Challan: {o.challan_number}</span>
                  {o.utr && <span style={{ color: '#00D5FF', marginLeft: '10px', fontFamily: 'monospace' }}>| UTR: {o.utr}</span>}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <strong style={{ color: '#FFFFFF', fontSize: '14px' }}>{formatINR(o.amount)}</strong>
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
