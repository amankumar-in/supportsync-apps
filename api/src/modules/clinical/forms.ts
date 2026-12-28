// Forms: definitions with draft and published versions, the standard library, and responses
// (start, save, complete, verify, sign, amend, review, member link).
import { inAgency, openTags } from '../../db/scope.js';
import { sealedJson } from '../../platform/sealed-tables.js';
import { isTrainee } from '../../platform/staff-roles.js';
import { licenseOf } from '../workforce/license.js';
import { isEcmType } from '../casework/program-rules.js';
import { isFictionalOnly } from '../platform-console/tenant-info.js';
import { rulesForType } from '../programs/rule-catalog.js';
import { ruleFor, ruleNumber } from '../programs/rules.js';
import { dayIn, refusePastDue } from '../../lib/agency-date.js';
import { createHash, randomBytes } from 'node:crypto';
import { query } from '../../db/client.js';
import { enterAgency, enterTagsBy } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { assertCan } from '../../lib/context.js';
import { badRequest, conflict, forbidden, HttpError, notFound, ifMissing, needs, logFailure } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import { createRecord, getRecord, inOwnWords, listRecords, openSql, registerPresenter, updateRecord } from '../../platform/engine.js';
import { registerChangeRule } from '../../platform/change-gate.js';
import type { RecordRow } from '../../platform/types.js';
import { type FormFieldType,
  allFields, asLang, buildPrintPayload, cleanRich, languageName, checkDefinition, diffDefinitions, evaluateForm, isSignature, missingTranslations, otherKey, HIDDEN_ANSWER, isEmpty, isHidden, neutralAlerts, neutralStop, madeFrom, answeredAmong, sensitiveKeys, hideScores, openQuestions, pendingWording, planWriteback, resolvePrefill, tr,
  type Answers, type FormDefinition, type FormEvaluation, type Lang, type OpenQuestion, type Unanswered, dayWords } from './forms-eval.js';
import { checkEmbedded } from '../forms/embedded.js';
import { checkLookups, hideLookups, wordsOnly } from '../forms/lookup.js';
import { count } from '../../lib/words.js';
import { ownWords } from '../ai/own-words.js';
import { picklistOptions } from '../../platform/engine.js';
import '../forms/tables.js';
import { linkRow, splitToken } from '../forms/access.js';
import { closedReason, refuseRepeats, rulesOf } from '../forms/rules.js';
import { formSettings, translationHash, type TranslationReview } from '../forms/governance.js';
import { refuseSummaries } from '../assistant/quotes.js';
import { assistantScope } from '../assistant/scope.js';
import { dhcsOverride, standardInstruments, type StandardForm } from './instruments.js';
import { EARLIER_EDITIONS, noteTemplates, ownNoteTemplates, standardAssessments, standardPlans } from './standard-forms.js';
import { ownAssessmentOn } from '../planforms/assessment-choice.js';
import { assertChecked, assertMaySee, careManagerOf, closeReview, closeTask, createTask, formContext, logEvent, notify, openReview, settingsOf, signerOf, supervisorOf, sys, sysCreate, sysUpdate, taskAssignee, todayOf } from './common.js';
import { addDays, addMonths, hashOf, toDay, type Amendment } from './rules.js';
import * as toc from './transition-tool.js';
import { needsFrom, recommendedLevel } from './needs.js';
import { transitionTool } from './transition-tool-form.js';
import { joinSafety, tellTeam } from '../crisis/crisis.js';
import { CRISIS, dangerAnswer } from '../crisis/rule.js';
import { asShipped } from '../workflow/store.js';
import { ownAssessment } from './own-assessment.js';
import * as ownWork from './own-assessment-work.js';

export const standardForms: StandardForm[] = [...standardInstruments, ...noteTemplates, ...standardAssessments, ...standardPlans, { definition: transitionTool, category: 'other' }];

const sha = (text: string) => createHash('sha256').update(text).digest('hex');
/** The one check of a form's license, before it is published, copied or printed blank. An instrument needs a license on record; one whose owner sets terms needs a person's confirmation of them. */
export function assertLicensed(form: RecordRow, use: 'publish' | 'copy' | 'print'): void {
  const status = String(form.license_status ?? ''); const confirmed = Boolean(form.license_confirmed_at);
  if (use === 'copy' && status === 'permission_needed') throw badRequest('This form’s owner requires permission for each use. It cannot be copied.');
  if (form.category === 'instrument' && !confirmed && !['public_domain', 'free_with_attribution', 'government_form', 'agency_owned', 'permission_needed'].includes(status)) throw badRequest('No license is recorded for this instrument. Record the license or permission first.');
  if (use !== 'copy' && !confirmed && (form.license_confirm_needed === true || status === 'permission_needed')) throw badRequest(use === 'publish' ? 'Confirm the license of this form before publishing.' : 'Confirm the license of this form before printing it.');
}

const licenseText = (def: FormDefinition) => [def.license?.attribution, def.license?.terms].filter(Boolean).join(' ');

// ----- Standard library -----
const seeded = new Set<string>();
/** Adds the standard forms an agency does not have yet. Safe to run again: forms the agency already has are left alone. */
export async function seedStandardForms(ctx: Ctx, force = false): Promise<{ created: string[] }> {
  const own = await ownAssessmentOn(ctx.agency.id); const mark = `${ctx.agency.id}:${own}`; if (seeded.has(mark) && !force) return { created: [] };
  const have = new Set((await query<{ key: string }>(`select key from o_form_definition where agency_id = $1`, [ctx.agency.id])).map((r) => r.key));
  const created: string[] = []; const as = asShipped(ctx);
  for (const form of own ? [...standardForms, ...ownNoteTemplates] : standardForms) {
    const def = form.definition;
    if (have.has(def.key)) continue;
    const problems = checkDefinition(def);
    if (problems.length) throw new Error(`Standard form ${def.key} is not valid: ${problems.join(' ')}`);
    const pending = pendingWording(def).length > 0;
    const record = await sysCreate(as, 'form_definition', {
      key: def.key, name: tr(def.title), category: form.category, description: tr(def.description), note_types: form.noteTypes ?? [], languages: def.languages,
      who_may_fill: def.settings?.whoMayFill ?? ['staff'], draft: def, standard: true, locked_content: Boolean(def.settings?.lockedContent), wording_pending: pending,
      license_status: def.license?.status ?? 'agency_owned', license_note: licenseText(def) || null, license_confirm_needed: Boolean(def.license?.confirmBeforeUse),
      source_name: def.source?.name ?? null, source_edition: def.source?.edition ?? null, min_age: form.minAge ?? null, max_age: form.maxAge ?? null, status: 'draft',
    });
    if (!pending) await publishVersion(as, record, def, 'Standard form (unchanged)');
    created.push(def.key);
  }
  await newEditions(as);
  seeded.add(mark);
  return { created };
}

/** A standard form that the agency never changed gets the next edition as a new version. Forms being filled keep theirs. One the agency changed stays as it is. */
async function newEditions(ctx: Ctx): Promise<void> {
  for (const [key, earlier] of Object.entries(EARLIER_EDITIONS)) {
    const def = standardForms.find((f) => f.definition.key === key)!.definition;
    const [form] = await query<RecordRow & { checksum: string | null }>(`select f.*, (select v.checksum from o_form_version v where v.form_id = f.id and v.version = f.published_version and v.deleted_at is null limit 1) as checksum from o_form_definition f where f.agency_id = $1 and f.key = $2 and f.standard and f.status = 'published' and f.deleted_at is null`, [ctx.agency.id, key]);
    if (!form || !form.checksum || !earlier.includes(form.checksum) || hashOf(form.draft) !== form.checksum) continue;
    const problems = checkDefinition(def); if (problems.length) throw new Error(`Standard form ${key} is not valid: ${problems.join(' ')}`);
    await sysUpdate(ctx, 'form_definition', form.id, { draft: def, source_name: def.source?.name ?? null, source_edition: def.source?.edition ?? null }); await publishVersion(ctx, form, def, 'New edition of the standard form');
  }
}

export async function publishVersion(ctx: Ctx, form: RecordRow, def: FormDefinition, changeNote: string | null, effectiveOn: string | null = null): Promise<RecordRow> {
  const version = Number(form.published_version ?? 0) + 1;
  const at = now().toISOString();
  const saved = await sysCreate(ctx, 'form_version', { form_id: form.id, version, definition: def, published_at: at, published_by: ctx.user.id, change_note: changeNote, checksum: hashOf(def), effective_on: effectiveOn });
  await sysUpdate(ctx, 'form_definition', form.id, { publish_request: null, status: 'published', published_version: version, published_at: at, published_by: ctx.user.id, languages: def.languages, who_may_fill: def.settings?.whoMayFill ?? ['staff'], wording_pending: false });
  return saved;
}

// ----- Definitions -----
const light = (record: RecordRow): RecordRow => { const { draft: _draft, ...rest } = record; return rest as RecordRow; };

export async function listForms(ctx: Ctx, options: { category?: string; status?: string; noteType?: string; q?: string } = {}) {
  await seedStandardForms(ctx);
  const filters: Array<{ field: string; op: 'eq' | 'contains'; value: unknown }> = [];
  if (options.category) filters.push({ field: 'category', op: 'eq', value: options.category });
  if (options.status) filters.push({ field: 'status', op: 'eq', value: options.status });
  const result = await listRecords(ctx, 'form_definition', { filters, q: options.q, pageSize: 500, sort: [{ field: 'name', dir: 'asc' }] });
  let forms = result.records;
  // A template with no note types listed can be used for any type of note.
  if (options.noteType) forms = forms.filter((f) => !(f.note_types as string[] | null)?.length || (f.note_types as string[]).includes(options.noteType!));
  return { forms: forms.map(light), total: forms.length };
}

export async function getForm(ctx: Ctx, id: string) {
  const form = await getRecord(ctx, 'form_definition', id);
  const versions = await query(`select id, version, published_at, published_by, change_note, retired_on, effective_on, checksum from o_form_version where agency_id = $1 and form_id = $2 and deleted_at is null order by version desc`, [ctx.agency.id, id]);
  const draft = form.draft as FormDefinition | null;
  return {
    form, versions,
    // Whether there is anything to publish. Saving a form's settings moves its date without changing what people fill in.
    changed: Boolean(draft) && (versions[0] as { checksum?: string } | undefined)?.checksum !== hashOf(draft!),
    // The draft as it stands is already waiting for someone's approval.
    requested: Boolean(draft) && (form.publish_request as { checksum?: string } | null)?.checksum === hashOf(draft!),
    problems: draft ? checkDefinition(draft) : ['This form has no content yet.'],
    wordingPending: draft ? pendingWording(draft) : [],
    reviews: draft ? Object.fromEntries(Object.entries((form.translation_reviews ?? {}) as Record<string, TranslationReview>).map(([l, r]) => [l, { reviewer: r.reviewer, at: r.at, current: r.hash === translationHash(draft, asLang(l)) }])) : {},
    missingTranslations: draft ? Object.fromEntries(draft.languages.filter((l) => l !== 'en').map((l) => [l, missingTranslations(draft, l)])) : {},
  };
}

export async function getFormByKey(ctx: Ctx, key: string): Promise<RecordRow> {
  await seedStandardForms(ctx);
  const rows = await query<{ id: string }>(`select id from o_form_definition where agency_id = $1 and key = $2 and deleted_at is null`, [ctx.agency.id, key]);
  if (!rows[0]) throw notFound('Form');
  if (key === ownAssessment.key) await ownWork.ownQuestions(ctx);
  return getRecord(ctx, 'form_definition', rows[0].id);
}

const blank = (key: string, title: string): FormDefinition => ({ schema: 1, key, title, languages: ['en'], pages: [{ key: 'page_1', title: 'Page 1', sections: [{ key: 'section_1', fields: [] }] }], settings: { whoMayFill: ['staff'] }, license: { status: 'agency_owned' } });

export async function createForm(ctx: Ctx, input: { key: string; name: string; category?: string; description?: string | null; definition?: FormDefinition; note_types?: string[]; program_id?: string | null; copyFromId?: string }) {
  assertCan(ctx, 'forms.build');
  let def: FormDefinition;
  if (input.copyFromId) {
    const source = await getRecord(ctx, 'form_definition', input.copyFromId);
    const sourceDef = source.draft as FormDefinition;
    assertLicensed(source, 'copy');
    // A copy is the agency's own form: the wording is no longer locked, and it says so.
    def = { ...structuredClone(sourceDef), key: input.key, title: input.name, settings: { ...sourceDef.settings, lockedContent: false }, license: { status: 'agency_owned', attribution: sourceDef.license?.attribution ? `Adapted from: ${sourceDef.license.attribution}` : undefined } };
    input.category ??= String(source.category);
  } else {
    def = input.definition ? { ...input.definition, key: input.key, languages: input.definition.languages ?? ['en'] } : blank(input.key, input.name);
  }
  if (input.category && !(await picklistOptions(ctx.agency.id, 'form_category')).some((o) => o.value === input.category)) throw badRequest('Category: choose one from the list.');
  const record = await createRecord(ctx, 'form_definition', {
    key: input.key, name: input.name, category: input.category ?? 'other', description: input.description ?? tr(def.description) ?? null, draft: def, languages: def.languages,
    who_may_fill: def.settings?.whoMayFill ?? ['staff'], note_types: input.note_types ?? [], program_id: input.program_id ?? null, license_status: def.license?.status ?? 'agency_owned',
    license_note: licenseText(def) || null,
  });
  // Only the system writes this one: the record holds it, whatever a person sends.
  if (needsLicense(def)) await sysUpdate(ctx, 'form_definition', record.id, { license_confirm_needed: true });
  return getForm(ctx, record.id);
}

