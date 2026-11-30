import React, { useEffect, useRef, useState } from "react";
import { ShieldCheck, QrCode, Users, AlertCircle } from "lucide-react";
import { apiFetch, setAuthToken } from "../lib/api.js";

export default function LoginPage({ config, onLoginSuccess }) {
  const googleBtnRef = useRef(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!config?.googleClientId) return;

    let attempts = 0;
    const initGsi = () => {
      if (window.google?.accounts?.id && googleBtnRef.current) {
        window.google.accounts.id.initialize({
          client_id: config.googleClientId,
          callback: async (response) => {
            setError("");
            setLoading(true);
            try {
              const data = await apiFetch("/api/auth/google", {
                method: "POST",
                body: { credential: response.credential },
              });
              setAuthToken(data.token);
              onLoginSuccess(data);
            } catch (err) {
              setError(err.message || "Google sign-in failed.");
            } finally {
              setLoading(false);
            }
          },
        });
        googleBtnRef.current.innerHTML = "";
        window.google.accounts.id.renderButton(googleBtnRef.current, {
          theme: "filled_blue",
          size: "large",
          shape: "pill",
          width: 300,
          text: "signin_with",
        });
      } else if (attempts < 20) {
        attempts++;
        setTimeout(initGsi, 250);
      }
    };

    initGsi();
  }, [config?.googleClientId, onLoginSuccess]);

  async function handleDevLogin(role) {
    setError("");
    setLoading(true);
    try {
      const data = await apiFetch("/api/auth/dev-login", {
        method: "POST",
        body: { role },
      });
      setAuthToken(data.token);
      onLoginSuccess(data);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-nexus-navy via-slate-950 to-slate-900 p-4">
      <div className="w-full max-w-md rounded-2xl border border-sky-900/50 bg-slate-900/90 p-8 shadow-2xl backdrop-blur">
        <div className="flex flex-col items-center text-center mb-8">
          <img
            src="/nexus-logo.svg"
            alt="Nexus Club"
            className="w-16 h-16 rounded-2xl shadow-lg shadow-sky-900/40 mb-4"
          />
          <h1 className="text-2xl font-bold text-white tracking-tight">
            {config?.eventName || "Nexus Event System"}
          </h1>
          <p className="text-sm text-slate-400 mt-1">
            QR Attendance, Ticketing & Event Operations
          </p>
        </div>

        {error && (
          <div className="mb-5 flex items-start gap-2.5 rounded-xl border border-red-500/40 bg-red-950/60 p-3.5 text-sm text-red-200">
            <AlertCircle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <div className="flex flex-col items-center gap-4">
          {config?.googleClientId ? (
            <div ref={googleBtnRef} className="min-h-[44px] flex justify-center" />
          ) : (
            <div className="w-full rounded-xl border border-amber-500/30 bg-amber-950/30 p-3.5 text-xs text-amber-200 text-center">
              Set <code className="font-mono font-semibold">GOOGLE_CLIENT_ID</code> in Cloudflare
              Environment Variables to enable Google OAuth 2.0 Sign-In.
            </div>
          )}

          {loading && (
            <p className="text-xs text-sky-400 animate-pulse">Verifying identity & role...</p>
          )}
        </div>

        <div className="mt-7 grid grid-cols-3 gap-2 text-center text-[11px] text-slate-400 border-t border-slate-800 pt-5">
          <div className="flex flex-col items-center gap-1">
            <ShieldCheck className="w-4 h-4 text-sky-400" />
            <span>Admin Hub</span>
          </div>
          <div className="flex flex-col items-center gap-1">
            <QrCode className="w-4 h-4 text-sky-400" />
            <span>OC Scanner</span>
          </div>
          <div className="flex flex-col items-center gap-1">
            <Users className="w-4 h-4 text-sky-400" />
            <span>Student Pass</span>
          </div>
        </div>

        {config?.enableDevLogin && (
          <div className="mt-6 rounded-xl border border-sky-500/30 bg-slate-950/80 p-4">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-sky-400 mb-3 text-center">
              Local Dev Quick Login (ENABLE_DEV_LOGIN=true)
            </p>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                disabled={loading}
                onClick={() => handleDevLogin("ADMIN")}
                className="rounded-lg bg-sky-600 hover:bg-sky-500 py-2 text-xs font-semibold text-white transition"
              >
                Admin
              </button>
              <button
                type="button"
                disabled={loading}
                onClick={() => handleDevLogin("OC")}
                className="rounded-lg bg-indigo-600 hover:bg-indigo-500 py-2 text-xs font-semibold text-white transition"
              >
                OC Staff
              </button>
              <button
                type="button"
                disabled={loading}
                onClick={() => handleDevLogin("STUDENT")}
                className="rounded-lg bg-emerald-600 hover:bg-emerald-500 py-2 text-xs font-semibold text-white transition"
              >
                Student
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
