/* Tizon Finance · ledgers (split from App.jsx; see core.jsx for what is shared) */
import React, { useState, useEffect, useMemo } from 'react';
import { getDoc, doc } from 'firebase/firestore';
import { Box, DEALERS, DOC_TYPES, Field, ITEM_FIELDS, ITEM_GUESS, ITEM_LABELS, LEDGER_KINDS, PAY_STATUS, SegField, VERSION, ViewSwitch, balText, clean, cloud, docSeries, docTitle, downloadCSV, fmt, fnCall, grid, heDate, itemPrice, matchCust, normItem, normName, numOf, payText, r2, rateOf, row, store, tenantId, todayIso, uid, waPhone, withTimeout } from '../core.jsx';
import { custIndex, readTable, readWorkbook, saveCustomers } from './customers.jsx';
import { docTotals, printHTML } from './docs.jsx';
import { buildJournal } from './unified.jsx';

/* One customer's movements: debit what was invoiced, credit what was paid or credited. */
export function customerMoves(book, docs, who, withTest, idx) {
  const out = [];
  (idx ? idx.find(who) : docs.filter(d => matchCust(who, d.customer || {}))).filter(d => (withTest || d.series !== 'test') && !d.cancelled).forEach(d => {
    const t = docTitle(d), wh = Number(d.withholding) || 0;
    const paid = r2((d.payments || []).reduce((a, p) => a + (Number(p.amount) || 0), 0) + wh);
    if (d.type === '305') out.push({ date: d.date, ref: t, desc: 'חשבונית', dr: r2(d.total), cr: 0, docId: d.id });
    if (d.type === '320') { out.push({ date: d.date, ref: t, desc: 'חשבונית', dr: r2(d.total), cr: 0, docId: d.id });
                            if (paid) out.push({ date: d.date, ref: t, desc: 'תקבול' + (wh ? ` (כולל ניכוי במקור ${fmt(wh)})` : ''), dr: 0, cr: paid, docId: d.id }); }
    if (d.type === '400') {
      if (book.dealerType === 'exempt' && !d.refId) out.push({ date: d.date, ref: t, desc: 'מכירה', dr: r2(d.total), cr: 0, docId: d.id });
      out.push({ date: d.date, ref: t, desc: 'תקבול' + (d.refTitle ? ` · ${d.refTitle}` : '') + (wh ? ` (כולל ניכוי במקור ${fmt(wh)})` : ''), dr: 0, cr: r2((Number(d.total) || 0) + wh), docId: d.id });
    }
    if (d.type === '330') out.push({ date: d.date, ref: t, desc: 'זיכוי' + (d.refTitle ? ` · ${d.refTitle}` : ''), dr: 0, cr: r2(d.total), docId: d.id });
    if (d.type === 'CR') out.push({ date: d.date, ref: t, desc: 'שיק שחזר' + (d.refTitle ? ` · ${d.refTitle}` : ''), dr: r2(d.total), cr: 0, docId: d.id });
    if (d.type === 'WO') out.push({ date: d.date, ref: t, desc: 'ביטול יתרה' + (d.refTitle ? ` · ${d.refTitle}` : ''), dr: 0, cr: r2(d.total), docId: d.id });
  });
  return out.sort((a, b) => (a.date || '').localeCompare(b.date || '') || (b.dr - a.dr));
}

/* Expenses are recorded when paid: each one is a bill and its payment. */
export function supplierMoves(ledger, s) {
  const out = [];
  ledger.outgo.filter(e => (s.id && e.supplierId === s.id) || (!e.supplierId && s.name && normName(e.supplierName) === normName(s.name))).forEach(e => {
    out.push({ date: e.date, ref: e.docNo || '', desc: e.desc || e.cat || 'הוצאה', dr: 0, cr: r2(e.gross) });
    out.push({ date: e.date, ref: e.docNo || '', desc: 'תשלום' + (e.pay ? ` · ${e.pay}` : ''), dr: r2(e.gross), cr: 0 });
  });
  return out.sort((a, b) => (a.date || '').localeCompare(b.date || '') || (a.dr - b.dr));
}

/* Opening balance before the period, and the period's lines with a running balance. */
export function withBalance(moves, from, to) {
  const before = moves.filter(m => m.date < from);
  let bal = r2(before.reduce((a, m) => a + m.dr - m.cr, 0));
  const open = bal;
  const rows = moves.filter(m => m.date >= from && m.date <= to).map(m => { bal = r2(bal + m.dr - m.cr); return { ...m, bal }; });
  return { open, rows, dr: r2(rows.reduce((a, m) => a + m.dr, 0)), cr: r2(rows.reduce((a, m) => a + m.cr, 0)), close: bal };
}

/* A customer's statement as a message (WhatsApp or email). */
export const ledgerMsg = (book, c, view, to) => `שלום ${c.name},\n\nמצב החשבון שלך אצלנו ל-${heDate(to)}: ${Math.abs(view.close) < 0.005 ? 'אין יתרה פתוחה' : view.close > 0 ? `יתרה לתשלום ${fmt(view.close)}` : `יתרת זכות ${fmt(-view.close)}`}.\n\n`
  + view.rows.map(r => `${heDate(r.date)} · ${r.ref} · ${r.desc} · ${r.dr ? fmt(r.dr) : '-' + fmt(r.cr)}`).join('\n') + `\n\nתודה,\n${book.legalName || book.name}`;

