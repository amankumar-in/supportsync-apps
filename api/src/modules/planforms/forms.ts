// Plan forms: a health plan's own fillable form for a member, from draft to the plan's confirmation.
//
//   draft      prefilled from verified records; staff enter the rest on the form itself
//   finalized  a named person states it is true and complete; the final copy is stored locked with its fingerprint.
//              A form with a signature line is finalized by storing the copy a person signed: software never signs.
//   sent       recorded once, with how it was sent; a second send of the same version is refused
//   acknowledged  the plan's confirmation is recorded; a form with none after the plan's window is flagged
// A mistake found after finalizing is fixed by a correction: a new version, leaving the final copy untouched.
import { addDays, agencyDay, agencyToday, dayIn } from '../../lib/agency-date.js';
import { count } from '../../lib/words.js';
import { createHash } from 'node:crypto';
import { query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { now, isAhead } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden, HttpError, fits } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import { createRecord as engineCreate, getRecord, picklistOptions, recordHistory, updateRecord as engineUpdate, type WriteOptions } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { createDocumentFromBuffer, getDocument } from '../documents/files.js';
import { readBlob } from '../documents/storage.js';
import { notify } from '../messaging/notify.js';
import { blank, editionChecks, storeBlank, storedBlanks } from './blanks.js';
import { ab133Criteria, checksCin, formProgram, loadSubject, noAgreement, refusal, transform, type Fix, type Subject } from './facts.js';
import { assistantScope } from '../assistant/scope.js';
import { fromCarePlan, goalRows } from './careplan.js';
import type { FromAssessment } from './from-own-assessment.js';
import { closedToParents } from './given-alone.js';
import { assertFillable, assessmentBehind, fillFromOwn, ownOffers, setAside } from './own-fill.js';
import { blankTasks } from '../clinical/assessment-tasks.js';
import { clearHold as clearFormHold, holdReasons, holdsForEpisode, openHolds, syncHolds, type HoldRow } from './holds.js';
import { choicesOf, ONE_OF, syncChoices } from './choice.js';
import { BY_HAND, blanksOf, HAND_KINDS, isByHand, viewByHand } from './hand.js';
import { internal } from './internal.js';
import { ruleFor } from '../programs/rules.js';
import { isMinor } from '../intake/elements.js';
import type { DisclosureCategory } from '../clinical/rules.js';
import { closeReview, closeTask, createTask, openReview } from '../clinical/common.js';
import { recordConsent } from '../clinical/consents.js';
import { planOfPayer } from '../platform-console/send-gate.js';
import { builtInSets, foreignForms, formDef, formSet, groups, needsSignedCopy, type Control, type FormDef, type FormSet } from './maps.js';
import { endsBox, neededAnswers, populationBoxes, ruleFindings } from './form-rules.js';
import { askedBoxes, boxName, cleanLabel, dayWritten, inWords, writeDay } from './names.js';
import { formByMap, freshLibrary } from './library/store.js';
import { officerFor } from '../compliance/settings.js';
import { fieldByPath } from './library/fields.js';
import { askForRule, ruleOf, rulesFor, stewardOf, type CaseRule } from './selection.js';
import { practice, routeOf, type Via } from './routes-register.js';
import { afterAnswer, afterSend, ledger, readBackProblem, whoSigns } from './steps.js';
import { fieldFacts, fill, printable, readBack, type FieldFact, type Values } from './pdf.js';

/** What staff put on the form. `by`: who gave each answer last, and when. `suggested`: answers the assistant offers; they are on no form until a person takes them. */
export interface Entries { /** A single box prints only a Yes; No and Not sure stay on record here. */ answers?: Record<string, 'no' | 'unsure'>; by?: Record<string, { name: string; at: string }>; suggested?: Record<string, { value: string; kind: 'text' | 'check'; at: string }>; /** Our own signed assessment, when the form was filled in from it (own-fill.ts). */ assessment?: FromAssessment; text: Record<string, string>; checks: Record<string, string>; attested: Record<string, { by: string; name: string; at: string }> }
export interface ControlState {
  key: string; name: string; on?: string; page: number; type: Control['type']; x: number; y: number; w: number; h: number; label: string; section?: string; date?: Control['date']; past?: true; one?: string; /** Says only that a question was asked, or who answered it: where the answer stands. */ asked?: { answer: string; question: string; who: string | null }; /** For a tick box: the words before it, which are the question when several boxes share one answer. */ asks?: string;
  /** record: prefilled and locked. entry: a person fills it. never: left for a person's signature. */
  mode: 'record' | 'entry' | 'never'; text?: string; checked?: boolean; options?: string[]; required: boolean; attests?: string; why?: string; fix?: Fix; from?: string;
}
export interface Todo { control: string; page: number; label: string; message: string; fix?: Fix; kind: 'conflict' | 'record' | 'entry' | 'print'; /** For a conflict: the fact two records disagree about. */ fact?: string }

// Every field of a plan form is read-only to the record routes. These writes happen only after this module has checked
// the person's permission and their access to the form, and they are still recorded under that person's name.
const createRecord = (ctx: Ctx, key: string, values: Record<string, unknown>) => engineCreate(ctx, key, values, { system: true });
const updateRecord = (ctx: Ctx, key: string, id: string, values: Record<string, unknown>, options: WriteOptions = {}) => engineUpdate(ctx, key, id, values, { ...options, system: true });

const emptyEntries = (): Entries => ({ text: {}, checks: {}, attested: {} });
const entriesOf = (record: RecordRow): Entries => ({ ...emptyEntries(), ...((record.entries ?? {}) as Partial<Entries>) });
const keyOf = (c: Pick<Control, 'name' | 'on'>) => (c.on ? `${c.name}|${c.on}` : c.name);
const SOURCE: Record<string, string> = { member: 'the member record', representative: 'family and helpers', caregiver: 'family and helpers', referral: 'the referral', referrer: 'the referral', authorization: 'the authorization', ecm_org: 'agency setup and the care team', payer: 'the payer' };

function need(ctx: Ctx, level: 'view' | 'edit'): void {
  if (!ctx.can(`plan_form.${level}`)) throw forbidden(level === 'view' ? 'Your role cannot open plan forms.' : 'Your role cannot work on plan forms.');
}

/** The form as it was mapped when this record was started. A newer edition or map never changes a form that is on its way. */
async function defsOf(record: RecordRow): Promise<{ set: FormSet; form: FormDef }> {
  await freshLibrary(); const key = String(record.form_set); const shipped = builtInSets().find((s) => s.key === key);
  const form = record.form_map_id ? await formByMap(String(record.form_map_id)) : shipped?.forms.find((f) => f.id === record.form_id) ?? null; const set = formSet(key) ?? shipped;
  if (!set || !form) throw conflict('This form’s field map is no longer part of the product.');
  return { set, form };
}
/** The edition in use now, when it is not the one this record was made on. */
function newerThan(record: RecordRow, form: FormDef): { number: string; sameFile: boolean } | null { const now_ = formDef(String(record.form_set), form.id); return now_ && (now_.sha256 !== form.sha256 || (now_.mapId ?? null) !== (form.mapId ?? null)) ? { number: now_.number, sameFile: now_.sha256 === form.sha256 } : null; }
/** What the plan takes: the completed copy itself, or only its own blank completed by a person. Until the plan has said so in writing, the second. */
export function pathOf(ctx: Ctx, form: FormDef, subject: Subject): 'file' | 'copy' { if (form.kind === 'consent' || practice(ctx)) return 'file'; const p = subject.payer; return ['yes', 'conditions'].includes(String(p?.form_copy ?? '')) && String(p?.form_copy_ref ?? '').trim() ? 'file' : 'copy'; }
/** Electronic signatures on a plan's form need the plan's written word. The state's consent forms allow them. */
export function esignOk(ctx: Ctx, form: FormDef, subject: Subject): boolean { if (form.kind === 'consent' || practice(ctx)) return true; const p = subject.payer; return ['yes', 'conditions'].includes(String(p?.form_esign ?? '')) && Boolean(String(p?.form_esign_ref ?? '').trim()); }

/** A form a staff member signs is signed on screen only after the plan accepted that in writing. Until then it is printed, signed by hand and uploaded (PROG-075).
 *  The button and the step ask here, so that the screen never offers what the server then refuses. */
async function ruleRefusesEsign(ctx: Ctx, form: FormDef, subject: Subject): Promise<boolean> {
  if (form.kind === 'consent' || !subject.episode) return false;
  const rule = await ruleFor(query, ctx.agency.id, subject.episode, 'esign_accepted', subject.today);
  return Boolean(rule && !(rule.value === 'yes' && rule.confirmed));
}

export interface PageProgress { page: number; questions: number; answered: number; first: string | null }
/**
 * How much of an assessment is answered, page by page. A question is a set of choices where the form expects one answer
 * (Yes or No, Always to Never). Single boxes ("check all that apply") and "if yes, explain" lines may rightly stay
 * empty, so they are not counted as unanswered.
 */
