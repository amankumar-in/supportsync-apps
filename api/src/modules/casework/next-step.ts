// The one next step of a case, shown first on the member's page. It is worked out from the records themselves, not from the dates copied to the
// episode, so it never asks for work that is on file. When nothing certain can be said it says nothing: a wrong next step is worse than none.
import { usDays } from '../../lib/words.js';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import type { RecordRow } from '../../platform/types.js';
import { finalPlanAssessment, assessmentSource } from '../planforms/assessment.js';
import { lastContactSql } from './standing.js';
import { enrollmentNeeds, type GapKey } from './gates.js';
import { capacityWarnings } from '../programs/capacity.js';
import { rulesFor } from './program-rules.js';
import { needsReviewSql } from './case-facts.js';

export type Tone = 'bad' | 'warn' | 'good' | 'here';
export interface NextStep { key: string; tone: Tone; title: string; detail: string | null; /** A page, or a part of the member's own page when it starts with #. */ link: string | null; action: string | null; /** The rule that asks for it (platform/rules-why.ts). */ rule?: string }
const day = (v: unknown) => (v ? String(v instanceof Date ? v.toISOString() : v).slice(0, 10) : null);

export interface Work { state: 'done' | 'review' | 'returned' | 'signed' | 'draft' | 'none'; on: string | null; link: string | null }
/** Where the assessment stands, from the signed forms. The agency's own form counts as done once a reviewer approved it, or once it is signed where no review is needed (needsReviewSql); the plan's form once it is final. */
export async function assessmentWork(ctx: Ctx, episode: RecordRow): Promise<Work & { planName: string | null }> {
  const A = ctx.agency.id; const source = await assessmentSource(A, { episodeId: String(episode.id) }); const planName = source.source === 'plan' ? source.planName : null;
  const stored = day(episode.assessment_done); if (stored) return { state: 'done', on: stored, link: null, planName };
  if (source.source === 'plan') {
    if (await finalPlanAssessment(A, String(episode.id))) return { state: 'done', on: null, link: null, planName };
    const [form] = await query<{ id: string; status: string }>(`select id, status from o_plan_form where agency_id = $1 and episode_id = $2 and form_kind = 'assessment' and deleted_at is null and status not in ('superseded', 'cancelled', 'rejected') order by created_at desc limit 1`, [A, episode.id]);
    return { state: form ? 'draft' : 'none', on: null, link: form ? `/plan-forms/${form.id}` : null, planName };
  }
  const [r] = await query<{ id: string; status: string; review_status: string | null; needs: boolean; on: string | null }>(
    `select id, status, review_status, ${needsReviewSql('o_form_response')} as needs, to_char(administered_on, 'YYYY-MM-DD') as on from o_form_response where agency_id = $1 and member_id = $2 and category = 'assessment' and deleted_at is null and (episode_id = $3 or episode_id is null)
      and status in ('draft', 'completed', 'signed', 'amended') order by (status in ('signed', 'amended')) desc, created_at desc limit 1`, [A, episode.member_id, episode.id]);
  if (!r) return { state: 'none', on: null, link: null, planName };
  const link = `/forms/responses/${r.id}`; if (!['signed', 'amended'].includes(r.status)) return { state: 'draft', on: null, link, planName };
  return { state: r.review_status === 'approved' || !r.needs ? 'done' : r.review_status === 'pending' ? 'review' : r.review_status === 'returned' ? 'returned' : 'signed', on: r.on, link, planName };
}
/** Where the care plan stands. An approved version in effect is a care plan, whatever the episode's copied date says. */
export async function planWork(ctx: Ctx, episode: RecordRow): Promise<Work> {
  const plans = await query<{ id: string; status: string; on: string | null }>(`select id, status, to_char(agency_day(agency_id, approved_at), 'YYYY-MM-DD') as on from o_care_plan where agency_id = $1 and episode_id = $2 and deleted_at is null and status <> 'superseded' order by version desc`, [ctx.agency.id, episode.id]);
  const active = plans.find((p) => p.status === 'active'); const stored = day(episode.care_plan_done);
  if (active || stored) return { state: 'done', on: stored ?? active?.on ?? null, link: active ? `/care-plans/${active.id}` : null };
  const open = plans[0]; if (!open) return { state: 'none', on: null, link: null };
  return { state: open.status === 'in_review' ? 'review' : open.status === 'returned' ? 'returned' : 'draft', on: null, link: `/care-plans/${open.id}` };
}
/** The case page's “Last contact”, from the one place every list asks. */
export async function lastContact(ctx: Ctx, episode: RecordRow): Promise<string | null> {
  const [row] = await query<{ on: string | null }>(`select to_char(${lastContactSql('e')}, 'YYYY-MM-DD') as on from o_episode e where e.agency_id = $1 and e.id = $2`, [ctx.agency.id, episode.id]);
  return row?.on ?? null;
}

