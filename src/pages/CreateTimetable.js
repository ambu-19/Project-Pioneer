import React, { useEffect, useState, useRef } from "react";
import { useNavigate } from "react-router-dom";

/* ─── CONSTANTS ─────────────────────────────────────────────────────────────── */
const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri"];
const BASE_TIMES    = ["09:00-10:00","10:00-11:00","BREAK1","11:30-12:30","12:30-01:30","BREAK2","02:30-03:30","03:30-04:30"];
const BASE_DISPLAY  = ["09:00–10:00","10:00–11:00","11:00–11:30","11:30–12:30","12:30–01:30","1:30–2:30","02:30–03:30","03:30–04:30"];
const EXTRA_TIME    = "04:30-05:00";
const EXTRA_DISPLAY = "04:30–05:00";
const COLORS = ["#4f46e5","#0891b2","#059669","#d97706","#dc2626","#7c3aed","#0284c7","#16a34a","#ea580c","#db2777","#0d9488","#b45309","#7c3aed","#be185d","#1d4ed8"];
const MAX_SECTIONS  = 12;
const SEMESTERS     = ["I","II","III","IV","V","VI","VII","VIII"];

const LECTURERS_KEY  = "nie_tt_lecturers_v6";
const SEM_KEY_PREFIX = "nie_tt_sem_v6_";
const META_KEY       = "nie_tt_meta_v6";

function getSemKey(semNum)       { return `${SEM_KEY_PREFIX}${semNum||"II"}`; }
function loadLecturers()         { try { return JSON.parse(localStorage.getItem(LECTURERS_KEY)) || []; } catch { return []; } }
function saveLecturers(arr)      { try { localStorage.setItem(LECTURERS_KEY, JSON.stringify(arr)); } catch {} }
function loadSemRaw(semNum)      { try { return JSON.parse(localStorage.getItem(getSemKey(semNum))) || {}; } catch { return {}; } }
function saveSemRaw(d, semNum)   { try { localStorage.setItem(getSemKey(semNum||"II"), JSON.stringify(d)); } catch {} }
function loadMeta()              { try { return JSON.parse(localStorage.getItem(META_KEY)) || {}; } catch { return {}; } }
function saveMeta(d)             { try { localStorage.setItem(META_KEY, JSON.stringify(d)); } catch {} }

function recalcUsedAllSems(lecturers) {
  const usedMap = {};
  for (const semNum of SEMESTERS) {
    const semData = loadSemRaw(semNum);
    const timetable = semData.timetable || {};
    Object.values(timetable).forEach(secData => {
      Object.values(secData || {}).forEach(cell => {
        if (cell.batches && cell.batches.length > 0) {
          cell.batches.forEach(batch => {
            (batch.lecturers || []).forEach(id => { usedMap[id] = (usedMap[id] || 0) + 1; });
          });
        } else {
          (cell.lecturers || []).forEach(id => { usedMap[id] = (usedMap[id] || 0) + 1; });
        }
      });
    });
  }
  return lecturers.map(l => ({
    ...l,
    used: (usedMap[l.id] || 0) +
      ((l.activities || []).reduce((s, a) => {
        const m = a.match(/\((\d+)h\)/); return s + (m ? parseInt(m[1]) : 0);
      }, 0))
  }));
}

/* ─── SLOT ADJACENCY HELPERS ─────────────────────────────────────────────────
 * Labs and tutorials span 2 consecutive non-break time slots (colSpan=2).
 * The cell is always stored under the FIRST slot's key, but the lecturer is
 * physically busy for BOTH slots.  We therefore need to:
 *   1. When checking slot S  → also check if lecturer is in a spanning cell
 *      stored at the PREVIOUS slot (prev slot's cell spans into S).
 *   2. When the thing being dropped is itself a spanning session → also mark
 *      the NEXT slot as occupied.
 * ─────────────────────────────────────────────────────────────────────────── */

/** All non-break slots in order (same order as BASE_TIMES + optional extra). */
const ALL_SLOTS = ["09:00-10:00","10:00-11:00","11:30-12:30","12:30-01:30","02:30-03:30","03:30-04:30","04:30-05:00"];

/**
 * Given a slotKey like "Mon-09:00-10:00", return the previous non-break slot
 * key on the same day, or null if none.
 */
function prevSlotKey(slotKey) {
  const dashIdx = slotKey.indexOf("-");
  const day  = slotKey.slice(0, dashIdx);
  const time = slotKey.slice(dashIdx + 1);
  const idx  = ALL_SLOTS.indexOf(time);
  if (idx <= 0) return null;
  return `${day}-${ALL_SLOTS[idx - 1]}`;
}

/**
 * Given a slotKey, return the next non-break slot key on the same day,
 * or null if none.
 */
function nextSlotKey(slotKey) {
  const dashIdx = slotKey.indexOf("-");
  const day  = slotKey.slice(0, dashIdx);
  const time = slotKey.slice(dashIdx + 1);
  const idx  = ALL_SLOTS.indexOf(time);
  if (idx < 0 || idx >= ALL_SLOTS.length - 1) return null;
  return `${day}-${ALL_SLOTS[idx + 1]}`;
}

/** Return true if this cell is a spanning (lab / tutorial) cell. */
function cellSpans(cell) {
  return !!(cell && (cell.spans2 || cell.isLab || cell.isTutorial));
}

/** Check whether lecId is in a cell (direct or batch). */
function lecInCell(cell, lecId) {
  if (!cell) return false;
  if (cell.batches && cell.batches.length > 0) {
    return cell.batches.some(b => b.lecturers?.includes(lecId));
  }
  return !!(cell.lecturers?.includes(lecId));
}

/**
 * Check if a lecturer is already assigned to a given time slot
 * across ALL semesters and ALL sections (excluding current sem+section).
 *
 * Handles spanning (lab/tutorial) cells in both directions:
 *   • If the target slot is the 2nd half of a spanning cell stored at prevSlot
 *     → conflict.
 *   • If the target slot itself has the lecturer → conflict.
 *   • If `isSpanning` is true (the thing being dropped is a lab/tutorial),
 *     also check the NEXT slot for any existing assignment.
 *
 * Returns { conflict: bool, details: string[] }
 */
function checkLecturerConflict(lecId, slotKey, currentSemNum, currentSection, isSpanning = false) {
  // Build the set of slot keys we need to verify are free
  const slotsToCheck = [slotKey];
  if (isSpanning) {
    const nxt = nextSlotKey(slotKey);
    if (nxt) slotsToCheck.push(nxt);
  }

  const conflictSet = new Set();

  for (const semNum of SEMESTERS) {
    const semData   = loadSemRaw(semNum);
    const timetable = semData.timetable || {};
    const sectionCount = semData.sectionCount || 3;
    const sections  = Array.from({ length: Math.min(sectionCount, MAX_SECTIONS) }, (_, i) => String.fromCharCode(65 + i));

    for (const sec of sections) {
      if (semNum === currentSemNum && sec === currentSection) continue;
      const secData = timetable[sec] || {};

      for (const checkKey of slotsToCheck) {
        // Direct hit: lecturer stored at checkKey
        if (lecInCell(secData[checkKey], lecId)) {
          conflictSet.add(`Sem ${semNum} / Sec ${sec} (slot: ${checkKey})`);
          break;
        }

        // Indirect hit: checkKey is the 2nd slot of a spanning cell stored at prevKey
        const prevKey = prevSlotKey(checkKey);
        if (prevKey) {
          const prevCell = secData[prevKey];
          if (cellSpans(prevCell) && lecInCell(prevCell, lecId)) {
            conflictSet.add(`Sem ${semNum} / Sec ${sec} (slot: ${prevKey}+next)`);
            break;
          }
        }
      }
    }
  }

  const conflicts = [...conflictSet];
  return {
    conflict: conflicts.length > 0,
    details:  conflicts.join(", "),
  };
}

/* ─── MODAL ── */
function Modal({ title, onClose, children, wide }) {
  return (
    <div style={{position:"fixed",inset:0,background:"rgba(0,0,0,0.55)",zIndex:3000,display:"flex",alignItems:"center",justifyContent:"center",padding:16}}>
      <div style={{background:"#fff",borderRadius:16,padding:28,width:"100%",maxWidth:wide?680:480,maxHeight:"92vh",overflowY:"auto",boxShadow:"0 24px 80px rgba(0,0,0,0.3)",position:"relative"}}>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:20}}>
          <h3 style={{margin:0,fontSize:16,fontWeight:700,color:"#1e293b"}}>{title}</h3>
          <button onClick={onClose} style={{width:30,height:30,borderRadius:"50%",background:"#f1f5f9",border:"none",fontSize:16,cursor:"pointer",color:"#64748b",display:"flex",alignItems:"center",justifyContent:"center",lineHeight:1,flexShrink:0}}>✕</button>
        </div>
        {children}
      </div>
    </div>
  );
}

function Field({ label, value, onChange, type="text", placeholder="", small }) {
  return (
    <div style={{marginBottom:small?10:14}}>
      <label style={{display:"block",fontSize:11,color:"#64748b",marginBottom:4,fontWeight:700,textTransform:"uppercase",letterSpacing:0.5}}>{label}</label>
      <input type={type} value={value} onChange={e=>onChange(e.target.value)} placeholder={placeholder}
        style={{width:"100%",boxSizing:"border-box",background:"#f8fafc",border:"1.5px solid #e2e8f0",borderRadius:8,padding:small?"7px 10px":"10px 12px",color:"#1e293b",fontSize:13,outline:"none"}} />
    </div>
  );
}

/* ─── CELL RENDERER ── */
function renderCellContent(cell, subjectColors, small=false) {
  if (!cell) return null;
  const hasBatches = cell.batches && cell.batches.length > 0;
  if (hasBatches) {
    return (
      <div style={{width:"100%",height:"100%",display:"flex",flexDirection:"column",gap:1}}>
        {cell.batches.map((b, i) => {
          const bColor = subjectColors[b.subject] || COLORS[i % COLORS.length];
          return (
            <div key={i} style={{flex:1,background:`${bColor}12`,borderRadius:2,padding:"1px 4px",display:"flex",flexDirection:"column",justifyContent:"center",borderLeft:`3px solid ${bColor}`}}>
              <div style={{fontWeight:700,fontSize:small?7:8.5,color:bColor,lineHeight:1.1}}>{b.subject||"—"}</div>
              <div style={{fontSize:small?6:7.5,color:"#374151",fontWeight:600}}>{b.batchLabel||`B${i+1}`}</div>
              <div style={{fontSize:small?6:7,color:"#64748b"}}>{(b.lecturers||[]).join("+")} | {b.room||"—"}</div>
            </div>
          );
        })}
      </div>
    );
  }
  const bg = subjectColors[cell.subject] || "#4f46e5";
  return (
    <div style={{padding:"2px 3px",textAlign:"center",width:"100%"}}>
      <div style={{fontWeight:700,fontSize:small?8:9,color:bg,lineHeight:1.2}}>{cell.subject}</div>
      {cell.lecturers?.length>0 && <div style={{fontSize:small?7:8,color:"#444",marginTop:1}}>{cell.lecturers.join("+")}</div>}
      {cell.room && <div style={{fontSize:small?6.5:7.5,color:"#888"}}>{cell.room}</div>}
    </div>
  );
}

/* ─── HELPER: get lecturers actually used in a section ── */
function getLecturersForSection(section, timetableData, allLecturers) {
  const secData = timetableData[section] || {};
  const usedIds = new Set();
  Object.values(secData).forEach(cell => {
    if (cell.batches && cell.batches.length > 0) {
      cell.batches.forEach(b => (b.lecturers || []).forEach(id => usedIds.add(id)));
    } else {
      (cell.lecturers || []).forEach(id => usedIds.add(id));
    }
  });
  return allLecturers.filter(l => usedIds.has(l.id));
}

