// What a member owed or had to their credit in the prior system, taken over on the day of the change as opening entries of the ledger (MIGR-060).
// An opening entry is never edited: a payment, a write-off or a reversal is an entry of its own that names it (`opening_id`). It stands beside the charges and in no
// revenue, claim or receivable of a month. Precedent: opening balances in QuickBooks and the account balance forward of Tebra.
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { conflict } from '../../lib/errors.js';
import { assertPeriodOpen } from './posting.js';
import { create, round2, today, update } from './store.js';

export const OPENING_WORDS = 'Opening balance from prior system'; export const OPENING_FOR_MEMBER = { en: 'Balance from our previous billing system', es: 'Saldo de nuestro sistema de facturación anterior' };
export interface Opening { id: string; number: string; reference: string | null; system: string | null; origin_on: string | null; posted_on: string; share: number; paid: number; written_off: number; /** The last write-off that can be reversed. */ write_off_id: string | null }

/** The opening balances of a member as they stand: what was taken over, less write-offs and reversals, and what the member paid on them. */
export const openingsOf = async (agencyId: string, memberId: string): Promise<Opening[]> => (await query<Opening>(
  `select o.id, o.number, o.reference, o.notes as system, o.origin_on::text as origin_on, o.posted_on::text as posted_on, (o.amount + coalesce(x.moved, 0))::float as share, coalesce(x.paid, 0)::float as paid, coalesce(x.written_off, 0)::float as written_off, (select w.id from o_billing_transaction w where w.agency_id = o.agency_id and w.opening_id = o.id and w.type = 'write_off' and w.status = 'posted' and w.reverses_id is null and w.deleted_at is null and not exists (select 1 from o_billing_transaction v where v.agency_id = o.agency_id and v.reverses_id = w.id and v.status = 'posted') order by w.created_at desc limit 1) as write_off_id from o_billing_transaction o
     left join lateral (select sum(case when t.type = 'opening_balance' then t.amount when t.type = 'write_off' then -t.amount else 0 end) as moved, sum(t.amount) filter (where t.type in ('patient_payment', 'refund')) as paid, sum(t.amount) filter (where t.type = 'write_off') as written_off
       from o_billing_transaction t where t.agency_id = o.agency_id and t.opening_id = o.id and t.status = 'posted' and t.deleted_at is null) x on true
    where o.agency_id = $1 and o.member_id = $2 and o.type = 'opening_balance' and o.opening_id is null and o.status = 'posted' and o.deleted_at is null order by coalesce(o.origin_on, o.posted_on), o.number`, [agencyId, memberId])).map((o) => ({ ...o, share: round2(o.share), paid: round2(o.paid) })).filter((o) => o.share !== 0 || o.paid !== 0 || o.write_off_id);

const OWN = `i.agency_id = $1 and i.type = 'balance' and i.payer_id is null and i.legacy_claim_id is null and i.member_id is not null and i.deleted_at is null and i.status <> 'resolved' and coalesce(i.amount, 0) <> 0`;
/** On the day of the change every open member balance of the migration becomes an opening entry, and money the member had left there becomes credit here. Runs inside the transaction of the cutover; a second run finds nothing. */
export async function postOpenings(ctx: Ctx, projectId: string, system: string): Promise<number> {
  const items = await query<{ id: string; member_id: string; amount: number; reference: string | null; number: string; service_date: string | null }>(`select i.id, i.member_id, i.amount::float as amount, i.reference, i.number, i.service_date::text as service_date from o_legacy_open_item i where ${OWN} and i.id in (select record_id::uuid from mig_record where project_id = $2 and object = 'legacy_open_item') order by i.number`, [ctx.agency.id, projectId]); if (!items.length) return 0;
  const day = today(ctx); await assertPeriodOpen(ctx, day);
  for (const i of items) {
    const base = { status: 'posted', posted_on: day, member_id: i.member_id, reference: i.reference ?? i.number, reason_text: OPENING_WORDS, origin_on: i.service_date, opening: true, opening_item_id: i.id, notes: system };
    await create(ctx, 'billing_transaction', i.amount > 0 ? { ...base, type: 'opening_balance', amount: round2(i.amount) } : { ...base, type: 'member_credit', amount: round2(-i.amount) });
    await update(ctx, 'legacy_open_item', i.id, { status: 'resolved', outcome: 'opening_balance' }, 'Taken over into the ledger');
  }
  return items.length;
}
/** The change of system is taken back with a run: the opening entries are reversed and their items open again. Refused once money moved on one of them. */
export async function takeBackOpenings(ctx: Ctx, projectId: string): Promise<void> {
  const made = await query<{ id: string; number: string; type: string; amount: number; member_id: string; item: string; used: boolean }>(
    `select t.id, t.number, t.type, t.amount::float as amount, t.member_id, i.id as item, case when t.type = 'opening_balance' then exists (select 1 from o_billing_transaction x where x.agency_id = $1 and x.opening_id = t.id and x.deleted_at is null and x.status in ('posted', 'pending_approval'))
         else (select coalesce(sum(x.amount), 0) from o_billing_transaction x where x.agency_id = $1 and x.member_id = t.member_id and x.type = 'member_credit' and x.status = 'posted' and x.deleted_at is null) - (select coalesce(sum(r.amount), 0) from o_member_refund r where r.agency_id = $1 and r.member_id = t.member_id and r.deleted_at is null and r.status in ('requested', 'approved')) < (select sum(y.amount) from o_billing_transaction y where y.agency_id = $1 and y.member_id = t.member_id and y.type = 'member_credit' and y.opening and y.status = 'posted' and y.deleted_at is null) - 0.005 end as used
       from o_legacy_open_item i join mig_record m on m.record_id::uuid = i.id and m.project_id = $2 and m.object = 'legacy_open_item' join o_billing_transaction t on t.agency_id = $1 and t.opening and t.reverses_id is null and t.opening_item_id = i.id and t.deleted_at is null and not exists (select 1 from o_billing_transaction v where v.agency_id = $1 and v.reverses_id = t.id and v.deleted_at is null)
      where i.agency_id = $1 and i.outcome = 'opening_balance' and i.deleted_at is null`, [ctx.agency.id, projectId]); if (!made.length) return;
  const used = made.filter((t) => t.used); if (used.length) throw conflict(`Payments, write-offs or refunds were already posted on ${used.length === 1 ? 'an opening balance' : `${used.length} opening balances`} (${used.slice(0, 5).map((t) => t.number).join(', ')}), so this run can no longer be rolled back.`);
  const day = today(ctx); await assertPeriodOpen(ctx, day);
  for (const t of made) {
    await create(ctx, 'billing_transaction', { status: 'posted', type: t.type, amount: round2(-t.amount), posted_on: day, member_id: t.member_id, reason_text: `Reversal: ${OPENING_WORDS}`, reverses_id: t.id, opening: true, ...(t.type === 'opening_balance' ? { opening_id: t.id } : {}) });
    await update(ctx, 'legacy_open_item', t.item, { status: 'open', outcome: null }, 'The change of system was taken back');
  }
}