export function ledgerHTML(book, title, sub, head, rows, foot) {
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  return `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><title>${esc(title)}</title>
<style>@page{size:A4;margin:14mm}body{font-family:Arial,sans-serif;font-size:12px;color:#222;margin:0}
h1{font-size:20px;margin:0 0 2px;color:#6e4d22}.s{color:#666;margin-bottom:12px}table{width:100%;border-collapse:collapse}
th{background:#f1e8d6;text-align:right;padding:6px;font-size:11px}td{padding:6px;border-bottom:1px solid #eee}.n{text-align:left;white-space:nowrap}
tfoot td{font-weight:800;background:#faf6ee}.top{display:flex;justify-content:space-between;border-bottom:3px solid #a8783f;padding-bottom:8px;margin-bottom:12px}</style></head><body>
<div class="top"><div><b style="font-size:16px">${esc(book.legalName || book.name)}</b><div>${esc(DEALERS[book.dealerType] || '')} ${esc(book.taxId || '')}</div></div><div>${esc(new Date().toLocaleDateString('he-IL'))}</div></div>
<h1>${esc(title)}</h1><div class="s">${esc(sub)}</div>
<table><thead><tr>${head.map(h => `<th${h.n ? ' class="n"' : ''}>${esc(h.t)}</th>`).join('')}</tr></thead>
<tbody>${rows.map(r => `<tr>${r.map((c, i) => `<td${head[i].n ? ' class="n"' : ''}>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody>
${foot ? `<tfoot><tr>${foot.map((c, i) => `<td${head[i].n ? ' class="n"' : ''}>${esc(c)}</td>`).join('')}</tr></tfoot>` : ''}</table>
<div class="s" style="margin-top:14px">הופק ב-Tizon Finance ${VERSION}</div></body></html>`;
}

export function LedgerTab({ book, data, ledger, pick }) {
  const y = new Date().getFullYear();
  const [kind, setKind] = useState(pick?.kind || 'cust');
  const [from, setFrom] = useState(`${y}-01-01`);
  const [to, setTo] = useState(todayIso());
  const [sel, setSel] = useState(pick?.id || '');
  const [q, setQ] = useState('');
  /* While the business issues test documents, they can be looked at here too. */
  const [withTest, setWithTest] = useState(() => docSeries(book) === 'test');
  useEffect(() => { if (pick) { setKind(pick.kind); setSel(pick.id); } }, [pick]);
  const docs = data.documents || [];

  /* Customers: the list, and anyone on a document who is not on it. */
  const custs = useMemo(() => {
    const list = (data.customers || []).map(c => ({ ...c, key: c.id }));
    const ci = custIndex(list);
    docs.filter(d => (withTest || d.series !== 'test') && d.customer?.name).forEach(d => {
      if (!ci.find(d.customer).length) { const c = { ...d.customer, key: 'doc:' + normName(d.customer.name) }; list.push(c); ci.add(c); }
    });
    const di = custIndex(docs, d => d.customer || {});
    return list.map(c => { const m = withBalance(customerMoves(book, docs, c, withTest, di), '0000-00-00', '9999-12-31'); return { ...c, bal: m.close, n: m.rows.length }; })
      .filter(c => c.n).sort((a, b) => Math.abs(b.bal) - Math.abs(a.bal) || String(a.name).localeCompare(String(b.name), 'he'));
  }, [data.customers, docs, book, withTest]);
  const supps = useMemo(() => (data.suppliers || []).map(s => ({ ...s, key: s.id, n: supplierMoves(ledger, s).length })).filter(s => s.n)
    .sort((a, b) => String(a.name).localeCompare(String(b.name), 'he')), [data.suppliers, ledger]);
  /* The journal from the beginning, for opening balances; accounts as in the unified file. */
  const journal = useMemo(() => kind === 'acc' || kind === 'tb' ? buildJournal(book, docs, ledger, '0000-00-00', to) : null, [kind, book, docs, ledger, to]);

  let view = null;
  if (kind === 'cust' || kind === 'supp') {
    const list = kind === 'cust' ? custs : supps;
    const who = list.find(x => x.key === sel);
    if (who) {
      const m = withBalance(kind === 'cust' ? customerMoves(book, docs, who, withTest) : supplierMoves(ledger, who), from, to);
      view = { title: `${kind === 'cust' ? 'כרטסת לקוח' : 'כרטסת ספק'} · ${who.name}`, who, ...m };
    }
  } else if (kind === 'acc' && journal) {
    const a = journal.accounts.find(x => x.key === sel);
    if (a) {
      const moves = journal.tx.filter(t => t.acc === a.key).map(t => ({ date: t.date, ref: t.ref, desc: t.desc, dr: t.side === 1 ? t.amt : 0, cr: t.side === 2 ? t.amt : 0 }))
        .sort((x, z) => (x.date || '').localeCompare(z.date || ''));
      view = { title: `כרטסת חשבון · ${a.key} ${a.name}`, ...withBalance(moves, from, to) };
    }
  }
  const tb = kind === 'tb' && journal ? (() => {
    const rows = journal.accounts.map(a => {
      const t = journal.tx.filter(x => x.acc === a.key && x.date >= from && x.date <= to);
      const dr = r2(t.filter(x => x.side === 1).reduce((s, x) => s + x.amt, 0)), cr = r2(t.filter(x => x.side === 2).reduce((s, x) => s + x.amt, 0));
      return { key: a.key, name: a.name, group: a.tbName, dr, cr, bal: r2(dr - cr) };
    }).filter(r => r.dr || r.cr).sort((a, b) => String(a.key).localeCompare(String(b.key)));
    return { rows, dr: r2(rows.reduce((s, r) => s + r.dr, 0)), cr: r2(rows.reduce((s, r) => s + r.cr, 0)) };
  })() : null;

  const sub = `${heDate(from)} עד ${heDate(to)}`;
  const HEAD = [{ t: 'תאריך' }, { t: 'אסמכתא' }, { t: 'פרטים' }, { t: 'חובה', n: 1 }, { t: 'זכות', n: 1 }, { t: 'יתרה', n: 1 }];
  const lines = view ? [['', '', 'יתרת פתיחה', '', '', balText(view.open)], ...view.rows.map(r => [heDate(r.date), r.ref, r.desc, r.dr ? fmt(r.dr) : '', r.cr ? fmt(r.cr) : '', balText(r.bal)])] : [];
  const foot = view ? ['', '', 'סה״כ לתקופה', fmt(view.dr), fmt(view.cr), balText(view.close)] : null;
  const print = () => {
    if (view) printHTML(ledgerHTML(book, view.title, sub, HEAD, lines, foot));
    else if (tb) printHTML(ledgerHTML(book, 'מאזן בוחן', sub, [{ t: 'חשבון' }, { t: 'שם' }, { t: 'קבוצה' }, { t: 'חובה', n: 1 }, { t: 'זכות', n: 1 }, { t: 'יתרה', n: 1 }],
      tb.rows.map(r => [r.key, r.name, r.group, fmt(r.dr), fmt(r.cr), balText(r.bal)]), ['', 'סה״כ', '', fmt(tb.dr), fmt(tb.cr), balText(r2(tb.dr - tb.cr))]));
  };
  const csv = () => {
    if (view) downloadCSV(`ledger-${book.name}-${from}_${to}.csv`, [[view.title], [sub], [], HEAD.map(h => h.t),
      ['', '', 'יתרת פתיחה', '', '', view.open], ...view.rows.map(r => [r.date, r.ref, r.desc, r.dr || '', r.cr || '', r.bal]), ['', '', 'סה״כ', view.dr, view.cr, view.close]]);
    else if (tb) downloadCSV(`trial-balance-${book.name}-${from}_${to}.csv`, [['מאזן בוחן', sub], [], ['חשבון', 'שם', 'קבוצה', 'חובה', 'זכות', 'יתרה'],
      ...tb.rows.map(r => [r.key, r.name, r.group, r.dr, r.cr, r.bal]), ['', 'סה״כ', '', tb.dr, tb.cr, r2(tb.dr - tb.cr)]]);
  };
  const ledgerText = (c) => ledgerMsg(book, c, view, to);
  const mail = () => {
    const c = view?.who; if (!c) return;
    window.location.href = `mailto:${c.email || ''}?subject=${encodeURIComponent('כרטסת · ' + (book.legalName || book.name))}&body=${encodeURIComponent(ledgerText(c))}`;
  };
  /* The same statement by WhatsApp, to the customer's phone (or to choose a chat when there is none). */
  const wa = () => {
    const c = view?.who; if (!c) return;
    const n = waPhone(c.phone);
    window.open(`https://wa.me/${n.length >= 11 ? n : ''}?text=${encodeURIComponent(ledgerText(c))}`, '_blank');
  };

  const list = kind === 'cust' ? custs : kind === 'supp' ? supps : kind === 'acc' && journal ? journal.accounts.map(a => ({ key: a.key, name: `${a.key} · ${a.name}` })) : [];
  const shown = list.filter(x => !q || String(x.name || '').toLowerCase().includes(q.toLowerCase()) || String(x.taxId || '').includes(q));
  return (
    <>
      <div data-tour="ledger-kind" className="mg-tabs" style={{ marginBottom: 12 }}>
        {LEDGER_KINDS.map(([k, l]) => <button key={k} className={'mg-tab' + (kind === k ? ' on' : '')} onClick={() => { setKind(k); setSel(''); setQ(''); }}>{l}</button>)}
      </div>
      <div data-tour="ledger-range" style={{ ...row, marginBottom: 12 }}>
        <Field label="מתאריך"><input type="date" value={from} onChange={e => e.target.value && setFrom(e.target.value)} /></Field>
        <Field label="עד תאריך"><input type="date" value={to} onChange={e => e.target.value && setTo(e.target.value)} /></Field>
        {/* A whole year in one tap. */}
        <div className="ledger-years" style={{ display: 'flex', gap: 6, alignSelf: 'end', flexWrap: 'wrap' }}>
          {[0, 1, 2].map(n => { const y = String(Number(todayIso().slice(0, 4)) - n), on = from === `${y}-01-01` && to === `${y}-12-31`;
            return <button key={y} className={'mg-tab sm' + (on ? ' on' : '')} onClick={() => { setFrom(`${y}-01-01`); setTo(`${y}-12-31`); }}>{y}</button>; })}
        </div>
        {kind === 'cust' && docs.some(d => d.series === 'test') && <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 14, alignSelf: 'center' }}>
          <input type="checkbox" style={{ width: 'auto' }} checked={withTest} onChange={e => setWithTest(e.target.checked)} />כולל מסמכי ניסיון</label>}
        {(view || tb) && <>
          <button className="mg-btn ghost sm keep" onClick={print}>🖨 הדפסה / PDF</button>
          <button className="mg-btn ghost sm keep" onClick={csv}>⬇ אקסל</button>
          {kind === 'cust' && view && <button className="mg-btn ghost sm keep" onClick={mail}>✉ שלח במייל</button>}
          {kind === 'cust' && view && <button className="mg-btn ghost sm keep ledger-wa" onClick={wa}>💬 שלח בוואטסאפ</button>}
        </>}
      </div>
      {kind !== 'tb' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'minmax(220px,300px) 1fr', gap: 14, alignItems: 'start' }} className="ledger-grid">
          <div data-tour="ledger-list" className="mg-card" style={{ padding: 10, maxHeight: 560, overflow: 'auto' }}>
            <input value={q} onChange={e => setQ(e.target.value)} placeholder={kind === 'acc' ? 'חיפוש חשבון' : 'חיפוש שם או ח.פ.'} style={{ marginBottom: 8 }} />
            {shown.map(x => (
              <button key={x.key} className={'ledger-item' + (sel === x.key ? ' on' : '')} onClick={() => setSel(x.key)}>
                <span>{x.name}</span>{x.bal != null && Math.abs(x.bal) >= 0.005 && <b className={x.bal > 0 ? 'owe' : ''}>{fmt(x.bal)}</b>}
              </button>))}
            {!shown.length && <div className="mg-empty" style={{ fontSize: 14 }}>{kind === 'cust' ? 'אין עדיין מסמכים ללקוחות.' : kind === 'supp' ? 'אין הוצאות משויכות לספקים.' : 'אין תנועות.'}</div>}
          </div>
          <div data-tour="ledger-table">
            {!view ? <div className="mg-empty">בחר {kind === 'cust' ? 'לקוח' : kind === 'supp' ? 'ספק' : 'חשבון'} מהרשימה.</div> : <>
              <div className="mg-stats" style={{ marginBottom: 12 }}>
                <div className="mg-stat"><div className="lb">יתרת פתיחה</div><div className="vl" style={{ fontSize: 20 }}>{balText(view.open)}</div></div>
                <div className="mg-stat"><div className="lb">חובה בתקופה</div><div className="vl" style={{ fontSize: 20 }}>{fmt(view.dr)}</div></div>
                <div className="mg-stat"><div className="lb">זכות בתקופה</div><div className="vl" style={{ fontSize: 20 }}>{fmt(view.cr)}</div></div>
                <div className="mg-stat"><div className="lb">{kind === 'cust' ? (view.close > 0.005 ? 'הלקוח חייב' : 'יתרת סגירה') : 'יתרת סגירה'}</div><div className="vl" style={{ fontSize: 20 }}>{balText(view.close)}</div></div>
              </div>
              <div className="mg-tblwrap"><table className="mg-tbl">
                <thead><tr>{HEAD.map(h => <th key={h.t}>{h.t}</th>)}</tr></thead>
                <tbody>{lines.map((r, i) => <tr key={i} style={i === 0 ? { background: '#faf6ee' } : null}>{r.map((c, j) => <td key={j} style={j >= 3 ? { whiteSpace: 'nowrap' } : null}>{c}</td>)}</tr>)}</tbody>
                <tfoot><tr>{foot.map((c, j) => <td key={j}>{c}</td>)}</tr></tfoot>
              </table></div>
              {kind === 'supp' && <div className="mg-note" style={{ marginTop: 10 }}>הוצאות נרשמות כשהן משולמות, ולכן כל הוצאה מופיעה גם כחשבון וגם כתשלום.</div>}
              {kind === 'acc' && <div className="mg-note" style={{ marginTop: 10 }}>מתוך פקודות היומן של המסמכים האמיתיים, ההכנסות וההוצאות: אותן פקודות שנכנסות לקובץ המבנה האחיד.</div>}
            </>}
          </div>
        </div>
      )}
      {tb && (
        <div data-tour="ledger-tb">
          <div className="mg-tblwrap"><table className="mg-tbl">
            <thead><tr><th>חשבון</th><th>שם</th><th>קבוצה</th><th>חובה</th><th>זכות</th><th>יתרה</th></tr></thead>
            <tbody>{tb.rows.map(r => (
              <tr key={r.key} style={{ cursor: 'pointer' }} onClick={() => { setKind('acc'); setSel(r.key); }}>
                <td dir="ltr" style={{ textAlign: 'right' }}>{r.key}</td><td>{r.name}</td><td>{r.group}</td><td>{fmt(r.dr)}</td><td>{fmt(r.cr)}</td><td>{balText(r.bal)}</td></tr>))}
              {!tb.rows.length && <tr><td colSpan={6}><div className="mg-empty">אין תנועות בתקופה.</div></td></tr>}</tbody>
            <tfoot><tr><td></td><td>סה״כ</td><td></td><td>{fmt(tb.dr)}</td><td>{fmt(tb.cr)}</td><td>{Math.abs(tb.dr - tb.cr) < 0.02 ? '✓ מאוזן' : balText(r2(tb.dr - tb.cr))}</td></tr></tfoot>
          </table></div>
          <div className="mg-note" style={{ marginTop: 10 }}>תנועות התקופה בכל חשבון. לחיצה על שורה פותחת את הכרטסת שלו.</div>
        </div>
      )}
    </>
  );
}

