/* Tizon Finance · customers (split from App.jsx; see core.jsx for what is shared) */
import React, { useState, useMemo, useEffect } from 'react';
import { ShowMore, useLimit } from './book.jsx';
import { pullTimes } from '../netlify/icount-core.mjs';
import { b64, docPDF, pdfName, saveBytes, balText, waPhone, searchNorm, Box, COLS, COL_GUESS, CUST_FIELDS, CUST_LABELS, DB, DOC_TYPES, Field, SRC_LABEL, ViewSwitch, archiveAdd, bookCol, bookKey, clean, cloud, custIdents, d10, delBook, digitsOf, docTitle, downloadCSV, fmt, fnCall, grid, heDate, isPaidOrder, loadBook, matchCust, nameToks, normEmail, normName, normPhone, normTax, r2, roleOf, row, splitLine, storeAddCustomer, storeRead, storeUser, storeViaServer, todayIso, uid, withTimeout } from '../core.jsx';
import { customerMoves, ledgerHTML, ledgerMsg, planItems, withBalance } from './ledgers.jsx';
import { importedDoc } from './unified.jsx';
import { SearchPick, openOf, printHTML } from './docs.jsx';

/* Customers with an email and little else (most came from the store, which
   asks only for an email at sign-up). What the documents and the store orders
   say about the same email fills them in; the rest is sorted into ones who
   bought (worth asking for details) and ones who only signed up. Only empty
   fields are filled, and a name that is just the email is replaced. */
export const realName = (c) => { const n = String(c?.name || '').trim(); return !!n && !n.includes('@') && /[a-zA-Z֐-׿]/.test(n); };
export function custFixPlan(list, docs, orders, activity) {
  const by = new Map();
  const put = (email, x, at) => { const e = normEmail(email); if (!e) return; (by.get(e) || by.set(e, []).get(e)).push({ ...x, at: at || '' }); };
  (docs || []).forEach(d => { if (d.cancelled) return; const c = d.customer || {}; put(c.email, { name: c.name, phone: c.phone, taxId: c.taxId, address: c.address, city: c.city, from: 'doc' }, d.date); });
  (orders || []).forEach(o => put(o.customerEmail || o.emailKey, { name: o.customerName, phone: o.customerPhone, taxId: o.customerTaxId, address: o.customerAddress, from: 'order' }, d10(o.paidAt) || d10(o.createdIso) || d10(o.createdAt)));
  const named = new Map(); list.forEach(c => { const e = normEmail(c.email); if (e && realName(c)) (named.get(e) || named.set(e, []).get(e)).push(c); });
  const out = { fill: [], dup: [], bought: [], reg: [], target: 0 };
  list.forEach(c => {
    const e = normEmail(c.email); if (!e) return;
    const noName = !realName(c), noPhone = !normPhone(c.phone);
    if (!noName && !noPhone) return;
    out.target++;
    const hits = (by.get(e) || []).sort((a, b) => String(b.at).localeCompare(String(a.at)));
    const fix = {};
    if (noName) { const cnt = {}; hits.filter(realName).forEach(h => { const n = String(h.name).trim(); cnt[n] = (cnt[n] || 0) + 1; });
      const best = Object.entries(cnt).sort((a, b) => b[1] - a[1])[0]; if (best) fix.name = best[0]; }
    if (noPhone) { const h = hits.find(h => normPhone(h.phone)); if (h) fix.phone = String(h.phone).trim(); }
    ['taxId', 'address', 'city'].forEach(k => { if (!String(c[k] || '').trim()) { const h = hits.find(h => String(h[k] || '').trim()); if (h) fix[k] = String(h[k]).trim(); } });
    if (fix.name || fix.phone) { out.fill.push({ c, fix, rec: clean({ ...c, ...fix }) }); return; }
    const twin = (named.get(e) || []).find(x => x.id !== c.id);
    if (noName && twin) { out.dup.push({ c, twin }); return; }
    const a = activity[c.id];
    if (a && (a.ds.length || a.os.length)) out.bought.push({ c, a }); else if (noName && noPhone) out.reg.push({ c }); else out.bought.push({ c, a });
  });
  return out;
}

export function CustFix({ list, data, activity, cols, patch, flash, onClose, onDups, hideReg, setHideReg, ro }) {
  const plan = useMemo(() => custFixPlan(list, data.documents, data.orders, activity), [list, data.documents, data.orders, activity]);
  const [busy, setBusy] = useState(''); const [open, setOpen] = useState('fill');
  const go = async () => {
    setBusy('0 / ' + plan.fill.length);
    const recs = plan.fill.map(x => x.rec);
    const n = await saveCustomers(cols.customers, recs, (a, b) => setBusy(`${a} / ${b}`));
    patch('customers', l => l.map(x => recs.find(r => r.id === x.id) || x));
    setBusy(''); flash(n === recs.length ? `הושלמו פרטים ל-${n} לקוחות` : `נשמרו ${n} מתוך ${recs.length}. אפשר ללחוץ שוב להשלמת השאר.`);
  };
  const who = (c) => realName(c) ? c.name : c.email;
  const sec = (k, title, n, body) => <div style={{ borderTop: '1px solid var(--line)', paddingTop: 8, marginTop: 8 }}>
    <button className="mg-linkish" onClick={() => setOpen(open === k ? '' : k)}><b>{open === k ? '▾' : '▸'} {title}: {n}</b></button>
    {open === k && n > 0 && <div style={{ marginTop: 6 }}>{body}</div>}</div>;
  const lst = (rows, cell) => <div className="mg-tblwrap" style={{ maxHeight: 300, overflow: 'auto' }}><table className="mg-tbl"><tbody>
    {rows.slice(0, 300).map((x, i) => <tr key={x.c.id}>{cell(x, i)}</tr>)}</tbody></table>{rows.length > 300 && <div className="mg-hint">ועוד {rows.length - 300}…</div>}</div>;
  return (
    <div data-tour="cust-fixer" className="mg-card cust-fix" style={{ marginBottom: 14, padding: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <b>🧹 השלמת פרטי לקוחות · {plan.target} לקוחות עם אימייל בלי שם או בלי טלפון</b>
        <button className="mg-btn ghost sm" onClick={onClose}>סגור</button>
      </div>
      <div className="mg-hint" style={{ marginTop: 4 }}>רובם הגיעו מהחנות, שבה נרשמים עם אימייל בלבד. בדקתי מול כל המסמכים והזמנות החנות עם אותו אימייל. רק שדות ריקים מתמלאים; בחנות ובאיקאונט לא משתנה דבר.</div>
      {sec('fill', '✅ אפשר להשלים אוטומטית', plan.fill.length, <>
        {lst(plan.fill, (x) => <><td dir="ltr">{x.c.email}</td><td>{Object.entries(x.fix).map(([k, v]) => <span key={k} className="mg-chip" style={{ marginInlineEnd: 4 }}>{CUST_LABELS[k]}: {v}</span>)}</td></>)}
        {!ro && <button className="mg-btn" style={{ marginTop: 8 }} disabled={!!busy} onClick={go}>{busy ? `שומר… ${busy}` : `השלם ${plan.fill.length} לקוחות`}</button>}</>)}
      {sec('dup', '👥 כפולים: אותו אימייל כבר רשום עם שם', plan.dup.length, <>
        {lst(plan.dup, (x) => <><td dir="ltr">{x.c.email}</td><td>כבר קיים בשם <b>{x.twin.name}</b></td></>)}
        <button className="mg-btn ghost" style={{ marginTop: 8 }} onClick={onDups}>🔍 פתח איתור כפילויות ומזג</button></>)}
      {sec('bought', '🛒 קנו, אבל אין שם או טלפון באף מקום', plan.bought.length, <>
        {lst(plan.bought, (x) => <><td>{who(x.c)}</td><td dir="ltr">{x.c.email}</td><td>{x.a?.total ? fmt(x.a.total) : ''}</td><td>{x.a?.last ? heDate(x.a.last) : ''}</td></>)}
        <div className="mg-hint" style={{ marginTop: 6 }}>אלה שווים פנייה: אפשר לייצא ולשלוח להם בקשה להשלים פרטים, או למלא ידנית בכרטיס הלקוח.</div>
        <button className="mg-btn ghost sm" style={{ marginTop: 6 }} onClick={() => downloadCSV('customers-missing-details.csv', [['שם', 'אימייל', 'טלפון', 'מחזור', 'פעילות אחרונה'],
          ...plan.bought.map(x => [realName(x.c) ? x.c.name : '', x.c.email, x.c.phone || '', r2(x.a?.total || 0), x.a?.last || ''])])}>⬇ ייצוא לפנייה</button></>)}
      {sec('reg', '📭 נרשמו בלבד: אימייל בלי שום קנייה או מסמך', plan.reg.length, <>
        {lst(plan.reg, (x) => <><td dir="ltr">{x.c.email}</td><td>{(x.c.sources || []).map(s => SRC_LABEL[s] || s).join(' · ')}</td></>)}
        <div className="mg-hint" style={{ marginTop: 6 }}>לא מוחקים אותם: הם רשומים בחנות, ומחיקה כאן תחזיר אותם בסנכרון הבא. עדיף להסתיר אותם מהרשימה; מי שיקנה יופיע שוב לבד.</div>
        <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 14, marginTop: 6 }}>
          <input type="checkbox" className="hide-reg" style={{ width: 'auto' }} checked={hideReg} onChange={e => setHideReg(e.target.checked)} />הסתר אותם מרשימת הלקוחות</label></>)}
    </div>
  );
}

export function sameCustomer(a, b) {
  if (!a || !b) return false;
  const ta = normTax(a.taxId), tb = normTax(b.taxId);
  if (ta && tb) return ta === tb;
  /* A shared email or phone is the same customer only when the names agree:
     a couple, or a parent paying for a child, share them and are not one
     customer on a tax document. */
  const na = normName(a.name), nb = normName(b.name);
  const namesAgree = !na || !nb || na === nb || na.includes(nb) || nb.includes(na);
  const ea = normEmail(a.email), eb = normEmail(b.email);
  if (ea && eb && ea === eb && namesAgree) return true;
  const pa = normPhone(a.phone), pb = normPhone(b.phone);
  if (pa && pb && pa === pb && namesAgree) return true;
  /* By name alone only when nothing on the two sides contradicts it. */
  return !!na && na === nb && !(ea && eb && ea !== eb) && !(pa && pb && pa !== pb) && !(ta || tb);
}

export function mergeCustomer(old, inc, source) {
  const out = { ...old };
  /* The store keeps street and city in one field; a record that went there
     with a city only comes back with the city as its "address". */
  if (inc.address && !inc.city && old.city && String(inc.address).trim() === String(old.city).trim()) inc = { ...inc, address: '' };
  CUST_FIELDS.forEach(k => { const v = String(inc[k] ?? '').trim(); if (v && !String(out[k] ?? '').trim()) out[k] = v; });
  out.sources = [...new Set([...(old.sources || []), source].filter(Boolean))];
  if (inc.storeId && !out.storeId) out.storeId = inc.storeId;
  return out;
}

export function custKeys(c) {
  const k = new Set();
  custIdents(c).forEach(x => { const t = normTax(x?.taxId), e = normEmail(x?.email), p = normPhone(x?.phone), n = normName(x?.name);
    if (t) k.add('t:' + t); if (e) k.add('e:' + e); if (p) k.add('p:' + p); if (n) k.add('n:' + n); });
  return [...k];
}

export function custIndex(items, get = (x) => x) {
  const m = new Map();
  const add = (it) => custKeys(get(it)).forEach(k => { const l = m.get(k); if (!l) m.set(k, [it]); else if (!l.includes(it)) l.push(it); });
  items.forEach(add);
  const find = (c) => { const seen = new Set(), out = [];
    custKeys(c).forEach(k => (m.get(k) || []).forEach(it => { if (!seen.has(it)) { seen.add(it); if (matchCust(get(it), c)) out.push(it); } }));
    return out; };
  return { add, find };
}

export function lev1(a, b) {                      // edit distance of at most one
  if (a === b) return true; const la = a.length, lb = b.length; if (Math.abs(la - lb) > 1) return false;
  let i = 0, j = 0, d = 0;
  while (i < la && j < lb) { if (a[i] === b[j]) { i++; j++; continue; } if (++d > 1) return false; if (la > lb) i++; else if (lb > la) j++; else { i++; j++; } }
  return d + (la - i) + (lb - j) <= 1;
}

