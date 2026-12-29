// Medications and orders: the medication pass, orders and their steps, stored medications and counts, the monthly record,
// results and settings. Lists of plain records go through the generic record routes.
import { programNameSql } from '../platform/program-name.js';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { query } from '../db/client.js';
import { agencyToday } from '../lib/agency-date.js';
import { requireMember, type Ctx } from '../lib/context.js';
import { forbidden } from '../lib/errors.js';
import { getRecord, listRecords, picklistOptions } from '../platform/engine.js';
import type { RecordRow } from '../platform/types.js';
import { listSteps } from '../modules/compliance/flow.js';
import { continuedMatches, RESTRICTED_MATCH } from '../modules/meds/chart-check.js';
import { allergyLine, allergyWarnings, continuedOnOrder } from '../modules/meds/safety.js';
import * as orders from '../modules/meds/clinical-orders.js';
import { PANELS, resultLines } from '../modules/meds/panels.js';
import * as doses from '../modules/meds/doses.js';
import * as med from '../modules/meds/med-orders.js';
import * as record from '../modules/meds/record.js';
import { directions, planProblem, amountText, MEASURED } from '../modules/meds/rules.js';
import { medSettings, saveMeds } from '../modules/meds/settings.js';
import * as supply from '../modules/meds/supply.js';
import { installMeds, runMedsJobs } from '../modules/meds/work.js';
import { installOnFile } from '../platform/on-file.js';
import { every, type Job } from '../lib/jobs.js';

const uuid = z.uuid(); const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/); const at = z.iso.datetime({ offset: true }); const words = (n = 500) => z.string().trim().min(1).max(n); const maybe = (n = 1000) => z.string().trim().max(n).nullish().transform((v) => v || null); const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/);
let timer: Job | null = null;
const people = (agencyId: string, permission: string) => query(`select u.id, u.name from membership m join "user" u on u.id = m.user_id join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' and $2 = any(held_permissions(m.agency_id, m.user_id)) order by u.name`, [agencyId, permission]);
const pdf = (reply: FastifyReply, name: string, bytes: Uint8Array | Buffer) => reply.header('content-type', 'application/pdf').header('content-disposition', `attachment; filename="${name.replace(/[^\w .-]/g, '')}"`).header('cache-control', 'no-store').send(Buffer.from(bytes));

const orderBody = z.object({
  member_id: uuid, program_id: uuid, medication_id: uuid.nullish(), replaces_id: uuid.nullish(), name: words(200), strength: maybe(60), route: words(60), dose_amount: z.number().positive().max(100_000), dose_unit: words(40), units_per_dose: z.number().positive().max(100_000).nullish(), stock_unit: maybe(40), instructions: maybe(), indication: words(300),
  schedule: z.enum(['scheduled', 'prn', 'once']), times: z.array(z.string()).max(24).nullish(), repeat: z.enum(['daily', 'weekdays', 'interval', 'monthly']).nullish(), weekdays: z.array(z.number().int()).max(7).nullish(), every_days: z.number().int().min(1).max(365).nullish(), month_day: z.number().int().min(1).max(31).nullish(), start_at: at, end_at: at.nullish(),
  prn_symptoms: maybe(500), prn_min_hours: z.number().positive().max(168).nullish(), prn_max_doses: z.number().int().positive().max(48).nullish(), prn_ability: z.enum(['can', 'symptoms', 'neither']).nullish(), prn_stop_when: maybe(500), method: z.enum(['assisted', 'staff', 'family']), med_class: maybe(60), controlled_schedule: z.enum(['2', '3', '4', '5']).nullish(), two_person: z.boolean().default(false), check_before: z.array(z.string()).max(8).nullish(), hold_when: maybe(500),
  origin: z.enum(['staff', 'written', 'phone', 'label']), prescriber_id: words(80).nullish(), prescriber_name: maybe(160), prescriber_phone: maybe(40), ordered_on: day, read_back: z.boolean().default(false), authorization: z.enum(['court_order', 'guardian', 'not_required', 'emergency']).nullish(), authorization_on: day.nullish(), authorization_expires: day.nullish(), override_reason: maybe(500), sensitive: z.boolean().default(false), notes: maybe(2000),
});
const doseBody = z.object({ order_id: uuid, due_at: at.nullish(), outcome: words(40), at: at.nullish(), amount: z.number().positive().max(100_000).nullish(), site: maybe(60), reason: maybe(500), notified: maybe(200), observed: maybe(), symptoms: maybe(500), prescriber_called_at: at.nullish(), prescriber_directions: maybe(), readings: z.record(z.string(), z.number().nullable()).nullish(), supply_id: uuid.nullish(), second_id: words(80).nullish(), wasted: z.number().min(0).max(100_000).nullish(), paper: z.boolean().default(false), given_by_name: maybe(160) });

