// Card and bank payments (BILL-245, BILL-246, BILL-250, BILL-251).
//
// SupportSync never sees a card or bank account number. A payment happens on the processor's own page; what comes back
// is the processor's reference and a label ("Visa ending 4242"), and a card kept on file is the processor's token.
// No processor is connected in this build: connecting one needs the agency's own merchant account and agreement.
// Until then an administrator can switch on the TEST processor, which moves no money and says so on every screen, so the
// whole flow (link, result, posting, refund, automatic payments) can be tried end to end.
import { moduleOn } from '../platform-console/holdings.js';
import { mine } from './access.js';
import { randomBytes } from 'node:crypto';
import { query } from '../../db/client.js';
import { enterAgency, inAgency } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden, notFound, ifMissing } from '../../lib/errors.js';
import type { RecordRow } from '../../platform/types.js';
import { ctxForUser } from '../reports/store.js';
import { publicBaseUrl } from '../scheduling/access.js';
import { notSent, sendToPerson } from '../messaging/send.js';
import { createReceipt, memberAccount, memberBillingSettings, whyNotMemberBillable } from './member-billing.js';
import { assertPeriodOpen, recomputeLine } from './posting.js';
import { recomputeClaim } from './claims.js';
import { create, find, get, isoDate, n, round2, rows, today, twoPeopleRequired, update, type Row } from './store.js';

export interface ChargeResult { ok: boolean; reference: string; label?: string; reason?: string }
export interface ProcessorAdapter {
  name: string; connected: boolean; test: boolean;
  status(): { connected: boolean; test: boolean; label: string; detail: string };
  /** A page on the processor where the member pays. `token` is ours and comes back with the result. */
  checkoutUrl(input: { token: string; amount: number; agencyName: string }): Promise<{ url: string; reference: string }>;
  /** Charges a card kept on file. */
  chargeToken(input: { token: string; amount: number; idempotencyKey: string }): Promise<ChargeResult>;
  refund(input: { reference: string; amount: number; idempotencyKey: string }): Promise<ChargeResult>;
}

export const notConnectedProcessor: ProcessorAdapter = {
  name: 'none', connected: false, test: false,
  status: () => ({ connected: false, test: false, label: 'Not connected', detail: 'No card processor is connected. Cash, checks and money orders can be taken. Card and bank payments need the agency’s own merchant account with a processor.' }),
  checkoutUrl: async () => { throw badRequest('No card processor is connected.'); },
  chargeToken: async () => ({ ok: false, reference: '', reason: 'No card processor is connected.' }),
  refund: async () => ({ ok: false, reference: '', reason: 'No card processor is connected.' }),
};

/** The test processor. It moves no money. A token that contains "decline" is refused, so a failed payment can be tried. */
export const testProcessor: ProcessorAdapter = {
  name: 'test', connected: true, test: true,
  status: () => ({ connected: true, test: true, label: 'Test processor', detail: 'Test mode: no money moves and no card is asked for. Use it to try the payment screens. Switch it off before taking real payments.' }),
  checkoutUrl: async ({ token }) => ({ url: `${publicBaseUrl()}/pay/${token}`, reference: `test_${token.slice(0, 12)}` }),
  chargeToken: async ({ token, idempotencyKey }) => (token.includes('decline') ? { ok: false, reference: `test_ch_${idempotencyKey.slice(0, 16)}`, reason: 'The card was declined (test).' } : { ok: true, reference: `test_ch_${idempotencyKey.slice(0, 16)}`, label: 'Test card ending 4242' }),
  refund: async ({ idempotencyKey }) => ({ ok: true, reference: `test_rf_${idempotencyKey.slice(0, 16)}` }),
};

let real: ProcessorAdapter | null = null;
/** Where a real processor is plugged in once the agency has one. */
export const setProcessorAdapter = (adapter: ProcessorAdapter | null) => { real = adapter; };
export const processorFor = (ctx: Ctx): ProcessorAdapter => real ?? ((memberBillingSettings(ctx) as { processor?: string }).processor === 'test' ? testProcessor : notConnectedProcessor);

const canTake = (ctx: Ctx) => ctx.can('billing.post');
const canSee = (ctx: Ctx) => ctx.can('billing.post') || ctx.can('service_line.view');
const LINK_DAYS = 7;

