import React from "react";
import { useNavigate } from "react-router-dom";

export default function Home() {
  const navigate = useNavigate();
  const authRaw = localStorage.getItem("nie_auth");
  const auth = authRaw ? JSON.parse(authRaw) : { username: "User", role: "Staff" };

  const logout = () => {
    localStorage.removeItem("nie_auth");
    navigate("/");
  };

  const cards = [
    {
      icon: "➕", title: "Create Timetable", desc: "Build and manage section timetables with drag & drop. Assign lecturers, labs, and subjects.",
      action: () => navigate("/create"), color: "#6366f1", grad: "linear-gradient(135deg,#6366f1,#8b5cf6)"
    },
    {
      icon: "📋", title: "Individual Timetable", desc: "View and download any lecturer's personal timetable across all sections.",
      action: () => navigate("/individual"), color: "#0891b2", grad: "linear-gradient(135deg,#0891b2,#06b6d4)"
    },
  ];

  return (
    <div style={{
      minHeight: "100vh", background: "#f0f4ff",
      fontFamily: "'Segoe UI', system-ui, sans-serif"
    }}>
      {/* Top Nav */}
      <div style={{
        background: "#1e293b", padding: "0 32px", height: 60,
        display: "flex", alignItems: "center", justifyContent: "space-between",
        boxShadow: "0 2px 12px rgba(0,0,0,0.15)"
      }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <div style={{
            width: 32, height: 32, background: "linear-gradient(135deg,#6366f1,#8b5cf6)",
            borderRadius: 8, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 16
          }}>📅</div>
          <span style={{ color: "#f8fafc", fontWeight: 800, fontSize: 16, letterSpacing: -0.3 }}>
            Timetable
          </span>
          <span style={{ color: "#334155", fontSize: 13 }}>|</span>
          <span style={{ color: "#64748b", fontSize: 12 }}>National Institute of Engineering</span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
          <div style={{ textAlign: "right" }}>
            <div style={{ color: "#f1f5f9", fontSize: 13, fontWeight: 600 }}>{auth.username}</div>
            <div style={{ color: "#64748b", fontSize: 11 }}>{auth.role}</div>
          </div>
          <button onClick={logout}
            style={{
              background: "#ef444420", border: "1px solid #ef444440", borderRadius: 8,
              color: "#f87171", padding: "6px 14px", fontSize: 12, fontWeight: 600, cursor: "pointer"
            }}>
            Logout
          </button>
        </div>
      </div>

      {/* Content */}
      <div style={{ maxWidth: 900, margin: "0 auto", padding: "60px 24px" }}>
        <div style={{ marginBottom: 48 }}>
          <h1 style={{ fontSize: 32, fontWeight: 800, color: "#0f172a", margin: 0, letterSpacing: -1 }}>
            Welcome back, {auth.username} 👋
          </h1>
          <p style={{ color: "#64748b", fontSize: 15, marginTop: 8 }}>
            Manage college timetables efficiently. Select an action below to get started.
          </p>
        </div>

        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: 24 }}>
          {cards.map(c => (
            <div key={c.title} onClick={c.action}
              style={{
                background: "white", borderRadius: 20, padding: 32, cursor: "pointer",
                boxShadow: "0 4px 20px rgba(0,0,0,0.06)", border: "1px solid #e2e8f0",
                transition: "transform 0.2s, box-shadow 0.2s",
                borderTop: `4px solid ${c.color}`
              }}
              onMouseEnter={e => { e.currentTarget.style.transform = "translateY(-4px)"; e.currentTarget.style.boxShadow = "0 12px 40px rgba(0,0,0,0.12)"; }}
              onMouseLeave={e => { e.currentTarget.style.transform = ""; e.currentTarget.style.boxShadow = "0 4px 20px rgba(0,0,0,0.06)"; }}
            >
              <div style={{
                width: 52, height: 52, background: c.grad, borderRadius: 14,
                display: "flex", alignItems: "center", justifyContent: "center",
                fontSize: 24, marginBottom: 20, boxShadow: `0 6px 20px ${c.color}44`
              }}>{c.icon}</div>
              <h2 style={{ margin: "0 0 8px", fontSize: 20, fontWeight: 700, color: "#0f172a" }}>{c.title}</h2>
              <p style={{ margin: 0, color: "#64748b", fontSize: 13, lineHeight: 1.6 }}>{c.desc}</p>
              <div style={{ marginTop: 20, display: "flex", alignItems: "center", gap: 6,
                color: c.color, fontSize: 13, fontWeight: 700 }}>
                Open <span style={{ fontSize: 16 }}>→</span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}