// A plan's form worked by hand: for a health plan whose forms have no field map here, and the fallback when a mapped form cannot be used.
// Staff download the plan's own blank, fill and sign it outside SupportSync and upload it. SupportSync keeps the steps: it never fills,
// signs or sends. It is a plan form like any other (form_set by_hand), so workflows, closings and authorizations read it the same way.
// The order of the steps and what each needs are the rules of readiness/manual.ts. Precedents: CoverMyMeds' key and status for each
// request, Asana's task with a due date; research FM-102, PK-R07. CONS-098 to CONS-106.
import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { addDays, agencyToday, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { fieldError } from '../../platform/actions.js';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { createRecord as engineCreate, getRecord, onRecordEvent, updateRecord as engineUpdate } from '../../platform/engine.js';
import { closeTask, createTask, openReview } from '../clinical/common.js';
import { getDocument } from '../documents/files.js';
import { Refused } from '../platform-console/readiness/golive-rules.js';
import { attachBlank, MANUAL_LABEL, MANUAL_STEP_LABEL, newManualItem, recordStep, signedCopyUnchanged } from '../platform-console/readiness/manual.js';
import { loadSubject } from './facts.js';
import { internal } from './internal.js';
import './tables.js';
/** The fields of a form are read-only everywhere else; the permission was checked before. */
const createRecord = (ctx, object, values) => engineCreate(ctx, object, values, { system: true });
const updateRecord = (ctx, object, id, values, options = {}) => engineUpdate(ctx, object, id, values, { ...options, system: true });
export const BY_HAND = 'by_hand';
/** What a form is for. The workflow reads the kind: a sent assessment form finishes the step that asks for it. A consent has its own path (modules/consents). */
export const HAND_KINDS = { referral: 'Referral', screening: 'Screening', assessment: 'Assessment', care_plan: 'Care plan', authorization: 'Authorization request', discontinuation: 'Discontinuation', report: 'Report', other: 'Other' };
const MIMES = { '%PDF-': 'application/pdf' };
const BLANK = `form_id as id, payer_id, title, kind, number, edition, language, source, sha256, file_name, mime, added_by_name, fetched_at as added_at, to_char(checked_on, 'YYYY-MM-DD') as checked_on, checked_by_name, retired_at, replaces`;
const may = (ctx, level) => { if (!ctx.can(`plan_form.${level}`))
    throw forbidden(level === 'view' ? 'Your role cannot open plan forms.' : 'Your role cannot work on plan forms.'); };
const text = (v) => (v === null || v === undefined ? '' : String(v));
const day = (v) => (v instanceof Date ? v.toISOString().slice(0, 10) : text(v).slice(0, 10) || null);
/** The rules speak in plain sentences; a refusal of theirs is an answer, not a failure. */
const ruled = (work) => { try {
    return work();
}
catch (e) {
    if (e instanceof Refused)
        throw conflict(e.message);
    throw e;
} };
// ---------- The plan's blanks ----------
export const blanksOf = (agencyId, payerId, all = false) => query(`select ${BLANK} from plan_form_blank where form_set = '${BY_HAND}' and agency_id = $1 and payer_id = $2 ${all ? '' : 'and retired_at is null'} order by retired_at is not null, title, fetched_at desc`, [agencyId, payerId]);
export async function blankOf(agencyId, id) { const [b] = await query(`select ${BLANK}, bytes from plan_form_blank where form_set = '${BY_HAND}' and agency_id = $1 and form_id = $2`, [agencyId, id]); if (!b)
    throw notFound('Blank form'); return b; }
/** Adds a plan's blank, or its next edition. An edition is never changed: forms already made keep the one they were made on. */
export async function addOwnBlank(ctx, input, file) {
    if (!ctx.can('setup.agency') && !ctx.can('payer.edit'))
        throw forbidden('Your role cannot add a plan’s blank forms.');
    await getRecord(ctx, 'payer', input.payerId);
    if (!input.title.trim())
        throw fieldError('title', 'Form name is required.');
    if (!input.edition.trim())
        throw fieldError('edition', 'Edition is required.');
    if (!(input.kind in HAND_KINDS))
        throw fieldError('kind', 'Type is required.');
    if (!/^https?:\/\/\S+\.\S+/.test(input.source.trim()) && input.source.trim().length < 5)
        throw fieldError('source', 'Say where the blank came from: the page of the plan, or who sent it and when.');
    const mime = MIMES[file.bytes.subarray(0, 5).toString('latin1')];
    if (!mime)
        throw badRequest('The blank must be a PDF.');
    const sha = createHash('sha256').update(file.bytes).digest('hex');
    const [same] = await query(`select title, edition, payer_id from plan_form_blank where form_set = '${BY_HAND}' and agency_id = $1 and sha256 = $2 and retired_at is null limit 1`, [ctx.agency.id, sha]);
    if (same)
        throw conflict(same.payer_id === input.payerId ? `This file is already kept as “${same.title}”, edition ${same.edition}.` : `This file is kept as the form “${same.title}” of another plan. A plan’s form is never used for a different plan.`);
    const old = input.replaces ? await blankOf(ctx.agency.id, input.replaces) : null;
    if (old && (old.payer_id !== input.payerId || old.retired_at))
        throw conflict('The edition this replaces is not a current form of this plan.');
    const id = randomUUID();
    const at = now();
    await query(`insert into plan_form_blank (form_set, form_id, sha256, bytes, fetched_at, source, agency_id, payer_id, title, kind, number, edition, language, file_name, mime, added_by_name, checked_on, checked_by_name, replaces) values ('${BY_HAND}',$1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$15,$17)`, [id, sha, file.bytes, at, input.source.trim(), ctx.agency.id, input.payerId, input.title.trim(), input.kind, input.number?.trim() || null, input.edition.trim(), input.language?.trim() || null, file.name.slice(0, 200), mime, ctx.user.name, agencyToday(ctx), old?.id ?? null]);
    if (old)
        await query(`update plan_form_blank set retired_at = $2 where form_set = '${BY_HAND}' and form_id = $1`, [old.id, at]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: 'payer', recordId: input.payerId, summary: old ? `Added edition ${input.edition.trim()} of the blank form “${input.title.trim()}”; edition ${old.edition} is no longer used for new forms` : `Added the blank form “${input.title.trim()}”, edition ${input.edition.trim()}`, ip: ctx.ip, userAgent: ctx.userAgent });
    const { bytes: _bytes, ...b } = await blankOf(ctx.agency.id, id);
    return b;
}
const stepsOf = (r) => (Array.isArray(r.by_hand_steps) ? r.by_hand_steps : []);
/** The rules' own picture of the form, from what is on record. */
function itemOf(r) { const item = newManualItem(text(r.payer_id), '', text(r.form_title)); item.blank = { fingerprint: text(r.blank_sha256), sourceUrl: '', planId: text(r.payer_id) }; item.events = stepsOf(r).map((s) => ({ step: s.step, on: s.on, by: s.by, note: s.note, fingerprint: s.fingerprint, label: MANUAL_LABEL })); return item; }
export const isByHand = async (agencyId, id) => (await query(`select 1 from o_plan_form where agency_id = $1 and id = $2 and form_set = '${BY_HAND}'`, [agencyId, id])).length > 0;
async function load(ctx, id, level = 'view') { may(ctx, level); const r = await getRecord(ctx, 'plan_form', id); if (r.form_set !== BY_HAND)
    throw badRequest('This form is completed on the screen, not by hand.'); return r; }
