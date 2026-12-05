/* Tizon Finance · tax (split from App.jsx; see core.jsx for what is shared) */
import React, { useState, useEffect } from 'react';
import { EXP_CATS, Field, OLD_ERP_URL, TAX, TAX_PROFILE_KEY, VERSION, addMonths, biStart, buildLedger, clean, d10, digitsOf, downloadCSV, dueOf, fmt, fmtRound, isCompanyId, lsGet, lsSet, monthName, nMonths, periodLabel, pointsOf, r2, row, thisMonth, todayIso, totals, withTimeout } from '../core.jsx';
import { ICountLive } from './customers.jsx';
import { printHTML } from './docs.jsx';
import { ICountImport } from './unified.jsx';

/* -------------------------------------------------------------------- מע״מ */
export function VatTab({ totals, rate, book }) {
  const [mode, setMode] = useState('bi');
  const [month, setMonth] = useState(thisMonth());
  const start = mode === 'bi' ? biStart(month) : month;
  const end = mode === 'bi' ? addMonths(start, 1) : start;
  const t = totals(start, end);
  const label = start === end ? monthName(start) : `${monthName(start)}–${monthName(end)}`;

  if (rate === 0) return (
    <div className="mg-note">
      העסק מוגדר כ<b>עוסק פטור</b>, ולכן אין דיווח מע״מ תקופתי. מחזור השנה עד כה:{' '}
      <b>{fmt(totals(month.slice(0, 4) + '-01', month.slice(0, 4) + '-12').incGross)}</b>.
      עוסק פטור שעובר את תקרת המחזור השנתית צריך לעבור לעוסק מורשה.
    </div>
  );

  return (
    <>
      <div data-tour="vat-period" style={{ ...row, marginBottom: 14 }}>
        <Field label="תדירות דיווח"><select value={mode} onChange={e => setMode(e.target.value)}>
          <option value="bi">דו-חודשי</option><option value="month">חודשי</option></select></Field>
        <Field label="תקופה"><input type="month" value={month} onChange={e => e.target.value && setMonth(e.target.value)} /></Field>
        <button className="mg-btn ghost sm keep" onClick={() => downloadCSV(`vat-${book.name}-${start}${start !== end ? '_' + end : ''}.csv`, [
          ['דוח מע״מ', label], ['עוסק', book.legalName || book.name, book.taxId || ''], [],
          ['', 'בסיס (לפני מע״מ)', 'מע״מ'],
          ['עסקאות חייבות', r2(t.incNet), r2(t.incVat)],
          ['תשומות', r2(t.expNet), r2(t.expVat)],
          ['לתשלום / להחזר', '', r2(t.vatDue)], [],
          ['פירוט עסקאות'], ['תאריך', 'תיאור', 'מסמך', 'לפני מע״מ', 'מע״מ', 'סה״כ'],
          ...t.inc.map(i => [i.date, i.desc, i.docNo, r2(i.gross - i.vat), i.vat, i.gross]), [],
          ['פירוט תשומות'], ['תאריך', 'תיאור', 'מסמך', 'לפני מע״מ', 'מע״מ', 'סה״כ'],
          ...t.exp.map(e => [e.date, e.desc, e.docNo, r2(e.gross - e.vat), e.vat, e.gross]),
        ])}>⬇ דוח לרואה החשבון</button>
      </div>
      <div data-tour="vat-stats" className="mg-stats" style={{ marginBottom: 16 }}>
        <div className="mg-stat"><div className="lb">עסקאות (לפני מע״מ)</div><div className="vl">{fmt(t.incNet)}</div><div className="dl">מע״מ עסקאות {fmt(t.incVat)}</div></div>
        <div className="mg-stat"><div className="lb">תשומות (לפני מע״מ)</div><div className="vl">{fmt(t.expNet)}</div><div className="dl">מע״מ תשומות {fmt(t.expVat)}</div></div>
        <div className="mg-stat"><div className="lb">{t.vatDue >= 0 ? 'לתשלום' : 'להחזר'} · {label}</div><div className="vl">{fmt(Math.abs(t.vatDue))}</div>
          <div className="dl">עד ה-15 בחודש שאחרי התקופה</div></div>
      </div>
      {t.inc.some(i => !i.docNo) && <div className="mg-note warn" style={{ marginBottom: 12 }}>
        {t.inc.filter(i => !i.docNo).length} הכנסות בתקופה בלי מסמך. המע״מ שלהן נספר, אבל כל אחת צריכה חשבונית.</div>}
      {t.exp.some(e => e.vat > 0 && !e.docNo && !e.hasDoc) && <div className="mg-note warn" style={{ marginBottom: 12 }}>
        יש תשומות בלי מספר חשבונית. בלי חשבונית מס מקורית אי אפשר לקזז אותן.</div>}
      <div className="mg-note">
        חישוב עזר לפי מה שרשום במערכת, לא דיווח רשמי. אם כמה עסקים רשומים תחת אותו ע.מ., הדיווח המאוחד נמצא בדף "כל העסקים".
      </div>
    </>
  );
}

