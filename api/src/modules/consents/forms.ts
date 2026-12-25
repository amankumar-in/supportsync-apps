// Consent forms: the state's own forms and the agency's, their wording in each language, and who approved that wording.
// Nobody signs wording the agency's lawyer has not approved, except in an agency that holds fictional records only (a demo, or one that was never given a kind) or with a ZZTEST member. Software
// never translates a form: a translation is typed in with the translator's name, or copied from the state's own edition, and a
// change to the English text withdraws the approval of every translation. Precedent: DocuSign templates and Epic consent forms.
import { createHash } from 'node:crypto';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { assertCan, isUuid, type AgencyRow, type Ctx } from '../../lib/context.js';
import { badRequest, notFound, ifMissing } from '../../lib/errors.js';
import { guarded } from '../../platform/guardrails.js';
import { fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { createRecord, updateRecord } from '../../platform/engine.js';
import { todayOf } from '../clinical/common.js';
import { ascmiForms, type AscmiType } from '../clinical/rules.js';
import { signableMissing } from '../documents/signable.js';
import { fieldsUsed, parseTemplate } from '../documents/template.js';
import { count } from '../../lib/words.js';
import { isFictionalOnly } from '../platform-console/tenant-info.js';
import { blankQuestions, blanksIn, fillIn, inSpanish, knownAnswers, knownBlanks, printed } from './blanks.js';
import { checkQuestions, CONTACT_KEY, FIRST_EDITIONS, isStateForm, OURS, STARTER_FORMS, stateEntries, stateFormNumber, STATE_FORMS, type Entry, type SignerQuestion, type Texts } from './standard.js';

/** Languages a form can be written in. A new one needs its own frame text (standard.ts) and letters the PDF can draw. */
export const FORM_LANGUAGES = ['english', 'spanish'] as const;
export type FormLanguage = (typeof FORM_LANGUAGES)[number];
export type WordingStatus = 'missing' | 'draft' | 'changed' | 'approved';

interface TemplateFacts { id: string; name: string; status: string; body: string | null; summary: string | null; what_it_means: string | null; check_question: string | null; check_options: string[] | null; check_answer: string | null; verbal_allowed: boolean | null; verbal_script: string | null; version: number; consent_type: string | null; valid_months: number | null; questions: SignerQuestion[] | null; wording_source: string | null; font_size: number | null }
export interface TextRow { form_key: string; language: FormLanguage; texts: Texts; source: 'translator' | 'publisher' | 'starter' | null; translator_name: string | null; translator_qualification: string | null; publication: string | null; approved_by_name: string | null; approved_on: string | null; approved_hash: string | null; saved_at: Date }
export interface Wording { language: FormLanguage; status: WordingStatus; source: TextRow['source'] | 'state'; translator_name: string | null; translator_qualification: string | null; publication: string | null; approved_by: string | null; approved_on: string | null; texts: Texts }
export interface ConsentForm {
  key: string; state: boolean; name: string; number: string | null; edition: string | null; consent_type: string; valid_months: number | null; active: boolean; version: number | null;
  template_id: string | null; verbal_allowed: boolean; font_size: number | null; wording_source: string | null; entries: Entry[]; questions: SignerQuestion[]; check_answer: number | null; wording: Record<FormLanguage, Wording>;
}

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const textsOf = (entries: Entry[]): Texts => Object.fromEntries(entries.map((e) => [e.key, e.text]));
/** A form from before the check question was taken out still holds its words. Nobody is asked for them any more. */
const needed = <T extends { key: string }>(entries: T[]) => entries.filter((e) => !e.key.startsWith('check_'));
/** A blank the agency still has to fill, written in capitals between square brackets. */
export { blanksIn };

function templateEntries(t: TemplateFacts): Entry[] {
  const out: Entry[] = [{ key: 'title', label: 'Title', text: t.name }, { key: 'body', label: 'Text', text: t.body ?? '', long: true }];
  const add = (key: string, label: string, text: string | null | undefined, long = false) => { if (text?.trim()) out.push({ key, label, text, long }); };
  for (const q of t.questions ?? []) { add(`question_${q.key}`, 'Question', q.text, true); q.answers.forEach((a, i) => add(`answer_${q.key}_${i}`, `Answer ${i + 1}`, a)); }
  add('summary', 'Summary', t.summary, true); add('what_it_means', 'What signing means', t.what_it_means, true);
  add('check_question', 'Comprehension question', t.check_question); (t.check_options ?? []).forEach((o, i) => add(`check_option_${i}`, `Answer option ${i + 1}`, o));
  if (t.verbal_allowed) add('verbal_script', 'Verbal consent script', t.verbal_script, true);
  return out;
}

function stateQuestions(type: AscmiType): SignerQuestion[] {
  const texts = textsOf(stateEntries(type));
  return [
    ...ascmiForms[type].permissions.map((p) => ({ key: p, text: texts[`question_${p}`]!, answers: [texts.answer_yes!, texts.answer_no!], yes: 0 })),
    { key: CONTACT_KEY, text: texts[`question_${CONTACT_KEY}`]!, answers: [0, 1, 2, 3].map((i) => texts[`contact_${i}`]!), yes: 0 },
  ];
}
/** The entry that holds one answer's words. State forms share one Yes and one No across their questions. */
export const answerKey = (form: Pick<ConsentForm, 'state'>, question: string, index: number) => (!form.state ? `answer_${question}_${index}` : question === CONTACT_KEY ? `contact_${index}` : index === 0 ? 'answer_yes' : 'answer_no');

function wordingFor(entries: Entry[], state: boolean, language: FormLanguage, row: TextRow | undefined, source: string | null, /** The state published this edition after the agency started with the form. */ newEdition = false): Wording {
  const english = textsOf(entries);
  const texts = language === 'english' ? english : Object.fromEntries(entries.map((e) => [e.key, row?.texts?.[e.key] ?? '']));
  const facts = { language, texts, translator_name: row?.translator_name ?? null, translator_qualification: row?.translator_qualification ?? null, publication: language === 'english' ? source : row?.publication ?? null, approved_by: row?.approved_by_name ?? null, approved_on: row?.approved_on ?? null };
  if (language === 'english' && state) return { ...facts, status: !newEdition || row?.approved_hash === approvalHash(english, null) ? 'approved' : 'changed', source: 'state' };
  const started = language === 'english' || Object.values(texts).some((t) => t.trim());
  const status: WordingStatus = !started ? 'missing' : !row?.approved_hash ? 'draft' : row.approved_hash === approvalHash(english, language === 'english' ? null : texts) ? 'approved' : 'changed';
  return { ...facts, status, source: row?.source ?? null };
}
const approvalHash = (english: Texts, translated: Texts | null) => hash(translated ? [english, translated] : [english]);

const TEXT_COLUMNS = `form_key, language, texts, source, translator_name, translator_qualification, publication, approved_by_name, to_char(approved_on, 'YYYY-MM-DD') as approved_on, approved_hash, saved_at`;
const TEMPLATE_COLUMNS = `id, name, status, body, summary, what_it_means, check_question, check_options, check_answer, verbal_allowed, verbal_script, version::int as version, consent_type, valid_months::int as valid_months, questions, wording_source, font_size::float8 as font_size`;

function build(entries: Entry[], base: Omit<ConsentForm, 'entries' | 'wording'>, rows: TextRow[]): ConsentForm {
  const mine = rows.filter((r) => r.form_key === base.key);
  return { ...base, entries, wording: Object.fromEntries(FORM_LANGUAGES.map((l) => [l, wordingFor(entries, base.state, l, mine.find((r) => r.language === l), base.wording_source, isStateForm(base.key) && base.edition !== FIRST_EDITIONS[base.key])])) as Record<FormLanguage, Wording> };
}
const stateForm = (key: (typeof STATE_FORMS)[number], rows: TextRow[]): ConsentForm => {
  const { number, edition } = stateFormNumber(key);
  const name = key === 'ascmi_revocation' ? 'ASCMI revocation' : `ASCMI ${key === 'ascmi_ab133' ? '(AB 133)' : '(Non-AB 133)'}`;
  return build(stateEntries(key), { key, state: true, name, number, edition, consent_type: key, valid_months: 12, active: true, version: null, template_id: null, verbal_allowed: false, font_size: null, wording_source: 'California Department of Health Care Services', questions: key === 'ascmi_revocation' ? [] : stateQuestions(key), check_answer: null }, rows);
};
const agencyForm = (t: TemplateFacts, rows: TextRow[]): ConsentForm => build(templateEntries(t), {
  key: t.id, state: false, name: t.name, number: null, edition: null, consent_type: t.consent_type!, valid_months: t.valid_months, active: t.status === 'active', version: t.version, template_id: t.id, verbal_allowed: t.verbal_allowed === true, font_size: t.font_size, wording_source: t.wording_source,
  questions: t.questions ?? [], check_answer: t.check_question ? (t.check_options ?? []).indexOf(t.check_answer ?? '') : null,
}, rows);

const textRows = (agencyId: string) => query<TextRow>(`select ${TEXT_COLUMNS} from consent_text where agency_id = $1`, [agencyId]);
export async function allForms(agencyId: string): Promise<ConsentForm[]> {
  const [rows, templates] = await Promise.all([textRows(agencyId), query<TemplateFacts>(`select ${TEMPLATE_COLUMNS} from o_document_template where agency_id = $1 and deleted_at is null and consent_type is not null and status <> 'retired' order by name`, [agencyId])]);
  return [...STATE_FORMS.map((k) => stateForm(k, rows)), ...templates.map((t) => agencyForm(t, rows))];
}
export async function getForm(agencyId: string, key: string): Promise<ConsentForm> {
  const form = isStateForm(key) || isUuid(key) ? (await allForms(agencyId)).find((f) => f.key === key) : undefined;
  if (!form) throw notFound('Consent form');
  return form;
}

/** Draft wording is for made-up people only. */
export const draftAllowed = (agency: Pick<AgencyRow, 'settings'>, member: { first_name?: unknown; last_name?: unknown }) => isFictionalOnly(agency) || /\bZZTEST\b/.test(`${String(member.first_name ?? '')} ${String(member.last_name ?? '')}`);
/** Why a form cannot be given to someone in this language, or null when it can. */
export function wordingProblem(form: ConsentForm, language: FormLanguage, draftOk: boolean): string | null {
  const w = form.wording[language];
  if (!form.active) return `${form.name} is not in use.`;
  if (w.status === 'missing' || needed(form.entries).some((e) => !w.texts[e.key]?.trim())) return language === 'english' ? `${form.name} has no text.` : `${form.name} has no Spanish translation.`;
  const blanks = blanksIn(w.texts);
  if (blanks.length) return `${form.name} still has blanks to fill: ${blanks.join(', ')}. An administrator fills them in under Admin, Consent forms.`;
  if (form.state && language === 'english' && w.status === 'changed') return `The state published a new edition of ${form.name} (${form.edition}). An administrator approves it before anyone signs it.`;
  if (w.status !== 'approved' && !draftOk) return language === 'english' ? `The wording of ${form.name} is not approved.` : `The Spanish translation of ${form.name} is not approved.`;
  return null;
}

/** A signature on paper counts only on an edition the agency took into use. */
export async function editionProblem(agencyId: string, key: AscmiType): Promise<string | null> { const form = await getForm(agencyId, key); return form.wording.english.status === 'changed' ? wordingProblem(form, 'english', false) : null; }

/** The words of a form in one language, with the questions and answers in place. */
export function formTexts(form: ConsentForm, language: FormLanguage): { texts: Texts; questions: SignerQuestion[]; options: string[]; answer: string | null } {
  const texts = form.wording[language].texts;
  const options = Object.keys(texts).filter((k) => k.startsWith('check_option_')).map((k) => texts[k]!);
  return { texts, options, answer: form.check_answer === null ? null : options[form.check_answer] ?? null, questions: form.questions.map((q) => ({ ...q, text: texts[`question_${q.key}`]!, answers: q.answers.map((_, i) => texts[answerKey(form, q.key, i)]!) })) };
}

// ---------- Setting forms up ----------

export const listForms = async (ctx: Ctx) => {
  assertCan(ctx, 'consent.view');
  const forms = await allForms(ctx.agency.id);
  return { forms: forms.map(({ entries, wording, ...form }) => ({ ...form, /** Whether it can be given to a member today; in an agency with fictional records a draft can. */ ready: !wordingProblem({ ...form, entries, wording }, 'english', draftAllowed(ctx.agency, {})), wording: Object.fromEntries(Object.entries(wording).map(([l, { texts, ...w }]) => [l, { ...w, blanks: blanksIn(texts) }])) })), starters: STARTER_FORMS.filter((s) => !forms.some((f) => f.name === s.name)).map((s) => s.name) };
};
export const viewForm = async (ctx: Ctx, key: string) => { assertCan(ctx, 'consent.view'); const form = await getForm(ctx.agency.id, key); const open = FORM_LANGUAGES.some((l) => blanksIn(form.wording[l].texts).length); const known = open ? await knownBlanks(ctx.agency) : {};
  return { form, blanks: Object.fromEntries(FORM_LANGUAGES.map((l) => [l, blankQuestions(form.wording[l].texts, l, known)])) };
};

export async function addStarterForms(ctx: Ctx): Promise<{ added: string[] }> {
  const have = new Set((await allForms(ctx.agency.id)).map((f) => f.name)); const added: string[] = [];
  for (const s of STARTER_FORMS) {
    if (have.has(s.name)) continue;
    const saved = await createRecord(ctx, 'document_template', {
      name: s.name, kind: 'signable', status: 'active', category: s.consent_type === 'release_of_information' ? 'release' : 'consent', language: 'English', font_size: s.consent_type === 'release_of_information' ? 14 : 12, body: s.body, summary: s.summary, what_it_means: s.what_it_means,
      verbal_allowed: Boolean(s.verbal_script), verbal_script: s.verbal_script ?? null, consent_type: s.consent_type, valid_months: s.valid_months ?? null, questions: s.questions ?? null, wording_source: s.source,
    }, { system: true });
    if (s.spanish) await writeText(ctx, saved.id, 'spanish', s.spanish, { source: 'starter', publication: OURS });
    added.push(s.name);
  }
  await fillKnownBlanks(ctx);
  return { added };
}

/** Puts answers into the blanks of one language. The words change, so they need an approval like any others. */
async function putAnswers(ctx: Ctx, form: ConsentForm, language: FormLanguage, answers: Record<string, string>): Promise<void> {
  const open = blanksIn(form.wording[language].texts).filter((b) => answers[b]); if (!open.length) return;
  if (language === 'english') {
    const [row] = await query<Record<string, unknown>>(`select body, summary, what_it_means, check_question, check_options, check_answer, verbal_script, questions from o_document_template where agency_id = $1 and id = $2`, [ctx.agency.id, form.template_id]);
    const filled = fillIn(row!, answers); await updateRecord(ctx, 'document_template', form.template_id!, Object.fromEntries(Object.entries(filled).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(row![k]))), { system: true });
  } else {
    const w = form.wording[language]; await writeText(ctx, form.key, language, fillIn(w.texts, answers), { ...w, source: w.source ?? 'starter' }); await log(ctx, form, 'update', `${count(open.length, 'blank')} filled in the Spanish translation`);
  }
}
/** What the agency's own records answer needs nobody to type it. Runs when forms are added and at start-up, and touches only wording that still has the blank. */
async function fillKnownBlanks(ctx: Ctx): Promise<number> {
  const known = await knownBlanks(ctx.agency); let filled = 0;
  for (const form of await allForms(ctx.agency.id)) for (const language of form.state ? [] : FORM_LANGUAGES) {
    const answers = knownAnswers(known, language); if (!blanksIn(form.wording[language].texts).some((b) => answers[b])) continue;
    await putAnswers(ctx, form, language, answers); filled += 1;
  }
  return filled;
}
export async function fillKnownEverywhere(): Promise<number> {
  const { systemCtx } = await import('../workflow/store.js'); let filled = 0;
  for (const a of await query<{ id: string }>(`select distinct a.id from agency a where a.status = 'active' and (exists (select 1 from o_document_template t where t.agency_id = a.id and t.deleted_at is null and t.consent_type is not null and t.status <> 'retired' and t.body ~ '\\[[A-Z]') or exists (select 1 from consent_text c where c.agency_id = a.id and c.texts::text ~ '\\[[A-Z]'))`)) filled += await fillKnownBlanks(await systemCtx(a.id));
  return filled;
}
export interface BlanksInput { form_key: string; language: FormLanguage; answers: Array<{ blank: string; text: string }> }
/** The administrator's answers. An English answer that we also have in Spanish is filled in there too. */
export async function fillBlanks(ctx: Ctx, input: BlanksInput) {
  const form = await getForm(ctx.agency.id, input.form_key); if (form.state) throw badRequest('The state writes this form. Its text cannot be changed.');
  const given = Object.fromEntries(input.answers.map((a) => [a.blank, a.text.trim()]));
  blanksIn(form.wording[input.language].texts).forEach((blank, i) => {
    if (!given[blank]) throw fieldError(`answers.${i}`, `${blank.slice(1, -1).charAt(0)}${blank.slice(2, -1).toLowerCase().replace(/medi-cal/g, 'Medi-Cal')} is required.`);
    if (/[[\]{}]/.test(given[blank])) throw fieldError(`answers.${i}`, 'Leave out square and curly brackets.');
  });
  await putAnswers(ctx, form, input.language, Object.fromEntries(Object.entries(given).map(([b, t]) => [b, printed(b, input.language, t)])));
  if (input.language === 'english') await putAnswers(ctx, await getForm(ctx.agency.id, input.form_key), 'spanish', inSpanish(given, await knownBlanks(ctx.agency)));
  return viewForm(ctx, form.key);
}