export function dupReason(a, b) {
  if ((a.notDup || []).includes(b.id) || (b.notDup || []).includes(a.id)) return null;
  const ta = normTax(a.taxId), tb = normTax(b.taxId);
  if (ta && tb) return ta === tb ? { lvl: 3, why: 'אותו ח.פ. / ת.ז.' } : null;
  const ea = normEmail(a.email), eb = normEmail(b.email), pa = normPhone(a.phone), pb = normPhone(b.phone);
  /* A shared email or phone with names that do not agree may be a couple, or a parent and child. */
  const na0 = normName(a.name), nb0 = normName(b.name);
  const agree = !na0 || !nb0 || na0 === nb0 || na0.includes(nb0) || nb0.includes(na0) || nameToks(a.name).some(t => t.length > 2 && nameToks(b.name).includes(t) && nameToks(a.name)[0] === nameToks(b.name)[0]);
  if (ea && ea === eb) return agree ? { lvl: 2, why: 'אותו אימייל' } : { lvl: 1, why: 'אותו אימייל, שם אחר', warn: 'שמות שונים' };
  if (pa && pa === pb) return agree ? { lvl: 2, why: 'אותו טלפון' } : { lvl: 1, why: 'אותו טלפון, שם אחר', warn: 'שמות שונים' };
  const contra = (ea && eb) || (pa && pb);             // both have contact details, and none is shared
  const A = nameToks(a.name), B = nameToks(b.name);
  let r = null;
  if (A.length && B.length) {
    if ([...A].sort().join(' ') === [...B].sort().join(' ')) r = { lvl: 3, why: A.join(' ') === B.join(' ') ? 'אותו שם' : 'אותו שם בסדר הפוך' };
    else {
      const [S, L] = A.length <= B.length ? [A, B] : [B, A];
      const used = new Set(); let ok = true, exact = 0;
      for (const t of S) {
        let j = L.findIndex((u, i) => !used.has(i) && u === t);
        if (j >= 0) exact++;
        else if (!/\d/.test(t)) j = L.findIndex((u, i) => !used.has(i) && !/\d/.test(u) && ((t.length >= 3 && u.startsWith(t)) || (u.length >= 3 && t.startsWith(u)) || (t.length >= 4 && u.length >= 4 && lev1(t, u))));
        if (j < 0) { ok = false; break; } used.add(j);
      }
      if (ok && exact >= 1 || ok && S.length >= 2) {
        if (S.length === L.length) r = { lvl: 2, why: 'שם כמעט זהה (קיצור או אות)' };
        else if (S.length >= 2) r = { lvl: 2, why: 'שם מלא יותר אצל אחד' };
        else r = { lvl: 1, why: 'שם פרטי בלבד', weak: true };
      }
    }
  }
  if (!r && ea && eb) { const la = ea.split('@')[0], lb = eb.split('@')[0]; if (la.length >= 5 && la === lb) r = { lvl: 2, why: 'אימייל דומה' }; }
  /* Different phones or emails on both sides: the same person only if the name is exactly the same. */
  if (r && contra) r = r.lvl >= 3 ? { ...r, lvl: 1, warn: 'פרטי קשר שונים' } : null;
  return r;
}

export function findDupGroups(list) {
  const n = list.length, blocks = new Map();
  const put = (k, i) => { const l = blocks.get(k); if (!l) blocks.set(k, [i]); else l.push(i); };
  list.forEach((c, i) => {
    nameToks(c.name).forEach(t => put('n:' + t.slice(0, 3), i));
    const e = normEmail(c.email), p = normPhone(c.phone), t = normTax(c.taxId);
    if (e) { put('e:' + e, i); put('l:' + e.split('@')[0], i); } if (p) put('p:' + p, i); if (t) put('t:' + t, i);
  });
  const pairs = new Map();
  for (const l of blocks.values()) {
    if (l.length < 2 || l.length > 400) continue;
    for (let x = 0; x < l.length; x++) for (let y = x + 1; y < l.length; y++) {
      const i = Math.min(l[x], l[y]), j = Math.max(l[x], l[y]), k = i * n + j;
      if (i === j || pairs.has(k)) continue;
      pairs.set(k, dupReason(list[i], list[j]));
    }
  }
  const par = list.map((_, i) => i), root = (i) => par[i] === i ? i : (par[i] = root(par[i]));
  const weak = new Map(), why = new Map();
  for (const [k, r] of pairs) {
    if (!r) continue; const i = Math.floor(k / n), j = k % n;
    if (r.weak) { [[i, j], [j, i]].forEach(([a, b]) => { if (!weak.has(a)) weak.set(a, []); weak.get(a).push(b); }); }
    else par[root(i)] = root(j);
    [i, j].forEach(z => { if (!why.has(z)) why.set(z, []); why.get(z).push({ with: z === i ? j : i, ...r }); });
  }
  /* A first name alone: joined only to the one group all its candidates are in. */
  for (const [a, bs] of weak) {
    if (nameToks(list[a].name).length !== 1) continue;
    const roots = new Set(bs.map(root));
    if (roots.size === 1) par[root(a)] = root([...roots][0]);
  }
  const groups = new Map();
  list.forEach((_, i) => { const r = root(i); if (!groups.has(r)) groups.set(r, []); groups.get(r).push(i); });
  return [...groups.values()].filter(g => g.length > 1).map(g => {
    const inG = new Set(g); const rs = g.flatMap(i => (why.get(i) || []).filter(w => inG.has(w.with)));
    /* A group is only as sure as its weakest link. */
    return { members: g.map(i => list[i]), lvl: rs.length ? Math.max(...rs.map(r => r.lvl)) : 1, minLvl: rs.length ? Math.min(...rs.map(r => r.lvl)) : 1,
             whys: [...new Set(rs.map(r => r.why))], warn: rs.some(r => r.warn), warns: rs.filter(r => r.warn).map(r => r.warn) };
  }).sort((a, b) => b.lvl - a.lvl || b.members.length - a.members.length);
}

/* One customer from a group: the chosen one keeps its details, the others
   fill what is missing and stay on as aliases. */
export function mergeGroup(primary, others) {
  let m = { ...primary };
  others.forEach(o => { m = mergeCustomer(m, o, null); });
  m.sources = [...new Set([primary, ...others].flatMap(x => x.sources || []))];
  const ali = [...(primary.alias || [])];
  others.forEach(o => custIdents(o).forEach(x => { const a = clean({ name: x.name || '', email: x.email || '', phone: x.phone || '', taxId: x.taxId || '', storeId: x.storeId || '' });
    if (!ali.some(y => JSON.stringify(y) === JSON.stringify(a))) ali.push(a); }));
  m.alias = ali;
  const gone = new Set(others.map(o => o.id));
  m.notDup = [...new Set([...(primary.notDup || []), ...others.flatMap(o => o.notDup || [])])].filter(id => !gone.has(id) && id !== m.id);
  if (!m.notDup.length) delete m.notDup;
  return m;
}

/* A batch of incoming customers against the list: what is new, what adds
   something to an existing one, and what is already known. A customer that
   came from the store before is found again by its store id first. */
export function planCustomers(list, incoming, source) {
  const cur = [...list]; const add = [], upd = [], same = [], added = new Set(); let dupIn = 0;
  const idx = custIndex([], (i) => cur[i]); cur.forEach((_, i) => idx.add(i));
  const byStore = new Map(); cur.forEach((x, i) => custIdents(x).forEach(y => { if (y.storeId) byStore.set(y.storeId, i); }));
  incoming.filter(c => String(c.name || '').trim() || normEmail(c.email) || normPhone(c.phone)).forEach(c => {
    const hi = c.storeId && byStore.has(c.storeId) ? byStore.get(c.storeId) : idx.find(c).sort((x, y) => x - y)[0];
    if (hi === undefined) {
      const n = clean({ id: uid('cust'), ...Object.fromEntries(CUST_FIELDS.map(k => [k, String(c[k] ?? '').trim()])),
                        name: String(c.name || c.email || c.phone).trim(), sources: [source], storeId: c.storeId || '', createdAt: new Date().toISOString() });
      cur.push(n); add.push(n); added.add(n.id); idx.add(cur.length - 1); if (n.storeId) byStore.set(n.storeId, cur.length - 1);
    } else {
      const hit = cur[hi];
      if (added.has(hit.id)) dupIn++;
      const m = mergeCustomer(hit, c, source);
      const changed = CUST_FIELDS.some(k => (m[k] || '') !== (hit[k] || '')) || (m.sources || []).length !== (hit.sources || []).length || m.storeId !== hit.storeId;
      if (changed) { cur[hi] = m; idx.add(hi); if (m.storeId && !byStore.has(m.storeId)) byStore.set(m.storeId, hi);
        const i = add.findIndex(x => x.id === m.id); if (i >= 0) add[i] = m; else { const j = upd.findIndex(x => x.id === m.id); if (j >= 0) upd[j] = m; else upd.push(m); } }
      else if (!added.has(hit.id)) same.push(hit);
    }
  });
  return { add, upd, same, dupIn, all: cur };
}

export async function saveCustomers(col, recs, onProgress) {
  let n = 0;
  for (let i = 0; i < recs.length; i += 25) {
    await Promise.all(recs.slice(i, i + 25).map(r => withTimeout(col.put(r.id, clean({ ...r, updatedAt: new Date().toISOString() })), 15000).then(() => n++).catch(() => {})));
    onProgress?.(Math.min(i + 25, recs.length), recs.length);
  }
  return n;
}

export function guessMap(headers) {
  const map = {};
  COL_GUESS.forEach(([k, re]) => {
    const i = headers.findIndex((h, j) => re.test(String(h || '').trim()) && !Object.values(map).includes(j));
    if (i >= 0) map[k] = i;
  });
  if (map.name === undefined) { const i = headers.findIndex((h, j) => /שם|name/i.test(String(h || '')) && !Object.values(map).includes(j)); if (i >= 0) map.name = i; }
  return map;
}

/* Every sheet of an Excel file, old (.xls, as iCount exports) or new (.xlsx). */
export async function readWorkbook(file) {
  const X = await import('xlsx');
  const wb = X.read(new Uint8Array(await file.arrayBuffer()), { type: 'array', cellDates: true });
  return wb.SheetNames.map(name => ({ name, rows: X.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: false, defval: '' })
    .map(r => r.map(c => c instanceof Date ? c.toISOString().slice(0, 10) : c == null ? '' : String(c))) }));
}

export async function readTable(file) {
  if (/\.xls$/i.test(file.name)) return (await readWorkbook(file))[0]?.rows || [];
  if (/\.xlsx$/i.test(file.name)) {
    const { readSheet } = await import('read-excel-file/browser');
    const rows = await readSheet(file);
    return (rows || []).map(r => r.map(c => c instanceof Date ? c.toISOString().slice(0, 10) : c == null ? '' : String(c)));
  }
  const buf = new Uint8Array(await file.arrayBuffer());
  /* UTF-8 first; a Windows-1255 export (common from Israeli software) shows
     up as replacement characters, and is read again as such. */
  let text = new TextDecoder('utf-8').decode(buf);
  if (text.includes('�')) text = new TextDecoder('windows-1255').decode(buf);
  const lines = text.replace(/^﻿/, '').replace(/\r/g, '').split('\n').filter(l => l.trim());
  if (!lines.length) return [];
  const sep = [',', ';', '\t'].map(s => [s, lines[0].split(s).length]).sort((a, b) => b[1] - a[1])[0][0];
  return lines.map(l => splitLine(l, sep));
}