/* ─── SECTION TIMETABLE PRINT VIEW ── */
export function TimetableView({ meta, section, timetableData, lecturers, subjectColors, sectionRooms={}, times=BASE_TIMES, displayTimes=BASE_DISPLAY }) {
  const data = timetableData[section] || {};
  const room = sectionRooms[section] || meta.room || "101";
  const sectionLecturers = getLecturersForSection(section, timetableData, lecturers);

  return (
    <div style={{fontFamily:"'Times New Roman',serif",background:"white",padding:"14px 18px",color:"#111",width:"100%",boxSizing:"border-box"}}>
      <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",borderBottom:"2.5px solid #111",paddingBottom:8,marginBottom:8}}>
        <div style={{width:56,height:56,border:"1.5px solid #333",display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0}}>
          {meta.collegeLogo?<img src={meta.collegeLogo} style={{width:56,height:56,objectFit:"contain"}} alt="logo"/>:<span style={{fontSize:7,color:"#666",textAlign:"center"}}>College Logo</span>}
        </div>
        <div style={{flex:1,textAlign:"center",padding:"0 12px"}}>
          <div style={{fontWeight:700,fontSize:13,letterSpacing:0.8,textTransform:"uppercase"}}>{meta.collegeName||"THE NATIONAL INSTITUTE OF ENGINEERING"}</div>
          <div style={{fontSize:9.5,marginTop:2}}>TIME TABLE: {meta.year||"2025–2026"} ({meta.semester||"Even Semester"})</div>
          <div style={{fontSize:9,marginTop:1}}>{meta.dateRange||"16th February 2026 to 5th June 2026"}</div>
          <div style={{fontSize:9}}>({meta.campus||"North Campus"})</div>
        </div>
        <div style={{width:56,height:56,border:"1.5px solid #333",display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0}}>
          {meta.branchLogo?<img src={meta.branchLogo} style={{width:56,height:56,objectFit:"contain"}} alt="branch"/>:<span style={{fontSize:7,color:"#666",textAlign:"center"}}>Branch Logo</span>}
        </div>
      </div>
      <div style={{display:"flex",gap:16,fontSize:10,fontWeight:700,marginBottom:6,borderBottom:"1px solid #ccc",paddingBottom:4}}>
        <span>Sem: {meta.semNum||"II"}</span><span>Branch: {meta.branch||"CSE"}</span>
        <span>Section: {section}</span><span>Room No.: {room}</span>
      </div>
      <table style={{width:"100%",borderCollapse:"collapse",fontSize:9,tableLayout:"fixed"}}>
        <colgroup>
          <col style={{width:"5%"}}/>
          {times.map(t=>t.startsWith("BREAK")?<col key={t} style={{width:"2%"}}/>:<col key={t} style={{width:"13.5%"}}/>)}
        </colgroup>
        <thead>
          <tr style={{background:"#f0f0f0"}}>
            <th style={{border:"1px solid #888",padding:"4px 3px",fontStyle:"italic"}}>Days</th>
            {times.map((t,i)=>t.startsWith("BREAK")
              ?<th key={t} style={{border:"1px solid #888",padding:"2px 1px",background:"#e0e0e0",writingMode:"vertical-rl",fontSize:6,fontWeight:700,letterSpacing:0.5,textAlign:"center"}}>{t==="BREAK1"?"11:00-11:30":"1:30-2:30"}</th>
              :<th key={t} style={{border:"1px solid #888",padding:"4px 2px",textAlign:"center",fontSize:8}}>{displayTimes[i]}</th>
            )}
          </tr>
        </thead>
        <tbody>
          {DAYS.map((day,dayIdx)=>{
            let skipCount=0;
            return (
              <tr key={day} style={{height:44}}>
                <td style={{border:"1px solid #888",padding:"3px 4px",fontWeight:700,textAlign:"center",fontSize:9,background:"#fafafa"}}>{day}</td>
                {times.map(time=>{
                  if(time.startsWith("BREAK")){if(dayIdx!==0)return null;return<td key={time} rowSpan={DAYS.length} style={{border:"1px solid #888",background:"#e0e0e0",textAlign:"center",verticalAlign:"middle",writingMode:"vertical-rl",fontSize:8,fontWeight:700,letterSpacing:2,color:"#555",padding:"4px 2px"}}>BREAK</td>;}
                  if(skipCount>0){skipCount--;return null;}
                  const key=`${day}-${time}`;const cell=data[key];
                  if(cell){
                    const spans2=cell.spans2||cell.isLab||cell.isTutorial;
                    if(spans2)skipCount=1;
                    return(
                      <td key={key} colSpan={spans2?2:1} style={{border:"1px solid #888",padding:"2px",verticalAlign:"middle",background:"white"}}>
                        {renderCellContent(cell,subjectColors,true)}
                      </td>
                    );
                  }
                  return<td key={key} style={{border:"1px solid #888"}}/>;
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
      {sectionLecturers.length > 0 && (
        <table style={{width:"100%",borderCollapse:"collapse",fontSize:8.5,marginTop:10}}>
          <thead><tr style={{background:"#f0f0f0"}}><th style={{border:"1px solid #888",padding:"3px 5px",width:24}}>Sl.</th><th style={{border:"1px solid #888",padding:"3px 5px"}}>Sub. Code</th><th style={{border:"1px solid #888",padding:"3px 5px"}}>Subject Title</th><th style={{border:"1px solid #888",padding:"3px 5px",width:80}}>Credits (L:T:P:S)</th><th style={{border:"1px solid #888",padding:"3px 5px"}}>Course Instructor</th><th style={{border:"1px solid #888",padding:"3px 5px",width:40}}>Initials</th></tr></thead>
          <tbody>{sectionLecturers.map((l,i)=><tr key={l.id}><td style={{border:"1px solid #888",padding:"3px 5px",textAlign:"center"}}>{i+1}</td><td style={{border:"1px solid #888",padding:"3px 5px"}}>{(l.subjects&&l.subjects[0]?.subCode)||l.subCode||"—"}</td><td style={{border:"1px solid #888",padding:"3px 5px"}}>{(l.subjects&&l.subjects[0]?.subjectTitle)||l.subjectTitle||l.name}</td><td style={{border:"1px solid #888",padding:"3px 5px",textAlign:"center"}}>{(l.subjects&&l.subjects[0]?.credits)||l.credits||"—"}</td><td style={{border:"1px solid #888",padding:"3px 5px"}}>{l.name}</td><td style={{border:"1px solid #888",padding:"3px 5px",textAlign:"center"}}>{l.id}</td></tr>)}</tbody>
        </table>
      )}
      <div style={{display:"flex",justifyContent:"space-between",marginTop:20,fontSize:9}}>
        <div style={{textAlign:"center"}}><div style={{borderTop:"1px solid #111",paddingTop:3,marginTop:20,minWidth:130}}><div style={{fontWeight:700}}>Chairman</div><div>Timetable Committee</div><div>{meta.collegeName||"The National Institute of Engineering"}</div><div>{meta.city||"Mysuru"}</div></div></div>
        <div style={{textAlign:"center"}}><div style={{borderTop:"1px solid #111",paddingTop:3,marginTop:20,minWidth:130}}><div style={{fontWeight:700}}>Principal</div><div style={{fontStyle:"italic"}}>PRINCIPAL</div><div>{meta.collegeName||"The National Institute of Engineering"}</div><div>{meta.city||"MYSURU-570008"}</div></div></div>
      </div>
    </div>
  );
}

/* ─── UNIFIED INDIVIDUAL TIMETABLE VIEW (all sems + sections in ONE table) ── */
export function IndividualTimetableView({
  lec,
  // NEW prop — full map of all semester data
  allSemData,
  // OLD props (from IndividualTimetable.jsx) — kept for backward compat
  timetableData,
  sections: sectionsOld,
  meta,
  subjectColors: passedSubjectColors,
  sectionRooms: passedSectionRooms = {},
  times: passedTimes = BASE_TIMES,
  displayTimes: passedDisplayTimes = BASE_DISPLAY,
}) {
  // ── BACKWARD COMPAT ──────────────────────────────────────────────────────
  // If old caller passes timetableData+sections instead of allSemData,
  // wrap them into the allSemData shape so the rest of the function works.
  const resolvedAllSemData = allSemData || (() => {
    if (!timetableData || !meta?.semNum) return {};
    return {
      [meta.semNum]: {
        timetable: timetableData,
        subjectColors: passedSubjectColors || {},
        sectionRooms: passedSectionRooms,
        sectionCount: sectionsOld?.length || 3,
        showExtraPeriod: (passedTimes || []).includes(EXTRA_TIME),
      }
    };
  })();
  // ─────────────────────────────────────────────────────────────────────────

  const activeSems = SEMESTERS.filter(s => resolvedAllSemData[s]);

  // For each (day, time) slot, collect ALL assignments for this lecturer across all sems & sections
  const scheduleMap = {}; // key: "Day-time" -> array of { subject, section, semNum, room, batchLabel, color }

  activeSems.forEach(semNum => {
    const d = resolvedAllSemData[semNum];
    const timetable = d.timetable || {};
    const subjectColors = d.subjectColors || {};
    const sectionRooms = d.sectionRooms || {};
    const sectionCount = d.sectionCount || 3;
    const sections = Array.from({ length: Math.min(sectionCount, MAX_SECTIONS) }, (_, i) => String.fromCharCode(65 + i));
    const times = d.showExtraPeriod ? [...BASE_TIMES, EXTRA_TIME] : BASE_TIMES;

    sections.forEach(sec => {
      const secData = timetable[sec] || {};
      times.forEach(time => {
        if (time.startsWith("BREAK")) return;
        const key = `${sec}-${time}`; // internal key for timetable lookup
        const cell = secData[`${DAYS[0]}-${time}`]; // check shape - actually iterate days
      });

      // iterate all cells in this section
      Object.entries(secData).forEach(([cellKey, cell]) => {
        if (!cell) return;
        // cellKey format: "Mon-09:00-10:00"
        const room = sectionRooms[sec] || d.room || "—";
        if (cell.batches && cell.batches.length > 0) {
          cell.batches.forEach(b => {
            if (b.lecturers?.includes(lec.id)) {
              if (!scheduleMap[cellKey]) scheduleMap[cellKey] = [];
              scheduleMap[cellKey].push({
                subject: b.subject || "—",
                section: sec,
                semNum,
                room: b.room || room,
                batchLabel: b.batchLabel,
                color: subjectColors[b.subject] || "#4f46e5",
                spans2: cell.spans2 || cell.isLab,
                sessionType: cell.sessionType || "lab",
              });
            }
          });
        } else if (cell.lecturers?.includes(lec.id)) {
          if (!scheduleMap[cellKey]) scheduleMap[cellKey] = [];
          scheduleMap[cellKey].push({
            subject: cell.subject || "—",
            section: sec,
            semNum,
            room: cell.room || room,
            color: subjectColors[cell.subject] || "#4f46e5",
            spans2: cell.spans2 || cell.isLab || cell.isTutorial,
            sessionType: cell.sessionType || "theory",
          });
        }
      });
    });
  });

  // Determine which time slots to show (union of all sems)
  const hasExtra = activeSems.some(s => resolvedAllSemData[s]?.showExtraPeriod);
  const TIMES = hasExtra ? [...BASE_TIMES, EXTRA_TIME] : BASE_TIMES;
  const DISPLAY = hasExtra ? [...BASE_DISPLAY, EXTRA_DISPLAY] : BASE_DISPLAY;

  // Count workload
  let theoryCount = 0, labCount = 0, tutorialCount = 0;
  Object.values(scheduleMap).forEach(entries => {
    entries.forEach(e => {
      if (e.sessionType === "lab") labCount++;
      else if (e.sessionType === "tutorial") tutorialCount++;
      else theoryCount++;
    });
  });

  const activityMap = {};
  (lec.activities || []).forEach(a => {
    const m = a.match(/^(.+?)\s*\((\d+)h\)$/);
    if (m) { const name = m[1].trim(); activityMap[name] = (activityMap[name] || 0) + parseInt(m[2]); }
  });

  const FIXED_ACT_COLS = ["Internship", "IKS", "AP+Proc"];
  const fixedVals = FIXED_ACT_COLS.map(col => {
    const key = Object.keys(activityMap).find(k => k.toLowerCase() === col.toLowerCase());
    return key ? activityMap[key] : 0;
  });
  const extraCols = Object.entries(activityMap)
    .filter(([name]) => !FIXED_ACT_COLS.some(fc => fc.toLowerCase() === name.toLowerCase()));
  const totalActivityHours = Object.values(activityMap).reduce((s, h) => s + h, 0);
  const totalLoad = theoryCount + labCount + tutorialCount + totalActivityHours;

  const subjectLabel = lec.subjects?.map(s => s.subjectTitle || s.subCode).filter(Boolean).join(", ") || lec.subjectTitle || "—";

  const parts = [];
  if (theoryCount > 0) parts.push(`${theoryCount}T`);
  if (labCount > 0) parts.push(`${labCount}L`);
  if (tutorialCount > 0) parts.push(`${tutorialCount}Tu`);
  const peBreakdown = parts.length ? parts.join(",") : "—";

  const totalCols = 2 + FIXED_ACT_COLS.length + extraCols.length;

  return (
    <div style={{fontFamily:"'Times New Roman',serif",background:"white",padding:"14px 18px",color:"#111",width:"100%",boxSizing:"border-box"}}>
      {/* Header */}
      <div style={{display:"flex",alignItems:"center",justifyContent:"space-between",borderBottom:"2.5px solid #111",paddingBottom:8,marginBottom:8}}>
        <div style={{width:54,height:54,border:"1.5px solid #333",display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0}}>
          {meta.collegeLogo?<img src={meta.collegeLogo} style={{width:54,height:54,objectFit:"contain"}} alt="logo"/>:<span style={{fontSize:7,color:"#666",textAlign:"center"}}>Logo</span>}
        </div>
        <div style={{flex:1,textAlign:"center",padding:"0 10px"}}>
          <div style={{fontWeight:700,fontSize:12,letterSpacing:0.8,textTransform:"uppercase"}}>{meta.collegeName||"THE NATIONAL INSTITUTE OF ENGINEERING"}</div>
          <div style={{fontSize:9,marginTop:2}}>INDIVIDUAL TIME TABLE: {meta.year||"2025–2026"} ({meta.semester||"Even Semester"})</div>
          <div style={{fontSize:9,marginTop:1}}>{meta.dateRange}</div>
          <div style={{fontSize:9}}>({meta.campus||"North Campus"})</div>
        </div>
        <div style={{width:54,height:54,border:"1.5px solid #333",display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0}}>
          {meta.branchLogo?<img src={meta.branchLogo} style={{width:54,height:54,objectFit:"contain"}} alt="branch"/>:<span style={{fontSize:7,color:"#666",textAlign:"center"}}>Logo</span>}
        </div>
      </div>

      {/* Info table */}
      <table style={{width:"100%",borderCollapse:"collapse",fontSize:9,marginBottom:6}}>
        <tbody>
          <tr>
            <td style={{border:"1px solid #888",padding:"3px 8px",fontWeight:700,background:"#f8f8f8",width:"14%"}}>Faculty Name</td>
            <td style={{border:"1px solid #888",padding:"3px 8px",width:"20%"}}>{lec.name}</td>
            <td style={{border:"1px solid #888",padding:"3px 8px",fontWeight:700,background:"#f8f8f8",width:"10%"}}>Subject</td>
            <td style={{border:"1px solid #888",padding:"3px 8px",width:"20%"}}>{subjectLabel}</td>
            <td style={{border:"1px solid #888",padding:"3px 8px",fontWeight:700,background:"#f8f8f8",width:"8%"}}>Initials</td>
            <td style={{border:"1px solid #888",padding:"3px 8px",width:"8%"}}>{lec.id}</td>
            <td style={{border:"1px solid #888",padding:"3px 8px",fontWeight:700,background:"#f8f8f8",width:"8%"}}>Branch</td>
            <td style={{border:"1px solid #888",padding:"3px 8px",width:"12%"}}>{meta.branch||"CSE"}</td>
          </tr>
          <tr>
            <td style={{border:"1px solid #888",padding:"3px 8px",fontWeight:700,background:"#f8f8f8"}}>Dept.</td>
            <td colSpan={7} style={{border:"1px solid #888",padding:"3px 8px"}}>Dept. of {meta.branch||"Computer Science & Engineering"}, {meta.collegeName||"The National Institute of Engineering"}</td>
          </tr>
        </tbody>
      </table>

      {/* Unified timetable grid */}
      <table style={{width:"100%",borderCollapse:"collapse",fontSize:8.5,tableLayout:"fixed"}}>
        <colgroup>
          <col style={{width:"5%"}}/>
          {TIMES.map(t=>t.startsWith("BREAK")?<col key={t} style={{width:"2%"}}/>:<col key={t} style={{width:"13.5%"}}/>)}
        </colgroup>
        <thead>
          <tr style={{background:"#f0f0f0"}}>
            <th style={{border:"1px solid #888",padding:"4px 3px",fontStyle:"italic",fontSize:8}}>Days</th>
            {TIMES.map((t,i)=>t.startsWith("BREAK")
              ?<th key={t} style={{border:"1px solid #888",background:"#e0e0e0",writingMode:"vertical-rl",fontSize:6,fontWeight:700,letterSpacing:0.5,padding:"2px 1px",textAlign:"center"}}>{t==="BREAK1"?"11:00-11:30":"1:30-2:30"}</th>
              :<th key={t} style={{border:"1px solid #888",padding:"4px 2px",textAlign:"center",fontSize:7.5}}>{DISPLAY[i]}</th>
            )}
          </tr>
        </thead>
        <tbody>
          {DAYS.map((day, dayIdx) => {
            let skipCount = 0;
            return (
              <tr key={day} style={{height:52}}>
                <td style={{border:"1px solid #888",padding:"3px 4px",fontWeight:700,textAlign:"center",fontSize:9,background:"#fafafa"}}>{day}</td>
                {TIMES.map(time => {
                  if (time.startsWith("BREAK")) {
                    if (dayIdx !== 0) return null;
                    return <td key={time} rowSpan={DAYS.length} style={{border:"1px solid #888",background:"#e0e0e0",textAlign:"center",verticalAlign:"middle",writingMode:"vertical-rl",fontSize:7,fontWeight:700,letterSpacing:2,color:"#555",padding:"4px 2px"}}>BREAK</td>;
                  }
                  if (skipCount > 0) { skipCount--; return null; }
                  const cellKey = `${day}-${time}`;
                  const entries = scheduleMap[cellKey] || [];
                  const hasSpan = entries.some(e => e.spans2);
                  if (hasSpan) skipCount = 1;

                  if (entries.length === 0) {
                    return <td key={cellKey} style={{border:"1px solid #888"}} colSpan={hasSpan?2:1}/>;
                  }

                  return (
                    <td key={cellKey} colSpan={hasSpan?2:1} style={{border:"1px solid #888",padding:"2px",verticalAlign:"top"}}>
                      <div style={{display:"flex",flexDirection:"column",gap:1,height:"100%"}}>
                        {entries.map((e, ei) => (
                          <div key={ei} style={{flex:1,background:`${e.color}12`,borderLeft:`3px solid ${e.color}`,borderRadius:2,padding:"1px 3px",minHeight:14}}>
                            <div style={{fontWeight:700,fontSize:7.5,color:e.color,lineHeight:1.1}}>{e.subject}</div>
                            <div style={{fontSize:7,color:"#1e40af",fontWeight:700}}>
                              Sem:{e.semNum} Sec:{e.section}
                              {e.batchLabel && <span> {e.batchLabel}</span>}
                            </div>
                            <div style={{fontSize:6.5,color:"#64748b"}}>Rm:{e.room}</div>
                          </div>
                        ))}
                      </div>
                    </td>
                  );
                })}
              </tr>
            );
          })}
        </tbody>
      </table>

      {/* Saturday row */}
      <table style={{width:"100%",borderCollapse:"collapse",fontSize:8.5}}>
        <tbody>
          <tr style={{height:28}}>
            <td style={{border:"1px solid #888",padding:"3px 4px",fontWeight:700,textAlign:"center",fontSize:9,background:"#fafafa",width:"5%"}}>Sat</td>
            {TIMES.map(t=>t.startsWith("BREAK")?<td key={t} style={{border:"1px solid #888",background:"#e8e8e8",width:"2%"}}/>:<td key={t} style={{border:"1px solid #888"}}/>)}
          </tr>
        </tbody>
      </table>

      {/* Workload table */}
      <div style={{marginTop:10}}>
        <div style={{fontSize:9,fontWeight:700,color:"#111",marginBottom:4}}>Workload (all sessions = 1 unit · cumulative across all semesters):</div>
        <table style={{borderCollapse:"collapse",fontSize:9}}>
          <thead>
            <tr style={{background:"#f0f0f0"}}>
              <th style={{border:"1px solid #888",padding:"3px 14px",fontWeight:700}}>Theory</th>
              <th style={{border:"1px solid #888",padding:"3px 14px",fontWeight:700}}>Lab</th>
              <th style={{border:"1px solid #888",padding:"3px 14px",fontWeight:700}}>Tutorial</th>
              {FIXED_ACT_COLS.map(col=><th key={col} style={{border:"1px solid #888",padding:"3px 14px",fontWeight:700}}>{col}</th>)}
              {extraCols.map(([name])=><th key={name} style={{border:"1px solid #888",padding:"3px 14px",fontWeight:700}}>{name}</th>)}
              <th style={{border:"1px solid #888",padding:"3px 14px",fontWeight:700,background:"#e8e8e8"}}>Total</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td style={{border:"1px solid #888",padding:"3px 14px",textAlign:"center"}}>{theoryCount||"—"}</td>
              <td style={{border:"1px solid #888",padding:"3px 14px",textAlign:"center"}}>{labCount||"—"}</td>
              <td style={{border:"1px solid #888",padding:"3px 14px",textAlign:"center"}}>{tutorialCount||"—"}</td>
              {fixedVals.map((v,i)=><td key={i} style={{border:"1px solid #888",padding:"3px 14px",textAlign:"center"}}>{v||"—"}</td>)}
              {extraCols.map(([name,v])=><td key={name} style={{border:"1px solid #888",padding:"3px 14px",textAlign:"center"}}>{v||"—"}</td>)}
              <td style={{border:"1px solid #888",padding:"3px 14px",textAlign:"center",fontWeight:700,background:"#e8e8e8"}}>{totalLoad||"—"}</td>
            </tr>
            <tr>
              <td colSpan={totalCols} style={{border:"1px solid #888",padding:"3px 10px",fontSize:8,color:"#333",fontStyle:"italic"}}>
                ({peBreakdown} + Activities)
              </td>
              <td style={{border:"1px solid #888",padding:"3px 10px",textAlign:"center",fontSize:8,color:"#333",fontStyle:"italic"}}>
                {[theoryCount>0?String(theoryCount):null,labCount>0?String(labCount):null,tutorialCount>0?String(tutorialCount):null,...fixedVals.map(v=>v>0?String(v):null),...extraCols.map(([,v])=>v>0?String(v):null)].filter(Boolean).join("+")||"—"}
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      {/* Signatures */}
      <div style={{display:"flex",justifyContent:"space-between",marginTop:18,fontSize:9}}>
        <div style={{textAlign:"center"}}><div style={{borderTop:"1px solid #111",paddingTop:3,marginTop:18,minWidth:130}}><div style={{fontWeight:700}}>Head of the Department</div><div>Dept. of {meta.branch||"Computer Science & Engineering"}</div><div>{meta.collegeName||"The National Institute of Engineering"}</div><div>{meta.city||"Mysuru"}</div></div></div>
        <div style={{textAlign:"center"}}><div style={{borderTop:"1px solid #111",paddingTop:3,marginTop:18,minWidth:130}}><div style={{fontWeight:700}}>Time Table Committee</div><div style={{fontStyle:"italic"}}>{meta.collegeName||"NIE"}</div></div></div>
      </div>
    </div>
  );
}

/* ─── WORD EXPORT HELPERS ── */
async function generateTimetableDocx(meta, section, timetableData, lecturers, subjectColors, sectionRooms, times, displayTimes) {
  const { Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell,
          AlignmentType, WidthType, BorderStyle, ShadingType, VerticalAlign,
          PageOrientation } = await import("https://esm.sh/docx@8.5.0");

  const sectionLecturers = getLecturersForSection(section, timetableData, lecturers);
  const data = timetableData[section] || {};
  const room = sectionRooms[section] || meta.room || "101";

  const border = { style: BorderStyle.SINGLE, size: 4, color: "888888" };
  const borders = { top: border, bottom: border, left: border, right: border };
  const hdBorder = { style: BorderStyle.SINGLE, size: 6, color: "111111" };
  const hdBorders = { top: hdBorder, bottom: hdBorder, left: hdBorder, right: hdBorder };

  const cell = (text, opts={}) => new TableCell({
    borders: opts.header ? hdBorders : borders,
    shading: opts.shade ? { fill: opts.shade, type: ShadingType.CLEAR } : undefined,
    verticalAlign: VerticalAlign.CENTER,
    columnSpan: opts.colSpan || 1,
    width: opts.width ? { size: opts.width, type: WidthType.DXA } : undefined,
    margins: { top: 60, bottom: 60, left: 100, right: 100 },
    children: [new Paragraph({
      alignment: opts.center ? AlignmentType.CENTER : AlignmentType.LEFT,
      children: [new TextRun({ text: String(text||""), size: opts.size||16, bold: !!opts.bold, font: "Times New Roman" })]
    })]
  });

  const infoRow = new Table({
    width: { size: 13680, type: WidthType.DXA },
    columnWidths: [2280, 2280, 2280, 2280, 2280, 2280],
    rows: [new TableRow({ children: [
      cell(`Sem: ${meta.semNum||"II"}`, { bold:true, center:true }),
      cell(`Branch: ${meta.branch||"CSE"}`, { bold:true, center:true }),
      cell(`Section: ${section}`, { bold:true, center:true }),
      cell(`Room: ${room}`, { bold:true, center:true }),
      cell(`Year: ${meta.year||"2025-26"}`, { bold:true, center:true }),
      cell(meta.semester||"Even Semester", { bold:true, center:true }),
    ]})],
  });

  const nonBreakTimes = times.filter(t => !t.startsWith("BREAK"));
  const colWidths = [600, ...nonBreakTimes.map(() => 1260)];
  const totalWidth = colWidths.reduce((a,b)=>a+b,0);

  const headerCells = [cell("Day", { bold:true, center:true, shade:"F0F0F0", width:600 })];
  nonBreakTimes.forEach((t,i) => {
    headerCells.push(cell(displayTimes[times.indexOf(t)], { bold:true, center:true, shade:"F0F0F0", size:14, width:1260 }));
  });

  const gridRows = [new TableRow({ children: headerCells, tableHeader: true })];

  DAYS.forEach(day => {
    const rowCells = [cell(day, { bold:true, center:true, shade:"FAFAFA", width:600 })];
    nonBreakTimes.forEach(time => {
      const key = `${day}-${time}`;
      const c = data[key];
      let txt = "";
      if (c) {
        if (c.batches && c.batches.length > 0) {
          txt = c.batches.map(b => `${b.subject||"—"} [${b.batchLabel}] ${(b.lecturers||[]).join("+")} Rm:${b.room||"—"}`).join(" | ");
        } else {
          txt = `${c.subject||""}\n${(c.lecturers||[]).join("+")}\nRm:${c.room||"—"}`;
        }
      }
      rowCells.push(new TableCell({
        borders,
        width: { size: 1260, type: WidthType.DXA },
        margins: { top: 60, bottom: 60, left: 80, right: 80 },
        children: txt.split("\n").map(line => new Paragraph({
          alignment: AlignmentType.CENTER,
          children: [new TextRun({ text: line, size: 14, font: "Times New Roman" })]
        }))
      }));
    });
    gridRows.push(new TableRow({ children: rowCells }));
  });

  const gridTable = new Table({
    width: { size: totalWidth, type: WidthType.DXA },
    columnWidths: colWidths,
    rows: gridRows,
  });

  const subjRows = [new TableRow({ children: [
    cell("Sl.", { bold:true, shade:"F0F0F0", width:400 }),
    cell("Sub Code", { bold:true, shade:"F0F0F0", width:1400 }),
    cell("Subject Title", { bold:true, shade:"F0F0F0", width:3200 }),
    cell("Credits", { bold:true, shade:"F0F0F0", width:1200 }),
    cell("Course Instructor", { bold:true, shade:"F0F0F0", width:2800 }),
    cell("Initials", { bold:true, shade:"F0F0F0", width:800 }),
  ], tableHeader: true })];

  sectionLecturers.forEach((l, i) => {
    subjRows.push(new TableRow({ children: [
      cell(String(i+1), { center:true, width:400 }),
      cell((l.subjects&&l.subjects[0]?.subCode)||l.subCode||"—", { width:1400 }),
      cell((l.subjects&&l.subjects[0]?.subjectTitle)||l.subjectTitle||l.name, { width:3200 }),
      cell((l.subjects&&l.subjects[0]?.credits)||l.credits||"—", { center:true, width:1200 }),
      cell(l.name, { width:2800 }),
      cell(l.id, { center:true, width:800 }),
    ]}));
  });

  const subjTable = new Table({
    width: { size: 9800, type: WidthType.DXA },
    columnWidths: [400,1400,3200,1200,2800,800],
    rows: subjRows,
  });

  const doc = new Document({
    sections: [{
      properties: {
        page: {
          size: { width: 15840, height: 12240, orientation: PageOrientation.LANDSCAPE },
          margin: { top: 720, right: 720, bottom: 720, left: 720 }
        }
      },
      children: [
        new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: meta.collegeName||"THE NATIONAL INSTITUTE OF ENGINEERING", bold:true, size:24, font:"Times New Roman" })] }),
        new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: `TIME TABLE: ${meta.year||"2025-2026"} (${meta.semester||"Even Semester"})`, size:18, font:"Times New Roman" })] }),
        new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: `${meta.dateRange||""} (${meta.campus||"North Campus"})`, size:16, font:"Times New Roman" })] }),
        new Paragraph({ children: [] }),
        infoRow,
        new Paragraph({ children: [] }),
        gridTable,
        new Paragraph({ children: [] }),
        new Paragraph({ children: [new TextRun({ text: "Course Instructors:", bold:true, size:18, font:"Times New Roman" })] }),
        new Paragraph({ children: [] }),
        subjTable,
        new Paragraph({ children: [] }),
        new Paragraph({ children: [
          new TextRun({ text: "Chairman, Timetable Committee", size:16, font:"Times New Roman" }),
          new TextRun({ text: "                                                                                                    ", size:16 }),
          new TextRun({ text: "Principal", size:16, font:"Times New Roman" }),
        ]}),
      ]
    }]
  });

  const buf = await Packer.toBlob(doc);
  const url = URL.createObjectURL(buf);
  const a = document.createElement("a");
  a.href = url; a.download = `Timetable_Section_${section}.docx`; a.click();
  URL.revokeObjectURL(url);
}

