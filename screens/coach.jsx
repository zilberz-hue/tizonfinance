/* Tizon Finance · coach (split from App.jsx; see core.jsx for what is shared) */
import React, { useState, useRef, useEffect } from 'react';
import { COACH_AREAS, COACH_ASK, COACH_FN, Field, PLAN_ASK, PLAN_DONE_KEY, SpeechRec, addDaysIso, b64, cloud, coachErr, escH, heDate, kb, lsGet, lsSet, pad, planData, planId, planTasks, row, todayIso, uid } from '../core.jsx';
import { printHTML } from './docs.jsx';

/* Working days of a month (Sunday to Thursday, or to Friday with six). */
export function workDaysOf(ym, perWeek, uptoIso) {
  const [y, m] = ym.split('-').map(Number); const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  let all = 0, done = 0;
  for (let d = 1; d <= last; d++) {
    const iso = `${ym}-${pad(d)}`, w = new Date(iso + 'T12:00:00Z').getUTCDay();
    if (w === 6 || (w === 5 && perWeek < 6)) continue;
    all++; if (uptoIso && iso <= uptoIso) done++;
  }
  return { all, done };
}

/* Months to clear a debt at a payment, and the payment that clears it by a date. */
export function payoffMonths(bal, ratePct, pay) {
  const r = ratePct / 100 / 12; if (bal <= 0) return 0; if (pay <= bal * r) return Infinity;
  return r ? Math.ceil(-Math.log(1 - bal * r / pay) / Math.log(1 + r)) : Math.ceil(bal / pay);
}

export function paymentFor(bal, ratePct, months) { const r = ratePct / 100 / 12; if (months <= 0) return bal; return r ? bal * r / (1 - Math.pow(1 + r, -months)) : bal / months; }

export async function coachCall(body, background) {
  const idToken = await cloud.auth.currentUser.getIdToken();
  const r = await fetch(background ? COACH_FN + '-background' : COACH_FN, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...body, idToken }) });
  if (background) { if (!r.ok && r.status !== 202) throw new Error('HTTP ' + r.status); return null; }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status);
  return j;
}

/* Headings, bullets and bold, as the model writes them; nothing else is markup. */
export function CoachText({ text }) {
  const inl = (s) => String(s).split(/(\*\*[^*]+\*\*)/g).map((p, i) => /^\*\*[^*]+\*\*$/.test(p) ? <b key={i}>{p.slice(2, -2)}</b> : p);
  return <div className="ct">{String(text || '').split('\n').map((l, i) => {
    const t = l.trim(); if (!t) return <div key={i} className="ct-gap" />;
    const h = t.match(/^#{1,4}\s+(.*)$/); if (h) return <div key={i} className="ct-h">{inl(h[1])}</div>;
    const b = t.match(/^(?:[-*•]|\d+[.)])\s+(.*)$/); if (b) return <div key={i} className="ct-li">{/^\d/.test(t) ? t.match(/^\d+/)[0] + '. ' : '• '}{inl(b[1])}</div>;
    return <div key={i}>{inl(t)}</div>; })}</div>;
}

export function MicButton({ value, onChange, flash, disabled }) {
  const [on, setOn] = useState(false);
  const rec = useRef(null);
  useEffect(() => () => { try { rec.current?.abort(); } catch { /* ignore */ } }, []);
  const start = () => {
    if (!SpeechRec) { flash?.('הדפדפן הזה לא תומך בהכתבה. אפשר ללחוץ על המיקרופון במקלדת של הטלפון, או לפתוח ב-Chrome.'); return; }
    if (on) { try { rec.current?.stop(); } catch { /* ignore */ } return; }
    const r = new SpeechRec(); rec.current = r;
    r.lang = 'he-IL'; r.interimResults = true; r.continuous = true;
    const base = String(value || '').trim(); let fin = '';
    r.onresult = (e) => { let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) { const t = e.results[i][0].transcript; if (e.results[i].isFinal) fin += t; else interim += t; }
      onChange([base, (fin + interim).trim()].filter(Boolean).join(' ')); };
    r.onerror = (e) => { setOn(false);
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') flash?.('אין הרשאה למיקרופון. מאשרים בסמל המנעול שליד הכתובת, ומנסים שוב.');
      else if (e.error === 'no-speech') flash?.('לא נשמע דיבור. נסה שוב, קרוב יותר למיקרופון.');
      else if (e.error !== 'aborted') flash?.('ההכתבה נעצרה (' + e.error + ')'); };
    r.onend = () => setOn(false);
    try { r.start(); setOn(true); } catch { setOn(false); }
  };
  return <button type="button" className={'mg-btn ghost mic' + (on ? ' rec' : '')} disabled={disabled} onClick={start}
    title={on ? 'עצור הכתבה' : 'הכתבה בקול'} aria-label={on ? 'עצור הכתבה' : 'הכתבה בקול'}>{on ? '⏹' : '🎤'}</button>;
}

