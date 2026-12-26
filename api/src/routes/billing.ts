// Billing and revenue cycle: charges, checks and holds, claims, files to and from payers,
// remittances and posting, corrections, write-offs and reports. The contract for these routes is
// written up in docs/api/billing.md.
import { blockers, fixLines, held, taskOf } from '../modules/billing/blockers.js';
import { dayRowId } from '../modules/scheduling/actions.js';
import '../modules/billing/known-plans.js';
import '../modules/billing/payer-credit.js';
import '../modules/billing/member-refunds.js';
import '../modules/billing/sliding-fee.js';
import '../modules/billing/service-funding.js';
import { count } from '../lib/words.js';
import * as pay from '../modules/billing/processor.js';
import * as stm from '../modules/billing/statements.js';
import * as mb from '../modules/billing/member-billing.js';
import '../modules/billing/code-dates.js';
import { listCodeSets, loadEdition, searchCodes } from '../modules/billing/code-sets.js';
import '../modules/billing/prebill-coverage.js';
import { addRoute, approveRoute, billingReadiness, listRoutes, saveRoute, setOnboardingStep, setRouteStatus, TRANSACTIONS } from '../modules/billing/route-register.js';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import * as papers from '../modules/billing/member-papers.js';
import { costEstimate } from '../modules/billing/estimate.js';
import type { RecordRow } from '../platform/types.js';
import { z } from 'zod';
import { atOnce, query } from '../db/client.js';
import { openTags } from '../db/scope.js';
import { payerFigures } from '../modules/billing/open-balance.js';
import type { Ctx } from '../lib/context.js';
import { assertCan, requireMember as signedIn } from '../lib/context.js';
import { badRequest, forbidden, HttpError, logFailure } from '../lib/errors.js';
import { audit } from '../platform/audit.js';
import '../modules/billing/index.js';
import { payerDaysSql } from '../modules/billing/payer-rules.js';
import { codesHidden, withoutDots } from '../modules/billing/restricted.js';
import { refuseWithoutRoute } from '../modules/billing/claim-hand.js';
import * as claims from '../modules/billing/claims.js';
import { batchClaims, batchState, payerFile } from '../modules/billing/batch-work.js';
import { mine, mineOf, requestIsMine, wholeFile } from '../modules/billing/access.js';
import * as denials from '../modules/billing/denials.js';
import { filingStatus, filingTerms } from '../modules/billing/deadlines.js';
import { describe999Error, parse277CA, parse999 } from '../modules/billing/edi-acks.js';
import { parse835 } from '../modules/billing/edi835.js';
import { templateFor } from '../modules/billing/claim-invoice.js';
import { cms1500, invoicePayload, portalWorksheet } from '../modules/billing/forms.js';
import { facilityInput, revenueCode } from '../modules/billing/facility-input.js';
import { ub04 } from '../modules/billing/ub04.js';
import { detectKind, importEdi, parseTa1 } from '../modules/billing/inbound.js';
import * as lines from '../modules/billing/lines.js';
import * as posting from '../modules/billing/posting.js';
import * as ref from '../modules/billing/reference.js';
import { LIST_FILES, listFile } from '../modules/billing/list-files.js';
import * as reports from '../modules/billing/reports.js';
import { inquireNoResponse, inquireStatus } from '../modules/billing/status-inquiry.js';
import { requestAuthorization } from '../modules/billing/auth-request.js';
import { startUnbilledEligibility } from '../modules/billing/eligibility-batch.js';
import { approveChange, approveSinglePersonException, rejectChange, requestChange, requestSinglePersonException, turnOffSinglePersonException } from '../modules/billing/changes.js';
import { PROTECTED } from '../objects/setup-guard.js';
import { createRecord, getRecord, updateRecord } from '../platform/engine.js';
import '../modules/billing/balances.js';
import '../modules/billing/claim-extra.js';
import '../modules/billing/rejection-work.js';
import '../modules/billing/charge-templates.js';
import '../modules/billing/charge-extras.js';
import { monthFile } from '../modules/billing/month-end.js';
import '../modules/billing/positions.js';
import '../modules/billing/revenue.js';
import '../modules/billing/plan-contacts.js';
import { attachToBatch } from '../modules/billing/payment-batches.js';
import { fieldError } from '../modules/billing/access.js';
import { primaryRemittance } from '../modules/billing/remittance-work.js';
import { importBankLines, matchDeposit, parseBankCsv, unmatchDeposit } from '../modules/billing/deposits.js';
import { billingSettings, find, get, ofCategory, rows, saveBillingSettings, today, twoPeopleRequired, type Row } from '../modules/billing/store.js';
import { transportStatus } from '../modules/billing/transports.js';
import { computeUnits, priceLine, unitRules } from '../modules/billing/units.js';
import { every, type Job } from '../lib/jobs.js';

const id = z.string().uuid();
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a date as YYYY-MM-DD.');
const reason = z.string().trim().min(3, 'Enter a short reason.').max(500);
const adjustment = z.object({ group: z.enum(['CO', 'PR', 'OA', 'PI', 'CR']), reason: z.string().min(1).max(5), amount: z.number() });

/** Who asks, and that the records the request names are in their caseload (modules/billing/access.ts). */
const requireMember = async (request: FastifyRequest): Promise<Ctx> => { const ctx = await signedIn(request); await requestIsMine(ctx, request); return ctx; };
const member = async (request: FastifyRequest, ...permissions: string[]): Promise<Ctx> => {
  const ctx = await requireMember(request);
  for (const p of permissions) assertCan(ctx, p);
  return ctx;
};
/** Any one of these permissions is enough. */
const anyOf = (ctx: Ctx, ...permissions: string[]) => { if (!permissions.some((p) => ctx.can(p))) throw forbidden(); };
const params = (request: FastifyRequest) => z.object({ id }).parse(request.params).id;

// A small per-address limit for the payment page, which needs no sign-in.
const payHits = new Map<string, number[]>();
function payLimit(request: FastifyRequest, max: number): void {
  const at = Date.now();
  const recent = (payHits.get(request.ip) ?? []).filter((t) => at - t < 60_000);
  if (recent.length >= max) throw new HttpError(429, 'too_many_requests', 'Too many requests. Please wait a minute and try again.');
  recent.push(at); payHits.set(request.ip, recent);
  if (payHits.size > 20000) for (const [k, v] of payHits) if (!v.some((t) => at - t < 60_000)) payHits.delete(k);
}
const paper = async (reply: FastifyReply, ctx: Ctx, made: papers.Paper, object: string, recordId: string) => {
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', object, recordId, summary: `PDF made: ${made.name}` });
  return reply.header('content-type', 'application/pdf').header('cache-control', 'no-store').header('content-disposition', `inline; filename="${made.name}"`).send(made.bytes);
};
let planTimer: Job | null = null;

