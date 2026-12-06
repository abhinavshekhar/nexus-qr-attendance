import React, { useEffect, useRef, useState, useCallback } from "react";
import { Html5Qrcode } from "html5-qrcode";
import {
  Camera,
  Search,
  UserPlus,
  CheckCircle2,
  XCircle,
  LogOut,
  X,
  RefreshCw,
  LayoutDashboard,
  AlertTriangle,
} from "lucide-react";
import { apiFetch } from "../lib/api.js";
import { playSuccessFeedback, playErrorFeedback } from "../lib/feedback.js";

export default function OcScanner({ user, onLogout, onSwitchToAdmin }) {
  const [mode, setMode] = useState("camera"); // "camera" | "manual"
  const [activeRound, setActiveRound] = useState(null);
  const [checkedInCount, setCheckedInCount] = useState(0);
  const [cameraError, setCameraError] = useState("");
  const [manualToken, setManualToken] = useState("");

  // Flash overlay state
  const [flash, setFlash] = useState(null); // { type: "success"|"error", title, subtitle, meta }
  const flashTimerRef = useRef(null);
  const lastScanRef = useRef({ token: "", ts: 0 });
  const scannerRef = useRef(null);

  // Manual search state
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState([]);
  const [searching, setSearching] = useState(false);

  // Spot registration modal
  const [spotOpen, setSpotOpen] = useState(false);
  const [spotForm, setSpotForm] = useState({ name: "", regNumber: "", email: "" });
  const [spotSubmitting, setSpotSubmitting] = useState(false);

  const loadActiveRound = useCallback(async () => {
    try {
      const data = await apiFetch("/api/oc/active-round");
      setActiveRound(data.activeRound);
      setCheckedInCount(data.checkedInCount || 0);
    } catch {
      // ignore transient poll errors
    }
  }, []);

  useEffect(() => {
    loadActiveRound();
    const timer = setInterval(loadActiveRound, 10000);
    return () => clearInterval(timer);
  }, [loadActiveRound]);

  const triggerFlash = useCallback((payload) => {
    if (flashTimerRef.current) clearTimeout(flashTimerRef.current);
    setFlash(payload);
    if (payload.type === "success") playSuccessFeedback();
    else playErrorFeedback();

    flashTimerRef.current = setTimeout(() => {
      setFlash(null);
    }, 2400);
  }, []);

  const submitQrToken = useCallback(
    async (decodedText) => {
      const clean = String(decodedText || "").trim();
      if (!clean) return;

      const now = Date.now();
      if (lastScanRef.current.token === clean && now - lastScanRef.current.ts < 3000) {
        return;
      }
      lastScanRef.current = { token: clean, ts: now };

      try {
        const res = await apiFetch("/api/oc/checkin/scan", {
          method: "POST",
          body: { qrToken: clean },
        });
        setCheckedInCount((c) => c + 1);
        triggerFlash({
          type: "success",
          title: "VERIFIED",
          subtitle: `${res.participant.name} (${res.participant.regNumber})`,
          meta: `${res.round.name} • Checked in just now`,
        });
      } catch (err) {
        if (err.status === 409 && err.data?.duplicate) {
          const ts = err.data.checkedInAt
            ? new Date(err.data.checkedInAt).toLocaleTimeString()
            : "earlier";
          triggerFlash({
            type: "error",
            title: "DUPLICATE SCAN",
            subtitle: `${err.data.participant?.name || "Participant"} (${err.data.participant?.regNumber || ""})`,
            meta: `Already scanned at ${ts}`,
          });
        } else {
          triggerFlash({
            type: "error",
            title: "INVALID PASS",
            subtitle: err.message || "QR token not recognized",
            meta: "Ask student to check their email or use Manual Search",
          });
        }
      }
    },
    [triggerFlash]
  );

  // Camera lifecycle
  useEffect(() => {
    if (mode !== "camera") return;

    let cancelled = false;
    setCameraError("");

    async function startCamera() {
      try {
        const qrScanner = new Html5Qrcode("nexus-qr-reader");
        scannerRef.current = qrScanner;
        await qrScanner.start(
          { facingMode: "environment" },
          { fps: 10, qrbox: { width: 240, height: 240 } },
          (decodedText) => {
            if (!cancelled) submitQrToken(decodedText);
          },
          () => {}
        );
      } catch (err) {
        if (!cancelled) {
          setCameraError(
            "Camera unavailable or permission denied. Allow camera access or switch to Manual Search."
          );
        }
      }
    }

    startCamera();

    return () => {
      cancelled = true;
      const inst = scannerRef.current;
      scannerRef.current = null;
      if (inst) {
        inst
          .stop()
          .then(() => inst.clear())
          .catch(() => {});
      }
    };
  }, [mode, submitQrToken]);

  // Manual search debounce
  useEffect(() => {
    if (mode !== "manual") return;
    if (searchQuery.trim().length < 2) {
      setSearchResults([]);
      return;
    }
    const timer = setTimeout(async () => {
      setSearching(true);
      try {
        const data = await apiFetch(
          `/api/oc/participants/search?q=${encodeURIComponent(searchQuery.trim())}`
        );
        setSearchResults(data.participants || []);
      } catch {
        setSearchResults([]);
      } finally {
        setSearching(false);
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [mode, searchQuery]);

  async function handleManualCheckIn(participant) {
    try {
      const res = await apiFetch("/api/oc/checkin/manual", {
        method: "POST",
        body: { participantId: participant.id },
      });
      setCheckedInCount((c) => c + 1);
      setSearchResults((prev) =>
        prev.map((p) =>
          p.id === participant.id ? { ...p, active_round_checked_in_at: res.checkedInAt } : p
        )
      );
      triggerFlash({
        type: "success",
        title: "MANUAL CHECK-IN VERIFIED",
        subtitle: `${res.participant.name} (${res.participant.regNumber})`,
        meta: res.round.name,
      });
    } catch (err) {
      triggerFlash({
        type: "error",
        title: err.status === 409 ? "ALREADY CHECKED IN" : "CHECK-IN FAILED",
        subtitle: err.message,
        meta: err.data?.checkedInAt
          ? `Originally checked in at ${new Date(err.data.checkedInAt).toLocaleTimeString()}`
          : "",
      });
    }
  }

  async function handleSpotRegister(e) {
    e.preventDefault();
    setSpotSubmitting(true);
    try {
      const res = await apiFetch("/api/oc/spot-register", {
        method: "POST",
        body: spotForm,
      });
      setCheckedInCount((c) => c + 1);
      setSpotOpen(false);
      setSpotForm({ name: "", regNumber: "", email: "" });
      triggerFlash({
        type: "success",
        title: "WALK-IN REGISTERED & VERIFIED",
        subtitle: `${res.participant.name} (${res.participant.regNumber})`,
        meta: res.round.name,
      });
    } catch (err) {
      triggerFlash({
        type: "error",
        title: "SPOT REGISTRATION ERROR",
        subtitle: err.message,
        meta: "",
      });
    } finally {
      setSpotSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-slate-950 text-white flex flex-col relative">
      {/* Top Bar */}
      <header className="sticky top-0 z-20 flex items-center justify-between border-b border-slate-800 bg-nexus-navy/95 px-4 py-3 backdrop-blur">
        <div className="flex items-center gap-2.5">
          <img src="/nexus-logo.svg" alt="Nexus" className="h-8 w-8 rounded-lg" />
          <div>
            <p className="text-xs font-semibold text-sky-400 leading-none">OC SCANNER</p>
            <p className="text-sm font-bold text-white truncate max-w-[190px]">
              {activeRound ? activeRound.name : "No Active Round"}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <span className="rounded-full bg-sky-500/20 border border-sky-500/40 px-2.5 py-1 text-xs font-bold text-sky-300">
            {checkedInCount} in
          </span>
          {onSwitchToAdmin && (
            <button
              type="button"
              onClick={onSwitchToAdmin}
              title="Back to Admin Hub"
              className="rounded-lg bg-slate-800 p-2 text-slate-300 hover:text-white"
            >
              <LayoutDashboard className="h-4 w-4" />
            </button>
          )}
          <button
            type="button"
            onClick={onLogout}
            title="Sign Out"
            className="rounded-lg bg-slate-800 p-2 text-slate-300 hover:text-white"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* No Active Round Banner */}
      {!activeRound && (
        <div className="mx-4 mt-3 flex items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-950/60 p-3 text-xs text-amber-200">
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
          <span>No attendance round is active. Ask an Admin to activate a round.</span>
          <button
            type="button"
            onClick={loadActiveRound}
            className="ml-auto rounded bg-amber-500/20 px-2 py-1 text-amber-100"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Mode Switcher */}
      <div className="px-4 pt-3 pb-2">
        <div className="grid grid-cols-2 rounded-xl bg-slate-900 p-1 border border-slate-800">
          <button
            type="button"
            onClick={() => setMode("camera")}
            className={`flex items-center justify-center gap-2 rounded-lg py-2.5 text-sm font-semibold transition ${
              mode === "camera"
                ? "bg-nexus-ocean text-white shadow"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            <Camera className="h-4 w-4" />
            Camera Scan
          </button>
          <button
            type="button"
            onClick={() => setMode("manual")}
            className={`flex items-center justify-center gap-2 rounded-lg py-2.5 text-sm font-semibold transition ${
              mode === "manual"
                ? "bg-nexus-ocean text-white shadow"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            <Search className="h-4 w-4" />
            Manual Search
          </button>
        </div>
      </div>

      {/* Main Content */}
      <main className="flex-1 px-4 pb-24">
        {mode === "camera" ? (
          <div className="flex flex-col items-center gap-4 pt-2">
            <div className="relative w-full max-w-md aspect-square overflow-hidden rounded-2xl border-2 border-sky-500/50 bg-black shadow-2xl">
              <div id="nexus-qr-reader" className="w-full h-full" />
              {cameraError && (
                <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center bg-slate-950/90">
                  <Camera className="h-10 w-10 text-slate-500 mb-3" />
                  <p className="text-sm text-slate-300">{cameraError}</p>
                </div>
              )}
            </div>

            {/* Direct Token Test/Paste Fallback */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (manualToken.trim()) {
                  submitQrToken(manualToken.trim());
                  setManualToken("");
                }
              }}
              className="w-full max-w-md flex gap-2"
            >
              <input
                type="text"
                value={manualToken}
                onChange={(e) => setManualToken(e.target.value)}
                placeholder="Paste QR token manually (fallback)..."
                className="flex-1 rounded-xl border border-slate-800 bg-slate-900 px-3.5 py-2.5 text-sm text-white placeholder-slate-500 focus:border-sky-500 focus:outline-none"
              />
              <button
                type="submit"
                className="rounded-xl bg-sky-600 hover:bg-sky-500 px-4 py-2.5 text-sm font-semibold"
              >
                Verify
              </button>
            </form>
          </div>
        ) : (
          <div className="max-w-lg mx-auto pt-2">
            <div className="relative mb-4">
              <Search className="absolute left-3.5 top-3.5 h-4 w-4 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by Reg Number, Email, or Name..."
                autoFocus
                className="w-full rounded-xl border border-slate-800 bg-slate-900 pl-10 pr-4 py-3 text-sm text-white placeholder-slate-500 focus:border-sky-500 focus:outline-none"
              />
            </div>

            {searching && <p className="text-xs text-slate-400 text-center py-4">Searching...</p>}

            <div className="space-y-2.5">
              {searchResults.map((p) => {
                const alreadyIn = Boolean(p.active_round_checked_in_at);
                return (
                  <div
                    key={p.id}
                    className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-900 p-3.5"
                  >
                    <div className="min-w-0 pr-3">
                      <p className="font-semibold text-white truncate">{p.name}</p>
                      <p className="text-xs text-sky-400 font-mono">{p.reg_number}</p>
                      <p className="text-xs text-slate-400 truncate">{p.email}</p>
                    </div>
                    {alreadyIn ? (
                      <span className="shrink-0 rounded-lg bg-emerald-500/20 border border-emerald-500/40 px-3 py-1.5 text-xs font-semibold text-emerald-300">
                        Checked In
                      </span>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleManualCheckIn(p)}
                        className="shrink-0 rounded-lg bg-nexus-ocean hover:bg-sky-500 px-3.5 py-2 text-xs font-semibold text-white transition"
                      >
                        Mark Present
                      </button>
                    )}
                  </div>
                );
              })}

              {!searching && searchQuery.trim().length >= 2 && searchResults.length === 0 && (
                <p className="text-center text-sm text-slate-500 py-8">
                  No matching participant found. Tap the + button below for Spot Registration.
                </p>
              )}
            </div>
          </div>
        )}
      </main>

      {/* Floating Action Button (Spot Registration) */}
      <button
        type="button"
        onClick={() => setSpotOpen(true)}
        aria-label="Spot Registration"
        className="fixed bottom-6 right-6 z-30 flex items-center gap-2 rounded-full bg-gradient-to-r from-nexus-ocean to-sky-500 px-5 py-3.5 font-semibold text-white shadow-xl shadow-sky-900/50 hover:scale-105 transition"
      >
        <UserPlus className="h-5 w-5" />
        <span className="text-sm">Spot Reg</span>
      </button>

      {/* Instant Green / Red Verification Overlay */}
      {flash && (
        <div
          onClick={() => setFlash(null)}
          className={`fixed inset-0 z-50 flex flex-col items-center justify-center p-6 text-center transition-all ${
            flash.type === "success" ? "bg-emerald-600/95" : "bg-red-600/95"
          }`}
        >
          {flash.type === "success" ? (
            <CheckCircle2 className="h-24 w-24 text-white mb-4 animate-bounce" />
          ) : (
            <XCircle className="h-24 w-24 text-white mb-4" />
          )}
          <h2 className="text-3xl font-extrabold tracking-wide text-white">{flash.title}</h2>
          <p className="mt-2 text-xl font-semibold text-white/95">{flash.subtitle}</p>
          {flash.meta && <p className="mt-2 text-sm text-white/85">{flash.meta}</p>}
          <p className="mt-8 text-xs uppercase tracking-widest text-white/70">Tap anywhere to dismiss</p>
        </div>
      )}

      {/* Spot Registration Modal */}
      {spotOpen && (
        <div className="fixed inset-0 z-40 flex items-end sm:items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-6 shadow-2xl">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-bold text-white flex items-center gap-2">
                <UserPlus className="h-5 w-5 text-sky-400" />
                Walk-In Spot Registration
              </h3>
              <button
                type="button"
                onClick={() => setSpotOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="text-xs text-slate-400 mb-4">
              Creates a new participant with a UUID QR token and marks them checked in for{" "}
              <strong className="text-sky-300">{activeRound?.name || "the active round"}</strong>.
            </p>
            <form onSubmit={handleSpotRegister} className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">Full Name</label>
                <input
                  required
                  type="text"
                  value={spotForm.name}
                  onChange={(e) => setSpotForm({ ...spotForm, name: e.target.value })}
                  placeholder="Priya Nair"
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white focus:border-sky-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">
                  Registration Number
                </label>
                <input
                  required
                  type="text"
                  value={spotForm.regNumber}
                  onChange={(e) => setSpotForm({ ...spotForm, regNumber: e.target.value })}
                  placeholder="NX2026142"
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm uppercase text-white focus:border-sky-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-300 mb-1">Email</label>
                <input
                  required
                  type="email"
                  value={spotForm.email}
                  onChange={(e) => setSpotForm({ ...spotForm, email: e.target.value })}
                  placeholder="priya@college.edu"
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2.5 text-sm text-white focus:border-sky-500 focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={spotSubmitting}
                className="w-full mt-2 rounded-xl bg-nexus-ocean hover:bg-sky-500 py-3 text-sm font-bold text-white transition disabled:opacity-50"
              >
                {spotSubmitting ? "Registering..." : "Register & Check In Now"}
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
