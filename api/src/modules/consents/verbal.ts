// Whether a recorded verbal consent may be used for a member, for consent to documents and plan forms (PORT-123). It is a fact
// about the health plan, kept on the plan's own page beside the other things a plan accepts, and read through the member's
// coverage in force. No plan, or no answer on record with where it was confirmed, means it is not accepted, and the reason says
// what to do next. A practice agency holds only fictional people and may. A verbal agreement to a telehealth visit noted in the
// chart is a different thing and asks nothing of the plan.
import { query } from '../../db/client.js';
import type { AgencyRow } from '../../lib/context.js';
import { badRequest } from '../../lib/errors.js';
import { isFictionalOnly } from '../platform-console/tenant-info.js';
import { todayIn } from '../documents/files.js';

export interface VerbalAnswer { ok: boolean; why: string | null }

export async function verbalAccepted(ctx: { agency: { id: string } }, memberId: string | null | undefined): Promise<VerbalAnswer> {
  const [agency] = await query<AgencyRow>(`select * from agency where id = $1`, [ctx.agency.id]);
  if (agency && isFictionalOnly(agency)) return { ok: true, why: null };
  const none = { ok: false, why: 'No health plan on file, so a recorded verbal consent can’t be accepted. Add the coverage on the member’s page, or use a signature or paper.' };
  if (!agency || !memberId) return none;
  const [plan] = await query<{ name: string; verbal_consent: string | null; verbal_consent_ref: string | null }>(
    `select p.name, p.verbal_consent, p.verbal_consent_ref from o_coverage c join o_payer p on p.id = c.payer_id and p.agency_id = c.agency_id
      where c.agency_id = $1 and c.member_id = $2 and c.deleted_at is null and coalesce(c.status, 'active') = 'active' and c.effective_date <= $3 and (c.end_date is null or c.end_date >= $3)
      order by coalesce(c.rank, 1), c.effective_date desc limit 1`, [agency.id, memberId, todayIn(agency.timezone)]);
  if (!plan) return none;
  if (!['yes', 'conditions'].includes(String(plan.verbal_consent ?? '')) || !plan.verbal_consent_ref?.trim()) return { ok: false, why: `${plan.name} has not recorded that it accepts a verbal consent, so it can’t be used. Record the plan’s written answer on its page, or use a signature or paper.` };
  return { ok: true, why: null };
}

/** "A named staff member plus a recording reference or a staff witness." */
export async function staffWitness(agencyId: string, witness: string | null | undefined, recording: string | null | undefined, self: string, agreed?: boolean | null): Promise<string | null> {
  // Recording a call needs every party's consent, captured on its own.
  if (recording?.trim() && !agreed) throw badRequest('Confirm that everyone on the call agreed to the recording.');
  const name = witness?.trim() ?? '';
  if (!name) { if (recording?.trim()) return null; throw badRequest('Give the recording reference or name a staff witness.'); }
  if (name.toLowerCase() === self.trim().toLowerCase()) throw badRequest('The witness must be a different person from the staff member recording the consent.');
  const [found] = await query<{ name: string }>(`select u.name from membership m join "user" u on u.id = m.user_id where m.agency_id = $1 and lower(u.name) = lower($2)`, [agencyId, name]);
  if (!found) throw badRequest('The witness must be a staff member of your agency.');
  return found.name;
}
