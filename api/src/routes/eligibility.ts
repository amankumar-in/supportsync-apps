// Insurance eligibility: run a check for one member, run many as a batch, record a check made by
// hand, and read the history. The contract for screens is in docs/api/eligibility.md.
import '../modules/eligibility/settings.js';
import { finderPayer } from '../modules/eligibility/medicare-number.js';
import '../modules/eligibility/coverage.js';
import { coverageStandings } from '../modules/eligibility/questions.js';
import { now } from '../lib/clock.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import '../modules/eligibility/events.js';
import '../modules/eligibility/member-ids.js';
import { query } from '../db/client.js';
import { env } from '../env.js';
import { assertCan, isUuid, requireMember, type Ctx } from '../lib/context.js';
import { badRequest, notFound } from '../lib/errors.js';
import { audit } from '../platform/audit.js';
import { getRecord, listRecords } from '../platform/engine.js';
import { lookupSteps } from '../modules/eligibility/lookup-steps.js';
import { coverageInUseSql, verifiedSinceSql } from '../modules/eligibility/in-use.js';
import { statusLabels } from '../modules/eligibility/changes.js';
import { benefitCodes, rejectReasons, serviceTypes } from '../modules/eligibility/codes.js';
import { parseResponse, summarize271 } from '../modules/eligibility/parse271.js';
import {
  cancelBatch, createBatch, FILE_STATES, eligibilitySettings, isRealDate, recordManualCheck, retryBatch, runCheck, startEligibilityJobs, stopEligibilityJobs, todayIn, transportFor, type RunResult,
} from '../modules/eligibility/service.js';
import * as reviews from '../modules/eligibility/reviews.js';
import { batchFiles, markFileSent, messageContent, reviewUnmatched, takeEligibilityFile, unmatchedAnswers } from '../modules/eligibility/batch-files.js';
import { coverageWarnings } from '../modules/eligibility/order.js';
import { simulatorGuide } from '../modules/eligibility/simulator.js';

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter the date as YYYY-MM-DD.').refine(isRealDate, 'Enter a real calendar date.');
const serviceTypeCodes = z.array(z.string().regex(/^[A-Za-z0-9]{1,2}$/, 'Choose a valid service type.')).max(20).optional();
const uuid = (label: string) => z.string().refine(isUuid, `Choose ${label}.`);

const present = (result: RunResult) => ({
  check: result.check,
  statusLabel: statusLabels[String(result.check.status)] ?? String(result.check.status),
  summary: result.summary,
  changes: result.changes,
  duplicate: result.duplicate,
  taskId: result.taskId,
});

/** The columns a history list needs; the raw messages and full answer are left for the single-check view. */
const LIST_COLUMNS = `c.id, c.number, c.member_id, c.payer_id, c.coverage_id, c.service_date, c.service_date_to, c.service_type, c.status, c.method, c.active, c.headline, c.plan_name, c.managed_care_plan,
  c.coverage_start, c.coverage_end, c.aid_code, c.county_code, c.share_of_cost, c.pcp, c.other_coverage, c.medicare, c.trace_number, c.reject_reason, c.reject_fix, c.reject_code,
  c.has_changes, c.change_summary, c.changes, c.previous_check_id, c.task_id, c.batch_id, c.run_by, c.scheduled_by, c.route_approved_by, c.run_at, c.run_reason, c.attempts, c.duration_ms, c.evidence_note, c.evidence_reference, c.evidence_document_id, c.corrects_id, c.correction_reason, c.replaced_by_id, c.created_at`;

async function history(ctx: Ctx, memberId: string, limit: number, payerId?: string) {
  const params: unknown[] = [ctx.agency.id, memberId, limit];
  if (payerId) params.push(payerId);
  const rows = await query<Record<string, unknown>>(
    `select ${LIST_COLUMNS}, p.name as payer_name, u.name as run_by_name
       from o_eligibility_check c left join o_payer p on p.id = c.payer_id left join "user" u on u.id = c.run_by
      where c.agency_id = $1 and c.member_id = $2 and c.deleted_at is null ${payerId ? 'and c.payer_id = $4' : ''}
      order by c.run_at desc nulls last, c.created_at desc limit $3`,
    params,
  );
  return rows.map((row) => ({ ...row, status_label: statusLabels[String(row.status)] ?? String(row.status) }));
}