/* A plan written as text (before plans came as data, or when the model did
   not answer in JSON) still becomes a checklist: headings are stages, list
   lines are tasks, and each stage gets a date from its name (week 2, month
   3, 30 days) or from its place. */
export function textToPlan(text) {
  const lines = String(text || '').split('\n').map(l => l.trim()).filter(Boolean);
  const stages = [], summary = []; let cur = null;
  const dayOf = (title, i) => { const t = String(title);
    let m = t.match(/שבוע(?:ות)?\s*(\d+)(?:\s*[-–]\s*(\d+))?/); if (m) return Math.min(90, Number(m[2] || m[1]) * 7);
    m = t.match(/חודש\s*(\d+)/); if (m) return Math.min(90, Number(m[1]) * 30);
    m = t.match(/(\d+)\s*יום/); if (m) return Math.min(365, Number(m[1]));
    if (/חודש ראשון/.test(t)) return 30; if (/חודש שני/.test(t)) return 60; if (/חודש שלישי/.test(t)) return 90;
    return Math.min(90, (i + 1) * 7); };
  for (const l of lines) {
    const h = l.match(/^#{1,4}\s+(.*)$/) || l.match(/^\*\*([^*]+)\*\*:?$/) || l.match(/^(\d+\)\s+.*)$/);
    const b = l.match(/^(?:[-*•]|\d+[.]|\[\s?\])\s+(.*)$/);
    if (h && !b) { cur = { title: h[1].replace(/\*\*/g, ''), tasks: [] }; stages.push(cur); continue; }
    if (b) { if (!cur) { cur = { title: 'משימות', tasks: [] }; stages.push(cur); } cur.tasks.push({ t: b[1].replace(/\*\*/g, ''), detail: '', owner: '' }); continue; }
    if (cur && cur.tasks.length) cur.tasks[cur.tasks.length - 1].detail += (cur.tasks[cur.tasks.length - 1].detail ? ' ' : '') + l.replace(/\*\*/g, '');
    else if (!cur) summary.push(l.replace(/\*\*/g, ''));
  }
  const st = stages.filter(x => x.tasks.length);
  st.forEach((x, i) => { const d = dayOf(x.title, i); x.tasks.forEach(k => { k.day = d; }); });
  if (!st.length) return null;
  return { title: '', summary: summary.join(' ').slice(0, 1500), goals: [], measure: [], budget: '', stages: st, fromText: true };
}

/* The model's JSON, read leniently: Hebrew abbreviations written with a plain
   quote (מע"מ, ש"ח) become ״, code fences are dropped, and an answer cut off
   in the middle is closed at its last complete part. */
export function readJSONLoose(raw) {
  let t = String(raw || '').replace(/```(?:json)?/gi, '');
  const a = t.indexOf('{'); if (a < 0) return null; t = t.slice(a);
  t = t.replace(/([֐-׿])"(?=[֐-׿])/g, '$1״').replace(/([֐-׿])'(?=[֐-׿\s])/g, '$1׳');
  const tryParse = (x) => { try { return JSON.parse(x); } catch { return undefined; } };
  const b = t.lastIndexOf('}'); let j = b > 0 ? tryParse(t.slice(0, b + 1)) : undefined; if (j !== undefined) return j;
  /* Cut off: close what is open, from the last complete object backwards. */
  const closers = (s) => { const st = []; let q = false, esc = false;
    for (const c of s) { if (q) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') q = false; continue; }
      if (c === '"') q = true; else if (c === '{') st.push('}'); else if (c === '[') st.push(']'); else if (c === '}' || c === ']') st.pop(); }
    return q ? null : st.reverse().join(''); };
  for (let i = t.length - 1, n = 0; i > 0 && n < 400; i--) {
    if (t[i] !== '}' && t[i] !== ']') continue; n++;
    const head = t.slice(0, i + 1), c = closers(head); if (c === null) continue;
    j = tryParse(head + c); if (j !== undefined) return j;
  }
  return null;
}

/* The same shape the server makes (netlify/coach-core.mjs parsePlan). */
export function planFromJSON(text) {
  const j = readJSONLoose(text); if (!j || typeof j !== 'object' || !Array.isArray(j.stages)) return null;
  const str = (x, n = 600) => String(x ?? '').trim().slice(0, n);
  const stages = j.stages.slice(0, 10).map(st => ({ title: str(st?.title, 120),
    tasks: (Array.isArray(st?.tasks) ? st.tasks : []).slice(0, 12).map(k => ({ t: str(k?.t, 300), detail: str(k?.detail), owner: str(k?.owner, 40),
      day: Math.max(0, Math.min(365, Math.round(Number(k?.day) || 0))) })).filter(k => k.t) })).filter(st => st.tasks.length);
  if (!stages.length) return null;
  return { title: str(j.title, 140), summary: str(j.summary, 1500), budget: str(j.budget, 600),
    goals: (Array.isArray(j.goals) ? j.goals : []).slice(0, 6).map(g => ({ when: str(g?.when, 40), goal: str(g?.goal, 300) })).filter(g => g.goal),
    measure: (Array.isArray(j.measure) ? j.measure : []).slice(0, 10).map(m => str(m, 300)).filter(Boolean), stages };
}

export function planHTML(area, p, done) {
  const d = planData(p), id = planId(area, p), start = String(p.at || '').slice(0, 10), tasks = planTasks(p);
  const stages = d.stages.map((st, i) => `<section class="st"><h2>${escH(st.title)}</h2><ul>${st.tasks.map((k, j) => { const t = tasks.find(x => x.id === `s${i}t${j}`);
    return `<li data-id="${t.id}"><label><input type="checkbox"${done[t.id] ? ' checked' : ''}><span class="t">${escH(k.t)}</span><span class="due">${heDate(t.due)}</span></label>${k.detail ? `<div class="dt">${escH(k.detail)}</div>` : ''}</li>`; }).join('')}</ul></section>`).join('');
  return `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escH(p.label)}</title>
<style>:root{--ink:#22301f;--mut:#667066;--acc:#2f5d46;--bg:#f7f3ea;--card:#fff;--line:#e8e0cf}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font-family:Assistant,Heebo,Arial,sans-serif;line-height:1.6}
.w{max-width:860px;margin:0 auto;padding:24px 16px 60px}header{background:linear-gradient(120deg,#2f5d46,#7aa37f);color:#fff;border-radius:18px;padding:22px 24px}
header h1{margin:0 0 6px;font-size:26px}header .m{opacity:.9;font-size:14px}.bar{height:10px;background:rgba(255,255,255,.3);border-radius:99px;margin-top:14px;overflow:hidden}.bar i{display:block;height:100%;background:#fff;border-radius:99px;transition:width .3s}
.pct{margin-top:6px;font-size:14px;font-weight:700}.card{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:16px 18px;margin-top:14px}
.sum{font-size:15.5px}.goals{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px;margin-top:14px}.goals div{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:12px 14px}
.goals b{display:block;color:var(--acc);font-size:13px}h2{font-size:18px;color:var(--acc);margin:0 0 8px}ul{list-style:none;margin:0;padding:0}
li{padding:10px 0;border-top:1px solid #f0eadc}li:first-child{border-top:0}label{display:flex;gap:10px;align-items:flex-start;cursor:pointer}
input{width:19px;height:19px;margin-top:3px;flex:0 0 19px;accent-color:var(--acc)}.t{flex:1;font-weight:600}.due{font-size:12.5px;background:#f1ebde;border-radius:99px;padding:2px 10px;white-space:nowrap;font-weight:700;color:#6b5a35}
li.done .t{text-decoration:line-through;color:#98a098;font-weight:500}li.late .due{background:#f8dcd6;color:#9b2f1f}.dt{font-size:13.5px;color:var(--mut);margin:3px 29px 0 0}
.ms li{padding:6px 0}.foot{margin-top:18px;font-size:12.5px;color:var(--mut);display:flex;justify-content:space-between;gap:10px;flex-wrap:wrap}
button{font:inherit;border:1px solid var(--line);background:#fff;border-radius:10px;padding:6px 14px;cursor:pointer}
@media print{body{background:#fff}.np{display:none}.card,.st{break-inside:avoid}header{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
@media (max-width:560px){label{flex-wrap:wrap}.t{flex:1 1 calc(100% - 44px);min-width:0}.due{margin-right:29px}.dt{margin-right:0}}</style></head><body><div class="w">
<header><h1>${escH(p.label)}</h1><div class="m">תוכנית 90 יום · נכתבה ${heDate(start)} · Tizon Finance</div><div class="bar"><i id="bar"></i></div><div class="pct" id="pct"></div></header>
${d.summary ? `<div class="card sum">${escH(d.summary)}</div>` : ''}
${d.goals.length ? `<div class="goals">${d.goals.map(g => `<div><b>${escH(g.when)}</b>${escH(g.goal)}</div>`).join('')}</div>` : ''}
${stages.replace(/<section class="st">/g, '<section class="st card">')}
${d.measure.length ? `<div class="card"><h2>📏 מה מודדים כל שבוע</h2><ul class="ms">${d.measure.map(m => `<li>• ${escH(m)}</li>`).join('')}</ul></div>` : ''}
${d.budget ? `<div class="card"><h2>💰 תקציב</h2>${escH(d.budget)}</div>` : ''}
<div class="foot"><span>הסימונים נשמרים בדפדפן הזה. הצ׳קליסט המסונכרן נמצא באפליקציה, אצל המאמן.</span><button class="np" onclick="print()">🖨 הדפס</button></div></div>
<script>(function(){var K='tzplan:${escH(id)}',s={};try{s=JSON.parse(localStorage.getItem(K)||'{}')}catch(e){}
var today=new Date().toISOString().slice(0,10),items=[].slice.call(document.querySelectorAll('li[data-id]'));
var due={${tasks.map(t => `"${t.id}":"${t.due}"`).join(',')}};
function draw(){var n=0;items.forEach(function(li){var id=li.getAttribute('data-id'),c=li.querySelector('input');if(id in s)c.checked=!!s[id];li.classList.toggle('done',c.checked);li.classList.toggle('late',!c.checked&&due[id]<today);if(c.checked)n++});
var p=items.length?Math.round(n/items.length*100):0;document.getElementById('bar').style.width=p+'%';document.getElementById('pct').textContent=p+'% · '+n+' מתוך '+items.length+' משימות'}
items.forEach(function(li){li.querySelector('input').addEventListener('change',function(e){s[li.getAttribute('data-id')]=e.target.checked;try{localStorage.setItem(K,JSON.stringify(s))}catch(x){}draw()})});draw()})();</script></body></html>`;
}

export function downloadText(name, text, type) {
  const blob = new Blob([text], { type }); const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

export function CoachPlan({ area, p, onDel, onRedo, wait, flash, open }) {
  const id = planId(area, p), d = planData(p);
  const [all, setAll] = useState(() => lsGet(PLAN_DONE_KEY, {}) || {});
  const [view, setView] = useState(false);
  const ref = useRef(null);
  useEffect(() => { if (open && ref.current) { ref.current.open = true; ref.current.scrollIntoView?.({ behavior: 'smooth', block: 'start' }); } }, [open]);
  const done = all[id] || {};
  const toggle = (k) => setAll(x => { const cur = { ...(x[id] || {}) }; if (cur[k]) delete cur[k]; else cur[k] = todayIso();
    const n = { ...x, [id]: cur }; try { lsSet(PLAN_DONE_KEY, n); } catch { /* ignore */ } return n; });
  const today = todayIso(), tasks = planTasks(p), n = tasks.filter(t => done[t.id]).length;
  const pct = tasks.length ? Math.round(n / tasks.length * 100) : 0;
  const late = tasks.filter(t => !done[t.id] && t.due < today).length;
  const fname = `Tizon-plan-${area.replace(/[^\w-]/g, '')}-${String(p.at || '').slice(0, 10)}.html`;
  const html = () => d ? planHTML(area, p, done) : `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><title>${escH(p.label)}</title><style>body{font-family:Arial;margin:28px;line-height:1.7;font-size:14px;white-space:pre-wrap}</style></head><body><h2>${escH(p.label)}</h2>${escH(p.text)}</body></html>`;
  const download = () => { downloadText(fname, html(), 'text/html;charset=utf-8'); flash?.('הקובץ ירד: ' + fname + ' · נמצא בתיקיית ההורדות'); };
  return (<details ref={ref} className="coach-plan">
    <summary><b>{p.label}</b> <small>· {new Date(p.at).toLocaleDateString('he-IL')}</small>
      {d && <span className={'mg-chip ' + (pct === 100 ? 'ok' : late ? 'bad' : '')} style={{ marginInlineStart: 8 }}>{pct}%{late ? ` · ${late} באיחור` : ''}</span>}</summary>
    <div className="cp-acts">
      {(d || String(p.text || '').trim()) && <><button className="mg-btn sm" onClick={() => setView(true)}>👁 הצג</button>
      <button className="mg-btn ghost sm" onClick={download}>⬇ קובץ HTML</button>
      <button className="mg-btn ghost sm" onClick={() => printHTML(html())}>🖨 הדפס</button></>}
      {onRedo && <button className="mg-btn ghost sm" disabled={!!wait} onClick={onRedo}>↻ בנה מחדש</button>}
      <button className="mg-btn ghost sm" onClick={onDel}>מחק</button></div>
    {!d && String(p.text || '').trim() && <CoachText text={p.text} />}
    {!d && !String(p.text || '').trim() && <div className="mg-note warn" style={{ marginTop: 8 }}>התוכנית הזו נשמרה ריקה (תקלה שתוקנה). לחץ "↻ בנה מחדש" או מחק אותה.</div>}
    {d && <div className="cp">
      <div className="ln-bar" style={{ margin: '8px 0 4px' }}><i style={{ width: pct + '%', background: 'linear-gradient(90deg,#2f5d46,#7aa37f)' }} /></div>
      <div className="cp-n">{n} מתוך {tasks.length} משימות{d.fromText && ' · נבנה אוטומטית מהטקסט; "↻ בנה מחדש" ייתן גם יעדים ומדדים'}</div>
      {d.summary && <p className="coach-p">{d.summary}</p>}
      {d.goals.length > 0 && <div className="cp-goals">{d.goals.map((g, i) => <div key={i}><b>{g.when}</b>{g.goal}</div>)}</div>}
      {d.stages.map((st, i) => <div key={i} className="cp-st"><div className="ct-h">{st.title}</div>
        <ul className="ln-list">{st.tasks.map((k, j) => { const t = tasks.find(x => x.id === `s${i}t${j}`), ok = !!done[t.id];
          const c = ok ? 'ok' : t.due < today ? 'bad' : t.due <= addDaysIso(today, 7) ? 'warn' : '';
          return <li key={j} className={ok ? 'done' : ''}><label className="ln-row"><input type="checkbox" checked={ok} onChange={() => toggle(t.id)} />
            <span className="ln-t">{k.t}</span><span className={'mg-chip ln-due ' + c}>{ok ? '✓ ' + heDate(done[t.id]) : heDate(t.due)}</span></label>
            {k.detail && <div className="ln-w">{k.detail}</div>}</li>; })}</ul></div>)}
      {d.measure.length > 0 && <><div className="ct-h">📏 מה מודדים כל שבוע</div>{d.measure.map((m, i) => <div key={i} className="ct-li">• {m}</div>)}</>}
      {d.budget && <><div className="ct-h">💰 תקציב</div><div className="ct">{d.budget}</div></>}
    </div>}
    {view && <div className="mg-mod plan-view" onClick={() => setView(false)}>
      <div className="mg-mod-in" onClick={e => e.stopPropagation()}>
        <div className="mg-mod-h"><h3>{p.label}</h3><button className="sf-x" aria-label="סגור" onClick={() => setView(false)}>✕</button></div>
        <iframe title={p.label} srcDoc={html()} className="pv-frame" />
        <div className="mg-mod-f"><button className="mg-btn" onClick={download}>⬇ הורד את הקובץ</button><button className="mg-btn ghost" onClick={() => printHTML(html())}>🖨 הדפס</button>
          <button className="mg-btn ghost" onClick={() => setView(false)}>סגור</button></div>
      </div></div>}
  </details>);
}

export async function shrinkImage(file, max = 1600, q = 0.82) {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = url; });
    const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
    const dataUrl = c.toDataURL('image/jpeg', q);
    return { mime: 'image/jpeg', data: dataUrl.split(',')[1], preview: dataUrl, after: Math.round(dataUrl.length * 0.75) };
  } finally { URL.revokeObjectURL(url); }
}

export async function coachFile(file) {
  const name = file.name || 'צילום מסך.png', before = file.size || 0;
  if (/^image\//.test(file.type)) { const r = await shrinkImage(file); return { name: name.replace(/\.\w+$/, '') + '.jpg', before, ...r }; }
  if (file.type === 'application/pdf' || /\.pdf$/i.test(name)) {
    if (before > 3.5 * 1048576) throw new Error(`${name}: קובץ PDF גדול מ-3.5 MB. אפשר לצלם את העמוד הרלוונטי במקום.`);
    return { name, before, after: before, mime: 'application/pdf', data: b64(await file.arrayBuffer()) };
  }
  if (/\.(xlsx|xls)$/i.test(name)) {
    const X = await import('xlsx'); const wb = X.read(new Uint8Array(await file.arrayBuffer()), { type: 'array', cellDates: true });
    const text = wb.SheetNames.slice(0, 3).map(n => `# ${n}\n` + X.utils.sheet_to_csv(wb.Sheets[n])).join('\n').slice(0, 60000);
    return { name, before, after: text.length, mime: 'text/csv', text };
  }
  if (/^text\/|\.(csv|txt|json|md)$/i.test(file.type + ' ' + name)) { const text = (await file.text()).slice(0, 60000); return { name, before, after: text.length, mime: 'text/plain', text }; }
  throw new Error(`${name}: אפשר לצרף תמונה, PDF, אקסל או טקסט.`);
}

export function SmartCoach({ summary, flash, partial }) {
  const [st, setSt] = useState(null);
  const [err, setErr] = useState('');
  const [key, setKey] = useState('');
  const [q, setQ] = useState('');
  const [wait, setWait] = useState('');           // 'chat' or an area while the coach thinks
  const [chat, setChat] = useState([]);
  const [plans, setPlans] = useState({});
  const [note, setNote] = useState('');
  const endRef = useRef(null);
  const load = () => coachCall({ action: 'status' }).then(s => { setSt(s); setChat(s.chat || []); setPlans(s.plans || {}); setErr(''); }).catch(e => { setSt({ failed: true }); setErr(coachErr(e.message)); });
  useEffect(() => { if (cloud) load(); }, []);
  useEffect(() => { endRef.current?.scrollIntoView?.({ block: 'nearest' }); }, [chat.length, wait]);
  if (!cloud) return null;
  const poll = async (id) => {
    const until = Date.now() + 4 * 60e3;
    while (Date.now() < until) {
      await new Promise(r => setTimeout(r, 2500));
      const j = await coachCall({ action: 'job', id }).catch(() => null);
      if (j?.state === 'done' || j?.state === 'error') return j;
    }
    return { state: 'error', error: 'timeout' };
  };
  const [justBuilt, setJustBuilt] = useState('');
  const [files, setFiles] = useState([]);
  const addFiles = async (list) => {
    for (const f of [...list].slice(0, 4 - files.length)) {
      try { const r = await coachFile(f); setFiles(x => [...x, { ...r, key: uid('f') }].slice(0, 4)); }
      catch (e) { flash(e.message); }
    }
  };
  const send = async (text) => {
    const t = String(text ?? q).trim(); if ((!t && !files.length) || wait) return;
    /* Asking for a plan builds one, with its checklist, instead of a chat answer. */
    if (!files.length && PLAN_ASK.test(t)) { setQ(''); setChat(c => [...c, { role: 'user', text: t, at: new Date().toISOString() }]); const ok = await plan('t_' + Date.now().toString(36), t.slice(0, 90));
      setChat(c => [...c, { role: 'assistant', text: ok ? '✅ בניתי תוכנית עם צ׳קליסט ותאריכים. היא פתוחה למטה, ב**תוכניות עבודה**. לחיצה על 👁 הצג פותחת אותה כדף מעוצב.' : '❌ לא הצלחתי לבנות את התוכנית. הסיבה כתובה למעלה; נסה שוב.', at: new Date().toISOString() }]); return; }
    setQ(''); setWait('chat'); setErr('');
    const now = new Date().toISOString(), sent = files;
    setChat(c => [...c, { role: 'user', text: (t || 'נתח את הקובץ המצורף.') + (sent.length ? `\n📎 ${sent.map(f => f.name).join(', ')}` : ''), at: now, pics: sent.filter(f => f.preview).map(f => f.preview) }]);
    setFiles([]);
    const id = uid('job');
    try {
      const ids = [];
      for (const f of sent) ids.push((await coachCall({ action: 'upload', name: f.name, mime: f.mime, ...(f.text != null ? { text: f.text } : { data: f.data }) })).id);
      await coachCall({ id, kind: 'chat', text: t, summary, files: ids }, true);
      const j = await poll(id);
      if (j.state === 'done') setChat(c => [...c, { role: 'assistant', text: j.text, at: new Date().toISOString() }]);
      else { setErr(coachErr(j.error, j.detail)); setChat(c => c.slice(0, -1)); setQ(t); setFiles(sent); }
    } catch (e) { setErr(coachErr(e.message)); setChat(c => c.slice(0, -1)); setQ(t); setFiles(sent); }
    setWait('');
  };
  const [topic, setTopic] = useState('');
  const plan = async (area, label, extra) => {
    if (wait) return; setWait(area); setErr('');
    const id = uid('job');
    try {
      await coachCall({ id, kind: 'plan', area, label, summary, note: [note, extra].filter(Boolean).join('\n') }, true);
      const j = await poll(id);
      if (j.state === 'done') { setPlans(p => ({ ...p, [j.area]: j.plan })); setTopic(''); setJustBuilt(j.area + j.plan.at); flash('התוכנית מוכנה · עם צ׳קליסט'); setWait(''); return true; }
      else setErr(coachErr(j.error, j.detail));
    } catch (e) { setErr(coachErr(e.message)); }
    setWait(''); return false;
  };
  const saveKey = async (remove) => {
    try { await coachCall({ action: 'set-key', key, remove }); setKey(''); flash(remove ? 'המפתח הוסר' : 'המפתח נשמר בשרת'); load(); }
    catch (e) { setErr(coachErr(e.message)); flash('המפתח לא נשמר · ' + coachErr(e.message)); }
  };
  const clear = async () => { if (!window.confirm('למחוק את השיחה עם המאמן? התוכניות נשארות.')) return; await coachCall({ action: 'clear' }).catch(() => {}); setChat([]); };
  const delPlan = async (a) => { const r = await coachCall({ action: 'del-plan', area: a }).catch(() => null); if (r) setPlans(r.plans || {}); };

  return (<div data-tour="coach-ai" className="mg-card coach-ai">
    <h3 style={{ marginTop: 0 }}>🤖 המאמן החכם</h3>
    {!st && <div className="mg-empty">מתחבר לשרת…</div>}
    {st?.failed && <div className="mg-note warn" style={{ marginBottom: 8 }}>השרת לא ענה ({err || 'שגיאה'}). אפשר בכל זאת לנסות לשמור מפתח, או <button className="mg-linkish" onClick={load}>לנסות שוב</button>.</div>}
    {st && (st.failed || !st.keyed) && <div className="coach-key">
      <p className="coach-p" style={{ marginTop: 0 }}>המאמן החכם עובד עם Claude של Anthropic. צריך מפתח API פעם אחת: נכנסים ל-<a href="https://console.anthropic.com/settings/keys" target="_blank" rel="noreferrer">console.anthropic.com</a>, יוצרים מפתח (Create Key), מוסיפים יתרה קטנה בחיוב, ומדביקים כאן. המפתח נשמר רק בשרת שלך.</p>
      <div style={row}><Field label="מפתח API"><input dir="ltr" type="password" autoComplete="off" value={key} placeholder="sk-ant-…" onChange={e => setKey(e.target.value.trim())} /></Field>
        <button className="mg-btn" disabled={!key} onClick={() => saveKey(false)}>שמור</button></div>
    </div>}
    {err && !st?.failed && <div className="mg-note bad" style={{ margin: '8px 0' }}>{err}</div>}
    {partial && st?.keyed && <div style={{ fontSize: 13, color: 'var(--muted)', marginBottom: 6 }}>⏳ חלק מהנתונים עוד נטען; המאמן יראה את כולם בעוד רגע.</div>}
    {st?.keyed && !st.failed && <>
      <div className="coach-chat" aria-live="polite">
        {!chat.length && <div className="coach-p">שאל אותי כל דבר על העסק. אני רואה את המספרים שלמעלה: היעד, הקצב, ההוצאות, ההפרשות והאוברדרפט.</div>}
        {chat.map((m, i) => <div key={i} className={'cm ' + m.role}>{m.pics?.length > 0 && <div className="cm-pics">{m.pics.map((p, k) => <img key={k} src={p} alt="" />)}</div>}{m.role === 'assistant' ? <><CoachText text={m.text} />
          {m.text.length > 200 && <button className="mg-linkish cm-plan" disabled={!!wait} onClick={() => plan('chat_' + Date.now().toString(36), (chat[i - 1]?.text || 'תוכנית מהשיחה').slice(0, 70), 'בנה את התוכנית על בסיס התשובה הזו שלך מהשיחה:\n' + m.text.slice(0, 3500))}>📋 הפוך לתוכנית עם צ׳קליסט</button>}</> : m.text}</div>)}
        {wait && wait !== 'chat' && <div className="cm assistant thinking">בונה תוכנית עם צ׳קליסט<span className="dots">…</span></div>}
        {wait === 'chat' && <div className="cm assistant thinking">המאמן חושב<span className="dots">…</span></div>}
        <div ref={endRef} />
      </div>
      <div className="coach-sugg ask">{COACH_ASK.map(s => <button key={s} className="mg-chipbtn" disabled={!!wait} onClick={() => send(s)}>{s}</button>)}</div>
      {files.length > 0 && <div className="cf-list">{files.map(f => <div key={f.key} className="cf-chip">
        {f.preview ? <img src={f.preview} alt="" /> : <span className="cf-ic">{/pdf/.test(f.mime) ? '📄' : '📊'}</span>}
        <span className="cf-t"><b>{f.name}</b><small>{f.preview && f.before > f.after ? `כווץ מ-${kb(f.before)} ל-${kb(f.after)}` : kb(f.after || f.before)}</small></span>
        <button aria-label="הסר" onClick={() => setFiles(x => x.filter(y => y.key !== f.key))}>✕</button></div>)}</div>}
      <div className="coach-in">
        <textarea rows={2} value={q} placeholder={files.length ? 'מה לבדוק בקובץ? (אפשר גם בלי טקסט)' : 'מה תרצה לשאול את המאמן? אפשר להדביק צילום מסך (Ctrl+V)'} onChange={e => setQ(e.target.value)}
          onPaste={e => { const fs = [...(e.clipboardData?.files || [])]; if (fs.length) { e.preventDefault(); addFiles(fs); } }}
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); } }} />
        <label className={'mg-btn ghost mic' + (wait || files.length >= 4 ? ' disabled' : '')} title="צרף תמונה, PDF או אקסל" aria-label="צרף קובץ" style={{ cursor: 'pointer' }}>📎
          <input type="file" hidden multiple accept="image/*,application/pdf,.pdf,.xlsx,.xls,.csv,.txt" disabled={!!wait || files.length >= 4} onChange={e => { addFiles(e.target.files || []); e.target.value = ''; }} /></label>
        <MicButton value={q} onChange={setQ} flash={flash} disabled={!!wait} />
        <button className="mg-btn" disabled={(!q.trim() && !files.length) || !!wait} onClick={() => send()}>{wait === 'chat' ? '…' : 'שלח'}</button>
      </div>

      <h4 style={{ margin: '18px 0 6px' }}>📋 תוכניות עבודה (90 יום, עם צ׳קליסט ותאריכים)</h4>
      <div className="coach-sugg">{COACH_AREAS.map(([a, l]) => <button key={a} className={'mg-chipbtn' + (plans[a] ? ' on' : '')} disabled={!!wait} onClick={() => plan(a)}>
        {wait === a ? 'בונה…' : (plans[a] ? '↻ ' : '＋ ') + l}</button>)}</div>
      <div className="coach-in" style={{ marginTop: 6 }}>
        <input value={topic} onChange={e => setTopic(e.target.value)} placeholder="או תוכנית לכל נושא: למשל 'השקת קורס דיקור בינואר'"
          onKeyDown={e => { if (e.key === 'Enter' && topic.trim()) plan('t_' + Date.now().toString(36), topic.trim()); }} style={{ flex: 1, minWidth: 0 }} />
        <MicButton value={topic} onChange={setTopic} flash={flash} disabled={!!wait} />
        <button className="mg-btn" disabled={!topic.trim() || !!wait} onClick={() => plan('t_' + Date.now().toString(36), topic.trim())}>{wait && wait.startsWith('t_') ? 'בונה…' : 'בנה'}</button></div>
      <div className="coach-in" style={{ marginTop: 6 }}>
        <input value={note} onChange={e => setNote(e.target.value)} placeholder="הערה לתוכנית הבאה (לא חובה): למשל 'יש לי 10 שעות פנויות בשבוע'" style={{ flex: 1, minWidth: 0 }} />
        <MicButton value={note} onChange={setNote} flash={flash} disabled={!!wait} /></div>
      {Object.entries(plans).sort((a, b) => String(b[1].at).localeCompare(String(a[1].at))).map(([a, p]) =>
        <CoachPlan key={a + p.at} area={a} p={p} wait={wait} flash={flash} open={justBuilt === a + p.at} onDel={() => { if (window.confirm('למחוק את התוכנית?')) delPlan(a); }}
          onRedo={() => plan(a, COACH_AREAS.some(x => x[0] === a) ? undefined : p.label)} />)}
      <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap', fontSize: 13 }}>
        {chat.length > 0 && <button className="mg-linkish" onClick={clear}>מחק את השיחה</button>}
        <button className="mg-linkish" onClick={() => { if (window.confirm('להסיר את מפתח ה-API מהשרת?')) saveKey(true); }}>הסר מפתח API</button>
        <span style={{ color: 'var(--muted)' }}>· מודל {st.model}</span></div>
    </>}
  </div>);
}
