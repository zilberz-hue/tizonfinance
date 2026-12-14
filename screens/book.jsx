/* Tizon Finance · book (split from App.jsx; see core.jsx for what is shared) */
import React, { useState, useEffect, useMemo, useRef } from 'react';
import { BankTab, CardReconCard, CollectTab } from './bank.jsx';
import { Box, COLS, DB, DEALERS, DOC_TYPES, Field, INC_CATS, MONTHS_HE_FULL, MergeBox, PAY_METHODS, REP_KINDS, REP_SEEN, ROLES, SegField, SegSettings, SegmentsTab, TAX_PROFILE_KEY, ViewSwitch, addDaysIso, addMonths, alertsOf, allowedTypes, biStart, bookCol, buildLedger, clean, cloud, custCol, d10, dbErr, digitsOf, docSeries, docTitle, dowOf, downloadCSV, dueOf, fmt, fmtRound, fnCall, grid, heDate, ilHour, isCompanyId, isPaidOrder, logAct, lsGet, lsSet, monthEndIso, monthLabel, monthName, nameToks, needsAlloc, normName, pct, periodLabel, quotaMsg, r2, rateOf, row, segOn, segsOf, thisMonth, todayIso, totals, uid, vatOf, withTimeout } from '../core.jsx';
import { pullTimes } from '../netlify/icount-core.mjs';
import { CustSearch, CustomersTab, ICountLive, icountPull, icountSave, planCustomers, saveCustomers } from './customers.jsx';
import { DocsTab, itaPayload, stampOf } from './docs.jsx';
import { ExpenseForm, ExpenseList, GmailSetup, InboxCard, RecurringCard, SupplierForm, SupplierList, inboxCall, inboxOpen, matchSupplier, recExpense, recurringDue, showBlob } from './expenses.jsx';
import { ItemsTab, LedgerTab, PayCard, PayForm, PayList } from './ledgers.jsx';
import { CertUpload, ItaCard } from './shell.jsx';
import { AuthPayTab, ImportTab, PnlTab, TaxForecast, VatTab, authReport, lastPeriod } from './tax.jsx';
import { ExportTab, TaxTab } from '../lazy.jsx';

/* ================================================================ one book */
/* The round button in the corner, as in iCount: a new document, a payment
   page or an expense, from any tab, in one or two taps. */
export function QuickFab({ book, canPay, canExpense, onDoc, onPay, onExpense }) {
  const [open, setOpen] = useState(false);
  /* A credit note is issued from the invoice it credits, not from here. */
  const types = allowedTypes(book).filter(t => t !== '330');
  if (!types.length) return null;
  const go = (f) => { setOpen(false); f(); };
  useEffect(() => { if (!open) return; const k = (e) => { if (e.key === 'Escape') setOpen(false); }; window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k); }, [open]);
  return (
    <>
      {open && <div className="fab-back" onClick={() => setOpen(false)} />}
      <div className={'fab' + (open ? ' open' : '')} data-tour="fab">
        {open && <div className="fab-menu" role="menu">
          {types.map(t => <button key={t} role="menuitem" className={'fab-item' + (t === types[0] ? ' main' : '')} onClick={() => go(() => onDoc(t))}>🧾 {DOC_TYPES[t].label}</button>)}
          {canPay && <button role="menuitem" className="fab-item" onClick={() => go(onPay)}>💳 דף סליקה</button>}
          {canExpense && <button role="menuitem" className="fab-item" onClick={() => go(onExpense)}>＋ הוצאה</button>}
        </div>}
        <button className="fab-btn" aria-label={open ? 'סגור' : 'מסמך חדש'} aria-expanded={open}
                onClick={() => open ? setOpen(false) : setOpen(true)}>{open ? '×' : '＋'}</button>
      </div>
    </>
  );
}

/* ============================================================ business settings */
/* Everything a business is set up with, in one place: what is ready (✓),
   what is missing, and the button that sets it up right there. */
export function SetRow({ icon, title, ok, status, children, onOpen, open, hidden }) {
  if (hidden) return null;
  return (
    <div className="mg-card bset-row" style={{ padding: 14 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, cursor: 'pointer' }} onClick={onOpen}>
        <span style={{ fontSize: 24, width: 32, textAlign: 'center' }}>{icon}</span>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 800, fontSize: 17 }}>{title}</div>
          <div style={{ fontSize: 13.5, color: 'var(--muted)' }}>{status}</div>
        </div>
        <span className={'mg-chip ' + (ok === true ? 'ok' : ok === false ? 'warn' : '')}>{ok === true ? '✓ מוגדר' : ok === false ? 'לא מוגדר' : '—'}</span>
        <span style={{ fontSize: 18, color: 'var(--muted)' }}>{open ? '▴' : '▾'}</span>
      </div>
      {open && <div style={{ marginTop: 12, borderTop: '1px solid var(--line)', paddingTop: 12 }}>{children}</div>}
    </div>
  );
}

/* n periods back (0 = the current one, so far). */
export function repPeriod(kind, n) {
  const today = todayIso();
  if (kind === 'daily') {
    const d = addDaysIso(today, -n);
    return { kind, key: 'd:' + d, from: d, to: d, title: n === 0 ? `היום · ${heDate(d)}` : n === 1 ? `אתמול · ${heDate(d)}` : heDate(d),
             cmp: { label: 'יום קודם', from: addDaysIso(d, -1), to: addDaysIso(d, -1) },
             ctx: { label: `${monthLabel(d.slice(0, 7))} עד ${heDate(d)}`, from: d.slice(0, 7) + '-01', to: d } };
  }
  if (kind === 'weekly') {
    const end0 = addDaysIso(today, 6 - dowOf(today));                  // the Saturday that closes this week (Sunday to Saturday)
    const to = addDaysIso(end0, -7 * n), from = addDaysIso(to, -6);
    return { kind, key: 'w:' + to, from, to, title: `${n === 0 ? 'השבוע · ' : ''}${heDate(from)} – ${heDate(to)}`,
             cmp: { label: 'שבוע קודם', from: addDaysIso(from, -7), to: addDaysIso(to, -7) },
             ctx: { label: `${monthLabel(to.slice(0, 7))} עד ${heDate(to)}`, from: to.slice(0, 7) + '-01', to } };
  }
  const m = addMonths(thisMonth(), -n), pm = addMonths(m, -1);
  return { kind: 'monthly', key: 'm:' + m, from: m + '-01', to: monthEndIso(m), title: `${monthLabel(m)}${n === 0 ? ' · עד היום' : ''}`,
           cmp: { label: monthLabel(pm), from: pm + '-01', to: monthEndIso(pm) },
           ctx: { label: `שנת ${m.slice(0, 4)} עד ${n === 0 ? 'היום' : 'סוף ' + MONTHS_HE_FULL[Number(m.slice(5, 7)) - 1]}`, from: m.slice(0, 4) + '-01-01', to: monthEndIso(m) } };
}

export function repSummary(ledger, from, to) {
  const inR = (d) => { const x = String(d || '').slice(0, 10); return x >= from && x <= to; };
  const inc = ledger.income.filter(i => inR(i.date)), exp = ledger.outgo.filter(e => inR(e.date));
  const s = (l, k) => r2(l.reduce((a, x) => a + (Number(x[k]) || 0), 0));
  const who = (i) => i.customer || String(i.desc || '').split(' · ').slice(-1)[0] || i.cat || '—';
  const top = (l, f, n) => { const m = {}; l.forEach(x => { const k = f(x) || '—'; m[k] = (m[k] || 0) + (Number(x.gross) || 0); });
    return Object.entries(m).map(([k, v]) => [k, r2(v)]).filter(([, v]) => Math.abs(v) > 0.004).sort((a, b) => b[1] - a[1]).slice(0, n); };
  const ig = s(inc, 'gross'), iv = s(inc, 'vat'), eg = s(exp, 'gross'), ev = s(exp, 'vat');
  return { inc: { gross: ig, vat: iv, net: r2(ig - iv), count: inc.length }, exp: { gross: eg, vat: ev, net: r2(eg - ev), count: exp.length, est: exp.filter(e => e.estimate).length },
           profit: r2((ig - iv) - (eg - ev)), vatDue: r2(iv - ev), topCust: top(inc, who, 6), byCat: top(exp, e => e.cat || 'אחר', 6) };
}

/* Which report to show by itself now, if any: the month in its first week,
   the week on Sunday and Monday, the day in the evening (or yesterday's,
   the next morning). Each once. */
export function repDue(book, ledger) {
  const cfg = { hour: 20, ...(book.reports || {}) };
  if (cfg.popup === false) return null;
  const seen = (lsGet(REP_SEEN, {}) || {})[book.id] || {};
  const today = todayIso(), h = ilHour(), dow = dowOf(today), day = Number(today.slice(8, 10));
  const busy = (p) => { const r = repSummary(ledger, p.from, p.to); return r.inc.count + r.exp.count > 0; };
  const cands = [];
  if (cfg.monthly !== false && day <= 7) cands.push(['monthly', 1]);
  if (cfg.weekly !== false && (dow === 0 || dow === 1)) cands.push(['weekly', 1]);
  if (cfg.daily !== false && h >= (Number(cfg.hour) || 20)) cands.push(['daily', 0]);
  if (cfg.daily !== false && h < 12) cands.push(['daily', 1]);
  /* One pop-up at a time: the biggest report due opens, and the others due with
     it count as seen (their tabs are right there in the same window). */
  const due = cands.map(([k, n]) => ({ kind: k, n, p: repPeriod(k, n) })).filter(x => !seen[x.p.key] && busy(x.p));
  if (!due.length) return null;
  due.slice(1).forEach(x => repMarkSeen(book.id, x.p.key));
  return { kind: due[0].kind, n: due[0].n };
}

export function repMarkSeen(bookId, key) {
  const all = lsGet(REP_SEEN, {}) || {}; const mine = { ...(all[bookId] || {}), [key]: new Date().toISOString().slice(0, 10) };
  /* Only the last few dozen are worth keeping. */
  all[bookId] = Object.fromEntries(Object.entries(mine).sort((a, b) => b[1].localeCompare(a[1])).slice(0, 60));
  try { lsSet(REP_SEEN, all); } catch { /* ignore */ }
}

export function Delta({ a, b, bad }) {
  const p = pct(a, b); if (p === null || !p) return null;
  const good = bad ? p < 0 : p > 0;
  return <span className={'rep-d ' + (good ? 'up' : 'down')}>{p > 0 ? '▲' : '▼'}{Math.abs(p)}%</span>;
}

