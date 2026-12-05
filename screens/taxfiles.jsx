/* Tizon Finance · taxfiles (split from App.jsx; see core.jsx for what is shared) */
import React, { useState, useMemo, useRef } from 'react';
import { DB, DOC_TYPES, EXP_RANGES, Field, LOG_ACTIONS, SHEET_ORDER, SOFT_KEY, VERSION, digitsOf, downloadCSV, exportAll, fmt, grid, heDate, lsGet, lsSet, row, saveBytes, thisMonth, todayIso } from '../core.jsx';
import { printHTML } from './docs.jsx';
import { buildUnified, expRange, exportSheets, registrationSample, sheetsToXlsx } from './unified.jsx';

export function ExportTab({ book, data, ledger, flash, onLog, onSub, user }) {
  const [rk, setRk] = useState('year');
  const [cf, setCf] = useState(`${thisMonth().slice(0, 4)}-01-01`);
  const [ct, setCt] = useState(todayIso());
  const [withTest, setWithTest] = useState(false);
  const [busy, setBusy] = useState('');
  const [one, setOne] = useState('docs');
  const [from, to] = expRange(rk) || [cf, ct];
  const S = useMemo(() => exportSheets(book, data, ledger, from, to, withTest), [book, data, ledger, from, to, withTest]);
  /* File names in plain Latin letters: every browser and mail program keeps them as they are. */
  const safe = 'Tizon-' + ((digitsOf(book.taxId) || 'books') + '-' + String(book.id || '').slice(0, 6)).replace(/[^\w-]/g, '');
  const tag = rk === 'all' ? 'all' : `${from}_${to}`;
  const osek = digitsOf(book.taxId), osekOk = osek.length === 9;
  const liveDocs = (data.documents || []).filter(d => d.series === 'live' && d.date >= from && d.date <= to);
  const n = (k) => Math.max(0, S[k].rows.length - 1);
  const go = async (what, fn) => { setBusy(what); try { await fn(); } catch (e) { console.error(e); flash('הייצוא נכשל: ' + (e.message || e)); } setBusy(''); };

  const excel = () => go('xlsx', async () => {
    saveBytes(`${safe}-${tag}.xlsx`, await sheetsToXlsx(S, SHEET_ORDER), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    flash('קובץ Excel ירד');
  });
  const unified = () => go('of', async () => {
    const { zipSync } = await import('fflate');
    const u = buildUnified(book, liveDocs, lsGet(SOFT_KEY, book.software || {}), from, to, { ledger });
    saveBytes(`OPENFRMT-${osek}-${from}_${to}.zip`, zipSync({ [`${u.dir}/INI.TXT`]: u.ini, [`${u.dir}/BKMVDATA.TXT`]: u.data }), 'application/zip');
    await onLog?.({ action: 'export-unified', title: `${from} עד ${to} · ${liveDocs.length} מסמכים`, series: 'live' });
    flash(u.dups.length ? `מבנה אחיד ירד · ${u.counts.total} רשומות · ⚠ ${u.dups.length} מסמכים עם מספר כפול לא נכנסו (פרטים בלשונית רשות המסים)` : `מבנה אחיד ירד · ${u.counts.total} רשומות`);
  });
  const pack = () => go('pack', async () => {
    const { zipSync, strToU8 } = await import('fflate');
    const files = { [`${safe}-${tag}.xlsx`]: await sheetsToXlsx(S, SHEET_ORDER) };
    const csvU8 = (rows) => strToU8('﻿' + rows.map(r => r.map(c => { const s = String(c ?? ''); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }).join(',')).join('\r\n'));
    for (const k of SHEET_ORDER) if (k !== 'summary' && n(k)) files[`csv/${k}-${S[k].name}.csv`] = csvU8(S[k].rows);
    let ofLine = 'מבנה אחיד: לא הופק (חסר מספר עוסק בן 9 ספרות)';
    if (osekOk) {
      const u = buildUnified(book, liveDocs, lsGet(SOFT_KEY, book.software || {}), from, to, { ledger });
      files[`${u.dir}/INI.TXT`] = u.ini; files[`${u.dir}/BKMVDATA.TXT`] = u.data;
      ofLine = `מבנה אחיד: ${u.dir} · ${u.counts.total} רשומות`;
    }
    const sm = S.summary.rows.filter(r => r[0]).map(r => `${r[0]}: ${typeof r[1] === 'number' && /מע״מ|לפני|רווח/.test(r[0]) ? fmt(r[1]) : r[1]}`);
    files['README.txt'] = strToU8([`חבילה לרואה החשבון · ${book.legalName || book.name}`, '', ...sm, '', ofLine, '',
      'בתוך החבילה: קובץ Excel עם גיליון לכל רשימה, אותן רשימות כ-CSV, וקבצי המבנה האחיד (INI.TXT + BKMVDATA.TXT).'].join('\r\n'));
    saveBytes(`accountant-${safe}-${tag}.zip`, zipSync(files), 'application/zip');
    await onLog?.({ action: 'export-pack', title: `${from} עד ${to}` });
    flash('החבילה ירדה');
  });
  const csvOne = () => downloadCSV(`${one}-${safe}-${tag}.csv`, S[one].rows);
  const backup = () => go('json', async () => {
    const all = await exportAll(user?.email);
    all.books = all.books.filter(b => b.id === book.id);
    saveBytes(`backup-${safe}-${todayIso()}.json`, new TextEncoder().encode(JSON.stringify(all)), 'application/json');
    flash('הגיבוי ירד');
  });

  return (<>
    <div data-tour="exp-range" className="mg-card" style={{ marginBottom: 16 }}>
      <h3 style={{ marginTop: 0 }}>⬇ ייצוא נתונים</h3>
      <div className="exp-ranges">{EXP_RANGES.map(([k, l]) => <button key={k} className={'mg-chipbtn' + (rk === k ? ' on' : '')} onClick={() => setRk(k)}>{l}</button>)}</div>
      {rk === 'custom' && <div style={{ ...row, marginTop: 10 }}>
        <Field label="מתאריך"><input type="date" value={cf} onChange={e => setCf(e.target.value)} /></Field>
        <Field label="עד תאריך"><input type="date" value={ct} onChange={e => setCt(e.target.value)} /></Field></div>}
      <div style={{ fontSize: 13, color: 'var(--muted)', marginTop: 10 }}>
        {rk === 'all' ? 'כל התקופה' : `${heDate(from)} עד ${heDate(to)}`} · {n('docs')} מסמכים · {n('income')} הכנסות · {n('expenses')} הוצאות</div>
      <label style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8, fontSize: 14 }}>
        <input type="checkbox" style={{ width: 'auto' }} checked={withTest} onChange={e => setWithTest(e.target.checked)} /> לכלול מסמכי ניסיון</label>
    </div>

    <div className="exp-grid">
      <div data-tour="exp-excel" className="mg-card exp-card">
        <div className="exp-ic">📊</div><h3>Excel מלא</h3>
        <p>קובץ אחד, גיליון לכל רשימה: סיכום, מסמכים ושורותיהם, תקבולים, הכנסות, הוצאות, מע״מ ורווח לפי חודש, פקודות יומן, מאזן בוחן, לקוחות, ספקים, פריטים ובנק. מימין לשמאל, עם סינון בכותרות.</p>
        <button className="mg-btn keep" disabled={!!busy} onClick={excel}>{busy === 'xlsx' ? 'מכין…' : '⬇ הורד Excel'}</button>
      </div>
      <div data-tour="exp-pack" className="mg-card exp-card">
        <div className="exp-ic">🗂</div><h3>חבילה לרואה החשבון</h3>
        <p>קובץ ZIP אחד לשליחה: ה-Excel, כל רשימה גם כ-CSV, וקבצי מבנה אחיד עם פקודות היומן. את זה שולחים לששון בסוף תקופה.</p>
        <button className="mg-btn keep" disabled={!!busy} onClick={pack}>{busy === 'pack' ? 'אורז…' : '⬇ הורד חבילה'}</button>
      </div>
      <div data-tour="exp-unified" className="mg-card exp-card">
        <div className="exp-ic">🏛</div><h3>מבנה אחיד</h3>
        <p>INI.TXT ו-BKMVDATA.TXT לפי הוראה 1.31, כולל פקודות יומן (B100/B110). הקובץ שמבקר מס מבקש, וגם תוכנות אחרות (iCount, חשבשבת, ריווחית) יודעות לקלוט אותו.</p>
        {!osekOk && <div className="mg-note bad" style={{ marginBottom: 8 }}>חסר מספר עוסק בן 9 ספרות בהגדרות העסק.</div>}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="mg-btn keep" disabled={!!busy || !osekOk} onClick={unified}>{busy === 'of' ? 'מפיק…' : `⬇ הפק (${liveDocs.length} מסמכים)`}</button>
          <button className="mg-btn ghost sm" onClick={() => onSub('tax')}>פלט סיכום ורישום ←</button></div>
      </div>
      <div data-tour="exp-csv" className="mg-card exp-card">
        <div className="exp-ic">📄</div><h3>רשימה אחת כ-CSV</h3>
        <p>לכל תוכנה, לגוגל שיטס או לייבוא במקום אחר. נפתח בעברית תקינה גם ב-Excel.</p>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <select value={one} onChange={e => setOne(e.target.value)} style={{ flex: '1 1 160px', width: 'auto' }}>
            {SHEET_ORDER.filter(k => k !== 'summary').map(k => <option key={k} value={k}>{S[k].name} ({n(k)})</option>)}</select>
          <button className="mg-btn keep" disabled={!n(one)} onClick={csvOne}>⬇ CSV</button></div>
      </div>
      <div data-tour="exp-backup" className="mg-card exp-card">
        <div className="exp-ic">💾</div><h3>גיבוי מלא של העסק</h3>
        <p>כל הרשומות של העסק, בלי קשר לתקופה, בקובץ JSON שאפשר לשחזר ממנו (גיבוי וענן ← שחזור).</p>
        <button className="mg-btn ghost keep" disabled={!!busy} onClick={backup}>{busy === 'json' ? 'מכין…' : '⬇ הורד גיבוי'}</button>
      </div>
    </div>
  </>);
}