export async function eligibilityRoutes(app: FastifyInstance) {
  // Everything a screen needs to draw its controls.
  app.get('/api/eligibility/options', async (request) => {
    const ctx = await requireMember(request);
    const settings = eligibilitySettings(ctx);
    const payers = await query<Record<string, unknown>>(`select id, name, short_name, type, eligibility_transport, eligibility_transport_next, eligibility_transport_from, provider_portal_url from o_payer where agency_id = $1 and deleted_at is null and coalesce(status, 'active') = 'active' order by name`, [ctx.agency.id]);
    const programs = await query<{ id: string; name: string }>(`select id, name from o_program where agency_id = $1 and deleted_at is null order by name`, [ctx.agency.id]);
    // Payers that take batch files, so that the start of a run can offer the choice.
    const takesFiles = new Set((await query<{ payer_id: string }>(`select payer_id from o_exchange_connection where agency_id = $1 and deleted_at is null and coalesce(status, 'active') = 'active' and '270' = any(string_to_array(translate(coalesce(transactions::text, ''), '[]{}" ', ''), ','))`, [ctx.agency.id])).map((r) => r.payer_id));
    return {
      canRun: ctx.can('eligibility.run'),
      today: todayIn(ctx.agency.timezone),
      /** Shown only where it is on, the connection offers it and this person may. */
      findsMedicareNumber: ctx.can('eligibility.medicare_number') && ctx.can('eligibility.run') && Boolean(await finderPayer(ctx)),
      settings: { medicareNumberLookup: settings.medicareNumberLookup, recheckDays: settings.recheckDays, monthlyRecheck: settings.monthlyRecheck, appointmentDays: settings.appointmentDays, fallbackAssigneeId: settings.fallbackAssigneeId, defaultServiceTypes: settings.defaultServiceTypes, transport: settings.transport, quietKinds: settings.quietKinds, agingDays: settings.agingDays, duplicateMinutes: settings.duplicateMinutes, timeoutSeconds: settings.timeoutSeconds, monthlyDay: settings.monthlyDay, runHour: settings.runHour, freshDays: settings.freshDays, perMinute: settings.perMinute, askFrom: settings.askFrom, askTo: settings.askTo, notifyIds: settings.notifyIds },
      programs: ctx.can('setup.agency') ? programs : [], rules: ctx.can('setup.agency') ? settings.rules : [],
      statuses: Object.entries(statusLabels).map(([value, label]) => ({ value, label })),
      serviceTypes: Object.entries(serviceTypes).map(([value, label]) => ({ value, label })),
      benefitCodes: Object.entries(benefitCodes).map(([value, label]) => ({ value, label })),
      rejectReasons: Object.entries(rejectReasons).map(([code, r]) => ({ code, meaning: r.meaning, fix: r.fix })),
      payers: payers.map((p) => {
        const transport = transportFor(p, settings);
        return { steps: lookupSteps(String(p.name)), id: p.id, name: p.name, shortName: p.short_name, type: p.type, transport, manual: transport === 'manual', simulated: transport === 'simulator', portalUrl: p.provider_portal_url, takesFiles: takesFiles.has(String(p.id)) };
      }),
      /** Shown only while the simulator is in use, so testers know which member gives which answer. */
      simulator: payers.some((p) => transportFor(p, settings) === 'simulator') ? { notice: 'Answers come from the built-in simulator. They are fictional and are not real eligibility results.', guide: simulatorGuide } : null,
    };
  });

  app.get('/api/eligibility/overview', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'eligibility_check.view');
    const settings = eligibilitySettings(ctx);
    const [row] = await query<Record<string, number>>(
      `with cov as (
         select c.* from o_coverage c where c.agency_id = $1 and ${coverageInUseSql('c', '$2::date')}
       )
       select (select count(*)::int from cov) as coverages,
              (select count(*)::int from cov where last_verified_on >= ${verifiedSinceSql('$1::uuid', '$2::date')}) as verified,
              (select count(*)::int from cov where last_verified_on is null or last_verified_on < ${verifiedSinceSql('$1::uuid', '$2::date')}) as not_verified,
              (select count(*)::int from cov where last_verified_on is null) as never_checked,
              (select count(*)::int from cov where last_verified_result is not null and last_verified_result not ilike 'Active%') as problems,
              (select count(*)::int from o_eligibility_check where agency_id = $1 and deleted_at is null and has_changes and run_at >= $3::timestamptz - interval '30 days') as changes_30_days,
              (select count(*)::int from o_eligibility_check where agency_id = $1 and deleted_at is null and status in ('payer_unavailable', 'error', 'rejected') and run_at >= $3::timestamptz - interval '7 days') as unanswered_7_days,
              (select count(*)::int from o_coverage_change where agency_id = $1 and deleted_at is null and status = 'open') as open_changes`,
      [ctx.agency.id, todayIn(ctx.agency.timezone), now().toISOString()],
    );
    return { recheckDays: settings.recheckDays, ...row };
  });

  // ----- One check -----
  app.post('/api/eligibility/checks', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'eligibility.run');
    const body = z.object({
      memberId: uuid('a member'), coverageId: uuid('a coverage').nullish(), payerId: uuid('a payer').nullish(), serviceDate: isoDate.nullish(), serviceDateTo: isoDate.nullish(),
      serviceType: z.string().regex(/^[A-Za-z0-9]{1,2}$/, 'Choose a valid service type.').nullish(), serviceTypes: serviceTypeCodes,
      idempotencyKey: z.string().min(8).max(120).nullish(), force: z.boolean().optional(),
    }).parse(request.body);
    const result = await runCheck(ctx, {
      memberId: body.memberId, coverageId: body.coverageId, payerId: body.payerId, serviceDate: body.serviceDate, serviceDateTo: body.serviceDateTo, serviceTypes: body.serviceTypes?.length ? body.serviceTypes : body.serviceType ? [body.serviceType] : null,
      idempotencyKey: body.idempotencyKey ?? (typeof request.headers['idempotency-key'] === 'string' ? request.headers['idempotency-key'] : null), force: body.force, reason: 'on_demand',
    });
    reply.code(result.duplicate ? 200 : 201);
    return present(result);
  });

  app.post<{ Params: { id: string } }>('/api/eligibility/checks/:id/recheck', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'eligibility.run');
    const body = z.object({ serviceDate: isoDate.nullish(), idempotencyKey: z.string().min(8).max(120).nullish() }).parse(request.body ?? {});
    const earlier = await getRecord(ctx, 'eligibility_check', request.params.id, { audit: false });
    const result = await runCheck(ctx, {
      memberId: String(earlier.member_id), coverageId: (earlier.coverage_id as string | null) ?? null, payerId: String(earlier.payer_id), serviceDate: body.serviceDate ?? todayIn(ctx.agency.timezone),
      serviceTypes: String(earlier.service_type ?? '').split(',').filter(Boolean), idempotencyKey: body.idempotencyKey, force: true, reason: 'recheck',
    });
    reply.code(result.duplicate ? 200 : 201);
    return present(result);
  });

  app.get<{ Params: { id: string } }>('/api/eligibility/checks/:id', async (request) => {
    const ctx = await requireMember(request);
    const check = await getRecord(ctx, 'eligibility_check', request.params.id);
    const previous = isUuid(check.previous_check_id)
      ? (await query<Record<string, unknown>>(`select ${LIST_COLUMNS} from o_eligibility_check c where c.id = $1 and c.agency_id = $2 and c.deleted_at is null`, [check.previous_check_id, ctx.agency.id]))[0] ?? null
      : null;
    return { check, statusLabel: statusLabels[String(check.status)] ?? String(check.status), summary: check.summary ?? null, changes: check.changes ?? [], previous };
  });

  app.get<{ Params: { memberId: string }; Querystring: { limit?: string; payerId?: string } }>('/api/eligibility/members/:memberId/history', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'eligibility_check.view');
    // Reading the member through the engine applies the person's record access.
    const member = await getRecord(ctx, 'member', request.params.memberId, { audit: false });
    const payerId = request.query.payerId;
    if (payerId && !isUuid(payerId)) throw badRequest('Choose a payer.');
    const limit = Math.min(Math.max(1, Number(request.query.limit) || 50), 200);
    const coverage = await query<Record<string, unknown>>(
      `select c.id, c.payer_id, p.name as payer_name, c.plan_name, c.member_number_text, c.group_number, c.rank, c.effective_date, c.end_date, c.status, c.last_verified_on, c.last_verified_result, c.last_check_id,
              p.type as payer_type, c.aid_code, c.county, c.managed_care_plan, c.share_of_cost::float as share_of_cost, c.no_copay, c.copay::float as copay, c.deductible::float as deductible, c.coinsurance_pct::float as coinsurance_pct, c.state_verified_on, c.plan_verified_on, c.imported_unverified,
              c.part_a_start, c.part_a_end, c.part_b_start, c.part_b_end, c.advantage_plan, c.advantage_contract, c.advantage_start, c.advantage_end, c.part_d_plan, c.medicare_secondary, c.qmb_from, c.qmb_to, c.payer_facts, c.ohc_code, c.card_issue_date, c.msp_answers, c.msp_answered_on, c.subscriber_name, c.subscriber_relationship
         from o_coverage c left join o_payer p on p.id = c.payer_id where c.agency_id = $1 and c.member_id = $2 and c.deleted_at is null order by c.rank asc nulls last, c.effective_date desc`,
      [ctx.agency.id, member.id],
    );
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'view', object: 'eligibility_check', recordId: member.id, summary: 'Viewed eligibility history', ip: ctx.ip, userAgent: ctx.userAgent });
    const iso = (v: unknown) => (v ? String(v).slice(0, 10) : null); const today = todayIn(ctx.agency.timezone);
    const warnings = coverageWarnings(coverage.map((c) => ({ id: String(c.id), name: String(c.payer_name ?? c.plan_name ?? 'Coverage'), type: String(c.payer_type ?? ''), rank: c.rank === null ? null : Number(c.rank), from: iso(c.effective_date), to: iso(c.end_date), active: (c.status ?? 'active') === 'active', msp: iso(c.msp_answered_on) })), today);
    return { memberId: member.id, coverage, unverified: (await coverageStandings(ctx, member.id)).filter((c) => c.state === 'unverified').map((c) => c.id), warnings, changes: ctx.can('coverage.view') ? (await reviews.changeWorklist(ctx, { memberId: member.id })).rows : [], checks: await history(ctx, member.id, limit, payerId) };
  });

  // ----- A check made by hand on the payer's portal -----
  app.post('/api/eligibility/manual', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'eligibility.evidence');
    const body = z.object({
      memberId: uuid('a member'), coverageId: uuid('a coverage').nullish(), payerId: uuid('a payer').nullish(), serviceDate: isoDate.nullish(),
      result: z.enum(['active', 'inactive', 'not_found'], 'Choose what the payer showed.'), source: z.enum(['portal', 'phone', 'state_line', 'letter', 'plan_file', 'other']).optional(), checkedOn: isoDate.nullish(), evidenceDocumentId: uuid('a file').nullish(), correctsId: uuid('a check').nullish(), correctionReason: z.string().trim().max(500).nullish(),
      planName: z.string().max(200).nullish(), managedCarePlan: z.string().max(200).nullish(), coverageStart: isoDate.nullish(), coverageEnd: isoDate.nullish(),
      aidCode: z.string().max(4).nullish(), countyCode: z.string().max(4).nullish(), shareOfCost: z.number().min(0).max(100000).nullish(),
      primaryCareProvider: z.string().max(200).nullish(), otherCoverage: z.string().max(500).nullish(), medicare: z.boolean().nullish(),
      evidenceNote: z.string().trim().min(3, 'What you checked and the result are required.').max(4000), evidenceReference: z.string().max(500).nullish(),
    }).parse(request.body);
    const result = await recordManualCheck(ctx, body);
    reply.code(201);
    return present(result);
  });

  // Read a 271, 999 or TA1 someone pasted (for example downloaded from a portal). Nothing is stored.
  app.post('/api/eligibility/parse', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'eligibility.run');
    const body = z.object({ x12: z.string().min(20, 'Paste the whole message.').max(500_000) }).parse(request.body);
    try {
      const parsed = parseResponse(body.x12);
      return { kind: parsed.kind, parsed, summary: parsed.kind === '271' ? summarize271(parsed) : null };
    } catch (error) {
      throw badRequest(`This message could not be read. ${(error as Error).message}`);
    }
  });

  // ----- Coverage changes: what a person still has to decide -----
  app.get<{ Querystring: { status?: string; member?: string } }>('/api/eligibility/changes', async (request) => reviews.changeWorklist(await requireMember(request), { status: request.query.status, memberId: request.query.member && isUuid(request.query.member) ? request.query.member : undefined }));
  app.get<{ Params: { id: string } }>('/api/eligibility/changes/:id', async (request) => reviews.changeDetail(await requireMember(request), z.uuid().parse(request.params.id)));
  app.post<{ Params: { id: string; step: string } }>('/api/eligibility/changes/:id/steps/:step', async (request) => reviews.runChangeStep(await requireMember(request), z.uuid().parse(request.params.id), request.params.step, z.record(z.string(), z.unknown()).parse(request.body ?? {})));

  // ----- Batches -----
  app.post('/api/eligibility/batches', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'eligibility.run');
    const body = z.object({
      kind: z.enum(['members', 'appointments', 'unverified', 'monthly'], 'Choose which members to check.'), memberIds: z.array(z.string()).max(5000).optional(), days: z.number().int().min(1).max(365).optional(),
      payerId: uuid('a payer').nullish(), serviceDate: isoDate.nullish(), serviceTypes: serviceTypeCodes, title: z.string().max(120).nullish(), way: z.enum(['file', 'live']).nullish(),
    }).parse(request.body);
    const batch = await createBatch(ctx, body);
    reply.code(202);
    return { batch };
  });

  app.get<{ Querystring: { page?: string; pageSize?: string } }>('/api/eligibility/batches', async (request) => {
    const ctx = await requireMember(request);
    const result = await listRecords(ctx, 'eligibility_batch', { page: Number(request.query.page) || 1, pageSize: Math.min(Number(request.query.pageSize) || 25, 100), sort: [{ field: 'created_at', dir: 'desc' }] });
    // The per-member list can be long; it is returned by the single-batch route.
    return { ...result, records: result.records.map(({ items: _items, ...rest }) => rest) };
  });

  app.get<{ Params: { id: string } }>('/api/eligibility/batches/:id', async (request) => {
    const ctx = await requireMember(request);
    const batch = await getRecord(ctx, 'eligibility_batch', request.params.id, { audit: false });
    const total = Number(batch.total) || 0;
    const done = Number(batch.done) || 0;
    return { batch, progress: { total, done, percent: total ? Math.round((done / total) * 100) : 0, finished: !['queued', 'running', ...FILE_STATES].includes(String(batch.status)) }, ...(await batchFiles(ctx, batch.id)) };
  });

  // ----- Batch files: what was sent, what came back, and answers that matched nothing -----
  const running = async (request: Parameters<typeof requireMember>[0]) => { const ctx = await requireMember(request); assertCan(ctx, 'eligibility.run'); return ctx; };
  app.post<{ Params: { id: string; file: string } }>('/api/eligibility/batches/:id/files/:file/sent', async (request) => {
    const ctx = await running(request); await getRecord(ctx, 'eligibility_batch', request.params.id, { audit: false });
    await markFileSent(ctx, z.uuid().parse(request.params.file));
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'eligibility_batch', recordId: request.params.id, recordLabel: 'Eligibility batch', summary: 'Marked a batch file as uploaded to the payer', ip: ctx.ip, userAgent: ctx.userAgent });
    return { ok: true };
  });
  app.post<{ Params: { id: string } }>('/api/eligibility/batches/:id/answers', { bodyLimit: 8 * 1024 * 1024 }, async (request) => {
    const ctx = await running(request); await getRecord(ctx, 'eligibility_batch', request.params.id, { audit: false });
    const body = z.object({ content: z.string().min(1, 'Choose the file.'), file_name: z.string().max(200).default('answer.x12'), payer_id: z.uuid('Choose the payer.') }).parse(request.body);
    const taken = await takeEligibilityFile(ctx, body.content, { fileName: body.file_name, payerId: body.payer_id, route: 'uploaded' });
    if (!taken) throw badRequest('This is not an eligibility answer (271) or an acknowledgment (999, TA1) of a file from here.');
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'eligibility_batch', recordId: request.params.id, recordLabel: 'Eligibility batch', summary: `Added an answer file: ${taken.message}`, ip: ctx.ip, userAgent: ctx.userAgent });
    return taken;
  });
  app.get<{ Params: { id: string } }>('/api/eligibility/messages/:id/file', async (request, reply) => {
    const ctx = await running(request); assertCan(ctx, 'eligibility.messages');
    const file = await messageContent(ctx, z.uuid().parse(request.params.id));
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', object: 'eligibility_batch', recordId: request.params.id, recordLabel: file.name, summary: 'Downloaded an eligibility file', rows: 2, ip: ctx.ip, userAgent: ctx.userAgent });
    reply.header('content-type', 'text/plain; charset=utf-8').header('content-disposition', `attachment; filename="${file.name.replace(/[^\w.-]+/g, '_')}"`);
    return file.content;
  });
  app.get<{ Querystring: { reviewed?: string } }>('/api/eligibility/unmatched', async (request) => {
    const ctx = await running(request);
    return { answers: await unmatchedAnswers(ctx, { reviewed: request.query.reviewed === 'true' }) };
  });
  app.post<{ Params: { id: string } }>('/api/eligibility/unmatched/:id/review', async (request) => {
    const ctx = await running(request);
    const body = z.object({ note: z.string().trim().min(1, 'What you did is required.').max(500) }).parse(request.body);
    await reviewUnmatched(ctx, z.uuid().parse(request.params.id), body.note);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'eligibility_batch', recordId: request.params.id, recordLabel: 'Unmatched eligibility answer', summary: `Reviewed: ${body.note}`, ip: ctx.ip, userAgent: ctx.userAgent });
    return { ok: true };
  });

  app.post<{ Params: { id: string } }>('/api/eligibility/batches/:id/cancel', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'eligibility.run');
    if (!isUuid(request.params.id)) throw notFound('Batch');
    return { batch: await cancelBatch(ctx, request.params.id) };
  });

  app.post<{ Params: { id: string } }>('/api/eligibility/batches/:id/retry', async (request, reply) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'eligibility.run');
    if (!isUuid(request.params.id)) throw notFound('Batch');
    reply.code(202);
    return { batch: await retryBatch(ctx, request.params.id) };
  });

  // The monthly re-check and unfinished batches, unless background jobs are switched off (tests, one-off scripts).
  if (!env.DISABLE_JOBS && env.NODE_ENV !== 'test') {
    app.addHook('onReady', async () => { startEligibilityJobs(app.log); });
    app.addHook('onClose', async () => { stopEligibilityJobs(); });
  }
}
