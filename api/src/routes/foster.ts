// Foster care routes: settings, the steps of homes, requests, placements, plans and statements, matching, payments, reports and
// the licensing file. Reading and adding records goes through the generic record routes and each record type's own row rule.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { query } from '../db/client.js';
import { addDays, agencyToday } from '../lib/agency-date.js';
import { requireMember, type Ctx } from '../lib/context.js';
import { badRequest, forbidden, ifMissing } from '../lib/errors.js';
import { getRecord } from '../platform/engine.js';
import type { RecordRow } from '../platform/types.js';
import { listSteps } from '../modules/compliance/flow.js';
import * as homes from '../modules/foster/homes.js';
import * as money from '../modules/foster/money.js';
import * as placements from '../modules/foster/placements.js';
import { ageOn, LAW, updateWindow } from '../modules/foster/rules.js';
import { fosterSettings, saveFoster, turnOff, turnOn } from '../modules/foster/settings.js';
import * as work from '../modules/foster/work.js';
import { openTags } from '../db/scope.js';
import { every, type Job } from '../lib/jobs.js';

type Kind = 'foster_home' | 'foster_request' | 'foster_placement' | 'foster_plan' | 'foster_statement';
const STEPS: Record<Kind, homes.FosterStep[]> = { foster_home: homes.homeSteps, foster_request: placements.requestSteps, foster_placement: placements.placementSteps, foster_plan: homes.planSteps, foster_statement: money.statementSteps };
const kind = z.enum(['foster_home', 'foster_request', 'foster_placement', 'foster_plan', 'foster_statement']);
const uuid = z.uuid(); const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/); const words = (n = 4000) => z.string().trim().min(1).max(n); const maybe = (n = 2000) => z.string().trim().max(n).nullish().transform((v) => v || null);
let timer: Job | null = null;

async function on(ctx: Ctx) { const s = await fosterSettings(ctx.agency.id); if (!s.on) throw badRequest('Foster care is off for this agency.'); return s; }
/** A name shown beside a link the person may not be able to open: the home's name is not a child's. */
const label = async (ctx: Ctx, object: string, id: unknown) => (id ? await getRecord(ctx, object, String(id)).then((r) => ({ id: r.id, number: r.number as string, name: (r.name as string) ?? null, status: r.status as string }), () => null) : null);

/** The child of a request or placement, for its title. Nothing for a record with a tag, or for who may not open the member. */
const childOf = async (ctx: Ctx, record: Record<string, unknown>) => {
  if (placements.strings(record.sensitive_tags).length) return null; const m = await getRecord(ctx, 'member', String(record.member_id)).catch(ifMissing(null)); if (!m) return null;
  const born = homes.day(m.date_of_birth); return { name: [m.first_name, m.last_name].filter(Boolean).join(' ') || null, age: born ? ageOn(born, agencyToday(ctx)) : null };
};

