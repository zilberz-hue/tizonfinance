/* Tizon Finance · shell (split from App.jsx; see core.jsx for what is shared) */
import React, { useState, useRef, useEffect } from 'react';
import { signInWithEmailAndPassword } from 'firebase/auth';
import { ARCH_KEY, BOOK_COLORS, Box, CHANGES, DEALERS, Field, KINDS, PIN_KEY, TOURS, TOUR_CTX, UNLOCK_KEY, VERSION, addMonths, b64, cloud, digitsOf, fnCall, grid, heDate, lsDel, lsGet, lsSet, pinHash, row, saveBytes, store, tenantId, thisMonth, tourAnchor, tourVisible, uid, verCmp } from '../core.jsx';
import { makeArchive } from './unified.jsx';

/* The steps that can run now: allowed for this role, on screen, and — when
   the screen was seen before — newer than that visit. */
export function tourSteps(ctx, role, seen) {
  return (TOURS[ctx] || [])
    .filter(s => (!s.roles || s.roles.includes(role)) && (!seen || verCmp(s.since, seen) > 0) && (!s.t || tourVisible(s.t)))
    .map(s => ({ ...s, isNew: !!seen }));
}

export function TourOverlay({ ctx, steps, auto, onDone, onOff }) {
  const [i, setI] = useState(0);
  const [rect, setRect] = useState(null);
  const [cardH, setCardH] = useState(190);
  const cardRef = useRef(null);
  const step = steps[i];
  const last = i === steps.length - 1;
  const next = () => (last ? onDone() : setI(i + 1));
  const back = () => i > 0 && setI(i - 1);

  useEffect(() => {
    const el = step.t && tourAnchor(step.t);
    if (el) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    let raf, prev = '';
    const tick = () => {
      const e = step.t && tourAnchor(step.t);
      const r = e ? e.getBoundingClientRect() : null;
      const key = r ? [r.top, r.left, r.width, r.height].map(Math.round).join() : '';
      if (key !== prev) { prev = key; setRect(r && r.width ? { top: r.top, left: r.left, width: r.width, height: r.height } : null); }
      if (cardRef.current) { const h = cardRef.current.offsetHeight; setCardH(p => (p === h ? p : h)); }
      raf = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(raf);
  }, [step]);

  useEffect(() => {
    const k = (e) => {
      if (e.key === 'Escape') onDone();
      else if (e.key === 'ArrowLeft' || e.key === 'Enter') { e.preventDefault(); next(); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); back(); }
    };
    window.addEventListener('keydown', k);
    return () => window.removeEventListener('keydown', k);
  });
  useEffect(() => { cardRef.current?.querySelector('.tour-next')?.focus({ preventScroll: true }); }, [i]);

  const vw = window.innerWidth, vh = window.innerHeight, pad = 6, W = Math.min(360, vw - 24);
  let pos;
  if (rect) {
    const below = rect.top + rect.height + pad + 12, above = rect.top - pad - 12 - cardH;
    const alignRight = Math.min(Math.max(8, vw - (rect.left + rect.width)), vw - W - 8);
    const midTop = Math.min(Math.max(8, rect.top + 10), vh - cardH - 8);
    if (below + cardH < vh - 8) pos = { top: below, right: alignRight, width: W };
    else if (above >= 8) pos = { top: above, right: alignRight, width: W };
    // A tall element: beside it when there is room, otherwise at the bottom of the screen.
    else if (rect.left - pad - 12 >= W + 8) pos = { top: midTop, right: vw - rect.left + pad + 12, width: W };
    else if (vw - rect.left - rect.width - pad - 12 >= W + 8) pos = { top: midTop, right: vw - (rect.left + rect.width + pad + 12) - W, width: W };
    else pos = { top: Math.max(8, vh - cardH - 12), right: (vw - W) / 2, width: W };
  } else pos = { top: Math.max(8, (vh - cardH) / 2), right: (vw - W) / 2, width: W };

  return (
    <div className="tour" role="dialog" aria-modal="true" aria-label={'הדרכה · ' + (TOUR_CTX[ctx] || '')}>
      <div className="tour-block" onClick={e => e.stopPropagation()} style={rect ? { background: 'transparent' } : null} />
      {rect && <div className="tour-spot" style={{ top: rect.top - pad, left: rect.left - pad, width: rect.width + pad * 2, height: rect.height + pad * 2 }} />}
      <div className="tour-card" ref={cardRef} style={pos}>
        <div className="tour-top">
          <span>{TOUR_CTX[ctx]} · {i + 1}/{steps.length}</span>
          {step.isNew && <span className="mg-chip ok">חדש בגרסה {step.since}</span>}
          <button className="tour-x" aria-label="סגור" onClick={onDone}>✕</button>
        </div>
        <h4>{step.title}</h4>
        <p>{step.text}</p>
        <div className="tour-dots">{steps.map((_, j) => <i key={j} className={j === i ? 'on' : ''} />)}</div>
        <div className="tour-nav">
          <button className="mg-btn sm tour-next" onClick={next}>{last ? 'סיום' : 'הבא ←'}</button>
          {i > 0 && <button className="mg-btn ghost sm" onClick={back}>→ הקודם</button>}
          {auto && <button className="tour-off" onClick={onOff}>לא להציג הדרכות לבד</button>}
        </div>
      </div>
    </div>
  );
}

