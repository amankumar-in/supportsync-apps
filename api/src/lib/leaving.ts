// A release starts the new server beside the old one, and the old one is asked to leave once the new one is healthy. Until the host has sent
// everybody to the new server, requests still arrive here: so this server goes on answering for a few seconds, says at /health that it is leaving,
// lets what it began finish, and only then stops. What still meets no server is asked again by the browser (web/src/lib/once.ts). NFR-154, NFR-234.
import { pause as wait, stopJobs } from './jobs.js';

let on = false;
export const leaving = () => on;

/** Together well under the 30 seconds after which the host ends a server by force. */
export async function leave(close: () => Promise<unknown>, end: () => Promise<unknown>, times = { answer: 6_000, finish: 16_000 }): Promise<void> {
  if (on) return; on = true; const jobs = stopJobs(); await wait(times.answer);
  // Live connections stay open for hours: whoever holds one connects to the new server by themselves.
  await Promise.race([Promise.all([close(), jobs]), wait(times.finish)]); await Promise.race([end(), wait(2_000)]);
}
