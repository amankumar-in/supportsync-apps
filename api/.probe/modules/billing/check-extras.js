// ---------- Rules an agency writes ----------
export const RULE_OWNERS = { billing: 'Billing specialist', care_manager: 'Lead care manager', supervisor: 'Supervisor', intake: 'Intake coordinator', administrator: 'Agency administrator', privacy: 'Privacy officer', writer: 'Staff member who wrote the note' };
export const RULE_TEXT_FIELDS = ['payer', 'program', 'staff', 'code', 'modifier', 'diagnosis', 'place_of_service', 'staff_classification', 'contact_method'];
export const RULE_NUMBER_FIELDS = ['units', 'minutes', 'charge', 'days_since_service'];
export const RULE_FIELDS = [...RULE_TEXT_FIELDS, ...RULE_NUMBER_FIELDS];
export const RULE_OPS = ['is', 'is_not', 'more_than', 'less_than', 'is_empty', 'is_not_empty'];
const isNumber = (field) => RULE_NUMBER_FIELDS.includes(field);
const plain = (v) => v.trim().toUpperCase().replace(/\./g, '');
/** A value ending in * stands for everything that starts with it: F1* is every code from F10 to F19. */
const same = (rule, value) => { const a = plain(rule); const b = plain(value); return a.endsWith('*') ? b.startsWith(a.slice(0, -1)) : a === b; };
/** Why a condition makes no sense, or null. Asked before a rule is saved. */
export function conditionProblem(c) {
    const bare = c.op === 'is_empty' || c.op === 'is_not_empty';
    if (bare)
        return null;
    if (!c.values.length || c.values.some((v) => !v.trim()))
        return 'Enter a value.';
    if (isNumber(c.field)) {
        if (!['more_than', 'less_than', 'is', 'is_not'].includes(c.op))
            return 'Choose more than, less than, is or is not.';
        return c.values.length === 1 && Number.isFinite(Number(c.values[0])) ? null : 'Enter one number.';
    }
    return c.op === 'more_than' || c.op === 'less_than' ? 'More than and less than work with numbers only.' : null;
}
export function conditionMet(c, facts) {
    const raw = facts[c.field];
    const list = (Array.isArray(raw) ? raw : [raw]).filter((v) => v !== null && v !== undefined && v !== '');
    if (c.op === 'is_empty')
        return list.length === 0;
    if (c.op === 'is_not_empty')
        return list.length > 0;
    if (isNumber(c.field)) {
        if (!list.length)
            return false;
        const have = Number(list[0]);
        const want = Number(c.values[0]);
        return c.op === 'more_than' ? have > want : c.op === 'less_than' ? have < want : c.op === 'is' ? have === want : have !== want;
    }
    const hit = list.some((v) => c.values.some((w) => same(w, String(v))));
    return c.op === 'is_not' ? !hit : hit;
}
/** A rule speaks when every one of its conditions is met. A rule with no condition never speaks. */
export const ruleFindings = (rules, facts) => rules
    .filter((r) => r.conditions.length > 0 && r.conditions.every((c) => conditionMet(c, facts)))
    .map((r) => ({ code: `agency_rule:${r.id}`, level: r.level, reason: 'agency_rule', message: r.message, owner: RULE_OWNERS[r.owner] }));
// ---------- Holds on everything of one payer, program, staff member, member or code ----------
export const HOLD_SCOPES = ['payer', 'program', 'staff', 'member', 'code'];
export function groupHoldFindings(holds, line, today) {
    return holds.filter((h) => line[h.scope] === h.target && (!h.until || h.until >= today)).map((h) => ({
        code: `group_hold:${h.id}`, level: 'hold', reason: h.reason, owner: 'Billing specialist',
        // A member's name is not written into a finding: findings travel to lists and tasks.
        message: `${h.scope === 'member' ? 'All charges of this member are' : `All charges for ${h.target_label} are`} on hold: ${h.reason_label}${h.note ? `. ${h.note}` : ''}. Put on hold by ${h.by_name}.`,
    }));
}
/** How two services of one day lie in time. Null when they are apart or a time is missing, so nothing is claimed about them. */
export function overlapKind(aStart, aEnd, bStart, bEnd) {
    if (!aStart || !aEnd || !bStart || !bEnd)
        return null;
    const m = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
    const [a1, a2, b1, b2] = [m(aStart), m(aEnd), m(bStart), m(bEnd)];
    if (a1 < b2 && b1 < a2)
        return (a1 <= b1 && a2 >= b2) || (b1 <= a1 && b2 >= a2) ? 'full' : 'part';
    return a2 === b1 || b2 === a1 ? 'back_to_back' : null;
}
// ---------- Diagnosis codes that do not fit the member ----------
/** Housing statuses that mean the member has no home of their own to sleep in. */
export const HOMELESS = ['shelter', 'unsheltered', 'vehicle'];
const HOMELESS_CODES = ['Z5900', 'Z5901', 'Z5902'];
/** The member is recorded as homeless and the charge says nothing of it. The product only says so; a person decides on the code. */
export function homelessFinding(homeless, diagnoses) {
    if (!homeless || diagnoses.some((d) => HOMELESS_CODES.includes(plain(d))))
        return [];
    return [{ code: 'homeless_code_missing', level: 'warning', reason: 'other', owner: 'Billing specialist', message: 'The member’s housing status is homeless, and none of Z59.00, Z59.01 and Z59.02 is on the charge. Add one if it is documented.' }];
}
// Chapters and blocks of ICD-10-CM that belong to one sex or age, after the age and sex lists of the Medicare Code Editor. They only
// warn: a record of sex can be out of date, and payers have stopped refusing claims for it.
const FEMALE = /^(O|N7[0-7]|N8[0-9]|N9[0-8]|C5[1-8]|D06|D25|D26|D27|Z3[349]|Z32)/;
const MALE = /^(N4[0-9]|N5[01]|N53|C6[0-3]|D29|Z125$)/;
const OLDEST = 124;
const AGES = [
    { codes: /^P/, from: 0, to: 0, words: 'a newborn' },
    { codes: /^O/, from: 9, to: 64, words: 'ages 9 to 64' },
    { codes: /^(Z0012|R62)/, from: 0, to: 17, words: 'a person under 18' },
    { codes: /^(Z0000|Z0001|R54|F03|G30)/, from: 15, to: OLDEST, words: 'an adult' },
];
export function memberFitFindings(diagnoses, sex, age) {
    const out = [];
    const kind = String(sex ?? '').toUpperCase().slice(0, 1);
    const warn = (code, d, what) => out.push({ code, level: 'warning', reason: 'other', owner: 'Billing specialist', message: `Diagnosis ${d} is for ${what}, which does not match the member’s record. Check the code, or the member’s details.` });
    for (const d of diagnoses) {
        const c = plain(d);
        if (kind === 'M' && FEMALE.test(c))
            warn('diagnosis_sex', d, 'female members');
        if (kind === 'F' && MALE.test(c))
            warn('diagnosis_sex', d, 'male members');
        const limit = age === null ? undefined : AGES.find((a) => a.codes.test(c) && (age < a.from || age > a.to));
        if (limit)
            warn('diagnosis_age', d, limit.words);
    }
    return out;
}
export const ageOn = (born, date) => {
    if (!born || !/^\d{4}-\d{2}-\d{2}/.test(born))
        return null;
    const years = Number(date.slice(0, 4)) - Number(born.slice(0, 4));
    return date.slice(5, 10) < born.slice(5, 10) ? years - 1 : years;
};
