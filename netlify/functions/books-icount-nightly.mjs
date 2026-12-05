/* Tizon Finance · iCount, every evening at 23:00 Israel time: new documents
   of each linked business come in by themselves, even when the app is closed
   (netlify/icount-core.mjs). Israel is UTC+2 in winter and UTC+3 in summer,
   so the schedule fires at 20:02 and 21:02 UTC and the run itself keeps only
   the one that is 23:00 in Israel; a record per day and business makes sure
   each runs once. */
import { runIcountNightly } from '../icount-core.mjs';
import { realIcountDeps } from '../icount-deps.mjs';

export default async () => {
  try {
    const r = await runIcountNightly(new Date(), realIcountDeps());
    console.log('icount-nightly', JSON.stringify(r));
    return new Response(JSON.stringify({ ok: true, ...r }));
  } catch (e) { console.error('icount-nightly', e); return new Response('error', { status: 500 }); }
};

export const config = { schedule: '2 20,21 * * *' };
