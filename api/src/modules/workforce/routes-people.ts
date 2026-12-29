// Workforce › people: the routes over service.ts. Plain records (credentials, enrollments, courses, requirements,
// supervision assignments, hours entries, emergency contacts, check-in notes, checklist templates) are added and
// edited through the generic record routes; the routes here carry the overviews and the actions with rules of
// their own (verifying, screening, completions, hours approval, time off, checklists).
import { usDays } from '../../lib/words.js';
import { textToPdf } from '../documents/pdf.js';
import { letterheadOf } from '../setup/brand.js';
import './handover.js';
import './rights.js';
import './people-list.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireMember } from '../../lib/context.js';
import { forbidden } from '../../lib/errors.js';
import { getRecord } from '../../platform/engine.js';
import { audit } from '../../platform/audit.js';
import { addStaffMember, cancelInvitation, newJoinCode, renewInvitation, staffAccess } from './access.js';
import './training-actions.js';
import { rosterChoice, rosterFile } from './enrollment.js';
import * as people from './service.js';
import { LICENSE_TYPES, SCOPE_LEVELS } from './license.js';
import * as supervision from './supervision.js';
import { CONFIRMABLE, loadWorkforceSettings, REQUIRABLE, SUPERVISOR_SEES } from './settings.js';
import { assignable, staffWork } from './work.js';
import { addToMyFile } from './staff-file-actions.js';
import { openPaper, staffFile, staffFiles } from './staff-file.js';
import { hiringCheckRoutes } from './exclusions/routes.js';

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a date.');
const userParam = z.object({ userId: z.string().min(1).max(80) });
const idParam = z.object({ id: z.string().uuid() });