export function bracketTax(income) {
  let tax = 0, prev = 0; const steps = [];
  for (const [top, rate] of TAX.brackets) {
    if (income <= prev) break;
    const part = Math.min(income, top) - prev;
    if (part > 0) { tax += part * rate; steps.push({ from: prev, to: Math.min(income, top), rate, tax: part * rate }); }
    prev = top;
  }
  return { tax, steps, marginal: steps.length ? steps[steps.length - 1].rate : TAX.brackets[0][1] };
}

/* National Insurance and health tax on a year's business profit, self-employed. */
export function niOf(annual) {
  const m = Math.max(0, annual) / 12, n = TAX.ni;
  const low = Math.min(m, n.low), high = Math.max(0, Math.min(m, n.max) - n.low);
  const ni = 12 * (low * n.niLow + high * n.niHigh), health = 12 * (low * n.hLow + high * n.hHigh);
  return { ni, health, total: ni + health, deduct: ni * n.deductible };
}

export function taxForecast(profit, { points = 2.25, other = 0, company = false } = {}) {
  const p = Math.max(0, profit);
  if (company) { const tax = p * TAX.company; return { company: true, profit: p, tax, ni: 0, health: 0, total: tax, rate: p ? tax / p : 0 }; }
  const n = niOf(p);
  const taxable = Math.max(0, p - n.deduct - Math.max(0, other));
  const b = bracketTax(taxable);
  const credit = Math.max(0, points) * TAX.point;
  const tax = Math.max(0, b.tax - credit);
  return { profit: p, taxable, deductNi: n.deduct, other, gross: b.tax, credit, tax, ni: n.ni, health: n.health,
           total: tax + n.total, rate: p ? (tax + n.total) / p : 0, marginal: b.marginal, steps: b.steps };
}

/* How far into the year: whole months plus today's share of this one. */
export function yearShare(now = todayIso()) {
  const [y, m, d] = now.split('-').map(Number);
  const days = new Date(y, m, 0).getDate();
  return ((m - 1) + d / days) / 12;
}

