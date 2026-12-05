/* Tizon Finance · unified (split from App.jsx; see core.jsx for what is shared) */
import React, { useState, useMemo } from 'react';
import { CUST_FIELDS, CUST_LABELS, DEALERS, DOC_TYPES, IL_TZ, IMPORT_TYPES, OF_CONST, PAY_ACC, PAY_CODE, PURCHASE_TYPES, SERIES_LABEL, SOFT_KEY, TAX_PROFILE_KEY, VERSION, addDaysIso, addMonths, archiveAdd, buildLedger, clean, digitsOf, docLabel, docNum, dueOf, enc8859, exportAll, fN, fS, fX, fdate, fmt, heDate, isImported, loadBook, lsGet, normName, pad, periodLabel, r2, rateOf, thisMonth, todayIso, totals, withTimeout, ymd } from '../core.jsx';
import { planCustomers, saveCustomers } from './customers.jsx';
import { docTotals } from './docs.jsx';
import { authReport, periodOf } from './tax.jsx';

export function buildJournal(book, ownDocs, ledger, from, to) {
  const inRange = (d) => d && d >= from && d <= to;
  const acc = {};
  const A = (key, name, tb, tbName, extra = {}) => (acc[key] = acc[key] || { key, name, tb, tbName, dr: 0, cr: 0, ...extra });
  A('1010', 'קופה - מזומן', '100', 'רכוש שוטף'); A('1020', 'בנק', '100', 'רכוש שוטף'); A('1030', 'חברות כרטיסי אשראי', '100', 'רכוש שוטף');
  A('1040', 'שיקים לגבייה', '100', 'רכוש שוטף'); A('1050', 'ארנקים דיגיטליים', '100', 'רכוש שוטף'); A('1100', 'לקוחות', '100', 'רכוש שוטף');
  A('1410', 'מע״מ תשומות', '100', 'רכוש שוטף'); A('1500', 'ניכוי במקור מלקוחות', '100', 'רכוש שוטף'); A('2210', 'מע״מ עסקאות', '200', 'התחייבויות שוטפות');
  A('4000', 'הכנסות חייבות', '400', 'הכנסות'); A('4100', 'הכנסות פטורות', '400', 'הכנסות');
  A('2300', 'פיקדונות מלקוחות', '200', 'התחייבויות שוטפות');
  const custKey = (c) => { const t = digitsOf(c?.taxId); const k = t || normName(c?.name).replace(/\s/g, '').slice(0, 12) || 'X'; return ('C' + k).slice(0, 15); };
  const cust = (c) => A(custKey(c), String(c?.name || 'לקוח').slice(0, 50), '100', 'רכוש שוטף',
    { parent: '1100', street: c?.address || '', osek: digitsOf(c?.taxId).length === 9 ? digitsOf(c.taxId) : '' }).key;
  const expCats = {};
  const expAcc = (cat) => { const c = cat || 'אחר'; if (!expCats[c]) expCats[c] = '6' + String(100 + Object.keys(expCats).length).padStart(3, '0'); return A(expCats[c], c, '600', 'הוצאות').key; };
  const tx = []; let n = 0;
  const entry = (date, ref, refType, desc, lines) => {
    n++; lines.filter(l => Math.abs(l.amt) > 0.004).forEach((l, i) => {
      const side = l.amt >= 0 ? l.side : (l.side === 1 ? 2 : 1);
      const amt = r2(Math.abs(l.amt));
      if (side === 1) acc[l.acc].dr += amt; else acc[l.acc].cr += amt;
      tx.push({ n, line: i + 1, date, ref: String(ref || ''), refType: refType || 0, desc: String(desc || '').slice(0, 50), acc: l.acc, side, amt });
    });
  };
  const ownIds = new Set();
  ownDocs.filter(d => (d.series === 'live' || d.series === 'sample') && !d.cancelled && inRange(d.date)).forEach(d => {
    ownIds.add(d.id);
    const sign = d.type === '330' ? -1 : 1, num = docNum(d);
    if (['305', '320', '330'].includes(d.type) || (d.type === '400' && book.dealerType === 'exempt' && !d.refId && !d.deposit)) {
      const c = cust(d.customer);
      entry(d.date, num, Number(d.type), `${docLabel(d)} ${num} ${d.customer?.name || ''}`, [
        { acc: c, side: 1, amt: sign * d.total },
        { acc: d.vat ? '4000' : '4100', side: 2, amt: sign * (d.total - d.vat) },
        { acc: '2210', side: 2, amt: sign * d.vat },
      ]);
    }
    if (['320', '400'].includes(d.type) && (d.payments || []).length) {
      const c = cust(d.customer);
      const got = d.payments.map(p => ({ acc: PAY_ACC[p.kind] || '1020', side: 1, amt: Number(p.amount) || 0 }));
      const wh = Number(d.withholding) || 0;
      entry(d.date, docNum(d), Number(d.type), `${d.deposit ? 'פיקדון' : 'תקבול'} ${docNum(d)} ${d.customer?.name || ''}`,
        [...got, { acc: '1500', side: 1, amt: wh }, { acc: d.deposit ? '2300' : c, side: 2, amt: got.reduce((a, x) => a + x.amt, 0) + wh }]);
    }
    /* A deposit: the cash and cheques move to the bank. */
    if (d.type === '420' && (d.payments || []).length)
      entry(d.date, docNum(d), 420, `הפקדה לבנק ${docNum(d)}`, [{ acc: '1020', side: 1, amt: d.total },
        ...d.payments.map(p => ({ acc: PAY_ACC[p.kind] || '1010', side: 2, amt: Number(p.amount) || 0 }))]);
  });
  ledger.income.filter(i => inRange(i.date) && !(i.src === 'doc' && ownIds.has(String(i.id).slice(2)))).forEach(i => {
    entry(i.date, i.docNo || '', 0, i.desc, [
      { acc: '1020', side: 1, amt: i.gross },
      { acc: i.vat ? '4000' : '4100', side: 2, amt: i.gross - i.vat },
      { acc: '2210', side: 2, amt: i.vat },
    ]);
  });
  ledger.outgo.filter(e => inRange(e.date)).forEach(e => {
    entry(e.date, e.docNo || '', 0, `${e.desc || ''} ${e.supplierName || ''}`.trim(), [
      { acc: expAcc(e.cat), side: 1, amt: e.gross - e.vat },
      { acc: '1410', side: 1, amt: e.vat },
      { acc: PAY_ACC[e.pay] || '1020', side: 2, amt: e.gross },
    ]);
  });
  return { tx, accounts: Object.values(acc).filter(a => a.dr || a.cr || !a.parent) };
}

