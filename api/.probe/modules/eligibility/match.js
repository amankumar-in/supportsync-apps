const str = (v) => (v === null || v === undefined ? '' : String(v)).trim();
const day = (v) => (v ? (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10) : null);
const plain = (v) => str(v).toUpperCase().replace(/[^A-Z0-9]+/g, '');
/** The member's name, birth date and ID as the payer has them, where they differ from the record. Never applied by itself. */
export function identityDifferences(member, coverage, sent, parsed) {
    const person = parsed.patient === 'dependent' && parsed.dependent ? parsed.dependent : parsed.subscriber;
    if (!person)
        return [];
    const out = [];
    const add = (key, on, field, label, from, to) => { if (to && plain(from) !== plain(to))
        out.push({ key, on, field, label, from: from || null, to, state: 'open' }); };
    add('last_name', 'member', 'last_name', 'Last name', str(member.last_name), str(person.lastName));
    add('first_name', 'member', 'first_name', 'First name', str(member.first_name), str(person.firstName));
    if (person.dateOfBirth && day(member.date_of_birth) !== person.dateOfBirth)
        out.push({ key: 'date_of_birth', on: 'member', field: 'date_of_birth', label: 'Date of birth', from: day(member.date_of_birth), to: person.dateOfBirth, state: 'open' });
    if (parsed.patient === 'subscriber' && coverage && person.memberId)
        add('member_number', 'coverage', 'member_number_text', 'Member ID', str(coverage.member_number_text) || sent, person.memberId);
    return out;
}
/** An answer that is not about the question: another trace number, or another person altogether. */
export function belongsTo(sentTrace, traces, differences) {
    if (traces.length && !traces.includes(sentTrace))
        return false;
    const differs = new Set(differences.map((d) => d.key));
    return !(differs.has('member_number') && (differs.has('date_of_birth') || differs.has('last_name')));
}
