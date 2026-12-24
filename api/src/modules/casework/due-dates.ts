// When the assessment and the care plan are due. The plan starts both clocks from its decision on the first services
// authorization (CenCal Forms Outline: Form C within 30 days of the initial service authorization decision, Form D
// within 60 days), so the dates belong to the authorization, not to the step a workflow happens to be on: whichever way
// a case is enrolled, the dates follow as soon as an approved decision has a date. The number of days is read from the
// plan's published workflow, where an agency can change it, and never assumed for a plan that has none.
import { openSql } from '../../platform/engine.js';
import { query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { isFosterCase } from './gates.js';
import { isEcmSql } from './program-rules.js';
import type { Ctx } from '../../lib/context.js';
import type { RecordRow } from '../../platform/types.js';

export const CLOCK_KEYS = ['assessment_due', 'care_plan_due'] as const;
type ClockKey = (typeof CLOCK_KEYS)[number];

interface Decision { id: string; number: string; decision_on: string | null }
/** The first services authorization the plan approved for this case. Outreach and renewals do not start these clocks. */
async function firstDecision(agencyId: string, episode: RecordRow): Promise<Decision | null> {
  const [row] = await query<Decision>(
    `select id, number, to_char(decision_on, 'YYYY-MM-DD') as decision_on from o_authorization
      where agency_id = $1 and member_id = $2 and deleted_at is null and status in ('approved', 'partial', 'expired') and coalesce(type, 'initial') not in ('outreach', 'reauthorization', 'extension')
        and (episode_id = $3 or (episode_id is null and (program_id is null or program_id = $4)))
      order by (decision_on is null), decision_on, created_at limit 1`, [agencyId, episode.member_id, episode.id, episode.program_id ?? null]);
  return row ?? null;
}

/** The two clocks from the workflow running on the case, or else from the published workflow for its program and plan. */
async function clocksFor(agencyId: string, episode: RecordRow) {
  const { loadVersion, matchingDefinitions } = await import('../workflow/runtime.js');
  const versions = (await query<{ id: string }>(`select version_id as id from wf_instance where agency_id = $1 and subject_object = 'episode' and subject_id = $2 and status = 'active' order by started_at`, [agencyId, episode.id])).map((r) => r.id);
  for (const d of await matchingDefinitions(agencyId, 'episode', episode)) {
    const [v] = await query<{ id: string }>(`select id from wf_definition_version where definition_id = $1 and version = $2`, [d.id, d.published_version]);
    if (v) versions.push(v.id);
  }
  for (const id of versions) {
    const clocks = (await loadVersion(id)).body.clocks.filter((c) => (CLOCK_KEYS as readonly string[]).includes(c.key) && c.confirmed && c.amount !== null);
    if (clocks.length) return clocks;
  }
  return [];
}

export interface DueDates { dates: Partial<Record<ClockKey, string>>; why: string | null; authorization: Decision | null }
/** The dates, or why there are none yet. */
export async function dueDatesFor(ctx: Ctx, episode: RecordRow): Promise<DueDates> {
  const [authorization, clocks] = await Promise.all([firstDecision(ctx.agency.id, episode), clocksFor(ctx.agency.id, episode)]);
  if (!clocks.length) return { dates: {}, why: 'The plan’s workflow has no deadline for this', authorization };
  if (!authorization) return { dates: {}, why: 'No approved services authorization', authorization };
  if (!authorization.decision_on) return { dates: {}, why: `${authorization.number} has no decision date`, authorization };
  const [{ computeDeadline }, { planCalendar }] = await Promise.all([import('../workflow/deadlines.js'), import('../clinical/plan-contact.js')]);
  const setup = await planCalendar(ctx.agency.id, episode.payer_id as string | null);
  const dates: DueDates['dates'] = {};
  for (const c of clocks) {
    const due = computeDeadline({ amount: c.amount, unit: c.unit, direction: c.direction, roll: c.roll ?? 'none' }, authorization.decision_on, setup.calendar, ctx.agency.timezone);
    if (due) dates[c.key as ClockKey] = due.date;
  }
  return { dates, why: null, authorization };
}

/** When the care plan is due after a renewal, from the plan's own care plan clock. Null when the plan published none. */
export async function renewedPlanDue(ctx: Ctx, episode: RecordRow, decided: string | null): Promise<string | null> {
  if (!decided) return null; const clock = (await clocksFor(ctx.agency.id, episode)).find((c) => c.key === 'care_plan_due'); if (!clock) return null; const [{ computeDeadline }, { planCalendar }] = await Promise.all([import('../workflow/deadlines.js'), import('../clinical/plan-contact.js')]);
  return computeDeadline({ amount: clock.amount, unit: clock.unit, direction: clock.direction, roll: clock.roll ?? 'none' }, decided, (await planCalendar(ctx.agency.id, episode.payer_id as string | null)).calendar, ctx.agency.timezone)?.date ?? null;
}
/** The source of the two clocks, as the workflow names it, for the label beside each date. */
export async function clockSources(agencyId: string, episode: RecordRow): Promise<Partial<Record<ClockKey, { label: string; text: string; /** Somebody at the agency wrote down where they confirmed it. */ checked: boolean }>>> { return Object.fromEntries((await clocksFor(agencyId, episode)).map((c) => [c.key, { label: c.label, text: c.text ?? '', checked: Boolean((c as { confirmationNote?: string | null }).confirmationNote?.trim()) }])); }

/** What to write on the case: a date that is missing, or both again when the decision date itself was corrected. Work already done keeps its date. */
export async function dueDatePatch(ctx: Ctx, episode: RecordRow, decisionChanged = false): Promise<Record<string, unknown>> {
  if (String(episode.stage) === 'closed') return {};
  // A placement has its own needs and services plan with its own due date.
  if (await isFosterCase(query, ctx.agency.id, episode.program_id)) return {};
  const wanted = ([['assessment_due', 'assessment_done'], ['care_plan_due', 'care_plan_done']] as const).filter(([due, done]) => !episode[done] && (decisionChanged || !episode[due]));
  if (!wanted.length) return {};
  const { dates } = await dueDatesFor(ctx, episode);
  // The plan published 30 days for the adult assessment form only; for a member under 21 it published none, so no date is shown.
  if (dates.assessment_due) { const [m] = await query<{ young: boolean }>(`select date_of_birth + interval '21 years' > $2::date as young from o_member where id = $1 and date_of_birth is not null`, [episode.member_id, dates.assessment_due]); if (m?.young) delete dates.assessment_due; }
  return Object.fromEntries(wanted.filter(([due]) => dates[due]).map(([due]) => [due, dates[due]]));
}

/** Enrolled cases whose assessment or care plan is not done and has no due date, each with the reason. Without this list they drop out of every due list. */
export async function undatedCases(ctx: Ctx, which: ClockKey, mine: boolean) {
  const done = which === 'assessment_due' ? 'assessment_done' : 'care_plan_done';
  const params: unknown[] = [ctx.agency.id]; const own = mine ? `and e.care_manager_id = $${params.push(ctx.user.id)}` : ''; const open = openSql(ctx, 'episode', 'e.id', (v) => `$${params.push(v)}`);
  const rows = await query<RecordRow & { episode_id: string; episode_number: string; first_name: string | null; last_name: string | null }>(
    `select e.*, e.id as episode_id, e.number as episode_number, m.first_name, m.last_name from o_episode e join o_member m on m.id = e.member_id
      where e.agency_id = $1 and e.deleted_at is null and e.stage = 'enrolled' and e.${which} is null and e.${done} is null ${own} and ${open} order by e.enrolled_on nulls first limit 200`, params);
  return Promise.all(rows.map(async (e) => {
    const { why, authorization } = await dueDatesFor(ctx, e);
    return { episode_id: e.episode_id, episode_number: e.episode_number, member_id: String(e.member_id), first_name: e.first_name, last_name: e.last_name, care_manager_id: (e.care_manager_id as string | null) ?? null, why: why ?? 'Not calculated yet', authorization_id: authorization?.id ?? null };
  }));
}

/**
 * Fills dates that can be worked out but were never written: the assessment and care plan due dates of an enrolled case
 * whose plan decision has a date (a workflow published after the decision, a case brought in from another system), and
 * the benefit start of an enrolled case whose first ECM service is signed. Dates already on the case are left as they are.
 */
export async function fillMissingDates(agencyId?: string): Promise<number> {
  // Cases enrolled before stage and engagement were held together still read "in outreach".
  await query(`update o_episode set engagement_status = 'accepted' where deleted_at is null and stage = 'enrolled' and coalesce(engagement_status, 'pending') in ('pending', 'outreach_initiated') ${agencyId ? 'and agency_id = $1' : ''}`, agencyId ? [agencyId] : []);
  const rows = await query<{ id: string; agency_id: string }>(
    `select e.id, e.agency_id from o_episode e join o_program p on p.id = e.program_id
      where e.deleted_at is null and e.stage = 'enrolled' and ${isEcmSql('p')} ${agencyId ? 'and e.agency_id = $1' : ''}
        and ((e.assessment_due is null and e.assessment_done is null) or (e.care_plan_due is null and e.care_plan_done is null) or e.benefit_start is null)`, agencyId ? [agencyId] : []);
  if (!rows.length) return 0;
  const [{ systemCtx }, { getRecord, updateRecord }, { firstEcmService }] = await Promise.all([import('../workflow/store.js'), import('../../platform/engine.js'), import('./gates.js')]);
  let filled = 0;
  for (const row of rows) await inAgency(row.agency_id, async () => {
    try {
      const ctx = await systemCtx(row.agency_id);
      const episode = await getRecord(ctx, 'episode', row.id, { system: true });
      const patch = await dueDatePatch(ctx, episode);
      if (!episode.benefit_start) { const first = await firstEcmService(query, row.agency_id, row.id); if (first) patch.benefit_start = first.service_date; }
      if (!Object.keys(patch).length) return;
      await updateRecord(ctx, 'episode', row.id, patch, { system: true, reason: 'Dates worked out from the plan’s decision and the first signed service' });
      filled += 1;
    } catch (error) { console.error('Case dates could not be filled', row.id, error); }
  });
  return filled;
}
