// What an agency asks SupportSync to change for it: a rule the agency cannot set itself, something missing, or its package. The request, every answer and the outcome stay with the agency,
// under Admin, Requests; the console works them in one list. Precedents: Zendesk (one thread per request, with a state both sides see); Epic's "request a build change".
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden, logFailure, notFound } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { registerDdl } from '../../platform/ddl.js';
import { GUARDRAILS } from '../../platform/guardrails.js';
import { notify } from '../clinical/common.js';
import { systemCtx } from '../workflow/store.js';
import { assertAgencyScope, consoleAudit, requireOperator, type Operator } from './access.js';

export const REQUEST_STATES = { open: 'Open', planned: 'Planned', done: 'Done', declined: 'Declined', withdrawn: 'Withdrawn' } as const;
type State = keyof typeof REQUEST_STATES; interface Line { side: 'agency' | 'supportsync'; name: string; at: string; text: string; state?: State }
registerDdl(
  `create table if not exists setup_request (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, number integer not null, area text not null, page text, rule text, title text not null, state text not null default 'open', planned_on date,
     thread jsonb not null default '[]', asked_by text, asked_by_name text not null, asked_at timestamptz not null, updated_at timestamptz not null, closed_at timestamptz, unique (agency_id, number))`,
  `create index if not exists setup_request_state on setup_request (state, updated_at desc)`,
  // Requests about the package had a table of their own. They move here once.
  `do $$ begin if to_regclass('pc_package_request') is not null then insert into setup_request (agency_id, number, area, title, state, thread, asked_by_name, asked_at, updated_at, closed_at)
     select r.agency_id, row_number() over (partition by r.agency_id order by r.asked_at), 'package', left(r.text, 120), case when r.done_at is null then 'open' else 'done' end,
       jsonb_build_array(jsonb_build_object('side', 'agency', 'name', r.asked_by_name, 'at', r.asked_at, 'text', r.text)) || case when r.answer is null then '[]'::jsonb else jsonb_build_array(jsonb_build_object('side', 'supportsync', 'name', coalesce(r.done_by_name, 'SupportSync'), 'at', r.done_at, 'text', r.answer, 'state', 'done')) end,
       r.asked_by_name, r.asked_at, coalesce(r.done_at, r.asked_at), r.done_at from pc_package_request r where not exists (select 1 from setup_request s where s.agency_id = r.agency_id); end if; end $$`,
);
interface Row { id: string; agency_id: string; number: number; area: string; page: string | null; rule: string | null; title: string; state: State; planned_on: string | null; thread: Line[]; asked_by: string | null; asked_by_name: string; asked_at: Date; updated_at: Date; closed_at: Date | null }
const FIELDS = `s.id, s.agency_id, s.number, s.area, s.page, s.rule, s.title, s.state, s.planned_on::text, s.thread, s.asked_by, s.asked_by_name, s.asked_at, s.updated_at, s.closed_at`;
export const nameOfRequest = (r: { number: number }) => `Request ${r.number}`;
const LINK = '/admin?tab=requests';

export async function askSupportSync(ctx: Ctx, i: { area: string; page?: string | null; rule?: string | null; title: string; text: string }): Promise<Row> {
  const line: Line = { side: 'agency', name: ctx.user.name, at: now().toISOString(), text: i.text };
  const [r] = await query<Row>(`with s as (insert into setup_request (agency_id, number, area, page, rule, title, thread, asked_by, asked_by_name, asked_at, updated_at) select $1, coalesce(max(number), 0) + 1, $2, $3, $4, $5, $6, $7, $8, $9, $9 from setup_request where agency_id = $1 returning *) select ${FIELDS} from s`, [ctx.agency.id, i.area, i.page ?? null, i.rule ?? null, i.title, JSON.stringify([line]), ctx.user.id, ctx.user.name, now()]);
  await consoleAudit(null, { action: 'setup.ask', area: 'support', agencyId: ctx.agency.id, target: nameOfRequest(r!), summary: `${ctx.agency.name} asked for a change: ${i.title}`, agencySummary: `Asked SupportSync for a change: ${i.title}` }); return r!;
}
const mine = async (ctx: Ctx, id: string): Promise<Row> => { const [r] = await query<Row>(`select ${FIELDS} from setup_request s where s.id = $1 and s.agency_id = $2`, [id, ctx.agency.id]); if (!r) throw notFound('Request'); return r; };
const admins = (ctx: Ctx) => { if (ctx.support || !['setup.agency', 'setup.customize', 'setup.users', 'setup.roles'].some((p) => ctx.can(p))) throw forbidden('Only administrators can ask SupportSync for a change.'); };
const add = (id: string, line: Line, state: State | null, planned: string | null = null) => query<Row>(`with s as (update setup_request set thread = thread || $2::jsonb, updated_at = $3, state = coalesce($4, state), planned_on = case when $4 = 'planned' then $5::date when $4 is null then planned_on end, closed_at = case when $4 in ('done', 'declined', 'withdrawn') then $3 when $4 is null then closed_at end where id = $1 returning *) select ${FIELDS} from s`, [id, JSON.stringify([line]), now(), state, planned]);

