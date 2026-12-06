import React, { useEffect, useState, useCallback } from "react";
import {
  Download,
  Bell,
  BellRing,
  CheckCircle2,
  Clock,
  MessageSquare,
  Send,
  LogOut,
  WifiOff,
  RefreshCw,
} from "lucide-react";
import { apiFetch } from "../lib/api.js";
import { getOrCacheStudentQr } from "../lib/qr.js";
import { isPushSupported, subscribeStudentToPush } from "../lib/push.js";

export default function StudentDashboard({ user, config, onLogout, onDashboardDisabled }) {
  const [participant, setParticipant] = useState(null);
  const [rounds, setRounds] = useState([]);
  const [queries, setQueries] = useState([]);
  const [qrDataUrl, setQrDataUrl] = useState("");
  const [qrFromCache, setQrFromCache] = useState(false);

  // Support form
  const [category, setCategory] = useState("Logistics");
  const [message, setMessage] = useState("");
  const [submittingQuery, setSubmittingQuery] = useState(false);
  const [queryNotice, setQueryNotice] = useState("");

  // Push status
  const [pushState, setPushState] = useState(
    typeof Notification !== "undefined" && Notification.permission === "granted"
      ? "subscribed"
      : "idle"
  );
  const [pushError, setPushError] = useState("");

  const loadData = useCallback(async () => {
    try {
      const [meData, qData] = await Promise.all([
        apiFetch("/api/student/me"),
        apiFetch("/api/student/queries"),
      ]);
      setParticipant(meData.participant);
      setRounds(meData.rounds || []);
      setQueries(qData.queries || []);

      if (meData.participant?.qr_token) {
        const { dataUrl, fromCache } = await getOrCacheStudentQr(
          meData.participant.reg_number,
          meData.participant.qr_token
        );
        setQrDataUrl(dataUrl);
        setQrFromCache(fromCache);
      }
    } catch (err) {
      if (err.status === 503 || err.data?.code === "DASHBOARD_DISABLED") {
        onDashboardDisabled?.();
      }
    }
  }, [onDashboardDisabled]);

  useEffect(() => {
    // Attempt immediate offline QR load if regNumber is already in JWT user payload
    if (user?.regNumber) {
      const cached = localStorage.getItem(`qr_${user.regNumber}`);
      if (cached) {
        setQrDataUrl(cached);
        setQrFromCache(true);
      }
    }
    loadData();
  }, [user?.regNumber, loadData]);

  async function handleEnablePush() {
    setPushError("");
    setPushState("loading");
    try {
      await subscribeStudentToPush(config?.vapidPublicKey);
      setPushState("subscribed");
    } catch (err) {
      setPushState("idle");
      setPushError(err.message);
    }
  }

  async function handleQuerySubmit(e) {
    e.preventDefault();
    setSubmittingQuery(true);
    setQueryNotice("");
    try {
      await apiFetch("/api/student/queries", {
        method: "POST",
        body: { category, message },
      });
      setMessage("");
      setQueryNotice("Support query submitted! You will be notified when resolved.");
      await loadData();
    } catch (err) {
      setQueryNotice(err.message);
    } finally {
      setSubmittingQuery(false);
    }
  }

  return (
    <div className="min-h-screen bg-gradient-to-b from-nexus-navy via-slate-950 to-slate-950 text-white pb-16">
      <header className="sticky top-0 z-20 flex items-center justify-between border-b border-slate-800/80 bg-nexus-navy/90 px-4 py-3.5 backdrop-blur">
        <div className="flex items-center gap-2.5">
          <img src="/nexus-logo.svg" alt="Nexus" className="h-8 w-8 rounded-lg" />
          <div>
            <h1 className="text-sm font-bold leading-tight">
              {config?.eventName || "Nexus Event Pass"}
            </h1>
            <p className="text-xs text-sky-400 font-mono">
              {participant?.reg_number || user?.regNumber}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={loadData}
            className="rounded-lg bg-slate-800 p-2 text-slate-300 hover:text-white"
            title="Refresh"
          >
            <RefreshCw className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={onLogout}
            className="rounded-lg bg-slate-800 p-2 text-slate-300 hover:text-white"
            title="Sign Out"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-lg px-4 pt-6 space-y-6">
        {/* Digital QR Pass Card */}
        <section className="rounded-2xl border border-sky-800/60 bg-slate-900/90 p-6 text-center shadow-2xl">
          <div className="flex items-center justify-between mb-4">
            <span className="rounded-full bg-sky-500/15 border border-sky-500/30 px-3 py-1 text-[11px] font-semibold text-sky-300">
              OFFICIAL ENTRY PASS
            </span>
            {qrFromCache && (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2.5 py-1 text-[11px] font-medium text-emerald-300">
                <WifiOff className="h-3 w-3" />
                Offline Cached
              </span>
            )}
          </div>

          <h2 className="text-xl font-bold text-white">{participant?.name || user?.name}</h2>
          <p className="text-sm text-sky-400 font-mono mt-0.5">
            {participant?.reg_number || user?.regNumber}
          </p>

          <div className="my-5 inline-flex items-center justify-center rounded-2xl bg-white p-4 shadow-inner">
            {qrDataUrl ? (
              <img
                src={qrDataUrl}
                alt="Your Nexus QR Pass"
                className="h-60 w-60 object-contain"
              />
            ) : (
              <div className="h-60 w-60 flex items-center justify-center text-slate-500 text-xs">
                Generating branded QR...
              </div>
            )}
          </div>

          {qrDataUrl && (
            <div>
              <a
                href={qrDataUrl}
                download={`nexus-pass-${participant?.reg_number || "qr"}.png`}
                className="inline-flex items-center gap-2 rounded-xl bg-nexus-ocean hover:bg-sky-500 px-5 py-2.5 text-sm font-semibold text-white transition"
              >
                <Download className="h-4 w-4" />
                Save QR Pass PNG
              </a>
            </div>
          )}
        </section>

        {/* Web Push Opt-In */}
        {isPushSupported() && (
          <section className="rounded-2xl border border-slate-800 bg-slate-900/80 p-4 flex items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              {pushState === "subscribed" ? (
                <BellRing className="h-5 w-5 text-emerald-400 shrink-0 mt-0.5" />
              ) : (
                <Bell className="h-5 w-5 text-sky-400 shrink-0 mt-0.5" />
              )}
              <div>
                <p className="text-sm font-semibold text-white">Live Event Notifications</p>
                <p className="text-xs text-slate-400">
                  Instant alerts for check-in receipts, schedule broadcasts & support updates.
                </p>
                {pushError && <p className="text-xs text-amber-400 mt-1">{pushError}</p>}
              </div>
            </div>
            <button
              type="button"
              disabled={pushState === "loading" || pushState === "subscribed"}
              onClick={handleEnablePush}
              className={`shrink-0 rounded-xl px-3.5 py-2 text-xs font-semibold transition ${
                pushState === "subscribed"
                  ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                  : "bg-sky-600 hover:bg-sky-500 text-white"
              }`}
            >
              {pushState === "subscribed"
                ? "Enabled"
                : pushState === "loading"
                ? "Enabling..."
                : "Enable"}
            </button>
          </section>
        )}

        {/* Attendance Progress */}
        <section className="rounded-2xl border border-slate-800 bg-slate-900/80 p-5">
          <h3 className="text-sm font-bold uppercase tracking-wider text-slate-300 mb-3">
            Round Attendance Progress
          </h3>
          <div className="space-y-2.5">
            {rounds.map((r) => {
              const verified = Boolean(r.checked_in_at);
              return (
                <div
                  key={r.id}
                  className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/70 px-4 py-3"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-white">{r.name}</span>
                      {r.is_active === 1 && (
                        <span className="rounded bg-sky-500/20 px-1.5 py-0.5 text-[10px] font-bold text-sky-300">
                          LIVE
                        </span>
                      )}
                    </div>
                    {verified && (
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        Verified at {new Date(r.checked_in_at).toLocaleTimeString()}
                      </p>
                    )}
                  </div>
                  {verified ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 px-2.5 py-1 text-xs font-semibold text-emerald-300">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Verified
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-full bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-400">
                      <Clock className="h-3.5 w-3.5" />
                      Pending
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </section>

        {/* Student Support Desk */}
        <section className="rounded-2xl border border-slate-800 bg-slate-900/80 p-5">
          <h3 className="text-sm font-bold uppercase tracking-wider text-slate-300 mb-3 flex items-center gap-2">
            <MessageSquare className="h-4 w-4 text-sky-400" />
            Support Desk
          </h3>

          <form onSubmit={handleQuerySubmit} className="space-y-3 mb-5">
            <div className="grid grid-cols-3 gap-2">
              {["Logistics", "Attendance Error", "General"].map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategory(cat)}
                  className={`rounded-xl py-2 px-2 text-xs font-semibold border transition ${
                    category === cat
                      ? "bg-nexus-ocean border-sky-400 text-white"
                      : "bg-slate-950 border-slate-800 text-slate-400 hover:text-white"
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
            <textarea
              required
              rows={3}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="Describe your issue (e.g., missed check-in scan, room location)..."
              className="w-full rounded-xl border border-slate-800 bg-slate-950 p-3 text-sm text-white placeholder-slate-500 focus:border-sky-500 focus:outline-none"
            />
            <button
              type="submit"
              disabled={submittingQuery}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-sky-600 hover:bg-sky-500 py-2.5 text-sm font-semibold text-white transition disabled:opacity-50"
            >
              <Send className="h-4 w-4" />
              {submittingQuery ? "Submitting..." : "Submit Query"}
            </button>
            {queryNotice && <p className="text-xs text-sky-300">{queryNotice}</p>}
          </form>

          {queries.length > 0 && (
            <div className="space-y-2.5 border-t border-slate-800 pt-4">
              {queries.map((q) => (
                <div key={q.id} className="rounded-xl bg-slate-950/70 border border-slate-800 p-3.5">
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-xs font-semibold text-sky-400">{q.category}</span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
                        q.status === "RESOLVED"
                          ? "bg-emerald-500/20 text-emerald-300"
                          : q.status === "IN_PROGRESS"
                          ? "bg-amber-500/20 text-amber-300"
                          : "bg-slate-800 text-slate-300"
                      }`}
                    >
                      {q.status}
                    </span>
                  </div>
                  <p className="text-sm text-slate-200">{q.message}</p>
                  {q.admin_response && (
                    <div className="mt-2 rounded-lg bg-sky-950/60 border border-sky-800/50 p-2.5 text-xs text-sky-100">
                      <span className="font-semibold text-sky-300">Admin Reply: </span>
                      {q.admin_response}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
