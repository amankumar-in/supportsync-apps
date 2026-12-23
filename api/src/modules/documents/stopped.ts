// Whether a person who was asked to sign for a member may still use their link (PORT-115, PORT-114). It is asked every time the
// link is used, so a safety hold set, a permission taken back or an authority that ran out after sending stops the link at once.
// Signing for a member needs the authority on the helper's record. Access to the member website is a different thing: it opens
// the way in through that website and nothing else.
// The reason is for staff; the person holding the link is told only to call.
import { query } from '../../db/client.js';
import type { AgencyRow } from '../../lib/context.js';
import { todayIn } from './files.js';
import { contactProblem, type ContactFacts } from '../portal/access.js';
import { authorityFor, basisOf, helperProblem } from './who-signs.js';
import { emancipatedOf } from './basis.js';

export interface Held { kind: string; role: string; member_id: string | null; contact_id: string | null }

const day = (value: unknown): string | null => (value ? (value instanceof Date ? value.toISOString() : String(value)).slice(0, 10) : null);

export async function stoppedWhy(agency: Pick<AgencyRow, 'id' | 'timezone'>, request: { member_id: string | null }, signer: Held): Promise<string | null> {
  const memberId = request.member_id;
  if (!memberId || signer.kind === 'staff') return null;
  const own = signer.kind === 'member' && (signer.member_id ?? memberId) === memberId;
  const [member] = await query<{ id: string; date_of_birth: string | null; safety_hold: boolean; is_minor_consent: boolean }>(
    `select id, date_of_birth::text as date_of_birth, coalesce(safety_hold, false) as safety_hold, coalesce(is_minor_consent, false) as is_minor_consent from o_member where id = $1 and agency_id = $2`, [memberId, agency.id]);
  if (!member) return null;
  if (own) {
    const basis = basisOf(member, null, todayIn(agency.timezone), emancipatedOf(member));
    return member.safety_hold && basis.key === 'none' && signer.role !== 'copy' && signer.role !== 'viewer' ? basis.words : null;
  }
  const held = authorityFor(member, todayIn(agency.timezone)).held && signer.kind === 'helper' && signer.role !== 'copy' && signer.role !== 'viewer';
  if (member.safety_hold && !held) return 'This member has a safety hold. Only the member may sign.';
  if (signer.kind !== 'helper' || signer.role === 'witness') return null;
  const today = todayIn(agency.timezone);
  const [row] = await query<Record<string, unknown>>(`select * from o_member_contact where id = $1 and agency_id = $2 and member_id = $3 and deleted_at is null`, [signer.contact_id, agency.id, memberId]);
  if (!row) return 'This person is no longer on the member’s record.';
  const contact = { ...row, valid_from: day(row.valid_from), valid_until: day(row.valid_until), revoked_on: day(row.revoked_on), deleted: false } as unknown as ContactFacts;
  if (contactProblem(contact, today)) return 'Their authority on the member’s record has ended or has not started.';
  const authority = authorityFor(member, today);
  if (authority.memberOnly) return authority.why;
  if (signer.role !== 'copy' && signer.role !== 'viewer') return helperProblem({ ...contact, authority_basis: row.authority_basis as string | null, authority_covers: row.authority_covers as string | null, authority_verified_on: day(row.authority_verified_on) }, today, authority);
  return null;
}
