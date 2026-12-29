// Plan forms: the health plan's own fillable forms, completed on the plan's PDF (flow steps b_refform, f_up, g_up, n_forme).
import { assertClean } from '../modules/documents/storage.js';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requireMember } from '../lib/context.js';
import { disclosureCategories } from '../modules/clinical/rules.js';
import { badRequest } from '../lib/errors.js';
import '../modules/planforms/steps.js';
import '../modules/planforms/boxes.js';
import { ensureGuides } from '../modules/planforms/service-guide.js';
import '../modules/planforms/methods.js';
import * as forms from '../modules/planforms/forms.js';
import { addOwnBlank, blankOf, HAND_KINDS, lateByHand, type HandKind } from '../modules/planforms/hand.js';
import { every, once, type Job } from '../lib/jobs.js';

const id = z.object({ id: z.string().uuid() });
const uuid = z.string().uuid();
const subject = z.object({ memberId: uuid.nullable().optional(), referralId: uuid.nullable().optional(), episodeId: uuid.nullable().optional() });
let timer: Job | null = null;

export async function planFormRoutes(app: FastifyInstance) {
  app.addHook('onReady', async () => {
    if (process.env.DISABLE_JOBS === 'true' || timer) return;
    const tick = () => Promise.all([
        forms.flagMissingConfirmations().then((n) => { if (n) app.log.info({ forms: n }, 'Plan forms with overdue confirmation flagged'); }).catch((e: Error) => app.log.error({ error: e.message }, 'Plan form confirmation check failed')),
      // The stored files of the form library are still the bytes that were stored.
        import('../modules/planforms/library/watch.js').then((m) => m.verifyFiles()).then((r) => { if (r.wrong.length) app.log.error({ forms: r.wrong }, 'A stored plan form has changed since it was saved'); }).catch((e: Error) => app.log.error({ error: e.message }, 'Check of the stored plan forms failed')),
        ensureGuides().then((m) => { if (m.length) app.log.info({ guides: m }, 'A plan’s reference guide could not be fetched in the edition on file: add it in the console'); }).catch((e: Error) => app.log.error({ error: e.message }, 'Reference guide check failed')),
        lateByHand().then((n) => { if (n) app.log.info({ forms: n }, 'Late answers of plans turned into tasks'); }).catch((e: Error) => app.log.error({ error: e.message }, 'Late plan answers check failed')),
        import('../modules/casework/authorization.js').then(async (m) => { await (await import('../modules/casework/closing.js')).makeGraduationReviews(); await (await import('../modules/casework/auth-actions.js')).resendUnopened(); await m.flagExpiring(); await m.flagStreamlinedEnds(); await (await import('../modules/casework/auth-use.js')).flagUnits(); return m.flagLateDecisions(); }).then((n) => { if (n) app.log.info({ authorizations: n }, 'Late plan decisions flagged'); }).catch((e: Error) => app.log.error({ error: e.message }, 'Late decision check failed')),
        import('../modules/clinical/assessment-tasks.js').then((m) => m.syncAllAssessmentTasks()).catch((e: Error) => app.log.error({ error: e.message }, 'Assessment task check failed')),
        import('../modules/clinical/documentation-rules.js').then((m) => m.documentationTasks()).catch((e: Error) => app.log.error({ error: e.message }, 'Documentation rule check failed')),
        import('../modules/clinical/measures.js').then((m) => m.runMeasures()).catch((e: Error) => app.log.error({ error: e.message }, 'Assigned measure check failed')),
    ]);
    timer = every(tick, 24 * 60 * 60 * 1000);
    // The first run comes a few minutes after start, so a server that restarts often still runs its daily checks.
    once(tick, 3 * 60 * 1000);
  });

  app.get('/api/plan-forms/options', async (request) => forms.options(await requireMember(request), subject.extend({ kind: z.string().max(120).regex(/^[a-z_,]+$/).optional() }).parse(request.query)));
  app.get('/api/plan-forms/started', async (request) => forms.startedFor(await requireMember(request), z.object({ memberId: z.string().uuid() }).parse(request.query)));
  app.post('/api/plan-forms', async (request) => forms.start(await requireMember(request), subject.extend({ formId: z.string().min(1).max(40), reason: z.string().max(500).nullish() }).parse(request.body)));
  app.post('/api/plan-forms/blanks', async (request) => {
    const ctx = await requireMember(request);
    if (!request.isMultipart()) throw badRequest('Choose the blank PDF.');
    const fields: Record<string, string> = {}; let bytes: Buffer | null = null;
    for await (const part of request.parts()) {
      if (part.type === 'file') bytes = await part.toBuffer();
      else if (typeof part.value === 'string') fields[part.fieldname] = part.value;
    }
    if (!bytes) throw badRequest('Choose the blank PDF.'); await assertClean(bytes);
    return forms.addBlank(ctx, String(fields.set ?? ''), String(fields.form ?? ''), bytes);
  });
  // A plan's own blank, or its next edition, for a plan whose forms are worked by hand.
  app.post('/api/plan-forms/own-blanks', async (request) => {
    const ctx = await requireMember(request); if (!request.isMultipart()) throw badRequest('Choose the blank PDF.'); const f: Record<string, string> = {}; let file: { bytes: Buffer; name: string } | null = null;
    for await (const part of request.parts()) { if (part.type === 'file') file = { bytes: await part.toBuffer(), name: part.filename ?? 'form.pdf' }; else if (typeof part.value === 'string') f[part.fieldname] = part.value; } if (!file) throw badRequest('Choose the blank PDF.'); await assertClean(file.bytes);
    const i = z.object({ payer_id: uuid, title: z.string().max(200).default(''), kind: z.enum(Object.keys(HAND_KINDS) as [HandKind, ...HandKind[]], 'Type is required.'), number: z.string().max(80).optional(), edition: z.string().max(80).default(''), language: z.string().max(60).optional(), source: z.string().max(500).default(''), replaces: uuid.optional() }).parse(f);
    return addOwnBlank(ctx, { payerId: i.payer_id, title: i.title, kind: i.kind, number: i.number, edition: i.edition, language: i.language, source: i.source, replaces: i.replaces }, file);
  });
  app.get<{ Params: { id: string } }>('/api/plan-forms/own-blanks/:id/file', async (request, reply) => {
    const ctx = await requireMember(request); if (!ctx.can('plan_form.view')) throw badRequest('Your role cannot open plan forms.'); const b = await blankOf(ctx.agency.id, id.parse(request.params).id);
    return reply.header('content-type', b.mime).header('cache-control', 'private, max-age=3600').header('content-disposition', `attachment; filename="${b.file_name.replace(/[^\x20-\x7e]|["\\]/g, '_')}"`).send(b.bytes);
  });
  app.get('/api/plan-forms/statement', async (request) => { await requireMember(request); return { statement: forms.finalStatement() }; });
  app.get<{ Params: { id: string } }>('/api/plan-forms/:id', async (request) => forms.view(await requireMember(request), id.parse(request.params).id));
  app.put<{ Params: { id: string } }>('/api/plan-forms/:id/entries', async (request) => forms.save(await requireMember(request), id.parse(request.params).id,
    z.object({ text: z.record(z.string().max(200), z.string().max(20_000)).optional(), checks: z.record(z.string().max(200), z.string().max(200)).optional(), answers: z.record(z.string().max(200), z.enum(['no', 'unsure', ''])).optional() }).parse(request.body)));
  app.get<{ Params: { id: string } }>('/api/plan-forms/:id/blank', async (request, reply) => {
    const bytes = await forms.blankFor(await requireMember(request), id.parse(request.params).id);
    return reply.header('content-type', 'application/pdf').header('cache-control', 'private, max-age=3600').send(Buffer.from(bytes));
  });
  app.get<{ Params: { id: string } }>('/api/plan-forms/:id/pdf', async (request, reply) => {
    const file = await forms.pdf(await requireMember(request), id.parse(request.params).id);
    const download = (request.query as { download?: string }).download === '1';
    return reply.header('content-type', file.mime).header('cache-control', 'no-store')
      .header('content-disposition', `${download ? 'attachment' : 'inline'}; filename="${file.name.replace(/[^\x20-\x7e]|["\\]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(file.name)}`).send(Buffer.from(file.bytes));
  });
  app.post<{ Params: { id: string } }>('/api/plan-forms/:id/finalize', async (request) => forms.finalize(await requireMember(request), id.parse(request.params).id,
    z.object({ statement: z.boolean(), signedDocumentId: uuid.nullable().optional(), signedHow: z.string().max(200).nullable().optional(), signerName: z.string().max(200).nullable().optional(), signerCredential: z.string().max(80).nullable().optional(), signedOn: z.iso.date().nullable().optional(), editionReason: z.string().max(500).nullable().optional(), acceptMissing: z.boolean().optional(),
      consent: z.object({ signedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), signers: z.array(z.enum(['member', 'representative'])).min(1).max(2), signerName: z.string().min(1).max(200), signerRelationship: z.string().max(60).nullable().optional(), legalRepAuthority: z.boolean().optional(), byHand: z.record(z.string(), z.string().max(40)).optional() }).nullable().optional() }).parse(request.body)));
  app.post<{ Params: { id: string } }>('/api/plan-forms/:id/signing', async (request) => forms.startSigning(await requireMember(request), id.parse(request.params).id));
  app.post<{ Params: { id: string } }>('/api/plan-forms/:id/bring-in-care-plan', async (request) => forms.bringInCarePlan(await requireMember(request), id.parse(request.params).id));
  app.post<{ Params: { id: string } }>('/api/plan-forms/:id/review/request', async (request) => { const body = z.object({ reviewerId: z.string().min(1).max(80).nullable().optional(), unansweredReason: z.string().max(1000).nullable().optional() }).parse(request.body ?? {}); return forms.requestReview(await requireMember(request), id.parse(request.params).id, body.reviewerId, body.unansweredReason); });
  app.post<{ Params: { id: string } }>('/api/plan-forms/:id/review/withdraw', async (request) => forms.withdrawReview(await requireMember(request), id.parse(request.params).id));
  app.post<{ Params: { id: string } }>('/api/plan-forms/:id/review/decide', async (request) => { const body = z.object({ decision: z.enum(['approved', 'returned']), comment: z.string().max(2000).nullable().optional() }).parse(request.body); return forms.decideReview(await requireMember(request), id.parse(request.params).id, body.decision, body.comment); });
  app.get('/api/assessment-source', async (request) => { const ctx = await requireMember(request); const q = subject.parse(request.query); const { assessmentSource, finalPlanAssessment } = await import('../modules/planforms/assessment.js'); const source = await assessmentSource(ctx.agency.id, q); return { ...source, done: source.source === 'plan' && source.episodeId ? await finalPlanAssessment(ctx.agency.id, source.episodeId) : null }; });
  app.post<{ Params: { id: string } }>('/api/plan-forms/holds/:id/clear', async (request) => forms.clearHold(await requireMember(request), id.parse(request.params).id, z.object({ how: z.string().min(1).max(1000) }).parse(request.body).how));
  app.get<{ Params: { id: string } }>('/api/episodes/:id/form-holds', async (request) => forms.caseHolds(await requireMember(request), id.parse(request.params).id));
  app.post<{ Params: { id: string } }>('/api/plan-forms/:id/correct', async (request) => forms.correct(await requireMember(request), id.parse(request.params).id, z.object({ reason: z.string().min(1).max(2000) }).parse(request.body).reason));
  app.post<{ Params: { id: string } }>('/api/plan-forms/:id/send', async (request) => forms.send(await requireMember(request), id.parse(request.params).id,
    z.object({ via: z.enum(['portal', 'secure_email', 'fax', 'phone', 'mail', 'in_person']), reference: z.string().max(200).nullable().optional(), sentAt: z.string().datetime({ offset: true }).nullable().optional(), proofDocumentId: uuid.nullable().optional(), portalUser: z.string().max(120).nullable().optional(), categories: z.array(z.enum(disclosureCategories)).max(12).optional(), part2Notice: z.boolean().optional(), editionReason: z.string().max(500).nullable().optional() }).parse(request.body)));
  app.get<{ Params: { id: string } }>('/api/plan-forms/:id/copy-sheet', async (request, reply) => {
    const { copySheet } = await import('../modules/planforms/copy-sheet.js'); const file = await copySheet(await requireMember(request), id.parse(request.params).id);
    return reply.header('content-type', 'application/pdf').header('cache-control', 'no-store').header('content-disposition', `inline; filename="${file.name.replace(/[^\x20-\x7e]|["\\]/g, '_')}"`).send(Buffer.from(file.bytes));
  });
  app.post<{ Params: { id: string } }>('/api/plan-forms/:id/acknowledge', async (request) => forms.acknowledge(await requireMember(request), id.parse(request.params).id,
    z.object({ reference: z.string().min(1).max(200), at: z.string().datetime({ offset: true }).nullable().optional() }).parse(request.body)));
  app.post<{ Params: { id: string } }>('/api/plan-forms/:id/cancel', async (request) => forms.cancel(await requireMember(request), id.parse(request.params).id, z.object({ reason: z.string().min(1).max(1000) }).parse(request.body).reason));
}
