// What is still open for a billing month, counted up to its last day, with what stayed open from earlier months. Each item is worked, or accepted with a note.
// An accepted item comes back the month after. Its note goes with it while nothing was added; a new one needs a new note. Precedent: the close checklist of the leading practice systems.
import { payerDaysSql } from './payer-rules.js';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { openTags } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest } from '../../lib/errors.js';
import { count, usMonth } from '../../lib/words.js';
import { registerDdl } from '../../platform/ddl.js';
import { agencyPicklists } from '../../platform/engine.js';
import { reconcile } from '../exchange/reconcile.js';
import { systemCtxFor } from '../workflow/store.js';
import { defineAction } from './access.js';
import { lastDay, nextMonth } from './month-figures.js';
import { billingSettings, logBilling, rows, today, type Row } from './store.js';

registerDdl(`create table if not exists billing_month_note (agency_id uuid not null references agency(id) on delete cascade, period text not null, item text not null, note text not null, open_count int not null, by_id text not null, by_name text not null, at timestamptz not null, primary key (agency_id, period, item))`);

export interface ItemNote { period: string; note: string; count: number; by: string; at: string }
export interface MonthItem {
  key: string; group: 'Services and charges' | 'Claims' | 'Payments' | 'Follow-up'; label: string; count: number; /** Of these, from before this month. */ earlier: number; parts?: Array<{ key: string; label: string; count: number }>;
  /** clear: nothing open. accepted: with a note this month. carried: accepted before, and nothing was added. open: to work or to accept. */
  state: 'clear' | 'accepted' | 'carried' | 'open'; note: ItemNote | null; done: boolean;
}
export const month = z.string({ error: 'Month is required.' }).regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Give the month as YYYY-MM.').describe('The month, YYYY-MM.');
/** Submissions get the file acknowledgment within a day or two. */
const ACK_DAYS = 2; const COMPARED_DAYS = 60;

