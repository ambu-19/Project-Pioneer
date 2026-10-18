import React, { useEffect, useState, useRef, useCallback } from "react";
import { useNavigate } from "react-router-dom";

/* ─── STORAGE (same keys as CreateTimetable v6) ──────────────────────────── */
const LECTURERS_KEY  = "nie_tt_lecturers_v6";
const SEM_KEY_PREFIX = "nie_tt_sem_v6_";
const META_KEY       = "nie_tt_meta_v6";
const SEMESTERS      = ["I","II","III","IV","V","VI","VII","VIII"];
const DAYS           = ["Mon","Tue","Wed","Thu","Fri"];
const HOD_PASS       = "hod@123";

function loadLecturers() { try { return JSON.parse(localStorage.getItem(LECTURERS_KEY)) || []; } catch { return []; } }
function loadMeta()      { try { return JSON.parse(localStorage.getItem(META_KEY))       || {}; } catch { return {}; } }
function loadSemRaw(s)   { try { return JSON.parse(localStorage.getItem(`${SEM_KEY_PREFIX}${s}`)) || {}; } catch { return {}; } }

/* ─── SLOT DEFINITIONS ────────────────────────────────────────────────────── */
const ALL_SLOTS = [
  "09:00-10:00","10:00-11:00","11:30-12:30",
  "12:30-01:30","02:30-03:30","03:30-04:30","04:30-05:00"
];
const SLOT_LABEL = {
  "09:00-10:00":"9:00–10:00","10:00-11:00":"10:00–11:00",
  "11:30-12:30":"11:30–12:30","12:30-01:30":"12:30–1:30",
  "02:30-03:30":"2:30–3:30","03:30-04:30":"3:30–4:30","04:30-05:00":"4:30–5:00"
};

/* Map current wall-clock time → slot key */
function getCurrentSlotKey() {
  const now = new Date();
  const t = now.getHours() * 60 + now.getMinutes();
  if (t >= 540 && t < 600)  return "09:00-10:00";
  if (t >= 600 && t < 660)  return "10:00-11:00";
  if (t >= 690 && t < 750)  return "11:30-12:30";
  if (t >= 750 && t < 810)  return "12:30-01:30";
  if (t >= 870 && t < 930)  return "02:30-03:30";
  if (t >= 930 && t < 990)  return "03:30-04:30";
  if (t >= 990 && t < 1020) return "04:30-05:00";
  if ((t >= 660 && t < 690) || (t >= 810 && t < 870)) return "BREAK";
  return null;
}
function getCurrentDayKey() {
  const d = new Date().getDay(); // 0=Sun
  return ["","Mon","Tue","Wed","Thu","Fri",""][d] || null;
}
function fmtTime() {
  return new Date().toLocaleTimeString("en-IN",{hour:"2-digit",minute:"2-digit",hour12:true});
}

/* ─── DATA AGGREGATION ────────────────────────────────────────────────────── */
function loadAllData() {
  const meta      = loadMeta();
  const lecturers = loadLecturers();
  const allSemData = {};
  for (const sem of SEMESTERS) {
    const d = loadSemRaw(sem);
    if (d && d.timetable && Object.keys(d.timetable).length > 0)
      allSemData[sem] = d;
  }

  // Recalc lecturer used counts
  const usedMap = {};
  Object.values(allSemData).forEach(d => {
    Object.values(d.timetable || {}).forEach(sec => {
      Object.values(sec || {}).forEach(cell => {
        if (cell.batches) cell.batches.forEach(b => (b.lecturers||[]).forEach(id => { usedMap[id]=(usedMap[id]||0)+1; }));
        else (cell.lecturers||[]).forEach(id => { usedMap[id]=(usedMap[id]||0)+1; });
      });
    });
  });
  const lecsWithUsed = lecturers.map(l => ({
    ...l,
    used: (usedMap[l.id]||0) + ((l.activities||[]).reduce((s,a)=>{ const m=a.match(/\((\d+)h\)/); return s+(m?parseInt(m[1]):0); },0))
  }));

  return { meta, lecturers: lecsWithUsed, allSemData };
}

/* ─── AI CONTEXT BUILDER ──────────────────────────────────────────────────── */
function buildAIContext(lecturers, allSemData, meta) {
  const lines = [];
  lines.push(`You are an AI assistant embedded in the timetable management system of ${meta.collegeName||"NIE"}.`);
  lines.push(`Branch: ${meta.branch||"CSE"} | Year: ${meta.year||"2025-26"} | Semester: ${meta.semNum||"II"} (${meta.semester||"Even Semester"})`);
  lines.push(`Campus: ${meta.campus||"North Campus"} | City: ${meta.city||"Mysuru"}`);
  lines.push(`\n=== FACULTY LIST (${lecturers.length} lecturers) ===`);
  lecturers.forEach(l => {
    const subs = (l.subjects||[]).map(s=>s.subjectTitle||s.subCode).filter(Boolean).join(", ")||"—";
    const acts = (l.activities||[]).join(", ")||"none";
    lines.push(`${l.id} | ${l.name} | Load: ${l.used}/${l.load}h | Subjects: ${subs} | Activities: ${acts}`);
  });

  lines.push(`\n=== TIMETABLE SCHEDULE ===`);
  lines.push(`(Format: LecturerID | Subject | Day-TimeSlot | Sem/Section | Room | Type)`);
  const schedMap = {}; // lecId -> entries
  Object.entries(allSemData).forEach(([sem, d]) => {
    const secCount = d.sectionCount || 3;
    const sections = Array.from({length:Math.min(secCount,12)},(_,i)=>String.fromCharCode(65+i));
    sections.forEach(sec => {
      Object.entries(d.timetable[sec]||{}).forEach(([key, cell]) => {
        if (!cell) return;
        if (cell.batches) {
          cell.batches.forEach(b => {
            (b.lecturers||[]).forEach(id => {
              if (!schedMap[id]) schedMap[id]=[];
              schedMap[id].push(`${b.subject}[${b.batchLabel}] | ${key} | Sem${sem}/${sec} | Rm:${b.room||"—"} | Lab`);
            });
          });
        } else if (cell.lecturers?.length) {
          cell.lecturers.forEach(id => {
            if (!schedMap[id]) schedMap[id]=[];
            const type = cell.isTutorial?"Tutorial":cell.isLab?"Lab":"Theory";
            schedMap[id].push(`${cell.subject} | ${key} | Sem${sem}/${sec} | Rm:${cell.room||"—"} | ${type}`);
          });
        }
      });
    });
  });
  Object.entries(schedMap).forEach(([id, entries]) => {
    const lec = lecturers.find(l=>l.id===id);
    lines.push(`\n[${id}] ${lec?.name||"Unknown"}:`);
    entries.forEach(e => lines.push(`  • ${e}`));
  });

  lines.push(`\n=== ACTIVE SEMESTERS ===`);
  Object.entries(allSemData).forEach(([sem, d]) => {
    const sections = Object.keys(d.timetable||{});
    lines.push(`Sem ${sem}: ${sections.length} section(s) — ${sections.join(", ")}`);
  });

  lines.push(`\n=== YOUR ROLE ===`);
  lines.push(`Answer HOD queries about the timetable clearly and concisely. You can answer:`);
  lines.push(`- Who is teaching what/where/when`);
  lines.push(`- Which sections or slots are free`);
  lines.push(`- Lecturer workloads and over/under-load situations`);
  lines.push(`- Subject coverage per section or semester`);
  lines.push(`- Any scheduling conflicts or observations`);
  lines.push(`Be direct, factual, and cite specific slot keys and section names.`);

  return lines.join("\n");
}

