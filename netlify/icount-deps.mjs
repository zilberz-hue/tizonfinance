/* What the nightly iCount pull reads and writes on the real server: the
   books' own database (service account), the iCount key kept in the server's
   secrets (never in the database), and iCount itself, read only. */
import { saJson, secrets, icountDocs } from './functions/books-mail.mjs';

let fsCache = null;
async function firestore() {
  if (fsCache) return fsCache;
  const sa = await saJson();
  if (!sa) throw new Error('no-service-account');
  const { initializeApp, cert, getApps } = await import('firebase-admin/app');
  const { getFirestore } = await import('firebase-admin/firestore');
  const app = getApps().find(a => a.name === 'books') || initializeApp({ credential: cert(sa), projectId: sa.project_id }, 'books');
  fsCache = getFirestore(app);
  return fsCache;
}

export function realIcountDeps() {
  return {
    async books() { const fs = await firestore(); return (await fs.collection('books').get()).docs.map(d => ({ ...d.data(), id: d.id })); },
    async linked(book) { const t = await secrets().get('icount:' + book.id, { type: 'json' }).catch(() => null); return t?.token || null; },
    pull: (token, from, to) => icountDocs(token, from, to),
    /* Ids already here: every chunk of the packed history, and imported documents still kept one per record. */
    async haveIds(book) {
      const fs = await firestore(), ids = new Set();
      (await fs.collection(`books/${book.id}/archive`).get()).docs.forEach(c => {
        const x = c.data(); if (x.kind !== 'documents') return;
        try { JSON.parse(x.data || '[]').forEach(d => ids.add(d.id)); } catch { /* a damaged chunk is skipped, as in the app */ }
      });
      (await fs.collection(`books/${book.id}/documents`).select().get()).docs.forEach(d => ids.add(d.id));
      return ids;
    },
    async addChunks(book, chunks, gen) {
      const fs = await firestore(), at = new Date().toISOString();
      for (let i = 0; i < chunks.length; i++)
        await fs.doc(`books/${book.id}/archive/docs_${gen}_${String(i).padStart(3, '0')}`).set({ kind: 'documents', n: chunks[i].n, data: chunks[i].data, gen, updatedAt: at, by: 'nightly' });
    },
    async patchBook(book, f) { const fs = await firestore(); return fs.doc(`books/${book.id}`).set(f, { merge: true }); },
    async wasDone(k) { const fs = await firestore(); return (await fs.doc(`collectRuns/${k.replace(/[^\w-]/g, '_')}`).get()).exists; },
    async markDone(k) { const fs = await firestore(); return fs.doc(`collectRuns/${k.replace(/[^\w-]/g, '_')}`).set({ at: new Date().toISOString() }); },
  };
}
