/* Tizon Finance · launch (split from App.jsx; see core.jsx for what is shared) */
import React, { useState, useMemo } from 'react';
import { SmartCoach, paymentFor, payoffMonths, workDaysOf } from './coach.jsx';
import { COACH_KEY, DEALERS, Field, KINDS, LAUNCH_KEY, LAUNCH_PLAN, TAX_PROFILE_KEY, addDaysIso, addMonths, alertsOf, biStart, buildLedger, coachGet, downloadCSV, fmt, fmtRound, heDate, launchDue, launchGet, launchSom, lsGet, lsSet, monthName, monthsUntil, pointsOf, r2, roleOf, row, segOn, segsOf, thisMonth, todayIso, totals, uid } from '../core.jsx';
import { taxForecast, yearShare } from './tax.jsx';

export function LaunchView({ flash }) {
  const [s, setS] = useState(launchGet);
  const [edit, setEdit] = useState(null), [adding, setAdding] = useState(null), [nt, setNt] = useState({ t: '', due: '' });
  const [hideDone, setHideDone] = useState(false);
  const save = (fn) => setS(x => { const n = fn(x); try { lsSet(LAUNCH_KEY, n); } catch { /* ignore */ } return n; });
  const today = todayIso(), week = addDaysIso(today, 7);
  const stages = LAUNCH_PLAN.map(st => ({ ...st, steps: [
    ...st.steps.map(x => ({ ...x, due: s.due[x.id] || launchDue(s.start, x.d) })),
    ...(s.extra || []).filter(x => x.stage === st.id).map(x => ({ ...x, own: true, due: s.due[x.id] || x.due || today })),
  ].sort((a, b) => a.due.localeCompare(b.due)) }));
  const all = stages.flatMap(x => x.steps), doneN = all.filter(x => s.done[x.id]).length;
  const pct = all.length ? Math.round(doneN / all.length * 100) : 0;
  const next = all.filter(x => !s.done[x.id]).sort((a, b) => a.due.localeCompare(b.due)).slice(0, 3);
  const late = all.filter(x => !s.done[x.id] && x.due < today).length;
  const golive = launchSom(s.start);
  const when = (x) => s.done[x.id] ? { c: 'ok', l: '✓ ' + heDate(s.done[x.id]) } : x.due < today ? { c: 'bad', l: 'באיחור · ' + heDate(x.due) }
    : x.due === today ? { c: 'warn', l: 'היום' } : x.due <= week ? { c: 'warn', l: heDate(x.due) } : { c: '', l: heDate(x.due) };
  const toggle = (id) => save(x => { const done = { ...x.done }; if (done[id]) delete done[id]; else done[id] = todayIso(); return { ...x, done }; });
  const addOwn = (stage) => { if (!nt.t.trim()) return; const id = 'own_' + Date.now().toString(36);
    save(x => ({ ...x, extra: [...(x.extra || []), { id, stage, t: nt.t.trim(), due: nt.due || today, w: '' }] })); setNt({ t: '', due: '' }); setAdding(null); };
  const delOwn = (id) => save(x => ({ ...x, extra: (x.extra || []).filter(e => e.id !== id) }));
  return (<div className="launch">
    <div className="mg-h" style={{ '--h1': '#1f4e79', '--h2': '#5b8fc7' }}><div><h2>🚀 מסלול השקה</h2>
      <div className="sub">מפיילוט לקליניקה שעובדת על Tizon Finance · מעבר משוער {heDate(golive)}</div></div>
      <button className="mg-btn hdr-act no-print" style={{ background: '#fff', color: '#1f4e79', fontWeight: 800 }} onClick={() => window.print()}>🖨 <span>הדפס</span></button></div>

    <div className="mg-card ln-top">
      <div className="ln-prog"><div className="ln-bar"><i style={{ width: pct + '%' }} /></div>
        <div className="ln-pn"><b>{pct}%</b> · {doneN} מתוך {all.length} משימות{late > 0 && <span className="mg-chip bad" style={{ marginInlineStart: 8 }}>{late} באיחור</span>}</div></div>
      {next.length > 0 && <div className="ln-next"><div className="lb">הבא בתור</div>
        {next.map(x => <label key={x.id} className="ln-nx"><input type="checkbox" checked={false} onChange={() => toggle(x.id)} /><span>{x.t}</span><span className={'mg-chip ' + when(x).c}>{when(x).l}</span></label>)}</div>}
      {!next.length && <div className="mg-note">🎉 כל המשימות הושלמו. הקליניקה עובדת על Tizon Finance.</div>}
      <div className="ln-set no-print">
        <label>תאריך התחלה <input type="date" value={s.start} onChange={e => e.target.value && save(x => ({ ...x, start: e.target.value }))} /></label>
        <label className="ln-hd"><input type="checkbox" checked={hideDone} onChange={e => setHideDone(e.target.checked)} /> הסתר משימות שהושלמו</label>
      </div>
    </div>

    <div className="mg-card ln-week"><b>🗓 קבוע, כל יום ראשון (10 דקות):</b> לקרוא את הדוח השבועי במייל · לוודא שכל חשבוניות השבוע מ-iCount הגיעו · לסמן כאן מה הושלם.</div>

    {stages.map(st => { const dn = st.steps.filter(x => s.done[x.id]).length; return (
      <div key={st.id} className="mg-card ln-stage">
        <div className="ln-sh"><h3>{st.title}</h3><span className={'mg-chip ' + (dn === st.steps.length ? 'ok' : '')}>{dn}/{st.steps.length}</span></div>
        <div className="ln-sub">{st.sub}</div>
        <ul className="ln-list">
          {st.steps.filter(x => !hideDone || !s.done[x.id]).map(x => { const w = when(x); return (
            <li key={x.id} className={s.done[x.id] ? 'done' : ''}>
              <label className="ln-row"><input type="checkbox" checked={!!s.done[x.id]} onChange={() => toggle(x.id)} />
                <span className="ln-t">{x.t}{x.own && <span className="mg-chip" style={{ marginInlineStart: 6 }}>שלי</span>}</span>
                <span className={'mg-chip ln-due ' + w.c}>{w.l}</span></label>
              {x.w && <div className="ln-w">{x.w}</div>}
              {s.notes[x.id] && edit !== x.id && <div className="ln-note">📝 {s.notes[x.id]}</div>}
              <div className="ln-act no-print">
                <button className="mg-btn ghost sm" onClick={() => setEdit(edit === x.id ? null : x.id)}>✎ הערה ותאריך</button>
                {x.own && <button className="mg-btn ghost sm" onClick={() => delOwn(x.id)}>מחק</button>}
              </div>
              {edit === x.id && <div className="ln-edit no-print">
                <textarea rows={2} placeholder="הערה, מספר פנייה, מה סוכם…" value={s.notes[x.id] || ''} onChange={e => { const v = e.target.value; save(o => ({ ...o, notes: { ...o.notes, [x.id]: v } })); }} />
                <label>תאריך יעד <input type="date" value={x.due} onChange={e => { const v = e.target.value; save(o => ({ ...o, due: { ...o.due, [x.id]: v } })); }} /></label>
                {s.due[x.id] && <button className="mg-btn ghost sm" onClick={() => save(o => { const due = { ...o.due }; delete due[x.id]; return { ...o, due }; })}>חזור לתאריך המחושב</button>}
              </div>}
            </li>); })}
        </ul>
        {adding === st.id
          ? <div className="ln-add no-print"><input placeholder="משימה חדשה…" value={nt.t} onChange={e => setNt({ ...nt, t: e.target.value })} onKeyDown={e => e.key === 'Enter' && addOwn(st.id)} autoFocus />
              <input type="date" value={nt.due} onChange={e => setNt({ ...nt, due: e.target.value })} />
              <button className="mg-btn sm" onClick={() => addOwn(st.id)}>הוסף</button><button className="mg-btn ghost sm" onClick={() => setAdding(null)}>ביטול</button></div>
          : <button className="mg-btn ghost sm no-print" onClick={() => { setAdding(st.id); setNt({ t: '', due: '' }); }}>＋ משימה משלי</button>}
      </div>); })}
  </div>);
}