/** An agency without a consent form of its own starts with the drafts, so that no request waits for a form nobody has. They go to real members only once approved. */
export async function ensureStarterConsentForms(agencyId?: string): Promise<number> {
  const agencies = await query<{ id: string }>(`select a.id from agency a where ($1::uuid is null or a.id = $1) and not exists (select 1 from o_document_template t where t.agency_id = a.id and t.consent_type is not null)`, [agencyId ?? null]);
  const { systemCtx } = await import('../workflow/store.js'); for (const a of agencies) await addStarterForms(await systemCtx(a.id));
  return agencies.length;
}

async function writeText(ctx: Ctx, key: string, language: FormLanguage, texts: Texts, facts: { source: string; translator_name?: string | null; translator_qualification?: string | null; publication?: string | null }) {
  await query(`insert into consent_text (agency_id, form_key, language, texts, source, translator_name, translator_qualification, publication, saved_by, saved_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
     on conflict (agency_id, form_key, language) do update set texts = excluded.texts, source = excluded.source, translator_name = excluded.translator_name, translator_qualification = excluded.translator_qualification, publication = excluded.publication, saved_by = excluded.saved_by, saved_at = excluded.saved_at`,
  [ctx.agency.id, key, language, JSON.stringify(texts), facts.source, facts.translator_name ?? null, facts.translator_qualification ?? null, facts.publication ?? null, ctx.user.id, now()]);
}
const log = (ctx: Ctx, form: { key: string; name: string; template_id: string | null }, action: string, summary: string) => audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action, object: 'document_template', recordId: form.template_id, recordLabel: form.name, summary, ip: ctx.ip, userAgent: ctx.userAgent });

