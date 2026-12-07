/* Tizon Finance · settings (split from App.jsx; see core.jsx for what is shared) */
import React, { useState, useEffect } from 'react';
import { signOut } from 'firebase/auth';
import { BACKUP_KEY, BUILT_IN_CLOUD, CHANGES, CLOUD_KEY, DB, Field, LOCAL_KEY, LOCAL_ONLY_KEY, ROLES, TOURS, TOUR_CTX, TOUR_KEY, VERSION, bookKey, cloud, exportAll, fnCall, hasLocalData, heDate, importAll, local, lsGet, lsSet, parseFirebaseConfig, prefErr, roleOf, row, saveJSON, store, storeUser, tourState, verCmp } from '../core.jsx';
import { MailCard, PayCard } from './ledgers.jsx';
import { ArchiveCard, CertUpload, ItaCard, PinCard, StoreLinkForm } from './shell.jsx';

export function HelpView({ role, clerkOnly, onStart, flash }) {
  const [st, setSt] = useState(tourState);
  const ctxs = Object.keys(TOURS).filter(c => c !== 'help' && (!clerkOnly || ['docs', 'customers', 'items', 'help'].includes(c)));
  const setAll = (v) => { try { lsSet(TOUR_KEY, v); } catch { /* ignore */ } setSt(v); };
  return (
    <>
      <div className="mg-h" style={{ '--h1': '#8a6331', '--h2': '#c4a36e' }}>
        <div><h2>מדריך</h2><div className="sub">גרסה {VERSION} · סיור לכל מסך, ומה השתנה בכל גרסה</div></div>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(min(320px,100%),1fr))', gap: 16 }}>
        <div data-tour="help-list" className="mg-card">
          <h3 style={{ marginTop: 0 }}>ההדרכות</h3>
          <table className="mg-tbl"><tbody>
            {ctxs.map(c => {
              const steps = TOURS[c].filter(s => !s.roles || s.roles.includes(role));
              const seen = st[c];
              const fresh = seen && steps.some(s => verCmp(s.since, seen) > 0);
              return (
                <tr key={c}>
                  <td><b>{TOUR_CTX[c]}</b> {fresh && <span className="mg-chip ok">חדש</span>}
                    {!seen && <span className="mg-chip">טרם נצפה</span>}</td>
                  <td style={{ color: 'var(--muted)', fontSize: 13 }}>{steps.length} שלבים</td>
                  <td style={{ textAlign: 'left' }}><button className="mg-btn ghost sm keep" onClick={() => onStart(c)}>הצג</button></td>
                </tr>
              );
            })}
          </tbody></table>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div data-tour="help-auto" className="mg-card">
            <h3 style={{ marginTop: 0 }}>הדרכה אוטומטית</h3>
            <p style={{ marginTop: 0, fontSize: 14 }}>כשנכנסים למסך בפעם הראשונה, ההדרכה שלו רצה לבד. אחרי עדכון היא מציגה רק את מה שחדש.</p>
            <div style={row}>
              {st.off
                ? <button className="mg-btn sm keep" onClick={() => { setAll({ ...st, off: false }); flash('ההדרכות האוטומטיות הופעלו'); }}>הפעל הדרכות לבד</button>
                : <button className="mg-btn ghost sm keep" onClick={() => { setAll({ ...st, off: true }); flash('ההדרכות לא ירוצו לבד. הכפתור "?" עדיין זמין'); }}>כבה הדרכות לבד</button>}
              <button className="mg-btn ghost sm keep" onClick={() => { setAll({ off: false }); flash('כל ההדרכות יוצגו שוב'); }}>הצג שוב את כולן</button>
            </div>
          </div>
          <div data-tour="help-changes" className="mg-card">
            <h3 style={{ marginTop: 0 }}>מה השתנה</h3>
            {CHANGES.map(c => (
              <div key={c.v} style={{ marginBottom: 10 }}>
                <b>גרסה {c.v}</b>{c.date && <span style={{ color: 'var(--muted)', fontSize: 13 }}> · {c.date}</span>}
                <ul style={{ margin: '4px 0', paddingInlineStart: 20, lineHeight: 1.7, fontSize: 14 }}>{c.items.map((x, j) => <li key={j}>{x}</li>)}</ul>
              </div>
            ))}
          </div>
        </div>
      </div>
    </>
  );
}

/* Who can do what, in every business I own. Each change is saved to that
   business at once. A new person signs up with "משתמש חדש" in the same email. */
