// Clinical documentation routes. Plain create, read, update and list of the clinical record types
// go through the generic record routes (/api/o/<type>); the routes here are the workflows on top:
// forms and scoring, note signing, care plan approval, consents and the sharing check, referrals
// out, the health record and supervision. Contract: docs/api/clinical.md.
import { settingWords } from '../lib/words.js';
import '../modules/clinical/plan-start.js';
import '../modules/clinical/review-work.js';
import { refusePaper, traineesOn } from '../modules/clinical/trainees.js';
import { forgetConfirmed } from '../modules/clinical/setting-confirm.js';
import '../modules/clinical/plan-work.js';
import { env } from '../env.js';
import '../modules/members/address-reveal.js';
import '../modules/members/chart-notes.js';
import '../modules/members/chart-view.js';
import '../modules/members/addresses.js';
import '../modules/members/relationships.js';
import '../modules/casework/assignment.js';
import '../modules/clinical/text-phrases.js';
import '../modules/clinical/note-actions.js';
import '../modules/clinical/entered-in-error.js';
import '../modules/clinical/record-signature.js';
import '../modules/clinical/care-team-contact.js';
import { SECTIONS } from '../modules/clinical/health-record.js';
import { DEFAULT_RANGES, VITALS } from '../modules/clinical/vital-ranges.js';
import '../modules/clinical/psychotherapy.js';
import '../modules/members/groups.js';
import '../modules/quality/actions.js';
import '../modules/platform-console/locked.js';
import { requirePen } from '../modules/clinical/pen.js';
import { installImmunizations, startImmunizationJobs } from '../modules/immunizations/registry.js';
import '../modules/consents/actions.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { query } from '../db/client.js';
import { now } from '../lib/clock.js';
import { assertCan, requireMember } from '../lib/context.js';
import { audit } from '../platform/audit.js';
import * as careplans from '../modules/clinical/careplans.js';
import { settingsOf } from '../modules/clinical/common.js';
import { CHART_PARTS, chartPaper } from '../modules/clinical/chart-paper.js';
import * as consents from '../modules/clinical/consents.js';
import * as forms from '../modules/clinical/forms.js';
import '../modules/clinical/measures.js';
import { formsRoutes } from '../modules/forms/routes.js';
import type { FormDefinition } from '../modules/clinical/forms-eval.js';
import * as health from '../modules/clinical/health.js';
import * as transitions from '../modules/clinical/transitions.js';
import * as tcs from '../modules/clinical/tcs.js';
import { dhcsOverride } from '../modules/clinical/instruments.js';
import * as notes from '../modules/clinical/notes.js';
import { signGroupNotes } from '../modules/clinical/group-notes.js';
import { NotePart } from '../modules/clinical/note-document.js';
import * as referrals from '../modules/clinical/referrals.js';
import { ascmiForms, carePlanDomains, clinicalSettingInfo, defaultClinicalSettings, disclosureCategories, loopClosureReasons, type DisclosureCategory } from '../modules/clinical/rules.js';
import * as supervision from '../modules/clinical/supervision.js';
import { badRequest, HttpError } from '../lib/errors.js';
import { part2Page } from '../modules/compliance/disclosures.js';
import { every, once, type Job } from '../lib/jobs.js';

const id = z.object({ id: z.uuid() });
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a date as YYYY-MM-DD.');
const answers = z.record(z.string(), z.unknown());
const definition = z.object({ schema: z.literal(1), key: z.string(), pages: z.array(z.unknown()) }).passthrough();
const category = z.enum(disclosureCategories);
const decision = z.object({ decision: z.enum(['approved', 'returned']), comment: z.string().max(4000).nullish() });
const bool = (value: unknown) => value === 'true' || value === '1' || value === true;

let transitionTimer: Job | null = null;

