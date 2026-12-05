/* Tizon Finance · expenses (split from App.jsx; see core.jsx for what is shared) */
import React, { useState, useEffect } from 'react';
import { ShowMore, useLimit } from './book.jsx';
import { Box, EXP_CATS, FN, Field, PAY_METHODS, REC_BACK, SegField, ViewSwitch, addMonths, clean, cloud, d10, downloadCSV, fmt, fnCall, grid, heDate, monthName, normName, r2, rateOf, recCat, row, thisMonth, todayIso, uid, unb64, vatOf, withTimeout } from '../core.jsx';

/* ------------------------------------------------------------------ הוצאות */

/* ============================================================ invoice inbox */
/* Supplier invoices that reach the owner's Gmail arrive here through a small
   script in their own Google account (see GmailSetup). Each waits until it is
   recorded as an expense, with what could be read from the file filled in. */
export async function inboxCall(action, bookId, extra = {}) { return fnCall({ action, book: bookId, ...extra }); }

export async function inboxOpen(bookId, id) {
  const f = await inboxCall('inbox-file', bookId, { id });
  const blob = new Blob([unb64(f.data)], { type: f.mime });
  return { ...f, blob, bytes: unb64(f.data) };
}

export function showBlob(blob) {
  const u = URL.createObjectURL(blob);
  const w = window.open(u, '_blank');
  if (!w) { const a = document.createElement('a'); a.href = u; a.target = '_blank'; a.rel = 'noopener'; document.body.appendChild(a); a.click(); a.remove(); }
  setTimeout(() => URL.revokeObjectURL(u), 120000);
}