export function CustomerImport({ list, col, flash, onDone, onClose }) {
  const [rows, setRows] = useState(null);
  const [head, setHead] = useState(0);
  const [map, setMap] = useState({});
  const [busy, setBusy] = useState(false);
  const [prog, setProg] = useState('');
  const [err, setErr] = useState('');

  const load = async (file) => {
    setErr(''); setRows(null);
    try {
      const r = await readTable(file);
      if (!r.length) throw new Error('הקובץ ריק');
      /* The header is the first row with at least two recognisable names. */
      const h = Math.max(0, r.slice(0, 10).findIndex(x => Object.keys(guessMap(x)).length >= 2));
      setRows(r); setHead(h); setMap(guessMap(r[h]));
    } catch (e) { setErr(e.message || String(e)); }
  };
  const headers = rows ? rows[head] || [] : [];
  /* A list often has two phone columns (טלפון, נייד): an empty one falls
     back to the other. */
  const phoneCols = rows ? (rows[head] || []).map((h, i) => /(נייד|טלפון|סלולרי|phone|mobile|cell)/i.test(String(h || '')) ? i : -1).filter(i => i >= 0) : [];
  const incoming = useMemo(() => rows ? rows.slice(head + 1).map(r => {
    const c = {}; Object.entries(map).forEach(([k, i]) => { if (i !== '' && i != null) c[k] = String(r[i] ?? '').trim(); });
    if (map.phone !== undefined && !c.phone) c.phone = phoneCols.map(i => String(r[i] ?? '').trim()).find(Boolean) || '';
    return c;
  }).filter(c => Object.values(c).some(Boolean)) : [], [rows, head, map]);
  const plan = useMemo(() => rows ? planCustomers(list, incoming, 'icount') : null, [rows, incoming, list]);

  const run = async () => {
    setBusy(true);
    const n = await saveCustomers(col, [...plan.add, ...plan.upd], (a, b) => setProg(`${a} / ${b}`));
    setBusy(false); flash(`נשמרו ${n} לקוחות`); onDone(); onClose();
  };

  return (
    <Box title="ייבוא לקוחות מ-iCount (אקסל / CSV)" onClose={onClose} wide
         footer={<>{plan && <button className="mg-btn" disabled={busy || map.name === undefined || !(plan.add.length + plan.upd.length)} onClick={run}>
                   {busy ? `שומר… ${prog}` : `ייבא ${plan.add.length} חדשים${plan.upd.length ? ` ועדכן ${plan.upd.length}` : ''}`}</button>}
                   <button className="mg-btn ghost" onClick={onClose}>סגור</button></>}>
      <p style={{ marginTop: 0 }}>ב-iCount: <b>לקוחות ← ייצוא לאקסל</b>. אפשר גם CSV, מכל מערכת.</p>
      <label className="mg-btn" style={{ cursor: 'pointer' }}>⬆ בחר קובץ (XLSX / CSV)
        <input type="file" accept=".xlsx,.xls,.csv,.txt" hidden onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) load(f); }} /></label>
      {err && <div className="mg-note bad" style={{ marginTop: 10 }}>{err}</div>}
      {rows && <>
        <h4 style={{ margin: '16px 0 6px' }}>איזו עמודה היא מה</h4>
        <div style={{ ...grid, gridTemplateColumns: 'repeat(auto-fit,minmax(min(150px,100%),1fr))' }}>
          {CUST_FIELDS.map(k => (
            <Field key={k} label={CUST_LABELS[k] + (k === 'name' ? ' *' : '')}>
              <select value={map[k] ?? ''} onChange={e => setMap(m => ({ ...m, [k]: e.target.value === '' ? undefined : Number(e.target.value) }))}>
                <option value="">— לא לייבא —</option>
                {headers.map((h, i) => <option key={i} value={i}>{h || `עמודה ${i + 1}`}</option>)}</select></Field>
          ))}
        </div>
        <div className="mg-tblwrap" style={{ margin: '12px 0' }}><table className="mg-tbl">
          <thead><tr>{CUST_FIELDS.filter(k => map[k] !== undefined).map(k => <th key={k}>{CUST_LABELS[k]}</th>)}</tr></thead>
          <tbody>{incoming.slice(0, 5).map((c, i) => <tr key={i}>{CUST_FIELDS.filter(k => map[k] !== undefined).map(k => <td key={k}>{c[k]}</td>)}</tr>)}</tbody>
        </table></div>
        <div className="mg-note">
          {incoming.length} שורות בקובץ · <b>{plan.add.length}</b> לקוחות חדשים · <b>{plan.upd.length}</b> קיימים שיקבלו פרטים חסרים · {plan.same.length} כבר קיימים כמו שהם.
          פרטים קיימים לא נדרסים; רק שדות ריקים מתמלאים.
        </div>
      </>}
    </Box>
  );
}

/* What a merge from the store will do, before anything is written. */
export function StoreMergeReview({ plan, list, total, busy, prog, onGo, onCancel }) {
  const byId = useMemo(() => new Map(list.map(c => [c.id, c])), [list]);
  const diffs = plan.upd.map(m => { const o = byId.get(m.id) || {};
    const f = CUST_FIELDS.filter(k => (m[k] || '') !== (o[k] || '')).map(k => CUST_LABELS[k]);
    if (m.storeId && !o.storeId) f.push('קישור ללקוח בחנות');
    return { m, f }; });
  return (
    <div data-tour="cust-merge" style={{ marginTop: 10, background: 'var(--card)', border: '1px solid var(--line)', borderRadius: 10, padding: 12, color: 'var(--ink)' }}>
      <b>מיזוג לקוחות מהחנות</b> · נקראו {total} לקוחות מהחנות
      <ul style={{ margin: '8px 0', paddingInlineStart: 20, lineHeight: 1.7 }}>
        <li><b>{plan.add.length}</b> לקוחות חדשים יתווספו לרשימה.</li>
        {plan.upd.length > 0 && <li><b>{plan.upd.length}</b> לקוחות שכבר קיימים כאן יקבלו רק פרטים שחסרים להם. שום פרט קיים לא מוחלף.</li>}
        <li><b>{plan.same.length}</b> כבר קיימים כאן בדיוק כמו בחנות ולא ישתנו.</li>
        {plan.dupIn > 0 && <li><b>{plan.dupIn}</b> רשומות כפולות בתוך החנות עצמה (אותו אדם פעמיים) אוחדו ללקוח אחד.</li>}
      </ul>
      <div className="mg-note" style={{ fontSize: '.9em', margin: '6px 0' }}>
        ההתאמה: לפי ח.פ./ת.ז., אחר כך אימייל או טלפון (רק כשהשם לא סותר), ולפי שם רק כשאין שום פרט אחר. בחנות עצמה לא משתנה דבר.</div>
      {diffs.length > 0 && <details style={{ margin: '6px 0' }}><summary>מה יושלם אצל הקיימים ({diffs.length})</summary>
        <div style={{ maxHeight: 220, overflow: 'auto', fontSize: '.92em' }}>
          {diffs.map(({ m, f }) => <div key={m.id} style={{ padding: '3px 0', borderBottom: '1px dashed var(--line)' }}><b>{m.name}</b> · יתווסף: {f.join(', ') || 'מקור: חנות'}</div>)}
        </div></details>}
      {plan.add.length > 0 && <details style={{ margin: '6px 0' }}><summary>דוגמה מהחדשים</summary>
        <div style={{ maxHeight: 220, overflow: 'auto', fontSize: '.92em' }}>
          {plan.add.slice(0, 50).map(c => <div key={c.id} style={{ padding: '3px 0', borderBottom: '1px dashed var(--line)' }}>{c.name} <span style={{ color: 'var(--muted)' }} dir="ltr">{[c.email, c.phone].filter(Boolean).join(' · ')}</span></div>)}
          {plan.add.length > 50 && <div style={{ color: 'var(--muted)' }}>ועוד {plan.add.length - 50}…</div>}
        </div></details>}
      <div style={{ display: 'flex', gap: 8, marginTop: 8, flexWrap: 'wrap' }}>
        <button className="mg-btn sm" disabled={busy} onClick={onGo}>{busy ? `ממזג… ${prog}` : `מזג ${plan.add.length + plan.upd.length} לקוחות`}</button>
        <button className="mg-btn ghost sm" disabled={busy} onClick={onCancel}>ביטול</button>
      </div>
    </div>
  );
}

/* Likely duplicates, a group at a time: pick who stays, untick who is not
   the same person, merge; or mark the group as different people. */
export function DupFinder({ list, activity, cols, patch, flash, onClose }) {
  const groups = useMemo(() => findDupGroups(list), [list]);
  const [more, setMore] = useState(30);
  const [busy, setBusy] = useState('');
  const [pick, setPick] = useState({});          // group key → { keep, skip:Set }
  const gkey = (g) => g.members.map(m => m.id).sort().join('|');
  const score = (c) => CUST_FIELDS.filter(k => c[k]).length * 2 + (c.storeId ? 3 : 0) + (activity[c.id]?.ds.length || 0) + (activity[c.id]?.os.length || 0) + nameToks(c.name).length;
  const stateOf = (g) => pick[gkey(g)] || { keep: [...g.members].sort((a, b) => score(b) - score(a))[0].id, skip: [] };
  const setG = (g, f) => setPick(p => ({ ...p, [gkey(g)]: f(stateOf(g)) }));
  const doMerge = async (g) => {
    const st = stateOf(g); const keep = g.members.find(m => m.id === st.keep);
    const others = g.members.filter(m => m.id !== st.keep && !st.skip.includes(m.id));
    if (!others.length) return;
    const m = clean({ ...mergeGroup(keep, others), updatedAt: new Date().toISOString() });
    await withTimeout(cols.customers.put(m.id, m), 15000);
    for (const o of others) await cols.customers.del(o.id).catch(() => {});
    patch('customers', l => [...l.filter(x => x.id !== m.id && !others.some(o => o.id === x.id)), m]);
    return others.length;
  };
  const notDup = async (g) => {
    const ids = g.members.map(m => m.id);
    for (const c of g.members) { const r = clean({ ...c, notDup: [...new Set([...(c.notDup || []), ...ids.filter(i => i !== c.id)])] });
      await withTimeout(cols.customers.put(r.id, r), 15000).catch(() => {}); patch('customers', l => l.map(x => x.id === r.id ? r : x)); }
  };
  const run = async (key, f) => { setBusy(key); try { await f(); } catch { flash('השמירה נכשלה'); } setBusy(''); };
  const sure = groups.filter(g => g.minLvl >= 3 && !g.warn);
  const fmtC = (c) => [c.email, c.phone, c.taxId, c.city].filter(Boolean).join(' · ');
  return (
    <div data-tour="cust-dupfinder" className="mg-card" style={{ marginBottom: 14, padding: 14 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <b>איתור כפילויות · {groups.length ? `${groups.length} קבוצות אפשריות` : 'לא נמצאו כפילויות'}</b>
        <div style={{ display: 'flex', gap: 8 }}>
          {sure.length > 0 && <button className="mg-btn sm" disabled={!!busy} onClick={() => run('all', async () => { let n = 0; for (const g of sure) n += (await doMerge(g)) || 0; flash(`מוזגו ${sure.length} קבוצות (${n} רשומות כפולות הוסרו)`); })}>
            {busy === 'all' ? 'ממזג…' : `מזג את ${sure.length} הוודאיות`}</button>}
          <button className="mg-btn ghost sm" onClick={onClose}>סגור</button>
        </div>
      </div>
      <div className="mg-note" style={{ fontSize: '.9em', margin: '8px 0' }}>
        בכל קבוצה: בחר מי נשאר (●), הורד סימון ממי שאינו אותו אדם, ולחץ "מזג". הנשאר שומר את הפרטים שלו ומקבל מהאחרים רק פרטים שחסרים לו.
        השמות האחרים נשמרים אצלו, כך שכל המסמכים וההזמנות שלהם נספרים אליו בכרטסת. "ודאיות" = אותו שם (גם בסדר הפוך) או אותו ח.פ., בלי פרטי קשר סותרים.</div>
      {groups.slice(0, more).map(g => { const st = stateOf(g), k = gkey(g); return (
        <div key={k} style={{ border: '1px solid var(--line)', borderRadius: 10, padding: 10, marginTop: 10, background: g.lvl >= 3 ? 'transparent' : g.lvl === 2 ? 'transparent' : 'rgba(0,0,0,.015)' }}>
          <div style={{ fontSize: '.9em', color: 'var(--muted)', marginBottom: 6 }}>
            <b style={{ color: g.minLvl >= 3 && !g.warn ? 'var(--green)' : g.lvl >= 2 && !g.warn ? '#8a6d1a' : 'var(--muted)' }}>{g.minLvl >= 3 && !g.warn ? 'כמעט ודאי' : g.lvl >= 2 && !g.warn ? 'סביר' : 'אפשרי, כדאי לבדוק'}</b>
            {' · '}{g.whys.join(' · ')}{g.warn ? ' · ⚠ ' + [...new Set(g.warns || [])].join(', ') : ''}</div>
          {g.members.map(c => { const a = activity[c.id]; const off = st.skip.includes(c.id); return (
            <label key={c.id} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '4px 0', opacity: off ? .45 : 1, flexWrap: 'wrap' }}>
              <input type="radio" name={'keep-' + k} checked={st.keep === c.id} onChange={() => setG(g, s => ({ ...s, keep: c.id, skip: s.skip.filter(x => x !== c.id) }))} title="נשאר" />
              <input type="checkbox" checked={!off} disabled={st.keep === c.id} onChange={e => setG(g, s => ({ ...s, skip: e.target.checked ? s.skip.filter(x => x !== c.id) : [...s.skip, c.id] }))} title="באותו אדם" />
              <b>{c.name}</b>
              <span dir="ltr" style={{ color: 'var(--muted)', fontSize: '.9em' }}>{fmtC(c)}</span>
              <span style={{ color: 'var(--muted)', fontSize: '.85em' }}>{(c.sources || []).map(x => SRC_LABEL[x] || x).join(', ')}{a && (a.ds.length || a.os.length) ? ` · ${a.ds.length} מסמכים${a.os.length ? `, ${a.os.length} הזמנות` : ''}` : ''}</span>
            </label>); })}
          <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
            <button className="mg-btn sm" disabled={!!busy} onClick={() => run(k, async () => { const n = await doMerge(g); if (n) flash(`מוזג: ${g.members.find(m => m.id === st.keep).name} (${n + 1} רשומות לאחת)`); })}>{busy === k ? 'ממזג…' : 'מזג'}</button>
            <button className="mg-btn ghost sm" disabled={!!busy} onClick={() => run(k, () => notDup(g))}>אלה אנשים שונים</button>
          </div>
        </div>); })}
      {groups.length > more && <button className="mg-btn ghost sm" style={{ marginTop: 10 }} onClick={() => setMore(m => m + 30)}>הצג עוד ({groups.length - more})</button>}
    </div>
  );
}

