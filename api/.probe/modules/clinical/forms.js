// Forms: definitions with draft and published versions, the standard library, and responses
// (start, save, complete, verify, sign, amend, review, member link).
import { ruleFor, ruleNumber } from '../programs/rules.js';
import { dayIn } from '../../lib/agency-date.js';
import { createHash, randomBytes } from 'node:crypto';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { assertCan } from '../../lib/context.js';
import { badRequest, conflict, forbidden, HttpError, notFound, ifMissing } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import { createRecord, getRecord, listRecords, updateRecord } from '../../platform/engine.js';
import { allFields, buildPrintPayload, checkDefinition, diffDefinitions, evaluateForm, isSignature, missingTranslations, otherKey, openQuestions, pendingWording, planWriteback, resolvePrefill, tr, } from './forms-eval.js';
import { count } from '../../lib/words.js';
import { ownWords } from '../ai/own-words.js';
import { picklistOptions } from '../../platform/engine.js';
import '../forms/tables.js';
import { linkRow, splitToken } from '../forms/access.js';
import { closedReason, refuseRepeats, rulesOf } from '../forms/rules.js';
import { formSettings, translationHash } from '../forms/governance.js';
import { refuseSummaries } from '../assistant/quotes.js';
import { assistantScope } from '../assistant/scope.js';
import { dhcsOverride, standardInstruments } from './instruments.js';
import { EARLIER_EDITIONS, noteTemplates, standardAssessments } from './standard-forms.js';
import { assertMaySee, closeReview, closeTask, createTask, formContext, logEvent, notify, openReview, settingsOf, signerOf, supervisorOf, sys, sysCreate, sysUpdate, taskAssignee, todayOf } from './common.js';
import { addDays, addMonths, hashOf, toDay } from './rules.js';
export const standardForms = [...standardInstruments, ...noteTemplates, ...standardAssessments];
const sha = (text) => createHash('sha256').update(text).digest('hex');
const licenseText = (def) => [def.license?.attribution, def.license?.terms].filter(Boolean).join(' ');
// ----- Standard library -----
const seeded = new Set();
/** Adds the standard forms an agency does not have yet. Safe to run again: forms the agency already has are left alone. */
export async function seedStandardForms(ctx, force = false) {
    if (seeded.has(ctx.agency.id) && !force)
        return { created: [] };
    const have = new Set((await query(`select key from o_form_definition where agency_id = $1`, [ctx.agency.id])).map((r) => r.key));
    const created = [];
    for (const form of standardForms) {
        const def = form.definition;
        if (have.has(def.key))
            continue;
        const problems = checkDefinition(def);
        if (problems.length)
            throw new Error(`Standard form ${def.key} is not valid: ${problems.join(' ')}`);
        const pending = pendingWording(def).length > 0;
        const record = await sysCreate(ctx, 'form_definition', {
            key: def.key, name: tr(def.title), category: form.category, description: tr(def.description), note_types: form.noteTypes ?? [], languages: def.languages,
            who_may_fill: def.settings?.whoMayFill ?? ['staff'], draft: def, standard: true, locked_content: Boolean(def.settings?.lockedContent), wording_pending: pending,
            license_status: def.license?.status ?? 'agency_owned', license_note: licenseText(def) || null, license_confirm_needed: Boolean(def.license?.confirmBeforeUse),
            source_name: def.source?.name ?? null, source_edition: def.source?.edition ?? null, min_age: form.minAge ?? null, max_age: form.maxAge ?? null, status: 'draft',
        });
        if (!pending)
            await publishVersion(ctx, record, def, 'Standard form as shipped');
        created.push(def.key);
    }
    await newEditions(ctx);
    seeded.add(ctx.agency.id);
    return { created };
}
/** A standard form that the agency never changed gets the next edition as a new version. Forms being filled keep theirs. One the agency changed stays as it is. */
async function newEditions(ctx) {
    for (const [key, earlier] of Object.entries(EARLIER_EDITIONS)) {
        const def = standardForms.find((f) => f.definition.key === key).definition;
        const [form] = await query(`select f.*, (select v.checksum from o_form_version v where v.form_id = f.id and v.version = f.published_version and v.deleted_at is null limit 1) as checksum from o_form_definition f where f.agency_id = $1 and f.key = $2 and f.standard and f.status = 'published' and f.deleted_at is null`, [ctx.agency.id, key]);
        if (!form || !form.checksum || !earlier.includes(form.checksum) || hashOf(form.draft) !== form.checksum)
            continue;
        const problems = checkDefinition(def);
        if (problems.length)
            throw new Error(`Standard form ${key} is not valid: ${problems.join(' ')}`);
        await sysUpdate(ctx, 'form_definition', form.id, { draft: def, source_name: def.source?.name ?? null, source_edition: def.source?.edition ?? null });
        await publishVersion(ctx, form, def, 'New edition of the standard form');
    }
}
async function publishVersion(ctx, form, def, changeNote, effectiveOn = null) {
    const version = Number(form.published_version ?? 0) + 1;
    const at = now().toISOString();
    const saved = await sysCreate(ctx, 'form_version', { form_id: form.id, version, definition: def, published_at: at, published_by: ctx.user.id, change_note: changeNote, checksum: hashOf(def), effective_on: effectiveOn });
    await sysUpdate(ctx, 'form_definition', form.id, { publish_request: null, status: 'published', published_version: version, published_at: at, published_by: ctx.user.id, languages: def.languages, who_may_fill: def.settings?.whoMayFill ?? ['staff'], wording_pending: false });
    return saved;
}
// ----- Definitions -----
const light = (record) => { const { draft: _draft, ...rest } = record; return rest; };
export async function listForms(ctx, options = {}) {
    await seedStandardForms(ctx);
    const filters = [];
    if (options.category)
        filters.push({ field: 'category', op: 'eq', value: options.category });
    if (options.status)
        filters.push({ field: 'status', op: 'eq', value: options.status });
    const result = await listRecords(ctx, 'form_definition', { filters, q: options.q, pageSize: 500, sort: [{ field: 'name', dir: 'asc' }] });
    let forms = result.records;
    // A template with no note types listed can be used for any type of note.
    if (options.noteType)
        forms = forms.filter((f) => !f.note_types?.length || f.note_types.includes(options.noteType));
    return { forms: forms.map(light), total: forms.length };
}
export async function getForm(ctx, id) {
    const form = await getRecord(ctx, 'form_definition', id);
    const versions = await query(`select id, version, published_at, published_by, change_note, retired_on, effective_on, checksum from o_form_version where agency_id = $1 and form_id = $2 and deleted_at is null order by version desc`, [ctx.agency.id, id]);
    const draft = form.draft;
    return {
        form, versions,
        problems: draft ? checkDefinition(draft) : ['This form has no content yet.'],
        wordingPending: draft ? pendingWording(draft) : [],
        missingTranslations: draft ? Object.fromEntries(draft.languages.filter((l) => l !== 'en').map((l) => [l, missingTranslations(draft, l)])) : {},
    };
}
export async function getFormByKey(ctx, key) {
    await seedStandardForms(ctx);
    const rows = await query(`select id from o_form_definition where agency_id = $1 and key = $2 and deleted_at is null`, [ctx.agency.id, key]);
    if (!rows[0])
        throw notFound('Form');
    return getRecord(ctx, 'form_definition', rows[0].id);
}
const blank = (key, title) => ({ schema: 1, key, title, languages: ['en'], pages: [{ key: 'page_1', title: 'Page 1', sections: [{ key: 'section_1', fields: [] }] }], settings: { whoMayFill: ['staff'] }, license: { status: 'agency_owned' } });
export async function createForm(ctx, input) {
    assertCan(ctx, 'forms.build');
    let def;
    if (input.copyFromId) {
        const source = await getRecord(ctx, 'form_definition', input.copyFromId);
        const sourceDef = source.draft;
        if (source.license_status === 'permission_needed')
            throw badRequest('This form’s owner requires permission for each use. It cannot be copied.');
        // A copy is the agency's own form: the wording is no longer locked, and it says so.
        def = { ...structuredClone(sourceDef), key: input.key, title: input.name, settings: { ...sourceDef.settings, lockedContent: false }, license: { status: 'agency_owned', attribution: sourceDef.license?.attribution ? `Adapted from: ${sourceDef.license.attribution}` : undefined } };
        input.category ??= String(source.category);
    }
    else {
        def = input.definition ? { ...input.definition, key: input.key } : blank(input.key, input.name);
    }
    if (input.category && !(await picklistOptions(ctx.agency.id, 'form_category')).some((o) => o.value === input.category))
        throw badRequest('Category: choose one from the list.');
    const record = await createRecord(ctx, 'form_definition', {
        key: input.key, name: input.name, category: input.category ?? 'other', description: input.description ?? tr(def.description) ?? null, draft: def, languages: def.languages,
        who_may_fill: def.settings?.whoMayFill ?? ['staff'], note_types: input.note_types ?? [], program_id: input.program_id ?? null, license_status: def.license?.status ?? 'agency_owned',
        license_note: licenseText(def) || null,
    });
    return getForm(ctx, record.id);
}
export async function saveFormDraft(ctx, id, definition, version) {
    assertCan(ctx, 'forms.build');
    const form = await getRecord(ctx, 'form_definition', id);
    await updateRecord(ctx, 'form_definition', id, { draft: { ...definition, key: form.key }, name: tr(definition.title) || form.name }, { version });
    return getForm(ctx, id);
}
/** Publishes the working copy. Where the agency asks for a second person, the first press asks and another person's press publishes. */
export async function publishForm(ctx, id, changeNote, effectiveOn) {
    assertCan(ctx, 'forms.publish');
    const form = await getRecord(ctx, 'form_definition', id);
    const def = form.draft;
    if (!def)
        throw badRequest('This form has no content yet.');
    const problems = checkDefinition(def);
    if (problems.length)
        throw badRequest(`Fix these before publishing: ${problems.join(' ')}`);
    if (!allFields(def).length)
        throw badRequest('Add at least one question before publishing.');
    const pending = pendingWording(def);
    if (pending.length)
        throw badRequest('The wording of this form is not loaded. Record the license and load the wording before publishing.');
    if (form.license_confirm_needed && !form.license_confirmed_at)
        throw badRequest('Confirm the license of this form before publishing.');
    const reviews = (form.translation_reviews ?? {});
    if (def.languages.includes('es') && !form.standard) {
        if (missingTranslations(def, 'es').length)
            throw badRequest('Some text has no Spanish yet. Add it, or remove Spanish from the form’s languages.');
        // A shipped standard form keeps the wording it came with; an agency's own words need a named reader.
        if (reviews.es?.hash !== translationHash(def, 'es'))
            throw badRequest(reviews.es ? 'The Spanish wording changed after its review. Record a new translator review.' : 'Record who reviewed the Spanish translation before publishing it.');
    }
    const latest = await query(`select checksum from o_form_version where agency_id = $1 and form_id = $2 and deleted_at is null order by version desc limit 1`, [ctx.agency.id, id]);
    if (latest[0]?.checksum === hashOf(def) && form.status === 'published')
        throw conflict('Nothing has changed since the last published version.');
    if (formSettings(ctx.agency.settings).requireApproval) {
        const asked = form.publish_request;
        if (!asked || asked.checksum !== hashOf(def)) {
            await sysUpdate(ctx, 'form_definition', id, { publish_request: { by: ctx.user.id, byName: ctx.user.name, at: now().toISOString(), checksum: hashOf(def), changeNote: changeNote ?? null, effectiveOn: effectiveOn ?? null } });
            await logEvent(ctx, 'form_definition', form, 'publish_requested', 'Asked for approval to publish');
            return getForm(ctx, id);
        }
        if (asked.by === ctx.user.id)
            throw forbidden('Another person must approve this form before it is published.');
        changeNote = asked.changeNote;
        effectiveOn = asked.effectiveOn;
    }
    if (effectiveOn && effectiveOn < todayOf(ctx))
        throw badRequest('Effective date: choose today or a later day.');
    const version = await publishVersion(ctx, form, def, changeNote ?? null, effectiveOn ?? null);
    await logEvent(ctx, 'form_definition', form, 'publish', `Published version ${version.version}`);
    return getForm(ctx, id);
}
export async function retireForm(ctx, id, retire) {
    assertCan(ctx, 'forms.publish');
    const form = await getRecord(ctx, 'form_definition', id);
    if (!retire && !form.published_version)
        throw badRequest('This form was never published.');
    await sysUpdate(ctx, 'form_definition', id, { status: retire ? 'retired' : 'published' });
    return getForm(ctx, id);
}
/** Records that a person checked the licence terms (and holds any permission needed) before the form is used with members. */
export async function confirmLicense(ctx, id, reference) {
    assertCan(ctx, 'forms.publish');
    if (reference.trim().length < 3)
        throw badRequest('Say where the licence or permission is recorded.');
    const form = await getRecord(ctx, 'form_definition', id);
    await sysUpdate(ctx, 'form_definition', id, { license_confirmed_at: now().toISOString(), license_confirmed_by: ctx.user.id, license_reference: reference.trim().slice(0, 250) });
    await logEvent(ctx, 'form_definition', form, 'license_confirmed', `License confirmed: ${reference.trim().slice(0, 200)}`);
    return getForm(ctx, id);
}
/**
 * Loads the owner's wording into a locked standard form (after the licence is recorded). Only text may change:
 * the questions, their order, the answer values and the scoring must stay exactly as shipped.
 */
