// When a member's appeal of a denied, reduced or ended service must be in, until when services can continue, and what follows the plan's answer.
// Law: 42 CFR 438.402(c) (who may file, consent in writing), 438.408(b), (c) and (f) (the plan's time limits, the state hearing) and 438.420 (services
// during the appeal), read on 2026-12-23. The days to appeal differ by plan, so they are the plan's requirement, never a number in the code.
import type { Ctx } from '../../lib/context.js';
import { addDays, agencyToday } from '../../lib/agency-date.js';
import { query } from '../../db/client.js';
import type { RecordRow } from '../../platform/types.js';
import { planRequirements, type PlanRequirement } from './plans.js';

/** 42 CFR 438.420(a): within 10 calendar days of the notice, or by the day the change takes effect, whichever is later. */
export const CONTINUE_DAYS = 10;
export interface AppealDates { /** Last day to appeal to the plan. Empty while the plan's days or the date on the notice are not on file. */ appeal_by: string | null; days: number | null; source: string | null; confirmed: boolean; continue_by: string | null }

export const sourceOf = (t: PlanRequirement | null | undefined): string | null => (t ? [[t.source, t.source_edition].filter(Boolean).join(' '), t.grievance_source].filter(Boolean).join(', ') || null : null);
export const termsOf = async (ctx: Ctx, payerId: unknown): Promise<PlanRequirement | null> => (payerId ? (await planRequirements(ctx, [String(payerId)]))[0] ?? null : null);

/** The dates of an appeal that follow from the notice. Services continue only when an approved service is reduced or ended, never after a first denial. */
export function datesFrom(terms: PlanRequirement | null, noticeOn: string | null | undefined, effectiveOn?: string | null, decision?: string | null): AppealDates {
  const notice = noticeOn ? noticeOn.slice(0, 10) : null; const days = terms?.appeal_days ? Number(terms.appeal_days) : null;
  const ten = notice && decision && ['reduced', 'ended'].includes(decision) ? addDays(notice, CONTINUE_DAYS) : null;
  return { appeal_by: notice && days ? addDays(notice, days) : null, days, source: sourceOf(terms), confirmed: terms?.confirmed === true, continue_by: ten && effectiveOn && effectiveOn.slice(0, 10) > ten ? effectiveOn.slice(0, 10) : ten };
}
/** For any screen that knows a plan and the date on its notice, such as an authorization that was denied. */
export const appealDates = async (ctx: Ctx, payerId: string, noticeOn: string, effectiveOn?: string | null, decision?: string | null): Promise<AppealDates> => datesFrom(await termsOf(ctx, payerId), noticeOn, effectiveOn, decision);

export interface Level { level: string; filed_on: string; reference: string | null; decided_on?: string | null; outcome?: string | null; note?: string | null; document_id?: string | null }
export const levelsOf = (r: RecordRow): Level[] => (Array.isArray(r.levels) ? (r.levels as Level[]) : []);
/** The plan did not answer in time: the member may ask for a state hearing without waiting for the answer, 42 CFR 438.408(c)(3) and (f)(1)(i). */
export const planIsLate = (ctx: Ctx, r: RecordRow): boolean => r.status === 'with_plan' && r.kind === 'appeal' && Boolean(r.resolution_due) && String(r.resolution_due).slice(0, 10) < agencyToday(ctx);

/** The Medicaid or Medicare plan of a member on a day. Medi-Cal managed care comes first, because it answers for most services of an agency like this one. */
export async function planOfMember(ctx: Ctx, memberId: string, day: string): Promise<{ id: string; name: string; type: string } | null> {
  const [row] = await query<{ id: string; name: string; type: string }>(
    `select y.id, y.name, y.type from o_coverage c join o_payer y on y.id = c.payer_id where c.agency_id = $1 and c.deleted_at is null and c.member_id = $2 and y.type in ('medi_cal_mcp', 'medicare_advantage') and (c.effective_date is null or c.effective_date <= $3::date) and (c.end_date is null or c.end_date >= $3::date) order by (y.type = 'medi_cal_mcp') desc, c.effective_date desc nulls last limit 1`, [ctx.agency.id, memberId, day]);
  return row ?? null;
}
