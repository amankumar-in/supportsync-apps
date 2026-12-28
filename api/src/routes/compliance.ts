// Compliance routes: the steps of each register, the lists around them, and the program. Reading and adding records goes
// through the generic record routes, which obey each register's own row rule.
import { assertClean } from '../modules/documents/storage.js';
import '../modules/guidance/library.js';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { agencyToday } from '../lib/agency-date.js';
import { requireMember, type Ctx } from '../lib/context.js';
import { badRequest, forbidden, ifMissing } from '../lib/errors.js';
import { getRecord } from '../platform/engine.js';
import { query } from '../db/client.js';
import type { RecordRow } from '../platform/types.js';
import { isFictionalOnly, loadAgency, platformInfo } from '../modules/platform-console/tenant-info.js';
import { closeTask } from '../modules/clinical/common.js';
import * as affected from '../modules/compliance/affected.js';
import { logRead, manages, openSteps, runStep, type Register, type Step } from '../modules/compliance/flow.js';
import { grievanceExtras, grievanceSteps } from '../modules/compliance/grievances.js';
import { readLayout } from '../modules/compliance/grievance-layout.js';
import { GRIEVANCE_BY, grievanceLog, grievanceReport } from '../modules/compliance/grievance-report.js';
import { heldAbout } from '../modules/compliance/keeping.js';
import * as evidence from '../modules/compliance/evidence.js';
import { auditSteps, planProblem, planSteps } from '../modules/compliance/chart-audits.js';
import { incidentSteps } from '../modules/compliance/incidents.js';
import { reportsOf } from '../modules/compliance/incident-types.js';
import { INCIDENT_BY, incidentReport } from '../modules/compliance/incident-report.js';
import { licenseOf } from '../modules/compliance/license.js';
import * as notices from '../modules/compliance/notices.js';
import * as plans from '../modules/compliance/plans.js';
import * as privacy from '../modules/compliance/privacy.js';
import * as program from '../modules/compliance/program.js';
import * as requests from '../modules/compliance/requests.js';
import '../modules/compliance/agreements.js';
import '../modules/compliance/auditors.js';
import '../modules/compliance/service-incidents.js';
import { downtimeKit, KIT_PARTS, type KitPart } from '../modules/compliance/downtime.js';
import { LAW, UNCONFIRMED, type ComplianceSettings } from '../modules/compliance/rules.js';
import { saveSettings, settingsFor, unconfirmed } from '../modules/compliance/settings.js';
import * as work from '../modules/compliance/work.js';
import '../modules/compliance/store.js';
import { every, type Job } from '../lib/jobs.js';

const STEPS: Record<Register, Step[]> = { grievance: grievanceSteps, incident_report: incidentSteps, privacy_incident: privacy.privacySteps, records_request: requests.requestSteps, corrective_action: program.actionSteps, corrective_plan: planSteps, chart_audit: auditSteps, legal_hold: program.holdSteps, retention_rule: program.retentionSteps };
const uuid = z.uuid(); const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/); const words = (n = 4000) => z.string().trim().min(1).max(n);
const register = z.enum(['grievance', 'incident_report', 'privacy_incident', 'records_request', 'corrective_action', 'corrective_plan', 'chart_audit', 'legal_hold', 'retention_rule']);
let timer: Job | null = null;