/* ─── SMALL CHARTS ────────────────────────────────────────────────────────── */
function DonutChart({ slices, size=110, label="" }) {
  const total = slices.reduce((s,sl)=>s+sl.value,0);
  if (total===0) return (
    <div style={{width:size,height:size,display:"flex",alignItems:"center",justifyContent:"center",background:"#f8fafc",borderRadius:"50%",fontSize:11,color:"#94a3b8"}}>
      No data
    </div>
  );
  const r=36, cx=size/2, cy=size/2, sw=14, circ=2*Math.PI*r;
  let cum=0;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{overflow:"visible"}}>
      {slices.map((sl,i) => {
        const pct=sl.value/total;
        const seg=(
          <circle key={i} cx={cx} cy={cy} r={r} fill="none"
            stroke={sl.color} strokeWidth={sw}
            strokeDasharray={`${pct*circ} ${circ}`}
            strokeDashoffset={-(cum*circ)}
            transform={`rotate(-90 ${cx} ${cy})`}
            style={{transition:"stroke-dasharray 0.5s"}}/>
        );
        cum+=pct; return seg;
      })}
      <circle cx={cx} cy={cy} r={r-sw/2-2} fill="white"/>
      <text x={cx} y={cy-3} textAnchor="middle" fontSize={15} fontWeight={800} fill="#1e293b">{total}</text>
      <text x={cx} y={cy+11} textAnchor="middle" fontSize={8.5} fill="#64748b">{label}</text>
    </svg>
  );
}

function HBar({ value, max, color, height=8 }) {
  const pct = max>0 ? Math.min(100,(value/max)*100) : 0;
  return (
    <div style={{height,background:"#e2e8f0",borderRadius:4,overflow:"hidden"}}>
      <div style={{height:"100%",width:`${pct}%`,background:color,borderRadius:4,transition:"width 0.4s"}}/>
    </div>
  );
}

function BarChart({ data, color="#6366f1", maxH=72 }) {
  const max = Math.max(...data.map(d=>d.value),1);
  return (
    <div style={{display:"flex",alignItems:"flex-end",gap:6,height:maxH+28}}>
      {data.map((d,i)=>(
        <div key={i} style={{flex:1,display:"flex",flexDirection:"column",alignItems:"center",gap:2}}>
          {d.value>0&&<div style={{fontSize:9,color:"#475569",fontWeight:700}}>{d.value}</div>}
          <div style={{
            width:"100%",height:`${(d.value/max)*maxH}px`,minHeight:d.value?3:0,
            background:d.value?(typeof color==="object"?color[i]||"#6366f1":color):"#f1f5f9",
            borderRadius:"3px 3px 0 0",transition:"height 0.4s",flexShrink:0
          }}/>
          <div style={{fontSize:10,color:"#475569",fontWeight:600,textAlign:"center",lineHeight:1.2}}>{d.label}</div>
        </div>
      ))}
    </div>
  );
}

/* ─── STAT CARD ───────────────────────────────────────────────────────────── */
function StatCard({ icon, label, value, sub, color="#6366f1", bg="#eff6ff" }) {
  return (
    <div style={{background:"white",borderRadius:14,padding:"16px 18px",border:"1px solid #e2e8f0",boxShadow:"0 1px 4px rgba(0,0,0,0.05)",display:"flex",alignItems:"center",gap:14}}>
      <div style={{width:46,height:46,borderRadius:12,background:bg,display:"flex",alignItems:"center",justifyContent:"center",fontSize:22,flexShrink:0}}>{icon}</div>
      <div>
        <div style={{fontSize:22,fontWeight:800,color:"#1e293b",lineHeight:1}}>{value}</div>
        <div style={{fontSize:12,fontWeight:600,color:"#374151",marginTop:2}}>{label}</div>
        {sub&&<div style={{fontSize:10,color:"#94a3b8",marginTop:1}}>{sub}</div>}
      </div>
    </div>
  );
}

/* ─── LOGIN SCREEN ────────────────────────────────────────────────────────── */
function LoginScreen({ onLogin }) {
  const [pass,  setPass]  = useState("");
  const [error, setError] = useState("");
  const [show,  setShow]  = useState(false);

  const attempt = () => {
    if (pass === HOD_PASS) { onLogin(); setError(""); }
    else { setError("Incorrect password. Please try again."); setPass(""); }
  };

  return (
    <div style={{minHeight:"100vh",background:"linear-gradient(135deg,#1e293b 0%,#0f172a 60%,#1e1b4b 100%)",display:"flex",alignItems:"center",justifyContent:"center",padding:20}}>
      <div style={{background:"white",borderRadius:20,padding:"40px 36px",width:"100%",maxWidth:380,boxShadow:"0 32px 80px rgba(0,0,0,0.4)"}}>
        {/* Logo area */}
        <div style={{textAlign:"center",marginBottom:28}}>
          <div style={{width:64,height:64,background:"linear-gradient(135deg,#6366f1,#8b5cf6)",borderRadius:18,display:"flex",alignItems:"center",justifyContent:"center",fontSize:30,margin:"0 auto 14px"}}>🏛️</div>
          <div style={{fontWeight:800,fontSize:18,color:"#1e293b"}}>HOD Dashboard</div>
          <div style={{fontSize:12,color:"#64748b",marginTop:4}}>Timetable Management System</div>
          <div style={{fontSize:11,color:"#94a3b8",marginTop:2}}>Head of Department Login</div>
        </div>

        <div style={{marginBottom:14}}>
          <label style={{display:"block",fontSize:11,color:"#64748b",fontWeight:700,marginBottom:6,letterSpacing:0.3}}>Password</label>
          <div style={{position:"relative"}}>
            <input
              type={show?"text":"password"} value={pass}
              onChange={e=>{setPass(e.target.value);setError("");}}
              onKeyDown={e=>e.key==="Enter"&&attempt()}
              placeholder="Enter HOD password"
              style={{width:"100%",boxSizing:"border-box",padding:"11px 40px 11px 14px",border:`1.5px solid ${error?"#fca5a5":"#e2e8f0"}`,borderRadius:10,fontSize:14,color:"#1e293b",outline:"none",background:"#f8fafc"}}
            />
            <button onClick={()=>setShow(v=>!v)}
              style={{position:"absolute",right:12,top:"50%",transform:"translateY(-50%)",background:"none",border:"none",cursor:"pointer",fontSize:15,color:"#94a3b8",padding:0}}>
              {show?"🙈":"👁"}
            </button>
          </div>
          {error&&<div style={{fontSize:11,color:"#dc2626",marginTop:5,display:"flex",alignItems:"center",gap:4}}>⚠ {error}</div>}
        </div>

        <button onClick={attempt}
          style={{width:"100%",padding:"12px",borderRadius:10,border:"none",background:"linear-gradient(135deg,#6366f1,#8b5cf6)",color:"white",fontWeight:700,fontSize:14,cursor:"pointer",boxShadow:"0 4px 14px #6366f155"}}>
          Login as HOD
        </button>

        <div style={{marginTop:16,padding:"10px 14px",background:"#f8fafc",borderRadius:8,border:"1px solid #e2e8f0",fontSize:11,color:"#64748b",textAlign:"center"}}>
          Default password: <span style={{fontWeight:700,color:"#6366f1",fontFamily:"monospace"}}>hod@123</span>
        </div>
      </div>
    </div>
  );
}