export function PayForm({ book, docs, customers = [], items = [], onCreated, onClose, flash, payOk = null, preset = null }) {
  /* Which company clears this page: the one set up, or the business's choice
     when both are. */
  const provs = [payOk?.zcredit && ['zcredit', 'זד קרדיט'], payOk?.upay && ['upay', 'יופיי']].filter(Boolean);
  /* Editing an open page: the same details, as a new page that replaces it. */
  const [provider, setProvider] = useState(preset?.provider && provs.some(x => x[0] === preset.provider) ? preset.provider : provs[0]?.[0] || 'zcredit');
  const rate = rateOf(book);
  const [cust, setCust] = useState(() => preset?.customer ? { name: '', taxId: '', phone: '', email: '', address: '', ...preset.customer } : { name: '', taxId: '', phone: '', email: '', address: '' });
  const [incl, setIncl] = useState(preset ? preset.incl !== false : true);
  const [lines, setLines] = useState(() => preset?.lines?.length ? preset.lines.map(l => ({ ...l })) : [{ desc: '', qty: 1, price: '' }]);
  const [maxPayments, setMax] = useState(preset?.maxPayments || 1);
  const [note, setNote] = useState(preset?.note || '');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(null);
  const known = useMemo(() => {
    const m = {}; docs.forEach(d => { if (d.customer?.name) m[d.customer.name] = d.customer; });
    customers.forEach(c => { if (c.name) m[c.name] = { name: c.name, taxId: c.taxId || '', address: [c.address, c.city].filter(Boolean).join(', '), phone: c.phone || '', email: c.email || '' }; });
    return m;
  }, [docs, customers]);
  const pickName = (name) => setCust(c => known[name] ? { ...known[name] } : known[c.name] ? { name, taxId: '', address: '', phone: '', email: '' } : { ...c, name });
  const active = items.filter(x => x.active !== false);
  const pickItem = (i, v) => {
    const it = active.find(x => x.name === v);
    setLines(ls => ls.map((l, j) => j !== i ? l : it ? { ...l, desc: it.name, price: itemPrice(it, incl, rate), itemId: it.id, sku: it.sku || '' } : { ...l, desc: v, itemId: l.desc === v ? l.itemId : '' }));
  };
  const setLine = (i, k, v) => setLines(ls => ls.map((l, j) => j === i ? { ...l, [k]: v } : l));
  const tot = docTotals(lines, incl, rate);
  const ok = String(cust.name).trim() && lines.some(l => String(l.desc).trim() && Number(l.qty) > 0 && Number(l.price) > 0) && tot.total > 0;
  const create = async () => {
    setBusy(true);
    try {
      const r = await fnCall({ action: 'pay-create', book: book.id, provider, customer: cust, incl, maxPayments, note,
        lines: lines.filter(l => String(l.desc).trim() && Number(l.qty) > 0 && Number(l.price) > 0).map(l => ({ desc: String(l.desc).trim(), qty: Number(l.qty), price: r2(l.price), itemId: l.itemId || '', sku: l.sku || '' })) });
      onCreated(r.payreq, cust); setDone(r.payreq);
    } catch (e) { flash(e.message === 'no-zcredit' ? 'לעסק הזה עוד לא הוגדר מפתח זד קרדיט (גיבוי וענן ← דפי סליקה)'
      : e.message === 'no-upay' ? 'לעסק הזה עוד לא הוגדרו פרטי יופיי (גיבוי וענן ← דפי סליקה)' : 'יצירת הקישור נכשלה · ' + e.message); }
    setBusy(false);
  };
  if (done) return (
    <Box title="הקישור לתשלום מוכן" onClose={onClose}
         footer={<button className="mg-btn ghost" onClick={onClose}>סגור</button>}>
      <p style={{ marginTop: 0 }}><b>{done.customer.name}</b> · {fmt(done.total)}{done.maxPayments > 1 ? ` · עד ${done.maxPayments} תשלומים` : ''}</p>
      <input dir="ltr" readOnly value={done.link} onFocus={e => e.target.select()} />
      <div style={{ ...row, marginTop: 12 }}>
        <button className="mg-btn" onClick={() => { navigator.clipboard?.writeText(done.link); flash('הקישור הועתק'); }}>העתק קישור</button>
        <a className="mg-btn ghost" target="_blank" rel="noreferrer" href={`https://wa.me/${waPhone(done.customer.phone)}?text=${encodeURIComponent(payText(book, done))}`}>וואטסאפ</a>
        <a className="mg-btn ghost" href={`mailto:${done.customer.email || ''}?subject=${encodeURIComponent('תשלום · ' + (book.legalName || book.name))}&body=${encodeURIComponent(payText(book, done))}`}>מייל</a>
        <a className="mg-btn ghost" target="_blank" rel="noreferrer" href={done.link}>פתח</a>
      </div>
      <div className="mg-note" style={{ marginTop: 12 }}>
        כשהלקוח משלם, תופק לבד {DOC_TYPES[done.docType]?.label || 'חשבונית'}{docSeries(book) === 'test' ? ' (מצב ניסיון: מספר T-)' : ''}, חתומה, ותישלח {done.customer.email ? `ל-${done.customer.email}` : 'ללקוח אם הזין אימייל בדף התשלום'}. תקבל על כך מייל.</div>
    </Box>
  );
  return (
    <Box title={preset ? 'עריכת דף סליקה' : 'דף סליקה חדש'} onClose={onClose} wide
         footer={<><button className="mg-btn" disabled={busy || !ok} onClick={create}>{busy ? 'יוצר…' : `צור קישור לתשלום · ${fmt(tot.total)}`}</button>
      {preset && <div className="mg-note warn" style={{ marginBottom: 12, fontSize: 14 }}>בשמירה נוצר קישור חדש עם הפרטים המעודכנים, והקישור הקודם מבוטל. שלח ללקוח את הקישור החדש.</div>}
                   <button className="mg-btn ghost" onClick={onClose}>ביטול</button></>}>
      {provs.length > 1 && (
        <div style={{ ...row, marginBottom: 10 }}>
          <b style={{ fontSize: 14 }}>סליקה דרך:</b>
          {provs.map(([id, n]) => <button key={id} type="button" className={'mg-btn sm' + (provider === id ? '' : ' ghost')} onClick={() => setProvider(id)}>{n}</button>)}
        </div>)}
      <div style={grid}>
        <Field label="שם הלקוח *"><input list="tz-pay-known" value={cust.name} onChange={e => pickName(e.target.value)} />
          <datalist id="tz-pay-known">{Object.keys(known).map(n => <option key={n} value={n} />)}</datalist></Field>
        <Field label="אימייל (לשם תישלח החשבונית)"><input dir="ltr" value={cust.email} onChange={e => setCust(c => ({ ...c, email: e.target.value }))} /></Field>
        <Field label="טלפון (לוואטסאפ)"><input dir="ltr" value={cust.phone} onChange={e => setCust(c => ({ ...c, phone: e.target.value }))} /></Field>
        <Field label="ח.פ. / ת.ז."><input dir="ltr" value={cust.taxId} onChange={e => setCust(c => ({ ...c, taxId: e.target.value }))} /></Field>
      </div>
      <h4 style={{ margin: '16px 0 6px' }}>על מה משלמים</h4>
      <div className="mg-tblwrap"><table className="mg-tbl">
        <thead><tr><th>פריט</th><th style={{ width: 80 }}>כמות</th><th style={{ width: 120 }}>מחיר ליחידה</th><th style={{ width: 100 }}>סה״כ</th><th style={{ width: 40 }}></th></tr></thead>
        <tbody>{lines.map((l, i) => (
          <tr key={i}>
            <td><input list={active.length ? 'tz-pay-items' : undefined} value={l.desc} onChange={e => pickItem(i, e.target.value)} placeholder={active.length ? 'בחר פריט או הקלד' : 'טיפול'} /></td>
            <td><input inputMode="decimal" value={l.qty} onChange={e => setLine(i, 'qty', e.target.value)} /></td>
            <td><input inputMode="decimal" value={l.price} onChange={e => setLine(i, 'price', e.target.value)} /></td>
            <td>{fmt((Number(l.qty) || 0) * (Number(l.price) || 0))}</td>
            <td>{lines.length > 1 && <button className="mg-btn ghost sm" onClick={() => setLines(ls => ls.filter((_, j) => j !== i))}>×</button>}</td>
          </tr>))}</tbody></table></div>
      {active.length > 0 && <datalist id="tz-pay-items">{active.map(x => <option key={x.id} value={x.name}>{fmt(itemPrice(x, incl, rate))}</option>)}</datalist>}
      <div style={{ display: 'flex', gap: 14, alignItems: 'center', marginTop: 8, flexWrap: 'wrap' }}>
        <button className="mg-btn ghost sm" onClick={() => setLines(ls => [...ls, { desc: '', qty: 1, price: '' }])}>＋ שורה</button>
        {rate > 0 && <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 14 }}>
          <input type="checkbox" style={{ width: 'auto' }} checked={incl} onChange={e => setIncl(e.target.checked)} />המחירים כוללים מע״מ</label>}
      </div>
      <div style={{ ...grid, marginTop: 12 }}>
        <Field label="תשלומים בכרטיס"><select value={maxPayments} onChange={e => setMax(Number(e.target.value))}>
          {[1, 2, 3, 4, 5, 6, 8, 10, 12].map(n => <option key={n} value={n}>{n === 1 ? 'תשלום אחד' : `עד ${n} תשלומים`}</option>)}</select></Field>
        <Field label="הערה (תופיע בחשבונית)"><input value={note} onChange={e => setNote(e.target.value)} /></Field>
      </div>
      <div className="mg-note" style={{ marginTop: 12 }}>
        {rate > 0 && <>לפני מע״מ <b>{fmt(tot.net)}</b> · מע״מ {rate}% <b>{fmt(tot.vat)}</b> · </>}לתשלום <b>{fmt(tot.total)}</b>.
        {' '}אחרי התשלום תופק {rate > 0 ? 'חשבונית מס קבלה' : 'קבלה'} ותישלח ללקוח חתומה.</div>
    </Box>
  );
}

