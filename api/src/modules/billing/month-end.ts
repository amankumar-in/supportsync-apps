// Closing the month, in order, and the totals an accounting package takes in. No member detail leaves with the export.
import { z } from 'zod';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest } from '../../lib/errors.js';
import './rights.js';
import { registerDdl } from '../../platform/ddl.js';
import { defineAction, fieldError } from './access.js';
import { audit } from '../../platform/audit.js';
import { closePeriod, periodChecklist, reopenPeriod } from './reports.js';
import { billingSettings, round2, rows, saveBillingSettings, today } from './store.js';

// Closing the month became a right of its own: roles that could write off balances keep it. Once per agency.
registerDdl(`with todo as (insert into startup_step (key, agency_id) select 'billing_close_period', id from agency where created_at < '2026-12-24' on conflict do nothing returning agency_id)
   update role set permissions = array_append(permissions, 'billing.close_period') where agency_id in (select agency_id from todo) and 'billing.write_off' = any(permissions) and not 'billing.close_period' = any(permissions)`);

const next = (period: string) => { const [y, m] = period.split('-').map(Number); return m === 12 ? `${y! + 1}-01` : `${y}-${String(m! + 1).padStart(2, '0')}`; };
const month = z.string({ error: 'Month is required.' }).regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Give the month as YYYY-MM.').describe('The month, YYYY-MM.');
export const ACCOUNTS = ['receivable', 'revenue', 'cash', 'contractual', 'write_off', 'other_adjustment'] as const;
export type AccountMap = Partial<Record<(typeof ACCOUNTS)[number], string>>;

/** Months in order: once one is closed the next to close is the one after it, and only the latest closed one opens again. */
async function lastClosed(ctx: Ctx): Promise<string | null> { return ((await rows(ctx, 'billing_period', `t.status = 'closed'`, [], 'order by t.period desc limit 1'))[0]?.period as string) ?? null; }

defineAction({
  name: 'list_billing_months', title: 'List billing months', effect: 'read', permission: ['reports.view'], description: 'Lists the last 24 months with whether each is open or closed, by whom, and which one closes next.', input: z.object({}),
  run: async (ctx) => {
    const known = await rows(ctx, 'billing_period', 'true', [], 'order by t.period desc');
    const last = await lastClosed(ctx); const now = today(ctx).slice(0, 7);
    const [first] = await query<{ m: string | null }>(`select to_char(min(d), 'YYYY-MM') as m from (select min(service_date) as d from o_service_line where agency_id = $1 and deleted_at is null union all select min(posted_on) from o_billing_transaction where agency_id = $1 and deleted_at is null) x`, [ctx.agency.id]);
    const months: string[] = []; const floor = Number(now.slice(0, 4)) - 2 + now.slice(4);
    for (let p = [first?.m ?? now, floor].sort().pop()!; p <= now; p = next(p)) months.unshift(p);
    return { next_to_close: last ? next(last) : null, last_closed: last, months: months.map((p) => { const r = known.find((k) => k.period === p); return { period: p, status: r?.status === 'closed' ? 'closed' : p === now ? 'current' : 'open', closed_by: r?.closed_by ?? null, closed_at: r?.closed_at ?? null, reopen_reason: r?.status === 'open' ? r?.reopen_reason ?? null : null }; }) };
  },
});
defineAction({ name: 'check_month_close', title: 'Check month before closing', effect: 'read', permission: ['reports.view'], description: 'Counts what is still open for a month: held charges, unsent claims, unposted payments, unmatched deposits and so on.', input: z.object({ period: month }), run: (ctx, i) => periodChecklist(ctx, i.period) });
defineAction({
  name: 'close_billing_month', title: 'Close month', effect: 'change', permission: ['billing.close_period'], description: 'Closes a month, so nothing can be posted with a date in it. Months close in order. Anything still open needs a reason why it is accepted.', input: z.object({ period: month, accepted_exceptions: z.string().trim().max(4000).optional().describe('Why the open items are accepted. Required when any are left.') }),
  run: async (ctx, i) => {
    const last = await lastClosed(ctx);
    if (last && i.period > next(last)) throw badRequest(`Close ${next(last)} first.`);
    if (last && i.period < last) throw badRequest(`${last} is already closed. Months close in order.`);
    return { period: await closePeriod(ctx, i.period, i.accepted_exceptions ?? null) };
  },
});
defineAction({
  name: 'reopen_billing_month', title: 'Reopen month', effect: 'change', permission: ['billing.close_period'], description: 'Opens the latest closed month again, with a reason. The person who closed it cannot reopen it where two people are required.', input: z.object({ period: month, reason: z.string({ error: 'Reason is required.' }).trim().min(3, 'Reason is required.').max(500).describe('Why the month is opened again.') }),
  run: async (ctx, i) => { const last = await lastClosed(ctx); if (last && i.period !== last) throw badRequest(`Only the latest closed month (${last}) can be reopened.`); return { period: await reopenPeriod(ctx, i.period, i.reason) }; },
});