async function assertCanPay(ctx: Ctx, memberId: string, amount: number): Promise<{ owes: number }> {
  if (!memberBillingSettings(ctx).on) throw badRequest('Member billing is off for this agency.');
  if (!(amount > 0)) throw badRequest('Enter the amount.');
  const account = await memberAccount(ctx, memberId);
  // Money beyond what is owed would be held as credit, which a Medi-Cal member can never have.
  if (amount > account.owes + 0.005) { const why = await whyNotMemberBillable(ctx, { memberId, date: today(ctx), financialClass: 'self_pay' }); if (why?.code === 'medi_cal') throw badRequest(`${why.message} A payment can only go to a charge the member may be billed for.`); }
  return { owes: account.owes };
}

/** Starts a payment on the processor's page and returns the link. Nothing is posted until the processor says it was paid. */
export async function startPayment(ctx: Ctx, input: { memberId: string; amount: number; source: 'check_in' | 'phone' | 'text_link' | 'portal' | 'staff' }): Promise<{ transaction: RecordRow; url: string; test: boolean }> {
  if (input.source !== 'portal' && !canTake(ctx)) throw forbidden('Your role does not allow you to take payments.');
  const adapter = processorFor(ctx);
  if (!adapter.connected) throw badRequest(adapter.status().detail);
  const { owes } = await assertCanPay(ctx, input.memberId, input.amount);
  const token = randomBytes(24).toString('base64url');
  const { url, reference } = await adapter.checkoutUrl({ token, amount: round2(input.amount), agencyName: ctx.agency.name });
  const transaction = await create(ctx, 'processor_transaction', {
    member_id: input.memberId, started_at: now().toISOString(), status: 'pending', source: input.source, amount_due: owes, amount: round2(input.amount), posted_amount: 0, processor: adapter.name, processor_reference: reference,
    link_token: token, link_expires_at: new Date(now().getTime() + LINK_DAYS * 86_400_000).toISOString(), started_by: ctx.user.id, refunded_amount: 0,
  });
  return { transaction, url, test: adapter.test };
}

/** Texts the member a link to pay. The text says nothing about health: the agency, an amount and the link. */
export async function textPayLink(ctx: Ctx, memberId: string, amount?: number | null): Promise<{ transaction: RecordRow; url: string; /** Why it goes later, for example quiet hours. */ waits: string | null }> {
  const account = await memberAccount(ctx, memberId);
  const pay = amount ?? account.balance;
  if (!(pay > 0)) throw badRequest('The member owes nothing.');
  const text = (link: string, ask: boolean, about?: string) => sendToPerson({ agencyId: ctx.agency.id, userId: ctx.user.id, to: { memberId }, channel: 'sms', use: 'pay_link', ask, ...(about ? { about: { object: 'processor_transaction', id: about } } : {}),
    words: { en: `You can pay $${pay.toFixed(2)} securely here: ${link} The link works for ${LINK_DAYS} days. Questions? Call us.`, es: `Puede pagar $${pay.toFixed(2)} de forma segura aquí: ${link} El enlace funciona por ${LINK_DAYS} días. ¿Preguntas? Llámenos.` } });
  // Asked first, so that no payment page is opened for a text that may not go.
  const may = await text('https://example.com/pay', true); if (!may.sent) throw badRequest(notSent(may));
  const { transaction, url } = await startPayment(ctx, { memberId, amount: pay, source: 'text_link' });
  const answer = await text(url, false, transaction.id); if (!answer.sent) { await update(ctx, 'processor_transaction', transaction.id, { status: 'failed', failure_reason: notSent(answer).slice(0, 250) }); throw badRequest(notSent(answer)); }
  return { transaction, url, waits: answer.waits };
}

/** What the payment page may show: the agency, the amount and whether it is still payable. Never a name or a service. */
export async function publicPayment(token: string) {
  const [t] = await query<Row>(`select t.*, a.name as agency_name from o_processor_transaction t join agency a on a.id = t.agency_id where t.link_token = $1 and t.deleted_at is null`, [token]);
  if (!t) throw notFound('That payment link');
  enterAgency(String(t.agency_id));
  const expired = t.status === 'pending' && new Date(String(t.link_expires_at)) < now();
  return { agency: String(t.agency_name), amount: n(t.amount), status: expired ? 'expired' : String(t.status), test: t.processor === 'test', row: t };
}

