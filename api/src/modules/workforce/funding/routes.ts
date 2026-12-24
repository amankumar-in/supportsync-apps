// Funding: grants after award. Plain records (grants, budget lines, spending, deliverables, measures, documents)
// use the generic record routes; the routes here carry the rules a plain save cannot.
import { moduleOpen } from '../../platform-console/holdings.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { query } from '../../../db/client.js';
import { inAgency } from '../../../db/scope.js';
import { env } from '../../../env.js';
import { requireMember } from '../../../lib/context.js';
import { badRequest, forbidden } from '../../../lib/errors.js';
import { onRecordEvent, updateRecord } from '../../../platform/engine.js';
import { recheckOpenCharge } from '../../billing/lines.js';
import { loadAgency, systemCtxFor } from '../../workflow/store.js';
import { GRANT_STATUSES, FLAG_RESOLUTIONS, nextStatuses, type GrantStatus } from './rules.js';
import {
  allocateService, assertFunding, changeGrantStatus, checklistSummary, completeDeliverable, ensureDeliverableTask, extendDeliverable, fundingOverview, grantServices, grantSummary,
  importExpenses, removeAllocation, reopenDeliverable, saveSettings, settingsOf, remindDeliverables, startChecklist, startClosingEndedGrants, waiveDeliverable,
} from './service.js';
import { checkDuplicateFunding, decideOutcome, listFlags, proposeOutcome, recordReportCorrection } from './double-funding.js';
import './time-overlap.js';
import { every, once, type Job } from '../../../lib/jobs.js';

const idParam = z.object({ id: z.string().uuid() });
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a date.');

// A deliverable added to (or changed on) a live grant gets its task straight away; a claim that picks up a charge
// linked to a grant is checked for possible duplicate funding as soon as the charge changes.
onRecordEvent(async (event) => {
  if (event.object === 'grant_deliverable' && (event.type === 'created' || event.type === 'updated')) {
    const record = event.record;
    if (record.status !== 'open' || !record.grant_id) return;
    const [grant] = await query<{ id: string; name: string; status: string }>(`select id, name, status from o_grant where id = $1 and agency_id = $2 and deleted_at is null`, [record.grant_id, event.ctx.agency.id]);
    if (grant) await ensureDeliverableTask(event.ctx, record, grant);
  }
  // What a grant pays for is held from the claims, and is free again once it is off the grant (BILL-259).
  if (event.object === 'grant_allocation' || (event.object === 'funding_flag' && event.type === 'updated' && event.changes && 'resolution' in event.changes)) if (event.record.service_line_id) await recheckOpenCharge(event.ctx, String(event.record.service_line_id));
  if (event.object === 'service_line' && event.type === 'updated' && event.changes && ('claim_id' in event.changes || 'voided_at' in event.changes || 'payer_id' in event.changes || 'paid' in event.changes)) {
    const linked = await query(`select 1 from o_grant_allocation where agency_id = $1 and service_line_id = $2 and deleted_at is null and removed_at is null limit 1`, [event.ctx.agency.id, event.record.id]);
    if (linked.length) await checkDuplicateFunding(event.ctx, { serviceLineId: event.record.id });
  }
  // A charge the plan pays for may be the same service as another one that a grant holds.
  if (event.object === 'service_line' && event.record.payer_id && event.record.member_id && (event.type === 'created' || ['payer_id', 'voided_at', 'service_date', 'service_code', 'funding'].some((k) => event.changes && k in event.changes))) {
    const twins = await query<{ id: string }>(`select distinct s.id from o_grant_allocation a join o_service_line s on s.id = a.service_line_id where a.agency_id = $1 and a.deleted_at is null and a.removed_at is null and s.id <> $2 and s.member_id = $3 and s.service_date = $4::date and s.payer_id is null`, [event.ctx.agency.id, event.record.id, event.record.member_id, event.record.service_date]);
    for (const t of twins) await checkDuplicateFunding(event.ctx, { serviceLineId: t.id });
  }
  if (event.object === 'claim' && event.type === 'updated' && event.changes && ('status' in event.changes || 'voided_at' in event.changes)) {
    const lines = await query<{ service_line_id: string }>(`select a.service_line_id from o_grant_allocation a join o_service_line s on s.id = a.service_line_id where a.agency_id = $1 and s.claim_id = $2 and a.deleted_at is null and a.removed_at is null`, [event.ctx.agency.id, event.record.id]);
    for (const line of lines) await checkDuplicateFunding(event.ctx, { serviceLineId: line.service_line_id });
  }
});

