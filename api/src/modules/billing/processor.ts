// Card and bank payments (BILL-245, BILL-246, BILL-250, BILL-251).
//
// SupportSync never sees a card or bank account number. A payment happens on the processor's own page; what comes back
// is the processor's reference and a label ("Visa ending 4242"), and a card kept on file is the processor's token.
// No processor is connected in this build: connecting one needs the agency's own merchant account and agreement.
// Until then an administrator can switch on the TEST processor, which moves no money and says so on every screen, so the
// whole flow (link, result, posting, refund, automatic payments) can be tried end to end.
import { button, mailIn } from '../messaging/mail.js';
import { memberLink } from '../portal/links.js';
import { opensOnWebsite } from '../portal/reads-messages.js';
import { moduleOn } from '../platform-console/holdings.js';
import { mine } from './access.js';
import { randomBytes } from 'node:crypto';
import { atOnce, query } from '../../db/client.js';
import { onOneServer } from '../../db/locks.js';
import { enterAgency, inAgency } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden, HttpError, notFound, ifMissing, logFailure, needs, fits } from '../../lib/errors.js';
import { count } from '../../lib/words.js';
import { fieldError } from './access.js';
import type { RecordRow } from '../../platform/types.js';
import { ctxForUser } from '../reports/store.js';
import { publicBaseUrl } from '../scheduling/access.js';
import { notSent, sendToPerson } from '../messaging/send.js';
import { billRecipient, billTo } from './guarantor.js';
import { needSecond } from './second-person.js';
import { createReceipt, memberAccount, memberBillingSettings, moneyAtOnce, onDay, whyNotMemberBillable } from './member-billing.js';
import { assertPeriodOpen, recomputeLine } from './posting.js';
import { recomputeClaim } from './claims.js';
import { create, find, get, isoDate, n, round2, rows, sha256, today, twoPeopleRequired, update, type Row } from './store.js';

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
  status: () => ({ connected: true, test: true, label: 'Test processor', detail: 'Test mode: no money moves and no card is needed. Turn it off before taking real payments.' }),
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
/** Wrong dates of birth after which a link is closed. */
export const LINK_TRIES = 5;

async function assertCanPay(ctx: Ctx, memberId: string, amount: number): Promise<{ owes: number }> {
  if (!memberBillingSettings(ctx).on) throw badRequest('Member billing is off for this agency.');
  if (!(amount > 0)) throw badRequest('Enter the amount.');
  const account = await memberAccount(ctx, memberId);
  // Money beyond what is owed would be held as credit, which a Medi-Cal member can never have.
  if (amount > account.owes + 0.005) { const why = await whyNotMemberBillable(ctx, { memberId, date: today(ctx), financialClass: 'self_pay' }); if (why?.code === 'medi_cal') throw badRequest(`${why.message} A payment can only go to a charge the member may be billed for.`); }
  return { owes: account.owes };
}

/** Starts a payment on the processor's page and returns the link. Nothing is posted until the processor says it was paid. */
type PaySource = 'check_in' | 'phone' | 'text_link' | 'portal' | 'staff';
/** A link that leaves the office, by text or copied by staff: whoever opens it proves who they are first. */
const isGiven = (source: unknown) => source === 'text_link' || source === 'staff';
export async function startPayment(ctx: Ctx, input: { memberId: string; amount: number; source: PaySource }): Promise<{ transaction: RecordRow; url: string; test: boolean }> {
  if (input.source !== 'portal' && !canTake(ctx)) throw forbidden('Your role does not allow you to take payments.');
  const adapter = processorFor(ctx);
  if (!adapter.connected) throw badRequest(adapter.status().detail);
  const { owes } = await assertCanPay(ctx, input.memberId, input.amount); if (isGiven(input.source)) await needsBirth(ctx, input.memberId);
  const token = randomBytes(24).toString('base64url');
  const { url, reference } = await adapter.checkoutUrl({ token, amount: round2(input.amount), agencyName: ctx.agency.name });
  const transaction = await create(ctx, 'processor_transaction', {
    member_id: input.memberId, started_at: now().toISOString(), status: 'pending', source: input.source, amount_due: owes, amount: round2(input.amount), posted_amount: 0, processor: adapter.name, processor_reference: reference,
    link_token: token, link_expires_at: new Date(now().getTime() + LINK_DAYS * 86_400_000).toISOString(), started_by: ctx.user.id, refunded_amount: 0,
  });
  return { transaction, url, test: adapter.test };
}

/** A payment that is part of signing a document. The person who sent the request may not see the member's balance: they hear only whether a payment can be taken. */
const forSigning = (ctx: Ctx): Ctx => ({ ...ctx, can: (p: string) => p === 'billing.post' || p === 'service_line.view' || ctx.can(p) });
export async function signingPaymentProblem(ctx: Ctx, memberId: string, amount: number): Promise<string | null> {
  const adapter = processorFor(ctx); if (!adapter.connected) return 'Card payments are not connected, so a payment box can’t be used.';
  return assertCanPay(forSigning(ctx), memberId, amount).then(() => null, (e: unknown) => { if (e instanceof HttpError && e.statusCode < 500) return e.message; throw e; });
}
export async function signingPayment(ctx: Ctx, memberId: string, amount: number): Promise<{ id: string; url: string }> {
  const { transaction, url } = await startPayment(forSigning(ctx), { memberId, amount, source: 'portal' }); return { id: transaction.id, url };
}