async function generateIndividualDocx(lec, allSemData, meta) {
  const { Document, Packer, Paragraph, TextRun, Table, TableRow, TableCell,
          AlignmentType, WidthType, BorderStyle, ShadingType, VerticalAlign,
          PageOrientation } = await import("https://esm.sh/docx@8.5.0");

  const border = { style: BorderStyle.SINGLE, size: 4, color: "888888" };
  const borders = { top: border, bottom: border, left: border, right: border };

  const cell = (text, opts={}) => new TableCell({
    borders,
    shading: opts.shade ? { fill: opts.shade, type: ShadingType.CLEAR } : undefined,
    verticalAlign: VerticalAlign.CENTER,
    columnSpan: opts.colSpan || 1,
    width: opts.width ? { size: opts.width, type: WidthType.DXA } : undefined,
    margins: { top: 60, bottom: 60, left: 100, right: 100 },
    children: [new Paragraph({
      alignment: opts.center ? AlignmentType.CENTER : AlignmentType.LEFT,
      children: [new TextRun({ text: String(text||""), size: opts.size||16, bold: !!opts.bold, font: "Times New Roman" })]
    })]
  });

  // Build unified schedule map
  const scheduleMap = {};
  const activeSems = SEMESTERS.filter(s => allSemData[s]);
  const hasExtra = activeSems.some(s => allSemData[s]?.showExtraPeriod);
  const TIMES = hasExtra ? [...BASE_TIMES, EXTRA_TIME] : BASE_TIMES;
  const DISPLAY = hasExtra ? [...BASE_DISPLAY, EXTRA_DISPLAY] : BASE_DISPLAY;

  activeSems.forEach(semNum => {
    const d = allSemData[semNum];
    const timetable = d.timetable || {};
    const sectionRooms = d.sectionRooms || {};
    const sectionCount = d.sectionCount || 3;
    const sections = Array.from({ length: Math.min(sectionCount, MAX_SECTIONS) }, (_, i) => String.fromCharCode(65 + i));
    sections.forEach(sec => {
      const secData = timetable[sec] || {};
      const room = sectionRooms[sec] || "—";
      Object.entries(secData).forEach(([cellKey, c]) => {
        if (!c) return;
        if (c.batches && c.batches.length > 0) {
          c.batches.forEach(b => {
            if (b.lecturers?.includes(lec.id)) {
              if (!scheduleMap[cellKey]) scheduleMap[cellKey] = [];
              scheduleMap[cellKey].push(`${b.subject||"—"} [${b.batchLabel}] Sem:${semNum} Sec:${sec} Rm:${b.room||room}`);
            }
          });
        } else if (c.lecturers?.includes(lec.id)) {
          if (!scheduleMap[cellKey]) scheduleMap[cellKey] = [];
          scheduleMap[cellKey].push(`${c.subject||"—"} Sem:${semNum} Sec:${sec} Rm:${c.room||room}`);
        }
      });
    });
  });

  const nonBreakTimes = TIMES.filter(t => !t.startsWith("BREAK"));
  const colWidths = [600, ...nonBreakTimes.map(() => 1260)];

  const headerCells = [cell("Day", { bold:true, center:true, shade:"F0F0F0", width:600 })];
  nonBreakTimes.forEach((t,i) => headerCells.push(cell(DISPLAY[TIMES.indexOf(t)], { bold:true, center:true, shade:"F0F0F0", size:14, width:1260 })));

  const gridRows = [new TableRow({ children: headerCells, tableHeader: true })];
  DAYS.forEach(day => {
    const rowCells = [cell(day, { bold:true, center:true, shade:"FAFAFA", width:600 })];
    nonBreakTimes.forEach(time => {
      const key = `${day}-${time}`;
      const entries = scheduleMap[key] || [];
      const txt = entries.join("\n");
      rowCells.push(new TableCell({
        borders,
        width: { size: 1260, type: WidthType.DXA },
        margins: { top: 60, bottom: 60, left: 80, right: 80 },
        children: (txt ? txt.split("\n") : [""]).map(line => new Paragraph({
          alignment: AlignmentType.CENTER,
          children: [new TextRun({ text: line, size: 13, font: "Times New Roman" })]
        }))
      }));
    });
    gridRows.push(new TableRow({ children: rowCells }));
  });

  const gridTable = new Table({
    width: { size: colWidths.reduce((a,b)=>a+b,0), type: WidthType.DXA },
    columnWidths: colWidths,
    rows: gridRows,
  });

  const subjectLabel = lec.subjects?.map(s=>s.subjectTitle||s.subCode).filter(Boolean).join(", ")||"—";

  const doc = new Document({
    sections: [{
      properties: {
        page: {
          size: { width: 15840, height: 12240, orientation: PageOrientation.LANDSCAPE },
          margin: { top: 720, right: 720, bottom: 720, left: 720 }
        }
      },
      children: [
        new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: meta.collegeName||"THE NATIONAL INSTITUTE OF ENGINEERING", bold:true, size:24, font:"Times New Roman" })] }),
        new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: `INDIVIDUAL TIME TABLE: ${meta.year||"2025-2026"} (${meta.semester||"Even Semester"}) — ALL SEMESTERS`, size:18, font:"Times New Roman" })] }),
        new Paragraph({ children: [] }),
        new Table({
          width: { size: 13680, type: WidthType.DXA },
          columnWidths: [1600, 3000, 1400, 3000, 1000, 1200, 1600, 1880],
          rows: [
            new TableRow({ children: [
              cell("Faculty Name", { bold:true, shade:"F8F8F8" }), cell(lec.name),
              cell("Subject", { bold:true, shade:"F8F8F8" }), cell(subjectLabel),
              cell("Initials", { bold:true, shade:"F8F8F8" }), cell(lec.id, { center:true }),
              cell("Branch", { bold:true, shade:"F8F8F8" }), cell(meta.branch||"CSE"),
            ]}),
          ],
        }),
        new Paragraph({ children: [] }),
        gridTable,
        new Paragraph({ children: [] }),
        new Paragraph({ children: [new TextRun({ text: `Head of Department, Dept. of ${meta.branch||"CSE"} · Time Table Committee`, size:16, font:"Times New Roman" })] }),
      ]
    }]
  });

  const buf = await Packer.toBlob(doc);
  const url = URL.createObjectURL(buf);
  const a = document.createElement("a");
  a.href = url; a.download = `Individual_${lec.id}_${lec.name}_AllSems.docx`; a.click();
  URL.revokeObjectURL(url);
}

