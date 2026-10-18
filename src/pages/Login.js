import React, { useState } from "react";
import { useNavigate } from "react-router-dom";

const USERS = [
  { username: "admin", password: "admin123", role: "Admin" },
  { username: "hod",   password: "hod123",   role: "HOD"   },
  { username: "staff", password: "staff123",  role: "Staff" },
];

/* Route each role to its own page after login */
const ROLE_ROUTES = {
  HOD:   "/hod",
  Admin: "/home",
  Staff: "/home",
};

export default function Login({ setAuth }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error,    setError]    = useState("");
  const [showPass, setShowPass] = useState(false);
  const navigate = useNavigate();

  const handleLogin = () => {
    const user = USERS.find(u => u.username === username && u.password === password);
    if (user) {
      sessionStorage.setItem("nie_auth", JSON.stringify({ username: user.username, role: user.role }));
      setAuth(true);
      /* ── Role-based routing ──────────────────────────────────────────── */
      navigate(ROLE_ROUTES[user.role] || "/home");
    } else {
      setError("Invalid username or password");
    }
  };

  const handleKey = (e) => { if (e.key === "Enter") handleLogin(); };

  return (
    <div style={{
      minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center",
      background: "linear-gradient(135deg, #0f172a 0%, #1e293b 50%, #0f172a 100%)",
      fontFamily: "'Segoe UI', system-ui, sans-serif", position: "relative", overflow: "hidden"
    }}>
      {/* background decoration */}
      <div style={{ position: "absolute", inset: 0, overflow: "hidden", pointerEvents: "none" }}>
        <div style={{ position: "absolute", top: -100, left: -100, width: 400, height: 400,
          background: "radial-gradient(circle, #6366f133, transparent 70%)", borderRadius: "50%" }} />
        <div style={{ position: "absolute", bottom: -80, right: -80, width: 350, height: 350,
          background: "radial-gradient(circle, #0891b233, transparent 70%)", borderRadius: "50%" }} />
      </div>

      <div style={{
        background: "rgba(255,255,255,0.05)", backdropFilter: "blur(20px)",
        border: "1px solid rgba(255,255,255,0.1)", borderRadius: 24, padding: "48px 40px",
        width: 380, boxShadow: "0 32px 80px rgba(0,0,0,0.4)", position: "relative"
      }}>
        {/* Logo area */}
        <div style={{ textAlign: "center", marginBottom: 36 }}>
          <div style={{
            width: 64, height: 64, background: "linear-gradient(135deg,#6366f1,#8b5cf6)",
            borderRadius: 16, display: "flex", alignItems: "center", justifyContent: "center",
            fontSize: 28, margin: "0 auto 16px", boxShadow: "0 8px 24px #6366f155"
          }}>📅</div>
          <h1 style={{ color: "#f8fafc", fontSize: 22, fontWeight: 800, margin: 0, letterSpacing: -0.5 }}>
            Timetable
          </h1>
          <p style={{ color: "#64748b", fontSize: 13, margin: "6px 0 0" }}>
            National Institute of Engineering
          </p>
        </div>

        {/* Username */}
        <div style={{ marginBottom: 16 }}>
          <label style={{ fontSize: 12, color: "#94a3b8", fontWeight: 600, display: "block", marginBottom: 6 }}>
            USERNAME
          </label>
          <input
            value={username}
            onChange={e => { setUsername(e.target.value); setError(""); }}
            onKeyDown={handleKey}
            placeholder="e.g. hod"
            style={{
              width: "100%", boxSizing: "border-box", background: "rgba(255,255,255,0.07)",
              border: `1.5px solid ${error ? "#f87171" : "rgba(255,255,255,0.1)"}`,
              borderRadius: 10, padding: "12px 14px",
              color: "#f1f5f9", fontSize: 14, outline: "none", transition: "border 0.2s"
            }}
          />
        </div>

        {/* Password */}
        <div style={{ marginBottom: 8, position: "relative" }}>
          <label style={{ fontSize: 12, color: "#94a3b8", fontWeight: 600, display: "block", marginBottom: 6 }}>
            PASSWORD
          </label>
          <input
            type={showPass ? "text" : "password"}
            value={password}
            onChange={e => { setPassword(e.target.value); setError(""); }}
            onKeyDown={handleKey}
            placeholder="••••••••"
            style={{
              width: "100%", boxSizing: "border-box", background: "rgba(255,255,255,0.07)",
              border: `1.5px solid ${error ? "#f87171" : "rgba(255,255,255,0.1)"}`,
              borderRadius: 10, padding: "12px 40px 12px 14px",
              color: "#f1f5f9", fontSize: 14, outline: "none"
            }}
          />
          <button
            onClick={() => setShowPass(s => !s)}
            style={{ position: "absolute", right: 12, top: 36, background: "none", border: "none",
              cursor: "pointer", color: "#64748b", fontSize: 16 }}>
            {showPass ? "🙈" : "👁"}
          </button>
        </div>

        {/* Error */}
        {error && (
          <div style={{ background: "#fef2f2", border: "1px solid #fecaca", borderRadius: 8,
            padding: "8px 12px", fontSize: 12, color: "#dc2626", marginBottom: 12 }}>
            ⚠ {error}
          </div>
        )}

        {/* Sign in button */}
        <button
          onClick={handleLogin}
          style={{
            width: "100%", padding: "13px", borderRadius: 10, border: "none", marginTop: 8,
            background: "linear-gradient(135deg, #6366f1, #8b5cf6)", color: "white",
            fontWeight: 700, fontSize: 15, cursor: "pointer", boxShadow: "0 4px 20px #6366f155",
            transition: "opacity 0.2s"
          }}>
          Sign In →
        </button>

        {/* Role routing hint */}
        <div style={{ marginTop: 10, textAlign: "center", fontSize: 11, color: "#475569" }}>
          HOD login navigates directly to the HOD Dashboard
        </div>

        {/* Demo credentials */}
        <div style={{ marginTop: 16, padding: "12px 14px", background: "rgba(255,255,255,0.04)",
          borderRadius: 10, border: "1px solid rgba(255,255,255,0.06)" }}>
          <div style={{ fontSize: 11, color: "#475569", marginBottom: 8, fontWeight: 700, letterSpacing: 0.5 }}>
            DEMO CREDENTIALS
          </div>
          {USERS.map(u => (
            <div key={u.username} style={{ display: "flex", justifyContent: "space-between",
              alignItems: "center", marginBottom: 5 }}>
              <div style={{ fontSize: 11, color: "#64748b" }}>
                <span style={{ color: "#94a3b8", fontWeight: 600 }}>{u.role}</span>
                {"  "}{u.username} / {u.password}
              </div>
              <div style={{
                fontSize: 9, padding: "2px 7px", borderRadius: 20, fontWeight: 700,
                background: u.role === "HOD" ? "#7c3aed22" : u.role === "Admin" ? "#6366f122" : "#0891b222",
                color:      u.role === "HOD" ? "#a78bfa"   : u.role === "Admin" ? "#818cf8"   : "#38bdf8",
                border: `1px solid ${u.role === "HOD" ? "#7c3aed44" : u.role === "Admin" ? "#6366f144" : "#0891b244"}`
              }}>
                → {ROLE_ROUTES[u.role]}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}