export async function peopleRoutes(app: FastifyInstance) {
  await app.register(hiringCheckRoutes);
  app.get('/api/workforce/home', async (request) => people.workforceHome(await requireMember(request)));
  app.get('/api/workforce/directory', async (request) => people.directory(await requireMember(request)));
  app.get('/api/workforce/org-chart', async (request) => people.orgChart(await requireMember(request)));

  // Adding a person: their details, role and invitation together. Then their access, on the Access tab.
  app.post('/api/workforce/staff', async (request, reply) => {
    const ctx = await requireMember(request);
    const optional = (max: number) => z.string().trim().max(max).nullish().transform((v) => v || null);
    const body = z.object({
      name: z.string().trim().min(2, 'Full name is required.').max(120), email: z.email('Enter a valid email address.'), roleId: z.string().uuid(), teamId: z.string().uuid().nullish(),
      moreRoleIds: z.array(z.uuid()).max(20).optional(), access_ends_on: day.nullish(), time_zone: optional(60), mobile_phone: optional(30),
      license: z.object({ license_type: z.enum(LICENSE_TYPES), identifier: optional(60), state: optional(2), expiry_date: day.nullish() }).nullish(),
      profile: z.object({ legal_name: optional(160), job_title: optional(120), department: optional(60), employment_type: optional(60), supervisor_id: optional(80), start_date: day.nullish(), work_phone: optional(30), credential_suffix: optional(120), npi: optional(10), staff_classification: z.enum(['clinical', 'non_clinical']).nullish(), site_id: z.string().uuid().nullish(), is_external: z.boolean().optional(), external_organization: optional(160) }).partial().strict().optional(),
      programIds: z.array(z.string().uuid()).max(100).optional(),
    }).strict().parse(request.body);
    return reply.code(201).send(await addStaffMember(ctx, body));
  });
  app.get<{ Params: { userId: string } }>('/api/workforce/staff/:userId/access', async (request) => staffAccess(await requireMember(request), userParam.parse(request.params).userId));
  app.post<{ Params: { userId: string } }>('/api/workforce/staff/:userId/invitation', async (request, reply) => reply.code(201).send(await renewInvitation(await requireMember(request), userParam.parse(request.params).userId)));
  app.post<{ Params: { userId: string } }>('/api/workforce/staff/:userId/enrollment-code', async (request, reply) => reply.code(201).send(await newJoinCode(await requireMember(request), userParam.parse(request.params).userId)));
  app.delete<{ Params: { userId: string } }>('/api/workforce/staff/:userId/invitation', async (request, reply) => { await cancelInvitation(await requireMember(request), { userId: userParam.parse(request.params).userId }); return reply.code(204).send(); });

  // One person: the profile, and the work that hangs off them elsewhere in the product.
  app.get<{ Params: { userId: string } }>('/api/workforce/staff/:userId', async (request) => people.staffProfile(await requireMember(request), userParam.parse(request.params).userId));
  // The staff file: its own page for the worker, the same file for the direct supervisor and HR, and the list of files.
  app.get('/api/workforce/files', async (request) => staffFiles(await requireMember(request)));
  app.get('/api/workforce/my-file', async (request) => { const ctx = await requireMember(request); return staffFile(ctx, ctx.user.id); });
  app.post('/api/workforce/my-file', async (request, reply) => { const ctx = await requireMember(request); return reply.code(201).send(await addToMyFile(ctx, request)); });
  app.get<{ Params: { userId: string } }>('/api/workforce/staff/:userId/file', async (request) => staffFile(await requireMember(request), userParam.parse(request.params).userId));
  app.get<{ Params: { userId: string; id: string } }>('/api/workforce/staff/:userId/file/:id', async (request, reply) => { const ctx = await requireMember(request); const f = await openPaper(ctx, userParam.parse({ userId: request.params.userId }).userId, z.uuid().parse(request.params.id)); return reply.header('content-type', f.mime).header('content-disposition', `inline; filename*=UTF-8''${encodeURIComponent(f.name)}`).header('cache-control', 'private, no-store').send(f.bytes); });
  app.get<{ Params: { userId: string } }>('/api/workforce/staff/:userId/work', async (request) => staffWork(await requireMember(request), userParam.parse(request.params).userId));
  app.get<{ Querystring: { programId?: string; memberId?: string } }>('/api/workforce/assignable', async (request) => {
    const ctx = await requireMember(request); const q = z.object({ programId: z.uuid().optional(), memberId: z.uuid().optional() }).parse(request.query); if (q.memberId) await getRecord(ctx, 'member', q.memberId);
    return assignable(ctx, q.programId ?? null, q.memberId ?? null);
  });
  app.post<{ Params: { userId: string } }>('/api/workforce/staff/:userId/programs', async (request) =>
    people.setPrograms(await requireMember(request), userParam.parse(request.params).userId, z.object({ programIds: z.array(z.string().uuid()).max(50) }).parse(request.body).programIds));
  app.get<{ Params: { userId: string } }>('/api/workforce/staff/:userId/departure-warnings', async (request) => {
    const ctx = await requireMember(request);
    if (!ctx.can('workforce.manage')) throw forbidden();
    return { warnings: await people.departureWarnings(ctx, userParam.parse(request.params).userId) };
  });

  // Credentials, exclusion checks, payer enrollment.
  app.get('/api/workforce/credentials', async (request) => {
    const ctx = await requireMember(request);
    if (!ctx.can('credentialing.manage') && !ctx.can('workforce.manage') && !ctx.can('credentialing.read')) throw forbidden();
    return people.credentialDashboard(ctx);
  });
  app.post<{ Params: { id: string } }>('/api/workforce/credentials/:id/verify', async (request) =>
    people.verifyCredential(await requireMember(request), idParam.parse(request.params).id, z.object({ verified: z.boolean(), source: z.string().max(300).nullish(), expiry_date: day.nullish(), license_type: z.enum(LICENSE_TYPES).nullish(), license_standing: z.enum(['licensed', 'waivered', 'registered', 'clinical_trainee']).nullish() }).parse(request.body)));
  app.get('/api/workforce/screening', async (request) => {
    const ctx = await requireMember(request);
    if (!ctx.can('credentialing.manage') && !ctx.can('workforce.manage') && !ctx.can('credentialing.read')) throw forbidden();
    return people.screeningOverview(ctx);
  });
  app.post('/api/workforce/screening/round', async (request) =>
    people.recordScreeningRound(await requireMember(request), z.object({ userIds: z.array(z.string().min(1).max(80)).min(1).max(500), list: z.string().min(1).max(60), checkedOn: day.optional(), evidence: z.string().max(600), listDate: day.nullish() }).parse(request.body)));
  app.post('/api/workforce/screening/import', { bodyLimit: 60 * 1024 * 1024 }, async (request) =>
    people.importLeie(await requireMember(request), z.object({ csv: z.string().min(1), fileName: z.string().max(200).nullish(), listDate: day.nullish(), record: z.boolean() }).parse(request.body)));
  app.post<{ Params: { id: string } }>('/api/workforce/screening/:id/review', async (request) =>
    people.reviewScreening(await requireMember(request), idParam.parse(request.params).id, z.object({ result: z.enum(['not_a_match', 'confirmed_match']), note: z.string().max(1000) }).parse(request.body)));
  app.get('/api/workforce/enrollments', async (request) => {
    const ctx = await requireMember(request);
    if (!ctx.can('credentialing.manage') && !ctx.can('workforce.manage') && !ctx.can('credentialing.read')) throw forbidden();
    return people.enrollmentDashboard(ctx);
  });

  // Training.
  app.get<{ Querystring: { role?: string; programId?: string; siteId?: string } }>('/api/workforce/training/matrix', async (request) =>
    people.trainingMatrix(await requireMember(request), { role: request.query.role || null, programId: request.query.programId || null, siteId: request.query.siteId || null }));
  app.get<{ Params: { userId: string } }>('/api/workforce/training/people/:userId', async (request) => people.myTraining(await requireMember(request), userParam.parse(request.params).userId));
  app.post('/api/workforce/training/sync', async (request) => {
    const ctx = await requireMember(request);
    if (!ctx.can('training.manage')) throw forbidden();
    return people.syncAssignments(ctx);
  });
  app.post('/api/workforce/training/completions', async (request) =>
    people.recordCompletion(await requireMember(request), z.object({
      userId: z.string().min(1).max(80), courseId: z.string().uuid().nullish(), title: z.string().max(200).nullish(), completedOn: day.nullish(), proofType: z.string().min(1).max(40),
      score: z.number().min(0).max(100).nullish(), passed: z.boolean().nullish(), hours: z.number().min(0).max(1000).nullish(), documentId: z.string().uuid().nullish(), certificateRef: z.string().max(200).nullish(),
      providerName: z.string().max(200).nullish(), accreditation: z.string().max(200).nullish(), licenseBoard: z.string().max(200).nullish(), attest: z.boolean().optional(),
    }).parse(request.body)));
  app.post<{ Params: { id: string } }>('/api/workforce/training/completions/:id/verify', async (request) =>
    people.verifyCompletion(await requireMember(request), idParam.parse(request.params).id, z.object({ accept: z.boolean(), note: z.string().max(600).nullish() }).parse(request.body)));
  app.post<{ Params: { id: string } }>('/api/workforce/training/completions/:id/correct', async (request) =>
    people.correctCompletion(await requireMember(request), idParam.parse(request.params).id, z.object({ completedOn: day.nullish(), score: z.number().min(0).max(100).nullish(), hours: z.number().min(0).max(1000).nullish(), certificateRef: z.string().max(200).nullish(), reason: z.string().min(1).max(600) }).parse(request.body)));
  app.post<{ Params: { id: string } }>('/api/workforce/training/requirements/:id/verify-source', async (request) => people.verifyRequirementSource(await requireMember(request), idParam.parse(request.params).id));
  app.post<{ Params: { id: string } }>('/api/workforce/training/requirements/:id/gate', async (request) =>
    people.approveGate(await requireMember(request), idParam.parse(request.params).id, z.object({ approve: z.boolean() }).parse(request.body).approve));
  app.post('/api/workforce/rosters/file', async (request, reply) => {
    const file = await rosterFile(await requireMember(request), rosterChoice.parse(request.body)); return reply.header('content-type', file.type).header('content-disposition', `attachment; filename="${file.name}"`).send(file.body);
  });
  app.get('/api/workforce/training/packs', async (request) => { await requireMember(request); return { packs: people.TRAINING_PACKS }; });
  app.post<{ Params: { key: string } }>('/api/workforce/training/packs/:key', async (request) => people.installPack(await requireMember(request), z.object({ key: z.string().max(60) }).parse(request.params).key));
  app.get<{ Params: { userId: string }; Querystring: { format?: string } }>('/api/workforce/training/transcript/:userId', async (request, reply) => {
    const ctx = await requireMember(request);
    const data = await people.transcriptRows(ctx, userParam.parse(request.params).userId);
    if (request.query.format === 'pdf') {
      const rows = data.rows.map((x) => `- ${x.title}${x.version ? `, version ${String(x.version)}` : ''}: completed ${usDays(String(x.completed_on))}${x.expires_on ? `, valid until ${usDays(String(x.expires_on))}` : ''}${x.hours ? `, ${String(x.hours)} hours` : ''}${x.status === 'verified' ? '' : ' (waiting for verification)'}`);
      const bytes = await textToPdf({ title: 'Training transcript', agencyName: ctx.agency.name, letterhead: await letterheadOf(ctx.agency), body: [`# Training transcript`, data.person.name, ...(rows.length ? rows : ['No completed training']), `Total hours: ${data.hours}`].join('\n') });
      await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'workforce.transcript_exported', object: 'staff_profile', recordId: null, recordLabel: data.person.name, summary: 'Exported a training transcript' });
      return reply.header('content-type', 'application/pdf').header('content-disposition', 'attachment; filename="training-transcript.pdf"').send(Buffer.from(bytes));
    }
    if (request.query.format !== 'csv') return data;
    const lines = [['Course', 'Version', 'Completion date', 'Proof', 'Status', 'Score', 'Hours', 'Valid until', 'Provider', 'Certificate'], ...data.rows.map((r) => [r.title, String(r.version ?? ''), r.completed_on, String(r.proof_type ?? ''), r.status, r.score ?? '', r.hours ?? '', r.expires_on ?? '', String(r.provider_name ?? ''), String(r.certificate_ref ?? '')])];
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'workforce.transcript_exported', object: 'staff_profile', recordId: null, recordLabel: data.person.name, summary: 'Exported a training transcript' });
    return reply.header('content-type', 'text/csv; charset=utf-8').header('content-disposition', 'attachment; filename="training-transcript.csv"').send(people.toCsv(lines));
  });
  app.get('/api/workforce/training/compliance.csv', async (request, reply) => {
    const ctx = await requireMember(request);
    const f = z.object({ role: z.string().max(80).optional(), programId: z.uuid().optional(), siteId: z.uuid().optional(), courseId: z.uuid().optional(), from: day.optional(), to: day.optional() }).parse(request.query);
    const lines = await people.complianceReport(ctx, f);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'workforce.training_report_exported', object: 'training_completion', recordId: null, recordLabel: 'Training compliance', summary: 'Exported the training compliance report', rows: lines.length - 1 });
    return reply.header('content-type', 'text/csv; charset=utf-8').header('content-disposition', 'attachment; filename="training-compliance.csv"').send(people.toCsv(lines));
  });

  // Supervision.
  app.get('/api/workforce/supervision', async (request) => people.supervisionOverview(await requireMember(request)));
  app.get<{ Params: { userId: string } }>('/api/workforce/supervision/hours/:userId', async (request) => people.hoursLog(await requireMember(request), userParam.parse(request.params).userId));
  app.post('/api/workforce/supervision/hours/submit', async (request) =>
    people.submitHours(await requireMember(request), z.object({ userId: z.string().min(1).max(80).optional(), week: day }).parse(request.body)));
  app.post('/api/workforce/supervision/hours/decide', async (request) =>
    people.decideHours(await requireMember(request), z.object({ userId: z.string().min(1).max(80), week: day, approve: z.boolean(), note: z.string().max(600).nullish() }).parse(request.body)));

  app.post<{ Params: { id: string } }>('/api/workforce/supervision/hours/:id/correct', async (request) =>
    supervision.correctHours(await requireMember(request), idParam.parse(request.params).id, z.object({ date: day, hours: z.number({ error: 'Hours is required.' }).min(0.25, 'Enter at least 0.25 hours.').max(24, 'Enter 24 hours or less.'), reason: z.string({ error: 'Reason is required.' }).trim().min(3, 'Reason is required.').max(300) }).parse(request.body)));
  app.get<{ Params: { userId: string }; Querystring: { format?: string; from?: string; to?: string } }>('/api/workforce/supervision/hours/:userId/file', async (request, reply) => {
    const q = z.object({ format: z.enum(['csv', 'pdf']).default('pdf'), from: day.optional(), to: day.optional() }).parse(request.query); const file = await supervision.logFile(await requireMember(request), userParam.parse(request.params).userId, q.format, q.from, q.to);
    return reply.header('content-type', file.type).header('content-disposition', `attachment; filename="${file.name}"`).send(file.body);
  });

  // Time off.
  app.get('/api/workforce/time-off', async (request) => people.timeOffOverview(await requireMember(request)));
  app.post('/api/workforce/time-off', async (request) =>
    people.requestTimeOff(await requireMember(request), z.object({ type: z.string().min(1).max(40), startDate: day, endDate: day, hours: z.number().min(0).max(1000).nullish(), reason: z.string().max(600).nullish(), userId: z.string().min(1).max(80).nullish() }).parse(request.body)));
  app.post<{ Params: { id: string } }>('/api/workforce/time-off/:id/decide', async (request) =>
    people.decideTimeOffRequest(await requireMember(request), idParam.parse(request.params).id, z.object({ approve: z.boolean(), note: z.string().max(600).nullish() }).parse(request.body)));
  app.post<{ Params: { id: string } }>('/api/workforce/time-off/:id/cancel', async (request) => people.cancelTimeOff(await requireMember(request), idParam.parse(request.params).id));

  // Onboarding and offboarding checklists; productivity.
  app.get('/api/workforce/checklists', async (request) => people.checklistRuns(await requireMember(request)));
  app.post('/api/workforce/checklists', async (request) =>
    people.startChecklist(await requireMember(request), z.object({ userId: z.string().min(1).max(80), templateId: z.string().uuid(), anchorDate: day, hrUserId: z.string().max(80).nullish(), itUserId: z.string().max(80).nullish(), takeoverId: z.string().max(80).nullish() }).parse(request.body)));
  app.get('/api/workforce/productivity', async (request) => people.productivity(await requireMember(request)));

  // Settings. A value that came from research shows as not confirmed until a named person confirms it against a source.
  app.get('/api/workforce/settings', async (request) => {
    const ctx = await requireMember(request);
    const { timezone: _timezone, ...settings } = await loadWorkforceSettings(ctx.agency.id);
    return { settings, confirmable: CONFIRMABLE, requirable: REQUIRABLE, canEdit: ctx.can('workforce.manage') || ctx.can('credentialing.manage') || ctx.can('training.manage') };
  });
  app.patch('/api/workforce/settings', async (request) => {
    const ctx = await requireMember(request);
    if (!ctx.can('workforce.manage') && !ctx.can('credentialing.manage') && !ctx.can('training.manage')) throw forbidden();
    const days = z.array(z.number().int().min(0).max(365)).min(1).max(6);
    const body = z.object({
      reminderDays: days, credentialRules: z.record(z.string().max(60), z.enum(['warn', 'block_schedule', 'block_sign', 'block_both'])), trainingReminderDays: days, placementReminderDays: days,
      pendingCertificateGraceDays: z.number().int().min(0).max(365), caqhAttestationDays: z.number().int().min(1).max(730).nullable(), recredentialMonths: z.number().int().min(1).max(120).nullable(),
      screeningEveryDays: z.number().int().min(1).max(365), screeningLists: z.array(z.string().max(60)).max(10), supervisionCategories: z.array(z.string().max(60)).max(20),
      minSupervisionHoursPerWeek: z.number().min(0).max(40).nullable(), maxWorkHoursPerWeek: z.number().min(0).max(100).nullable(), timeOffNeedsApproval: z.boolean(), requiredByType: z.partialRecord(z.enum(['clinical', 'non_clinical']), z.array(z.enum(REQUIRABLE)).max(20)), supervisorSees: z.array(z.enum(SUPERVISOR_SEES)).max(10), scope: z.partialRecord(z.enum(SCOPE_LEVELS), z.array(z.string().trim().toUpperCase().regex(/^[A-Z0-9]{4,7}$/, 'Choose procedure codes.')).min(1).max(300)), supervisionSetting: z.enum(['exempt', 'non_exempt']).nullable(), supervisionRules: z.record(z.string().max(60), z.object({ min: z.number().min(0).max(40).nullable(), max: z.number().min(0).max(100).nullable() })),
      confirm: z.object({ key: z.string().max(60), source: z.string().min(3).max(300) }),
    }).partial().strict().parse(request.body);
    return people.changeSettings(ctx, body);
  });
}
