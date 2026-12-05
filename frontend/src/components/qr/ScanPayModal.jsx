import React, { useState, useEffect, useRef, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { Camera, Image as ImageIcon, RefreshCw, ShieldCheck, CheckCircle2, AlertCircle, Zap, ArrowRight } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import api from '../../services/api';
import walletService from '../../services/walletService';
import razorpayService from '../../services/razorpayService';
import openRazorpayCheckout from '../../utils/razorpayCheckout';
import { decodeQrFromCanvas, decodeQrFromImageFile, parseRawQrPayload } from '../../utils/qrCodec';
import { QrCodeIcon, XIcon, FlashlightIcon, WalletIcon, CreditCardIcon } from '../Icons';

const formatINR = (val) => `₹${(parseFloat(val) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function ScanPayModal({ open, onClose, initialManual = false, onPaymentSuccess }) {
  const navigate = useNavigate();
  const { user } = useAuth();

  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const streamRef = useRef(null);
  const fileInputRef = useRef(null);
  const isResolvingRef = useRef(false);

  // Camera state
  const [facingMode, setFacingMode] = useState('environment'); // 'environment' | 'user'
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [torchOn, setTorchOn] = useState(false);

  // Manual entry vs Resolved Payee state
  const [showManual, setShowManual] = useState(initialManual);
  const [manualInput, setManualInput] = useState('');
  const [resolving, setResolving] = useState(false);
  const [resolvedPayee, setResolvedPayee] = useState(null); // { recipient, ownerName, verifiedLabel, amount, amountLocked, note, isRegisteredUser, selfQr }
  const [amountInput, setAmountInput] = useState('100');
  const [noteInput, setNoteInput] = useState('');
  const [feedback, setFeedback] = useState(null); // { type: 'error' | 'success', text }
  const [payingRazorpay, setPayingRazorpay] = useState(false);
  const [rzpReceipt, setRzpReceipt] = useState(null);

  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => {
        try { t.stop(); } catch (_) { }
      });
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
    setTorchOn(false);
  }, []);

  const startCamera = useCallback(async (preferredFacing = facingMode) => {
    setCameraError('');
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCameraError('Browser camera API unavailable. Upload a QR screenshot from Gallery or enter Mobile / UPI ID.');
      return;
    }
    try {
      stopCamera();
      let stream = null;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { exact: preferredFacing }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false
        });
      } catch (_) {
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: { ideal: preferredFacing }, width: { ideal: 1280 }, height: { ideal: 720 } },
            audio: false
          });
        } catch (_) {
          stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        }
      }
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => { });
      }
      setCameraActive(true);
    } catch (err) {
      const name = err?.name || '';
      const msg =
        name === 'NotAllowedError' || name === 'PermissionDeniedError'
          ? 'Camera permission denied. Allow camera access in your browser address bar, or use Upload from Gallery.'
          : name === 'NotFoundError' || name === 'DevicesNotFoundError'
            ? 'No camera detected on this device. Use Upload from Gallery or Direct Mobile / UPI ID.'
            : name === 'NotReadableError'
              ? 'Camera is busy in another app. Close it and tap Retry.'
              : 'Camera could not start. You can still upload any QR screenshot from Gallery.';
      setCameraError(msg);
      setCameraActive(false);
    }
  }, [facingMode, stopCamera]);

  // Reset when modal opens/closes
  useEffect(() => {
    if (!open) {
      stopCamera();
      setResolvedPayee(null);
      setRzpReceipt(null);
      setFeedback(null);
      setCameraError('');
      setManualInput('');
      setAmountInput('100');
      setNoteInput('');
      isResolvingRef.current = false;
      return;
    }
    setShowManual(Boolean(initialManual));
    if (!initialManual && !resolvedPayee && !rzpReceipt) {
      startCamera(facingMode);
    }
    return () => stopCamera();
  }, [open, initialManual]);

  // Resolve any scanned QR / manual identifier against backend QR & UPI resolver
  const resolveRawQrOrPayee = useCallback(async (rawText) => {
    const clean = String(rawText || '').trim();
    if (!clean || isResolvingRef.current) return;
    isResolvingRef.current = true;
    setResolving(true);
    setFeedback(null);

    try {
      const res = await api.post('/qr/resolve', { rawQr: clean });
      if (res.data?.success && res.data?.data) {
        const d = res.data.data;
        stopCamera();
        setResolvedPayee(d);
        if (d.amount) setAmountInput(String(d.amount));
        if (d.note) setNoteInput(d.note);
        return;
      }
    } catch (err) {
      // Fallback: try client parse + wallet lookup
      const clientParsed = parseRawQrPayload(clean);
      if (clientParsed?.recipient) {
        try {
          const lk = await walletService.lookupRecipient(clientParsed.recipient);
          if (lk?.success && lk.data) {
            stopCamera();
            setResolvedPayee({
              recipient: lk.data.recipient,
              ownerName: lk.data.recipientName || clientParsed.ownerName || lk.data.recipient,
              verifiedLabel: lk.data.verifiedLabel,
              isRegisteredUser: lk.data.isRegisteredUser,
              selfQr: lk.data.selfTransfer,
              amount: clientParsed.amount ? Number(clientParsed.amount) : null,
              note: clientParsed.note
            });
            if (clientParsed.amount) setAmountInput(String(clientParsed.amount));
            if (clientParsed.note) setNoteInput(clientParsed.note);
            return;
          }
        } catch (_) { }

        if (clientParsed.ownerName) {
          stopCamera();
          setResolvedPayee({
            recipient: clientParsed.recipient,
            ownerName: clientParsed.ownerName,
            verifiedLabel: 'UPI QR Payee',
            isRegisteredUser: false,
            selfQr: false,
            amount: clientParsed.amount ? Number(clientParsed.amount) : null,
            note: clientParsed.note
          });
          if (clientParsed.amount) setAmountInput(String(clientParsed.amount));
          return;
        }
      }

      setFeedback({
        type: 'error',
        text: err.response?.data?.message || 'Could not recognize this QR code. Please scan a valid UPI or ApnaPay QR.'
      });
    } finally {
      setResolving(false);
      isResolvingRef.current = false;
    }
  }, [stopCamera]);

  // Continuous dual-engine video frame scanner (BarcodeDetector + jsQR)
  useEffect(() => {
    if (!open || !cameraActive || resolvedPayee || rzpReceipt || showManual) return;

    const timer = setInterval(async () => {
      const video = videoRef.current;
      if (!video || video.readyState < 2 || !video.videoWidth || isResolvingRef.current) return;

      if (!canvasRef.current) {
        canvasRef.current = document.createElement('canvas');
      }
      const canvas = canvasRef.current;
      const w = Math.min(720, video.videoWidth);
      const h = Math.round((video.videoHeight / video.videoWidth) * w);
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(video, 0, 0, w, h);

      const raw = await decodeQrFromCanvas(canvas, ctx);
      if (raw) {
        resolveRawQrOrPayee(raw);
      }
    }, 240);

    return () => clearInterval(timer);
  }, [open, cameraActive, resolvedPayee, rzpReceipt, showManual, resolveRawQrOrPayee]);

  const handleToggleCameraFacing = () => {
    const next = facingMode === 'environment' ? 'user' : 'environment';
    setFacingMode(next);
    if (!resolvedPayee) {
      startCamera(next);
    }
  };

  const handleToggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks?.()[0];
    if (!track) return;
    const caps = typeof track.getCapabilities === 'function' ? track.getCapabilities() : {};
    if (!caps?.torch) {
      setFeedback({ type: 'error', text: 'Flashlight/torch is not supported on this camera.' });
      return;
    }
    try {
      const next = !torchOn;
      await track.applyConstraints({ advanced: [{ torch: next }] });
      setTorchOn(next);
    } catch (_) {
      setFeedback({ type: 'error', text: 'Unable to toggle flashlight.' });
    }
  };

  const handleGalleryUpload = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setFeedback(null);
    setResolving(true);
    try {
      const raw = await decodeQrFromImageFile(file);
      if (!raw) {
        setFeedback({ type: 'error', text: 'No readable QR code found in the selected image. Try a clearer QR screenshot.' });
        return;
      }
      await resolveRawQrOrPayee(raw);
    } catch (_) {
      setFeedback({ type: 'error', text: 'Failed to read the uploaded QR image.' });
    } finally {
      setResolving(false);
    }
  };

  const handleManualResolve = async (e) => {
    e?.preventDefault();
    if (!manualInput.trim()) {
      setFeedback({ type: 'error', text: 'Enter a 10-digit mobile number or UPI ID.' });
      return;
    }
    await resolveRawQrOrPayee(manualInput.trim());
  };

  const handlePayViaRazorpayLive = async () => {
    if (!resolvedPayee || payingRazorpay) return;
    if (resolvedPayee.selfQr) {
      setFeedback({ type: 'error', text: 'You cannot send payment to your own QR code.' });
      return;
    }
    const amt = parseFloat(amountInput);
    if (!amt || Number.isNaN(amt) || amt < 1) {
      setFeedback({ type: 'error', text: 'Enter a valid amount (minimum ₹1).' });
      return;
    }

    setFeedback(null);
    setPayingRazorpay(true);
    try {
      const orderRes = await razorpayService.createTransferOrder({
        recipient: resolvedPayee.recipient,
        recipientName: resolvedPayee.ownerName,
        amount: amt,
        note: noteInput.trim() || resolvedPayee.note || `QR Payment to ${resolvedPayee.ownerName}`
      });
      const orderData = orderRes?.data;
      if (!orderData?.orderId || !orderData?.keyId) {
        throw new Error(orderRes?.message || 'Unable to initiate Razorpay Live order.');
      }

      const rzpResp = await openRazorpayCheckout({
        keyId: orderData.keyId,
        orderId: orderData.orderId,
        amountPaise: orderData.amountPaise,
        currency: orderData.currency || 'INR',
        name: 'ApnaPay QR Payment',
        description: `Pay ${resolvedPayee.ownerName} (${resolvedPayee.recipient})`,
        prefill: {
          name: user?.fullName || user?.full_name || '',
          email: user?.email || '',
          contact: user?.phone || ''
        },
        notes: {
          purpose: 'money_transfer',
          recipient: resolvedPayee.recipient,
          recipientName: resolvedPayee.ownerName
        }
      });

      const verifyRes = await razorpayService.verifyTransfer({
        ...rzpResp,
        recipient: resolvedPayee.recipient,
        recipientName: resolvedPayee.ownerName,
        note: noteInput.trim() || resolvedPayee.note || `QR Payment to ${resolvedPayee.ownerName}`
      });

      setRzpReceipt({
        ...(verifyRes?.data || {}),
        ownerName: verifyRes?.data?.recipientName || resolvedPayee.ownerName,
        recipientIdentifier: verifyRes?.data?.recipientIdentifier || resolvedPayee.recipient,
        amount: amt
      });
      if (onPaymentSuccess) onPaymentSuccess(verifyRes?.data);
    } catch (err) {
      if (!err?.cancelled) {
        setFeedback({
          type: 'error',
          text: err?.response?.data?.message || err?.message || 'Razorpay payment failed.'
        });
      }
    } finally {
      setPayingRazorpay(false);
    }
  };

  const handlePayViaWallet = () => {
    if (!resolvedPayee) return;
    if (resolvedPayee.selfQr) {
      setFeedback({ type: 'error', text: 'You cannot send payment to your own QR code.' });
      return;
    }
    const amt = parseFloat(amountInput);
    if (!amt || Number.isNaN(amt) || amt < 1) {
      setFeedback({ type: 'error', text: 'Enter a valid amount (minimum ₹1).' });
      return;
    }
    onClose();
    navigate('/app/transfers', {
      state: {
        payee: resolvedPayee.recipient,
        payeeName: resolvedPayee.ownerName,
        amount: String(amt),
        note: noteInput.trim() || resolvedPayee.note || '',
        source: 'qr_scan'
      }
    });
  };

  const handleScanAgain = () => {
    setResolvedPayee(null);
    setRzpReceipt(null);
    setFeedback(null);
    setShowManual(false);
    startCamera(facingMode);
  };

  if (!open) return null;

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
          maxWidth: '450px',
          width: 'min(450px, calc(100vw - 24px))',
          background: '#081529',
          border: '1px solid #1B3B66',
          borderRadius: '20px',
          overflow: 'hidden',
          boxShadow: '0 24px 60px rgba(0,0,0,0.75)'
        }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header matching reference screenshot */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '16px 18px', borderBottom: '1px solid #142B4D' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div style={{
              width: '38px',
              height: '38px',
              borderRadius: '10px',
              background: 'rgba(0, 168, 255, 0.14)',
              border: '1px solid rgba(0, 213, 255, 0.35)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#00D5FF'
            }}>
              <QrCodeIcon size={20} />
            </div>
            <div>
              <h3 style={{ fontSize: '15.5px', fontWeight: '800', color: '#FFFFFF', margin: 0 }}>
                Scan &amp; Pay Any UPI QR
              </h3>
              <div style={{ fontSize: '11px', color: '#94A3B8', marginTop: '2px' }}>
                Supports BHIM UPI, PhonePe, GPay, Paytm &amp; ApnaPay QRs
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            style={{
              width: '32px',
              height: '32px',
              borderRadius: '8px',
              border: '1px solid #1E3A5F',
              background: '#0B1D36',
              color: '#CBD5E1',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer'
            }}
            title="Close"
          >
            <XIcon size={16} />
          </button>
        </div>

        <div style={{ padding: '16px 18px 18px' }}>
          {feedback && (
            <div style={{
              marginBottom: '12px',
              padding: '10px 12px',
              borderRadius: '10px',
              fontSize: '12.5px',
              display: 'flex',
              alignItems: 'flex-start',
              gap: '8px',
              background: feedback.type === 'error' ? 'rgba(239, 68, 68, 0.14)' : 'rgba(16, 185, 129, 0.14)',
              border: `1px solid ${feedback.type === 'error' ? 'rgba(239, 68, 68, 0.4)' : 'rgba(16, 185, 129, 0.4)'}`,
              color: feedback.type === 'error' ? '#FCA5A5' : '#A7F3D0'
            }}>
              <AlertCircle size={16} style={{ flexShrink: 0, marginTop: '1px' }} />
              <span>{feedback.text}</span>
            </div>
          )}

          {/* VIEW 3: RAZORPAY LIVE RECEIPT */}
          {rzpReceipt && (
            <div style={{ textAlign: 'center', padding: '8px 4px' }}>
              <div style={{ width: '54px', height: '54px', borderRadius: '50%', background: 'rgba(0, 229, 153, 0.16)', border: '1px solid rgba(0, 229, 153, 0.45)', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 12px', color: '#00E599' }}>
                <CheckCircle2 size={28} />
              </div>
              <div style={{ fontSize: '18px', fontWeight: '800', color: '#FFFFFF' }}>
                {formatINR(rzpReceipt.transferredAmount || rzpReceipt.amount)} Paid!
              </div>
              <div style={{ fontSize: '13px', color: '#00D5FF', fontWeight: '700', marginTop: '4px' }}>
                To {rzpReceipt.ownerName} ({rzpReceipt.recipientIdentifier})
              </div>

              <div style={{ marginTop: '14px', background: '#050E1E', border: '1px solid #17385D', borderRadius: '12px', padding: '12px', textAlign: 'left', fontSize: '12px', display: 'flex', flexDirection: 'column', gap: '7px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: '#94A3B8' }}>Payment Method</span>
                  <strong style={{ color: '#FFFFFF' }}>{rzpReceipt.paymentSource || 'Razorpay Live'}</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: '#94A3B8' }}>Razorpay Payment ID</span>
                  <strong style={{ color: '#00E599', fontFamily: 'monospace' }}>{rzpReceipt.razorpayPaymentId || rzpReceipt.rrn}</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: '#94A3B8' }}>Transaction Code</span>
                  <strong style={{ color: '#FFFFFF' }}>{rzpReceipt.transactionCode || rzpReceipt.referenceNumber}</strong>
                </div>
              </div>

              <div style={{ display: 'flex', gap: '10px', marginTop: '16px' }}>
                <button type="button" onClick={handleScanAgain} className="auth-button secondary" style={{ flex: 1, height: '40px', margin: 0, fontSize: '13px' }}>
                  Scan Another QR
                </button>
                <button type="button" onClick={onClose} className="auth-button primary" style={{ flex: 1, height: '40px', margin: 0, fontSize: '13px', background: 'linear-gradient(135deg, #087BFF, #00A8FF)', border: 'none' }}>
                  Done
                </button>
              </div>
            </div>
          )}

          {/* VIEW 2: RESOLVED QR PAYEE DETAILS & PAYMENT EXECUTION */}
          {!rzpReceipt && resolvedPayee && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div style={{
                background: '#050E1E',
                border: `1px solid ${resolvedPayee.selfQr ? '#EF4444' : 'rgba(0, 229, 153, 0.45)'}`,
                borderRadius: '14px',
                padding: '14px',
                display: 'flex',
                alignItems: 'center',
                gap: '12px'
              }}>
                <div style={{
                  width: '46px',
                  height: '46px',
                  borderRadius: '50%',
                  background: 'linear-gradient(135deg, #087BFF, #00D5FF)',
                  color: '#FFFFFF',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  fontSize: '17px',
                  fontWeight: '800',
                  flexShrink: 0
                }}>
                  {String(resolvedPayee.ownerName || 'U').slice(0, 2).toUpperCase()}
                </div>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                    <span style={{ fontSize: '16px', fontWeight: '800', color: '#FFFFFF' }}>
                      {resolvedPayee.ownerName}
                    </span>
                    <span style={{ fontSize: '10px', fontWeight: '800', color: '#00E599', background: 'rgba(0, 229, 153, 0.14)', padding: '2px 7px', borderRadius: '999px', display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                      <ShieldCheck size={11} /> {resolvedPayee.verifiedLabel || 'Verified'}
                    </span>
                  </div>
                  <div style={{ fontSize: '12.5px', color: '#00D5FF', fontFamily: 'monospace', marginTop: '3px', wordBreak: 'break-all' }}>
                    {resolvedPayee.recipient}
                  </div>
                </div>
              </div>

              <div>
                <label style={{ fontSize: '11.5px', fontWeight: '700', color: '#A9BDD7', display: 'block', marginBottom: '6px' }}>
                  Amount to Pay {resolvedPayee.ownerName} (₹)
                </label>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '8px', marginBottom: '8px' }}>
                  {['100', '250', '500', '1000'].map((amt) => (
                    <button
                      key={amt}
                      type="button"
                      disabled={resolvedPayee.amountLocked}
                      onClick={() => setAmountInput(amt)}
                      style={{
                        padding: '7px 0',
                        borderRadius: '8px',
                        border: amountInput === amt ? '1px solid #00D5FF' : '1px solid #17385D',
                        background: amountInput === amt ? 'rgba(0, 213, 255, 0.16)' : '#050E1E',
                        color: amountInput === amt ? '#00D5FF' : '#FFFFFF',
                        fontWeight: '700',
                        fontSize: '12.5px',
                        cursor: resolvedPayee.amountLocked ? 'not-allowed' : 'pointer'
                      }}
                    >
                      ₹{amt}
                    </button>
                  ))}
                </div>
                <input
                  type="number"
                  min="1"
                  max="100000"
                  disabled={resolvedPayee.amountLocked}
                  value={amountInput}
                  onChange={(e) => setAmountInput(e.target.value)}
                  style={{
                    width: '100%',
                    height: '42px',
                    background: '#050E1E',
                    border: '1px solid #1B3B66',
                    borderRadius: '10px',
                    padding: '0 12px',
                    color: '#FFFFFF',
                    fontSize: '15px',
                    fontWeight: '800',
                    outline: 'none',
                    boxSizing: 'border-box'
                  }}
                />
              </div>

              <input
                type="text"
                placeholder="Add payment note (optional)"
                value={noteInput}
                onChange={(e) => setNoteInput(e.target.value)}
                style={{
                  width: '100%',
                  height: '38px',
                  background: '#050E1E',
                  border: '1px solid #17385D',
                  borderRadius: '8px',
                  padding: '0 12px',
                  color: '#FFFFFF',
                  fontSize: '12.5px',
                  outline: 'none',
                  boxSizing: 'border-box'
                }}
              />

              <button
                type="button"
                disabled={payingRazorpay || resolvedPayee.selfQr}
                onClick={handlePayViaRazorpayLive}
                style={{
                  width: '100%',
                  height: '44px',
                  borderRadius: '10px',
                  border: 'none',
                  background: resolvedPayee.selfQr ? '#1E293B' : 'linear-gradient(135deg, #087BFF 0%, #00C6FF 100%)',
                  color: '#FFFFFF',
                  fontSize: '13.5px',
                  fontWeight: '800',
                  cursor: resolvedPayee.selfQr || payingRazorpay ? 'not-allowed' : 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '8px',
                  boxShadow: '0 6px 18px rgba(8, 123, 255, 0.35)'
                }}
              >
                <CreditCardIcon size={17} />
                <span>{payingRazorpay ? 'Opening Razorpay Live...' : `Pay ₹${amountInput || 0} via Razorpay Live`}</span>
              </button>

              <button
                type="button"
                disabled={payingRazorpay || resolvedPayee.selfQr}
                onClick={handlePayViaWallet}
                style={{
                  width: '100%',
                  height: '40px',
                  borderRadius: '10px',
                  border: '1px solid rgba(0, 229, 153, 0.4)',
                  background: 'rgba(0, 229, 153, 0.12)',
                  color: '#00E599',
                  fontSize: '13px',
                  fontWeight: '700',
                  cursor: resolvedPayee.selfQr || payingRazorpay ? 'not-allowed' : 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '8px'
                }}
              >
                <WalletIcon size={16} />
                <span>Pay using ApnaPay Wallet (MPIN)</span>
              </button>

              <button
                type="button"
                onClick={handleScanAgain}
                style={{ background: 'transparent', border: 'none', color: '#94A3B8', fontSize: '12px', fontWeight: '600', cursor: 'pointer', padding: '4px' }}
              >
                ← Scan a Different QR Code
              </button>
            </div>
          )}

          {/* VIEW 1: SCANNER CAMERA + GALLERY + DIRECT MOBILE/UPI (Matches Reference Image) */}
          {!rzpReceipt && !resolvedPayee && (
            <>
              {/* Camera Viewfinder */}
              <div style={{
                width: '100%',
                height: '250px',
                background: '#040B16',
                border: '1px solid #1B3B66',
                borderRadius: '16px',
                position: 'relative',
                overflow: 'hidden',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center'
              }}>
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  onLoadedMetadata={() => videoRef.current?.play().catch(() => { })}
                  style={{
                    position: 'absolute',
                    inset: 0,
                    width: '100%',
                    height: '100%',
                    objectFit: 'cover',
                    opacity: cameraActive ? 1 : 0,
                    transition: 'opacity 0.2s ease'
                  }}
                />

                {/* Torch floating corner control */}
                {cameraActive && (
                  <button
                    type="button"
                    onClick={handleToggleTorch}
                    title="Toggle Flashlight"
                    style={{
                      position: 'absolute',
                      top: '12px',
                      right: '12px',
                      zIndex: 5,
                      width: '34px',
                      height: '34px',
                      borderRadius: '50%',
                      border: `1px solid ${torchOn ? '#F59E0B' : 'rgba(255,255,255,0.22)'}`,
                      background: torchOn ? 'rgba(245, 158, 11, 0.25)' : 'rgba(5, 13, 27, 0.72)',
                      color: torchOn ? '#F59E0B' : '#00D5FF',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      cursor: 'pointer'
                    }}
                  >
                    <FlashlightIcon size={16} />
                  </button>
                )}

                {cameraActive ? (
                  <>
                    <div style={{ position: 'absolute', top: '20px', left: '20px', width: '28px', height: '28px', borderTop: '3px solid #00D5FF', borderLeft: '3px solid #00D5FF', borderTopLeftRadius: '6px', zIndex: 2 }} />
                    <div style={{ position: 'absolute', top: '20px', right: '20px', width: '28px', height: '28px', borderTop: '3px solid #00D5FF', borderRight: '3px solid #00D5FF', borderTopRightRadius: '6px', zIndex: 2 }} />
                    <div style={{ position: 'absolute', bottom: '20px', left: '20px', width: '28px', height: '28px', borderBottom: '3px solid #00D5FF', borderLeft: '3px solid #00D5FF', borderBottomLeftRadius: '6px', zIndex: 2 }} />
                    <div style={{ position: 'absolute', bottom: '20px', right: '20px', width: '28px', height: '28px', borderBottom: '3px solid #00D5FF', borderRight: '3px solid #00D5FF', borderBottomRightRadius: '6px', zIndex: 2 }} />
                    <div style={{ position: 'absolute', bottom: '10px', left: '50%', transform: 'translateX(-50%)', zIndex: 4, background: 'rgba(5, 13, 27, 0.8)', border: '1px solid rgba(0, 213, 255, 0.4)', color: '#00D5FF', padding: '3px 10px', borderRadius: '999px', fontSize: '11px', fontWeight: '700', whiteSpace: 'nowrap' }}>
                      {resolving ? 'Resolving QR Owner...' : 'Point camera inside frame'}
                    </div>
                  </>
                ) : (
                  <div style={{ position: 'relative', zIndex: 3, textAlign: 'center', padding: '0 22px' }}>
                    <Camera size={38} color="#00D5FF" style={{ margin: '0 auto 10px', opacity: 0.9 }} />
                    <div style={{ fontSize: '14px', fontWeight: '800', color: '#FFFFFF' }}>
                      {resolving ? 'Decoding QR Code...' : cameraError ? 'Camera Permission Required' : 'Starting live camera...'}
                    </div>
                    <div style={{ fontSize: '11.5px', color: '#94A3B8', marginTop: '4px', lineHeight: 1.4 }}>
                      {cameraError || 'Allow browser camera permission when prompted'}
                    </div>
                    {cameraError && (
                      <button
                        type="button"
                        onClick={() => startCamera(facingMode)}
                        style={{
                          marginTop: '10px',
                          padding: '5px 12px',
                          borderRadius: '999px',
                          border: '1px solid #00D5FF',
                          background: 'rgba(0, 213, 255, 0.14)',
                          color: '#00D5FF',
                          fontSize: '11.5px',
                          fontWeight: '700',
                          cursor: 'pointer',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '5px'
                        }}
                      >
                        <RefreshCw size={12} /> Retry Camera
                      </button>
                    )}
                  </div>
                )}
              </div>

              {/* Dual Action Buttons exactly like screenshot: Front Camera | Upload from Gallery */}
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                style={{ display: 'none' }}
                onChange={handleGalleryUpload}
              />
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', marginTop: '12px' }}>
                <button
                  type="button"
                  onClick={handleToggleCameraFacing}
                  style={{
                    height: '40px',
                    borderRadius: '10px',
                    border: '1px solid #1E3A5F',
                    background: '#0A1A32',
                    color: '#E2E8F0',
                    fontSize: '12.5px',
                    fontWeight: '700',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '7px',
                    cursor: 'pointer'
                  }}
                >
                  <Camera size={15} color="#94A3B8" />
                  <span>{facingMode === 'environment' ? 'Front Camera' : 'Back Camera'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  style={{
                    height: '40px',
                    borderRadius: '10px',
                    border: '1px solid rgba(0, 168, 255, 0.5)',
                    background: 'rgba(0, 119, 255, 0.14)',
                    color: '#38BDF8',
                    fontSize: '12.5px',
                    fontWeight: '700',
                    display: 'inline-flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '7px',
                    cursor: 'pointer'
                  }}
                >
                  <ImageIcon size={15} />
                  <span>Upload from Gallery</span>
                </button>
              </div>

              {/* Bottom Action Bar matching screenshot */}
              <button
                type="button"
                onClick={() => setShowManual((prev) => !prev)}
                style={{
                  width: '100%',
                  marginTop: '10px',
                  height: '40px',
                  borderRadius: '10px',
                  border: '1px solid #1B3B66',
                  background: '#050E1E',
                  color: '#CBD5E1',
                  fontSize: '12.5px',
                  fontWeight: '700',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '6px'
                }}
              >
                <span>Or Pay Directly via Mobile Number / UPI ID</span>
                <ArrowRight size={14} />
              </button>

              {showManual && (
                <form onSubmit={handleManualResolve} style={{ marginTop: '12px', display: 'flex', gap: '8px' }}>
                  <input
                    type="text"
                    placeholder="Enter 10-digit mobile or UPI ID (e.g. name@okaxis)"
                    value={manualInput}
                    onChange={(e) => setManualInput(e.target.value)}
                    style={{
                      flex: 1,
                      height: '40px',
                      background: '#050E1E',
                      border: '1px solid #1B3B66',
                      borderRadius: '10px',
                      padding: '0 12px',
                      color: '#FFFFFF',
                      fontSize: '13px',
                      outline: 'none'
                    }}
                    autoFocus
                  />
                  <button
                    type="submit"
                    disabled={resolving}
                    style={{
                      height: '40px',
                      padding: '0 16px',
                      borderRadius: '10px',
                      border: 'none',
                      background: 'linear-gradient(135deg, #087BFF, #00D5FF)',
                      color: '#FFFFFF',
                      fontSize: '12.5px',
                      fontWeight: '800',
                      cursor: 'pointer',
                      whiteSpace: 'nowrap'
                    }}
                  >
                    {resolving ? 'Checking...' : 'Verify'}
                  </button>
                </form>
              )}
            </>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}
