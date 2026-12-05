/* Tizon Finance · bank (split from App.jsx; see core.jsx for what is shared) */
import React, { useState, useMemo } from 'react';
import { remindCfg, agingOf, agingTotals, remindPlan, reminderText, waLink, monthHe, standingText } from '../netlify/collect-core.mjs';
import { Box, DB, Field, addDaysIso, clean, cloud, d10, dbErr, docTitle, downloadCSV, fmt, fnCall, grid, heDate, num, openLater, parseBankCSV, payProvider, r2, row, sendTo, splitLine, thisMonth, todayIso, uid } from '../core.jsx';
import { printHTML } from './docs.jsx';
import { ledgerHTML } from './ledgers.jsx';

export function CollectTab({ book, data, save, remove, patch, flash, payOk, ro, onLedger, onPayCreated }) {
  const today = todayIso();
  const [withTest, setWithTest] = useState(false);
  const [cfg, setCfg] = useState(() => remindCfg(book));
  const [openRow, setOpenRow] = useState('');
  const [busy, setBusy] = useState('');
  const [show, setShow] = useState('all');
  const docs = data.documents || [];
  const rows = useMemo(() => agingOf(docs, { today, withTest, exempt: book.dealerType === 'exempt' }), [docs, withTest, book.dealerType, today]);
  const tot = agingTotals(rows);
  const log = useMemo(() => Object.fromEntries((data.remind || []).map(x => [x.key, x])), [data.remind]);
  const plan = useMemo(() => remindPlan(rows, cfg, log, today), [rows, cfg, log, today]);
  const pending = (data.remind || []).filter(x => x.pending && rows.some(r => r.key === x.key));
  const prov = payProvider(payOk);
  const saveCfg = async (p) => {
    const n = { ...cfg, ...p }; setCfg(n);
    try { await DB.patch('books', book.id, { remind: clean(n) }); book.remind = n; } catch (e) { flash('השמירה נכשלה · ' + dbErr(e)); }
  };
  const logId = (k) => k.replace(/[^\w@.:-]/g, '_').slice(0, 140);
  const markSent = async (r, extra = {}) => {
    const L = log[r.key] || {};
    await save('remind', { ...L, id: logId(r.key), key: r.key, name: r.customer.name, phone: r.customer.phone || '', email: r.customer.email || '',
      n: (L.n || 0) + 1, last: today, pending: false, due: r.due ?? r.bal, at: new Date().toISOString(), ...extra,
      hist: [...(L.hist || []).slice(-9), { at: new Date().toISOString(), due: r.due ?? r.bal, by: extra.by || 'app' }] });
  };
  /* A payment link for the whole debt: paying it issues a receipt for these invoices. */
  const debtLink = async (r) => {
    if (!prov || !cfg.payLink || !cloud) return null;
    const items = r.items?.length ? r.items : r.open, due = r2(items.reduce((a, x) => a + x.left, 0));
    const L = log[r.key] || {};
    if (L.link && L.payId && Math.abs((L.due || 0) - due) < 0.01 && (data.payreqs || []).some(p => p.id === L.payId && p.status === 'open')) return L.link;
    const res = await fnCall({ action: 'pay-create', book: book.id, provider: prov, customer: r.customer, incl: true, maxPayments: 1, debt: true, origin: 'remind',
      debtRefs: items.map(x => ({ id: x.id, title: x.title, amount: x.left })), title: `תשלום חוב · ${r.customer.name}`,
      lines: [{ desc: ('תשלום חוב: ' + items.map(x => x.title).join(', ')).slice(0, 190), qty: 1, price: due }] });
    onPayCreated?.(res.payreq, r.customer);
    return { link: res.link, payId: res.id };
  };
  const remindWA = async (r) => {
    if (!r.customer.phone) { flash('אין טלפון ללקוח הזה'); return; }
    const w = openLater(); setBusy(r.key);
    try {
      const L = await debtLink(r).catch(e => { flash('קישור תשלום לא נוצר · ' + e.message); return null; });
      const link = typeof L === 'string' ? L : L?.link || '';
      const rr = { ...r, items: r.items?.length ? r.items : r.open, due: r.due ?? r.bal };
      const msg = reminderText(book, rr, link, (log[r.key]?.n) || 0);
      sendTo(w, waLink(r.customer.phone, msg.text));
      await markSent(rr, { by: 'whatsapp', ...(L && typeof L === 'object' ? { link: L.link, payId: L.payId } : {}) });
    } catch (e) { w?.close?.(); flash('לא נשלח · ' + e.message); }
    setBusy('');
  };
  const remindMail = async (r) => {
    if (!r.customer.email) { flash('אין אימייל ללקוח הזה'); return; }
    setBusy(r.key);
    try {
      const L = await debtLink(r).catch(() => null);
      const link = typeof L === 'string' ? L : L?.link || '';
      const rr = { ...r, items: r.items?.length ? r.items : r.open, due: r.due ?? r.bal };
      const msg = reminderText(book, rr, link, (log[r.key]?.n) || 0);
      window.location.href = `mailto:${encodeURIComponent(r.customer.email)}?subject=${encodeURIComponent(msg.subject)}&body=${encodeURIComponent(msg.text)}`;
      await markSent(rr, { by: 'mail', ...(L && typeof L === 'object' ? { link: L.link, payId: L.payId } : {}) });
    } catch (e) { flash('לא נשלח · ' + e.message); }
    setBusy('');
  };
  const skipSet = new Set(cfg.skip || []);
  const toggleSkip = (k) => saveCfg({ skip: skipSet.has(k) ? [...skipSet].filter(x => x !== k) : [...skipSet, k] });
  const willSend = plan.filter(r => r.send);
  const list = plan.filter(r => show === 'all' || (show === 'b60' ? r.age > 60 : show === 'send' ? r.send : true));
  const exportCSV = () => downloadCSV(`aging-${book.name}-${today}.csv`, [['לקוח', 'טלפון', 'אימייל', 'סה״כ', 'עד 30 יום', '31 עד 60', '61 עד 90', 'מעל 90', 'החוב הישן ביותר', 'תזכורות'],
    ...rows.map(r => [r.customer.name, r.customer.phone || '', r.customer.email || '', r.bal, r.b0, r.b30, r.b60, r.b90, heDate(r.oldest), (log[r.key]?.n || 0)])]);
  const printAging = () => printHTML(ledgerHTML(book, `דוח גיול חובות · ${book.name}`, `נכון ל-${heDate(today)}`,
    [{ t: 'לקוח' }, { t: 'סה״כ', n: 1 }, { t: 'עד 30 יום', n: 1 }, { t: '31 עד 60', n: 1 }, { t: '61 עד 90', n: 1 }, { t: 'מעל 90', n: 1 }, { t: 'מתאריך' }], rows.map(r => [r.customer.name, fmt(r.bal), r.b0 ? fmt(r.b0) : '', r.b30 ? fmt(r.b30) : '', r.b60 ? fmt(r.b60) : '', r.b90 ? fmt(r.b90) : '', heDate(r.oldest)]),
    ['סה״כ', fmt(tot.bal), fmt(tot.b0), fmt(tot.b30), fmt(tot.b60), fmt(tot.b90), '']));

  return (<div className="collect">
    <div data-tour="aging" className="mg-card">
      <div className="col-head"><h3 style={{ margin: 0 }}>📬 גיול חובות</h3>
        <div className="col-acts"><button className="mg-btn ghost sm" onClick={printAging}>🖨 הדפס</button><button className="mg-btn ghost sm" onClick={exportCSV}>⬇ ייצוא</button></div></div>
      <div className="aging-sum">
        <div className="tot"><span>סה״כ חובות פתוחים</span><b>{fmt(tot.bal)}</b><small>{rows.length} לקוחות</small></div>
        {[['b0', 'עד 30 יום', ''], ['b30', '31 עד 60', 'warn'], ['b60', '61 עד 90', 'warn'], ['b90', 'מעל 90', 'bad']].map(([k, l, c]) => <div key={k} className={c}><span>{l}</span><b>{fmt(tot[k])}</b></div>)}
      </div>
      {tot.bal > 0 && <div className="aging-bar">{['b0', 'b30', 'b60', 'b90'].map(k => tot[k] > 0 && <i key={k} className={k} style={{ flex: tot[k] }} title={fmt(tot[k])} />)}</div>}
      <div className="col-filters">
        {[['all', 'הכל'], ['send', `לתזכורת היום (${willSend.length})`], ['b60', 'מעל 60 יום']].map(([k, l]) => <button key={k} className={'mg-chipbtn' + (show === k ? ' on' : '')} onClick={() => setShow(k)}>{l}</button>)}
        <label className="col-test"><input type="checkbox" checked={withTest} onChange={e => setWithTest(e.target.checked)} /> כולל מסמכי ניסיון</label>
      </div>
      {!rows.length && <div className="mg-empty">אין חובות פתוחים. 🎉</div>}
      {rows.length > 0 && <div className="aging-list">
        {list.map(r => { const L = log[r.key] || {}, op = openRow === r.key; return (
          <div key={r.key} className={'ag-row' + (op ? ' open' : '')}>
            <div className="ag-main" onClick={() => setOpenRow(op ? '' : r.key)}>
              <div className="ag-who"><b>{r.customer.name}</b><small>{[r.customer.phone, r.customer.email].filter(Boolean).join(' · ') || 'אין פרטי קשר'}</small></div>
              <div className="ag-amt"><b>{fmt(r.bal)}</b><small className={r.age > 90 ? 'bad' : r.age > 30 ? 'warn' : ''}>{r.age} ימים</small></div>
              <div className="ag-b">{[['b0', 'עד 30'], ['b30', '31 עד 60'], ['b60', '61 עד 90'], ['b90', 'מעל 90']].map(([k, l]) => <span key={k} className={r[k] ? 'on ' + k : ''}><em>{l}</em>{r[k] ? fmt(r[k]) : '—'}</span>)}</div>
              <div className="ag-st">{skipSet.has(r.key) ? <span className="mg-chip">בלי תזכורות</span>
                : r.send ? <span className="mg-chip warn">{cfg.on ? (cfg.mode === 'auto' ? 'תזכורת תצא היום' : 'מוכן לתזכורת') : 'אפשר להזכיר'}</span>
                : <span className="mg-chip">{r.why}</span>}
                {L.n > 0 && <small>{L.n} תזכורות · אחרונה {heDate(L.last)}</small>}</div>
            </div>
            {op && <div className="ag-more">
              <ul>{r.open.map(x => <li key={x.id + x.date}><span>{x.title} · {heDate(x.date)}</span><span>{x.left < x.amount ? `נותר ${fmt(x.left)} מתוך ${fmt(x.amount)}` : fmt(x.left)}</span><span className="mg-chip">{x.age} ימים</span></li>)}</ul>
              {!ro && <div className="ag-acts">
                <button className="mg-btn sm" disabled={!r.customer.phone || busy === r.key} onClick={() => remindWA(r)}>💬 תזכורת בוואטסאפ</button>
                <button className="mg-btn ghost sm" disabled={!r.customer.email || busy === r.key} onClick={() => remindMail(r)}>✉ במייל</button>
                {onLedger && <button className="mg-btn ghost sm" onClick={() => onLedger(r)}>כרטסת</button>}
                <button className="mg-btn ghost sm" onClick={() => toggleSkip(r.key)}>{skipSet.has(r.key) ? 'החזר לתזכורות' : '🚫 בלי תזכורות'}</button></div>}
              {prov && cfg.payLink && <div className="mg-hint">התזכורת כוללת קישור לתשלום בכרטיס. תשלום בו מפיק קבלה על החשבוניות האלה.</div>}
            </div>}
          </div>); })}
      </div>}
      <div className="mg-hint" style={{ marginTop: 8 }}>החוב מחושב מכל המסמכים (כולל מה שנמשך מ-iCount): חשבוניות פחות קבלות וזיכויים. התשלומים נזקפים קודם לחשבוניות הישנות.</div>
    </div>

    {pending.length > 0 && !ro && <div className="mg-card">
      <h3 style={{ marginTop: 0 }}>⏳ תזכורות שהוכנו ומחכות לך ({pending.length})</h3>
      <p className="mg-hint" style={{ marginTop: 0 }}>ללקוחות בלי אימייל, או במצב "אני שולח": השרת הכין את ההודעה והקישור, ואתה שולח בלחיצה.</p>
      {pending.map(x => { const r = rows.find(z => z.key === x.key); return <div key={x.key} className="pend-row">
        <span><b>{x.name}</b> · {fmt(x.due)}</span>
        {x.phone && <button className="mg-btn sm" onClick={() => remindWA(r)}>💬 שלח בוואטסאפ</button>}
        {x.email && <button className="mg-btn ghost sm" onClick={() => remindMail(r)}>✉ במייל</button>}
        <button className="mg-btn ghost sm" onClick={() => save('remind', { ...x, pending: false })}>דלג</button></div>; })}
    </div>}

    {!ro && <div data-tour="remind-set" className="mg-card">
      <h3 style={{ marginTop: 0 }}>🔔 תזכורות אוטומטיות</h3>
      <label className="col-switch"><input type="checkbox" checked={!!cfg.on} onChange={e => saveCfg({ on: e.target.checked, from: cfg.from || (e.target.checked ? today : '') })} />
        <b>{cfg.on ? 'פעיל' : 'כבוי'}</b> · {cfg.on ? `כל יום א׳–ה׳ ב-${cfg.hour}:00 השרת בודק מי חייב ושולח תזכורת` : 'כשמפעילים, השרת שולח תזכורות לבד'}</label>
      <div className="col-grid">
        <Field label="איך שולחים"><select value={cfg.mode} onChange={e => saveCfg({ mode: e.target.value })}>
          <option value="auto">אוטומטי: במייל ישירות ללקוח</option><option value="approve">אני שולח: השרת מכין, אני לוחץ שלח</option></select></Field>
        <Field label="תזכורת ראשונה אחרי (ימים)"><input type="number" min="0" value={cfg.after} onChange={e => saveCfg({ after: Number(e.target.value) || 0 })} /></Field>
        <Field label="ואז כל (ימים)"><input type="number" min="1" value={cfg.every} onChange={e => saveCfg({ every: Math.max(1, Number(e.target.value) || 7) })} /></Field>
        <Field label="עד כמה תזכורות"><input type="number" min="1" max="10" value={cfg.max} onChange={e => saveCfg({ max: Math.max(1, Number(e.target.value) || 3) })} /></Field>
        <Field label="חוב מינימלי (₪)"><input type="number" min="0" value={cfg.min} onChange={e => saveCfg({ min: Number(e.target.value) || 0 })} /></Field>
        <Field label="שעה"><select value={cfg.hour} onChange={e => saveCfg({ hour: Number(e.target.value) })}>{[8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19].map(h => <option key={h} value={h}>{h}:00</option>)}</select></Field>
        <Field label="רק חשבוניות מתאריך"><input type="date" value={cfg.from || ''} onChange={e => saveCfg({ from: e.target.value })} /></Field>
        <Field label="לא חשבוניות ישנות מ- (ימים)"><input type="number" min="30" value={cfg.maxAge} onChange={e => saveCfg({ maxAge: Number(e.target.value) || 365 })} /></Field>
      </div>
      <label className="col-switch"><input type="checkbox" checked={cfg.payLink !== false} disabled={!prov} onChange={e => saveCfg({ payLink: e.target.checked })} />
        לצרף קישור לתשלום בכרטיס {prov ? `(דרך ${prov === 'zcredit' ? 'זד קרדיט' : 'יופיי'}). תשלום בו מפיק קבלה לבד.` : '(צריך להגדיר דף סליקה בהגדרות העסק)'}</label>
      <div className="mg-note" style={{ marginTop: 10 }}>
        {cfg.on ? <>היום {willSend.length ? <>יקבלו תזכורת: <b>{willSend.map(r => `${r.customer.name} (${fmt(r.due)})`).join(', ')}</b>.</> : 'אף לקוח לא עומד בתנאים לתזכורת.'}
          {' '}ללקוח בלי אימייל ההודעה מוכנה כאן לשליחה בוואטסאפ. אחרי כל סבב מגיע אליך סיכום במייל.</>
          : <>התאריך "רק חשבוניות מתאריך" נקבע להיום כשמפעילים, כדי שחובות ישנים (למשל מ-iCount) לא יקבלו תזכורת בלי שבדקת אותם.</>}</div>
      <div className="mg-hint">וואטסאפ ומסרונים נשלחים מהטלפון שלך בלחיצה (שליחה אוטומטית בוואטסאפ דורשת חשבון וואטסאפ עסקי עם ממשק, ואפשר לחבר בהמשך).</div>
    </div>}

    <StandingBox book={book} data={data} save={save} remove={remove} flash={flash} payOk={payOk} ro={ro} onPayCreated={onPayCreated} />
  </div>);
}