export function WhatsNew({ since, onClose, onHelp }) {
  const list = CHANGES.filter(c => verCmp(c.v, since) > 0);
  return (
    <div className="mg-mod" onClick={onClose}>
      <div className="mg-card tour-news" onClick={e => e.stopPropagation()} role="dialog" aria-label="מה חדש">
        <h3 style={{ marginTop: 0 }}>מה חדש בגרסה {VERSION}</h3>
        {list.map(c => (
          <div key={c.v} style={{ marginBottom: 10 }}>
            {list.length > 1 && <b>גרסה {c.v}</b>}
            <ul style={{ margin: '4px 0', paddingInlineStart: 20, lineHeight: 1.8 }}>{c.items.map((x, j) => <li key={j}>{x}</li>)}</ul>
          </div>
        ))}
        <p className="mg-note" style={{ margin: '10px 0' }}>בכל מסך שהשתנה תופיע הדרכה קצרה על מה שחדש בו.</p>
        <div style={row}>
          <button className="mg-btn" onClick={onClose}>הבנתי</button>
          <button className="mg-btn ghost" onClick={onHelp}>למדריך</button>
        </div>
      </div>
    </div>
  );
}

export function PinCard({ flash }) {
  const [has, setHas] = useState(!!lsGet(PIN_KEY, null));
  const set = async () => {
    const a = window.prompt('קוד חדש (4 עד 8 ספרות):'); if (!a) return;
    if (!/^\d{4,8}$/.test(a)) { flash('הקוד צריך להיות 4 עד 8 ספרות'); return; }
    if (window.prompt('הקלד שוב את הקוד:') !== a) { flash('הקודים לא זהים'); return; }
    const salt = [...crypto.getRandomValues(new Uint8Array(12))].map(b => b.toString(16).padStart(2, '0')).join('');
    lsSet(PIN_KEY, { salt, hash: await pinHash(a, salt) }); sessionStorage.setItem(UNLOCK_KEY, '1'); setHas(true); flash('נעילה הופעלה');
  };
  return (
    <div data-tour="set-pin" className="mg-card">
      <h3 style={{ marginTop: 0 }}>נעילה בקוד</h3>
      <p style={{ marginTop: 0, fontSize: 14 }}>קוד שנדרש כדי לפתוח את המערכת{cloud ? ', אותו קוד בכל המכשירים שלך' : ' במחשב הזה'}. אחרי 15 דקות בלי פעילות, המערכת ננעלת שוב.</p>
      <div style={{ display: 'flex', gap: 8 }}>
        <button className="mg-btn" onClick={set}>{has ? 'החלף קוד' : 'הפעל נעילה'}</button>
        {has && <button className="mg-btn ghost" onClick={() => { if (window.confirm('לבטל את הנעילה בכל המכשירים?')) { lsDel(PIN_KEY); setHas(false); flash('הנעילה בוטלה'); } }}>בטל נעילה</button>}
      </div>
      <div className="mg-note" style={{ marginTop: 10 }}>{cloud ? 'שכחת את הקוד? במסך הנעילה: "שכחתי את הקוד", ונכנסים שוב עם האימייל והסיסמה. הנעילה מתבטלת, ואפשר לקבוע קוד חדש.'
        : 'הקוד נשמר רק במכשיר הזה. אם שכחת אותו: מוחקים את נתוני האתר בדפדפן (בעבודה בלי ענן, קודם גיבוי).'}</div>
    </div>
  );
}

