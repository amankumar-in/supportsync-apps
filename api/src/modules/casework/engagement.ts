/** What the five state engagement values mean (MEMB-201). The stored keys: pending, outreach_initiated, accepted
 *  (shown as "Enrolled"), declined, excluded. Ask here; do not compare the words elsewhere. */
import { query } from '../../db/client.js';

type Episode = Record<string, unknown>;
/** The member was reached and agreed to take part. */
export const hasAgreed = (e: Episode): boolean => e.engagement_status === 'accepted';
/** Nobody has an answer yet. */
export const awaitingOutreach = (e: Episode): boolean => !e.engagement_status || e.engagement_status === 'pending';
/** The member will not be enrolled, and why. */
export const notTakingPart = (e: Episode): 'declined' | 'excluded' | null =>
  e.engagement_status === 'excluded' || e.not_enrolled_reason === 'excluded' ? 'excluded' : e.engagement_status === 'declined' || e.not_enrolled_reason === 'declined' ? 'declined' : null;

/** "Referral loop closed" was once written over an episode's engagement when its case closed. It belongs to the
 *  referral's own history. What the episode still proves is put back; the closing date and reason stay. */
export async function restoreEngagement(): Promise<void> {
  await query(`update o_episode set
      closed_on = coalesce(closed_on, engagement_status_date),
      engagement_reason = coalesce(engagement_reason, 'Recorded before as referral loop closed' || coalesce(' on ' || engagement_status_date::text, '')),
      engagement_status = case when enrolled_on is not null then 'accepted' when not_enrolled_reason in ('declined', 'excluded') then not_enrolled_reason else null end,
      engagement_status_date = case when enrolled_on is not null then enrolled_on else engagement_status_date end
    where engagement_status = 'loop_closed'`);
}