export function TaxForecast({ book, rows, onLoad, compact }) {
  const y = todayIso().slice(0, 4);
  const [prof, setProf] = useState(() => lsGet(TAX_PROFILE_KEY, {}) || {});
  const save = (patchObj) => { const n = { ...prof, ...patchObj }; setProf(n); try { lsSet(TAX_PROFILE_KEY, n); } catch {} };
  const [mode, setMode] = useState('year');
  const [open, setOpen] = useState(false);
  useEffect(() => { onLoad?.(); }, []);
  const company = isCompanyId(book.taxId);
  const share = yearShare();
  const ytd = rows.filter(r => r.ready).reduce((a, r) => a + r.profit, 0);
  const waiting = rows.filter(r => !r.ready);
  const base = mode === 'year' && share > 0.04 ? ytd / share : ytd;
  /* Advances are per taxpayer: each tax id (a person, or a company) keeps its own. */
  const tid = digitsOf(book.taxId) || book.id, advKey = `${tid}:${y}`;
  /* Two payees, two sets of advances: the Tax Authority, and Bituach Leumi. */
  const blKey = `${advKey}:bl`;
  const points = pointsOf(prof), adv = Number(prof.adv?.[advKey]) || 0, advBl = Number(prof.adv?.[blKey]) || 0, other = Number(prof.deduct) || 0;
  const f = taxForecast(base, { points, other, company });
  const dueNow = mode === 'year' ? f.total : f.total;
  const bl = company ? 0 : f.ni + f.health;
  const leftTax = Math.max(0, f.tax - adv), leftBl = Math.max(0, bl - advBl), left = leftTax + leftBl;
  const monthsLeft = Math.max(1, 12 - Number(todayIso().slice(5, 7)) + 1);
  const fmt = (n) => fmtRound(n);
  const L = ({ l, v, b, c, sub }) => <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, padding: '6px 0', borderBottom: '1px solid #f0ebe0', fontWeight: b ? 800 : 400, color: c }}>
    <span style={{ flex: 1, minWidth: 0 }}>{l}{sub && <span style={{ color: 'var(--muted)', fontWeight: 400, fontSize: 13 }}> · {sub}</span>}</span><span dir="ltr" style={{ whiteSpace: 'nowrap', flexShrink: 0 }}>{fmt(v)}</span></div>;
  if (compact) return (
    <div className="mg-stat" data-tour="tax-tile"><div className="lb">{company ? 'מס חברות צפוי' : 'מס הכנסה צפוי'} {y}</div>
      <div className="vl">{fmt(f.tax)}</div>
      <div className="dl">{company ? `${fmt(f.tax / 12)} לחודש` : <>ביטוח לאומי + בריאות {fmt(bl)}<br />להפריש יחד {fmt((f.tax + bl) / 12)} לחודש</>}{waiting.length ? ' · חלקי' : ''}</div></div>
  );
  return (
    <div data-tour="tax-forecast" className="mg-card" style={{ marginBottom: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <h3 style={{ margin: 0 }}>צפי {company ? 'מס חברות' : 'מס הכנסה · ביטוח לאומי'} · {y}</h3>
        <div className="seg" style={{ maxWidth: 320 }}>
          <button className={mode === 'year' ? 'on' : ''} onClick={() => setMode('year')}>צפי לשנה מלאה</button>
          <button className={mode === 'ytd' ? 'on' : ''} onClick={() => setMode('ytd')}>על מה שהיה עד היום</button>
        </div>
      </div>
      <div style={{ fontSize: 13, color: 'var(--muted)', margin: '6px 0 10px' }}>
        {rows.length > 1 ? `כולל את כל העסקים שלך באותו מספר עוסק: ${rows.map(r => r.name).join(', ')}. ` : ''}
        רווח מתחילת השנה {fmt(ytd)}{mode === 'year' && share > 0.04 ? ` (${Math.round(share * 100)}% מהשנה), ולכן לשנה מלאה בערך ${fmt(base)}` : ''}.
        {waiting.length > 0 && <> <b style={{ color: 'var(--warn)' }}>עוד לא נטען: {waiting.map(r => r.name).join(', ')}.</b></>}</div>
      <div className="mg-stats" style={{ marginBottom: 12 }}>
        <div className="mg-stat"><div className="lb">{company ? 'מס חברות' : 'מס הכנסה'} · {mode === 'year' ? 'צפוי לשנה' : 'עד היום'}</div><div className="vl">{fmt(f.tax)}</div>
          <div className="dl">{fmt(mode === 'year' ? f.tax / 12 : f.tax / Math.max(1, share * 12))} לחודש · נותר {fmt(leftTax)} אחרי מקדמות {fmt(adv)}</div></div>
        {!company && <div className="mg-stat"><div className="lb">ביטוח לאומי + מס בריאות</div><div className="vl">{fmt(bl)}</div>
          <div className="dl">ביטוח לאומי {fmt(f.ni)} · בריאות {fmt(f.health)}<br />{fmt(mode === 'year' ? bl / 12 : bl / Math.max(1, share * 12))} לחודש · נותר {fmt(leftBl)} אחרי מקדמות {fmt(advBl)}</div></div>}
        <div className="mg-stat"><div className="lb">להפריש כל חודש {company ? '' : '(שניהם)'}</div><div className="vl">{fmt(mode === 'year' ? (f.tax + bl) / 12 : (f.tax + bl) / Math.max(1, share * 12))}</div>
          <div className="dl">{Math.round(f.rate * 100)}% מהרווח{mode === 'year' && left > 0 ? ` · ${fmt(left / monthsLeft)} לחודש עד סוף השנה כדי לסגור את היתרה` : ''}</div></div>
        {!company && <div className="mg-stat"><div className="lb">מדרגת מס שולית</div><div className="vl">{Math.round((f.marginal || 0) * 100)}%</div>
          <div className="dl">כל ₪1,000 רווח נוסף ≈ {fmt(1000 * ((f.marginal || 0) + (base / 12 > TAX.ni.low ? TAX.ni.niHigh + TAX.ni.hHigh : TAX.ni.niLow + TAX.ni.hLow)))} מס וביטוח לאומי</div></div>}
      </div>
      <button className="mg-linkish" onClick={() => setOpen(o => !o)}>{open ? 'הסתר פירוט' : 'איך זה חושב?'}</button>
      {open && <div style={{ marginTop: 8 }}>
        <L l="רווח (הכנסות פחות הוצאות, לפני מע״מ)" v={f.profit} />
        {company ? <L l={`מס חברות ${Math.round(TAX.company * 100)}%`} v={f.tax} b /> : <>
          <L l="ניכוי 52% מדמי הביטוח הלאומי" v={-f.deductNi} />
          {f.other > 0 && <L l="ניכויים נוספים (פנסיה, קרן השתלמות)" v={-f.other} />}
          <L l="הכנסה חייבת" v={f.taxable} b />
          {f.steps.map((st, i) => <L key={i} l={`מדרגה ${Math.round(st.rate * 100)}%`} sub={`${fmt(st.from)}–${fmt(st.to)}`} v={st.tax} />)}
          <L l={`נקודות זיכוי (${points} × ${fmt(TAX.point)})`} v={-Math.min(f.credit, f.gross)} />
          <L l="מס הכנסה" v={f.tax} b />
          <L l="ביטוח לאומי" v={f.ni} /><L l="מס בריאות" v={f.health} />
        </>}
        <L l="סה״כ" v={f.total} b c="var(--green)" />
      </div>}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(min(170px,100%),1fr))', gap: 10, marginTop: 12 }}>
        {!company && <Field label="נקודות זיכוי"><input inputMode="decimal" value={prof.points ?? 2.25} placeholder="2.25"
          onChange={e => { const v = e.target.value.replace(/[^\d.,]/g, ''); save({ points: v }); }}
          onBlur={e => { const v = e.target.value.trim(); save({ points: v === '' ? 2.25 : pointsOf({ points: v }) }); }} /></Field>}
        <Field label={`מקדמות ${company ? 'מס' : 'מס הכנסה'} ששולמו ב-${y}`}><input inputMode="decimal" value={prof.adv?.[advKey] ?? ''} placeholder="0" onChange={e => save({ adv: { ...(prof.adv || {}), [advKey]: e.target.value } })} /></Field>
        {!company && <Field label={`מקדמות ביטוח לאומי ששולמו ב-${y}`}><input inputMode="decimal" value={prof.adv?.[`${advKey}:bl`] ?? ''} placeholder="0" onChange={e => save({ adv: { ...(prof.adv || {}), [`${advKey}:bl`]: e.target.value } })} /></Field>}
        {!company && <Field label="ניכויים בשנה (פנסיה, השתלמות)"><input inputMode="decimal" value={prof.deduct ?? ''} placeholder="0" onChange={e => save({ deduct: e.target.value })} /></Field>}
      </div>
      <div className="mg-note" style={{ marginTop: 10, fontSize: 13 }}>
        הערכה בלבד, לפי מדרגות {TAX.year} ליחיד {company ? '' : 'ושיעורי ביטוח לאומי לעצמאי'}. לא כולל הכנסות אחרות (משכורת, שכר דירה), זיכויים מיוחדים או הוצאות שלא נרשמו כאן. המספר הסופי נקבע בדוח השנתי מול רואה החשבון.
      </div>
    </div>
  );
}