const CHECKED_FACT = /medi-cal (id|#|client)|\bcin\b|authorization (number|#)|service auth|número de (identificación|autorización)|eligib|authorized representative|parent\/guardian|\(AR\)/i;
/** Boxes only a person may tick, whatever the record says: a population of focus and an exclusion are a reviewer's finding, and the reason services end is
 *  never taken from history. The assistant leaves them empty (research CM-R06; flow phase 14). */
export function forPersonOnly(form: FormDef, c: { type: string; name: string; page: number }): boolean {
  // A consent is the member's own word. Coverage, authorization, eligibility and who represents the member come from checked records or from a person, never from a suggestion (FORM-129).
  if (form.kind === 'consent') return true;
  if (c.type !== 'check') { const box = form.controls.find((x) => x.name === c.name); return Boolean(box) && (/^(payer|authorization|representative|caregiver)\.|^member\.cin/.test(box!.source ?? '') || CHECKED_FACT.test(boxName(box!))); }
  if (form.kind === 'discontinuation') return true; const single = form.controls.filter((x) => x.name === c.name).length === 1;
  return single && (['referral', 'screening'].includes(form.kind) || (form.kind === 'care_plan' && c.page === 1));
}

/** How many of the form's answers are given: text boxes and questions with choices. A box to tick only when it applies is not a question, and a free goal row waits for a goal. */
export function answersOf(form: FormDef, controls: ControlState[]): { filled: number; total: number } {
  const given = new Map<string, boolean>(); const options = new Map<string, number>();
  for (const c of controls) { if (c.mode === 'never') continue; if (c.type === 'check') options.set(c.one ?? c.name, (options.get(c.one ?? c.name) ?? 0) + 1); const q = c.one ?? c.name; given.set(q, given.get(q) === true || (c.type === 'check' ? Boolean(c.checked) : Boolean(String(c.text ?? '').trim()))); }
  if (form.kind === 'care_plan') for (const row of goalRows(form)) if (!given.get(row.goal) && !given.get(row.action)) for (const n of [row.goal, row.action, row.date, ...row.boxes.map((x) => x.name)]) given.delete(n);
  const asked = [...given].filter(([n]) => options.get(n) === undefined || options.get(n)! > 1); return { filled: asked.filter(([, v]) => v).length, total: asked.length };
}
export function progressOf(form: FormDef, controls: ControlState[]): PageProgress[] {
  if (form.kind !== 'assessment') return [];
  const pages = new Map<number, PageProgress>();
  const sets = new Map<string, ControlState[]>();
  for (const c of controls) if (c.type === 'check' && c.mode !== 'never') sets.set(c.one ?? c.name, [...(sets.get(c.one ?? c.name) ?? []), c]);
  for (const list of sets.values()) {
    if (list.length < 2) continue;
    const page = list[0]!.page;
    const at = pages.get(page) ?? { page, questions: 0, answered: 0, first: null };
    at.questions += 1;
    if (list.some((c) => c.checked)) at.answered += 1; else at.first ??= list[0]!.key;
    pages.set(page, at);
  }
  return [...pages.values()].sort((a, b) => a.page - b.page);
}
const unanswered = (pages: PageProgress[]) => pages.reduce((n, p) => n + p.questions - p.answered, 0);

const PERMISSION: Record<string, string> = { HOUSING: 'Housing information', MENTAL_HEALTH: 'Mental health information', SUD_PART2: 'Substance use disorder treatment information', HIV: 'HIV test results', GENETIC: 'Genetic test results', IDD: 'Intellectual and developmental disability information', contact: 'Contact by text or phone call', contactHow: 'Text, phone call, or both' };

/** The fact a control asks for. A box that asks for a caregiver may name one; every other box for a representative needs legal authority. */
export const factPath = (c: Control): string => { const path = (c.source ?? '').split('=')[0]!; return path.startsWith('representative.') && /caregiver|cuidador/i.test(c.label) ? path.replace('representative.', 'caregiver.') : path; };
/** The boxes of a form that name someone beside the member. */
const namesHelper = (form: FormDef) => form.controls.filter((c) => c.source?.startsWith('representative.'));

/** What each control holds for this case: record facts where verified, what staff entered elsewhere. */
export function compute(form: FormDef, subject: Subject, entries: Entries): { values: Values; controls: ControlState[]; todo: Todo[] } {
  const values: Values = { text: {}, checks: {} };
  const controls: ControlState[] = [];
  const todo: Todo[] = [];
  const byGroup = groups(form);
  const pathOf = factPath;
  const fromRecord = (c: Control) => c.fill === 'record' && Boolean(c.source) && subject.facts[pathOf(c)] !== undefined;
  // A group of choices is prefilled only when every choice in it comes from a record.
  const groupFromRecord = (c: Control) => (byGroup.get(c.name) ?? [c]).every(fromRecord);

  const ends = endsBox(form); const asked = askedBoxes(form.controls.map((c) => ({ name: c.name, type: c.type, label: boxName(c), ...(c.section ? { section: c.section } : {}), ...(c.asks ? { asks: c.asks } : {}), ...(c.one ? { one: c.one } : {}) })));
  for (const c of form.controls) {
    const base = { key: keyOf(c), name: c.name, ...(c.on ? { on: c.on } : {}), page: c.page, type: c.type, x: c.x, y: c.y, w: c.w, h: c.h, label: boxName(c), required: c.label.includes('*') || (c.type === 'text' && c.name === ends), ...(c.extra ? { extra: true as const } : {}), ...(c.asks ? { asks: c.asks } : !c.title && c.type === 'check' && c.labelRight && c.label ? { asks: c.label } : {}), ...(c.section ? { section: c.section } : {}), ...(c.date ? { date: c.date, ...(c.past ? { past: true as const } : {}) } : {}), ...(c.one ? { one: c.one } : {}), ...(c.attests ? { attests: c.attests } : {}), ...(asked.has(c.name) ? { asked: asked.get(c.name)! } : {}) };
    const title = cleanLabel(base.label) || c.name;
    if (c.type === 'signature' || c.fill === 'never') { controls.push({ ...base, mode: 'never', why: c.byHand ?? 'Filled in by the signer on the final copy. Software never signs.' }); continue; }
    const recordMode = c.type === 'check' ? groupFromRecord(c) : fromRecord(c);
    if (!recordMode) {
      if (c.type === 'text') {
        const text = entries.text[c.name] ?? '';
        const day = text && c.date ? dayWritten(text, c.date) : null;
        if (text && c.date && (!day || (c.past && day > subject.today))) todo.push({ control: base.key, page: c.page, label: title, message: day ? 'Date can’t be in the future.' : 'This is not a date. Choose the day.', kind: 'entry' });
        if (text) values.text[c.name] = text;
        else if (base.required || c.preset) todo.push({ control: base.key, page: c.page, label: title, message: c.preset ? 'The blank form came prefilled here, so it was cleared. Fill it in if true.' : c.name === ends ? 'The plan needs the day services are to end.' : 'The form marks this as required.', kind: 'entry' });
        controls.push({ ...base, mode: 'entry', text, ...(c.options ? { options: c.options } : {}) });
      } else {
        const checked = Boolean(c.on) && entries.checks[c.name] === c.on;
        if (checked) values.checks[c.name] = c.on!; else if (c.preset && !entries.checks[c.name]) todo.push({ control: base.key, page: c.page, label: title, message: 'The blank form came with this box checked, so it was cleared. Check it if true.', kind: 'entry' });
        controls.push({ ...base, mode: 'entry', checked });
      }
      continue;
    }
    const path = pathOf(c);
    const fact = subject.facts[path]!;
    const from = SOURCE[path.split('.')[0]!] ?? 'a record';
    if (c.type === 'text') {
      let text = ''; let why = fact.ok ? undefined : fact.why;
      if (fact.ok) {
        const t = transform(c.transform ?? 'text', fact.value, checksCin(subject));
        if (t.problem && t.problem !== 'missing') why = `“${String(fact.value)}” ${t.problem}.`;
        text = t.text;
      }
      if (text) values.text[c.name] = text;
      // Listed when a recorded value cannot be used, when two records disagree, or when the form requires the fact.
      // A control repeated on every page (a header) is listed once.
      if (!text && why && (fact.conflict || fact.value !== null || base.required) && !todo.some((t) => t.label === title && t.message === why)) todo.push({ control: base.key, page: c.page, label: title, message: why, fix: fact.fix, kind: fact.conflict ? 'conflict' : 'record', ...(fact.conflict ? { fact: path } : {}) });
      controls.push({ ...base, mode: 'record', text, from, ...(why && !text ? { why } : {}), ...(fact.fix ? { fix: fact.fix } : {}) });
    } else {
      const want = (c.source ?? '').split('=')[1] ?? 'true';
      const have = fact.value === null ? null : typeof fact.value === 'boolean' ? String(fact.value) : String(fact.value);
      const checked = fact.ok && have === want;
      if (checked) values.checks[c.name] = c.on!;
      controls.push({ ...base, mode: 'record', checked, from, ...(!fact.ok && fact.why ? { why: fact.why } : {}), ...(fact.fix ? { fix: fact.fix } : {}) });
    }
  }
  // One line per prefilled group of choices that could not be answered from the records.
  for (const [name, list] of byGroup) {
    const head = list[0]!;
    if (!groupFromRecord(head) || values.checks[name]) continue;
    const fact = subject.facts[pathOf(head)]!;
    const required = list.some((c) => c.label.includes('*'));
    if (!fact.ok && fact.why && (required || fact.value !== null || fact.conflict)) todo.push({ control: keyOf(head), page: head.page, label: cleanLabel(head.asks ?? boxName(head)) || name, message: fact.why, fix: fact.fix, kind: fact.conflict ? 'conflict' : 'record' });
  }
  // A consent form asks the member for every permission: an answer nobody marked is missing, not a "no".
  for (const [permission, at] of Object.entries(form.choices ?? {})) {
    if (entries.checks[at.control]) continue;
    const contact = form.choices?.contact;
    if (permission === 'contactHow' && !(contact?.yes && entries.checks[contact.control] === contact.yes)) continue;
    const control = form.controls.find((c) => c.name === at.control);
    todo.push({ control: control ? keyOf(control) : at.control, page: control?.page ?? 1, label: PERMISSION[permission] ?? permission, message: 'Mark the member’s answer.', kind: 'entry' });
  }
  // What the form cannot go without, whatever its file marks with a star: listed once, at its first box.
  for (const need of neededAnswers(form)) {
    const answered = need.boxes.some((c) => c.type === 'text' ? Boolean(values.text[c.name]) : c.on ? values.checks[c.name] === c.on : Boolean(values.checks[c.name]));
    const head = need.boxes[0]!;
    if (!answered && !todo.some((t) => need.boxes.some((c) => keyOf(c) === t.control))) todo.push({ control: keyOf(head), page: head.page, label: need.label, message: need.message, kind: 'entry' });
  }
  return { values, controls, todo };
}

// ---------- What can be made for a case ----------

/** Versions of one form belong together when they are for the same referral (referral forms), else the same case. */
const caseKey = (r: Record<string, unknown>) =>
  r.form_kind === 'referral' && r.referral_id ? `r:${String(r.referral_id)}` : r.episode_id ? `e:${String(r.episode_id)}` : r.member_id ? `m:${String(r.member_id)}` : `r:${String(r.referral_id)}`;
const subjectKey = (s: Subject, form: FormDef) => caseKey({ form_kind: form.kind, referral_id: s.referral?.id, episode_id: s.episode?.id, member_id: s.member?.id });
/** The member, episode and referral a form is tied to, filled in as the case gains them. */
const ties = (s: Subject, record: RecordRow) => ({ member_id: record.member_id ?? s.member?.id ?? null, episode_id: record.episode_id ?? s.episode?.id ?? null, referral_id: record.referral_id ?? s.referral?.id ?? null });

const summary = (r: RecordRow) => ({
  id: String(r.id), number: r.number, formId: r.form_id, title: r.form_title, version: Number(r.version ?? 1), status: String(r.status),
  finalizedAt: r.finalized_at ?? null, sentAt: r.sent_at ?? null, acknowledgeBy: r.acknowledge_by ?? null, acknowledgedAt: r.acknowledged_at ?? null, finalKind: r.final_kind ?? null,
});

async function chainFor(ctx: Ctx, where: { memberId?: string | null; referralId?: string | null; episodeId?: string | null }): Promise<RecordRow[]> {
  const clauses: string[] = []; const params: unknown[] = [ctx.agency.id];
  if (where.memberId) { params.push(where.memberId); clauses.push(`member_id = $${params.length}`); }
  if (where.referralId) { params.push(where.referralId); clauses.push(`referral_id = $${params.length}`); }
  if (where.episodeId) { params.push(where.episodeId); clauses.push(`episode_id = $${params.length}`); }
  if (!clauses.length) return [];
  return query<RecordRow>(`select * from o_plan_form where agency_id = $1 and deleted_at is null and (${clauses.join(' or ')}) order by created_at desc`, params);
}

const f_kinds = (kind: string) => kind.split(',');

/** The plan's forms for a member, referral or episode: which apply, why the others do not, and what exists already. */
export async function options(ctx: Ctx, ref: { memberId?: string | null; referralId?: string | null; episodeId?: string | null; kind?: string | null }) {
  need(ctx, 'view');
  if (!ref.memberId && !ref.referralId && !ref.episodeId) throw badRequest('Choose a member, a referral or a case.');
  const subject = await loadSubject(ctx, ref);
  const existing = await chainFor(ctx, { memberId: subject.member ? String(subject.member.id) : null, referralId: subject.referral ? String(subject.referral.id) : null, episodeId: subject.episode ? String(subject.episode.id) : null });
  const checks = new Map((await editionChecks()).map((c) => [`${c.form_set}/${c.form_id}`, c]));
  const kept = await storedBlanks();
  const rules = await rulesFor(ctx, subject); await askForRule(ctx, subject);
  // A plan's forms for other programs are not of interest on this case.
  const forms = subject.sets.flatMap((set) => set.forms.map((form) => ({ set, form }))).filter(({ set, form }) => (!ref.kind || f_kinds(ref.kind).includes(form.kind)) && form.kind !== ('reference' as string) && (!subject.program || !formProgram(form, set) || formProgram(form, set) === subject.program)).map(({ set, form }) => {
    const versions = existing.filter((r) => r.form_set === set.key && r.form_id === form.id && caseKey(r) === subjectKey(subject, form));
    const check = checks.get(`${set.key}/${form.id}`);
    return {
      plan: set.plan, statewide: set.statewide === true, set: set.key, url: form.url, blankKept: kept.has(form.sha256), hash: form.sha256.slice(0, 8), mapVersion: form.mapVersion ?? 1, ...neededOf(form, ruleOf(rules, form)),
      id: form.id, title: form.title, number: form.number, language: form.language, kind: form.kind, phase: form.phase, purpose: form.purpose, channel: form.channel, pages: form.pages,
      hasSignature: needsSignedCopy(form), refusal: refusal(subject, form),
      edition: check && !check.matches ? 'changed' : 'current', versions: versions.map(summary),
    };
  });
  // Of the editions of one form, the one in the member's language comes first. No form is ever translated here.
  const speaks = String(subject.member?.written_language ?? subject.member?.spoken_language ?? '').toLowerCase(); const inLanguage = (l: string) => Boolean(speaks) && l.toLowerCase().includes(speaks); forms.sort((a, b) => (a.set === b.set && a.kind === b.kind && a.number === b.number ? Number(inLanguage(b.language)) - Number(inLanguage(a.language)) : 0));
  // One form of a kind is the plan's form. When none or several fit, a named person has a task to settle it.
  const choices = choicesOf(subject, ref.kind ? f_kinds(ref.kind) : ONE_OF); const live = (kind: string) => existing.some((r) => r.form_kind === kind && !['superseded', 'cancelled'].includes(String(r.status)));
  if (ctx.can('plan_form.edit')) await syncChoices(ctx, subject, choices, live);
  // A form the plan asks for that is not in the library: it is named, never passed over.
  const absent = rules.filter((r) => (!ref.kind || f_kinds(ref.kind).includes(r.kind)) && r.requirement !== 'optional' && !forms.some((f) => ruleOf([r], f as unknown as FormDef))).map((r) => ({ kind: r.kind, name: r.formName ?? r.formKey, requirement: r.requirement, source: r.source, dueWords: r.dueWords, rule: r.code, proposed: r.proposed }));
  return {
    choices: choices.filter((c) => c.state !== 'one' && !live(c.kind) && (c.kind !== 'discontinuation' || subject.episode?.stage === 'closing') && (c.kind !== 'authorization' || subject.episode)),
    absent,
    plan: subject.set?.plan ?? subject.sets[0]?.plan ?? null, accepted: subject.set?.accepted ?? false, acceptanceNote: subject.set?.acceptanceNote ?? null, retrieved: subject.set?.retrieved ?? null,
    payer: subject.payer ? { id: subject.payer.id, name: subject.payer.name } : null,
    member: subject.member ? { id: subject.member.id, name: `${String(subject.member.first_name)} ${String(subject.member.last_name)}` } : null,
    referralId: subject.referral?.id ?? null, episodeId: subject.episode?.id ?? null, identity: subject.identity, age: subject.age, canEdit: ctx.can('plan_form.edit'), forms,
    // The plan's own forms worked by hand: the blanks kept for this payer, and what was made with them for this case.
    hand: subject.payer ? { blanks: (await blanksOf(ctx.agency.id, String(subject.payer.id))).map((b) => ({ id: b.id, title: b.title, kind: b.kind, kind_label: HAND_KINDS[b.kind], edition: b.edition })), forms: existing.filter((r) => r.form_set === BY_HAND && r.status !== 'cancelled' && !existing.some((x) => x.correction_of_id === r.id && x.status !== 'cancelled')).map((r) => ({ ...summary(r), kind: r.form_kind, answer: r.answer ?? null, answerBy: r.answer_by ?? null })) } : null,
  };
}

/** Every form of a health plan that was started for a member and still counts, whichever case or plan it was for, with who finished it: what a list needs so that a form can always be found again. */
export async function startedFor(ctx: Ctx, ref: { memberId: string }) {
  need(ctx, 'view'); await getRecord(ctx, 'member', ref.memberId);
  const rows = (await chainFor(ctx, { memberId: ref.memberId })).filter((r) => !['superseded', 'cancelled'].includes(String(r.status)));
  const plans = new Map((await query<{ id: string; name: string }>('select id, name from o_payer where agency_id = $1 and id = any($2::uuid[])', [ctx.agency.id, [...new Set(rows.map((r) => r.payer_id).filter(Boolean))]])).map((p) => [String(p.id), p.name]));
  const staff = new Map((await query<{ id: string; name: string }>('select id, name from "user" where id = any($1::text[])', [rows.map((r) => r.finalized_by).filter(Boolean)])).map((u) => [u.id, u.name]));
  return { forms: rows.map((r) => ({ ...summary(r), kind: String(r.form_kind), plan: plans.get(String(r.payer_id)) ?? null, byHand: r.form_set === BY_HAND, episodeId: r.episode_id ?? null, answer: r.answer ?? null, signedBy: (r.signer_name as string | null) ?? staff.get(String(r.finalized_by)) ?? null })) };
}

/** Whether the form is needed, by when and where that is written: what was approved with its map, else the plan's selection rule. */
const neededOf = (form: FormDef, rule: CaseRule | null) => ({
  requirement: form.requirement ?? rule?.requirement ?? null, requirementSource: form.requirementSource ?? rule?.source ?? null, rule: rule?.code ?? null, ruleProposed: rule?.proposed ?? false, ruleNote: rule?.note ?? null, due: rule?.due ?? null, dueWords: rule?.dueWords ?? null,
});

/** The plan's rule on language editions. Until the plan has said which it takes, only the English edition is used for a real member (PROG-011). */
async function editionProblem(ctx: Ctx, subject: Subject, form: FormDef): Promise<string | null> {
  if (!practice(ctx) && form.kind !== 'consent' && subject.payer && subject.sets.some((s) => s.planId && s.forms.includes(form)) && foreignForms(subject.payer, await planOfPayer(ctx.agency, String(subject.payer.id)))) return `${String(subject.payer.name)} has not confirmed that it takes another plan’s forms. Record its written confirmation on the payer.`;
  if (!subject.episode || form.language.includes('English')) return null; const rule = await ruleFor(query, ctx.agency.id, subject.episode, 'form_language', subject.today); if (rule?.value === 'english') return 'This plan accepts only the English edition of its forms.';
  return rule && !rule.value && form.kind !== 'consent' && !practice(ctx) ? 'The plan has not said which language editions it takes. Use the English edition, or record the plan’s answer in the program’s rules.' : null;
}

/** Opens the working draft of a form for a case, making it when there is none. */
export async function start(ctx: Ctx, input: { formId: string; /** Why this one, when more than one form of the plan fits. */ reason?: string | null; memberId?: string | null; referralId?: string | null; episodeId?: string | null }) {
  need(ctx, 'edit');
  const subject = await loadSubject(ctx, input);
  const set = subject.sets.find((x) => x.forms.some((f) => f.id === input.formId)) ?? null;
  const form = set?.forms.find((f) => f.id === input.formId);
  if (!set || !form) throw badRequest(subject.payer ? `${String(subject.payer.name)} has no such form here.` : 'No payer is on this case, so the plan’s forms do not apply yet.');
  const no = refusal(subject, form) ?? (await editionProblem(ctx, subject, form));
  if (no) throw conflict(no);
  const open = (await chainFor(ctx, { memberId: subject.member ? String(subject.member.id) : null, referralId: subject.referral ? String(subject.referral.id) : null, episodeId: subject.episode ? String(subject.episode.id) : null }))
    .filter((r) => r.form_set === set.key && r.form_id === form.id && caseKey(r) === subjectKey(subject, form) && !['superseded', 'cancelled'].includes(String(r.status)));
  if (open[0]) return { id: String(open[0].id), created: false };
  const several = set.planId ? choicesOf(subject, [form.kind]).find((c) => c.state === 'several' && c.forms.includes(form.id)) : undefined; if (several && !input.reason?.trim()) throw new HttpError(409, 'choose_form', `${several.why} Say why it is this one.`);
  await blank(set, form);
  const record = await createRecord(ctx, 'plan_form', internal({
    choice_reason: several ? fits(input.reason!.trim(), 500, 'reason') : null,
    form_set: set.key, form_id: form.id, form_title: form.title, form_number: form.number || null, form_kind: form.kind,
    member_id: subject.member?.id ?? null, referral_id: subject.referral?.id ?? null, episode_id: subject.episode?.id ?? null, payer_id: subject.payer!.id, authorization_id: form.needsAuth ? subject.authorization?.id ?? null : null,
    version: 1, status: 'draft', entries: emptyEntries(), blank_sha256: form.sha256, form_map_id: form.mapId ?? null, form_map_version: form.mapVersion ?? 1,
  }));
  await askForHelper(ctx, subject, form); await syncChoices(ctx, subject, choicesOf(subject, [form.kind]), () => true);
  return { id: String(record.id), created: true };
}

/** A form that asks for a parent, guardian or caregiver nobody may be named as yet: one task on the member says whose authority is missing, and closes by itself (MEMB-065). */
async function askForHelper(ctx: Ctx, subject: Subject, form: FormDef, start = true): Promise<void> {
  const box = namesHelper(form).find((c) => c.source === 'representative.name'); if (!subject.member || !box) return; const key = `plan_form_helper:${String(subject.member.id)}`; const gap = subject.facts[factPath(box)];
  // Nothing to supply where nobody may be named at all, or somebody is.
  if (!subject.helper || subject.member.is_minor_consent === true || subject.member.safety_hold === true) { await closeTask(ctx, key); return; }
  // A caregiver may stand in this form's boxes; another form may still need the authority, so its task stays.
  if (!start || !gap || gap.ok || !gap.why) return;
  await createTask(ctx, { subject: subject.helper.name ? `Check the authority of ${subject.helper.name} to act for the member` : 'Add the member’s parent or guardian and check their authority', description: `${form.title} asks for a parent, guardian or caregiver. ${gap.why} The boxes stay blank until then.`, type: 'follow_up', due_date: agencyToday(ctx),
    // Who is missing is found by the care team; whether a person's authority holds is for the privacy officer.
    assignee_id: (subject.helper.name ? await officerFor(ctx.agency.id) : null) ?? String(subject.episode?.care_manager_id ?? subject.member.care_manager_id ?? ctx.user.id), member_id: String(subject.member.id), episode_id: subject.episode ? String(subject.episode.id) : null, source: 'Plan form', source_key: key });
}
/** Who the form names beside the member, or why nobody, to be read before it goes out. */
function namedOn(form: FormDef, controls: ControlState[]): { name: string | null; why: string | null; fix?: Fix } | null {
  const box = namesHelper(form).find((c) => c.source === 'representative.name'); const at = box && controls.find((c) => c.name === box.name); if (!at) return null;
  const more = namesHelper(form).filter((c) => c.source !== 'representative.name').flatMap((c) => { const x = controls.find((k) => k.name === c.name); return x?.text ? [x.text] : []; });
  return at.text ? { name: [at.text, ...more].join(', '), why: null } : at.why ? { name: null, why: at.why, ...(at.fix ? { fix: at.fix } : {}) } : null;
}

/** Adds a blank a person downloaded from the publisher. Anyone who works on these forms may add it: the fingerprint
 *  decides whether it is accepted. */
export async function addBlank(ctx: Ctx, setKey: string, formId: string, bytes: Buffer) {
  need(ctx, 'edit');
  const set = formSet(setKey); const form = set ? formDef(set.key, formId) : null;
  if (!set || !form) throw badRequest('This form isn’t recognized.');
  await storeBlank(set, form, bytes, ctx.user.name);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', summary: `Added the blank for ${form.title} (${form.number})`, ip: ctx.ip, userAgent: ctx.userAgent });
  return { ok: true };
}

// ---------- One form ----------

const facts = new Map<string, Record<string, FieldFact>>();
async function limits(set: FormSet, form: FormDef): Promise<Record<string, FieldFact>> {
  const key = `${set.key}/${form.id}`;
  if (!facts.has(key)) facts.set(key, await fieldFacts(await blank(set, form)));
  return facts.get(key)!;
}

export async function load(ctx: Ctx, id: string): Promise<{ record: RecordRow; set: FormSet; form: FormDef; subject: Subject }> {
  need(ctx, 'view');
  const record = await getRecord(ctx, 'plan_form', id);
  if (record.form_set === BY_HAND) throw conflict('This form is completed manually. Record its steps on the form.');
  const { set, form } = await defsOf(record);
  const subject = await loadSubject(ctx, { memberId: record.member_id as string | null, referralId: record.referral_id as string | null, episodeId: record.episode_id as string | null });
  // The notice a plan wants before services end stands with its selection rules.
  if (form.kind === 'discontinuation') { const days = (await rulesFor(ctx, subject)).find((r) => r.kind === 'discontinuation')?.noticeDays; if (days) return { record, set, form: { ...form, noticeDays: days }, subject }; }
  return { record, set, form, subject };
}

/** A final form shows what was on it when it was finalized, not what the records say today. */
function frozen(form: FormDef, record: RecordRow): { values: Values; controls: ControlState[] } {
  const kept = (record.record_values ?? {}) as { values?: Values; controls?: ControlState[] };
  const values = kept.values ?? { text: {}, checks: {} };
  const controls = (kept.controls ?? []).length ? kept.controls! : form.controls.map((c) => ({ key: keyOf(c), name: c.name, ...(c.on ? { on: c.on } : {}), page: c.page, type: c.type, x: c.x, y: c.y, w: c.w, h: c.h, label: boxName(c), required: false, mode: 'never' as const }));
  return { values, controls };
}

interface HistoryRow { id: number; at: string; user_id: string | null; user_name: string | null; action: string; summary: string | null; changes: Record<string, { from: unknown; to: unknown }> | null; reason: string | null }
const STATUS_STORY: Record<string, string> = { finalized: 'Finalized', sent: 'Recorded as sent to the plan', acknowledged: 'Recorded the plan’s confirmation', superseded: 'Replaced by a correction', cancelled: 'Draft canceled' };

/** The audit trail in plain words, newest first, with a run of saves by one person shown once. */
function story(rows: HistoryRow[]) {
  const out: Array<{ id: number; at: string; user_name: string | null; action: string; summary: string; reason: string | null }> = [];
  for (const h of rows) {
    const to = h.changes?.status?.to;
    const summary = h.summary ?? (h.action === 'create' ? 'Draft started' : typeof to === 'string' && STATUS_STORY[to] ? STATUS_STORY[to]! : h.changes?.entries ? 'Entries saved' : h.action === 'update' ? 'Updated' : h.action);
    const last = out[out.length - 1];
    if (last && summary === 'Entries saved' && last.summary === 'Entries saved' && last.user_name === h.user_name) continue;
    out.push({ id: h.id, at: h.at, user_name: h.user_name, action: h.action, summary, reason: h.reason });
  }
  return out;
}

export async function view(ctx: Ctx, id: string) {
  const { record, set, form, subject } = await load(ctx, id);
  const draft = record.status === 'draft';
  const live = draft ? compute(form, subject, entriesOf(record)) : null;
  const shown = live ?? frozen(form, record);
  const versions = (await query<RecordRow>(`select * from o_plan_form where agency_id = $1 and deleted_at is null and form_set = $2 and form_id = $3 order by version desc, created_at desc`, [ctx.agency.id, record.form_set, record.form_id]))
    .filter((r) => caseKey(r) === caseKey(record));
  const names = new Map((await query<{ id: string; name: string }>(`select id, name from "user" where id = any($1::text[])`, [[record.finalized_by, record.sent_by, record.acknowledged_by, record.created_by, record.billing_by].filter(Boolean)])).map((u) => [u.id, u.name]));
  const reviewNames = new Map((await query<{ id: string; name: string }>(`select id, name from "user" where id = any($1::text[])`, [[record.reviewed_by, record.review_requested_by].filter(Boolean)])).map((u) => [u.id, u.name]));
  const ackDays = Number(subject.payer?.form_ack_days) > 0 ? Number(subject.payer!.form_ack_days) : null;
  const today = agencyToday(ctx);
  const signing = needsSignedCopy(form) ? await signingOf(ctx.agency.id, id) : null; const rules = live ? ruleFindings(form, live.values, today) : []; const holds = await openHolds(String(record.id)); const no = draft ? refusal(subject, form) : null; const path = pathOf(ctx, form, subject);
  const spoken = String(subject.member?.written_language ?? subject.member?.spoken_language ?? '');
  const languageLabel = spoken && spoken !== 'english' ? (await picklistOptions(ctx.agency.id, 'language')).find((o) => o.value === spoken)?.label ?? spoken : null;
  return {
    signing: signing ? { requestId: signing.id, status: signing.status, documentId: signing.signed_document_id, documentName: signing.signed_name, signers: signing.signers, signedOn: signing.completed_at ? dayIn(ctx.agency.timezone, new Date(signing.completed_at)) : null, current: !live || signing.payload?.values === fingerprint(live.values) } : null,
    memberLanguage: languageLabel && !form.language.toLowerCase().includes(languageLabel.toLowerCase()) ? languageLabel : null,
    id: record.id, number: record.number, version: Number(record.version ?? 1), status: record.status,
    form: { id: form.id, title: form.title, number: form.number, language: form.language, pages: form.pages, purpose: form.purpose, channel: form.channel, kind: form.kind, hasSignature: needsSignedCopy(form), url: form.url, consent: form.kind === 'consent' ? { tied: form.tied?.permissions ?? [] } : null },
    plan: { name: set.plan, accepted: set.accepted, acceptanceNote: set.acceptanceNote, retrieved: set.retrieved, ackDays },
    member: subject.member ? { id: subject.member.id, name: `${String(subject.member.first_name)} ${String(subject.member.last_name)}`, number: subject.member.number } : null,
    referral: subject.referral ? { id: subject.referral.id, number: subject.referral.number } : null,
    episode: subject.episode ? { id: subject.episode.id, number: subject.episode.number } : null,
    identity: subject.identity, refusal: no, /** Not shown to parents and helpers: it holds what a young person said in private. */ closed: Boolean(subject.member) && closedToParents(record, subject.member!.date_of_birth),
    // One word for where a draft stands, worked out in this order.
    state: !draft ? null : no || holds.length || live!.todo.some((t) => t.kind === 'conflict') || rules.some((r) => r.level === 'hold') ? 'hold' : live!.todo.length ? 'needs_staff' : shown.controls.filter((c) => c.mode === 'entry').length > 20 && !shown.controls.some((c) => c.mode === 'entry' && (c.text || c.checked)) ? 'body_open' : 'ready',
    rules, newer: draft || record.status === 'finalized' ? newerThan(record, form) : null, path, esign: esignOk(ctx, form, subject) && !(await ruleRefusesEsign(ctx, form, subject)), practice: practice(ctx), route: subject.payer ? await routeOf(ctx, String(subject.payer.id)) : null, conditions: subject.payer?.form_copy === 'conditions' ? subject.payer.form_copy_note ?? null : null, portal: subject.payer?.provider_portal_url ?? null,
    map: { version: Number(record.form_map_version ?? 1), hash: String(record.blank_sha256 ?? form.sha256) }, exception: record.route_exception ?? null, editionReason: record.edition_reason ?? null,
    answer: record.answer ? { value: record.answer, on: record.answered_on, reference: record.answer_reference, note: record.answer_note } : null, answerBy: record.answer_by ?? null, answerLate: record.status === 'acknowledged' && !record.answer && Boolean(record.answer_by) && String(record.answer_by instanceof Date ? record.answer_by.toISOString() : record.answer_by).slice(0, 10) < today,
    named: namedOn(form, shown.controls), controls: shown.controls, answers: answersOf(form, shown.controls), progress: progressOf(form, shown.controls), todo: live?.todo ?? [], limits: await limits(set, form), enteredBy: entriesOf(record).by ?? {}, ...(await assessmentBehind(ctx, form, subject, entriesOf(record), draft)), suggestions: draft ? [...ownOffers(form, entriesOf(record)), ...(await closingOffers(ctx, form, subject, entriesOf(record))), ...populationOffers(form, subject, entriesOf(record)), ...suggestionsOf(form, subject, entriesOf(record), shown.controls) ] : [], attested: entriesOf(record).attested,
    basis: draft ? null : (record.record_values as { basis?: BoxBasis[] } | null)?.basis ?? null, said: entriesOf(record).answers ?? {},
    final: record.final_document_id ? { documentId: record.final_document_id, sha256: record.final_sha256, at: record.finalized_at, by: names.get(String(record.finalized_by)) ?? null, signedHow: record.signed_how, statement: record.attestation, kind: record.final_kind ?? null, signer: record.signer_name ?? null, credential: record.signer_credential ?? null, signedAt: record.signed_at ?? null } : null,
    sent: record.sent_at ? { at: record.sent_at, by: names.get(String(record.sent_by)) ?? null, via: record.sent_via, reference: record.sent_reference, acknowledgeBy: record.acknowledge_by, late: !record.acknowledged_at && Boolean(record.acknowledge_by) && String(record.acknowledge_by).slice(0, 10) < today } : null,
    acknowledged: record.acknowledged_at ? { at: record.acknowledged_at, by: names.get(String(record.acknowledged_by)) ?? null, reference: record.ack_reference } : null,
    billing: record.form_kind === 'assessment' ? { status: (record.billing_status as string | null) ?? null, at: record.billing_at ?? null, by: names.get(String(record.billing_by)) ?? null, note: (record.billing_note as string | null) ?? null } : null,
    review: needsReview(form) ? { status: (record.review_status as string | null) ?? null, by: reviewNames.get(String(record.reviewed_by)) ?? null, requestedBy: reviewNames.get(String(record.review_requested_by)) ?? null, at: record.reviewed_at ?? null, comment: record.review_comment ?? null, unansweredReason: (record.unanswered_reason as string | null) ?? null } : null,
    holds: holds.map((h) => ({ id: h.id, code: h.code, reason: h.reason, clearsWhen: h.clears_when, openedAt: h.opened_at })),
    correction: record.correction_of_id ? { of: record.correction_of_id, reason: record.correction_reason } : null,
    versions: versions.map(summary), history: story(await recordHistory(ctx, 'plan_form', id) as unknown as HistoryRow[]),
    can: { edit: ctx.can('plan_form.edit') && draft && record.review_status !== 'pending', act: ctx.can('plan_form.edit'), finalize: ctx.can('plan_form.finalize'), send: ctx.can('plan_form.send'), reroute: ctx.can('plan_form.reroute'), billing: ctx.can('billing.submit') && record.form_kind === 'assessment' && !['superseded', 'cancelled'].includes(String(record.status)), resolve: ctx.can('notes.cosign'), review: ctx.can('notes.cosign') && record.review_status === 'pending' && record.review_requested_by !== ctx.user.id, withdraw: ctx.can('plan_form.edit') && draft && record.review_status === 'pending' && record.review_requested_by === ctx.user.id },
  };
}

export interface FormSuggestion { id: string; control: string; page: number; label: string; value: string; now: string | null; from: string; take: boolean; fix?: Fix; /** What it was worked out from. */ why?: string; /** A box to check. */ check?: boolean }
/** What other records say differently, and what the assistant offers. None of it holds the form up, and none of it is on the form. */
function suggestionsOf(form: FormDef, subject: Subject, entries: Entries, controls: ControlState[]): FormSuggestion[] {
  const out: FormSuggestion[] = [];
  for (const s of subject.suggestions) {
    const box = form.controls.find((c) => c.fill === 'record' && (factPath(c) === s.path || (s.path === 'member.full_name' && /^member\.(first|last)$/.test(factPath(c))) || (s.path === 'member.address.full' && factPath(c).startsWith('member.address.') && !/no_fixed|frequent/.test(factPath(c)))));
    if (box) out.push({ id: `record:${s.path}:${s.from}`, control: keyOf(box), page: box.page, label: s.label, value: s.value, now: s.now, from: s.from, take: s.take, fix: s.fix });
  }
  for (const [name, x] of Object.entries(entries.suggested ?? {})) {
    const c = controls.find((k) => k.name === name && (x.kind === 'text' || k.on === x.value)); if (!c || c.mode !== 'entry') continue;
    out.push({ id: `assistant:${name}`, control: c.key, page: c.page, label: cleanLabel(c.asks ?? c.label) || name, value: x.kind === 'check' ? cleanLabel(c.label) || x.value : x.value, now: x.kind === 'text' ? entries.text[name] ?? null : null, from: 'the assistant', take: true });
  }
  return out;
}

/** The populations of focus that were confirmed on the case and are not checked on the form: offered beside their box. A person with the right to check it takes one over; nothing checks it by itself. */
function populationOffers(form: FormDef, subject: Subject, entries: Entries): FormSuggestion[] {
  const list = (raw: unknown) => (Array.isArray(raw) ? raw : []).map(String);
  // Confirmed on the case, or met on the referral's checklist before there is a case.
  const confirmed = new Set([...list(subject.episode?.populations_confirmed), ...list(subject.referral?.populations_met)]); if (!confirmed.size) return [];
  return populationBoxes(form).filter((p) => p.box.on && p.box.fill !== 'never' && p.means.some((m) => confirmed.has(m)) && entries.checks[p.box.name] !== p.box.on)
    .map((p) => ({ id: `population:${p.box.name}`, control: keyOf(p.box), page: p.box.page, label: 'Population of focus', value: cleanLabel(boxName(p.box)), now: null, from: 'the populations confirmed on the case', take: true }));
}

/** What the closing of the case already holds and this request asks for again: offered beside the box, for a person to take. The reasons are never offered: a person writes them on the plan's own form. */
async function closingOffers(ctx: Ctx, form: FormDef, subject: Subject, entries: Entries): Promise<FormSuggestion[]> {
  const box = form.kind === 'discontinuation' && subject.episode ? form.controls.find((c) => c.type === 'text' && c.name === endsBox(form)) : undefined; if (!box || entries.text[box.name]) return [];
  const [closing] = await query<{ day: string | null }>(`select to_char(end_date, 'MM/DD/YYYY') as day from case_closing where agency_id = $1 and episode_id = $2 and status in ('in_progress', 'awaiting_approval', 'approved') order by created_at desc limit 1`, [ctx.agency.id, subject.episode!.id]);
  return closing?.day ? [{ id: `closing:${box.name}:${closing.day}`, control: keyOf(box), page: box.page, label: cleanLabel(box.label) || 'Date services end', value: closing.day, now: null, from: 'the closing of the case', take: true }] : [];
}

/** A person takes a suggestion over, or sets it aside. A contact detail goes into the member's own record under their name, and the form follows it. */
export async function answerSuggestion(ctx: Ctx, id: string, suggestion: string, take: boolean, /** More offers of the same question. */ also: string[] = []) {
  need(ctx, 'edit'); if (assistantScope()) throw badRequest('A person decides about a suggestion, on the form itself.');
  const { record, form, subject } = await load(ctx, id); if (record.status !== 'draft') throw conflict('This form is final. Make a correction to change it.');
  const entries = entriesOf(record);
  if (suggestion.startsWith('assistant:')) {
    const name = suggestion.slice('assistant:'.length); const s = entries.suggested?.[name]; if (!s) return view(ctx, id);
    if (take) return save(ctx, id, s.kind === 'text' ? { text: { [name]: s.value } } : { checks: { [name]: s.value } });
    const { [name]: _gone, ...rest } = entries.suggested!; await updateRecord(ctx, 'plan_form', id, internal({ entries: { ...entries, suggested: rest } })); return view(ctx, id);
  }
  if (suggestion.startsWith('own:') || suggestion.startsWith('open:')) {
    const names = [suggestion, ...also].filter((x) => x.startsWith('own:') || x.startsWith('open:')).map((x) => x.slice(x.indexOf(':') + 1)); const offers = (entries.assessment?.offers ?? []).filter((x) => suggestion.startsWith('own:') && names.includes(x.name));
    if (take) { const of = (kind: 'text' | 'check') => Object.fromEntries(offers.filter((o) => o.kind === kind).map((o) => [o.name, o.value])); return offers.length ? save(ctx, id, { text: of('text'), checks: of('check') }) : view(ctx, id); }
    if (record.review_status === 'pending') throw conflict('This form is with its reviewer and cannot be changed until they approve or return it.');
    await updateRecord(ctx, 'plan_form', id, internal({ entries: names.reduce(setAside, entries) })); return view(ctx, id);
  }
  // The same words stand on the line of who gave them; choosing again moves them.
  if (suggestion.startsWith('line:')) {
    const [, key, who] = suggestion.split(':') as [string, string, string]; const lines = entries.assessment?.open.find((o) => o.key === key)?.lines; if (!lines || !take) return view(ctx, id); const on = who === 'both' ? [lines.member, lines.rep] : who === 'member' ? [lines.member] : who === 'rep' ? [lines.rep] : []; if (!on.length) throw badRequest('Choose who gave the answer.');
    const put = (kind: 'text' | 'checks') => ({ ...Object.fromEntries([lines.member, lines.rep].flatMap((l) => Object.keys(l[kind])).map((n) => [n, ''])), ...Object.assign({}, ...on.map((l) => l[kind])) as Record<string, string> }); return save(ctx, id, { text: put('text'), checks: put('checks') });
  }
  if (suggestion.startsWith('population:')) { const offer = populationOffers(form, subject, entries).find((x) => x.id === suggestion); const box = offer && form.controls.find((c) => keyOf(c) === offer.control); return box && take ? save(ctx, id, { checks: { [box.name]: box.on! } }) : view(ctx, id); }
  if (suggestion.startsWith('closing:')) { const offer = (await closingOffers(ctx, form, subject, entries)).find((x) => x.id === suggestion); return offer && take ? save(ctx, id, { text: { [suggestion.split(':')[1]!]: offer.value } }) : view(ctx, id); }
  const s = suggestionsOf(form, subject, entries, []).find((x) => x.id === suggestion); if (!s || !take) return view(ctx, id);
  if (!s.take || !subject.member || !suggestion.startsWith('record:member.phone:')) throw badRequest('Change this on the member’s record.');
  await engineUpdate(ctx, 'member', String(subject.member.id), { phone: s.value }, { reason: `Taken from ${s.from} while completing ${String(record.number)}` });
  return view(ctx, id);
}

const VERIFIER: Record<string, string> = { care_team: 'care manager', eligibility: 'eligibility staff', intake: 'intake', administrator: 'administrator' };
/** One task for each person who can put blanks right, instead of one for each box: its lines name the box and what is wrong with it. It closes by itself when they are filled. */
export async function assignBlanks(ctx: Ctx, id: string, to: Record<string, string | null | undefined> = {}) {
  need(ctx, 'edit'); const { record, form, subject } = await load(ctx, id); if (record.status !== 'draft') throw conflict('This form is final.');
  const todo = compute(form, subject, entriesOf(record)).todo; if (!todo.length) throw badRequest('Nothing is missing on this form.');
  const groupsOf = blanksByRole(form, todo); const lead = String(subject.episode?.care_manager_id ?? record.created_by ?? ctx.user.id); const made: string[] = [];
  for (const [role, lines] of groupsOf) {
    const task = await createTask(ctx, { subject: `Complete ${lines.length === 1 ? `“${lines[0]!.label}”` : count(lines.length, 'blank')} on ${form.title}`.slice(0, 200), description: lines.map((l) => l.line).join('\n').slice(0, 4000), assignee_id: to[role] || (role === 'administrator' ? await stewardOf(ctx) : null) || lead, due_date: subject.today, type: 'follow_up',
      member_id: subject.member ? String(subject.member.id) : null, episode_id: subject.episode ? String(subject.episode.id) : null, source: 'Plan form', source_key: `plan_form:${id}:blanks:${role}` });
    made.push(String(task.id));
  }
  return { tasks: made.length };
}
/** The blanks by who can put them right, each in the words of its task. */
export function blanksByRole(form: FormDef, todo: Todo[]): Map<string, Array<{ label: string; line: string }>> {
  const out = new Map<string, Array<{ label: string; line: string }>>();
  for (const t of todo) {
    const c = form.controls.find((x) => keyOf(x) === t.control); const role = t.kind === 'entry' || !c?.source ? 'care_team' : fieldByPath.get(factPath(c))?.verifier ?? 'care_team';
    const line = t.kind === 'entry' ? `Answer needed: ${t.label}` : /not been verified|not verified|coverage was last checked|did not show active/i.test(t.message) ? `Unverified: ${t.label}` : t.kind === 'conflict' || /^“/.test(t.message) ? `Invalid ${t.label}: ${t.message}` : `Missing fact: ${t.label}`;
    out.set(role, [...(out.get(role) ?? []), { label: t.label, line: `${line} (page ${t.page})` }]);
  }
  return out;
}
/** Tasks for blanks close once nothing of theirs is missing. A form that is complete but for its signature gets one task for that, and a request with short notice one for its reason. */
async function followUps(ctx: Ctx, record: RecordRow, form: FormDef, subject: Subject, entries: Entries): Promise<void> {
  const id = String(record.id); const c = compute(form, subject, entries); const open = blanksByRole(form, c.todo); for (const role of Object.keys(VERIFIER)) if (!open.has(role)) await closeTask(ctx, `plan_form:${id}:blanks:${role}`);
  const task = { member_id: subject.member ? String(subject.member.id) : null, episode_id: subject.episode ? String(subject.episode.id) : null, assignee_id: String(record.created_by ?? ctx.user.id), due_date: subject.today, type: 'follow_up', source: 'Plan form' } as const;
  const waits = needsSignedCopy(form) && !c.todo.length && (!needsReview(form) || record.review_status === 'approved') && Object.keys({ ...entries.text, ...entries.checks }).length > 0;
  if (waits) await createTask(ctx, { ...task, subject: `Get the signature on ${form.title}`.slice(0, 200), source_key: `plan_form:${id}:signature` }); else await closeTask(ctx, `plan_form:${id}:signature`);
  const short = subject.episode && ruleFindings(form, c.values, subject.today).some((r) => r.level === 'notice' && /days’ notice/.test(r.message)); const key = subject.episode ? `short_notice:${String(subject.episode.id)}` : null;
  if (short && !(await query(`select 1 from case_closing where agency_id = $1 and episode_id = $2 and coalesce(short_notice_reason, '') <> '' limit 1`, [ctx.agency.id, subject.episode!.id])).length) await createTask(ctx, { ...task, subject: `Record why the notice on ${form.title} is short`.slice(0, 200), source_key: key! }); else if (key && form.kind === 'discontinuation') await closeTask(ctx, key);
}

/** Saves what staff entered on the form. Prefilled controls and signature lines are not taken from the screen. */
export async function save(ctx: Ctx, id: string, input: { text?: Record<string, string>; checks?: Record<string, string>; answers?: Record<string, 'no' | 'unsure' | ''> }) {
  need(ctx, 'edit');
  const { record, set, form, subject } = await load(ctx, id);
  if (record.status !== 'draft') throw conflict('This form is final. Make a correction to change it.');
  if (record.review_status === 'pending') throw conflict('This form is with its reviewer and cannot be changed until they approve or return it.');
  const before = entriesOf(record);
  const state = compute(form, subject, before);
  const entry = new Map(state.controls.filter((c) => c.mode === 'entry').map((c) => [c.key, c]));
  const names = new Set([...entry.values()].map((c) => c.name));
  const max = await limits(set, form);
  const next: Entries = { text: { ...before.text }, checks: { ...before.checks }, attested: { ...before.attested }, by: { ...before.by }, suggested: { ...before.suggested }, answers: { ...before.answers }, ...(before.assessment ? { assessment: before.assessment } : {}) };
  const at = now().toISOString(); const offered = Boolean(assistantScope());
  for (const [name, raw] of Object.entries(input.text ?? {})) {
    if (!entry.has(name) || entry.get(name)!.type !== 'text') continue;
    const value = String(raw ?? '').replace(/\r\n?/g, '\n').trim();
    if (value && assistantScope() && forPersonOnly(form, entry.get(name)!)) throw badRequest('Only a person can fill in this box (coverage, authorization, eligibility, representative, or consent). Leave it empty.');
    const limit = max[name]?.maxLength;
    if (limit !== undefined && value.length > limit) throw badRequest(`“${inWords(entry.get(name)!) || name}” allows ${count(limit, 'character')} on the form; this has ${value.length}.`);
    const bad = await printable(value);
    if (bad.length) throw badRequest(`“${inWords(entry.get(name)!) || name}”: the form cannot print ${bad.map((ch) => `“${ch}”`).join(', ')}. Use plain letters, or write it by hand on the printed copy.`);
    const shape = entry.get(name)!.date; const day = shape && value ? dayWritten(value, shape) : null;
    const written = value ? (shape && day ? writeDay(day, shape) : value) : '';
    // The assistant suggests; only a person puts an answer on the form.
    if (offered) { if (written && written !== before.text[name]) next.suggested![name] = { value: written, kind: 'text', at }; else delete next.suggested![name]; continue; }
    if (written) next.text[name] = written; else delete next.text[name];
    if (written !== (before.text[name] ?? '')) { next.by![name] = { name: ctx.user.name, at }; delete next.suggested![name]; }
  }
  for (const [name, raw] of Object.entries(input.checks ?? {})) {
    if (!names.has(name)) continue;
    const on = String(raw ?? '');
    if (on && assistantScope() && forPersonOnly(form, { type: 'check', name, page: [...entry.values()].find((c) => c.name === name)!.page })) throw badRequest('Only a person can check this box (population of focus, exclusion, or reason services end). Leave it empty.');
    if (on && !entry.has(`${name}|${on}`)) throw badRequest('That choice is not on the form.');
    if (on === (before.checks[name] ?? '')) continue;
    if (offered) { if (on) next.suggested![name] = { value: on, kind: 'check', at }; else delete next.suggested![name]; continue; }
    next.by![name] = { name: ctx.user.name, at }; delete next.suggested![name];
    if (on) { next.checks[name] = on; delete next.answers![name]; } else delete next.checks[name];
    // One answer only: a new choice takes the earlier one away.
    const one = on ? form.controls.find((c) => c.name === name && c.on === on)?.one : undefined;
    if (one) for (const c of form.controls) if (c.one === one && c.name !== name) { delete next.checks[c.name]; delete next.attested[c.name]; }
    // A tick that states a fact about the member is credited to the person who made it.
    const attests = form.controls.find((c) => c.name === name && c.attests); if (attests && !ctx.can('plan_form.attest')) throw forbidden('Your role can’t check reviewer attestations (population of focus or exclusion).');
    if (attests && on) next.attested[name] = { by: ctx.user.id, name: ctx.user.name, at };
    else delete next.attested[name];
  }
  for (const [name, said] of Object.entries(input.answers ?? {})) {
    const c = [...entry.values()].find((x) => x.name === name && x.type === 'check'); if (!c || form.controls.filter((x) => x.name === name).length > 1 || form.controls.find((x) => x.name === name)?.one) continue;
    if (assistantScope()) throw badRequest('Only a person answers No or Not sure for a box.'); if (said === (before.answers?.[name] ?? '')) continue;
    next.by![name] = { name: ctx.user.name, at }; delete next.suggested![name]; if (said) { next.answers![name] = said; delete next.checks[name]; delete next.attested[name]; } else delete next.answers![name];
  }
  const changed = JSON.stringify([next.text, next.checks, next.answers]) !== JSON.stringify([before.text, before.checks, before.answers ?? {}]);
  // An approval covers what the reviewer read. Changing the form afterwards means it is reviewed again.
  const review = changed && record.review_status === 'approved' ? { review_status: null, reviewed_by: null, reviewed_at: null, review_comment: null } : {};
  await updateRecord(ctx, 'plan_form', id, internal({ entries: next, ...review, ...ties(subject, record) }), changed && record.review_status === 'approved' ? { reason: 'Changed after approval: review needed again' } : {});
  await askForHelper(ctx, subject, form, false);
  await syncHolds(ctx, record, form, subject, holdReasons(subject, form, state.todo.filter((t) => t.kind === 'conflict'), ruleFindings(form, compute(form, subject, next).values, subject.today)));
  if (needsReview(form)) await blankTasks(ctx, record, form.title, blankRequired(compute(form, subject, next)), form.pages, false);
  await followUps(ctx, record, form, subject, next);
  return view(ctx, id);
}

/** Brings the member's care plan onto the plan's care plan form: each goal into the first free row of its area. What
 *  staff already typed stays. Returns what was placed and what did not fit. */
export async function bringInCarePlan(ctx: Ctx, id: string) {
  need(ctx, 'edit');
  const { record, set, form, subject } = await load(ctx, id);
  if (record.status !== 'draft') throw conflict('This form is final. Make a correction to change it.');
  if (form.kind !== 'care_plan' || /DII/.test(form.id)) throw badRequest('Import the care plan on the care plan form (Form D).');
  if (!subject.member) throw badRequest('This form has no member.');
  if (!ctx.can('care_plan.view')) throw forbidden('Your role cannot see care plans.');
  const before = entriesOf(record);
  let brought;
  try { brought = await fromCarePlan(ctx.agency.id, String(subject.member.id), form, before, await limits(set, form)); }
  catch (e) { throw conflict((e as Error).message); }
  if (!brought.plan) throw badRequest('The member has no care plan to import. Create goals with the member first.');
  if (brought.placed) await updateRecord(ctx, 'plan_form', id, internal({ entries: { ...before, text: { ...before.text, ...brought.text }, checks: { ...before.checks, ...brought.checks } }, ...ties(subject, record) }), { reason: `Goals imported from care plan ${brought.plan.number}` });
  return { placed: brought.placed, kept: brought.kept, left: brought.left, plan: brought.plan, form: await view(ctx, id) };
}

/** Fills the plan's assessment form from our own signed assessment, or brings what nobody touched up to date after the assessment changed. What staff entered stays. */
export async function bringInAssessment(ctx: Ctx, id: string) {
  need(ctx, 'edit'); if (!ctx.can('form_response.view')) throw forbidden('Your role cannot see assessments.');
  const { record, set, form, subject } = await load(ctx, id); if (record.status !== 'draft') throw conflict('This form is final. Make a correction to change it.');
  if (record.review_status === 'pending') throw conflict('This form is with its reviewer and cannot be changed until they approve or return it.'); assertFillable(form);
  const before = entriesOf(record); const { next, filled, changed, kept } = await fillFromOwn(ctx, form, subject, before, await limits(set, form));
  // An approval covers what the reviewer read.
  const review = changed && record.review_status === 'approved' ? { review_status: null, reviewed_by: null, reviewed_at: null, review_comment: null } : {};
  await updateRecord(ctx, 'plan_form', id, internal({ entries: next, ...review, ...ties(subject, record) }), { reason: `${before.assessment ? 'Brought up to date with' : 'Filled in from'} the signed assessment` });
  await syncHolds(ctx, record, form, subject, reasonsNow(form, subject, next)); await blankTasks(ctx, record, form.title, blankRequired(compute(form, subject, next)), form.pages, false); await followUps(ctx, record, form, subject, next);
  return { filled, changed, kept: kept.length, form: await view(ctx, id) };
}

/** The plan's assessment form is the member's assessment, so a second person reviews it before it is signed. */
const needsReview = (form: FormDef) => form.kind === 'assessment';
/** The answers the form marks as required that are still blank. */
const blankRequired = (state: ReturnType<typeof compute>) => state.todo.filter((t) => t.kind === 'entry' || t.kind === 'record').filter((t) => state.controls.some((c) => c.key === t.control && c.required));

/** Sends a draft assessment form to a reviewer. It cannot be changed while it waits. */
export async function requestReview(ctx: Ctx, id: string, reviewerId?: string | null, unansweredReason?: string | null) {
  need(ctx, 'edit');
  const { record, form, subject } = await load(ctx, id);
  if (!needsReview(form)) throw badRequest('Only the assessment form can be submitted for review.');
  if (record.status !== 'draft') throw conflict('This form is already final.');
  if (record.review_status === 'pending') throw conflict('This form is already pending review.');
  const no = refusal(subject, form);
  if (no) throw conflict(no);
  const state = compute(form, subject, entriesOf(record));
  const conflicts = state.todo.filter((t) => t.kind === 'conflict');
  if (conflicts.length) throw conflict(`Records disagree and the form is on hold: ${conflicts.map((t) => t.label).join(', ')}. Correct the records first.`);
  // A reviewer cannot tell "asked and declined" from "never asked", so an empty assessment is refused and gaps are explained.
  const pages = progressOf(form, state.controls); const open = unanswered(pages); const total = pages.reduce((n, p) => n + p.questions, 0);
  if (total && open === total) throw badRequest('No question on this assessment is answered yet.');
  const why = (unansweredReason ?? '').trim();
  if (open && !why) throw badRequest(`${count(open, 'question is', 'questions are')} unanswered. Answer them, or say why they are left blank.`);
  await openReview(ctx, { type: 'assessment', object: 'plan_form', record_id: id, summary: `${form.title} ${String(record.number)}`, member_id: subject.member ? String(subject.member.id) : null, episode_id: subject.episode ? String(subject.episode.id) : null, reviewer_id: reviewerId });
  await updateRecord(ctx, 'plan_form', id, internal({ review_status: 'pending', review_requested_by: ctx.user.id, reviewed_by: null, reviewed_at: null, review_comment: null, unanswered_reason: open ? why : null, ...ties(subject, record) }), { reason: open ? `Submitted for review with ${count(open, 'unanswered question')}: ${why}` : 'Sent for review' });
  await blankTasks(ctx, { ...record, ...ties(subject, record), review_requested_by: ctx.user.id }, form.title, blankRequired(state), form.pages, true);
  return view(ctx, id);
}

/** The person who sent a form for review takes it back to keep working on it. */
export async function withdrawReview(ctx: Ctx, id: string) {
  need(ctx, 'edit');
  const { record } = await load(ctx, id);
  if (record.review_status !== 'pending') throw badRequest('This form is not waiting for review.');
  if (record.review_requested_by !== ctx.user.id) throw forbidden('Only the person who sent it for review can withdraw it. The reviewer can return it.');
  await updateRecord(ctx, 'plan_form', id, internal({ review_status: null, review_requested_by: null, unanswered_reason: null }), { reason: 'Withdrawn from review' });
  await closeReview(ctx, 'plan_form', id, 'assessment', 'cancelled');
  return view(ctx, id);
}

/** A form by hand has no field map, only its title: enough to decide on its review. */
async function handSubject(ctx: Ctx, id: string) { const record = await getRecord(ctx, 'plan_form', id); return { record, form: { title: String(record.form_title) }, subject: await loadSubject(ctx, { memberId: record.member_id as string | null, referralId: record.referral_id as string | null, episodeId: record.episode_id as string | null }) }; }

/** The reviewer's decision on an assessment form. */
export async function decideReview(ctx: Ctx, id: string, decision: 'approved' | 'returned', comment?: string | null) {
  if (!ctx.can('notes.cosign')) throw forbidden('Your role cannot review assessments.');
  const hand = await isByHand(ctx.agency.id, id); const { record, form, subject } = hand ? await handSubject(ctx, id) : await load(ctx, id);
  if (record.review_status !== 'pending') throw badRequest('This form is not waiting for review.');
  if (record.review_requested_by === ctx.user.id) throw forbidden('You cannot review your own work.');
  if (decision === 'approved') await (await import('../workforce/supervision.js')).assertSupervises(ctx, record.review_requested_by as string | null);
  if (decision === 'returned' && !(comment ?? '').trim()) throw badRequest('Enter what needs to change.');
  await updateRecord(ctx, 'plan_form', id, internal({ review_status: decision, reviewed_by: ctx.user.id, reviewed_at: now().toISOString(), review_comment: comment ?? null }), { reason: decision === 'approved' ? 'Review: approved' : 'Review: returned for changes' });
  await closeReview(ctx, 'plan_form', id, 'assessment', decision, comment);
  if (decision === 'returned') {
    await createTask(ctx, { subject: `Assessment returned for changes: ${form.title}`, description: comment ?? null, assignee_id: String(record.review_requested_by ?? record.created_by), member_id: subject.member ? String(subject.member.id) : null, episode_id: subject.episode ? String(subject.episode.id) : null, type: 'review', priority: 'high', source: 'Review', source_key: `review_return:plan_form:${id}` });
  } else if (hand) await createTask(ctx, { subject: `Have ${form.title} signed`, assignee_id: String(record.review_requested_by ?? record.created_by), member_id: subject.member ? String(subject.member.id) : null, episode_id: subject.episode ? String(subject.episode.id) : null, type: 'follow_up', source: 'Plan form', source_key: `plan_form:${id}:step` });
  if (!hand && decision === 'approved') { const f = await load(ctx, id); await followUps(ctx, f.record, f.form, f.subject, entriesOf(f.record)); }
  return hand ? viewByHand(ctx, id) : view(ctx, id);
}

const reasonsNow = (form: FormDef, subject: Subject, entries: Entries) => { const c = compute(form, subject, entries); return holdReasons(subject, form, c.todo.filter((t) => t.kind === 'conflict'), ruleFindings(form, c.values, subject.today)); };
/** A person clears a hold on a form, saying how its cause was resolved. Refused while the cause is still there. */
export async function clearHold(ctx: Ctx, holdId: string, how: string) {
  need(ctx, 'edit');
  const [row] = await query<{ plan_form_id: string }>(`select plan_form_id from form_hold where id = $1 and agency_id = $2`, [holdId, ctx.agency.id]);
  if (!row) throw badRequest('That hold was not found.');
  const { record, form, subject } = await load(ctx, row.plan_form_id);
  const stillThere = async (hold: HoldRow) => reasonsNow(form, subject, entriesOf(record)).some((r) => r.code === hold.code);
  await clearFormHold(ctx, holdId, how, stillThere);
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'plan_form.hold_cleared', object: 'plan_form', recordId: String(record.id), recordLabel: String(record.number), summary: `Hold cleared: ${how.trim().slice(0, 300)}`, ip: ctx.ip });
  return view(ctx, row.plan_form_id);
}