const cell = (v: unknown) => { const s = String(v ?? ''); return /[",\n]/.test(s) || /^[=+@]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export interface LedgerTotal { payer: string; program: string; billed: number; paid: number; contractual: number; other: number; written_off: number; outstanding: number }
/** Totals of one month by payer and program: charges by date of service, money by posting date, balance as of the last day. A restricted program keeps its name in a total, unless the total is one member's. */
export async function monthTotals(ctx: Ctx, period: string): Promise<LedgerTotal[]> {
  const from = `${period}-01`; const to = `${next(period)}-01`;
  const list = await query<LedgerTotal>(`
    with money as (
      select l.payer_id, l.program_id, 0::numeric as billed, sum(t.amount) filter (where t.type in ('payment', 'recoupment', 'patient_payment', 'refund') and t.posted_on >= $2::date) as paid, sum(t.amount) filter (where t.type = 'adjustment' and t.posted_on >= $2::date) as contractual,
             sum(t.amount) filter (where t.type = 'other_adjustment' and t.posted_on >= $2::date) as other, sum(t.amount) filter (where t.type = 'write_off' and t.posted_on >= $2::date) as written_off, -sum(t.amount) filter (where t.type in ('payment', 'recoupment', 'patient_payment', 'refund', 'adjustment', 'other_adjustment', 'write_off')) as outstanding
        from o_billing_transaction t join o_service_line l on l.id = t.service_line_id where t.agency_id = $1 and t.deleted_at is null and t.status = 'posted' and t.posted_on < $3::date group by 1, 2
      union all
      select payer_id, program_id, sum(charge) filter (where service_date >= $2::date), 0, 0, 0, 0, sum(charge) from o_service_line where agency_id = $1 and deleted_at is null and voided_at is null and status in ('on_claim', 'paid', 'denied', 'member_bill', 'written_off') and service_date < $3::date group by 1, 2),
    people as (
      select payer_id, program_id, count(distinct member_id) as ever, count(distinct member_id) filter (where here) as here from (
        select l.payer_id, l.program_id, l.member_id, t.posted_on >= $2::date as here from o_billing_transaction t join o_service_line l on l.id = t.service_line_id where t.agency_id = $1 and t.deleted_at is null and t.status = 'posted' and t.posted_on < $3::date
        union all select payer_id, program_id, member_id, service_date >= $2::date from o_service_line where agency_id = $1 and deleted_at is null and voided_at is null and status in ('on_claim', 'paid', 'denied', 'member_bill', 'written_off') and service_date < $3::date) one group by 1, 2)
    select coalesce(p.name, 'Member') as payer, case when g.record_tag is not null and (w.ever = 1 or w.here = 1) then 'Restricted' else coalesce(g.name, 'No program') end as program, coalesce(sum(billed), 0)::float as billed, coalesce(sum(paid), 0)::float as paid, coalesce(sum(contractual), 0)::float as contractual, coalesce(sum(other), 0)::float as other, coalesce(sum(written_off), 0)::float as written_off, coalesce(sum(outstanding), 0)::float as outstanding
      from money x left join o_payer p on p.id = x.payer_id left join o_program g on g.id = x.program_id left join people w on w.payer_id is not distinct from x.payer_id and w.program_id = x.program_id group by 1, 2 order by 1, 2`, [ctx.agency.id, from, to]);
  return list.map((r) => ({ ...r, billed: round2(r.billed), paid: round2(r.paid), contractual: round2(r.contractual), other: round2(r.other), written_off: round2(r.written_off), outstanding: round2(r.outstanding) })).filter((r) => r.billed || r.paid || r.contractual || r.other || r.written_off || r.outstanding);
}
defineAction({
  name: 'export_accounting', title: 'Export for accounting', effect: 'final', permission: ['reports.view', 'data.export'], description: 'Makes a file of one closed month’s totals by payer and program, or a balanced journal entry with the agency’s account numbers. No member detail.',
  input: z.object({ period: month, format: z.enum(['totals', 'journal']).default('totals').describe('totals: one row per payer and program. journal: debits and credits by account, which QuickBooks, Sage Intacct and most packages import.') }),
  run: async (ctx, i) => {
    const status = (await rows(ctx, 'billing_period', 't.period = $2', [i.period], 'limit 1'))[0]?.status;
    if (status !== 'closed') throw badRequest('Close the month before exporting it.');
    const totals = await monthTotals(ctx, i.period); const last = new Date(Date.parse(`${next(i.period)}-01T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
    let lines: unknown[][];
    if (i.format === 'totals') lines = [['Month', 'Payer', 'Program', 'Billed', 'Paid', 'Contractual adjustments', 'Other adjustments', 'Written off', 'Ledger balance'], ...totals.map((t) => [i.period, t.payer, t.program, t.billed.toFixed(2), t.paid.toFixed(2), t.contractual.toFixed(2), t.other.toFixed(2), t.written_off.toFixed(2), t.outstanding.toFixed(2)])];
    else {
      const map = ((billingSettings(ctx) as unknown as { accounts?: AccountMap }).accounts ?? {});
      const missing = ACCOUNTS.filter((a) => !map[a]?.trim());
      if (missing.length) throw fieldError('format', 'Enter every account number first.');
      lines = [['Journal No', 'Journal Date', 'Account', 'Debits', 'Credits', 'Memo', 'Class']];
      const put = (account: string, amount: number, memo: string, cls: string) => { if (Math.abs(amount) > 0.004) lines.push([`SS-${i.period}`, last, account, amount > 0 ? amount.toFixed(2) : '', amount < 0 ? (-amount).toFixed(2) : '', memo, cls]); };
      for (const t of totals) for (const [amount, debit, credit, what] of [[t.billed, map.receivable!, map.revenue!, 'Charges'], [t.paid, map.cash!, map.receivable!, 'Payments'], [t.contractual, map.contractual!, map.receivable!, 'Contractual adjustments'], [t.other, map.other_adjustment!, map.receivable!, 'Other adjustments'], [t.written_off, map.write_off!, map.receivable!, 'Write-offs']] as const) { put(debit, amount, `${what}: ${t.payer}`, t.program); put(credit, -amount, `${what}: ${t.payer}`, t.program); }
    }
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', object: 'billing_period', summary: `Exported ${i.period} for accounting (${i.format})`, ip: ctx.ip });
    return { file_name: `accounting-${i.period}-${i.format}.csv`, csv: lines.map((l) => l.map(cell).join(',')).join('\r\n'), rows: lines.length - 1 };
  },
});
defineAction({
  name: 'save_accounting_accounts', title: 'Save accounting accounts', effect: 'change', permission: ['setup.agency'], description: 'Saves the account numbers used in the accounting journal export.',
  input: z.object(Object.fromEntries(ACCOUNTS.map((a) => [a, z.string({ error: 'Account is required.' }).trim().min(1, 'Account is required.').max(60).describe(`Account for ${a.replace(/_/g, ' ')}.`)])) as Record<(typeof ACCOUNTS)[number], z.ZodString>),
  run: async (ctx, i) => { await saveBillingSettings(ctx, { accounts: i } as never); return { accounts: i }; },
});
