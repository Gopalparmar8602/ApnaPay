import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import digigoldService from '../../services/digigoldService';
import walletService from '../../services/walletService';
import bankAccountService from '../../services/bankAccountService';
import {
  searchBanks,
  groupBanksByCategory,
  validateBankName,
  validateAccountNumber,
  validateIfsc,
  lookupIfscBranch,
  sanitizeIfscInput,
  sanitizeAccountNumber,
  findBank
} from '../../utils/bankValidation';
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
  ShieldCheck,
  MapPin,
  ExternalLink,
  Clock,
  Newspaper,
  ChevronDown,
  Check
} from 'lucide-react';

const formatINR = (val, decimals = 2) =>
  `₹${Number(val || 0).toLocaleString('en-IN', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals
  })}`;

const formatDateTime = (val) => {
  if (!val) return '—';
  try {
    return new Date(val).toLocaleString('en-IN', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true
    });
  } catch {
    return String(val);
  }
};

const CITIES = ['Mumbai', 'Delhi', 'Chennai', 'Bengaluru', 'Hyderabad', 'Kolkata', 'Indore'];
const NDTV_ARTICLE_URL =
  'https://www.ndtvprofit.com/markets/gold-silver-rates-live-updates-silver-gold-prices-on-december-3-mcx-latest-rates-in-mumbai-delhi-chennai-hyderabad-bengaluru-and-kolkata-12409964';