async function detail(ctx: Ctx, object: Kind, id: string) {
  const s = await on(ctx); const record = await getRecord(ctx, object, id, { audit: true }); const A = ctx.agency.id;
  const base = { record, steps: ctx.can(`${object}.edit`) || homes.manages(ctx) || ctx.can('foster.pay') ? await listSteps(ctx, STEPS[object], record as RecordRow, s) : [], manages: homes.manages(ctx), pays: ctx.can('foster.pay'), can_edit: ctx.can(`${object}.edit`) };
  if (object === 'foster_home') {
    // Its visits and corrective action plans are lists of their own (POST /api/o/foster_visit/query): a visit can be about a child whom this person may not open.
    const requirements = await homes.requirementsOf(A, 'home_id', id);
    const here = await openTags('capacity', () => query(`select p.id, p.number, p.status, p.start_on::text as start_on, p.end_on::text as end_on, p.member_id, p.worker_id from o_foster_placement p where p.agency_id = $1 and p.home_id = $2 and p.deleted_at is null and p.status <> 'cancelled' order by (p.status in ('planned','placed')) desc, p.start_on desc nulls first`, [A, id]));
    // The home's file never shows a child's name. Staff who may open the child's record see the name there.
    const update = record.update_due ? updateWindow(homes.day(record.update_due)!) : null;
    return { ...base, requirements: requirements.filter((r) => !r.placement_id), missing: homes.openBlocks(requirements), placements: here.map(({ member_id: _m, worker_id: _w, ...p }) => p), placed: here.filter((p) => ['planned', 'placed'].includes(String(p.status))).length, update, law: LAW };
  }
  if (object === 'foster_request') return { ...base, child: await childOf(ctx, record), offers: (await placements.offersOf(ctx, id)), from: await label(ctx, 'foster_placement', record.from_placement_id), placement: (await query(`select id, number, status from o_foster_placement where agency_id = $1 and request_id = $2 and deleted_at is null and status <> 'cancelled'`, [A, id]))[0] ?? null };
  if (object === 'foster_placement') return { ...base, child: await childOf(ctx, record), requirements: await homes.requirementsOf(A, 'placement_id', id), home: await label(ctx, 'foster_home', record.home_id), home_name: (await query<{ name: string }>(`select name from o_foster_home where id = $1`, [record.home_id]))[0]?.name ?? null, request: await label(ctx, 'foster_request', record.request_id), previous: await label(ctx, 'foster_placement', record.previous_id),
    next_request: (await query(`select id, number, status from o_foster_request where agency_id = $1 and from_placement_id = $2 and deleted_at is null and status <> 'not_placed' order by created_at desc limit 1`, [A, id]))[0] ?? null,
    history: await query(`select p.id, p.number, h.name as home, p.start_on::text as start_on, p.end_on::text as end_on, p.end_reason, p.status from o_foster_placement p join o_foster_home h on h.id = p.home_id where p.agency_id = $1 and p.member_id = $2 and p.deleted_at is null and p.status <> 'cancelled' order by p.start_on desc nulls first`, [A, record.member_id]) };
  if (object === 'foster_statement') return { ...base, payer: (await query<{ name: string }>(`select name from ${record.kind === 'county' ? 'o_organization' : 'o_foster_home'} where id = $1 and agency_id = $2`, [record.kind === 'county' ? record.organization_id : record.home_id, A]))[0]?.name ?? null, preparer: record.prepared_by === ctx.user.id };
  return base;
}

