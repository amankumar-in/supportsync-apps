// What a member sees about money in the member portal (BILL-253): what they owe, their statements and receipts, and a
// way to pay. Shown only where member billing is on. A member never sees a payer's rate, what a plan paid, or any
// charge for a Medi-Cal service; a helper sees this page only when their access includes bills and payments.
import { query } from '../../db/client.js';
import { badRequest, logFailure, notFound } from '../../lib/errors.js';
import type { Ctx } from '../../lib/context.js';
import { assertAllowed, episodeRules, type View } from '../portal/service.js';
import { ctxForUser } from '../reports/store.js';
import { systemCtxFor } from '../workflow/store.js';
import { memberAccount, memberBillingSettings, whyNotMemberBillable } from './member-billing.js';
import { OPENING_FOR_MEMBER } from './opening-balances.js';
import { memberServiceNames } from './member-names.js';
import { receiptPdf, superbillPdf, websiteStatementPdf, type Paper } from './member-papers.js';
import { addMethod, createPlan, endPlan, memberPaymentSetup, planConsentText, planCourse, processorFor, startPayment, type Frequency } from './processor.js';
import { superbill, type StatementContent } from './statements.js';
import { isoDate, n, rows, today } from './store.js';

/** Staff context to read with: the system, given the right to see accounts and nothing else. */
async function reader(view: View): Promise<Ctx> {
  // Read fresh, not from the one-minute agency cache: switching member billing off must hide this page at once.
  const [agency] = await query<Parameters<typeof systemCtxFor>[0]>(`select * from agency where id = $1`, [view.agency.id]);
  if (!agency) throw notFound('Agency');
  return { ...systemCtxFor(agency), can: (p: string) => p === 'service_line.view' } as Ctx;
}

/** Which charges this person may see by Episode, and never one that names a restricted diagnosis. A statement, a receipt, a credit or a payment cannot be split, so a helper who is
 *  closed out of any charge gets the visible charges only, and nothing says that something was left out. */
async function byEpisode(view: View) {
  if (view.self) return { open: () => true, partial: false };
  const lines = await query<{ id: string; episode_id: string | null; restricted: boolean }>(`select id, episode_id, coalesce(cardinality(restricted_diagnoses), 0) > 0 or exists (select 1 from billing_origin b where b.line_id = o_service_line.id) as restricted from o_service_line where agency_id = $1 and member_id = $2 and deleted_at is null`, [view.agency.id, view.member.id]);
  const rules = await episodeRules(view);
  const closed = new Set(lines.filter((l) => l.restricted || !rules.see('billing', l.episode_id)).map((l) => l.id));
  return { open: (id: string) => !closed.has(id), partial: closed.size > 0 };
}

/** Whether the website shows Bills to this member at all (PORT-205): billing is on, and a Medi-Cal member, who is never billed for a
 *  covered service, has something there only if an older balance or statement exists. */
export async function memberSeesBills(view: View): Promise<boolean> {
  const ctx = await reader(view);
  if (!memberBillingSettings(ctx).on) return false;
  const why = await whyNotMemberBillable(ctx, { memberId: view.member.id, date: view.today });
  if (why?.code !== 'medi_cal') return true;
  if ((await memberAccount(ctx, view.member.id)).owes > 0.005) return true;
  return (await rows(ctx, 'member_statement', `t.member_id = $2 and t.status = 'sent'`, [view.member.id], 'limit 1')).length > 0;
}

export async function portalBilling(view: View) {
  const ctx = await reader(view);
  if (!memberBillingSettings(ctx).on) return { available: false as const };
  await assertAllowed(view, { scope: 'billing' }, 'bills and payments');
  const account = await memberAccount(ctx, view.member.id);
  const called = await memberServiceNames(ctx, account.lines.length ? await rows(ctx, 'service_line', 't.id = any($2::uuid[])', [account.lines.map((l) => l.id)]) : []);
  const statements = await rows(ctx, 'member_statement', `t.member_id = $2 and t.status = 'sent' and t.deliveries @> '[{"how":"portal"}]'::jsonb`, [view.member.id], 'order by t.statement_date desc limit 24');
  const receipts = await rows(ctx, 'member_receipt', `t.member_id = $2 and t.status <> 'voided'`, [view.member.id], 'order by t.received_on desc limit 24');
  // Nothing at all for a member who was never billed: the page then says so in one line.
  const { open, partial } = await byEpisode(view);
  const lines = account.lines.filter((l) => l.owes > 0.005 && (l.opening ? !partial : open(l.id)));
  const owes = partial ? Math.round(lines.reduce((sum, l) => sum + l.owes, 0) * 100) / 100 : account.owes;
  return {
    available: true as const, owes, credit: partial ? 0 : account.unapplied_credit, balance: partial ? owes : Math.max(0, account.balance),
    // The agency's own words on how to pay stand beside the amount, not only on a statement.
    payment_options: memberBillingSettings(ctx).paymentOptions?.trim() || null,
    charges: lines.map((l) => ({ id: l.id, date: l.service_date, what: l.opening ? OPENING_FOR_MEMBER[view.lang === 'es' ? 'es' : 'en'] : called(l.id, view.lang), you_owe: l.owes })),
    statements: (partial ? [] : statements).map((s) => ({ id: s.id, number: s.number, date: isoDate(s.statement_date), amount_due: Math.max(0, n(s.balance)) })),
    receipts: (partial ? [] : receipts).map((r) => ({ id: r.id, number: r.number, date: isoDate(r.received_on), amount: n(r.amount), how: r.method })),
    can_pay: !partial && processorFor(ctx).connected && account.balance > 0.005, /** Whether a payment company is connected at all. */ online: processorFor(ctx).connected, test: processorFor(ctx).test,
    /** Services the member paid for themselves: an itemized superbill can be saved for these dates. */
    superbill: !partial && account.lines.some((l) => l.self_pay && l.paid_by_member > 0.005), plan: !partial && (memberBillingSettings(ctx).memberPlans || (await rows(ctx, 'payment_plan', `t.member_id = $2 and t.status in ('active', 'paused')`, [view.member.id], 'limit 1')).length > 0),
  };
}