/** Asked for by the form itself, or because its owner gives permission for each use. */
const needsLicense = (def: FormDefinition) => Boolean(def.license?.confirmBeforeUse) || def.license?.status === 'permission_needed';

export async function saveFormDraft(ctx: Ctx, id: string, definition: FormDefinition, version?: string) {
  assertCan(ctx, 'forms.build');
  const form = await getRecord(ctx, 'form_definition', id);
  // What the builder's Source and license part says is what the record enforces.
  const license = definition.license && !form.locked_content ? { license_status: definition.license.status, license_note: licenseText(definition) || null } : {};
  await updateRecord(ctx, 'form_definition', id, { draft: { ...definition, key: form.key }, name: tr(definition.title) || form.name, ...license }, { version });
  if (definition.license && !form.locked_content && Boolean(form.license_confirm_needed) !== needsLicense(definition)) await sysUpdate(ctx, 'form_definition', id, { license_confirm_needed: needsLicense(definition) });
  return getForm(ctx, id);
}

/** Publishes the working copy. Where the agency asks for a second person, the first press asks and another person's press publishes. */
export async function publishForm(ctx: Ctx, id: string, changeNote?: string | null, effectiveOn?: string | null) {
  assertCan(ctx, 'forms.publish');
  const form = await getRecord(ctx, 'form_definition', id);
  const def = form.draft as FormDefinition | null;
  if (!def) throw badRequest('This form has no content yet.');
  const problems = checkDefinition(def);
  if (problems.length) throw badRequest(`Fix these before publishing: ${problems.join(' ')}`);
  if (!allFields(def).length) throw badRequest('Add at least one question before publishing.');
  const pending = pendingWording(def);
  if (pending.length) throw badRequest('The wording of this form is not loaded. Record the license and load the wording before publishing.');
  assertLicensed(form, 'publish');
  const reviews = (form.translation_reviews ?? {}) as Record<string, TranslationReview>;
  // A shipped standard form keeps the wording it came with; an agency's own words need a named reader, in each language.
  if (!form.standard) for (const lang of def.languages.filter((l) => l !== 'en')) {
    const name = languageName(lang); const missing = missingTranslations(def, lang).length;
    if (missing) throw badRequest(`${count(missing, 'text')} ${missing === 1 ? 'has' : 'have'} no ${name} yet. Add ${missing === 1 ? 'it' : 'them'}, or remove ${name} from the form’s languages.`);
    if (reviews[lang]?.hash !== translationHash(def, lang)) throw badRequest(reviews[lang] ? `The ${name} wording changed after its review. Record a new translator review.` : `Record who reviewed the ${name} translation before publishing it.`);
  }
  const latest = await query<{ checksum: string }>(`select checksum from o_form_version where agency_id = $1 and form_id = $2 and deleted_at is null order by version desc limit 1`, [ctx.agency.id, id]);
  await checkEmbedded(ctx, def);
  if (latest[0]?.checksum === hashOf(def) && form.status === 'published') throw conflict('Nothing has changed since the last published version.');
  if (formSettings(ctx.agency.settings).requireApproval) {
    const asked = form.publish_request as { by: string; checksum: string; changeNote: string | null; effectiveOn: string | null } | null;
    if (!asked || asked.checksum !== hashOf(def)) {
      await sysUpdate(ctx, 'form_definition', id, { publish_request: { by: ctx.user.id, byName: ctx.user.name, at: now().toISOString(), checksum: hashOf(def), changeNote: changeNote ?? null, effectiveOn: effectiveOn ?? null } });
      await logEvent(ctx, 'form_definition', form, 'publish_requested', 'Asked for approval to publish');
      return getForm(ctx, id);
    }
    if (asked.by === ctx.user.id) throw forbidden('Another person must approve this form before it is published.');
    changeNote = asked.changeNote; effectiveOn = asked.effectiveOn;
  }
  if (effectiveOn && effectiveOn < todayOf(ctx)) throw badRequest('Effective date: choose today or a later day.');
  const version = await publishVersion(ctx, form, def, changeNote ?? null, effectiveOn ?? null);
  await logEvent(ctx, 'form_definition', form, 'publish', `Published version ${version.version}`);
  return getForm(ctx, id);
}

export async function retireForm(ctx: Ctx, id: string, retire: boolean) {
  assertCan(ctx, 'forms.publish');
  const form = await getRecord(ctx, 'form_definition', id);
  if (!retire && !form.published_version) throw badRequest('This form was never published.');
  if (!retire) assertLicensed(form, 'publish');
  await sysUpdate(ctx, 'form_definition', id, { status: retire ? 'retired' : 'published' });
  return getForm(ctx, id);
}

/** Records that a person checked the licence terms (and holds any permission needed) before the form is used with members. */
export async function confirmLicense(ctx: Ctx, id: string, reference: string) {
  assertCan(ctx, 'forms.publish');
  if (reference.trim().length < 3) throw badRequest('Enter where the license or permission is recorded.');
  const form = await getRecord(ctx, 'form_definition', id);
  await sysUpdate(ctx, 'form_definition', id, { license_confirmed_at: now().toISOString(), license_confirmed_by: ctx.user.id, license_reference: reference.trim().slice(0, 250) });
  await logEvent(ctx, 'form_definition', form, 'license_confirmed', `License confirmed: ${reference.trim().slice(0, 200)}`);
  return getForm(ctx, id);
}

/**
 * Loads the owner's wording into a locked standard form (after the licence is recorded). Only text may change:
 * the questions, their order, the answer values and the scoring must stay exactly as shipped.
 */
export async function loadWording(ctx: Ctx, id: string, definition: FormDefinition) {
  assertCan(ctx, 'forms.build');
  const form = await getRecord(ctx, 'form_definition', id);
  if (!form.locked_content) throw badRequest('This form is not locked. Edit it in the form builder.');
  if (form.license_confirm_needed && !form.license_confirmed_at) throw badRequest('Record the license or permission first.');
  const current = form.draft as FormDefinition;
  const skeleton = (d: FormDefinition) => JSON.stringify({
    fields: allFields(d).map((f) => [f.key, f.type, f.number ?? null, (f.options ?? []).map((o) => [o.value, o.score ?? null]), f.scoreMap ?? null, (f.rows ?? []).map((r) => r.key), f.showIf ?? null]),
    scoring: (d.scoring ?? []).map((s) => ({ ...s, label: null, bands: (s.bands ?? []).map((b) => [b.min, b.max, b.result ?? null]) })), stops: (d.stops ?? []).map((s) => [s.key, s.when, s.outcome]),
  });
  if (skeleton(current) !== skeleton(definition)) throw badRequest('Only the wording can be loaded. The questions, their order, the answer values and the scoring must stay as shipped.');
  const cleaned: FormDefinition = { ...definition, key: current.key, license: current.license, source: current.source, settings: current.settings };
  for (const page of cleaned.pages) for (const section of page.sections) for (const field of section.fields) delete field.wordingPending;
  await sysUpdate(ctx, 'form_definition', id, { draft: cleaned, wording_pending: false });
  await logEvent(ctx, 'form_definition', form, 'wording_loaded', 'Loaded the licensed wording');
  return getForm(ctx, id);
}

export async function compareVersions(ctx: Ctx, id: string, from: number, to: number | 'draft') {
  const form = await getRecord(ctx, 'form_definition', id);
  const load = async (v: number | 'draft'): Promise<FormDefinition> => {
    if (v === 'draft') return form.draft as FormDefinition;
    const rows = await query<{ definition: FormDefinition }>(`select definition from o_form_version where agency_id = $1 and form_id = $2 and version = $3 and deleted_at is null`, [ctx.agency.id, id, v]);
    if (!rows[0]) throw notFound('Form version');
    return rows[0].definition;
  };
  return { from, to, diff: diffDefinitions(await load(from), await load(to)) };
}

interface PublishedForm { form: RecordRow; versionId: string; version: number; definition: FormDefinition }
export async function publishedForm(ctx: Ctx, formId: string, version?: number): Promise<PublishedForm> {
  const form = await getRecord(ctx, 'form_definition', formId, { system: true });
  const rows = await query<{ id: string; version: number; definition: FormDefinition }>(
    `select id, version, definition from o_form_version where agency_id = $1 and form_id = $2 and deleted_at is null and ${version ? 'version = $3' : '(effective_on is null or effective_on <= $3::date)'} order by version desc limit 1`,
    [ctx.agency.id, formId, version ?? todayOf(ctx)],
  );
  if (!rows[0]) throw badRequest(form.wording_pending ? 'This form cannot be used yet: its wording is not loaded. Record the license and load the wording first.' : 'This form is not published yet.');
  return { form, versionId: rows[0].id, version: rows[0].version, definition: rows[0].definition };
}

/** Works out show/hide, scores and alerts for a set of answers without saving anything (the builder's preview uses this). */
export async function previewForm(ctx: Ctx, id: string, answers: Answers, options: { useDraft?: boolean; memberId?: string; lang?: Lang } = {}) {
  const form = await getRecord(ctx, 'form_definition', id);
  const def = options.useDraft ? (form.draft as FormDefinition) : (await publishedForm(ctx, id)).definition;
  const facts = options.memberId ? (await formContext(ctx, options.memberId)).facts : { member: {} };
  return { evaluation: evaluateForm(def, answers, { ctx: facts, today: todayOf(ctx), lang: options.lang }) };
}

// ----- Responses -----
async function loadResponse(ctx: Ctx, id: string): Promise<{ response: RecordRow; def: FormDefinition; facts: Record<string, unknown> }> {
  const response = await getRecord(ctx, 'form_response', id, { audit: true });
  assertMaySee(ctx, response, 'form');
  // What the server works with and seals is what is on file; presentResponse hides it on the way out.
  const [kept] = await query<Record<string, unknown>>(`select scores, total_score, score_band, outcome, override, level_of_care, alerts, stop_reason, score_restricted from o_form_response where agency_id = $1 and id = $2`, [ctx.agency.id, id]);
  Object.assign(response, kept, kept?.total_score === null || kept?.total_score === undefined ? {} : { total_score: Number(kept.total_score) });
  delete response._masked;
  const rows = await query<{ definition: FormDefinition }>(`select definition from o_form_version where agency_id = $1 and id = $2`, [ctx.agency.id, response.form_version_id]);
  if (!rows[0]) throw notFound('Form version');
  const { facts } = await formContext(ctx, String(response.member_id), response.episode_id as string | null);
  return { response, def: rows[0].definition, facts };
}
/** The answers of a response that count: one given to a question that a later answer hid again is left out, as the form itself leaves it out of scores and warnings. */
export async function countedAnswers(ctx: Ctx, response: RecordRow): Promise<Answers> {
  const answers = (response.answers ?? {}) as Answers;
  const [version] = await query<{ definition: FormDefinition }>(`select definition from o_form_version where agency_id = $1 and id = $2`, [ctx.agency.id, response.form_version_id]);
  if (!version) return answers;
  const { facts } = await formContext(ctx, String(response.member_id), response.episode_id as string | null);
  const { visible } = evaluateForm(version.definition, answers, { ctx: facts, today: String(response.administered_on ?? todayOf(ctx)).slice(0, 10), lang: asLang(response.language) });
  return Object.fromEntries(Object.entries(answers).filter(([key]) => visible[key] !== false));
}
const evaluateResponse = (ctx: Ctx, def: FormDefinition, answers: Answers, facts: Record<string, unknown>, lang: unknown) =>
  evaluateForm(def, answers, { ctx: facts, today: todayOf(ctx), lang: asLang(lang) });

/** The sensitive questions whose answers this person may not read. While a form is in progress, a person goes on seeing what they typed themselves. */
function hiddenFields(ctx: Ctx, def: FormDefinition, response?: RecordRow): Set<string> {
  if (ctx.can('phi.sensitive') && !assistantScope()) return new Set();
  const by = response?.status === 'draft' && !assistantScope() ? (response.restricted_by as Record<string, string> | null) : null;
  return new Set(allFields(def).filter((f) => f.sensitive && by?.[f.key] !== ctx.user.id).map((f) => f.key));
}
function maskAnswers(hidden: Set<string>, answers: Answers): Answers {
  const out = { ...answers };
  for (const key of hidden) if (!isEmpty(out[key])) { out[key] = HIDDEN_ANSWER; delete out[otherKey(key)]; }
  return out;
}
/** A list, an export and the agency's API read responses through the engine: the warnings they carry are said there in the same neutral words. */
/** Marks the scored responses on file whose score counts a sensitive answer. A response already looked at is not looked at again. */
export async function markRestrictedScores(): Promise<number> {
  const agencies = await query<{ id: string }>(`select id from agency`);
  let found = 0;
  for (const a of agencies) await inAgency(a.id, () => openTags('inherit', async () => {
    const versions = await query<{ id: string; definition: FormDefinition }>(`select id, definition from o_form_version where agency_id = $1 and id in (select form_version_id from o_form_response where agency_id = $1 and total_score is not null and score_restricted is null)`, [a.id]);
    for (const v of versions) {
      const rows = await query<{ id: string; answers: Answers }>(`select id, answers from o_form_response where agency_id = $1 and form_version_id = $2 and total_score is not null and score_restricted is null`, [a.id, v.id]);
      for (const r of rows) {
        const restricted = scoreRestricted(v.definition, r.answers ?? {}); if (restricted) found += 1;
        await query(`update o_form_response set score_restricted = $3 where agency_id = $1 and id = $2`, [a.id, r.id, restricted]);
      }
    }
  }));
  return found;
}