/* ─── AI CHAT PANEL ───────────────────────────────────────────────────────── */
function AiChat({ context, meta }) {
  const [open,      setOpen]     = useState(false);
  const [messages,  setMessages] = useState([
    { role:"assistant", text:`👋 Hello! I\'m your timetable assistant for **${meta.collegeName||"NIE"}**.\n\nAsk me anything about the schedule — who\'s teaching, free slots, workloads, section coverage, or any other timetable query.` }
  ]);
  const [input,     setInput]    = useState("");
  const [loading,   setLoading]  = useState(false);
  const [dots,      setDots]     = useState(".");
  const [retryQ,    setRetryQ]   = useState(null); // store last question for retry
  const bottomRef = useRef(null);
  const inputRef  = useRef(null);

  // Animate dots while loading
  useEffect(() => {
    if (!loading) return;
    const t = setInterval(()=>setDots(d=>d.length>=3?".":d+"."),500);
    return ()=>clearInterval(t);
  },[loading]);

  useEffect(()=>{ bottomRef.current?.scrollIntoView({behavior:"smooth"}); },[messages,loading]);
  useEffect(()=>{ if(open) setTimeout(()=>inputRef.current?.focus(),200); },[open]);

  const SUGGESTIONS = [
    "Who is free right now?",
    "Which lecturer has the highest workload?",
    "Show free slots on Monday",
    "List all lab sessions this week",
    "Which section has no class at 9 AM?",
  ];

  const callGemini = async (q, currentMessages, attempt = 1) => {
    const apiKey = process.env.REACT_APP_GEMINI_KEY || "";
    if (!apiKey) throw new Error("NO_KEY");

    const history = currentMessages
      .filter((_, i) => i > 0)
      .map(m => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.text }] }));
    history.push({ role: "user", parts: [{ text: q }] });

    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:generateContent?key=${apiKey}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: context }] },
          contents: history,
          generationConfig: { maxOutputTokens: 800, temperature: 0.7 },
        }),
      }
    );

    // 503 overload — auto retry once after 4 seconds
    if (res.status === 503 && attempt < 3) {
      await new Promise(r => setTimeout(r, 4000 * attempt));
      return callGemini(q, currentMessages, attempt + 1);
    }

    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error(err?.error?.message || `HTTP ${res.status}`);
    }
    const data = await res.json();
    return data.candidates?.[0]?.content?.parts?.[0]?.text || "Sorry, I could not process that.";
  };

  const sendMessage = async (text) => {
    const q = (text || input).trim();
    if (!q || loading) return;
    setInput("");
    setRetryQ(q);
    const snapshot = messages; // capture before state update
    setMessages(m => [...m, { role: "user", text: q }]);
    setLoading(true);
    try {
      if (!process.env.REACT_APP_GEMINI_KEY) {
        setMessages(m => [...m, { role: "assistant", text: "⚠️ **API key not set.**\n\nAdd this to your `.env` file and restart:\n\n`REACT_APP_GEMINI_KEY=AIzaSy...`", isError: true }]);
        return;
      }
      const reply = await callGemini(q, snapshot);
      setMessages(m => [...m, { role: "assistant", text: reply }]);
      setRetryQ(null);
    } catch (e) {
      const isOverload = e.message?.toLowerCase().includes("high demand") || e.message?.toLowerCase().includes("503") || e.message?.toLowerCase().includes("overload");
      setMessages(m => [...m, {
        role: "assistant",
        text: isOverload
          ? "🔄 **Gemini is busy right now** (high demand).\n\nPlease tap **Retry** or wait a moment and try again."
          : `⚠️ **Error:** ${e.message || "Connection failed"}`,
        isError: true,
        retryable: isOverload,
      }]);
    } finally {
      setLoading(false);
    }
  };

  // Render simple markdown (bold, bullet, newline)
  const renderText = (text) => {
    return text.split("\n").map((line,i)=>{
      const parts = line.split(/(\*\*[^*]+\*\*)/g);
      return (
        <div key={i} style={{marginBottom:line?2:6}}>
          {parts.map((p,j)=>
            p.startsWith("**")&&p.endsWith("**")
              ? <strong key={j}>{p.slice(2,-2)}</strong>
              : <span key={j}>{p}</span>
          )}
        </div>
      );
    });
  };

  return (
    <>
      {/* Floating button */}
      <button onClick={()=>setOpen(v=>!v)}
        style={{position:"fixed",bottom:24,right:24,zIndex:4000,width:58,height:58,borderRadius:"50%",background:"linear-gradient(135deg,#6366f1,#8b5cf6)",border:"none",cursor:"pointer",boxShadow:"0 6px 24px #6366f166",display:"flex",alignItems:"center",justifyContent:"center",fontSize:26,transition:"transform 0.2s",transform:open?"scale(0.9)":"scale(1)"}}>
        {open ? "✕" : "🤖"}
      </button>
      {!open && (
        <div style={{position:"fixed",bottom:92,right:16,zIndex:3999,background:"#1e293b",color:"white",borderRadius:10,padding:"6px 14px",fontSize:12,fontWeight:600,boxShadow:"0 4px 14px rgba(0,0,0,0.25)",whiteSpace:"nowrap",pointerEvents:"none"}}>
          Ask Me — I know your timetable 💡
        </div>
      )}

      {/* Chat panel */}
      {open && (
        <div style={{position:"fixed",bottom:96,right:20,zIndex:3998,width:360,height:520,background:"white",borderRadius:20,boxShadow:"0 24px 80px rgba(0,0,0,0.25)",display:"flex",flexDirection:"column",overflow:"hidden",border:"1px solid #e2e8f0"}}>
          {/* Header */}
          <div style={{background:"linear-gradient(135deg,#6366f1,#8b5cf6)",padding:"14px 18px",display:"flex",alignItems:"center",gap:10}}>
            <div style={{width:36,height:36,borderRadius:10,background:"rgba(255,255,255,0.2)",display:"flex",alignItems:"center",justifyContent:"center",fontSize:18}}>🤖</div>
            <div>
              <div style={{color:"white",fontWeight:700,fontSize:14}}>Timetable Assistant</div>
              <div style={{color:"rgba(255,255,255,0.75)",fontSize:11}}>Ask anything about the schedule</div>
            </div>
          </div>

          {/* Messages */}
          <div style={{flex:1,overflowY:"auto",padding:"14px 14px 8px",display:"flex",flexDirection:"column",gap:10}}>
            {messages.map((m,i)=>(
              <div key={i} style={{display:"flex",justifyContent:m.role==="user"?"flex-end":"flex-start",flexDirection:"column",alignItems:m.role==="user"?"flex-end":"flex-start"}}>
                <div style={{display:"flex",justifyContent:m.role==="user"?"flex-end":"flex-start"}}>
                  {m.role==="assistant"&&<div style={{width:24,height:24,borderRadius:8,background:"#eff6ff",border:"1px solid #c7d2fe",display:"flex",alignItems:"center",justifyContent:"center",fontSize:12,flexShrink:0,marginRight:6,marginTop:2}}>🤖</div>}
                  <div style={{
                    maxWidth:"82%",padding:"9px 13px",borderRadius:m.role==="user"?"14px 14px 4px 14px":"14px 14px 14px 4px",
                    background:m.role==="user"?"linear-gradient(135deg,#6366f1,#8b5cf6)":m.isError?"#fef2f2":"#f8fafc",
                    color:m.role==="user"?"white":m.isError?"#dc2626":"#1e293b",
                    fontSize:12,lineHeight:1.55,
                    boxShadow:m.role==="user"?"0 2px 8px #6366f144":"0 1px 3px rgba(0,0,0,0.06)",
                    border:m.role==="assistant"?(m.isError?"1px solid #fecaca":"1px solid #e2e8f0"):"none"
                  }}>
                    {renderText(m.text)}
                  </div>
                </div>
                {/* Retry button for overload errors */}
                {m.retryable && retryQ && !loading && (
                  <button onClick={()=>sendMessage(retryQ)}
                    style={{marginTop:6,marginLeft:30,padding:"5px 14px",borderRadius:20,border:"1.5px solid #6366f1",background:"#eff6ff",color:"#4f46e5",fontSize:11,fontWeight:700,cursor:"pointer",display:"flex",alignItems:"center",gap:5}}>
                    🔄 Retry
                  </button>
                )}
              </div>
            ))}
            {loading&&(
              <div style={{display:"flex",alignItems:"center",gap:8}}>
                <div style={{width:24,height:24,borderRadius:8,background:"#eff6ff",border:"1px solid #c7d2fe",display:"flex",alignItems:"center",justifyContent:"center",fontSize:12}}>🤖</div>
                <div style={{background:"#f8fafc",border:"1px solid #e2e8f0",borderRadius:"14px 14px 14px 4px",padding:"9px 14px",fontSize:12,color:"#6366f1",fontStyle:"italic"}}>
                  Thinking{dots}
                </div>
              </div>
            )}
            <div ref={bottomRef}/>
          </div>

          {/* Suggestions (only when 1 message) */}
          {messages.length===1&&(
            <div style={{padding:"0 12px 8px",display:"flex",flexWrap:"wrap",gap:5}}>
              {SUGGESTIONS.map((s,i)=>(
                <button key={i} onClick={()=>sendMessage(s)}
                  style={{background:"#eff6ff",border:"1px solid #c7d2fe",borderRadius:20,padding:"4px 10px",fontSize:10,color:"#4f46e5",cursor:"pointer",fontWeight:600,whiteSpace:"nowrap"}}>
                  {s}
                </button>
              ))}
            </div>
          )}

          {/* Input */}
          <div style={{padding:"10px 12px",borderTop:"1px solid #e2e8f0",display:"flex",gap:8}}>
            <input
              ref={inputRef} value={input} onChange={e=>setInput(e.target.value)}
              onKeyDown={e=>e.key==="Enter"&&!e.shiftKey&&sendMessage()}
              placeholder="Ask about schedule, free slots, workload…"
              disabled={loading}
              style={{flex:1,padding:"8px 12px",border:"1.5px solid #e2e8f0",borderRadius:10,fontSize:12,color:"#1e293b",outline:"none",background:loading?"#f8fafc":"white"}}
            />
            <button onClick={()=>sendMessage()} disabled={!input.trim()||loading}
              style={{width:36,height:36,borderRadius:10,border:"none",background:input.trim()&&!loading?"linear-gradient(135deg,#6366f1,#8b5cf6)":"#e2e8f0",color:"white",cursor:input.trim()&&!loading?"pointer":"default",display:"flex",alignItems:"center",justifyContent:"center",fontSize:15,flexShrink:0}}>
              ➤
            </button>
          </div>
        </div>
      )}
    </>
  );
}