export function PayList({ book, list, onCancel, onRefresh, flash, ro, onEdit }) {
  const [all, setAll] = useState(false);
  const sorted = [...list].sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));
  const shown = all ? sorted : sorted.filter(p => p.status === 'open' || p.status === 'mismatch' || Date.now() - Date.parse(p.paidAt || p.createdAt) < 3 * 86400000).slice(0, 20);
  const open = list.filter(p => p.status === 'open').length;
  const [busy, setBusy] = useState('');
  /* uPay without a key: its report waits here for the business's word. */
  const confirm = async (p) => {
    if (!window.confirm(`לאשר שהתשלום של ${p.customer?.name || ''} (${fmt(p.total)}) נראה במסוף של יופיי, ולהפיק ולשלוח את החשבונית?`)) return;
    setBusy(p.id);
    try { const r = await fnCall({ action: 'pay-confirm', book: book.id, pay: p.id });
          flash(r.ok === false ? 'לא הופקה · ' + (r.error === 'amount' ? 'הסכום לא תואם' : r.error) : 'החשבונית הופקה ונשלחה'); onRefresh(); }
    catch (e) { flash('האישור נכשל · ' + e.message); }
    setBusy('');
  };
  /* While something is waiting to be paid, look again now and then. */
  const fresh = list.filter(p => p.status === 'open' && Date.now() - Date.parse(p.createdAt || 0) < 2 * 86400000).length;
  useEffect(() => {
    if (!fresh) return;
    const until = Date.now() + 30 * 60e3;
    const t = setInterval(() => { if (Date.now() > until) return clearInterval(t); if (document.visibilityState === 'visible') onRefresh(true); }, 30000);
    return () => clearInterval(t);
  }, [fresh]);
  if (!list.length) return null;
  return (
    <div data-tour="docs-pay" className="mg-card" style={{ marginBottom: 14, padding: '12px 14px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8, flexWrap: 'wrap' }}>
        <h3 style={{ margin: 0, flex: 1 }}>דפי סליקה {open ? <span className="mg-chip warn">{open} ממתינים</span> : null}</h3>
        <button className="mg-btn ghost sm keep" onClick={() => onRefresh()}>↻ רענון</button>
        {sorted.length > shown.length || all ? <button className="mg-btn ghost sm keep" onClick={() => setAll(!all)}>{all ? 'רק אחרונים' : `הכול (${list.length})`}</button> : null}
      </div>
      <div className="mg-tblwrap"><table className="mg-tbl">
        <thead><tr><th>נוצר</th><th>לקוח</th><th>סכום</th><th>מצב</th><th></th></tr></thead>
        <tbody>{shown.map(p => { const [lb, tone] = PAY_STATUS[p.status] || [p.status, '']; return (
          <tr key={p.id}>
            <td>{heDate((p.createdAt || '').slice(0, 10))}</td>
            <td><b>{p.customer?.name}</b>{p.opens ? <div style={{ fontSize: 12, color: 'var(--muted)' }}>נפתח {p.opens} פעמים</div> : null}</td>
            <td>{fmt(p.total)}{p.maxPayments > 1 ? <span style={{ fontSize: 12, color: 'var(--muted)' }}> · עד {p.maxPayments} תש׳</span> : ''}</td>
            <td><span className={'mg-chip ' + tone}>{lb}{p.status === 'paid' && p.docNo ? ` · ${DOC_TYPES[p.docType]?.short || ''} ${p.docNo}` : ''}</span>
              {p.status === 'open' && p.upReport && <div className="mg-chip warn" style={{ marginTop: 4 }}>יופיי דיווח: שולם{p.upReport.amount != null && Math.abs(p.upReport.amount - p.total) > 0.011 ? ` (${fmt(p.upReport.amount)})` : ''}</div>}
              {(p.extraPayments || []).length > 0 && <div className="mg-chip bad" style={{ marginTop: 4 }}>שולם פעמיים · לזכות</div>}</td>
            <td style={{ whiteSpace: 'nowrap' }}>{p.status === 'open' && p.upReport && !ro && <><button className="mg-btn sm" disabled={busy === p.id} onClick={() => confirm(p)}>אישור והפקת חשבונית</button>{' '}</>}
              {p.status === 'open' && <>
              <button className="mg-btn ghost sm keep" onClick={() => { navigator.clipboard?.writeText(p.link); flash('הקישור הועתק'); }}>קישור</button>{' '}
              <a className="mg-btn ghost sm keep" target="_blank" rel="noreferrer" href={`https://wa.me/${waPhone(p.customer?.phone)}?text=${encodeURIComponent(payText(book, p))}`}>וואטסאפ</a>{' '}
              {!ro && onEdit && <button className="mg-btn ghost sm" onClick={() => onEdit(p)}>✎ ערוך</button>}{' '}
              {!ro && <button className="mg-btn ghost sm" onClick={() => onCancel(p)}>בטל</button>}</>}</td>
          </tr>); })}</tbody></table></div>
    </div>
  );
}

/* Outgoing mail: the address documents, reports and reminders are sent from. A Gmail address and an
   "app password" are enough; they are kept only on the server, checked before they are saved, and a test
   email arrives at once. */
export function MailCard({ server, flash, onServer }) {
  const [st, setSt] = useState(null);
  const [user, setUser] = useState('');
  const [pass, setPass] = useState('');
  const [host, setHost] = useState('');
  const [busy, setBusy] = useState(false);
  const load = () => fnCall({ action: 'smtp-status' }).then(setSt).catch(() => setSt({ err: true }));
  useEffect(() => { if (cloud && server) load(); }, [!!server]);
  if (!cloud || !server) return null;
  const gmail = /@(gmail|googlemail)\.com$/i.test(user.trim());
  const save = async (clear) => {
    setBusy(true);
    try { await fnCall({ action: 'smtp-set', ...(clear ? { clear: true } : { user: user.trim(), pass, host: host.trim() }) });
          setPass(''); flash(clear ? 'הגדרות המייל הוסרו' : `המייל הוגדר: נשלח מייל בדיקה ל-${user.trim()}`); load(); onServer?.(); }
    catch (e) { flash(e.message === 'smtp-login' ? 'ההתחברות נכשלה: בדוק את האימייל ואת סיסמת האפליקציה (16 תווים)' : e.message === 'smtp-host' ? 'למייל שאינו Gmail צריך גם שרת יוצא (SMTP)' : e.message === 'smtp-bad' ? 'צריך אימייל תקין וסיסמה' : 'השמירה נכשלה · ' + e.message); }
    setBusy(false);
  };
  return (
    <div data-tour="set-mail" className="mg-card mail-card">
      <h3 style={{ marginTop: 0 }}>✉ מייל יוצא {st?.ready ? <span className="mg-chip ok">מוגדר · {st.user}</span> : st ? <span className="mg-chip warn">לא מוגדר</span> : null}</h3>
      <p style={{ marginTop: 0, fontSize: 14 }}>ממנו נשלחים ללקוחות מסמכים, כרטסות ותזכורות, ואליך הדוחות.</p>
      {st?.fromEnv ? <div className="mg-note">מוגדר בהגדרות האתר ב-Netlify ({st.user}). כדי לשנות, משנים שם.</div> : <>
        <ol style={{ fontSize: 14, lineHeight: 1.8, paddingInlineStart: 18, marginTop: 0 }}>
          <li>בחשבון גוגל: <a href="https://myaccount.google.com/apppasswords" target="_blank" rel="noreferrer">סיסמאות לאפליקציות</a> (צריך אימות דו-שלבי פעיל).</li>
          <li>שם: Tizon Finance ← "צור". מעתיקים את 16 התווים.</li>
          <li>מדביקים כאן עם כתובת ה-Gmail ושומרים. הסיסמה נשמרת רק בשרת, ונשלח אליך מייל בדיקה.</li>
        </ol>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'end' }}>
          <div style={{ flex: '1 1 200px' }}><Field label="כתובת המייל"><input dir="ltr" type="email" value={user} onChange={e => setUser(e.target.value)} placeholder={st?.user || 'name@gmail.com'} /></Field></div>
          <div style={{ flex: '1 1 180px' }}><Field label="סיסמת אפליקציה"><input dir="ltr" type="text" autoComplete="off" spellCheck={false} style={{ WebkitTextSecurity: 'disc' }} value={pass} onChange={e => setPass(e.target.value)} placeholder="xxxx xxxx xxxx xxxx" /></Field></div>
          {user.trim() && !gmail && <div style={{ flex: '1 1 160px' }}><Field label="שרת יוצא (SMTP)"><input dir="ltr" value={host} onChange={e => setHost(e.target.value)} placeholder="smtp.example.com" /></Field></div>}
          <button className="mg-btn mail-save" disabled={busy || !/@/.test(user) || pass.replace(/\s/g, '').length < 8} onClick={() => save(false)}>{busy ? 'בודק…' : 'שמור ובדוק'}</button>
          {st?.ready && <button className="mg-btn ghost sm" disabled={busy} onClick={() => save(true)}>הסר</button>}
        </div></>}
    </div>
  );
}

