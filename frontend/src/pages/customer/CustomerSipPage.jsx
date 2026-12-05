import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  TrendingUp,
  Search,
  ArrowLeft,
  ArrowRight,
  ChevronRight,
  ShieldCheck,
  Sparkles,
  Calendar,
  CheckCircle2,
  X,
  Wallet,
  Building2,
  Pause,
  Play,
  XCircle,
  Filter,
  Info,
  Clock,
  RefreshCw,
  Award,
  Layers,
  CreditCard,
  AlertTriangle,
  Lock,
  UserCheck,
  PieChart
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import api from '../../services/api';
import walletService from '../../services/walletService';
import bankAccountService from '../../services/bankAccountService';
import razorpayService from '../../services/razorpayService';
import openRazorpayCheckout from '../../utils/razorpayCheckout';

const PLAN_TIERS = [
  {
    id: 'Aggressive Growth',
    risk: 'Very High Risk',
    returns: '12% - 20%',
    color: '#00D5FF',
    desc: 'Small & mid-cap equity funds focused on maximum long-term wealth creation.'
  },
  {
    id: 'High Growth',
    risk: 'High Risk',
    returns: '12% - 18%',
    color: '#0099FF',
    desc: 'Diversified growth equity funds balancing high return potential with quality.'
  },
  {
    id: 'Balanced',
    risk: 'Moderately High Risk',
    returns: '10% - 15%',
    color: '#10B981',
    desc: 'Large & flexi-cap funds offering steady compounding with controlled volatility.'
  },
  {
    id: 'Cautious',
    risk: 'Moderate Risk',
    returns: '8% - 12%',
    color: '#F59E0B',
    desc: 'Bluechip & corporate bond mix suited for medium-term financial goals.'
  },
  {
    id: 'Stable',
    risk: 'Low Risk',
    returns: '6% - 9%',
    color: '#38BDF8',
    desc: 'Liquid & ultra-short debt funds with high capital safety and instant liquidity.'
  }
];

const INVESTMENT_IDEAS = [
  { id: 'best', label: 'Best SIP Funds', badge: 'TOP PICKS', icon: '🏆', filter: (f) => Number(f.return_5y) >= 17 },
  { id: 'choti', label: 'Choti SIP @250', badge: '₹250', icon: '🪙', presetAmount: 250, filter: (f) => Number(f.minimum_investment) <= 250 },
  { id: 'high-growth', label: 'High Growth funds', badge: '18%+', icon: '🚀', filter: (f) => f.plan_tier === 'High Growth' || f.plan_tier === 'Aggressive Growth' },
  { id: 'daily', label: 'Daily SIP with ₹10', badge: '₹10', icon: '📅', presetAmount: 10, presetFreq: 'daily', filter: (f) => Number(f.minimum_investment) <= 100 },
  { id: 'lumpsum', label: 'Lumpsum Picks', badge: 'ONE-TIME', icon: '💎', filter: (f) => Number(f.fund_size_cr) >= 20000 },
  { id: 'silver', label: 'Silver funds', badge: 'METAL', icon: '🥈', filter: (f) => f.category === 'Silver' || f.product_name.toLowerCase().includes('silver') },
  { id: 'trending', label: 'Trending themes', badge: 'HOT', icon: '🔥', filter: (f) => f.category === 'Sectoral' },
  { id: 'new', label: 'New fund offering', badge: 'NFO', icon: '✨', filter: (f) => Boolean(f.is_new_fund) }
];

const CATEGORIES = [
  'All',
  'Large Cap',
  'Large & Mid Cap',
  'Mid Cap',
  'Small Cap',
  'Index',
  'Flexi Cap',
  'Value',
  'Tax Saver',
  'Sectoral',
  'Multi Asset',
  'Silver',
  'Debt'
];

function formatCompactINR(num) {
  if (!Number.isFinite(num)) return '₹0';
  if (num >= 10000000) return `₹${(num / 10000000).toFixed(2)} Cr`;
  if (num >= 100000) return `₹${(num / 100000).toFixed(2)} L`;
  if (num >= 1000) return `₹${(num / 1000).toFixed(2)} K`;
  return `₹${Math.round(num).toLocaleString('en-IN')}`;
}

function calcSipFutureValue(monthlyAmount, years, annualRate = 0.12) {
  const P = Number(monthlyAmount) || 0;
  const n = years * 12;
  const r = annualRate / 12;
  if (P <= 0 || n <= 0) return 0;
  return P * ((Math.pow(1 + r, n) - 1) / r) * (1 + r);
}

const ANNUAL_INCOME_SLABS = [
  'Less Than 1 Lakh',
  '1 Lakh - 5 Lakhs',
  '5 Lakhs - 10 Lakhs',
  '10 Lakhs - 15 Lakhs',
  '15 Lakhs - 25 Lakhs',
  '25 Lakhs - 50 Lakhs',
  '50 Lakhs - 1 Crore',
  'More Than 1 Crore'
];

function buildFundDetailsData(fund, allFunds, range = '5Y') {
  const r5 = Number(fund?.return_5y || 15.2);
  const r3 = Number(fund?.return_3y || r5 * 0.92);
  const rLaunch = Number(fund?.return_since_launch || r5 * 0.96);
  const baseAnnual = range === '1Y' ? r3 * 0.88 : range === '3Y' ? r3 : range === 'MAX' ? rLaunch : r5;
  const pointsCount = range === '1Y' ? 12 : range === '3Y' ? 12 : range === 'MAX' ? 14 : 10;
  const yearsSpan = range === '1Y' ? 1 : range === '3Y' ? 3 : range === 'MAX' ? 7 : 5;
  const catRate = Math.max(5.5, baseAnnual * 0.82);

  const series = [];
  for (let i = 0; i < pointsCount; i++) {
    const t = i / (pointsCount - 1);
    const wave = Math.sin(i * 1.45) * 0.032 * (t > 0 ? 1 : 0);
    const fundVal = 100 * Math.pow(1 + baseAnnual / 100, t * yearsSpan) * (1 + wave);
    const catVal = 100 * Math.pow(1 + catRate / 100, t * yearsSpan) * (1 + wave * 0.4);
    series.push({
      label: range === '1Y' ? `M${i + 1}` : `Y${(t * yearsSpan).toFixed(1)}`,
      fund: Number(fundVal.toFixed(1)),
      category: Number(catVal.toFixed(1))
    });
  }

  const cat = String(fund?.category || 'Equity').toLowerCase();
  const isDebt = cat.includes('debt') || cat.includes('liquid');
  const isHybrid = cat.includes('hybrid') || cat.includes('multi');
  const allocation = isDebt
    ? { equity: 0, debt: 91.5, others: 8.5 }
    : isHybrid
      ? { equity: 64.2, debt: 24.8, others: 11.0 }
      : { equity: 94.6, debt: 1.2, others: 4.2 };

  const topHoldings = isDebt
    ? [
        { name: '7.18% GOI Sovereign Bond 2033', sector: 'G-Sec', weight: 18.4 },
        { name: 'HDFC Bank Ltd. NCD', sector: 'AAA PSU/Bank', weight: 9.2 },
        { name: 'NABARD 7.45% Bond', sector: 'PSU Debt', weight: 7.8 },
        { name: 'Reliance Industries CP', sector: 'Corporate Debt', weight: 6.5 },
        { name: 'TREPS / Cash Equivalents', sector: 'Money Market', weight: 8.5 }
      ]
    : [
        { name: 'HDFC Bank Ltd.', sector: 'Financials', weight: 8.4 },
        { name: 'ICICI Bank Ltd.', sector: 'Financials', weight: 7.2 },
        { name: 'Infosys Ltd.', sector: 'Technology', weight: 6.1 },
        { name: 'Larsen & Toubro Ltd.', sector: 'Industrials', weight: 5.3 },
        { name: 'Reliance Industries Ltd.', sector: 'Energy', weight: 4.9 }
      ];

  const sectors = isDebt
    ? [
        { name: 'Sovereign / G-Sec', pct: 44.5 },
        { name: 'AAA Financial PSU', pct: 31.2 },
        { name: 'Corporate Bonds', pct: 15.8 },
        { name: 'TREPS & Cash', pct: 8.5 }
      ]
    : [
        { name: 'Financial Services', pct: 28.4 },
        { name: 'Technology & Digital', pct: 16.2 },
        { name: 'Industrials & Infra', pct: 14.8 },
        { name: 'Healthcare & Pharma', pct: 11.6 },
        { name: 'Consumer & Auto', pct: 15.2 },
        { name: 'Others / Cash', pct: 13.8 }
      ];

  const mcap = isDebt
    ? [
        { name: 'Sovereign / AAA', pct: 86 },
        { name: 'AA+ Rated', pct: 10 },
        { name: 'Cash & Equivalents', pct: 4 }
      ]
    : cat.includes('small')
      ? [
          { name: 'Small Cap', pct: 68 },
          { name: 'Mid Cap', pct: 24 },
          { name: 'Large Cap / Cash', pct: 8 }
        ]
      : cat.includes('mid')
        ? [
            { name: 'Mid Cap', pct: 66 },
            { name: 'Large Cap', pct: 21 },
            { name: 'Small Cap / Cash', pct: 13 }
          ]
        : [
            { name: 'Large Cap', pct: 64 },
            { name: 'Mid Cap', pct: 22 },
            { name: 'Small Cap / Cash', pct: 14 }
          ];

  const peers = (allFunds || [])
    .filter((f) => f.id !== fund?.id && (f.category === fund?.category || f.plan_tier === fund?.plan_tier))
    .slice(0, 3);

  return {
    series,
    baseAnnual,
    catRate,
    allocation,
    topHoldings,
    sectors,
    mcap,
    peers,
    crisp: {
      consistency: r5 >= 16 ? 'Top Quartile (Consistency Score 4.5/5)' : 'Steady Performers (Score 4/5)',
      relativeRisk: isDebt ? 'Lower Volatility vs Peers' : 'Moderate Volatility vs Category',
      style: isDebt ? 'Accrual & High Credit Quality' : 'Growth at Reasonable Price (GARP)'
    }
  };
}

