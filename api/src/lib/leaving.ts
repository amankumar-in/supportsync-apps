// Where a release starts the new server beside the old one, the old one is asked to leave once the new one is healthy. Until the host has sent
// everybody to the new server, requests still arrive here: so this server goes on answering for a few seconds, says at /health that it is leaving,
// lets what it began finish, and only then stops. What still meets no server is asked again by the browser (web/src/lib/once.ts). NFR-154, NFR-234.
// Render keeps files on a disk that only one server can hold: there the old one has to be gone before the new one starts, so it stays only as long as work is running.
import { finished, pause as wait, stopJobs } from './jobs.js';

let on = false;
export const leaving = () => on;

/**
 * The start command on the host runs this server under a shell, which ends on the request to leave and does not pass it on (render.yaml). The
 * server then hears of it only as a new parent. Without this it went on until the host ended it by force, and nobody could work meanwhile.
 */
export function watchStartScript(gone: () => void, parent = () => process.ppid): void {
  const first = parent(); const watch = setInterval(() => { if (parent() !== first) { clearInterval(watch); gone(); } }, 500); watch.unref();
}

/** Closes the server. A connection that falls idle after its last answer would hold this open for as long as the host's proxy keeps it, so each is ended as it falls idle. */
export async function closeServer(app: { close(): PromiseLike<unknown>; server: { closeIdleConnections(): void } }): Promise<void> {
  const tidy = setInterval(() => app.server.closeIdleConnections(), 200);
  try { await app.close(); } finally { clearInterval(tidy); }
}

/** Together under the 30 seconds after which the host ends a server by force. Nothing is waited for longer than the work takes, and on Render, where nobody can work meanwhile, never longer than 8 seconds. */
export async function leave(close: () => Promise<unknown>, end: () => Promise<unknown>, times = process.env.RENDER ? { answer: 0, finish: 8_000 } : { answer: 6_000, finish: 16_000 }): Promise<void> {
  if (on) return; on = true; const jobs = stopJobs(); await wait(times.answer);
  // Live connections stay open for hours: whoever holds one connects to the new server by themselves.
  await Promise.race([Promise.all([close(), jobs]).then(finished), wait(times.finish)]); await Promise.race([end(), wait(2_000)]);
}