/* ─── LAB BATCH MODAL ── */
function LabBatchModal({ onClose, onConfirm, defaultSubject, lecturers, defaultRoom }) {
  const [batchCount, setBatchCount] = useState(2);
  const [batches, setBatches] = useState([
    { batchLabel:"Batch 1", subject: defaultSubject||"", lecturers:[], room: defaultRoom||"" },
    { batchLabel:"Batch 2", subject: defaultSubject||"", lecturers:[], room: defaultRoom||"" },
    { batchLabel:"Batch 3", subject: defaultSubject||"", lecturers:[], room: defaultRoom||"" },
  ]);
  const [dropdownOpen, setDropdownOpen] = useState([false, false, false]);

  const updateBatch = (i, field, val) => setBatches(prev => prev.map((b,idx) => idx===i ? {...b,[field]:val} : b));

  const toggleLec = (batchIdx, lecId) => {
    setBatches(prev => prev.map((b,idx) => {
      if (idx !== batchIdx) return b;
      const has = b.lecturers.includes(lecId);
      if (!has && b.lecturers.length >= 3) return b;
      return {...b, lecturers: has ? b.lecturers.filter(id=>id!==lecId) : [...b.lecturers, lecId]};
    }));
  };

  const toggleDropdown = (i) => setDropdownOpen(prev => prev.map((v,idx) => idx===i ? !v : false));
  const activeBatches = batches.slice(0, batchCount);
  const valid = activeBatches.every(b => b.lecturers.length > 0 && b.subject.trim());

  return (
    <Modal title="Configure Lab Batches" onClose={onClose} wide>
      <div style={{marginBottom:16,display:"flex",alignItems:"center",gap:10}}>
        <span style={{fontSize:12,fontWeight:700,color:"#1e293b"}}>Number of Batches:</span>
        {[1,2,3].map(n=>(
          <button key={n} onClick={()=>setBatchCount(n)}
            style={{padding:"6px 20px",borderRadius:7,border:`2px solid ${batchCount===n?"#6366f1":"#e2e8f0"}`,background:batchCount===n?"#eff6ff":"white",color:batchCount===n?"#4f46e5":"#374151",fontWeight:700,fontSize:13,cursor:"pointer"}}>
            {n} {n===1?"Batch":"Batches"}
          </button>
        ))}
      </div>
      <div style={{display:"flex",flexDirection:"column",gap:14}}>
        {activeBatches.map((b, i) => {
          const bColor = COLORS[i % COLORS.length];
          const isOpen = dropdownOpen[i];
          return (
            <div key={i} style={{border:`1.5px solid ${bColor}44`,borderLeft:`4px solid ${bColor}`,borderRadius:10,padding:14,background:"#f8fafc"}}>
              <div style={{display:"flex",alignItems:"center",gap:8,marginBottom:10}}>
                <div style={{width:26,height:26,borderRadius:"50%",background:bColor,display:"flex",alignItems:"center",justifyContent:"center",color:"white",fontSize:12,fontWeight:800,flexShrink:0}}>{i+1}</div>
                <input value={b.batchLabel} onChange={e=>updateBatch(i,"batchLabel",e.target.value)}
                  style={{flex:1,background:"white",border:"1.5px solid #e2e8f0",borderRadius:7,padding:"6px 10px",fontSize:12,fontWeight:700,color:"#1e293b",outline:"none"}}
                  placeholder={`Batch ${i+1} Label`}/>
                <input value={b.room} onChange={e=>updateBatch(i,"room",e.target.value)}
                  style={{width:110,background:"white",border:"1.5px solid #e2e8f0",borderRadius:7,padding:"6px 10px",fontSize:12,color:"#1e293b",outline:"none"}}
                  placeholder="Lab Room No."/>
              </div>
              <div style={{marginBottom:10}}>
                <div style={{fontSize:10,color:"#64748b",fontWeight:700,marginBottom:5,textTransform:"uppercase",letterSpacing:0.4}}>Lab Subject <span style={{color:"#dc2626"}}>*</span></div>
                <input value={b.subject} onChange={e=>updateBatch(i,"subject",e.target.value)}
                  style={{width:"100%",boxSizing:"border-box",background:"white",border:`1.5px solid ${b.subject.trim()?bColor:"#e2e8f0"}`,borderRadius:7,padding:"7px 10px",fontSize:12,color:"#1e293b",outline:"none"}}
                  placeholder="e.g. Data Structures Lab"/>
                {!b.subject.trim() && <div style={{fontSize:10,color:"#dc2626",marginTop:3}}>⚠ Subject is required</div>}
              </div>
              <div style={{position:"relative"}}>
                <div style={{fontSize:10,color:"#64748b",fontWeight:700,marginBottom:5,textTransform:"uppercase",letterSpacing:0.4}}>
                  Select Lecturers (max 3) <span style={{color:"#dc2626"}}>*</span>
                </div>
                <div onClick={()=>toggleDropdown(i)}
                  style={{minHeight:38,background:"white",border:`1.5px solid ${b.lecturers.length>0?bColor:"#e2e8f0"}`,borderRadius:8,padding:"5px 10px",cursor:"pointer",display:"flex",flexWrap:"wrap",gap:5,alignItems:"center",userSelect:"none"}}>
                  {b.lecturers.length === 0
                    ? <span style={{fontSize:12,color:"#94a3b8"}}>Click to select lecturers…</span>
                    : b.lecturers.map(id => {
                        const l = lecturers.find(x=>x.id===id);
                        return (
                          <span key={id} style={{display:"inline-flex",alignItems:"center",gap:4,padding:"2px 8px",background:`${bColor}18`,border:`1px solid ${bColor}55`,borderRadius:20,fontSize:11,fontWeight:700,color:bColor}}>
                            {l?.id} — {l?.name}
                            <span onClick={e=>{e.stopPropagation();toggleLec(i,id);}} style={{cursor:"pointer",fontSize:12,color:bColor,lineHeight:1}}>✕</span>
                          </span>
                        );
                      })
                  }
                  <span style={{marginLeft:"auto",fontSize:14,color:"#94a3b8"}}>{isOpen?"▲":"▼"}</span>
                </div>
                {isOpen && (
                  <div style={{position:"absolute",top:"100%",left:0,right:0,background:"white",border:"1.5px solid #e2e8f0",borderRadius:8,boxShadow:"0 8px 24px rgba(0,0,0,0.12)",zIndex:200,maxHeight:200,overflowY:"auto",marginTop:3}}>
                    {lecturers.map(l => {
                      const sel = b.lecturers.includes(l.id);
                      const disabled = !sel && b.lecturers.length >= 3;
                      return (
                        <div key={l.id} onClick={()=>{if(!disabled){toggleLec(i,l.id);}}}
                          style={{display:"flex",alignItems:"center",gap:10,padding:"9px 14px",cursor:disabled?"not-allowed":"pointer",background:sel?`${l.color}10`:"white",borderBottom:"1px solid #f1f5f9",opacity:disabled?0.4:1}}>
                          <div style={{width:20,height:20,borderRadius:5,border:`2px solid ${sel?l.color:"#e2e8f0"}`,background:sel?l.color:"white",display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0}}>
                            {sel && <span style={{color:"white",fontSize:11,fontWeight:800}}>✓</span>}
                          </div>
                          <span style={{fontWeight:700,fontSize:12,color:l.color}}>{l.id}</span>
                          <span style={{fontSize:12,color:"#374151"}}>{l.name}</span>
                          {disabled && <span style={{marginLeft:"auto",fontSize:10,color:"#f59e0b"}}>max 3</span>}
                        </div>
                      );
                    })}
                  </div>
                )}
                {b.lecturers.length===0 && <div style={{fontSize:10,color:"#dc2626",marginTop:4}}>⚠ Select at least one lecturer</div>}
              </div>
            </div>
          );
        })}
      </div>
      {valid && (
        <div style={{marginTop:12,padding:"8px 12px",background:"#f0fdf4",borderRadius:8,border:"1px solid #bbf7d0",fontSize:11,color:"#166534"}}>
          ✅ Ready: {activeBatches.map((b,i)=>`${b.batchLabel} → ${b.subject} (${b.lecturers.join("+")}, Rm:${b.room||"—"})`).join(" | ")}
        </div>
      )}
      <div style={{display:"flex",gap:8,marginTop:14}}>
        <button onClick={onClose} style={{flex:1,padding:9,borderRadius:8,border:"1.5px solid #e2e8f0",background:"transparent",color:"#64748b",cursor:"pointer",fontWeight:600}}>Cancel</button>
        <button onClick={()=>valid&&onConfirm(activeBatches)} disabled={!valid}
          style={{flex:1,padding:9,borderRadius:8,border:"none",background:valid?"#059669":"#cbd5e1",color:"white",fontWeight:700,cursor:valid?"pointer":"default",fontSize:13}}>
          Confirm {batchCount} Lab Batches 🔬
        </button>
      </div>
    </Modal>
  );
}

/* ─── EDIT LECTURER MODAL ── */
function EditLecturerModal({ lec, onClose, onSave }) {
  const [form, setForm] = useState({
    id: lec.id, name: lec.name, load: lec.load || 0,
    subjects: lec.subjects?.length ? lec.subjects.map(s=>({...s})) : [{subCode:"",subjectTitle:"",credits:""}],
    color: lec.color,
  });

  const updateSubject = (idx, f, val) => setForm(p=>({...p, subjects: p.subjects.map((s,i)=>i===idx?{...s,[f]:val}:s)}));
  const addSubjectRow = () => setForm(p=>({...p, subjects:[...p.subjects,{subCode:"",subjectTitle:"",credits:""}]}));
  const removeSubjectRow = (idx) => setForm(p=>({...p, subjects: p.subjects.filter((_,i)=>i!==idx)}));

  return (
    <Modal title={`Edit Lecturer — ${lec.id}`} onClose={onClose} wide>
      <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:12}}>
        <Field label="Initials / ID *" value={form.id} onChange={v=>setForm(p=>({...p,id:v.toUpperCase()}))} placeholder="e.g. SN" small/>
        <Field label="Full Name *" value={form.name} onChange={v=>setForm(p=>({...p,name:v}))} placeholder="Dr. Shubha Nagaraj" small/>
        <Field label="Weekly Load (hrs)" value={form.load} onChange={v=>setForm(p=>({...p,load:v}))} type="number" small/>
        <div style={{marginBottom:10}}>
          <label style={{display:"block",fontSize:11,color:"#64748b",marginBottom:4,fontWeight:700,textTransform:"uppercase",letterSpacing:0.5}}>Colour</label>
          <div style={{display:"flex",flexWrap:"wrap",gap:6}}>
            {COLORS.map(c=>(
              <div key={c} onClick={()=>setForm(p=>({...p,color:c}))}
                style={{width:22,height:22,borderRadius:"50%",background:c,cursor:"pointer",border:form.color===c?"3px solid #1e293b":"2px solid transparent",boxSizing:"border-box"}}/>
            ))}
          </div>
        </div>
      </div>
      <div style={{marginTop:4,marginBottom:8}}>
        <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:8}}>
          <label style={{fontSize:11,color:"#64748b",fontWeight:700,textTransform:"uppercase",letterSpacing:0.5}}>Subjects</label>
          <button onClick={addSubjectRow} style={{background:"#eff6ff",border:"1px solid #bfdbfe",borderRadius:6,padding:"4px 10px",color:"#1d4ed8",fontSize:11,fontWeight:700,cursor:"pointer"}}>+ Add Subject</button>
        </div>
        {form.subjects.map((s,idx)=>(
          <div key={idx} style={{display:"grid",gridTemplateColumns:"1fr 2fr 1fr auto",gap:8,marginBottom:8,alignItems:"end"}}>
            <div><label style={{fontSize:9,color:"#64748b",fontWeight:700,display:"block",marginBottom:3}}>SUB CODE</label><input value={s.subCode} onChange={e=>updateSubject(idx,"subCode",e.target.value)} placeholder="1BMACS201" style={{width:"100%",boxSizing:"border-box",background:"#f8fafc",border:"1.5px solid #e2e8f0",borderRadius:7,padding:"7px 9px",fontSize:12,outline:"none"}}/></div>
            <div><label style={{fontSize:9,color:"#64748b",fontWeight:700,display:"block",marginBottom:3}}>SUBJECT TITLE</label><input value={s.subjectTitle} onChange={e=>updateSubject(idx,"subjectTitle",e.target.value)} placeholder="Applied Mathematics II" style={{width:"100%",boxSizing:"border-box",background:"#f8fafc",border:"1.5px solid #e2e8f0",borderRadius:7,padding:"7px 9px",fontSize:12,outline:"none"}}/></div>
            <div><label style={{fontSize:9,color:"#64748b",fontWeight:700,display:"block",marginBottom:3}}>CREDITS</label><input value={s.credits} onChange={e=>updateSubject(idx,"credits",e.target.value)} placeholder="3:2:0:0" style={{width:"100%",boxSizing:"border-box",background:"#f8fafc",border:"1.5px solid #e2e8f0",borderRadius:7,padding:"7px 9px",fontSize:12,outline:"none"}}/></div>
            <button onClick={()=>removeSubjectRow(idx)} disabled={form.subjects.length===1} style={{width:28,height:28,borderRadius:"50%",background:form.subjects.length===1?"#f1f5f9":"#fef2f2",border:"none",cursor:form.subjects.length===1?"default":"pointer",color:form.subjects.length===1?"#cbd5e1":"#dc2626",fontSize:14,display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0}}>✕</button>
          </div>
        ))}
      </div>
      <div style={{display:"flex",gap:8,marginTop:4}}>
        <button onClick={onClose} style={{flex:1,padding:10,borderRadius:8,border:"1.5px solid #e2e8f0",background:"transparent",color:"#64748b",cursor:"pointer",fontWeight:600}}>Cancel</button>
        <button onClick={()=>onSave({...lec,...form,load:parseInt(form.load)||0,subjects:form.subjects.filter(s=>s.subCode.trim()||s.subjectTitle.trim())})}
          style={{flex:1,padding:10,borderRadius:8,border:"none",background:"#6366f1",color:"white",fontWeight:700,cursor:"pointer",fontSize:13}}>
          Save Changes
        </button>
      </div>
    </Modal>
  );
}