/* ---------------------------------------------------------- the list */
export function CustomersTab({ book, data, cols, patch, flash, ro, role = 'owner', onReload, onStoreLogin, onLedger, openReq, server, onSentDoc }) {
  const list = data.customers || [];
  const [q, setQ] = useState('');
  const [src, setSrc] = useState('');
  const [edit, setEdit] = useState(null);
  const [card, setCard] = useState(null);
  /* A customer picked in the search bar above opens straight on their page. */
  useEffect(() => { if (!openReq) return; const c = list.find(x => x.id === openReq.id); if (c) setCard(c); }, [openReq?.n]);
  const [imp, setImp] = useState(false);
  const [busy, setBusy] = useState('');
  const [storeCust, setStoreCust] = useState(null);
  const [dups, setDups] = useState(false);
  const [fix, setFix] = useState(false);
  const [hideReg, setHideReg0] = useState(() => { try { return localStorage.getItem('tzbooks_hide_reg_' + book.id) === '1'; } catch { return false; } });
  const setHideReg = (v) => { setHideReg0(v); try { localStorage.setItem('tzbooks_hide_reg_' + book.id, v ? '1' : ''); } catch { /* only this screen */ } };

  /* What each customer did: documents issued or imported, and store orders. */
  const activity = useMemo(() => {
    const docs = data.documents || [], orders = data.orders || [];
    const di = custIndex(docs, d => d.customer || {});
    const oi = custIndex(orders, o => ({ name: o.customerName, email: o.customerEmail || o.emailKey, phone: o.customerPhone }));
    return Object.fromEntries(list.map(c => {
      const ds = di.find(c), os = oi.find(c);
      const total = ds.filter(d => ['305', '320', '330'].includes(d.type) && !d.cancelled).reduce((a, d) => a + (d.type === '330' ? -d.total : d.total), 0)
                  + os.filter(isPaidOrder).reduce((a, o) => a + (Number(o.total) || 0), 0);
      const last = [...ds.map(d => d.date), ...os.map(o => d10(o.paidAt) || d10(o.createdIso) || d10(o.createdAt))].filter(Boolean).sort().pop() || '';
      return [c.id, { ds, os, total, last }];
    }));
  }, [list, data.documents, data.orders]);

  /* The store's customers, read when this tab opens on a linked business. */
  useEffect(() => {
    if (!book.tenant) return;
    (async () => {
      try {
        if (!(await storeViaServer())) {
          const u = await withTimeout(storeUser(), 10000);
          if (!u) { setStoreCust({ login: true }); return; }
        }
        const rows = await withTimeout(storeRead(book.tenant, 'customers'), 25000);
        setStoreCust({ rows: rows.map(r => {
          const [street, ...rest] = String(r.address || '').split(',');
          return { name: r.name, email: r.email, phone: r.phone, address: street?.trim() || '', city: rest.join(',').trim(), taxId: r.taxId || '', storeId: r.id, notes: '' };
        }) });
      } catch (e) { setStoreCust({ err: String(e?.code || e?.message || e) }); }
    })();
  }, [book.tenant, data.storeAt]);
  const storePlan = useMemo(() => storeCust?.rows ? planCustomers(list, storeCust.rows, 'store') : null, [storeCust, list]);
  /* The other way: customers here that the store does not have. Only ones
     that can be reached (email or phone), and never one already linked. */
  const toStore = useMemo(() => { if (!storeCust?.rows) return [];
    const si = custIndex(storeCust.rows);
    return list.filter(c => !c.storeId && (normEmail(c.email) || normPhone(c.phone)) && !si.find(c).length); }, [storeCust, list]);
  const [review, setReview] = useState(false);
  const [prog, setProg] = useState('');
  const [push, setPush] = useState(null);

  const syncStore = async () => {
    setBusy('store');
    const recs = [...storePlan.upd, ...storePlan.add];
    const n = await saveCustomers(cols.customers, recs, (i, t) => setProg(`${i} / ${t}`));
    setBusy(''); setProg(''); setReview(false);
    flash(n === recs.length ? `המיזוג הסתיים: ${storePlan.add.length} נוספו, ${storePlan.upd.length} הושלמו` : `נשמרו ${n} מתוך ${recs.length}. אפשר ללחוץ שוב כדי להשלים את השאר.`);
    onReload();
  };
  const saveOne = async (c) => {
    const r = clean({ ...c, sources: c.sources?.length ? c.sources : ['manual'], updatedAt: new Date().toISOString() });
    try { await withTimeout(cols.customers.put(r.id, r), 12000); } catch { flash('השמירה נכשלה'); return false; }
    patch('customers', l => [...l.filter(x => x.id !== r.id), r]); flash('הלקוח נשמר'); return true;
  };
  const del = async (c) => {
    if (!window.confirm(`למחוק את ${c.name} מרשימת הלקוחות? המסמכים שלו נשארים.`)) return;
    try { await cols.customers.del(c.id); patch('customers', l => l.filter(x => x.id !== c.id)); setCard(null); } catch { flash('המחיקה נכשלה'); }
  };

  const nq = q.trim().toLowerCase();
  /* Signed up only: an email, no name, no phone, and nothing bought or billed. */
  const isReg = (c) => normEmail(c.email) && !realName(c) && !normPhone(c.phone) && !(activity[c.id]?.ds.length || activity[c.id]?.os.length);
  const regN = useMemo(() => list.filter(isReg).length, [list, activity]);
  const thinN = useMemo(() => list.filter(c => normEmail(c.email) && (!realName(c) || !normPhone(c.phone))).length, [list]);
  const shown = list.filter(c => (!hideReg || !isReg(c)) && (!src || (c.sources || []).includes(src))
    && (!nq || [c.name, c.email, c.phone, c.taxId, c.city].some(v => String(v || '').toLowerCase().includes(nq))))
    .sort((a, b) => (activity[b.id]?.last || '').localeCompare(activity[a.id]?.last || '') || (a.name || '').localeCompare(b.name || '', 'he'));

  const [lim, more] = useLimit([q, src]);
  return (
    <>
      <div data-tour="cust-stats" className="mg-stats" style={{ marginBottom: 14 }}>
        <div className="mg-stat"><div className="lb">לקוחות</div><div className="vl">{list.length}</div></div>
        <div className="mg-stat"><div className="lb">עם אימייל</div><div className="vl">{list.filter(c => normEmail(c.email)).length}</div></div>
        <div className="mg-stat"><div className="lb">עם טלפון</div><div className="vl">{list.filter(c => normPhone(c.phone)).length}</div></div>
        <div className="mg-stat"><div className="lb">פעילים השנה</div><div className="vl">{list.filter(c => (activity[c.id]?.last || '').startsWith(String(new Date().getFullYear()))).length}</div></div>
      </div>

      {book.tenant && storeCust && (
        <div data-tour="cust-store" className={'mg-note' + (storeCust.err ? ' bad' : storePlan && storePlan.add.length + storePlan.upd.length ? ' warn' : '')} style={{ marginBottom: 12 }}>
          {storeCust.login ? <>כדי לסנכרן לקוחות מהחנות צריך להתחבר אליה. <button className="mg-linkish" onClick={onStoreLogin}>התחבר לחנות</button></>
            : storeCust.err ? <>לא הצלחתי לקרוא את לקוחות החנות ({storeCust.err}).</>
            : storePlan && storePlan.add.length + storePlan.upd.length
              ? <>בחנות יש <b>{storePlan.add.length}</b> לקוחות חדשים{storePlan.upd.length ? ` ו-${storePlan.upd.length} עם פרטים נוספים` : ''}. {' '}
                  {!review && <button className="mg-btn sm" disabled={!!busy || ro} onClick={() => setReview(true)}>↻ מזג מהחנות…</button>}
                  {review && <StoreMergeReview plan={storePlan} list={list} total={storeCust.rows.length} busy={busy === 'store'} prog={prog}
                                               onGo={syncStore} onCancel={() => setReview(false)} />}</>
              : <>כל {storeCust.rows.length} לקוחות החנות כבר ברשימה.</>}
          {!ro && toStore.length > 0 && <div style={{ marginTop: 6 }}>
            ב-Tizon Finance יש <b>{toStore.length}</b> לקוחות שלא קיימים בחנות.{' '}
            <button className="mg-btn ghost sm" onClick={() => setPush(Object.fromEntries(toStore.map(c => [c.id, false])))}>שלח לחנות…</button></div>}
        </div>
      )}
      {push && (
        <PushToStore book={book} customers={toStore} picked={push} setPicked={setPush} flash={flash}
                     onDone={async (done) => {
                       /* Mark them linked here, so they are neither sent twice nor pulled back as new. */
                       const recs = done.map(({ c, id }) => ({ ...c, storeId: id, sources: [...new Set([...(c.sources || []), 'store'])] }));
                       await saveCustomers(cols.customers, recs);
                       patch('customers', l => l.map(x => recs.find(r => r.id === x.id) || x));
                       setPush(null); setStoreCust(null); onReload();
                     }} onClose={() => setPush(null)} />
      )}

      <div data-tour="cust-tools" style={{ ...row, marginBottom: 12 }}>
        <Field label="חיפוש"><input value={q} onChange={e => setQ(e.target.value)} placeholder="שם, טלפון, אימייל, ח.פ." /></Field>
        <Field label="מקור"><select value={src} onChange={e => setSrc(e.target.value)}>
          <option value="">הכול</option>{Object.entries(SRC_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <button className="mg-btn" onClick={() => setEdit({})}>＋ לקוח</button>
        <button className="mg-btn ghost" onClick={() => setImp(true)}>⬆ ייבוא מ-iCount (אקסל / CSV)</button>
        {!ro && <button data-tour="cust-dups" className="mg-btn ghost" onClick={() => setDups(true)}>🔍 איתור כפילויות</button>}
        {thinN > 0 && <button data-tour="cust-fix" className="mg-btn ghost" onClick={() => setFix(!fix)}>🧹 השלמת פרטים ({thinN})</button>}
        <button className="mg-btn ghost sm keep" onClick={() => downloadCSV(`customers-${book.name}.csv`, [
          [...CUST_FIELDS.map(k => CUST_LABELS[k]), 'מקור', 'מחזור', 'פעילות אחרונה'],
          ...shown.map(c => [...CUST_FIELDS.map(k => c[k] || ''), (c.sources || []).map(s => SRC_LABEL[s] || s).join(' '), r2(activity[c.id]?.total || 0), activity[c.id]?.last || ''])
        ])}>⬇ ייצוא</button>
      </div>

      {fix && <CustFix list={list} data={data} activity={activity} cols={cols} patch={patch} flash={flash} ro={ro} hideReg={hideReg} setHideReg={setHideReg}
                       onClose={() => setFix(false)} onDups={() => { setFix(false); setDups(true); }} />}
      {hideReg && regN > 0 && <div className="mg-hint" style={{ marginBottom: 8 }}>{regN} שנרשמו בלבד (אימייל בלי קנייה) מוסתרים · <button className="mg-linkish" onClick={() => setHideReg(false)}>הצג</button></div>}
      {dups && <DupFinder list={list} activity={activity} cols={cols} patch={patch} flash={flash} onClose={() => setDups(false)} />}
      <ViewSwitch />
      <div data-tour="cust-table" className="mg-tblwrap"><table className="mg-tbl">
        <thead><tr><th>שם</th><th>טלפון</th><th>אימייל</th><th>מחזור</th><th>אחרון</th></tr></thead>
        <tbody>
          {shown.slice(0, lim).map(c => (
            <tr key={c.id} onClick={() => setCard(c)} style={{ cursor: 'pointer' }}>
              <td><b>{c.name}</b>{(c.sources || []).includes('store') && <span className="mg-chip ok" style={{ marginInlineStart: 6, fontSize: 11 }}>חנות</span>}</td>
              <td dir="ltr" style={{ textAlign: 'right' }}>{c.phone || '—'}</td>
              <td>{c.email || '—'}</td>
              <td>{activity[c.id]?.total ? fmt(activity[c.id].total) : '—'}</td>
              <td>{heDate(activity[c.id]?.last)}</td>
            </tr>
          ))}
          {!shown.length && <tr><td colSpan={5}><div className="mg-empty">{list.length ? 'אין לקוחות בסינון הזה.' : 'עוד אין לקוחות. אפשר לייבא מ-iCount, לסנכרן מהחנות, או להוסיף ידנית.'}</div></td></tr>}
          <ShowMore n={lim} total={shown.length} onMore={more} cols={5} />
        </tbody>
      </table></div>
      {shown.length > 500 && <div style={{ fontSize: 13, color: 'var(--muted)', marginTop: 6 }}>מוצגים 500 הראשונים. חיפוש מצמצם.</div>}

      {imp && <CustomerImport list={list} col={cols.customers} flash={flash} onDone={onReload} onClose={() => setImp(false)} />}
      {edit && <CustomerForm rec={edit} onClose={() => setEdit(null)} onSave={async (c) => { if (await saveOne(c)) { setEdit(null); } }} />}
      {card && <CustCard card={card} act={activity[card.id]} docs={data.documents || []} book={book} role={role} server={server} flash={flash} onSentDoc={onSentDoc} ro={ro}
                         onEdit={() => { setEdit(card); setCard(null); }} onLedger={onLedger ? () => { onLedger(card); setCard(null); } : null}
                         onDel={() => del(card)} onClose={() => setCard(null)} />}
    </>
  );
}

/* One search line for customers, as in iCount: name, phone, email or tax id;
   picking one opens their page. Shown at the top of the business, on every tab. */
export function CustSearch({ customers, onPick }) {
  const [q, setQ] = useState('');
  const opts = useMemo(() => (customers || []).filter(c => c.name || c.email || c.phone).map(c => ({
    key: c.id, label: realName(c) ? c.name : (c.email || c.phone), c,
    hay: [searchNorm(c.name), String(c.phone || '').replace(/\D/g, ''), normEmail(c.email), String(c.taxId || '').replace(/\D/g, '')] })), [customers]);
  return (
    <div className="cust-search" data-tour="cust-search">
      <SearchPick value={q} onType={setQ} options={opts} max={10} placeholder="🔍 חיפוש לקוח: שם, טלפון, אימייל או ח.פ."
                  emptyHint="לא נמצא לקוח כזה" onPick={(o) => { setQ(''); onPick(o.c); }}
                  renderSub={o => [o.c.phone, realName(o.c) && o.c.email, o.c.taxId && 'ח.פ. ' + o.c.taxId].filter(Boolean).join(' · ')} />
    </div>
  );
}

/* A customer's page, the way iCount shows it: name and balance at the top,
   phone, WhatsApp and email one tap away, then details / documents / ledger. */
export function CustCard({ card, act, docs, book, role, onEdit, onLedger, onDel, onClose, server, flash, onSentDoc, ro }) {
  const [tab, setTab] = useState('info');
  const ds = act?.ds || [], os = act?.os || [];
  /* The balance as the ledger has it: every invoice against every receipt and credit. (Receipts from iCount
     point at their invoice in iCount's own way, so counting open invoices one by one showed paid ones as open.) */
  const bal = useMemo(() => withBalance(customerMoves(book, docs, card, false), '0000-00-00', '9999-12-31').close, [book, docs, card]);
  const ph = String(card.phone || '').replace(/\D/g, ''), wa = ph ? (ph.startsWith('0') ? '972' + ph.slice(1) : ph) : '';
  const rows = [...ds.map(d => ({ date: d.date, what: docTitle(d), total: d.type === '330' ? -d.total : d.total })),
    ...os.map(o => ({ date: d10(o.paidAt) || d10(o.createdIso) || d10(o.createdAt), what: `הזמנה בחנות ${o.code || o.id} · ${isPaidOrder(o) ? 'שולמה' : 'לא שולמה'}`, total: Number(o.total) || 0 }))]
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const info = CUST_FIELDS.filter(k => k !== 'name' && card[k]);
  return (
    <Box title={card.name} onClose={onClose} wide
         footer={<><button className="mg-btn" onClick={onEdit}>✎ עריכה</button>
                   {role === 'owner' && <button className="mg-btn ghost" onClick={onDel}>🗑 מחיקה</button>}
                   <button className="mg-btn ghost keep" onClick={onClose}>סגור</button></>}>
      <div className="cust-head">
        <span className={'mg-chip' + (bal > 0 ? ' warn' : '')}>יתרה {fmt(bal)}</span>
        <span className="mg-chip">מחזור {fmt(act?.total || 0)}</span>
        {act?.last && <span className="mg-chip">אחרון {heDate(act.last)}</span>}
      </div>
      {(ph || card.email) && <div className="cust-contact">
        {ph && <a href={'tel:' + ph} dir="ltr">📞 {card.phone}</a>}
        {wa && <a href={'https://wa.me/' + wa} target="_blank" rel="noreferrer">💬 וואטסאפ</a>}
        {card.email && <a href={'mailto:' + card.email} dir="ltr">✉ {card.email}</a>}
      </div>}
      <div className="mg-tabs cust-tabs" style={{ margin: '12px 0' }}>
        {[['info', 'פרטי הלקוח'], ['docs', `מסמכים (${rows.length})`], ['ledger', 'כרטסת']].map(([k, l]) =>
          <button key={k} className={'mg-tab sm' + (tab === k ? ' on' : '')} onClick={() => setTab(k)}>{l}</button>)}
      </div>
      {tab === 'info' && (info.length ? <div style={{ ...grid, fontSize: 14 }}>
        {info.map(k => <div key={k}><div style={{ color: 'var(--muted)', fontSize: 12 }}>{CUST_LABELS[k]}</div><b>{card[k]}</b></div>)}</div>
        : <div className="mg-empty">אין פרטים נוספים. <button className="mg-linkish" onClick={onEdit}>להוסיף</button></div>)}
      {tab === 'docs' && <CustDocs card={card} ds={ds} os={os} docs={docs} book={book} server={server} flash={flash} onSentDoc={onSentDoc} ro={ro} />}
      {tab === 'ledger' && <CustStatement card={card} docs={docs} book={book} onFull={onLedger} />}
    </Box>
  );
}

/* The customer's documents: a year in one tap, tick what to send (or all), and
   one email carries them all as PDFs (signed when the certificate is set up).
   Documents brought in from iCount go as links to iCount's own copy. */
export function CustDocs({ card, ds, os, docs, book, server, flash, onSentDoc, ro }) {
  const y = Number(todayIso().slice(0, 4));
  const [yr, setYr] = useState(String(y));
  const [sel, setSel] = useState(() => new Set());
  /* The address and phone: the customer's own, or else the latest found on their documents (iCount keeps them there). */
  const latest = (k) => [...ds].sort((a, b) => String(b.date || '').localeCompare(String(a.date || ''))).map(d => String(d.customer?.[k] || '').trim()).find(v => k === 'email' ? /@/.test(v) : v.replace(/\D/g, '').length >= 9) || '';
  const [to, setTo] = useState(() => card.email || latest('email'));
  const phone = card.phone || latest('phone');
  const [busy, setBusy] = useState('');
  const inYr = (date) => yr === 'all' || String(date || '').startsWith(yr);
  const list = ds.filter(d => inYr(d.date)).sort((a, b) => (b.date || '').localeCompare(a.date || '') || String(b.number).localeCompare(String(a.number)));
  const orders = os.filter(o => inYr(d10(o.paidAt) || d10(o.createdIso) || d10(o.createdAt)));
  const own = (d) => d.series !== 'import';
  /* Every document can go: one issued here as its PDF; one from iCount as the link to iCount's copy, or, when
     there is none, as a PDF copy marked "העתק · המקור הופק ב-iCount" (the same copy the print button makes). */
  const canPick = () => true;
  const asCopy = (d) => !own(d) && !d.icountPdf;
  const pickable = list.filter(canPick);
  const allOn = pickable.length > 0 && pickable.every(d => sel.has(d.id));
  const tog = (id) => setSel(x => { const n = new Set(x); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const chosen = list.filter(d => sel.has(d.id));
  const mailOk = !!(cloud && server?.mail);
  const send = async () => {
    const addr = to.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(addr)) { flash('כתובת האימייל לא תקינה'); return; }
    const files = [], links = [];
    try {
      const mine = chosen.filter(d => own(d) || asCopy(d));
      for (let i = 0; i < mine.length; i++) {
        setBusy(`מכין PDF ${i + 1} / ${mine.length}…`);
        const d = mine[i];
        const copy = asCopy(d);
        const raw = await docPDF(book, d, copy || (d.printCount || 0) > 0, copy ? null : (server?.cert || { name: book.legalName || book.name }));
        files.push({ d, copy, pdf: b64(raw), filename: (copy ? 'copy-' : '') + pdfName(d), title: docTitle(d), size: raw.byteLength || raw.length || 0 });
      }
      chosen.filter(d => !own(d) && d.icountPdf).forEach(d => links.push(`${docTitle(d)} · ${heDate(d.date)} · ${fmt(d.total)}: ${d.icountPdf}`));
      /* A request to the server holds about 6 MB: big batches go as a few emails. */
      const parts = []; let cur = [], size = 0;
      files.forEach(f => { const n = f.pdf.length; if (cur.length && size + n > 4.5e6) { parts.push(cur); cur = []; size = 0; } cur.push(f); size += n; });
      if (cur.length || !parts.length) parts.push(cur);
      const biz = book.legalName || book.name, period = yr === 'all' ? '' : ` · ${yr}`;
      for (let i = 0; i < parts.length; i++) {
        setBusy(`שולח${parts.length > 1 ? ` (${i + 1} / ${parts.length})` : ''}…`);
        const p = parts[i];
        const lines = p.map(f => `• ${f.title} · ${heDate(f.d.date)} · ${fmt(f.d.total)}${f.copy ? ' (העתק; המקור הופק ב-iCount)' : ''}`).join('\n');
        const text = `שלום ${card.name},\n\nמצורפים המסמכים שלך אצלנו${period}:\n${lines}${i === 0 && links.length ? `\n\nמסמכים מ-iCount (קישור לכל אחד):\n${links.join('\n')}` : ''}\n\nתודה,\n${biz}`;
        await fnCall({ action: 'docs-mail', to: addr, replyTo: book.email || '', business: biz, businessEmail: book.email || '',
          subject: `המסמכים שלך${period} · ${biz}${parts.length > 1 ? ` (${i + 1}/${parts.length})` : ''}`, text,
          files: p.map(f => ({ pdf: f.pdf, filename: f.filename, title: f.title, ...(f.copy ? { nosign: true } : {}) })) });
      }
      for (const f of files) if (!f.copy) await onSentDoc?.(f.d, addr);
      flash(`נשלחו ${chosen.length} מסמכים ל-${addr}`); setSel(new Set());
    } catch (e) {
      flash(e.message === 'no-mail' ? 'שליחת מייל לא מוגדרת בשרת' : 'השליחה נכשלה · ' + (e.message || ''));
    }
    setBusy('');
  };
  /* WhatsApp: on a phone the PDFs themselves go through the share sheet; on a computer they are saved and
     WhatsApp opens with the list (and iCount's links), ready to drag the files in. */
  /* No mail on the server yet: the same email from the user's own mailbox — on a phone the PDFs go
     through the share sheet (Gmail among the choices); on a computer they are saved and an email opens
     to the customer with the list, ready to attach them. */
  const ownMail = async () => {
    const biz = book.legalName || book.name, period = yr === 'all' ? '' : ` · ${yr}`;
    const subject = `המסמכים שלך${period} · ${biz}`;
    const text = `שלום ${card.name},\n\nמצורפים המסמכים שלך אצלנו${period}:\n` + chosen.map(d => `• ${docTitle(d)} · ${heDate(d.date)} · ${fmt(d.total)}${!own(d) && d.icountPdf ? `: ${d.icountPdf}` : asCopy(d) ? ' (העתק)' : ''}`).join('\n') + `\n\nתודה,\n${biz}`;
    try {
      const files = [];
      for (const d of chosen.filter(d => own(d) || asCopy(d))) { setBusy(`מכין PDF ${files.length + 1}…`); const c = asCopy(d);
        files.push(new File([await docPDF(book, d, c || (d.printCount || 0) > 0, null)], (c ? 'copy-' : '') + pdfName(d), { type: 'application/pdf' })); }
      setBusy('');
      if (files.length && navigator.canShare?.({ files }) && matchMedia('(pointer:coarse)').matches) { await navigator.share({ files, title: subject, text }).catch(e => { if (e?.name !== 'AbortError') throw e; }); return; }
      for (const f of files) saveBytes(f.name, new Uint8Array(await f.arrayBuffer()), 'application/pdf');
      window.location.href = `mailto:${to.trim()}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(text + (files.length ? `\n\n(${files.length} קבצי PDF נשמרו בתיקיית ההורדות: לצרף אותם למייל)` : ''))}`;
    } catch (e) { flash('ההכנה נכשלה · ' + (e.message || '')); }
    setBusy('');
  };
  const whatsapp = async () => {
    const biz = book.legalName || book.name, period = yr === 'all' ? '' : ` · ${yr}`;
    const text = `שלום ${card.name},\nהמסמכים שלך אצלנו${period}:\n` + chosen.map(d => `• ${docTitle(d)} · ${heDate(d.date)} · ${fmt(d.total)}${!own(d) && d.icountPdf ? `: ${d.icountPdf}` : ''}`).join('\n') + `\n\nתודה,\n${biz}`;
    try {
      const files = [];
      for (const d of chosen.filter(d => own(d) || asCopy(d))) { setBusy(`מכין PDF ${files.length + 1}…`); const c = asCopy(d);
        files.push(new File([await docPDF(book, d, c || (d.printCount || 0) > 0, null)], (c ? 'copy-' : '') + pdfName(d), { type: 'application/pdf' })); }
      setBusy('');
      if (files.length && navigator.canShare?.({ files })) { await navigator.share({ files, text }).catch(e => { if (e?.name !== 'AbortError') throw e; }); return; }
      for (const f of files) saveBytes(f.name, new Uint8Array(await f.arrayBuffer()), 'application/pdf');
      const n = waPhone(phone);
      window.open(`https://wa.me/${n.length >= 11 ? n : ''}?text=${encodeURIComponent(text + (files.length ? '\n(הקבצים נשמרו במחשב: גרור אותם לשיחה)' : ''))}`, '_blank');
    } catch (e) { flash('השיתוף נכשל · ' + (e.message || '')); }
    setBusy('');
  };
  const download = async () => {
    for (const d of chosen.filter(d => own(d) || asCopy(d))) { setBusy('מכין PDF…'); try { saveBytes((asCopy(d) ? 'copy-' : '') + pdfName(d), await docPDF(book, d, true, null), 'application/pdf'); } catch { /* next */ } }
    chosen.filter(d => !own(d) && d.icountPdf).forEach(d => window.open(d.icountPdf, '_blank'));
    setBusy('');
  };
  return (
    <div className="cust-docs">
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
        {[String(y), String(y - 1), String(y - 2), 'all'].map(k => <button key={k} className={'mg-tab sm' + (yr === k ? ' on' : '')} onClick={() => { setYr(k); setSel(new Set()); }}>{k === 'all' ? 'הכול' : k}</button>)}
        {pickable.length > 0 && <button className="mg-btn ghost sm pick-all" style={{ marginInlineStart: 'auto' }} onClick={() => setSel(allOn ? new Set() : new Set(pickable.map(d => d.id)))}>{allOn ? '☐ נקה בחירה' : `☑ בחר הכול (${pickable.length})`}</button>}
      </div>
      <div className="mg-tblwrap" style={{ maxHeight: 300, overflow: 'auto' }}><table className="mg-tbl">
        <thead><tr><th style={{ width: 34 }}><input type="checkbox" className="sel-all" style={{ width: 'auto' }} checked={allOn} disabled={!pickable.length}
          onChange={() => setSel(allOn ? new Set() : new Set(pickable.map(d => d.id)))} title="בחר הכול" /></th><th>תאריך</th><th>מסמך</th><th>סה״כ</th><th>נשלח</th></tr></thead>
        <tbody>
          {list.map(d => <tr key={d.id} className={sel.has(d.id) ? 'sel' : ''} onClick={() => canPick(d) && tog(d.id)} style={{ cursor: canPick(d) ? 'pointer' : 'default' }}>
            <td><input type="checkbox" style={{ width: 'auto' }} checked={sel.has(d.id)} readOnly title={asCopy(d) ? 'יישלח כעותק PDF (המקור הופק ב-iCount)' : ''} /></td>
            <td>{heDate(d.date)}</td><td>{docTitle(d)}{d.cancelled ? ' · בוטל' : ''}</td><td>{fmt(d.type === '330' ? -d.total : d.total)}</td>
            <td style={{ fontSize: 12.5, color: 'var(--green)' }}>{d.sentAt ? `✓ ${heDate(d10(d.sentAt))}` : ''}</td></tr>)}
          {orders.map(o => <tr key={'o' + o.id} style={{ color: 'var(--muted)' }}><td></td><td>{heDate(d10(o.paidAt) || d10(o.createdIso) || d10(o.createdAt))}</td>
            <td>הזמנה בחנות {o.code || o.id} · {isPaidOrder(o) ? 'שולמה' : 'לא שולמה'}</td><td>{fmt(Number(o.total) || 0)}</td><td></td></tr>)}
          {!list.length && !orders.length && <tr><td colSpan={5}><div className="mg-empty">אין מסמכים ב{yr === 'all' ? 'כרטיס' : '-' + yr}.</div></td></tr>}
        </tbody></table></div>
      {!ro && <div className="docs-send" style={{ display: 'flex', gap: 8, alignItems: 'end', flexWrap: 'wrap', marginTop: 10 }}>
        <div style={{ flex: '1 1 220px' }}><Field label={to && !card.email ? 'שליחה לאימייל (נמצא במסמכים שלו)' : 'שליחה לאימייל'}><input dir="ltr" value={to} onChange={e => setTo(e.target.value)} placeholder="name@example.com" /></Field></div>
        <button className="mg-btn send-docs" disabled={!chosen.length || !!busy} onClick={mailOk ? send : ownMail}>{busy || `✉ שלח ${chosen.length || ''} מסמכים${mailOk ? '' : ' מהמייל שלי'}`}</button>
        <button className="mg-btn ghost send-wa" disabled={!chosen.length || !!busy} onClick={whatsapp}>💬 וואטסאפ</button>
        <button className="mg-btn ghost" disabled={!chosen.length || !!busy} onClick={download}>⬇ PDF</button>
      </div>}
      {!mailOk && <div className="mg-hint" style={{ marginTop: 6 }}>עד שמגדירים מייל יוצא (⚙️ הגדרות ← ✉ מייל יוצא), השליחה פותחת מייל מהתיבה שלך עם הקבצים מוכנים לצירוף. אחרי ההגדרה הם יישלחו ישירות, מצורפים.</div>}
    </div>
  );
}

/* The customer's statement inside their card: a year in one tap, and sent the
   same moment by WhatsApp, email or as a PDF. */
export function CustStatement({ card, docs, book, onFull }) {
  const y = Number(todayIso().slice(0, 4));
  const [yr, setYr] = useState(String(y));
  const from = yr === 'all' ? '0000-00-00' : `${yr}-01-01`, to = yr === 'all' ? todayIso() : `${yr}-12-31`;
  const view = useMemo(() => withBalance(customerMoves(book, docs, card, false), from, to), [book, docs, card, from, to]);
  const sub = yr === 'all' ? `עד ${heDate(to)}` : `${heDate(from)} עד ${heDate(to)}`;
  const wa = () => { const n = waPhone(card.phone); window.open(`https://wa.me/${n.length >= 11 ? n : ''}?text=${encodeURIComponent(ledgerMsg(book, card, view, to))}`, '_blank'); };
  const mail = () => { window.location.href = `mailto:${card.email || ''}?subject=${encodeURIComponent('כרטסת · ' + (book.legalName || book.name))}&body=${encodeURIComponent(ledgerMsg(book, card, view, to))}`; };
  const pdf = () => printHTML(ledgerHTML(book, `כרטסת לקוח · ${card.name}`, sub,
    [{ t: 'תאריך' }, { t: 'אסמכתא' }, { t: 'פרטים' }, { t: 'חובה', n: 1 }, { t: 'זכות', n: 1 }, { t: 'יתרה', n: 1 }],
    [['', '', 'יתרת פתיחה', '', '', balText(view.open)], ...view.rows.map(r => [heDate(r.date), r.ref, r.desc, r.dr ? fmt(r.dr) : '', r.cr ? fmt(r.cr) : '', balText(r.bal)])],
    ['', '', 'סה״כ לתקופה', fmt(view.dr), fmt(view.cr), balText(view.close)]));
  return (
    <div className="cust-stmt">
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
        {[String(y), String(y - 1), String(y - 2), 'all'].map(k => <button key={k} className={'mg-tab sm' + (yr === k ? ' on' : '')} onClick={() => setYr(k)}>{k === 'all' ? 'הכול' : k}</button>)}
      </div>
      <div className="mg-tblwrap" style={{ maxHeight: 260, overflow: 'auto' }}><table className="mg-tbl">
        <thead><tr><th>תאריך</th><th>מסמך</th><th>חובה</th><th>זכות</th><th>יתרה</th></tr></thead>
        <tbody>
          {Math.abs(view.open) > 0.005 && <tr><td></td><td>יתרת פתיחה</td><td></td><td></td><td>{balText(view.open)}</td></tr>}
          {view.rows.map((r, i) => <tr key={i}><td>{heDate(r.date)}</td><td>{r.ref}</td><td>{r.dr ? fmt(r.dr) : ''}</td><td>{r.cr ? fmt(r.cr) : ''}</td><td>{balText(r.bal)}</td></tr>)}
          {!view.rows.length && <tr><td colSpan={5}><div className="mg-empty">אין תנועות ב{yr === 'all' ? 'כרטסת' : '-' + yr}.</div></td></tr>}
        </tbody></table></div>
      <div style={{ margin: '10px 0', fontWeight: 700 }}>יתרה לסוף התקופה: {balText(view.close)}</div>
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <button className="mg-btn stmt-wa" disabled={!view.rows.length} onClick={wa}>💬 שלח בוואטסאפ</button>
        <button className="mg-btn ghost" disabled={!view.rows.length} onClick={mail}>✉ שלח במייל</button>
        <button className="mg-btn ghost" disabled={!view.rows.length} onClick={pdf}>🖨 PDF</button>
        {onFull && <button className="mg-linkish" onClick={onFull}>לכרטסת המלאה</button>}
      </div>
    </div>
  );
}

/* Sending customers to the store: chosen one by one, with the reason spelled
   out — the store's customer list is also its mailing list. */
export function PushToStore({ book, customers, picked, setPicked, flash, onDone, onClose }) {
  const [busy, setBusy] = useState(false);
  const [prog, setProg] = useState('');
  const [ok, setOk] = useState(false);
  const chosen = customers.filter(c => picked[c.id]);
  const all = chosen.length === customers.length;
  const run = async () => {
    setBusy(true);
    const done = []; let failed = 0;
    for (let i = 0; i < chosen.length; i++) {
      try { done.push({ c: chosen[i], id: await withTimeout(storeAddCustomer(book.tenant, chosen[i]), 15000) }); }
      catch { failed++; }
      setProg(`${i + 1} / ${chosen.length}`);
    }
    setBusy(false);
    flash(`נוספו לחנות ${done.length} לקוחות${failed ? ` · ${failed} נכשלו` : ''}`);
    await onDone(done);
  };
  return (
    <Box title={`שליחת לקוחות לחנות ${book.tenant}`} onClose={onClose} wide
         footer={<><button className="mg-btn" disabled={busy || !chosen.length || !ok} onClick={run}>{busy ? `שולח… ${prog}` : `שלח ${chosen.length} לחנות`}</button>
                   <button className="mg-btn ghost" onClick={onClose}>ביטול</button></>}>
      <div className="mg-note warn" style={{ marginBottom: 12 }}>
        <b>רשימת הלקוחות של החנות היא גם רשימת הדיוור שלה.</b> לקוח שנשלח לשם יכול לקבל קמפיינים בוואטסאפ או במייל.
        שלח רק לקוחות שהסכימו לקבל דיוור. מי שביקש להסיר את עצמו נשאר מחוץ לקמפיינים גם אחרי השליחה.
      </div>
      <div style={{ display: 'flex', gap: 10, marginBottom: 8 }}>
        <button className="mg-btn ghost sm" onClick={() => setPicked(Object.fromEntries(customers.map(c => [c.id, !all])))}>{all ? 'נקה הכול' : 'סמן הכול'}</button>
        <span style={{ fontSize: 14, alignSelf: 'center' }}>{chosen.length} מתוך {customers.length} מסומנים</span>
      </div>
      <div className="mg-tblwrap" style={{ maxHeight: 320, overflowY: 'auto' }}><table className="mg-tbl">
        <thead><tr><th></th><th>שם</th><th>טלפון</th><th>אימייל</th><th>מקור</th></tr></thead>
        <tbody>{customers.map(c => (
          <tr key={c.id}><td><input type="checkbox" style={{ width: 'auto' }} checked={!!picked[c.id]} onChange={e => setPicked(p => ({ ...p, [c.id]: e.target.checked }))} /></td>
            <td>{c.name}</td><td dir="ltr" style={{ textAlign: 'right' }}>{c.phone || '—'}</td><td>{c.email || '—'}</td>
            <td>{(c.sources || []).map(s => SRC_LABEL[s] || s).join(', ')}</td></tr>))}
        </tbody></table></div>
      <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', marginTop: 12, fontSize: 14 }}>
        <input type="checkbox" style={{ width: 'auto', marginTop: 3 }} checked={ok} onChange={e => setOk(e.target.checked)} />
        <span>הלקוחות שסימנתי הסכימו לקבל ממני דיוור.</span></label>
      <div className="mg-note" style={{ marginTop: 10 }}>נוצרים בחנות רק לקוחות חדשים. לקוח שכבר קיים שם לא משתנה. בחנות הם מסומנים "נוסף מ-Tizon Finance".</div>
    </Box>
  );
}

export function CustomerForm({ rec, onSave, onClose }) {
  const [f, setF] = useState(() => ({ id: uid('cust'), ...Object.fromEntries(CUST_FIELDS.map(k => [k, ''])), sources: ['manual'], ...rec }));
  const set = (k, v) => setF(p => ({ ...p, [k]: v }));
  return (
    <Box title={rec.id ? 'עריכת לקוח' : 'לקוח חדש'} onClose={onClose} wide
         footer={<><button className="mg-btn" disabled={!String(f.name).trim()} onClick={() => onSave({ ...f, name: String(f.name).trim() })}>שמור</button>
                   <button className="mg-btn ghost" onClick={onClose}>ביטול</button></>}>
      <div style={grid}>
        {CUST_FIELDS.map(k => (
          <Field key={k} label={CUST_LABELS[k]}>
            <input dir={['taxId', 'phone', 'email', 'zip'].includes(k) ? 'ltr' : undefined} value={f[k] || ''} onChange={e => set(k, e.target.value)} /></Field>
        ))}
      </div>
    </Box>
  );
}

/* ============================================================ iCount, live */
/* iCount's documents read directly (API v3, through the server, which keeps
   the token). They are stored exactly like the unified-format import — the
   same ids — so the two never double each other. Month by month, so a busy
   year stays within what one request may return. */
export function monthsBetween(from, to) {
  const out = []; let d = new Date(from.slice(0, 7) + '-01T00:00:00Z');
  const end = new Date(to + 'T00:00:00Z');
  while (d <= end) {
    const a = d.toISOString().slice(0, 10); const n = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
    const b = new Date(n - 864e5).toISOString().slice(0, 10);
    out.push([a < from ? from : a, b > to ? to : b]); d = n;
  }
  return out;
}

export async function icountPull(book, from, to, onStep) {
  const all = []; let raw = null, skipped = 0;
  for (const [a, b] of monthsBetween(from, to)) {
    const r = await fnCall({ action: 'icount-docs', book: book.id, from: a, to: b });
    (r.docs || []).forEach(h => all.push(clean({ ...importedDoc(h, 'icount-api'), icountPdf: h.pdf || '' })));
    raw = raw || r.raw; skipped += r.skipped || 0; onStep?.(a.slice(0, 7));
  }
  return { docs: all, raw, skipped };
}

export async function icountSave(cols, data, docs, bookId) {
  const have = new Set((data.documents || []).map(d => d.id));
  const fresh = docs.filter(d => !have.has(d.id));
  const n = fresh.length ? await archiveAdd(bookId, data, fresh) : 0;
  const cp = planCustomers(data.customers || [], fresh.map(d => d.customer || {}), 'icount');
  if (cp.add.length + cp.upd.length) await saveCustomers(cols.customers, [...cp.add, ...cp.upd]);
  return { n, customers: cp.add.length };
}

export function ICountLive({ book, data, cols, flash, onDone, onLog, server }) {
  const [st, setSt] = useState(null);
  const [token, setToken] = useState('');
  const y = new Date().getFullYear();
  const [from, setFrom] = useState(`${y}-01-01`);
  const [to, setTo] = useState(todayIso());
  const [busy, setBusy] = useState('');
  const [res, setRes] = useState(null);
  const [auto, setAuto] = useState(book.icountAuto !== false);
  const [night, setNight] = useState(book.icountNightly !== false);
  const [err, setErr] = useState('');
  const load = () => fnCall({ action: 'icount-status', book: book.id }).then(setSt).catch(() => setSt({ linked: false }));
  useEffect(() => { if (cloud && server) load(); }, [book.id, !!server]);
  if (!cloud || !server) return null;
  const link = async (unlink) => {
    setBusy('link');
    try { const r = await fnCall({ action: 'icount-link', book: book.id, token, unlink }); setToken(''); load(); setErr('');
          flash(unlink ? 'החיבור ל-iCount נותק' : r.warning ? 'המפתח נשמר, אבל iCount החזיר הודעה: ' + r.warning : `מחובר ל-iCount · ${r.recent} מסמכים בחודש האחרון`);
          if (r.warning) setErr('iCount: ' + r.warning); }
    catch (e) {
      const m = e.message || '';
      setErr(m === 'setup-role' ? 'השרת עוד לא יודע מי בעלי העסק: צריך להגדיר ב-Netlify את ALLOWED_EMAILS עם האימייל שלך, או להעלות מפתח שירות (הגדרות ← דפי סליקה).'
        : m === 'owners only' ? 'השרת לא זיהה אותך כבעל העסק הזה. פרטים לבדיקה: ' + JSON.stringify(e.body?.detail || {})
        : /BOOKS_PROJECT_ID/.test(m) ? 'השרת עדיין בגרסה ישנה. חכה לסיום הבנייה ב-Netlify ונסה שוב.'
        : /^HTTP 404/.test(m) ? 'השרת עדיין לא עודכן לגרסה הזו. חכה לסיום הבנייה ב-Netlify ונסה שוב.'
        : /auth|token|401|403|login|unauthori|invalid/i.test(m) ? 'iCount לא קיבל את המפתח (' + m + '). בדוק שהעתקת את כל ה-API Token, ושהוא פעיל ב-iCount.'
        : 'החיבור נכשל: ' + m);
    }
    setBusy('');
  };
  const pull = async () => {
    setBusy('pull'); setRes(null);
    try {
      const r = await icountPull(book, from, to, (m) => setBusy('pull:' + m));
      const have = new Set((data.documents || []).map(d => d.id));
      const byType = {}; r.docs.forEach(d => { const t = byType[d.type] = byType[d.type] || { n: 0, total: 0 }; t.n++; t.total += d.total; });
      setRes({ ...r, byType, fresh: r.docs.filter(d => !have.has(d.id)) });
    } catch (e) { setErr('המשיכה מ-iCount נכשלה: ' + e.message + (e.body?.detail ? ' · פרטים לבדיקה: ' + JSON.stringify(e.body.detail) : '')); }
    setBusy('');
  };
  const save = async () => {
    setBusy('save');
    const r = await icountSave(cols, data, res.fresh, book.id);
    await onLog({ action: 'import-icount', title: `iCount (חיבור ישיר): ${r.n} מסמכים, ${r.customers} לקוחות חדשים`, series: 'test' });
    setBusy(''); setRes(null); flash(`נשמרו ${r.n} מסמכים מ-iCount`); onDone();
  };
  const setAutoSync = async (v) => {
    setAuto(v);
    try { await DB.patch('books', book.id, { icountAuto: v }); flash(v ? 'בכל פתיחה של העסק המסמכים האחרונים מ-iCount ייכנסו מיד' : 'המשיכה בפתיחה כובתה (המשיכה המתוזמנת נשארת)'); } catch { flash('השמירה נכשלה'); }
  };
  const setNightly = async (v) => {
    setNight(v);
    try { await DB.patch('books', book.id, { icountNightly: v }); flash(v ? `המסמכים החדשים מ-iCount ייכנסו לבד ב-${pullTimes(book).join(' וב-')}, גם כשהתוכנה סגורה` : 'המשיכה האוטומטית כובתה'); } catch { flash('השמירה נכשלה'); }
  };
  const nt = book.icountNight;
  /* Up to two times a day, set by the owner; 21:30 until they choose. */
  const [times, setTimes] = useState(() => { const t = pullTimes(book); return [t[0] || '', t[1] || '']; });
  const saveTimes = async () => {
    const t = [...new Set(times.map(x => x.trim()).filter(Boolean))].sort();
    try { await DB.patch('books', book.id, { icountTimes: t }); book.icountTimes = t; flash(t.length ? `נשמר: משיכה מ-iCount ב-${t.join(' וב-')}` : 'נשמר: משיכה ב-21:30'); } catch { flash('השמירה נכשלה'); }
  };
  const timesChanged = JSON.stringify([...new Set(times.filter(Boolean))].sort()) !== JSON.stringify(pullTimes(book));
  return (
    <div data-tour="imp-icount-live" className="mg-card" style={{ marginBottom: 16 }}>
      <h3 style={{ marginTop: 0 }}>חיבור ישיר ל-iCount {st?.linked && <span className="mg-chip ok">מחובר</span>}</h3>
      {!st ? <div className="mg-empty">בודק…</div> : !st.linked ? <>
        <p style={{ marginTop: 0, fontSize: 14 }}>המסמכים של iCount נכנסים לכאן בלי לייצא קבצים: מה שכבר הופק, ומעכשיו גם כל מסמך חדש. קריאה בלבד; ב-iCount לא משתנה דבר.</p>
        <ol style={{ fontSize: 14, lineHeight: 1.8, paddingInlineStart: 18, marginTop: 0 }}>
          <li>ב-iCount: אזור אישי ← הגדרות ← <b>API</b> ← יצירת API Token חדש.</li>
          <li>מעתיקים את המפתח (מתחיל ב-<span dir="ltr">API3</span>) ומדביקים כאן. הוא נשמר רק בשרת.</li>
        </ol>
        <div style={row}>
          <Field label="API Token של iCount"><input dir="ltr" type="text" name="icount-api-token" autoComplete="off" spellCheck={false} style={{ WebkitTextSecurity: 'disc' }} value={token} onChange={e => setToken(e.target.value)} placeholder="API3E8-…" /></Field>
          <button className="mg-btn" disabled={busy === 'link' || token.trim().length < 10} onClick={() => link(false)}>{busy === 'link' ? 'בודק…' : 'חבר'}</button>
        </div>
        {err && <div className="mg-note bad" style={{ marginTop: 10 }}>{err}</div>}
      </> : <>
        <div style={row}>
          <Field label="מתאריך"><input type="date" value={from} onChange={e => e.target.value && setFrom(e.target.value)} /></Field>
          <Field label="עד תאריך"><input type="date" value={to} onChange={e => e.target.value && setTo(e.target.value)} /></Field>
          <button className="mg-btn" disabled={!!busy} onClick={pull}>{busy.startsWith('pull') ? `מושך… ${busy.slice(5)}` : '⬇ משוך מסמכים'}</button>
        </div>
        <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 14, marginTop: 10 }}>
          <input type="checkbox" style={{ width: 'auto' }} checked={auto} onChange={e => setAutoSync(e.target.checked)} />גם כשפותחים את העסק: המסמכים האחרונים נמשכים מיד (לכל היותר פעם ב-20 דקות)</label>
        <label style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 14, marginTop: 6 }}>
          <input type="checkbox" className="ic-night" style={{ width: 'auto' }} checked={night} onChange={e => setNightly(e.target.checked)} />🌙 משיכה אוטומטית בשרת, גם כשהתוכנה סגורה</label>
        {night && <div className="ic-times" style={{ display: 'flex', gap: 8, alignItems: 'end', flexWrap: 'wrap', marginTop: 8, marginInlineStart: 24 }}>
          <Field label="מועד ראשון"><input type="time" step={900} value={times[0]} onChange={e => setTimes(t => [e.target.value, t[1]])} /></Field>
          <Field label="מועד שני (לא חובה)"><input type="time" step={900} value={times[1]} onChange={e => setTimes(t => [t[0], e.target.value])} /></Field>
          {times[1] && <button className="mg-linkish" onClick={() => setTimes(t => [t[0], ''])}>בלי מועד שני</button>}
          <button className="mg-btn sm ic-times-save" disabled={!timesChanged || !times.some(Boolean)} onClick={saveTimes}>שמור מועדים</button>
          <div className="mg-hint" style={{ flexBasis: '100%', fontSize: 12.5 }}>שעון ישראל. המשיכה רצה עד רבע שעה אחרי המועד, ומושכת את המסמכים של 7 הימים האחרונים.</div>
        </div>}
        {night && nt?.at && <div className="mg-hint" style={{ fontSize: 13, marginTop: 4 }}>{nt.err ? `המשיכה האוטומטית האחרונה (${new Date(nt.at).toLocaleString('he-IL')}) נכשלה: ${nt.err}` : `משיכה אוטומטית אחרונה: ${new Date(nt.at).toLocaleString('he-IL')} · ${nt.n ? `נכנסו ${nt.n} מסמכים חדשים` : 'לא היו מסמכים חדשים'}`}</div>}
        {err && <div className="mg-note bad" style={{ marginTop: 10 }}>{err}</div>}
        {res && <div style={{ marginTop: 12 }}>
          <div className="mg-note">
            נמצאו <b>{res.docs.length}</b> מסמכים · <b>{res.fresh.length}</b> חדשים (השאר כבר כאן){res.skipped ? ` · ${res.skipped} שאינם מסמכי מס (הצעות, הזמנות) דולגו` : ''}.
            <div style={{ marginTop: 4 }}>{Object.entries(res.byType).map(([t, v]) => <span key={t} className="mg-chip" style={{ marginInlineEnd: 6 }}>{DOC_TYPES[t]?.label}: {v.n} · {fmt(v.total)}</span>)}</div>
          </div>
          {res.docs[0] && <details style={{ marginTop: 8, fontSize: 13 }}><summary>בדיקה: המסמך הראשון כפי שנקלט, מול מה ש-iCount שלח</summary>
            <div style={{ ...grid, marginTop: 8 }}>
              <pre dir="ltr" style={{ whiteSpace: 'pre-wrap', background: 'var(--soft)', padding: 8, borderRadius: 8, maxHeight: 240, overflow: 'auto' }}>{JSON.stringify({ type: res.docs[0].type, number: res.docs[0].number, date: res.docs[0].date, customer: res.docs[0].customer?.name, net: res.docs[0].net, vat: res.docs[0].vat, total: res.docs[0].total, lines: res.docs[0].lines, payments: res.docs[0].payments }, null, 1)}</pre>
              <pre dir="ltr" style={{ whiteSpace: 'pre-wrap', background: '#f6f6f6', padding: 8, borderRadius: 8, maxHeight: 240, overflow: 'auto' }}>{JSON.stringify(res.raw, null, 1)}</pre>
            </div></details>}
          <div style={{ ...row, marginTop: 10 }}>
            <button className="mg-btn" disabled={busy === 'save' || !res.fresh.length} onClick={save}>{busy === 'save' ? 'שומר…' : `שמור ${res.fresh.length} מסמכים חדשים`}</button>
          </div>
        </div>}
        <div style={{ marginTop: 12 }}><button className="mg-btn ghost sm" onClick={() => { if (window.confirm('לנתק את החיבור ל-iCount? המסמכים שכבר נקלטו נשארים.')) link(true); }}>נתק</button></div>
      </>}
    </div>
  );
}

