import { ruleNumber, rulesOn } from './rules.js';
/** Homelessness, serious mental illness or addiction, a language barrier: the plan's FAQ counts these members as hard to reach. */
const HARD_TO_REACH = ['homeless_adult', 'homeless_child', 'smi_sud_adult', 'smi_sud_child'];
export const IN_PERSON_METHODS = ['in_person', 'street'];
export async function outreachRule(q, agencyId, episode, on) {
    if (!episode.program_id)
        return null;
    const rules = await rulesOn(q, agencyId, String(episode.program_id), episode.payer_id ? String(episode.payer_id) : null, on);
    const get = (key) => rules.find((r) => r.key === key) ?? null;
    const base = get('outreach_attempts');
    const least = ruleNumber(base);
    if (!base || least === null)
        return null;
    const populations = Array.isArray(episode.populations) ? episode.populations : [];
    let hard = episode.hard_to_reach === true || populations.some((p) => HARD_TO_REACH.includes(p));
    if (!hard && episode.member_id) {
        const [m] = await q(`select interpreter_needed from o_member where id = $1 and agency_id = $2`, [episode.member_id, agencyId]);
        hard = m?.interpreter_needed === true;
    }
    const more = hard ? get('outreach_attempts_hard') : null;
    const used = more && ruleNumber(more) !== null ? more : base;
    return { attempts: ruleNumber(used), in_person: ruleNumber(get('outreach_in_person')) ?? 0, methods: ruleNumber(get('outreach_methods')), days: ruleNumber(get('outreach_days')), confirmed: used.confirmed, source: used.source };
}
export const outreachMet = (rule, made) => (rule ? made.n >= rule.attempts && made.in_person >= rule.in_person && (rule.methods === null || made.methods >= rule.methods) : null);
/** What was tried on a case. Attempts that correct another are not counted twice, and three calls are one method. */
export async function outreachMade(q, agencyId, episodeId) {
    const [m] = await q(`select count(*)::int as n, count(*) filter (where method = any($3::text[]))::int as in_person, count(distinct case when method = 'street' then 'in_person' else method end)::int as methods from o_outreach_attempt where agency_id = $1 and episode_id = $2 and deleted_at is null and corrects_id is null and method <> 'mass'`, [agencyId, episodeId, IN_PERSON_METHODS]);
    return m ?? { n: 0, in_person: 0, methods: 0 };
}
export function outreachNeeds(rule, made) {
    const out = [];
    const attempts = rule?.attempts ?? 1;
    if (made.n < attempts)
        out.push(`${attempts - made.n} more ${attempts - made.n === 1 ? 'attempt' : 'attempts'} (${made.n} of ${attempts} made)`);
    const face = rule ? rule.in_person : 0;
    if (made.in_person < face)
        out.push(face - made.in_person === 1 ? 'one attempt in person' : `${face - made.in_person} attempts in person`);
    if (rule?.methods && made.methods < rule.methods)
        out.push(`another contact method (${made.methods} of ${rule.methods} used)`);
    return out;
}
