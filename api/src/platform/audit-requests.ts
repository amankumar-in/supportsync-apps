// What the audit trail hears of every request of staff, so that no address has to remember it: a refusal, a search, and a step or an opened page that
// wrote no entry of its own. Entries name the step in the words of the assistant's catalog, which lists every route. Precedent: the event log of Salesforce
// Shield and the access log of Epic, which both keep refusals beside what was done.
import { an } from '../lib/words.js';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { query } from '../db/client.js';
import { across, inAgency, scopeNow } from '../db/scope.js';
import { onlyAsking } from '../lib/ask-first.js';
import { now } from '../lib/clock.js';
import { HttpError, logFailure } from '../lib/errors.js';
import { isUuid } from '../lib/context.js';
import { allActions } from './actions.js';
import { audit } from './audit.js';
import { GUARDRAILS, ruleOf } from './guardrails.js';
import { getObject } from './registry.js';

/** A state of the sign-in or the agency, told by the page itself, and no attempt to reach something. */
const NO_REFUSAL = ['two_step_required', 'passkey_needed', 'session_locked', 'password_expired', 'agency_closed', 'not_in_package', 'read_only', 'suspended', 'reason_required', 'opening_reason', 'identity_needed', 'reference_needed', 'papers_missing'];
/** Asked by the page itself, again and again, about the person's own things. */
export const OWN = /^\/api\/(meta|session|me\/|notifications|client-errors|assistant\/|public\/|portal\/|console\/|auth\/|actions\/(open_audit_log|list_record_openings)$)/;

const recent = new Map<string, number>();
/** The same thing by the same person within this time is one entry: a page that asks twice, a draft that is saved while somebody types. */
function again(key: string, ms: number): boolean {
  const at = now().getTime(); const last = recent.get(key);
  if (recent.size > 20_000) for (const [k, t] of recent) if (t < at - 600_000) recent.delete(k);
  if (last !== undefined && at - last < ms && at >= last) return true;
  recent.set(key, at); return false;
}

let titles: Map<string, { title: string; effect: string }> | null = null;
async function stepOf(request: FastifyRequest): Promise<{ title: string; effect: string } | null> {
  const path = request.routeOptions.url ?? ''; const params = (request.params ?? {}) as Record<string, string>;
  if (path === '/api/actions/:name') { const a = allActions().find((x) => x.name === params.name); return a ? { title: a.title, effect: a.effect } : null; }
  if (!titles) { await import('../modules/assistant/catalog/index.js'); const { routeActions } = await import('../modules/assistant/catalog.js'); titles = new Map(routeActions.map((r) => [`${r.method} ${r.path}`, { title: r.title, effect: r.effect }])); }
  const known = titles.get(`${request.method} ${path}`); if (known) return known;
  const type = path.startsWith('/api/o/') ? getObject(params.object ?? '') : undefined; if (!type) return request.method === 'GET' ? null : { title: 'Another step in the app', effect: 'draft' };
  if (/\/(query|lookup|aggregate|count|ids)$/.test(path)) return { title: `Search ${type.plural.toLowerCase()}`, effect: 'read' };
  return request.method === 'GET' ? { title: `Open ${an(type.label.toLowerCase())}`, effect: 'read' } : { title: `Work with ${type.plural.toLowerCase()}`, effect: 'draft' };
}

/** The record an address is about, as far as the address says it. */
function aboutOf(request: FastifyRequest): { object: string | null; recordId: string | null } {
  const params = (request.params ?? {}) as Record<string, string>; const path = request.routeOptions.url ?? '';
  const body = request.body && typeof request.body === 'object' ? (request.body as Record<string, unknown>) : {}; const q = (request.query ?? {}) as Record<string, unknown>;
  if (isUuid(params.id)) {
    const before = /\/([a-z-]+)\/:id\b/.exec(path)?.[1]?.replace(/-/g, '_') ?? ''; const one = before.replace(/ies$/, 'y').replace(/s$/, '');
    return { object: params.object && getObject(params.object) ? params.object : getObject(one) ? one : getObject(before) ? before : null, recordId: params.id };
  }
  for (const v of [params.memberId, params.member_id, q.member_id, q.memberId, body.member_id]) if (isUuid(v)) return { object: 'member', recordId: v };
  const other = Object.values(params).find(isUuid); return { object: null, recordId: other ?? null };
}
const by = (request: FastifyRequest) => ({ ...(request.staff!.support ? { reason: `Support access ${request.staff!.support}` } : {}), userId: request.staff!.userId, userName: request.staff!.userName, ip: request.ip, userAgent: String(request.headers['user-agent'] ?? '').slice(0, 300) });