/* ─── CONFLICT WARNING BANNER ── */
function ConflictBanner({ conflicts, onDismiss }) {
  if (!conflicts || conflicts.length === 0) return null;
  return (
    <div style={{position:"fixed",top:16,left:"50%",transform:"translateX(-50%)",zIndex:9999,background:"#fff",border:"2px solid #ef4444",borderRadius:14,boxShadow:"0 8px 40px rgba(239,68,68,0.3)",padding:"16px 22px",maxWidth:560,width:"calc(100% - 32px)",display:"flex",gap:14,alignItems:"flex-start"}}>
      <div style={{fontSize:26,flexShrink:0}}>⛔</div>
      <div style={{flex:1}}>
        <div style={{fontWeight:800,fontSize:14,color:"#dc2626",marginBottom:6}}>Lecturer Already Busy — Cannot Assign!</div>
        {conflicts.map((c,i)=>{
          const nxt = nextSlotKey(c.slotKey);
          const spanLabel = c.isSpanning && nxt ? `${c.slotKey} + ${nxt}` : c.slotKey;
          return (
            <div key={i} style={{fontSize:12,color:"#374151",marginBottom:6,paddingBottom:6,borderBottom:i<conflicts.length-1?"1px solid #fee2e2":"none"}}>
              <div><span style={{fontWeight:700,color:"#1e293b"}}>{c.lecName}</span> is already assigned at</div>
              <div style={{marginTop:2}}>
                <span style={{fontWeight:700,color:"#dc2626",background:"#fef2f2",padding:"1px 6px",borderRadius:4}}>{spanLabel}</span>
                {c.isSpanning && <span style={{fontSize:10,color:"#f97316",marginLeft:6,fontWeight:600}}>⟵ this Lab/Tutorial occupies 2 slots</span>}
              </div>
              <div style={{marginTop:2}}>in <span style={{fontWeight:700,color:"#7c3aed"}}>{c.details}</span></div>
              <div style={{fontSize:11,color:"#64748b",marginTop:4,background:"#fafafa",borderRadius:5,padding:"4px 8px"}}>
                👉 Please choose a <b>different time period</b> for this lecturer.
              </div>
            </div>
          );
        })}
      </div>
      <button onClick={onDismiss} style={{background:"#fef2f2",border:"1px solid #fecaca",borderRadius:7,padding:"5px 12px",color:"#dc2626",fontWeight:700,fontSize:12,cursor:"pointer",flexShrink:0,whiteSpace:"nowrap"}}>✕ Dismiss</button>
    </div>
  );
}


