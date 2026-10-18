import React from "react";
import { useNavigate } from "react-router-dom";

/* ─── Home page for Project-Pioneer (NIE Timetable App) ───────────────────── */
export default function Home() {
  const navigate = useNavigate();

  const cards = [
    {
      icon: "📅",
      title: "Create Timetable",
      desc: "Build and manage section-wise timetables for all semesters. Drag-drop lecturers, assign labs, tutorials and theory slots.",
      route: "/create-timetable",
      accent: "#6366f1",
      bg: "#eff6ff",
    },
    {
      icon: "📋",
      title: "Individual Timetable",
      desc: "View every lecturer's unified timetable across all semesters and sections in a single printable sheet.",
      route: "/individual-timetable",
      accent: "#0891b2",
      bg: "#ecfeff",
    },
    {
      icon: "🏛️",
      title: "HOD Dashboard",
      desc: "Head of Department view — live class status, faculty workloads, free slot finder, section coverage, charts, and an AI assistant.",
      route: "/hod",
      accent: "#7c3aed",
      bg: "#f5f3ff",
      badge: "HOD Login",
    },
  ];

  return (
    <div
      style={{
        minHeight: "100vh",
        background: "linear-gradient(135deg, #1e293b 0%, #0f172a 55%, #1e1b4b 100%)",
        fontFamily: "'Segoe UI', system-ui, sans-serif",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        padding: "40px 20px",
      }}
    >
      {/* Header */}
      <div style={{ textAlign: "center", marginBottom: 48 }}>
        <div
          style={{
            width: 72,
            height: 72,
            background: "linear-gradient(135deg,#6366f1,#8b5cf6)",
            borderRadius: 20,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            fontSize: 34,
            margin: "0 auto 18px",
            boxShadow: "0 8px 32px #6366f155",
          }}
        >
          📅
        </div>
        <h1
          style={{
            color: "white",
            fontSize: 28,
            fontWeight: 800,
            margin: "0 0 8px",
            letterSpacing: 0.5,
          }}
        >
          THE NATIONAL INSTITUTE OF ENGINEERING
        </h1>
        <div style={{ color: "rgba(255,255,255,0.6)", fontSize: 14 }}>
          Timetable Management System · Dept. of CSE
        </div>
      </div>

      {/* Cards */}
      <div
        style={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fit, minmax(280px, 1fr))",
          gap: 20,
          width: "100%",
          maxWidth: 960,
        }}
      >
        {cards.map((c) => (
          <button
            key={c.route}
            onClick={() => navigate(c.route)}
            style={{
              background: "rgba(255,255,255,0.04)",
              border: `1.5px solid rgba(255,255,255,0.1)`,
              borderRadius: 18,
              padding: "28px 24px",
              cursor: "pointer",
              textAlign: "left",
              transition: "transform 0.15s, background 0.15s, border-color 0.15s",
              backdropFilter: "blur(12px)",
              position: "relative",
              overflow: "hidden",
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.background = `rgba(255,255,255,0.08)`;
              e.currentTarget.style.borderColor = `${c.accent}88`;
              e.currentTarget.style.transform = "translateY(-3px)";
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.background = "rgba(255,255,255,0.04)";
              e.currentTarget.style.borderColor = "rgba(255,255,255,0.1)";
              e.currentTarget.style.transform = "translateY(0)";
            }}
          >
            {/* Glow accent top-left */}
            <div
              style={{
                position: "absolute",
                top: -30,
                left: -30,
                width: 100,
                height: 100,
                borderRadius: "50%",
                background: `${c.accent}22`,
                pointerEvents: "none",
              }}
            />

            {/* Badge */}
            {c.badge && (
              <div
                style={{
                  position: "absolute",
                  top: 16,
                  right: 16,
                  background: `${c.accent}22`,
                  border: `1px solid ${c.accent}55`,
                  borderRadius: 20,
                  padding: "3px 10px",
                  fontSize: 10,
                  fontWeight: 700,
                  color: c.accent,
                  letterSpacing: 0.5,
                }}
              >
                {c.badge}
              </div>
            )}

            {/* Icon */}
            <div
              style={{
                width: 52,
                height: 52,
                borderRadius: 14,
                background: c.bg,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                fontSize: 26,
                marginBottom: 18,
              }}
            >
              {c.icon}
            </div>

            {/* Text */}
            <div
              style={{
                fontSize: 17,
                fontWeight: 800,
                color: "white",
                marginBottom: 8,
              }}
            >
              {c.title}
            </div>
            <div
              style={{
                fontSize: 12,
                color: "rgba(255,255,255,0.55)",
                lineHeight: 1.6,
              }}
            >
              {c.desc}
            </div>

            {/* Arrow */}
            <div
              style={{
                marginTop: 18,
                fontSize: 12,
                fontWeight: 700,
                color: c.accent,
                display: "flex",
                alignItems: "center",
                gap: 5,
              }}
            >
              Open {c.title} <span style={{ fontSize: 14 }}>→</span>
            </div>
          </button>
        ))}
      </div>

      {/* Footer note */}
      <div
        style={{
          marginTop: 48,
          fontSize: 11,
          color: "rgba(255,255,255,0.25)",
          textAlign: "center",
        }}
      >
        HOD login password: <span style={{ fontFamily: "monospace", color: "rgba(255,255,255,0.4)" }}>hod@123</span>
      </div>
    </div>
  );
}