export async function billingRoutes(app: FastifyInstance) {
  // Every hour: automatic payments that are due, agency by agency.
  app.addHook('onReady', async () => {
    if (process.env.DISABLE_JOBS === 'true' || process.env.NODE_ENV === 'test' || planTimer) return;
    planTimer = every(() => { pay.runAllDuePlans().catch((e: Error) => app.log.error({ error: e.message }, 'Automatic payments failed')); }, 60 * 60 * 1000);
  });
  // ----- Settings and reference data -----
  /** The signed-in person's billing fixes (research BL-S03): held charges whose hold they own, with each fix in words. */
  app.get('/api/billing/fixes/mine', async (request) => {
    const ctx = await requireMember(request);
    // Each fix points at the record where it is made (the note or the attempt the charge came from, or the member),
    // because the person fixing it is often not a biller and cannot open charges.
    const rows = await openTags('billing', () => fixLines(ctx, ctx.user.id));
    // A problem that several charges share has one task (blockers.ts). When that task stands in this person's own list, the list of what waits shows the two as one row: the fix names it.
    const shared = [...new Set(rows.map((r) => r.problem).filter((k) => !k.startsWith('charge:')))]; const tasks = new Map<string, string>();
    if (shared.length) await openTags('billing', async () => { for (const b of await blockers(ctx, { keys: shared })) { const id = await taskOf(ctx, b); if (id) tasks.set(b.key, id); } });
    const own = tasks.size ? new Set((await query<{ id: string }>(`select id from o_task where agency_id = $1 and id = any($2::uuid[]) and assignee_id = $3 and deleted_at is null`, [ctx.agency.id, [...tasks.values()], ctx.user.id])).map((t) => t.id)) : new Set<string>();
    const taskFor = (problem: string): string | null => { const id = tasks.get(problem); return id && own.has(id) ? id : null; };
    // A fix stays with its owner when the member moves to someone else. The name does not.
    const open = await mineOf(ctx, 'member', [...new Set(rows.map((r) => r.member_id).filter((m): m is string => Boolean(m)))]);
    return { fixes: rows.map((row) => {
      const r: typeof row = { ...row, task_id: taskFor(row.problem) };
      const seen = r.member_id && !open.has(r.member_id) ? { ...r, member_id: null, member_name: 'Restricted' } : r;
      // A problem that several members' charges share is not about one of them.
      return r.charges < 2 ? seen : { ...seen, message: `${String(r.message)} ${held(r.charges)}.`, ...(/^(enrollment|contract):/.test(r.problem) ? { member_id: null, member_name: held(r.charges) } : {}) };
    }) };
  });

  /** The codes to offer when someone records a service: for Community Supports, only the contracted service's rows. */
  app.get('/api/billing/code-options', async (request) => {
    const q = z.object({ program_id: z.string().uuid().optional(), episode_id: z.string().uuid().optional(), payer_id: z.string().uuid().optional(), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).parse(request.query);
    return lines.codeOptions(await requireMember(request), { programId: q.program_id, episodeId: q.episode_id, payerId: q.payer_id, date: q.date });
  });

  // ----- Member billing: settings, accounts, charge actions, receipts and the till -----
  app.get('/api/billing/member-billing/settings', async (request) => { const ctx = await requireMember(request); return { settings: mb.memberBillingSettings(ctx), classes: mb.FINANCIAL_CLASSES, buckets: mb.AGING_BUCKETS, can_edit: ctx.can('setup.agency') || ctx.can('payer_contract.edit') }; });
  app.put('/api/billing/member-billing/settings', async (request) => {
    const body = z.object({ on: z.boolean().optional(), classes: z.array(z.enum(mb.FINANCIAL_CLASSES)).optional(), statementCycleDays: z.number().int().optional(), minimumBalance: z.number().optional(),
      messages: z.record(z.enum(mb.AGING_BUCKETS), z.string().max(600)).optional(), defaultMessage: z.string().max(600).optional(), paymentOptions: z.string().max(600).optional(), processor: z.enum(['none', 'test']).optional(),
      payLinks: z.boolean().optional(), payLinkName: z.string().max(60).optional(), memberPlans: z.boolean().optional(), planMinPayment: z.number().optional(), planMaxMonths: z.number().int().optional(), planMinTotal: z.number().optional() }).strict().parse(request.body);
    return { settings: await mb.saveMemberBillingSettings(await requireMember(request), body as Partial<mb.MemberBillingSettings>) };
  });
  app.get('/api/billing/member-accounts', async (request) => mb.memberAccounts(await requireMember(request)));
  app.get<{ Params: { id: string } }>('/api/billing/member-accounts/:id', async (request) => mb.memberAccount(await requireMember(request), params(request)));
  app.post<{ Params: { id: string } }>('/api/billing/member-accounts/:id/apply-credit', async (request) => {
    const body = z.object({ line_id: id, amount: z.number().positive() }).parse(request.body);
    return mb.applyCredit(await requireMember(request), params(request), body.line_id, body.amount);
  });
  app.post<{ Params: { id: string } }>('/api/billing/charges/:id/self-pay', async (request) => {
    const body = z.object({ financial_class: z.enum(['self_pay', 'sliding_fee']), amount: z.number().positive().nullish(), reason: z.string().max(300), anyway: z.boolean().optional() }).parse(request.body);
    return mb.markSelfPay(await requireMember(request), params(request), { financialClass: body.financial_class, amount: body.amount, reason: body.reason, anyway: body.anyway });
  });
  app.post<{ Params: { id: string } }>('/api/billing/charges/:id/self-pay/undo', async (request) => mb.undoSelfPay(await requireMember(request), params(request), z.object({ reason: z.string().max(300) }).parse(request.body).reason));
  app.post<{ Params: { id: string } }>('/api/billing/charges/:id/copay', async (request) => mb.setCopay(await requireMember(request), params(request), z.object({ amount: z.number().min(0) }).parse(request.body).amount));
  app.post<{ Params: { id: string } }>('/api/billing/charges/:id/detach-payment', async (request) => {
    const body = z.object({ amount: z.number().positive(), reason: z.string().max(300) }).parse(request.body);
    return mb.detachPayment(await requireMember(request), params(request), body.amount, body.reason);
  });
  const receiptBody = z.object({ amount: z.number().positive(), method: z.enum(['cash', 'check', 'money_order', 'card', 'bank', 'other']), received_on: date.nullish(), reference: z.string().max(60).nullish(), payment_for: z.enum(['copay', 'balance', 'self_pay', 'prepayment']).nullish(),
    site_id: id.nullish(), provider_id: z.string().max(80).nullish(), event_id: z.string().min(36).max(60).nullish(), comment: z.string().max(1000).nullish(), apply: z.array(z.object({ line_id: id, amount: z.number().min(0) })).nullish() });
  const receiptInput = (b: Partial<z.infer<typeof receiptBody>>) => ({ amount: b.amount, method: b.method, receivedOn: b.received_on, reference: b.reference, paymentFor: b.payment_for, siteId: b.site_id, providerId: b.provider_id, eventId: b.event_id, comment: b.comment, apply: b.apply === undefined ? undefined : b.apply?.map((a) => ({ lineId: a.line_id, amount: a.amount })) ?? null });
  app.get('/api/billing/receipts', async (request) => {
    const q = z.object({ member_id: id.optional(), from: date.optional(), to: date.optional(), status: z.enum(['open', 'issued', 'voided']).optional(), method: z.string().max(20).optional(), q: z.string().max(80).optional(), mine: z.enum(['1']).optional() }).parse(request.query);
    return mb.listReceipts(await requireMember(request), { memberId: q.member_id, from: q.from, to: q.to, status: q.status, method: q.method, q: q.q, mine: q.mine === '1' });
  });
  app.post('/api/billing/receipts', async (request, reply) => {
    const body = receiptBody.extend({ member_id: id }).parse(request.body);
    reply.code(201);
    const ctx = await requireMember(request); const day = body.event_id ? await dayRowId(ctx, body.event_id) : body.event_id;
    return mb.createReceipt(ctx, { memberId: body.member_id, ...receiptInput({ ...body, event_id: day }) } as mb.ReceiptInput);
  });
  app.patch<{ Params: { id: string } }>('/api/billing/receipts/:id', async (request) => {
    const ctx = await requireMember(request); const body = receiptBody.partial().parse(request.body);
    const input = receiptInput(body.event_id ? { ...body, event_id: await dayRowId(ctx, body.event_id) } : body);
    return mb.updateReceipt(ctx, params(request), Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)));
  });
  app.post<{ Params: { id: string } }>('/api/billing/receipts/:id/issue', async (request) => mb.issueReceipt(await requireMember(request), params(request), z.object({ how: z.enum(['print', 'email', 'text']) }).parse(request.body).how));
  app.post<{ Params: { id: string } }>('/api/billing/receipts/:id/void', async (request) => mb.voidReceipt(await requireMember(request), params(request), z.object({ comment: z.string().max(300) }).parse(request.body).comment));
  // The papers of an account as PDF: the same file that is printed, saved and shown on the member website.
  app.get<{ Params: { id: string } }>('/api/billing/receipts/:id/pdf', async (request, reply) => { const ctx = await requireMember(request); return paper(reply, ctx, await papers.receiptPdf(ctx, await getRecord(ctx, 'member_receipt', params(request))), 'member_receipt', params(request)); });
  app.get<{ Params: { id: string } }>('/api/billing/statements/:id/pdf', async (request, reply) => { const ctx = await requireMember(request); const s = await stm.getStatement(ctx, params(request)); if (!s.content?.charges) throw badRequest('This statement wasn’t saved. Create a new one.'); return paper(reply, ctx, await papers.statementPdf(ctx, s.content, String(s.number)), 'member_statement', String(s.id)); });
  app.get<{ Params: { id: string } }>('/api/billing/member-accounts/:id/statement-preview/pdf', async (request, reply) => {
    const q = z.object({ message: z.string().max(600).optional(), reasons: z.enum(['1']).optional() }).parse(request.query); const ctx = await requireMember(request);
    return paper(reply, ctx, await papers.statementPdf(ctx, await stm.buildStatement(ctx, params(request), { message: q.message, withReasons: q.reasons === '1' }), null), 'member', params(request));
  });
  app.get<{ Params: { id: string } }>('/api/billing/member-accounts/:id/superbill/pdf', async (request, reply) => { const q = z.object({ from: date, to: date }).parse(request.query); const ctx = await requireMember(request); const b = await stm.superbill(ctx, params(request), q);
    if (await codesHidden(ctx, b.services.map((s) => s.line_id))) throw forbidden('This superbill names a diagnosis from a restricted record. Someone approved for it can print it, or the member can download it on the member website.');
    return paper(reply, ctx, await papers.superbillPdf(ctx, b), 'member', params(request)); });
  app.get('/api/billing/till', async (request) => {
    const q = z.object({ user_id: z.string().max(80).optional(), day: date.optional() }).parse(request.query);
    return mb.tillFor(await requireMember(request), { userId: q.user_id, day: q.day });
  });
  app.post<{ Params: { id: string } }>('/api/billing/till/:id/reopen', async (request) => mb.reopenTill(await requireMember(request), params(request), z.object({ reason: z.string().max(300) }).parse(request.body).reason));
  app.post('/api/billing/till/close', async (request, reply) => {
    const body = z.object({ day: date.nullish(), counted: z.object({ cash: z.number().min(0), check: z.number().min(0), money_order: z.number().min(0) }), explanation: z.string().max(1000).nullish(), site_id: id.nullish() }).parse(request.body);
    reply.code(201);
    return mb.closeTill(await requireMember(request), { day: body.day, counted: body.counted, explanation: body.explanation, siteId: body.site_id });
  });

  app.get<{ Params: { id: string } }>('/api/billing/member-accounts/:id/estimate/pdf', async (request, reply) => { const ctx = await requireMember(request);
    return paper(reply, ctx, await papers.estimatePdf(ctx, await costEstimate(ctx, params(request))), 'member', params(request)); });
  // ----- Member statements and superbills -----
  app.get<{ Params: { id: string } }>('/api/billing/member-accounts/:id/statement-preview', async (request) => {
    const q = z.object({ message: z.string().max(600).optional(), reasons: z.enum(['1']).optional() }).parse(request.query);
    return stm.buildStatement(await requireMember(request), params(request), { message: q.message, withReasons: q.reasons === '1' });
  });
  app.post<{ Params: { id: string } }>('/api/billing/member-accounts/:id/statement-choices', async (request) => {
    const body = z.object({ hold: z.boolean().optional(), reason: z.string().max(300).nullish(), no_email: z.boolean().optional() }).parse(request.body);
    return stm.setStatementChoices(await requireMember(request), params(request), { hold: body.hold, reason: body.reason, noEmail: body.no_email });
  });
  app.get<{ Params: { id: string } }>('/api/billing/member-accounts/:id/superbill', async (request) => {
    const q = z.object({ from: date, to: date }).parse(request.query);
    return stm.superbill(await requireMember(request), params(request), q);
  });
  app.post('/api/billing/statements/run', async (request) => {
    const body = z.object({ message: z.string().max(600).nullish(), member_ids: z.array(id).max(500).nullish(), make: z.boolean().optional(), reasons: z.boolean().optional(), ignore_cycle: z.boolean().optional() }).parse(request.body ?? {});
    return stm.statementRun(await requireMember(request), { message: body.message, memberIds: body.member_ids, make: body.make, withReasons: body.reasons, ignoreCycle: body.ignore_cycle });
  });
  app.get('/api/billing/statements', async (request) => {
    const q = z.object({ member_id: id.optional(), from: date.optional(), to: date.optional(), status: z.enum(['ready', 'sent', 'cancelled']).optional(), min: z.coerce.number().optional(), max: z.coerce.number().optional(), q: z.string().max(80).optional(), run: z.string().max(40).optional() }).parse(request.query);
    return stm.listStatements(await requireMember(request), { memberId: q.member_id, from: q.from, to: q.to, status: q.status, minBalance: q.min, maxBalance: q.max, q: q.q, runId: q.run });
  });
  app.get<{ Params: { id: string } }>('/api/billing/statements/:id', async (request) => stm.getStatement(await requireMember(request), params(request)));
  app.post<{ Params: { id: string } }>('/api/billing/statements/:id/deliver', async (request) => {
    const body = z.object({ how: z.enum(['print', 'mail_vendor', 'fax', 'email', 'portal']), fax: z.string().max(30).nullish() }).parse(request.body);
    return stm.deliverStatement(await requireMember(request), params(request), body.how, { fax: body.fax });
  });
  app.post<{ Params: { id: string } }>('/api/billing/statements/:id/cancel', async (request) => stm.cancelStatement(await requireMember(request), params(request), z.object({ reason: z.string().max(300) }).parse(request.body).reason));
  app.post('/api/billing/statements/mail-file', async (request) => stm.mailFile(await requireMember(request), z.object({ ids: z.array(id).min(1).max(500) }).parse(request.body).ids));

  // ----- Card and bank payments: processor, log, refunds, cards on file and plans -----
  app.get('/api/billing/payments/log', async (request) => {
    const q = z.object({ from: date.optional(), to: date.optional(), status: z.string().max(20).optional(), member_id: id.optional(), q: z.string().max(80).optional() }).parse(request.query);
    return pay.paymentLog(await requireMember(request), { from: q.from, to: q.to, status: q.status, memberId: q.member_id, q: q.q });
  });
  app.post('/api/billing/payments/start', async (request, reply) => {
    const body = z.object({ member_id: id, amount: z.number().positive(), source: z.enum(['check_in', 'phone', 'staff']).default('staff') }).parse(request.body);
    const made = await pay.startPayment(await requireMember(request), { memberId: body.member_id, amount: body.amount, source: body.source });
    reply.code(201); return { id: made.transaction.id, number: made.transaction.number, url: made.url, test: made.test };
  });
  app.post('/api/billing/payments/text-link', async (request, reply) => {
    const body = z.object({ member_id: id, amount: z.number().positive().nullish() }).parse(request.body);
    const made = await pay.textPayLink(await requireMember(request), body.member_id, body.amount);
    reply.code(201); return { id: made.transaction.id, number: made.transaction.number, waits: made.waits };
  });
  app.post('/api/billing/payments/charge', async (request, reply) => {
    const body = z.object({ member_id: id, method_id: id, amount: z.number().positive(), source: z.enum(['phone', 'check_in', 'staff']).default('staff'), key: z.string().max(60).optional() }).parse(request.body);
    reply.code(201); return pay.chargeMethod(await requireMember(request), { memberId: body.member_id, methodId: body.method_id, amount: body.amount, source: body.source, ...(body.key ? { key: `staff:${body.member_id}:${body.key}` } : {}) });
  });
  app.post<{ Params: { id: string } }>('/api/billing/payments/:id/post', async (request) => pay.postTransaction(await requireMember(request), params(request)));
  app.post<{ Params: { id: string } }>('/api/billing/payments/:id/refund', async (request) => pay.requestRefund(await requireMember(request), params(request), z.object({ amount: z.number().positive(), reason: z.string().max(300) }).parse(request.body)));
  app.post<{ Params: { id: string } }>('/api/billing/payments/:id/refund/decide', async (request) => { const body = z.object({ approve: z.boolean(), note: z.string().max(300).nullish() }).parse(request.body); return pay.decideRefund(await requireMember(request), params(request), body.approve, body.note); });
  app.get<{ Params: { id: string } }>('/api/billing/member-accounts/:id/payment-setup', async (request) => pay.memberPaymentSetup(await requireMember(request), params(request)));
  app.post<{ Params: { id: string } }>('/api/billing/member-accounts/:id/methods', async (request, reply) => {
    const body = z.object({ consented: z.boolean(), consent_how: z.string().max(200), decline: z.boolean().optional() }).parse(request.body);
    reply.code(201); const m = await pay.addMethod(await requireMember(request), { memberId: params(request), consented: body.consented, consentHow: body.consent_how, decline: body.decline }); return { id: m.id, label: m.label };
  });
  app.post<{ Params: { id: string } }>('/api/billing/payment-methods/:id/remove', async (request) => { const m = await pay.removeMethod(await requireMember(request), params(request), z.object({ reason: z.string().max(300) }).parse(request.body).reason); return { id: m.id, status: m.status }; });
  app.post<{ Params: { id: string } }>('/api/billing/member-accounts/:id/plans', async (request, reply) => {
    const body = z.object({ method_id: id, total: z.number().positive(), installment: z.number().positive(), frequency: z.enum(['weekly', 'biweekly', 'monthly']), start_date: date, consented: z.boolean() }).parse(request.body);
    reply.code(201); return pay.createPlan(await requireMember(request), { memberId: params(request), methodId: body.method_id, total: body.total, installment: body.installment, frequency: body.frequency, startDate: body.start_date, consented: body.consented });
  });
  app.post('/api/billing/payment-plans/consent-text', async (request) => { const body = z.object({ total: z.number().positive(), installment: z.number().positive(), frequency: z.enum(['weekly', 'biweekly', 'monthly']), start_date: date }).parse(request.body); return { text: pay.planConsentText(await requireMember(request), body.installment, body.frequency, body.total, body.start_date), ...pay.planCourse({ total: body.total, installment: body.installment, frequency: body.frequency, startDate: body.start_date }) }; });
  app.post<{ Params: { id: string } }>('/api/billing/payment-plans/:id/end', async (request) => pay.endPlan(await requireMember(request), params(request), z.object({ reason: z.string().max(300) }).parse(request.body).reason));
  app.post<{ Params: { id: string } }>('/api/billing/payment-plans/:id/resume', async (request) => pay.resumePlan(await requireMember(request), params(request)));
  app.post('/api/billing/payment-plans/run', async (request) => { const ctx = await requireMember(request); if (!ctx.can('billing.post')) throw forbidden('Your role does not allow you to take payments.'); return pay.runDuePlans(ctx); });
  // The payment page a link opens. No sign-in: a link that was sent asks for the member's date of birth before it shows an amount, and none shows a name or a service.
  const link = (request: { params: { token: string } }) => z.string().min(20).max(80).parse(request.params.token); const proof = z.string().max(80).nullish();
  app.get<{ Params: { token: string } }>('/api/public/pay/:token', async (request) => { payLimit(request, 30); const { row: _row, ...shown } = await pay.publicPayment(link(request), proof.parse(request.headers['x-pay-check'])); return shown; });
  app.post<{ Params: { token: string } }>('/api/public/pay/:token/check', async (request) => { payLimit(request, 10); return pay.provePayer(link(request), z.object({ date_of_birth: date }).parse(request.body).date_of_birth); });
  app.post<{ Params: { token: string } }>('/api/public/pay/:token/again', async (request) => { payLimit(request, 10); return pay.tryAgain(link(request), z.object({ key: proof }).parse(request.body ?? {}).key); });
  // Only the test processor has a page of ours; a real processor's own page answers through its webhook.
  app.post<{ Params: { token: string } }>('/api/public/pay/:token/test', async (request) => {
    payLimit(request, 10);
    const token = link(request);
    const body = z.object({ outcome: z.enum(['approved', 'declined']), key: proof }).parse(request.body);
    const found = await pay.publicPayment(token, body.key); if (found.amount === null) throw badRequest('Give the date of birth first.');
    if (!found.test) throw badRequest('This payment is not a test payment.');
    return pay.completeLinkPayment(token, body.outcome === 'approved' ? { ok: true, label: 'Test card ending 4242' } : { ok: false, reason: 'The card was declined (test).' });
  });

  // The starting list of practitioner types that may bill Medicare directly is added the first time the Medicare tab opens.
  app.post('/api/billing/medicare/starting-types', async (request) => { const ctx = await requireMember(request); if (ctx.can('medicare_billing_type.view')) { await (await import('../modules/billing/medicare.js')).ensureBillingTypes(ctx); await (await import('../modules/billing/monthly-codes.js')).ensureMonthlyCodes(ctx); } return { ok: true }; });

  // ----- National code tables, kept by edition -----
  app.get('/api/billing/code-sets', async (request) => listCodeSets(await requireMember(request)));
  app.get<{ Params: { set: string } }>('/api/billing/code-sets/:set/codes', async (request) => {
    const q = z.object({ q: z.string().max(80).optional(), on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), show: z.enum(['used', 'all', 'hidden']).optional() }).parse(request.query);
    return searchCodes(await requireMember(request), z.string().max(40).parse(request.params.set), q.q, q.on ?? null, q.show);
  });
  app.post('/api/billing/code-sets', async (request, reply) => {
    const body = z.object({ set: z.string().max(40), edition: z.string().max(120), effective_from: z.string(), source: z.string().max(300).nullish(), license_reference: z.string().max(300).nullish(), text: z.string().max(8_000_000), preview: z.boolean().optional() }).parse(request.body);
    const result = await loadEdition(await requireMember(request), { set: body.set, edition: body.edition, effectiveFrom: body.effective_from, source: body.source, licenseReference: body.license_reference, text: body.text }, { preview: body.preview });
    reply.code(result.loaded ? 201 : 200); return result;
  });

  // ----- The route register and the readiness check -----
  app.get('/api/billing/routes', async (request) => listRoutes(await requireMember(request)));
  app.get('/api/billing/readiness', async (request) => billingReadiness(await requireMember(request)));
  app.post('/api/billing/routes', async (request, reply) => {
    const body = z.object({ payer_id: z.string().uuid(), transaction: z.enum(TRANSACTIONS as [string, ...string[]]), route_type: z.enum(['portal', 'paper', 'fax', 'secure_email', 'phone', 'invoice', 'direct_edi', 'clearinghouse', 'payer_api']) }).parse(request.body);
    reply.code(201); return addRoute(await requireMember(request), body as Parameters<typeof addRoute>[1]);
  });
  app.patch<{ Params: { id: string } }>('/api/billing/routes/:id', async (request) => saveRoute(await requireMember(request), z.string().uuid().parse(request.params.id), z.record(z.string(), z.unknown()).parse(request.body)));
  app.post<{ Params: { id: string } }>('/api/billing/routes/:id/onboarding', async (request) => {
    const body = z.object({ key: z.string().max(40), done: z.boolean(), on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish(), reference: z.string().max(300).nullish() }).parse(request.body);
    return setOnboardingStep(await requireMember(request), z.string().uuid().parse(request.params.id), body);
  });
  app.post<{ Params: { id: string } }>('/api/billing/routes/:id/approve', async (request) => approveRoute(await requireMember(request), z.string().uuid().parse(request.params.id)));
  app.post<{ Params: { id: string } }>('/api/billing/routes/:id/status', async (request) => {
    const body = z.object({ status: z.enum(['suspended', 'retired', 'draft']), reason: z.string().max(300).default('') }).parse(request.body);
    return setRouteStatus(await requireMember(request), z.string().uuid().parse(request.params.id), body.status, body.reason);
  });

  app.get('/api/billing/settings', async (request) => {
    const ctx = await member(request);
    anyOf(ctx, 'claim.view', 'setup.agency');
    return { settings: billingSettings(ctx), transports: transportStatus(), unitRules };
  });

  app.patch('/api/billing/settings', async (request) => {
    const ctx = await member(request, 'setup.agency');
    const body = z.object({
      facility: facilityInput.transform(claims.facilityDefaults), separationOfDuty: z.boolean(), documenterCannotApprove: z.boolean(), telehealthMethods: z.array(z.string().max(40)).max(20), outreachNoteTypes: z.array(z.string().max(60)).max(20),
      eligibilityWindow: z.enum(['service_date', 'same_day', 'same_month']), billUnreachedAttempts: z.boolean(), filingWarnDays: z.number().int().min(0).max(365), holdEscalationDays: z.number().int().min(0).max(90), claimTargetDays: z.number().int().min(1).max(90), chargeApproval: z.boolean(), confirmNoteUnits: z.boolean(), maxLinesPerClaim: z.number().int().min(1).max(50), underpaymentTolerance: z.number().min(0).max(100),
      contractualCarcs: z.array(z.string().max(5)).max(50), caseRateCarcs: z.array(z.string().max(5)).max(50), chargePolicy: z.enum(['contract', 'fee_schedule']), denialCategoryMap: z.record(z.string().regex(/^[A-Z0-9]{1,4}$/), z.enum(['eligibility', 'authorization', 'coding', 'duplicate', 'timely_filing', 'missing_information', 'provider_enrollment', 'coordination_of_benefits', 'medical_necessity', 'payer_error', 'other'])).refine((m) => Object.keys(m).length <= 200, 'At most 200 codes.'), autoPost: z.boolean(), autoPostPayers: z.record(z.uuid(), z.boolean()), autoSecondary: z.boolean(), overpaymentReturnDays: z.number().int().min(1).max(365),
      noResponseDays: z.number().int().min(1).max(365), statusCheckAfterDays: z.number().int().min(1).max(365).nullable(), claimsPerBatch: z.number().int().min(1).max(500), unbilledEligibility: z.enum(['off', 'daily', 'weekly']), posByContactMethod: z.record(z.string().max(40), z.string().regex(/^\d{2}$/)), followUpOwnerId: z.string().max(100).nullable(), followUpWarnDays: z.number().int().min(1).max(120), writeOffSeniorAbove: z.number().min(0).max(1_000_000).nullable(),
      edi: z.object({ senderId: z.string().max(15).nullable(), senderQualifier: z.string().length(2), submitterName: z.string().max(60).nullable(), submitterId: z.string().max(80).nullable(), contactName: z.string().max(60).nullable(), contactPhone: z.string().max(20).nullable(), contactEmail: z.email().nullable(), usageIndicator: z.enum(['T', 'P']), transport: z.enum(['download', 'stedi', 'sftp']) }).partial(),
    }).partial().parse(request.body);
    const before = billingSettings(ctx);
    // A code leaves the case rate list here. A new one is a posting rule that a second person approves (posting-setup.ts).
    const added = (body.caseRateCarcs ?? []).filter((c) => !before.caseRateCarcs.includes(c)); if (added.length) throw fieldError('caseRateCarcs', `Add ${added.join(', ')} as a posting rule. A second person approves it.`);
    const settings = await saveBillingSettings(ctx, body as Parameters<typeof saveBillingSettings>[1]);
    void lines.recheckAfterSettings(ctx, before, settings).catch(logFailure('Checking charges after the billing settings changed'));
    return { settings };
  });

  app.get('/api/billing/reference/:list', async (request) => {
    await member(request);
    const { list } = z.object({ list: z.enum(['carc', 'rarc', 'claim-status', 'claim-status-category', 'claim-payment-status', 'provider-adjustment', 'place-of-service', 'adjustment-group']) }).parse(request.params);
    const { q } = z.object({ q: z.string().max(80).optional() }).parse(request.query);
    const source = { carc: ref.CARC, rarc: ref.RARC, 'claim-status': ref.CLAIM_STATUS, 'claim-status-category': ref.CLAIM_STATUS_CATEGORY, 'claim-payment-status': ref.CLP_STATUS, 'provider-adjustment': ref.PLB_REASON, 'place-of-service': ref.PLACE_OF_SERVICE, 'adjustment-group': ref.groupCodes }[list];
    const needle = q?.toLowerCase();
    const codes = Object.entries(source).filter(([code, text]) => !needle || code.toLowerCase() === needle || code.toLowerCase().startsWith(needle) || text.toLowerCase().includes(needle)).map(([code, description]) => ({ code, description }));
    return { list, count: codes.length, codes };
  });

  app.post('/api/billing/reference/service-codes/seed', async (request) => {
    const ctx = await member(request, 'service_code.create');
    return { added: await lines.ensureServiceCodes(ctx), source: ref.DHCS_CODE_SOURCE };
  });

  /** Shows how minutes would become units and money under a rule, without saving anything. */
  app.post('/api/billing/units/preview', async (request) => {
    await member(request);
    const body = z.object({ rule: z.enum(unitRules as [string, ...string[]]), minutes: z.number().min(0).max(1440).nullable().optional(), rate: z.number().min(0).nullable().optional(), chargeRate: z.number().min(0).nullable().optional(), basis: z.enum(['per_unit', 'per_encounter', 'per_diem', 'case_rate_month', 'case_rate_authorization', 'flat']).optional() }).parse(request.body);
    const units = computeUnits(body.rule as Parameters<typeof computeUnits>[0], body.minutes ?? null);
    return { ...units, price: body.rate === undefined ? null : priceLine({ rate: body.rate, chargeRate: body.chargeRate, basis: body.basis ?? 'per_unit', units: units.units }) };
  });

  // ----- Charges -----
  app.post('/api/billing/charges', async (request, reply) => {
    const ctx = await member(request, 'service_line.create');
    const body = z.object({
      member_id: id, service_date: date, service_code: z.string().regex(/^[A-Za-z0-9]\d{3}[A-Za-z0-9]$/, 'Enter a 5-character procedure code.').nullable().optional(), revenue_code: revenueCode.nullable().optional(), modifiers: z.array(z.string().regex(/^[A-Za-z0-9]{2}$/)).max(4).optional(), units: z.number().min(0).optional(),
      minutes: z.number().min(0).max(1440).nullable().optional(), payer_id: id.nullable().optional(), program_id: id.nullable().optional(), episode_id: id.nullable().optional(), place_of_service: z.string().max(2).nullable().optional(),
      diagnoses: z.array(z.string().max(8)).max(4).optional(), rendering_user_id: z.string().nullable().optional(), charge: z.number().min(0).nullable().optional(), is_outreach: z.boolean().optional(), telehealth: z.boolean().optional(),
      start_time: z.string().nullable().optional(), end_time: z.string().nullable().optional(), calendar_event_id: z.string().min(36).max(60).nullable().optional(),
      service_to: date.nullable().optional(), line_note: z.string().trim().max(80, 'A line note has at most 80 characters.').nullable().optional(), site_id: id.nullable().optional(), supervising_user_id: z.string().max(64).nullable().optional(), referring_provider_id: id.nullable().optional(),
      authorization_id: id.nullable().optional(), coverage_id: id.nullable().optional(), claim_form: z.enum(['837p', '837i']).nullable().optional(), no_claim: z.boolean().optional(), member_pays: z.boolean().optional(),
    }).parse(request.body);
    reply.code(201);
    const { member_pays: memberPays, ...charge } = body; const given = charge.calendar_event_id ? { ...charge, calendar_event_id: await dayRowId(ctx, charge.calendar_event_id) } : charge;
    // A member who pays themselves: the charge is theirs from the start, by the same step as "Bill member" with all its checks, and both happen or neither.
    if (memberPays) {
      if (!(await getRecord(ctx, 'member', given.member_id)).self_pay) throw badRequest('This member is not marked self-pay. Save the charge for its payer, then use “Bill member” on the charge.');
      if (!(Number(given.charge) > 0)) throw fieldError('charge', 'Enter what the member is charged.');
      const { atOnce } = await import('../db/client.js'); const { markSelfPay } = await import('../modules/billing/member-billing.js');
      return { charge: await atOnce(async () => { const made = await lines.createCharge(ctx, { ...given, payer_id: null, coverage_id: null, authorization_id: null, member_pays: true }); return markSelfPay(ctx, made.id, { financialClass: 'self_pay', amount: given.charge, reason: 'The member pays for their own services (marked self-pay, no health plan).' }); }) };
    }
    return { charge: await lines.createCharge(ctx, given) };
  });

  app.post<{ Params: { id: string } }>('/api/billing/charges/from-note/:id', async (request) => {
    const ctx = await member(request, 'service_line.create');
    return lines.captureFromNote(ctx, params(request));
  });

  app.post<{ Params: { id: string } }>('/api/billing/charges/:id/recheck', async (request) => {
    const ctx = await member(request);
    anyOf(ctx, 'service_line.edit', 'service_line.view');
    return { charge: await lines.recheckLine(ctx, params(request)) };
  });

  app.post('/api/billing/charges/recheck', async (request) => {
    const ctx = await member(request, 'service_line.edit');
    const body = z.object({ memberId: id.optional(), payerId: id.optional(), payerCategory: z.string().max(60).optional(), status: z.enum(['held', 'ready', 'all']).default('held') }).parse(request.body ?? {});
    const where = ['true']; const values: unknown[] = [];
    if (body.memberId) { values.push(body.memberId); where.push(`t.member_id = $${values.length + 1}`); }
    if (body.payerId) { values.push(body.payerId); where.push(`t.payer_id = $${values.length + 1}`); }
    if (body.payerCategory) { values.push(body.payerCategory); where.push(ofCategory('t.payer_id', `$${values.length + 1}`)); }
    if (body.status !== 'all') { values.push(body.status); where.push(`t.status = $${values.length + 1}`); }
    return lines.recheckWhere(ctx, where.join(' and '), values);
  });

  app.post<{ Params: { id: string } }>('/api/billing/charges/:id/override', async (request) => {
    const ctx = await member(request, 'billing.submit');
    const body = z.object({ code: z.string().max(60), reason, basis: z.string().max(500).optional() }).parse(request.body);
    return { charge: await claims.acceptCheck(ctx, params(request), body.code, body.reason, body.basis) };
  });

  app.post<{ Params: { id: string } }>('/api/billing/charges/:id/non-billable', async (request) => {
    const ctx = await member(request, 'service_line.edit');
    const body = z.object({ reason, void: z.boolean().optional() }).parse(request.body);
    return { charge: await lines.setNonBillable(ctx, params(request), body.reason, Boolean(body.void)) };
  });

  app.post<{ Params: { id: string } }>('/api/billing/charges/:id/restore', async (request) => {
    const ctx = await member(request, 'service_line.edit');
    return { charge: await lines.restoreBillable(ctx, params(request)) };
  });

  app.patch<{ Params: { id: string } }>('/api/billing/charges/:id/correct', async (request) => {
    const ctx = await member(request, 'service_line.edit');
    const mod = z.string().regex(/^[A-Za-z0-9]{2}$/).transform((v) => v.toUpperCase()).nullable().optional();
    const body = z.object({
      reason, service_date: date.optional(), service_code: z.string().regex(/^[A-Za-z0-9]\d{3}[A-Za-z0-9]$/).transform((v) => v.toUpperCase()).nullable().optional(), revenue_code: revenueCode.nullable().optional(), non_covered: z.number().min(0).nullable().optional(), modifier_1: mod, modifier_2: mod, modifier_3: mod, modifier_4: mod,
      units: z.number().min(0).optional(), minutes: z.number().min(0).max(1440).nullable().optional(), charge: z.number().min(0).optional(), place_of_service: z.string().max(2).optional(),
      diagnosis_1: z.string().max(8).nullable().optional(), diagnosis_2: z.string().max(8).nullable().optional(), diagnosis_3: z.string().max(8).nullable().optional(), diagnosis_4: z.string().max(8).nullable().optional(), authorization_id: id.nullable().optional(), supervising_user_id: z.string().max(64).nullable().optional(),
      service_to: date.nullable().optional(), line_note: z.string().trim().max(80).nullable().optional(), start_time: z.string().nullable().optional(), end_time: z.string().nullable().optional(),
    }).parse(request.body);
    const { reason: why, ...given } = body; const patch = withoutDots(given);
    return { charge: await claims.correctLine(ctx, params(request), patch, why) };
  });

  // ----- Charge batches (charges entered by hand, per person and day) -----
  app.post<{ Params: { id: string } }>('/api/billing/charge-batches/:id/close', async (request) => {
    const ctx = await member(request, 'service_line.create');
    const body = z.object({ controlCount: z.number().int().min(0), controlTotal: z.number().min(0), note: z.string().max(2000).nullable().optional() }).parse(request.body);
    return lines.closeChargeBatch(ctx, params(request), body);
  });
  app.post<{ Params: { id: string } }>('/api/billing/charge-batches/:id/reopen', async (request) => {
    const ctx = await member(request, 'service_line.create');
    return { batch: await lines.reopenChargeBatch(ctx, params(request), z.object({ reason }).parse(request.body).reason) };
  });
  app.post<{ Params: { id: string } }>('/api/billing/charge-batches/:id/recount', async (request) => {
    const ctx = await member(request, 'service_line.view');
    return { batch: await lines.recountChargeBatch(ctx, params(request)) };
  });

  /** Counts for the tabs of the billing queue. The lists themselves come from the record routes (POST /api/o/service_line/query). */
  app.get('/api/billing/queue', async (request) => {
    const ctx = await member(request, 'service_line.view');
    const day = today(ctx);
    const settings = billingSettings(ctx);
    const counts = await query<Row>(
      `select count(*) filter (where status = 'ready' and claim_id is null and ($4::boolean is not true or approved_at is not null))::int as ready, count(*) filter (where status in ('ready', 'encounter_only') and claim_id is null and approved_at is null and $4::boolean)::int as to_approve, count(*) filter (where status = 'encounter_only' and claim_id is null)::int as encounter_only, count(*) filter (where status = 'held')::int as held,
              count(*) filter (where status in ('ready', 'held', 'encounter_only') and claim_id is null and filing_deadline is not null and filing_deadline <= ($2::date + ${payerDaysSql('filing_alert', 'o_service_line.payer_id', '$2', '$3')}))::int as deadline_risk,
              coalesce(sum(charge) filter (where status in ('ready', 'encounter_only') and claim_id is null and ($4::boolean is not true or approved_at is not null)), 0)::float as ready_amount, coalesce(sum(charge) filter (where status = 'held'), 0)::float as held_amount
         from o_service_line where agency_id = $1 and deleted_at is null`, [ctx.agency.id, day, settings.filingWarnDays, settings.chargeApproval]);
    const claimCounts = await query<Row>(`select status, count(*)::int as count, coalesce(sum(total_charge) filter (where primary_claim_id is null and coalesce(frequency, '1') <> '8'), 0)::float as amount from o_claim where agency_id = $1 and deleted_at is null and status in ('draft', 'approved', 'rejected', 'submitted', 'accepted') group by 1`, [ctx.agency.id]);
    return { asOf: day, charges: counts[0], claims: claimCounts, holds: (await reports.holdsByReason(ctx)).byFirstReason };
  });

  // ----- Claims -----
  app.post('/api/billing/claims/build', async (request, reply) => {
    const ctx = await member(request, 'claim.create');
    const body = z.object({ lineIds: z.array(id).max(5000).optional(), payerId: id.optional(), payerCategory: z.string().max(60).optional(), programId: id.optional(), memberId: id.optional(), through: date.optional() }).parse(request.body ?? {});
    reply.code(201);
    return claims.buildClaims(ctx, body);
  });

  app.get<{ Params: { id: string } }>('/api/billing/claims/:id', async (request) => {
    const ctx = await member(request, 'claim.view');
    const detail = await claims.claimDetail(ctx, params(request));
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'view', object: 'claim', recordId: detail.claim.id, recordLabel: String(detail.claim.number), ip: ctx.ip, userAgent: ctx.userAgent });
    return detail;
  });

  app.post<{ Params: { id: string } }>('/api/billing/claims/:id/scrub', async (request) => {
    const ctx = await member(request, 'claim.view');
    const { claim, ...result } = await claims.scrub(ctx, params(request));
    return { claim, result };
  });

  app.post<{ Params: { id: string } }>('/api/billing/claims/:id/approve', async (request) => {
    const ctx = await member(request, 'billing.submit');
    const body = z.object({ acknowledgeWarnings: z.boolean().optional(), reason: z.string().trim().max(1000).nullable().optional(), reasons: z.record(z.string().max(80), z.string().trim().max(1000)).optional(), payerFixed: z.string().trim().max(500).nullable().optional() }).parse(request.body ?? {});
    return { claim: await claims.approveClaim(ctx, params(request), body) };
  });

  app.post<{ Params: { id: string } }>('/api/billing/claims/:id/return-to-draft', async (request) => {
    const ctx = await member(request); anyOf(ctx, 'billing.submit', 'billing.correct');
    return { claim: await claims.returnToDraft(ctx, params(request), z.object({ reason }).parse(request.body).reason) };
  });

  app.post<{ Params: { id: string } }>('/api/billing/claims/:id/remove-line', async (request) => {
    const ctx = await member(request, 'claim.edit');
    return { claim: await claims.removeLine(ctx, params(request), z.object({ lineId: id }).parse(request.body).lineId) };
  });

  app.post<{ Params: { id: string } }>('/api/billing/claims/:id/replace', async (request) => {
    const ctx = await member(request, 'billing.correct');
    return { claim: await claims.replaceClaim(ctx, params(request), z.object({ reason }).parse(request.body).reason) };
  });

  app.post('/api/billing/claims/rebill', async (request) => {
    const ctx = await member(request, 'billing.correct');
    const body = z.object({ reason, rows: z.array(z.object({ claimId: id, type: z.enum(['corrected', 'new_claim', 'resend', 'void', 'next_payer']), payerClaimNumber: z.string().trim().max(50).nullable().optional(), sendBy: z.enum(['edi_837p', 'paper', 'portal']).nullable().optional() })).min(1).max(200) }).parse(request.body);
    return { results: await claims.rebillMany(ctx, body.rows, body.reason) };
  });

  app.post<{ Params: { id: string } }>('/api/billing/claims/:id/void', async (request) => {
    const ctx = await member(request, 'billing.correct');
    return claims.voidClaim(ctx, params(request), z.object({ reason }).parse(request.body).reason);
  });

  app.post<{ Params: { id: string } }>('/api/billing/claims/:id/secondary', async (request) => {
    const ctx = await member(request, 'claim.create');
    const claim = await claims.createSecondaryClaim(ctx, params(request), { afterCrossover: z.object({ after_crossover: z.boolean().optional() }).parse(request.body ?? {}).after_crossover });
    return { claim, message: claim ? null : 'No later payer is on record for these dates, or the first payer left no balance to bill.' };
  });

  app.get<{ Params: { id: string } }>('/api/billing/claims/:id/837', async (request, reply) => {
    const ctx = await member(request, 'claim.view');
    const preview = await claims.preview837(ctx, params(request));
    if ((request.query as Row)?.download) return reply.header('Content-Type', 'text/plain; charset=utf-8').header('Content-Disposition', `attachment; filename="claim-preview-${preview.kind}.edi"`).send(preview.text);
    return { ...preview, note: 'This is a preview with placeholder control numbers. The file that is sent is made when the claim goes into a batch.' };
  });

  app.get<{ Params: { id: string } }>('/api/billing/claims/:id/ub04', async (request) => {
    const ctx = await member(request, 'claim.view');
    const doc = await claims.buildClaimDoc(ctx, await get(ctx, 'claim', params(request)));
    if (!doc.facility) throw badRequest('This is a professional claim. Its paper form is the CMS-1500.');
    const form = ub04(doc); return { ...form, boxes: await claims.boxesWithSource(ctx, params(request), 'ub04', form.boxes), copy: await claims.isCopy(ctx, params(request)) };
  });

  /** The claim's own paper form with every value placed on it, for the print page. */
  app.get<{ Params: { id: string } }>('/api/billing/claims/:id/print', async (request) => {
    const ctx = await member(request, 'claim.view'); await refuseWithoutRoute(ctx, await get(ctx, 'claim', params(request)));
    const doc = await claims.buildClaimDoc(ctx, await get(ctx, 'claim', params(request))); const copy = await claims.isCopy(ctx, params(request)); const benefits = await primaryRemittance(ctx, params(request));
    return doc.facility ? { kind: 'ub04', copy, benefits, account: doc.claimNumber, data: { sheets: ub04(doc).sheets } } : { kind: 'cms1500', copy, benefits, data: cms1500(doc, await claims.printedSignature(ctx, await get(ctx, 'claim', params(request)))) };
  });

  app.patch<{ Params: { id: string } }>('/api/billing/claims/:id/facility', async (request) => {
    const ctx = await member(request, 'claim.edit');
    const body = z.object({ form: z.enum(['837p', '837i']).optional(), facility: facilityInput.optional(), reset: z.boolean().optional() }).strict().parse(request.body);
    return { claim: await claims.saveFacility(ctx, params(request), body) };
  });

  /** What staff printed, entered or invoiced for one submission, as it was that day: a printed form, or the values typed on the payer's website. */
  app.get<{ Params: { id: string } }>('/api/billing/submissions/:id/copy', async (request) => {
    const ctx = await member(request, 'claim.view'); const s = await get(ctx, 'claim_submission', params(request));
    if (s.transport !== 'manual' || !s.file_content) throw badRequest('No printed or typed copy was kept for this submission.');
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'view', object: 'claim_submission', recordId: s.id, recordLabel: String(s.number), ip: ctx.ip, userAgent: ctx.userAgent });
    const kept = JSON.parse(String(s.file_content)); const claim = await get(ctx, 'claim', String(s.claim_id));
    return kept.sheets && s.route === 'paper' ? { kind: 'ub04', copy: true, account: claim.number, data: { sheets: kept.sheets } } : s.route === 'paper' ? { kind: 'cms1500', copy: true, data: kept } : { kind: 'values', copy: true, data: kept };
  });

  app.get<{ Params: { id: string } }>('/api/billing/claims/:id/cms1500', async (request) => {
    const ctx = await member(request, 'claim.view');
    const claim = await get(ctx, 'claim', params(request)); const form = cms1500(await claims.buildClaimDoc(ctx, claim), await claims.printedSignature(ctx, claim));
    return { ...form, boxes: await claims.boxesWithSource(ctx, params(request), 'cms1500', form.boxes), copy: await claims.isCopy(ctx, params(request)) };
  });

  app.get<{ Params: { id: string } }>('/api/billing/claims/:id/worksheet', async (request) => {
    const ctx = await member(request, 'claim.view'); const typed = await get(ctx, 'claim', params(request)); if (typed.status === 'approved') await refuseWithoutRoute(ctx, typed);
    return portalWorksheet(await claims.buildClaimDoc(ctx, await get(ctx, 'claim', params(request))));
  });

  app.get<{ Params: { id: string } }>('/api/billing/claims/:id/correction-form', async (request) => {
    const ctx = await member(request, 'claim.view');
    return claims.correctionForm(ctx, params(request));
  });

  /** The invoice as an Excel file, every cell as text: the plan's confirmed template, the DHCS default layout or the county contract's format. */
  app.get<{ Params: { id: string } }>('/api/billing/claims/:id/invoice.xlsx', async (request, reply) => {
    const ctx = await member(request, 'claim.view'); await refuseWithoutRoute(ctx, await get(ctx, 'claim', params(request))); const { invoiceWorkbook } = await import('../modules/billing/claim-invoice.js');
    const out = await invoiceWorkbook(ctx, params(request), async (claim) => ({ doc: await claims.buildClaimDoc(ctx, claim), lines: await claims.linesAsSent(ctx, claim), member: await claims.invoiceMember(ctx, claim) }), today(ctx));
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', object: 'claim', recordId: params(request), recordLabel: out.name, ip: ctx.ip, userAgent: ctx.userAgent });
    return reply.header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet').header('Content-Disposition', `attachment; filename="${out.name}"`).send(out.file);
  });

  app.get<{ Params: { id: string } }>('/api/billing/claims/:id/invoice', async (request) => {
    const ctx = await member(request, 'claim.view');
    const claim = await get(ctx, 'claim', params(request));
    const sent = (await rows(ctx, 'claim_submission', `t.claim_id = $2 and t.route = 'invoice'`, [claim.id], 'order by t.created_at desc limit 1'))[0];
    if (sent?.file_content) return { ...JSON.parse(sent.file_content), sent: true };
    const template = await templateFor(ctx, String(claim.payer_id));
    return { ...(template ? { template: template.name } : {}), ...invoicePayload(await claims.buildClaimDoc(ctx, claim), { number: 'Assigned when sent', date: today(ctx), ...(await claims.invoiceMember(ctx, claim)) }), sent: false };
  });

  app.post<{ Params: { id: string } }>('/api/billing/claims/:id/record-submission', async (request, reply) => {
    const ctx = await member(request, 'billing.submit');
    const body = z.object({ route: z.enum(['portal', 'paper', 'invoice', 'edi_837p']), payerClaimNumber: z.string().trim().max(50).nullable().optional(), sentAt: z.string().datetime({ offset: true }).nullable().optional(), confirmation: z.string().max(120).nullable().optional(), proofDocumentId: z.string().uuid().nullable().optional() }).parse(request.body);
    reply.code(201);
    return claims.recordManualSubmission(ctx, params(request), body);
  });

  app.get<{ Params: { id: string } }>('/api/billing/claims/:id/filing', async (request) => {
    const ctx = await member(request, 'claim.view');
    const claim = await get(ctx, 'claim', params(request));
    const terms = filingTerms(await find(ctx, 'payer_contract', claim.contract_id), await find(ctx, 'payer', claim.payer_id));
    return { terms, status: claim.service_from ? filingStatus(String(claim.service_from), terms, today(ctx), billingSettings(ctx).filingWarnDays) : null, submittedAt: claim.submitted_at ?? null };
  });

  app.post<{ Params: { id: string } }>('/api/billing/claims/:id/split', async (request) => {
    const ctx = await member(request, 'claim.edit');
    const body = z.object({ lineIds: z.array(id).max(50).optional(), by: z.enum(['date', 'staff']).optional() }).refine((b) => b.lineIds?.length || b.by, 'Choose the lines to move, or split by date or staff.').parse(request.body);
    return claims.splitClaim(ctx, params(request), body);
  });
  app.post<{ Params: { id: string } }>('/api/billing/claims/:id/combine', async (request) => {
    const ctx = await member(request, 'claim.edit');
    const body = z.object({ lineIds: z.array(id).max(50).optional() }).parse(request.body ?? {});
    return claims.combineLines(ctx, params(request), body.lineIds);
  });

  // ----- Claim tags and "worked" -----
  app.post('/api/billing/claims/tags', async (request) => {
    const ctx = await member(request, 'claim.edit');
    const body = z.object({ claimIds: z.array(id).min(1).max(500), add: z.array(z.string().max(60)).max(20).default([]), remove: z.array(z.string().max(60)).max(20).default([]) }).parse(request.body);
    return { claims: await claims.tagClaims(ctx, body.claimIds, body.add, body.remove) };
  });
  app.post('/api/billing/claims/worked', async (request) => {
    const ctx = await member(request, 'claim.edit');
    const body = z.object({ claimIds: z.array(id).min(1).max(500), worked: z.boolean() }).parse(request.body);
    return { claims: await claims.markWorked(ctx, body.claimIds, body.worked) };
  });

  // ----- Billing setup change control -----
  // Saving a rate, contract terms, the billing provider or a payer's route from any form stages a change request
  // instead of writing it; other fields on the same form are saved at once. A second person approves the request.
  const sourceOf = (body: Row) => ({ sourceReference: typeof body._source === 'string' ? body._source : typeof body.contract_clause === 'string' ? body.contract_clause : typeof body.change_source === 'string' && body.change_source.trim() ? body.change_source.trim() : null, sourceDocumentId: typeof body._source_document_id === 'string' ? body._source_document_id : null, effectiveDate: typeof body._effective_date === 'string' ? body._effective_date : null });
  const pendingReply = (change: Row) => `Sent for approval as change ${change.number}. It takes effect when a second person approves it in Billing setup, under Changes.`;
  const stage = async (request: FastifyRequest, reply: { code: (n: number) => unknown }, object: string, id: string | null, action: 'create' | 'update' | 'delete') => {
    const ctx = await member(request, `${object}.${action === 'create' ? 'create' : 'edit'}`);
    const body = (request.body ?? {}) as Row;
    const list = PROTECTED[object]!;
    const protectedValues: Row = {}; const otherValues: Row = {};
    for (const [k, v] of Object.entries(body)) { if (k.startsWith('_') || k === 'change_source') continue; if (list === 'all' || list.includes(k)) protectedValues[k] = v; else otherValues[k] = v; }
    const from = sourceOf(body);
    // One save is kept as a whole: when the request is refused, the other fields of the form are not written either.
    const { saved, current, change } = await atOnce(async () => {
      const saved = action === 'update' && id && Object.keys(otherValues).length ? await updateRecord(ctx, object, id, otherValues) : null;
      const current = id ? await getRecord(ctx, object, id, { system: true }) : null;
      const changed = action !== 'update' || (current && Object.keys(protectedValues).some((k) => JSON.stringify(protectedValues[k] ?? null) !== JSON.stringify(current[k] ?? null)));
      return { saved, current, change: changed ? await requestChange(ctx, { object, recordId: id, action, values: action === 'delete' ? {} : protectedValues, ...from }) : null };
    });
    if (!change) return saved ?? current;
    reply.code(202);
    return { ...(current ?? protectedValues), id: current?.id ?? null, _pending: pendingReply(change), _change: change.number };
  };
  app.post('/api/o/rate', async (request, reply) => stage(request, reply, 'rate', null, 'create'));
  app.post('/api/o/fee_schedule_item', async (request, reply) => stage(request, reply, 'fee_schedule_item', null, 'create'));
  app.patch<{ Params: { id: string } }>('/api/o/fee_schedule_item/:id', async (request, reply) => stage(request, reply, 'fee_schedule_item', params(request), 'update'));
  app.delete<{ Params: { id: string } }>('/api/o/fee_schedule_item/:id', async (request, reply) => stage(request, reply, 'fee_schedule_item', params(request), 'delete'));
  // A new billing provider is saved only with the document and page its identity comes from (BILL-002).
  app.post('/api/o/billing_provider', async (request, reply) => {
    const ctx = await member(request, 'billing_provider.create');
    const body = { ...((request.body ?? {}) as Row) };
    const source = typeof body.change_source === 'string' ? body.change_source.trim() : '';
    if (!source) throw fieldError('change_source', 'Name the document and page for the billing provider’s name, NPI, tax ID, and address (for example, “IRS CP-575 letter, page 1”).');
    delete body.change_source;
    for (const k of Object.keys(body)) if (k.startsWith('_')) delete body[k];
    reply.code(201);
    // The permission was checked above; system lets the read-only evidence field be written once, here.
    return createRecord(ctx, 'billing_provider', { ...body, evidence_reference: source.slice(0, 500) }, { system: true });
  });
  app.patch<{ Params: { id: string } }>('/api/o/rate/:id', async (request, reply) => stage(request, reply, 'rate', params(request), 'update'));
  app.delete<{ Params: { id: string } }>('/api/o/rate/:id', async (request, reply) => stage(request, reply, 'rate', params(request), 'delete'));
  for (const object of ['payer_contract', 'billing_provider', 'payer']) app.patch<{ Params: { id: string } }>(`/api/o/${object}/:id`, async (request, reply) => stage(request, reply, object, params(request), 'update'));
  app.post<{ Params: { id: string } }>('/api/billing/changes/:id/approve', async (request) => {
    const ctx = await member(request, 'billing.approve_setup');
    return { change: await approveChange(ctx, params(request), z.object({ note: z.string().max(500).optional() }).parse(request.body ?? {}).note) };
  });
  app.post<{ Params: { id: string } }>('/api/billing/changes/:id/reject', async (request) => {
    const ctx = await member(request);
    return { change: await rejectChange(ctx, params(request), z.object({ note: reason }).parse(request.body).note) };
  });

  // ----- The single-person exception: two people to turn on, anyone to turn off (BILL-275) -----
  app.post('/api/billing/single-person-exception/request', async (request) => {
    const ctx = await member(request, 'setup.agency');
    return { settings: await requestSinglePersonException(ctx, z.object({ reason }).parse(request.body).reason) };
  });
  app.post('/api/billing/single-person-exception/approve', async (request) => {
    const ctx = await member(request, 'billing.approve_setup');
    return { settings: await approveSinglePersonException(ctx) };
  });
  app.post('/api/billing/single-person-exception/off', async (request) => {
    const ctx = await member(request, 'setup.agency');
    return { settings: await turnOffSinglePersonException(ctx) };
  });

  // ----- Returning an overpayment needs a second person's approval before it is marked returned (BILL-275) -----
  app.post<{ Params: { id: string } }>('/api/billing/overpayments/:id/approve-return', async (request) => {
    const ctx = await member(request);
    anyOf(ctx, 'billing.write_off', 'setup.agency');
    return { case: await posting.approveOverpaymentReturn(ctx, params(request)) };
  });

  // ----- Batch eligibility for unbilled charges -----
  app.post('/api/billing/eligibility/unbilled', async (request, reply) => {
    const ctx = await member(request, 'eligibility.run');
    const body = z.object({ from: date.nullable().optional(), to: date.nullable().optional(), payerId: id.nullable().optional() }).parse(request.body ?? {});
    reply.code(202);
    const r = await startUnbilledEligibility(ctx, body);
    return { members: r.members, batches: r.batches.map((b) => ({ id: b.id, number: b.number, title: b.title, total: b.total })) };
  });

  // ----- Claim status inquiry (276/277) -----
  app.post('/api/billing/status-inquiry', async (request) => {
    const ctx = await member(request, 'claim.view');
    const body = z.object({ claimIds: z.array(id).min(1).max(50) }).parse(request.body);
    return inquireStatus(ctx, body.claimIds);
  });
  app.post('/api/billing/status-inquiry/no-response', async (request) => {
    const ctx = await member(request, 'billing.submit');
    return inquireNoResponse(ctx);
  });

  // ----- Authorization request (278) -----
  app.post<{ Params: { id: string } }>('/api/billing/authorizations/:id/request', async (request) => {
    const ctx = await member(request, 'authorization.edit');
    const body = z.object({ units: z.number().int().min(1).max(10000), startDate: date, endDate: date, serviceCode: z.string().regex(/^[A-Za-z0-9]\d{3}[A-Za-z0-9]$/).nullable().optional(), diagnosis: z.string().max(8).nullable().optional(), note: z.string().max(1000).nullable().optional() }).parse(request.body);
    return requestAuthorization(ctx, { authorizationId: params(request), ...body });
  });

  // ----- Bank deposits -----
  app.post('/api/billing/deposits/import', async (request, reply) => {
    const ctx = await member(request, 'billing.post');
    const body = z.object({ content: z.string().min(10).max(5_000_000), fileName: z.string().max(200).nullable().optional() }).parse(request.body);
    const lines = parseBankCsv(body.content);
    reply.code(201);
    const result = await importBankLines(ctx, lines, body.fileName ? `Bank file ${body.fileName}` : 'Bank file');
    return { ...result, read: lines.length };
  });
  app.post('/api/billing/deposits', async (request, reply) => {
    const ctx = await member(request, 'billing.post');
    const body = z.object({ date, amount: z.number().positive(), description: z.string().max(250).nullable().optional(), reference: z.string().max(80).nullable().optional() }).parse(request.body);
    reply.code(201);
    return importBankLines(ctx, [{ date: body.date, amount: body.amount, description: body.description ?? '', reference: body.reference ?? null, account: null }], 'Entered by hand');
  });
  app.post<{ Params: { id: string } }>('/api/billing/deposits/:id/match', async (request) => {
    const ctx = await member(request, 'billing.post');
    const body = z.object({ remittanceId: id.nullable().optional(), notPayer: z.boolean().optional() }).parse(request.body);
    return { deposit: await matchDeposit(ctx, params(request), body) };
  });
  app.post<{ Params: { id: string } }>('/api/billing/deposits/:id/unmatch', async (request) => {
    const ctx = await member(request, 'billing.post');
    return { deposit: await unmatchDeposit(ctx, params(request)) };
  });

  // ----- Batches and files out -----
  app.post('/api/billing/batches', async (request, reply) => {
    const ctx = await member(request, 'billing.submit');
    const body = z.object({ claimIds: z.array(id).min(1).max(500), transport: z.enum(['partner', 'download', 'stedi', 'sftp']).optional(), idempotencyKey: z.string().min(8).max(120).optional() }).parse(request.body);
    reply.code(201);
    const { file_content: _file, ...batch } = await claims.createBatch(ctx, body);
    return { batch };
  });

  app.get<{ Params: { id: string } }>('/api/billing/batches/:id', async (request) => {
    const ctx = await member(request, 'claim.view');
    const { file_content: content, ...batch } = await get(ctx, 'billing_batch', params(request));
    const named = await getRecord(ctx, 'billing_batch', batch.id);
    return { batch: { ...batch, _labels: named._labels }, ...(await batchClaims(ctx, batch.id)), can: await batchState(ctx, { ...batch, file_content: content } as RecordRow) };
  });

  /** Any file sent to or received from a payer, exactly as it was. */
  app.get<{ Params: { source: string; id: string } }>('/api/billing/payer-files/:source/:id', async (request, reply) => {
    const ctx = await member(request, 'claim.view');
    const f = await payerFile(ctx, z.enum(['batch', 'answer', 'status_out', 'status_in', 'eligibility_out', 'eligibility_in', 'eligibility_file']).parse(request.params.source), id.parse(request.params.id));
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', rows: (f.text.match(/NM1\*(IL|QC)\*/g) ?? []).length, object: f.object, recordId: request.params.id, recordLabel: f.number, summary: `Opened payer file ${f.name} (contains health information)`, ip: ctx.ip, userAgent: ctx.userAgent });
    return reply.header('Content-Type', 'text/plain; charset=utf-8').header('Content-Disposition', `attachment; filename="${f.name.replace(/[^\w.-]/g, '_')}"`).header('X-File-SHA256', String(f.sha256 ?? '')).send(f.text);
  });

  app.get<{ Params: { id: string } }>('/api/billing/batches/:id/file', async (request, reply) => {
    const ctx = await member(request, 'billing.submit');
    const batch = await get(ctx, 'billing_batch', params(request));
    wholeFile(ctx); if (!batch.file_content) throw badRequest('This batch has no file.');
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', rows: Number(batch.claim_count ?? 0), object: 'billing_batch', recordId: batch.id, recordLabel: String(batch.number), summary: `Downloaded claim file ${batch.file_name} (${count(batch.claim_count, 'claim')}; contains health information)`, ip: ctx.ip, userAgent: ctx.userAgent });
    return reply.header('Content-Type', 'text/plain; charset=utf-8').header('Content-Disposition', `attachment; filename="${batch.file_name}"`).header('X-File-SHA256', String(batch.file_sha256)).send(batch.file_content);
  });

  app.post<{ Params: { id: string } }>('/api/billing/batches/:id/transmit', async (request) => {
    const ctx = await member(request, 'billing.submit');
    const body = z.object({ reference: z.string().max(120).optional() }).parse(request.body ?? {});
    const { batch, results } = await claims.transmitBatch(ctx, params(request), body);
    const { file_content: _file, ...rest } = batch;
    return { batch: rest, results };
  });

  app.get<{ Params: { id: string } }>('/api/billing/submissions/:id/file', async (request, reply) => {
    const ctx = await member(request, 'billing.submit');
    const s = await get(ctx, 'claim_submission', params(request));
    if (!s.file_content) throw badRequest('Nothing was stored for this submission.');
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', object: 'claim_submission', recordId: s.id, recordLabel: String(s.number), summary: `Downloaded ${s.file_name} (contains health information)`, ip: ctx.ip, userAgent: ctx.userAgent });
    return reply.header('Content-Type', String(s.file_name).endsWith('.json') ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8').header('Content-Disposition', `attachment; filename="${s.file_name}"`).header('X-File-SHA256', String(s.file_sha256)).send(s.file_content);
  });

  // ----- Files in -----
  const ediBody = z.object({ content: z.string().min(20).max(15_000_000), fileName: z.string().max(200).nullable().optional(), payerId: id.nullable().optional(), post: z.boolean().optional() });

  /** Reads a 999, 277CA or 835 and shows what it says. Nothing is stored or changed. */
  app.post('/api/billing/edi/parse', async (request) => {
    await member(request, 'billing.post');
    const body = ediBody.parse(request.body);
    try {
      const kind = detectKind(body.content);
      return { kind, parsed: kind === '999' ? parse999(body.content).map((a) => ({ ...a, sets: a.sets.map((s) => ({ ...s, message: [...s.reasons, ...s.errors.map(describe999Error)].join(' ') })) })) : kind === '277ca' || kind === '277' ? parse277CA(body.content) : kind === 'ta1' ? parseTa1(body.content) : parse835(body.content) };
    } catch (error) { throw badRequest((error as Error).message); }
  });

  app.post('/api/billing/edi/import', async (request, reply) => {
    const ctx = await member(request, 'billing.post');
    const body = ediBody.parse(request.body);
    const { file, kind, summary } = await importEdi(ctx, body.content, body);
    const { content: _content, ...rest } = file;
    reply.code(201);
    return { file: rest, kind, summary };
  });

  // ----- Remittances and posting -----
  app.post('/api/billing/remittances', async (request, reply) => {
    const ctx = await member(request, 'billing.post');
    const body = z.object({
      payerId: id, paymentDate: date, paymentReference: z.string().max(80).nullable().optional(), paymentMethod: z.string().max(40).nullable().optional(), totalPaid: z.number(), notes: z.string().max(2000).nullable().optional(), post: z.boolean().optional(), batchItemId: id.optional(),
      lines: z.array(z.object({ claimId: id, serviceLineId: id.nullable().optional(), paid: z.number(), allowed: z.number().nullable().optional(), adjustments: z.array(adjustment).max(20).optional(), remarkCodes: z.array(z.string().max(6)).max(10).optional(), payerClaimNumber: z.string().max(50).nullable().optional(), denied: z.boolean().optional(), reversal: z.boolean().optional(), difference: z.enum(['pending', 'underpayment', 'posting_error']).nullable().optional(), comment: z.string().trim().max(500).nullable().optional() })).min(1).max(500),
    }).parse(request.body);
    // A payer's check is found again by its number, at the bank and in the deposit: a check without one is not entered.
    if (body.paymentMethod === 'check' && !body.batchItemId && !body.paymentReference?.trim()) throw fieldError('reference', 'Check number is required.');
    reply.code(201);
    // A check in a payment batch: its claims are saved now and posted with the batch.
    if (!body.batchItemId) return posting.createManualRemittance(ctx, body);
    const saved = await posting.createManualRemittance(ctx, { ...body, post: false });
    await attachToBatch(ctx, body.batchItemId, saved.remittance);
    return saved;
  });

  app.get<{ Params: { id: string } }>('/api/billing/remittances/:id', async (request) => {
    const ctx = await member(request, 'remittance.view');
    const { raw_835: _raw, ...remittance } = await get(ctx, 'remittance', params(request));
    const every = await rows(ctx, 'remittance_line', 't.remittance_id = $2', [remittance.id], 'order by t.created_at asc'); const open = await mineOf(ctx, 'remittance_line', every.map((l) => String(l.id))); const all = every.filter((l) => open.has(String(l.id)));
    const describe = (l: Row) => ({ ...l, adjustments: ((l.adjustments ?? []) as Row[]).map((a) => ({ ...a, meaning: ref.carcText(String(a.reason)), groupMeaning: ref.groupCodes[String(a.group)] ?? null })), remarks: String(l.remark_codes ?? '').split(/\s+/).filter(Boolean).map((code) => ({ code, meaning: ref.rarcText(code) })), claimStatusMeaning: ref.CLP_STATUS[String(l.claim_status_code)] ?? null });
    return { remittance, hasFile: Boolean(_raw), hidden: every.length - all.length, lines: all.filter((l) => l.claim_id && l.service_line_id).map(describe), unmatched: all.filter((l) => !l.claim_id || !l.service_line_id).map(describe), proposals: await posting.proposals(ctx, remittance, all), auto_post: posting.postsByItself(ctx, remittance.payer_id), ledger: await rows(ctx, 'billing_transaction', 't.remittance_id = $2 and t.claim_id is null', [remittance.id]) };
  });

  app.post<{ Params: { id: string } }>('/api/billing/remittances/:id/post', async (request) => {
    const ctx = await member(request, 'billing.post');
    const body = z.object({ postingDate: date.optional(), lineIds: z.array(id).optional() }).parse(request.body ?? {});
    return posting.postRemittance(ctx, params(request), body);
  });

  app.post<{ Params: { id: string } }>('/api/billing/remittances/:id/deposit', async (request) => {
    const ctx = await member(request, 'billing.post');
    const body = z.object({ date, amount: z.number(), reference: z.string().max(80).nullable().optional() }).parse(request.body);
    return { remittance: await posting.recordDeposit(ctx, params(request), body) };
  });

  app.post<{ Params: { id: string } }>('/api/billing/remittance-lines/:id/match', async (request) => {
    const ctx = await member(request, 'billing.post');
    const body = z.object({ claimId: id, serviceLineId: id }).parse(request.body);
    return { line: await posting.matchRemittanceLine(ctx, params(request), body.claimId, body.serviceLineId) };
  });

  app.post<{ Params: { id: string } }>('/api/billing/remittance-lines/:id/reverse', async (request) => {
    const ctx = await member(request, 'billing.post');
    return { line: await posting.reverseRemittanceLine(ctx, params(request), z.object({ reason }).parse(request.body).reason) };
  });

  // ----- Write-offs -----
  app.post('/api/billing/write-offs', async (request, reply) => {
    const ctx = await member(request, 'billing.request_write_off');
    const body = z.object({ claimId: id.optional(), serviceLineId: id.optional(), openingId: id.optional(), amount: z.number().positive().optional(), reason: z.string().min(2).max(120), notes: z.string().max(1000).nullable().optional() }).refine((b) => b.claimId || b.serviceLineId || b.openingId, 'Choose a claim or a charge.').parse(request.body);
    reply.code(201);
    return { requests: await posting.requestWriteOff(ctx, body), message: 'Sent for approval. The balance changes when someone with write-off rights approves it.' };
  });

  app.get('/api/billing/write-offs/pending', async (request) => {
    const ctx = await member(request);
    anyOf(ctx, 'billing.write_off', 'billing.request_write_off', 'billing.post');
    const p: unknown[] = []; const own = mine(ctx, 'member', 't.member_id', p, 1);
    const list = await rows(ctx, 'billing_transaction', `t.type in ('write_off', 'refund') and t.status = 'pending_approval' and (t.member_id is null or ${own})`, p, 'order by t.created_at asc');
    const names = new Map((await query<{ id: string; claim_number: string | null; member_name: string | null }>(`select t.id, c.number as claim_number, nullif(concat_ws(', ', m.last_name, m.first_name), '') as member_name from o_billing_transaction t left join o_claim c on c.id = t.claim_id and c.agency_id = t.agency_id left join o_member m on m.id = t.member_id and m.agency_id = t.agency_id where t.agency_id = $1 and t.id = any($2::uuid[])`, [ctx.agency.id, list.map((r) => r.id)])).map((r) => [r.id, r]));
    return { requests: list.map((r) => ({ ...r, claim_number: names.get(r.id)?.claim_number ?? null, member_name: names.get(r.id)?.member_name ?? null })), canApprove: ctx.can('billing.write_off'), twoPeople: twoPeopleRequired(ctx) };
  });

  app.post<{ Params: { id: string } }>('/api/billing/write-offs/:id/approve', async (request) => {
    const ctx = await member(request, 'billing.write_off');
    return { entry: await posting.decideWriteOff(ctx, params(request), true, z.object({ note: z.string().max(500).optional() }).parse(request.body ?? {}).note) };
  });

  app.post<{ Params: { id: string } }>('/api/billing/write-offs/:id/reject', async (request) => {
    const ctx = await member(request, 'billing.write_off');
    return { entry: await posting.decideWriteOff(ctx, params(request), false, z.object({ note: reason }).parse(request.body).note) };
  });

  // ----- Member balance and statement -----
  app.get<{ Params: { id: string } }>('/api/billing/members/:id/balance', async (request) => {
    const ctx = await member(request, 'service_line.view');
    const a = await mb.memberAccount(ctx, params(request));
    return { memberId: a.member.id, member_billing: a.settings.on, balance: a.balance, owed: a.owes, unapplied: a.unapplied_credit, not_billable: a.not_billable.reduce((n, l) => n + l.amount, 0), payer: ctx.can('rate.view') ? await payerFigures(ctx, params(request)) : null };
  });

  app.get<{ Params: { id: string } }>('/api/billing/members/:id/ledger', async (request) => {
    const ctx = await member(request, 'billing_transaction.view');
    return posting.memberLedger(ctx, params(request));
  });

  app.get<{ Params: { id: string } }>('/api/billing/members/:id/statement', async (request) => {
    const ctx = await member(request, 'service_line.view');
    return mb.memberAccount(ctx, params(request));
  });

  // ----- Reports -----
  // ----- Working a denial to an outcome -----
  const stepKind = z.enum(['dispute', 'appeal', 'reconsideration']);
  app.get<{ Params: { id: string } }>('/api/billing/follow-up/:id/work', async (request) => denials.view(await member(request, 'work_item.view'), params(request)));
  app.post<{ Params: { id: string } }>('/api/billing/follow-up/:id/steps', async (request, reply) => {
    const ctx = await member(request, 'work_item.edit');
    const body = z.object({ kind: stepKind, level: z.number().int().min(1).max(5).optional(), sentOn: date, method: z.string().trim().max(80).nullable().optional(), reference: z.string().trim().max(80).nullable().optional(), note: z.string().trim().max(1000).nullable().optional(), letter: z.string().trim().max(30_000).nullable().optional() }).parse(request.body);
    reply.code(201);
    return denials.recordStep(ctx, params(request), body);
  });
  app.post<{ Params: { id: string } }>('/api/billing/follow-up/steps/:id/acknowledged', async (request) => ({ step: await denials.recordAcknowledgment(await member(request, 'work_item.edit'), params(request), z.object({ on: date }).parse(request.body).on) }));
  app.post<{ Params: { id: string } }>('/api/billing/follow-up/steps/:id/decision', async (request) => {
    const ctx = await member(request, 'work_item.edit');
    return denials.recordDecision(ctx, params(request), z.object({ decision: z.enum(['overturned_full', 'overturned_part', 'upheld', 'withdrawn']), on: date, amount: z.number().min(0).max(10_000_000).nullable().optional(), note: z.string().trim().max(1000).nullable().optional() }).parse(request.body));
  });
  app.post<{ Params: { id: string } }>('/api/billing/follow-up/:id/close', async (request) => {
    const ctx = await member(request, 'work_item.edit');
    const body = z.object({ outcome: z.enum(['paid', 'partially_paid', 'upheld_written_off', 'withdrawn', 'accepted', 'answered', 'returned']), cause: z.string().max(40).nullable().optional(), reason: z.string().trim().max(500).nullable().optional(), note: z.string().trim().max(1000).nullable().optional() }).parse(request.body);
    return { item: await denials.close(ctx, params(request), { ...body, cause: body.cause ? await posting.safePick(ctx, 'denial_close_cause', body.cause) : null }) };
  });
  app.post<{ Params: { id: string } }>('/api/billing/follow-up/:id/reopen', async (request) => ({ item: await denials.reopen(await member(request, 'work_item.edit'), params(request), z.object({ reason }).parse(request.body).reason) }));
  app.post<{ Params: { id: string } }>('/api/billing/follow-up/:id/amendment', async (request, reply) => {
    const ctx = await member(request, 'work_item.edit');
    reply.code(201);
    return denials.askForAmendment(ctx, params(request), z.object({ what: z.string().trim().min(10, 'Enter what needs to change.').max(1000) }).parse(request.body).what);
  });
  app.post<{ Params: { id: string } }>('/api/billing/write-offs/:id/reverse', async (request) => ({ entry: await posting.reverseWriteOff(await member(request, 'billing.write_off'), params(request), z.object({ reason }).parse(request.body).reason) }));

  // ----- Overpayment: what the notice contains, its approval, and the return -----
  app.get('/api/billing/overpayments/notice-items', async (request) => { await member(request); return { items: denials.NOTICE_ITEMS }; });
  app.post<{ Params: { id: string } }>('/api/billing/overpayments/:id/notice', async (request) => ({ case: await denials.saveNoticeChecklist(await member(request, 'overpayment_case.edit'), params(request), z.object({ checked: z.array(z.string().max(40)).max(20) }).parse(request.body).checked) }));
  app.post<{ Params: { id: string } }>('/api/billing/overpayments/:id/notice/approve', async (request) => {
    const ctx = await member(request);
    anyOf(ctx, 'setup.agency', 'billing.write_off');
    return { case: await denials.approveNotice(ctx, params(request)) };
  });
  app.post<{ Params: { id: string } }>('/api/billing/overpayments/:id/return', async (request) => {
    const ctx = await member(request, 'billing.post');
    return { case: await denials.recordReturn(ctx, params(request), z.object({ method: z.string().trim().min(2).max(120), on: date, proof: z.string().trim().min(2, 'Enter where the proof of return is: a check number, confirmation number, or document name.').max(250) }).parse(request.body)) };
  });

  const report = async (request: FastifyRequest) => member(request, 'reports.view', 'claim.view');

  app.get('/api/billing/work-queues', async (request) => {
    const ctx = await member(request);
    anyOf(ctx, 'claim.view', 'service_line.view');
    const found = await reports.workQueues(ctx); if (ctx.can('rate.view')) return found;
    // Without the right to see rates: how many, never how much.
    return { ...found, atStake: null, queues: found.queues.map((x) => ({ ...x, amount: null, children: x.children?.map((k) => ({ ...k, amount: null })) })) };
  });
  // Lists that are worked out and not records of one type, as a file.
  app.post<{ Params: { list: string } }>('/api/billing/lists/:list/file', async (request, reply) => {
    const file = await listFile(await member(request, 'data.export'), z.enum(Object.keys(LIST_FILES) as [string, ...string[]]).parse(request.params.list), request.body);
    return reply.header('content-type', file.contentType).header('content-disposition', `attachment; filename="${file.fileName}"`).send(file.buffer);
  });
  app.post<{ Params: { period: string } }>('/api/billing/months/:period/file', async (request, reply) => {
    const file = await monthFile(await member(request, 'reports.view', 'data.export', 'service_line.export'), request.params.period, request.body);
    return reply.header('content-type', file.contentType).header('content-disposition', `attachment; filename="${file.fileName}"`).send(file.buffer);
  });
}