const enrollStep = (memberId: string, episodeId: string, program: string): Record<GapKey, Omit<NextStep, 'detail' | 'tone' | 'key'>> => ({
  member: { title: 'Choose the member of this case', link: `/o/episode/${episodeId}?edit=1`, action: 'Open case' },
  placement: { title: 'Start the placement', link: `/o/member/${memberId}?tab=foster`, action: 'Open foster care' },
  agreement: { title: `Record whether the member agrees to ${program}`, link: `/o/episode/${episodeId}?edit=1`, action: 'Record answer' },
  consent: { title: 'Get the ASCMI consent, or record the refusal', link: `/o/member/${memberId}?tab=chart-consents`, action: 'Open consents' },
  coverage: { title: 'Check the member’s coverage', link: `/o/member/${memberId}?tab=eligibility`, action: 'Open coverage' },
  authorization: { title: 'Get the plan’s authorization', link: `/o/member/${memberId}?tab=rel-authorization-member_id`, action: 'Open authorizations' },
  contract: { title: 'No contract for this service', link: `/o/episode/${episodeId}?edit=1`, action: 'Open case' },
  qualification: { title: 'Record why the member qualifies', link: `/o/episode/${episodeId}?edit=1`, action: 'Record evidence' },
  exclusion: { title: 'Check for another care management program', link: `/o/episode/${episodeId}?edit=1`, action: 'Record check' },
  service: { title: 'Sign the first ECM service', link: `/notes/new?member=${memberId}&episode=${episodeId}`, action: 'Write note' },
});

