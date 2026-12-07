/* Tizon Finance · docs (split from App.jsx; see core.jsx for what is shared) */
import React, { useState, useMemo, useEffect, useRef } from 'react';
import { ShowMore, useLimit } from './book.jsx';
import { ALLOC_THRESHOLD, Box, DEALERS, DOC_TYPES, Field, PAY_KINDS, PRE_TYPES, SegField, VERSION, ViewSwitch, allowedTypes, b64, cashAllowed, clean, cloud, custIdents, dbErr, digitsOf, docLabel, docNum, docPDF, docSeries, docTitle, fmt, fnCall, grid, heDate, isChequeKind, isImported, itemPrice, lsGet, lsSet, monthName, needsAlloc, newMoneyDoc, normEmail, normName, pdfName, r2, rateOf, retDue, row, saveBytes, searchNorm, thisMonth, todayIso, uid, unb64, usePhone, waPhone } from '../core.jsx';
import { custIndex } from './customers.jsx';
import { PayForm, PayList } from './ledgers.jsx';

/* The request to the Approval API (v2), field names as published. */
export function itaPayload(book, d) {
  const soft = lsGet('tzbooks_software', {});
  const rate = Number(d.vatRate) || 0;
  return {
    invoice_id: d.id, invoice_type: Number(d.type), vat_number: Number(digitsOf(book.taxId)),
    user_name: String(d.createdBy || cloud?.auth?.currentUser?.email || '').slice(0, 25),
    invoice_reference_number: String(d.number), customer_vat_number: Number(digitsOf(d.customer?.taxId)),
    customer_name: String(d.customer?.name || '').slice(0, 25), invoice_date: d.date, invoice_issuance_date: todayIso(),
    accounting_software_number: Number(digitsOf(soft.regNo)) || 0,
    amount_before_discount: r2(d.net), discount: 0, payment_amount: r2(d.net), vat_amount: r2(d.vat), payment_amount_including_vat: r2(d.total),
    items_list: (d.lines || []).map((l, i) => {
      const unit = d.incl && rate ? (Number(l.price) || 0) / (1 + rate / 100) : (Number(l.price) || 0);
      const net = r2(unit * (Number(l.qty) || 0));
      return { index: i + 1, description: String(l.desc || '').slice(0, 30), quantity: Number(l.qty) || 0, price_per_unit: r2(unit),
               discount: 0, total_amount: net, vat_rate: rate, vat_amount: r2(net * rate / 100) };
    }),
  };
}

/* Totals of a document from its lines. Prices typed with or without VAT. */
export function docTotals(lines, incl, rate) {
  const sum = r2((lines || []).reduce((a, l) => a + (Number(l.qty) || 0) * (Number(l.price) || 0), 0));
  if (!rate) return { net: sum, vat: 0, total: sum };
  if (incl) { const net = r2(sum / (1 + rate / 100)); return { net, vat: r2(sum - net), total: sum }; }
  const vat = r2(sum * rate / 100); return { net: sum, vat, total: r2(sum + vat) };
}

export async function stampOf(d) {
  const core = JSON.stringify([d.type, d.series, d.number, d.date, d.customer?.name, d.customer?.taxId, d.total, d.vat, d.lines, d.payments]);
  try {
    const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(core));
    return [...new Uint8Array(h)].slice(0, 5).map(b => b.toString(16).padStart(2, '0')).join('').toUpperCase();
  } catch { return ''; }
}

/* What is still owed on an invoice: its total, less receipts and credit notes
   that point at it. */
export function openOf(inv, docs) {
  /* A receipt for one invoice points at it; a receipt for several (a debt paid by link) says how much went to each. */
  const paid = docs.filter(d => d.type === '400' && !d.cancelled && (d.refId === inv.id && !(d.allocs || []).length)).reduce((a, d) => a + d.total + (Number(d.withholding) || 0), 0)
    + docs.filter(d => d.type === '400' && !d.cancelled).reduce((a, d) => a + (d.allocs || []).filter(x => x.refId === inv.id).reduce((b, x) => b + (Number(x.amount) || 0), 0), 0);
  const cred = docs.filter(d => d.refId === inv.id && d.type === '330').reduce((a, d) => a + d.total, 0);
  /* A cheque that came back opens the debt again; a balance written off closes it. */
  const back = docs.filter(d => d.type === 'CR' && d.openRef === inv.id && !d.cancelled).reduce((a, d) => a + d.total, 0);
  const wo = docs.filter(d => d.type === 'WO' && d.refId === inv.id && !d.cancelled).reduce((a, d) => a + d.total, 0);
  return r2(inv.total - paid - cred + back - wo);
}

/* ------------------------------------------------------------------ print */
export function docHTML(book, d, copy, signer) {
  const T = DOC_TYPES[d.type] || {};
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const m = (n) => '₪' + Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const c = d.customer || {};
  const lines = (d.lines || []).map(l => `<tr><td>${esc(l.desc)}</td><td class="n">${esc(l.qty)}</td><td class="n">${m(l.price)}</td><td class="n">${m((Number(l.qty) || 0) * (Number(l.price) || 0))}</td></tr>`).join('');
  const pays = (d.payments || []).map(p => `<tr><td>${esc(p.kind)}</td><td>${esc(heDate(p.date))}</td><td>${esc(p.details)}</td><td class="n">${m(p.amount)}</td></tr>`).join('');
  return `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><title>${esc(docTitle(d))}</title>
<style>
@page{size:A4;margin:14mm}*{box-sizing:border-box}body{font-family:Arial,'Segoe UI',sans-serif;color:#222;margin:0;font-size:13px}
.top{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:3px solid #a8783f;padding-bottom:12px}
.biz b{font-size:20px;display:block;color:#6e4d22}.biz div{color:#555;line-height:1.6}
.logo{max-height:80px;max-width:200px}
h1{font-size:24px;margin:18px 0 4px;color:#222}.copy{display:inline-block;border:2px solid #a8783f;color:#a8783f;padding:2px 10px;border-radius:6px;font-weight:700;margin-inline-start:10px;font-size:14px}
.meta{display:flex;justify-content:space-between;gap:20px;margin:14px 0;background:#faf6ee;padding:12px 14px;border-radius:8px}
.meta div{line-height:1.7}.lb{color:#777;font-size:12px}
table{width:100%;border-collapse:collapse;margin:10px 0}th{background:#f1e8d6;text-align:right;padding:8px;font-size:12px}td{padding:8px;border-bottom:1px solid #eee}
.n{text-align:left;white-space:nowrap}
.tot{width:280px;margin-inline-start:auto}.tot div{display:flex;justify-content:space-between;padding:5px 0}.tot .g{font-size:17px;font-weight:800;border-top:2px solid #222;margin-top:4px;padding-top:8px}
.ref,.notes{margin:10px 0;padding:8px 12px;background:#faf6ee;border-radius:6px}
.foot{margin-top:28px;border-top:1px solid #ddd;padding-top:8px;color:#888;font-size:11px;display:flex;justify-content:space-between}
.sign{margin-top:36px;width:220px;border-top:1px solid #444;padding-top:4px;text-align:center;color:#555}
.dsig{display:inline-flex;align-items:center;gap:8px;margin-top:22px;border:2px solid #2f5d46;color:#2f5d46;border-radius:10px;padding:7px 12px;font-size:12px;line-height:1.5}.dsig b{font-size:13px}
.wm{position:fixed;top:40%;left:0;right:0;text-align:center;transform:rotate(-24deg);font-size:54px;font-weight:800;color:rgba(200,40,40,.13);pointer-events:none}
</style></head><body>
${d.series === 'test' ? '<div class="wm">מסמך ניסיון · לא לצורכי מס</div>' : ''}
<div class="top"><div class="biz"><b>${esc(book.legalName || book.name)}</b>
<div>${esc(DEALERS[book.dealerType] || '')} ${esc(book.taxId || '')}</div>
<div>${esc(book.address || '')}</div><div>${esc([book.phone, book.email].filter(Boolean).join(' · '))}</div></div>
${book.logo ? `<img class="logo" src="${book.logo}">` : ''}</div>
<h1>${esc(docLabel(d))} מס׳ ${esc(docNum(d))}<span class="copy">${copy ? 'העתק נאמן למקור' : 'מקור'}</span></h1>
<div class="meta"><div><span class="lb">לכבוד</span><br><b>${esc(c.name)}</b>${c.taxId ? `<br>ח.פ./ת.ז. ${esc(c.taxId)}` : ''}${c.address ? `<br>${esc(c.address)}` : ''}${c.phone ? `<br>${esc(c.phone)}` : ''}</div>
<div><span class="lb">תאריך</span><br><b>${esc(heDate(d.date))}</b>${d.allocationNo ? `<br><span class="lb">מספר הקצאה</span><br><b>${esc(String(d.allocationNo).slice(-9))}</b>` : ''}</div></div>
${d.refId || d.fromTitle ? `<div class="ref">${d.type === '330' ? 'זיכוי בגין' : d.type === 'CR' ? 'שיק שחזר מתוך' : d.type === 'WO' ? 'ביטול יתרה של' : d.refId ? 'תשלום עבור' : 'על פי'} ${esc(d.refTitle || d.fromTitle || '')}</div>` : ''}
${d.type === 'Q' ? `<div class="ref">הצעת המחיר בתוקף ${esc(String(d.validDays || 30))} יום מתאריך ההצעה. זה אינו מסמך מס.</div>` : T.pre ? '<div class="ref">זה אינו מסמך מס.</div>' : ''}
${d.deposit ? '<div class="ref">הסכום התקבל כפיקדון ויוחזר או יקוזז לפי ההסכם. זו אינה קבלה על הכנסה.</div>' : ''}
${T.lines ? `<table><thead><tr><th>תיאור</th><th class="n">כמות</th><th class="n">מחיר ליחידה</th><th class="n">סה״כ</th></tr></thead><tbody>${lines}</tbody></table>
<div class="tot">${d.vatRate ? `<div><span>${d.incl ? 'סה״כ לפני מע״מ' : 'סה״כ'}</span><span>${m(d.net)}</span></div><div><span>מע״מ ${d.vatRate}%</span><span>${m(d.vat)}</span></div>` : ''}
<div class="g"><span>${d.type === '330' ? 'סה״כ זיכוי' : T.pre ? 'סה״כ' : 'סה״כ לתשלום'}</span><span>${m(d.total)}</span></div></div>` : ''}
${(T.pay || d.type === 'CR') && pays ? `<h3 style="margin:18px 0 0;font-size:15px">פרטי התשלום</h3><table><thead><tr><th>אמצעי</th><th>תאריך</th><th>פרטים</th><th class="n">סכום</th></tr></thead><tbody>${pays}</tbody></table>
${d.withholding ? `<div class="tot"><div><span>ניכוי במקור</span><span>${m(d.withholding)}</span></div></div>` : ''}
${!T.lines ? `<div class="tot"><div class="g"><span>${d.type === '420' ? 'סה״כ הופקד' : d.type === 'CR' ? 'סכום השיק שחזר' : 'סה״כ התקבל'}</span><span>${m(d.total)}</span></div></div>` : ''}` : ''}
${d.type === 'WO' ? `<div class="tot"><div class="g"><span>יתרה שבוטלה</span><span>${m(d.total)}</span></div></div>` : ''}
${d.notes ? `<div class="notes">${esc(d.notes)}</div>` : ''}
${signer ? `<div class="dsig"><span style="font-size:20px">🔏</span><span><b>חתום דיגיטלית</b><br>${esc(signer.name || '')}${signer.self ? ' · תעודה עצמית' : ''} · ${esc(new Date().toLocaleDateString('he-IL'))}</span></div>` : '<div class="sign">חתימה</div>'}
<div class="foot">${isImported(d) ? `<span>העתק של מסמך שהופק במקור ב-iCount · הודפס מ-Tizon Finance ${VERSION} · ${esc(new Date().toLocaleString('he-IL'))}</span><span></span>`
  : `<span>הופק ב-Tizon Finance ${VERSION} · ${esc(new Date(d.createdAt).toLocaleString('he-IL'))}</span><span>קוד אימות ${esc(d.stamp || '')}</span>`}</div>
</body></html>`;
}