/** The processor's answer for a payment started with a link. Called by the processor's webhook (and by the test page). */
export async function completeLinkPayment(token: string, outcome: { ok: boolean; label?: string; reason?: string }): Promise<{ status: string }> {
  const found = await publicPayment(token);
  if (found.status !== 'pending') return { status: found.status };
  const t = found.row;
  const ctx = (t.started_by ? await ctxForUser(String(t.agency_id), String(t.started_by)) : null);
  if (!ctx) throw badRequest('This payment cannot be finished. Please call the office.');
  return { status: String((await finish(ctx, t, outcome)).status) };
}

/** Records the result, and on success posts the money to the member's account as a receipt. */
async function finish(ctx: Ctx, t: Row, outcome: { ok: boolean; label?: string; reason?: string; reference?: string }): Promise<RecordRow> {
  if (!outcome.ok) return update(ctx, 'processor_transaction', String(t.id), { status: 'failed', failure_reason: (outcome.reason ?? 'The payment did not go through.').slice(0, 300), completed_at: now().toISOString(), ...(outcome.reference ? { processor_reference: outcome.reference } : {}) }, 'Payment failed');
  const paid = await update(ctx, 'processor_transaction', String(t.id), { status: 'succeeded', method_label: outcome.label ?? 'Card', completed_at: now().toISOString(), ...(outcome.reference ? { processor_reference: outcome.reference } : {}) }, 'Payment succeeded');
  return postTransaction(ctx, String(t.id), true).catch(async (e: Error) => update(ctx, 'processor_transaction', String(paid.id), { post_problem: e.message.slice(0, 300) }, 'Paid, not yet posted'));
}

/** Posts a successful payment that is not on the member's account yet. */
export async function postTransaction(ctx: Ctx, id: string, system = false): Promise<RecordRow> {
  if (!system && !canTake(ctx)) throw forbidden('Your role does not allow you to post payments.');
  const t = await get(ctx, 'processor_transaction', id);
  if (t.status !== 'succeeded') throw badRequest('Only a successful payment can be posted.');
  if (t.receipt_id) throw badRequest('This payment is already posted.');
  const poster = { ...ctx, can: (p: string) => p === 'billing.post' || ctx.can(p) } as Ctx;
  const receipt = await createReceipt(poster, { memberId: String(t.member_id), amount: n(t.amount), method: 'card', receivedOn: today(ctx), paymentFor: 'balance', comment: `${t.method_label ?? 'Card'} · ${t.number}`, processorReference: String(t.processor_reference ?? '') });
  return update(ctx, 'processor_transaction', id, { receipt_id: receipt.id, posted_amount: n(t.amount), post_problem: null }, `Posted as ${receipt.number}`);
}

/** Charges a card on file now (by phone with the member, or an automatic payment). */
export async function chargeMethod(ctx: Ctx, input: { memberId: string; methodId: string; amount: number; source: 'phone' | 'autopay' | 'check_in' | 'staff'; planId?: string | null }, system = false): Promise<RecordRow> {
  if (!system && !canTake(ctx)) throw forbidden('Your role does not allow you to take payments.');
  const adapter = processorFor(ctx);
  if (!adapter.connected) throw badRequest(adapter.status().detail);
  const method = await get(ctx, 'payment_method', input.methodId);
  if (method.member_id !== input.memberId || method.status !== 'active') throw badRequest('That card is not on file for this member.');
  const { owes } = await assertCanPay(ctx, input.memberId, input.amount);
  const t = await create(ctx, 'processor_transaction', { member_id: input.memberId, started_at: now().toISOString(), status: 'pending', source: input.source, amount_due: owes, amount: round2(input.amount), posted_amount: 0, processor: adapter.name, started_by: ctx.user.id, refunded_amount: 0, plan_id: input.planId ?? null });
  const result = await adapter.chargeToken({ token: String(method.token), amount: round2(input.amount), idempotencyKey: String(t.id) });
  return finish(ctx, t, { ok: result.ok, label: result.label ?? String(method.label), reason: result.reason, reference: result.reference });
}

// ---------- Refunds: asked for by one person, approved by another, then sent to the processor ----------