defineAction({
  name: 'list_setup_requests', title: 'View requests to SupportSync', effect: 'read', permission: [], description: 'What this agency asked SupportSync to change, with every answer, the state and the outcome.', input: z.object({}),
  run: async (ctx) => { if (!['setup.agency', 'setup.customize', 'setup.users', 'setup.roles'].some((p) => ctx.can(p))) throw forbidden('Only administrators can open Admin.'); return { states: REQUEST_STATES, may_ask: !ctx.support, requests: await query<Row>(`select ${FIELDS} from setup_request s where s.agency_id = $1 order by s.closed_at is not null, s.updated_at desc limit 300`, [ctx.agency.id]) }; },
});
defineAction({
  name: 'ask_setup_change', title: 'Ask SupportSync for a change', effect: 'final', permission: [], description: 'Sends a request to SupportSync: something the agency cannot set up itself, something that is missing, or a change of its package. It must not name a member. SupportSync answers in the same request.',
  input: z.object({ title: z.string().trim().min(3, 'Subject is required.').max(120, 'Use 120 characters or fewer.').describe('What it is about, in a few words'), text: z.string().trim().min(3, 'What you need is required.').max(4000).describe('What should change and why, without the name of a member'), area: z.enum(['setup', 'package', 'rule', 'missing']).default('setup').describe('setup: help with a setting; package: modules; rule: a protected rule; missing: something the product does not do'), page: z.string().max(300).regex(/^\//).nullish().describe('The page it is about, such as /setup/roles'), rule: z.enum(Object.keys(GUARDRAILS) as [string, ...string[]]).nullish().describe('The protected rule it is about, from list_protected_rules') }),
  run: async (ctx, i) => { admins(ctx); return askSupportSync(ctx, i); },
});
defineAction({
  name: 'answer_setup_request', title: 'Write in a request to SupportSync', effect: 'final', permission: [], description: 'Adds a message to a request, which opens it again when it was finished, or withdraws it.',
  input: z.object({ request_id: z.uuid().describe('From list_setup_requests'), text: z.string().trim().max(4000).default('').describe('The message, without the name of a member'), withdraw: z.boolean().default(false).describe('true: the agency no longer needs it') }),
  run: async (ctx, i) => {
    admins(ctx); const r = await mine(ctx, i.request_id); if (!i.withdraw && !i.text) throw badRequest('Message is required.'); if (i.withdraw && r.closed_at) throw conflict('This request is closed.');
    const state: State | null = i.withdraw ? 'withdrawn' : r.closed_at ? 'open' : null; const [next] = await add(r.id, { side: 'agency', name: ctx.user.name, at: now().toISOString(), text: i.text || 'Withdrawn', ...(state ? { state } : {}) }, state);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', summary: `${i.withdraw ? 'Withdrew' : 'Wrote in'} request ${r.number} to SupportSync`, ip: ctx.ip }); return next;
  },
});

const operator = async (request: FastifyRequest): Promise<Operator> => { const o = await requireOperator(request); if (!o.can('entitlements.edit') && !o.can('readiness.manage')) throw forbidden('Your Operator account does not have this permission: Work onboarding questionnaires, health plan readiness and go-live checklists.'); return o; };
export async function setupRequestRoutes(app: FastifyInstance) {
  app.get('/api/console/setup-requests', async (request) => { const o = await operator(request); return { states: REQUEST_STATES, requests: await query(`select ${FIELDS}, a.name as agency from setup_request s join agency a on a.id = s.agency_id where ($1::uuid is null or s.agency_id = $1) order by s.closed_at is not null, s.updated_at desc limit 500`, [o.scopeAgencyId]) }; });
  app.post<{ Params: { id: string } }>('/api/console/setup-requests/:id/answer', async (request) => {
    const o = await operator(request); const b = z.object({ text: z.string().trim().min(3, 'Answer is required.').max(4000), state: z.enum(['open', 'planned', 'done', 'declined']), planned_on: z.iso.date('Planned for must be a date.').nullish() }).parse(request.body);
    const [r] = await query<Row>(`select ${FIELDS} from setup_request s where s.id = $1`, [z.uuid().parse(request.params.id)]); if (!r) throw notFound('Request'); assertAgencyScope(o, r.agency_id); if (r.state === 'withdrawn') throw conflict('The agency withdrew this request.');
    const [next] = await add(r.id, { side: 'supportsync', name: o.user.name, at: now().toISOString(), text: b.text, ...(b.state !== r.state ? { state: b.state } : {}) }, b.state, b.planned_on ?? null);
    await consoleAudit(o, { action: 'setup.answer', area: 'support', agencyId: r.agency_id, target: nameOfRequest(r), summary: `Answered “${r.title}”: ${REQUEST_STATES[b.state].toLowerCase()}.`, agencySummary: `SupportSync answered your request “${r.title}”.` });
    if (r.asked_by) await inAgency(r.agency_id, async () => notify(await systemCtx(r.agency_id), r.asked_by, 'SupportSync answered your request', r.title, LINK)).catch(logFailure('The agency could not be told of an answer')); return next;
  });
}