/* Printed from a hidden frame — no pop-up to be blocked. "Save as PDF" is
   the same dialog. */
export function printHTML(html) {
  const f = document.createElement('iframe');
  f.style.cssText = 'position:fixed;width:0;height:0;border:0;left:-9999px';
  document.body.appendChild(f);
  f.contentDocument.open(); f.contentDocument.write(html); f.contentDocument.close();
  setTimeout(() => { try { f.contentWindow.focus(); f.contentWindow.print(); } catch {} setTimeout(() => f.remove(), 60000); }, 450);
}

/* ------------------------------------------------------------ the list */
/* Right after issuing: what the customer gets, in one place. */
export function IssuedPanel({ d, book, busy, canShareFiles, canMail, onShare, onMail, onPrint, onPdf, onAnother, onClose }) {
  const [to, setTo] = useState(d.customer?.email || '');
  const [sent, setSent] = useState('');
  return (
    <Box title="המסמך הופק" onClose={onClose}
         footer={<><button className="mg-btn" onClick={onAnother}>＋ מסמך נוסף</button><button className="mg-btn ghost" onClick={onClose}>סגור</button></>}>
      <div data-tour="doc-issued">
        <div style={{ textAlign: 'center', margin: '4px 0 16px' }}>
          <div style={{ fontSize: 44, lineHeight: 1, color: 'var(--green2)', fontWeight: 800 }}>✓</div>
          <div style={{ fontSize: 20, fontWeight: 800, marginTop: 6 }}>{docTitle(d)}</div>
          <div style={{ fontSize: 16, marginTop: 2 }}>{d.customer?.name} · <b>{fmt(d.total)}</b>{d.series === 'test' ? ' · ניסיון' : ''}</div>
        </div>
        <div style={{ display: 'grid', gap: 10 }}>
          <button className="mg-btn" style={{ padding: '14px', fontSize: 17 }} disabled={busy} onClick={() => onShare(d)}>
            {busy ? 'מכין PDF…' : canShareFiles ? '📲 שלח ללקוח (וואטסאפ ועוד)' : '📲 וואטסאפ + שמירת PDF'}</button>
          {canMail && <div style={{ display: 'flex', gap: 8 }}>
            <input dir="ltr" type="email" inputMode="email" value={to} onChange={e => setTo(e.target.value)} placeholder="אימייל הלקוח" style={{ flex: 1 }} />
            <button className="mg-btn ghost" disabled={busy || !to.trim()} onClick={async () => { if (await onMail(d, to.trim())) setSent(to.trim()); }}>✉️ שלח חתום</button>
          </div>}
          {sent && <div style={{ color: 'var(--green)', fontWeight: 700, fontSize: 14 }}>✓ נשלח ל-{sent}</div>}
          <div style={{ display: 'flex', gap: 8 }}>
            <button className="mg-btn ghost" style={{ flex: 1 }} onClick={() => onPrint(d)}>🖨 הדפס</button>
            <button className="mg-btn ghost" style={{ flex: 1 }} disabled={busy} onClick={() => onPdf(d)}>⬇ PDF</button>
          </div>
        </div>
      </div>
    </Box>
  );
}

export function undeposited(docs, series) {
  const done = new Set(docs.filter(d => d.type === '420' && !d.cancelled).flatMap(d => d.deposited || []));
  const back = new Set(docs.filter(d => d.type === 'CR' && !d.cancelled).map(d => d.chequeKey));
  return docs.filter(d => d.series === series && !d.cancelled && ['320', '400'].includes(d.type))
    .flatMap(d => (d.payments || []).map((p, i) => ({ key: `${d.id}#${i}`, d, p })))
    .filter(x => (x.p.kind === 'מזומן' || isChequeKind(x.p.kind)) && !done.has(x.key) && !back.has(x.key) && Number(x.p.amount) > 0)
    .sort((a, b) => String(a.p.date || a.d.date).localeCompare(String(b.p.date || b.d.date)));
}

export function DepositForm({ docs, series, onIssue, onClose }) {
  const list = useMemo(() => undeposited(docs, series), [docs, series]);
  const [sel, setSel] = useState(() => new Set(list.map(x => x.key)));
  const [date, setDate] = useState(todayIso());
  const [bank, setBank] = useState('');
  const [busy, setBusy] = useState(false);
  const chosen = list.filter(x => sel.has(x.key));
  const total = r2(chosen.reduce((a, x) => a + (Number(x.p.amount) || 0), 0));
  const tog = (k) => setSel(s => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; });
  const issue = async () => {
    if (!window.confirm(`להפיק הפקדת בנק של ${fmt(total)} (${chosen.length} פריטים)?`)) return;
    setBusy(true);
    const rec = newMoneyDoc(series, { type: '420', date, customer: { name: bank.trim() ? `הפקדה · ${bank.trim()}` : 'הפקדה לבנק' },
      payments: chosen.map(x => ({ kind: x.p.kind, amount: r2(x.p.amount), date: x.p.date || x.d.date, details: [x.p.details, docTitle(x.d), x.d.customer?.name].filter(Boolean).join(' · ') })),
      net: total, total, deposited: chosen.map(x => x.key) });
    try { const d = await onIssue(rec); if (d) onClose(d); } catch (e) { alert('ההפקה נכשלה · ' + dbErr(e)); }
    setBusy(false);
  };
  return <Box title="🏦 הפקדת בנק" onClose={() => onClose()} wide footer={<><button className="mg-btn" disabled={busy || !chosen.length} onClick={issue}>{busy ? 'מפיק…' : `הפק הפקדה · ${fmt(total)}`}</button><button className="mg-btn ghost" onClick={() => onClose()}>ביטול</button></>}>
    <p className="coach-p">מזומן וצ׳קים שהתקבלו בקבלות ועוד לא הופקדו. מסמנים מה נכנס לבנק היום.</p>
    <div style={row}><Field label="תאריך ההפקדה"><input type="date" value={date} onChange={e => setDate(e.target.value)} /></Field>
      <Field label="בנק / חשבון (לא חובה)"><input value={bank} onChange={e => setBank(e.target.value)} placeholder="לאומי 12-345-678901" /></Field></div>
    <div className="mg-tblwrap" style={{ marginTop: 10 }}><table className="mg-tbl"><thead><tr><th></th><th>תאריך</th><th>אמצעי</th><th>פרטים</th><th>מסמך</th><th>סכום</th></tr></thead><tbody>
      {list.map(x => <tr key={x.key}><td data-select="1"><input type="checkbox" style={{ width: 'auto' }} checked={sel.has(x.key)} onChange={() => tog(x.key)} /></td>
        <td>{heDate(x.p.date || x.d.date)}</td><td>{x.p.kind}</td><td>{x.p.details || '—'}</td><td>{docTitle(x.d)} · {x.d.customer?.name}</td><td><b>{fmt(x.p.amount)}</b></td></tr>)}
      {!list.length && <tr><td colSpan={6}><div className="mg-empty">אין מזומן או צ׳קים שממתינים להפקדה.</div></td></tr>}
    </tbody></table></div>
  </Box>;
}

export function ChequeReturnForm({ rec, docs, onIssue, onClose }) {
  const back = new Set(docs.filter(d => d.type === 'CR' && !d.cancelled).map(d => d.chequeKey));
  const cheques = (rec.payments || []).map((p, i) => ({ i, p, key: `${rec.id}#${i}` })).filter(x => isChequeKind(x.p.kind) && !back.has(x.key));
  const [pick, setPick] = useState(cheques[0]?.i ?? -1);
  const [date, setDate] = useState(todayIso());
  const [why, setWhy] = useState('אין כיסוי מספיק');
  const [busy, setBusy] = useState(false);
  const ch = cheques.find(x => x.i === Number(pick));
  const issue = async () => {
    if (!ch || !window.confirm(`לרשום שהצ׳ק של ${rec.customer?.name || ''} על סך ${fmt(ch.p.amount)} חזר?`)) return;
    setBusy(true);
    const amt = r2(ch.p.amount);
    const d = newMoneyDoc(rec.series, { type: 'CR', date, customer: { ...rec.customer }, refId: rec.id, refTitle: docTitle(rec), openRef: rec.type === '400' ? (rec.refId || '') : '',
      payments: [{ ...ch.p, amount: amt }], net: amt, total: amt, chequeKey: ch.key, notes: why.trim() });
    try { const r = await onIssue(d); if (r) onClose(r); } catch (e) { alert('ההפקה נכשלה · ' + dbErr(e)); }
    setBusy(false);
  };
  return <Box title="↩ החזרת שיק" onClose={() => onClose()} footer={<><button className="mg-btn" disabled={busy || !ch} onClick={issue}>{busy ? 'רושם…' : 'רשום החזרה'}</button><button className="mg-btn ghost" onClick={() => onClose()}>ביטול</button></>}>
    <div className="mg-note" style={{ marginBottom: 10 }}>מתוך <b>{docTitle(rec)}</b> · {rec.customer?.name}. הסכום חוזר לחוב של הלקוח{rec.type === '400' && rec.refTitle ? ` ופותח שוב את ${rec.refTitle}` : ''}.</div>
    {cheques.length ? <div style={grid}>
      <Field label="הצ׳ק"><select value={pick} onChange={e => setPick(e.target.value)}>{cheques.map(x => <option key={x.i} value={x.i}>{fmt(x.p.amount)} · {heDate(x.p.date)} · {x.p.details || 'צ׳ק'}</option>)}</select></Field>
      <Field label="תאריך ההחזרה"><input type="date" value={date} onChange={e => setDate(e.target.value)} /></Field>
      <Field label="סיבה"><input value={why} onChange={e => setWhy(e.target.value)} /></Field></div> : <div className="mg-empty">אין במסמך הזה צ׳קים שלא חזרו.</div>}
  </Box>;
}