/** Who reads answers marked sensitive, and so also what is worked out from them. */
export const readsAnswers = (ctx: Pick<Ctx, 'can'>) => ctx.can('phi.sensitive') && !assistantScope();
/** The fields of a response that say what its score said. */
const SCORE_FIELDS = ['total_score', 'score_band', 'outcome'] as const;
/** Takes the score, its range and what follows from them out of a response whose main score counts a hidden answer. */
function hideResult(row: RecordRow): void {
  const masked = new Set((row._masked as string[] | undefined) ?? []);
  for (const key of SCORE_FIELDS) if (row[key] !== null && row[key] !== undefined) { row[key] = 'Restricted'; masked.add(key); }
  if (row.override) row.override = null;
  if (row.level_of_care) row.level_of_care = null;
  row._masked = [...masked];
}
registerPresenter('form_response', async (ctx, rows) => {
  if (readsAnswers(ctx)) return;
  const told = rows.filter((r) => (Array.isArray(r.alerts) && r.alerts.length) || r.stop_reason || r.scores || r.score_restricted);
  if (!told.length) return;
  const versions = new Map((await query<{ id: string; definition: FormDefinition }>(`select id, definition from o_form_version where agency_id = $1 and id = any($2::uuid[])`, [ctx.agency.id, [...new Set(told.map((r) => String(r.form_version_id)))]])).map((v) => [v.id, v.definition]));
  for (const row of told) {
    const def = versions.get(String(row.form_version_id)); if (!def) continue; const lang = asLang(row.language);
    if (Array.isArray(row.alerts)) row.alerts = neutralAlerts(def, row.alerts as FormEvaluation['alerts'], lang);
    const stop = row.stop_reason ? def.stops?.find((s) => tr(s.message, lang) === row.stop_reason) : undefined;
    if (stop) row.stop_reason = neutralStop(def, { key: stop.key, severity: stop.severity ?? 'high', message: String(row.stop_reason) }, lang).message;
    if (row.scores) row.scores = hideScores(row.scores as FormEvaluation['scores'], madeFrom(def, sensitiveKeys(def)).scores);
    if (row.score_restricted === true) hideResult(row);
  }
});
/** The history of a response says of its scores and warnings no more than the response. A value that stands open on it today is told; any other one may have counted a restricted answer. */
registerChangeRule('form_response', async (ctx, entries) => {
  const RESULT = [...SCORE_FIELDS, 'override', 'level_of_care', 'scores', 'alerts', 'stop_reason'] as const; type Now = Record<(typeof RESULT)[number], unknown> & { id: string; score_restricted: boolean | null; form_version_id: string };
  const touched = entries.filter((e) => RESULT.some((k) => k in e.changes)); if (readsAnswers(ctx) || !touched.length) return entries.map(() => []);
  const now = new Map((await query<Now>(`select id, form_version_id, score_restricted, ${RESULT.join(', ')} from o_form_response where agency_id = $1 and id::text = any($2::text[])`, [ctx.agency.id, touched.map((e) => e.id)])).map((r) => [r.id, r]));
  const versions = new Map((await query<{ id: string; definition: FormDefinition }>(`select id, definition from o_form_version where agency_id = $1 and id = any($2::uuid[])`, [ctx.agency.id, [...new Set([...now.values()].map((r) => r.form_version_id).filter(Boolean))]])).map((v) => [v.id, v.definition]));
  return entries.map((e) => {
    const row = now.get(String(e.id)); const def = row && versions.get(row.form_version_id); const made = def && madeFrom(def, sensitiveKeys(def));
    if (def && !sensitiveKeys(def).size) return [];
    const main = !def || !made || (def.scoring?.[0] ? made.scores.has(def.scoring[0].key) : false);
    const open = (key: (typeof RESULT)[number]) => { const c = e.changes[key] as { from?: unknown; to?: unknown } | undefined; return row?.score_restricted === false && [c?.from, c?.to].every((v) => v === null || v === undefined || v === '' || String(v) === String(Number.isFinite(Number(row[key])) ? Number(row[key]) : row[key])); };
    return RESULT.filter((k) => k in e.changes && (['scores', 'alerts', 'stop_reason'].includes(k) ? true : main && !open(k)));
  });
});
function presentResponse(ctx: Ctx, response: RecordRow, def: FormDefinition, evaluation: FormEvaluation | null) {
  const { link_token_hash: _hash, restricted_by: _by, ...rest } = response;
  // Only what has an answer is hidden: a question still open is asked of everybody.
  const given = (response.answers ?? {}) as Answers;
  const asked = new Set([...hiddenFields(ctx, def, response)].filter((key) => !isEmpty(given[key]) || !isEmpty(evaluation?.values[key]))); const lang = asLang(response.language);
  // What is worked out from a hidden answer is hidden with it: calculated answers and the scores that count it.
  const made = madeFrom(def, asked); const hidden = made.fields;
  const shown: RecordRow = { ...(rest as RecordRow), answers: maskAnswers(hidden, (response.answers ?? {}) as Answers) };
  if (shown.scores) shown.scores = hideScores(shown.scores as FormEvaluation['scores'], made.scores);
  if (def.scoring?.[0] && made.scores.has(def.scoring[0].key)) hideResult(shown);
  // The answers carried from an earlier copy are answers too, and are hidden the same way.
  const carried = response.carried as { from: string; values: Answers } | null;
  if (carried) shown.carried = { ...carried, values: maskAnswers(hidden, carried.values) };
  // So are the copies of earlier answers. An answer that was taken back since is hidden there too, from whoever may not read the question.
  const closed = madeFrom(def, hiddenFields(ctx, def, response)).fields;
  if (Array.isArray(shown.history)) shown.history = (shown.history as Snapshot[]).map((h) => ({ ...h, answers: maskAnswers(closed, h.answers ?? {}) }));
  // Scores, warnings and what stops the form come from the real answers. The answers themselves do not leave with them.
  if (hidden.size && shown.alerts) shown.alerts = neutralAlerts(def, shown.alerts as FormEvaluation['alerts'], lang, hidden);
  const seen = evaluation && hidden.size ? {
    ...evaluation, values: maskAnswers(hidden, evaluation.values), scores: hideScores(evaluation.scores, made.scores), errors: evaluation.errors.filter((e) => !hidden.has(e.field.split('.')[0]!)), warnings: evaluation.warnings.filter((e) => !hidden.has(e.field.split('.')[0]!)),
    alerts: neutralAlerts(def, evaluation.alerts, lang, hidden), stop: evaluation.stop ? neutralStop(def, evaluation.stop, lang, hidden) : null,
  } : evaluation;
  if (seen?.stop && shown.stop_reason) shown.stop_reason = seen.stop.message;
  return {
    response: shown, definition: def, evaluation: seen, crisisProtocol: evaluation?.stop?.outcome === 'crisis' || evaluation?.alerts.some((a) => a.flag === 'suicide_risk' || a.severity === 'critical') ? settingsOf(ctx).crisisProtocol.trim() || null : null,
    watermark: response.practice_mode ? 'NOT FOR REFERRAL' : null,
  };
}

/** The product's own comprehensive assessment. Where a plan's form is the assessment, this one is not offered. */
const COMPREHENSIVE_KEYS = new Set(['ecm_comprehensive_assessment']);
export interface StartResponseInput { answerSource?: string | null; formId?: string; formKey?: string; memberId: string; episodeId?: string | null; language?: string; fillSource?: string; dueDate?: string | null; noteId?: string | null; priorResponseId?: string | null; sensitive?: boolean; /** The question of an open assessment that this screening was opened from. */ askedIn?: { id: string; field: string } }
/** The published form that may be started for this member: license, language and age are asked here, for a start now and for a form that goes along without a connection. */
export async function formToStart(ctx: Ctx, input: Pick<StartResponseInput, 'formId' | 'formKey' | 'episodeId' | 'memberId' | 'language'>) {
  const formRecord = input.formId ? await getRecord(ctx, 'form_definition', input.formId) : await getFormByKey(ctx, String(input.formKey ?? ''));
  if (formRecord.category === 'assessment' && COMPREHENSIVE_KEYS.has(String(formRecord.key))) {
    const { assessmentSource } = await import('../planforms/assessment.js');
    const where = await assessmentSource(ctx.agency.id, { episodeId: input.episodeId, memberId: input.memberId });
    // Where our own assessment is on, staff may start either one (planforms/assessment-choice.ts).
    // Assessed on the plan's form before the payer was switched to the agency's own: that one stays valid, and the next is the agency's.
    if (where.source === 'plan' && !where.choice && !where.carried) throw badRequest(`${where.planName} has its own assessment form, which serves as this member’s assessment. Open it from the member’s assessments so questions aren’t asked twice.`);
  }
  const published = await publishedForm(ctx, formRecord.id, COMPREHENSIVE_KEYS.has(String(formRecord.key)) ? await ownWork.formVersionToUse(ctx, formRecord.id) : undefined);
  if (formRecord.license_confirm_needed && !formRecord.license_confirmed_at) throw needs('Before this form is used with members, an administrator must confirm its license terms (Setup, Forms).', { to: `/setup/forms?license=${formRecord.id}`, label: 'Confirm license', may: 'forms.publish' });
  const def = published.definition;
  const language = input.language ?? 'en';
  if (!(def.languages as string[]).includes(language)) throw badRequest('This form isn’t available in that language.');
  const { facts, age } = await formContext(ctx, input.memberId, input.episodeId);
  const minAge = formRecord.min_age as number | null; const maxAge = formRecord.max_age as number | null;
  if (minAge !== null || maxAge !== null) {
    if (age === null) throw badRequest('The member’s age is not known. Record the date of birth before using this form.');
    if (minAge !== null && age < minAge) throw badRequest(`This form is for members age ${minAge} and older.`);
    if (maxAge !== null && age > maxAge) throw badRequest(`This form is for members age ${maxAge} and younger.`);
  }
  return { formRecord, published, def, language, facts, age };
}

export async function startResponse(ctx: Ctx, input: StartResponseInput) {
  assertCan(ctx, 'form_response.create'); await (await import('./note-corrections.js')).assertTraineeSupervised(ctx); refusePastDue(ctx, input.dueDate, 'dueDate');
  const { formRecord, published, def, language, facts } = await formToStart(ctx, input);
  const settings = settingsOf(ctx);
  const practiceSetting = def.settings?.practiceModeSetting as keyof typeof settings | undefined;
  // The state's transition tool starts from a clinician's recorded decision, and from nothing else.
  const decision = def.key === toc.TOOL_KEY ? await toc.openDecision(ctx, input.memberId) : null;
  if (def.key === toc.TOOL_KEY && !decision) throw needs('Record the clinician’s decision to transition or add services first, on the member’s assessments.', { to: `/o/member/${input.memberId}?tab=chart-assessments`, label: 'Open assessments' });
  // The plan's own answer on who may run the state's screening tools comes before the agency's general setting (PROG-074).
  const designated = practiceSetting === 'screeningDesignated' ? await ruleFor(query, ctx.agency.id, facts.episode as Record<string, unknown>, 'mh_screening_designated', todayOf(ctx)) : null;
  // Where a plan's rule decides, the agency's own setting does not: without the plan's designation the tool is not offered for a real member.
  const [program] = practiceSetting === 'screeningDesignated' && (facts.episode as Record<string, unknown>).program_id ? await query<{ type: string }>(`select type from o_program where id = $1 and agency_id = $2`, [(facts.episode as Record<string, unknown>).program_id, ctx.agency.id]) : [];
  const planDecides = Boolean(program && rulesForType(program.type).some((x) => x.key === 'mh_screening_designated')); const mayScreen = designated?.value === 'yes' && designated.confirmed === true;
  if (planDecides && !mayScreen && !isFictionalOnly(ctx.agency)) throw conflict('The health plan has not designated your agency’s staff to use this tool. When it does, an administrator records it on the program’s Rules tab.');
  const rules = rulesOf(formRecord);
  const closed = input.priorResponseId ? null : await closedReason(ctx.agency.id, formRecord.id, rules, input.memberId, todayOf(ctx));
  if (closed) throw conflict(closed);
  const answers = decision ? await toc.startingAnswers(ctx, decision) : resolvePrefill(def, facts, todayOf(ctx));
  // Our own assessment starts from what is on file, each answer with its source, to be confirmed with the member.
  const interview = ownWork.isInterview(def); const [again] = interview ? await query(`select 1 from o_form_response where agency_id = $1 and form_id = $2 and member_id = $3 and deleted_at is null and status <> 'draft' limit 1`, [ctx.agency.id, formRecord.id, input.memberId]) : [];
  const known = interview ? await ownWork.knownAnswers(ctx, input.memberId, input.episodeId ?? null, facts, Boolean(again || input.priorResponseId)) : null; if (known) Object.assign(answers, known.answers);
  const carried: Carried | null = known ? { from: 'what is on file', values: known.confirm, sources: known.sources } : rules.carryForward && !input.priorResponseId ? await carryForward(ctx, def, formRecord.id, input.memberId, answers) : null;
  await serverValues(ctx, def, formRecord.id, answers);
  const response = await createRecord(ctx, 'form_response', sys({
    form_id: formRecord.id, form_version_id: published.versionId, version: published.version, form_key: def.key, form_name: tr(def.title), category: formRecord.category,
    member_id: input.memberId, episode_id: input.episodeId ?? (decision?.episode_id as string | null | undefined) ?? null, program_id: (facts.episode as Record<string, unknown>).program_id ?? null, language, fill_source: input.fillSource ?? 'staff', answer_source: input.answerSource ?? null, carried,
    due_date: input.dueDate ?? null, answers, note_id: input.noteId ?? null, prior_response_id: input.priorResponseId ?? null, is_reassessment: Boolean(input.priorResponseId),
    practice_mode: practiceSetting ? !(planDecides ? mayScreen : settings[practiceSetting] === true) : false, sensitive: input.sensitive ?? false, status: 'draft', history: [], ...(def.settings?.clinicianSigns ? { clinician_signs: true } : {}), ...(input.askedIn ? { asked_in_id: input.askedIn.id, asked_in_field: input.askedIn.field } : {}),
  }), { system: true });
  if (decision) await toc.started(ctx, decision, response);
  return presentResponse(ctx, response, def, evaluateResponse(ctx, def, answers, facts, language));
}

