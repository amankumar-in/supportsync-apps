// When a child signs, per state, with the sources. Every age in the consent rules is read from here; no other file holds one.
// 42 CFR 2.14 was read at ecfr.gov on 23 December 2026. The California sections were known that day only from summaries on legal
// sites, not from leginfo.legislature.ca.gov: their lines below are to be checked against the state's own text.
// Other states come later: add an entry, and ask it for the member's state.

export interface Source { cite: string; says: string; read: string; forLawyer?: string }
export interface MinorRules { adultAge: number; /** From this age a minor may consent to substance use treatment alone. */ ownConsentAge: number; sources: Source[] }

const read = '2026-12-23';
export const MINOR_RULES: { CA: MinorRules } = {
  CA: {
    adultAge: 18,
    ownConsentAge: 12,
    sources: [
      { cite: '42 CFR 2.14(a)', says: 'Where state law lets a minor consent to substance use treatment alone, only the minor may consent to sharing its records.', read },
      { cite: '42 CFR 2.14(b)(1)', says: 'Where state law requires a parent’s consent to the treatment, sharing needs the consent of both the minor and the parent.', read },
      { cite: 'Cal. Fam. Code 6929(b)', says: 'A minor 12 or older may consent to counseling and treatment for a drug or alcohol problem.', read },
      // to be confirmed by the agency's lawyer: replacement narcotic treatment under 18 needs a parent (6929(e))
      { cite: 'Cal. Fam. Code 6929(e)', says: 'Replacement narcotic treatment for a minor needs a parent’s or guardian’s consent.', read, forLawyer: 'for the lawyer to confirm' },
      { cite: 'Cal. Fam. Code 7002', says: 'Who is an emancipated minor: married or once married, on active military duty, or declared emancipated by a court.', read },
      { cite: 'Cal. Fam. Code 6922', says: 'A minor 15 or older who lives apart and manages their own money may consent to their own medical care.', read },
    ],
  },
};
export const rules = MINOR_RULES.CA;

export const isMinorAge = (age: number | null): boolean => age !== null && age < rules.adultAge;
export const underOwnAge = (age: number | null): boolean => age !== null && age < rules.ownConsentAge;

/** A person whose authority a court or the county gave, as recorded. A parent's own right is not one. */
export const COURT_GIVEN = /guardian|conservator|court|county/i;

/** The sharing form is signed by the child as well as the parent: under the age of own consent, in substance use treatment. */
export const childSignsToo = (of: { age: number | null; treatment: boolean; minorConsent?: boolean; safetyHold?: boolean; emancipated?: boolean }): boolean =>
  underOwnAge(of.age) && of.treatment && !of.minorConsent && !of.safetyHold && !of.emancipated;

/** From the age of own consent until adulthood, only the member can permit sharing their substance use information, and does so
 *  on a paper of their own (2.14(a) with 6929(b)). */
export const mayPermitOwnSud = (age: number | null): boolean => isMinorAge(age) && !underOwnAge(age);
/** The consent type of that paper. It is never one of the state form's types, so it replaces and renews nothing of the parent's. */
export const OWN_SUD_CONSENT = 'part2_own';
/** SQL: the consent `alias` is one the member gave, declined or took back alone while under 18. A parent, guardian or other representative is never told that it exists. */
export const givenAloneSql = (alias: string): string =>
  `(${alias}.type = '${OWN_SUD_CONSENT}' or (${alias}.signers @> array['member'] and not ${alias}.signers @> array['representative'] and exists (select 1 from o_member gm where gm.id = ${alias}.member_id and gm.agency_id = ${alias}.agency_id and ${alias}.signed_on < gm.date_of_birth + interval '${rules.adultAge} years')))`;

/** SQL: the plan form `alias` holds what a member of 12 to 17 said in private (planforms/given-alone.ts). Without a date of birth nobody knows that it does not. */
export const formAloneSql = (alias: string): string =>
  `(coalesce(${alias}.private_answers, ${alias}.form_kind = 'assessment') and exists (select 1 from o_member fm where fm.id = ${alias}.member_id and fm.agency_id = ${alias}.agency_id and (fm.date_of_birth is null or (${alias}.created_at >= fm.date_of_birth + interval '${rules.ownConsentAge} years' and ${alias}.created_at < fm.date_of_birth + interval '${rules.adultAge} years'))))`;
const ofForm = (agency: string, doc: string) => `exists (select 1 from o_plan_form pf where pf.agency_id = ${agency} and ${formAloneSql('pf')} and (pf.final_document_id = ${doc} or pf.filled_document_id = ${doc} or exists (select 1 from doc_link pl where pl.agency_id = pf.agency_id and pl.document_id = ${doc} and pl.object = 'plan_form' and pl.record_id = pf.id)))`;
/** SQL: the records behind the document `alias` say today that the member did or said it alone while under 18: a permission, or a plan form with private answers, also its signed copy. A deleted record still says so. */
export const recordsSayAloneSql = (alias: string): string => `(exists (select 1 from o_consent ac where ac.agency_id = ${alias}.agency_id and (ac.document_id = ${alias}.id or ac.signature_request_id in (select r.id from o_signature_request r where r.agency_id = ${alias}.agency_id and r.signed_document_id = ${alias}.id)) and ${givenAloneSql('ac')})
  or ${ofForm(`${alias}.agency_id`, `${alias}.id`)} or exists (select 1 from o_signature_request sr where sr.agency_id = ${alias}.agency_id and sr.signed_document_id = ${alias}.id and ${ofForm(`${alias}.agency_id`, 'sr.document_id')}))`;
/** SQL: no parent or helper gets the document `alias` or hears of it. Once a paper was closed to them it stays closed (`said_alone`, written by said-alone.ts), whatever happens to the record behind it: deleted, corrected, replaced or taken off the file. */
export const paperAloneSql = (alias: string): string => `(${alias}.said_alone is true or ${recordsSayAloneSql(alias)})`;

/** Why a permission to share substance use information, given on a signed form, is not in force. */
export type SudHold = 'child_too' | 'only_member';
export const SUD_HOLD_WORDS: Record<SudHold, string> = {
  child_too: 'The child must sign too before substance use information may be shared.',
  only_member: 'Only the member can permit sharing substance use information.',
};
/** `age` on the day the form was signed; `signers` as the consent record holds them (member, representative). */
export function sudHold(of: { age: number | null; signers: readonly string[] | null | undefined; emancipated?: boolean }): SudHold | null {
  if (!isMinorAge(of.age) || of.emancipated) return null;
  const member = of.signers?.includes('member') ?? false;
  if (underOwnAge(of.age)) return member && of.signers!.includes('representative') ? null : 'child_too';
  return member ? null : 'only_member';
}