export function CoachView({ books, datas, loading, user, flash }) {
  const [c, setC] = useState(coachGet);
  const save = (patch) => setC(x => { const n = { ...x, ...patch }; try { lsSet(COACH_KEY, n); } catch { /* ignore */ } return n; });
  const mine = books.filter(b => roleOf(b, user.email) === 'owner');
  const ready = mine.filter(b => datas[b.id] && !datas[b.id].histPending);
  const pending = mine.length - ready.length;
  const today = todayIso(), ym = thisMonth();
  const L = useMemo(() => ready.map(b => ({ b, d: datas[b.id], L: buildLedger(b, datas[b.id]) })), [ready.map(b => b.id).join(), ...ready.map(b => datas[b.id])]);
  const val = (t) => c.basis === 'gross' ? t.incGross : t.incNet;
  const monthT = (m) => { const t = { incGross: 0, incNet: 0, incVat: 0, expGross: 0, expNet: 0, expVat: 0, profit: 0, vatDue: 0 };
    L.forEach(x => { const s = totals(x.L, m, m); Object.keys(t).forEach(k => { t[k] += s[k] || 0; }); }); return t; };
  const cur = monthT(ym);
  const months12 = Array.from({ length: 12 }, (_, i) => addMonths(ym, i - 11));
  const hist = months12.map(m => ({ m, v: val(monthT(m)), t: monthT(m) }));
  const goal = Number(c.incomeGoal) || 0;
  const wd = workDaysOf(ym, Number(c.workDays) || 5, today);
  const got = val(cur), left = Math.max(0, goal - got), daysLeft = Math.max(0, wd.all - wd.done);
  const forecast = wd.done ? got / wd.done * wd.all : 0;
  const pctGoal = goal ? Math.min(100, got / goal * 100) : 0;
  const nextRung = (c.ladder || []).map(Number).filter(Boolean).sort((a, b) => a - b).find(x => x > Math.max(...hist.slice(0, -1).map(h => h.v), 0)) || goal;

  /* Spending by category: this month against the cap and against the average of the three months before. */
  const cats = {};
  L.forEach(x => x.L.outgo.forEach(e => { const m = String(e.date || '').slice(0, 7), k = e.cat || 'אחר';
    if (m === ym) (cats[k] = cats[k] || { now: 0, avg: 0 }).now += Number(e.gross) || 0;
    else if (m >= addMonths(ym, -3) && m < ym) (cats[k] = cats[k] || { now: 0, avg: 0 }).avg += (Number(e.gross) || 0) / 3; }));
  const catRows = Object.entries(cats).map(([k, v]) => ({ k, now: r2(v.now), avg: r2(v.avg), cap: Number(c.caps?.[k]) || 0 })).sort((a, b) => Math.max(b.now, b.avg) - Math.max(a.now, a.avg));
  const recurring = ready.flatMap(b => (datas[b.id].recurring || []).filter(r => r.active !== false).map(r => ({ ...r, book: b.name })));
  const recAmt = (r) => r2((Number(r.gross) || 0) * Math.min(100, Math.max(1, Number(r.share) || 100)) / 100);
  const recTotal = r2(recurring.reduce((a, r) => a + recAmt(r), 0));

  /* Setting aside: income tax and national insurance on this year's pace, and this month's VAT. */
  const prof = lsGet(TAX_PROFILE_KEY, {}) || {};
  const ytd = L.reduce((a, x) => a + totals(x.L, ym.slice(0, 4) + '-01', ym).profit, 0);
  const share = Math.max(0.08, yearShare());
  const tf = taxForecast(ytd / share, { points: pointsOf(prof) });
  const taxMonthly = r2(tf.total / 12), vatMonth = r2(Math.max(0, cur.vatDue));
  const reserveNeed = r2(taxMonthly + vatMonth), reserved = Number(c.reserved?.[ym]) || 0;

  /* The overdraft and other debts. */
  const accs = c.accounts || [], debts = c.debts || [];
  const od = accs.filter(a => Number(a.balance) < 0).map(a => ({ ...a, owe: -Number(a.balance) }));
  const owed = r2(od.reduce((a, x) => a + x.owe, 0) + debts.reduce((a, x) => a + (Number(x.balance) || 0), 0));
  const interest = r2(od.reduce((a, x) => a + x.owe * (Number(x.rate) || 0) / 100 / 12, 0) + debts.reduce((a, x) => a + (Number(x.balance) || 0) * (Number(x.rate) || 0) / 100 / 12, 0));
  const avgRate = owed ? (interest * 12 / owed) * 100 : 0;
  const avgProfit3 = r2([1, 2, 3].reduce((a, k) => a + monthT(addMonths(ym, -k)).profit, 0) / 3);
  const free = r2(avgProfit3 - taxMonthly);   // what the business leaves, after tax, on the last three months
  const extra = Number(c.payExtra) || 0;
  const byDate = monthsUntil(c.payoffBy), needPay = byDate > 0 ? r2(paymentFor(owed, avgRate, byDate)) : 0;
  const atExtra = extra ? payoffMonths(owed, avgRate, extra) : null;

  /* What the coach notices. */
  const notes = [];
  if (goal && wd.done) notes.push(forecast >= goal ? { k: 'ok', t: `בקצב הנוכחי החודש ייסגר בכ-${fmtRound(forecast)}, מעל היעד. להמשיך כך.` }
    : { k: 'warn', t: `בקצב הנוכחי החודש ייסגר בכ-${fmtRound(forecast)}. כדי להגיע ל-${fmtRound(goal)} צריך ${fmtRound(daysLeft ? left / daysLeft : left)} ליום עבודה ב-${daysLeft} הימים שנשארו.` });
  const over = catRows.filter(r => r.cap && r.now > r.cap);
  over.forEach(r => notes.push({ k: 'bad', t: `${r.k}: ${fmtRound(r.now)} החודש, מעל התקרה (${fmtRound(r.cap)}).` }));
  catRows.filter(r => !r.cap && r.avg > 300 && r.now > r.avg * 1.3).slice(0, 2).forEach(r => notes.push({ k: 'warn', t: `${r.k} עלה ל-${fmtRound(r.now)} לעומת ממוצע ${fmtRound(r.avg)} בשלושת החודשים הקודמים.` }));
  if (interest > 0) notes.push({ k: 'bad', t: `האוברדרפט והחובות עולים כ-${fmtRound(interest)} ריבית בחודש (${fmtRound(interest * 12)} בשנה). זה הכסף הראשון לחסוך.` });
  if (reserveNeed > reserved) notes.push({ k: 'warn', t: `להפריש החודש ${fmtRound(reserveNeed)} למס, ביטוח לאומי ומע״מ; סומן כמופרש ${fmtRound(reserved)}.` });
  /* Customers who came regularly and stopped. */
  const lastSeen = {}, cnt = {};
  ready.forEach(b => (datas[b.id].documents || []).filter(d => d.series !== 'test' && d.customer?.name && ['305', '320', '400'].includes(d.type)).forEach(d => {
    const k = d.customer.name.trim(); cnt[k] = (cnt[k] || 0) + 1; if (!lastSeen[k] || d.date > lastSeen[k]) lastSeen[k] = d.date; }));
  const lapsed = Object.keys(cnt).filter(k => cnt[k] >= 3 && lastSeen[k] < addDaysIso(today, -60) && lastSeen[k] >= addDaysIso(today, -365)).sort((a, b) => cnt[b] - cnt[a]);
  if (lapsed.length) notes.push({ k: 'idea', t: `${lapsed.length} לקוחות קבועים (3 ביקורים ומעלה) לא חזרו יותר מחודשיים: ${lapsed.slice(0, 6).join(', ')}${lapsed.length > 6 ? '…' : ''}. הודעה אישית אליהם היא הכנסה הכי קרובה.` });
  const custM = {}; L.forEach(x => x.L.income.filter(i => String(i.date || '').slice(0, 7) === ym).forEach(i => {
    const k = i.customer || (i.src === 'doc' || i.src === 'shop' ? String(i.desc || '').split(' · ').slice(-1)[0] : ''); if (!k) return;
    custM[k] = (custM[k] || 0) + (Number(i.gross) || 0); }));
  const topTwo = Object.values(custM).sort((a, b) => b - a).slice(0, 2).reduce((a, v) => a + v, 0);
  if (cur.incGross > 3000 && topTwo / cur.incGross > 0.5) notes.push({ k: 'warn', t: `יותר מחצי מההכנסה החודש הגיע משני לקוחות. כדאי לפזר.` });

  /* What the smart coach reads: the numbers on this screen, as text. */
  const summary = [
    `עסקים: ${mine.map(b => `${b.name} (${DEALERS[b.dealerType] || ''})`).join(', ')}. היום ${heDate(today)}.`,
    `יעד הכנסה חודשי: ${fmtRound(goal)} (${c.basis === 'gross' ? 'כולל מע״מ' : 'לפני מע״מ'}); מדרגות: ${(c.ladder || []).join(', ')}. ימי עבודה בשבוע: ${c.workDays}.`,
    `החודש עד היום: הכנסות ${fmtRound(got)}, הוצאות ${fmtRound(cur.expGross)}, רווח ${fmtRound(cur.profit)}. תחזית לסוף החודש ${fmtRound(forecast)}; נשארו ${daysLeft} ימי עבודה.`,
    `12 חודשים אחרונים (הכנסה / הוצאה / רווח): ${hist.map(h => `${h.m}: ${Math.round(h.v)} / ${Math.round(h.t.expGross)} / ${Math.round(h.t.profit)}`).join('; ')}.`,
    `רווח ממוצע 3 חודשים: ${fmtRound(avgProfit3)}. מתחילת השנה: ${fmtRound(ytd)}; מס+ביטוח לאומי צפוי ${Math.round(tf.rate * 100)}%.`,
    `הוצאות לפי קטגוריה (החודש / ממוצע 3 חודשים / תקרה): ${catRows.map(r => `${r.k}: ${Math.round(r.now)} / ${Math.round(r.avg)} / ${r.cap || 'אין'}`).join('; ') || 'אין'}.`,
    `הוצאות קבועות בחודש: ${fmtRound(recTotal)}: ${recurring.map(r => `${r.name || r.desc} ${Math.round(recAmt(r))}${r.estimate ? ' (הערכה)' : ''}`).join(', ') || 'אין'}.`,
    `חשבונות: ${accs.map(a => `${a.name || 'חשבון'} יתרה ${a.balance || '?'} מסגרת ${a.limit || '?'} ריבית ${a.rate || '?'}%`).join('; ') || 'לא הוזנו'}. חובות: ${debts.map(d => `${d.name || 'חוב'} ${d.balance || '?'} החזר ${d.payment || '?'} ריבית ${d.rate || '?'}%`).join('; ') || 'אין'}.`,
    `סה״כ חוב ${fmtRound(owed)}, ריבית בחודש ${fmtRound(interest)}${c.payoffBy ? `, יעד יציאה ${c.payoffBy}` : ''}${c.payExtra ? `, החזר אפשרי ${c.payExtra} בחודש` : ''}.`,
    `להפריש החודש: ${fmtRound(reserveNeed)} (מס+ב״ל ${fmtRound(taxMonthly)}, מע״מ ${fmtRound(vatMonth)}); הופרש ${fmtRound(reserved)}.`,
    `לקוחות קבועים שלא חזרו מעל חודשיים: ${lapsed.length}${lapsed.length ? ' (' + lapsed.slice(0, 12).join(', ') + ')' : ''}.`,
    `הערות המאמן: ${notes.map(n => n.t).join(' | ') || 'אין'}.`,
    ...L.filter(x => segOn(x.b)).map(x => { const by = {}, ytdBy = {};
      x.L.income.forEach(r => { const m = String(r.date || '').slice(0, 7), n = (r.gross || 0) - (r.vat || 0);
        Object.entries(r.segSplit || {}).forEach(([k, w]) => { if (m === ym) by[k] = (by[k] || 0) + n * w; if (m.slice(0, 4) === ym.slice(0, 4)) ytdBy[k] = (ytdBy[k] || 0) + n * w; }); });
      return `תחומי פעילות ב${x.b.name} (הכנסה לפני מע״מ, החודש / מתחילת השנה): ${segsOf(x.b).map(k => `${k} ${Math.round(by[k] || 0)} / ${Math.round(ytdBy[k] || 0)}`).join('; ')}.`; }),
    c.checkins?.[ym] ? `סיכום החודש שכתבתי: ${c.checkins[ym]}` : '',
  ].filter(Boolean).join('\n');
  const num = (v) => v === '' || v == null ? '' : v;
  const setAcc = (list, i, f) => list.map((x, j) => j === i ? { ...x, ...f } : x);
  const maxBar = Math.max(goal, ...hist.map(h => h.v), 1);
  return (<div className="coach">
    <div className="mg-h" style={{ '--h1': '#2f5d46', '--h2': '#7aa37f' }}><div><h2>🎯 המאמן הפיננסי</h2>
      <div className="sub">{mine.map(b => b.name).join(' + ')} · יעד {fmtRound(goal)} בחודש {c.basis === 'gross' ? '(כולל מע״מ)' : '(לפני מע״מ)'}</div></div>
      <button className="mg-btn hdr-act hdr-rep" style={{ background: '#fff', color: '#2f5d46', fontWeight: 800 }} onClick={() => document.querySelector('[data-tour=coach-ai]')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>🤖 <span>המאמן החכם</span></button></div>
    {pending > 0 && <div className="mg-note" style={{ marginBottom: 12 }}>⏳ טוען את הנתונים של {pending} עסקים…</div>}

    <div data-tour="coach-goal" className="mg-card coach-goal">
      <div className="cg-top"><div><div className="lb">החודש עד היום</div><div className="cg-big">{fmtRound(got)}</div>
        <div className="lb">מתוך {fmtRound(goal)} · {Math.round(pctGoal)}%</div></div>
        <div className="cg-side"><div><span>תחזית לסוף החודש</span><b className={forecast >= goal ? 'in' : 'out'}>{fmtRound(forecast)}</b></div>
          <div><span>חסר ליעד</span><b>{fmtRound(left)}</b></div>
          <div><span>ליום עבודה ({daysLeft} נשארו)</span><b>{fmtRound(daysLeft ? left / daysLeft : left)}</b></div>
          <div><span>רווח החודש</span><b className={cur.profit >= 0 ? 'in' : 'out'}>{fmtRound(cur.profit)}</b></div></div></div>
      <div className="cg-bar"><i style={{ width: pctGoal + '%' }} /><span className="cg-fc" style={{ insetInlineStart: Math.min(100, goal ? forecast / goal * 100 : 0) + '%' }} title="תחזית" /></div>
      <div className="cg-hist" aria-label="12 החודשים האחרונים">{hist.map(h => <div key={h.m} title={`${monthName(h.m)}: ${fmtRound(h.v)}`}>
        <i className={h.v >= goal && goal ? 'hit' : ''} style={{ height: Math.max(2, h.v / maxBar * 100) + '%' }} /><small>{h.m.slice(5)}</small></div>)}
        {goal > 0 && <span className="cg-line" style={{ bottom: `calc(${goal / maxBar * 100}% * .82 + 18px)` }}>יעד</span>}</div>
      <div style={{ ...row, marginTop: 12 }}>
        <Field label="יעד הכנסה חודשי"><input type="number" inputMode="numeric" value={num(c.incomeGoal)} onChange={e => save({ incomeGoal: e.target.value })} /></Field>
        <Field label="המדרגות הבאות"><input value={(c.ladder || []).join(', ')} onChange={e => save({ ladder: e.target.value.split(/[,\s]+/).map(Number).filter(Boolean) })} /></Field>
        <Field label="נמדד"><select value={c.basis} onChange={e => save({ basis: e.target.value })}><option value="net">לפני מע״מ</option><option value="gross">כולל מע״מ</option></select></Field>
        <Field label="ימי עבודה בשבוע"><select value={c.workDays} onChange={e => save({ workDays: Number(e.target.value) })}><option value={5}>5 (א׳–ה׳)</option><option value={6}>6 (א׳–ו׳)</option></select></Field>
      </div>
      <div className="coach-ladder">{(c.ladder || []).map(Number).filter(Boolean).sort((a, b) => a - b).map(x => {
        const hits = hist.filter(h => h.v >= x).length;
        return <span key={x} className={'mg-chip ' + (hits ? 'ok' : x === nextRung ? 'warn' : '')}>{fmtRound(x)} {hits ? `✓ ${hits} חודשים` : x === nextRung ? '← המדרגה הבאה' : ''}</span>; })}</div>
    </div>

    <div data-tour="coach-notes" className="mg-card"><h3 style={{ marginTop: 0 }}>💡 מה המאמן רואה</h3>
      {notes.length ? <ul className="coach-notes">{notes.map((n, i) => <li key={i} className={n.k}>{n.t}</li>)}</ul> : <div className="mg-empty">אין הערות כרגע. הכול בתלם.</div>}</div>

    <SmartCoach summary={summary} flash={flash} partial={pending > 0} />

    <div className="coach-grid">
      <div data-tour="coach-debt" className="mg-card"><h3 style={{ marginTop: 0 }}>🏦 יציאה מהאוברדרפט</h3>
        <p className="coach-p">חשבונות הבנק והחובות: יתרה (מינוס לאוברדרפט), מסגרת וריבית שנתית. מעדכנים מדי פעם מהאפליקציה של הבנק.</p>
        <div className="coach-tw"><table className="coach-tbl accs"><thead><tr><th>חשבון</th><th>יתרה</th><th>מסגרת</th><th>ריבית %</th><th></th></tr></thead><tbody>
          {accs.map((a, i) => <tr key={a.id}>
            <td><input value={a.name} placeholder="בנק / חשבון" onChange={e => save({ accounts: setAcc(accs, i, { name: e.target.value }) })} /></td>
            <td data-l="יתרה"><input type="number" value={num(a.balance)} onChange={e => save({ accounts: setAcc(accs, i, { balance: e.target.value, at: today }) })} /></td>
            <td data-l="מסגרת"><input type="number" value={num(a.limit)} onChange={e => save({ accounts: setAcc(accs, i, { limit: e.target.value }) })} /></td>
            <td data-l="ריבית %"><input type="number" step="0.1" value={num(a.rate)} onChange={e => save({ accounts: setAcc(accs, i, { rate: e.target.value }) })} /></td>
            <td><button className="mg-btn ghost sm" onClick={() => save({ accounts: accs.filter((_, j) => j !== i) })} aria-label="הסר">✕</button></td></tr>)}
          {debts.map((a, i) => <tr key={a.id}>
            <td><input value={a.name} placeholder="הלוואה / חוב" onChange={e => save({ debts: setAcc(debts, i, { name: e.target.value }) })} /></td>
            <td data-l="יתרה לסילוק"><input type="number" value={num(a.balance)} placeholder="יתרה לסילוק" onChange={e => save({ debts: setAcc(debts, i, { balance: e.target.value }) })} /></td>
            <td data-l="החזר חודשי"><input type="number" value={num(a.payment)} placeholder="החזר חודשי" onChange={e => save({ debts: setAcc(debts, i, { payment: e.target.value }) })} /></td>
            <td data-l="ריבית %"><input type="number" step="0.1" value={num(a.rate)} onChange={e => save({ debts: setAcc(debts, i, { rate: e.target.value }) })} /></td>
            <td><button className="mg-btn ghost sm" onClick={() => save({ debts: debts.filter((_, j) => j !== i) })} aria-label="הסר">✕</button></td></tr>)}
        </tbody></table></div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '8px 0' }}>
          <button className="mg-btn ghost sm" onClick={() => save({ accounts: [...accs, { id: uid('acc'), name: '', balance: '', limit: '', rate: '' }] })}>＋ חשבון בנק</button>
          <button className="mg-btn ghost sm" onClick={() => save({ debts: [...debts, { id: uid('debt'), name: '', balance: '', payment: '', rate: '' }] })}>＋ הלוואה / חוב</button></div>
        {owed > 0 ? <div className="coach-sum">
          <div><span>סה״כ חוב</span><b className="out">{fmtRound(owed)}</b></div>
          <div><span>ריבית בחודש</span><b className="out">{fmtRound(interest)}</b></div>
          <div><span>רווח ממוצע (3 חודשים) אחרי מס</span><b>{fmtRound(free)}</b></div></div> : <div className="mg-empty">עוד לא הוזנו חשבונות במינוס או חובות.</div>}
        {owed > 0 && <div style={{ ...row, marginTop: 8 }}>
          <Field label="לצאת עד חודש"><input type="month" value={c.payoffBy} onChange={e => save({ payoffBy: e.target.value })} /></Field>
          <Field label="או: כמה אפשר להחזיר בחודש"><input type="number" value={num(c.payExtra)} onChange={e => save({ payExtra: e.target.value })} /></Field></div>}
        {owed > 0 && (needPay > 0 || atExtra != null) && <div className="mg-note" style={{ marginTop: 8 }}>
          {needPay > 0 && <div>כדי לצאת עד {monthName(c.payoffBy)}: <b>{fmtRound(needPay)} בחודש</b> ({byDate} חודשים){free > 0 ? (needPay <= free ? ' · זה בתוך הרווח הממוצע ✓' : ` · זה ${fmtRound(needPay - free)} מעל הרווח הממוצע, אז צריך להגדיל הכנסה או לקצץ`) : ''}.</div>}
          {atExtra != null && <div>בהחזר של {fmtRound(extra)} בחודש: {atExtra === Infinity ? 'לא מכסה את הריבית; החוב לא יירד.' : <><b>{atExtra} חודשים</b>, עד {monthName(addMonths(ym, atExtra - 1))}.</>}</div>}
        </div>}
      </div>

      <div data-tour="coach-reserve" className="mg-card"><h3 style={{ marginTop: 0 }}>🛡 להפריש החודש</h3>
        <p className="coach-p">כסף שלא שלך: מס הכנסה וביטוח לאומי לפי קצב השנה, ומע״מ של החודש. מעבירים לחשבון נפרד ומסמנים כאן.</p>
        <div className="coach-sum">
          <div><span>מס הכנסה + ביטוח לאומי</span><b>{fmtRound(taxMonthly)}</b></div>
          <div><span>מע״מ החודש</span><b>{fmtRound(vatMonth)}</b></div>
          <div><span>סה״כ להפריש</span><b className="out">{fmtRound(reserveNeed)}</b></div></div>
        <div style={{ ...row, marginTop: 8 }}><Field label={`הופרש ב${monthName(ym)}`}><input type="number" value={num(c.reserved?.[ym])} onChange={e => save({ reserved: { ...(c.reserved || {}), [ym]: e.target.value } })} /></Field>
          <span className={'mg-chip ' + (reserved >= reserveNeed && reserveNeed ? 'ok' : 'warn')} style={{ alignSelf: 'center' }}>{reserved >= reserveNeed && reserveNeed ? '✓ הופרש' : `חסר ${fmtRound(Math.max(0, reserveNeed - reserved))}`}</span></div>
        <div style={{ fontSize: 12.5, color: 'var(--muted)', marginTop: 6 }}>לפי רווח של {fmtRound(ytd)} מתחילת השנה, בקצב שנתי של {fmtRound(ytd / share)} (שיעור מס כולל {Math.round(tf.rate * 100)}%).</div>
      </div>
    </div>

    <div data-tour="coach-caps" className="mg-card"><h3 style={{ marginTop: 0 }}>✂ תקרות הוצאה</h3>
      <p className="coach-p">כל קטגוריה: מה יצא החודש, הממוצע בשלושת החודשים הקודמים, ותקרה שקובעים יחד. מה שעובר תקרה מופיע אצל המאמן ובדוחות.</p>
      <div className="coach-tw"><table className="coach-tbl caps"><thead><tr><th>קטגוריה</th><th>החודש</th><th>ממוצע</th><th>תקרה</th><th></th></tr></thead><tbody>
        {catRows.map(r => { const p = r.cap ? Math.min(100, r.now / r.cap * 100) : 0; return <tr key={r.k}>
          <td className="c-name">{r.k}</td><td className={'c-now' + (r.cap && r.now > r.cap ? ' out' : '')} data-l="החודש">{fmtRound(r.now)}</td><td className="c-avg" data-l="ממוצע">{fmtRound(r.avg)}</td>
          <td className="c-cap"><input type="number" inputMode="numeric" aria-label={'תקרה ל' + r.k} placeholder="ללא תקרה" value={num(c.caps?.[r.k])} onChange={e => save({ caps: { ...(c.caps || {}), [r.k]: e.target.value } })} /></td>
          <td className="capbar" style={{ width: '28%' }}>{r.cap ? <div className="cap-bar"><i className={r.now > r.cap ? 'over' : ''} style={{ width: p + '%' }} /></div> : null}</td></tr>; })}
        {!catRows.length && <tr><td colSpan={5}><div className="mg-empty">עוד אין הוצאות בשלושת החודשים האחרונים.</div></td></tr>}
      </tbody></table></div>
      {recurring.length > 0 && <details style={{ marginTop: 10 }}><summary><b>הוצאות קבועות: {fmtRound(recTotal)} בחודש</b> · לעבור עליהן ולסמן מה לבטל או להוריד</summary>
        <ul className="coach-rec">{[...recurring].sort((a, b) => recAmt(b) - recAmt(a)).map(r => <li key={r.book + r.id}>
          <span>{r.name || r.desc}{r.share && Number(r.share) !== 100 ? ` (${r.share}% לעסק)` : ''}{r.estimate ? ' · הערכה' : ''} · <small>{r.book}</small></span><b>{fmtRound(recAmt(r))}</b></li>)}</ul></details>}
    </div>

    <div data-tour="coach-checkin" className="mg-card"><h3 style={{ marginTop: 0 }}>📝 פגישת החודש</h3>
      <p className="coach-p">מה עבד, מה לא, ומה עושים החודש. כמה שורות בכל תחילת חודש.</p>
      <textarea rows={4} style={{ width: '100%' }} value={c.checkins?.[ym] || ''} placeholder={'לדוגמה: לשלוח הודעה ל-10 לקוחות שלא חזרו · לבטל מנוי X · להעלות מחיר טיפול ל-…'}
        onChange={e => save({ checkins: { ...(c.checkins || {}), [ym]: e.target.value } })} />
      {Object.entries(c.checkins || {}).filter(([m, t]) => m !== ym && t).sort((a, b) => b[0].localeCompare(a[0])).slice(0, 6).map(([m, t]) =>
        <details key={m} style={{ marginTop: 6 }}><summary>{monthName(m)}</summary><div style={{ whiteSpace: 'pre-wrap', fontSize: 14 }}>{t}</div></details>)}
    </div>
    <div style={{ fontSize: 12.5, color: 'var(--muted)', margin: '4px 2px 20px' }}>המאמן עוזר לנהל את העסק: יעדים, הוצאות, הפרשות ותזרים. הוא לא ייעוץ השקעות, ובהחלטות על הלוואות כדאי לבדוק גם עם הבנק או רואה החשבון.</div>
  </div>);
}

