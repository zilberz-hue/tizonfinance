/* Tizon Finance · search (split from App.jsx; see core.jsx for what is shared) */
import React, { useState, useRef, useEffect, useMemo } from 'react';
import { CoachText, MicButton, coachCall } from './coach.jsx';
import { ASK_KEY, DEALERS, GLOSSARY, PLACES, TAX_PROFILE_KEY, buildLedger, cloud, coachErr, docTitle, fmt, heDate, lsGet, lsSet, normQ, num, pendingLoad, pointsOf, roleOf, scoreText, thisMonth, todayIso, totals, tourIndex, uid, whereOf } from '../core.jsx';

export function SearchView({ books, datas, user, flash, onGo }) {
  const [q, setQ] = useState('');
  const [ans, setAns] = useState(null);
  const [wait, setWait] = useState(false);
  const [hist, setHist] = useState(() => lsGet(ASK_KEY, []) || []);
  const inRef = useRef(null);
  useEffect(() => { inRef.current?.focus(); }, []);
  const ready = books.filter(b => datas[b.id]);
  const idx = useMemo(() => [...GLOSSARY.map(x => ({ ...x, kind: 'term' })), ...PLACES.map(x => ({ ...x, kind: 'place' })), ...tourIndex().map(x => ({ ...x, kind: 'place' }))], []);
  const query = q.trim();
  const found = useMemo(() => {
    if (normQ(query).length < 2) return null;
    const terms = idx.map(x => ({ ...x, s: scoreText(query, x.k + ' ' + x.w, x.text) })).filter(x => x.s >= 4).sort((a, b) => b.s - a.s);
    const seen = new Set(), places = [];
    terms.forEach(x => { const key = x.k + (x.go.tab || x.go.global); if (!seen.has(key)) { seen.add(key); places.push(x); } });
    const n = num(query), isNum = !isNaN(n) && /^[\d.,₪\s-]+$/.test(query);
    const data = [];
    ready.forEach(b => {
      const d = datas[b.id] || {};
      const hit = (fields) => isNum ? fields.some(f => String(f ?? '').replace(/\D/g, '').includes(query.replace(/\D/g, ''))) : scoreText(query, ...fields) >= 4;
      (d.customers || []).forEach(c => { if (hit([c.name, c.phone, c.email, c.taxId])) data.push({ kind: 'לקוח', b, label: c.name, sub: [c.phone, c.email].filter(Boolean).join(' · '), go: { tab: 'customers' } }); });
      (d.documents || []).forEach(x => { if (x.series === 'test' && !query.includes('ניסיון')) return;
        if (isNum ? (Math.abs((Number(x.total) || 0) - n) < 1 || String(x.number) === query.trim()) : hit([docTitle(x), x.customer?.name, (x.lines || []).map(l => l.desc).join(' ')]))
          data.push({ kind: 'מסמך', b, label: `${docTitle(x)} · ${x.customer?.name || ''}`, sub: `${heDate(x.date)} · ${fmt(x.total)}`, go: { tab: 'docs' }, date: x.date }); });
      (d.expenses || []).forEach(e => { if (isNum ? Math.abs((Number(e.gross) || 0) - n) < 1 : hit([e.desc, e.supplierName, e.cat, e.docNo]))
        data.push({ kind: 'הוצאה', b, label: e.desc || e.cat || 'הוצאה', sub: `${heDate(e.date)} · ${fmt(e.gross)}${e.cat ? ' · ' + e.cat : ''}`, go: { tab: 'expenses' }, date: e.date }); });
      (d.suppliers || []).forEach(s => { if (hit([s.name, s.taxId, s.email])) data.push({ kind: 'ספק', b, label: s.name, sub: s.taxId || '', go: { tab: 'suppliers' } }); });
      (d.items || []).forEach(it => { if (hit([it.name, it.sku])) data.push({ kind: 'פריט', b, label: it.name, sub: it.price ? fmt(it.price) : '', go: { tab: 'items' } }); });
    });
    data.sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
    return { terms: places.filter(x => x.kind === 'term').slice(0, 3), places: places.filter(x => x.kind === 'place').slice(0, 6), data: data.slice(0, 30), more: Math.max(0, data.length - 30) };
  }, [query, idx, ready.length, datas]);

  /* The question to the coach: what this screen found, the tax settings, and this year's totals, as context. */
  const ask = async (text) => {
    const t = String(text ?? q).trim(); if (!t || wait) return;
    if (!cloud) { flash('השאלות למאמן דורשות חיבור לענן'); return; }
    setWait(true); setAns(null);
    const prof = lsGet(TAX_PROFILE_KEY, {}) || {}, y = thisMonth().slice(0, 4);
    const nums = ready.filter(b => roleOf(b, user.email) !== 'clerk').map(b => { const L = buildLedger(b, datas[b.id]), s = totals(L, y + '-01', thisMonth());
      return `${b.name} (${DEALERS[b.dealerType] || ''}): מתחילת ${y} הכנסות ${Math.round(s.incGross)}, הוצאות ${Math.round(s.expGross)}, רווח ${Math.round(s.profit)}`; });
    const ctx = [`היום ${heDate(todayIso())}.`, nums.join('. '), `הגדרות מס: נקודות זיכוי ${pointsOf(prof)}${prof.deduct ? `, ניכויים (פנסיה וכד׳) ${prof.deduct}` : ''}${prof.advRate ? `, אחוז מקדמות ${prof.advRate}` : ''}.`,
      found?.terms?.length ? 'מונחים מהמערכת: ' + found.terms.map(x => `${x.k}: ${x.text}`).join(' | ') : '',
      'מסכים במערכת (איפה מה נמצא): ' + [...PLACES, ...GLOSSARY].map(x => `${x.k} → ${whereOf(x.go)}`).join('; ')].filter(Boolean).join('\n');
    const id = uid('job');
    try {
      await coachCall({ id, kind: 'ask', text: t, summary: ctx }, true);
      let j = null; const until = Date.now() + 3 * 60e3;
      while (Date.now() < until) { await new Promise(r => setTimeout(r, 2000)); j = await coachCall({ action: 'job', id }).catch(() => null); if (j?.state === 'done' || j?.state === 'error') break; }
      if (j?.state === 'done') { setAns({ q: t, text: j.text }); const h = [{ q: t, a: j.text, at: new Date().toISOString() }, ...hist.filter(x => x.q !== t)].slice(0, 20); setHist(h); lsSet(ASK_KEY, h); }
      else setAns({ q: t, err: coachErr(j?.error || 'timeout', j?.detail) });
    } catch (e) { setAns({ q: t, err: coachErr(e.message) }); }
    setWait(false);
  };
  const go = (target, b) => onGo({ ...target, book: b?.id });
  const GoBtns = ({ x }) => x.go.global ? <button className="mg-btn ghost sm" onClick={() => go(x.go)}>פתח ←</button>
    : <span className="sr-go">{books.filter(b => roleOf(b, user.email) !== 'clerk' || ['docs', 'customers', 'items'].includes(x.go.tab)).slice(0, 4).map(b =>
      <button key={b.id} className="mg-btn ghost sm" onClick={() => go(x.go, b)}>{books.length > 1 ? b.name : 'פתח'} ←</button>)}</span>;
  const nothing = found && !found.terms.length && !found.places.length && !found.data.length;
  return (<div className="search-v">
    <div className="mg-h" style={{ '--h1': '#3b4f6b', '--h2': '#7b93b3' }}><div><h2>🔎 חיפוש ושאלות</h2>
      <div className="sub">מסמך, לקוח, סכום, מונח או כל שאלה. Ctrl+K פותח מכל מקום.</div></div></div>
    <div className="mg-card sr-box">
      <div className="coach-in">
        <input ref={inRef} className="sr-in" value={q} onChange={e => { setQ(e.target.value); setAns(null); }} placeholder="למשל: נקודות זיכוי · דנה כהן · 350 · איפה מגדירים תזכורות · כמה מס אשלם השנה?"
          onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); if (nothing || /\?$|^(מה|איך|כמה|למה|מתי|האם|איפה|מי)\s/.test(q.trim())) ask(); } }} />
        <MicButton value={q} onChange={(v) => { setQ(v); setAns(null); }} flash={flash} />
        <button className="mg-btn" disabled={!q.trim() || wait} onClick={() => ask()}>{wait ? 'חושב…' : '🤖 שאל'}</button>
      </div>
      {!query && <div className="sr-sugg">{['נקודות זיכוי', 'מקדמות', 'גיול חובות', 'כמה מע״מ אשלם החודש?', 'איך מוציאים חשבונית זיכוי?', 'מה מוכר כהוצאה בקליניקה?'].map(s =>
        <button key={s} className="mg-chipbtn" onClick={() => { setQ(s); if (s.endsWith('?')) ask(s); }}>{s}</button>)}</div>}
    </div>

    {(wait || ans) && <div className="mg-card sr-ans">
      <div className="sr-h">🤖 תשובה{ans?.q ? `: ${ans.q}` : ''}</div>
      {wait && <div className="cm assistant thinking" style={{ maxWidth: '100%' }}>חושב<span className="dots">…</span></div>}
      {ans?.err && <div className="mg-note bad">{ans.err}</div>}
      {ans?.text && <CoachText text={ans.text} />}
      {ans?.text && <div className="mg-hint" style={{ marginTop: 6 }}>תשובה כללית מהמאמן. בשאלות מס חשובות, כדאי לאשר מול רואה החשבון.</div>}
    </div>}

    {found && <>
      {found.terms.map(x => <div key={x.k} className="mg-card sr-term">
        <div className="sr-h">📘 {x.k}</div><p>{x.text}</p>
        <div className="sr-foot"><small>{whereOf(x.go)}</small><GoBtns x={x} /></div></div>)}
      {found.places.length > 0 && <div className="mg-card"><div className="sr-h">🧭 במערכת</div>
        {found.places.map(x => <div key={x.k + (x.go.tab || x.go.global)} className="sr-row"><div><b>{x.k}</b><small>{whereOf(x.go)} · {x.text}</small></div><GoBtns x={x} /></div>)}</div>}
      {found.data.length > 0 && <div className="mg-card"><div className="sr-h">🗂 ברשומות שלך ({found.data.length + found.more})</div>
        {found.data.map((x, i) => <div key={i} className="sr-row"><div><span className="mg-chip">{x.kind}</span> <b>{x.label}</b><small>{x.sub}{books.length > 1 ? ` · ${x.b.name}` : ''}</small></div>
          <button className="mg-btn ghost sm" onClick={() => go(x.go, x.b)}>פתח ←</button></div>)}
        {found.more > 0 && <div className="mg-hint">ועוד {found.more}. כדאי לחדד את החיפוש.</div>}</div>}
      {nothing && !ans && !wait && <div className="mg-card"><p className="coach-p" style={{ margin: 0 }}>לא נמצא במערכת. <button className="mg-linkish" onClick={() => ask()}>לשאול את המאמן: "{query}"</button></p></div>}
      {!nothing && !ans && !wait && <div className="sr-askmore"><button className="mg-linkish" onClick={() => ask()}>🤖 לשאול את המאמן על "{query}"</button></div>}
    </>}
    {pendingLoad(books, datas) > 0 && <div className="mg-hint">⏳ חלק מהעסקים עוד נטענים; התוצאות יתעדכנו.</div>}

    {!query && hist.length > 0 && <div className="mg-card"><div className="sr-h">🕘 שאלות אחרונות</div>
      {hist.map((h, i) => <details key={i} className="sr-hist"><summary>{h.q} <small>· {new Date(h.at).toLocaleDateString('he-IL')}</small></summary><CoachText text={h.a} /></details>)}
      <button className="mg-linkish" style={{ marginTop: 8 }} onClick={() => { setHist([]); lsSet(ASK_KEY, []); }}>נקה היסטוריה</button></div>}
  </div>);
}
