import React, { useState, useEffect, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import api from '../../services/api';
import { generateQrDataUrl, downloadQrCardPng } from '../../utils/qrCodec';
import {
  QrCodeIcon,
  XIcon,
  LandmarkIcon,
  WalletIcon,
  ChevronRightIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  CopyIcon,
  CheckIcon,
  DownloadIcon,
  ShareIcon,
  ZapIcon
} from '../Icons';

export default function MyQrModal({ open, onClose, initialSlide = 0, onOpenScanner }) {
  const navigate = useNavigate();
  const { user } = useAuth();

  const [activeSlide, setActiveSlide] = useState(initialSlide);
  const [loading, setLoading] = useState(false);
  const [qrInfo, setQrInfo] = useState(null);
  const [requestAmount, setRequestAmount] = useState('');
  const [bankQrImg, setBankQrImg] = useState('');
  const [walletQrImg, setWalletQrImg] = useState('');
  const [rzpQrData, setRzpQrData] = useState(null);
  const [generatingRzp, setGeneratingRzp] = useState(false);
  const [copiedId, setCopiedId] = useState(false);
  const [toast, setToast] = useState('');
  const [touchStartX, setTouchStartX] = useState(null);

  useEffect(() => {
    setActiveSlide(initialSlide || 0);
    setRzpQrData(null);
  }, [initialSlide, open]);

  const showToast = (msg) => {
    setToast(msg);
    setTimeout(() => setToast((cur) => (cur === msg ? '' : cur)), 2400);
  };

  const fetchMyQr = useCallback(async () => {
    if (!open) return;
    setLoading(true);
    try {
      const res = await api.get('/qr/my-qr');
      if (res.data?.success && res.data?.data) {
        setQrInfo(res.data.data);
      }
    } catch (_) {
      // Fallback using signed-in user info if network fails momentarily
      const name = user?.fullName || user?.full_name || 'ApnaPay User';
      const digits = String(user?.phone || '').replace(/\D/g, '').slice(-10) || String(user?.id || '1');
      const vpa = `${digits}@apnapay`;
      setQrInfo({
        ownerName: name,
        bankUpiId: vpa,
        walletUpiId: vpa,
        bankName: 'ApnaPay Bank',
        bankLast4: digits.slice(-4).padStart(4, '0')
      });
    } finally {
      setLoading(false);
    }
  }, [open, user]);

  useEffect(() => {
    fetchMyQr();
  }, [fetchMyQr]);

  // Regenerate crisp scannable QR images whenever owner details or optional amount changes
  useEffect(() => {
    if (!open || !qrInfo) return;
    let active = true;
    const ownerName = qrInfo.ownerName || user?.fullName || user?.full_name || 'ApnaPay User';
    const bankUpi = qrInfo.bankUpiId || 'user@apnapay';
    const walletUpi = qrInfo.walletUpiId || bankUpi;
    const amt = parseFloat(requestAmount);
    const amtParam = Number.isFinite(amt) && amt >= 1 ? `&am=${amt.toFixed(2)}` : '';

    const bankUri = `upi://pay?pa=${encodeURIComponent(bankUpi)}&pn=${encodeURIComponent(ownerName)}${amtParam}&cu=INR&tn=${encodeURIComponent('ApnaPay Bank UPI')}`;
    const walletUri = `upi://pay?pa=${encodeURIComponent(walletUpi)}&pn=${encodeURIComponent(ownerName)}${amtParam}&cu=INR&tn=${encodeURIComponent('ApnaPay Wallet')}`;

    Promise.all([generateQrDataUrl(bankUri, 320), generateQrDataUrl(walletUri, 320)])
      .then(([bImg, wImg]) => {
        if (!active) return;
        setBankQrImg(bImg);
        setWalletQrImg(wImg);
      })
      .catch(() => { });

    return () => {
      active = false;
    };
  }, [open, qrInfo, requestAmount, user]);

  if (!open) return null;

  const ownerName = qrInfo?.ownerName || user?.fullName || user?.full_name || 'ApnaPay User';
  const activeVpa = activeSlide === 0 ? (qrInfo?.bankUpiId || '') : (qrInfo?.walletUpiId || qrInfo?.bankUpiId || '');
  const activeQrImg = rzpQrData?.qrDataUrl || (activeSlide === 0 ? bankQrImg : walletQrImg);
  const activeUri = rzpQrData?.shortUrl || `upi://pay?pa=${encodeURIComponent(activeVpa)}&pn=${encodeURIComponent(ownerName)}${parseFloat(requestAmount) >= 1 ? `&am=${parseFloat(requestAmount).toFixed(2)}` : ''}&cu=INR`;

  const handleGenerateRazorpayQr = async () => {
    if (generatingRzp) return;
    setGeneratingRzp(true);
    try {
      const amt = parseFloat(requestAmount);
      const res = await api.post('/qr/razorpay-qr', {
        amount: Number.isFinite(amt) && amt >= 1 ? amt : 1,
        upiId: activeVpa,
        description: `Pay ${ownerName} via ApnaPay`
      });
      if (res.data?.success && res.data?.data) {
        setRzpQrData(res.data.data);
        showToast('Razorpay Live QR generated! Scan from any UPI app.');
      }
    } catch (err) {
      showToast(err.response?.data?.message || 'Unable to generate Razorpay Live QR.');
    } finally {
      setGeneratingRzp(false);
    }
  };

  const handleCopy = async () => {
    if (!activeVpa || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(activeVpa);
      setCopiedId(true);
      showToast('UPI ID copied!');
      setTimeout(() => setCopiedId(false), 1800);
    } catch (_) { }
  };

  const handleDownload = async () => {
    try {
      await downloadQrCardPng({
        qrDataUrl: activeQrImg,
        ownerName,
        upiId: activeVpa,
        badgeText: activeSlide === 0 ? `${qrInfo?.bankName || 'Bank Account'} • ${qrInfo?.bankLast4 || ''}` : 'ApnaPay Wallet Instant QR',
        filename: `ApnaPay-${activeSlide === 0 ? 'Bank' : 'Wallet'}-QR.png`
      });
      showToast('Scannable QR image downloaded!');
    } catch (_) {
      showToast('Unable to export QR image.');
    }
  };

  const handleShare = async () => {
    const shareText = `Pay ${ownerName} on ApnaPay\nUPI ID: ${activeVpa}\n${activeUri}`;
    if (navigator.share) {
      try {
        await navigator.share({ title: `${ownerName} - ApnaPay QR`, text: shareText });
        return;
      } catch (_) { }
    }
    if (navigator.clipboard) {
      await navigator.clipboard.writeText(shareText).catch(() => { });
      showToast('Payment link copied to share!');
    }
  };

  return createPortal(
    <div
      className="admin-land-modal-overlay"
      style={{ position: 'fixed', inset: 0, zIndex: 10000 }}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
    >
      <div
        className="admin-land-modal-container"
        style={{
          maxWidth: '416px',
          width: 'min(416px, calc(100vw - 24px))',
          padding: '18px',
          background: '#081426',
          border: '1px solid #17385D',
          borderRadius: '18px'
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <QrCodeIcon size={18} style={{ color: '#00D5FF' }} />
            <span style={{ fontSize: '16px', fontWeight: '800', color: '#FFFFFF' }}>My QR Codes</span>
            <span style={{ fontSize: '10px', fontWeight: '700', color: '#00E599', background: 'rgba(0, 229, 153, 0.14)', border: '1px solid rgba(0, 229, 153, 0.35)', padding: '2px 7px', borderRadius: '999px' }}>
              LIVE UPI QR
            </span>
          </div>
          <button type="button" onClick={onClose} className="admin-land-modal-close-btn" title="Close">
            <XIcon size={16} />
          </button>
        </div>

        <div style={{ fontSize: '13.5px', fontWeight: '700', color: '#00D5FF', textAlign: 'center', marginBottom: '10px' }}>
          {ownerName}
        </div>

        {/* Toggle Pills */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '6px', background: '#050D1B', padding: '4px', borderRadius: '10px', border: '1px solid #17385D', marginBottom: '12px' }}>
          <button
            type="button"
            onClick={() => setActiveSlide(0)}
            style={{
              padding: '7px 8px',
              borderRadius: '8px',
              border: 'none',
              background: activeSlide === 0 ? 'linear-gradient(135deg, #087BFF, #00A8FF)' : 'transparent',
              color: activeSlide === 0 ? '#FFFFFF' : '#A9BDD7',
              fontSize: '12px',
              fontWeight: '700',
              cursor: 'pointer'
            }}
          >
            Bank Account QR
          </button>
          <button
            type="button"
            onClick={() => setActiveSlide(1)}
            style={{
              padding: '7px 8px',
              borderRadius: '8px',
              border: 'none',
              background: activeSlide === 1 ? 'linear-gradient(135deg, #059669, #00E599)' : 'transparent',
              color: activeSlide === 1 ? '#050D1B' : '#A9BDD7',
              fontSize: '12px',
              fontWeight: '700',
              cursor: 'pointer'
            }}
          >
            ApnaPay Wallet QR
          </button>
        </div>

        {/* Carousel Viewport */}
        <div
          style={{ position: 'relative', overflow: 'hidden', borderRadius: '16px' }}
          onTouchStart={(e) => setTouchStartX(e.touches[0].clientX)}
          onTouchEnd={(e) => {
            if (touchStartX === null) return;
            const diff = touchStartX - e.changedTouches[0].clientX;
            if (diff > 40 && activeSlide < 1) setActiveSlide(1);
            if (diff < -40 && activeSlide > 0) setActiveSlide(0);
            setTouchStartX(null);
          }}
        >
          <div style={{ display: 'flex', transform: `translateX(-${activeSlide * 100}%)`, transition: 'transform 0.3s cubic-bezier(0.22, 1, 0.36, 1)' }}>
            {[0, 1].map((idx) => {
              const imgUrl = rzpQrData?.qrDataUrl || (idx === 0 ? bankQrImg : walletQrImg);
              return (
                <div key={idx} style={{ minWidth: '100%', padding: '14px', background: '#0B1B32', border: '1px solid #17385D', borderRadius: '16px', textAlign: 'center', boxSizing: 'border-box' }}>
                  <div style={{ background: '#FFFFFF', borderRadius: '14px', padding: '12px', width: '206px', height: '206px', margin: '0 auto 12px', display: 'flex', alignItems: 'center', justifyContent: 'center', position: 'relative', boxShadow: '0 8px 24px rgba(0, 0, 0, 0.45)' }}>
                    {imgUrl ? (
                      <img src={imgUrl} alt={idx === 0 ? 'Bank UPI QR' : 'Wallet QR'} width={182} height={182} style={{ display: 'block', borderRadius: '6px' }} />
                    ) : (
                      <span style={{ color: '#334155', fontSize: '12px', fontWeight: '700' }}>Generating QR...</span>
                    )}
                  </div>
                  {rzpQrData?.shortUrl && (
                    <div style={{ fontSize: '11px', color: '#00E599', fontWeight: '700', marginBottom: '8px' }}>
                      Razorpay Live QR Active ({rzpQrData.shortUrl})
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      navigate(idx === 0 ? '/app/banks' : '/app/wallet');
                    }}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '8px',
                      background: '#071426',
                      border: idx === 0 ? '1px solid #17385D' : '1px solid rgba(0, 229, 153, 0.35)',
                      borderRadius: '999px',
                      padding: '6px 14px',
                      cursor: 'pointer',
                      color: '#FFFFFF',
                      fontSize: '12.5px',
                      fontWeight: '700'
                    }}
                  >
                    {idx === 0 ? <LandmarkIcon size={14} style={{ color: '#00A8FF' }} /> : <WalletIcon size={14} style={{ color: '#00E599' }} />}
                    <span>
                      {idx === 0
                        ? `${qrInfo?.bankName || 'Linked Bank'} - ${qrInfo?.bankLast4 || '0000'}`
                        : `ApnaPay Wallet ${qrInfo?.walletId ? `#WLT-${qrInfo.walletId}` : ''}`}
                    </span>
                    <ChevronRightIcon size={14} style={{ color: '#A9BDD7' }} />
                  </button>
                </div>
              );
            })}
          </div>
        </div>

        {/* Slide Dots */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '12px', margin: '10px 0' }}>
          <button type="button" onClick={() => setActiveSlide(0)} disabled={activeSlide === 0} style={{ background: 'transparent', border: 'none', color: activeSlide === 0 ? '#334155' : '#00D5FF', cursor: 'pointer', display: 'flex' }}>
            <ArrowLeftIcon size={15} />
          </button>
          <div style={{ display: 'flex', gap: '6px' }}>
            {[0, 1].map((idx) => (
              <button
                key={idx}
                type="button"
                onClick={() => setActiveSlide(idx)}
                style={{ width: activeSlide === idx ? '18px' : '7px', height: '7px', borderRadius: '999px', border: 'none', padding: 0, cursor: 'pointer', background: activeSlide === idx ? '#00D5FF' : '#214C7C' }}
              />
            ))}
          </div>
          <button type="button" onClick={() => setActiveSlide(1)} disabled={activeSlide === 1} style={{ background: 'transparent', border: 'none', color: activeSlide === 1 ? '#334155' : '#00D5FF', cursor: 'pointer', display: 'flex' }}>
            <ArrowRightIcon size={15} />
          </button>
        </div>

        {/* Copyable UPI / Wallet ID */}
        <div className="phonepe-qr-vpa-row" style={{ marginBottom: '10px' }}>
          <span style={{ fontSize: '12px', color: '#A9BDD7' }}>{activeSlide === 0 ? 'UPI ID:' : 'Wallet UPI:'}</span>
          <span style={{ fontSize: '12.5px', fontWeight: '700', color: activeSlide === 0 ? '#00D5FF' : '#00E599', fontFamily: 'monospace' }}>
            {loading ? 'Loading...' : activeVpa}
          </span>
          <button type="button" onClick={handleCopy} style={{ background: 'transparent', border: 'none', color: '#00E599', cursor: 'pointer', padding: '2px', display: 'flex' }} title="Copy UPI ID">
            {copiedId ? <CheckIcon size={15} /> : <CopyIcon size={15} />}
          </button>
        </div>

        {/* Optional Fixed Request Amount + Razorpay Live QR button */}
        <div style={{ display: 'flex', gap: '8px', marginBottom: '12px' }}>
          <input
            type="number"
            min="1"
            max="100000"
            value={requestAmount}
            onChange={(e) => {
              setRequestAmount(e.target.value);
              setRzpQrData(null);
            }}
            placeholder="Amount ₹ (e.g. 100)"
            style={{
              flex: 1,
              height: '38px',
              background: '#071426',
              border: '1px solid #17385D',
              borderRadius: '8px',
              padding: '0 10px',
              color: '#FFFFFF',
              fontSize: '12.5px',
              outline: 'none',
              boxSizing: 'border-box'
            }}
          />
          <button
            type="button"
            disabled={generatingRzp}
            onClick={handleGenerateRazorpayQr}
            style={{
              height: '38px',
              padding: '0 12px',
              borderRadius: '8px',
              border: '1px solid rgba(0, 213, 255, 0.45)',
              background: 'linear-gradient(135deg, #087BFF, #00A8FF)',
              color: '#FFFFFF',
              fontSize: '11.5px',
              fontWeight: '800',
              cursor: generatingRzp ? 'not-allowed' : 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
              whiteSpace: 'nowrap'
            }}
          >
            <ZapIcon size={13} />
            <span>{generatingRzp ? 'Creating...' : 'RZP Live QR'}</span>
          </button>
        </div>

        {/* Actions */}
        <div className="phonepe-qr-buttons-row">
          <button type="button" onClick={handleDownload} className="auth-button secondary" style={{ height: '40px', borderRadius: '10px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '7px', margin: 0, fontSize: '13px', fontWeight: '700' }}>
            <DownloadIcon size={15} />
            <span>Download</span>
          </button>
          <button type="button" onClick={handleShare} className="auth-button secondary" style={{ height: '40px', borderRadius: '10px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '7px', margin: 0, fontSize: '13px', fontWeight: '700' }}>
            <ShareIcon size={15} />
            <span>Share</span>
          </button>
        </div>

        {onOpenScanner && (
          <button
            type="button"
            onClick={() => {
              onClose();
              onOpenScanner();
            }}
            style={{
              width: '100%',
              marginTop: '10px',
              height: '38px',
              borderRadius: '10px',
              border: '1px solid rgba(0, 213, 255, 0.35)',
              background: 'rgba(0, 168, 255, 0.12)',
              color: '#00D5FF',
              fontSize: '12.5px',
              fontWeight: '700',
              cursor: 'pointer'
            }}
          >
            Open Scan &amp; Pay Scanner →
          </button>
        )}

        {toast && (
          <div style={{ marginTop: '10px', textAlign: 'center', fontSize: '12px', color: '#00E599', fontWeight: '700' }}>
            {toast}
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}
