// Support access: SupportSync staff see an agency's records only after that agency approved it, for a named reason and part of the records, for at most four hours, and only to read.
// The Operator then uses the agency's own screens with a role that can view and nothing else (`supportCtx`, asked by `requireMember`). Every page and record goes into the agency's
// own audit trail with the number of the access. Precedents: Microsoft Customer Lockbox, Salesforce "Grant login access", Epic Break-the-Glass.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { countryOf } from '../../auth/events.js';
import { fromUs } from '../../auth/devices.js';
import { query, queryAs } from '../../db/client.js';
import { across, inAgency, operatorWork } from '../../db/scope.js';
import { DEFAULT_ZONE, addDays, agencyToday, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { AgencyRow, Ctx, SessionUser } from '../../lib/context.js';
import { conflict, forbidden, HttpError, logFailure, notFound } from '../../lib/errors.js';
import { allActions, defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { registerDdl } from '../../platform/ddl.js';
import { allObjects } from '../../platform/registry.js';
import { SENSITIVE_TAGS, TAG_KEYS, type SensitiveTag } from '../../platform/sensitive.js';
import { closeTask, createTask, notify } from '../clinical/common.js';
import { officerFor } from '../compliance/settings.js';
import { proofWays, prove } from '../portal/step-up.js';
import { systemCtx } from '../workflow/store.js';
import { assertAgencyScope, consoleAudit, requireOperator, type Operator } from './access.js';
import { every, type Job } from '../../lib/jobs.js';

registerDdl(
  `create table if not exists pc_support_access (
     id uuid primary key default gen_random_uuid(), number bigserial, agency_id uuid not null references agency(id) on delete cascade, operator_id text not null, operator_name text not null,
     scope text not null, program_id uuid, member_numbers text[] not null default '{}', tags text[] not null default '{}', reason text not null, reference text not null, minutes integer not null, renews_id uuid,
     requested_at timestamptz not null, decided_at timestamptz, decided_by text, decided_by_name text, approved boolean, decision_note text, tags_approved_by text,
     session_id text, member_ids uuid[], opened_at timestamptz, expires_at timestamptz, ended_at timestamptz, ended_by_name text, told_at timestamptz,
     reviewed_at timestamptz, reviewed_by text, reviewed_by_name text, outcome text, review_note text)`,
  `create index if not exists pc_support_access_open on pc_support_access (operator_id, agency_id) where opened_at is not null and ended_at is null`,
  `create index if not exists pc_support_access_agency on pc_support_access (agency_id, requested_at desc)`,
  `alter table pc_support_access add column if not exists purpose text not null default 'look'`,
  // What is on record about an Operator before they may work with a real agency (PLAT-197).
  `alter table pc_operator add column if not exists trained_on date`, `alter table pc_operator add column if not exists confidentiality_on date`,
  `alter table pc_operator add column if not exists contractor boolean not null default false`, `alter table pc_operator add column if not exists subcontractor_on date`,
);

export const MOST_MINUTES = 240; const APPROVAL_DAYS = 7;
export const SCOPES = { agency: 'The whole agency', program: 'Members of one program', records: 'Named members' } as const;
interface Row {
  id: string; number: string; agency_id: string; operator_id: string; operator_name: string; scope: keyof typeof SCOPES; program_id: string | null; member_numbers: string[]; tags: SensitiveTag[]; reason: string; reference: string; minutes: number; renews_id: string | null;
  /** look: read the records. setup: work in Admin, without any record of a member. */ purpose: 'look' | 'setup'; requested_at: Date; decided_at: Date | null; decided_by_name: string | null; approved: boolean | null; decision_note: string | null; tags_approved_by: string | null; session_id: string | null; member_ids: string[] | null;
  opened_at: Date | null; expires_at: Date | null; ended_at: Date | null; ended_by_name: string | null; reviewed_at: Date | null; reviewed_by_name: string | null; outcome: string | null; review_note: string | null;
}
export const nameOf = (r: Pick<Row, 'number'>) => `SA-${r.number}`;
export type State = 'waiting' | 'approved' | 'open' | 'refused' | 'lapsed' | 'ended' | 'reviewed';
export function stateOf(r: Row, at = now()): State {
  if (r.reviewed_at) return 'reviewed'; if (r.ended_at || (r.expires_at && new Date(r.expires_at) <= at)) return 'ended'; if (r.opened_at) return 'open'; if (r.approved === false) return 'refused';
  const from = new Date(r.decided_at ?? r.requested_at).getTime(); if (from < at.getTime() - APPROVAL_DAYS * 86_400_000) return 'lapsed'; return r.approved ? 'approved' : 'waiting';
}

// ---------- What an Operator needs on record ----------
export interface Papers { trained_on: string | null; confidentiality_on: string | null; contractor: boolean; subcontractor_on: string | null }
/** What is missing before this Operator may work with real records, in plain words, or null. Training counts for a year. */
export function papersProblem(p: Papers | undefined, today: string): string | null {
  const lacks = [!p?.trained_on ? 'privacy and security training' : p.trained_on < addDays(today, -365) ? 'privacy and security training from the last 12 months' : null, p?.confidentiality_on ? null : 'a signed confidentiality agreement', p?.contractor && !p.subcontractor_on ? 'a signed subcontractor agreement' : null].filter(Boolean);
  return lacks.length ? `Not on record for your Operator account: ${lacks.join(', ')}. It is added on the Operators page.` : null;
}
export const papersOf = async (userId: string): Promise<Papers | undefined> => (await queryAs<Papers>('console', `select trained_on::text, confidentiality_on::text, contractor, subcontractor_on::text from pc_operator where user_id = $1`, [userId]))[0];
export async function assertPapers(userId: string): Promise<void> { const problem = papersProblem(await papersOf(userId), dayIn(DEFAULT_ZONE, now())); if (problem) throw new HttpError(403, 'papers_missing', problem); }

// ---------- The access itself ----------
const NIL = '00000000-0000-0000-0000-000000000000';
/** Pages of the agency that show how somebody works or what leaves the product, and never help with a fault in a record. */
const CLOSED = /^\/api\/(assistant|ai|reports|dashboards|setup\/(users|invitations)|admin|audit|data-exports|migrations|exchange|console|esign|sign|session)\b/;
/** The assistant answers support from the rules library only (`toolsFor` in assistant/tools.ts). Its other addresses stay closed. */
const ASSISTANT = new Set(['GET /api/assistant', 'GET /api/assistant/conversations/:id', 'POST /api/assistant/say', 'POST /api/assistant/conversations/:id/stop']);
const COPIES = /(export|download|print|zip|csv|pdf|file|thumbnail|packet|label|raw|secret|password|token)/i;
/** Whether this request only looks at something. A new route is closed when it changes anything, and an answer that is no plain data is stopped in `supportAnswers`. */
export function supportMay(method: string, route: string, params: Record<string, string>, tags: string[]): boolean {
  if (ASSISTANT.has(`${method} ${route}`)) return true; if (CLOSED.test(route) || COPIES.test(route)) return false; if (method === 'GET' || method === 'HEAD') return true; if (method !== 'POST') return false;
  if (/^\/api\/o\/:object\/(query|lookup|aggregate|count)$/.test(route)) return true;
  if (route !== '/api/actions/:name') return false; const name = params.name ?? '';
  if (tags.length && ['open_restricted_records', 'close_restricted_records'].includes(name)) return true;
  return allActions().find((a) => a.name === name)?.effect === 'read' && !COPIES.test(name) && !/audit/.test(name);
}

// ---------- Setting up for the agency ----------
/** What a specialist who sets up an agency holds. No member, no case, no user, no sign-in rule, no money: those stay with the agency's own people. */
const SETUP_RIGHTS = ['setup.agency', 'setup.customize', 'automation.build', 'forms.build', 'reports.build'];
/** Shared records that are setup. They hold nothing about a member. */
export const SETUP_RECORDS = ['program', 'program_rule', 'site', 'payer', 'service_code', 'appointment_type', 'schedule_resource', 'agency_holiday', 'task_template', 'task_queue', 'care_plan_template', 'care_plan_set', 'form_definition', 'document_template', 'document_requirement', 'message_template', 'message_queue'];
/** Never by SupportSync, also with an approved access: who works here, how they sign in, what an approval decides, and the agency's own decisions about SupportSync. */
const SETUP_CLOSED_ACTIONS = /(support_access|signature|sign_|approve|publish_consent|invite|password|passkey|export|setup_request|ask_setup|break_glass|audit)/;
export function setupMay(method: string, route: string, params: Record<string, string>): boolean {
  if (/^\/api\/(assistant|ai|data-exports|migrations|imports|console|esign|sign|session|audit|setup\/(users|invitations|roles)|admin\/(security|sign-ins|users)|members?|episodes?|claims?|billing\/(claims|charges|payments))\b/.test(route) || /(secret|password|token|credential)/i.test(route)) return route === '/api/admin/security' && method === 'GET';
  if (route.startsWith('/api/o/:object')) return SETUP_RECORDS.includes(params.object ?? '') && !/export/.test(route);
  if (method === 'GET' || method === 'HEAD') return !COPIES.test(route);
  if (route === '/api/actions/:name') { const a = allActions().find((x) => x.name === params.name); return Boolean(a) && !SETUP_CLOSED_ACTIONS.test(a!.name) && ((a!.effect === 'read' && READS.test(a!.name)) || SETUP_ACTIONS.has(a!.name) || a!.permission.some((p) => ['setup.agency', 'setup.customize', 'automation.build', 'forms.build'].includes(p) || SETUP_RECORDS.some((o) => p.startsWith(`${o}.`)))); }
  return /^\/api\/(setup|automation|workflow|workflows|forms|messaging\/settings|admin\/(scheduling|crm|todo|documents|names)|scheduling\/settings|crm\/settings|saved-views|preview)\b/.test(route);
}
/** Questions that check their permission themselves and are about setup. */
const READS = /^(list|show|get|compare|preview|check)_[a-z_]*(setup|agency|default|feature|package|protected_rule|picklist|field|layout|names|format|brand|template)/;
/** Steps whose permission is checked inside them. */
const SETUP_ACTIONS = new Set(['save_agency_default', 'save_record_numbers', 'mark_setup_step', 'reset_setup_item', 'save_agency_profile', 'restore_setup_change']);
const setupPermissions = () => [...SETUP_RIGHTS, ...SETUP_RECORDS.flatMap((o) => ['view', 'create', 'edit'].map((a) => `${o}.${a}`))];

/** The access of a SupportSync Operator inside an agency they do not belong to, or null. Read again on every request, so that an end counts at once. */
export async function supportCtx(request: FastifyRequest, user: SessionUser, agencyId: string): Promise<{ agency: AgencyRow; ctx: Pick<Ctx, 'user' | 'membership' | 'role' | 'support'>; permissions: string[] } | null> {
  const at = now(); const session = request.staff!.sessionId;
  const [r] = await query<Row & { agency: AgencyRow }>(`select s.*, row_to_json(a) as agency from pc_support_access s join agency a on a.id = s.agency_id where s.operator_id = $1 and s.agency_id = $2 and s.session_id = $3 and s.approved and s.ended_at is null and s.expires_at > $4 and exists (select 1 from platform_admin p where p.user_id = $1) order by s.opened_at desc limit 1`, [user.id, agencyId, session, at]);
  if (!r) return null; const tags = r.tags_approved_by ? r.tags : [];
  const name = `${user.name} (SupportSync, ${nameOf(r)})`; Object.assign(request.staff!, { agencyId, role: 'SupportSync support', userName: name, support: nameOf(r) });
  const may = r.purpose === 'setup' ? setupMay : (m: string, at: string, p: Record<string, string>) => supportMay(m, at, p, tags);
  if (request.headers.upgrade || !may(request.method, request.routeOptions.url ?? '', (request.params ?? {}) as Record<string, string>)) throw new HttpError(403, 'support_read_only', r.purpose === 'setup' ? 'This access is for setup only. Records of members, users, sign-in rules and exports are closed.' : 'Support access is for reading only. Files, exports and changes are closed.');
  return { agency: r.agency, permissions: r.purpose === 'setup' ? setupPermissions() : allObjects().filter((o) => !o.ownAccessRule).map((o) => `${o.key}.view`), ctx: {
    user: { ...user, name }, membership: { id: NIL, role_id: NIL, team_id: null, title: 'SupportSync', credentials: null, preferences: {} }, role: { id: NIL, key: 'support', name: r.purpose === 'setup' ? 'SupportSync setup' : 'SupportSync support', record_access: r.scope === 'agency' && r.purpose !== 'setup' ? 'all' : 'own' },
    support: { id: r.id, name: nameOf(r), setup: r.purpose === 'setup', members: r.purpose === 'setup' ? [] : r.scope === 'agency' ? null : r.member_ids ?? [], tags, ends: new Date(r.expires_at!) } } };
}
/** An answer to support that is a file is never sent, whatever route made it. */
export function supportAnswers(app: FastifyInstance): void {
  app.addHook('onSend', async (request, reply, payload) => {
    if (!request.staff?.support || reply.statusCode >= 300 || payload === null || payload === undefined || payload === '') return payload;
    if (String(reply.getHeader('content-type') ?? '').startsWith('application/json') && !reply.getHeader('content-disposition')) return payload;
    reply.code(403).header('content-type', 'application/json; charset=utf-8').removeHeader('content-disposition'); reply.removeHeader('content-length');
    return JSON.stringify({ code: 'support_read_only', message: 'Support access opens no files.' });
  });
}

const byId = async (id: string, agencyId?: string): Promise<Row> => { const [r] = await query<Row>(`select * from pc_support_access where id = $1 ${agencyId ? 'and agency_id = $2' : ''}`, agencyId ? [id, agencyId] : [id]); if (!r) throw notFound('Support access'); return r; };
const whatOf = (r: Row, program?: string | null) => `${r.purpose === 'setup' ? 'setup, without records of members' : r.scope === 'program' ? `members of ${program ?? 'one program'}` : r.scope === 'records' ? `${r.member_numbers.length === 1 ? 'member' : 'members'} ${r.member_numbers.join(', ')}` : 'the whole agency'}, ${r.minutes} minutes`;
const LINK = '/admin/support-access';
const deciders = (agencyId: string) => query<{ user_id: string }>(`select user_id from membership where agency_id = $1 and status = 'active' and held_permissions(agency_id, user_id) && array['setup.users', 'compliance.manage']`, [agencyId]);

const ask = z.object({
  purpose: z.enum(['look', 'setup']).default('look'),
  scope: z.enum(['agency', 'program', 'records']), program_id: z.uuid().nullish(), member_numbers: z.array(z.string().trim().min(1).max(40)).max(20).default([]), tags: z.array(z.enum(TAG_KEYS as [SensitiveTag, ...SensitiveTag[]])).default([]),
  reason: z.string().trim().min(10, 'Describe the reason in at least 10 characters.').max(1000), reference: z.string().trim().min(2, 'Ticket is required.').max(120), minutes: z.number().int().min(15, 'The shortest time is 15 minutes.').max(MOST_MINUTES, 'The longest time is 4 hours.'),
});
async function requestAccess(request: FastifyRequest, o: Operator, agencyId: string, given: z.infer<typeof ask>, renews: Row | null): Promise<Row> {
  assertAgencyScope(o, agencyId); await assertPapers(o.user.id); if (given.purpose === 'setup') Object.assign(given, { scope: 'agency', program_id: null, member_numbers: [], tags: [] });
  if (!fromUs(countryOf(request.headers['cf-ipcountry'] as string | undefined))) throw forbidden('Support access is asked for and used only from the United States. This server cannot tell that you are there now.');
  if (given.scope === 'program' && !given.program_id) throw fieldError('program_id', 'Program is required.'); if (given.scope === 'records' && !given.member_numbers.length) throw fieldError('member_numbers', 'Member number is required.');
  if ((await query(`select 1 from pc_support_access where operator_id = $1 and agency_id = $2 and ((approved is null and requested_at > $3) or (approved and opened_at is null and decided_at > $3)) limit 1`, [o.user.id, agencyId, new Date(now().getTime() - APPROVAL_DAYS * 86_400_000)])).length) throw conflict('You already have a request with this agency.');
  const [r] = await query<Row>(`insert into pc_support_access (agency_id, operator_id, operator_name, scope, program_id, member_numbers, tags, reason, reference, minutes, renews_id, requested_at, purpose) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) returning *`,
    [agencyId, o.user.id, o.user.name, given.scope, given.scope === 'program' ? given.program_id : null, given.scope === 'records' ? given.member_numbers : [], given.tags, given.reason, given.reference, given.minutes, renews?.id ?? null, now(), given.purpose]);
  await consoleAudit(o, { action: 'support.request', area: 'support', agencyId, target: nameOf(r!), summary: `Support access ${nameOf(r!)} was requested.`, reason: given.reference, agencySummary: `SupportSync asked for support access ${nameOf(r!)}.` });
  await inAgency(agencyId, async () => { const system = await systemCtx(agencyId); for (const p of await deciders(agencyId)) await notify(system, p.user_id, 'SupportSync asks for support access', given.purpose === 'setup' ? `${o.user.name} asks to work in your setup. Approve or refuse it.` : `${o.user.name} asks to look into a ticket. Approve or refuse it.`, LINK); }).catch(logFailure('The agency could not be told of a request for support access'));
  return r!;
}

/** Ends an access and asks the privacy officer to look at what was opened. Runs once for each. */
async function closed(r: Row): Promise<void> {
  if (!(await query(`update pc_support_access set told_at = $2 where id = $1 and told_at is null returning 1`, [r.id, now()])).length) return;
  await inAgency(r.agency_id, async () => {
    const system = await systemCtx(r.agency_id); const officer = await officerFor(r.agency_id); await audit({ agencyId: r.agency_id, userId: null, userName: 'SupportSync', action: 'support_access', object: 'support_access', recordId: r.id, summary: `Support access ${nameOf(r)} ended`, reason: r.reference });
    if (officer) await createTask(system, { subject: `Review support access ${nameOf(r)} by ${r.operator_name}`, assignee_id: officer, due_date: addDays(agencyToday(system), 3), source: 'Compliance', source_key: `support_access:${r.id}:review`, priority: 'high' });
  });
}
async function end(r: Row, by: string): Promise<Row> {
  const [e] = await query<Row>(`update pc_support_access set ended_at = least($2, coalesce(expires_at, $2)), ended_by_name = $3 where id = $1 and opened_at is not null and ended_at is null returning *`, [r.id, now(), by]);
  if (!e) throw conflict('This support access is not open.'); await closed(e); return e;
}
/** Every minute: an access whose time is over is closed. On the first day of a month the privacy officer of each agency with support access last month gets its list. */
export async function runSupportJobs(at = now()): Promise<void> {
  for (const r of await across('jobs', () => query<Row>(`update pc_support_access set ended_at = expires_at, ended_by_name = 'Time limit' where ended_at is null and expires_at <= $1 returning *`, [at]))) await across('jobs', () => closed(r)).catch(logFailure('A support access could not be closed'));
  const today = dayIn(DEFAULT_ZONE, at); if (today.slice(8) !== '01') return; const month = addDays(today, -1).slice(0, 7);
  for (const a of await across('jobs', () => query<{ agency_id: string; n: number }>(`select agency_id, count(*)::int as n from pc_support_access where opened_at is not null and to_char(opened_at at time zone $2, 'YYYY-MM') = $1 group by 1`, [month, DEFAULT_ZONE]))) await across('jobs', () => inAgency(a.agency_id, async () => {
    if (!(await query(`insert into startup_step (key, agency_id) values ($1, $2) on conflict do nothing returning 1`, [`support_access_${month}`, a.agency_id])).length) return;
    await notify(await systemCtx(a.agency_id), await officerFor(a.agency_id), 'Support access last month', 'See who from SupportSync opened records, when, why and what.', `${LINK}?month=${month}`);
  })).catch(logFailure('The monthly list of support access could not be sent'));
}

// ---------- The Operator's side ----------
const shown = (r: Row & { agency_name?: string; program_name?: string | null }) => ({ id: r.id, purpose: r.purpose, name: nameOf(r), state: stateOf(r), agency_id: r.agency_id, agency_name: r.agency_name, operator_name: r.operator_name, scope: r.scope, what: whatOf(r, r.program_name), tags: r.tags.map((t) => SENSITIVE_TAGS[t]), tags_approved: Boolean(r.tags_approved_by), reason: r.reason, reference: r.reference, minutes: r.minutes,
  renews: Boolean(r.renews_id), requested_at: r.requested_at, decided_at: r.decided_at, decided_by_name: r.decided_by_name, decision_note: r.decision_note, opened_at: r.opened_at, expires_at: r.expires_at, ended_at: r.ended_at ?? (stateOf(r) === 'ended' ? r.expires_at : null), ended_by_name: r.ended_by_name, reviewed_at: r.reviewed_at, reviewed_by_name: r.reviewed_by_name, outcome: r.outcome, review_note: r.review_note });

/** Before an Operator changes anything of an agency with real records: the training and agreements on record, and which written request of the agency it follows (PLAT-172, PLAT-197). */
export async function askReference(request: FastifyRequest): Promise<void> {
  const route = request.routeOptions.url ?? ''; if (['GET', 'HEAD'].includes(request.method) || route.endsWith('/support-access') || route.endsWith('/preview')) return;
  if (!/^\/api\/console\/(agencies\/:id|cells\/:cell|packs\/:id\/install$|packs\/installs)/.test(route)) return;
  const o = await requireOperator(request); const p = request.params as Record<string, string>; const given = route.endsWith('/install') ? (request.body as { agencyIds?: unknown } | null)?.agencyIds : null;
  const about = route.includes('/cells/') ? await query<{ id: string }>(`select agency_id::text as id from pc_cell where id::text = $1`, [p.cell]) : route.includes('/installs/') ? await query<{ id: string }>(`select agency_id::text as id from pc_pack_install where id::text = $1`, [p.id]) : (Array.isArray(given) ? given : [p.id]).map((id) => ({ id: String(id) }));
  if (!(await query(`select 1 from agency where id::text = any($1::text[]) and settings->'platform'->>'kind' = 'production' limit 1`, [about.map((a) => a.id)])).length) return;
  await assertPapers(o.user.id); if (!o.reference) throw new HttpError(403, 'reference_needed', 'Enter the agency’s written request or order that this change follows.');
}

type P = { Params: { id: string } };
export async function supportRoutes(app: FastifyInstance) {
  app.get('/api/console/support-access', async (request) => {
    const o = await requireOperator(request, 'support.request'); const all = o.can('audit.view');
    const rows = await query<Row & { agency_name: string }>(`select s.*, a.name as agency_name from pc_support_access s join agency a on a.id = s.agency_id where ($1::text is null or s.operator_id = $1) and ($2::uuid is null or s.agency_id = $2) order by s.requested_at desc limit 300`, [all ? null : o.user.id, o.scopeAgencyId]);
    return { problem: papersProblem(await papersOf(o.user.id), dayIn(DEFAULT_ZONE, now())), tags: TAG_KEYS.map((value) => ({ value, label: SENSITIVE_TAGS[value] })), accesses: rows.map((r) => ({ ...shown(r), mine: r.operator_id === o.user.id, can_renew: r.operator_id === o.user.id && !r.renews_id && Boolean(r.opened_at) && !rows.some((x) => x.renews_id === r.id) })) };
  });
  app.get('/api/console/support-access/passkey', async (request) => { await requireOperator(request, 'support.request'); return { passkey: (await proofWays(request)).passkey }; });
  // Names of programs are setup, not records of members.
  app.get<P>('/api/console/agencies/:id/support-programs', async (request) => { const o = await requireOperator(request, 'support.request'); assertAgencyScope(o, z.uuid().parse(request.params.id)); return { programs: await inAgency(request.params.id, () => query(`select id as value, name as label from o_program where agency_id = $1 and deleted_at is null order by name`, [request.params.id])) }; });
  app.post<P>('/api/console/agencies/:id/support-access', async (request, reply) => { const o = await requireOperator(request, 'support.request'); const r = await requestAccess(request, o, z.uuid().parse(request.params.id), ask.parse(request.body), null); return reply.code(201).send({ id: r.id, name: nameOf(r) }); });
  /** Once: the same access again, approved again by the agency. */
  app.post<P>('/api/console/support-access/:id/renew', async (request, reply) => {
    const o = await requireOperator(request, 'support.request'); const r = await byId(z.uuid().parse(request.params.id)); if (r.operator_id !== o.user.id) throw notFound('Support access');
    if (r.renews_id || (await query(`select 1 from pc_support_access where renews_id = $1`, [r.id])).length) throw conflict('An access can be renewed once. Ask for a new one.'); if (!r.opened_at) throw conflict('This access was never opened.');
    const n = await requestAccess(request, o, r.agency_id, ask.parse({ purpose: r.purpose, scope: r.scope, program_id: r.program_id, member_numbers: r.member_numbers, tags: r.tags, reason: r.reason, reference: r.reference, minutes: r.minutes }), r); return reply.code(201).send({ id: n.id, name: nameOf(n) });
  });
  app.post<P>('/api/console/support-access/:id/open', async (request) => {
    const o = await requireOperator(request, 'support.request'); const r = await byId(z.uuid().parse(request.params.id)); if (r.operator_id !== o.user.id) throw notFound('Support access'); if (stateOf(r) !== 'approved') throw conflict('This support access is not approved.');
    assertAgencyScope(o, r.agency_id); await assertPapers(o.user.id); if (!fromUs(countryOf(request.headers['cf-ipcountry'] as string | undefined))) throw forbidden('Support access is used only from the United States. This server cannot tell that you are there now.');
    const passkey = z.object({ passkey: z.record(z.string(), z.unknown(), 'Use your passkey to open this access.') }).parse(request.body).passkey; await prove(request, { passkey });
    const members = r.scope === 'agency' ? null : (await operatorWork('support access', () => inAgency(r.agency_id, () => query<{ id: string }>(r.scope === 'program' ? `select distinct e.member_id as id from o_episode e where e.agency_id = $1 and e.deleted_at is null and e.sensitive_tags is null and e.member_id is not null and e.program_id = $2` : `select id from o_member where agency_id = $1 and deleted_at is null and upper(number) = any($2::text[])`, [r.agency_id, r.scope === 'program' ? r.program_id : r.member_numbers.map((n) => n.toUpperCase())])))).map((m) => m.id);
    if (members && !members.length) throw conflict('The agency has no record that fits this access.');
    const at = now(); const [opened] = await query<Row>(`update pc_support_access set opened_at = $2, expires_at = $3, session_id = $4, member_ids = $5 where id = $1 and opened_at is null and approved returning *`, [r.id, at, new Date(at.getTime() + r.minutes * 60_000), request.staff!.sessionId, members]); if (!opened) throw conflict('This support access was opened already.');
    await consoleAudit(o, { action: 'support.open', area: 'support', agencyId: r.agency_id, target: nameOf(r), summary: `Support access ${nameOf(r)} was opened.`, reason: r.reference, agencySummary: `SupportSync opened support access ${nameOf(r)}, approved by ${r.decided_by_name}.` }); return { agency_id: r.agency_id, expires_at: opened.expires_at };
  });
  app.post<P>('/api/console/support-access/:id/end', async (request) => { const o = await requireOperator(request); const r = await byId(z.uuid().parse(request.params.id)); if (r.operator_id !== o.user.id) throw notFound('Support access'); await end(r, o.user.name); await consoleAudit(o, { action: 'support.end', area: 'support', agencyId: r.agency_id, target: nameOf(r), summary: `Support access ${nameOf(r)} was ended.` }); return { ok: true }; });
  app.post<P>('/api/console/support-access/:id/withdraw', async (request) => { const o = await requireOperator(request); const [r] = await query<Row>(`update pc_support_access set approved = false, decided_at = coalesce(decided_at, $3), decision_note = 'Withdrawn by SupportSync' where id = $1 and operator_id = $2 and opened_at is null returning *`, [z.uuid().parse(request.params.id), o.user.id, now()]); if (!r) throw notFound('Support access'); return { ok: true }; });
  // What must be on record about an Operator. Only another Operator writes it, unless there is nobody else who could.
  app.put<{ Params: { user: string } }>('/api/console/operators/:user/papers', async (request) => {
    const o = await requireOperator(request, 'operators.manage'); const user = request.params.user; const day = z.iso.date('Enter a date.').nullish(); const b = z.object({ trained_on: day, confidentiality_on: day, contractor: z.boolean().default(false), subcontractor_on: day }).parse(request.body); const today = dayIn(DEFAULT_ZONE, now());
    for (const k of ['trained_on', 'confidentiality_on', 'subcontractor_on'] as const) if (b[k] && b[k]! > today) throw fieldError(k, 'The date cannot be in the future.');
    const others = await query(`select 1 from platform_admin a left join pc_operator p on p.user_id = a.user_id where a.user_id <> $1 and (a.role = 'admin' or 'operators.manage' = any(p.keys)) and (p.ends_on is null or p.ends_on >= $2)`, [o.user.id, today]); if (user === o.user.id && others.length) throw forbidden('Another Operator records this for you.');
    const [was] = await query<{ name: string } & Papers>(`select u.name, p.trained_on::text, p.confidentiality_on::text, coalesce(p.contractor, false) as contractor, p.subcontractor_on::text from platform_admin a join "user" u on u.id = a.user_id left join pc_operator p on p.user_id = a.user_id where a.user_id = $1`, [user]); if (!was) throw notFound('Operator');
    await query(`insert into pc_operator (user_id, trained_on, confidentiality_on, contractor, subcontractor_on, created_at, updated_at) values ($1,$2,$3,$4,$5,$6,$6) on conflict (user_id) do update set trained_on = excluded.trained_on, confidentiality_on = excluded.confidentiality_on, contractor = excluded.contractor, subcontractor_on = excluded.subcontractor_on, updated_at = excluded.updated_at`, [user, b.trained_on ?? null, b.confidentiality_on ?? null, b.contractor, b.subcontractor_on ?? null, now()]);
    const { name, ...before } = was; await consoleAudit(o, { action: 'operator.papers', area: 'operators', target: user, summary: `Training and agreements of ${name} were recorded.`, before, after: b }); return { ok: true };
  });

  let timer: Job | null = null;
  app.addHook('onReady', async () => { if (process.env.DISABLE_JOBS === 'true' || process.env.NODE_ENV === 'test' || timer) return; timer = every(() => void runSupportJobs().catch(logFailure('Support access could not be checked')), 60_000); });
  app.addHook('onClose', async () => { if (timer) timer.stop(); timer = null; });
}

// ---------- The agency's side ----------
/** The administrator and the privacy officer. */
const mayDecide = (ctx: Ctx): void => { if (ctx.support || (!ctx.can('setup.users') && !ctx.can('compliance.manage'))) throw forbidden('Only the agency administrator and the privacy officer decide on support access.'); };
defineAction({
  name: 'list_support_access', title: 'List support access of SupportSync', effect: 'read', permission: [], description: 'Requests of SupportSync staff to look at this agency’s records: waiting, open and past, with who, when, why, how long and how much was opened.',
  input: z.object({ month: z.string().regex(/^\d{4}-\d{2}$/).optional().describe('Only accesses opened in this month, as YYYY-MM.') }),
  run: async (ctx, i) => { mayDecide(ctx); return { can_review: ctx.can('compliance.manage'), accesses: (await query<Row & { program_name: string | null; opened_n: number; members_n: number }>(
    `select s.*, p.name as program_name, l.n as opened_n, l.m as members_n from pc_support_access s left join o_program p on p.id = s.program_id left join lateral (select count(*)::int as n, count(distinct a.record_id) filter (where a.object = 'member')::int as m from audit_log a where s.opened_at is not null and a.agency_id = s.agency_id and a.user_id = s.operator_id and a.at between s.opened_at and coalesce(s.ended_at, s.expires_at)) l on true
      where s.agency_id = $1 and ($2::text is null or to_char(s.opened_at at time zone $3, 'YYYY-MM') = $2) order by s.requested_at desc limit 300`, [ctx.agency.id, i.month ?? null, ctx.agency.timezone])).map((r) => ({ ...shown(r), entries: r.opened_n, members: r.members_n })) }; },
});
defineAction({
  name: 'show_support_access', title: 'Show what support access opened', effect: 'read', permission: [], description: 'Every page, search and record that SupportSync staff opened during one support access.',
  input: z.object({ access_id: z.uuid('Support access is required.').describe('From list_support_access.') }),
  run: async (ctx, i) => { mayDecide(ctx); const r = await byId(i.access_id, ctx.agency.id); return { access: shown(r), entries: r.opened_at ? await query(`select at, action, object, summary from audit_log where agency_id = $1 and user_id = $2 and at between $3 and $4 order by at desc limit 1000`, [ctx.agency.id, r.operator_id, r.opened_at, r.ended_at ?? r.expires_at]) : [] }; },
});
defineAction({
  name: 'decide_support_access', title: 'Decide on support access', effect: 'final', permission: [], description: 'Approves or refuses a request of SupportSync staff to look at this agency’s records. Restricted records open only when the privacy officer allows them.',
  input: z.object({ access_id: z.uuid('Support access is required.').describe('From list_support_access.'), approve: z.boolean({ error: 'Decision is required.' }).describe('True to approve.'), minutes: z.number().int().min(15, 'The shortest time is 15 minutes.').max(MOST_MINUTES, 'The longest time is 4 hours.').optional().describe('A shorter time than asked for.'), allow_restricted: z.boolean().optional().describe('Privacy officer only: also open the restricted records named in the request.'), note: z.string().trim().max(1000).optional().describe('Reason, required when refused.') }),
  run: async (ctx, i) => {
    mayDecide(ctx); const r = await byId(i.access_id, ctx.agency.id); if (stateOf(r) !== 'waiting') throw conflict('This request was decided already.'); if (r.operator_id === ctx.user.id) throw forbidden('Someone else must decide on your own request.');
    if (!i.approve && !i.note) throw fieldError('note', 'Reason is required.'); if (i.allow_restricted && !ctx.can('compliance.manage')) throw forbidden('Only the privacy officer can open restricted records.');
    const [d] = await query<Row>(`update pc_support_access set approved = $2, decided_at = $3, decided_by = $4, decided_by_name = $5, decision_note = $6, minutes = least(minutes, $7), tags_approved_by = $8 where id = $1 and approved is null returning *`, [r.id, i.approve, now(), ctx.user.id, ctx.user.name, i.note ?? null, i.minutes ?? r.minutes, i.approve && i.allow_restricted && r.tags.length ? ctx.user.id : null]); if (!d) throw conflict('This request was decided already.');
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'support_access', object: 'support_access', recordId: r.id, summary: `${i.approve ? 'Approved' : 'Refused'} support access ${nameOf(r)} of ${r.operator_name}: ${whatOf(d)}${d.tags_approved_by ? ', with restricted records' : ''}`, reason: i.note, ip: ctx.ip, userAgent: ctx.userAgent });
    await tellOperator(r, i.approve ? 'approved' : 'refused'); return { access: shown(d) };
  },
});
defineAction({
  name: 'end_support_access', title: 'End support access', effect: 'final', permission: [], description: 'Ends a support access of SupportSync staff at once, before its time is over, or takes an approval back that was not used yet.',
  input: z.object({ access_id: z.uuid('Support access is required.').describe('From list_support_access.') }),
  run: async (ctx, i) => {
    mayDecide(ctx); const r = await byId(i.access_id, ctx.agency.id); const state = stateOf(r); if (!['approved', 'open'].includes(state)) throw conflict('This support access is not open.');
    const ended = state === 'open' ? await end(r, ctx.user.name) : (await query<Row>(`update pc_support_access set approved = false, decision_note = 'Approval taken back' where id = $1 and opened_at is null returning *`, [r.id]))[0]!;
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'support_access', object: 'support_access', recordId: r.id, summary: `${state === 'open' ? 'Ended' : 'Took back the approval of'} support access ${nameOf(r)}`, ip: ctx.ip, userAgent: ctx.userAgent }); return { access: shown(ended) };
  },
});
defineAction({
  name: 'review_support_access', title: 'Review support access', effect: 'change', permission: ['compliance.manage'], description: 'Closes the review of a support access: as expected, or not, which needs a reason and leads to an incident report.',
  input: z.object({ access_id: z.uuid('Support access is required.').describe('From list_support_access.'), outcome: z.enum(['as_expected', 'incident'], { error: 'Decision is required.' }).describe('as_expected, or incident when something was opened that should not have been.'), note: z.string().trim().max(1000).optional().describe('Reason, required for an incident.') }),
  run: async (ctx, i) => {
    const r = await byId(i.access_id, ctx.agency.id); if (stateOf(r) !== 'ended') throw conflict('Only an access that ended can be reviewed, once.'); if (i.outcome === 'incident' && !i.note) throw fieldError('note', 'Reason is required.');
    const [d] = await query<Row>(`update pc_support_access set reviewed_at = $2, reviewed_by = $3, reviewed_by_name = $4, outcome = $5, review_note = $6 where id = $1 and reviewed_at is null returning *`, [r.id, now(), ctx.user.id, ctx.user.name, i.outcome, i.note ?? null]); if (!d) throw conflict('This access was reviewed already.');
    await closeTask(ctx, `support_access:${r.id}:review`); await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'support_access', object: 'support_access', recordId: r.id, summary: `Reviewed support access ${nameOf(r)}: ${i.outcome === 'incident' ? 'privacy incident' : 'as expected'}`, reason: i.note, ip: ctx.ip, userAgent: ctx.userAgent });
    return { access: shown(d), report: i.outcome === 'incident' };
  },
});
async function tellOperator(r: Row, what: string): Promise<void> {
  const { companyAgency } = await import('./sales/company.js'); const company = await across('controls', () => companyAgency()); if (!company) return;
  await across('jobs', () => inAgency(company.id, async () => notify(await systemCtx(company.id), r.operator_id, `Support access ${nameOf(r)} was ${what}`, 'Open it in the console.', '/console/support-access'))).catch(logFailure('An Operator could not be told of a decision'));
}