/** A refusal is kept whoever refused: the role, the caseload, another agency's ID, access hours. To the person it reads like every other "not found". */
export async function noteRefusal(request: FastifyRequest, error: HttpError): Promise<void> {
  if (onlyAsking()) return; // the assistant asked, nobody tried
  const who = request.staff; const rule = ruleOf(error); if (rule && who?.agencyId) return inAgency(who.agencyId, () => audit({ agencyId: who.agencyId, ...by(request), action: 'refused', object: 'protected_rule', recordId: rule, recordLabel: GUARDRAILS[rule].name, summary: `Refused by a protected rule: ${GUARDRAILS[rule].name}` }));
  const out = request.outsider;
  // On the member website and a partner's page: who, where, and the record the address names. A code or proof asked for again is no refusal.
  if (out && !who?.agencyId && [403, 404].includes(error.statusCode) && !NO_REFUSAL.includes(error.code) && !/^prove_again/.test(error.code)) {
    const about = aboutOf(request); if ((error.statusCode === 404 && !about.recordId) || again(`refused ${out.id} ${error.code} ${request.method} ${request.url}`, 60_000)) return;
    return inAgency(out.agencyId, () => audit({ agencyId: out.agencyId, userId: request.staff ? out.id : null, userName: out.name, ip: request.ip, userAgent: String(request.headers['user-agent'] ?? '').slice(0, 300), action: 'refused', ...about, summary: `Refused on the ${out.kind}${error.statusCode === 404 ? ' (not found, or not open to this person)' : ''}` }));
  }
  if (!who || ![403, 404].includes(error.statusCode) || NO_REFUSAL.includes(error.code) || scopeNow()?.trace?.refused) return;
  const about = aboutOf(request); if (error.statusCode === 404 && !about.recordId) return;
  if (again(`refused ${who.userId} ${error.code} ${request.method} ${request.url}`, 60_000)) return;
  const step = await stepOf(request); const summary = `Refused: ${step?.title ?? 'a request'}${error.statusCode === 404 ? ' (not found, or not open to this person)' : ''}`;
  if (who.agencyId) return inAgency(who.agencyId, () => audit({ agencyId: who.agencyId, ...by(request), action: 'refused', ...about, summary }));
  // Somebody named an agency they do not work for. The entry belongs to no agency: that one's staff do not know the person.
  return across('audit-log', () => audit({ agencyId: null, ...by(request), action: 'refused', object: 'agency', recordId: isUuid(request.headers['x-agency-id']) ? String(request.headers['x-agency-id']) : null, summary: 'Refused: an agency this person does not work for' }));
}

/** What was read of a restricted case beyond the record itself: a list, a tab, a search. One entry for the same thing within ten minutes, and only an entry that was written counts. */
async function noteOpened(request: FastifyRequest, opened: string, title: string): Promise<void> {
  const about = aboutOf(request); const key = `opened ${request.staff!.userId} ${request.method} ${request.routeOptions.url} ${JSON.stringify(request.params ?? {})} ${opened}`; if (again(key, 600_000)) return;
  try {
    const [member] = await query<{ id: string }>(`select id from o_member where agency_id = $1 and id = $2`, [request.staff!.agencyId, opened]);
    await audit({ agencyId: request.staff!.agencyId, ...by(request), action: 'view', ...(about.object && about.recordId ? about : { object: member ? 'member' : null, recordId: opened }), summary: title, restricted: true });
  } catch (e) { recent.delete(key); throw e; }
}

