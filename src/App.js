import React, { useState } from "react";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import Login               from "./pages/Login";
import Home                from "./pages/Home";
import CreateTimetable     from "./pages/CreateTimetable";
import IndividualTimetable from "./pages/IndividualTimetable";
import HodDashboard        from "./pages/HodDashboard";

/* ── Protected route wrapper ─────────────────────────────────────────────── */
function Protected({ auth, children }) {
  if (!auth) return <Navigate to="/login" replace />;
  return children;
}

/* ── App ─────────────────────────────────────────────────────────────────── */
export default function App() {
  // One-time cleanup: remove old localStorage auth so stale sessions don't bypass login
  React.useEffect(() => { localStorage.removeItem("nie_auth"); }, []);

  // Read auth from sessionStorage — clears when browser tab/window closes
  // so every new visitor must log in fresh
  const [auth, setAuth] = useState(() => {
    try { return !!JSON.parse(sessionStorage.getItem("nie_auth")); }
    catch { return false; }
  });

  // Called by Login.js after successful login
  const handleSetAuth = (val) => setAuth(val);

  // Called by any page that needs logout (e.g. HodDashboard sidebar)
  const handleLogout = () => {
    sessionStorage.removeItem("nie_auth");
    setAuth(false);
  };

  return (
    <BrowserRouter>
      <Routes>
        {/* ── Public ── */}
        <Route path="/login" element={<Login setAuth={handleSetAuth} />} />

        {/* ── Root: go to login if not authed, else home ── */}
        <Route path="/" element={
          auth ? <Navigate to="/home" replace /> : <Navigate to="/login" replace />
        }/>

        {/* ── Protected ── */}
        <Route path="/home" element={
          <Protected auth={auth}><Home /></Protected>
        }/>
        <Route path="/create-timetable" element={
          <Protected auth={auth}><CreateTimetable /></Protected>
        }/>
        <Route path="/individual-timetable" element={
          <Protected auth={auth}><IndividualTimetable /></Protected>
        }/>
        <Route path="/hod" element={
          <Protected auth={auth}><HodDashboard /></Protected>
        }/>

        {/* ── Fallback ── */}
        <Route path="*" element={<Navigate to={auth ? "/home" : "/login"} replace />} />
      </Routes>
    </BrowserRouter>
  );
}