export interface FormInput { form_key?: string | null; name: string; consent_type: string; valid_months?: number | null; body: string; summary?: string | null; what_it_means?: string | null; check_question?: string | null; check_options?: string[] | null; check_answer?: string | null; verbal_allowed?: boolean; verbal_script?: string | null; questions?: SignerQuestion[] | null; in_use?: boolean }
/** Saves the English text of an agency's form. Changed words need a new approval, and so do their translations. */
export async function saveForm(ctx: Ctx, input: FormInput) {
  if (input.form_key && isStateForm(input.form_key)) throw guarded('state_forms', 'The state writes this form. Its English text cannot be changed.');
  if (/^ascmi/.test(input.consent_type)) throw fieldError('consent_type', 'ASCMI forms are written by the state.');
  try { parseTemplate(input.body); } catch (error) { throw fieldError('body', (error as Error).message); }
  const allowed = /^(agency|member)\.[a-z_]+$|^today$/; const wrong = fieldsUsed(input.body).filter((f) => !allowed.test(f));
  if (wrong.length) throw fieldError('body', `Unknown merge field: ${wrong.join(', ')}.`);
  const { form_key, in_use, ...values } = input;
  const patch = { ...values, valid_months: input.valid_months ?? null, questions: input.questions?.length ? checkQuestions(input.questions) : null, status: in_use === false ? 'draft' : 'active' };
  const saved = form_key
    ? await updateRecord(ctx, 'document_template', (await getForm(ctx.agency.id, form_key)).template_id!, patch, { system: true })
    : await createRecord(ctx, 'document_template', { ...patch, kind: 'signable', category: input.consent_type === 'release_of_information' ? 'release' : 'consent', language: 'English', font_size: input.consent_type === 'release_of_information' ? 14 : 12 }, { system: true });
  return viewForm(ctx, saved.id);
}
export async function retireForm(ctx: Ctx, key: string) {
  const form = await getForm(ctx.agency.id, key);
  if (!form.template_id) throw badRequest('The state writes this form. It cannot be retired.');
  await updateRecord(ctx, 'document_template', form.template_id, { status: 'retired' }, { system: true });
  return { ok: true };
}

