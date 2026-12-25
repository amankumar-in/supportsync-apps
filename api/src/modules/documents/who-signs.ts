// Who may sign for a member (FORM-207, FORM-208), worked out from the record: the member; or a parent or guardian, a conservator
// or a person named by a court, and then only with a checked, current authority. A service a minor agreed to alone is signed by
// the minor only, and under a safety hold nobody but the member signs.
import { yearsBetween } from '../clinical/forms-eval.js';
import { COURT_GIVEN, isMinorAge, rules } from './minor-rules.js';

export interface HelperFacts { /** Recorded by staff that the safety hold is not about this person. No record holds it yet. */ outside_safety_hold?: boolean | null; may_sign: boolean | null; authority_basis?: string | null; authority_covers?: string | null; valid_from?: string | null; valid_until: string | null; revoked_on: string | null; authority_verified_on: string | null }
export interface MemberFacts { date_of_birth?: unknown; is_minor_consent?: unknown; safety_hold?: unknown; [key: string]: unknown }
export interface Authority { memberOnly: boolean; minor: boolean; /** A child under a safety hold: only a court's or the county's person recorded as outside the hold. */ held?: boolean; /** The result in a few words. */ short: string; /** Why, said to the sender before sending. */ why: string }

const PARENT = /parent|guardian|conservator|court|foster/i;
/** For an adult: a conservator, a court order, or the agent the member named in a power of attorney. Being a parent gives no authority over an adult. */
const REPRESENTATIVE = /guardian|conservator|court|attorney|\bpoa\b|health ?care agent|representative|surrogate/i;
/** A relationship that by itself says somebody else may decide for the member, also when nobody ticked “Legal guardian” or “May sign” (SQL reads it with `~*`). It asks a question; it never gives authority. */
export const SIGNS_FOR = 'guardian|conservator|representative|foster|attorney|court';
/** Does this contact point to somebody who may sign for the member? A missing tick or a paper that has ended is a reason to ask. */
export const pointsToSigner = (c: { is_guardian?: boolean | null; may_sign?: boolean | null; relationship?: string | null; authority_basis?: string | null }): boolean => c.is_guardian === true || c.may_sign === true || new RegExp(SIGNS_FOR, 'i').test(c.relationship ?? '') || Boolean(c.authority_basis?.trim());
/** The one place the fact is read. Until a record holds it the answer is no: nobody is assumed to be safe. */
const outsideHold = (helper: HelperFacts) => helper.outside_safety_hold === true;
export const HOLD_WHY = 'Safety hold: only a person appointed by a court or the county, and recorded as not covered by the hold, may sign.';
const day = (value: unknown) => (value instanceof Date ? value.toISOString().slice(0, 10) : String(value ?? '').slice(0, 10));

const BY: Record<string, [string, string]> = { marriage: ['married', 'por matrimonio'], active_duty: ['military duty', 'servicio militar'], court: ['declared by a court', 'declarado por un tribunal'] };
/** A minor the record shows as emancipated (Family Code 7002): consents as an adult does, and a parent no longer counts. */
export const emancipatedOf = (record: object, today: string): Emancipated | null => {
  const member = record as { emancipated_basis?: unknown; emancipated_on?: unknown };
  const words = BY[String(member.emancipated_basis ?? '')]; const on = member.emancipated_on ? day(member.emancipated_on) : '';
  return words && on && on <= today ? { basis: words[0], basis_es: words[1], on } : null;
};

export function authorityFor(member: MemberFacts, today: string): Authority {
  const age = member.date_of_birth ? yearsBetween(day(member.date_of_birth), today) : null; const minor = isMinorAge(age);
  // The hold and a child with no right of their own to consent (minor consent keeps the child's own).
  const free = minor && !member.is_minor_consent && emancipatedOf(member, today) !== null;
  if (member.safety_hold && minor && !member.is_minor_consent && !free) return { memberOnly: false, minor, held: true, short: 'Court or county', why: HOLD_WHY };
  if (member.safety_hold) return { memberOnly: true, minor, short: 'Member only', why: 'Safety hold: only the member may sign.' };
  if (member.is_minor_consent) return { memberOnly: true, minor, short: 'Member only', why: 'The member consented to this care as a minor. Only the member signs, and no parent is told.' };
  if (free) return { memberOnly: false, minor: false, short: 'Member', why: 'The member is an emancipated minor and signs. A conservator or court-named person with checked authority may sign instead.' };
  if (minor) return { memberOnly: false, minor, short: 'Parent or guardian', why: `The member is under ${rules.adultAge}. A parent or guardian with checked authority signs.` };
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
  if (authority.held) return COURT_GIVEN.test(basis) && outsideHold(helper) ? null : HOLD_WHY;
  if (!(authority.minor ? PARENT : REPRESENTATIVE).test(basis)) return authority.minor ? 'Their authority is not that of a parent, guardian, conservator or court order.' : 'Their authority does not let them sign for an adult.';
  return authority.minor ? null : powerProblem(basis, helper.authority_covers);
}