/** People who only reported the incident see their report, not who is affected or what was preserved. */
async function privacyExtras(ctx: Ctx, r: RecordRow) {
  if (!manages(ctx)) return { affected: [], outside: [], clocks: [], evidence: [] };
  const [list, outside, clocks, kept, books, payers] = await Promise.all([affected.affectedOf(ctx, r.id), notices.outsideLines(ctx, r), notices.incidentClocks(ctx, r), evidence.evidenceOf(ctx, r.id),
    query<{ id: string; name: string }>(`select id, name from o_policy where agency_id = $1 and deleted_at is null and status = 'active' and is_runbook order by name limit 1`, [ctx.agency.id]),
    query<{ name: string }>(`select name from o_payer where agency_id = $1 and id = any($2::uuid[]) order by name`, [ctx.agency.id, (r.payer_ids as string[] | null) ?? []])]);
  return { affected: list, outside, clocks, evidence: kept, runbook: books[0] ?? null, contacts: (await settingsFor(ctx.agency.id)).incident_contacts, plans: payers.map((p) => p.name), threshold: LAW.large_breach };
}
async function detail(ctx: Ctx, object: Register, id: string) {
  const record = await getRecord(ctx, object, id, { audit: true });
  const s = await settingsFor(ctx.agency.id);
  const field = ({ grievance: 'grievance_id', incident_report: 'incident_report_id', privacy_incident: 'privacy_incident_id', corrective_plan: 'plan_id', chart_audit: 'chart_audit_id' } as Record<string, string>)[object];
  const planField = ({ grievance: 'grievance_id', incident_report: 'incident_report_id', privacy_incident: 'privacy_incident_id', chart_audit: 'chart_audit_id' } as Record<string, string>)[object];
  const linked = {
    plans: planField && manages(ctx) ? await query(`select a.id, a.number, a.name, a.status, a.due_on::text as due_on, u.name as assignee from o_corrective_plan a left join "user" u on u.id = a.assignee_id where a.agency_id = $1 and a."${planField}" = $2 and a.deleted_at is null order by a.created_at`, [ctx.agency.id, id]) : [],
    actions: field ? await query(`select a.id, a.number, a.action, a.status, a.due_on::text as due_on, u.name as assignee from o_corrective_action a left join "user" u on u.id = a.assignee_id where a.agency_id = $1 and a."${field}" = $2 and a.deleted_at is null order by a.due_on`, [ctx.agency.id, id]) : [],
    appeals: object === 'grievance' ? await query(`select id, number, status, received_on::text as received_on from o_grievance where agency_id = $1 and original_id = $2 and deleted_at is null and subject_user_id is distinct from $3 order by received_on`, [ctx.agency.id, id, ctx.user.id]) : [],
  };
  const extra = object === 'records_request' ? await requests.requestExtras(ctx, record) : object === 'grievance' ? await grievanceExtras(ctx, record)
    : object === 'legal_hold' ? { counts: await program.heldCounts(ctx.agency.id, id) } : object === 'retention_rule' ? await program.retentionExtras(ctx, record) : object === 'privacy_incident' ? await privacyExtras(ctx, record) : object === 'incident_report' ? { reports: reportsOf(record), problem: record.status === 'compliance_review' && record.created_by === ctx.user.id ? 'You wrote this report, so another person must close it.' : null }
    : object === 'corrective_plan' ? { problem: await planProblem(ctx, record) } : {};
  // A step that would be refused for this person is not offered; the page shows why instead.
  const blocked = object === 'records_request' && 'problem' in extra && extra.problem ? ['gather', 'packet', 'release', 'inspected', 'accounting'] : [];
  return { record, steps: (await openSteps(ctx, STEPS[object], record)).filter((x) => !blocked.includes(x.key)), linked, unconfirmed: unconfirmed(s), manages: manages(ctx), can_review: ctx.can('compliance.review_withheld'), ...(object === 'records_request' && ctx.can('compliance.review_withheld') ? { license: await licenseOf(ctx), info_blocking: s.info_blocking_applies } : {}), ...extra };
}