/** The holds on a case's forms, open and cleared. */
export async function caseHolds(ctx: Ctx, episodeId: string) {
  need(ctx, 'view');
  await getRecord(ctx, 'episode', episodeId);
  return { holds: await holdsForEpisode(ctx.agency.id, episodeId) };
}

/** The filled PDF: made now for a draft, the stored final copy otherwise. */
export async function pdf(ctx: Ctx, id: string): Promise<{ bytes: Uint8Array; name: string; mime: string }> {
  const { record, set, form, subject } = await load(ctx, id);
  const stem = `${String(record.number)} ${form.title} v${Number(record.version ?? 1)}`.replace(/[^\w .()-]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (record.status !== 'draft' && record.final_document_id) {
    const doc = await getDocument(ctx, String(record.final_document_id), { viaRecord: true });
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', object: 'plan_form', recordId: id, recordLabel: String(record.number), summary: 'Opened the final copy', ip: ctx.ip, userAgent: ctx.userAgent });
    return { bytes: await readBlob(ctx.agency.id, doc.sha256), name: doc.name, mime: doc.mime };
  }
  const { values } = compute(form, subject, entriesOf(record));
  const made = await fill(await blank(set, form), form, values);
  const wrong = await readBackProblem(ctx, record, values, made.bytes); if (wrong) throw conflict(wrong);
  // Each draft copy handed out is remembered by its fingerprint, so an unsigned copy cannot come back as the signed one.
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', object: 'plan_form', recordId: id, recordLabel: String(record.number), summary: 'Made a draft copy to review or print',
    changes: { draft_copy: { from: null, to: createHash('sha256').update(made.bytes).digest('hex') } }, ip: ctx.ip, userAgent: ctx.userAgent });
  return { bytes: made.bytes, name: `${stem} DRAFT.pdf`, mime: 'application/pdf' };
}

