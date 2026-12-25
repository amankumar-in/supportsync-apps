// What a case calls for besides its own fields, for the steps that only some cases have (`needed` on a step): whether the member's plan wants its own assessment form,
// and whether somebody has to be named who signs for the member. Answered each time from what is on file, never stored.
// Precedent: the conditional tasks of an Epic care pathway, which stand on the list only for the patients they are meant for.
import { query } from '../../db/client.js';
import { assessmentSource } from '../planforms/assessment.js';

/** The answers a condition can read, as `case_needs.<key>`. */
export const CASE_NEEDS: Record<string, string> = { plan_assessment: 'The plan’s own assessment form is used', signer: 'Somebody else may sign for the member' };

export async function caseNeeds(agencyId: string, episode: { id: string; member_id?: unknown }, today: string): Promise<Record<string, 'yes' | 'no'>> {
  // The plan's form counts where the payer says so, and on a case where somebody already filled it in.
  const plan = (await assessmentSource(agencyId, { episodeId: episode.id })).source === 'plan'
    || (await query(`select 1 from o_plan_form where agency_id = $1 and episode_id = $2 and form_kind = 'assessment' and status in ('finalized', 'sent', 'acknowledged') and deleted_at is null limit 1`, [agencyId, episode.id])).length > 0;
  // A minor, an adult with a guardian or conservator, or anybody with a contact who may sign for them. Without a date of birth nobody knows, so the question stands.
  const [signer] = await query<{ asks: boolean }>(
    `select (m.date_of_birth is null or m.date_of_birth > ($3::date - interval '18 years') or exists (select 1 from o_member_contact c where c.agency_id = m.agency_id and c.member_id = m.id and c.deleted_at is null
        and (c.is_guardian or c.may_sign) and c.revoked_on is null and coalesce(c.valid_until, 'infinity'::date) >= $3::date)) as asks from o_member m where m.agency_id = $1 and m.id = $2`, [agencyId, episode.member_id ?? null, today]);
  return { plan_assessment: plan ? 'yes' : 'no', signer: signer?.asks === false ? 'no' : 'yes' };
}