async function noteStep(request: FastifyRequest): Promise<void> {
  const who = request.staff!; const found = await stepOf(request); const about = aboutOf(request);
  // Of SupportSync's own staff and of an outside auditor the agency reads every page, list and search, each time.
  if (who.support || who.auditor) return audit({ agencyId: who.agencyId, ...by(request), action: 'view', ...about, object: about.object ?? (request.params as Record<string, string>)?.object ?? null, summary: found?.title ?? 'Opened a page' });
  const step = found; if (!step) return;
  const body = request.body && typeof request.body === 'object' ? (request.body as Record<string, unknown>) : {}; const q = (request.query ?? {}) as Record<string, unknown>;
  const typed = [body.q, body.search, q.q, q.search].find((v) => typeof v === 'string' && v.trim().length > 1);
  const same = `${who.userId} ${request.method} ${request.routeOptions.url} ${JSON.stringify(request.params ?? {})} ${about.recordId ?? ''}`;
  // What was typed can be a name, so the entry says only that somebody searched, and where.
  if (typed !== undefined && step.effect === 'read') { if (!again(`search ${same}`, 60_000)) await audit({ agencyId: who.agencyId, ...by(request), action: 'search', object: (request.params as Record<string, string>)?.object ?? null, summary: step.title }); return; }
  // A compliance register, its list, its totals and its reports: opening one is an entry of its own (COMP-011).
  if (step.effect === 'read' && !about.recordId) {
    const type = getObject((request.params as Record<string, string>)?.object ?? ''); const register = type?.group === 'compliance' && !type.everyoneViews ? type.key : /^\/api\/compliance\/(items|reports|breach-log|safety)/.test(request.routeOptions.url ?? '') ? 'compliance' : null;
    if (register && !again(`register ${who.userId} ${register} ${type ? '' : request.routeOptions.url}`, 600_000)) await audit({ agencyId: who.agencyId, ...by(request), action: 'view', object: type?.key ?? null, summary: type ? `Opened the list of ${type.plural.toLowerCase()}` : step.title });
    return;
  }
  if (step.effect === 'read') { if (about.recordId && !again(`view ${same}`, 600_000)) await audit({ agencyId: who.agencyId, ...by(request), action: 'view', ...about, summary: step.title }); return; }
  if (step.effect === 'final' || !again(`step ${same}`, 600_000)) await audit({ agencyId: who.agencyId, ...by(request), action: 'step', ...about, summary: step.title });
}

export function registerAuditOfRequests(app: FastifyInstance, scopeOf: (request: FastifyRequest) => { trace?: { audited: boolean }; tags?: string } | undefined): void {
  // A read that opened restricted records, and every read of SupportSync's staff or an outside auditor, is written before its answer leaves. What cannot be written is not shown.
  app.addHook('onSend', async (request, reply, payload) => {
    const scope = scopeOf(request); const who = request.staff; const opened = scope?.tags && scope.tags !== '*' ? scope.tags.split(';')[0]!.split(':')[0]! : null;
    if (reply.statusCode >= 400 || !who?.agencyId || scope?.trace?.audited || (OWN.test(request.url.split('?')[0]!) && !who.support) || /^\/api\/(meta|session|notifications|client-errors)/.test(request.url) || (!opened && !who.support && !who.auditor)) return payload;
    const step = await stepOf(request); if (step && step.effect !== 'read') return payload;
    try { await inAgency(who.agencyId, () => (who.support || who.auditor || !opened ? noteStep(request) : noteOpened(request, opened, step?.title ?? 'Opened a page'))); if (scope?.trace) scope.trace.audited = true; return payload; } catch (e) {
      logFailure('A restricted record was not shown, because the audit trail could not be written')(e);
      reply.code(503).header('content-type', 'application/json; charset=utf-8').removeHeader('content-disposition'); reply.removeHeader('content-length');
      return JSON.stringify({ code: 'not_recorded', message: 'This could not be opened, because the audit log is not available. Try again in a minute.' });
    }
  });
  app.addHook('onResponse', async (request, reply) => {
    if (onlyAsking() || reply.statusCode >= 400 || !request.staff?.agencyId || (OWN.test(request.url.split('?')[0]!) && !(request.staff.support && !/^\/api\/(meta|session|notifications|client-errors)/.test(request.url))) || scopeOf(request)?.trace?.audited) return;
    await inAgency(request.staff.agencyId, () => noteStep(request)).catch(logFailure('A step could not be written to the audit trail'));
  });
}
