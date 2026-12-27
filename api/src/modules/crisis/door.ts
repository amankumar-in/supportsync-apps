// Everything a member or a visitor sends from a page: the member website and the pages without a sign-in. Each text in it is checked before the answer leaves, whatever the page is for, so that a new page is covered from its first day.
// When the words may mean danger, the answer says so in a header and the page shows at once how to get help (web ui/SupportNow.tsx), also when the request itself was refused.
// Messages and forms are handed over by the code that keeps them (`heard`), with the conversation or the form to open; the rest is read here.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { inAgency, scopeNow, type Scope } from '../../db/scope.js';
import { logFailure } from '../../lib/errors.js';
import { foundIn, heard, heardTyping, wasHeard, type Heard } from './crisis.js';
import { loadAgency } from '../workflow/store.js';
import { ownLine } from './help.js';
import { dangerIn, type Danger } from './words.js';

/** Organizations, devices and our own website write about other things, or not as a member. */
const DOOR = /^\/api\/(portal|public)\/(?!partner\/|website\/|scans|ops\/|offline\/|shared-record\/|status)/;
/** What is no sentence of the person: who and where they are, and what a page needs to work. */
const NOT_WORDS = /(^|_)(address|street|city|email|phone|name|code|token|url|link|password|signature|signed|image|picture|photo|file|files|uploads|challenge|referrer|campaign|website|time_zone|language|sha256|key|id|ids|cin|day|date|start|end)$|_url$|_id$/i;

export function textsIn(body: unknown, key = '', out: string[] = []): string[] {
  if (out.length > 300) return out;
  if (typeof body === 'string') { if (!NOT_WORDS.test(key) && body.length < 20_000 && /\p{L}{2}/u.test(body)) out.push(body); }
  else if (Array.isArray(body)) for (const v of body) textsIn(v, key, out);
  else if (body && typeof body === 'object') for (const [k, v] of Object.entries(body)) if (!NOT_WORDS.test(k)) textsIn(v, k, out);
  return out;
}
const field = (body: unknown, ...keys: string[]) => { const b = (body && typeof body === 'object' ? { ...(body as Record<string, unknown>), ...((body as { who?: object }).who ?? {}) } : {}) as Record<string, unknown>; const v = keys.map((k) => b[k]).find((x) => typeof x === 'string' && x.trim()); return typeof v === 'string' ? v.trim().slice(0, 200) : null; };

const writers = new WeakMap<object, Heard>();
/** Who wrote on this page and where staff read it, told by the code that keeps the entry. */
export function wroteHere(h: Heard): void { const trace = scopeNow()?.trace; if (trace) writers.set(trace, h); }

export function registerDoor(app: FastifyInstance, scopeOf: (request: FastifyRequest) => Scope | undefined): void {
  app.addHook('onSend', async (request, reply) => {
    if (!['POST', 'PUT', 'PATCH'].includes(request.method) || !DOOR.test(request.url) || !request.body) return;
    const scope = scopeOf(request); const agencyId = scope?.agency ?? null; const texts = textsIn(request.body); let kind: Danger | null = foundIn(scope) ?? texts.map((t) => dangerIn(t)).find((f) => f && !f.unsure)?.kind ?? null;
    if (agencyId && texts.length && !wasHeard(scope)) {
      const b = request.body; const known = scope?.trace ? writers.get(scope.trace) : undefined; const portal = request.url.startsWith('/api/portal/');
      const h: Heard = known ?? (portal ? await writerOf(request) : null) ?? { name: [field(b, 'first_name'), field(b, 'last_name')].filter(Boolean).join(' ') || field(b, 'name', 'full_name'), phone: field(b, 'phone'), email: field(b, 'email'), where: 'A page of your website' };
      // Reading for meaning needs a sentence that was really sent. The words count also in a request that was refused.
      const sentences = reply.statusCode < 400 ? texts.filter((t) => t.trim().split(/\s+/).length > 3 || dangerIn(t)) : [];
      await inAgency(agencyId, async () => { kind = (await heardTyping(agencyId, h, ...texts)) ?? kind; if (!kind && sentences.length && !h.closed) await heard(agencyId, h, ...sentences); }).catch(logFailure('Safety check of a page'));
    }
    if (!kind) return;
    reply.header('x-support-now', agencyId ? 'told' : 'yes'); const agency = agencyId ? await loadAgency(agencyId).catch(() => null) : null; const line = agency ? ownLine(agency) : null; if (line) reply.header('x-support-line', line);
  });
}
async function writerOf(request: FastifyRequest): Promise<Heard | null> {
  const { viewOn } = await import('../portal/service.js'); const v = viewOn(request); if (!v || v.preview) return null;
  return { memberId: v.member.id, name: v.self ? null : v.actorName, where: 'Member website', link: { open: 'Open the member’s record', to: `/o/member/${v.member.id}` } };
}