export async function requestRefund(ctx: Ctx, id: string, input: { amount: number; reason: string }): Promise<RecordRow> {
  if (!canTake(ctx)) throw forbidden('Your role does not allow you to ask for a refund.');
  const t = await get(ctx, 'processor_transaction', id);
  if (!['succeeded', 'partly_refunded'].includes(String(t.status))) throw badRequest('Only a successful payment can be refunded.');
  if (t.refund_status === 'requested') throw badRequest('A refund of this payment is already waiting for approval.');
  const left = round2(n(t.amount) - n(t.refunded_amount));
  if (!(input.amount > 0) || input.amount > left + 0.005) throw badRequest(`Up to $${left.toFixed(2)} of this payment can be refunded.`);
  if (!input.reason.trim()) throw badRequest('Say why the money is given back.');
  return update(ctx, 'processor_transaction', id, { refund_status: 'requested', refund_amount: round2(input.amount), refund_reason: input.reason.trim().slice(0, 300), refund_requested_by: ctx.user.id, refund_decided_by: null, refund_decided_at: null }, `Refund of ${input.amount.toFixed(2)} asked for: ${input.reason.trim()}`);
}

export async function decideRefund(ctx: Ctx, id: string, approve: boolean, note?: string | null): Promise<RecordRow> {
  if (!ctx.can('billing.write_off') && !ctx.can('setup.agency')) throw forbidden('Approving a refund needs a supervisor or administrator.');
  const t = await get(ctx, 'processor_transaction', id);
  if (t.refund_status !== 'requested') throw badRequest('No refund of this payment is waiting for approval.');
  if (twoPeopleRequired(ctx) && t.refund_requested_by === ctx.user.id) throw forbidden('You asked for this refund, so someone else must approve it.');
  const decided = { refund_decided_by: ctx.user.id, refund_decided_at: now().toISOString() };
  if (!approve) return update(ctx, 'processor_transaction', id, { ...decided, refund_status: 'rejected' }, `Refund not approved${note?.trim() ? `: ${note.trim()}` : ''}`);
  const amount = n(t.refund_amount);
  const day = today(ctx); await assertPeriodOpen(ctx, day);
  const result = await processorFor(ctx).refund({ reference: String(t.processor_reference ?? ''), amount, idempotencyKey: `${t.id}-${n(t.refunded_amount)}` });
  if (!result.ok) return update(ctx, 'processor_transaction', id, { ...decided, refund_status: 'failed', failure_reason: (result.reason ?? 'The processor refused the refund.').slice(0, 300) }, 'Refund refused by the processor');
  // The ledger: the money comes off what the receipt put on the account, credit first, then the newest charge back to the oldest.
  if (t.receipt_id) {
    const receipt = await get(ctx, 'member_receipt', String(t.receipt_id));
    const entries = await rows(ctx, 'billing_transaction', `t.reference = $2 and t.member_id = $3 and t.status = 'posted' and t.type in ('patient_payment', 'member_credit', 'refund')`, [receipt.number, receipt.member_id], 'order by t.created_at asc');
    const net = new Map<string, { sample: Row; total: number }>();
    for (const e of entries) { const key = e.service_line_id ? String(e.service_line_id) : ''; const cur = net.get(key) ?? { sample: e, total: 0 }; cur.total = round2(cur.total + n(e.amount)); net.set(key, cur); }
    let left = amount;
    const credit = net.get('');
    const order: Array<[string, { sample: Row; total: number }]> = [...(credit ? [['', credit] as [string, { sample: Row; total: number }]] : []), ...[...net.entries()].filter(([key]) => key !== '').reverse()];
    for (const [key, { sample, total }] of order) {
      if (left <= 0.005 || total <= 0.005) continue;
      const take = round2(Math.min(left, total)); left = round2(left - take);
      await create(ctx, 'billing_transaction', { status: 'posted', type: key === '' ? 'member_credit' : 'refund', amount: round2(-take), posted_on: day, member_id: receipt.member_id, service_line_id: key || null, claim_id: sample.claim_id ?? null, reference: receipt.number, reason_text: `Refund ${result.reference}: ${t.refund_reason ?? ''}`.slice(0, 250), requested_by: t.refund_requested_by ?? null, approved_by: ctx.user.id, approved_at: now().toISOString() });
      if (key) { const after = await recomputeLine(ctx, key); if (after.claim_id) await recomputeClaim(ctx, String(after.claim_id)); }
    }
  }
  const refunded = round2(n(t.refunded_amount) + amount);
  return update(ctx, 'processor_transaction', id, { ...decided, refund_status: 'done', refunded_amount: refunded, refund_reference: result.reference, status: refunded >= n(t.amount) - 0.005 ? 'refunded' : 'partly_refunded' }, `Refund of ${amount.toFixed(2)} approved and sent to the processor`);
}