async function needsBirth(ctx: Ctx, memberId: string) {
  if (!(await get(ctx, 'member', memberId)).date_of_birth) throw needs('The member’s date of birth is not on file. The payment page asks for it before it shows an amount, so add it first.', { to: `/o/member/${memberId}?edit=1&field=date_of_birth`, label: 'Add date of birth', may: 'member.edit' });
}
/** Texts the member a link to pay. The text says who sends it and nothing about an amount or a service: somebody else may read the phone (PORT-216).
 *  Each link takes one payment, and a new link closes the one before it. */
export async function textPayLink(ctx: Ctx, memberId: string, amount?: number | null): Promise<{ transaction: RecordRow; url: string; /** Why it goes later, for example quiet hours. */ waits: string | null }> {
  const account = await memberAccount(ctx, memberId);
  const settings = memberBillingSettings(ctx); if (!settings.payLinks) throw badRequest('Payment links are off. An administrator can turn them on in Billing setup, under Member billing.');
  const pay = round2(amount ?? account.balance);
  if (!(pay > 0)) throw badRequest('The member owes nothing.');
  const { to } = await billRecipient(ctx, await get(ctx, 'member', memberId));
  const text = (link: string, ask: boolean, about?: string) => sendToPerson({ agencyId: ctx.agency.id, userId: ctx.user.id, to, channel: 'sms', use: 'pay_link', ask, ...(about ? { about: { object: 'processor_transaction', id: about } } : {}),
    words: { en: `You can make a payment securely here: ${link} The link works once, for ${LINK_DAYS} days. Questions? Call us.`, es: `Puede hacer un pago de forma segura aquí: ${link} El enlace funciona una vez, por ${LINK_DAYS} días. ¿Preguntas? Llámenos.` } });
  await needsBirth(ctx, memberId);
  // Asked first, so that no payment page is opened for a text that may not go.
  const may = await text('https://example.com/pay', true); if (!may.sent) throw badRequest(notSent(may));
  const { transaction, url } = await startPayment(ctx, { memberId, amount: pay, source: 'text_link' });
  const answer = await text(url, false, transaction.id); if (!answer.sent) { await update(ctx, 'processor_transaction', transaction.id, { status: 'failed', failure_reason: notSent(answer).slice(0, 250) }); throw badRequest(notSent(answer)); }
  for (const old of await rows(ctx, 'processor_transaction', `t.member_id = $2 and t.status = 'pending' and t.source = 'text_link' and t.id <> $3`, [memberId, transaction.id])) await update(ctx, 'processor_transaction', old.id, { status: 'expired' }, 'Replaced by a newer link');
  return { transaction, url, waits: answer.waits };
}

/** A page opened for a balance that is smaller now: paid another way, written off, or a service Medi-Cal turned out to cover. It takes no money any more. */
async function noLongerOwed(t: Row): Promise<boolean> {
  if (n(t.amount) > n(t.amount_due) + 0.005) return false; // Money in advance, which was agreed as such.
  const ctx = t.started_by ? await ctxForUser(String(t.agency_id), String(t.started_by)) : null; if (!ctx) return true;
  const reader = { ...ctx, can: (p: string) => p === 'billing.post' || p === 'service_line.view' || ctx.can(p) } as Ctx; return n(t.amount) > (await memberAccount(reader, String(t.member_id))).owes + 0.005;
}

/** What the payment page may show: who is paid, the amount and whether it is still payable. Never a name or a service. A link that was sent shows only
 *  who is paid, without a phone number that would say which office it is, until the person has given the member’s date of birth; `key` proves that they did. */
export async function publicPayment(token: string, key?: string | null) {
  const [t] = await query<Row>(`select t.*, a.name as agency_name, a.phone as agency_phone, a.settings #>> '{billing,memberBilling,payLinkName}' as pay_name from o_processor_transaction t join agency a on a.id = t.agency_id where t.link_token = $1 and t.deleted_at is null`, [token]);
  if (!t) throw notFound('That payment link');
  enterAgency(String(t.agency_id));
  const expired = t.status === 'pending' && (new Date(String(t.link_expires_at)) < now() || (await noLongerOwed(t))); const status = expired ? 'expired' : String(t.status);
  const sent = isGiven(t.source); const proven = !sent || Boolean(key && t.check_key && key === t.check_key);
  // A link that was sent never says how it ended either, except to the person who proved who they are.
  return { agency: String((sent && t.pay_name) || t.agency_name), phone: proven && t.agency_phone ? String(t.agency_phone) : null, amount: proven ? n(t.amount) : null, needs_check: !proven && ['pending', 'failed', 'succeeded'].includes(status), status: proven || ['expired', 'locked', 'pending'].includes(status) ? status : 'pending', test: t.processor === 'test', row: t };
}