/** Numbers and IDs the server gives, once. */
async function serverValues(ctx: Ctx, def: FormDefinition, formId: string, answers: Answers) {
  for (const field of allFields(def)) {
    if (field.type === 'unique_id') answers[field.key] = randomBytes(5).toString('hex').toUpperCase();
    if (field.type === 'sequence') { const [n] = await query<{ n: number }>(`select count(*)::int + 1 as n from o_form_response where agency_id = $1 and form_id = $2`, [ctx.agency.id, formId]); answers[field.key] = n!.n; }
  }
}
/** The member's last completed copy of this form, put into the questions that are still empty, so that only what changed needs typing. */
async function carryForward(ctx: Ctx, def: FormDefinition, formId: string, memberId: string, answers: Answers): Promise<{ from: string; values: Answers } | null> {
  const [last] = await query<{ number: string; answers: Answers }>(`select number, answers from o_form_response where agency_id = $1 and form_id = $2 and member_id = $3 and deleted_at is null and status <> 'draft' order by completed_at desc nulls last limit 1`, [ctx.agency.id, formId, memberId]);
  if (!last) return null;
  const values: Answers = {};
  for (const field of allFields(def)) if (!isSignature(field) && !['file', 'terms', 'hidden', 'unique_id', 'sequence', 'timestamp'].includes(field.type) && !(field.key in answers) && last.answers?.[field.key] !== undefined) {
    values[field.key] = answers[field.key] = last.answers[field.key];
    // The words of an "Other" answer belong to it.
    const words = last.answers[otherKey(field.key)];
    if (words !== undefined) answers[otherKey(field.key)] = words;
  }
  return { from: last.number, values };
}
/** A carried answer stays marked until a person changes it or confirms it. */
function stillCarried(response: RecordRow, next: Answers, confirmed: string[] = []): { carried?: Carried | null } {
  const carried = response.carried as Carried | null;
  if (!carried) return {};
  const values = Object.fromEntries(Object.entries(carried.values).filter(([k, v]) => !confirmed.includes(k) && JSON.stringify(next[k] ?? null) === JSON.stringify(v)));
  // What the member confirmed stays noted when staff work on the form afterwards.
  return { carried: Object.keys(values).length || carried.confirmed || carried.sources ? { ...carried, values } : null };
}
/** Signatures and server-given values are never typed: what a save sends for them is ignored. */
export function keepGiven(def: FormDefinition, current: Answers, next: Answers): Answers {
  const out = { ...next };
  for (const field of allFields(def)) if (isSignature(field) || ['unique_id', 'sequence', 'timestamp', 'hidden'].includes(field.type)) { if (current[field.key] === undefined) delete out[field.key]; else out[field.key] = current[field.key]; }
  // Formatted text is kept as the few parts it may have, whatever was sent.
  for (const field of allFields(def)) if (field.type === 'rich_text' && out[field.key] !== undefined) { const clean = cleanRich(out[field.key]); if (clean) out[field.key] = clean; else delete out[field.key]; }
  return out;
}
/** What is stored once a form is sent in: an answer to a question a rule hid is dropped unless the form keeps it, and the time is stamped. */
export function finalAnswers(def: FormDefinition, answers: Answers, evaluation: FormEvaluation): Answers {
  const fields = new Map(allFields(def).map((f) => [f.key, f]));
  const kept = def.settings?.keepHidden ? { ...answers } : Object.fromEntries(Object.entries(answers).filter(([k]) => { const f = fields.get(k.split('__')[0]!); return !f || evaluation.visible[f.key] || f.hidden || f.type === 'hidden'; }));
  for (const [k, f] of fields) { if (f.type === 'timestamp') kept[k] = now().toISOString(); if (f.valueIf && evaluation.readOnly[k] && evaluation.values[k] !== undefined) kept[k] = evaluation.values[k]; }
  return kept;
}

export async function getResponse(ctx: Ctx, id: string) {
  const { response, def, facts } = await loadResponse(ctx, id);
  // Whether staff may still correct it: its form's setting, asked here so that the screen offers only what will be accepted.
  const correctable = response.status === 'completed' && !response.signature_request_id && Boolean(rulesOf(await getRecord(ctx, 'form_definition', String(response.form_id), { system: true })).editAfterSubmit);
  if (response.status === 'draft' && ownWork.isInterview(def)) response.answers = await ownWork.withTools(ctx.agency.id, def, (response.answers ?? {}) as Answers);
  const shown = { ...response, answers: await hideLookups(ctx, def, (response.answers ?? {}) as Answers) };
  // The follow-up that a flagged answer asked for: the page leads to it, so a warning is never without its next step.
  const evaluation = evaluateResponse(ctx, def, (response.answers ?? {}) as Answers, facts, response.language);
  const keys = [...evaluation.alerts.filter((a) => a.task).map((a) => a.key), ...(evaluation.stop?.task ? [`stop_${evaluation.stop.key}`] : [])].map((k) => `form_response:${String(response.id)}:${k}`);
  // A safety task's key ends with who holds it.
  const asked = keys.length && ctx.can('task.view') ? (await query<{ id: string }>(`select id from o_task where agency_id = $1 and (source_key = any($2::text[]) or regexp_replace(source_key, ':[^:]*$', '') = any($2::text[])) and deleted_at is null`, [ctx.agency.id, keys])).map((t) => t.id) : [];
  const followUps = asked.length ? (await listRecords(ctx, 'task', { filters: [{ field: 'id', op: 'in', value: asked }], pageSize: 10 })).records.map((t) => ({ id: String(t.id), subject: String(t.subject ?? ''), status: String(t.status ?? ''), assignee_id: (t.assignee_id as string | null) ?? null })) : [];
  const tier = def.contactTiers ? await ownWork.tierFor(ctx, response.episode_id as string | null, def, evaluation, facts) : null;
  const clinician = response.clinician_signs === true && response.review_status === 'pending' ? await ownWork.clinicianAsked(ctx, id) : null;
  return { ...presentResponse(ctx, shown, def, evaluation), correctable, followUps, ...(clinician ? { clinician } : {}), ...(tier ? { tier: { suggested: tier.tier, reasons: tier.reasons, open: tier.open, set: tier.set } } : {}) };
}

/** The answers of a form that this person may read, for the search in a chart: a sensitive answer they may not see is left out, not masked. */
export async function readableAnswers(ctx: Ctx, def: FormDefinition, answers: Answers): Promise<Answers> {
  const closed = madeFrom(def, sensitiveKeys(def)).fields;
  const open = readsAnswers(ctx) ? answers : Object.fromEntries(Object.entries(answers).filter(([key]) => !closed.has(key)));
  return hideLookups(ctx, def, open);
}

type Snapshot = { at: string; by: string; by_name: string; answers: Answers };
/** Saves answers on a draft (autosave). A copy is kept in the version history every few minutes. */
export async function saveResponse(ctx: Ctx, id: string, answers: Answers, options: { merge?: boolean; version?: string; answerSource?: string | null; confirmed?: string[] } = {}) {
  assertCan(ctx, 'form_response.edit');
  const { response, def, facts } = await loadResponse(ctx, id);
  if (response.status !== 'draft') throw badRequest('This form is completed and locked. Add an amendment instead of changing it.');
  const current = (response.answers ?? {}) as Answers;
  const next = await checkLookups(ctx, def, current, keepGiven(def, current, keepHidden(ctx, def, current, options.merge ? { ...current, ...answers } : answers)));
  if (def.key === toc.TOOL_KEY) toc.checkAnswers(current, next, ((facts.member as Record<string, unknown>).cin as string | null) ?? null);
  if (assistantScope()) await refuseSummaries(ctx.agency.id, response.member_id, allFields(def).filter((f) => ownWords(f.key, tr(f.label, 'en')) && JSON.stringify(next[f.key] ?? null) !== JSON.stringify(current[f.key] ?? null)).map((f) => ({ label: tr(f.label, 'en'), text: next[f.key] })));
  const history = ((response.history ?? []) as Snapshot[]).slice(-49);
  const last = history.at(-1);
  const minutes = settingsOf(ctx).draftVersionMinutes;
  if (JSON.stringify(current) !== JSON.stringify(next) && Object.keys(current).length && (!last || now().getTime() - Date.parse(last.at) >= minutes * 60_000)) {
    history.push({ at: now().toISOString(), by: ctx.user.id, by_name: ctx.user.name, answers: current });
  }
  // An answer about self-harm shows in the list of responses and on the chart while the form is still in progress: a supervisor who looks there must see it.
  const evaluation = evaluateResponse(ctx, def, next, facts, response.language);
  const risk = evaluation.alerts.filter(atOnceAlert);
  const riskNow = { alerts: risk.map((a) => ({ key: a.key, severity: a.severity, message: a.message, flag: a.flag })), flags: [...new Set(risk.map((a) => a.flag).filter((f): f is string => Boolean(f)))] };
  // Who typed each sensitive answer: that person goes on seeing it until the form is completed.
  const typed = allFields(def).filter((f) => f.sensitive && !isEmpty(next[f.key]) && JSON.stringify(next[f.key]) !== JSON.stringify(current[f.key] ?? null));
  const restrictedBy = typed.length ? { restricted_by: { ...(response.restricted_by as Record<string, string> | null), ...Object.fromEntries(typed.map((f) => [f.key, ctx.user.id])) } } : {};
  const saved = await updateRecord(ctx, 'form_response', id, sys({ answers: next, history, ...riskNow, ...restrictedBy, ...givenOn(ctx, def, next), ...stillCarried(response, next, options.confirmed), ...(options.answerSource ? { answer_source: options.answerSource } : {}) }), { system: true, version: options.version });
  await raiseFollowUps(ctx, saved, evaluation, ctx.user.id, true);
  if (ownWork.isInterview(def)) await ownWork.medicinesLater(ctx, saved, current, next);
  return presentResponse(ctx, { ...saved, answers: await hideLookups(ctx, def, next) }, def, evaluation);
}
/** A form that asks for the day of the assessment was given on that day, not on the day it was typed or signed. */
const givenOn = (ctx: Ctx, def: FormDefinition, answers: Answers): { administered_on?: string } => { const f = allFields(def).find((x) => ['assessment_date', 'visit_date'].includes(x.key) && x.type === 'date'); const d = f ? toDay(answers[f.key]) : null; return d && d <= todayOf(ctx) ? { administered_on: d } : {}; };
/** People who cannot see sensitive answers send back masked text; their copy must not overwrite the real answers. */
function keepHidden(ctx: Ctx, def: FormDefinition, current: Answers, next: Answers): Answers {
  const out = { ...next }; const may = ctx.can('phi.sensitive');
  for (const field of allFields(def)) if (field.sensitive && current[field.key] !== undefined && (isHidden(out[field.key]) || (!may && out[field.key] === undefined))) out[field.key] = current[field.key];
  return out;
}

/** Whether the score of a response is made from sensitive answers, so that only who may read those reads it. */
export const scoreRestricted = (def: FormDefinition, answers: Answers): boolean => Boolean(def.scoring?.[0]) && madeFrom(def, answeredAmong(sensitiveKeys(def), answers)).scores.has(def.scoring![0]!.key);
function resultFields(def: FormDefinition, evaluation: FormEvaluation) {
  const main = def.scoring?.[0] ? evaluation.scores[def.scoring[0].key] : undefined;
  return {
    score_restricted: scoreRestricted(def, evaluation.values),
    scores: evaluation.scores, alerts: evaluation.alerts.map((a) => ({ key: a.key, severity: a.severity, message: a.message, flag: a.flag })),
    flags: [...new Set(evaluation.alerts.map((a) => a.flag).filter((f): f is string => Boolean(f)))],
    total_score: main?.value ?? null, score_band: main?.band ?? null, outcome: evaluation.stop?.outcome ?? main?.result ?? null, stop_reason: evaluation.stop?.message ?? null,
  };
}

/** What does not wait for the form to be completed: self-harm, a critical answer, and what a form names as about safety. */
const atOnceAlert = (a: { flag: string | null; severity: string; standing?: true }) => a.flag === 'suicide_risk' || a.severity === 'critical' || a.standing === true;
/** A flagged answer by the tool's own rules: one its rule sends to the supervisor, or rates high or critical. */
const flagged = (severity: string, notifySupervisor?: boolean) => Boolean(notifySupervisor) || severity === 'high' || severity === 'critical';
/** The first active person with the role the agency named for a tool: on the case team when one of them has it, else the longest on staff. */
async function inRole(ctx: Ctx, roleKey: string, episodeId: string | null): Promise<string | null> {
  const [row] = await query<{ user_id: string }>(
    `select m.user_id from staff_account m join role r on r.id = m.role_id left join o_episode e on e.id = $3 and e.agency_id = m.agency_id
      where m.agency_id = $1 and m.status = 'active' and $2 = any(held_role_keys(m.agency_id, m.user_id))
      order by (m.user_id = e.care_manager_id or m.user_id = e.supervisor_id) desc nulls last, m.created_at limit 1`, [ctx.agency.id, roleKey, episodeId]);
  return row?.user_id ?? null;
}