// ---------- The online payment log ----------

export async function paymentLog(ctx: Ctx, filter: { from?: string | null; to?: string | null; status?: string | null; memberId?: string | null; q?: string | null } = {}) {
  if (!canSee(ctx)) throw forbidden('Your role does not include member accounts.');
  const where = ['true']; const params: unknown[] = [];
  const add = (sql: string, value: unknown) => { params.push(value); where.push(sql.replace(/\?/g, `$${params.length + 1}`)); };
  if (filter.from) add(`t.started_at >= ?::date`, filter.from);
  if (filter.to) add(`t.started_at < (?::date + 1)`, filter.to);
  if (filter.status) add('t.status = ?', filter.status);
  if (filter.memberId) add('t.member_id = ?', filter.memberId);
  if (filter.q?.trim()) add(`(t.number ilike ? or t.processor_reference ilike ? or exists (select 1 from o_member m where m.id = t.member_id and (m.first_name || ' ' || m.last_name) ilike ?))`, `%${filter.q.trim()}%`);
  where.push(mine(ctx, 'processor_transaction', 't.id', params, 1));
  const list = await rows(ctx, 'processor_transaction', where.join(' and '), params, 'order by t.started_at desc limit 500');
  const members = list.length ? await query<{ id: string; name: string }>(`select id, concat_ws(', ', last_name, first_name) as name from o_member where agency_id = $1 and id = any($2::uuid[])`, [ctx.agency.id, [...new Set(list.map((r) => r.member_id))]]) : [];
  const at = now();
  const view = list.map((t) => {
    const status = t.status === 'pending' && new Date(String(t.link_expires_at ?? at)) < at ? 'expired' : String(t.status);
    const received = ['succeeded', 'refunded', 'partly_refunded'].includes(status) ? n(t.amount) : 0;
    return { id: t.id, number: t.number, started_at: t.started_at, member_id: t.member_id, member_name: members.find((m) => m.id === t.member_id)?.name ?? '', source: t.source, status, amount_due: n(t.amount_due), amount: n(t.amount), received, posted: n(t.posted_amount), to_apply: round2(received - n(t.posted_amount)),
      processor: t.processor, processor_reference: t.processor_reference ?? null, method_label: t.method_label ?? null, failure_reason: t.failure_reason ?? null, post_problem: t.post_problem ?? null, receipt_id: t.receipt_id ?? null,
      refund_status: t.refund_status ?? null, refund_amount: n(t.refund_amount), refunded_amount: n(t.refunded_amount), refund_reason: t.refund_reason ?? null, refund_reference: t.refund_reference ?? null, refund_requested_by: t.refund_requested_by ?? null };
  });
  const sum = (list2: typeof view) => ({ count: list2.length, amount: round2(list2.reduce((s, r) => s + r.amount, 0)) });
  return {
    processor: processorFor(ctx).status(), can_take: canTake(ctx), can_approve: ctx.can('billing.write_off') || ctx.can('setup.agency'), me: ctx.user.id,
    transactions: view, totals: { all: sum(view), succeeded: sum(view.filter((r) => r.received > 0)), failed: sum(view.filter((r) => r.status === 'failed')) },
  };
}

// ---------- Cards on file and automatic payment plans ----------

const CONSENT_CARD = (agency: string) => `I agree that ${agency} may keep this card on file with its payment processor and charge it for amounts I owe, when I ask or under a payment plan I agree to. I can take this back at any time by telling ${agency}.`;
const CONSENT_PLAN = (agency: string, installment: number, frequency: string, total: number, start: string) => `I agree that ${agency} will charge my card on file $${installment.toFixed(2)} ${frequency === 'weekly' ? 'every week' : frequency === 'biweekly' ? 'every two weeks' : 'every month'}, starting ${start}, until $${total.toFixed(2)} is paid. If a payment fails it is tried again and I am told. I can stop the plan at any time by telling ${agency}.`;

