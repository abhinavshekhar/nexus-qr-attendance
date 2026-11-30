import React, { useEffect, useState, useCallback, useRef } from "react";
import Papa from "papaparse";
import {
  LayoutDashboard,
  Users,
  Mail,
  Layers,
  MessageSquare,
  FileSpreadsheet,
  Shield,
  UploadCloud,
  Play,
  Square,
  RotateCcw,
  Trash2,
  Download,
  QrCode,
  Megaphone,
  AlertTriangle,
  CheckCircle2,
  LogOut,
  Plus,
  RefreshCw,
} from "lucide-react";
import { apiFetch, getAuthToken } from "../lib/api.js";
import { generateNexusQrDataUrl } from "../lib/qr.js";

const NAV_ITEMS = [
  { id: "dashboard", label: "Dashboard", icon: LayoutDashboard },
  { id: "participants", label: "Participants", icon: Users },
  { id: "queue", label: "Queue", icon: Mail },
  { id: "rounds", label: "Rounds", icon: Layers },
  { id: "queries", label: "Queries", icon: MessageSquare },
  { id: "logs", label: "Logs", icon: FileSpreadsheet },
  { id: "staff", label: "Staff", icon: Shield },
];

export default function AdminHub({ user, config, onLogout, onOpenScanner }) {
  const [tab, setTab] = useState("dashboard");
  const [stats, setStats] = useState(null);
  const [participants, setParticipants] = useState([]);
  const [rounds, setRounds] = useState([]);
  const [queries, setQueries] = useState([]);
  const [logs, setLogs] = useState([]);
  const [staff, setStaff] = useState([]);
  const [toast, setToast] = useState("");

  // Participant filters & CSV import
  const [pSearch, setPSearch] = useState("");
  const [pStatus, setPStatus] = useState("");
  const [importSummary, setImportSummary] = useState(null);
  const [dragging, setDragging] = useState(false);

  // Queue worker state (1 email every 2.5 seconds)
  const [queueRunning, setQueueRunning] = useState(false);
  const [queueProgress, setQueueProgress] = useState({ done: 0, total: 0, currentEmail: "" });
  const stopQueueRef = useRef(false);

  // Rounds form
  const [newRoundName, setNewRoundName] = useState("");
  const [newRoundActive, setNewRoundActive] = useState(false);

  // Staff form
  const [staffForm, setStaffForm] = useState({ name: "", email: "", role: "OC" });

  // Log filter
  const [logRoundId, setLogRoundId] = useState("");

  // Modals: Reset Progress & Push Broadcast
  const [resetOpen, setResetOpen] = useState(false);
  const [resetPhrase, setResetPhrase] = useState("");
  const [broadcastOpen, setBroadcastOpen] = useState(false);
  const [broadcastForm, setBroadcastForm] = useState({ title: "", body: "" });

  // Query replies map
  const [replyDrafts, setReplyDrafts] = useState({});

  const showToast = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(""), 3500);
  };

  const loadStats = useCallback(async () => {
    try {
      const data = await apiFetch("/api/admin/stats");
      setStats(data);
    } catch {
      // ignore
    }
  }, []);

  const loadParticipants = useCallback(async () => {
    const params = new URLSearchParams();
    if (pSearch.trim()) params.set("search", pSearch.trim());
    if (pStatus) params.set("status", pStatus);
    const data = await apiFetch(`/api/admin/participants?${params.toString()}`);
    setParticipants(data.participants || []);
  }, [pSearch, pStatus]);

  const loadRounds = useCallback(async () => {
    const data = await apiFetch("/api/admin/rounds");
    setRounds(data.rounds || []);
  }, []);

  const loadQueries = useCallback(async () => {
    const data = await apiFetch("/api/admin/queries");
    setQueries(data.queries || []);
  }, []);

  const loadLogs = useCallback(async () => {
    const url = logRoundId ? `/api/admin/logs?roundId=${encodeURIComponent(logRoundId)}` : "/api/admin/logs";
    const data = await apiFetch(url);
    setLogs(data.logs || []);
  }, [logRoundId]);

  const loadStaff = useCallback(async () => {
    const data = await apiFetch("/api/admin/staff");
    setStaff(data.staff || []);
  }, []);

  // Poll dashboard stats every 5s
  useEffect(() => {
    loadStats();
    const timer = setInterval(loadStats, 5000);
    return () => clearInterval(timer);
  }, [loadStats]);

  useEffect(() => {
    if (tab === "participants" || tab === "queue") loadParticipants();
    if (tab === "rounds" || tab === "logs") loadRounds();
    if (tab === "queries") loadQueries();
    if (tab === "logs") loadLogs();
    if (tab === "staff") loadStaff();
  }, [tab, loadParticipants, loadRounds, loadQueries, loadLogs, loadStaff]);

  // CSV Import Handler
  function handleCsvFile(file) {
    if (!file) return;
    Papa.parse(file, {
      header: true,
      skipEmptyLines: true,
      complete: async (results) => {
        try {
          const summary = await apiFetch("/api/admin/participants/import", {
            method: "POST",
            body: { rows: results.data },
          });
          setImportSummary(summary);
          showToast(`Imported ${summary.inserted} participants (${summary.skippedDuplicates} duplicates skipped).`);
          loadParticipants();
          loadStats();
        } catch (err) {
          showToast(err.message);
        }
      },
      error: (err) => showToast(`CSV parse error: ${err.message}`),
    });
  }

  // Throttled Queue Processor (1 email per 2.5 seconds -> Cloudflare Worker -> Google Apps Script)
  async function runQueue(targetStatus = "PENDING") {
    const data = await apiFetch(`/api/admin/participants?status=${targetStatus}`);
    const list = data.participants || [];
    if (list.length === 0) {
      showToast(`No ${targetStatus} participants in the queue.`);
      return;
    }

    stopQueueRef.current = false;
    setQueueRunning(true);
    setQueueProgress({ done: 0, total: list.length, currentEmail: "" });

    let sentCount = 0;
    let failCount = 0;

    for (let i = 0; i < list.length; i++) {
      if (stopQueueRef.current) break;
      const p = list[i];
      setQueueProgress({ done: i, total: list.length, currentEmail: p.email });

      try {
        const qrPngBase64 = await generateNexusQrDataUrl(p.qr_token, 600);
        await apiFetch(`/api/admin/queue/dispatch/${p.id}`, {
          method: "POST",
          body: { qrPngBase64 },
        });
        sentCount++;
      } catch (err) {
        failCount++;
        if (String(err.message).includes("GAS_EMAIL_WEBHOOK_URL")) {
          showToast(err.message);
          break;
        }
      }

      setQueueProgress({ done: i + 1, total: list.length, currentEmail: p.email });
      loadParticipants();
      loadStats();

      // Rate-limit: wait 2.5 seconds between Gmail sends
      if (i < list.length - 1 && !stopQueueRef.current) {
        await new Promise((resolve) => setTimeout(resolve, 2500));
      }
    }

    setQueueRunning(false);
    showToast(`Queue batch complete: ${sentCount} sent, ${failCount} failed.`);
  }

  async function handleDownloadQr(p) {
    const dataUrl = await generateNexusQrDataUrl(p.qr_token, 600);
    const a = document.createElement("a");
    a.href = dataUrl;
    a.download = `nexus-qr-${p.reg_number}.png`;
    a.click();
  }

  async function handleCreateRound(e) {
    e.preventDefault();
    if (!newRoundName.trim()) return;
    await apiFetch("/api/admin/rounds", {
      method: "POST",
      body: { name: newRoundName.trim(), setActive: newRoundActive },
    });
    setNewRoundName("");
    setNewRoundActive(false);
    loadRounds();
    loadStats();
    showToast("Round created.");
  }

  async function handleActivateRound(id) {
    await apiFetch(`/api/admin/rounds/${id}/activate`, { method: "PATCH" });
    loadRounds();
    loadStats();
    showToast("Active attendance round updated.");
  }

  async function handleUpdateQuery(id, status) {
    await apiFetch(`/api/admin/queries/${id}`, {
      method: "PATCH",
      body: { status, adminResponse: replyDrafts[id] || "" },
    });
    loadQueries();
    loadStats();
    showToast(`Query marked as ${status}.`);
  }

  async function handleAddStaff(e) {
    e.preventDefault();
    await apiFetch("/api/admin/staff", { method: "POST", body: staffForm });
    setStaffForm({ name: "", email: "", role: "OC" });
    loadStaff();
    showToast("Staff member saved.");
  }

  async function handleResetProgress(e) {
    e.preventDefault();
    try {
      await apiFetch("/api/admin/system/reset", {
        method: "POST",
        body: { confirmation: resetPhrase.trim() },
      });
      setResetOpen(false);
      setResetPhrase("");
      loadStats();
      loadParticipants();
      loadLogs();
      showToast("Attendance logs cleared & email statuses reset to PENDING.");
    } catch (err) {
      showToast(err.message);
    }
  }

  async function handleBroadcast(e) {
    e.preventDefault();
    try {
      const res = await apiFetch("/api/admin/broadcast", {
        method: "POST",
        body: broadcastForm,
      });
      setBroadcastOpen(false);
      setBroadcastForm({ title: "", body: "" });
      showToast(`Push sent to ${res.sent}/${res.totalSubscriptions} devices.`);
    } catch (err) {
      showToast(err.message);
    }
  }

  async function handleExportCsv() {
    const token = getAuthToken();
    const url = logRoundId
      ? `/api/admin/logs/export?roundId=${encodeURIComponent(logRoundId)}`
      : "/api/admin/logs/export";
    const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
    const blob = await res.blob();
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `nexus-attendance-logs-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex">
      {/* Persistent Sidebar */}
      <aside className="w-60 shrink-0 border-r border-slate-800 bg-nexus-navy hidden md:flex flex-col">
        <div className="flex items-center gap-3 px-5 py-5 border-b border-slate-800/80">
          <img src="/nexus-logo.svg" alt="Nexus" className="h-9 w-9 rounded-xl" />
          <div className="min-w-0">
            <p className="text-sm font-bold text-white truncate">Nexus Admin Hub</p>
            <p className="text-[11px] text-sky-400 truncate">{user?.email}</p>
          </div>
        </div>

        <nav className="flex-1 p-3 space-y-1">
          {NAV_ITEMS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`w-full flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition ${
                tab === id
                  ? "bg-nexus-ocean text-white shadow"
                  : "text-slate-300 hover:bg-slate-800/60 hover:text-white"
              }`}
            >
              <Icon className="h-4 w-4" />
              <span>{label}</span>
              {id === "queries" && stats?.openQueries > 0 && (
                <span className="ml-auto rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] font-bold text-amber-300">
                  {stats.openQueries}
                </span>
              )}
            </button>
          ))}
        </nav>

        <div className="p-3 border-t border-slate-800/80 space-y-2">
          <button
            type="button"
            onClick={onOpenScanner}
            className="w-full flex items-center justify-center gap-2 rounded-xl bg-sky-500/15 border border-sky-500/30 py-2.5 text-xs font-semibold text-sky-300 hover:bg-sky-500/25 transition"
          >
            <QrCode className="h-4 w-4" />
            Open OC Scanner
          </button>
          <button
            type="button"
            onClick={onLogout}
            className="w-full flex items-center justify-center gap-2 rounded-xl bg-slate-800/80 py-2 text-xs font-medium text-slate-300 hover:text-white transition"
          >
            <LogOut className="h-4 w-4" />
            Sign Out
          </button>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Header */}
        <header className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 bg-slate-950/90 px-6 py-3.5 backdrop-blur">
          <div className="flex items-center gap-3">
            <h2 className="text-lg font-bold text-white capitalize">{tab}</h2>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-sky-500/15 border border-sky-500/40 px-3 py-1 text-xs font-semibold text-sky-300">
              <span className="h-2 w-2 rounded-full bg-emerald-400 animate-pulse" />
              Active: {stats?.activeRound?.name || "None"}
            </span>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setBroadcastOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-indigo-600/20 border border-indigo-500/40 px-3.5 py-2 text-xs font-semibold text-indigo-200 hover:bg-indigo-600/30 transition"
            >
              <Megaphone className="h-3.5 w-3.5" />
              Broadcast Push
            </button>
            <button
              type="button"
              onClick={() => setResetOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-red-600/15 border border-red-500/40 px-3.5 py-2 text-xs font-semibold text-red-300 hover:bg-red-600/25 transition"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Clear Progress / Reset Logs
            </button>
          </div>
        </header>

        {/* Mobile Tab Strip */}
        <div className="flex md:hidden overflow-x-auto gap-1.5 border-b border-slate-800 bg-nexus-navy px-3 py-2">
          {NAV_ITEMS.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`shrink-0 rounded-lg px-3 py-1.5 text-xs font-semibold ${
                tab === id ? "bg-nexus-ocean text-white" : "text-slate-400"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Toast */}
        {toast && (
          <div className="mx-6 mt-4 rounded-xl border border-sky-500/40 bg-sky-950/80 px-4 py-2.5 text-sm text-sky-100">
            {toast}
          </div>
        )}

        {/* Tab Bodies */}
        <main className="flex-1 p-6 overflow-y-auto space-y-6">
          {/* ---------------- DASHBOARD ---------------- */}
          {tab === "dashboard" && (
            <>
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <StatCard label="Total Registered" value={stats?.totalParticipants ?? 0} sub={`${stats?.walkIns ?? 0} walk-ins`} />
                <StatCard
                  label="Active Round Check-Ins"
                  value={stats?.activeRoundCheckIns ?? 0}
                  sub={stats?.activeRound?.name || "No active round"}
                  accent="emerald"
                />
                <StatCard
                  label="Emails Sent / Pending"
                  value={`${stats?.emailSummary?.SENT ?? 0} / ${stats?.emailSummary?.PENDING ?? 0}`}
                  sub={`${stats?.emailSummary?.FAILED ?? 0} failed`}
                  accent="sky"
                />
                <StatCard
                  label="Open Support Queries"
                  value={stats?.openQueries ?? 0}
                  sub={`${stats?.pushSubscribers ?? 0} push subscribers`}
                  accent="amber"
                />
              </div>

              <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
                <div className="flex items-center justify-between mb-4">
                  <h3 className="text-sm font-bold uppercase tracking-wider text-slate-300">
                    Real-Time Check-In Feed (Auto-Refreshes every 5s)
                  </h3>
                  <button
                    type="button"
                    onClick={loadStats}
                    className="inline-flex items-center gap-1 text-xs text-sky-400 hover:text-sky-300"
                  >
                    <RefreshCw className="h-3.5 w-3.5" /> Refresh
                  </button>
                </div>

                {(stats?.recentFeed || []).length === 0 ? (
                  <p className="text-sm text-slate-500 py-8 text-center">
                    No check-ins recorded yet. Open the OC Scanner to begin scanning QR passes.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-800">
                    {stats.recentFeed.map((row) => (
                      <div key={row.id} className="flex items-center justify-between py-3 text-sm">
                        <div>
                          <span className="font-semibold text-white">{row.participant_name}</span>
                          <span className="ml-2 font-mono text-xs text-sky-400">{row.reg_number}</span>
                          <p className="text-xs text-slate-400">
                            {row.round_name} • {row.check_in_method}
                          </p>
                        </div>
                        <span className="text-xs text-slate-400 font-mono">
                          {new Date(row.checked_in_at).toLocaleTimeString()}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}

          {/* ---------------- PARTICIPANTS & CSV IMPORT ---------------- */}
          {tab === "participants" && (
            <>
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragging(false);
                  handleCsvFile(e.dataTransfer.files?.[0]);
                }}
                className={`rounded-2xl border-2 border-dashed p-7 text-center transition ${
                  dragging
                    ? "border-sky-400 bg-sky-950/40"
                    : "border-slate-700 bg-slate-900/60 hover:border-slate-600"
                }`}
              >
                <UploadCloud className="mx-auto h-10 w-10 text-sky-400 mb-2" />
                <p className="text-sm font-semibold text-white">
                  Drag & Drop Participant CSV here (Columns: Name, Registration Number, Email)
                </p>
                <p className="text-xs text-slate-400 mt-1">
                  Auto-trims whitespace, uppercases Reg Numbers, deduplicates existing records, and assigns UUID v4 QR tokens with PENDING status.
                </p>
                <label className="mt-4 inline-block cursor-pointer rounded-xl bg-nexus-ocean hover:bg-sky-500 px-4 py-2 text-xs font-semibold text-white transition">
                  Choose CSV File
                  <input
                    type="file"
                    accept=".csv,text/csv"
                    className="hidden"
                    onChange={(e) => handleCsvFile(e.target.files?.[0])}
                  />
                </label>
                {importSummary && (
                  <p className="mt-3 text-xs text-emerald-300">
                    Last Import: {importSummary.inserted} inserted • {importSummary.skippedDuplicates}{" "}
                    duplicates skipped • {importSummary.invalidRows} invalid rows.
                  </p>
                )}
              </div>

              <div className="flex flex-wrap gap-3">
                <input
                  type="text"
                  value={pSearch}
                  onChange={(e) => setPSearch(e.target.value)}
                  placeholder="Search name, reg number, email..."
                  className="flex-1 min-w-[220px] rounded-xl border border-slate-800 bg-slate-900 px-3.5 py-2 text-sm text-white focus:border-sky-500 focus:outline-none"
                />
                <select
                  value={pStatus}
                  onChange={(e) => setPStatus(e.target.value)}
                  className="rounded-xl border border-slate-800 bg-slate-900 px-3.5 py-2 text-sm text-white"
                >
                  <option value="">All Email Statuses</option>
                  <option value="PENDING">PENDING</option>
                  <option value="QUEUED">QUEUED</option>
                  <option value="SENT">SENT</option>
                  <option value="FAILED">FAILED</option>
                </select>
              </div>

              <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/70">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-slate-800 bg-slate-900 text-xs uppercase text-slate-400">
                    <tr>
                      <th className="px-4 py-3">Reg No</th>
                      <th className="px-4 py-3">Name</th>
                      <th className="px-4 py-3">Email</th>
                      <th className="px-4 py-3">Email Status</th>
                      <th className="px-4 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/80">
                    {participants.map((p) => (
                      <tr key={p.id} className="hover:bg-slate-800/30">
                        <td className="px-4 py-3 font-mono text-xs text-sky-400">
                          {p.reg_number}
                          {p.is_walk_in === 1 && (
                            <span className="ml-1.5 rounded bg-indigo-500/20 px-1.5 py-0.5 text-[10px] text-indigo-300">
                              WALK-IN
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3 font-medium text-white">{p.name}</td>
                        <td className="px-4 py-3 text-slate-300">{p.email}</td>
                        <td className="px-4 py-3">
                          <StatusBadge status={p.email_status} />
                        </td>
                        <td className="px-4 py-3 text-right space-x-2">
                          <button
                            type="button"
                            onClick={() => handleDownloadQr(p)}
                            className="inline-flex items-center gap-1 rounded-lg bg-slate-800 hover:bg-slate-700 px-2.5 py-1.5 text-xs text-sky-300"
                          >
                            <QrCode className="h-3.5 w-3.5" /> PNG
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await apiFetch(`/api/admin/participants/${p.id}`, { method: "DELETE" });
                              loadParticipants();
                              loadStats();
                            }}
                            className="rounded-lg bg-red-950/60 hover:bg-red-900/60 p-1.5 text-red-300"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {/* ---------------- EMAIL QUEUE ---------------- */}
          {tab === "queue" && (
            <div className="space-y-5">
              <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6">
                <div className="flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <h3 className="text-base font-bold text-white">
                      Rate-Limited Email Pass Dispatcher (1 Email / 2.5s)
                    </h3>
                    <p className="text-xs text-slate-400 mt-1">
                      Renders each participant&apos;s 600×600 Nexus branded QR code and dispatches via
                      your Cloudflare Worker → Google Apps Script Gmail CID relay.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {!queueRunning ? (
                      <>
                        <button
                          type="button"
                          onClick={() => runQueue("PENDING")}
                          className="inline-flex items-center gap-2 rounded-xl bg-nexus-ocean hover:bg-sky-500 px-4 py-2.5 text-xs font-bold text-white transition"
                        >
                          <Play className="h-4 w-4" />
                          Flush Pending Queue ({stats?.emailSummary?.PENDING ?? 0})
                        </button>
                        <button
                          type="button"
                          onClick={() => runQueue("FAILED")}
                          className="inline-flex items-center gap-2 rounded-xl bg-amber-600 hover:bg-amber-500 px-4 py-2.5 text-xs font-bold text-white transition"
                        >
                          <RotateCcw className="h-4 w-4" />
                          Retry Failed ({stats?.emailSummary?.FAILED ?? 0})
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          stopQueueRef.current = true;
                        }}
                        className="inline-flex items-center gap-2 rounded-xl bg-red-600 hover:bg-red-500 px-4 py-2.5 text-xs font-bold text-white"
                      >
                        <Square className="h-4 w-4" />
                        Pause Queue
                      </button>
                    )}
                  </div>
                </div>

                {!config?.emailRelayConfigured && (
                  <div className="mt-4 rounded-xl border border-amber-500/40 bg-amber-950/40 p-3 text-xs text-amber-200">
                    <strong>Setup needed:</strong> Deploy <code className="font-mono">gas/EmailRelay.gs</code>{" "}
                    and set <code className="font-mono">GAS_EMAIL_WEBHOOK_URL</code> in Cloudflare Pages
                    Environment Variables before flushing the queue.
                  </div>
                )}

                {queueRunning && (
                  <div className="mt-5">
                    <div className="flex justify-between text-xs text-sky-300 mb-1.5">
                      <span>Sending: {queueProgress.currentEmail}</span>
                      <span>
                        {queueProgress.done} / {queueProgress.total}
                      </span>
                    </div>
                    <div className="h-2.5 w-full rounded-full bg-slate-800 overflow-hidden">
                      <div
                        className="h-full bg-gradient-to-r from-nexus-ocean to-sky-400 transition-all"
                        style={{
                          width: `${
                            queueProgress.total
                              ? Math.round((queueProgress.done / queueProgress.total) * 100)
                              : 0
                          }%`,
                        }}
                      />
                    </div>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <StatCard label="Pending" value={stats?.emailSummary?.PENDING ?? 0} />
                <StatCard label="Queued" value={stats?.emailSummary?.QUEUED ?? 0} accent="sky" />
                <StatCard label="Sent" value={stats?.emailSummary?.SENT ?? 0} accent="emerald" />
                <StatCard label="Failed" value={stats?.emailSummary?.FAILED ?? 0} accent="amber" />
              </div>

              {participants.some((p) => p.email_status === "FAILED") && (
                <div className="rounded-2xl border border-red-900/50 bg-slate-900/70 p-4">
                  <h4 className="text-xs font-bold uppercase text-red-300 mb-3">Failed Deliveries</h4>
                  <div className="space-y-2">
                    {participants
                      .filter((p) => p.email_status === "FAILED")
                      .map((p) => (
                        <div
                          key={p.id}
                          className="flex items-center justify-between rounded-xl bg-slate-950 p-3 text-xs"
                        >
                          <div>
                            <span className="font-semibold text-white">{p.email}</span>
                            <span className="ml-2 text-red-400">{p.email_error}</span>
                          </div>
                        </div>
                      ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ---------------- ROUNDS ---------------- */}
          {tab === "rounds" && (
            <div className="space-y-5 max-w-3xl">
              <form
                onSubmit={handleCreateRound}
                className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-800 bg-slate-900/70 p-4"
              >
                <input
                  required
                  type="text"
                  value={newRoundName}
                  onChange={(e) => setNewRoundName(e.target.value)}
                  placeholder="e.g., Round 2: Lunch Distribution"
                  className="flex-1 min-w-[220px] rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white focus:border-sky-500 focus:outline-none"
                />
                <label className="flex items-center gap-2 text-xs text-slate-300">
                  <input
                    type="checkbox"
                    checked={newRoundActive}
                    onChange={(e) => setNewRoundActive(e.target.checked)}
                    className="rounded"
                  />
                  Set active immediately
                </label>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 rounded-xl bg-nexus-ocean hover:bg-sky-500 px-4 py-2.5 text-sm font-semibold text-white"
                >
                  <Plus className="h-4 w-4" /> Add Round
                </button>
              </form>

              <div className="space-y-3">
                {rounds.map((r) => (
                  <div
                    key={r.id}
                    className={`flex items-center justify-between rounded-2xl border p-4 ${
                      r.is_active === 1
                        ? "border-emerald-500/50 bg-emerald-950/20"
                        : "border-slate-800 bg-slate-900/70"
                    }`}
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <h4 className="font-bold text-white">{r.name}</h4>
                        {r.is_active === 1 && (
                          <span className="rounded-full bg-emerald-500/20 px-2.5 py-0.5 text-[10px] font-bold text-emerald-300">
                            ACTIVE ROUND
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-400 mt-0.5">
                        {r.check_in_count} verified check-ins
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      {r.is_active !== 1 && (
                        <button
                          type="button"
                          onClick={() => handleActivateRound(r.id)}
                          className="rounded-xl bg-sky-600 hover:bg-sky-500 px-3.5 py-2 text-xs font-semibold text-white"
                        >
                          Activate
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={async () => {
                          await apiFetch(`/api/admin/rounds/${r.id}`, { method: "DELETE" });
                          loadRounds();
                          loadStats();
                        }}
                        className="rounded-xl bg-slate-800 hover:bg-red-900/60 p-2 text-slate-400 hover:text-red-300"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* ---------------- QUERIES ---------------- */}
          {tab === "queries" && (
            <div className="space-y-4 max-w-4xl">
              {queries.length === 0 ? (
                <p className="text-sm text-slate-500">No student support queries yet.</p>
              ) : (
                queries.map((q) => (
                  <div
                    key={q.id}
                    className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-bold text-white">{q.participant_name}</span>
                        <span className="ml-2 font-mono text-xs text-sky-400">{q.reg_number}</span>
                        <span className="ml-2 rounded bg-slate-800 px-2 py-0.5 text-xs text-slate-300">
                          {q.category}
                        </span>
                      </div>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
                          q.status === "RESOLVED"
                            ? "bg-emerald-500/20 text-emerald-300"
                            : q.status === "IN_PROGRESS"
                            ? "bg-amber-500/20 text-amber-300"
                            : "bg-sky-500/20 text-sky-300"
                        }`}
                      >
                        {q.status}
                      </span>
                    </div>
                    <p className="text-sm text-slate-200">{q.message}</p>

                    <div className="flex flex-wrap gap-2 pt-2">
                      <input
                        type="text"
                        value={replyDrafts[q.id] ?? q.admin_response ?? ""}
                        onChange={(e) =>
                          setReplyDrafts({ ...replyDrafts, [q.id]: e.target.value })
                        }
                        placeholder="Write response to notify student..."
                        className="flex-1 min-w-[220px] rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white focus:border-sky-500 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => handleUpdateQuery(q.id, "IN_PROGRESS")}
                        className="rounded-xl bg-amber-600/30 border border-amber-500/40 px-3 py-2 text-xs font-semibold text-amber-200"
                      >
                        In Progress
                      </button>
                      <button
                        type="button"
                        onClick={() => handleUpdateQuery(q.id, "RESOLVED")}
                        className="inline-flex items-center gap-1 rounded-xl bg-emerald-600 hover:bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-white"
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" /> Resolve
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {/* ---------------- LOGS & CSV EXPORT ---------------- */}
          {tab === "logs" && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <select
                  value={logRoundId}
                  onChange={(e) => setLogRoundId(e.target.value)}
                  className="rounded-xl border border-slate-800 bg-slate-900 px-3.5 py-2 text-sm text-white"
                >
                  <option value="">All Rounds</option>
                  {rounds.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={handleExportCsv}
                  className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 px-4 py-2 text-xs font-bold text-white"
                >
                  <Download className="h-4 w-4" />
                  Export Attendance CSV
                </button>
              </div>

              <div className="overflow-x-auto rounded-2xl border border-slate-800 bg-slate-900/70">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-slate-800 bg-slate-900 text-xs uppercase text-slate-400">
                    <tr>
                      <th className="px-4 py-3">Time</th>
                      <th className="px-4 py-3">Reg No</th>
                      <th className="px-4 py-3">Participant</th>
                      <th className="px-4 py-3">Round</th>
                      <th className="px-4 py-3">Method</th>
                      <th className="px-4 py-3">Scanned By</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/80">
                    {logs.map((l) => (
                      <tr key={l.id}>
                        <td className="px-4 py-3 font-mono text-xs text-slate-400">
                          {new Date(l.checked_in_at).toLocaleString()}
                        </td>
                        <td className="px-4 py-3 font-mono text-xs text-sky-400">{l.reg_number}</td>
                        <td className="px-4 py-3 text-white">{l.participant_name}</td>
                        <td className="px-4 py-3 text-slate-300">{l.round_name}</td>
                        <td className="px-4 py-3 text-xs text-slate-400">{l.check_in_method}</td>
                        <td className="px-4 py-3 text-xs text-slate-400">{l.scanned_by_email}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* ---------------- STAFF MANAGEMENT ---------------- */}
          {tab === "staff" && (
            <div className="space-y-5 max-w-3xl">
              <form
                onSubmit={handleAddStaff}
                className="grid sm:grid-cols-4 gap-3 rounded-2xl border border-slate-800 bg-slate-900/70 p-4"
              >
                <input
                  required
                  type="text"
                  value={staffForm.name}
                  onChange={(e) => setStaffForm({ ...staffForm, name: e.target.value })}
                  placeholder="Staff Name"
                  className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                />
                <input
                  required
                  type="email"
                  value={staffForm.email}
                  onChange={(e) => setStaffForm({ ...staffForm, email: e.target.value })}
                  placeholder="Google Email"
                  className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                />
                <select
                  value={staffForm.role}
                  onChange={(e) => setStaffForm({ ...staffForm, role: e.target.value })}
                  className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                >
                  <option value="OC">OC (Scanner)</option>
                  <option value="ADMIN">ADMIN (Full Hub)</option>
                </select>
                <button
                  type="submit"
                  className="rounded-xl bg-nexus-ocean hover:bg-sky-500 px-4 py-2 text-sm font-semibold text-white"
                >
                  Save Staff
                </button>
              </form>

              <div className="space-y-2.5">
                {staff.map((s) => (
                  <div
                    key={s.id}
                    className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900/70 px-4 py-3"
                  >
                    <div>
                      <p className="font-semibold text-white">{s.name}</p>
                      <p className="text-xs text-slate-400">{s.email}</p>
                    </div>
                    <div className="flex items-center gap-3">
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
                          s.role === "ADMIN"
                            ? "bg-sky-500/20 text-sky-300"
                            : "bg-indigo-500/20 text-indigo-300"
                        }`}
                      >
                        {s.role}
                      </span>
                      <button
                        type="button"
                        onClick={async () => {
                          await apiFetch(`/api/admin/staff/${s.id}`, { method: "DELETE" });
                          loadStaff();
                        }}
                        className="text-slate-400 hover:text-red-400"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </main>
      </div>

      {/* Clear Progress / Reset Logs Confirmation Modal */}
      {resetOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-red-500/40 bg-slate-900 p-6 shadow-2xl">
            <div className="flex items-center gap-3 text-red-400 mb-3">
              <AlertTriangle className="h-6 w-6 shrink-0" />
              <h3 className="text-lg font-bold text-white">Clear Progress / Reset Logs</h3>
            </div>
            <p className="text-sm text-slate-300 leading-relaxed">
              This will permanently wipe all <strong>attendance_logs</strong> and reset every
              participant&apos;s email queue status back to <strong>PENDING</strong> for a clean
              dry-run or new event.
            </p>
            <form onSubmit={handleResetProgress} className="mt-4 space-y-3">
              <label className="block text-xs text-slate-400">
                Type <code className="font-mono font-bold text-red-300">RESET</code> to confirm:
              </label>
              <input
                required
                type="text"
                value={resetPhrase}
                onChange={(e) => setResetPhrase(e.target.value)}
                placeholder="RESET"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm font-mono text-white focus:border-red-500 focus:outline-none"
              />
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => {
                    setResetOpen(false);
                    setResetPhrase("");
                  }}
                  className="rounded-xl bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={resetPhrase.trim() !== "RESET"}
                  className="rounded-xl bg-red-600 hover:bg-red-500 px-4 py-2 text-xs font-bold text-white disabled:opacity-40"
                >
                  Confirm Full Reset
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Event-Wide Web Push Broadcast Modal */}
      {broadcastOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-indigo-500/40 bg-slate-900 p-6 shadow-2xl">
            <h3 className="text-lg font-bold text-white mb-1 flex items-center gap-2">
              <Megaphone className="h-5 w-5 text-indigo-400" />
              Event-Wide Web Push Broadcast
            </h3>
            <p className="text-xs text-slate-400 mb-4">
              Sends an instant browser notification to all opted-in participants (
              {stats?.pushSubscribers ?? 0} active).
            </p>
            <form onSubmit={handleBroadcast} className="space-y-3">
              <input
                required
                type="text"
                value={broadcastForm.title}
                onChange={(e) => setBroadcastForm({ ...broadcastForm, title: e.target.value })}
                placeholder="Title (e.g., Round 2 Lunch Open!)"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white"
              />
              <textarea
                required
                rows={3}
                value={broadcastForm.body}
                onChange={(e) => setBroadcastForm({ ...broadcastForm, body: e.target.value })}
                placeholder="Message (e.g., Please proceed to Main Auditorium B with your QR pass.)"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white"
              />
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setBroadcastOpen(false)}
                  className="rounded-xl bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-300"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-xl bg-indigo-600 hover:bg-indigo-500 px-4 py-2 text-xs font-bold text-white"
                >
                  Send Broadcast
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

function StatCard({ label, value, sub, accent = "slate" }) {
  const accentMap = {
    slate: "border-slate-800 text-white",
    emerald: "border-emerald-500/30 text-emerald-300",
    sky: "border-sky-500/30 text-sky-300",
    amber: "border-amber-500/30 text-amber-300",
  };
  return (
    <div className={`rounded-2xl border bg-slate-900/70 p-4 ${accentMap[accent]}`}>
      <p className="text-xs font-medium text-slate-400">{label}</p>
      <p className="mt-1.5 text-2xl font-extrabold">{value}</p>
      {sub && <p className="mt-1 text-[11px] text-slate-400 truncate">{sub}</p>}
    </div>
  );
}

function StatusBadge({ status }) {
  const styles = {
    PENDING: "bg-slate-800 text-slate-300",
    QUEUED: "bg-sky-500/20 text-sky-300",
    SENT: "bg-emerald-500/20 text-emerald-300",
    FAILED: "bg-red-500/20 text-red-300",
  };
  return (
    <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${styles[status] || styles.PENDING}`}>
      {status}
    </span>
  );
}