/** The task to check a form that a member sent in. */
async function askToCheck(row: { id: string; agency_id: string; created_by: string | null; number: string; member_id: string; episode_id: string | null }, at: Date, today: string, urgent: boolean, who: string): Promise<void> {
  await query(
    `insert into o_task (agency_id, owner_id, created_at, created_by, updated_at, updated_by, subject, type, status, priority, due_date, assignee_id, member_id, episode_id, description, source, source_key)
     values ($1,$2,$3,$2,$3,$2,$4,'review','open',$5,$6::date,$2,$7,$8,$9,'Member form',$10)`,
    [row.agency_id, row.created_by, at, urgent ? `Urgent: review the form the member sent in (${row.number})` : `Review the form the member submitted (${row.number})`, urgent ? 'urgent' : 'normal', today, row.member_id, row.episode_id,
      `${who}. Check the answers, then choose what is saved to their record.`, `form_response:${row.id}:verify`],
  );
}
/** A safety task about this member was closed: a form of theirs that it carried, and that nobody checked yet, now gets its own task. */
export async function reviewAfterSafety(agencyId: string, memberId: string): Promise<void> {
  const rows = await query<{ id: string; agency_id: string; created_by: string | null; number: string; member_id: string; episode_id: string | null }>(
    `select r.id, r.agency_id, r.created_by, r.number, r.member_id, r.episode_id from o_form_response r where r.agency_id = $1 and r.member_id = $2 and r.deleted_at is null and r.status = 'completed' and r.fill_source = 'member' and r.verified is not true
        and not exists (select 1 from o_task t where t.agency_id = r.agency_id and t.source_key = 'form_response:' || r.id || ':verify' and t.deleted_at is null)`, [agencyId, memberId]);
  if (!rows.length) return; const [agency] = await query<{ timezone: string }>(`select timezone from agency where id = $1`, [agencyId]); const at = now();
  for (const row of rows) await askToCheck(row, at, dayIn(agency?.timezone, at), false, 'The member or a helper completed this form');
}

/** The follow-up tasks and supervisor notice a form's rules ask for. Raised once, when the answers arrive. */
export async function raiseFollowUps(ctx: Ctx, response: RecordRow, evaluation: FormEvaluation, authorId: string, onlyCrisis = false) {
  // An answer about self-harm, or a stop for a crisis, does not wait for the form to be completed: the worker may stop half way,
  // and then nobody would be asked to follow up. Its task is made when the answer is saved; the task's key keeps it to one.
  if (onlyCrisis) evaluation = { ...evaluation, alerts: evaluation.alerts.filter(atOnceAlert), stop: evaluation.stop?.outcome === 'crisis' ? evaluation.stop : null } as FormEvaluation;
  if (onlyCrisis && !evaluation.alerts.some((a) => a.task) && !evaluation.stop?.task) return [];
  const practice = response.practice_mode === true;
  const episodeId = response.episode_id as string | null;
  const items = [
    ...evaluation.alerts.filter((a) => a.task).map((a) => ({ key: a.key, task: a.task!, severity: a.severity, urgent: flagged(a.severity, a.notifySupervisor), restricted: a.restricted })),
    ...(evaluation.stop?.task ? [{ key: `stop_${evaluation.stop.key}`, task: evaluation.stop.task, severity: evaluation.stop.severity, urgent: flagged(evaluation.stop.severity ?? 'none'), restricted: evaluation.stop.restricted }] : []),
  ];
  const tasks: RecordRow[] = []; const fresh: typeof items = [];
  if (!practice && !onlyCrisis) await needsFrom(ctx, response, evaluation.alerts);
  const role = settingsOf(ctx).flagTaskRoles[String(response.form_key)];
  const named = role ? await inRole(ctx, role, episodeId) : null;
  for (const item of items) {
    // In practice mode no referral task is created. Safety follow-ups are still raised: a person said something that needs a response.
    if (practice && item.severity !== 'critical') continue;
    // Asked for once: a task made when the answer was saved is not made again at each later save or when the form is completed.
    const key = `form_response:${String(response.id)}:${item.key}`;
    const [had] = await query<{ id: string }>(`select id from o_task where agency_id = $1 and (source_key = $2 or starts_with(source_key, $2 || ':')) and deleted_at is null limit 1`, [ctx.agency.id, key]);
    if (had) continue;
    const assignee = item.urgent && named ? named : await taskAssignee(ctx, item.task.assignTo, authorId, episodeId);
    // About somebody's safety: the crisis module's task, with its mark, its place on Home and its word on what was done.
    const danger = dangerAnswer(evaluation.alerts.find((a) => a.key === item.key)?.flag, item.severity, item.urgent) || (item.key.startsWith('stop_') && evaluation.stop?.outcome === 'crisis');
    const subject = item.restricted ? (item.severity === 'critical' || item.severity === 'high' ? 'Follow up today on a safety concern in a restricted answer' : 'Follow up on a restricted answer') : tr(item.task.subject);
    // One safety task for a person about a member: the alarm they already hold takes this follow-up with it.
    // It counts as new, for the notice to the supervisor, only when it was put there now: a later save finds it standing.
    const joined = danger && assignee ? await joinSafety(ctx.agency.id, String(response.member_id), assignee, String(response.id), ['To do', subject], true) : null;
    if (joined) { if (joined === 'added') fresh.push(item); continue; }
    fresh.push(item);
    const made = await createTask(ctx, {
      // A task is read by whoever sees the list, so its subject never says what a sensitive answer was.
      subject: danger && !item.restricted ? 'Follow up now on a safety answer' : subject, priority: item.urgent ? 'urgent' : item.task.priority ?? 'high', type: item.task.type ?? 'follow_up', assignee_id: assignee, member_id: String(response.member_id), episode_id: episodeId,
      due_date: item.task.dueInHours ? addDays(todayOf(ctx), Math.floor(item.task.dueInHours / 24)) : todayOf(ctx),
      lines: [danger && !item.restricted ? ['Why', tr(item.task.subject)] : null, ['From', `${String(response.form_name)} (${String(response.number)})`], { open: 'Open form', to: `/forms/responses/${String(response.id)}` }],
      // The last part of a safety task's key is its holder, as the crisis module reads it.
      source: danger ? CRISIS : 'Form result', source_key: danger ? `${key}:${assignee ?? ''}` : key,
    });
    tasks.push(made);
    if (danger) await tellTeam(ctx.agency.id, [{ id: made.id, assignee_id: assignee }], undefined, 'Act now: a safety answer needs follow-up');
  }
  if (fresh.some((i) => i.urgent && (!practice || i.severity === 'critical'))) {
    await notify(ctx, await supervisorOf(ctx, authorId, episodeId), onlyCrisis ? 'A form needs your attention' : 'A completed form needs your attention', 'A screening or assessment raised a flag. Open your work list to see it.', '/forms/responses');
  }
  return tasks;
}

async function applyWriteback(ctx: Ctx, response: RecordRow, def: FormDefinition, evaluation: FormEvaluation, verified: boolean, only?: string[]) {
  if (!def.writeback?.length) return [];
  const member = await getRecord(ctx, 'member', String(response.member_id), { system: true });
  const episode = response.episode_id ? await getRecord(ctx, 'episode', String(response.episode_id), { system: true }) : {};
  const plan = planWriteback(def, evaluation.values, { member, episode }, verified);
  const patches: Record<string, Record<string, unknown>> = {};
  for (const change of plan) {
    const accepted = only ? only.includes(change.field) : change.apply;
    if (!accepted || !verified) { change.apply = false; continue; }
    if (!['member', 'episode'].includes(change.object)) { change.apply = false; change.reason = 'This kind of record cannot be updated from a form.'; continue; }
    change.apply = true; change.reason = 'Saved to the record.';
    (patches[change.object] ??= {})[change.property] = change.value;
  }
  // Saved with the person's own permissions: a form never gives someone the power to change a record they could not edit.
  if (patches.member) await updateRecord(ctx, 'member', member.id, patches.member, { reason: `From ${response.form_name} ${response.number}` });
  if (patches.episode && response.episode_id) await updateRecord(ctx, 'episode', String(response.episode_id), patches.episode, { reason: `From ${response.form_name} ${response.number}` });
  return plan;
}

function assertComplete(evaluation: FormEvaluation) {
  if (evaluation.complete) return;
  const error = new HttpError(400, 'invalid_input', evaluation.errors.length === 1 ? evaluation.errors[0]!.message : `Some answers need attention: ${evaluation.errors.slice(0, 8).map((e) => e.message).join(' ')}`);
  (error as HttpError & { fields?: unknown }).fields = evaluation.errors.map((e) => ({ path: e.field, message: e.message }));
  throw error;
}

/** An assessment that staff fill in leaves no question open without a word: the ones the form insists on are answered, every other one was declined or not asked, with the reason. */
function unansweredOf(response: RecordRow, def: FormDefinition, evaluation: FormEvaluation, given: Unanswered[]): Unanswered[] | null {
  if (response.category !== 'assessment' || response.fill_source === 'member') return null;
  const open = openQuestions(def, evaluation); const said = new Map(given.map((u) => [u.field, u])); const silent = open.filter((q) => !said.has(q.field)); const named = (q: OpenQuestion) => (open.filter((x) => x.label === q.label).length > 1 && q.section ? `${q.section}, ${q.label}` : q.label);
  if (silent.length) { const e = badRequest(`${silent.length === 1 ? 'One question has' : `${count(silent.length, 'question')} have`} no answer: ${silent.slice(0, 5).map(named).join('; ')}${silent.length > 5 ? ' and more' : ''}. Answer ${silent.length === 1 ? 'it' : 'them'}, or record that the member declined or was not asked.`); (e as HttpError & { fields?: unknown }).fields = silent.map((q) => ({ path: q.field, message: 'No answer.' })); throw e; }
  const list = open.map((q) => ({ field: q.field, state: said.get(q.field)!.state, reason: said.get(q.field)!.reason?.trim() || null })); if (list.some((u) => u.state === 'not_asked' && !u.reason)) throw badRequest('Give the reason why questions were not asked.');
  return list;
}

/** The program's own schedule for this form. Without a template, the agency's reminder applies to assessments, never to Enhanced Care Management. */
async function reassessMonths(ctx: Ctx, response: RecordRow, general: number | null): Promise<number | null> {
  const [program] = response.program_id ? await query<{ type: string | null }>(`select type from o_program where agency_id = $1 and id = $2`, [ctx.agency.id, response.program_id]) : [];
  const [template] = response.program_id ? await query<{ reassess_months: number | string | null }>(`select reassess_months from o_assessment_template where agency_id = $1 and program_id = $2 and form_id = $3 and active and deleted_at is null limit 1`, [ctx.agency.id, response.program_id, response.form_id]) : [];
  if (template) return template.reassess_months ? Number(template.reassess_months) : null;
  return response.category === 'assessment' && !isEcmType(program?.type) ? general : null;
}

export async function completeResponse(ctx: Ctx, id: string, answers?: Answers, unanswered: Unanswered[] = []) {
  assertCan(ctx, 'form_response.edit');
  if (answers) await saveResponse(ctx, id, answers);
  const { response, def, facts } = await loadResponse(ctx, id);
  if (response.status !== 'draft') throw badRequest('This form is already completed.');
  const evaluation = evaluateResponse(ctx, def, (response.answers ?? {}) as Answers, facts, response.language);
  assertComplete(evaluation);
  if (String(response.form_key).startsWith('dhcs_8765_') && (!response.answer_source || response.answer_source === 'paper') && response.fill_source !== 'member') throw badRequest('Select how the answers were collected: in person, phone, or video.');
  const open = unansweredOf(response, def, evaluation, unanswered);
  await refuseRepeats(ctx.agency.id, response.form_id, id, def, evaluation.values);
  response.answers = { ...((response.answers ?? {}) as Answers), ...(await ownWork.settleTier(ctx, response, def, evaluation, facts)), ...(await ownWork.medicinesCopy(ctx, response, def, evaluation)) };
  const final = finalAnswers(def, (response.answers ?? {}) as Answers, evaluation);
  const at = now().toISOString();
  const verified = response.fill_source !== 'member';
  // What a trainee wrote reaches the member's record when the supervisor approves it. An answer that raises an alarm still opens its task at once.
  const writeback = isTrainee(ctx) ? null : await applyWriteback(ctx, response, def, evaluation, verified);
  const settings = settingsOf(ctx);
  // The plan's own interval first, else the agency's reminder.
  const [caseOf] = response.category === 'assessment' && response.episode_id ? await query<{ program_id: string; payer_id: string | null }>(`select program_id, payer_id from o_episode where id = $1 and agency_id = $2`, [response.episode_id, ctx.agency.id]) : [];
  const months = (caseOf ? ruleNumber(await ruleFor(query, ctx.agency.id, caseOf, 'reassess_months', todayOf(ctx))) : null) ?? (['assessment', 'instrument'].includes(String(response.category)) ? await reassessMonths(ctx, response, settings.reassessmentMonths) : null);
  const next_due = months && !response.next_due ? addMonths(toDay(response.administered_on) ?? todayOf(ctx), months) : undefined;
  // Beside the plan's interval the agency reminds itself once a year; the state sets no timeframe (PROG-206).
  const yearly = caseOf ? ruleNumber(await ruleFor(query, ctx.agency.id, caseOf, 'annual_review_months', todayOf(ctx))) : null;
  if (yearly) { const key = `episode:${String(response.episode_id)}:annual`; await closeTask(ctx, key); await createTask(ctx, { subject: 'Complete the annual reassessment (agency policy)', assignee_id: await careManagerOf(ctx, response.episode_id as string), due_date: addMonths(toDay(response.administered_on) ?? todayOf(ctx), yearly), member_id: String(response.member_id), episode_id: String(response.episode_id), source: 'Case', source_key: key }); }
  const saved = await sysUpdate(ctx, 'form_response', id, {
    level_of_care: recommendedLevel(def.settings?.levelOfCare === true, resultFields(def, evaluation).score_band, resultFields(def, evaluation).outcome), ...resultFields(def, evaluation), answers: final, status: 'completed', completed_at: at, completed_by: ctx.user.id, verified, verified_by: verified ? ctx.user.id : null, verified_at: verified ? at : null,
    writeback, ...(open ? { unanswered: open.length ? open : null } : {}), ...(next_due ? { next_due } : {}),
  });
  const tasks = await raiseFollowUps(ctx, saved, evaluation, ctx.user.id);
  if (verified) await ownWork.joinCareTeam(ctx, saved, def, evaluation);
  await ownWork.toolDone(ctx, saved);
  if (verified && ownWork.isInterview(def) && !isTrainee(ctx)) await ownWork.medicinesReviewed(ctx, saved, evaluation);
  const after = await (await import('../forms/after.js')).afterComplete(ctx, saved, def, evaluation);
  return { ...presentResponse(ctx, after, def, evaluation), tasks, needsSignature: Boolean(def.settings?.requireSignature) };
}