const taskKey = (id) => `plan_form:${id}:step`;
const caseOf = (r) => ({ member_id: r.member_id ? text(r.member_id) : null, episode_id: r.episode_id ? text(r.episode_id) : null });
/** One open task says what comes next. It moves with the steps. */
export async function nextTask(ctx, r, subject, due) { await closeTask(ctx, taskKey(text(r.id))); if (subject)
    await createTask(ctx, { subject, due_date: due, ...caseOf(r), type: 'follow_up', source: 'Plan form', source_key: taskKey(text(r.id)) }); }
const subjectOf = (s) => ({ member_id: s.member?.id ?? null, referral_id: s.referral?.id ?? null, episode_id: s.episode?.id ?? null });
export async function startByHand(ctx, input) {
    may(ctx, 'edit');
    const b = await blankOf(ctx.agency.id, input.blankId);
    if (b.retired_at)
        throw conflict('A newer edition of this form is on file. Use that one.');
    const s = await loadSubject(ctx, input);
    if (!s.member && !s.referral && !s.episode)
        throw badRequest('Choose a member, a referral or a case.');
    if (!s.payer)
        throw badRequest('No payer is on this case, so no plan’s form applies yet.');
    const old = input.correctionOf ?? null;
    const who = subjectOf(s);
    if (!old) {
        const [open] = await query(`select id from o_plan_form where agency_id = $1 and deleted_at is null and form_set = '${BY_HAND}' and form_id = $2 and status = 'draft' and (episode_id = $3 or (episode_id is null and (referral_id = $4 or member_id = $5)))`, [ctx.agency.id, b.id, who.episode_id, who.referral_id, who.member_id]);
        if (open)
            return { id: open.id, created: false };
    }
    const today = agencyToday(ctx);
    const item = newManualItem(text(s.payer.id), '', b.title);
    ruled(() => attachBlank(item, { fingerprint: b.sha256, sourcePlanId: b.payer_id === text(s.payer.id) ? text(s.payer.id) : `${b.title} of another plan`, sourceUrl: b.source, by: ctx.user.name, on: today }));
    const made = await createRecord(ctx, 'plan_form', internal({ form_set: BY_HAND, form_id: b.id, form_title: b.title, form_number: b.number, form_kind: b.kind, ...who, payer_id: s.payer.id, authorization_id: b.kind === 'authorization' ? s.authorization?.id ?? null : null, version: old ? Number(old.version ?? 1) + 1 : 1, status: 'draft', blank_sha256: b.sha256, by_hand_steps: item.events.map((e) => ({ ...e, at: now().toISOString() })), ...(old ? { correction_of_id: old.id, correction_reason: input.reason } : {}) }));
    await nextTask(ctx, made, `Fill in ${b.title}`, null);
    return { id: text(made.id), created: true };
}
/** A file of this step: uploaded to this very form, and not one that already stands for something else on it. */
async function fileFor(ctx, r, id, name) {
    const d = await getDocument(ctx, id, { viaRecord: true });
    const [linked] = await query(`select 1 from doc_link where document_id = $1 and object = 'plan_form' and record_id = $2`, [id, r.id]);
    if (!linked)
        throw badRequest('Upload the file on this form.');
    if (d.sha256 === r.blank_sha256)
        throw badRequest('That file is the blank form. Upload the copy that was filled in.');
    if (name === 'signed' && stepsOf(r).some((s) => s.step === 'filled' && s.fingerprint === d.sha256))
        throw badRequest('That file is the copy without a signature. Upload the copy a person signed.');
    return d;
}
export async function stepByHand(ctx, id, i) {
    const r = await load(ctx, id, 'edit');
    const today = agencyToday(ctx);
    if (['cancelled', 'superseded'].includes(text(r.status)))
        throw conflict('This form was replaced or canceled.');
    if (r.answer === 'no_answer')
        throw conflict('This form was closed without an answer. Start a correction to send it again.');
    if (i.on > today)
        throw fieldError('on', 'The date can’t be in the future.');
    if (i.step === 'signed' && r.form_kind === 'assessment' && r.review_status !== 'approved')
        throw conflict(r.review_status === 'pending' ? 'This assessment is waiting for its reviewer. It is signed once it is approved.' : 'A second person reviews the assessment before it is signed. Send it for review first.');
    if (i.step === 'signed' && !i.signer_name?.trim())
        throw fieldError('signer_name', 'Signed by is required.');
    if (i.step === 'signed' && !i.signed_how?.trim())
        throw fieldError('signed_how', 'How it was signed is required.');
    if (i.step === 'sent' && !i.via)
        throw fieldError('via', 'How it was sent is required.');
    if (i.step === 'sent' && !i.reference?.trim() && !i.proof_document_id)
        throw fieldError('reference', 'Proof is required: a confirmation number, or a file such as the fax report.');
    if (i.step === 'receipt' && !i.reference?.trim() && !i.proof_document_id)
        throw fieldError('reference', 'Say how the plan confirmed it: a number, a name, or a file.');
    if (i.step === 'rejected' && !i.note?.trim())
        throw fieldError('note', 'The plan’s reason is required.');
    if (['filled', 'signed'].includes(i.step) && !i.document_id)
        throw fieldError('document_id', i.step === 'filled' ? 'Upload the filled form.' : 'Upload the signed form.');
    const file = i.document_id ? await fileFor(ctx, r, i.document_id, i.step) : null;
    const proof = i.proof_document_id ? await fileFor(ctx, r, i.proof_document_id, 'proof') : null;
    const item = itemOf(r);
    const before = stepsOf(r);
    let shown = null;
    // An answer proves that the plan has the form. When it comes before anybody recorded the receipt, the receipt is recorded with it, and says so.
    if ((i.step === 'accepted' || i.step === 'rejected') && before.at(-1)?.step === 'sent') {
        shown = { ...ruled(() => recordStep(item, { step: 'receipt', by: ctx.user.name, on: i.on, note: 'Shown by the plan’s answer' })), at: now().toISOString() };
    }
    const event = ruled(() => recordStep(item, { step: i.step, by: ctx.user.name, on: i.on, fileFingerprint: file?.sha256 ?? null, note: i.step === 'signed' ? `${i.signer_name.trim()}, ${i.signed_how.trim()}` : i.note ?? '' }));
    const [payer] = await query(`select form_ack_days, form_answer_days from o_payer where id = $1`, [r.payer_id]);
    const by = (days, from) => i.due_on ?? (Number(days) > 0 ? addDays(from, Number(days)) : null);
    const step = { ...event, at: now().toISOString(), via: i.via ?? null, reference: i.reference?.trim() || null, document_id: file?.id ?? null, proof_id: proof?.id ?? null };
    const at = i.on === today ? now().toISOString() : `${i.on}T20:00:00.000Z`;
    const set = { by_hand_steps: [...before, ...(shown ? [shown] : []), step], ...(shown ? { acknowledged_at: at, acknowledged_by: ctx.user.id, ack_reference: 'Shown by the plan’s answer' } : {}) };
    if (i.step === 'filled')
        Object.assign(set, { filled_document_id: file.id, ...(r.form_kind === 'assessment' ? { review_status: null } : {}) });
    if (i.step === 'signed')
        Object.assign(set, { status: 'finalized', finalized_at: at, finalized_by: ctx.user.id, final_document_id: file.id, final_sha256: file.sha256, signer_name: i.signer_name.trim(), signed_how: i.signed_how.trim() });
    if (i.step === 'sent')
        Object.assign(set, { status: 'sent', sent_at: at, sent_by: ctx.user.id, sent_via: i.via, sent_reference: step.reference, proof_document_id: proof?.id ?? null, acknowledge_by: by(payer?.form_ack_days, i.on) });
    if (i.step === 'receipt')
        Object.assign(set, { status: 'acknowledged', acknowledged_at: at, acknowledged_by: ctx.user.id, ack_reference: step.reference ?? 'File attached', answer_by: by(payer?.form_answer_days, i.on) });
    if (i.step === 'accepted' || i.step === 'rejected')
        Object.assign(set, { answer: i.step, answered_on: i.on, answer_reference: step.reference, answer_note: i.note?.trim() || null, status: i.step === 'rejected' ? 'rejected' : 'acknowledged' });
    // The same list of sends as a form completed on the screen: the same file never goes to the same place twice, and only the approved way.
    if (i.step === 'sent') {
        const { ledger } = await import('./steps.js');
        await ledger(ctx, r, { payer: await getRecord(ctx, 'payer', text(r.payer_id), { system: true }) }, { via: i.via, reference: i.reference, at: new Date(at), proofId: proof?.id ?? null });
    }
    const saved = await updateRecord(ctx, 'plan_form', id, internal(set), { reason: MANUAL_STEP_LABEL[i.step] });
    if (i.step === 'receipt' || i.step === 'accepted' || i.step === 'rejected')
        await (await import('./steps.js')).ledgerAnswer(ctx, r, { step: i.step, reference: i.reference, note: i.note });
    const title = text(r.form_title);
    if (file && i.step === 'signed')
        await query(`update o_document set locked = true, lock_reason = $3 where id = $1 and agency_id = $2`, [file.id, ctx.agency.id, 'The signed copy of a plan form. A correction is a new form.']);
    if (i.step === 'signed') {
        // The case's own dates follow the signed form, and the version it corrects stops being the current one: the same as for a form completed on the screen.
        const field = r.form_kind === 'assessment' ? 'assessment_done' : r.form_kind === 'care_plan' ? 'care_plan_done' : null;
        if (field && r.episode_id && !r.correction_of_id) {
            const e = await getRecord(ctx, 'episode', text(r.episode_id), { system: true });
            if (!e[field])
                await updateRecord(ctx, 'episode', text(e.id), { [field]: i.on }, { system: true, reason: `${title} signed` });
        }
        if (r.correction_of_id)
            await query(`update o_plan_form set status = 'superseded', updated_at = $2 where id = $1 and status not in ('rejected', 'superseded', 'cancelled')`, [r.correction_of_id, now()]);
    }
    const next = { filled: [r.form_kind === 'assessment' ? `Send ${title} for review` : `Have ${title} signed`, null], signed: [`Send ${title} to the plan`, i.due_on ?? null], sent: [`Record the plan’s receipt of ${title}`, day(saved.acknowledge_by)], receipt: [`Record the plan’s answer to ${title}`, day(saved.answer_by)], rejected: [`Correct ${title} and send it again`, i.due_on ?? null] };
    if (i.step === 'receipt')
        await closeTask(ctx, `plan_form:${id}:late_receipt`);
    if (i.step === 'accepted' || i.step === 'rejected')
        await closeTask(ctx, `plan_form:${id}:late_answer`);
    const n = next[i.step];
    await nextTask(ctx, saved, n?.[0] ?? null, n?.[1] ?? null);
    return saved;
}
/** An assessment by hand is reviewed by a second person too. Without it, working by hand would be the way around the review. */
export async function reviewByHand(ctx, id, reviewerId) {
    const r = await load(ctx, id, 'edit');
    if (r.form_kind !== 'assessment')
        throw badRequest('Only an assessment is sent for review.');
    if (r.status !== 'draft' || stepsOf(r).at(-1)?.step !== 'filled')
        throw conflict('Upload the filled form first.');
    if (r.review_status === 'pending')
        throw conflict('This form is already waiting for its reviewer.');
    await openReview(ctx, { type: 'assessment', object: 'plan_form', record_id: id, summary: `${text(r.form_title)} ${text(r.number)}`, ...caseOf(r), reviewer_id: reviewerId });
    await updateRecord(ctx, 'plan_form', id, internal({ review_status: 'pending', review_requested_by: ctx.user.id, reviewed_by: null, reviewed_at: null, review_comment: null }), { reason: 'Sent for review' });
    await nextTask(ctx, r, null, null);
}
/** A correction is a new form on the current edition. The one it corrects keeps its file, its dates and the plan's answer, and is never sent again. */
export async function correctByHand(ctx, id, reason) {
    const r = await load(ctx, id, 'edit');
    if (!reason.trim())
        throw badRequest('Say what is being corrected and why.');
    if (!['finalized', 'sent', 'acknowledged', 'rejected'].includes(text(r.status)))
        throw conflict(r.status === 'draft' ? 'This form is not signed yet. Upload the right copy.' : 'This version has already been replaced.');
    const [open] = await query(`select id from o_plan_form where agency_id = $1 and deleted_at is null and correction_of_id = $2 and status <> 'cancelled' limit 1`, [ctx.agency.id, id]);
    if (open)
        return { id: open.id, created: false };
    const made = await startByHand(ctx, { blankId: await currentEdition(ctx.agency.id, text(r.form_id)), memberId: r.member_id, referralId: r.referral_id, episodeId: r.episode_id, correctionOf: r, reason: reason.trim() });
    await closeTask(ctx, taskKey(id));
    return made;
}
async function currentEdition(agencyId, id) { let at = id; for (let n = 0; n < 50; n++) {
    const [next] = await query(`select form_id as id from plan_form_blank where form_set = '${BY_HAND}' and agency_id = $1 and replaces = $2`, [agencyId, at]);
    if (!next)
        return at;
    at = next.id;
} return at; }
/** A plan that never answers: a person ends the wait and says what was tried. The form stays as it was sent; nothing is made up about the plan. */
export async function closeWithoutAnswer(ctx, id, note) {
    const r = await load(ctx, id, 'edit');
    if (!['sent', 'acknowledged'].includes(text(r.status)) || r.answer)
        throw conflict('Only a form that waits for the plan can be closed without an answer.');
    if (!note.trim())
        throw badRequest('Say what was tried to reach the plan.');
    await updateRecord(ctx, 'plan_form', id, internal({ answer: 'no_answer', answered_on: agencyToday(ctx), answer_note: note.trim() }), { reason: 'Closed without an answer from the plan' });
    await closeTask(ctx, taskKey(id));
    for (const w of ['receipt', 'answer'])
        await closeTask(ctx, `plan_form:${id}:late_${w}`);
}
export async function cancelByHand(ctx, id, reason) { const r = await load(ctx, id, 'edit'); if (r.status !== 'draft')
    throw conflict('Only a form that is not signed can be canceled. A signed copy is kept.'); if (!reason.trim())
    throw badRequest('Say why the form is canceled.'); await updateRecord(ctx, 'plan_form', id, internal({ status: 'cancelled' }), { reason: reason.trim() }); await closeTask(ctx, taskKey(id)); }
