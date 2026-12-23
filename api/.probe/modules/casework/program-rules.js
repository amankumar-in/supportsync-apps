const BASE = { agreement: false, ascmi: false, firstService: false, authorization: false, coverage: 'payer', planClocks: false };
const RULES = {
    ecm: { ...BASE, name: 'ECM', agreement: true, ascmi: true, firstService: true, coverage: 'always', planClocks: true },
    cs: { ...BASE, name: 'Community Supports', agreement: true, authorization: true, coverage: 'always' },
    ccm: { ...BASE, name: 'Complex Care Management', agreement: true, coverage: 'always' },
    foster: { ...BASE, name: 'foster care', coverage: 'never' }, capts: { ...BASE, name: 'parenting classes', coverage: 'never' }, grant: { ...BASE, name: 'the program', coverage: 'never' },
};
export const rulesOf = (type) => ({ type: type ?? null, ...(RULES[type ?? ''] ?? { ...BASE, name: 'the program' }) });
/** The rules of a case, from its program. */
export async function rulesFor(query, agencyId, programId) {
    const [p] = programId ? await query(`select type from o_program where id = $1 and agency_id = $2`, [programId, agencyId]) : [];
    return rulesOf(p?.type);
}
/** Payers whose money does not depend on the member's coverage. */
const NO_COVERAGE = ['grant', 'self_pay', 'county'];
export async function asksCoverage(query, agencyId, rules, payerId) {
    if (rules.coverage !== 'payer')
        return rules.coverage === 'always';
    if (!payerId)
        return false;
    const [p] = await query(`select type from o_payer where id = $1 and agency_id = $2`, [payerId, agencyId]);
    return Boolean(p) && !NO_COVERAGE.includes(String(p.type));
}