export function TaxTab({ book, docs, log, ro, onLog, flash, ledger, items = [] }) {
  const [withJournal, setWithJournal] = useState(false);
  const y = new Date().getFullYear();
  const [from, setFrom] = useState(`${y}-01-01`);
  const [to, setTo] = useState(todayIso());
  const [withTest, setWithTest] = useState(false);
  const [withItems, setWithItems] = useState(false);
  const [soft, setSoft] = useState(() => {
    const mine = Object.fromEntries(Object.entries(lsGet(SOFT_KEY, {})).filter(([, v]) => v));
    return { regNo: '', makerId: '', makerName: 'Tizon Health', ...(book.software || {}), ...mine };
  });
  const [last, setLast] = useState(null);
  const osekOk = String(book.taxId || '').replace(/\D/g, '').length === 9;
  /* Only what this software issued: never history imported from iCount. */
  const pick = docs.filter(d => d.date >= from && d.date <= to && (d.series === 'live' || (withTest && d.series === 'test')));

  const run = async () => {
    const { zipSync } = await import('fflate');
    const u = buildUnified(book, pick, soft, from, to, { ...(withJournal && ledger ? { ledger } : {}), ...(withItems ? { items } : {}) });
    const zip = zipSync({ [`${u.dir}/INI.TXT`]: u.ini, [`${u.dir}/BKMVDATA.TXT`]: u.data });
    saveBytes(`OPENFRMT-${String(book.taxId).replace(/\D/g, '')}-${from}_${to}.zip`, zip, 'application/zip');
    setLast({ ...u, from, to, sample: false });
    await onLog({ action: 'export-unified', title: `${from} עד ${to} · ${pick.length} מסמכים${withTest ? ' (כולל ניסיון)' : ''}`, series: withTest ? 'test' : 'live' });
    flash(`הקבצים ירדו · ${u.counts.total} רשומות`);
  };
  /* The sample for the registration request: every record type, ten of each document. */
  const sample = async () => {
    const { zipSync } = await import('fflate');
    const smp = registrationSample(book, from, to, items);
    const u = buildUnified(book, smp.docs, soft, from, to, { ledger: smp.ledger, items: smp.items });
    saveBytes(`OPENFRMT-SAMPLE-${String(book.taxId).replace(/\D/g, '')}-${from}_${to}.zip`, zipSync({ [`${u.dir}/INI.TXT`]: u.ini, [`${u.dir}/BKMVDATA.TXT`]: u.data }), 'application/zip');
    setLast({ ...u, from, to, sample: true });
    await onLog({ action: 'export-unified', title: `קובץ דוגמה לרישום · ${smp.docs.length} מסמכים`, series: 'test' });
    flash(`קובץ הדוגמה ירד · ${smp.docs.length} מסמכים · ${u.counts.total} רשומות. עכשיו: סימולטור, ואחר כך "פלט סיכום".`);
  };
  const printSummary = () => {
    if (!last) return;
    const lf = last.from || from, lt = last.to || to;
    const rows = Object.entries(last.byType).map(([t, v]) => `<tr><td>${t}</td><td>${DOC_TYPES[t]?.label || ''}</td><td>${v.count}</td><td>${v.total.toFixed(2)}</td></tr>`).join('');
    const recRows = ['A100', 'B100', 'B110', 'C100', 'D110', 'D120', 'M100', 'Z900'].filter(k => last.counts[k]).map(k => `<tr><td>${k}</td><td>${last.counts[k]}</td></tr>`).join('');
    printHTML(`<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><title>הפקת קבצים במבנה אחיד</title>
<style>body{font-family:Arial;margin:30px;font-size:13px}table{border-collapse:collapse;margin:10px 0 20px}td,th{border:1px solid #999;padding:6px 10px;text-align:right}h2{margin:0 0 6px}</style></head><body>
<h2>הפקת קבצים במבנה אחיד</h2>
<div style="border:2px solid #2f7d5b;color:#2f7d5b;padding:8px 12px;display:inline-block;margin:6px 0 10px;font-weight:bold">✓ הפקת הקבצים במבנה אחיד הסתיימה בהצלחה${last.sample ? ' (קובץ דוגמה לבקשת רישום התוכנה)' : ''}</div>
<div>מספר עוסק: <b>${esc(book.taxId)}</b> · שם העסק: <b>${esc(book.legalName || book.name)}</b></div>
<div>טווח: ${heDate(lf)} עד ${heDate(lt)} · תאריך ושעת הפקה: ${new Date().toLocaleString('he-IL')}</div>
<div>נתיב: ${esc(last.dir.replace(/\//g, '\\'))} · תוכנה: Tizon Finance ${VERSION} · מספר רישום: ${esc(soft.regNo || 'טרם נרשמה')}</div>
<h3>סיכום רשומות בקובץ BKMVDATA</h3><table><tr><th>סוג רשומה</th><th>כמות</th></tr>${recRows}<tr><td><b>סה״כ</b></td><td><b>${last.counts.total}</b></td></tr></table>
<h3>סיכום מסמכים לפי סוג</h3><table><tr><th>קוד</th><th>סוג מסמך</th><th>כמות</th><th>סה״כ (ש״ח)</th></tr>${rows}</table>
${last.journal ? (() => { const acc = [...last.journal.accounts].filter(a => a.dr || a.cr).sort((a, b) => String(a.key).localeCompare(String(b.key)));
  const dr = acc.reduce((x, a) => x + a.dr, 0), cr = acc.reduce((x, a) => x + a.cr, 0);
  return `<h3>מאזן בוחן תנועות</h3><table><tr><th>חשבון</th><th>שם</th><th>קבוצה</th><th>חובה</th><th>זכות</th><th>יתרה</th></tr>${acc.map(a => `<tr><td>${esc(a.key)}</td><td>${esc(a.name)}</td><td>${esc(a.tbName || '')}</td><td>${a.dr.toFixed(2)}</td><td>${a.cr.toFixed(2)}</td><td>${(Math.abs(a.dr - a.cr) < 0.005 ? 0 : a.dr - a.cr).toFixed(2)}</td></tr>`).join('')}<tr><td colspan="3"><b>סה״כ</b></td><td><b>${dr.toFixed(2)}</b></td><td><b>${cr.toFixed(2)}</b></td><td><b>${(Math.abs(dr - cr) < 0.005 ? 0 : dr - cr).toFixed(2)}</b></td></tr></table>`; })() : ''}
</body></html>`);
  };
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const softT = useRef(null);
  const saveSoft = (k, v) => {
    const n = { ...soft, [k]: v }; setSoft(n); lsSet(SOFT_KEY, n);
    // A copy on the business too, so an accountant with read access exports the same files.
    if (!ro) { clearTimeout(softT.current); softT.current = setTimeout(() => DB.patch('books', book.id, { software: n }).catch(() => {}), 800); }
  };

  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(min(340px,100%),1fr))', gap: 16 }}>
      <div data-tour="tax-export" className="mg-card">
        <h3 style={{ marginTop: 0 }}>ייצוא קבצים במבנה אחיד</h3>
        <p style={{ marginTop: 0 }}>INI.TXT ו-BKMVDATA.TXT לפי הוראה 1.31, בתיקיית OPENFRMT. זה הקובץ שמבקר מס מבקש, והקובץ שנבדק בסימולטור לרישום התוכנה.</p>
        {!osekOk && <div className="mg-note bad" style={{ marginBottom: 10 }}>בהגדרות העסק חסר מספר עוסק תקין בן 9 ספרות.</div>}
        <div style={row}>
          <Field label="מתאריך"><input type="date" value={from} onChange={e => setFrom(e.target.value)} /></Field>
          <Field label="עד תאריך"><input type="date" value={to} onChange={e => setTo(e.target.value)} /></Field>
        </div>
        <label style={{ display: 'flex', gap: 8, alignItems: 'center', margin: '10px 0', fontSize: 14 }}>
          <input type="checkbox" style={{ width: 'auto' }} checked={withTest} onChange={e => setWithTest(e.target.checked)} />
          לכלול מסמכי ניסיון (לבדיקה בסימולטור בלבד)</label>
        <label style={{ display: 'flex', gap: 8, alignItems: 'center', margin: '0 0 10px', fontSize: 14 }}>
          <input type="checkbox" style={{ width: 'auto' }} checked={withJournal} onChange={e => setWithJournal(e.target.checked)} />
          לכלול רשומות הנהלת חשבונות (B100 / B110): פקודות יומן כפולות וכרטסת חשבונות</label>
        <label style={{ display: 'flex', gap: 8, alignItems: 'center', margin: '0 0 10px', fontSize: 14 }}>
          <input type="checkbox" style={{ width: 'auto' }} checked={withItems} onChange={e => setWithItems(e.target.checked)} />
          לכלול את רשימת הפריטים (M100, {items.length} פריטים)</label>
        <div style={{ fontSize: 13, color: 'var(--muted)', marginBottom: 10 }}>{pick.length} מסמכים בטווח</div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="mg-btn keep" disabled={!osekOk || !pick.length} onClick={run}>⬇ הפק קבצים</button>
          <button className="mg-btn ghost keep" disabled={!last} onClick={printSummary}>🖨 פלט סיכום</button>
        </div>
        <div data-tour="tax-sample" className="mg-note" style={{ marginTop: 12 }}>
          <b>לבקשת רישום התוכנה:</b> קובץ דוגמה עם כל סוגי הרשומות (B100, B110, C100, D110, D120, M100) ו-10 מסמכים מכל סוג, מלקוחות לדוגמה. נבנה רק לקובץ ולא נשמר בספרים.
          <div style={{ marginTop: 8 }}><button className="mg-btn sm keep" disabled={!osekOk} onClick={sample}>🧪 הפק קובץ דוגמה לרישום</button></div></div>
        {last?.dups?.length > 0 && <div className="mg-note bad" style={{ marginTop: 10 }}>
          <b>{last.dups.length} מסמכים עם אותו סוג ומספר כמו מסמך אחר</b>, ולכן לא נכנסו לקובץ (הסימולטור היה מסמן אותם כשגיאה):
          <ul style={{ margin: '6px 0 0', paddingInlineStart: 18 }}>{last.dups.map((x, i) => <li key={i}>{DOC_TYPES[x.type]?.label} {x.num} · {heDate(x.date)}{x.name ? ' · ' + x.name : ''} (כבר קיים מ-{heDate(x.first)})</li>)}</ul>
          צלם את זה ושלח לי: מספר כפול הוא משהו שצריך לבדוק.</div>}
        {last && <div className="mg-note" style={{ marginTop: 10 }}>
          {Object.entries(last.counts).filter(([k]) => k !== 'total').map(([k, v]) => `${k}: ${v}`).join(' · ')} · סה״כ {last.counts.total}
          {last.journal && (() => { const dr = last.journal.accounts.reduce((a, x) => a + x.dr, 0), cr = last.journal.accounts.reduce((a, x) => a + x.cr, 0);
            return <div>מאזן בוחן: חובה {fmt(dr)} · זכות {fmt(cr)} {Math.abs(dr - cr) < 0.01 ? '✓ מאוזן' : '✗ לא מאוזן'}</div>; })()}</div>}
      </div>

      <div data-tour="tax-register" className="mg-card">
        <h3 style={{ marginTop: 0 }}>רישום התוכנה ברשות המסים</h3>
        <ol style={{ paddingInlineStart: 18, lineHeight: 1.9, marginTop: 0, fontSize: 14 }}>
          <li>מפיקים כאן <b>קובץ דוגמה לרישום</b> (🧪 למטה משמאל).</li>
          <li>מריצים אותם ב<b>סימולטור</b> של רשות המסים ושומרים את דוח התקינות.</li>
          <li>מדפיסים את <b>פלט הסיכום</b>.</li>
          <li>מגישים באזור האישי: "בקשה לרישום תוכנה המיועדת לניהול מערכת חשבונות ממוחשבת", עם שלושת הפלטים.</li>
          <li>מספר הרישום שמתקבל נרשם כאן, ומופיע מאז בכל קובץ.</li>
        </ol>
        <div style={grid}>
          <Field label="מספר רישום התוכנה"><input dir="ltr" value={soft.regNo} onChange={e => saveSoft('regNo', e.target.value.replace(/\D/g, ''))} placeholder="אחרי הרישום" /></Field>
          <Field label="ע.מ. של יצרן התוכנה"><input dir="ltr" value={soft.makerId} onChange={e => saveSoft('makerId', e.target.value.replace(/\D/g, ''))} /></Field>
          <Field label="שם יצרן התוכנה"><input value={soft.makerName} onChange={e => saveSoft('makerName', e.target.value)} /></Field>
        </div>
        <div className="mg-note warn" style={{ marginTop: 10 }}>
          הקבצים נבנו לפי המפרט הרשמי, אבל רק הסימולטור של רשות המסים קובע אם הם תקינים. אם הוא מחזיר שגיאה, שלח לי את הדוח שלו.
        </div>
      </div>

      <div data-tour="tax-log" className="mg-card" style={{ gridColumn: '1 / -1' }}>
        <h3 style={{ marginTop: 0 }}>יומן פעולות</h3>
        <div className="mg-tblwrap"><table className="mg-tbl">
          <thead><tr><th>מתי</th><th>מי</th><th>פעולה</th><th>פרטים</th></tr></thead>
          <tbody>
            {[...log].sort((a, b) => (b.at || '').localeCompare(a.at || '')).slice(0, 80).map(l => (
              <tr key={l.id}><td>{new Date(l.at).toLocaleString('he-IL')}</td><td dir="ltr" style={{ textAlign: 'right' }}>{l.user}</td>
                <td>{LOG_ACTIONS[l.action] || l.action}</td><td>{l.title}</td></tr>
            ))}
            {!log.length && <tr><td colSpan={4}><div className="mg-empty">עוד אין פעולות ביומן.</div></td></tr>}
          </tbody>
        </table></div>
      </div>
    </div>
  );
}