export function AllView({ books, datas, loading, onOpen, onStoreLogin }) {
  const [mode, setMode] = useState('month');
  const [month, setMonth] = useState(thisMonth());
  const y = month.slice(0, 4);
  const [from, to] = mode === 'month' ? [month, month]
    : mode === 'bi' ? [biStart(month), addMonths(biStart(month), 1)]
    : mode === 'ytd' ? [y + '-01', month] : [y + '-01', y + '-12'];
  const label = from === to ? monthName(from) : `${monthName(from)}–${monthName(to)}`;

  const rows = books.map(b => {
    const d = datas[b.id];
    /* Until its history is in, a business's totals would be too low: it waits. */
    if (!d || d.histPending) return { b, pending: true, loadingHist: !!d };
    const L = buildLedger(b, d);
    return { b, d, L, t: totals(L, from, to), a: alertsOf(d, L) };
  });
  const ready = rows.filter(r => !r.pending);
  const sum = (k) => ready.reduce((a, r) => a + r.t[k], 0);

  /* VAT is reported per dealer: businesses under one tax id file one return. */
  const vatGroups = {};
  ready.filter(r => r.L.rate > 0).forEach(r => {
    const k = String(r.b.taxId || '').trim() || 'book:' + r.b.id;
    const g = vatGroups[k] = vatGroups[k] || { taxId: r.b.taxId, names: [], incVat: 0, expVat: 0 };
    g.names.push(r.b.name); g.incVat += r.t.incVat; g.expVat += r.t.expVat;
  });

  const months = Array.from({ length: 12 }, (_, i) => addMonths(thisMonth(), i - 11));
  const series = months.map(m => ({ m, parts: ready.map(r => ({ b: r.b, v: totals(r.L, m, m) })) }));
  const top = Math.max(1, ...series.map(s => Math.max(s.parts.reduce((a, p) => a + p.v.incNet, 0), s.parts.reduce((a, p) => a + p.v.expNet, 0))));

  const alerts = ready.flatMap(r => {
    const out = [];
    if (r.d.storeLogin) out.push({ r, t: 'מקושר לחנות, אבל עוד לא התחברת אליה במכשיר הזה.', login: true });
    if (r.d.storeErr) out.push({ r, t: r.d.storeErr, bad: true });
    if (r.d.errors?.length) out.push({ r, t: 'חלק מהנתונים לא נטענו. בדוק את חוקי ה-Firestore.', bad: true });
    if (r.a.noDocOrders) out.push({ r, t: `${r.a.noDocOrders} הזמנות ששולמו בלי חשבונית`, tab: 'income' });
    if (r.a.unmatched) out.push({ r, t: `${r.a.unmatched} שורות בנק לא מותאמות`, tab: 'bank' });
    if (r.a.noDocExp) out.push({ r, t: `${r.a.noDocExp} הוצאות בלי מספר חשבונית`, tab: 'expenses' });
    if (r.a.review) out.push({ r, t: `${r.a.review} רשומות מיובאות לבדיקה`, tab: 'income' });
    return out;
  });

  /* A total: with one business, straight to its screen; with several, to the table, where each number opens its business. */
  const goStat = (tab) => {
    const live = ready.filter(r => !r.b.mergedInto);
    if (live.length === 1) return onOpen(live[0].b.id, tab);
    const t = document.querySelector('.all-tbl'); t?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    t?.classList.add('flash'); setTimeout(() => t?.classList.remove('flash'), 1200);
  };
  return (
    <>
      <div className="mg-h" style={{ '--h1': '#8a6331', '--h2': '#c4a36e' }}>
        <div><h2>כל העסקים</h2><div className="sub">{label} · {books.length} עסקים</div></div>
      </div>

      <div data-tour="all-period" style={{ ...row, marginBottom: 14 }}>
        <Field label="תקופה"><select value={mode} onChange={e => setMode(e.target.value)}>
          <option value="month">חודש</option><option value="bi">תקופת מע״מ (חודשיים)</option>
          <option value="ytd">מתחילת השנה</option><option value="year">שנה מלאה</option></select></Field>
        <Field label={mode === 'year' || mode === 'ytd' ? 'עד חודש' : 'חודש'}>
          <input type="month" value={month} onChange={e => e.target.value && setMonth(e.target.value)} /></Field>
        <button className="mg-btn ghost sm keep" onClick={() => downloadCSV(`all-${from}_${to}.csv`, [
          ['עסק', 'הכנסות לפני מע״מ', 'הוצאות לפני מע״מ', 'רווח', 'מע״מ עסקאות', 'מע״מ תשומות'],
          ...ready.map(r => [r.b.name, r2(r.t.incNet), r2(r.t.expNet), r2(r.t.profit), r2(r.t.incVat), r2(r.t.expVat)]),
          ['סה״כ', r2(sum('incNet')), r2(sum('expNet')), r2(sum('profit')), r2(sum('incVat')), r2(sum('expVat'))]
        ])}>⬇ ייצוא</button>
      </div>

      <div data-tour="all-stats" className="mg-stats all-stats" style={{ marginBottom: 16 }}>
        <div className="mg-stat go" onClick={() => goStat('income')}><div className="lb">הכנסות (לפני מע״מ)</div><div className="vl">{fmt(sum('incNet'))}</div><div className="dl">כל העסקים · {label}</div></div>
        <div className="mg-stat go" onClick={() => goStat('expenses')}><div className="lb">הוצאות (לפני מע״מ)</div><div className="vl">{fmt(sum('expNet'))}</div></div>
        <div className="mg-stat go" onClick={() => goStat('pnl')}><div className="lb">רווח</div><div className="vl" style={sum('profit') < 0 ? { color: 'var(--bad)' } : undefined}>{fmt(sum('profit'))}</div></div>
        <div className="mg-stat go" onClick={() => goStat('vat')}><div className="lb">מע״מ נטו</div><div className="vl">{fmt(sum('vatDue'))}</div><div className="dl">{sum('vatDue') >= 0 ? 'לתשלום' : 'להחזר'}</div></div>
      </div>

      <div data-tour="all-table" className="mg-tblwrap all-tbl" style={{ marginBottom: 16 }}><table className="mg-tbl">
        <thead><tr><th>עסק</th><th>סוג</th><th>הכנסות</th><th>הוצאות</th><th>רווח</th><th>מע״מ</th><th></th></tr></thead>
        <tbody>
          {rows.map(r => (
            <tr key={r.b.id}>
              <td className="go" onClick={() => onOpen(r.b.id, 'dash')}><span className="dot" style={{ background: r.b.color, display: 'inline-block', marginInlineEnd: 8 }} /><b>{r.b.name}</b></td>
              <td><span className="mg-chip">{KINDS[r.b.kind] || 'אחר'}</span> <span className="mg-chip">{DEALERS[r.b.dealerType]}</span></td>
              {r.pending
                ? <td colSpan={4} style={{ color: 'var(--muted)' }}>{loading[r.b.id] || r.loadingHist ? 'טוען…' : '—'}</td>
                /* Every number opens the business on the screen behind it. */
                : <><td className="go" title="להכנסות של העסק" onClick={() => onOpen(r.b.id, 'income')}>{fmt(r.t.incNet)}</td>
                    <td className="go" title="להוצאות של העסק" onClick={() => onOpen(r.b.id, 'expenses')}>{fmt(r.t.expNet)}</td>
                    <td className="go" title="לרווח והפסד" onClick={() => onOpen(r.b.id, 'pnl')} style={{ color: r.t.profit < 0 ? 'var(--bad)' : undefined, fontWeight: 700 }}>{fmt(r.t.profit)}</td>
                    <td className="go" title="למע״מ" onClick={() => onOpen(r.b.id, 'vat')}>{r.L.rate > 0 ? fmt(r.t.vatDue) : 'פטור'}</td></>}
              <td><button className="mg-btn ghost sm" onClick={() => onOpen(r.b.id)}>פתח</button></td>
            </tr>
          ))}
        </tbody>
        <tfoot><tr><td colSpan={2}>סה״כ</td><td>{fmt(sum('incNet'))}</td><td>{fmt(sum('expNet'))}</td><td>{fmt(sum('profit'))}</td><td>{fmt(sum('vatDue'))}</td><td></td></tr></tfoot>
      </table></div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(min(320px,100%),1fr))', gap: 16, marginBottom: 16 }}>
        <div data-tour="all-vat" className="mg-card">
          <h3 style={{ marginTop: 0 }}>מע״מ לפי עוסק · {label}</h3>
          {Object.values(vatGroups).map((g, i) => (
            <div key={i} style={{ padding: '10px 0', borderBottom: '1px solid #f0ebe0' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 700 }}>
                <span>{g.taxId ? <span dir="ltr">{g.taxId}</span> : 'ללא ע.מ.'}</span>
                <span dir="ltr">{fmt(g.incVat - g.expVat)}</span></div>
              <div style={{ fontSize: 13, color: 'var(--muted)' }}>{g.names.join(' + ')} · עסקאות {fmt(g.incVat)} · תשומות {fmt(g.expVat)}</div>
            </div>
          ))}
          {!Object.keys(vatGroups).length && <div className="mg-empty">כל העסקים מוגדרים כפטורים.</div>}
          {Object.values(vatGroups).some(g => !g.taxId) && (
            <div className="mg-note warn" style={{ marginTop: 10 }}>לעסקים בלי ע.מ. בהגדרות אי אפשר לדעת אם הם מדווחים יחד. כדאי למלא.</div>
          )}
        </div>
        <div data-tour="all-alerts" className="mg-card">
          <h3 style={{ marginTop: 0 }}>מה דורש טיפול</h3>
          {alerts.map((x, i) => (
            <div key={i} className={'mg-note' + (x.bad ? ' bad' : ' warn')} style={{ marginBottom: 8 }}>
              <b>{x.r.b.name}:</b> {x.t}{' '}
              {x.login ? <button className="mg-linkish" onClick={onStoreLogin}>התחבר לחנות</button>
                       : <button className="mg-linkish" onClick={() => onOpen(x.r.b.id, x.tab)}>פתח</button>}</div>
          ))}
          {!alerts.length && <div className="mg-empty">הכול מסודר.</div>}
        </div>
      </div>

      <div data-tour="all-chart" className="mg-card">
        <h3 style={{ marginTop: 0 }}>12 חודשים · הכנסות לפי עסק (ימין) מול הוצאות (שמאל)</h3>
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 6, height: 190, padding: '8px 0' }}>
          {series.map(s => (
            <div key={s.m} style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, height: '100%' }}>
              <div style={{ flex: 1, display: 'flex', alignItems: 'flex-end', gap: 2, width: '100%', justifyContent: 'center' }}>
                <div style={{ width: '42%', display: 'flex', flexDirection: 'column-reverse', height: '100%' }}>
                  {s.parts.map(p => <div key={p.b.id} title={`${p.b.name} · ${fmt(p.v.incNet)}`}
                    style={{ height: `${Math.max(0, p.v.incNet) / top * 100}%`, background: p.b.color }} />)}
                </div>
                <div style={{ width: '30%', display: 'flex', flexDirection: 'column-reverse', height: '100%' }}>
                  <div title={`הוצאות · ${fmt(s.parts.reduce((a, p) => a + p.v.expNet, 0))}`}
                       style={{ height: `${s.parts.reduce((a, p) => a + p.v.expNet, 0) / top * 100}%`, background: '#d8cfbd', borderRadius: '3px 3px 0 0' }} />
                </div>
              </div>
              <div className="mlab">{monthName(s.m)}</div>
            </div>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', fontSize: 13, color: 'var(--muted)' }}>
          {books.map(b => <span key={b.id}><span style={{ color: b.color }}>■</span> {b.name}</span>)}
          <span><span style={{ color: '#d8cfbd' }}>■</span> הוצאות (כל העסקים)</span>
        </div>
      </div>
    </>
  );
}
