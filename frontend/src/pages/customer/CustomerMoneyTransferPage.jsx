import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import DashboardLayout from '../../components/layout/DashboardLayout';
import MpinModal from '../../components/MpinModal';
import walletService from '../../services/walletService';
import mpinService from '../../services/mpinService';
import transactionService from '../../services/transactionService';
import razorpayService from '../../services/razorpayService';
import payoutService from '../../services/payoutService';
import openRazorpayCheckout from '../../utils/razorpayCheckout';
import {
  SendIcon,
  SmartphoneIcon,
  WalletIcon,
  CreditCardIcon,
  CheckCircleIcon,
  AlertCircleIcon,
  RefreshCwIcon,
  DownloadIcon,
  ShareIcon,
  ShieldCheckIcon,
  ArrowLeftIcon,
  HistoryIcon,
  UserIcon,
  CopyIcon,
  CheckIcon
} from '../../components/Icons';

const formatINR = (val) => {
  const num = parseFloat(val) || 0;
  return `₹${num.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
};

const formatDateTimeIST = (isoOrDate) => {
  const d = isoOrDate ? new Date(isoOrDate) : new Date();
  if (Number.isNaN(d.getTime())) return 'N/A';
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true
  });
};

const validateRecipientClient = (val) => {
  const raw = String(val || '').trim();
  if (!raw) return { valid: false, message: 'Please enter a 10-digit mobile number or UPI ID.' };
  if (raw.toUpperCase().startsWith('WLT-') || raw.toUpperCase().startsWith('#WLT-')) {
    const idDigits = raw.replace(/\D/g, '');
    if (!idDigits) return { valid: false, message: 'Enter a valid Wallet ID (e.g. WLT-12).' };
    return { valid: true, normalized: raw.toUpperCase(), type: 'Wallet Transfer' };
  }
  if (raw.includes('@')) {
    const cleaned = raw.toLowerCase();
    if (!/^[a-z0-9._-]{2,}@[a-z0-9]{2,}$/i.test(cleaned)) {
      return { valid: false, message: 'Enter a valid UPI ID (e.g. name@apnapay or 9876543210@upi).' };
    }
    return { valid: true, normalized: cleaned, type: 'UPI Transfer' };
  }
  const digits = raw.replace(/\D/g, '');
  const mobile = digits.length === 12 && digits.startsWith('91') ? digits.slice(2) : digits;
  if (!/^[6-9]\d{9}$/.test(mobile)) {
    return { valid: false, message: 'Enter a valid 10-digit Indian mobile number or UPI ID.' };
  }
  return { valid: true, normalized: mobile, type: 'Mobile Number Transfer' };
};

const buildIdempotencyKey = () =>
  `TRF-${Date.now()}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;

const CustomerMoneyTransferPage = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const { user } = useAuth();

  // Wizard Steps: 'form' | 'confirm' | 'processing' | 'result'
  const [step, setStep] = useState('form');

  // Form inputs
  const [transferRail, setTransferRail] = useState('mobile_upi'); // 'mobile_upi' | 'bank_payout'
  const [recipientInput, setRecipientInput] = useState('');
  const [bankAccountNumber, setBankAccountNumber] = useState('');
  const [bankIfsc, setBankIfsc] = useState('');
  const [bankAccountName, setBankAccountName] = useState('');
  const [bankTransferMode, setBankTransferMode] = useState('IMPS');
  const [amountInput, setAmountInput] = useState('500');
  const [noteInput, setNoteInput] = useState('');
  const [paymentSource, setPaymentSource] = useState('wallet'); // 'wallet' | 'zuelpay_upi' | 'zuelpay_bank' | 'razorpay'
  const [formError, setFormError] = useState('');

  // Recipient lookup state
  const [lookingUp, setLookingUp] = useState(false);
  const [recipientInfo, setRecipientInfo] = useState(null);

  // Wallet & MPIN state
  const [walletBalance, setWalletBalance] = useState(0);
  const [loadingWallet, setLoadingWallet] = useState(true);
  const [mpinSet, setMpinSet] = useState(false);
  const [mpinInput, setMpinInput] = useState('');
  const [mpinError, setMpinError] = useState('');
  const [mpinLockSeconds, setMpinLockSeconds] = useState(0);
  const [mpinModal, setMpinModal] = useState({
    open: false,
    mode: 'set',
    summaryRows: [],
    actionLabel: ''
  });

  // Processing & Result state
  const [submitting, setSubmitting] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState(buildIdempotencyKey);
  const [resultData, setResultData] = useState(null);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [recentTransfers, setRecentTransfers] = useState([]);
  const [toastMsg, setToastMsg] = useState('');
  const [copiedRef, setCopiedRef] = useState(false);

  const inFlightRef = useRef(false);
  const prefillHandledRef = useRef(false);

  const showToast = (msg) => {
    setToastMsg(msg);
    setTimeout(() => {
      setToastMsg((cur) => (cur === msg ? '' : cur));
    }, 3000);
  };

  const loadWalletAndHistory = useCallback(async () => {
    setLoadingWallet(true);
    try {
      const [balRes, mpinRes, txnRes] = await Promise.allSettled([
        walletService.getBalance(),
        mpinService.getStatus(),
        transactionService.getTransactions({ type: 'transfer', limit: 6 })
      ]);

      if (balRes.status === 'fulfilled') {
        const rawBal = balRes.value?.data?.availableBalance ?? balRes.value?.data?.balance ?? 0;
        setWalletBalance(parseFloat(rawBal) || 0);
      }
      if (mpinRes.status === 'fulfilled' && mpinRes.value?.data) {
        setMpinSet(Boolean(mpinRes.value.data.mpinSet));
        setMpinLockSeconds(mpinRes.value.data.isLocked ? Number(mpinRes.value.data.remainingSeconds || 0) : 0);
      }
      if (txnRes.status === 'fulfilled') {
        const list = txnRes.value?.data?.transactions || txnRes.value?.data || [];
        setRecentTransfers(Array.isArray(list) ? list.slice(0, 6) : []);
      }
    } catch (_) {
    } finally {
      setLoadingWallet(false);
    }
  }, []);

  useEffect(() => {
    loadWalletAndHistory();
  }, [loadWalletAndHistory]);

  useEffect(() => {
    if (mpinLockSeconds <= 0) return;
    const t = setInterval(() => {
      setMpinLockSeconds((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => clearInterval(t);
  }, [mpinLockSeconds]);

  const resolveRecipient = useCallback(async (rawVal, fallbackName = null) => {
    const check = validateRecipientClient(rawVal);
    if (!check.valid) {
      setRecipientInfo(null);
      return { valid: false, message: check.message };
    }
    setLookingUp(true);
    try {
      const res = await walletService.lookupRecipient(check.normalized);
      if (res?.success && res.data) {
        const merged = {
          ...res.data,
          recipientName: res.data.recipientName || fallbackName || null,
          verifiedLabel: res.data.isRegisteredUser
            ? res.data.verifiedLabel
            : (fallbackName ? 'UPI QR Verified Payee' : res.data.verifiedLabel)
        };
        setRecipientInfo(merged);
        return { valid: true, data: merged };
      }
    } catch (err) {
      const fallback = {
        recipient: check.normalized,
        transferType: check.type,
        isRegisteredUser: false,
        selfTransfer: false,
        recipientName: fallbackName || null,
        verifiedLabel: fallbackName ? 'UPI QR Verified Payee' : 'Demo UPI / Mobile Recipient'
      };
      setRecipientInfo(fallback);
      return { valid: true, data: fallback };
    } finally {
      setLookingUp(false);
    }
    return { valid: true, data: null };
  }, []);

  // Auto-populate when redirected from "Scan & Pay" / "To Mobile Number" modal
  useEffect(() => {
    if (prefillHandledRef.current) return;
    const statePayee = location.state?.payee;
    const stateAmount = location.state?.amount;
    const statePayeeName = location.state?.payeeName || null;
    const stateNote = location.state?.note || '';
    if (!statePayee && !stateAmount) return;

    prefillHandledRef.current = true;
    const cleanedPayee = String(statePayee || '').trim();
    const cleanedAmt = String(stateAmount || '500').trim();
    if (cleanedPayee) setRecipientInput(cleanedPayee);
    if (cleanedAmt) setAmountInput(cleanedAmt);
    if (stateNote) setNoteInput(String(stateNote));

    if (cleanedPayee) {
      const check = validateRecipientClient(cleanedPayee);
      const parsedAmt = parseFloat(cleanedAmt);
      if (check.valid && parsedAmt >= 1) {
        resolveRecipient(cleanedPayee, statePayeeName).then((lookup) => {
          if (lookup?.data?.selfTransfer) {
            setFormError('Cannot transfer to your own mobile number or UPI ID.');
            setStep('form');
          } else {
            setIdempotencyKey(buildIdempotencyKey());
            setStep('confirm');
          }
        });
      }
    }
  }, [location.state, resolveRecipient]);

  // Debounced lookup while typing recipient in form step
  useEffect(() => {
    if (step !== 'form') return;
    const check = validateRecipientClient(recipientInput);
    if (!check.valid) {
      setRecipientInfo(null);
      return;
    }
    const timer = setTimeout(() => {
      resolveRecipient(recipientInput);
    }, 350);
    return () => clearTimeout(timer);
  }, [recipientInput, step, resolveRecipient]);

  const handleReviewTransfer = async (e) => {
    e?.preventDefault();
    setFormError('');

    const amt = parseFloat(amountInput);
    if (!amt || Number.isNaN(amt) || amt < 1) {
      setFormError('Please enter a valid transfer amount (minimum ₹1).');
      return;
    }
    if (amt > 100000) {
      setFormError('Maximum transfer limit per transaction is ₹1,00,000.');
      return;
    }

    if (transferRail === 'bank_payout') {
      const cleanAcc = bankAccountNumber.replace(/\D/g, '');
      const cleanIfsc = bankIfsc.trim().toUpperCase();
      const cleanHolder = bankAccountName.trim();
      if (!/^\d{9,18}$/.test(cleanAcc)) {
        setFormError('Enter a valid 9 to 18 digit Bank Account Number.');
        return;
      }
      if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(cleanIfsc)) {
        setFormError('Enter a valid 11-character IFSC Code (e.g., SBIN0010538).');
        return;
      }
      if (cleanHolder.length < 2) {
        setFormError('Enter beneficiary Account Holder Name.');
        return;
      }
      if (!loadingWallet && amt > walletBalance) {
        setFormError(`Insufficient ApnaPay Wallet balance (${formatINR(walletBalance)} available) for Bank Payout.`);
        return;
      }
      setPaymentSource('zuelpay_bank');
      setRecipientInfo({
        recipient: `${cleanHolder} (XXXX${cleanAcc.slice(-4)})`,
        recipientName: cleanHolder,
        transferType: `Bank ${bankTransferMode} Payout (ZuelPay)`,
        isRegisteredUser: false,
        selfTransfer: false
      });
      setMpinInput('');
      setMpinError('');
      setIdempotencyKey(buildIdempotencyKey());
      setStep('confirm');
      return;
    }

    const recCheck = validateRecipientClient(recipientInput);
    if (!recCheck.valid) {
      setFormError(recCheck.message);
      return;
    }

    if ((paymentSource === 'wallet' || paymentSource === 'zuelpay_upi') && !loadingWallet && amt > walletBalance) {
      setFormError(`Insufficient ApnaPay Wallet balance (${formatINR(walletBalance)} available). Switch to Razorpay Payment Gateway below or enter a lower amount.`);
      return;
    }

    if (paymentSource === 'zuelpay_upi' && !recCheck.normalized.includes('@')) {
      setFormError('ZuelPay Live UPI Payout requires a valid UPI VPA (e.g., name@okicici or 9051689072@ptyes).');
      return;
    }

    const lookup = await resolveRecipient(recCheck.normalized);
    if (lookup?.data?.selfTransfer) {
      setFormError('Cannot transfer money to your own mobile number or UPI ID.');
      return;
    }

    setMpinInput('');
    setMpinError('');
    setIdempotencyKey(buildIdempotencyKey());
    setStep('confirm');
  };

  const executeTransfer = async (pinToUse) => {
    if (inFlightRef.current || submitting) return;

    const amt = parseFloat(amountInput);
    const recCheck = validateRecipientClient(recipientInput);
    if (!recCheck.valid) {
      setFormError(recCheck.message);
      setStep('form');
      return;
    }

    inFlightRef.current = true;
    setSubmitting(true);
    setMpinError('');
    setStep('processing');

    try {
      const res = await walletService.transfer({
        recipient: recCheck.normalized,
        recipientName: recipientInfo?.recipientName || null,
        amount: amt,
        note: noteInput.trim(),
        mpin: pinToUse,
        idempotencyKey
      });

      const payload = res?.data || {};
      const backendStatus = String(payload.status || (res?.success ? 'SUCCESS' : 'FAILED')).toUpperCase();

      setResultData({
        status: backendStatus === 'COMPLETED' ? 'SUCCESS' : backendStatus,
        transactionId: payload.transactionId || null,
        transactionCode: payload.transactionCode || (payload.transactionId ? `TXN${payload.transactionId}` : null),
        referenceNumber: payload.referenceNumber || idempotencyKey,
        rrn: payload.rrn || payload.utrNumber || null,
        transferredAmount: Number(payload.transferredAmount ?? amt),
        fee: Number(payload.fee ?? 0),
        totalDebit: Number(payload.totalDebit ?? amt),
        recipientName: payload.recipientName || recipientInfo?.recipientName || null,
        recipientIdentifier: payload.recipientIdentifier || recCheck.normalized,
        transferType: payload.transferType || recipientInfo?.transferType || recCheck.type,
        paymentSource: payload.paymentSource || 'ApnaPay Wallet',
        availableBalance: payload.availableBalance,
        note: payload.note ?? noteInput.trim(),
        timestamp: payload.timestamp || new Date().toISOString(),
        message: res?.message || 'Money sent successfully',
        refundStatus: payload.refundStatus || null
      });

      if (payload.availableBalance !== undefined) {
        setWalletBalance(parseFloat(payload.availableBalance) || 0);
      }
      setMpinInput('');
      setStep('result');
      loadWalletAndHistory();
    } catch (err) {
      const resp = err?.response?.data;
      if (resp?.code === 'MPIN_NOT_SET') {
        setMpinSet(false);
        setStep('confirm');
        setMpinModal({
          open: true,
          mode: 'set',
          summaryRows: [
            { label: 'Recipient', value: recipientInfo?.recipientName ? `${recipientInfo.recipientName} (${recCheck.normalized})` : recCheck.normalized },
            { label: 'Transfer Amount', value: formatINR(amt), highlight: true }
          ],
          actionLabel: `Set MPIN & Pay ${formatINR(amt)}`
        });
      } else if (err?.response?.status === 401 || resp?.code === 'INVALID_MPIN' || resp?.code === 'MPIN_LOCKED' || resp?.isLocked) {
        if (resp?.isLocked || resp?.code === 'MPIN_LOCKED') {
          setMpinLockSeconds(Number(resp?.remainingSeconds || 900));
        }
        setMpinInput('');
        setMpinError(resp?.message || 'Incorrect MPIN. Please try again.');
        setStep('confirm');
      } else {
        setResultData({
          status: 'FAILED',
          transactionId: resp?.data?.transactionId || null,
          transactionCode: resp?.data?.transactionCode || null,
          referenceNumber: idempotencyKey,
          rrn: resp?.data?.rrn || null,
          transferredAmount: amt,
          fee: 0,
          totalDebit: amt,
          recipientName: recipientInfo?.recipientName || null,
          recipientIdentifier: recCheck.normalized,
          transferType: recipientInfo?.transferType || recCheck.type,
          paymentSource: 'ApnaPay Wallet',
          note: noteInput.trim(),
          timestamp: new Date().toISOString(),
          failureReason: resp?.message || err?.message || 'Transfer could not be completed.',
          refundStatus: resp?.data?.refundStatus || null
        });
        setStep('result');
      }
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
    }
  };

  const executeRazorpayTransfer = async () => {
    if (inFlightRef.current || submitting) return;

    const amt = parseFloat(amountInput);
    const recCheck = validateRecipientClient(recipientInput);
    if (!recCheck.valid) {
      setFormError(recCheck.message);
      setStep('form');
      return;
    }

    inFlightRef.current = true;
    setSubmitting(true);
    setMpinError('');

    try {
      const orderRes = await razorpayService.createTransferOrder({
        recipient: recCheck.normalized,
        recipientName: recipientInfo?.recipientName || null,
        amount: amt,
        note: noteInput.trim()
      });
      const orderData = orderRes?.data;
      if (!orderData?.orderId || !orderData?.keyId) {
        throw new Error(orderRes?.message || 'Unable to initiate Razorpay checkout.');
      }

      const rzpResp = await openRazorpayCheckout({
        keyId: orderData.keyId,
        orderId: orderData.orderId,
        amountPaise: orderData.amountPaise,
        currency: orderData.currency || 'INR',
        name: 'ApnaPay Money Transfer',
        description: `Send ₹${amt.toLocaleString('en-IN')} to ${recipientInfo?.recipientName || recCheck.normalized}`,
        prefill: {
          name: user?.fullName || user?.full_name || '',
          email: user?.email || '',
          contact: user?.phone || ''
        },
        notes: { purpose: 'money_transfer', recipient: recCheck.normalized }
      });

      setStep('processing');
      const verifyRes = await razorpayService.verifyTransfer({
        ...rzpResp,
        recipient: recCheck.normalized,
        recipientName: recipientInfo?.recipientName || null,
        note: noteInput.trim()
      });
      const payload = verifyRes?.data || {};
      const backendStatus = String(payload.status || (verifyRes?.success ? 'SUCCESS' : 'FAILED')).toUpperCase();

      setResultData({
        status: backendStatus === 'COMPLETED' ? 'SUCCESS' : backendStatus,
        transactionId: payload.transactionId || null,
        transactionCode: payload.transactionCode || (payload.transactionId ? `TXN${payload.transactionId}` : null),
        referenceNumber: payload.referenceNumber || orderData.receipt || rzpResp.razorpay_order_id,
        rrn: payload.rrn || payload.utrNumber || rzpResp.razorpay_payment_id,
        transferredAmount: Number(payload.transferredAmount ?? amt),
        fee: Number(payload.fee ?? 0),
        totalDebit: Number(payload.totalDebit ?? amt),
        recipientName: payload.recipientName || recipientInfo?.recipientName || null,
        recipientIdentifier: payload.recipientIdentifier || recCheck.normalized,
        transferType: payload.transferType || recipientInfo?.transferType || recCheck.type,
        paymentSource: payload.paymentSource || 'Razorpay Live Gateway',
        note: payload.note ?? noteInput.trim(),
        timestamp: payload.timestamp || new Date().toISOString(),
        message: verifyRes?.message || 'Money sent successfully via Razorpay',
        refundStatus: payload.refundStatus || null
      });
      setStep('result');
      loadWalletAndHistory();
    } catch (err) {
      if (err?.cancelled) {
        setMpinError('Razorpay payment cancelled. You can retry or switch to ApnaPay Wallet.');
        setStep('confirm');
      } else {
        const resp = err?.response?.data;
        setResultData({
          status: 'FAILED',
          transactionId: resp?.data?.transactionId || null,
          transactionCode: resp?.data?.transactionCode || null,
          referenceNumber: idempotencyKey,
          rrn: null,
          transferredAmount: amt,
          fee: 0,
          totalDebit: amt,
          recipientName: recipientInfo?.recipientName || null,
          recipientIdentifier: recCheck.normalized,
          transferType: recipientInfo?.transferType || recCheck.type,
          paymentSource: 'Razorpay Live Gateway',
          note: noteInput.trim(),
          timestamp: new Date().toISOString(),
          failureReason: resp?.message || err?.message || 'Razorpay transfer failed.',
          refundStatus: resp?.data?.refundStatus || null
        });
        setStep('result');
      }
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
    }
  };

  const executeZuelpayPayout = async (pinToUse, mode) => {
    if (inFlightRef.current || submitting) return;
    const amt = parseFloat(amountInput);
    inFlightRef.current = true;
    setSubmitting(true);
    setMpinError('');
    setStep('processing');

    try {
      const res = mode === 'BANK'
        ? await payoutService.initiateBankPayout({
            account: bankAccountNumber.replace(/\D/g, ''),
            accountName: bankAccountName.trim(),
            ifsc: bankIfsc.trim().toUpperCase(),
            paymentType: bankTransferMode,
            mobile: user?.phone || '',
            email: user?.email || '',
            amount: amt,
            remark: noteInput.trim() || 'ApnaPay Bank Payout',
            mpin: pinToUse,
            idempotencyKey
          })
        : await payoutService.initiateUpiPayout({
            vpa: recipientInput.trim().toLowerCase(),
            mobile: user?.phone || '',
            accountName: recipientInfo?.recipientName || 'UPI Beneficiary',
            amount: amt,
            mpin: pinToUse,
            idempotencyKey
          });

      const payload = res?.data || {};
      const st = String(res?.status || payload.status || (res?.success ? 'SUCCESS' : 'FAILED')).toUpperCase();
      setResultData({
        status: st,
        payoutType: mode,
        agentId: payload.agentId || payload.referenceNumber,
        transactionId: payload.transactionId || null,
        transactionCode: payload.transactionCode || (payload.transactionId ? `TXN${payload.transactionId}` : null),
        referenceNumber: payload.agentId || payload.referenceNumber || idempotencyKey,
        rrn: payload.utrNumber || payload.tlid || null,
        transferredAmount: Number(payload.transferredAmount ?? amt),
        fee: 0,
        totalDebit: Number(payload.totalDebit ?? amt),
        recipientName: payload.recipientName || recipientInfo?.recipientName || null,
        recipientIdentifier: payload.recipientIdentifier || (mode === 'BANK' ? `XXXX${bankAccountNumber.slice(-4)} / ${bankIfsc.toUpperCase()}` : recipientInput.trim()),
        transferType: payload.transferType || (mode === 'BANK' ? `ZuelPay ${bankTransferMode} Bank Payout` : 'ZuelPay UPI Payout'),
        paymentSource: payload.paymentSource || `ApnaPay Wallet → ZuelPay ${mode}`,
        availableBalance: payload.availableBalance,
        note: noteInput.trim(),
        timestamp: payload.timestamp || new Date().toISOString(),
        message: res?.message || 'Payout processed',
        refundStatus: payload.refunded ? 'Refunded to Wallet' : null
      });
      if (payload.availableBalance !== undefined) {
        setWalletBalance(parseFloat(payload.availableBalance) || 0);
      }
      setMpinInput('');
      setStep('result');
      loadWalletAndHistory();
    } catch (err) {
      const resp = err?.response?.data;
      if (resp?.code === 'MPIN_NOT_SET') {
        setMpinSet(false);
        setStep('confirm');
        setMpinModal({
          open: true,
          mode: 'set',
          summaryRows: [
            { label: 'Recipient', value: recipientInfo?.recipient || recipientInput.trim() },
            { label: 'Transfer Amount', value: formatINR(amt), highlight: true }
          ],
          actionLabel: `Set MPIN & Pay ${formatINR(amt)}`
        });
      } else if (err?.response?.status === 401 || resp?.code === 'INVALID_MPIN' || resp?.code === 'MPIN_LOCKED' || resp?.isLocked) {
        if (resp?.isLocked || resp?.code === 'MPIN_LOCKED') {
          setMpinLockSeconds(Number(resp?.remainingSeconds || 900));
        }
        setMpinInput('');
        setMpinError(resp?.message || 'Incorrect MPIN. Please try again.');
        setStep('confirm');
      } else {
        setResultData({
          status: 'FAILED',
          payoutType: mode,
          agentId: resp?.data?.agentId || null,
          transactionId: resp?.data?.transactionId || null,
          transactionCode: resp?.data?.transactionId ? `TXN${resp.data.transactionId}` : null,
          referenceNumber: resp?.data?.referenceNumber || idempotencyKey,
          rrn: resp?.data?.tlid || null,
          transferredAmount: amt,
          fee: 0,
          totalDebit: amt,
          recipientName: recipientInfo?.recipientName || null,
          recipientIdentifier: mode === 'BANK' ? `XXXX${bankAccountNumber.slice(-4)} / ${bankIfsc.toUpperCase()}` : recipientInput.trim(),
          transferType: mode === 'BANK' ? `ZuelPay ${bankTransferMode} Bank Payout` : 'ZuelPay UPI Payout',
          paymentSource: `ApnaPay Wallet → ZuelPay ${mode}`,
          note: noteInput.trim(),
          timestamp: new Date().toISOString(),
          failureReason: resp?.message || err?.message || 'Payout failed.',
          refundStatus: resp?.refunded ? 'Refunded to Wallet' : null
        });
        setStep('result');
        loadWalletAndHistory();
      }
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
    }
  };

  const handleConfirmAndPay = async (e) => {
    e?.preventDefault();
    if (submitting || inFlightRef.current) return;

    if (paymentSource === 'razorpay') {
      await executeRazorpayTransfer();
      return;
    }

    if (!loadingWallet && parsedAmt > walletBalance) {
      setMpinError(`Insufficient ApnaPay Wallet balance (${formatINR(walletBalance)} available). Switch to Razorpay Payment Gateway above to pay via UPI/Card/NetBanking.`);
      return;
    }

    if (!mpinSet) {
      setMpinModal({
        open: true,
        mode: 'set',
        summaryRows: [
          { label: 'Recipient', value: recipientInfo?.recipientName ? `${recipientInfo.recipientName} (${recipientInput.trim()})` : (recipientInfo?.recipient || recipientInput.trim()) },
          { label: 'Transfer Amount', value: formatINR(amountInput), highlight: true }
        ],
        actionLabel: `Set MPIN & Pay ${formatINR(amountInput)}`
      });
      return;
    }

    if (!/^\d{4}$/.test(mpinInput)) {
      setMpinError('Please enter your 4-digit ApnaPay Payment MPIN.');
      return;
    }

    if (paymentSource === 'zuelpay_upi') {
      await executeZuelpayPayout(mpinInput, 'UPI');
      return;
    }
    if (paymentSource === 'zuelpay_bank') {
      await executeZuelpayPayout(mpinInput, 'BANK');
      return;
    }

    await executeTransfer(mpinInput);
  };

  const handleCheckPendingStatus = async () => {
    if (checkingStatus) return;
    setCheckingStatus(true);
    try {
      if (resultData?.payoutType && resultData?.agentId) {
        const res = resultData.payoutType === 'BANK'
          ? await payoutService.checkBankStatus({ agentId: resultData.agentId })
          : await payoutService.checkUpiStatus({ agentId: resultData.agentId });
        const d = res?.data;
        if (d) {
          const normalized = String(d.status || 'PENDING').toUpperCase();
          setResultData((prev) => ({
            ...prev,
            status: normalized,
            rrn: d.utr || d.tlid || prev.rrn,
            message: d.message || prev.message,
            refundStatus: normalized === 'FAILED' ? 'Refunded to Wallet' : prev.refundStatus
          }));
          showToast(`Live ZuelPay status: ${normalized}`);
          loadWalletAndHistory();
        }
        return;
      }

      if (!resultData?.transactionId) return;
      const res = await transactionService.getTransactionById(resultData.transactionId);
      const txn = res?.data;
      if (txn) {
        const st = String(txn.status || '').toUpperCase();
        const normalized = st === 'COMPLETED' || st === 'SUCCESS' ? 'SUCCESS' : st === 'FAILED' ? 'FAILED' : 'PENDING';
        setResultData((prev) => ({
          ...prev,
          status: normalized,
          rrn: txn.providerReference || prev.rrn,
          timestamp: txn.createdAt || prev.timestamp,
          refundStatus: txn.refundDetails?.status || prev.refundStatus
        }));
        showToast(`Current transaction status: ${normalized}`);
      }
    } catch (err) {
      showToast(err?.response?.data?.message || 'Unable to fetch latest status right now.');
    } finally {
      setCheckingStatus(false);
    }
  };

  const handleDownloadReceipt = () => {
    if (!resultData) return;
    const safeHtml = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>ApnaPay Receipt - ${resultData.referenceNumber || ''}</title>
  <style>
    body { font-family: Arial, sans-serif; background: #f8fafc; color: #0f172a; padding: 32px; }
    .card { max-width: 520px; margin: 0 auto; background: #fff; border: 1px solid #cbd5e1; border-radius: 14px; padding: 28px; }
    .brand { font-size: 22px; font-weight: 800; color: #0284c7; margin-bottom: 4px; }
    .sub { font-size: 12px; color: #64748b; margin-bottom: 20px; }
    .amount { font-size: 32px; font-weight: 800; color: #059669; margin: 10px 0 4px; }
    .status { display: inline-block; padding: 4px 12px; border-radius: 999px; font-size: 11px; font-weight: 700; background: #dcfce7; color: #166534; }
    table { width: 100%; border-collapse: collapse; margin-top: 20px; font-size: 13px; }
    td { padding: 10px 4px; border-bottom: 1px solid #e2e8f0; }
    td:first-child { color: #64748b; }
    td:last-child { text-align: right; font-weight: 600; color: #0f172a; }
    .footer { margin-top: 20px; font-size: 11px; color: #64748b; text-align: center; }
  </style>
</head>
<body>
  <div class="card">
    <div class="brand">ApnaPay</div>
    <div class="sub">Money Transfer Transaction Receipt</div>
    <div class="status">${resultData.status}</div>
    <div class="amount">${formatINR(resultData.transferredAmount)}</div>
    <table>
      ${resultData.recipientName ? `<tr><td>Recipient Name</td><td>${resultData.recipientName}</td></tr>` : ''}
      <tr><td>Mobile / UPI ID</td><td>${resultData.recipientIdentifier || ''}</td></tr>
      <tr><td>Transfer Type</td><td>${resultData.transferType || 'Mobile Number Transfer'}</td></tr>
      <tr><td>Transaction ID</td><td>${resultData.transactionCode || resultData.transactionId || 'N/A'}</td></tr>
      <tr><td>Reference ID</td><td>${resultData.referenceNumber || 'N/A'}</td></tr>
      <tr><td>UPI Ref / RRN</td><td>${resultData.rrn || 'N/A'}</td></tr>
      <tr><td>Payment Source</td><td>${resultData.paymentSource || 'ApnaPay Wallet'}</td></tr>
      <tr><td>Date &amp; Time</td><td>${formatDateTimeIST(resultData.timestamp)}</td></tr>
      ${resultData.note ? `<tr><td>Remarks</td><td>${resultData.note}</td></tr>` : ''}
    </table>
    <div class="footer">Demo Payment Receipt generated by ApnaPay • Safe digital record</div>
  </div>
  <script>window.onload = function() { window.print(); };</script>
</body>
</html>`;

    const win = window.open('', '_blank', 'width=640,height=760');
    if (win) {
      win.document.open();
      win.document.write(safeHtml);
      win.document.close();
      return;
    }

    const blob = new Blob([safeHtml], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ApnaPay-Receipt-${resultData.referenceNumber || Date.now()}.html`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleShareReceipt = async () => {
    if (!resultData) return;
    const summaryLines = [
      `ApnaPay Payment Receipt (${resultData.status})`,
      `Amount: ${formatINR(resultData.transferredAmount)}`,
      resultData.recipientName ? `Recipient: ${resultData.recipientName} (${resultData.recipientIdentifier})` : `Recipient: ${resultData.recipientIdentifier}`,
      `Transaction ID: ${resultData.transactionCode || resultData.transactionId || resultData.referenceNumber}`,
      resultData.rrn ? `RRN: ${resultData.rrn}` : null,
      `Date: ${formatDateTimeIST(resultData.timestamp)}`,
      `Paid via: ${resultData.paymentSource || 'ApnaPay Wallet'}`
    ].filter(Boolean);
    const shareText = summaryLines.join('\n');

    if (typeof navigator !== 'undefined' && navigator.share) {
      try {
        await navigator.share({
          title: 'ApnaPay Money Transfer Receipt',
          text: shareText
        });
        return;
      } catch (_) {
        // Fallback to clipboard copy if user dismissed native share or unsupported
      }
    }

    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      try {
        await navigator.clipboard.writeText(shareText);
        showToast('Receipt summary copied to clipboard!');
      } catch (_) {
        showToast('Unable to copy receipt summary.');
      }
    }
  };

  const handleDoneToMoneyTransfer = () => {
    setResultData(null);
    setRecipientInput('');
    setRecipientInfo(null);
    setAmountInput('500');
    setNoteInput('');
    setMpinInput('');
    setMpinError('');
    setFormError('');
    setIdempotencyKey(buildIdempotencyKey());
    setStep('form');
    navigate('/app/transfers', { replace: true, state: {} });
    loadWalletAndHistory();
  };

  const handleCopyValue = (val) => {
    if (!val || !navigator.clipboard) return;
    navigator.clipboard.writeText(String(val));
    setCopiedRef(true);
    setTimeout(() => setCopiedRef(false), 1800);
  };

  const parsedAmt = parseFloat(amountInput) || 0;

  return (
    <DashboardLayout
      title="Money Transfer"
      subtitle="Send money instantly to any 10-digit Mobile Number or UPI ID from your ApnaPay Wallet"
      backFallback="/app"
      onBack={() => {
        if (step === 'confirm') {
          setStep('form');
        } else if (step === 'result') {
          handleDoneToMoneyTransfer();
        } else {
          navigate('/app');
        }
      }}
    >
      {toastMsg && (
        <div
          style={{
            position: 'fixed',
            bottom: '24px',
            right: '24px',
            zIndex: 10000,
            background: '#0B1D35',
            border: '1px solid #00D5FF',
            color: '#FFFFFF',
            padding: '10px 16px',
            borderRadius: '10px',
            fontSize: '13px',
            fontWeight: '700',
            boxShadow: '0 8px 24px rgba(0,0,0,0.45)'
          }}
        >
          {toastMsg}
        </div>
      )}

      <div style={{ maxWidth: '720px', margin: '0 auto', width: '100%', display: 'flex', flexDirection: 'column', gap: '20px' }}>
        {/* ======================================================= */}
        {/* STEP 1: RECIPIENT & AMOUNT SELECTION                    */}
        {/* ======================================================= */}
        {step === 'form' && (
          <>
            <div
              className="dashboard-card"
              style={{
                padding: '24px',
                borderRadius: '18px',
                background: 'linear-gradient(180deg, #0B1B32 0%, #071326 100%)',
                border: '1px solid #17385D'
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px', marginBottom: '20px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                  <div
                    style={{
                      width: '44px',
                      height: '44px',
                      borderRadius: '12px',
                      background: 'linear-gradient(135deg, #087BFF 0%, #00D5FF 100%)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      color: '#FFFFFF'
                    }}
                  >
                    <SmartphoneIcon size={22} />
                  </div>
                  <div>
                    <h2 style={{ fontSize: '18px', fontWeight: '800', color: '#FFFFFF', margin: 0 }}>
                      Send to Mobile Number / UPI ID
                    </h2>
                    <p style={{ fontSize: '12px', color: '#8BA0BD', margin: '2px 0 0' }}>
                      Instant ApnaPay Demo Transfer • Zero Convenience Fee
                    </p>
                  </div>
                </div>

                <div
                  style={{
                    background: '#061121',
                    border: '1px solid #17385D',
                    borderRadius: '10px',
                    padding: '8px 12px',
                    textAlign: 'right'
                  }}
                >
                  <div style={{ fontSize: '10px', color: '#8BA0BD', textTransform: 'uppercase', fontWeight: '700' }}>
                    ApnaPay Wallet Balance
                  </div>
                  <div style={{ fontSize: '15px', fontWeight: '800', color: '#00E599' }}>
                    {loadingWallet ? '...' : formatINR(walletBalance)}
                  </div>
                </div>
              </div>

              <form onSubmit={handleReviewTransfer} style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
                {/* Transfer Rail Toggle: Mobile/UPI vs Bank Payout (IMPS/NEFT) */}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px', background: '#061121', padding: '5px', borderRadius: '12px', border: '1px solid #17385D' }}>
                  <button
                    type="button"
                    onClick={() => {
                      setTransferRail('mobile_upi');
                      if (paymentSource === 'zuelpay_bank') setPaymentSource('wallet');
                      setFormError('');
                    }}
                    style={{
                      padding: '9px 12px',
                      borderRadius: '8px',
                      border: 'none',
                      background: transferRail === 'mobile_upi' ? 'linear-gradient(135deg, #087BFF, #00A8FF)' : 'transparent',
                      color: transferRail === 'mobile_upi' ? '#FFFFFF' : '#94A3B8',
                      fontSize: '12.5px',
                      fontWeight: '800',
                      cursor: 'pointer'
                    }}
                  >
                    Mobile Number / UPI ID
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setTransferRail('bank_payout');
                      setPaymentSource('zuelpay_bank');
                      setFormError('');
                    }}
                    style={{
                      padding: '9px 12px',
                      borderRadius: '8px',
                      border: 'none',
                      background: transferRail === 'bank_payout' ? 'linear-gradient(135deg, #087BFF, #00A8FF)' : 'transparent',
                      color: transferRail === 'bank_payout' ? '#FFFFFF' : '#94A3B8',
                      fontSize: '12.5px',
                      fontWeight: '800',
                      cursor: 'pointer'
                    }}
                  >
                    Bank Payout (IMPS / NEFT)
                  </button>
                </div>

                {transferRail === 'bank_payout' ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '10px' }}>
                      <div>
                        <label style={{ display: 'block', fontSize: '12px', fontWeight: '700', color: '#CFDFEE', marginBottom: '6px' }}>
                          Bank Account Number *
                        </label>
                        <input
                          type="text"
                          value={bankAccountNumber}
                          onChange={(e) => setBankAccountNumber(e.target.value.replace(/\D/g, '').slice(0, 18))}
                          placeholder="e.g. 2223333434761529"
                          className="auth-input"
                          style={{ height: '44px', fontSize: '13.5px' }}
                        />
                      </div>
                      <div>
                        <label style={{ display: 'block', fontSize: '12px', fontWeight: '700', color: '#CFDFEE', marginBottom: '6px' }}>
                          IFSC Code *
                        </label>
                        <input
                          type="text"
                          value={bankIfsc}
                          maxLength={11}
                          onChange={(e) => setBankIfsc(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 11))}
                          placeholder="e.g. SBIN0010538"
                          className="auth-input"
                          style={{ height: '44px', fontSize: '13.5px', textTransform: 'uppercase' }}
                        />
                      </div>
                    </div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '10px' }}>
                      <div>
                        <label style={{ display: 'block', fontSize: '12px', fontWeight: '700', color: '#CFDFEE', marginBottom: '6px' }}>
                          Account Holder Name *
                        </label>
                        <input
                          type="text"
                          value={bankAccountName}
                          onChange={(e) => setBankAccountName(e.target.value)}
                          placeholder="e.g. Rahul Sharma"
                          className="auth-input"
                          style={{ height: '44px', fontSize: '13.5px' }}
                        />
                      </div>
                      <div>
                        <label style={{ display: 'block', fontSize: '12px', fontWeight: '700', color: '#CFDFEE', marginBottom: '6px' }}>
                          Transfer Mode
                        </label>
                        <select
                          value={bankTransferMode}
                          onChange={(e) => setBankTransferMode(e.target.value)}
                          className="auth-input"
                          style={{ height: '44px', fontSize: '13.5px' }}
                        >
                          <option value="IMPS">IMPS (Instant 24x7)</option>
                          <option value="NEFT">NEFT</option>
                        </select>
                      </div>
                    </div>
                  </div>
                ) : (
                /* Recipient Input */
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: '700', color: '#CFDFEE', marginBottom: '6px' }}>
                    Recipient Mobile Number or UPI ID *
                  </label>
                  <input
                    type="text"
                    value={recipientInput}
                    onChange={(e) => {
                      setRecipientInput(e.target.value);
                      if (formError) setFormError('');
                    }}
                    placeholder="e.g. 9876543210 or name@apnapay"
                    className="auth-input"
                    style={{ height: '46px', fontSize: '14px' }}
                    autoFocus
                  />

                  {/* Recipient Resolution Preview */}
                  {lookingUp && (
                    <div style={{ fontSize: '12px', color: '#00D5FF', marginTop: '6px' }}>
                      Verifying recipient details...
                    </div>
                  )}
                  {!lookingUp && recipientInfo && (
                    <div
                      style={{
                        marginTop: '8px',
                        padding: '10px 12px',
                        borderRadius: '10px',
                        background: recipientInfo.selfTransfer
                          ? 'rgba(239, 68, 68, 0.1)'
                          : recipientInfo.isRegisteredUser
                            ? 'rgba(16, 185, 129, 0.1)'
                            : 'rgba(0, 168, 255, 0.08)',
                        border: `1px solid ${
                          recipientInfo.selfTransfer
                            ? 'rgba(239, 68, 68, 0.35)'
                            : recipientInfo.isRegisteredUser
                              ? 'rgba(16, 185, 129, 0.35)'
                              : 'rgba(0, 168, 255, 0.28)'
                        }`,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '10px'
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <span
                          style={{
                            display: 'inline-flex',
                            color: recipientInfo.selfTransfer
                              ? '#F87171'
                              : recipientInfo.isRegisteredUser
                                ? '#10B981'
                                : '#00D5FF'
                          }}
                        >
                          <UserIcon size={16} />
                        </span>
                        <div>
                          <div style={{ fontSize: '13px', fontWeight: '700', color: '#FFFFFF' }}>
                            {recipientInfo.recipientName || recipientInfo.recipient}
                          </div>
                          <div style={{ fontSize: '11px', color: '#94A3B8' }}>
                            {recipientInfo.verifiedLabel} • {recipientInfo.transferType}
                          </div>
                        </div>
                      </div>
                      <span
                        style={{
                          fontSize: '10px',
                          fontWeight: '800',
                          color: recipientInfo.selfTransfer ? '#F87171' : '#10B981',
                          textTransform: 'uppercase'
                        }}
                      >
                        {recipientInfo.selfTransfer ? 'SELF' : 'VERIFIED'}
                      </span>
                    </div>
                  )}
                </div>
                )}

                {/* Amount Input & Presets */}
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: '700', color: '#CFDFEE', marginBottom: '6px' }}>
                    Transfer Amount (₹) *
                  </label>
                  <div style={{ position: 'relative', marginBottom: '10px' }}>
                    <span
                      style={{
                        position: 'absolute',
                        left: '14px',
                        top: '50%',
                        transform: 'translateY(-50%)',
                        fontSize: '18px',
                        fontWeight: '800',
                        color: '#00D5FF',
                        pointerEvents: 'none'
                      }}
                    >
                      ₹
                    </span>
                    <input
                      type="number"
                      min="1"
                      max="100000"
                      step="any"
                      value={amountInput}
                      onChange={(e) => {
                        setAmountInput(e.target.value);
                        if (formError) setFormError('');
                      }}
                      placeholder="Enter amount"
                      className="auth-input"
                      style={{ paddingLeft: '36px', height: '48px', fontSize: '18px', fontWeight: '800' }}
                    />
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '8px' }}>
                    {['100', '250', '500', '1000'].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => {
                          setAmountInput(preset);
                          if (formError) setFormError('');
                        }}
                        style={{
                          padding: '9px 0',
                          borderRadius: '8px',
                          border: String(amountInput) === preset ? '1.5px solid #00D5FF' : '1px solid #17385D',
                          background: String(amountInput) === preset ? 'rgba(0, 213, 255, 0.16)' : '#071426',
                          color: String(amountInput) === preset ? '#00D5FF' : '#FFFFFF',
                          fontWeight: '700',
                          fontSize: '13px',
                          cursor: 'pointer'
                        }}
                      >
                        ₹{preset}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Remarks */}
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: '700', color: '#CFDFEE', marginBottom: '6px' }}>
                    Remarks / Note (Optional)
                  </label>
                  <input
                    type="text"
                    maxLength={120}
                    value={noteInput}
                    onChange={(e) => setNoteInput(e.target.value)}
                    placeholder="e.g. Dinner split, Rent, Monthly allowance"
                    className="auth-input"
                    style={{ height: '40px', fontSize: '13px' }}
                  />
                </div>

                {/* Payment Method Selector */}
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: '700', color: '#CFDFEE', marginBottom: '6px' }}>
                    Payment Source
                  </label>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '10px' }}>
                    <button
                      type="button"
                      onClick={() => {
                        setPaymentSource('wallet');
                        if (formError) setFormError('');
                      }}
                      style={{
                        background: paymentSource === 'wallet' ? 'rgba(16, 185, 129, 0.14)' : '#071426',
                        border: `1.5px solid ${paymentSource === 'wallet' ? '#10B981' : '#17385D'}`,
                        borderRadius: '10px',
                        padding: '11px 12px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '8px',
                        cursor: 'pointer',
                        textAlign: 'left'
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <span style={{ color: '#10B981', display: 'inline-flex' }}><WalletIcon size={18} /></span>
                        <div>
                          <div style={{ fontSize: '13px', fontWeight: '700', color: '#FFFFFF' }}>ApnaPay Wallet</div>
                          <div style={{ fontSize: '11px', color: '#94A3B8' }}>
                            Bal: {loadingWallet ? '...' : formatINR(walletBalance)}
                          </div>
                        </div>
                      </div>
                      <span style={{ fontSize: '10px', fontWeight: '800', color: paymentSource === 'wallet' ? '#10B981' : '#64748B' }}>
                        {paymentSource === 'wallet' ? 'SELECTED' : 'SELECT'}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setPaymentSource('razorpay');
                        if (formError) setFormError('');
                      }}
                      style={{
                        background: paymentSource === 'razorpay' ? 'rgba(0, 213, 255, 0.15)' : '#071426',
                        border: `1.5px solid ${paymentSource === 'razorpay' ? '#00D5FF' : '#17385D'}`,
                        borderRadius: '10px',
                        padding: '11px 12px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '8px',
                        cursor: 'pointer',
                        textAlign: 'left'
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <span style={{ color: '#00D5FF', display: 'inline-flex' }}><CreditCardIcon size={18} /></span>
                        <div>
                          <div style={{ fontSize: '13px', fontWeight: '700', color: '#FFFFFF' }}>Razorpay Gateway</div>
                          <div style={{ fontSize: '11px', color: '#94A3B8' }}>UPI, Cards &amp; NetBanking</div>
                        </div>
                      </div>
                      <span style={{ fontSize: '10px', fontWeight: '800', padding: '2px 6px', borderRadius: '5px', background: 'rgba(16, 185, 129, 0.18)', color: '#10B981' }}>
                        LIVE
                      </span>
                    </button>

                    {transferRail === 'mobile_upi' && (
                      <button
                        type="button"
                        onClick={() => {
                          setPaymentSource('zuelpay_upi');
                          if (formError) setFormError('');
                        }}
                        style={{
                          background: paymentSource === 'zuelpay_upi' ? 'rgba(56, 189, 248, 0.15)' : '#071426',
                          border: `1.5px solid ${paymentSource === 'zuelpay_upi' ? '#38BDF8' : '#17385D'}`,
                          borderRadius: '10px',
                          padding: '11px 12px',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: '8px',
                          cursor: 'pointer',
                          textAlign: 'left'
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <span style={{ color: '#38BDF8', display: 'inline-flex' }}><SendIcon size={18} /></span>
                          <div>
                            <div style={{ fontSize: '13px', fontWeight: '700', color: '#FFFFFF' }}>ZuelPay UPI Payout</div>
                            <div style={{ fontSize: '11px', color: '#94A3B8' }}>Direct VPA Settlement</div>
                          </div>
                        </div>
                        <span style={{ fontSize: '10px', fontWeight: '800', padding: '2px 6px', borderRadius: '5px', background: 'rgba(56, 189, 248, 0.18)', color: '#38BDF8' }}>
                          UPI API
                        </span>
                      </button>
                    )}
                  </div>
                </div>

                {formError && (
                  <div className="auth-alert error" style={{ margin: 0 }}>
                    <AlertCircleIcon size={16} />
                    <span>{formError}</span>
                  </div>
                )}

                <button
                  type="submit"
                  className="auth-button primary"
                  style={{
                    width: '100%',
                    height: '46px',
                    fontSize: '14px',
                    fontWeight: '800',
                    background: 'linear-gradient(135deg, #087BFF 0%, #00D5FF 100%)',
                    color: '#FFFFFF',
                    border: 'none',
                    margin: 0
                  }}
                >
                  Review &amp; Confirm Transfer {parsedAmt > 0 ? formatINR(parsedAmt) : ''} →
                </button>
              </form>
            </div>

            {/* Recent Transfers Shortcut List */}
            {recentTransfers.length > 0 && (
              <div
                className="dashboard-card"
                style={{
                  padding: '20px',
                  borderRadius: '16px',
                  background: '#081528',
                  border: '1px solid #17385D'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <HistoryIcon size={17} style={{ color: '#00D5FF' }} />
                    <h3 style={{ fontSize: '14px', fontWeight: '700', color: '#FFFFFF', margin: 0 }}>
                      Recent Money Transfers
                    </h3>
                  </div>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                  {recentTransfers.map((tx) => (
                    <div
                      key={tx.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '12px',
                        padding: '10px 12px',
                        borderRadius: '10px',
                        background: '#061121',
                        border: '1px solid #122C4A'
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: '13px', fontWeight: '600', color: '#FFFFFF', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {tx.description || `Transfer #${tx.id}`}
                        </div>
                        <div style={{ fontSize: '11px', color: '#64748B', marginTop: '2px' }}>
                          {formatDateTimeIST(tx.createdAt)} • {String(tx.status || 'completed').toUpperCase()}
                        </div>
                      </div>
                      <div style={{ fontSize: '13.5px', fontWeight: '800', color: '#F87171', whiteSpace: 'nowrap' }}>
                        -{formatINR(tx.amount)}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}

        {/* ======================================================= */}
        {/* STEP 2: DEDICATED REVIEW & CONFIRM TRANSFER SCREEN      */}
        {/* ======================================================= */}
        {step === 'confirm' && (
          <div
            className="dashboard-card"
            style={{
              padding: '24px',
              borderRadius: '18px',
              background: 'linear-gradient(180deg, #0B1B32 0%, #071326 100%)',
              border: '1px solid #17385D'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '18px' }}>
              <button
                type="button"
                onClick={() => setStep('form')}
                className="back-button"
                aria-label="Back to edit"
              >
                <ArrowLeftIcon size={18} />
              </button>
              <div>
                <h2 style={{ fontSize: '18px', fontWeight: '800', color: '#FFFFFF', margin: 0 }}>
                  Review &amp; Confirm Transfer
                </h2>
                <p style={{ fontSize: '12px', color: '#8BA0BD', margin: '2px 0 0' }}>
                  Verify recipient and amount before authorizing debit from your ApnaPay Wallet
                </p>
              </div>
            </div>

            {/* Confirmation Summary Card */}
            <div
              style={{
                background: '#061121',
                border: '1px solid #17385D',
                borderRadius: '14px',
                padding: '18px',
                marginBottom: '18px',
                display: 'flex',
                flexDirection: 'column',
                gap: '10px'
              }}
            >
              <div style={{ textAlign: 'center', paddingBottom: '12px', borderBottom: '1px solid rgba(255,255,255,0.08)' }}>
                <div style={{ fontSize: '11px', color: '#8BA0BD', textTransform: 'uppercase', letterSpacing: '0.6px' }}>
                  Total Debit Amount
                </div>
                <div style={{ fontSize: '30px', fontWeight: '900', color: '#00D5FF', marginTop: '4px' }}>
                  {formatINR(parsedAmt)}
                </div>
              </div>

              {recipientInfo?.recipientName && (
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px' }}>
                  <span style={{ color: '#8BA0BD' }}>Recipient Name</span>
                  <strong style={{ color: '#FFFFFF' }}>{recipientInfo.recipientName}</strong>
                </div>
              )}
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px' }}>
                <span style={{ color: '#8BA0BD' }}>Mobile / UPI ID</span>
                <strong style={{ color: '#00D5FF' }}>{recipientInfo?.recipient || recipientInput.trim()}</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px' }}>
                <span style={{ color: '#8BA0BD' }}>Transfer Type</span>
                <span style={{ color: '#FFFFFF' }}>{recipientInfo?.transferType || 'Mobile Number / UPI Transfer'}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px' }}>
                <span style={{ color: '#8BA0BD' }}>Payment Source</span>
                <span style={{ color: paymentSource === 'razorpay' || paymentSource.startsWith('zuelpay') ? '#00D5FF' : '#10B981', fontWeight: '700' }}>
                  {paymentSource === 'razorpay'
                    ? 'Razorpay Gateway (UPI / Card / NetBanking)'
                    : paymentSource === 'zuelpay_upi'
                      ? `ApnaPay Wallet → ZuelPay UPI Payout (${formatINR(walletBalance)})`
                      : paymentSource === 'zuelpay_bank'
                        ? `ApnaPay Wallet → Bank ${bankTransferMode} Payout (${formatINR(walletBalance)})`
                        : `ApnaPay Wallet (${formatINR(walletBalance)})`}
                </span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px' }}>
                <span style={{ color: '#8BA0BD' }}>Transfer Fee</span>
                <span style={{ color: '#10B981', fontWeight: '700' }}>₹0.00 (FREE)</span>
              </div>
              {noteInput.trim() && (
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px' }}>
                  <span style={{ color: '#8BA0BD' }}>Remarks</span>
                  <span style={{ color: '#FFFFFF' }}>{noteInput.trim()}</span>
                </div>
              )}
            </div>

            {/* Allow switching payment source on Review & Confirm */}
            <div style={{ marginBottom: '16px' }}>
              <div style={{ fontSize: '12px', fontWeight: '700', color: '#CFDFEE', marginBottom: '8px' }}>
                Choose Payment Method
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '10px' }}>
                <button
                  type="button"
                  onClick={() => {
                    setPaymentSource('wallet');
                    if (mpinError) setMpinError('');
                  }}
                  style={{
                    background: paymentSource === 'wallet' ? 'rgba(16, 185, 129, 0.14)' : '#071426',
                    border: `1.5px solid ${paymentSource === 'wallet' ? '#10B981' : '#17385D'}`,
                    borderRadius: '10px',
                    padding: '10px 12px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    cursor: 'pointer',
                    textAlign: 'left'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <span style={{ color: '#10B981', display: 'inline-flex' }}><WalletIcon size={17} /></span>
                    <div>
                      <div style={{ fontSize: '12.5px', fontWeight: '700', color: '#FFFFFF' }}>ApnaPay Wallet</div>
                      <div style={{ fontSize: '11px', color: '#94A3B8' }}>Bal: {formatINR(walletBalance)}</div>
                    </div>
                  </div>
                  <span style={{ fontSize: '10px', fontWeight: '800', color: paymentSource === 'wallet' ? '#10B981' : '#64748B' }}>
                    {paymentSource === 'wallet' ? '✓' : 'Select'}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setPaymentSource('razorpay');
                    if (mpinError) setMpinError('');
                  }}
                  style={{
                    background: paymentSource === 'razorpay' ? 'rgba(0, 213, 255, 0.15)' : '#071426',
                    border: `1.5px solid ${paymentSource === 'razorpay' ? '#00D5FF' : '#17385D'}`,
                    borderRadius: '10px',
                    padding: '10px 12px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    cursor: 'pointer',
                    textAlign: 'left'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <span style={{ color: '#00D5FF', display: 'inline-flex' }}><CreditCardIcon size={17} /></span>
                    <div>
                      <div style={{ fontSize: '12.5px', fontWeight: '700', color: '#FFFFFF' }}>Razorpay Gateway</div>
                      <div style={{ fontSize: '11px', color: '#94A3B8' }}>UPI / Cards / NetBanking</div>
                    </div>
                  </div>
                  <span style={{ fontSize: '10px', fontWeight: '800', padding: '2px 6px', borderRadius: '5px', background: 'rgba(16, 185, 129, 0.18)', color: '#10B981' }}>
                    LIVE
                  </span>
                </button>
              </div>
            </div>

            <form onSubmit={handleConfirmAndPay} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              {paymentSource === 'razorpay' ? (
                <div
                  style={{
                    padding: '11px 12px',
                    borderRadius: '10px',
                    background: 'rgba(0, 213, 255, 0.08)',
                    border: '1px solid rgba(0, 213, 255, 0.25)',
                    fontSize: '12px',
                    color: '#BAE6FD',
                    lineHeight: '1.45'
                  }}
                >
                  <strong>Razorpay Secure Checkout:</strong> Click below to complete {formatINR(parsedAmt)} transfer using UPI, Debit/Credit Card, or NetBanking via Razorpay Live Gateway.
                </div>
              ) : mpinSet ? (
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                    <label style={{ fontSize: '12px', fontWeight: '700', color: '#CFDFEE' }}>
                      Enter 4-Digit ApnaPay Payment MPIN *
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        setMpinModal({
                          open: true,
                          mode: 'forgot',
                          summaryRows: [],
                          actionLabel: ''
                        })
                      }
                      style={{ background: 'none', border: 'none', color: '#00D5FF', fontSize: '11.5px', fontWeight: '700', cursor: 'pointer', padding: 0 }}
                    >
                      Forgot MPIN?
                    </button>
                  </div>
                  <input
                    type="password"
                    inputMode="numeric"
                    maxLength={4}
                    autoComplete="off"
                    value={mpinInput}
                    onChange={(e) => {
                      setMpinInput(e.target.value.replace(/\D/g, '').slice(0, 4));
                      if (mpinError) setMpinError('');
                    }}
                    placeholder="••••"
                    className="auth-input"
                    style={{
                      textAlign: 'center',
                      fontSize: '20px',
                      letterSpacing: '0.35em',
                      fontWeight: '800',
                      height: '46px'
                    }}
                    autoFocus
                  />
                </div>
              ) : (
                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: '10px',
                    background: 'rgba(0, 213, 255, 0.08)',
                    border: '1px solid rgba(0, 213, 255, 0.25)',
                    fontSize: '12px',
                    color: '#A9BDD7'
                  }}
                >
                  First-time setup: Click Confirm &amp; Pay to set your 4-digit Payment MPIN and complete this transfer.
                </div>
              )}

              {paymentSource === 'wallet' && mpinLockSeconds > 0 && (
                <div style={{ background: 'rgba(239, 68, 68, 0.12)', border: '1px solid rgba(239, 68, 68, 0.35)', borderRadius: '10px', padding: '10px', textAlign: 'center', fontSize: '12px', color: '#FCA5A5', fontWeight: '700' }}>
                  MPIN Locked • Retry in {Math.floor(mpinLockSeconds / 60)}m {mpinLockSeconds % 60}s
                </div>
              )}

              {mpinError && (
                <div className="auth-alert error" style={{ margin: 0 }}>
                  <AlertCircleIcon size={16} />
                  <span>{mpinError}</span>
                </div>
              )}

              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', justifyContent: 'center', fontSize: '11.5px', color: '#8BA0BD' }}>
                <span style={{ color: '#00E599', display: 'inline-flex' }}><ShieldCheckIcon size={15} /></span>
                <span>
                  {paymentSource === 'razorpay'
                    ? '256-bit Encrypted Razorpay Live Payment Verification'
                    : 'Atomic Ledger Verification • Zero Duplicate Debit Protection'}
                </span>
              </div>

              <div style={{ display: 'flex', gap: '10px', marginTop: '4px' }}>
                <button
                  type="button"
                  onClick={() => setStep('form')}
                  disabled={submitting}
                  className="auth-button secondary"
                  style={{ flex: 1, height: '44px', margin: 0 }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting || (paymentSource === 'wallet' && mpinLockSeconds > 0)}
                  className="auth-button primary"
                  style={{
                    flex: 2,
                    height: '44px',
                    margin: 0,
                    fontWeight: '800',
                    background:
                      paymentSource === 'wallet' && mpinLockSeconds > 0
                        ? '#1E293B'
                        : paymentSource === 'razorpay'
                          ? 'linear-gradient(135deg, #00D5FF 0%, #0077FF 100%)'
                          : 'linear-gradient(135deg, #10B981 0%, #059669 100%)',
                    color:
                      paymentSource === 'wallet' && mpinLockSeconds > 0
                        ? '#64748B'
                        : paymentSource === 'razorpay'
                          ? '#050D1B'
                          : '#FFFFFF',
                    border: 'none'
                  }}
                >
                  {submitting
                    ? 'Processing...'
                    : paymentSource === 'razorpay'
                      ? `Confirm & Pay ${formatINR(parsedAmt)} via Razorpay →`
                      : `Confirm & Pay ${formatINR(parsedAmt)}`}
                </button>
              </div>
            </form>
          </div>
        )}

        {/* ======================================================= */}
        {/* STEP 3: PROCESSING STATE                                */}
        {/* ======================================================= */}
        {step === 'processing' && (
          <div
            className="dashboard-card"
            style={{
              padding: '48px 24px',
              borderRadius: '18px',
              background: '#0B1B32',
              border: '1px solid #17385D',
              textAlign: 'center',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '14px'
            }}
          >
            <span style={{ color: '#00D5FF', display: 'inline-flex' }}>
              <RefreshCwIcon size={40} className="animate-spin" />
            </span>
            <h2 style={{ fontSize: '19px', fontWeight: '800', color: '#FFFFFF', margin: 0 }}>
              Processing Money Transfer...
            </h2>
            <p style={{ fontSize: '13px', color: '#8BA0BD', margin: 0 }}>
              Verifying MPIN and transferring {formatINR(parsedAmt)} to {recipientInfo?.recipientName || recipientInput.trim()}
            </p>
          </div>
        )}

        {/* ======================================================= */}
        {/* STEP 4: TRANSFER RESULT & RECEIPT SCREEN                */}
        {/* ======================================================= */}
        {step === 'result' && resultData && (
          <div
            className="dashboard-card"
            style={{
              padding: '28px 24px',
              borderRadius: '20px',
              background: 'linear-gradient(180deg, #0B1B32 0%, #061224 100%)',
              border: `1px solid ${
                resultData.status === 'SUCCESS'
                  ? 'rgba(16, 185, 129, 0.45)'
                  : resultData.status === 'PENDING'
                    ? 'rgba(245, 158, 11, 0.45)'
                    : 'rgba(239, 68, 68, 0.45)'
              }`
            }}
          >
            {/* Status Header */}
            <div style={{ textAlign: 'center', marginBottom: '22px' }}>
              {resultData.status === 'SUCCESS' && (
                <>
                  <div
                    style={{
                      width: '64px',
                      height: '64px',
                      borderRadius: '50%',
                      background: 'rgba(16, 185, 129, 0.16)',
                      border: '2px solid rgba(16, 185, 129, 0.45)',
                      color: '#10B981',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      margin: '0 auto 14px',
                      boxShadow: '0 0 24px rgba(16, 185, 129, 0.25)'
                    }}
                  >
                    <CheckCircleIcon size={34} />
                  </div>
                  <h2 style={{ fontSize: '22px', fontWeight: '900', color: '#FFFFFF', margin: '0 0 4px' }}>
                    Payment Successful
                  </h2>
                  <p style={{ fontSize: '13px', color: '#10B981', fontWeight: '600', margin: '0 0 12px' }}>
                    Money sent successfully
                  </p>
                </>
              )}

              {resultData.status === 'PENDING' && (
                <>
                  <div
                    style={{
                      width: '64px',
                      height: '64px',
                      borderRadius: '50%',
                      background: 'rgba(245, 158, 11, 0.16)',
                      border: '2px solid rgba(245, 158, 11, 0.45)',
                      color: '#F59E0B',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      margin: '0 auto 14px'
                    }}
                  >
                    <HistoryIcon size={32} />
                  </div>
                  <h2 style={{ fontSize: '22px', fontWeight: '900', color: '#FFFFFF', margin: '0 0 4px' }}>
                    Payment Pending
                  </h2>
                  <p style={{ fontSize: '13px', color: '#FBBF24', fontWeight: '600', margin: '0 0 12px' }}>
                    Your transaction is being verified. Please check status before retrying.
                  </p>
                </>
              )}

              {resultData.status === 'FAILED' && (
                <>
                  <div
                    style={{
                      width: '64px',
                      height: '64px',
                      borderRadius: '50%',
                      background: 'rgba(239, 68, 68, 0.16)',
                      border: '2px solid rgba(239, 68, 68, 0.45)',
                      color: '#EF4444',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      margin: '0 auto 14px'
                    }}
                  >
                    <AlertCircleIcon size={34} />
                  </div>
                  <h2 style={{ fontSize: '22px', fontWeight: '900', color: '#FFFFFF', margin: '0 0 4px' }}>
                    Payment Failed
                  </h2>
                  <p style={{ fontSize: '13px', color: '#FCA5A5', fontWeight: '600', margin: '0 0 12px' }}>
                    {resultData.failureReason || 'Transfer could not be completed.'}
                  </p>
                </>
              )}

              {/* Prominent Transferred Amount */}
              <div style={{ fontSize: '34px', fontWeight: '900', color: '#FFFFFF', letterSpacing: '-0.5px' }}>
                {formatINR(resultData.transferredAmount)}
              </div>
              <span
                style={{
                  display: 'inline-block',
                  marginTop: '8px',
                  padding: '3px 12px',
                  borderRadius: '999px',
                  fontSize: '11px',
                  fontWeight: '800',
                  background:
                    resultData.status === 'SUCCESS'
                      ? 'rgba(16, 185, 129, 0.16)'
                      : resultData.status === 'PENDING'
                        ? 'rgba(245, 158, 11, 0.16)'
                        : 'rgba(239, 68, 68, 0.16)',
                  color:
                    resultData.status === 'SUCCESS'
                      ? '#10B981'
                      : resultData.status === 'PENDING'
                        ? '#F59E0B'
                        : '#EF4444'
                }}
              >
                ● {resultData.status}
              </span>
            </div>

            {/* Transfer Details Card */}
            <div
              style={{
                background: '#061121',
                border: '1px solid #17385D',
                borderRadius: '14px',
                padding: '16px',
                display: 'flex',
                flexDirection: 'column',
                gap: '10px',
                fontSize: '13px',
                marginBottom: '20px'
              }}
            >
              {resultData.recipientName && (
                <div style={{ display: 'flex', justifyContent: 'space-between', borderBottom: '1px solid rgba(255,255,255,0.06)', paddingBottom: '8px' }}>
                  <span style={{ color: '#8BA0BD' }}>Recipient Name</span>
                  <strong style={{ color: '#FFFFFF' }}>{resultData.recipientName}</strong>
                </div>
              )}
              <div style={{ display: 'flex', justifyContent: 'space-between', borderBottom: '1px solid rgba(255,255,255,0.06)', paddingBottom: '8px' }}>
                <span style={{ color: '#8BA0BD' }}>Mobile Number / UPI ID</span>
                <strong style={{ color: '#00D5FF' }}>{resultData.recipientIdentifier}</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', borderBottom: '1px solid rgba(255,255,255,0.06)', paddingBottom: '8px' }}>
                <span style={{ color: '#8BA0BD' }}>Transfer Type</span>
                <span style={{ color: '#FFFFFF' }}>{resultData.transferType}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderBottom: '1px solid rgba(255,255,255,0.06)', paddingBottom: '8px' }}>
                <span style={{ color: '#8BA0BD' }}>Transaction ID</span>
                <button
                  type="button"
                  onClick={() => handleCopyValue(resultData.transactionCode || resultData.referenceNumber)}
                  style={{ background: 'none', border: 'none', color: '#FFFFFF', fontFamily: 'monospace', fontSize: '12.5px', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '5px', padding: 0 }}
                >
                  <span>{resultData.transactionCode || resultData.transactionId || resultData.referenceNumber}</span>
                  <span style={{ color: copiedRef ? '#10B981' : '#00D5FF', display: 'inline-flex' }}>
                    {copiedRef ? <CheckIcon size={13} /> : <CopyIcon size={13} />}
                  </span>
                </button>
              </div>
              {resultData.referenceNumber && (
                <div style={{ display: 'flex', justifyContent: 'space-between', borderBottom: '1px solid rgba(255,255,255,0.06)', paddingBottom: '8px' }}>
                  <span style={{ color: '#8BA0BD' }}>Reference ID</span>
                  <span style={{ color: '#A9BDD7', fontFamily: 'monospace', fontSize: '12px' }}>{resultData.referenceNumber}</span>
                </div>
              )}
              {resultData.rrn && (
                <div style={{ display: 'flex', justifyContent: 'space-between', borderBottom: '1px solid rgba(255,255,255,0.06)', paddingBottom: '8px' }}>
                  <span style={{ color: '#8BA0BD' }}>UPI Ref / RRN</span>
                  <span style={{ color: '#00D5FF', fontFamily: 'monospace', fontSize: '12px' }}>{resultData.rrn}</span>
                </div>
              )}
              <div style={{ display: 'flex', justifyContent: 'space-between', borderBottom: '1px solid rgba(255,255,255,0.06)', paddingBottom: '8px' }}>
                <span style={{ color: '#8BA0BD' }}>Payment Source</span>
                <span style={{ color: '#10B981', fontWeight: '700' }}>{resultData.paymentSource}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', borderBottom: resultData.note || resultData.refundStatus ? '1px solid rgba(255,255,255,0.06)' : 'none', paddingBottom: resultData.note || resultData.refundStatus ? '8px' : 0 }}>
                <span style={{ color: '#8BA0BD' }}>Date &amp; Time</span>
                <span style={{ color: '#FFFFFF' }}>{formatDateTimeIST(resultData.timestamp)}</span>
              </div>
              {resultData.note && (
                <div style={{ display: 'flex', justifyContent: 'space-between', borderBottom: resultData.refundStatus ? '1px solid rgba(255,255,255,0.06)' : 'none', paddingBottom: resultData.refundStatus ? '8px' : 0 }}>
                  <span style={{ color: '#8BA0BD' }}>Remarks</span>
                  <span style={{ color: '#FFFFFF' }}>{resultData.note}</span>
                </div>
              )}
              {resultData.refundStatus && (
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: '#8BA0BD' }}>Refund Status</span>
                  <span style={{ color: '#10B981', fontWeight: '700' }}>{resultData.refundStatus}</span>
                </div>
              )}
            </div>

            {/* Action Buttons */}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px' }}>
              {resultData.status === 'SUCCESS' && (
                <>
                  <button
                    type="button"
                    onClick={handleDownloadReceipt}
                    className="auth-button secondary"
                    style={{ flex: '1 1 140px', height: '42px', margin: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '6px', fontSize: '13px' }}
                  >
                    <DownloadIcon size={15} />
                    <span>Download Receipt</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleShareReceipt}
                    className="auth-button secondary"
                    style={{ flex: '1 1 120px', height: '42px', margin: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '6px', fontSize: '13px' }}
                  >
                    <ShareIcon size={15} />
                    <span>Share</span>
                  </button>
                </>
              )}

              {resultData.status === 'PENDING' && (
                <button
                  type="button"
                  onClick={handleCheckPendingStatus}
                  disabled={checkingStatus}
                  className="auth-button secondary"
                  style={{ flex: '1 1 150px', height: '42px', margin: 0, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '6px', fontSize: '13px' }}
                >
                  <RefreshCwIcon size={15} className={checkingStatus ? 'animate-spin' : ''} />
                  <span>{checkingStatus ? 'Checking...' : 'Check Status'}</span>
                </button>
              )}

              {resultData.status === 'FAILED' && (
                <button
                  type="button"
                  onClick={() => {
                    setIdempotencyKey(buildIdempotencyKey());
                    setMpinInput('');
                    setMpinError('');
                    setStep('confirm');
                  }}
                  className="auth-button secondary"
                  style={{ flex: '1 1 140px', height: '42px', margin: 0, fontSize: '13px' }}
                >
                  Retry Transfer
                </button>
              )}

              <button
                type="button"
                onClick={handleDoneToMoneyTransfer}
                className="auth-button primary"
                style={{
                  flex: '1 1 140px',
                  height: '42px',
                  margin: 0,
                  fontWeight: '800',
                  background: 'linear-gradient(135deg, #087BFF 0%, #00D5FF 100%)',
                  color: '#FFFFFF',
                  border: 'none',
                  fontSize: '13.5px'
                }}
              >
                Done
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Centralized MPIN Modal (for first-time setup or Forgot MPIN) */}
      <MpinModal
        isOpen={mpinModal.open}
        mode={mpinModal.mode}
        summaryRows={mpinModal.summaryRows}
        actionLabel={mpinModal.actionLabel}
        onClose={() => setMpinModal((prev) => ({ ...prev, open: false }))}
        onSuccess={async (enteredPin) => {
          setMpinSet(true);
          setMpinModal((prev) => ({ ...prev, open: false }));
          if (mpinModal.mode === 'set' && enteredPin) {
            if (paymentSource === 'zuelpay_upi') {
              await executeZuelpayPayout(enteredPin, 'UPI');
            } else if (paymentSource === 'zuelpay_bank') {
              await executeZuelpayPayout(enteredPin, 'BANK');
            } else {
              await executeTransfer(enteredPin);
            }
          }
        }}
      />
    </DashboardLayout>
  );
};

export default CustomerMoneyTransferPage;