/** Keeps a card on file. `token` is the processor's token from its own page; with the test processor one is made up. */
export async function addMethod(ctx: Ctx, input: { memberId: string; consentHow: string; consented: boolean; token?: string | null; label?: string | null; decline?: boolean }): Promise<RecordRow> {
  if (!canTake(ctx)) throw forbidden('Your role does not allow you to keep a card on file.');
  const adapter = processorFor(ctx);
  if (!adapter.connected) throw badRequest(adapter.status().detail);
  if (!memberBillingSettings(ctx).on) throw badRequest('Member billing is off for this agency.');
  const why = await whyNotMemberBillable(ctx, { memberId: input.memberId, date: today(ctx), financialClass: 'self_pay' });
  if (why?.code === 'medi_cal') throw badRequest(`${why.message} No card is kept on file for a Medi-Cal member.`);
  if (!input.consented) throw badRequest('The member must agree before a card is kept on file.');
  if (!input.consentHow.trim()) throw badRequest('Say how the member agreed (for example: in person at the front desk, signed form in Documents).');
  if (!adapter.test && !input.token) throw badRequest('The card must be entered on the processor’s own page.');
  const token = input.token ?? `tok_test_${input.decline ? 'decline_' : ''}${randomBytes(9).toString('hex')}`;
  return create(ctx, 'payment_method', { member_id: input.memberId, label: input.label?.trim() || (adapter.test ? (input.decline ? 'Test card that declines, ending 0002' : 'Test card ending 4242') : 'Card'), processor: adapter.name, token, status: 'active', consent_at: now().toISOString(), consent_how: input.consentHow.trim().slice(0, 200), consent_text: CONSENT_CARD(ctx.agency.name), recorded_by: ctx.user.id });
}

export async function removeMethod(ctx: Ctx, id: string, reason: string): Promise<RecordRow> {
  if (!canTake(ctx)) throw forbidden('Your role does not allow you to change cards on file.');
  if (!reason.trim()) throw badRequest('Say why (for example: the member asked).');
  const plans = await rows(ctx, 'payment_plan', `t.method_id = $2 and t.status in ('active', 'paused')`, [id]);
  for (const p of plans) await update(ctx, 'payment_plan', p.id, { status: 'cancelled', next_due: null, retry_on: null, end_reason: 'The card on file was removed.' }, 'Plan canceled: card removed');
  // The token is cleared so nothing can charge it again; the label and the consent stay as the record.
  return update(ctx, 'payment_method', id, { status: 'inactive', token: null, removed_at: now().toISOString(), removed_reason: reason.trim().slice(0, 300) }, `Card removed: ${reason.trim()}`);
}

const step = (date: string, frequency: string): string => {
  const d = new Date(`${date}T12:00:00Z`);
  if (frequency === 'monthly') { const day = d.getUTCDate(); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + 1); d.setUTCDate(Math.min(day, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate())); }
  else d.setUTCDate(d.getUTCDate() + (frequency === 'weekly' ? 7 : 14));
  return d.toISOString().slice(0, 10);
};
/** Days after a failed automatic payment that it is tried again; after the last one the plan is paused. */
export const RETRY_DAYS = [3, 7];

