import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import api from '../../services/api';
import walletService from '../../services/walletService';
import bankAccountService from '../../services/bankAccountService';
import razorpayService from '../../services/razorpayService';
import openRazorpayCheckout from '../../utils/razorpayCheckout';
import MpinModal from '../../components/MpinModal';
import {
  SmartphoneIcon,
  SearchIcon,
  CheckCircleIcon,
  AlertCircleIcon,
  ArrowLeftIcon,
  ArrowRightIcon,
  RefreshCwIcon,
  ZapIcon,
  HistoryIcon,
  ShieldCheckIcon,
  WalletIcon,
  LandmarkIcon,
  CreditCardIcon,
  DownloadIcon,
  EyeIcon,
  EyeOffIcon
} from '../../components/Icons';

const formatINR = (val) =>
  new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 0,
    maximumFractionDigits: 2
  }).format(Number(val) || 0);

const CustomerRechargePage = () => {
  const navigate = useNavigate();
  const { user } = useAuth();

  // Step state: 'number' | 'plans' | 'confirm' | 'success'
  const [step, setStep] = useState('number');

  // Backend data
  const [operators, setOperators] = useState([]);
  const [circles, setCircles] = useState([]);
  const [plans, setPlans] = useState([]);
  const [history, setHistory] = useState([]);
  const [walletBalance, setWalletBalance] = useState('₹0.00');
  const [numericWalletBalance, setNumericWalletBalance] = useState(0);
  const [bankAccounts, setBankAccounts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [plansLoading, setPlansLoading] = useState(false);

  // Selected recharge state
  const [mobileNumber, setMobileNumber] = useState('');
  const [selectedOperatorId, setSelectedOperatorId] = useState('');
  const [selectedCircleId, setSelectedCircleId] = useState('28');
  const [selectedCircleName, setSelectedCircleName] = useState('All India (except Delhi/Mumbai)');
  const [detectingOperator, setDetectingOperator] = useState(false);
  const [detectionNote, setDetectionNote] = useState('');
  const [planSource, setPlanSource] = useState('local_catalog');
  const [planSearch, setPlanSearch] = useState('');
  const [planCategory, setPlanCategory] = useState('all'); // 'all' | 'popular' | 'unlimited' | 'true5g' | 'data' | 'yearly' | 'ott' | 'topup'
  const [selectedPlan, setSelectedPlan] = useState(null);
  const [customAmount, setCustomAmount] = useState('');

  // Payment Method & PIN step state
  const [paymentSource, setPaymentSource] = useState('wallet'); // 'wallet' | 'bank:<id>' | 'razorpay'
  const [rechargePin, setRechargePin] = useState('');
  const [showRechargePin, setShowRechargePin] = useState(false);
  const [pinError, setPinError] = useState('');
  const [showSetMpinModal, setShowSetMpinModal] = useState(false);

  // Submission, Idempotency & Result state
  const [submitting, setSubmitting] = useState(false);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState(() => `RCH-${Date.now()}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`);
  const [errorMsg, setErrorMsg] = useState('');
  const [receiptData, setReceiptData] = useState(null);
  const inFlightRef = useRef(false);

  const fetchPlansForSelection = useCallback(async (opId, opCode, stateId, numberStr) => {
    setPlansLoading(true);
    try {
      const res = await api.post('/recharge/live-plans', {
        operator_id: opId || undefined,
        operator_code: opCode || undefined,
        state_id: stateId || '28',
        number: numberStr || undefined
      });
      if (Array.isArray(res?.data?.data) && res.data.data.length > 0) {
        setPlans(res.data.data);
        setPlanSource(res.data.source || 'local_catalog');
      }
    } catch (_) {
    } finally {
      setPlansLoading(false);
    }
  }, []);

  const loadInitialData = useCallback(async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const [opRes, circRes, histRes, plansRes, walRes, bankRes] = await Promise.allSettled([
        api.get('/recharge/operators'),
        api.get('/recharge/circles'),
        api.get('/recharge/history'),
        api.get('/recharge/plans?live=0'),
        walletService.getBalance(),
        bankAccountService.getLinkedAccounts()
      ]);

      if (walRes.status === 'fulfilled') {
        const rawBal = parseFloat(walRes.value?.data?.availableBalance ?? walRes.value?.data?.available_balance ?? walRes.value?.data?.balance ?? 0) || 0;
        setNumericWalletBalance(rawBal);
        setWalletBalance(walRes.value?.data?.formattedBalance || formatINR(rawBal));
      }

      if (bankRes.status === 'fulfilled') {
        const banks = bankRes.value?.data || [];
        setBankAccounts(banks);
      }

      if (circRes.status === 'fulfilled' && Array.isArray(circRes.value?.data?.data)) {
        setCircles(circRes.value.data.data);
      }

      if (opRes.status === 'fulfilled') {
        const ops = (opRes.value?.data?.data || opRes.value?.data?.operators || []).filter(
          (o) => !o.service_type || o.service_type === 'prepaid' || o.service_type === 'mobile' || o.service_type === 'postpaid'
        );
        const allOps = ops.length > 0 ? ops : (opRes.value?.data?.data || opRes.value?.data?.operators || []);
        setOperators(allOps);
        if (allOps.length > 0 && !selectedOperatorId) {
          setSelectedOperatorId(String(allOps[0].id));
        }
      }

      if (plansRes.status === 'fulfilled') {
        setPlans(plansRes.value?.data?.data || plansRes.value?.data?.plans || []);
        setPlanSource(plansRes.value?.data?.source || 'local_catalog');
      }

      if (histRes.status === 'fulfilled') {
        setHistory(histRes.value?.data?.data || histRes.value?.data?.recharges || []);
      }
    } catch (err) {
      setErrorMsg(err?.response?.data?.message || 'Unable to load recharge data.');
    } finally {
      setLoading(false);
    }
  }, [selectedOperatorId]);

  useEffect(() => {
    loadInitialData();
  }, [loadInitialData]);

  const handleNumberContinue = async (e) => {
    e.preventDefault();
    setErrorMsg('');
    setDetectionNote('');
    if (!/^[6-9]\d{9}$/.test(mobileNumber)) {
      setErrorMsg('Please enter a valid 10-digit Indian mobile number.');
      return;
    }

    setDetectingOperator(true);
    setStep('plans');

    let targetOpId = selectedOperatorId;
    let targetOpCode = operators.find((o) => String(o.id) === String(selectedOperatorId))?.operator_code;
    let targetStateId = selectedCircleId || '28';

    try {
      const lookupRes = await api.post('/recharge/operator-lookup', { mobile_number: mobileNumber });
      if (lookupRes?.data?.detected && lookupRes.data?.data) {
        const det = lookupRes.data.data;
        if (det.operator_id) {
          targetOpId = String(det.operator_id);
          setSelectedOperatorId(targetOpId);
        }
        if (det.operator_code) targetOpCode = det.operator_code;
        if (det.state_id) {
          targetStateId = String(det.state_id);
          setSelectedCircleId(targetStateId);
        }
        if (det.state) setSelectedCircleName(det.state);
        setDetectionNote(`Detected: ${det.operator_name}${det.state ? ` • ${det.state}` : ''}`);
      } else if (lookupRes?.data?.providerNotice) {
        setDetectionNote('Auto-detection unavailable until ZuelPay IP whitelist is configured. Please confirm operator & circle below.');
      }
    } catch (_) {
      setDetectionNote('Select your operator & circle below.');
    } finally {
      setDetectingOperator(false);
    }

    await fetchPlansForSelection(targetOpId, targetOpCode, targetStateId, mobileNumber);
  };

  const handleSelectRecent = (item) => {
    const num = String(item.mobile_number || '').replace(/\D/g, '').slice(-10);
    if (num) setMobileNumber(num);
    if (item.operator_id) setSelectedOperatorId(String(item.operator_id));
    if (item.state_id) setSelectedCircleId(String(item.state_id));
    if (item.circle_name) setSelectedCircleName(item.circle_name);
    setErrorMsg('');
    setStep('plans');
  };

  const selectedOperator = operators.find((o) => String(o.id) === String(selectedOperatorId)) || operators[0] || null;

  const operatorPlans = plans.filter((p) => !selectedOperatorId || !p.operator_id || String(p.operator_id) === String(selectedOperatorId));

  const filteredPlans = operatorPlans.filter((p) => {
    const q = planSearch.trim().toLowerCase();
    const amt = parseFloat(p.amount) || 0;
    const valDays = Number(p.validity_days) || 0;
    const amtStr = String(amt);
    const nameStr = String(p.plan_name || '').toLowerCase();
    const dataStr = String(p.benefits?.data || '').toLowerCase();
    const voiceStr = String(p.benefits?.voice || '').toLowerCase();
    const matchesSearch = !q || amtStr.includes(q) || nameStr.includes(q) || dataStr.includes(q);
    if (!matchesSearch) return false;

    if (planCategory === 'popular') return [199, 239, 299, 349, 399, 629, 799, 859, 899].includes(amt);
    if (planCategory === 'unlimited') return voiceStr.includes('unlimited') || nameStr.includes('unlimited');
    if (planCategory === 'true5g') return dataStr.includes('5g') || nameStr.includes('5g');
    if (planCategory === 'data') return voiceStr.includes('no voice') || nameStr.includes('data');
    if (planCategory === 'yearly') return valDays >= 200 || nameStr.includes('annual');
    if (planCategory === 'ott') return nameStr.includes('ott') || nameStr.includes('prime') || nameStr.includes('netflix') || nameStr.includes('entertainment');
    if (planCategory === 'topup') return valDays === 0 || nameStr.includes('top-up') || voiceStr.includes('talktime');
    return true;
  });

  const suggestedPlans = operatorPlans.filter((p) => [19, 349].includes(parseFloat(p.amount))).slice(0, 2);

  const newIdempKey = () => `RCH-${Date.now()}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`;

  const handleSelectPlan = (plan) => {
    setSelectedPlan(plan);
    setCustomAmount(String(parseFloat(plan.amount) || ''));
    setErrorMsg('');
    setIdempotencyKey(newIdempKey());
    setStep('confirm');
  };

  const handleProceedCustomAmount = () => {
    const amt = parseFloat(customAmount);
    const minAmt = Number(selectedOperator?.mina || 10);
    const maxAmt = Number(selectedOperator?.maxa || 10000);
    if (!amt || isNaN(amt) || amt < minAmt || amt > maxAmt) {
      setErrorMsg(`Please enter a valid recharge amount between ₹${minAmt} and ₹${maxAmt}.`);
      return;
    }
    setSelectedPlan(null);
    setErrorMsg('');
    setIdempotencyKey(newIdempKey());
    setStep('confirm');
  };

  const handleRazorpayRecharge = async () => {
    if (submitting || inFlightRef.current) return;
    const amt = selectedPlan ? parseFloat(selectedPlan.amount) : parseFloat(customAmount);
    if (!/^[6-9]\d{9}$/.test(mobileNumber)) {
      setErrorMsg('Invalid 10-digit mobile number.');
      return;
    }
    if (!amt || amt < 1) {
      setErrorMsg('Minimum recharge amount for Razorpay is ₹1.');
      return;
    }

    inFlightRef.current = true;
    setSubmitting(true);
    setErrorMsg('');
    try {
      const orderRes = await razorpayService.createRechargeOrder({
        operator_id: Number(selectedOperatorId || selectedOperator?.id || 1),
        operator_code: selectedOperator?.operator_code,
        plan_id: selectedPlan ? selectedPlan.id : undefined,
        plan_summary: selectedPlan?.plan_name || undefined,
        state_id: selectedCircleId,
        circle_name: selectedCircleName,
        mobile_number: mobileNumber,
        amount: amt
      });
      const orderData = orderRes?.data;
      if (!orderData?.orderId || !orderData?.keyId) {
        throw new Error(orderRes?.message || 'Unable to initiate Razorpay recharge order.');
      }

      const rzpResp = await openRazorpayCheckout({
        keyId: orderData.keyId,
        orderId: orderData.orderId,
        amountPaise: orderData.amountPaise,
        currency: orderData.currency || 'INR',
        name: 'ApnaPay Recharge',
        description: `Recharge +91 ${mobileNumber} (${selectedOperator?.operator_name || 'Operator'})`,
        prefill: {
          name: user?.fullName || user?.full_name || '',
          email: user?.email || '',
          contact: user?.phone || mobileNumber
        },
        notes: { purpose: 'recharge', mobile_number: mobileNumber }
      });

      setStep('processing');
      const verifyRes = await razorpayService.verifyRechargePayment({
        ...rzpResp,
        operator_id: Number(selectedOperatorId || selectedOperator?.id || 1),
        operator_code: selectedOperator?.operator_code,
        plan_id: selectedPlan ? selectedPlan.id : undefined,
        mobile_number: mobileNumber
      });

      const payload = verifyRes?.data || {};
      setReceiptData({
        ...payload,
        mobile_number: payload.mobile_number || mobileNumber,
        operator_name: payload.operator_name || selectedOperator?.operator_name || 'Prepaid Operator',
        circle_name: payload.circle_name || selectedCircleName,
        amount: payload.amount || amt,
        status: String(payload.status || (verifyRes?.success ? 'success' : 'failed')).toLowerCase(),
        message: verifyRes?.message
      });
      setStep('result');
      loadInitialData();
    } catch (err) {
      if (err?.cancelled) {
        setErrorMsg('Razorpay payment cancelled. You can retry anytime.');
        setStep('confirm');
      } else {
        setErrorMsg(err?.response?.data?.message || err?.message || 'Razorpay recharge failed. Please try again.');
        setStep('confirm');
      }
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
    }
  };

  const handleExecuteRecharge = async (e) => {
    if (e && e.preventDefault) e.preventDefault();
    if (submitting || inFlightRef.current) return;
    setPinError('');

    if (!/^\d{4}$|^\d{6}$/.test(rechargePin)) {
      setPinError('Please enter your 4-digit or 6-digit UPI / Security PIN.');
      return;
    }

    const amt = selectedPlan ? parseFloat(selectedPlan.amount) : parseFloat(customAmount);
    if (!/^[6-9]\d{9}$/.test(mobileNumber)) {
      setErrorMsg('Invalid 10-digit mobile number.');
      return;
    }
    if (!amt || amt <= 0) {
      setErrorMsg('Invalid recharge amount.');
      return;
    }
    if (paymentSource === 'wallet' && amt > numericWalletBalance) {
      setPinError(`Insufficient ApnaPay Wallet balance (${walletBalance} available). Add money or select Razorpay / Linked Bank.`);
      return;
    }

    inFlightRef.current = true;
    setSubmitting(true);
    setErrorMsg('');
    setStep('processing');
    try {
      // If a linked bank account is selected, verify its UPI PIN via backend first
      if (paymentSource.startsWith('bank:')) {
        const bankId = Number(paymentSource.split(':')[1]);
        const bankObj = bankAccounts.find((b) => b.id === bankId);
        await bankAccountService.checkBalance(bankId, rechargePin, bankObj ? !bankObj.hasUpiPin : false);
      }

      const res = await api.post('/recharge/payment', {
        operator_id: Number(selectedOperatorId || selectedOperator?.id || 1),
        operatorCode: selectedOperator?.operator_code,
        operator_code: selectedOperator?.operator_code,
        plan_id: selectedPlan ? selectedPlan.id : undefined,
        plan_summary: selectedPlan?.plan_name || undefined,
        state_id: selectedCircleId,
        circle_name: selectedCircleName,
        mobileNumber: mobileNumber,
        mobile_number: mobileNumber,
        amount: amt,
        payment_source: paymentSource,
        idempotency_key: idempotencyKey,
        ...(paymentSource === 'wallet' ? { mpin: rechargePin } : {})
      });
      const payload = res?.data?.data || {};
      setReceiptData({
        ...payload,
        mobile_number: payload.mobile_number || mobileNumber,
        operator_name: payload.operator_name || selectedOperator?.operator_name || 'Prepaid Operator',
        circle_name: payload.circle_name || selectedCircleName,
        amount: payload.amount || amt,
        status: String(payload.status || (res?.data?.success ? 'success' : 'failed')).toLowerCase(),
        message: res?.data?.message || payload.failure_reason
      });
      setRechargePin('');
      setStep('result');
      loadInitialData();
    } catch (err) {
      if (err?.response?.data?.code === 'MPIN_NOT_SET') {
        setShowSetMpinModal(true);
        setStep('pin');
        return;
      }
      const msg = err?.response?.data?.message || 'Recharge authorization failed. Please try again.';
      if (
        err?.response?.status === 401 ||
        err?.response?.data?.code === 'INVALID_PIN' ||
        err?.response?.data?.code === 'INVALID_MPIN' ||
        err?.response?.data?.code === 'INSUFFICIENT_WALLET_BALANCE' ||
        err?.response?.data?.code === 'MPIN_LOCKED'
      ) {
        setPinError(msg);
        setStep('pin');
      } else {
        setErrorMsg(msg);
        setStep('confirm');
      }
    } finally {
      inFlightRef.current = false;
      setSubmitting(false);
    }
  };

  const handleCheckRechargeStatus = async () => {
    if (!receiptData?.recharge_id || checkingStatus) return;
    setCheckingStatus(true);
    try {
      const res = await api.get(`/recharge/${receiptData.recharge_id}`);
      const d = res?.data?.data;
      if (d) {
        setReceiptData((prev) => ({
          ...prev,
          ...d,
          status: String(d.status || prev.status).toLowerCase(),
          message: d.failure_reason || prev.message
        }));
      }
    } catch (err) {
      setErrorMsg(err?.response?.data?.message || 'Unable to check status right now.');
    } finally {
      setCheckingStatus(false);
    }
  };

  const handleDownloadReceipt = () => {
    if (!receiptData) return;
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"/><title>ApnaPay Recharge Receipt</title><style>body{font-family:Arial,sans-serif;padding:30px;color:#0f172a;background:#f8fafc}.box{max-width:480px;margin:0 auto;background:#fff;border:1px solid #cbd5e1;border-radius:12px;padding:24px}.amt{font-size:30px;font-weight:800;color:#059669;margin:10px 0}table{width:100%;border-collapse:collapse;margin-top:14px;font-size:13px}td{padding:8px 4px;border-bottom:1px solid #e2e8f0}td:first-child{color:#64748b}td:last-child{text-align:right;font-weight:600}</style></head><body><div class="box"><h2 style="margin:0;color:#0284c7">ApnaPay Mobile Recharge</h2><div style="font-size:12px;color:#64748b">Status: ${String(receiptData.status || '').toUpperCase()}</div><div class="amt">${formatINR(receiptData.amount)}</div><table><tr><td>Mobile Number</td><td>+91 ${receiptData.mobile_number}</td></tr><tr><td>Operator</td><td>${receiptData.operator_name}</td></tr><tr><td>Circle</td><td>${receiptData.circle_name || 'All India'}</td></tr><tr><td>Transaction ID</td><td>${receiptData.transaction_code || receiptData.agent_id || receiptData.recharge_id || 'N/A'}</td></tr><tr><td>Provider Ref</td><td>${receiptData.utr_number || receiptData.provider_reference || 'N/A'}</td></tr><tr><td>Date & Time</td><td>${new Date(receiptData.created_at || Date.now()).toLocaleString('en-IN')}</td></tr>${receiptData.refund_status ? `<tr><td>Refund Status</td><td>${receiptData.refund_status}</td></tr>` : ''}</table></div><script>window.onload=function(){window.print();}</script></body></html>`;
    const win = window.open('', '_blank', 'width=600,height=700');
    if (win) {
      win.document.open();
      win.document.write(html);
      win.document.close();
    }
  };

  const handleDoneReset = () => {
    setStep('number');
    setSelectedPlan(null);
    setCustomAmount('');
    setReceiptData(null);
    setRechargePin('');
    setPinError('');
    setErrorMsg('');
    setIdempotencyKey(newIdempKey());
    loadInitialData();
  };

  return (
    <div style={{ width: '100%', maxWidth: '100%', display: 'flex', flexDirection: 'column', gap: '16px' }}>
      {errorMsg && (
        <div className="auth-alert error">
          <AlertCircleIcon size={16} />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* ========================================================= */}
      {/* STEP 1: MOBILE NUMBER ENTRY & RECENT RECHARGES            */}
      {/* ========================================================= */}
      {step === 'number' && (
        <>
          {/* Validity Reminder Card */}
          <div
            className="dashboard-card"
            style={{
              margin: 0,
              padding: '16px 20px',
              background: 'linear-gradient(135deg, rgba(8, 123, 255, 0.16) 0%, rgba(11, 27, 50, 0.96) 100%)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '14px',
              flexWrap: 'wrap'
            }}
          >
            <div>
              <div style={{ fontSize: '15px', fontWeight: '800', color: '#FFFFFF' }}>
                Be reminded before your plan validity expires
              </div>
              <div style={{ fontSize: '12px', color: '#A9BDD7', marginTop: '2px' }}>
                Instant prepaid, postpaid &amp; data top-up across Jio, Airtel, Vi, Idea, BSNL &amp; MTNL
              </div>
            </div>
            <span
              style={{
                fontSize: '11px',
                fontWeight: '700',
                color: '#00D5FF',
                background: 'rgba(0, 213, 255, 0.12)',
                border: '1px solid rgba(0, 213, 255, 0.35)',
                padding: '4px 10px',
                borderRadius: '999px'
              }}
            >
              FAST RECHARGE
            </span>
          </div>

          {/* Search by Number Card */}
          <div className="dashboard-card" style={{ margin: 0, padding: '20px' }}>
            <form onSubmit={handleNumberContinue}>
              <label style={{ display: 'block', fontSize: '13px', fontWeight: '700', color: '#A9BDD7', marginBottom: '8px' }}>
                Search by Number
              </label>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                <div
                  style={{
                    flex: '1 1 240px',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '10px',
                    height: '44px',
                    padding: '0 14px',
                    background: '#071426',
                    border: '1px solid #17385D',
                    borderRadius: '10px',
                    boxSizing: 'border-box'
                  }}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', color: '#00D5FF', flexShrink: 0 }}>
                    <SmartphoneIcon size={17} />
                  </span>
                  <input
                    type="tel"
                    inputMode="numeric"
                    maxLength={10}
                    value={mobileNumber}
                    onChange={(e) => {
                      setMobileNumber(e.target.value.replace(/\D/g, '').slice(0, 10));
                      if (errorMsg) setErrorMsg('');
                    }}
                    placeholder="Enter 10-digit mobile number"
                    style={{
                      flex: 1,
                      minWidth: 0,
                      height: '100%',
                      background: 'transparent',
                      border: 'none',
                      outline: 'none',
                      color: '#FFFFFF',
                      fontSize: '15px',
                      fontWeight: '700',
                      letterSpacing: '0.5px'
                    }}
                    autoFocus
                  />
                </div>
                <button
                  type="submit"
                  className="auth-button"
                  style={{ width: 'auto', padding: '0 22px', height: '44px', margin: 0, fontSize: '13.5px', display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                >
                  <span>Browse Plans</span>
                  <ArrowRightIcon size={15} />
                </button>
              </div>
            </form>
          </div>

          {/* Recent Recharges */}
          <div className="dashboard-card" style={{ margin: 0, padding: '20px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <HistoryIcon size={17} style={{ color: '#00A8FF' }} />
                <h3 style={{ fontSize: '15px', fontWeight: '800', color: '#FFFFFF', margin: 0 }}>
                  Recent Recharges
                </h3>
              </div>
              <button
                type="button"
                onClick={loadInitialData}
                style={{ background: 'transparent', border: 'none', color: '#00D5FF', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '4px', fontSize: '12px', fontWeight: '700' }}
              >
                <RefreshCwIcon size={13} className={loading ? 'spin' : ''} />
                <span>Refresh</span>
              </button>
            </div>

            {loading ? (
              <div style={{ textAlign: 'center', padding: '24px', color: '#A9BDD7', fontSize: '13px' }}>
                Loading recent recharges...
              </div>
            ) : history.length === 0 ? (
              <div style={{ background: '#071426', border: '1px dashed #17385D', borderRadius: '10px', padding: '20px', textAlign: 'center', color: '#A9BDD7', fontSize: '12.5px' }}>
                No recent recharges found. Enter any 10-digit mobile number above to view plans.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {history.slice(0, 6).map((item, idx) => (
                  <button
                    key={item.id || idx}
                    type="button"
                    onClick={() => handleSelectRecent(item)}
                    style={{
                      width: '100%',
                      background: '#071426',
                      border: '1px solid #17385D',
                      borderRadius: '11px',
                      padding: '12px 14px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '10px',
                      cursor: 'pointer',
                      textAlign: 'left'
                    }}
                    onMouseEnter={(e) => (e.currentTarget.style.borderColor = '#00A8FF')}
                    onMouseLeave={(e) => (e.currentTarget.style.borderColor = '#17385D')}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                      <div style={{ width: '38px', height: '38px', borderRadius: '10px', background: 'rgba(0, 168, 255, 0.14)', color: '#00D5FF', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                        <SmartphoneIcon size={18} />
                      </div>
                      <div>
                        <div style={{ fontSize: '14px', fontWeight: '700', color: '#FFFFFF' }}>
                          {item.operator_name || 'Prepaid'} • {item.mobile_number}
                        </div>
                        <div style={{ fontSize: '11.5px', color: '#A9BDD7', marginTop: '2px' }}>
                          {formatINR(item.amount)} • {item.created_at ? new Date(item.created_at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : 'Recent'}
                        </div>
                      </div>
                    </div>
                    <span style={{ fontSize: '11px', fontWeight: '700', color: '#00E599', background: 'rgba(0, 229, 153, 0.12)', padding: '3px 9px', borderRadius: '999px' }}>
                      Repeat →
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </>
      )}

      {/* ========================================================= */}
      {/* STEP 2: SELECT A RECHARGE PLAN                            */}
      {/* ========================================================= */}
      {step === 'plans' && (
        <>
          {/* Selected Number & Operator Bar */}
          <div className="dashboard-card" style={{ margin: 0, padding: '16px 20px' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '12px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                <button
                  type="button"
                  onClick={() => setStep('number')}
                  className="back-button"
                  title="Change mobile number"
                  aria-label="Back"
                >
                  <ArrowLeftIcon size={18} />
                </button>
                <div>
                  <div style={{ fontSize: '15px', fontWeight: '800', color: '#FFFFFF' }}>
                    +91 {mobileNumber}
                  </div>
                  <div style={{ fontSize: '12px', color: '#00D5FF' }}>
                    {detectingOperator
                      ? 'Detecting operator & circle...'
                      : `${selectedOperator?.operator_name || 'Prepaid Operator'} • ${selectedCircleName}`}
                  </div>
                </div>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <select
                  value={selectedOperatorId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setSelectedOperatorId(nextId);
                    const op = operators.find((o) => String(o.id) === String(nextId));
                    fetchPlansForSelection(nextId, op?.operator_code, selectedCircleId, mobileNumber);
                  }}
                  className="auth-input"
                  style={{ width: 'auto', height: '36px', fontSize: '12.5px', padding: '0 10px' }}
                >
                  {operators.map((op) => (
                    <option key={op.id} value={op.id}>
                      {op.operator_name}
                    </option>
                  ))}
                </select>
                {circles.length > 0 && (
                  <select
                    value={selectedCircleId}
                    onChange={(e) => {
                      const stId = e.target.value;
                      const cObj = circles.find((c) => String(c.state_id) === String(stId));
                      setSelectedCircleId(stId);
                      setSelectedCircleName(cObj?.name || 'All India');
                      fetchPlansForSelection(selectedOperatorId, selectedOperator?.operator_code, stId, mobileNumber);
                    }}
                    className="auth-input"
                    style={{ width: 'auto', maxWidth: '190px', height: '36px', fontSize: '12.5px', padding: '0 10px' }}
                  >
                    {circles.map((c) => (
                      <option key={c.state_id} value={c.state_id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                )}
                <button
                  type="button"
                  onClick={() => setStep('number')}
                  style={{ background: 'transparent', border: 'none', color: '#00D5FF', fontSize: '12.5px', fontWeight: '700', cursor: 'pointer' }}
                >
                  Change
                </button>
              </div>
            </div>
            {(detectionNote || planSource === 'zuelpay') && (
              <div style={{ marginTop: '10px', fontSize: '11.5px', color: '#94A3B8', display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
                <span>{detectionNote || `Operator: ${selectedOperator?.operator_name}`}</span>
                <span style={{ color: planSource === 'zuelpay' ? '#10B981' : '#38BDF8', fontWeight: '700' }}>
                  {planSource === 'zuelpay' ? '● Live ZuelPay Plans' : '● Operator Catalog'}
                </span>
              </div>
            )}
          </div>

          {/* Suggested Plans Strip */}
          {suggestedPlans.length > 0 && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '10px' }}>
              {suggestedPlans.map((sp) => (
                <button
                  key={sp.id}
                  type="button"
                  onClick={() => handleSelectPlan(sp)}
                  style={{
                    background: 'linear-gradient(135deg, rgba(8, 123, 255, 0.14) 0%, #0B1B32 100%)',
                    border: '1px solid #1E3A5F',
                    borderRadius: '12px',
                    padding: '12px 14px',
                    textAlign: 'left',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '10px'
                  }}
                >
                  <div>
                    <div style={{ fontSize: '10.5px', color: '#00D5FF', fontWeight: '700', textTransform: 'uppercase' }}>
                      Suggested Plan
                    </div>
                    <div style={{ fontSize: '18px', fontWeight: '900', color: '#FFFFFF', marginTop: '2px' }}>
                      {formatINR(sp.amount)}
                    </div>
                    <div style={{ fontSize: '11.5px', color: '#A9BDD7', marginTop: '2px' }}>
                      {sp.benefits?.data || 'Data'} • {sp.validity_days} {sp.validity_days === 1 ? 'Day' : 'Days'}
                    </div>
                  </div>
                  <ArrowRightIcon size={16} style={{ color: '#00D5FF', flexShrink: 0 }} />
                </button>
              ))}
            </div>
          )}

          {/* Search Plan + Category Tabs + Plan Cards */}
          <div className="dashboard-card" style={{ margin: 0, padding: '20px' }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '10px',
                height: '40px',
                padding: '0 12px',
                background: '#071426',
                border: '1px solid #17385D',
                borderRadius: '10px',
                marginBottom: '12px',
                boxSizing: 'border-box'
              }}
            >
              <span style={{ display: 'inline-flex', alignItems: 'center', color: '#6B87A8', flexShrink: 0 }}>
                <SearchIcon size={16} />
              </span>
              <input
                type="text"
                value={planSearch}
                onChange={(e) => setPlanSearch(e.target.value)}
                placeholder="Search a plan, e.g. 349, 5G, etc."
                style={{
                  flex: 1,
                  minWidth: 0,
                  height: '100%',
                  background: 'transparent',
                  border: 'none',
                  outline: 'none',
                  color: '#FFFFFF',
                  fontSize: '13px'
                }}
              />
            </div>

            <div style={{ display: 'flex', gap: '8px', overflowX: 'auto', paddingBottom: '6px', marginBottom: '14px' }}>
              {[
                { id: 'all', label: `All Plans (${operatorPlans.length})` },
                { id: 'popular', label: 'Popular' },
                { id: 'unlimited', label: 'Unlimited 4G+5G' },
                { id: 'true5g', label: 'True 5G Unlimited' },
                { id: 'data', label: 'Data Addon' },
                { id: 'yearly', label: 'Yearly Plans' },
                { id: 'ott', label: 'OTT & Entertainment' },
                { id: 'topup', label: 'Top Up' }
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setPlanCategory(tab.id)}
                  style={{
                    flexShrink: 0,
                    whiteSpace: 'nowrap',
                    padding: '6px 12px',
                    borderRadius: '999px',
                    border: planCategory === tab.id ? '1px solid #00D5FF' : '1px solid #17385D',
                    background: planCategory === tab.id ? 'rgba(0, 213, 255, 0.14)' : '#071426',
                    color: planCategory === tab.id ? '#00D5FF' : '#A9BDD7',
                    fontSize: '12px',
                    fontWeight: '700',
                    cursor: 'pointer'
                  }}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {plansLoading ? (
              <div style={{ textAlign: 'center', padding: '32px', color: '#A9BDD7', fontSize: '13px' }}>
                Getting plans from operator...
              </div>
            ) : filteredPlans.length === 0 ? (
              <div style={{ background: '#071426', border: '1px dashed #17385D', borderRadius: '10px', padding: '20px', textAlign: 'center', color: '#A9BDD7', fontSize: '13px' }}>
                No matching plans found for this filter. You can proceed with a custom amount below.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                {filteredPlans.map((plan) => (
                  <div
                    key={plan.id}
                    onClick={() => handleSelectPlan(plan)}
                    style={{
                      background: '#071426',
                      border: '1px solid #17385D',
                      borderRadius: '12px',
                      padding: '14px 16px',
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      flexWrap: 'wrap',
                      gap: '12px',
                      transition: 'border-color 0.15s ease'
                    }}
                    onMouseEnter={(e) => (e.currentTarget.style.borderColor = '#00A8FF')}
                    onMouseLeave={(e) => (e.currentTarget.style.borderColor = '#17385D')}
                  >
                    <div style={{ minWidth: 0, flex: '1 1 260px' }}>
                      <div style={{ display: 'flex', alignItems: 'baseline', gap: '14px', flexWrap: 'wrap' }}>
                        <span style={{ fontSize: '20px', fontWeight: '900', color: '#FFFFFF' }}>
                          {formatINR(plan.amount)}
                        </span>
                        <span style={{ fontSize: '12px', color: '#00E599', fontWeight: '700' }}>
                          Validity: {plan.validity_days} Days
                        </span>
                        {plan.benefits?.data && (
                          <span style={{ fontSize: '12px', color: '#00D5FF', fontWeight: '700' }}>
                            Data: {plan.benefits.data}
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: '13px', fontWeight: '700', color: '#FFFFFF', marginTop: '4px' }}>
                        {plan.plan_name}
                      </div>
                      <div style={{ fontSize: '11.5px', color: '#A9BDD7', marginTop: '2px' }}>
                        {plan.benefits?.voice || 'Unlimited Calls'} • {plan.benefits?.sms || '100 SMS/day'}
                      </div>
                    </div>

                    <button
                      type="button"
                      className="auth-button"
                      style={{ width: 'auto', padding: '0 16px', height: '36px', fontSize: '12.5px', margin: 0 }}
                    >
                      Select Plan →
                    </button>
                  </div>
                ))}
              </div>
            )}

            {/* Custom Amount Fallback */}
            <div style={{ marginTop: '16px', paddingTop: '14px', borderTop: '1px solid #17385D', display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
              <input
                type="number"
                min="10"
                step="1"
                value={customAmount}
                onChange={(e) => setCustomAmount(e.target.value)}
                placeholder="Or enter custom amount (₹)"
                className="auth-input"
                style={{ flex: '1 1 180px', height: '38px', fontSize: '13px' }}
              />
              <button
                type="button"
                onClick={handleProceedCustomAmount}
                className="auth-button secondary"
                style={{ width: 'auto', padding: '0 16px', height: '38px', fontSize: '12.5px', margin: 0 }}
              >
                Proceed with Amount
              </button>
            </div>
          </div>
        </>
      )}

      {/* ========================================================= */}
      {/* STEP 3: CONFIRM & PAY                                     */}
      {/* ========================================================= */}
      {step === 'confirm' && (
        <div className="dashboard-card" style={{ margin: 0, padding: '22px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '16px' }}>
            <button
              type="button"
              onClick={() => setStep('plans')}
              className="back-button"
              aria-label="Back"
            >
              <ArrowLeftIcon size={18} />
            </button>
            <div>
              <h3 style={{ fontSize: '16px', fontWeight: '800', color: '#FFFFFF', margin: 0 }}>
                Confirm Mobile Recharge
              </h3>
              <p style={{ fontSize: '12px', color: '#A9BDD7', margin: 0 }}>
                Review operator, number, and plan before paying
              </p>
            </div>
          </div>

          <div style={{ background: '#071426', border: '1px solid #17385D', borderRadius: '12px', padding: '14px', display: 'flex', flexDirection: 'column', gap: '8px', fontSize: '13px', marginBottom: '16px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span style={{ color: '#A9BDD7' }}>Mobile Number:</span>
              <span style={{ color: '#FFFFFF', fontWeight: '700' }}>+91 {mobileNumber}</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span style={{ color: '#A9BDD7' }}>Operator:</span>
              <span style={{ color: '#00D5FF', fontWeight: '700' }}>{selectedOperator?.operator_name || 'Prepaid'}</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span style={{ color: '#A9BDD7' }}>Circle / State:</span>
              <span style={{ color: '#FFFFFF', fontWeight: '600' }}>{selectedCircleName}</span>
            </div>
            {selectedPlan && (
              <>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: '#A9BDD7' }}>Selected Plan:</span>
                  <span style={{ color: '#FFFFFF', fontWeight: '600' }}>{selectedPlan.plan_name} ({selectedPlan.validity_days || selectedPlan.validity_label || 'N/A'} {selectedPlan.validity_days ? 'Days' : ''})</span>
                </div>
                {(selectedPlan.benefits?.data || selectedPlan.description) && (
                  <div style={{ fontSize: '11.5px', color: '#94A3B8', background: '#050E1C', padding: '8px 10px', borderRadius: '8px' }}>
                    {selectedPlan.benefits?.data ? `Data: ${selectedPlan.benefits.data} • ` : ''}
                    {selectedPlan.description || selectedPlan.benefits?.voice || ''}
                  </div>
                )}
              </>
            )}
            <div style={{ borderTop: '1px solid #17385D', paddingTop: '8px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ color: '#A9BDD7', fontWeight: '600' }}>Total Payable:</span>
              <span style={{ color: '#00E599', fontSize: '18px', fontWeight: '900' }}>
                {formatINR(selectedPlan ? selectedPlan.amount : customAmount)}
              </span>
            </div>
          </div>

          {/* Payment Method Selection (Wallet + Linked Bank Accounts) */}
          <div style={{ marginBottom: '16px' }}>
            <div style={{ fontSize: '12px', fontWeight: '700', color: '#A9BDD7', textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: '8px' }}>
              Select Payment Method
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <button
                type="button"
                onClick={() => setPaymentSource('wallet')}
                style={{
                  width: '100%',
                  background: '#071426',
                  border: paymentSource === 'wallet' ? '1.5px solid #00E599' : '1px solid #17385D',
                  borderRadius: '10px',
                  padding: '11px 14px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  cursor: 'pointer',
                  textAlign: 'left'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <WalletIcon size={18} style={{ color: '#00E599' }} />
                  <div>
                    <div style={{ fontSize: '13.5px', fontWeight: '700', color: '#FFFFFF' }}>ApnaPay Wallet</div>
                    <div style={{ fontSize: '11.5px', color: '#A9BDD7' }}>Usable balance: {walletBalance}</div>
                  </div>
                </div>
                <span style={{ fontSize: '11px', fontWeight: '800', color: paymentSource === 'wallet' ? '#00E599' : '#6B87A8' }}>
                  {paymentSource === 'wallet' ? '✓ SELECTED' : 'Select'}
                </span>
              </button>

              {bankAccounts.map((b) => {
                const key = `bank:${b.id}`;
                const last4 = b.accountLast4 || b.maskedAccountNumber?.slice(-4) || 'XXXX';
                const isSel = paymentSource === key;
                return (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => setPaymentSource(key)}
                    style={{
                      width: '100%',
                      background: '#071426',
                      border: isSel ? '1.5px solid #00A8FF' : '1px solid #17385D',
                      borderRadius: '10px',
                      padding: '11px 14px',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      cursor: 'pointer',
                      textAlign: 'left'
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                      <LandmarkIcon size={18} style={{ color: '#00A8FF' }} />
                      <div>
                        <div style={{ fontSize: '13.5px', fontWeight: '700', color: '#FFFFFF' }}>{b.bankName}</div>
                        <div style={{ fontSize: '11.5px', color: '#A9BDD7' }}>A/c •••• {last4} • UPI</div>
                      </div>
                    </div>
                    <span style={{ fontSize: '11px', fontWeight: '800', color: isSel ? '#00D5FF' : '#6B87A8' }}>
                      {isSel ? '✓ SELECTED' : 'Select'}
                    </span>
                  </button>
                );
              })}

              <button
                type="button"
                onClick={() => setPaymentSource('razorpay')}
                style={{
                  width: '100%',
                  background: '#071426',
                  border: paymentSource === 'razorpay' ? '1.5px solid #00D5FF' : '1px solid #17385D',
                  borderRadius: '10px',
                  padding: '11px 14px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  cursor: 'pointer',
                  textAlign: 'left'
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <CreditCardIcon size={18} style={{ color: '#00D5FF' }} />
                  <div>
                    <div style={{ fontSize: '13.5px', fontWeight: '700', color: '#FFFFFF' }}>Razorpay Payment Gateway</div>
                    <div style={{ fontSize: '11.5px', color: '#A9BDD7' }}>UPI, Debit/Credit Card &amp; NetBanking (Live)</div>
                  </div>
                </div>
                <span style={{ fontSize: '11px', fontWeight: '800', color: paymentSource === 'razorpay' ? '#00D5FF' : '#6B87A8' }}>
                  {paymentSource === 'razorpay' ? '✓ SELECTED' : 'Select'}
                </span>
              </button>
            </div>
          </div>

          <div style={{ display: 'flex', gap: '10px' }}>
            <button
              type="button"
              onClick={() => setStep('plans')}
              className="auth-button secondary"
              style={{ flex: 1, height: '42px', margin: 0, fontSize: '13px' }}
              disabled={submitting}
            >
              Change Plan
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() => {
                if (paymentSource === 'razorpay') {
                  handleRazorpayRecharge();
                  return;
                }
                setRechargePin('');
                setPinError('');
                setStep('pin');
              }}
              className="auth-button"
              style={{ flex: 2, height: '42px', margin: 0, fontSize: '13.5px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}
            >
              <ZapIcon size={15} />
              <span>
                {submitting
                  ? 'Opening Razorpay...'
                  : paymentSource === 'razorpay'
                    ? `Pay ${formatINR(selectedPlan ? selectedPlan.amount : customAmount)} via Razorpay →`
                    : `Pay ${formatINR(selectedPlan ? selectedPlan.amount : customAmount)} →`}
              </span>
            </button>
          </div>
        </div>
      )}

      {/* ========================================================= */}
      {/* STEP 4: ENTER UPI / SECURITY PIN BEFORE RECHARGE          */}
      {/* ========================================================= */}
      {step === 'pin' && (
        <div className="dashboard-card" style={{ margin: 0, padding: '22px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '16px' }}>
            <button
              type="button"
              onClick={() => !submitting && setStep('confirm')}
              className="back-button"
              aria-label="Back"
            >
              <ArrowLeftIcon size={18} />
            </button>
            <div>
              <h3 style={{ fontSize: '16px', fontWeight: '800', color: '#FFFFFF', margin: 0 }}>
                Enter UPI / Security PIN
              </h3>
              <p style={{ fontSize: '12px', color: '#A9BDD7', margin: 0 }}>
                Authorize {formatINR(selectedPlan ? selectedPlan.amount : customAmount)} for +91 {mobileNumber}
              </p>
            </div>
          </div>

          <form onSubmit={handleExecuteRecharge} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px' }}>
                <label style={{ fontSize: '12px', fontWeight: '700', color: '#A9BDD7' }}>
                  ENTER 4 OR 6-DIGIT PIN
                </label>
                <button
                  type="button"
                  onClick={() => setShowRechargePin((v) => !v)}
                  style={{ background: 'transparent', border: 'none', color: '#00D5FF', fontSize: '11.5px', fontWeight: '700', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                >
                  {showRechargePin ? <EyeOffIcon size={14} /> : <EyeIcon size={14} />}
                  <span>{showRechargePin ? 'Hide' : 'Show'}</span>
                </button>
              </div>
              <input
                type={showRechargePin ? 'text' : 'password'}
                inputMode="numeric"
                maxLength={6}
                autoFocus
                value={rechargePin}
                onChange={(e) => {
                  setRechargePin(e.target.value.replace(/\D/g, '').slice(0, 6));
                  if (pinError) setPinError('');
                }}
                placeholder="••••••"
                className="auth-input"
                style={{
                  textAlign: 'center',
                  letterSpacing: showRechargePin ? '8px' : '10px',
                  fontSize: '20px',
                  fontWeight: '800',
                  height: '48px'
                }}
              />
              {pinError && (
                <div style={{ color: '#FF4D4D', fontSize: '12px', marginTop: '6px', fontWeight: '600' }}>
                  {pinError}
                </div>
              )}
            </div>

            <div style={{ fontSize: '11.5px', color: '#A9BDD7', display: 'flex', alignItems: 'center', gap: '6px', justifyContent: 'center' }}>
              <ShieldCheckIcon size={15} style={{ color: '#00E599' }} />
              <span>Secured by ApnaPay 256-bit Encryption</span>
            </div>

            <div style={{ display: 'flex', gap: '10px' }}>
              <button
                type="button"
                onClick={() => setStep('confirm')}
                className="auth-button secondary"
                style={{ flex: 1, height: '42px', margin: 0, fontSize: '13px' }}
                disabled={submitting}
              >
                Back
              </button>
              <button
                type="submit"
                className="auth-button"
                style={{ flex: 2, height: '42px', margin: 0, fontSize: '13.5px', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}
                disabled={submitting}
              >
                <ZapIcon size={15} />
                <span>{submitting ? 'Processing Recharge...' : `Confirm & Pay ${formatINR(selectedPlan ? selectedPlan.amount : customAmount)}`}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ========================================================= */}
      {/* STEP 4: PROCESSING OVERLAY                                */}
      {/* ========================================================= */}
      {step === 'processing' && (
        <div className="dashboard-card" style={{ margin: 0, padding: '44px 24px', textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '12px' }}>
          <span style={{ color: '#00D5FF', display: 'inline-flex' }}>
            <RefreshCwIcon size={38} className="animate-spin" />
          </span>
          <h3 style={{ fontSize: '18px', fontWeight: '800', color: '#FFFFFF', margin: 0 }}>
            Processing Mobile Recharge...
          </h3>
          <p style={{ fontSize: '12.5px', color: '#A9BDD7', margin: 0 }}>
            Contacting {selectedOperator?.operator_name} via ZuelPay Gateway for +91 {mobileNumber}
          </p>
        </div>
      )}

      {/* ========================================================= */}
      {/* STEP 5: RECHARGE RESULT SCREEN (SUCCESS / PENDING / FAILED)*/}
      {/* ========================================================= */}
      {step === 'result' && receiptData && (
        <div className="dashboard-card" style={{ margin: 0, padding: '26px 22px', textAlign: 'center' }}>
          {receiptData.status === 'success' && (
            <>
              <div style={{ width: '58px', height: '58px', borderRadius: '50%', background: 'rgba(0, 229, 153, 0.16)', color: '#00E599', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 12px' }}>
                <CheckCircleIcon size={30} />
              </div>
              <h3 style={{ fontSize: '20px', fontWeight: '800', color: '#FFFFFF', margin: '0 0 4px' }}>
                Recharge Successful!
              </h3>
            </>
          )}
          {receiptData.status === 'pending' && (
            <>
              <div style={{ width: '58px', height: '58px', borderRadius: '50%', background: 'rgba(245, 158, 11, 0.16)', color: '#F59E0B', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 12px' }}>
                <HistoryIcon size={28} />
              </div>
              <h3 style={{ fontSize: '20px', fontWeight: '800', color: '#FFFFFF', margin: '0 0 4px' }}>
                Recharge Pending
              </h3>
            </>
          )}
          {receiptData.status === 'failed' && (
            <>
              <div style={{ width: '58px', height: '58px', borderRadius: '50%', background: 'rgba(239, 68, 68, 0.16)', color: '#EF4444', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 12px' }}>
                <AlertCircleIcon size={30} />
              </div>
              <h3 style={{ fontSize: '20px', fontWeight: '800', color: '#FFFFFF', margin: '0 0 4px' }}>
                Recharge Failed
              </h3>
            </>
          )}

          <p style={{ fontSize: '12.5px', color: receiptData.status === 'failed' ? '#FCA5A5' : '#A9BDD7', margin: '0 0 12px' }}>
            {receiptData.message || `+91 ${receiptData.mobile_number || mobileNumber} • ${receiptData.operator_name || selectedOperator?.operator_name}`}
          </p>

          <div style={{ fontSize: '30px', fontWeight: '900', color: receiptData.status === 'success' ? '#00E599' : '#FFFFFF', marginBottom: '16px' }}>
            {formatINR(receiptData.amount)}
          </div>

          <div style={{ background: '#071426', border: '1px solid #17385D', borderRadius: '12px', padding: '14px', textAlign: 'left', fontSize: '12.5px', display: 'flex', flexDirection: 'column', gap: '8px', marginBottom: '18px' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span style={{ color: '#A9BDD7' }}>Recharge Status</span>
              <strong style={{ color: receiptData.status === 'success' ? '#00E599' : receiptData.status === 'failed' ? '#EF4444' : '#F59E0B', textTransform: 'uppercase' }}>
                {receiptData.status || 'PENDING'}
              </strong>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span style={{ color: '#A9BDD7' }}>Mobile Number</span>
              <strong style={{ color: '#FFFFFF' }}>+91 {receiptData.mobile_number || mobileNumber}</strong>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span style={{ color: '#A9BDD7' }}>Operator</span>
              <strong style={{ color: '#00D5FF' }}>{receiptData.operator_name || selectedOperator?.operator_name}</strong>
            </div>
            {receiptData.circle_name && (
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: '#A9BDD7' }}>Circle / State</span>
                <span style={{ color: '#FFFFFF' }}>{receiptData.circle_name}</span>
              </div>
            )}
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span style={{ color: '#A9BDD7' }}>ApnaPay Transaction ID</span>
              <span style={{ color: '#FFFFFF', fontFamily: 'monospace' }}>
                {receiptData.transaction_code || receiptData.agent_id || `RCH${receiptData.recharge_id || ''}`}
              </span>
            </div>
            {(receiptData.utr_number || receiptData.provider_reference) && (
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: '#A9BDD7' }}>ZuelPay Ref / UTR</span>
                <span style={{ color: '#00D5FF', fontFamily: 'monospace' }}>
                  {receiptData.utr_number || receiptData.provider_reference}
                </span>
              </div>
            )}
            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
              <span style={{ color: '#A9BDD7' }}>Date &amp; Time</span>
              <span style={{ color: '#FFFFFF' }}>
                {new Date(receiptData.created_at || Date.now()).toLocaleString('en-IN')}
              </span>
            </div>
            {receiptData.refund_status && (
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: '#A9BDD7' }}>Refund Status</span>
                <strong style={{ color: '#10B981' }}>{receiptData.refund_status}</strong>
              </div>
            )}
          </div>

          <div style={{ display: 'flex', gap: '10px', justifyContent: 'center', flexWrap: 'wrap' }}>
            {receiptData.status === 'success' && (
              <button
                type="button"
                onClick={handleDownloadReceipt}
                className="auth-button secondary"
                style={{ width: 'auto', padding: '0 16px', height: '38px', margin: 0, fontSize: '13px', display: 'inline-flex', alignItems: 'center', gap: '6px' }}
              >
                <DownloadIcon size={14} />
                <span>Download Receipt</span>
              </button>
            )}
            {receiptData.status === 'pending' && receiptData.recharge_id && (
              <button
                type="button"
                onClick={handleCheckRechargeStatus}
                disabled={checkingStatus}
                className="auth-button secondary"
                style={{ width: 'auto', padding: '0 16px', height: '38px', margin: 0, fontSize: '13px', display: 'inline-flex', alignItems: 'center', gap: '6px' }}
              >
                <RefreshCwIcon size={14} className={checkingStatus ? 'animate-spin' : ''} />
                <span>{checkingStatus ? 'Checking...' : 'Check Status'}</span>
              </button>
            )}
            {receiptData.status === 'failed' && (
              <button
                type="button"
                onClick={() => {
                  setIdempotencyKey(newIdempKey());
                  setErrorMsg('');
                  setPinError('');
                  setStep('confirm');
                }}
                className="auth-button secondary"
                style={{ width: 'auto', padding: '0 16px', height: '38px', margin: 0, fontSize: '13px' }}
              >
                Try Again
              </button>
            )}
            <button
              type="button"
              onClick={handleDoneReset}
              className="auth-button"
              style={{ width: 'auto', padding: '0 22px', height: '38px', margin: 0, fontSize: '13px' }}
            >
              Done
            </button>
          </div>
        </div>
      )}
      <MpinModal
        isOpen={showSetMpinModal}
        mode="set"
        summaryRows={[{ label: 'Recharge Amount', value: formatINR(selectedPlan ? selectedPlan.amount : customAmount), highlight: true }]}
        actionLabel="Set MPIN & Continue"
        onClose={() => setShowSetMpinModal(false)}
        onSuccess={(newPin) => {
          setShowSetMpinModal(false);
          setRechargePin(newPin);
          setPinError('');
        }}
      />
    </div>
  );
};

export default CustomerRechargePage;
