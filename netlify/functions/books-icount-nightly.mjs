/* Tizon Finance · iCount, at the times the owner set (up to two a day, in
   the iCount settings; 21:30 when none was set): new documents of each linked
   business come in by themselves, even when the app is closed
   (netlify/icount-core.mjs). The run comes every 15 minutes and pulls only a
   business whose time has come; a record per day, time and business makes
   sure each time runs once. */
import { runIcountNightly } from '../icount-core.mjs';
import { realIcountDeps } from '../icount-deps.mjs';

export default async () => {
  try {
    const r = await runIcountNightly(new Date(), realIcountDeps());
    console.log('icount-nightly', JSON.stringify(r));
    return new Response(JSON.stringify({ ok: true, ...r }));
  } catch (e) { console.error('icount-nightly', e); return new Response('error', { status: 500 }); }
};

export const config = { schedule: '1,16,31,46 * * * *' };
