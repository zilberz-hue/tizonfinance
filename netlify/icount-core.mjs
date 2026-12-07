/* Tizon Finance · iCount documents, shared by the app and the nightly pull
   (netlify/functions/books-icount-nightly.mjs), so a document pulled at night
   is byte for byte the document the app would have pulled itself.

   The automatic pull: at the times the owner set (up to two a day, in the
   iCount settings; 21:30 when none was set), for each business linked to
   iCount (unless its owner turned the automatic pull off), the
   documents of the last days are read from iCount and the new ones are added
   to the packed history (books/{id}/archive) as a chunk of their own. Nothing
   in iCount changes; nothing already here is rewritten. The app merges every
   chunk by document id, and compacts them the next time it saves the pack. */

const clean = (o) => JSON.parse(JSON.stringify(o));

/* Names of document types, for the reference line of a document based on another. */
export const IC_LABELS = { 320: 'חשבונית מס קבלה', 305: 'חשבונית מס', 400: 'קבלה', 330: 'חשבונית זיכוי', 300: 'חשבון עסקה',
  Q: 'הצעת מחיר', 100: 'הזמנה', 200: 'תעודת משלוח', 500: 'הזמנת רכש', 420: 'הפקדת בנק' };

/* A parsed document as one of ours, marked as history from elsewhere. */
export function importedDocCore(h, source, labelOf = (t) => IC_LABELS[t]) {
  const n = /^\d+$/.test(h.num) ? Number(h.num) : h.num;
  const net = Math.abs(h.net), vat = Math.abs(h.vat), total = Math.abs(h.total);
  return clean({
    id: `ic_${h.type}_${String(h.num).replace(/[^\w-]/g, '_')}`, type: h.type, series: 'import', source, number: n,
    date: h.date, customer: h.customer, lines: h.lines, incl: false,
    vatRate: h.lineVat || (net ? Math.round(vat / net * 100) : 0),
    net: net || (total - vat), vat, total, withholding: Math.abs(h.withholding) || 0, payments: h.payments,
    cancelled: h.cancelled, baseRef: h.base ? `${h.base.type}|${h.base.num}` : '',
    refTitle: h.base ? `${labelOf(h.base.type) || h.base.type} ${h.base.num}` : '',
    printCount: 1, createdAt: new Date().toISOString(), importedAt: new Date().toISOString(),
  });
}

/* A document from iCount's connection, exactly as the app's own pull makes it. */
export const icountApiDoc = (h, labelOf) => clean({ ...importedDocCore(h, 'icount-api', labelOf), icountPdf: h.pdf || '' });

const ARCH_BYTES = 600 * 1024;
const utf8Len = (s) => new TextEncoder().encode(s).length;

/* Chunks of at most ARCH_BYTES each, the same shape the app writes. */
export function packChunks(docs) {
  const list = [...docs].sort((a, b) => (a.date || '').localeCompare(b.date || '') || String(a.id).localeCompare(String(b.id)));
  const chunks = []; let cur = [], size = 2;
  for (const d of list) {
    const j = JSON.stringify(d), n = utf8Len(j) + 1;
    if (cur.length && size + n > ARCH_BYTES) { chunks.push(cur); cur = []; size = 2; }
    cur.push(j); size += n;
  }
  if (cur.length) chunks.push(cur);
  return chunks.map(c => ({ n: c.length, data: '[' + c.join(',') + ']' }));
}

export const ilNow = (now = new Date()) => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jerusalem', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(now).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour), minute: Number(p.minute) };
};
const addDays = (iso, n) => new Date(Date.parse(iso + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10);

/* The times a business is pulled at: "HH:MM", at most two, 21:30 when none was set. */
export const DEFAULT_TIMES = ['21:30'];
export const pullTimes = (book) => { const t = (Array.isArray(book?.icountTimes) ? book.icountTimes : []).map(x => String(x || '').trim()).filter(x => /^([01]\d|2[0-3]):[0-5]\d$/.test(x));
  return t.length ? [...new Set(t)].slice(0, 2).sort() : DEFAULT_TIMES; };
const mins = (hm) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));
/* The run comes every 15 minutes; a time is due from its minute until 45 minutes after it (a late run still catches it). */
export const WINDOW = 45;
export const NIGHT_DAYS = 7;

/* One pass. deps: books(), linked(book) -> token|null, pull(token, from, to) -> { docs },
   haveIds(book) -> Set of document ids already here, addChunks(book, chunks, gen),
   patchBook(book, fields), wasDone(key), markDone(key).
   opts.force runs outside the hour (a manual run). */
export async function runIcountNightly(now, deps, opts = {}) {
  const t = ilNow(now), nowM = t.hour * 60 + t.minute;
  const out = [];
  const books = (await deps.books()).filter(b => !b.deleted && !b.mergedInto && b.icountNightly !== false && (!opts.book || b.id === opts.book));
  for (const book of books) {
    const slot = opts.force ? 'now' : pullTimes(book).find(x => nowM >= mins(x) && nowM < mins(x) + WINDOW);
    if (!slot) continue;
    const key = `icount-${t.date}-${slot.replace(':', '')}-${book.id}`;
    if (!opts.force && await deps.wasDone(key)) { out.push({ book: book.id, slot, done: 'already' }); continue; }
    const token = await deps.linked(book).catch(() => null);
    if (!token) continue;
    const at = now.toISOString();
    try {
      const from = addDays(t.date, -NIGHT_DAYS), to = addDays(t.date, 1);
      const r = await deps.pull(token, from, to);
      const docs = (r.docs || []).map(h => icountApiDoc(h));
      const have = await deps.haveIds(book);
      const fresh = [...new Map(docs.filter(d => !have.has(d.id)).map(d => [d.id, d])).values()];
      if (fresh.length) await deps.addChunks(book, packChunks(fresh), 'n' + t.date.replace(/-/g, '') + Date.now().toString(36));
      await deps.patchBook(book, { icountNight: { at, slot, n: fresh.length, seen: docs.length, from, to, ids: fresh.map(d => d.id).slice(0, 400), err: '' }, icountSyncAt: at, icountErr: '' });
      out.push({ book: book.id, slot, n: fresh.length, seen: docs.length });
    } catch (e) {
      const m = String(e?.message || e).slice(0, 300);
      await deps.patchBook(book, { icountNight: { at, n: 0, err: m }, icountErr: 'המשיכה הלילית מ-iCount נכשלה · ' + m, icountErrAt: at }).catch(() => {});
      out.push({ book: book.id, err: m });
    }
    if (!opts.force) await deps.markDone(key);
  }
  return { date: t.date, books: out };
}