/* ─── TAB: OVERVIEW ───────────────────────────────────────────────────────── */
function TabOverview({ lecturers, allSemData }) {
  const activeSems = Object.keys(allSemData);
  const totalSections = activeSems.reduce((s,sem)=>s+Object.keys(allSemData[sem].timetable||{}).length,0);

  let theory=0,lab=0,tutorial=0;
  activeSems.forEach(sem=>{
    Object.values(allSemData[sem].timetable||{}).forEach(sec=>{
      Object.values(sec||{}).forEach(cell=>{
        if(cell.batches) lab+=cell.batches.length;
        else if(cell.isTutorial) tutorial++;
        else if(cell.lecturers?.length) theory++;
      });
    });
  });
  const totalSessions = theory+lab+tutorial;

  // Daily distribution (across all sems/sections)
  const dayCount = {};
  DAYS.forEach(d=>dayCount[d]=0);
  activeSems.forEach(sem=>{
    Object.values(allSemData[sem].timetable||{}).forEach(sec=>{
      Object.keys(sec||{}).forEach(key=>{
        const day=key.split("-")[0];
        if(dayCount[day]!==undefined) dayCount[day]++;
      });
    });
  });

  // Overloaded lecturers
  const overloaded = lecturers.filter(l=>l.load>0&&l.used>l.load);
  const underloaded = lecturers.filter(l=>l.load>0&&l.used<l.load*0.5);

  return (
    <div style={{padding:"20px 24px",overflowY:"auto",flex:1}}>
      <div style={{fontSize:16,fontWeight:800,color:"#1e293b",marginBottom:18}}>Department Overview</div>

      {/* Stat cards */}
      <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(170px,1fr))",gap:12,marginBottom:24}}>
        <StatCard icon="👨‍🏫" label="Total Lecturers"     value={lecturers.length} sub={`${overloaded.length} overloaded`} color="#6366f1" bg="#eff6ff"/>
        <StatCard icon="📚" label="Active Semesters"    value={activeSems.length} sub={activeSems.join(", ")} color="#059669" bg="#f0fdf4"/>
        <StatCard icon="🏫" label="Total Sections"      value={totalSections} sub="across all sems" color="#0891b2" bg="#ecfeff"/>
        <StatCard icon="📋" label="Total Sessions/Week" value={totalSessions} sub={`${theory}T · ${lab}L · ${tutorial}Tu`} color="#d97706" bg="#fffbeb"/>
      </div>

      <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:16,marginBottom:24}}>
        {/* Session type donut */}
        <div style={{background:"white",borderRadius:14,padding:18,border:"1px solid #e2e8f0"}}>
          <div style={{fontWeight:700,fontSize:13,color:"#1e293b",marginBottom:14}}>Session Distribution</div>
          <div style={{display:"flex",alignItems:"center",gap:18}}>
            <DonutChart size={110} label="total" slices={[
              {value:theory,  color:"#4f46e5"},
              {value:lab,     color:"#059669"},
              {value:tutorial,color:"#0891b2"},
            ]}/>
            <div style={{flex:1}}>
              {[{label:"Theory",val:theory,color:"#4f46e5"},{label:"Lab",val:lab,color:"#059669"},{label:"Tutorial",val:tutorial,color:"#0891b2"}].map(s=>(
                <div key={s.label} style={{marginBottom:10}}>
                  <div style={{display:"flex",justifyContent:"space-between",fontSize:11,marginBottom:4}}>
                    <span style={{display:"flex",alignItems:"center",gap:5}}>
                      <span style={{width:8,height:8,borderRadius:2,background:s.color,display:"inline-block"}}/>
                      {s.label}
                    </span>
                    <span style={{fontWeight:700,color:"#1e293b"}}>{s.val}</span>
                  </div>
                  <HBar value={s.val} max={totalSessions||1} color={s.color} height={5}/>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Daily sessions bar chart */}
        <div style={{background:"white",borderRadius:14,padding:18,border:"1px solid #e2e8f0"}}>
          <div style={{fontWeight:700,fontSize:13,color:"#1e293b",marginBottom:14}}>Sessions by Day</div>
          <BarChart data={DAYS.map(d=>({label:d,value:dayCount[d]}))} color="#6366f1" maxH={72}/>
        </div>
      </div>

      {/* Workload overview */}
      <div style={{background:"white",borderRadius:14,padding:18,border:"1px solid #e2e8f0",marginBottom:16}}>
        <div style={{fontWeight:700,fontSize:13,color:"#1e293b",marginBottom:14}}>Faculty Workload</div>
        {lecturers.length===0 && <div style={{fontSize:12,color:"#94a3b8",textAlign:"center",padding:"20px 0"}}>No lecturers added yet.</div>}
        <div style={{display:"flex",flexDirection:"column",gap:9}}>
          {lecturers.slice(0,12).map(l=>{
            const pct=l.load>0?Math.min(100,(l.used/l.load)*100):0;
            const over=l.used>l.load;
            return (
              <div key={l.id}>
                <div style={{display:"flex",justifyContent:"space-between",fontSize:11,marginBottom:4,alignItems:"center"}}>
                  <span style={{display:"flex",alignItems:"center",gap:6}}>
                    <span style={{width:8,height:8,borderRadius:"50%",background:over?"#ef4444":l.color,display:"inline-block",flexShrink:0}}/>
                    <span style={{fontWeight:700,color:l.color}}>{l.id}</span>
                    <span style={{color:"#374151"}}>{l.name}</span>
                  </span>
                  <span style={{fontWeight:700,color:over?"#ef4444":"#1e293b"}}>{l.used}/{l.load}h {over?"⚠":"" }</span>
                </div>
                <HBar value={l.used} max={l.load||1} color={over?"#ef4444":l.color} height={6}/>
              </div>
            );
          })}
          {lecturers.length>12&&<div style={{fontSize:11,color:"#94a3b8",textAlign:"center",paddingTop:4}}>+ {lecturers.length-12} more lecturers — see Lecturers tab</div>}
        </div>
      </div>

      {/* Alerts */}
      {(overloaded.length>0||underloaded.length>0)&&(
        <div style={{display:"flex",flexDirection:"column",gap:8}}>
          {overloaded.length>0&&(
            <div style={{background:"#fef2f2",border:"1px solid #fecaca",borderRadius:10,padding:"12px 14px",fontSize:12}}>
              <div style={{fontWeight:700,color:"#dc2626",marginBottom:4}}>⚠️ Overloaded Faculty ({overloaded.length})</div>
              {overloaded.map(l=><div key={l.id} style={{color:"#374151"}}>• <b>{l.id} — {l.name}</b>: {l.used}/{l.load}h (+{l.used-l.load}h over)</div>)}
            </div>
          )}
          {underloaded.length>0&&(
            <div style={{background:"#fff7ed",border:"1px solid #fed7aa",borderRadius:10,padding:"12px 14px",fontSize:12}}>
              <div style={{fontWeight:700,color:"#c2410c",marginBottom:4}}>📉 Under-utilised Faculty ({underloaded.length})</div>
              {underloaded.map(l=><div key={l.id} style={{color:"#374151"}}>• <b>{l.id} — {l.name}</b>: only {l.used}/{l.load}h assigned</div>)}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* ─── TAB: LIVE NOW ───────────────────────────────────────────────────────── */
function TabLiveNow({ lecturers, allSemData }) {
  const [now, setNow] = useState(new Date());
  useEffect(()=>{ const t=setInterval(()=>setNow(new Date()),30000); return()=>clearInterval(t); },[]);

  const slot    = getCurrentSlotKey();
  const dayKey  = getCurrentDayKey();
  const cellKey = dayKey && slot && slot!=="BREAK" ? `${dayKey}-${slot}` : null;

  // Collect all ongoing classes
  const ongoing = []; // {lecId,lecName,color,subject,sem,section,room,type}
  const freeSections = []; // {sem,section}
  const activeSems = Object.keys(allSemData);

  if (cellKey) {
    activeSems.forEach(sem=>{
      const d=allSemData[sem];
      const sections=Object.keys(d.timetable||{});
      sections.forEach(sec=>{
        const cell=d.timetable[sec]?.[cellKey];
        // Also check if this is the 2nd slot of a spanning cell
        const prevTime = ALL_SLOTS[ALL_SLOTS.indexOf(slot)-1];
        const prevKey = dayKey&&prevTime?`${dayKey}-${prevTime}`:null;
        const spanCell = prevKey?d.timetable[sec]?.[prevKey]:null;
        const effectiveCell = cell || (spanCell?.spans2||spanCell?.isLab||spanCell?.isTutorial ? spanCell : null);

        if(effectiveCell){
          if(effectiveCell.batches){
            effectiveCell.batches.forEach(b=>{
              (b.lecturers||[]).forEach(id=>{
                const lec=lecturers.find(l=>l.id===id);
                ongoing.push({lecId:id,lecName:lec?.name||id,color:lec?.color||"#6366f1",subject:b.subject,batchLabel:b.batchLabel,sem,section:sec,room:b.room||"—",type:"Lab"});
              });
            });
          } else if(effectiveCell.lecturers?.length){
            effectiveCell.lecturers.forEach(id=>{
              const lec=lecturers.find(l=>l.id===id);
              const type=effectiveCell.isTutorial?"Tutorial":effectiveCell.isLab?"Lab":"Theory";
              ongoing.push({lecId:id,lecName:lec?.name||id,color:lec?.color||"#6366f1",subject:effectiveCell.subject,sem,section:sec,room:effectiveCell.room||"—",type});
            });
          }
        } else {
          freeSections.push({sem,section:sec});
        }
      });
    });
  }

  const isBreak = slot==="BREAK";
  const isOutside = !slot;

  return (
    <div style={{padding:"20px 24px",overflowY:"auto",flex:1}}>
      {/* Time display */}
      <div style={{background:"linear-gradient(135deg,#1e293b,#334155)",borderRadius:16,padding:"20px 24px",marginBottom:20,display:"flex",alignItems:"center",justifyContent:"space-between"}}>
        <div>
          <div style={{color:"rgba(255,255,255,0.6)",fontSize:11,fontWeight:600,marginBottom:4}}>CURRENT TIME</div>
          <div style={{color:"white",fontSize:28,fontWeight:800,fontVariantNumeric:"tabular-nums"}}>{fmtTime()}</div>
          <div style={{color:"rgba(255,255,255,0.7)",fontSize:13,marginTop:2}}>{now.toLocaleDateString("en-IN",{weekday:"long",day:"numeric",month:"long",year:"numeric"})}</div>
        </div>
        <div style={{textAlign:"right"}}>
          <div style={{color:"rgba(255,255,255,0.6)",fontSize:11,fontWeight:600,marginBottom:4}}>CURRENT SLOT</div>
          {isOutside&&<div style={{color:"#94a3b8",fontSize:14,fontWeight:700}}>Outside College Hours</div>}
          {isBreak&&<div style={{color:"#f59e0b",fontSize:14,fontWeight:700}}>🔔 Break Time</div>}
          {slot&&!isBreak&&<div style={{color:"#86efac",fontSize:15,fontWeight:700}}>{SLOT_LABEL[slot]}</div>}
          {dayKey&&<div style={{color:"rgba(255,255,255,0.6)",fontSize:11,marginTop:2}}>{dayKey}</div>}
        </div>
      </div>

      {(isOutside||isBreak)&&(
        <div style={{background:"#fffbeb",border:"1px solid #fde68a",borderRadius:12,padding:"16px 20px",marginBottom:20,fontSize:13,color:"#92400e",textAlign:"center"}}>
          {isBreak?"☕ Currently break time. Next slot starts shortly.":"🏠 College hours are 9:00 AM – 5:00 PM, Monday to Friday."}
        </div>
      )}

      {cellKey&&(
        <>
          {/* Ongoing classes */}
          <div style={{fontWeight:700,fontSize:14,color:"#1e293b",marginBottom:12}}>
            🟢 Classes in Progress ({ongoing.length})
          </div>
          {ongoing.length===0&&(
            <div style={{background:"#f0fdf4",border:"1px solid #bbf7d0",borderRadius:10,padding:"14px 18px",fontSize:12,color:"#166534",marginBottom:16}}>
              No classes found for this slot. All sections may be free.
            </div>
          )}
          <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fill,minmax(220px,1fr))",gap:10,marginBottom:20}}>
            {ongoing.map((o,i)=>(
              <div key={i} style={{background:"white",border:`1.5px solid ${o.color}33`,borderLeft:`4px solid ${o.color}`,borderRadius:10,padding:"12px 14px"}}>
                <div style={{fontWeight:800,fontSize:12,color:o.color,marginBottom:4}}>{o.subject}{o.batchLabel&&<span style={{marginLeft:5,fontSize:10,fontWeight:600,background:`${o.color}15`,padding:"1px 6px",borderRadius:10}}>{o.batchLabel}</span>}</div>
                <div style={{fontSize:11,color:"#374151",marginBottom:2}}><b>{o.lecId}</b> — {o.lecName}</div>
                <div style={{display:"flex",gap:8,fontSize:10,color:"#64748b"}}>
                  <span>📍 Sem {o.sem} / Sec {o.section}</span>
                  <span>🚪 Rm {o.room}</span>
                </div>
                <div style={{marginTop:5,fontSize:9,padding:"2px 7px",borderRadius:10,background:`${o.color}15`,color:o.color,fontWeight:700,display:"inline-block"}}>{o.type}</div>
              </div>
            ))}
          </div>

          {/* Free sections */}
          {freeSections.length>0&&(
            <>
              <div style={{fontWeight:700,fontSize:14,color:"#1e293b",marginBottom:10}}>
                🆓 Free Sections Right Now ({freeSections.length})
              </div>
              <div style={{display:"flex",flexWrap:"wrap",gap:7}}>
                {freeSections.map((f,i)=>(
                  <div key={i} style={{background:"#f0fdf4",border:"1px solid #bbf7d0",borderRadius:8,padding:"7px 13px",fontSize:12,color:"#166534",fontWeight:600}}>
                    Sem {f.sem} / Sec {f.section}
                  </div>
                ))}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}

/* ─── TAB: LECTURERS ──────────────────────────────────────────────────────── */
function TabLecturers({ lecturers, allSemData }) {
  const [search, setSearch] = useState("");
  const filtered = lecturers.filter(l=>{
    const q=search.toLowerCase();
    return !q||l.id.toLowerCase().includes(q)||l.name.toLowerCase().includes(q);
  });

  // Build per-lecturer schedule summary
  const lecSchedule = {};
  Object.entries(allSemData).forEach(([sem,d])=>{
    Object.entries(d.timetable||{}).forEach(([sec,secData])=>{
      Object.entries(secData||{}).forEach(([key,cell])=>{
        if(!cell) return;
        if(cell.batches){ cell.batches.forEach(b=>(b.lecturers||[]).forEach(id=>{ if(!lecSchedule[id])lecSchedule[id]=[]; lecSchedule[id].push({key,sub:b.subject,sem,sec,type:"Lab",batchLabel:b.batchLabel}); })); }
        else if(cell.lecturers?.length){ cell.lecturers.forEach(id=>{ if(!lecSchedule[id])lecSchedule[id]=[]; const type=cell.isTutorial?"Tutorial":cell.isLab?"Lab":"Theory"; lecSchedule[id].push({key,sub:cell.subject,sem,sec,type}); }); }
      });
    });
  });

  return (
    <div style={{padding:"20px 24px",overflowY:"auto",flex:1}}>
      <div style={{display:"flex",alignItems:"center",gap:12,marginBottom:18}}>
        <div style={{fontWeight:800,fontSize:16,color:"#1e293b",flex:1}}>Faculty ({lecturers.length})</div>
        <div style={{position:"relative"}}>
          <span style={{position:"absolute",left:9,top:"50%",transform:"translateY(-50%)",fontSize:12,color:"#94a3b8"}}>🔍</span>
          <input value={search} onChange={e=>setSearch(e.target.value)} placeholder="Search name or ID…"
            style={{background:"white",border:"1.5px solid #e2e8f0",borderRadius:8,padding:"7px 10px 7px 28px",fontSize:12,color:"#1e293b",outline:"none",width:180}}/>
        </div>
      </div>

      {filtered.length===0&&<div style={{fontSize:12,color:"#94a3b8",textAlign:"center",padding:"30px 0"}}>No lecturers found.</div>}

      <div style={{display:"flex",flexDirection:"column",gap:12}}>
        {filtered.map(l=>{
          const sched=lecSchedule[l.id]||[];
          const over=l.used>l.load&&l.load>0;
          const sems=[...new Set(sched.map(s=>s.sem))];
          const subjects=[...new Set(sched.map(s=>s.sub))];
          return (
            <div key={l.id} style={{background:"white",border:`1.5px solid ${over?"#fca5a5":l.color+"33"}`,borderRadius:14,padding:"16px 18px",boxShadow:"0 1px 4px rgba(0,0,0,0.04)"}}>
              <div style={{display:"flex",alignItems:"flex-start",gap:12,marginBottom:12}}>
                <div style={{width:42,height:42,borderRadius:12,background:`${l.color}18`,border:`1.5px solid ${l.color}44`,display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0}}>
                  <span style={{fontWeight:800,fontSize:13,color:l.color}}>{l.id}</span>
                </div>
                <div style={{flex:1}}>
                  <div style={{fontWeight:700,fontSize:14,color:"#1e293b"}}>{l.name}</div>
                  {l.subjects?.length>0&&<div style={{fontSize:11,color:"#64748b",marginTop:2}}>{l.subjects.map(s=>s.subjectTitle||s.subCode).filter(Boolean).join(" · ")||"—"}</div>}
                  {sems.length>0&&<div style={{marginTop:4,display:"flex",gap:4,flexWrap:"wrap"}}>{sems.map(s=><span key={s} style={{fontSize:9,padding:"1px 7px",borderRadius:4,background:`${l.color}15`,color:l.color,fontWeight:700}}>Sem {s}</span>)}</div>}
                </div>
                <div style={{textAlign:"right"}}>
                  <div style={{fontSize:13,fontWeight:800,color:over?"#dc2626":"#1e293b"}}>{l.used}/{l.load}h</div>
                  <div style={{fontSize:10,color:over?"#dc2626":"#64748b"}}>{over?"⚠ Overloaded":"workload"}</div>
                </div>
              </div>

              <HBar value={l.used} max={l.load||1} color={over?"#ef4444":l.color} height={6}/>

              {/* Sessions per day */}
              {sched.length>0&&(
                <div style={{marginTop:10}}>
                  <div style={{fontSize:10,color:"#64748b",fontWeight:600,marginBottom:6}}>WEEKLY SCHEDULE ({sched.length} sessions)</div>
                  <div style={{display:"flex",flexWrap:"wrap",gap:5}}>
                    {sched.map((s,i)=>{
                      const [day,time]=s.key.split(/-(.+)/);
                      const typeColor=s.type==="Lab"?"#059669":s.type==="Tutorial"?"#0891b2":"#4f46e5";
                      return(
                        <div key={i} style={{fontSize:10,padding:"3px 8px",borderRadius:6,background:`${typeColor}10`,border:`1px solid ${typeColor}30`,color:typeColor,fontWeight:600}}>
                          {day} {SLOT_LABEL[time]||time} · {s.sub} {s.batchLabel?`[${s.batchLabel}]`:""} · Sem{s.sem}/{s.sec}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {l.activities?.length>0&&(
                <div style={{marginTop:8,fontSize:10,color:"#64748b"}}>
                  Activities: {l.activities.join(", ")}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ─── TAB: FREE SLOTS FINDER ──────────────────────────────────────────────── */
function TabFreeSlots({ lecturers, allSemData }) {
  const [selDay,  setSelDay]  = useState("Mon");
  const [selSlot, setSelSlot] = useState("09:00-10:00");

  // Build occupied map for selected day+slot across all sems/sections
  const occupiedSecs = {}; // "SemX/SecY" -> {cell,lecturers[]}
  const occupiedLecs = new Set();

  const activeSems = Object.keys(allSemData);
  activeSems.forEach(sem=>{
    const d=allSemData[sem];
    const sections=Object.keys(d.timetable||{});
    sections.forEach(sec=>{
      const key=`${selDay}-${selSlot}`;
      const cell=d.timetable[sec]?.[key];
      // Also check spanning from prev slot
      const prevTime=ALL_SLOTS[ALL_SLOTS.indexOf(selSlot)-1];
      const prevKey=prevTime?`${selDay}-${prevTime}`:null;
      const spanCell=prevKey?d.timetable[sec]?.[prevKey]:null;
      const eff=cell||(spanCell?.spans2||spanCell?.isLab||spanCell?.isTutorial?spanCell:null);
      if(eff){
        const lecs=eff.batches?eff.batches.flatMap(b=>b.lecturers||[]):(eff.lecturers||[]);
        occupiedSecs[`Sem${sem}/${sec}`]={cell:eff,lecs};
        lecs.forEach(id=>occupiedLecs.add(id));
      }
    });
  });

  const freeSecs = [];
  activeSems.forEach(sem=>{
    const sections=Object.keys(allSemData[sem].timetable||{});
    sections.forEach(sec=>{ if(!occupiedSecs[`Sem${sem}/${sec}`]) freeSecs.push({sem,sec}); });
  });
  const freeLecs = lecturers.filter(l=>!occupiedLecs.has(l.id));

  return (
    <div style={{padding:"20px 24px",overflowY:"auto",flex:1}}>
      <div style={{fontWeight:800,fontSize:16,color:"#1e293b",marginBottom:16}}>Free Slot Finder</div>

      {/* Filters */}
      <div style={{display:"flex",gap:12,marginBottom:20,flexWrap:"wrap"}}>
        <div>
          <div style={{fontSize:11,color:"#64748b",fontWeight:700,marginBottom:6}}>Day</div>
          <div style={{display:"flex",gap:5}}>
            {DAYS.map(d=>(
              <button key={d} onClick={()=>setSelDay(d)}
                style={{padding:"6px 12px",borderRadius:7,border:`1.5px solid ${selDay===d?"#6366f1":"#e2e8f0"}`,background:selDay===d?"#eff6ff":"white",color:selDay===d?"#4f46e5":"#374151",fontSize:11,fontWeight:600,cursor:"pointer"}}>
                {d}
              </button>
            ))}
          </div>
        </div>
        <div>
          <div style={{fontSize:11,color:"#64748b",fontWeight:700,marginBottom:6}}>Time Slot</div>
          <select value={selSlot} onChange={e=>setSelSlot(e.target.value)}
            style={{background:"white",border:"1.5px solid #e2e8f0",borderRadius:7,padding:"7px 12px",fontSize:12,color:"#1e293b",outline:"none",cursor:"pointer"}}>
            {ALL_SLOTS.map(s=><option key={s} value={s}>{SLOT_LABEL[s]}</option>)}
          </select>
        </div>
      </div>

      <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:16}}>
        {/* Free sections */}
        <div style={{background:"white",borderRadius:14,padding:18,border:"1px solid #e2e8f0"}}>
          <div style={{fontWeight:700,fontSize:13,color:"#059669",marginBottom:12}}>
            🆓 Free Sections ({freeSecs.length})
          </div>
          {freeSecs.length===0
            ?<div style={{fontSize:11,color:"#94a3b8"}}>All sections occupied at this slot.</div>
            :<div style={{display:"flex",flexWrap:"wrap",gap:6}}>
              {freeSecs.map((f,i)=>(
                <div key={i} style={{background:"#f0fdf4",border:"1px solid #bbf7d0",borderRadius:8,padding:"6px 12px",fontSize:12,color:"#166534",fontWeight:600}}>
                  Sem {f.sem} / Sec {f.sec}
                </div>
              ))}
            </div>
          }
        </div>

        {/* Occupied sections */}
        <div style={{background:"white",borderRadius:14,padding:18,border:"1px solid #e2e8f0"}}>
          <div style={{fontWeight:700,fontSize:13,color:"#dc2626",marginBottom:12}}>
            🔴 Occupied Sections ({Object.keys(occupiedSecs).length})
          </div>
          {Object.keys(occupiedSecs).length===0
            ?<div style={{fontSize:11,color:"#94a3b8"}}>No sections are occupied at this slot.</div>
            :<div style={{display:"flex",flexDirection:"column",gap:6}}>
              {Object.entries(occupiedSecs).map(([key,val],i)=>(
                <div key={i} style={{background:"#fef2f2",border:"1px solid #fecaca",borderRadius:8,padding:"7px 12px",fontSize:11}}>
                  <span style={{fontWeight:700,color:"#dc2626"}}>{key}</span>
                  <span style={{color:"#374151",marginLeft:8}}>{val.cell.subject}</span>
                  <span style={{color:"#64748b",marginLeft:6}}>({val.lecs.join("+") || "—"})</span>
                </div>
              ))}
            </div>
          }
        </div>

        {/* Free lecturers */}
        <div style={{background:"white",borderRadius:14,padding:18,border:"1px solid #e2e8f0",gridColumn:"1/-1"}}>
          <div style={{fontWeight:700,fontSize:13,color:"#059669",marginBottom:12}}>
            👨‍🏫 Available Lecturers at {selDay} {SLOT_LABEL[selSlot]} ({freeLecs.length})
          </div>
          {freeLecs.length===0
            ?<div style={{fontSize:11,color:"#94a3b8"}}>All lecturers are occupied at this slot.</div>
            :<div style={{display:"flex",flexWrap:"wrap",gap:7}}>
              {freeLecs.map(l=>(
                <div key={l.id} style={{display:"flex",alignItems:"center",gap:6,padding:"6px 12px",background:`${l.color}10`,border:`1px solid ${l.color}33`,borderRadius:20,fontSize:11}}>
                  <span style={{fontWeight:800,color:l.color}}>{l.id}</span>
                  <span style={{color:"#374151"}}>{l.name}</span>
                </div>
              ))}
            </div>
          }
        </div>
      </div>
    </div>
  );
}

/* ─── TAB: SECTIONS ───────────────────────────────────────────────────────── */
function TabSections({ lecturers, allSemData }) {
  const activeSems = Object.keys(allSemData);
  const [selSem, setSelSem] = useState(activeSems[0]||"");

  useEffect(()=>{ if(!selSem&&activeSems.length>0) setSelSem(activeSems[0]); },[activeSems]);

  if(activeSems.length===0) return (
    <div style={{padding:24,fontSize:13,color:"#94a3b8",textAlign:"center"}}>No timetable data found. Add data in the Editor first.</div>
  );

  const d = allSemData[selSem]||{};
  const sections = Object.keys(d.timetable||{}).sort();

  return (
    <div style={{padding:"20px 24px",overflowY:"auto",flex:1}}>
      <div style={{fontWeight:800,fontSize:16,color:"#1e293b",marginBottom:14}}>Section Coverage</div>
      <div style={{display:"flex",gap:6,marginBottom:20,flexWrap:"wrap"}}>
        {activeSems.map(s=>(
          <button key={s} onClick={()=>setSelSem(s)}
            style={{padding:"6px 14px",borderRadius:7,border:`1.5px solid ${selSem===s?"#6366f1":"#e2e8f0"}`,background:selSem===s?"#eff6ff":"white",color:selSem===s?"#4f46e5":"#374151",fontSize:12,fontWeight:600,cursor:"pointer"}}>
            Sem {s}
          </button>
        ))}
      </div>

      {sections.length===0&&<div style={{fontSize:12,color:"#94a3b8"}}>No sections in Sem {selSem}.</div>}

      <div style={{display:"flex",flexDirection:"column",gap:16}}>
        {sections.map(sec=>{
          const secData=d.timetable[sec]||{};
          // Count subjects, sessions, session types
          const subjectSet=new Set(), theoryC={}, labC={}, tutC={};
          Object.values(secData).forEach(cell=>{
            if(!cell) return;
            if(cell.batches){ cell.batches.forEach(b=>{ subjectSet.add(b.subject); labC[b.subject]=(labC[b.subject]||0)+1; }); }
            else if(cell.lecturers?.length){
              subjectSet.add(cell.subject);
              if(cell.isTutorial) tutC[cell.subject]=(tutC[cell.subject]||0)+1;
              else theoryC[cell.subject]=(theoryC[cell.subject]||0)+1;
            }
          });
          const subjects=[...subjectSet];
          const room=d.sectionRooms?.[sec]||d.room||"—";

          // Build a compact grid: days × slots
          return (
            <div key={sec} style={{background:"white",borderRadius:14,border:"1px solid #e2e8f0",overflow:"hidden"}}>
              <div style={{padding:"12px 16px",background:"#f8fafc",borderBottom:"1px solid #e2e8f0",display:"flex",alignItems:"center",justifyContent:"space-between"}}>
                <div style={{fontWeight:800,fontSize:14,color:"#1e293b"}}>Section {sec}</div>
                <div style={{display:"flex",gap:12,fontSize:11,color:"#64748b"}}>
                  <span>🚪 Rm {room}</span>
                  <span>📚 {subjects.length} subject{subjects.length!==1?"s":""}</span>
                  <span>📋 {Object.keys(secData).length} sessions/week</span>
                </div>
              </div>
              <div style={{overflowX:"auto"}}>
                <table style={{width:"100%",borderCollapse:"collapse",fontSize:10}}>
                  <thead>
                    <tr style={{background:"#f8fafc"}}>
                      <th style={{border:"1px solid #e2e8f0",padding:"6px 8px",fontWeight:700,color:"#475569",width:34}}>Day</th>
                      {ALL_SLOTS.map(sl=>(
                        <th key={sl} style={{border:"1px solid #e2e8f0",padding:"5px 4px",fontWeight:600,color:"#475569",minWidth:72,textAlign:"center",fontSize:9}}>{SLOT_LABEL[sl]}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {DAYS.map(day=>{
                      let skip=0;
                      return(
                        <tr key={day}>
                          <td style={{border:"1px solid #e2e8f0",padding:"5px 6px",fontWeight:700,color:"#64748b",textAlign:"center",background:"#fafafa",fontSize:10}}>{day}</td>
                          {ALL_SLOTS.map(sl=>{
                            if(skip>0){skip--;return null;}
                            const key=`${day}-${sl}`;
                            const cell=secData[key];
                            if(cell&&(cell.spans2||cell.isLab||cell.isTutorial)) skip=1;
                            if(!cell) return <td key={key} style={{border:"1px solid #e2e8f0",height:36}}/>;
                            const bg=cell.batches?d.subjectColors?.[cell.batches[0]?.subject]||"#059669":(d.subjectColors?.[cell.subject]||"#4f46e5");
                            return(
                              <td key={key} colSpan={cell.spans2||cell.isLab||cell.isTutorial?2:1}
                                style={{border:"1px solid #e2e8f0",padding:"4px 5px",background:`${bg}10`,verticalAlign:"middle"}}>
                                {cell.batches?(
                                  <div style={{display:"flex",flexDirection:"column",gap:1}}>
                                    {cell.batches.map((b,bi)=>{const bc=d.subjectColors?.[b.subject]||COLORS[bi%COLORS.length];return(
                                      <div key={bi} style={{borderLeft:`2px solid ${bc}`,paddingLeft:3,fontSize:9}}>
                                        <div style={{fontWeight:700,color:bc,lineHeight:1.1}}>{b.subject}</div>
                                        <div style={{color:"#374151"}}>{b.batchLabel} · {(b.lecturers||[]).join("+")}</div>
                                      </div>
                                    );})}
                                  </div>
                                ):(
                                  <div style={{textAlign:"center"}}>
                                    <div style={{fontWeight:700,fontSize:9,color:bg,lineHeight:1.2}}>{cell.subject}</div>
                                    <div style={{fontSize:8,color:"#64748b"}}>{cell.lecturers?.join("+")}</div>
                                  </div>
                                )}
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              {subjects.length>0&&(
                <div style={{padding:"10px 14px",borderTop:"1px solid #f1f5f9",display:"flex",flexWrap:"wrap",gap:5}}>
                  {subjects.map(sub=>{
                    const color=d.subjectColors?.[sub]||"#6366f1";
                    const tc=theoryC[sub]||0, lc=labC[sub]||0, tuC=tutC[sub]||0;
                    return(
                      <span key={sub} style={{fontSize:10,padding:"3px 9px",borderRadius:10,background:`${color}12`,color,border:`1px solid ${color}25`,fontWeight:600}}>
                        {sub} {tc?`${tc}T`:""}{lc?`${lc}L`:""}{tuC?`${tuC}Tu`:""}
                      </span>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* ─── MAIN HOD DASHBOARD ──────────────────────────────────────────────────── */
const COLORS = ["#4f46e5","#0891b2","#059669","#d97706","#dc2626","#7c3aed","#0284c7","#16a34a","#ea580c","#db2777"];
const TABS = [
  {id:"overview",  icon:"📊", label:"Overview"},
  {id:"livenow",   icon:"🕐", label:"Live Now"},
  {id:"lecturers", icon:"👩‍🏫", label:"Lecturers"},
  {id:"sections",  icon:"📅", label:"Sections"},
  {id:"freeslots", icon:"🔍", label:"Free Slots"},
];

export default function HodDashboard() {
  const navigate  = useNavigate();
  // Check if already authenticated through Login.js (sessionStorage clears on browser close)
  const [authed,  setAuthed]  = useState(() => {
    try {
      const auth = JSON.parse(sessionStorage.getItem("nie_auth"));
      return auth?.role === "HOD" || auth?.role === "Admin";
    } catch { return false; }
  });
  const [tab,     setTab]     = useState("overview");
  const [data,    setData]    = useState(null);
  const [time,    setTime]    = useState(fmtTime());

  useEffect(()=>{ const t=setInterval(()=>setTime(fmtTime()),30000); return()=>clearInterval(t); },[]);

  useEffect(()=>{
    if(authed) setData(loadAllData());
  },[authed]);

  const handleLogin = () => {
    setAuthed(true);
  };
  const handleLogout = () => {
    sessionStorage.removeItem("nie_auth"); // clear session auth
    setAuthed(false);
    setData(null);
    navigate("/");                       // back to login page
  };

  if(!authed) return <LoginScreen onLogin={handleLogin}/>;
  if(!data)   return <div style={{minHeight:"100vh",display:"flex",alignItems:"center",justifyContent:"center",fontSize:14,color:"#64748b"}}>Loading…</div>;

  const { meta, lecturers, allSemData } = data;
  const aiContext = buildAIContext(lecturers, allSemData, meta);

  return (
    <div style={{display:"flex",height:"100vh",fontFamily:"'Segoe UI',system-ui,sans-serif",background:"#f0f4ff",color:"#1e293b",overflow:"hidden"}}>

      {/* Sidebar */}
      <div style={{width:220,background:"#1e293b",display:"flex",flexDirection:"column",flexShrink:0}}>
        {/* Logo */}
        <div style={{padding:"16px 16px 12px",borderBottom:"1px solid #334155"}}>
          <div style={{display:"flex",alignItems:"center",gap:8}}>
            <div style={{width:32,height:32,background:"linear-gradient(135deg,#6366f1,#8b5cf6)",borderRadius:9,display:"flex",alignItems:"center",justifyContent:"center",fontSize:16,flexShrink:0}}>🏛️</div>
            <div>
              <div style={{fontWeight:800,fontSize:12,color:"#f8fafc",lineHeight:1.2}}>HOD Dashboard</div>
              <div style={{fontSize:9,color:"#475569",marginTop:1}}>{meta.branch||"CSE"} · {meta.collegeName||"NIE"}</div>
            </div>
          </div>
        </div>

        {/* Back + time */}
        <div style={{padding:"10px 14px",borderBottom:"1px solid #334155"}}>
          <button onClick={()=>navigate("/home")}
            style={{width:"100%",display:"flex",alignItems:"center",gap:6,padding:"6px 8px",background:"transparent",border:"none",borderRadius:6,cursor:"pointer",color:"#64748b",fontSize:11,marginBottom:8}}>
            ← Back to App
          </button>
          <div style={{fontSize:10,color:"#475569",textAlign:"center"}}>{time} · {new Date().toLocaleDateString("en-IN",{weekday:"short",day:"numeric",month:"short"})}</div>
        </div>

        {/* Nav tabs */}
        <nav style={{flex:1,padding:"10px 10px",display:"flex",flexDirection:"column",gap:2}}>
          {TABS.map(t=>(
            <button key={t.id} onClick={()=>setTab(t.id)}
              style={{display:"flex",alignItems:"center",gap:9,padding:"9px 12px",borderRadius:8,border:"none",cursor:"pointer",background:tab===t.id?"#6366f1":"transparent",color:tab===t.id?"white":"#94a3b8",fontSize:12,fontWeight:tab===t.id?700:500,textAlign:"left",transition:"background 0.15s,color 0.15s"}}>
              <span style={{fontSize:14}}>{t.icon}</span>{t.label}
            </button>
          ))}
        </nav>

        {/* Logout */}
        <div style={{padding:"10px 12px",borderTop:"1px solid #334155"}}>
          <button onClick={handleLogout}
            style={{width:"100%",padding:"8px",borderRadius:7,border:"1px solid #334155",background:"transparent",color:"#64748b",fontSize:11,cursor:"pointer",fontWeight:500}}>
            🚪 Logout
          </button>
        </div>
      </div>

      {/* Main content */}
      <div style={{flex:1,display:"flex",flexDirection:"column",overflow:"hidden"}}>
        {/* Top bar */}
        <div style={{background:"white",borderBottom:"1px solid #e2e8f0",padding:"10px 24px",display:"flex",alignItems:"center",gap:12,flexShrink:0}}>
          <div style={{flex:1}}>
            <div style={{fontWeight:800,fontSize:15,color:"#1e293b"}}>{meta.collegeName||"THE NATIONAL INSTITUTE OF ENGINEERING"}</div>
            <div style={{fontSize:11,color:"#64748b"}}>{meta.branch||"CSE"} · Sem {meta.semNum||"II"} · {meta.semester||"Even Semester"} · {meta.year||"2025-26"}</div>
          </div>
          <div style={{padding:"5px 12px",background:"#eff6ff",border:"1px solid #c7d2fe",borderRadius:8,fontSize:11,color:"#4f46e5",fontWeight:600}}>
            👤 HOD View
          </div>
          <div style={{fontSize:11,color:"#94a3b8"}}>{time}</div>
        </div>

        {/* Tab content */}
        <div style={{flex:1,overflow:"hidden",display:"flex",flexDirection:"column"}}>
          {tab==="overview"  && <TabOverview   lecturers={lecturers} allSemData={allSemData}/>}
          {tab==="livenow"   && <TabLiveNow    lecturers={lecturers} allSemData={allSemData}/>}
          {tab==="lecturers" && <TabLecturers  lecturers={lecturers} allSemData={allSemData}/>}
          {tab==="sections"  && <TabSections   lecturers={lecturers} allSemData={allSemData}/>}
          {tab==="freeslots" && <TabFreeSlots  lecturers={lecturers} allSemData={allSemData}/>}
        </div>
      </div>

      {/* AI Chat Agent */}
      <AiChat context={aiContext} meta={meta}/>
    </div>
  );
}