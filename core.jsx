/* ============================================================================
   Tizon Finance · הנהלת חשבונות לכל העסקים
   A standalone app. It touches nothing of the store: not its code, not its
   Firebase, not its rules.

   Two ways to keep the data:
     · on this computer (the default) — works the moment it is opened, with
       a backup file that can be downloaded and restored at any time;
     · in its own Firebase project — pasted in under "גיבוי וענן", and from
       then on the data is in the cloud, behind a login, on every device.

   Every business is a "book":
     books/{book}                   name, dealer type, VAT, tax id, owners
     books/{book}/incomes/{id}      income
     books/{book}/expenses/{id}     expenses and their deductible VAT
     books/{book}/suppliers/{id}    who is paid
     books/{book}/banktx/{id}       bank statement lines and their matches

   A book can be linked to the store (tenants/{t} in the store's Firebase):
   its paid orders are then read as income. Read-only — see store() below.
   ==========================================================================*/
import { setDoc, doc, getDoc, initializeFirestore, getDocs, collection, deleteDoc, updateDoc, runTransaction, query, where } from 'firebase/firestore';
import { initializeApp } from 'firebase/app';
import { getAuth, onAuthStateChanged, createUserWithEmailAndPassword, signInWithEmailAndPassword, sendPasswordResetEmail, signOut } from 'firebase/auth';
import React, { useState, useMemo, useEffect, useRef } from 'react';
import LOGO from './logo.png';
import MARK from './mark.png';
import { BookView } from './screens/book.jsx';
import { planFromJSON, textToPlan } from './screens/coach.jsx';
import { DupCard, planCustomers, sameCustomer, saveCustomers } from './screens/customers.jsx';
import { docHTML } from './screens/docs.jsx';
import { AllView, CoachView, LaunchView } from './lazy.jsx';
import { SearchView } from './lazy.jsx';
import { HelpView, SettingsView, UsersView } from './lazy.jsx';
import { BookForm, StoreLogin, TourOverlay, Welcome, WhatsNew, tourSteps } from './screens/shell.jsx';
import { makeArchive } from './screens/unified.jsx';

export const VERSION = '1.53.9';

export const BUILD_DATE = '30.09.26';

export const OLD_ERP_URL = 'https://tizon-event-default-rtdb.firebaseio.com/tizon_live_data.json';

export const CLOUD_KEY = 'tzbooks_cloud';

export const LOCAL_KEY = 'tzbooks_data';

export const BACKUP_KEY = 'tzbooks_lastbackup';

/* ------------------------------------------------------------- storage */
export const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch { return d; } };

export const lsSet = (k, v) => { localStorage.setItem(k, JSON.stringify(v)); if (SYNCED.includes(k)) prefPush(k, v); };

/* Settings that follow the user to every device, kept in prefs/{uid} in the
   cloud: the software registration, the tours and what's new, and when the
   weekly backup and monthly archive were last sent (so two devices do not
   send them twice). They are also kept in this browser, so everything keeps
   working offline. The device lock (PIN) follows too, so every device asks
   for the same code. The store is linked for every device on the server. */
export const SYNCED = ['tzbooks_coach', 'tzbooks_software', 'tzbooks_archive', 'tzbooks_autobk', 'tzbooks_lastbackup', 'tzbooks_tours', 'tzbooks_seen_version', 'tzbooks_pin', 'tzbooks_taxprofile', 'tzbooks_launch', 'tzbooks_plandone', 'tzbooks_menu'];

/* Removed on one device, removed on all: kept in the cloud as false. */
export const lsDel = (k) => { try { localStorage.removeItem(k); } catch { /* ignore */ } if (SYNCED.includes(k)) prefPush(k, false); };

export let prefUid = null, prefQueue = {}, prefTimer = null, prefErr = '';

export function prefPush(k, v) {
  if (!prefUid || !cloud) return;
  prefQueue[k] = v === undefined ? null : v;
  clearTimeout(prefTimer);
  prefTimer = setTimeout(async () => {
    const out = { ...prefQueue, updatedAt: new Date().toISOString() }; prefQueue = {};
    try { await setDoc(doc(cloud.db, 'prefs', prefUid), clean(out), { merge: true }); prefErr = ''; }
    catch (e) { prefErr = e?.code || 'error'; console.warn('prefs sync', e); }
  }, 600);
}

/* After login: what is in the cloud wins; a first device uploads what it has. */
export async function prefPull(user) {
  if (!cloud || !user?.uid) return;
  prefUid = user.uid;
  try {
    const snap = await withTimeout(getDoc(doc(cloud.db, 'prefs', prefUid)), 8000);
    const remote = snap.exists() ? snap.data() : {};
    const up = {};
    for (const k of SYNCED) {
      if (remote[k] === false) localStorage.removeItem(k);
      else if (remote[k] !== undefined && remote[k] !== null) localStorage.setItem(k, JSON.stringify(remote[k]));
      else { const v = lsGet(k, undefined); if (v !== undefined) up[k] = v; }
    }
    if (Object.keys(up).length) { await setDoc(doc(cloud.db, 'prefs', prefUid), clean({ ...up, updatedAt: new Date().toISOString() }), { merge: true }); }
    prefErr = '';
  } catch (e) { prefErr = e?.code || 'error'; console.warn('prefs pull', e); }
}

/* The cloud. BUILT_IN_CLOUD is the books' own Firebase project (tizonfinance),
   so every device connects by itself and only asks for a login. These values
   are public by design: what protects the data is the login and
   firestore.rules. A device can still choose to work locally ("נתק"), and a
   project pasted in the settings takes precedence. */
export const BUILT_IN_CLOUD = {
  apiKey: 'AIzaSyAOph6_Dr2ChyEi2iFF4yDT-p9jk3uDd3k',
  authDomain: 'tizonfinance.firebaseapp.com',
  projectId: 'tizonfinance',
  storageBucket: 'tizonfinance.firebasestorage.app',
  messagingSenderId: '438117852802',
  appId: '1:438117852802:web:9ef80f02c71901c16b769b',
};

export const LOCAL_ONLY_KEY = 'tzbooks_local_only';

export let cloud = null;

export const cloudCfg = lsGet(CLOUD_KEY, null) || (lsGet(LOCAL_ONLY_KEY, false) ? null : BUILT_IN_CLOUD);

if (cloudCfg?.apiKey && cloudCfg?.projectId) {
  try {
    const app = initializeApp(cloudCfg);
    cloud = { db: initializeFirestore(app, { experimentalAutoDetectLongPolling: true }), auth: getAuth(app), cfg: cloudCfg };
  } catch (e) { console.warn('cloud config', e); }
}

export const MODE = cloud ? 'cloud' : 'local';

export const hasLocalData = () => Object.keys(lsGet(LOCAL_KEY, {})).length > 0;

/* One small interface over both, addressed by path ("books", "books/x/expenses"). */
export const kidsOf = (o, path) => Object.keys(o).filter(k => k.startsWith(path + '/') && !k.slice(path.length + 1).includes('/'));

export const local = {
  async list(path) { const o = lsGet(LOCAL_KEY, {}); return kidsOf(o, path).map(k => ({ ...o[k], id: k.split('/').pop() })); },
  async put(path, id, data) {
    const o = lsGet(LOCAL_KEY, {}); o[path + '/' + id] = data;
    try { lsSet(LOCAL_KEY, o); } catch { throw new Error('האחסון בדפדפן מלא. עבור לענן או מחק נתונים ישנים.'); }
  },
  async del(path, id) { const o = lsGet(LOCAL_KEY, {}); delete o[path + '/' + id]; lsSet(LOCAL_KEY, o); },
  async get(path, id) { const o = lsGet(LOCAL_KEY, {}); const v = o[path + '/' + id]; return v ? { ...v, id } : null; },
  async books() { return this.list('books'); },
  async patch(path, id, fields) { const o = lsGet(LOCAL_KEY, {}); o[path + '/' + id] = { ...(o[path + '/' + id] || {}), ...fields }; lsSet(LOCAL_KEY, o); },
  /* The next number and the document, written together. */
  async issue(bookId, key, start, rec) {
    const o = lsGet(LOCAL_KEY, {});
    if (o[`books/${bookId}/documents/${rec.id}`]) return o[`books/${bookId}/documents/${rec.id}`];
    const ck = `books/${bookId}/counters/${key}`;
    const n = Math.max(Number(o[ck]?.next) || 0, start);
    const d = { ...rec, number: n };
    o[`books/${bookId}/documents/${rec.id}`] = d; o[ck] = { next: n + 1 };
    lsSet(LOCAL_KEY, o);
    return d;
  },
};

export const remote = {
  async list(path) { const s = await getDocs(collection(cloud.db, ...path.split('/'))); return s.docs.map(d => ({ ...d.data(), id: d.id })); },
  put: (path, id, data) => setDoc(doc(cloud.db, ...path.split('/'), id), data),
  del: (path, id) => deleteDoc(doc(cloud.db, ...path.split('/'), id)),
  /* One record: one read, where a list reads every record in the collection. */
  async get(path, id) { const s = await getDoc(doc(cloud.db, ...path.split('/'), id)); return s.exists() ? { ...s.data(), id } : null; },
  patch: (path, id, fields) => updateDoc(doc(cloud.db, ...path.split('/'), id), fields),
  /* In one transaction, so two devices can never take the same number and a
     failed write never leaves a gap. */
  issue(bookId, key, start, rec) {
    const ck = doc(cloud.db, 'books', bookId, 'counters', key);
    const dk = doc(cloud.db, 'books', bookId, 'documents', rec.id);
    return runTransaction(cloud.db, async (tx) => {
      /* The same document tried again after a timeout: it was already issued. */
      const was = await tx.get(dk);
      if (was.exists()) return { ...was.data(), id: rec.id };
      const snap = await tx.get(ck);
      const n = Math.max(snap.exists() ? Number(snap.data().next) || 0 : 0, start);
      const d = { ...rec, number: n };
      tx.set(ck, { next: n + 1 });
      tx.set(dk, d);
      return d;
    });
  },
  /* Books I own, and books I was given to read (an accountant). */
  async books(email) {
    const e = email.toLowerCase();
    const [own, clerk, view] = await Promise.all([
      getDocs(query(collection(cloud.db, 'books'), where('owners', 'array-contains', e))),
      getDocs(query(collection(cloud.db, 'books'), where('clerks', 'array-contains', e))).catch(() => ({ docs: [] })),
      getDocs(query(collection(cloud.db, 'books'), where('viewers', 'array-contains', e))).catch(() => ({ docs: [] })),
    ]);
    const m = {}; [...own.docs, ...clerk.docs, ...view.docs].forEach(d => { m[d.id] = { ...d.data(), id: d.id }; });
    return Object.values(m);
  },
};

export const DB = cloud ? remote : local;

export const quotaMsg = 'המכסה היומית של מסד הנתונים (Firebase) נגמרה. היא מתחדשת כל יום ב-10:00 בבוקר. כדי שזה לא יקרה: Firebase ← תוכנית Blaze.';

/* Firestore's errors, in words. resource-exhausted is the free plan's daily quota. */
export const dbErr = (e) => { const c = e?.code || '';
  if (/resource-exhausted/.test(c) || /quota/i.test(e?.message || '')) return 'המכסה היומית של מסד הנתונים (Firebase) נגמרה. היא מתחדשת כל יום ב-10:00 בבוקר; עד אז אי אפשר לשמור. כדי שזה לא יקרה: Firebase ← תוכנית Blaze (תשלום לפי שימוש, בפועל אגורות).';
  if (/unavailable|deadline/.test(c)) return 'אין חיבור למסד הנתונים כרגע. בדוק את האינטרנט ונסה שוב.';
  if (/permission/.test(c)) return 'אין הרשאה לשמור כאן (בדוק שאתה מחובר כבעל העסק).';
  return c || e?.message || ''; };

/* ------------------------------------------------------------ the store */
/* The store's own Firebase. Signed in with the same user as the store's
   console, so the store's existing rules decide what can be read — its
   orders, documents and customers, for whoever runs it.
   It writes in exactly one place, storeAddCustomer() below: a NEW customer,
   on an explicit press, never overwriting a record that is already there.
   Nothing else in this code writes to the store. */
export const STORE_FB = {
  apiKey: "AIzaSyDiXMoYgZfMKV5vL58Viyxuztl3RI3DsB0",
  authDomain: "tizonshoponline.firebaseapp.com",
  projectId: "tizonshoponline",
  storageBucket: "tizonshoponline.firebasestorage.app",
  messagingSenderId: "310366165947",
  appId: "1:310366165947:web:2e92ebe528b1c4d256829e"
};

export let storeConn = null;

export function store() {
  if (!storeConn) {
    const app = initializeApp(STORE_FB, 'store');
    storeConn = { db: initializeFirestore(app, { experimentalAutoDetectLongPolling: true }), auth: getAuth(app) };
  }
  return storeConn;
}

/* Who is signed in to the store on this device, once Firebase has looked. */
export const storeUser = () => new Promise(res => { const un = onAuthStateChanged(store().auth, u => { un(); res(u || null); }); });

/* The store's own id for a customer — its docId() of the email — so a later
   purchase with the same email lands on the same record. */
export const storeDocId = (s) => String(s || '').trim().toLowerCase().replace(/[^a-z0-9._-]/g, '_').slice(0, 90);

/* The store's id of a shop is a short word ("main"). A web address typed in
   its place (https://www.drzilber.com/) means the one shop, "main". */
export const tenantId = (v) => { const t = String(v || '').trim(); return !t ? '' : /[/:.]/.test(t) ? 'main' : t; };

/* When the store is linked on the server, every device reads it through there
   and needs no store login of its own. */
export let statusP = null;

export const serverStatus = (fresh) => (fresh || !statusP) ? (statusP = fnStatus()) : statusP;

export const storeViaServer = async () => !!(cloud && (await serverStatus())?.store?.linked);