export async function blankFor(ctx: Ctx, id: string): Promise<Uint8Array> {
  const { set, form } = await load(ctx, id);
  return blank(set, form);
}

const STATEMENT = 'I have read every page of this form. What it says is true to the member’s records and to what I know, and nothing on it was guessed.';
export const finalStatement = () => STATEMENT;

/**
 * Makes the form final. A form with a signature line needs the signed copy (uploaded to Documents first); any other
 * form is finalized from the records by the person's statement. Nothing can be finalized over a conflict.
 */
export interface ConsentInput { signedOn: string; signers: string[]; signerName: string; signerRelationship?: string | null; legalRepAuthority?: boolean; byHand?: Record<string, string> }

/** The member's answers as marked on a consent form, in the consent record's own words. Nothing is assumed. */
function consentAnswers(form: FormDef, entries: Entries, input: ConsentInput) {
  const choices: Record<string, string> = {};
  const missing: string[] = [];
  for (const [permission, at] of Object.entries(form.choices ?? {})) {
    if (permission === 'contact' || permission === 'contactHow') continue;
    const on = entries.checks[at.control];
    if (on && on === at.yes) choices[permission] = 'Yes';
    else if (on && on === at.no) choices[permission] = 'No / Does not apply to me';
    else missing.push(permission);
  }
  for (const permission of form.tied?.permissions ?? []) {
    const answer = input.byHand?.[permission];
    if (answer === 'Yes' || answer === 'No / Does not apply to me') choices[permission] = answer;
    else missing.push(permission);
  }
  const contact = form.choices?.contact; const how = form.choices?.contactHow;
  const said = contact ? entries.checks[contact.control] : undefined;
  let contactChoice: string | null = null;
  if (said && said === contact?.no) contactChoice = 'No';
  else if (said && said === contact?.yes) contactChoice = how && (how.options ?? []).includes(entries.checks[how.control] ?? '') ? entries.checks[how.control]! : null;
  return { choices, missing, contactChoice };
}