/** The second check of a link that was sent: the member's date of birth. After LINK_TRIES wrong answers the link is closed. */
export type PayerCheck = { key: string } | { left: number } | { closed: true };
export async function provePayer(token: string, birth: string): Promise<PayerCheck> {
  const found = await publicPayment(token); const id = String(found.row.id);
  return atOnce(async (): Promise<PayerCheck> => {
    await query('select pg_advisory_xact_lock(hashtext($1))', [`pay-link:${id}`]);
    const [t] = await query<Row>(`select t.status, t.source, t.check_tries, t.check_key, t.link_expires_at, to_char(m.date_of_birth, 'YYYY-MM-DD') as born from o_processor_transaction t join o_member m on m.id = t.member_id where t.id = $1 and t.agency_id = $2`, [id, found.row.agency_id]);
    if (!t || !isGiven(t.source) || t.status === 'locked' || t.status === 'expired' || (t.status === 'pending' && new Date(String(t.link_expires_at)) < now())) return { closed: true as const };
    const tries = n(t.check_tries);
    if (t.born && t.born === birth) { const key = (t.check_key as string | null) ?? randomBytes(24).toString('base64url'); await query('update o_processor_transaction set check_key = $2, check_tries = 0 where id = $1', [id, key]); return { key }; }
    const shut = tries + 1 >= LINK_TRIES; await query(`update o_processor_transaction set check_tries = $2, status = case when $3 then 'locked' else status end where id = $1`, [id, tries + 1, shut]);
    return shut ? { closed: true as const } : { left: LINK_TRIES - tries - 1 };
  });
}

/** The processor's answer for a payment started with a link. Called by the processor's webhook (and by the test page). */
export async function completeLinkPayment(token: string, outcome: { ok: boolean; label?: string; reason?: string }): Promise<{ status: string }> {
  const { row } = await publicPayment(token);
  const ctx = (row.started_by ? await ctxForUser(String(row.agency_id), String(row.started_by)) : null);
  if (!ctx) throw badRequest('This payment cannot be finished. Please call the office.');
  return moneyAtOnce(ctx, [String(row.member_id)], async () => {
    // Read again now that nobody else works on this member's money: the same answer arriving twice changes nothing.
    const t = await get(ctx, 'processor_transaction', String(row.id));
    if (t.status !== 'pending') return { status: String(t.status) };
    if (new Date(String(t.link_expires_at)) < now()) return { status: 'expired' };
    return { status: String((await finish(ctx, t, outcome)).status) };
  });
}

/** After a payment that did not go through: a fresh page for the same person, for no more than is still owed. The failed one stays in the log. */
export async function tryAgain(token: string, key?: string | null): Promise<{ url: string; key: string | null }> {
  const found = await publicPayment(token, key); const row = found.row;
  if (found.amount === null) throw badRequest('Give the date of birth first.');
  const ctx = row.started_by ? await ctxForUser(String(row.agency_id), String(row.started_by)) : null; if (!ctx) throw badRequest('This payment cannot be started again. Please call the office.');
  return moneyAtOnce(ctx, [String(row.member_id)], async () => {
    const t = await get(ctx, 'processor_transaction', String(row.id)); if (t.status !== 'failed') throw badRequest('This payment is not waiting for another try.');
    const had = await find(ctx, 'processor_transaction', t.retry_id); if (had && had.status === 'pending') return { url: `${publicBaseUrl()}/pay/${had.link_token}`, key: (had.check_key as string) ?? null };
    if (had) throw badRequest('This payment was already tried again.');
    const amount = round2(Math.min(n(t.amount), Math.max(0, (await memberAccount(ctx, String(t.member_id))).balance))); if (!(amount > 0)) throw badRequest('Nothing is owed.');
    const next = await startPayment({ ...ctx, can: (p: string) => p === 'billing.post' || p === 'service_line.view' || ctx.can(p) } as Ctx, { memberId: String(t.member_id), amount, source: t.source as PaySource });
    await update(ctx, 'processor_transaction', next.transaction.id, { check_key: t.check_key ?? null }); await update(ctx, 'processor_transaction', t.id, { retry_id: next.transaction.id }, 'Tried again');
    return { url: next.url, key: (t.check_key as string) ?? null };
  });
}

/** Records the result, and on success posts the money to the member's account as a receipt. */
async function finish(ctx: Ctx, t: Row, outcome: { ok: boolean; label?: string; reason?: string; reference?: string }): Promise<RecordRow> {
  if (!outcome.ok) return update(ctx, 'processor_transaction', String(t.id), { status: 'failed', failure_reason: (outcome.reason ?? 'The payment did not go through.').slice(0, 300), completed_at: now().toISOString(), ...(outcome.reference ? { processor_reference: outcome.reference } : {}) }, 'Payment failed');
  const paid = await update(ctx, 'processor_transaction', String(t.id), { status: 'succeeded', method_label: outcome.label ?? 'Card', completed_at: now().toISOString(), ...(outcome.reference ? { processor_reference: outcome.reference } : {}) }, 'Payment succeeded');
  return postTransaction(ctx, String(t.id), true).catch(async (e: Error) => update(ctx, 'processor_transaction', String(paid.id), { post_problem: e.message.slice(0, 300) }, 'Paid, not yet posted'));
}