export async function storeAddCustomer(tenant, c) {
  tenant = tenantId(tenant);
  if (await storeViaServer()) return (await fnCall({ action: 'store-add-customer', tenant, customer: c })).id;
  let id = storeDocId(c.email) || ('c_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6));
  /* Only ever a new record: if the id is taken, a new one, never an update. */
  for (let i = 0; i < 3; i++) {
    const ex = await getDoc(doc(store().db, 'tenants', tenant, 'customers', id));
    if (!ex.exists()) break;
    id = (storeDocId(c.email) || 'c') + '_' + Math.random().toString(36).slice(2, 7);
  }
  const rec = clean({
    name: c.name, email: c.email || '', phone: c.phone || '',
    address: [c.address, c.city].filter(Boolean).join(', '),
    notes: 'נוסף מ-Tizon Finance', createdAt: todayIso(), source: 'tizon-books',
  });
  await setDoc(doc(store().db, 'tenants', tenant, 'customers', id), rec);
  return id;
}

export async function storeRead(tenant, name) {
  tenant = tenantId(tenant);
  if (await storeViaServer()) return (await fnCall({ action: 'store-read', tenant, name })).rows || [];
  const s = await getDocs(collection(store().db, 'tenants', tenant, name));
  return s.docs.map(d => ({ ...d.data(), id: d.id }));
}

export const COLS = ['incomes', 'expenses', 'suppliers', 'banktx', 'documents', 'counters', 'log', 'customers', 'items', 'payreqs', 'archive', 'recurring', 'custpack', 'retainers', 'remind', 'standing', 'ccrecon'];

/* History imported from iCount is kept packed: a few hundred documents to a
   record in books/{book}/archive, instead of one record each. Thousands of
   old documents then cost a handful of reads each time a business opens,
   not thousands (the free plan allows 50,000 reads a day). They are read
   only, so nothing is lost by packing them; in memory they are ordinary
   documents. */
export const ARCH_BYTES = 600 * 1024;

export const utf8Len = (s) => new TextEncoder().encode(s).length;

export function archiveDocs(chunks) {
  const by = new Map();
  (chunks || []).filter(c => c.kind === 'documents').sort((a, b) => String(a.updatedAt || '').localeCompare(String(b.updatedAt || '')) || String(a.id).localeCompare(String(b.id)))
    .forEach(c => { try { JSON.parse(c.data || '[]').forEach(d => by.set(d.id, { ...d, _arch: true })); } catch { /* a damaged chunk is skipped */ } });
  /* One copy of each document, even if a write was cut off between two generations of the pack. */
  return [...by.values()];
}

/* A new generation of the pack is written in full before the old one is
   removed: if the connection drops halfway, the old pack is still whole and
   reading merges the two without doubling. */
export async function archiveWrite(bookId, docs, oldChunks = []) {
  const col = bookCol(bookId, 'archive');
  const list = [...new Map([...docs].map(({ _arch, ...d }) => [d.id, d])).values()]
    .sort((a, b) => (a.date || '').localeCompare(b.date || '') || String(a.id).localeCompare(String(b.id)));
  const chunks = []; let cur = [], size = 2;
  for (const d of list) {
    const j = JSON.stringify(d), n = utf8Len(j) + 1;
    if (cur.length && size + n > ARCH_BYTES) { chunks.push(cur); cur = []; size = 2; }
    cur.push(j); size += n;
  }
  if (cur.length) chunks.push(cur);
  const old = oldChunks.filter(c => c.kind === 'documents');
  const datas = chunks.map(c => '[' + c.join(',') + ']');
  /* Nothing changed: nothing to write. */
  if (old.length === datas.length && datas.every(d => old.some(c => c.data === d))) return list.length;
  const gen = Date.now().toString(36), at = new Date().toISOString();
  for (let i = 0; i < datas.length; i++)
    await withTimeout(col.put(`docs_${gen}_${String(i).padStart(3, '0')}`, { kind: 'documents', n: chunks[i].length, data: datas[i], gen, updatedAt: at }), 30000);
  for (const c of old) await col.del(c.id).catch(() => {});
  return list.length;
}

/* Adds imported documents to the packed history, without doubling. */
export async function archiveAdd(bookId, data, docs) {
  /* The pack as stored now, not as loaded: the history may still be arriving in the background. */
  const fresh = await withTimeout(bookCol(bookId, 'archive').list(), 30000).catch(() => null);
  /* Never write the pack without having read it: it would replace what is there. */
  if (!fresh) throw new Error('archive not loaded');
  data = { ...data, archive: fresh };
  const have = archiveDocs(data.archive);
  const ids = new Set(have.map(d => d.id));
  const all = [...have, ...docs.filter(d => !ids.has(d.id))];
  await archiveWrite(bookId, all, data.archive || []);
  return all.length - have.length;
}

/* Imported documents still kept one per record (before this version) move into the pack, once. */
export async function archiveMigrate(book, data, onStep) {
  const loose = (data.documents || []).filter(d => d.series === 'import' && !d._arch);
  if (!loose.length) return 0;
  await archiveAdd(book.id, data, loose);
  let n = 0;
  for (let i = 0; i < loose.length; i += 25) {
    await Promise.all(loose.slice(i, i + 25).map(d => bookCol(book.id, 'documents').del(d.id).then(() => n++).catch(() => {})));
    onStep?.(Math.min(i + 25, loose.length), loose.length);
  }
  return n;
}

/* ---------------------------------------------------- packed customers
   Customers are kept the way the history is: in a few large records
   (custpack), so opening a business reads a handful of records instead of
   one per customer (thousands, from the store). What changes after the pack
   is written stays one record per customer, as before; a customer removed
   from the pack is marked { _del: true } there. Reading is the pack, then
   those records on top. When enough of them gather, the owner's next visit
   packs everything again. */
export const CUST_REPACK_AT = 150;

export function custMerge(pack, loose) {
  const by = new Map();
  (pack || []).filter(c => c.kind === 'customers').sort((a, b) => String(a.updatedAt || '').localeCompare(String(b.updatedAt || '')) || String(a.id).localeCompare(String(b.id)))
    .forEach(c => { try { JSON.parse(c.data || '[]').forEach(x => by.set(x.id, x)); } catch { /* a damaged chunk is skipped */ } });
  for (const r of loose || []) { if (r._del) by.delete(r.id); else by.set(r.id, r); }
  return [...by.values()];
}

/* The customers as the screens use them: put adds or changes one record, del marks it removed. */
export const custCol = (bookId) => ({
  list: async () => { const [p, l] = await Promise.all([DB.list(`books/${bookId}/custpack`), DB.list(`books/${bookId}/customers`)]); return custMerge(p, l); },
  get: (id) => DB.get(`books/${bookId}/customers`, id),
  put: (id, data) => DB.put(`books/${bookId}/customers`, id, data),
  del: (id) => DB.put(`books/${bookId}/customers`, id, { _del: true, updatedAt: new Date().toISOString() }),
});

/* Everything into a new pack, then the old pack and the single records go. */
export async function custRepack(bookId, onStep) {
  const pc = bookCol(bookId, 'custpack'), lc = bookCol(bookId, 'customers');
  const [old, loose] = await Promise.all([withTimeout(pc.list(), 30000), withTimeout(lc.list(), 60000)]);
  const all = custMerge(old, loose).map(({ _arch, ...c }) => c).sort((a, b) => String(a.id).localeCompare(String(b.id)));
  const chunks = []; let cur = [], size = 2;
  for (const c of all) { const j = JSON.stringify(c), n = utf8Len(j) + 1; if (cur.length && size + n > ARCH_BYTES) { chunks.push(cur); cur = []; size = 2; } cur.push(j); size += n; }
  if (cur.length) chunks.push(cur);
  const gen = Date.now().toString(36), at = new Date().toISOString();
  for (let i = 0; i < chunks.length; i++)
    await withTimeout(pc.put(`cust_${gen}_${String(i).padStart(3, '0')}`, { kind: 'customers', n: chunks[i].length, data: '[' + chunks[i].join(',') + ']', gen, updatedAt: at }), 30000);
  /* The new pack is whole: now the old one and the single records can go. */
  for (const c of old) await pc.del(c.id).catch(() => {});
  let n = 0;
  for (let i = 0; i < loose.length; i += 25) {
    await Promise.all(loose.slice(i, i + 25).map(r => lc.del(r.id).then(() => n++).catch(() => {})));
    onStep?.(Math.min(i + 25, loose.length), loose.length);
  }
  return { packed: all.length, chunks: chunks.length, removed: n };
}

export const bookCol = (bookId, name) => ({
  list: () => DB.list(`books/${bookId}/${name}`),
  get: (id) => DB.get(`books/${bookId}/${name}`, id),
  put: (id, data) => DB.put(`books/${bookId}/${name}`, id, data),
  del: (id) => DB.del(`books/${bookId}/${name}`, id),
});

export const listBooks = (email) => DB.books(email);

export const putBook = (b) => DB.put('books', b.id, b);

export const delBook = (id) => DB.del('books', id);

/* Everything, as one file: every book with its records. Same shape from
   either storage, and restorable into either. */
export async function exportAll(email, src = DB) {
  const books = await src.books(email);
  const out = { app: 'tizon-books', version: VERSION, exportedAt: new Date().toISOString(), books: [] };
  for (const b of books) {
    const data = {};
    for (const c of COLS) data[c] = await src.list(`books/${b.id}/${c}`);
    out.books.push({ ...b, data });
  }
  return out;
}

export async function importAll(file, me) {
  if (!file || file.app !== 'tizon-books' || !Array.isArray(file.books)) throw new Error('זה לא קובץ גיבוי של המערכת');
  let n = 0;
  for (const bk of file.books) {
    const { data = {}, ...b } = bk;
    const owners = [...new Set([...(b.owners || []), ...(me ? [me.toLowerCase()] : [])])];
    await putBook(clean({ ...b, owners }));
    /* What is there now wins where going back would lose something: an issued
       document is never replaced by an older copy of itself, a counter never
       goes back, and the packed history is merged rather than overwritten. */
    const now = {};
    for (const c of ['documents', 'counters']) now[c] = await bookCol(b.id, c).list().catch(() => []);
    for (const c of COLS.filter(c => c !== 'archive')) for (const r of (data[c] || [])) {
      const { id, ...rest } = r;
      if (c === 'documents' && now.documents.some(x => x.id === id)) continue;
      if (c === 'counters') { const was = now.counters.find(x => x.id === id); if (was && Number(was.next) >= Number(rest.next)) continue; }
      // Payment pages are written only by the server in the cloud; a restore skips them there.
      try { await bookCol(b.id, c).put(id, clean(rest)); n++; } catch (e) { if (c !== 'payreqs') throw e; }
    }
    const packed = archiveDocs(data.archive || []);
    if (packed.length) n += await archiveAdd(b.id, {}, packed);
  }
  return { books: file.books.length, records: n };
}

export function saveJSON(name, obj) {
  const blob = new Blob([JSON.stringify(obj, null, 1)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/* The config Firebase shows under Project settings, pasted as it is — the
   whole <script> block, the object, or JSON. */
export function parseFirebaseConfig(text) {
  const out = {};
  ['apiKey', 'authDomain', 'projectId', 'storageBucket', 'messagingSenderId', 'appId'].forEach(k => {
    const m = String(text).match(new RegExp(`["']?${k}["']?\\s*:\\s*["']([^"']+)["']`));
    if (m) out[k] = m[1];
  });
  return out.apiKey && out.projectId ? out : null;
}

export const KINDS = { store: 'חנות', clinic: 'קליניקה', platform: 'פלטפורמה', other: 'אחר' };

export const DEALERS = { exempt: 'עוסק פטור', licensed: 'עוסק מורשה', company: 'חברה בע״מ' };

export const INC_CATS = ['טיפולים', 'ייעוץ', 'סדנאות וקורסים', 'מנויים ורישיונות', 'מוצרים', 'הרצאות', 'אחר'];

export const EXP_CATS = ['מלאי וחומרי גלם', 'שכירות', 'שיווק ופרסום', 'ציוד', 'שכר', 'ביטוח', 'רכב ונסיעות',
                  'תוכנה ומנויים', 'משלוחים', 'עמלות סליקה', 'הנהלת חשבונות', 'אחר'];

export const PAY_METHODS = ['העברה בנקאית', 'כרטיס אשראי', 'ביט', 'פייבוקס', 'מזומן', 'צ׳ק', 'הוראת קבע'];

export const BOOK_COLORS = ['#8a6331', '#3f7a2a', '#2b4bb8', '#8a2450', '#35318a', '#1f5a5a'];

/* ------------------------------------------------------------------ helpers */
export const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/* The minus sign stays in front of the shekel sign inside Hebrew text. */
/* The minus is tied to the sum (a word joiner after it): in a narrow card the
   browser broke the line after "-", and a loss read as "-" on one line and a
   positive sum on the next. */
export const fmt = (n) => (r2(n) < 0 ? '\u200E-\u2060' : '') + '₪' + Math.abs(r2(n)).toLocaleString('en-US', { maximumFractionDigits: 2 });

export const pad = (n) => String(n).padStart(2, '0');

/* Dates as the business sees them: Israel time, not UTC (at 01:30 on the 1st
   UTC is still in the previous month, and so would the VAT period be). */
export const IL_TZ = 'Asia/Jerusalem';

export const ilDate = (d) => { try { return new Date(d).toLocaleDateString('sv-SE', { timeZone: IL_TZ }); } catch { const x = new Date(d); return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`; } };

export const todayIso = () => ilDate(Date.now());

export const thisMonth = () => todayIso().slice(0, 7);

export const clean = (o) => JSON.parse(JSON.stringify(o));

export const uid = (p = 'id') => p + '_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

export const withTimeout = (p, ms = 15000) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);

export function d10(v) {
  if (!v) return '';
  const s = String(v).trim();
  /* A moment in time (with its hour and zone) falls on its day in Israel. */
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}.*(Z|[+-]\d{2}:?\d{2})$/.test(s)) { const t = Date.parse(s); if (!isNaN(t)) return ilDate(t); }
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const m = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})/);
  if (m) return `${m[3].length === 2 ? '20' + m[3] : m[3]}-${pad(m[2])}-${pad(m[1])}`;
  const t = Date.parse(s);
  return isNaN(t) ? '' : ilDate(t);
}

export const heDate = (d) => d ? d.split('-').reverse().join('/') : '—';

export const monthName = (ym) => {
  const [y, m] = ym.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('he-IL', { month: 'short', year: '2-digit' });
};

export const addMonths = (ym, k) => {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(y, m - 1 + k, 1);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`;
};

/* Israeli bi-monthly VAT periods start on odd months: Jan–Feb, Mar–Apr … */
export const biStart = (ym) => { const [y, m] = ym.split('-').map(Number); return `${y}-${pad(m % 2 ? m : m - 1)}`; };

export const inMonths = (date, from, to) => { const m = (date || '').slice(0, 7); return m >= from && m <= to; };

export const vatOf = (gross, rate) => rate > 0 ? r2(gross * rate / (100 + rate)) : 0;

export const num = (s) => {
  let t = String(s ?? '').replace(/[₪,\s]/g, '');
  let neg = false;
  if (/^\(.*\)$/.test(t)) { neg = true; t = t.slice(1, -1); }
  if (/-$/.test(t)) { neg = true; t = t.slice(0, -1); }
  const n = parseFloat(t);
  return isNaN(n) ? NaN : (neg ? -Math.abs(n) : n);
};

/* Who I am in a business. On this computer only (no cloud) there is one user,
   and they own everything. */
export const ROLES = { owner: 'בעלים', clerk: 'מפיק מסמכים', viewer: 'צפייה בלבד' };

export const roleOf = (book, email) => {
  if (!cloud) return 'owner';
  const e = String(email || '').toLowerCase();
  return (book?.owners || []).includes(e) ? 'owner' : (book?.clerks || []).includes(e) ? 'clerk' : 'viewer';
};

export const rateOf = (book) => book?.dealerType === 'exempt' ? 0 : (Number(book?.vatRate) || 0);

export const paidOnPage = (o) => o?.paidVia === 'icount' || o?.payProvider === 'icountpay';

export const isPaidOrder = (o) => o && o.payStatus === 'paid' && o.status !== 'cancelled';

export function downloadCSV(name, rows) {
  const body = rows.map(r => r.map(c => {
    const s = String(c ?? '');
    return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }).join(',')).join('\n');
  const blob = new Blob(['﻿' + body], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

export function splitLine(line, sep) {
  const out = []; let cur = ''; let q = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    /* A quote opens a quoted field only at its start: inside a word it is a
       Hebrew abbreviation typed with a plain quote (מק"ט, מע"מ). */
    if (ch === '"') {
      if (q) { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; }
      else if (!cur.trim()) q = true; else cur += '"';
    }
    else if (ch === sep && !q) { out.push(cur.trim()); cur = ''; }
    else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

/* A bank statement CSV into { date, desc, amount }. Israeli banks split money
   out and in (חובה / זכות); others use one signed column. */
export function parseBankCSV(text) {
  const lines = text.replace(/\r/g, '').split('\n').filter(l => l.trim());
  if (!lines.length) return [];
  const sep = [',', ';', '\t'].map(s => [s, lines[0].split(s).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = lines.map(l => splitLine(l, sep));
  const hi = rows.findIndex(r => r.some(c => /תאריך|date/i.test(c)));
  const head = hi >= 0 ? rows[hi] : null;
  const col = (re) => head ? head.findIndex(c => re.test(c)) : -1;
  const cDate = col(/תאריך|date/i), cDesc = col(/תיאור|פרטים|הפעולה|description|details/i);
  const cDebit = col(/חובה|debit|חיוב/i), cCredit = col(/זכות|credit|זיכוי/i);
  const cAmt = col(/סכום|amount/i);
  const out = [];
  rows.slice(hi >= 0 ? hi + 1 : 0).forEach(r => {
    const date = d10(cDate >= 0 ? r[cDate] : r.find(c => d10(c) && /\d/.test(c)));
    if (!date) return;
    let amount = NaN;
    if (cDebit >= 0 || cCredit >= 0) {
      const dr = cDebit >= 0 ? num(r[cDebit]) : NaN, cr = cCredit >= 0 ? num(r[cCredit]) : NaN;
      amount = (isNaN(cr) ? 0 : Math.abs(cr)) - (isNaN(dr) ? 0 : Math.abs(dr));
      if (isNaN(dr) && isNaN(cr)) amount = NaN;
    } else if (cAmt >= 0) amount = num(r[cAmt]);
    else amount = r.map(num).find((n, i) => !isNaN(n) && !d10(r[i]));
    if (isNaN(amount) || amount === 0) return;
    const desc = cDesc >= 0 ? r[cDesc]
      : r.filter(c => isNaN(num(c)) && !d10(c)).sort((a, b) => b.length - a.length)[0] || '';
    out.push({ date, desc: String(desc).slice(0, 120), amount: r2(amount) });
  });
  return out;
}

/* ------------------------------------------------------- business lines
   One business (one tax id, one numbering, one VAT file) with several lines
   of activity: the clinic, herbs, the online store, courses. Every income
   and expense belongs to a line, so each line has its own income, costs and
   profit, without splitting the business for tax. A document's line comes
   from what it says (its own line), else from its items or words in its
   lines, else the main line; store orders go to the store's line; an expense
   to its own line, its supplier's, or the shared costs. */
export const SegCtx = React.createContext({ segs: [], main: '' });

export const SEG_DEF = ['קליניקה', 'צמחים', 'חנות מקוונת', 'קורסים'];

export const SEG_SHARED = 'משותף';

export const SEG_WORDS_DEF = { 'צמחים': 'צמח פורמול תמצית טינקטור קפסול אבקת שמן' , 'קורסים': 'קורס סדנ הרצא השתלמות' };

export const segsOf = (book) => (Array.isArray(book?.segs) ? book.segs : []).map(s => String(s || '').trim()).filter(Boolean);

export const segOn = (book) => segsOf(book).length > 1;

export const segMain = (book) => segsOf(book).includes(book?.segDefault) ? book.segDefault : segsOf(book)[0] || '';

export const segStore = (book) => segsOf(book).includes(book?.storeSeg) ? book.storeSeg : (segsOf(book).find(s => /חנות|אתר|אונליין|מקוונ/.test(s)) || segMain(book));

export const segWords = (book) => segsOf(book).map(s => [s, String((book?.segWords || {})[s] ?? SEG_WORDS_DEF[s] ?? '').split(/[\s,]+/).map(w => w.trim()).filter(w => w.length > 1)]).filter(([, w]) => w.length);

export function segIndex(book, data) {
  const byId = {}, byName = {}, sup = {};
  (data?.items || []).forEach(it => { if (it.seg) { byId[it.id] = it.seg; byName[normName(it.name)] = it.seg; } });
  (data?.suppliers || []).forEach(s => { if (s.seg) sup[s.id] = s.seg; });
  return { byId, byName, sup, words: segWords(book) };
}

export const lineSeg = (book, idx, l) => {
  if (l.itemId && idx.byId[l.itemId]) return idx.byId[l.itemId];
  const n = normName(l.desc); if (idx.byName[n]) return idx.byName[n];
  const hit = idx.words.find(([, ws]) => ws.some(w => n.includes(w)));
  return hit ? hit[0] : '';
};

/* A document's share per line of activity, by its lines' amounts. */
export function docSegs(d, book, idx) {
  const segs = segsOf(book), main = segMain(book);
  if (d.seg && segs.includes(d.seg)) return { [d.seg]: 1 };
  const w = {}; let tot = 0;
  (d.lines || []).forEach(l => { const amt = Math.abs((Number(l.qty) || 0) * (Number(l.price) || 0)); if (!amt) return;
    const s = lineSeg(book, idx, l) || main; w[s] = (w[s] || 0) + amt; tot += amt; });
  if (!tot) { const hit = idx.words.find(([, ws]) => ws.some(x => normName(d.desc || '').includes(x))); return { [hit ? hit[0] : main]: 1 }; }
  Object.keys(w).forEach(k => { w[k] = w[k] / tot; });
  return w;
}

export const segsLabel = (split) => Object.entries(split || {}).sort((a, b) => b[1] - a[1]).map(([k, v]) => v < 0.999 ? `${k} ${Math.round(v * 100)}%` : k).join(' · ');

/* The line picker in the forms; nothing when the business has one line. */
export function SegField({ value, onChange, shared, auto, label = 'תחום פעילות' }) {
  const { segs, main } = React.useContext(SegCtx);
  if (segs.length < 2) return null;
  return <Field label={label}><select value={value || ''} onChange={e => onChange(e.target.value)}>
    {auto && <option value="">{auto === true ? 'אוטומטי (לפי הפריטים)' : auto}</option>}
    {shared && <option value="">{SEG_SHARED} (לכל התחומים)</option>}
    {!auto && !shared && <option value="">{main} (ברירת מחדל)</option>}
    {segs.map(s => <option key={s} value={s}>{s}</option>)}</select></Field>;
}

/* Income, costs and profit per line of activity. Shared costs are shown on
   their own and, if asked, spread by each line's share of the income. */
export function SegmentsTab({ book, data, ledger, onSettings }) {
  const segs = segsOf(book);
  const ym = thisMonth(), y = ym.slice(0, 4);
  const [range, setRange] = useState('ytd');
  const [spread, setSpread] = useState(false);
  const [from, to] = range === 'month' ? [ym, ym] : range === 'last' ? [addMonths(ym, -1), addMonths(ym, -1)] : range === '12' ? [addMonths(ym, -11), ym] : [y + '-01', ym];
  const net = (r) => (r.gross || 0) - (r.vat || 0);
  const add = (o, k, v) => { o[k] = (o[k] || 0) + v; };
  const res = useMemo(() => {
    const inc = {}, exp = {}, cnt = {}, monthly = {};
    ledger.income.filter(r => inMonths(r.date, from, to)).forEach(r => Object.entries(r.segSplit || { [segMain(book)]: 1 }).forEach(([s, w]) => { add(inc, s, net(r) * w); add(cnt, s, w); }));
    ledger.outgo.filter(e => inMonths(e.date, from, to)).forEach(e => Object.entries(e.segSplit || { [SEG_SHARED]: 1 }).forEach(([s, w]) => add(exp, s, net(e) * w)));
    const m12 = Array.from({ length: 12 }, (_, i) => addMonths(ym, i - 11));
    ledger.income.filter(r => inMonths(r.date, m12[0], ym)).forEach(r => { const m = String(r.date).slice(0, 7);
      Object.entries(r.segSplit || { [segMain(book)]: 1 }).forEach(([s, w]) => { monthly[s] = monthly[s] || {}; add(monthly[s], m, net(r) * w); }); });
    const incTot = Object.values(inc).reduce((a, v) => a + v, 0), shared = exp[SEG_SHARED] || 0;
    const rows = [...segs, ...Object.keys(inc).filter(s => !segs.includes(s))].map(s => {
      const i = inc[s] || 0, e = exp[s] || 0, part = spread && incTot ? shared * i / incTot : 0;
      return { s, inc: r2(i), exp: r2(e + part), share: incTot ? i / incTot : 0, profit: r2(i - e - part), n: Math.round(cnt[s] || 0), months: m12.map(m => r2(monthly[s]?.[m] || 0)) };
    });
    return { rows, shared: r2(shared), incTot: r2(incTot), expTot: r2(Object.values(exp).reduce((a, v) => a + v, 0)), m12 };
  }, [ledger, from, to, spread, book]);
  /* What the clinic sold by item: the store's stock is not touched from here, so this is the list to update it by hand. */
  const sold = useMemo(() => {
    const idx = segIndex(book, data), out = {};
    (data.documents || []).filter(d => (d.series === 'live' || d.series === 'import') && !d.cancelled && ['305', '320', '400'].includes(d.type) && inMonths(d.date, from, to))
      .forEach(d => (d.lines || []).forEach(l => { const s = (segsOf(book).includes(d.seg) ? d.seg : '') || lineSeg(book, idx, l); if (!s || s === segStore(book) || s === segMain(book)) return;
        const k = normName(l.desc); out[k] = out[k] || { name: l.desc, seg: s, qty: 0, sum: 0 }; out[k].qty += Number(l.qty) || 0; out[k].sum += (Number(l.qty) || 0) * (Number(l.price) || 0); }));
    return Object.values(out).sort((a, b) => b.qty - a.qty).slice(0, 40);
  }, [data.documents, from, to, book, data.items]);
  if (segs.length < 2) return <div className="mg-card"><h3 style={{ marginTop: 0 }}>🧩 תחומי פעילות</h3>
    <p className="coach-p">העסק עוד לא מחולק לתחומים. מגדירים אותם פעם אחת (למשל קליניקה, צמחים, חנות מקוונת, קורסים), וכל הכנסה והוצאה משויכת לתחום.</p>
    {onSettings && <button className="mg-btn" onClick={onSettings}>הגדרת תחומים</button>}</div>;
  const max = Math.max(1, ...res.rows.flatMap(r => r.months));
  const COL = ['#2f7d5b', '#c08a3e', '#3b6ea8', '#8a5aa6', '#b3412f', '#5d8f8a', '#7a7a3a'];
  return (<div className="segs">
    <div className="mg-card">
      <div className="col-head"><h3 style={{ margin: 0 }}>🧩 תחומי פעילות</h3>
        <div className="col-filters" style={{ margin: 0 }}>{[['month', 'החודש'], ['last', 'חודש שעבר'], ['ytd', `מתחילת ${y}`], ['12', '12 חודשים']].map(([k, l]) =>
          <button key={k} className={'mg-chipbtn' + (range === k ? ' on' : '')} onClick={() => setRange(k)}>{l}</button>)}</div></div>
      <div data-tour="segs-cards" className="seg-cards">{res.rows.map((r, i) => <div key={r.s} className="seg-card" style={{ '--c': COL[i % COL.length] }}>
        <div className="sc-h"><i />{r.s}<small>{Math.round(r.share * 100)}%</small></div>
        <div className="sc-n"><span>הכנסות</span><b>{fmtRound(r.inc)}</b></div>
        <div className="sc-n"><span>הוצאות{spread ? ' (כולל חלק מהמשותף)' : ''}</span><b>{fmtRound(r.exp)}</b></div>
        <div className="sc-n sc-p"><span>רווח</span><b className={r.profit < 0 ? 'neg' : ''}>{fmtRound(r.profit)}</b></div>
        <div className="sc-bar"><i style={{ width: Math.round(r.share * 100) + '%' }} /></div></div>)}</div>
      <div className="seg-foot">
        <span>הוצאות משותפות (שכירות, טלפון וכד׳): <b>{fmtRound(res.shared)}</b></span>
        <label className="col-test" style={{ margin: 0 }}><input type="checkbox" checked={spread} onChange={e => setSpread(e.target.checked)} /> לחלק את המשותף לפי חלק בהכנסות</label>
        <span>סה״כ: הכנסות <b>{fmtRound(res.incTot)}</b> · הוצאות <b>{fmtRound(res.expTot)}</b> · רווח <b>{fmtRound(res.incTot - res.expTot)}</b></span></div>
      <div className="mg-hint">לפני מע״מ. הכנסה בלי תחום הולכת ל"{segMain(book)}"; הזמנות מהאתר ל"{segStore(book)}"; הוצאה בלי תחום ל"{SEG_SHARED}". {onSettings && <button className="mg-linkish" onClick={onSettings}>הגדרות התחומים</button>}</div>
    </div>
    <div className="mg-card"><h3 style={{ marginTop: 0 }}>📈 הכנסות לפי תחום · 12 חודשים</h3>
      <div className="seg-chart">{res.m12.map((m, mi) => <div key={m} className="sg-col" title={m}>
        <div className="sg-stack">{res.rows.map((r, i) => r.months[mi] > 0 && <i key={r.s} style={{ height: (r.months[mi] / max * 100) + '%', background: COL[i % COL.length] }} title={`${r.s}: ${fmtRound(r.months[mi])}`} />)}</div>
        <small>{m.slice(5)}</small></div>)}</div>
      <div className="seg-legend">{res.rows.map((r, i) => <span key={r.s}><i style={{ background: COL[i % COL.length] }} />{r.s}</span>)}</div>
    </div>
    {sold.length > 0 && <div className="mg-card"><h3 style={{ marginTop: 0 }}>🌿 נמכר בקליניקה לפי פריט</h3>
      <p className="mg-hint" style={{ marginTop: 0 }}>מה יצא מהמלאי בלי לעבור באתר. המלאי של החנות לא מתעדכן מכאן; זו הרשימה לעדכון ידני.</p>
      <div className="sold-list">{sold.map(x => <div key={x.name} className="sr-row"><div><b>{x.name}</b><small>{x.seg}</small></div><span>{x.qty} יח׳ · {fmtRound(x.sum)}</span></div>)}</div></div>}
  </div>);
}

/* The settings: the lines, the main one, the store's, and words that put a document line in a line of activity. */
export function SegSettings({ book, flash, data, siblings = [], onMerge }) {
  const [segs, setSegs] = useState(() => segsOf(book).length ? segsOf(book) : []);
  const [nw, setNw] = useState('');
  const savePatch = async (p) => { try { await DB.patch('books', book.id, clean(p)); Object.assign(book, p); flash('נשמר'); } catch (e) { flash('השמירה נכשלה · ' + dbErr(e)); } };
  const saveSegs = (list) => { setSegs(list); savePatch({ segs: list }); };
  const on = segs.length > 1;
  return (<div>
    {!on && <><p className="coach-p" style={{ marginTop: 0 }}>מחלקים את העסק לתחומים כדי לראות הכנסות, הוצאות ורווח לכל תחום, בלי לפצל את העסק מול רשות המסים (מספור אחד, מע״מ אחד).</p>
      <button className="mg-btn sm" onClick={() => { saveSegs(SEG_DEF); savePatch({ segs: SEG_DEF, segDefault: SEG_DEF[0], storeSeg: 'חנות מקוונת' }); }}>הפעל עם: {SEG_DEF.join(', ')}</button></>}
    {on && <>
      <div className="seg-edit">{segs.map((s, i) => <span key={s + i} className="seg-pill">
        <input value={s} onChange={e => { const n = [...segs]; n[i] = e.target.value; setSegs(n); }} onBlur={() => saveSegs(segs.map(x => x.trim()).filter(Boolean))} />
        <button aria-label="הסר" onClick={() => { if (window.confirm(`להסיר את "${s}"? רשומות שסומנו בו יעברו לברירת המחדל.`)) saveSegs(segs.filter((_, j) => j !== i)); }}>✕</button></span>)}
        <span className="seg-pill add"><input value={nw} placeholder="תחום חדש" onChange={e => setNw(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && nw.trim()) { saveSegs([...segs, nw.trim()]); setNw(''); } }} />
          <button disabled={!nw.trim()} onClick={() => { saveSegs([...segs, nw.trim()]); setNw(''); }}>＋</button></span></div>
      <div className="col-grid">
        <Field label="הכנסה בלי תחום הולכת ל"><select value={segMain(book)} onChange={e => savePatch({ segDefault: e.target.value })}>{segs.map(s => <option key={s}>{s}</option>)}</select></Field>
        <Field label="הזמנות מהאתר הולכות ל"><select value={segStore(book)} onChange={e => savePatch({ storeSeg: e.target.value })}>{segs.map(s => <option key={s}>{s}</option>)}</select></Field>
      </div>
      <div className="mg-hint">מילים שמשייכות שורה במסמך לתחום (גם במסמכים שנמשכו מ-iCount): אם תיאור השורה מכיל אחת מהן.</div>
      <div className="col-grid">{segs.map(s => <Field key={s} label={`מילים ל"${s}"`}><input defaultValue={(book.segWords || {})[s] ?? SEG_WORDS_DEF[s] ?? ''} placeholder="מילה, מילה"
        onBlur={e => savePatch({ segWords: { ...(book.segWords || {}), [s]: e.target.value } })} /></Field>)}</div>
      <div className="mg-hint">אפשר גם לשייך פריט לתחום (בעריכת פריט), ספק (בעריכת ספק), וכל מסמך או הוצאה בטופס שלהם.</div>
    </>}
    {siblings.length > 0 && onMerge && <div className="mg-note" style={{ marginTop: 12 }}>
      <b>עוד עסק עם אותו מספר עוסק:</b> {siblings.map(x => x.book.name).join(', ')}. מבחינת רשות המסים זה עסק אחד.
      {siblings.map(x => <div key={x.book.id} className="combine-opts">
        <button className="mg-btn sm" onClick={() => onMerge({ ...x, simple: true })}>🔗 שילוב פשוט, כמו ב-iCount</button>
        <span>הכול במקום אחד, וההכנסות מהחנות מסומנות "🛒 חנות". בלי העתקות ובלי חלוקה לתחומים.</span>
        <button className="mg-btn ghost sm" onClick={() => onMerge(x)}>איחוד מלא עם תחומים</button>
        <span>מעתיק לכאן גם הוצאות, ספקים ולקוחות של "{x.book.name}", עם דוח לפי תחום.</span></div>)}</div>}
  </div>);
}

/* The simple way, as in iCount: one business sees everything, and the store's
   sales are marked as the store's. Nothing is copied: this business takes the
   link to the store, and the other one is hidden (and can come back with the
   same undo as a full merge). */
export async function combineSimple(main, sib) {
  if (sib.tenant && main.tenant && main.tenant !== sib.tenant) throw new Error(`"${main.name}" כבר מחובר לחנות אחרת. אפשר לשלב רק כשיש חנות אחת.`);
  const prev = { tenant: main.tenant || '', storeSeg: main.storeSeg || '', segs: segsOf(main), segDefault: main.segDefault || '' };
  if (sib.tenant && !main.tenant) { await DB.patch('books', main.id, { tenant: sib.tenant }); main.tenant = sib.tenant; }
  await DB.patch('books', sib.id, { mergedInto: main.id, mergedAt: new Date().toISOString(), mergedSimple: true, mergePrev: prev }); sib.mergedInto = main.id; sib.mergedSimple = true;
}

/* Undoing a merge: what was copied from the merged business is removed from
   the business it went into (each copy carries mergedFrom), the store link and
   lines go back to how they were, and the merged business shows again. */
export async function unmergeBook(sib, target, onStep) {
  const tid = target.id;
  for (const k of ['suppliers', 'items', 'incomes', 'expenses', 'banktx', 'recurring', 'retainers', 'standing', 'customers']) {
    onStep?.(k);
    const list = await withTimeout(bookCol(tid, k).list(), 30000);
    for (const r of list.filter(r => r.mergedFrom === sib.id)) await withTimeout(bookCol(tid, k).del(r.id), 15000);
  }
  onStep?.('היסטוריית מסמכים');
  const arch = await withTimeout(bookCol(tid, 'archive').list(), 30000);
  const have = archiveDocs(arch), keep = have.filter(d => d.mergedFrom !== sib.id);
  if (keep.length !== have.length) await archiveWrite(tid, keep, arch);
  const prev = sib.mergePrev;
  const patch = prev ? { tenant: prev.tenant, storeSeg: prev.storeSeg, segs: prev.segs, segDefault: prev.segDefault }
    : (sib.tenant && target.tenant === sib.tenant ? { tenant: '' } : {});
  if (Object.keys(patch).length) { await DB.patch('books', tid, patch); Object.assign(target, patch); }
  await DB.patch('books', sib.id, { mergedInto: '', mergedAt: '', mergedSimple: false, unmergedAt: new Date().toISOString() }); sib.mergedInto = ''; sib.mergedSimple = false;
}

export function CombineBox({ main, sib, sibData, flash, onClose, onDone }) {
  const [busy, setBusy] = useState(false), [err, setErr] = useState(''), [done, setDone] = useState(false);
  const own = sibData ? { exp: (sibData.expenses || []).length, inc: (sibData.incomes || []).length, live: (sibData.documents || []).filter(d => d.series === 'live').length } : null;
  const run = async () => { setBusy(true); setErr(''); try { await combineSimple(main, sib); setDone(true); flash('השילוב הסתיים'); } catch (e) { setErr(e.message); } setBusy(false); };
  return (<div className="mg-mod" onClick={busy ? undefined : onClose}><div className="mg-mod-in" onClick={e => e.stopPropagation()}>
    <div className="mg-mod-h"><h3>שילוב פשוט: "{sib.name}" בתוך "{main.name}"</h3>{!busy && <button className="sf-x" onClick={onClose}>✕</button>}</div>
    <div className="mg-mod-b">
      {!done && <>
        <p className="coach-p" style={{ marginTop: 0 }}>כמו ב-iCount: <b>"{main.name}"</b> יראה את כל ההכנסות, וההזמנות מהאתר יסומנו <b>🛒 חנות</b>. אפשר לסנן "מהחנות" ברשימת ההכנסות.</p>
        <ul className="merge-list">
          <li>{sib.tenant ? `החיבור לאתר עובר ל"${main.name}".` : `ל"${sib.name}" אין חיבור לאתר; אם צריך, מחברים את "${main.name}" לחנות בהגדרות העסק.`}</li>
          <li>מסמכים מ-iCount כבר נמשכים ל"{main.name}". הזמנה מהאתר שיש לה חשבונית ב-iCount נספרת פעם אחת, ומסומנת כחנות.</li>
          <li>"{sib.name}" לא נמחק: הוא נשאר בתפריט עם הסימון "אוחד", ואפשר לבטל בלחיצה.</li>
        </ul>
        {own && (own.exp + own.inc) > 0 && <div className="mg-note warn">ב"{sib.name}" רשומות {own.exp ? (own.exp === 1 ? 'הוצאה אחת' : `${own.exp} הוצאות`) : ''}{own.exp && own.inc ? ' ו' : ''}{own.inc ? (own.inc === 1 ? 'הכנסה ידנית אחת' : `${own.inc} הכנסות ידניות`) : ''} שלא יופיעו ב"{main.name}". כדי לראות גם אותן כאן, בחר "איחוד מלא עם תחומים".</div>}
        {own && own.live > 0 && <div className="mg-note bad" style={{ marginTop: 8 }}>ב"{sib.name}" יש {own.live} מסמכים אמיתיים במספור משלו. כדאי לברר עם ששון לפני שמשלבים.</div>}
        {err && <div className="mg-note bad" style={{ marginTop: 8 }}>{err}</div>}
      </>}
      {done && <div className="mg-note">✅ שולב. "{main.name}" מציג עכשיו את כל ההכנסות, וההזמנות מהאתר מסומנות 🛒 חנות.</div>}
    </div>
    <div className="mg-mod-f">{!done ? <><button className="mg-btn" disabled={busy || !sibData} onClick={run}>{busy ? 'משלב…' : 'שלב עכשיו'}</button><button className="mg-btn ghost" disabled={busy} onClick={onClose}>ביטול</button></>
      : <button className="mg-btn" onClick={onDone}>סגור וטען מחדש</button>}</div>
  </div></div>);
}

/* Merging a business with the same tax id into this one: its records are
   copied here with its line of activity, the store link moves here, and the
   old business is kept (hidden) as it was. Nothing is deleted. A business
   that issued real documents of its own is not merged: two numberings under
   one tax id are a question for the accountant first. */
export async function mergeLineInto({ main, mainData, sib, sibData, seg, cols, onStep }) {
  const live = (sibData.documents || []).filter(d => d.series === 'live');
  if (live.length) throw new Error(`ב"${sib.name}" יש ${live.length} מסמכים אמיתיים במספור משלו. לפני איחוד צריך לברר עם רואה החשבון איך לטפל בשני המספורים.`);
  const tag = (r, k) => (k === 'expenses' || k === 'incomes' || k === 'items' || k === 'suppliers' || k === 'recurring') && !r.seg ? { ...r, seg } : r;
  const out = {};
  for (const k of ['suppliers', 'items', 'incomes', 'expenses', 'banktx', 'recurring', 'retainers', 'standing']) {
    const have = new Map((mainData[k] || []).map(r => [r.id, r]));
    const list = (sibData[k] || []).map(r => { const { _arch, ...x } = r; const id = have.has(x.id) && JSON.stringify(have.get(x.id)) !== JSON.stringify(x) ? 'm_' + x.id : x.id; return tag({ ...x, id, mergedFrom: sib.id }, k); });
    let n = 0;
    for (const r of list) { onStep?.(`${k}: ${++n}/${list.length}`); await withTimeout(cols[k].put(r.id, clean(r)), 15000); }
    out[k] = list.length;
  }
  onStep?.('לקוחות…');
  const cp = planCustomers(mainData.customers || [], sibData.customers || [], 'merge');
  if (cp.add.length + cp.upd.length) await saveCustomers(cols.customers, [...cp.add.map(c => ({ ...c, mergedFrom: sib.id })), ...cp.upd]);
  out.customers = cp.add.length;
  /* Imported history (from iCount): into this business's pack, without what it already has. */
  onStep?.('היסטוריית מסמכים…');
  const key = (d) => `${d.type}:${d.number}`;
  const mine = new Set((mainData.documents || []).filter(d => d.series === 'import').map(key));
  const docs = (sibData.documents || []).filter(d => d.series === 'import' && !mine.has(key(d))).map(({ _arch, ...d }) => ({ ...d, seg: d.seg || seg, mergedFrom: sib.id }));
  out.documents = docs.length ? await archiveAdd(main.id, {}, docs) : 0;
  onStep?.('חיבור לחנות…');
  const prev = { tenant: main.tenant || '', storeSeg: main.storeSeg || '', segs: segsOf(main), segDefault: main.segDefault || '' };
  const patchMain = { segs: [...new Set([...(segsOf(main).length ? segsOf(main) : SEG_DEF), seg])] };
  if (!segsOf(main).includes(main.segDefault)) patchMain.segDefault = patchMain.segs[0];
  if (sib.tenant && !main.tenant) { patchMain.tenant = sib.tenant; patchMain.storeSeg = seg; }
  else if (sib.tenant) patchMain.storeSeg = seg;
  await DB.patch('books', main.id, clean(patchMain)); Object.assign(main, patchMain);
  await DB.patch('books', sib.id, { mergedInto: main.id, mergedAt: new Date().toISOString(), mergedSeg: seg, mergePrev: prev }); sib.mergedInto = main.id;
  return out;
}

export function MergeBox({ main, mainData, sib, sibData, cols, flash, onClose, onDone, simple }) {
  if (simple) return <CombineBox main={main} sib={sib} sibData={sibData} flash={flash} onClose={onClose} onDone={onDone} />;
  const segs = segsOf(main).length ? segsOf(main) : SEG_DEF;
  const [seg, setSeg] = useState(() => sib.tenant ? (segs.find(s => /חנות|אתר|מקוונ/.test(s)) || segs[0]) : segs[0]);
  const [busy, setBusy] = useState(''), [err, setErr] = useState(''), [done, setDone] = useState(null);
  const live = (sibData?.documents || []).filter(d => d.series === 'live').length;
  const count = (k) => (sibData?.[k] || []).length;
  const run = async () => { setBusy('מתחיל…'); setErr('');
    try { const r = await mergeLineInto({ main, mainData, sib, sibData, seg, cols, onStep: setBusy }); setDone(r); flash('האיחוד הסתיים'); }
    catch (e) { setErr(e.message); } setBusy(''); };
  return (<div className="mg-mod" onClick={busy ? undefined : onClose}><div className="mg-mod-in" onClick={e => e.stopPropagation()}>
    <div className="mg-mod-h"><h3>איחוד "{sib.name}" לתוך "{main.name}"</h3>{!busy && <button className="sf-x" onClick={onClose}>✕</button>}</div>
    <div className="mg-mod-b">
      {!sibData && <div className="mg-empty">טוען את "{sib.name}"…</div>}
      {sibData && !done && <>
        <div className="mg-note warn" style={{ marginBottom: 10 }}>⚠ <b>"{main.name}" נשאר העסק הראשי.</b> "{sib.name}" יוסתר מהתפריט (כל הנתונים שלו נשמרים, ואפשר לבטל את האיחוד).
          {(sibData.documents || []).length > (mainData.documents || []).length && <> שים לב: ב"{sib.name}" יש יותר מסמכים מאשר כאן. אם הוא העסק המרכזי, בטל, פתח את "{sib.name}" ואחד משם.</>}</div>
        <p className="coach-p" style={{ marginTop: 0 }}>הרשומות של "{sib.name}" יועתקו לכאן ויסומנו בתחום שתבחר. {sib.tenant ? 'החיבור לחנות יעבור לכאן, וההזמנות מהאתר ייכנסו לתחום הזה. ' : ''}"{sib.name}" עצמו לא נמחק: הוא נשאר כמו שהוא, מוסתר מהתפריט.</p>
        <ul className="merge-list">
          <li>הכנסות ידניות: {count('incomes')} · הוצאות: {count('expenses')} · ספקים: {count('suppliers')} · פריטים: {count('items')}</li>
          <li>לקוחות: {count('customers')} (כפולים מתאחדים) · שורות בנק: {count('banktx')} · הוצאות קבועות: {count('recurring')}</li>
          <li>מסמכים מ-iCount: {(sibData.documents || []).filter(d => d.series === 'import').length} (מה שכבר קיים כאן לא יוכפל) · מסמכי ניסיון לא מועברים</li>
        </ul>
        <Field label="לאיזה תחום לשייך את מה שמגיע מ״{sib.name}״"><select value={seg} onChange={e => setSeg(e.target.value)}>{[...new Set([...segs, 'חנות מקוונת'])].map(s => <option key={s}>{s}</option>)}</select></Field>
        {live > 0 && <div className="mg-note bad" style={{ marginTop: 10 }}>ב"{sib.name}" יש {live} מסמכים אמיתיים במספור משלו. איחוד ייצור שני מספורים לאותו עוסק, ולכן הוא חסום. כדאי לברר עם ששון.</div>}
        {err && <div className="mg-note bad" style={{ marginTop: 10 }}>{err}</div>}
        {busy && <div className="mg-note" style={{ marginTop: 10 }}>⏳ {busy}</div>}
      </>}
      {done && <div className="mg-note">✅ האיחוד הסתיים: {done.incomes} הכנסות, {done.expenses} הוצאות, {done.suppliers} ספקים, {done.items} פריטים, {done.customers} לקוחות חדשים, {done.documents} מסמכים מ-iCount.</div>}
    </div>
    <div className="mg-mod-f">{!done ? <><button className="mg-btn" disabled={!sibData || !!busy || live > 0} onClick={run}>אחד עכשיו</button><button className="mg-btn ghost" disabled={!!busy} onClick={onClose}>ביטול</button></>
      : <button className="mg-btn" onClick={onDone}>סגור וטען מחדש</button>}</div>
  </div></div>);
}

/* ------------------------------------------------------------ the ledger */
/* One list of income and one of expenses for a book, whatever their source. */
export function buildLedger(book, data) {
  const rate = rateOf(book);
  const docByOrder = Object.fromEntries((data?.docs || []).map(d => [d.orderId, d]));
  /* A store order whose invoice came from iCount is already counted by the
     imported iCount document: by its invoice number, or — for orders paid on
     iCount's own page, which carry no number — by the same total within two
     days. Each imported document can stand for one order only. */
  const impTypes = book?.dealerType === 'exempt' ? ['400'] : ['305', '320'];
  const imp = (data?.documents || []).filter(d => d.series === 'import' && impTypes.includes(d.type));
  const impNums = new Set(imp.map(d => String(d.number)));
  const impUsed = new Set();
  /* The imported documents that are store orders, so they show as the store's sales. */
  const viaShop = new Set();
  const inICount = (o) => {
    if (!imp.length) return false;
    if (o.invoiceNo && impNums.has(String(o.invoiceNo))) { const d = imp.find(x => String(x.number) === String(o.invoiceNo)); if (d) viaShop.add(d.id); return true; }
    if (!paidOnPage(o)) return false;
    const t = Date.parse(d10(o.paidAt) || d10(o.createdIso) || d10(o.createdAt));
    const hit = imp.find(d => !impUsed.has(d.id) && Math.abs(d.total - r2(o.total)) < 0.01 && Math.abs(Date.parse(d.date) - t) <= 2 * 86400000);
    if (hit) { impUsed.add(hit.id); viaShop.add(hit.id); return true; }
    return false;
  };
  const fromShop = (data?.orders || []).filter(isPaidOrder).filter(o => !inICount(o)).map(o => {
    const gross = r2(o.total);
    const d = docByOrder[o.id];
    return {
      id: 'o:' + o.id, src: 'shop', date: d10(o.paidAt) || d10(o.createdIso) || d10(o.createdAt),
      desc: `הזמנה ${o.code || o.id}${o.customerName ? ' · ' + o.customerName : ''}`,
      cat: 'מכירות בחנות', pay: o.payment || '', gross,
      vat: rate === 0 ? 0 : (d && d.vat != null ? r2(d.vat) : vatOf(gross, rate)),
      docNo: o.invoiceNo || (paidOnPage(o) ? 'iCount' : ''),
    };
  });
  const manual = (data?.incomes || []).map(i => ({
    ...i, src: i.src || 'manual', gross: r2(i.gross),
    vat: rate === 0 || i.noVat ? 0 : (i.vat != null ? r2(i.vat) : vatOf(i.gross, rate)),
  }));
  /* Documents issued here, in real mode: invoices are income on their date,
     credit notes take it back. A receipt is income only for an exempt
     dealer, whose receipt is the document of the sale. Test documents never. */
  const fromDocs = (data?.documents || []).filter(d => (d.series === 'live' || d.series === 'import') && !d.cancelled).flatMap(d => {
    const sign = d.type === '330' ? -1 : 1;
    const counts = ['305', '320', '330'].includes(d.type) || (d.type === '400' && book?.dealerType === 'exempt' && !d.refId && !d.deposit);
    if (!counts) return [];
    return [{ id: 'd:' + d.id, src: 'doc', date: d.date, desc: `${docTitle(d)} · ${d.customer?.name || ''}`,
              cat: viaShop.has(d.id) ? 'מכירות בחנות' : 'מסמכים שהופקו', ...(viaShop.has(d.id) ? { viaShop: true } : {}), pay: (d.payments || []).map(p => p.kind).join(', '),
              gross: sign * r2(d.total), vat: rate === 0 ? 0 : sign * r2(d.vat), docNo: docNum(d) }];
  });
  /* Lines of activity: each row's share per line (see segIndex). */
  const segs = segOn(book), sx = segs ? segIndex(book, data) : null, docById = segs ? new Map((data?.documents || []).map(d => [d.id, d])) : null;
  if (segs) {
    fromShop.forEach(r => { r.segSplit = { [segStore(book)]: 1 }; });
    fromDocs.forEach(r => { r.segSplit = r.viaShop ? { [segStore(book)]: 1 } : docSegs(docById.get(r.id.slice(2)) || {}, book, sx); });
    manual.forEach(r => { r.segSplit = { [segsOf(book).includes(r.seg) ? r.seg : segMain(book)]: 1 }; });
  }
  const income = [...fromShop, ...fromDocs, ...manual].sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const outgo = (data?.expenses || []).map(e => ({ ...e, gross: r2(e.gross), vat: rate === 0 ? 0 : r2(e.vat),
      ...(segs ? { segSplit: { [segsOf(book).includes(e.seg) ? e.seg : sx.sup[e.supplierId] && segsOf(book).includes(sx.sup[e.supplierId]) ? sx.sup[e.supplierId] : SEG_SHARED]: 1 } } : {}) }))
    .sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  return { income, outgo, rate };
}

export function totals(ledger, from, to) {
  const inc = ledger.income.filter(i => inMonths(i.date, from, to));
  const exp = ledger.outgo.filter(e => inMonths(e.date, from, to));
  const incGross = inc.reduce((a, i) => a + i.gross, 0), incVat = inc.reduce((a, i) => a + i.vat, 0);
  const expGross = exp.reduce((a, e) => a + e.gross, 0), expVat = exp.reduce((a, e) => a + e.vat, 0);
  return { inc, exp, incGross, incVat, incNet: incGross - incVat, expGross, expVat, expNet: expGross - expVat,
           profit: (incGross - incVat) - (expGross - expVat), vatDue: incVat - expVat };
}

export function alertsOf(data, ledger) {
  return {
    unmatched: (data?.banktx || []).filter(b => !b.matchId && !b.ignored).length,
    noDocOrders: (data?.orders || []).filter(o => isPaidOrder(o) && !o.invoiceNo && !paidOnPage(o)).length,
    noDocExp: ledger.outgo.filter(e => !e.docNo && !e.hasDoc).length,
    review: [...(data?.incomes || []), ...(data?.expenses || [])].filter(x => x.review).length,
    unpaid: (data?.orders || []).filter(o => o && o.payStatus !== 'paid' && o.status !== 'cancelled'),
  };
}

/* A business opens in two steps: its own records first (a few reads, shown at
   once), then in the background the packed history and the store's orders,
   which are merged in as they arrive. loadBook does both, for callers that
   need everything before they go on. */
export const CORE = COLS.filter(c => c !== 'archive');

export async function loadCore(book) {
  const res = await Promise.all(CORE.map(c => withTimeout(bookCol(book.id, c).list()).catch(() => null)));
  const out = { errors: [], orders: [], docs: [], storeErr: '', storeLogin: false, archive: [], histPending: true, storePending: !!tenantId(book.tenant) };
  CORE.forEach((c, i) => { out[c] = res[i] || []; if (!res[i]) out.errors.push(c); });
  out.custLoose = out.customers.length;
  out.customers = custMerge(out.custpack, out.customers);
  return out;
}

export async function loadHistory(book) {
  const archive = await withTimeout(bookCol(book.id, 'archive').list()).catch(() => null);
  return { archive: archive || [], packed: archiveDocs(archive || []), failed: !archive };
}

export function withHistory(d, h) {
  /* A failed read keeps whatever history was already on screen. */
  if (h.failed) return { ...d, histPending: false, histErr: true, errors: [...new Set([...(d.errors || []), 'archive'])] };
  const ids = new Set((d.documents || []).map(x => x.id));
  return { ...d, archive: h.archive, histPending: false, histErr: h.failed,
           documents: [...(d.documents || []).filter(x => !x._arch), ...h.packed.filter(x => !ids.has(x.id))],
           errors: h.failed ? [...new Set([...(d.errors || []), 'archive'])] : (d.errors || []).filter(e => e !== 'archive') };
}

export async function loadStore(book) {
  const out = { orders: [], docs: [], storeErr: '', storeLogin: false, storePending: false };
  const t = tenantId(book.tenant);
  if (!t) return out;
  try {
    if (!(await storeViaServer())) {
      const u = await withTimeout(storeUser(), 10000);
      if (!u) { out.storeLogin = true; return out; }
    }
    /* Documents are a nicety (the VAT figure of each invoice); without them
       VAT is worked out from the order total. */
    const [orders, docs] = await Promise.all([withTimeout(storeRead(t, 'orders'), 25000),
                                              withTimeout(storeRead(t, 'documents'), 25000).catch(() => [])]);
    out.orders = orders; out.docs = docs;
    out.storeAt = new Date().toISOString();
  } catch (e) {
    const c = String(e?.code || e?.message || e);
    out.storeErr = c.includes('permission')
      ? `המשתמש שמחובר לחנות לא מנהל את החנות "${t}". בדוק את מזהה החנות, או התחבר עם משתמש אחר.`
      : `לא הצלחתי לקרוא את ההזמנות של החנות "${t}" (${c}).`;
  }
  return out;
}

export async function loadBook(book) {
  const [core, hist, store] = await Promise.all([loadCore(book), loadHistory(book), loadStore(book)]);
  return { ...withHistory(core, hist), ...store };
}

/* ================================================================== styles */
export const CSS = `
.tz-pick input{padding-inline-end:34px}
.tz-pick-x{position:absolute;inset-inline-end:6px;top:50%;transform:translateY(-50%);border:0;background:transparent;font-size:20px;line-height:1;color:var(--muted);cursor:pointer;padding:4px 6px}
.tz-pick-list{position:absolute;z-index:60;inset-inline:0;top:calc(100% + 4px);background:var(--card);border:1px solid var(--line);border-radius:10px;box-shadow:0 10px 28px rgba(0,0,0,.14);max-height:320px;overflow:auto}
.tz-pick-row{padding:9px 12px;cursor:pointer;border-bottom:1px solid var(--line)}
.tz-pick-row:last-child{border-bottom:0}
.tz-pick-row.on{background:rgba(79,143,53,.10)}
.tz-pick-row .t{font-weight:600}
.tz-pick-row .s{font-size:.85em;color:var(--muted);direction:rtl;unicode-bidi:plaintext}
.tz-pick-row.empty{color:var(--muted);cursor:default;font-size:.92em}
@media (max-width:820px){.tz-pick-row{padding:13px 14px}.tz-pick-list{max-height:46vh}}
:root{--bg:#ffffff;--card:#fff;--ink:#2b2a26;--muted:#6b6557;--line:#e8dfcc;--green:#2f5d27;--green2:#4f8f35;
  --gold:#a8783f;--bronze1:#8a6331;--bronze2:#c4a36e;--warn:#a2680f;--bad:#b3261e;--soft:#f1ece2}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font-family:'Assistant','Segoe UI',system-ui,sans-serif,'Noto Color Emoji';font-size:15px}
button,input,select,textarea{font-family:inherit;font-size:14px}
input,select,textarea{border:1.5px solid var(--line);border-radius:10px;padding:9px 11px;background:#fff;color:var(--ink);width:100%;outline:none}
input:focus,select:focus{border-color:var(--gold)}
.shell{display:flex;min-height:100vh}
.side{width:250px;background:#fff;border-inline-start:1px solid var(--line);color:var(--ink);padding:18px 12px;flex-shrink:0;display:flex;flex-direction:column;gap:4px;
  border-inline-end:1px solid var(--line);box-shadow:0 0 24px rgba(120,90,40,.06)}
.brand{padding:0 8px 12px;text-align:center;border-bottom:1px solid var(--line);margin-bottom:6px}
.brand img.full{width:100%;max-width:190px;display:block;margin:0 auto}
.brand img.mark{display:none;width:34px;height:34px}
.brand small{display:block;font-size:13px;color:var(--gold);font-weight:700;margin-top:6px;letter-spacing:.02em}
.side .sec{font-size:11px;letter-spacing:.08em;color:var(--muted);padding:12px 10px 4px}
.side button.bk{display:flex;align-items:center;gap:10px;width:100%;text-align:right;background:none;border:0;color:inherit;
  padding:10px;border-radius:10px;cursor:pointer;font-size:14px}
.side button.bk:hover{background:#f6efe1}
.side button.bk.on{background:linear-gradient(90deg,#f3e6cc,#faf4e8);color:#6e4d22;font-weight:800}
.dot{width:10px;height:10px;border-radius:50%;flex-shrink:0}
.side .foot{margin-top:auto;font-size:12px;color:var(--muted);padding:10px;line-height:1.7;border-top:1px solid var(--line)}
.side .foot button{background:none;border:0;color:var(--gold);cursor:pointer;padding:0;text-decoration:underline;font-weight:700}
.main{flex:1;padding:24px 28px;min-width:0}
.mg-h{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:18px;padding:20px 22px;border-radius:20px;color:#fff;
  background:linear-gradient(135deg,var(--h1,#8a6331),var(--h2,#c4a36e));box-shadow:0 12px 30px rgba(120,90,40,.18)}
.mg-h > div:first-child{flex:1}
.mg-h h2{margin:0;font-family:'Frank Ruhl Libre',serif;font-size:26px}
.mg-h .sub{opacity:.9;font-size:14px;margin-top:4px}
.mg-h .mg-btn{background:#fff;color:#6e4d22}
.mg-h .mg-btn.ghost{background:rgba(255,255,255,.15);color:#fff;border:1.5px solid rgba(255,255,255,.4)}
.mg-tabs{display:flex;gap:6px;flex-wrap:wrap}
.mg-tab{background:#fff;border:1.5px solid var(--line);border-radius:999px;padding:7px 15px;cursor:pointer;font-weight:600;color:var(--muted)}
.mg-tab.on{background:var(--gold);border-color:var(--gold);color:#fff}
.mg-stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(190px,100%),1fr));gap:12px}
.mg-stat{background:var(--card);border:1px solid var(--line);border-top:4px solid var(--gold);border-radius:16px;padding:16px 18px}
.mg-stat:nth-child(4n+2){border-top-color:#2b4bb8}.mg-stat:nth-child(4n+3){border-top-color:#d9822b}.mg-stat:nth-child(4n+4){border-top-color:var(--green2)}
.mg-stat .lb{font-size:13px;font-weight:700;color:var(--muted)}
.mg-stat .vl{font-size:26px;font-weight:800;margin:6px 0 2px;unicode-bidi:plaintext}
.mg-stat .dl{font-size:12px;color:var(--muted)}
.mg-card{background:var(--card);border:1px solid var(--line);border-radius:18px;padding:18px 20px;box-shadow:0 1px 3px rgba(60,45,20,.06)}
.mg-card h3{font-size:16px}
.mg-note{background:var(--soft);border-radius:12px;padding:11px 14px;border-inline-start:4px solid var(--green2);font-size:14px;line-height:1.6}
.mg-note.warn{background:#fbf3e4;border-inline-start-color:#d9822b}
.mg-note.bad{background:#fbeceb;border-inline-start-color:var(--bad)}
.mg-empty{border:2px dashed var(--line);border-radius:14px;padding:18px;text-align:center;color:var(--muted);background:#fff}
.mg-tblwrap{overflow-x:auto;background:#fff;border:1px solid var(--line);border-radius:16px}
.mg-tbl{width:100%;border-collapse:collapse}
.mg-tbl th{background:var(--soft);text-align:right;padding:10px 12px;font-size:13px;white-space:nowrap}
.mg-tbl td{padding:10px 12px;border-top:1px solid #f0ebe0;font-size:14px;vertical-align:middle}
.mg-tbl tr:hover td{background:#fbf9f4}
.mg-tbl tfoot td{font-weight:800;background:var(--soft)}
.mg-btn{display:inline-flex;align-items:center;gap:6px;background:var(--green);color:#fff;border:0;border-radius:11px;padding:9px 15px;
  cursor:pointer;font-weight:700;white-space:nowrap}
.mg-btn:disabled{opacity:.45;cursor:not-allowed}
.mg-btn.ghost{background:#fff;color:var(--green);border:1.5px solid var(--line)}
.mg-btn.sm{padding:5px 10px;font-size:13px;border-radius:9px}
.mg-btn.danger{background:var(--bad)}
.mg-chip{display:inline-block;padding:2px 9px;border-radius:999px;font-size:12px;font-weight:700;background:var(--soft);color:var(--muted)}
.mg-chip.ok{background:#e3f1e8;color:#1f5a3d}.mg-chip.warn{background:#fbecd2;color:#8a5a0c}.mg-chip.bad{background:#fbe3e1;color:var(--bad)}
.mg-fld{display:flex;flex-direction:column;gap:4px;min-width:150px}
.mg-fld label{font-size:12px;font-weight:700;color:var(--muted)}
.mg-linkish{background:none;border:0;color:var(--green2);text-decoration:underline;cursor:pointer;padding:0;font-weight:700}
.mg-mod{position:fixed;inset:0;background:rgba(20,30,25,.55);display:flex;align-items:center;justify-content:center;padding:16px;z-index:50}
.mg-mod-in{background:#fff;border-radius:20px;width:100%;max-width:560px;max-height:90vh;display:flex;flex-direction:column}
.mg-mod-h{display:flex;align-items:center;justify-content:space-between;padding:16px 20px;border-bottom:1px solid var(--line)}
.mg-mod-h h3{margin:0}
.mg-mod-b{padding:18px 20px;overflow-y:auto}
.mg-mod-f{display:flex;gap:8px;padding:14px 20px;border-top:1px solid var(--line)}
.sf-x{background:none;border:0;font-size:22px;cursor:pointer;color:var(--muted)}
.mlab{font-size:11px;color:var(--muted);white-space:nowrap;overflow:hidden;max-width:100%}
@media (max-width:600px){.mlab{font-size:11px}}
.ro .mg-btn:not(.keep),.ro .mg-linkish:not(.keep),.ro td select{display:none!important}
.flash{position:fixed;bottom:20px;left:76px;background:#16271e;color:#fff;padding:12px 18px;border-radius:12px;z-index:60;
  box-shadow:0 10px 30px rgba(0,0,0,.25);max-width:380px}
.login{min-height:100vh;display:flex;align-items:center;justify-content:center;padding:16px;
  background:radial-gradient(circle at 30% 10%,#fffdf8,#efe4cc 70%)}
.login img{width:200px;display:block;margin:0 auto 4px}
.login .card{background:#fff;border-radius:22px;padding:30px;width:100%;max-width:380px;display:flex;flex-direction:column;gap:12px}
.seg{display:flex;background:var(--soft);border-radius:12px;padding:4px;gap:4px}
.seg button{flex:1;border:0;background:none;padding:9px;border-radius:9px;cursor:pointer;font-weight:700;color:var(--muted)}
.seg button.on{background:#fff;color:#6e4d22;box-shadow:0 2px 8px rgba(0,0,0,.08)}
.exp-ranges{display:flex;flex-wrap:wrap;gap:6px}
.more-docs{position:relative}.more-docs>summary{list-style:none;cursor:pointer}.more-docs>summary::-webkit-details-marker{display:none}
.more-docs-pop{position:absolute;z-index:40;top:calc(100% + 6px);inset-inline-start:0;background:#fff;border:1px solid var(--line);border-radius:14px;box-shadow:0 12px 32px rgba(60,40,10,.16);padding:8px;min-width:230px;display:grid;gap:2px}
.more-docs-pop button{background:none;border:0;text-align:right;padding:9px 12px;border-radius:9px;font:inherit;font-size:15px;cursor:pointer;color:#2c2821}.more-docs-pop button:hover{background:var(--soft)}
.mdp-h{font-size:12px;font-weight:800;color:var(--muted);padding:8px 12px 2px}.mdp-note{font-size:12px;color:var(--muted);padding:8px 12px 4px;line-height:1.5;max-width:260px}
.mg-hint{font-size:13px;color:var(--muted);line-height:1.55;margin:6px 0}
.search-v{display:grid;gap:14px;grid-template-columns:minmax(0,1fr)}.search-v > *{min-width:0}.search-v .mg-h{margin-bottom:0}
.sr-in{flex:1;min-width:0;font-size:17px;padding:12px 14px;border-radius:12px}.sr-sugg{display:flex;flex-wrap:wrap;gap:6px;margin-top:10px}
.sr-h{font-weight:800;color:#3b4f6b;margin-bottom:6px;font-size:16px}.sr-term p{margin:0 0 8px;line-height:1.65;font-size:15px}
.sr-foot{display:flex;flex-wrap:wrap;gap:8px;align-items:center;justify-content:space-between}.sr-foot small{color:var(--muted)}.sr-go{display:flex;flex-wrap:wrap;gap:6px}
.sr-row{display:flex;gap:10px;align-items:center;justify-content:space-between;padding:9px 0;border-top:1px solid #eef1f4}.sr-row:first-of-type{border-top:0}
.sr-row > div{display:flex;flex-direction:column;min-width:0;flex:1}.sr-row small{color:var(--muted);font-size:12.5px}.sr-row b{font-size:15px}
.sr-ans{border-color:#c9d6e8;background:#f7faff}.sr-askmore{text-align:center;font-size:14px}.sr-hist{padding:6px 0;border-top:1px solid #eef1f4}.sr-hist summary{cursor:pointer}
.sr-hl{outline:3px solid #e0b65a;outline-offset:4px;border-radius:14px;transition:outline-color .4s}
.launch{display:grid;gap:14px;grid-template-columns:minmax(0,1fr)}.launch > *{min-width:0}.launch .mg-h{margin-bottom:0}
.ln-prog{display:flex;flex-direction:column;gap:6px}.ln-bar{height:12px;border-radius:99px;background:#e6edf5;overflow:hidden}.ln-bar i{display:block;height:100%;background:linear-gradient(90deg,#1f4e79,#5b8fc7);border-radius:99px;transition:width .3s}
.ln-pn{font-size:14px;color:#445}.ln-pn b{font-size:18px;color:#1f4e79}
.ln-next{margin-top:14px;display:flex;flex-direction:column;gap:6px}.ln-next .lb{font-size:12.5px;color:#667;font-weight:700}
.launch input[type=checkbox]{width:18px;height:18px;min-width:18px;flex:0 0 18px;margin:0;padding:0}.launch input[type=date]{width:auto}.ln-sh .mg-chip,.ln-due{white-space:nowrap;flex:0 0 auto}
.ln-nx{display:flex;align-items:center;gap:8px;padding:8px 10px;background:#f3f7fb;border-radius:10px;cursor:pointer}.ln-nx span:nth-child(2){flex:1;min-width:0}
.ln-set{display:flex;flex-wrap:wrap;gap:14px;align-items:center;margin-top:14px;font-size:13.5px}.ln-set label{display:flex;align-items:center;gap:6px}
.ln-week{background:#fbf8ef;border-color:#eadfb8;font-size:14px;line-height:1.6}
.ln-sh{display:flex;align-items:center;justify-content:space-between;gap:8px}.ln-sh h3{margin:0;font-size:17px;color:#1f4e79}
.ln-sub{font-size:13px;color:#667;margin:4px 0 10px}
.ln-list{list-style:none;margin:0 0 10px;padding:0;display:flex;flex-direction:column}
.ln-list li{padding:10px 2px;border-top:1px solid #eef1f4}.ln-list li:first-child{border-top:0}
.ln-row{display:flex;align-items:flex-start;gap:10px;cursor:pointer}.ln-row input{margin-top:3px;width:18px;height:18px;flex:0 0 auto}
.ln-t{flex:1;min-width:0;font-weight:600;line-height:1.45}.ln-due{flex:0 0 auto;white-space:nowrap}
li.done .ln-t{text-decoration:line-through;color:#8a94a0;font-weight:500}
.ln-w{font-size:13px;color:#5a6470;margin:4px 28px 0 0;line-height:1.5}
.ln-note{font-size:13px;background:#f3f7fb;border-radius:8px;padding:6px 10px;margin:6px 28px 0 0;white-space:pre-wrap}
.ln-act{display:flex;gap:6px;margin:6px 28px 0 0}
.ln-edit{display:flex;flex-direction:column;gap:6px;margin:6px 28px 0 0}.ln-edit textarea{width:100%;box-sizing:border-box;font:inherit;padding:8px;border:1px solid #d5dbe2;border-radius:8px}
.ln-edit label{display:flex;align-items:center;gap:6px;font-size:13px}
.ln-add{display:flex;flex-wrap:wrap;gap:6px}.ln-add input:first-child{flex:1 1 200px;min-width:0;padding:7px 9px;border:1px solid #d5dbe2;border-radius:8px;font:inherit}
@media (max-width:640px){.ln-row{flex-wrap:wrap}.ln-t{flex:1 1 calc(100% - 40px)}.ln-due{margin-inline-start:28px}.ln-nx{flex-wrap:wrap}.ln-nx span:nth-child(2){flex:1 1 calc(100% - 40px)}.ln-nx .mg-chip{margin-inline-start:26px}.ln-w,.ln-note,.ln-act,.ln-edit{margin-inline-start:0}}
@media print{.no-print,.side,.ln-act{display:none!important}.launch .mg-card{break-inside:avoid;box-shadow:none}}
.segs{display:grid;gap:16px;grid-template-columns:minmax(0,1fr)}.segs > *{min-width:0}
.seg-cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(155px,100%),1fr));gap:10px;margin:8px 0}
.seg-card{border:1px solid var(--line);border-top:4px solid var(--c);border-radius:14px;padding:10px 12px;background:#fffdf8;display:flex;flex-direction:column;gap:4px}
.sc-h{display:flex;align-items:center;gap:6px;font-weight:800;font-size:16px}.sc-h i{width:10px;height:10px;border-radius:50%;background:var(--c)}.sc-h small{margin-inline-start:auto;color:var(--muted);font-weight:700}
.sc-n{display:flex;justify-content:space-between;font-size:14px}.sc-n span{color:var(--muted)}.sc-p b{font-size:17px}.sc-p b.neg{color:#b3412f}
.sc-bar{height:6px;background:#efe7d6;border-radius:99px;overflow:hidden;margin-top:4px}.sc-bar i{display:block;height:100%;background:var(--c)}
.seg-foot{display:flex;flex-wrap:wrap;gap:8px 18px;align-items:center;font-size:14px;margin:6px 0}
.seg-chart{display:flex;gap:6px;align-items:flex-end;height:180px;padding-top:8px}.sg-col{flex:1;display:flex;flex-direction:column;align-items:center;gap:4px;height:100%;min-width:0}
.sg-stack{flex:1;width:100%;display:flex;flex-direction:column-reverse;justify-content:flex-start;border-radius:6px 6px 0 0;overflow:hidden;background:#f6f1e6}.sg-stack i{display:block;width:100%}
.sg-col small{font-size:11px;color:var(--muted)}.seg-legend{display:flex;flex-wrap:wrap;gap:12px;margin-top:8px;font-size:13px}.seg-legend i{display:inline-block;width:10px;height:10px;border-radius:3px;margin-inline-end:4px}
.seg-edit{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px}.seg-pill{display:inline-flex;align-items:center;border:1px solid var(--line);border-radius:99px;background:#fff;padding:2px 4px 2px 10px}
.seg-pill input{border:0;background:transparent;width:110px;padding:4px 2px;font:inherit;min-width:0}.seg-pill button{border:0;background:none;cursor:pointer;color:var(--muted);font-size:14px}.seg-pill.add{border-style:dashed}
.side button.bk.merged{opacity:.6}.side button.bk.merged .lbl::after{content:' · אוחד';font-size:.8em;color:var(--muted)}
.newver{position:fixed;bottom:16px;left:50%;transform:translateX(-50%);z-index:80;background:#2f5d46;color:#fff;border-radius:14px;padding:10px 14px;display:flex;gap:10px;align-items:center;box-shadow:0 6px 24px rgba(0,0,0,.25);font-weight:700;max-width:calc(100vw - 32px)}
.combine-opts{display:grid;grid-template-columns:auto 1fr;gap:6px 10px;align-items:center;margin-top:10px;font-size:13.5px}.combine-opts span{color:var(--muted)}
@media (max-width:640px){.combine-opts{grid-template-columns:1fr}}
.merge-list{margin:6px 0 12px;padding-inline-start:18px;font-size:14px;line-height:1.8}
.collect{display:grid;gap:16px;grid-template-columns:minmax(0,1fr)}.collect > *{min-width:0}
.col-head{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-bottom:10px}.col-acts{display:flex;gap:6px}
.aging-sum{display:grid;grid-template-columns:repeat(auto-fit,minmax(110px,1fr));gap:8px;margin:6px 0 10px}
.aging-sum > div{display:flex;flex-direction:column;background:#fffdf8;border:1px solid var(--line);border-radius:12px;padding:8px 10px}.aging-sum span{font-size:12.5px;color:var(--muted)}.aging-sum b{font-size:18px}
.aging-sum .tot{background:#2f5d46;color:#fff;border-color:#2f5d46}.aging-sum .tot span,.aging-sum .tot small{color:#dfeadf}.aging-sum .warn b{color:#a6701b}.aging-sum .bad b{color:#b3412f}.aging-sum .ok b{color:#2f7d5b}
.aging-bar{display:flex;height:10px;border-radius:99px;overflow:hidden;gap:2px;margin-bottom:10px}.aging-bar i{display:block}.aging-bar .b0{background:#7aa37f}.aging-bar .b30{background:#e0b65a}.aging-bar .b60{background:#d98b3a}.aging-bar .b90{background:#b3412f}
.col-filters{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-bottom:8px}.col-test{font-size:13px;color:var(--muted);display:flex;gap:4px;align-items:center;margin-inline-start:auto;white-space:nowrap}.col-test input{width:16px;height:16px;flex:0 0 auto;margin:0}
.aging-list{display:flex;flex-direction:column}.ag-row{border-top:1px solid #f1e9da}.ag-row:first-child{border-top:0}
.ag-main{display:grid;grid-template-columns:minmax(0,1.4fr) auto minmax(0,2fr) minmax(0,1.2fr);gap:10px;align-items:center;padding:10px 2px;cursor:pointer}
.ag-who{display:flex;flex-direction:column;min-width:0}.ag-who small,.ag-st small{color:var(--muted);font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ag-amt{display:flex;flex-direction:column;align-items:flex-end}.ag-amt b{font-size:16px}.ag-amt small{font-size:12px;color:var(--muted)}.ag-amt .warn{color:#a6701b}.ag-amt .bad{color:#b3412f}
.ag-b{display:grid;grid-template-columns:repeat(4,1fr);gap:4px}.ag-b span{display:flex;flex-direction:column;font-size:12.5px;color:#b9ae98;text-align:center}.ag-b em{font-style:normal;font-size:11px}
.ag-b span.on{color:#2a2a2a;font-weight:700}.ag-b span.on.b30,.ag-b span.on.b60{color:#a6701b}.ag-b span.on.b90{color:#b3412f}
.ag-st{display:flex;flex-direction:column;align-items:flex-start;gap:2px;min-width:0}
.ag-more{padding:4px 2px 12px}.ag-more ul{list-style:none;margin:0 0 8px;padding:0}.ag-more li{display:flex;gap:10px;justify-content:space-between;align-items:center;padding:5px 0;font-size:14px;border-bottom:1px dashed #efe6d4}
.ag-acts,.st-acts,.cc-acts{display:flex;flex-wrap:wrap;gap:6px}
.pend-row,.st-row{display:flex;flex-wrap:wrap;align-items:center;gap:8px;padding:9px 0;border-top:1px solid #f1e9da}.pend-row > span{flex:1;min-width:0}
.st-row.off{opacity:.6}.st-who{flex:1 1 220px;display:flex;flex-direction:column;min-width:0}.st-who small{color:var(--muted);font-size:12.5px}
.col-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(180px,100%),1fr));gap:8px 12px;margin:10px 0}.col-grid input,.col-grid select{width:100%}
.col-switch{display:flex;gap:8px;align-items:center;margin:6px 0;font-size:14px}.col-switch input{width:18px;height:18px;flex:0 0 auto}
.cc-list{display:flex;flex-direction:column}.cc-row{display:flex;flex-wrap:wrap;gap:6px 12px;align-items:center;padding:8px 2px;border-top:1px solid #f1e9da;font-size:14px}.cc-row > span:nth-child(3){flex:1;min-width:0}
.cc-row.bad b{color:#b3412f}.cc-row.warn b{color:#a6701b}.cc-row small{color:var(--muted)}.cc-acts select{max-width:260px}
@media (max-width:760px){.aging-sum{grid-template-columns:repeat(3,minmax(0,1fr))}.aging-sum .tot{grid-column:1/-1}.aging-sum b{font-size:16px}.cc-row > span:nth-child(3){flex-basis:100%}.ag-main{grid-template-columns:minmax(0,1fr) auto}.ag-b{grid-column:1/-1}.ag-st{grid-column:1/-1;flex-direction:row;flex-wrap:wrap;align-items:center}}
.coach{display:grid;gap:16px;grid-template-columns:minmax(0,1fr)}.coach > *,.coach-grid > *{min-width:0}.coach .mg-h{margin-bottom:0}
.coach-goal .cg-top{display:flex;gap:18px;flex-wrap:wrap;align-items:flex-start;justify-content:space-between}
.coach-goal .lb{font-size:13.5px;color:var(--muted)}.cg-big{font-size:40px;font-weight:900;color:#2f5d46;direction:ltr;unicode-bidi:isolate;line-height:1.15}
.cg-side{display:grid;grid-template-columns:repeat(2,minmax(130px,1fr));gap:8px 16px;flex:1;max-width:460px}
.cg-side div{display:flex;flex-direction:column;background:#fffdf8;border:1px solid var(--line);border-radius:12px;padding:8px 10px}
.cg-side span,.coach-sum span{font-size:12.5px;color:var(--muted)}.cg-side b,.coach-sum b{font-size:18px;direction:ltr;unicode-bidi:isolate;text-align:right}
.coach .in{color:#2f7d5b}.coach .out{color:#b3412f}
.cg-bar{position:relative;height:14px;background:#efe7d6;border-radius:8px;margin:14px 0 6px;overflow:visible}.cg-bar i{display:block;height:100%;border-radius:8px;background:linear-gradient(90deg,#7aa37f,#2f5d46);transition:width .4s}
.cg-fc{position:absolute;top:-4px;width:3px;height:22px;background:#c4a36e;border-radius:2px}
.cg-hist{position:relative;display:grid;grid-template-columns:repeat(12,1fr);gap:4px;height:110px;align-items:end;margin-top:12px}
.cg-hist div{display:flex;flex-direction:column;align-items:center;justify-content:flex-end;height:100%}.cg-hist i{display:block;width:70%;max-width:26px;background:#c9b48c;border-radius:4px 4px 0 0;max-height:82%}
.cg-hist i.hit{background:#2f7d5b}.cg-hist small{font-size:11px;color:var(--muted);margin-top:3px}
.cg-line{position:absolute;inset-inline:0;border-top:2px dashed #b3412f;font-size:11px;color:#b3412f;text-align:left;line-height:1;pointer-events:none}
.coach-ladder{display:flex;gap:6px;flex-wrap:wrap;margin-top:10px}
.coach-notes{margin:0;padding:0;list-style:none;display:grid;gap:8px}.coach-notes li{padding:10px 12px;border-radius:10px;background:#f6efe2;font-size:15px;line-height:1.55;border-inline-start:4px solid #c4a36e}
.coach-notes li.ok{border-color:#2f7d5b;background:#eef6ef}.coach-notes li.bad{border-color:#b3412f;background:#fbeeea}.coach-notes li.idea{border-color:#1f4e79;background:#edf3f9}
.coach-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(380px,100%),1fr));gap:16px}
.coach-p{margin:0 0 10px;font-size:14px;color:#5b5346;line-height:1.6}
.coach-tbl{width:100%;border-collapse:collapse;font-size:14.5px}.coach-tbl th{text-align:right;font-size:12.5px;color:var(--muted);font-weight:700;padding:4px}
.coach-tbl td{padding:4px;border-bottom:1px solid #f1e9da}.coach-tbl input{width:100%;min-width:0;padding:6px 8px}.coach-tbl input[type=number]{direction:ltr;text-align:right}
.coach-sum{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:8px;margin-top:6px}.coach-sum div{display:flex;flex-direction:column;background:#fffdf8;border:1px solid var(--line);border-radius:12px;padding:8px 10px}
.cap-bar{height:8px;background:#efe7d6;border-radius:6px;overflow:hidden}.cap-bar i{display:block;height:100%;background:#7aa37f}.cap-bar i.over{background:#b3412f}
.coach-rec{list-style:none;padding:0;margin:8px 0 0}.coach-rec li{display:flex;justify-content:space-between;gap:10px;padding:6px 0;border-bottom:1px solid #f1e9da;font-size:14.5px}
.coach-tw{overflow-x:auto;-webkit-overflow-scrolling:touch}
.coach-chat{display:flex;flex-direction:column;gap:8px;max-height:460px;overflow-y:auto;padding:4px 2px;margin-bottom:8px}
.cm{max-width:88%;padding:10px 13px;border-radius:14px;font-size:15px;line-height:1.6;white-space:pre-wrap;word-break:break-word}
.cm.user{align-self:flex-start;background:#2f5d46;color:#fff;border-bottom-right-radius:4px}
.cm.assistant{align-self:flex-end;background:#f6efe2;border-bottom-left-radius:4px;white-space:normal}
.cm.thinking{color:var(--muted)}.cm .dots{display:inline-block;animation:cdots 1.2s infinite}@keyframes cdots{50%{opacity:.2}}
.coach-sugg{display:flex;gap:6px;flex-wrap:wrap;margin:6px 0}@media (max-width:640px){.coach-sugg.ask{flex-wrap:nowrap;overflow-x:auto;padding-bottom:4px;-webkit-overflow-scrolling:touch}.coach-sugg.ask .mg-chipbtn{flex:0 0 auto;white-space:nowrap}}.coach-sugg .mg-chipbtn{font-size:13.5px;padding:6px 12px}
.coach-in{display:flex;gap:8px;align-items:flex-end}.coach-in textarea{flex:1;min-width:0;resize:vertical}
.mic{flex:0 0 auto;min-width:44px;font-size:18px;padding:6px 10px}.mic.rec{background:#b3412f;color:#fff;border-color:#b3412f;animation:micp 1.2s infinite}@keyframes micp{50%{box-shadow:0 0 0 6px rgba(179,65,47,.18)}}
@media (max-width:640px){.coach-ai .coach-in{flex-wrap:wrap}.coach-ai .coach-in textarea{flex:1 1 100%}.coach-ai .coach-in > .mg-btn:last-child{flex:1}}
.cf-list{display:flex;flex-wrap:wrap;gap:8px;margin:4px 0 8px}.cf-chip{display:flex;align-items:center;gap:8px;border:1px solid var(--line);border-radius:12px;padding:5px 8px;background:#fff;max-width:100%}
.cf-chip img{width:44px;height:44px;object-fit:cover;border-radius:8px}.cf-ic{font-size:26px}.cf-t{display:flex;flex-direction:column;min-width:0}.cf-t b{font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:200px}.cf-t small{font-size:12px;color:var(--muted)}
.cf-chip button{border:0;background:none;cursor:pointer;color:var(--muted)}.mic.disabled{opacity:.5;pointer-events:none}.cm-pics{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:6px}.cm-pics img{max-width:160px;max-height:120px;border-radius:8px;border:2px solid rgba(255,255,255,.4)}
.cm-plan{display:block;margin-top:8px;font-size:13px}.cp-n{font-size:13px;color:var(--muted);margin-bottom:8px}
.cp-goals{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:8px;margin:8px 0}.cp-goals div{background:#fff;border:1px solid var(--line);border-radius:10px;padding:8px 10px;font-size:14px}.cp-goals b{display:block;color:#2f5d46;font-size:12.5px}
.cp-acts{display:flex;gap:8px;flex-wrap:wrap;margin:10px 0 4px}
.plan-view .mg-mod-in{max-width:920px;height:92vh;max-height:92vh}.pv-frame{flex:1;width:100%;border:0;background:#fff;min-height:0}
@media (max-width:640px){.plan-view .mg-mod-in{height:100%;max-height:100%;border-radius:0}.plan-view .mg-mod-f{flex-wrap:wrap}}
.cp-st{margin-top:10px}.coach-plan .ln-list li{padding:8px 2px}
.coach-plan{margin-top:10px;background:#fffdf8;border:1px solid var(--line);border-radius:12px;padding:10px 12px}.coach-plan summary{cursor:pointer}
.ct{font-size:14.5px;line-height:1.65}.ct-h{font-weight:800;margin:8px 0 2px;color:#2f5d46}.ct-li{padding-inline-start:14px;text-indent:-12px}.ct-gap{height:6px}.coach-tbl td{white-space:nowrap}
@media (max-width:640px){.coach-goal .cg-top{flex-direction:column;align-items:stretch}.cg-big{font-size:34px}
  .cg-side{grid-template-columns:1fr 1fr;max-width:none;width:100%}.cg-side b{font-size:17px;white-space:nowrap}.cg-side span{font-size:12px}
  .coach-tw{overflow:visible}
  .coach-tbl thead{display:none}.coach-tbl,.coach-tbl tbody{display:block;width:100%}
  .coach-tbl td{border:0;padding:0;white-space:normal}.coach-tbl input{min-width:0;width:100%;padding:9px 8px}
  .coach-tbl.caps tr,.coach-tbl.accs tr{display:flex;flex-wrap:wrap;align-items:center;gap:4px 10px;padding:10px 0;border-bottom:1px solid #f1e9da}
  .coach-tbl.caps .c-name{order:0;flex:0 0 calc(100% - 128px);min-width:0;font-weight:700;font-size:15.5px}
  .coach-tbl.caps .c-cap{order:1;flex:0 0 118px}
  .coach-tbl.caps .c-now{order:2;flex:0 0 auto}.coach-tbl.caps .c-avg{order:3;flex:0 0 auto}
  .coach-tbl.caps .c-now,.coach-tbl.caps .c-avg{font-size:13.5px;color:var(--muted);white-space:nowrap}
  .coach-tbl.caps .c-now::before,.coach-tbl.caps .c-avg::before{content:attr(data-l) ' ';font-weight:400}
  .coach-tbl.caps .c-now.out{color:#b3412f;font-weight:700}
  .coach-tbl.caps .capbar{order:4;flex:1 1 100%;width:auto !important;display:block}
  .coach-tbl.caps .capbar:empty{display:none}
  .coach-tbl.caps tr > td:only-child{flex:1 1 100%}
  .coach-tbl.accs td:first-child{order:0;flex:1 1 0;min-width:0}.coach-tbl.accs td:last-child{order:1;flex:0 0 auto}
  .coach-tbl.accs td[data-l]{order:2;flex:1 1 40%;min-width:120px}
  .coach-tbl.accs td[data-l]::before{content:attr(data-l);display:block;font-size:12px;color:var(--muted);margin-bottom:2px}}
.rep-nav{display:flex;align-items:center;justify-content:space-between;gap:8px;margin:4px 0 12px}.rep-nav b{font-size:16px;text-align:center}
.rep-tiles{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
.rep-tile{background:#fffdf8;border:1px solid var(--line);border-radius:14px;padding:12px 8px;text-align:center}
.rep-tile .lb{font-size:13px;color:var(--muted)}.rep-tile .vl{font-size:24px;font-weight:800;direction:ltr;unicode-bidi:isolate;white-space:nowrap}
.rep-tile .vl.in{color:var(--green2,#2f7d5b)}.rep-tile .vl.out{color:var(--bad,#b3412f)}.rep-tile .sm{font-size:12.5px;color:var(--muted);margin-top:2px}
.rep-d{font-weight:800;font-size:12px;margin-inline-start:4px;white-space:nowrap}.rep-d.up{color:#2f7d5b}.rep-d.down{color:#b3412f}
.rep-bars{margin:12px 2px;display:grid;gap:6px}.rep-bars div{display:flex;align-items:center;gap:8px;font-size:13px;color:var(--muted)}
.rep-bars span{width:56px;flex-shrink:0}.rep-bars i{display:block;height:10px;border-radius:6px;min-width:2px;transition:width .3s}.rep-bars i.in{background:#2f7d5b}.rep-bars i.out{background:#c0583f}
.rep-cmp{font-size:13.5px;color:var(--muted);margin:2px 2px 8px}
.rep-ctx{background:#f6efe2;border-radius:12px;padding:10px 12px;font-size:14.5px;line-height:1.6}
.rep-cols{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(240px,100%),1fr));gap:14px;margin-top:14px}.rep-cols h4{margin:0 0 6px}
.rep-list{width:100%;border-collapse:collapse;font-size:14.5px}.rep-list td{padding:6px 0;border-bottom:1px solid #f1e9da}.rep-list td:last-child{text-align:left;white-space:nowrap;font-weight:700}
.rep-empty{color:var(--muted);font-size:14px}.rep-foot{font-size:12.5px;color:var(--muted);margin-top:12px}
@media (max-width:520px){.rep-tiles{gap:6px}.rep-tile{padding:10px 4px}.rep-tile .vl{font-size:18px}.rep-tile .sm{font-size:11.5px}}
.mg-chipbtn{border:1px solid var(--line,#e6dcc8);background:#fff;border-radius:999px;padding:7px 14px;font:inherit;font-size:14px;font-weight:700;color:#5b5346;cursor:pointer}
.mg-chipbtn.on{background:#6e4d22;border-color:#6e4d22;color:#fff}
.exp-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(300px,100%),1fr));gap:16px}
.exp-card{display:flex;flex-direction:column}.exp-card h3{margin:4px 0 6px}.exp-card p{margin:0 0 12px;font-size:14px;color:#5b5346;line-height:1.6;flex:1}
.exp-ic{font-size:28px;line-height:1}
.login-foot{display:flex;justify-content:space-between;align-items:center;font-size:12px;color:var(--muted);border-top:1px solid var(--line);padding-top:10px;margin-top:4px}
.login h1{margin:0;font-family:'Frank Ruhl Libre',serif;color:var(--gold);text-align:center;font-size:24px}
.tour{position:fixed;inset:0;z-index:70}
.tour-block{position:absolute;inset:0;background:rgba(30,24,12,.55)}
.tour-spot{position:fixed;border-radius:14px;box-shadow:0 0 0 9999px rgba(30,24,12,.55);outline:2px solid var(--gold);pointer-events:none;
  transition:top .25s,left .25s,width .25s,height .25s}
.tour-card{position:fixed;background:#fff;border-radius:16px;padding:14px 16px 12px;box-shadow:0 18px 50px rgba(0,0,0,.28);
  border-top:4px solid var(--gold);transition:top .25s,right .25s}
.tour-top{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--muted);font-weight:700}
.tour-top span:first-child{flex:1}
.tour-x{border:0;background:none;cursor:pointer;color:var(--muted);font-size:15px;padding:2px 4px}
.tour-card h4{margin:8px 0 4px;font-size:17px;color:#6e4d22}
.tour-card p{margin:0 0 10px;font-size:14px;line-height:1.7}
.tour-dots{display:flex;gap:4px;margin-bottom:10px;flex-wrap:wrap}
.tour-dots i{width:7px;height:7px;border-radius:50%;background:var(--line)}
.tour-dots i.on{background:var(--gold)}
.tour-nav{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.tour-off{margin-inline-start:auto;border:0;background:none;color:var(--muted);font-size:12px;cursor:pointer;text-decoration:underline}
.help-btn{position:fixed;bottom:20px;left:20px;width:44px;height:44px;border-radius:50%;border:0;background:var(--gold);color:#fff;
  font-size:21px;font-weight:800;cursor:pointer;box-shadow:0 8px 22px rgba(120,90,40,.35);z-index:40}
.help-btn:hover{background:var(--bronze1)}
.help-btn .nd{position:absolute;top:2px;right:2px;width:11px;height:11px;border-radius:50%;background:var(--bad);border:2px solid #fff}
.tour-news{max-width:520px;width:100%;max-height:85vh;overflow:auto}
@media print{.help-btn,.tour,.topbar,.side-dim{display:none}}
.ledger-item{display:flex;justify-content:space-between;gap:8px;width:100%;text-align:right;background:none;border:0;border-radius:9px;padding:8px 10px;cursor:pointer;font-size:14px;color:var(--ink)}
.ledger-item:hover{background:#f6efe1}.ledger-item.on{background:#f3e6cc;font-weight:700}.ledger-item b{font-size:13px;color:var(--green)}.ledger-item b.owe{color:var(--bad)}
@media (max-width:820px){.ledger-grid{grid-template-columns:1fr !important}.ledger-item{font-size:16px}}
/* Phones: noticeably larger type everywhere (inputs at 17px also stop iOS from zooming in). */
@media (max-width:820px){
  body{font-size:18px;line-height:1.55}
  button,input,select,textarea{font-size:17px}
  input,select,textarea{padding:11px 12px}
  .side button.bk{font-size:16.5px}
  .side .foot{font-size:14.5px}
  .mg-h{padding:18px}
  .mg-h h2{font-size:29px}
  .mg-h .sub{font-size:16.5px}
  .mg-tab{font-size:16.5px;padding:9px 16px}
  .mg-stat .lb{font-size:15.5px}
  .mg-stat .vl{font-size:31px}
  .mg-stat .dl{font-size:14.5px}
  .mg-card h3{font-size:20px}
  .mg-note{font-size:16.5px}
  .mg-tbl th{font-size:15.5px;padding:11px 12px}
  .mg-tbl td{font-size:16.5px;padding:12px}
  .mg-btn{font-size:17px;padding:11px 16px}
  .mg-btn.sm{font-size:15.5px;padding:8px 12px}
  .mg-chip{font-size:14px;padding:3px 10px}
  .mg-fld label{font-size:15px}
  .mg-empty{font-size:16.5px}
  .mlab{font-size:12px}
  .login h1{font-size:28px}
  .login-foot{font-size:14.5px}
  .flash{font-size:16.5px}
  .tour-top{font-size:14.5px}
  .tour-card h4{font-size:20px}
  .tour-card p{font-size:17px}
  .tour-off{font-size:14.5px}
  /* sizes set inline in the screens */
  :is(.shell,.mg-mod,.login) [style*="font-size: 12px"]{font-size:14.5px !important}
  :is(.shell,.mg-mod,.login) [style*="font-size: 13px"]{font-size:15.5px !important}
  :is(.shell,.mg-mod,.login) [style*="font-size: 14px"]{font-size:16.5px !important}
}
/* ================================================================ layout for every screen */
.topbar,.side-dim{display:none}
.mg-tabs{scrollbar-width:none}.mg-tabs::-webkit-scrollbar{display:none}
.mg-tblwrap{-webkit-overflow-scrolling:touch}
.mg-btn,.mg-tab,.side button.bk{touch-action:manipulation}
/* Tablets (landscape) and small laptops */
@media (min-width:821px) and (max-width:1280px){
  body{font-size:16px}
  button,input,select,textarea{font-size:15.5px}
  .side{width:224px;padding:16px 10px}
  .brand img.full{max-width:132px}
  .brand small{font-size:12px}
  .side button.bk{font-size:15.5px;padding:11px 10px}
  .main{padding:20px 22px}
  .mg-h{padding:18px 20px}.mg-h h2{font-size:26px}
  .mg-tabs.book-tabs{flex-wrap:nowrap;overflow-x:auto;margin-inline:-4px;padding:2px 4px 6px}
  .mg-tab{font-size:15.5px;padding:9px 16px;flex-shrink:0}
  .mg-stats{grid-template-columns:repeat(auto-fit,minmax(min(170px,100%),1fr))}
  .mg-stat .vl{font-size:clamp(22px,2.6vw,28px)}
  .mg-stat .lb{font-size:14px}
  .mg-tbl th{font-size:14px}.mg-tbl td{font-size:15.5px;padding:11px 12px}
  .mg-btn{font-size:15.5px;padding:10px 15px}.mg-btn.sm{font-size:14px;padding:7px 11px}
  .mg-note{font-size:15px}.mg-card h3{font-size:18px}
  .mg-fld label{font-size:13.5px}
}
/* Phones and tablets upright: a top bar, the menu slides in from the side */
@media (max-width:820px){
  .shell{flex-direction:column}
  .topbar{display:flex;align-items:center;gap:12px;position:sticky;top:0;z-index:45;background:rgba(255,253,248,.96);
    backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);border-bottom:1px solid var(--line);
    padding:10px 14px;padding-top:max(10px,env(safe-area-inset-top))}
  .tb-menu{width:44px;height:44px;border:1.5px solid var(--line);border-radius:12px;background:#fff;display:flex;flex-direction:column;
    align-items:center;justify-content:center;gap:5px;cursor:pointer;flex-shrink:0}
  .tb-menu span{display:block;width:20px;height:2.5px;border-radius:2px;background:#6e4d22}
  .tb-title{flex:1;font-size:19px;color:#6e4d22;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .tb-mark{width:36px;height:36px}
  .side-dim{display:block;position:fixed;inset:0;background:rgba(30,24,12,.45);z-index:55}
  .side{position:fixed;top:0;bottom:0;right:0;z-index:56;width:min(84vw,330px);flex-direction:column;flex-wrap:nowrap;align-items:stretch;
    padding:18px 12px;padding-top:max(18px,env(safe-area-inset-top));overflow-y:auto;transform:translateX(105%);transition:transform .25s ease;
    box-shadow:-12px 0 40px rgba(0,0,0,.18)}
  .side.open{transform:none}
  .side .sec,.side .foot small{display:block}
  .brand{padding:0 8px 12px;border-bottom:1px solid var(--line);margin-bottom:6px}
  .brand img.full{display:block;max-width:170px}.brand img.mark{display:none}.brand small{display:block}
  .side button.bk{width:100%;padding:13px 12px;font-size:17px}
  .side .foot{margin-top:auto;padding:12px 10px}
  .main{padding:14px;padding-bottom:90px}
  .mg-h{padding:16px;border-radius:18px;gap:8px}
  .mg-h > div:first-child{flex-basis:100%}
  .mg-h h2{font-size:26px}
  .mg-h .mg-btn{flex:1 1 auto;justify-content:center}
  .mg-tabs{flex-wrap:nowrap;overflow-x:auto;margin-inline:-14px;padding:2px 14px 8px}
  .mg-tab{flex-shrink:0}
  .mg-stats{grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
  .mg-stat{padding:12px 14px;border-radius:14px}
  .mg-stat .vl{font-size:clamp(20px,6.2vw,28px);overflow-wrap:anywhere}
  .mg-card{padding:14px 14px;border-radius:16px}
  .main .mg-fld{flex:1 1 140px;min-width:0}
  .flash{left:16px;right:16px;top:calc(72px + env(safe-area-inset-top));bottom:auto;max-width:none;text-align:center}
  .help-btn{left:14px;bottom:max(14px,env(safe-area-inset-bottom));width:50px;height:50px;font-size:23px}
  /* dialogs become sheets from the bottom */
  .mg-mod{padding:0;align-items:flex-end}
  .mg-mod-in{max-width:100% !important;max-height:94vh;border-radius:22px 22px 0 0}
  .mg-mod-h{padding:14px 16px}.mg-mod-h h3{font-size:19px}
  .mg-mod-b{padding:14px 16px}
  .mg-mod-f{padding:12px 16px;padding-bottom:max(12px,env(safe-area-inset-bottom));flex-wrap:wrap}
  .mg-mod-f .mg-btn{flex:1 1 auto;justify-content:center}
  .sf-x{font-size:30px;width:44px;height:44px}
  .tour-news{border-radius:22px 22px 0 0}
}
/* Phones: tables as cards */
@media (max-width:640px){
  .mg-tblwrap{overflow:visible;background:transparent;border:0;border-radius:0}
  .mg-tbl.has-labels,.mg-tbl.has-labels tbody,.mg-tbl.has-labels tfoot,.mg-tbl.has-labels tr{display:block;width:100%}
  .mg-tbl.has-labels thead{display:none}
  .mg-tbl.has-labels tr{background:#fff;border:1px solid var(--line);border-radius:14px;padding:8px 14px;margin-bottom:10px;box-shadow:0 2px 10px rgba(120,90,40,.05)}
  .mg-tbl.has-labels tfoot tr{background:var(--soft)}
  .mg-tbl.has-labels td{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:7px 0;border:0;border-bottom:1px dashed #efe7d6;
    text-align:left;white-space:normal !important;min-height:36px}
  .mg-tbl.has-labels td:last-child{border-bottom:0}
  .mg-tbl.has-labels td[data-label]::before{content:attr(data-label);font-weight:700;color:var(--muted);font-size:14.5px;text-align:right;flex-shrink:0;max-width:45%}
  .mg-tbl.has-labels td:not([data-label]){justify-content:flex-start;flex-wrap:wrap}
  .mg-tbl.has-labels td:empty{display:none}
  .mg-tbl.has-labels td > input,.mg-tbl.has-labels td > select{flex:1;min-width:0;max-width:62%}
  .mg-tbl.has-labels tr:hover td{background:transparent}
  .mg-tbl.has-labels td:first-child{font-size:17.5px}
  .mg-tbl.has-labels td[data-select]{justify-content:flex-start;border-bottom:0;padding-bottom:0;min-height:0}
  .mg-tbl.has-labels td[data-select]::before{content:none}
}


/* Phones and tablets: sharper. Darker text and labels, clearer field
   borders, heavier weights; outdoor light and small screens wash out the
   soft tones that read well on a desktop monitor. */
@media (max-width:1280px){
  :root{--ink:#121110;--muted:#3a352c;--line:#d9cbad;--bg:#ffffff}
  body{font-weight:500;-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale;text-rendering:optimizeLegibility}
  input,select,textarea{border:1.6px solid #b9a782;color:#0d0c0a;font-weight:600;background:#fff}
  input:focus,select:focus,textarea:focus{border-color:var(--green2);box-shadow:0 0 0 3px rgba(79,143,53,.18)}
  input::placeholder,textarea::placeholder{color:#7d7361;font-weight:500;opacity:1}
  input:disabled,select:disabled{color:#3a352c;background:#f3eee4}
  .mg-fld label{color:#221f1a;font-weight:800}
  .mg-tab{color:#3a352c;border-color:#d2c29f}
  .mg-tab.on{color:#fff}
  .mg-mod-h h3,.mg-card h3,.mg-card h4,h4{color:#0d0c0a;font-weight:800}
  .mg-h h2,.tb-title{font-weight:700}
  .mg-tbl td{color:#121110}
  .mg-tbl th{color:#2c2821;font-weight:800}
  .mg-tbl.has-labels td[data-label]::before{color:#2c2821;font-weight:800}
  .mg-tbl.has-labels tr{border-color:#d6c6a3}
  .mg-note{color:#16140f}
  .mg-stat .lb{color:#2c2821}.mg-stat .dl{color:#3a352c}.mg-stat .vl{color:#0d0c0a}
  .mg-btn.ghost{color:#23461d;border-color:#9fb58f;font-weight:700}
  .side button{color:#1c1a16;font-weight:600}.side .sec{color:#3a352c;font-weight:700}
  .tz-pick-row .t{color:#0d0c0a;font-weight:700}.tz-pick-row .s{color:#3a352c}
  .mg-chip{color:#2c2821}
}

/* Phones: nothing may be wider than the screen. A long button wraps to a
   second line, and should anything still overflow, it is clipped inside the
   page instead of pushing the whole page sideways. */
@media (max-width:820px){
  .mg-btn{white-space:normal;max-width:100%;text-align:center;line-height:1.3}
  .shell,main{max-width:100vw;overflow-x:clip}
  main img,main table,main pre,main textarea{max-width:100%}
  .mg-note,.mg-card{overflow-wrap:anywhere}
}

/* The quick button: bottom-left, above everything but dialogs. */
.fab{position:fixed;left:18px;bottom:calc(18px + env(safe-area-inset-bottom,0px));z-index:48;display:flex;flex-direction:column;align-items:flex-end;gap:10px}
/* The help button moves to the other corner, so the two never cover each other. */
.help-btn{left:auto !important;right:20px}
@media (max-width:820px){.help-btn{right:14px}}
.fab-btn{width:60px;height:60px;border-radius:50%;border:0;background:var(--green);color:#fff;font-size:32px;line-height:1;cursor:pointer;
  box-shadow:0 8px 24px rgba(30,60,25,.35);display:flex;align-items:center;justify-content:center;touch-action:manipulation;transition:transform .15s}
.fab.open .fab-btn{background:#3a352c;transform:rotate(90deg)}
.fab-menu{display:flex;flex-direction:column;gap:8px;align-items:flex-end;animation:fabIn .14s ease-out}
.fab-item{border:0;background:#fff;color:#121110;font-weight:700;font-size:16px;padding:12px 18px;border-radius:999px;cursor:pointer;white-space:nowrap;
  box-shadow:0 4px 16px rgba(0,0,0,.18);font-family:inherit}
.fab-item.main{background:var(--green);color:#fff}
.fab-back{position:fixed;inset:0;background:rgba(20,20,15,.25);z-index:47}
@keyframes fabIn{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
@media (max-width:820px){
  .hdr-act:not(.hdr-rep){display:none !important}
  .hdr-rep{padding:8px 12px !important;min-width:0 !important;width:auto !important;flex:0 0 auto !important}
  .hdr-set{padding:8px 12px !important;min-width:0 !important;width:auto !important;flex:0 0 auto !important}
  .hdr-set-t{display:none}
  main{padding-bottom:96px}
  .mg-h{flex-direction:row !important;align-items:center !important;flex-wrap:nowrap !important}
  .mg-h > div:first-child{flex:1;min-width:0}
}
@media print{.fab,.fab-back{display:none}}

@media (max-width:820px){[data-tour=ledger-kind]{flex-wrap:wrap !important;overflow:visible !important;margin-inline:0 !important;padding-inline:0 !important}}

/* Phones: the other two list views, and folders */
.view-switch{display:none}
tr.grp td{background:var(--soft);font-weight:800;cursor:pointer;padding:11px 12px;color:#4a3a20;user-select:none}
tr.grp td .grp-n{font-weight:600;color:var(--muted);font-size:.92em;margin-inline-start:8px}
tr.grp td .grp-t{float:left;direction:ltr}
.act-more{min-width:40px}
@media (max-width:640px){
  .view-switch{display:flex;width:100%;margin:0 0 10px}
  .view-switch button{padding:8px 4px;font-size:14px}
  .mg-tbl.has-labels tr.grp{padding:0;overflow:hidden;background:var(--soft);border-color:#d9c9a6}
  .mg-tbl.has-labels tr.grp td{display:block;padding:12px 14px;border:0;font-size:16px}
  html.view-rows .mg-tblwrap{overflow:visible;background:#fff;border:1px solid var(--line);border-radius:14px}
  html.view-rows .mg-tbl thead{display:none}
  html.view-rows .mg-tbl,html.view-rows .mg-tbl tbody,html.view-rows .mg-tbl tfoot{display:block;width:100%}
  html.view-rows .mg-tbl tr{display:flex;flex-wrap:wrap;align-items:baseline;gap:3px 12px;padding:9px 12px;border-bottom:1px solid #efe7d6}
  html.view-rows .mg-tbl td{display:block;padding:0;border:0;font-size:15px;white-space:normal !important;min-height:0}
  html.view-rows .mg-tbl td:first-child{flex-basis:100%;font-size:16px}
  html.view-rows .mg-tbl td:empty{display:none}
  html.view-rows .mg-tbl td:last-child{flex-basis:100%}
  html.view-rows .mg-tbl tr.grp{padding:0;display:block}html.view-rows .mg-tbl tr.grp td{display:block;padding:11px 12px}
  html.view-table .mg-tblwrap{overflow-x:auto;-webkit-overflow-scrolling:touch}
  html.view-table .mg-tbl{font-size:14px}
  html.view-table .mg-tbl th,html.view-table .mg-tbl td{white-space:nowrap;padding:8px 10px}
  html.view-table .mg-tbl tr.grp td{position:sticky;right:0}
  html.view-table .mg-tbl td > div{flex-wrap:nowrap !important}
  html.view-table .mg-tbl td > div[style*="muted"]{white-space:normal}
}
@media (max-width:640px){.mg-tbl.has-labels td.stack{flex-direction:column;align-items:flex-start;gap:4px}.mg-tbl.has-labels td.stack::before{display:none}}

/* The business's tabs: a grouped side bar on a computer. */
.tab-group{display:none}
@media (min-width:1100px){
  .book-body{display:grid;grid-template-columns:200px minmax(0,1fr);gap:22px;align-items:start}
  .book-tabs.mg-tabs{flex-direction:column;flex-wrap:nowrap;overflow:visible;position:sticky;top:14px;margin:0 !important;padding:8px;
    background:#fff;border:1px solid var(--line);border-radius:16px;gap:2px;max-height:calc(100vh - 28px);overflow-y:auto}
  .book-tabs .mg-tab{border:0;border-radius:10px;text-align:right;padding:9px 12px;background:transparent;width:100%;font-size:15px}
  .book-tabs .mg-tab:hover{background:#f6efe1}
  .book-tabs .mg-tab.on{background:var(--gold);color:#fff}
  .tab-group{display:block;font-size:12px;color:var(--muted);font-weight:800;padding:12px 12px 4px;letter-spacing:.02em;border-top:1px solid #f0ebe0;margin-top:6px}
  .book-main{min-width:0}
  .book-tabs.simple .mg-tab{font-size:16.5px;padding:12px 14px;font-weight:700}
  .book-tabs .tab-mode{margin-top:10px;padding:8px 12px;text-align:right;font-size:13px}
}
/* Simple mode: the screens inside a tab, as a row of small tabs; a payment method is one tap. */
.sub-tabs .mg-tab{padding:6px 13px;font-size:14.5px}
.book-tabs .tab-mode{font-size:13px;color:var(--muted);white-space:nowrap;flex-shrink:0}
.pay-quick .mg-tab{padding:8px 14px;font-size:15px}
.cust-head{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px}.cust-head .mg-chip{font-size:14px;padding:4px 10px}
.cust-contact{display:flex;gap:16px;flex-wrap:wrap;font-size:15px}.cust-contact a{color:var(--green);text-decoration:none;font-weight:600}
.cust-tabs .mg-tab{padding:6px 14px;font-size:14.5px}
.cust-docs tr.sel td{background:#f6efe1}
.all-tbl td.go,.all-stats .mg-stat.go{cursor:pointer}.all-tbl td.go:hover{background:#f6efe1;text-decoration:underline}
.all-stats .mg-stat.go:hover{box-shadow:0 0 0 2px var(--gold)}.all-tbl.flash{box-shadow:0 0 0 3px var(--gold);transition:box-shadow .3s}
/* Sharper: solid colours with real contrast instead of soft gradients and pale text (1.53.8). */
:root{--muted:#4a4438;--line:#d6cbb2}
.mg-h{background:var(--h1,#6e4f27);box-shadow:none;border:1px solid rgba(0,0,0,.08)}
.mg-h h2{font-family:'Assistant','Segoe UI',system-ui,sans-serif;font-weight:800;letter-spacing:-.2px}
.mg-h .sub{opacity:1;color:#fff;font-weight:500}
.mg-tab{color:#2b2a26;border-color:#cfc3a8}
.mg-tab.on{background:var(--green);border-color:var(--green);color:#fff}
.mg-card{border-color:#d6cbb2}
.mg-stat .lb{color:#3e392f;font-weight:600}
.mg-hint{color:#4a4438}
/* Phones: the top of a business in a few lines, so the content starts high. */
@media (max-width:640px){
  .mg-h{padding:10px 12px;margin-bottom:10px;border-radius:14px;gap:8px;flex-wrap:nowrap}
  .mg-h h2{font-size:19px !important}
  .mg-h .sub{font-size:12.5px !important;margin-top:1px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .mg-h > div:first-child{min-width:0}
  .mg-h .mg-btn{padding:6px 9px;font-size:15px}
  .cust-search{margin:0 0 8px}.cust-search input{padding:9px 12px;font-size:15px}
  .store-line{font-size:12px !important;margin-bottom:6px !important;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  .book-tabs.simple .grp-tab{padding:5px 2px;font-size:12px;border-radius:10px}
  .book-tabs.simple .grp-tab .gi{font-size:17px}
  .book-tabs.simple .tab-mode{display:none}
  .mg-tabs.book-tabs{margin-bottom:8px !important}
  .sub-tabs{margin-bottom:10px !important}.sub-tabs .mg-tab{padding:5px 12px;font-size:14px}
  .help-btn{width:38px !important;height:38px !important;font-size:17px !important;opacity:.85}
}
.merged-chip{margin-inline-start:8px;border:1px solid rgba(255,255,255,.5);background:rgba(255,255,255,.15);color:#fff;border-radius:999px;padding:1px 10px;font-size:12.5px;cursor:pointer;font-family:inherit}
.menu-row{display:flex;align-items:center;cursor:grab;touch-action:none;user-select:none}.menu-row.drag{cursor:grabbing;background:#f6efe1;box-shadow:0 2px 10px rgba(0,0,0,.15);position:relative;z-index:2}
.menu-row .grip{color:var(--muted);margin-inline-end:4px;font-size:15px}.menu-row.off{opacity:.45}
.menu-ctl{margin-inline-start:auto;display:flex;gap:2px}.menu-ctl button{border:1px solid var(--line);background:#fff;border-radius:6px;padding:2px 6px;cursor:pointer;font-size:12px}
.menu-edit{padding:8px 10px;display:flex;gap:10px;align-items:center;flex-wrap:wrap}.menu-edit .mg-linkish{font-size:13px;color:var(--muted)}
.cust-search{margin:-4px 0 14px;max-width:560px}.cust-search input{font-size:16px;padding:11px 14px;border-radius:12px}

/* The side bar, compact: a small logo, icons, and a fold to a narrow strip (computers). */
.brand{display:flex !important;align-items:center;gap:8px;text-align:right !important;padding:2px 6px 10px !important}
.brand img.full{display:none !important}
.brand img.mark{display:block !important;width:34px !important;height:34px !important;flex-shrink:0}
.brand-t{flex:1;min-width:0;line-height:1.15}
.brand-t b{display:block;font-size:16px;color:#6e4d22}
.brand-t small{display:block !important;font-size:11.5px !important;color:var(--gold);font-weight:700;margin:0 !important}
.side-fold{border:1px solid var(--line);background:#fff;border-radius:8px;width:28px;height:28px;cursor:pointer;color:var(--muted);font-size:15px;line-height:1;flex-shrink:0}
.side-fold:hover{color:var(--ink);border-color:var(--gold)}
.side .ic{width:26px;height:26px;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0;font-size:15px}
.side .bk-ini{border-radius:50%;color:#fff;font-weight:800;font-size:13px}
.side .lbl{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.side .foot-a{display:flex;gap:10px;flex-wrap:wrap;margin:4px 0}
.side .foot-a button{text-decoration:none !important}
@media (min-width:821px){
  .side{width:212px !important;padding:12px 8px !important;position:sticky;top:0;height:100vh;overflow-y:auto;transition:width .18s}
  .side button.bk{padding:8px 8px !important;font-size:15px !important;gap:8px}
  .side .sec{padding:10px 8px 2px !important}
  .side.mini{width:62px !important;padding:12px 6px !important}
  .side.mini .lbl,.side.mini .brand-t,.side.mini .sec{display:none !important}
  .side.mini .brand{flex-direction:column;padding:2px 0 10px !important}
  .side.mini button.bk{justify-content:center;padding:8px 0 !important}
  .side.mini .foot{padding:8px 0}
  .side.mini .foot-a{flex-direction:column;align-items:center}
}
@media (max-width:820px){.side-fold{display:none}}

/* Room under the last row, so the floating buttons never cover it. */
.main{padding-bottom:120px}
.book-tabs.simple .grp-tab .gi{margin-inline-end:6px}
/* Phones: the five tabs side by side, an icon over each word, all in sight. */
@media (max-width:640px){
  .mg-tabs.book-tabs.simple{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:4px;overflow:visible;margin-inline:0;padding:0}
  .book-tabs.simple .grp-tab{display:flex;flex-direction:column;align-items:center;gap:2px;padding:7px 2px;font-size:12.5px;border-radius:12px;min-width:0}
  .book-tabs.simple .grp-tab .gi{margin:0;font-size:19px;line-height:1}
  .book-tabs.simple .grp-tab .gl{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%}
  .book-tabs.simple .tab-mode{grid-column:1/-1;text-align:center;padding:2px 0}
  .sub-tabs{flex-wrap:nowrap;overflow-x:auto}
}
@media (min-width:821px){
  .help-btn{right:auto !important;left:26px !important;bottom:96px !important;width:42px !important;height:42px !important;font-size:19px !important}
  .brand-t b{font-size:15px;white-space:nowrap}
}
`;

/* ===================================================================== ui */
export function Field({ label, children }) { return <div className="mg-fld"><label>{label}</label>{children}</div>; }

export function Box({ title, onClose, children, footer, wide }) {
  return (
    <div className="mg-mod" onClick={onClose}>
      <div className="mg-mod-in" style={wide ? { maxWidth: 780 } : undefined} onClick={e => e.stopPropagation()}>
        <div className="mg-mod-h"><h3>{title}</h3><button className="sf-x" onClick={onClose} aria-label="סגור">×</button></div>
        <div className="mg-mod-b">{children}</div>
        {footer && <div className="mg-mod-f">{footer}</div>}
      </div>
    </div>
  );
}

export const grid = { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(min(180px,100%),1fr))', gap: 12 };

export const row = { display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' };

/* ================================================================== login */
export function Login() {
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [signup, setSignup] = useState(false);
  const go = async (e) => {
    e.preventDefault(); setBusy(true); setErr('');
    try {
      if (signup) await createUserWithEmailAndPassword(cloud.auth, email.trim(), pw);
      else await signInWithEmailAndPassword(cloud.auth, email.trim(), pw);
    } catch (x) {
      const c = String(x?.code || '');
      setErr(c.includes('email-already') ? 'המשתמש כבר קיים. היכנס עם הסיסמה שלו.'
        : c.includes('weak-password') ? 'סיסמה חלשה מדי. לפחות 6 תווים.'
        : c.includes('operation-not-allowed') || c.includes('configuration-not-found') ? 'בפרויקט ה-Firebase לא הופעלה כניסה באימייל וסיסמה (Authentication ← Sign-in method).'
        : c.includes('invalid') || c.includes('wrong') || c.includes('not-found') ? 'אימייל או סיסמה שגויים'
        : c.includes('too-many') ? 'יותר מדי ניסיונות. נסה שוב בעוד כמה דקות.' : 'הכניסה נכשלה: ' + c);
    }
    setBusy(false);
  };
  return (
    <form className="login" onSubmit={go}>
      <div className="card">
        <img src={LOGO} alt="Tizon Health" />
        <h1>Books · הנהלת חשבונות</h1>
        <div className="seg">
          <button type="button" className={!signup ? 'on' : ''} onClick={() => { setSignup(false); setErr(''); }}>כניסה</button>
          <button type="button" className={signup ? 'on' : ''} onClick={() => { setSignup(true); setErr(''); }}>משתמש חדש</button>
        </div>
        {signup && <div className="mg-note" style={{ fontSize: 13 }}>
          הוזמנת לעסק? נרשמים כאן <b>באימייל שבעל העסק הוסיף</b>, והעסקים שלך יופיעו מיד אחרי הכניסה.</div>}
        <Field label="אימייל"><input type="email" dir="ltr" value={email} onChange={e => setEmail(e.target.value)} autoComplete="username" autoFocus /></Field>
        <Field label="סיסמה"><input type="password" dir="ltr" value={pw} onChange={e => setPw(e.target.value)} autoComplete={signup ? 'new-password' : 'current-password'} /></Field>
        {err && <div className={'mg-note ' + (err.startsWith('נשלח') ? '' : 'bad')}>{err}</div>}
        <button className="mg-btn" disabled={busy || !email || !pw} style={{ justifyContent: 'center', padding: '12px 15px' }}>{busy ? '…' : signup ? 'צור משתמש והיכנס' : 'כניסה'}</button>
        {!signup && <button type="button" className="mg-linkish" style={{ alignSelf: 'center' }} disabled={!email}
                onClick={async () => { try { await sendPasswordResetEmail(cloud.auth, email.trim()); setErr('נשלח מייל לאיפוס הסיסמה'); } catch { setErr('לא הצלחתי לשלוח מייל איפוס'); } }}>שכחתי סיסמה</button>}
        <div className="login-foot">
          <span dir="ltr">{cloud.cfg.projectId}</span> · גרסה {VERSION}
          <button type="button" className="mg-linkish" style={{ fontSize: 12, color: 'var(--muted)' }}
                  onClick={() => { if (window.confirm('לנתק את הענן ולחזור לשמירה במחשב הזה?')) { localStorage.removeItem(CLOUD_KEY); if (BUILT_IN_CLOUD) lsSet(LOCAL_ONLY_KEY, true); location.reload(); } }}>
            עבודה בלי ענן</button>
        </div>
      </div>
    </form>
  );
}

/* ---------------------------------------------------------- device lock */
/* An optional PIN for this device: a clinic computer others can reach. The
   PIN never leaves the device; only a salted hash of it is kept. The lock
   closes again after 15 minutes without activity. */
export const PIN_KEY = 'tzbooks_pin', UNLOCK_KEY = 'tzbooks_unlocked', PIN_RESET_KEY = 'tzbooks_pin_reset';

export async function pinHash(pin, salt) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(salt + ':' + pin));
  return [...new Uint8Array(h)].map(b => b.toString(16).padStart(2, '0')).join('');
}

export function LockScreen({ onUnlock, who }) {
  const [pin, setPin] = useState('');
  const [err, setErr] = useState('');
  const [tries, setTries] = useState(0);
  const go = async (e) => {
    e.preventDefault();
    const p = lsGet(PIN_KEY, null);
    if (p && await pinHash(pin, p.salt) === p.hash) { sessionStorage.setItem(UNLOCK_KEY, '1'); onUnlock(); return; }
    setTries(t => t + 1); setPin(''); setErr('קוד שגוי');
  };
  return (
    <form className="login" onSubmit={go}>
      <div className="card" style={{ maxWidth: 340 }}>
        <img src={LOGO} alt="Tizon Health" />
        <h1>המערכת נעולה</h1>
        {who && <div style={{ textAlign: 'center', color: 'var(--muted)', fontSize: 14 }}>{who}</div>}
        <Field label="קוד"><input type="password" inputMode="numeric" dir="ltr" autoFocus value={pin} disabled={tries >= 5}
          onChange={e => setPin(e.target.value.replace(/\D/g, '').slice(0, 8))} style={{ textAlign: 'center', fontSize: 22, letterSpacing: 8 }} /></Field>
        {err && <div className="mg-note bad">{err}{tries >= 5 ? '. יותר מדי ניסיונות: סגור את הדפדפן ונסה שוב.' : ''}</div>}
        <button className="mg-btn" disabled={pin.length < 4 || tries >= 5} style={{ justifyContent: 'center' }}>פתח</button>
        {cloud && <button type="button" className="mg-linkish" style={{ fontSize: 13 }} onClick={async () => {
          if (!window.confirm('לצאת ולהיכנס שוב עם האימייל והסיסמה? אחרי הכניסה הנעילה תתבטל בכל המכשירים, ואפשר לקבוע קוד חדש.')) return;
          sessionStorage.setItem(PIN_RESET_KEY, '1'); await signOut(cloud.auth); location.reload(); }}>שכחתי את הקוד</button>}
      </div>
    </form>
  );
}

/* ==================================================================== app */
export const LOCAL_USER = { email: 'local' };

/* ================================================================ guided tours
   Every screen has a short tour. A step points at an element marked with
   data-tour="…" and records the version it appeared in (since).
     · The first time a screen is opened, its tour runs by itself.
     · After an update, only the steps newer than the last visit run, marked
       "חדש", and a "what's new" window lists the changes once.
     · The "?" button (and the מדריך page) replays any tour at any time.
   tour-check.mjs runs before every build and stops it when a step points at
   an anchor that no longer exists, when a step is newer than VERSION, or when
   VERSION has no entry in CHANGES. So the guide cannot fall behind the app:
   a release that changes a screen has to update its tour to build at all. */
export const TOUR_KEY = 'tzbooks_tours';

export const SEEN_KEY = 'tzbooks_seen_version';

export const verCmp = (a, b) => {
  const x = String(a || '0').split('.').map(Number), y = String(b || '0').split('.').map(Number);
  for (let i = 0; i < 3; i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return d > 0 ? 1 : -1; }
  return 0;
};

export const CHANGES = [
  { v: '1.53.9', date: '14.12.26', items: ['תיקון: הדוח היומי הראה 0 הכנסות. הוא נפתח לפני שמסמכי היום מ-iCount נכנסו (המשיכה המתוזמנת רצה רק בערב). עכשיו כל פתיחה של עסק שמחובר ל-iCount מושכת קודם את המסמכים האחרונים, והדוח מחכה לה. בתחתית הדוח כתוב מתי iCount עודכן.'] },
  { v: '1.53.8', date: '07.12.26', items: ['נראות חדה יותר: כותרת בצבע מלא במקום מעבר צבעים, טקסט כהה יותר, מסגרות ברורות, והלשונית הפעילה בירוק מלא.', 'בטלפון: ראש העסק, החיפוש והלשוניות תופסים הרבה פחות מקום, והתוכן מתחיל גבוה.', 'הצעת השילוב מופיעה גם כשלאחד העסקים (למשל החנות) לא הוזן מספר עוסק.'] },
  { v: '1.53.7', date: '07.12.26', items: ['רקע לבן מלא במקום הבז׳, גם בתפריט הצד. הכרטיסים מופרדים בקו דק וצל עדין.'] },
  { v: '1.53.6', date: '07.12.26', items: ['🔗 כשיש שני עסקים עם אותו מספר עוסק (למשל הקליניקה והחנות), מופיעה בראש העסק הצעה לשלב אותם לעסק אחד בלחיצה: הכול במקום אחד, וכל הכנסה מהחנות מסומנת 🛒 חנות. אפשר לבטל.', 'אחרי השילוב העסק שמשולב לא מופיע יותר בתפריט. בראש העסק הראשי כתוב "🛒 כולל את החנות", ולחיצה עליו פותחת את החנות, ושם אפשר גם לבטל את השילוב.', 'מסך ההגדרות נקרא עכשיו גם בכותרת ⚙️ הגדרות.'] },
  { v: '1.53.5', date: '07.12.26', items: ['✉ מייל יוצא: ⚙️ הגדרות ← מייל יוצא. כתובת Gmail וסיסמת אפליקציה, והשרת שולח בעצמו מסמכים, כרטסות, תזכורות ודוחות. הסיסמה נבדקת ונשמרת רק בשרת, ומגיע מייל בדיקה.', 'עד שמגדירים מייל יוצא, "שלח מסמכים" בכרטיס הלקוח פותח מייל מהתיבה שלך, עם קובצי ה-PDF מוכנים לצירוף (בטלפון: דרך חלון השיתוף).'] },
  { v: '1.53.4', date: '07.12.26', items: ['תיקון: בשליחת מסמכים מכרטיס הלקוח אפשר לסמן גם מסמכים שיובאו מ-iCount בלי קובץ. הם נשלחים כעותק PDF שכתוב עליו "העתק · המקור הופק ב-iCount" (בלי חתימה דיגיטלית, כי לא הופקו כאן).', 'שליחת מסמכים מכרטיס הלקוח גם בוואטסאפ: בטלפון הקבצים עצמם נשלחים; במחשב הם נשמרים ווואטסאפ נפתח עם הרשימה.', 'האימייל לשליחה מתמלא לבד: אם אין ללקוח אימייל ברשימה, נלקח האחרון מהמסמכים שלו (למשל מ-iCount).'] },
  { v: '1.53.3', date: '07.12.26', items: ['🌙 משיכה מ-iCount במועדים שאתה קובע: הגדרות העסק ← iCount ← מועד ראשון ומועד שני (לא חובה). עד שקובעים, המשיכה נשארת ב-21:30.'] },
  { v: '1.53.2', date: '07.12.26', items: ['נראות: בטלפון חמש הלשוניות נכנסות בשורה אחת, אייקון מעל כל מילה, בלי לגלול הצידה.', 'מסכי המסמכים: כפתור אחד למסמך הרגיל, ושאר סוגי המסמכים תחת "＋ מסמך אחר".', 'ברשימת המסמכים: הדפסה, PDF, וואטסאפ ומייל בהישג יד, ושאר הפעולות (קבלה, זיכוי, ביטול יתרה, מספר הקצאה) מאחורי ⋯. "✓ נשלח" מופיע תמיד.', 'רווח בתחתית כל מסך, כך שהכפתורים הצפים לא מסתירים את השורה האחרונה.', 'שליחת מסמכים מכרטיס הלקוח: כפתור "בחר הכול" גלוי גם בטלפון.', 'תיקון: היתרה בכרטיס הלקוח הראתה חוב על חשבוניות מ-iCount ששולמו בקבלה מ-iCount. עכשיו היא היתרה של הכרטסת.'] },
  { v: '1.53.1', date: '07.12.26', items: ['יופיי: כפתור "📥 העתק מהחנות" בהגדרות דפי הסליקה. מעתיק לעסק את פרטי חשבון היופיי שהחנות כבר עובדת איתם (אימייל ומפתח API). מהחנות רק קוראים, ושם לא משתנה דבר.'] },
  { v: '1.53.0', date: '07.12.26', items: ['📨 שליחת כמה מסמכים ללקוח במייל אחד: בכרטיס הלקוח ← מסמכים ← בוחרים שנה (למשל 2025) ← מסמנים (או "בחר הכול") ← שלח. כל מסמך מצורף כ-PDF, חתום כשיש תעודה; מסמכים מ-iCount נשלחים כקישור לעותק שלהם ב-iCount. ליד כל מסמך רואים מתי נשלח.', 'בתפריט הצד: "גיבוי וענן" נקרא עכשיו ⚙️ הגדרות (הגיבוי והענן בפנים).'] },
  { v: '1.52.1', date: '07.12.26', items: ['⭐ סידור התפריט בגרירה (עכבר או אצבע) במקום חצים.'] },
  { v: '1.52.0', date: '07.12.26', items: ['⭐ סדר את התפריט (בתחתית תפריט הצד): מזיזים כל פריט למעלה או למטה ומסתירים מה שלא צריך. הסידור נשמר ועובר לכל המכשירים; "סדר ברירת מחדל" מחזיר את המקורי.', 'כל העסקים: לחיצה על הכנסות, הוצאות, רווח או מע״מ בטבלה פותחת את העסק ישר במסך הנכון. גם "מה דורש טיפול" פותח ישר את המסך המתאים (בנק, הוצאות, הכנסות).'] },
  { v: '1.51.1', date: '07.12.26', items: ['תפריט הצד מסודר מחדש: העסקים למעלה, אחריהם כל העסקים, ואז הכלים (חיפוש ושאלות, המאמן, מסלול השקה) והכללי.', 'כרטסת ללקוח בקלות: בכרטיס הלקוח ← כרטסת ← בוחרים שנה (למשל 2025) ← 💬 וואטסאפ, ✉ מייל או 🖨 PDF. גם בכרטסת המלאה נוספו כפתורי שנה ושליחה בוואטסאפ.'] },
  { v: '1.51.0', date: '07.12.26', items: ['◻ מצב פשוט: 5 לשוניות במקום 18. 🏠 בית, 🧾 מסמכים (כולל סליקה וגבייה), 👥 לקוחות (כולל פריטים), 💸 הוצאות (כולל ספקים ובנק), 📊 דוחות (מע״מ, רווח והפסד, כרטסת, ייצוא ועוד). בתוך כל לשונית יש שורת לשוניות קטנות. שום דבר לא נמחק, ו"☰ כל הלשוניות" מחזיר את הרשימה המלאה.', 'הפקת מסמך מהירה יותר: ללקוח קיים לא מוצגים שדות בכלל; ללקוח חדש רק טלפון ואימייל (ח.פ. וכתובת בלחיצה). אמצעי התשלום בלחיצה אחת, והתוכנה זוכרת את האחרון. ניכוי במקור והערה נפתחים רק כשצריך.', 'הגדרות: רק 6 השורות של היום-יום. השאר תחת "הגדרות מתקדמות".', 'כרטיס לקוח כמו ב-iCount: שם, יתרה ומחזור למעלה; טלפון, וואטסאפ ואימייל בלחיצה; לשוניות פרטי הלקוח, מסמכים וכרטסת. רשימת הלקוחות מצומצמת לשם, טלפון, אימייל, מחזור ופעילות אחרונה.', '🔍 שורת חיפוש לקוח בראש כל עסק, כמו ב-iCount: מקלידים שם, טלפון, אימייל או ח.פ., ובחירה פותחת מיד את כרטיס הלקוח.'] },
  { v: '1.50.1', date: '06.12.26', items: ['🌙 המשיכה האוטומטית מ-iCount עברה ל-21:30 בערב, מהיום.'] },
  { v: '1.50.0', date: '06.12.26', items: ['🧹 השלמת פרטי לקוחות (לקוחות ← השלמת פרטים): לכל לקוח שיש לו רק אימייל, התוכנה מחפשת את אותו אימייל בכל המסמכים ובהזמנות החנות, ומשלימה שם, טלפון, ח.פ. וכתובת. רק שדות ריקים מתמלאים.', 'מי שכבר רשום פעם נוספת עם שם מופנה לאיתור הכפילויות. מי שקנה ואין לו פרטים בשום מקום מקבל רשימה לייצוא, כדי לפנות אליו.', 'מי שרק נרשם בחנות ולא קנה אפשר להסתיר מהרשימה, בלי למחוק. ברגע שיקנה הוא יופיע שוב לבד.'] },
  { v: '1.49.0', date: '05.12.26', items: ['🌙 משיכה אוטומטית מ-iCount כל ערב ב-23:00: השרת מושך לבד את המסמכים של 7 הימים האחרונים ומוסיף רק את החדשים, גם כשהתוכנה סגורה. ב-iCount לא משתנה דבר. פועל לכל עסק שמחובר ל-iCount; אפשר לכבות בהגדרות העסק ← iCount.', 'בפתיחה הראשונה אחרי המשיכה רואים כמה מסמכים נכנסו בערב, והלקוחות החדשים מהם מצטרפים לרשימת הלקוחות.', 'אם המשיכה הלילית נכשלה (למשל מפתח iCount שפג), ההודעה מופיעה בהגדרות iCount.'] },
  { v: '1.48.0', date: '05.12.26', items: ['האפליקציה מהירה יותר בטעינה ובעדכונים: הקוד פוצל לקבצים לפי מסכים. מסכים שלא פותחים כל יום (המאמן, החיפוש, מסלול ההשקה, כל העסקים, הגדרות, משתמשים, מדריך, רשות המסים והייצוא) נטענים רק כשנכנסים אליהם, והספריות הגדולות נשמרות בדפדפן בין עדכון לעדכון. שום דבר בהתנהגות לא השתנה.'] },
  { v: '1.47.0', date: '05.12.26', items: ['שילוב פשוט של הקליניקה והחנות, כמו ב-iCount (הגדרות העסק ← שילוב עסקים ותחומי פעילות): הכול בעסק אחד, וההכנסות מהאתר מסומנות "🛒 חנות". בלי העתקות ובלי חלוקה לתחומים; העסק השני נשאר מוסתר ואפשר לבטל.', 'ברשימת ההכנסות: הזמנה מהאתר שיש לה חשבונית ב-iCount מסומנת עכשיו 🛒 חנות (ולא "מסמכים שהופקו"), ונכללת בסינון "מהחנות".'] },
  { v: '1.46.1', date: '02.10.26', items: ['דוח שבועי: שבוע מלא מראשון עד שבת (במקום שישי עד חמישי). במייל ובחלון הוא מגיע ביום ראשון בבוקר על השבוע שעבר; בלשונית "השבוע" רואים את השבוע הנוכחי מראשון.'] },
  { v: '1.46.0', date: '02.10.26', items: ['📎 צירוף קבצים למאמן: תמונה, צילום מסך (אפשר להדביק עם Ctrl+V), PDF, אקסל או טקסט. תמונה מכווצת כבר במכשיר (למשל מ-3 MB לכ-300 KB) לפני השליחה, ורואים כמה.', 'המאמן מנתח את הקובץ: למשל צילום של רישום שגוי, והוא אומר מה לא תקין, למה, ואיך מתקנים (איזה מסך, איזה שדה, מה הערך הנכון).'] },
  { v: '1.45.3', date: '02.10.26', items: [
    'רווח שלילי (הפסד) מוצג בשורה אחת עם סימן המינוס. בכרטיס צר המינוס ירד לשורה נפרדת ונראה כמו סכום חיובי.',
    'האייקונים בתפריטים ובכפתורים (🧾, 👥 ועוד) מוצגים גם ב-Windows 7, ולא כריבועים ריקים.'] },
  { v: '1.45.2', date: '02.10.26', items: ['כשעולה גרסה חדשה מופיעה הודעה "יש גרסה חדשה" עם כפתור עדכון, בלי לחפש איך לרענן.'] },
  { v: '1.45.1', date: '02.10.26', items: ['עסק שאוחד לא נעלם מהתפריט: הוא מסומן "אוחד", הנתונים שלו שמורים, ובפתיחתו יש כפתור "↩ בטל את האיחוד" שמסיר את העותקים מהעסק השני ומחזיר הכל כמו שהיה.', 'בחלון האיחוד כתוב במפורש איזה עסק נשאר ואיזה מוסתר, ואזהרה כשבעסק שמוסתר יש יותר מסמכים.'] },
  { v: '1.45.0', date: '02.10.26', items: ['🧩 תחומי פעילות: עסק אחד (מספור אחד, מע״מ אחד, קובץ מבנה אחיד אחד) עם תחומים: קליניקה, צמחים, חנות מקוונת, קורסים. לכל תחום הכנסות, הוצאות ורווח, וגרף של 12 חודשים (לשונית תחומים).', 'שיוך אוטומטי: הזמנות מהאתר לחנות המקוונת; מסמך לפי הפריטים או מילים בשורות (למשל צמח, פורמולה, תמצית לצמחים), גם במסמכים מ-iCount; הוצאה לפי הספק, או למשותף. אפשר לבחור תחום בכל מסמך, הוצאה, הכנסה, פריט וספק.', '"נמכר בקליניקה לפי פריט": מה יצא מהמלאי בלי לעבור באתר, לעדכון ידני של המלאי בחנות.', 'איחוד עסקים עם אותו מספר עוסק (הגדרות העסק ← תחומי פעילות): הרשומות מועתקות עם התחום שלהן, החיבור לחנות עובר, והעסק הישן נשאר מוסתר כמו שהיה. נחסם אם בעסק השני יש מסמכים אמיתיים במספור משלו.'] },
  { v: '1.44.1', date: '02.10.26', items: ['נקודות זיכוי: אפשר להקליד מספר עם נקודה עשרונית (2.75) או פסיק (2,5), ולמחוק ולהקליד מחדש. שדה ריק כבר לא מאפס את הזיכוי בחישוב, אלא נחשב 2.25.'] },
  { v: '1.44.0', date: '02.10.26', items: ['🔎 חיפוש ושאלות (בתפריט הצד, או Ctrl+K מכל מקום): מחפשים מסמך, לקוח, סכום, הוצאה, ספק או פריט בכל העסקים; מונחים (נקודות זיכוי, מקדמות, ניכוי במקור…) עם הסבר וקישור למקום במערכת; ואיפה נמצא כל דבר.', 'כל שאלה אחרת נשלחת למאמן (🤖 שאל, או במיקרופון), והוא עונה לפי המספרים וההגדרות שלך ומפנה למסך המתאים.'] },
  { v: '1.43.0', date: '02.10.26', items: ['לשונית חדשה 📬 גבייה: דוח גיול חובות (מי חייב, כמה ומאיזה זמן: עד 30, 31–60, 61–90, מעל 90 יום), עם הדפסה וייצוא.', 'תזכורות אוטומטיות: כל יום א׳–ה׳ בשעה שבוחרים השרת שולח ללקוחות החייבים תזכורת במייל, עם קישור לתשלום בכרטיס. תשלום בקישור מפיק קבלה על החשבוניות. ללקוח בלי מייל ההודעה מוכנה לשליחה בוואטסאפ בלחיצה. מספר תזכורות, מרווח, סכום מינימלי, ו"בלי תזכורות" ללקוח מסוים.', 'הוראות קבע: חיוב חודשי קבוע. ביום שנקבע השרת יוצר קישור לתשלום ושולח ללקוח; כשמשלם, הקבלה מופקת לבד. רואים מי שילם החודש.', 'התאמת סליקת אשראי (בלשונית בנק): מעלים דוח עסקאות או זיכויים מחברת האשראי, והמערכת מראה מה שולם ואין עליו קבלה, איזו קבלה לא הופיעה בדוח, ועמלות.'] },
  { v: '1.42.3', date: '02.10.26', items: ['תוכנית שהגיעה כקוד (בגלל מירכאות כמו מע"מ, או תשובה שנקטעה) מוצגת עכשיו כצ׳קליסט רגיל, גם תוכנית שכבר שמורה. המאמן גם מתבקש לכתוב מע״מ עם ״.'] },
  { v: '1.42.2', date: '02.10.26', items: ['המאמן: כשהמודל מחזיר תשובה ריקה, השרת מבקש שוב עם יותר מקום, ולא שומר תוכנית ריקה. תוכנית שנשמרה ריקה מסומנת, עם "↻ בנה מחדש".'] },
  { v: '1.42.1', date: '02.10.26', items: ['תוכנית: כפתור "👁 הצג" פותח את התוכנית המעוצבת בתוך האפליקציה, ומשם מורידים או מדפיסים. אחרי הורדה מופיעה הודעה עם שם הקובץ.', 'אוטומטי: כל תוכנית, גם ישנה שנכתבה כטקסט, מקבלת צ׳קליסט עם תאריכים. כשמבקשים בשיחה "תבנה לי תוכנית…" המאמן בונה תוכנית עם צ׳קליסט ופותח אותה.'] },
  { v: '1.42.0', date: '02.10.26', items: ['מיקרופון במאמן החכם (🎤): מדברים בעברית והטקסט נכנס לתיבה. גם בהערה לתוכנית ובנושא תוכנית.', 'תוכניות עם צ׳קליסט: כל תוכנית נבנית בשלבים, עם משימות, תאריך יעד לכל משימה, יעדים ל-30/60/90 יום ומה מודדים. מסמנים מה בוצע (מסונכרן לכל המכשירים) ורואים התקדמות ואיחורים.', 'תוכנית לכל נושא שתכתוב, וכפתור "📋 הפוך לתוכנית עם צ׳קליסט" מתחת לתשובה ארוכה בשיחה.', 'הורדת תוכנית כקובץ HTML מעוצב עם צ׳קליסט שעובד גם מחוץ לאפליקציה, והדפסה.'] },
  { v: '1.41.0', date: '02.10.26', items: ['מסלול השקה (בתפריט הצד, 🚀): צ׳קליסט עם תאריכים מהפיילוט ועד שהקליניקה עובדת על Tizon Finance — הכנה, תיק הרישום ברשות המסים, עבודה במקביל ל-iCount, והמעבר. הערות, שינוי תאריכים ומשימות משלך, מסונכרן לכל המכשירים, ואפשר להדפיס.'] },
  { v: '1.40.0', date: '02.10.26', items: ['מסמכים חדשים ("＋ מסמכים נוספים" בלשונית מסמכים): הצעת מחיר, הזמנה, תעודת משלוח והזמנת רכש. לא מסמכי מס ולא הכנסה; מהם מפיקים חשבונית בלחיצה "→ חשבונית".', 'קבלה על פיקדון (לא נספרת כהכנסה), הפקדת בנק של מזומן וצ׳קים שעוד לא הופקדו, החזרת שיק (פותחת שוב את החוב) וביטול יתרה, מהשורה של המסמך.', 'ריטיינרים: חיוב חודשי קבוע ללקוח. כל חודש הם ממתינים להפקה, ולחיצה אחת מפיקה את כולם.', 'במבנה האחיד נכנסים הזמנה (100), תעודת משלוח (200), הזמנת רכש (500) והפקדת בנק (420) לפי הקודים הרשמיים.'] },
  { v: '1.39.2', date: '02.10.26', items: ['מסמך שנחתם דיגיטלית נושא חותמת נראית: "🔏 חתום דיגיטלית" עם שם בעל התעודה, במקום שורת החתימה. החתימה עצמה בתוך הקובץ, ורואים אותה ב-Adobe Reader.'] },
  { v: '1.39.1', date: '02.10.26', items: ['PDF של מסמך: עמוד אחד כשהמסמך נכנס בעמוד (בלי עמוד שני ריק).'] },
  { v: '1.39.0', date: '02.10.26', items: ['שם חדש: Tizon Finance · הנהלת חשבונות, חשבוניות וליווי פיננסי למטפלים. השם מופיע במסך, במסמכים, במיילים, בדוחות ובקובצי המבנה האחיד. הנתונים, הכתובת והגיבויים לא השתנו.'] },
  { v: '1.38.1', date: '02.10.26', items: ['חתימה דיגיטלית: כפתור "✨ צור תעודה עצמית" יוצר תעודה בשרת (המפתח לא יוצא ממנו), וכל PDF נחתם מיד. מסומנת כתעודה עצמית עד שמעלים תעודה מגורם מאשר.'] },
  { v: '1.38.0', date: '02.10.26', items: ['חתימה דיגיטלית: מעלים את קובץ התעודה (‎.pfx/.p12) ומקלידים את הסיסמה שלה ישירות באפליקציה (גיבוי וענן ← חתימה דיגיטלית). שניהם נשמרים רק בשרת. בלי הגדרות ב-Netlify.', 'הסבר מאיפה מזמינים תעודה, והודעה ברורה כשהסיסמה שגויה.'] },
  { v: '1.37.0', date: '02.10.26', items: ['רישום התוכנה ברשות המסים: כפתור "🧪 הפק קובץ דוגמה לרישום" בלשונית רשות המסים. כל סוגי הרשומות, 10 מסמכים מכל סוג, מלקוחות לדוגמה, בלי לגעת בספרים.', 'רשומות M100 (פריטים) לפי המפרט, אפשרות לכלול אותן בייצוא.', 'פלט הסיכום כולל הודעת סיום ומאזן בוחן תנועות, כנדרש בסעיפים 2.6 ו-5.4.'] },
  { v: '1.36.2', date: '02.10.26', items: ['מבנה אחיד: "מספר מקשר" ברשומת הכותרת של כל מסמך (C100) נכתב כמו בשורות הפירוט (D110/D120). זה מה שהסימולטור סימן כשגיאה.'] },
  { v: '1.36.1', date: '02.10.26', items: ['מבנה אחיד, לפי דוח הסימולטור: מספר עוסק של יצרן התוכנה (ברירת מחדל: מספר העוסק של העסק) ושם תוכנת הכיווץ נכתבים ב-INI.TXT.', 'מסמך שמופיע פעמיים נכנס פעם אחת, ומסמכים שונים עם אותו סוג ומספר מוצגים לבדיקה במקום להיכנס לקובץ.'] },
  { v: '1.36.0', date: '02.10.26', items: ['הלקוחות נשמרים בחבילות, כמו היסטוריית המסמכים: פתיחת עסק קוראת כמה רשומות במקום רשומה לכל לקוח (אלפים בחנות). הטעינה מהירה יותר, והמכסה היומית של Firebase מספיקה להרבה יותר כניסות.', 'בפעם הראשונה שבעל העסק נכנס, הלקוחות מתארגנים בחבילות לבד. שום דבר לא משתנה בעבודה: חיפוש, עריכה, מיזוג ומחיקה כרגיל.'] },
  { v: '1.35.3', date: '02.10.26', items: ['iCount: כשהמכסה היומית של Firebase נגמרת, ההודעה אומרת את זה במקום "עומס ב-Google".'] },
  { v: '1.35.2', date: '02.10.26', items: ['המאמן החכם: הודעת שגיאה ברורה כשאין יתרה בחשבון Anthropic, כשהשרתים עמוסים או כששם המודל לא מוכר, עם ההודעה המקורית מ-Anthropic.'] },
  { v: '1.35.1', date: '02.10.26', items: ['המאמן החכם: שדה מפתח ה-API מופיע תמיד, גם לפני שכל הנתונים נטענו ואם השרת לא ענה; כפתור 🤖 בראש מסך המאמן קופץ אליו.'] },
  { v: '1.35.0', date: '01.10.26', items: ['🤖 המאמן החכם (במסך המאמן): שיחה עם Claude על המספרים שלך, ושאלות מוכנות בלחיצה.', 'תוכניות 90 יום לפי תחום: הקליניקה, החנות, קורסים, Tizon Health, שיווק, אוברדרפט ותזרים, וקיצוץ הוצאות. נשמרות, מתעדכנות ומודפסות.', 'עובד עם מפתח API של Anthropic שנשמר רק בשרת.'] },
  { v: '1.34.1', date: '01.10.26', items: ['המאמן בנייד: תקרות ההוצאה והחשבונות מוצגים בשורות כפולות, בלי חיתוך בצד.'] },
  { v: '1.34.0', date: '01.10.26', items: ['🎯 המאמן הפיננסי (בתפריט הצד): יעד הכנסה חודשי עם מדרגות (50, 100, 150 אלף), תחזית לסוף החודש וכמה צריך ליום עבודה, 12 חודשים מול היעד.', 'יציאה מהאוברדרפט: חשבונות, מסגרות, ריבית וחובות; כמה להחזיר בחודש כדי לצאת עד תאריך, או כמה זמן ייקח.', 'כמה להפריש החודש למס, ביטוח לאומי ומע״מ; תקרות הוצאה לכל קטגוריה; הערות המאמן מהנתונים; ופגישת חודש.'] },
  { v: '1.33.0', date: '01.10.26', items: ['דוחות עסק: יומי בערב, שבועי ביום שישי בבוקר (שישי עד חמישי) וחודשי ב-1 לחודש. הכנסות, הוצאות ורווח, מול התקופה הקודמת, החודש או השנה עד עכשיו, ומאיפה הגיעו ההכנסות ועל מה הלכו ההוצאות.', 'הדוח מגיע במייל (מייל אחד לכל העסקים) ונפתח גם כחלון קופץ כשנכנסים. כפתור 📊 דוחות בראש העסק פותח כל דוח בכל זמן. הגדרות: ⚙ ← דוחות.'] },
  { v: '1.32.0', date: '01.10.26', items: ['בנייד: מתג תצוגה מעל כל רשימה (כרטיסים, שורות או טבלה), כל מכשיר זוכר את הבחירה.', 'מסמכים: קיבוץ לתיקיות לפי חודש, לקוח או סוג, עם מספר המסמכים והסכום בכל תיקייה.', 'בנייד הפעולות של כל מסמך מתקפלות מאחורי ⋯, והכרטיס קטן בהרבה.'] },
  { v: '1.31.1', date: '01.10.26', items: ['תיקון: דף סליקה שממתין לתשלום כבר לא קורא את כל המסמכים מהענן כל 20 שניות (זה מה שגמר את המכסה היומית של Firebase). עכשיו נבדקים רק הדפים הממתינים, כל 30 שניות, ורק בחצי השעה הראשונה.', 'כשהמכסה היומית של מסד הנתונים נגמרת, מוצגת הודעה ברורה בעברית במקום resource-exhausted.'] },
  { v: '1.31.0', date: '01.10.26', items: ['לשונית ייצוא חדשה תחת כלים: Excel מלא עם גיליון לכל רשימה (מסמכים, תקבולים, הכנסות, הוצאות, מע״מ לפי חודש, פקודות יומן, מאזן בוחן, לקוחות, ספקים, פריטים, בנק), חבילת ZIP לרואה החשבון, מבנה אחיד, CSV לכל רשימה וגיבוי של העסק. בחירת תקופה אחת לכולם.'] },
  { v: '1.30.1', date: '01.10.26', items: ['במחשב: העמודה הימנית צרה וקומפקטית יותר, עם לוגו קטן, וכפתור » שמכווץ אותה לפס צר של אייקונים (העסקים כעיגולים עם האות הראשונה). המערכת זוכרת את הבחירה.'] },
  { v: '1.30.0', date: '01.10.26', items: [
    'במחשב: הלשוניות של העסק עברו לסרגל צד קבוע, בקבוצות: עבודה יומית, כספים, דוחות ומיסים. בנייד ובטאבלט הן נשארות למעלה.',
    'עריכת דף סליקה שעוד לא שולם (✎ ערוך): נוצר קישור חדש עם הפרטים המעודכנים, והקודם מבוטל.'] },
  { v: '1.29.2', date: '01.10.26', items: ['לשונית "💳 סליקה" קבועה בכל עסק: כל דפי הסליקה, דף חדש, וכשעוד לא מוגדר ספק סליקה, מה חסר וכפתור להגדרה.'] },
  { v: '1.29.1', date: '01.10.26', items: ['iCount: מסמכים חדשים נמשכים בכל פתיחה של העסק (לכל היותר פעם ב-20 דקות) ולא רק פעם ביום. בלשונית המסמכים יש כפתור "↻ משוך מ-iCount" עם התוצאה, ושגיאה מוצגת במקום להיבלע. מסמך של היום תמיד בטווח.'] },
  { v: '1.29.0', date: '01.10.26', items: [
    'מסך הגדרות לכל עסק (⚙ בראש העסק): פרטי העסק, דפי סליקה (זד קרדיט ויופיי), iCount, חשבוניות מ-Gmail, החנות, רשות המסים, מיסים ומקדמות, הוצאות קבועות, משתמשים וגיבוי. בכל אחד רואים אם הוא מוגדר (✓), ומגדירים אותו באותו מקום.',
    'בלשונית המסמכים: הסבר והפניה להגדרת דפי סליקה כשהם עוד לא מוגדרים.'] },
  { v: '1.28.2', date: '01.10.26', items: [
    'יופיי: טופס התשלום נשלח כמו בתוסף הרשמי של יופיי, עם האימייל והנייד של הלקוח, כך שהם כבר ממולאים בעמוד התשלום.'] },
  { v: '1.28.1', date: '01.10.26', items: [
    'יופיי: התיאור שנשלח לעמוד התשלום הוא שורה אחת בלי מרכאות. שורות נפרדות שיבשו את כפתור התשלום בעמוד של יופיי.'] },
  { v: '1.28.0', date: '01.10.26', items: [
    'יופיי בלי מפתח API: מספיק האימייל של חשבון יופיי. הלקוח משלם בטופס של יופיי עם הסכום של הדף.',
    'כשיופיי מדווח שהתשלום עבר מקבלים מייל, ובדפי הסליקה מופיע "אישור והפקת חשבונית": לחיצה אחת מפיקה ושולחת אותה.',
    'מפתח API של יופיי נשאר רשות: מי שמוסיף אותו מקבל חשבונית אוטומטית אחרי בדיקה מול יופיי.'] },
  { v: '1.27.0', date: '01.10.26', items: [
    'דפי סליקה גם דרך יופיי (uPay): בגיבוי וענן ← דפי סליקה מזינים אימייל חשבון יופיי ומפתח API לכל עסק.',
    'כשמוגדרים גם זד קרדיט וגם יופיי, בוחרים בכל דף סליקה דרך מי. כל תשלום ביופיי נבדק מול יופיי לפני שהחשבונית מופקת ונשלחת.'] },
  { v: '1.26.0', date: '01.10.26', items: [
    'לשונית "לתשלום": בכל תקופה (חודשית או דו-חודשית) כמה מגיע לרשויות. מע״מ (עסקאות פחות תשומות), מקדמת מס הכנסה (מחזור × השיעור מההודעה) וביטוח לאומי. כל העסקים באותו מספר עוסק נספרים יחד.',
    'השוואה לרואה החשבון: מזינים את הסכומים שהוא שלח, ורואים ✓ תואם או ⚠ הפרש, עם הסבר על הסיבות הנפוצות להפרש. הדפסה וייצוא.',
    'בכל סוף תקופה: התראה בסקירה, והדוח נכלל במייל הארכיון החודשי.'] },
  { v: '1.25.0', date: '01.10.26', items: ['הוצאות קבועות מתחילת השנה: כפתור "📅 השלם מתחילת השנה" רושם את כל החודשים מינואר, ובהדבקת רשימה אפשר לבחור "מתחילת השנה". חודש שכבר נרשם לא נרשם שוב.'] },
  { v: '1.24.2', date: '01.10.26', items: ['צפי המס: מס הכנסה וביטוח לאומי (כולל מס בריאות) בנפרד, כל אחד עם המקדמות שלו, כמה להפריש לחודש וכמה נותר לשלם.'] },
  { v: '1.24.1', date: '01.10.26', items: ['הדבקת הוצאות קבועות: שם כמו "מילניום" כבר לא נחתך.'] },
  { v: '1.24.0', date: '01.10.26', items: ['הוצאה קבועה משוערת (למשל ספק חומרי גלם בממוצע ₪5,000): כל חודש נרשמת הערכה "לבדיקה". כשהחשבונית בפועל מגיעה במייל, היא מחליפה את ההערכה במקום להיכפל. אפשר גם לעדכן את הסכום ידנית.'] },
  { v: '1.23.2', date: '01.10.26', items: ['נייד צר: כרטיסים ברשות המסים ובמסכים נוספים כבר לא נחתכים בצד. שום כרטיס לא רחב מהמסך.'] },
  { v: '1.23.1', date: '01.10.26', items: ['הוצאות קבועות: "חלק העסק (%)" להוצאות של קליניקה בתוך הבית (שכירות, ארנונה, חשמל, מים). רושמים את הסכום המלא, ונרשם רק החלק של העסק. בהדבקה: "ארנונה, 1100, 1, 25%".'] },
  { v: '1.23.0', date: '01.10.26', items: [
    'הוצאות קבועות (בלשונית הוצאות): שכירות, טלפון, ביטוח, רואה חשבון וכו׳. מגדירים פעם אחת, וכל חודש ההוצאה נרשמת לבד ביום שלה, עם מע״מ לקיזוז, ונכנסת לרווח והפסד, למע״מ ולצפי המס.',
    'הדבקת רשימה: שורה לכל הוצאה ("שכירות, 4500, 1"), והמערכת מזהה שם, סכום, יום וקטגוריה.'] },
  { v: '1.22.0', date: '01.10.26', items: [
    'צפי מס הכנסה לפי ההכנסות וההוצאות: מס לפי מדרגות 2026 פחות נקודות זיכוי, ביטוח לאומי ומס בריאות לעצמאי, כמה להפריש כל חודש וכמה נותר לשלם אחרי מקדמות. כל העסקים באותו מספר עוסק מחושבים יחד. חברה מחושבת לפי מס חברות 23%.',
    'בלשונית רווח והפסד: הפירוט המלא ("איך זה חושב?"), נקודות זיכוי, מקדמות וניכויי פנסיה. בסקירה: אריח עם הצפי לשנה.'] },
  { v: '1.21.0', date: '30.09.26', items: [
    '"＋ הכנסה" פותח את טופס המסמך המלא (חיפוש לקוח, פריטים, מחירים), כי הכנסה נרשמת בהפקת חשבונית. רישום ידני של הכנסה עם מסמך ממקום אחר נשאר כקישור בלשונית ההכנסות.',
    'כפתור עגול מהיר בפינה (כמו ב-iCount): חשבונית מס קבלה, שאר סוגי המסמכים, דף סליקה והוצאה, מכל לשונית.',
    'בנייד ראש העסק קומפקטי: הכפתורים הגדולים עברו לכפתור המהיר.'] },
  { v: '1.20.0', date: '30.09.26', items: [
    'אחרי הפקת מסמך: מסך "הופק" עם שליחה ללקוח בלחיצה אחת. בנייד ה-PDF עצמו נשלח בוואטסאפ (או בכל אפליקציה). במייל נשלח עותק חתום, והכתובת כבר ממולאת. הדפסה, PDF ו"מסמך נוסף" באותו מקום.',
    'ברשימת המסמכים בנייד: כפתור 📲 שתף ששולח את ה-PDF עצמו.'] },
  { v: '1.19.3', date: '30.09.26', items: [
    'תאריכים לפי שעון ישראל: מסמך שמופק אחרי חצות נרשם ביום ובחודש הנכונים (קודם, בין 00:00 ל-03:00 הוא נרשם ביום הקודם).',
    'מסמך שההפקה שלו נתקעה ונוסתה שוב לא יופק פעמיים.',
    'לא ניתן להפיק קבלה או זיכוי אמיתיים על מסמך ניסיון. זיכוי מחושב לפי שיעור המע״מ של החשבונית המקורית. תקרת מזומן כוללת קבלות קודמות על אותה חשבונית. חובה תאריך.',
    'הדפסה: רק הדפסה ראשונה מסומנת "מקור", גם בלחיצה כפולה.',
    'הגנה על נתונים: ההיסטוריה הארוזה לא תידרס אם הטעינה נכשלה. שחזור מגיבוי לא מחליף מסמכים ומונים עדכניים. מיזוג עסקים כפולים לא מוחק דבר אם משהו לא נקרא או לא הועתק.',
    'איתור כפילויות: "מזג את הוודאיות" לא ממזג יותר בני משפחה שחולקים טלפון או אימייל.',
    'עוסק פטור עם חנות: קבלות iCount לא נספרות פעמיים. זיכוי ספק (הוצאה שלילית) ניתן לעריכה. שיעור מע״מ ריק לא נשמר.',
    'תוקנו: כפתור שגוי בלשונית פריטים, נעילה אוטומטית אחרי ביטול הקוד, רענון שהעלים רשומה שנשמרה באותו רגע, גיבוי שבועי שנשלח פעמיים.'] },
  { v: '1.19.2', date: '30.09.26', items: ['מהירות: רשימות ארוכות (מסמכים, הכנסות, הוצאות, לקוחות) מציגות את 100 החדשים ו"הצג עוד". המסכים נפתחים מיד גם עם אלפי מסמכים היסטוריים. הסכומים, החיפוש והייצוא ממשיכים לכלול הכול.'] },
  { v: '1.19.1', date: '30.09.26', items: ['נייד: תיקון מסך שזז הצידה (כפתור ארוך בלשונית הייבוא). מעכשיו שום רכיב לא יכול לדחוף את הדף הצידה.'] },
  { v: '1.19.0', date: '30.09.26', items: [
    'חשבוניות ספקים מ-Gmail: סקריפט קטן בחשבון Google שלך שולח לכאן כל שעה חשבוניות וקבלות שמגיעות במייל. הן ממתינות בלשונית ההוצאות.',
    'רישום בלחיצה: הסכום, המע״מ, התאריך, מספר החשבונית והספק נקראים מקובץ ה-PDF ומתמלאים לבד. אתה רק מאשר.',
    'כל הוצאה שנרשמה כך שומרת את החשבונית המקורית (📎).'] },
  { v: '1.18.1', date: '30.09.26', items: ['נייד וטאבלט: תצוגה חדה וברורה יותר. טקסט וכותרות כהים יותר, מסגרות שדות בולטות וגופן עבה יותר.'] },
  { v: '1.18.0', date: '30.09.26', items: [
    'כפתור 🧾 בראש כל עסק: הפקת חשבונית מס קבלה בלחיצה אחת.',
    'בחירת לקוח בחיפוש: לפי שם, טלפון, אימייל או ח.פ. (גם שמות קודמים של לקוח ממוזג). הלקוחות האחרונים מופיעים ראשונים, והפרטים מתמלאים לבד.',
    'הוספת פריטים בחיפוש: מקלידים חלק מהשם או הקוד ולוחצים. לחיצה נוספת מוסיפה כמות. הנמכרים ביותר ראשונים.',
    'בטופס "הכנסה חדשה" יש מעבר ישיר להפקת מסמך ללקוח.'] },
  { v: '1.17.0', date: '30.09.26', items: [
    'איתור כפילויות בלקוחות: מוצא את אותו אדם גם בשם בסדר הפוך, בשם מקוצר, עם שגיאת כתיב או בשם פרטי בלבד, ומציע קבוצות למיזוג. אתה בוחר מי נשאר ומי נכלל.',
    'לקוח ממוזג שומר את השמות האחרים, כך שכל המסמכים וההזמנות שלהם נספרים אליו בכרטסת ובמחזור.',
    'הכרטסת מהירה גם עם אלפי לקוחות ומסמכים.'] },
  { v: '1.16.2', date: '30.09.26', items: [
    'מיזוג לקוחות מהחנות: לפני המיזוג מוצג מה יקרה (חדשים, מה יושלם אצל קיימים, כפילויות בתוך החנות), ואחריו פס התקדמות. שום פרט קיים לא מוחלף.',
    'לקוח שכבר נמשך מהחנות מזוהה לפי הקישור שלו, גם אם שמו או הטלפון השתנו.',
    'לשונית הלקוחות מהירה גם עם אלפי לקוחות ומסמכים.'] },
  { v: '1.16.1', date: '30.09.26', items: [
    'פתיחה מהירה: העסק מוצג מיד, וההיסטוריה המיובאת והזמנות החנות נטענות ברקע ומתווספות כשהן מגיעות (עם חיווי קטן בזמן הטעינה).'] },
  { v: '1.16.0', date: '30.09.26', items: [
    'היסטוריה מ-iCount נשמרת ארוזה: אלפי מסמכים ישנים נקראים בכמה קריאות בלבד, כך שהמכסה החינמית היומית של Firebase לא נגמרת.',
    'שדות המפתח (iCount, זד קרדיט) לא מתמלאים יותר אוטומטית מסיסמאות שמורות בדפדפן.'] },
  { v: '1.15.5', date: '30.09.26', items: ['חיבור ל-iCount: תיקון עומס בבדיקת ההרשאות מול Google (429).'] },
  { v: '1.15.4', date: '30.09.26', items: ['חיבור ל-iCount: בדיקת הבעלות משלבת את מפתח השירות ואת הכניסה שלך.'] },
  { v: '1.15.3', date: '30.09.26', items: ['מסמכים ממוינים מהחדש לישן לפי תאריך המסמך.', 'חיבור ל-iCount: זיהוי בעלות גם כשמפתח השירות שהועלה שייך לפרויקט אחר.'] },
  { v: '1.15.2', date: '30.09.26', items: ['השרת עובד בלי הגדרות נוספות ב-Netlify: מזהה הפרויקט מובנה, והרשאות נבדקות לפי הכניסה שלך.', 'עסק כפול ריק נמחק בלחיצה אחת ממסך כל העסקים.'] },
  { v: '1.15.1', date: '30.09.26', items: ['חיבור ל-iCount: הודעת שגיאה מפורטת, כדי לדעת בדיוק מה חסר.'] },
  { v: '1.15.0', date: '30.09.26', items: [
    'חיבור ישיר ל-iCount: המסמכים נמשכים מ-iCount בלי לייצא קבצים, ואפשר שמסמכים חדשים ייכנסו לבד פעם ביום.'] },
  { v: '1.14.0', date: '30.09.26', items: [
    'עסקים כפולים: זיהוי ומיזוג לעסק אחד, בלי לאבד נתונים. העברה מהמכשיר לענן כבר לא יוצרת כפילויות.',
    'מסמכים שיובאו מ-iCount: הדפסת העתק נאמן למקור.'] },
  { v: '1.13.1', date: '30.09.26', items: ['ייבוא פריטים מ-iCount: קובץ XLS ישן נקרא ישירות, המע״מ לפי העמודה בקובץ, קטגוריה ויחידה מתוך הגיליונות, ופריטים מחוקים מדולגים.'] },
  { v: '1.13.0', date: '30.09.26', items: [
    'פריטים: ייבוא מוצרים ישירות מהחנות, עם בחירה אילו לייבא.',
    'פריטים: תיבות סימון למחיקה של פריט אחד, כמה, או כל הרשימה.'] },
  { v: '1.12.0', date: '30.09.26', items: [
    'מראה אחיד ומותאם לכל מכשיר: בטלפון תפריט נפתח מהצד, טבלאות מוצגות ככרטיסים וחלונות נפתחים מלמטה; בטאבלט טקסט וכפתורים גדולים יותר ולשוניות בשורה אחת.'] },
  { v: '1.11.0', date: '30.09.26', items: [
    'חיבור קבוע לחנות לכל המכשירים: מתחברים פעם אחת בגיבוי וענן, וכל מכשיר קורא את החנות דרך השרת בלי להתחבר בעצמו.',
    'גם קוד הנעילה עובר עכשיו בין המכשירים.'] },
  { v: '1.10.0', date: '30.09.26', items: [
    'כרטסת: לקוח, ספק וכל חשבון בהנהלת החשבונות, עם יתרת פתיחה ויתרה מצטברת. הדפסה, אקסל ושליחה ללקוח.',
    'מאזן בוחן לכל תקופה.'] },
  { v: '1.9.2', date: '30.09.26', items: ['חיבור לחנות: כתובת אתר שהוזנה במקום מזהה החנות מתוקנת לבד ל-main.', 'ההודעה על סנכרון ההגדרות מפנה לחוקים העדכניים.'] },
  { v: '1.9.1', date: '30.09.26', items: ['תיקון בנייה ב-Netlify (תיקיית public).'] },
  { v: '1.9.0', date: '30.09.26', items: [
    'פריטים: קטלוג מוצרים ושירותים לכל עסק, עם ייבוא מ-iCount. בחשבונית בוחרים פריט והמחיר נכנס לבד.',
    'דפי סליקה של זד קרדיט: שולחים ללקוח קישור, הוא משלם בכרטיס (גם בתשלומים), ומיד מופקת חשבונית מס קבלה חתומה ונשלחת אליו במייל.',
    'הגדרה חד-פעמית: גיבוי וענן ← דפי סליקה.'] },
  { v: '1.8.3', date: '30.09.26', items: ['כל ההגדרות עוברות אוטומטית בענן לכל מכשיר: רישום התוכנה, ההדרכות, הגיבוי השבועי והארכיון החודשי (בלי כפילויות בין מכשירים).'] },
  { v: '1.8.2', date: '30.09.26', items: ['טקסט גדול משמעותית בטלפון: כפתורים, טבלאות, טפסים והדרכה.'] },
  { v: '1.8.1', date: '30.09.26', items: [
    'חיבור אוטומטי לענן בכל מכשיר: לא צריך יותר להדביק הגדרות. נכנסים עם אימייל וסיסמה.'] },
  { v: '1.8.0', date: '30.09.26', items: [
    'הדרכה אינטראקטיבית בכל מסך: סיור קצר שרץ בפעם הראשונה, ואחרי כל עדכון מציג רק את מה שחדש.',
    'כפתור "?" בפינת המסך מפעיל שוב את ההדרכה של המסך הנוכחי.',
    'דף "מדריך" בתפריט: כל הסיורים במקום אחד, ורשימת השינויים בכל גרסה.',
    'חלון "מה חדש" שמופיע פעם אחת אחרי כל עדכון.'] },
  { v: '1.7.0', date: '29.09.26', items: [
    'מסך כניסה חדש, משתמשים והרשאות: בעלים, מפיק מסמכים וצופה. נעילה בקוד במכשיר.',
    'מספרי הקצאה אוטומטיים מרשות המסים.',
    'תקרת מזומן, ארכיון חודשי ורשומות הנהלת חשבונות (B100/B110) במבנה האחיד.'] },
  { v: '1.6.0', date: '', items: ['שליחת לקוחות לחנות (סנכרון דו-כיווני): רק בלחיצה, ורק לקוחות חדשים.'] },
  { v: '1.5.0', date: '', items: ['לשונית לקוחות וכרטיס לקוח, ייבוא לקוחות מ-iCount (אקסל או CSV) וסנכרון מהחנות.'] },
  { v: '1.4.0', date: '', items: ['ייבוא מ-iCount (וכל תוכנה רשומה) דרך קובץ מבנה אחיד.'] },
  { v: '1.3.0', date: '', items: ['PDF אמיתי, חתימה דיגיטלית ושליחה במייל, ניכוי במקור, יומן פעולות, צפייה בלבד לרואה חשבון וייצוא מבנה אחיד.'] },
  { v: '1.2.0', date: '', items: ['הפקת מסמכים במספור רציף: חשבונית מס, קבלה, חשבונית מס קבלה, זיכוי ועוד.'] },
  { v: '1.1.0', date: '', items: ['קישור לחנות בקריאה בלבד: הזמנות ששולמו נספרות כהכנסה.'] },
  { v: '1.0.1', date: '', items: ['לוגו וצבעי המותג.'] },
  { v: '1.0.0', date: '', items: ['הגרסה הראשונה: עסקים, הכנסות, הוצאות, ספקים, בנק, מע״מ ורווח והפסד.'] },
];

export const TOUR_CTX = {
  welcome: 'התחלה', all: 'כל העסקים', coach: 'המאמן הפיננסי', dash: 'סקירה', docs: 'מסמכים', customers: 'לקוחות', income: 'הכנסות',
  expenses: 'הוצאות', suppliers: 'ספקים', bank: 'בנק', vat: 'מע״מ', pay: 'לתשלום', bset: 'הגדרות העסק', paypages: 'דפי סליקה', pnl: 'רווח והפסד', tax: 'רשות המסים',
  items: 'פריטים', ledger: 'כרטסת', export: 'ייצוא', import: 'ייבוא', settings: 'הגדרות', users: 'משתמשים והרשאות', help: 'מדריך',
};

export const BOOK_CTX = ['dash', 'docs', 'collect', 'segs', 'customers', 'items', 'ledger', 'income', 'expenses', 'suppliers', 'bank', 'vat', 'pnl', 'tax', 'export', 'import'];

export const WRITERS = ['owner', 'clerk'];

export const TOURS = {
  welcome: [
    { title: 'ברוך הבא ל-Tizon Finance', text: 'סיור של דקה. מעבירים שלבים עם "הבא" או עם החצים במקלדת, ויוצאים בכל רגע עם Esc.', since: '1.0.0' },
    { t: 'welcome-card', title: 'מתחילים מעסק', text: 'כל עסק הוא ספר נפרד, עם סוג עוסק ומע״מ משלו. אפשר להתחיל מהחנות, מהקליניקה או מכל עסק אחר.', since: '1.0.0' },
    { t: 'side-new', title: 'עוד עסק', text: 'מכאן מוסיפים עסקים בכל רגע.', since: '1.0.0' },
    { t: 'side-settings', title: 'הגדרות', text: 'בלי ענן הנתונים נשמרים בדפדפן הזה בלבד. כדאי לחבר ענן או לגבות לעיתים קרובות.', since: '1.0.0' },
    { t: 'help-btn', title: 'עזרה בכל מסך', text: 'הכפתור הזה מפעיל את ההדרכה של המסך שאתה נמצא בו.', since: '1.8.0' },
  ],
  all: [
    { title: 'כל העסקים במבט אחד', text: 'המסך הזה מחבר את כל העסקים: הכנסות, הוצאות, מע״מ ומה דורש טיפול.', since: '1.0.0', roles: ['owner', 'viewer'] },
    { title: 'ברוך הבא', text: 'יש לך הרשאה להפיק מסמכים ולנהל לקוחות בעסקים שבתפריט. בוחרים עסק כדי להתחיל.', since: '1.7.0', roles: ['clerk'] },
    { t: 'all-period', title: 'תקופה', text: 'בוחרים חודש או תקופת דיווח, וכל המספרים במסך מתעדכנים.', since: '1.0.0' },
    { t: 'all-stats', title: 'הסיכום', text: 'הכנסות, הוצאות ורווח של כל העסקים יחד, לפני מע״מ.', since: '1.0.0' },
    { t: 'all-table', title: 'עסק עסק', text: 'שורה לכל עסק: הכנסות, הוצאות, רווח ומע״מ, ומעבר מהיר לעסק עצמו.', since: '1.0.0' },
    { t: 'all-vat', title: 'מע״מ לפי עוסק', text: 'עסקים עם אותו מספר עוסק מדווחים יחד, ולכן מחוברים כאן לדיווח אחד.', since: '1.0.0' },
    { t: 'all-alerts', title: 'מה דורש טיפול', text: 'הזמנות בלי מסמך, שורות בנק שלא הותאמו ועוד. כדאי לעבור על זה פעם בשבוע.', since: '1.0.0' },
    { t: 'all-chart', title: '12 חודשים', text: 'המגמה לאורך השנה: הכנסות לפי עסק מול הוצאות.', since: '1.0.0' },
    { t: 'side-books', title: 'העסקים שלך', text: 'כל עסק בתפריט נפתח לספר משלו, עם לשוניות למסמכים, לקוחות, הכנסות ועוד.', since: '1.0.0' },
    { t: 'side-new', title: 'עסק חדש', text: 'מוסיפים עוד עסק בכל רגע.', since: '1.0.0' },
    { t: 'side-users', title: 'משתמשים והרשאות', text: 'מי נכנס לאיזה עסק: בעלים, מפיק מסמכים או צופה.', since: '1.7.0' },
    { t: 'side-settings', title: 'הגדרות', text: 'גיבוי, ענן, חתימה דיגיטלית, חיבור לחנות ורשות המסים.', since: '1.0.0' },
    { t: 'side-help', title: 'המדריך', text: 'כל ההדרכות במקום אחד, ורשימת השינויים בכל גרסה.', since: '1.8.0' },
    { t: 'help-btn', title: 'עזרה בכל מסך', text: 'הכפתור הזה מפעיל את ההדרכה של המסך שאתה נמצא בו. אחרי כל עדכון ההדרכה מציגה רק את מה שחדש.', since: '1.8.0' },
  ],
  coach: [
    { t: 'coach-goal', title: 'היעד', text: 'כמה נכנס החודש מול היעד, תחזית לסוף החודש, כמה צריך ליום עבודה, ו-12 החודשים האחרונים מול הקו.', since: '1.34.0' },
    { t: 'coach-notes', title: 'מה המאמן רואה', text: 'הערות מהנתונים עצמם: קצב, הוצאות שעלו, ריבית, הפרשות ולקוחות קבועים שלא חזרו.', since: '1.34.0' },
    { t: 'coach-debt', title: 'יציאה מהאוברדרפט', text: 'יתרות, מסגרות וריבית. המאמן מחשב כמה להחזיר בחודש כדי לצאת עד תאריך, או כמה זמן ייקח בהחזר שבחרת.', since: '1.34.0' },
    { t: 'coach-reserve', title: 'להפריש', text: 'כמה לשים בצד החודש למס, ביטוח לאומי ומע״מ, ומה כבר הופרש.', since: '1.34.0' },
    { t: 'coach-caps', title: 'תקרות הוצאה', text: 'תקרה לכל קטגוריה מול מה שיצא החודש והממוצע, והוצאות קבועות לבדיקה.', since: '1.34.0' },
    { t: 'coach-ai', title: 'המאמן החכם', text: 'שיחה עם Claude על המספרים שלך, ותוכניות 90 יום לפי תחום: קליניקה, חנות, קורסים, שיווק, אוברדרפט.', since: '1.35.0' },
    { t: 'coach-checkin', title: 'פגישת החודש', text: 'כמה שורות בתחילת כל חודש: מה עבד, מה לא, ומה עושים עכשיו.', since: '1.34.0' },
  ],
  dash: [
    { t: 'hdr-reports', title: 'דוחות', text: 'הכנסות והוצאות של היום, השבוע או החודש, מול התקופה הקודמת. הדוח נפתח גם לבד בערב, ביום ראשון (השבוע שעבר, ראשון עד שבת) וב-1 לחודש, ונשלח במייל.', since: '1.33.0' },
    { t: 'book-head', title: 'הספר של העסק', text: 'סוג העוסק, מספר העוסק ושיעור המע״מ. מכאן גם עורכים את פרטי העסק.', since: '1.0.0' },
    { t: 'book-tabs', title: 'הלשוניות', text: 'כל עבודת העסק כאן: מסמכים, לקוחות, פריטים, הכנסות, הוצאות, בנק, מע״מ, רווח והפסד ורשות המסים.', since: '1.0.0' },
    { t: 'dash-month', title: 'חודש', text: 'בוחרים חודש והמספרים מתעדכנים.', since: '1.0.0' },
    { t: 'dash-stats', title: 'המספרים של החודש', text: 'הכנסות, הוצאות, רווח ומע״מ לתשלום.', since: '1.0.0' },
    { t: 'dash-alerts', title: 'מה דורש טיפול', text: 'דברים שכדאי לסגור: הזמנות בלי מסמך, שורות בנק פתוחות ועוד. לחיצה מעבירה ללשונית המתאימה.', since: '1.0.0' },
    { t: 'dash-chart', title: 'שנה אחורה', text: 'הכנסות מול הוצאות ב-12 החודשים האחרונים.', since: '1.0.0' },
  ],
  docs: [
    { t: 'fab', title: 'הכפתור המהיר', text: 'מכל לשונית: לחיצה על + בפינה פותחת חשבונית מס קבלה, שאר סוגי המסמכים, דף סליקה או הוצאה.', since: '1.21.0' },
    { t: 'quick-doc', title: 'הפקה מהירה', text: 'מכל מקום בעסק: לחיצה כאן פותחת מסמך חדש (חשבונית מס קבלה, או קבלה לעוסק פטור).', since: '1.18.0' },
    { t: 'book-tabs', title: 'העסקים שלך', text: 'יש לך הרשאה להפיק מסמכים ולנהל לקוחות. שתי הלשוניות כאן.', since: '1.7.0', roles: ['clerk'] },
    { t: 'docs-mode', title: 'ניסיון או אמיתי', text: 'במצב ניסיון המסמכים מסומנים T- ולא נספרים. במצב אמיתי הם מסמכי מס: מספור רציף, בלי מחיקה ובלי עריכה.', since: '1.2.0' },
    { t: 'docs-new', title: 'הפקת מסמך', text: 'בוחרים סוג: חשבונית מס, קבלה, חשבונית מס קבלה, זיכוי ועוד. הסוגים מותאמים לסוג העוסק.', since: '1.2.0', roles: WRITERS },
    { t: 'docs-more', title: 'מסמך אחר', text: 'חשבונית מס, קבלה, זיכוי, חשבון עסקה, הצעת מחיר, הזמנה, תעודת משלוח, הזמנת רכש, קבלה על פיקדון, הפקדת בנק וריטיינרים.', since: '1.40.0' },
    { t: 'docs-filters', title: 'סינון', text: 'לפי חודש, סוג ומקור (Tizon Finance או iCount). כאן רואים גם כמה חשבוניות עוד פתוחות.', since: '1.2.0' },
    { t: 'docs-table', title: 'המסמכים', text: 'מכל מסמך אפשר להפיק PDF חתום, להדפיס ולשלוח במייל או בוואטסאפ. הדפסה חוזרת מסומנת "העתק".', since: '1.2.0' },
    { t: 'docs-paynew', title: 'דף סליקה', text: 'קישור לתשלום בכרטיס (זד קרדיט) ששולחים ללקוח בוואטסאפ או במייל. כשהוא משלם, החשבונית מופקת ונשלחת אליו לבד.', since: '1.9.0', roles: WRITERS },
    { t: 'docs-pay', title: 'מעקב אחרי תשלומים', text: 'כל הקישורים ששלחת: מה ממתין, מה שולם ואיזה מסמך הופק. הרשימה מתעדכנת לבד.', since: '1.9.0' },
    { t: 'docs-table', title: 'מספר הקצאה', text: 'חשבונית מעל הסף לעוסק מורשה צריכה מספר הקצאה. כשרשות המסים מחוברת, מבקשים אותו מכאן בלחיצה.', since: '1.7.0' },
  ],
  customers: [
    { t: 'cust-stats', title: 'הלקוחות', text: 'כמה לקוחות, כמה עם אימייל וטלפון, וכמה פעילים השנה.', since: '1.5.0' },
    { t: 'cust-dups', title: 'איתור כפילויות', text: 'מוצא את אותו לקוח שנרשם כמה פעמים: שם בסדר הפוך, שם מקוצר, שגיאת כתיב, שם פרטי בלבד, או אותו טלפון / אימייל. אתה בוחר מי נשאר ומי נכלל, והמסמכים של כולם נספרים אליו.', since: '1.17.0' },
    { t: 'cust-fix', title: 'השלמת פרטי לקוחות', text: 'לקוחות שיש להם רק אימייל (בדרך כלל נרשמו בחנות): השם והטלפון מושלמים מהמסמכים ומהזמנות החנות עם אותו אימייל. מי שקנה ואין לו פרטים בשום מקום נכנס לרשימה לפנייה, ומי שרק נרשם אפשר להסתיר.', since: '1.50.0' },
    { t: 'cust-store', title: 'סנכרון עם החנות', text: 'לקוחות החנות נקראים לכאן ומתמזגים בלחיצה, אחרי שרואים מה יקרה: חדשים מתווספים, ולקיימים נוספים רק פרטים חסרים. לחנות נוספים רק לקוחות חדשים, בלחיצה, ואף פרט קיים שם לא משתנה.', since: '1.6.0' },
    { t: 'cust-tools', title: 'חיפוש, הוספה וייבוא', text: 'מחפשים לפי שם, טלפון, אימייל או ח.פ. אפשר להוסיף לקוח, לייבא מ-iCount ולייצא לאקסל.', since: '1.5.0', roles: WRITERS },
    { t: 'cust-table', title: 'כרטיס לקוח', text: 'מחזור ופעילות אחרונה לכל לקוח. בכרטיס יש גם כפתור לכרטסת. כפילויות מתאחדות לפי ח.פ., ורק כשהשם תואם גם לפי אימייל או טלפון.', since: '1.5.0' },
  ],
  items: [
    { t: 'items-tools', title: 'פריטים', text: 'המוצרים והשירותים של העסק, עם מחיר. מוסיפים כאן, מייבאים מהחנות, או מ-iCount (אקסל או CSV).', since: '1.9.0' },
    { t: 'items-table', title: 'מחיקה של כמה יחד', text: 'מסמנים פריטים בתיבות, או את כולם בתיבה שבכותרת, ומוחקים בלחיצה אחת.', since: '1.13.0', roles: ['owner'] },
    { t: 'items-table', title: 'הקטלוג', text: 'בחשבונית ובדף סליקה בוחרים פריט, והמחיר נכנס לבד, גם כשהמסמך לפני מע״מ והמחיר כולל אותו. כאן רואים גם כמה נמכר מכל פריט.', since: '1.9.0' },
  ],
  ledger: [
    { t: 'ledger-kind', title: 'כרטסות', text: 'כרטסת לקוח, כרטסת ספק, כרטסת של כל חשבון בהנהלת החשבונות, ומאזן בוחן.', since: '1.10.0' },
    { t: 'ledger-range', title: 'תקופה', text: 'בוחרים תאריכים. יתרת הפתיחה מחושבת מכל מה שלפני התקופה. מכאן גם מדפיסים, מייצאים לאקסל ושולחים ללקוח.', since: '1.10.0' },
    { t: 'ledger-list', title: 'בחירה', text: 'הרשימה ממוינת לפי גובה היתרה. באדום: מי שחייב לך.', since: '1.10.0' },
    { t: 'ledger-tb', title: 'מאזן בוחן', text: 'כל החשבונות, חובה וזכות בתקופה, ובדיקה שהכול מאוזן. לחיצה על חשבון פותחת את הכרטסת שלו.', since: '1.10.0' },
    { t: 'ledger-table', title: 'התנועות', text: 'חשבוניות בחובה, קבלות וזיכויים בזכות, ויתרה מצטברת בכל שורה. כולל מסמכים שיובאו מ-iCount.', since: '1.10.0' },
  ],
  income: [
    { t: 'inc-filters', title: 'הכנסות', text: 'סינון לפי חודש, חיפוש וייצוא לאקסל. בעסק שמחובר לחנות, הזמנות ששולמו נכנסות לכאן לבד.', since: '1.0.0' },
    { t: 'inc-table', title: 'הרשימה', text: 'כל הכנסה עם תאריך, לקוח, מסמך ומע״מ.', since: '1.0.0' },
  ],
  expenses: [
    { t: 'exp-inbox', title: 'חשבוניות מהמייל', text: 'חשבוניות ספקים שהגיעו ל-Gmail ממתינות כאן. "רשום כהוצאה" קורא את הקובץ וממלא סכום, מע״מ, תאריך וספק. בפעם הראשונה: "חבר את Gmail".', since: '1.19.0' },
    { t: 'exp-recurring', title: 'הוצאות קבועות', text: 'מגדירים פעם אחת (או מדביקים רשימה), וכל חודש ההוצאה נרשמת לבד ביום שלה. אפשר להשהות או לעצור בכל רגע.', since: '1.23.0' },
    { t: 'exp-filters', title: 'הוצאות', text: 'סינון לפי חודש וקטגוריה, וייצוא לאקסל.', since: '1.0.0' },
    { t: 'exp-table', title: 'הרשימה', text: 'כל הוצאה עם ספק, קטגוריה ומע״מ מוכר. הסכומים נכנסים לדוח המע״מ ולרווח והפסד.', since: '1.0.0' },
  ],
  suppliers: [
    { t: 'sup-new', title: 'ספק חדש', text: 'שם, ח.פ., קטגוריה ופרטי קשר. ההוצאות מקושרות לספק.', since: '1.0.0', roles: ['owner'] },
    { t: 'sup-table', title: 'הספקים', text: 'כמה שולם לכל ספק השנה.', since: '1.0.0' },
  ],
  bank: [
    { t: 'bank-tools', title: 'דף בנק', text: 'מורידים מהבנק CSV ומעלים כאן. "התאמה אוטומטית" מחפשת הכנסה או הוצאה באותו סכום, עד שבוע מהתאריך.', since: '1.0.0', roles: ['owner'] },
    { t: 'bank-stats', title: 'המצב', text: 'כמה שורות מותאמות וכמה עוד פתוחות.', since: '1.0.0' },
    { t: 'bank-table', title: 'השורות', text: 'שורה שלא הותאמה לבד מתאימים ידנית.', since: '1.0.0' },
    { t: 'cc-recon', title: 'התאמת סליקת אשראי', text: 'מעלים דוח עסקאות או זיכויים מחברת האשראי, ורואים מה שולם ואין עליו קבלה, איזו קבלה לא הגיעה, ועמלות.', since: '1.43.0' },
  ],
  segs: [
    { t: 'segs-cards', title: 'תחומי פעילות', text: 'הכנסות, הוצאות ורווח לכל תחום (קליניקה, צמחים, חנות מקוונת…), בלי לפצל את העסק מול רשות המסים. הוצאות משותפות מוצגות לבד, ואפשר לחלק אותן לפי ההכנסות.', since: '1.45.0' },
  ],
  collect: [
    { t: 'aging', title: 'גיול חובות', text: 'מי חייב, כמה ומאיזה זמן. לחיצה על לקוח פותחת את החשבוניות הפתוחות ושליחת תזכורת בוואטסאפ או במייל.', since: '1.43.0' },
    { t: 'remind-set', title: 'תזכורות אוטומטיות', text: 'כשמפעילים, השרת שולח תזכורות לבד, עם קישור לתשלום שמפיק קבלה. קובעים אחרי כמה ימים, כל כמה, ועד כמה פעמים.', since: '1.43.0' },
    { t: 'standing', title: 'הוראות קבע', text: 'חיוב חודשי קבוע: ביום שנקבע נוצר קישור לתשלום ונשלח ללקוח. כשמשלם, הקבלה מופקת לבד.', since: '1.43.0' },
  ],
  vat: [
    { t: 'vat-period', title: 'תקופת הדיווח', text: 'חודשי או דו-חודשי, ובחירת התקופה. מכאן גם יוצא הדוח לרואה החשבון.', since: '1.0.0' },
    { t: 'vat-stats', title: 'לדיווח', text: 'עסקאות, מע״מ עסקאות, תשומות ומע״מ לתשלום. אלה המספרים שממלאים בדיווח.', since: '1.0.0' },
  ],
  paypages: [
    { t: 'paypages', title: 'דפי סליקה', text: 'כל דפי הסליקה: ממתינים, שולמו, ודף חדש. אם עוד לא מוגדר ספק סליקה (זד קרדיט או יופיי), כאן כתוב מה חסר וכפתור להגדרה.', since: '1.29.2' },
  ],
  bset: [
    { t: 'bset', title: 'הגדרות העסק', text: 'כל מה שהעסק מחובר אליו, במקום אחד: ✓ מה מוגדר, ומה חסר. לחיצה על שורה פותחת אותה ומגדירה במקום.', since: '1.27.0' },
  ],
  pay: [
    { t: 'pay-auth', title: 'לתשלום לרשויות', text: 'כמה מגיע למע״מ, למס הכנסה ולביטוח לאומי בכל תקופה, וההשוואה מול מה שרואה החשבון שלח.', since: '1.26.0' },
  ],
  pnl: [
    { t: 'tax-forecast', title: 'צפי מס הכנסה', text: 'כמה מס הכנסה, ביטוח לאומי ומס בריאות צפויים השנה לפי הרווח עד עכשיו, כמה להפריש כל חודש, וכמה נותר אחרי מקדמות. הערכה בלבד.', since: '1.22.0' },
    { t: 'pnl-range', title: 'טווח', text: 'בוחרים מחודש עד חודש, ומייצאים את הדוח ואת כל התנועות לרואה החשבון.', since: '1.0.0' },
    { t: 'pnl-cards', title: 'רווח והפסד', text: 'תמצית התקופה, הכנסות והוצאות לפי קטגוריה.', since: '1.0.0' },
  ],
  tax: [
    { t: 'tax-export', title: 'מבנה אחיד', text: 'INI.TXT ו-BKMVDATA.TXT לפי הוראה 1.31: הקובץ שמבקר מס מבקש, וגם מה שמעבירים לרואה החשבון.', since: '1.3.0' },
    { t: 'tax-sample', title: 'קובץ דוגמה לרישום', text: 'כל סוגי הרשומות ו-10 מסמכים מכל סוג, מלקוחות לדוגמה, לבקשת רישום התוכנה. לא נשמר בספרים.', since: '1.37.0' },
    { t: 'tax-register', title: 'רישום התוכנה', text: 'חמשת השלבים לרישום התוכנה ברשות המסים, והמקום לרשום את מספר הרישום שמתקבל.', since: '1.3.0' },
    { t: 'tax-log', title: 'יומן פעולות', text: 'כל הפקה, הדפסה, שליחה וייצוא נרשמים כאן, ואי אפשר למחוק.', since: '1.3.0' },
  ],
  export: [
    { t: 'exp-range', title: 'תקופה', text: 'בוחרים פעם אחת את התקופה (החודש, דו-חודש, שנה, הכול או טווח), וכל הייצואים כאן לפיה.', since: '1.31.0' },
    { t: 'exp-excel', title: 'Excel מלא', text: 'קובץ אחד עם גיליון לכל רשימה, כולל פקודות יומן ומאזן בוחן.', since: '1.31.0' },
    { t: 'exp-pack', title: 'חבילה לרואה החשבון', text: 'ZIP אחד: Excel, CSV לכל רשימה ומבנה אחיד. שולחים אותו כמו שהוא.', since: '1.31.0' },
    { t: 'exp-unified', title: 'מבנה אחיד', text: 'הקובץ הרשמי של רשות המסים, שכל תוכנה רשומה יודעת לקלוט.', since: '1.31.0' },
    { t: 'exp-csv', title: 'CSV', text: 'כל רשימה בנפרד, לגוגל שיטס או לתוכנה אחרת.', since: '1.31.0' },
    { t: 'exp-backup', title: 'גיבוי', text: 'כל הרשומות של העסק בקובץ שאפשר לשחזר ממנו.', since: '1.31.0' },
  ],
  import: [
    { t: 'imp-icount-live', title: 'חיבור ישיר ל-iCount', text: 'מפתח API מ-iCount, והמסמכים נמשכים לכאן בלי קבצים. אפשר גם שמסמכים חדשים ייכנסו לבד כל יום.', since: '1.15.0' },
    { t: 'imp-icount', title: 'ייבוא מ-iCount', text: 'מעלים את קובצי המבנה האחיד מ-iCount. המסמכים נשמרים כמו שהם, והזמנות שכבר בחנות לא נספרות פעמיים.', since: '1.4.0' },
    { t: 'imp-erp', title: 'המערכת הישנה', text: 'העתקת הכנסות, הוצאות וספקים מה-ERP הקודם.', since: '1.0.0' },
    { t: 'imp-danger', title: 'מחיקת העסק', text: 'מוחקת את הספר ואת כל הרשומות שלו. אי אפשר למחוק עסק שהופקו בו מסמכים אמיתיים.', since: '1.0.0' },
  ],
  settings: [
    { t: 'set-backup', title: 'גיבוי', text: 'קובץ אחד עם כל העסקים. משחזרים ממנו בכל מחשב.', since: '1.0.0' },
    { t: 'set-cloud', title: 'ענן', text: 'עם הענן הנתונים מאחורי כניסה, בכל מכשיר, ומסמכים אמיתיים אפשריים.', since: '1.0.0' },
    { t: 'set-sign', title: 'חתימה דיגיטלית', text: 'מעלים את תעודת החתימה פעם אחת. מאז כל PDF נחתם, ואפשר לשלוח אותו במייל ישירות.', since: '1.3.0' },
    { t: 'cert-upload', title: 'העלאת תעודה', text: 'בוחרים את קובץ התעודה, מקלידים את הסיסמה שלו ושומרים. הכול נשמר בשרת בלבד.', since: '1.38.0' },
    { t: 'set-store', title: 'החנות', text: 'חיבור לקריאה בלבד: הזמנות ששולמו ומספרי חשבוניות.', since: '1.1.0' },
    { t: 'set-store', title: 'חיבור קבוע', text: 'מתחברים לחנות פעם אחת, והחיבור עובד בכל המכשירים דרך השרת. הסיסמה לא נשמרת.', since: '1.11.0' },
    { t: 'set-ita', title: 'רשות המסים', text: 'מתחברים פעם בשלושה חודשים, ומספרי ההקצאה מתבקשים אוטומטית.', since: '1.7.0' },
    { t: 'set-pay', title: 'דפי סליקה', text: 'מפתח השירות של Firebase, ולכל עסק מפתח זד קרדיט ו/או אימייל חשבון יופיי. מגדירים פעם אחת. בזד קרדיט החשבונית יוצאת לבד; ביופיי בלי מפתח מאשרים בלחיצה.', since: '1.28.0' },
    { t: 'set-pin', title: 'נעילה בקוד', text: 'קוד לפתיחת המערכת, אותו קוד בכל המכשירים. ננעל לבד אחרי 15 דקות בלי פעילות.', since: '1.7.0' },
    { t: 'set-archive', title: 'ארכיון חודשי', text: 'קבצי מבנה אחיד וגיבוי לכל חודש, במקום אחד.', since: '1.7.0' },
  ],
  users: [
    { t: 'users-add', title: 'הוספת משתמש', text: 'אימייל, עסק ותפקיד. המשתמש נרשם עם "משתמש חדש" באותו אימייל.', since: '1.7.0' },
    { t: 'users-table', title: 'מי רואה מה', text: 'בעלים עושה הכול. מפיק מסמכים רואה רק מסמכים ולקוחות. צופה רק רואה.', since: '1.7.0' },
  ],
  help: [
    { t: 'help-list', title: 'כל ההדרכות', text: 'לכל מסך סיור משלו. "הצג" פותח את המסך ומריץ את הסיור.', since: '1.8.0' },
    { t: 'help-auto', title: 'הדרכה אוטומטית', text: 'אפשר לכבות את ההדרכות שרצות לבד, או להפעיל את כולן מחדש.', since: '1.8.0' },
    { t: 'help-changes', title: 'מה השתנה', text: 'כל הגרסאות והשינויים שבהן.', since: '1.8.0' },
  ],
};

export const tourAnchor = (t) => document.querySelector(`[data-tour="${t}"]`);

export const tourVisible = (t) => { const el = tourAnchor(t); if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.right > 0 && r.left < window.innerWidth; };

export const tourState = () => lsGet(TOUR_KEY, {});

export const tourMark = (ctx) => { try { lsSet(TOUR_KEY, { ...tourState(), [ctx]: VERSION }); } catch { /* private mode */ } };

export const tourPending = (ctx, role) => {
  const seen = tourState()[ctx];
  return !!seen && (TOURS[ctx] || []).some(s => (!s.roles || s.roles.includes(role)) && verCmp(s.since, seen) > 0);
};

export function App() {
  const [user, setUser] = useState(cloud ? undefined : LOCAL_USER);
  const [books, setBooks] = useState(null);
  const [cur, setCur] = useState('all');
  const [datas, setDatas] = useState({});
  const [loading, setLoading] = useState({});
  const [msg, setMsg] = useState('');
  const [bookForm, setBookForm] = useState(null);
  const [booksErr, setBooksErr] = useState('');
  const [storeLogin, setStoreLogin] = useState(false);
  const [storeTick, setStoreTick] = useState(0);
  const [server, setServer] = useState(null);
  /* A newer version on the site: the page's own script differs from the one
     the site serves now. Checked on return to the tab and every 10 minutes. */
  const [newVer, setNewVer] = useState(false);
  useEffect(() => {
    const mine = [...document.scripts].map(x => x.src).find(x => /\/assets\/.+\.js/.test(x)) || '';
    if (!mine) return;
    const check = async () => { try {
      const t = await (await fetch('/?v=' + Date.now(), { cache: 'no-store' })).text();
      const m = t.match(/src="([^"]*\/assets\/[^"]+\.js)"/); if (m && !mine.endsWith(m[1])) setNewVer(true);
    } catch { /* offline */ } };
    const vis = () => { if (document.visibilityState === 'visible') check(); };
    check(); const iv = setInterval(check, 10 * 60e3); document.addEventListener('visibilitychange', vis);
    return () => { clearInterval(iv); document.removeEventListener('visibilitychange', vis); };
  }, []);
  const [locked, setLocked] = useState(() => !!lsGet(PIN_KEY, null) && sessionStorage.getItem(UNLOCK_KEY) !== '1');
  /* After 15 idle minutes, while a code is set (it may be set or removed during the session). */
  useEffect(() => {
    let t; const reset = () => { clearTimeout(t); t = setTimeout(() => { if (!lsGet(PIN_KEY, null)) return; sessionStorage.removeItem(UNLOCK_KEY); setLocked(true); }, 15 * 60000); };
    ['mousemove', 'keydown', 'click', 'touchstart'].forEach(ev => window.addEventListener(ev, reset));
    reset();
    return () => { clearTimeout(t); ['mousemove', 'keydown', 'click', 'touchstart'].forEach(ev => window.removeEventListener(ev, reset)); };
  }, [locked]);
  useEffect(() => { serverStatus().then(setServer); }, []);
  /* Back from the Tax Authority's consent page. */
  useEffect(() => {
    const q = new URLSearchParams(window.location.search); const r = q.get('ita');
    if (!r) return;
    setTimeout(() => flash(r === 'ok' ? 'החיבור לרשות המסים הצליח. מספרי הקצאה יתבקשו אוטומטית.' : 'החיבור לרשות המסים נכשל · ' + (q.get('m') || '')), 800);
    window.history.replaceState(null, '', window.location.pathname);
  }, []);

  /* Guided tours: which screen is showing, and whether its tour should run. */
  const [bookTab, setBookTab] = useState(null);
  const [navOpen, setNavOpen] = useState(false);
  const [menuPref, setMenuPref] = useState(() => lsGet('tzbooks_menu', {}) || {});
  const [menuEdit, setMenuEdit] = useState(false);
  const [menuDrag, setMenuDrag] = useState(null);
  /* On a computer the side bar can fold to a narrow strip of icons; remembered on this device. */
  const [mini, setMini] = useState(() => { try { return localStorage.getItem('tzbooks_side_mini') === '1'; } catch { return false; } });
  const toggleMini = () => setMini(m => { try { localStorage.setItem('tzbooks_side_mini', m ? '0' : '1'); } catch {} return !m; });
  const ini = (n) => String(n || '?').trim().replace(/^[^\p{L}\d]+/u, '').slice(0, 1) || '•';
  const [tabReq, setTabReq] = useState(null);
  const [tour, setTour] = useState(null);
  const [tourWant, setTourWant] = useState(null);
  const [news, setNews] = useState(() => {
    const seen = lsGet(SEEN_KEY, null);
    // Someone who used an earlier version has data or settings saved already.
    const before = seen || (lsGet(LOCAL_KEY, null) || lsGet(CLOUD_KEY, null) || lsGet(BACKUP_KEY, null) ? '1.7.0' : null);
    if (!before) { try { lsSet(SEEN_KEY, VERSION); } catch { /* ignore */ } return null; }
    return verCmp(VERSION, before) > 0 ? before : null;
  });
  const closeNews = () => { try { lsSet(SEEN_KEY, VERSION); } catch { /* ignore */ } setNews(null); };
  const flashT = useRef(null);
  const migrating = useRef(new Set());
  const custPacking = useRef(new Set());
  const flash = (m) => { setMsg(m); clearTimeout(flashT.current); flashT.current = setTimeout(() => setMsg(''), 4200); };

  useEffect(() => {
    if (!cloud) return;
    return onAuthStateChanged(cloud.auth, u => { setUser(u || null); if (!u) { prefUid = null; setBooks(null); setDatas({}); } });
  }, []);
  /* The user's settings from the cloud, before the screens read them. */
  const [prefsReady, setPrefsReady] = useState(!cloud);
  useEffect(() => {
    if (!cloud || !user) return;
    setPrefsReady(false);
    prefPull(user).finally(() => {
      const seen = lsGet(SEEN_KEY, null);
      if (seen) setNews(verCmp(VERSION, seen) > 0 ? seen : null);
      /* Signed in again with the password after "forgot the code": the lock goes. */
      if (sessionStorage.getItem(PIN_RESET_KEY) === '1') { sessionStorage.removeItem(PIN_RESET_KEY); lsDel(PIN_KEY); sessionStorage.setItem(UNLOCK_KEY, '1'); setLocked(false); setTimeout(() => flash('הנעילה בוטלה. אפשר לקבוע קוד חדש בגיבוי וענן'), 500); }
      else if (lsGet(PIN_KEY, null) && sessionStorage.getItem(UNLOCK_KEY) !== '1') setLocked(true);
      setPrefsReady(true);
    });
  }, [user?.uid]);

  const sortBooks = (b) => [...b].sort((x, y) => (x.order ?? 99) - (y.order ?? 99) || (x.name || '').localeCompare(y.name || '', 'he'));
  const refreshBooks = async () => {
    try {
      const b = sortBooks(await withTimeout(listBooks(user.email)));
      setBooks(b); setBooksErr('');
      if (!['all', 'settings', 'users', 'coach', 'launch', 'search'].includes(cur) && !b.some(x => x.id === cur)) setCur('all');
    } catch (e) {
      setBooks([]);
      setBooksErr(String(e?.code || e?.message || '').includes('permission')
        ? 'אין הרשאה לקרוא את העסקים. צריך לפרסם בפרויקט ה-Firebase את קובץ החוקים שמגיע עם המערכת.'
        : 'לא הצלחתי לטעון את העסקים. בדוק את החיבור.');
    }
  };
  useEffect(() => { if (user) refreshBooks(); }, [user]);

  const sending = useRef({});
  /* Once a week, a backup of every book I own to my own inbox — when the
     cloud and the mail function are both there. */
  useEffect(() => {
    if (!prefsReady || !cloud || !user || !server?.mail || !books?.some(b => (b.owners || []).includes(user.email.toLowerCase()))) return;
    const last = lsGet('tzbooks_autobk', null);
    if (last && Date.now() - Date.parse(last) < 7 * 86400000) return;
    if (sending.current.backup) return;
    sending.current.backup = true;
    (async () => {
      try {
        const data = await exportAll(user.email);
        data.books = data.books.filter(b => (b.owners || []).includes(user.email.toLowerCase()));
        await fnCall({ action: 'backup', data: JSON.stringify(data), filename: `tizon-books-backup-${todayIso()}.json` });
        lsSet('tzbooks_autobk', new Date().toISOString()); lsSet(BACKUP_KEY, new Date().toISOString());
        flash('גיבוי שבועי נשלח למייל שלך');
      } catch (e) { console.warn('auto backup', e); }
      sending.current.backup = false;
    })();
  }, [books, server, prefsReady]);

  useEffect(() => {
    if (!prefsReady || !cloud || !user || !server?.mail || !books?.length) return;
    const mine = books.filter(b => (b.owners || []).includes(user.email.toLowerCase()));
    const prev = addMonths(thisMonth(), -1);
    if (!mine.length || lsGet(ARCH_KEY, '') === prev || sending.current.archive) return;
    sending.current.archive = true;
    (async () => {
      try {
        const { zip, lines } = await makeArchive(mine, prev, user.email);
        await fnCall({ action: 'archive', subject: `Tizon Finance · ארכיון ${prev}`, text: `ארכיון חודשי ל-${prev}:\n${lines.join('\n')}`,
                       files: [{ name: `tizon-books-archive-${prev}.zip`, b64: b64(zip), type: 'application/zip' }] });
        lsSet(ARCH_KEY, prev);
        for (const b of mine) await logAct(b.id, { action: 'archive', title: `${prev} נשלח ל-${user.email}`, series: 'live' });
        flash(`ארכיון ${prev} נשלח למייל`);
      } catch (e) { console.warn('archive', e); }
      sending.current.archive = false;
    })();
  }, [books, server, prefsReady]);

  const ensure = async (book, force) => {
    if (!force && (datas[book.id] || loading[book.id])) return;
    setLoading(l => ({ ...l, [book.id]: true }));
    const histP = loadHistory(book), storeP = loadStore(book);
    const since = new Date(Date.now() - 2000).toISOString();
    const d0 = await loadCore(book);
    /* A reload never takes back what was saved on screen while it was reading. */
    const fresh = (x) => { const cur = x[book.id]; if (!force || !cur) return d0; const d = { ...d0 };
      CORE.forEach(c => { const mine = (cur[c] || []).filter(r => !r._arch && String(r.updatedAt || r.createdAt || '') >= since); if (!mine.length) return;
        const by = new Map((d[c] || []).map(r => [r.id, r]));
        mine.forEach(r => { const o = by.get(r.id); if (!o || String(o.updatedAt || o.createdAt || '') < String(r.updatedAt || r.createdAt || '')) by.set(r.id, r); });
        d[c] = [...by.values()]; });
      return d; };
    let d = d0;
    setDatas(x => { d = fresh(x); return { ...x, [book.id]: force && x[book.id] ? { ...x[book.id], ...d, histPending: false,
      documents: [...d.documents, ...(x[book.id].documents || []).filter(z => z._arch && !d.documents.some(y => y.id === z.id))],
      archive: x[book.id].archive || [], orders: x[book.id].orders || [], docs: x[book.id].docs || [], storePending: d.storePending && !x[book.id].storeAt,
      storeAt: x[book.id].storeAt, storeErr: x[book.id].storeErr, storeLogin: x[book.id].storeLogin } : d }; });
    setLoading(l => ({ ...l, [book.id]: false }));
    histP.then(h => setDatas(x => x[book.id] ? { ...x, [book.id]: withHistory(x[book.id], h) } : x));
    storeP.then(st => setDatas(x => x[book.id] ? { ...x, [book.id]: { ...x[book.id], ...st } } : x));
    /* Customers kept one per record gather into the pack (the first time: all of them). */
    if (cloud && (d.custLoose || 0) >= CUST_REPACK_AT && roleOf(book, user?.email || '') === 'owner' && !custPacking.current.has(book.id)) {
      custPacking.current.add(book.id);
      const first = !(d.custpack || []).length;
      if (first) flash(`מארגן ${d.custLoose} לקוחות של "${book.name}" בחבילות, כדי שהעסק ייטען מהר ובזול…`);
      custRepack(book.id).then(r => { if (first) flash(`הסתיים: ${r.packed} לקוחות ב-${r.chunks} חבילות. מעכשיו פתיחת העסק קוראת חבילות ולא לקוח-לקוח.`); custPacking.current.delete(book.id); })
        .catch(e => { console.warn('customers pack', e); });
    }
    /* Once: imported history kept one record per document moves into the pack. */
    const loose = (d.documents || []).filter(z => z.series === 'import' && !z._arch).length;
    if (loose >= 20 && !migrating.current.has(book.id) && (!cloud || roleOf(book, user?.email || '') === 'owner')) {
      migrating.current.add(book.id);
      flash(`מארגן ${loose} מסמכים היסטוריים של "${book.name}" כדי שהמערכת תטען מהר יותר…`);
      try { const n = await archiveMigrate(book, d); if (n) { flash(`הסתיים: ${n} מסמכים היסטוריים נארזו. מעכשיו העסק נטען מהר ובזול.`); ensure(book, true); } }
      catch (e) { console.warn('archive', e); migrating.current.delete(book.id); }
    }
  };
  useEffect(() => {
    if (!books) return;
    if (cur === 'all' || cur === 'coach' || cur === 'search') books.forEach(b => ensure(b));
    else { const b = books.find(x => x.id === cur); if (b) ensure(b); }
  }, [cur, books]);

  /* After signing in to the store, or out: read every linked book again. */
  const reloadLinked = () => (books || []).filter(b => b.tenant).forEach(b => ensure(b, true));

  const patch = (bookId) => (name, fn) =>
    setDatas(d => ({ ...d, [bookId]: { ...d[bookId], [name]: fn(d[bookId]?.[name] || []) } }));

  const saveBook = async (b) => {
    const owners = cloud
      ? [...new Set([user.email.toLowerCase(), ...(b.owners || []).map(x => String(x).trim().toLowerCase()).filter(x => x.includes('@'))])]
      : (b.owners || []);
    const rec = clean({ ...b, owners, name: b.name.trim(), updatedAt: new Date().toISOString() });
    try { await withTimeout(putBook(rec)); }
    catch (e) { flash('שמירת העסק נכשלה · ' + (e?.code || e?.message || '')); return false; }
    const was = books.find(x => x.id === rec.id);
    setBooks(bs => sortBooks([...bs.filter(x => x.id !== rec.id), rec]));
    if (!was && !rec.tenant) setDatas(x => ({ ...x, [rec.id]: { errors: [], orders: [], docs: [], storeErr: '', storeLogin: false, incomes: [], expenses: [], suppliers: [], banktx: [] } }));
    else if (!was || (was.tenant || '') !== (rec.tenant || '')) ensure(rec, true);
    flash('העסק נשמר');
    return true;
  };

  const deleteBook = async (b) => {
    const docsNow = datas[b.id]?.documents || await bookCol(b.id, 'documents').list().catch(() => []);
    if (docsNow.some(d => d.series === 'live')) { flash('אי אפשר למחוק עסק שהופקו בו מסמכים אמיתיים. מסמכי מס נשמרים שבע שנים.'); return; }
    if (!window.confirm(`למחוק את "${b.name}" עם כל ההכנסות, ההוצאות, הספקים ושורות הבנק שלו? אי אפשר לשחזר.`)) return;
    if (window.prompt('כדי לאשר, הקלד את שם העסק:') !== b.name) { flash('המחיקה בוטלה'); return; }
    try {
      for (const c of COLS) {
        const list = await bookCol(b.id, c).list();
        for (const r of list) await bookCol(b.id, c).del(r.id).catch(e => { if (c !== 'payreqs') throw e; });
      }
      await delBook(b.id);
      setBooks(bs => bs.filter(x => x.id !== b.id)); setCur('all'); flash('העסק נמחק');
    } catch (e) { flash('המחיקה נכשלה · ' + (e?.code || '')); }
  };

  const tourBook = books?.find(b => b.id === cur);
  const tourRole = tourBook && user ? roleOf(tourBook, user.email) : (user && (books || []).length && (books || []).every(b => roleOf(b, user.email) === 'clerk') ? 'clerk' : 'owner');
  const tourCtx = !user || !prefsReady || locked || !books ? null
    : cur === 'settings' || cur === 'users' || cur === 'help' ? cur
    : !books.length ? 'welcome'
    : cur === 'all' ? 'all'
    : cur === 'coach' ? 'coach'
    : tourBook && datas[tourBook.id] && BOOK_CTX.includes(bookTab) ? bookTab : null;
  const tourBusy = !!(tour || news || bookForm || storeLogin);
  useEffect(() => {
    if (!tourCtx || tourBusy) return;
    const want = tourWant === tourCtx;
    const t = setTimeout(() => {
      if (want) {
        setTourWant(null);
        const steps = tourSteps(tourCtx, tourRole, null);
        if (steps.length) setTour({ ctx: tourCtx, steps, auto: false }); else flash('אין הדרכה זמינה למסך הזה');
        return;
      }
      const st = tourState();
      if (st.off) return;
      const steps = tourSteps(tourCtx, tourRole, st[tourCtx]);
      if (steps.length) setTour({ ctx: tourCtx, steps, auto: true });
      else if (st[tourCtx] !== VERSION) tourMark(tourCtx);
    }, want ? 500 : 900);
    return () => clearTimeout(t);
  }, [tourCtx, tourBusy, tourWant, tourRole]);
  /* From the search screen: a screen, a business's tab, and the spot on it. */
  const goTo = (g) => {
    if (g.global) setCur(g.global);
    else { const b = (books || []).find(x => x.id === g.book) || tourBook || (books || [])[0]; if (!b) return; setCur(b.id); setTabReq({ book: b.id, k: g.tab }); }
    if (g.anchor) setTimeout(() => { const el = document.querySelector(`[data-tour="${g.anchor}"]`); if (!el) return;
      el.scrollIntoView({ behavior: 'smooth', block: 'center' }); el.classList.add('sr-hl'); setTimeout(() => el.classList.remove('sr-hl'), 2600); }, 900);
  };
  useEffect(() => {
    const k = (e) => { if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'ל')) { e.preventDefault(); setCur('search'); } };
    window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k);
  }, []);
  const startTour = (ctx) => {
    if (!BOOK_CTX.includes(ctx)) { setCur(ctx === 'welcome' && books?.length ? 'all' : ctx); setTourWant(ctx === 'welcome' && books?.length ? 'all' : ctx); return; }
    const pick = [tourBook, ...(books || [])].find(b => b && (roleOf(b, user.email) !== 'clerk' || ['docs', 'customers', 'items'].includes(ctx))
      && (roleOf(b, user.email) !== 'viewer' || ctx !== 'import'));
    if (!pick) { flash('כדי לראות את ההדרכה הזו צריך קודם עסק'); return; }
    setCur(pick.id); setTabReq({ book: pick.id, k: ctx }); setTourWant(ctx);
  };

  if (user === undefined) return <div className="login"><div style={{ color: 'var(--gold)' }}>טוען…</div></div>;
  if (!user) return <Login />;
  if (!prefsReady) return <div className="login"><div style={{ color: 'var(--gold)' }}>טוען את ההגדרות…</div></div>;
  if (locked) return <LockScreen who={cloud ? user.email : ''} onUnlock={() => setLocked(false)} />;

  const book = books?.find(b => b.id === cur);
  const lastBackup = lsGet(BACKUP_KEY, null);
  const stale = !cloud && books?.length > 0 && (!lastBackup || Date.now() - Date.parse(lastBackup) > 7 * 86400000);

  return (
    <div className="shell">
      {/* Phones and small tablets: a top bar, and the menu as a drawer. */}
      <header className="topbar">
        <button className="tb-menu" aria-label="תפריט" onClick={() => setNavOpen(true)}><span /><span /><span /></button>
        <b className="tb-title">{book ? book.name : ({ all: 'כל העסקים', coach: 'המאמן הפיננסי', settings: 'הגדרות', users: 'משתמשים והרשאות', help: 'מדריך' })[cur] || 'Tizon Finance'}</b>
        <img className="tb-mark" src={MARK} alt="Tizon" />
      </header>
      {navOpen && <div className="side-dim" onClick={() => setNavOpen(false)} />}
      <aside className={'side' + (navOpen ? ' open' : '') + (mini ? ' mini' : '')} onClickCapture={e => { if (e.target.closest('button.bk')) setTimeout(() => setNavOpen(false), 0); }}>
        <div className="brand">
          <img className="mark" src={MARK} alt="Tizon" />
          <span className="brand-t"><b>Tizon Finance</b><small>הנהלת חשבונות וליווי פיננסי</small></span>
          <button className="side-fold" onClick={toggleMini} title={mini ? 'הרחב את התפריט' : 'כווץ את התפריט'} aria-label={mini ? 'הרחב את התפריט' : 'כווץ את התפריט'}>{mini ? '«' : '»'}</button>
        </div>
        {/* The menu, in the order the user chose (⭐ סדר את התפריט): every item can move up or down or be hidden.
            Until they arrange it, the default: businesses, all businesses, tools, general. */}
        {(() => {
          const owner = (books || []).some(b => roleOf(b, user.email) === 'owner');
          const it = (id, ic, lbl, go, extra = {}) => ({ id, ic, lbl, go, ...extra });
          const items = [
            /* A business combined into another (the simple way) is reached from that business, not the menu. */
            ...(books || []).filter(b => !(b.mergedInto && b.mergedSimple) || cur === b.id).map(b => it('b:' + b.id, <span className="ic bk-ini" style={{ background: b.color || '#2f7d5b' }}>{ini(b.name)}</span>, b.name, b.id, { book: b, sec: 'העסקים' })),
            it('all', '▦', 'כל העסקים', 'all', { sec: 'העסקים' }),
            it('search', '🔎', 'חיפוש ושאלות', 'search', { sec: 'כלים', title: 'חיפוש ושאלות (Ctrl+K)' }),
            ...(owner ? [it('coach', '🎯', 'המאמן הפיננסי', 'coach', { sec: 'כלים', tour: 'side-coach' }), it('launch', '🚀', 'מסלול השקה', 'launch', { sec: 'כלים' })] : []),
            ...(cloud && owner ? [it('users', '👥', 'משתמשים והרשאות', 'users', { sec: 'כללי', tour: 'side-users' })] : []),
            it('settings', '⚙️', 'הגדרות', 'settings', { sec: 'כללי', tour: 'side-settings', title: 'הגדרות: גיבוי, ענן, חתימה, חנות ועוד' }),
            it('help', '📖', 'מדריך', 'help', { sec: 'כללי', tour: 'side-help' }),
          ];
          const m = menuPref || {}, order = m.order || [], hidden = new Set(m.hidden || []);
          const custom = order.length > 0;
          const pos = (x) => { const i = order.indexOf(x.id); return i < 0 ? 1000 + items.indexOf(x) : i; };
          const list = custom ? [...items].sort((a, b) => pos(a) - pos(b)) : items;
          const save = (n) => { setMenuPref(n); lsSet('tzbooks_menu', n); };
          /* Dragging (mouse or finger): the row follows the pointer over the others; the order is saved when it is let go. */
          const dragTo = (e) => {
            if (!menuDrag) return;
            const el = document.elementFromPoint(e.clientX, e.clientY)?.closest('.menu-row');
            const over = el?.dataset.id; if (!over || over === menuDrag) return;
            const ids = list.map(x => x.id).filter(x => x !== menuDrag); ids.splice(ids.indexOf(over) + (list.findIndex(x => x.id === over) > list.findIndex(x => x.id === menuDrag) ? 1 : 0), 0, menuDrag);
            setMenuPref({ ...m, order: ids });
          };
          const drop = () => { if (!menuDrag) return; setMenuDrag(null); save({ ...m, order: list.map(x => x.id) }); };
          const hide = (id) => { const h = new Set(hidden); h.has(id) ? h.delete(id) : h.add(id); save({ ...m, order: list.map(x => x.id), hidden: [...h] }); };
          const out = []; let sec = null;
          list.forEach(x => {
            if (!menuEdit && hidden.has(x.id) && cur !== x.go) return;
            if (!custom && x.sec !== sec) { sec = x.sec; out.push(<div key={'s:' + sec} data-tour={sec === 'העסקים' ? 'side-books' : undefined} className="sec">{sec}</div>); }
            if (menuEdit) out.push(<div key={x.id} data-id={x.id} className={'bk menu-row' + (hidden.has(x.id) ? ' off' : '') + (menuDrag === x.id ? ' drag' : '')}
                onPointerDown={(e) => { if (e.target.closest('button')) return; e.preventDefault(); e.currentTarget.setPointerCapture?.(e.pointerId); setMenuDrag(x.id); }}
                onPointerMove={dragTo} onPointerUp={drop} onPointerCancel={drop}>
              <span className="grip" aria-hidden="true">⠿</span>{typeof x.ic === 'string' ? <span className="ic">{x.ic}</span> : x.ic}<span className="lbl">{x.lbl}</span>
              <span className="menu-ctl"><button onClick={() => hide(x.id)} title={hidden.has(x.id) ? 'הצג' : 'הסתר'}>{hidden.has(x.id) ? '🙈' : '👁'}</button></span></div>);
            else out.push(<button key={x.id} data-tour={x.tour} className={'bk' + (cur === x.go ? ' on' : '') + (x.book?.mergedInto ? ' merged' : '')} onClick={() => setCur(x.go)}
              title={x.book?.mergedInto ? `${x.lbl} (אוחד)` : (x.title || x.lbl)}>{typeof x.ic === 'string' ? <span className="ic">{x.ic}</span> : x.ic}<span className="lbl">{x.lbl}</span></button>);
          });
          return <>{custom && !menuEdit && <div data-tour="side-books" className="sec">⭐ התפריט שלי</div>}
            {menuEdit && <div className="sec">⭐ גרור כדי לסדר · 👁 להסתרה</div>}
            {out}
            {!menuEdit && <button data-tour="side-new" className="bk" onClick={() => setBookForm({})} style={{ color: 'var(--gold)', fontWeight: 700 }} title="עסק חדש"><span className="ic">＋</span><span className="lbl">עסק חדש</span></button>}
            <div className="menu-edit">{menuEdit ? <><button className="mg-btn sm" onClick={() => setMenuEdit(false)}>✓ סיום</button>
              {custom && <button className="mg-linkish" onClick={() => { save({}); }}>סדר ברירת מחדל</button>}</>
              : <button className="mg-linkish lbl" onClick={() => setMenuEdit(true)} title="סדר את התפריט">⭐ סדר את התפריט</button>}</div></>;
        })()}
        <div className="foot">
          <small className="lbl">{cloud ? user.email : 'נשמר במחשב הזה'}</small>
          <div className="foot-a">
            <button onClick={() => { setDatas({}); refreshBooks(); }} title="רענון">↻<span className="lbl"> רענון</span></button>
            {cloud && <button onClick={() => signOut(cloud.auth)} title="יציאה">⎋<span className="lbl"> יציאה</span></button>}
            {lsGet(PIN_KEY, null) && <button onClick={() => { sessionStorage.removeItem(UNLOCK_KEY); setLocked(true); }} title="נעל">🔒<span className="lbl"> נעל</span></button>}
          </div>
          <small className="lbl" style={{ opacity: .6 }}>גרסה {VERSION}</small>
        </div>
      </aside>

      {newVer && <div className="newver" role="status">🔄 יש גרסה חדשה של Tizon Finance. <button className="mg-btn sm" onClick={() => location.reload()}>עדכן עכשיו</button></div>}
      <main className="main">
        {booksErr && <div className="mg-note bad" style={{ marginBottom: 14 }}>{booksErr}</div>}
        {stale && cur !== 'settings' && (
          <div className="mg-note warn" style={{ marginBottom: 14 }}>
            הנתונים שמורים רק בדפדפן הזה{lastBackup ? `, והגיבוי האחרון נעשה ב-${heDate(lastBackup.slice(0, 10))}` : ' ועדיין לא נעשה גיבוי'}.{' '}
            <button className="mg-linkish" onClick={() => setCur('settings')}>לגיבוי או למעבר לענן</button></div>
        )}
        {books === null && <div className="mg-empty">טוען את העסקים…</div>}

        {cur === 'settings' && (
          <SettingsView key={storeTick} user={user} flash={flash} books={books || []} server={server}
                        onServer={() => serverStatus(true).then(setServer)}
                        onRestored={() => { setDatas({}); refreshBooks(); }}
                        onStoreLogin={() => setStoreLogin(true)} onStoreChanged={reloadLinked} />
        )}

        {cur === 'help' && <HelpView role={tourRole} clerkOnly={tourRole === 'clerk'} onStart={startTour} flash={flash} />}
        {cur === 'users' && books && <UsersView books={books} user={user} flash={flash} onSave={saveBook} />}
        {cur !== 'settings' && cur !== 'users' && cur !== 'help' && cur !== 'coach' && cur !== 'launch' && cur !== 'search' && books && !books.length && !booksErr && <Welcome onNew={(preset) => setBookForm(preset)} />}

        {cur === 'launch' && <LaunchView flash={flash} />}
        {cur === 'search' && books && <SearchView books={books.filter(b => !b.mergedInto)} datas={datas} user={user} flash={flash} onGo={goTo} />}
        {cur === 'coach' && books && books.length > 0 && <CoachView books={books.filter(b => !b.mergedInto)} datas={datas} loading={loading} user={user} flash={flash} />}
        {cur === 'all' && books && books.length > 0 && (() => {
          /* The financial overview is for owners and viewers; someone who only
             issues documents sees their businesses, not the totals. */
          const seen = books.filter(b => roleOf(b, user.email) !== 'clerk' && !b.mergedInto);
          return seen.length
            ? <><DupCard books={books} user={user} flash={flash} onDone={() => { setDatas({}); refreshBooks(); }} />
                <AllView books={seen} datas={datas} loading={loading} onOpen={(id, tab) => { setCur(id); if (tab) setTabReq({ book: id, k: tab }); }} onStoreLogin={() => setStoreLogin(true)} /></>
            : <div className="mg-card" style={{ maxWidth: 560 }}><h3 style={{ marginTop: 0 }}>שלום {user.email}</h3>
                <p>יש לך הרשאה להפיק מסמכים בעסקים שבתפריט. בחר עסק כדי להתחיל.</p></div>;
        })()}

        {book && (datas[book.id]
          ? <SegCtx.Provider value={{ segs: segsOf(book), main: segMain(book) }}><BookView key={book.id} book={book} data={datas[book.id]} patch={patch(book.id)} flash={flash} server={server}
                      role={roleOf(book, user.email)} ro={roleOf(book, user.email) === 'viewer'}
                      onReload={() => ensure(book, true)} onEditBook={() => setBookForm(book)}
                      onStoreLogin={() => setStoreLogin(true)}
                      onDeleteBook={() => deleteBook(book)}
                      onTab={setBookTab} tabReq={tabReq?.book === book.id ? tabReq.k : null} onTabDone={() => setTabReq(null)}
                      mergedHere={(books || []).filter(b => b.mergedInto === book.id)} combinable={(books || []).filter(b => b.id !== book.id && !b.mergedInto && !b.deleted && roleOf(b, user.email) === 'owner'
                        && (digitsOf(b.taxId) && digitsOf(b.taxId) === digitsOf(book.taxId) || ((!digitsOf(b.taxId) || !digitsOf(book.taxId)) && [b, book].some(x => x.tenant || /חנות|store|shop/i.test(x.name || ''))))).map(b => ({ book: b, data: (datas || {})[b.id] }))} siblings={(books || []).filter(b => b.id !== book.id && !b.mergedInto && digitsOf(b.taxId) && digitsOf(b.taxId) === digitsOf(book.taxId) && roleOf(b, user.email) === 'owner').map(b => ({ book: b, data: datas[b.id] }))}
                      onLoadSiblings={() => (books || []).filter(b => b.id !== book.id && (digitsOf(b.taxId) && digitsOf(b.taxId) === digitsOf(book.taxId) || ((!digitsOf(b.taxId) || !digitsOf(book.taxId)) && [b, book].some(x => x.tenant || /חנות|store|shop/i.test(x.name || ''))))).forEach(b => ensure(b))}
                      user={user} onGlobal={(v) => setCur(v)} onServer={() => serverStatus(true).then(setServer)}
                      onOpenBook={(id) => setCur(id)} mergedName={(books || []).find(x => x.id === book.mergedInto)?.name || ''}
                      onUnmerge={async (sib, step) => { const target = (books || []).find(x => x.id === sib.mergedInto); if (!target) throw new Error('העסק המאוחד לא נמצא');
                        await unmergeBook(sib, target, step); setDatas({}); refreshBooks(); }} /></SegCtx.Provider>
          : <div className="mg-empty">טוען את {book.name}…</div>)}
      </main>

      {bookForm && (
        <BookForm rec={bookForm} me={user.email} count={books?.length || 0}
                  hasLive={(datas[bookForm.id]?.documents || []).some(d => d.series === 'live')}
                  onClose={() => setBookForm(null)}
                  onSave={async (b) => { if (await saveBook(b)) { setBookForm(null); setCur(b.id); } }} />
      )}
      {storeLogin && <StoreLogin onClose={() => setStoreLogin(false)}
                                 onDone={(email) => { setStoreLogin(false); setStoreTick(t => t + 1); flash('מחובר לחנות כ-' + email); reloadLinked(); }} />}
      {tourCtx && (
        <button data-tour="help-btn" className="help-btn" title="הדרכה למסך הזה" aria-label="הדרכה למסך הזה"
                onClick={() => setTourWant(tourCtx)}>?
          {tourState().off && tourPending(tourCtx, tourRole) && <span className="nd" />}</button>)}
      {tour && <TourOverlay key={tour.ctx + tour.steps.length} ctx={tour.ctx} steps={tour.steps} auto={tour.auto}
                            onDone={() => { tourMark(tour.ctx); setTour(null); }}
                            onOff={() => { try { lsSet(TOUR_KEY, { ...tourState(), off: true, [tour.ctx]: VERSION }); } catch { /* ignore */ }
                                           setTour(null); flash('ההדרכות לא ירוצו לבד. הכפתור "?" ודף המדריך זמינים תמיד'); }} />}
      {news && !locked && <WhatsNew since={news} onClose={closeNews} onHelp={() => { closeNews(); setCur('help'); }} />}
      {msg && <div className="flash">{msg}</div>}
    </div>
  );
}

/* ============================================================ all businesses */
/* ================================================================ the coach
   Goals for the person behind the businesses, measured on the books
   themselves: income per month (the next rung of a ladder: 50, 100, 150
   thousand), caps on spending by category, money set aside for tax and VAT,
   and the way out of an overdraft. Everything typed here follows the person
   to every device (prefs). Nothing here writes to the books. */
export const COACH_KEY = 'tzbooks_coach';

export const COACH_DEF = { incomeGoal: 50000, ladder: [50000, 100000, 150000], basis: 'net', workDays: 5, caps: {}, accounts: [], debts: [], reserved: {}, checkins: {}, payoffBy: '', payExtra: '' };

export const coachGet = () => ({ ...COACH_DEF, ...(lsGet(COACH_KEY, {}) || {}) });

export const monthsUntil = (ym) => { if (!ym) return 0; const [a, b] = thisMonth().split('-').map(Number), [c, d] = ym.split('-').map(Number); return (c - a) * 12 + (d - b) + 1; };

/* The smart coach: a conversation with Claude about these numbers, and
   written plans by area. The key and the conversation stay on the server
   (netlify/coach-core.mjs); the page sends a summary of the numbers. */
export const COACH_FN = '/.netlify/functions/books-coach';

export const COACH_ERR = { 'file-type': 'סוג הקובץ לא נתמך. אפשר תמונה, PDF, אקסל או טקסט.', 'file-size': 'הקובץ גדול מדי גם אחרי כיווץ.', empty: 'המודל החזיר תשובה ריקה גם אחרי ניסיון חוזר. נסה שוב בעוד דקה.', 'no-key': 'עוד אין מפתח API למאמן.', 'bad-key': 'Anthropic דחו את המפתח. בדוק שהעתקת אותו נכון ושיש בחשבון יתרה.', 'owners only': 'המאמן פתוח רק לבעלי עסק.',
  'no-service-account': 'חסר מפתח שירות של Firebase בשרת.', 'key-format': 'המפתח צריך להתחיל ב-sk-ant-', model: 'המודל לא ענה כרגע. נסה שוב בעוד דקה.', timeout: 'התשובה מתעכבת. נסה לרענן בעוד כמה דקות.',
  credit: 'אין מספיק יתרה בחשבון Anthropic. טוענים ב-console.anthropic.com ← Billing (אחרי רכישה זה לפעמים לוקח כמה דקות להיכנס).',
  'bad-model': 'Anthropic לא מכירים את שם המודל. אפשר להגדיר אחר ב-Netlify (COACH_MODEL).', busy: 'יותר מדי בקשות ברגע זה. נסה שוב בעוד דקה.', overloaded: 'השרתים של Anthropic עמוסים כרגע. נסה שוב בעוד כמה דקות.' };

export const coachErr = (e, detail) => (COACH_ERR[e] || COACH_ERR[String(e).split(':')[0]] || String(e || 'שגיאה')) + (detail ? ` (${detail})` : '');

export const COACH_AREAS = [['clinic', '🩺 הקליניקה'], ['store', '🛒 החנות'], ['courses', '🎓 קורסים'], ['tizon', '🌿 Tizon Health'], ['marketing', '📣 שיווק'], ['debt', '🏦 אוברדרפט ותזרים'], ['costs', '✂ קיצוץ הוצאות']];

export const COACH_ASK = ['איך מגיעים ל-50 אלף כבר החודש?', 'מה לחתוך קודם?', 'מה לשלוח ללקוחות שלא חזרו?', 'איך יוצאים מהאוברדרפט הכי מהר?', 'מה 3 הפעולות החשובות לשבוע הזה?'];

/* The microphone: speech to text in the browser (Hebrew), into whatever box
   it sits next to. Nothing is recorded or sent anywhere but the text. */
export const SpeechRec = typeof window !== 'undefined' ? (window.SpeechRecognition || window.webkitSpeechRecognition) : null;

/* A plan from the coach, as a checklist: stages, tasks with a date counted
   from the day the plan was written, goals and what to measure. What is
   done follows the owner to every device; the plan can leave as an HTML
   file that keeps its own checklist. */
export const PLAN_DONE_KEY = 'tzbooks_plandone';

export const planId = (area, p) => area + '@' + String(p.at || '').slice(0, 19);

export const planData = (p) => p.data || (/^\s*(?:```(?:json)?\s*)?\{/.test(String(p.text || '')) ? planFromJSON(p.text) : null) || textToPlan(p.text);

export const planTasks = (p) => (planData(p)?.stages || []).flatMap((st, i) => st.tasks.map((k, j) => ({ ...k, id: `s${i}t${j}`, due: addDaysIso(String(p.at || todayIso()).slice(0, 10), k.day || 0) })));

export const escH = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

export const PLAN_ASK = /(בנה|תבנה|תכין|הכן|צור|תן)\s+(לי\s+)?(תוכנית|תכנית|צ[׳']?קליסט|רשימת משימות)|^(תוכנית|תכנית)\s/;

/* Files for the coach: shrunk here, before they leave the device. A picture
   to at most 1600 pixels as JPEG (a screenshot stays readable, a phone photo
   drops from megabytes to a few hundred KB); a PDF as it is, up to 3.5 MB; a
   spreadsheet or text as text. */
export const kb = (n) => n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';

/* ------------------------------------------------------------ search
   One box for everything: where something is in the app, what a term means,
   and the business's own records (customers, documents, expenses,
   suppliers, items). Anything else goes to the coach as a question. */
export const GLOSSARY = [
  { k: 'נקודות זיכוי', w: 'נקודת זיכוי זיכוי ממס', get text() { return `כל נקודת זיכוי מורידה מהמס השנתי סכום קבוע (ב-${TAX.year}: ${fmt(TAX.point)} לשנה לנקודה). לתושב ישראל יש לפחות 2.25 נקודות; נקודות נוספות לפי מצב משפחתי, ילדים, תואר אקדמי, שחרור משירות ועוד. את המספר שלך קובעים בצפי המס, והוא משנה את ההפרשה החודשית.`; }, go: { tab: 'pnl', anchor: 'tax-forecast' } },
  { k: 'מקדמות מס הכנסה', w: 'מקדמה מקדמות אחוז מקדמות', text: 'תשלום חודשי או דו-חודשי על חשבון המס השנתי, כאחוז מהמחזור, לפי מה שקבע פקיד השומה. בסוף השנה מתחשבנים מול הדוח השנתי.', go: { tab: 'pay' } },
  { k: 'מע״מ', w: 'מעמ מס ערך מוסף עסקאות תשומות דיווח', text: 'עוסק מורשה גובה מע״מ על המכירות (עסקאות) ומקזז את המע״מ ששילם על הוצאות (תשומות). ההפרש משולם לרשות, חודשי או דו-חודשי.', go: { tab: 'vat' } },
  { k: 'עוסק פטור', w: 'פטור תקרת מחזור', text: 'עוסק שהמחזור השנתי שלו מתחת לתקרה שנקבעה בחוק. לא גובה מע״מ ולא מקזז, ומוציא קבלות בלבד.', go: { tab: 'dash' } },
  { k: 'עוסק מורשה', w: 'מורשה', text: 'עוסק שגובה מע״מ ומדווח עליו. מוציא חשבוניות מס, חשבוניות מס קבלה וקבלות.', go: { tab: 'vat' } },
  { k: 'ביטוח לאומי ומס בריאות', w: 'ביטוח לאומי בל מס בריאות דמי ביטוח', text: 'עצמאי משלם דמי ביטוח לאומי ומס בריאות לפי ההכנסה, בשיעור מופחת עד סכום מסוים ובשיעור מלא מעליו. חלק מהתשלום מוכר כהוצאה. הצפי מופיע בצפי המס.', go: { tab: 'pnl', anchor: 'tax-forecast' } },
  { k: 'ניכוי במקור', w: 'ניכוי מס במקור אישור ניכוי', text: 'סכום שלקוח עסקי מנכה מהתשלום ומעביר ישר לרשות המסים. רושמים אותו בקבלה, והוא נחשב תשלום על חשבון המס שלך.', go: { tab: 'docs' } },
  { k: 'חשבונית מס', w: 'חשבונית 305', text: 'מסמך שמחייב את הלקוח ומדווח על עסקה למע״מ. כשהלקוח משלם, מוציאים עליה קבלה.', go: { tab: 'docs' } },
  { k: 'חשבונית מס קבלה', w: '320 חשבונית קבלה', text: 'חשבונית וקבלה במסמך אחד, כשהתשלום מתקבל מיד. הנפוצה ביותר בקליניקה.', go: { tab: 'docs' } },
  { k: 'קבלה', w: '400 קבלה על תשלום', text: 'אישור שהתקבל תשלום. אצל עוסק מורשה היא סוגרת חשבונית מס; אצל עוסק פטור היא המסמך היחיד.', go: { tab: 'docs' } },
  { k: 'חשבונית זיכוי', w: 'זיכוי 330 ביטול חשבונית', text: 'מבטלת חשבונית (כולה או חלק). חשבונית שהופקה לא נמחקת: מזכים אותה.', go: { tab: 'docs' } },
  { k: 'מספר הקצאה', w: 'הקצאה חשבוניות ישראל שעמ', text: 'מספר שרשות המסים נותנת לחשבונית מס ללקוח עסקי מעל סכום מסוים, כדי שהלקוח יוכל לקזז את המע״מ. נדרש רק אחרי שהתוכנה רשומה.', go: { tab: 'tax' } },
  { k: 'מבנה אחיד', w: 'קובץ מבנה אחיד 1.31 BKMVDATA INI', text: 'קובץ בפורמט קבוע של רשות המסים עם כל התנועות והמסמכים. מבקר מס מבקש אותו, ורואה החשבון יכול לקלוט אותו.', go: { tab: 'tax', anchor: 'tax-export' } },
  { k: 'רישום תוכנה', w: 'רישום התוכנה רשות המסים תוכנה רשומה', text: 'תוכנה שמפיקה מסמכי מס צריכה מספר רישום מרשות המסים. השלבים במסלול ההשקה ובלשונית רשות המסים.', go: { global: 'launch' } },
  { k: 'הוצאה מוכרת', w: 'הוצאות מוכרות מוכר', text: 'הוצאה שנועדה לייצר הכנסה, ולכן מורידה את הרווח החייב במס. חלק מההוצאות מוכרות רק בחלקן (רכב, טלפון, בית). כדאי לבדוק מול רואה החשבון.', go: { tab: 'expenses' } },
  { k: 'רווח והפסד', w: 'רווח הפסד דוח רוו״ה', text: 'הכנסות פחות הוצאות בתקופה. ממנו נגזר המס.', go: { tab: 'pnl' } },
  { k: 'מאזן בוחן', w: 'מאזן בוחן חשבונות', text: 'רשימת כל החשבונות עם החובה והזכות שלהם. הסכומים חייבים להתאזן.', go: { tab: 'ledger' } },
  { k: 'כרטסת', w: 'כרטסת לקוח ספק', text: 'כל התנועות של לקוח או ספק לפי תאריך, עם יתרה מצטברת.', go: { tab: 'ledger' } },
  { k: 'גיול חובות', w: 'חובות חייבים גיול גבייה', text: 'מי חייב, כמה ומאיזה זמן. משם שולחים תזכורות.', go: { tab: 'collect', anchor: 'aging' } },
  { k: 'הוראת קבע', w: 'הוראות קבע חיוב חודשי', text: 'חיוב חודשי קבוע ללקוח: נוצר קישור לתשלום בכל חודש, והקבלה מופקת לבד.', go: { tab: 'collect', anchor: 'standing' } },
  { k: 'הפרשה למס', w: 'להפריש הפרשה חיסכון למס', text: 'כמה לשים בצד כל חודש למס הכנסה, ביטוח לאומי ומע״מ, כדי שלא יפתיע בסוף השנה.', go: { global: 'coach' } },
  { k: 'פנסיה וקרן השתלמות', w: 'פנסיה קרן השתלמות הפקדה ניכוי', text: 'הפקדה לפנסיה ולקרן השתלמות לעצמאים מקטינה את המס (חלקה כניכוי וחלקה כזיכוי). את ההפקדות מזינים בצפי המס.', go: { tab: 'pnl', anchor: 'tax-forecast' } },
];

/* Where things are, beyond the guided tours. */
export const PLACES = [
  { k: 'מסלול השקה', w: 'השקה רישום מעבר צ׳קליסט', text: 'הצעדים עד שהקליניקה עובדת על Tizon Finance.', go: { global: 'launch' } },
  { k: 'המאמן הפיננסי', w: 'מאמן יעד אוברדרפט תוכנית', text: 'יעדים, תזרים, אוברדרפט, הפרשות ותוכניות עם צ׳קליסט.', go: { global: 'coach' } },
  { k: 'הגדרות', w: 'הגדרות גיבוי ענן חתימה דיגיטלית תעודה', text: 'גיבויים, חיבור לענן, חתימה דיגיטלית.', go: { global: 'settings' } },
  { k: 'משתמשים והרשאות', w: 'משתמשים הרשאות פקיד', text: 'מי רואה ומי מפיק בכל עסק.', go: { global: 'users' } },
  { k: 'דוחות יומי, שבועי וחודשי', w: 'דוח יומי שבועי חודשי מייל', text: 'הדוחות בחלון ובמייל, וההגדרות שלהם.', go: { tab: 'bset' } },
  { k: 'דפי סליקה', w: 'סליקה קישור תשלום זד קרדיט יופיי', text: 'קישור לתשלום בכרטיס; התשלום מפיק מסמך לבד.', go: { tab: 'paypages' } },
  { k: 'התאמת סליקת אשראי', w: 'אשראי עמלות זיכויים חברת אשראי', text: 'דוח מחברת האשראי מול הקבלות.', go: { tab: 'bank', anchor: 'cc-recon' } },
  { k: 'תזכורות לתשלום', w: 'תזכורת נודניק חוב', text: 'תזכורות אוטומטיות לחייבים, עם קישור לתשלום.', go: { tab: 'collect', anchor: 'remind-set' } },
];

export const STOP = new Set('איפה מה איך כמה למה מתי האם מי יש לי את של על עם זה זו אני אפשר נמצא נמצאת מגדירים להגדיר מגדיר עושים לעשות רואים לראות צריך צריכה רוצה הוא היא או גם כל עוד אצלי שלי'.split(' '));

export const normQ = (s) => String(s || '').toLowerCase().replace(/[״"׳'.,!?־\-()]/g, ' ').replace(/\s+/g, ' ').trim();

/* Hebrew prefixes (ה, ו, ב, ל, מ, ש, כ) and plural endings do not stop a match. */
export const stem = (w) => { const x = w.replace(/^(ו|ה|ב|ל|מ|ש|כ){1,2}(?=.{3,})/, ''), y = x.replace(/(ים|ות|ה)$/, ''); return y.length >= 3 ? y : x.length >= 3 ? x : w; };

export const scoreText = (q, ...fields) => {
  const all = normQ(q).split(' ').filter(t => t.length > 1), core = all.filter(t => !STOP.has(t));
  const toks = (core.length ? core : all).map(stem); if (!toks.length) return 0;
  let s = 0;
  fields.forEach((f, i) => { const t = normQ(f), words = t.split(' ').map(stem); toks.forEach(k => { if (words.some(w => w === k)) s += i === 0 ? 6 : 2; else if (words.some(w => w.startsWith(k))) s += i === 0 ? 3 : 1; }); });
  /* Every word asked for must be there (as a word or the start of one), or it is not a match. */
  const hit = toks.filter(k => fields.some(f => normQ(f).split(' ').some(w => stem(w).startsWith(k) || w.startsWith(k)))).length;
  return hit === toks.length ? s + 4 : hit / toks.length >= 0.6 && toks.length >= 3 ? s : 0;
};

export const tourIndex = () => Object.entries(TOURS).flatMap(([ctx, steps]) => steps.filter(st => st.title && ctx !== 'welcome').map(st => ({
  k: st.title, w: '', text: st.text, go: BOOK_CTX.includes(ctx) ? { tab: ctx, anchor: st.t } : { global: ctx === 'all' ? 'all' : ctx, anchor: st.t }, ctx })));

export const CTX_NAME = { dash: 'סקירה', docs: 'מסמכים', collect: 'גבייה', customers: 'לקוחות', items: 'פריטים', ledger: 'כרטסת', income: 'הכנסות', expenses: 'הוצאות', suppliers: 'ספקים', bank: 'בנק',
  vat: 'מע״מ', paypages: 'סליקה', bset: 'הגדרות העסק', pay: 'לתשלום', pnl: 'רווח והפסד', tax: 'רשות המסים', export: 'ייצוא', import: 'ייבוא',
  settings: 'הגדרות', users: 'משתמשים', coach: 'המאמן', help: 'מדריך', all: 'כל העסקים', launch: 'מסלול השקה' };

export const whereOf = (go) => go.global ? CTX_NAME[go.global] || '' : 'בעסק ← ' + (CTX_NAME[go.tab] || go.tab);

export const ASK_KEY = 'tzbooks_asks';

export const pendingLoad = (books, datas) => books.filter(b => !datas[b.id]).length;

/* ------------------------------------------------------------- launch plan
   The way from "a pilot" to "the clinic runs on Tizon Finance": a checklist
   by stages, each step with a target date counted from the day the plan
   starts. Moving the start date moves every date that was not set by hand.
   What is done, notes and own steps follow the owner to every device. */
export const LAUNCH_KEY = 'tzbooks_launch';

export const LAUNCH_PLAN = [
  { id: 's1', title: 'שבוע 1 · מכינים את הקרקע', sub: 'iCount ממשיך להוציא את החשבוניות האמיתיות; ב-Tizon עובדים במקביל ובמצב ניסיון.', steps: [
    { id: 'l_sim', d: 0, t: 'להריץ שוב את הסימולטור של רשות המסים על קובץ דוגמה חדש', w: 'עסק ← רשות המסים ← "🧪 הפק קובץ דוגמה לרישום", ולהעלות לסימולטור. כולל עכשיו גם הזמנה, תעודת משלוח, הזמנת רכש והפקדה.' },
    { id: 'l_mode', d: 0, t: 'כלל עבודה: חשבונית או קבלה אמיתית למטופל יוצאות רק מ-iCount', w: 'ב-Tizon מסמכי מס רק במצב ניסיון. הצעות מחיר, הזמנות, ריטיינרים ומעקב תשלומים מותר כבר עכשיו.' },
    { id: 'l_icount', d: 1, t: 'לוודא שהמסמכים של הקליניקה מ-iCount נמשכים ל-Tizon', w: 'עסק ← הכנסות: כל חשבוניות החודש מופיעות, והסכומים זהים ל-iCount.' },
    { id: 'l_sasson', d: 1, t: 'לקבוע פגישה עם ששון דהרי', w: 'להראות לו את התוכנה ואת דוח הסימולטור, ולבקש שילווה את הרישום ואת המעבר.' },
    { id: 'l_open', d: 2, t: 'להזין יתרות פתיחה', w: 'יתרת הבנק והאוברדרפט (המאמן ← חשבונות וחובות), וחובות פתוחים של מטופלים.' },
    { id: 'l_fixed', d: 3, t: 'להגדיר הוצאות קבועות וקטגוריות', w: 'שכירות, טלפון, תוכנות, ביטוחים. כך המאמן והתזרים רואים את כל החודש.' },
    { id: 'l_ret', d: 3, t: 'להגדיר ריטיינרים למטופלים בליווי חודשי', w: 'מסמכים ← "＋ מסמכים נוספים" ← ריטיינרים. עד המעבר מפיקים מהם רק מסמכי ניסיון.' },
    { id: 'l_rep', d: 4, t: 'להפעיל דוחות במייל: יומי, שבועי וחודשי', w: 'הגדרות ← דוחות. לבדוק שהמייל הראשון הגיע.' },
    { id: 'l_bk', d: 4, t: 'לוודא שהגיבוי השבועי פעיל, ולהוריד גיבוי ידני אחד', w: 'הגדרות ← גיבוי וענן.' },
  ] },
  { id: 's2', title: 'שבועות 2–3 · תיק הרישום ברשות המסים', sub: 'מגישים בקשה לרישום התוכנה. מרגע ההגשה הבדיקה יכולה להימשך עד כ-90 יום.', steps: [
    { id: 'p_req', d: 7, t: 'לבדוק באתר רשות המסים את רשימת המסמכים העדכנית לבקשת רישום תוכנה', w: 'gov.il, "רישום תוכנה לניהול ספרים". לעבוד לפי הרשימה שמופיעה שם, לא לפי זיכרון.' },
    { id: 'p_ok', d: 8, t: 'אישור מששון לסוגי המסמכים ולתהליך', w: 'אילו מסמכים הקליניקה צריכה, ואם יש לו הערות לפני ההגשה.' },
    { id: 'p_file', d: 9, t: 'קובץ דוגמה סופי ודוח הסימולטור', w: 'להפיק את הקובץ, להריץ בסימולטור ולשמור את הדוח כ-PDF.' },
    { id: 'p_print', d: 9, t: 'להדפיס את פלט הסיכום ואת מאזן הבוחן מהקובץ', w: 'אחרי ההפקה, בלשונית רשות המסים.' },
    { id: 'p_doc', d: 11, t: 'תיאור קצר של התוכנה ומדריך משתמש', w: 'אפשר לבקש ממני לכתוב אותם לפי מה שהרשות מבקשת.' },
    { id: 'p_send', d: 14, t: 'להגיש את הבקשה', w: 'דרך gov.il, עם כל המסמכים.' },
    { id: 'p_ref', d: 14, t: 'לרשום כאן את מספר הפנייה', w: 'בהערות של השלב הזה (✎).' },
  ] },
  { id: 's3', title: 'חודשים 1–3 · עבודה במקביל עד האישור', sub: 'iCount מפיק, Tizon עוקב. בסוף כל חודש משווים ביניהם.', steps: [
    { id: 'r_m1', d: 28, t: 'סגירת החודש הראשון: להשוות הכנסות והוצאות בין Tizon ל-iCount', w: 'הפרש? לרשום בהערות ולתקן לפני החודש הבא.' },
    { id: 'r_s1', d: 30, t: 'לשלוח לששון את הדוח החודשי מתוך Tizon', w: 'ולשאול אם חסר לו משהו בדוח.' },
    { id: 'r_vat', d: 45, t: 'בדיווח המע״מ הבא: לחשב מתוך Tizon ולבדוק מול ששון', w: 'אם המספרים זהים, זה סימן טוב לקראת המעבר.' },
    { id: 'r_cert', d: 45, t: 'להזמין תעודה דיגיטלית מגורם מאשר (לא חובה, מומלץ)', w: 'במקום התעודה העצמית. מעלים אותה בהגדרות ← גיבוי וענן ← חתימה דיגיטלית.' },
    { id: 'r_m2', d: 58, t: 'סגירת החודש השני: השוואה ל-iCount ודוח לששון', w: '' },
    { id: 'r_chk', d: 60, t: 'לבדוק את מצב הבקשה ברשות המסים', w: 'אם עוד לא חזרה תשובה.' },
    { id: 'r_m3', d: 88, t: 'סגירת החודש השלישי: השוואה ל-iCount ודוח לששון', w: '' },
  ] },
  { id: 's4', title: 'אחרי אישור הרישום · עוברים', sub: 'התאריכים כאן משוערים: הם תלויים במועד שהרשות מאשרת. המעבר עצמו בתחילת חודש.', steps: [
    { id: 'g_num', d: 104, t: 'להזין את מספר הרישום בהגדרות התוכנה', w: 'הגדרות ← רישום התוכנה.' },
    { id: 'g_alloc', d: 110, t: 'להסדיר מספרי הקצאה לחשבוניות לעסקים מעל הסף', w: 'למטופלים פרטיים לא נדרש. לברר מול ששון את הסף העדכני.' },
    { id: 'g_ok', d: 110, t: 'אישור סופי מששון למעבר', w: '' },
    { id: 'g_go', d: 'som', t: 'יום המעבר: הקליניקה מוציאה חשבוניות וקבלות אמיתיות מ-Tizon', w: 'להעביר את הקליניקה ממצב ניסיון לפעיל. המספור מתחיל מהמספר הבא אחרי האחרון ב-iCount, אם ששון מבקש.' },
    { id: 'g_m1', d: 'som+30', t: 'החודש האמיתי הראשון: לבדוק כל מסמך ואת המספור, ולשלוח לששון', w: '' },
    { id: 'g_arch', d: 'som+50', t: 'לייצא מ-iCount את כל הארכיון ולשמור אותו', w: 'חובת שמירה של מסמכים: לבדוק עם ששון כמה שנים, ולשמור לפני שמבטלים.' },
    { id: 'g_stop', d: 'som+60', t: 'לבטל את המנוי ל-iCount', w: 'רק אחרי שהארכיון שמור והחודש הראשון עבר בלי תקלות.' },
    { id: 'g_store', d: 'som+90', t: 'השלב הבא: החנות', w: 'אותו תהליך, אחרי שהקליניקה יציבה.' },
  ] },
];

export const launchGet = () => ({ start: '2026-10-04', done: {}, notes: {}, due: {}, extra: [], ...(lsGet(LAUNCH_KEY, {}) || {}) });

/* The switch day: the first of the month after approval (+110 days). */
export const launchSom = (start) => { const x = addDaysIso(start, 110); return addMonths(x.slice(0, 7), 1) + '-01'; };

export const launchDue = (start, d) => {
  if (typeof d === 'number') return addDaysIso(start, d);
  const [, k] = String(d).split('+'); return addDaysIso(launchSom(start), Number(k) || 0);
};

/* ------------------------------------------------------- business reports
   The day, the week (Sunday to Saturday) and the month at a glance: what came
   in, what went out, where from and on what, against the period before and
   with the month or year so far. Shown here as a pop-up when one is due, and
   sent by email from the server (netlify/reports-core.mjs, the same rules). */
export const REP_SEEN = 'tzbooks_rep_seen';

export const REP_KINDS = [['daily', 'יומי'], ['weekly', 'שבועי'], ['monthly', 'חודשי']];

export const MONTHS_HE_FULL = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];

export const addDaysIso = (iso, k) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + k); return d.toISOString().slice(0, 10); };

export const monthEndIso = (ym) => { const [y, m] = ym.split('-').map(Number); return `${ym}-${pad(new Date(Date.UTC(y, m, 0)).getUTCDate())}`; };

export const ilHour = () => Number(new Intl.DateTimeFormat('en-GB', { timeZone: IL_TZ, hour: '2-digit', hour12: false }).format(new Date())) % 24;

export const dowOf = (iso) => new Date(iso + 'T12:00:00Z').getUTCDay();

export const monthLabel = (ym) => `${MONTHS_HE_FULL[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;

export const pct = (a, b) => { if (!b) return null; const p = Math.round((a - b) / Math.abs(b) * 100); return p; };

/* ===================================================== fixed monthly expenses */
/* Rent, phone, insurance, the accountant: set once, recorded every month on
   their day. Each month's expense has a fixed id (the rule and the month), so
   two devices, or opening the business twice, never record it twice. */
export const REC_BACK = 12;

// at most a year is caught up at once
export const recCat = (t) => {
  const s = String(t || '');
  const hit = EXP_CATS.find(c => s.includes(c) || c.split(' ')[0] && s.includes(c.split(' ')[0]));
  if (hit) return hit;
  if (/צמח|חומרי גלם|חומר גלם|מלאי|פורמול|תמצית|שמנים/.test(s)) return 'מלאי וחומרי גלם';
  if (/שכיר|ארנונה|חשמל|מים|ועד/.test(s)) return 'שכירות';
  if (/טלפון|סלולר|אינטרנט|מנוי|תוכנ|זום|גוגל|anthropic|claude|adobe|canva/i.test(s)) return 'תוכנה ומנויים';
  if (/ביטוח/.test(s)) return 'ביטוח';
  if (/רכב|דלק|ליסינג|חניה/.test(s)) return 'רכב ונסיעות';
  if (/רו["״]?ח|רואה חשבון|הנה["״]?ח|יועץ מס/.test(s)) return 'הנהלת חשבונות';
  if (/פרסום|שיווק|פייסבוק|גוגל אדס|ads/i.test(s)) return 'שיווק ופרסום';
  if (/סליקה|עמלה|בנק/.test(s)) return 'עמלות סליקה';
  return 'אחר';
};

/* --------------------------------------------------------------------- בנק */
/* ---------------------------------------------------------- collection
   Who owes what and since when (aging), payment reminders and standing
   orders. The rules are shared with the server (netlify/collect-core.mjs),
   which sends the reminders and the monthly links on its own. */
export const payProvider = (payOk) => payOk?.zcredit ? 'zcredit' : payOk?.upay ? 'upay' : '';

/* A window opened inside the click, so the browser does not block it, and pointed at WhatsApp once the link is ready. */
export const openLater = () => { try { return window.open('about:blank', '_blank'); } catch { return null; } };

export const sendTo = (w, url) => { if (w && !w.closed) w.location.href = url; else window.open(url, '_blank'); };

/* ------------------------------------------------------------ רווח והפסד */

/* ============================================================ income tax */
/* A forecast, not a return: 2026 figures for an individual (self-employed),
   and the company rate for a company. They change every January and are
   kept together here. Sources: kolzchut.org.il (brackets, credit point),
   Bituach Leumi rates for the self-employed, 2026. */
export const TAX = {
  year: 2026,
  brackets: [[84120, 0.10], [120720, 0.14], [228000, 0.20], [301200, 0.31], [560280, 0.35], [721560, 0.47], [Infinity, 0.50]],
  point: 2904,                 // one credit point, a year
  ni: { low: 7703, max: 51910, niLow: 0.0287, niHigh: 0.1283, hLow: 0.0323, hHigh: 0.0517, deductible: 0.52 },
  company: 0.23,
};

export const TAX_PROFILE_KEY = 'tzbooks_taxprofile';

export const isCompanyId = (t) => /^5\d{8}$/.test(digitsOf(t));

/* Credit points as the user typed them ("2.75", "2,5", or empty while typing): a number, 2.25 when empty or not a number. */
export const pointsOf = (prof) => { const v = parseFloat(String(prof?.points ?? '').replace(',', '.')); return isNaN(v) ? 2.25 : Math.min(30, Math.max(0, v)); };

export const fmtRound = (n) => fmt(Math.round(Number(n) || 0));

/* ============================================== payments to the authorities */
/* What a period should cost: VAT (sales less purchases), the income tax
   advance (turnover × the rate on the Tax Authority's notice) and Bituach
   Leumi's monthly advance, for every business under one tax id. Each line can
   be checked against what the accountant sent. Rates not entered yet are
   estimated from the year's forecast, and say so. */
export const nMonths = (a, b) => { const [y1, m1] = a.split('-').map(Number), [y2, m2] = b.split('-').map(Number); return (y2 - y1) * 12 + (m2 - m1) + 1; };

export const periodLabel = (p) => p.start === p.end ? monthName(p.start) : `${monthName(p.start)}–${monthName(p.end)}`;

export const dueOf = (p) => { const n = addMonths(p.end, 1); return `15/${n.slice(5, 7)}/${n.slice(0, 4)}`; };

/* ================================================================ documents */
/* Phase 1 of issuing documents from Tizon Finance itself.

   The rules it keeps, because a tax document is not an ordinary record:
     · every type has its own running number, with no gaps and no repeats —
       the number is taken in the same transaction that writes the document;
     · a document is never edited or deleted once issued. A mistake is put
       right with a credit note (330) that points at it;
     · dates go forward: a document cannot be dated before the last one of
       its type;
     · the first print is the original, every later one says "copy";
     · a book starts in TEST mode — its own "T-" numbers, a watermark on every
       page, and nothing counted as income. REAL mode needs the cloud and an
       explicit tick that the accountant approved it.
   The type codes are the Tax Authority's, for the unified file of phase 2. */
export const DOC_TYPES = {
  320: { label: 'חשבונית מס קבלה', short: 'מס קבלה', lines: true, pay: true, vat: true },
  305: { label: 'חשבונית מס', short: 'חשבונית', lines: true, pay: false, vat: true },
  400: { label: 'קבלה', short: 'קבלה', lines: false, pay: true, vat: false },
  330: { label: 'חשבונית זיכוי', short: 'זיכוי', lines: true, pay: false, vat: true, credit: true },
  300: { label: 'חשבון עסקה', short: 'עסקה', lines: true, pay: false, vat: true },
  /* Before billing: not tax documents, never income; turned into an invoice with a click. */
  Q: { label: 'הצעת מחיר', short: 'הצעה', lines: true, pay: false, vat: true, pre: true, internal: true },
  100: { label: 'הזמנה', short: 'הזמנה', lines: true, pay: false, vat: true, pre: true },
  200: { label: 'תעודת משלוח', short: 'משלוח', lines: true, pay: false, vat: true, pre: true },
  500: { label: 'הזמנת רכש', short: 'הזמנת רכש', lines: true, pay: false, vat: true, pre: true, supplier: true },
  /* Money: a bank deposit of cash and cheques; a cheque that came back; a balance written off. */
  420: { label: 'הפקדת בנק', short: 'הפקדה', lines: false, pay: true, vat: false, money: true },
  CR: { label: 'החזרת שיק', short: 'החזרת שיק', lines: false, pay: false, vat: false, money: true, internal: true },
  WO: { label: 'ביטול יתרה', short: 'ביטול יתרה', lines: false, pay: false, vat: false, money: true, internal: true },
};

export const PRE_TYPES = ['Q', '100', '200', '500'];

export const docLabel = (d) => d?.deposit ? 'קבלה על פיקדון' : (DOC_TYPES[d?.type]?.label || 'מסמך');

export const allowedTypes = (book) => book.dealerType === 'exempt' ? ['400', '300'] : ['320', '305', '400', '330', '300'];

/* Invoices with VAT above this, before VAT, to a dealer, need an allocation
   number (from 1.6.2026). Kept in one place because it keeps changing. */
export const ALLOC_THRESHOLD = 5000;

/* חוק לצמצום השימוש במזומן: a business may take up to ₪6,000 in cash; above
   that, the lower of ₪6,000 and 10% of the deal. */
export const CASH_CAP = 6000;

export const cashAllowed = (deal) => deal <= CASH_CAP ? deal : Math.min(CASH_CAP, deal * 0.1);

/* Which real invoices need an allocation number: a tax invoice (305) or tax
   invoice-receipt (320) with VAT, to a dealer (9-digit number), above the
   threshold before VAT. */
export const digitsOf = (v) => String(v || '').replace(/\D/g, '');

export const needsAlloc = (book, d) => d?.series === 'live' && ['305', '320'].includes(d.type) && rateOf(book) > 0
  && digitsOf(d.customer?.taxId).length === 9 && (Number(d.net) || 0) > ALLOC_THRESHOLD;

export const PAY_KINDS = ['מזומן', 'העברה בנקאית', 'כרטיס אשראי', 'ביט', 'פייבוקס', 'צ׳ק'];

export const docSeries = (book) => (cloud && book.docMode === 'live' && book.docApproved) ? 'live' : 'test';

export const docNum = (d) => (d.series === 'test' ? 'T-' : '') + d.number;

export const isImported = (d) => d?.series === 'import';

export const docTitle = (d) => `${docLabel(d)} ${docNum(d)}${isImported(d) ? ' (iCount)' : ''}`;

export const waPhone = (p) => { let d = String(p || '').replace(/\D/g, ''); if (d.startsWith('0')) d = '972' + d.slice(1); return d; };

/* ---------------------------------------------- money documents
   A bank deposit (420) of the cash and cheques received and not yet
   deposited; a cheque that came back (it opens the debt again); a balance
   written off (it closes it). Each is a numbered document, like the rest. */
export const isChequeKind = (k) => k === 'צ׳ק';

export const newMoneyDoc = (series, extra) => ({ id: uid('doc'), series, date: todayIso(), lines: [], incl: false, vatRate: 0, vat: 0, payments: [], notes: '',
  createdBy: cloud?.auth?.currentUser?.email || '', printCount: 0, createdAt: new Date().toISOString(), ...extra });

/* ---------------------------------------------------------- retainers
   A fixed charge a customer pays every month (a membership, a monthly
   programme). Each month's invoices wait here; one click issues them all.
   Nothing is issued without that click. */
export const retDue = (rules, month = thisMonth()) => (rules || []).filter(r => r.active !== false && (r.startMonth || '0000-00') <= month && (!r.endMonth || r.endMonth >= month) && (r.lastMonth || '') < month
  && Number(todayIso().slice(8, 10)) >= Math.min(28, Number(r.day) || 1));

/* ------------------------------------------------------------ issuing */
/* A search box with its own list, for choosing a customer or an item by any
   part of the name, a phone, an email, an id or a code. Works the same on a
   phone (big rows, no browser datalist) and with thousands of entries: only
   the best few are shown. Typing freely is always allowed. */
export const searchNorm = (v) => normName(v).replace(/[םןץףך]/g, ch => HEB_FINAL[ch]);

/* ================================================================ server */
/* The signing and sending function (netlify/functions/books-mail.mjs). It
   exists only when the site is deployed with its functions, so every screen
   asks first and hides what is not there. */
export const FN = '/.netlify/functions/books-mail';

export async function fnStatus() {
  try { const r = await withTimeout(fetch(FN + '?action=status'), 8000); if (!r.ok) return null;
        const j = await r.json(); return j && j.ok ? j : null; } catch { return null; }
}

export async function fnCall(body) {
  if (!cloud?.auth?.currentUser) throw new Error('צריך להיות מחובר לענן');
  const idToken = await cloud.auth.currentUser.getIdToken();
  const r = await fetch(FN, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...body, idToken }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || 'HTTP ' + r.status), { body: j });
  return j;
}

export const b64 = (buf) => { let s = ''; const a = new Uint8Array(buf); for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode.apply(null, a.subarray(i, i + 0x8000)); return btoa(s); };

export function saveBytes(name, bytes, type) {
  const blob = new Blob([bytes], { type });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 3000);
}

export const unb64 = (s) => Uint8Array.from(atob(s), c => c.charCodeAt(0));

/* A real PDF of a document, drawn from the same page that is printed. The
   libraries load only when a PDF is asked for. */
export async function docPDF(book, d, copy, signer) {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([import('html2canvas'), import('jspdf')]);
  const f = document.createElement('iframe');
  f.style.cssText = 'position:fixed;left:-10000px;top:0;width:794px;height:1123px;border:0;background:#fff';
  document.body.appendChild(f);
  f.contentDocument.open(); f.contentDocument.write(docHTML(book, d, copy, signer)); f.contentDocument.close();
  await new Promise(r => setTimeout(r, 500));
  const body = f.contentDocument.body;
  body.style.cssText += ';padding:44px;width:794px;background:#fff';
  const canvas = await html2canvas(body, { scale: 2, backgroundColor: '#ffffff', windowWidth: 794, useCORS: true });
  f.remove();
  const pdf = new jsPDF({ unit: 'pt', format: 'a4', compress: true });
  const W = pdf.internal.pageSize.getWidth(), H = pdf.internal.pageSize.getHeight();
  const per = Math.floor(canvas.width * H / W);
  /* The page ends where the ink ends: blank margin at the bottom never makes a page of its own. */
  let bottom = canvas.height;
  try {
    const g = canvas.getContext('2d'), w = canvas.width;
    const inked = (y) => { const px = g.getImageData(0, y, w, 1).data; for (let i = 0; i < px.length; i += 16) if (px[i] < 235 || px[i + 1] < 235 || px[i + 2] < 235) return true; return false; };
    let y = canvas.height - 1; while (y > 0 && !inked(y)) y -= 2;
    bottom = Math.min(canvas.height, y + 40);
  } catch { /* unreadable canvas: keep its full height */ }
  for (let off = 0, page = 0; off < bottom; off += per, page++) {
    const c = document.createElement('canvas'); c.width = canvas.width; c.height = Math.min(per, bottom - off);
    c.getContext('2d').drawImage(canvas, 0, off, c.width, c.height, 0, 0, c.width, c.height);
    if (page) pdf.addPage();
    pdf.addImage(c.toDataURL('image/jpeg', 0.92), 'JPEG', 0, 0, W, c.height * W / c.width);
  }
  pdf.setProperties({ title: docTitle(d), creator: 'Tizon Finance ' + VERSION, author: book.legalName || book.name });
  return pdf.output('arraybuffer');
}

export const PDF_SLUG = { 320: 'tax-invoice-receipt', 305: 'tax-invoice', 400: 'receipt', 330: 'credit-note', 300: 'deal-invoice' };

export const pdfName = (d) => `${PDF_SLUG[d.type] || 'document'}-${docNum(d)}.pdf`;

/* ============================================================ the log */
/* What was done, by whom, when. Written once and never changed. */
export async function logAct(bookId, entry) {
  const rec = clean({ id: uid('log'), at: new Date().toISOString(), user: cloud?.auth?.currentUser?.email || 'local', ...entry });
  try { await DB.put(`books/${bookId}/log`, rec.id, rec); } catch {}
  return rec;
}

/* ======================================================= unified format */
/* The Tax Authority's unified file (הוראה 1.31): INI.TXT and BKMVDATA.TXT,
   fixed-width records, ISO-8859-8, lines ending CR LF, in
   OPENFRMT/<8 digits>.<yy>/<MMDDhhmm>/. Documents only (C100, D110, D120):
   this software issues documents; it does not keep a double-entry ledger. */
export const OF_CONST = '&OF1.31&';

export const SOFT_KEY = 'tzbooks_software';

/* Hebrew punctuation that ISO-8859-8 lacks, as its nearest ASCII. */
export const PUNCT = { 0x5F3: 39, 0x5F4: 34, 0x2013: 45, 0x2014: 45, 0x2018: 39, 0x2019: 39, 0x201C: 34, 0x201D: 34, 0x200E: null, 0x200F: null, 0xA0: 32, 0x20AA: 32 };

export const enc8859 = (s) => { const out = []; for (const ch of s) { const c = ch.codePointAt(0);
  const v = c < 128 ? c : (c >= 0x5D0 && c <= 0x5EA) ? c - 0x5D0 + 0xE0 : (c in PUNCT ? PUNCT[c] : 63); if (v !== null) out.push(v); } return out; };

export const fX = (v, n) => { const s = [...String(v ?? '').replace(/[\u200E\u200F]/g, '').replace(/[\r\n]+/g, ' ')].slice(0, n).join(''); return s + ' '.repeat(n - [...s].length); };

export const fN = (v, n) => { const s = String(v ?? '').replace(/\D/g, '').slice(-n); return s.padStart(n, '0'); };

export const fS = (v, int, dec) => { const x = Math.round(Math.abs(Number(v) || 0) * 10 ** dec); return ((Number(v) || 0) < 0 ? '-' : '+') + String(x).padStart(int + dec, '0').slice(-(int + dec)); };

export const ymd = (d) => String(d || '').replace(/-/g, '').slice(0, 8);

export const PAY_CODE = { 'מזומן': 1, 'צ׳ק': 2, 'כרטיס אשראי': 3, 'העברה בנקאית': 4, 'ביט': 9, 'פייבוקס': 9 };

/* ---------------------------------------------------- the journal (B100/B110)
   A double-entry journal built from what the books already hold:
     invoice      Dr customer            Cr income, Cr output VAT
     credit note  the same, reversed
     receipt      Dr cash/bank/cards…    (Dr withholding)   Cr customer
     other income Dr bank                Cr income, Cr output VAT
     expense      Dr expense, Dr input VAT                  Cr the account it was paid from
   Every entry balances; the account list carries each account's totals. */
export const PAY_ACC = { 'מזומן': '1010', 'העברה בנקאית': '1020', 'הוראת קבע': '1020', 'כרטיס אשראי': '1030', 'צ׳ק': '1040', 'ביט': '1050', 'פייבוקס': '1050' };

/* ---------------------------------------------------- monthly archive */
/* Last month, kept apart from everything else: every business's unified
   files (documents and journal) and a full backup, in one zip. Emailed to
   the owner on the first visit of each month when the server can send mail;
   otherwise offered for download. */
export const ARCH_KEY = 'tzbooks_archive';

/* ------------------------------------------------------ the export tab
   Everything out, the way every accounting program offers it: one Excel
   workbook with a sheet per list, the unified file, a package for the
   accountant, and CSV of any single list. Nothing here writes anywhere. */
export const EXP_RANGES = [['month', 'החודש'], ['prev', 'חודש קודם'], ['bi', 'דו-חודש קודם'], ['quarter', 'רבעון קודם'], ['year', 'השנה'], ['lastyear', 'שנה שעברה'], ['all', 'הכול'], ['custom', 'טווח אחר']];

export const SERIES_LABEL = { live: 'אמיתי', import: 'iCount', test: 'ניסיון' };

export const SHEET_ORDER = ['summary', 'docs', 'lines', 'pays', 'income', 'expenses', 'vat', 'journal', 'tb', 'customers', 'suppliers', 'items', 'bank'];

export const LOG_ACTIONS = { allocation: 'מספר הקצאה', archive: 'ארכיון חודשי', 'import-icount': 'ייבוא מ-iCount', issue: 'הפקה', print: 'הדפסה', pdf: 'הורדת PDF', send: 'שליחה חתומה', 'export-unified': 'ייצוא מבנה אחיד', 'export-pack': 'חבילה לרואה חשבון', sign: 'PDF חתום' };

/* ======================================================= reading a unified file */
/* The same format the tax tab writes, read the other way — so any registered
   Israeli software's export can come in: iCount first. Documents only; the
   journal (B100/B110) and stock (M100) records are passed over. */
export const IMPORT_TYPES = ['305', '320', '330', '400', '300'];

export const PURCHASE_TYPES = ['700', '710'];

export const fdate = (s) => { const d = String(s || '').replace(/\D/g, ''); return d.length === 8 && d !== '00000000' ? `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}` : ''; };

/* ================================================================ customers */
/* One list per business, fed from four places: typed in here, every document
   issued, the iCount customer list (Excel/CSV) and its documents, and the
   store's customers. The same person arriving from two of them is one
   customer: matched by tax id, then email, then phone, and only by name
   when neither side has any of those. A merge fills what is missing and
   never overwrites what is already there. */
export const normPhone = (p) => { const d = String(p || '').replace(/\D/g, ''); return d.length >= 9 ? d.slice(-9) : ''; };

export const normTax = (t) => { const d = String(t || '').replace(/\D/g, '').replace(/^0+/, ''); return d.length >= 5 ? d : ''; };

export const normEmail = (e) => { const s = String(e || '').trim().toLowerCase(); return s.includes('@') ? s : ''; };

export const normName = (n) => String(n || '').replace(/[\s"״'׳.,-]+/g, ' ').trim().toLowerCase();

export const CUST_FIELDS = ['name', 'taxId', 'phone', 'email', 'address', 'city', 'zip', 'contact', 'notes'];

export const CUST_LABELS = { name: 'שם', taxId: 'ח.פ. / ת.ז.', phone: 'טלפון', email: 'אימייל', address: 'כתובת', city: 'עיר', zip: 'מיקוד', contact: 'איש קשר', notes: 'הערות' };

export const SRC_LABEL = { manual: 'ידני', doc: 'מסמך', icount: 'iCount', store: 'חנות' };

/* Candidates by tax id, email, phone and name, so thousands of customers are
   matched without comparing each with every other. sameCustomer still has
   the last word; the index only saves the looking. Items may be anything:
   get() gives the customer-shaped part. */
/* A customer merged from several records keeps the others as aliases, so
   documents and orders under any of those names still count as theirs. */
export const custIdents = (c) => [c, ...((c && Array.isArray(c.alias)) ? c.alias : [])];

export const matchCust = (a, b) => custIdents(a).some(x => custIdents(b).some(y => sameCustomer(x, y)));

/* ------------------------------------------- finding likely duplicates
   What exact matching cannot know: the same person written as "גילמן
   אלכסנדרה" and "אלכסנדרה גילמן", shortened ("אלכסנדרה גיל"), with a typo,
   or as a first name only. These are suggestions for the user to confirm;
   nothing is merged by itself. A first name alone joins a group only when
   every full name it could be belongs to that one group. */
export const HEB_FINAL = { 'ם': 'מ', 'ן': 'נ', 'ץ': 'צ', 'ף': 'פ', 'ך': 'כ' };

export const nameToks = (n) => normName(n).replace(/[םןץףך]/g, ch => HEB_FINAL[ch]).split(' ').filter(Boolean);

/* ------------------------------------------------ reading a customer file */
/* Column names as iCount and most Israeli systems write them, in Hebrew or
   English. The first column that fits wins; the user can change any of it. */
export const COL_GUESS = [
  ['name', /^(שם\s*(ה)?לקוח|שם( מלא)?|לקוח|שם חברה|שם העסק|company|customer|name|full ?name)$/i],
  ['taxId', /(ח\.?\s?פ|ע\.?\s?מ|ת\.?\s?ז|עוסק|מספר זהות|ח"פ|ע"מ|ת"ז|vat|tax ?id|id ?number)/i],
  ['email', /(מייל|דוא"?ל|דואל|e-?mail)/i],
  ['phone', /(נייד|טלפון|סלולרי|phone|mobile|cell)/i],
  ['address', /(כתובת|רחוב|address|street)/i],
  ['city', /(^עיר|ישוב|יישוב|city)/i],
  ['zip', /(מיקוד|zip|postal)/i],
  ['contact', /(איש קשר|contact)/i],
  ['notes', /(הערות|notes|comments)/i],
];

/* ============================================================ duplicates */
/* The same business twice (typically: made on a device before the cloud, and
   again in the cloud, then moved up). Merging keeps one: everything of the
   other is copied into it — incomes, expenses, suppliers, bank lines,
   customers and items (without doubling), documents imported from iCount —
   and the other is removed. Real documents are never moved or deleted: the
   business that has them is the one that stays; two with real documents are
   left for the user to decide. */
export const bookKey = (b) => normName(b.name);

/* =================================================================== ledgers */
/* כרטסת: every movement of one customer, supplier or bookkeeping account,
   with a running balance and an opening balance for the period; and the
   trial balance of all accounts. Customers are read from the documents
   themselves (issued here and imported from iCount), accounts from the same
   double-entry journal that goes into the unified file. */
export const LEDGER_KINDS = [['cust', 'כרטסת לקוח'], ['supp', 'כרטסת ספק'], ['acc', 'כרטסת חשבון'], ['tb', 'מאזן בוחן']];

export const balText = (n) => Math.abs(n) < 0.005 ? '0' : `${fmt(Math.abs(n))} ${n > 0 ? 'חובה' : 'זכות'}`;

/* ============================================================ payment pages */
/* A link the customer pays by card (Z-Credit). The server makes the page,
   and when the charge is confirmed it issues the tax invoice-receipt (or a
   receipt, for an exempt dealer), signs it and e-mails it — see
   netlify/lib/pay.mjs. Here: making the link, sending it, following it. */
export const PAY_STATUS = { open: ['ממתין לתשלום', 'warn'], paid: ['שולם', 'ok'], cancelled: ['בוטל', ''], mismatch: ['סכום שונה · לבדוק', 'bad'] };

export const payText = (book, p) => `שלום ${p.customer?.name || ''},\nקישור לתשלום ל-${book.legalName || book.name} על סך ${fmt(p.total)}:\n${p.link}\nהחשבונית תישלח אליך מיד אחרי התשלום.`;

/* ==================================================================== items */
/* Products and services of a business, to pick in a document or a payment
   page instead of typing. A price is kept as typed, with a flag saying
   whether it includes VAT; a document with the other setting converts it. */
export const ITEM_FIELDS = ['name', 'sku', 'price', 'unit', 'category', 'desc'];

export const ITEM_LABELS = { name: 'שם הפריט', sku: 'מק״ט', price: 'מחיר', unit: 'יחידה', category: 'קטגוריה', desc: 'תיאור נוסף' };

export const ITEM_GUESS = [
  ['name', /^(שם\s*(ה)?(פריט|מוצר|שירות)|תיאור\s*(ה)?(פריט|מוצר)|פריט|מוצר|שירות|שם|תיאור|item( name)?|product( name)?|name|description)$/i],
  ['sku', /(מק"?״?ט|מקט|קוד( ה)?פריט|ברקוד|sku|catalog|item ?code|code)/i],
  ['price', /(מחיר|price|תעריף|סכום)/i],
  ['unit', /^(?!.*\bid\b)(.*(יחידה|יח['׳]? ?מידה|unit).*)$/i],
  ['category', /(קטגוריה|סיווג|קבוצה|category|group)/i],
  ['desc', /(הערות|פירוט|תיאור מורחב|notes|details)/i],
];

export const normItem = (s) => String(s || '').replace(/[\s"״'׳.,·–—-]+/g, ' ').trim().toLowerCase();

export const numOf = (v) => { const n = Number(String(v ?? "").replace(/[₪,\s]/g, "")); return Number.isFinite(n) ? n : 0; };

/* The price of an item in a document whose prices are (or are not) with VAT. */
export const itemPrice = (it, incl, rate) => {
  const p = Number(it?.price) || 0;
  if (!rate || !!it.incl === !!incl) return r2(p);
  return r2(incl ? p * (1 + rate / 100) : p / (1 + rate / 100));
};

/* ============================================================ small screens */
/* On a phone a wide table becomes a stack of cards: each cell shows its
   column's name beside it. The names come from the table's own header, for
   every table, as it is drawn — nothing to maintain screen by screen. */
/* How lists look on a phone, chosen by each person on each device: cards
   (each row a card with its column names), rows (compact lines, no names) or
   table (the real table, scrolled sideways). One choice for every list. */
export const VIEW_KEY = 'tzbooks_view';

export const VIEWS = [['cards', '▦ כרטיסים'], ['rows', '☰ שורות'], ['table', '⊞ טבלה']];

export let viewMode = (() => { const v = lsGet(VIEW_KEY, 'cards'); return VIEWS.some(([k]) => k === v) ? v : 'cards'; })();

export const viewSubs = new Set();

export const applyView = () => { const h = document.documentElement; h.classList.toggle('view-rows', viewMode === 'rows'); h.classList.toggle('view-table', viewMode === 'table'); };

export function setViewMode(v) { viewMode = v; try { lsSet(VIEW_KEY, v); } catch { /* ignore */ } applyView(); labelTables(); viewSubs.forEach(f => f(v)); }

export function useViewMode() {
  const [v, setV] = useState(viewMode);
  useEffect(() => { viewSubs.add(setV); return () => viewSubs.delete(setV); }, []);
  return v;
}

export function usePhone() {
  const q = '(max-width:640px)';
  const [m, setM] = useState(() => typeof matchMedia === 'function' && matchMedia(q).matches);
  useEffect(() => { const mq = matchMedia(q), f = () => setM(mq.matches); mq.addEventListener?.('change', f); return () => mq.removeEventListener?.('change', f); }, []);
  return m;
}

export function ViewSwitch() {
  const v = useViewMode();
  return <div className="view-switch seg" role="group" aria-label="תצוגת רשימות">
    {VIEWS.map(([k, l]) => <button key={k} className={v === k ? 'on' : ''} aria-pressed={v === k} onClick={() => setViewMode(k)}>{l}</button>)}</div>;
}

export function labelTables() {
  if (viewMode !== 'cards') { document.querySelectorAll('table.mg-tbl.has-labels').forEach(t => t.classList.remove('has-labels')); return; }
  document.querySelectorAll('table.mg-tbl').forEach(t => {
    const hs = [...t.querySelectorAll(':scope > thead th')].map(th => th.textContent.trim());
    if (!hs.length) return;
    t.classList.add('has-labels');
    t.querySelectorAll(':scope > tbody > tr, :scope > tfoot > tr').forEach(tr => {
      let i = 0;
      [...tr.children].forEach(td => {
        const span = td.colSpan || 1;
        const lb = span === 1 ? (hs[i] || '') : '';
        if (td.getAttribute('data-label') !== lb) { if (lb) td.setAttribute('data-label', lb); else td.removeAttribute('data-label'); }
        i += span;
      });
    });
  });
}

applyView();

export let labelQueued = false;

new MutationObserver(() => { if (labelQueued) return; labelQueued = true; requestAnimationFrame(() => { labelQueued = false; labelTables(); }); })
  .observe(document.body, { childList: true, subtree: true, characterData: true });

/* ================================================================== mount */
export const style = document.createElement('style');

style.textContent = CSS;

document.head.appendChild(style);

export const fonts = document.createElement('link');

fonts.rel = 'stylesheet';

/* Noto Color Emoji too: Windows 7 has no colour emoji font, and the icons in
   the menus and buttons (🧾, 👥, 💳…) were empty boxes there. Google serves
   only the glyphs a page uses. */
fonts.href = 'https://fonts.googleapis.com/css2?family=Assistant:wght@400;500;600;700;800&family=Frank+Ruhl+Libre:wght@500;700&family=Noto+Color+Emoji&display=swap';

document.head.appendChild(fonts);