/* Settings: the server's key to the database, and each business's Z-Credit key. */
export function PayCard({ server, books, user, flash, onServer }) {
  const mine = books.filter(b => (b.owners || []).includes(String(user.email || '').toLowerCase()));
  const [st, setSt] = useState({});
  const [keys, setKeys] = useState({});
  const [ups, setUps] = useState({});          // uPay: { [book]: { email, key } }
  const [busy, setBusy] = useState('');
  const admin = !!server?.pay?.admin;
  const saveUp = async (b, clear) => {
    setBusy('up:' + b.id);
    const u = ups[b.id] || {};
    try { await fnCall({ action: 'up-key', book: b.id, email: clear ? '' : (u.email || st[b.id]?.upayEmail || ''), key: clear ? '' : u.key || '' });
          setUps(x => ({ ...x, [b.id]: {} })); flash(clear ? 'פרטי יופיי הוסרו' : 'פרטי יופיי נשמרו'); load(); }
    catch (e) { flash('השמירה נכשלה · ' + (e.message === 'key' ? 'צריך אימייל תקין (ומפתח, אם יש, של 6 תווים לפחות)' : e.message)); }
    setBusy('');
  };
  /* The store's checkout already has a uPay account: the same details here, in one tap (read only from the store). */
  const fromStore = async (b) => {
    setBusy('up:' + b.id);
    try { const r = await fnCall({ action: 'up-from-store', book: b.id }); flash(`פרטי יופיי הועתקו מהחנות: ${r.email}${r.key ? ' · עם מפתח API' : ' · בלי מפתח API (אישור ידני אחרי תשלום)'}`); load(); }
    catch (e) { flash(e.message === 'store-no-upay' ? 'בחנות לא מוגדר חשבון יופיי' : e.message === 'no-store' ? 'העסק לא מקושר לחנות' : /^HTTP 4/.test(e.message) ? 'השרת עדיין בגרסה ישנה: אחרי העלאת הגרסה אפשר לנסות שוב' : 'ההעתקה נכשלה · ' + e.message); }
    setBusy('');
  };
  const load = () => mine.forEach(b => fnCall({ action: 'pay-status', book: b.id }).then(r => setSt(x => ({ ...x, [b.id]: r }))).catch(() => {}));
  useEffect(() => { if (cloud && admin) load(); }, [admin, books.length]);
  const uploadSA = async (file) => {
    setBusy('sa');
    try { const r = await fnCall({ action: 'sa', json: await file.text() }); flash(`מפתח השירות נשמר בשרת (${r.project})`); onServer?.(); }
    catch (e) { flash('ההעלאה נכשלה · ' + e.message); }
    setBusy('');
  };
  const saveKey = async (b, clear) => {
    setBusy(b.id);
    try { await fnCall({ action: 'zc-key', book: b.id, key: clear ? '' : keys[b.id] || '' }); setKeys(k => ({ ...k, [b.id]: '' })); flash(clear ? 'המפתח הוסר' : 'מפתח זד קרדיט נשמר'); load(); }
    catch (e) { flash('השמירה נכשלה · ' + e.message); }
    setBusy('');
  };
  return (
    <div data-tour="set-pay" className="mg-card">
      <h3 style={{ marginTop: 0 }}>דפי סליקה · זד קרדיט ויופיי</h3>
      {!server ? <p style={{ marginTop: 0 }}>זמין רק בהתקנה מ-GitHub, עם שרת.</p> : !cloud ? <p style={{ marginTop: 0 }}>צריך להיות מחובר לענן.</p> : <>
        <p style={{ marginTop: 0, fontSize: 14 }}>שולחים ללקוח קישור, הוא משלם בכרטיס, ומיד מופקת חשבונית מס קבלה חתומה ונשלחת אליו. שני דברים מגדירים פעם אחת:</p>
        <div style={{ padding: '8px 0', borderBottom: '1px solid #f0ebe0' }}>
          <b>1. מפתח שירות של Firebase</b> {admin ? <span className="mg-chip ok">מוגדר</span> : <span className="mg-chip warn">חסר</span>}
          <div style={{ fontSize: 13, color: 'var(--muted)', margin: '4px 0 8px', lineHeight: 1.7 }}>
            כדי שהשרת יוכל להפיק את המסמך גם כשהמערכת סגורה. ב-Firebase: גלגל השיניים ← Project settings ← <span dir="ltr">Service accounts</span> ← <span dir="ltr">Generate new private key</span>, ומעלים כאן את הקובץ שירד. הוא נשמר רק בשרת שלך. אחרי ההעלאה כדאי למחוק אותו מהמחשב.</div>
          <label className="mg-btn ghost sm" style={{ cursor: 'pointer' }}>{busy === 'sa' ? 'מעלה…' : admin ? 'החלף קובץ' : '⬆ העלה קובץ JSON'}
            <input type="file" accept=".json,application/json" hidden onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) uploadSA(f); }} /></label>
        </div>
        <div style={{ padding: '8px 0' }}>
          <b>2. מפתח זד קרדיט לכל עסק</b>
          <div style={{ fontSize: 13, color: 'var(--muted)', margin: '4px 0 8px', lineHeight: 1.7 }}>המפתח של המסוף לעמוד סליקה (WebCheckout). אם לא מוצאים אותו בממשק של זד קרדיט, מבקשים מהתמיכה שלהם "מפתח WebCheckout" למסוף.</div>
          {!admin ? <div className="mg-empty">קודם מעלים את מפתח השירות.</div> : mine.map(b => (
            <div key={b.id} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '6px 0', flexWrap: 'wrap' }}>
              <b style={{ minWidth: 110 }}>{b.name}</b>
              {st[b.id]?.zcredit ? <span className="mg-chip ok">מוגדר</span> : <span className="mg-chip">לא מוגדר</span>}
              <input dir="ltr" type="text" autoComplete="off" spellCheck={false} style={{ flex: 1, minWidth: 160, WebkitTextSecurity: 'disc' }} placeholder={st[b.id]?.zcredit ? 'מפתח חדש להחלפה' : 'מפתח WebCheckout'} value={keys[b.id] || ''} onChange={e => setKeys(k => ({ ...k, [b.id]: e.target.value }))} />
              <button className="mg-btn sm" disabled={busy === b.id || (keys[b.id] || '').trim().length < 8} onClick={() => saveKey(b)}>שמור</button>
              {st[b.id]?.zcredit && <button className="mg-btn ghost sm" disabled={busy === b.id} onClick={() => saveKey(b, true)}>הסר</button>}
            </div>))}
          <div style={{ marginTop: 14, paddingTop: 10, borderTop: '1px solid #f0ebe0' }}>
            <b>3. יופיי (uPay) לכל עסק · רשות</b>
            <div style={{ fontSize: 13, color: 'var(--muted)', margin: '4px 0 8px', lineHeight: 1.7 }}>מספיק האימייל של חשבון יופיי. הלקוח משלם בטופס של יופיי עם הסכום של הדף; כשיופיי מדווח שהתשלום עבר, מקבלים מייל, ובלחיצה על "אישור והפקת חשבונית" ליד דף הסליקה היא מופקת ונשלחת. מי שיש לו גם מפתח API מיופיי (לא חובה) יכול להוסיף אותו, ואז החשבונית מופקת לבד אחרי בדיקה מול יופיי. כשמוגדרים גם זד קרדיט וגם יופיי, בוחרים בכל דף סליקה דרך מי.</div>
            {!admin ? <div className="mg-empty">קודם מעלים את מפתח השירות.</div> : mine.map(b => (
              <div key={b.id} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '6px 0', flexWrap: 'wrap' }}>
                <b style={{ minWidth: 110 }}>{b.name}</b>
                {st[b.id]?.upay ? <span className="mg-chip ok">מוגדר · {st[b.id].upayEmail}{st[b.id].upayKey ? ' · עם מפתח' : ''}</span> : <span className="mg-chip">לא מוגדר</span>}
                <input dir="ltr" type="email" autoComplete="off" style={{ flex: 1, minWidth: 150 }} placeholder="אימייל חשבון יופיי"
                       value={ups[b.id]?.email ?? ''} onChange={e => setUps(x => ({ ...x, [b.id]: { ...(x[b.id] || {}), email: e.target.value } }))} />
                <input dir="ltr" type="text" autoComplete="off" spellCheck={false} style={{ flex: 1, minWidth: 150, WebkitTextSecurity: 'disc' }} placeholder={st[b.id]?.upayKey ? 'מפתח חדש להחלפה' : 'מפתח API (לא חובה)'}
                       value={ups[b.id]?.key || ''} onChange={e => setUps(x => ({ ...x, [b.id]: { ...(x[b.id] || {}), key: e.target.value } }))} />
                <button className="mg-btn sm" disabled={busy === 'up:' + b.id || !(ups[b.id]?.email || (ups[b.id]?.key || '').trim()) || !/@/.test(ups[b.id]?.email || st[b.id]?.upayEmail || '')} onClick={() => saveUp(b)}>שמור</button>
                {st[b.id]?.upay && <button className="mg-btn ghost sm" disabled={busy === 'up:' + b.id} onClick={() => saveUp(b, true)}>הסר</button>}
                {b.tenant && <button className="mg-btn ghost sm up-from-store" disabled={busy === 'up:' + b.id} onClick={() => fromStore(b)}>📥 העתק מהחנות</button>}
              </div>))}
          </div>
          {admin && Object.values(st).some(x => x && (!x.mail || !x.sign)) && <div className="mg-note warn" style={{ marginTop: 8 }}>
            כדי שהחשבונית תישלח ללקוח לבד צריך תעודת חתימה ומייל יוצא (הגדרות ← ✉ מייל יוצא). בלעדיהם המסמך מופק, אבל שולחים אותו ידנית.</div>}
        </div>
      </>}
    </div>
  );
}