export function ArchiveCard({ books, user, server, flash }) {
  const [month, setMonth] = useState(addMonths(thisMonth(), -1));
  const [busy, setBusy] = useState(false);
  const last = lsGet(ARCH_KEY, '');
  const mine = books.filter(b => !cloud || (b.owners || []).includes(user.email.toLowerCase()));
  return (
    <div data-tour="set-archive" className="mg-card">
      <h3 style={{ marginTop: 0 }}>ארכיון חודשי</h3>
      <p style={{ marginTop: 0, fontSize: 14 }}>לכל חודש: קבצי מבנה אחיד של כל עסק (מסמכים ופקודות יומן) וגיבוי מלא, בקובץ אחד. את הקבצים צריך לשמור 7 שנים.</p>
      <div style={{ fontSize: 13, color: 'var(--muted)', marginBottom: 8 }}>
        {cloud && server?.mail ? `נשלח אוטומטית למייל בתחילת כל חודש. אחרון: ${last || 'עוד לא'}` : `אחרון שהורד: ${last || 'עוד לא'}`}</div>
      <div style={row}>
        <Field label="חודש"><input type="month" value={month} onChange={e => e.target.value && setMonth(e.target.value)} /></Field>
        <button className="mg-btn keep" disabled={busy || !mine.length} onClick={async () => {
          setBusy(true);
          try { const { zip } = await makeArchive(mine, month, user.email); saveBytes(`tizon-books-archive-${month}.zip`, zip, 'application/zip');
                if (month === addMonths(thisMonth(), -1)) lsSet(ARCH_KEY, month); flash('הארכיון ירד'); }
          catch (e) { flash('הפקת הארכיון נכשלה · ' + e.message); }
          setBusy(false);
        }}>{busy ? 'מכין…' : '⬇ הורד ארכיון'}</button>
      </div>
    </div>
  );
}

/* Allocation numbers: which businesses are connected to the Tax Authority,
   and the button that sends the owner there to give consent. */
export function ItaCard({ server, books, user, flash }) {
  const mine = books.filter(b => digitsOf(b.taxId).length === 9 && (!cloud || (b.owners || []).includes(user.email.toLowerCase())));
  const [st, setSt] = useState({});
  useEffect(() => {
    if (!cloud || !server?.ita?.configured) return;
    mine.forEach(b => fnCall({ action: 'ita-status', vat: digitsOf(b.taxId) }).then(r => setSt(x => ({ ...x, [b.id]: r }))).catch(() => {}));
  }, [server?.ita?.configured, books.length]);
  const connect = async (b) => {
    try { const r = await fnCall({ action: 'ita-connect', vat: digitsOf(b.taxId) }); window.location.href = r.url; }
    catch (e) { flash('החיבור נכשל · ' + e.message); }
  };
  return (
    <div data-tour="set-ita" className="mg-card">
      <h3 style={{ marginTop: 0 }}>מספרי הקצאה אוטומטיים</h3>
      {!server ? <p style={{ marginTop: 0 }}>זמין רק בהתקנה מ-GitHub, עם שרת.</p>
      : !server.ita?.configured ? (
        <p style={{ marginTop: 0, fontSize: 14 }}>
          עוד לא מוגדר. אחרי רישום התוכנה ופתיחת אפליקציה בפורטל המפתחים של רשות המסים, מגדירים ב-Netlify את
          <span dir="ltr"> ITA_CLIENT_ID, ITA_CLIENT_SECRET, ITA_REDIRECT_URI </span>(ולייצור: <span dir="ltr">ITA_ENV=production</span>).
          עד אז מזינים את מספר ההקצאה ידנית.</p>
      ) : !cloud ? <p style={{ marginTop: 0 }}>צריך להיות מחובר לענן.</p> : (
        <>
          <div style={{ fontSize: 13, color: 'var(--muted)', marginBottom: 8 }}>סביבה: <b>{server.ita.env === 'production' ? 'ייצור' : 'בדיקות (sandbox)'}</b></div>
          {mine.map(b => (
            <div key={b.id} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '6px 0', borderBottom: '1px solid #f0ebe0', flexWrap: 'wrap' }}>
              <b style={{ flex: 1 }}>{b.name} <span dir="ltr" style={{ fontWeight: 400, color: 'var(--muted)' }}>{b.taxId}</span></b>
              {st[b.id]?.connected ? <span className="mg-chip ok">מחובר עד {heDate(String(st[b.id].expires || '').slice(0, 10))}</span> : <span className="mg-chip">לא מחובר</span>}
              <button className="mg-btn ghost sm" onClick={() => connect(b)}>{st[b.id]?.connected ? 'חדש חיבור' : 'התחבר לרשות המסים'}</button>
            </div>
          ))}
          {!mine.length && <div className="mg-empty">אין עסק עם מספר עוסק בן 9 ספרות.</div>}
          <div className="mg-note" style={{ marginTop: 10 }}>החיבור נעשה בכניסה שלך לאתר רשות המסים, ותקף שלושה חודשים. אחר כך מתחברים מחדש.</div>
        </>
      )}
    </div>
  );
}

