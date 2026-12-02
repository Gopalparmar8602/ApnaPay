import React, { useState } from 'react';
import verificationService from '../../services/verificationService';
import {
  pageStackStyle,
  heroBannerStyle,
  cardStyle,
  subCardStyle,
  labelStyle,
  inputStyle,
  primaryBtnStyle,
  emeraldBtnStyle,
  tabBtnStyle,
  errorBannerStyle
} from '../../utils/apnaTheme';
import {
  ShieldCheck,
  AlertCircle,
  CheckCircle2,
  UserCheck,
  Building2,
  CreditCard,
  Car,
  FileBadge,
  QrCode,
  Send
} from 'lucide-react';

const TABS = [
  { id: 'pan', label: 'PAN', icon: UserCheck },
  { id: 'aadhaar', label: 'Aadhaar OTP', icon: ShieldCheck },
  { id: 'bank', label: 'Bank Account', icon: Building2 },
  { id: 'upi', label: 'UPI ID', icon: QrCode },
  { id: 'gstin', label: 'GSTIN', icon: FileBadge },
  { id: 'voter', label: 'Voter ID', icon: CreditCard },
  { id: 'dl', label: 'Driving License', icon: Car },
  { id: 'passport', label: 'Passport', icon: FileBadge },
  { id: 'fastag', label: 'FASTag', icon: Car },
  { id: 'fund', label: 'Fund Request', icon: Send }
];