export function UsersView({ books, user, flash, onSave }) {
  const me = user.email.toLowerCase();
  const owned = books.filter(b => roleOf(b, me) === 'owner');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('clerk');
  const [pick, setPick] = useState(() => Object.fromEntries(owned.map(b => [b.id, true])));
  const people = {};
  owned.forEach(b => [['owners', 'owner'], ['clerks', 'clerk'], ['viewers', 'viewer']].forEach(([f, r]) =>
    (b[f] || []).forEach(e => { (people[e] = people[e] || {})[b.id] = r; })));
  const assign = async (b, e, r) => {
    e = e.trim().toLowerCase();
    if (e === me && r !== 'owner') { flash('אי אפשר להוריד את עצמך מבעלות'); return; }
    const without = (arr) => (arr || []).filter(x => x !== e);
    const nb = { ...b, owners: without(b.owners), clerks: without(b.clerks), viewers: without(b.viewers) };
    if (r) nb[{ owner: 'owners', clerk: 'clerks', viewer: 'viewers' }[r]].push(e);
    if (!nb.owners.length) { flash('לכל עסק צריך להישאר בעלים אחד לפחות'); return; }
    await onSave(nb);
  };
  const add = async () => {
    const e = email.trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e)) { flash('אימייל לא תקין'); return; }
    for (const b of owned.filter(b => pick[b.id])) await assign(b, e, role);
    setEmail(''); flash(`${e} נוסף`);
    /* The system sends no email of its own: an invitation ready to send. */
    const link = window.location.origin;
    window.location.href = `mailto:${e}?subject=${encodeURIComponent('הזמנה ל-Tizon Finance')}&body=${encodeURIComponent(
      `שלום,\n\nהוספתי אותך כ${ROLES[role]} ב-Tizon Finance.\nנכנסים כאן: ${link}\nבוחרים "משתמש חדש", נרשמים עם האימייל הזה (${e}) ובוחרים סיסמה.\n\n${user.email}`)}`;
  };
  return (
    <>
      <div className="mg-h"><div><h2>משתמשים והרשאות</h2><div className="sub">מי נכנס לאיזה עסק, ומה מותר לו לעשות</div></div></div>
      <div data-tour="users-add" className="mg-card" style={{ marginBottom: 16 }}>
        <h3 style={{ marginTop: 0 }}>הוספת משתמש</h3>
        <div style={row}>
          <Field label="אימייל"><input dir="ltr" value={email} onChange={e => setEmail(e.target.value)} placeholder="name@example.com" /></Field>
          <Field label="תפקיד"><select value={role} onChange={e => setRole(e.target.value)}>
            {Object.entries(ROLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
        </div>
        <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', margin: '10px 0' }}>
          {owned.map(b => <label key={b.id} style={{ display: 'flex', gap: 6, alignItems: 'center', fontSize: 14 }}>
            <input type="checkbox" style={{ width: 'auto' }} checked={!!pick[b.id]} onChange={e => setPick(p => ({ ...p, [b.id]: e.target.checked }))} />{b.name}</label>)}
        </div>
        <button className="mg-btn" disabled={!email.trim() || !owned.some(b => pick[b.id])} onClick={add}>＋ הוסף</button>
        <div className="mg-note" style={{ marginTop: 12, fontSize: 13, lineHeight: 1.8 }}>
          <b>בעלים</b>: הכול. · <b>מפיק מסמכים</b>: מפיק מסמכים ומנהל לקוחות, בלי הכנסות, הוצאות, דוחות והגדרות. · <b>צפייה בלבד</b>: רואה הכול ומייצא, לא משנה דבר (לרואה החשבון).<br />
          המשתמש החדש נכנס למערכת ובוחר "משתמש חדש" עם אותו אימייל. כדי שיוכל גם לשלוח מסמכים חתומים, צריך להוסיף את האימייל שלו גם ל-<span dir="ltr">ALLOWED_EMAILS</span> ב-Netlify.
        </div>
      </div>
      <div data-tour="users-table" className="mg-tblwrap"><table className="mg-tbl">
        <thead><tr><th>משתמש</th>{owned.map(b => <th key={b.id}>{b.name}</th>)}</tr></thead>
        <tbody>
          {Object.keys(people).sort((a, b) => (a === me ? -1 : b === me ? 1 : a.localeCompare(b))).map(e => (
            <tr key={e}><td dir="ltr" style={{ textAlign: 'right' }}><b>{e}</b>{e === me && <span className="mg-chip" style={{ marginInlineStart: 6 }}>את/ה</span>}</td>
              {owned.map(b => (
                <td key={b.id}><select value={people[e][b.id] || ''} disabled={e === me} style={{ width: 'auto' }}
                  onChange={ev => assign(b, e, ev.target.value || null)}>
                  <option value="">— אין גישה —</option>{Object.entries(ROLES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></td>
              ))}</tr>
          ))}
        </tbody>
      </table></div>
    </>
  );
}

export function SettingsView({ user, flash, onRestored, books, onStoreLogin, onStoreChanged, server, onServer }) {
  const [busy, setBusy] = useState(false);
  const [cfgText, setCfgText] = useState('');
  const lastBackup = lsGet(BACKUP_KEY, null);
  const linked = books.filter(b => b.tenant);
  const [storeEmail, setStoreEmail] = useState(undefined);
  useEffect(() => { if (linked.length) storeUser().then(u => setStoreEmail(u ? u.email : null)); }, [linked.length]);

  const backup = async () => {
    setBusy(true);
    try {
      const data = await exportAll(user.email);
      const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
      saveJSON(`tizon-books-backup-${stamp}.json`, data);
      lsSet(BACKUP_KEY, new Date().toISOString());
      flash(`הגיבוי ירד · ${data.books.length} עסקים`);
    } catch (e) { flash('הגיבוי נכשל · ' + (e?.message || '')); }
    setBusy(false);
  };
  const restore = async (file) => {
    if (!file) return;
    setBusy(true);
    try {
      const r = await importAll(JSON.parse(await file.text()), cloud ? user.email : '');
      flash(`שוחזרו ${r.books} עסקים ו-${r.records} רשומות`); onRestored();
    } catch (e) { flash('השחזור נכשל · ' + (e?.message || '')); }
    setBusy(false);
  };
  const connect = () => {
    const c = parseFirebaseConfig(cfgText);
    if (!c) { flash('לא זיהיתי apiKey ו-projectId בטקסט שהודבק'); return; }
    if (c.projectId === 'tizonshoponline' && !window.confirm('זה הפרויקט של החנות. המערכת צריכה פרויקט נפרד. להמשיך בכל זאת?')) return;
    lsSet(CLOUD_KEY, c); localStorage.removeItem(LOCAL_ONLY_KEY); location.reload();
  };
  const moveUp = async () => {
    if (!window.confirm('להעתיק את כל הנתונים שנשמרו במחשב הזה לענן?')) return;
    setBusy(true);
    try {
      const data = await exportAll('', local);
      /* A business that is already in the cloud under the same name is filled in, not made twice. */
      const there = await DB.books(user.email).catch(() => []);
      data.books = data.books.map(b => { const t = there.find(x => bookKey(x) === bookKey(b)); return t ? { ...t, data: b.data } : b; });
      const r = await importAll(data, user.email);
      try { localStorage.removeItem(LOCAL_KEY); } catch { /* ignore */ }
      flash(`הועברו ${r.books} עסקים ו-${r.records} רשומות לענן`); onRestored();
    } catch (e) { flash('ההעברה נכשלה · ' + (e?.code || e?.message || '')); }
    setBusy(false);
  };

  return (
    <>
      <div className="mg-h" style={{ '--h1': '#8a6331', '--h2': '#c4a36e' }}>
        <div><h2>גיבוי וענן</h2><div className="sub">גרסה {VERSION} · {cloud ? `מחובר לענן · ${cloud.cfg.projectId}` : 'הנתונים נשמרים במחשב הזה'}</div></div>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(min(320px,100%),1fr))', gap: 16 }}>
        <div data-tour="set-backup" className="mg-card">
          <h3 style={{ marginTop: 0 }}>גיבוי</h3>
          <p style={{ marginTop: 0 }}>קובץ אחד עם כל העסקים וכל הרשומות. אפשר לשחזר ממנו בכל מחשב, גם אחרי מעבר לענן.</p>
          <div style={{ fontSize: 13, color: 'var(--muted)', marginBottom: 10 }}>
            גיבוי אחרון מהמכשיר הזה: {lastBackup ? heDate(lastBackup.slice(0, 10)) : 'עוד לא'}</div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button className="mg-btn" disabled={busy} onClick={backup}>⬇ הורד גיבוי</button>
            <label className="mg-btn ghost" style={{ cursor: 'pointer' }}>⬆ שחזר מגיבוי
              <input type="file" accept=".json,application/json" hidden onChange={e => { restore(e.target.files?.[0]); e.target.value = ''; }} /></label>
          </div>
          <div className="mg-note" style={{ marginTop: 12 }}>שחזור מוסיף ומעדכן רשומות לפי המזהה שלהן. הוא לא מוחק רשומות שכבר קיימות.</div>
        </div>

        <div data-tour="set-sign" className="mg-card">
          <h3 style={{ marginTop: 0 }}>חתימה דיגיטלית ושליחה</h3>
          {!server ? (
            <p style={{ marginTop: 0 }}>שירות החתימה לא זמין באתר הזה. הוא פועל רק כשהמערכת מותקנת מ-GitHub (לא בגרירת zip), לפי המדריך המצורף.</p>
          ) : (
            <>
              <div style={{ lineHeight: 1.9, fontSize: 14 }}>
                <div>{server.sign ? '✓' : '✗'} תעודת חתימה {server.cert ? <>· <b>{server.cert.name}</b> · מנפיק: {server.cert.issuer} · בתוקף עד {heDate(server.cert.expires.slice(0, 10))}</> : server.certError ? `· שגיאה: ${server.certError}` : '· לא הועלתה'}</div>
                <div>{server.mail ? '✓' : '✗'} שליחת מייל (SMTP){server.mail ? '' : ' · בלעדיה מורידים PDF חתום ושולחים בעצמכם'}</div>
              </div>
              {cloud && <CertUpload server={server} flash={flash} onDone={onServer} book={(books || []).find(b => (b.owners || []).includes(String(user?.email || '').toLowerCase())) || (books || [])[0]} />}
              {!server.sign && <div className="mg-note" style={{ marginTop: 10, fontSize: 14, lineHeight: 1.7 }}>
                <b>מאיפה מביאים תעודה:</b> חשבונית שנשלחת דיגיטלית צריכה חתימה אלקטרונית מאובטחת. מזמינים מגורם מאשר בישראל, <a href="https://www.comsign.co.il" target="_blank" rel="noreferrer">קומסיין</a> או <a href="https://www.personalid.co.il" target="_blank" rel="noreferrer">פרסונל איי.די</a>, תעודה <b>כקובץ</b> (‎.pfx / .p12, "תעודה רכה" לחתימה אוטומטית של מסמכים), לא כרטיס חכם. את הקובץ והסיסמה שלו מעלים כאן.</div>}
              {server.sign && server.cert && Date.parse(server.cert.expires) - Date.now() < 30 * 86400000 &&
                <div className="mg-note warn" style={{ marginTop: 10 }}>התעודה פגה בקרוב. כדאי לחדש מול הגורם המאשר.</div>}
            </>
          )}
          <div className="mg-note" style={{ marginTop: 12 }}>התעודה נשמרת בשרת בלבד ולא עוברת בדפדפן אחרי ההעלאה. הסיסמה שלה נשמרת בנפרד, בהגדרות של Netlify.</div>
        </div>

        <PinCard flash={flash} />
        <ItaCard server={server} books={books} user={user} flash={flash} />
        <MailCard server={server} flash={flash} onServer={onServer} />
        <PayCard server={server} books={books} user={user} flash={flash} onServer={onServer} />
        <ArchiveCard books={books} user={user} server={server} flash={flash} />

        <div data-tour="set-store" className="mg-card">
          <h3 style={{ marginTop: 0 }}>חיבור לחנות</h3>
          {!linked.length ? (
            <p style={{ marginTop: 0 }}>אף עסק לא מקושר לחנות. מקשרים בהגדרות העסק, בשדה "מזהה החנות".</p>
          ) : (
            <>
              <p style={{ marginTop: 0 }}>מקושרים: {linked.map(b => <b key={b.id}>{b.name} (<span dir="ltr">{b.tenant}</span>) </b>)}</p>
              {server?.store?.linked ? <>
                <p><span className="mg-chip ok">מחובר בכל המכשירים</span> דרך השרת, כ-<b dir="ltr">{server.store.email}</b>. אין צורך להתחבר לחנות בכל מכשיר.</p>
                <button className="mg-btn ghost" onClick={async () => { if (!window.confirm('לנתק את החיבור הקבוע לחנות? כל מכשיר יצטרך להתחבר בעצמו.')) return;
                  try { await fnCall({ action: 'store-link', unlink: true }); onServer?.(); onStoreChanged(); flash('החיבור הקבוע נותק'); } catch (e) { flash('הניתוק נכשל · ' + e.message); } }}>נתק חיבור קבוע</button>
              </> : <>
                <p>{storeEmail === undefined ? 'בודק…' : storeEmail ? <>מחובר לחנות כ-<b dir="ltr">{storeEmail}</b>, במכשיר הזה בלבד.</> : 'לא מחובר לחנות במכשיר הזה.'}</p>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <button className="mg-btn" onClick={onStoreLogin}>{storeEmail ? 'החלף משתמש' : 'התחבר לחנות'}</button>
                  {storeEmail && <button className="mg-btn ghost" onClick={async () => { await signOut(store().auth); setStoreEmail(null); onStoreChanged(); flash('התנתקת מהחנות'); }}>התנתק מהחנות</button>}
                </div>
                {server && cloud && <StoreLinkForm flash={flash} onDone={() => { onServer?.(); setTimeout(onStoreChanged, 400); }} />}
              </>}
            </>
          )}
          <div className="mg-note" style={{ marginTop: 12 }}>קריאה בלבד: הזמנות ששולמו ומספרי חשבוניות. המערכת לא כותבת לחנות דבר.</div>
        </div>

        <div data-tour="set-cloud" className="mg-card">
          <h3 style={{ marginTop: 0 }}>ענן</h3>
          {!cloud ? (
            <>
              {BUILT_IN_CLOUD && <div className="mg-note warn" style={{ marginBottom: 12 }}>
                המכשיר הזה נותק מהענן של Tizon Finance.{' '}
                <button className="mg-btn sm" onClick={() => { localStorage.removeItem(LOCAL_ONLY_KEY); location.reload(); }}>חזרה לענן</button></div>}
              <p style={{ marginTop: 0 }}>
                כרגע הכול נשמר בדפדפן הזה בלבד. כדי לעבוד מכל מכשיר, מחברים פרויקט Firebase <b>נפרד</b>, לא הפרויקט של החנות:
              </p>
              <ol style={{ paddingInlineStart: 18, lineHeight: 1.8, fontSize: 14, marginTop: 0 }}>
                <li>ב-console.firebase.google.com יוצרים פרויקט חדש, למשל tizon-books.</li>
                <li>Authentication ← Sign-in method ← מפעילים Email/Password.</li>
                <li>Firestore Database ← Create database.</li>
                <li>Firestore ← Rules ← מדביקים את הקובץ firestore.rules שמגיע עם המערכת ← Publish.</li>
                <li>Project settings ← Your apps ← Web ← מעתיקים את ה-firebaseConfig ומדביקים כאן.</li>
              </ol>
              <textarea rows={6} dir="ltr" value={cfgText} onChange={e => setCfgText(e.target.value)}
                        placeholder={'const firebaseConfig = {\n  apiKey: "…",\n  projectId: "…",\n  …\n};'} />
              <div style={{ marginTop: 10 }}><button className="mg-btn" disabled={!cfgText.trim()} onClick={connect}>חבר לענן</button></div>
              <div className="mg-note" style={{ marginTop: 12 }}>הנתונים שכבר נשמרו במחשב לא נמחקים. אחרי הכניסה לענן יופיע כפתור להעביר אותם.</div>
            </>
          ) : (
            <>
              <p style={{ marginTop: 0 }}>מחובר לפרויקט <b dir="ltr">{cloud.cfg.projectId}</b> כ-<b dir="ltr">{user.email}</b>.</p>
              {prefErr
                ? <div className="mg-note bad" style={{ marginBottom: 12 }}>ההגדרות האישיות לא מסתנכרנות בין המכשירים ({prefErr}). צריך לפרסם את firestore.rules העדכני מהריפו (Firestore ← Rules ← Publish).</div>
                : <div className="mg-note" style={{ marginBottom: 12 }}>כל הנתונים וההגדרות נשמרים בענן ועוברים לכל מכשיר שנכנסים ממנו. במכשיר נשארים רק נעילת הקוד וההתחברות לחנות.</div>}
              {hasLocalData() && (
                <div className="mg-note warn" style={{ marginBottom: 12 }}>
                  יש במחשב הזה נתונים מלפני המעבר לענן.{' '}
                  <button className="mg-btn sm" disabled={busy} onClick={moveUp}>העבר אותם לענן</button></div>
              )}
              <button className="mg-btn ghost" onClick={() => { if (window.confirm('לנתק את הענן במכשיר הזה? הנתונים בענן נשארים שם.')) { localStorage.removeItem(CLOUD_KEY); if (BUILT_IN_CLOUD) lsSet(LOCAL_ONLY_KEY, true); location.reload(); } }}>
                נתק את הענן במכשיר הזה</button>
            </>
          )}
        </div>
      </div>
    </>
  );
}