export function ReportModal({ book, ledger, start, onClose, icAt }) {
  const [kind, setKind] = useState(start?.kind || 'daily');
  const [n, setN] = useState(start?.n ?? 0);
  const p = repPeriod(kind, n);
  const s = useMemo(() => repSummary(ledger, p.from, p.to), [ledger, p.from, p.to]);
  const c = useMemo(() => repSummary(ledger, p.cmp.from, p.cmp.to), [ledger, p.cmp.from, p.cmp.to]);
  const x = useMemo(() => repSummary(ledger, p.ctx.from, p.ctx.to), [ledger, p.ctx.from, p.ctx.to]);
  useEffect(() => { repMarkSeen(book.id, p.key); }, [book.id, p.key]);
  const exempt = rateOf(book) === 0;
  const list = (l, empty) => l.length ? <table className="rep-list"><tbody>{l.map(([k, v]) => <tr key={k}><td>{k}</td><td dir="ltr">{fmtRound(v)}</td></tr>)}</tbody></table>
    : <div className="rep-empty">{empty}</div>;
  const bar = Math.max(s.inc.gross, s.exp.gross, 1);
  return (
    <Box title={`📊 דוח ${REP_KINDS.find(k => k[0] === kind)[1]} · ${book.name}`} onClose={onClose} wide
         footer={<button className="mg-btn" onClick={onClose}>סגור</button>}>
      <div data-tour="rep-kinds" className="seg" style={{ marginBottom: 10 }}>
        {REP_KINDS.map(([k, l]) => <button key={k} className={kind === k ? 'on' : ''} onClick={() => { setKind(k); setN(0); }}>{l}</button>)}</div>
      <div className="rep-nav">
        <button className="mg-btn ghost sm" onClick={() => setN(n + 1)} aria-label="תקופה קודמת">→ קודם</button>
        <b>{p.title}</b>
        <button className="mg-btn ghost sm" disabled={n <= 0} onClick={() => setN(n - 1)} aria-label="תקופה הבאה">הבא ←</button></div>
      <div className="rep-tiles">
        <div className="rep-tile"><div className="lb">הכנסות</div><div className="vl in">{fmtRound(s.inc.gross)}</div><div className="sm">{s.inc.count} תנועות <Delta a={s.inc.gross} b={c.inc.gross} /></div></div>
        <div className="rep-tile"><div className="lb">הוצאות</div><div className="vl out">{fmtRound(s.exp.gross)}</div><div className="sm">{s.exp.count} תנועות{s.exp.est ? ` · ${s.exp.est} בהערכה` : ''} <Delta a={s.exp.gross} b={c.exp.gross} bad /></div></div>
        <div className="rep-tile"><div className="lb">רווח (לפני מע״מ)</div><div className={'vl ' + (s.profit >= 0 ? 'in' : 'out')}>{fmtRound(s.profit)}</div><div className="sm">{exempt ? 'עוסק פטור' : `מע״מ נטו ${fmtRound(s.vatDue)}`}</div></div>
      </div>
      <div className="rep-bars" aria-hidden="true">
        <div><span>הכנסות</span><i className="in" style={{ width: `${Math.max(0, s.inc.gross) / bar * 100}%` }} /></div>
        <div><span>הוצאות</span><i className="out" style={{ width: `${Math.max(0, s.exp.gross) / bar * 100}%` }} /></div></div>
      <div className="rep-cmp">{p.cmp.label}: הכנסות {fmtRound(c.inc.gross)} · הוצאות {fmtRound(c.exp.gross)} · רווח {fmtRound(c.profit)}</div>
      <div className="rep-ctx"><b>{p.ctx.label}:</b> הכנסות {fmtRound(x.inc.gross)} · הוצאות {fmtRound(x.exp.gross)} · <b>רווח {fmtRound(x.profit)}</b>{exempt ? '' : ` · מע״מ לתשלום ${fmtRound(x.vatDue)}`}</div>
      <div className="rep-cols">
        <div><h4>מאיפה הגיעו ההכנסות</h4>{list(s.topCust, 'אין הכנסות בתקופה')}</div>
        <div><h4>על מה הלך הכסף</h4>{list(s.byCat, 'אין הוצאות בתקופה')}</div></div>
      <div className="rep-foot">{icAt ? `מסמכי iCount עודכנו ב-${new Date(icAt).toLocaleString('he-IL', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}. ` : ''}סכומים כולל מע״מ; הרווח לפני מע״מ. {book.reports?.email === false ? '' : 'אותו דוח נשלח גם במייל (הגדרות העסק ← דוחות).'}</div>
    </Box>
  );
}

/* The settings: which reports, at what hour, to whom, and pop-ups. */
export function ReportSettings({ book, owner, flash, server }) {
  const [r, setR] = useState(() => ({ daily: true, weekly: true, monthly: true, hour: 20, popup: true, to: book.owners?.[0] || '', ...(book.reports || {}) }));
  const [busy, setBusy] = useState('');
  const save = async (patch) => {
    const n = { ...r, ...patch }; setR(n);
    try { await DB.patch('books', book.id, { reports: clean(n) }); book.reports = n; } catch (e) { flash('השמירה נכשלה · ' + dbErr(e)); }
  };
  const test = async (kind) => {
    setBusy(kind);
    try {
      const idToken = await cloud.auth.currentUser.getIdToken();
      const res = await fetch('/.netlify/functions/books-report-now', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ idToken, kind }) });
      const j = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(j.error === 'no-mail' ? 'שליחת מייל לא מוגדרת בשרת (SMTP)' : j.error === 'no-service-account' ? 'חסר מפתח שירות של Firebase בשרת' : j.error || 'HTTP ' + res.status);
      flash(j.sent ? `הדוח נשלח ל-${j.to}` : 'אין עסקים עם דוחות לכתובת הזו');
    } catch (e) { flash('השליחה נכשלה · ' + e.message); }
    setBusy('');
  };
  const ck = (k, l) => <label key={k} style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 15 }}>
    <input type="checkbox" style={{ width: 'auto' }} disabled={!owner} checked={r[k] !== false} onChange={e => save({ [k]: e.target.checked })} /> {l}</label>;
  return (<div style={{ display: 'grid', gap: 10 }}>
    <div style={{ display: 'grid', gap: 6 }}>
      {ck('daily', 'דוח יומי בערב: הכנסות והוצאות של היום, והחודש עד היום')}
      {ck('weekly', 'דוח שבועי ביום ראשון בבוקר: השבוע שעבר, ראשון עד שבת, מול השבוע שלפניו')}
      {ck('monthly', 'דוח חודשי ב-1 לחודש: החודש שעבר, מול החודש שלפניו והשנה עד עכשיו')}
      {ck('popup', 'להציג את הדוח גם כחלון קופץ כשנכנסים למערכת')}
    </div>
    <div style={row}>
      <Field label="שעת הדוח היומי"><select disabled={!owner} value={r.hour} onChange={e => save({ hour: Number(e.target.value) })}>
        {[17, 18, 19, 20, 21, 22, 23].map(h => <option key={h} value={h}>{h}:00</option>)}</select></Field>
      <Field label="לשלוח אל"><input dir="ltr" type="email" disabled={!owner} value={r.to} onChange={e => setR({ ...r, to: e.target.value })} onBlur={() => save({ to: r.to.trim().toLowerCase() })} /></Field>
    </div>
    {cloud && server && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
      <span style={{ fontSize: 14, color: 'var(--muted)' }}>שלח לי עכשיו לבדיקה:</span>
      {REP_KINDS.map(([k, l]) => <button key={k} className="mg-btn ghost sm" disabled={!!busy} onClick={() => test(k)}>{busy === k ? 'שולח…' : '✉ ' + l}</button>)}</div>}
    {server && !server.mail && <div className="mg-note warn">שליחת מייל עוד לא מוגדרת בשרת (SMTP), אז בינתיים הדוחות מופיעים רק כחלון קופץ.</div>}
    <div style={{ fontSize: 13, color: 'var(--muted)' }}>עסקים עם אותה כתובת מקבלים מייל אחד משותף. יום בלי שום תנועה לא נשלח.</div>
  </div>);
}

