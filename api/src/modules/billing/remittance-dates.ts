// The days of a remittance. A payment date may lie in the future (the payer sends the advice before the money), so it is never the day the file came in and never
// what a last day counts from on its own. Contracts count from the date of the remittance (BILL-023, BILL-213): the earliest of the day the payer made it, the day
// we received it and the payment date is used, so that a missing or late date can only make a last day earlier, never too late.
import { query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { addDays, agencyDay } from '../../lib/agency-date.js';
import { systemCtx } from '../workflow/store.js';
import { parse835 } from './edi835.js';
import { ways } from './denials.js';
import { isoDate, type Row, update } from './store.js';

export const remittanceDay = (r: { issued_on?: unknown; received_on?: unknown; payment_date?: unknown }): string | null => [r.issued_on, r.received_on, r.payment_date].map((d) => isoDate(d)).filter((d): d is string => Boolean(d)).sort()[0] ?? null;

const produced = (raw: unknown): string | null => { if (typeof raw !== 'string' || !raw) return null; try { return parse835(raw)[0]?.productionDate ?? null; } catch { return null; /* a file that cannot be read any more names no date */ } };

/**
 * Remittances and follow-up items from before both days were kept: the payment date stood for the day received, and last days counted from it. Runs at start, once for
 * each record. A last day that a person set, or that follows a dispute or an appeal already sent, stays as it is.
 */
export async function repairRemittanceDates(): Promise<{ remittances: number; items: number }> {
  let remittances = 0; let items = 0; const ctxs = new Map<string, Awaited<ReturnType<typeof systemCtx>>>(); const ctxOf = async (id: string) => { if (!ctxs.has(id)) ctxs.set(id, await systemCtx(id)); return ctxs.get(id)!; };
  for (const r of await query<Row>(`select id, agency_id, created_at, raw_835 from o_remittance where received_on is null and deleted_at is null`)) await inAgency(r.agency_id, async () => {
    await query(`update o_remittance set received_on = $2, issued_on = $3 where id = $1`, [r.id, agencyDay(await ctxOf(r.agency_id), r.created_at), produced(r.raw_835)]); remittances += 1;
  });
  for (const w of await query<Row>(
    `select w.*, r.received_on as r_received, r.issued_on as r_issued, r.payment_date as r_paid, exists (select 1 from denial_step s where s.work_item_id = w.id) as sent,
            (select k.dispute_days from o_claim c join o_payer_contract k on k.id = c.contract_id where c.id = w.claim_id) as dispute_days from o_work_item w join o_remittance_line l on l.id = w.remittance_line_id join o_remittance r on r.id = l.remittance_id
      where w.notice_on is null and w.deleted_at is null`)) await inAgency(w.agency_id, async () => {
    const ctx = await ctxOf(w.agency_id); const notice = remittanceDay({ issued_on: w.r_issued, received_on: w.r_received, payment_date: w.r_paid }); if (!notice) return;
    const nearest = async (item: Row) => (await ways(ctx, item, [])).ways.filter((x) => x.deadline && (w.type === 'denial' || x.key !== 'correct')).sort((a, b) => a.deadline!.localeCompare(b.deadline!))[0];
    const fixed = { ...w, received_on: isoDate(w.r_received), notice_on: notice }; const was = await nearest({ ...w, notice_on: null }); const is = await nearest(fixed);
    const open = !w.sent && !['resolved', 'written_off'].includes(String(w.status)) && Boolean(w.deadline); const ours = open && was && isoDate(w.deadline) === was.deadline;
    // Without a rule on the charge's contract, the claim's own dispute days gave the date.
    const plain = open && !was && w.dispute_days && w.received_on && addDays(isoDate(w.received_on)!, Number(w.dispute_days)) === isoDate(w.deadline) ? addDays(notice, Number(w.dispute_days)) : null;
    await update(ctx, 'work_item', String(w.id), { received_on: fixed.received_on, notice_on: notice, ...(plain ? { deadline: plain, deadline_alert_stage: 0 } : ours && is ? { deadline: is.deadline, deadline_basis: `${is.label}: ${is.basis}`, deadline_alert_stage: 0 } : {}) }, 'Counted from the remittance date, not from the payment date'); items += 1;
  });
  return { remittances, items };
}
