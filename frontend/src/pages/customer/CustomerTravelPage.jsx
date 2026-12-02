import React, { useState, useEffect, useCallback } from 'react';
import { useAuth } from '../../context/AuthContext';
import travelService from '../../services/travelService';
import walletService from '../../services/walletService';
import {
  pageStackStyle,
  heroBannerStyle,
  cardStyle,
  subCardStyle,
  labelStyle,
  inputStyle,
  selectStyle,
  primaryBtnStyle,
  emeraldBtnStyle,
  secondaryBtnStyle,
  tabBtnStyle,
  walletPillStyle,
  errorBannerStyle,
  successBannerStyle,
  statusBadgeStyle
} from '../../utils/apnaTheme';
import {
  Plane,
  Bus,
  ArrowRight,
  Calendar,
  MapPin,
  Search,
  RefreshCw,
  CheckCircle2,
  AlertCircle,
  Wallet,
  Ticket,
  XCircle,
  ShieldCheck,
  History
} from 'lucide-react';

const formatINR = (val) => `₹${Number(val || 0).toLocaleString('en-IN')}`;
const todayISO = () => new Date().toISOString().slice(0, 10);

export default function CustomerTravelPage() {
  const { user } = useAuth();
  const [activeTab, setActiveTab] = useState('flights'); // 'flights' | 'bus' | 'bookings'
  const [walletBalance, setWalletBalance] = useState(0);
  const [bookings, setBookings] = useState([]);
  const [errorBox, setErrorBox] = useState(null);
  const [successBox, setSuccessBox] = useState(null);

  // Flight state
  const [flightCities, setFlightCities] = useState([]);
  const [loadingFlightCities, setLoadingFlightCities] = useState(false);
  const [flightForm, setFlightForm] = useState({
    origin: 'BOM',
    destination: 'GOI',
    beginDate: todayISO(),
    returnDate: '',
    tripType: 0,
    cabin: 0,
    adults: 1,
    childs: 0,
    infants: 0
  });
  const [searchingFlights, setSearchingFlights] = useState(false);
  const [flightResults, setFlightResults] = useState(null);
  const [selectedFlight, setSelectedFlight] = useState(null);
  const [repricing, setRepricing] = useState(false);
  const [repricedData, setRepricedData] = useState(null);
  const [flightPax, setFlightPax] = useState({ title: 'Mr', firstName: '', lastName: '', email: '', mobile: '', dob: '1995-01-01' });
  const [flightMpin, setFlightMpin] = useState('');
  const [bookingFlight, setBookingFlight] = useState(false);

  // Bus state
  const [busCities, setBusCities] = useState([]);
  const [loadingBusCities, setLoadingBusCities] = useState(false);
  const [busForm, setBusForm] = useState({ sourceCity: 'Jaipur', destinationCity: 'Delhi', doj: todayISO() });
  const [searchingBuses, setSearchingBuses] = useState(false);
  const [buses, setBuses] = useState([]);
  const [selectedBus, setSelectedBus] = useState(null);
  const [loadingSeats, setLoadingSeats] = useState(false);
  const [seatLayout, setSeatLayout] = useState(null);
  const [selectedSeats, setSelectedSeats] = useState([]);
  const [boardingPointId, setBoardingPointId] = useState('');
  const [busPax, setBusPax] = useState({
    customerName: '',
    customerLastName: '',
    age: '26',
    sex: 'M',
    customerEmail: '',
    customerPhone: '',
    emergencyPhNumber: '',
    customerAddress: 'India'
  });
  const [blockingBus, setBlockingBus] = useState(false);
  const [blockedResult, setBlockedResult] = useState(null);
  const [busMpin, setBusMpin] = useState('');
  const [bookingBus, setBookingBus] = useState(false);

  // Cancel bus state
  const [cancelModal, setCancelModal] = useState(null);
  const [cancelSeatsInput, setCancelSeatsInput] = useState('');
  const [cancellingBus, setCancellingBus] = useState(false);

  const loadBaseData = useCallback(async () => {
    walletService.getBalance()
      .then((r) => setWalletBalance(parseFloat(r?.data?.availableBalance ?? r?.data?.balance ?? 0) || 0))
      .catch(() => {});
    travelService.getBookings()
      .then((r) => {
        if (r?.success && Array.isArray(r.data)) setBookings(r.data);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    loadBaseData();
    if (user) {
      const full = String(user.fullName || user.full_name || '').trim().split(/\s+/);
      const first = full[0] || '';
      const last = full.slice(1).join(' ') || 'Kumar';
      const mob = String(user.phone || '').replace(/\D/g, '').slice(-10);
      setFlightPax((p) => ({ ...p, firstName: p.firstName || first, lastName: p.lastName || last, email: p.email || user.email || '', mobile: p.mobile || mob }));
      setBusPax((p) => ({ ...p, customerName: p.customerName || first, customerLastName: p.customerLastName || last, customerEmail: p.customerEmail || user.email || '', customerPhone: p.customerPhone || mob, emergencyPhNumber: p.emergencyPhNumber || mob }));
    }
  }, [loadBaseData, user]);

  const loadFlightCitiesList = async () => {
    setLoadingFlightCities(true);
    setErrorBox(null);
    try {
      const r = await travelService.getFlightCities();
      if (r?.success && Array.isArray(r.data)) setFlightCities(r.data);
      else setErrorBox({ code: r?.code, detectedIp: r?.detectedIp, message: r?.message || 'Unable to load flight cities.' });
    } catch (err) {
      const d = err?.response?.data || {};
      setErrorBox({ code: d.code, detectedIp: d.detectedIp, message: d.message || err?.message });
    } finally {
      setLoadingFlightCities(false);
    }
  };

  const loadBusCitiesList = async () => {
    setLoadingBusCities(true);
    setErrorBox(null);
    try {
      const r = await travelService.getBusCities();
      if (r?.success && Array.isArray(r.data)) setBusCities(r.data);
      else setErrorBox({ code: r?.code, detectedIp: r?.detectedIp, message: r?.message || 'Unable to load bus cities.' });
    } catch (err) {
      const d = err?.response?.data || {};
      setErrorBox({ code: d.code, detectedIp: d.detectedIp, message: d.message || err?.message });
    } finally {
      setLoadingBusCities(false);
    }
  };

  const handleSearchFlights = async (e) => {
    e.preventDefault();
    setErrorBox(null);
    setSuccessBox(null);
    setSelectedFlight(null);
    setRepricedData(null);
    setSearchingFlights(true);
    try {
      const res = await travelService.searchFlights(flightForm);
      if (res?.success) setFlightResults(res.data);
      else {
        setFlightResults(null);
        setErrorBox({ code: res?.code, detectedIp: res?.detectedIp, message: res?.message || 'No flights found.' });
      }
    } catch (err) {
      const d = err?.response?.data || {};
      setErrorBox({ code: d.code, detectedIp: d.detectedIp, message: d.message || 'Flight search failed.' });
    } finally {
      setSearchingFlights(false);
    }
  };

  const extractFlightSegments = () => {
    const journeys = flightResults?.Journeys || [];
    const list = [];
    journeys.forEach((j, jIdx) => {
      (j?.Segments || []).forEach((seg, sIdx) => {
        const legs = (seg?.Bonds || []).flatMap((b) => b?.Legs || []);
        const firstLeg = legs[0] || {};
        const lastLeg = legs[legs.length - 1] || firstLeg;
        const fare = seg?.Fare?.TotalFareWithOutMarkUp ?? seg?.Fare?.TotalFare ?? seg?.Fare?.OfferedFare ?? seg?.TotalFare ?? 0;
        list.push({
          key: `${jIdx}-${sIdx}`,
          rawSegment: seg,
          airline: firstLeg?.AirlineName || firstLeg?.CarrierCode || 'Flight',
          flightNo: `${firstLeg?.CarrierCode || ''} ${firstLeg?.FlightNumber || ''}`.trim(),
          origin: firstLeg?.Origin || flightForm.origin,
          destination: lastLeg?.Destination || flightForm.destination,
          depTime: firstLeg?.DepartureTime || '',
          arrTime: lastLeg?.ArrivalTime || '',
          stops: Math.max(0, legs.length - 1),
          fare: Number(fare || 0)
        });
      });
    });
    return list;
  };

  const handleReprice = async (flightItem) => {
    setSelectedFlight(flightItem);
    setRepricedData(null);
    setErrorBox(null);
    setRepricing(true);
    try {
      const res = await travelService.repriceFlight({
        flightAvailabilityRQ: {
          Adults: String(flightForm.adults || 1),
          Cabin: Number(flightForm.cabin) || 0,
          Childs: String(flightForm.childs || 0),
          Infants: String(flightForm.infants || 0),
          TraceId: flightResults?.TraceId || '',
          EngineID: flightResults?.EngineID || [7, 0, 1, 5, 10, 6, 11],
          Origin: flightForm.origin,
          Destination: flightForm.destination,
          BeginDate: flightForm.beginDate
        },
        segment: flightItem.rawSegment
      });
      if (res?.success) setRepricedData(res.data);
      else setErrorBox({ code: res?.code, detectedIp: res?.detectedIp, message: res?.message || 'Re-price failed.' });
    } catch (err) {
      const d = err?.response?.data || {};
      setErrorBox({ code: d.code, detectedIp: d.detectedIp, message: d.message || 'Flight re-price failed.' });
    } finally {
      setRepricing(false);
    }
  };

  const handleBookFlight = async (e) => {
    e.preventDefault();
    if (!selectedFlight) return;
    setErrorBox(null);
    setSuccessBox(null);
    if (!flightPax.firstName || !flightPax.mobile || !flightPax.email) {
      return setErrorBox({ message: 'Passenger name, email, and mobile are required.' });
    }
    if (!/^\d{4,6}$/.test(flightMpin)) {
      return setErrorBox({ message: 'Enter your 4-6 digit MPIN to confirm payment.' });
    }
    const payableAmount = Number(repricedData?.Journeys?.[0]?.Segments?.[0]?.Fare?.TotalFareWithOutMarkUp ?? repricedData?.TotalFare ?? selectedFlight.fare ?? 0);
    if (!(payableAmount >= 100)) return setErrorBox({ message: 'Unable to determine valid flight fare amount.' });

    setBookingFlight(true);
    try {
      const bookSegment = repricedData?.Journeys?.[0]?.Segments?.[0]?.Bonds
        ? [{ BondType: 'OutBound', Bonds: repricedData.Journeys[0].Segments[0].Bonds }]
        : [{ BondType: 'OutBound', Bonds: selectedFlight.rawSegment?.Bonds || [] }];

      const res = await travelService.bookFlight({
        amount: payableAmount,
        origin: flightForm.origin,
        destination: flightForm.destination,
        journeyDate: flightForm.beginDate,
        bookingPayload: {
          BookSegment: bookSegment,
          EngineID: selectedFlight.rawSegment?.EngineID ?? 7,
          EngineIDList: flightResults?.EngineID || [7, 0, 1, 5, 10, 6, 11],
          IsAndroidBooking: false,
          IsDomestic: true,
          TraceId: repricedData?.TraceId || flightResults?.TraceId || '',
          SearchDetail: [{ Origin: flightForm.origin, Destination: flightForm.destination, BeginDate: flightForm.beginDate }],
          PassengerDetails: [{ Title: flightPax.title, FirstName: flightPax.firstName, LastName: flightPax.lastName || 'Kumar', Email: flightPax.email, Mobile: flightPax.mobile, DOB: flightPax.dob, PaxType: 'ADT' }],
          PaymentDetails: { CurrencyCode: 'INR', PaymentAmount: payableAmount }
        },
        mpin: flightMpin,
        idempotencyKey: `FLT-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
      });

      if (res?.success) {
        setSuccessBox({
          title: res.status === 'PENDING' ? 'Flight Booking Pending Confirmation' : 'Flight Ticket Confirmed!',
          message: res.message,
          ref: res.data?.pnr || res.data?.agentId,
          tlid: res.data?.tlid
        });
        setFlightMpin('');
        loadBaseData();
      } else {
        setErrorBox({ code: res?.code, detectedIp: res?.detectedIp, message: res?.message });
      }
    } catch (err) {
      const d = err?.response?.data || {};
      setErrorBox({ code: d.code, detectedIp: d.detectedIp, message: `${d.message || 'Flight booking failed.'}${d.refunded ? ' (Wallet amount auto-refunded)' : ''}` });
    } finally {
      setBookingFlight(false);
    }
  };

  const handleSearchBuses = async (e) => {
    e.preventDefault();
    setErrorBox(null);
    setSuccessBox(null);
    setSelectedBus(null);
    setSeatLayout(null);
    setSelectedSeats([]);
    setBlockedResult(null);
    setSearchingBuses(true);
    try {
      const res = await travelService.searchBuses(busForm);
      if (res?.success) setBuses(Array.isArray(res.data) ? res.data : []);
      else {
        setBuses([]);
        setErrorBox({ code: res?.code, detectedIp: res?.detectedIp, message: res?.message || 'No buses found.' });
      }
    } catch (err) {
      const d = err?.response?.data || {};
      setBuses([]);
      setErrorBox({ code: d.code, detectedIp: d.detectedIp, message: d.message || 'Bus search failed.' });
    } finally {
      setSearchingBuses(false);
    }
  };

  const handleLoadSeats = async (bus) => {
    setSelectedBus(bus);
    setSeatLayout(null);
    setSelectedSeats([]);
    setBlockedResult(null);
    setErrorBox(null);
    setLoadingSeats(true);
    const bps = bus?.boardingPoints || [];
    if (bps.length > 0) setBoardingPointId(String(bps[0].id || bps[0].bpId || ''));
    try {
      const res = await travelService.getBusSeatLayout({
        sourceCity: busForm.sourceCity,
        destinationCity: busForm.destinationCity,
        doj: busForm.doj,
        inventoryType: bus.inventoryType ?? 0,
        routeScheduleId: bus.routeScheduleId
      });
      if (res?.success) setSeatLayout(res.data);
      else setErrorBox({ code: res?.code, detectedIp: res?.detectedIp, message: res?.message || 'Unable to load seats.' });
    } catch (err) {
      const d = err?.response?.data || {};
      setErrorBox({ code: d.code, detectedIp: d.detectedIp, message: d.message || 'Seat layout failed.' });
    } finally {
      setLoadingSeats(false);
    }
  };

  const toggleSeat = (seat) => {
    if (!seat?.available) return;
    const id = String(seat.id || seat.seatName || seat.name);
    setSelectedSeats((prev) =>
      prev.some((s) => String(s.id || s.seatName || s.name) === id)
        ? prev.filter((s) => String(s.id || s.seatName || s.name) !== id)
        : prev.length >= 6 ? prev : [...prev, seat]
    );
  };

  const busTotalFare = selectedSeats.reduce((acc, s) => acc + Number(s.totalFareWithTaxes ?? s.fare ?? selectedBus?.fare ?? 0), 0);

  const handleBlockBusSeats = async () => {
    if (!selectedBus || selectedSeats.length === 0) return setErrorBox({ message: 'Select at least one available seat first.' });
    if (!busPax.customerName || !busPax.customerPhone || !busPax.customerEmail) return setErrorBox({ message: 'Passenger name, email, and phone are required.' });
    setErrorBox(null);
    setBlockingBus(true);
    try {
      const bpList = selectedBus?.boardingPoints || [];
      const chosenBp = bpList.find((b) => String(b.id || b.bpId) === String(boardingPointId)) || bpList[0] || { id: boardingPointId || '1', location: busForm.sourceCity, time: selectedBus?.departureTime || '' };
      const payload = {
        boardingPoint: chosenBp,
        blockSeatPaxDetails: selectedSeats.map((s) => ({
          age: String(busPax.age || '26'),
          email: busPax.customerEmail,
          fare: Number(s.totalFareWithTaxes ?? s.fare ?? selectedBus?.fare ?? 0),
          ladiesSeat: Boolean(s.ladiesSeat),
          lastName: busPax.customerLastName || 'Kumar',
          mobile: busPax.customerPhone,
          name: busPax.customerName,
          seatNbr: String(s.id || s.seatName || s.name),
          sex: busPax.sex || 'M',
          totalFareWithTaxes: Number(s.totalFareWithTaxes ?? s.fare ?? selectedBus?.fare ?? 0)
        })),
        customerAddress: busPax.customerAddress || 'India',
        customerEmail: busPax.customerEmail,
        customerLastName: busPax.customerLastName || 'Kumar',
        customerName: busPax.customerName,
        customerPhone: busPax.customerPhone,
        destinationCity: busForm.destinationCity,
        doj: busForm.doj,
        emergencyPhNumber: busPax.emergencyPhNumber || busPax.customerPhone,
        inventoryType: selectedBus.inventoryType ?? 0,
        routeScheduleId: selectedBus.routeScheduleId,
        sourceCity: busForm.sourceCity
      };
      const res = await travelService.blockBusSeat(payload);
      if (res?.success && res.data?.blockTicketKey) setBlockedResult({ key: res.data.blockTicketKey, payload, raw: res.data });
      else setErrorBox({ code: res?.code, detectedIp: res?.detectedIp, message: res?.message || 'Unable to block seats.' });
    } catch (err) {
      const d = err?.response?.data || {};
      setErrorBox({ code: d.code, detectedIp: d.detectedIp, message: d.message || 'Seat blocking failed.' });
    } finally {
      setBlockingBus(false);
    }
  };

  const handleBookBusTicket = async () => {
    if (!blockedResult?.key) return;
    if (!/^\d{4,6}$/.test(busMpin)) return setErrorBox({ message: 'Enter your 4-6 digit MPIN to confirm booking.' });
    setErrorBox(null);
    setSuccessBox(null);
    setBookingBus(true);
    try {
      const res = await travelService.bookBusSeat({
        blockTicketKey: blockedResult.key,
        bookingPayload: blockedResult.payload,
        amount: busTotalFare,
        sourceCity: busForm.sourceCity,
        destinationCity: busForm.destinationCity,
        doj: busForm.doj,
        mpin: busMpin,
        idempotencyKey: `BUS-${blockedResult.key}`
      });
      if (res?.success) {
        setSuccessBox({
          title: res.status === 'PENDING' ? 'Bus Ticket Pending Confirmation' : 'Bus Ticket Confirmed!',
          message: res.message,
          ref: res.data?.busPnr || res.data?.etsTicketNo || res.data?.agentId,
          tlid: res.data?.tlid
        });
        setBusMpin('');
        setBlockedResult(null);
        loadBaseData();
      } else {
        setErrorBox({ code: res?.code, detectedIp: res?.detectedIp, message: res?.message });
      }
    } catch (err) {
      const d = err?.response?.data || {};
      setErrorBox({ code: d.code, detectedIp: d.detectedIp, message: `${d.message || 'Bus booking failed.'}${d.refunded ? ' (Wallet amount auto-refunded)' : ''}` });
    } finally {
      setBookingBus(false);
    }
  };

  const handleCancelBusSubmit = async (e) => {
    e.preventDefault();
    if (!cancelModal) return;
    setCancellingBus(true);
    setErrorBox(null);
    try {
      const seatsArr = cancelSeatsInput.split(',').map((s) => s.trim()).filter(Boolean);
      const res = await travelService.cancelBusTicket({ etsTicketNo: cancelModal.ets_ticket_no, seatNbrsToCancel: seatsArr });
      if (res?.success) {
        setSuccessBox({
          title: 'Bus Ticket Cancelled',
          message: `Ticket ${cancelModal.ets_ticket_no} cancelled. Refund amount: ${formatINR(res.data?.totalRefundAmount ?? 0)}`,
          ref: cancelModal.ets_ticket_no
        });
        setCancelModal(null);
        loadBaseData();
      } else {
        setErrorBox({ code: res?.code, detectedIp: res?.detectedIp, message: res?.message || 'Cancellation failed.' });
      }
    } catch (err) {
      const d = err?.response?.data || {};
      setErrorBox({ code: d.code, detectedIp: d.detectedIp, message: d.message || 'Unable to cancel ticket.' });
    } finally {
      setCancellingBus(false);
    }
  };

  const flightSegments = extractFlightSegments();

  return (
    <div style={pageStackStyle}>
      {/* Hero Banner */}
      <div style={heroBannerStyle}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
          <div style={{ width: '48px', height: '48px', borderRadius: '12px', background: 'rgba(0, 213, 255, 0.14)', border: '1px solid rgba(0, 213, 255, 0.35)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#00D5FF' }}>
            {activeTab === 'bus' ? <Bus size={24} /> : <Plane size={24} />}
          </div>
          <div>
            <span style={{ fontSize: '11px', fontWeight: '800', color: '#00D5FF', textTransform: 'uppercase' }}>
              ZuelPay Travel Booking Engine
            </span>
            <h2 style={{ margin: '2px 0 0', fontSize: '21px', fontWeight: '900', color: '#FFFFFF' }}>
              Flights &amp; Bus Bookings
            </h2>
            <p style={{ margin: '2px 0 0', fontSize: '12.5px', color: '#A9BDD7' }}>
              Search live schedules, select seats &amp; book tickets instantly with your ApnaPay Wallet
            </p>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
          <div style={walletPillStyle}>
            <Wallet size={16} style={{ color: '#00D5FF' }} />
            <span>Wallet:</span>
            <strong style={{ color: '#00E599' }}>{formatINR(walletBalance)}</strong>
          </div>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            {[
              { id: 'flights', label: 'Flights', icon: Plane },
              { id: 'bus', label: 'Buses', icon: Bus },
              { id: 'bookings', label: `Bookings (${bookings.length})`, icon: History }
            ].map((t) => {
              const Icon = t.icon;
              return (
                <button key={t.id} type="button" onClick={() => { setActiveTab(t.id); setErrorBox(null); }} style={tabBtnStyle(activeTab === t.id)}>
                  <Icon size={14} /> {t.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {errorBox && (
        <div style={errorBannerStyle}>
          <AlertCircle size={18} style={{ color: '#FF4D4D', flexShrink: 0, marginTop: '2px' }} />
          <div>
            <div style={{ fontWeight: '800', color: '#FFFFFF' }}>{errorBox.message}</div>
            {errorBox.detectedIp && <div style={{ fontSize: '12px', marginTop: '4px' }}>Detected Server IP: <code style={{ color: '#00D5FF' }}>{errorBox.detectedIp}</code> (Whitelist in ZuelPay Developer Settings)</div>}
          </div>
        </div>
      )}

      {successBox && (
        <div style={successBannerStyle}>
          <CheckCircle2 size={20} style={{ color: '#00E599', flexShrink: 0, marginTop: '2px' }} />
          <div>
            <div style={{ fontWeight: '800', color: '#FFFFFF' }}>{successBox.title}</div>
            <div style={{ fontSize: '12.5px', marginTop: '2px' }}>{successBox.message}</div>
            {successBox.ref && <div style={{ fontSize: '12px', fontFamily: 'monospace', color: '#00E599', marginTop: '3px' }}>Reference / PNR: <strong>{successBox.ref}</strong></div>}
            {successBox.tlid && <div style={{ fontSize: '11.5px', fontFamily: 'monospace', color: '#A9BDD7' }}>Provider TLID: {successBox.tlid}</div>}
          </div>
        </div>
      )}

      {/* FLIGHTS TAB */}
      {activeTab === 'flights' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
          <form onSubmit={handleSearchFlights} style={cardStyle}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
              <div style={{ display: 'flex', gap: '8px' }}>
                <button type="button" onClick={() => setFlightForm((f) => ({ ...f, tripType: 0 }))} style={tabBtnStyle(flightForm.tripType === 0)}>One Way</button>
                <button type="button" onClick={() => setFlightForm((f) => ({ ...f, tripType: 1 }))} style={tabBtnStyle(flightForm.tripType === 1)}>Round Trip</button>
              </div>
              <button type="button" onClick={loadFlightCitiesList} disabled={loadingFlightCities} style={secondaryBtnStyle(loadingFlightCities)}>
                <RefreshCw size={12} className={loadingFlightCities ? 'animate-spin' : ''} />
                {flightCities.length > 0 ? `${flightCities.length} Airports Loaded` : 'Load Live Airport Codes'}
              </button>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(155px, 1fr))', gap: '12px', alignItems: 'end' }}>
              <div><label style={labelStyle}>From (IATA)</label><input list="flight-city-options" value={flightForm.origin} onChange={(e) => setFlightForm({ ...flightForm, origin: e.target.value.toUpperCase() })} placeholder="BOM" style={{ ...inputStyle, textTransform: 'uppercase' }} required /></div>
              <div><label style={labelStyle}>To (IATA)</label><input list="flight-city-options" value={flightForm.destination} onChange={(e) => setFlightForm({ ...flightForm, destination: e.target.value.toUpperCase() })} placeholder="GOI" style={{ ...inputStyle, textTransform: 'uppercase' }} required /></div>
              <div><label style={labelStyle}>Depart Date</label><input type="date" value={flightForm.beginDate} onChange={(e) => setFlightForm({ ...flightForm, beginDate: e.target.value })} style={inputStyle} required /></div>
              {flightForm.tripType === 1 && (
                <div><label style={labelStyle}>Return Date</label><input type="date" value={flightForm.returnDate} onChange={(e) => setFlightForm({ ...flightForm, returnDate: e.target.value })} style={inputStyle} required /></div>
              )}
              <div>
                <label style={labelStyle}>Cabin / Adults</label>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <select value={flightForm.cabin} onChange={(e) => setFlightForm({ ...flightForm, cabin: Number(e.target.value) })} style={{ ...selectStyle, flex: 2 }}>
                    <option value={0}>Economy</option>
                    <option value={1}>Business</option>
                  </select>
                  <input type="number" min={1} max={9} value={flightForm.adults} onChange={(e) => setFlightForm({ ...flightForm, adults: Number(e.target.value) })} style={{ ...inputStyle, flex: 1, textAlign: 'center' }} />
                </div>
              </div>
              <button type="submit" disabled={searchingFlights} style={primaryBtnStyle(searchingFlights)}>
                <Search size={15} /> {searchingFlights ? 'Searching...' : 'Search Flights'}
              </button>
            </div>

            <datalist id="flight-city-options">
              {flightCities.map((c, idx) => (
                <option key={idx} value={c.code || c.AirportCode || c.airportCode || c.cityCode || ''}>
                  {c.cityName || c.CityName || c.name || c.AirportName || ''}
                </option>
              ))}
            </datalist>
          </form>

          {flightSegments.length > 0 && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '20px', alignItems: 'start' }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                {flightSegments.map((item) => {
                  const sel = selectedFlight?.key === item.key;
                  return (
                    <div key={item.key} style={{ ...cardStyle, borderColor: sel ? '#00D5FF' : '#17385D', background: sel ? 'rgba(0, 213, 255, 0.08)' : '#0B1B32', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap' }}>
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                          <strong style={{ color: '#FFFFFF', fontSize: '14px' }}>{item.airline}</strong>
                          <span style={{ ...statusBadgeStyle('pending'), fontFamily: 'monospace' }}>{item.flightNo}</span>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '6px', color: '#E2E8F0', fontSize: '13.5px' }}>
                          <strong>{item.origin}</strong>
                          <ArrowRight size={14} style={{ color: '#00D5FF' }} />
                          <strong>{item.destination}</strong>
                          <span style={{ fontSize: '12px', color: '#6B87A8' }}>({item.stops === 0 ? 'Non-stop' : `${item.stops} Stop`})</span>
                        </div>
                        {(item.depTime || item.arrTime) && <div style={{ fontSize: '12px', color: '#6B87A8', marginTop: '4px' }}>{item.depTime} &rarr; {item.arrTime}</div>}
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
                        <div style={{ textAlign: 'right' }}>
                          <div style={{ fontSize: '17px', fontWeight: '900', color: '#FFFFFF' }}>{formatINR(item.fare)}</div>
                          <div style={{ fontSize: '11px', color: '#6B87A8' }}>Total Fare</div>
                        </div>
                        <button type="button" onClick={() => handleReprice(item)} style={{ ...primaryBtnStyle(false), width: 'auto', height: '38px', fontSize: '12.5px' }}>
                          Select &amp; RePrice
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div style={cardStyle}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '15px', fontWeight: '800', color: '#FFFFFF' }}>
                  <ShieldCheck size={17} style={{ color: '#00D5FF' }} /> Confirm Flight Booking
                </div>
                {!selectedFlight ? (
                  <div style={{ ...subCardStyle, color: '#6B87A8', fontSize: '12.5px' }}>
                    Select any flight from search results to verify live fare (RePrice) and enter passenger details.
                  </div>
                ) : (
                  <form onSubmit={handleBookFlight} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    <div style={{ ...subCardStyle, fontSize: '12.5px' }}>
                      <div style={{ fontWeight: '700', color: '#FFFFFF' }}>{selectedFlight.airline} ({selectedFlight.origin} &rarr; {selectedFlight.destination})</div>
                      <div style={{ marginTop: '4px', fontWeight: '800', color: repricing ? '#00D5FF' : '#00E599' }}>
                        {repricing
                          ? 'Verifying live fare via Flight RePrice...'
                          : `Verified Fare: ${formatINR(repricedData?.Journeys?.[0]?.Segments?.[0]?.Fare?.TotalFareWithOutMarkUp ?? repricedData?.TotalFare ?? selectedFlight.fare)}`}
                      </div>
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: '90px 1fr', gap: '8px' }}>
                      <select value={flightPax.title} onChange={(e) => setFlightPax({ ...flightPax, title: e.target.value })} style={selectStyle}>
                        <option value="Mr">Mr</option>
                        <option value="Mrs">Mrs</option>
                        <option value="Ms">Ms</option>
                      </select>
                      <input value={flightPax.firstName} onChange={(e) => setFlightPax({ ...flightPax, firstName: e.target.value })} placeholder="First Name" style={inputStyle} required />
                    </div>
                    <input value={flightPax.lastName} onChange={(e) => setFlightPax({ ...flightPax, lastName: e.target.value })} placeholder="Last Name" style={inputStyle} />
                    <input type="email" value={flightPax.email} onChange={(e) => setFlightPax({ ...flightPax, email: e.target.value })} placeholder="Passenger Email" style={inputStyle} required />
                    <input value={flightPax.mobile} onChange={(e) => setFlightPax({ ...flightPax, mobile: e.target.value.replace(/\D/g, '').slice(0, 10) })} placeholder="10-digit Mobile" style={inputStyle} required />
                    <input type="password" maxLength={6} value={flightMpin} onChange={(e) => setFlightMpin(e.target.value.replace(/\D/g, ''))} placeholder="Wallet MPIN (4-6 digits)" style={inputStyle} required />
                    <button type="submit" disabled={bookingFlight || repricing} style={emeraldBtnStyle(bookingFlight || repricing)}>
                      {bookingFlight ? 'Booking Ticket...' : 'Pay & Book Flight'}
                    </button>
                  </form>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* BUS TAB */}
      {activeTab === 'bus' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '20px' }}>
          <form onSubmit={handleSearchBuses} style={cardStyle}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '10px' }}>
              <span style={{ fontSize: '13px', fontWeight: '800', color: '#E2E8F0', display: 'flex', alignItems: 'center', gap: '6px' }}>
                <MapPin size={14} style={{ color: '#00D5FF' }} /> Search Intercity Buses
              </span>
              <button type="button" onClick={loadBusCitiesList} disabled={loadingBusCities} style={secondaryBtnStyle(loadingBusCities)}>
                <RefreshCw size={12} className={loadingBusCities ? 'animate-spin' : ''} />
                {busCities.length > 0 ? `${busCities.length} Bus Cities Loaded` : 'Load Live Bus Cities'}
              </button>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '12px', alignItems: 'end' }}>
              <div><label style={labelStyle}>Source City</label><input list="bus-city-options" value={busForm.sourceCity} onChange={(e) => setBusForm({ ...busForm, sourceCity: e.target.value })} placeholder="Jaipur" style={inputStyle} required /></div>
              <div><label style={labelStyle}>Destination City</label><input list="bus-city-options" value={busForm.destinationCity} onChange={(e) => setBusForm({ ...busForm, destinationCity: e.target.value })} placeholder="Delhi" style={inputStyle} required /></div>
              <div><label style={labelStyle}>Journey Date</label><input type="date" value={busForm.doj} onChange={(e) => setBusForm({ ...busForm, doj: e.target.value })} style={inputStyle} required /></div>
              <button type="submit" disabled={searchingBuses} style={primaryBtnStyle(searchingBuses)}>
                <Search size={15} /> {searchingBuses ? 'Searching...' : 'Search Buses'}
              </button>
            </div>
            <datalist id="bus-city-options">
              {busCities.map((c, idx) => <option key={idx} value={c.cityName || c.name || c.CityName || c} />)}
            </datalist>
          </form>

          {buses.length > 0 && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: '20px', alignItems: 'start' }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                {buses.map((b, idx) => {
                  const sel = selectedBus?.routeScheduleId === b.routeScheduleId;
                  return (
                    <div key={b.routeScheduleId || idx} style={{ ...cardStyle, borderColor: sel ? '#00D5FF' : '#17385D', background: sel ? 'rgba(0, 213, 255, 0.08)' : '#0B1B32', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap' }}>
                      <div>
                        <strong style={{ color: '#FFFFFF', fontSize: '14px' }}>{b.operatorName || 'Bus Operator'}</strong>
                        <div style={{ fontSize: '12px', color: '#6B87A8' }}>{b.busType || 'AC Sleeper / Seater'}</div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '6px', fontSize: '12.5px', color: '#E2E8F0' }}>
                          <span>Dep: <strong>{b.departureTime}</strong></span>
                          <ArrowRight size={12} style={{ color: '#00D5FF' }} />
                          <span>Arr: <strong>{b.arrivalTime}</strong></span>
                          <span style={{ color: '#00E599', fontWeight: '700' }}>{b.availableSeats ?? 0} left</span>
                        </div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
                        <div style={{ textAlign: 'right' }}>
                          <div style={{ fontSize: '17px', fontWeight: '900', color: '#FFFFFF' }}>{formatINR(b.fare || b.fares?.[0] || 0)}</div>
                          <div style={{ fontSize: '11px', color: '#6B87A8' }}>Starting Fare</div>
                        </div>
                        <button type="button" onClick={() => handleLoadSeats(b)} style={{ ...primaryBtnStyle(false), width: 'auto', height: '38px', fontSize: '12.5px' }}>
                          Select Seats
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div style={cardStyle}>
                <div style={{ fontSize: '15px', fontWeight: '800', color: '#FFFFFF' }}>Seat Selection &amp; Checkout</div>
                {loadingSeats && <div style={{ color: '#00D5FF', fontSize: '13px' }}>Loading bus seat layout...</div>}
                {!loadingSeats && !seatLayout && (
                  <div style={{ ...subCardStyle, color: '#6B87A8', fontSize: '12.5px' }}>
                    Pick a bus from search results to choose seats and boarding point.
                  </div>
                )}

                {seatLayout && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '8px', maxHeight: '220px', overflowY: 'auto' }}>
                      {(seatLayout.seats || []).map((seat, i) => {
                        const seatCode = String(seat.id || seat.seatName || seat.name || i + 1);
                        const isPicked = selectedSeats.some((s) => String(s.id || s.seatName || s.name) === seatCode);
                        return (
                          <button
                            key={seatCode}
                            type="button"
                            disabled={!seat.available}
                            onClick={() => toggleSeat(seat)}
                            style={{
                              padding: '8px 4px',
                              borderRadius: '8px',
                              fontSize: '11.5px',
                              fontWeight: '800',
                              cursor: seat.available ? 'pointer' : 'not-allowed',
                              border: `1px solid ${!seat.available ? '#17385D' : isPicked ? '#00E599' : seat.ladiesSeat ? '#F472B6' : '#214C7C'}`,
                              background: !seat.available ? '#050D1B' : isPicked ? '#00E599' : seat.ladiesSeat ? 'rgba(244, 114, 182, 0.14)' : '#071426',
                              color: !seat.available ? '#475569' : isPicked ? '#050D1B' : '#FFFFFF'
                            }}
                          >
                            <div>{seatCode}</div>
                            <div style={{ fontSize: '9.5px', opacity: 0.85 }}>{formatINR(seat.fare || selectedBus?.fare || 0)}</div>
                          </button>
                        );
                      })}
                    </div>

                    {selectedSeats.length > 0 && (
                      <div style={{ borderTop: '1px solid #17385D', paddingTop: '12px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12.5px' }}>
                          <span style={{ color: '#A9BDD7' }}>Selected Seats:</span>
                          <strong style={{ color: '#FFFFFF' }}>{selectedSeats.map((s) => s.id || s.seatName || s.name).join(', ')}</strong>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px' }}>
                          <span style={{ color: '#A9BDD7' }}>Total Fare:</span>
                          <strong style={{ color: '#00E599' }}>{formatINR(busTotalFare)}</strong>
                        </div>

                        {(selectedBus?.boardingPoints || []).length > 0 && (
                          <select value={boardingPointId} onChange={(e) => setBoardingPointId(e.target.value)} style={selectStyle}>
                            {selectedBus.boardingPoints.map((bp, idx) => (
                              <option key={idx} value={bp.id || bp.bpId}>{bp.location} ({bp.time})</option>
                            ))}
                          </select>
                        )}

                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                          <input value={busPax.customerName} onChange={(e) => setBusPax({ ...busPax, customerName: e.target.value })} placeholder="First Name" style={inputStyle} />
                          <input value={busPax.customerLastName} onChange={(e) => setBusPax({ ...busPax, customerLastName: e.target.value })} placeholder="Last Name" style={inputStyle} />
                          <input type="number" value={busPax.age} onChange={(e) => setBusPax({ ...busPax, age: e.target.value })} placeholder="Age" style={inputStyle} />
                          <select value={busPax.sex} onChange={(e) => setBusPax({ ...busPax, sex: e.target.value })} style={selectStyle}>
                            <option value="M">Male</option>
                            <option value="F">Female</option>
                          </select>
                        </div>
                        <input value={busPax.customerPhone} onChange={(e) => setBusPax({ ...busPax, customerPhone: e.target.value.replace(/\D/g, '').slice(0, 10) })} placeholder="10-digit Mobile" style={inputStyle} />
                        <input type="email" value={busPax.customerEmail} onChange={(e) => setBusPax({ ...busPax, customerEmail: e.target.value })} placeholder="Email" style={inputStyle} />

                        {!blockedResult ? (
                          <button type="button" onClick={handleBlockBusSeats} disabled={blockingBus} style={primaryBtnStyle(blockingBus)}>
                            {blockingBus ? 'Blocking Seats...' : 'Block Seats & Continue'}
                          </button>
                        ) : (
                          <div style={{ ...subCardStyle, borderColor: 'rgba(0, 229, 153, 0.4)', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                            <div style={{ fontSize: '12px', color: '#00E599', fontWeight: '700' }}>
                              Seats Blocked! Key: <span style={{ fontFamily: 'monospace' }}>{blockedResult.key}</span>
                            </div>
                            <input type="password" maxLength={6} value={busMpin} onChange={(e) => setBusMpin(e.target.value.replace(/\D/g, ''))} placeholder="Enter MPIN (4-6 digits)" style={inputStyle} />
                            <button type="button" onClick={handleBookBusTicket} disabled={bookingBus} style={emeraldBtnStyle(bookingBus)}>
                              {bookingBus ? 'Confirming Ticket...' : `Pay ${formatINR(busTotalFare)} & Book Ticket`}
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      )}

      {/* BOOKINGS HISTORY TAB */}
      {activeTab === 'bookings' && (
        <div style={cardStyle}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '15px', fontWeight: '800', color: '#FFFFFF' }}>
              <Ticket size={17} style={{ color: '#00D5FF' }} /> My Flight &amp; Bus Bookings
            </div>
            <button type="button" onClick={loadBaseData} style={secondaryBtnStyle(false)}>
              <RefreshCw size={13} /> Refresh
            </button>
          </div>
          {bookings.length === 0 ? (
            <div style={{ ...subCardStyle, textAlign: 'center', color: '#6B87A8', fontSize: '13px', padding: '26px' }}>
              No flight or bus bookings yet.
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {bookings.map((b) => (
                <div key={b.id} style={{ ...subCardStyle, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      <span style={statusBadgeStyle('pending')}>{b.travel_type}</span>
                      <strong style={{ color: '#FFFFFF', fontSize: '14px' }}>{b.origin} &rarr; {b.destination}</strong>
                      <span style={{ fontSize: '12px', color: '#A9BDD7', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                        <Calendar size={12} /> {b.journey_date}
                      </span>
                    </div>
                    <div style={{ fontFamily: 'monospace', fontSize: '11.5px', color: '#6B87A8', marginTop: '4px' }}>
                      Ref: {b.agent_id} {b.pnr ? `| PNR: ${b.pnr}` : ''} {b.ets_ticket_no ? `| ETS: ${b.ets_ticket_no}` : ''}
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                    <div style={{ textAlign: 'right' }}>
                      <div style={{ fontWeight: '800', color: '#FFFFFF', fontSize: '14px' }}>{formatINR(b.amount)}</div>
                      <span style={statusBadgeStyle(b.status)}>{b.status}</span>
                    </div>
                    {b.travel_type === 'BUS' && b.status === 'success' && b.ets_ticket_no && (
                      <button type="button" onClick={() => { setCancelModal(b); setCancelSeatsInput(''); }} style={{ ...secondaryBtnStyle(false), color: '#FF6B6B', borderColor: 'rgba(255, 77, 77, 0.4)' }}>
                        <XCircle size={13} /> Cancel
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Cancel Bus Ticket Modal */}
      {cancelModal && (
        <div style={{ position: 'fixed', inset: 0, zIndex: 9999, background: 'rgba(2, 8, 20, 0.78)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px' }}>
          <form onSubmit={handleCancelBusSubmit} style={{ ...cardStyle, width: '100%', maxWidth: '420px', borderColor: '#214C7C' }}>
            <h3 style={{ margin: 0, fontSize: '16px', fontWeight: '800', color: '#FFFFFF' }}>
              Cancel Bus Ticket ({cancelModal.ets_ticket_no})
            </h3>
            <p style={{ margin: 0, fontSize: '12.5px', color: '#A9BDD7' }}>
              Enter comma-separated seat numbers to cancel (e.g., 12 or 12,13):
            </p>
            <input value={cancelSeatsInput} onChange={(e) => setCancelSeatsInput(e.target.value)} placeholder="e.g., 12, 13" style={inputStyle} required />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
              <button type="button" onClick={() => setCancelModal(null)} style={secondaryBtnStyle(false)}>Close</button>
              <button type="submit" disabled={cancellingBus} style={{ ...primaryBtnStyle(cancellingBus), width: 'auto', background: '#EF4444' }}>
                {cancellingBus ? 'Cancelling...' : 'Confirm Cancellation'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
