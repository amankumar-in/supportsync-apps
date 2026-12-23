// Gates between the phases of docs/ehr-flow.md. The record itself refuses a step the flow has not earned, whichever
// screen or route tries it (a stage bar click, a form, an import, the case engine). Each gate names what is missing
// in plain words, so the person knows what to do next. The research's decision points: eligible? (p2 b_eligdec),
// agreed and consent recorded? (p4 c_eng, d_sign or d_nosign), then enrolled (p4 d_enroll). The authorization (p5) follows enrollment.
import { todayAt } from '../../lib/agency-date.js';
import { badRequest } from '../../lib/errors.js';
import type { HookContext } from '../../platform/types.js';
import { SYSTEM_USER_ID } from '../workflow/store.js';
import { asksCoverage, rulesFor } from './program-rules.js';

type Q = HookContext['query'];
const day = (v: unknown) => (v ? String(v instanceof Date ? v.toISOString() : v).slice(0, 10) : null);

/** The first completed ECM service with the member that is not outreach: DHCS dates the benefit, and so enrollment, from it. */
export async function firstEcmService(query: Q, agencyId: string, episodeId: string): Promise<{ number: string; service_date: string } | null> {
  const [first] = await query<{ number: string; service_date: string }>(
    `select number, to_char(service_date, 'YYYY-MM-DD') as service_date from o_note where agency_id = $1 and episode_id = $2 and deleted_at is null and status in ('signed','amended')
        and coalesce(type, '') <> 'outreach' and billable is not false and member_present is not false and coalesce(contact_method, '') <> 'collateral'
        and coalesce(encounter_status, 'completed') not in ('no_show','cancelled','failed','attempted') order by service_date, created_at limit 1`, [agencyId, episodeId]);
  return first ?? null;
}

export async function isFosterCase(query: Q, agencyId: string, programId: unknown): Promise<boolean> {
  return Boolean(programId) && (await query(`select 1 from o_program where id = $1 and agency_id = $2 and type = 'foster'`, [programId, agencyId])).length > 0;
}

/** What still stands between an episode and Enrolled. Empty when it may be enrolled. */
export async function enrollmentGaps(query: Q, agencyId: string, episode: Record<string, unknown>, on: string): Promise<string[]> {
  const gaps: string[] = [];
  const memberId = String(episode.member_id ?? '');
  if (!memberId) return ['the episode has no member'];
  // A child in foster care is enrolled by the start of a placement. ECM's agreement, sharing consent and first service do not apply.
  if (await isFosterCase(query, agencyId, episode.program_id)) {
    const placed = await query(`select 1 from o_foster_placement where agency_id = $1 and member_id = $2 and deleted_at is null and status = 'placed' limit 1`, [agencyId, memberId]);
    return placed.length ? [] : ['no placement has started'];
  }
  const rules = await rulesFor(query, agencyId, episode.program_id);
  if (rules.agreement && episode.engagement_status !== 'accepted') gaps.push(`the member’s agreement to take part in ${rules.name} is not recorded`);
  // ASCMI: either signed and current, or the member's refusal recorded (p4 d_sign or d_nosign). Sharing consent is
  // optional for ECM, but the choice must be on file before services start.
  if (rules.ascmi) {
    const consent = await query<{ status: string }>(
      `select status from o_consent where agency_id = $1 and member_id = $2 and deleted_at is null and type like 'ascmi%' and status in ('active','expiring','declined') limit 1`, [agencyId, memberId]);
    if (!consent.length) gaps.push('no ASCMI consent or recorded refusal is on file');
  }
  // Eligibility: the latest answer that speaks for the enrollment date. Medi-Cal coverage runs by the month, so a check
  // made afterwards for that same month counts (a check run the evening after the visit, for example); otherwise the
  // answer must be from the 30 days before. Days are the agency's own, so a check at 5 PM Pacific is today's check.
  if (await asksCoverage(query, agencyId, rules, episode.payer_id)) {
    const checks = await query<{ active: boolean | null; run_at: string }>(
      `select active, to_char(agency_day(agency_id, run_at), 'YYYY-MM-DD') as run_at from o_eligibility_check where agency_id = $1 and member_id = $2 and deleted_at is null and (agency_day(agency_id, run_at) <= $3::date or to_char(service_date, 'YYYY-MM') = to_char($3::date, 'YYYY-MM')) order by run_at desc limit 1`,
      [agencyId, memberId, on]);
    const latest = checks[0];
    if (!latest) gaps.push('coverage has not been checked');
    else if (latest.active !== true) gaps.push(`the latest eligibility check (${latest.run_at}) says coverage is not active`);
    else if (new Date(`${on}T12:00:00Z`).getTime() - new Date(`${latest.run_at}T12:00:00Z`).getTime() > 30 * 86_400_000) gaps.push(`coverage was last checked on ${latest.run_at}, more than 30 days before`);
  }
  // DHCS starts the benefit at the first billable service, never at outreach or on the day someone moves the stage.
  if (rules.firstService && !episode.benefit_start) gaps.push('no ECM service is signed yet (the first one sets the enrollment date; if it was recorded in another system, enter the benefit start date)');
  // A Community Supports service starts with the plan's approval, which gives its dates and units.
  if (rules.authorization) {
    const approved = await query(`select 1 from o_authorization where agency_id = $1 and member_id = $2 and deleted_at is null and status in ('approved', 'partial') and coalesce(type, '') <> 'outreach' and (episode_id = $3 or (episode_id is null and program_id = $4)) and (end_date is null or end_date >= $5::date) limit 1`, [agencyId, memberId, episode.id ?? null, episode.program_id ?? null, on]);
    if (!approved.length) gaps.push(`no approved ${rules.name} authorization is on file`);
  }
  // For ECM no authorization is asked for here. The flow enrolls on the first billable service (p4 d_enroll) and requests the
  // services authorization afterwards (p5); the plan's own form allows services for up to 30 days after engagement
  // before it. Charges for dates no authorization covers wait in billing, which is where that rule is kept.
  return gaps;
}

export const enrollmentDate = (episode: Record<string, unknown>, today: string) => day(episode.enrolled_on) ?? today;

/**
 * A population of focus is ticked only by a qualified reviewer's own action (research CM-R05 to CM-R07): never by the
 * software, and never by a trainee. The evidence they relied on is kept, with who confirmed it and when.
 */
export async function confirmPopulations(ctx: HookContext, next: Record<string, unknown>, existing: Record<string, unknown> | null): Promise<void> {
  const ticked = Array.isArray(next.populations_confirmed) ? (next.populations_confirmed as string[]) : [];
  const before = Array.isArray(existing?.populations_confirmed) ? (existing.populations_confirmed as string[]) : [];
  if ([...ticked].sort().join() === [...before].sort().join()) return;
  if (ctx.userId === SYSTEM_USER_ID) throw badRequest('A qualified reviewer confirms the populations of focus.');
  const [who] = await ctx.query<{ key: string }>(`select r.key from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.user_id = $2`, [ctx.agencyId, ctx.userId]);
  if (who?.key === 'trainee') throw badRequest('A trainee cannot confirm populations of focus. Ask the lead care manager, a clinician, or a supervisor.');
  if (ticked.length && !String(next.populations_evidence ?? existing?.populations_evidence ?? '').trim()) throw badRequest('Enter the evidence for the populations of focus.');
  next.populations_confirmed_by = ticked.length ? ctx.userId : null;
  next.populations_confirmed_on = ticked.length ? await todayAt(ctx.query, ctx.agencyId) : null;
}