export function periodOf(freq, ym) { const s = freq === 'month' ? ym : biStart(ym); return { start: s, end: freq === 'month' ? s : addMonths(s, 1) }; }

/* The last period that has ended. */
export function lastPeriod(freq, today = thisMonth()) { const cur = periodOf(freq, today); return periodOf(freq, addMonths(cur.start, -1)); }

export function authReport(rows, period, prof, tid) {
  const sum = { incNet: 0, incVat: 0, incGross: 0, expNet: 0, expVat: 0, vatBooks: 0, ytdProfit: 0, ytdTurn: 0, books: [] };
  const y = period.end.slice(0, 4), ytdTo = period.end < thisMonth() ? period.end : thisMonth();
  for (const { book, data } of rows) {
    if (!data || data.histPending) { sum.books.push({ name: book.name, ready: false }); continue; }
    const L = buildLedger(book, data), t = totals(L, period.start, period.end), ytd = totals(L, `${y}-01`, ytdTo);
    sum.incNet += t.incNet; sum.incVat += t.incVat; sum.incGross += t.incGross; sum.expNet += t.expNet; sum.expVat += t.expVat;
    if (L.rate > 0) sum.vatBooks++;
    sum.ytdProfit += ytd.profit; sum.ytdTurn += ytd.incNet; sum.books.push({ name: book.name, ready: true });
  }
  const months = nMonths(period.start, period.end);
  const company = isCompanyId(tid);
  /* The year so far, carried to a full year, for estimates. */
  const share = Math.max(0.08, Math.min(1, ytdTo === thisMonth() ? yearShare() : nMonths(`${y}-01`, ytdTo) / 12));
  const f = taxForecast(sum.ytdProfit / share, { points: pointsOf(prof), other: Number(prof.deduct) || 0, company });
  const rateIn = Number(prof.advRate?.[tid]);
  const estRate = sum.ytdTurn > 0 ? f.tax / (sum.ytdTurn / share) : 0;
  const advRate = rateIn > 0 ? rateIn / 100 : estRate;
  const blIn = Number(prof.blMonthly?.[tid]);
  const blMonth = company ? 0 : blIn > 0 ? blIn : (f.ni + f.health) / 12;
  const lines = [
    sum.vatBooks ? { k: 'vat', label: 'מע״מ', amount: r2(sum.incVat - sum.expVat), to: 'רשות המסים (מע״מ)',
      detail: `עסקאות ${fmt(sum.incNet)} · מע״מ עסקאות ${fmt(sum.incVat)} · מע״מ תשומות ${fmt(sum.expVat)}` } : null,
    { k: 'tax', label: company ? 'מקדמת מס חברות' : 'מקדמת מס הכנסה', amount: r2(Math.max(0, sum.incNet) * advRate), to: 'מס הכנסה', est: !(rateIn > 0),
      detail: `מחזור ${fmt(sum.incNet)} × ${(advRate * 100).toFixed(1)}%${rateIn > 0 ? ' (מהודעת מס הכנסה)' : ' (הערכה לפי צפי המס: הזן את השיעור מהפנקס)'}` },
    company ? null : { k: 'bl', label: 'ביטוח לאומי + מס בריאות', amount: r2(blMonth * months), to: 'ביטוח לאומי', est: !(blIn > 0),
      detail: `${fmt(blMonth)} לחודש × ${months}${blIn > 0 ? ' (מהודעת ביטוח לאומי)' : ' (הערכה לפי צפי המס: הזן את המקדמה החודשית)'}` },
  ].filter(Boolean);
  return { period, months, lines, total: r2(lines.reduce((a, l) => a + l.amount, 0)), books: sum.books, partial: sum.books.some(b => !b.ready) };
}