export function guessItemMap(headers) {
  const map = {};
  ITEM_GUESS.forEach(([k, re]) => {
    const i = headers.findIndex((h, j) => re.test(String(h || '').trim()) && !Object.values(map).includes(j));
    if (i >= 0) map[k] = i;
  });
  if (map.name === undefined) { const i = headers.findIndex((h, j) => /שם|פריט|name|item/i.test(String(h || '')) && !Object.values(map).includes(j)); if (i >= 0) map.name = i; }
  return map;
}

export function planItems(list, incoming, updatePrices) {
  const cur = [...list]; const add = [], upd = [], same = [];
  incoming.filter(x => String(x.name || '').trim()).forEach(x => {
    const hit = cur.find(y => (x.sku && y.sku && String(x.sku).trim() === String(y.sku).trim()) || (!(x.sku && y.sku) && normItem(x.name) === normItem(y.name)));
    if (!hit) {
      const n = clean({ id: uid('item'), name: String(x.name).trim(), sku: String(x.sku || '').trim(), price: r2(numOf(x.price)), incl: !!x.incl,
                        unit: String(x.unit || '').trim(), category: String(x.category || '').trim(), desc: String(x.desc || '').trim(),
                        active: true, sources: ['icount'], createdAt: new Date().toISOString() });
      cur.push(n); add.push(n);
    } else {
      const m = { ...hit };
      ['sku', 'unit', 'category', 'desc'].forEach(k => { const v = String(x[k] ?? '').trim(); if (v && !String(m[k] ?? '').trim()) m[k] = v; });
      if ((updatePrices || !Number(m.price)) && numOf(x.price) && (r2(numOf(x.price)) !== r2(m.price) || !!m.incl !== !!x.incl)) { m.price = r2(numOf(x.price)); m.incl = !!x.incl; }
      const changed = JSON.stringify(m) !== JSON.stringify(hit);
      if (changed) { cur[cur.indexOf(hit)] = m; upd.push(m); } else same.push(hit);
    }
  });
  return { add, upd, same, all: cur };
}