/* ─── MAIN APP ── */
export default function CreateTimetable() {
  const navigate = useNavigate();

  const [tab,            setTab]           = useState("editor");
  const [meta,           setMeta]          = useState({ collegeName:"THE NATIONAL INSTITUTE OF ENGINEERING", year:"2025–2026", semester:"Even Semester", dateRange:"16th February 2026 to 5th June 2026", campus:"North Campus", semNum:"II", branch:"CSE", room:"101", city:"MYSURU-570008", collegeLogo:null, branchLogo:null });
  const [sectionCount,   setSectionCount]  = useState(3);
  const [currentSection, setCurrentSection]= useState("A");
  const [sectionRooms,   setSectionRooms]  = useState({});
  const [showExtraPeriod,setShowExtraPeriod]=useState(false);
  const [lecturers,      setLecturers]     = useState([]);
  const [timetable,      setTimetable]     = useState({});
  const [subjectColors,  setSubjectColors] = useState({});
  const [lecSearch,      setLecSearch]     = useState("");

  // conflict banners
  const [conflictBanners, setConflictBanners] = useState([]);

  const [showMetaModal,         setShowMetaModal]         = useState(false);
  const [showAddLec,            setShowAddLec]            = useState(false);
  const [showEditLec,           setShowEditLec]           = useState(null);
  const [showDropModal,         setShowDropModal]         = useState(null);
  const [showLabBatchModal,     setShowLabBatchModal]     = useState(null);
  const [showConfirmClear,      setShowConfirmClear]      = useState(false);
  const [showActivityModal,     setShowActivityModal]     = useState(null);
  const [showIndividualPreview, setShowIndividualPreview] = useState(null);

  const [newLec,       setNewLec]       = useState({ id:"", name:"", load:0, subjects:[{subCode:"",subjectTitle:"",credits:""}] });
  const [dropForm,     setDropForm]     = useState({ subject:"", room:"", sessionType:"theory" });
  const [activityForm, setActivityForm] = useState({ name:"", hours:"" });
  const [draggingLec,  setDraggingLec]  = useState(null);
  const [dragOver,     setDragOver]     = useState(null);
  const [pdfLoading,   setPdfLoading]   = useState(false);
  const [docxLoading,  setDocxLoading]  = useState(false);

  const activeSemRef  = useRef(null);
  const isInitialized = useRef(false);

  const sections     = Array.from({length:Math.min(sectionCount,MAX_SECTIONS)},(_,i)=>String.fromCharCode(65+i));
  const TIMES        = showExtraPeriod ? [...BASE_TIMES,EXTRA_TIME]      : BASE_TIMES;
  const DISPLAY_TIMES= showExtraPeriod ? [...BASE_DISPLAY,EXTRA_DISPLAY] : BASE_DISPLAY;

  /* Build allSemData snapshot for IndividualTimetableView */
  const buildAllSemData = () => {
    const result = {};
    for (const semNum of SEMESTERS) {
      const d = loadSemRaw(semNum);
      if (d && d.timetable && Object.keys(d.timetable).length > 0) {
        result[semNum] = d;
      }
    }
    // Overlay current unsaved state for active sem
    if (activeSemRef.current) {
      result[activeSemRef.current] = { sectionCount, timetable, subjectColors, sectionRooms, showExtraPeriod };
    }
    return result;
  };

  /* ── INITIAL LOAD ── */
  useEffect(() => {
    const savedMeta = loadMeta();
    if (savedMeta.collegeName) setMeta(savedMeta);
    const semNum = savedMeta.semNum||"II";
    const savedLecs = loadLecturers();
    const semData = loadSemRaw(semNum);
    const tt = semData.timetable||{};
    setTimetable(tt);
    setSubjectColors(semData.subjectColors||{});
    setSectionRooms(semData.sectionRooms||{});
    if (semData.sectionCount)                setSectionCount(semData.sectionCount);
    if (semData.showExtraPeriod!==undefined) setShowExtraPeriod(semData.showExtraPeriod);
    activeSemRef.current = semNum;
    isInitialized.current = true;
    setLecturers(recalcUsedAllSems(savedLecs));
  }, []);

  /* ── SEMESTER SWITCH ── */
  const handleSemChange = (newSem) => {
    if (!isInitialized.current) return;
    const curSem = activeSemRef.current;
    if (!curSem || curSem === newSem) return;
    saveSemRaw({ sectionCount, timetable, subjectColors, sectionRooms, showExtraPeriod }, curSem);
    isInitialized.current = false;
    activeSemRef.current = newSem;
    const newMeta = {...meta, semNum: newSem};
    setMeta(newMeta);
    saveMeta(newMeta);
    const semData = loadSemRaw(newSem);
    setTimetable(semData.timetable || {});
    setSubjectColors(semData.subjectColors || {});
    setSectionRooms(semData.sectionRooms || {});
    setSectionCount(semData.sectionCount || 3);
    setShowExtraPeriod(semData.showExtraPeriod || false);
    setTimeout(() => { isInitialized.current = true; }, 50);
    setLecturers(prev => recalcUsedAllSems(prev));
  };

  useEffect(() => { saveMeta(meta); }, [meta]);
  useEffect(() => { if(lecturers.length>0) saveLecturers(lecturers); }, [lecturers]);
  useEffect(() => {
    if (!sections.includes(currentSection)) setCurrentSection(sections[0]||"A");
  }, [sectionCount]);

  const saveCurrent = (overrides = {}) => {
    const sem = activeSemRef.current;
    if (!sem) return;
    saveSemRaw({
      sectionCount:    overrides.sectionCount    ?? sectionCount,
      timetable:       overrides.timetable       ?? timetable,
      subjectColors:   overrides.subjectColors   ?? subjectColors,
      sectionRooms:    overrides.sectionRooms    ?? sectionRooms,
      showExtraPeriod: overrides.showExtraPeriod ?? showExtraPeriod,
    }, sem);
  };

  const recalcAfterChange = () => setLecturers(prev => recalcUsedAllSems(prev));

  /* ADD LECTURER */
  const addLecturer = () => {
    if (!newLec.id.trim()||!newLec.name.trim()) return;
    const color = COLORS[lecturers.length%COLORS.length];
    const validSubjects = newLec.subjects.filter(s=>s.subCode.trim()||s.subjectTitle.trim());
    setLecturers(prev=>[...prev,{...newLec,load:parseInt(newLec.load)||0,used:0,color,subjects:validSubjects.length?validSubjects:[],activities:[]}]);
    setNewLec({id:"",name:"",load:0,subjects:[{subCode:"",subjectTitle:"",credits:""}]});
    setShowAddLec(false);
  };
  const addSubjectRow    = ()          => setNewLec(p=>({...p,subjects:[...p.subjects,{subCode:"",subjectTitle:"",credits:""}]}));
  const removeSubjectRow = (idx)       => setNewLec(p=>({...p,subjects:p.subjects.filter((_,i)=>i!==idx)}));
  const updateSubject    = (idx,f,val) => setNewLec(p=>({...p,subjects:p.subjects.map((s,i)=>i===idx?{...s,[f]:val}:s)}));
  const deleteLecturer   = (id)        => setLecturers(prev=>prev.filter(l=>l.id!==id));

  /* EDIT LECTURER */
  const saveLecturerEdit = (updated) => {
    setLecturers(prev => prev.map(l => l.id === showEditLec.id ? {...l, ...updated} : l));
    setShowEditLec(null);
    setTimeout(() => { if(lecturers.length>0) saveLecturers(lecturers); }, 100);
  };

  /* ACTIVITY */
  const confirmActivity = () => {
    const name=activityForm.name.trim(), hours=parseInt(activityForm.hours);
    if (!name||isNaN(hours)||hours<=0) return;
    setLecturers(prev=>prev.map(l=>{
      if (l.id!==showActivityModal) return l;
      if (l.used+hours>l.load) return l;
      return {...l,used:l.used+hours,activities:[...(l.activities||[]),`${name} (${hours}h)`]};
    }));
    setShowActivityModal(null);
  };

  /* DRAG & DROP */
  const handleDragStart = (e,id) => { setDraggingLec(id); e.dataTransfer.effectAllowed="copy"; e.dataTransfer.setData("text/plain",id); };
  const handleDragOver  = (e,k)  => { e.preventDefault(); setDragOver(k); };
  const handleDragEnd   = ()     => { setDraggingLec(null); setDragOver(null); };
  const handleDrop = (e,key) => {
    e.preventDefault();
    const lecId=e.dataTransfer.getData("text/plain")||draggingLec;
    if (!lecId) return;
    setDragOver(null); setDraggingLec(null);
    const existing=timetable[currentSection]?.[key];
    const lec=lecturers.find(l=>l.id===lecId);

    // ── SAME-SECTION SLOT OCCUPIED CHECK ──
    // Check if this slot (or the slot that spans INTO this key) already has a lecturer
    // assigned in the current section. If so, block immediately — one slot = one lecturer.
    const slotOccupied = (() => {
      const cell = existing;
      if (!cell) {
        // Also check: is this key the 2nd slot of a spanning cell stored at prevKey?
        const prevKey = prevSlotKey(key);
        if (prevKey) {
          const prevCell = timetable[currentSection]?.[prevKey];
          if (cellSpans(prevCell)) return { occupied: true, by: prevCell };
        }
        return { occupied: false };
      }
      return { occupied: true, by: cell };
    })();

    const preSubject=existing?.subject||(lec?.subjects?.[0]?.subjectTitle||lec?.subjects?.[0]?.subCode||"");
    setDropForm({subject:preSubject,room:sectionRooms[currentSection]||meta.room||"101",sessionType:existing?.sessionType||"theory"});
    setShowDropModal({key,lecId,existing,lec,slotOccupied});
  };

  const confirmDrop = () => {
    if (!showDropModal||!dropForm.subject.trim()) return;
    const {key,lecId}=showDropModal;

    const isLab=dropForm.sessionType==="lab";
    const isTutorial=dropForm.sessionType==="tutorial";
    const spans2=isLab||isTutorial;

    // ── SAME-SECTION SLOT GUARD ──
    // One slot = one lecturer (or one lab-batch group). If someone else is already there, block.
    const existingCell = timetable[currentSection]?.[key];
    if (existingCell) {
      const existingLecs = existingCell.batches
        ? existingCell.batches.flatMap(b => b.lecturers || [])
        : (existingCell.lecturers || []);
      if (existingLecs.length > 0 && !existingLecs.includes(lecId)) {
        // Slot taken by a different lecturer — already shown in modal UI, just bail
        setShowDropModal(null);
        return;
      }
    }

    // ── CONFLICT CHECK (span-aware) ──
    // Labs and tutorials occupy 2 consecutive slots — check BOTH slots for conflicts.
    const { conflict, details } = checkLecturerConflict(lecId, key, activeSemRef.current, currentSection, spans2);
    if (conflict) {
      const lec = lecturers.find(l => l.id === lecId);
      setConflictBanners([{ lecName: `${lecId} — ${lec?.name||""}`, slotKey: key, details, isSpanning: spans2 }]);
      setShowDropModal(null);
      return;
    }
    if (isLab) {
      setShowDropModal(null);
      setShowLabBatchModal({ key, subject:dropForm.subject, room:dropForm.room });
      if (!subjectColors[dropForm.subject]) setSubjectColors(prev=>({...prev,[dropForm.subject]:COLORS[Object.keys(prev).length%COLORS.length]}));
      return;
    }
    const exLecs = (timetable[currentSection]?.[key]?.lecturers) || [];
    if (exLecs.includes(lecId)) { setShowDropModal(null); return; }
    const newTimetable = {
      ...timetable,
      [currentSection]: {
        ...(timetable[currentSection] || {}),
        [key]: { subject: dropForm.subject, lecturers: [...exLecs, lecId], section: currentSection, room: dropForm.room, isLab: false, isTutorial, spans2, sessionType: dropForm.sessionType }
      }
    };
    setTimetable(newTimetable);
    const newColors = subjectColors[dropForm.subject] ? subjectColors : {...subjectColors, [dropForm.subject]: COLORS[Object.keys(subjectColors).length % COLORS.length]};
    if (!subjectColors[dropForm.subject]) setSubjectColors(newColors);
    saveCurrent({ timetable: newTimetable, subjectColors: newColors });
    setTimeout(recalcAfterChange, 100);
    setShowDropModal(null);
  };

  const confirmLabBatches = (batches) => {
    const { key } = showLabBatchModal;

    // ── CONFLICT CHECK for each batch lecturer ──
    const conflictsFound = [];
    batches.forEach(b => {
      (b.lecturers || []).forEach(lecId => {
        // Labs always span 2 slots — pass isSpanning=true so both slots are checked
        const { conflict, details } = checkLecturerConflict(lecId, key, activeSemRef.current, currentSection, true);
        if (conflict) {
          const lec = lecturers.find(l => l.id === lecId);
          conflictsFound.push({ lecName: `${lecId} — ${lec?.name||""}`, slotKey: key, details, isSpanning: true });
        }
      });
    });
    if (conflictsFound.length > 0) {
      setConflictBanners(conflictsFound);
      setShowLabBatchModal(null);
      return;
    }

    const newColors = {...subjectColors};
    batches.forEach(b => { if (b.subject && !newColors[b.subject]) newColors[b.subject] = COLORS[Object.keys(newColors).length % COLORS.length]; });
    setSubjectColors(newColors);
    const cellSubject = batches[0]?.subject || "Lab";
    const newTimetable = {
      ...timetable,
      [currentSection]: { ...(timetable[currentSection] || {}), [key]: { subject: cellSubject, batches, section: currentSection, room: showLabBatchModal.room, isLab: true, spans2: true, sessionType: "lab" } }
    };
    setTimetable(newTimetable);
    saveCurrent({ timetable: newTimetable, subjectColors: newColors });
    setTimeout(recalcAfterChange, 100);
    setShowLabBatchModal(null);
  };

  const clearCell = (key) => {
    const newSec = {...(timetable[currentSection] || {})};
    delete newSec[key];
    const newTimetable = {...timetable, [currentSection]: newSec};
    setTimetable(newTimetable);
    saveCurrent({ timetable: newTimetable });
    setTimeout(recalcAfterChange, 100);
  };

  /* PDF */
  const renderPDF = async (elementId,filename) => {
    setPdfLoading(true);
    try {
      const jsPDF=(await import("https://esm.sh/jspdf@2.5.1")).default;
      const html2canvas=(await import("https://esm.sh/html2canvas@1.4.1")).default;
      const el=document.getElementById(elementId); if(!el)return;
      const pdf=new jsPDF({orientation:"portrait",unit:"mm",format:"a4"});
      const pageW=pdf.internal.pageSize.getWidth(),pageH=pdf.internal.pageSize.getHeight();
      const canvas=await html2canvas(el,{scale:3,useCORS:true,backgroundColor:"#ffffff"});
      const img=canvas.toDataURL("image/png");
      const asp=canvas.height/canvas.width,pAsp=pageH/pageW;
      let iW,iH,x,y;
      if(asp>pAsp){iH=pageH;iW=iH/asp;x=(pageW-iW)/2;y=0;}else{iW=pageW;iH=iW*asp;x=0;y=(pageH-iH)/2;}
      pdf.addImage(img,"PNG",x,y,iW,iH); pdf.save(filename);
    } finally { setPdfLoading(false); }
  };

  const downloadAllPDF = async () => {
    setPdfLoading(true);
    try {
      const jsPDF=(await import("https://esm.sh/jspdf@2.5.1")).default;
      const html2canvas=(await import("https://esm.sh/html2canvas@1.4.1")).default;
      const pdf=new jsPDF({orientation:"portrait",unit:"mm",format:"a4"});
      const pageW=pdf.internal.pageSize.getWidth(),pageH=pdf.internal.pageSize.getHeight();
      let first=true;
      for(const sec of sections){
        const el=document.getElementById(`pdf-render-${sec}`); if(!el)continue;
        if(!first)pdf.addPage(); first=false;
        const canvas=await html2canvas(el,{scale:3,useCORS:true,backgroundColor:"#ffffff"});
        const img=canvas.toDataURL("image/png");
        const asp=canvas.height/canvas.width,pAsp=pageH/pageW;
        let iW,iH,x,y;
        if(asp>pAsp){iH=pageH;iW=iH/asp;x=(pageW-iW)/2;y=0;}else{iW=pageW;iH=iW*asp;x=0;y=(pageH-iH)/2;}
        pdf.addImage(img,"PNG",x,y,iW,iH);
      }
      pdf.save("Timetable_All_Sections.pdf");
    } finally { setPdfLoading(false); }
  };

  /* Word export wrappers */
  const downloadSectionDocx = async (sec) => {
    setDocxLoading(true);
    try { await generateTimetableDocx(meta, sec, timetable, lecturers, subjectColors, sectionRooms, TIMES, DISPLAY_TIMES); }
    catch(e){ alert("Word export failed: "+e.message); }
    finally { setDocxLoading(false); }
  };

  const downloadIndividualDocx = async (lec) => {
    setDocxLoading(true);
    try { await generateIndividualDocx(lec, buildAllSemData(), meta); }
    catch(e){ alert("Word export failed: "+e.message); }
    finally { setDocxLoading(false); }
  };

  const handleLogoUpload = (field) => (e) => {
    const file=e.target.files[0];if(!file)return;
    const r=new FileReader();r.onload=ev=>setMeta(m=>({...m,[field]:ev.target.result}));r.readAsDataURL(file);
  };

  const filteredLecturers = lecturers.filter(l=>{
    if (!lecSearch.trim()) return true;
    const q=lecSearch.toLowerCase();
    return l.id.toLowerCase().includes(q)||l.name.toLowerCase().includes(q);
  });

  /* ── RENDER ── */
  return (
    <div style={{display:"flex",height:"100vh",fontFamily:"'Segoe UI',system-ui,sans-serif",background:"#f0f4ff",color:"#1e293b",overflow:"hidden"}}>

      {/* Conflict banner (floating) */}
      <ConflictBanner conflicts={conflictBanners} onDismiss={()=>setConflictBanners([])} />

      {/* ── SIDEBAR ── */}
      <div style={{width:248,background:"#1e293b",display:"flex",flexDirection:"column",overflow:"hidden",flexShrink:0}}>
        <div style={{padding:"14px 16px",borderBottom:"1px solid #334155",display:"flex",alignItems:"center",gap:8}}>
          <div style={{width:28,height:28,background:"linear-gradient(135deg,#6366f1,#8b5cf6)",borderRadius:7,display:"flex",alignItems:"center",justifyContent:"center",fontSize:14,flexShrink:0}}>📅</div>
          <div><div style={{fontWeight:800,fontSize:12,color:"#f8fafc",letterSpacing:0.3}}>Timetable</div><div style={{fontSize:9,color:"#475569"}}>NIE, Mysuru</div></div>
        </div>
        <div style={{padding:"8px 12px",borderBottom:"1px solid #1e293b"}}>
          <button onClick={()=>navigate("/home")} style={{width:"100%",display:"flex",alignItems:"center",gap:6,padding:"7px 10px",background:"transparent",border:"none",borderRadius:6,cursor:"pointer",color:"#64748b",fontSize:12}}>← Back to Home</button>
        </div>
        <div style={{padding:"8px 12px 4px"}}>
          <SBtn icon="⚙" label="College Settings"  onClick={()=>setShowMetaModal(true)} />
          <SBtn icon="+" label="Add Lecturer"        onClick={()=>setShowAddLec(true)} accent="#818cf8" />
          <SBtn icon={pdfLoading?"⏳":"↓"} label="Download All PDF" onClick={downloadAllPDF} accent="#38bdf8" />
          <SBtn icon="🗑" label="Clear All Data"     onClick={()=>setShowConfirmClear(true)} accent="#f87171" />
        </div>
        <div style={{padding:"4px 12px 8px"}}>
          <div style={{position:"relative"}}>
            <span style={{position:"absolute",left:9,top:"50%",transform:"translateY(-50%)",fontSize:12,color:"#475569"}}>🔍</span>
            <input value={lecSearch} onChange={e=>setLecSearch(e.target.value)} placeholder="Search lecturer..."
              style={{width:"100%",boxSizing:"border-box",background:"#0f172a",border:"1px solid #334155",borderRadius:7,padding:"7px 8px 7px 28px",color:"#f1f5f9",fontSize:11,outline:"none"}} />
          </div>
        </div>
        <div style={{flex:1,overflowY:"auto",padding:"0 12px 12px"}}>
          <div style={{fontSize:9,color:"#475569",textTransform:"uppercase",letterSpacing:1,marginBottom:6,paddingTop:4,borderTop:"1px solid #334155"}}>
            {lecturers.length} Lecturer{lecturers.length!==1?"s":""} · Drag → cell
          </div>
          {filteredLecturers.length===0&&<div style={{fontSize:11,color:"#334155",textAlign:"center",padding:"20px 0"}}>{lecturers.length===0?"No lecturers yet.":"No results."}</div>}
          {filteredLecturers.map(l=>{
            const pct=Math.min((l.used/(l.load||1))*100,100);
            const overload = l.used > l.load;
            return (
              <div key={l.id} draggable onDragStart={e=>handleDragStart(e,l.id)} onDragEnd={handleDragEnd}
                style={{background:"#0f172a",border:`1px solid ${overload?"#ef444466":l.color+"33"}`,borderLeft:`3px solid ${overload?"#ef4444":l.color}`,borderRadius:8,padding:"8px 10px",marginBottom:7,cursor:"grab",userSelect:"none",opacity:draggingLec===l.id?0.4:1}}>
                <div style={{display:"flex",justifyContent:"space-between",alignItems:"flex-start"}}>
                  <div style={{flex:1,minWidth:0}}>
                    <span style={{fontWeight:700,color:l.color,fontSize:12}}>{l.id}</span>
                    <span style={{marginLeft:5,fontSize:10,color:"#94a3b8",whiteSpace:"nowrap",overflow:"hidden",textOverflow:"ellipsis",display:"block"}}>{l.name}</span>
                    {l.subjects?.length>0&&<span style={{fontSize:9,color:"#475569"}}>{l.subjects.map(s=>s.subjectTitle||s.subCode).filter(Boolean).join(", ")}</span>}
                  </div>
                  <div style={{display:"flex",gap:3,flexShrink:0,marginLeft:4}}>
                    <button onClick={e=>{e.stopPropagation();setShowEditLec(l);}} title="Edit Lecturer"
                      style={{background:"#1e293b",border:`1px solid ${l.color}44`,borderRadius:4,padding:"2px 5px",color:l.color,cursor:"pointer",fontSize:9,fontWeight:700}}>✏</button>
                    <button onClick={e=>{e.stopPropagation();setShowIndividualPreview(l);}} title="Individual Timetable"
                      style={{background:"#1e293b",border:`1px solid ${l.color}44`,borderRadius:4,padding:"2px 5px",color:l.color,cursor:"pointer",fontSize:9,fontWeight:700}}>📋</button>
                    <button onClick={e=>{e.stopPropagation();deleteLecturer(l.id);}}
                      style={{background:"none",border:"none",cursor:"pointer",color:"#475569",fontSize:12,lineHeight:1,padding:"2px 3px"}}>✕</button>
                  </div>
                </div>
                <div style={{fontSize:9,color:overload?"#ef4444":"#475569",marginTop:2,fontWeight:overload?700:400}}>
                  {overload?"⚠ ":""}Load: {l.used}/{l.load}h (all sems)
                </div>
                <div style={{height:2,background:"#1e293b",marginTop:3,borderRadius:2}}>
                  <div style={{width:`${pct}%`,height:"100%",background:overload?"#ef4444":l.color,borderRadius:2}}/>
                </div>
                {l.activities?.length>0&&<div style={{marginTop:3,fontSize:8,color:"#475569"}}>{l.activities.join(", ")}</div>}
                <button onMouseDown={e=>e.stopPropagation()} onClick={e=>{e.stopPropagation();setActivityForm({name:"",hours:""});setShowActivityModal(l.id);}}
                  style={{marginTop:5,width:"100%",padding:"3px 0",background:"#0f172a",border:`1px solid ${l.color}44`,borderRadius:5,color:l.color,fontSize:9,fontWeight:600,cursor:"pointer"}}>
                  + Activity
                </button>
              </div>
            );
          })}
        </div>
      </div>

      {/* ── MAIN ── */}
      <div style={{flex:1,display:"flex",flexDirection:"column",overflow:"hidden"}}>
        <div style={{background:"#fff",borderBottom:"1px solid #e2e8f0",padding:"8px 20px",display:"flex",alignItems:"center",gap:12,flexShrink:0,boxShadow:"0 1px 4px rgba(0,0,0,0.05)"}}>
          <div style={{flex:1}}>
            <div style={{fontSize:13,fontWeight:700,color:"#1e293b"}}>{meta.collegeName}</div>
            <div style={{fontSize:10,color:"#64748b"}}>{meta.branch} · Sem {meta.semNum} · {meta.semester} · <span style={{color:"#6366f1",fontWeight:600}}>Load = 1 per session (all sems cumulative)</span></div>
          </div>
          <div style={{display:"flex",background:"#f1f5f9",borderRadius:8,padding:3,gap:2}}>
            {["editor","preview"].map(t=>(
              <button key={t} onClick={()=>setTab(t)} style={{padding:"5px 14px",borderRadius:6,border:"none",cursor:"pointer",fontSize:11,background:tab===t?"#6366f1":"transparent",color:tab===t?"white":"#64748b",fontWeight:tab===t?700:400}}>
                {t==="editor"?"✏ Editor":"👁 Preview"}
              </button>
            ))}
          </div>
        </div>

        <div style={{background:"#fff",borderBottom:"1px solid #e2e8f0",padding:"0 16px",display:"flex",alignItems:"center",gap:2,flexShrink:0,flexWrap:"wrap",minHeight:44}}>
          {sections.map(sec=>(
            <button key={sec} onClick={()=>setCurrentSection(sec)}
              style={{padding:"6px 12px",border:"none",cursor:"pointer",fontSize:11,fontWeight:600,background:"transparent",color:currentSection===sec?"#6366f1":"#64748b",borderBottom:currentSection===sec?"2.5px solid #6366f1":"2.5px solid transparent"}}>
              {sec}
            </button>
          ))}
          <div style={{display:"flex",alignItems:"center",gap:5,margin:"3px 0 3px 8px",padding:"3px 10px",background:"#f0f4ff",borderRadius:7,border:"1px solid #c7d2fe",flexShrink:0}}>
            <span style={{fontSize:10,color:"#6366f1",fontWeight:700}}>Sec {currentSection} Room:</span>
            <input type="text" value={sectionRooms[currentSection]||""} onChange={e=>{const nr={...sectionRooms,[currentSection]:e.target.value};setSectionRooms(nr);saveCurrent({sectionRooms:nr});}} placeholder={meta.room||"101"}
              style={{width:52,background:"white",border:"1.5px solid #c7d2fe",borderRadius:5,color:"#1e293b",padding:"2px 6px",fontSize:11,fontWeight:600,outline:"none"}}/>
          </div>
          <div style={{display:"flex",alignItems:"center",gap:5,margin:"3px 0 3px 4px",padding:"3px 10px",background:"#f0fdf4",borderRadius:7,border:"1px solid #bbf7d0",flexShrink:0}}>
            <span style={{fontSize:10,color:"#16a34a",fontWeight:700}}>Sem:</span>
            <select value={meta.semNum} onChange={e=>handleSemChange(e.target.value)}
              style={{background:"white",border:"1.5px solid #bbf7d0",borderRadius:5,color:"#1e293b",padding:"2px 4px",fontSize:11,fontWeight:600,outline:"none",cursor:"pointer"}}>
              {SEMESTERS.map(s=><option key={s} value={s}>{s}</option>)}
            </select>
          </div>
          <div style={{display:"flex",alignItems:"center",gap:5,margin:"3px 0 3px 4px",padding:"3px 10px",background:showExtraPeriod?"#fef3c7":"#f8fafc",borderRadius:7,border:showExtraPeriod?"1px solid #f59e0b":"1px solid #e2e8f0",flexShrink:0,cursor:"pointer"}} onClick={()=>{const v=!showExtraPeriod;setShowExtraPeriod(v);saveCurrent({showExtraPeriod:v});}}>
            <span style={{fontSize:10,color:showExtraPeriod?"#d97706":"#94a3b8",fontWeight:700}}>{showExtraPeriod?"✓":"+"} 04:30–05:00</span>
          </div>
          <div style={{marginLeft:"auto",display:"flex",alignItems:"center",gap:6}}>
            <span style={{fontSize:10,color:"#64748b"}}>Sections:</span>
            <input type="number" min={1} max={MAX_SECTIONS} value={sectionCount} onChange={e=>{const v=Math.max(1,Math.min(MAX_SECTIONS,parseInt(e.target.value)||1));setSectionCount(v);saveCurrent({sectionCount:v});}}
              style={{width:44,background:"#f8fafc",border:"1.5px solid #e2e8f0",borderRadius:5,color:"#1e293b",padding:"3px 6px",fontSize:11}}/>
          </div>
        </div>

        {/* EDITOR */}
        {tab==="editor"&&(
          <div style={{flex:1,overflow:"auto",padding:16}}>
            <div style={{overflowX:"auto"}}>
              <table style={{borderCollapse:"collapse",background:"#fff",borderRadius:10,overflow:"hidden",boxShadow:"0 1px 6px rgba(0,0,0,0.06)",width:"100%"}}>
                <thead>
                  <tr>
                    <th style={{width:44,padding:"8px",fontSize:10,color:"#475569",fontWeight:700,textAlign:"center",border:"1px solid #e2e8f0",background:"#f8fafc"}}>Day</th>
                    {TIMES.map((t,i)=>(
                      <th key={t} style={{padding:"6px 3px",fontSize:9,color:"#475569",fontWeight:600,textAlign:"center",border:"1px solid #e2e8f0",background:t.startsWith("BREAK")?"#f1f5f9":"#f8fafc",width:t.startsWith("BREAK")?24:undefined,minWidth:t.startsWith("BREAK")?undefined:78}}>
                        {t.startsWith("BREAK")?<span style={{writingMode:"vertical-rl",fontSize:7,color:"#6366f1",fontWeight:700,letterSpacing:0.5}}>{t==="BREAK1"?"11:00-11:30":"1:30-2:30"}</span>:DISPLAY_TIMES[i]}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {DAYS.map((day,dayIdx)=>{
                    let skipCount=0;
                    return(
                      <tr key={day}>
                        <td style={{padding:"6px",fontSize:11,fontWeight:700,color:"#64748b",border:"1px solid #e2e8f0",background:"#f8fafc",textAlign:"center"}}>{day}</td>
                        {TIMES.map(time=>{
                          if(time.startsWith("BREAK")){if(dayIdx!==0)return null;return<td key={time} rowSpan={DAYS.length} style={{background:"#e8edf5",border:"1px solid #c7d2fe",width:24,textAlign:"center",verticalAlign:"middle",writingMode:"vertical-rl",fontSize:8,fontWeight:700,letterSpacing:2,color:"#6366f1",padding:"4px 2px",userSelect:"none"}}>BREAK</td>;}
                          if(skipCount>0){skipCount--;return null;}
                          const key=`${day}-${time}`;const cell=timetable[currentSection]?.[key];
                          const spans2=!!(cell?.spans2||cell?.isLab||cell?.isTutorial);if(spans2)skipCount=1;
                          const isOver=dragOver===key;const bg=cell?(subjectColors[cell.subject]||"#6366f1"):null;
                          const hasBatches=cell?.batches&&cell.batches.length>0;
                          return(
                            <td key={key} colSpan={spans2?2:1} onDragOver={e=>handleDragOver(e,key)} onDragLeave={()=>setDragOver(null)} onDrop={e=>handleDrop(e,key)}
                              style={{height:72,minWidth:78,border:"1px solid #e2e8f0",background:isOver?"#e0e7ff":cell?`${bg}08`:"white",verticalAlign:"top",position:"relative",cursor:"default",outline:isOver?"2px dashed #6366f1":"none",transition:"background 0.12s",padding:2}}>
                              {cell&&(
                                <>
                                  {hasBatches ? (
                                    <div style={{height:"100%",display:"flex",flexDirection:"column",gap:1}}>
                                      {cell.batches.map((b,i)=>{
                                        const bColor=subjectColors[b.subject]||COLORS[i%COLORS.length];
                                        return(
                                          <div key={i} style={{flex:1,background:`${bColor}12`,borderLeft:`3px solid ${bColor}`,borderRadius:3,padding:"2px 4px",display:"flex",flexDirection:"column",justifyContent:"center"}}>
                                            <div style={{fontWeight:700,fontSize:9,color:bColor,lineHeight:1.1}}>{b.subject||"—"}</div>
                                            <div style={{fontSize:8.5,color:"#1e40af",fontWeight:700}}>{b.batchLabel}</div>
                                            <div style={{fontSize:8,color:"#64748b"}}>{(b.lecturers||[]).join("+")} · {b.room||"—"}</div>
                                          </div>
                                        );
                                      })}
                                    </div>
                                  ) : (
                                    <div style={{padding:"3px 5px"}}>
                                      {spans2&&<div style={{background:`${bg}20`,color:bg,fontSize:7,fontWeight:700,borderRadius:3,padding:"1px 4px",marginBottom:2,display:"inline-block"}}>{cell?.isTutorial?"TUT×2":"LAB×2"}</div>}
                                      <div style={{fontWeight:700,fontSize:10,color:bg,lineHeight:1.2}}>{cell.subject}</div>
                                      <div style={{fontSize:9,color:"#64748b",marginTop:1}}>{cell.lecturers?.join("+")}</div>
                                      <div style={{fontSize:8,color:"#94a3b8"}}>Rm:{cell.room}</div>
                                    </div>
                                  )}
                                  <button onClick={()=>clearCell(key)} style={{position:"absolute",top:2,right:2,background:"none",border:"none",cursor:"pointer",color:"#94a3b8",fontSize:11,lineHeight:1,padding:0,zIndex:2}}>✕</button>
                                </>
                              )}
                              {!cell&&isOver&&<div style={{fontSize:10,color:"#818cf8",fontWeight:600,textAlign:"center",paddingTop:20}}>Drop here</div>}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {Object.keys(subjectColors).length>0&&<div style={{marginTop:12,display:"flex",flexWrap:"wrap",gap:6}}>{Object.entries(subjectColors).map(([sub,col])=><span key={sub} style={{fontSize:10,padding:"3px 10px",borderRadius:20,background:`${col}15`,color:col,border:`1px solid ${col}30`,fontWeight:600}}>{sub}</span>)}</div>}
            <div style={{marginTop:10,padding:"8px 14px",background:"#eff6ff",borderRadius:7,border:"1px solid #bfdbfe",fontSize:11,color:"#1d4ed8"}}>
              💡 Drag a lecturer → drop onto a cell. <b>Conflict detection</b> is active — if a lecturer is already assigned to that slot in any semester or section, you'll see an alert. Lab sessions support multi-batch assignment. Load = <b>1 unit per session</b>, counted across all semesters.
            </div>
          </div>
        )}

        {/* PREVIEW */}
        {tab==="preview"&&(
          <div style={{flex:1,overflow:"auto",padding:16,background:"#e5e7eb"}}>
            <div style={{marginBottom:10,display:"flex",gap:8,alignItems:"center",flexWrap:"wrap"}}>
              {sections.map(sec=>(
                <button key={sec} onClick={()=>setCurrentSection(sec)}
                  style={{padding:"5px 12px",borderRadius:6,border:"none",cursor:"pointer",background:currentSection===sec?"#6366f1":"white",color:currentSection===sec?"white":"#374151",fontSize:11,fontWeight:600}}>
                  Sec {sec}
                </button>
              ))}
              <button onClick={()=>renderPDF(`pdf-render-${currentSection}`,`Timetable_Section_${currentSection}.pdf`)} disabled={pdfLoading}
                style={{padding:"6px 14px",borderRadius:6,border:"none",cursor:"pointer",background:"#059669",color:"white",fontSize:11,fontWeight:700}}>
                {pdfLoading?"⏳":"↓"} PDF
              </button>
              <button onClick={()=>downloadSectionDocx(currentSection)} disabled={docxLoading}
                style={{padding:"6px 14px",borderRadius:6,border:"none",cursor:"pointer",background:"#1d4ed8",color:"white",fontSize:11,fontWeight:700}}>
                {docxLoading?"⏳":"W↓"} Word
              </button>
              <button onClick={downloadAllPDF} disabled={pdfLoading}
                style={{padding:"6px 14px",borderRadius:6,border:"none",cursor:"pointer",background:"#4f46e5",color:"white",fontSize:11,fontWeight:700}}>
                {pdfLoading?"⏳":"↓"} All PDF
              </button>
            </div>
            {sections.map(sec=>(
              <div key={sec} style={{display:sec===currentSection?"block":"none",boxShadow:"0 4px 20px rgba(0,0,0,0.12)",borderRadius:4,marginBottom:16,background:"white",maxWidth:800}}>
                <TimetableView meta={meta} section={sec} timetableData={timetable} lecturers={lecturers} subjectColors={subjectColors} sectionRooms={sectionRooms} times={TIMES} displayTimes={DISPLAY_TIMES}/>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* OFF-SCREEN PDF RENDERERS */}
      <div style={{position:"fixed",left:"-9999px",top:0,zIndex:-1,pointerEvents:"none"}}>
        {sections.map(sec=>(
          <div key={sec} id={`pdf-render-${sec}`} style={{width:794,minHeight:1123,background:"white"}}>
            <TimetableView meta={meta} section={sec} timetableData={timetable} lecturers={lecturers} subjectColors={subjectColors} sectionRooms={sectionRooms} times={TIMES} displayTimes={DISPLAY_TIMES}/>
          </div>
        ))}
      </div>

      {/* ── MODALS ── */}
      {showMetaModal&&(
        <Modal title="College Settings" onClose={()=>setShowMetaModal(false)}>
          <Field label="College Name" value={meta.collegeName} onChange={v=>setMeta(m=>({...m,collegeName:v}))}/>
          <Field label="Academic Year" value={meta.year} onChange={v=>setMeta(m=>({...m,year:v}))} placeholder="2025–2026"/>
          <Field label="Semester Label" value={meta.semester} onChange={v=>setMeta(m=>({...m,semester:v}))} placeholder="Even Semester"/>
          <Field label="Date Range" value={meta.dateRange} onChange={v=>setMeta(m=>({...m,dateRange:v}))}/>
          <Field label="Campus" value={meta.campus} onChange={v=>setMeta(m=>({...m,campus:v}))}/>
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:12}}>
            <Field label="Semester No." value={meta.semNum} onChange={v=>setMeta(m=>({...m,semNum:v}))} small/>
            <Field label="Branch" value={meta.branch} onChange={v=>setMeta(m=>({...m,branch:v}))} small/>
            <Field label="Default Room No." value={meta.room} onChange={v=>setMeta(m=>({...m,room:v}))} small/>
            <Field label="City / Address" value={meta.city} onChange={v=>setMeta(m=>({...m,city:v}))} small/>
          </div>
          {["collegeLogo","branchLogo"].map(field=>(
            <div key={field} style={{marginBottom:12}}>
              <label style={{display:"block",fontSize:11,color:"#64748b",marginBottom:4,fontWeight:700,textTransform:"uppercase",letterSpacing:0.5}}>{field==="collegeLogo"?"College Logo (top-left)":"Branch Logo (top-right)"}</label>
              <input type="file" accept="image/*" onChange={handleLogoUpload(field)} style={{fontSize:12}}/>
              {meta[field]&&<img src={meta[field]} style={{marginTop:6,height:36,borderRadius:4}} alt="preview"/>}
            </div>
          ))}
          <button onClick={()=>setShowMetaModal(false)} style={{width:"100%",padding:10,borderRadius:8,border:"none",background:"#6366f1",color:"white",fontWeight:700,cursor:"pointer",fontSize:13,marginTop:4}}>Save Settings</button>
        </Modal>
      )}

      {showAddLec&&(
        <Modal title="Add Lecturer" onClose={()=>setShowAddLec(false)} wide>
          <div style={{display:"grid",gridTemplateColumns:"1fr 1fr",gap:12}}>
            <Field label="Initials / ID *" value={newLec.id} onChange={v=>setNewLec(p=>({...p,id:v.toUpperCase()}))} placeholder="e.g. SN" small/>
            <Field label="Full Name *" value={newLec.name} onChange={v=>setNewLec(p=>({...p,name:v}))} placeholder="Dr. Shubha Nagaraj" small/>
            <Field label="Weekly Load (hrs)" value={newLec.load} onChange={v=>setNewLec(p=>({...p,load:v}))} type="number" small/>
          </div>
          <div style={{background:"#fffbeb",border:"1px solid #fde68a",borderRadius:7,padding:"7px 11px",fontSize:11,color:"#92400e",marginBottom:12}}>
            ℹ Load is counted as <b>1 unit per session</b> (theory, lab, tutorial) across <b>all semesters combined</b>.
          </div>
          <div style={{marginTop:4,marginBottom:8}}>
            <div style={{display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:8}}>
              <label style={{fontSize:11,color:"#64748b",fontWeight:700,textTransform:"uppercase",letterSpacing:0.5}}>Subjects</label>
              <button onClick={addSubjectRow} style={{background:"#eff6ff",border:"1px solid #bfdbfe",borderRadius:6,padding:"4px 10px",color:"#1d4ed8",fontSize:11,fontWeight:700,cursor:"pointer"}}>+ Add Subject</button>
            </div>
            {newLec.subjects.map((s,idx)=>(
              <div key={idx} style={{display:"grid",gridTemplateColumns:"1fr 2fr 1fr auto",gap:8,marginBottom:8,alignItems:"end"}}>
                <div><label style={{fontSize:9,color:"#64748b",fontWeight:700,display:"block",marginBottom:3}}>SUB CODE</label><input value={s.subCode} onChange={e=>updateSubject(idx,"subCode",e.target.value)} placeholder="1BMACS201" style={{width:"100%",boxSizing:"border-box",background:"#f8fafc",border:"1.5px solid #e2e8f0",borderRadius:7,padding:"7px 9px",fontSize:12,outline:"none"}}/></div>
                <div><label style={{fontSize:9,color:"#64748b",fontWeight:700,display:"block",marginBottom:3}}>SUBJECT TITLE</label><input value={s.subjectTitle} onChange={e=>updateSubject(idx,"subjectTitle",e.target.value)} placeholder="Applied Mathematics II" style={{width:"100%",boxSizing:"border-box",background:"#f8fafc",border:"1.5px solid #e2e8f0",borderRadius:7,padding:"7px 9px",fontSize:12,outline:"none"}}/></div>
                <div><label style={{fontSize:9,color:"#64748b",fontWeight:700,display:"block",marginBottom:3}}>CREDITS</label><input value={s.credits} onChange={e=>updateSubject(idx,"credits",e.target.value)} placeholder="3:2:0:0" style={{width:"100%",boxSizing:"border-box",background:"#f8fafc",border:"1.5px solid #e2e8f0",borderRadius:7,padding:"7px 9px",fontSize:12,outline:"none"}}/></div>
                <button onClick={()=>removeSubjectRow(idx)} disabled={newLec.subjects.length===1} style={{width:28,height:28,borderRadius:"50%",background:newLec.subjects.length===1?"#f1f5f9":"#fef2f2",border:"none",cursor:newLec.subjects.length===1?"default":"pointer",color:newLec.subjects.length===1?"#cbd5e1":"#dc2626",fontSize:14,display:"flex",alignItems:"center",justifyContent:"center",flexShrink:0}}>✕</button>
              </div>
            ))}
          </div>
          <button onClick={addLecturer} style={{width:"100%",padding:10,borderRadius:8,border:"none",background:"#6366f1",color:"white",fontWeight:700,cursor:"pointer",fontSize:13,marginTop:4}}>Add Lecturer</button>
        </Modal>
      )}

      {showEditLec && (
        <EditLecturerModal lec={showEditLec} onClose={()=>setShowEditLec(null)} onSave={saveLecturerEdit}/>
      )}

      {showDropModal&&(()=>{
        const dropLec=showDropModal.lec||lecturers.find(l=>l.id===showDropModal.lecId);
        const hasSubjects=dropLec?.subjects?.length>0&&dropLec.subjects.some(s=>s.subjectTitle||s.subCode);
        const SESSION_TYPES=[
          {id:"theory",label:"Theory",icon:"📖",desc:"1 period · 1 load",color:"#4f46e5"},
          {id:"tutorial",label:"Tutorial",icon:"✏️",desc:"2 periods · 1 load",color:"#0891b2"},
          {id:"lab",label:"Lab",icon:"🔬",desc:"2 periods · multi-batch",color:"#059669"}
        ];

        // ── SAME-SECTION SLOT OCCUPIED CHECK ──
        // Work out if this slot is already taken by a DIFFERENT lecturer in the same section/sem.
        const slotOccupied = showDropModal.slotOccupied || { occupied: false };
        const existingCell = slotOccupied.by;
        const occupiedByLecs = existingCell
          ? (existingCell.batches
              ? existingCell.batches.flatMap(b => b.lecturers || [])
              : (existingCell.lecturers || []))
          : [];
        const occupiedByOther = slotOccupied.occupied && occupiedByLecs.length > 0 && !occupiedByLecs.includes(showDropModal.lecId);

        // ── CROSS-SEM/SEC CONFLICT CHECK (span-aware) ──
        const liveIsSpanning = dropForm.sessionType === "lab" || dropForm.sessionType === "tutorial";
        const liveConflict = checkLecturerConflict(showDropModal.lecId, showDropModal.key, activeSemRef.current, currentSection, liveIsSpanning);

        // Either block condition hides the form
        const blocked = occupiedByOther || liveConflict.conflict;

        return(
          <Modal title="Assign to Slot" onClose={()=>setShowDropModal(null)}>
            {/* Slot + lecturer info strip */}
            <div style={{fontSize:11,color:"#64748b",marginBottom:12,padding:"7px 11px",background:"#f8fafc",borderRadius:7,display:"flex",gap:12,flexWrap:"wrap"}}>
              <span><b style={{color:"#1e293b"}}>Slot:</b> {showDropModal.key}</span>
              <span><b style={{color:"#1e293b"}}>Lecturer:</b> {showDropModal.lecId} — {dropLec?.name}</span>
              <span><b style={{color:"#1e293b"}}>Section:</b> {currentSection} · Sem {activeSemRef.current}</span>
            </div>

            {/* ── WARNING 1: Slot already occupied in THIS section/sem by another lecturer ── */}
            {occupiedByOther && (
              <div style={{background:"#fef2f2",border:"2px solid #f87171",borderRadius:12,padding:"14px 16px",marginBottom:14}}>
                <div style={{display:"flex",gap:10,alignItems:"flex-start"}}>
                  <span style={{fontSize:22,flexShrink:0}}>🚫</span>
                  <div style={{flex:1}}>
                    <div style={{fontWeight:800,fontSize:13,color:"#dc2626",marginBottom:6}}>
                      This slot is already assigned to another lecturer!
                    </div>
                    <div style={{fontSize:12,color:"#374151",marginBottom:4}}>
                      Slot <span style={{fontWeight:700,color:"#dc2626",background:"#fff0f0",padding:"1px 6px",borderRadius:4}}>{showDropModal.key}</span> in{" "}
                      <span style={{fontWeight:700}}>Sem {activeSemRef.current} / Sec {currentSection}</span> is already occupied by:
                    </div>
                    <div style={{display:"flex",flexWrap:"wrap",gap:6,marginBottom:8}}>
                      {occupiedByLecs.map(id => {
                        const ol = lecturers.find(l => l.id === id);
                        return (
                          <span key={id} style={{display:"inline-flex",alignItems:"center",gap:4,padding:"3px 10px",background:`${ol?.color||"#6366f1"}18`,border:`1.5px solid ${ol?.color||"#6366f1"}55`,borderRadius:20,fontSize:11,fontWeight:700,color:ol?.color||"#6366f1"}}>
                            {id}{ol ? ` — ${ol.name}` : ""}
                          </span>
                        );
                      })}
                    </div>
                    {existingCell?.subject && (
                      <div style={{fontSize:11,color:"#64748b",marginBottom:4}}>
                        Subject already in this slot: <b style={{color:"#1e293b"}}>{existingCell.subject}</b>
                        {existingCell.isLab && <span style={{marginLeft:6,fontSize:10,color:"#059669",fontWeight:700}}>[Lab — spans 2 slots]</span>}
                        {existingCell.isTutorial && <span style={{marginLeft:6,fontSize:10,color:"#0891b2",fontWeight:700}}>[Tutorial — spans 2 slots]</span>}
                      </div>
                    )}
                    <div style={{fontSize:11,color:"#64748b",background:"#fff8f8",borderRadius:6,padding:"5px 10px",borderLeft:"3px solid #f87171"}}>
                      👉 Each time slot can only have <b>one lecturer</b> per class. Please clear this slot first, or choose a different time period for <b>{showDropModal.lecId}</b>.
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* ── WARNING 2: Cross-sem/sec conflict for this lecturer ── */}
            {!occupiedByOther && liveConflict.conflict && (()=>{
              const nxtSlot = liveIsSpanning ? nextSlotKey(showDropModal.key) : null;
              const spanLabel = nxtSlot ? `${showDropModal.key} + ${nxtSlot}` : showDropModal.key;
              return (
                <div style={{background:"#fef2f2",border:"2px solid #fca5a5",borderRadius:12,padding:"14px 16px",marginBottom:14}}>
                  <div style={{display:"flex",gap:10,alignItems:"flex-start"}}>
                    <span style={{fontSize:22,flexShrink:0}}>⛔</span>
                    <div style={{flex:1}}>
                      <div style={{fontWeight:800,fontSize:13,color:"#dc2626",marginBottom:6}}>
                        {liveIsSpanning ? "Both slots of this Lab/Tutorial are not free!" : "Lecturer already busy at this time!"}
                      </div>
                      <div style={{fontSize:12,color:"#374151",marginBottom:4}}>
                        <b>{showDropModal.lecId} — {dropLec?.name}</b> is already assigned at{" "}
                        <span style={{fontWeight:700,color:"#dc2626",background:"#fff0f0",padding:"1px 6px",borderRadius:4}}>{spanLabel}</span>
                        {liveIsSpanning && <span style={{fontSize:10,color:"#f97316",marginLeft:6,fontWeight:600}}>(Lab/Tutorial = 2 consecutive slots)</span>}
                      </div>
                      <div style={{fontSize:11,color:"#374151",marginBottom:6}}>
                        Conflict in: <b style={{color:"#7c3aed"}}>{liveConflict.details}</b>
                      </div>
                      <div style={{fontSize:11,color:"#64748b",background:"#fff8f8",borderRadius:6,padding:"5px 10px",borderLeft:"3px solid #fca5a5"}}>
                        👉 Please choose a <b>different time period</b> for this lecturer.
                      </div>
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* ── NORMAL FORM (only shown when slot is free and no cross-sem conflict) ── */}
            {!blocked && hasSubjects && (
              <div style={{marginBottom:14}}>
                <div style={{fontSize:11,color:"#64748b",fontWeight:700,textTransform:"uppercase",letterSpacing:0.5,marginBottom:8}}>Select Subject</div>
                <div style={{display:"flex",flexDirection:"column",gap:6}}>
                  {dropLec.subjects.filter(s=>s.subjectTitle||s.subCode).map((s,i)=>{
                    const label=s.subjectTitle||s.subCode;const isSel=dropForm.subject===label;
                    return<div key={i} onClick={()=>setDropForm(p=>({...p,subject:label}))} style={{padding:"9px 12px",borderRadius:8,cursor:"pointer",border:`1.5px solid ${isSel?"#6366f1":"#e2e8f0"}`,background:isSel?"#eff6ff":"#fafafa",transition:"all 0.15s",display:"flex",justifyContent:"space-between",alignItems:"center"}}>
                      <div><div style={{fontWeight:700,fontSize:12,color:isSel?"#4f46e5":"#1e293b"}}>{label}</div>{s.subCode&&s.subjectTitle&&<div style={{fontSize:10,color:"#64748b"}}>{s.subCode} · {s.credits||""}</div>}</div>
                      {isSel&&<span style={{color:"#4f46e5",fontSize:16}}>✓</span>}
                    </div>;
                  })}
                </div>
                <div style={{fontSize:10,color:"#94a3b8",margin:"8px 0 4px",textAlign:"center"}}>— or type a custom subject —</div>
              </div>
            )}
            {!blocked && <>
              <Field label={hasSubjects?"Custom Subject Name (optional)":"Subject Name *"} value={dropForm.subject} onChange={v=>setDropForm(p=>({...p,subject:v}))} placeholder="e.g. Applied Mathematics"/>
              <div style={{marginBottom:14}}>
                <div style={{fontSize:11,color:"#64748b",fontWeight:700,textTransform:"uppercase",letterSpacing:0.5,marginBottom:8}}>Session Type</div>
                <div style={{display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:8}}>
                  {SESSION_TYPES.map(st=>{const isSel=dropForm.sessionType===st.id;return<div key={st.id} onClick={()=>setDropForm(p=>({...p,sessionType:st.id}))} style={{padding:"10px 6px",borderRadius:9,cursor:"pointer",textAlign:"center",border:`2px solid ${isSel?st.color:"#e2e8f0"}`,background:isSel?`${st.color}12`:"#fafafa",transition:"all 0.15s"}}><div style={{fontSize:18,marginBottom:3}}>{st.icon}</div><div style={{fontWeight:700,fontSize:11,color:isSel?st.color:"#374151"}}>{st.label}</div><div style={{fontSize:9,color:"#94a3b8"}}>{st.desc}</div></div>;})}
                </div>
              </div>
              {dropForm.sessionType==="lab"&&(
                <div style={{background:"#f0fdf4",border:"1px solid #bbf7d0",borderRadius:8,padding:"8px 12px",fontSize:11,color:"#166534",marginBottom:12}}>
                  🔬 Lab selected → next step: configure batches with a dropdown selector.
                </div>
              )}
              {dropForm.sessionType!=="lab"&&<Field label="Room No." value={dropForm.room} onChange={v=>setDropForm(p=>({...p,room:v}))} placeholder="101" small/>}
            </>}
            <div style={{display:"flex",gap:8,marginTop:4}}>
              <button onClick={()=>setShowDropModal(null)} style={{flex:1,padding:9,borderRadius:8,border:"1.5px solid #e2e8f0",background:"transparent",color:"#64748b",cursor:"pointer",fontWeight:600}}>Close</button>
              {!blocked && (
                <button onClick={confirmDrop} disabled={!dropForm.subject.trim()} style={{flex:1,padding:9,borderRadius:8,border:"none",background:dropForm.subject.trim()?"#6366f1":"#cbd5e1",color:"white",fontWeight:700,cursor:dropForm.subject.trim()?"pointer":"default"}}>
                  {dropForm.sessionType==="lab"?"Next: Configure Batches 🔬":dropForm.sessionType==="tutorial"?"Assign Tutorial ✏️":"Assign Theory 📖"}
                </button>
              )}
            </div>
          </Modal>
        );
      })()}

      {showLabBatchModal&&(
        <LabBatchModal
          defaultSubject={showLabBatchModal.subject}
          defaultRoom={showLabBatchModal.room}
          lecturers={lecturers}
          onClose={()=>setShowLabBatchModal(null)}
          onConfirm={confirmLabBatches}
        />
      )}

      {showActivityModal&&(()=>{
        const lec=lecturers.find(l=>l.id===showActivityModal);
        const h=parseInt(activityForm.hours)||0;
        const remaining=lec?lec.load-lec.used:0;
        const exceeded=h>remaining;
        return(
          <Modal title={`Add Activity — ${lec?.id} ${lec?.name||""}`} onClose={()=>setShowActivityModal(null)}>
            <div style={{background:"#f8fafc",borderRadius:8,padding:"9px 12px",marginBottom:14,fontSize:12,display:"flex",gap:16}}>
              <span><span style={{color:"#64748b"}}>Load: </span><b>{lec?.load||0}h</b></span>
              <span><span style={{color:"#64748b"}}>Used: </span><b>{lec?.used||0}h</b></span>
              <span><span style={{color:"#64748b"}}>Left: </span><b style={{color:remaining<=0?"#ef4444":"#059669"}}>{remaining}h</b></span>
            </div>
            <div style={{marginBottom:10,padding:"8px 12px",background:"#f0fdf4",borderRadius:7,border:"1px solid #bbf7d0",fontSize:11,color:"#166534"}}>
              💡 Use names <b>Internship</b>, <b>IKS</b>, or <b>AP+Proc</b> to fill the standard workload columns exactly.
            </div>
            <Field label="Activity Name" value={activityForm.name} onChange={v=>setActivityForm(p=>({...p,name:v}))} placeholder="e.g. Internship"/>
            <Field label="Hours" value={activityForm.hours} type="number" onChange={v=>setActivityForm(p=>({...p,hours:v}))} placeholder="e.g. 1"/>
            {exceeded&&<div style={{background:"#fef2f2",border:"1px solid #fecaca",borderRadius:7,padding:"7px 11px",fontSize:11,color:"#dc2626",marginBottom:12}}>⚠ Exceeds remaining load by {h-remaining}h</div>}
            <div style={{display:"flex",gap:8}}>
              <button onClick={()=>setShowActivityModal(null)} style={{flex:1,padding:9,borderRadius:8,border:"1.5px solid #e2e8f0",background:"transparent",color:"#64748b",cursor:"pointer",fontWeight:600}}>Cancel</button>
              <button onClick={confirmActivity} disabled={exceeded||!activityForm.name.trim()||!activityForm.hours} style={{flex:1,padding:9,borderRadius:8,border:"none",background:exceeded||!activityForm.name.trim()||!activityForm.hours?"#cbd5e1":"#6366f1",color:"white",fontWeight:700,cursor:"pointer"}}>Add</button>
            </div>
          </Modal>
        );
      })()}

      {showConfirmClear&&(
        <Modal title="Clear All Data?" onClose={()=>setShowConfirmClear(false)}>
          <p style={{color:"#64748b",fontSize:13,marginTop:0}}>This permanently deletes all lecturers, timetable data for ALL semesters, and settings.</p>
          <div style={{display:"flex",gap:8}}>
            <button onClick={()=>setShowConfirmClear(false)} style={{flex:1,padding:9,borderRadius:8,border:"1.5px solid #e2e8f0",background:"transparent",color:"#64748b",cursor:"pointer"}}>Cancel</button>
            <button onClick={()=>{Object.keys(localStorage).filter(k=>k.startsWith("nie_tt")).forEach(k=>localStorage.removeItem(k));window.location.reload();}} style={{flex:1,padding:9,borderRadius:8,border:"none",background:"#ef4444",color:"white",fontWeight:700,cursor:"pointer"}}>Clear Everything</button>
          </div>
        </Modal>
      )}

      {showIndividualPreview&&(
        <Modal title={`${showIndividualPreview.name} — Unified Individual Timetable (All Semesters)`} onClose={()=>setShowIndividualPreview(null)} wide>
          <div style={{overflowX:"auto"}}>
            <div id={`indiv-modal-${showIndividualPreview.id}`}>
              <IndividualTimetableView
                lec={showIndividualPreview}
                allSemData={buildAllSemData()}
                meta={meta}
                subjectColors={subjectColors}
              />
            </div>
          </div>
          <div style={{display:"flex",gap:8,marginTop:12}}>
            <button onClick={async()=>{
              setPdfLoading(true);
              try{
                const jsPDF=(await import("https://esm.sh/jspdf@2.5.1")).default;
                const html2canvas=(await import("https://esm.sh/html2canvas@1.4.1")).default;
                const el=document.getElementById(`indiv-modal-${showIndividualPreview.id}`);if(!el)return;
                const canvas=await html2canvas(el,{scale:3,useCORS:true,backgroundColor:"#ffffff"});
                const img=canvas.toDataURL("image/png");
                const pdf=new jsPDF({orientation:"portrait",unit:"mm",format:"a4"});
                const pageW=pdf.internal.pageSize.getWidth(),pageH=pdf.internal.pageSize.getHeight();
                const asp=canvas.height/canvas.width,pAsp=pageH/pageW;
                let iW,iH,px,py;
                if(asp>pAsp){iH=pageH;iW=iH/asp;px=(pageW-iW)/2;py=0;}else{iW=pageW;iH=iW*asp;px=0;py=(pageH-iH)/2;}
                pdf.addImage(img,"PNG",px,py,iW,iH);pdf.save(`Individual_${showIndividualPreview.id}_AllSems.pdf`);
              }finally{setPdfLoading(false);}
            }} style={{flex:1,padding:10,borderRadius:8,border:"none",background:"#4f46e5",color:"white",fontWeight:700,cursor:"pointer",fontSize:13}}>
              {pdfLoading?"⏳ Generating...":"↓ Download PDF"}
            </button>
            <button onClick={()=>downloadIndividualDocx(showIndividualPreview)} disabled={docxLoading}
              style={{flex:1,padding:10,borderRadius:8,border:"none",background:"#1d4ed8",color:"white",fontWeight:700,cursor:"pointer",fontSize:13}}>
              {docxLoading?"⏳ Generating...":"W↓ Download Word"}
            </button>
          </div>
        </Modal>
      )}

    </div>
  );
}

function SBtn({ icon, label, onClick, accent }) {
  const [hover,setHover]=useState(false);
  return(
    <button onClick={onClick} onMouseEnter={()=>setHover(true)} onMouseLeave={()=>setHover(false)}
      style={{width:"100%",display:"flex",alignItems:"center",gap:7,padding:"7px 10px",background:hover?"#334155":"transparent",border:"none",borderRadius:6,cursor:"pointer",marginBottom:3,textAlign:"left",color:accent||"#94a3b8",fontSize:11,fontWeight:500,transition:"background 0.15s"}}>
      <span style={{fontSize:12}}>{icon}</span>{label}
    </button>
  );
}