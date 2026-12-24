// Read-only mode (PLAT-146): the switch in the console stops every change at once, for one agency or for all, while everybody can still look up, print and
// export. It is for the hours in which nobody knows yet whether what is saved now will be kept: a fault in the database, or the check after a backup was
// brought back. Precedents: the read-only copy of a chart during downtime (ONC SAFER guide "Contingency Planning"), Salesforce's read-only mode in maintenance.
import type { FastifyRequest } from 'fastify';
import { HttpError } from '../../lib/errors.js';
import { onlyAsks } from '../../platform/actions.js';
import { switchedOff } from './switches.js';

/** Signing in and out, one's own notices, what other systems deliver, the console and the status page stay open. */
const OPEN = /^\/api\/(auth|session|status|console|messaging\/webhooks|client-errors|notifications|me\/|help|public\/(ops|accessibility|sign-in-face))(\/|\b)/;
/** A video visit that is under way goes on, and opening a conversation marks it as read: neither is worth an error. */
const GOES_ON = /^\/api\/(visits\/(for-event|:id\/(seat|fallback|lock|modality))|public\/visit\/:room\/join|portal\/appointments\/:id\/visit|messaging\/threads\/:id\/(read|presence)|portal\/messages\/(read|unlock))$/;
/** Questions that are sent as a POST: lists, look-ups, previews, files that are made to be read, and proving who somebody is. */
const ASKS = /\/(query|aggregate|lookup|count|search|preview|options|run-widget|directions|recognize|parse|identity|prove|code|open|face)$|^\/api\/(o\/:object|audit|reports|reports\/:id|dashboards\/:id|reports\/ecm-summary)\/(export|run)$|^\/api\/(compliance\/downtime-kit|documents\/verify)$/;
/** Seeing what a person must see in an emergency, and printing, leave an entry and change nothing else. */
const SEEING = new Set(['open_restricted_records', 'close_restricted_records', 'start_emergency_access', 'end_emergency_access']);

let reads: Set<string> | null = null;
export async function looksOnly(request: Pick<FastifyRequest, 'method' | 'routeOptions' | 'params'>): Promise<boolean> {
  if (request.method === 'GET' || request.method === 'HEAD' || request.method === 'OPTIONS') return true; const route = request.routeOptions.url ?? ''; if (!route.startsWith('/api/') || OPEN.test(route) || GOES_ON.test(route)) return true; if (request.method !== 'POST') return false;
  if (route === '/api/actions/:name') { const name = String((request.params as { name?: string }).name ?? ''); return onlyAsks(name) || SEEING.has(name) || /^record_(\w+_)?print$/.test(name); }
  if (ASKS.test(route)) return true;
  if (!reads) { await import('../assistant/catalog/index.js'); const { routeActions } = await import('../assistant/catalog.js'); reads = new Set(routeActions.filter((r) => r.effect === 'read').map((r) => `${r.method} ${r.path}`)); }
  return reads.has(`${request.method} ${route}`);
}
export const READ_ONLY_MEMBER = 'Nothing can be sent or changed here right now. You can still read everything. Please call us if it cannot wait.';
/** Asked for every request, once for everybody and once when its agency is known. */
export async function refuseWhileReadOnly(request: FastifyRequest, agencyId: string | null): Promise<void> {
  const off = await switchedOff('read_only', agencyId); if (!off || await looksOnly(request)) return;
  if (/^\/api\/(portal|public)\b/.test(request.url)) throw new HttpError(403, 'read_only', READ_ONLY_MEMBER);
  throw new HttpError(403, 'switched_off', `${off.message}. You can look up, print and export, but not save.`);
}