/** Staff check answers a member sent through a link, then choose which ones are saved to the member's record. */
export async function verifyResponse(ctx: Ctx, id: string, acceptFields: string[]) {
  assertCan(ctx, 'form_response.edit');
  const { response, def, facts } = await loadResponse(ctx, id);
  if (response.status === 'draft') throw badRequest('This form is not completed yet.');
  const earlier = (response.writeback ?? []) as Array<{ field: string; mode: string; apply: boolean; decided?: boolean }>;
  if (response.verified && !earlier.some((c) => c.mode === 'review' && !c.apply && !c.decided)) throw badRequest('These answers were already checked.');
  const evaluation = evaluateResponse(ctx, def, (response.answers ?? {}) as Answers, facts, response.language);
  const at = now().toISOString();
  const writeback = (await applyWriteback(ctx, response, def, evaluation, true, acceptFields)).map((c) => ({ ...c, decided: true }));
  const saved = await sysUpdate(ctx, 'form_response', id, { verified: true, verified_by: ctx.user.id, verified_at: at, writeback });
  // A member's form raised its follow-ups when they sent it: checking their answers raises nothing again.
  const tasks: RecordRow[] = [];
  if (!response.verified) await closeTask(ctx, `form_response:${id}:verify`);
  return { ...presentResponse(ctx, saved, def, evaluation), tasks };
}

const responseHash = (response: RecordRow) => hashOf({ form_key: response.form_key, version: response.version, member_id: response.member_id, answers: response.answers, scores: response.scores, outcome: response.outcome, ...(response.unanswered ? { unanswered: response.unanswered } : {}) });

export async function signResponse(ctx: Ctx, id: string) {
  assertCan(ctx, 'notes.sign');
  const { response, def, facts } = await loadResponse(ctx, id);
  if (response.status === 'draft') throw badRequest('Complete the form before signing it.');
  if (response.status !== 'completed') throw badRequest('This form is already signed.');
  if (!response.verified) throw badRequest('A staff member must check the member’s answers before the form is signed.');
  const signer = signerOf(ctx);
  const saved = await sysUpdate(ctx, 'form_response', id, { status: 'signed', signed_at: now().toISOString(), signed_by: signer.id, signer_name: signer.name, signer_credentials: signer.credentials, content_hash: responseHash(response) });
  await logEvent(ctx, 'form_response', saved, 'sign', `Signed by ${signer.name}${signer.credentials ? `, ${signer.credentials}` : ''}`);
  return presentResponse(ctx, saved, def, evaluateResponse(ctx, def, (saved.answers ?? {}) as Answers, facts, saved.language));
}

export async function amendResponse(ctx: Ctx, id: string, input: { reason: string; text: string }) {
  assertCan(ctx, 'notes.amend_signed');
  const { response, def, facts } = await loadResponse(ctx, id);
  if (!['completed', 'signed', 'amended'].includes(String(response.status))) throw badRequest('Only a completed form can be amended. Edit the draft instead.');
  if (input.reason.trim().length < 3) throw badRequest('Give the reason for the amendment.');
  if (!input.text.trim()) throw badRequest('Write the amendment.');
  const signer = signerOf(ctx);
  const existing = (response.amendments ?? []) as Amendment[];
  const entry = { id: randomBytes(8).toString('hex'), kind: 'amendment' as const, at: now().toISOString(), by: signer.id, by_name: signer.name, credentials: signer.credentials, reason: input.reason.trim(), text: input.text.trim() };
  const amendments = [...existing, { ...entry, hash: hashOf({ ...entry, previous: existing.at(-1)?.hash ?? response.content_hash ?? null }) }];
  const saved = await sysUpdate(ctx, 'form_response', id, { amendments, status: response.status === 'completed' ? 'completed' : 'amended' }, input.reason);
  return presentResponse(ctx, saved, def, evaluateResponse(ctx, def, (saved.answers ?? {}) as Answers, facts, saved.language));
}

/** Checks that a signed form still matches what was signed. */
export async function verifyResponseSignature(ctx: Ctx, id: string) {
  const { response } = await loadResponse(ctx, id);
  if (!response.content_hash) return { signed: false, intact: null };
  return { signed: true, intact: responseHash(response) === response.content_hash, signedAt: response.signed_at, signerName: response.signer_name };
}

// ----- Assessments: review, reassessment, due list -----
export async function submitResponseForReview(ctx: Ctx, id: string, reviewerId?: string | null) {
  assertCan(ctx, 'form_response.edit');
  const { response } = await loadResponse(ctx, id);
  if (!['signed', 'amended'].includes(String(response.status))) throw badRequest('Sign the form before sending it for review.');
  const reviewer = reviewerId ?? (response.clinician_signs === true ? await ownWork.clinicianFor(ctx, response.episode_id as string | null) : null);
  const item = await openReview(ctx, { type: response.category === 'assessment' ? 'assessment' : 'other', object: 'form_response', record_id: id, summary: `${response.form_name} ${response.number}`, member_id: String(response.member_id), episode_id: response.episode_id as string | null, reviewer_id: reviewer });
  const saved = await sysUpdate(ctx, 'form_response', id, { review_status: 'pending', reviewed_by: null, reviewed_at: null, review_comment: null });
  return { response: saved, reviewItem: item };
}

export async function reviewResponse(ctx: Ctx, id: string, decision: 'approved' | 'returned', comment?: string | null) {
  assertCan(ctx, 'notes.cosign');
  const { response, def, facts } = await loadResponse(ctx, id); if (decision === 'approved') await (await import('../workforce/supervision.js')).assertSupervises(ctx, response.completed_by as string | null);
  if (response.review_status !== 'pending') throw badRequest('This form is not waiting for review.');
  if (response.completed_by === ctx.user.id) throw forbidden('You cannot review your own work.');
  if (response.signed_by === ctx.user.id) throw forbidden('You cannot review your own work.');
  if (decision === 'returned' && !(comment ?? '').trim()) throw badRequest('Enter what needs to change.');
  if (decision === 'approved') await assertChecked(ctx, 'form_response', id, response.category === 'assessment' ? 'assessment' : 'other');
  // Our own assessment is final with the signature of a licensed clinician, and nobody else's.
  const clinician = decision === 'approved' && response.clinician_signs === true ? { clinician_name: ctx.user.name, clinician_license: await ownWork.clinicianLicense(ctx) } : {};
  // Sent back before anybody signed it, the form is open again. The answers as they were sent stay in its history.
  // An assessment that waits for the clinician is not final yet, so it opens again too: whoever wrote it signs the corrected one.
  const reopen = decision === 'returned' && !response.signature_request_id && (response.status === 'completed' || (response.status === 'signed' && response.clinician_signs === true));
  const late = decision === 'approved' && response.writeback === null && response.verified === true ? await applyWriteback(ctx, response, def, evaluateResponse(ctx, def, (response.answers ?? {}) as Answers, facts, response.language), true) : undefined;
  const saved = await sysUpdate(ctx, 'form_response', id, { review_status: decision, reviewed_by: ctx.user.id, reviewed_at: now().toISOString(), review_comment: comment ?? null, ...(late ? { writeback: late } : {}), ...clinician,
    ...(reopen ? { status: 'draft', completed_at: null, ...(response.status === 'signed' ? { signed_at: null, signed_by: null, signer_name: null, signer_credentials: null, content_hash: null } : {}), history: [...((response.history ?? []) as Snapshot[]), { at: now().toISOString(), by: ctx.user.id, by_name: ctx.user.name, answers: response.answers, source: 'returned' }] } : {}) });
  await closeReview(ctx, 'form_response', id, response.category === 'assessment' ? 'assessment' : 'other', decision, comment);
  if (decision === 'approved' && response.clinician_signs === true) await ownWork.tierToCase(ctx, saved, def, evaluateResponse(ctx, def, (response.answers ?? {}) as Answers, facts, response.language), facts);
  if (decision === 'returned') {
    await createTask(ctx, { subject: `${response.category === 'assessment' ? 'Assessment' : 'Form'} returned for changes`, lines: [[`${response.category === 'assessment' ? 'Assessment' : 'Form'}`, String(response.number)], comment ?? null], assignee_id: String(response.signed_by ?? response.completed_by ?? response.created_by), member_id: String(response.member_id), episode_id: response.episode_id as string | null, type: 'review', priority: 'high', source: 'Review', source_key: `review_return:form_response:${id}${response.category === 'assessment' ? ':assessment' : ''}` });
  }
  return { response: saved };
}

/** A reassessment is a new record linked to the earlier one. The earlier answers are shown beside it for reference; nothing is copied in. */
export async function startReassessment(ctx: Ctx, priorId: string) {
  const { response: prior } = await loadResponse(ctx, priorId);
  if (prior.status === 'draft') throw badRequest('The earlier assessment is not completed yet.');
  const started = await startResponse(ctx, { formId: String(prior.form_id), memberId: String(prior.member_id), episodeId: prior.episode_id as string | null, language: String(prior.language ?? 'en'), priorResponseId: priorId, sensitive: prior.sensitive === true });
  return { ...started, prior: { id: prior.id, number: prior.number, administered_on: prior.administered_on, answers: maskAnswers(hiddenFields(ctx, started.definition), (prior.answers ?? {}) as Answers), scores: prior.scores } };
}

export async function assessmentsDue(ctx: Ctx, options: { withinDays?: number; mine?: boolean } = {}) {
  assertCan(ctx, 'form_response.view');
  const today = todayOf(ctx);
  const horizon = addDays(today, options.withinDays ?? 30);
  const params: unknown[] = [ctx.agency.id, horizon];
  const mine = options.mine ? `and e.care_manager_id = $${params.push(ctx.user.id)}` : '';
  const openCases = openSql(ctx, 'episode', 'e.id', (v) => `$${params.push(v)}`); const openAnswers = openSql(ctx, 'form_response', 'r.id', (v) => `$${params.push(v)}`);
  const episodes = await query<Record<string, unknown>>(
    `select e.id as episode_id, e.number as episode_number, e.member_id, m.first_name, m.last_name, e.care_manager_id, e.assessment_due as due_date,
            -- A signed assessment that waits for its reviewer is not work for the care manager: the row says what it waits for and opens the form.
            case when w.id is not null then 'in_review' else 'initial' end as kind, w.id as response_id
       from o_episode e join o_member m on m.id = e.member_id
       left join lateral (select r.id from o_form_response r where r.agency_id = e.agency_id and r.episode_id = e.id and r.deleted_at is null and r.category = 'assessment' and r.status in ('signed', 'amended') and r.review_status = 'pending' and r.practice_mode is not true order by r.signed_at limit 1) w on true
      where e.agency_id = $1 and e.deleted_at is null and e.stage not in ('closed') and e.assessment_done is null and e.assessment_due is not null and e.assessment_due <= $2::date ${mine} and ${openCases}
     union all
     select r.episode_id, e.number, r.member_id, m.first_name, m.last_name, e.care_manager_id, r.next_due, 'reassessment', r.id
       from o_form_response r join o_member m on m.id = r.member_id join o_episode e on e.id = r.episode_id
      where r.agency_id = $1 and r.deleted_at is null and r.category = 'assessment' and r.status <> 'draft' and r.next_due <= $2::date and e.stage not in ('closed') ${mine} and ${openAnswers}
        and not exists (select 1 from o_form_response x where x.agency_id = r.agency_id and x.member_id = r.member_id and x.form_id = r.form_id and x.deleted_at is null and x.created_at > r.created_at)
     union all
     select r.episode_id, e.number, r.member_id, m.first_name, m.last_name, e.care_manager_id, r.due_date, 'in_progress', r.id
       from o_form_response r join o_member m on m.id = r.member_id left join o_episode e on e.id = r.episode_id
      where r.agency_id = $1 and r.deleted_at is null and r.category = 'assessment' and r.status = 'draft' and r.due_date is not null and r.due_date <= $2::date ${mine} and ${openAnswers}
     order by due_date asc limit 500`,
    params,
  );
  const undated = await (await import('../casework/due-dates.js')).undatedCases(ctx, 'assessment_due', Boolean(options.mine));
  const points = await (await import('../forms/schedule.js')).duePoints(ctx, { mine: options.mine });
  return { today, items: [
    ...undated.map((row): Record<string, unknown> & { overdue: boolean } => ({ ...row, due_date: null, kind: 'initial', response_id: null, overdue: false })),
    ...episodes.map((row): Record<string, unknown> & { overdue: boolean } => ({ ...row, overdue: String(row.due_date) < today })),
    ...(points as Array<Record<string, unknown> & { overdue: boolean }>),
  ] };
}

