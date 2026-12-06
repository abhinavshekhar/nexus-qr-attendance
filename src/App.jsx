import React, { useEffect, useState, useCallback } from "react";
import { apiFetch, getAuthToken, setAuthToken } from "./lib/api.js";
import LoginPage from "./components/LoginPage.jsx";
import AdminHub from "./components/AdminHub.jsx";
import OcScanner from "./components/OcScanner.jsx";
import StudentDashboard from "./components/StudentDashboard.jsx";
import DashboardDisabled from "./components/DashboardDisabled.jsx";

export default function App() {
  const [config, setConfig] = useState(null);
  const [user, setUser] = useState(null);
  const [studentDashboardEnabled, setStudentDashboardEnabled] = useState(true);
  const [adminView, setAdminView] = useState("hub"); // "hub" | "scanner"
  const [booting, setBooting] = useState(true);

  const bootstrap = useCallback(async () => {
    try {
      const publicCfg = await apiFetch("/api/config/public");
      setConfig(publicCfg);
      setStudentDashboardEnabled(Boolean(publicCfg.enableStudentDashboard));

      if (getAuthToken()) {
        try {
          const me = await apiFetch("/api/auth/me");
          setUser(me.user);
          setStudentDashboardEnabled(Boolean(me.studentDashboardEnabled));
        } catch {
          setAuthToken("");
          setUser(null);
        }
      }
    } finally {
      setBooting(false);
    }
  }, []);

  useEffect(() => {
    bootstrap();
  }, [bootstrap]);

  function handleLogout() {
    setAuthToken("");
    setUser(null);
    setAdminView("hub");
  }

  function handleLoginSuccess(session) {
    setUser(session.user);
    setStudentDashboardEnabled(Boolean(session.studentDashboardEnabled));
  }

  if (booting) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-950 text-sky-400 text-sm">
        Loading Nexus Event Platform...
      </div>
    );
  }

  if (!user) {
    return <LoginPage config={config} onLoginSuccess={handleLoginSuccess} />;
  }

  if (user.role === "ADMIN") {
    if (adminView === "scanner") {
      return (
        <OcScanner
          user={user}
          onLogout={handleLogout}
          onSwitchToAdmin={() => setAdminView("hub")}
        />
      );
    }
    return (
      <AdminHub
        user={user}
        config={config}
        onLogout={handleLogout}
        onOpenScanner={() => setAdminView("scanner")}
      />
    );
  }

  if (user.role === "OC") {
    return <OcScanner user={user} onLogout={handleLogout} />;
  }

  // STUDENT role — gated by ENABLE_STUDENT_DASHBOARD flag
  if (!studentDashboardEnabled) {
    return <DashboardDisabled user={user} onLogout={handleLogout} />;
  }

  return (
    <StudentDashboard
      user={user}
      config={config}
      onLogout={handleLogout}
      onDashboardDisabled={() => setStudentDashboardEnabled(false)}
    />
  );
}
