// Whether an email or text may go to the member or their helper about signing. A safety hold stops both; otherwise each
// channel needs the person's recorded agreement and no STOP on the address. Staff and outside parties have no such record.
// Kept in one function because the shared send function will take its place.
import { query } from '../../db/client.js';
import { todayIn } from './files.js';
import { addressState, normalizeAddress } from '../messaging/people.js';

export interface Reach { channel: 'email' | 'sms' | null; to: string | null; /** Why nothing may be sent, in words for staff. */ refused: string | null; hold: boolean }
export const OTHER_WAYS = 'They can sign on the member website, in person or on paper.';
export async function mayReach(agencyId: string, signer: { kind: string; member_id: string | null; contact_id: string | null; email: string | null; phone: string | null; name: string }): Promise<Reach> {
  const no = (why: string, hold = false): Reach => ({ channel: null, to: null, refused: `${why} ${OTHER_WAYS}`, hold });
  let email = true; let text = true;
  if (signer.kind === 'member') {
    const [m] = await query<{ ok_email: boolean | null; ok_text: boolean | null; safety_hold: boolean | null }>(`select ok_email, ok_text, safety_hold from o_member where id = $1 and agency_id = $2 and deleted_at is null`, [signer.member_id, agencyId]);
    if (!m) return no(`${signer.name} is no longer on file.`);
    if (m.safety_hold) return no('This member has a safety hold, so nothing is sent.', true);
    email = m.ok_email === true; text = m.ok_text === true;
  } else if (signer.kind === 'helper') {
    const [h] = await query<{ may: boolean | null; safety_hold: boolean | null; revoked_on: string | null; valid_until: string | null; timezone: string }>(`select c.may_receive_messages as may, m.safety_hold, c.revoked_on::text, c.valid_until::text, a.timezone from o_member_contact c join o_member m on m.id = c.member_id and m.agency_id = c.agency_id join agency a on a.id = c.agency_id where c.id = $1 and c.agency_id = $2 and c.deleted_at is null`, [signer.contact_id, agencyId]);
    const today = h && todayIn(h.timezone);
    if (!h || (h.revoked_on && h.revoked_on <= today!) || (h.valid_until && h.valid_until < today!)) return no(`${signer.name} is not on the member’s list of helpers.`);
    if (h.safety_hold) return no('This member has a safety hold, so nothing is sent.', true);
    email = text = h.may === true;
  } else return signer.email ? { channel: 'email', to: signer.email, refused: null, hold: false } : { channel: signer.phone ? 'sms' : null, to: signer.phone, refused: null, hold: false };
  const open = async (channel: 'email' | 'sms', address: string | null) => { const at = normalizeAddress(channel, address); return Boolean(at) && !(await addressState(agencyId, channel, at)).optedOut; };
  if (email && await open('email', signer.email)) return { channel: 'email', to: signer.email, refused: null, hold: false };
  if (text && await open('sms', signer.phone)) return { channel: 'sms', to: signer.phone, refused: null, hold: false };
  // With no address at all there is nothing to refuse: the link can still be handed over.
  if (!signer.email && !signer.phone) return { channel: null, to: null, refused: null, hold: false };
  return no(`${signer.name} has not agreed to email or texts.`);
}