export function dupGroups(books, email) {
  const mine = books.filter(b => roleOf(b, email) === 'owner');
  const g = {};
  mine.forEach(b => { (g[bookKey(b)] = g[bookKey(b)] || []).push(b); });
  return Object.values(g).filter(x => x.length > 1);
}

export async function mergeBooks(keep, drop, onStep) {
  const dataK = await loadBook(keep), dataD = await loadBook(drop);
  /* Nothing is deleted unless both were read in full and every copy was written. */
  const bad = [...(dataK.errors || []), ...(dataD.errors || [])];
  if (bad.length) throw new Error('לא הצלחתי לקרוא את כל הנתונים (' + [...new Set(bad)].join(', ') + '). לא נמחק דבר; נסה שוב.');
  let n = 0, failed = 0;
  const put = async (c, r) => { const { id, ...rest } = r; try { await withTimeout(bookCol(keep.id, c).put(id, clean(rest)), 15000); n++; } catch { failed++; } };
  for (const c of ['incomes', 'expenses', 'suppliers', 'banktx']) {
    const have = new Set((dataK[c] || []).map(x => x.id));
    for (const r of dataD[c] || []) if (!have.has(r.id)) await put(c, r);
    onStep?.(c);
  }
  const cp = planCustomers(dataK.customers || [], dataD.customers || [], 'manual');
  for (const r of [...cp.add, ...cp.upd]) await put('customers', r);
  const ip = planItems(dataK.items || [], dataD.items || [], false);
  for (const r of [...ip.add, ...ip.upd]) await put('items', r);
  const haveImp = new Set((dataK.documents || []).filter(d => d.series === 'import').map(d => d.type + ':' + d.number));
  const moreImp = (dataD.documents || []).filter(d => d.series === 'import' && !haveImp.has(d.type + ':' + d.number));
  if (moreImp.length) n += await archiveAdd(keep.id, dataK, moreImp);
  if (failed) throw new Error(`${failed} רשומות לא הועתקו. העסק הכפול לא נמחק; נסה שוב.`);
  /* The duplicate goes: whatever the rules let go (test and imported documents, test counters and log), then the business itself. */
  for (const c of COLS) for (const r of dataD[c] || []) await bookCol(drop.id, c).del(r.id).catch(() => {});
  await delBook(drop.id);
  return n;
}