/** One statement, as it was sent. The plan's amounts are folded into one figure; no rate is shown. */
export async function portalStatement(view: View, id: string) {
  const ctx = await reader(view);
  if (!memberBillingSettings(ctx).on) throw notFound('That statement');
  await assertAllowed(view, { scope: 'billing' }, 'bills and payments');
  const [s] = await rows(ctx, 'member_statement', `t.id = $2 and t.member_id = $3 and t.status = 'sent' and t.deliveries @> '[{"how":"portal"}]'::jsonb`, [id, view.member.id]);
  if (!s || (await byEpisode(view)).partial) throw notFound('That statement');
  const c = s.content as StatementContent;
  return {
    number: s.number, date: c.statement_date, agency: c.agency, message: c.message, payment_options: c.payment_options, amount_due: Math.max(0, c.balance), credit: c.credit,
    charges: c.charges.map((l) => ({ date: l.service_date, what: (view.lang === 'es' && l.description_es) || l.description, you_paid: l.you_paid, you_owe: l.you_owe })), payments: c.payments,
  };
}

/** Bills of this person, or nothing at all: a receipt, a file and a plan cannot be split by case, so a helper who is closed out of one case gets none of them. */
async function whole(view: View): Promise<Ctx> {
  const ctx = await reader(view); if (!memberBillingSettings(ctx).on) throw notFound('That page');
  await assertAllowed(view, { scope: 'billing' }, 'bills and payments'); if ((await byEpisode(view)).partial) throw notFound('That page'); return ctx;
}
export async function portalReceiptPdf(view: View, id: string): Promise<Paper> {
  const ctx = await whole(view); const [r] = await rows(ctx, 'member_receipt', `t.id = $2 and t.member_id = $3 and t.status <> 'voided'`, [id, view.member.id]); if (!r) throw notFound('That receipt'); return receiptPdf(ctx, r, view.lang);
}
export async function portalStatementPdf(view: View, id: string): Promise<Paper> { const s = await portalStatement(view, id); return websiteStatementPdf(await reader(view), s, `${view.member.first_name} ${view.member.last_name}`, String(view.member.id)); }
/** Itemized, with codes and diagnoses, for the member's own insurer: the self-pay services of the dates they choose, at most two years at once. */
export async function portalSuperbill(view: View, dates: { from: string; to: string }): Promise<Paper> {
  const ctx = await whole(view); if (dates.to > today(ctx) || dates.from > dates.to || Date.parse(dates.to) - Date.parse(dates.from) > 731 * 86_400_000) throw badRequest(view.lang === 'es' ? 'Elija fechas de hasta dos años, sin fechas futuras.' : 'Choose dates up to two years apart, none in the future.');
  const b = await superbill(ctx, view.member.id, dates); if (!b.services.length) throw badRequest(view.lang === 'es' ? 'No hay servicios pagados por usted en esas fechas.' : 'There are no services you paid for in those dates.'); return superbillPdf(ctx, b);
}

/** A person of the agency who posts payments, so that what the member starts has an owner on the staff side. */
async function posterFor(view: View): Promise<Ctx> {
  const [poster] = await query<{ user_id: string }>(`select m.user_id from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' and (held_permissions(m.agency_id, m.user_id) @> array['billing.post']::text[] or held_permissions(m.agency_id, m.user_id) @> array['*']::text[]) order by m.created_at limit 1`, [view.agency.id]);
  const ctx = poster ? await ctxForUser(view.agency.id, poster.user_id) : null;
  if (!ctx) throw badRequest(view.lang === 'es' ? 'El pago en línea no está disponible ahora. Llame a la oficina.' : 'Online payment is not available right now. Please call the office.'); return { ...ctx, from: view.self ? 'Member (member website)' : 'Helper (member website)' };
}
const who = (view: View) => (view.self ? 'By the member on the member website' : `By ${view.actorName}, who helps the member, on the member website`);