/** Scores for one form over time, for a chart on the member's record. */
export async function scoreHistory(ctx: Ctx, memberId: string, formKey: string) {
  assertCan(ctx, 'form_response.view');
  await getRecord(ctx, 'member', memberId);
  const rows = await query<Record<string, unknown>>(
    `select id, number, administered_on, total_score, score_band, outcome, status, practice_mode, sensitive, score_restricted from o_form_response
      where agency_id = $1 and member_id = $2 and form_key = $3 and deleted_at is null and status <> 'draft' order by administered_on asc, created_at asc`,
    [ctx.agency.id, memberId, formKey],
  );
  return { formKey, points: (ctx.can('phi.sensitive') ? rows : rows.filter((r) => r.sensitive !== true)).filter((r) => readsAnswers(ctx) || r.score_restricted !== true) };
}

// ----- DHCS 8765 score override (APL 25-010) -----
/** The license types and standings the state lists for an override. Registered, waivered and trainee clinicians are on that list. */
const OVERRIDE_TYPES = ['lcsw', 'lpcc', 'lmft', 'psychologist', 'psych_pa', 'psych_np', 'physician'];
const overrideCheck = (ctx: Ctx) => licenseOf(ctx, ctx.user.id, { types: OVERRIDE_TYPES, standings: ['licensed', 'waivered', 'registered', 'clinical_trainee'] });
export async function overrideLicense(ctx: Ctx): Promise<{ type: string; standing: string } | null> {
  const { license } = await overrideCheck(ctx); return license && { type: license.type_label, standing: license.standing_label };
}

export async function overrideScreening(ctx: Ctx, id: string, input: { reason: 'HIGHER' | 'LOWER'; rationale: string }) {
  assertCan(ctx, 'notes.sign');
  const { response } = await loadResponse(ctx, id);
  if (!String(response.form_key).startsWith('dhcs_8765_')) throw badRequest('Only the DHCS screening tools have a score override.');
  if (response.status === 'draft') throw badRequest('Complete the screening first.');
  if (response.practice_mode === true) throw conflict('This screening was done in practice mode. No one acts on its result.');
  if (response.total_score === null || response.total_score === undefined) throw badRequest('This screening stopped early and has no score to override.');
  const license = await overrideLicense(ctx);
  if (!license) throw badRequest(`A score can be overridden only by one of the license types the state lists. ${(await overrideCheck(ctx)).problem ?? ''}`.trim());
  if (input.rationale.trim().length < 10) throw badRequest('Write the rationale for the override.');
  const reason = dhcsOverride.reasons[input.reason];
  if (!reason) throw badRequest('Choose one of the two reasons.');
  if (reason.result === response.outcome) throw badRequest('That reason does not change the referral.');
  const signer = signerOf(ctx);
  const override = { at: now().toISOString(), by: signer.id, by_name: signer.name, credentials: signer.credentials, practitioner_type: license.type, standing: license.standing, reason: input.reason, reason_text: reason.text, rationale: input.rationale.trim(), original_score: response.total_score, original_outcome: response.outcome, outcome: reason.result };
  const saved = await sysUpdate(ctx, 'form_response', id, { override }, 'Screening score override');
  await openReview(ctx, { type: 'screening_override', object: 'form_response', record_id: id, summary: `Score override on ${response.form_name} ${response.number}`, member_id: String(response.member_id), episode_id: response.episode_id as string | null }).catch(ifMissing(null));
  const attached = await query<{ id: string }>(`select id from o_referral_out where agency_id = $1 and screening_response_id = $2 and deleted_at is null`, [ctx.agency.id, id]);
  if (attached.length) for (const r of attached) await sysUpdate(ctx, 'referral_out', r.id, { screening_summary: screeningSummary(saved) }, 'Screening score override');
  else if (response.practice_mode !== true) await createTask(ctx, { subject: 'Attach the screening override to the referral', type: 'follow_up', priority: 'high', due_date: todayOf(ctx), assignee_id: ctx.user.id, member_id: String(response.member_id), episode_id: response.episode_id as string | null, description: `From ${response.form_name} (${response.number}). Open the completed form and choose the outgoing referral.`, source: 'Screening', source_key: `form_response:${id}:override_referral` });
  return { response: saved, effectiveOutcome: reason.result };
}

const OUTCOME_WORDS: Record<string, string> = { refer_mcp: 'refer to the health plan', refer_mhp: 'refer to the county mental health plan' };
/** What travels with the referral: the score and its result as they were, and any override beside them. */
function screeningSummary(response: RecordRow): string {
  const o = response.override as { outcome: string; original_score: number; original_outcome: string; by_name: string; practitioner_type: string; reason_text: string; rationale: string } | null;
  const base = `${String(response.form_name)} ${String(response.number)}: score ${response.score_restricted === true ? 'restricted' : String(response.total_score ?? 'none')}, ${OUTCOME_WORDS[String(response.outcome)] ?? String(response.outcome ?? 'no result')}.`;
  return o ? `${base} Overridden to ${OUTCOME_WORDS[o.outcome] ?? o.outcome} by ${o.by_name}, ${o.practitioner_type}. ${o.reason_text} Rationale: ${o.rationale}` : base;
}

/** Puts a completed screening, with any override, on the member's outgoing referral. */
export async function attachToReferral(ctx: Ctx, id: string, referralId: string) {
  assertCan(ctx, 'referral_out.edit');
  const { response } = await loadResponse(ctx, id);
  if (response.status === 'draft') throw badRequest('Choose a completed form.');
  if (response.practice_mode === true) throw conflict('This form was completed in practice mode. It is not for referral.');
  const referral = await getRecord(ctx, 'referral_out', referralId);
  if (referral.member_id !== response.member_id) throw badRequest('That referral is for another member.');
  const saved = await sysUpdate(ctx, 'referral_out', referralId, { screening_response_id: id, screening_summary: screeningSummary(response) }, 'Screening attached');
  await closeTask(ctx, `form_response:${id}:override_referral`);
  return saved;
}

/** A substance use answer is not scored: staff offer an assessment referral once and record the answer. Declining changes nothing else. */
export async function recordSudOffer(ctx: Ctx, id: string, state: 'offered' | 'accepted' | 'declined') {
  assertCan(ctx, 'form_response.edit');
  const { response } = await loadResponse(ctx, id);
  if (!((response.alerts ?? []) as Array<{ flag?: string }>).some((a) => a.flag === 'substance_use_referral_offer')) throw badRequest('This screening has no substance use answer to act on.');
  return sysUpdate(ctx, 'form_response', id, { sud_offer: { state, at: now().toISOString(), by: ctx.user.id, by_name: ctx.user.name } }, `Substance use referral ${state}`);
}

// ----- PDF-ready payload -----
export async function printResponse(ctx: Ctx, id: string) {
  const { response, def, facts } = await loadResponse(ctx, id);
  const lang = asLang(response.language);
  const evaluation = evaluateForm(def, await hideLookups(ctx, def, (response.answers ?? {}) as Answers), { ctx: facts, today: String(response.administered_on ?? todayOf(ctx)).slice(0, 10), lang });
  const member = facts.member as Record<string, unknown>;
  // Completed forms print the scores stored at completion, never a fresh calculation.
  if (response.status !== 'draft' && response.scores) evaluation.scores = response.scores as FormEvaluation['scores'];
  return buildPrintPayload(def, evaluation, {
    lang, version: Number(response.version), watermark: response.practice_mode ? 'NOT FOR REFERRAL' : response.status === 'draft' ? 'DRAFT' : null, hideSensitive: !ctx.can('phi.sensitive'), minor: typeof member.age === 'number' && member.age < 18, unanswered: (response.unanswered as Unanswered[] | null) ?? [],
    header: [
      { label: 'Member', value: String(member.full_name ?? '') }, { label: 'Date of birth', value: dayWords(member.date_of_birth, lang) }, { label: 'Medi-Cal ID (CIN)', value: String(member.cin ?? '') },
      { label: 'Date given', value: dayWords(response.administered_on, lang) }, { label: 'Form number', value: String(response.number ?? '') }, { label: 'Agency', value: ctx.agency.name },
    ],
    signatures: response.signed_at ? [{ role: `Signed${response.signed_as ? ` as ${String(response.signed_as)}` : ''} by`, name: String(response.signer_name ?? ''), credentials: (response.signer_credentials as string | null) ?? null, signedAt: new Date(response.signed_at as string).toISOString() }, ...(response.clinician_name ? [{ role: 'Reviewed and signed by the clinician', name: String(response.clinician_name), credentials: (response.clinician_license as string | null) ?? null, signedAt: new Date(response.reviewed_at as string).toISOString() }] : [])] : [],
    amendments: ((response.amendments ?? []) as Amendment[]).map((a) => ({ at: a.at, by: a.by_name, reason: a.reason, text: a.text })),
  });
}

// ----- Member link (portal) -----
export async function createMemberLink(ctx: Ctx, id: string, days = 7) {
  assertCan(ctx, 'forms.assign');
  const { response, def } = await loadResponse(ctx, id);
  if (response.status !== 'draft') throw badRequest('This form is already completed.');
  if (!def.settings?.whoMayFill?.includes('member')) throw badRequest('This form is filled in by staff. It cannot be sent to a member.');
  const token = randomBytes(32).toString('base64url');
  const expires = new Date(now().getTime() + Math.min(Math.max(days, 1), 30) * 86_400_000);
  await sysUpdate(ctx, 'form_response', id, { link_token_hash: sha(token), link_expires_at: expires.toISOString(), fill_source: 'member', link_used_at: null });
  await logEvent(ctx, 'form_response', response, 'member_link', 'Created a link for the member to fill in this form');
  // The token is shown once. Only its hash is stored. It goes in the path of the link, never with member details.
  const check = rulesOf(await getRecord(ctx, 'form_definition', String(response.form_id), { system: true })).linkCheck ?? 'none';
  const code = await (await import('../forms/access.js')).openLink(ctx, { token, kind: 'response', targetId: id, check, memberId: String(response.member_id), expires });
  return { token, path: `/form/${token}`, expiresAt: expires.toISOString(), check, code };
}

/** What a record can hold that the member told the agency themself. Nothing else from a record is ever shown to them inside a form. */
const OWN_FACTS = ['first_name', 'last_name', 'full_name', 'preferred_name', 'date_of_birth', 'phone', 'email', 'street', 'city', 'state', 'zip'];
const TYPED: FormFieldType[] = ['short_text', 'long_text', 'date', 'phone', 'email'];
/** The member's own facts for the questions that ask for them, to be confirmed and not typed again. For the member alone, signed in. */
export async function ownFacts(row: FillRow, def: FormDefinition): Promise<Answers> {
  const fields = new Map(allFields(def).map((f) => [f.key, f]));
  const wanted = (def.prefill ?? []).flatMap((map) => {
    const field = fields.get(map.field); const fact = map.source.startsWith('member.') ? map.source.slice(7) : '';
    return field && OWN_FACTS.includes(fact) && TYPED.includes(field.type) && !field.sensitive && !field.hidden && !field.readOnly ? [{ key: field.key, fact }] : [];
  });
  if (!wanted.length) return {};
  const [m] = await query<Record<string, string | null>>(`select first_name, last_name, concat_ws(' ', first_name, last_name) as full_name, preferred_name, date_of_birth::text as date_of_birth, phone, email, case when confidential_address is true then mailing_street else street end as street, case when confidential_address is true then mailing_city else city end as city, case when confidential_address is true then mailing_state else state end as state, case when confidential_address is true then mailing_zip else zip end as zip from o_member where id = $1 and agency_id = $2`, [row.member_id, row.agency_id]);
  // Written as a person writes it: a stored "+18055550123" means nothing to them.
  const written = (fact: string, value: string) => (fact === 'date_of_birth' ? value.slice(0, 10) : fact === 'phone' ? value.replace(/^\+1(\d{3})(\d{3})(\d{4})$/, '($1) $2-$3') : value);
  return Object.fromEntries(wanted.flatMap(({ key, fact }) => (m?.[fact] ? [[key, written(fact, m[fact]!)]] : [])));
}

