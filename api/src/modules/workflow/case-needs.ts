// What a case calls for besides its own fields, for the steps that only some cases have (`needed` on a step): whether the member's plan wants its own assessment form,
// and whether somebody has to be named who signs for the member. Answered each time from what is on file, never stored.
// Precedent: the conditional tasks of an Epic care pathway, which stand on the list only for the patients they are meant for.
import { query } from '../../db/client.js';
import { openTags } from '../../db/scope.js';
import { SIGNS_FOR } from '../documents/who-signs.js';
import { assessmentSource } from '../planforms/assessment.js';

/** The answers a condition can read, as `case_needs.<key>`. */
export const CASE_NEEDS: Record<string, string> = { plan_assessment: 'The plan’s own assessment form is used', signer: 'Somebody else may sign for the member' };

export async function caseNeeds(agencyId: string, episode: { id: string; member_id?: unknown }, today: string): Promise<Record<string, 'yes' | 'no'>> {
  const memberId = episode.member_id ?? null;
  // The plan's form counts where the payer says so, on a case where somebody already filled it in, and while nobody recorded which plan pays: an empty field is no answer.
  const source = await assessmentSource(agencyId, { episodeId: episode.id });
  const plan = source.source === 'plan' || (await query(`select 1 from o_episode where agency_id = $1 and id = $2 and payer_id is null`, [agencyId, episode.id])).length > 0
    || (await query(`select 1 from o_plan_form where agency_id = $1 and episode_id = $2 and form_kind = 'assessment' and status in ('finalized', 'sent', 'acknowledged') and deleted_at is null limit 1`, [agencyId, episode.id])).length > 0;
  return { plan_assessment: plan ? 'yes' : 'no', signer: await somebodyMaySign(agencyId, memberId, today) ? 'yes' : 'no' };
}

/**
 * Whether anything on file points to somebody else who signs for this member. The question "who must sign" goes away only for an adult without any of it: a tick that
 * is missing on a contact, or a paper that has ended, is a reason to ask and never an answer. Only a contact whose authority was revoked no longer counts.
 * Asked with every tag open, because a closed record must not make the question vanish; the answer is yes or no.
 */
async function somebodyMaySign(agencyId: string, memberId: unknown, today: string): Promise<boolean> {
  if (!memberId) return true;
  const revoked = (contact: string) => `exists (select 1 from o_member_contact g where g.agency_id = $1 and g.id = ${contact} and g.revoked_on <= $3::date)`;
  const [found] = await openTags('consent check', () => query<{ adult: boolean; named: boolean }>(
    `select m.date_of_birth <= ($3::date - interval '18 years') as adult,
       exists (select 1 from o_member_contact c where c.agency_id = $1 and c.member_id = m.id and c.deleted_at is null and coalesce(c.revoked_on > $3::date, true)
          and (c.is_guardian or c.may_sign or c.relationship ~* $4 or nullif(trim(c.authority_basis), '') is not null or c.authority_covers is not null or c.authority_document_id is not null))
        or exists (select 1 from o_consent s where s.agency_id = $1 and s.member_id = m.id and s.deleted_at is null and not ${revoked('s.signer_contact_id')}
          and ('representative' = any(s.signers) or s.legal_rep_authority or s.signer_contact_id is not null or s.guardianship_changed_on is not null))
        or exists (select 1 from sig_signer s join o_signature_request r on r.id = s.request_id where r.agency_id = $1 and r.member_id = m.id and s.contact_id is not null and s.signed_at is not null and not ${revoked('s.contact_id')})
        or exists (select 1 from o_referral r where r.agency_id = $1 and r.member_id = m.id and r.deleted_at is null and (r.guardian_consent in ('yes', 'unsure') or r.referrer_relationship ~* $4))
        or exists (select 1 from o_foster_placement p where p.agency_id = $1 and p.member_id = m.id and p.deleted_at is null and coalesce(p.end_on > $3::date, true))
        or exists (select 1 from o_document d where d.agency_id = $1 and d.member_id = m.id and d.deleted_at is null and d.category = 'legal') as named
     from o_member m where m.agency_id = $1 and m.id = $2`, [agencyId, memberId, today, SIGNS_FOR]));
  return found?.adult !== true || found.named !== false;
}