/** Posts a successful payment that is not on the member's account yet. */
export const postTransaction = async (ctx: Ctx, id: string, system = false): Promise<RecordRow> => { const t = await get(ctx, 'processor_transaction', id); return moneyAtOnce(ctx, [String(t.member_id)], () => putOnAccount(ctx, id, system)); };
async function putOnAccount(ctx: Ctx, id: string, system: boolean): Promise<RecordRow> {
  if (!system && !canTake(ctx)) throw forbidden('Your role does not allow you to post payments.');
  const t = await get(ctx, 'processor_transaction', id);
  if (t.status !== 'succeeded') throw badRequest('Only a successful payment can be posted.');
  if (t.receipt_id) throw badRequest('This payment is already posted.');
  const poster = { ...ctx, can: (p: string) => p === 'billing.post' || ctx.can(p) } as Ctx;
  const receipt = await createReceipt(poster, { memberId: String(t.member_id), amount: n(t.amount), method: 'card', receivedOn: today(ctx), paymentFor: 'balance', comment: `${t.method_label ?? 'Card'}, ${t.number}`, processorReference: String(t.processor_reference ?? '') });
  return update(ctx, 'processor_transaction', id, { receipt_id: receipt.id, posted_amount: n(t.amount), post_problem: null }, `Posted as ${receipt.number}`);
}

/** Charges a card on file now (by phone with the member, or an automatic payment). */
export async function chargeMethod(ctx: Ctx, input: { memberId: string; methodId: string; amount: number; source: 'phone' | 'autopay' | 'check_in' | 'staff'; planId?: string | null; /** The same key is charged once, whatever happens in between. */ key?: string }, system = false): Promise<RecordRow> {
  if (!system && !canTake(ctx)) throw forbidden('Your role does not allow you to take payments.');
  const adapter = processorFor(ctx);
  if (!adapter.connected) throw badRequest(adapter.status().detail);
  const method = await get(ctx, 'payment_method', input.methodId);
  if (method.member_id !== input.memberId || method.status !== 'active') throw badRequest('That card is not on file for this member.');
  const { owes } = await assertCanPay(ctx, input.memberId, input.amount);
  const t = await create(ctx, 'processor_transaction', { member_id: input.memberId, started_at: now().toISOString(), status: 'pending', source: input.source, amount_due: owes, amount: round2(input.amount), posted_amount: 0, processor: adapter.name, started_by: ctx.user.id, refunded_amount: 0, plan_id: input.planId ?? null });
  const result = await adapter.chargeToken({ token: String(method.token), amount: round2(input.amount), idempotencyKey: sha256(input.key ?? String(t.id)).slice(0, 40) });
  return finish(ctx, t, { ok: result.ok, label: result.label ?? String(method.label), reason: result.reason, reference: result.reference });
}

/** The member's own money that is still with the agency: on charges or as credit, without what is set aside for a refund by check or cash. */
async function memberHeld(ctx: Ctx, memberId: string): Promise<number> {
  const [m] = await query<{ total: number }>(`select coalesce((select sum(amount) from o_billing_transaction where agency_id = $1 and member_id = $2 and deleted_at is null and status = 'posted' and type in ('patient_payment', 'refund', 'member_credit')), 0)::float - coalesce((select sum(amount) from o_member_refund where agency_id = $1 and member_id = $2 and deleted_at is null and status in ('requested', 'approved')), 0)::float as total`, [ctx.agency.id, memberId]);
  return Math.max(0, round2(m?.total ?? 0));
}

// ---------- Refunds: asked for by one person, approved by another, then sent to the processor ----------

export async function requestRefund(ctx: Ctx, id: string, input: { amount: number; reason: string }): Promise<RecordRow> {
  if (!canTake(ctx)) throw forbidden('Your role does not allow you to ask for a refund.');
  const t = await get(ctx, 'processor_transaction', id);
  if (!['succeeded', 'partly_refunded'].includes(String(t.status))) throw badRequest('Only a successful payment can be refunded.');
  if (t.refund_status === 'requested') throw badRequest('A refund of this payment is already waiting for approval.');
  const left = round2(Math.min(n(t.amount) - n(t.refunded_amount), await memberHeld(ctx, String(t.member_id))));
  if (!(input.amount > 0) || input.amount > left + 0.005) throw badRequest(`Up to $${left.toFixed(2)} of this payment can be refunded.`);
  if (!input.reason.trim()) throw badRequest('Enter a reason for the refund.');
  await needSecond(ctx, 'card_refund');
  return update(ctx, 'processor_transaction', id, { refund_status: 'requested', refund_amount: round2(input.amount), refund_reason: fits(input.reason.trim(), 300, 'reason'), refund_requested_by: ctx.user.id, refund_decided_by: null, refund_decided_at: null }, `Refund of ${input.amount.toFixed(2)} asked for: ${input.reason.trim()}`);
}

