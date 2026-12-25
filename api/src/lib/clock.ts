/**
 * The app's clock. The server's own clock can be wrong (the Coolify VM's runs 5½ hours fast
 * because its hardware clock is set to India time and it cannot reach its time servers).
 * We measure the offset against Cloudflare's time over HTTPS at start-up and every hour, and
 * use the corrected time for everything we store or compare. Times are stored in UTC and the
 * When the server clock is right, the offset is 0 and nothing changes.
 */
import { sql } from 'drizzle-orm';

let offsetMs = 0;
let lastSync: Date | null = null;

/** Current time, corrected for the server clock offset. */
export const now = () => new Date(Date.now() + offsetMs);
export const nowMs = () => Date.now() + offsetMs;

/** What already happened cannot lie ahead. A few minutes are allowed for a device whose clock runs fast. */
export const isAhead = (moment: Date | string) => new Date(moment).getTime() > nowMs() + 5 * 60_000;

/** The corrected current time as a SQL value, for comparisons inside queries (instead of now()). */
export const sqlNow = () => sql`${now().toISOString()}::timestamptz`;


export const clockStatus = () => ({ offsetMs, lastSync });

/** Measures the offset from Cloudflare's trace endpoint (ts=<unix seconds>). Ignores offsets under 30 s. */
export async function syncClock(fetchImpl: typeof fetch = fetch): Promise<number> {
  const sent = Date.now();
  const res = await fetchImpl('https://www.cloudflare.com/cdn-cgi/trace', { signal: AbortSignal.timeout(5000) });
  const text = await res.text();
  const received = Date.now();
  const ts = /(?:^|\n)ts=(\d+(?:\.\d+)?)/.exec(text)?.[1];
  if (!ts) throw new Error('No time in Cloudflare trace');
  const serverMid = sent + (received - sent) / 2;
  const measured = Math.round(Number(ts) * 1000 - serverMid);
  offsetMs = Math.abs(measured) < 30_000 ? 0 : measured;
  lastSync = now();
  return offsetMs;
}

/** Keeps the offset fresh. Errors are logged and the last known offset is kept. */
export function startClockSync(log: { info: (o: object, m: string) => void; warn: (o: object, m: string) => void }) {
  const run = () =>
    syncClock().then(
      (o) => log.info({ offsetMs: o }, 'Clock offset measured'),
      (e: unknown) => log.warn({ err: String(e) }, 'Clock sync failed; keeping last offset'),
    );
  void run();
  const timer = setInterval(run, 60 * 60 * 1000);
  timer.unref();
}

/** For tests. */
export const setClockOffset = (ms: number) => {
  offsetMs = ms;
};