export function AuthPayTab({ book, rows, onLoad, flash }) {
  const tid = digitsOf(book.taxId) || book.id;
  const [prof, setProf] = useState(() => lsGet(TAX_PROFILE_KEY, {}) || {});
  const save = (o) => { const n = { ...prof, ...o }; setProf(n); try { lsSet(TAX_PROFILE_KEY, n); } catch {} };
  const freq = prof.freq?.[tid] || 'bi';
  const [ym, setYm] = useState(() => lastPeriod(freq).start);
  useEffect(() => { onLoad?.(); }, []);
  const period = periodOf(freq, ym);
  const rep = authReport(rows, period, prof, tid);
  const pk = `${tid}:${period.start}:${period.end}`;
  const acct = prof.acct?.[pk] || {};
  const setAcct = (k, v) => save({ acct: { ...(prof.acct || {}), [pk]: { ...acct, [k]: v } } });
  const diffOf = (l) => acct[l.k] === undefined || acct[l.k] === '' ? null : r2(Number(acct[l.k]) - l.amount);
  const ended = period.end < thisMonth();
  const csv = () => downloadCSV(`payments-${book.name}-${period.start}_${period.end}.csv`, [
    ['תשלומים לרשויות', periodLabel(period), book.legalName || book.name, book.taxId || ''], [],
    ['תשלום', 'לפי המערכת', 'לפי רו״ח', 'הפרש', 'פירוט'],
    ...rep.lines.map(l => [l.label, l.amount, acct[l.k] ?? '', diffOf(l) ?? '', l.detail]), ['סה״כ', rep.total]]);
  const print = () => printHTML(`<!doctype html><html dir="rtl"><head><meta charset="utf-8"><title>תשלומים לרשויות</title>
    <style>body{font-family:Arial;padding:28px}table{border-collapse:collapse;width:100%}td,th{border:1px solid #ccc;padding:8px;text-align:right}th{background:#f3efe6}.n{direction:ltr;text-align:left}</style></head><body>
    <h2>תשלומים לרשויות · ${periodLabel(period)}</h2><div>${book.legalName || book.name} · ${book.taxId || ''} · לתשלום עד ${dueOf(period)} (בדרך כלל)</div><br>
    <table><tr><th>תשלום</th><th>לפי המערכת</th><th>לפי רו״ח</th><th>הפרש</th><th>פירוט</th></tr>
    ${rep.lines.map(l => `<tr><td>${l.label}${l.est ? ' (הערכה)' : ''}</td><td class="n">${fmt(l.amount)}</td><td class="n">${acct[l.k] ? fmt(acct[l.k]) : ''}</td><td class="n">${diffOf(l) === null ? '' : fmt(diffOf(l))}</td><td>${l.detail}</td></tr>`).join('')}
    <tr><th>סה״כ</th><th class="n">${fmt(rep.total)}</th><th></th><th></th><th></th></tr></table>
    <p style="font-size:12px;color:#666">הופק ב-Tizon Finance ${VERSION}. הערכה לבקרה פנימית בלבד; הסכומים לתשלום הם אלה שבהודעות הרשויות ומרואה החשבון.</p></body></html>`);
  return (
    <div data-tour="pay-auth">
      <div style={{ ...row, marginBottom: 12 }}>
        <Field label="תדירות"><select value={freq} onChange={e => { save({ freq: { ...(prof.freq || {}), [tid]: e.target.value } }); setYm(lastPeriod(e.target.value).start); }}>
          <option value="bi">דו-חודשי</option><option value="month">חודשי</option></select></Field>
        <Field label="תקופה"><input type="month" value={ym} onChange={e => e.target.value && setYm(e.target.value)} /></Field>
        <button className="mg-btn ghost sm keep" onClick={() => setYm(addMonths(period.start, -1))}>‹ קודמת</button>
        <button className="mg-btn ghost sm keep" onClick={() => setYm(addMonths(period.end, 1))}>הבאה ›</button>
      </div>
      <div className="mg-card" style={{ marginBottom: 14 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
          <h3 style={{ margin: 0 }}>לתשלום לרשויות · {periodLabel(period)}</h3>
          <span style={{ color: ended ? 'var(--ink)' : 'var(--warn)', fontSize: 14, fontWeight: 700 }}>{ended ? `לתשלום עד ${dueOf(period)} (בדרך כלל)` : 'התקופה עוד לא הסתיימה: הסכומים עד היום'}</span>
        </div>
        {(rows.length > 1 || rep.partial) && <div style={{ fontSize: 13, color: 'var(--muted)', margin: '6px 0' }}>
          {rows.length > 1 ? `כולל את כל העסקים שלך במספר עוסק ${book.taxId}: ${rows.map(r => r.book.name).join(', ')}. ` : ''}
          {rep.partial && <b style={{ color: 'var(--warn)' }}>עוד נטען: {rep.books.filter(b => !b.ready).map(b => b.name).join(', ')}.</b>}</div>}
        <div className="mg-tblwrap" style={{ marginTop: 10 }}><table className="mg-tbl">
          <thead><tr><th>תשלום</th><th>לפי המערכת</th><th>לפי רו״ח (הזן)</th><th>בדיקה</th></tr></thead>
          <tbody>{rep.lines.map(l => { const d = diffOf(l); return (
            <tr key={l.k}>
              <td className="stack"><span><b>{l.label}</b>{l.est && <span className="mg-chip warn" style={{ marginInlineStart: 6 }}>הערכה</span>}</span>
                <div style={{ fontSize: 12.5, color: 'var(--muted)', fontWeight: 400 }}>{l.detail}</div></td>
              <td><b dir="ltr">{fmt(l.amount)}</b></td>
              <td><input inputMode="decimal" style={{ maxWidth: 130 }} value={acct[l.k] ?? ''} placeholder="—" onChange={e => setAcct(l.k, e.target.value)} /></td>
              <td>{d === null ? <span style={{ color: 'var(--muted)' }}>—</span> : Math.abs(d) <= 1 ? <span style={{ color: 'var(--green)', fontWeight: 800 }}>✓ תואם</span>
                : <span style={{ color: 'var(--bad)', fontWeight: 800 }}>⚠ הפרש {fmt(d)}</span>}</td>
            </tr>); })}
            <tr><td><b>סה״כ</b></td><td><b dir="ltr">{fmt(rep.total)}</b></td>
              <td>{Object.values(acct).some(v => v !== '') ? <b dir="ltr">{fmt(Object.values(acct).reduce((a, v) => a + (Number(v) || 0), 0))}</b> : ''}</td><td></td></tr>
          </tbody></table></div>
        <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
          <button className="mg-btn ghost sm" onClick={print}>🖨 הדפסה / PDF</button>
          <button className="mg-btn ghost sm" onClick={csv}>⬇ ייצוא</button>
        </div>
        {rep.lines.some(l => diffOf(l) !== null && Math.abs(diffOf(l)) > 1) && <div className="mg-note warn" style={{ marginTop: 10, fontSize: 14 }}>
          יש הפרש מול רואה החשבון. סיבות נפוצות: הוצאה או חשבונית שלא נרשמו כאן (או נרשמו פעמיים), מסמך בתאריך של תקופה אחרת, שיעור מקדמה שהשתנה, או הוצאה שהוכרה אחרת (רכב, בית). כדאי להשוות את רשימת ההוצאות של התקופה.</div>}
      </div>
      <div className="mg-card">
        <b>מה כתוב בהודעות שלך</b>
        <div style={{ fontSize: 13, color: 'var(--muted)', margin: '4px 0 10px' }}>עם הנתונים האלה הדוח מחשב בדיוק כמו הרשויות. בלעדיהם הוא מעריך לפי צפי המס.</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(min(200px,100%),1fr))', gap: 10 }}>
          <Field label="שיעור מקדמת מס הכנסה (%)"><input inputMode="decimal" value={prof.advRate?.[tid] ?? ''} placeholder="למשל 5" onChange={e => save({ advRate: { ...(prof.advRate || {}), [tid]: e.target.value } })} /></Field>
          {!isCompanyId(tid) && <Field label="מקדמת ביטוח לאומי לחודש (₪)"><input inputMode="decimal" value={prof.blMonthly?.[tid] ?? ''} placeholder="מהודעת ביטוח לאומי" onChange={e => save({ blMonthly: { ...(prof.blMonthly || {}), [tid]: e.target.value } })} /></Field>}
        </div>
        <div className="mg-note" style={{ marginTop: 10, fontSize: 13 }}>בקרה פנימית בלבד. הסכום לתשלום הוא מה שבהודעות הרשויות ומה שרואה החשבון מגיש. בכל סוף חודש הדוח של התקופה שהסתיימה נשלח גם במייל הארכיון החודשי.</div>
      </div>
    </div>
  );
}

export function PnlTab({ totals, supName, book, taxRows, onLoadSiblings }) {
  const y = new Date().getFullYear();
  const [from, setFrom] = useState(`${y}-01`);
  const [to, setTo] = useState(thisMonth());
  const t = totals(from, to);
  const group = (list, key) => {
    const g = {};
    list.forEach(x => { const k = key(x); g[k] = (g[k] || 0) + (x.gross - x.vat); });
    return Object.entries(g).sort((a, b) => b[1] - a[1]);
  };
  const incBy = group(t.inc, i => i.cat || 'אחר');
  const expBy = group(t.exp, e => e.cat || 'אחר');
  const supBy = group(t.exp.filter(e => e.supplierId || e.supplierName), e => supName(e.supplierId) || e.supplierName).slice(0, 8);
  const margin = t.incNet ? Math.round(t.profit / t.incNet * 100) : 0;
  const Line = ({ l, v, strong, color }) => (
    <div style={{ display: 'flex', justifyContent: 'space-between', padding: '8px 0', borderBottom: '1px solid #f0ebe0', fontWeight: strong ? 800 : 400, color }}>
      <span>{l}</span><span dir="ltr">{fmt(v)}</span></div>
  );
  return (
    <>
      {taxRows && <TaxForecast book={book} rows={taxRows} onLoad={onLoadSiblings} />}
      <div data-tour="pnl-range" style={{ ...row, marginBottom: 14 }}>
        <Field label="מחודש"><input type="month" value={from} onChange={e => e.target.value && setFrom(e.target.value)} /></Field>
        <Field label="עד חודש"><input type="month" value={to} onChange={e => e.target.value && setTo(e.target.value)} /></Field>
        <button className="mg-btn ghost sm keep" onClick={() => downloadCSV(`pnl-${book.name}-${from}_${to}.csv`, [
          ['דוח רווח והפסד', book.legalName || book.name, `${from} עד ${to}`], [],
          ['הכנסות לפי קטגוריה'], ...incBy.map(([k, v]) => [k, r2(v)]), ['סה״כ הכנסות', r2(t.incNet)], [],
          ['הוצאות לפי קטגוריה'], ...expBy.map(([k, v]) => [k, r2(v)]), ['סה״כ הוצאות', r2(t.expNet)], [],
          ['רווח', r2(t.profit)]
        ])}>⬇ ייצוא</button>
        <button className="mg-btn ghost sm keep" onClick={() => downloadCSV(`ledger-${book.name}-${from}_${to}.csv`, [
          ['סוג', 'תאריך', 'תיאור', 'קטגוריה', 'ספק / מקור', 'מסמך', 'אמצעי תשלום', 'לפני מע״מ', 'מע״מ', 'סה״כ'],
          ...t.inc.map(i => ['הכנסה', i.date, i.desc, i.cat, i.src === 'shop' ? 'חנות' : 'ידני', i.docNo, i.pay, r2(i.gross - i.vat), i.vat, i.gross]),
          ...t.exp.map(e => ['הוצאה', e.date, e.desc, e.cat, supName(e.supplierId) || e.supplierName || '', e.docNo, e.pay, r2(e.gross - e.vat), e.vat, e.gross]),
        ])}>⬇ כל התנועות לרואה החשבון</button>
      </div>
      <div data-tour="pnl-cards" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(min(300px,100%),1fr))', gap: 16 }}>
        <div className="mg-card">
          <h3 style={{ marginTop: 0 }}>תמצית · {monthName(from)} עד {monthName(to)}</h3>
          <Line l="הכנסות (לפני מע״מ)" v={t.incNet} color="var(--green2)" />
          <Line l="הוצאות (לפני מע״מ)" v={-t.expNet} color="#b8641c" />
          <Line l="רווח" v={t.profit} strong color={t.profit < 0 ? 'var(--bad)' : 'var(--green)'} />
          <div style={{ fontSize: 13, color: 'var(--muted)', marginTop: 8 }}>שיעור רווח: {margin}%</div>
        </div>
        <div className="mg-card">
          <h3 style={{ marginTop: 0 }}>הכנסות לפי קטגוריה</h3>
          {incBy.map(([k, v]) => <Line key={k} l={k} v={v} />)}
          {!incBy.length && <div className="mg-empty">אין הכנסות בטווח.</div>}
        </div>
        <div className="mg-card">
          <h3 style={{ marginTop: 0 }}>הוצאות לפי קטגוריה</h3>
          {expBy.map(([k, v]) => (
            <div key={k} style={{ padding: '6px 0' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 14 }}><span>{k}</span><span dir="ltr">{fmt(v)}</span></div>
              <div style={{ height: 6, background: '#f0ebe0', borderRadius: 4, marginTop: 4 }}>
                <div style={{ width: `${t.expNet ? v / t.expNet * 100 : 0}%`, height: '100%', background: '#d9822b', borderRadius: 4 }} /></div>
            </div>
          ))}
          {!expBy.length && <div className="mg-empty">אין הוצאות בטווח.</div>}
        </div>
        {supBy.length > 0 && <div className="mg-card">
          <h3 style={{ marginTop: 0 }}>ספקים מובילים</h3>
          {supBy.map(([k, v]) => <Line key={k} l={k} v={v} />)}
        </div>}
      </div>
    </>
  );
}