export function buildUnified(book, docs, soft, from, to, opts = {}) {
  const osek = fN(book.taxId, 9);
  const mainId = String(Math.floor(1e14 + Math.random() * 9e14)).slice(0, 15);
  const now = new Date();
  const recs = []; const counts = {};
  const push = (code, body) => { recs.push(code + fN(recs.length + 1, 9) + body); counts[code] = (counts[code] || 0) + 1; };
  push('A100', osek + mainId + OF_CONST + fX('', 50));
  const journal = opts.ledger ? buildJournal(book, docs, opts.ledger, from, to) : null;
  if (journal) {
    const entered = ymd(now.toISOString());
    journal.tx.forEach(t => push('B100', osek + fN(t.n, 10) + fN(t.line, 5) + fN(0, 8) + fX('', 15) + fX(t.ref, 20) + fN(t.refType, 3)
      + fX('', 20) + fN(0, 3) + fX(t.desc, 50) + fN(ymd(t.date), 8) + fN(ymd(t.date), 8) + fX(t.acc, 15) + fX('', 15) + String(t.side)
      + fX('', 3) + fS(t.amt, 12, 2) + fS(0, 12, 2) + fX('', 12) + fX('', 10) + fX('', 10) + fX('', 7) + fN(entered, 8) + fX('', 9) + fX('', 25)));
    journal.accounts.forEach(a => push('B110', osek + fX(a.key, 15) + fX(a.name, 50) + fX(a.tb, 15) + fX(a.tbName, 30) + fX(a.street || '', 50)
      + fX('', 10) + fX('', 30) + fX('', 8) + fX('', 30) + fX('', 2) + fX(a.parent || '', 15) + fS(0, 12, 2) + fS(a.dr, 12, 2) + fS(a.cr, 12, 2)
      + fN(0, 4) + fN(a.osek || 0, 9) + fX('', 7) + fS(0, 12, 2) + fX('', 3) + fX('', 16)));
  }
  /* The same document twice (an id seen before) goes in once. Two different
     documents with the same type and number cannot both be in the file: the
     simulator ties every line to the first one. They are reported, not hidden. */
  const seenId = new Set(), seenNum = new Map(), dups = [];
  const sorted = [...docs].filter(d => DOC_TYPES[d.type] && !DOC_TYPES[d.type].internal).filter(d => !seenId.has(d.id) && seenId.add(d.id))
    .sort((a, b) => (a.date + a.type + String(a.number).padStart(9, '0')).localeCompare(b.date + b.type + String(b.number).padStart(9, '0')))
    .filter(d => { const k = d.type + '|' + docNum(d); if (seenNum.has(k)) { dups.push({ type: d.type, num: docNum(d), date: d.date, first: seenNum.get(k).date, name: d.customer?.name || '' }); return false; } seenNum.set(k, d); return true; });
  const byType = {};
  sorted.forEach(d => {
    const sign = d.type === '330' ? -1 : 1;
    const num = docNum(d), c = d.customer || {};
    const custOsek = String(c.taxId || '').replace(/\D/g, '').length === 9 ? c.taxId : '';
    const custKey = (String(c.taxId || '').replace(/\D/g, '') || c.name || '').slice(0, 15);
    const ct = new Date(d.createdAt || Date.now());
    const time = pad(ct.getHours()) + pad(ct.getMinutes());
    const head = recs.length + 1;
    push('C100', osek + fN(d.type, 3) + fX(num, 20) + fN(ymd(d.date), 8) + fN(time, 4) + fX(c.name, 50) + fX(c.address, 50) + fX('', 10)
      + fX('', 30) + fX('', 8) + fX('', 30) + fX('', 2) + fX(c.phone, 15) + fN(custOsek, 9) + fN(ymd(d.date), 8)
      + fS(0, 12, 2) + fX('', 3) + fS(sign * d.net, 12, 2) + fS(0, 12, 2) + fS(sign * d.net, 12, 2) + fS(sign * d.vat, 12, 2)
      + fS(sign * d.total, 12, 2) + fS(d.withholding || 0, 9, 2) + fX(custKey, 15) + fX('', 10) + fX('', 1) + fN(ymd(d.date), 8)
      + fX('', 7) + fX((d.createdBy || '').split('@')[0], 9) + fN(head, 7) + fX('', 13));   // 1234: the link the detail lines carry
    const ref = d.refId ? docs.find(x => x.id === d.refId) : null;
    (d.lines || []).forEach((l, i) => {
      const unit = d.incl && d.vatRate ? (Number(l.price) || 0) / (1 + d.vatRate / 100) : (Number(l.price) || 0);
      push('D110', osek + fN(d.type, 3) + fX(num, 20) + fN(i + 1, 4) + fN(ref ? ref.type : 0, 3) + fX(ref ? docNum(ref) : '', 20)
        + '1' + fX('', 20) + fX(l.desc, 30) + fX('', 50) + fX('', 30) + fX('יחידה', 20) + fS(l.qty, 12, 4) + fS(unit, 12, 2)
        + fS(0, 12, 2) + fS(sign * unit * (Number(l.qty) || 0), 12, 2) + fN(Math.round((d.vatRate || 0) * 100), 4) + fX('', 7)
        + fN(ymd(d.date), 8) + fN(head, 7) + fX('', 7) + fX('', 21));
    });
    (d.payments || []).forEach((p, i) => {
      const k = PAY_CODE[p.kind] || 9;
      const parts = k === 2 ? String(p.details || '').split(/\D+/).filter(Boolean) : [];
      push('D120', osek + fN(d.type, 3) + fX(num, 20) + fN(i + 1, 4) + String(k) + fN(parts[0], 10) + fN(parts[1], 10) + fN(parts[2], 15)
        + fN(parts[3], 10) + fN(k === 2 || k === 3 ? ymd(p.date) : '', 8) + fS(p.amount, 12, 2) + fN(0, 1) + fX(k === 3 ? p.details : '', 20)
        + fN(k === 3 ? 1 : 0, 1) + fX('', 7) + fN(ymd(d.date), 8) + fN(head, 7) + fX('', 60));
    });
    const t = byType[d.type] = byType[d.type] || { count: 0, total: 0 };
    t.count++; t.total += sign * d.total;
  });
  /* M100: the items, when asked for (the software keeps no stock, so balances
     are zero and what went out is the quantity on the documents in the file). */
  if (opts.items?.length) {
    const sold = {}; sorted.forEach(d => (d.lines || []).forEach(l => { const k = normName(l.desc); sold[k] = (sold[k] || 0) + (d.type === '330' ? -1 : 1) * (Number(l.qty) || 0); }));
    const seenSku = new Set();
    opts.items.forEach(it => {
      let sku = String(it.sku || it.id || it.name || '').slice(0, 20); while (seenSku.has(sku)) sku = sku.slice(0, 17) + '-' + seenSku.size; seenSku.add(sku);
      push('M100', osek + fX('', 20) + fX('', 20) + fX(sku, 20) + fX(it.name, 50) + fX(String(it.category || '').slice(0, 10), 10) + fX(it.category || '', 30)
        + fX(it.unit || 'יחידה', 20) + fS(0, 9, 2) + fS(0, 9, 2) + fS(Math.max(0, sold[normName(it.name)] || 0), 9, 2) + fN(0, 10) + fN(0, 10) + fX('', 50));
    });
  }
  const total = recs.length + 1;
  push('Z900', osek + mainId + OF_CONST + fN(total, 15) + fX('', 50));

  const yy = String(now.getFullYear()).slice(2);
  const stamp = `${pad(now.getMonth() + 1)}${pad(now.getDate())}${pad(now.getHours())}${pad(now.getMinutes())}`;
  const dir = `OPENFRMT/${osek.slice(0, 8)}.${yy}/${stamp}`;
  const addr = String(book.address || '');
  const street = addr.split(',')[0] || '', city = addr.split(',').slice(1).join(',').trim();
  const ini = ['A000' + fX('', 5) + fN(total, 15) + osek + mainId + OF_CONST + fN(soft.regNo, 8) + fX('Tizon Finance', 20) + fX(VERSION, 20)
    + fN(digitsOf(soft.makerId) || digitsOf(book.taxId), 9) + fX(soft.makerName || 'Tizon Health', 20) + '2' + fX(dir.replace(/\//g, '\\'), 50) + (journal ? '2' : '0') + (journal ? '1' : '0')
    + fN(0, 9) + fN(0, 9) + fX('', 10) + fX(book.legalName || book.name, 50) + fX(street, 50) + fX('', 10) + fX(city, 30) + fX('', 8)
    + fN(0, 4) + fN(ymd(from), 8) + fN(ymd(to), 8) + fN(ymd(now.toISOString()), 8) + stamp.slice(4) + '0' + '1' + fX('fflate ZIP', 20)
    + fX('ILS', 3) + '0' + fX('', 46)];
  ['B100', 'B110', 'C100', 'D110', 'D120', 'M100'].forEach(code => { if (counts[code]) ini.push(code + fN(counts[code], 15)); });
  const bytes = (lines) => new Uint8Array(enc8859(lines.join('\r\n') + '\r\n'));
  return { dir, ini: bytes(ini), data: bytes(recs), counts: { ...counts, total }, byType, journal, lengths: { A000: ini[0].length } , recs, iniLines: ini, dups };
}

export async function makeArchive(books, month, email) {
  const { zipSync, strToU8 } = await import('fflate');
  const soft = lsGet(SOFT_KEY, {});
  const from = month + '-01', to = month + '-31';
  const files = {}; const lines = [];
  for (const b of books) {
    const d = await loadBook(b);
    const docs = (d.documents || []).filter(x => x.series === 'live' && x.date >= from && x.date <= to);
    const safe = String(b.name || b.id).replace(/[\\/:*?"<>|]/g, '_');
    if (digitsOf(b.taxId).length === 9) {
      const u = buildUnified(b, docs, soft, from, to, { ledger: buildLedger(b, d) });
      files[`${safe}/${u.dir}/INI.TXT`] = u.ini; files[`${safe}/${u.dir}/BKMVDATA.TXT`] = u.data;
      lines.push(`${b.name}: ${docs.length} מסמכים, ${u.counts.total} רשומות`);
    } else lines.push(`${b.name}: אין מספר עוסק, רק גיבוי`);
  }
  /* Payments to the authorities for the period that ended with this month. */
  try {
    const prof = lsGet(TAX_PROFILE_KEY, {}) || {};
    const groups = {};
    for (const b of books) { const k = digitsOf(b.taxId) || b.id; (groups[k] = groups[k] || []).push(b); }
    for (const [tid, bs] of Object.entries(groups)) {
      const freq = prof.freq?.[tid] || 'bi', p = periodOf(freq, month);
      if (p.end !== month) continue;                   // a bi-monthly period ends every second month
      const rows = []; for (const b of bs) rows.push({ book: b, data: await loadBook(b) });
      const r = authReport(rows, p, prof, tid);
      lines.push('', `לתשלום לרשויות · ${periodLabel(p)} · ${bs.map(b => b.name).join(', ')} (${tid}) · עד ${dueOf(p)}:`,
        ...r.lines.map(l => `  ${l.label}: ${fmt(l.amount)}${l.est ? ' (הערכה)' : ''}`), `  סה״כ: ${fmt(r.total)}`);
    }
  } catch (e) { console.warn('pay report', e); }
  const backup = await exportAll(email);
  backup.books = backup.books.filter(x => books.some(b => b.id === x.id));
  files['backup.json'] = strToU8(JSON.stringify(backup));
  files['README.txt'] = strToU8(`Tizon Finance ${VERSION} · ארכיון ${month}\r\n\r\n${lines.join('\r\n')}\r\n`);
  return { zip: zipSync(files), lines };
}

export function expRange(k) {
  const m = thisMonth(), y = Number(m.slice(0, 4)), mo = Number(m.slice(5, 7));
  const end = (mm) => { const [a, b] = mm.split('-').map(Number); return `${mm}-${pad(new Date(a, b, 0).getDate())}`; };
  if (k === 'month') return [m + '-01', todayIso()];
  if (k === 'prev') { const p = addMonths(m, -1); return [p + '-01', end(p)]; }
  if (k === 'bi') { const e = addMonths(m, mo % 2 ? -1 : -2); return [addMonths(e, -1) + '-01', end(e)]; }
  if (k === 'quarter') { const e = addMonths(m, -(((mo - 1) % 3) + 1)); return [addMonths(e, -2) + '-01', end(e)]; }
  if (k === 'year') return [`${y}-01-01`, todayIso()];
  if (k === 'lastyear') return [`${y - 1}-01-01`, `${y - 1}-12-31`];
  if (k === 'all') return ['2000-01-01', '2099-12-31'];
  return null;
}

/* Every sheet as rows (first row the headings), for Excel and for CSV alike. */
export function exportSheets(book, data, ledger, from, to, withTest) {
  const inR = (d) => { const x = String(d || '').slice(0, 10); return x >= from && x <= to; };
  const supName = (id) => (data.suppliers || []).find(s => s.id === id)?.name || '';
  const docs = (data.documents || []).filter(d => inR(d.date) && (d.series !== 'test' || withTest))
    .sort((a, b) => (a.date || '').localeCompare(b.date || '') || String(a.number).localeCompare(String(b.number), undefined, { numeric: true }));
  const inc = ledger.income.filter(i => inR(i.date)).slice().reverse();
  const out = ledger.outgo.filter(e => inR(e.date)).slice().reverse();
  const S = {};
  S.docs = { name: 'מסמכים', rows: [['תאריך', 'סוג', 'מספר', 'סדרה', 'לקוח', 'ח.פ. / ת.ז.', 'לפני מע״מ', 'מע״מ', 'סה״כ', 'ניכוי במקור', 'אמצעי תשלום', 'בגין', 'מספר הקצאה', 'מבוטל'],
    ...docs.map(d => [d.date, docLabel(d), docNum(d), SERIES_LABEL[d.series] || d.series || '', d.customer?.name || '', d.customer?.taxId || '',
      r2(d.net ?? (d.total - (d.vat || 0))), r2(d.vat || 0), r2(d.total), r2(d.withholding || 0) || '', (d.payments || []).map(p => p.kind).join(', '), d.refTitle || '',
      d.allocationNo || '', d.cancelled ? 'כן' : ''])] };
  S.lines = { name: 'שורות מסמכים', rows: [['תאריך', 'סוג', 'מספר', 'לקוח', 'תיאור', 'כמות', 'מחיר', 'מחיר כולל מע״מ', 'סה״כ שורה'],
    ...docs.flatMap(d => (d.lines || []).map(l => [d.date, DOC_TYPES[d.type]?.short || d.type, docNum(d), d.customer?.name || '', l.desc || '', Number(l.qty) || 0,
      Number(l.price) || 0, d.incl ? 'כן' : 'לא', r2((Number(l.qty) || 0) * (Number(l.price) || 0))]))] };
  S.pays = { name: 'תקבולים', rows: [['תאריך מסמך', 'מסמך', 'לקוח', 'אמצעי', 'תאריך פירעון', 'פרטים', 'סכום'],
    ...docs.flatMap(d => (d.payments || []).map(p => [d.date, `${DOC_TYPES[d.type]?.short || ''} ${docNum(d)}`, d.customer?.name || '', p.kind || '', p.date || '', p.details || '', r2(p.amount)]))] };
  S.income = { name: 'הכנסות', rows: [['תאריך', 'תיאור', 'לקוח', 'קטגוריה', 'אמצעי תשלום', 'מסמך', 'לפני מע״מ', 'מע״מ', 'סה״כ', 'מקור'],
    ...inc.map(i => [i.date, i.desc || '', i.customer || '', i.cat || '', i.pay || '', i.docNo || '', r2(i.gross - i.vat), r2(i.vat), r2(i.gross),
      i.src === 'shop' ? 'חנות' : i.src === 'doc' ? 'מסמך' : 'ידני'])] };
  S.expenses = { name: 'הוצאות', rows: [['תאריך', 'ספק', 'ח.פ. ספק', 'תיאור', 'קטגוריה', 'אמצעי תשלום', 'מסמך', 'לפני מע״מ', 'מע״מ מוכר', 'סה״כ', 'הערכה'],
    ...out.map(e => { const s = (data.suppliers || []).find(x => x.id === e.supplierId); return [e.date, s?.name || e.supplierName || '', s?.taxId || '', e.desc || '', e.cat || '',
      e.pay || '', e.docNo || '', r2(e.gross - e.vat), r2(e.vat), r2(e.gross), e.estimate ? 'כן' : '']; })] };
  /* VAT and profit month by month. */
  const months = [...new Set([...inc, ...out].map(x => String(x.date || '').slice(0, 7)).filter(Boolean))].sort();
  const vrows = months.map(m => { const t = totals(ledger, m, m); return [m, r2(t.incNet), r2(t.incVat), r2(t.expNet), r2(t.expVat), r2(t.vatDue), r2(t.profit)]; });
  const sum = (i) => r2(vrows.reduce((a, r) => a + r[i], 0));
  S.vat = { name: 'מע״מ ורווח לפי חודש', rows: [['חודש', 'עסקאות לפני מע״מ', 'מע״מ עסקאות', 'הוצאות לפני מע״מ', 'מע״מ תשומות', 'מע״מ לתשלום', 'רווח'],
    ...vrows, ...(vrows.length ? [['סה״כ', sum(1), sum(2), sum(3), sum(4), sum(5), sum(6)]] : [])] };
  const j = buildJournal(book, data.documents || [], ledger, from, to);
  const accName = Object.fromEntries(j.accounts.map(a => [a.key, a.name]));
  S.journal = { name: 'פקודות יומן', rows: [['פקודה', 'שורה', 'תאריך', 'אסמכתא', 'פרטים', 'חשבון', 'שם חשבון', 'חובה', 'זכות'],
    ...j.tx.map(t => [t.n, t.line, t.date, t.ref, t.desc, t.acc, accName[t.acc] || '', t.side === 1 ? t.amt : '', t.side === 2 ? t.amt : ''])] };
  const tbr = j.accounts.map(a => [a.key, a.name, a.tbName, r2(a.dr), r2(a.cr), r2(a.dr - a.cr)]).filter(r => r[3] || r[4]).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  S.tb = { name: 'מאזן בוחן', rows: [['חשבון', 'שם', 'קבוצה', 'חובה', 'זכות', 'יתרה'], ...tbr,
    ['', 'סה״כ', '', r2(tbr.reduce((a, r) => a + r[3], 0)), r2(tbr.reduce((a, r) => a + r[4], 0)), r2(tbr.reduce((a, r) => a + r[5], 0))]] };
  S.customers = { name: 'לקוחות', rows: [CUST_FIELDS.map(k => CUST_LABELS[k]), ...(data.customers || []).filter(c => !c.mergedInto)
    .sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'he')).map(c => CUST_FIELDS.map(k => c[k] || ''))] };
  S.suppliers = { name: 'ספקים', rows: [['שם', 'ח.פ. / ע.מ.', 'טלפון', 'אימייל', 'קטגוריה', 'סה״כ בתקופה'],
    ...(data.suppliers || []).map(s => [s.name || '', s.taxId || '', s.phone || '', s.email || '', s.cat || '', r2(out.filter(e => e.supplierId === s.id).reduce((a, e) => a + e.gross, 0))])] };
  S.items = { name: 'פריטים', rows: [['שם הפריט', 'מק״ט', 'מחיר', 'כולל מע״מ', 'יחידה', 'קטגוריה', 'תיאור נוסף', 'פעיל'],
    ...(data.items || []).map(x => [x.name || '', x.sku || '', Number(x.price) || 0, x.incl ? 'כן' : 'לא', x.unit || '', x.category || '', x.desc || '', x.active === false ? 'לא' : 'כן'])] };
  S.bank = { name: 'בנק', rows: [['תאריך', 'תיאור', 'סכום', 'אסמכתא', 'הותאם', 'הוסתר'],
    ...(data.banktx || []).filter(b => inR(b.date)).sort((a, b) => (a.date || '').localeCompare(b.date || '')).map(b => [b.date, b.desc || '', Number(b.amount) || 0, b.ref || '', b.matchId ? 'כן' : '', b.ignored ? 'כן' : ''])] };
  const t = totals(ledger, from.slice(0, 7), to.slice(0, 7));
  S.summary = { name: 'סיכום', rows: [['', ''], ['עסק', book.legalName || book.name], ['מספר עוסק', book.taxId || ''], ['סוג עוסק', DEALERS[book.dealerType] || ''],
    ['תקופה', from === '2000-01-01' ? 'הכול' : `${heDate(from)} עד ${heDate(to)}`], ['הופק', new Date().toLocaleString('he-IL', { timeZone: IL_TZ })], ['', ''],
    ['הכנסות לפני מע״מ', r2(t.incNet)], ['מע״מ עסקאות', r2(t.incVat)], ['הוצאות לפני מע״מ', r2(t.expNet)], ['מע״מ תשומות', r2(t.expVat)],
    ['מע״מ לתשלום', r2(t.vatDue)], ['רווח', r2(t.profit)], ['', ''],
    ['מסמכים', docs.length], ['הכנסות', inc.length], ['הוצאות', out.length], ['פקודות יומן', j.tx.length ? j.tx[j.tx.length - 1].n : 0],
    ['', ''], ['Tizon Finance ' + VERSION, '']] };
  return S;
}

export async function sheetsToXlsx(S, keys) {
  const X = await import('xlsx');
  const wb = X.utils.book_new();
  const isDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
  for (const k of keys) {
    const rows = S[k].rows.map((r, i) => i ? r.map(v => isDate(v) ? new Date(v + 'T12:00:00') : v) : r);
    const ws = X.utils.aoa_to_sheet(rows, { cellDates: true, dateNF: 'dd/mm/yyyy' });
    ws['!cols'] = S[k].rows[0].map((_, c) => ({ wch: Math.min(48, Math.max(8, ...S[k].rows.slice(0, 400).map(r => String(r[c] ?? '').length + 2))) }));
    if (S[k].rows.length > 1 && k !== 'summary') ws['!autofilter'] = { ref: X.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: 0, c: S[k].rows[0].length - 1 } }) };
    ws['!views'] = [{ RTL: true }];
    X.utils.book_append_sheet(wb, ws, S[k].name.slice(0, 31));
  }
  wb.Workbook = { Views: [{ RTL: true }] };
  return new Uint8Array(X.write(wb, { type: 'array', bookType: 'xlsx', cellDates: true }));
}