/* The text of a PDF (the library loads only when a file is read). Scans have no text; that is fine. */
export async function pdfText(bytes) {
  const [pdfjs, { default: workerUrl }] = await Promise.all([import('pdfjs-dist/legacy/build/pdf.min.mjs'), import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')]);
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const doc = await pdfjs.getDocument({ data: bytes.slice(0), isEvalSupported: false }).promise;
  let out = '';
  for (let i = 1; i <= Math.min(doc.numPages, 3); i++) {
    const c = await (await doc.getPage(i)).getTextContent();
    out += c.items.map(x => x.str + (x.hasEOL ? '\n' : ' ')).join('') + '\n';
  }
  return out;
}

/* What an invoice most likely says: the total (the largest amount), the VAT
   (an amount that is that total's VAT), the date, the supplier's tax id and
   the invoice number. Every guess is shown for the user to confirm. */
export function guessInvoice(text, rate, ownIds = []) {
  const t = String(text || '').replace(/[‎‏‪-‮]/g, '');
  const amounts = [...t.matchAll(/(?<![\d.,])(\d{1,3}(?:,\d{3})+|\d{1,7})\.(\d{2})(?![\d])/g)].map(m => Number(m[1].replace(/,/g, '') + '.' + m[2])).filter(n => n > 0 && n < 5e6);
  const out = {};
  if (amounts.length) {
    const total = Math.max(...amounts);
    out.gross = total;
    const rates = [...new Set([rate, 18, 17].filter(Boolean))];
    for (const r of rates) {
      const v = amounts.find(a => a !== total && Math.abs(a - total * r / (100 + r)) <= 0.06);
      if (v) { out.vat = v; out.vatMode = r === rate ? 'full' : 'manual'; if (r !== rate) out.vatManual = v; break; }
    }
    if (!out.vat && /עוסק\s*פטור|פטור\s*ממע|exempt|no\s*vat/i.test(t)) out.vatMode = 'none';
  }
  /* Abroad: the amount is not in shekels, and there is no Israeli VAT to deduct. */
  const cur = !/₪|ש["״]ח|ILS|NIS/i.test(t) && (/\bUSD\b|US\$|\$\s?\d|\d\s?\$/.test(t) ? 'USD' : /\bEUR\b|€/.test(t) ? 'EUR' : '');
  if (cur) { out.foreign = cur; out.vatMode = 'none'; delete out.vat; }
  const today = todayIso();
  for (const m of t.matchAll(/(?<!\d)(\d{1,2})[./-](\d{1,2})[./-](20\d{2}|\d{2})(?!\d)/g)) {
    const y = m[3].length === 2 ? '20' + m[3] : m[3], mo = Number(m[2]), d = Number(m[1]);
    if (mo < 1 || mo > 12 || d < 1 || d > 31) continue;
    const iso = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    if (iso <= today && iso >= addMonths(today.slice(0, 7), -18) + '-01') { out.date = iso; break; }
  }
  const own = new Set(ownIds.map(x => String(x || '').replace(/\D/g, '')).filter(Boolean));
  const ids = [...t.matchAll(/(?<!\d)(\d{9})(?!\d)/g)].map(m => m[1]).filter(x => !own.has(x) && !/^0{3}/.test(x));
  if (ids.length) out.taxId = ids[0];
  /* The number next to the word: after it, or before it when the PDF keeps Hebrew words in reverse order. */
  const skip = new Set([...own, out.taxId].filter(Boolean));
  const cands = [...t.matchAll(/(?:חשבונית|קבלה|invoice|receipt)(?:\s+(?:מס['׳]?|קבלה|מספר|no\.?|number|#|:)){0,3}\s*[:#]?\s*([A-Z]{0,4}[-/]?\d{3,12})(?![\d./])/gi),
                 ...t.matchAll(/(?<![\d.,/])([A-Z]{0,4}[-/]?\d{3,12})(?![\d.,/])\s+(?:[^\s\d]{1,6}\s+){0,3}(?:חשבונית|קבלה)/g)]
    .map(m => m[1]).filter(x => !skip.has(x.replace(/\D/g, '')));
  if (cands.length) out.docNo = cands[0];
  return out;
}

/* The supplier an invoice came from: by tax id, email, the email's domain, or name. */
export function matchSupplier(suppliers, g) {
  const tax = String(g.taxId || '').replace(/\D/g, ''), em = String(g.from || '').toLowerCase(), dom = em.split('@')[1] || '';
  const free = /^(gmail|walla|hotmail|outlook|yahoo|icloud|live|me)\./i.test(dom);
  return suppliers.find(s => tax && String(s.taxId || '').replace(/\D/g, '') === tax)
      || suppliers.find(s => em && String(s.email || '').toLowerCase() === em)
      || (!free && dom ? suppliers.find(s => String(s.email || '').toLowerCase().endsWith('@' + dom)) : null)
      || suppliers.find(s => g.fromName && normName(s.name) && (normName(g.fromName).includes(normName(s.name)) || normName(s.name).includes(normName(g.fromName))))
      || null;
}

/* The script for the owner's Gmail: every hour, new mail with an invoice file
   is sent to this business's inbox and labelled, so nothing is sent twice. */
export function gmailScript(endpoint, bookId, key, bookName) {
  return `/* Tizon Finance · איסוף חשבוניות מ-Gmail עבור "${bookName}"
   רץ בחשבון Google שלך בלבד. שולח ל-Tizon Finance קבצי PDF ותמונות
   ממיילים שנראים כמו חשבונית או קבלה, ומסמן אותם בתווית tizon-books.
   הפעלה: בחר את הפונקציה setup למעלה ולחץ "הרצה" (Run), ואשר את ההרשאות. */
const ENDPOINT = '${endpoint}?action=inbox-push&b=${bookId}&k=${key}';
const QUERY = 'has:attachment newer_than:45d -in:sent -from:me -label:tizon-books ' +
  '(חשבונית OR "חשבון עסקה" OR קבלה OR invoice OR receipt OR bill OR "tax invoice")';

function setup() {
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('collect').timeBased().everyHours(1).create();
  collect();
}

function collect() {
  var label = GmailApp.getUserLabelByName('tizon-books') || GmailApp.createLabel('tizon-books');
  var threads = GmailApp.search(QUERY, 0, 40);
  threads.forEach(function (t) {
    var ok = true;
    t.getMessages().forEach(function (m) {
      m.getAttachments({ includeInlineImages: false }).forEach(function (a, i) {
        var type = String(a.getContentType() || '').toLowerCase();
        if (!/pdf|image\\/(jpe?g|png|webp|heic)/.test(type) || a.getSize() > 4200000) return;
        var res = UrlFetchApp.fetch(ENDPOINT, { method: 'post', contentType: 'application/json', muteHttpExceptions: true,
          payload: JSON.stringify({ id: m.getId() + '_' + i, from: m.getFrom(), subject: m.getSubject(),
            date: m.getDate().toISOString(), name: a.getName(), mime: type, data: Utilities.base64Encode(a.getBytes()) }) });
        if (res.getResponseCode() >= 300) ok = false;
      });
    });
    if (ok) t.addLabel(label);
  });
}
`;
}

export function GmailSetup({ book, onClose, flash }) {
  const [k, setK] = useState(null);
  const [err, setErr] = useState('');
  const load = async (renew) => { setErr(''); try { setK(await inboxCall('inbox-key', book.id, renew ? { renew: true } : {})); } catch (e) { setErr(String(e.message || e)); } };
  useEffect(() => { load(false); }, []);
  const code = k ? gmailScript(location.origin + FN, book.id, k.key, book.name) : '';
  const copy = async () => { try { await navigator.clipboard.writeText(code); flash('הסקריפט הועתק'); } catch { flash('סמן את הטקסט והעתק ידנית'); } };
  return (
    <Box title="איסוף חשבוניות מ-Gmail" onClose={onClose} wide footer={<button className="mg-btn ghost" onClick={onClose}>סגור</button>}>
      <div data-tour="gmail-setup">
        <div className="mg-note" style={{ marginBottom: 12 }}>
          סקריפט קטן שרץ <b>בחשבון Google שלך</b>, פעם בשעה. הוא מוצא מיילים עם חשבונית או קבלה מצורפת (PDF או תמונה), שולח את הקובץ לכאן, ומסמן את המייל בתווית <b dir="ltr">tizon-books</b>.
          הסיסמה של Gmail לא עוברת לשום מקום, ואפשר לעצור אותו בכל רגע.</div>
        <ol style={{ lineHeight: 1.9, paddingInlineStart: 22, margin: '0 0 12px' }}>
          <li>לחץ <b>העתק סקריפט</b>.</li>
          <li>פתח את <a href="https://script.google.com/home/projects/create" target="_blank" rel="noopener">script.google.com ← פרויקט חדש</a> (מחובר לחשבון שאליו מגיעות החשבוניות).</li>
          <li>מחק את מה שכתוב שם, הדבק, ולחץ 💾 שמירה.</li>
          <li>למעלה בחר את הפונקציה <b dir="ltr">setup</b> ולחץ <b>הרצה</b> (Run).</li>
          <li>אשר את ההרשאות: "Advanced" ← "Go to … (unsafe)" ← Allow. זה הסקריפט שלך, ולכן Google מבקש אישור.</li>
        </ol>
        {err && <div className="mg-note bad">{err}</div>}
        {k && <>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 8 }}>
            <button className="mg-btn" onClick={copy}>📋 העתק סקריפט</button>
            <button className="mg-btn ghost sm" onClick={() => window.confirm('ליצור מפתח חדש? הסקריפט הקיים יפסיק לעבוד עד שתדביק את החדש.') && load(true)}>מפתח חדש</button>
          </div>
          <textarea readOnly dir="ltr" value={code} style={{ width: '100%', height: 160, fontFamily: 'monospace', fontSize: 12 }} onFocus={e => e.target.select()} />
          <div style={{ fontSize: 13, color: 'var(--muted)', marginTop: 6 }}>
            {k.lastAt ? `קובץ אחרון התקבל ${new Date(k.lastAt).toLocaleString('he-IL')} · ${k.count} בסך הכול` : 'עוד לא התקבל קובץ. אחרי ההרצה הראשונה החשבוניות מ-45 הימים האחרונים יופיעו כאן.'}</div>
        </>}
      </div>
    </Box>
  );
}

export function InboxCard({ book, server, role, onRecord, flash, refreshKey }) {
  const [st, setSt] = useState(null);
  const [busy, setBusy] = useState('');
  const [setup, setSetup] = useState(false);
  const [open, setOpen] = useState(true);
  const load = async () => { try { setSt(await inboxCall('inbox-list', book.id)); } catch (e) { setSt({ err: String(e.message || e) }); } };
  useEffect(() => { if (cloud && server?.inbox) load(); }, [book.id, server?.inbox, refreshKey]);
  if (!cloud || !server?.inbox || !st) return null;
  const items = (st.items || []).slice().sort((a, b) => String(b.date || b.at).localeCompare(String(a.date || a.at)));
  const canAct = ['owner', 'clerk'].includes(role);
  const view = async (it) => { setBusy(it.id); try { showBlob((await inboxOpen(book.id, it.id)).blob); } catch { flash('פתיחת הקובץ נכשלה'); } setBusy(''); };
  const record = async (it) => {
    setBusy(it.id);
    let guess = {};
    try {
      const f = await inboxOpen(book.id, it.id);
      if (/pdf/i.test(f.mime)) guess = guessInvoice(await pdfText(f.bytes).catch(() => ''), rateOf(book), [book.taxId]);
    } catch { /* recorded by hand then */ }
    setBusy('');
    onRecord(it, guess, load);
  };
  const ignore = async (it) => { setBusy(it.id); try { await inboxCall('inbox-mark', book.id, { id: it.id, status: 'ignored' }); await load(); } catch { flash('לא הצלחתי לעדכן'); } setBusy(''); };
  if (!st.keyed && role !== 'owner') return null;
  return (
    <div data-tour="exp-inbox" className="mg-card" style={{ marginBottom: 14, padding: 14 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <b style={{ flex: 1 }}>📥 חשבוניות שהגיעו במייל {items.length ? <span className="mg-chip warn">{items.length} ממתינות</span> : ''}</b>
        {items.length > 0 && <button className="mg-btn ghost sm" onClick={() => setOpen(o => !o)}>{open ? 'הסתר' : 'הצג'}</button>}
        {role === 'owner' && <button className="mg-btn ghost sm" onClick={() => setSetup(true)}>{st.keyed ? '⚙ הגדרות' : 'חבר את Gmail'}</button>}
      </div>
      {st.err && <div className="mg-note bad" style={{ marginTop: 8 }}>{st.err}</div>}
      {!st.keyed && <div style={{ fontSize: 14, marginTop: 6 }}>חשבוניות ספקים שמגיעות אליך ל-Gmail יכולות להגיע לכאן לבד, ולהירשם כהוצאה בלחיצה. ההגדרה לוקחת כ-2 דקות.</div>}
      {st.keyed && !items.length && <div style={{ fontSize: 14, color: 'var(--muted)', marginTop: 6 }}>
        אין חשבוניות ממתינות.{st.lastAt ? ` אחרונה התקבלה ${new Date(st.lastAt).toLocaleString('he-IL')}.` : ' עוד לא התקבלה אף חשבונית: ודא שהרצת את setup בסקריפט.'}</div>}
      {open && items.map(it => (
        <div key={it.id} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', borderTop: '1px solid var(--line)', padding: '9px 0' }}>
          <div style={{ flex: '1 1 220px', minWidth: 0 }}>
            <div style={{ fontWeight: 700 }}>{it.fromName || it.from}</div>
            <div style={{ fontSize: 13, color: 'var(--muted)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {it.date ? heDate(d10(it.date)) + ' · ' : ''}{it.subject || it.name}</div>
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            <button className="mg-btn ghost sm" disabled={!!busy} onClick={() => view(it)}>👁 צפה</button>
            {canAct && <button className="mg-btn sm" disabled={!!busy} onClick={() => record(it)}>{busy === it.id ? 'קורא…' : 'רשום כהוצאה'}</button>}
            {canAct && <button className="mg-btn ghost sm" disabled={!!busy} onClick={() => ignore(it)}>לא הוצאה</button>}
          </div>
        </div>))}
      {setup && <GmailSetup book={book} flash={flash} onClose={() => { setSetup(false); load(); }} />}
    </div>
  );
}

/* "שכירות, 3500, 1" · "טלפון 89 ש״ח ב-10 לחודש" · one fixed expense a line. */
export function parseRecurring(text) {
  return String(text || '').split(/\n+/).map(l => l.trim()).filter(Boolean).map(raw => {
    /* "25%" is the business's share of a home expense, not an amount. */
    const shareM = raw.match(/(\d{1,3}(?:\.\d+)?)\s*%/);
    const share = shareM ? Math.min(100, Math.max(1, Number(shareM[1]))) : 100;
    const line = shareM ? raw.replace(shareM[0], ' ') : raw;
    const nums = [...line.matchAll(/(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,2}))?/g)].map(m => ({ v: Number(m[1].replace(/,/g, '') + (m[2] ? '.' + m[2] : '')), raw: m[0], at: m.index }));
    const dayM = line.match(/(?:ב-?|יום\s*|day\s*)(\d{1,2})(?:\s*(?:לחודש|בחודש))?/) || line.match(/(\d{1,2})\s*(?:לחודש|בחודש)/);
    const day = dayM ? Math.min(28, Math.max(1, Number(dayM[1]))) : null;
    const amounts = nums.filter(n => !(dayM && n.raw === dayM[1] && Math.abs(n.at - (line.indexOf(dayM[0]) + dayM[0].indexOf(dayM[1]))) < 2));
    const amount = amounts.length ? amounts[0].v : 0;
    const restDay = day ?? (amounts[1] && amounts[1].v >= 1 && amounts[1].v <= 31 && Number.isInteger(amounts[1].v) ? Math.min(28, amounts[1].v) : 1);
    /* Only whole words are taken out: "יום" must not cut "מילניום". */
    const name = line.replace(/(\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?/g, ' ').replace(/₪/g, ' ')
      .replace(/(^|[\s,;|])(ש["״]?ח|nis|ils|לחודש|בחודש|יום|ב-|כל|ללא מע["״]?מ|פטור|כולל מע["״]?מ)(?=$|[\s,;|])/gi, '$1 ')
      .split(/[,;|\t]| - /)[0].replace(/\s+/g, ' ').trim() || 'הוצאה קבועה';
    const vatMode = /ללא מע|פטור|חו["״]?ל|abroad/i.test(line) ? 'none' : /רכב|דלק|ליסינג/.test(line) ? 'car' : 'full';
    const catTxt = line.split(/[,;|\t]/).slice(3).join(' ');
    const cat = catTxt && recCat(catTxt) !== 'אחר' ? recCat(catTxt) : recCat(line);
    /* "ממוצע", "משוער", "הערכה": an estimate, replaced by the real invoice when it comes. */
    const estimate = /ממוצע|משוער|הערכה|בערך|כ-?\s*\d/.test(line);
    return { name: name.replace(/\s*(ממוצע|משוער|הערכה|בערך)\s*/g, ' ').trim() || name, gross: amount, day: restDay, cat, vatMode, share, estimate, ok: amount > 0 };
  });
}

export function recVat(gross, mode, rate) { return rate === 0 ? 0 : mode === 'full' ? vatOf(gross, rate) : mode === 'car' ? r2(vatOf(gross, rate) * 2 / 3) : 0; }

/* What is due now: every month from the rule's start (or the month after the
   last one recorded) through this one, when its day has come. */
export function recurringDue(rules, today = todayIso()) {
  const ym = today.slice(0, 7), d = Number(today.slice(8, 10)), out = [];
  for (const r of rules) {
    if (r.active === false || !(Number(r.gross) > 0)) continue;
    let m = r.lastMonth ? addMonths(r.lastMonth, 1) : (r.from || ym);
    const floor = addMonths(ym, -REC_BACK + 1); if (m < floor) m = floor;
    for (; m <= ym; m = addMonths(m, 1)) {
      if (r.until && m > r.until) break;
      if (m === ym && d < (Number(r.day) || 1)) break;
      out.push({ rule: r, month: m });
    }
  }
  return out;
}

export function recExpense(r, month, rate) {
  const day = String(Math.min(28, Math.max(1, Number(r.day) || 1))).padStart(2, '0');
  const share = Math.min(100, Math.max(1, Number(r.share) || 100));
  const gross = r2(Number(r.gross) * share / 100);
  return clean({ id: `rec_${r.id}_${month}`, date: `${month}-${day}`, desc: r.name + (share < 100 ? ` (${share}% לעסק)` : '') + (r.estimate ? ' (הערכה)' : ''), cat: r.cat || 'אחר', supplierId: r.supplierId || '',
                 pay: r.pay || 'הוראת קבע', gross, vatMode: r.vatMode || 'full', vatManual: '', vat: recVat(gross, r.vatMode || 'full', rate),
                 docNo: '', recurring: r.id, src: 'recurring', createdAt: new Date().toISOString(),
                 ...(r.estimate ? { estimate: true, review: true } : {}) });
}

export function RecurringCard({ book, data, rate, cols, patch, flash, suppliers }) {
  const list = (data.recurring || []).slice().sort((a, b) => (Number(a.day) || 0) - (Number(b.day) || 0));
  const [open, setOpen] = useState(false);
  const [edit, setEdit] = useState(null);
  const [paste, setPaste] = useState(null);
  const part = (r) => (Number(r.gross) || 0) * Math.min(100, Math.max(1, Number(r.share) || 100)) / 100;
  const monthly = list.filter(r => r.active !== false).reduce((a, r) => a + part(r), 0);
  const saveRule = async (r) => {
    const rec = clean({ ...r, gross: r2(r.gross), day: Math.min(28, Math.max(1, Number(r.day) || 1)), updatedAt: new Date().toISOString() });
    try { await withTimeout(cols.recurring.put(rec.id, rec), 12000); patch('recurring', l => [...l.filter(x => x.id !== rec.id), rec]); return true; }
    catch { flash('השמירה נכשלה'); return false; }
  };
  const del = async (r) => {
    if (!window.confirm(`להפסיק את "${r.name}"? הוצאות שכבר נרשמו נשארות.`)) return;
    try { await cols.recurring.del(r.id); patch('recurring', l => l.filter(x => x.id !== r.id)); } catch { flash('המחיקה נכשלה'); }
  };
  const parsed = paste !== null ? parseRecurring(paste) : [];
  const yearStart = todayIso().slice(0, 4) + '-01';
  const [pasteFrom, setPasteFrom] = useState(thisMonth());
  const addParsed = async () => {
    const good = parsed.filter(x => x.ok); let n = 0;
    for (const x of good) if (await saveRule({ id: uid('rec'), ...x, from: pasteFrom || thisMonth(), active: true, pay: 'הוראת קבע' })) n++;
    flash(pasteFrom < thisMonth() ? `נוספו ${n} הוצאות קבועות, ונרשמות עכשיו מ-${monthName(pasteFrom)}.` : `נוספו ${n} הוצאות קבועות. החודש נרשם לבד בכל אחת, ביום שלה.`); setPaste(null);
  };
  /* Back to January: every active fixed expense is recorded for each month of the year so far (a month already there is kept, not doubled). */
  const fillYear = async () => {
    const act = list.filter(r => r.active !== false && (r.from || thisMonth()) > yearStart);
    if (!act.length) { flash('כל ההוצאות הקבועות כבר רשומות מתחילת השנה'); return; }
    if (!window.confirm(`לרשום ${act.length} הוצאות קבועות לכל חודש מינואר ${yearStart.slice(0, 4)} ועד היום? חודש שכבר נרשם לא יירשם שוב.`)) return;
    let n = 0; for (const r of act) if (await saveRule({ ...r, from: yearStart, lastMonth: '' })) n++;
    flash(`${n} הוצאות קבועות מתעדכנות מינואר. זה לוקח כמה שניות.`);
  };
  return (
    <div data-tour="exp-recurring" className="mg-card" style={{ marginBottom: 14, padding: 14 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <b style={{ flex: 1 }}>🔁 הוצאות קבועות {list.length ? <span className="mg-chip">{list.length} · {fmt(monthly)} בחודש</span> : ''}</b>
        {list.length > 0 && <button className="mg-btn ghost sm" onClick={() => setOpen(o => !o)}>{open ? 'הסתר' : 'הצג'}</button>}
        <button className="mg-btn ghost sm" onClick={() => setEdit({ id: uid('rec'), name: '', gross: '', day: 1, cat: 'אחר', vatMode: rate > 0 ? 'full' : 'none', pay: 'הוראת קבע', from: thisMonth(), active: true })}>＋ הוספה</button>
        <button className="mg-btn ghost sm" onClick={() => setPaste('')}>📋 הדבקת רשימה</button>
        {list.some(r => r.active !== false && (r.from || thisMonth()) > yearStart) && <button className="mg-btn ghost sm" onClick={fillYear}>📅 השלם מתחילת השנה</button>}
      </div>
      {!list.length && <div style={{ fontSize: 14, marginTop: 6 }}>שכירות, טלפון, ביטוח, רואה חשבון: מגדירים פעם אחת, וכל חודש ההוצאה נרשמת לבד ביום שלה.</div>}
      {open && list.map(r => (
        <div key={r.id} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', borderTop: '1px solid var(--line)', padding: '8px 0', opacity: r.active === false ? .5 : 1 }}>
          <div style={{ flex: '1 1 180px' }}><b>{r.name}</b> <span style={{ color: 'var(--muted)', fontSize: 13 }}>· ב-{r.day} לחודש · {r.cat}{r.vatMode === 'none' ? ' · ללא מע״מ' : r.vatMode === 'car' ? ' · רכב 2/3' : ''}{Number(r.share) > 0 && Number(r.share) < 100 ? ` · ${r.share}% לעסק מתוך ${fmt(r.gross)}` : ''}{r.estimate ? ' · משוער' : ''}{r.active === false ? ' · מושהית' : ''}</span></div>
          <b dir="ltr">{fmt(part(r))}</b>
          <button className="mg-btn ghost sm" onClick={() => setEdit(r)}>✎</button>
          <button className="mg-btn ghost sm" onClick={() => saveRule({ ...r, active: r.active === false })}>{r.active === false ? 'הפעל' : 'השהה'}</button>
          <button className="mg-btn ghost sm" onClick={() => del(r)}>🗑</button>
        </div>))}
      {edit && <Box title={list.some(x => x.id === edit.id) ? 'עריכת הוצאה קבועה' : 'הוצאה קבועה חדשה'} onClose={() => setEdit(null)}
                    footer={<><button className="mg-btn" disabled={!String(edit.name).trim() || !(Number(edit.gross) > 0)} onClick={async () => { if (await saveRule(edit)) setEdit(null); }}>שמור</button>
                              <button className="mg-btn ghost" onClick={() => setEdit(null)}>ביטול</button></>}>
        <div style={grid}>
          <Field label="שם"><input value={edit.name} onChange={e => setEdit(x => ({ ...x, name: e.target.value, cat: x.cat === 'אחר' ? recCat(e.target.value) : x.cat }))} placeholder="שכירות קליניקה" /></Field>
          <Field label="סכום לחודש כולל מע״מ (₪)"><input inputMode="decimal" value={edit.gross} onChange={e => setEdit(x => ({ ...x, gross: e.target.value }))} /></Field>
          <Field label="יום בחודש"><input inputMode="numeric" value={edit.day} onChange={e => setEdit(x => ({ ...x, day: e.target.value }))} /></Field>
          <Field label="חלק העסק (%)"><input inputMode="decimal" value={edit.share ?? 100} onChange={e => setEdit(x => ({ ...x, share: e.target.value }))} /></Field>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 14, gridColumn: '1 / -1' }}>
            <input type="checkbox" style={{ width: 'auto' }} checked={!!edit.estimate} onChange={e => setEdit(x => ({ ...x, estimate: e.target.checked }))} />
            סכום משוער (ממוצע). כל חודש נרשמת הערכה "לבדיקה", והחשבונית בפועל מחליפה אותה.</label>
          <Field label="קטגוריה"><select value={edit.cat} onChange={e => setEdit(x => ({ ...x, cat: e.target.value }))}>{EXP_CATS.map(c => <option key={c}>{c}</option>)}</select></Field>
          <Field label="ספק"><select value={edit.supplierId || ''} onChange={e => setEdit(x => ({ ...x, supplierId: e.target.value }))}>
            <option value="">— ללא —</option>{suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
          <Field label="אמצעי תשלום"><select value={edit.pay || 'הוראת קבע'} onChange={e => setEdit(x => ({ ...x, pay: e.target.value }))}>{PAY_METHODS.map(c => <option key={c}>{c}</option>)}</select></Field>
          {rate > 0 && <Field label="מע״מ לקיזוז"><select value={edit.vatMode} onChange={e => setEdit(x => ({ ...x, vatMode: e.target.value }))}>
            <option value="full">מלא ({rate}%)</option><option value="car">רכב פרטי (2/3)</option><option value="none">ללא (ספק פטור / חו״ל)</option></select></Field>}
          <Field label="מחודש"><input type="month" value={edit.from || thisMonth()} onChange={e => setEdit(x => ({ ...x, from: e.target.value, lastMonth: '' }))} /></Field>
          <Field label="עד חודש (לא חובה)"><input type="month" value={edit.until || ''} onChange={e => setEdit(x => ({ ...x, until: e.target.value }))} /></Field>
        </div>
        <div className="mg-note" style={{ marginTop: 10, fontSize: 13 }}>קליניקה בתוך הבית: רושמים את הסכום המלא ואת חלק העסק (למשל 25%), ונרשם רק החלק של העסק. ההוצאה נרשמת לבד כל חודש ביום שנקבע, כשפותחים את העסק. אם "מחודש" הוא חודש שעבר, החודשים שעברו יירשמו מיד (עד שנה אחורה).</div>
      </Box>}
      {paste !== null && <Box title="הדבקת רשימת הוצאות קבועות" onClose={() => setPaste(null)} wide
                    footer={<><button className="mg-btn" disabled={!parsed.some(x => x.ok)} onClick={addParsed}>הוסף {parsed.filter(x => x.ok).length} הוצאות</button>
                              <button className="mg-btn ghost" onClick={() => setPaste(null)}>ביטול</button></>}>
        <div style={{ fontSize: 14, marginBottom: 6 }}>שורה לכל הוצאה: <b>שם, סכום, יום בחודש</b>. למשל:</div>
        <div dir="rtl" style={{ fontSize: 13, color: 'var(--muted)', background: 'var(--soft)', borderRadius: 8, padding: '6px 10px', marginBottom: 8, whiteSpace: 'pre-line' }}>{'שכירות קליניקה, 4500, 1\nטלפון סלולרי, 89, 10\nביטוח מקצועי, 250, 15\nרואה חשבון, 590, 5\nClaude מנוי, 75, 20, ללא מע״מ'}</div>
        <textarea value={paste} onChange={e => setPaste(e.target.value)} rows={7} style={{ width: '100%' }} placeholder="הדבק או הקלד כאן…" autoFocus />
        <div style={{ display: 'flex', gap: 10, alignItems: 'end', flexWrap: 'wrap', marginTop: 8 }}>
          <Field label="לרשום החל מחודש"><input type="month" value={pasteFrom} onChange={e => setPasteFrom(e.target.value || thisMonth())} /></Field>
          <button type="button" className={'mg-btn sm' + (pasteFrom === yearStart ? '' : ' ghost')} onClick={() => setPasteFrom(yearStart)}>מתחילת השנה</button>
          <button type="button" className={'mg-btn sm' + (pasteFrom === thisMonth() ? '' : ' ghost')} onClick={() => setPasteFrom(thisMonth())}>מהחודש</button>
        </div>
        {parsed.length > 0 && <div style={{ marginTop: 10 }}>{parsed.map((x, i) => (
          <div key={i} style={{ display: 'flex', gap: 8, padding: '4px 0', borderBottom: '1px dashed var(--line)', color: x.ok ? undefined : 'var(--bad)', fontSize: 14 }}>
            <span style={{ flex: 1 }}>{x.ok ? '✓' : '✗'} <b>{x.name}</b> · ב-{x.day} לחודש · {x.cat}{x.vatMode === 'none' ? ' · ללא מע״מ' : x.vatMode === 'car' ? ' · רכב' : ''}{x.share < 100 ? ` · ${x.share}% לעסק מתוך ${fmt(x.gross)}` : ''}{x.estimate ? ' · משוער' : ''}</span>
            <b dir="ltr">{x.ok ? fmt(x.gross * x.share / 100) : 'חסר סכום'}</b></div>))}</div>}
      </Box>}
    </div>
  );
}

export function ExpenseList({ outgo, supName, onEdit, onDel, onFile }) {
  const [month, setMonth] = useState('');
  const [cat, setCat] = useState('');
  const list = outgo.filter(e => (!month || (e.date || '').startsWith(month)) && (!cat || e.cat === cat));
  const sum = list.reduce((a, e) => a + e.gross, 0), vat = list.reduce((a, e) => a + e.vat, 0);
  const [lim, more] = useLimit([month, cat]);
  return (
    <>
      <div data-tour="exp-filters" style={{ ...row, marginBottom: 12 }}>
        <Field label="חודש"><input type="month" value={month} onChange={e => setMonth(e.target.value)} /></Field>
        <Field label="קטגוריה"><select value={cat} onChange={e => setCat(e.target.value)}>
          <option value="">הכול</option>{EXP_CATS.map(c => <option key={c}>{c}</option>)}</select></Field>
        <button className="mg-btn ghost sm keep" onClick={() => downloadCSV(`expenses-${month || 'all'}.csv`, [
          ['תאריך', 'ספק', 'תיאור', 'קטגוריה', 'אמצעי תשלום', 'מסמך', 'לפני מע״מ', 'מע״מ מוכר', 'סה״כ'],
          ...list.map(e => [e.date, supName(e.supplierId) || e.supplierName || '', e.desc, e.cat, e.pay, e.docNo, r2(e.gross - e.vat), e.vat, e.gross])
        ])}>⬇ ייצוא</button>
      </div>
      <ViewSwitch />
      <div data-tour="exp-table" className="mg-tblwrap"><table className="mg-tbl">
        <thead><tr><th>תאריך</th><th>ספק</th><th>תיאור</th><th>קטגוריה</th><th>מסמך</th><th>לפני מע״מ</th><th>מע״מ</th><th>סה״כ</th><th></th></tr></thead>
        <tbody>
          {list.slice(0, lim).map(e => (
            <tr key={e.id}>
              <td>{heDate(e.date)}</td>
              <td>{supName(e.supplierId) || e.supplierName || '—'}</td>
              <td>{e.desc}{e.review && <span className="mg-chip warn" style={{ marginInlineStart: 6 }}>לבדיקה</span>}{e.recurring && <span className="mg-chip" style={{ marginInlineStart: 6 }}>🔁 קבועה</span>}</td>
              <td><span className="mg-chip">{e.cat}</span></td>
              <td>{e.docNo || (e.hasDoc ? 'יש' : e.recurring ? <span style={{ color: 'var(--muted)' }}>—</span> : <span style={{ color: 'var(--warn)' }}>חסר</span>)}
                {e.file?.inboxId && onFile && <button className="mg-btn ghost sm" style={{ marginInlineStart: 6 }} title="החשבונית" onClick={() => onFile(e)}>📎</button>}</td>
              <td>{fmt(e.gross - e.vat)}</td><td>{fmt(e.vat)}</td><td><b>{fmt(e.gross)}</b></td>
              <td><div style={{ display: 'flex', gap: 4 }}>
                <button className="mg-btn ghost sm" onClick={() => onEdit(e)}>✎</button>
                <button className="mg-btn ghost sm" onClick={() => onDel(e)}>🗑</button></div></td>
            </tr>
          ))}
          {!list.length && <tr><td colSpan={9}><div className="mg-empty">אין הוצאות בסינון הזה.</div></td></tr>}
          <ShowMore n={lim} total={list.length} onMore={more} cols={9} />
        </tbody>
      </table></div>
      <div style={{ display: 'flex', flexWrap: 'wrap', marginTop: 10, gap: 18, fontSize: 14 }}>
        <span>סה״כ: <b>{fmt(sum)}</b></span><span>מע״מ לקיזוז: <b>{fmt(vat)}</b></span><span>לפני מע״מ: <b>{fmt(sum - vat)}</b></span>
      </div>
    </>
  );
}

export function ExpenseForm({ rec, init, rate, suppliers, onSave, onClose, onNewSupplier, onFile }) {
  const [f, setF] = useState(() => {
    const base = { id: uid('exp'), date: todayIso(), supplierId: '', desc: '', cat: EXP_CATS[0], pay: PAY_METHODS[0],
                   gross: '', vatMode: rate > 0 ? 'full' : 'none', vatManual: '', docNo: '', ...(rec || init?.f || {}) };
    const s = suppliers.find(x => x.id === base.supplierId);
    return init && s?.cat ? { ...base, cat: s.cat } : base;
  });
  const [newSup, setNewSup] = useState(init?.newSup || '');
  const set = (k, v) => setF(p => ({ ...p, [k]: v }));
  const g = Number(f.gross) || 0;
  /* Deductible VAT: full, a private car's two thirds, none, or typed in. */
  const vat = rate === 0 ? 0
            : f.vatMode === 'full' ? vatOf(g, rate)
            : f.vatMode === 'car' ? r2(vatOf(g, rate) * 2 / 3)
            : f.vatMode === 'manual' ? r2((g < 0 ? -1 : 1) * Math.abs(Number(f.vatManual) || 0)) : 0;
  /* A supplier's credit note is a negative expense. */
  const ok = String(f.desc).trim() && g !== 0 && f.date;
  const pickSupplier = (id) => {
    const s = suppliers.find(x => x.id === id);
    setF(p => ({ ...p, supplierId: id, cat: s?.cat && !rec ? s.cat : p.cat }));
  };
  return (
    <Box title={rec ? 'עריכת הוצאה' : init ? 'רישום חשבונית שהגיעה במייל' : 'הוצאה חדשה'} onClose={onClose} wide
         footer={<><button className="mg-btn" disabled={!ok}
                           onClick={() => onSave({ ...f, gross: g, vat, desc: f.estimate ? String(f.desc).replace(/\s*\(הערכה\)/, '').trim() : String(f.desc).trim(), hasDoc: !!f.docNo || !!f.hasDoc || !!f.file, review: false, estimate: false })}>שמור</button>
                   <button className="mg-btn ghost" onClick={onClose}>ביטול</button></>}>
      {init?.replaces && <div className="mg-note warn" style={{ marginBottom: 8 }}>החשבונית מחליפה את ההערכה של החודש ({fmt(init.replaces.gross)}). בדוק את הסכום בפועל ושמור.</div>}
      {init && <div className="mg-note" style={{ marginBottom: 12 }}>
        {init.read ? <>מה שנקרא מהקובץ כבר מולא. <b>בדוק את הסכום, המע״מ והתאריך</b> לפני השמירה.</> : <>לא הצלחתי לקרוא טקסט מהקובץ (למשל תמונה או סריקה). מלא את הסכום לפי החשבונית.</>}
        {init.foreign && <div style={{ marginTop: 6, color: 'var(--warn)', fontWeight: 700 }}>⚠ החשבונית ב-{init.foreign}. הסכום שנקרא ({init.f.gross}) אינו בשקלים: הזן את הסכום בשקלים כפי שחויב בכרטיס. מע״מ: ללא (ספק מחו״ל).</div>}
        {onFile && <>{' '}<button className="mg-btn ghost sm" onClick={() => onFile(f)}>👁 פתח את החשבונית</button></>}</div>}
      {!init && f.file?.inboxId && onFile && <div style={{ marginBottom: 10 }}><button className="mg-btn ghost sm" onClick={() => onFile(f)}>📎 {f.file.name || 'החשבונית'}</button></div>}
      <div style={grid}>
        <Field label="תאריך"><input type="date" value={f.date} onChange={e => set('date', e.target.value)} /></Field>
        <Field label="ספק"><select value={f.supplierId} onChange={e => pickSupplier(e.target.value)}>
          <option value="">— ללא —</option>{suppliers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
        <Field label="או ספק חדש">
          <div style={{ display: 'flex', gap: 6 }}><input value={newSup} onChange={e => setNewSup(e.target.value)} />
            <button type="button" className="mg-btn ghost sm" disabled={!newSup.trim()} onClick={async () => {
              const s = { id: uid('sup'), name: newSup.trim(), cat: f.cat, taxId: init?.supTax || '', phone: '', email: init?.supEmail || '' };
              if (await onNewSupplier(s)) { setF(p => ({ ...p, supplierId: s.id })); setNewSup(''); }
            }}>＋</button></div></Field>
        <Field label="תיאור"><input value={f.desc} onChange={e => set('desc', e.target.value)} /></Field>
        <Field label="קטגוריה"><select value={f.cat} onChange={e => set('cat', e.target.value)}>{EXP_CATS.map(c => <option key={c}>{c}</option>)}</select></Field>
        <SegField value={f.seg} onChange={v => set('seg', v)} shared />
        <Field label="אמצעי תשלום"><select value={f.pay} onChange={e => set('pay', e.target.value)}>{PAY_METHODS.map(c => <option key={c}>{c}</option>)}</select></Field>
        <Field label="מספר חשבונית של הספק"><input value={f.docNo} onChange={e => set('docNo', e.target.value)} /></Field>
        <Field label="סכום כולל מע״מ (₪)"><input inputMode="decimal" value={f.gross} onChange={e => set('gross', e.target.value)} /></Field>
        {rate > 0 && <Field label="מע״מ מוכר לקיזוז"><select value={f.vatMode} onChange={e => set('vatMode', e.target.value)}>
          <option value="full">מלא ({rate}%)</option><option value="car">רכב פרטי (2/3)</option>
          <option value="none">ללא (ספק פטור / חו״ל)</option><option value="manual">סכום ידני</option></select></Field>}
        {rate > 0 && f.vatMode === 'manual' && <Field label="סכום המע״מ"><input inputMode="decimal" value={f.vatManual} onChange={e => set('vatManual', e.target.value)} /></Field>}
      </div>
      <div className="mg-note" style={{ marginTop: 12 }}>
        לפני מע״מ <b>{fmt(g - vat)}</b> · מע״מ לקיזוז <b>{fmt(vat)}</b> · סה״כ <b>{fmt(g)}</b>
      </div>
    </Box>
  );
}

/* ------------------------------------------------------------------- ספקים */
export function SupplierList({ suppliers, outgo, onEdit, onDel }) {
  const year = new Date().getFullYear().toString();
  return (
    <>
      <div data-tour="sup-new" style={{ marginBottom: 12 }}><button className="mg-btn" onClick={() => onEdit(null)}>＋ ספק חדש</button></div>
      <ViewSwitch />
      <div data-tour="sup-table" className="mg-tblwrap"><table className="mg-tbl">
        <thead><tr><th>שם</th><th>ח.פ. / ע.מ.</th><th>טלפון</th><th>אימייל</th><th>קטגוריה</th><th>השנה</th><th>סה״כ</th><th></th></tr></thead>
        <tbody>
          {[...suppliers].sort((a, b) => (a.name || '').localeCompare(b.name || '', 'he')).map(s => {
            const mine = outgo.filter(e => e.supplierId === s.id);
            return (
              <tr key={s.id}>
                <td><b>{s.name}</b>{s.review && <span className="mg-chip warn" style={{ marginInlineStart: 6 }}>יובא</span>}</td>
                <td dir="ltr" style={{ textAlign: 'right' }}>{s.taxId || '—'}</td>
                <td dir="ltr" style={{ textAlign: 'right' }}>{s.phone || '—'}</td>
                <td>{s.email || '—'}</td><td>{s.cat || '—'}</td>
                <td>{fmt(mine.filter(e => (e.date || '').startsWith(year)).reduce((a, e) => a + e.gross, 0))}</td>
                <td>{fmt(mine.reduce((a, e) => a + e.gross, 0))} <span style={{ color: 'var(--muted)', fontSize: 12 }}>({mine.length})</span></td>
                <td><div style={{ display: 'flex', gap: 4 }}>
                  <button className="mg-btn ghost sm" onClick={() => onEdit(s)}>✎</button>
                  <button className="mg-btn ghost sm" onClick={() => onDel(s)}>🗑</button></div></td>
              </tr>
            );
          })}
          {!suppliers.length && <tr><td colSpan={8}><div className="mg-empty">עוד אין ספקים.</div></td></tr>}
        </tbody>
      </table></div>
    </>
  );
}

export function SupplierForm({ rec, onSave, onClose }) {
  const [f, setF] = useState(() => ({ id: uid('sup'), name: '', taxId: '', phone: '', email: '', cat: EXP_CATS[0], notes: '', ...(rec || {}) }));
  const set = (k, v) => setF(p => ({ ...p, [k]: v }));
  return (
    <Box title={rec ? 'עריכת ספק' : 'ספק חדש'} onClose={onClose}
         footer={<><button className="mg-btn" disabled={!String(f.name).trim()} onClick={() => onSave({ ...f, name: String(f.name).trim(), review: false })}>שמור</button>
                   <button className="mg-btn ghost" onClick={onClose}>ביטול</button></>}>
      <div style={grid}>
        <Field label="שם"><input value={f.name} onChange={e => set('name', e.target.value)} /></Field>
        <Field label="ח.פ. / ע.מ."><input dir="ltr" value={f.taxId} onChange={e => set('taxId', e.target.value)} /></Field>
        <Field label="טלפון"><input dir="ltr" value={f.phone} onChange={e => set('phone', e.target.value)} /></Field>
        <Field label="אימייל"><input dir="ltr" value={f.email} onChange={e => set('email', e.target.value)} /></Field>
        <Field label="קטגוריה קבועה"><select value={f.cat} onChange={e => set('cat', e.target.value)}>{EXP_CATS.map(c => <option key={c}>{c}</option>)}</select></Field>
        <SegField value={f.seg} onChange={v => set('seg', v)} shared label="תחום קבוע להוצאות שלו" />
        <Field label="הערות"><input value={f.notes || ''} onChange={e => set('notes', e.target.value)} /></Field>
      </div>
    </Box>
  );
}