export function WriteOffForm({ inv, docs, onIssue, onClose }) {
  const open = openOf(inv, docs);
  const [amt, setAmt] = useState(String(open));
  const [why, setWhy] = useState('');
  const [busy, setBusy] = useState(false);
  const a = r2(Number(amt) || 0);
  const issue = async () => {
    if (!window.confirm(`לבטל יתרה של ${fmt(a)} ב${docTitle(inv)}?`)) return;
    setBusy(true);
    const d = newMoneyDoc(inv.series, { type: 'WO', customer: { ...inv.customer }, refId: inv.id, refTitle: docTitle(inv), net: a, total: a, notes: why.trim() });
    try { const r = await onIssue(d); if (r) onClose(r); } catch (e) { alert('ההפקה נכשלה · ' + dbErr(e)); }
    setBusy(false);
  };
  return <Box title="✂ ביטול יתרה" onClose={() => onClose()} footer={<><button className="mg-btn" disabled={busy || a <= 0 || a > open + 0.009} onClick={issue}>{busy ? 'רושם…' : 'בטל יתרה'}</button><button className="mg-btn ghost" onClick={() => onClose()}>ביטול</button></>}>
    <div className="mg-note" style={{ marginBottom: 10 }}><b>{docTitle(inv)}</b> · {inv.customer?.name} · פתוח {fmt(open)}. ביטול יתרה סוגר חוב שלא ייגבה (הפרש קטן, הנחה בדיעבד, חוב אבוד). זה לא מבטל את החשבונית ולא משנה את המע״מ שלה; לזה יש חשבונית זיכוי.</div>
    <div style={grid}><Field label="סכום לביטול"><input inputMode="decimal" value={amt} onChange={e => setAmt(e.target.value)} /></Field>
      <Field label="סיבה"><input value={why} onChange={e => setWhy(e.target.value)} placeholder="למשל: הפרש עיגול / חוב אבוד" /></Field></div>
  </Box>;
}

