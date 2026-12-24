// Asthma remediation, item by item: approved with its amount and dates, installed only after written notice where the home is changed for good, and open until all of it is delivered (PROG-169, PROG-170).
import { query } from '../../db/client.js';
import { badRequest } from '../../lib/errors.js';
import type { HookContext } from '../../platform/types.js';
import { openTags } from '../../db/scope.js';

const day = (v: unknown) => (v ? String(v instanceof Date ? v.toISOString() : v).slice(0, 10) : null);
export async function checkRemediation(_ctx: HookContext, next: Record<string, unknown>, existing: Record<string, unknown> | null): Promise<void> {
  const v = { ...(existing ?? {}), ...next } as Record<string, unknown>; const done = Number(v.delivered_quantity ?? 0); const all = Number(v.quantity ?? 0);
  if (v.status !== 'proposed' && v.status !== 'cancelled') {
    if (!String(v.approval_reference ?? '').trim()) throw badRequest('Approval is required.'); if (!v.approved_from || !v.approved_to) throw badRequest('Approved from and Approved to are required.'); if (day(v.approved_to)! < day(v.approved_from)!) throw badRequest('Approved to can’t be before Approved from.');
  }
  if (done > all) throw badRequest('Delivered can’t be more than Quantity.');
  if (done > 0 || v.status === 'delivered' || v.status === 'partial') {
    if (!v.delivered_on) throw badRequest('Delivered on is required.'); const on = day(v.delivered_on)!; if (on < day(v.approved_from)! || on > day(v.approved_to)!) throw badRequest('The delivery is outside the approved dates.');
    if (v.permanent === true && (!v.owner_notice_on || !v.member_notice_on || day(v.owner_notice_on)! > on || day(v.member_notice_on)! > on)) throw badRequest('Permanent modifications require written notice to the owner and the member before installation.');
    if (v.status !== 'cancelled') next.status = done >= all ? 'delivered' : 'partial';
  }
}
/** Money approved and not yet on a charge: it is spoken for, so the lifetime limit counts it. */
export async function reserved(agencyId: string, memberId: string, chargeId: string): Promise<number> {
  const [r] = await openTags('billing', () => query<{ n: number }>(`select coalesce(sum(cost), 0)::float as n from o_remediation_item where agency_id = $1 and member_id = $2 and deleted_at is null and charge_id is null and status in ('approved', 'partial', 'delivered') and not exists (select 1 from o_service_line l where l.id = $3 and l.service_date = delivered_on)`, [agencyId, memberId, chargeId])); return r?.n ?? 0;
}