export default function CustomerVerificationPage() {
  const [activeTab, setActiveTab] = useState('pan');
  const [loading, setLoading] = useState(false);
  const [errorBox, setErrorBox] = useState(null);
  const [resultData, setResultData] = useState(null);

  const [pan, setPan] = useState('');
  const [voterId, setVoterId] = useState('');
  const [aadhaarNumber, setAadhaarNumber] = useState('');
  const [aadhaarClientId, setAadhaarClientId] = useState('');
  const [aadhaarOtp, setAadhaarOtp] = useState('');
  const [upiId, setUpiId] = useState('');
  const [bankForm, setBankForm] = useState({ accountNumber: '', ifsc: '' });
  const [dlForm, setDlForm] = useState({ licenseNumber: '', dob: '' });
  const [passportForm, setPassportForm] = useState({ fileNumber: '', dob: '' });
  const [gstin, setGstin] = useState('');
  const [fastagRc, setFastagRc] = useState('');
  const [fundForm, setFundForm] = useState({ amount: '', bank: '', utr: '', category: 'TRANSFER' });

  const runAction = async (fn) => {
    setErrorBox(null);
    setResultData(null);
    setLoading(true);
    try {
      const res = await fn();
      if (res?.success) {
        setResultData(res.data || { message: res.message });
      } else {
        setErrorBox({ code: res?.code, detectedIp: res?.detectedIp, message: res?.message || 'Verification failed.' });
      }
    } catch (err) {
      const d = err?.response?.data || {};
      setErrorBox({ code: d.code, detectedIp: d.detectedIp, message: d.message || 'Verification request failed.' });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div style={pageStackStyle}>
      <div style={heroBannerStyle}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
          <div style={{ width: '48px', height: '48px', borderRadius: '12px', background: 'rgba(0, 213, 255, 0.14)', border: '1px solid rgba(0, 213, 255, 0.35)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#00D5FF' }}>
            <ShieldCheck size={24} />
          </div>
          <div>
            <span style={{ fontSize: '11px', fontWeight: '800', color: '#00D5FF', textTransform: 'uppercase' }}>
              ZuelPay Verification &amp; KYC Suite
            </span>
            <h2 style={{ margin: '2px 0 0', fontSize: '21px', fontWeight: '900', color: '#FFFFFF' }}>
              Instant KYC &amp; Document Verification
            </h2>
            <p style={{ margin: '2px 0 0', fontSize: '12.5px', color: '#A9BDD7' }}>
              Verify PAN, Aadhaar OTP, Bank Account, UPI VPA, GSTIN, Voter ID, DL, Passport &amp; FASTag live
            </p>
          </div>
        </div>
      </div>

      {/* Category Chips */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
        {TABS.map((t) => {
          const Icon = t.icon;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => { setActiveTab(t.id); setErrorBox(null); setResultData(null); }}
              style={tabBtnStyle(activeTab === t.id)}
            >
              <Icon size={14} /> {t.label}
            </button>
          );
        })}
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

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '20px', alignItems: 'start' }}>
        <div style={cardStyle}>
          {activeTab === 'pan' && (
            <form onSubmit={(e) => { e.preventDefault(); runAction(() => verificationService.verifyPan(pan)); }} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{ fontSize: '15px', fontWeight: '800', color: '#FFFFFF' }}>PAN Card Verification</div>
              <div><label style={labelStyle}>10-Char PAN Number</label><input value={pan} maxLength={10} onChange={(e) => setPan(e.target.value.toUpperCase())} placeholder="e.g., AABCZ6645E" style={{ ...inputStyle, textTransform: 'uppercase', fontFamily: 'monospace' }} required /></div>
              <button type="submit" disabled={loading} style={primaryBtnStyle(loading)}>{loading ? 'Verifying...' : 'Verify PAN'}</button>
            </form>
          )}

          {activeTab === 'aadhaar' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{ fontSize: '15px', fontWeight: '800', color: '#FFFFFF' }}>Aadhaar e-KYC (OTP Based)</div>
              <div style={{ display: 'flex', gap: '10px' }}>
                <input value={aadhaarNumber} maxLength={12} onChange={(e) => setAadhaarNumber(e.target.value.replace(/\D/g, ''))} placeholder="12-digit Aadhaar Number" style={{ ...inputStyle, flex: 1, fontFamily: 'monospace' }} />
                <button
                  type="button"
                  disabled={loading}
                  onClick={async () => {
                    setErrorBox(null);
                    setLoading(true);
                    try {
                      const r = await verificationService.generateAadhaarOtp(aadhaarNumber);
                      if (r?.success) {
                        setResultData(r.data);
                        if (r.data?.client_id) setAadhaarClientId(r.data.client_id);
                      } else setErrorBox({ code: r?.code, detectedIp: r?.detectedIp, message: r?.message });
                    } catch (err) {
                      const d = err?.response?.data || {};
                      setErrorBox({ code: d.code, detectedIp: d.detectedIp, message: d.message });
                    } finally { setLoading(false); }
                  }}
                  style={{ ...primaryBtnStyle(loading), width: 'auto', padding: '0 18px' }}
                >
                  Send OTP
                </button>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <input value={aadhaarClientId} onChange={(e) => setAadhaarClientId(e.target.value)} placeholder="Client ID" style={{ ...inputStyle, fontFamily: 'monospace', fontSize: '12px' }} />
                <input value={aadhaarOtp} onChange={(e) => setAadhaarOtp(e.target.value.replace(/\D/g, ''))} placeholder="Enter OTP" style={{ ...inputStyle, fontFamily: 'monospace' }} />
              </div>
              <button type="button" disabled={loading} onClick={() => runAction(() => verificationService.verifyAadhaarOtp({ aadhaarNumber, clientId: aadhaarClientId, otp: aadhaarOtp }))} style={emeraldBtnStyle(loading)}>
                {loading ? 'Verifying OTP...' : 'Verify Aadhaar OTP'}
              </button>
            </div>
          )}

          {activeTab === 'bank' && (
            <form onSubmit={(e) => { e.preventDefault(); runAction(() => verificationService.verifyBank(bankForm)); }} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{ fontSize: '15px', fontWeight: '800', color: '#FFFFFF' }}>Bank Account Penny-Drop Verification</div>
              <div><label style={labelStyle}>Account Number</label><input value={bankForm.accountNumber} onChange={(e) => setBankForm({ ...bankForm, accountNumber: e.target.value.replace(/\D/g, '') })} placeholder="Bank Account Number" style={{ ...inputStyle, fontFamily: 'monospace' }} required /></div>
              <div><label style={labelStyle}>IFSC Code</label><input value={bankForm.ifsc} maxLength={11} onChange={(e) => setBankForm({ ...bankForm, ifsc: e.target.value.toUpperCase() })} placeholder="SBIN0001234" style={{ ...inputStyle, textTransform: 'uppercase', fontFamily: 'monospace' }} required /></div>
              <button type="submit" disabled={loading} style={primaryBtnStyle(loading)}>{loading ? 'Verifying...' : 'Verify Bank Account'}</button>
            </form>
          )}

          {activeTab === 'upi' && (
            <form onSubmit={(e) => { e.preventDefault(); runAction(() => verificationService.verifyUpi(upiId)); }} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{ fontSize: '15px', fontWeight: '800', color: '#FFFFFF' }}>UPI ID / VPA Verification</div>
              <div><label style={labelStyle}>UPI ID</label><input value={upiId} onChange={(e) => setUpiId(e.target.value.trim())} placeholder="name@okaxis" style={inputStyle} required /></div>
              <button type="submit" disabled={loading} style={primaryBtnStyle(loading)}>{loading ? 'Verifying...' : 'Verify UPI ID'}</button>
            </form>
          )}

          {activeTab === 'gstin' && (
            <form onSubmit={(e) => { e.preventDefault(); runAction(() => verificationService.verifyGstin({ gstin, filing_status_get: true })); }} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{ fontSize: '15px', fontWeight: '800', color: '#FFFFFF' }}>GSTIN Business Lookup</div>
              <div><label style={labelStyle}>15-Digit GSTIN</label><input value={gstin} maxLength={15} onChange={(e) => setGstin(e.target.value.toUpperCase())} placeholder="19AABCZ6645E1Z2" style={{ ...inputStyle, textTransform: 'uppercase', fontFamily: 'monospace' }} required /></div>
              <button type="submit" disabled={loading} style={primaryBtnStyle(loading)}>{loading ? 'Checking...' : 'Lookup GSTIN'}</button>
            </form>
          )}

          {activeTab === 'voter' && (
            <form onSubmit={(e) => { e.preventDefault(); runAction(() => verificationService.verifyVoter(voterId)); }} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{ fontSize: '15px', fontWeight: '800', color: '#FFFFFF' }}>Voter ID (EPIC) Verification</div>
              <div><label style={labelStyle}>EPIC Number</label><input value={voterId} onChange={(e) => setVoterId(e.target.value.toUpperCase())} placeholder="Voter EPIC Number" style={{ ...inputStyle, textTransform: 'uppercase', fontFamily: 'monospace' }} required /></div>
              <button type="submit" disabled={loading} style={primaryBtnStyle(loading)}>{loading ? 'Verifying...' : 'Verify Voter ID'}</button>
            </form>
          )}

          {activeTab === 'dl' && (
            <form onSubmit={(e) => { e.preventDefault(); runAction(() => verificationService.verifyLicense(dlForm)); }} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{ fontSize: '15px', fontWeight: '800', color: '#FFFFFF' }}>Driving License Verification</div>
              <div><label style={labelStyle}>DL Number</label><input value={dlForm.licenseNumber} onChange={(e) => setDlForm({ ...dlForm, licenseNumber: e.target.value.toUpperCase() })} placeholder="DL Number" style={{ ...inputStyle, textTransform: 'uppercase', fontFamily: 'monospace' }} required /></div>
              <div><label style={labelStyle}>Date of Birth</label><input type="date" value={dlForm.dob} onChange={(e) => setDlForm({ ...dlForm, dob: e.target.value })} style={inputStyle} required /></div>
              <button type="submit" disabled={loading} style={primaryBtnStyle(loading)}>{loading ? 'Verifying...' : 'Verify Driving License'}</button>
            </form>
          )}

          {activeTab === 'passport' && (
            <form onSubmit={(e) => { e.preventDefault(); runAction(() => verificationService.verifyPassport(passportForm)); }} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{ fontSize: '15px', fontWeight: '800', color: '#FFFFFF' }}>Passport Verification</div>
              <div><label style={labelStyle}>File Number</label><input value={passportForm.fileNumber} onChange={(e) => setPassportForm({ ...passportForm, fileNumber: e.target.value.toUpperCase() })} placeholder="Passport File Number" style={{ ...inputStyle, textTransform: 'uppercase', fontFamily: 'monospace' }} required /></div>
              <div><label style={labelStyle}>Date of Birth</label><input type="date" value={passportForm.dob} onChange={(e) => setPassportForm({ ...passportForm, dob: e.target.value })} style={inputStyle} required /></div>
              <button type="submit" disabled={loading} style={primaryBtnStyle(loading)}>{loading ? 'Verifying...' : 'Verify Passport'}</button>
            </form>
          )}

          {activeTab === 'fastag' && (
            <form onSubmit={(e) => { e.preventDefault(); runAction(() => verificationService.verifyFastag(fastagRc)); }} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{ fontSize: '15px', fontWeight: '800', color: '#FFFFFF' }}>FASTag Verification</div>
              <div><label style={labelStyle}>Vehicle RC Number</label><input value={fastagRc} onChange={(e) => setFastagRc(e.target.value.toUpperCase())} placeholder="TN85C0659" style={{ ...inputStyle, textTransform: 'uppercase', fontFamily: 'monospace' }} required /></div>
              <button type="submit" disabled={loading} style={primaryBtnStyle(loading)}>{loading ? 'Checking...' : 'Check FASTag Status'}</button>
            </form>
          )}

          {activeTab === 'fund' && (
            <form onSubmit={(e) => { e.preventDefault(); runAction(() => verificationService.submitFundRequest(fundForm)); }} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{ fontSize: '15px', fontWeight: '800', color: '#FFFFFF' }}>ZuelPay Settlement Fund Request</div>
              <div><label style={labelStyle}>Amount (₹)</label><input type="number" min={1} value={fundForm.amount} onChange={(e) => setFundForm({ ...fundForm, amount: e.target.value })} placeholder="Amount" style={inputStyle} required /></div>
              <div><label style={labelStyle}>Bank Name / Code</label><input value={fundForm.bank} onChange={(e) => setFundForm({ ...fundForm, bank: e.target.value })} placeholder="IDFC BANK-0004" style={inputStyle} required /></div>
              <div><label style={labelStyle}>Bank UTR</label><input value={fundForm.utr} onChange={(e) => setFundForm({ ...fundForm, utr: e.target.value })} placeholder="Bank UTR Reference" style={{ ...inputStyle, fontFamily: 'monospace' }} required /></div>
              <button type="submit" disabled={loading} style={emeraldBtnStyle(loading)}>{loading ? 'Submitting...' : 'Submit Fund Request'}</button>
            </form>
          )}
        </div>

        {/* Live Result Box */}
        <div style={cardStyle}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#FFFFFF', fontSize: '15px', fontWeight: '800' }}>
            <CheckCircle2 size={17} style={{ color: '#00E599' }} />
            <span>Live Verification Result</span>
          </div>
          {!resultData ? (
            <div style={{ ...subCardStyle, color: '#6B87A8', fontSize: '13px', padding: '26px', textAlign: 'center' }}>
              Submit any KYC / Account lookup on the left to inspect verified details returned by ZuelPay.
            </div>
          ) : (
            <div style={{ ...subCardStyle, borderColor: 'rgba(0, 229, 153, 0.35)', display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {Object.entries(resultData).map(([k, v]) => (
                <div key={k} style={{ display: 'flex', justifyContent: 'space-between', gap: '12px', borderBottom: '1px solid rgba(255,255,255,0.06)', paddingBottom: '6px', fontSize: '12.5px' }}>
                  <span style={{ color: '#A9BDD7', textTransform: 'capitalize' }}>{k.replace(/_/g, ' ')}</span>
                  <span style={{ color: '#FFFFFF', fontFamily: 'monospace', textAlign: 'right', wordBreak: 'break-all' }}>
                    {typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v ?? '—')}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