export function RetainersBox({ book, rules, docs, customers, onSave, onDel, onIssueOne, onClose, flash }) {
  const types = allowedTypes(book).filter(t => ['305', '320', '400', '300'].includes(t));
  const blank = { id: '', customer: { name: '', email: '', phone: '', taxId: '' }, desc: '', price: '', incl: true, type: types[0], payKind: 'הוראת קבע', day: 1, active: true, startMonth: thisMonth() };
  const [edit, setEdit] = useState(null);
  const [busy, setBusy] = useState(false);
  const due = retDue(rules);
  const runAll = async () => {
    if (!window.confirm(`להפיק ${due.length} מסמכים לחודש ${monthName(thisMonth())}?`)) return;
    setBusy(true); let n = 0;
    for (const r of due) { if (await onIssueOne(r)) n++; else break; }
    setBusy(false); flash(`הופקו ${n} מתוך ${due.length}`);
  };
  const custOpts = (customers || []).filter(c => c.name).slice(0, 4000).map(c => ({ key: c.id, label: c.name, c, hay: [searchNorm(c.name), String(c.phone || '').replace(/\D/g, ''), normEmail(c.email)] }));
  return <Box title="🔁 ריטיינרים · חיוב חודשי קבוע" onClose={onClose} wide footer={<button className="mg-btn ghost" onClick={onClose}>סגור</button>}>
    {due.length > 0 && <div className="mg-note warn" style={{ marginBottom: 12, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
      <span style={{ flex: 1 }}><b>{due.length} ממתינים להפקה</b> ל{monthName(thisMonth())}: {due.map(r => r.customer?.name).join(', ')} · סה״כ {fmt(due.reduce((a, r) => a + (Number(r.price) || 0), 0))}</span>
      <button className="mg-btn" disabled={busy} onClick={runAll}>{busy ? 'מפיק…' : `🧾 הפק את כולם (${due.length})`}</button></div>}
    <div className="mg-tblwrap"><table className="mg-tbl"><thead><tr><th>לקוח</th><th>תיאור</th><th>סכום</th><th>מסמך</th><th>יום בחודש</th><th>הופק לאחרונה</th><th></th></tr></thead><tbody>
      {(rules || []).map(r => <tr key={r.id} style={r.active === false ? { opacity: .5 } : undefined}><td><b>{r.customer?.name}</b></td><td>{r.desc}</td><td>{fmt(r.price)}{r.incl ? '' : ' + מע״מ'}</td>
        <td>{DOC_TYPES[r.type]?.short}</td><td>{r.day}</td><td>{r.lastMonth ? monthName(r.lastMonth) : '—'}</td>
        <td style={{ whiteSpace: 'nowrap' }}><button className="mg-btn ghost sm" onClick={() => setEdit({ ...r })}>עריכה</button> <button className="mg-btn ghost sm" onClick={() => onDel(r)}>מחק</button></td></tr>)}
      {!(rules || []).length && <tr><td colSpan={7}><div className="mg-empty">עוד אין ריטיינרים. מוסיפים לקוח שמשלם סכום קבוע כל חודש.</div></td></tr>}
    </tbody></table></div>
    {!edit && <button className="mg-btn" style={{ marginTop: 10 }} onClick={() => setEdit({ ...blank })}>＋ ריטיינר חדש</button>}
    {edit && <div className="mg-card" style={{ marginTop: 12 }}>
      <div style={grid}>
        <div style={{ gridColumn: '1 / -1' }}><Field label="לקוח"><SearchPick value={edit.customer.name} options={custOpts} placeholder="שם הלקוח…"
          onType={v => setEdit(e => ({ ...e, customer: { ...e.customer, name: v } }))}
          onPick={o => setEdit(e => ({ ...e, customer: { name: o.c.name, email: o.c.email || '', phone: o.c.phone || '', taxId: o.c.taxId || '', address: [o.c.address, o.c.city].filter(Boolean).join(', ') } }))} /></Field></div>
        <Field label="תיאור בחשבונית"><input value={edit.desc} onChange={e => setEdit(x => ({ ...x, desc: e.target.value }))} placeholder="ליווי חודשי" /></Field>
        <Field label="סכום"><input inputMode="decimal" value={edit.price} onChange={e => setEdit(x => ({ ...x, price: e.target.value }))} /></Field>
        {rateOf(book) > 0 && <Field label="הסכום"><select value={edit.incl ? '1' : ''} onChange={e => setEdit(x => ({ ...x, incl: !!e.target.value }))}><option value="1">כולל מע״מ</option><option value="">לפני מע״מ</option></select></Field>}
        <Field label="מסמך"><select value={edit.type} onChange={e => setEdit(x => ({ ...x, type: e.target.value }))}>{types.map(t => <option key={t} value={t}>{DOC_TYPES[t].label}</option>)}</select></Field>
        {DOC_TYPES[edit.type]?.pay && <Field label="אמצעי תשלום"><select value={edit.payKind} onChange={e => setEdit(x => ({ ...x, payKind: e.target.value }))}>{['הוראת קבע', ...PAY_KINDS].map(k => <option key={k}>{k}</option>)}</select></Field>}
        <Field label="יום בחודש"><input inputMode="numeric" value={edit.day} onChange={e => setEdit(x => ({ ...x, day: e.target.value }))} /></Field>
        <Field label="מחודש"><input type="month" value={edit.startMonth || ''} onChange={e => setEdit(x => ({ ...x, startMonth: e.target.value }))} /></Field>
        <Field label="עד חודש (לא חובה)"><input type="month" value={edit.endMonth || ''} onChange={e => setEdit(x => ({ ...x, endMonth: e.target.value }))} /></Field>
        <Field label="פעיל"><select value={edit.active === false ? '' : '1'} onChange={e => setEdit(x => ({ ...x, active: !!e.target.value }))}><option value="1">כן</option><option value="">מושהה</option></select></Field>
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
        <button className="mg-btn" disabled={!edit.customer.name.trim() || !(Number(edit.price) > 0) || !edit.desc.trim()} onClick={async () => { if (await onSave({ ...edit, id: edit.id || uid('ret'), price: r2(edit.price), day: Math.min(28, Math.max(1, Number(edit.day) || 1)) })) setEdit(null); }}>שמור</button>
        <button className="mg-btn ghost" onClick={() => setEdit(null)}>ביטול</button></div>
    </div>}
    <p className="coach-p" style={{ marginTop: 12 }}>כל חודש, מהיום שנקבע, הריטיינרים מופיעים כאן וברשימת המסמכים כממתינים. ההפקה רק בלחיצה שלך. חיוב בכרטיס אוטומטי דורש הרשאה בחברת הסליקה; עד אז רושמים כאן את אמצעי התשלום שבפועל.</p>
  </Box>;
}

export function DocsTab({ quick = null, book, docs, customers = [], items = [], onIssue, onPrinted, onSent, onLog, server, ro, flash, ita, onRequestAlloc, onManualAlloc,
                  payreqs = [], payOk = null, onPayCreated, onPayCancel, onPayRefresh, onSetup, icount = null, onPayReplace = null,
                  retainers = [], onRetSave, onRetDel }) {
  const [busyId, setBusyId] = useState('');
  const [money, setMoney] = useState(null);          // { kind: 'CR' | 'WO' | '420', d }
  const [retOpen, setRetOpen] = useState(false);
  const [payForm, setPayForm] = useState(false);
  const [form, setForm] = useState(null);
  const [done, setDone] = useState(null);
  const [month, setMonth] = useState('');
  const [type, setType] = useState('');
  const [src, setSrc] = useState('');
  const series = docSeries(book);
  const undepN = useMemo(() => undeposited(docs, series).length, [docs, series]);
  const retDueN = retDue(retainers).length;
  /* One retainer, this month: its document, then the month marked done. */
  const issueRetainer = async (r) => {
    const rate = rateOf(book), T = DOC_TYPES[r.type] || {};
    const lines = T.lines ? [{ desc: r.desc, qty: 1, price: r2(r.price) }] : [];
    const t = T.lines ? docTotals(lines, !!r.incl, T.vat ? rate : 0) : { net: r2(r.price), vat: 0, total: r2(r.price) };
    const rec = { id: `ret_${r.id}_${thisMonth()}`, type: r.type, series, date: todayIso(), customer: { ...r.customer }, lines, incl: !!r.incl, vatRate: T.lines && T.vat ? rate : 0,
      net: t.net, vat: t.vat, total: t.total, payments: T.pay ? [{ kind: r.payKind || 'הוראת קבע', amount: t.total, date: todayIso(), details: '' }] : [],
      notes: `${r.desc} · ${monthName(thisMonth())}`, retainer: r.id, createdBy: cloud?.auth?.currentUser?.email || '', printCount: 0, createdAt: new Date().toISOString() };
    try { const d = await onIssue(rec); if (!d) return false; await onRetSave({ ...r, lastMonth: thisMonth() }); return true; }
    catch (e) { flash('הפקת הריטיינר נכשלה · ' + dbErr(e)); return false; }
  };
  /* The quick button at the top of the business opens a new document here at once. */
  useEffect(() => {
    if (!quick || ro) return;
    if (quick.pay) { setPayForm(true); return; }
    if (allowedTypes(book).length) setForm({ type: quick.type && allowedTypes(book).includes(quick.type) ? quick.type : allowedTypes(book)[0] });
  }, [quick]);
  const hasImp = docs.some(isImported);
  const list = docs.filter(d => (!month || d.date.startsWith(month)) && (!type || d.type === type)
                              && (!src || (src === 'import' ? isImported(d) : !isImported(d))))
    /* Newest first: by the document's date, then by its number. */
    .sort((a, b) => (b.date || '').localeCompare(a.date || '') || ((Number(b.number) || 0) - (Number(a.number) || 0)) || (b.createdAt || '').localeCompare(a.createdAt || ''));
  const openInv = docs.filter(d => d.type === '305' && d.series === series && openOf(d, docs) > 0.009);

  /* One original only: a second quick click, or a print whose count did not save yet, prints a copy. */
  const printedNow = useRef(new Set());
  const isCopy = (d) => { const c = (d.printCount || 0) > 0 || printedNow.current.has(d.id); printedNow.current.add(d.id); return c; };
  const print = async (d) => { printHTML(docHTML(book, d, isCopy(d))); onPrinted(d); };
  const canSign = !!(cloud && server?.sign);
  const canMail = !!(cloud && server?.sign && server?.mail);
  /* A PDF: signed when the certificate is set up, plain otherwise. */
  /* The document as a PDF: signed when the certificate is set up. */
  const makePdf = async (d) => {
    const raw = await docPDF(book, d, isCopy(d), canSign ? (server.cert || { name: book.legalName || book.name }) : null);
    let bytes = new Uint8Array(raw);
    if (canSign) {
      const r = await fnCall({ action: 'doc', pdf: b64(raw), title: docTitle(d), business: book.legalName || book.name, businessEmail: book.email || '' });
      bytes = unb64(r.pdf);
    }
    onLog({ action: canSign ? 'sign' : 'pdf', docId: d.id, title: docTitle(d), series: d.series });
    onPrinted(d, true);
    return bytes;
  };
  const pdf = async (d) => {
    setBusyId(d.id);
    try { saveBytes(pdfName(d), await makePdf(d), 'application/pdf'); }
    catch (e) { flash('הפקת ה-PDF נכשלה · ' + (e.message || '')); }
    setBusyId('');
  };
  /* On a phone: the PDF itself goes to WhatsApp (or anywhere) through the share sheet.
     Where files cannot be shared, the PDF is saved and WhatsApp opens with the message. */
  const shareMsg = (d) => `שלום ${d.customer?.name || ''},\nמצורפת ${docTitle(d)} על סך ${fmt(d.total)}.\nתודה, ${book.legalName || book.name}`;
  const share = async (d) => {
    setBusyId(d.id);
    try {
      const bytes = await makePdf(d);
      const file = new File([bytes], pdfName(d), { type: 'application/pdf' });
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: docTitle(d), text: shareMsg(d) }).catch(e => { if (e?.name !== 'AbortError') throw e; });
      } else {
        saveBytes(pdfName(d), bytes, 'application/pdf');
        if (d.customer?.phone) window.open(`https://wa.me/${waPhone(d.customer.phone)}?text=${encodeURIComponent(shareMsg(d) + '\n(ה-PDF נשמר במחשב: גרור אותו לשיחה)')}`, '_blank');
        else flash('ה-PDF נשמר. אפשר לצרף אותו לכל שיחה.');
      }
      onSent(d, 'share');
    } catch (e) { flash('השיתוף נכשל · ' + (e.message || '')); }
    setBusyId('');
  };
  const canShareFiles = typeof navigator !== 'undefined' && !!navigator.canShare && (() => { try { return navigator.canShare({ files: [new File(['x'], 'x.pdf', { type: 'application/pdf' })] }); } catch { return false; } })();
  const sendSigned = async (d, toIn) => {
    const to = toIn || window.prompt('לאיזה אימייל לשלוח?', d.customer?.email || '');
    if (!to) return false;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to.trim())) { flash('כתובת האימייל לא תקינה'); return false; }
    setBusyId(d.id);
    try {
      const raw = await docPDF(book, d, (d.printCount || 0) > 0, server?.cert || { name: book.legalName || book.name });
      await fnCall({ action: 'doc', pdf: b64(raw), to, replyTo: book.email || '', filename: pdfName(d),
        title: docTitle(d), business: book.legalName || book.name, businessEmail: book.email || '',
        subject: `${docTitle(d)} · ${book.legalName || book.name}`,
        text: `שלום ${d.customer?.name || ''},\n\nמצורפת ${docTitle(d)} על סך ${fmt(d.total)}, חתומה דיגיטלית.\n\nתודה,\n${book.legalName || book.name}` });
      onSent(d, to);
      flash(`${docTitle(d)} נשלחה חתומה ל-${to}`);
      setBusyId(''); return true;
    } catch (e) {
      flash(e.message === 'no-cert' ? 'אין תעודת חתימה מוגדרת בשרת' : e.message === 'no-mail' ? 'שליחת מייל לא מוגדרת בשרת' : 'השליחה נכשלה · ' + (e.message || ''));
    }
    setBusyId(''); return false;
  };
  const send = (d, how) => {
    const text = `שלום ${d.customer?.name || ''},\nמצורפת ${docTitle(d)} על סך ${fmt(d.total)}.\nתודה, ${book.legalName || book.name}`;
    if (how === 'wa') window.open(`https://wa.me/${waPhone(d.customer?.phone)}?text=${encodeURIComponent(text)}`, '_blank');
    else window.location.href = `mailto:${d.customer?.email || ''}?subject=${encodeURIComponent(docTitle(d))}&body=${encodeURIComponent(text + '\n\n(המסמך מצורף כ-PDF)')}`;
  };

  const sendBtns = (d) => <>
    {canShareFiles ? <button className="mg-btn ghost sm" disabled={busyId === d.id} onClick={() => share(d)}>📲 שתף</button>
      : d.customer?.phone && <button className="mg-btn ghost sm" onClick={() => send(d, 'wa')}>וואטסאפ</button>}
    {d.customer?.email && <button className="mg-btn ghost sm" onClick={() => send(d, 'mail')}>מייל</button>}</>;
  const [lim, more] = useLimit([month, type, src]);
  /* Folders: the list gathered by month, customer or type, each opened by a tap.
     On a phone the actions of a document wait behind ⋯ so a row stays one row. */
  const phone = usePhone();
  const [groupBy, setGroupBy] = useState(() => lsGet('tzbooks_docs_group', null) ?? (typeof matchMedia === 'function' && matchMedia('(max-width:640px)').matches ? 'month' : ''));
  const setGroup = (g) => { setGroupBy(g); lsSet('tzbooks_docs_group', g); setOpenG(null); };
  const [openG, setOpenG] = useState(null);
  const [gLim, setGLim] = useState({});
  const [act, setAct] = useState('');
  const MONTHS_HE = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];
  const groups = useMemo(() => {
    if (!groupBy) return null;
    const m = new Map();
    for (const d of list) {
      const k = groupBy === 'month' ? String(d.date || '').slice(0, 7) : groupBy === 'type' ? d.type : (normName(d.customer?.name) || '—');
      if (!m.has(k)) m.set(k, { key: k, label: groupBy === 'month' ? (k ? `${MONTHS_HE[Number(k.slice(5, 7)) - 1]} ${k.slice(0, 4)}` : 'ללא תאריך')
                                       : groupBy === 'type' ? (DOC_TYPES[k]?.label || k) : (d.customer?.name || 'ללא לקוח'), items: [], total: 0 });
      const g = m.get(k); g.items.push(d); g.total += (d.type === '330' ? -1 : 1) * (Number(d.total) || 0);
    }
    const out = [...m.values()];
    if (groupBy === 'cust') out.sort((a, b) => b.total - a.total);
    return out;
  }, [list, groupBy]);
  const isOpen = (k) => openG ? openG.has(k) : groups?.[0]?.key === k;
  const rowOf = (d) => {
            const open = d.type === '305' ? openOf(d, docs) : 0;
            const credited = docs.some(x => x.refId === d.id && x.type === '330');
            return (
              <tr key={d.id}>
                <td><b>{docLabel(d)}</b> <span dir="ltr">{docNum(d)}</span>{d.series === 'test' && <span className="mg-chip warn" style={{ marginInlineStart: 6 }}>ניסיון</span>}
                  {isImported(d) && <span className="mg-chip" style={{ marginInlineStart: 6 }}>iCount</span>}
                  {d.cancelled && <span className="mg-chip bad" style={{ marginInlineStart: 6 }}>מבוטל</span>}
                  {d.allocationNo && <span className="mg-chip ok" style={{ marginInlineStart: 6 }} title={d.allocationNo}>הקצאה {String(d.allocationNo).slice(-9)}</span>}
                  {needsAlloc(book, d) && !d.allocationNo && <span className="mg-chip bad" style={{ marginInlineStart: 6 }}>חסר מספר הקצאה</span>}</td>
                <td>{heDate(d.date)}</td>
                <td>{d.customer?.name}</td>
                <td><b>{d.type === '330' ? '‎-' : ''}{fmt(d.total)}</b></td>
                <td>{isImported(d) ? <span className="mg-chip">היסטוריה</span>
                  : credited ? <span className="mg-chip bad">זוכתה</span>
                  : d.type === '305' ? (open > 0.009 ? <span className="mg-chip warn">פתוחה · {fmt(open)}</span> : <span className="mg-chip ok">שולמה</span>)
                  : DOC_TYPES[d.type]?.pre ? (() => { const to = docs.find(x => x.fromId === d.id); return to ? <span className="mg-chip ok">הופקה {docTitle(to)}</span> : <span className="mg-chip">{d.type === '500' ? 'נשלחה לספק' : 'ממתינה'}</span>; })()
                  : d.type === '420' ? <span className="mg-chip ok">הופקד · {(d.payments || []).length} פריטים</span>
                  : d.type === 'CR' ? <span className="mg-chip bad">שיק חזר</span>
                  : d.type === 'WO' ? <span className="mg-chip">יתרה בוטלה</span>
                  : docs.some(x => x.type === 'CR' && x.refId === d.id && !x.cancelled) ? <span className="mg-chip bad">שיק חזר</span>
                  : <span className="mg-chip ok">הופק</span>}
                  {(d.printCount || 0) > 0 && !isImported(d) && <span className="mg-chip" style={{ marginInlineStart: 4 }}>הודפס</span>}</td>
                <td>{isImported(d) ? <><button className="mg-btn ghost sm keep" onClick={() => printHTML(docHTML(book, d, true))}>🖨 העתק</button>
                  <div style={{ fontSize: 12, color: 'var(--muted)' }}>המקור הופק ב-iCount</div></> :
                  <div className="doc-acts" style={{ display: 'flex', gap: 4, flexWrap: phone || act === d.id ? 'wrap' : 'nowrap' }}>
                  <button className="mg-btn ghost sm keep" onClick={() => print(d)}>🖨 {(d.printCount || 0) > 0 ? 'העתק' : 'הדפס'}</button>
                  <button className="mg-btn ghost sm keep" disabled={busyId === d.id} onClick={() => pdf(d)}>{busyId === d.id ? '…' : canSign ? 'PDF חתום' : 'PDF'}</button>
                  {/* The usual ways out stay in sight; everything else waits behind ⋯ (on a phone, all but print and PDF). */}
                  {!phone && sendBtns(d)}
                  {d.sentTo && <span className="mg-chip ok" title={`${d.sentTo} · ${d.sentAt || ''}`}>✓ נשלח</span>}
                  <button className="mg-btn ghost sm act-more" aria-expanded={act === d.id} title="עוד פעולות" onClick={() => setAct(act === d.id ? '' : d.id)}>{act === d.id ? '✕' : '⋯'}</button>
                  {act === d.id && <>
                  {canMail && <button className="mg-btn ghost sm" disabled={busyId === d.id} onClick={() => sendSigned(d)}>✉ שלח חתום</button>}
                  {needsAlloc(book, d) && !d.allocationNo && <>
                    {ita?.connected && <button className="mg-btn sm" disabled={busyId === d.id}
                      onClick={async () => { setBusyId(d.id); await onRequestAlloc(d); setBusyId(''); }}>בקש מספר הקצאה</button>}
                    <button className="mg-btn ghost sm" onClick={() => { const n = window.prompt('מספר ההקצאה שהתקבל מרשות המסים:'); if (n && n.trim()) onManualAlloc(d, n.trim()); }}>הזן הקצאה</button></>}
                  {phone && sendBtns(d)}
                  {d.type === '305' && d.series === series && open > 0.009 && <button className="mg-btn ghost sm" onClick={() => setForm({ type: '400', ref: d })}>קבלה</button>}
                  {!ro && DOC_TYPES[d.type]?.pre && d.type !== '500' && d.series === series && !docs.some(x => x.fromId === d.id) &&
                    <button className="mg-btn sm" onClick={() => setForm({ type: allowedTypes(book)[0], from: d })}>→ חשבונית</button>}
                  {!ro && d.type === '305' && d.series === series && open > 0.009 && <button className="mg-btn ghost sm" onClick={() => setMoney({ kind: 'WO', d })}>ביטול יתרה</button>}
                  {!ro && ['320', '400'].includes(d.type) && d.series === series && (d.payments || []).some(p => isChequeKind(p.kind)) &&
                    <button className="mg-btn ghost sm" onClick={() => setMoney({ kind: 'CR', d })}>החזרת שיק</button>}
                  {['305', '320'].includes(d.type) && d.series === series && !credited && book.dealerType !== 'exempt' &&
                    <button className="mg-btn ghost sm" onClick={() => setForm({ type: '330', ref: d })}>זיכוי</button>}
                  </>}
                </div>}</td>
              </tr>
            );
          };
  const toggleG = (k) => setOpenG(() => { const n = new Set(groups.filter(g => isOpen(g.key)).map(g => g.key)); n.has(k) ? n.delete(k) : n.add(k); return n; });
  return (
    <>
      {series === 'test'
        ? <div data-tour="docs-mode" className="mg-note warn" style={{ marginBottom: 12 }}>
            <b>מצב ניסיון.</b> המסמכים מקבלים מספרי T-, עליהם מודפס "מסמך ניסיון · לא לצורכי מס", והם לא נספרים כהכנסה.
            {!cloud ? ' מצב אמיתי אפשרי רק כשהמערכת מחוברת לענן.' : ' מעבר למצב אמיתי: הגדרות העסק ← מסמכים.'}</div>
        : <div data-tour="docs-mode" className="mg-note" style={{ marginBottom: 12 }}><b>מצב אמיתי.</b> המסמכים הם מסמכי מס, נספרים כהכנסה ואי אפשר למחוק או לערוך אותם.</div>}
      <div data-tour="docs-new" style={{ ...row, marginBottom: 12 }}>
        {/* The everyday document in front; the other kinds one tap away under "מסמך אחר". */}
        {allowedTypes(book).slice(0, 1).map(t => (
          <button key={t} className="mg-btn" onClick={() => setForm({ type: t })}>＋ {DOC_TYPES[t].label}</button>
        ))}
        {(payOk?.zcredit || payOk?.upay) && !ro && <button data-tour="docs-paynew" className="mg-btn" style={{ background: '#1f4e79' }} onClick={() => setPayForm(true)}>💳 דף סליקה</button>}
        {!ro && <details data-tour="docs-more" className="more-docs">
          <summary className="mg-btn ghost">＋ מסמך אחר ▾</summary>
          <div className="more-docs-pop" onClick={e => { if (e.target.closest('button')) e.currentTarget.parentElement.removeAttribute('open'); }}>
            {allowedTypes(book).length > 1 && <><div className="mdp-h">מסמכי מס</div>
              {allowedTypes(book).slice(1).map(t => <button key={t} onClick={() => setForm({ type: t })}>{DOC_TYPES[t].label}</button>)}</>}
            <div className="mdp-h">לפני חיוב</div>
            {PRE_TYPES.map(t => <button key={t} onClick={() => setForm({ type: t })}>{DOC_TYPES[t].label}</button>)}
            <div className="mdp-h">כספים</div>
            <button onClick={() => setForm({ type: '400', deposit: true })}>קבלה על פיקדון</button>
            <button onClick={() => setMoney({ kind: '420' })}>הפקדת בנק{undepN ? ` (${undepN} ממתינים)` : ''}</button>
            <div className="mdp-h">חיוב קבוע</div>
            <button onClick={() => setRetOpen(true)}>ריטיינרים{retDueN ? ` (${retDueN} להפקה)` : ''}</button>
            <div className="mdp-note">החזרת שיק וביטול יתרה: מהשורה של הקבלה או החשבונית ברשימה.</div>
          </div></details>}
      </div>
      {!ro && retDueN > 0 && <div className="mg-note warn" style={{ marginBottom: 12, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
        <span style={{ flex: 1 }}>🔁 <b>{retDueN} ריטיינרים</b> ממתינים להפקה ל{monthName(thisMonth())}.</span>
        <button className="mg-btn sm" onClick={() => setRetOpen(true)}>לריטיינרים</button></div>}
      {icount && <div data-tour="docs-icount" className={'mg-note' + (icount.err ? ' bad' : '')} style={{ marginBottom: 12, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', fontSize: 14 }}>
        <span style={{ flex: 1, minWidth: 180 }}>🔗 <b>iCount</b> · {icount.busy ? 'מושך מסמכים…' : icount.err ? icount.err : icount.msg ? icount.msg : icount.at ? `עודכן ${new Date(icount.at).toLocaleString('he-IL', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })}` : 'עוד לא נמשך'}</span>
        <button className="mg-btn sm keep" disabled={icount.busy} onClick={icount.sync}>{icount.busy ? '…' : '↻ משוך מ-iCount'}</button>
      </div>}
      <PayList book={book} list={payreqs} onCancel={onPayCancel} onRefresh={onPayRefresh} flash={flash} ro={ro} onEdit={onPayReplace && (payOk?.zcredit || payOk?.upay) ? (p) => setPayForm({ preset: p }) : null} />
      {payOk && (payOk.zcredit || payOk.upay) && !payreqs.length && !ro && <div className="mg-note" style={{ marginBottom: 12, fontSize: 14 }}>💳 דפי סליקה מוכנים. "דף סליקה" למעלה שולח ללקוח קישור לתשלום בכרטיס, ואחרי התשלום מופקת לו חשבונית לבד.</div>}
      {onSetup && !ro && cloud && !(payOk && (payOk.zcredit || payOk.upay)) && <div className="mg-note" style={{ marginBottom: 12, fontSize: 14 }}>💳 רוצה לשלוח ללקוח קישור לתשלום בכרטיס, עם חשבונית אוטומטית? <button className="mg-linkish" onClick={onSetup}>הגדרת דפי סליקה (זד קרדיט או יופיי)</button></div>}
      <div data-tour="docs-filters" style={{ ...row, marginBottom: 12 }}>
        <Field label="חודש"><input type="month" value={month} onChange={e => setMonth(e.target.value)} /></Field>
        <Field label="סוג"><select value={type} onChange={e => setType(e.target.value)}>
          <option value="">הכול</option>{[...new Set([...allowedTypes(book), ...docs.map(d => d.type)])].filter(t => DOC_TYPES[t]).map(t => <option key={t} value={t}>{DOC_TYPES[t].label}</option>)}</select></Field>
        <Field label="קיבוץ"><select value={groupBy} onChange={e => setGroup(e.target.value)}>
          <option value="">ללא</option><option value="month">📁 לפי חודש</option><option value="cust">📁 לפי לקוח</option><option value="type">📁 לפי סוג</option></select></Field>
        {hasImp && <Field label="מקור"><select value={src} onChange={e => setSrc(e.target.value)}>
          <option value="">הכול</option><option value="own">Tizon Finance</option><option value="import">iCount</option></select></Field>}
        {openInv.length > 0 && <div className="mg-note" style={{ alignSelf: 'center' }}>
          {openInv.length} חשבוניות פתוחות בסך {fmt(openInv.reduce((a, d) => a + openOf(d, docs), 0))}</div>}
      </div>
      <ViewSwitch />
      <div data-tour="docs-table" className="mg-tblwrap"><table className="mg-tbl">
        <thead><tr><th>מסמך</th><th>תאריך</th><th>לקוח</th><th>סה״כ</th><th>מצב</th><th></th></tr></thead>
        <tbody>
          {groups ? groups.map(g => { const o = isOpen(g.key), n = gLim[g.key] || 50; return <React.Fragment key={'g' + g.key}>
            <tr className="grp" onClick={() => toggleG(g.key)} aria-expanded={o}><td colSpan={6}>{o ? '▾' : '◂'} <bdi>{g.label}</bdi><span className="grp-n"> · <bdi>{g.items.length} מסמכים</bdi></span><span className="grp-t">{fmt(g.total)}</span></td></tr>
            {o && g.items.slice(0, n).map(rowOf)}
            {o && g.items.length > n && <tr className="showmore"><td colSpan={6} style={{ textAlign: 'center', padding: 10 }}>
              <button className="mg-btn ghost sm" onClick={() => setGLim(x => ({ ...x, [g.key]: n + 100 }))}>הצג עוד · {n} מתוך {g.items.length}</button></td></tr>}
          </React.Fragment>; }) : list.slice(0, lim).map(rowOf)}
          {!list.length && <tr><td colSpan={6}><div className="mg-empty">עוד לא הופקו מסמכים.</div></td></tr>}
          {!groups && <ShowMore n={lim} total={list.length} onMore={more} cols={9} />}
        </tbody>
      </table></div>
      <div className="mg-note" style={{ marginTop: 12 }}>
        {canMail ? 'שליחה חתומה: "שלח חתום" מייצר PDF, חותם עליו בתעודה הדיגיטלית ושולח במייל.'
          : canSign ? 'PDF חתום מוכן. לשליחה במייל ישירות מכאן, צריך להגדיר בשרת גם שליחת מייל.'
          : 'חשבונית שנשלחת דיגיטלית צריכה חתימה אלקטרונית מאובטחת. עד שתוגדר תעודה: מדפיסים ומוסרים ביד, או שולחים PDF רק למטרות ניסיון.'}
        {' '}מסמך שהופק לא נמחק ולא נערך; טעות מתקנים בחשבונית זיכוי.
      </div>
      {money?.kind === '420' && <DepositForm docs={docs} series={series} onIssue={onIssue} onClose={(d) => { setMoney(null); if (d) flash(`${docTitle(d)} הופקה`); }} />}
      {money?.kind === 'CR' && <ChequeReturnForm rec={money.d} docs={docs} onIssue={onIssue} onClose={(d) => { setMoney(null); if (d) flash(`${docTitle(d)} נרשמה`); }} />}
      {money?.kind === 'WO' && <WriteOffForm inv={money.d} docs={docs} onIssue={onIssue} onClose={(d) => { setMoney(null); if (d) flash(`${docTitle(d)} נרשם`); }} />}
      {retOpen && <RetainersBox book={book} rules={retainers} docs={docs} customers={customers} onSave={onRetSave} onDel={onRetDel} onIssueOne={issueRetainer} flash={flash} onClose={() => setRetOpen(false)} />}
      {payForm && <PayForm book={book} payOk={payOk} docs={docs} customers={customers} items={items} flash={flash} preset={payForm.preset || null}
                           onCreated={(r, c) => { onPayCreated(r, c); if (payForm.preset) onPayReplace(payForm.preset, r); }} onClose={() => setPayForm(false)} />}
      {form && <DocForm book={book} docs={docs} customers={customers} items={items} preset={form} itaReady={!!ita?.connected} series={series} onClose={() => setForm(null)}
                        onIssue={async (rec) => { const d = await onIssue(rec); if (d) { setForm(null); setDone(d); } return d; }} />}
      {done && <IssuedPanel d={docs.find(x => x.id === done.id) || done} book={book} busy={busyId === done.id} canShareFiles={canShareFiles} canMail={canMail}
                            onShare={share} onMail={sendSigned} onPrint={print} onPdf={pdf}
                            onAnother={() => { const t = done.type; setDone(null); setForm({ type: t === '400' || t === '330' ? allowedTypes(book)[0] : t }); }}
                            onClose={() => setDone(null)} />}
    </>
  );
}

export function searchRank(hay, q) {
  if (!q) return 0;
  const words = q.split(' ').filter(Boolean); let score = 0;
  for (const w of words) {
    const d = w.replace(/\D/g, '');
    let best = 0;
    for (const h of hay) {
      if (!h) continue;
      if (h === w) best = Math.max(best, 5);
      else if (h.startsWith(w)) best = Math.max(best, 4);
      else if (h.includes(' ' + w)) best = Math.max(best, 3);
      else if (h.includes(w)) best = Math.max(best, 2);
      else if (d.length >= 3 && h.replace(/\D/g, '').includes(d)) best = Math.max(best, 2);
    }
    if (!best) return -1;
    score += best;
  }
  return score;
}

export function SearchPick({ value, onType, options, onPick, placeholder, disabled, renderSub, max = 8, autoFocus, emptyHint, inputProps = {} }) {
  const [open, setOpen] = useState(false);
  const [hi, setHi] = useState(0);
  const q = searchNorm(value);
  const shown = useMemo(() => {
    if (!open) return [];
    if (!q) return options.slice(0, max);
    const r = [];
    for (const o of options) { const sc = searchRank(o.hay, q); if (sc >= 0) r.push([sc, o]); }
    return r.sort((a, b) => b[0] - a[0] || (b[1].rank || 0) - (a[1].rank || 0)).slice(0, max).map(x => x[1]);
  }, [open, q, options, max]);
  useEffect(() => setHi(0), [q]);
  const pick = (o) => { onPick(o); setOpen(false); };
  return (
    <div className="tz-pick" style={{ position: 'relative' }}>
      <input value={value} disabled={disabled} placeholder={placeholder} autoFocus={autoFocus} autoComplete="off" {...inputProps}
             onFocus={() => setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 180)}
             onChange={e => { onType(e.target.value); setOpen(true); }}
             onKeyDown={e => {
               if (!shown.length) return;
               if (e.key === 'ArrowDown') { e.preventDefault(); setHi(h => Math.min(h + 1, shown.length - 1)); }
               else if (e.key === 'ArrowUp') { e.preventDefault(); setHi(h => Math.max(h - 1, 0)); }
               else if (e.key === 'Enter') { e.preventDefault(); pick(shown[hi]); }
               else if (e.key === 'Escape') setOpen(false);
             }} />
      {value && !disabled && <button type="button" className="tz-pick-x" aria-label="נקה" onMouseDown={e => e.preventDefault()} onClick={() => { onType(''); setOpen(true); }}>×</button>}
      {open && (shown.length > 0 || (q && emptyHint)) && (
        <div className="tz-pick-list" role="listbox">
          {shown.map((o, i) => (
            <div key={o.key} role="option" aria-selected={i === hi} className={'tz-pick-row' + (i === hi ? ' on' : '')}
                 onMouseDown={e => e.preventDefault()} onClick={() => pick(o)} onMouseEnter={() => setHi(i)}>
              <div className="t">{o.label}</div>{renderSub && <div className="s">{renderSub(o)}</div>}
            </div>))}
          {!shown.length && <div className="tz-pick-row empty">{emptyHint}</div>}
        </div>)}
    </div>
  );
}

export function DocForm({ book, docs, customers = [], items = [], preset, series, onIssue, onClose, itaReady = false }) {
  const rate = rateOf(book);
  const ref = preset.ref || null;
  /* Turned from a quote, order or delivery note: its customer and lines come along. */
  const from = preset.from || null;
  const deposit = !!preset.deposit;
  const [type, setType] = useState(preset.type);
  const T = DOC_TYPES[type];
  /* A credit note follows the invoice it credits, even if the rate changed since. */
  const vatRate = !T.vat ? 0 : (type === '330' && ref && ref.vatRate !== undefined ? Number(ref.vatRate) || 0 : rate);
  /* One id for this document however many times issuing is tried: a retry after a timeout finds it issued. */
  const docId = useRef(uid('doc'));
  const [date, setDate] = useState(todayIso());
  const [cust, setCust] = useState(() => ref ? { ...ref.customer } : from ? { ...from.customer } : { name: '', taxId: '', address: '', phone: '', email: '' });
  const [incl, setIncl] = useState(ref ? !!ref.incl : from ? !!from.incl : true);
  const [lines, setLines] = useState(() => ref && type === '330' ? ref.lines.map(l => ({ ...l })) : from ? (from.lines || []).map(l => ({ ...l })) : [{ desc: '', qty: 1, price: '' }]);
  const [validDays, setValidDays] = useState(30);
  const [seg, setSeg] = useState(() => preset?.from?.seg || preset?.seg || '');
  const tot = T.lines ? docTotals(lines, incl, vatRate) : null;
  const refOpen = ref && type === '400' ? openOf(ref, docs) : 0;
  /* The payment method used last in this business comes first: most documents are paid the same way. */
  const lastKind = (() => { try { const k = localStorage.getItem('tzbooks_lastpay_' + book.id); return PAY_KINDS.includes(k) ? k : 'העברה בנקאית'; } catch { return 'העברה בנקאית'; } })();
  const [pays, setPays] = useState(() => [{ kind: lastKind, amount: ref && type === '400' ? refOpen : '', date: todayIso(), details: '' }]);
  /* Less on the screen: details open on request (or when they already hold something). */
  const [moreCust, setMoreCust] = useState(false);
  const [payMore, setPayMore] = useState(false);
  const [showWh, setShowWh] = useState(false);
  const [showNotes, setShowNotes] = useState(false);
  const paySum = r2(pays.reduce((a, p) => a + (Number(p.amount) || 0), 0));
  const [alloc, setAlloc] = useState('');
  const [wh, setWh] = useState('');
  const whAmt = r2(Number(wh) || 0);
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  /* Customers to search: the customer list, and anyone issued to before who
     is not on it. The most recently served come first. */
  const custOpts = useMemo(() => {
    const last = {}; docs.forEach(d => { const k = normName(d.customer?.name); if (k && (d.date || '') > (last[k] || '')) last[k] = d.date; });
    const out = []; const idx = custIndex([]);
    customers.filter(c => c.name).forEach(c => { out.push({ key: c.id, label: c.name, c,
      val: { name: c.name, taxId: c.taxId || '', address: [c.address, c.city].filter(Boolean).join(', '), phone: c.phone || '', email: c.email || '' } }); idx.add(c); });
    const seen = new Set();
    docs.forEach(d => { const c = d.customer; const k = normName(c?.name);
      if (!k || seen.has(k)) return; seen.add(k); if (idx.find(c).length) return;
      out.push({ key: 'doc:' + k, label: c.name, c, val: { name: c.name, taxId: c.taxId || '', address: c.address || '', phone: c.phone || '', email: c.email || '' } }); });
    out.forEach(o => { o.hay = custIdents(o.c).flatMap(x => [searchNorm(x.name), String(x.phone || '').replace(/\D/g, ''), normEmail(x.email), String(x.taxId || '').replace(/\D/g, '')]);
      o.rank = Math.max(...custIdents(o.c).map(x => Number(String(last[normName(x.name)] || '').replace(/\D/g, '')) || 0)); });
    return out.sort((a, b) => b.rank - a.rank);
  }, [docs, customers]);
  const [picked, setPicked] = useState(false);
  /* Picking a customer fills their details; typing past one clears them, so
     one customer's tax id never ends up on another's document. */
  const typeName = (name) => {
    /* A name typed in full that belongs to exactly one customer counts as picking them. */
    const n = searchNorm(name), hit = n ? custOpts.filter(o => searchNorm(o.label) === n) : [];
    if (hit.length === 1) { setCust({ ...hit[0].val, name }); setPicked(true); return; }
    setCust(c => picked ? { name, taxId: '', address: '', phone: '', email: '' } : { ...c, name }); setPicked(false);
  };
  const pickCust = (o) => { setCust({ ...o.val }); setPicked(true); };

  const total = T.lines ? tot.total : paySum;
  const needAlloc = ['305', '320'].includes(type) && vatRate > 0 && digitsOf(cust.taxId).length === 9 && (tot?.net || 0) > ALLOC_THRESHOLD;
  const lastDate = docs.filter(d => d.type === type && d.series === series).map(d => d.date).sort().pop() || '';

  useEffect(() => { if (T.pay && T.lines && pays.length === 1) setPays(p => [{ ...p[0], amount: r2((tot.total || 0) - whAmt) || '' }]); }, [tot?.total, type, whAmt]);

  const problems = [];
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) problems.push('חסר תאריך');
  if (ref && ref.series !== series) problems.push(ref.series === 'test' ? 'זה מסמך ניסיון: אי אפשר להפיק עליו קבלה או זיכוי אמיתיים' : 'אי אפשר להפיק מסמך ניסיון על מסמך אמיתי');
  if (!String(cust.name).trim()) problems.push('חסר שם לקוח');
  if (T.lines && !lines.some(l => String(l.desc).trim() && Number(l.qty) && Number(l.price))) problems.push('צריך לפחות שורה אחת עם תיאור, כמות ומחיר');
  if (total <= 0) problems.push('הסכום צריך להיות גדול מאפס');
  if (T.pay && T.lines && Math.abs(paySum + whAmt - tot.total) > 0.009) problems.push(`התשלומים${whAmt ? ' והניכוי במקור' : ''} (${fmt(paySum + whAmt)}) שונים מסה״כ המסמך (${fmt(tot.total)})`);
  if (type === '400' && ref && paySum + whAmt - refOpen > 0.009) problems.push(`הקבלה גבוהה מהיתרה הפתוחה (${fmt(refOpen)})`);
  if (type === '330' && ref && total - ref.total > 0.009) problems.push('הזיכוי גבוה מהחשבונית המקורית');
  if (lastDate && date < lastDate) problems.push(`התאריך מוקדם מהמסמך האחרון מסוג זה (${heDate(lastDate)})`);
  if (needAlloc && series === 'live' && !alloc.trim() && !itaReady) problems.push('חסר מספר הקצאה');
  /* Cash: counted against the whole deal — the invoice a receipt pays, or
     this document itself. */
  /* Including cash already taken on earlier receipts for the same invoice. */
  const cashBefore = ref && type === '400' ? r2(docs.filter(d => d.type === '400' && d.refId === ref.id && !d.cancelled)
    .reduce((a, d) => a + (d.payments || []).filter(p => p.kind === 'מזומן').reduce((x, p) => x + (Number(p.amount) || 0), 0), 0)) : 0;
  const cash = r2(cashBefore + pays.filter(p => p.kind === 'מזומן').reduce((a, p) => a + (Number(p.amount) || 0), 0));
  const dealValue = ref && type === '400' ? ref.total : total;
  const cashMax = r2(cashAllowed(dealValue));
  const cashOver = T.pay && cash > cashMax + 0.009;
  if (cashOver && series === 'live') problems.push(`מזומן ${fmt(cash)} מעל המותר בעסקה של ${fmt(dealValue)} (עד ${fmt(cashMax)}, לפי החוק לצמצום השימוש במזומן)`);

  const issue = async () => {
    if (!window.confirm(`להפיק ${deposit ? 'קבלה על פיקדון' : T.label} על סך ${fmt(total)} ל${cust.name}?\nאחרי ההפקה אי אפשר לערוך או למחוק את המסמך.`)) return;
    setBusy(true); setErr('');
    const cleanLines = T.lines ? lines.filter(l => String(l.desc).trim()).map(l => clean({ desc: String(l.desc).trim(), qty: Number(l.qty) || 0, price: r2(l.price),
                                                                                        ...(l.itemId ? { itemId: l.itemId, sku: l.sku || '' } : {}) })) : [];
    const rec = {
      id: docId.current, type, series, date, customer: { ...cust, name: String(cust.name).trim() },
      lines: cleanLines, incl: T.lines ? incl : false, vatRate: T.lines ? vatRate : 0,
      net: T.lines ? tot.net : paySum, vat: T.lines ? tot.vat : 0, total: r2(total),
      payments: T.pay ? pays.filter(p => Number(p.amount)).map(p => ({ ...p, amount: r2(p.amount) })) : [],
      allocationNo: alloc.trim(), notes: notes.trim(), withholding: T.pay ? whAmt : 0,
      createdBy: cloud?.auth?.currentUser?.email || '',
      refId: ref?.id || '', refTitle: ref ? docTitle(ref) : '',
      ...(from ? { fromId: from.id, fromTitle: docTitle(from) } : {}), ...(deposit ? { deposit: true } : {}), ...(type === 'Q' ? { validDays: Number(validDays) || 30 } : {}), ...(seg ? { seg } : {}),
      printCount: 0, createdAt: new Date().toISOString(),
    };
    try { const k = rec.payments?.[0]?.kind; if (k) localStorage.setItem('tzbooks_lastpay_' + book.id, k); } catch { /* only a convenience */ }
    try { await onIssue(rec); } catch (e) { setErr('ההפקה נכשלה · ' + dbErr(e)); }
    setBusy(false);
  };

  const setLine = (i, k, v) => setLines(ls => ls.map((l, j) => j === i ? { ...l, [k]: v } : l));
  /* Picking an item fills its price, converted to this document's VAT setting. */
  const activeItems = items.filter(x => x.active !== false);
  const itemOpts = useMemo(() => {
    const used = {}; docs.forEach(d => (d.lines || []).forEach(l => { if (l.itemId) used[l.itemId] = (used[l.itemId] || 0) + 1; }));
    return activeItems.map(it => ({ key: it.id, label: it.name, it, rank: used[it.id] || 0,
      hay: [searchNorm(it.name), searchNorm(it.sku), searchNorm(it.cat || it.category), searchNorm(it.desc)] })).sort((a, b) => b.rank - a.rank);
  }, [items, docs]);
  const typeItem = (i, v) => {
    const n = searchNorm(v), hit = n ? itemOpts.filter(o => searchNorm(o.label) === n) : [];
    if (hit.length === 1) return pickItem(i, hit[0]);
    setLines(ls => ls.map((l, j) => j !== i ? l : { ...l, desc: v, itemId: '', sku: '' }));
  };
  const pickItem = (i, o) => setLines(ls => ls.map((l, j) => j !== i ? l : { ...l, desc: o.it.name, price: itemPrice(o.it, incl, vatRate), itemId: o.it.id, sku: o.it.sku || '' }));
  /* The quick way: search once, tap, and the item is on the document (again = one more). */
  const [quickQ, setQuickQ] = useState('');
  const addItem = (o) => {
    setLines(ls => {
      const j = ls.findIndex(l => l.itemId === o.it.id);
      if (j >= 0) return ls.map((l, k) => k === j ? { ...l, qty: (Number(l.qty) || 0) + 1 } : l);
      const row = { desc: o.it.name, qty: 1, price: itemPrice(o.it, incl, vatRate), itemId: o.it.id, sku: o.it.sku || '' };
      const blank = ls.findIndex(l => !String(l.desc).trim() && !Number(l.price));
      return blank >= 0 ? ls.map((l, k) => k === blank ? row : l) : [...ls, row];
    });
    setQuickQ('');
  };
  const setPay = (i, k, v) => setPays(ps => ps.map((p, j) => j === i ? { ...p, [k]: v } : p));
  const p0Simple = (p) => !String(p.details || '').trim() && p.date === todayIso();

  return (
    <Box title={`${deposit ? 'קבלה על פיקדון' : T.label}${series === 'test' ? ' · ניסיון' : ''}`} onClose={onClose} wide
         footer={<><button className="mg-btn" disabled={busy || problems.length > 0} onClick={issue}>{busy ? 'מפיק…' : 'הפק מסמך'}</button>
                   <button className="mg-btn ghost" onClick={onClose}>ביטול</button></>}>
      {ref && <div className="mg-note" style={{ marginBottom: 12 }}>{type === '330' ? 'זיכוי בגין' : 'תשלום עבור'} <b>{docTitle(ref)}</b> · {fmt(ref.total)}{type === '400' ? ` · יתרה ${fmt(refOpen)}` : ''}</div>}
      {from && <div className="mg-note" style={{ marginBottom: 12 }}>על פי <b>{docTitle(from)}</b>: הלקוח והשורות הועתקו, ואפשר לשנות לפני ההפקה.</div>}
      {deposit && <div className="mg-note" style={{ marginBottom: 12 }}>קבלה על כסף שהתקבל <b>כפיקדון</b> (לא הכנסה). המספור משותף לקבלות. כשהפיקדון מקוזז מול שירות, מפיקים חשבונית כרגיל.</div>}
      {T.pre && <div className="mg-note" style={{ marginBottom: 12 }}>{T.label} אינה מסמך מס ולא נספרת כהכנסה.{type !== '500' ? ' מתוכה אפשר להפיק חשבונית בלחיצה.' : ''}</div>}
      <div style={grid}>
        {!ref && !deposit && <Field label="סוג מסמך"><select value={type} onChange={e => setType(e.target.value)}>
          {[...allowedTypes(book).filter(t => t !== '330'), ...PRE_TYPES].map(t => <option key={t} value={t}>{DOC_TYPES[t].label}</option>)}</select></Field>}
        {type === 'Q' && <Field label="תוקף ההצעה (ימים)"><input inputMode="numeric" value={validDays} onChange={e => setValidDays(e.target.value)} /></Field>}
        <Field label="תאריך"><input type="date" value={date} min={lastDate || undefined} onChange={e => setDate(e.target.value)} /></Field>
        {!T.supplier && <SegField value={seg} onChange={setSeg} auto />}
        <div data-tour="doc-cust" style={{ gridColumn: '1 / -1' }}><Field label={`${T.supplier ? 'ספק' : 'לקוח'} · חיפוש לפי שם, טלפון, אימייל או ח.פ.`}>
          <SearchPick value={cust.name} onType={typeName} onPick={pickCust} options={custOpts} disabled={!!ref} autoFocus={!ref}
                      placeholder="הקלד שם או טלפון…" emptyHint="לקוח חדש: המשך להקליד את השם ומלא את הפרטים למטה"
                      renderSub={o => [o.val.phone, o.val.email, o.val.taxId && 'ח.פ. ' + o.val.taxId, o.val.address].filter(Boolean).join(' · ') || (o.key.startsWith('doc:') ? 'ממסמך קודם' : '')} />
        </Field>{(picked || ref) && !moreCust && <div style={{ fontSize: 13, color: 'var(--green)', marginTop: 4 }}>✓ {ref ? 'הלקוח מהמסמך המקורי' : 'לקוח קיים'}{[cust.phone, cust.email, cust.taxId && 'ח.פ. ' + cust.taxId].filter(Boolean).length ? ' · ' + [cust.phone, cust.email, cust.taxId && 'ח.פ. ' + cust.taxId].filter(Boolean).join(' · ') : ''}{' '}
          <button className="mg-linkish cust-more" onClick={() => setMoreCust(true)}>עריכת פרטים</button></div>}</div>
        {/* A customer already known needs nothing more; a new one, phone and email (to send the document); tax id and address on request. */}
        {(moreCust || !(picked || ref)) && <>
          {(moreCust || needAlloc) && <Field label="ח.פ. / ת.ז."><input dir="ltr" value={cust.taxId || ''} onChange={e => setCust(c => ({ ...c, taxId: e.target.value }))} disabled={!!ref} /></Field>}
          {moreCust && <Field label="כתובת"><input value={cust.address || ''} onChange={e => setCust(c => ({ ...c, address: e.target.value }))} disabled={!!ref} /></Field>}
          <Field label="טלפון"><input dir="ltr" value={cust.phone || ''} onChange={e => setCust(c => ({ ...c, phone: e.target.value }))} /></Field>
          <Field label="אימייל"><input dir="ltr" value={cust.email || ''} onChange={e => setCust(c => ({ ...c, email: e.target.value }))} /></Field>
          {!moreCust && <div style={{ alignSelf: 'end' }}><button className="mg-linkish cust-more" onClick={() => setMoreCust(true)}>＋ ח.פ. וכתובת</button></div>}
        </>}
      </div>

      {T.lines && <>
        <h4 style={{ margin: '16px 0 6px' }}>פריטים</h4>
        {itemOpts.length > 0 && <div data-tour="doc-items" style={{ marginBottom: 10 }}><Field label="הוספת פריט · חיפוש לפי שם או קוד">
          <SearchPick value={quickQ} onType={setQuickQ} onPick={addItem} options={itemOpts} placeholder="הקלד כדי לחפש פריט…" max={10}
                      emptyHint="לא נמצא פריט. אפשר לכתוב תיאור חופשי בשורה למטה."
                      renderSub={o => [fmt(itemPrice(o.it, incl, vatRate)), o.it.sku, o.rank ? `נמכר ${o.rank} פעמים` : ''].filter(Boolean).join(' · ')} />
        </Field></div>}
        <div className="mg-tblwrap" style={{ overflow: 'visible' }}><table className="mg-tbl">
          <thead><tr><th>תיאור</th><th style={{ width: 80 }}>כמות</th><th style={{ width: 120 }}>מחיר ליחידה</th><th style={{ width: 100 }}>סה״כ</th><th style={{ width: 40 }}></th></tr></thead>
          <tbody>{lines.map((l, i) => (
            <tr key={i}>
              <td><SearchPick value={l.desc} onType={v => typeItem(i, v)} onPick={o => pickItem(i, o)} options={itemOpts} max={6}
                              placeholder={itemOpts.length ? 'פריט או תיאור חופשי' : 'טיפול דיקור'} renderSub={o => fmt(itemPrice(o.it, incl, vatRate))} /></td>
              <td><input inputMode="decimal" value={l.qty} onChange={e => setLine(i, 'qty', e.target.value)} /></td>
              <td><input inputMode="decimal" value={l.price} onChange={e => setLine(i, 'price', e.target.value)} /></td>
              <td>{fmt((Number(l.qty) || 0) * (Number(l.price) || 0))}</td>
              <td>{lines.length > 1 && <button className="mg-btn ghost sm" onClick={() => setLines(ls => ls.filter((_, j) => j !== i))}>×</button>}</td>
            </tr>))}
          </tbody></table></div>
        <div style={{ display: 'flex', gap: 14, alignItems: 'center', marginTop: 8, flexWrap: 'wrap' }}>
          <button className="mg-btn ghost sm" onClick={() => setLines(ls => [...ls, { desc: '', qty: 1, price: '' }])}>＋ שורה</button>
          {vatRate > 0 && <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 14 }}>
            <input type="checkbox" style={{ width: 'auto' }} checked={incl} onChange={e => setIncl(e.target.checked)} />המחירים כוללים מע״מ</label>}
        </div>
        <div className="mg-note" style={{ marginTop: 10 }}>
          {vatRate > 0 && <>לפני מע״מ <b>{fmt(tot.net)}</b> · מע״מ {vatRate}% <b>{fmt(tot.vat)}</b> · </>}סה״כ <b>{fmt(tot.total)}</b></div>
      </>}

      {T.pay && <>
        <h4 style={{ margin: '16px 0 6px' }}>תשלומים</h4>
        {/* One payment, the usual case: tap the method, the amount is already there. */}
        {pays.length === 1 && !payMore && p0Simple(pays[0]) ? <div className="pay-quick">
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
            {PAY_KINDS.map(k => <button key={k} type="button" className={'mg-tab pay-kind' + (pays[0].kind === k ? ' on' : '')} onClick={() => setPay(0, 'kind', k)}>{k}</button>)}</div>
          <div style={{ display: 'flex', gap: 10, alignItems: 'end', flexWrap: 'wrap' }}>
            <div style={{ maxWidth: 180 }}><Field label="סכום"><input inputMode="decimal" value={pays[0].amount} onChange={e => setPay(0, 'amount', e.target.value)} /></Field></div>
            <button className="mg-linkish pay-more" onClick={() => setPayMore(true)}>{pays[0].kind === 'צ׳ק' ? 'פרטי הצ׳ק' : '＋ תאריך ואסמכתא'}</button>
          </div>
        </div> : pays.map((p, i) => (
          <div key={i} style={{ ...grid, gridTemplateColumns: 'repeat(auto-fit,minmax(min(130px,100%),1fr))', marginBottom: 8 }}>
            <Field label="אמצעי"><select value={p.kind} onChange={e => setPay(i, 'kind', e.target.value)}>{PAY_KINDS.map(k => <option key={k}>{k}</option>)}</select></Field>
            <Field label="סכום"><input inputMode="decimal" value={p.amount} onChange={e => setPay(i, 'amount', e.target.value)} /></Field>
            <Field label="תאריך"><input type="date" value={p.date} onChange={e => setPay(i, 'date', e.target.value)} /></Field>
            <Field label={p.kind === 'צ׳ק' ? 'בנק · סניף · חשבון · מס׳ צ׳ק' : p.kind === 'כרטיס אשראי' ? '4 ספרות · תשלומים' : 'אסמכתא'}>
              <input value={p.details} onChange={e => setPay(i, 'details', e.target.value)} /></Field>
          </div>
        ))}
        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          <button className="mg-btn ghost sm" onClick={() => { setPayMore(true); setPays(ps => [...ps, { kind: 'מזומן', amount: '', date: todayIso(), details: '' }]); }}>＋ אמצעי תשלום נוסף</button>
          <span style={{ fontSize: 14 }}>סה״כ תשלומים: <b>{fmt(paySum)}</b></span>
        </div>
        {showWh || wh ? <div style={{ marginTop: 10, maxWidth: 260 }}><Field label="ניכוי במקור (אם הלקוח ניכה)"><input inputMode="decimal" value={wh} onChange={e => setWh(e.target.value)} placeholder="0" /></Field></div>
          : <div style={{ marginTop: 8 }}><button className="mg-linkish" onClick={() => setShowWh(true)}>＋ ניכוי במקור</button></div>}
      </>}

      {needAlloc && (
        <div className="mg-note warn" style={{ marginTop: 14 }}>
          חשבונית מעל {fmt(ALLOC_THRESHOLD)} לפני מע״מ ללקוח עם ח.פ. צריכה <b>מספר הקצאה</b> מרשות המסים.
          {itaReady ? ' העסק מחובר: המספר יתבקש אוטומטית מיד אחרי ההפקה. אפשר גם להזין כאן מספר שכבר התקבל.' : ' מקבלים אותו באזור האישי ("חשבוניות ישראל") ומזינים כאן.'}
          <div style={{ marginTop: 8 }}><Field label="מספר הקצאה"><input dir="ltr" value={alloc} onChange={e => setAlloc(e.target.value)} /></Field></div>
        </div>
      )}
      {showNotes || notes ? <div style={{ marginTop: 12 }}><Field label="הערות שיודפסו במסמך"><input value={notes} onChange={e => setNotes(e.target.value)} /></Field></div>
        : <div style={{ marginTop: 10 }}><button className="mg-linkish" onClick={() => setShowNotes(true)}>＋ הערה במסמך</button></div>}
      {cashOver && series === 'test' && <div className="mg-note warn" style={{ marginTop: 12 }}>
        מזומן {fmt(cash)} מעל המותר בעסקה של {fmt(dealValue)} (עד {fmt(cashMax)}). במצב אמיתי המסמך הזה ייחסם.</div>}
      {problems.length > 0 && <div className="mg-note warn" style={{ marginTop: 12 }}>{problems.map((p, i) => <div key={i}>• {p}</div>)}</div>}
      {err && <div className="mg-note bad" style={{ marginTop: 12 }}>{err}</div>}
    </Box>
  );
}