export async function createPlan(ctx: Ctx, input: { memberId: string; methodId: string; total: number; installment: number; frequency: 'weekly' | 'biweekly' | 'monthly'; startDate: string; consented: boolean }): Promise<RecordRow> {
  if (!canTake(ctx)) throw forbidden('Your role does not allow you to set up a payment plan.');
  const method = await get(ctx, 'payment_method', input.methodId);
  if (method.member_id !== input.memberId || method.status !== 'active') throw badRequest('That card is not on file for this member.');
  if (!input.consented) throw badRequest('The member must agree to the schedule before the plan starts.');
  const account = await memberAccount(ctx, input.memberId);
  if (!(input.total > 0) || input.total > account.balance + 0.005) throw badRequest(`The member’s balance is $${account.balance.toFixed(2)}. The plan’s total cannot be more than that.`);
  if (!(input.installment > 0) || input.installment > input.total + 0.005) throw badRequest('Each payment must be above zero and no more than the total.');
  if (input.startDate < today(ctx)) throw badRequest('The first payment cannot be in the past.');
  const open = await rows(ctx, 'payment_plan', `t.member_id = $2 and t.status in ('active', 'paused')`, [input.memberId], 'limit 1');
  if (open[0]) throw badRequest(`${open[0].number} is already running for this member. Cancel it before starting another.`);
  return create(ctx, 'payment_plan', { member_id: input.memberId, method_id: input.methodId, total: round2(input.total), installment: round2(input.installment), frequency: input.frequency, start_date: input.startDate, next_due: input.startDate, paid: 0, failed_tries: 0, status: 'active', consent_at: now().toISOString(), consent_text: CONSENT_PLAN(ctx.agency.name, input.installment, input.frequency, input.total, input.startDate), recorded_by: ctx.user.id });
}

export async function endPlan(ctx: Ctx, id: string, reason: string): Promise<RecordRow> {
  if (!canTake(ctx)) throw forbidden('Your role does not allow you to change a payment plan.');
  const plan = await get(ctx, 'payment_plan', id);
  if (!['active', 'paused'].includes(String(plan.status))) throw badRequest('This plan has already ended.');
  if (!reason.trim()) throw badRequest('Say why (for example: the member asked to stop).');
  return update(ctx, 'payment_plan', id, { status: 'cancelled', next_due: null, retry_on: null, end_reason: reason.trim().slice(0, 300) }, `Plan canceled: ${reason.trim()}`);
}

/** Starts a paused plan again from today (after the member fixed their card, for example). */
export async function resumePlan(ctx: Ctx, id: string): Promise<RecordRow> {
  if (!canTake(ctx)) throw forbidden('Your role does not allow you to change a payment plan.');
  const plan = await get(ctx, 'payment_plan', id);
  if (plan.status !== 'paused') throw badRequest('Only a paused plan can be started again.');
  return update(ctx, 'payment_plan', id, { status: 'active', failed_tries: 0, retry_on: null, next_due: today(ctx) }, 'Plan started again');
}

/** Takes every automatic payment that is due in one agency. A failure is retried on the set days and the member and staff are told. */
export async function runDuePlans(ctx: Ctx): Promise<{ taken: number; failed: number; completed: number }> {
  const day = today(ctx);
  const due = await rows(ctx, 'payment_plan', `t.status = 'active' and ((t.retry_on is not null and t.retry_on <= $2) or (t.retry_on is null and t.next_due <= $2))`, [day], 'order by t.next_due asc');
  const out = { taken: 0, failed: 0, completed: 0 };
  for (const plan of due) {
    const memberId = String(plan.member_id);
    const account = await memberAccount(ctx, memberId).catch(ifMissing(null));
    const left = round2(n(plan.total) - n(plan.paid));
    const amount = round2(Math.min(n(plan.installment), left, Math.max(0, account?.balance ?? 0)));
    if (amount <= 0.005) { await update(ctx, 'payment_plan', plan.id, { status: 'completed', next_due: null, retry_on: null, end_reason: left <= 0.005 ? 'Paid in full.' : 'Nothing is owed any more.' }, 'Plan completed'); out.completed += 1; continue; }
    const starter = (plan.recorded_by ? await ctxForUser(ctx.agency.id, String(plan.recorded_by)) : null) ?? ctx;
    let result: RecordRow | null = null; let problem = '';
    try { result = await chargeMethod(starter, { memberId, methodId: String(plan.method_id), amount, source: 'autopay', planId: plan.id }, true); } catch (e) { problem = (e as Error).message; }
    if (result?.status === 'succeeded') {
      const paid = round2(n(plan.paid) + amount);
      const done = paid >= n(plan.total) - 0.005;
      await update(ctx, 'payment_plan', plan.id, { paid, failed_tries: 0, retry_on: null, next_due: done ? null : step(String(isoDate(plan.next_due)), String(plan.frequency)), status: done ? 'completed' : 'active', end_reason: done ? 'Paid in full.' : null }, `Automatic payment of ${amount.toFixed(2)} taken`);
      out.taken += 1; if (done) out.completed += 1;
      continue;
    }
    const tries = n(plan.failed_tries) + 1;
    const wait = RETRY_DAYS[tries - 1];
    const retryOn = wait === undefined ? null : new Date(Date.parse(`${day}T12:00:00Z`) + wait * 86_400_000).toISOString().slice(0, 10);
    await update(ctx, 'payment_plan', plan.id, { failed_tries: tries, retry_on: retryOn, status: retryOn ? 'active' : 'paused' }, `Automatic payment failed${problem || result?.failure_reason ? `: ${problem || result?.failure_reason}` : ''}`);
    out.failed += 1;
    // The member is told, with no amount owed for what and no health detail; staff get a notice with the plan.
    const told = await sendToPerson({ agencyId: ctx.agency.id, userId: null, to: { memberId }, channel: 'either', use: 'autopay_failed', about: { object: 'payment_plan', id: String(plan.id) }, key: `${plan.id}:${plan.next_due}:${tries}`, subject: { en: 'A payment did not go through', es: 'Un pago no se realizó' },
      words: { en: `Your automatic payment did not go through. ${retryOn ? 'We will try again in a few days.' : 'Your payment plan is paused.'} Please call us if your card has changed.`, es: `Su pago automático no se realizó. ${retryOn ? 'Lo intentaremos de nuevo en unos días.' : 'Su plan de pagos está en pausa.'} Llámenos si su tarjeta cambió.` } });
    const { notify } = await import('../messaging/notify.js');
    if (plan.recorded_by) await notify(ctx.agency.id, String(plan.recorded_by), { title: `Automatic payment failed on ${plan.number}`, body: `${retryOn ? `It will be tried again on ${retryOn}.` : 'The retries are used up and the plan is paused. Call the member.'}${told.sent ? '' : ` The member was not told. ${told.reasons.join(' ')}`}`, link: `/billing/member-accounts?tab=accounts&member=${memberId}` }).catch(() => undefined);
  }
  return out;
}