interface Carried { from: string; values: Answers; /** What the member said is still right, and when. */ confirmed?: Record<string, string>; /** Our own assessment: where each known answer comes from. */ sources?: Record<string, string> }
interface LinkRow { id: string; agency_id: string; member_id: string; episode_id: string | null; form_version_id: string; form_name: string; number: string; language: string; status: string; answers: Answers; carried?: Carried | null; history: Array<Snapshot & { source?: string }>; link_expires_at: string; link_used_at: string | null; created_by: string; practice_mode: boolean }
export interface FillRow extends LinkRow { form_id: string; sensitive: boolean }
export async function byToken(given: string): Promise<{ row: FillRow; def: FormDefinition }> {
  const { token, item } = splitToken(given);
  if (!/^[A-Za-z0-9_-]{30,60}$/.test(token)) throw notFound('Form');
  let rows: FillRow[]; let expires: Date | string | null = null;
  if (item === null) rows = await query<FillRow>(`select * from o_form_response where link_token_hash = $1 and deleted_at is null`, [sha(token)]);
  else {
    // One form of a list: the list's own link opens it.
    const link = await linkRow(token);
    if (link?.kind !== 'assignment') throw notFound('Form');
    expires = link.expires_at;
    const [a] = await query<{ items: Array<{ response_id?: string }> }>(`select items from o_form_assignment where id = $1 and agency_id = $2 and status <> 'cancelled' and deleted_at is null`, [link.target_id, link.agency_id]); const response = a?.items[item]?.response_id;
    rows = response ? await query<FillRow>(`select * from o_form_response where id = $1 and agency_id = $2 and deleted_at is null`, [response, link.agency_id]) : [];
  }
  const row = rows[0];
  if (!row) throw notFound('Form');
  enterAgency(row.agency_id); enterTagsBy('own link');
  if ((item === null && row.link_used_at) || row.status !== 'draft') throw new HttpError(410, 'already_submitted', 'This form was already sent in. Thank you.');
  if (new Date((expires ?? row.link_expires_at) as string).getTime() < now().getTime()) throw new HttpError(410, 'link_expired', 'This link has expired. Ask your care team for a new one.');
  return { row, def: await openVersion(row) };
}
/** The version this copy was started on. A form past its closing date takes nothing more. */
export async function openVersion(row: FillRow): Promise<FormDefinition> {
  const [v] = await query<{ definition: FormDefinition; closes: string | null; timezone: string }>(`select v.definition, f.rules->>'closesOn' as closes, a.timezone from o_form_version v join o_form_definition f on f.id = v.form_id join agency a on a.id = v.agency_id where v.agency_id = $1 and v.id = $2`, [row.agency_id, row.form_version_id]);
  if (!v) throw notFound('Form');
  if (v.closes && dayIn(v.timezone, now()) > v.closes) throw new HttpError(410, 'form_closed', 'This form is closed. Ask your care team if you still need to send it.');
  return v.definition;
}
// What the member typed through the link is kept apart from what staff prefilled, so the link never shows record data.
const memberAnswers = (row: LinkRow): Answers => [...(row.history ?? [])].reverse().find((h) => h.source === 'member')?.answers ?? {};

/** Answers carried from the member's last copy that this person may be shown: never a sensitive one, a file or a signature. */
function carriedFor(row: FillRow, def: FormDefinition, shown: boolean): Answers {
  if (!shown || !row.carried) return {};
  const fields = new Map(allFields(def).map((f) => [f.key, f]));
  return Object.fromEntries(Object.entries(row.carried.values).filter(([k]) => { const f = fields.get(k); return f && !f.sensitive && !f.hidden && f.type !== 'file' && f.type !== 'lookup' && !isSignature(f); }));
}
/**
 * The form as the member sees it through a link or on their own sign-in. Nothing from their record is shown beyond what they sent, except
 * what was carried from their last copy, and that only to someone who has shown who they are (`known`): signed in, or past the link's check.
 */
export function formFor(row: FillRow, def: FormDefinition, known = false, /** Their own facts from the record (ownFacts). */ facts: Answers = {}) {
  const lang = asLang(row.language);
  const carried = carriedFor(row, def, known);
  const own = memberAnswers(row);
  const words = Object.fromEntries(Object.keys(carried).flatMap((k) => (row.answers[otherKey(k)] !== undefined ? [[otherKey(k), row.answers[otherKey(k)]]] : [])));
  // The record is newer than last time's answer about the same thing.
  const given = { ...carried, ...facts };
  const answers = wordsOnly(def, { ...given, ...words, ...own });
  // Marked until they change it or say it is still right.
  const marked = Object.fromEntries(Object.entries(given).filter(([k, v]) => !row.carried?.confirmed?.[k] && JSON.stringify(answers[k] ?? null) === JSON.stringify(v)));
  const { alerts: _alerts, stops: _stops, scoring: _scoring, writeback: _writeback, prefill: _prefill, ...rest } = def;
  // Which records a question searches is the agency's own business: a member only types words there.
  const shown = { ...rest, pages: rest.pages.map((page) => ({ ...page, sections: page.sections.map((s) => ({ ...s, fields: s.fields.map((f) => (f.type === 'lookup' ? { ...f, lookup: undefined } : f)) })) })) };
  const evaluation = evaluateForm({ ...def, alerts: [], scoring: [] }, answers, { lang });
  return { title: tr(def.title, lang), language: lang, definition: shown, answers, carried: marked, confirmed: Object.keys(row.carried?.confirmed ?? {}).filter((k) => k in given), visible: evaluation.visible, required: evaluation.required, expiresAt: row.link_expires_at };
}
export async function publicForm(token: string) { const { row, def } = await byToken(token); return formFor(row, def); }
export async function publicSave(token: string, answers: Answers, submit: boolean) { const { row, def } = await byToken(token); return saveFor(row, def, answers, submit, 'link'); }

/** What somebody outside the agency sent, kept to the questions of the form: no signature, no value the server gives and nothing that was not asked. */
export function cleanAnswers(def: FormDefinition, answers: Answers): Answers {
  const known = new Set(allFields(def).map((f) => f.key));
  return wordsOnly(def, keepGiven(def, {}, Object.fromEntries(Object.entries(answers).filter(([key]) => known.has(key.split('__')[0]!)))));
}
/** The words somebody typed into a form, without names, addresses and numbers. */
export const writtenIn = (def: FormDefinition, answers: Answers): string[] => { const free = new Set(allFields(def).filter((f) => ['short_text', 'long_text', 'rich_text', 'table', 'grid'].includes(f.type)).map((f) => f.key)); return Object.entries(answers).filter(([k]) => free.has(k) || k.includes('__')).flatMap(([, v]) => textOf(v)); };
const textOf = (v: unknown): string[] => (typeof v === 'string' ? [v.replace(/<[^>]+>/g, ' ')] : Array.isArray(v) ? v.flatMap(textOf) : v && typeof v === 'object' ? Object.values(v).flatMap(textOf) : []);
export async function saveFor(row: FillRow, def: FormDefinition, answers: Answers, submit: boolean, how: 'link' | 'member_website', options: { known?: boolean; confirmed?: string[]; /** A helper filling it on the member website, by name. */ helper?: string | null; /** Their own record facts they were shown (ownFacts). */ facts?: Answers } = {}) {
  const lang = asLang(row.language);
  const at = now();
  const before = memberAnswers(row);
  const clean = cleanAnswers(def, answers);
  // A file answer may only name files sent with this form: never another record's.
  const mine = new Set((await query<{ document_id: string }>(`select document_id from doc_link where agency_id = $1 and object = 'form_response' and record_id = $2`, [row.agency_id, row.id])).map((l) => l.document_id));
  for (const f of allFields(def)) if (f.type === 'file' && Array.isArray(clean[f.key])) clean[f.key] = (clean[f.key] as Array<{ id?: string }>).filter((x) => x.id && mine.has(x.id));
  const history = [...(row.history ?? []).filter((h) => h.source !== 'member'), { at: at.toISOString(), by: 'member', by_name: options.helper ? `${options.helper} (helper)` : 'Member', answers: clean, source: 'member' }];
  // What they were shown from last time and changed or confirmed loses its mark. What they said is still right is noted, with when.
  const facts = options.facts ?? {};
  const shown = { ...carriedFor(row, def, options.known ?? false), ...facts };
  const same = (k: string, v: unknown) => JSON.stringify(clean[k] ?? null) === JSON.stringify(v);
  const confirmed = Object.fromEntries(Object.entries(shown).flatMap(([k, v]) => {
    const before = row.carried?.confirmed?.[k];
    return same(k, v) && (before || options.confirmed?.includes(k)) ? [[k, before ?? at.toISOString()]] : [];
  }));
  const values = Object.fromEntries(Object.entries(row.carried?.values ?? {}).filter(([k, v]) => !(k in shown) || (!(k in confirmed) && same(k, v))));
  const carriedNow = Object.keys(values).length || Object.keys(confirmed).length ? JSON.stringify({ from: row.carried?.from ?? '', values, ...(Object.keys(confirmed).length ? { confirmed } : {}) }) : null;
  // Safety questions and everything they wrote are checked at each save, not only when the form is sent: somebody may stop half way (modules/crisis).
  const listen = async (evaluation: FormEvaluation) => {
    const { heardForm } = await import('../crisis/crisis.js'); const said = (a: Answers) => evaluateForm(def, a, { lang });
    const had = new Set(Object.keys(before).length ? said(before).alerts.map((a) => a.key) : []); const words = writtenIn(def, clean).filter((t) => submit || !writtenIn(def, before).includes(t));
    await heardForm(row.agency_id, { memberId: row.member_id, name: options.helper ?? null, where: `${options.helper ? 'Form a helper filled in' : 'Form'}: ${row.form_name}`, link: { open: 'Open form', to: `/forms/responses/${row.id}` }, closed: row.sensitive === true }, { alerts: evaluation.alerts.filter((a) => submit || !had.has(a.key)), stop: evaluation.stop }, words, submit).catch(logFailure('Safety check of a form'));
  };
  if (!submit) {
    await listen(evaluateForm(def, clean, { lang }));
    await query(`update o_form_response set history = $3, updated_at = $4, carried = $5 where id = $1 and agency_id = $2`, [row.id, row.agency_id, JSON.stringify(history), at, carriedNow]);
    return { saved: true, submitted: false };
  }
  // Age and record facts are needed for some rules; they are read here and never sent back.
  const members = await query<{ date_of_birth: string | null; sex_at_birth: string | null }>(`select date_of_birth, sex_at_birth from o_member where id = $1 and agency_id = $2`, [row.member_id, row.agency_id]);
  const agencies = await query<{ timezone: string }>(`select timezone from agency where id = $1`, [row.agency_id]);
  const today = dayIn(agencies[0]?.timezone, at);
  const dob = members[0]?.date_of_birth ? String(members[0].date_of_birth).slice(0, 10) : null;
  let age: number | null = null;
  if (dob) { age = Number(today.slice(0, 4)) - Number(dob.slice(0, 4)); if (today.slice(5) < dob.slice(5)) age--; }
  // An answer carried from last time counts only as the member sent it back: one they were never shown is not theirs.
  const base = Object.fromEntries(Object.entries(row.answers ?? {}).filter(([k]) => !(row.carried && k.split('__')[0]! in row.carried.values) && !(k in facts)));
  const merged = { ...base, ...clean };
  const evaluation = evaluateForm(def, merged, { ctx: { member: { age, sex_at_birth: members[0]?.sex_at_birth ?? null } }, today, lang });
  if (!evaluation.complete) {
    const error = new HttpError(400, 'invalid_input', 'Some answers need attention.');
    (error as HttpError & { fields?: unknown }).fields = evaluation.errors.map((e) => ({ path: e.field, message: e.message }));
    throw error;
  }
  await refuseRepeats(row.agency_id, row.form_id, row.id, def, evaluation.values);
  const final = finalAnswers(def, merged, evaluation);
  const result = resultFields(def, evaluation);
  await query(
    `update o_form_response set answers = $3, history = $4, status = 'completed', completed_at = $5, link_used_at = $5, fill_source = 'member', answer_source = null, verified = false, carried = $12,
            scores = $6, alerts = $7, flags = $8, total_score = $9, score_band = $10, outcome = $11, stop_reason = $13, score_restricted = $14, updated_at = $5
      where id = $1 and agency_id = $2 and status = 'draft' and link_used_at is null`,
    [row.id, row.agency_id, sealedJson(row.agency_id, final), JSON.stringify(history), at, JSON.stringify(result.scores), JSON.stringify(result.alerts), result.flags, result.total_score, result.score_band, result.outcome, carriedNow, result.stop_reason, result.score_restricted],
  );
  await audit({ agencyId: row.agency_id, userName: how === 'link' ? 'Member (form link)' : options.helper ? `${options.helper} (helper, member website)` : 'Member (member website)', action: 'update', object: 'form_response', recordId: row.id, recordLabel: `${row.number} ${row.form_name}`, summary: how === 'link' ? 'The member sent in the form through a link' : `${options.helper ? 'A helper' : 'The member'} sent in the form on the member website`, changes: Object.fromEntries(Object.keys({ ...before, ...clean }).filter((k) => JSON.stringify(row.answers?.[k] ?? before[k] ?? null) !== JSON.stringify(final[k] ?? null)).map((k) => [k, { from: row.answers?.[k] ?? before[k] ?? null, to: final[k] ?? null }])) });
  // Staff follow-up: check the answers, and act on anything urgent. Task text carries no clinical detail.
  const urgent = evaluation.alerts.some((a) => a.severity === 'critical') || evaluation.stop?.severity === 'critical';
  await listen(evaluation);
  // Whoever holds a safety task about this answer reads there that the form is to be checked: one task, not two. The task to check it comes when the safety task is closed (reviewAfterSafety).
  const askStaff = async () => {
    const withAlarm = urgent && row.created_by ? ((await joinSafety(row.agency_id, row.member_id, row.created_by, row.id, ['Then', 'Check the answers of the form, and choose what is saved to the record.']).catch(logFailure('Joining a form to its safety task'))) ?? false) : false;
    if (withAlarm) return;
    await askToCheck(row, at, today, urgent, options.helper ? 'A helper completed this form for the member' : 'The member completed this form');
    if (urgent) await query(`insert into notification (agency_id, user_id, kind, title, body, link, created_at) values ($1,$2,'action',$4,'Open your tasks to see it.','/tasks',$3)`, [row.agency_id, row.created_by, at, await inOwnWords(row.agency_id, 'A form a member sent in needs your attention today')]);
  };
  // The safety tasks of the form's own rules are made in afterMember: the question whether one of them carries the check comes after it, whatever happens there.
  let after: Awaited<ReturnType<typeof import('../forms/after.js')['afterMember']>>;
  try { after = await (await import('../forms/after.js')).afterMember(row.agency_id, row.id, def, evaluation, how === 'member_website'); } finally { await askStaff(); }
  return { saved: true, submitted: true, closing: evaluation.closing, sign: after.sign, ...(how === 'member_website' ? { request: after.request } : {}) };
}