/* ------------------------------------------------------ the tax tab */
/* ------------------------------------------- sample file for registration
   The request to register the software asks for a sample file with every
   kind of record and at least ten documents of each type. It is made here,
   in memory, from made-up customers: nothing is written to the books, and
   the real documents are never touched. Numbers start at 1 for each type. */
export function registrationSample(book, from, to, items) {
  const rate = rateOf(book) || 0;
  const names = ['דנה כהן', 'יוסי לוי', 'מיכל אברהם', 'רון שפירא', 'נועה ברק', 'אבי מזרחי', 'שירה פרץ', 'עומר דהן', 'תמר גולן', 'איתי רוזן'];
  const ids = ['514789632', '', '038745126', '', '515236985', '', '027415896', '', '516932147', ''];
  const cust = (i) => ({ name: names[i % 10], taxId: ids[i % 10], address: `רחוב הדקל ${i + 3}, תל אביב`, phone: '050-55512' + String(10 + i).slice(-2) });
  const prods = items?.length ? items.slice(0, 6).map(x => ({ desc: x.name, price: Number(x.price) || 100 })) : [{ desc: 'טיפול דיקור', price: 300 }, { desc: 'ייעוץ תזונתי', price: 250 }, { desc: 'פורמולת צמחים', price: 180 }, { desc: 'טיפול שיאצו', price: 280 }];
  const start = Date.parse(from > '2000-01-01' ? from : todayIso().slice(0, 4) + '-01-01'), end = Math.min(Date.parse(to), Date.now());
  const dayOf = (k, n) => new Date(start + (end - start) * ((k + 0.5) / n)).toISOString().slice(0, 10);
  const kinds = ['מזומן', 'כרטיס אשראי', 'העברה בנקאית', 'צ׳ק', 'ביט'];
  const pay = (amt, i, date) => { const k = kinds[i % kinds.length];
    return { kind: k, amount: r2(amt), date: k === 'צ׳ק' ? addDaysIso(date, 30) : date, details: k === 'צ׳ק' ? `${100230 + i} 12 ${640 + i} ${3001234 + i}` : k === 'כרטיס אשראי' ? `**** ${4000 + i}` : '' }; };
  const docs = []; let seq = 0;
  const mk = (type, i, extra = {}) => {
    const lines = extra.lines || [prods[i % prods.length], ...(i % 3 === 0 ? [prods[(i + 1) % prods.length]] : [])].map((p, j) => ({ desc: p.desc, qty: 1 + ((i + j) % 2), price: p.price }));
    const t = type === '400' ? { net: extra.total, vat: 0, total: extra.total } : docTotals(lines, false, rate);
    const date = extra.date || dayOf(seq++ % 50, 50);
    const d = { id: `sample_${type}_${i}`, type, series: 'sample', number: i + 1, date, createdAt: date + 'T09:' + String(10 + i).slice(-2) + ':00', createdBy: 'sample',
                customer: extra.customer || cust(i), lines: type === '400' ? [] : lines, incl: false, vatRate: rate, ...t, payments: [], ...(extra.ref ? { refId: extra.ref.id, refTitle: `${DOC_TYPES[extra.ref.type].label} ${extra.ref.number}` } : {}) };
    if (type === '320') d.payments = [pay(d.total, i, date)];
    if (type === '400') d.payments = i % 4 === 3 ? [pay(d.total / 2, i, date), pay(d.total - r2(d.total / 2), i + 1, date)] : [pay(d.total, i, date)];
    docs.push(d); return d;
  };
  const inv = Array.from({ length: 10 }, (_, i) => mk('305', i));
  const ir = Array.from({ length: 10 }, (_, i) => mk('320', i));
  inv.forEach((v, i) => mk('400', i, { total: v.total, customer: v.customer, ref: v, date: addDaysIso(v.date, 3) > todayIso() ? v.date : addDaysIso(v.date, 3) }));
  ir.forEach((v, i) => mk('330', i, { customer: v.customer, ref: v, lines: [{ desc: 'זיכוי · ' + v.lines[0].desc, qty: 1, price: r2(v.lines[0].price / 2) }], date: addDaysIso(v.date, 2) > todayIso() ? v.date : addDaysIso(v.date, 2) }));
  Array.from({ length: 10 }, (_, i) => mk('300', i));
  if (rate === 0) docs.forEach(d => { if (d.type !== '400') { d.vat = 0; d.total = d.net; } });
  const cats = ['שכירות', 'ציוד', 'שיווק', 'תקשורת', 'רכב ונסיעות'];
  const outgo = Array.from({ length: 10 }, (_, i) => { const g = [1180, 590, 354, 236, 472][i % 5] * (1 + (i % 3)); return { date: dayOf(i, 10), desc: cats[i % 5], cat: cats[i % 5], gross: g, vat: rate ? r2(g * rate / (100 + rate)) : 0, pay: ['העברה בנקאית', 'כרטיס אשראי', 'מזומן'][i % 3], docNo: String(7000 + i), supplierName: 'ספק ' + (i + 1) }; });
  const its = items?.length ? items : prods.map((p, i) => ({ id: 'item' + i, sku: 'SKU-' + (i + 1), name: p.desc, price: p.price, unit: 'יחידה', category: 'טיפולים' }));
  return { docs, ledger: { income: [], outgo, rate }, items: its };
}

