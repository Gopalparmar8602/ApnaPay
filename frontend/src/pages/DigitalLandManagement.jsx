import React, { useEffect, useRef, useState } from "react";
import { Map, LandPlot, Plus, CheckCircle2, XCircle, Clock, Search, RefreshCw, FileText, Building2, AlertCircle } from "lucide-react";
import api from "../services/api";

export default function DigitalLandManagement() {
  const [data, setData] = useState({ projects: [], holdings: [], orders: [], summary: {} });
  const [loading, setLoading] = useState(true);
  const [showModal, setShowModal] = useState(false);
  const [form, setForm] = useState({
    title: "",
    location: "",
    zone: "Zone A - Commercial",
    plot_size_sqft: 1200,
    price_per_sqft: 4500,
    total_plots: 20
  });
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const [orderFilter, setOrderFilter] = useState("all");
  const [orderSearch, setOrderSearch] = useState("");
  const [activeCard, setActiveCard] = useState(null);
  const [actionLoadingId, setActionLoadingId] = useState(null);
  const [rejectModalOrder, setRejectModalOrder] = useState(null);
  const [rejectReason, setRejectReason] = useState("");

  const catalogRef = useRef(null);
  const registryRef = useRef(null);
  const ordersRef = useRef(null);

  const scrollToSection = (ref) => {
    setTimeout(() => {
      ref?.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 40);
  };

  const handleCardSelect = (cardKey) => {
    setActiveCard(cardKey);
    if (cardKey === "projects") {
      scrollToSection(catalogRef);
    } else if (cardKey === "investors") {
      scrollToSection(registryRef);
    } else {
      setOrderFilter(cardKey); // 'all' | 'approved' | 'pending' | 'rejected'
      scrollToSection(ordersRef);
    }
  };

  const fetchLand = async () => {
    setLoading(true);
    try {
      const res = await api.get("/admin/land");
      setData(res.data);
    } catch (err) {
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchLand();
  }, []);

  const handleCreate = async (e) => {
    e.preventDefault();
    setSubmitting(true);
    setFeedback(null);
    try {
      const res = await api.post("/admin/land/projects", form);
      if (res.data.success) {
        setFeedback({ type: "success", text: res.data.message });
        setShowModal(false);
        setForm({
          title: "",
          location: "",
          zone: "Zone A - Commercial",
          plot_size_sqft: 1200,
          price_per_sqft: 4500,
          total_plots: 20
        });
        fetchLand();
      }
    } catch (err) {
      setFeedback({ type: "error", text: err.response?.data?.message || "Failed to list digital land project." });
    } finally {
      setSubmitting(false);
    }
  };

  const handleApproveOrder = async (order) => {
    setActionLoadingId(order.id);
    setFeedback(null);
    try {
      const res = await api.post(`/land/admin/orders/${order.id}/approve`);
      if (res.data?.success) {
        setFeedback({
          type: "success",
          text: res.data.message || `Order #LND-${order.id} approved and user notified.`
        });
        await fetchLand();
      }
    } catch (err) {
      setFeedback({
        type: "error",
        text: err.response?.data?.message || `Failed to approve order #LND-${order.id}.`
      });
    } finally {
      setActionLoadingId(null);
    }
  };

  const handleRejectSubmit = async (e) => {
    e.preventDefault();
    if (!rejectModalOrder) return;
    const reason = rejectReason.trim();
    if (!reason) {
      setFeedback({ type: "error", text: "Please enter a rejection reason." });
      return;
    }
    setActionLoadingId(rejectModalOrder.id);
    setFeedback(null);
    try {
      const res = await api.post(`/land/admin/orders/${rejectModalOrder.id}/reject`, { reason });
      if (res.data?.success) {
        setFeedback({
          type: "success",
          text: res.data.message || `Order #LND-${rejectModalOrder.id} rejected and user notified.`
        });
        setRejectModalOrder(null);
        setRejectReason("");
        await fetchLand();
      }
    } catch (err) {
      setFeedback({
        type: "error",
        text: err.response?.data?.message || `Failed to reject order #LND-${rejectModalOrder.id}.`
      });
    } finally {
      setActionLoadingId(null);
    }
  };

  const projects = data.projects || [];
  const orders = data.orders || [];
  const totalListings = projects.length;
  const totalHoldings = data.holdings?.length || 0;
  const totalUnitsAll = projects.reduce((acc, p) => acc + Number(p.total_plots || p.total_units || 0), 0);
  const totalAvailableAll = projects.reduce((acc, p) => acc + Number(p.available_units || 0), 0);
  const totalSoldAll = projects.reduce((acc, p) => acc + Number(p.plots_sold || 0), 0);
  const pendingCount = orders.filter((o) => String(o.status || "").toLowerCase() === "pending").length;
  const approvedCount = orders.filter((o) => String(o.status || "").toLowerCase() === "approved").length;
  const rejectedCount = orders.filter((o) => String(o.status || "").toLowerCase() === "rejected").length;
  const totalUnitsOrdered = orders.reduce((acc, o) => acc + Number(o.units || 0), 0);
  const totalVolume = orders
    .filter((o) => String(o.status || "").toLowerCase() !== "rejected")
    .reduce((acc, o) => acc + Number(o.amount || o.total_amount || 0), 0);
  const approvedVolume = orders
    .filter((o) => String(o.status || "").toLowerCase() === "approved")
    .reduce((acc, o) => acc + Number(o.amount || o.total_amount || 0), 0);
  const statusFilteredOrders = orderFilter === "all"
    ? orders
    : orders.filter((o) => String(o.status || "").toLowerCase() === orderFilter);
  const q = orderSearch.trim().toLowerCase();
  const filteredOrders = !q
    ? statusFilteredOrders
    : statusFilteredOrders.filter((o) =>
        String(o.id || "").includes(q) ||
        String(o.order_reference || "").toLowerCase().includes(q) ||
        String(o.user_id || "").includes(q) ||
        String(o.user_name || "").toLowerCase().includes(q) ||
        String(o.user_email || "").toLowerCase().includes(q) ||
        String(o.project_name || "").toLowerCase().includes(q)
      );

  return (
    <div className="dashboard-content">
      <div className="page-heading">
        <div>
          <h1>Module 13: Digital Land Management</h1>
          <p>Manage tokenized virtual real estate plots, project land listings, user plot ownership registry, and asset deeds.</p>
        </div>
        <div style={{ display: "flex", gap: "10px" }}>
          <button className="refresh-btn" onClick={fetchLand}>
            <RefreshCw size={14} className={loading ? "spin" : ""} /> Refresh Listings
          </button>
          <button className="btn-save" onClick={() => setShowModal(true)} style={{ display: "flex", alignItems: "center", gap: "6px" }}>
            <Plus size={16} /> List New Land Plot
          </button>
        </div>
      </div>

      {feedback && (
        <div style={{
          padding: "12px 16px",
          borderRadius: "8px",
          marginBottom: "18px",
          background: feedback.type === "success" ? "#0b3d20" : "#3d1010",
          border: `1px solid ${feedback.type === "success" ? "#1b8744" : "#a82424"}`,
          color: feedback.type === "success" ? "#75f0a0" : "#ff9e9e"
        }}>
          {feedback.text}
        </div>
      )}

      {/* KPI Cards (Click any card to jump directly to its records) */}
      <div className="stats-grid" style={{ marginBottom: "24px" }}>
        <div
          className="stat-card blue"
          style={{
            cursor: "pointer",
            outline: activeCard === "projects" ? "2px solid #38bdf8" : "none"
          }}
          onClick={() => handleCardSelect("projects")}
          title="View All Land Projects"
        >
          <div className="stat-top">
            <span className="stat-title">Total Digital Lands</span>
            <div className="stat-icon"><Map size={20} /></div>
          </div>
          <h2>{totalListings} Projects</h2>
          <small>{totalUnitsAll.toLocaleString("en-IN")} total • {totalSoldAll.toLocaleString("en-IN")} sold • {totalAvailableAll.toLocaleString("en-IN")} avail</small>
        </div>

        <div
          className="stat-card green"
          style={{
            cursor: "pointer",
            outline: activeCard === "all" ? "2px solid #34d399" : "none"
          }}
          onClick={() => handleCardSelect("all")}
          title="View All Land Orders"
        >
          <div className="stat-top">
            <span className="stat-title">Total Land Orders</span>
            <div className="stat-icon"><LandPlot size={20} /></div>
          </div>
          <h2>{orders.length} Orders</h2>
          <small>₹{(totalVolume / 100000).toFixed(2)} Lakhs • {totalUnitsOrdered.toLocaleString("en-IN")} units</small>
        </div>

        <div
          className="stat-card green"
          style={{
            cursor: "pointer",
            outline: activeCard === "approved" ? "2px solid #10b981" : "none"
          }}
          onClick={() => handleCardSelect("approved")}
          title="View Approved Orders"
        >
          <div className="stat-top">
            <span className="stat-title">Total Approved</span>
            <div className="stat-icon"><CheckCircle2 size={20} /></div>
          </div>
          <h2>{approvedCount} Approved</h2>
          <small>₹{(approvedVolume / 100000).toFixed(2)} Lakhs settled</small>
        </div>

        <div
          className="stat-card orange"
          style={{
            cursor: "pointer",
            outline: activeCard === "pending" ? "2px solid #f59e0b" : "none"
          }}
          onClick={() => handleCardSelect("pending")}
          title="View Pending Orders"
        >
          <div className="stat-top">
            <span className="stat-title">Total Pending</span>
            <div className="stat-icon"><Clock size={20} /></div>
          </div>
          <h2>{pendingCount} Pending</h2>
          <small>Awaiting admin approval</small>
        </div>

        <div
          className="stat-card red"
          style={{
            cursor: "pointer",
            outline: activeCard === "rejected" ? "2px solid #f87171" : "none"
          }}
          onClick={() => handleCardSelect("rejected")}
          title="View Rejected Orders"
        >
          <div className="stat-top">
            <span className="stat-title">Total Rejected</span>
            <div className="stat-icon"><XCircle size={20} /></div>
          </div>
          <h2>{rejectedCount} Rejected</h2>
          <small>Refunded with reason</small>
        </div>

        <div
          className="stat-card purple"
          style={{
            cursor: "pointer",
            outline: activeCard === "investors" ? "2px solid #a78bfa" : "none"
          }}
          onClick={() => handleCardSelect("investors")}
          title="View Registered Plot Owners"
        >
          <div className="stat-top">
            <span className="stat-title">Registered Plot Owners</span>
            <div className="stat-icon"><Building2 size={20} /></div>
          </div>
          <h2>{totalHoldings} Investors</h2>
          <small>100% digital deed verified</small>
        </div>
      </div>

      {/* Projects Catalog Table */}
      <div ref={catalogRef} className="table-card" style={{ marginBottom: "24px", scrollMarginTop: "16px" }}>
        <div className="table-toolbar">
          <h3 style={{ fontSize: "16px", fontWeight: "700" }}>Tokenized Digital Land Plots Catalog</h3>
        </div>

        <div className="table-wrapper">
          <table className="users-table">
            <thead>
              <tr>
                <th>Project Title</th>
                <th>Location</th>
                <th>Zoning</th>
                <th>Plot Size</th>
                <th>Rate / Sq.Ft</th>
                <th>Valuation (INR)</th>
                <th>Inventory</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {data.projects?.map((p) => (
                <tr key={p.id}>
                  <td><strong>{p.title}</strong></td>
                  <td>{p.location}</td>
                  <td>
                    <span style={{ fontSize: "11px", background: "#132847", padding: "4px 8px", borderRadius: "4px", color: "#60a5fa" }}>
                      {p.zone}
                    </span>
                  </td>
                  <td>{p.plot_size_sqft} sq.ft</td>
                  <td>₹{Number(p.price_per_sqft).toLocaleString()}</td>
                  <td>
                    <strong style={{ color: "#38bdf8", fontSize: "14px" }}>
                      ₹{Number(p.total_price).toLocaleString("en-IN")}
                    </strong>
                  </td>
                  <td>
                    <small style={{ color: "#94a3b8" }}>{p.plots_sold} / {p.total_plots} Sold</small>
                  </td>
                  <td>
                    <span className={`badge-pill ${["AVAILABLE", "ACTIVE"].includes(String(p.status || "").toUpperCase()) ? "active" : "pending"}`}>
                      {p.status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr", gap: "20px" }}>
        {/* User Land Holdings Registry */}
        <div ref={registryRef} className="table-card" style={{ scrollMarginTop: "16px" }}>
          <div className="table-toolbar">
            <h3 style={{ fontSize: "15px", fontWeight: "700" }}>Plot Ownership Registry</h3>
          </div>
          <div className="table-wrapper">
            <table className="users-table">
              <thead>
                <tr>
                  <th>User ID &amp; Investor</th>
                  <th>Area / Units</th>
                  <th>Deed Certificate</th>
                  <th>Valuation</th>
                </tr>
              </thead>
              <tbody>
                {data.holdings?.map((h) => (
                  <tr key={h.id}>
                    <td>
                      <strong>{h.full_name}</strong>{" "}
                      <span style={{ fontSize: "11px", color: "#38bdf8", fontWeight: 600 }}>(User ID: #{h.user_id})</span>
                      <div style={{ fontSize: "11px", color: "#64748b" }}>{h.project_title}</div>
                    </td>
                    <td><code>{h.plot_number}</code></td>
                    <td>
                      <span style={{ fontSize: "11px", color: "#34d399", display: "inline-flex", alignItems: "center", gap: "4px" }}>
                        <FileText size={12} /> {h.deed_certificate}
                      </span>
                    </td>
                    <td>
                      <strong style={{ color: "#38bdf8" }}>₹{Number(h.invested_amount).toLocaleString("en-IN")}</strong>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        {/* Recent Land Orders & Approvals */}
        <div ref={ordersRef} className="table-card" style={{ scrollMarginTop: "16px" }}>
          <div className="table-toolbar" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "12px" }}>
            <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
              {[
                { id: "all", label: "All Orders", count: orders.length },
                { id: "pending", label: "Pending Approval", count: pendingCount },
                { id: "approved", label: "Approved", count: approvedCount },
                { id: "rejected", label: "Rejected", count: rejectedCount }
              ].map((tab) => {
                const isActive = orderFilter === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setOrderFilter(tab.id)}
                    style={{
                      display: "inline-flex",
                      alignItems: "center",
                      gap: "8px",
                      padding: "7px 14px",
                      borderRadius: "10px",
                      fontSize: "12.5px",
                      fontWeight: 700,
                      cursor: "pointer",
                      border: isActive
                        ? "1px solid #00A8FF"
                        : tab.id === "pending"
                        ? "1px solid rgba(245, 158, 11, 0.35)"
                        : "1px solid #1e3a5f",
                      background: isActive
                        ? "linear-gradient(135deg, #087BFF, #00A8FF)"
                        : tab.id === "pending"
                        ? "rgba(245, 158, 11, 0.12)"
                        : "#0b172c",
                      color: isActive ? "#ffffff" : tab.id === "pending" ? "#f59e0b" : "#cbd5e1"
                    }}
                  >
                    <span>{tab.label}</span>
                    <span
                      style={{
                        padding: "1px 7px",
                        borderRadius: "999px",
                        fontSize: "11px",
                        background: isActive ? "rgba(255,255,255,0.22)" : "rgba(148,163,184,0.16)",
                        color: isActive ? "#ffffff" : "#e2e8f0"
                      }}
                    >
                      {tab.count}
                    </span>
                  </button>
                );
              })}
            </div>

            <div style={{ display: "flex", gap: "8px", alignItems: "center", flex: "1 1 260px", maxWidth: "360px" }}>
              <div style={{ position: "relative", flex: 1 }}>
                <Search size={14} style={{ position: "absolute", left: "12px", top: "50%", transform: "translateY(-50%)", color: "#64748b" }} />
                <input
                  type="text"
                  value={orderSearch}
                  onChange={(e) => setOrderSearch(e.target.value)}
                  placeholder="Search by order ref, user or project..."
                  style={{
                    width: "100%",
                    background: "#08152b",
                    border: "1px solid #1e3a5f",
                    color: "#e2ecff",
                    padding: "8px 12px 8px 34px",
                    borderRadius: "10px",
                    fontSize: "12.5px"
                  }}
                />
              </div>
            </div>
          </div>

          <div className="table-wrapper">
            <table className="users-table">
              <thead>
                <tr>
                  <th>Order ID</th>
                  <th>Customer Details</th>
                  <th>Project Name</th>
                  <th>Quantity</th>
                  <th>Price/Unit</th>
                  <th>Total Amount</th>
                  <th>Order Date</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {filteredOrders.length === 0 ? (
                  <tr>
                    <td colSpan="9" style={{ textAlign: "center", padding: "24px", color: "#64748b" }}>
                      No land orders found for this filter.
                    </td>
                  </tr>
                ) : (
                  filteredOrders.map((ord) => {
                    const status = String(ord.status || "pending").toLowerCase();
                    const isBusy = actionLoadingId === ord.id;
                    const formattedDate = ord.created_at
                      ? new Date(ord.created_at).toLocaleString("en-IN", {
                          day: "2-digit",
                          month: "short",
                          year: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                          hour12: true
                        })
                      : "—";
                    return (
                      <tr key={ord.id}>
                        <td>
                          <div style={{ color: "#38bdf8", fontWeight: 700, fontSize: "12px", lineHeight: 1.35 }}>
                            {ord.order_reference || `#LND-${ord.id}`}
                          </div>
                          <div style={{ fontSize: "11px", color: "#64748b", marginTop: "2px" }}>
                            ID: #{ord.id}
                          </div>
                        </td>
                        <td>
                          <strong>{ord.user_name}</strong>{" "}
                          <span style={{ fontSize: "11px", color: "#38bdf8", fontWeight: 600 }}>(User ID: #{ord.user_id})</span>
                          {ord.user_email && (
                            <div style={{ fontSize: "11px", color: "#64748b" }}>{ord.user_email}</div>
                          )}
                        </td>
                        <td>
                          <div style={{ fontSize: "12.5px", fontWeight: 700 }}>{ord.project_name || "Digital Land"}</div>
                          {ord.location && (
                            <div style={{ fontSize: "11px", color: "#64748b" }}>{ord.location}</div>
                          )}
                        </td>
                        <td>
                          <strong>
                            {Number(ord.units || 0).toLocaleString("en-IN")} {ord.unit_name || "sqft"}
                          </strong>
                        </td>
                        <td>
                          <span style={{ color: "#cbd5e1" }}>
                            ₹{Number(ord.price_per_unit || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </span>
                        </td>
                        <td>
                          <strong style={{ color: "#10b981" }}>
                            ₹{Number(ord.amount || ord.total_amount || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </strong>
                        </td>
                        <td style={{ fontSize: "12px", color: "#cbd5e1", whiteSpace: "nowrap" }}>
                          {formattedDate}
                        </td>
                        <td>
                          <span
                            className={`badge-pill ${
                              status === "approved" ? "verified" : status === "rejected" ? "rejected" : "pending"
                            }`}
                          >
                            {status === "pending" ? "● PENDING APPROVAL" : status === "approved" ? "● APPROVED" : "● REJECTED"}
                          </span>
                          {status === "rejected" && ord.rejection_reason && (
                            <div style={{ fontSize: "11px", color: "#f87171", marginTop: "4px", maxWidth: "180px" }}>
                              Reason: {ord.rejection_reason}
                            </div>
                          )}
                        </td>
                        <td>
                          {status === "pending" ? (
                            <div style={{ display: "flex", gap: "6px", alignItems: "center" }}>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleApproveOrder(ord)}
                                style={{
                                  display: "inline-flex",
                                  alignItems: "center",
                                  gap: "4px",
                                  padding: "5px 10px",
                                  borderRadius: "6px",
                                  fontSize: "11px",
                                  fontWeight: 600,
                                  cursor: isBusy ? "not-allowed" : "pointer",
                                  border: "1px solid rgba(16, 185, 129, 0.4)",
                                  background: "rgba(16, 185, 129, 0.14)",
                                  color: "#34d399"
                                }}
                              >
                                <CheckCircle2 size={13} />
                                {isBusy ? "..." : "Approve"}
                              </button>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => {
                                  setRejectModalOrder(ord);
                                  setRejectReason("");
                                }}
                                style={{
                                  display: "inline-flex",
                                  alignItems: "center",
                                  gap: "4px",
                                  padding: "5px 10px",
                                  borderRadius: "6px",
                                  fontSize: "11px",
                                  fontWeight: 600,
                                  cursor: isBusy ? "not-allowed" : "pointer",
                                  border: "1px solid rgba(239, 68, 68, 0.4)",
                                  background: "rgba(239, 68, 68, 0.14)",
                                  color: "#f87171"
                                }}
                              >
                                <XCircle size={13} />
                                Reject
                              </button>
                            </div>
                          ) : (
                            <span style={{ fontSize: "11px", color: "#64748b" }}>
                              {status === "approved" ? "Approved & Notified" : "Rejected & Refunded"}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Reject Order Modal */}
      {rejectModalOrder && (
        <div
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(0,0,0,0.75)",
            display: "grid",
            placeItems: "center",
            zIndex: 1000
          }}
        >
          <div
            className="table-card"
            style={{
              width: "100%",
              maxWidth: "460px",
              padding: "24px",
              background: "#0b1528",
              border: "1px solid #1f3557",
              margin: "16px"
            }}
          >
            <h3 style={{ fontSize: "17px", fontWeight: "700", marginBottom: "8px", display: "flex", alignItems: "center", gap: "8px", color: "#f87171" }}>
              <AlertCircle size={19} /> Reject Land Order #LND-{rejectModalOrder.id}
            </h3>
            <p style={{ fontSize: "12px", color: "#94a3b8", marginBottom: "14px" }}>
              Investor: <strong>{rejectModalOrder.user_name}</strong> • Amount:{" "}
              <strong>₹{Number(rejectModalOrder.amount || rejectModalOrder.total_amount || 0).toLocaleString("en-IN")}</strong>.
              Amount will be refunded to user wallet and rejection reason will be sent as a notification.
            </p>
            <form onSubmit={handleRejectSubmit} style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
              <div className="form-group">
                <label>Rejection Reason *</label>
                <textarea
                  rows={3}
                  required
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  placeholder="e.g. KYC verification pending / Plot allocation under maintenance"
                  style={{
                    width: "100%",
                    background: "#08152b",
                    border: "1px solid #1c3257",
                    color: "#e2ecff",
                    padding: "10px",
                    borderRadius: "6px",
                    fontSize: "13px"
                  }}
                />
              </div>
              <div style={{ display: "flex", justifyContent: "flex-end", gap: "10px" }}>
                <button
                  type="button"
                  onClick={() => {
                    setRejectModalOrder(null);
                    setRejectReason("");
                  }}
                  style={{
                    padding: "8px 14px",
                    borderRadius: "6px",
                    border: "1px solid #1c3257",
                    background: "transparent",
                    color: "#94a3b8",
                    cursor: "pointer"
                  }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionLoadingId === rejectModalOrder.id}
                  style={{
                    padding: "8px 16px",
                    borderRadius: "6px",
                    border: "none",
                    background: "#dc2626",
                    color: "#ffffff",
                    fontWeight: 600,
                    cursor: "pointer"
                  }}
                >
                  {actionLoadingId === rejectModalOrder.id ? "Rejecting..." : "Confirm Reject & Notify"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add New Land Plot Modal */}
      {showModal && (
        <div style={{
          position: "fixed", inset: 0, background: "rgba(0,0,0,0.75)", display: "grid", placeItems: "center", zIndex: 999
        }}>
          <div className="table-card" style={{ width: "100%", maxWidth: "520px", maxHeight: "90vh", overflowY: "auto", padding: "24px", background: "#0b1528", border: "1px solid #1f3557", margin: "16px" }}>
            <h3 style={{ fontSize: "18px", fontWeight: "700", marginBottom: "16px", display: "flex", alignItems: "center", gap: "8px" }}>
              <Map size={20} color="#087cff" /> List New Digital Land Project
            </h3>

            <form onSubmit={handleCreate} style={{ display: "flex", flexDirection: "column", gap: "14px" }}>
              <div className="form-group">
                <label>Project Title / Name</label>
                <input
                  type="text"
                  value={form.title}
                  onChange={(e) => setForm({ ...form, title: e.target.value })}
                  required
                  placeholder="e.g. Smart City Metro Phase 2"
                />
              </div>

              <div className="form-group">
                <label>Location / City Enclave</label>
                <input
                  type="text"
                  value={form.location}
                  onChange={(e) => setForm({ ...form, location: e.target.value })}
                  required
                  placeholder="e.g. Sector 128, Expressway, Noida"
                />
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
                <div className="form-group">
                  <label>Zoning Category</label>
                  <select
                    value={form.zone}
                    onChange={(e) => setForm({ ...form, zone: e.target.value })}
                    style={{
                      background: "#08152b",
                      border: "1px solid #1c3257",
                      color: "#e2ecff",
                      padding: "10px",
                      borderRadius: "6px",
                      fontSize: "13px"
                    }}
                  >
                    <option value="Zone A - Commercial">Zone A - Commercial</option>
                    <option value="Zone B - IT Corridor">Zone B - IT Corridor</option>
                    <option value="Zone C - Residential Eco">Zone C - Residential Eco</option>
                    <option value="Zone D - Mixed Tech Park">Zone D - Mixed Tech Park</option>
                  </select>
                </div>

                <div className="form-group">
                  <label>Plot Size (Sq. Ft)</label>
                  <input
                    type="number"
                    min="100"
                    value={form.plot_size_sqft}
                    onChange={(e) => setForm({ ...form, plot_size_sqft: e.target.value })}
                    required
                  />
                </div>
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}>
                <div className="form-group">
                  <label>Rate Per Sq. Ft (INR)</label>
                  <input
                    type="number"
                    min="100"
                    value={form.price_per_sqft}
                    onChange={(e) => setForm({ ...form, price_per_sqft: e.target.value })}
                    required
                  />
                </div>

                <div className="form-group">
                  <label>Total Plots Available</label>
                  <input
                    type="number"
                    min="1"
                    value={form.total_plots}
                    onChange={(e) => setForm({ ...form, total_plots: e.target.value })}
                    required
                  />
                </div>
              </div>

              <div style={{ background: "#050e1c", padding: "12px", borderRadius: "6px", fontSize: "13px", color: "#38bdf8" }}>
                Estimated Plot Valuation: <strong>₹{(Number(form.plot_size_sqft) * Number(form.price_per_sqft)).toLocaleString("en-IN")}</strong>
              </div>

              <div style={{ display: "flex", justifyContent: "flex-end", gap: "10px", marginTop: "12px" }}>
                <button type="button" className="btn-cancel" onClick={() => setShowModal(false)}>Cancel</button>
                <button type="submit" className="btn-save" disabled={submitting}>
                  {submitting ? "Listing..." : "Create Land Listing"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