export function BookSettings({ book, data, cols, flash, server, user, payOk, role, onEditBook, onStoreLogin, onGo, onGlobal, onServer, onReload, onLog, siblings = [], onMerge }) {
  const [open, setOpen] = useState(() => { try { return sessionStorage.getItem('tzbooks_bset') || ''; } catch { return ''; } });
  const tog = (k) => { const n = open === k ? '' : k; setOpen(n); try { sessionStorage.setItem('tzbooks_bset', n); } catch {} };
  const [inbox, setInbox] = useState(null);
  const [icount, setIcount] = useState(null);
  const [gmail, setGmail] = useState(false);
  useEffect(() => {
    if (!cloud || !server) return;
    if (server.inbox) inboxCall('inbox-list', book.id).then(setInbox).catch(() => setInbox({}));
    fnCall({ action: 'icount-status', book: book.id }).then(setIcount).catch(() => setIcount({}));
  }, [book.id, server]);
  const prof = lsGet(TAX_PROFILE_KEY, {}) || {}, tid = digitsOf(book.taxId) || book.id;
  const pays = data.payreqs || [], openPays = pays.filter(p => p.status === 'open').length;
  const rec = (data.recurring || []).filter(r => r.active !== false);
  const rate = rateOf(book);
  const owner = role === 'owner';
  const series = docSeries(book);
  /* The rows needed day to day first; the rest under "מתקדם" (a row asked for from elsewhere still opens). */
  const [adv, setAdv] = useState(false);
  const A = (k) => !adv && open !== k;
  return (
    <div data-tour="bset" style={{ display: 'grid', gap: 10 }}>
      <SetRow icon="🏢" title="פרטי העסק" ok={digitsOf(book.taxId).length === 9} open={open === 'biz'} onOpen={() => tog('biz')}
              status={`${book.legalName || book.name} · ${DEALERS[book.dealerType]}${book.taxId ? ' · ' + book.taxId : ' · חסר מספר עוסק'}${rate ? ` · מע״מ ${rate}%` : ''}`}>
        <div style={{ fontSize: 14, lineHeight: 1.8 }}>
          שם על המסמכים: <b>{book.legalName || book.name}</b><br />
          {book.address ? <>כתובת: {book.address}<br /></> : null}{book.phone ? <>טלפון: {book.phone}<br /></> : null}{book.email ? <>אימייל: {book.email}<br /></> : null}
          מסמכים: <b>{series === 'live' ? 'מצב אמיתי' : 'מצב ניסיון (T-)'}</b>{book.docStart ? ` · מספור מ-${book.docStart}` : ''}
        </div>
        {owner && <button className="mg-btn sm" style={{ marginTop: 8 }} onClick={onEditBook}>✎ עריכת פרטי העסק, מצב המסמכים והמספור</button>}
      </SetRow>

      {owner && <SetRow icon="🧩" title="שילוב עסקים ותחומי פעילות" ok={segOn(book) ? true : siblings.length ? false : null} open={open === 'segs'} onOpen={() => tog('segs')} hidden={A('segs')}
              status={segOn(book) ? segsOf(book).join(' · ') : siblings.length ? `יש עוד עסק עם אותו מספר עוסק (${siblings.map(x => x.book.name).join(', ')}): כדאי לאחד ולחלק לתחומים` : 'עסק אחד, בלי חלוקה לתחומים'}>
        <SegSettings book={book} flash={flash} data={data} siblings={siblings} onMerge={onMerge} /></SetRow>}

      <SetRow icon="💳" title="דפי סליקה · זד קרדיט ויופיי" ok={!!(payOk?.zcredit || payOk?.upay)} open={open === 'pay'} onOpen={() => tog('pay')}
              status={(payOk?.zcredit || payOk?.upay) ? `מחובר דרך ${[payOk.zcredit && 'זד קרדיט', payOk.upay && 'יופיי'].filter(Boolean).join(' ו')} · ${pays.length} דפי סליקה${openPays ? `, ${openPays} ממתינים לתשלום` : ''}` : !server ? 'דורש את השרת (ההתקנה מ-GitHub)' : !server?.pay?.admin ? 'חסר מפתח שירות של Firebase בשרת' : 'חסר מפתח זד קרדיט או אימייל יופיי לעסק הזה'}>
        {(payOk?.zcredit || payOk?.upay) && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 10 }}>
          <button className="mg-btn sm" onClick={() => onGo('docs', { pay: true })}>💳 דף סליקה חדש</button>
          <button className="mg-btn ghost sm" onClick={() => onGo('docs')}>רשימת דפי הסליקה ({pays.length})</button>
        </div>}
        {owner && <PayCard server={server} books={[book]} user={user} flash={flash} onServer={onServer} />}
      </SetRow>

      <SetRow icon="🔗" title="iCount" ok={icount ? !!icount.linked : null} open={open === 'icount'} onOpen={() => tog('icount')}
              status={icount?.linked ? `מחובר${book.icountNightly !== false ? ` · משיכה אוטומטית ב-${pullTimes(book).join(' וב-')}` : ''}${book.icountAuto !== false ? ' · ובכל פתיחה' : ''}${book.icountSyncAt ? ` · עודכן ${new Date(book.icountSyncAt).toLocaleDateString('he-IL')}` : ''}` : 'משיכת מסמכים מ-iCount בלי קבצים'}>
        {owner ? <ICountLive book={book} data={data} cols={cols} flash={flash} onDone={onReload} onLog={onLog} server={server} /> : <div className="mg-note">רק בעלי העסק מגדירים את החיבור.</div>}
      </SetRow>

      <SetRow icon="📥" title="חשבוניות ספקים מ-Gmail" ok={inbox ? !!inbox.keyed : null} open={open === 'gmail'} onOpen={() => tog('gmail')} hidden={A('gmail')}
              status={inbox?.keyed ? `פעיל${inbox.lastAt ? ` · אחרונה התקבלה ${new Date(inbox.lastAt).toLocaleDateString('he-IL')}` : ' · עוד לא התקבלה חשבונית'}${inbox.items?.length ? ` · ${inbox.items.length} ממתינות` : ''}` : 'חשבוניות שמגיעות למייל נכנסות לבד להוצאות'}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {owner && <button className="mg-btn sm" onClick={() => setGmail(true)}>{inbox?.keyed ? '⚙ הסקריפט והמפתח' : 'חבר את Gmail'}</button>}
          <button className="mg-btn ghost sm" onClick={() => onGo('expenses')}>לחשבוניות שהגיעו</button>
        </div>
        {gmail && <GmailSetup book={book} flash={flash} onClose={() => { setGmail(false); inboxCall('inbox-list', book.id).then(setInbox).catch(() => {}); }} />}
      </SetRow>

      <SetRow icon="✍" title="חתימה דיגיטלית" ok={server ? !!server.sign : null} open={open === 'sign'} onOpen={() => tog('sign')} hidden={A('sign')}
              status={server?.sign && server.cert ? `${server.cert.self ? 'תעודה עצמית · ' : ''}${server.cert.name} · בתוקף עד ${heDate(String(server.cert.expires).slice(0, 10))}` : 'בלעדיה אי אפשר לשלוח חשבונית במייל כמסמך מקור'}>
        {owner && cloud && server ? <><CertUpload server={server} flash={flash} onDone={onServer} book={book} />
          {!server.sign && <div className="mg-note" style={{ marginTop: 10, fontSize: 14, lineHeight: 1.7 }}>מזמינים תעודה <b>כקובץ</b> (‎.pfx / .p12) מגורם מאשר: <a href="https://www.comsign.co.il" target="_blank" rel="noreferrer">קומסיין</a> או <a href="https://www.personalid.co.il" target="_blank" rel="noreferrer">פרסונל איי.די</a>. אחר כך מעלים אותה כאן עם הסיסמה שלה.</div>}</>
          : <div className="mg-note">{!cloud || !server ? 'דורש את השרת.' : 'רק בעל העסק מעלה תעודה.'}</div>}
      </SetRow>

      <SetRow icon="📊" title="דוחות יומי, שבועי וחודשי" ok={book.reports ? (book.reports.daily !== false || book.reports.weekly !== false || book.reports.monthly !== false) : true} open={open === 'reports'} onOpen={() => tog('reports')}
              status={(() => { const r = { daily: true, weekly: true, monthly: true, hour: 20, ...(book.reports || {}) }; const on = [r.daily && `יומי ב-${r.hour}:00`, r.weekly && 'שבועי בראשון', r.monthly && 'חודשי ב-1'].filter(Boolean);
                return on.length ? `${on.join(' · ')} · במייל${server?.mail ? '' : ' (כשיוגדר מייל)'}${r.popup === false ? '' : ' ובחלון קופץ'}` : 'כבוי'; })()}>
        <ReportSettings book={book} owner={owner} flash={flash} server={server} />
      </SetRow>

      <SetRow icon="🛒" title="החנות" ok={book.tenant ? !(data.storeErr || data.storeLogin) : null} open={open === 'store'} onOpen={() => tog('store')} hidden={A('store')}
              status={book.tenant ? (data.storeErr ? 'שגיאה בקריאת החנות' : data.storeLogin ? 'מקושר, צריך להתחבר' : `מקושר לחנות ${book.tenant}${data.storeAt ? ` · ${(data.orders || []).length} הזמנות` : ''}`) : 'לא מקושר לחנות'}>
        <div style={{ fontSize: 14, marginBottom: 8 }}>{book.tenant ? 'הזמנות שולמו בחנות נספרות כהכנסה, ולקוחות החנות מתמזגים ללקוחות.' : 'קישור לחנות נעשה בפרטי העסק (מזהה החנות).'}</div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {owner && <button className="mg-btn ghost sm" onClick={onEditBook}>✎ מזהה החנות</button>}
          {book.tenant && <button className="mg-btn ghost sm" onClick={onStoreLogin}>התחברות לחנות</button>}
          {book.tenant && <button className="mg-btn ghost sm" onClick={onReload}>↻ רענון מהחנות</button>}
        </div>
      </SetRow>

      <SetRow icon="🏛" title="רשות המסים · מספרי הקצאה" ok={server?.ita?.configured ? null : false} open={open === 'ita'} onOpen={() => tog('ita')} hidden={A('ita')}
              status={server?.ita?.configured ? 'חיבור לבקשת מספרי הקצאה אוטומטית' : 'לא מוגדר בשרת · אפשר להזין מספר הקצאה ידנית'}>
        {owner && <ItaCard server={server} books={[book]} user={user} flash={flash} />}
        <button className="mg-btn ghost sm" style={{ marginTop: 8 }} onClick={() => onGo('tax')}>לשונית רשות המסים (מבנה אחיד, רישום תוכנה)</button>
      </SetRow>

      <SetRow icon="🧾" title="מיסים ומקדמות" ok={Number(prof.advRate?.[tid]) > 0 && (isCompanyId(tid) || Number(prof.blMonthly?.[tid]) > 0)} open={open === 'tax'} onOpen={() => tog('tax')}
              status={`מקדמת מס הכנסה ${Number(prof.advRate?.[tid]) > 0 ? prof.advRate[tid] + '%' : 'לא הוזנה'}${isCompanyId(tid) ? '' : ` · ביטוח לאומי ${Number(prof.blMonthly?.[tid]) > 0 ? fmt(prof.blMonthly[tid]) + ' לחודש' : 'לא הוזן'}`} · דיווח ${(prof.freq?.[tid] || 'bi') === 'month' ? 'חודשי' : 'דו-חודשי'}`}>
        <div style={{ fontSize: 14, marginBottom: 8 }}>השיעורים מההודעות של מס הכנסה וביטוח לאומי, נקודות הזיכוי ותדירות הדיווח. נמצאים בלשונית "לתשלום" ובצפי המס ברווח והפסד.</div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="mg-btn sm" onClick={() => onGo('pay')}>לתשלום לרשויות</button>
          <button className="mg-btn ghost sm" onClick={() => onGo('pnl')}>צפי מס הכנסה</button>
        </div>
      </SetRow>

      <SetRow icon="🔁" title="הוצאות קבועות" ok={rec.length ? true : null} open={open === 'rec'} onOpen={() => tog('rec')}
              status={rec.length ? `${rec.length} הוצאות · ${fmt(rec.reduce((a, r) => a + (Number(r.gross) || 0) * Math.min(100, Math.max(1, Number(r.share) || 100)) / 100, 0))} בחודש` : 'שכירות, טלפון, ביטוח: נרשמות לבד כל חודש'}>
        <button className="mg-btn sm" onClick={() => onGo('expenses')}>לניהול ההוצאות הקבועות</button>
      </SetRow>

      <SetRow icon="👥" title="משתמשים והרשאות" ok={null} open={open === 'users'} onOpen={() => tog('users')} hidden={A('users')}
              status={`בעלים: ${(book.owners || []).length} · מפיקי מסמכים: ${(book.clerks || []).length} · צפייה (רו״ח): ${(book.viewers || []).length}`}>
        <div style={{ fontSize: 14, marginBottom: 8 }}>למשל: לתת לששון גישת צפייה, או לעובדת הרשאה להפיק מסמכים בלבד.</div>
        <button className="mg-btn sm" onClick={() => onGlobal('users')}>למסך המשתמשים</button>
      </SetRow>

      <SetRow icon="☁️" title="גיבוי, ענן, קוד נעילה וארכיון" ok={!!cloud} open={open === 'cloud'} onOpen={() => tog('cloud')} hidden={A('cloud')}
              status={cloud ? 'מחובר לענן · גיבוי שבועי וארכיון חודשי במייל' : 'עובד במכשיר בלבד'}>
        <button className="mg-btn sm" onClick={() => onGlobal('settings')}>למסך ההגדרות</button>
      </SetRow>
      <button className="mg-btn ghost adv-tog" style={{ justifySelf: 'start' }} onClick={() => setAdv(!adv)}>{adv ? '▴ הסתר הגדרות מתקדמות' : '▾ הגדרות מתקדמות (חנות, חתימה, רשות המסים, משתמשים, גיבוי ועוד)'}</button>
    </div>
  );
}

/* Payment pages, in a place of their own: the list, a new page, and when
   none can be made yet, what is missing and where to set it up. */
export function PayPagesTab({ book, data, payOk, server, role, ro, flash, onCreated, onCancel, onRefresh, onSetup, onReplace }) {
  const list = data.payreqs || [];
  const [form, setForm] = useState(false);
  const [editing, setEditing] = useState(null);
  const onNew = () => setForm(true);
  const ready = !!(payOk?.zcredit || payOk?.upay);
  const paid = list.filter(p => p.status === 'paid'), open = list.filter(p => p.status === 'open');
  return (
    <div data-tour="paypages">
      {ready ? <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 }}>
        {!ro && <button className="mg-btn" style={{ background: '#1f4e79' }} onClick={onNew}>💳 דף סליקה חדש</button>}
        <span style={{ fontSize: 14, color: 'var(--muted)' }}>דרך {[payOk.zcredit && 'זד קרדיט', payOk.upay && 'יופיי'].filter(Boolean).join(' או ')} · {open.length} ממתינים · {paid.length} שולמו{paid.length ? ` (${fmt(paid.reduce((a, p) => a + (Number(p.total) || 0), 0))})` : ''}</span>
      </div> : <div className="mg-card" style={{ marginBottom: 14 }}>
        <h3 style={{ marginTop: 0 }}>💳 דפי סליקה</h3>
        <p style={{ marginTop: 0, fontSize: 15 }}>שולחים ללקוח קישור, הוא משלם בכרטיס אשראי, ומיד מופקת לו חשבונית מס קבלה ונשלחת אליו.</p>
        <div className="mg-note warn" style={{ fontSize: 14 }}>
          {!cloud ? 'דפי סליקה פועלים רק כשהמערכת מחוברת לענן.'
            : !server ? 'דפי סליקה צריכים את השרת (ההתקנה מ-GitHub ל-Netlify).'
            : !server.pay?.admin ? 'חסר בשרת מפתח שירות של Firebase (קובץ JSON חד-פעמי).'
            : 'לעסק הזה עוד לא הוגדר ספק סליקה: מפתח זד קרדיט או אימייל של חשבון יופיי.'}</div>
        {role === 'owner' && cloud && server && <button className="mg-btn" style={{ marginTop: 10 }} onClick={onSetup}>⚙ הגדרת דפי סליקה</button>}
      </div>}
      {list.length > 0 ? <PayList book={book} list={list} onCancel={onCancel} onRefresh={onRefresh} flash={flash} ro={ro} onEdit={ready ? (p) => setEditing(p) : null} />
        : ready && <div className="mg-empty">עוד אין דפי סליקה. "💳 דף סליקה חדש" יוצר קישור לתשלום ושולח אותו ללקוח בוואטסאפ או במייל.</div>}
      {form && <PayForm book={book} payOk={payOk} docs={data.documents || []} customers={data.customers || []} items={data.items || []} flash={flash}
                        onCreated={onCreated} onClose={() => setForm(false)} />}
      {editing && <PayForm book={book} payOk={payOk} docs={data.documents || []} customers={data.customers || []} items={data.items || []} flash={flash} preset={editing}
                           onCreated={(r, c) => { onCreated(r, c); onReplace(editing, r); }} onClose={() => setEditing(null)} />}
    </div>
  );
}

