import React from "react";
import { ShieldOff, LogOut } from "lucide-react";

export default function DashboardDisabled({ user, onLogout }) {
  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-nexus-navy via-slate-950 to-slate-900 p-4">
      <div className="w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900/90 p-8 text-center shadow-2xl">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-sky-950 border border-sky-800">
          <ShieldOff className="h-7 w-7 text-sky-400" />
        </div>
        <h1 className="text-xl font-bold text-white">
          Dashboard is currently disabled for this event
        </h1>
        <p className="mt-2 text-sm text-slate-400 leading-relaxed">
          Signed in as <span className="text-slate-200 font-medium">{user?.email}</span>. Please use
          the QR pass sent to your registered email for event check-in.
        </p>
        <button
          type="button"
          onClick={onLogout}
          className="mt-6 inline-flex items-center gap-2 rounded-xl bg-slate-800 hover:bg-slate-700 px-4 py-2.5 text-sm font-medium text-slate-200 transition"
        >
          <LogOut className="h-4 w-4" />
          Sign Out
        </button>
      </div>
    </div>
  );
}
