import { create, isoDate, rows } from './store.js';
/**
 * The Medicare Beneficiary Identifier: 11 characters; positions 1, 4, 7, 10 and 11 are digits (the first is never 0);
 * positions 2, 5, 8 and 9 are letters; positions 3 and 6 are a letter or a digit; the letters S, L, O, I, B and Z are
 * never used. Source: CMS, "Understanding the Medicare Beneficiary Identifier (MBI) Format".
 */
const L = '[AC-HJKMNP-RT-Y]';
const MBI = new RegExp(`^[1-9]${L}(${L}|\\d)\\d${L}(${L}|\\d)\\d${L}${L}\\d\\d$`);
export const cleanMbi = (value) => String(value ?? '').toUpperCase().replace(/[\s-]/g, '');
export function mbiProblem(value) {
    const v = cleanMbi(value);
    if (!v)
        return 'missing';
    // A Social Security number, or the old Medicare number built from one (nine digits and a suffix), is never the Medicare ID.
    if (/^\d{9}[A-Z]?[A-Z0-9]?$/.test(v))
        return 'looks_like_ssn';
    return MBI.test(v) ? null : 'bad_format';
}
export const isMedicareB = (payer) => payer?.type === 'medicare_b';
const inForce = (r, date, from = 'effective_from', to = 'effective_to') => (!r[from] || String(isoDate(r[from])) <= date) && (!r[to] || String(isoDate(r[to])) >= date) && r.status !== 'inactive';
/** The starting list of practitioner types that may bill Part B under their own name. Dates are entered once and then kept by the agency. */
const STARTING_TYPES = [
    ...['physician', 'nurse_practitioner', 'physician_assistant', 'clinical_nurse_specialist', 'nurse_midwife', 'clinical_psychologist', 'clinical_social_worker'].map((practitioner_type) => ({ practitioner_type, source: 'Starting list. Verify against CMS enrollment rules.' })),
    ...['marriage_family_therapist', 'mental_health_counselor'].map((practitioner_type) => ({ practitioner_type, may_bill_from: '2024-01-01', source: 'CMS: Marriage and Family Therapists & Mental Health Counselors (Consolidated Appropriations Act, 2023, section 4121)' })),
];
export async function ensureBillingTypes(ctx) {
    const have = await rows(ctx, 'medicare_billing_type', 'true', [], 'limit 1');
    if (have.length)
        return;
    for (const t of STARTING_TYPES)
        await create(ctx, 'medicare_billing_type', { ...t, confirmed: false, standard: true });
}
export async function practitionerEnrollment(ctx, userId, date) {
    if (typeof userId !== 'string' || !userId)
        return null;
    const list = await rows(ctx, 'medicare_enrollment', `t.scope = 'practitioner' and t.user_id = $2`, [userId], 'order by t.effective_from desc');
    return list.find((e) => inForce(e, date)) ?? null;
}
export async function agencyEnrollment(ctx, billingProviderId, date) {
    const list = await rows(ctx, 'medicare_enrollment', `t.scope = 'agency'`, [], 'order by t.effective_from desc');
    return list.find((e) => inForce(e, date) && (!e.billing_provider_id || !billingProviderId || e.billing_provider_id === billingProviderId)) ?? null;
}
export async function mayBillDirectly(ctx, type, date) {
    await ensureBillingTypes(ctx);
    if (!type)
        return false;
    const list = await rows(ctx, 'medicare_billing_type', 't.practitioner_type = $2', [type]);
    return list.some((r) => inForce(r, date, 'may_bill_from', 'may_bill_until'));
}
export async function payerRule(ctx, payerId, kind, date) {
    if (!payerId)
        return null;
    const list = await rows(ctx, 'payer_coding_rule', 't.payer_id = $2 and t.kind = $3', [payerId, kind], 'order by t.effective_from desc');
    return list.find((r) => inForce(r, date)) ?? null;
}
/** A signed notice that covers this member, code and date. */
export async function abnOnFile(ctx, memberId, code, date) {
    const list = await rows(ctx, 'abn_notice', `t.member_id = $2 and t.signed_on is not null and t.option_chosen in ('1', '2')`, [memberId], 'order by t.signed_on desc');
    return list.find((a) => String(isoDate(a.signed_on)) <= date && String(isoDate(a.valid_until ?? a.signed_on)) >= date && (!a.service_code || !code || a.service_code === code)) ?? null;
}
const ABN_MODIFIER = 'GA';
const splitMods = (v) => String(v ?? '').split(/\s+/).filter(Boolean);
/** Everything the charge check needs for a Medicare Part B charge. Null for any other payer. */
export async function medicareFacts(ctx, input) {
    const { line, payer, coverage, modifiers, date } = input;
    if (!isMedicareB(payer))
        return null;
    const rendering = await practitionerEnrollment(ctx, line.rendering_user_id, date);
    const supervisor = rendering ? null : await practitionerEnrollment(ctx, line.supervising_user_id, date);
    const used = rendering ?? supervisor;
    const who = rendering ? 'rendering' : line.supervising_user_id ? 'supervisor' : 'none';
    const person = who === 'none' ? null : await ctxName(ctx, who === 'rendering' ? line.rendering_user_id : line.supervising_user_id);
    const method = String(line.contact_method ?? '');
    const tele = line.telehealth ? await payerRule(ctx, payer.id, ['phone', 'text', 'email'].includes(method) ? 'telehealth_audio' : 'telehealth_video', date) : null;
    const incident = await payerRule(ctx, payer.id, 'incident_to', date);
    const abnRule = await payerRule(ctx, payer.id, 'abn', date);
    const abnModifier = splitMods(abnRule?.modifiers)[0] ?? ABN_MODIFIER;
    const problem = mbiProblem(coverage?.member_number_text);
    return {
        mbi: problem ?? 'ok',
        agencyEnrolled: Boolean(await agencyEnrollment(ctx, input.contract?.billing_provider_id ?? null, date)),
        billing: { who, enrolled: Boolean(used), typeAllowed: used ? await mayBillDirectly(ctx, used.practitioner_type, date) : false, type: used?.practitioner_type ?? null, name: person },
        incidentTo: !rendering, reportingRuleSet: Boolean(payer.incident_to_reporting), incidentRuleModifiers: splitMods(incident?.modifiers),
        telehealth: line.telehealth ? { rule: Boolean(tele), pos: tele?.place_of_service ?? null, modifiers: splitMods(tele?.modifiers) } : null,
        abn: { onFile: Boolean(await abnOnFile(ctx, line.member_id, line.service_code ?? null, date)), modifierOnLine: modifiers.includes(abnModifier), modifier: abnModifier },
    };
}
async function ctxName(ctx, userId) {
    if (typeof userId !== 'string' || !userId)
        return null;
    const { query } = await import('../../db/client.js');
    const [u] = await query(`select u.name from "user" u join membership m on m.user_id = u.id where m.agency_id = $1 and u.id = $2`, [ctx.agency.id, userId]);
    return u?.name ?? null;
}
/** Does the member have Medicare Part B on this date? (Used to bill Medicare before Medi-Cal, and before billing the member.) */
export async function medicareCoverageOn(ctx, memberId, date) {
    const { query } = await import('../../db/client.js');
    const [c] = await query(`select c.*, p.name as payer_name from o_coverage c join o_payer p on p.id = c.payer_id where c.agency_id = $1 and c.deleted_at is null and c.member_id = $2 and p.type = 'medicare_b'
       and coalesce(c.status, 'active') <> 'inactive' and (c.effective_date is null or c.effective_date <= $3) and (c.end_date is null or c.end_date >= $3) limit 1`, [ctx.agency.id, memberId, date]);
    return c ?? null;
}