export async function medRoutes(app: FastifyInstance) {
  installMeds(); installOnFile();
  app.addHook('onReady', async () => {
    if (process.env.DISABLE_JOBS === 'true' || process.env.NODE_ENV === 'test' || timer) return;
    timer = every(() => runMedsJobs().catch((e: Error) => app.log.error({ error: e.message }, 'Medication checks failed')), 5 * 60_000);
  });
  const id = (request: { params: unknown }) => uuid.parse((request.params as { id: string }).id);

  // ----- Settings -----
  app.get('/api/meds/settings', async (request) => { const ctx = await requireMember(request); return { settings: await medSettings(ctx.agency.id), can_edit: ctx.can('setup.agency'), managers: await people(ctx.agency.id, 'meds.manage'), prescribers: await people(ctx.agency.id, 'orders.sign'), programs: await query(`select id, name from o_program where agency_id = $1 and deleted_at is null order by name`, [ctx.agency.id]) }; });
  app.put('/api/meds/settings', async (request) => {
    const ctx = await requireMember(request); const minutes = z.number().int().min(0).max(1440).nullable();
    const body = z.object({ on: z.boolean(), programs: z.array(uuid).max(200), manager_id: z.string().nullable(), before_minutes: minutes, after_minutes: minutes, follow_up_minutes: minutes, second_check: z.boolean(), community_care: z.boolean(), phone_sign_days: z.number().int().min(1).max(90).nullable(), refill_days: z.number().int().min(0).max(60), injection_reminder_days: z.number().int().min(1).max(60), results_reviewer_id: z.string().nullable(), result_release: z.enum(['after_review', 'immediate']), result_release_by_type: z.object({ lab: z.enum(['after_review', 'immediate']).nullish(), imaging: z.enum(['after_review', 'immediate']).nullish(), point_of_care: z.enum(['after_review', 'immediate']).nullish() }).strict(), overdue_days: z.number().int().min(1).max(365) }).partial().strict().parse(request.body);
    return { settings: await saveMeds(ctx, body) };
  });

  // ----- Medication pass -----
  app.get('/api/meds/pass', async (request) => {
    const ctx = await requireMember(request); const q = z.object({ day: day.optional(), program_id: uuid.optional() }).parse(request.query); const on = q.day ?? agencyToday(ctx); const { settings, members, restricted } = await doses.pass(ctx, { day: on, program_id: q.program_id ?? null });
    return { day: on, today: agencyToday(ctx), members, restricted, window: { before: settings.before_minutes, after: settings.after_minutes }, community_care: settings.community_care, can: { give: ctx.can('meds.give'), inject: ctx.can('meds.inject'), manage: ctx.can('meds.manage'), order: med.works(ctx) && ctx.can('med_order.create') }, confirm: (await doses.waitingForMe(ctx)).length };
  });
  app.get('/api/meds/confirm', async (request) => { const ctx = await requireMember(request); return { items: await doses.waitingForMe(ctx) }; });
  app.post('/api/meds/confirm', async (request) => {
    const ctx = await requireMember(request); const b = z.object({ kind: z.enum(['dose', 'movement', 'count']), id: uuid, agree: z.boolean(), reason: maybe(500) }).parse(request.body);
    if (b.kind === 'count') await supply.confirmCount(ctx, b.id, b.agree, b.reason); else await supply.witness(ctx, b.kind, b.id, b.agree, b.reason); return { ok: true };
  });
  app.post('/api/meds/doses', async (request) => { const ctx = await requireMember(request); return { dose: await doses.recordDose(ctx, doseBody.parse(request.body)) }; });
  app.post('/api/meds/doses/:id/effect', async (request) => { const ctx = await requireMember(request); await doses.recordEffect(ctx, id(request), z.object({ effect: z.enum(['effective', 'partly', 'not_effective']), note: words(1000) }).parse(request.body)); return { ok: true }; });
  app.post('/api/meds/doses/:id/observed', async (request) => { const ctx = await requireMember(request); await doses.recordObserved(ctx, id(request), z.object({ observed: words(1000) }).parse(request.body).observed); return { ok: true }; });
  app.post('/api/meds/doses/:id/correct', async (request) => { const ctx = await requireMember(request); await doses.correctDose(ctx, id(request), z.object({ reason: words(500) }).parse(request.body).reason); return { ok: true }; });

  // ----- Medication orders -----
  app.get('/api/meds/form', async (request) => {
    const ctx = await requireMember(request); const q = z.object({ member_id: uuid.optional() }).parse(request.query); const s = await medSettings(ctx.agency.id); const A = ctx.agency.id;
    if (q.member_id) await getRecord(ctx, 'member', q.member_id);
    return { settings: s, allergies: q.member_id ? await allergyLine(ctx, q.member_id) : null, prescribers: await people(A, 'orders.sign'), staff: await people(A, 'meds.give'), programs: await query(`select id, name from o_program where agency_id = $1 and id = any($2::uuid[]) and deleted_at is null order by name`, [A, s.programs]),
      in_program: q.member_id ? (await query<{ program_id: string }>(`select program_id from o_episode where agency_id = $1 and member_id = $2 and deleted_at is null and closed_on is null and stage <> 'closed'`, [A, q.member_id])).map((r) => r.program_id) : [],
      medications: q.member_id && ctx.can('medication.view') ? (await listRecords(ctx, 'medication', { filters: [{ field: 'member_id', op: 'eq', value: q.member_id }, { field: 'status', op: 'in', value: ['active', 'on_hold'] }], pageSize: 200 })).records.filter((m) => ctx.can('phi.sensitive') || m.sensitive !== true) : [] };
  });
  app.post('/api/meds/check', async (request) => { const ctx = await requireMember(request); const b = z.object({ member_id: uuid, name: words(200), replaces_id: uuid.nullish(), medication_id: uuid.nullish() }).parse(request.body); return { warnings: await med.checkMedication(ctx, b.member_id, b.name, b), by_hand: (await allergyLine(ctx, b.member_id, b.name)).by_hand }; });
  app.post('/api/meds/directions', async (request) => {
    const ctx = await requireMember(request); const b = orderBody.pick({ route: true, dose_amount: true, dose_unit: true, units_per_dose: true, stock_unit: true, schedule: true, times: true, repeat: true, weekdays: true, every_days: true, month_day: true, start_at: true, end_at: true, prn_symptoms: true, prn_min_hours: true, prn_max_doses: true }).parse(request.body);
    const plan = med.planOf(b); const problem = planProblem(plan); if (problem) return { text: null, problem };
    if (b.schedule === 'prn' && !(b.prn_symptoms && b.prn_min_hours && b.prn_max_doses)) return { text: null, problem: null };
    const label = async (list: string, v: string) => (await picklistOptions(ctx.agency.id, list)).find((o) => o.value === v)?.label ?? v; return { text: directions({ ...plan, ...b } as Parameters<typeof directions>[0], await label('med_unit', b.dose_unit), await label('med_route', b.route), MEASURED.includes(b.dose_unit) && b.units_per_dose && b.stock_unit ? amountText(b.units_per_dose, await label('med_unit', b.stock_unit)) : undefined), problem: null };
  });
  app.post('/api/meds/orders', async (request) => { const ctx = await requireMember(request); return { record: await med.createMedOrder(ctx, orderBody.parse(request.body)) }; });
  const userName = async (x: unknown) => (x ? (await query<{ name: string }>(`select name from "user" where id = $1`, [x]))[0]?.name ?? null : null);
  app.get('/api/meds/orders/:id', async (request) => {
    const ctx = await requireMember(request); const r = await getRecord(ctx, med.MED_ORDER, id(request), { audit: true }); const s = await medSettings(ctx.agency.id); const A = ctx.agency.id;
    const link = async (x: unknown) => (x ? (await query(`select id, number, status from o_med_order where agency_id = $1 and id = $2`, [A, x]))[0] ?? null : null);
    return { record: r, reasons: continuedOnOrder(r, await userName(r.entered_by)), allergies: await allergyLine(ctx, String(r.member_id), String(r.name)), allergy_warnings: ['unsigned', 'unchecked', 'active', 'held'].includes(String(r.status)) ? (await allergyWarnings(ctx, String(r.member_id), String(r.name))).map((w) => w.text) : [], continued: med.works(ctx) && ctx.can('med_order.create') ? (await continuedMatches(A, r.id)).map((m) => ({ text: RESTRICTED_MATCH, reason: m.reason })) : [], steps: med.works(ctx) ? await listSteps(ctx, med.medSteps, r as RecordRow, s) : [], can_change: med.works(ctx) && ctx.can('med_order.create') && ['active', 'held'].includes(String(r.status)) && s.on, manages: ctx.can('meds.manage'), gives: ctx.can('meds.give'), replaces: await link(r.replaces_id), replaced_by: await link(r.replaced_by_id),
      doses: await query(`select ${doses.DOSE_COLUMNS}, d.corrected, d.correct_reason from o_med_dose d where d.agency_id = $1 and d.order_id = $2 and d.deleted_at is null order by d.at desc limit 200`, [A, r.id]),
      supplies: ctx.can('med_supply.view') ? await query(`select id, number, on_hand, unit, expires_on::text as expires_on, status from o_med_supply where agency_id = $1 and deleted_at is null and member_id = $2 and (order_id = $3 or lower(name) = lower($4)) order by created_at desc`, [A, r.member_id, r.id, r.name]) : [] };
  });
  app.post('/api/meds/orders/:id/steps/:step', async (request) => { const ctx = await requireMember(request); return med.runMedStep(ctx, id(request), (request.params as { step: string }).step, z.record(z.string(), z.unknown()).parse(request.body ?? {}), await medSettings(ctx.agency.id)); });
  app.get('/api/meds/orders/:id/containers', async (request) => {
    const ctx = await requireMember(request); supply.gives(ctx); const o = await getRecord(ctx, med.MED_ORDER, id(request));
    return { containers: await doses.containersFor(ctx, o), reasons: continuedOnOrder(o, await userName(o.entered_by)), staff: await people(ctx.agency.id, 'meds.give'), allergies: await allergyLine(ctx, String(o.member_id), String(o.name)), allergy_warnings: (await allergyWarnings(ctx, String(o.member_id), String(o.name))).map((w) => w.text) };
  });

  // ----- The monthly record -----
  app.get('/api/meds/record/:id', async (request) => { const ctx = await requireMember(request); const q = z.object({ month: month.optional() }).parse(request.query); return { ...(await record.marMonth(ctx, id(request), q.month ?? agencyToday(ctx).slice(0, 7))), can: { give: ctx.can('meds.give'), manage: ctx.can('meds.manage'), order: med.works(ctx) && ctx.can('med_order.create') } }; });
  app.get('/api/meds/record/:id/pdf', async (request, reply) => { const ctx = await requireMember(request); const q = z.object({ month, blank: z.enum(['true', 'false']).default('false') }).parse(request.query); return pdf(reply, `Medication ${q.blank === 'true' ? 'log' : 'record'} ${q.month}.pdf`, await record.marPdf(ctx, id(request), q.month, q.blank === 'true')); });
  app.get('/api/meds/reports', async (request) => { const ctx = await requireMember(request); const q = z.object({ from: day, to: day }).parse(request.query); return record.reports(ctx, q.from, q.to); });

  // ----- Stored medications and counts -----
  app.get('/api/meds/stored', async (request) => { const ctx = await requireMember(request); return { rows: await record.stored(ctx), can: { give: ctx.can('meds.give'), manage: ctx.can('meds.manage') } }; });
  app.post('/api/meds/stored', async (request) => {
    const ctx = await requireMember(request);
    const b = z.object({ member_id: uuid.nullish(), order_id: uuid.nullish(), program_id: uuid, site_id: uuid.nullish(), name: words(200), strength: maybe(60), unit: words(40), controlled_schedule: z.enum(['2', '3', '4', '5']).nullish(), quantity: z.number().positive().max(1_000_000), received_on: day, rx_number: maybe(60), pharmacy: maybe(160), prescriber_name: maybe(160), filled_on: day.nullish(), expires_on: day.nullish(), refills: z.number().int().min(0).max(99).nullish(), lot_number: maybe(60), storage: maybe(160), custody: maybe(), second_id: words(80).nullish() }).parse(request.body);
    return { record: await supply.receive(ctx, b) };
  });
  app.get('/api/meds/stored/:id', async (request) => {
    const ctx = await requireMember(request); const r = await getRecord(ctx, supply.SUPPLY, id(request), { audit: true });
    return { record: r, can: { give: ctx.can('meds.give'), manage: ctx.can('meds.manage') }, staff: await people(ctx.agency.id, 'meds.give'), entries: await query(`select m.id, m.type, m.quantity, m.balance, m.at, m.reason, m.given_to, m.witness_status, (select name from "user" u where u.id = m.by_id) as by_name, (select name from "user" u where u.id = m.witness_id) as witness from o_med_movement m where m.agency_id = $1 and m.supply_id = $2 and m.deleted_at is null order by m.at desc, m.created_at desc`, [ctx.agency.id, r.id]) };
  });
  app.post('/api/meds/stored/:id/entries', async (request) => { const ctx = await requireMember(request); await supply.moveSupply(ctx, id(request), z.object({ type: z.enum(['wasted', 'returned', 'destroyed', 'released', 'brought_back', 'count']), quantity: z.number().min(0).max(1_000_000), second_id: words(80).nullish(), reason: maybe(500), given_to: maybe(160) }).parse(request.body)); return { ok: true }; });
  app.get('/api/meds/counts/sheet', async (request) => { const ctx = await requireMember(request); const q = z.object({ program_id: uuid, site_id: uuid.optional() }).parse(request.query); return { rows: await supply.countSheet(ctx, q.program_id, q.site_id ?? null), staff: await people(ctx.agency.id, 'meds.give') }; });
  app.post('/api/meds/counts', async (request) => { const ctx = await requireMember(request); return supply.saveCount(ctx, z.object({ program_id: uuid, site_id: uuid.nullish(), second_id: words(80), recounted: z.boolean().default(false), lines: z.array(z.object({ supply_id: uuid, counted: z.number().min(0).max(1_000_000) })).max(1000) }).parse(request.body)); });
  app.post('/api/meds/counts/:id/resolve', async (request) => { const ctx = await requireMember(request); await supply.resolveCount(ctx, id(request), z.object({ resolution: words(1000) }).parse(request.body).resolution); return { ok: true }; });

  // ----- Lab, imaging, equipment and service orders -----
  app.get('/api/orders/form', async (request) => {
    const ctx = await requireMember(request); const q = z.object({ member_id: uuid.optional() }).parse(request.query); const A = ctx.agency.id; if (q.member_id) await getRecord(ctx, 'member', q.member_id);
    const listed = await query<{ id: string | null; name: string; type: string; loinc_code: string | null }>(`select id, name, type, code, loinc_code, unit, reference_range, specimen, fasting, questions, due_days::int as due_days from o_order_item where agency_id = $1 and deleted_at is null and active is not false order by name`, [A]);
    // The common lab panels can be ordered before the agency has made its own order list: offered unless the list already holds them.
    const panels = PANELS.filter((x) => !listed.some((i) => i.type === 'lab' && (i.loinc_code?.trim() === x.loinc_code || i.name.trim().toLowerCase() === x.name.toLowerCase()))).map((x) => ({ id: null, name: x.name, type: 'lab', code: null, loinc_code: x.loinc_code, unit: null, reference_range: null, specimen: null, fasting: null, questions: null, due_days: null }));
    return { prescribers: await people(A, 'orders.sign'), items: [...listed, ...panels].sort((x, y) => x.name.localeCompare(y.name)), sets: await query(`select id, name, type, item_ids, reason from o_order_set where agency_id = $1 and deleted_at is null and active is not false order by name`, [A]),
      episodes: q.member_id ? await query(`select e.id, e.number, ${programNameSql('p', 'e.member_id', 'e')} as program, e.care_manager_id from o_episode e left join o_program p on p.id = e.program_id where e.agency_id = $1 and e.member_id = $2 and e.deleted_at is null and e.stage <> 'closed' order by e.created_at desc`, [A, q.member_id]) : [],
      diagnoses: q.member_id && ctx.can('diagnosis.view') ? await query(`select id, code, description from o_diagnosis where agency_id = $1 and member_id = $2 and deleted_at is null and status = 'active' ${ctx.can('phi.sensitive') ? '' : 'and sensitive is not true'} order by is_primary desc nulls last, description`, [A, q.member_id]) : [] };
  });
  // Results that arrived and belong to no order yet: the outside records that still hold one, in the one review queue.
  const unmatched = async (ctx: Ctx) => {
    if (!ctx.can('outside_record.view')) return null;
    const records: RecordRow[] = [];
    for (let page = 1; ; page++) { const got = await listRecords(ctx, 'outside_record', { filters: [{ field: 'status', op: 'in', value: ['unmatched', 'review'] }], sort: [{ field: 'received_at', dir: 'desc' }], page, pageSize: 200 }); records.push(...got.records); if (got.records.length < 200) break; }
    const items = records.length ? await query<{ record_id: string; name: string; restricted: boolean; order_number: string | null }>(`select record_id, entry->>'name' as name, restricted, entry->'data'->>'order_number' as order_number from outside_item where agency_id = $1 and record_id = any($2::uuid[]) and kind = 'result' and state = 'open' order by position`, [ctx.agency.id, records.map((r) => r.id)]) : [];
    return records.flatMap((r) => {
      const mine = items.filter((i) => i.record_id === r.id); if (!mine.length) return [];
      const shown = mine.filter((i) => !i.restricted || ctx.can('phi.sensitive'));
      return [{ id: r.id, number: r.number, received_at: r.received_at, sender: r.sender, person_name: r.person_name, member: (r._labels as Record<string, string> | undefined)?.member_id ?? null, tests: shown.map((i) => i.name), restricted: mine.length - shown.length, order_number: mine.find((i) => i.order_number)?.order_number ?? null }];
    });
  };
  app.get('/api/orders/unmatched', async (request) => { const ctx = await requireMember(request); if (!ctx.can('clinical_order.view')) throw forbidden(); const rows = await unmatched(ctx); if (!rows) throw forbidden('Your role does not allow you to open outside records.'); return { rows }; });
  app.get('/api/orders', async (request) => {
    const ctx = await requireMember(request); if (!ctx.can('clinical_order.view')) throw forbidden(); const today = agencyToday(ctx);
    const q = z.object({ tab: z.enum(['sign', 'open', 'review', 'overdue', 'closed']).default('open'), mine: z.enum(['true', 'false']).default('false'), member_id: uuid.optional(), search: z.string().max(120).optional() }).parse(request.query);
    const rows: RecordRow[] = []; const closed = q.tab === 'closed';
    for (let page = 1; ; page++) { const got = await listRecords(ctx, orders.ORDER, { q: q.search, filters: [{ field: 'status', op: 'in', value: closed ? ['completed', 'cancelled'] : ['unsigned', 'ordered', 'collected', 'in_process', 'partial', 'final', 'corrected'] }, ...(q.member_id ? [{ field: 'member_id', op: 'eq' as const, value: q.member_id }] : [])], sort: [{ field: 'ordered_on', dir: 'desc' }], page, pageSize: 200 }); rows.push(...got.records); if (got.records.length < 200 || (closed && rows.length >= 1000)) break; }
    const mine = q.mine === 'true' ? rows.filter((r) => r.ordered_by === ctx.user.id || r.responsible_id === ctx.user.id) : rows; const flags = await orders.orderFlags(ctx, mine.map((r) => r.id));
    const tabOf = (r: RecordRow) => (closed ? 'closed' : r.status === 'unsigned' ? 'sign' : ['final', 'corrected'].includes(String(r.status)) || (r.status === 'partial' && flags[r.id] === 'critical') ? 'review' : r.due_on && med.day(r.due_on)! < today ? 'overdue' : 'open');
    const all = mine.map((r) => ({ ...r, tab: tabOf(r), flag: flags[r.id] ?? null })); const rank = (f: unknown) => ['critical', 'abnormal', 'high', 'low'].indexOf(String(f)) + 1 || 9;
    const shown = all.filter((r) => r.tab === q.tab); if (q.tab === 'review') shown.sort((a, b) => rank(a.flag) - rank(b.flag));
    return { rows: shown, counts: closed ? null : Object.fromEntries(['sign', 'open', 'review', 'overdue'].map((t) => [t, all.filter((r) => r.tab === t).length])), unmatched: q.member_id || closed ? null : (await unmatched(ctx))?.length ?? null, can_create: ctx.can('clinical_order.create') };
  });
  app.post('/api/orders', async (request) => {
    const ctx = await requireMember(request); const item = z.object({ item_id: uuid.nullish(), name: words(200), code: maybe(40), loinc_code: maybe(20), unit: maybe(40), reference_range: maybe(80), specimen: maybe(160) });
    const b = z.object({ member_id: uuid, episode_id: uuid.nullish(), type: z.enum(['lab', 'imaging', 'equipment', 'point_of_care', 'service']), priority: z.enum(['routine', 'urgent', 'stat']).default('routine'), items: z.array(item).max(50), diagnosis_ids: z.array(uuid).max(12).default([]), reason: maybe(500), fasting: z.boolean().default(false), instructions: maybe(), answers: z.array(z.object({ question: z.string().max(500), answer: z.string().max(1000) })).max(50).default([]), organization_id: uuid.nullish(), performer_name: maybe(160), ordered_by: words(80).nullish(), ordering_name: maybe(160), ordered_on: day, responsible_id: words(80), due_on: day.nullish(), collect_here: z.boolean().default(false), repeat_every: z.number().int().min(1).max(52).nullish(), repeat_unit: z.enum(['week', 'month']).nullish(), repeat_until: day.nullish(), document_id: uuid.nullish(), monitoring_id: uuid.nullish(), sensitive: z.boolean().default(false), notes: maybe(2000) }).parse(request.body);
    // A test that is still on its way is asked about before it is ordered again (platform/on-file.ts).
    const asked = await orders.askAboutOpenOrder(ctx, b.member_id, b.items.map((i) => i.name));
    const record = await orders.createOrder(ctx, b); await asked?.after?.(record);
    return { record };
  });
  app.get('/api/orders/:id', async (request) => {
    const ctx = await requireMember(request); const r = await getRecord(ctx, orders.ORDER, id(request), { audit: true }); const A = ctx.agency.id; const s = await medSettings(A);
    const results = ctx.can('lab_result.view') ? await query(`select t.id, t.test_name, t.value, t.unit, t.reference_range, t.flag, t.collected_on::text as collected_on, t.resulted_on::text as resulted_on, t.lab_name, t.result_status, t.review, t.reviewed_at, (select name from "user" u where u.id = t.reviewed_by) as reviewer, t.review_comment, t.released_at, t.member_comment, t.withheld_reason, t.replaced_by_id, t.lot_number, t.document_id, t.sensitive from o_lab_result t where t.agency_id = $1 and t.order_id = $2 and t.deleted_at is null order by (t.replaced_by_id is not null), t.created_at`, [A, r.id]) : [];
    const outside = !r.ordered_by; const waiting = ['partial', 'final', 'corrected'].includes(String(r.status));
    const received = ctx.can('outside_record.view') ? await query(`select distinct o.id, o.number, o.received_at, o.sender from outside_item i join o_outside_record o on o.id = i.record_id and o.agency_id = i.agency_id where i.agency_id = $1 and i.target_id = $2 and i.kind = 'result' and o.deleted_at is null order by o.received_at`, [A, r.id]) : [];
    return { record: r, results, received, result_lines: resultLines((r.items as orders.Item[] | null) ?? []), lab: r.type === 'lab' ? await orders.labLink(ctx, r.organization_id) : null, steps: orders.worksOrders(ctx) || orders.reviews(ctx) ? await listSteps(ctx, orders.orderSteps, r as RecordRow, s) : [], outside, can_result: orders.worksOrders(ctx) && ctx.can('lab_result.create') && ['lab', 'imaging', 'point_of_care'].includes(String(r.type)) && !['unsigned', 'cancelled'].includes(String(r.status)), can_review: waiting && (orders.reviews(ctx) || (outside && orders.worksOrders(ctx))), signs: orders.reviews(ctx),
      standing: r.standing_id ? (await query(`select id, number, status from o_clinical_order where id = $1`, [r.standing_id]))[0] ?? null : null, next_orders: await query(`select id, number, status, ordered_on::text as ordered_on from o_clinical_order where agency_id = $1 and standing_id = $2 and deleted_at is null order by ordered_on desc`, [A, r.id]) };
  });
  app.post('/api/orders/:id/steps/:step', async (request) => { const ctx = await requireMember(request); return orders.runOrderStep(ctx, id(request), (request.params as { step: string }).step, z.record(z.string(), z.unknown()).parse(request.body ?? {})); });
  app.post('/api/orders/:id/results', async (request) => { const ctx = await requireMember(request); const b = z.object({ lines: z.array(z.object({ test_name: words(200), loinc_code: maybe(20), value: words(2000), unit: maybe(40), reference_range: maybe(80), flag: words(40) })).max(100), status: z.enum(['partial', 'final', 'corrected']), collected_on: day.nullish(), resulted_on: day, lab_name: maybe(160), lot_number: maybe(60), kit_expires_on: day.nullish(), document_id: uuid.nullish(), notes: maybe(2000) }).parse(request.body); return { record: await orders.enterResults(ctx, id(request), b) }; });
  app.post('/api/orders/:id/review', async (request) => { const ctx = await requireMember(request); const b = z.object({ comment: maybe(2000), outside_provider: maybe(160), release: z.boolean(), member_comment: maybe(1000), withheld_reason: maybe(500), follow_up: maybe(200), follow_up_by: words(80).nullish(), follow_up_due: day.nullish() }).parse(request.body); return { record: await orders.reviewResults(ctx, id(request), b) }; });
  const file = (path: string, make: (ctx: Ctx, orderId: string) => Promise<{ bytes: Uint8Array; name: string }>) => app.get(path, async (request, reply) => { const { bytes, name } = await make(await requireMember(request), id(request)); return pdf(reply, name, bytes); });
  file('/api/orders/:id/requisition', orders.requisition); file('/api/orders/:id/labels', orders.specimenLabels);
  // How one test has moved over time.
  app.get('/api/orders/trend/:id', async (request) => { const ctx = await requireMember(request); const q = z.object({ test: words(200) }).parse(request.query); await getRecord(ctx, 'member', id(request)); if (!ctx.can('lab_result.view')) throw forbidden(); return { rows: await query(`select id, value, unit, reference_range, flag, coalesce(collected_on, resulted_on)::text as day from o_lab_result where agency_id = $1 and member_id = $2 and lower(test_name) = lower($3) and deleted_at is null and replaced_by_id is null and coalesce(collected_on, resulted_on) is not null ${ctx.can('phi.sensitive') ? '' : 'and sensitive is not true'} order by coalesce(collected_on, resulted_on)`, [ctx.agency.id, id(request), q.test]) }; });
}
