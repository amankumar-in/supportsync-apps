// What happens once a form is in: the signature it asks for goes to the one e-signature engine, the people the form names are told, and a named
// approver gets it in their queue. Nothing here signs: a member's or staff signature is always that person's own act.
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { ifRefused, logFailure } from '../../lib/errors.js';
import { getRecord } from '../../platform/engine.js';
import { allFields, buildPrintPayload, evaluateForm, isSignature, testCondition, tr } from '../clinical/forms-eval.js';
import { createTask, openReview, sysUpdate, todayOf } from '../clinical/common.js';
import { createRequest, onRequestCompleted, onRequestDeclined, sendRequest, startInPerson, suggestSigners } from '../documents/esign.js';
import { notifyUsers } from '../scheduling/notify.js';
import { systemCtx } from '../workflow/store.js';
import { rulesOf } from './rules.js';
import { refreshAssignments } from './assign.js';
const signedBy = (def, evaluation) => [...new Set(allFields(def).filter((f) => isSignature(f) && evaluation.visible[f.key] && f.signer !== 'staff').map((f) => f.signer ?? 'member'))];
/** The page the signer reads and signs: every question shown with its answer. */
function signingText(def, response, evaluation) {
    const lang = (response.language === 'es' ? 'es' : 'en');
    const p = buildPrintPayload(def, evaluation, { lang });
    return p.pages.flatMap((page) => [...(page.title ? [`## ${page.title}`] : []), ...page.sections.flatMap((s) => [...(s.title ? [`**${s.title}**`] : []), ...(s.description ? [s.description] : []), ...s.rows.filter((r) => !['signature', 'initials', 'image', 'divider'].includes(r.kind)).map((r) => (['heading', 'instructions'].includes(r.kind) ? r.label : `${r.label}: ${r.value || (lang === 'es' ? 'Sin respuesta' : 'Not answered')}`))])]).join('\n\n');
}
async function askSignature(ctx, response, def, evaluation) {
    const wanted = signedBy(def, evaluation);
    if (!wanted.length || response.signature_request_id)
        return response;
    const may = (await suggestSigners(ctx, String(response.member_id))).signers.filter((s) => !s.blocked);
    const signers = wanted.map((kind) => may.find((s) => s.kind === kind)).filter(Boolean);
    const made = signers.length !== wanted.length ? null : await createRequest(ctx, {
        title: String(response.form_name), memberId: String(response.member_id), episodeId: response.episode_id ?? null, object: 'form_response', recordId: response.id, signers, payload: { kind: 'form_response' },
        text: { title: String(response.form_name), body: signingText(def, response, evaluation), footer: `${response.number}, version ${response.version}`, category: 'consent', language: response.language === 'es' ? 'es' : 'en' },
    }).catch((e) => ifRefused(null)(e));
    // A signature that cannot be asked for is work for a person, never a form that quietly counts as signed.
    if (!made)
        await createTask(ctx, { subject: `Get the signature for ${response.number}`, assignee_id: String(response.created_by), member_id: String(response.member_id), episode_id: response.episode_id ?? null, type: 'follow_up', priority: 'high', due_date: todayOf(ctx), source: 'Form signature', source_key: `form_response:${response.id}:sign` });
    return sysUpdate(ctx, 'form_response', response.id, { signature_status: 'waiting', signature_request_id: made?.id ?? null });
}
export async function afterComplete(ctx, response, def, evaluation) {
    let saved = await askSignature(ctx, response, def, evaluation);
    const form = await getRecord(ctx, 'form_definition', String(response.form_id), { system: true });
    const rules = rulesOf(form);
    const usersOf = async (w) => (w.user_id ? [w.user_id] : (await query(`select m.user_id from staff_account m join role r on r.id = m.role_id where m.agency_id = $1 and r.key = $2 and m.status = 'active'`, [ctx.agency.id, w.role ?? ''])).map((r) => r.user_id));
    const scope = { answers: evaluation.values, scores: evaluation.scores, ctx: {}, today: todayOf(ctx) };
    const told = [];
    for (const rule of rules.notify ?? [])
        if (testCondition(rule.when, scope))
            told.push(...(await usersOf(rule)));
    // Notices carry no name and no answer: the form is opened after signing in.
    await notifyUsers(ctx.agency.id, [...new Set(told)].filter((u) => u !== ctx.user.id), { kind: 'action', title: 'A form was sent in', body: 'Open it to see the answers.', link: `/forms/responses/${response.id}` });
    if (rules.approver) {
        const reviewer = (await usersOf(rules.approver)).find((u) => u !== ctx.user.id);
        if (reviewer) {
            await openReview(ctx, { type: response.category === 'assessment' ? 'assessment' : 'other', object: 'form_response', record_id: response.id, summary: `${response.form_name} ${response.number}`, member_id: String(response.member_id), episode_id: response.episode_id, reviewer_id: reviewer });
            saved = await sysUpdate(ctx, 'form_response', response.id, { review_status: 'pending', reviewed_by: null, reviewed_at: null, review_comment: null });
        }
    }
    await refreshAssignments(ctx, String(response.member_id));
    return saved;
}
/** The same, for a form the member sent in: done in the name of the person who started it, and the signing page is handed back to the member. */
export async function afterMember(agencyId, responseId, def, evaluation) {
    const system = await systemCtx(agencyId);
    const response = await getRecord(system, 'form_response', responseId, { system: true });
    // In the name of the person who started the form, so that a signature request has someone who asked for it.
    const [who] = await query(`select id, name, email from "user" where id = $1`, [response.created_by]);
    const ctx = who ? { ...system, user: who } : system;
    const saved = await afterComplete(ctx, response, def, evaluateForm(def, evaluation.values, { today: todayOf(ctx) }));
    if (!saved.signature_request_id)
        return { sign: null };
    return { sign: await signNow(ctx, String(saved.signature_request_id), 'member').catch((e) => (logFailure('The member’s signing page could not be opened')(e), null)) };
}
/** Puts the signing page in front of the signer: on the member's own session, or on a device a staff member hands over. */
export async function signNow(ctx, requestId, kind) {
    const [request] = await query(`select status from o_signature_request where agency_id = $1 and id = $2`, [ctx.agency.id, requestId]);
    if (request?.status === 'draft')
        await sendRequest(ctx, requestId, { inPerson: true });
    const [signer] = await query(`select id from sig_signer where agency_id = $1 and request_id = $2 and kind = $3 and status <> 'signed'`, [ctx.agency.id, requestId, kind]);
    return (await startInPerson(ctx, requestId, signer.id)).url;
}
const ours = (request) => request.payload?.kind === 'form_response' && request.related_id;
onRequestCompleted(async (ctx, request) => {
    if (!ours(request))
        return;
    await sysUpdate(ctx, 'form_response', String(request.related_id), { signature_status: 'signed' });
    await query(`update o_task set status = 'completed', completed_at = $3 where agency_id = $1 and source_key = $2 and status = 'open'`, [ctx.agency.id, `form_response:${String(request.related_id)}:sign`, now()]);
    const r = await getRecord(ctx, 'form_response', String(request.related_id), { system: true });
    await refreshAssignments(ctx, String(r.member_id));
});
onRequestDeclined(async (ctx, request) => {
    if (!ours(request))
        return;
    await sysUpdate(ctx, 'form_response', String(request.related_id), { signature_status: 'declined' });
    await createTask(ctx, { subject: `Follow up: the signature was declined (${tr(String(request.title))})`, assignee_id: request.owner_id, member_id: request.member_id, type: 'follow_up', priority: 'high', due_date: todayOf(ctx), source: 'Form signature', source_key: `form_response:${String(request.related_id)}:declined` });
});