/* ------------------------------------------------------------------- ייבוא */
/* The old ERP (tizon-event) kept everything in one Realtime Database node.
   Copied into this book under ids built from the old ones, so a second run
   skips what is already here. Its amounts never separated VAT. */
export function ImportTab({ book, data, cols, flash, onDone, onDeleteBook, onLog, server }) {
  const [old, setOld] = useState(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [pick, setPick] = useState({ incomes: true, expenses: true, suppliers: true });

  const fetchOld = async () => {
    setBusy(true); setErr('');
    try {
      const res = await fetch(OLD_ERP_URL);
      if (!res.ok) throw new Error(res.status === 401 ? 'המערכת הישנה דורשת הרשאה' : 'שגיאה ' + res.status);
      const d = await res.json();
      if (!d) throw new Error('המערכת הישנה ריקה');
      const arr = (x) => Array.isArray(x) ? x.filter(Boolean) : x && typeof x === 'object' ? Object.values(x) : [];
      setOld({ incomes: arr(d.incomes), expenses: arr(d.expenses), suppliers: arr(d.suppliers), customers: arr(d.customers) });
    } catch (e) { setErr(String(e.message || e)); }
    setBusy(false);
  };

  const run = async () => {
    setBusy(true);
    const have = new Set([...(data.incomes || []), ...(data.expenses || []), ...(data.suppliers || [])].map(x => x.id));
    const put = async (col, rec) => { try { await withTimeout(col.put(rec.id, clean(rec)), 12000); return 1; } catch { return 0; } };
    let n = 0, skipped = 0;
    if (pick.suppliers) for (const s of old.suppliers) {
      const id = 'erp_sup_' + s.id;
      if (have.has(id)) { skipped++; continue; }
      n += await put(cols.suppliers, { id, name: s.name || '', phone: s.phone || '', email: s.email || '', taxId: '',
                                       cat: 'אחר', notes: s.service || '', review: true, src: 'erp' });
    }
    if (pick.incomes) for (const i of old.incomes) {
      const id = 'erp_inc_' + i.id;
      if (have.has(id)) { skipped++; continue; }
      n += await put(cols.incomes, { id, src: 'erp', date: d10(i.date), desc: i.desc || 'הכנסה מהמערכת הישנה',
                                     cat: 'אחר', pay: i.status || '', gross: r2(i.totalAmount), docNo: '', review: true });
    }
    if (pick.expenses) for (const e of old.expenses) {
      const id = 'erp_exp_' + e.id;
      if (have.has(id)) { skipped++; continue; }
      n += await put(cols.expenses, { id, src: 'erp', date: d10(e.date), desc: e.desc || 'הוצאה מהמערכת הישנה',
                                      cat: EXP_CATS.includes(e.cat) ? e.cat : 'אחר',
                                      ...(e.cat && !EXP_CATS.includes(e.cat) ? { oldCat: e.cat } : {}),
                                      pay: '', gross: r2(e.totalAmount), vat: 0, vatMode: 'none', docNo: '', hasDoc: false, review: true });
    }
    setBusy(false);
    flash(`יובאו ${n} רשומות${skipped ? ` · ${skipped} כבר היו` : ''}`);
    onDone();
  };

  return (
    <>
      <ICountLive book={book} data={data} cols={cols} flash={flash} onDone={onDone} onLog={onLog} server={server} />
      <ICountImport book={book} data={data} cols={cols} flash={flash} onDone={onDone} onLog={onLog} />
      <div data-tour="imp-erp" className="mg-card" style={{ marginBottom: 16 }}>
        <h3 style={{ marginTop: 0 }}>ייבוא מה-ERP הישן</h3>
        <p style={{ marginTop: 0 }}>מעתיק לעסק הזה את ההכנסות, ההוצאות והספקים מהמערכת הקודמת (tizon-event). המערכת הישנה לא נפגעת, והרצה חוזרת לא מכפילה.</p>
        {!old && <button className="mg-btn" disabled={busy} onClick={fetchOld}>{busy ? 'קורא…' : 'קרא את המערכת הישנה'}</button>}
        {err && <div className="mg-note bad" style={{ marginTop: 10 }}>לא הצלחתי לקרוא: {err}</div>}
        {old && <>
          <div className="mg-stats" style={{ margin: '12px 0' }}>
            <div className="mg-stat"><div className="lb">הכנסות</div><div className="vl">{old.incomes.length}</div>
              <div className="dl">{fmt(old.incomes.reduce((a, i) => a + (Number(i.totalAmount) || 0), 0))}</div></div>
            <div className="mg-stat"><div className="lb">הוצאות</div><div className="vl">{old.expenses.length}</div>
              <div className="dl">{fmt(old.expenses.reduce((a, i) => a + (Number(i.totalAmount) || 0), 0))}</div></div>
            <div className="mg-stat"><div className="lb">ספקים</div><div className="vl">{old.suppliers.length}</div></div>
            <div className="mg-stat"><div className="lb">לקוחות</div><div className="vl">{old.customers.length}</div><div className="dl">לא מיובאים</div></div>
          </div>
          <div style={{ display: 'flex', gap: 16, marginBottom: 12 }}>
            {[['incomes', 'הכנסות'], ['expenses', 'הוצאות'], ['suppliers', 'ספקים']].map(([k, l]) => (
              <label key={k} style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                <input type="checkbox" style={{ width: 'auto' }} checked={pick[k]} onChange={e => setPick(p => ({ ...p, [k]: e.target.checked }))} />{l}</label>
            ))}
          </div>
          <div className="mg-note warn" style={{ marginBottom: 12 }}>
            במערכת הישנה הסכומים נשמרו בלי פירוק מע״מ. ההוצאות ייכנסו בלי מע״מ לקיזוז ויסומנו "לבדיקה". פותחים כל אחת ומעדכנים.
            אם חלק מההכנסות הישנות הן מכירות שכבר נמשכות מהחנות, מוחקים אותן כדי שלא ייספרו פעמיים.
          </div>
          <button className="mg-btn" disabled={busy} onClick={run}>{busy ? 'מייבא…' : 'ייבא לעסק הזה'}</button>
        </>}
      </div>
      <div data-tour="imp-danger" className="mg-card" style={{ borderColor: '#f0c9c5' }}>
        <h3 style={{ marginTop: 0, color: 'var(--bad)' }}>מחיקת העסק</h3>
        <p style={{ marginTop: 0 }}>מוחק את הספר ואת כל ההכנסות, ההוצאות, הספקים ושורות הבנק שלו. ההזמנות בחנות לא נפגעות.</p>
        <button className="mg-btn danger" onClick={onDeleteBook}>מחק את העסק</button>
      </div>
    </>
  );
}