export async function viewByHand(ctx, id) {
    const r = await load(ctx, id);
    const s = await loadSubject(ctx, { memberId: r.member_id, referralId: r.referral_id, episodeId: r.episode_id });
    const today = agencyToday(ctx);
    const { bytes: _b, ...b } = await blankOf(ctx.agency.id, text(r.form_id));
    const steps = stepsOf(r);
    const [payer] = await query(`select id, name, provider_portal_url as portal, null::text as route, form_ack_days as ack, form_answer_days as answer, form_days_ref as ref from o_payer where id = $1`, [r.payer_id]);
    if (payer)
        payer.route = (r.form_kind === 'authorization' ? await requestRoute(ctx.agency.id, payer.id) : null) ?? await requestRoute(ctx.agency.id, payer.id, 'plan_forms');
    const ids = steps.flatMap((x) => [x.document_id, x.proof_id]).filter(Boolean);
    const names = new Map((ids.length ? await query(`select id, name from o_document where agency_id = $1 and id = any($2::uuid[])`, [ctx.agency.id, ids]) : []).map((d) => [d.id, d.name]));
    const people = new Map((await query(`select id, name from "user" where id = any($1::text[])`, [[r.reviewed_by, r.review_requested_by].filter(Boolean)])).map((u) => [u.id, u.name]));
    const signed = r.final_document_id ? await getDocument(ctx, text(r.final_document_id), { viaRecord: true }).catch(() => null) : null;
    const versions = await query(`with recursive up as (select id, correction_of_id from o_plan_form where id = $1 union all select f.id, f.correction_of_id from o_plan_form f join up on f.id = up.correction_of_id), root as (select id from up where correction_of_id is null), down as (select f.id from o_plan_form f join root on f.id = root.id union all select f.id from o_plan_form f join down on f.correction_of_id = down.id) select f.id, f.number, f.version::int, f.status, f.answer, f.correction_reason as reason from o_plan_form f join down on f.id = down.id where f.agency_id = $2 and f.deleted_at is null order by f.version`, [id, ctx.agency.id]);
    const tasks = await query(`select t.id, t.subject, to_char(t.due_date, 'YYYY-MM-DD') as due, t.status in ('done', 'cancelled') as done, u.name as assignee from o_task t left join "user" u on u.id = t.assignee_id where t.agency_id = $1 and t.deleted_at is null and t.source_key like $2 and t.status not in ('done', 'cancelled') order by done, t.due_date nulls last, t.created_at`, [ctx.agency.id, `plan_form:${id}:%`]);
    const last = steps.at(-1)?.step ?? null;
    const next = r.answer || r.status === 'cancelled' || r.status === 'superseded' ? [] : last === 'attached' ? ['filled'] : last === 'filled' ? ['signed'] : last === 'signed' ? ['sent'] : last === 'sent' ? ['receipt', 'accepted', 'rejected'] : last === 'receipt' ? ['accepted', 'rejected'] : [];
    return { by_hand: true, id: r.id, number: r.number, title: r.form_title, kind: r.form_kind, kind_label: HAND_KINDS[r.form_kind] ?? text(r.form_kind), status: r.status, version: Number(r.version ?? 1), notice: MANUAL_LABEL,
        payer: { id: payer.id, name: payer.name, portal: payer.portal, route: payer.route }, member: s.member ? { id: s.member.id, name: `${text(s.member.first_name)} ${text(s.member.last_name)}` } : null, referral: s.referral ? { id: s.referral.id, number: s.referral.number } : null, episode: s.episode ? { id: s.episode.id, number: s.episode.number } : null,
        blank: { ...b, newer: Boolean(b.retired_at) }, steps: steps.map((x) => ({ step: x.step, label: MANUAL_STEP_LABEL[x.step], on: x.on, by: x.by, at: x.at, note: x.note || null, via: x.via ?? null, reference: x.reference ?? null, document: x.document_id ? { id: x.document_id, name: names.get(x.document_id) ?? 'File' } : null, proof: x.proof_id ? { id: x.proof_id, name: names.get(x.proof_id) ?? 'File' } : null })), next,
        signed: signed ? { by: r.signer_name, how: r.signed_how, sha256: r.final_sha256, unchanged: signedCopyUnchanged(itemOf(r), signed.sha256) } : null, due: { receipt: day(r.acknowledge_by), receipt_late: r.status === 'sent' && !r.answer && Boolean(r.acknowledge_by) && day(r.acknowledge_by) < today, answer: day(r.answer_by), answer_late: r.status === 'acknowledged' && !r.answer && Boolean(r.answer_by) && day(r.answer_by) < today, days: { receipt: payer.ack, answer: payer.answer }, confirmed: payer.ref },
        answer: r.answer ? { value: r.answer, on: day(r.answered_on), reference: r.answer_reference, note: r.answer_note } : null, review: r.form_kind === 'assessment' ? { status: r.review_status ?? null, by: people.get(text(r.reviewed_by)) ?? null, asked_by: people.get(text(r.review_requested_by)) ?? null, comment: r.review_comment ?? null } : null, correction: r.correction_of_id ? { of: r.correction_of_id, reason: r.correction_reason } : null, versions, tasks, authorization: r.authorization_id ? (await query(`select id, number, status from o_authorization where id = $1 and agency_id = $2 and deleted_at is null`, [r.authorization_id, ctx.agency.id]))[0] ?? null : null, ask_authorization: r.form_kind === 'authorization' && !r.authorization_id && r.episode_id && ['sent', 'acknowledged'].includes(text(r.status)) && r.answer !== 'no_answer' && ctx.can('authorization.edit') ? (await isEcm(ctx.agency.id, text(r.episode_id)) ? 'case' : 'here') : null, can_edit: ctx.can('plan_form.edit') };
}
// ---------- The authorization a form asks for ----------
/** How authorization requests go to this plan, in the words a form is sent by. */
export async function requestRoute(agencyId, payerId, what = 'authorization') { const { chosenRoutes } = await import('../billing/route-register.js'); const type = (await chosenRoutes(agencyId, payerId))[what]?.type; return type === 'paper' ? 'mail' : type ?? null; }
/** A request form that went out and belongs to no authorization yet. */
export async function sentRequestForm(agencyId, episodeId) { const [f] = await query(`select id, number, form_title as title, sent_via as via, to_char(agency_day(agency_id, sent_at), 'YYYY-MM-DD') as "on", sent_reference as reference from o_plan_form where agency_id = $1 and episode_id = $2 and deleted_at is null and form_set = '${BY_HAND}' and form_kind = 'authorization' and authorization_id is null and status in ('sent', 'acknowledged') order by sent_at desc limit 1`, [agencyId, episodeId]); return f ?? null; }
const isEcm = async (agencyId, episodeId) => Boolean((await query(`select 1 from o_episode e join o_program p on p.id = e.program_id where e.id = $1 and e.agency_id = $2 and p.type = 'ecm'`, [episodeId, agencyId])).length);
/** An ECM case has its own request with a checklist. Any other case takes the request from the form that carried it. */
export async function authorizationFromForm(ctx, id) {
    if (!ctx.can('authorization.edit'))
        throw forbidden('Your role cannot work on authorizations.');
    const r = await load(ctx, id, 'edit');
    if (r.authorization_id)
        return { authorization_id: text(r.authorization_id) };
    if (r.form_kind !== 'authorization' || !r.episode_id || !['sent', 'acknowledged'].includes(text(r.status)) || r.answer === 'no_answer')
        throw badRequest('Only a request form that was sent for a case makes an authorization request.');
    if (await isEcm(ctx.agency.id, text(r.episode_id)))
        throw badRequest('Record this request on the member’s case, where its checklist is.');
    const episode = await getRecord(ctx, 'episode', text(r.episode_id));
    const rows = await query(`select id, number, status from o_authorization where agency_id = $1 and episode_id = $2 and payer_id = $3 and deleted_at is null and status in ('draft', 'submitted', 'pended') order by created_at desc`, [ctx.agency.id, episode.id, r.payer_id]);
    const waiting = rows.find((a) => a.status !== 'draft');
    if (waiting)
        throw conflict(`A request is already with the plan (${waiting.number}). Record the plan’s answer to it first.`);
    const sent = stepsOf(r).find((x) => x.step === 'sent');
    const values = { status: 'submitted', requested_on: sent.on, submitted_via: r.sent_via, request_reference: r.sent_reference ?? null, decision_due: day(r.answer_by) };
    const draft = rows[0];
    const a = draft ? await updateRecord(ctx, 'authorization', draft.id, values, { system: true, reason: 'Authorization request sent to the plan' }) : await engineCreate(ctx, 'authorization', { member_id: r.member_id, episode_id: episode.id, payer_id: r.payer_id, program_id: episode.program_id, type: 'initial', ...values }, { system: true, incomplete: true });
    await linkAuthorization(ctx, id, String(a.id), String(episode.id));
    return { authorization_id: String(a.id) };
}
export async function linkAuthorization(ctx, id, authorizationId, episodeId) { const r = await load(ctx, id, 'edit'); if (r.form_kind !== 'authorization' || text(r.episode_id) !== episodeId || !['sent', 'acknowledged'].includes(text(r.status)))
    throw badRequest('This form is not a request that was sent for this case.'); await updateRecord(ctx, 'plan_form', id, internal({ authorization_id: authorizationId }), { reason: 'Its authorization request was recorded' }); }