interface SigningRow { id: string; status: string; signed_document_id: string | null; signed_name: string | null; completed_at: Date | null; payload: { values?: string } | null; signers: string | null }
const fingerprint = (values: Values) => createHash('sha256').update(JSON.stringify([Object.entries(values.text).sort(), Object.entries(values.checks).sort()])).digest('hex');
/** The latest signature request for this version of the form that was not cancelled, declined or expired. */
async function signingOf(agencyId: string, id: string): Promise<SigningRow | null> {
  const [row] = await query<SigningRow>(
    `select r.id, r.status, r.signed_document_id, d.name as signed_name, r.completed_at, r.payload, (select string_agg(s.name, ', ' order by s.position) from sig_signer s where s.request_id = r.id) as signers
       from o_signature_request r left join o_document d on d.id = r.signed_document_id
      where r.agency_id = $1 and r.deleted_at is null and r.related_object = 'plan_form' and r.related_id = $2::text and r.status not in ('voided', 'declined', 'expired') order by r.created_at desc limit 1`, [agencyId, id]);
  return row ?? null;
}

/** Where each signer writes on a consent form: name, signature and date on their own line, and any answer the file cannot hold. */
function signatureFields(form: FormDef, kinds: string[]) {
  const W = 612; const H = 792;
  const at = (page: number, x: number, y: number, w: number, h: number) => ({ page, x: x / W, y: (H - y - h) / H, w: w / W, h: h / H });
  const blanks = form.controls.filter((c) => c.fill === 'never' && c.type === 'text').sort((a, b) => b.y - a.y);
  const names = blanks.filter((c) => c.x < W / 3); const dates = blanks.filter((c) => c.x > W * 0.6);
  const out: Array<Record<string, unknown>> = [];
  kinds.forEach((kind, signer) => {
    const line = kind === 'member' ? 0 : 1;
    const name = names[line]; const date = dates[line];
    if (!name || !date) return;
    out.push({ signer, type: 'text', label: 'Full name', required: true, ...at(name.page, name.x, name.y, name.w, name.h) });
    out.push({ signer, type: 'signature', label: 'Signature', required: true, ...at(name.page, name.x + name.w + 6, name.y, date.x - name.x - name.w - 12, Math.min(name.h, 28)) });
    out.push({ signer, type: 'date', label: 'Date', required: true, ...at(date.page, date.x, date.y, date.w, Math.min(date.h, 28)) });
  });
  for (const [index, pair] of (form.tied?.permissions ?? []).entries()) {
    const boxes = form.controls.filter((c) => c.name === form.tied!.control).sort((a, b) => a.page - b.page || a.x - b.x).slice(index * 2, index * 2 + 2);
    boxes.forEach((c, n) => out.push({ signer: 0, type: 'checkbox', label: `${PERMISSION[pair] ?? pair}: ${n === 0 ? 'Yes' : 'No or does not apply'}`, choice: PERMISSION[pair] ?? pair, required: true, ...at(c.page, c.x, c.y, c.w, c.h) }));
  }
  return out;
}

