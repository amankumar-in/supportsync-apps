// Who may sign for a member (FORM-207, FORM-208), worked out from the record: the member; or a parent or guardian, a conservator
// or a person named by a court, and then only with a checked, current authority. A service a minor agreed to alone is signed by
// the minor only, and under a safety hold nobody but the member signs.
import { yearsBetween } from '../clinical/forms-eval.js';

export interface HelperFacts { may_sign: boolean | null; authority_basis?: string | null; authority_covers?: string | null; valid_from?: string | null; valid_until: string | null; revoked_on: string | null; authority_verified_on: string | null }
export interface MemberFacts { date_of_birth?: unknown; is_minor_consent?: unknown; safety_hold?: unknown; [key: string]: unknown }
export interface Authority { memberOnly: boolean; minor: boolean; /** The result in a few words. */ short: string; /** Why, said to the sender before sending. */ why: string }

const PARENT = /parent|guardian|conservator|court|foster/i;
/** For an adult: a conservator, a court order, or the agent the member named in a power of attorney. Being a parent gives no authority over an adult. */
const REPRESENTATIVE = /guardian|conservator|court|attorney|\bpoa\b|health ?care agent|representative|surrogate/i;
const day = (value: unknown) => (value instanceof Date ? value.toISOString().slice(0, 10) : String(value ?? '').slice(0, 10));

export function authorityFor(member: MemberFacts, today: string): Authority {
  const age = member.date_of_birth ? yearsBetween(day(member.date_of_birth), today) : null; const minor = age !== null && age < 18;
  if (member.safety_hold) return { memberOnly: true, minor, short: 'Member only', why: 'Safety hold: only the member may sign.' };
  if (member.is_minor_consent) return { memberOnly: true, minor, short: 'Member only', why: 'The member consented to this care as a minor. Only the member signs, and no parent is told.' };
  if (minor) return { memberOnly: false, minor, short: 'Parent or guardian', why: 'The member is under 18. A parent or guardian with checked authority signs.' };
  return { memberOnly: false, minor, short: 'Member', why: 'The member is an adult and signs. A conservator or court-named person with checked authority may sign instead.' };
}

/** A power of attorney may be for money only, and then it gives no say in care. A health care agent is named for care. Asked
 *  only of an adult's representative whose authority rests on that paper, not on a conservatorship or a court order. */
export function powerProblem(basis: string | null | undefined, covers: string | null | undefined): string | null {
  const words = String(basis ?? '');
  const agent = /health ?care agent/i.test(words);
  if (!agent && !(/attorney|\bpoa\b/i.test(words) && !/guardian|conservator|court/i.test(words))) return null;
  if (covers === 'money') return 'Their power of attorney covers money only, not care.';
  return agent || covers === 'health_care' || covers === 'both' ? null : 'Record what the power of attorney covers before they sign.';
}

export function helperProblem(helper: HelperFacts, today: string, authority: Authority): string | null {
  if (authority.memberOnly) return authority.why;
  if (!helper.may_sign) return 'Not recorded as allowed to sign for the member.';
  if (helper.revoked_on && day(helper.revoked_on) <= today) return 'Their permission to sign was revoked.';
  if (helper.valid_from && day(helper.valid_from) > today) return 'Their permission to sign has not started yet.';
  if (helper.valid_until && day(helper.valid_until) < today) return 'Their permission to sign has expired.';
  if (!helper.authority_verified_on) return 'Their authority to sign has not been checked yet.';
  const basis = helper.authority_basis?.trim();
  if (!basis) return 'What gives them authority to sign is not recorded.';
  if (!(authority.minor ? PARENT : REPRESENTATIVE).test(basis)) return authority.minor ? 'Their authority is not that of a parent, guardian, conservator or court order.' : 'Their authority does not let them sign for an adult.';
  return authority.minor ? null : powerProblem(basis, helper.authority_covers);
}