export function BookView({ mergedHere = [], combinable = [], book, data, patch, flash, onReload, onEditBook, onDeleteBook, onStoreLogin, server, ro, role = 'owner', onTab, tabReq, onTabDone, siblings = [], onLoadSiblings, user, onGlobal, onServer, onOpenBook, onUnmerge, mergedName }) {
  const [merge, setMerge] = useState(null);
  const [unBusy, setUnBusy] = useState('');
  const clerk = role === 'clerk';
  const [sub, setSub] = useState(clerk ? 'docs' : 'dash');
  const [simple, setSimple0] = useState(() => { try { return localStorage.getItem('tzbooks_simple') !== '0'; } catch { return true; } });
  const setSimple = (v) => { setSimple0(v); try { localStorage.setItem('tzbooks_simple', v ? '1' : '0'); } catch { /* this device only */ } };
  /* In simple mode a tab reopens on the screen last used inside it. */
  const lastIn = useRef({});
  const [ledgerPick, setLedgerPick] = useState(null);
  const [custReq, setCustReq] = useState(null);
  const [combineLater, setCombineLater] = useState(() => { try { return sessionStorage.getItem('tzbooks_combine_later_' + book.id) === '1'; } catch { return false; } });
  const [report, setReport] = useState(null);
  const [quickDoc, setQuickDoc] = useState(null);
  /* Fixed expenses due by today are recorded (owners only; each month's id is fixed, so never twice). */
  const recRunning = useRef(false);
  const [recTick, setRecTick] = useState(0);
  useEffect(() => {
    if (role !== 'owner' || recRunning.current || !(data.recurring || []).length) return;
    const due = recurringDue(data.recurring);
    if (!due.length) return;
    recRunning.current = true;
    (async () => {
      const have = new Set((data.expenses || []).map(e => e.id));
      let n = 0;
      for (const { rule, month } of due) {
        const e = recExpense(rule, month, rate);
        if (!have.has(e.id)) { if (await save('expenses', e)) n++; else break; }
        const r = clean({ ...rule, lastMonth: month, updatedAt: new Date().toISOString() });
        try { await withTimeout(cols.recurring.put(r.id, r), 12000); patch('recurring', l => l.map(x => x.id === r.id ? r : x)); rule.lastMonth = month; } catch { break; }
      }
      if (n) flash(`נרשמו ${n} הוצאות קבועות`);
      recRunning.current = false;
      /* Rules changed while this ran (a whole year filled at once): look again. */
      if (n) setRecTick(t => t + 1);
    })();
  }, [data.recurring, role, recTick]);
  /* Income tax is per person: every business under the same tax id counts together. */
  const taxRows = useMemo(() => {
    const y = todayIso().slice(0, 4), to = thisMonth();
    const one = (b, d) => { if (!d || d.histPending) return { name: b.name, ready: false, profit: 0 };
      return { name: b.name, ready: true, profit: totals(buildLedger(b, d), `${y}-01`, to).profit }; };
    return [one(book, data), ...siblings.map(x => one(x.book, x.data))];
  }, [book, data, siblings]);
  /* Straight to a new document (or payment page) from anywhere in the business. */
  const openDoc = (type, pay) => { setSub('docs'); setQuickDoc({ at: Date.now(), type, pay }); };
  useEffect(() => { onTab?.(sub); }, [sub]);
  /* On a narrow screen the tabs scroll sideways: keep the chosen one in view. */
  useEffect(() => { if (window.innerWidth < 1100) document.querySelector('.book-tabs .mg-tab.on')?.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' }); }, [sub]);
  useEffect(() => { if (tabReq) { if (SUBS.some(([k]) => k === tabReq)) setSub(tabReq); onTabDone?.(); } }, [tabReq]);
  const [edit, setEdit] = useState(null);
  const cols = useMemo(() => Object.fromEntries(COLS.map(c => [c, c === 'customers' ? custCol(book.id) : bookCol(book.id, c)])), [book.id]);
  const ledger = useMemo(() => buildLedger(book, data), [book, data]);
  /* A report that is due (and not seen on this device) opens by itself, once the history is in. */
  const repChecked = useRef('');
  /* The report waits for the iCount pull on opening (at most 20 seconds), so it never shows a day without iCount's documents. */
  const [icFresh, setIcFresh] = useState(false);
  useEffect(() => { setIcFresh(false); const t = setTimeout(() => setIcFresh(true), 20000); return () => clearTimeout(t); }, [book.id]);
  useEffect(() => {
    if (role !== 'owner' || data.histPending || data.storePending || !icFresh || repChecked.current === book.id) return;
    repChecked.current = book.id;
    const due = repDue(book, ledger);
    if (due) setReport(due);
  }, [book.id, data.histPending, data.storePending, role, icFresh]);
  const rate = ledger.rate;
  const tot = (f, t) => totals(ledger, f, t);
  const alerts = alertsOf(data, ledger);
  const suppliers = data.suppliers || [];
  const supName = (id) => suppliers.find(s => s.id === id)?.name || '';
  const [inboxTick, setInboxTick] = useState(0);
  const openExpFile = async (e) => { try { showBlob((await inboxOpen(book.id, e.file.inboxId)).blob); } catch { flash('פתיחת הקובץ נכשלה'); } };

  const save = async (name, rec) => {
    const r = clean({ ...rec, updatedAt: new Date().toISOString() });
    try { await withTimeout(cols[name].put(r.id, r), 12000); }
    catch { flash('השמירה נכשלה. בדוק את החיבור ואת חוקי Firestore.'); return false; }
    patch(name, list => [...list.filter(x => x.id !== r.id), r]);
    return true;
  };
  const remove = async (name, id, what) => {
    if (!window.confirm(`למחוק את ${what}?`)) return;
    try { await withTimeout(cols[name].del(id), 12000); patch(name, list => list.filter(x => x.id !== id)); flash('נמחק'); }
    catch { flash('המחיקה נכשלה'); }
  };

  /* Issue: the number is taken with the document; the stamp is worked out
     from its final content. Then only printCount and the like may change. */
  /* Allocation numbers: is this business connected to the Tax Authority? */
  const [ita, setIta] = useState(null);
  useEffect(() => {
    if (!cloud || !server?.ita?.configured || digitsOf(book.taxId).length !== 9) { setIta(null); return; }
    fnCall({ action: 'ita-status', vat: digitsOf(book.taxId) }).then(setIta).catch(() => setIta(null));
  }, [book.taxId, server?.ita?.configured]);
  const setAlloc = async (d, no, how) => {
    const at = new Date().toISOString();
    await DB.patch(`books/${book.id}/documents`, d.id, { allocationNo: String(no), allocationAt: at });
    patch('documents', list => list.map(x => x.id === d.id ? { ...x, allocationNo: String(no), allocationAt: at } : x));
    log({ action: 'allocation', docId: d.id, title: `${docTitle(d)} · ${String(no).slice(-9)}${how === 'manual' ? ' (ידני)' : ''}`, series: d.series });
  };
  const requestAlloc = async (d) => {
    try {
      const r = await fnCall({ action: 'ita-approve', invoice: itaPayload(book, d) });
      if (r.approved && r.confirmation_number && r.confirmation_number !== '0') { await setAlloc(d, r.confirmation_number, 'ita'); flash(`התקבל מספר הקצאה ${String(r.confirmation_number).slice(-9)}`); return true; }
      const why = typeof r.message === 'string' ? r.message : (r.message?.errors || []).map(e => `${e.code} ${e.message}`).join(', ');
      flash('רשות המסים לא אישרה · ' + (why || 'ללא פירוט'));
    } catch (e) {
      flash(e.message === 'ita-not-connected' ? 'העסק לא מחובר לרשות המסים (הגדרות ← מספרי הקצאה)'
          : e.message === 'ita-expired' ? 'החיבור לרשות המסים פג. צריך להתחבר מחדש (פעם בשלושה חודשים)' : 'בקשת מספר ההקצאה נכשלה · ' + e.message);
    }
    return false;
  };
  const issueDoc = async (rec) => {
    const key = `${rec.series}_${rec.type}`;
    const have = (data.documents || []).filter(d => d.series === rec.series && d.type === rec.type).map(d => Number(d.number) || 0);
    const start = Math.max(rec.series === 'live' ? (Number(book.docStart) || 1) : 1, have.length ? Math.max(...have) + 1 : 0);
    const withStamp = { ...rec, stamp: await stampOf({ ...rec, number: '?' }) };
    const d = await withTimeout(DB.issue(book.id, key, start, clean(withStamp)), 20000);
    patch('documents', list => [...list.filter(x => x.id !== d.id), d]);
    /* The customer on the document joins the list, or fills in what it lacked. */
    const cp = planCustomers(data.customers || [], [d.customer || {}], 'doc');
    if (cp.add.length + cp.upd.length) {
      await saveCustomers(cols.customers, [...cp.add, ...cp.upd]);
      patch('customers', () => cp.all);
    }
    log({ action: 'issue', docId: d.id, title: docTitle(d) + ' · ' + fmt(d.total), series: d.series });
    /* Straight after issuing, when it needs one and none was typed in. */
    if (needsAlloc(book, d) && !d.allocationNo && ita?.connected) requestAlloc(d);
    return d;
  };
  const log = async (entry) => { const l = await logAct(book.id, entry); patch('log', list => [...list, l]); };
  /* Payment pages: can this business make them? */
  const [payOk, setPayOk] = useState(null);
  useEffect(() => {
    if (!cloud || !server?.pay?.admin || ro) { setPayOk(null); return; }
    fnCall({ action: 'pay-status', book: book.id }).then(setPayOk).catch(() => setPayOk(null));
  }, [book.id, server?.pay?.admin]);
  const payCreated = async (r, cust) => {
    patch('payreqs', l => [...l.filter(x => x.id !== r.id), r]);
    const cp = planCustomers(data.customers || [], [cust || {}], 'doc');
    if (cp.add.length + cp.upd.length) { await saveCustomers(cols.customers, [...cp.add, ...cp.upd]); patch('customers', () => cp.all); }
  };
  /* An edited page: the old link stops working, pointing to the new one. */
  const payReplace = async (old, nu) => {
    /* Only the fields the rules let a cancellation touch. */
    const f = { status: 'cancelled', cancelledAt: new Date().toISOString(), cancelledBy: cloud?.auth?.currentUser?.email || '' };
    try { await DB.patch(`books/${book.id}/payreqs`, old.id, f); patch('payreqs', l => l.map(x => x.id === old.id ? { ...x, ...f } : x)); }
    catch { flash('הקישור החדש נוצר, אבל ביטול הקישור הקודם נכשל. בטל אותו ידנית.'); }
  };
  const payCancel = async (p) => {
    if (!window.confirm(`לבטל את הקישור לתשלום של ${p.customer?.name} (${fmt(p.total)})? מי שיפתח אותו יראה שהוא בוטל.`)) return;
    const f = { status: 'cancelled', cancelledAt: new Date().toISOString(), cancelledBy: cloud?.auth?.currentUser?.email || '' };
    try { await DB.patch(`books/${book.id}/payreqs`, p.id, f); patch('payreqs', l => l.map(x => x.id === p.id ? { ...x, ...f } : x)); flash('הקישור בוטל'); }
    catch { flash('הביטול נכשל (אולי כבר שולם). רענן ונסה שוב.'); }
  };
  /* iCount: new documents come in by themselves each time the business opens
     (at most every 20 minutes), and on request. The result, or the error, is
     shown, never swallowed. The range reaches tomorrow so today is always in. */
  const [ic, setIc] = useState({ at: book.icountSyncAt || '', busy: false, err: '', msg: '' });
  const icSync = async (manual) => {
    if (ic.busy) return;
    setIc(x => ({ ...x, busy: true, err: '', msg: '' }));
    try {
      const to = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
      const from = new Date(Date.now() - (manual ? 60 : 20) * 864e5).toISOString().slice(0, 10);
      const r = await icountPull(book, from, to);
      const s0 = await icountSave(cols, data, r.docs, book.id);
      const at = new Date().toISOString();
      await DB.patch('books', book.id, { icountSyncAt: at, icountErr: '' }).catch(() => {});
      const msg = s0.n ? `נכנסו ${s0.n} מסמכים חדשים מ-iCount` : `iCount: ${r.docs.length} מסמכים ב-${manual ? 60 : 20} הימים האחרונים, כולם כבר כאן`;
      setIc({ at, busy: false, err: '', msg });
      if (s0.n || manual) flash(msg);
      if (s0.n) onReload();
    } catch (e) {
      const m = String(e?.message || e);
      const err = m === 'icount-not-linked' ? 'iCount לא מחובר לעסק הזה (⚙ הגדרות ← iCount)'
        : (m === 'owners only' || m === 'not allowed') && /429|RESOURCE_EXHAUSTED|[Qq]uota/.test(JSON.stringify(e?.body?.detail || '')) ? quotaMsg
        : m === 'owners only' || m === 'not allowed' ? 'השרת לא הצליח לבדוק שאתה בעל העסק. אם גם שמירה במערכת נכשלת, המכסה היומית של Firebase נגמרה (מתחדשת ב-10:00). אחרת נסה שוב בעוד כמה דקות.'
        : /auth|token|401|unauthori|invalid_(api|key|user)/i.test(m) ? 'iCount דחה את המפתח. צריך מפתח API חדש (⚙ הגדרות ← iCount).'
        : 'המשיכה מ-iCount נכשלה · ' + m;
      await DB.patch('books', book.id, { icountErr: err, icountErrAt: new Date().toISOString() }).catch(() => {});
      setIc(x => ({ ...x, busy: false, err }));
      if (manual) flash(err);
    }
  };
  /* On opening, a business linked to iCount takes in its latest documents first (unless the owner turned
     this off), so what is shown — the pop-up report above all — counts what was issued today in iCount. */
  const icOnOpen = book.icountAuto !== false && !!(book.icountAuto || book.icountSyncAt || book.icountNight);
  useEffect(() => {
    if (!cloud || !server || role !== 'owner' || !icOnOpen) { setIcFresh(true); return; }
    if (Date.now() - Date.parse(book.icountSyncAt || 0) < 20 * 60e3) { setIcFresh(true); return; }
    icSync(false).finally(() => setIcFresh(true));
  }, [book.id, !!server]);
  /* What the nightly pull brought (netlify/icount-core.mjs): its documents are
     already in the history; their customers join the list here, once, the
     first time the business opens after it. */
  useEffect(() => {
    const nt = book.icountNight;
    if (!cloud || role !== 'owner' || !nt?.n || !nt.ids?.length || String(book.icountCustAt || '') >= nt.at) return;
    const ids = new Set(nt.ids), docs = (data.documents || []).filter(d => ids.has(d.id));
    if (!docs.length) return;
    (async () => {
      try {
        const cp = planCustomers(data.customers || [], docs.map(d => d.customer || {}), 'icount');
        if (cp.add.length + cp.upd.length) await saveCustomers(cols.customers, [...cp.add, ...cp.upd]);
        await DB.patch('books', book.id, { icountCustAt: nt.at });
        flash(`🌙 בערב (${new Date(nt.at).toLocaleDateString('he-IL')}) נכנסו ${nt.n} מסמכים חדשים מ-iCount${cp.add.length ? ` · ${cp.add.length} לקוחות חדשים` : ''}`);
        if (cp.add.length + cp.upd.length) onReload();
      } catch { /* tried again next time the business opens */ }
    })();
  }, [book.id, book.icountNight?.at, (data.documents || []).length]);
  /* Payment pages: the automatic check reads only the pages still waiting, one
     record each, and a page that was paid brings only its own invoice. Never
     the whole collection: with many documents that alone used up the free
     daily quota of the database within hours. */
  const payRefresh = async (a) => {
    const auto = a === true;
    const mine = data.payreqs || [];
    const fresh = auto ? mine.filter(p => p.status === 'open' && Date.now() - Date.parse(p.createdAt || 0) < 2 * 86400000)
                       : null;
    const got = auto ? (await Promise.all(fresh.map(p => cols.payreqs.get(p.id).catch(() => null)))).filter(Boolean)
                     : await cols.payreqs.list().catch(() => null);
    if (!got) return;
    const changed = got.filter(p => { const o = mine.find(x => x.id === p.id); return !o || o.status !== p.status || o.docId !== p.docId; });
    if (!changed.length && auto) return;
    patch('payreqs', l => auto ? l.map(x => got.find(g => g.id === x.id) || x) : got);
    const have = new Set((data.documents || []).map(d => d.id));
    const need = got.filter(p => p.docId && !have.has(p.docId)).map(p => p.docId);
    const docs = (await Promise.all(need.map(id => cols.documents.get(id).catch(() => null)))).filter(Boolean);
    if (docs.length) patch('documents', l => [...l.filter(d => !docs.some(x => x.id === d.id)), ...docs]);
  };
  const sentDoc = async (d, to) => {
    const n = (d.printCount || 0) + 1, at = new Date().toISOString();
    try { await DB.patch(`books/${book.id}/documents`, d.id, { printCount: n, sentAt: at, sentTo: to }); } catch {}
    patch('documents', list => list.map(x => x.id === d.id ? { ...x, printCount: n, sentAt: at, sentTo: to } : x));
    log({ action: 'send', docId: d.id, title: `${docTitle(d)} ← ${to}`, series: d.series });
  };
  const printedDoc = async (d, quiet) => {
    if (!quiet) log({ action: 'print', docId: d.id, title: docTitle(d) + ((d.printCount || 0) > 0 ? ' (העתק)' : ' (מקור)'), series: d.series });
    const n = (d.printCount || 0) + 1;
    try { await DB.patch(`books/${book.id}/documents`, d.id, { printCount: n, printedAt: new Date().toISOString() }); } catch {}
    patch('documents', list => list.map(x => x.id === d.id ? { ...x, printCount: n } : x));
  };

  const TAB_GROUP = { docs: 'עבודה יומית', paypages: 'עבודה יומית', collect: 'עבודה יומית', customers: 'עבודה יומית', items: 'עבודה יומית',
    income: 'כספים', expenses: 'כספים', suppliers: 'כספים', bank: 'כספים', ledger: 'כספים',
    vat: 'דוחות ומיסים', pay: 'דוחות ומיסים', pnl: 'דוחות ומיסים', segs: 'דוחות ומיסים', tax: 'דוחות ומיסים', export: 'כלים', import: 'כלים' };
  const SUBS = [['dash', 'סקירה'], ['docs', 'מסמכים'], ...(ro ? [] : [['paypages', '💳 סליקה' + ((data.payreqs || []).filter(p => p.status === 'open').length ? ` (${(data.payreqs || []).filter(p => p.status === 'open').length})` : '')]]), ...(clerk ? [] : [['collect', '📬 גבייה']]), ['customers', 'לקוחות'], ['items', 'פריטים'], ['income', 'הכנסות'], ['expenses', 'הוצאות'], ['suppliers', 'ספקים'], ['ledger', 'כרטסת'],
    ['bank', 'בנק' + (alerts.unmatched ? ` (${alerts.unmatched})` : '')], ['vat', 'מע״מ'], ...(role === 'owner' ? [['pay', 'לתשלום']] : []), ['pnl', 'רווח והפסד'], ['segs', '🧩 תחומים'], ['tax', 'רשות המסים'], ['export', 'ייצוא'], ...(ro ? [] : [['import', 'ייבוא']])]
    .filter(([k]) => !clerk || ['docs', 'paypages', 'customers', 'items'].includes(k));
  /* Simple mode (the default): five tabs, each holding the screens that belong
     to it as a row of small tabs. Nothing is removed; "כל הלשוניות" brings the
     full list back. */
  const SIMPLE = [['home', '🏠 בית', ['dash']], ['work', '🧾 מסמכים', ['docs', 'paypages', 'collect']], ['people', '👥 לקוחות', ['customers', 'items']],
    ['out', '💸 הוצאות', ['expenses', 'suppliers', 'bank']], ['rep', '📊 דוחות', ['pnl', 'vat', 'pay', 'income', 'ledger', 'segs', 'tax', 'export', 'import']]]
    .map(([k, l, subs]) => [k, l, subs.filter(x => SUBS.some(([y]) => y === x))]).filter(g => g[2].length);
  const label = Object.fromEntries(SUBS);
  const group = SIMPLE.find(g => g[2].includes(sub));
  if (group) lastIn.current[group[0]] = sub;

  return (
    <div className={ro ? 'ro' : ''}>
      {book.mergedInto && <div className="mg-note warn" style={{ marginBottom: 12 }}><b>העסק הזה {book.mergedSimple ? 'שולב' : 'אוחד'} לתוך "{mergedName || 'עסק אחר'}".</b> {book.mergedSimple ? 'ההכנסות מהחנות מוצגות שם, מסומנות 🛒 חנות. כל הנתונים של העסק הזה שמורים כאן כמו שהיו.' : 'כל הנתונים שלו שמורים כאן כמו שהיו; עותק שלהם הועבר לשם.'}{' '}
        {onOpenBook && <button className="mg-btn sm" onClick={() => onOpenBook(book.mergedInto)}>לעסק המאוחד</button>}{' '}
        {role === 'owner' && onUnmerge && <button className="mg-btn sm" style={{ background: '#b3412f' }} disabled={!!unBusy} onClick={async () => {
          if (!window.confirm(`לבטל את האיחוד? העותקים שהועברו ל"${mergedName || 'העסק השני'}" יוסרו משם, והעסק הזה יחזור לתפריט כמו שהיה.`)) return;
          setUnBusy('…'); try { await onUnmerge(book, setUnBusy); flash('האיחוד בוטל'); } catch (e) { flash('הביטול נכשל · ' + (e?.message || e)); } setUnBusy(''); }}>
          {unBusy ? `מבטל… ${unBusy}` : '↩ בטל את האיחוד'}</button>}</div>}
      {ro && <div className="mg-note" style={{ marginBottom: 12 }}><b>צפייה בלבד.</b> אפשר לראות, להדפיס ולייצא. הפקה ושינויים שמורים לבעלי העסק.</div>}
      <div data-tour="book-head" className="mg-h" style={{ '--h1': book.color || '#8a6331', '--h2': '#c4a36e' }}>
        <div><h2>{book.name}</h2>
          <div className="sub">{DEALERS[book.dealerType]}{book.taxId ? ' · ' + book.taxId : ''}{rate > 0 ? ` · מע״מ ${rate}%` : ''}
            {book.tenant ? ` · מקושר לחנות ${book.tenant}` : ''}
            {mergedHere.map(m => <button key={m.id} className="merged-chip" title="פתח (שם אפשר גם לבטל את השילוב)" onClick={() => onOpenBook?.(m.id)}>🛒 כולל את "{m.name}"</button>)}</div></div>
        {!ro && allowedTypes(book).length > 0 && <button data-tour="quick-doc" className="mg-btn hdr-act" style={{ background: '#fff', color: 'var(--green)', fontWeight: 700 }}
          onClick={() => openDoc()}>🧾 {DOC_TYPES[allowedTypes(book)[0]].label}</button>}
        {role === 'owner' && <>
          <button className="mg-btn ghost hdr-act" onClick={() => setEdit({ kind: 'expense', rec: null })}>＋ הוצאה</button>
          {/* Income is recorded by issuing its document: the same form, with customers and items. */}
          <button className="mg-btn ghost hdr-act" onClick={() => openDoc()}>＋ הכנסה</button>
          <button data-tour="hdr-reports" className="mg-btn ghost hdr-act hdr-rep" onClick={() => setReport({ kind: 'daily', n: 0 })}>📊 <span className="hdr-set-t">דוחות</span></button>
          <button data-tour="hdr-settings" className={'mg-btn ghost hdr-set' + (sub === 'bset' ? ' on' : '')} onClick={() => setSub('bset')} aria-label="הגדרות העסק">⚙ <span className="hdr-set-t">הגדרות</span></button></>}
        {role === 'viewer' && <button className="mg-btn ghost hdr-act hdr-rep" onClick={() => setReport({ kind: 'monthly', n: 0 })}>📊 <span className="hdr-set-t">דוחות</span></button>}
        {role !== 'owner' && <span className="mg-chip" style={{ background: 'rgba(255,255,255,.2)', color: '#fff' }}>{ROLES[role]}</span>}
      </div>

      <CustSearch customers={data.customers} onPick={(c) => { setCustReq({ id: c.id, n: Date.now() }); setSub('customers'); }} />
      {(data.histPending || data.storePending) && <div className="mg-note" style={{ marginBottom: 12, fontSize: '.92em' }}>
        ⏳ טוען ברקע {[data.histPending && 'היסטוריית מסמכים', data.storePending && 'הזמנות מהחנות'].filter(Boolean).join(' ו')}… אפשר לעבוד בינתיים.</div>}
      {data.storeLogin && <div className="mg-note warn" style={{ marginBottom: 12 }}>
        העסק מקושר לחנות <b dir="ltr">{book.tenant}</b>. כדי למשוך ממנה את ההזמנות צריך להתחבר אליה במכשיר הזה, או פעם אחת לכל המכשירים (הגדרות ← חיבור לחנות ← חיבור קבוע).{' '}
        <button className="mg-btn sm" onClick={onStoreLogin}>התחבר לחנות</button></div>}
      {data.storeErr && <div className="mg-note bad" style={{ marginBottom: 12 }}>{data.storeErr}{' '}
        <button className="mg-linkish" onClick={onStoreLogin}>התחבר עם משתמש אחר</button></div>}
      {book.tenant && data.storeAt && (
        <div className="store-line" style={{ fontSize: 13, color: 'var(--muted)', marginBottom: 10 }}>
          נמשכו מהחנות {data.orders.length} הזמנות ({data.orders.filter(isPaidOrder).length} ששולמו) · עודכן {new Date(data.storeAt).toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' })}{' '}
          <button className="mg-linkish keep" onClick={onReload}>רענן מהחנות</button></div>
      )}
      {data.errors?.length > 0 && <div className="mg-note bad" style={{ marginBottom: 12 }}>
        חלק מהנתונים לא נטענו ({data.errors.join(', ')}). בדוק שחוקי ה-Firestore המעודכנים פורסמו.{' '}
        <button className="mg-linkish" onClick={onReload}>נסה שוב</button></div>}

      {report && <ReportModal book={book} ledger={ledger} start={report} icAt={ic.at || book.icountSyncAt} onClose={() => setReport(null)} />}
      {/* Same tax id, still two businesses: one business is the right shape (as in iCount), with the store's sales marked 🛒.
          Offered in the main business (not the store's), until done or put off. */}
      {role === 'owner' && !book.mergedInto && combinable.length > 0 && !combineLater && (() => {
        const siblings = combinable;
        const isStore = (b) => /חנות|store|shop/i.test(b.name || '');
        if (isStore(book) && siblings.some(x => !isStore(x.book))) { const main = siblings.find(x => !isStore(x.book)).book;
          return <div className="mg-note warn combine-hint" style={{ marginBottom: 12 }}>🔗 <b>"{book.name}" ו"{main.name}" הם אותו עוסק.</b> כדי שיהיו עסק אחד, פותחים את "{main.name}" ומשלבים לתוכו את החנות.{' '}
            {onOpenBook && <button className="mg-btn sm" onClick={() => onOpenBook(main.id)}>פתח את "{main.name}"</button>}</div>; }
        return <div className="mg-note warn combine-hint" style={{ marginBottom: 12 }}>
          🔗 <b>{siblings.map(x => `"${x.book.name}"`).join(', ')} — אותו עוסק כמו "{book.name}".</b> לשלב לעסק אחד? הכול יופיע כאן, וכל הכנסה מהחנות תסומן <b>🛒 חנות</b>. בלי העתקות, ואפשר לבטל.
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
            {siblings.map(x => <button key={x.book.id} className="mg-btn sm combine-go" onClick={() => { onLoadSiblings?.(); setMerge({ ...x, simple: true }); }}>🔗 שלב את "{x.book.name}" לכאן</button>)}
            <button className="mg-linkish" onClick={() => { setCombineLater(true); try { sessionStorage.setItem('tzbooks_combine_later_' + book.id, '1'); } catch {} }}>לא עכשיו</button>
          </div></div>;
      })()}
      {/* On a computer the tabs stand as a side bar, grouped; on phones and tablets they scroll across the top. */}
      <div className="book-body">
      <nav data-tour="book-tabs" className={'mg-tabs book-tabs' + (simple ? ' simple' : '')} style={{ marginBottom: 16 }} aria-label="לשוניות העסק">
        {simple ? SIMPLE.map(([k, l, subs]) => {
          const n = subs.reduce((a, x) => a + (Number(String(label[x]).match(/\((\d+)\)/)?.[1]) || 0), 0);
          const [ic, ...w] = l.split(' ');
          return <button key={k} className={'mg-tab grp-tab' + (group?.[0] === k ? ' on' : '')} onClick={() => setSub(group?.[0] === k ? sub : (lastIn.current[k] || subs[0]))}>
            <span className="gi">{ic}</span><span className="gl">{w.join(' ')}{n ? ` (${n})` : ''}</span></button>; })
        : SUBS.map(([k, l], i) => { const g = TAB_GROUP[k], pg = i ? TAB_GROUP[SUBS[i - 1][0]] : null; return (
          <React.Fragment key={k}>
            {g && g !== pg && <div className="tab-group">{g}</div>}
            <button className={'mg-tab' + (sub === k ? ' on' : '')} onClick={() => setSub(k)}>{l}</button>
          </React.Fragment>); })}
        <button className="mg-linkish tab-mode" onClick={() => setSimple(!simple)}>{simple ? '☰ כל הלשוניות' : '◻ מצב פשוט'}</button>
      </nav>
      <div className="book-main">
      {simple && group && group[2].length > 1 && <div className="mg-tabs sub-tabs" style={{ marginBottom: 14 }}>
        {group[2].map(k => <button key={k} className={'mg-tab sm' + (sub === k ? ' on' : '')} onClick={() => setSub(k)}>{label[k]}</button>)}</div>}

      {sub === 'dash' && <Dash totals={tot} rate={rate} alerts={alerts} onSub={setSub} linked={!!book.tenant}
                               payNote={role === 'owner' && Number(todayIso().slice(8, 10)) <= 20 ? (() => {
                                 const tid = digitsOf(book.taxId) || book.id, prof = lsGet(TAX_PROFILE_KEY, {}) || {}, freq = prof.freq?.[tid] || 'bi';
                                 const p = lastPeriod(freq); if (p.end !== addMonths(thisMonth(), -1)) return null;
                                 const r = authReport([{ book, data }, ...siblings], p, prof, tid);
                                 return <div className="mg-note warn" style={{ marginBottom: 14, cursor: 'pointer' }} onClick={() => setSub('pay')}>
                                   🧾 <b>לתשלום לרשויות · {periodLabel(p)}:</b> {r.lines.map(l => `${l.label} ${fmt(l.amount)}`).join(' · ')}. סה״כ <b>{fmt(r.total)}</b>, עד {dueOf(p)}. לחץ להשוואה מול רואה החשבון.</div>; })() : null}
                               taxTile={role === 'owner' ? <div role="button" tabIndex={0} style={{ cursor: 'pointer' }} onClick={() => setSub('pnl')}><TaxForecast compact book={book} rows={taxRows} /></div> : null} />}
      {sub === 'income' && <IncomeList income={ledger.income} linked={!!book.tenant} onDoc={ro ? null : () => openDoc()} onManual={role === 'owner' ? () => setEdit({ kind: 'income', rec: null }) : null}
        onEdit={(r) => setEdit({ kind: 'income', rec: r })} onDel={(r) => remove('incomes', r.id, 'ההכנסה')} />}
      {sub === 'expenses' && role === 'owner' && <RecurringCard book={book} data={data} rate={rate} cols={cols} patch={patch} flash={flash} suppliers={suppliers} />}
      {sub === 'expenses' && !ro && <InboxCard book={book} server={server} role={role} flash={flash} refreshKey={inboxTick}
        onRecord={(it, g, reload) => {
          const sup = matchSupplier(suppliers, { ...g, from: it.from, fromName: it.fromName });
          const f = { date: g.date || d10(it.date) || todayIso(), supplierId: sup?.id || '', desc: it.subject || it.name || '',
                      gross: g.gross ? String(g.gross) : '', docNo: g.docNo || '', pay: PAY_METHODS[0],
                      ...(g.vatMode ? { vatMode: g.vatMode } : {}), ...(g.vatManual ? { vatManual: String(g.vatManual) } : {}),
                      file: { inboxId: it.id, name: it.name, mime: it.mime } };
          /* This month's estimate from the same supplier (a fixed expense marked as an estimate) is replaced, not doubled. */
          const tok = (x) => nameToks(x).filter(t => t.length > 2);
          const est = (data.expenses || []).find(e => e.estimate && String(e.date || '').slice(0, 7) === String(f.date).slice(0, 7) && (
            (sup && e.supplierId === sup.id) || tok(e.desc).some(t => tok(it.fromName || '').includes(t) || tok(sup?.name || '').includes(t))));
          if (est) { setEdit({ kind: 'expense', rec: { ...est, ...f, id: est.id, recurring: est.recurring, supplierId: f.supplierId || est.supplierId, cat: est.cat, desc: est.desc, estimate: true,
                                                         gross: f.gross || String(est.gross) },
                               init: { f: {}, read: !!(g.gross || g.date || g.docNo), replaces: est }, inboxId: it.id }); return; }
          setEdit({ kind: 'expense', rec: null, init: { f, read: !!(g.gross || g.date || g.docNo), foreign: g.foreign || '', newSup: sup ? '' : (it.fromName || ''), supTax: g.taxId || '', supEmail: it.from || '' }, inboxId: it.id });
        }} />}
      {sub === 'expenses' && <ExpenseList outgo={ledger.outgo} supName={supName} onFile={openExpFile}
        onEdit={(r) => setEdit({ kind: 'expense', rec: r })} onDel={(r) => remove('expenses', r.id, 'ההוצאה')} />}
      {sub === 'suppliers' && <SupplierList suppliers={suppliers} outgo={ledger.outgo}
        onEdit={(r) => setEdit({ kind: 'supplier', rec: r })} onDel={(r) => remove('suppliers', r.id, 'הספק')} />}
      {sub === 'bank' && <BankTab bank={data.banktx || []} income={ledger.income} outgo={ledger.outgo} flash={flash}
        onSave={(r) => save('banktx', r)} onDel={(r) => remove('banktx', r.id, 'השורה')}
        onBulk={async (recs) => { let ok = 0; for (const r of recs) if (await save('banktx', r)) ok++; return ok; }} />}
      {sub === 'bank' && <CardReconCard book={book} data={data} save={save} remove={remove} flash={flash} ro={ro} />}
      {sub === 'collect' && <CollectTab book={book} data={data} save={save} remove={remove} patch={patch} flash={flash} payOk={payOk} ro={ro}
        onPayCreated={payCreated} onLedger={(r) => { const c = (data.customers || []).find(x => normName(x.name) === normName(r.customer.name)); setLedgerPick({ kind: 'cust', id: c ? c.id : 'doc:' + normName(r.customer.name), n: Date.now() }); setSub('ledger'); }} />}
      {sub === 'segs' && <SegmentsTab book={book} data={data} ledger={ledger} onSettings={role === 'owner' ? () => { try { sessionStorage.setItem('tzbooks_bset', 'segs'); } catch {} setSub('bset'); } : null} />}
      {merge && <MergeBox simple={!!merge.simple} main={book} mainData={data} sib={merge.book} sibData={[...siblings, ...combinable].find(x => x.book.id === merge.book.id && x.data)?.data} cols={cols} flash={flash}
        onClose={() => setMerge(null)} onDone={() => { setMerge(null); onReload(); }} />}
      {sub === 'vat' && <VatTab totals={tot} rate={rate} book={book} />}
      {sub === 'bset' && <><div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}><h3 style={{ margin: 0, flex: 1 }}>⚙ הגדרות · {book.name}</h3>
        <button className="mg-btn ghost sm" onClick={() => setSub('dash')}>סגור</button></div>
        <BookSettings book={book} data={data} cols={cols} flash={flash} server={server} user={user} payOk={payOk} role={role}
          siblings={siblings} onMerge={role === 'owner' && !book.mergedInto ? (x) => { onLoadSiblings?.(); setMerge(x); } : null}
          onEditBook={onEditBook} onStoreLogin={onStoreLogin} onReload={onReload} onLog={log} onServer={onServer}
          onGo={(k, o) => { if (o?.pay) openDoc(null, true); else setSub(k); }} onGlobal={onGlobal} /></>}
      {sub === 'paypages' && <PayPagesTab book={book} data={data} payOk={payOk} server={server} role={role} ro={ro} flash={flash}
        onCreated={payCreated} onCancel={payCancel} onRefresh={payRefresh} onReplace={payReplace}
        onSetup={() => { try { sessionStorage.setItem('tzbooks_bset', 'pay'); } catch {} setSub('bset'); }} />}
      {sub === 'pay' && <AuthPayTab book={book} rows={[{ book, data }, ...siblings]} onLoad={onLoadSiblings} flash={flash} />}
      {sub === 'pnl' && <PnlTab totals={tot} supName={supName} book={book} taxRows={role === 'owner' ? taxRows : null} onLoadSiblings={onLoadSiblings} />}
      {sub === 'docs' && <DocsTab quick={quickDoc} book={book} docs={data.documents || []} customers={data.customers || []} items={data.items || []} onIssue={issueDoc} onPrinted={printedDoc} onSent={sentDoc}
                                  ita={ita} onRequestAlloc={requestAlloc} onManualAlloc={(d, no) => setAlloc(d, no, 'manual')}
                                  onLog={log} server={server} ro={ro} flash={flash}
                                  payreqs={data.payreqs || []} payOk={payOk} onPayCreated={payCreated} onPayCancel={payCancel} onPayRefresh={payRefresh} onPayReplace={payReplace}
                                  retainers={data.retainers || []} onRetSave={(r) => save('retainers', r)} onRetDel={(r) => remove('retainers', r.id, `הריטיינר של ${r.customer?.name || ''}`)}
                                  onSetup={role === 'owner' ? () => { try { sessionStorage.setItem('tzbooks_bset', 'pay'); } catch {} setSub('bset'); } : null}
                                  icount={role === 'owner' && cloud && server && (book.icountAuto || book.icountSyncAt || data.documents?.some(d => d.source === 'icount-api')) ? { ...ic, err: ic.err || (!ic.msg && book.icountErr) || '', sync: () => icSync(true) } : null} />}
      {sub === 'ledger' && <LedgerTab book={book} data={data} ledger={ledger} pick={ledgerPick} />}
      {sub === 'items' && <ItemsTab book={book} data={data} cols={cols} patch={patch} flash={flash} ro={ro} role={role} />}
      {sub === 'customers' && <CustomersTab book={book} data={data} cols={cols} patch={patch} flash={flash} ro={ro} role={role} openReq={custReq} server={server} onSentDoc={sentDoc}
                                            onLedger={clerk ? null : (c) => { setLedgerPick({ kind: 'cust', id: c.id, n: Date.now() }); setSub('ledger'); }}
                                            onReload={onReload} onStoreLogin={onStoreLogin} />}
      {sub === 'tax' && <TaxTab book={book} docs={data.documents || []} log={data.log || []} ro={ro} onLog={log} flash={flash} ledger={ledger} items={data.items || []} />}
      {sub === 'export' && <ExportTab book={book} data={data} ledger={ledger} flash={flash} onLog={ro ? null : log} onSub={setSub} user={user} />}
      {sub === 'import' && <ImportTab book={book} data={data} cols={cols} flash={flash} onDone={onReload} onDeleteBook={onDeleteBook} onLog={log} server={server} />}

      {edit?.kind === 'income' && <IncomeForm rec={edit.rec} rate={rate} onClose={() => setEdit(null)}
        docLabel={!ro && allowedTypes(book).length ? DOC_TYPES[allowedTypes(book)[0]].label : ''}
        onDoc={() => { setEdit(null); openDoc(); }}
        onSave={async (r) => { if (await save('incomes', r)) { flash('ההכנסה נשמרה'); setEdit(null); } }} />}
      {edit?.kind === 'expense' && <ExpenseForm rec={edit.rec} init={edit.init} rate={rate} suppliers={suppliers} onClose={() => setEdit(null)}
        onNewSupplier={(s) => save('suppliers', s)} onFile={cloud ? openExpFile : null}
        onSave={async (r) => {
          if (!(await save('expenses', r))) return;
          if (edit.inboxId) { await inboxCall('inbox-mark', book.id, { id: edit.inboxId, status: 'done', expenseId: r.id }).catch(() => {}); setInboxTick(t => t + 1); }
          flash('ההוצאה נשמרה'); setEdit(null);
        }} />}
      </div></div>
      {!ro && <QuickFab book={book} canPay={!!(payOk?.zcredit || payOk?.upay)} canExpense={role === 'owner'} onDoc={(t) => openDoc(t)} onPay={() => openDoc(null, true)}
                        onExpense={() => setEdit({ kind: 'expense', rec: null })} />}
      {edit?.kind === 'supplier' && <SupplierForm rec={edit.rec} onClose={() => setEdit(null)}
        onSave={async (r) => { if (await save('suppliers', r)) { flash('הספק נשמר'); setEdit(null); } }} />}
    </div>
  );
}

/* ------------------------------------------------------------------- סקירה */
export function Dash({ totals, rate, alerts, onSub, linked, taxTile, payNote }) {
  const [month, setMonth] = useState(thisMonth());
  const t = totals(month, month);
  const year = month.slice(0, 4);
  const y = totals(year + '-01', year + '-12');
  const months = Array.from({ length: 12 }, (_, i) => addMonths(month, i - 11));
  const series = months.map(m => { const x = totals(m, m); return { m, inc: x.incNet, exp: x.expNet }; });
  const top = Math.max(1, ...series.map(s => Math.max(s.inc, s.exp)));
  const pStart = biStart(month);
  const vp = totals(pStart, addMonths(pStart, 1));

  return (
    <>
      {payNote}
      <div data-tour="dash-month" style={{ ...row, marginBottom: 14 }}>
        <Field label="חודש"><input type="month" value={month} onChange={e => e.target.value && setMonth(e.target.value)} /></Field>
      </div>
      <div data-tour="dash-stats" className="mg-stats" style={{ marginBottom: 18 }}>
        <div className="mg-stat"><div className="lb">הכנסות (לפני מע״מ)</div><div className="vl">{fmt(t.incNet)}</div>
          <div className="dl">{t.inc.length} תנועות · השנה {fmt(y.incNet)}</div></div>
        <div className="mg-stat"><div className="lb">הוצאות (לפני מע״מ)</div><div className="vl">{fmt(t.expNet)}</div>
          <div className="dl">{t.exp.length} תנועות · השנה {fmt(y.expNet)}</div></div>
        <div className="mg-stat"><div className="lb">רווח</div>
          <div className="vl" style={t.profit < 0 ? { color: 'var(--bad)' } : undefined}>{fmt(t.profit)}</div>
          <div className="dl">השנה {fmt(y.profit)}</div></div>
        <div className="mg-stat"><div className="lb">{rate > 0 ? `מע״מ ${monthName(pStart)}–${monthName(addMonths(pStart, 1))}` : 'מע״מ'}</div>
          <div className="vl">{rate > 0 ? fmt(vp.vatDue) : '—'}</div>
          <div className="dl">{rate > 0 ? (vp.vatDue >= 0 ? 'לתשלום' : 'להחזר') : 'עוסק פטור'}</div></div>
        {taxTile}
      </div>

      {linked && alerts.unpaid.length > 0 && (
        <div className="mg-note" style={{ marginBottom: 14 }}>
          בחנות יש {alerts.unpaid.length} הזמנות שעדיין לא שולמו, בסך {fmt(alerts.unpaid.reduce((a, o) => a + (Number(o.total) || 0), 0))}.
          הן ייכנסו להכנסות ברגע שיסומנו כשולמו בקונסולת החנות.
        </div>
      )}
      {(alerts.noDocOrders > 0 || alerts.unmatched > 0 || alerts.noDocExp > 0 || alerts.review > 0) && (
        <div data-tour="dash-alerts" className="mg-card" style={{ marginBottom: 18 }}>
          <h3 style={{ marginTop: 0 }}>מה דורש טיפול</h3>
          {alerts.noDocOrders > 0 && <div className="mg-note warn" style={{ marginBottom: 8 }}>
            {alerts.noDocOrders} הזמנות ששולמו ועדיין אין להן חשבונית. מפיקים במסך ההזמנות בקונסולת החנות.</div>}
          {alerts.unmatched > 0 && <div className="mg-note warn" style={{ marginBottom: 8 }}>
            {alerts.unmatched} שורות בנק שלא הותאמו. <button className="mg-linkish" onClick={() => onSub('bank')}>להתאמה</button></div>}
          {alerts.noDocExp > 0 && <div className="mg-note warn" style={{ marginBottom: 8 }}>
            {alerts.noDocExp} הוצאות בלי מספר חשבונית. בלי חשבונית אי אפשר לקזז את המע״מ שלהן.{' '}
            <button className="mg-linkish" onClick={() => onSub('expenses')}>להוצאות</button></div>}
          {alerts.review > 0 && <div className="mg-note warn">{alerts.review} רשומות שיובאו מהמערכת הישנה מסומנות לבדיקה.</div>}
        </div>
      )}

      <div data-tour="dash-chart" className="mg-card">
        <h3 style={{ marginTop: 0 }}>12 חודשים · הכנסות מול הוצאות (לפני מע״מ)</h3>
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 6, height: 180, padding: '8px 0' }}>
          {series.map(s => (
            <div key={s.m} style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, height: '100%' }}
                 title={`${monthName(s.m)} · הכנסות ${fmt(s.inc)} · הוצאות ${fmt(s.exp)}`}>
              <div style={{ flex: 1, display: 'flex', alignItems: 'flex-end', gap: 2, width: '100%', justifyContent: 'center' }}>
                <div style={{ width: '40%', height: `${Math.max(0, s.inc) / top * 100}%`, background: 'var(--green2)', borderRadius: '4px 4px 0 0' }} />
                <div style={{ width: '40%', height: `${s.exp / top * 100}%`, background: '#d9822b', borderRadius: '4px 4px 0 0' }} />
              </div>
              <div className="mlab">{monthName(s.m)}</div>
            </div>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 14, fontSize: 13, color: 'var(--muted)' }}>
          <span><span style={{ color: 'var(--green2)' }}>■</span> הכנסות{linked ? ' (כולל החנות)' : ''}</span>
          <span><span style={{ color: '#d9822b' }}>■</span> הוצאות</span>
        </div>
      </div>
    </>
  );
}

