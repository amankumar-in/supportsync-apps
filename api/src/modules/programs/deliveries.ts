// What was delivered under a Community Supports service: real days, amounts, staff, outcome and evidence, before any charge (PROG-142). A canceled or partial delivery
// leaves the need open and has no units of its own. Housing services keep one record across members of a household and across plan years (PROG-147).
import { query } from '../../db/client.js';
import { todayAt } from '../../lib/agency-date.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest } from '../../lib/errors.js';
import type { HookContext } from '../../platform/types.js';
import { planService } from './services-list.js';

export const HOUSING = ['housing_navigation', 'housing_deposits', 'housing_tenancy', 'post_hospital_housing', 'recuperative_care', 'transitional_rent'];
/** Short-Term Post-Hospitalization Housing takes no new service dates from this day (PROG-147; DHCS Community Supports Policy Guide). An open stay is reviewed by a person and never becomes another service by itself. */
export const POST_HOSPITAL_ENDS = '2027-01-01';
const day = (v: unknown) => (v ? String(v instanceof Date ? v.toISOString() : v).slice(0, 10) : null);

export async function checkDelivery(ctx: HookContext, next: Record<string, unknown>, existing: Record<string, unknown> | null): Promise<void> {
  const v = { ...(existing ?? {}), ...next } as Record<string, unknown>; const first = day(v.delivered_on); const last = day(v.delivered_to) ?? first; const today = await todayAt(ctx.query, ctx.agencyId);
  const [e] = await ctx.query<{ service_key: string | null; stage: string; member_id: string; type: string }>(`select e.service_key, e.stage, e.member_id, p.type from o_episode e join o_program p on p.id = e.program_id where e.id = $1 and e.agency_id = $2`, [v.episode_id, ctx.agencyId]);
  if (!e || e.member_id !== v.member_id) throw badRequest('The episode belongs to another member.'); if (!existing) next.service = e.service_key; const service = String(next.service ?? v.service ?? '') || null;
  if (!service) throw badRequest('The case has no service. Choose it on the episode first.');
  if (!first) throw badRequest('First day is required.'); if (first > today || (last && last > today)) throw badRequest('A delivery can’t be in the future. Plan it as an appointment or a task.'); if (last && last < first) throw badRequest('Last day can’t be before First day.');
  if (v.outcome === 'cancelled' || v.outcome === 'refused') { next.quantity = null; next.cost = null; next.need_open = v.outcome === 'cancelled'; if (!String(v.reason ?? '').trim()) throw badRequest('Reason is required.'); return; }
  if (!(Number(v.quantity) > 0)) throw badRequest('Quantity is required.'); if (!v.unit) throw badRequest('Unit is required.'); if (!v.staff_id) throw badRequest('Staff is required.');
  if (!String(v.evidence ?? '').trim() && !v.document_id && !v.note_id) throw badRequest('Evidence is required: a description, a document or the note.');
  if (service === 'post_hospital_housing' && last! >= POST_HOSPITAL_ENDS) throw badRequest('Short-Term Post-Hospitalization Housing has no service dates from January 1, 2027.');
  next.need_open = v.outcome === 'partial';
}

export interface Use { service: string; label: string; entries: number; quantity: Array<{ unit: string; amount: number }>; cost: number; first: string; last: string; household: boolean }
/** Housing use for a member, whoever's plan year or case it was in, with what the household received. */
export async function housingUse(ctx: Ctx, memberId: string): Promise<Use[]> {
  const rows = await query<{ service: string; unit: string | null; quantity: number | null; cost: number | null; on: string; to: string; own: boolean }>(
    `select service, unit, quantity::float as quantity, cost::float as cost, to_char(delivered_on, 'YYYY-MM-DD') as on, to_char(coalesce(delivered_to, delivered_on), 'YYYY-MM-DD') as to, member_id = $2 as own from o_service_delivery
      where agency_id = $1 and deleted_at is null and outcome in ('delivered', 'partial') and service = any($3::text[]) and (member_id = $2 or household_ids ? $2::text) order by delivered_on`, [ctx.agency.id, memberId, HOUSING]);
  const out = new Map<string, Use>();
  for (const r of rows) {
    const u = out.get(r.service) ?? { service: r.service, label: planService(r.service)?.label ?? r.service, entries: 0, quantity: [], cost: 0, first: r.on, last: r.to, household: false };
    u.entries += 1; u.cost = Math.round((u.cost + (r.cost ?? 0)) * 100) / 100; u.last = r.to > u.last ? r.to : u.last; u.household ||= !r.own; const q = u.quantity.find((x) => x.unit === (r.unit ?? '')); if (q) q.amount += r.quantity ?? 0; else u.quantity.push({ unit: r.unit ?? '', amount: r.quantity ?? 0 }); out.set(r.service, u);
  }
  return [...out.values()];
}