/** The plan that runs, the cards on file and the agency's limits (PORT-208). The words the member agrees to exist in English only until a named translator has done them. */
export async function portalPlan(view: View) {
  const ctx = await whole(view); const setup = await memberPaymentSetup(ctx, view.member.id); const account = await memberAccount(ctx, view.member.id); const s = memberBillingSettings(ctx);
  const plan = setup.plans.find((p) => p.status === 'active' || p.status === 'paused');
  return {
    can_start: s.memberPlans && setup.processor.connected && !plan && account.balance > 0.005 && account.balance >= s.planMinTotal, balance: Math.max(0, account.balance), limits: setup.limits, test: setup.processor.test, consent_lang: 'en' as const, card_consent: setup.consent.card,
    cards: setup.methods.filter((m) => m.status === 'active').map((m) => ({ id: m.id, label: m.label })),
    plan: plan ? { id: plan.id, number: plan.number, total: plan.total, paid: plan.paid, installment: plan.installment, frequency: plan.frequency, next_due: plan.retry_on ?? plan.next_due, status: plan.status, card: setup.methods.find((m) => m.id === plan.method_id)?.label ?? null, consent_text: plan.consent_text } : null,
  };
}
interface PlanAsk { installment: number; frequency: Frequency; start_date: string }
/** What a plan over the whole balance would look like, with the words to agree to. Saves nothing. */
export async function portalPlanCheck(view: View, ask: PlanAsk) {
  const ctx = await whole(view); const total = Math.max(0, (await memberAccount(ctx, view.member.id)).balance); if (!(total > 0)) throw badRequest(view.lang === 'es' ? 'No debe nada.' : 'You owe nothing.');
  const installment = Math.min(ask.installment, total); return { total, ...planCourse({ total, installment, frequency: ask.frequency, startDate: ask.start_date }), consent_text: planConsentText(ctx, installment, ask.frequency, total, ask.start_date), consent_lang: 'en' as const };
}
/** Keeps a card for a plan. With the test processor a test card is made up; a real one is typed on the processor's own page. */
export async function portalAddCard(view: View, consented: boolean) { const read = await whole(view); if (!memberBillingSettings(read).memberPlans) throw notFound('That page'); const m = await addMethod(await posterFor(view), { memberId: view.member.id, consented, consentHow: who(view) }); return { id: m.id, label: m.label }; }
export async function portalStartPlan(view: View, ask: PlanAsk & { method_id: string; consented: boolean }) {
  const read = await whole(view); if (!memberBillingSettings(read).memberPlans) throw notFound('That page'); const total = Math.max(0, (await memberAccount(read, view.member.id)).balance);
  const plan = await createPlan(await posterFor(view), { memberId: view.member.id, methodId: ask.method_id, total, installment: Math.min(ask.installment, total), frequency: ask.frequency, startDate: ask.start_date, consented: ask.consented, consentHow: who(view), online: true }); return { id: plan.id, number: plan.number };
}
/** The member can stop at any time, also when the agency no longer offers plans on the website. Billing is told. */
export async function portalStopPlan(view: View, id: string) {
  const ctx = await whole(view); const [p] = await rows(ctx, 'payment_plan', 't.id = $2 and t.member_id = $3', [id, view.member.id]); if (!p) throw notFound('That plan');
  await endPlan(await posterFor(view), id, `Stopped. ${who(view)}.`); const { notify } = await import('../messaging/notify.js');
  if (p.recorded_by) await notify(view.agency.id, String(p.recorded_by), { title: `Payment plan ${p.number} was stopped`, body: 'It was stopped on the member website. Nothing more is taken from the card.', link: `/billing/member-accounts/${view.member.id}` }).catch(logFailure('Notice of a stopped payment plan'));
  return { ok: true };
}

/** Starts a payment from the portal. The member is sent to the processor's page; nothing is posted until it answers. */
export async function portalPay(view: View, amount: number) {
  const read = await reader(view);
  if (!memberBillingSettings(read).on) throw badRequest('Online payment is not available.');
  await assertAllowed(view, { scope: 'billing' }, 'bills and payments');
  if ((await byEpisode(view)).partial) throw badRequest(view.lang === 'es' ? 'Llame a la oficina para pagar.' : 'Call the office to pay.');
  const account = await memberAccount(read, view.member.id);
  if (!(amount > 0) || amount > account.balance + 0.005) throw badRequest(`You can pay up to $${Math.max(0, account.balance).toFixed(2)}.`);
  const { url, test } = await startPayment(await posterFor(view), { memberId: view.member.id, amount, source: 'portal' });
  return { url, test };
}