export function dec8859(bytes, dos) {
  let s = '';
  for (const b of bytes) {
    if (b < 128) s += String.fromCharCode(b);
    else if (!dos && b >= 0xE0 && b <= 0xFA) s += String.fromCharCode(0x5D0 + b - 0xE0);
    else if (dos && b >= 0x80 && b <= 0x9A) s += String.fromCharCode(0x5D0 + b - 0x80);
    else s += ' ';
  }
  return s;
}

/* A signed amount as written in the file: "+00000001234" with the last two
   (or four) digits after the point. Tolerant of spaces and a missing sign. */
export function amt(s, dec = 2) {
  const t = String(s || '').replace(/\s/g, '');
  if (!t) return 0;
  const neg = t.startsWith('-'); const d = t.replace(/[^\d]/g, '');
  if (!d) return 0;
  return (neg ? -1 : 1) * Number(d) / 10 ** dec;
}

export async function readUnifiedFiles(files) {
  let ini = null, data = null;
  for (const f of files) {
    const buf = new Uint8Array(await f.arrayBuffer());
    if (/\.zip$/i.test(f.name) || (buf[0] === 0x50 && buf[1] === 0x4B)) {
      const { unzipSync } = await import('fflate');
      const all = unzipSync(buf);
      for (const [name, bytes] of Object.entries(all)) {
        const base = name.split('/').pop().toUpperCase();
        if (base === 'INI.TXT') ini = bytes;
        else if (base.startsWith('BKMVDATA')) data = bytes;
      }
    } else if (/^INI\.TXT$/i.test(f.name)) ini = buf;
    else if (/^BKMVDATA/i.test(f.name)) data = buf;
  }
  if (!data) throw new Error('לא נמצא BKMVDATA.TXT בקבצים שנבחרו');
  /* The character set is in the INI (1 = ISO-8859-8, 2 = CP-862, DOS). */
  const iniText = ini ? dec8859(ini, false) : '';
  const dos = iniText.startsWith('A000') && iniText.charAt(395) === '2';
  return { iniText, dataText: dec8859(data, dos), dos };
}