/** The plan's decision on the authorization also answers the form: the plan took it in, whatever it decided. A rejected form is another thing: the plan did not take it. */
onRecordEvent(async ({ type, ctx, object, record, changes }) => {
    if (type !== 'updated' || object !== 'authorization' || !changes?.status || !['approved', 'partial', 'denied'].includes(text(record.status)))
        return;
    for (const f of await query(`select id from o_plan_form where agency_id = $1 and authorization_id = $2 and deleted_at is null and form_set = '${BY_HAND}' and answer is null and status in ('sent', 'acknowledged')`, [ctx.agency.id, record.id])) {
        const r = await getRecord(ctx, 'plan_form', f.id, { system: true });
        const steps = stepsOf(r);
        const on = [day(record.decision_on) ?? agencyToday(ctx), steps.at(-1).on].sort().at(-1);
        const at = now().toISOString();
        const add = (step, note) => ({ step, on, by: ctx.user.name, note, fingerprint: null, label: MANUAL_LABEL, at });
        await updateRecord(ctx, 'plan_form', f.id, internal({ by_hand_steps: [...steps, ...(r.status === 'sent' ? [add('receipt', 'Shown by the plan’s decision')] : []), add('accepted', `Decision recorded on ${text(record.number)}`)], status: 'acknowledged', ...(r.status === 'sent' ? { acknowledged_at: at, acknowledged_by: ctx.user.id, ack_reference: 'Shown by the plan’s decision' } : {}), answer: 'accepted', answered_on: on, answer_reference: text(record.number) }), { reason: 'The plan decided on the authorization' });
        await closeTask(ctx, taskKey(f.id));
        for (const w of ['receipt', 'answer'])
            await closeTask(ctx, `plan_form:${f.id}:late_${w}`);
    }
});
/** Once a day: a plan that is late with its receipt or answer becomes a task that is due, for the person who sent the form. */
export async function lateByHand() {
    const { systemCtx } = await import('../workflow/store.js');
    let n = 0;
    const rows = await query(`select id, agency_id, form_title, sent_by, member_id, episode_id, case when status = 'sent' then 'receipt' else 'answer' end as what from o_plan_form where deleted_at is null and form_set = '${BY_HAND}' and answer is null and ((status = 'sent' and acknowledge_by < agency_day(agency_id, $1::timestamptz)) or (status = 'acknowledged' and answer is null and answer_by < agency_day(agency_id, $1::timestamptz)))`, [now()]);
    for (const f of rows) {
        const ctx = await systemCtx(f.agency_id);
        const key = `plan_form:${f.id}:late_${f.what}`; // Asked once, and again a week after the last time somebody did it, until the plan answers or a person closes the form.
        if ((await query(`select 1 from o_task where agency_id = $1 and source_key = $2 and deleted_at is null and (status not in ('done', 'cancelled') or updated_at > $3)`, [f.agency_id, key, new Date(now().getTime() - 7 * 86_400_000)])).length)
            continue;
        await createTask(ctx, { subject: `Ask the plan about ${f.form_title}: its ${f.what} is late`, due_date: dayIn(ctx.agency.timezone, now()), assignee_id: f.sent_by, member_id: f.member_id, episode_id: f.episode_id, priority: 'high', type: 'follow_up', source: 'Plan form', source_key: key });
        n++;
    }
    return n;
}
// ---------- Actions ----------
const formId = z.uuid('Form is required.').describe('The plan form worked by hand.');
const date = z.iso.date('Date is required.');
defineAction({ name: 'list_plan_blank_forms', title: 'List a plan’s blank forms', effect: 'read', permission: ['plan_form.view'], description: 'The blank forms this agency keeps for a health plan whose forms are worked by hand, with edition, source and whether a newer edition replaced it.', input: z.object({ payer_id: z.uuid('Payer is required.').describe('The health plan.'), with_old: z.boolean().default(false).describe('True to include earlier editions.') }), run: async (ctx, i) => { await getRecord(ctx, 'payer', i.payer_id); return { blanks: await blanksOf(ctx.agency.id, i.payer_id, i.with_old), kinds: HAND_KINDS }; } });
defineAction({ name: 'confirm_blank_form_current', title: 'Confirm a blank form is current', effect: 'change', permission: ['payer.edit'], description: 'Records that a person looked at the plan’s page today and the kept blank is still the plan’s current edition.', input: z.object({ blank_id: z.uuid('Blank form is required.').describe('The blank form.') }), run: async (ctx, i) => { const b = await blankOf(ctx.agency.id, i.blank_id); if (b.retired_at)
        throw conflict('A newer edition replaced this one.'); await query(`update plan_form_blank set checked_on = $2, checked_by_name = $3 where form_set = '${BY_HAND}' and form_id = $1`, [b.id, agencyToday(ctx), ctx.user.name]); return { ok: true }; } });
