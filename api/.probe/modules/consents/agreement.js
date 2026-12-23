// The agreement to read and sign on a screen (15 USC 7001(c)). A member gives it once, in their own session, and it holds until
// they take it back. After that nothing is sent to them for an electronic signature; what they already signed stays signed.
import { query } from '../../db/client.js';
import { dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { createRecord, updateRecord } from '../../platform/engine.js';
import { sys } from '../clinical/common.js';
import { consentStatus, toDay } from '../clinical/rules.js';
import { renderTemplate } from '../documents/template.js';
import { allForms, draftAllowed, wordingProblem } from './forms.js';
export async function agreementOf(agency, memberId) {
    const rows = await query(`select * from o_consent where agency_id = $1 and member_id = $2 and type = 'electronic_records' and deleted_at is null and signed_on is not null order by created_at desc limit 1`, [agency.id, memberId]);
    const last = rows[0];
    if (!last)
        return { state: 'none', id: null, number: null, on: null };
    const live = ['active', 'expiring'].includes(consentStatus(last, dayIn(agency.timezone, now())));
    return { state: live ? 'given' : 'withdrawn', id: String(last.id), number: String(last.number ?? ''), on: toDay(live ? last.signed_on : last.revocation_effective_on ?? last.ended_on) };
}
/** The agency's own approved wording in this language, or null: the page then shows the product's six points. */
export async function agreementText(agency, member, language) {
    const form = (await allForms(agency.id)).find((f) => f.consent_type === 'electronic_records' && f.active);
    if (!form || wordingProblem(form, language, draftAllowed(agency, member)))
        return null;
    const { texts } = form.wording[language];
    return { title: texts.title, body: renderTemplate(texts.body, { agency: { name: agency.name, phone: agency.phone ?? '' } }, dayIn(agency.timezone, now())).text, template_id: form.key, version: form.version ?? 1 };
}
export async function recordAgreement(ctx, input) {
    const have = await agreementOf(ctx.agency, input.memberId);
    if (have.state === 'given')
        return have.id;
    const today = dayIn(ctx.agency.timezone, now());
    const saved = await createRecord(ctx, 'consent', sys({
        member_id: input.memberId, type: 'electronic_records', signers: ['member'], signer_name: input.name, method: 'electronic', signed_on: today, received_on: today, language: input.language, signature_request_id: input.requestId ?? null,
        template_id: input.template?.template_id ?? null, template_version: input.template?.version ?? null, collected_by: null,
    }), { system: true });
    return saved.id;
}
export async function withdrawAgreement(ctx, memberId, notes) {
    const have = await agreementOf(ctx.agency, memberId);
    if (have.state !== 'given')
        return false;
    const today = dayIn(ctx.agency.timezone, now());
    await updateRecord(ctx, 'consent', have.id, sys({ revocation_signed_on: today, revocation_received_on: today, revocation_method: 'electronic', notes }), { system: true, reason: 'Electronic records agreement withdrawn' });
    return true;
}