/* Linking the store once for every device: the server signs in with these
   details a single time and keeps only the token it gets back. */
export function StoreLinkForm({ flash, onDone }) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  if (!open) return <div style={{ marginTop: 12 }}><button className="mg-btn ghost sm" onClick={() => setOpen(true)}>🔗 חיבור קבוע לכל המכשירים</button></div>;
  const go = async () => {
    setBusy(true);
    try { const r = await fnCall({ action: 'store-link', email, password: pw }); flash(`החנות מחוברת בכל המכשירים (${r.email})`); setPw(''); setOpen(false); onDone(); }
    catch (e) { flash(/INVALID|EMAIL|PASSWORD|login/i.test(e.message) ? 'אימייל או סיסמה של החנות שגויים' : e.message === 'owners only' ? 'רק בעלי עסק יכולים לחבר את החנות' : 'החיבור נכשל · ' + e.message); }
    setBusy(false);
  };
  return (
    <div className="mg-note" style={{ marginTop: 12 }}>
      <b>חיבור קבוע:</b> המשתמש של קונסולת החנות. הסיסמה משמשת פעם אחת לכניסה ולא נשמרת; השרת שומר רק אישור כניסה, וכל מכשיר קורא את החנות דרכו.
      <div style={{ ...grid, marginTop: 8 }}>
        <Field label="אימייל בחנות"><input dir="ltr" value={email} onChange={e => setEmail(e.target.value)} /></Field>
        <Field label="סיסמה בחנות"><input dir="ltr" type="password" value={pw} onChange={e => setPw(e.target.value)} onKeyDown={e => e.key === 'Enter' && email && pw && go()} /></Field>
      </div>
      <div style={{ ...row, marginTop: 8 }}>
        <button className="mg-btn sm" disabled={busy || !email || !pw} onClick={go}>{busy ? 'מתחבר…' : 'חבר לכל המכשירים'}</button>
        <button className="mg-btn ghost sm" onClick={() => setOpen(false)}>ביטול</button>
      </div>
    </div>
  );
}

/* Signing in to the store — the console's own user and password. Kept by
   Firebase on this device, separately from this app's own login. */
export function StoreLogin({ onClose, onDone }) {
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true); setErr('');
    try { const c = await signInWithEmailAndPassword(store().auth, email.trim(), pw); onDone(c.user.email); }
    catch (x) {
      const c = String(x?.code || '');
      setErr(c.includes('invalid') || c.includes('wrong') || c.includes('not-found') ? 'אימייל או סיסמה שגויים'
        : c.includes('too-many') ? 'יותר מדי ניסיונות. נסה שוב בעוד כמה דקות.' : 'הכניסה נכשלה: ' + c);
    }
    setBusy(false);
  };
  return (
    <Box title="התחברות לחנות" onClose={onClose}
         footer={<><button className="mg-btn" disabled={busy || !email || !pw} onClick={go}>{busy ? 'מתחבר…' : 'התחבר'}</button>
                   <button className="mg-btn ghost" onClick={onClose}>ביטול</button></>}>
      <p style={{ marginTop: 0 }}>אותו אימייל וסיסמה של קונסולת החנות.</p>
      <div style={grid}>
        <Field label="אימייל"><input type="email" dir="ltr" value={email} onChange={e => setEmail(e.target.value)} autoComplete="username" /></Field>
        <Field label="סיסמה"><input type="password" dir="ltr" value={pw} onChange={e => setPw(e.target.value)} autoComplete="current-password"
                                    onKeyDown={e => e.key === 'Enter' && email && pw && go()} /></Field>
      </div>
      {err && <div className="mg-note bad" style={{ marginTop: 12 }}>{err}</div>}
      <div className="mg-note" style={{ marginTop: 12 }}>
        <b>קריאה בלבד.</b> המערכת קוראת את ההזמנות ששולמו ואת מספרי החשבוניות, ולא כותבת לחנות דבר.
        לא משנה קוד, חוקים או נתונים בחנות.
      </div>
    </Box>
  );
}