defineAction({ name: 'retire_blank_form', title: 'Stop using a blank form', effect: 'change', permission: ['payer.edit'], description: 'New forms can no longer be started on this blank. Forms already made keep it.', input: z.object({ blank_id: z.uuid('Blank form is required.').describe('The blank form.') }), run: async (ctx, i) => { const b = await blankOf(ctx.agency.id, i.blank_id); await query(`update plan_form_blank set retired_at = coalesce(retired_at, $2) where form_set = '${BY_HAND}' and form_id = $1`, [b.id, now()]); await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: 'payer', recordId: b.payer_id, summary: `Stopped using the blank form “${b.title}”, edition ${b.edition}`, ip: ctx.ip, userAgent: ctx.userAgent }); return { ok: true }; } });
defineAction({ name: 'start_plan_form_by_hand', title: 'Start a plan form by hand', effect: 'draft', permission: ['plan_form.edit'], description: 'Opens a form of the member’s health plan that staff fill in and sign outside SupportSync. SupportSync keeps the steps and files; it does not fill, sign or send the form.', input: z.object({ blank_id: z.uuid('Blank form is required.').describe('The plan’s blank form.'), member_id: z.uuid().nullish().describe('The member.'), referral_id: z.uuid().nullish().describe('The referral, when the form belongs to one.'), episode_id: z.uuid().nullish().describe('The case, when the form belongs to one.') }), run: (ctx, i) => startByHand(ctx, { blankId: i.blank_id, memberId: i.member_id, referralId: i.referral_id, episodeId: i.episode_id }) });
defineAction({ name: 'get_plan_form_by_hand', title: 'Get a plan form worked by hand', effect: 'read', permission: ['plan_form.view'], description: 'Where a form worked by hand stands: its steps with dates, people, files and references, what comes next, what is late and the plan’s answer.', input: z.object({ form_id: formId }), run: (ctx, i) => viewByHand(ctx, i.form_id) });
defineAction({
    name: 'record_plan_form_step', title: 'Record a step of a plan form by hand', effect: 'final', permission: ['plan_form.edit'], description: 'Records what a person did outside SupportSync: filled the form, had it signed, sent it, got the plan’s receipt or its answer. It sends nothing. Steps go in order and never backwards in time.',
    input: z.object({ form_id: formId, step: z.enum(['filled', 'signed', 'sent', 'receipt', 'accepted', 'rejected']).describe('What was done.'), on: date.describe('The day it happened.'), document_id: z.uuid().nullish().describe('For filled and signed: the uploaded copy, already on this form.'), signer_name: z.string().max(160).nullish().describe('For signed: who signed.'), signed_how: z.string().max(160).nullish().describe('For signed: how, such as by pen or on the plan’s portal.'), via: z.enum(['portal', 'secure_email', 'fax', 'phone', 'mail', 'in_person']).nullish().describe('For sent: how it went out.'), reference: z.string().max(200).nullish().describe('Confirmation number, or the name of the person at the plan.'), proof_document_id: z.uuid().nullish().describe('A file that proves it, such as the fax report.'), note: z.string().max(2000).nullish().describe('For rejected: the plan’s reason. Otherwise a comment.'), due_on: date.nullish().describe('When the next step is due, if it is not the plan’s usual time.') }),
    run: async (ctx, { form_id, ...i }) => { await stepByHand(ctx, form_id, i); return viewByHand(ctx, form_id); },
});
defineAction({ name: 'add_plan_form_task', title: 'Add a task to a plan form', effect: 'change', permission: ['plan_form.edit'], description: 'Adds a task with a due date to a form worked by hand, such as calling the plan on a certain day.', input: z.object({ form_id: formId, subject: z.string().trim().min(3, 'Task is required.').max(200).describe('What has to be done, starting with a verb.'), due_on: date.nullish().describe('Due date.'), assignee_id: z.string().max(80).nullish().describe('Who does it. The person asking when empty.') }), run: async (ctx, i) => { const r = await load(ctx, i.form_id, 'edit'); await createTask(ctx, { subject: i.subject, due_date: i.due_on ?? null, assignee_id: i.assignee_id ?? null, ...caseOf(r), type: 'follow_up', source: 'Plan form', source_key: `plan_form:${i.form_id}:own_${randomUUID().slice(0, 8)}` }); return viewByHand(ctx, i.form_id); } });
defineAction({ name: 'request_plan_form_review_by_hand', title: 'Send an assessment by hand for review', effect: 'change', permission: ['plan_form.edit'], description: 'Sends the filled assessment to a second person, who approves it before it is signed.', input: z.object({ form_id: formId, reviewer_id: z.string().max(80).nullish().describe('Who reviews it. The supervisor when empty.') }), run: async (ctx, i) => { await reviewByHand(ctx, i.form_id, i.reviewer_id); return viewByHand(ctx, i.form_id); } });
defineAction({ name: 'correct_plan_form_by_hand', title: 'Correct a plan form by hand', effect: 'draft', permission: ['plan_form.edit'], description: 'Starts a new form on the plan’s current edition to correct one that was signed, sent or rejected. The earlier one stays as it is.', input: z.object({ form_id: formId, reason: z.string().trim().min(1, 'Reason is required.').max(2000).describe('What is corrected and why.') }), run: (ctx, i) => correctByHand(ctx, i.form_id, i.reason) });
defineAction({ name: 'record_authorization_from_plan_form', title: 'Record the authorization request a form carried', effect: 'change', permission: ['authorization.edit', 'plan_form.edit'], description: 'For a case that is not ECM: makes the authorization request from a request form that staff sent, with its date, method and number. An ECM request is recorded on the member’s case.', input: z.object({ form_id: formId }), run: async (ctx, i) => { await authorizationFromForm(ctx, i.form_id); return viewByHand(ctx, i.form_id); } });
defineAction({ name: 'close_plan_form_without_answer', title: 'Close a plan form without an answer', effect: 'change', permission: ['plan_form.edit'], description: 'Ends the wait for a plan that never answers, with what was tried. To send it again instead, start a correction.', input: z.object({ form_id: formId, note: z.string().trim().min(1, 'What was tried is required.').max(2000).describe('What was tried to reach the plan, and when.') }), run: async (ctx, i) => { await closeWithoutAnswer(ctx, i.form_id, i.note); return viewByHand(ctx, i.form_id); } });
defineAction({ name: 'cancel_plan_form_by_hand', title: 'Cancel a plan form by hand', effect: 'final', permission: ['plan_form.edit'], description: 'Cancels a form that is not signed yet, with a reason.', input: z.object({ form_id: formId, reason: z.string().trim().min(1, 'Reason is required.').max(1000).describe('Why it is not needed.') }), run: async (ctx, i) => { await cancelByHand(ctx, i.form_id, i.reason); return { ok: true }; } });