export async function loadWording(ctx, id, definition) {
    assertCan(ctx, 'forms.build');
    const form = await getRecord(ctx, 'form_definition', id);
    if (!form.locked_content)
        throw badRequest('This form is not locked. Edit it in the form builder.');
    if (form.license_confirm_needed && !form.license_confirmed_at)
        throw badRequest('Record the license or permission first.');
    const current = form.draft;
    const skeleton = (d) => JSON.stringify({
        fields: allFields(d).map((f) => [f.key, f.type, f.number ?? null, (f.options ?? []).map((o) => [o.value, o.score ?? null]), f.scoreMap ?? null, (f.rows ?? []).map((r) => r.key), f.showIf ?? null]),
        scoring: (d.scoring ?? []).map((s) => ({ ...s, label: null, bands: (s.bands ?? []).map((b) => [b.min, b.max, b.result ?? null]) })), stops: (d.stops ?? []).map((s) => [s.key, s.when, s.outcome]),
    });
    if (skeleton(current) !== skeleton(definition))
        throw badRequest('Only the wording can be loaded. The questions, their order, the answer values and the scoring must stay as shipped.');
    const cleaned = { ...definition, key: current.key, license: current.license, source: current.source, settings: current.settings };
    for (const page of cleaned.pages)
        for (const section of page.sections)
            for (const field of section.fields)
                delete field.wordingPending;
    await sysUpdate(ctx, 'form_definition', id, { draft: cleaned, wording_pending: false });
    await logEvent(ctx, 'form_definition', form, 'wording_loaded', 'Loaded the licensed wording');
    return getForm(ctx, id);
}
export async function compareVersions(ctx, id, from, to) {
    const form = await getRecord(ctx, 'form_definition', id);
    const load = async (v) => {
        if (v === 'draft')
            return form.draft;
        const rows = await query(`select definition from o_form_version where agency_id = $1 and form_id = $2 and version = $3 and deleted_at is null`, [ctx.agency.id, id, v]);
        if (!rows[0])
            throw notFound('Form version');
        return rows[0].definition;
    };
    return { from, to, diff: diffDefinitions(await load(from), await load(to)) };
}
export async function publishedForm(ctx, formId, version) {
    const form = await getRecord(ctx, 'form_definition', formId, { system: true });
    const rows = await query(`select id, version, definition from o_form_version where agency_id = $1 and form_id = $2 and deleted_at is null and ${version ? 'version = $3' : '(effective_on is null or effective_on <= $3::date)'} order by version desc limit 1`, [ctx.agency.id, formId, version ?? todayOf(ctx)]);
    if (!rows[0])
        throw badRequest(form.wording_pending ? 'This form cannot be used yet: its wording is not loaded. Record the license and load the wording first.' : 'This form is not published yet.');
    return { form, versionId: rows[0].id, version: rows[0].version, definition: rows[0].definition };
}
/** Works out show/hide, scores and alerts for a set of answers without saving anything (the builder's preview uses this). */
export async function previewForm(ctx, id, answers, options = {}) {
    const form = await getRecord(ctx, 'form_definition', id);
    const def = options.useDraft ? form.draft : (await publishedForm(ctx, id)).definition;
    const facts = options.memberId ? (await formContext(ctx, options.memberId)).facts : { member: {} };
    return { evaluation: evaluateForm(def, answers, { ctx: facts, today: todayOf(ctx), lang: options.lang }) };
}
// ----- Responses -----
async function loadResponse(ctx, id) {
    const response = await getRecord(ctx, 'form_response', id, { audit: true });
    assertMaySee(ctx, response, 'form');
    const rows = await query(`select definition from o_form_version where agency_id = $1 and id = $2`, [ctx.agency.id, response.form_version_id]);
    if (!rows[0])
        throw notFound('Form version');
    const { facts } = await formContext(ctx, String(response.member_id), response.episode_id);
    return { response, def: rows[0].definition, facts };
}
const evaluateResponse = (ctx, def, answers, facts, lang) => evaluateForm(def, answers, { ctx: facts, today: todayOf(ctx), lang: (lang === 'es' ? 'es' : 'en') });
/** Hides answers to sensitive questions from people without access to sensitive information. */
function maskAnswers(ctx, def, answers) {
    if (ctx.can('phi.sensitive'))
        return answers;
    const out = { ...answers };
    for (const field of allFields(def))
        if (field.sensitive && out[field.key] !== undefined && out[field.key] !== null)
            out[field.key] = '•••••';
    return out;
}
function presentResponse(ctx, response, def, evaluation) {
    const { link_token_hash: _hash, ...rest } = response;
    const shown = { ...rest, answers: maskAnswers(ctx, def, (response.answers ?? {})) };
    // The answers carried from an earlier copy are answers too, and are hidden the same way.
    const carried = response.carried;
    if (carried)
        shown.carried = { from: carried.from, values: maskAnswers(ctx, def, carried.values) };
    return {
        response: shown, definition: def, evaluation,
        watermark: response.practice_mode ? 'NOT FOR REFERRAL' : null,
    };
}
/** The product's own comprehensive assessment. Where a plan's form is the assessment, this one is not offered. */
const COMPREHENSIVE_KEYS = new Set(['ecm_comprehensive_assessment']);
export async function startResponse(ctx, input) {
    assertCan(ctx, 'form_response.create');
    const formRecord = input.formId ? await getRecord(ctx, 'form_definition', input.formId) : await getFormByKey(ctx, String(input.formKey ?? ''));
    if (formRecord.category === 'assessment' && COMPREHENSIVE_KEYS.has(String(formRecord.key))) {
        const { assessmentSource } = await import('../planforms/assessment.js');
        const where = await assessmentSource(ctx.agency.id, { episodeId: input.episodeId, memberId: input.memberId });
        if (where.source === 'plan')
            throw badRequest(`${where.planName} has its own assessment form, and that form is this member’s assessment. Open it from the member’s assessments so the questions are asked once.`);
    }
    const published = await publishedForm(ctx, formRecord.id);
    if (formRecord.license_confirm_needed && !formRecord.license_confirmed_at)
        throw badRequest('Before this form is used with members, an administrator must confirm its license terms (Setup, Forms).');
    const def = published.definition;
    const language = input.language ?? 'en';
    if (!def.languages.includes(language))
        throw badRequest('This form is not available in that language yet.');
    const { facts, age } = await formContext(ctx, input.memberId, input.episodeId);
    const minAge = formRecord.min_age;
    const maxAge = formRecord.max_age;
    if (minAge !== null || maxAge !== null) {
        if (age === null)
            throw badRequest('The member’s age is not known. Record the date of birth before using this form.');
        if (minAge !== null && age < minAge)
            throw badRequest(`This form is for members age ${minAge} and older.`);
        if (maxAge !== null && age > maxAge)
            throw badRequest(`This form is for members age ${maxAge} and younger.`);
    }
    const settings = settingsOf(ctx);
    const practiceSetting = def.settings?.practiceModeSetting;
    // The plan's own answer on who may run the state's screening tools comes before the agency's general setting (PROG-074).
    const designated = practiceSetting === 'screeningDesignated' ? await ruleFor(query, ctx.agency.id, facts.episode, 'mh_screening_designated', todayOf(ctx)) : null;
    const rules = rulesOf(formRecord);
    const closed = input.priorResponseId ? null : await closedReason(ctx.agency.id, formRecord.id, rules, input.memberId, todayOf(ctx));
    if (closed)
        throw conflict(closed);
    const answers = resolvePrefill(def, facts, todayOf(ctx));
    const carried = rules.carryForward && !input.priorResponseId ? await carryForward(ctx, def, formRecord.id, input.memberId, answers) : null;
    await serverValues(ctx, def, formRecord.id, answers);
    const response = await createRecord(ctx, 'form_response', sys({
        form_id: formRecord.id, form_version_id: published.versionId, version: published.version, form_key: def.key, form_name: tr(def.title), category: formRecord.category,
        member_id: input.memberId, episode_id: input.episodeId ?? null, program_id: facts.episode.program_id ?? null, language, fill_source: input.fillSource ?? 'staff', answer_source: input.answerSource ?? null, carried,
        due_date: input.dueDate ?? null, answers, note_id: input.noteId ?? null, prior_response_id: input.priorResponseId ?? null, is_reassessment: Boolean(input.priorResponseId),
        practice_mode: practiceSetting ? !(designated?.value ? designated.value === 'yes' && designated.confirmed : settings[practiceSetting] === true) : false, sensitive: input.sensitive ?? false, status: 'draft', history: [],
    }), { system: true });
    return presentResponse(ctx, response, def, evaluateResponse(ctx, def, answers, facts, language));
}
/** Numbers and IDs the server gives, once. */
async function serverValues(ctx, def, formId, answers) {
    for (const field of allFields(def)) {
        if (field.type === 'unique_id')
            answers[field.key] = randomBytes(5).toString('hex').toUpperCase();
        if (field.type === 'sequence') {
            const [n] = await query(`select count(*)::int + 1 as n from o_form_response where agency_id = $1 and form_id = $2`, [ctx.agency.id, formId]);
            answers[field.key] = n.n;
        }
    }
}
/** The member's last completed copy of this form, put into the questions that are still empty, so that only what changed needs typing. */
async function carryForward(ctx, def, formId, memberId, answers) {
    const [last] = await query(`select number, answers from o_form_response where agency_id = $1 and form_id = $2 and member_id = $3 and deleted_at is null and status <> 'draft' order by completed_at desc nulls last limit 1`, [ctx.agency.id, formId, memberId]);
    if (!last)
        return null;
    const values = {};
    for (const field of allFields(def))
        if (!isSignature(field) && !['file', 'terms', 'hidden', 'unique_id', 'sequence', 'timestamp'].includes(field.type) && !(field.key in answers) && last.answers?.[field.key] !== undefined) {
            values[field.key] = answers[field.key] = last.answers[field.key];
            // The words of an "Other" answer belong to it.
            const words = last.answers[otherKey(field.key)];
            if (words !== undefined)
                answers[otherKey(field.key)] = words;
        }
    return { from: last.number, values };
}
/** A carried answer stays marked until a person changes it or confirms it. */
function stillCarried(response, next, confirmed = []) {
    const carried = response.carried;
    if (!carried)
        return {};
    const values = Object.fromEntries(Object.entries(carried.values).filter(([k, v]) => !confirmed.includes(k) && JSON.stringify(next[k] ?? null) === JSON.stringify(v)));
    return { carried: Object.keys(values).length ? { from: carried.from, values } : null };
}
/** Signatures and server-given values are never typed: what a save sends for them is ignored. */
export function keepGiven(def, current, next) {
    const out = { ...next };
    for (const field of allFields(def))
        if (isSignature(field) || ['unique_id', 'sequence', 'timestamp', 'hidden'].includes(field.type)) {
            if (current[field.key] === undefined)
                delete out[field.key];
            else
                out[field.key] = current[field.key];
        }
    return out;
}
/** What is stored once a form is sent in: an answer to a question a rule hid is dropped unless the form keeps it, and the time is stamped. */
export function finalAnswers(def, answers, evaluation) {
    const fields = new Map(allFields(def).map((f) => [f.key, f]));
    const kept = def.settings?.keepHidden ? { ...answers } : Object.fromEntries(Object.entries(answers).filter(([k]) => { const f = fields.get(k.split('__')[0]); return !f || evaluation.visible[f.key] || f.hidden || f.type === 'hidden'; }));
    for (const [k, f] of fields) {
        if (f.type === 'timestamp')
            kept[k] = now().toISOString();
        if (f.valueIf && evaluation.readOnly[k] && evaluation.values[k] !== undefined)
            kept[k] = evaluation.values[k];
    }
    return kept;
}
export async function getResponse(ctx, id) {
    const { response, def, facts } = await loadResponse(ctx, id);
    // Whether staff may still correct it: its form's setting, asked here so that the screen offers only what will be accepted.
    const correctable = response.status === 'completed' && !response.signature_request_id && Boolean(rulesOf(await getRecord(ctx, 'form_definition', String(response.form_id), { system: true })).editAfterSubmit);
    return { ...presentResponse(ctx, response, def, evaluateResponse(ctx, def, (response.answers ?? {}), facts, response.language)), correctable };
}
/** Saves answers on a draft (autosave). A copy is kept in the version history every few minutes. */
export async function saveResponse(ctx, id, answers, options = {}) {
    assertCan(ctx, 'form_response.edit');
    const { response, def, facts } = await loadResponse(ctx, id);
    if (response.status !== 'draft')
        throw badRequest('This form is completed and locked. Add an amendment instead of changing it.');
    const current = (response.answers ?? {});
    const next = keepGiven(def, current, keepHidden(ctx, def, current, options.merge ? { ...current, ...answers } : answers));
    if (assistantScope())
        await refuseSummaries(ctx.agency.id, response.member_id, allFields(def).filter((f) => ownWords(f.key, tr(f.label, 'en')) && JSON.stringify(next[f.key] ?? null) !== JSON.stringify(current[f.key] ?? null)).map((f) => ({ label: tr(f.label, 'en'), text: next[f.key] })));
    const history = (response.history ?? []).slice(-49);
    const last = history.at(-1);
    const minutes = settingsOf(ctx).draftVersionMinutes;
    if (JSON.stringify(current) !== JSON.stringify(next) && Object.keys(current).length && (!last || now().getTime() - Date.parse(last.at) >= minutes * 60_000)) {
        history.push({ at: now().toISOString(), by: ctx.user.id, by_name: ctx.user.name, answers: current });
    }
    const saved = await updateRecord(ctx, 'form_response', id, sys({ answers: next, history, ...givenOn(ctx, def, next), ...stillCarried(response, next, options.confirmed), ...(options.answerSource ? { answer_source: options.answerSource } : {}) }), { system: true, version: options.version });
    return presentResponse(ctx, saved, def, evaluateResponse(ctx, def, next, facts, response.language));
}
/** A form that asks for the day of the assessment was given on that day, not on the day it was typed or signed. */
const givenOn = (ctx, def, answers) => { const f = allFields(def).find((x) => x.key === 'assessment_date' && x.type === 'date'); const d = f ? toDay(answers[f.key]) : null; return d && d <= todayOf(ctx) ? { administered_on: d } : {}; };
/** People who cannot see sensitive answers send back masked text; their copy must not overwrite the real answers. */
function keepHidden(ctx, def, current, next) {
    if (ctx.can('phi.sensitive'))
        return next;
    const out = { ...next };
    for (const field of allFields(def))
        if (field.sensitive && current[field.key] !== undefined && (out[field.key] === '•••••' || out[field.key] === undefined))
            out[field.key] = current[field.key];
    return out;
}
function resultFields(def, evaluation) {
    const main = def.scoring?.[0] ? evaluation.scores[def.scoring[0].key] : undefined;
    return {
        scores: evaluation.scores, alerts: evaluation.alerts.map((a) => ({ key: a.key, severity: a.severity, message: a.message, flag: a.flag })),
        flags: [...new Set(evaluation.alerts.map((a) => a.flag).filter((f) => Boolean(f)))],
        total_score: main?.value ?? null, score_band: main?.band ?? null, outcome: evaluation.stop?.outcome ?? main?.result ?? null, stop_reason: evaluation.stop?.message ?? null,
    };
}
async function raiseFollowUps(ctx, response, evaluation, authorId) {
    const practice = response.practice_mode === true;
    const episodeId = response.episode_id;
    const items = [
        ...evaluation.alerts.filter((a) => a.task).map((a) => ({ key: a.key, task: a.task, severity: a.severity, notify: a.notifySupervisor })),
        ...(evaluation.stop?.task ? [{ key: `stop_${evaluation.stop.key}`, task: evaluation.stop.task, severity: evaluation.stop.severity, notify: false }] : []),
    ];
    const tasks = [];
    for (const item of items) {
        // In practice mode no referral task is created. Safety follow-ups are still raised: a person said something that needs a response.
        if (practice && item.severity !== 'critical')
            continue;
        const assignee = await taskAssignee(ctx, item.task.assignTo, authorId, episodeId);
        tasks.push(await createTask(ctx, {
            subject: tr(item.task.subject), priority: item.task.priority ?? 'high', type: item.task.type ?? 'follow_up', assignee_id: assignee, member_id: String(response.member_id), episode_id: episodeId,
            due_date: item.task.dueInHours ? addDays(todayOf(ctx), Math.floor(item.task.dueInHours / 24)) : todayOf(ctx),
            description: `From ${response.form_name} (${response.number}). Open the completed form for the details.`, source: 'Form result', source_key: `form_response:${response.id}:${item.key}`,
        }));
    }
    if (evaluation.alerts.some((a) => a.notifySupervisor) || evaluation.stop?.severity === 'critical') {
        await notify(ctx, await supervisorOf(ctx, authorId, episodeId), 'A completed form needs your attention', 'A screening or assessment raised a flag. Open your work list to see it.', '/forms/responses');
    }
    return tasks;
}
async function applyWriteback(ctx, response, def, evaluation, verified, only) {
    if (!def.writeback?.length)
        return [];
    const member = await getRecord(ctx, 'member', String(response.member_id), { system: true });
    const episode = response.episode_id ? await getRecord(ctx, 'episode', String(response.episode_id), { system: true }) : {};
    const plan = planWriteback(def, evaluation.values, { member, episode }, verified);
    const patches = {};
    for (const change of plan) {
        const accepted = only ? only.includes(change.field) : change.apply;
        if (!accepted || !verified) {
            change.apply = false;
            continue;
        }
        if (!['member', 'episode'].includes(change.object)) {
            change.apply = false;
            change.reason = 'This kind of record cannot be updated from a form.';
            continue;
        }
        change.apply = true;
        change.reason = 'Saved to the record.';
        (patches[change.object] ??= {})[change.property] = change.value;
    }
    // Saved with the person's own permissions: a form never gives someone the power to change a record they could not edit.
    if (patches.member)
        await updateRecord(ctx, 'member', member.id, patches.member, { reason: `From ${response.form_name} ${response.number}` });
    if (patches.episode && response.episode_id)
        await updateRecord(ctx, 'episode', String(response.episode_id), patches.episode, { reason: `From ${response.form_name} ${response.number}` });
    return plan;
}
function assertComplete(evaluation) {
    if (evaluation.complete)
        return;
    const error = new HttpError(400, 'invalid_input', evaluation.errors.length === 1 ? evaluation.errors[0].message : `Some answers need attention: ${evaluation.errors.slice(0, 8).map((e) => e.message).join(' ')}`);
    error.fields = evaluation.errors.map((e) => ({ path: e.field, message: e.message }));
    throw error;
}
/** An assessment that staff fill in leaves no question open without a word: the ones the form insists on are answered, every other one was declined or not asked, with the reason. */
function unansweredOf(response, def, evaluation, given) {
    if (response.category !== 'assessment' || response.fill_source === 'member')
        return null;
    const open = openQuestions(def, evaluation);
    const said = new Map(given.map((u) => [u.field, u]));
    const silent = open.filter((q) => !said.has(q.field));
    const named = (q) => (open.filter((x) => x.label === q.label).length > 1 && q.section ? `${q.section}, ${q.label}` : q.label);
    if (silent.length) {
        const e = badRequest(`${silent.length === 1 ? 'One question has' : `${count(silent.length, 'question')} have`} no answer: ${silent.slice(0, 5).map(named).join('; ')}${silent.length > 5 ? ' and more' : ''}. Answer ${silent.length === 1 ? 'it' : 'them'}, or record that the member declined or was not asked.`);
        e.fields = silent.map((q) => ({ path: q.field, message: 'No answer.' }));
        throw e;
    }
    const list = open.map((q) => ({ field: q.field, state: said.get(q.field).state, reason: said.get(q.field).reason?.trim() || null }));
    if (list.some((u) => u.state === 'not_asked' && !u.reason))
        throw badRequest('Give the reason why questions were not asked.');
    return list;
}
export async function completeResponse(ctx, id, answers, unanswered = []) {
    assertCan(ctx, 'form_response.edit');
    if (answers)
        await saveResponse(ctx, id, answers);
    const { response, def, facts } = await loadResponse(ctx, id);
    if (response.status !== 'draft')
        throw badRequest('This form is already completed.');
    const evaluation = evaluateResponse(ctx, def, (response.answers ?? {}), facts, response.language);
    assertComplete(evaluation);
    const open = unansweredOf(response, def, evaluation, unanswered);
    await refuseRepeats(ctx.agency.id, response.form_id, id, def, evaluation.values);
    const final = finalAnswers(def, (response.answers ?? {}), evaluation);
    const at = now().toISOString();
    const verified = response.fill_source !== 'member';
    const writeback = await applyWriteback(ctx, response, def, evaluation, verified);
    const settings = settingsOf(ctx);
    // The plan's own interval first, else the agency's reminder.
    const [caseOf] = response.category === 'assessment' && response.episode_id ? await query(`select program_id, payer_id from o_episode where id = $1 and agency_id = $2`, [response.episode_id, ctx.agency.id]) : [];
    const months = (caseOf ? ruleNumber(await ruleFor(query, ctx.agency.id, caseOf, 'reassess_months', todayOf(ctx))) : null) ?? settings.reassessmentMonths;
    const next_due = response.category === 'assessment' && months && !response.next_due ? addMonths(toDay(response.administered_on) ?? todayOf(ctx), months) : undefined;
    const saved = await sysUpdate(ctx, 'form_response', id, {
        ...resultFields(def, evaluation), answers: final, status: 'completed', completed_at: at, completed_by: ctx.user.id, verified, verified_by: verified ? ctx.user.id : null, verified_at: verified ? at : null,
        writeback, ...(open ? { unanswered: open.length ? open : null } : {}), ...(next_due ? { next_due } : {}),
    });
    const tasks = await raiseFollowUps(ctx, saved, evaluation, ctx.user.id);
    const after = await (await import('../forms/after.js')).afterComplete(ctx, saved, def, evaluation);
    return { ...presentResponse(ctx, after, def, evaluation), tasks, needsSignature: Boolean(def.settings?.requireSignature) };
}
/** Staff check answers a member sent through a link, then choose which ones are saved to the member's record. */
export async function verifyResponse(ctx, id, acceptFields) {
    assertCan(ctx, 'form_response.edit');
    const { response, def, facts } = await loadResponse(ctx, id);
    if (response.status === 'draft')
        throw badRequest('This form is not completed yet.');
    const earlier = (response.writeback ?? []);
    if (response.verified && !earlier.some((c) => c.mode === 'review' && !c.apply && !c.decided))
        throw badRequest('These answers were already checked.');
    const evaluation = evaluateResponse(ctx, def, (response.answers ?? {}), facts, response.language);
    const at = now().toISOString();
    const writeback = (await applyWriteback(ctx, response, def, evaluation, true, acceptFields)).map((c) => ({ ...c, decided: true }));
    const saved = await sysUpdate(ctx, 'form_response', id, { verified: true, verified_by: ctx.user.id, verified_at: at, writeback });
    const tasks = response.verified ? [] : await raiseFollowUps(ctx, saved, evaluation, ctx.user.id);
    if (!response.verified)
        await closeTask(ctx, `form_response:${id}:verify`);
    return { ...presentResponse(ctx, saved, def, evaluation), tasks };
}
const responseHash = (response) => hashOf({ form_key: response.form_key, version: response.version, member_id: response.member_id, answers: response.answers, scores: response.scores, outcome: response.outcome, ...(response.unanswered ? { unanswered: response.unanswered } : {}) });
export async function signResponse(ctx, id) {
    assertCan(ctx, 'notes.sign');
    const { response, def, facts } = await loadResponse(ctx, id);
    if (response.status === 'draft')
        throw badRequest('Complete the form before signing it.');
    if (response.status !== 'completed')
        throw badRequest('This form is already signed.');
    if (!response.verified)
        throw badRequest('A staff member must check the member’s answers before the form is signed.');
    const signer = signerOf(ctx);
    const saved = await sysUpdate(ctx, 'form_response', id, { status: 'signed', signed_at: now().toISOString(), signed_by: signer.id, signer_name: signer.name, signer_credentials: signer.credentials, content_hash: responseHash(response) });
    await logEvent(ctx, 'form_response', saved, 'sign', `Signed by ${signer.name}${signer.credentials ? `, ${signer.credentials}` : ''}`);
    return presentResponse(ctx, saved, def, evaluateResponse(ctx, def, (saved.answers ?? {}), facts, saved.language));
}
export async function amendResponse(ctx, id, input) {
    assertCan(ctx, 'notes.amend_signed');
    const { response, def, facts } = await loadResponse(ctx, id);
    if (!['completed', 'signed', 'amended'].includes(String(response.status)))
        throw badRequest('Only a completed form can be amended. Edit the draft instead.');
    if (input.reason.trim().length < 3)
        throw badRequest('Give the reason for the amendment.');
    if (!input.text.trim())
        throw badRequest('Write the amendment.');
    const signer = signerOf(ctx);
    const existing = (response.amendments ?? []);
    const entry = { id: randomBytes(8).toString('hex'), kind: 'amendment', at: now().toISOString(), by: signer.id, by_name: signer.name, credentials: signer.credentials, reason: input.reason.trim(), text: input.text.trim() };
    const amendments = [...existing, { ...entry, hash: hashOf({ ...entry, previous: existing.at(-1)?.hash ?? response.content_hash ?? null }) }];
    const saved = await sysUpdate(ctx, 'form_response', id, { amendments, status: response.status === 'completed' ? 'completed' : 'amended' }, input.reason);
    return presentResponse(ctx, saved, def, evaluateResponse(ctx, def, (saved.answers ?? {}), facts, saved.language));
}
/** Checks that a signed form still matches what was signed. */
export async function verifyResponseSignature(ctx, id) {
    const { response } = await loadResponse(ctx, id);
    if (!response.content_hash)
        return { signed: false, intact: null };
    return { signed: true, intact: responseHash(response) === response.content_hash, signedAt: response.signed_at, signerName: response.signer_name };
}
// ----- Assessments: review, reassessment, due list -----
export async function submitResponseForReview(ctx, id, reviewerId) {
    assertCan(ctx, 'form_response.edit');
    const { response } = await loadResponse(ctx, id);
    if (!['signed', 'amended'].includes(String(response.status)))
        throw badRequest('Sign the form before sending it for review.');
    const item = await openReview(ctx, { type: response.category === 'assessment' ? 'assessment' : 'other', object: 'form_response', record_id: id, summary: `${response.form_name} ${response.number}`, member_id: String(response.member_id), episode_id: response.episode_id, reviewer_id: reviewerId });
    const saved = await sysUpdate(ctx, 'form_response', id, { review_status: 'pending', reviewed_by: null, reviewed_at: null, review_comment: null });
    return { response: saved, reviewItem: item };
}
export async function reviewResponse(ctx, id, decision, comment) {
    assertCan(ctx, 'notes.cosign');
    const { response } = await loadResponse(ctx, id);
    if (response.review_status !== 'pending')
        throw badRequest('This form is not waiting for review.');
    if (response.completed_by === ctx.user.id)
        throw forbidden('You cannot review your own work.');
    if (response.signed_by === ctx.user.id)
        throw forbidden('You cannot review your own work.');
    if (decision === 'returned' && !(comment ?? '').trim())
        throw badRequest('Say what needs to change.');
    const saved = await sysUpdate(ctx, 'form_response', id, { review_status: decision, reviewed_by: ctx.user.id, reviewed_at: now().toISOString(), review_comment: comment ?? null });
    await closeReview(ctx, 'form_response', id, response.category === 'assessment' ? 'assessment' : 'other', decision, comment);
    if (decision === 'approved' && response.category === 'assessment' && response.episode_id) {
        // The episode's assessment date is a fact other clocks read. It is set from the signed, approved assessment only.
        await updateRecord(ctx, 'episode', String(response.episode_id), { assessment_done: String(response.administered_on ?? todayOf(ctx)).slice(0, 10) }, { system: true, reason: `Assessment ${response.number} approved` });
    }
    if (decision === 'returned') {
        await createTask(ctx, { subject: `Assessment returned for changes: ${response.number}`, description: comment ?? null, assignee_id: String(response.signed_by ?? response.completed_by ?? response.created_by), member_id: String(response.member_id), episode_id: response.episode_id, type: 'review', priority: 'high', source: 'Review', source_key: `review_return:form_response:${id}` });
    }
    return { response: saved };
}
/** A reassessment is a new record linked to the earlier one. The earlier answers are shown beside it for reference; nothing is copied in. */
export async function startReassessment(ctx, priorId) {
    const { response: prior } = await loadResponse(ctx, priorId);
    if (prior.status === 'draft')
        throw badRequest('The earlier assessment is not completed yet.');
    const started = await startResponse(ctx, { formId: String(prior.form_id), memberId: String(prior.member_id), episodeId: prior.episode_id, language: String(prior.language ?? 'en'), priorResponseId: priorId, sensitive: prior.sensitive === true });
    return { ...started, prior: { id: prior.id, number: prior.number, administered_on: prior.administered_on, answers: maskAnswers(ctx, started.definition, (prior.answers ?? {})), scores: prior.scores } };
}
export async function assessmentsDue(ctx, options = {}) {
    assertCan(ctx, 'form_response.view');
    const today = todayOf(ctx);
    const horizon = addDays(today, options.withinDays ?? 30);
    const params = [ctx.agency.id, horizon];
    const mine = options.mine ? `and e.care_manager_id = $${params.push(ctx.user.id)}` : '';
    const episodes = await query(`select e.id as episode_id, e.number as episode_number, e.member_id, m.first_name, m.last_name, e.care_manager_id, e.assessment_due as due_date, 'initial' as kind, null::uuid as response_id
       from o_episode e join o_member m on m.id = e.member_id
      where e.agency_id = $1 and e.deleted_at is null and e.stage not in ('closed') and e.assessment_done is null and e.assessment_due is not null and e.assessment_due <= $2::date ${mine}
     union all
     select r.episode_id, e.number, r.member_id, m.first_name, m.last_name, e.care_manager_id, r.next_due, 'reassessment', r.id
       from o_form_response r join o_member m on m.id = r.member_id join o_episode e on e.id = r.episode_id
      where r.agency_id = $1 and r.deleted_at is null and r.category = 'assessment' and r.status <> 'draft' and r.next_due <= $2::date and e.stage not in ('closed') ${mine}
        and not exists (select 1 from o_form_response x where x.agency_id = r.agency_id and x.member_id = r.member_id and x.form_id = r.form_id and x.deleted_at is null and x.created_at > r.created_at)
     union all
     select r.episode_id, e.number, r.member_id, m.first_name, m.last_name, e.care_manager_id, r.due_date, 'in_progress', r.id
       from o_form_response r join o_member m on m.id = r.member_id left join o_episode e on e.id = r.episode_id
      where r.agency_id = $1 and r.deleted_at is null and r.category = 'assessment' and r.status = 'draft' and r.due_date is not null and r.due_date <= $2::date ${mine}
     order by due_date asc limit 500`, params);
    const undated = await (await import('../casework/due-dates.js')).undatedCases(ctx, 'assessment_due', Boolean(options.mine));
    const points = await (await import('../forms/schedule.js')).duePoints(ctx, { mine: options.mine });
    return { today, items: [
            ...undated.map((row) => ({ ...row, due_date: null, kind: 'initial', response_id: null, overdue: false })),
            ...episodes.map((row) => ({ ...row, overdue: String(row.due_date) < today })),
            ...points,
        ] };
}
/** Scores for one form over time, for a chart on the member's record. */
export async function scoreHistory(ctx, memberId, formKey) {
    assertCan(ctx, 'form_response.view');
    await getRecord(ctx, 'member', memberId);
    const rows = await query(`select id, number, administered_on, total_score, score_band, outcome, status, practice_mode, sensitive from o_form_response
      where agency_id = $1 and member_id = $2 and form_key = $3 and deleted_at is null and status <> 'draft' order by administered_on asc, created_at asc`, [ctx.agency.id, memberId, formKey]);
    return { formKey, points: ctx.can('phi.sensitive') ? rows : rows.filter((r) => r.sensitive !== true) };
}
// ----- DHCS 8765 score override (APL 25-010) -----
export async function overrideScreening(ctx, id, input) {
    assertCan(ctx, 'notes.sign');
    const { response } = await loadResponse(ctx, id);
    if (!String(response.form_key).startsWith('dhcs_8765_'))
        throw badRequest('Only the DHCS screening tools have a score override.');
    if (response.status === 'draft')
        throw badRequest('Complete the screening first.');
    if (response.total_score === null || response.total_score === undefined)
        throw badRequest('This screening stopped early and has no score to override.');
    if (!dhcsOverride.practitionerTypes.includes(input.practitionerType))
        throw badRequest('A score can be overridden only by one of the practitioner types the state lists.');
    if (!ctx.membership.credentials)
        throw badRequest('Your credentials are not on your staff record. Ask an administrator to add them before overriding a score.');
    if (input.rationale.trim().length < 10)
        throw badRequest('Write the rationale for the override.');
    const reason = dhcsOverride.reasons[input.reason];
    if (!reason)
        throw badRequest('Choose one of the two reasons.');
    if (reason.result === response.outcome)
        throw badRequest('That reason does not change the referral.');
    const signer = signerOf(ctx);
    const override = { at: now().toISOString(), by: signer.id, by_name: signer.name, credentials: signer.credentials, practitioner_type: input.practitionerType, reason: input.reason, reason_text: reason.text, rationale: input.rationale.trim(), original_score: response.total_score, original_outcome: response.outcome, outcome: reason.result };
    const saved = await sysUpdate(ctx, 'form_response', id, { override }, 'Screening score override');
    await openReview(ctx, { type: 'screening_override', object: 'form_response', record_id: id, summary: `Score override on ${response.form_name} ${response.number}`, member_id: String(response.member_id), episode_id: response.episode_id }).catch(ifMissing(null));
    return { response: saved, effectiveOutcome: reason.result };
}
// ----- PDF-ready payload -----
export async function printResponse(ctx, id) {
    const { response, def, facts } = await loadResponse(ctx, id);
    const lang = (response.language === 'es' ? 'es' : 'en');
    const evaluation = evaluateForm(def, (response.answers ?? {}), { ctx: facts, today: String(response.administered_on ?? todayOf(ctx)).slice(0, 10), lang });
    const member = facts.member;
    // Completed forms print the scores stored at completion, never a fresh calculation.
    if (response.status !== 'draft' && response.scores)
        evaluation.scores = response.scores;
    return buildPrintPayload(def, evaluation, {
        lang, version: Number(response.version), watermark: response.practice_mode ? 'NOT FOR REFERRAL' : response.status === 'draft' ? 'DRAFT' : null, hideSensitive: !ctx.can('phi.sensitive'),
        header: [
            { label: 'Member', value: String(member.full_name ?? '') }, { label: 'Date of birth', value: String(member.date_of_birth ?? '') }, { label: 'Medi-Cal ID (CIN)', value: String(member.cin ?? '') },
            { label: 'Date given', value: String(response.administered_on ?? '') }, { label: 'Form number', value: String(response.number ?? '') }, { label: 'Agency', value: ctx.agency.name },
        ],
        signatures: response.signed_at ? [{ role: 'Signed by', name: String(response.signer_name ?? ''), credentials: response.signer_credentials ?? null, signedAt: new Date(response.signed_at).toISOString() }] : [],
        amendments: (response.amendments ?? []).map((a) => ({ at: a.at, by: a.by_name, reason: a.reason, text: a.text })),
    });
}
// ----- Member link (portal) -----
export async function createMemberLink(ctx, id, days = 7) {
    assertCan(ctx, 'forms.assign');
    const { response, def } = await loadResponse(ctx, id);
    if (response.status !== 'draft')
        throw badRequest('This form is already completed.');
    if (!def.settings?.whoMayFill?.includes('member'))
        throw badRequest('This form is filled in by staff. It cannot be sent to a member.');
    const token = randomBytes(32).toString('base64url');
    const expires = new Date(now().getTime() + Math.min(Math.max(days, 1), 30) * 86_400_000);
    await sysUpdate(ctx, 'form_response', id, { link_token_hash: sha(token), link_expires_at: expires.toISOString(), fill_source: 'member', link_used_at: null });
    await logEvent(ctx, 'form_response', response, 'member_link', 'Created a link for the member to fill in this form');
    // The token is shown once. Only its hash is stored. It goes in the path of the link, never with member details.
    const check = rulesOf(await getRecord(ctx, 'form_definition', String(response.form_id), { system: true })).linkCheck ?? 'none';
    const code = await (await import('../forms/access.js')).openLink(ctx, { token, kind: 'response', targetId: id, check, memberId: String(response.member_id), expires });
    return { token, path: `/form/${token}`, expiresAt: expires.toISOString(), check, code };
}
export async function byToken(given) {
    const { token, item } = splitToken(given);
    if (!/^[A-Za-z0-9_-]{30,60}$/.test(token))
        throw notFound('Form');
    let rows;
    let expires = null;
    if (item === null)
        rows = await query(`select * from o_form_response where link_token_hash = $1 and deleted_at is null`, [sha(token)]);
    else {
        // One form of a list: the list's own link opens it.
        const link = await linkRow(token);
        if (link?.kind !== 'assignment')
            throw notFound('Form');
        expires = link.expires_at;
        rows = await query(`select r.* from o_form_assignment a, jsonb_array_elements(a.items) with ordinality i(item, n) join o_form_response r on r.id = (i.item->>'response_id')::uuid
      where a.id = $1 and a.agency_id = $2 and a.status <> 'cancelled' and a.deleted_at is null and i.n = $3 and r.agency_id = $2 and r.deleted_at is null`, [link.target_id, link.agency_id, item + 1]);
    }
    const row = rows[0];
    if (!row)
        throw notFound('Form');
    if ((item === null && row.link_used_at) || row.status !== 'draft')
        throw new HttpError(410, 'already_submitted', 'This form was already sent in. Thank you.');
    if (new Date((expires ?? row.link_expires_at)).getTime() < now().getTime())
        throw new HttpError(410, 'link_expired', 'This link has expired. Ask your care team for a new one.');
    return { row, def: await openVersion(row) };
}
/** The version this copy was started on. A form past its closing date takes nothing more. */
export async function openVersion(row) {
    const [v] = await query(`select v.definition, f.rules->>'closesOn' as closes, a.timezone from o_form_version v join o_form_definition f on f.id = v.form_id join agency a on a.id = v.agency_id where v.agency_id = $1 and v.id = $2`, [row.agency_id, row.form_version_id]);
    if (!v)
        throw notFound('Form');
    if (v.closes && dayIn(v.timezone, now()) > v.closes)
        throw new HttpError(410, 'form_closed', 'This form is closed. Ask your care team if you still need to send it.');
    return v.definition;
}
// What the member typed through the link is kept apart from what staff prefilled, so the link never shows record data.
const memberAnswers = (row) => [...(row.history ?? [])].reverse().find((h) => h.source === 'member')?.answers ?? {};
/** The form as the member sees it through a link or on their own sign-in. Nothing from their record is shown beyond what they sent. */
export function formFor(row, def) {
    const lang = (row.language === 'es' ? 'es' : 'en');
    const answers = memberAnswers(row);
    const { alerts: _alerts, stops: _stops, scoring: _scoring, writeback: _writeback, prefill: _prefill, ...shown } = def;
    const evaluation = evaluateForm({ ...def, alerts: [], scoring: [] }, answers, { lang });
    return { title: tr(def.title, lang), language: lang, definition: shown, answers, visible: evaluation.visible, required: evaluation.required, expiresAt: row.link_expires_at };
}
export async function publicForm(token) { const { row, def } = await byToken(token); return formFor(row, def); }
export async function publicSave(token, answers, submit) { const { row, def } = await byToken(token); return saveFor(row, def, answers, submit, 'link'); }
export async function saveFor(row, def, answers, submit, how) {
    const lang = (row.language === 'es' ? 'es' : 'en');
    const at = now();
    const known = new Set(allFields(def).map((f) => f.key));
    const before = memberAnswers(row);
    const clean = keepGiven(def, {}, Object.fromEntries(Object.entries(answers).filter(([key]) => known.has(key.split('__')[0]))));
    // A file answer may only name files sent with this form: never another record's.
    const mine = new Set((await query(`select document_id from doc_link where agency_id = $1 and object = 'form_response' and record_id = $2`, [row.agency_id, row.id])).map((l) => l.document_id));
    for (const f of allFields(def))
        if (f.type === 'file' && Array.isArray(clean[f.key]))
            clean[f.key] = clean[f.key].filter((x) => x.id && mine.has(x.id));
    const history = [...(row.history ?? []).filter((h) => h.source !== 'member'), { at: at.toISOString(), by: 'member', by_name: 'Member', answers: clean, source: 'member' }];
    if (!submit) {
        await query(`update o_form_response set history = $3, updated_at = $4 where id = $1 and agency_id = $2`, [row.id, row.agency_id, JSON.stringify(history), at]);
        return { saved: true, submitted: false };
    }
    // Age and record facts are needed for some rules; they are read here and never sent back.
    const members = await query(`select date_of_birth, sex_at_birth from o_member where id = $1 and agency_id = $2`, [row.member_id, row.agency_id]);
    const agencies = await query(`select timezone from agency where id = $1`, [row.agency_id]);
    const today = dayIn(agencies[0]?.timezone, at);
    const dob = members[0]?.date_of_birth ? String(members[0].date_of_birth).slice(0, 10) : null;
    let age = null;
    if (dob) {
        age = Number(today.slice(0, 4)) - Number(dob.slice(0, 4));
        if (today.slice(5) < dob.slice(5))
            age--;
    }
    const merged = { ...row.answers, ...clean };
    const evaluation = evaluateForm(def, merged, { ctx: { member: { age, sex_at_birth: members[0]?.sex_at_birth ?? null } }, today, lang });
    if (!evaluation.complete) {
        const error = new HttpError(400, 'invalid_input', 'Some answers need attention.');
        error.fields = evaluation.errors.map((e) => ({ path: e.field, message: e.message }));
        throw error;
    }
    await refuseRepeats(row.agency_id, row.form_id, row.id, def, evaluation.values);
    const final = finalAnswers(def, merged, evaluation);
    const result = resultFields(def, evaluation);
    await query(`update o_form_response set answers = $3, history = $4, status = 'completed', completed_at = $5, link_used_at = $5, fill_source = 'member', answer_source = null, verified = false,
            scores = $6, alerts = $7, flags = $8, total_score = $9, score_band = $10, outcome = $11, stop_reason = $12, updated_at = $5
      where id = $1 and agency_id = $2 and status = 'draft' and link_used_at is null`, [row.id, row.agency_id, JSON.stringify(final), JSON.stringify(history), at, JSON.stringify(result.scores), JSON.stringify(result.alerts), result.flags, result.total_score, result.score_band, result.outcome, result.stop_reason]);
    await audit({ agencyId: row.agency_id, userName: how === 'link' ? 'Member (form link)' : 'Member (member website)', action: 'update', object: 'form_response', recordId: row.id, recordLabel: `${row.number} ${row.form_name}`, summary: how === 'link' ? 'The member sent in the form through a link' : 'The member sent in the form on the member website', changes: Object.fromEntries(Object.keys({ ...before, ...clean }).filter((k) => JSON.stringify(row.answers?.[k] ?? before[k] ?? null) !== JSON.stringify(final[k] ?? null)).map((k) => [k, { from: row.answers?.[k] ?? before[k] ?? null, to: final[k] ?? null }])) });
    // Staff follow-up: check the answers, and act on anything urgent. Task text carries no clinical detail.
    const urgent = evaluation.alerts.some((a) => a.severity === 'critical') || evaluation.stop?.severity === 'critical';
    await query(`insert into o_task (agency_id, owner_id, created_at, created_by, updated_at, updated_by, subject, type, status, priority, due_date, assignee_id, member_id, episode_id, description, source, source_key)
     values ($1,$2,$3,$2,$3,$2,$4,'review','open',$5,$6::date,$2,$7,$8,$9,'Member form',$10)`, [row.agency_id, row.created_by, at, urgent ? `Urgent: review the form the member sent in (${row.number})` : `Check the form the member sent in (${row.number})`, urgent ? 'urgent' : 'normal', today, row.member_id, row.episode_id,
        'The member completed this form. Check the answers, then choose what is saved to their record.', `form_response:${row.id}:verify`]);
    if (urgent)
        await query(`insert into notification (agency_id, user_id, kind, title, body, link, created_at) values ($1,$2,'action','A form a member sent in needs your attention today','Open your tasks to see it.','/tasks',$3)`, [row.agency_id, row.created_by, at]);
    const after = await (await import('../forms/after.js')).afterMember(row.agency_id, row.id, def, evaluation);
    return { saved: true, submitted: true, closing: evaluation.closing, sign: after.sign };
}