/** Puts the completed form into the agency's own e-signature process: the member signs in the app, by private link or on this device. */
export async function startSigning(ctx: Ctx, id: string): Promise<{ requestId: string }> {
  need(ctx, 'edit');
  const { record, set, form, subject } = await load(ctx, id);
  if (record.status !== 'draft') throw conflict('This form is already final.');
  if (!needsSignedCopy(form)) throw badRequest('This form has no signature line.');
  if (!subject.member) throw badRequest('Link the form to a member first.');
  if (!esignOk(ctx, form, subject)) throw conflict(`${String(subject.payer?.name ?? 'The plan')} has not confirmed that it accepts electronic signatures. Print the form, have it signed by hand and add the signed copy.`);
  const no = refusal(subject, form);
  if (no) throw conflict(no);
  if (needsReview(form) && record.review_status !== 'approved') throw conflict('The reviewer approves this form before it is signed.');
  if (await ruleRefusesEsign(ctx, form, subject)) throw conflict(`${String(subject.payer?.name ?? 'The plan')} has not confirmed that it accepts electronic signatures. Print the form, have it signed by hand and upload the signed copy.`);
  const state = compute(form, subject, entriesOf(record));
  if (state.todo.some((t) => t.kind === 'conflict') || (await openHolds(String(record.id))).length) throw conflict('This form is on hold. Clear the hold before asking for a signature.');
  const tied = new Set(form.controls.filter((c) => c.name === form.tied?.control).map((c) => keyOf(c)));
  const missing = state.todo.filter((t) => t.kind !== 'print' && !tied.has(t.control));
  if (missing.length) throw conflict(`Complete the form before asking for a signature. Missing: ${missing.slice(0, 6).map((t) => t.label).join(', ')}${missing.length > 6 ? ' and more' : ''}.`);
  const print = fingerprint(state.values);
  const running = await signingOf(ctx.agency.id, id);
  if (running && running.payload?.values === print) return { requestId: running.id };
  if (running && running.status !== 'draft') throw conflict('The form changed after it was sent for signature. Cancel that request first, then ask again.');
  const made = await fill(await blank(set, form), form, state.values);
  if (made.problems.length) throw conflict(`The form could not be completed: ${made.problems.map((p) => `${p.control}: ${p.message}`).join(' ')}`);
  const stem = `${String(record.number)} ${form.title} v${Number(record.version ?? 1)}`.replace(/[^\w .()-]+/g, ' ').replace(/\s+/g, ' ').trim();
  const doc = await createDocumentFromBuffer(ctx, made.bytes, { name: `${stem} (for signature).pdf`, mime: 'application/pdf', kind: 'form_final', memberId: String(subject.member.id), links: [{ object: 'plan_form', recordId: id }], source: 'generated', documentDate: subject.today });
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', object: 'plan_form', recordId: id, recordLabel: String(record.number), summary: 'Prepared for signature', changes: { draft_copy: { from: null, to: doc.sha256 } }, ip: ctx.ip, userAgent: ctx.userAgent });
  const { createRequest, saveSetup, suggestSigners } = await import('../documents/esign.js');
  // The member signs; for a minor, or when only a representative may sign, the parent, guardian or representative on file does.
  const may = (await suggestSigners(ctx, String(subject.member.id))).signers.filter((s) => !s.blocked);
  const helper = may.find((s) => s.kind === 'helper');
  const signers = [...may.filter((s) => s.kind === 'member'), ...(helper && !closedToParents(record, subject.member.date_of_birth) && isMinor(subject.member.date_of_birth as string | null, subject.today) ? [helper] : [])];
  const request = await createRequest(ctx, { documentId: doc.id, memberId: String(subject.member.id), episodeId: subject.episode ? String(subject.episode.id) : null, object: 'plan_form', recordId: id, title: form.title, signers: signers as never, payload: { kind: 'plan_form', values: print } });
  if (form.kind === 'consent' && signers.length) await saveSetup(ctx, request.id, { signers: signers as never, fields: signatureFields(form, signers.map((s) => String(s.kind))) as never });
  return { requestId: request.id };
}

