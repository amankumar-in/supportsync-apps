// Gates between the phases of docs/ehr-flow.md. The record itself refuses a step the flow has not earned, whichever
// screen or route tries it (a stage bar click, a form, an import, the case engine). Each gate names what is missing
// in plain words, so the person knows what to do next. The research's decision points: eligible? (p2 b_eligdec),
// agreed and consent recorded? (p4 c_eng, d_sign or d_nosign), authorized? (p5 e_rec), then enrolled (p4 d_enroll).
import type { HookContext } from '../../platform/types.js';

type Q = HookContext['query'];
const day = (v: unknown) => (v ? String(v instanceof Date ? v.toISOString() : v).slice(0, 10) : null);

/** What still stands between an episode and Enrolled. Empty when it may be enrolled. */
export async function enrollmentGaps(query: Q, agencyId: string, episode: Record<string, unknown>, on: string): Promise<string[]> {
  const gaps: string[] = [];
  const memberId = String(episode.member_id ?? '');
  if (!memberId) return ['the episode has no member'];
  if (episode.engagement_status !== 'accepted') gaps.push('the member has not agreed to ECM yet (engagement status Accepted)');
  // ASCMI: either signed and current, or the member's refusal recorded (p4 d_sign or d_nosign). Sharing consent is
  // optional for ECM, but the choice must be on file before services start.
  const consent = await query<{ status: string }>(
    `select status from o_consent where agency_id = $1 and member_id = $2 and deleted_at is null and type like 'ascmi%' and status in ('active','expiring','declined') limit 1`, [agencyId, memberId]).catch(() => []);
  if (!consent.length) gaps.push('no ASCMI consent or recorded refusal is on file');
  // Eligibility: an active answer within 30 days before the enrollment date, and no later answer that says inactive.
  const checks = await query<{ active: boolean | null; run_at: string }>(
    `select active, to_char(run_at, 'YYYY-MM-DD') as run_at from o_eligibility_check where agency_id = $1 and member_id = $2 and deleted_at is null and run_at::date <= $3::date order by run_at desc limit 1`,
    [agencyId, memberId, on]).catch(() => []);
  const latest = checks[0];
  if (!latest) gaps.push('coverage has not been checked');
  else if (latest.active !== true) gaps.push(`the latest eligibility check (${latest.run_at}) says coverage is not active`);
  else if (new Date(`${on}T12:00:00Z`).getTime() - new Date(`${latest.run_at}T12:00:00Z`).getTime() > 30 * 86_400_000) gaps.push(`coverage was last checked on ${latest.run_at}, more than 30 days before`);
  // Authorization, when the payer requires one before ECM services (p5).
  if (episode.payer_id) {
    const [payer] = await query<{ requires_auth_ecm: boolean | null; name: string }>(`select requires_auth_ecm, name from o_payer where id = $1`, [episode.payer_id]).catch(() => []);
    if (payer?.requires_auth_ecm !== false) {
      const auths = await query(
        `select 1 from o_authorization where agency_id = $1 and deleted_at is null and coalesce(type, 'initial') <> 'outreach' and status in ('approved','partial')
            and (episode_id = $2 or (episode_id is null and member_id = $3)) and (start_date is null or start_date <= $4::date) and (end_date is null or end_date >= $4::date) limit 1`,
        [agencyId, episode.id ?? null, memberId, on]).catch(() => []);
      if (!auths.length) gaps.push(`no approved ECM authorization${payer?.name ? ` from ${payer.name}` : ''} covers ${on}`);
    }
  }
  return gaps;
}

export const enrollmentDate = (episode: Record<string, unknown>, today: string) => day(episode.enrolled_on) ?? today;