/** Cards on file and plans for one member, for the account screen. Tokens are never returned. */
export async function memberPaymentSetup(ctx: Ctx, memberId: string) {
  if (!canSee(ctx)) throw forbidden('Your role does not include member accounts.');
  const methods = await rows(ctx, 'payment_method', 't.member_id = $2', [memberId], 'order by t.created_at desc');
  const plans = await rows(ctx, 'payment_plan', 't.member_id = $2', [memberId], 'order by t.created_at desc');
  return {
    processor: processorFor(ctx).status(), can_take: canTake(ctx),
    methods: methods.map((m) => ({ id: m.id, label: m.label, status: m.status, consent_at: m.consent_at, consent_how: m.consent_how ?? null, consent_text: m.consent_text ?? null, removed_at: m.removed_at ?? null, removed_reason: m.removed_reason ?? null })),
    plans: plans.map((p) => ({ id: p.id, number: p.number, method_id: p.method_id, total: n(p.total), installment: n(p.installment), frequency: p.frequency, start_date: isoDate(p.start_date), next_due: isoDate(p.next_due), retry_on: isoDate(p.retry_on), paid: n(p.paid), failed_tries: n(p.failed_tries), status: p.status, consent_text: p.consent_text ?? null, end_reason: p.end_reason ?? null })),
    consent: { card: CONSENT_CARD(ctx.agency.name) }, retry_days: RETRY_DAYS,
  };
}
export const planConsentText = (ctx: Ctx, installment: number, frequency: string, total: number, start: string) => CONSENT_PLAN(ctx.agency.name, installment, frequency, total, start);

/** The hourly job: every agency that has member billing on. One agency's failure does not stop the others. */
export async function runAllDuePlans(): Promise<number> {
  const agencies = await query<{ id: string }>(`select id from agency where settings #>> '{billing,memberBilling,on}' = 'true' and ${moduleOn('id', 'billing')}`);
  const { systemCtx } = await import('../workflow/store.js');
  let taken = 0;
  for (const a of agencies) await inAgency(a.id, async () => {
    const base = await systemCtx(a.id);
    const ctx = { ...base, can: () => true } as Ctx;
    try { taken += (await runDuePlans(ctx)).taken; } catch (e) { console.error(`Automatic payments for agency ${a.id} failed: ${(e as Error).message}`); }
  });
  return taken;
}