export function parseUnified(text, reverse) {
  const fix = (s) => { const t = String(s || '').trim().replace(/\s+/g, ' '); return reverse ? [...t].reverse().join('') : t; };
  const lines = text.split(/\r?\n/).filter(l => l.length > 4);
  const heads = {}; const order = []; const counts = {}; let osek = '';
  const g = (l, a, b) => l.slice(a - 1, b);
  lines.forEach(l => {
    const code = l.slice(0, 4); counts[code] = (counts[code] || 0) + 1;
    if (code === 'A100') osek = g(l, 14, 22);
    if (code === 'C100') {
      const type = g(l, 23, 25), num = g(l, 26, 45).trim();
      const key = type + '|' + num;
      heads[key] = {
        type, num, date: fdate(g(l, 401, 408)) || fdate(g(l, 46, 53)), time: g(l, 54, 57),
        customer: { name: fix(g(l, 58, 107)), address: fix([g(l, 108, 157), g(l, 158, 167), g(l, 168, 197)].join(' ')),
                    phone: g(l, 238, 252).trim(), taxId: (g(l, 253, 261).replace(/\D/g, '').replace(/^0+$/, '')) },
        net: amt(g(l, 318, 332)), vat: amt(g(l, 333, 347)), total: amt(g(l, 348, 362)), withholding: amt(g(l, 363, 374)),
        cancelled: g(l, 400, 400) === '1', lines: [], payments: [], base: null,
      };
      order.push(key);
    }
    if (code === 'D110') {
      const h = heads[g(l, 23, 25) + '|' + g(l, 26, 45).trim()]; if (!h) return;
      const qty = amt(g(l, 224, 240), 4) || 1, unit = amt(g(l, 241, 255)), total = amt(g(l, 271, 285));
      h.lines.push({ desc: fix(g(l, 94, 123)) || 'שורה', qty: Math.abs(qty), price: Math.abs(unit || (qty ? total / qty : total)) });
      h.lineVat = Number(g(l, 286, 289).replace(/\D/g, '') || 0) / 100;
      const bt = g(l, 50, 52).replace(/\D/g, ''), bn = g(l, 53, 72).trim();
      if (bn && Number(bt)) h.base = { type: String(Number(bt)), num: bn };
    }
    if (code === 'D120') {
      const h = heads[g(l, 23, 25) + '|' + g(l, 26, 45).trim()]; if (!h) return;
      const m = { 1: 'מזומן', 2: 'צ׳ק', 3: 'כרטיס אשראי', 4: 'העברה בנקאית' }[g(l, 50, 50)] || 'אחר';
      const det = m === 'צ׳ק' ? [g(l, 51, 60), g(l, 61, 70), g(l, 71, 85), g(l, 86, 95)].map(x => String(Number(x.replace(/\D/g, '') || 0))).join(' ')
                : m === 'כרטיס אשראי' ? fix(g(l, 120, 139)) : '';
      h.payments.push({ kind: m, amount: Math.abs(amt(g(l, 104, 118))), date: fdate(g(l, 96, 103)) || h.date, details: det });
    }
  });
  return { osek, counts, docs: order.map(k => heads[k]) };
}

