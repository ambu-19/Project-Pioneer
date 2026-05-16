import React, { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { IndividualTimetableView } from "./CreateTimetable";

/* ── Storage helpers (must match CreateTimetable v6 keys) ── */
const LECTURERS_KEY  = "nie_tt_lecturers_v6";
const SEM_KEY_PREFIX = "nie_tt_sem_v6_";
const META_KEY       = "nie_tt_meta_v6";
const SEMESTERS      = ["I","II","III","IV","V","VI","VII","VIII"];

function loadLecturers()    { try { return JSON.parse(localStorage.getItem(LECTURERS_KEY)) || []; } catch { return []; } }
function loadMeta()         { try { return JSON.parse(localStorage.getItem(META_KEY))       || {}; } catch { return {}; } }
function loadSemRaw(semNum) { try { return JSON.parse(localStorage.getItem(`${SEM_KEY_PREFIX}${semNum}`)) || {}; } catch { return {}; } }

const BASE_TIMES   = ["09:00-10:00","10:00-11:00","BREAK1","11:30-12:30","12:30-01:30","BREAK2","02:30-03:30","03:30-04:30"];
const BASE_DISPLAY = ["09:00–10:00","10:00–11:00","11:00–11:30","11:30–12:30","12:30–01:30","1:30–2:30","02:30–03:30","03:30–04:30"];

export default function IndividualTimetable() {
  const navigate = useNavigate();
  const [lecturers,   setLecturers]   = useState([]);
  const [meta,        setMeta]        = useState({});
  /* allSemData: { [semNum]: { timetable, subjectColors, sectionRooms, sectionCount, showExtraPeriod } } */
  const [allSemData,  setAllSemData]  = useState({});
  const [selected,    setSelected]    = useState(null);
  const [viewSem,     setViewSem]     = useState(null);   // null = "all sems combined"
  const [search,      setSearch]      = useState("");
  const [pdfLoading,  setPdfLoading]  = useState(false);

  useEffect(() => {
    const metaRaw = loadMeta();
    if (metaRaw.collegeName) setMeta(metaRaw);

    // Load ALL semesters
    const semMap = {};
    for (const sem of SEMESTERS) {
      const d = loadSemRaw(sem);
      if (d && d.timetable && Object.keys(d.timetable).length > 0) {
        semMap[sem] = d;
      }
    }
    setAllSemData(semMap);

    // Load global lecturers and recalc used across all sems
    const lecs = loadLecturers();
    const usedMap = {};
    for (const d of Object.values(semMap)) {
      Object.values(d.timetable || {}).forEach(secData => {
        Object.values(secData || {}).forEach(cell => {
          if (cell.batches && cell.batches.length > 0) {
            cell.batches.forEach(b => {
              (b.lecturers || []).forEach(id => { usedMap[id] = (usedMap[id] || 0) + 1; });
            });
          } else {
            (cell.lecturers || []).forEach(id => { usedMap[id] = (usedMap[id] || 0) + 1; });
          }
        });
      });
    }
    setLecturers(lecs.map(l => ({
      ...l,
      used: (usedMap[l.id] || 0) +
        ((l.activities || []).reduce((s, a) => { const m = a.match(/\((\d+)h\)/); return s + (m ? parseInt(m[1]) : 0); }, 0))
    })));
  }, []);

  /* Semesters that have data */
  const activeSems = SEMESTERS.filter(s => allSemData[s]);

  /* When selected lecturer changes, default to "all" view */
  const handleSelectLec = (l) => { setSelected(l); setViewSem(null); };

  /* Build merged timetable for "all sems" view:
     Each cell key is prefixed with semNum so slots don't collide: "SEM_II:Mon-09:00-10:00"
     We also build merged subjectColors and sectionRooms.
     For single-sem view, just pass that sem's data directly.            */
  const buildViewData = () => {
    if (!selected) return null;

    if (viewSem) {
      /* Single semester view */
      const d = allSemData[viewSem];
      if (!d) return null;
      const sections = Array.from({ length: Math.min(d.sectionCount || 3, 12) }, (_, i) => String.fromCharCode(65 + i));
      const times = d.showExtraPeriod ? [...BASE_TIMES, "04:30-05:30"] : BASE_TIMES;
      const disp  = d.showExtraPeriod ? [...BASE_DISPLAY, "04:30–05:30"] : BASE_DISPLAY;
      return {
        timetable:     d.timetable     || {},
        subjectColors: d.subjectColors || {},
        sectionRooms:  d.sectionRooms  || {},
        sections,
        times,
        disp,
        semLabel: viewSem,
      };
    }

    /* All sems combined — one "virtual timetable" per sem shown as separate rows.
       We present a separate IndividualTimetableView per semester that has data for this lecturer. */
    return null; // handled separately in render
  };

  /* Check if a lecturer has any slots in a given semester */
  const lecHasSem = (lecId, semNum) => {
    const d = allSemData[semNum];
    if (!d) return false;
    return Object.values(d.timetable || {}).some(sec =>
      Object.values(sec || {}).some(cell =>
        (cell.batches && cell.batches.some(b => b.lecturers?.includes(lecId))) ||
        (cell.lecturers?.includes(lecId))
      )
    );
  };

  const lecActiveSems = selected
    ? activeSems.filter(s => lecHasSem(selected.id, s))
    : [];

  const filtered = lecturers.filter(l => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return l.id.toLowerCase().includes(q) || l.name.toLowerCase().includes(q);
  });

  const downloadPDF = async (elementId, filename) => {
    setPdfLoading(true);
    try {
      const jsPDF      = (await import("https://esm.sh/jspdf@2.5.1")).default;
      const html2canvas = (await import("https://esm.sh/html2canvas@1.4.1")).default;
      const el = document.getElementById(elementId);
      if (!el) return;
      const canvas = await html2canvas(el, { scale: 3, useCORS: true, backgroundColor: "#ffffff" });
      const img = canvas.toDataURL("image/png");
      const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
      const pageW = pdf.internal.pageSize.getWidth();
      const pageH = pdf.internal.pageSize.getHeight();
      const asp = canvas.height / canvas.width, pAsp = pageH / pageW;
      let iW, iH, px, py;
      if (asp > pAsp) { iH = pageH; iW = iH / asp; px = (pageW - iW) / 2; py = 0; }
      else            { iW = pageW; iH = iW * asp;  px = 0; py = (pageH - iH) / 2; }
      pdf.addImage(img, "PNG", px, py, iW, iH);
      pdf.save(filename);
    } finally { setPdfLoading(false); }
  };

  /* Download all sems as a multi-page PDF */
  const downloadAllSemsPDF = async () => {
    if (!selected || lecActiveSems.length === 0) return;
    setPdfLoading(true);
    try {
      const jsPDF      = (await import("https://esm.sh/jspdf@2.5.1")).default;
      const html2canvas = (await import("https://esm.sh/html2canvas@1.4.1")).default;
      const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });
      const pageW = pdf.internal.pageSize.getWidth();
      const pageH = pdf.internal.pageSize.getHeight();
      let first = true;
      for (const sem of lecActiveSems) {
        const el = document.getElementById(`indiv-pdf-${sem}`);
        if (!el) continue;
        if (!first) pdf.addPage();
        first = false;
        const canvas = await html2canvas(el, { scale: 3, useCORS: true, backgroundColor: "#ffffff" });
        const img = canvas.toDataURL("image/png");
        const asp = canvas.height / canvas.width, pAsp = pageH / pageW;
        let iW, iH, px, py;
        if (asp > pAsp) { iH = pageH; iW = iH / asp; px = (pageW - iW) / 2; py = 0; }
        else            { iW = pageW; iH = iW * asp;  px = 0; py = (pageH - iH) / 2; }
        pdf.addImage(img, "PNG", px, py, iW, iH);
      }
      pdf.save(`${selected.id}_${selected.name}_AllSemesters.pdf`);
    } finally { setPdfLoading(false); }
  };

  /* ── RENDER ── */
  return (
    <div style={{ minHeight: "100vh", background: "#f0f4ff", fontFamily: "'Segoe UI',system-ui,sans-serif" }}>

      {/* Top Nav */}
      <div style={{ background: "#1e293b", padding: "0 24px", height: 56, display: "flex", alignItems: "center", justifyContent: "space-between", boxShadow: "0 2px 12px rgba(0,0,0,0.15)" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <button onClick={() => navigate("/home")}
            style={{ background: "transparent", border: "1px solid #334155", borderRadius: 7, padding: "5px 12px", color: "#94a3b8", fontSize: 12, cursor: "pointer" }}>
            ← Home
          </button>
          <div style={{ width: 1, height: 24, background: "#334155" }} />
          <div style={{ width: 26, height: 26, background: "linear-gradient(135deg,#6366f1,#8b5cf6)", borderRadius: 7, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 13 }}>📋</div>
          <span style={{ color: "#f8fafc", fontWeight: 700, fontSize: 14 }}>Individual Timetable</span>
          {selected && <span style={{ color: "#64748b", fontSize: 12 }}>— {selected.name}</span>}
        </div>
        {selected && lecActiveSems.length > 0 && (
          <button onClick={downloadAllSemsPDF} disabled={pdfLoading}
            style={{ background: "linear-gradient(135deg,#6366f1,#8b5cf6)", border: "none", borderRadius: 8, padding: "7px 18px", color: "white", fontSize: 12, fontWeight: 700, cursor: "pointer", boxShadow: "0 4px 14px #6366f155" }}>
            {pdfLoading ? "⏳ Generating..." : `↓ All Sems PDF (${lecActiveSems.length})`}
          </button>
        )}
      </div>

      <div style={{ display: "flex", height: "calc(100vh - 56px)", overflow: "hidden" }}>

        {/* Lecturer selector panel */}
        <div style={{ width: 268, background: "white", borderRight: "1px solid #e2e8f0", display: "flex", flexDirection: "column", overflow: "hidden", flexShrink: 0 }}>
          <div style={{ padding: "14px 16px 10px", borderBottom: "1px solid #f1f5f9" }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: "#1e293b", marginBottom: 8 }}>
              Select Lecturer ({lecturers.length})
            </div>
            <div style={{ position: "relative" }}>
              <span style={{ position: "absolute", left: 9, top: "50%", transform: "translateY(-50%)", fontSize: 12, color: "#94a3b8" }}>🔍</span>
              <input value={search} onChange={e => setSearch(e.target.value)}
                placeholder="Search by name or initials..."
                style={{ width: "100%", boxSizing: "border-box", background: "#f8fafc", border: "1.5px solid #e2e8f0", borderRadius: 8, padding: "8px 8px 8px 28px", fontSize: 12, color: "#1e293b", outline: "none" }} />
            </div>
          </div>
          <div style={{ flex: 1, overflowY: "auto", padding: "8px" }}>
            {lecturers.length === 0 && (
              <div style={{ textAlign: "center", padding: "40px 16px", color: "#94a3b8", fontSize: 12 }}>
                No lecturers found.<br />Create timetable first.
              </div>
            )}
            {filtered.map(l => {
              const sems = activeSems.filter(s => lecHasSem(l.id, s));
              return (
                <div key={l.id} onClick={() => handleSelectLec(l)}
                  style={{ padding: "10px 12px", borderRadius: 9, marginBottom: 6, cursor: "pointer", background: selected?.id === l.id ? `${l.color}15` : "#f8fafc", border: `1.5px solid ${selected?.id === l.id ? l.color : "#e2e8f0"}`, transition: "all 0.15s" }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <div style={{ width: 32, height: 32, borderRadius: 8, background: `${l.color}20`, border: `1.5px solid ${l.color}44`, display: "flex", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                      <span style={{ fontSize: 11, fontWeight: 800, color: l.color }}>{l.id}</span>
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontWeight: 700, fontSize: 12, color: "#1e293b", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{l.name}</div>
                      <div style={{ fontSize: 10, color: "#64748b" }}>{l.subjects?.map(s => s.subjectTitle || s.subCode).filter(Boolean).join(", ") || ""}</div>
                    </div>
                  </div>
                  {sems.length > 0 && (
                    <div style={{ marginTop: 5, display: "flex", flexWrap: "wrap", gap: 3 }}>
                      {sems.map(s => (
                        <span key={s} style={{ fontSize: 9, padding: "1px 6px", borderRadius: 4, background: `${l.color}20`, color: l.color, fontWeight: 700 }}>Sem {s}</span>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Preview panel */}
        <div style={{ flex: 1, overflow: "auto", padding: 20, background: "#e5e7eb" }}>
          {!selected ? (
            <div style={{ display: "flex", alignItems: "center", justifyContent: "center", height: "100%", flexDirection: "column", gap: 16 }}>
              <div style={{ fontSize: 48 }}>📋</div>
              <div style={{ fontSize: 16, fontWeight: 700, color: "#475569" }}>Select a lecturer to preview their timetable</div>
              <div style={{ fontSize: 13, color: "#94a3b8" }}>Shows all semesters this lecturer is assigned to</div>
            </div>
          ) : lecActiveSems.length === 0 ? (
            <div style={{ display: "flex", alignItems: "center", justifyContent: "center", height: "100%", flexDirection: "column", gap: 12 }}>
              <div style={{ fontSize: 40 }}>🕳</div>
              <div style={{ fontSize: 15, fontWeight: 700, color: "#475569" }}>{selected.name} has no timetable slots yet</div>
              <div style={{ fontSize: 12, color: "#94a3b8" }}>Assign them to cells in the Timetable Editor first</div>
            </div>
          ) : (
            <div style={{ maxWidth: 860, margin: "0 auto" }}>

              {/* Header strip */}
              <div style={{ marginBottom: 14, display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                <div style={{ flex: 1 }}>
                  <h2 style={{ margin: 0, fontSize: 16, fontWeight: 800, color: "#1e293b" }}>{selected.name}</h2>
                  <div style={{ fontSize: 12, color: "#64748b" }}>{selected.id} · Total load: {selected.used}/{selected.load}h · Across {lecActiveSems.length} semester{lecActiveSems.length > 1 ? "s" : ""}</div>
                </div>
                {/* Sem filter tabs */}
                <div style={{ display: "flex", background: "#f1f5f9", borderRadius: 8, padding: 3, gap: 2, flexWrap: "wrap" }}>
                  <button onClick={() => setViewSem(null)}
                    style={{ padding: "4px 12px", borderRadius: 6, border: "none", cursor: "pointer", fontSize: 11, fontWeight: 600, background: viewSem === null ? "#6366f1" : "transparent", color: viewSem === null ? "white" : "#64748b" }}>
                    All Sems
                  </button>
                  {lecActiveSems.map(s => (
                    <button key={s} onClick={() => setViewSem(s)}
                      style={{ padding: "4px 12px", borderRadius: 6, border: "none", cursor: "pointer", fontSize: 11, fontWeight: 600, background: viewSem === s ? "#6366f1" : "transparent", color: viewSem === s ? "white" : "#64748b" }}>
                      Sem {s}
                    </button>
                  ))}
                </div>
                <button onClick={downloadAllSemsPDF} disabled={pdfLoading}
                  style={{ padding: "7px 14px", borderRadius: 8, border: "none", background: "#4f46e5", color: "white", fontSize: 11, fontWeight: 700, cursor: "pointer" }}>
                  {pdfLoading ? "⏳" : "↓"} All PDF
                </button>
              </div>

              {/* Render each semester's timetable */}
              {(viewSem ? [viewSem] : lecActiveSems).map(sem => {
                const d = allSemData[sem];
                if (!d) return null;
                const sections = Array.from({ length: Math.min(d.sectionCount || 3, 12) }, (_, i) => String.fromCharCode(65 + i));
                const times = d.showExtraPeriod ? [...BASE_TIMES, "04:30-05:30"] : BASE_TIMES;
                const disp  = d.showExtraPeriod ? [...BASE_DISPLAY, "04:30–05:30"] : BASE_DISPLAY;
                const semMeta = { ...meta, semNum: sem };
                return (
                  <div key={sem} style={{ marginBottom: 28 }}>
                    {/* Sem label banner */}
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <div style={{ background: "#6366f1", color: "white", fontWeight: 800, fontSize: 12, padding: "3px 12px", borderRadius: 6 }}>Semester {sem}</div>
                        <span style={{ fontSize: 11, color: "#64748b" }}>{semMeta.branch || "CSE"} · {d.sectionCount || 3} Section{(d.sectionCount || 3) > 1 ? "s" : ""}</span>
                      </div>
                      <button onClick={() => downloadPDF(`indiv-pdf-${sem}`, `${selected.id}_Sem${sem}.pdf`)} disabled={pdfLoading}
                        style={{ padding: "5px 12px", borderRadius: 6, border: "1px solid #6366f133", background: "#eff6ff", color: "#4f46e5", fontSize: 11, fontWeight: 700, cursor: "pointer" }}>
                        {pdfLoading ? "⏳" : "↓"} PDF
                      </button>
                    </div>

                    <div id={`indiv-pdf-${sem}`}
                      style={{ background: "white", borderRadius: 6, boxShadow: "0 4px 20px rgba(0,0,0,0.10)", overflow: "hidden" }}>
                      <IndividualTimetableView
                        lec={selected}
                        timetableData={d.timetable || {}}
                        sections={sections}
                        meta={semMeta}
                        subjectColors={d.subjectColors || {}}
                        sectionRooms={d.sectionRooms || {}}
                        times={times}
                        displayTimes={disp}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