export interface TranslationInput { form_key: string; language: 'spanish'; texts: Texts; source: 'translator' | 'publisher'; translator_name?: string | null; translator_qualification?: string | null; publication?: string | null }
export async function saveTranslation(ctx: Ctx, input: TranslationInput) {
  const form = await getForm(ctx.agency.id, input.form_key);
  if (form.state && input.source !== 'publisher') throw fieldError('source', 'The state translates this form. Enter the text of the state’s own Spanish edition.');
  const keys = new Set(form.entries.map((e) => e.key)); const texts = Object.fromEntries(Object.entries(input.texts).filter(([k]) => keys.has(k)).map(([k, v]) => [k, v.trim()]));
  if (texts.body) { try { parseTemplate(texts.body); } catch (error) { throw fieldError('texts.body', (error as Error).message); } const english = new Set(fieldsUsed(form.entries.find((e) => e.key === 'body')!.text)); const odd = fieldsUsed(texts.body).filter((f) => !english.has(f)); if (odd.length) throw fieldError('texts.body', `Merge field not in the English text: ${odd.join(', ')}.`); }
  await writeText(ctx, form.key, input.language, texts, input);
  await log(ctx, form, 'update', 'Spanish translation saved');
  return viewForm(ctx, form.key);
}

export interface ApproveInput { form_key: string; language: FormLanguage; approved_by: string; approved_on: string }
/** Records that a named person approved these exact words. The date and name come from the agency's own paperwork. */
export async function approveWording(ctx: Ctx, input: ApproveInput) {
  const form = await getForm(ctx.agency.id, input.form_key); const w = form.wording[input.language];
  if (form.state && input.language === 'english' && w.status === 'approved') throw badRequest('This edition of the state’s form is already in use.');
  if (input.approved_on > todayOf(ctx)) throw fieldError('approved_on', 'The approval date cannot be in the future.');
  const missing = needed(form.entries).filter((e) => !w.texts[e.key]?.trim());
  if (missing.length) throw fieldError(`texts.${missing[0]!.key}`, `${missing[0]!.label} is required.`);
  const blanks = blanksIn(w.texts); if (blanks.length) throw fieldError('texts.body', `Fill in ${blanks.join(', ')} before approving.`);
  // The same rules as any other document to sign (documents/signable.ts). The agreement to electronic records is not itself signed.
  if (!form.state && form.consent_type !== 'electronic_records') {
    const facts = { title: form.name, body: w.texts.body, summary: w.texts.summary, what_it_means: w.texts.what_it_means, check_question: w.texts.check_question, check_options: Object.keys(w.texts).filter((k) => k.startsWith('check_option_')).map((k) => w.texts[k]), check_answer: form.check_answer === null ? null : w.texts[`check_option_${form.check_answer}`], font_size: form.font_size ?? 11, release: false, questions: form.questions };
    const missing = signableMissing(facts);
    if (missing.length) throw fieldError(missing[0] === 'Summary' ? 'summary' : 'what_it_means', `Add ${missing.join(', ')} before approving.`);
  }
  if (input.language !== 'english') {
    if (w.source === 'publisher' ? !w.publication : !w.translator_name || !w.translator_qualification) throw fieldError(w.source === 'publisher' ? 'publication' : 'translator_name', w.source === 'publisher' ? 'Publication is required.' : 'Translator and qualification are required.');
    if (!form.state && form.wording.english.status !== 'approved') throw badRequest('Approve the English wording first.');
  }
  const approved = approvalHash(form.wording.english.texts, input.language === 'english' ? null : w.texts);
  await query(`insert into consent_text (agency_id, form_key, language, approved_by_name, approved_on, approved_hash, approved_user, approved_at, saved_by, saved_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$7,$8)
     on conflict (agency_id, form_key, language) do update set approved_by_name = excluded.approved_by_name, approved_on = excluded.approved_on, approved_hash = excluded.approved_hash, approved_user = excluded.approved_user, approved_at = excluded.approved_at`,
  [ctx.agency.id, form.key, input.language, input.approved_by, input.approved_on, approved, ctx.user.id, now()]);
  await log(ctx, form, 'approve', `${input.language === 'english' ? 'Wording' : 'Spanish translation'} approved by ${input.approved_by} on ${input.approved_on}`);
  return viewForm(ctx, form.key);
}