export async function finalize(ctx: Ctx, id: string, input: { statement: boolean; signedDocumentId?: string | null; signedHow?: string | null; signerName?: string | null; signerCredential?: string | null; signedOn?: string | null; editionReason?: string | null; acceptMissing?: boolean; consent?: ConsentInput | null }) {
  need(ctx, 'edit'); if (!ctx.can('plan_form.finalize')) throw forbidden('Your role cannot finalize plan forms.');
  const { record, set, form, subject } = await load(ctx, id);
  if (record.status !== 'draft') throw conflict('This form is already final.');
  // What holds this form is put on record, with a task for a named person, before anything is refused.
  await syncHolds(ctx, record, form, subject, reasonsNow(form, subject, entriesOf(record)));
  const no = refusal(subject, form);
  if (no) throw conflict(no); const agreed = noAgreement(subject, form); if (agreed) throw conflict(`${agreed} This form can’t be made final without the member’s agreement.`);
  if (needsReview(form) && record.review_status !== 'approved') throw conflict(record.review_status === 'pending' ? 'This assessment is waiting for its reviewer. It can be finalized once it is approved.' : record.review_status === 'returned' ? 'The reviewer returned this assessment. Make the changes and send it for review again.' : 'A second person must review the assessment before signing. Submit it for review first.');
  if (!input.statement) throw badRequest('Confirm the statement before finalizing.');
  const state = compute(form, subject, entriesOf(record));
  const conflicts = state.todo.filter((t) => t.kind === 'conflict');
  if (conflicts.length) throw conflict(`Records disagree and the form is on hold: ${conflicts.map((t) => t.label).join(', ')}. Correct the records first.`);
  // A hold is cleared by a person, who says how its cause was resolved. Correcting the record alone does not clear it.
  const held = await openHolds(String(record.id));
  if (held.length) throw conflict(`This form is on hold: ${held[0]!.reason} Once that is resolved, clear the hold on this form and say how it was resolved.`);
  // A plan that takes only its own blank gets the copy a person completed on it, signed or not.
  const path = pathOf(ctx, form, subject); const signs = needsSignedCopy(form); const hasSignature = signs || path === 'copy';
  const missing = state.todo.filter((t) => t.kind !== 'conflict');
  // On a signed copy a person may have completed a blank by hand, so missing facts are theirs to accept; on a copy
  // made here they are simply missing.
  if (missing.length && !(hasSignature && input.acceptMissing)) {
    throw conflict(`${missing.length === 1 ? 'One item is' : `${count(missing.length, 'item')} are`} still missing: ${missing.slice(0, 6).map((t) => t.label).join(', ')}${missing.length > 6 ? ' and more' : ''}.${hasSignature ? ' If they were completed by hand on the signed copy, confirm that when finalizing.' : ''}`);
  }
  const made = await fill(await blank(set, form), form, state.values);
  if (made.problems.length) throw conflict(`The form could not be completed: ${made.problems.map((p) => `${p.control}: ${p.message}`).join(' ')}`);
  // Proof the file says what the screen says: every value is read back out of the file that was made.
  const back = await readBack(made.bytes);
  const same = (a: Record<string, string>, b: Record<string, string>) => Object.keys({ ...a, ...b }).every((k) => (a[k] ?? '') === (b[k] ?? ''));
  if (!form.flatten && (!same(state.values.text, back.text) || !same(state.values.checks, back.checks))) { await readBackProblem(ctx, record, state.values, made.bytes); throw conflict('The filled PDF didn’t match the screen, so it wasn’t finalized. Nothing changed.'); }
  const generatedSha = createHash('sha256').update(made.bytes).digest('hex');
  const stem = `${String(record.number)} ${form.title} v${Number(record.version ?? 1)}`.replace(/[^\w .()-]+/g, ' ').replace(/\s+/g, ' ').trim();
  const links = [{ object: 'plan_form', recordId: id }];
  let finalDoc: { id: string; sha256: string };
  let signedHow: string; let signer: { name: string | null; credential: string | null; at: string | null } = { name: null, credential: null, at: null };
  if (hasSignature) {
    if (!input.signedDocumentId) throw badRequest(signs ? 'This form has a signature line. Print it, have it signed, and attach the signed copy to finalize. Software never signs.' : 'This plan accepts only its own form. Copy the values onto the plan’s blank form and add that copy.');
    const signed = await getDocument(ctx, input.signedDocumentId, { viaRecord: true });
    if (!['application/pdf', 'image/png', 'image/jpeg', 'image/tiff'].includes(signed.mime)) throw badRequest('The signed copy must be a PDF or a scan (PNG, JPEG or TIFF).');
    const [same] = await query(`select 1 from audit_log where agency_id = $1 and object = 'plan_form' and record_id = $2 and action = 'export' and changes -> 'draft_copy' ->> 'to' = $3 limit 1`, [ctx.agency.id, id, signed.sha256]);
    const signing = await signingOf(ctx.agency.id, id);
    const electronic = signing?.status === 'completed' && signing.signed_document_id === signed.id ? signing : null;
    if (electronic && electronic.payload?.values !== fingerprint(state.values)) throw conflict('The form was changed after it was signed. Ask for a new signature.');
    if (same || signed.sha256 === generatedSha) throw badRequest(signs ? 'That file is the unsigned copy. Attach the signed copy.' : 'That file was generated by SupportSync. Attach the plan’s own completed form.');
    if (signed.sha256 === form.sha256) throw badRequest('That file is the blank form. Attach the completed copy.');
    if (signs && !(form.kind === 'consent' && !input.consent)) signer = whoSigns(ctx, electronic ? { name: electronic.signers, at: electronic.completed_at } : null, form.kind === 'consent' ? { name: input.consent?.signerName, credential: !input.consent?.signers.includes('representative') ? 'Member' : input.consent.signerRelationship || 'Representative', on: input.consent?.signedOn } : { name: input.signerName, credential: input.signerCredential, on: input.signedOn }, form.kind === 'assessment');
    // A signed consent form becomes the consent record, with each answer as the member marked it. The consent's own
    // rules decide whether it is complete; if they refuse, nothing is finalized.
    if (form.kind === 'consent') {
      if (!input.consent) throw badRequest('Signer name and date signed are required.');
      const answers = consentAnswers(form, entriesOf(record), input.consent);
      if (answers.missing.length) throw badRequest(`Mark the member’s answer for every permission, exactly as they marked the signed form. Missing: ${answers.missing.length} of ${answers.missing.length + Object.keys(answers.choices).length}.`);
      if (!answers.contactChoice) throw badRequest('Mark the member’s text and phone contact choice, as on the signed form.');
      const phone = entriesOf(record).text['Phone Number optional'] ?? state.values.text['Phone Number optional'] ?? (subject.member?.phone as string | null) ?? null;
      await recordConsent(ctx, {
        member_id: subject.member!.id, episode_id: subject.episode?.id ?? null, type: form.consentType, form_number: form.number.split(' (')[0], form_edition: /\(([^)]+)\)/.exec(form.number)?.[1] ?? null, title: form.title,
        criteria: ab133Criteria(subject) ?? undefined,
      choices: answers.choices, contact_choice: answers.contactChoice, contact_phone: answers.contactChoice === 'No' ? null : phone,
        signers: input.consent.signers, signer_name: input.consent.signerName.trim(), signer_relationship: input.consent.signers.includes('representative') ? input.consent.signerRelationship ?? null : null,
        legal_rep_authority: input.consent.legalRepAuthority === true, determined_by: ctx.user.id, method: electronic ? 'electronic' : 'written', ...(electronic ? { signature_request_id: electronic.id } : {}), signed_on: input.consent.signedOn, received_on: subject.today,
        document_id: signed.id, document_sha256: signed.sha256, document_ref: `${String(record.number)} ${form.title}`.slice(0, 200),
      });
    }
    await createDocumentFromBuffer(ctx, made.bytes, { name: `${stem} (as completed, unsigned).pdf`, mime: 'application/pdf', kind: 'form_final', memberId: subject.member ? String(subject.member.id) : null, links, source: 'generated', locked: true, lockReason: 'Plan form as completed in SupportSync, before signing.', documentDate: subject.today });
    await query(`update o_document set locked = true, lock_reason = $3 where id = $1 and agency_id = $2`, [signed.id, ctx.agency.id, 'The signed final copy of a plan form. Corrections make a new version.']);
    finalDoc = { id: signed.id, sha256: signed.sha256 };
    signedHow = electronic ? `Signed electronically by ${electronic.signers ?? 'the signer'}` : signs ? (input.signedHow ?? '').trim() || 'Signed by hand; scanned copy attached' : 'Completed on the plan’s own form';
  } else {
    const doc = await createDocumentFromBuffer(ctx, made.bytes, { name: `${stem}.pdf`, mime: 'application/pdf', kind: 'form_final', memberId: subject.member ? String(subject.member.id) : null, links, source: 'generated', locked: true, lockReason: 'The final copy of a plan form. Corrections make a new version.', documentDate: subject.today });
    finalDoc = { id: doc.id, sha256: doc.sha256 };
    signedHow = 'No signature line on this form';
  }
  await updateRecord(ctx, 'plan_form', id, internal({
    ...ties(subject, record), status: 'finalized', finalized_at: now().toISOString(), finalized_by: ctx.user.id, attestation: STATEMENT, final_document_id: finalDoc.id, final_sha256: finalDoc.sha256, signed_how: signedHow, final_kind: signs ? 'signed' : 'attested', signer_name: signer.name, signer_credential: signer.credential, signed_at: signer.at,
    authorization_id: form.needsAuth ? subject.authorization?.id ?? null : record.authorization_id ?? null,
    record_values: { values: state.values, controls: state.controls.map((c) => ({ ...c, mode: c.mode === 'never' ? 'never' : 'record', fix: undefined, why: undefined })), basis: basisOf(form, subject, entriesOf(record), state.controls), generatedSha256: generatedSha, factsSha256: fingerprint(state.values), blankSha256: form.sha256, mapVersion: form.mapVersion ?? 1, acceptedMissing: hasSignature && missing.length ? missing.map((t) => t.label) : [] },
  }));
  await closeOf(ctx, id);
  // The version this corrects stops being the current one only now, when its replacement is final.
  if (record.correction_of_id) await updateRecord(ctx, 'plan_form', String(record.correction_of_id), internal({ status: 'superseded' }), { system: true });
  return view(ctx, id);
}