/* A parsed document as one of ours, marked as history from elsewhere. */
export function importedDoc(h, source) {
  const n = /^\d+$/.test(h.num) ? Number(h.num) : h.num;
  const net = Math.abs(h.net), vat = Math.abs(h.vat), total = Math.abs(h.total);
  return clean({
    id: `ic_${h.type}_${String(h.num).replace(/[^\w-]/g, '_')}`, type: h.type, series: 'import', source, number: n,
    date: h.date, customer: h.customer, lines: h.lines, incl: false,
    vatRate: h.lineVat || (net ? Math.round(vat / net * 100) : 0),
    net: net || (total - vat), vat, total, withholding: Math.abs(h.withholding) || 0, payments: h.payments,
    cancelled: h.cancelled, baseRef: h.base ? `${h.base.type}|${h.base.num}` : '',
    refTitle: h.base ? `${DOC_TYPES[h.base.type]?.label || h.base.type} ${h.base.num}` : '',
    printCount: 1, createdAt: new Date().toISOString(), importedAt: new Date().toISOString(),
  });
}

export function importedExpense(h, source) {
  const sign = h.type === '710' ? -1 : 1;
  return clean({
    id: `ic_exp_${h.type}_${String(h.num).replace(/[^\w-]/g, '_')}`, src: source, date: h.date,
    supplierName: h.customer.name, desc: `${h.type === '710' ? 'זיכוי רכש' : 'חשבונית רכש'} ${h.num}`, cat: 'אחר',
    gross: sign * Math.abs(h.total), vat: sign * Math.abs(h.vat), vatMode: 'manual', vatManual: Math.abs(h.vat),
    docNo: h.num, hasDoc: true, pay: '',
  });
}