/** The member website was called an app in the starter wording of the electronic records agreement. It is a name, not a new
 *  term: agencies that have the old words get the new name, what was approved stays approved and earlier agreements stand. */
const OLD_NAMES: Array<[string, string]> = [['in the member app under Consents', 'in the member website under Consents'], ['en la aplicación para miembros, en Consentimientos', 'en el sitio web para miembros, en Consentimientos']];
export async function renameMemberWebsite(): Promise<void> {
  const renamed = (text: string) => OLD_NAMES.reduce((out, [from, to]) => out.replaceAll(from, to), text);
  const rows = await query<{ agency_id: string; id: string }>(`select t.agency_id, t.id from o_document_template t where t.consent_type = 'electronic_records' and (position($1 in t.body) > 0 or exists (select 1 from consent_text c where c.agency_id = t.agency_id and c.form_key = t.id::text and position($2 in c.texts::text) > 0))`, [OLD_NAMES[0]![0], OLD_NAMES[1]![0]]);
  for (const row of rows) {
    const before = await getForm(row.agency_id, row.id).catch(ifMissing(null));
    await query(`update o_document_template set body = replace(body, $3, $4) where agency_id = $1 and id = $2`, [row.agency_id, row.id, OLD_NAMES[0]![0], OLD_NAMES[0]![1]]);
    const [spanish] = await query<{ texts: Texts; approved_hash: string | null }>(`select texts, approved_hash from consent_text where agency_id = $1 and form_key = $2 and language = 'spanish'`, [row.agency_id, row.id]);
    if (spanish) await query(`update consent_text set texts = $3 where agency_id = $1 and form_key = $2 and language = 'spanish'`, [row.agency_id, row.id, JSON.stringify(Object.fromEntries(Object.entries(spanish.texts).map(([k, v]) => [k, renamed(v)])))]);
    const after = await getForm(row.agency_id, row.id).catch(ifMissing(null));
    for (const language of FORM_LANGUAGES) {
      if (before?.wording[language].status !== 'approved' || !after) continue;
      await query(`update consent_text set approved_hash = $4 where agency_id = $1 and form_key = $2 and language = $3`, [row.agency_id, row.id, language, approvalHash(textsOf(after.entries), language === 'english' ? null : after.wording[language].texts)]);
    }
  }
}
