// Readiness: the onboarding questionnaire, the legal drafts, the plan and program cells and their go-live. The same work
// is reached from the console (SupportSync), from inside the agency (its administrators) and from a private link.
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { query } from '../../../db/client.js';
import { assertCan, requireMember, type Ctx } from '../../../lib/context.js';
import { notFound } from '../../../lib/errors.js';
import { assertAgencyScope, requireOperator, type Operator } from '../access.js';
import { PLANS, PROGRAMS } from '../registry.js';
import { toCsv } from '../../workforce/service.js';
import { cellTerms, setupCells, setupTable } from './plan-terms.js';
import { cellHistory, decideCellRequest, getCell, listCellRequests, listCells, openCell, requestCell, researchMap, saveResearch, setFact, setStatewideBuilt, statewideState } from './cells.js';
import { SECTIONS, QUESTION_TYPES, type ChecklistItem } from './defaults.js';
import { assignItem, itemChecked, openItems } from './assign.js';
import { approveGoLive, checkItem, checklist, goLiveView, reopenGoLive, saveChecklist, switchProductionOn } from './golive.js';
import { answerHistory, assignQuestion, createLink, editStandardQuestion, getQuestions, legalPack, linkInfo, loadQuestionnaire, recordLegalApproval, removeExtraQuestion, revokeLink, saveAnswer, saveExtraQuestion, setSelectedPlans, agencyByToken, type Respondent } from './questionnaire.js';
import { publicBaseUrl } from '../../scheduling/access.js';

type P = { Params: Record<string, string> };
const answerBody = z.object({ value: z.unknown() });
const person = z.object({ name: z.string().trim().min(1).max(120), email: z.email().nullish() }).nullable();
const legalBody = z.object({ version: z.string().max(40), approvedOn: z.string().max(10), lawyerName: z.string().max(200).nullish(), reference: z.string().max(200).nullish() });
const asOperator = (o: Operator): Respondent => ({ id: o.user.id, name: o.user.name, via: 'operator', actor: o });
export const asMember = (ctx: Ctx): Respondent => ({ id: ctx.user.id, name: ctx.user.name, via: 'agency', actor: { user: ctx.user, ip: ctx.ip ?? '' } });

/** The list of questions a client works through, without what only SupportSync needs. */
export async function clientQuestionnaire(agencyId: string) {
  const view = await loadQuestionnaire(agencyId);
  return { ...view, plans: PLANS.map((p) => ({ value: p.id, label: p.name })), programs: PROGRAMS.map((p) => ({ value: p.key, label: p.name })) };
}