export function ICountImport({ book, data, cols, flash, onDone, onLog }) {
  const [raw, setRaw] = useState(null);
  const [reverse, setReverse] = useState(false);
  const [busy, setBusy] = useState(false);
  const [prog, setProg] = useState('');
  const [err, setErr] = useState('');
  const parsed = useMemo(() => raw ? parseUnified(raw.dataText, reverse) : null, [raw, reverse]);

  const load = async (files) => {
    setErr(''); setRaw(null);
    try { setRaw(await readUnifiedFiles([...files])); } catch (e) { setErr(e.message || String(e)); }
  };

  const plan = useMemo(() => {
    if (!parsed) return null;
    const have = new Set([...(data.documents || []), ...(data.expenses || [])].map(x => x.id));
    const sales = parsed.docs.filter(h => IMPORT_TYPES.includes(h.type)).map(h => importedDoc(h, 'icount'));
    const buys = parsed.docs.filter(h => PURCHASE_TYPES.includes(h.type)).map(h => importedExpense(h, 'icount'));
    const other = parsed.docs.filter(h => !IMPORT_TYPES.includes(h.type) && !PURCHASE_TYPES.includes(h.type));
    const byType = {}; sales.forEach(d => { const t = byType[d.type] = byType[d.type] || { n: 0, total: 0 }; t.n++; t.total += d.total; });
    const byYear = {}; sales.filter(d => ['305', '320', '330'].includes(d.type)).forEach(d => {
      const y = (d.date || '').slice(0, 4); byYear[y] = (byYear[y] || 0) + (d.type === '330' ? -d.net : d.net); });
    const custs = new Set(sales.map(d => d.customer?.name).filter(Boolean));
    return { sales, buys, other, byType, byYear, custs,
             fresh: sales.filter(d => !have.has(d.id)), freshBuys: buys.filter(e => !have.has(e.id)) };
  }, [parsed, data]);

  const fileOsek = (parsed?.osek || '').replace(/^0+/, '');
  const mismatch = fileOsek && String(book.taxId || '').replace(/\D/g, '').replace(/^0+/, '') !== fileOsek;

  const run = async () => {
    setBusy(true);
    let n = 0;
    const put = (col, r) => withTimeout(col.put(r.id, r), 15000).then(() => { n++; }).catch(() => {});
    if (plan.fresh.length) { setProg('שומר מסמכים…'); n += await archiveAdd(book.id, data, plan.fresh).catch(() => 0); }
    const all = plan.freshBuys.map(e => [cols.expenses, e]);
    for (let i = 0; i < all.length; i += 20) {
      await Promise.all(all.slice(i, i + 20).map(([c, r]) => put(c, r)));
      setProg(`${Math.min(i + 20, all.length)} / ${all.length}`);
    }
    const cp = planCustomers(data.customers || [], plan.sales.map(d => d.customer || {}), 'icount');
    await saveCustomers(cols.customers, [...cp.add, ...cp.upd]);
    await onLog({ action: 'import-icount', title: `${plan.fresh.length} מסמכים, ${plan.freshBuys.length} הוצאות, ${cp.add.length} לקוחות חדשים`, series: 'test' });
    setBusy(false); setProg('');
    flash(`יובאו ${n} רשומות מ-iCount`);
    setRaw(null); onDone();
  };

  return (
    <div data-tour="imp-icount" className="mg-card" style={{ marginBottom: 16 }}>
      <h3 style={{ marginTop: 0 }}>ייבוא מ-iCount</h3>
      <p style={{ marginTop: 0 }}>
        ב-iCount: <b>מערכת ← ייצוא במבנה אחיד ← יצירת קבצים במבנה אחיד</b>, מהיום הראשון ועד היום. את קובץ ה-ZIP מעלים כאן כמו שהוא.
        עובד גם עם קובץ מבנה אחיד מכל תוכנה רשומה אחרת.
      </p>
      <label className="mg-btn" style={{ cursor: 'pointer' }}>⬆ בחר קובץ ZIP (או INI.TXT + BKMVDATA.TXT)
        <input type="file" multiple accept=".zip,.txt,.TXT" hidden onChange={e => { load(e.target.files || []); e.target.value = ''; }} /></label>
      {err && <div className="mg-note bad" style={{ marginTop: 10 }}>{err}</div>}

      {plan && <>
        {mismatch && <div className="mg-note warn" style={{ marginTop: 12 }}>
          הקובץ שייך לעוסק <b dir="ltr">{parsed.osek}</b>, והעסק הזה רשום עם <b dir="ltr">{book.taxId || 'בלי מספר'}</b>. ודא שזה העסק הנכון.</div>}
        <div className="mg-stats" style={{ margin: '12px 0' }}>
          {Object.entries(plan.byType).map(([t, v]) => (
            <div key={t} className="mg-stat"><div className="lb">{DOC_TYPES[t]?.label}</div><div className="vl">{v.n}</div><div className="dl">{fmt(v.total)}</div></div>
          ))}
          {plan.buys.length > 0 && <div className="mg-stat"><div className="lb">חשבוניות רכש</div><div className="vl">{plan.buys.length}</div><div className="dl">ייכנסו כהוצאות</div></div>}
          <div className="mg-stat"><div className="lb">לקוחות</div><div className="vl">{plan.custs.size}</div></div>
        </div>
        <div style={{ fontSize: 14, marginBottom: 8 }}>
          הכנסות לפני מע״מ לפי שנה: {Object.entries(plan.byYear).sort().map(([y, v]) => <span key={y} style={{ marginInlineEnd: 14 }}><b>{y}</b> {fmt(v)}</span>)}
        </div>
        <div className="mg-tblwrap" style={{ marginBottom: 10 }}><table className="mg-tbl">
          <thead><tr><th>מסמך</th><th>תאריך</th><th>לקוח</th><th>סה״כ</th></tr></thead>
          <tbody>{plan.sales.slice(0, 6).map(d => (
            <tr key={d.id}><td>{docLabel(d)} {d.number}</td><td>{heDate(d.date)}</td><td>{d.customer?.name}</td><td>{fmt(d.total)}</td></tr>))}
          </tbody></table></div>
        <label style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 14, marginBottom: 10 }}>
          <input type="checkbox" style={{ width: 'auto' }} checked={reverse} onChange={e => setReverse(e.target.checked)} />
          השמות מופיעים הפוכים (סמן רק אם בטבלה למעלה העברית כתובה מהסוף להתחלה)</label>
        {plan.other.length > 0 && <div className="mg-note" style={{ marginBottom: 10 }}>
          {plan.other.length} מסמכים מסוגים אחרים (הזמנות, תעודות משלוח וכדומה) לא ייובאו.</div>}
        <div className="mg-note" style={{ marginBottom: 10 }}>
          ייכנסו <b>{plan.fresh.length}</b> מסמכים ו-<b>{plan.freshBuys.length}</b> הוצאות חדשים
          {plan.sales.length - plan.fresh.length > 0 && ` · ${plan.sales.length - plan.fresh.length} כבר קיימים ולא ייובאו שוב`}.
          המסמכים נשמרים כהיסטוריה לקריאה בלבד, עם המספרים של iCount, ונספרים בהכנסות ובמע״מ. הם לא משפיעים על המספור של Tizon Finance.
          {data.orders?.length > 0 && ' הזמנות מהחנות שהחשבונית שלהן הופקה ב-iCount ייספרו פעם אחת בלבד.'}
        </div>
        <button className="mg-btn" disabled={busy || !(plan.fresh.length + plan.freshBuys.length)} onClick={run}>
          {busy ? `מייבא… ${prog}` : `ייבא ${plan.fresh.length + plan.freshBuys.length} רשומות`}</button>
      </>}
      {!plan && (data.documents || []).some(isImported) && (
        <div style={{ marginTop: 12, fontSize: 14 }}>
          כבר יובאו {(data.documents || []).filter(isImported).length} מסמכים מ-iCount.{' '}
          <button className="mg-linkish" disabled={busy} onClick={async () => {
            if (!window.confirm('למחוק את כל מה שיובא מ-iCount (מסמכים והוצאות)? אפשר לייבא שוב אחר כך.')) return;
            setBusy(true);
            const docs = (data.documents || []).filter(d => isImported(d) && !d._arch), exps = (data.expenses || []).filter(e => e.src === 'icount');
            for (const c of (data.archive || []).filter(c => c.kind === 'documents')) await cols.archive.del(c.id).catch(() => {});
            for (const d of docs) await cols.documents.del(d.id).catch(() => {});
            for (const e of exps) await cols.expenses.del(e.id).catch(() => {});
            setBusy(false); flash('ההיסטוריה המיובאת נמחקה'); onDone();
          }}>מחק ייבוא</button></div>
      )}
    </div>
  );
}