export default function CustomerDigiGoldPage() {
  const { user } = useAuth();
  const navigate = useNavigate();

  const [walletBalance, setWalletBalance] = useState(0);
  const [liveRate, setLiveRate] = useState(null);
  const [marketData, setMarketData] = useState(null);
  const [marketHistory, setMarketHistory] = useState([]);
  const [metalHistory, setMetalHistory] = useState([]);
  const [historyViewTab, setHistoryViewTab] = useState('ibja');
  const [syncStatus, setSyncStatus] = useState(null);
  const [selectedCity, setSelectedCity] = useState('Mumbai');
  const [selectedRateSource, setSelectedRateSource] = useState('ibja'); // 'ibja' | 'spot'

  const [loadingRate, setLoadingRate] = useState(false);
  const [syncingNow, setSyncingNow] = useState(false);

  const [dgAccount, setDgAccount] = useState(null);
  const [centralKycStatus, setCentralKycStatus] = useState('not_started');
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

  const [bankForm, setBankForm] = useState({ bankName: '', bankAccount: '', confirmBankAccount: '', bankIfsc: '' });
  const [linkedBankAccounts, setLinkedBankAccounts] = useState([]);
  const [selectedLinkedBankId, setSelectedLinkedBankId] = useState(null);
  const [isLinkedDropdownOpen, setIsLinkedDropdownOpen] = useState(false);
  const linkedDropdownRef = useRef(null);
  const [selectedBank, setSelectedBank] = useState(null);
  const [bankSearchQuery, setBankSearchQuery] = useState('');
  const [isBankDropdownOpen, setIsBankDropdownOpen] = useState(false);
  const bankDropdownRef = useRef(null);
  const [ifscBankPrefix, setIfscBankPrefix] = useState('');
  const [ifscBranchSuffix, setIfscBranchSuffix] = useState('');
  const [bankFieldErrors, setBankFieldErrors] = useState({ bankName: '', account: '', confirm: '', ifsc: '' });
  const [bankTouched, setBankTouched] = useState({ bankName: false, account: false, confirm: false, ifsc: false });
  const [branchStatus, setBranchStatus] = useState({ loading: false, verified: false, branch: null, message: '' });
  const [linkingBank, setLinkingBank] = useState(false);

  const [sellQuantity, setSellQuantity] = useState('');
  const [sellMpin, setSellMpin] = useState('');
  const [selling, setSelling] = useState(false);

  const [errorBox, setErrorBox] = useState(null);
  const [successBox, setSuccessBox] = useState(null);

  const loadMarketBundle = useCallback(async (sourceOverride = selectedRateSource) => {
    setLoadingRate(true);
    try {
      const targetSource = sourceOverride === 'spot' ? 'spot' : 'ibja';
      const [liveRes, ratesRes, histRes, syncRes] = await Promise.allSettled([
        digigoldService.getLiveRate(targetSource),
        digigoldService.getMarketRates(),
        digigoldService.getMarketHistory(12),
        digigoldService.getSyncStatus()
      ]);

      if (liveRes.status === 'fulfilled' && liveRes.value?.success && liveRes.value.data) {
        setLiveRate(liveRes.value.data);
        if (liveRes.value.data.marketSnapshot) {
          setMarketData(liveRes.value.data.marketSnapshot);
        }
      } else if (liveRes.status === 'rejected' && targetSource === 'spot') {
        setLiveRate(null);
      }
      if (ratesRes.status === 'fulfilled' && ratesRes.value?.success && ratesRes.value.data) {
        setMarketData(ratesRes.value.data);
        setErrorBox((prev) => (prev?.code === 'BULLION_API_UNAVAILABLE' ? null : prev));
      } else if (ratesRes.status === 'rejected') {
        const d = ratesRes.reason?.response?.data || {};
        setErrorBox({
          code: d.code || 'BULLION_API_UNAVAILABLE',
          message: d.message || 'Unable to load live bullion market rates.'
        });
      }
      if (histRes.status === 'fulfilled' && histRes.value?.success) {
        setMarketHistory(histRes.value.data?.history || []);
        setMetalHistory(histRes.value.data?.metalHistory || []);
      }
      if (syncRes.status === 'fulfilled' && syncRes.value?.success) {
        setSyncStatus(syncRes.value.data || null);
      }
    } finally {
      setLoadingRate(false);
    }
  }, [selectedRateSource]);

  const handleManualSync = async () => {
    if (syncingNow) return;
    setSyncingNow(true);
    setErrorBox(null);
    try {
      const res = await digigoldService.syncMarketRates();
      if (res?.success && res.data) {
        setMarketData(res.data);
        await loadMarketBundle();
        if (res.staleFallback) {
          setErrorBox({
            code: 'STALE_MARKET_RATE',
            message: `Live bullion API temporarily unreachable (${res.error || 'network error'}). Showing last synced MySQL rates.`
          });
        } else {
          setSuccessBox(
            res.insertedHistoryRow
              ? 'Synced new IBJA Gold & Silver benchmark snapshot + live spot feed and stored in MySQL.'
              : res.notModified
                ? 'Provider returned 304 Not Modified (ETag matched) — rates already up to date.'
                : 'Market rates checked — already up to date with latest provider snapshot (no duplicate history inserted).'
          );
        }
      }
    } catch (err) {
      const d = err?.response?.data || {};
      setErrorBox({ code: d.code, message: d.message || 'Manual bullion market sync failed.' });
    } finally {
      setSyncingNow(false);
    }
  };

  const loadAccountData = useCallback(async () => {
    walletService.getBalance()
      .then((r) => setWalletBalance(parseFloat(r?.data?.availableBalance ?? r?.data?.balance ?? 0) || 0))
      .catch(() => { });

    try {
      const [r, linkedRes] = await Promise.allSettled([
        digigoldService.getAccount(),
        bankAccountService.getLinkedAccounts()
      ]);
      if (r.status === 'fulfilled' && r.value?.success && r.value.data) {
        setDgAccount(r.value.data.account);
        setCentralKycStatus(r.value.data.centralKycStatus || 'not_started');
        setOrders(Array.isArray(r.value.data.orders) ? r.value.data.orders : []);
      }
      if (linkedRes.status === 'fulfilled' && Array.isArray(linkedRes.value?.data)) {
        const activeList = linkedRes.value.data;
        setLinkedBankAccounts(activeList);
        // Pre-select matching saved bank preference if present, else primary account
        const savedAccount = r.status === 'fulfilled' ? r.value?.data?.account : null;
        if (savedAccount?.bank_ifsc && savedAccount?.bank_account_masked) {
          const savedLast4 = String(savedAccount.bank_account_masked).slice(-4);
          const matched = activeList.find(
            (b) => String(b.ifscCode || '').toUpperCase() === String(savedAccount.bank_ifsc).toUpperCase()
              && String(b.accountLast4 || '') === savedLast4
          );
          if (matched) setSelectedLinkedBankId(matched.id);
        } else {
          setSelectedLinkedBankId((prev) => {
            if (prev && activeList.some((b) => b.id === prev)) return prev;
            const primary = activeList.find((b) => b.isPrimary) || activeList[0];
            return primary ? primary.id : null;
          });
        }
      }
    } catch {
      // ignore initial load
    }
  }, []);

  const clientPollSeconds = Math.min(
    60,
    Math.max(15, Number(syncStatus?.recommendedClientPollSeconds || (marketData?.liveSpot?.connected ? 15 : 30)))
  );

  // Initial load + Provider-aware automatic polling + focus/visibility re-sync
  useEffect(() => {
    loadMarketBundle();
    loadAccountData();
    if (user) {
      setRegForm((p) => ({
        ...p,
        customerName: p.customerName || user.fullName || user.full_name || '',
        customerMobile: p.customerMobile || String(user.phone || '').replace(/\D/g, '').slice(-10),
        customerEmail: p.customerEmail || user.email || ''
      }));
    }
    const onFocusOrVisible = () => {
      if (document.visibilityState === 'visible') {
        loadMarketBundle();
      }
    };
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);
    const handleOutsideDropdown = (ev) => {
      if (bankDropdownRef.current && !bankDropdownRef.current.contains(ev.target)) {
        setIsBankDropdownOpen(false);
      }
      if (linkedDropdownRef.current && !linkedDropdownRef.current.contains(ev.target)) {
        setIsLinkedDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutsideDropdown);
    return () => {
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
      document.removeEventListener('mousedown', handleOutsideDropdown);
    };
  }, [loadMarketBundle, loadAccountData, user]);

  // Dynamic adaptive polling interval driven by backend provider freshness
  useEffect(() => {
    const pollTimer = setInterval(() => {
      loadMarketBundle();
    }, clientPollSeconds * 1000);
    return () => clearInterval(pollTimer);
  }, [clientPollSeconds, loadMarketBundle]);

  const activeSourceQuotes = selectedRateSource === 'spot'
    ? (marketData?.liveSpot?.connected ? marketData.liveSpot.indicativeQuotes : null)
    : (marketData?.indicativeQuotes || null);

  const activeBenchmarkPerGram = activeSourceQuotes?.benchmark24kPerGram ?? (liveRate?.rateSource === selectedRateSource ? liveRate?.benchmark24kPerGram : null);
  const activeBuyPerGram = activeSourceQuotes?.buyRatePerGram ?? (liveRate?.rateSource === selectedRateSource ? liveRate?.gBuy : null);
  const activeSellPerGram = activeSourceQuotes?.sellRatePerGram ?? (liveRate?.rateSource === selectedRateSource ? liveRate?.gSell : null);
  const activeSpreadBuy = activeSourceQuotes?.buySpreadPct ?? 1.5;
  const activeSpreadSell = activeSourceQuotes?.sellSpreadPct ?? 1.5;
  const activeTaxPct = activeSourceQuotes?.gstPct ?? 3;

  // Auto-recalculate displayed buy quote STRICTLY from selected rate source
  useEffect(() => {
    if (!buyCalc || !activeBuyPerGram || !(Number(buyAmount) >= 10)) return;
    if (
      Number(buyCalc.indicativeRatePerGram) === Number(activeBuyPerGram) &&
      buyCalc.rateSource === selectedRateSource
    ) {
      return;
    }
    digigoldService
      .calculateRate({ rateSource: selectedRateSource, type: 'buy', amount: Number(buyAmount) })
      .then((r) => {
        if (r?.success) setBuyCalc(r.data);
      })
      .catch(() => { });
  }, [activeBuyPerGram, selectedRateSource, buyAmount, buyCalc]);

  const handleRegister = async (e) => {
    e.preventDefault();
    setErrorBox(null);
    setSuccessBox(null);
    setRegistering(true);
    try {
      const r = await digigoldService.registerCustomer(regForm);
      if (r?.success) {
        setSuccessBox(
          `${r.message || 'Digital Gold profile saved.'} (ID: ${r.data?.customerId} | KYC: ${String(r.kycStatus || 'pending').toUpperCase()})`
        );
        loadAccountData();
      } else {
        setErrorBox({ code: r?.code, message: r?.message });
      }
    } catch (err) {
      const d = err?.response?.data || {};
      setErrorBox({ code: d.code, message: d.message || 'Registration failed.' });
    } finally {
      setRegistering(false);
    }
  };

  const handleSwitchRateSource = async (nextSource) => {
    if (nextSource === selectedRateSource) return;
    setSelectedRateSource(nextSource);
    setErrorBox(null);
    try {
      const r = await digigoldService.getLiveRate(nextSource);
      if (r?.success && r.data) {
        setLiveRate(r.data);
        if (r.data.marketSnapshot) setMarketData(r.data.marketSnapshot);
      }
      if (buyCalc && Number(buyAmount) >= 10) {
        const calcRes = await digigoldService.calculateRate({ rateSource: nextSource, type: 'buy', amount: Number(buyAmount) });
        if (calcRes?.success) setBuyCalc(calcRes.data);
      }
    } catch (err) {
      const d = err?.response?.data || {};
      setErrorBox({ code: d.code, message: d.message || `Unable to switch indicative quotes to ${nextSource === 'spot' ? 'International Spot' : 'IBJA Benchmark'}.` });
    }
  };

  const handleCalculateBuy = async () => {
    if (!activeBuyPerGram) {
      return setErrorBox({
        message: selectedRateSource === 'spot'
          ? 'Live international spot feed is unavailable right now.'
          : 'Refresh IBJA market rates first.'
      });
    }
    setErrorBox(null);
    try {
      const r = await digigoldService.calculateRate({ rateSource: selectedRateSource, type: 'buy', amount: Number(buyAmount) });
      if (r?.success) setBuyCalc(r.data);
      else setErrorBox({ code: r?.code, message: r?.message });
    } catch (err) {
      const d = err?.response?.data || {};
      setErrorBox({ code: d.code, message: d.message || 'Indicative quote calculation failed.' });
    }
  };

  const handleBuyGold = async (e) => {
    e.preventDefault();
    setErrorBox(null);
    setSuccessBox(null);
    if (!/^\d{4,6}$/.test(buyMpin)) return setErrorBox({ message: 'Enter your 4-6 digit MPIN to record simulation.' });

    setBuying(true);
    try {
      let blockIdToUse = liveRate?.rateSource === selectedRateSource ? liveRate?.blockId : null;
      if (!blockIdToUse) {
        const freshQuote = await digigoldService.getLiveRate(selectedRateSource);
        blockIdToUse = freshQuote?.data?.blockId;
        if (freshQuote?.data) setLiveRate(freshQuote.data);
      }
      if (!blockIdToUse) {
        return setErrorBox({ message: 'Selected rate blockId missing. Click Sync Market Rates.' });
      }
      const r = await digigoldService.buyGold({
        customerId: dgAccount?.customer_id,
        blockId: blockIdToUse,
        amount: Number(buyAmount),
        mpin: buyMpin,
        idempotencyKey: `DGB-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
      });
      if (r?.success) {
        setSuccessBox(
          `${r.message || `Simulated ${r.data?.quantityGrams || ''}g 24K Gold quote (${formatINR(buyAmount)}).`} Order: ${r.data?.merchantOrderId}`
        );
        setBuyMpin('');
        loadAccountData();
      } else {
        setErrorBox({ code: r?.code, message: r?.message });
      }
    } catch (err) {
      const d = err?.response?.data || {};
      setErrorBox({ code: d.code, message: d.message || 'Digital Gold simulation failed.' });
    } finally {
      setBuying(false);
    }
  };

  const fullBankIfsc = ifscBankPrefix || ifscBranchSuffix ? `${ifscBankPrefix}0${ifscBranchSuffix}` : '';
  const detectedIfscBank = selectedBank || (ifscBankPrefix.length === 4 ? findBank(ifscBankPrefix) : null);
  const isDgBankNameValid = Boolean(bankForm.bankName) && validateBankName(bankForm.bankName).valid;
  const isDgAccountValid = Boolean(bankForm.bankAccount) && validateAccountNumber(bankForm.bankAccount, selectedBank).valid;
  const isDgConfirmValid = isDgAccountValid && bankForm.confirmBankAccount === bankForm.bankAccount;
  const isDgIfscValid = /^[A-Z]{4}0[A-Z0-9]{6}$/.test(fullBankIfsc) && validateIfsc(fullBankIfsc, selectedBank).valid && !bankFieldErrors.ifsc;
  const filteredGroupedBanks = groupBanksByCategory(searchBanks(bankSearchQuery));

  const triggerDgIfscLookup = async (code, bankOverride = selectedBank) => {
    if (code.length !== 11) return;
    const syncRes = validateIfsc(code, bankOverride);
    if (!syncRes.valid) {
      setBankFieldErrors((p) => ({ ...p, ifsc: syncRes.error }));
      setBranchStatus({ loading: false, verified: false, branch: null, message: '' });
      return;
    }
    setBranchStatus({ loading: true, verified: false, branch: null, message: '' });
    try {
      const bankObj = bankOverride || findBank(code.slice(0, 4));
      const res = await lookupIfscBranch(code, bankObj);
      if (res.valid) {
        setBranchStatus({
          loading: false,
          verified: true,
          branch: res.branch,
          message: res.branch?.bankName
            ? `${res.branch.bankName}${res.branch.branch ? ` • ${res.branch.branch}` : ''}`
            : res.statusMessage || 'IFSC format validated'
        });
        setBankFieldErrors((p) => ({ ...p, ifsc: '' }));
      } else {
        setBranchStatus({ loading: false, verified: false, branch: null, message: '' });
        setBankFieldErrors((p) => ({ ...p, ifsc: res.error || 'Invalid branch IFSC code.' }));
      }
    } catch (_) {
      setBranchStatus({ loading: false, verified: true, branch: null, message: 'IFSC format validated' });
    }
  };

  const handleDgSelectBank = (bank) => {
    setSelectedBank(bank);
    setBankSearchQuery(bank.name);
    setIsBankDropdownOpen(false);
    setIfscBankPrefix(bank.ifscPrefix);
    const maxLen = bank.accountLength?.max || 18;
    const truncatedAcct = bankForm.bankAccount ? bankForm.bankAccount.slice(0, maxLen) : '';
    const truncatedConfirm = bankForm.confirmBankAccount ? bankForm.confirmBankAccount.slice(0, maxLen) : '';
    const full = ifscBranchSuffix ? `${bank.ifscPrefix}0${ifscBranchSuffix}` : `${bank.ifscPrefix}0`;

    setBankForm((p) => ({
      ...p,
      bankName: bank.name,
      bankAccount: truncatedAcct,
      confirmBankAccount: truncatedConfirm,
      bankIfsc: full
    }));

    const acctErr = truncatedAcct && !validateAccountNumber(truncatedAcct, bank).valid
      ? validateAccountNumber(truncatedAcct, bank).error
      : '';
    const confErr = truncatedConfirm && truncatedConfirm !== truncatedAcct ? 'Account numbers do not match.' : '';
    let ifscErr = '';
    if (ifscBranchSuffix && ifscBranchSuffix.length < 6) {
      ifscErr = 'Please enter the remaining 6 branch-code characters.';
      setBranchStatus({ loading: false, verified: false, branch: null, message: '' });
    } else if (ifscBranchSuffix.length === 6) {
      const iv = validateIfsc(full, bank);
      if (!iv.valid) {
        ifscErr = iv.error;
        setBranchStatus({ loading: false, verified: false, branch: null, message: '' });
      } else {
        triggerDgIfscLookup(full, bank);
      }
    } else {
      setBranchStatus({ loading: false, verified: false, branch: null, message: '' });
    }
    setBankFieldErrors({ bankName: '', account: acctErr, confirm: confErr, ifsc: ifscErr });
    setBankTouched((p) => ({
      ...p,
      bankName: true,
      account: Boolean(truncatedAcct),
      confirm: Boolean(truncatedConfirm),
      ifsc: Boolean(ifscBranchSuffix)
    }));
  };

  const handleDgBankNameChange = (e) => {
    const val = e.target.value;
    setBankSearchQuery(val);
    setIsBankDropdownOpen(true);
    setBankTouched((p) => ({ ...p, bankName: true }));
    const nameVal = validateBankName(val);
    const nameErr = !nameVal.valid && val.trim().length > 0 ? nameVal.error : '';
    const matched = findBank(val);
    if (matched) {
      setSelectedBank(matched);
      setIfscBankPrefix(matched.ifscPrefix);
      const full = ifscBranchSuffix ? `${matched.ifscPrefix}0${ifscBranchSuffix}` : '';
      setBankForm((p) => ({ ...p, bankName: val, bankIfsc: full }));
      setBankFieldErrors((p) => ({ ...p, bankName: nameErr }));
      if (full && ifscBranchSuffix.length === 6) {
        triggerDgIfscLookup(full, matched);
      }
    } else {
      if (selectedBank) {
        setSelectedBank(null);
        setIfscBankPrefix('');
        setBranchStatus({ loading: false, verified: false, branch: null, message: '' });
        setBankForm((p) => ({ ...p, bankName: val, bankIfsc: '' }));
      } else {
        setBankForm((p) => ({ ...p, bankName: val }));
      }
      setBankFieldErrors((p) => ({ ...p, bankName: nameErr }));
    }
  };

  const handleDgAccountChange = (e) => {
    const maxLen = selectedBank ? selectedBank.accountLength.max : 18;
    const clean = sanitizeAccountNumber(e.target.value, maxLen);
    setBankForm((p) => ({ ...p, bankAccount: clean }));
    setBankTouched((p) => ({ ...p, account: true }));
    let accErr = '';
    if (!clean) {
      accErr = 'Account number is required.';
    } else {
      const res = validateAccountNumber(clean, selectedBank);
      if (!res.valid) accErr = res.error;
    }
    const confErr = bankForm.confirmBankAccount && clean !== bankForm.confirmBankAccount ? 'Account numbers do not match.' : '';
    setBankFieldErrors((p) => ({ ...p, account: accErr, ...(bankForm.confirmBankAccount ? { confirm: confErr } : {}) }));
  };

  const handleDgConfirmChange = (e) => {
    const maxLen = selectedBank ? selectedBank.accountLength.max : 18;
    const clean = sanitizeAccountNumber(e.target.value, maxLen);
    setBankForm((p) => ({ ...p, confirmBankAccount: clean }));
    setBankTouched((p) => ({ ...p, confirm: true }));
    const confErr = !clean
      ? 'Please confirm your account number.'
      : clean !== bankForm.bankAccount
        ? 'Account numbers do not match.'
        : '';
    setBankFieldErrors((p) => ({ ...p, confirm: confErr }));
  };

  const handleDgIfscPrefixChange = (e) => {
    const clean = e.target.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
    setIfscBankPrefix(clean);
    setBankTouched((p) => ({ ...p, ifsc: true }));
    const full = clean || ifscBranchSuffix ? `${clean}0${ifscBranchSuffix}` : '';
    setBankForm((p) => ({ ...p, bankIfsc: full }));
    if (clean.length < 4) {
      setBankFieldErrors((p) => ({ ...p, ifsc: 'Please enter the first 4 alphabetic characters of the bank code.' }));
      setBranchStatus({ loading: false, verified: false, branch: null, message: '' });
    } else if (ifscBranchSuffix.length < 6) {
      setBankFieldErrors((p) => ({ ...p, ifsc: 'Please enter the remaining 6 branch-code characters.' }));
      setBranchStatus({ loading: false, verified: false, branch: null, message: '' });
    } else {
      setBankFieldErrors((p) => ({ ...p, ifsc: '' }));
      triggerDgIfscLookup(full, selectedBank);
    }
  };

  const handleDgIfscBranchChange = (e) => {
    const clean = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
    setIfscBranchSuffix(clean);
    setBankTouched((p) => ({ ...p, ifsc: true }));
    const activePrefix = selectedBank ? selectedBank.ifscPrefix : ifscBankPrefix;
    const full = activePrefix || clean ? `${activePrefix}0${clean}` : '';
    setBankForm((p) => ({ ...p, bankIfsc: full }));
    if (activePrefix.length < 4) {
      setBankFieldErrors((p) => ({ ...p, ifsc: 'Please enter the first 4 alphabetic characters of the bank code.' }));
      setBranchStatus({ loading: false, verified: false, branch: null, message: '' });
    } else if (clean.length < 6) {
      setBankFieldErrors((p) => ({ ...p, ifsc: 'Please enter the remaining 6 branch-code characters.' }));
      setBranchStatus({ loading: false, verified: false, branch: null, message: '' });
    } else {
      setBankFieldErrors((p) => ({ ...p, ifsc: '' }));
      triggerDgIfscLookup(full, selectedBank);
    }
  };

  const handleDgIfscPaste = (e) => {
    e.preventDefault();
    const clean = sanitizeIfscInput(e.clipboardData.getData('text'));
    if (!clean) return;
    setBankTouched((p) => ({ ...p, ifsc: true }));
    if (clean.length === 11 && clean[4] === '0') {
      const p4 = clean.slice(0, 4);
      const b6 = clean.slice(5, 11);
      const prefixToUse = selectedBank ? selectedBank.ifscPrefix : p4;
      setIfscBankPrefix(prefixToUse);
      setIfscBranchSuffix(b6);
      const full = `${prefixToUse}0${b6}`;
      setBankForm((p) => ({ ...p, bankIfsc: full }));
      if (selectedBank && p4 !== selectedBank.ifscPrefix) {
        setBankFieldErrors((p) => ({ ...p, ifsc: 'IFSC code does not match the selected bank.' }));
      } else {
        setBankFieldErrors((p) => ({ ...p, ifsc: '' }));
        triggerDgIfscLookup(full, selectedBank);
      }
    } else if (clean.length <= 6) {
      setIfscBranchSuffix(clean);
      const activePrefix = selectedBank ? selectedBank.ifscPrefix : ifscBankPrefix;
      const full = `${activePrefix}0${clean}`;
      setBankForm((p) => ({ ...p, bankIfsc: full }));
      if (clean.length === 6 && activePrefix.length === 4) {
        triggerDgIfscLookup(full, selectedBank);
      }
    }
  };

  const handleSaveSelectedLinkedBank = async () => {
    if (!selectedLinkedBankId) return;
    setErrorBox(null);
    setSuccessBox(null);
    setLinkingBank(true);
    try {
      const r = await digigoldService.addBankAccount({ linkedBankAccountId: selectedLinkedBankId });
      if (r?.success) {
        setSuccessBox(
          `${r.message || 'Payout bank preference saved.'} (${r.data?.bankName || 'Linked Bank'} • ${r.data?.bankAccountMasked || ''})`
        );
        loadAccountData();
      } else {
        setErrorBox({ code: r?.code, message: r?.message });
      }
    } catch (err) {
      const d = err?.response?.data || {};
      setErrorBox({ code: d.code, message: d.message || 'Unable to save selected linked bank account.' });
    } finally {
      setLinkingBank(false);
    }
  };

  const handleAddBank = async (e) => {
    e.preventDefault();
    setErrorBox(null);
    setSuccessBox(null);
    setBankTouched({ bankName: true, account: true, confirm: true, ifsc: true });

    const nameCheck = validateBankName(bankForm.bankName);
    if (!nameCheck.valid) {
      setBankFieldErrors((p) => ({ ...p, bankName: nameCheck.error }));
      return setErrorBox({ message: nameCheck.error });
    }
    if (!isDgAccountValid) {
      const accCheck = validateAccountNumber(bankForm.bankAccount, selectedBank);
      const msg = accCheck.error || 'Valid bank account number (9-18 digits) is required.';
      setBankFieldErrors((p) => ({ ...p, account: msg }));
      return setErrorBox({ message: msg });
    }
    if (!isDgConfirmValid) {
      setBankFieldErrors((p) => ({ ...p, confirm: 'Account numbers do not match.' }));
      return setErrorBox({ message: 'Account Number and Confirm Account must match.' });
    }
    const ifscRes = validateIfsc(fullBankIfsc, selectedBank);
    if (!ifscRes.valid) {
      setBankFieldErrors((p) => ({ ...p, ifsc: ifscRes.error }));
      return setErrorBox({ message: ifscRes.error });
    }

    setLinkingBank(true);
    try {
      const r = await digigoldService.addBankAccount({
        bankAccount: bankForm.bankAccount,
        confirmBankAccount: bankForm.confirmBankAccount,
        bankIfsc: fullBankIfsc,
        bankName: bankForm.bankName.trim() || detectedIfscBank?.name || branchStatus.branch?.bankName || undefined
      });
      if (r?.success) {
        setSuccessBox(r.message || `Payout bank preference saved: ${r.data?.bankId}`);
        setBankForm({ bankName: '', bankAccount: '', confirmBankAccount: '', bankIfsc: '' });
        setSelectedBank(null);
        setBankSearchQuery('');
        setIfscBankPrefix('');
        setIfscBranchSuffix('');
        setBankTouched({ bankName: false, account: false, confirm: false, ifsc: false });
        setBankFieldErrors({ bankName: '', account: '', confirm: '', ifsc: '' });
        setBranchStatus({ loading: false, verified: false, branch: null, message: '' });
        loadAccountData();
      } else {
        setErrorBox({ code: r?.code, message: r?.message });
      }
    } catch (err) {
      const d = err?.response?.data || {};
      setErrorBox({ code: d.code, message: d.message || 'Bank saving failed.' });
    } finally {
      setLinkingBank(false);
    }
  };

  const handleSellGold = async (e) => {
    e.preventDefault();
    setErrorBox(null);
    setSuccessBox(null);
    if (!liveRate?.blockId) return setErrorBox({ message: 'Sync live market rates before simulating sell.' });
    if (!/^\d{4,6}$/.test(sellMpin)) return setErrorBox({ message: 'Enter your 4-6 digit MPIN to record sell simulation.' });

    setSelling(true);
    try {
      let blockIdToUse = liveRate?.rateSource === selectedRateSource ? liveRate?.blockId : null;
      if (!blockIdToUse) {
        const freshQuote = await digigoldService.getLiveRate(selectedRateSource);
        blockIdToUse = freshQuote?.data?.blockId;
        if (freshQuote?.data) setLiveRate(freshQuote.data);
      }
      if (!blockIdToUse) {
        return setErrorBox({ message: 'Selected rate blockId missing. Sync rates first.' });
      }
      const r = await digigoldService.sellGold({
        customerId: dgAccount?.customer_id,
        blockId: blockIdToUse,
        quantity: sellQuantity,
        bankId: dgAccount?.bank_id,
        mpin: sellMpin
      });
      if (r?.success) {
        setSuccessBox(r.message || `Simulated sell quote for ${r.data?.quantity || sellQuantity}g!`);
        setSellMpin('');
        loadAccountData();
      } else {
        setErrorBox({ code: r?.code, message: r?.message });
      }
    } catch (err) {
      const d = err?.response?.data || {};
      setErrorBox({ code: d.code, message: d.message || 'Digital Gold sell simulation failed.' });
    } finally {
      setSelling(false);
    }
  };

  const b = marketData?.benchmarks || {};
  const ibjaMeta = marketData?.ibjaProvider || syncStatus?.ibjaProvider || {};
  const spotData = marketData?.liveSpot || null;
  const spotBenchmarks = spotData?.benchmarks || {};
  const q = marketData?.indicativeQuotes || {};
  const isIbjaStale = Boolean(marketData?.stale || ibjaMeta?.stale || syncStatus?.isStale);
  const isStale = isIbjaStale;
  const kycStatusLabel = String(dgAccount?.kyc_status || centralKycStatus || 'not_started').toLowerCase();

  const benchmarkCards = [
    b.gold24k && {
      key: 'g24',
      title: 'Gold 24K (999)',
      unit: b.gold24k.unit || '10 grams',
      price: formatINR(b.gold24k.pricePerUnit, 0),
      gram: `${formatINR(b.gold24k.pricePerGram)} / g`,
      change: b.gold24k.change,
      hasChange: true,
      accent: '#FBBF24'
    },
    b.gold22k && {
      key: 'g22',
      title: 'Gold 22K (916)',
      unit: b.gold22k.unit || '10 grams',
      price: formatINR(b.gold22k.pricePerUnit, 0),
      gram: `${formatINR(b.gold22k.pricePerGram)} / g`,
      change: b.gold22k.change,
      hasChange: true,
      accent: '#F59E0B'
    },
    b.gold18k && {
      key: 'g18',
      title: 'Gold 18K (750)',
      unit: b.gold18k.unit || '10 grams',
      price: formatINR(b.gold18k.pricePerUnit, 0),
      gram: `${formatINR(b.gold18k.pricePerGram)} / g`,
      change: b.gold18k.change,
      hasChange: true,
      accent: '#38BDF8'
    },
    b.silver999 && {
      key: 's999',
      title: 'Silver 999',
      unit: b.silver999.unit || '1 kg',
      price: formatINR(b.silver999.pricePerUnit, 0),
      gram: `${formatINR(b.silver999.pricePerGram)} / g`,
      change: b.silver999.change,
      hasChange: true,
      accent: '#E2E8F0'
    }
  ].filter(Boolean);

  const spotCards = spotData?.connected
    ? [
      spotBenchmarks.gold24k && {
        key: 'spot_g24',
        title: 'Gold 24K (999 Spot)',
        unit: spotBenchmarks.gold24k.unit || '10 grams',
        price: formatINR(spotBenchmarks.gold24k.pricePerUnit, 0),
        gram: `${formatINR(spotBenchmarks.gold24k.pricePerGram)} / g`,
        change: spotBenchmarks.gold24k.change,
        accent: '#FBBF24'
      },
      spotBenchmarks.gold22k && {
        key: 'spot_g22',
        title: 'Gold 22K (916 Spot)',
        unit: spotBenchmarks.gold22k.unit || '10 grams',
        price: formatINR(spotBenchmarks.gold22k.pricePerUnit, 0),
        gram: `${formatINR(spotBenchmarks.gold22k.pricePerGram)} / g`,
        change: spotBenchmarks.gold22k.change,
        accent: '#F59E0B'
      },
      spotBenchmarks.gold18k && {
        key: 'spot_g18',
        title: 'Gold 18K (750 Spot)',
        unit: spotBenchmarks.gold18k.unit || '10 grams',
        price: formatINR(spotBenchmarks.gold18k.pricePerUnit, 0),
        gram: `${formatINR(spotBenchmarks.gold18k.pricePerGram)} / g`,
        change: spotBenchmarks.gold18k.change,
        accent: '#38BDF8'
      },
      spotBenchmarks.silver999 && {
        key: 'spot_s999',
        title: 'Silver 999 (Spot)',
        unit: spotBenchmarks.silver999.unit || '1 kg',
        price: formatINR(spotBenchmarks.silver999.pricePerUnit, 0),
        gram: `${formatINR(spotBenchmarks.silver999.pricePerGram)} / g`,
        change: spotBenchmarks.silver999.change,
        accent: '#E2E8F0'
      }
    ].filter(Boolean)
    : [];

  return (
    <div style={pageStackStyle}>
      {/* Hero Banner */}
      <div style={{ ...heroBannerStyle, borderColor: 'rgba(245, 158, 11, 0.35)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
          <div style={{ width: '48px', height: '48px', borderRadius: '12px', background: 'rgba(245, 158, 11, 0.18)', border: '1px solid rgba(245, 158, 11, 0.42)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#FBBF24' }}>
            <Sparkles size={24} />
          </div>
          <div>
            <span style={{ fontSize: '11px', fontWeight: '800', color: '#00D5FF', textTransform: 'uppercase' }}>
              Provider-Aware Market Sync • Demo Simulation Vault
            </span>
            <h2 style={{ margin: '2px 0 0', fontSize: '21px', fontWeight: '900', color: '#FFFFFF' }}>
              Digital Gold &amp; Silver Market Rates
            </h2>
            <p style={{ margin: '2px 0 0', fontSize: '12.5px', color: '#A9BDD7' }}>
              IBJA National Benchmarks (AM/PM) + Live International Spot Indicative Feed • Automatic updates when provider publishes changes
            </p>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          <div style={{ background: 'rgba(245, 158, 11, 0.12)', border: '1px solid rgba(245, 158, 11, 0.35)', borderRadius: '10px', padding: '8px 14px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
              <span style={{ fontSize: '10px', fontWeight: '800', color: '#FBBF24', textTransform: 'uppercase' }}>
                {selectedRateSource === 'spot' ? 'Spot 24K Quote' : 'IBJA 24K Quote'} (Buy / Sell)
              </span>
              <span style={{ fontSize: '9px', fontWeight: '800', padding: '1px 6px', borderRadius: '999px', background: 'rgba(0, 213, 255, 0.18)', color: '#00D5FF' }}>
                SIMULATION
              </span>
            </div>
            <div style={{ fontSize: '13.5px', fontWeight: '800', color: '#FFFFFF' }}>
              {activeBuyPerGram && activeSellPerGram
                ? `${formatINR(activeBuyPerGram)}/g • ${formatINR(activeSellPerGram)}/g`
                : loadingRate
                  ? 'Loading...'
                  : 'Unavailable'}
            </div>
          </div>
          <div style={walletPillStyle}>
            <Wallet size={16} style={{ color: '#00D5FF' }} />
            <span>Wallet (Untouched):</span>
            <strong style={{ color: '#00E599' }}>{formatINR(walletBalance)}</strong>
          </div>
          <button
            type="button"
            onClick={handleManualSync}
            disabled={syncingNow || loadingRate}
            style={{ ...secondaryBtnStyle(syncingNow || loadingRate), background: '#F59E0B', color: '#050D1B', border: 'none', height: '40px' }}
          >
            <RefreshCw size={14} className={syncingNow || loadingRate ? 'animate-spin' : ''} /> {syncingNow ? 'Syncing...' : 'Sync Market Rates'}
          </button>
        </div>
      </div>

      {/* Sync Status & Source Timestamp Strip */}
      <div
        style={{
          ...subCardStyle,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          flexWrap: 'wrap',
          gap: '10px',
          borderColor: isStale ? 'rgba(245, 158, 11, 0.45)' : 'rgba(0, 213, 255, 0.25)'
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', fontSize: '12px' }}>
          <span
            style={{
              ...statusBadgeStyle(isStale ? 'pending' : 'success'),
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px'
            }}
          >
            <Clock size={12} />
            {isStale ? 'STALE / RETRYING' : `PROVIDER-AWARE SYNC (${clientPollSeconds}s UI)`}
          </span>
          <span style={{ color: '#A9BDD7' }}>
            IBJA Session: <strong style={{ color: '#FFFFFF' }}>{marketData?.rateDate || syncStatus?.rateDate || '—'} ({marketData?.sessionName || syncStatus?.sessionName || 'AM'})</strong>
          </span>
          <span style={{ color: '#A9BDD7' }}>
            Source Published: <strong style={{ color: '#00D5FF' }}>{formatDateTime(marketData?.sourceRetrievedAt || syncStatus?.sourceRetrievedAt)}</strong>
          </span>
          <span style={{ color: '#A9BDD7' }}>
            Last Synced: <strong style={{ color: '#00E599' }}>{formatDateTime(syncStatus?.lastSuccessAt || marketData?.syncedAt)}</strong>
          </span>
          {marketData?.ibjaProvider?.cacheMaxAgeSeconds && (
            <span style={{ color: '#94A3B8' }}>
              IBJA Cache TTL: <strong style={{ color: '#CBD5E1' }}>{marketData.ibjaProvider.cacheMaxAgeSeconds}s</strong>
            </span>
          )}
        </div>

        {/* City Selection Dropdown */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <MapPin size={14} style={{ color: '#00D5FF' }} />
          <span style={{ fontSize: '12px', color: '#A9BDD7' }}>City Reference:</span>
          <select
            value={selectedCity}
            onChange={(e) => setSelectedCity(e.target.value)}
            style={{ ...inputStyle, width: 'auto', height: '32px', padding: '0 10px', fontSize: '12px' }}
          >
            {CITIES.map((city) => (
              <option key={city} value={city} style={{ background: '#071426', color: '#FFFFFF' }}>
                {city}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* A. Official IBJA National Benchmark Rates */}
      <div style={cardStyle}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#FFFFFF', fontSize: '15px', fontWeight: '800', flexWrap: 'wrap' }}>
            <TrendingUp size={17} style={{ color: '#FBBF24' }} />
            <span>A. IBJA National Benchmark Rates ({selectedCity} Reference)</span>
            <span style={{ fontSize: '10px', fontWeight: '800', padding: '2px 8px', borderRadius: '999px', background: 'rgba(245, 158, 11, 0.16)', color: '#FBBF24', border: '1px solid rgba(245, 158, 11, 0.35)' }}>
              AM / PM BENCHMARK (NOT CONTINUOUS SPOT)
            </span>
            <span style={statusBadgeStyle(isIbjaStale ? 'pending' : 'success')}>
              {isIbjaStale ? 'STALE' : 'FRESH'}
            </span>
          </div>
          <span style={{ fontSize: '11.5px', color: '#94A3B8' }}>
            Source: {marketData?.sourceName || 'IBJA'} (<code>api.dharun.dev/v1/bullion</code>)
          </span>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '14px', fontSize: '11.5px', color: '#A9BDD7', background: 'rgba(7, 20, 38, 0.65)', border: '1px solid #17385D', borderRadius: '8px', padding: '8px 12px' }}>
          <span>Source Updated: <strong style={{ color: '#00D5FF' }}>{formatDateTime(ibjaMeta?.updatedAt || marketData?.sourceRetrievedAt)}</strong></span>
          <span>Retrieved: <strong style={{ color: '#00E599' }}>{formatDateTime(ibjaMeta?.retrievedAt || marketData?.syncedAt)}</strong></span>
          <span>Next Check: <strong style={{ color: '#FFFFFF' }}>{formatDateTime(ibjaMeta?.nextCheckAt)}</strong></span>
          <span>Status: <strong style={{ color: isIbjaStale ? '#FBBF24' : '#00E599' }}>{isIbjaStale ? 'Stale' : 'Fresh'}</strong></span>
          {ibjaMeta?.cacheMaxAgeSeconds && (
            <span>TTL: <strong style={{ color: '#CBD5E1' }}>{ibjaMeta.cacheMaxAgeSeconds}s</strong></span>
          )}
        </div>

        <div style={{ fontSize: '11.5px', color: '#94A3B8', background: 'rgba(8, 123, 255, 0.08)', border: '1px solid rgba(0, 213, 255, 0.2)', borderRadius: '8px', padding: '8px 12px' }}>
          <strong style={{ color: '#00D5FF' }}>City Rate Notice ({selectedCity}):</strong> City-wise retail jeweller rates are not supplied by the free IBJA feed (<code>api.dharun.dev/v1/bullion</code>). Displaying official IBJA AM/PM National Benchmark Rates without manufactured city premiums.
        </div>

        {benchmarkCards.length === 0 ? (
          <div style={{ ...subCardStyle, textAlign: 'center', padding: '24px', color: '#94A3B8' }}>
            {loadingRate ? 'Fetching IBJA national benchmark rates...' : 'No IBJA benchmark snapshot available yet.'}
          </div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(185px, 1fr))', gap: '12px' }}>
            {benchmarkCards.map((item) => {
              const ch = Number(item.change || 0);
              const chColor = ch >= 0 ? '#00E599' : '#FB7185';
              return (
                <div key={item.key} style={{ ...subCardStyle, borderColor: 'rgba(23, 56, 93, 0.9)' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: '12px', fontWeight: '800', color: item.accent }}>{item.title}</span>
                    <span style={{ fontSize: '10.5px', color: '#94A3B8' }}>per {item.unit}</span>
                  </div>
                  <div style={{ fontSize: '20px', fontWeight: '900', color: '#FFFFFF', marginTop: '6px' }}>{item.price}</div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '6px', fontSize: '12px' }}>
                    <span style={{ color: '#A9BDD7' }}>{item.gram}</span>
                    {item.hasChange && (
                      <span style={{ color: chColor, fontWeight: '700' }}>
                        {ch >= 0 ? '+' : ''}
                        {formatINR(ch, 0)}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* B. International Spot-Based Indicative Rates */}
      <div style={{ ...cardStyle, borderColor: spotData?.connected ? 'rgba(0, 213, 255, 0.32)' : 'rgba(23, 56, 93, 0.85)' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#FFFFFF', fontSize: '15px', fontWeight: '800', flexWrap: 'wrap' }}>
            <Sparkles size={17} style={{ color: '#00D5FF' }} />
            <span>B. International Spot-Based Indicative Rates</span>
            <span style={statusBadgeStyle(spotData?.connected ? (spotData?.stale ? 'pending' : 'success') : 'pending')}>
              {spotData?.connected ? (spotData?.stale ? 'STALE' : 'LIVE SPOT FEED') : 'SPOT UNAVAILABLE'}
            </span>
          </div>
          <span style={{ fontSize: '11.5px', color: '#94A3B8' }}>
            Source: {spotData?.providerName || 'Gold-API Spot (XAU/XAG) + FX USD/INR'}
          </span>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '14px', fontSize: '11.5px', color: '#A9BDD7', background: 'rgba(7, 20, 38, 0.65)', border: '1px solid #17385D', borderRadius: '8px', padding: '8px 12px' }}>
          <span>Spot Updated: <strong style={{ color: '#00D5FF' }}>{formatDateTime(spotData?.updatedAt || spotData?.sourceUpdatedAt)}</strong></span>
          <span>Retrieved: <strong style={{ color: '#00E599' }}>{formatDateTime(spotData?.retrievedAt)}</strong></span>
          <span>Next Check: <strong style={{ color: '#FFFFFF' }}>{formatDateTime(spotData?.nextCheckAt || syncStatus?.spotProvider?.nextCheckAt)}</strong></span>
          <span>Status: <strong style={{ color: spotData?.stale ? '#FBBF24' : '#00E599' }}>{spotData?.stale ? 'Stale' : spotData?.connected ? 'Live Fresh' : 'Offline'}</strong></span>
          {spotData?.cacheMaxAgeSeconds && (
            <span>TTL: <strong style={{ color: '#CBD5E1' }}>{spotData.cacheMaxAgeSeconds}s</strong></span>
          )}
        </div>

        {spotData?.connected && spotCards.length > 0 ? (
          <>
            <div style={{ fontSize: '11.5px', color: '#BAE6FD', background: 'rgba(0, 213, 255, 0.08)', border: '1px solid rgba(0, 213, 255, 0.25)', borderRadius: '8px', padding: '8px 12px', display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
              <span>
                <strong>Raw Live Inputs:</strong> XAU/USD <strong style={{ color: '#FFFFFF' }}>${spotData.rawSpot?.xauUsdPerOz}/oz</strong> • XAG/USD <strong style={{ color: '#FFFFFF' }}>${spotData.rawSpot?.xagUsdPerOz}/oz</strong> • USD/INR <strong style={{ color: '#00E599' }}>₹{spotData.fxRate}</strong> ({spotData.fxProvider})
              </span>
              <span style={{ color: '#94A3B8' }}>Excludes Indian customs duty, MCX basis &amp; 3% GST</span>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(185px, 1fr))', gap: '12px' }}>
              {spotCards.map((item) => {
                const ch = Number(item.change || 0);
                const chColor = ch >= 0 ? '#00E599' : '#FB7185';
                return (
                  <div key={item.key} style={{ ...subCardStyle, borderColor: 'rgba(0, 213, 255, 0.28)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <span style={{ fontSize: '12px', fontWeight: '800', color: item.accent }}>{item.title}</span>
                      <span style={{ fontSize: '10.5px', color: '#94A3B8' }}>per {item.unit}</span>
                    </div>
                    <div style={{ fontSize: '20px', fontWeight: '900', color: '#FFFFFF', marginTop: '6px' }}>{item.price}</div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '6px', fontSize: '12px' }}>
                      <span style={{ color: '#A9BDD7' }}>{item.gram}</span>
                      {ch !== 0 && (
                        <span style={{ color: chColor, fontWeight: '700' }}>
                          {ch >= 0 ? '+' : ''}
                          {formatINR(ch, 0)}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </>
        ) : (
          <div style={{ ...subCardStyle, fontSize: '12.5px', color: '#94A3B8', padding: '14px' }}>
            {spotData?.error
              ? `Live international spot provider unavailable (${spotData.error}). Displaying verified IBJA National Benchmark Rates above without synthetic spot prices.`
              : 'Live international spot provider is not active yet. Verified IBJA National Benchmark Rates are shown above.'}
          </div>
        )}
      </div>

      {isStale && (
        <div style={{ background: 'rgba(245, 158, 11, 0.1)', border: '1px solid rgba(245, 158, 11, 0.35)', borderRadius: '12px', padding: '11px 14px', fontSize: '12.5px', color: '#FDE68A' }}>
          <strong>Stale Rate Indicator:</strong> {marketData?.apiError || syncStatus?.lastError || 'Displaying previously synced MySQL rates while awaiting next live refresh.'}
        </div>
      )}

      {errorBox && (
        <div style={errorBannerStyle}>
          <AlertCircle size={18} style={{ color: '#FF4D4D', flexShrink: 0, marginTop: '2px' }} />
          <div>
            <div style={{ fontWeight: '800', color: '#FFFFFF' }}>{errorBox.message}</div>
          </div>
        </div>
      )}

      {successBox && (
        <div style={successBannerStyle}>
          <CheckCircle2 size={20} style={{ color: '#00E599', flexShrink: 0 }} />
          <div style={{ fontWeight: '700', color: '#FFFFFF' }}>{successBox}</div>
        </div>
      )}

      {/* Honest Simulation Disclaimer Banner */}
      <div style={{ background: 'rgba(0, 213, 255, 0.08)', border: '1px solid rgba(0, 213, 255, 0.28)', borderRadius: '12px', padding: '11px 14px', fontSize: '12.5px', color: '#BAE6FD', lineHeight: 1.45 }}>
        <strong style={{ color: '#00D5FF' }}>Demo Simulation Mode (Architecture Ready for Custody Partner):</strong> Live market benchmark prices above are real IBJA rates from <code>api.dharun.dev/v1/bullion</code>. Buy &amp; Sell quotes are <strong>indicative</strong> (not guaranteed executable prices). Orders run in simulation only — <strong>no wallet balance is debited and no real gold custody/holdings are created</strong>.
      </div>

      {/* KYC & Account Profile Activation */}
      {!dgAccount?.customer_id ? (
        <form onSubmit={handleRegister} style={cardStyle}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#FFFFFF', fontSize: '15px', fontWeight: '800' }}>
              <ShieldCheck size={17} style={{ color: '#FBBF24' }} />
              <span>Activate Digital Gold Account (One-Time KYC)</span>
            </div>
            <span style={statusBadgeStyle(centralKycStatus === 'verified' ? 'success' : 'pending')}>
              Central KYC: {centralKycStatus.toUpperCase()}
            </span>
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
            {registering ? 'Saving...' : 'Create Digital Gold Account'}
          </button>
        </form>
      ) : (
        <div style={{ ...cardStyle, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: '14px' }}>
          <div style={subCardStyle}>
            <div style={labelStyle}>Gold Profile ID</div>
            <div style={{ fontFamily: 'monospace', fontWeight: '800', color: '#FFFFFF' }}>{dgAccount.customer_id}</div>
          </div>
          <div style={subCardStyle}>
            <div style={labelStyle}>KYC Verification Status</div>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '4px' }}>
              <span style={statusBadgeStyle(kycStatusLabel === 'verified' ? 'success' : 'pending')}>
                {kycStatusLabel.toUpperCase()}
              </span>
              {kycStatusLabel !== 'verified' && (
                <button
                  type="button"
                  onClick={() => navigate('/app/kyc')}
                  style={{ background: 'transparent', border: 'none', color: '#00D5FF', fontSize: '11.5px', fontWeight: '700', cursor: 'pointer', textDecoration: 'underline', padding: 0 }}
                >
                  Verify KYC →
                </button>
              )}
            </div>
          </div>
          <div style={subCardStyle}>
            <div style={labelStyle}>Custodial Gold Balance</div>
            <div style={{ fontSize: '16px', fontWeight: '900', color: '#FBBF24' }}>0.0000 g (Simulation Only)</div>
          </div>
          <div style={subCardStyle}>
            <div style={labelStyle}>Payout Bank Preference</div>
            <div style={{ fontFamily: 'monospace', fontWeight: '700', color: '#00E599', fontSize: '12.5px' }}>
              {dgAccount.bank_id
                ? `${dgAccount.bank_name ? `${dgAccount.bank_name} • ` : ''}${dgAccount.bank_account_masked} (${dgAccount.bank_ifsc})`
                : 'Not Linked'}
            </div>
          </div>
        </div>
      )}

      {/* Indicative Quote Buy & Sell Simulation + Bank Preference Grid */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(360px, 1fr))', gap: '20px', alignItems: 'stretch' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '18px', height: '100%' }}>
          <form onSubmit={handleBuyGold} style={{ ...cardStyle, flex: 1, justifyContent: 'space-between' }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#FFFFFF', fontSize: '15px', fontWeight: '800' }}>
                <TrendingUp size={17} style={{ color: '#FBBF24' }} />
                <span>Indicative 24K Gold Buy (Demo Simulation)</span>
              </div>
              <span style={statusBadgeStyle('pending')}>DEMO</span>
            </div>

            {/* Strictly Select Quote Source (Never mix IBJA & Spot) */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
              <span style={{ fontSize: '11px', color: '#A9BDD7', fontWeight: '700' }}>Rate Source:</span>
              <button
                type="button"
                onClick={() => handleSwitchRateSource('ibja')}
                style={{
                  padding: '4px 10px',
                  borderRadius: '6px',
                  fontSize: '11px',
                  fontWeight: '700',
                  cursor: 'pointer',
                  border: selectedRateSource === 'ibja' ? '1px solid #FBBF24' : '1px solid #17385D',
                  background: selectedRateSource === 'ibja' ? 'rgba(245, 158, 11, 0.18)' : 'rgba(7, 20, 38, 0.7)',
                  color: selectedRateSource === 'ibja' ? '#FBBF24' : '#94A3B8'
                }}
              >
                IBJA Benchmark
              </button>
              <button
                type="button"
                disabled={!spotData?.connected}
                onClick={() => handleSwitchRateSource('spot')}
                style={{
                  padding: '4px 10px',
                  borderRadius: '6px',
                  fontSize: '11px',
                  fontWeight: '700',
                  cursor: spotData?.connected ? 'pointer' : 'not-allowed',
                  opacity: spotData?.connected ? 1 : 0.5,
                  border: selectedRateSource === 'spot' ? '1px solid #00D5FF' : '1px solid #17385D',
                  background: selectedRateSource === 'spot' ? 'rgba(0, 213, 255, 0.18)' : 'rgba(7, 20, 38, 0.7)',
                  color: selectedRateSource === 'spot' ? '#00D5FF' : '#94A3B8'
                }}
              >
                International Spot {spotData?.connected ? '' : '(Offline)'}
              </button>
            </div>

            <div style={{ fontSize: '11.5px', color: '#94A3B8' }}>
              {selectedRateSource === 'spot' ? 'International Spot 24K' : '24K IBJA Benchmark'}:{' '}
              <strong style={{ color: '#FFFFFF' }}>{formatINR(activeBenchmarkPerGram)}/g</strong> + {activeSpreadBuy}% spread ={' '}
              <strong style={{ color: '#FBBF24' }}>{formatINR(activeBuyPerGram)}/g</strong> (excl. {activeTaxPct}% GST)
            </div>

            <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
              <input type="number" min={10} value={buyAmount} onChange={(e) => setBuyAmount(e.target.value)} placeholder="Amount in ₹" style={{ ...inputStyle, flex: '1 1 160px', fontWeight: '800' }} required />
              <button type="button" onClick={handleCalculateBuy} style={{ ...secondaryBtnStyle(false), height: '42px', color: '#FBBF24' }}>
                <Calculator size={14} /> Quote Breakdown
              </button>
            </div>

            {buyCalc?.rates && (
              <div style={{ background: 'rgba(245, 158, 11, 0.1)', border: '1px solid rgba(245, 158, 11, 0.35)', borderRadius: '10px', padding: '12px', fontSize: '12.5px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}><span style={{ color: '#A9BDD7' }}>Selected Source:</span><strong style={{ color: selectedRateSource === 'spot' ? '#00D5FF' : '#FBBF24' }}>{selectedRateSource === 'spot' ? 'International Spot' : 'IBJA Benchmark'}</strong></div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}><span style={{ color: '#A9BDD7' }}>Base 24K Rate:</span><strong style={{ color: '#FFFFFF' }}>{formatINR(buyCalc.benchmarkPerGram)}/g</strong></div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}><span style={{ color: '#A9BDD7' }}>Indicative Buy Rate (+{buyCalc.spreadPct}%):</span><strong style={{ color: '#FFFFFF' }}>{formatINR(buyCalc.indicativeRatePerGram)}/g</strong></div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}><span style={{ color: '#A9BDD7' }}>Gold Value (excl. GST):</span><strong style={{ color: '#FFFFFF' }}>{formatINR(buyCalc.rates.net_payment)}</strong></div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}><span style={{ color: '#A9BDD7' }}>GST ({buyCalc.gstPct ?? 3}%):</span><strong style={{ color: '#FFFFFF' }}>{formatINR(buyCalc.rates.total_gst)}</strong></div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}><span style={{ color: '#A9BDD7' }}>Simulated Indicative Grams:</span><strong style={{ color: '#FBBF24' }}>{buyCalc.rates.final_weight_gram} g</strong></div>
              </div>
            )}

            <div>
              <label style={labelStyle}>Wallet MPIN (Verification Only — ₹0 Debited)</label>
              <input type="password" maxLength={6} value={buyMpin} onChange={(e) => setBuyMpin(e.target.value.replace(/\D/g, ''))} placeholder="4-6 digit MPIN" style={inputStyle} required />
            </div>

            <button type="submit" disabled={buying || !dgAccount?.customer_id} style={{ ...primaryBtnStyle(buying || !dgAccount?.customer_id), background: 'linear-gradient(135deg, #F59E0B, #EAB308)', color: '#050D1B' }}>
              {buying ? 'Simulating Order...' : `Simulate ${formatINR(buyAmount)} Gold Quote (Demo)`}
            </button>
          </form>

          <form onSubmit={handleSellGold} style={cardStyle}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={{ color: '#FFFFFF', fontSize: '15px', fontWeight: '800' }}>Indicative 24K Gold Sell (Demo Simulation)</div>
              <span style={statusBadgeStyle('pending')}>DEMO</span>
            </div>
            <div style={{ fontSize: '11.5px', color: '#94A3B8' }}>
              {selectedRateSource === 'spot' ? 'Spot' : 'IBJA'} Indicative Sell Quote (-{activeSpreadSell}% spread):{' '}
              <strong style={{ color: '#00E599' }}>{formatINR(activeSellPerGram)}/g</strong>
              {sellQuantity > 0 && activeSellPerGram ? ` • Est. Value: ${formatINR(Number(sellQuantity) * Number(activeSellPerGram))}` : ''}
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: '10px' }}>
              <input type="number" step="0.0001" min="0.0001" value={sellQuantity} onChange={(e) => setSellQuantity(e.target.value)} placeholder="Grams (e.g. 0.5000)" style={{ ...inputStyle, fontFamily: 'monospace' }} required />
              <input type="password" maxLength={6} value={sellMpin} onChange={(e) => setSellMpin(e.target.value.replace(/\D/g, ''))} placeholder="Wallet MPIN" style={inputStyle} required />
            </div>
            <button type="submit" disabled={selling || !dgAccount?.customer_id} style={emeraldBtnStyle(selling || !dgAccount?.customer_id)}>
              {selling ? 'Recording Simulation...' : 'Simulate Gold Sell Quote (Demo)'}
            </button>
          </form>
        </div>

        <form onSubmit={handleAddBank} style={{ ...cardStyle, height: '100%', justifyContent: 'space-between' }} noValidate>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#FFFFFF', fontSize: '14.5px', fontWeight: '800', minWidth: 0 }}>
              <Landmark size={17} style={{ color: '#00D5FF', flexShrink: 0 }} />
              <span>Save Bank Preference</span>
            </div>
            <button
              type="button"
              onClick={() => navigate('/app/bank-accounts')}
              style={{ background: 'transparent', border: 'none', color: '#00D5FF', fontSize: '11.5px', fontWeight: '700', cursor: 'pointer', textDecoration: 'underline', padding: 0, whiteSpace: 'nowrap', flexShrink: 0 }}
            >
              Manage Linked Banks →
            </button>
          </div>

          {/* Linked Bank Accounts Dropdown Selector (Full width so bank name & IFSC never clip) */}
          {linkedBankAccounts.length > 0 ? (() => {
            const selectedLinked = linkedBankAccounts.find((b) => b.id === selectedLinkedBankId) || null;
            return (
              <div className="bank-link-field" ref={linkedDropdownRef} style={{ marginBottom: '2px' }}>
                <div className="bank-link-label">
                  <span>Linked Bank Accounts ({linkedBankAccounts.length})</span>
                  <span style={{ fontSize: '11px', color: '#00D5FF' }}>
                    Select from dropdown
                  </span>
                </div>

                <div style={{ position: 'relative', width: '100%' }}>
                  <button
                    type="button"
                    onClick={() => setIsLinkedDropdownOpen((o) => !o)}
                    className={`bank-link-input ${selectedLinked ? 'valid' : ''}`}
                    style={{
                      width: '100%',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: '8px',
                      cursor: 'pointer',
                      textAlign: 'left',
                      paddingRight: '10px'
                    }}
                  >
                    <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: '12.5px', color: selectedLinked ? '#FFFFFF' : '#8BA2C1' }}>
                      {selectedLinked
                        ? `${selectedLinked.bankName} • ${selectedLinked.maskedAccountNumber || `••••${selectedLinked.accountLast4 || ''}`} (${selectedLinked.ifscCode})${selectedLinked.isPrimary ? ' • Primary' : ''}`
                        : `Select a linked bank account (${linkedBankAccounts.length})...`}
                    </span>
                    <ChevronDown
                      size={15}
                      style={{
                        color: '#8BA2C1',
                        flexShrink: 0,
                        transform: isLinkedDropdownOpen ? 'rotate(180deg)' : 'none',
                        transition: 'transform 0.15s ease'
                      }}
                    />
                  </button>

                  {isLinkedDropdownOpen && (
                    <div className="bank-dropdown-menu" style={{ maxHeight: '220px' }}>
                      <div className="bank-dropdown-header govt">
                        <span>Your Linked Bank Accounts ({linkedBankAccounts.length})</span>
                      </div>
                      {linkedBankAccounts.map((acc) => {
                        const isSelected = selectedLinkedBankId === acc.id;
                        return (
                          <div
                            key={acc.id}
                            onMouseDown={() => {
                              setSelectedLinkedBankId(acc.id);
                              setIsLinkedDropdownOpen(false);
                            }}
                            className={`bank-suggestion-item ${isSelected ? 'active' : ''}`}
                            style={{
                              padding: '9px 12px',
                              background: isSelected ? 'rgba(0, 168, 255, 0.15)' : 'transparent',
                              cursor: 'pointer',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: '8px',
                              borderBottom: '1px solid rgba(23, 56, 93, 0.45)'
                            }}
                          >
                            <div style={{ minWidth: 0 }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                                <span style={{ fontSize: '12.5px', fontWeight: isSelected ? '700' : '600', color: isSelected ? '#00A8FF' : '#FFFFFF' }}>
                                  {acc.bankName}
                                </span>
                                {acc.isPrimary && (
                                  <span style={{ fontSize: '10px', fontWeight: '700', color: '#00E599', background: 'rgba(0, 229, 153, 0.12)', border: '1px solid rgba(0, 229, 153, 0.3)', borderRadius: '4px', padding: '1px 5px' }}>
                                    PRIMARY
                                  </span>
                                )}
                              </div>
                              <div style={{ fontSize: '11px', color: '#94A3B8', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', marginTop: '2px' }}>
                                {acc.maskedAccountNumber || `••••••••${acc.accountLast4 || 'XXXX'}`} • {acc.ifscCode}
                              </div>
                            </div>
                            {isSelected && <Check size={14} style={{ color: '#00A8FF', flexShrink: 0 }} />}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', marginTop: '8px', flexWrap: 'wrap' }}>
                  <button
                    type="button"
                    onClick={handleSaveSelectedLinkedBank}
                    disabled={linkingBank || !selectedLinkedBankId || !dgAccount?.customer_id}
                    style={{ ...emeraldBtnStyle(linkingBank || !selectedLinkedBankId || !dgAccount?.customer_id), width: 'auto', whiteSpace: 'nowrap', height: '36px', padding: '0 16px', fontSize: '12.5px' }}
                  >
                    {linkingBank ? 'Saving...' : 'Use Selected Bank Account'}
                  </button>
                  {selectedLinked && (
                    <span style={{ fontSize: '11px', color: '#94A3B8' }}>
                      Selected: <strong style={{ color: '#00E599' }}>{selectedLinked.ifscCode}</strong>
                    </span>
                  )}
                </div>
              </div>
            );
          })() : (
            <div style={{ fontSize: '11.5px', color: '#94A3B8', background: 'rgba(7, 20, 38, 0.5)', border: '1px dashed #17385D', borderRadius: '8px', padding: '8px 10px' }}>
              No linked bank accounts found yet. Enter details below or link an account in Bank Accounts.
            </div>
          )}

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', margin: '2px 0' }}>
            <div style={{ flex: 1, height: '1px', background: '#17385D' }} />
            <span style={{ fontSize: '11px', color: '#8BA2C1', fontWeight: '600', textTransform: 'uppercase', letterSpacing: '0.5px' }}>
              Or Enter Bank Details
            </span>
            <div style={{ flex: 1, height: '1px', background: '#17385D' }} />
          </div>

          {/* 1. BANK NAME (Searchable Autocomplete Dropdown) */}
          <div className="bank-link-field" ref={bankDropdownRef}>
            <div className="bank-link-label">
              <span>Bank Name <span style={{ color: '#EF4444' }}>*</span></span>
              {selectedBank ? (
                <span style={{ fontSize: '11px', color: '#10B981', display: 'flex', alignItems: 'center', gap: '4px', fontWeight: '600' }}>
                  <CheckCircle2 size={12} />
                  {selectedBank.name}
                </span>
              ) : isDgBankNameValid ? (
                <span style={{ fontSize: '11px', color: '#00D5FF', fontWeight: '500' }}>
                  Custom Bank
                </span>
              ) : null}
            </div>

            <div style={{ position: 'relative' }}>
              <input
                type="text"
                className={`bank-link-input ${bankTouched.bankName && bankFieldErrors.bankName ? 'error' : isDgBankNameValid ? 'valid' : ''}`}
                placeholder="Type or select bank (e.g. State Bank of India, HDFC, ICICI)..."
                value={bankForm.bankName}
                onFocus={() => setIsBankDropdownOpen(true)}
                onChange={handleDgBankNameChange}
                onBlur={() => {
                  setBankTouched((p) => ({ ...p, bankName: true }));
                  setTimeout(() => setIsBankDropdownOpen(false), 200);
                }}
                style={{ paddingRight: '36px' }}
                autoComplete="off"
                required
              />
              <div
                onClick={() => setIsBankDropdownOpen((o) => !o)}
                style={{
                  position: 'absolute',
                  right: '10px',
                  top: '50%',
                  transform: 'translateY(-50%)',
                  color: '#8BA2C1',
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  padding: '2px'
                }}
              >
                <ChevronDown size={15} />
              </div>
            </div>

            {isBankDropdownOpen && (
              <div className="bank-dropdown-menu" style={{ maxHeight: '170px' }}>
                {filteredGroupedBanks.government.length > 0 && (
                  <div>
                    <div className="bank-dropdown-header govt">
                      <span>Government Banks</span>
                    </div>
                    {filteredGroupedBanks.government.map((bank) => {
                      const isChosen = selectedBank?.id === bank.id;
                      return (
                        <div
                          key={bank.id}
                          onMouseDown={() => handleDgSelectBank(bank)}
                          className={`bank-suggestion-item ${isChosen ? 'active' : ''}`}
                          style={{
                            padding: '8px 12px',
                            background: isChosen ? 'rgba(0, 168, 255, 0.15)' : 'transparent',
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between'
                          }}
                        >
                          <span style={{ fontSize: '12.5px', fontWeight: isChosen ? '600' : '500', color: isChosen ? '#00A8FF' : '#FFFFFF' }}>
                            {bank.name}
                          </span>
                          {isChosen && <Check size={13} style={{ color: '#00A8FF' }} />}
                        </div>
                      );
                    })}
                  </div>
                )}

                {filteredGroupedBanks.private.length > 0 && (
                  <div>
                    <div className="bank-dropdown-header private" style={{ borderTop: filteredGroupedBanks.government.length > 0 ? '1px solid #162438' : 'none' }}>
                      <span>Private Banks</span>
                    </div>
                    {filteredGroupedBanks.private.map((bank) => {
                      const isChosen = selectedBank?.id === bank.id;
                      return (
                        <div
                          key={bank.id}
                          onMouseDown={() => handleDgSelectBank(bank)}
                          className={`bank-suggestion-item ${isChosen ? 'active' : ''}`}
                          style={{
                            padding: '8px 12px',
                            background: isChosen ? 'rgba(0, 168, 255, 0.15)' : 'transparent',
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between'
                          }}
                        >
                          <span style={{ fontSize: '12.5px', fontWeight: isChosen ? '600' : '500', color: isChosen ? '#00A8FF' : '#FFFFFF' }}>
                            {bank.name}
                          </span>
                          {isChosen && <Check size={13} style={{ color: '#00A8FF' }} />}
                        </div>
                      );
                    })}
                  </div>
                )}

                {filteredGroupedBanks.government.length === 0 && filteredGroupedBanks.private.length === 0 && (
                  <div style={{ padding: '12px', textAlign: 'center', color: '#A9BDD7', fontSize: '11.5px' }}>
                    No supported bank found matching &quot;{bankForm.bankName}&quot;. You can continue with &quot;{bankForm.bankName}&quot; as custom bank.
                  </div>
                )}
              </div>
            )}

            {bankTouched.bankName && bankFieldErrors.bankName && (
              <div className="field-status-msg error" style={{ marginTop: '3px' }}>
                <AlertCircle size={13} />
                <span>{bankFieldErrors.bankName}</span>
              </div>
            )}
          </div>

          <div className="bank-link-row-2">
            <div>
              <div className="bank-link-label">
                <span>Account Number <span style={{ color: '#EF4444' }}>*</span></span>
                {isDgAccountValid && (
                  <span style={{ fontSize: '11px', color: '#10B981', display: 'flex', alignItems: 'center', gap: '3px', fontWeight: '600' }}>
                    <CheckCircle2 size={11} /> {bankForm.bankAccount.length}d
                  </span>
                )}
              </div>
              <input
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                className={`bank-link-input ${bankTouched.account && bankFieldErrors.account ? 'error' : isDgAccountValid ? 'valid' : ''}`}
                placeholder={selectedBank ? `Account number (${selectedBank.accountLength.min}-${selectedBank.accountLength.max} digits)` : 'Account number'}
                value={bankForm.bankAccount}
                onChange={handleDgAccountChange}
                onBlur={() => setBankTouched((p) => ({ ...p, account: true }))}
                maxLength={selectedBank?.accountLength?.max || 18}
                style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', letterSpacing: '0.5px' }}
                required
              />
              {bankTouched.account && bankFieldErrors.account && (
                <div className="field-status-msg error" style={{ marginTop: '3px' }}>
                  <AlertCircle size={13} />
                  <span>{bankFieldErrors.account}</span>
                </div>
              )}
            </div>

            <div>
              <div className="bank-link-label">
                <span>Confirm Account <span style={{ color: '#EF4444' }}>*</span></span>
                {isDgConfirmValid && (
                  <span style={{ fontSize: '11px', color: '#10B981', display: 'flex', alignItems: 'center', gap: '3px', fontWeight: '600' }}>
                    <CheckCircle2 size={11} /> Match
                  </span>
                )}
              </div>
              <input
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                className={`bank-link-input ${bankTouched.confirm && bankFieldErrors.confirm ? 'error' : isDgConfirmValid ? 'valid' : ''}`}
                placeholder="Re-enter account number"
                value={bankForm.confirmBankAccount}
                onChange={handleDgConfirmChange}
                onBlur={() => setBankTouched((p) => ({ ...p, confirm: true }))}
                maxLength={selectedBank?.accountLength?.max || 18}
                style={{ fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', letterSpacing: '0.5px' }}
                required
              />
              {bankTouched.confirm && bankFieldErrors.confirm && (
                <div className="field-status-msg error" style={{ marginTop: '3px' }}>
                  <AlertCircle size={13} />
                  <span>{bankFieldErrors.confirm}</span>
                </div>
              )}
            </div>
          </div>

          <div className="bank-link-field">
            <div className="bank-link-label">
              <span>IFSC Code <span style={{ color: '#EF4444' }}>*</span></span>
              <span style={{ fontSize: '11px', color: selectedBank ? '#00D5FF' : '#8BA2C1', fontWeight: selectedBank ? '600' : '500' }}>
                {selectedBank ? `${selectedBank.shortName} (${selectedBank.ifscPrefix}0)` : 'Format: [Bank: 4 letters] [0] [Branch: 6 chars]'}
              </span>
            </div>

            <div className={`bank-link-ifsc-wrap ${bankTouched.ifsc && bankFieldErrors.ifsc ? 'error' : isDgIfscValid ? 'valid' : ''}`}>
              {selectedBank ? (
                <div className="bank-link-ifsc-prefix-box" title={`Auto-configured IFSC prefix for ${selectedBank.name}`}>
                  <span>{selectedBank.ifscPrefix}</span>
                </div>
              ) : (
                <input
                  type="text"
                  className="bank-link-ifsc-custom-code-input"
                  placeholder="BANK"
                  value={ifscBankPrefix}
                  onChange={handleDgIfscPrefixChange}
                  onPaste={handleDgIfscPaste}
                  onBlur={() => setBankTouched((p) => ({ ...p, ifsc: true }))}
                  maxLength={4}
                  title="4-letter bank code"
                  required
                />
              )}
              <div className="bank-link-ifsc-zero-box" title="5th character of Indian IFSC is always 0">
                0
              </div>
              <input
                type="text"
                className="bank-link-ifsc-branch-input"
                placeholder="BRANCH CODE (6 CHARS, E.G. 123456)"
                value={ifscBranchSuffix}
                onChange={handleDgIfscBranchChange}
                onPaste={handleDgIfscPaste}
                onBlur={() => setBankTouched((p) => ({ ...p, ifsc: true }))}
                maxLength={6}
                title="6 branch characters"
                required
              />
            </div>

            {bankTouched.ifsc && bankFieldErrors.ifsc && (
              <div className="field-status-msg error" style={{ marginTop: '3px' }}>
                <AlertCircle size={13} />
                <span>{bankFieldErrors.ifsc}</span>
              </div>
            )}

            {isDgIfscValid && (
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', background: 'rgba(16, 185, 129, 0.08)', border: '1px solid rgba(16, 185, 129, 0.25)', borderRadius: '6px', padding: '4px 8px', marginTop: '4px' }}>
                <CheckCircle2 size={13} style={{ color: '#10B981', flexShrink: 0 }} />
                <span style={{ fontSize: '11px', color: '#86efac', lineHeight: 1.3 }}>
                  Complete IFSC: <strong style={{ letterSpacing: '0.5px' }}>{fullBankIfsc}</strong>
                  {branchStatus.message ? ` • ${branchStatus.message}` : ''}
                </span>
              </div>
            )}
          </div>

          <button type="submit" disabled={linkingBank || !dgAccount?.customer_id} style={{ ...primaryBtnStyle(linkingBank || !dgAccount?.customer_id), width: 'auto', alignSelf: 'flex-start', padding: '0 20px' }}>
            {linkingBank ? 'Saving...' : 'Save Bank Preference'}
          </button>
        </form>
      </div>

      {/* Latest Market Updates Section (NDTV Profit inspired external attribution) */}
      <div style={cardStyle}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#FFFFFF', fontSize: '15px', fontWeight: '800' }}>
            <Newspaper size={17} style={{ color: '#00D5FF' }} />
            <span>Latest Gold &amp; Silver Market Updates</span>
          </div>
          <a
            href={marketData?.ndtvReferenceUrl || NDTV_ARTICLE_URL}
            target="_blank"
            rel="noopener noreferrer"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              padding: '6px 12px',
              borderRadius: '8px',
              background: 'rgba(8, 123, 255, 0.16)',
              border: '1px solid rgba(0, 213, 255, 0.35)',
              color: '#00D5FF',
              fontSize: '12px',
              fontWeight: '700',
              textDecoration: 'none'
            }}
          >
            <span>Read Full Update (NDTV Profit)</span>
            <ExternalLink size={13} />
          </a>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '12px' }}>
          <div style={subCardStyle}>
            <div style={{ fontSize: '11px', color: '#FBBF24', fontWeight: '800', textTransform: 'uppercase' }}>
              IBJA Session Movement ({marketData?.rateDate || 'Latest'})
            </div>
            <div style={{ fontSize: '13.5px', color: '#FFFFFF', fontWeight: '700', marginTop: '6px' }}>
              24K Gold at {b.gold24k ? formatINR(b.gold24k.pricePerUnit, 0) : '—'} / 10g ({Number(b.gold24k?.change || 0) >= 0 ? '+' : ''}{formatINR(b.gold24k?.change || 0, 0)} vs {b.gold24k?.previousDate || 'prev'})
            </div>
            <div style={{ fontSize: '12.5px', color: '#A9BDD7', marginTop: '4px' }}>
              Silver 999 at {b.silver999 ? formatINR(b.silver999.pricePerUnit, 0) : '—'} / kg ({Number(b.silver999?.change || 0) >= 0 ? '+' : ''}{formatINR(b.silver999?.change || 0, 0)})
            </div>
          </div>

          <div style={subCardStyle}>
            <div style={{ fontSize: '11px', color: '#00D5FF', fontWeight: '800', textTransform: 'uppercase' }}>
              Source Attribution &amp; Timestamp
            </div>
            <div style={{ fontSize: '12.5px', color: '#E2E8F0', marginTop: '6px', lineHeight: 1.45 }}>
              {marketData?.attribution || 'Rates published by India Bullion and Jewellers Association (ibjarates.com) via api.dharun.dev/v1/bullion, before 3% GST and making charges.'}
            </div>
            <div style={{ fontSize: '11px', color: '#94A3B8', marginTop: '6px' }}>
              Retrieved: {formatDateTime(marketData?.sourceRetrievedAt)}
            </div>
          </div>
        </div>
      </div>

      {/* Stored MySQL Market Rate History */}
      <div style={cardStyle}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#FFFFFF', fontSize: '15px', fontWeight: '800' }}>
            <History size={17} style={{ color: '#00D5FF' }} />
            <span>Synced Bullion Rate History (MySQL)</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={() => setHistoryViewTab('ibja')}
              style={{
                padding: '5px 11px',
                borderRadius: '7px',
                fontSize: '11.5px',
                fontWeight: '700',
                cursor: 'pointer',
                border: historyViewTab === 'ibja' ? '1px solid #00A8FF' : '1px solid #17385D',
                background: historyViewTab === 'ibja' ? 'rgba(0, 168, 255, 0.18)' : 'rgba(7, 20, 38, 0.7)',
                color: historyViewTab === 'ibja' ? '#00D5FF' : '#94A3B8'
              }}
            >
              IBJA Session Snapshots ({marketHistory.length})
            </button>
            <button
              type="button"
              onClick={() => setHistoryViewTab('metal_log')}
              style={{
                padding: '5px 11px',
                borderRadius: '7px',
                fontSize: '11.5px',
                fontWeight: '700',
                cursor: 'pointer',
                border: historyViewTab === 'metal_log' ? '1px solid #00A8FF' : '1px solid #17385D',
                background: historyViewTab === 'metal_log' ? 'rgba(0, 168, 255, 0.18)' : 'rgba(7, 20, 38, 0.7)',
                color: historyViewTab === 'metal_log' ? '#00D5FF' : '#94A3B8'
              }}
            >
              Per-Metal Change Log ({metalHistory.length})
            </button>
          </div>
        </div>

        {historyViewTab === 'ibja' ? (
          marketHistory.length === 0 ? (
            <div style={{ ...subCardStyle, textAlign: 'center', color: '#6B87A8', fontSize: '13px', padding: '18px' }}>
              No synced market history records yet.
            </div>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '12.5px' }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid #17385D', color: '#94A3B8', textTransform: 'uppercase', fontSize: '11px' }}>
                    <th style={{ padding: '8px 10px' }}>Date / Session</th>
                    <th style={{ padding: '8px 10px' }}>24K (10g)</th>
                    <th style={{ padding: '8px 10px' }}>22K (10g)</th>
                    <th style={{ padding: '8px 10px' }}>18K (10g)</th>
                    <th style={{ padding: '8px 10px' }}>Silver 999 (1kg)</th>
                    <th style={{ padding: '8px 10px' }}>Source Published</th>
                    <th style={{ padding: '8px 10px' }}>Synced At</th>
                  </tr>
                </thead>
                <tbody>
                  {marketHistory.map((h) => (
                    <tr key={h.id} style={{ borderBottom: '1px solid rgba(23, 56, 93, 0.45)' }}>
                      <td style={{ padding: '8px 10px', color: '#FFFFFF', fontWeight: '700' }}>
                        {h.rateDate} ({h.sessionName})
                      </td>
                      <td style={{ padding: '8px 10px', color: '#FBBF24', fontWeight: '700' }}>{formatINR(h.gold24k10g, 0)}</td>
                      <td style={{ padding: '8px 10px', color: '#E2E8F0' }}>{formatINR(h.gold22k10g, 0)}</td>
                      <td style={{ padding: '8px 10px', color: '#38BDF8' }}>{formatINR(h.gold18k10g, 0)}</td>
                      <td style={{ padding: '8px 10px', color: '#CBD5E1' }}>{formatINR(h.silver9991kg, 0)}</td>
                      <td style={{ padding: '8px 10px', color: '#00D5FF', whiteSpace: 'nowrap' }}>{formatDateTime(h.sourceRetrievedAt)}</td>
                      <td style={{ padding: '8px 10px', color: '#94A3B8', whiteSpace: 'nowrap' }}>{formatDateTime(h.syncedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        ) : metalHistory.length === 0 ? (
          <div style={{ ...subCardStyle, textAlign: 'center', color: '#6B87A8', fontSize: '13px', padding: '18px' }}>
            No per-metal price change snapshots recorded yet.
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '12px' }}>
              <thead>
                <tr style={{ borderBottom: '1px solid #17385D', color: '#94A3B8', textTransform: 'uppercase', fontSize: '11px' }}>
                  <th style={{ padding: '8px 10px' }}>Feed Type</th>
                  <th style={{ padding: '8px 10px' }}>Metal &amp; Purity</th>
                  <th style={{ padding: '8px 10px' }}>Price / Unit</th>
                  <th style={{ padding: '8px 10px' }}>Change</th>
                  <th style={{ padding: '8px 10px' }}>Session</th>
                  <th style={{ padding: '8px 10px' }}>Source Published</th>
                  <th style={{ padding: '8px 10px' }}>Synced At</th>
                </tr>
              </thead>
              <tbody>
                {metalHistory.map((m) => (
                  <tr key={m.id} style={{ borderBottom: '1px solid rgba(23, 56, 93, 0.45)' }}>
                    <td style={{ padding: '7px 10px' }}>
                      <span style={statusBadgeStyle(m.rateType === 'live_spot_indicative' ? 'success' : 'pending')}>
                        {m.rateType === 'live_spot_indicative' ? 'LIVE SPOT' : 'IBJA BENCHMARK'}
                      </span>
                    </td>
                    <td style={{ padding: '7px 10px', color: '#FFFFFF', fontWeight: '700' }}>
                      {String(m.metal || '').toUpperCase()} {m.karat ? `${m.karat} (${m.purity})` : m.purity}
                    </td>
                    <td style={{ padding: '7px 10px', color: '#FBBF24', fontWeight: '700' }}>
                      {formatINR(m.pricePerUnit, 0)} <span style={{ color: '#94A3B8', fontWeight: '400' }}>/ {m.unit}</span>
                    </td>
                    <td style={{ padding: '7px 10px', color: Number(m.priceChange) >= 0 ? '#00E599' : '#FB7185', fontWeight: '700' }}>
                      {Number(m.priceChange) >= 0 ? '+' : ''}
                      {formatINR(m.priceChange, 0)}
                    </td>
                    <td style={{ padding: '7px 10px', color: '#E2E8F0' }}>{m.rateDate} ({m.marketSession})</td>
                    <td style={{ padding: '7px 10px', color: '#00D5FF', whiteSpace: 'nowrap' }}>{formatDateTime(m.sourcePublishedAt)}</td>
                    <td style={{ padding: '7px 10px', color: '#94A3B8', whiteSpace: 'nowrap' }}>{formatDateTime(m.syncedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Simulation Activity Log */}
      <div style={cardStyle}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#FFFFFF', fontSize: '15px', fontWeight: '800' }}>
            <History size={17} style={{ color: '#FBBF24' }} />
            <span>Simulated Quote Activity (Demo Only)</span>
          </div>
          <button type="button" onClick={loadAccountData} style={secondaryBtnStyle(false)}>
            <RefreshCw size={13} /> Refresh
          </button>
        </div>
        {orders.length === 0 ? (
          <div style={{ ...subCardStyle, textAlign: 'center', color: '#6B87A8', fontSize: '13px', padding: '24px' }}>
            No simulated Digital Gold quotes yet.
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
            {orders.map((o) => (
              <div key={o.id} style={{ ...subCardStyle, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                <div style={{ fontSize: '13px' }}>
                  <span style={{ ...statusBadgeStyle('pending'), marginRight: '8px' }}>{o.order_type}</span>
                  <strong style={{ color: '#FFFFFF' }}>{o.quantity_grams || '—'} g</strong>
                  <span style={{ fontFamily: 'monospace', color: '#6B87A8', marginLeft: '10px' }}>Ref: {o.agent_id}</span>
                  {o.rate_per_gram && <span style={{ color: '#A9BDD7', marginLeft: '10px' }}>@ {formatINR(o.rate_per_gram)}/g</span>}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <strong style={{ color: '#FFFFFF' }}>{formatINR(o.amount)}</strong>
                  <span style={statusBadgeStyle(o.status === 'simulated' ? 'pending' : o.status)}>{o.status}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