let timer: Job | null = null;
/** Once a day: grants past their period start closing, and every open grant is swept for possible duplicate funding. */
async function nightly(log: { warn: (o: object, m: string) => void }) {
  try {
    const agencies = await query<{ agency_id: string }>(`select distinct agency_id from o_grant where deleted_at is null and status in ('active','closing','closed') and ${moduleOpen('agency_id', 'workforce')}`);
    for (const row of agencies) await inAgency(row.agency_id, async () => {
      const agency = await loadAgency(row.agency_id);
      if (!agency) return;
      const ctx = systemCtxFor(agency);
      await startClosingEndedGrants(ctx);
      await remindDeliverables(ctx);
      await checkDuplicateFunding(ctx);
    });
  } catch (error) { log.warn({ error: String(error) }, 'Funding sweep failed'); }
}

export async function fundingRoutes(app: FastifyInstance) {
  if (!env.DISABLE_JOBS && env.NODE_ENV !== 'test') {
    app.addHook('onReady', async () => { timer = every(() => void nightly(app.log), 24 * 60 * 60 * 1000); once(() => void nightly(app.log), 90_000); });
    app.addHook('onClose', async () => { if (timer) timer.stop(); });
  }

  app.get('/api/funding/overview', async (request) => fundingOverview(await requireMember(request)));

  app.get('/api/funding/settings', async (request) => {
    const ctx = await requireMember(request);
    assertFunding(ctx);
    if (!ctx.can('grant.view')) throw forbidden();
    return { settings: settingsOf(ctx), can_edit: ctx.can('grants.manage'), statuses: GRANT_STATUSES, resolutions: FLAG_RESOLUTIONS };
  });
  app.put('/api/funding/settings', async (request) => {
    const ctx = await requireMember(request);
    assertFunding(ctx, 'grants.manage');
    const body = z.object({
      budgetAlertPercent: z.number().min(1).max(200).nullable().optional(), budgetAlertConfirmed: z.boolean().optional(),
      reminderDays: z.array(z.number().int().min(0).max(365)).max(8).optional(), reminderDaysConfirmed: z.boolean().optional(),
    }).parse(request.body);
    return { settings: await saveSettings(ctx, body) };
  });

  app.get<{ Params: { id: string } }>('/api/funding/grants/:id', async (request) => {
    const ctx = await requireMember(request);
    const summary = await grantSummary(ctx, idParam.parse(request.params).id);
    return { ...summary, next_statuses: nextStatuses(String(summary.grant.status) as GrantStatus) };
  });
  app.post<{ Params: { id: string } }>('/api/funding/grants/:id/status', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ status: z.enum(GRANT_STATUSES), reason: z.string().max(500).nullable().optional() }).parse(request.body);
    return changeGrantStatus(ctx, idParam.parse(request.params).id, body.status, body.reason);
  });

  // Services linked to a grant
  app.get<{ Params: { id: string } }>('/api/funding/grants/:id/services', async (request) => grantServices(await requireMember(request), idParam.parse(request.params).id));
  app.post<{ Params: { id: string } }>('/api/funding/grants/:id/services', async (request, reply) => {
    const ctx = await requireMember(request);
    const body = z.object({ service_line_id: z.string().uuid(), kind: z.enum(['counts_toward', 'charged_to']), amount: z.number().min(0).nullable().optional(), budget_line_id: z.string().uuid().nullable().optional(), note: z.string().max(300).nullable().optional() }).parse(request.body);
    return reply.code(201).send(await allocateService(ctx, idParam.parse(request.params).id, body));
  });
  app.post<{ Params: { id: string } }>('/api/funding/services/:id/remove', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ reason: z.string().min(1, 'Write why this service is removed from the grant.').max(500) }).parse(request.body);
    return removeAllocation(ctx, idParam.parse(request.params).id, body.reason);
  });
  app.post<{ Params: { id: string } }>('/api/funding/grants/:id/check', async (request) => {
    const ctx = await requireMember(request);
    assertFunding(ctx, 'grants.manage');
    return checkDuplicateFunding(ctx, { grantId: idParam.parse(request.params).id });
  });

  // Spending import (CSV by budget line code)
  app.post<{ Params: { id: string } }>('/api/funding/grants/:id/spending/import', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ csv: z.string().min(1, 'Choose a file.').max(2_000_000), commit: z.boolean().default(false) }).parse(request.body);
    return importExpenses(ctx, idParam.parse(request.params).id, body.csv, body.commit);
  });

  // Deliverables
  app.post<{ Params: { id: string } }>('/api/funding/deliverables/:id/complete', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ evidence: z.string().max(2000).nullable().optional(), evidence_document_id: z.string().uuid().nullable().optional(), delivered_on: day.nullable().optional(), delivery_method: z.string().max(200).nullable().optional() }).parse(request.body);
    return completeDeliverable(ctx, idParam.parse(request.params).id, body);
  });
  app.post<{ Params: { id: string } }>('/api/funding/deliverables/:id/waive', async (request) => {
    const ctx = await requireMember(request);
    return waiveDeliverable(ctx, idParam.parse(request.params).id, z.object({ reason: z.string().max(500) }).parse(request.body).reason);
  });
  app.post<{ Params: { id: string } }>('/api/funding/deliverables/:id/reopen', async (request) => {
    const ctx = await requireMember(request);
    return reopenDeliverable(ctx, idParam.parse(request.params).id, z.object({ reason: z.string().max(500) }).parse(request.body).reason);
  });
  app.post<{ Params: { id: string } }>('/api/funding/deliverables/:id/extend', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ due_date: day, reason: z.string().max(500), approval: z.string().max(500) }).parse(request.body);
    return extendDeliverable(ctx, idParam.parse(request.params).id, body);
  });

  // Possible duplicate funding
  app.get<{ Querystring: { status?: string; grant?: string; flag?: string; service?: string; claim?: string } }>('/api/funding/flags', async (request) => {
    const ctx = await requireMember(request);
    const q = z.object({ status: z.enum(['open', 'proposed', 'approved', 'closed', 'all']).default('open'), grant: z.uuid().optional(), flag: z.uuid().optional(), service: z.uuid().optional(), claim: z.uuid().optional() }).parse(request.query);
    return listFlags(ctx, { status: q.status, grantId: q.grant, flagId: q.flag, serviceId: q.service, claimId: q.claim });
  });
  app.post<{ Params: { id: string } }>('/api/funding/flags/:id/propose', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ resolution: z.enum(FLAG_RESOLUTIONS), note: z.string().max(1000), counsel: z.string().max(300).nullable().optional(), clause: z.string().max(300).nullable().optional() }).parse(request.body);
    return proposeOutcome(ctx, idParam.parse(request.params).id, body);
  });
  app.post<{ Params: { id: string } }>('/api/funding/flags/:id/decide', async (request) => {
    const ctx = await requireMember(request);
    return decideOutcome(ctx, idParam.parse(request.params).id, z.object({ approve: z.boolean(), note: z.string().max(1000).nullable().optional() }).parse(request.body));
  });
  app.post<{ Params: { id: string } }>('/api/funding/deliverables/:id/correction', async (request) => {
    const ctx = await requireMember(request);
    assertFunding(ctx, 'grants.manage');
    return recordReportCorrection(ctx, idParam.parse(request.params).id, z.object({ sent_on: day, method: z.string().trim().min(1, 'Delivery method is required.').max(200), note: z.string().max(500).nullable().optional() }).parse(request.body));
  });

  // Required measures: link a figure to a saved report when the reports module is installed
  app.get('/api/funding/reports', async (request) => {
    const ctx = await requireMember(request);
    assertFunding(ctx);
    if (!ctx.can('reports.view')) return { available: false, reports: [] };
    const reports = (await (await import('../../reports/store.js')).listReports(ctx)) as unknown as Array<{ id: string; name: string }>;
    return { available: true, reports: reports.map((r) => ({ id: r.id, name: r.name })) };
  });
  app.post<{ Params: { id: string } }>('/api/funding/measures/:id/report', async (request) => {
    const ctx = await requireMember(request);
    assertFunding(ctx, 'grants.manage');
    const body = z.object({ report_id: z.string().uuid().nullable() }).parse(request.body);
    let name: string | null = null;
    if (body.report_id) {
      if (!ctx.can('reports.view')) throw forbidden();
      const store = await import('../../reports/store.js');
      name = String(((await store.getReport(ctx, body.report_id)) as unknown as { name: string }).name);
    }
    return updateRecord(ctx, 'grant_measure', idParam.parse(request.params).id, { report_id: body.report_id, report_name: name, value_source: body.report_id ? 'report' : 'typed' });
  });

  // Application document checklist
  app.post('/api/funding/checklists/start', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ opportunity_id: z.string().uuid().optional(), grant_id: z.string().uuid().optional() }).refine((b) => b.opportunity_id || b.grant_id, 'Choose a grant opportunity or a grant.').parse(request.body);
    return startChecklist(ctx, { opportunityId: body.opportunity_id, grantId: body.grant_id });
  });
  app.get<{ Params: { id: string } }>('/api/funding/opportunities/:id/checklist', async (request) => checklistSummary(await requireMember(request), idParam.parse(request.params).id));
}