export function DupCard({ books, user, flash, onDone }) {
  const groups = dupGroups(books, user.email);
  const [info, setInfo] = useState({});
  const [busy, setBusy] = useState('');
  useEffect(() => {
    groups.flat().forEach(b => loadBook(b).then(d => setInfo(x => ({ ...x, [b.id]: { err: (d.errors || []).length > 0,
      live: (d.documents || []).filter(z => z.series === 'live').length, docs: (d.documents || []).length,
      recs: ['incomes', 'expenses', 'suppliers', 'banktx', 'customers', 'items'].reduce((a, c) => a + (d[c] || []).length, 0) } }))).catch(() => {}));
  }, [groups.flat().map(b => b.id).join()]);
  if (!groups.length) return null;
  const merge = async (g) => {
    const st = g.map(b => ({ b, i: info[b.id] || { live: 0, docs: 0, recs: 0 } }));
    const taxes = [...new Set(g.map(b => digitsOf(b.taxId)).filter(Boolean))];
    if (taxes.length > 1) { flash('לעסקים האלה מספרי עוסק שונים, ולכן הם לא כפולים. אם אחד מיותר, מוחקים אותו בכפתור "מחק" לידו.'); return; }
    const withLive = st.filter(x => x.i.live > 0);
    if (withLive.length > 1) { flash('בשני העסקים יש מסמכים אמיתיים. אי אפשר למזג אותם אוטומטית; כדאי לשנות לאחד מהם את השם.'); return; }
    const keep = (withLive[0] || [...st].sort((a, z) => (z.i.docs + z.i.recs) - (a.i.docs + a.i.recs))[0]).b;
    const drops = g.filter(b => b.id !== keep.id);
    if (!window.confirm(`למזג ${g.length} עסקים בשם "${keep.name}" לעסק אחד? הנתונים של ${drops.length === 1 ? 'הכפול' : 'הכפולים'} יועתקו אליו, ${drops.length === 1 ? 'והכפול יימחק' : 'והכפולים יימחקו'}.`)) return;
    setBusy(keep.id);
    try { let n = 0; for (const d of drops) n += await mergeBooks(keep, d); flash(`המיזוג הושלם: ${n} רשומות הועתקו ל"${keep.name}"`); onDone(keep.id); }
    catch (e) { flash('המיזוג נכשל · ' + (e?.code || e?.message || '')); }
    setBusy('');
  };
  /* An empty copy simply goes. */
  const del = async (b) => {
    if (!window.confirm(`למחוק את העותק הריק של "${b.name}"? אין בו מסמכים או רשומות.`)) return;
    setBusy(b.id);
    try { const d = await loadBook(b);
          if ((d.errors || []).length || (d.documents || []).length || ['incomes', 'expenses', 'suppliers', 'banktx', 'customers', 'items'].some(c => (d[c] || []).length)) throw new Error('העותק לא ריק או לא נקרא במלואו; לא נמחק');
          for (const c of COLS) for (const r of d[c] || []) await bookCol(b.id, c).del(r.id).catch(() => {});
          await delBook(b.id); flash('העותק הריק נמחק'); onDone(); }
    catch (e) { flash('המחיקה נכשלה · ' + (e?.code || e?.message || '')); }
    setBusy('');
  };
  return (
    <div className="mg-note warn" style={{ marginBottom: 14 }}>
      <b>נמצאו עסקים כפולים.</b> כנראה נוצרו פעם במכשיר ופעם בענן. מיזוג משאיר עסק אחד עם כל הנתונים.
      {groups.map(g => (
        <div key={g[0].id} style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', marginTop: 8 }}>
          <b>{g[0].name}</b> ×{g.length}
          <span style={{ fontSize: 13, color: 'var(--muted)' }}>{g.map(b => info[b.id] ? `${info[b.id].docs} מסמכים · ${info[b.id].recs} רשומות` : '…').join(' | ')}</span>
          <button className="mg-btn sm" disabled={!!busy || g.some(b => !info[b.id])} onClick={() => merge(g)}>{busy ? 'ממזג…' : 'מזג לעסק אחד'}</button>
          {g.filter(b => info[b.id] && !info[b.id].err && !info[b.id].docs && !info[b.id].recs).slice(0, g.length - 1).map((b, k) => (
            <button key={b.id} className="mg-btn ghost sm" disabled={!!busy} onClick={() => del(b)}>🗑 מחק את הריק{g.filter(x => info[x.id] && !info[x.id].docs && !info[x.id].recs).length > 1 ? ` (${k + 1})` : ''}</button>))}
        </div>))}
    </div>
  );
}