export function ItemImport({ list, col, rate, flash, onDone, onClose }) {
  const [rows, setRows] = useState(null);
  const [head, setHead] = useState(0);
  const [map, setMap] = useState({});
  const [incl, setIncl] = useState(true);
  const [updPrices, setUpdPrices] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [extra, setExtra] = useState({});
  const load = async (file) => {
    setErr(''); setRows(null);
    try {
      /* An Excel file may have several sheets (iCount: Inventory, Types, Measurement Units…):
         the items are on the biggest; the small ones name the ids it refers to. */
      const sheets = /\.xlsx?$/i.test(file.name) ? await readWorkbook(file) : [{ name: '', rows: await readTable(file) }];
      const main = [...sheets].sort((a, b) => b.rows.length - a.rows.length)[0];
      const r = main?.rows || [];
      if (!r.length) throw new Error('הקובץ ריק');
      const h = Math.max(0, r.slice(0, 10).findIndex(x => Object.keys(guessItemMap(x)).length >= 2));
      const m = guessItemMap(r[h]);
      const hd = r[h].map(x => String(x || '').trim());
      const col = (re) => { const i = hd.findIndex(x => re.test(x)); return i >= 0 ? i : undefined; };
      const lookup = (re) => { const sh = sheets.find(x => re.test(x.name)); return sh ? Object.fromEntries(sh.rows.slice(1).filter(x => x[0] !== '' && x[1]).map(x => [String(Number(x[0]) || x[0]), String(x[1]).trim()])) : {}; };
      setExtra({ inclCol: col(/^(includes vat|כולל מע.?מ)$/i), exemptCol: col(/^(vat exempt|פטור ממע.?מ)$/i), delCol: col(/^(is_deleted|נמחק)$/i),
                 barcodeCol: col(/^(ברקוד|barcode)$/i), typeCol: col(/^type id$/i), unitIdCol: col(/^measurement unit id$/i),
                 types: lookup(/^types$/i), units: lookup(/^measurement units$/i) });
      setRows(r); setHead(h); setMap(m);
      const ph = m.price !== undefined ? String(r[h][m.price] || '') : '';
      setIncl(/(לפני|ללא|בלי|without|excl|net)/i.test(ph) ? false : /(כולל|incl|gross)/i.test(ph) ? true : rate > 0 ? false : true);
    } catch (e) { setErr(e.message || String(e)); }
  };
  const headers = rows ? rows[head] || [] : [];
  const incoming = useMemo(() => rows ? rows.slice(head + 1).filter(r => extra.delCol === undefined || !['1', 'true', 'TRUE'].includes(String(r[extra.delCol]).trim())).map(r => {
    const x = { incl }; Object.entries(map).forEach(([k, i]) => { if (i !== '' && i != null) x[k] = String(r[i] ?? '').trim(); });
    /* Per row, when the file says it: price with VAT or without. */
    if (extra.inclCol !== undefined) x.incl = String(r[extra.inclCol]).trim() === '1' || /^(true|כן|yes)$/i.test(String(r[extra.inclCol]).trim());
    if (!x.sku && extra.barcodeCol !== undefined) x.sku = String(r[extra.barcodeCol] || '').trim();
    if (!x.category && extra.typeCol !== undefined) x.category = extra.types?.[String(Number(r[extra.typeCol]) || r[extra.typeCol])] || '';
    if (!x.unit && extra.unitIdCol !== undefined) x.unit = extra.units?.[String(Number(r[extra.unitIdCol]) || r[extra.unitIdCol])] || '';
    return x;
  }).filter(x => x.name) : [], [rows, head, map, incl, extra]);
  const plan = useMemo(() => rows ? planItems(list, incoming, updPrices) : null, [rows, incoming, list, updPrices]);
  const run = async () => {
    setBusy(true);
    const n = await saveCustomers(col, [...plan.add, ...plan.upd]);
    setBusy(false); flash(`נשמרו ${n} פריטים`); onDone(); onClose();
  };
  return (
    <Box title="ייבוא פריטים מ-iCount (אקסל / CSV)" onClose={onClose} wide
         footer={<>{plan && <button className="mg-btn" disabled={busy || map.name === undefined || !(plan.add.length + plan.upd.length)} onClick={run}>
                   {busy ? 'שומר…' : `ייבא ${plan.add.length} חדשים${plan.upd.length ? ` ועדכן ${plan.upd.length}` : ''}`}</button>}
                   <button className="mg-btn ghost" onClick={onClose}>סגור</button></>}>
      <p style={{ marginTop: 0 }}>ב-iCount: <b>פריטים ← ייצוא לאקסל</b>. אפשר גם CSV מכל מערכת.</p>
      <label className="mg-btn" style={{ cursor: 'pointer' }}>⬆ בחר קובץ (XLS / XLSX / CSV)
        <input type="file" accept=".xlsx,.xls,.csv,.txt" hidden onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) load(f); }} /></label>
      {err && <div className="mg-note bad" style={{ marginTop: 10 }}>{err}</div>}
      {rows && <>
        <h4 style={{ margin: '16px 0 6px' }}>איזו עמודה היא מה</h4>
        <div style={{ ...grid, gridTemplateColumns: 'repeat(auto-fit,minmax(min(150px,100%),1fr))' }}>
          {ITEM_FIELDS.map(k => (
            <Field key={k} label={ITEM_LABELS[k] + (k === 'name' ? ' *' : '')}>
              <select value={map[k] ?? ''} onChange={e => setMap(m => ({ ...m, [k]: e.target.value === '' ? undefined : Number(e.target.value) }))}>
                <option value="">— לא לייבא —</option>
                {headers.map((h, i) => <option key={i} value={i}>{h || `עמודה ${i + 1}`}</option>)}</select></Field>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', margin: '12px 0' }}>
          {rate > 0 && (extra.inclCol !== undefined
            ? <span style={{ fontSize: 14 }}>מע״מ: לפי העמודה "{headers[extra.inclCol]}" בקובץ, שורה שורה.</span>
            : <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 14 }}>
            <input type="checkbox" style={{ width: 'auto' }} checked={incl} onChange={e => setIncl(e.target.checked)} />המחירים בקובץ כוללים מע״מ</label>)}
          <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 14 }}>
            <input type="checkbox" style={{ width: 'auto' }} checked={updPrices} onChange={e => setUpdPrices(e.target.checked)} />לעדכן מחיר של פריטים שכבר קיימים</label>
        </div>
        <div className="mg-tblwrap" style={{ margin: '12px 0' }}><table className="mg-tbl">
          <thead><tr>{ITEM_FIELDS.filter(k => map[k] !== undefined).map(k => <th key={k}>{ITEM_LABELS[k]}</th>)}</tr></thead>
          <tbody>{incoming.slice(0, 5).map((x, i) => <tr key={i}>{ITEM_FIELDS.filter(k => map[k] !== undefined).map(k => <td key={k}>{k === 'price' ? fmt(numOf(x[k])) : x[k]}</td>)}</tr>)}</tbody>
        </table></div>
        <div className="mg-note">{incoming.length} שורות · <b>{plan.add.length}</b> פריטים חדשים · <b>{plan.upd.length}</b> קיימים שיתעדכנו · {plan.same.length} בלי שינוי. פריט מזוהה לפי מק״ט, ובלעדיו לפי השם.</div>
      </>}
    </Box>
  );
}

export function ItemForm({ rec, rate, onSave, onClose }) {
  const [f, setF] = useState(() => ({ id: uid('item'), name: '', sku: '', price: '', incl: rate > 0, unit: '', category: '', desc: '', active: true, sources: ['manual'], ...rec }));
  const set = (k, v) => setF(p => ({ ...p, [k]: v }));
  const ok = String(f.name).trim() && numOf(f.price) >= 0;
  return (
    <Box title={rec.id ? 'עריכת פריט' : 'פריט חדש'} onClose={onClose}
         footer={<><button className="mg-btn" disabled={!ok} onClick={() => onSave({ ...f, name: String(f.name).trim(), price: r2(numOf(f.price)) })}>שמור</button>
                   <button className="mg-btn ghost" onClick={onClose}>ביטול</button></>}>
      <div style={grid}>
        <Field label="שם הפריט *"><input value={f.name} onChange={e => set('name', e.target.value)} placeholder="טיפול דיקור · 60 דקות" /></Field>
        <Field label="מחיר"><input inputMode="decimal" value={f.price} onChange={e => set('price', e.target.value)} /></Field>
        {rate > 0 && <Field label="המחיר"><select value={f.incl ? '1' : ''} onChange={e => set('incl', !!e.target.value)}>
          <option value="1">כולל מע״מ</option><option value="">לפני מע״מ</option></select></Field>}
        <Field label="מק״ט"><input dir="ltr" value={f.sku} onChange={e => set('sku', e.target.value)} /></Field>
        <Field label="יחידה"><input value={f.unit} onChange={e => set('unit', e.target.value)} placeholder="טיפול / יח׳ / שעה" /></Field>
        <Field label="קטגוריה"><input value={f.category} onChange={e => set('category', e.target.value)} /></Field>
        <SegField value={f.seg} onChange={v => set('seg', v)} auto="לפי ברירת המחדל של העסק" />
      </div>
      <div style={{ marginTop: 12 }}><Field label="תיאור נוסף"><input value={f.desc} onChange={e => set('desc', e.target.value)} /></Field></div>
      <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 14, marginTop: 12 }}>
        <input type="checkbox" style={{ width: 'auto' }} checked={f.active !== false} onChange={e => set('active', e.target.checked)} />פעיל (מופיע בבחירה במסמכים)</label>
    </Box>
  );
}

/* The store's catalogue into the items: public in the store (a shop's
   products are its advertising), so it is read without any login. Prices in
   the store include VAT. The ones to bring are picked from a list. */
export async function storeProducts(tenant) {
  const s = await getDoc(doc(store().db, 'tenants', tenantId(tenant), 'store', 'ms:products'));
  const raw = s.exists() ? s.data().value : null;
  const list = typeof raw === 'string' ? JSON.parse(raw) : Array.isArray(raw) ? raw : [];
  return list.filter(p => p && String(p.name || '').trim()).map(p => ({
    name: String(p.name).trim(), sku: String(p.sku || p.id || '').trim(), price: r2(Number(p.salePrice || p.price) || 0), incl: true,
    category: String(p.category || '').trim(), desc: '', unit: '', hidden: p.visible === false || p.active === false }));
}

export function StoreItemsImport({ book, list, col, flash, onDone, onClose }) {
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState('');
  const [pick, setPick] = useState(() => new Set());
  const [upd, setUpd] = useState(true);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    storeProducts(book.tenant).then(r => { setRows(r); setPick(new Set(r.filter(x => !x.hidden).map(x => x.sku || x.name))); })
      .catch(e => setErr(String(e?.code || e?.message || e)));
  }, []);
  const keyOf = (x) => x.sku || x.name;
  const chosen = (rows || []).filter(x => pick.has(keyOf(x)));
  const plan = useMemo(() => planItems(list, chosen.map(x => ({ ...x })), upd), [list, rows, pick, upd]);
  const run = async () => {
    setBusy(true);
    const recs = [...plan.add.map(x => ({ ...x, sources: ['store'] })), ...plan.upd];
    const n = await saveCustomers(col, recs);
    setBusy(false); flash(`נשמרו ${n} פריטים מהחנות`); onDone(); onClose();
  };
  return (
    <Box title="ייבוא מוצרים מהחנות" onClose={onClose} wide
         footer={<>{rows && <button className="mg-btn" disabled={busy || !(plan.add.length + plan.upd.length)} onClick={run}>
                   {busy ? 'שומר…' : `ייבא ${plan.add.length} חדשים${plan.upd.length ? ` ועדכן ${plan.upd.length}` : ''}`}</button>}
                   <button className="mg-btn ghost" onClick={onClose}>סגור</button></>}>
      {err ? <div className="mg-note bad">לא הצלחתי לקרוא את המוצרים של החנות ({err}).</div>
      : !rows ? <div className="mg-empty">קורא את המוצרים מהחנות…</div>
      : <>
        <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'center', marginBottom: 10 }}>
          <b>{rows.length} מוצרים בחנות</b>
          <button className="mg-btn ghost sm" onClick={() => setPick(new Set(rows.map(keyOf)))}>בחר הכול</button>
          <button className="mg-btn ghost sm" onClick={() => setPick(new Set())}>נקה</button>
          <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 14 }}>
            <input type="checkbox" style={{ width: 'auto' }} checked={upd} onChange={e => setUpd(e.target.checked)} />לעדכן מחיר של פריטים שכבר קיימים</label>
        </div>
        <div className="mg-tblwrap" style={{ maxHeight: '52vh', overflow: 'auto' }}><table className="mg-tbl">
          <thead><tr><th style={{ width: 36 }}></th><th>מוצר</th><th>מק״ט</th><th>מחיר (כולל מע״מ)</th><th>קטגוריה</th></tr></thead>
          <tbody>{rows.map(x => (
            <tr key={keyOf(x)} style={{ cursor: 'pointer', opacity: x.hidden ? .6 : 1 }} onClick={() => setPick(s0 => { const n = new Set(s0); n.has(keyOf(x)) ? n.delete(keyOf(x)) : n.add(keyOf(x)); return n; })}>
              <td data-select="1"><input type="checkbox" readOnly checked={pick.has(keyOf(x))} style={{ width: 20, height: 20 }} /></td>
              <td><b>{x.name}</b>{x.hidden ? <span className="mg-chip" style={{ marginInlineStart: 6 }}>מוסתר בחנות</span> : ''}</td>
              <td dir="ltr" style={{ textAlign: 'right' }}>{x.sku}</td><td>{fmt(x.price)}</td><td>{x.category}</td>
            </tr>))}</tbody></table></div>
        <div className="mg-note" style={{ marginTop: 10 }}>נבחרו {chosen.length} · <b>{plan.add.length}</b> חדשים · <b>{plan.upd.length}</b> קיימים שיתעדכנו · {plan.same.length} בלי שינוי. פריט מזוהה לפי מק״ט. בחנות לא משתנה דבר.</div>
      </>}
    </Box>
  );
}