export async function readinessRoutes(app: FastifyInstance) {
  const forAgency = async (request: FastifyRequest<P>, key?: string) => { const o = await requireOperator(request, key); assertAgencyScope(o, request.params.id!); return o; };
  const forCell = async (request: FastifyRequest<P>, key: string) => { const o = await requireOperator(request, key); const cell = await getCell(request.params.cell!); assertAgencyScope(o, cell.agencyId); return { o, cell }; };

  // ---- console: questionnaire and legal ----
  app.get<P>('/api/console/agencies/:id/questionnaire', async (request) => {
    await forAgency(request);
    const info = await linkInfo(request.params.id!);
    return { ...(await clientQuestionnaire(request.params.id!)), link: info.token ? `${publicBaseUrl()}/questionnaire/${info.token}` : null, linkCreatedAt: info.createdAt };
  });
  // The scorecard as a file, with its notice on it (CONS-061).
  app.get<P>('/api/console/agencies/:id/scorecard.csv', async (request, reply) => {
    await forAgency(request); const view = await clientQuestionnaire(request.params.id!); const s = view.scorecard;
    const cell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""').replace(/^[=+\-@]/, "'$&")}"`;
    const rows: unknown[][] = [[s.notice], [], ['Section', 'Answered', 'Required'], ...s.sections.map((x) => [x.section, x.answered, x.required]), [], ['Ready for go-live review', s.readyForGoLiveReview ? 'Yes' : 'No'], [], ['Blocker', 'Reason'], ...s.blockers.map((b) => [b.question, b.text]), [], ['Follow-up'], ...s.followUps.map((f) => [f])];
    return reply.header('content-type', 'text/csv; charset=utf-8').header('content-disposition', 'attachment; filename="scorecard.csv"').send(rows.map((r) => r.map(cell).join(',')).join('\r\n'));
  });
  app.put<P>('/api/console/agencies/:id/questionnaire/plans', async (request) => { const o = await forAgency(request, 'readiness.manage'); await setSelectedPlans(request.params.id!, z.object({ plans: z.array(z.string()).max(30) }).parse(request.body).plans, asOperator(o)); return { ok: true }; });
  app.put<P>('/api/console/agencies/:id/questionnaire/:question', async (request) => { const o = await forAgency(request, 'readiness.manage'); await saveAnswer(request.params.id!, request.params.question!, answerBody.parse(request.body).value, asOperator(o)); return { ok: true }; });
  app.put<P>('/api/console/agencies/:id/questionnaire/:question/assignee', async (request) => { const o = await forAgency(request, 'readiness.manage'); await assignQuestion(request.params.id!, request.params.question!, z.object({ assignee: person }).parse(request.body).assignee, asOperator(o)); return { ok: true }; });
  app.get<P>('/api/console/agencies/:id/questionnaire/:question/history', async (request) => { await forAgency(request); return { history: await answerHistory(request.params.id!, request.params.question!) }; });
  app.post<P>('/api/console/agencies/:id/questionnaire-link', async (request) => ({ url: `${publicBaseUrl()}/questionnaire/${await createLink(request.params.id!, await forAgency(request, 'readiness.manage'))}` }));
  app.delete<P>('/api/console/agencies/:id/questionnaire-link', async (request, reply) => { await revokeLink(request.params.id!, await forAgency(request, 'readiness.manage')); return reply.code(204).send(); });
  app.get<P>('/api/console/agencies/:id/legal', async (request) => { await forAgency(request); return { templates: await legalPack(request.params.id!) }; });
  app.post<P>('/api/console/agencies/:id/legal/:key', async (request) => { const o = await forAgency(request, 'readiness.manage'); await recordLegalApproval(request.params.id!, request.params.key!, legalBody.parse(request.body), o); return { ok: true }; });

  // ---- console: cells and go-live ----
  app.get('/api/console/readiness', async (request) => {
    const o = await requireOperator(request);
    return { cells: await listCells(o.scopeAgencyId ?? undefined), requests: await listCellRequests(o.scopeAgencyId ? { agencyId: o.scopeAgencyId } : {}), plans: PLANS, programs: PROGRAMS.map((p) => ({ key: p.key, name: p.name })) };
  });
  app.get<P>('/api/console/agencies/:id/cells', async (request) => { await forAgency(request); return { cells: await setupCells(request.params.id!), requests: await listCellRequests({ agencyId: request.params.id! }) }; });
  app.post<P>('/api/console/agencies/:id/cells', async (request, reply) => { const o = await forAgency(request, 'readiness.manage'); const b = z.object({ planId: z.string(), program: z.string() }).parse(request.body); reply.code(201); return openCell({ agencyId: request.params.id!, ...b, operator: o }); });
  app.get('/api/console/readiness/open-items', async (request) => { const o = await requireOperator(request, 'readiness.manage'); return openItems(o.scopeAgencyId ?? undefined); });
  app.put<P>('/api/console/cells/:cell/checks/:item/owner', async (request) => { const { o } = await forCell(request, 'readiness.manage'); const b = z.object({ userId: z.string().max(100), dueOn: z.iso.date() }).parse(request.body); await assignItem(request.params.cell!, request.params.item!, b, o); return { ok: true }; });
  app.get<P>('/api/console/cells/:cell', async (request) => { const { cell } = await forCell(request, 'readiness.manage'); return { ...(await goLiveView(cell.id)), ...(await cellTerms(cell)), levels: await cellHistory(cell.id) }; });
  const factBody = z.object({ status: z.enum(['unknown', 'confirmed']), documentRef: z.string().max(200).nullish(), note: z.string().max(1000).nullish(), reason: z.string().max(1000).nullish() });
  const factKey = z.enum(['contract', 'route', 'users']);
  app.put<P>('/api/console/cells/:cell/facts/:fact', async (request) => { const { o } = await forCell(request, 'readiness.manage'); await setFact(request.params.cell!, factKey.parse(request.params.fact), factBody.parse(request.body), o); return { ok: true }; });
  const evidence = z.object({ evidenceRef: z.string().max(300) });
  app.post<P>('/api/console/cells/:cell/checks/:item', async (request) => { const { o } = await forCell(request, 'readiness.manage'); await checkItem(request.params.cell!, request.params.item!, evidence.parse(request.body).evidenceRef, o, null); await itemChecked(request.params.cell!, request.params.item!, (await getCell(request.params.cell!)).agencyId); return { ok: true }; });
  app.post<P>('/api/console/cells/:cell/approve', async (request) => { const { o } = await forCell(request, 'golive.approve'); return approveGoLive(request.params.cell!, 'supportsync', z.object({ name: z.string().max(120) }).parse(request.body).name, o, { agencyId: null }); });
  app.post<P>('/api/console/cells/:cell/production', async (request) => { const { o } = await forCell(request, 'production.switch'); await switchProductionOn(request.params.cell!, z.object({ goAheadRef: z.string().max(300), confirmed: z.boolean() }).parse(request.body), o); return { ok: true }; });
  app.post<P>('/api/console/cells/:cell/reopen', async (request) => { const { o } = await forCell(request, 'readiness.manage'); await reopenGoLive(request.params.cell!, z.object({ reason: z.string().max(1000) }).parse(request.body).reason, o); return { ok: true }; });
  app.post<P>('/api/console/cell-requests/:request', async (request) => {
    const o = await requireOperator(request, 'readiness.manage');
    const [row] = await query<{ agency_id: string }>(`select agency_id from pc_cell_request where id = $1`, [request.params.request]);
    if (!row) throw notFound('Request');
    assertAgencyScope(o, row.agency_id);
    return decideCellRequest(request.params.request!, z.object({ confirm: z.boolean(), orderReference: z.string().max(200).nullish(), note: z.string().max(1000).nullish() }).parse(request.body), o);
  });

  // ---- console: what every agency's readiness is measured against ----
  app.get('/api/console/readiness/setup', async (request) => {
    await requireOperator(request, 'readiness.manage');
    return { statewide: await statewideState(), research: [...(await researchMap()).entries()].map(([key, value]) => ({ key, planId: key.split('|')[0], program: key.split('|')[1], ...value })), checklist: await checklist(), questions: await getQuestions(), sections: SECTIONS, types: QUESTION_TYPES, plans: PLANS, programs: PROGRAMS.map((p) => ({ key: p.key, name: p.name })) };
  });
  app.put<P>('/api/console/readiness/statewide/:key', async (request) => { const o = await requireOperator(request, 'readiness.manage'); const b = z.object({ built: z.boolean(), note: z.string().max(500).nullish() }).parse(request.body); await setStatewideBuilt(request.params.key!, b.built, b.note ?? null, o); return { ok: true }; });
  app.put('/api/console/readiness/research', async (request) => {
    const o = await requireOperator(request, 'readiness.manage');
    const b = z.object({ planId: z.string(), program: z.string(), status: z.string(), forms: z.array(z.object({ id: z.string().max(60), title: z.string().max(200), mapped: z.boolean(), confirmed: z.boolean() })).max(60), note: z.string().max(2000).nullish(), reason: z.string().max(1000).nullish() }).parse(request.body);
    await saveResearch(b.planId, b.program, b as Parameters<typeof saveResearch>[2], o); return { ok: true };
  });
  app.put('/api/console/readiness/checklist', async (request) => { const o = await requireOperator(request, 'readiness.manage'); await saveChecklist(z.object({ items: z.array(z.object({ id: z.string().max(20), area: z.string().max(60), item: z.string().max(400), owner: z.enum(['agency', 'supportsync', 'both']), evidence: z.string().max(200) })).max(100) }).parse(request.body).items as ChecklistItem[], o); return { ok: true }; });
  const extra = z.object({ section: z.string().max(60), text: z.string().min(1).max(400), why: z.string().max(400), type: z.enum(QUESTION_TYPES as [string, ...string[]]), required: z.boolean(), blocksGoLive: z.boolean(), options: z.array(z.string().max(120)).max(60).optional() });
  app.post('/api/console/readiness/questions', async (request) => saveExtraQuestion(null, extra.parse(request.body) as Parameters<typeof saveExtraQuestion>[1], await requireOperator(request, 'readiness.manage')));
  app.put<P>('/api/console/readiness/questions/:question', async (request) => {
    const o = await requireOperator(request, 'readiness.manage');
    if (/^Q\d\d$/.test(request.params.question!)) await editStandardQuestion(request.params.question!, z.object({ text: z.string().min(1).max(400).optional(), why: z.string().max(400).optional() }).parse(request.body), o);
    else await saveExtraQuestion(request.params.question!, extra.parse(request.body) as Parameters<typeof saveExtraQuestion>[1], o);
    return { ok: true };
  });
  app.delete<P>('/api/console/readiness/questions/:question', async (request) => { await removeExtraQuestion(request.params.question!, z.object({ reason: z.string().min(1).max(500) }).parse(request.body).reason, await requireOperator(request, 'readiness.manage')); return { ok: true }; });

  // ---- inside the agency: its administrators ----
  const admin = async (request: FastifyRequest) => { const ctx = await requireMember(request); assertCan(ctx, 'setup.agency'); return ctx; };
  app.get('/api/readiness', async (request) => {
    const ctx = await admin(request);
    return { cells: await setupCells(ctx.agency.id), requests: await listCellRequests({ agencyId: ctx.agency.id }), legal: await legalPack(ctx.agency.id), plans: PLANS.map((p) => ({ value: p.id, label: p.name })), programs: PROGRAMS.map((p) => ({ value: p.key, label: p.name })) };
  });
  app.get('/api/readiness/export', async (request, reply) => { const ctx = await admin(request); return reply.header('content-type', 'text/csv; charset=utf-8').header('content-disposition', 'attachment; filename="Health plan setup.csv"').send(`\uFEFF${toCsv(await setupTable(ctx.agency.id))}`); });
  app.post('/api/readiness/requests', async (request, reply) => { const ctx = await admin(request); const b = z.object({ planId: z.string(), program: z.string(), note: z.string().max(1000).nullish() }).parse(request.body); reply.code(201); return requestCell({ agencyId: ctx.agency.id, ...b }, { user: ctx.user, ip: ctx.ip ?? '' }); });
  app.get<P>('/api/readiness/cells/:cell', async (request) => { const ctx = await admin(request); const view = await goLiveView(request.params.cell!, ctx.agency.id); return { ...view, ...(await cellTerms(view.cell)), levels: await cellHistory(request.params.cell!) }; });
  app.put<P>('/api/readiness/cells/:cell/facts/:fact', async (request) => { const ctx = await admin(request); await getCell(request.params.cell!, ctx.agency.id); await setFact(request.params.cell!, factKey.parse(request.params.fact), factBody.parse(request.body), { user: ctx.user, ip: ctx.ip ?? '' }, true); return { ok: true }; });
  app.post<P>('/api/readiness/cells/:cell/checks/:item', async (request) => { const ctx = await admin(request); await checkItem(request.params.cell!, request.params.item!, evidence.parse(request.body).evidenceRef, { user: ctx.user, ip: ctx.ip ?? '' }, ctx.agency.id); await itemChecked(request.params.cell!, request.params.item!, ctx.agency.id); return { ok: true }; });
  // The named approver may not be an administrator, so this one asks only that the person belongs to the agency.
  app.post<P>('/api/readiness/cells/:cell/approve', async (request) => { const ctx = await requireMember(request); return approveGoLive(request.params.cell!, 'agency', z.object({ name: z.string().max(120) }).parse(request.body).name, { user: ctx.user, ip: ctx.ip ?? '' }, { agencyId: ctx.agency.id, isAdministrator: ctx.can('setup.agency') }); });
  app.post<P>('/api/readiness/legal/:key', async (request) => { const ctx = await admin(request); await recordLegalApproval(ctx.agency.id, request.params.key!, legalBody.parse(request.body), { user: ctx.user, ip: ctx.ip ?? '' }, true); return { ok: true }; });

  // ---- the private questionnaire link ----
  const byLink = async (request: FastifyRequest<P>) => ({ ...(await agencyByToken(request.params.token!)), who: z.string().trim().min(1, 'Enter your name.').max(120) });
  app.get<P>('/api/public/questionnaire/:token', async (request) => { const a = await byLink(request); return { agency: a.agencyName, ...(await clientQuestionnaire(a.agencyId)) }; });
  app.put<P>('/api/public/questionnaire/:token/plans', async (request) => { const a = await byLink(request); const b = z.object({ name: a.who, plans: z.array(z.string()).max(30) }).parse(request.body); await setSelectedPlans(a.agencyId, b.plans, { id: null, name: b.name, via: 'link', actor: null }); return { ok: true }; });
  app.put<P>('/api/public/questionnaire/:token/:question', async (request) => { const a = await byLink(request); const b = answerBody.extend({ name: a.who }).parse(request.body); await saveAnswer(a.agencyId, request.params.question!, b.value, { id: null, name: b.name, via: 'link', actor: null }); return { ok: true }; });
}