export async function fosterRoutes(app: FastifyInstance) {
  work.installFoster();
  app.addHook('onReady', async () => {
    if (process.env.DISABLE_JOBS === 'true' || process.env.NODE_ENV === 'test' || timer) return;
    timer = every(() => { work.runFosterJobs().catch((e: Error) => app.log.error({ error: e.message }, 'Foster care checks failed')); }, 30 * 60_000);
  });
  const id = (request: { params: unknown }) => uuid.parse((request.params as { id: string }).id);

  // ----- Settings -----
  app.get('/api/foster/settings', async (request) => { const ctx = await requireMember(request); const s = await fosterSettings(ctx.agency.id); return { settings: s, law: LAW, can_edit: ctx.can('setup.agency'), can_rates: ctx.can('foster.pay') }; });
  app.put('/api/foster/settings', async (request) => {
    const n = z.number().int().min(1).max(1000);
    const body = z.object({ license_number: words(60), license_name: words(200), license_from: day.nullable(), licensing_office: maybe(200), supervisor_id: z.string().max(80).nullable(), children_per_worker: n, intake_days: n, plan_update_months: n, first_aid_days: n, preapproval_hours: n, annual_hours: n, child_visit_days: n.nullable(), home_visit_days: n.nullable(), visit_source: maybe(300) }).partial().strict().parse(request.body);
    return { settings: await saveFoster(await requireMember(request), body) };
  });
  app.post('/api/foster/settings/on', async (request) => ({ settings: await turnOn(await requireMember(request), z.object({ license_number: words(60), license_name: words(200), license_from: day, licensing_office: maybe(200), confirmed: z.boolean() }).parse(request.body)) }));
  app.post('/api/foster/settings/off', async (request) => ({ settings: await turnOff(await requireMember(request)) }));

  // ----- One item and its steps -----
  app.get<{ Params: { object: string; id: string } }>('/api/foster/case/:object/:id', async (request) => detail(await requireMember(request), kind.parse(request.params.object), id(request)));
  app.post<{ Params: { object: string; id: string; step: string } }>('/api/foster/case/:object/:id/:step', async (request) => {
    const ctx = await requireMember(request); await on(ctx); const object = kind.parse(request.params.object);
    if (!ctx.can(`${object}.edit`) && !homes.manages(ctx) && !ctx.can('foster.pay')) throw forbidden();
    const { go } = await homes.runFosterStep(ctx, object, STEPS[object], id(request), z.string().max(40).parse(request.params.step), z.record(z.string(), z.unknown()).parse(request.body ?? {}));
    return { go: go ?? null, detail: await detail(ctx, object, id(request)).catch(ifMissing(null)) };
  });
  app.post<{ Params: { id: string } }>('/api/foster/requirements/:id', async (request) => {
    const ctx = await requireMember(request); await on(ctx);
    await homes.decideRequirement(ctx, id(request), z.object({ result: z.enum(['complete', 'failed', 'not_applicable', 'needed']), done_on: day.nullish().transform((v) => v ?? null), expires_on: day.nullish().transform((v) => v ?? null), reference: maybe(200), note: maybe() }).parse(request.body)); return { ok: true };
  });

  /** Where a requirement is worked: the page of its home or placement. */
  app.get('/api/foster/requirements/:id', async (request) => { const ctx = await requireMember(request); await on(ctx); const r = await getRecord(ctx, 'foster_requirement', id(request)); return { path: r.placement_id ? placements.placementPath(String(r.placement_id)) : homes.homePath(String(r.home_id)) }; });

  // ----- Matching -----
  app.get('/api/foster/requests/:id/matches', async (request) => { const ctx = await requireMember(request); await on(ctx); const r = await getRecord(ctx, 'foster_request', id(request)); return { matches: await placements.matchesFor(ctx, r) }; });
  app.post('/api/foster/requests/:id/ask', async (request) => { const ctx = await requireMember(request); await on(ctx); const b = z.object({ home_id: uuid, reason: maybe() }).parse(request.body); await placements.askHome(ctx, id(request), b.home_id, b.reason); return { ok: true }; });
  app.post('/api/foster/offers/:id/answer', async (request) => { const ctx = await requireMember(request); await on(ctx); await placements.answerOffer(ctx, id(request), z.object({ status: z.enum(['accepted', 'declined', 'withdrawn']), decline_reason: maybe(80), note: maybe() }).parse(request.body)); return { ok: true }; });

  // ----- Lists -----
  app.get('/api/foster/homes', async (request) => { const ctx = await requireMember(request); await on(ctx); return { homes: await work.homeList(ctx) }; });
  app.get('/api/foster/due', async (request) => { const ctx = await requireMember(request); await on(ctx); return { items: await work.dueList(ctx) }; });
  app.get('/api/foster/reports', async (request) => { const ctx = await requireMember(request); await on(ctx); const q = z.object({ from: day.optional(), to: day.optional() }).parse(request.query); const today = agencyToday(ctx); const last = addDays(`${today.slice(0, 7)}-01`, -1); const from = q.from ?? `${last.slice(0, 7)}-01`; const to = q.to ?? last; if (to < from) throw badRequest('To cannot be before from.'); return work.reports(ctx, from, to); });
  app.get('/api/foster/member/:id', async (request) => {
    const ctx = await requireMember(request); await on(ctx); const m = await getRecord(ctx, 'member', id(request)); const A = ctx.agency.id; if (!ctx.can('foster_placement.view')) throw forbidden();
    return { placements: await query(`select p.id, p.number, h.name as home, p.start_on::text as start_on, p.end_on::text as end_on, p.end_reason, p.status, (select name from "user" u where u.id = p.worker_id) as worker from o_foster_placement p join o_foster_home h on h.id = p.home_id where p.agency_id = $1 and p.member_id = $2 and p.deleted_at is null order by p.start_on desc nulls first`, [A, m.id]),
      requests: await query(`select id, number, status, urgency, needed_by::text as needed_by from o_foster_request where agency_id = $1 and member_id = $2 and deleted_at is null order by created_at desc`, [A, m.id]) };
  });
  app.post('/api/foster/homes/:id/licensing-file', async (request, reply) => {
    const ctx = await requireMember(request); await on(ctx); const b = z.object({ from: day, to: day, reason: words(500) }).parse(request.body); if (b.to < b.from) throw badRequest('To cannot be before from.');
    const file = await work.licensingFile(ctx, id(request), b.from, b.to, b.reason); return reply.header('content-type', 'application/zip').header('content-disposition', `attachment; filename="${file.name.replace(/["\r\n]/g, '')}"`).send(file.data);
  });

  // ----- Payments -----
  app.post('/api/foster/statements/prepare', async (request) => { const ctx = await requireMember(request); await on(ctx); return money.prepare(ctx, z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) }).parse(request.body).month); });
  app.post('/api/foster/rates/:id/confirm', async (request) => { const ctx = await requireMember(request); await on(ctx); await money.confirmRate(ctx, id(request)); return { ok: true }; });
}