async function counted(ctx: Ctx, from: string, to: string): Promise<Array<Pick<MonthItem, 'key' | 'group' | 'label' | 'count' | 'earlier' | 'parts'>>> {
  const s = billingSettings(ctx); const day = (column: string) => `agency_day(t.agency_id, ${column})`; const before = (days: number) => new Date(now().getTime() - days * 86_400_000).toISOString();
  const one = async (table: string, on: string, where: string, more: unknown[] = []) => (await query<{ count: number; earlier: number }>(`select count(*)::int as count, (count(*) filter (where ${on} < $2::date))::int as earlier from ${table} t where t.agency_id = $1 and ${on} <= $3::date and ${where}`, [ctx.agency.id, from, to, ...more]))[0]!;
  const live = 't.deleted_at is null'; const unbilled = `${live} and t.voided_at is null and t.claim_id is null`;
  const held = await query<{ reason: string; count: number; earlier: number }>(`select coalesce(t.hold_reason, 'other') as reason, count(*)::int as count, (count(*) filter (where t.service_date < $2::date))::int as earlier from o_service_line t where t.agency_id = $1 and ${live} and t.voided_at is null and t.status = 'held' and t.service_date <= $3::date group by 1 order by 2 desc, 1`, [ctx.agency.id, from, to]);
  const reasons = (await agencyPicklists(ctx.agency.id)).find((l) => l.key === 'hold_reason')?.options ?? []; const sum = (k: 'count' | 'earlier') => held.reduce((n, h) => n + h[k], 0);
  // Return files of the last 60 days, as in the monthly comparison (plan-contacts.ts).
  const files = await query<{ id: string; ends: string }>(`select f.id, f.period_end::text as ends from o_exchange_file f where f.agency_id = $1 and f.deleted_at is null and f.direction = 'outbound' and f.kind in ('ECM_RTF', 'CS_RTF') and not coalesce(f.practice, false) and f.payer_id is not null and f.status in ('generated', 'sent', 'acknowledged', 'accepted') and f.period_end <= $2::date and f.period_end > $2::date - $3::int`, [ctx.agency.id, to, COMPARED_DAYS]);
  const differ = { count: 0, earlier: 0 }; for (const f of files) { const n = (await reconcile(systemCtxFor(ctx.agency), f.id)).totals.differences; differ.count += n; if (f.ends < from) differ.earlier += n; }
  const notes = `${live} and t.superseded_by_id is null and t.error_at is null`;
  return [
    { key: 'unsigned_notes', group: 'Services and charges', label: 'Notes not signed', ...(await one('o_note', 't.service_date', `${notes} and t.status in ('draft', 'pending_cosign')`)) },
    { key: 'notes_without_charge', group: 'Services and charges', label: 'Signed billable notes with no charge', ...(await one('o_note', 't.service_date', `${notes} and t.status in ('signed', 'amended') and coalesce(t.billable, false) and not exists (select 1 from o_service_line l where l.note_id = t.id and l.deleted_at is null)`)) },
    ...(s.chargeApproval ? [{ key: 'charges_to_approve', group: 'Services and charges' as const, label: 'Charges to review', ...(await one('o_service_line', 't.service_date', `${unbilled} and t.status in ('ready', 'encounter_only') and t.approved_at is null`)) }] : []),
    { key: 'held_charges', group: 'Services and charges', label: 'Charges on hold', count: sum('count'), earlier: sum('earlier'), parts: held.map((h) => ({ key: h.reason, label: reasons.find((o) => o.value === h.reason)?.label ?? 'Other', count: h.count })) },
    { key: 'ready_charges', group: 'Services and charges', label: 'Charges ready but not on a claim', ...(await one('o_service_line', 't.service_date', `${unbilled} and t.status in ('ready', 'encounter_only')${s.chargeApproval ? ' and t.approved_at is not null' : ''}`)) },
    { key: 'open_funding_flags', group: 'Services and charges', label: 'Possible duplicate funding', ...(await one('o_funding_flag', day('t.raised_at'), `${live} and t.status in ('open', 'proposed', 'approved')`)) },
    { key: 'draft_claims', group: 'Claims', label: 'Draft claims', ...(await one('o_claim', 't.service_from', `${live} and t.status = 'draft'`)) },
    { key: 'approved_not_sent', group: 'Claims', label: 'Approved claims not submitted', ...(await one('o_claim', 't.service_from', `${live} and t.status = 'approved'`)) },
    { key: 'no_acknowledgment', group: 'Claims', label: `Submitted claim files with no acknowledgment after ${count(ACK_DAYS, 'day')}`, ...(await one('o_claim_submission', day('t.sent_at'), `${live} and t.status = 'transmitted' and t.interchange_control is not null and t.sent_at < $4::timestamptz and exists (select 1 from o_claim c where c.id = t.claim_id and c.status = 'submitted')`, [before(ACK_DAYS)])) },
    { key: 'rejected_claims', group: 'Claims', label: 'Rejected claims not corrected', ...(await one('o_claim', 't.service_from', `${live} and t.status = 'rejected'`)) },
    { key: 'no_response', group: 'Claims', label: `Sent claims with no answer after ${count(s.noResponseDays, 'day')}`, ...(await one('o_claim', day('t.submitted_at'), `${live} and t.status in ('submitted', 'accepted') and t.submitted_at < $4::timestamptz - make_interval(days => ${payerDaysSql('no_response', 't.payer_id', 'agency_day($1, $4::timestamptz)', '$5')})`, [before(0), s.noResponseDays])) },
    { key: 'return_files', group: 'Claims', label: 'Differences between plan return files and billing', ...differ },
    { key: 'unposted_remittance_lines', group: 'Payments', label: 'Remittance lines not posted or not matched', ...(await one('o_remittance_line', '(select r.payment_date from o_remittance r where r.id = t.remittance_id)', `${live} and not coalesce(t.posted, false)`)) },
    { key: 'unreconciled_remittances', group: 'Payments', label: 'Remittances not matched to a bank deposit', ...(await one('o_remittance', 't.payment_date', `${live} and coalesce(t.status, 'new') <> 'reconciled'`)) },
    { key: 'open_payment_batches', group: 'Payments', label: 'Payment batches not posted', ...(await one('o_payment_batch', 't.deposit_date', `${live} and t.status = 'open'`)) },
    { key: 'unapplied_credits', group: 'Payments', label: 'Payer money on no charge', ...(await one('payer_credit', 't.received_on', 't.left_amount > 0.004')) },
    { key: 'pending_write_offs', group: 'Payments', label: 'Write-offs waiting for approval', ...(await one('o_billing_transaction', 't.posted_on', `${live} and t.type = 'write_off' and t.status = 'pending_approval'`)) },
    { key: 'open_follow_up', group: 'Follow-up', label: 'Open rejections, denials and underpayments', ...(await one('o_work_item', 't.received_on', `${live} and t.status not in ('resolved', 'written_off')`)) },
    { key: 'open_overpayments', group: 'Follow-up', label: 'Open overpayments', ...(await one('o_overpayment_case', 't.identified_on', `${live} and t.status in ('open', 'confirmed', 'notice_sent')`)) },
  ];
}