export function ItemsTab({ book, data, cols, patch, flash, ro, role = 'owner' }) {
  const list = data.items || [];
  const rate = rateOf(book);
  const [q, setQ] = useState('');
  const [edit, setEdit] = useState(null);
  const [imp, setImp] = useState(false);
  const [fromStore, setFromStore] = useState(false);
  const [sel, setSel] = useState(() => new Set());
  const [busy, setBusy] = useState(false);
  const toggle = (id) => setSel(s0 => { const n = new Set(s0); n.has(id) ? n.delete(id) : n.add(id); return n; });
  /* How often each item was sold, by its name on documents. */
  const used = useMemo(() => {
    const m = {};
    (data.documents || []).filter(d => d.series !== 'test').forEach(d => (d.lines || []).forEach(l => {
      const k = normItem(l.desc); m[k] = m[k] || { n: 0, sum: 0 }; m[k].n += Number(l.qty) || 0; m[k].sum += (Number(l.qty) || 0) * (Number(l.price) || 0);
    }));
    return m;
  }, [data.documents]);
  const shown = list.filter(x => !q || [x.name, x.sku, x.category].some(v => String(v || '').toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => String(a.name).localeCompare(String(b.name), 'he'));
  const save = async (rec) => {
    const r = clean({ ...rec, updatedAt: new Date().toISOString() });
    try { await withTimeout(cols.items.put(r.id, r), 12000); } catch { flash('השמירה נכשלה'); return; }
    patch('items', l => [...l.filter(x => x.id !== r.id), r]); setEdit(null); flash('הפריט נשמר');
  };
  const del = async (x) => {
    if (!window.confirm(`למחוק את "${x.name}"? מסמכים שכבר הופקו לא משתנים.`)) return;
    try { await cols.items.del(x.id); patch('items', l => l.filter(y => y.id !== x.id)); flash('נמחק'); } catch { flash('המחיקה נכשלה'); }
  };
  /* Several at once: the ticked ones, or everything shown. */
  const delMany = async () => {
    const ids = [...sel].filter(id => list.some(x => x.id === id));
    if (!ids.length || !window.confirm(`למחוק ${ids.length} פריטים? מסמכים שכבר הופקו לא משתנים.`)) return;
    setBusy(true); let ok = 0;
    for (let k = 0; k < ids.length; k += 20) await Promise.all(ids.slice(k, k + 20).map(id => cols.items.del(id).then(() => ok++).catch(() => {})));
    setSel(new Set()); setBusy(false);
    const left = await cols.items.list().catch(() => null); if (left) patch('items', () => left);
    flash(`נמחקו ${ok} פריטים`);
  };
  const reload = async () => { const l = await cols.items.list().catch(() => null); if (l) patch('items', () => l); };
  return (
    <>
      <div data-tour="items-tools" style={{ ...row, marginBottom: 12 }}>
        <Field label="חיפוש"><input value={q} onChange={e => setQ(e.target.value)} placeholder="שם, מק״ט, קטגוריה" /></Field>
        <button className="mg-btn" onClick={() => setEdit({})}>＋ פריט</button>
        {role === 'owner' && shown.length > 0 && <button className="mg-btn ghost sm" onClick={() => setSel(shown.every(x => sel.has(x.id)) ? new Set() : new Set(shown.map(x => x.id)))}>
          {shown.every(x => sel.has(x.id)) ? '☐ בטל בחירה' : `☑ בחר הכול (${shown.length})`}</button>}
        {book.tenant && <button className="mg-btn ghost" onClick={() => setFromStore(true)}>🛒 ייבוא מהחנות</button>}
        <button className="mg-btn ghost" onClick={() => setImp(true)}>⬆ ייבוא מ-iCount (אקסל / CSV)</button>
        <button className="mg-btn ghost sm keep" onClick={() => downloadCSV(`items-${book.name}.csv`, [
          ['שם הפריט', 'מק״ט', 'מחיר', 'כולל מע״מ', 'יחידה', 'קטגוריה', 'תיאור נוסף', 'פעיל'],
          ...shown.map(x => [x.name, x.sku || '', x.price, x.incl ? 'כן' : 'לא', x.unit || '', x.category || '', x.desc || '', x.active === false ? 'לא' : 'כן'])])}>⬇ ייצוא</button>
      </div>
      {role === 'owner' && sel.size > 0 && (
        <div className="mg-note warn" style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 10 }}>
          <b>נבחרו {sel.size} פריטים</b>
          <button className="mg-btn danger sm" disabled={busy} onClick={delMany}>{busy ? 'מוחק…' : '🗑 מחק נבחרים'}</button>
          <button className="mg-btn ghost sm" onClick={() => setSel(new Set())}>נקה בחירה</button>
        </div>)}
      <ViewSwitch />
      <div data-tour="items-table" className="mg-tblwrap"><table className="mg-tbl">
        <thead><tr>{role === 'owner' && <th style={{ width: 36 }}><input type="checkbox" aria-label="בחר הכול" style={{ width: 20, height: 20 }}
              checked={shown.length > 0 && shown.every(x => sel.has(x.id))}
              onChange={e => setSel(e.target.checked ? new Set([...sel, ...shown.map(x => x.id)]) : new Set([...sel].filter(id => !shown.some(x => x.id === id))))} /></th>}<th>פריט</th><th>מק״ט</th><th>מחיר</th><th>קטגוריה</th><th>נמכר</th><th></th></tr></thead>
        <tbody>
          {shown.map(x => { const u = used[normItem(x.name)]; return (
            <tr key={x.id} style={x.active === false ? { opacity: .5 } : null}>
              {role === 'owner' && <td data-select="1"><input type="checkbox" aria-label={'בחר ' + x.name} style={{ width: 20, height: 20 }} checked={sel.has(x.id)} onChange={() => toggle(x.id)} /></td>}
              <td><b>{x.name}</b>{x.unit ? <span style={{ color: 'var(--muted)', fontSize: 13 }}> · {x.unit}</span> : ''}{x.desc ? <div style={{ color: 'var(--muted)', fontSize: 13 }}>{x.desc}</div> : ''}</td>
              <td dir="ltr" style={{ textAlign: 'right' }}>{x.sku}</td>
              <td>{fmt(x.price)}{rate > 0 && <span style={{ color: 'var(--muted)', fontSize: 12 }}> {x.incl ? 'כולל מע״מ' : '+ מע״מ'}</span>}</td>
              <td>{x.category}</td>
              <td>{u ? `${r2(u.n)} · ${fmt(u.sum)}` : '—'}</td>
              <td style={{ whiteSpace: 'nowrap' }}>
                <button className="mg-btn ghost sm" onClick={() => setEdit(x)}>עריכה</button>{' '}
                {role === 'owner' && <button className="mg-btn ghost sm" onClick={() => del(x)}>מחק</button>}</td>
            </tr>); })}
          {!shown.length && <tr><td colSpan={7}><div className="mg-empty">{list.length ? 'אין פריטים שמתאימים לחיפוש.' : `עוד אין פריטים. מוסיפים כאן, או מייבאים${book.tenant ? ' מהחנות או' : ''} מ-iCount.`}</div></td></tr>}
        </tbody></table></div>
      {edit && <ItemForm rec={edit} rate={rate} onSave={save} onClose={() => setEdit(null)} />}
      {fromStore && <StoreItemsImport book={book} list={list} col={cols.items} flash={flash} onDone={reload} onClose={() => setFromStore(false)} />}
      {imp && <ItemImport list={list} col={cols.items} rate={rate} flash={flash} onDone={reload} onClose={() => setImp(false)} />}
    </>
  );
}