export default function CustomerSipPage() {
  const [searchParams] = useSearchParams();
  const { user } = useAuth();
  // Primary views: 'hub' | 'all-funds' | 'wizard' | 'portfolio' | 'investments'
  const [view, setView] = useState(() => (searchParams.get('start') === '1' ? 'wizard' : 'hub'));

  // Data state
  const [funds, setFunds] = useState([]);
  const [mySips, setMySips] = useState([]);
  const [portfolioData, setPortfolioData] = useState(null);
  const [watchlistIds, setWatchlistIds] = useState([]);
  const [walletBalance, setWalletBalance] = useState(0);
  const [bankAccounts, setBankAccounts] = useState([]);
  const [investmentAccount, setInvestmentAccount] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  // Hub & All-Funds filter state
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [selectedIdea, setSelectedIdea] = useState(null);
  const [sortBy, setSortBy] = useState('returns'); // 'returns' | 'min' | 'size'
  const [fundDetailsModal, setFundDetailsModal] = useState(null);

  // Start SIP Wizard state (persisted across refresh via sessionStorage)
  const loadDraft = () => {
    try {
      const raw = sessionStorage.getItem('apnapay_sip_draft');
      return raw ? JSON.parse(raw) : {};
    } catch (_) {
      return {};
    }
  };
  const initialDraft = useMemo(() => loadDraft(), []);

  // wizardStep: 'amount' | 'plan' | 'fund' | 'details' | 'pan' | 'additional_details' | 'nominee' | 'otp' | 'confirm' | 'autopay' | 'processing' | 'result'
  const [wizardStep, setWizardStep] = useState('amount');
  const [sipAmount, setSipAmount] = useState(initialDraft.sipAmount || '100');
  const [sipFrequency, setSipFrequency] = useState(initialDraft.sipFrequency || 'monthly');
  const [selectedPlanTier, setSelectedPlanTier] = useState(initialDraft.selectedPlanTier || 'Aggressive Growth');
  const [selectedFund, setSelectedFund] = useState(null);
  const [sipDay, setSipDay] = useState(initialDraft.sipDay || 10);
  const [sipStartDate, setSipStartDate] = useState(() => {
    const d = new Date();
    d.setUTCDate(Math.min(28, Number(initialDraft.sipDay) || 10));
    if (d < new Date()) d.setUTCMonth(d.getUTCMonth() + 1);
    return d.toISOString().slice(0, 10);
  });
  const [sipDurationMonths, setSipDurationMonths] = useState(12);
  const [showDayModal, setShowDayModal] = useState(false);
  const loadInFlightRef = useRef(false);

  // Fund Details interactive state (Step 4)
  const [fundChartRange, setFundChartRange] = useState('5Y');
  const [fundDetailTab, setFundDetailTab] = useState('holdings');
  const [calcMode, setCalcMode] = useState('sip');
  const [calcAmount, setCalcAmount] = useState(1000);
  const [calcYears, setCalcYears] = useState(3);

  // PAN & Full KYC Onboarding state (Steps 6-9)
  const [panInput, setPanInput] = useState('');
  const [showPanConfirmModal, setShowPanConfirmModal] = useState(false);
  const [investorName, setInvestorName] = useState('');
  const [applicantType, setApplicantType] = useState('Self');
  const [kycEmail, setKycEmail] = useState('');
  const [investorDob, setInvestorDob] = useState('');
  const [kycGender, setKycGender] = useState('Male');
  const [fatherName, setFatherName] = useState('');
  const [annualIncome, setAnnualIncome] = useState('1 Lakh - 5 Lakhs');
  const [maritalStatus, setMaritalStatus] = useState('UNMARRIED');
  const [investorAddress, setInvestorAddress] = useState('');
  const [pepDeclared, setPepDeclared] = useState(true);
  const [fatcaDeclared, setFatcaDeclared] = useState(true);
  const [mobileDeclared, setMobileDeclared] = useState(true);
  const [panConsent, setPanConsent] = useState(true);
  const [panError, setPanError] = useState('');
  const [detailsError, setDetailsError] = useState('');

  // Nominee Step 8 state
  const [nomineeMode, setNomineeMode] = useState('later');
  const [nomineesList, setNomineesList] = useState([
    { name: '', relation: 'Mother', age_group: 'over_18', guardian_name: '', percentage: 100 }
  ]);
  const [nomineeName, setNomineeName] = useState('');
  const [nomineeRelation, setNomineeRelation] = useState('Spouse');
  const [nomineeError, setNomineeError] = useState('');

  // Security OTP Step 9 state
  const [otpCode, setOtpCode] = useState('');
  const [otpError, setOtpError] = useState('');
  const [otpMaskedPhone, setOtpMaskedPhone] = useState('');
  const [demoOtpNotice, setDemoOtpNotice] = useState('');
  const [otpCooldown, setOtpCooldown] = useState(0);
  const [showKycSubmittedModal, setShowKycSubmittedModal] = useState(false);

  // Modify SIP modal state
  const [modifyModalSip, setModifyModalSip] = useState(null);
  const [modifyAmount, setModifyAmount] = useState('');

  // Demo AutoPay & Payment state (Steps 10-12)
  const [paymentSource, setPaymentSource] = useState('demo_autopay');
  const [demoAutoPayChannel, setDemoAutoPayChannel] = useState('upi_autopay');
  const [demoOutcome, setDemoOutcome] = useState('success');
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [sipReceipt, setSipReceipt] = useState(null);

  // Portfolio action modals
  const [installmentsModal, setInstallmentsModal] = useState(null);
  const [cancelModalSip, setCancelModalSip] = useState(null);
  const [cancelReason, setCancelReason] = useState('Financial priority changed');
  const [toastMsg, setToastMsg] = useState('');

  const showToast = (msg) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(''), 3200);
  };

  const loadAllData = async () => {
    if (loadInFlightRef.current) return;
    loadInFlightRef.current = true;
    setLoading(true);
    setLoadError('');
    try {
      const [prodRes, sipRes, walRes, bankRes, invAccRes, portRes, watchRes] = await Promise.allSettled([
        api.get('/sip/products'),
        api.get('/sip/my-sips'),
        walletService.getBalance(),
        bankAccountService.getLinkedAccounts(),
        api.get('/sip/investment-account'),
        api.get('/sip/portfolio'),
        api.get('/sip/watchlist')
      ]);

      if (portRes.status === 'fulfilled' && portRes.value?.data?.data) {
        setPortfolioData(portRes.value.data.data);
      }
      if (watchRes.status === 'fulfilled' && Array.isArray(watchRes.value?.data?.data)) {
        setWatchlistIds(watchRes.value.data.data);
      }

      if (prodRes.status === 'fulfilled') {
        const list = prodRes.value?.data?.data || prodRes.value?.data?.products || [];
        setFunds(list);
        if (list.length === 0) {
          setLoadError('No active mutual fund schemes are available right now.');
        } else {
          setSelectedFund((prev) => {
            if (prev?.id) {
              const refreshed = list.find((f) => f.id === prev.id);
              if (refreshed) return refreshed;
            }
            if (initialDraft.selectedFundId) {
              const restored = list.find((f) => f.id === initialDraft.selectedFundId);
              if (restored) return restored;
            }
            return list.find((f) => f.product_name?.includes('HDFC Mid Cap')) || list[0];
          });
        }
      } else {
        setLoadError(prodRes.reason?.response?.data?.message || 'Unable to load mutual fund schemes. Please retry.');
      }
      if (sipRes.status === 'fulfilled') {
        setMySips(sipRes.value?.data?.data || []);
      }
      if (walRes.status === 'fulfilled') {
        const bal = walRes.value?.data?.available_balance ?? walRes.value?.data?.balance ?? 0;
        setWalletBalance(Number(bal) || 0);
      }
      if (bankRes.status === 'fulfilled') {
        const accts = bankRes.value?.data || [];
        setBankAccounts(accts);
      }
      if (invAccRes.status === 'fulfilled') {
        setInvestmentAccount(invAccRes.value?.data?.data || null);
      }
    } catch (_) {
      // handled per promise
    } finally {
      loadInFlightRef.current = false;
      setLoading(false);
    }
  };

  useEffect(() => {
    try {
      sessionStorage.setItem('apnapay_sip_draft', JSON.stringify({
        selectedFundId: selectedFund?.id || null,
        selectedPlanTier,
        sipAmount,
        sipFrequency,
        sipDay
      }));
    } catch (_) { }
  }, [selectedFund, selectedPlanTier, sipAmount, sipFrequency, sipDay]);

  useEffect(() => {
    loadAllData();
  }, []);

  // Countdown timer for Step 9 OTP Resend Cooldown
  useEffect(() => {
    if (otpCooldown <= 0) return;
    const timer = setInterval(() => {
      setOtpCooldown((prev) => (prev > 0 ? prev - 1 : 0));
    }, 1000);
    return () => clearInterval(timer);
  }, [otpCooldown]);

  // Pre-fill stored KYC fields when investmentAccount or user profile loads
  useEffect(() => {
    if (user?.email && !kycEmail) setKycEmail(user.email);
    if (user?.fullName && !investorName) setInvestorName(user.fullName);
    if (!investmentAccount) return;
    if (investmentAccount.pan_number && !panInput) setPanInput(investmentAccount.pan_number);
    if (investmentAccount.investor_name) setInvestorName(investmentAccount.investor_name);
    if (investmentAccount.applicant_type) setApplicantType(investmentAccount.applicant_type);
    if (investmentAccount.email) setKycEmail(investmentAccount.email);
    if (investmentAccount.dob) setInvestorDob(String(investmentAccount.dob).slice(0, 10));
    if (investmentAccount.gender) setKycGender(investmentAccount.gender);
    if (investmentAccount.father_name) setFatherName(investmentAccount.father_name);
    if (investmentAccount.annual_income) setAnnualIncome(investmentAccount.annual_income);
    if (investmentAccount.marital_status) setMaritalStatus(investmentAccount.marital_status);
    if (investmentAccount.nominee_mode) setNomineeMode(investmentAccount.nominee_mode);
    if (investmentAccount.nominees_json) {
      try {
        const parsed = typeof investmentAccount.nominees_json === 'string'
          ? JSON.parse(investmentAccount.nominees_json)
          : investmentAccount.nominees_json;
        if (Array.isArray(parsed) && parsed.length > 0) {
          setNomineesList(parsed);
        }
      } catch (_) { }
    }
  }, [investmentAccount, user]);

  // Filtered funds for Hub / All Funds
  const filteredFunds = useMemo(() => {
    let list = [...funds];
    if (selectedIdea) {
      const ideaObj = INVESTMENT_IDEAS.find((i) => i.id === selectedIdea);
      if (ideaObj?.filter) list = list.filter(ideaObj.filter);
    }
    if (selectedCategory && selectedCategory !== 'All') {
      list = list.filter(
        (f) =>
          (f.category || '').toLowerCase() === selectedCategory.toLowerCase() ||
          (f.sub_category || '').toLowerCase().includes(selectedCategory.toLowerCase())
      );
    }
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      list = list.filter(
        (f) =>
          f.product_name?.toLowerCase().includes(q) ||
          f.provider_name?.toLowerCase().includes(q) ||
          f.category?.toLowerCase().includes(q) ||
          f.sub_category?.toLowerCase().includes(q)
      );
    }
    list.sort((a, b) => {
      if (sortBy === 'min') return Number(a.minimum_investment) - Number(b.minimum_investment);
      if (sortBy === 'size') return Number(b.fund_size_cr || 0) - Number(a.fund_size_cr || 0);
      return Number(b.return_5y || 0) - Number(a.return_5y || 0);
    });
    return list;
  }, [funds, selectedIdea, selectedCategory, searchQuery, sortBy]);

  const focusFunds = useMemo(() => funds.filter((f) => Boolean(f.is_in_focus)), [funds]);
  const newFunds = useMemo(() => funds.filter((f) => Boolean(f.is_new_fund)), [funds]);

  // Funds matching selected Plan Tier in Step 3
  const tierFunds = useMemo(() => {
    const matching = funds.filter((f) => f.plan_tier === selectedPlanTier);
    return matching.length > 0 ? matching : funds;
  }, [funds, selectedPlanTier]);

  const activeFund = useMemo(() => {
    if (selectedFund && funds.some((f) => f.id === selectedFund.id)) {
      return selectedFund;
    }
    return selectedFund || tierFunds[0] || funds[0] || null;
  }, [selectedFund, tierFunds, funds]);

  useEffect(() => {
    if (tierFunds.length > 0 && !selectedFund) {
      const preferred = tierFunds.find((f) => f.product_name?.includes('HDFC Mid Cap')) || tierFunds[0];
      setSelectedFund(preferred);
    }
  }, [tierFunds, selectedFund]);

  // Compounding chart points (Years 4 to 20)
  const chartYears = [4, 6, 8, 10, 12, 14, 16, 18, 20];
  const numericAmount = Math.max(0, Number(sipAmount) || 0);
  const monthlyEquivalent = sipFrequency === 'daily' ? numericAmount * 30 : numericAmount;
  const projected20Y = calcSipFutureValue(monthlyEquivalent, 20, 0.12);
  const chartValues = chartYears.map((yr) => calcSipFutureValue(monthlyEquivalent, yr, 0.12));
  const maxChartVal = Math.max(...chartValues, 1);

  const openStartSipWizard = (presetFund = null, presetAmt = null, presetFreq = 'monthly') => {
    setSipFrequency(presetFreq);
    if (presetAmt) setSipAmount(String(presetAmt));
    else if (!sipAmount || Number(sipAmount) < 10) setSipAmount('100');

    if (presetFund) {
      setSelectedFund(presetFund);
      if (presetFund.plan_tier) setSelectedPlanTier(presetFund.plan_tier);
      const minAmt = Number(presetFund.minimum_investment || 100);
      if (!presetAmt && Number(sipAmount) < minAmt) {
        setSipAmount(String(minAmt));
      }
      setWizardStep('fund');
    } else {
      setWizardStep('amount');
    }
    setPinInput('');
    setPinError('');
    setPanError('');
    setView('wizard');
  };

  const handleIdeaClick = (idea) => {
    if (idea.presetAmount) {
      openStartSipWizard(null, idea.presetAmount, idea.presetFreq || 'monthly');
      return;
    }
    setSelectedIdea(idea.id);
    setSelectedCategory('All');
    setView('all-funds');
  };

  const handleConfirmDay = () => {
    setShowDayModal(false);
    const now = new Date();
    const target = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), sipDay));
    const todayUtc = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    if (target < todayUtc) {
      target.setUTCMonth(target.getUTCMonth() + 1);
    }
    setSipStartDate(target.toISOString().slice(0, 10));
    const isFullKycReady =
      String(investmentAccount?.kyc_status || '').toUpperCase() === 'VERIFIED' &&
      Boolean(investmentAccount?.otp_verified) &&
      Boolean(investmentAccount?.pan_number);
    setWizardStep(isFullKycReady ? 'confirm' : 'pan');
  };

  // Video Step 6: Validate PAN & open "Proceed As <PAN>" Confirmation Modal
  const handleSavePan = (e) => {
    e.preventDefault();
    setPanError('');
    const cleaned = panInput.trim().toUpperCase();
    if (!/^[A-Z]{5}[0-9]{4}[A-Z]{1}$/.test(cleaned)) {
      setPanError('Please enter a valid 10-character PAN (e.g., ABCDE1234F).');
      return;
    }
    if (!panConsent) {
      setPanError('Please accept the KYC authorization declaration to continue.');
      return;
    }
    setShowPanConfirmModal(true);
  };

  const handleConfirmPanProceed = async () => {
    const cleaned = panInput.trim().toUpperCase();
    setShowPanConfirmModal(false);
    setSubmitting(true);
    setPanError('');
    try {
      const res = await api.post('/sip/investment-account', {
        pan_number: cleaned,
        investor_name: investorName.trim() || user?.fullName || undefined,
        fatca_declared: fatcaDeclared,
        consent_accepted: panConsent
      });
      setInvestmentAccount((prev) => ({ ...(prev || {}), ...(res.data?.data || {}), pan_number: cleaned }));
      setWizardStep('additional_details');
    } catch (err) {
      setPanError(err?.response?.data?.message || 'Unable to verify PAN. Please check and retry.');
    } finally {
      setSubmitting(false);
    }
  };

  // Video Step 7: Additional Personal Details validation + save
  const handleSaveAdditionalDetails = async (e) => {
    e.preventDefault();
    setDetailsError('');
    if (investorName.trim().length < 2) {
      setDetailsError('Please enter your full name exactly as on PAN Card.');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(kycEmail.trim())) {
      setDetailsError('Please enter a valid email address.');
      return;
    }
    if (!investorDob) {
      setDetailsError('Please select your Date of Birth.');
      return;
    }
    const dobAge = (Date.now() - new Date(investorDob).getTime()) / (365.25 * 24 * 60 * 60 * 1000);
    if (!Number.isFinite(dobAge) || dobAge < 18 || dobAge > 110) {
      setDetailsError('Investor must be at least 18 years old.');
      return;
    }
    if (fatherName.trim().length < 2) {
      setDetailsError("Please enter your Father's full name.");
      return;
    }
    if (!pepDeclared || !fatcaDeclared || !mobileDeclared) {
      setDetailsError('Please accept all three KYC & tax residency declarations.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await api.post('/sip/kyc/details', {
        investor_name: investorName.trim(),
        applicant_type: applicantType,
        email: kycEmail.trim(),
        dob: investorDob,
        gender: kycGender,
        father_name: fatherName.trim(),
        annual_income: annualIncome,
        marital_status: maritalStatus,
        pep_declared: pepDeclared,
        indian_resident_declared: fatcaDeclared,
        mobile_declared: mobileDeclared
      });
      if (res.data?.data) setInvestmentAccount(res.data.data);
      setWizardStep('nominee');
    } catch (err) {
      setDetailsError(err?.response?.data?.message || 'Unable to save personal details.');
    } finally {
      setSubmitting(false);
    }
  };

  // Video Step 8 & trigger Step 9 OTP
  const handleSendKycOtp = async () => {
    setOtpError('');
    try {
      const res = await api.post('/sip/kyc/send-otp');
      const d = res.data?.data || {};
      setOtpMaskedPhone(d.maskedPhone || 'registered mobile');
      setDemoOtpNotice(d.demoOtpNotice || '');
      setOtpCooldown(Number(d.cooldownSeconds || 30));
    } catch (err) {
      if (err?.response?.data?.retryAfterSeconds) {
        setOtpCooldown(Number(err.response.data.retryAfterSeconds));
      }
      setOtpError(err?.response?.data?.message || 'Unable to send verification OTP.');
    }
  };

  const handleSaveNominees = async (chosenMode) => {
    setNomineeError('');
    const mode = chosenMode || nomineeMode;
    if (mode === 'now') {
      let sumPct = 0;
      for (let i = 0; i < nomineesList.length; i++) {
        const nom = nomineesList[i];
        if (!nom.name || nom.name.trim().length < 2) {
          setNomineeError(`Please enter full name for Nominee #${i + 1}.`);
          return;
        }
        if (nom.age_group === 'under_18' && (!nom.guardian_name || nom.guardian_name.trim().length < 2)) {
          setNomineeError(`Guardian name is required for minor Nominee #${i + 1}.`);
          return;
        }
        const p = Number(nom.percentage);
        if (!Number.isFinite(p) || p <= 0 || p > 100) {
          setNomineeError(`Enter valid share % (1–100) for Nominee #${i + 1}.`);
          return;
        }
        sumPct += p;
      }
      if (Math.round(sumPct) !== 100) {
        setNomineeError(`Nominee shares must add up to 100% (currently ${sumPct}%).`);
        return;
      }
    }

    setSubmitting(true);
    try {
      const res = await api.post('/sip/kyc/details', {
        nominee_mode: mode,
        nominees: mode === 'now' ? nomineesList : []
      });
      if (res.data?.data) setInvestmentAccount(res.data.data);
      setNomineeMode(mode);
      setOtpCode('');
      setOtpError('');
      setWizardStep('otp');
      await handleSendKycOtp();
    } catch (err) {
      setNomineeError(err?.response?.data?.message || 'Unable to save nominee details.');
    } finally {
      setSubmitting(false);
    }
  };

  // Video Step 9: Verify OTP & show KYC Submitted dialog
  const handleVerifyKycOtp = async (e) => {
    e.preventDefault();
    setOtpError('');
    if (!/^\d{5,6}$/.test(otpCode.trim())) {
      setOtpError('Please enter the 6-digit security verification OTP.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await api.post('/sip/kyc/verify-otp', { otp: otpCode.trim() });
      if (res.data?.success) {
        setInvestmentAccount((prev) => ({
          ...(prev || {}),
          otp_verified: 1,
          kyc_status: 'VERIFIED'
        }));
        setShowKycSubmittedModal(true);
      }
    } catch (err) {
      setOtpError(err?.response?.data?.message || 'Invalid or expired OTP.');
    } finally {
      setSubmitting(false);
    }
  };

  // Video Steps 11 & 12: Execute Demo AutoPay SIP Setup (NO real debit)
  const handleExecuteSip = async (e) => {
    e?.preventDefault?.();
    if (submitting) return;
    setPinError('');

    if (!activeFund || !activeFund.id) {
      setPinError('No mutual fund scheme selected. Please go back and select a scheme.');
      return;
    }
    const amt = Number(sipAmount);
    const minInv = Number(activeFund?.minimum_investment || 100);
    if (!Number.isFinite(amt) || amt < minInv) {
      setPinError(`Minimum SIP amount for ${activeFund?.product_name} is ₹${minInv}.`);
      return;
    }

    setSubmitting(true);
    setWizardStep('processing');
    try {
      const isLumpsum = sipFrequency === 'lumpsum';
      const idemKey = `DEMO-${activeFund.id}-${amt}-${sipStartDate}-${Date.now()}`;

      // Smooth connecting transition matching reference video
      await new Promise((r) => setTimeout(r, 950));

      const res = isLumpsum
        ? await api.post('/sip/investments/one-time', {
            product_id: activeFund.id,
            amount: amt,
            payment_source: 'demo_autopay',
            is_demo: true,
            demo_outcome: demoOutcome,
            idempotency_key: idemKey
          })
        : await api.post('/sip/create', {
            product_id: activeFund.id,
            installment_amount: amt,
            frequency: sipFrequency,
            start_date: sipStartDate,
            debit_day: sipDay,
            total_installments: sipDurationMonths,
            payment_source: 'demo_autopay',
            demo_channel: demoAutoPayChannel,
            is_demo: true,
            demo_outcome: demoOutcome,
            idempotency_key: idemKey
          });

      const d = res.data?.data || {};
      setSipReceipt({
        ...d,
        installment_amount: d.installment_amount || amt,
        frequency: isLumpsum ? 'One-Time (Lumpsum)' : sipFrequency,
        start_date: d.start_date || sipStartDate,
        next_due_date: d.next_due_date || sipStartDate,
        product_name: activeFund.product_name,
        provider_name: activeFund.provider_name,
        plan_tier: selectedPlanTier,
        sip_day: sipDay,
        duration_months: sipDurationMonths,
        payment_source: `Demo ${demoAutoPayChannel === 'bank_mandate' ? 'Bank AutoPay' : 'UPI AutoPay'}`,
        order_reference: d.order_reference || d.transaction_reference,
        transaction_reference: d.transaction_reference || d.order_reference,
        autopay_mandate_ref: d.autopay_mandate_ref,
        autopay_status: d.autopay_status || (demoOutcome === 'pending' ? 'pending_approval' : demoOutcome),
        status: d.status || (demoOutcome === 'pending' ? 'pending' : demoOutcome === 'failed' ? 'failed' : 'active'),
        demo_outcome: demoOutcome,
        is_demo: true,
        created_at: new Date().toLocaleString('en-IN')
      });
      setPinInput('');
      try { sessionStorage.removeItem('apnapay_sip_draft'); } catch (_) { }
      setWizardStep('result');
      loadAllData();
    } catch (err) {
      const msg = err?.response?.data?.message || 'Demo SIP setup failed. Please try again.';
      setPinError(msg);
      setWizardStep('autopay');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleWatchlist = async (productId, e) => {
    e?.stopPropagation();
    try {
      const res = await api.post('/sip/watchlist/toggle', { product_id: productId });
      setWatchlistIds((prev) =>
        res.data?.watchlisted ? [...new Set([...prev, productId])] : prev.filter((id) => id !== productId)
      );
    } catch (_) { }
  };

  const handleModifySip = async (e) => {
    e.preventDefault();
    if (!modifyModalSip) return;
    try {
      await api.patch(`/sip/${modifyModalSip.id}/modify`, { installment_amount: Number(modifyAmount) });
      setModifyModalSip(null);
      showToast('SIP amount modified successfully.');
      loadAllData();
    } catch (err) {
      showToast(err?.response?.data?.message || 'Unable to modify SIP.');
    }
  };

  const handlePauseResume = async (sip) => {
    try {
      const action = sip.status === 'active' ? 'pause' : 'resume';
      await api.put(`/sip/${sip.id}/${action}`);
      showToast(`SIP ${action === 'pause' ? 'paused' : 'resumed'} successfully.`);
      loadAllData();
    } catch (err) {
      showToast(err?.response?.data?.message || 'Unable to update SIP status.');
    }
  };

  const handleCancelSip = async (e) => {
    e.preventDefault();
    if (!cancelModalSip) return;
    try {
      await api.post(`/sip/${cancelModalSip.id}/cancel`, {
        cancellation_reason: cancelReason || 'User requested cancellation'
      });
      setCancelModalSip(null);
      showToast('SIP cancellation submitted.');
      loadAllData();
    } catch (err) {
      showToast(err?.response?.data?.message || 'Unable to cancel SIP.');
    }
  };

  const handleViewInstallments = async (sip) => {
    try {
      const res = await api.get(`/sip/${sip.id}/installments`);
      setInstallmentsModal({ sip, list: res.data?.data || [] });
    } catch (_) {
      showToast('Unable to load installments.');
    }
  };

  // ==================== RENDER ====================
  return (
    <div style={{ width: '100%', maxWidth: '100%', display: 'flex', flexDirection: 'column', gap: '20px' }}>
      {/* Toast Notification */}
      {toastMsg && (
        <div
          style={{
            position: 'fixed',
            bottom: '24px',
            right: '24px',
            zIndex: 9999,
            background: '#0F172A',
            border: '1px solid rgba(16, 185, 129, 0.4)',
            color: '#34D399',
            padding: '12px 18px',
            borderRadius: '12px',
            fontSize: '13px',
            fontWeight: 600,
            boxShadow: '0 10px 30px rgba(0,0,0,0.5)'
          }}
        >
          {toastMsg}
        </div>
      )}

      {/* Top Navigation & Search */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px',
          background: '#0B1B32',
          border: '1px solid #17385D',
          borderRadius: '16px',
          padding: '14px 18px'
        }}
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
          {[
            { id: 'hub', label: 'Mutual Funds', icon: Sparkles },
            { id: 'all-funds', label: 'Explore Funds', icon: Layers },
            { id: 'wizard', label: 'Start a SIP', icon: TrendingUp },
            { id: 'portfolio', label: `My SIPs (${mySips.length})`, icon: Calendar },
            { id: 'investments', label: 'Portfolio', icon: Award }
          ].map((tab) => {
            const Icon = tab.icon;
            const active = view === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  if (tab.id === 'wizard') openStartSipWizard();
                  else {
                    if (tab.id === 'all-funds') setSelectedIdea(null);
                    setView(tab.id);
                  }
                }}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '7px',
                  padding: '9px 14px',
                  borderRadius: '10px',
                  border: active ? '1px solid rgba(0, 213, 255, 0.55)' : '1px solid #17385D',
                  background: active ? 'linear-gradient(135deg, #087BFF 0%, #00A8FF 100%)' : '#071426',
                  color: active ? '#FFFFFF' : '#A9BDD7',
                  fontSize: '13px',
                  fontWeight: active ? 700 : 600,
                  boxShadow: active ? '0 4px 14px rgba(0, 168, 255, 0.25)' : 'none',
                  cursor: 'pointer'
                }}
              >
                <Icon size={15} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Search bar */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: '8px',
            background: '#071426',
            border: '1px solid #17385D',
            borderRadius: '10px',
            padding: '0 12px',
            height: '38px',
            minWidth: '240px',
            flex: '0 1 320px'
          }}
        >
          <Search size={15} color="#64748B" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              if (view === 'hub' && e.target.value.trim()) setView('all-funds');
            }}
            placeholder="Search mutual funds, AMC..."
            style={{
              background: 'transparent',
              border: 'none',
              outline: 'none',
              color: '#FFFFFF',
              fontSize: '13px',
              width: '100%'
            }}
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              style={{ background: 'none', border: 'none', color: '#64748B', cursor: 'pointer', padding: 0 }}
            >
              <X size={14} />
            </button>
          )}
        </div>
      </div>

      {/* ==================== VIEW 1: MUTUAL FUNDS HUB ==================== */}
      {view === 'hub' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '22px' }}>
          {/* Hero Banner: Start a SIP (ApnaPay Wallet & Ledger Electric-Blue Theme) */}
          <div
            onClick={() => openStartSipWizard()}
            style={{
              background: 'linear-gradient(135deg, #071E3D 0%, #0B1B32 100%)',
              border: '1px solid rgba(0, 213, 255, 0.28)',
              borderRadius: '16px',
              padding: '22px 24px',
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '16px',
              cursor: 'pointer'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
              <div
                style={{
                  width: '52px',
                  height: '52px',
                  borderRadius: '14px',
                  background: 'linear-gradient(135deg, #087BFF 0%, #00A8FF 100%)',
                  boxShadow: '0 6px 18px rgba(0, 140, 255, 0.32)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: '#FFFFFF',
                  flexShrink: 0
                }}
              >
                <TrendingUp size={26} />
              </div>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <h2 style={{ margin: 0, fontSize: '20px', fontWeight: 800, color: '#FFFFFF' }}>Start a SIP</h2>
                  <span
                    style={{
                      fontSize: '10px',
                      fontWeight: 800,
                      padding: '3px 9px',
                      borderRadius: '999px',
                      background: 'rgba(0, 213, 255, 0.14)',
                      color: '#00D5FF',
                      border: '1px solid rgba(0, 213, 255, 0.35)'
                    }}
                  >
                    CRISP TOP PICKS
                  </span>
                </div>
                <p style={{ margin: '4px 0 0', fontSize: '13px', color: '#A9BDD7' }}>
                  Grow your money with SIP now • Start with as little as ₹100/mo or ₹10/day
                </p>
              </div>
            </div>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: '8px',
                background: 'linear-gradient(135deg, #087BFF 0%, #00A8FF 100%)',
                boxShadow: '0 4px 16px rgba(0, 168, 255, 0.28)',
                color: '#FFFFFF',
                padding: '10px 18px',
                borderRadius: '10px',
                fontSize: '13px',
                fontWeight: 800
              }}
            >
              <span>Start in 5 Seconds</span>
              <ChevronRight size={16} />
            </div>
          </div>

          {/* Funds in Focus */}
          <section>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px' }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 700, color: '#FFFFFF' }}>Funds in Focus</h3>
                <p style={{ margin: '2px 0 0', fontSize: '12px', color: '#94A3B8' }}>
                  CRISP Top Picks shortlisted for consistent 5Y performance
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedIdea(null);
                  setSelectedCategory('All');
                  setView('all-funds');
                }}
                style={{
                  background: 'none',
                  border: 'none',
                  color: '#38BDF8',
                  fontSize: '13px',
                  fontWeight: 600,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '4px'
                }}
              >
                <span>View All</span>
                <ChevronRight size={15} />
              </button>
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))',
                gap: '14px'
              }}
            >
              {(focusFunds.length ? focusFunds : funds.slice(0, 4)).map((fund) => (
                <div
                  key={fund.id}
                  onClick={() => setFundDetailsModal(fund)}
                  style={{
                    background: '#0B1B32',
                    border: '1px solid #17385D',
                    borderRadius: '14px',
                    padding: '16px',
                    cursor: 'pointer',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '12px'
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '10px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                      <div
                        style={{
                          width: '40px',
                          height: '40px',
                          borderRadius: '10px',
                          background: 'rgba(0, 168, 255, 0.14)',
                          border: '1px solid rgba(0, 168, 255, 0.35)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          fontSize: '10px',
                          fontWeight: 800,
                          color: '#00D5FF',
                          overflow: 'hidden',
                          flexShrink: 0
                        }}
                      >
                        {(fund.amc_code || fund.product_name).slice(0, 4).toUpperCase()}
                      </div>
                      <div>
                        <div style={{ fontSize: '14px', fontWeight: 700, color: '#FFFFFF', lineHeight: 1.3 }}>
                          {fund.product_name}
                        </div>
                        <div style={{ fontSize: '11px', color: '#94A3B8', marginTop: '2px' }}>
                          {fund.sub_category || fund.category || 'Equity Fund'}
                        </div>
                      </div>
                    </div>
                    <ChevronRight size={16} color="#64748B" />
                  </div>

                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      paddingTop: '10px',
                      borderTop: '1px solid rgba(255,255,255,0.06)'
                    }}
                  >
                    <div>
                      <div style={{ fontSize: '11px', color: '#64748B' }}>5Y return</div>
                      <div style={{ fontSize: '15px', fontWeight: 700, color: '#10B981' }}>
                        {Number(fund.return_5y || 15.0).toFixed(2)}% p.a.
                      </div>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <div style={{ fontSize: '11px', color: '#64748B' }}>Min. amount</div>
                      <div style={{ fontSize: '15px', fontWeight: 700, color: '#FFFFFF' }}>
                        ₹{Number(fund.minimum_investment || 100).toLocaleString('en-IN')}
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Investment Ideas (8-tile grid) */}
          <section
            style={{
              background: '#0B1B32',
              border: '1px solid #17385D',
              borderRadius: '16px',
              padding: '18px'
            }}
          >
            <h3 style={{ margin: '0 0 14px', fontSize: '16px', fontWeight: 700, color: '#FFFFFF' }}>
              Investment Ideas
            </h3>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))',
                gap: '12px'
              }}
            >
              {INVESTMENT_IDEAS.map((idea) => (
                <button
                  key={idea.id}
                  type="button"
                  onClick={() => handleIdeaClick(idea)}
                  style={{
                    background: '#071426',
                    border: '1px solid #17385D',
                    borderRadius: '12px',
                    padding: '14px 12px',
                    cursor: 'pointer',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    textAlign: 'center',
                    gap: '8px'
                  }}
                >
                  <span style={{ fontSize: '22px' }}>{idea.icon}</span>
                  <span style={{ fontSize: '12px', fontWeight: 600, color: '#E2E8F0', lineHeight: 1.3 }}>
                    {idea.label}
                  </span>
                  <span
                    style={{
                      fontSize: '10px',
                      fontWeight: 700,
                      color: '#00D5FF',
                      background: 'rgba(0, 213, 255, 0.12)',
                      padding: '2px 8px',
                      borderRadius: '999px'
                    }}
                  >
                    {idea.badge}
                  </span>
                </button>
              ))}
            </div>
          </section>

          {/* Fund Categories */}
          <section
            style={{
              background: '#0B1B32',
              border: '1px solid #17385D',
              borderRadius: '16px',
              padding: '18px'
            }}
          >
            <div style={{ marginBottom: '12px' }}>
              <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 700, color: '#FFFFFF' }}>Fund categories</h3>
              <p style={{ margin: '2px 0 0', fontSize: '12px', color: '#94A3B8' }}>
                Most common equity & debt fund categories
              </p>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
              {CATEGORIES.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => {
                    setSelectedIdea(null);
                    setSelectedCategory(cat);
                    setView('all-funds');
                  }}
                  style={{
                    padding: '8px 14px',
                    borderRadius: '10px',
                    background: '#071426',
                    border: '1px solid #17385D',
                    color: '#E2E8F0',
                    fontSize: '13px',
                    fontWeight: 600,
                    cursor: 'pointer'
                  }}
                >
                  {cat}
                </button>
              ))}
            </div>
          </section>

          {/* Top New Funds */}
          {newFunds.length > 0 && (
            <section>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px' }}>
                <div>
                  <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 700, color: '#FFFFFF' }}>Top New Funds</h3>
                  <p style={{ margin: '2px 0 0', fontSize: '12px', color: '#94A3B8' }}>
                    Newly launched & trending mutual fund schemes
                  </p>
                </div>
              </div>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fill, minmax(250px, 1fr))',
                  gap: '14px'
                }}
              >
                {newFunds.map((fund) => (
                  <div
                    key={fund.id}
                    onClick={() => setFundDetailsModal(fund)}
                    style={{
                      background: '#0B1B32',
                      border: '1px solid #17385D',
                      borderRadius: '14px',
                      padding: '16px',
                      cursor: 'pointer',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '10px'
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                      <div>
                        <div style={{ fontSize: '14px', fontWeight: 700, color: '#FFFFFF' }}>{fund.product_name}</div>
                        <div style={{ fontSize: '11px', color: '#94A3B8', marginTop: '2px' }}>{fund.sub_category}</div>
                      </div>
                      <span
                        style={{
                          fontSize: '10px',
                          fontWeight: 700,
                          color: '#38BDF8',
                          background: 'rgba(56, 189, 248, 0.14)',
                          padding: '2px 7px',
                          borderRadius: '6px'
                        }}
                      >
                        NEW
                      </span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', paddingTop: '8px', borderTop: '1px solid rgba(255,255,255,0.06)' }}>
                      <div>
                        <div style={{ fontSize: '11px', color: '#64748B' }}>3Y return</div>
                        <div style={{ fontSize: '14px', fontWeight: 700, color: '#10B981' }}>
                          {Number(fund.return_3y || fund.return_5y || 16).toFixed(2)}% p.a.
                        </div>
                      </div>
                      <div style={{ textAlign: 'right' }}>
                        <div style={{ fontSize: '11px', color: '#64748B' }}>Min. amount</div>
                        <div style={{ fontSize: '14px', fontWeight: 700, color: '#FFFFFF' }}>
                          ₹{Number(fund.minimum_investment || 100)}
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      {/* ==================== VIEW 2: ALL FUNDS EXPLORER ==================== */}
      {view === 'all-funds' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: '12px'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
              <button
                type="button"
                onClick={() => {
                  setSelectedIdea(null);
                  setView('hub');
                }}
                style={{
                  width: '36px',
                  height: '36px',
                  borderRadius: '10px',
                  background: '#071426',
                  border: '1px solid #17385D',
                  color: '#FFFFFF',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer'
                }}
              >
                <ArrowLeft size={16} />
              </button>
              <div>
                <h2 style={{ margin: 0, fontSize: '18px', fontWeight: 700, color: '#FFFFFF' }}>
                  All Funds ({filteredFunds.length})
                </h2>
                <p style={{ margin: 0, fontSize: '12px', color: '#94A3B8' }}>
                  {selectedIdea
                    ? `Filtered by: ${INVESTMENT_IDEAS.find((i) => i.id === selectedIdea)?.label}`
                    : 'Returns as per latest available mutual fund data'}
                </p>
              </div>
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' }}>
              <select
                value={selectedCategory}
                onChange={(e) => setSelectedCategory(e.target.value)}
                style={{
                  background: '#071426',
                  border: '1px solid #17385D',
                  color: '#FFFFFF',
                  borderRadius: '10px',
                  padding: '8px 12px',
                  fontSize: '13px'
                }}
              >
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    Category: {c}
                  </option>
                ))}
              </select>

              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value)}
                style={{
                  background: '#071426',
                  border: '1px solid #17385D',
                  color: '#FFFFFF',
                  borderRadius: '10px',
                  padding: '8px 12px',
                  fontSize: '13px'
                }}
              >
                <option value="returns">Sort: 5Y Returns</option>
                <option value="min">Sort: Min. Investment</option>
                <option value="size">Sort: Fund Size</option>
              </select>
            </div>
          </div>

          {loading ? (
            <div style={{ padding: '40px', textAlign: 'center', color: '#94A3B8' }}>Loading mutual funds...</div>
          ) : filteredFunds.length === 0 ? (
            <div
              style={{
                padding: '40px',
                textAlign: 'center',
                background: 'rgba(17, 28, 51, 0.6)',
                borderRadius: '14px',
                color: '#94A3B8'
              }}
            >
              No funds match the current filter.{' '}
              <button
                type="button"
                onClick={() => {
                  setSelectedCategory('All');
                  setSelectedIdea(null);
                  setSearchQuery('');
                }}
                style={{ background: 'none', border: 'none', color: '#38BDF8', cursor: 'pointer', fontWeight: 600 }}
              >
                Reset Filters
              </button>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              {filteredFunds.map((fund) => (
                <div
                  key={fund.id}
                  style={{
                    background: '#0B1B32',
                    border: '1px solid #17385D',
                    borderRadius: '14px',
                    padding: '16px 18px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '12px'
                  }}
                >
                  <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '12px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                      <div
                        style={{
                          width: '40px',
                          height: '40px',
                          borderRadius: '10px',
                          background: 'rgba(0, 168, 255, 0.14)',
                          border: '1px solid rgba(0, 168, 255, 0.35)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          fontSize: '10px',
                          fontWeight: 800,
                          color: '#00D5FF',
                          overflow: 'hidden',
                          flexShrink: 0
                        }}
                      >
                        {(fund.amc_code || fund.product_name).slice(0, 4).toUpperCase()}
                      </div>
                      <div>
                        <div style={{ fontSize: '15px', fontWeight: 700, color: '#FFFFFF' }}>{fund.product_name}</div>
                        <div style={{ fontSize: '12px', color: '#94A3B8' }}>
                          {fund.sub_category || fund.category} • {fund.provider_name}
                        </div>
                      </div>
                    </div>

                    <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                      <button
                        type="button"
                        onClick={(e) => handleToggleWatchlist(fund.id, e)}
                        style={{
                          padding: '8px 10px',
                          borderRadius: '9px',
                          background: watchlistIds.includes(fund.id) ? 'rgba(245, 158, 11, 0.16)' : '#071426',
                          border: watchlistIds.includes(fund.id) ? '1px solid rgba(245, 158, 11, 0.45)' : '1px solid #17385D',
                          color: watchlistIds.includes(fund.id) ? '#FBBF24' : '#A9BDD7',
                          fontSize: '12px',
                          fontWeight: 700,
                          cursor: 'pointer'
                        }}
                      >
                        {watchlistIds.includes(fund.id) ? '★ Saved' : '☆ Save'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setFundDetailsModal(fund)}
                        style={{
                          padding: '8px 14px',
                          borderRadius: '9px',
                          background: '#071426',
                          border: '1px solid #17385D',
                          color: '#00D5FF',
                          fontSize: '12px',
                          fontWeight: 700,
                          cursor: 'pointer'
                        }}
                      >
                        More Details
                      </button>
                      <button
                        type="button"
                        onClick={() => openStartSipWizard(fund)}
                        style={{
                          padding: '8px 16px',
                          borderRadius: '9px',
                          background: 'linear-gradient(135deg, #087BFF 0%, #00A8FF 100%)',
                          boxShadow: '0 4px 14px rgba(0, 168, 255, 0.25)',
                          border: 'none',
                          color: '#FFFFFF',
                          fontSize: '12px',
                          fontWeight: 800,
                          cursor: 'pointer'
                        }}
                      >
                        Start SIP →
                      </button>
                    </div>
                  </div>

                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: 'repeat(3, minmax(90px, 1fr))',
                      gap: '12px',
                      paddingTop: '10px',
                      borderTop: '1px solid rgba(255,255,255,0.06)'
                    }}
                  >
                    <div>
                      <div style={{ fontSize: '11px', color: '#64748B' }}>Last 5Y</div>
                      <div style={{ fontSize: '15px', fontWeight: 700, color: '#10B981' }}>
                        {Number(fund.return_5y || 15).toFixed(2)}% p.a
                      </div>
                    </div>
                    <div>
                      <div style={{ fontSize: '11px', color: '#64748B' }}>Min Invest.</div>
                      <div style={{ fontSize: '15px', fontWeight: 700, color: '#FFFFFF' }}>
                        ₹{Number(fund.minimum_investment || 100).toLocaleString('en-IN')}
                      </div>
                    </div>
                    <div>
                      <div style={{ fontSize: '11px', color: '#64748B' }}>Fund Size</div>
                      <div style={{ fontSize: '15px', fontWeight: 700, color: '#FFFFFF' }}>
                        ₹{Number(fund.fund_size_cr || 5000).toLocaleString('en-IN')} Cr
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ==================== VIEW 3: START A SIP GUIDED WIZARD ==================== */}
      {view === 'wizard' && (
        <div
          style={{
            background: '#0B1B32',
            border: '1px solid #17385D',
            borderRadius: '18px',
            padding: '22px'
          }}
        >
          {/* Wizard Step Indicator */}
          {wizardStep !== 'result' && wizardStep !== 'processing' && (
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '20px', flexWrap: 'wrap', gap: '10px' }}>
              <button
                type="button"
                onClick={() => {
                  if (wizardStep === 'amount') setView('hub');
                  else if (wizardStep === 'plan') setWizardStep('amount');
                  else if (wizardStep === 'fund') setWizardStep('plan');
                  else if (wizardStep === 'details') setWizardStep('fund');
                  else if (wizardStep === 'pan') setWizardStep('fund');
                  else if (wizardStep === 'additional_details') setWizardStep('pan');
                  else if (wizardStep === 'nominee') setWizardStep('additional_details');
                  else if (wizardStep === 'otp') setWizardStep('nominee');
                  else if (wizardStep === 'confirm') setWizardStep(investmentAccount?.otp_verified ? 'fund' : 'otp');
                  else if (wizardStep === 'autopay') setWizardStep('confirm');
                }}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px',
                  background: '#0B1222',
                  border: '1px solid rgba(255,255,255,0.1)',
                  color: '#E2E8F0',
                  padding: '7px 12px',
                  borderRadius: '9px',
                  fontSize: '12px',
                  fontWeight: 600,
                  cursor: 'pointer'
                }}
              >
                <ArrowLeft size={14} />
                <span>Back</span>
              </button>

              <div style={{ display: 'flex', gap: '5px', alignItems: 'center', flexWrap: 'wrap' }}>
                {['amount', 'plan', 'fund', 'pan', 'additional_details', 'nominee', 'otp', 'confirm', 'autopay'].map((st) => {
                  const active = wizardStep === st || (st === 'fund' && wizardStep === 'details');
                  return (
                    <span
                      key={st}
                      title={st.replace('_', ' ')}
                      style={{
                        width: active ? '24px' : '9px',
                        height: '8px',
                        borderRadius: '999px',
                        background: active ? '#00D5FF' : 'rgba(255,255,255,0.14)',
                        transition: 'all 0.2s'
                      }}
                    />
                  );
                })}
              </div>
            </div>
          )}

          {/* STEP 1: AMOUNT + LIVE COMPOUNDING CHART */}
          {wizardStep === 'amount' && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(290px, 1fr))', gap: '24px' }}>
              <div>
                <span
                  style={{
                    fontSize: '11px',
                    fontWeight: 800,
                    color: '#00D5FF',
                    background: 'rgba(0, 213, 255, 0.14)',
                    border: '1px solid rgba(0, 213, 255, 0.35)',
                    padding: '4px 10px',
                    borderRadius: '999px'
                  }}
                >
                  CRISP TOP PICKS
                </span>
                <h2 style={{ margin: '10px 0 14px', fontSize: '22px', fontWeight: 700, color: '#FFFFFF' }}>
                  Build long-term wealth with SIP
                </h2>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px', marginBottom: '22px' }}>
                  {[
                    'Start with as little as ₹100',
                    'Ride out market ups and downs with steady investments',
                    'Withdraw or stop anytime — zero lock-in'
                  ].map((pt) => (
                    <div key={pt} style={{ display: 'flex', alignItems: 'center', gap: '10px', fontSize: '13px', color: '#CBD5E1' }}>
                      <CheckCircle2 size={16} color="#00D5FF" style={{ flexShrink: 0 }} />
                      <span>{pt}</span>
                    </div>
                  ))}
                </div>

                <label style={{ display: 'block', fontSize: '14px', fontWeight: 600, color: '#FFFFFF', marginBottom: '8px' }}>
                  How much do you want to invest {sipFrequency === 'daily' ? 'every day' : 'every month'}?
                </label>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '10px',
                    background: '#071426',
                    border: '1px solid rgba(0, 213, 255, 0.45)',
                    borderRadius: '12px',
                    padding: '0 14px',
                    height: '48px'
                  }}
                >
                  <span style={{ fontSize: '18px', fontWeight: 700, color: '#00D5FF' }}>₹</span>
                  <input
                    type="number"
                    min={sipFrequency === 'daily' ? 10 : 100}
                    value={sipAmount}
                    onChange={(e) => setSipAmount(e.target.value)}
                    placeholder="Amount"
                    style={{
                      background: 'transparent',
                      border: 'none',
                      outline: 'none',
                      color: '#FFFFFF',
                      fontSize: '18px',
                      fontWeight: 700,
                      width: '100%'
                    }}
                  />
                </div>
                <div style={{ fontSize: '11px', color: '#94A3B8', marginTop: '6px' }}>
                  Min ₹{sipFrequency === 'daily' ? '10' : '100'} • Recommended Amount:
                </div>

                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '8px' }}>
                  {(sipFrequency === 'daily' ? [10, 50, 100, 250] : [100, 500, 1000, 2000]).map((amt) => (
                    <button
                      key={amt}
                      type="button"
                      onClick={() => setSipAmount(String(amt))}
                      style={{
                        padding: '7px 14px',
                        borderRadius: '999px',
                        border: Number(sipAmount) === amt ? '1px solid #00D5FF' : '1px solid #17385D',
                        background: Number(sipAmount) === amt ? 'rgba(0, 168, 255, 0.22)' : '#071426',
                        color: '#FFFFFF',
                        fontSize: '13px',
                        fontWeight: 600,
                        cursor: 'pointer'
                      }}
                    >
                      ₹{amt.toLocaleString('en-IN')}
                    </button>
                  ))}
                </div>
              </div>

              {/* Compounding Growth Chart */}
              <div
                style={{
                  background: '#071426',
                  border: '1px solid #17385D',
                  borderRadius: '14px',
                  padding: '18px',
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  gap: '14px'
                }}
              >
                <div>
                  <div style={{ fontSize: '13px', color: '#94A3B8' }}>Your money can grow to</div>
                  <div style={{ fontSize: '26px', fontWeight: 800, color: '#00E599', marginTop: '2px' }}>
                    {formatCompactINR(projected20Y)}
                  </div>
                  <div style={{ fontSize: '11px', color: '#64748B' }}>
                    Illustrative projection at 12% p.a. over 20 years (not guaranteed; subject to market risks)
                  </div>
                </div>

                {/* SVG Compounding Curve */}
                <svg viewBox="0 0 360 130" style={{ width: '100%', height: '130px', overflow: 'visible' }}>
                  <defs>
                    <linearGradient id="sipGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#00E599" stopOpacity="0.35" />
                      <stop offset="100%" stopColor="#00E599" stopOpacity="0.0" />
                    </linearGradient>
                  </defs>
                  {(() => {
                    const pts = chartValues.map((val, i) => {
                      const x = 16 + (i * 328) / (chartValues.length - 1);
                      const y = 105 - (val / maxChartVal) * 88;
                      return { x, y, yr: chartYears[i], val };
                    });
                    const poly = pts.map((p) => `${p.x},${p.y}`).join(' ');
                    const area = `16,105 ${poly} ${pts[pts.length - 1].x},105`;
                    return (
                      <>
                        <polygon points={area} fill="url(#sipGrad)" />
                        <polyline points={poly} fill="none" stroke="#00E599" strokeWidth="2.5" />
                        {pts.map((p) => (
                          <g key={p.yr}>
                            <circle cx={p.x} cy={p.y} r="4" fill="#00E599" stroke="#071426" strokeWidth="1.5" />
                            <text x={p.x} y="124" textAnchor="middle" fill="#64748B" fontSize="10">
                              {p.yr}y
                            </text>
                          </g>
                        ))}
                      </>
                    );
                  })()}
                </svg>

                <button
                  type="button"
                  disabled={numericAmount < (sipFrequency === 'daily' ? 10 : 100)}
                  onClick={() => setWizardStep('plan')}
                  style={{
                    width: '100%',
                    padding: '13px',
                    borderRadius: '12px',
                    background:
                      numericAmount >= (sipFrequency === 'daily' ? 10 : 100)
                        ? 'linear-gradient(135deg, #087BFF 0%, #00A8FF 100%)'
                        : '#1E293B',
                    boxShadow: numericAmount >= (sipFrequency === 'daily' ? 10 : 100) ? '0 4px 16px rgba(0, 168, 255, 0.28)' : 'none',
                    border: 'none',
                    color: '#FFFFFF',
                    fontSize: '14px',
                    fontWeight: 700,
                    cursor: numericAmount >= (sipFrequency === 'daily' ? 10 : 100) ? 'pointer' : 'not-allowed'
                  }}
                >
                  PROCEED →
                </button>
              </div>
            </div>
          )}

          {/* STEP 2: SELECT PLAN TIER */}
          {wizardStep === 'plan' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div>
                <h2 style={{ margin: 0, fontSize: '20px', fontWeight: 700, color: '#FFFFFF' }}>
                  Select a plan to invest ₹{Number(sipAmount).toLocaleString('en-IN')}
                </h2>
                <p style={{ margin: '4px 0 0', fontSize: '12px', color: '#94A3B8' }}>
                  Choose a risk & return profile suited to your goal
                </p>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '12px' }}>
                {PLAN_TIERS.map((tier) => {
                  const selected = selectedPlanTier === tier.id;
                  return (
                    <div
                      key={tier.id}
                      onClick={() => {
                        setSelectedPlanTier(tier.id);
                        const matching = funds.filter((f) => f.plan_tier === tier.id);
                        if (matching.length > 0) {
                          const preferred = matching.find((f) => f.product_name?.includes('HDFC Mid Cap')) || matching[0];
                          setSelectedFund(preferred);
                        }
                      }}
                      style={{
                        background: selected ? 'rgba(0, 168, 255, 0.14)' : '#071426',
                        border: selected ? '1.5px solid #00D5FF' : '1px solid #17385D',
                        borderRadius: '14px',
                        padding: '16px',
                        cursor: 'pointer',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '10px'
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <div>
                          <div style={{ fontSize: '16px', fontWeight: 700, color: '#FFFFFF' }}>{tier.id}</div>
                          <div style={{ fontSize: '12px', color: tier.color, fontWeight: 600 }}>{tier.risk}</div>
                        </div>
                        <div
                          style={{
                            width: '20px',
                            height: '20px',
                            borderRadius: '50%',
                            border: selected ? '6px solid #00E599' : '2px solid #475569',
                            background: '#071426'
                          }}
                        />
                      </div>
                      <div style={{ fontSize: '20px', fontWeight: 800, color: '#FFFFFF' }}>
                        {tier.returns}{' '}
                        <span style={{ fontSize: '12px', fontWeight: 500, color: '#94A3B8' }}>indicative range p.a.*</span>
                      </div>
                      <div style={{ fontSize: '12px', color: '#94A3B8', lineHeight: 1.4 }}>{tier.desc}</div>
                      {selected && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            if (funds.length === 0 && !loading) {
                              loadAllData();
                            } else if (!selectedFund && tierFunds.length > 0) {
                              setSelectedFund(tierFunds[0]);
                            }
                            setWizardStep('fund');
                          }}
                          style={{
                            marginTop: '4px',
                            padding: '10px',
                            borderRadius: '10px',
                            background: 'linear-gradient(135deg, #087BFF 0%, #00A8FF 100%)',
                            boxShadow: '0 4px 14px rgba(0, 168, 255, 0.25)',
                            border: 'none',
                            color: '#FFFFFF',
                            fontSize: '13px',
                            fontWeight: 700,
                            cursor: 'pointer'
                          }}
                        >
                          PROCEED
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* FALLBACK WHEN SCHEME DATA IS LOADING, EMPTY, OR FAILED */}
          {(wizardStep === 'fund' || wizardStep === 'details' || wizardStep === 'confirm' || wizardStep === 'autopay') && !activeFund && (
            <div style={{ padding: '32px 16px', textAlign: 'center', display: 'flex', flexDirection: 'column', gap: '12px', alignItems: 'center' }}>
              {loading ? (
                <div style={{ color: '#94A3B8', fontSize: '14px' }}>Loading mutual fund schemes...</div>
              ) : (
                <>
                  <div style={{ color: '#F87171', fontSize: '14px', fontWeight: 600 }}>
                    {loadError || 'No mutual fund scheme selected. Please select a scheme or retry loading.'}
                  </div>
                  <div style={{ display: 'flex', gap: '10px' }}>
                    <button
                      type="button"
                      onClick={loadAllData}
                      style={{ padding: '9px 16px', borderRadius: '10px', background: '#0099FF', border: 'none', color: '#FFFFFF', fontSize: '13px', fontWeight: 700, cursor: 'pointer' }}
                    >
                      Retry Loading Funds
                    </button>
                    <button
                      type="button"
                      onClick={() => setView('all-funds')}
                      style={{ padding: '9px 16px', borderRadius: '10px', background: '#0B1222', border: '1px solid rgba(255,255,255,0.14)', color: '#FFFFFF', fontSize: '13px', fontWeight: 600, cursor: 'pointer' }}
                    >
                      Browse All Funds
                    </button>
                  </div>
                </>
              )}
            </div>
          )}

          {/* STEP 3: SELECT FUND */}
          {wizardStep === 'fund' && activeFund && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div>
                <h2 style={{ margin: 0, fontSize: '20px', fontWeight: 700, color: '#FFFFFF' }}>
                  In which {selectedPlanTier} fund do you want to invest ₹{Number(sipAmount).toLocaleString('en-IN')}?
                </h2>
                <p style={{ margin: '4px 0 0', fontSize: '12px', color: '#94A3B8' }}>
                  CRISP Top Pick matched to your plan • Withdraw anytime
                </p>
              </div>

              {/* Primary Selected Fund Card */}
              <div
                style={{
                  background: '#071426',
                  border: '1.5px solid rgba(0, 213, 255, 0.45)',
                  borderRadius: '16px',
                  padding: '18px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '14px'
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                    <div
                      style={{
                        width: '44px',
                        height: '44px',
                        borderRadius: '12px',
                        background: 'rgba(0, 168, 255, 0.16)',
                        border: '1px solid rgba(0, 213, 255, 0.35)',
                        color: '#00D5FF',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        fontWeight: 800,
                        fontSize: '11px',
                        overflow: 'hidden',
                        flexShrink: 0
                      }}
                    >
                      {(activeFund.amc_code || activeFund.product_name || 'FUND').slice(0, 4).toUpperCase()}
                    </div>
                    <div>
                      <div style={{ fontSize: '17px', fontWeight: 700, color: '#FFFFFF' }}>{activeFund.product_name}</div>
                      <div style={{ fontSize: '12px', color: '#94A3B8' }}>
                        {activeFund.sub_category || activeFund.category} • Min ₹{Number(activeFund.minimum_investment || 100)}
                      </div>
                    </div>
                  </div>

                  {activeFund.badge_text && (
                    <span
                      style={{
                        fontSize: '11px',
                        fontWeight: 700,
                        background: 'rgba(245, 158, 11, 0.18)',
                        color: '#FCD34D',
                        padding: '4px 10px',
                        borderRadius: '999px'
                      }}
                    >
                      🪙 {activeFund.badge_text}
                    </span>
                  )}
                </div>

                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))',
                    gap: '12px',
                    padding: '12px',
                    borderRadius: '12px',
                    background: 'rgba(17, 28, 51, 0.7)'
                  }}
                >
                  <div>
                    <div style={{ fontSize: '11px', color: '#64748B' }}>Last 5Y</div>
                    <div style={{ fontSize: '16px', fontWeight: 700, color: '#10B981' }}>
                      {Number(activeFund.return_5y || 18).toFixed(2)}% p.a
                    </div>
                  </div>
                  <div>
                    <div style={{ fontSize: '11px', color: '#64748B' }}>Since Launch</div>
                    <div style={{ fontSize: '16px', fontWeight: 700, color: '#FFFFFF' }}>
                      {Number(activeFund.return_since_launch || 16).toFixed(2)}% p.a
                    </div>
                  </div>
                  <div>
                    <div style={{ fontSize: '11px', color: '#64748B' }}>Lock-in</div>
                    <div style={{ fontSize: '15px', fontWeight: 700, color: '#FFFFFF' }}>No Lock in</div>
                    <div style={{ fontSize: '10px', color: '#94A3B8' }}>withdraw anytime</div>
                  </div>
                  <div>
                    <div style={{ fontSize: '11px', color: '#64748B' }}>Fund Size</div>
                    <div style={{ fontSize: '15px', fontWeight: 700, color: '#FFFFFF' }}>
                      ₹{Number(activeFund.fund_size_cr || 10000).toLocaleString('en-IN')} Cr
                    </div>
                  </div>
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px' }}>
                  <button
                    type="button"
                    onClick={() => setShowDayModal(true)}
                    style={{
                      flex: '1 1 220px',
                      padding: '13px',
                      borderRadius: '12px',
                      background: 'linear-gradient(135deg, #087BFF 0%, #00A8FF 100%)',
                      boxShadow: '0 4px 16px rgba(0, 168, 255, 0.28)',
                      border: 'none',
                      color: '#FFFFFF',
                      fontSize: '14px',
                      fontWeight: 700,
                      cursor: 'pointer'
                    }}
                  >
                    PROCEED TO INVEST →
                  </button>
                  <button
                    type="button"
                    onClick={() => setFundDetailsModal(activeFund)}
                    style={{
                      padding: '13px 18px',
                      borderRadius: '12px',
                      background: '#0B1B32',
                      border: '1px solid #17385D',
                      color: '#00D5FF',
                      fontSize: '13px',
                      fontWeight: 700,
                      cursor: 'pointer'
                    }}
                  >
                    VIEW MORE DETAILS
                  </button>
                </div>
              </div>

              {/* Other Funds in Tier */}
              {tierFunds.length > 1 && (
                <div>
                  <div style={{ fontSize: '14px', fontWeight: 600, color: '#CBD5E1', marginBottom: '10px' }}>
                    Other {selectedPlanTier} funds
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '10px' }}>
                    {tierFunds
                      .filter((f) => f.id !== activeFund.id)
                      .map((f) => (
                        <div
                          key={f.id}
                          onClick={() => setSelectedFund(f)}
                          style={{
                            background: '#071426',
                            border: '1px solid #17385D',
                            borderRadius: '12px',
                            padding: '14px',
                            cursor: 'pointer',
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center'
                          }}
                        >
                          <div>
                            <div style={{ fontSize: '14px', fontWeight: 700, color: '#FFFFFF' }}>{f.product_name}</div>
                            <div style={{ fontSize: '12px', color: '#00E599', fontWeight: 600, marginTop: '3px' }}>
                              5Y: {Number(f.return_5y || 15).toFixed(2)}% p.a • Min ₹{Number(f.minimum_investment || 100)}
                            </div>
                          </div>
                          <span style={{ fontSize: '12px', color: '#00D5FF', fontWeight: 700 }}>Select</span>
                        </div>
                      ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* STEP 4: SIP DETAILS, 4 INVESTMENT MODES & SCHEDULE */}
          {wizardStep === 'details' && activeFund && (
            <div style={{ maxWidth: '580px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div>
                <span style={{ fontSize: '11px', fontWeight: 700, color: '#38BDF8', textTransform: 'uppercase' }}>
                  Sandbox MF Distributor
                </span>
                <h2 style={{ margin: '4px 0 2px', fontSize: '20px', fontWeight: 700, color: '#FFFFFF' }}>
                  Investment Type &amp; Schedule
                </h2>
                <p style={{ margin: 0, fontSize: '12px', color: '#94A3B8' }}>
                  Choose Weekly, Monthly, Yearly SIP or One-Time Lumpsum • Demo NAV: ₹{Number(activeFund.nav || 45).toFixed(2)}
                </p>
              </div>

              {/* 4 Investment Options */}
              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#CBD5E1', marginBottom: '8px' }}>
                  Select Investment Option
                </label>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: '8px' }}>
                  {[
                    { id: 'weekly', label: 'Weekly SIP' },
                    { id: 'monthly', label: 'Monthly SIP' },
                    { id: 'yearly', label: 'Yearly SIP' },
                    { id: 'lumpsum', label: 'One-Time' }
                  ].map((opt) => {
                    const supportedList = String(activeFund.supported_frequencies || 'weekly,monthly,yearly,lumpsum')
                      .split(',')
                      .map((s) => s.trim().toLowerCase());
                    const supported = supportedList.includes(opt.id);
                    const active = sipFrequency === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        disabled={!supported}
                        onClick={() => setSipFrequency(opt.id)}
                        style={{
                          padding: '10px 8px',
                          borderRadius: '10px',
                          border: active ? '1.5px solid #00D5FF' : '1px solid #17385D',
                          background: !supported ? 'rgba(15,23,42,0.4)' : active ? 'rgba(0,168,255,0.18)' : '#071426',
                          color: !supported ? '#475569' : '#FFFFFF',
                          fontSize: '12.5px',
                          fontWeight: 700,
                          cursor: supported ? 'pointer' : 'not-allowed'
                        }}
                      >
                        {opt.label}
                        {!supported && <div style={{ fontSize: '9px', color: '#64748B' }}>Not supported</div>}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div
                style={{
                  background: '#071426',
                  border: '1px solid #17385D',
                  borderRadius: '14px',
                  padding: '14px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '8px',
                  fontSize: '13px'
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: '#94A3B8' }}>Selected Scheme</span>
                  <span style={{ color: '#FFFFFF', fontWeight: 700 }}>{activeFund.product_name}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: '#94A3B8' }}>Plan &amp; Expense Ratio</span>
                  <span style={{ color: '#38BDF8', fontWeight: 600 }}>
                    {activeFund.plan_option || 'Direct - Growth'} ({Number(activeFund.expense_ratio || 0.72).toFixed(2)}%)
                  </span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: '#94A3B8' }}>Amount</span>
                  <span style={{ color: '#10B981', fontWeight: 800 }}>
                    ₹{Number(sipAmount).toLocaleString('en-IN')} {sipFrequency === 'lumpsum' ? '(One-Time)' : `/ ${sipFrequency}`}
                  </span>
                </div>
              </div>

              {sipFrequency !== 'lumpsum' && (
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px' }}>
                  <div>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#CBD5E1', marginBottom: '6px' }}>
                      Start Date
                    </label>
                    <input
                      type="date"
                      min={todayStr}
                      value={sipStartDate}
                      onChange={(e) => setSipStartDate(e.target.value)}
                      style={{
                        width: '100%',
                        height: '42px',
                        padding: '0 12px',
                        borderRadius: '10px',
                        background: '#0B1222',
                        border: '1px solid rgba(255,255,255,0.14)',
                        color: '#FFFFFF',
                        fontSize: '13px'
                      }}
                    />
                  </div>
                  <div>
                    <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#CBD5E1', marginBottom: '6px' }}>
                      Installments
                    </label>
                    <select
                      value={sipDurationMonths}
                      onChange={(e) => setSipDurationMonths(Number(e.target.value))}
                      style={{
                        width: '100%',
                        height: '42px',
                        padding: '0 12px',
                        borderRadius: '10px',
                        background: '#0B1222',
                        border: '1px solid rgba(255,255,255,0.14)',
                        color: '#FFFFFF',
                        fontSize: '13px'
                      }}
                    >
                      <option value={12}>12 Installments</option>
                      <option value={24}>24 Installments</option>
                      <option value={36}>36 Installments</option>
                      <option value={60}>60 Installments</option>
                    </select>
                  </div>
                </div>
              )}

              <div
                style={{
                  background: 'rgba(56, 189, 248, 0.08)',
                  border: '1px solid rgba(56, 189, 248, 0.25)',
                  borderRadius: '10px',
                  padding: '10px 12px',
                  fontSize: '11.5px',
                  color: '#BAE6FD'
                }}
              >
                Mutual fund investments are market-linked and returns are not guaranteed. Sandbox Mode simulates BSE StAR MF order &amp; allotment without real money movement.
              </div>

              <button
                type="button"
                onClick={() => {
                  const kycOk = String(investmentAccount?.kyc_status || '').toUpperCase() === 'VERIFIED' && Boolean(investmentAccount?.otp_verified);
                  setWizardStep(kycOk ? 'confirm' : 'pan');
                }}
                style={{
                  padding: '13px',
                  borderRadius: '12px',
                  background: 'linear-gradient(135deg, #087BFF, #00A8FF)',
                  border: 'none',
                  color: '#FFFFFF',
                  fontSize: '14px',
                  fontWeight: 700,
                  cursor: 'pointer'
                }}
              >
                Proceed to {String(investmentAccount?.kyc_status || '').toUpperCase() === 'VERIFIED' && investmentAccount?.otp_verified ? 'Investment Summary' : 'Account Creation'} →
              </button>
            </div>
          )}

          {/* STEP 6: ACCOUNT CREATION (PAN + CONSENT + CONFIRM POPUP) */}
          {wizardStep === 'pan' && (
            <form onSubmit={handleSavePan} style={{ maxWidth: '500px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div>
                <span style={{ fontSize: '11px', fontWeight: 700, color: '#00D5FF', textTransform: 'uppercase' }}>
                  Step 6 of 12 • Account Creation (Demo KYC)
                </span>
                <h2 style={{ margin: '6px 0 4px', fontSize: '21px', fontWeight: 700, color: '#FFFFFF' }}>
                  Let&apos;s set up your investment account
                </h2>
                <p style={{ margin: 0, fontSize: '13px', color: '#94A3B8' }}>
                  It&apos;s free and completely digital • SEBI / KRA Demo Flow
                </p>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#CBD5E1', marginBottom: '6px' }}>
                  Enter your PAN *
                </label>
                <input
                  type="text"
                  maxLength={10}
                  value={panInput}
                  onChange={(e) => setPanInput(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
                  placeholder="e.g. ABCDE1234F"
                  style={{
                    width: '100%',
                    height: '46px',
                    padding: '0 14px',
                    borderRadius: '12px',
                    background: '#050D1B',
                    border: '1px solid rgba(0, 213, 255, 0.3)',
                    color: '#FFFFFF',
                    fontSize: '16px',
                    fontWeight: 700,
                    letterSpacing: '0.1em'
                  }}
                />
                <div style={{ fontSize: '11px', color: '#64748B', marginTop: '5px' }}>
                  PAN format: 5 uppercase letters, 4 digits, 1 uppercase letter
                </div>
              </div>

              <label style={{ display: 'flex', alignItems: 'flex-start', gap: '10px', fontSize: '12px', color: '#CBD5E1', cursor: 'pointer', background: 'rgba(11, 27, 50, 0.7)', padding: '12px', borderRadius: '10px', border: '1px solid rgba(255,255,255,0.08)' }}>
                <input
                  type="checkbox"
                  checked={panConsent}
                  onChange={(e) => setPanConsent(e.target.checked)}
                  style={{ marginTop: '2px', accentColor: '#00D5FF' }}
                />
                <span>
                  I authorize ApnaPay Wealth (Demo) to check &amp; verify my PAN KYC status with KRA/CERSAI and create my mutual fund investment account.
                </span>
              </label>

              {panError && <div style={{ color: '#F87171', fontSize: '12px', fontWeight: 600 }}>{panError}</div>}

              <button
                type="submit"
                disabled={submitting}
                style={{
                  padding: '13px',
                  borderRadius: '12px',
                  background: 'linear-gradient(135deg, #087BFF, #00A8FF)',
                  border: 'none',
                  color: '#FFFFFF',
                  fontSize: '14px',
                  fontWeight: 700,
                  cursor: 'pointer'
                }}
              >
                {submitting ? 'Verifying PAN...' : 'Continue →'}
              </button>
            </form>
          )}

          {/* STEP 7: ADDITIONAL PERSONAL DETAILS */}
          {wizardStep === 'additional_details' && (
            <form onSubmit={handleSaveAdditionalDetails} style={{ maxWidth: '580px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '14px' }}>
              <div>
                <span style={{ fontSize: '11px', fontWeight: 700, color: '#00D5FF', textTransform: 'uppercase' }}>
                  Step 7 of 12 • Additional Personal Details
                </span>
                <h2 style={{ margin: '4px 0 2px', fontSize: '20px', fontWeight: 700, color: '#FFFFFF' }}>
                  Complete Your Investor Profile
                </h2>
                <p style={{ margin: 0, fontSize: '12px', color: '#94A3B8' }}>
                  Verified PAN: <strong style={{ color: '#38BDF8' }}>{panInput || investmentAccount?.pan_number}</strong>
                </p>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '12px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#CBD5E1', marginBottom: '4px' }}>
                    Applicant Type *
                  </label>
                  <div style={{ display: 'flex', gap: '8px' }}>
                    {['Self', 'Other'].map((tp) => (
                      <button
                        key={tp}
                        type="button"
                        onClick={() => setApplicantType(tp)}
                        style={{
                          flex: 1,
                          height: '40px',
                          borderRadius: '10px',
                          border: applicantType === tp ? '1.5px solid #00D5FF' : '1px solid rgba(255,255,255,0.14)',
                          background: applicantType === tp ? 'rgba(0, 213, 255, 0.14)' : '#050D1B',
                          color: '#FFFFFF',
                          fontWeight: 600,
                          fontSize: '13px',
                          cursor: 'pointer'
                        }}
                      >
                        {tp}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#CBD5E1', marginBottom: '4px' }}>
                    Name as on PAN Card *
                  </label>
                  <input
                    type="text"
                    value={investorName}
                    onChange={(e) => setInvestorName(e.target.value)}
                    placeholder="Full name as per PAN"
                    style={{ width: '100%', height: '40px', padding: '0 12px', borderRadius: '10px', background: '#050D1B', border: '1px solid rgba(255,255,255,0.14)', color: '#FFFFFF', fontSize: '13px' }}
                  />
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#CBD5E1', marginBottom: '4px' }}>
                    Email Address *
                  </label>
                  <input
                    type="email"
                    value={kycEmail}
                    onChange={(e) => setKycEmail(e.target.value)}
                    placeholder="investor@email.com"
                    style={{ width: '100%', height: '40px', padding: '0 12px', borderRadius: '10px', background: '#050D1B', border: '1px solid rgba(255,255,255,0.14)', color: '#FFFFFF', fontSize: '13px' }}
                  />
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#CBD5E1', marginBottom: '4px' }}>
                    Date of Birth *
                  </label>
                  <input
                    type="date"
                    value={investorDob}
                    onChange={(e) => setInvestorDob(e.target.value)}
                    style={{ width: '100%', height: '40px', padding: '0 12px', borderRadius: '10px', background: '#050D1B', border: '1px solid rgba(255,255,255,0.14)', color: '#FFFFFF', fontSize: '13px' }}
                  />
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#CBD5E1', marginBottom: '4px' }}>
                    Gender *
                  </label>
                  <div style={{ display: 'flex', gap: '6px' }}>
                    {['Male', 'Female', 'Other'].map((g) => (
                      <button
                        key={g}
                        type="button"
                        onClick={() => setKycGender(g)}
                        style={{
                          flex: 1,
                          height: '40px',
                          borderRadius: '10px',
                          border: kycGender === g ? '1.5px solid #00D5FF' : '1px solid rgba(255,255,255,0.14)',
                          background: kycGender === g ? 'rgba(0, 213, 255, 0.14)' : '#050D1B',
                          color: '#FFFFFF',
                          fontWeight: 600,
                          fontSize: '12px',
                          cursor: 'pointer'
                        }}
                      >
                        {g}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#CBD5E1', marginBottom: '4px' }}>
                    Father&apos;s Full Name *
                  </label>
                  <input
                    type="text"
                    value={fatherName}
                    onChange={(e) => setFatherName(e.target.value)}
                    placeholder="Enter Father's Name"
                    style={{ width: '100%', height: '40px', padding: '0 12px', borderRadius: '10px', background: '#050D1B', border: '1px solid rgba(255,255,255,0.14)', color: '#FFFFFF', fontSize: '13px' }}
                  />
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#CBD5E1', marginBottom: '4px' }}>
                    Annual Income *
                  </label>
                  <select
                    value={annualIncome}
                    onChange={(e) => setAnnualIncome(e.target.value)}
                    style={{ width: '100%', height: '40px', padding: '0 12px', borderRadius: '10px', background: '#050D1B', border: '1px solid rgba(255,255,255,0.14)', color: '#FFFFFF', fontSize: '13px' }}
                  >
                    {ANNUAL_INCOME_SLABS.map((slab) => (
                      <option key={slab} value={slab}>{slab}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#CBD5E1', marginBottom: '4px' }}>
                    Marital Status *
                  </label>
                  <div style={{ display: 'flex', gap: '6px' }}>
                    {['MARRIED', 'UNMARRIED', 'OTHERS'].map((ms) => (
                      <button
                        key={ms}
                        type="button"
                        onClick={() => setMaritalStatus(ms)}
                        style={{
                          flex: 1,
                          height: '40px',
                          borderRadius: '10px',
                          border: maritalStatus === ms ? '1.5px solid #00D5FF' : '1px solid rgba(255,255,255,0.14)',
                          background: maritalStatus === ms ? 'rgba(0, 213, 255, 0.14)' : '#050D1B',
                          color: '#FFFFFF',
                          fontWeight: 600,
                          fontSize: '11px',
                          cursor: 'pointer'
                        }}
                      >
                        {ms}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', background: 'rgba(11, 27, 50, 0.6)', padding: '12px', borderRadius: '12px', border: '1px solid rgba(255,255,255,0.08)' }}>
                <label style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', fontSize: '12px', color: '#CBD5E1', cursor: 'pointer' }}>
                  <input type="checkbox" checked={pepDeclared} onChange={(e) => setPepDeclared(e.target.checked)} style={{ marginTop: '2px', accentColor: '#00D5FF' }} />
                  <span>I am not a Politically Exposed Person (PEP) or related to one.</span>
                </label>
                <label style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', fontSize: '12px', color: '#CBD5E1', cursor: 'pointer' }}>
                  <input type="checkbox" checked={fatcaDeclared} onChange={(e) => setFatcaDeclared(e.target.checked)} style={{ marginTop: '2px', accentColor: '#00D5FF' }} />
                  <span>I am an Indian Resident &amp; tax resident of India only (FATCA / CRS).</span>
                </label>
                <label style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', fontSize: '12px', color: '#CBD5E1', cursor: 'pointer' }}>
                  <input type="checkbox" checked={mobileDeclared} onChange={(e) => setMobileDeclared(e.target.checked)} style={{ marginTop: '2px', accentColor: '#00D5FF' }} />
                  <span>This registered mobile number &amp; email belong strictly to me.</span>
                </label>
              </div>

              {detailsError && <div style={{ color: '#F87171', fontSize: '12px', fontWeight: 600 }}>{detailsError}</div>}

              <button
                type="submit"
                disabled={submitting}
                style={{
                  padding: '13px',
                  borderRadius: '12px',
                  background: 'linear-gradient(135deg, #087BFF, #00A8FF)',
                  border: 'none',
                  color: '#FFFFFF',
                  fontSize: '14px',
                  fontWeight: 700,
                  cursor: 'pointer'
                }}
              >
                {submitting ? 'Saving Details...' : 'PROCEED TO ADD NOMINEE →'}
              </button>
            </form>
          )}

          {/* STEP 8: NOMINEE DETAILS (LATER VS NOW + UP TO 3 NOMINEES) */}
          {wizardStep === 'nominee' && (
            <div style={{ maxWidth: '580px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div>
                <span style={{ fontSize: '11px', fontWeight: 700, color: '#00D5FF', textTransform: 'uppercase' }}>
                  Step 8 of 12 • Nominee Details
                </span>
                <h2 style={{ margin: '4px 0 2px', fontSize: '20px', fontWeight: 700, color: '#FFFFFF' }}>
                  Add Nominee for Your Investments
                </h2>
                <p style={{ margin: 0, fontSize: '12px', color: '#94A3B8' }}>
                  Add up to 3 nominees (totaling 100%) or skip and add later anytime
                </p>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <button
                  type="button"
                  onClick={() => setNomineeMode('now')}
                  style={{
                    padding: '12px',
                    borderRadius: '12px',
                    border: nomineeMode === 'now' ? '1.5px solid #00D5FF' : '1px solid rgba(255,255,255,0.12)',
                    background: nomineeMode === 'now' ? 'rgba(0, 213, 255, 0.14)' : '#050D1B',
                    color: '#FFFFFF',
                    textAlign: 'left',
                    cursor: 'pointer'
                  }}
                >
                  <div style={{ fontSize: '13px', fontWeight: 700 }}>Add nominee now</div>
                  <div style={{ fontSize: '11px', color: '#94A3B8', marginTop: '2px' }}>Recommended by SEBI</div>
                </button>
                <button
                  type="button"
                  onClick={() => setNomineeMode('later')}
                  style={{
                    padding: '12px',
                    borderRadius: '12px',
                    border: nomineeMode === 'later' ? '1.5px solid #00D5FF' : '1px solid rgba(255,255,255,0.12)',
                    background: nomineeMode === 'later' ? 'rgba(0, 213, 255, 0.14)' : '#050D1B',
                    color: '#FFFFFF',
                    textAlign: 'left',
                    cursor: 'pointer'
                  }}
                >
                  <div style={{ fontSize: '13px', fontWeight: 700 }}>Add nominee later</div>
                  <div style={{ fontSize: '11px', color: '#94A3B8', marginTop: '2px' }}>Opt-out / complete later</div>
                </button>
              </div>

              {nomineeMode === 'now' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                  {nomineesList.map((nom, idx) => (
                    <div
                      key={idx}
                      style={{
                        background: '#050D1B',
                        border: '1px solid rgba(255,255,255,0.1)',
                        borderRadius: '14px',
                        padding: '14px',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '10px'
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span style={{ fontSize: '13px', fontWeight: 700, color: '#38BDF8' }}>Nominee #{idx + 1}</span>
                        {nomineesList.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setNomineesList((prev) => prev.filter((_, i) => i !== idx))}
                            style={{ background: 'none', border: 'none', color: '#F87171', fontSize: '12px', cursor: 'pointer', fontWeight: 600 }}
                          >
                            Remove
                          </button>
                        )}
                      </div>

                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '10px' }}>
                        <div>
                          <label style={{ display: 'block', fontSize: '11px', color: '#94A3B8', marginBottom: '4px' }}>Full Name *</label>
                          <input
                            type="text"
                            value={nom.name}
                            onChange={(e) =>
                              setNomineesList((prev) =>
                                prev.map((item, i) => (i === idx ? { ...item, name: e.target.value } : item))
                              )
                            }
                            placeholder="Nominee Full Name"
                            style={{ width: '100%', height: '38px', padding: '0 10px', borderRadius: '8px', background: '#0B1B32', border: '1px solid rgba(255,255,255,0.12)', color: '#FFFFFF', fontSize: '13px' }}
                          />
                        </div>
                        <div>
                          <label style={{ display: 'block', fontSize: '11px', color: '#94A3B8', marginBottom: '4px' }}>Relation *</label>
                          <select
                            value={nom.relation}
                            onChange={(e) =>
                              setNomineesList((prev) =>
                                prev.map((item, i) => (i === idx ? { ...item, relation: e.target.value } : item))
                              )
                            }
                            style={{ width: '100%', height: '38px', padding: '0 10px', borderRadius: '8px', background: '#0B1B32', border: '1px solid rgba(255,255,255,0.12)', color: '#FFFFFF', fontSize: '13px' }}
                          >
                            {['Mother', 'Father', 'Spouse', 'Son', 'Daughter', 'Brother', 'Sister'].map((rel) => (
                              <option key={rel} value={rel}>{rel}</option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label style={{ display: 'block', fontSize: '11px', color: '#94A3B8', marginBottom: '4px' }}>Age Group *</label>
                          <select
                            value={nom.age_group}
                            onChange={(e) =>
                              setNomineesList((prev) =>
                                prev.map((item, i) => (i === idx ? { ...item, age_group: e.target.value } : item))
                              )
                            }
                            style={{ width: '100%', height: '38px', padding: '0 10px', borderRadius: '8px', background: '#0B1B32', border: '1px solid rgba(255,255,255,0.12)', color: '#FFFFFF', fontSize: '13px' }}
                          >
                            <option value="over_18">Over 18 Years</option>
                            <option value="under_18">Under 18 Years (Minor)</option>
                          </select>
                        </div>
                        <div>
                          <label style={{ display: 'block', fontSize: '11px', color: '#94A3B8', marginBottom: '4px' }}>Allocation % *</label>
                          <input
                            type="number"
                            min={1}
                            max={100}
                            value={nom.percentage}
                            onChange={(e) =>
                              setNomineesList((prev) =>
                                prev.map((item, i) => (i === idx ? { ...item, percentage: Number(e.target.value) } : item))
                              )
                            }
                            style={{ width: '100%', height: '38px', padding: '0 10px', borderRadius: '8px', background: '#0B1B32', border: '1px solid rgba(255,255,255,0.12)', color: '#FFFFFF', fontSize: '13px' }}
                          />
                        </div>
                      </div>

                      {nom.age_group === 'under_18' && (
                        <div>
                          <label style={{ display: 'block', fontSize: '11px', color: '#94A3B8', marginBottom: '4px' }}>Guardian Full Name *</label>
                          <input
                            type="text"
                            value={nom.guardian_name || ''}
                            onChange={(e) =>
                              setNomineesList((prev) =>
                                prev.map((item, i) => (i === idx ? { ...item, guardian_name: e.target.value } : item))
                              )
                            }
                            placeholder="Legal Guardian Name"
                            style={{ width: '100%', height: '38px', padding: '0 10px', borderRadius: '8px', background: '#0B1B32', border: '1px solid rgba(255,255,255,0.12)', color: '#FFFFFF', fontSize: '13px' }}
                          />
                        </div>
                      )}
                    </div>
                  ))}

                  {nomineesList.length < 3 && (
                    <button
                      type="button"
                      onClick={() =>
                        setNomineesList((prev) => [
                          ...prev,
                          { name: '', relation: 'Father', age_group: 'over_18', guardian_name: '', percentage: 0 }
                        ])
                      }
                      style={{
                        alignSelf: 'flex-start',
                        padding: '8px 14px',
                        borderRadius: '9px',
                        background: 'rgba(0, 213, 255, 0.1)',
                        border: '1px solid rgba(0, 213, 255, 0.3)',
                        color: '#38BDF8',
                        fontSize: '12px',
                        fontWeight: 700,
                        cursor: 'pointer'
                      }}
                    >
                      + Add Another Nominee ({nomineesList.length}/3)
                    </button>
                  )}
                </div>
              )}

              {nomineeError && <div style={{ color: '#F87171', fontSize: '12px', fontWeight: 600 }}>{nomineeError}</div>}

              <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => handleSaveNominees('later')}
                  style={{
                    flex: '1 1 140px',
                    padding: '12px',
                    borderRadius: '12px',
                    background: '#050D1B',
                    border: '1px solid rgba(255,255,255,0.14)',
                    color: '#CBD5E1',
                    fontSize: '13px',
                    fontWeight: 700,
                    cursor: 'pointer'
                  }}
                >
                  SKIP FOR NOW
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => handleSaveNominees(nomineeMode)}
                  style={{
                    flex: '2 1 200px',
                    padding: '12px',
                    borderRadius: '12px',
                    background: 'linear-gradient(135deg, #087BFF, #00A8FF)',
                    border: 'none',
                    color: '#FFFFFF',
                    fontSize: '14px',
                    fontWeight: 700,
                    cursor: 'pointer'
                  }}
                >
                  {submitting ? 'Saving...' : 'SAVE & CONTINUE →'}
                </button>
              </div>
            </div>
          )}

          {/* STEP 9: SECURITY VERIFICATION (BACKEND OTP WITH COOLDOWN) */}
          {wizardStep === 'otp' && (
            <form onSubmit={handleVerifyKycOtp} style={{ maxWidth: '460px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div>
                <span style={{ fontSize: '11px', fontWeight: 700, color: '#00D5FF', textTransform: 'uppercase' }}>
                  Step 9 of 12 • Security Verification
                </span>
                <h2 style={{ margin: '4px 0 4px', fontSize: '20px', fontWeight: 700, color: '#FFFFFF' }}>
                  Verify Your Mobile Number
                </h2>
                <p style={{ margin: 0, fontSize: '13px', color: '#94A3B8' }}>
                  Enter the 6-digit security verification OTP sent to <strong style={{ color: '#FFFFFF' }}>{otpMaskedPhone || 'your registered mobile'}</strong>
                </p>
              </div>

              {demoOtpNotice && (
                <div
                  style={{
                    background: 'rgba(0, 213, 255, 0.1)',
                    border: '1px dashed rgba(0, 213, 255, 0.45)',
                    borderRadius: '12px',
                    padding: '12px 14px',
                    fontSize: '12.5px',
                    color: '#BAE6FD',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '10px'
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 700, color: '#00D5FF' }}>Sandbox / Demo Mode OTP Notice</div>
                    <div>Use OTP <strong style={{ color: '#FFFFFF', fontSize: '15px', letterSpacing: '0.1em' }}>{demoOtpNotice}</strong> to verify KYC.</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setOtpCode(demoOtpNotice)}
                    style={{
                      padding: '6px 10px',
                      borderRadius: '8px',
                      background: 'rgba(0, 213, 255, 0.2)',
                      border: '1px solid #00D5FF',
                      color: '#FFFFFF',
                      fontSize: '11px',
                      fontWeight: 700,
                      cursor: 'pointer'
                    }}
                  >
                    Auto-Fill
                  </button>
                </div>
              )}

              <div>
                <label style={{ display: 'block', fontSize: '12px', fontWeight: 600, color: '#CBD5E1', marginBottom: '6px' }}>
                  6-Digit Security OTP *
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="• • • • • •"
                  style={{
                    width: '100%',
                    height: '48px',
                    padding: '0 14px',
                    borderRadius: '12px',
                    background: '#050D1B',
                    border: '1px solid rgba(0, 213, 255, 0.3)',
                    color: '#FFFFFF',
                    fontSize: '20px',
                    fontWeight: 700,
                    letterSpacing: '0.35em',
                    textAlign: 'center'
                  }}
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '12px' }}>
                <span style={{ color: '#94A3B8' }}>
                  {otpCooldown > 0 ? `Resend OTP in ${otpCooldown}s` : "Didn't receive the OTP?"}
                </span>
                <button
                  type="button"
                  disabled={otpCooldown > 0}
                  onClick={handleSendKycOtp}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: otpCooldown > 0 ? '#475569' : '#00D5FF',
                    fontWeight: 700,
                    cursor: otpCooldown > 0 ? 'not-allowed' : 'pointer'
                  }}
                >
                  {otpCooldown > 0 ? `Wait ${otpCooldown}s` : 'Resend OTP'}
                </button>
              </div>

              {otpError && <div style={{ color: '#F87171', fontSize: '12px', fontWeight: 600 }}>{otpError}</div>}

              <button
                type="submit"
                disabled={submitting}
                style={{
                  padding: '13px',
                  borderRadius: '12px',
                  background: 'linear-gradient(135deg, #00E599, #059669)',
                  border: 'none',
                  color: '#050D1B',
                  fontSize: '14px',
                  fontWeight: 800,
                  cursor: 'pointer'
                }}
              >
                {submitting ? 'Verifying OTP...' : 'Verify & Submit KYC →'}
              </button>
            </form>
          )}

          {/* STEP 10: SIP INVESTMENT CONFIRMATION SUMMARY */}
          {wizardStep === 'confirm' && activeFund && (
            <div style={{ maxWidth: '540px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                <div>
                  <span style={{ fontSize: '11px', fontWeight: 700, color: '#00D5FF', textTransform: 'uppercase' }}>
                    Step 10 of 12 • Investment Summary
                  </span>
                  <h2 style={{ margin: '4px 0 0', fontSize: '20px', fontWeight: 700, color: '#FFFFFF' }}>
                    Confirm Your SIP Details
                  </h2>
                </div>
                <span style={{ fontSize: '11px', fontWeight: 700, padding: '4px 10px', borderRadius: '999px', background: 'rgba(0, 213, 255, 0.14)', color: '#00D5FF', border: '1px solid rgba(0, 213, 255, 0.35)' }}>
                  DEMO SANDBOX
                </span>
              </div>

              <div
                style={{
                  background: '#050D1B',
                  border: '1px solid rgba(0, 168, 255, 0.25)',
                  borderRadius: '14px',
                  padding: '16px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '10px',
                  fontSize: '13px'
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: '10px' }}>
                  <span style={{ color: '#94A3B8' }}>Mutual Fund</span>
                  <span style={{ color: '#FFFFFF', fontWeight: 700, textAlign: 'right' }}>{activeFund.product_name}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: '#94A3B8' }}>AMC / Provider</span>
                  <span style={{ color: '#CBD5E1', fontWeight: 600 }}>{activeFund.provider_name}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: '#94A3B8' }}>SIP Amount</span>
                  <span style={{ color: '#00E599', fontWeight: 800, fontSize: '15px' }}>₹{Number(sipAmount).toLocaleString('en-IN')}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: '#94A3B8' }}>Frequency</span>
                  <span style={{ color: '#FFFFFF', fontWeight: 600, textTransform: 'capitalize' }}>{sipFrequency}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: '#94A3B8' }}>Selected SIP Date</span>
                  <span style={{ color: '#FFFFFF', fontWeight: 600 }}>{sipDay}th of every month</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: '#94A3B8' }}>First / Start Payment Date</span>
                  <span style={{ color: '#38BDF8', fontWeight: 600 }}>{sipStartDate}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: '#94A3B8' }}>KYC &amp; PAN</span>
                  <span style={{ color: '#00E599', fontWeight: 700 }}>
                    {investmentAccount?.pan_number || panInput} (Verified ✓)
                  </span>
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '12px' }}>
                <button
                  type="button"
                  onClick={() => setWizardStep('details')}
                  style={{ background: 'none', border: 'none', color: '#38BDF8', fontWeight: 600, cursor: 'pointer', padding: 0 }}
                >
                  Change Frequency / Date
                </button>
                <button
                  type="button"
                  onClick={() => setWizardStep('pan')}
                  style={{ background: 'none', border: 'none', color: '#94A3B8', fontWeight: 600, cursor: 'pointer', padding: 0 }}
                >
                  Update KYC / Nominee
                </button>
              </div>

              <button
                type="button"
                onClick={() => setWizardStep('autopay')}
                style={{
                  padding: '13px',
                  borderRadius: '12px',
                  background: 'linear-gradient(135deg, #087BFF, #00A8FF)',
                  border: 'none',
                  color: '#FFFFFF',
                  fontSize: '14px',
                  fontWeight: 700,
                  cursor: 'pointer'
                }}
              >
                Proceed to Demo AutoPay Setup →
              </button>
            </div>
          )}

          {/* STEP 11: DEMO UPI AUTOPAY MANDATE & PAYMENT SETUP */}
          {wizardStep === 'autopay' && activeFund && (
            <form onSubmit={handleExecuteSip} style={{ maxWidth: '540px', margin: '0 auto', display: 'flex', flexDirection: 'column', gap: '16px' }}>
              <div>
                <span style={{ fontSize: '11px', fontWeight: 700, color: '#00D5FF', textTransform: 'uppercase' }}>
                  Step 11 of 12 • AutoPay Mandate Setup (Demo Mode)
                </span>
                <h2 style={{ margin: '4px 0 4px', fontSize: '20px', fontWeight: 700, color: '#FFFFFF' }}>
                  Set Up SIP AutoPay Mandate
                </h2>
                <p style={{ margin: 0, fontSize: '12px', color: '#94A3B8' }}>
                  Simulated UPI AutoPay mandate — no real bank debit or live AMC order
                </p>
              </div>

              <div style={{ background: 'rgba(245, 158, 11, 0.12)', border: '1px solid rgba(245, 158, 11, 0.35)', borderRadius: '12px', padding: '11px 14px', fontSize: '12px', color: '#FDE68A', lineHeight: 1.45 }}>
                <strong>Demo Simulation Active:</strong> This payment &amp; AutoPay setup runs in Sandbox Mode. No real money is deducted from your ApnaPay Wallet or Bank Account.
              </div>

              {/* AutoPay Schedule Card */}
              <div style={{ background: '#050D1B', border: '1px solid rgba(255,255,255,0.08)', borderRadius: '12px', padding: '14px', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', fontSize: '13px' }}>
                <div>
                  <div style={{ fontSize: '11px', color: '#64748B' }}>SIP Amount</div>
                  <div style={{ fontWeight: 800, color: '#00E599', fontSize: '16px' }}>₹{Number(sipAmount).toLocaleString('en-IN')}</div>
                </div>
                <div>
                  <div style={{ fontSize: '11px', color: '#64748B' }}>Frequency &amp; Date</div>
                  <div style={{ fontWeight: 700, color: '#FFFFFF' }}>{sipFrequency} • Every {sipDay}th</div>
                </div>
                <div>
                  <div style={{ fontSize: '11px', color: '#64748B' }}>Next Payment Date</div>
                  <div style={{ fontWeight: 600, color: '#38BDF8' }}>{sipStartDate}</div>
                </div>
                <div>
                  <div style={{ fontSize: '11px', color: '#64748B' }}>Mandate Limit</div>
                  <div style={{ fontWeight: 600, color: '#FFFFFF' }}>₹{Number(sipAmount).toLocaleString('en-IN')} (Demo)</div>
                </div>
              </div>

              {/* Payment Source Selection */}
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <label style={{ fontSize: '12px', fontWeight: 600, color: '#CBD5E1' }}>Select Demo Payment Method</label>
                {[
                  { id: 'upi_autopay', title: 'Demo UPI AutoPay Mandate', sub: 'Simulated @apnapay UPI handle (Zero real debit)' },
                  { id: 'bank_mandate', title: 'Demo Bank Account e-Mandate', sub: 'Simulated bank AutoPay registration' }
                ].map((ch) => (
                  <label
                    key={ch.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '12px',
                      borderRadius: '11px',
                      background: '#050D1B',
                      border: demoAutoPayChannel === ch.id ? '1.5px solid #00D5FF' : '1px solid rgba(255,255,255,0.1)',
                      cursor: 'pointer'
                    }}
                  >
                    <div>
                      <div style={{ fontSize: '13px', fontWeight: 700, color: '#FFFFFF' }}>{ch.title}</div>
                      <div style={{ fontSize: '11px', color: '#94A3B8' }}>{ch.sub}</div>
                    </div>
                    <input
                      type="radio"
                      name="demoChannel"
                      checked={demoAutoPayChannel === ch.id}
                      onChange={() => setDemoAutoPayChannel(ch.id)}
                    />
                  </label>
                ))}
              </div>

              {/* Demo Outcome Selector for thorough verification of Success/Pending/Failed states */}
              <div>
                <label style={{ display: 'block', fontSize: '11.5px', fontWeight: 600, color: '#94A3B8', marginBottom: '6px' }}>
                  Simulate Mandate Outcome (Demo Testing Control)
                </label>
                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                  {[
                    { id: 'success', label: 'Success (Active)', color: '#00E599' },
                    { id: 'pending', label: 'Pending Mandate', color: '#FBBF24' },
                    { id: 'failed', label: 'Failed Simulation', color: '#F87171' }
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setDemoOutcome(opt.id)}
                      style={{
                        flex: '1 1 110px',
                        padding: '8px 10px',
                        borderRadius: '9px',
                        border: demoOutcome === opt.id ? `1.5px solid ${opt.color}` : '1px solid rgba(255,255,255,0.1)',
                        background: demoOutcome === opt.id ? 'rgba(255,255,255,0.06)' : '#050D1B',
                        color: demoOutcome === opt.id ? opt.color : '#94A3B8',
                        fontSize: '12px',
                        fontWeight: 700,
                        cursor: 'pointer'
                      }}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {pinError && <div style={{ color: '#F87171', fontSize: '12px', fontWeight: 600 }}>{pinError}</div>}

              <button
                type="submit"
                disabled={submitting}
                style={{
                  padding: '14px',
                  borderRadius: '12px',
                  background: 'linear-gradient(135deg, #00E599, #059669)',
                  border: 'none',
                  color: '#050D1B',
                  fontSize: '14px',
                  fontWeight: 800,
                  cursor: submitting ? 'not-allowed' : 'pointer'
                }}
              >
                {submitting ? 'Setting up AutoPay...' : `Invest ₹${Number(sipAmount).toLocaleString('en-IN')} & Start SIP (Demo)`}
              </button>
            </form>
          )}

          {/* STEP 12A: PROCESSING TRANSITION */}
          {wizardStep === 'processing' && (
            <div style={{ padding: '48px 16px', textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '14px' }}>
              <div
                style={{
                  width: '60px',
                  height: '60px',
                  borderRadius: '50%',
                  background: 'rgba(0, 213, 255, 0.14)',
                  border: '2px solid #00D5FF',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: '#00D5FF'
                }}
              >
                <RefreshCw size={28} />
              </div>
              <h3 style={{ margin: 0, fontSize: '20px', fontWeight: 800, color: '#FFFFFF' }}>
                Connecting Securely...
              </h3>
              <p style={{ margin: 0, fontSize: '13px', color: '#94A3B8', maxWidth: '380px' }}>
                Processing your simulated payment &amp; registering Demo UPI AutoPay Mandate for {activeFund?.product_name}.
              </p>
            </div>
          )}

          {/* STEP 12B: FINAL CONFIRMATION RESULT (SUCCESS / PENDING / FAILED) */}
          {wizardStep === 'result' && sipReceipt && (
            <div style={{ maxWidth: '500px', margin: '0 auto', textAlign: 'center', display: 'flex', flexDirection: 'column', gap: '16px', alignItems: 'center' }}>
              <div
                style={{
                  width: '66px',
                  height: '66px',
                  borderRadius: '50%',
                  background: sipReceipt.status === 'failed'
                    ? 'rgba(239, 68, 68, 0.16)'
                    : sipReceipt.status === 'pending'
                      ? 'rgba(245, 158, 11, 0.16)'
                      : 'rgba(0, 229, 153, 0.16)',
                  border: `1.5px solid ${sipReceipt.status === 'failed' ? '#EF4444' : sipReceipt.status === 'pending' ? '#FBBF24' : '#00E599'}`,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  color: sipReceipt.status === 'failed' ? '#EF4444' : sipReceipt.status === 'pending' ? '#FBBF24' : '#00E599'
                }}
              >
                {sipReceipt.status === 'failed' ? <XCircle size={34} /> : sipReceipt.status === 'pending' ? <Clock size={34} /> : <CheckCircle2 size={34} />}
              </div>

              <div>
                <span style={{ fontSize: '11px', fontWeight: 700, padding: '3px 10px', borderRadius: '999px', background: 'rgba(0, 213, 255, 0.14)', color: '#00D5FF' }}>
                  DEMO / SANDBOX ORDER
                </span>
                <h2 style={{ margin: '8px 0 4px', fontSize: '22px', fontWeight: 800, color: '#FFFFFF' }}>
                  {sipReceipt.status === 'failed'
                    ? 'Demo SIP Payment Failed'
                    : sipReceipt.status === 'pending'
                      ? 'Demo SIP Mandate Pending'
                      : 'SIP Started Successfully!'}
                </h2>
                <p style={{ margin: 0, fontSize: '13px', color: '#94A3B8' }}>
                  {sipReceipt.status === 'failed'
                    ? 'Simulated Demo AutoPay authorization failed. You can retry safely.'
                    : sipReceipt.status === 'pending'
                      ? 'Awaiting Demo AutoPay approval. Order saved with Pending status.'
                      : 'First simulated installment recorded & Demo AutoPay mandate active.'}
                </p>
              </div>

              <div
                style={{
                  width: '100%',
                  background: '#050D1B',
                  border: '1px solid rgba(255,255,255,0.08)',
                  borderRadius: '14px',
                  padding: '16px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '10px',
                  fontSize: '13px',
                  textAlign: 'left'
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: '10px' }}>
                  <span style={{ color: '#94A3B8' }}>Fund Name</span>
                  <span style={{ color: '#FFFFFF', fontWeight: 700, textAlign: 'right' }}>{sipReceipt.product_name}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: '#94A3B8' }}>SIP Amount &amp; Frequency</span>
                  <span style={{ color: '#00E599', fontWeight: 800 }}>
                    ₹{Number(sipReceipt.installment_amount).toLocaleString('en-IN')} / {sipReceipt.frequency}
                  </span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: '#94A3B8' }}>SIP Debit Day</span>
                  <span style={{ color: '#FFFFFF', fontWeight: 600 }}>{sipReceipt.sip_day || sipDay}th of every month</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ color: '#94A3B8' }}>Next Payment Date</span>
                  <span style={{ color: '#FFFFFF', fontWeight: 600 }}>{sipReceipt.next_due_date ? String(sipReceipt.next_due_date).slice(0, 10) : '—'}</span>
                </div>
                {sipReceipt.order_reference && (
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: '#94A3B8' }}>Order / Txn ID</span>
                    <span style={{ color: '#38BDF8', fontWeight: 600 }}>{sipReceipt.order_reference}</span>
                  </div>
                )}
                {sipReceipt.autopay_mandate_ref && (
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: '#94A3B8' }}>AutoPay Mandate</span>
                    <span style={{ color: '#CBD5E1', fontWeight: 600 }}>
                      {sipReceipt.autopay_mandate_ref} ({String(sipReceipt.autopay_status || '').toUpperCase()})
                    </span>
                  </div>
                )}
              </div>

              <div style={{ display: 'flex', gap: '10px', width: '100%', flexWrap: 'wrap' }}>
                {sipReceipt.status === 'failed' ? (
                  <button
                    type="button"
                    onClick={() => setWizardStep('autopay')}
                    style={{
                      flex: 1,
                      padding: '12px',
                      borderRadius: '10px',
                      background: 'linear-gradient(135deg, #087BFF, #00A8FF)',
                      border: 'none',
                      color: '#FFFFFF',
                      fontSize: '13px',
                      fontWeight: 700,
                      cursor: 'pointer'
                    }}
                  >
                    Retry AutoPay
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setView('portfolio')}
                    style={{
                      flex: 1,
                      padding: '12px',
                      borderRadius: '10px',
                      background: 'linear-gradient(135deg, #087BFF, #00A8FF)',
                      border: 'none',
                      color: '#FFFFFF',
                      fontSize: '13px',
                      fontWeight: 700,
                      cursor: 'pointer'
                    }}
                  >
                    View SIP
                  </button>
                )}
                {sipReceipt.sip_plan_id && (
                  <button
                    type="button"
                    onClick={() => handleViewInstallments({ id: sipReceipt.sip_plan_id, product_name: sipReceipt.product_name })}
                    style={{
                      flex: 1,
                      padding: '12px',
                      borderRadius: '10px',
                      background: '#050D1B',
                      border: '1px solid rgba(0, 213, 255, 0.3)',
                      color: '#38BDF8',
                      fontSize: '13px',
                      fontWeight: 600,
                      cursor: 'pointer'
                    }}
                  >
                    View Details
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setWizardStep('amount');
                    setView('hub');
                  }}
                  style={{
                    flex: 1,
                    padding: '12px',
                    borderRadius: '10px',
                    background: '#050D1B',
                    border: '1px solid rgba(255,255,255,0.14)',
                    color: '#FFFFFF',
                    fontSize: '13px',
                    fontWeight: 600,
                    cursor: 'pointer'
                  }}
                >
                  Done
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ==================== VIEW 4: MY SIPS & PORTFOLIO ==================== */}
      {view === 'portfolio' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
            <div>
              <h2 style={{ margin: 0, fontSize: '18px', fontWeight: 700, color: '#FFFFFF' }}>My SIP Dashboard &amp; Portfolio</h2>
              <p style={{ margin: '2px 0 0', fontSize: '12px', color: '#94A3B8' }}>
                Manage installments, AutoPay mandates, pause, resume or cancel your Demo SIPs anytime
              </p>
            </div>
            <button
              type="button"
              onClick={() => openStartSipWizard()}
              style={{
                padding: '9px 16px',
                borderRadius: '10px',
                background: 'linear-gradient(135deg, #087BFF, #00A8FF)',
                border: 'none',
                color: '#FFFFFF',
                fontSize: '13px',
                fontWeight: 700,
                cursor: 'pointer'
              }}
            >
              + Start New SIP
            </button>
          </div>

          {/* MySQL-Backed SIP Summary Dashboard Cards */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: '10px' }}>
            {[
              { label: 'Total SIPs', val: portfolioData?.total_sips ?? mySips.length, color: '#FFFFFF' },
              { label: 'Active SIPs', val: portfolioData?.active_sips ?? mySips.filter((s) => s.status === 'active').length, color: '#00E599' },
              { label: 'Pending SIPs', val: portfolioData?.pending_sips ?? mySips.filter((s) => s.status === 'pending').length, color: '#FBBF24' },
              { label: 'Completed Orders', val: portfolioData?.completed_investments_count ?? 0, color: '#38BDF8' },
              { label: 'Next SIP Date', val: portfolioData?.next_sip_date || '—', color: '#BAE6FD' }
            ].map((kpi) => (
              <div
                key={kpi.label}
                style={{
                  background: '#050D1B',
                  border: '1px solid rgba(0, 168, 255, 0.2)',
                  borderRadius: '12px',
                  padding: '12px 14px'
                }}
              >
                <div style={{ fontSize: '11px', color: '#94A3B8' }}>{kpi.label}</div>
                <div style={{ fontSize: '18px', fontWeight: 800, color: kpi.color, marginTop: '3px' }}>{kpi.val}</div>
              </div>
            ))}
          </div>

          {mySips.length === 0 ? (
            <div
              style={{
                background: 'rgba(17, 28, 51, 0.7)',
                border: '1px solid rgba(255,255,255,0.08)',
                borderRadius: '16px',
                padding: '40px',
                textAlign: 'center',
                color: '#94A3B8'
              }}
            >
              You haven&apos;t started any SIP yet. Start one with as little as ₹100/month!
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              {mySips.map((sip) => (
                <div
                  key={sip.id}
                  style={{
                    background: 'rgba(17, 28, 51, 0.85)',
                    border: '1px solid rgba(255,255,255,0.08)',
                    borderRadius: '14px',
                    padding: '16px 18px',
                    display: 'flex',
                    flexWrap: 'wrap',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '14px'
                  }}
                >
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      <span style={{ fontSize: '15px', fontWeight: 700, color: '#FFFFFF' }}>{sip.product_name}</span>
                      <span
                        style={{
                          fontSize: '11px',
                          fontWeight: 700,
                          padding: '2px 8px',
                          borderRadius: '999px',
                          background:
                            sip.status === 'active'
                              ? 'rgba(0, 229, 153, 0.16)'
                              : sip.status === 'pending' || sip.status === 'paused'
                                ? 'rgba(245, 158, 11, 0.16)'
                                : 'rgba(239, 68, 68, 0.16)',
                          color: sip.status === 'active' ? '#00E599' : (sip.status === 'pending' || sip.status === 'paused') ? '#FBBF24' : '#F87171'
                        }}
                      >
                        {String(sip.status).toUpperCase()}
                      </span>
                      {sip.is_demo ? (
                        <span style={{ fontSize: '10px', fontWeight: 700, padding: '2px 7px', borderRadius: '999px', background: 'rgba(0, 213, 255, 0.14)', color: '#00D5FF' }}>
                          DEMO AUTOPAY
                        </span>
                      ) : null}
                    </div>
                    <div style={{ fontSize: '12px', color: '#94A3B8', marginTop: '4px' }}>
                      ₹{Number(sip.installment_amount).toLocaleString('en-IN')} / {sip.frequency} • Next Due:{' '}
                      {sip.next_due_date ? String(sip.next_due_date).slice(0, 10) : '—'}
                      {sip.autopay_mandate_ref ? ` • Mandate: ${sip.autopay_mandate_ref}` : ''}
                    </div>
                  </div>

                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      onClick={() => handleViewInstallments(sip)}
                      style={{
                        padding: '7px 12px',
                        borderRadius: '8px',
                        background: '#071426',
                        border: '1px solid #17385D',
                        color: '#E2E8F0',
                        fontSize: '12px',
                        fontWeight: 600,
                        cursor: 'pointer'
                      }}
                    >
                      Installments
                    </button>
                    {(sip.status === 'active' || sip.status === 'paused') && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setModifyModalSip(sip);
                            setModifyAmount(String(sip.installment_amount));
                          }}
                          style={{
                            padding: '7px 12px',
                            borderRadius: '8px',
                            background: 'rgba(56, 189, 248, 0.14)',
                            border: '1px solid rgba(56, 189, 248, 0.3)',
                            color: '#38BDF8',
                            fontSize: '12px',
                            fontWeight: 600,
                            cursor: 'pointer'
                          }}
                        >
                          Modify
                        </button>
                        <button
                          type="button"
                          onClick={() => handlePauseResume(sip)}
                          style={{
                            padding: '7px 12px',
                            borderRadius: '8px',
                            background: 'rgba(245, 158, 11, 0.14)',
                            border: '1px solid rgba(245, 158, 11, 0.3)',
                            color: '#FCD34D',
                            fontSize: '12px',
                            fontWeight: 600,
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '4px'
                          }}
                        >
                          {sip.status === 'active' ? <Pause size={13} /> : <Play size={13} />}
                          <span>{sip.status === 'active' ? 'Pause' : 'Resume'}</span>
                        </button>
                      </>
                    )}
                    {sip.status !== 'cancelled' && sip.status !== 'completed' && (
                      <button
                        type="button"
                        onClick={() => setCancelModalSip(sip)}
                        style={{
                          padding: '7px 12px',
                          borderRadius: '8px',
                          background: 'rgba(239, 68, 68, 0.14)',
                          border: '1px solid rgba(239, 68, 68, 0.3)',
                          color: '#F87171',
                          fontSize: '12px',
                          fontWeight: 600,
                          cursor: 'pointer'
                        }}
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* ==================== VIEW 5: PORTFOLIO & ALLOTMENT HISTORY ==================== */}
      {view === 'investments' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
            <div>
              <h2 style={{ margin: 0, fontSize: '18px', fontWeight: 700, color: '#FFFFFF' }}>Mutual Fund Portfolio</h2>
              <p style={{ margin: '2px 0 0', fontSize: '12px', color: '#94A3B8' }}>
                Current Value = Confirmed Units × Latest NAV • Sandbox Mode
              </p>
            </div>
            <button
              type="button"
              onClick={() => setView('hub')}
              style={{
                padding: '8px 14px',
                borderRadius: '10px',
                background: '#071426',
                border: '1px solid #17385D',
                color: '#00D5FF',
                fontSize: '12px',
                fontWeight: 700,
                cursor: 'pointer'
              }}
            >
              + Explore Funds
            </button>
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '12px' }}>
            {[
              { label: 'Total Invested', value: `₹${Number(portfolioData?.total_invested || 0).toLocaleString('en-IN')}`, color: '#FFFFFF' },
              { label: 'Current Value', value: `₹${Number(portfolioData?.current_value || 0).toLocaleString('en-IN')}`, color: '#38BDF8' },
              {
                label: 'Total Gain / Loss',
                value: `₹${Number(portfolioData?.total_gain_loss || 0).toLocaleString('en-IN')}`,
                color: Number(portfolioData?.total_gain_loss || 0) >= 0 ? '#10B981' : '#EF4444'
              },
              {
                label: 'Absolute Return',
                value: `${Number(portfolioData?.absolute_return_pct || 0).toFixed(2)}%`,
                color: Number(portfolioData?.absolute_return_pct || 0) >= 0 ? '#10B981' : '#EF4444'
              }
            ].map((card) => (
              <div
                key={card.label}
                style={{
                  background: 'rgba(17, 28, 51, 0.85)',
                  border: '1px solid rgba(255,255,255,0.08)',
                  borderRadius: '14px',
                  padding: '16px'
                }}
              >
                <div style={{ fontSize: '11px', color: '#94A3B8' }}>{card.label}</div>
                <div style={{ fontSize: '20px', fontWeight: 800, color: card.color, marginTop: '4px' }}>{card.value}</div>
              </div>
            ))}
          </div>

          {/* Scheme-wise Holdings */}
          <div style={{ background: 'rgba(17, 28, 51, 0.85)', border: '1px solid rgba(255,255,255,0.08)', borderRadius: '16px', padding: '18px' }}>
            <h3 style={{ margin: '0 0 12px', fontSize: '15px', fontWeight: 700, color: '#FFFFFF' }}>
              Scheme-wise Holdings ({portfolioData?.holdings?.length || 0})
            </h3>
            {!portfolioData?.holdings?.length ? (
              <div style={{ fontSize: '13px', color: '#94A3B8' }}>No confirmed mutual fund unit allotments yet.</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                {portfolioData.holdings.map((h) => (
                  <div
                    key={h.product_id}
                    style={{
                      background: '#071426',
                      border: '1px solid #17385D',
                      borderRadius: '12px',
                      padding: '14px',
                      display: 'flex',
                      justifyContent: 'space-between',
                      flexWrap: 'wrap',
                      gap: '10px'
                    }}
                  >
                    <div>
                      <div style={{ fontSize: '14px', fontWeight: 700, color: '#FFFFFF' }}>{h.product_name}</div>
                      <div style={{ fontSize: '12px', color: '#94A3B8', marginTop: '2px' }}>
                        Units: {h.total_units} • Latest NAV: ₹{h.latest_nav}
                      </div>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <div style={{ fontSize: '14px', fontWeight: 800, color: '#10B981' }}>
                        ₹{Number(h.current_value).toLocaleString('en-IN')}
                      </div>
                      <div style={{ fontSize: '11px', color: '#94A3B8' }}>
                        Invested: ₹{Number(h.invested_amount).toLocaleString('en-IN')}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Allotment & Investment Order History */}
          <div style={{ background: 'rgba(17, 28, 51, 0.85)', border: '1px solid rgba(255,255,255,0.08)', borderRadius: '16px', padding: '18px' }}>
            <h3 style={{ margin: '0 0 12px', fontSize: '15px', fontWeight: 700, color: '#FFFFFF' }}>
              Allotment &amp; Investment History ({portfolioData?.allotments?.length || 0})
            </h3>
            {!portfolioData?.allotments?.length ? (
              <div style={{ fontSize: '13px', color: '#94A3B8' }}>No investment allotment history recorded yet.</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                {portfolioData.allotments.slice(0, 15).map((ord) => (
                  <div
                    key={ord.id}
                    style={{
                      background: '#071426',
                      border: '1px solid #17385D',
                      borderRadius: '10px',
                      padding: '12px 14px',
                      display: 'flex',
                      justifyContent: 'space-between',
                      flexWrap: 'wrap',
                      gap: '8px',
                      fontSize: '12.5px'
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 700, color: '#FFFFFF' }}>{ord.product_name}</div>
                      <div style={{ fontSize: '11px', color: '#94A3B8', marginTop: '2px' }}>
                        {ord.order_reference || ord.provider_reference} • {String(ord.order_type || 'sip').toUpperCase()} • NAV ₹{ord.applicable_nav}
                      </div>
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <div style={{ fontWeight: 700, color: '#10B981' }}>
                        ₹{Number(ord.amount).toLocaleString('en-IN')} ({ord.allotted_units} units)
                      </div>
                      <div style={{ fontSize: '11px', color: '#38BDF8' }}>{ord.order_status}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================== MODAL: MODIFY SIP AMOUNT ==================== */}
      {modifyModalSip && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(2, 6, 23, 0.78)',
            zIndex: 9990,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px'
          }}
        >
          <form
            onSubmit={handleModifySip}
            style={{
              width: '100%',
              maxWidth: '380px',
              background: '#0B1B32',
              border: '1px solid #17385D',
              borderRadius: '18px',
              padding: '20px',
              display: 'flex',
              flexDirection: 'column',
              gap: '14px'
            }}
          >
            <h3 style={{ margin: 0, fontSize: '17px', fontWeight: 700, color: '#FFFFFF' }}>Modify SIP Amount</h3>
            <p style={{ margin: 0, fontSize: '12px', color: '#94A3B8' }}>{modifyModalSip.product_name}</p>
            <input
              type="number"
              min={10}
              value={modifyAmount}
              onChange={(e) => setModifyAmount(e.target.value)}
              style={{
                padding: '10px 12px',
                borderRadius: '10px',
                background: '#0B1222',
                border: '1px solid rgba(255,255,255,0.12)',
                color: '#FFFFFF',
                fontSize: '15px',
                fontWeight: 700
              }}
            />
            <div style={{ display: 'flex', gap: '10px' }}>
              <button
                type="button"
                onClick={() => setModifyModalSip(null)}
                style={{ flex: 1, padding: '10px', borderRadius: '10px', background: '#0B1222', border: '1px solid rgba(255,255,255,0.12)', color: '#FFFFFF', cursor: 'pointer' }}
              >
                Cancel
              </button>
              <button
                type="submit"
                style={{ flex: 1, padding: '10px', borderRadius: '10px', background: '#0099FF', border: 'none', color: '#FFFFFF', fontWeight: 700, cursor: 'pointer' }}
              >
                Save Change
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ==================== MODAL: SELECT DAY OF SIP (1-28) ==================== */}
      {showDayModal && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(2, 6, 23, 0.78)',
            zIndex: 9990,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px'
          }}
        >
          <div
              style={{
                width: '100%',
                maxWidth: '400px',
                background: '#0B1B32',
                border: '1px solid #17385D',
                borderRadius: '18px',
                padding: '20px',
                display: 'flex',
                flexDirection: 'column',
                gap: '16px'
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <h3 style={{ margin: 0, fontSize: '17px', fontWeight: 700, color: '#FFFFFF' }}>Select Day of SIP</h3>
                <button
                  type="button"
                  onClick={() => setShowDayModal(false)}
                  style={{ background: 'none', border: 'none', color: '#94A3B8', cursor: 'pointer' }}
                >
                  <X size={18} />
                </button>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, 1fr)', gap: '8px' }}>
                {Array.from({ length: 28 }, (_, i) => i + 1).map((day) => {
                  const active = sipDay === day;
                  return (
                    <button
                      key={day}
                      type="button"
                      onClick={() => setSipDay(day)}
                      style={{
                        height: '38px',
                        borderRadius: '50%',
                        border: active ? '1.5px solid #00D5FF' : '1px solid #17385D',
                        background: active ? 'linear-gradient(135deg, #087BFF 0%, #00A8FF 100%)' : '#071426',
                        color: '#FFFFFF',
                        fontSize: '13px',
                        fontWeight: active ? 800 : 500,
                        cursor: 'pointer'
                      }}
                    >
                      {day}
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={handleConfirmDay}
                style={{
                  width: '100%',
                  padding: '12px',
                  borderRadius: '12px',
                  background: 'linear-gradient(135deg, #087BFF 0%, #00A8FF 100%)',
                  boxShadow: '0 4px 16px rgba(0, 168, 255, 0.28)',
                  border: 'none',
                  color: '#FFFFFF',
                  fontSize: '14px',
                  fontWeight: 700,
                  cursor: 'pointer'
                }}
              >
                SELECT ({sipDay}th)
              </button>
          </div>
        </div>
      )}

      {/* ==================== MODAL: FULL MUTUAL FUND DETAILS (VIDEO STEP 4) ==================== */}
      {fundDetailsModal && (() => {
        const fd = buildFundDetailsData(fundDetailsModal, funds, fundChartRange);
        const navDateStr = fundDetailsModal.nav_date ? String(fundDetailsModal.nav_date).slice(0, 10) : new Date().toISOString().slice(0, 10);
        const calcFundVal = calcMode === 'sip'
          ? calcSipFutureValue(calcAmount, calcYears, Number(fundDetailsModal.return_5y || 15) / 100)
          : Number(calcAmount) * Math.pow(1 + Number(fundDetailsModal.return_5y || 15) / 100, calcYears);
        const calcFdVal = calcMode === 'sip'
          ? calcSipFutureValue(calcAmount, calcYears, 0.065)
          : Number(calcAmount) * Math.pow(1.065, calcYears);
        const riskText = String(fundDetailsModal.risk_level || 'Very High');
        const riskColors = [
          { label: 'Low', color: '#10B981' },
          { label: 'Low to Mod', color: '#34D399' },
          { label: 'Moderate', color: '#FACC15' },
          { label: 'Mod High', color: '#FB923C' },
          { label: 'High', color: '#F97316' },
          { label: 'Very High', color: '#EF4444' }
        ];
        const activeRiskIdx = riskText.toLowerCase().includes('low')
          ? 0
          : riskText.toLowerCase().includes('moderate')
            ? 2
            : riskText.toLowerCase().includes('very')
              ? 5
              : 4;

        const minSeries = Math.min(...fd.series.map((s) => Math.min(s.fund, s.category))) * 0.95;
        const maxSeries = Math.max(...fd.series.map((s) => Math.max(s.fund, s.category))) * 1.03;
        const span = Math.max(1, maxSeries - minSeries);
        const fundPts = fd.series.map((s, i) => `${14 + (i * 332) / (fd.series.length - 1)},${98 - ((s.fund - minSeries) / span) * 82}`).join(' ');
        const catPts = fd.series.map((s, i) => `${14 + (i * 332) / (fd.series.length - 1)},${98 - ((s.category - minSeries) / span) * 82}`).join(' ');

        return (
          <div
            style={{
              position: 'fixed',
              inset: 0,
              background: 'rgba(2, 6, 23, 0.85)',
              zIndex: 9990,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '12px'
            }}
          >
            <div
              style={{
                width: '100%',
                maxWidth: '720px',
                maxHeight: '90vh',
                overflowY: 'auto',
                background: '#071426',
                border: '1px solid rgba(0, 168, 255, 0.25)',
                borderRadius: '20px',
                padding: '22px',
                display: 'flex',
                flexDirection: 'column',
                gap: '18px'
              }}
            >
              {/* Header */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '12px' }}>
                <div>
                  <div style={{ display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap', marginBottom: '4px' }}>
                    <span style={{ fontSize: '10px', fontWeight: 700, padding: '2px 8px', borderRadius: '999px', background: 'rgba(0, 213, 255, 0.14)', color: '#00D5FF' }}>
                      {fundDetailsModal.plan_option || 'Direct - Growth'}
                    </span>
                    <span style={{ fontSize: '10px', fontWeight: 700, padding: '2px 8px', borderRadius: '999px', background: 'rgba(245, 158, 11, 0.14)', color: '#FCD34D' }}>
                      DEMO SCHEME DATA
                    </span>
                  </div>
                  <h3 style={{ margin: 0, fontSize: '19px', fontWeight: 800, color: '#FFFFFF' }}>
                    {fundDetailsModal.product_name}
                  </h3>
                  <p style={{ margin: '3px 0 0', fontSize: '12px', color: '#94A3B8' }}>
                    {fundDetailsModal.provider_name} • {fundDetailsModal.sub_category || fundDetailsModal.category} • NAV: <strong style={{ color: '#00E599' }}>₹{Number(fundDetailsModal.nav || 45).toFixed(2)}</strong> (as on {navDateStr})
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setFundDetailsModal(null)}
                  style={{ background: '#0B1B32', border: '1px solid rgba(255,255,255,0.12)', borderRadius: '8px', padding: '6px', color: '#94A3B8', cursor: 'pointer' }}
                >
                  <X size={18} />
                </button>
              </div>

              {/* Performance Chart + Range Filters */}
              <div style={{ background: '#050D1B', border: '1px solid rgba(255,255,255,0.08)', borderRadius: '14px', padding: '14px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', marginBottom: '10px' }}>
                  <div>
                    <div style={{ fontSize: '11px', color: '#94A3B8' }}>Historical Annualized Return ({fundChartRange})*</div>
                    <div style={{ display: 'flex', gap: '14px', alignItems: 'baseline', marginTop: '2px' }}>
                      <span style={{ fontSize: '22px', fontWeight: 800, color: '#00E599' }}>{fd.baseAnnual.toFixed(2)}% p.a.</span>
                      <span style={{ fontSize: '12px', color: '#94A3B8' }}>Category Avg: {fd.catRate.toFixed(2)}% p.a.</span>
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: '6px' }}>
                    {['1Y', '3Y', '5Y', 'MAX'].map((rng) => (
                      <button
                        key={rng}
                        type="button"
                        onClick={() => setFundChartRange(rng)}
                        style={{
                          padding: '5px 10px',
                          borderRadius: '8px',
                          border: fundChartRange === rng ? '1px solid #00D5FF' : '1px solid rgba(255,255,255,0.1)',
                          background: fundChartRange === rng ? 'rgba(0, 213, 255, 0.16)' : '#0B1B32',
                          color: fundChartRange === rng ? '#00D5FF' : '#94A3B8',
                          fontSize: '11px',
                          fontWeight: 700,
                          cursor: 'pointer'
                        }}
                      >
                        {rng}
                      </button>
                    ))}
                  </div>
                </div>
                <svg viewBox="0 0 360 110" style={{ width: '100%', height: '120px' }}>
                  <polyline points={catPts} fill="none" stroke="#64748B" strokeWidth="1.8" strokeDasharray="4 3" />
                  <polyline points={fundPts} fill="none" stroke="#00E599" strokeWidth="2.6" />
                </svg>
                <div style={{ display: 'flex', gap: '16px', fontSize: '11px', color: '#94A3B8', marginTop: '4px' }}>
                  <span style={{ color: '#00E599', fontWeight: 600 }}>● {fundDetailsModal.product_name}</span>
                  <span>--- Category Average (Indicative)</span>
                </div>
              </div>

              {/* CRISP Analysis */}
              <div style={{ background: '#050D1B', border: '1px solid rgba(255,255,255,0.08)', borderRadius: '14px', padding: '14px' }}>
                <div style={{ fontSize: '13px', fontWeight: 700, color: '#FFFFFF', marginBottom: '10px' }}>CRISP Fund Snapshot</div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '10px', fontSize: '12px' }}>
                  <div style={{ background: '#0B1B32', padding: '10px', borderRadius: '10px' }}>
                    <div style={{ fontSize: '10.5px', color: '#38BDF8', fontWeight: 700 }}>CONSISTENCY</div>
                    <div style={{ color: '#FFFFFF', marginTop: '3px', fontWeight: 600 }}>{fd.crisp.consistency}</div>
                  </div>
                  <div style={{ background: '#0B1B32', padding: '10px', borderRadius: '10px' }}>
                    <div style={{ fontSize: '10.5px', color: '#38BDF8', fontWeight: 700 }}>RISK VS PEERS</div>
                    <div style={{ color: '#FFFFFF', marginTop: '3px', fontWeight: 600 }}>{fd.crisp.relativeRisk}</div>
                  </div>
                  <div style={{ background: '#0B1B32', padding: '10px', borderRadius: '10px' }}>
                    <div style={{ fontSize: '10.5px', color: '#38BDF8', fontWeight: 700 }}>INVESTMENT STYLE</div>
                    <div style={{ color: '#FFFFFF', marginTop: '3px', fontWeight: 600 }}>{fd.crisp.style}</div>
                  </div>
                </div>
              </div>

              {/* Fund Overview & Details Grid */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(145px, 1fr))', gap: '10px', background: '#050D1B', padding: '14px', borderRadius: '14px', border: '1px solid rgba(255,255,255,0.08)' }}>
                {[
                  { k: 'Fund Size (AUM)', v: `₹${Number(fundDetailsModal.fund_size_cr || 10000).toLocaleString('en-IN')} Cr` },
                  { k: 'Min. SIP Amount', v: `₹${Number(fundDetailsModal.minimum_investment || 100)}` },
                  { k: 'Lock-in Period', v: fundDetailsModal.sub_category === 'ELSS' ? '3 Years' : 'No Lock-in' },
                  { k: 'Withdrawal / Exit Load', v: fundDetailsModal.category === 'Debt' ? 'Nil' : '1% (< 1 Yr)' },
                  { k: 'Expense Ratio', v: `${Number(fundDetailsModal.expense_ratio || 0.72).toFixed(2)}%` },
                  { k: 'Since Launch CAGR', v: `${Number(fundDetailsModal.return_since_launch || 15).toFixed(2)}% p.a.` }
                ].map((item) => (
                  <div key={item.k}>
                    <div style={{ fontSize: '11px', color: '#64748B' }}>{item.k}</div>
                    <div style={{ fontSize: '14px', fontWeight: 700, color: '#FFFFFF', marginTop: '2px' }}>{item.v}</div>
                  </div>
                ))}
              </div>

              {/* Holdings & Allocation Donut + Tabs */}
              <div style={{ background: '#050D1B', border: '1px solid rgba(255,255,255,0.08)', borderRadius: '14px', padding: '14px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px', marginBottom: '12px' }}>
                  <div style={{ fontSize: '13px', fontWeight: 700, color: '#FFFFFF' }}>Holdings &amp; Asset Allocation</div>
                  <div style={{ display: 'flex', gap: '6px' }}>
                    {[
                      { id: 'holdings', label: 'Top Holdings' },
                      { id: 'mcap', label: 'Market Cap' },
                      { id: 'sectors', label: 'Sectors' }
                    ].map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setFundDetailTab(t.id)}
                        style={{
                          padding: '5px 10px',
                          borderRadius: '8px',
                          border: fundDetailTab === t.id ? '1px solid #00D5FF' : '1px solid rgba(255,255,255,0.1)',
                          background: fundDetailTab === t.id ? 'rgba(0, 213, 255, 0.14)' : '#0B1B32',
                          color: fundDetailTab === t.id ? '#00D5FF' : '#CBD5E1',
                          fontSize: '11px',
                          fontWeight: 600,
                          cursor: 'pointer'
                        }}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Equity / Debt / Others Strip */}
                <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', marginBottom: '12px', fontSize: '12px' }}>
                  <span style={{ padding: '4px 10px', borderRadius: '8px', background: 'rgba(0, 168, 255, 0.14)', color: '#38BDF8', fontWeight: 700 }}>
                    Equity: {fd.allocation.equity}%
                  </span>
                  <span style={{ padding: '4px 10px', borderRadius: '8px', background: 'rgba(0, 229, 153, 0.14)', color: '#00E599', fontWeight: 700 }}>
                    Debt: {fd.allocation.debt}%
                  </span>
                  <span style={{ padding: '4px 10px', borderRadius: '8px', background: 'rgba(255, 255, 255, 0.08)', color: '#CBD5E1', fontWeight: 700 }}>
                    Others / Cash: {fd.allocation.others}%
                  </span>
                </div>

                {fundDetailTab === 'holdings' && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    {fd.topHoldings.map((h) => (
                      <div key={h.name} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', padding: '7px 10px', borderRadius: '8px', background: '#0B1B32' }}>
                        <span style={{ color: '#FFFFFF', fontWeight: 600 }}>{h.name} <span style={{ color: '#64748B', fontWeight: 400 }}>({h.sector})</span></span>
                        <span style={{ color: '#38BDF8', fontWeight: 700 }}>{h.weight}%</span>
                      </div>
                    ))}
                  </div>
                )}

                {fundDetailTab === 'mcap' && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                    {fd.mcap.map((m) => (
                      <div key={m.name}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', marginBottom: '3px' }}>
                          <span style={{ color: '#CBD5E1' }}>{m.name}</span>
                          <span style={{ color: '#FFFFFF', fontWeight: 700 }}>{m.pct}%</span>
                        </div>
                        <div style={{ height: '6px', borderRadius: '999px', background: '#0B1B32' }}>
                          <div style={{ width: `${m.pct}%`, height: '100%', borderRadius: '999px', background: '#00D5FF' }} />
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {fundDetailTab === 'sectors' && (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: '8px' }}>
                    {fd.sectors.map((s) => (
                      <div key={s.name} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', padding: '8px 10px', borderRadius: '8px', background: '#0B1B32' }}>
                        <span style={{ color: '#CBD5E1' }}>{s.name}</span>
                        <span style={{ color: '#00E599', fontWeight: 700 }}>{s.pct}%</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Returns Calculator (Fund vs Fixed Deposit) */}
              <div style={{ background: '#050D1B', border: '1px solid rgba(255,255,255,0.08)', borderRadius: '14px', padding: '14px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', marginBottom: '10px' }}>
                  <div style={{ fontSize: '13px', fontWeight: 700, color: '#FFFFFF' }}>Returns Calculator (Fund vs FD 6.5%)</div>
                  <div style={{ display: 'flex', gap: '6px' }}>
                    {['sip', 'onetime'].map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setCalcMode(m)}
                        style={{
                          padding: '4px 10px',
                          borderRadius: '8px',
                          border: calcMode === m ? '1px solid #00D5FF' : '1px solid rgba(255,255,255,0.1)',
                          background: calcMode === m ? 'rgba(0, 213, 255, 0.14)' : '#0B1B32',
                          color: calcMode === m ? '#00D5FF' : '#94A3B8',
                          fontSize: '11px',
                          fontWeight: 700,
                          cursor: 'pointer'
                        }}
                      >
                        {m === 'sip' ? 'Monthly SIP' : 'One-Time'}
                      </button>
                    ))}
                  </div>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', marginBottom: '10px' }}>
                  <div>
                    <label style={{ fontSize: '11px', color: '#94A3B8' }}>Amount (₹)</label>
                    <input
                      type="number"
                      min={100}
                      value={calcAmount}
                      onChange={(e) => setCalcAmount(Math.max(100, Number(e.target.value) || 100))}
                      style={{ width: '100%', height: '36px', padding: '0 10px', borderRadius: '8px', background: '#0B1B32', border: '1px solid rgba(255,255,255,0.12)', color: '#FFFFFF', fontSize: '13px' }}
                    />
                  </div>
                  <div>
                    <label style={{ fontSize: '11px', color: '#94A3B8' }}>Duration</label>
                    <select
                      value={calcYears}
                      onChange={(e) => setCalcYears(Number(e.target.value))}
                      style={{ width: '100%', height: '36px', padding: '0 10px', borderRadius: '8px', background: '#0B1B32', border: '1px solid rgba(255,255,255,0.12)', color: '#FFFFFF', fontSize: '13px' }}
                    >
                      {[1, 3, 5, 10].map((y) => (
                        <option key={y} value={y}>{y} Years</option>
                      ))}
                    </select>
                  </div>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                  <div style={{ background: '#0B1B32', padding: '10px', borderRadius: '10px' }}>
                    <div style={{ fontSize: '11px', color: '#94A3B8' }}>Estimated Fund Value*</div>
                    <div style={{ fontSize: '16px', fontWeight: 800, color: '#00E599' }}>{formatCompactINR(calcFundVal)}</div>
                  </div>
                  <div style={{ background: '#0B1B32', padding: '10px', borderRadius: '10px' }}>
                    <div style={{ fontSize: '11px', color: '#94A3B8' }}>Fixed Deposit (6.5% p.a.)</div>
                    <div style={{ fontSize: '16px', fontWeight: 700, color: '#CBD5E1' }}>{formatCompactINR(calcFdVal)}</div>
                  </div>
                </div>
              </div>

              {/* Peer Comparison */}
              {fd.peers.length > 0 && (
                <div style={{ background: '#050D1B', border: '1px solid rgba(255,255,255,0.08)', borderRadius: '14px', padding: '14px' }}>
                  <div style={{ fontSize: '13px', fontWeight: 700, color: '#FFFFFF', marginBottom: '8px' }}>Peer Comparison</div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                    {fd.peers.map((p) => (
                      <div key={p.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '12px', padding: '8px 10px', borderRadius: '8px', background: '#0B1B32' }}>
                        <span style={{ color: '#FFFFFF', fontWeight: 600 }}>{p.product_name}</span>
                        <span style={{ color: '#00E599', fontWeight: 700 }}>
                          3Y: {Number(p.return_3y || p.return_5y || 14).toFixed(1)}% • 5Y: {Number(p.return_5y || 15).toFixed(1)}%
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Riskometer & Disclaimer */}
              <div style={{ background: '#050D1B', border: '1px solid rgba(255,255,255,0.08)', borderRadius: '14px', padding: '14px' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px' }}>
                  <span style={{ fontSize: '13px', fontWeight: 700, color: '#FFFFFF' }}>Riskometer</span>
                  <span style={{ fontSize: '12px', fontWeight: 800, color: riskColors[activeRiskIdx].color }}>{riskText} Risk</span>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: '4px', marginBottom: '10px' }}>
                  {riskColors.map((rc, i) => (
                    <div
                      key={rc.label}
                      style={{
                        height: i === activeRiskIdx ? '12px' : '7px',
                        alignSelf: 'center',
                        borderRadius: '4px',
                        background: rc.color,
                        opacity: i === activeRiskIdx ? 1 : 0.35
                      }}
                      title={rc.label}
                    />
                  ))}
                </div>
                <div style={{ fontSize: '11px', color: '#94A3B8', lineHeight: 1.45 }}>
                  *Disclaimer: Historical &amp; indicative Demo figures shown above are for educational illustration only and do NOT guarantee future returns. Mutual fund investments are subject to market risks; read all scheme related documents carefully.
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  const chosen = fundDetailsModal;
                  setFundDetailsModal(null);
                  setSelectedFund(chosen);
                  if (chosen.plan_tier) setSelectedPlanTier(chosen.plan_tier);
                  setShowDayModal(true);
                  setView('wizard');
                  setWizardStep('fund');
                }}
                style={{
                  width: '100%',
                  padding: '13px',
                  borderRadius: '12px',
                  background: 'linear-gradient(135deg, #087BFF, #00A8FF)',
                  border: 'none',
                  color: '#FFFFFF',
                  fontSize: '14px',
                  fontWeight: 700,
                  cursor: 'pointer'
                }}
              >
                PROCEED TO INVEST →
              </button>
            </div>
          </div>
        );
      })()}

      {/* ==================== MODAL: PAN CONFIRMATION (VIDEO STEP 6) ==================== */}
      {showPanConfirmModal && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(2, 6, 23, 0.82)',
            zIndex: 9995,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px'
          }}
        >
          <div
            style={{
              width: '100%',
              maxWidth: '400px',
              background: '#071426',
              border: '1px solid rgba(0, 213, 255, 0.3)',
              borderRadius: '18px',
              padding: '22px',
              display: 'flex',
              flexDirection: 'column',
              gap: '14px'
            }}
          >
            <div style={{ fontSize: '12px', fontWeight: 700, color: '#FBBF24' }}>CONFIRM PAN NUMBER</div>
            <h3 style={{ margin: 0, fontSize: '19px', fontWeight: 800, color: '#FFFFFF' }}>
              Proceed As {panInput.trim().toUpperCase()}?
            </h3>
            <p style={{ margin: 0, fontSize: '13px', color: '#94A3B8', lineHeight: 1.5 }}>
              Please verify your PAN carefully. Your PAN cannot be changed later once your investment account is submitted.
            </p>
            <div style={{ display: 'flex', gap: '10px', marginTop: '4px' }}>
              <button
                type="button"
                onClick={() => setShowPanConfirmModal(false)}
                style={{
                  flex: 1,
                  padding: '11px',
                  borderRadius: '10px',
                  background: '#050D1B',
                  border: '1px solid rgba(255,255,255,0.14)',
                  color: '#FFFFFF',
                  fontWeight: 700,
                  cursor: 'pointer'
                }}
              >
                CANCEL
              </button>
              <button
                type="button"
                onClick={handleConfirmPanProceed}
                style={{
                  flex: 1,
                  padding: '11px',
                  borderRadius: '10px',
                  background: 'linear-gradient(135deg, #087BFF, #00A8FF)',
                  border: 'none',
                  color: '#FFFFFF',
                  fontWeight: 700,
                  cursor: 'pointer'
                }}
              >
                CONFIRM
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== MODAL: KYC IS SUBMITTED (VIDEO STEP 9) ==================== */}
      {showKycSubmittedModal && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(2, 6, 23, 0.82)',
            zIndex: 9995,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px'
          }}
        >
          <div
            style={{
              width: '100%',
              maxWidth: '400px',
              background: '#071426',
              border: '1px solid rgba(0, 229, 153, 0.35)',
              borderRadius: '18px',
              padding: '24px',
              textAlign: 'center',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '14px'
            }}
          >
            <div style={{ width: '56px', height: '56px', borderRadius: '50%', background: 'rgba(0, 229, 153, 0.16)', color: '#00E599', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <CheckCircle2 size={32} />
            </div>
            <h3 style={{ margin: 0, fontSize: '20px', fontWeight: 800, color: '#FFFFFF' }}>
              KYC Is Submitted!
            </h3>
            <p style={{ margin: 0, fontSize: '13px', color: '#94A3B8', lineHeight: 1.5 }}>
              Your details have been submitted &amp; OTP verified successfully. Proceed to review your SIP summary and Demo AutoPay setup.
            </p>
            <button
              type="button"
              onClick={() => {
                setShowKycSubmittedModal(false);
                setWizardStep('confirm');
              }}
              style={{
                width: '100%',
                padding: '12px',
                borderRadius: '12px',
                background: 'linear-gradient(135deg, #00E599, #059669)',
                border: 'none',
                color: '#050D1B',
                fontSize: '14px',
                fontWeight: 800,
                cursor: 'pointer'
              }}
            >
              Okay, Got It →
            </button>
          </div>
        </div>
      )}

      {/* ==================== MODAL: INSTALLMENTS ==================== */}
      {installmentsModal && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(2, 6, 23, 0.78)',
            zIndex: 9990,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px'
          }}
        >
          <div
            style={{
              width: '100%',
              maxWidth: '460px',
              maxHeight: '80vh',
              overflowY: 'auto',
              background: '#0B1B32',
              border: '1px solid #17385D',
              borderRadius: '18px',
              padding: '20px',
              display: 'flex',
              flexDirection: 'column',
              gap: '12px'
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h3 style={{ margin: 0, fontSize: '16px', fontWeight: 700, color: '#FFFFFF' }}>
                Installments — {installmentsModal.sip.product_name}
              </h3>
              <button
                type="button"
                onClick={() => setInstallmentsModal(null)}
                style={{ background: 'none', border: 'none', color: '#94A3B8', cursor: 'pointer' }}
              >
                <X size={18} />
              </button>
            </div>
            {installmentsModal.list.map((inst) => (
              <div
                key={inst.id}
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  padding: '10px 12px',
                  borderRadius: '10px',
                  background: '#071426',
                  border: '1px solid #17385D',
                  fontSize: '13px'
                }}
              >
                <span style={{ color: '#CBD5E1' }}>
                  #{inst.installment_number} • {String(inst.due_date).slice(0, 10)}
                </span>
                <span style={{ fontWeight: 700, color: inst.status === 'paid' ? '#10B981' : '#94A3B8' }}>
                  ₹{Number(inst.amount).toLocaleString('en-IN')} ({inst.status})
                </span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ==================== MODAL: CANCEL SIP ==================== */}
      {cancelModalSip && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(2, 6, 23, 0.78)',
            zIndex: 9990,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '16px'
          }}
        >
          <form
            onSubmit={handleCancelSip}
            style={{
              width: '100%',
              maxWidth: '400px',
              background: '#0B1B32',
              border: '1px solid #17385D',
              borderRadius: '18px',
              padding: '20px',
              display: 'flex',
              flexDirection: 'column',
              gap: '14px'
            }}
          >
            <h3 style={{ margin: 0, fontSize: '17px', fontWeight: 700, color: '#FFFFFF' }}>Cancel SIP?</h3>
            <p style={{ margin: 0, fontSize: '12px', color: '#94A3B8' }}>
              {cancelModalSip.product_name} (₹{Number(cancelModalSip.installment_amount).toLocaleString('en-IN')})
            </p>
            <input
              type="text"
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder="Reason for cancellation"
              style={{
                padding: '10px 12px',
                borderRadius: '10px',
                background: '#071426',
                border: '1px solid #17385D',
                color: '#FFFFFF',
                fontSize: '13px'
              }}
            />
            <div style={{ display: 'flex', gap: '10px' }}>
              <button
                type="button"
                onClick={() => setCancelModalSip(null)}
                style={{
                  flex: 1,
                  padding: '10px',
                  borderRadius: '10px',
                  background: '#071426',
                  border: '1px solid #17385D',
                  color: '#FFFFFF',
                  cursor: 'pointer'
                }}
              >
                Keep SIP
              </button>
              <button
                type="submit"
                style={{
                  flex: 1,
                  padding: '10px',
                  borderRadius: '10px',
                  background: '#EF4444',
                  border: 'none',
                  color: '#FFFFFF',
                  fontWeight: 700,
                  cursor: 'pointer'
                }}
              >
                Confirm Cancel
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