// ---------- On what basis consent is given (FORM-206, FORM-207, FORM-223, PORT-114) ----------
// Nobody types this in: it is worked out from the member and the person signing. What it was at the moment of a signature is
// kept with that signature (documents/basis.ts) and never worked out again for it.

export const BASIS_KEYS = ['own_adult', 'own_minor', 'own_emancipated', 'parent_guardian', 'conservator', 'court_order', 'health_care_agent', 'none'] as const;
export type BasisKey = (typeof BASIS_KEYS)[number];
export interface Basis { key: BasisKey; /** Who and why, for staff. */ words: string; /** The same, where a Spanish-speaking member reads it. */ words_es: string }
/** A court or the law has made this minor able to decide for themselves. The member record has no place for it yet. */
export interface Emancipated { basis: string; on: string; basis_es?: string }
export interface BasisHelper extends HelperFacts { name: string; /** The relationship as words, not the stored value. */ relationship?: string | null; relationship_es?: string | null }

const onDay = (value: unknown, locale: 'en-US' | 'es-US') => new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${day(value)}T12:00:00Z`));
const say = (key: BasisKey, words: string, words_es: string): Basis => ({ key, words, words_es });

export function basisOf(member: MemberFacts, helper: BasisHelper | null, today: string, emancipated: Emancipated | null = emancipatedOf(member, today)): Basis {
  const authority = authorityFor(member, today);
  if (!helper) {
    if (emancipated && !member.is_minor_consent) return say('own_emancipated', `Own consent: emancipated minor (${emancipated.basis}, ${onDay(emancipated.on, 'en-US')})`, `Consentimiento propio: menor emancipado (${emancipated.basis_es ?? emancipated.basis}, ${onDay(emancipated.on, 'es-US')})`);
    if (!authority.minor) return say('own_adult', 'Own consent, adult', 'Consentimiento propio, persona adulta');
    if (member.is_minor_consent) return say('own_minor', 'Own consent: a service a minor may consent to alone', 'Consentimiento propio: un servicio que una persona menor puede aceptar sola');
    return member.safety_hold
      ? say('none', `The member may not sign alone: under ${rules.adultAge}, and there is a safety hold.`, 'Todavía no puede firmar a solas.')
      : say('none', `The member may not sign alone: under ${rules.adultAge}. A parent or guardian with checked authority signs.`, `Todavía no puede firmar a solas: es menor de ${rules.adultAge} años.`);
  }
  // Under a safety hold and for a minor's own consent, no parent or other person is named.
  if (member.safety_hold && !authority.held) return say('none', 'No one else may sign: safety hold.', 'Solo el miembro puede firmar.');
  if (member.is_minor_consent) return say('none', 'No one else may sign: the member consented to this care as a minor.', 'Solo el miembro puede firmar.');
  const problem = helperProblem(helper, today, authority);
  // Under a hold nobody who may not sign is named.
  if (problem) return authority.held ? say('none', HOLD_WHY, 'Todavía nadie puede firmar.') : say('none', `${helper.name} may not sign yet. ${problem}`, `${helper.name} todavía no puede firmar.`);
  const basis = helper.authority_basis!.trim();
  const found: [BasisKey, string, string] = /conservator/i.test(basis) ? ['conservator', 'Conservator', 'Curador']
    : /court|county|foster/i.test(basis) && !/guardian/i.test(basis) ? ['court_order', 'Named by a court', 'Designado por un tribunal']
    : /guardian/i.test(basis) ? ['parent_guardian', 'Guardian', 'Tutor']
    : /parent/i.test(basis) ? ['parent_guardian', 'Parent', 'Padre o madre']
    : /attorney|\bpoa\b/i.test(basis) ? ['health_care_agent', 'Health care agent (power of attorney)', 'Apoderado de atención médica (poder notarial)']
    : /surrogate/i.test(basis) ? ['health_care_agent', 'Health care surrogate', 'Sustituto para decisiones médicas']
    : /health ?care agent/i.test(basis) ? ['health_care_agent', 'Health care agent', 'Apoderado de atención médica']
    : ['health_care_agent', 'Representative', 'Representante'];
  const [key, title, titleEs] = found;
  const words = (es: boolean) => {
    const label = es ? titleEs : title; const relation = (es ? helper.relationship_es : helper.relationship)?.trim();
    const said = relation && !label.toLowerCase().includes(relation.toLowerCase()) ? `, ${relation.toLowerCase()}` : '';
    const locale = es ? 'es-US' : 'en-US';
    return `${label}: ${helper.name}${said}, ${es ? 'autoridad comprobada el' : 'authority checked'} ${onDay(helper.authority_verified_on, locale)}${helper.valid_until ? `, ${es ? 'válida hasta el' : 'valid until'} ${onDay(helper.valid_until, locale)}` : ''}`;
  };
  return say(key, words(false), words(true));
}