/* ------------------------------------------------------------------ הכנסות */
/* Long lists show the first rows and more on request: drawing thousands of
   table rows at once is what makes a screen slow. Totals, filters and
   exports always use the whole list. */
export function useLimit(deps, step = 100) {
  const [n, setN] = useState(step);
  useEffect(() => setN(step), deps);
  return [n, () => setN(x => x + step * 2)];
}

export function ShowMore({ n, total, onMore, cols = 9 }) {
  if (total <= n) return null;
  return <tr className="showmore"><td colSpan={cols} style={{ textAlign: 'center', padding: 10 }}>
    <button className="mg-btn ghost sm" onClick={onMore}>הצג עוד · מוצגות {n} מתוך {total}</button></td></tr>;
}

export function IncomeList({ income, linked, onEdit, onDel, onDoc, onManual }) {
  const [month, setMonth] = useState('');
  const [src, setSrc] = useState('all');
  const [q, setQ] = useState('');
  const list = income.filter(i => (!month || (i.date || '').startsWith(month))
    && (src === 'all' || (src === 'shop' ? (i.src === 'shop' || i.viaShop) : (i.src !== 'shop' && !i.viaShop)))
    && (!q || (i.desc + ' ' + (i.docNo || '') + ' ' + (i.customer || '')).includes(q.trim())));
  const sum = list.reduce((a, i) => a + i.gross, 0), vat = list.reduce((a, i) => a + i.vat, 0);
  const [lim, more] = useLimit([month, src, q]);
  return (
    <>
      {(onDoc || onManual) && <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 12 }}>
        {onDoc && <button className="mg-btn" onClick={onDoc}>＋ הכנסה (הפקת חשבונית)</button>}
        {onManual && <button className="mg-linkish" style={{ fontSize: 14 }} onClick={onManual}>רישום ידני של הכנסה שכבר יש לה מסמך ממקום אחר</button>}
      </div>}
      <div data-tour="inc-filters" style={{ ...row, marginBottom: 12 }}>
        <Field label="חודש"><input type="month" value={month} onChange={e => setMonth(e.target.value)} /></Field>
        {linked && <Field label="מקור"><select value={src} onChange={e => setSrc(e.target.value)}>
          <option value="all">הכול</option><option value="shop">מהחנות</option><option value="manual">ידני</option></select></Field>}
        <Field label="חיפוש"><input value={q} onChange={e => setQ(e.target.value)} placeholder="שם, מספר, מסמך" /></Field>
        <button className="mg-btn ghost sm keep" onClick={() => downloadCSV(`income-${month || 'all'}.csv`, [
          ['תאריך', 'תיאור', 'לקוח', 'קטגוריה', 'אמצעי תשלום', 'מסמך', 'לפני מע״מ', 'מע״מ', 'סה״כ', 'מקור'],
          ...list.map(i => [i.date, i.desc, i.customer || '', i.cat, i.pay, i.docNo, r2(i.gross - i.vat), i.vat, i.gross, i.src === 'shop' ? 'חנות' : 'ידני'])
        ])}>⬇ ייצוא</button>
      </div>
      {linked && <div className="mg-note" style={{ marginBottom: 12 }}>
        הזמנות מהחנות נכנסות לכאן מעצמן ברגע שהן מסומנות כשולמו. את החשבונית שלהן מפיקים בקונסולת החנות.
      </div>}
      <ViewSwitch />
      <div data-tour="inc-table" className="mg-tblwrap"><table className="mg-tbl">
        <thead><tr><th>תאריך</th><th>תיאור</th><th>קטגוריה</th><th>תשלום</th><th>מסמך</th><th>לפני מע״מ</th><th>מע״מ</th><th>סה״כ</th><th></th></tr></thead>
        <tbody>
          {list.slice(0, lim).map(i => (
            <tr key={i.id}>
              <td>{heDate(i.date)}</td>
              <td>{i.desc}{i.customer ? <span style={{ color: 'var(--muted)' }}> · {i.customer}</span> : null}
                {i.review && <span className="mg-chip warn" style={{ marginInlineStart: 6 }}>לבדיקה</span>}</td>
              <td><span className={'mg-chip ' + (i.src === 'shop' || i.viaShop ? 'ok' : '')}>{i.src === 'shop' || i.viaShop ? '🛒 חנות' : i.cat}</span></td>
              <td>{i.pay || '—'}</td>
              <td>{i.docNo || <span style={{ color: 'var(--warn)' }}>חסר</span>}</td>
              <td>{fmt(i.gross - i.vat)}</td><td>{fmt(i.vat)}</td><td><b>{fmt(i.gross)}</b></td>
              <td>{!['shop', 'doc'].includes(i.src) && <div style={{ display: 'flex', gap: 4 }}>
                <button className="mg-btn ghost sm" onClick={() => onEdit(i)}>✎</button>
                <button className="mg-btn ghost sm" onClick={() => onDel(i)}>🗑</button></div>}</td>
            </tr>
          ))}
          {!list.length && <tr><td colSpan={9}><div className="mg-empty">אין הכנסות בסינון הזה.</div></td></tr>}
          <ShowMore n={lim} total={list.length} onMore={more} cols={9} />
        </tbody>
      </table></div>
      <div style={{ display: 'flex', flexWrap: 'wrap', marginTop: 10, gap: 18, fontSize: 14 }}>
        <span>סה״כ: <b>{fmt(sum)}</b></span><span>מתוכו מע״מ: <b>{fmt(vat)}</b></span><span>לפני מע״מ: <b>{fmt(sum - vat)}</b></span>
      </div>
    </>
  );
}