export const decideRefund = async (ctx: Ctx, id: string, approve: boolean, note?: string | null): Promise<RecordRow> => { const t = await get(ctx, 'processor_transaction', id); return moneyAtOnce(ctx, [String(t.member_id)], () => decideIt(ctx, id, approve, note)); };
async function decideIt(ctx: Ctx, id: string, approve: boolean, note?: string | null): Promise<RecordRow> {
  if (!ctx.can('billing.write_off') && !ctx.can('setup.agency')) throw forbidden('Your role does not include approving refunds. Somebody who may approve write-offs and refunds, or an administrator, can.');
  const t = await get(ctx, 'processor_transaction', id);
  if (t.refund_status !== 'requested') throw badRequest('No refund of this payment is waiting for approval.');
  if (twoPeopleRequired(ctx) && t.refund_requested_by === ctx.user.id) throw forbidden('You asked for this refund, so someone else must approve it.');
  const decided = { refund_decided_by: ctx.user.id, refund_decided_at: now().toISOString() };
  if (!approve) return update(ctx, 'processor_transaction', id, { ...decided, refund_status: 'rejected' }, `Refund not approved${note?.trim() ? `: ${note.trim()}` : ''}`);
  const amount = n(t.refund_amount); const held = await memberHeld(ctx, String(t.member_id)); if (amount > held + 0.005) throw badRequest(`Only $${held.toFixed(2)} of the member’s money is left because some was already returned another way. Return this refund and request a new one.`);
  const day = today(ctx); await assertPeriodOpen(ctx, day);
  const result = await processorFor(ctx).refund({ reference: String(t.processor_reference ?? ''), amount, idempotencyKey: `${t.id}-${n(t.refunded_amount)}` });
  if (!result.ok) return update(ctx, 'processor_transaction', id, { ...decided, refund_status: 'failed', failure_reason: (result.reason ?? 'The processor refused the refund.').slice(0, 300) }, 'Refund refused by the processor');
  // The ledger: the money comes off what the receipt put on the account, credit first, then the newest charge back to the oldest.
  if (t.receipt_id) {
    const receipt = await get(ctx, 'member_receipt', String(t.receipt_id));
    const entries = await rows(ctx, 'billing_transaction', `t.reference = $2 and t.member_id = $3 and t.status = 'posted' and t.type in ('patient_payment', 'member_credit', 'refund')`, [receipt.number, receipt.member_id], 'order by t.created_at asc');
    const net = new Map<string, { sample: Row; total: number }>();
    for (const e of entries) { const key = String(e.service_line_id ?? e.opening_id ?? ''); const cur = net.get(key) ?? { sample: e, total: 0 }; cur.total = round2(cur.total + n(e.amount)); net.set(key, cur); }
    let left = amount;
    const credit = net.get('');
    const order: Array<[string, { sample: Row; total: number }]> = [...(credit ? [['', credit] as [string, { sample: Row; total: number }]] : []), ...[...net.entries()].filter(([key]) => key !== '').reverse()];
    for (const [key, { sample, total }] of order) {
      if (left <= 0.005 || total <= 0.005) continue;
      const take = round2(Math.min(left, total)); left = round2(left - take);
      await create(ctx, 'billing_transaction', { status: 'posted', type: key === '' ? 'member_credit' : 'refund', amount: round2(-take), posted_on: day, member_id: receipt.member_id, service_line_id: sample.service_line_id ?? null, opening_id: sample.opening_id ?? null, claim_id: sample.claim_id ?? null, reference: receipt.number, reason_text: `Refund ${result.reference}: ${t.refund_reason ?? ''}`.slice(0, 250), requested_by: t.refund_requested_by ?? null, approved_by: ctx.user.id, approved_at: now().toISOString() });
      if (sample.service_line_id) { const after = await recomputeLine(ctx, key); if (after.claim_id) await recomputeClaim(ctx, String(after.claim_id)); }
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
const CONSENT_PLAN = (agency: string, installment: number, frequency: string, total: number, start: string) => `I agree that ${agency} will charge my card on file $${installment.toFixed(2)} ${frequency === 'weekly' ? 'every week' : frequency === 'biweekly' ? 'every two weeks' : 'every month'}, starting ${onDay(start, 'en-US')}, until $${total.toFixed(2)} is paid. If a payment fails it is tried again and I am told. I can stop the plan at any time by telling ${agency}.`;

/** Keeps a card on file. `token` is the processor's token from its own page; with the test processor one is made up. */
export async function addMethod(ctx: Ctx, input: { memberId: string; consentHow: string; consented: boolean; token?: string | null; label?: string | null; decline?: boolean }): Promise<RecordRow> {
  if (!canTake(ctx)) throw forbidden('Your role does not allow you to keep a card on file.');
  const adapter = processorFor(ctx);
  if (!adapter.connected) throw badRequest(adapter.status().detail);
  if (!memberBillingSettings(ctx).on) throw badRequest('Member billing is off for this agency.');
  const why = await whyNotMemberBillable(ctx, { memberId: input.memberId, date: today(ctx), financialClass: 'self_pay' });
  if (why?.code === 'medi_cal') throw badRequest(`${why.message} No card is kept on file for a Medi-Cal member.`);
  if (!input.consented) throw badRequest('The member must agree before a card is kept on file.');
  if (!input.consentHow.trim()) throw badRequest('Enter how the member agreed (for example: in person at the front desk, or a signed form in Documents).');
  if (!adapter.test && !input.token) throw badRequest('The card must be entered on the processor’s own page.');
  const token = input.token ?? `tok_test_${input.decline ? 'decline_' : ''}${randomBytes(9).toString('hex')}`;
  return create(ctx, 'payment_method', { member_id: input.memberId, label: input.label?.trim() || (adapter.test ? (input.decline ? 'Test card that declines, ending 0002' : 'Test card ending 4242') : 'Card'), processor: adapter.name, token, status: 'active', consent_at: now().toISOString(), consent_how: fits(input.consentHow.trim(), 200, 'consentHow'), consent_text: CONSENT_CARD(ctx.agency.name), recorded_by: ctx.user.id });
}

export async function removeMethod(ctx: Ctx, id: string, reason: string): Promise<RecordRow> {
  if (!canTake(ctx)) throw forbidden('Your role does not allow you to change cards on file.');
  if (!reason.trim()) throw badRequest('Enter the reason (for example, the member asked).');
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

export type Frequency = 'weekly' | 'biweekly' | 'monthly';
/** How many payments a plan takes and when the last one is. */
export function planCourse(p: { total: number; installment: number; frequency: string; startDate: string }): { payments: number; last: string } {
  const payments = Math.ceil(p.total / p.installment - 1e-9); let last = p.startDate; for (let i = 1; i < payments && i < 400; i++) last = step(last, p.frequency); return { payments, last };
}
/** The agency's limits, the same for staff and for a member who starts a plan on the website (PORT-208). */
function withinLimits(ctx: Ctx, p: { total: number; installment: number; frequency: string; startDate: string }): void {
  const s = memberBillingSettings(ctx);
  if (p.total < s.planMinTotal - 0.005) throw fieldError('total', `A payment plan starts at $${s.planMinTotal.toFixed(2)}.`);
  if (p.installment < s.planMinPayment - 0.005 && p.installment < p.total - 0.005) throw fieldError('installment', `Each payment is at least $${s.planMinPayment.toFixed(2)}.`);
  let end = p.startDate; for (let i = 0; i < s.planMaxMonths; i++) end = step(end, 'monthly');
  if (planCourse(p).last > end) throw fieldError('installment', `A plan lasts at most ${count(s.planMaxMonths, 'month')}. Choose a larger payment.`);
}
type NewPlan = { memberId: string; methodId: string; total: number; installment: number; frequency: Frequency; startDate: string; consented: boolean; consentHow?: string; /** Agreed to on the member website by the person who pays. */ online?: boolean };
export const createPlan = (ctx: Ctx, input: NewPlan): Promise<RecordRow> => moneyAtOnce(ctx, [input.memberId], () => makePlan(ctx, input));
async function makePlan(ctx: Ctx, input: NewPlan): Promise<RecordRow> {
  if (!canTake(ctx)) throw forbidden('Your role does not allow you to set up a payment plan.');
  const method = await get(ctx, 'payment_method', input.methodId);
  if (method.member_id !== input.memberId || method.status !== 'active') throw badRequest('That card is not on file for this member.');
  if (!input.consented) throw badRequest('The member must agree to the schedule before the plan starts.');
  if (!input.online) await billRecipient(ctx, await get(ctx, 'member', input.memberId));
  const account = await memberAccount(ctx, input.memberId);
  if (!(input.total > 0) || input.total > account.balance + 0.005) throw badRequest(`The member’s balance is $${account.balance.toFixed(2)}. The plan’s total cannot be more than that.`);
  if (!(input.installment > 0) || input.installment > input.total + 0.005) throw badRequest('Each payment must be above zero and no more than the total.');
  if (input.startDate < today(ctx)) throw badRequest('The first payment cannot be in the past.');
  withinLimits(ctx, input);
  const open = await rows(ctx, 'payment_plan', `t.member_id = $2 and t.status in ('active', 'paused')`, [input.memberId], 'limit 1');
  if (open[0]) throw badRequest(`${open[0].number} is already running for this member. Cancel it before starting another.`);
  return create(ctx, 'payment_plan', { member_id: input.memberId, method_id: input.methodId, total: round2(input.total), installment: round2(input.installment), frequency: input.frequency, start_date: input.startDate, next_due: input.startDate, paid: 0, failed_tries: 0, status: 'active', consent_at: now().toISOString(), consent_text: CONSENT_PLAN(ctx.agency.name, input.installment, input.frequency, input.total, input.startDate), consent_how: fits(input.consentHow?.trim() ?? '', 200, 'consentHow') || null, recorded_by: ctx.user.id });
}

export async function endPlan(ctx: Ctx, id: string, reason: string): Promise<RecordRow> {
  if (!canTake(ctx)) throw forbidden('Your role does not allow you to change a payment plan.');
  const plan = await get(ctx, 'payment_plan', id);
  if (!['active', 'paused'].includes(String(plan.status))) throw badRequest('This plan has already ended.');
  if (!reason.trim()) throw badRequest('Enter the reason (for example, the member asked to stop).');
  return update(ctx, 'payment_plan', id, { status: 'cancelled', next_due: null, retry_on: null, end_reason: reason.trim().slice(0, 300) }, `Plan canceled: ${reason.trim()}`);
}

/** Starts a paused plan again from today (after the member fixed their card, for example). */
export async function resumePlan(ctx: Ctx, id: string): Promise<RecordRow> {
  if (!canTake(ctx)) throw forbidden('Your role does not allow you to change a payment plan.');
  const plan = await get(ctx, 'payment_plan', id);
  if (plan.status !== 'paused') throw badRequest('Only a paused plan can be resumed.');
  return update(ctx, 'payment_plan', id, { status: 'active', failed_tries: 0, retry_on: null, next_due: today(ctx) }, 'Plan started again');
}

/** Takes every automatic payment that is due in one agency. A failure is retried on the set days and the member and staff are told. */
export async function runDuePlans(ctx: Ctx): Promise<{ taken: number; failed: number; completed: number }> {
  const day = today(ctx);
  const due = await rows(ctx, 'payment_plan', `t.status = 'active' and ((t.retry_on is not null and t.retry_on <= $2) or (t.retry_on is null and t.next_due <= $2))`, [day], 'order by t.next_due asc');
  const out = { taken: 0, failed: 0, completed: 0 };
  for (const found of due) {
    const memberId = String(found.member_id); const after = await moneyAtOnce(ctx, [memberId], () => takeDue(ctx, found.id, day, out));
    // The member and staff are told once the result is saved.
    if (after) await after();
  }
  return out;
}

/** One plan's payment, read again under the lock: a second run at the same moment finds nothing due. Gives back the messages to send afterwards. */
/** Whether this person can open the bills on the member website and pay there. */
const paysOnline = async (ctx: Ctx, person: { object: 'member' | 'member_contact'; id: string }): Promise<boolean> => memberBillingSettings(ctx).on && processorFor(ctx).connected && opensOnWebsite(ctx.agency.id, person, 'billing');
/** While the card is tried again nothing is to be paid, so the button only opens the bills: whoever paid then could pay twice. Once the plan is paused it is the way to pay. */
const failedMail = (again: boolean, bills: string | null) => ({
  en: mailIn('en', 'Your payment did not go through', 'We couldn’t take your automatic payment.', ...(again
    ? ['We’ll try again in a few days, so there is nothing you need to do now.', bills && button('View your bills', bills, true), 'If your card has changed, please call us and we’ll update it.']
    : ['Your payment plan is paused for now.', bills && 'You can pay online whenever it suits you.', bills && button('Pay online', bills, true), 'Please call us, and we’ll help you set up your plan again.'])),
  es: mailIn('es', 'Su pago no se realizó', 'No pudimos hacer su pago automático.', ...(again
    ? ['Lo intentaremos de nuevo en unos días. No tiene que hacer nada por ahora.', bills && button('Ver sus facturas', bills, true), 'Si su tarjeta cambió, llámenos y la actualizaremos.']
    : ['Su plan de pagos está en pausa por ahora.', bills && 'Puede pagar en línea cuando guste.', bills && button('Pagar en línea', bills, true), 'Llámenos y le ayudaremos a activar su plan de nuevo.'])),
});

async function takeDue(ctx: Ctx, planId: string, day: string, out: { taken: number; failed: number; completed: number }): Promise<(() => Promise<void>) | null> {
    const plan = await get(ctx, 'payment_plan', planId); const memberId = String(plan.member_id); const dueOn = isoDate(plan.retry_on) ?? isoDate(plan.next_due);
    if (plan.status !== 'active' || !dueOn || String(dueOn) > day) return null;
    const account = await memberAccount(ctx, memberId).catch(ifMissing(null));
    const left = round2(n(plan.total) - n(plan.paid));
    const amount = round2(Math.min(n(plan.installment), left, Math.max(0, account?.balance ?? 0)));
    if (amount <= 0.005) { await update(ctx, 'payment_plan', plan.id, { status: 'completed', next_due: null, retry_on: null, end_reason: left <= 0.005 ? 'Paid in full.' : 'Nothing is owed.' }, 'Plan completed'); out.completed += 1; return null; }
    const starter = (plan.recorded_by ? await ctxForUser(ctx.agency.id, String(plan.recorded_by)) : null) ?? ctx;
    let result: RecordRow | null = null; let problem = '';
    // A charge that throws takes back only its own part, so the failure itself can still be recorded.
    try { result = await atOnce(() => chargeMethod(starter, { memberId, methodId: String(plan.method_id), amount, source: 'autopay', planId: plan.id, key: `${plan.id}:${isoDate(plan.next_due)}:${n(plan.failed_tries)}` }, true)); } catch (e) { problem = (e as Error).message; }
    if (result?.status === 'succeeded') {
      const paid = round2(n(plan.paid) + amount);
      const done = paid >= n(plan.total) - 0.005;
      await update(ctx, 'payment_plan', plan.id, { paid, failed_tries: 0, retry_on: null, next_due: done ? null : step(String(isoDate(plan.next_due)), String(plan.frequency)), status: done ? 'completed' : 'active', end_reason: done ? 'Paid in full.' : null }, `Automatic payment of ${amount.toFixed(2)} taken`);
      out.taken += 1; if (done) out.completed += 1;
      return null;
    }
    const tries = n(plan.failed_tries) + 1;
    const wait = RETRY_DAYS[tries - 1];
    const retryOn = wait === undefined ? null : new Date(Date.parse(`${day}T12:00:00Z`) + wait * 86_400_000).toISOString().slice(0, 10);
    await update(ctx, 'payment_plan', plan.id, { failed_tries: tries, retry_on: retryOn, status: retryOn ? 'active' : 'paused' }, `Automatic payment failed${problem || result?.failure_reason ? `: ${problem || result?.failure_reason}` : ''}`);
    out.failed += 1;
    return async () => {
    // The member is told, with no amount owed for what and no health detail; staff get a notice with the plan.
    const payer = await billTo(ctx, await get(ctx, 'member', memberId));
    const told = payer.kind === 'ask' ? { sent: false as const, reasons: [payer.why] } : await sendToPerson({ agencyId: ctx.agency.id, userId: null, to: payer.kind === 'guarantor' ? { helperId: String(payer.contact.id) } : { memberId }, channel: 'either', use: 'autopay_failed', about: { object: 'payment_plan', id: String(plan.id) }, key: `${plan.id}:${plan.next_due}:${tries}`, subject: { en: 'A payment did not go through', es: 'Un pago no se realizó' },
      words: { en: `Your automatic payment did not go through. ${retryOn ? 'We will try again in a few days.' : 'Your payment plan is paused.'} Please call us if your card has changed.`, es: `Su pago automático no se realizó. ${retryOn ? 'Lo intentaremos de nuevo en unos días.' : 'Su plan de pagos está en pausa.'} Llámenos si su tarjeta cambió.` },
      mail: failedMail(retryOn !== null, await paysOnline(ctx, payer.kind === 'guarantor' ? { object: 'member_contact', id: String(payer.contact.id) } : { object: 'member', id: memberId }) ? memberLink(ctx.agency, '/bills') : null) });
    const { notify } = await import('../messaging/notify.js');
    if (plan.recorded_by) await notify(ctx.agency.id, String(plan.recorded_by), { title: `Automatic payment failed on ${plan.number}`, body: `${retryOn ? `It will be tried again on ${retryOn}.` : 'All retries failed and the plan is paused. Call the member.'}${told.sent ? '' : ` The member wasn't notified. ${told.reasons[0] ?? ''}`}`, link: `/billing/member-accounts/${memberId}` }).catch(logFailure('Notice of a failed automatic payment'));
    };
}

/** Cards on file and plans for one member, for the account screen. Tokens are never returned. */
export async function memberPaymentSetup(ctx: Ctx, memberId: string) {
  if (!canSee(ctx)) throw forbidden('Your role does not include member accounts.');
  const methods = await rows(ctx, 'payment_method', 't.member_id = $2', [memberId], 'order by t.created_at desc');
  const plans = await rows(ctx, 'payment_plan', 't.member_id = $2', [memberId], 'order by t.created_at desc');
  return {
    processor: processorFor(ctx).status(), can_take: canTake(ctx),
    methods: methods.map((m) => ({ id: m.id, label: m.label, status: m.status, consent_at: m.consent_at, consent_how: m.consent_how ?? null, consent_text: m.consent_text ?? null, removed_at: m.removed_at ?? null, removed_reason: m.removed_reason ?? null })),
    plans: plans.map((p) => ({ id: p.id, number: p.number, method_id: p.method_id, total: n(p.total), installment: n(p.installment), frequency: p.frequency, start_date: isoDate(p.start_date), next_due: isoDate(p.next_due), retry_on: isoDate(p.retry_on), paid: n(p.paid), failed_tries: n(p.failed_tries), status: p.status, consent_how: p.consent_how ?? null, consent_text: p.consent_text ?? null, end_reason: p.end_reason ?? null })),
    consent: { card: CONSENT_CARD(ctx.agency.name) }, retry_days: RETRY_DAYS, limits: planLimits(ctx),
  };
}
export const planLimits = (ctx: Ctx) => { const s = memberBillingSettings(ctx); return { min_payment: s.planMinPayment, max_months: s.planMaxMonths, min_total: s.planMinTotal }; };
export const planConsentText = (ctx: Ctx, installment: number, frequency: string, total: number, start: string) => CONSENT_PLAN(ctx.agency.name, installment, frequency, total, start);

/** The hourly job: every agency that has member billing on. One agency's failure does not stop the others. */
export async function runAllDuePlans(): Promise<number> { let taken = 0; await onOneServer('automatic payments', async () => { taken = await runEveryAgency(); }); return taken; }
async function runEveryAgency(): Promise<number> {
  const agencies = await query<{ id: string }>(`select id from agency where settings #>> '{billing,memberBilling,on}' = 'true' and ${moduleOn('id', 'billing')}`);
  const { systemCtx } = await import('../workflow/store.js');
  let taken = 0;
  for (const a of agencies) await inAgency(a.id, async () => {
    const base = await systemCtx(a.id);
    const ctx = { ...base, can: () => true } as Ctx;
    try { taken += (await runDuePlans(ctx)).taken; } catch (e) { console.error('Automatic payments failed', a.id, e); }
  });
  return taken;
}