/** A form that is final or canceled leaves no task of its boxes open. */
async function closeOf(ctx: Ctx, id: string): Promise<void> { for (const k of [...Object.keys(VERIFIER).map((v) => `blanks:${v}`), 'signature']) await closeTask(ctx, `plan_form:${id}:${k}`); }

export interface BoxBasis { box: string; page: number; label: string; type: 'payer' | 'checked' | 'person' | 'record'; source: string; by: string | null; on: string | null }
/** Where every filled box stands on when the form is finished: the payer's answer, the product's own check, the member's record, or the person who entered it. */
function basisOf(form: FormDef, subject: Subject, entries: Entries, controls: ControlState[]): BoxBasis[] {
  return controls.filter((c) => c.text || c.checked).map((c) => {
    const at = { box: c.key, page: c.page, label: cleanLabel(c.label) || c.name };
    if (c.mode === 'entry') { const e = entries.by?.[c.name]; const a = entries.attested[c.name]; return { ...at, type: 'person' as const, source: 'Entered on the form', by: a?.name ?? e?.name ?? null, on: a?.at ?? e?.at ?? null }; }
    const control = form.controls.find((x) => keyOf(x) === c.key); const b = control && subject.facts[factPath(control)]?.basis;
    return b ? { ...at, ...b } : { ...at, type: 'record' as const, source: c.from ?? 'a record', by: null, on: subject.today };
  });
}

/** Starts a correction: a new draft version with the same entries. The final copy it corrects is not touched. */
export async function correct(ctx: Ctx, id: string, reason: string) {
  need(ctx, 'edit');
  const { record } = await load(ctx, id);
  if (!['finalized', 'sent', 'acknowledged', 'rejected'].includes(String(record.status))) throw conflict(record.status === 'draft' ? 'You can edit a draft directly.' : 'This version has already been replaced.');
  if (!reason.trim()) throw badRequest('Description of the correction and the reason are required.');
  const [open] = await query<{ id: string }>(`select id from o_plan_form where agency_id = $1 and deleted_at is null and correction_of_id = $2 and status = 'draft'`, [ctx.agency.id, id]);
  if (open) return { id: open.id, created: false };
  // The copy that is corrected must still be the file that was finalized. Reading it checks its fingerprint.
  if (record.final_document_id) await readBlob(ctx.agency.id, (await getDocument(ctx, String(record.final_document_id), { viaRecord: true })).sha256);
  const next = await createRecord(ctx, 'plan_form', internal({
    form_set: record.form_set, form_id: record.form_id, form_title: record.form_title, form_number: record.form_number, form_kind: record.form_kind,
    member_id: record.member_id, referral_id: record.referral_id, episode_id: record.episode_id, payer_id: record.payer_id, authorization_id: record.authorization_id,
    version: Number(record.version ?? 1) + 1, status: 'draft', entries: entriesOf(record), blank_sha256: record.blank_sha256, form_map_id: record.form_map_id ?? null, form_map_version: record.form_map_version ?? 1, correction_of_id: id, correction_reason: reason.trim(),
  }));
  await afterAnswer(ctx, record, null); return { id: String(next.id), created: true };
}

/** Records that the final copy went to the plan. The same version is never recorded as sent twice. */
export async function send(ctx: Ctx, id: string, input: { via: string; reference?: string | null; sentAt?: string | null; proofDocumentId?: string | null; portalUser?: string | null; editionReason?: string | null; categories?: DisclosureCategory[]; part2Notice?: boolean }) {
  need(ctx, 'edit'); if (!ctx.can('plan_form.send')) throw forbidden('Your role cannot record that a form was sent.');
  const { record, form, subject } = await load(ctx, id);
  if (record.status === 'draft') throw conflict('Finalize the form before sending it. Only a final copy is sent.');
  if (record.status === 'superseded' || record.status === 'cancelled') throw conflict('This version was replaced. Send the current version.');
  if (record.status === 'rejected') throw conflict('The plan rejected this version, so it can’t be sent again. Make a correction.');
  if (record.sent_at) throw conflict(`This version was already recorded as sent on ${agencyDay(ctx, record.sent_at)}. To send it again after a change, make a correction.`);
  // A safety hold, or an authority that ended, after the form was finalized: the copy on file names someone who may not be named any more.
  const named = namedOn(form, frozen(form, record).controls); const box = namesHelper(form).find((c) => c.source === 'representative.name'); const nowNamed = box && subject.facts[factPath(box)];
  if (named?.name && nowNamed && !nowNamed.ok) throw conflict(`This form names ${named.name}. ${nowNamed.why ?? 'This person can no longer be named.'} Make a correction and send the new version.`);
  // What was approved is what goes out: coverage and every value taken from the records are looked at once more (PROG-042).
  if (form.kind !== 'consent') {
    if (subject.member && !subject.identity.ok) throw conflict(`This form can’t be sent yet. ${subject.identity.why}`);
    const then = frozen(form, record); const live = compute(form, subject, entriesOf(record)); const sourced = new Set(form.controls.filter((c) => c.source).map((c) => keyOf(c)));
    const differ = [...new Set(live.controls.filter((c) => c.mode === 'record' && sourced.has(c.key) && c.text).filter((c) => { const old = then.controls.find((o) => o.key === c.key); return old?.mode === 'record' && old.text && old.text !== c.text; }).map((c) => c.label))];
    if (differ.length) throw conflict(`The records changed after this form was finalized: ${differ.slice(0, 6).join(', ')}. Make a correction and send the new version.`);
  }
  let at = input.sentAt ? new Date(input.sentAt) : now();
  if (Number.isNaN(at.getTime()) || isAhead(at)) throw badRequest('The time sent cannot be in the future.');
  if (record.finalized_at) {
    const finalized = new Date(String(record.finalized_at instanceof Date ? record.finalized_at.toISOString() : record.finalized_at));
    if (at.getTime() < finalized.getTime() - 60_000) {
      // A time from the person's own device can sit a little behind this server's clock. The same day is taken as
      // "right after it was finalized"; an earlier day is a real mistake.
      const dayOf = (d: Date) => dayIn(ctx.agency.timezone, d);
      if (dayOf(at) < dayOf(finalized)) throw badRequest('The sent date can’t be before the form was finalized.');
      at = finalized;
    }
  }
  const newer = newerThan(record, form); if (newer && !newer.sameFile && !(ctx.can('notes.cosign') && input.editionReason?.trim())) throw conflict(`The plan has a newer edition of this form${newer.number ? ` (${newer.number})` : ''}. Correct the form to use it, or a supervisor can send this one with a reason.`);
  await ledger(ctx, record, subject, { via: input.via as Via, reference: input.reference, at, proofId: input.proofDocumentId, portalUser: input.portalUser, categories: input.categories, part2Notice: input.part2Notice });
  const days = Number(subject.payer?.form_ack_days) > 0 ? Number(subject.payer!.form_ack_days) : null;
  await updateRecord(ctx, 'plan_form', id, internal({
    ...ties(subject, record), status: 'sent', sent_at: at.toISOString(), sent_by: ctx.user.id, sent_via: input.via, sent_reference: (input.reference ?? '').trim() || null, proof_document_id: input.proofDocumentId ?? null, ...(newer && !newer.sameFile ? { edition_reason: input.editionReason!.trim() } : {}),
    acknowledge_by: days ? addDays(dayIn(ctx.agency.timezone, at), days) : null,
  }));
  await afterSend(ctx, record, subject, days ? addDays(dayIn(ctx.agency.timezone, at), days) : null);
  return view(ctx, id);
}

export async function acknowledge(ctx: Ctx, id: string, input: { reference: string; at?: string | null }) {
  need(ctx, 'edit');
  const { record } = await load(ctx, id);
  if (!record.sent_at) throw conflict('Record that the form was sent before recording the plan’s confirmation.');
  if (record.status === 'rejected') throw conflict('The plan rejected this version.');
  if (record.acknowledged_at) throw conflict('The plan’s confirmation is already recorded.');
  if (!input.reference.trim()) throw badRequest('Enter the plan’s confirmation number or how the plan confirmed.');
  const at = input.at ? new Date(input.at) : now();
  if (Number.isNaN(at.getTime()) || at.getTime() > now().getTime() + 60_000) throw badRequest('The confirmation time cannot be in the future.');
  const [payer] = await query<{ days: number | null }>(`select form_answer_days as days from o_payer where id = $1 and agency_id = $2`, [record.payer_id, ctx.agency.id]); const by = Number(payer?.days) > 0 ? addDays(dayIn(ctx.agency.timezone, at), Number(payer!.days)) : null;
  await updateRecord(ctx, 'plan_form', id, internal({ status: 'acknowledged', acknowledged_at: at.toISOString(), acknowledged_by: ctx.user.id, ack_reference: input.reference.trim(), answer_by: by }));
  await afterAnswer(ctx, record, { step: 'receipt', reference: input.reference.trim(), due: by });
  return view(ctx, id);
}


export async function cancel(ctx: Ctx, id: string, reason: string) {
  need(ctx, 'edit');
  const { record } = await load(ctx, id);
  if (record.status !== 'draft') throw conflict('Only a draft can be canceled. A final copy is kept.');
  if (!reason.trim()) throw badRequest('Cancellation reason is required.');
  await updateRecord(ctx, 'plan_form', id, internal({ status: 'cancelled' }), { reason: reason.trim() }); await closeOf(ctx, id);
  return { ok: true };
}

/** Tells the sender, once, about each sent form the plan has not confirmed within its window. Run daily. */
export async function flagMissingConfirmations(): Promise<number> {
  const late = await query<{ id: string; agency_id: string; sent_by: string | null; number: string; form_title: string }>(
    `select f.id, f.agency_id, f.sent_by, f.number, f.form_title from o_plan_form f
      where f.deleted_at is null and f.status = 'sent' and f.acknowledged_at is null and f.acknowledge_by is not null and f.acknowledge_by < agency_day(f.agency_id, $1::timestamptz)
        and not exists (select 1 from audit_log a where a.agency_id = f.agency_id and a.object = 'plan_form' and a.record_id = f.id::text and a.action = 'flag')`, [now()]);
  for (const f of late) await inAgency(f.agency_id, async () => {
    if (f.sent_by) await notify(f.agency_id, f.sent_by, { event: 'plan_form.unconfirmed', kind: 'warning', title: `The plan has not confirmed ${f.form_title}`, body: `${f.number} was sent and its confirmation is overdue. Check the plan’s portal, then record the confirmation or send again.`, link: `/plan-forms/${f.id}` });
    await audit({ agencyId: f.agency_id, userName: 'SupportSync', action: 'flag', object: 'plan_form', recordId: f.id, recordLabel: f.number, summary: 'Confirmation from the plan is overdue' });
  });
  return late.length;
}