export async function complianceRoutes(app: FastifyInstance) {
  work.installCompliance();
  app.addHook('onReady', async () => {
    if (process.env.DISABLE_JOBS === 'true' || process.env.NODE_ENV === 'test' || timer) return;
    timer = every(() => { work.runComplianceJobs().catch((e: Error) => app.log.error({ error: e.message }, 'Compliance checks failed')); }, 15 * 60_000);
  });

  app.get('/api/compliance/items', async (request) => { const ctx = await requireMember(request); return { items: await work.openItems(ctx, z.object({ mine: z.enum(['true', 'false']).default('false') }).parse(request.query).mine === 'true'), manages: manages(ctx) }; });
  app.get<{ Params: { object: string; id: string } }>('/api/compliance/case/:object/:id', async (request) => detail(await requireMember(request), register.parse(request.params.object), uuid.parse(request.params.id)));
  app.post<{ Params: { object: string; id: string; step: string } }>('/api/compliance/case/:object/:id/:step', async (request) => {
    const ctx = await requireMember(request); const object = register.parse(request.params.object); const id = uuid.parse(request.params.id);
    const { go } = await runStep(ctx, object, STEPS[object], id, z.string().max(40).parse(request.params.step), z.record(z.string(), z.unknown()).parse(request.body ?? {}));
    // A step can hand the item to someone else, after which this person may no longer open it.
    return { go: go ?? null, detail: await detail(ctx, object, id).catch(ifMissing(null)) };
  });

  // ----- Report a concern: everyone who can sign in, whatever their role -----
  const concern = z.object({ category: words(80), what_happened: words(), done_so_far: z.string().max(4000).nullish(), occurred_on: day.nullish(), discovered_at: z.iso.datetime({ offset: true }).nullish(), subject_user_id: z.string().max(80).nullish(), phi_involved: z.enum(['yes', 'no', 'undecided']).nullish(), ongoing: z.boolean().nullish(),
    device: z.string().max(200).nullish(), member_ids: z.array(uuid).max(200).nullish(), document_ids: z.array(uuid).max(50).nullish(), reported_from: z.enum(['staff', 'member', 'family', 'outside']).nullish(), reporter_member_id: uuid.nullish(), reporter_name: z.string().max(200).nullish(), report_method: z.string().max(60).nullish() });
  app.post('/api/compliance/concerns', async (request, reply) => { const ctx = await requireMember(request); reply.code(201); return privacy.reportConcern(ctx, concern.parse(request.body)); });
  app.post('/api/compliance/attempts', async (request, reply) => { const ctx = await requireMember(request); reply.code(201); return privacy.logAttempts(ctx, z.object({ rows: z.array(z.object({ what_happened: words(500), from: day, to: day.nullish(), attempts: z.number().int().min(1).max(100_000_000) })).min(1).max(100) }).parse(request.body).rows); });

  // ----- Members affected -----
  app.post<{ Params: { id: string } }>('/api/compliance/privacy/:id/find', async (request) => ({ found: await affected.findAffected(await requireMember(request), z.object({ user_id: z.string().max(80).nullish(), ip: z.string().max(80).nullish(), object: z.string().max(60).nullish(), from: day, to: day }).parse(request.body)) }));
  app.post<{ Params: { id: string } }>('/api/compliance/privacy/:id/affected', async (request) => { const b = z.object({ member_ids: z.array(uuid).min(1).max(2000), found_by: z.enum(['chosen', 'audit_trail']).default('chosen'), found_on: day.nullish(), found_why: z.string().max(500).nullish() }).parse(request.body); const ctx = await requireMember(request); const id = uuid.parse(request.params.id); const added = await affected.addAffected(ctx, id, b.member_ids, b.found_by, { found: { on: b.found_on, why: b.found_why } }); await notices.syncNotices(ctx, id); return { added }; });
  app.delete<{ Params: { id: string; row: string } }>('/api/compliance/privacy/:id/affected/:row', async (request) => { const ctx = await requireMember(request); const id = uuid.parse(request.params.id); await affected.removeAffected(ctx, id, uuid.parse(request.params.row)); await notices.syncNotices(ctx, id); return { ok: true }; });
  app.get<{ Params: { id: string } }>('/api/compliance/privacy/:id/letter', async (request) => { const ctx = await requireMember(request); if (!manages(ctx)) throw forbidden(); return { letter: notices.noticeDraft(ctx, await getRecord(ctx, 'privacy_incident', uuid.parse(request.params.id))) }; });
  app.post<{ Params: { id: string } }>('/api/compliance/privacy/:id/notices', async (request) => notices.sendMemberNotices(await requireMember(request), uuid.parse(request.params.id), z.object({ row_ids: z.array(uuid).min(1).max(2000), method: words(60), sent_on: day, letter: z.string().max(20_000).nullish(), document_id: uuid.nullish(), safe_note: z.string().max(1000).nullish(), agreed_to_email: z.boolean().nullish(), substitute: z.boolean().nullish() }).parse(request.body)));
  const file = (reply: FastifyReply, f: { name: string; csv: string }) => reply.header('content-type', 'text/csv; charset=utf-8').header('content-disposition', `attachment; filename="${f.name}"`).send(f.csv);
  // The password is asked for first: this list and the evidence name the people affected (SIGNING_ROUTES).
  app.post<{ Params: { id: string } }>('/api/compliance/privacy/:id/affected/report', async (request, reply) => file(reply, await notices.affectedReport(await requireMember(request), uuid.parse(request.params.id))));
  app.post<{ Params: { id: string; row: string } }>('/api/compliance/privacy/:id/evidence/:row', async (request, reply) => { const ctx = await requireMember(request); return file(reply, await evidence.evidenceFile(ctx, await getRecord(ctx, 'privacy_incident', uuid.parse(request.params.id)), uuid.parse(request.params.row))); });
  app.post('/api/compliance/plan-requirements/published', async (request) => plans.addPublishedTerms(await requireMember(request)));

  // ----- Records request items -----
  app.post<{ Params: { id: string; item: string } }>('/api/compliance/records/:id/items/:item', async (request) => ({ items: await requests.decideItem(await requireMember(request), uuid.parse(request.params.id), uuid.parse(request.params.item),
    z.object({ action: z.enum(['include', 'leave_out', 'ask', 'withhold', 'keep']), reason: z.string().max(2000).nullish(), ground: z.string().max(60).nullish(), exception: z.string().max(200).nullish(), reviewer: z.string().max(80).nullish() }).parse(request.body)) }));

  app.get('/api/compliance/reviewers', async (request) => { const ctx = await requireMember(request); return { people: await query(`select u.id, u.name from membership m join role x on x.id = m.role_id join "user" u on u.id = m.user_id where m.agency_id = $1 and m.status = 'active' and 'compliance.review_withheld' = any(held_permissions(m.agency_id, m.user_id)) and m.user_id <> $2 order by u.name`, [ctx.agency.id, ctx.user.id]) }; });

  // ----- Program -----
  const id = (request: { params: unknown }) => uuid.parse((request.params as { id: string }).id);
  app.post('/api/compliance/duties/:id/complete', async (request) => program.completeDuty(await requireMember(request), id(request), z.object({ done_on: day, note: z.string().max(2000).nullish(), document_id: uuid.nullish() }).parse(request.body)));
  app.get('/api/compliance/policies/:id/acks', async (request) => program.policyAcks(await requireMember(request), id(request)));
  app.post('/api/compliance/policies/:id/acknowledge', async (request) => program.acknowledgePolicy(await requireMember(request), id(request)));
  app.post('/api/compliance/policies/:id/publish', async (request) => program.publishPolicy(await requireMember(request), id(request), z.object({ effective_on: day, reack: z.boolean().default(true) }).parse(request.body)));
  app.post('/api/compliance/policies/:id/retire', async (request) => program.retirePolicy(await requireMember(request), id(request)));
  app.post('/api/compliance/holds', async (request, reply) => { reply.code(201); return program.placeHold(await requireMember(request), z.object({ matter: words(200), matter_reference: z.string().max(200).nullish(), ordered_by: words(200), reason: words(), scope: z.enum(['member', 'episode', 'folder', 'agency']), member_id: uuid.nullish(), episode_id: uuid.nullish(), folder_id: uuid.nullish(), from_on: day.nullish(), to_on: day.nullish() }).parse(request.body)); });
  /** The holds over one member, for the people who may know of them. */
  app.get('/api/compliance/holds/of/:id', async (request) => { const ctx = await requireMember(request); if (!manages(ctx) && !ctx.can('compliance.legal_hold')) throw forbidden(); return { holds: await heldAbout(ctx.agency.id, { memberId: id(request) }) }; });
  app.post('/api/compliance/access-reviews', async (request, reply) => { reply.code(201); return program.startAccessReview(await requireMember(request)); });
  app.post('/api/compliance/access-reviews/:id/decide', async (request) => { const b = z.object({ user_id: words(80), decision: z.enum(['keep', 'change', 'remove']), note: z.string().max(1000).nullish() }).parse(request.body); return program.decideAccess(await requireMember(request), id(request), b.user_id, b.decision, b.note ?? null); });
  app.post('/api/compliance/access-reviews/:id/sign', async (request) => program.signAccessReview(await requireMember(request), id(request)));

  // ----- Safety, reports, settings -----
  app.get('/api/compliance/safety', async (request) => ({ members: await work.safetyRegister(await requireMember(request)) }));
  app.post('/api/compliance/safety/:id/reviewed', async (request) => {
    const ctx = await requireMember(request); if (!ctx.can('safety.lift_hold') && !manages(ctx)) throw forbidden(); const m = await getRecord(ctx, 'member', id(request), { system: true });
    const { audit } = await import('../platform/audit.js');
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'safety_reviewed', object: 'member', recordId: m.id, recordLabel: String(m.number), summary: 'Safety hold reviewed', reason: z.object({ note: words(1000) }).parse(request.body).note, ip: ctx.ip, userAgent: ctx.userAgent });
    await closeTask(ctx, `safety_hold:${m.id}:review`); return { ok: true };
  });
  app.get('/api/compliance/reports', async (request) => { const ctx = await requireMember(request); const q = z.object({ from: day.optional(), to: day.optional() }).parse(request.query); const to = q.to ?? agencyToday(ctx); return work.complianceReport(ctx, q.from ?? `${to.slice(0, 4)}-01-01`, to); });
  app.get('/api/compliance/reports/grievances', async (request) => { const ctx = await requireMember(request); const q = z.object({ from: day, to: day, by: z.enum(GRIEVANCE_BY).default('category') }).parse(request.query); return grievanceReport(ctx, q.by, q.from, q.to, agencyToday(ctx)); });
  app.get('/api/compliance/reports/incidents', async (request) => { const ctx = await requireMember(request); const q = z.object({ from: day, to: day, by: z.enum(INCIDENT_BY).default('type') }).parse(request.query); return incidentReport(ctx, q.by, q.from, q.to); });
  // The log names members, so the password is asked for first (RELEASE_ROUTES).
  app.post('/api/compliance/reports/grievance-log', async (request, reply) => { const b = z.object({ from: day, to: day, payer_id: z.uuid().nullish() }).parse(request.body); const f = await grievanceLog(await requireMember(request), b.from, b.to, b.payer_id ?? null); return reply.header('content-type', f.mime).header('cache-control', 'no-store').header('content-disposition', `attachment; filename="${f.name}"`).send(f.bytes); });
  // The plan's own blank: only its headings are read, nothing is kept.
  app.post('/api/compliance/grievance-layout/read', async (request) => { const ctx = await requireMember(request); if (!request.isMultipart()) throw badRequest('Choose the plan’s file.'); const part = await request.file(); if (!part) throw badRequest('Choose the plan’s file.'); const data = await part.toBuffer(); if (part.file.truncated) throw badRequest('This file is too large.'); await assertClean(data); return readLayout(ctx, data, part.filename || 'file'); });
  app.get('/api/compliance/breach-log', async (request) => { const ctx = await requireMember(request); return { rows: await work.breachLog(ctx, z.object({ year: z.coerce.number().int().min(2000).max(2100) }).parse(request.query).year) }; });
  // The kit to print before an outage: procedure, log sheets, blank forms and what is due.
  app.post('/api/compliance/downtime-kit', async (request, reply) => {
    const b = z.object({ parts: z.array(z.enum(Object.keys(KIT_PARTS) as [KitPart, ...KitPart[]])).max(10), sheets: z.number().int().min(1).max(50).default(10) }).parse(request.body); const made = await downtimeKit(await requireMember(request), b);
    return reply.header('content-type', 'application/pdf').header('cache-control', 'no-store').header('content-disposition', `attachment; filename="${made.name}"`).send(Buffer.from(made.bytes));
  });
  app.get('/api/compliance/settings', async (request) => { const ctx = await requireMember(request); const s = await settingsFor(ctx.agency.id); const own = await loadAgency(ctx.agency.id); const { part2Reference, part2SignedOn } = platformInfo(own).agreements; return { part2_clause: { reference: part2Reference, signed_on: part2SignedOn, needed: !isFictionalOnly(own) }, settings: s, law: LAW, unconfirmed: unconfirmed(s), confirmable: UNCONFIRMED, can_edit: manages(ctx) }; });
  app.put('/api/compliance/settings', async (request) => {
    const ctx = await requireMember(request); if (!manages(ctx)) throw forbidden('Your role cannot change compliance settings.');
    const n = z.number().int().min(1).max(1000); const opt = n.nullable();
    const body = z.object({ incident_contacts: z.array(z.object({ role: words(80), name: words(120), phone: words(30), email: z.email().max(200).nullish().or(z.literal('')) })).max(20).optional(), privacy_officer_id: z.string().max(80).nullable(), backup_officer_id: z.string().max(80).nullable(), ack_days: opt, resolution_days: opt, expedited_hours: opt, inspect_business_days: n, copies_days: n, accounting_business_days: n, accounting_leaves_out_tpo: z.boolean(), amendment_days: n, breach_days: n,
      triage_hours_critical: n, triage_hours_other: n, review_business_days: n, fee_per_page: z.number().min(0).nullable(), fee_cap: z.number().min(0).nullable(), fee_source: z.string().max(300).nullable(), plan_escalation_text: z.string().max(4000).nullable(), safety_review_days: n, access_review_months: n.optional(), downtime_steps: z.string().max(20_000).nullish(), signal_times: n.optional(), signal_opens: n.optional(), signal_rows: z.number().int().min(1).max(100_000).optional(), signal_matches: z.number().int().min(1).max(100_000).optional(), vendor_notice_business_days: n, licensed_facility: z.boolean(), info_blocking_applies: z.boolean(), part2_mode: z.boolean(), part2_notice: z.string().trim().max(4000).nullable(), part2_notice_by: z.string().trim().max(200).nullable(), tells_data_owner: z.boolean(), secure_methods: z.array(z.enum(['plan_portal', 'secure_email', 'fax', 'mail', 'in_person', 'phone'])), confirmed: z.array(z.enum(UNCONFIRMED)) }).partial().strict().parse(request.body);
    return { settings: await saveSettings(ctx, body as Partial<ComplianceSettings>) };
  });
}
