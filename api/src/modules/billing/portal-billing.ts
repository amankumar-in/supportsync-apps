// What a member sees about money in the member portal (BILL-253): what they owe, their statements and receipts, and a
// way to pay. Shown only where member billing is on. A member never sees a payer's rate, what a plan paid, or any
// charge for a Medi-Cal service; a helper sees this page only when their access includes bills and payments.
import { query } from '../../db/client.js';
import { badRequest, notFound } from '../../lib/errors.js';
import type { Ctx } from '../../lib/context.js';
import { assertAllowed, episodeRules, type View } from '../portal/service.js';
import { ctxForUser } from '../reports/store.js';
import { systemCtxFor } from '../workflow/store.js';
import { memberAccount, memberBillingSettings, whyNotMemberBillable } from './member-billing.js';
import { processorFor, startPayment } from './processor.js';
import type { StatementContent } from './statements.js';
import { isoDate, n, rows } from './store.js';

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
  const lines = await query<{ id: string; episode_id: string | null; restricted: boolean }>(`select id, episode_id, coalesce(cardinality(restricted_diagnoses), 0) > 0 as restricted from o_service_line where agency_id = $1 and member_id = $2 and deleted_at is null`, [view.agency.id, view.member.id]);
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
  const names = await query<{ code: string; name: string }>(`select distinct on (code) code, name from o_service_code where agency_id = $1 and deleted_at is null order by code, standard desc nulls last`, [view.agency.id]);
  const statements = await rows(ctx, 'member_statement', `t.member_id = $2 and t.status = 'sent' and t.deliveries @> '[{"how":"portal"}]'::jsonb`, [view.member.id], 'order by t.statement_date desc limit 24');
  const receipts = await rows(ctx, 'member_receipt', `t.member_id = $2 and t.status <> 'voided'`, [view.member.id], 'order by t.received_on desc limit 24');
  // Nothing at all for a member who was never billed: the page then says so in one line.
  const { open, partial } = await byEpisode(view);
  const lines = account.lines.filter((l) => l.owes > 0.005 && open(l.id));
  const owes = partial ? Math.round(lines.reduce((sum, l) => sum + l.owes, 0) * 100) / 100 : account.owes;
  return {
    available: true as const, owes, credit: partial ? 0 : account.unapplied_credit, balance: partial ? owes : Math.max(0, account.balance),
    charges: lines.map((l) => ({ id: l.id, date: l.service_date, what: names.find((c) => c.code === l.code)?.name ?? 'Service', you_owe: l.owes })),
    statements: (partial ? [] : statements).map((s) => ({ id: s.id, number: s.number, date: isoDate(s.statement_date), amount_due: Math.max(0, n(s.balance)) })),
    receipts: (partial ? [] : receipts).map((r) => ({ number: r.number, date: isoDate(r.received_on), amount: n(r.amount), how: r.method })),
    can_pay: !partial && processorFor(ctx).connected && account.balance > 0.005, test: processorFor(ctx).test,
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
    charges: c.charges.map((l) => ({ date: l.service_date, what: l.description, you_paid: l.you_paid, you_owe: l.you_owe })), payments: c.payments,
  };
}

/** Starts a payment from the portal. The member is sent to the processor's page; nothing is posted until it answers. */
export async function portalPay(view: View, amount: number) {
  const read = await reader(view);
  if (!memberBillingSettings(read).on) throw badRequest('Online payment is not available.');
  await assertAllowed(view, { scope: 'billing' }, 'bills and payments');
  if ((await byEpisode(view)).partial) throw badRequest(view.lang === 'es' ? 'Llame a la oficina para pagar.' : 'Call the office to pay.');
  const account = await memberAccount(read, view.member.id);
  if (!(amount > 0) || amount > account.balance + 0.005) throw badRequest(`You can pay up to $${Math.max(0, account.balance).toFixed(2)}.`);
  // The payment is recorded under a person of the agency who posts payments, so it has an owner on the staff side.
  const [poster] = await query<{ user_id: string }>(`select m.user_id from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' and (r.permissions @> array['billing.post']::text[] or r.permissions @> array['*']::text[]) order by m.created_at limit 1`, [view.agency.id]);
  const ctx = poster ? await ctxForUser(view.agency.id, poster.user_id) : null;
  if (!ctx) throw badRequest('Online payment is not available right now. Please call the office.');
  const { url, test } = await startPayment(ctx, { memberId: view.member.id, amount, source: 'portal' });
  return { url, test };
}