/* Standing orders: a fixed monthly charge. On its day the server makes a
   payment page and mails the link; paying it issues the receipt. */
export function StandingBox({ book, data, save, remove, flash, payOk, ro, onPayCreated }) {
  const rules = data.standing || [];
  const prov = payProvider(payOk), month = thisMonth();
  const [edit, setEdit] = useState(null);
  const [busy, setBusy] = useState('');
  const custs = data.customers || [];
  const blank = { id: '', customer: { name: '', phone: '', email: '', taxId: '' }, desc: 'ליווי חודשי', amount: '', day: 1, provider: prov || 'zcredit', mail: true, active: true, startMonth: month, endMonth: '' };
  const statusOf = (r) => { const h = (r.hist || []).find(x => x.month === month); if (!h) return null; const p = (data.payreqs || []).find(x => x.id === h.payId); return { ...h, st: p?.status || 'open', p }; };
  const syncFlag = async (list) => { const on = list.some(r => r.active !== false); if (!!book.standingOn !== on) { try { await DB.patch('books', book.id, { standingOn: on }); book.standingOn = on; } catch { /* ignore */ } } };
  const saveRule = async () => {
    const r = { ...edit, id: edit.id || uid('st'), amount: r2(edit.amount), day: Math.min(28, Math.max(1, Number(edit.day) || 1)) };
    if (!r.customer.name.trim() || !(r.amount > 0)) { flash('חסר שם לקוח או סכום'); return; }
    if (await save('standing', r)) { setEdit(null); flash('הוראת הקבע נשמרה'); syncFlag([...rules.filter(x => x.id !== r.id), r]); }
  };
  const makeNow = async (r) => {
    if (!prov) { flash('צריך להגדיר דף סליקה בהגדרות העסק'); return; }
    setBusy(r.id);
    try {
      const res = await fnCall({ action: 'pay-create', book: book.id, provider: r.provider || prov, customer: r.customer, incl: true, maxPayments: 1, origin: 'standing:' + r.id,
        note: `הוראת קבע · ${monthHe(month)}`, title: `${r.desc || 'תשלום חודשי'} · ${monthHe(month)}`, lines: [{ desc: r.desc || 'תשלום חודשי', qty: 1, price: r.amount }] });
      onPayCreated?.(res.payreq, r.customer);
      await save('standing', { ...r, lastMonth: month, hist: [...(r.hist || []).slice(-23), { month, payId: res.id, link: res.link, mailed: false, at: new Date().toISOString() }] });
      flash('הקישור לחודש הזה נוצר');
    } catch (e) { flash('הקישור לא נוצר · ' + e.message); }
    setBusy('');
  };
  const share = (r, h) => { const msg = standingText(book, r, h.link, month); const u = waLink(r.customer.phone, msg.text); if (u) window.open(u, '_blank'); else flash('אין טלפון ללקוח'); };
  const pickCust = (name) => { const c = custs.find(x => x.name === name); setEdit(e => ({ ...e, customer: c ? { name: c.name, phone: c.phone || '', email: c.email || '', taxId: c.taxId || '' } : { ...e.customer, name } })); };
  const sum = r2(rules.filter(r => r.active !== false).reduce((a, r) => a + (Number(r.amount) || 0), 0));
  return (<div data-tour="standing" className="mg-card">
    <div className="col-head"><h3 style={{ margin: 0 }}>🔁 הוראות קבע</h3>{!ro && <button className="mg-btn sm" onClick={() => setEdit(blank)}>＋ הוראת קבע</button>}</div>
    <p className="mg-hint">בכל חודש, ביום שנקבע, השרת יוצר ללקוח קישור לתשלום ושולח לו במייל (ללקוח בלי מייל, שולחים מכאן בוואטסאפ). כשהלקוח משלם, הקבלה מופקת לבד.
      {rules.length > 0 && <> סה״כ פעילות: <b>{fmt(sum)}</b> בחודש.</>}</p>
    {!prov && <div className="mg-note warn">כדי ליצור קישורים צריך להגדיר דף סליקה (זד קרדיט או יופיי) בהגדרות העסק.</div>}
    {rules.length === 0 && <div className="mg-empty">אין עדיין הוראות קבע.</div>}
    {rules.slice().sort((a, b) => (a.day || 1) - (b.day || 1)).map(r => { const s = statusOf(r); return (
      <div key={r.id} className={'st-row' + (r.active === false ? ' off' : '')}>
        <div className="st-who"><b>{r.customer.name}</b><small>{r.desc} · {fmt(r.amount)} · כל {r.day} בחודש{r.endMonth ? ` · עד ${monthHe(r.endMonth)}` : ''}{r.active === false ? ' · מושהית' : ''}</small></div>
        <div className="st-now">{s ? (s.st === 'paid' ? <span className="mg-chip ok">שולם החודש ✓</span> : s.st === 'cancelled' ? <span className="mg-chip">בוטל</span> : <span className="mg-chip warn">ממתין לתשלום{s.mailed ? ' · נשלח במייל' : ''}</span>)
          : <span className="mg-chip">{Number(todayIso().slice(8, 10)) >= (r.day || 1) ? 'ייווצר בשעה הקרובה' : `ייווצר ב-${r.day} לחודש`}</span>}</div>
        {!ro && <div className="st-acts">
          {s && s.st === 'open' && r.customer.phone && <button className="mg-btn ghost sm" onClick={() => share(r, s)}>💬 וואטסאפ</button>}
          {s && s.st === 'open' && <button className="mg-btn ghost sm" onClick={() => { navigator.clipboard?.writeText(s.link); flash('הקישור הועתק'); }}>🔗 העתק</button>}
          {!s && r.active !== false && <button className="mg-btn ghost sm" disabled={busy === r.id} onClick={() => makeNow(r)}>צור קישור עכשיו</button>}
          <button className="mg-btn ghost sm" onClick={() => setEdit({ ...blank, ...r })}>עריכה</button></div>}
      </div>); })}
    {edit && <div className="mg-mod" onClick={() => setEdit(null)}><div className="mg-mod-in" onClick={e => e.stopPropagation()}>
      <div className="mg-mod-h"><h3>{edit.id ? 'עריכת הוראת קבע' : 'הוראת קבע חדשה'}</h3><button className="sf-x" onClick={() => setEdit(null)}>✕</button></div>
      <div className="mg-mod-b">
        <Field label="לקוח"><input list="st-custs" value={edit.customer.name} onChange={e => pickCust(e.target.value)} placeholder="שם הלקוח" />
          <datalist id="st-custs">{custs.slice(0, 500).map(c => <option key={c.id} value={c.name} />)}</datalist></Field>
        <div className="col-grid">
          <Field label="טלפון"><input dir="ltr" value={edit.customer.phone} onChange={e => setEdit({ ...edit, customer: { ...edit.customer, phone: e.target.value } })} /></Field>
          <Field label="אימייל"><input dir="ltr" value={edit.customer.email} onChange={e => setEdit({ ...edit, customer: { ...edit.customer, email: e.target.value } })} /></Field>
          <Field label="על מה"><input value={edit.desc} onChange={e => setEdit({ ...edit, desc: e.target.value })} /></Field>
          <Field label="סכום לחודש (כולל מע״מ)"><input type="number" min="1" value={edit.amount} onChange={e => setEdit({ ...edit, amount: e.target.value })} /></Field>
          <Field label="יום בחודש"><input type="number" min="1" max="28" value={edit.day} onChange={e => setEdit({ ...edit, day: e.target.value })} /></Field>
          <Field label="ספק סליקה"><select value={edit.provider} onChange={e => setEdit({ ...edit, provider: e.target.value })}>
            {payOk?.zcredit && <option value="zcredit">זד קרדיט</option>}{payOk?.upay && <option value="upay">יופיי</option>}{!prov && <option value="zcredit">זד קרדיט</option>}</select></Field>
          <Field label="מחודש"><input type="month" value={edit.startMonth} onChange={e => setEdit({ ...edit, startMonth: e.target.value })} /></Field>
          <Field label="עד חודש (לא חובה)"><input type="month" value={edit.endMonth || ''} onChange={e => setEdit({ ...edit, endMonth: e.target.value })} /></Field>
        </div>
        <label className="col-switch"><input type="checkbox" checked={edit.mail !== false} onChange={e => setEdit({ ...edit, mail: e.target.checked })} /> לשלוח את הקישור ללקוח במייל</label>
        <label className="col-switch"><input type="checkbox" checked={edit.active !== false} onChange={e => setEdit({ ...edit, active: e.target.checked })} /> פעילה</label>
      </div>
      <div className="mg-mod-f"><button className="mg-btn" onClick={saveRule}>שמור</button><button className="mg-btn ghost" onClick={() => setEdit(null)}>ביטול</button>
        {edit.id && <button className="mg-btn ghost" style={{ marginInlineStart: 'auto' }} onClick={async () => { await remove('standing', edit.id, `הוראת הקבע של ${edit.customer.name}`); setEdit(null); syncFlag(rules.filter(x => x.id !== edit.id)); }}>מחק</button>}</div>
    </div></div>}
    <div className="mg-hint" style={{ marginTop: 8 }}>חיוב אוטומטי של כרטיס שמור, בלי שהלקוח לוחץ, יתווסף אחרי שזד קרדיט יפעילו במסוף שמירת כרטיס (טוקן) וישלחו את תיעוד הממשק.</div>
  </div>);
}

