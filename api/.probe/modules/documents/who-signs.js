// Who may sign for a member (FORM-207, FORM-208), worked out from the record: the member; or a parent or guardian, a conservator
// or a person named by a court, and then only with a checked, current authority. A service a minor agreed to alone is signed by
// the minor only, and under a safety hold nobody but the member signs.
import { yearsBetween } from '../clinical/forms-eval.js';
const PARENT = /parent|guardian|conservator|court|foster/i;
const REPRESENTATIVE = /guardian|conservator|court|attorney|representative|surrogate|parent/i;
const day = (value) => (value instanceof Date ? value.toISOString().slice(0, 10) : String(value ?? '').slice(0, 10));
export function authorityFor(member, today) {
    const age = member.date_of_birth ? yearsBetween(day(member.date_of_birth), today) : null;
    const minor = age !== null && age < 18;
    if (member.safety_hold)
        return { memberOnly: true, minor, why: 'Safety hold: only the member may sign.' };
    if (member.is_minor_consent)
        return { memberOnly: true, minor, why: 'The member consented to this care as a minor. Only the member signs, and no parent is told.' };
    if (minor)
        return { memberOnly: false, minor, why: 'The member is under 18. A parent or guardian with checked authority signs.' };
    return { memberOnly: false, minor, why: 'The member is an adult and signs. A conservator or court-named person with checked authority may sign instead.' };
}
export function helperProblem(helper, today, authority) {
    if (authority.memberOnly)
        return authority.why;
    if (!helper.may_sign)
        return 'Not recorded as allowed to sign for the member.';
    if (helper.revoked_on && day(helper.revoked_on) <= today)
        return 'Their permission to sign was revoked.';
    if (helper.valid_from && day(helper.valid_from) > today)
        return 'Their permission to sign has not started yet.';
    if (helper.valid_until && day(helper.valid_until) < today)
        return 'Their permission to sign has expired.';
    if (!helper.authority_verified_on)
        return 'Their authority to sign has not been checked yet.';
    const basis = helper.authority_basis?.trim();
    if (basis && !(authority.minor ? PARENT : REPRESENTATIVE).test(basis))
        return authority.minor ? 'Their authority is not that of a parent, guardian, conservator or court order.' : 'Their authority does not let them sign for an adult.';
    return null;
}