/** The name of a care plan level, and whether the agency uses it. */
const level = z.object({ label: z.string().trim().min(1).max(30), shown: z.boolean() });
export async function clinicalRoutes(app: FastifyInstance) {
  installImmunizations();
  if (!env.DISABLE_JOBS && env.NODE_ENV !== 'test') app.addHook('onReady', async () => { startImmunizationJobs(app.log); });
  // Every fifteen minutes: a transition nobody acknowledged in time goes to the backup and the supervisors.
  app.addHook('onReady', async () => {
    if (process.env.DISABLE_JOBS === 'true' || process.env.NODE_ENV === 'test' || transitionTimer) return;
    transitionTimer = every(() => { transitions.escalateUnacknowledged().catch((e: Error) => app.log.error({ error: e.message }, 'Transition escalation failed')); tcs.escalateMissed().catch((e: Error) => app.log.error({ error: e.message }, 'Missed deadline check failed')); }, 15 * 60 * 1000);
    // Looked at every hour, done once a day for each agency, so it happens soon after the agency's day begins.
    const upkeep = () => { supervision.upkeepAllAgencies().catch((e: Error) => app.log.error({ error: e.message }, 'Daily upkeep failed')); };
    every(upkeep, 60 * 60 * 1000); once(upkeep, 2 * 60 * 1000);
  });
  // ----- Settings and reference lists -----
  app.get('/api/clinical/settings', async (request) => {
    const ctx = await requireMember(request);
    const values = settingsOf(ctx);
    return { settings: values, trainees_on: await traineesOn(ctx), vitalRanges: values.vitalRanges ?? DEFAULT_RANGES, info: clinicalSettingInfo, defaults: defaultClinicalSettings };
  });
  app.patch('/api/clinical/settings', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.customize');
    const body = z.object({
      noteLateEntryHours: z.number().min(1).max(720), noteSignDueHours: z.number().min(1).max(2160), cosignDays: z.number().int().min(1).max(90).nullable(), signWithoutPlan: z.enum(['warn', 'block', 'off']), cosignRoles: z.array(z.string().max(60)).max(30), cosignNoteTypes: z.array(z.string().max(60)).max(60),
      noteFreezeDays: z.number().int().min(1).max(365).nullable(), requireNoteTimes: z.boolean(), templatesNeedApproval: z.boolean(), logNoteTimes: z.boolean(), skipNoteStartScreen: z.boolean(), riskTaskLevel: z.enum(['low', 'moderate', 'high', 'imminent']).nullable(),
      copyForwardFields: z.array(z.string().max(60)).max(40), draftVersionMinutes: z.number().min(1).max(120), carePlanReviewMonths: z.number().int().min(1).max(36), carePlanReminderDays: z.array(z.number().int().min(0).max(180)).max(5), reviewers: z.array(z.object({ type: z.string().max(60), program_id: z.uuid().nullish(), user_id: z.string().max(80).nullish(), role_id: z.uuid().nullish() }).refine((l) => Boolean(l.user_id) !== Boolean(l.role_id), 'Choose a person or a role.')).max(60),
      reviewChecklists: z.record(z.string().max(60), z.array(z.string().trim().min(3).max(200)).max(30)), traineesOn: z.boolean(), traineeDisclosure: z.string().trim().max(2000),
      carePlanLevels: z.object({ need: level, goal: level.refine((l) => l.shown, 'A care plan must have goals.'), objective: level, action: level.refine((l) => l.shown, 'A care plan must have actions.') }), carePlanRequiresAssessment: z.boolean(),
      consentReminderDays: z.number().int().min(1).max(180), housingConsentRequired: z.boolean(), transitionFollowUpDays: z.number().int().min(1).max(60), transitionAckHours: z.number().int().min(1).max(168),
      transitionTasks: z.record(z.string().max(40), z.array(z.object({ subject: z.string().trim().min(3).max(200), dueDays: z.number().int().min(0).max(90), priority: z.enum(['normal', 'high']).optional() })).max(10)),
      referralStaleDays: z.number().int().min(1).max(365), referralFollowUpDays: z.number().int().min(1).max(180), screeningDesignated: z.boolean(), reassessmentMonths: z.number().int().min(1).max(36).nullable(),
      consentChecklist: z.array(z.string().max(60)).max(30),
      consentRules: z.array(z.object({ types: z.array(z.string().max(60)).min(1, 'Choose at least one consent.').max(30), program_id: z.uuid().nullish(), payer_id: z.uuid().nullish(), county: z.string().max(60).nullish() }).refine((r) => Boolean(r.program_id || r.payer_id || r.county), 'Choose a program, a health plan or a county.')).max(100),
      housingCounties: z.array(z.object({ county: z.string().min(1, 'County is required.').max(60), required: z.boolean(), source: z.string().trim().min(3, 'Source is required.').max(300) })).max(58).refine((l) => new Set(l.map((c) => c.county)).size === l.length, 'A county is listed twice.'),
      crisisProtocol: z.string().max(4000), crisisPhone: z.string().trim().max(30).nullable().transform((v) => v || null).refine((v) => !v || /^1?\d{10}$/.test(v.replace(/\D/g, '')), 'Enter a 10-digit phone number.'), flagTaskRoles: z.record(z.string().max(60), z.string().max(60)), under21AssessmentReminderDays: z.number().int().min(1).max(365).nullable(), assessmentFormDeciderId: z.string().max(80).nullable(),
      healthSections: z.record(z.uuid(), z.array(z.enum(SECTIONS)).max(20)),
      vitalRanges: z.array(z.object({ vital: z.enum(VITALS), from: z.number().int().min(0).max(1500), to: z.number().int().min(1).max(1500).nullable(), low: z.number().min(0).max(400).nullable(), high: z.number().min(0).max(400).nullable(), source: z.string().trim().min(3).max(300) }).refine((r) => r.to === null || r.to > r.from, 'The end of the age range is before its start.').refine((r) => r.low === null || r.high === null || r.high > r.low, 'The highest normal value is below the lowest.')).max(200).nullable(),
      riskFormula: z.object({ inputs: z.array(z.object({ label: z.string().trim().min(1).max(120), kind: z.enum(['ed_visits', 'admissions', 'flag', 'answer']), match: z.string().trim().max(120).nullish(), points: z.number().int().min(-100).max(100) })).min(1).max(20), levels: z.array(z.object({ label: z.string().trim().min(1).max(60), min: z.number().int().min(-1000).max(1000) })).min(1).max(10) }).nullable(),
    }).partial().strict().parse(request.body);
    if (body.traineesOn === false && (await query(`select 1 from membership m join role r on r.id = m.role_id where m.agency_id = $1 and 'trainee' = any(held_role_keys(m.agency_id, m.user_id)) and m.status <> 'deactivated' limit 1`, [ctx.agency.id])).length) throw badRequest('Somebody still has the Trainee role. Change their role or deactivate them first.');
    const next = { ...((ctx.agency.settings.clinical ?? {}) as Record<string, unknown>), ...body }; await forgetConfirmed(ctx, settingsOf(ctx), body);
    await query(`update agency set settings = jsonb_set(settings, '{clinical}', $2::jsonb), updated_at = $3 where id = $1`, [ctx.agency.id, JSON.stringify(next), now()]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', summary: `Changed clinical settings: ${settingWords(Object.keys(body))}`, ip: ctx.ip });
    return { settings: { ...defaultClinicalSettings, ...next } };
  });
  app.get('/api/clinical/reference', async (request) => {
    await requireMember(request);
    return { ascmiForms, carePlanDomains: carePlanDomains.map(([key, label]) => ({ key, label })), disclosureCategories, loopClosureReasons, screeningOverride: dhcsOverride };
  });
  app.post('/api/clinical/upkeep', async (request) => supervision.dailyUpkeep(await requireMember(request), true));

  // ----- Forms: definitions -----
  app.get<{ Querystring: { category?: string; status?: string; noteType?: string; q?: string } }>('/api/clinical/forms', async (request) => forms.listForms(await requireMember(request), request.query));
  app.post('/api/clinical/forms', async (request, reply) => {
    const ctx = await requireMember(request);
    const body = z.object({
      key: z.string().regex(/^[a-z][a-z0-9_]{1,59}$/, 'Use lowercase letters, numbers and underscores for the short key.'), name: z.string().min(2).max(200), category: z.string().max(60).optional(),
      description: z.string().max(2000).nullish(), definition: definition.optional(), note_types: z.array(z.string()).optional(), program_id: z.uuid().nullish(), copyFromId: z.uuid().optional(),
    }).parse(request.body);
    return reply.code(201).send(await forms.createForm(ctx, { ...body, definition: body.definition as unknown as FormDefinition | undefined }));
  });
  app.post('/api/clinical/forms/seed-standard', async (request) => {
    const ctx = await requireMember(request);
    assertCan(ctx, 'setup.customize');
    return forms.seedStandardForms(ctx, true);
  });
  app.get<{ Params: { id: string } }>('/api/clinical/forms/:id', async (request) => forms.getForm(await requireMember(request), id.parse(request.params).id));
  app.put<{ Params: { id: string } }>('/api/clinical/forms/:id/draft', async (request) => {
    const ctx = await requireMember(request);
    const body = z.object({ definition, version: z.string().optional() }).parse(request.body);
    await requirePen(ctx, 'form_definition', id.parse(request.params).id, undefined);
    return forms.saveFormDraft(ctx, id.parse(request.params).id, body.definition as unknown as FormDefinition, body.version);
  });
  app.post<{ Params: { id: string } }>('/api/clinical/forms/:id/publish', async (request) => forms.publishForm(await requireMember(request), id.parse(request.params).id, ...(({ changeNote: c, effectiveOn: e }) => [c, e] as const)(z.object({ changeNote: z.string().max(1000).nullish(), effectiveOn: z.iso.date().nullish() }).parse(request.body ?? {}))));
  app.post<{ Params: { id: string } }>('/api/clinical/forms/:id/retire', async (request) => forms.retireForm(await requireMember(request), id.parse(request.params).id, z.object({ retire: z.boolean().default(true) }).parse(request.body ?? {}).retire));
  app.post<{ Params: { id: string } }>('/api/clinical/forms/:id/confirm-license', async (request) => forms.confirmLicense(await requireMember(request), id.parse(request.params).id, z.object({ reference: z.string().min(3).max(250) }).parse(request.body).reference));
  app.post<{ Params: { id: string } }>('/api/clinical/forms/:id/load-wording', async (request) => forms.loadWording(await requireMember(request), id.parse(request.params).id, z.object({ definition }).parse(request.body).definition as unknown as FormDefinition));
  app.get<{ Params: { id: string }; Querystring: { from?: string; to?: string } }>('/api/clinical/forms/:id/compare', async (request) => {
    const q = z.object({ from: z.coerce.number().int().min(1), to: z.union([z.literal('draft'), z.coerce.number().int().min(1)]).default('draft') }).parse(request.query);
    return forms.compareVersions(await requireMember(request), id.parse(request.params).id, q.from, q.to);
  });
  app.post<{ Params: { id: string } }>('/api/clinical/forms/:id/preview', async (request) => {
    const body = z.object({ answers: answers.default({}), useDraft: z.boolean().optional(), memberId: z.uuid().optional(), lang: z.enum(['en', 'es']).optional() }).parse(request.body ?? {});
    return forms.previewForm(await requireMember(request), id.parse(request.params).id, body.answers, body);
  });

  // ----- Forms: responses (screenings, assessments, any completed form) -----
  app.post('/api/clinical/responses', async (request, reply) => {
    const body = z.object({
      formId: z.uuid().optional(), formKey: z.string().max(60).optional(), memberId: z.uuid(), episodeId: z.uuid().nullish(), language: z.enum(['en', 'es']).optional(), fillSource: z.enum(['staff', 'member', 'staff_assisted']).optional(), answerSource: z.enum(['in_person', 'phone', 'video', 'paper']).nullish(),
      dueDate: day.nullish(), noteId: z.uuid().nullish(), sensitive: z.boolean().optional(),
    }).refine((b) => b.formId || b.formKey, 'Choose the form.').parse(request.body);
    return reply.code(201).send(await forms.startResponse(await requireMember(request), body));
  });
  app.get<{ Params: { id: string } }>('/api/clinical/responses/:id', async (request) => forms.getResponse(await requireMember(request), id.parse(request.params).id));
  app.patch<{ Params: { id: string } }>('/api/clinical/responses/:id', async (request) => {
    const body = z.object({ answers, merge: z.boolean().optional(), version: z.string().optional(), answerSource: z.enum(['in_person', 'phone', 'video', 'paper']).nullish(), confirmed: z.array(z.string().max(120)).max(400).optional() }).parse(request.body);
    return forms.saveResponse(await requireMember(request), id.parse(request.params).id, body.answers, body);
  });
  app.post<{ Params: { id: string } }>('/api/clinical/responses/:id/complete', async (request) => forms.completeResponse(await requireMember(request), id.parse(request.params).id, ...(({ answers: a, unanswered: u }) => [a, u] as const)(z.object({ answers: answers.optional(), unanswered: z.array(z.object({ field: z.string().max(120), state: z.enum(['declined', 'not_asked']), reason: z.string().trim().max(500).nullish() })).max(400).default([]) }).parse(request.body ?? {}))));
  app.post<{ Params: { id: string } }>('/api/clinical/responses/:id/verify', async (request) => forms.verifyResponse(await requireMember(request), id.parse(request.params).id, z.object({ acceptFields: z.array(z.string()).default([]) }).parse(request.body ?? {}).acceptFields));
  app.post<{ Params: { id: string } }>('/api/clinical/responses/:id/sign', async (request) => forms.signResponse(await requireMember(request), id.parse(request.params).id));
  app.post<{ Params: { id: string } }>('/api/clinical/responses/:id/amend', async (request) => forms.amendResponse(await requireMember(request), id.parse(request.params).id, z.object({ reason: z.string().min(3).max(500), text: z.string().min(1).max(20000) }).parse(request.body)));
  app.get<{ Params: { id: string } }>('/api/clinical/responses/:id/signature', async (request) => forms.verifyResponseSignature(await requireMember(request), id.parse(request.params).id));
  app.get<{ Params: { id: string } }>('/api/clinical/responses/:id/print', async (request) => { const ctx = await requireMember(request); refusePaper(ctx); return forms.printResponse(ctx, id.parse(request.params).id); });
  app.post<{ Params: { id: string } }>('/api/clinical/responses/:id/member-link', async (request) => forms.createMemberLink(await requireMember(request), id.parse(request.params).id, z.object({ days: z.number().int().min(1).max(30).default(7) }).parse(request.body ?? {}).days));
  app.post<{ Params: { id: string } }>('/api/clinical/responses/:id/submit-for-review', async (request) => forms.submitResponseForReview(await requireMember(request), id.parse(request.params).id, z.object({ reviewerId: z.string().nullish() }).parse(request.body ?? {}).reviewerId));
  app.post<{ Params: { id: string } }>('/api/clinical/responses/:id/review', async (request) => { const body = decision.parse(request.body); return forms.reviewResponse(await requireMember(request), id.parse(request.params).id, body.decision, body.comment); });
  app.post<{ Params: { id: string } }>('/api/clinical/responses/:id/reassess', async (request, reply) => reply.code(201).send(await forms.startReassessment(await requireMember(request), id.parse(request.params).id)));
  app.post<{ Params: { id: string } }>('/api/clinical/responses/:id/override', async (request) => forms.overrideScreening(await requireMember(request), id.parse(request.params).id, z.object({ reason: z.enum(['HIGHER', 'LOWER']), rationale: z.string().min(10).max(4000) }).parse(request.body)));
  app.get('/api/clinical/assessment-compliance', async (request) => ({ items: await (await import('../modules/clinical/assessment-tasks.js')).complianceList(await requireMember(request)) }));
  app.get<{ Params: { memberId: string } }>('/api/clinical/members/:memberId/measures', async (request) => (await import('../modules/clinical/measures.js')).measureTrends(await requireMember(request), z.uuid().parse(request.params.memberId)));
  app.get('/api/clinical/screening-setup', async (request) => (await import('../modules/clinical/needs.js')).screeningChoices(await requireMember(request)));
  app.get('/api/clinical/need-codes', async (request) => (await import('../modules/clinical/needs.js')).needCodes(await requireMember(request)));
  app.get<{ Params: { memberId: string } }>('/api/clinical/members/:memberId/risk', async (request) => (await import('../modules/clinical/needs.js')).riskView(await requireMember(request), z.uuid().parse(request.params.memberId)));
  app.get('/api/clinical/override-license', async (request) => ({ license: await forms.overrideLicense(await requireMember(request)) }));
  app.post<{ Params: { id: string } }>('/api/clinical/responses/:id/substance-referral', async (request) => forms.recordSudOffer(await requireMember(request), id.parse(request.params).id, z.object({ state: z.enum(['offered', 'accepted', 'declined']) }).parse(request.body).state));
  app.post<{ Params: { id: string } }>('/api/clinical/responses/:id/attach-referral', async (request) => forms.attachToReferral(await requireMember(request), id.parse(request.params).id, z.object({ referralId: z.uuid() }).parse(request.body).referralId));
  app.get<{ Querystring: { withinDays?: string; mine?: string } }>('/api/clinical/assessments/due', async (request) => forms.assessmentsDue(await requireMember(request), { withinDays: request.query.withinDays ? Number(request.query.withinDays) : undefined, mine: bool(request.query.mine) }));
  app.get<{ Params: { memberId: string; formKey: string } }>('/api/clinical/members/:memberId/scores/:formKey', async (request) => forms.scoreHistory(await requireMember(request), z.uuid().parse(request.params.memberId), z.string().max(60).parse(request.params.formKey)));

  // Member link: no sign-in. The token in the path is the only key; nothing from the member's record is returned.
  await app.register(formsRoutes);

  // ----- Notes -----
  app.get<{ Querystring: { noteType?: string; programId?: string; appointmentTypeId?: string } }>('/api/clinical/note-templates', async (request) => notes.noteTemplatesFor(await requireMember(request), request.query.noteType, { programId: request.query.programId, appointmentTypeId: request.query.appointmentTypeId }));
  app.post('/api/clinical/notes', async (request, reply) => {
    const ctx = await requireMember(request);
    const body = z.record(z.string(), z.unknown()).parse(request.body);
    // Where the agency requires an appointment first, a note about a member starts from the appointment, not from here (SCHD-059).
    const { schedulingSettings } = await import('../modules/scheduling/access.js');
    if (schedulingSettings(ctx.agency).note_without_appointment === false && body.member_id && !['administrative', 'supervision', 'outreach'].includes(String(body.type ?? '')))
      throw new HttpError(400, 'needs_appointment', 'Your agency requires an appointment before a note. Book the visit, then start the note from the appointment.');
    return reply.code(201).send(await notes.createNote(ctx, body));
  });
  app.get<{ Querystring: { scope?: string; userId?: string } }>('/api/clinical/notes/unsigned', async (request) => {
    const ctx = await requireMember(request);
    await supervision.dailyUpkeep(ctx);
    return notes.unsignedWorklist(ctx, { scope: z.enum(['mine', 'team', 'all']).default('mine').parse(request.query.scope), userId: request.query.userId });
  });
  app.post('/api/clinical/notes/copy-forward', async (request, reply) => reply.code(201).send(await notes.copyForwardNote(await requireMember(request), z.object({ memberId: z.uuid(), fromNoteId: z.uuid().optional(), serviceDate: day.optional() }).parse(request.body))));
  app.get<{ Params: { id: string } }>('/api/clinical/notes/:id', async (request) => notes.getNote(await requireMember(request), id.parse(request.params).id));
  app.patch<{ Params: { id: string } }>('/api/clinical/notes/:id/draft', async (request) => {
    const body = z.object({ patch: z.record(z.string(), z.unknown()), version: z.string().optional(), keepVersion: z.boolean().optional(), tab: z.string().max(64).optional(), parts: z.array(NotePart).max(80).optional() }).parse(request.body);
    const ctx = await requireMember(request); const noteId = id.parse(request.params).id; await requirePen(ctx, 'note', noteId, body.tab);
    return notes.saveDraft(ctx, noteId, body.patch, body);
  });
  app.get<{ Params: { id: string } }>('/api/clinical/notes/:id/versions', async (request) => notes.noteVersions(await requireMember(request), id.parse(request.params).id));
  app.post<{ Params: { id: string } }>('/api/clinical/notes/:id/restore', async (request) => notes.restoreVersion(await requireMember(request), id.parse(request.params).id, z.object({ versionId: z.uuid() }).parse(request.body).versionId));
  app.post<{ Params: { id: string } }>('/api/clinical/notes/:id/sign', async (request) => notes.signNote(await requireMember(request), id.parse(request.params).id, z.object({ cosignerId: z.string().nullish(), lateEntryReason: z.string().max(250).nullish() }).parse(request.body ?? {})));
  app.post<{ Params: { id: string } }>('/api/clinical/notes/:id/cosign', async (request) => notes.cosignNote(await requireMember(request), id.parse(request.params).id, z.object({ comment: z.string().max(4000).nullish() }).parse(request.body ?? {})));
  app.post<{ Params: { id: string } }>('/api/clinical/notes/:id/return', async (request) => notes.returnNote(await requireMember(request), id.parse(request.params).id, z.object({ comment: z.string().min(3).max(4000) }).parse(request.body).comment));
  app.post<{ Params: { id: string } }>('/api/clinical/notes/:id/amend', async (request) => notes.amendNote(await requireMember(request), id.parse(request.params).id, z.object({ kind: z.enum(['amendment', 'addendum']).optional(), reason: z.string().min(3).max(500), text: z.string().min(1).max(50000) }).parse(request.body)));
  app.get<{ Params: { id: string } }>('/api/clinical/notes/:id/signature', async (request) => notes.verifyNote(await requireMember(request), id.parse(request.params).id));
  app.post<{ Params: { id: string } }>('/api/clinical/group-sessions/:id/sign-notes', async (request) => signGroupNotes(await requireMember(request), id.parse(request.params).id, z.object({ read: z.array(z.uuid()).min(1).max(300) }).parse(request.body).read));

  // ----- Care plans -----
  app.get<{ Params: { id: string } }>('/api/clinical/episodes/:id/care-plans', async (request) => careplans.plansForEpisode(await requireMember(request), id.parse(request.params).id));
  app.post('/api/clinical/care-plans', async (request, reply) => reply.code(201).send(await careplans.createCarePlan(await requireMember(request), z.object({ episodeId: z.uuid(), assessmentId: z.uuid().nullish(), startDate: day.optional(), reviewCycleMonths: z.number().int().min(1).max(36).optional() }).parse(request.body))));
  app.get<{ Querystring: { withinDays?: string; mine?: string } }>('/api/clinical/care-plans/reviews-due', async (request) => careplans.reviewsDue(await requireMember(request), { withinDays: request.query.withinDays ? Number(request.query.withinDays) : undefined, mine: bool(request.query.mine) }));
  app.post('/api/clinical/care-plans/library/seed', async (request) => careplans.seedPlanLibrary(await requireMember(request)));
  app.get<{ Params: { id: string } }>('/api/clinical/care-plans/:id', async (request) => careplans.getCarePlan(await requireMember(request), id.parse(request.params).id));
  app.post<{ Params: { id: string } }>('/api/clinical/care-plans/:id/new-version', async (request, reply) => reply.code(201).send(await careplans.newVersion(await requireMember(request), id.parse(request.params).id, z.object({ reason: z.string().min(3).max(500) }).parse(request.body).reason)));
  app.post<{ Params: { id: string } }>('/api/clinical/care-plans/:id/apply-template', async (request) => { const body = z.object({ templateId: z.uuid(), goalId: z.uuid().optional() }).parse(request.body); return careplans.applyTemplate(await requireMember(request), id.parse(request.params).id, body.templateId, body.goalId); });
  app.post<{ Params: { id: string } }>('/api/clinical/care-plans/:id/submit', async (request) => careplans.submitCarePlan(await requireMember(request), id.parse(request.params).id, z.object({ reviewerId: z.string().nullish() }).parse(request.body ?? {}).reviewerId));
  app.post<{ Params: { id: string } }>('/api/clinical/care-plans/:id/review', async (request) => {
    const ctx = await requireMember(request); const body = decision.parse(request.body); const planId = id.parse(request.params).id;
    return body.decision === 'approved' ? careplans.approveCarePlan(ctx, planId, body.comment) : careplans.returnCarePlan(ctx, planId, body.comment ?? '');
  });
  app.post<{ Params: { id: string } }>('/api/clinical/care-plans/:id/member-signature', async (request) => careplans.recordMemberSignature(await requireMember(request), id.parse(request.params).id, z.object({ signerName: z.string().max(200).optional(), relationship: z.string().max(60).nullish(), method: z.enum(['written', 'verbal']).optional(), signedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a date.').nullish(), fileId: z.uuid().nullish(), declined: z.boolean().optional(), reason: z.string().max(60).nullish(), note: z.string().max(500).nullish() }).parse(request.body)));
  app.post<{ Params: { id: string } }>('/api/clinical/care-plans/:id/summary-shared', async (request) => careplans.recordSummaryShared(await requireMember(request), id.parse(request.params).id, z.object({ how: z.string().min(2).max(200) }).parse(request.body).how));
  app.post<{ Params: { id: string } }>('/api/clinical/care-plans/:id/reviewed', async (request) => careplans.markReviewed(await requireMember(request), id.parse(request.params).id, z.object({ note: z.string().max(500).nullish() }).parse(request.body ?? {}).note));
  app.get<{ Params: { id: string }; Querystring: { with?: string } }>('/api/clinical/care-plans/:id/compare', async (request) => careplans.compareCarePlans(await requireMember(request), id.parse(request.params).id, request.query.with ? z.uuid().parse(request.query.with) : undefined));
  app.post<{ Params: { id: string } }>('/api/clinical/goals/:id/progress', async (request) => careplans.updateGoalProgress(await requireMember(request), id.parse(request.params).id, z.object({ progress_pct: z.number().min(0).max(100).nullish(), status: z.string().max(40).nullish(), note: z.string().max(4000).nullish(), noteId: z.uuid().nullish() }).parse(request.body)));
  app.post<{ Params: { id: string } }>('/api/clinical/interventions/:id/task', async (request, reply) => reply.code(201).send(await careplans.taskForAction(await requireMember(request), id.parse(request.params).id)));

  // ----- Health record -----
  app.get<{ Params: { id: string } }>('/api/clinical/members/:id/chart', async (request) => health.chartSummary(await requireMember(request), id.parse(request.params).id));
  app.get('/api/clinical/icd10/status', async (request) => health.icd10Status(await requireMember(request)));
  app.get<{ Querystring: { q?: string; limit?: string } }>('/api/clinical/icd10', async (request) => health.searchIcd10(await requireMember(request), String(request.query.q ?? ''), request.query.limit ? Number(request.query.limit) : 25));
  app.get<{ Params: { code: string } }>('/api/clinical/icd10/:code', async (request) => health.checkIcd10(await requireMember(request), z.string().max(10).parse(request.params.code)));
  app.post('/api/clinical/medication-reconciliations', async (request, reply) => reply.code(201).send(await health.startReconciliation(await requireMember(request), z.object({ memberId: z.uuid(), transitionEventId: z.uuid().nullish() }).parse(request.body))));
  app.post<{ Params: { id: string } }>('/api/clinical/medication-reconciliations/:id/complete', async (request) => {
    const item = z.object({ medication_id: z.uuid().nullish(), name: z.string().max(250), dose: z.string().max(250).nullish(), route: z.string().max(60).nullish(), frequency: z.string().max(250).nullish(), prescriber: z.string().max(250).nullish(), action: z.enum(['continue', 'change', 'stop', 'new', 'clarify']), note: z.string().max(1000).nullish(), new_dose: z.string().max(250).nullish(), new_frequency: z.string().max(250).nullish() });
    const body = z.object({ items: z.array(item).max(200), sources: z.array(z.string()).optional(), discrepancies: z.string().max(10000).nullish(), actions: z.string().max(10000).nullish(), prescriberNotified: z.boolean().optional(), memberHasList: z.boolean().optional() }).parse(request.body);
    return health.completeReconciliation(await requireMember(request), id.parse(request.params).id, body);
  });
  app.get<{ Querystring: { mine?: string; days?: string } }>('/api/clinical/transitions/worklist', async (request) => health.transitionWorklist(await requireMember(request), { mine: bool(request.query.mine), days: request.query.days ? Number(request.query.days) : undefined }));
  app.get<{ Params: { id: string } }>('/api/clinical/transitions/:id/guide', async (request) => transitions.transitionGuide(await requireMember(request), id.parse(request.params).id));
  app.post<{ Params: { id: string } }>('/api/clinical/transitions/:id/take-over', async (request) => transitions.takeOver(await requireMember(request), id.parse(request.params).id));
  app.get('/api/clinical/transitions/template', async (request) => { const ctx = await requireMember(request); return { defaults: transitions.DEFAULT_TASKS, own: (ctx.agency.settings.clinical as { transitionTasks?: unknown } | undefined)?.transitionTasks ?? {}, ending: transitions.ENDING_TYPES }; });
  app.post<{ Params: { id: string } }>('/api/clinical/transitions/:id/acknowledge', async (request) => health.acknowledgeTransition(await requireMember(request), id.parse(request.params).id));
  // One page per transition and per pregnancy, worked through steps.
  const kinds = { transitions: 'transition_event', pregnancies: 'pregnancy' } as const;
  for (const [path, kind] of Object.entries(kinds)) {
    app.get<{ Params: { id: string } }>(`/api/clinical/${path}/:id/case`, async (request) => tcs.careDetail(await requireMember(request), kind, id.parse(request.params).id));
    app.post<{ Params: { id: string; step: string } }>(`/api/clinical/${path}/:id/case/steps/:step`, async (request) => tcs.runCareStep(await requireMember(request), kind, id.parse({ id: request.params.id }).id, request.params.step, z.record(z.string(), z.unknown()).parse(request.body ?? {})));
  }
  app.get('/api/clinical/pregnancies/worklist', async (request) => tcs.pregnancyWorklist(await requireMember(request)));
  // Always answers "not connected" (501). No prescription is ever created, sent or simulated here.

  // ----- Consents and disclosures -----
  app.post('/api/clinical/consents/ascmi-form', async (request) => { await requireMember(request); return consents.ascmiChoice(z.object({ managed_care: z.boolean().optional(), bh_services: z.boolean().optional(), ji_prerelease: z.boolean().optional() }).parse(request.body)); });
  app.get<{ Params: { id: string } }>('/api/clinical/members/:id/consents', async (request) => consents.consentPanel(await requireMember(request), id.parse(request.params).id));
  app.post('/api/clinical/consents', async (request, reply) => reply.code(201).send(await consents.recordConsent(await requireMember(request), z.record(z.string(), z.unknown()).parse(request.body))));
  app.post<{ Params: { id: string } }>('/api/clinical/consents/:id/revoke', async (request) => consents.revokeConsent(await requireMember(request), id.parse(request.params).id, z.object({ signedOn: day, receivedOn: day, method: z.enum(['written', 'electronic', 'verbal']), notes: z.string().max(2000).nullish() }).parse(request.body)));
  app.post<{ Params: { id: string } }>('/api/clinical/consents/:id/end', async (request) => consents.endConsent(await requireMember(request), id.parse(request.params).id, z.object({ endedOn: day, reason: z.string().min(3).max(250), guardianshipChanged: z.boolean().optional() }).parse(request.body)));
  app.post('/api/clinical/disclosures/check', async (request) => {
    const body = z.object({ memberId: z.uuid(), categories: z.array(category).min(1), recipientName: z.string().max(250).nullish(), recipientOrganizationId: z.uuid().nullish(), purpose: z.string().max(60).optional(), on: day.optional(), outOfState: z.boolean().optional() }).parse(request.body);
    const ctx = await requireMember(request);
    assertCan(ctx, 'consent.view');
    return consents.canDiscloseMany(ctx, { ...body, categories: body.categories as DisclosureCategory[] });
  });
  app.post('/api/clinical/disclosures', async (request, reply) => {
    const body = z.object({
      memberId: z.uuid(), episodeId: z.uuid().nullish(), recipientName: z.string().min(2).max(250), recipientOrganizationId: z.uuid().nullish(), careTeamMemberId: z.uuid().nullish(), outOfState: z.boolean().optional(),
      purpose: z.string().max(60), purposeDetail: z.string().max(500).nullish(), categories: z.array(category).min(1), description: z.string().min(3).max(10000), route: z.string().max(60).nullish(), documentRef: z.string().max(250).nullish(),
      referralOutId: z.uuid().nullish(), requiredByLaw: z.string().max(500).nullish(), recipientState: z.string().length(2).nullish(), part2Notice: z.boolean().optional(), at: z.iso.datetime({ offset: true }).nullish(), happened: z.boolean().optional(),
    }).parse(request.body);
    return reply.code(201).send(await consents.logDisclosure(await requireMember(request), { ...body, at: body.at ? new Date(body.at) : null, categories: body.categories as DisclosureCategory[] }));
  });
  // The notice page that goes with substance use treatment records, made from the consent that allows it.
  app.get<{ Params: { id: string }; Querystring: Record<string, string> }>('/api/clinical/members/:id/part2-notice', async (request, reply) => {
    const ctx = await requireMember(request); assertCan(ctx, 'disclosure.create'); const memberId = id.parse(request.params).id; const q = z.object({ recipientName: z.string().max(250).optional(), recipientOrganizationId: z.uuid().optional(), purpose: z.string().max(60).optional() }).parse(request.query);
    const check = await consents.canDiscloseMany(ctx, { memberId, categories: ['sud_part2'], ...q }); const d = check.decisions[0]!; if (!d.allowed || !d.consent_id) throw badRequest(d.allowed ? 'No consent is needed for this, so there is no notice page.' : d.reason);
    return reply.header('content-type', 'application/pdf').header('cache-control', 'no-store').header('content-disposition', 'inline; filename="Notice to the recipient.pdf"').send(await part2Page(ctx, memberId, d.consent_id));
  });
  app.get<{ Params: { id: string }; Querystring: { from?: string; to?: string } }>('/api/clinical/members/:id/disclosures', async (request) => consents.disclosureAccounting(await requireMember(request), id.parse(request.params).id, request.query.from ? day.parse(request.query.from) : undefined, request.query.to ? day.parse(request.query.to) : undefined));

  // The chosen parts of a chart as one PDF, for use inside the agency.
  app.post<{ Params: { id: string } }>('/api/clinical/members/:id/chart-paper', async (request, reply) => {
    const body = z.object({ parts: z.array(z.enum(CHART_PARTS)).min(1, 'Choose at least one part of the chart.').max(CHART_PARTS.length), from: day.nullish(), to: day.nullish() }).parse(request.body);
    const made = await chartPaper(await requireMember(request), id.parse(request.params).id, body);
    return reply.header('content-type', 'application/pdf').header('cache-control', 'no-store').header('content-disposition', `attachment; filename="${made.name.replace(/[^\w .-]/g, '')}"`).send(Buffer.from(made.bytes));
  });

  // ----- Referrals out -----
  app.post('/api/clinical/referrals-out', async (request, reply) => {
    const body = z.record(z.string(), z.unknown()).parse(request.body);
    const shared = z.array(category).optional().parse(body.shared_categories);
    return reply.code(201).send(await referrals.createReferralOut(await requireMember(request), { ...body, shared_categories: shared as DisclosureCategory[] | undefined, part2_notice: body.part2_notice === true }));
  });
  app.get<{ Querystring: { mine?: string; memberId?: string } }>('/api/clinical/referrals-out/worklist', async (request) => {
    const ctx = await requireMember(request);
    await supervision.dailyUpkeep(ctx);
    return referrals.referralWorklist(ctx, { mine: bool(request.query.mine), memberId: request.query.memberId ? z.uuid().parse(request.query.memberId) : undefined });
  });
  app.get<{ Params: { id: string } }>('/api/clinical/referrals-out/:id/guide', async (request) => referrals.referralGuide(await requireMember(request), id.parse(request.params).id));
  app.post('/api/clinical/referrals-out/consent-task', async (request, reply) => reply.code(201).send(await referrals.consentTaskForReferral(await requireMember(request), z.object({ memberId: z.uuid(), episodeId: z.uuid().nullish(), categories: z.array(z.string().max(60)).min(1).max(30), recipientName: z.string().max(200).nullish() }).parse(request.body))));
  app.post<{ Params: { id: string } }>('/api/clinical/referrals-out/:id/status', async (request) => referrals.addReferralStatus(await requireMember(request), id.parse(request.params).id, z.object({ status: z.string().max(40), on: day.optional(), closureReason: z.string().max(2).nullish(), reason: z.string().max(500).nullish(), outcome: z.string().max(60).nullish(), note: z.string().max(2000).nullish() }).parse(request.body)));
  app.post<{ Params: { id: string } }>('/api/clinical/referrals-out/:id/send', async (request) => {
    const body = z.record(z.string(), z.unknown()).parse(request.body ?? {}); const shared = z.array(category).optional().parse(body.shared_categories);
    return referrals.sendDraft(await requireMember(request), id.parse(request.params).id, { ...body, shared_categories: shared as DisclosureCategory[] | undefined, part2_notice: body.part2_notice === true });
  });
  app.post<{ Params: { id: string } }>('/api/clinical/referrals-out/:id/outcome', async (request) => referrals.recordReferralOutcome(await requireMember(request), id.parse(request.params).id, z.object({ outcome: z.string().max(60), date: day.optional(), notes: z.string().max(4000).nullish() }).parse(request.body)));
  app.post<{ Params: { id: string } }>('/api/clinical/referrals-out/:id/follow-up', async (request) => referrals.recordReferralFollowUp(await requireMember(request), id.parse(request.params).id, z.object({ note: z.string().min(1).max(4000), nextDate: day.nullish() }).parse(request.body)));
  app.post<{ Params: { id: string } }>('/api/clinical/referrals-out/:id/re-refer', async (request, reply) => reply.code(201).send(await referrals.reReferral(await requireMember(request), id.parse(request.params).id, z.object({ to: z.object({ organization_id: z.uuid().nullish(), organization_name: z.string().max(250).nullish() }).nullish() }).parse(request.body ?? {}).to ?? undefined)));

  // ----- Supervision -----
  app.get<{ Querystring: { scope?: string; type?: string; status?: string } }>('/api/clinical/review-queue', async (request) => supervision.reviewQueue(await requireMember(request), { scope: z.enum(['mine', 'all', 'sent']).default('mine').parse(request.query.scope), type: request.query.type, status: request.query.status }));
  app.post<{ Params: { id: string } }>('/api/clinical/review-queue/:id/decide', async (request) => { const body = decision.parse(request.body); return supervision.decideReview(await requireMember(request), id.parse(request.params).id, body.decision, body.comment); });
  app.post<{ Params: { id: string } }>('/api/clinical/review-queue/:id/reassign', async (request) => supervision.reassignReview(await requireMember(request), id.parse(request.params).id, z.object({ reviewerId: z.string().min(1) }).parse(request.body).reviewerId));
  app.get<{ Querystring: { userId?: string; detail?: string } }>('/api/clinical/caseload', async (request) => supervision.caseloadSummary(await requireMember(request), { userId: request.query.userId, detail: bool(request.query.detail) }));
  app.post<{ Params: { id: string } }>('/api/clinical/supervision-sessions/:id/sign', async (request) => supervision.signSupervision(await requireMember(request), id.parse(request.params).id));
  app.post<{ Params: { id: string } }>('/api/clinical/supervision-sessions/:id/acknowledge', async (request) => supervision.acknowledgeSupervision(await requireMember(request), id.parse(request.params).id));
  app.get<{ Params: { userId: string }; Querystring: { from?: string; to?: string } }>('/api/clinical/supervision-log/:userId', async (request) => supervision.supervisionLog(await requireMember(request), request.params.userId, request.query.from ? day.parse(request.query.from) : undefined, request.query.to ? day.parse(request.query.to) : undefined));
}