/* ------------------------------------------------- card clearing recon
   The card company's (or the clearing service's) report against the card
   receipts in the books: what was paid and has no receipt, what has a
   receipt and never arrived, and what the fees were. */
export function parseCardCSV(text) {
  const lines = text.replace(/\r/g, '').split('\n').filter(l => l.trim());
  if (!lines.length) return [];
  const sep = [',', ';', '\t'].map(s => [s, lines[0].split(s).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = lines.map(l => splitLine(l, sep));
  const hi = rows.findIndex(r => r.some(c => /תאריך|date/i.test(c)) && r.some(c => /סכום|amount|sum|סה/i.test(c)));
  const head = hi >= 0 ? rows[hi] : null;
  const col = (re, not) => head ? head.findIndex(c => re.test(c) && !(not && not.test(c))) : -1;
  const cDate = col(/תאריך עסקה|תאריך רכישה|transaction date|^תאריך$|^date$/i) >= 0 ? col(/תאריך עסקה|תאריך רכישה|transaction date|^תאריך$|^date$/i) : col(/תאריך|date/i, /זיכוי|הפקדה|deposit|value/i);
  const cDep = col(/תאריך זיכוי|תאריך הפקדה|deposit|value date|מועד זיכוי/i);
  const cAmt = col(/סכום עסקה|סכום החיוב|סכום מקורי|transaction amount|^סכום$|amount|sum|סה"כ|סה״כ/i, /נטו|זיכוי|net|עמל/i);
  const cNet = col(/נטו|סכום לזיכוי|net|לתשלום/i);
  const cFee = col(/עמלה|fee|commission/i);
  const cAuth = col(/אישור|approval|auth/i);
  const cCard = col(/כרטיס|card|4 ספרות|ספרות/i, /סוג|type|brand/i);
  const cName = col(/שם|לקוח|customer|name|בית עסק/i);
  const out = [];
  rows.slice(hi >= 0 ? hi + 1 : 0).forEach((r, i) => {
    const date = d10(cDate >= 0 ? r[cDate] : r.find(c => d10(c)));
    const amount = cAmt >= 0 ? num(r[cAmt]) : r.map(num).find((n, j) => !isNaN(n) && !d10(r[j]));
    if (!date || isNaN(amount) || !amount) return;
    const net = cNet >= 0 ? num(r[cNet]) : NaN, fee = cFee >= 0 ? num(r[cFee]) : NaN;
    out.push({ i, date, amount: r2(amount), net: isNaN(net) ? null : r2(net), fee: !isNaN(fee) ? r2(Math.abs(fee)) : !isNaN(net) ? r2(amount - net) : null,
      dep: cDep >= 0 ? d10(r[cDep]) || '' : '', auth: cAuth >= 0 ? String(r[cAuth] || '').replace(/\D/g, '') : '',
      last4: cCard >= 0 ? String(r[cCard] || '').replace(/\D/g, '').slice(-4) : '', name: cName >= 0 ? String(r[cName] || '').slice(0, 60) : '' });
  });
  return out;
}

/* Card payments in the books, one line per payment. */
export function cardReceipts(docs, withTest) {
  const out = [];
  (docs || []).filter(d => !d.cancelled && (withTest || d.series !== 'test') && ['320', '400'].includes(String(d.type))).forEach(d => {
    (d.payments || []).forEach((p, j) => { if (!/אשראי|credit|card/i.test(String(p.kind || ''))) return;
      const det = String(p.details || '');
      out.push({ key: d.id + ':' + j, docId: d.id, title: docTitle(d), date: String(p.date || d.date || '').slice(0, 10), amount: r2(p.amount), name: d.customer?.name || '',
        auth: (det.match(/אישור\s*(\d+)/) || [])[1] || '', last4: (det.match(/(\d{4})(?!.*\d{4})/) || [])[1] || '' }); });
  });
  return out;
}

export function matchCards(lines, recs, manual = {}, days = 5) {
  const used = new Set(Object.values(manual)), m = { ...manual };
  const near = (a, b) => Math.abs(Date.parse(a) - Date.parse(b)) <= days * 86400000;
  const free = (r) => !used.has(r.key);
  /* First the approval number, then the same amount and card within the days, then the same amount alone when only one fits. */
  for (const pass of ['auth', 'card', 'amount']) {
    lines.forEach(l => {
      if (m[l.i] || l.ignored) return;
      const c = recs.filter(r => free(r) && Math.abs(r.amount - l.amount) < 0.011 && (pass === 'auth' ? l.auth && r.auth && l.auth.endsWith(r.auth.slice(-6))
        : pass === 'card' ? l.last4 && r.last4 === l.last4 && near(r.date, l.date) : near(r.date, l.date)));
      if (c.length === 1 || (pass === 'auth' && c.length)) { m[l.i] = c[0].key; used.add(c[0].key); }
    });
  }
  return m;
}

export function CardReconCard({ book, data, save, remove, flash, ro }) {
  const batches = (data.ccrecon || []).slice().sort((a, b) => String(b.at).localeCompare(String(a.at)));
  const [sel, setSel] = useState(batches[0]?.id || '');
  const [withTest, setWithTest] = useState(false);
  const [view, setView] = useState('noRec');
  const b = batches.find(x => x.id === sel) || batches[0];
  const recs = useMemo(() => cardReceipts(data.documents, withTest), [data.documents, withTest]);
  const res = useMemo(() => {
    if (!b) return null;
    const lines = (b.rows || []).map(l => ({ ...l, ignored: (b.ignore || []).includes(l.i) }));
    const from = lines.reduce((a, l) => !a || l.date < a ? l.date : a, ''), to = lines.reduce((a, l) => l.date > a ? l.date : a, '');
    const inRange = recs.filter(r => r.date >= addDaysIso(from, -3) && r.date <= addDaysIso(to, 3));
    const m = matchCards(lines, inRange, b.manual || {});
    const matched = lines.filter(l => m[l.i]).map(l => ({ l, r: inRange.find(r => r.key === m[l.i]) }));
    const noRec = lines.filter(l => !m[l.i] && !l.ignored);
    const taken = new Set(Object.values(m));
    const noLine = inRange.filter(r => !taken.has(r.key) && r.date >= from && r.date <= to);
    const fees = r2(lines.reduce((a, l) => a + (l.fee || 0), 0));
    return { lines, from, to, matched, noRec, noLine, fees, gross: r2(lines.reduce((a, l) => a + l.amount, 0)), net: lines.every(l => l.net != null) ? r2(lines.reduce((a, l) => a + l.net, 0)) : null };
  }, [b, recs]);
  const upload = async (file) => {
    if (!file) return;
    const text = await file.text(); const rows = parseCardCSV(text);
    if (!rows.length) { flash('לא זוהו עסקאות בקובץ. צריך קובץ CSV עם עמודות תאריך וסכום.'); return; }
    const rec = { id: uid('cc'), name: file.name, at: new Date().toISOString(), rows: rows.slice(0, 3000), manual: {}, ignore: [] };
    if (await save('ccrecon', rec)) { setSel(rec.id); flash(`נקלטו ${rows.length} עסקאות`); }
  };
  const setManual = (i, key) => save('ccrecon', { ...b, manual: { ...(b.manual || {}), [i]: key } });
  const ignore = (i) => save('ccrecon', { ...b, ignore: [...(b.ignore || []), i] });
  return (<div data-tour="cc-recon" className="mg-card" style={{ marginTop: 16 }}>
    <div className="col-head"><h3 style={{ margin: 0 }}>💳 התאמת סליקת אשראי</h3>
      {!ro && <label className="mg-btn sm" style={{ cursor: 'pointer' }}>⬆ העלאת דוח סליקה (CSV)<input type="file" accept=".csv,text/csv,.txt" hidden onChange={e => { upload(e.target.files?.[0]); e.target.value = ''; }} /></label>}</div>
    <p className="mg-hint">מורידים מאתר חברת האשראי או מזד קרדיט / יופיי דוח עסקאות או דוח זיכויים כ-CSV, ומעלים כאן. ההתאמה לפי מספר אישור, 4 ספרות וסכום.</p>
    {batches.length > 1 && <select value={b?.id} onChange={e => setSel(e.target.value)} style={{ marginBottom: 8 }}>{batches.map(x => <option key={x.id} value={x.id}>{x.name} · {new Date(x.at).toLocaleDateString('he-IL')}</option>)}</select>}
    {!b && <div className="mg-empty">עוד לא הועלה דוח סליקה.</div>}
    {res && <>
      <div className="aging-sum">
        <div className="tot"><span>{heDate(res.from)}–{heDate(res.to)}</span><b>{fmt(res.gross)}</b><small>{res.lines.length} עסקאות</small></div>
        <div className="ok"><span>הותאמו</span><b>{res.matched.length}</b></div>
        <div className={res.noRec.length ? 'bad' : ''}><span>שולם, אין קבלה</span><b>{res.noRec.length}</b></div>
        <div className={res.noLine.length ? 'warn' : ''}><span>קבלה, לא בדוח</span><b>{res.noLine.length}</b></div>
        {res.fees > 0 && <div><span>עמלות</span><b>{fmt(res.fees)}</b>{res.net != null && <small>נטו {fmt(res.net)}</small>}</div>}
      </div>
      <div className="col-filters">
        {[['noRec', `שולם ואין קבלה (${res.noRec.length})`], ['noLine', `קבלה שלא בדוח (${res.noLine.length})`], ['matched', `הותאמו (${res.matched.length})`]].map(([k, l]) => <button key={k} className={'mg-chipbtn' + (view === k ? ' on' : '')} onClick={() => setView(k)}>{l}</button>)}
        <label className="col-test"><input type="checkbox" checked={withTest} onChange={e => setWithTest(e.target.checked)} /> כולל מסמכי ניסיון</label>
      </div>
      <div className="cc-list">
        {view === 'noRec' && (res.noRec.length ? res.noRec.map(l => { const cands = recs.filter(r => Math.abs(r.amount - l.amount) < 0.011 && !Object.values(b.manual || {}).includes(r.key)).slice(0, 6); return (
          <div key={l.i} className="cc-row bad"><span>{heDate(l.date)}</span><b>{fmt(l.amount)}</b><span>{[l.name, l.last4 && '****' + l.last4, l.auth && 'אישור ' + l.auth].filter(Boolean).join(' · ')}</span>
            {!ro && <span className="cc-acts">{cands.length > 0 && <select defaultValue="" onChange={e => e.target.value && setManual(l.i, e.target.value)}><option value="">התאם לקבלה…</option>{cands.map(c => <option key={c.key} value={c.key}>{c.title} · {heDate(c.date)} · {c.name}</option>)}</select>}
              <button className="mg-btn ghost sm" onClick={() => ignore(l.i)}>התעלם</button></span>}</div>); }) : <div className="mg-empty">לכל תשלום בדוח יש קבלה. ✓</div>)}
        {view === 'noLine' && (res.noLine.length ? res.noLine.map(r => <div key={r.key} className="cc-row warn"><span>{heDate(r.date)}</span><b>{fmt(r.amount)}</b><span>{r.title} · {r.name}{r.last4 ? ' · ****' + r.last4 : ''}</span></div>)
          : <div className="mg-empty">כל קבלה באשראי בתקופה הופיעה בדוח. ✓</div>)}
        {view === 'matched' && res.matched.map(({ l, r }) => <div key={l.i} className="cc-row ok"><span>{heDate(l.date)}</span><b>{fmt(l.amount)}</b><span>{r?.title} · {r?.name}</span>{l.fee != null && <small>עמלה {fmt(l.fee)}</small>}</div>)}
      </div>
      {view === 'noRec' && res.noRec.length > 0 && <div className="mg-hint">תשלום בלי קבלה: כסף שנכנס ולא נרשם. מפיקים עליו קבלה (או מתאימים ידנית לקבלה קיימת).</div>}
      {!ro && <div style={{ marginTop: 10 }}><button className="mg-linkish" onClick={() => remove('ccrecon', b.id, 'הדוח הזה')}>מחק את הדוח</button></div>}
    </>}
  </div>);
}

export function BankTab({ bank, income, outgo, onSave, onDel, onBulk, flash }) {
  const [show, setShow] = useState('open');
  const [add, setAdd] = useState(null);
  const [busy, setBusy] = useState(false);

  const taken = new Set(bank.map(b => b.matchId).filter(Boolean));
  /* Same amount, within a week. */
  const candidates = (b) => {
    const t = Date.parse(b.date);
    const near = (d) => Math.abs(Date.parse(d) - t) <= 7 * 86400000;
    const pool = b.amount > 0
      ? income.map(i => ({ id: i.id, label: `${heDate(i.date)} · ${i.desc}`, amt: i.gross, date: i.date }))
      : outgo.map(e => ({ id: 'e:' + e.id, label: `${heDate(e.date)} · ${e.desc}`, amt: e.gross, date: e.date }));
    return pool.filter(p => Math.abs(p.amt - Math.abs(b.amount)) < 1 && p.date && near(p.date)
                         && (!taken.has(p.id) || p.id === b.matchId));
  };
  const labelOf = (id) => {
    if (id.startsWith('e:')) { const e = outgo.find(x => 'e:' + x.id === id); return e ? `הוצאה · ${e.desc}` : 'הוצאה שנמחקה'; }
    const i = income.find(x => x.id === id); return i ? `הכנסה · ${i.desc}` : 'הכנסה שנמחקה';
  };

  const autoMatch = async () => {
    setBusy(true);
    const used = new Set(taken);
    const recs = [];
    bank.filter(b => !b.matchId && !b.ignored).forEach(b => {
      const c = candidates(b).filter(x => !used.has(x.id));
      if (c.length === 1) { used.add(c[0].id); recs.push({ ...b, matchId: c[0].id }); }
    });
    const n = recs.length ? await onBulk(recs) : 0;
    setBusy(false);
    flash(n ? `הותאמו ${n} שורות` : 'לא נמצאו התאמות חד-משמעיות. אפשר להתאים ידנית.');
  };

  const importFile = async (file) => {
    if (!file) return;
    const rows = parseBankCSV(await file.text());
    if (!rows.length) { flash('לא זוהו שורות בקובץ. צריך CSV עם תאריך, תיאור וסכום.'); return; }
    const have = new Set(bank.map(b => `${b.date}|${b.amount}|${b.desc}`));
    const batch = uid('imp');
    const fresh = rows.filter(r => !have.has(`${r.date}|${r.amount}|${r.desc}`))
      .map(r => ({ ...r, id: uid('bk'), batch, matchId: '', ignored: false }));
    setBusy(true);
    const n = fresh.length ? await onBulk(fresh) : 0;
    setBusy(false);
    flash(`יובאו ${n} שורות חדשות${rows.length - fresh.length ? ` · ${rows.length - fresh.length} כבר היו` : ''}`);
  };

  const list = [...bank].sort((a, b) => (b.date || '').localeCompare(a.date || ''))
    .filter(b => show === 'all' || (show === 'open' ? !b.matchId && !b.ignored : !!b.matchId));

  return (
    <>
      <div data-tour="bank-stats" className="mg-stats" style={{ marginBottom: 14 }}>
        <div className="mg-stat"><div className="lb">שורות בנק</div><div className="vl">{bank.length}</div></div>
        <div className="mg-stat"><div className="lb">הותאמו</div><div className="vl">{bank.filter(b => b.matchId).length}</div></div>
        <div className="mg-stat"><div className="lb">פתוחות</div><div className="vl">{bank.filter(b => !b.matchId && !b.ignored).length}</div></div>
        <div className="mg-stat"><div className="lb">תנועה נטו</div><div className="vl">{fmt(bank.reduce((a, b) => a + (Number(b.amount) || 0), 0))}</div></div>
      </div>
      <div data-tour="bank-tools" style={{ ...row, marginBottom: 12, alignItems: 'center' }}>
        <label className="mg-btn" style={{ cursor: 'pointer' }}>⬆ ייבוא דף בנק (CSV)
          <input type="file" accept=".csv,text/csv,.txt" hidden onChange={e => { importFile(e.target.files?.[0]); e.target.value = ''; }} /></label>
        <button className="mg-btn ghost" disabled={busy} onClick={autoMatch}>↻ התאמה אוטומטית</button>
        <button className="mg-btn ghost" onClick={() => setAdd({ id: uid('bk'), date: todayIso(), desc: '', amount: '', matchId: '' })}>＋ שורה ידנית</button>
        <select value={show} onChange={e => setShow(e.target.value)} style={{ width: 'auto' }}>
          <option value="open">פתוחות</option><option value="done">מותאמות</option><option value="all">הכול</option></select>
      </div>
      <div className="mg-note" style={{ marginBottom: 12 }}>
        מורידים מאתר הבנק את התנועות לאקסל, שומרים כ-CSV ומעלים כאן. ההתאמה מחפשת תנועה באותו סכום, עד שבוע מהתאריך.
      </div>
      <div data-tour="bank-table" className="mg-tblwrap"><table className="mg-tbl">
        <thead><tr><th>תאריך</th><th>תיאור בבנק</th><th>סכום</th><th>מותאם ל</th><th></th></tr></thead>
        <tbody>
          {list.map(b => {
            const c = candidates(b);
            return (
              <tr key={b.id} style={b.ignored ? { opacity: .5 } : undefined}>
                <td>{heDate(b.date)}</td><td>{b.desc}</td>
                <td style={{ color: b.amount > 0 ? 'var(--green2)' : 'var(--bad)', fontWeight: 700 }} dir="ltr">{fmt(b.amount)}</td>
                <td>{b.matchId ? <span className="mg-chip ok">{labelOf(b.matchId)}</span>
                  : b.ignored ? <span className="mg-chip">לא רלוונטי</span>
                  : c.length
                    ? <select value="" onChange={e => e.target.value && onSave({ ...b, matchId: e.target.value })}>
                        <option value="">{c.length} הצעות, בחר…</option>
                        {c.map(x => <option key={x.id} value={x.id}>{x.label}</option>)}</select>
                    : <span style={{ color: 'var(--warn)', fontSize: 13 }}>אין תנועה תואמת. הוסף הכנסה או הוצאה.</span>}</td>
                <td><div style={{ display: 'flex', gap: 4 }}>
                  {b.matchId && <button className="mg-btn ghost sm" onClick={() => onSave({ ...b, matchId: '' })}>בטל התאמה</button>}
                  {!b.matchId && <button className="mg-btn ghost sm" onClick={() => onSave({ ...b, ignored: !b.ignored })}>{b.ignored ? 'החזר' : 'התעלם'}</button>}
                  <button className="mg-btn ghost sm" onClick={() => onDel(b)}>🗑</button></div></td>
              </tr>
            );
          })}
          {!list.length && <tr><td colSpan={5}><div className="mg-empty">{show === 'open' ? 'אין שורות פתוחות.' : 'אין שורות.'}</div></td></tr>}
        </tbody>
      </table></div>

      {add && (
        <Box title="שורת בנק" onClose={() => setAdd(null)}
             footer={<><button className="mg-btn" disabled={!add.date || !num(add.amount)}
                               onClick={async () => { if (await onSave({ ...add, amount: r2(num(add.amount)) })) setAdd(null); }}>שמור</button>
                       <button className="mg-btn ghost" onClick={() => setAdd(null)}>ביטול</button></>}>
          <div style={grid}>
            <Field label="תאריך"><input type="date" value={add.date} onChange={e => setAdd(a => ({ ...a, date: e.target.value }))} /></Field>
            <Field label="תיאור"><input value={add.desc} onChange={e => setAdd(a => ({ ...a, desc: e.target.value }))} /></Field>
            <Field label="סכום (זיכוי חיובי, חיוב במינוס)"><input dir="ltr" value={add.amount} onChange={e => setAdd(a => ({ ...a, amount: e.target.value }))} /></Field>
          </div>
        </Box>
      )}
    </>
  );
}