export async function nextStep(ctx: Ctx, episode: RecordRow, today: string, work: { assessment: Work & { planName: string | null }; plan: Work; last: string | null }): Promise<NextStep | null> {
  const stage = String(episode.stage ?? 'referral'); const member = String(episode.member_id); const id = String(episode.id); const rules = await rulesFor(query, ctx.agency.id, episode.program_id);
  if (stage === 'closing') return { key: 'closing', tone: 'warn', title: 'Finish closing the case', detail: null, link: `/closing/${id}`, action: 'Continue closing' };
  if (stage === 'referral' || stage === 'outreach') {
    if (!episode.care_manager_id) return { key: 'care_manager', tone: 'warn', title: 'Assign a lead care manager', detail: 'No lead assigned yet.', link: ctx.can('episode.edit') ? `/o/episode/${id}?edit=1` : null, action: 'Assign' };
    const needs = await enrollmentNeeds(query, ctx.agency.id, episode, today);
    if (!needs.length) {
      const full = await capacityWarnings(query, ctx.agency.id, episode);
      return { key: 'enroll', tone: full.length ? 'warn' : 'good', title: full.length ? 'Ready to enroll, over capacity' : 'Ready to enroll', detail: full.length ? full.join(' ') : 'What enrollment itself needs is on file. Other open steps of the case stay on its list.', link: null, action: 'Confirm enrollment' };
    }
    // Coverage first: it can be settled without the member. Then what the member decides, then the first service.
    const order: GapKey[] = ['member', 'placement', 'contract', 'coverage', 'exclusion', 'qualification', 'agreement', 'consent', 'authorization', 'service']; const first = [...needs].sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key))[0]!;
    const detail = `${first.words[0]!.toUpperCase()}${first.words.slice(1)}.${needs.length > 1 ? ` ${needs.length - 1} more before enrollment.` : ''}`;
    return { key: first.key, tone: 'warn', ...enrollStep(member, id, rules.name)[first.key], detail, rule: `enrollment.${first.key}` };
  }
  if (stage !== 'enrolled') return null;
  const { assessment: a, plan: p, last } = work; const late = (due: unknown) => Boolean(due && String(day(due)) < today);
  const by = (due: unknown) => (due ? `Due ${usDays(day(due) ?? '')}.` : null); const seesForms = ctx.can('form_response.view'); const seesPlans = ctx.can('care_plan.view');
  // Only a program with the plan's own clocks (ECM) must have an assessment and a care plan. For the others nothing is asked that no rule asks.
  // The plan's assessment form is filled on its approved authorization. Until the plan decided, the step is the authorization, not a form that does not apply yet.
  if (rules.planClocks && a.state === 'none' && a.planName && episode.payer_id) {
    const auths = await query<{ status: string }>(`select status from o_authorization where agency_id = $1 and member_id = $2 and payer_id = $3 and deleted_at is null and coalesce(type, 'initial') <> 'outreach' and status in ('approved', 'partial', 'submitted', 'pended', 'draft', 'proposed')`, [ctx.agency.id, member, episode.payer_id]);
    if (!auths.some((x) => ['approved', 'partial'].includes(x.status))) {
      const sent = auths.some((x) => ['submitted', 'pended'].includes(x.status)); const link = `/o/member/${member}?group=coverage&tab=rel-authorization-member_id`;
      return sent ? { key: 'authorization_waiting', tone: 'here', title: `Record ${a.planName}’s decision on the authorization`, detail: 'The request is with the plan. The assessment form opens once it is approved.', link, action: 'Open authorizations' }
        : { key: 'authorization', tone: 'warn', title: `Request ${a.planName}’s authorization`, detail: 'The plan’s assessment form opens once the authorization is approved.', link, action: 'Open authorizations' };
    }
  }
  if (rules.planClocks && a.state !== 'done' && seesForms) {
    const tone: Tone = late(episode.assessment_due) ? 'bad' : 'warn'; const link = a.link ?? `/o/member/${member}?tab=chart-assessments`;
    const say: Record<string, [string, string]> = {
      none: [a.planName ? `Complete ${a.planName}’s assessment form` : 'Complete the assessment', 'Open assessments'], draft: ['Finish the assessment', 'Open assessment'], signed: ['Send the signed assessment for review', 'Open assessment'],
      review: ['Assessment waiting for review', 'Open assessment'], returned: ['Correct the returned assessment', 'Open assessment'],
    };
    // A signed assessment lets the care plan start, so the plan is not held up by the review.
    if (!(['signed', 'review'].includes(a.state) && p.state !== 'done')) return { key: `assessment_${a.state}`, tone, title: say[a.state]![0], detail: by(episode.assessment_due), link: a.state === 'none' && a.planName ? '#plan-forms' : link, action: a.state === 'none' && a.planName ? 'Open plan forms' : say[a.state]![1] };
  }
  if (rules.planClocks && p.state !== 'done' && seesPlans) {
    const say: Record<string, [string, string]> = { none: ['Start the care plan', 'Start care plan'], draft: ['Finish the care plan draft', 'Open care plan'], review: ['Care plan waiting for approval', 'Open care plan'], returned: ['Correct the returned care plan', 'Open care plan'] };
    const words = say[p.state]!; return { key: `plan_${p.state}`, tone: late(episode.care_plan_due) ? 'bad' : 'warn', title: words[0], detail: by(episode.care_plan_due), link: p.link ?? `/care-plans/start?member=${member}&episode=${id}`, action: words[1] };
  }
  if (late(episode.next_contact_due) && (!last || last < String(day(episode.next_contact_due)))) return { key: 'contact', tone: 'bad', title: 'Contact the member', detail: `Due ${usDays(day(episode.next_contact_due) ?? '')}, ${overdueWords(String(day(episode.next_contact_due)), today)}.${last ? ` Last contact ${usDays(String(last))}.` : ''}`, link: `/o/member/${member}?contact=1`, action: 'Log contact' };
  return null;
}

/** "12 days overdue" */
function overdueWords(due: string, today: string): string {
  const days = Math.round((Date.parse(today) - Date.parse(due)) / 86_400_000);
  return `${days} ${days === 1 ? 'day' : 'days'} overdue`;
}