export function Welcome({ onNew }) {
  return (
    <div data-tour="welcome-card" className="mg-card" style={{ maxWidth: 640 }}>
      <h2 style={{ marginTop: 0, fontFamily: 'Frank Ruhl Libre,serif' }}>ברוך הבא</h2>
      <p>כל עסק מנוהל כספר נפרד, עם סוג עוסק ומע״מ משלו. בדף "כל העסקים" רואים את כולם יחד.</p>
      <div style={row}>
        <button className="mg-btn" onClick={() => onNew({ name: 'החנות', kind: 'store', tenant: 'main' })}>הוסף את החנות</button>
        <button className="mg-btn ghost" onClick={() => onNew({ name: 'הקליניקה', kind: 'clinic' })}>הוסף קליניקה</button>
        <button className="mg-btn ghost" onClick={() => onNew({})}>עסק אחר</button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------ business form */
export function BookForm({ rec, me, count, hasLive, onSave, onClose }) {
  const [f, setF] = useState(() => ({
    id: uid('book'), name: '', kind: 'other', legalName: '', taxId: '', dealerType: 'licensed', vatRate: 18,
    color: BOOK_COLORS[count % BOOK_COLORS.length], order: count, owners: cloud ? [me.toLowerCase()] : [],
    ...rec, ownersText: (rec.owners || (cloud ? [me.toLowerCase()] : [])).join(', '), viewersText: (rec.viewers || []).join(', '), clerksText: (rec.clerks || []).join(', ')
  }));
  const set = (k, v) => setF(p => ({ ...p, [k]: v }));
  const submit = () => {
    const { ownersText, viewersText, clerksText, ...b } = f;
    onSave({ ...b, tenant: tenantId(b.tenant), vatRate: Number(b.vatRate) || 0, owners: ownersText.split(/[,\s]+/).filter(Boolean),
             viewers: viewersText.split(/[,\s]+/).map(x => x.trim().toLowerCase()).filter(x => x.includes('@')),
             clerks: clerksText.split(/[,\s]+/).map(x => x.trim().toLowerCase()).filter(x => x.includes('@')) });
  };
  return (
    <Box title={rec.id ? 'הגדרות העסק' : 'עסק חדש'} onClose={onClose} wide
         footer={<><button className="mg-btn" disabled={!String(f.name).trim() || (f.dealerType !== 'exempt' && !(Number(f.vatRate) > 0 && Number(f.vatRate) < 50))} onClick={submit}>שמור</button>
                   <button className="mg-btn ghost" onClick={onClose}>ביטול</button></>}>
      <div style={grid}>
        <Field label="שם העסק (לתצוגה)"><input value={f.name} onChange={e => set('name', e.target.value)} /></Field>
        <Field label="סוג"><select value={f.kind} onChange={e => set('kind', e.target.value)}>
          {Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        <Field label="שם משפטי"><input value={f.legalName} onChange={e => set('legalName', e.target.value)} /></Field>
        <Field label="ח.פ. / ע.מ."><input dir="ltr" value={f.taxId} onChange={e => set('taxId', e.target.value)} /></Field>
        <Field label="כתובת"><input value={f.address || ''} onChange={e => set('address', e.target.value)} /></Field>
        <Field label="טלפון"><input dir="ltr" value={f.phone || ''} onChange={e => set('phone', e.target.value)} /></Field>
        <Field label="אימייל"><input dir="ltr" value={f.email || ''} onChange={e => set('email', e.target.value)} /></Field>
        <Field label="סוג עוסק"><select value={f.dealerType} onChange={e => set('dealerType', e.target.value)}>
          {Object.entries(DEALERS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        {f.dealerType !== 'exempt' && <Field label="שיעור מע״מ (%)"><input inputMode="decimal" value={f.vatRate} onChange={e => set('vatRate', e.target.value)} /></Field>}
        <Field label="קישור לחנות · מזהה החנות (אופציונלי)"><input dir="ltr" value={f.tenant || ''} onChange={e => set('tenant', e.target.value.trim())} onBlur={e => set('tenant', tenantId(e.target.value))} placeholder="main" />
          <small style={{ color: 'var(--muted)' }}>מזהה, לא כתובת אתר. בחנות שלך: <b dir="ltr">main</b></small></Field>
        <Field label="צבע"><div style={{ display: 'flex', gap: 6 }}>
          {BOOK_COLORS.map(c => <button key={c} type="button" onClick={() => set('color', c)}
            style={{ width: 28, height: 28, borderRadius: '50%', background: c, border: f.color === c ? '3px solid #c4a36e' : '2px solid #fff', cursor: 'pointer', boxShadow: '0 0 0 1px #ddd' }} />)}
        </div></Field>
      </div>
      <div className="mg-card" style={{ marginTop: 14, background: '#fbf8f1' }}>
        <h3 style={{ marginTop: 0 }}>מסמכים</h3>
        <div style={grid}>
          <Field label="לוגו למסמכים">
            <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
              {f.logo && <img src={f.logo} alt="" style={{ height: 40, maxWidth: 120, objectFit: 'contain' }} />}
              <label className="mg-btn ghost sm" style={{ cursor: 'pointer' }}>{f.logo ? 'החלף' : 'העלה'}
                <input type="file" accept="image/*" hidden onChange={e => {
                  const file = e.target.files?.[0]; if (!file) return;
                  const img = new Image(); const url = URL.createObjectURL(file);
                  img.onload = () => { const k = Math.min(1, 400 / img.width, 160 / img.height); const c = document.createElement('canvas');
                    c.width = Math.round(img.width * k); c.height = Math.round(img.height * k); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
                    set('logo', c.toDataURL('image/png')); URL.revokeObjectURL(url); };
                  img.src = url; e.target.value = ''; }} /></label>
              {f.logo && <button type="button" className="mg-btn ghost sm" onClick={() => set('logo', '')}>הסר</button>}
            </div></Field>
          <Field label="מצב">
            <select value={f.docMode || 'test'} onChange={e => set('docMode', e.target.value)} disabled={!cloud}>
              <option value="test">ניסיון (T-, לא לצורכי מס)</option><option value="live">אמיתי</option></select></Field>
          <Field label="מספר ראשון למסמכים אמיתיים"><input inputMode="numeric" value={f.docStart || 1} disabled={hasLive}
            onChange={e => set('docStart', e.target.value.replace(/\D/g, ''))} /></Field>
        </div>
        {!cloud && <div className="mg-note" style={{ marginTop: 10 }}>מסמכים אמיתיים אפשריים רק כשהמערכת מחוברת לענן. מסמך מס לא יכול להישמר רק בדפדפן.</div>}
        {cloud && f.docMode === 'live' && <label style={{ display: 'flex', gap: 8, alignItems: 'flex-start', marginTop: 10, fontSize: 14 }}>
          <input type="checkbox" style={{ width: 'auto', marginTop: 3 }} checked={!!f.docApproved} onChange={e => set('docApproved', e.target.checked)} />
          <span>רואה החשבון שלי אישר להפיק מסמכי מס מהמערכת הזו. מסמך אמיתי לא נמחק ולא נערך, והמספור שלו רץ ברצף.</span></label>}
        {hasLive && <div className="mg-note" style={{ marginTop: 10 }}>כבר הופקו מסמכים אמיתיים, ולכן המספר הראשון נעול.</div>}
      </div>
      {cloud && <div style={{ marginTop: 12 }}>
        <Field label="בעלים · גישה מלאה (אימיילים, מופרדים בפסיק)">
          <input dir="ltr" value={f.ownersText} onChange={e => set('ownersText', e.target.value)} /></Field>
        <div style={{ marginTop: 10 }}><Field label="מפיקי מסמכים · מסמכים ולקוחות בלבד (אימיילים, מופרדים בפסיק)">
          <input dir="ltr" value={f.clerksText} onChange={e => set('clerksText', e.target.value)} /></Field></div>
        <div style={{ marginTop: 10 }}><Field label="צפייה בלבד · למשל רואה החשבון (אימיילים, מופרדים בפסיק)">
          <input dir="ltr" value={f.viewersText} onChange={e => set('viewersText', e.target.value)} /></Field></div>
      </div>}
      <div className="mg-note" style={{ marginTop: 12 }}>
        <b>קישור לחנות:</b> ההזמנות ששולמו בחנות נכנסות לספר הזה כהכנסות, עם מספרי החשבוניות, בקריאה בלבד.
        מזהה החנות הוא מה שמופיע בכתובת הקונסולה אחרי <span dir="ltr">/t/</span>. לחנות הראשית זה <b dir="ltr">main</b>. משאירים ריק לעסק שאינו חנות.<br />
        שני עסקים עם אותו ע.מ. מדווחים מע״מ יחד, ובדף "כל העסקים" הם מאוחדים בדוח המע״מ.
        {cloud && ' רואה החשבון נכנס עם משתמש משלו ("משתמש חדש" במסך הכניסה) ורואה רק את הספרים שבהם הוא מופיע.'}
      </div>
    </Box>
  );
}

/* ---------------------------------------------------------- backup & cloud */
/* The signing certificate and its password, from the app: both are kept only on the server. */
export function CertUpload({ server, flash, onDone, book }) {
  const [file, setFile] = useState(null);
  const [pass, setPass] = useState('');
  const [busy, setBusy] = useState(false);
  const needPass = !(server.password && !server.passFromApp);
  const send = async () => {
    setBusy(true);
    try { const r = await fnCall({ action: 'cert', p12: b64(await file.arrayBuffer()), pass });
          flash(`התעודה נשמרה · ${r.cert.name} · מעכשיו כל PDF נחתם`); setFile(null); setPass(''); onDone?.(); }
    catch (x) { flash(x.message === 'wrong-password' ? 'הסיסמה לא פותחת את התעודה. בדוק אותה ונסה שוב.' : x.message === 'password' ? 'צריך את הסיסמה של קובץ התעודה.'
                : x.message === 'owners only' ? 'רק בעל עסק יכול להעלות תעודה.' : 'העלאת התעודה נכשלה · ' + x.message); }
    setBusy(false);
  };
  const makeSelf = async () => {
    if (!window.confirm('ליצור תעודת חתימה עצמית?\n\nהמסמכים ייחתמו ויהיו מוגנים מפני שינוי, אבל אצל הלקוח יופיע "לא ניתן לאמת את זהות החותם", כי אין גורם מאשר מאחוריה. כשתגיע תעודה מגורם מאשר, מעלים אותה כאן והיא מחליפה את זו.')) return;
    setBusy(true);
    try { const r = await fnCall({ action: 'cert-self', name: book?.legalName || book?.name || '', taxId: book?.taxId || '' });
          flash(`נוצרה תעודה עצמית · ${r.cert.name} · מעכשיו כל PDF נחתם`); onDone?.(); }
    catch (x) { flash(x.message === 'env-password' ? 'בשרת מוגדרת סיסמה ב-Netlify (SIGN_P12_PASSWORD); צריך להסיר אותה כדי ליצור תעודה מכאן.' : 'יצירת התעודה נכשלה · ' + x.message); }
    setBusy(false);
  };
  return <div data-tour="cert-upload" style={{ display: 'grid', gap: 8, marginTop: 10, maxWidth: 520 }}>
    {server.cert?.self && <div className="mg-note warn" style={{ fontSize: 14 }}>🔏 <b>תעודה עצמית</b>: המסמכים נחתמים ומוגנים מפני שינוי, אבל הזהות לא מאומתת בידי גורם מאשר. כדאי להחליף בתעודה מקומסיין או מפרסונל איי.די.</div>}
    {!server.sign && !file && <button className="mg-btn" style={{ justifySelf: 'start', background: '#1f4e79' }} disabled={busy} onClick={makeSelf}>{busy ? 'יוצר…' : '✨ צור תעודה עצמית עכשיו'}</button>}
    <label className="mg-btn ghost" style={{ cursor: 'pointer', justifySelf: 'start' }}>📄 {file ? file.name : (server.sign ? 'בחר תעודה חדשה' : 'בחר קובץ תעודה')} (.pfx / .p12)
      <input type="file" accept=".p12,.pfx,application/x-pkcs12" hidden onChange={e => { setFile(e.target.files?.[0] || null); e.target.value = ''; }} /></label>
    {file && <>{needPass && <Field label="הסיסמה של קובץ התעודה"><input type="password" dir="ltr" autoComplete="off" value={pass} onChange={e => setPass(e.target.value)} /></Field>}
      <button className="mg-btn" style={{ justifySelf: 'start' }} disabled={busy || (needPass && !pass)} onClick={send}>{busy ? 'בודק…' : '🔐 שמור תעודה בשרת'}</button></>}
  </div>;
}
