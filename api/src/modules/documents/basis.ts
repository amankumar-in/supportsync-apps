// The consent basis of the people on a signature request: what it is now, and what is kept when someone signs.
// basisOf (who-signs.ts) decides; this only reads the records for it.
import { query } from '../../db/client.js';
import type { AgencyRow } from '../../lib/context.js';
import { relationWords } from './relation.js';
import { basisOf, type Basis, type Emancipated, type MemberFacts } from './who-signs.js';

/** The one place the emancipation of a minor comes in. The member record does not hold that fact yet. */
export const emancipatedOf = (_member: MemberFacts): Emancipated | null => null;

export interface BasisSigner { id?: string; kind: string; role: string; member_id: string | null; contact_id: string | null }
/** What is kept with a signature: the basis as it was at that moment, and what it rested on. */
export interface KeptBasis extends Basis { helper_basis: string | null; covers: string | null; checked_on: string | null }

export const NOT_RECORDED = 'Not recorded at the time';
export const NOT_RECORDED_ES = 'No se anotó en ese momento';

/** Whether this signer's signature is a consent for the member: the member, or a helper who signs for them. */
export const givesConsent = (memberId: string | null, s: BasisSigner): boolean =>
  Boolean(memberId) && (s.role === 'signer' || s.role === 'in_person') && (s.kind === 'helper' || (s.kind === 'member' && (s.member_id ?? memberId) === memberId));

async function helperFacts(agencyId: string, memberId: string, contactId: string | null) {
  const [row] = await query<{ first_name: string; last_name: string; relationship: string | null; may_sign: boolean | null; authority_basis: string | null; authority_covers: string | null; valid_from: string | null; valid_until: string | null; revoked_on: string | null; authority_verified_on: string | null }>(
    `select first_name, last_name, relationship, may_sign, authority_basis, authority_covers, valid_from::text, valid_until::text, revoked_on::text, authority_verified_on::text from o_member_contact where id = $1 and agency_id = $2 and member_id = $3 and deleted_at is null`, [contactId, agencyId, memberId]);
  if (!row) return null;
  const relation = await relationWords(agencyId);
  return { ...row, name: `${row.first_name} ${row.last_name}`.trim(), relationship: relation(row.relationship), relationship_es: relation(row.relationship, true) };
}

/** The basis of one signer on a day, from the records as they stand. Null where the signature is not a consent for the member. */
export async function basisFor(agency: Pick<AgencyRow, 'id'>, memberId: string | null, signer: BasisSigner, today: string, others: BasisSigner[] = []): Promise<KeptBasis | null> {
  if (!memberId || !givesConsent(memberId, signer)) return null;
  const [member] = await query<MemberFacts>(`select date_of_birth::text as date_of_birth, coalesce(safety_hold, false) as safety_hold, coalesce(is_minor_consent, false) as is_minor_consent from o_member where id = $1 and agency_id = $2`, [memberId, agency.id]);
  if (!member) return null;
  const emancipated = emancipatedOf(member);
  const beside = signer.kind === 'member' ? others.find((o) => o.kind === 'helper' && givesConsent(memberId, o)) : undefined;
  const facts = signer.kind === 'helper' ? signer : beside;
  const helper = facts ? await helperFacts(agency.id, memberId, facts.contact_id) : null;
  if (signer.kind === 'helper' && !helper) return { key: 'none', words: 'Nobody may sign yet: this helper is no longer on the member’s record.', words_es: 'Esta persona todavía no puede firmar.', helper_basis: null, covers: null, checked_on: null };
  // Their own paper about substance use information rests on the right to consent to that treatment alone.
  const alone = signer.kind === 'member' && signer.id ? (await query(`select 1 from sig_signer s join o_signature_request r on r.id = s.request_id where s.id = $1 and r.agency_id = $2 and (r.payload->>'own_part2')::boolean`, [signer.id, agency.id])).length > 0 : false;
  const found = basisOf(alone ? { ...member, is_minor_consent: true } : member, signer.kind === 'helper' ? helper : null, today, emancipated);
  const kept = (b: Basis, from: typeof helper): KeptBasis => ({ ...b, helper_basis: from?.authority_basis ?? null, covers: from?.authority_covers ?? null, checked_on: from?.authority_verified_on ?? null });
  // A child under 12 who signs beside a parent (PORT-116): the request rests on the parent's basis.
  if (beside && helper && found.key === 'none' && !member.safety_hold) {
    const theirs = basisOf(member, helper, today, emancipated);
    if (theirs.key !== 'none') return kept({ key: theirs.key, words: `Child under 12, signs beside ${helper.name}. ${theirs.words}`, words_es: `Menor de 12 años, firma junto a ${helper.name}. ${theirs.words_es}` }, helper);
  }
  return kept(found, signer.kind === 'helper' ? helper : null);
}

/** The one basis a request rests on: the helper's where one signs, else the member's. */
export function requestKey<T extends { key: string; words: string }>(bases: Array<{ kind: string; basis: T | null }>): T | null {
  const good = bases.filter((b) => b.basis && b.basis.key !== 'none');
  return (good.find((b) => b.kind === 'helper') ?? good[0])?.basis ?? null;
}

/** What a signed request's signatures rested on, for the record made from it. Null for one signed before this was kept. */
export async function keptBasis(agencyId: string, requestId: string): Promise<KeptBasis | null> {
  const rows = await query<{ kind: string; basis: KeptBasis | null }>(`select kind, basis from sig_signer where agency_id = $1 and request_id = $2 and status = 'signed' order by position, created_at`, [agencyId, requestId]);
  return requestKey(rows);
}