export async function monthRecord(ctx: Ctx, period: string): Promise<Row | null> { return (await rows(ctx, 'billing_period', 't.period = $2', [period], 'limit 1'))[0] ?? null; }
/** The checklist of a month. A closed month shows it as it was closed. */
export async function periodChecklist(ctx: Ctx, period: string) {
  if (!month.safeParse(period).success) throw badRequest('Give the month as YYYY-MM, for example 2026-12.');
  const from = `${period}-01`; const to = lastDay(period); const record = await monthRecord(ctx, period);
  const base = { period, from, to, status: String(record?.status ?? 'open'), closedAt: (record?.closed_at as string) ?? null, closedBy: (record?.closed_by as string) ?? null, acceptedExceptions: (record?.accepted_exceptions as string) ?? null };
  if (record?.status === 'closed') { const items = ((record.checklist ?? []) as MonthItem[]).map((i) => ({ ...i, state: i.state ?? (i.done ? 'clear' : 'accepted'), note: i.note ?? null, earlier: i.earlier ?? 0 })) as MonthItem[]; return { ...base, ready: true, items }; }
  const list = await openTags('billing', () => counted(ctx, from, to));
  const notes = await query<ItemNote & { item: string }>(`select distinct on (item) item, period, note, open_count as count, by_name as by, at from billing_month_note where agency_id = $1 and period <= $2 order by item, period desc`, [ctx.agency.id, period]);
  const items = list.map((i): MonthItem => {
    const found = notes.find((n) => n.item === i.key); const note = found ? { period: found.period, note: found.note, count: found.count, by: found.by, at: new Date(found.at).toISOString() } : null; const covered = note !== null && i.count <= note.count;
    // A note of an earlier month counts only while everything that is open was open then.
    const state = i.count === 0 ? 'clear' : covered && note.period === period ? 'accepted' : covered && i.count === i.earlier ? 'carried' : 'open';
    return { ...i, state, note, done: state !== 'open' };
  });
  return { ...base, ready: items.every((i) => i.done), items };
}
/** The closed month that closed this one with it: closing covers every month before. */
export async function closedWith(ctx: Ctx, period: string): Promise<string | null> { return ((await rows(ctx, 'billing_period', `t.period > $2 and t.status = 'closed'`, [period], 'order by t.period limit 1'))[0]?.period as string) ?? null; }
const mayWork = async (ctx: Ctx, period: string) => { if ((await monthRecord(ctx, period))?.status === 'closed' || (await closedWith(ctx, period))) throw badRequest(`${usMonth(`${period}-01`)} is closed.`); };

defineAction({
  name: 'accept_month_item', title: 'Accept an open item of a month', effect: 'change', permission: ['billing.close_period'], description: 'Accepts an open item of the month-end checklist as it stands, with a note. If more is added after that, it needs a new note.',
  input: z.object({ period: month, item: z.string({ error: 'Item is required.' }).max(60).describe('The key of the checklist item.'), note: z.string({ error: 'Note is required.' }).trim().min(3, 'Note is required.').max(1000).describe('Why the item can stay open.') }),
  run: async (ctx, i) => {
    await mayWork(ctx, i.period); if (`${i.period}-01` > today(ctx)) throw badRequest('This month has not started.'); const item = (await periodChecklist(ctx, i.period)).items.find((x) => x.key === i.item); if (!item) throw badRequest('This is not an item of the checklist.'); if (!item.count) throw badRequest('Nothing is open here any more.');
    await query(`insert into billing_month_note (agency_id, period, item, note, open_count, by_id, by_name, at) values ($1,$2,$3,$4,$5,$6,$7,$8) on conflict (agency_id, period, item) do update set note = excluded.note, open_count = excluded.open_count, by_id = excluded.by_id, by_name = excluded.by_name, at = excluded.at`, [ctx.agency.id, i.period, i.item, i.note, item.count, ctx.user.id, ctx.user.name, now()]);
    await logBilling(ctx, `Accepted for ${usMonth(`${i.period}-01`)}: ${item.label} (${item.count})`, 'billing_period', undefined, i.note); return { item: i.item, count: item.count };
  },
});
defineAction({
  name: 'reopen_month_item', title: 'Take back an accepted item', effect: 'change', permission: ['billing.close_period'], description: 'Takes back the note of an accepted item, so that it has to be worked or accepted again.',
  input: z.object({ period: month, item: z.string({ error: 'Item is required.' }).max(60).describe('The key of the checklist item.') }),
  run: async (ctx, i) => { await mayWork(ctx, i.period); const [gone] = await query<{ note: string }>(`delete from billing_month_note where agency_id = $1 and period = $2 and item = $3 returning note`, [ctx.agency.id, i.period, i.item]); if (!gone) throw badRequest('This item was not accepted this month.'); await logBilling(ctx, `Acceptance taken back for ${usMonth(`${i.period}-01`)}: ${i.item.replace(/_/g, ' ')}`, 'billing_period', undefined, gone.note); return { item: i.item }; },
});
export { nextMonth };