export function IncomeForm({ rec, rate, onSave, onClose, docLabel = '', onDoc }) {
  const [f, setF] = useState(() => ({
    id: uid('inc'), date: todayIso(), desc: '', cat: INC_CATS[0], pay: PAY_METHODS[0],
    gross: '', noVat: false, docNo: '', customer: '', ...(rec || {})
  }));
  const set = (k, v) => setF(p => ({ ...p, [k]: v }));
  const g = Number(f.gross) || 0;
  const vat = f.noVat ? 0 : vatOf(g, rate);
  const ok = String(f.desc).trim() && g > 0 && f.date;
  return (
    <Box title={rec ? 'עריכת הכנסה' : 'הכנסה חדשה'} onClose={onClose} wide
         footer={<><button className="mg-btn" disabled={!ok}
                           onClick={() => onSave({ ...f, src: f.src === 'erp' ? 'erp' : 'manual', gross: g, vat, desc: String(f.desc).trim(), review: false })}>שמור</button>
                   <button className="mg-btn ghost" onClick={onClose}>ביטול</button></>}>
      {!rec && docLabel && onDoc && <div className="mg-note" style={{ marginBottom: 12 }}>
        כאן רושמים הכנסה שכבר יש לה מסמך ממקום אחר. ללקוח שצריך לקבל מסמך עכשיו:{' '}
        <button className="mg-btn sm" onClick={onDoc}>🧾 הפק {docLabel}</button></div>}
      <div style={grid}>
        <Field label="תאריך"><input type="date" value={f.date} onChange={e => set('date', e.target.value)} /></Field>
        <Field label="תיאור"><input value={f.desc} onChange={e => set('desc', e.target.value)} placeholder="טיפול דיקור" /></Field>
        <Field label="לקוח"><input value={f.customer} onChange={e => set('customer', e.target.value)} /></Field>
        <Field label="קטגוריה"><select value={f.cat} onChange={e => set('cat', e.target.value)}>{INC_CATS.map(c => <option key={c}>{c}</option>)}</select></Field>
        <SegField value={f.seg} onChange={v => set('seg', v)} />
        <Field label="אמצעי תשלום"><select value={f.pay} onChange={e => set('pay', e.target.value)}>{PAY_METHODS.map(c => <option key={c}>{c}</option>)}</select></Field>
        <Field label="מספר מסמך (חשבונית / קבלה)"><input value={f.docNo} onChange={e => set('docNo', e.target.value)} /></Field>
        <Field label="סכום כולל מע״מ (₪)"><input inputMode="decimal" value={f.gross} onChange={e => set('gross', e.target.value)} /></Field>
      </div>
      {rate > 0 && <label style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 10, fontSize: 14 }}>
        <input type="checkbox" style={{ width: 'auto' }} checked={!!f.noVat} onChange={e => set('noVat', e.target.checked)} />הכנסה פטורה ממע״מ</label>}
      <div className="mg-note" style={{ marginTop: 12 }}>
        לפני מע״מ <b>{fmt(g - vat)}</b> · מע״מ <b>{fmt(vat)}</b> · סה״כ <b>{fmt(g)}</b>
      </div>
    </Box>
  );
}
