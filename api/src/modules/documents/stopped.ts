// Whether a person who was asked to sign for a member may still use their link (PORT-115, PORT-114). It is asked every time the
// link is used, so a safety hold set, a permission taken back or an authority that ran out after sending stops the link at once.
// The reason is for staff; the person holding the link is told only to call.
import { query } from '../../db/client.js';
import type { AgencyRow } from '../../lib/context.js';
import { todayIn } from './files.js';
import { ageOn, contactProblem, grantProblem, type ContactFacts, type GrantFacts } from '../portal/access.js';
import { authorityFor, helperProblem } from './who-signs.js';

export interface Held { kind: string; role: string; member_id: string | null; contact_id: string | null }

const day = (value: unknown): string | null => (value ? (value instanceof Date ? value.toISOString() : String(value)).slice(0, 10) : null);

export async function stoppedWhy(agency: Pick<AgencyRow, 'id' | 'timezone'>, request: { member_id: string | null; sent_at?: Date | string | null }, signer: Held): Promise<string | null> {
  const memberId = request.member_id;
  if (!memberId || signer.kind === 'staff' || (signer.kind === 'member' && (signer.member_id ?? memberId) === memberId)) return null;
  const [member] = await query<{ id: string; date_of_birth: string | null; safety_hold: boolean; is_minor_consent: boolean }>(
    `select id, date_of_birth::text as date_of_birth, coalesce(safety_hold, false) as safety_hold, coalesce(is_minor_consent, false) as is_minor_consent from o_member where id = $1 and agency_id = $2`, [memberId, agency.id]);
  if (!member) return null;
  if (member.safety_hold) return 'This member has a safety hold. Only the member may sign.';
  if (signer.kind !== 'helper' || signer.role === 'witness') return null;
  const today = todayIn(agency.timezone);
  const [row] = await query<Record<string, unknown>>(`select * from o_member_contact where id = $1 and agency_id = $2 and member_id = $3 and deleted_at is null`, [signer.contact_id, agency.id, memberId]);
  if (!row) return 'This person is no longer on the member’s record.';
  const contact = { ...row, valid_from: day(row.valid_from), valid_until: day(row.valid_until), revoked_on: day(row.revoked_on), deleted: false } as unknown as ContactFacts;
  if (contactProblem(contact, today)) return 'Their authority on the member’s record has ended or has not started.';
  const authority = authorityFor(member, today);
  if (authority.memberOnly) return authority.why;
  if (signer.role !== 'copy' && signer.role !== 'viewer') {
    const problem = helperProblem({ ...contact, authority_basis: row.authority_basis as string | null, authority_verified_on: day(row.authority_verified_on) }, today, authority);
    if (problem) return problem;
  }
  if (signer.role !== 'copy' && signer.role !== 'viewer') return accessWhy(agency, member, signer.contact_id, request.sent_at ?? null);
  // Someone who only receives a copy needs no access of their own, but loses the link when the access they had is taken away.
  const why = await accessWhy(agency, member, signer.contact_id, request.sent_at ?? null);
  return why === ENDED ? why : null;
}

const ENDED = 'Their access for this member has ended.';
const NONE = 'This person has no approved access for the member.';

/** A helper signs only with approved access in force that matches why they may sign (PORT-114): a parent’s or guardian’s for a
 *  child, a conservator’s or a court’s for anyone. Access a member gave by choice is not authority to sign for them. */
export async function accessWhy(agency: Pick<AgencyRow, 'id' | 'timezone'>, member: { id: string; date_of_birth: string | null; safety_hold: boolean; is_minor_consent: boolean }, contactId: string | null, sentAt: Date | string | null): Promise<string | null> {
  const today = todayIn(agency.timezone);
  const grants = await query<GrantFacts & { revoked_at: Date | null }>(`select id, member_id, contact_id, account_id, scopes, basis, starts_on::text as starts_on, expires_on::text as expires_on, revoked_at from portal_grant where agency_id = $1 and contact_id = $2 and member_id = $3`, [agency.id, contactId, member.id]);
  const age = ageOn(member.date_of_birth, today); const child = age !== null && age < 18;
  const matching = grants.filter((g) => g.basis === 'conservator_or_court' || (child && g.basis === 'parent_guardian_of_minor'));
  if (matching.some((g) => !grantProblem(g as unknown as GrantFacts, member, today))) return null;
  const sent = sentAt ? new Date(sentAt) : null; const sentDay = sent ? todayIn(agency.timezone, sent) : today;
  return sent && grants.some((g) => (!g.revoked_at || new Date(g.revoked_at) >= sent) && (!g.expires_on || g.expires_on >= sentDay)) ? ENDED : NONE;
}
