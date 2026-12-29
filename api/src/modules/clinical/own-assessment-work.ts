// What our own assessment (own-assessment.ts) does besides being a form: the questions reach an agency as a new version, known answers wait to be confirmed with their source,
// a screening tool is opened inside a question and brings its result back, and finishing it settles the contact tier, the care team and the clinician who signs.
// Precedents: Epic's Compass Rose assessments (known facts are confirmed, not asked again), Healthie (a screening inside the intake form), Medallia Interview view (one topic at a time).
import { z } from 'zod';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { now } from '../../lib/clock.js';
import { badRequest, forbidden, logFailure } from '../../lib/errors.js';
import { ableTo } from '../../platform/by-role.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { agencyPicklists, createRecord, updateRecord } from '../../platform/engine.js';
import { both, defineCopy } from '../../platform/facts.js';
import { opensRecord } from '../../platform/opens.js';
import type { RecordRow } from '../../platform/types.js';
import { ownAssessmentOn, setupOf } from '../planforms/assessment-choice.js';
import { assertReleased } from '../platform-console/switches.js';
import { licenseOf } from '../workforce/license.js';
import { closeTask, createTask, formContext, logEvent, signerOf, supervisorOf, sysUpdate, todayOf } from './common.js';
import { addDays, toDay } from './rules.js';
import { allFields, conditionFields, evaluateForm, isEmpty, isInput, suggestTier, unanswered, type Answers, type FiredFinding, type FormDefinition, type FormEvaluation, type FormField, type ToolAnswer, planNotes, type PlanNote, type PlanNotes } from './forms-eval.js';
import { ownAssessment } from './own-assessment.js';
import { ecmAssessment, EARLIER_EDITIONS } from './standard-forms.js';
import { hashOf } from './rules.js';
import { asShipped } from '../workflow/store.js';

type Row = Record<string, any>;
export const isInterview = (def: FormDefinition | null | undefined): boolean => def?.settings?.layout === 'interview';

// ---------- The questions ----------
/** Checksums of our earlier editions of the questions: a form that still has one of them, unchanged, gets the next edition. */
const EARLIER: string[] = ['fe7d145b19ea86fd21413cbb9ebe040520ace7b5b8ffeb39dc5671eb032ece4c', '72bcb133786ad5ea11066a4ea63479d72f5a953d84da536d10aad8e554e0d7a5', '92b2dffb10d68ab60fc405a4945886f5329d5379752fe760871f93a1cfcbbeb6'];
export interface QuestionsState { state: 'ours' | 'changed'; version: number; form_id: string }
/** Brings our questions to an agency as the next version of the built-in assessment. A form that the agency changed stays as it is until an administrator takes ours. */
export async function ownQuestions(ctx: Ctx, take = false): Promise<QuestionsState | null> {
  if (!(await ownAssessmentOn(ctx.agency.id))) return null; const { publishVersion, seedStandardForms } = await import('./forms.js'); await seedStandardForms(ctx);
  const [form] = await query<RecordRow & { checksum: string | null; layout: string | null }>(`select f.*, v.checksum, v.definition #>> '{settings,layout}' as layout from o_form_definition f left join o_form_version v on v.agency_id = f.agency_id and v.form_id = f.id and v.version = f.published_version and v.deleted_at is null where f.agency_id = $1 and f.key = $2 and f.deleted_at is null`, [ctx.agency.id, ownAssessment.key]);
  if (!form) return null; const untouched = Boolean(form.checksum) && hashOf(form.draft) === form.checksum; const shipped = [hashOf(ecmAssessment), ...(EARLIER_EDITIONS[ownAssessment.key] ?? []), ...EARLIER]; const state = (over: Partial<QuestionsState>): QuestionsState => ({ state: 'ours', version: Number(form.published_version ?? 0), form_id: form.id, ...over });
  if (form.checksum === hashOf(ownAssessment) || (form.layout === 'interview' && !shipped.includes(String(form.checksum)) && !take)) return state({}); if (!take && !(form.standard && form.status === 'published' && untouched && shipped.includes(String(form.checksum)))) return state({ state: 'changed' });
  const as = asShipped(ctx); await sysUpdate(as, 'form_definition', form.id, { draft: ownAssessment, description: ownAssessment.description, source_name: ownAssessment.source?.name ?? null, source_edition: ownAssessment.source?.edition ?? null });
  const made = await publishVersion(as, form, ownAssessment, 'Our own assessment, asked as a conversation'); return state({ version: Number(made.version) });
}
defineAction({
  name: 'take_own_questions', title: 'Use the shipped assessment questions', effect: 'change', permission: ['setup.customize'], description: 'Publishes SupportSync’s own assessment questions as a new version of the comprehensive assessment, in place of the version the agency changed. Assessments already started keep their version.', input: z.object({}),
  run: async (ctx) => { await assertReleased('own_assessment', { agencyId: ctx.agency.id, userId: ctx.user.id, role: ctx.role.key }); const q = await ownQuestions(ctx, true); if (!q) throw badRequest('The assessment form is not on file.'); await logEvent(ctx, 'form_definition', { id: q.form_id }, 'publish', `Published the shipped questions as version ${q.version}`); return q; },
});
/** Without the flag the last version that is an ordinary form is used again. */
export async function formVersionToUse(ctx: Ctx, formId: string): Promise<number | undefined> {
  if (await ownAssessmentOn(ctx.agency.id)) { await ownQuestions(ctx); return undefined; }
  const [latest] = await query<{ layout: string | null }>(`select definition #>> '{settings,layout}' as layout from o_form_version where agency_id = $1 and form_id = $2 and deleted_at is null order by version desc limit 1`, [ctx.agency.id, formId]); if (latest?.layout !== 'interview') return undefined;
  const [v] = await query<{ version: number }>(`select version from o_form_version where agency_id = $1 and form_id = $2 and deleted_at is null and coalesce(definition #>> '{settings,layout}', '') <> 'interview' order by version desc limit 1`, [ctx.agency.id, formId]); return v?.version;
}

// ---------- What is known already ----------
export interface Known { answers: Answers; /** To confirm with the member. */ confirm: Answers; /** Where each comes from. */ sources: Record<string, string> }
const RECORD = 'Member record'; const listOf = async (agencyId: string, key: string) => (await agencyPicklists(agencyId)).find((l) => l.key === key)?.options ?? [];
export async function knownAnswers(ctx: Ctx, memberId: string, episodeId: string | null, facts: Record<string, unknown>, again: boolean): Promise<Known> {
  const m = facts.member as Row; const e = (facts.episode ?? {}) as Row; const A = ctx.agency.id; const word = async (list: string, value: unknown) => { const o = await listOf(ctx.agency.id, list); return (Array.isArray(value) ? value : [value]).map((v) => o.find((x) => x.value === v)?.label).filter(Boolean) as string[]; }; const answers: Answers = {}; const confirm: Answers = {}; const sources: Record<string, string> = {};
  const put = (key: string, value: unknown, source: string, ask = true) => { if (isEmpty(value) || (typeof value === 'object' && !Array.isArray(value) && Object.values(value as Row).every(isEmpty))) return; answers[key] = value; sources[key] = source; if (ask) confirm[key] = value; };
  const contacts = ctx.can('member_contact.view') ? await query<Row>(`select first_name, last_name, relationship, phone, is_emergency, is_guardian, may_sign, authority_basis from o_member_contact where agency_id = $1 and member_id = $2 and deleted_at is null and revoked_on is null order by is_emergency desc nulls last, created_at`, [A, memberId]) : [];
  const auth = ctx.can('authorization.view') ? await query<Row>(`select plan_reference, number from o_authorization where agency_id = $1 and member_id = $2 and deleted_at is null and status in ('approved', 'partial') and coalesce(type, 'initial') <> 'outreach' and ($3::uuid is null or episode_id = $3 or episode_id is null) order by start_date desc nulls last limit 1`, [A, memberId, episodeId]) : [];
  const lcm = String(e.care_manager_id ?? ctx.user.id); const [staff] = await query<Row>(`select u.name, s.work_phone as phone, coalesce(s.work_email, u.email) as email from "user" u left join o_staff_profile s on s.agency_id = $1 and s.user_id = u.id and s.deleted_at is null where u.id = $2 limit 1`, [A, lcm]);
  const relations = await listOf(A, 'relationship'); const related = (v: unknown) => relations.find((o) => o.value === v)?.label ?? ''; const person = (c: Row) => ({ name: `${c.first_name} ${c.last_name}`.trim(), relationship: related(c.relationship), phone: c.phone ?? '' });
  put('visit_version', typeof m.age === 'number' ? (m.age < 21 ? 'under_21' : 'adult') : null, 'Date of birth', false); put('visit_date', todayOf(ctx), 'Today', false); put('visit_type', again ? 'reassessment' : 'initial', 'Earlier assessments', false);
  put('member_cin', m.cin, RECORD, false); put('member_authorization', auth[0]?.plan_reference ?? auth[0]?.number, 'Authorization', false); put('member_first_name', m.first_name, RECORD, false); put('member_last_name', m.last_name, RECORD, false); put('member_birth_date', String(m.date_of_birth ?? '').slice(0, 10), RECORD, false);
  put('member_phone', m.phone, RECORD); put('member_language', (await word('language', m.spoken_language))[0], RECORD); put('member_interpreter', m.interpreter_needed === true ? 'yes' : null, RECORD); put('member_email', m.email, RECORD); put('member_best_contact', m.best_time, RECORD); if (m.preferred_name) { put('member_name_right', 'another', RECORD, false); put('member_preferred_name', m.preferred_name, RECORD, false); } put('member_pronouns', (await word('pronouns', m.pronouns))[0], RECORD, false);
  // A confidential address stays on the record alone: an assessment is copied, printed and sent.
  if (m.confidential_address !== true && m.safety_hold !== true) { const place = (p: string) => [m[`${p}street`], m[`${p}city`], m[`${p}state`], m[`${p}zip`]].filter(Boolean).join(', '); put('member_address', place(''), RECORD); put('member_mail', place('mailing_') || (place('') ? 'Same address' : ''), RECORD); }
  put('member_ok_to_contact', [m.ok_text && 'ok_to_text', m.ok_voicemail && 'ok_to_leave_a_voicemail'].filter(Boolean), RECORD); put('member_race', await word('race', m.race), RECORD, false); put('pcp', { name: m.pcp_name ?? '', phone: '' }, RECORD);
  const emergency = contacts.find((c) => c.is_emergency); if (emergency) put('member_emergency_contact', person(emergency), 'Family and helpers'); const rep = contacts.find((c) => c.may_sign && !c.is_guardian); if (rep) { put('rep_has', 'yes', 'Family and helpers'); put('rep_contact', person(rep), 'Family and helpers'); }
  const guardian = contacts.find((c) => c.is_guardian); if (guardian && typeof m.age === 'number' && m.age < 21) { const { name, relationship } = person(guardian); put('family_medical_consent', { name, relationship }, 'Family and helpers'); }
  put('eligibility_populations', e.populations, 'Case', false); put('org_name', ctx.agency.legal_name || ctx.agency.name, 'Agency profile', false); put('org_phone', ctx.agency.phone, 'Agency profile', false); put('lcm_name', staff?.name, 'Staff profile', false); put('lcm_phone', staff?.phone, 'Staff profile', false); put('lcm_email', staff?.email, 'Staff profile', false);
  return { answers, confirm, sources };
}
/** How a corrected answer is written on the member's record. */
async function recordValue(ctx: Ctx, field: FormField, value: unknown): Promise<[string, unknown]> {
  const key = field.record!.slice('member.'.length); if (key === 'interpreter_needed') return [key, value === 'yes']; const listKey = ({ spoken_language: 'language', race: 'race', pronouns: 'pronouns' } as Record<string, string>)[key]; if (!listKey) return [key, value];
  const list = await listOf(ctx.agency.id, listKey); const by = (label: unknown) => list.find((o) => o.label === label)?.value; return [key, Array.isArray(value) ? value.map(by).filter(Boolean) : by(value) ?? null];
}
defineAction({
  name: 'update_record_from_answer', title: 'Update the member record from an assessment', effect: 'change', permission: ['form_response.edit', 'member.edit'], description: 'Writes one corrected answer of an open assessment, such as a new phone number, to the member’s record.',
  input: z.object({ response_id: z.uuid().describe('The assessment.'), field: z.string().max(120).describe('The question.') }),
  run: async (ctx, i) => {
    const { getResponse } = await import('./forms.js'); const { response, definition } = await getResponse(ctx, i.response_id); const field = allFields(definition).find((f) => f.key === i.field); if (!field?.record?.startsWith('member.')) throw fieldError('field', 'This answer has no place on the member’s record.');
    const value = (response.answers as Answers)[i.field]; if (isEmpty(value)) throw fieldError('field', 'The question has no answer.'); const [key, stored] = await recordValue(ctx, field, value); if (isEmpty(stored)) throw badRequest('Your agency’s list does not have this value.');
    await updateRecord(ctx, 'member', String(response.member_id), { [key]: stored }, { reason: `From ${String(response.form_name)} ${String(response.number)}` }); return { ok: true, updated: key };
  },
});

// ---------- Screening tools inside ----------
/** A short first screening whose result asks for the full one. */
const THEN: Record<string, { from: number; give: string }> = { phq2: { from: 3, give: 'phq9' } };
const answerOf = (r: Row, name: string, earlier: ToolAnswer[] = []): ToolAnswer => {
  const done = r.status !== 'draft'; const score = r.total_score === null || r.total_score === undefined ? '' : `Score ${Number(r.total_score)}`; const then = THEN[String(r.form_key)];
  return { response_id: String(r.id), form_key: String(r.form_key), name, done, result: done ? [score, r.score_band].filter(Boolean).join(', ') || null : null, on: done ? String(r.administered_on instanceof Date ? r.administered_on.toISOString() : r.administered_on ?? '').slice(0, 10) || null : null,
    ...(done && then && score && Number(r.total_score) >= then.from ? { next: then.give } : {}), ...(earlier.length ? { earlier } : {}) };
};
/** What stood in the question before: a completed screening stays in the assessment when another one follows it. */
const earlierOf = (t: ToolAnswer | null | undefined): ToolAnswer[] => { if (!t) return []; const { earlier = [], next: _next, ...own } = t; return own.done ? [...earlier, own] : earlier; };
/** The tool answers of an assessment as the screenings stand now. */
export async function withTools(agencyId: string, def: FormDefinition, answers: Answers): Promise<Answers> {
  const asked = allFields(def).filter((f) => f.type === 'tool' && (answers[f.key] as ToolAnswer | undefined)?.response_id); if (!asked.length) return answers; const ids = asked.flatMap((f) => { const t = answers[f.key] as ToolAnswer; return [t.response_id, ...(t.earlier ?? []).map((x) => x.response_id)]; });
  const rows = await query<Row>(`select id, form_key, form_name, status, total_score, score_band, administered_on::text as administered_on from o_form_response where agency_id = $1 and id = any($2::uuid[]) and deleted_at is null`, [agencyId, ids]); const row = (id: string) => rows.find((x) => x.id === id);
  const out = { ...answers }; for (const f of asked) {
    const t = answers[f.key] as ToolAnswer; const before = (t.earlier ?? []).flatMap((x) => { const r = row(x.response_id); return r ? earlierOf(answerOf(r, String(r.form_name))) : []; });
    const r = row(t.response_id); const last = r ? null : before.pop(); const l = last && row(last.response_id); if (r) out[f.key] = answerOf(r, String(r.form_name), before); else if (l) out[f.key] = answerOf(l, String(l.form_name), before); else delete out[f.key];
  } return out;
}
/** A screening that was opened inside an assessment is completed: its result stands there at once. */
export async function toolDone(ctx: Ctx, tool: RecordRow): Promise<void> {
  if (!tool.asked_in_id) return; const [parent] = await query<{ id: string; status: string; answers: Answers | null }>(`select id, status, answers from o_form_response where agency_id = $1 and id = $2 and deleted_at is null`, [ctx.agency.id, tool.asked_in_id]); if (parent?.status !== 'draft') return;
  const stood = parent.answers?.[String(tool.asked_in_field)] as ToolAnswer | undefined; const earlier = (stood?.response_id === tool.id ? stood?.earlier : earlierOf(stood)) ?? [];
  // The full screening was given: the task that asked for it is done.
  for (const x of earlier) if (THEN[x.form_key]?.give === tool.form_key) await closeTask(ctx, `form_response:${x.response_id}:positive`);
  const { saveResponse } = await import('./forms.js'); await saveResponse(ctx, parent.id, { [String(tool.asked_in_field)]: answerOf(tool, String(tool.form_name), earlier) }, { merge: true }).catch(logFailure('A screening result was not put into its assessment'));
}
defineAction({
  name: 'start_assessment_tool', title: 'Open a screening tool in an assessment', effect: 'draft', permission: ['form_response.create', 'form_response.edit'], description: 'Starts a screening tool, such as PHQ-9, from its question in an open assessment. The result goes back into the assessment when the tool is completed.',
  input: z.object({ response_id: z.uuid().describe('The open assessment.'), field: z.string().max(120).describe('The question.'), form_key: z.string().max(60).describe('The tool.') }),
  run: async (ctx, i) => {
    const { getResponse, saveResponse, startResponse } = await import('./forms.js'); const parent = await getResponse(ctx, i.response_id); const field = allFields(parent.definition).find((f) => f.key === i.field && f.type === 'tool'); if (!field) throw fieldError('field', 'Choose a question that asks for a screening tool.'); if (parent.response.status !== 'draft') throw badRequest('This assessment is completed.');
    const open = (parent.response.answers as Answers)[i.field] as ToolAnswer | undefined; if (open?.response_id && open.form_key === i.form_key && !open.done) return { id: open.response_id };
    const allowed = await query<{ id: string; name: string; unlicensed: boolean }>(`select id, name, coalesce(license_confirm_needed, false) and license_confirmed_at is null as unlicensed from o_form_definition where agency_id = $1 and key = $2 and category = 'instrument' and status = 'published' and deleted_at is null`, [ctx.agency.id, i.form_key]); if (!allowed.length) throw fieldError('form_key', 'This screening tool is not published.');
    // Whoever may confirm the terms does so on the spot, and the screening opens (interview/Interview.tsx); the others hear whom to ask.
    if (allowed[0]!.unlicensed) throw Object.assign(badRequest(`${allowed[0]!.name} can’t be used yet. An administrator has to confirm its license terms first.`), { details: { license: allowed[0]!.id } });
    const how = ({ in_person: 'in_person', phone: 'phone', video: 'video', both: 'in_person' } as Record<string, string>)[String((parent.response.answers as Answers).visit_method)] ?? null;
    const made = await startResponse(ctx, { formKey: i.form_key, memberId: String(parent.response.member_id), episodeId: parent.response.episode_id as string | null, answerSource: how, askedIn: { id: i.response_id, field: i.field } });
    await saveResponse(ctx, i.response_id, { [i.field]: answerOf(made.response, String(made.response.form_name), earlierOf(open)) }, { merge: true }); return { id: String(made.response.id) };
  },
});

// ---------- The short summary, written on request ----------
interface Told { needs: Array<{ area: string; what_was_heard: string[]; wants_help: string; next_steps: string | null }>; goals: string[]; strengths: string[]; in_the_way: string[] }
/** Pure: what the summary is made from. An answer that not everybody may read is left out, because everybody who may open the assessment reads the summary. */
export function summaryOf(def: FormDefinition, e: Pick<FormEvaluation, 'values' | 'visible' | 'scores'> & { findings: FiredFinding[] }, scope: { ctx?: Record<string, unknown>; today?: string } = {}): Told {
  const open = e.findings.filter((f) => !f.restricted); const shut = new Set(e.findings.filter((f) => f.restricted).map((f) => f.area)); const WANTS: Record<string, string> = { now: 'Wants help now', later: 'Wants help later', no: 'Does not want help' }; const said = (v: unknown) => (typeof v === 'string' ? v.trim() : ''); const notes = planNotes(def, e, scope); const words = (list: PlanNote[]) => list.map((n) => n.text);
  // An area that also holds a private answer shows only the open findings: what was agreed there may be about the private one.
  const needs = [...new Set(open.map((f) => f.area))].map((area) => ({ area: String(def.areas?.[area] ?? area), what_was_heard: open.filter((f) => f.area === area).map((f) => f.words), wants_help: shut.has(area) ? 'See the answers' : WANTS[String(e.values[`${area}_help`])] ?? 'Not asked yet', next_steps: shut.has(area) ? null : said(e.values[`${area}_next`]) || null }));
  const top = ((Array.isArray(e.values.goals_top) ? e.values.goals_top : []) as Row[]).map((g) => said(g.goal)); const first = notes.step.filter((n) => n.field.startsWith('goals_one_thing')).map((n) => n.said ?? n.text);
  return { needs, goals: [...new Set([...first, said(e.values.goals_work_together), ...top].filter(Boolean))], strengths: words(notes.strength), in_the_way: words(notes.barrier) };
}
/** Pure: the same in plain lines, with every need in it. Used when the AI is off or away. */
export const summaryLines = (t: Told): string => [...t.needs.map((n) => [`${n.area}: ${n.what_was_heard.join('. ')}`, n.wants_help, n.next_steps ? `Next: ${n.next_steps.split('; ').join('. ')}` : ''].filter(Boolean).join('. ') + '.'), t.goals.length ? `Goals: ${t.goals.join('. ')}.` : '', t.strengths.length ? `Strengths: ${t.strengths.join('. ')}.` : '', t.in_the_way.length ? `What gets in the way: ${t.in_the_way.join('. ')}.` : ''].filter(Boolean).join('\n').replace(/\.\.+/g, '.');
defineAction({
  name: 'summarize_assessment', title: 'Write the summary of an assessment', effect: 'read', permission: ['form_response.edit'], description: 'Drafts the short summary of the main needs from the saved answers of an open assessment. Private answers are left out. Nothing is saved: the person reads it, and uses it or not.',
  input: z.object({ response_id: z.uuid().describe('The open assessment.'), before: z.string().max(4000).nullish().describe('The draft to rewrite, with what the person changed in it.'), change: z.string().trim().max(500).nullish().describe('What the person wants changed in that draft.') }),
  run: async (ctx, i): Promise<{ text: string; by: 'ai' | 'app' }> => {
    const { getResponse } = await import('./forms.js'); const { response, definition: def } = await getResponse(ctx, i.response_id); if (!isInterview(def)) throw badRequest('This form has no summary to write.'); if (response.status !== 'draft') throw badRequest('This assessment is completed.');
    const { facts } = await formContext(ctx, String(response.member_id), response.episode_id as string | null); const scope = { ctx: facts, today: todayOf(ctx) }; const e = evaluateForm(def, (response.answers ?? {}) as Answers, scope); const told = summaryOf(def, e, scope); if (!told.needs.length && !told.goals.length) throw badRequest('There are no needs or goals to write from yet.');
    const { closedToAi, generate, readerOf } = await import('../ai/generate.js'); const { memberFor, newNumbers } = await import('../ai/write.js');
    // `generate` refuses when the AI is off for the agency, the plan or the member, or away: then the app writes the lines itself.
    try {
      const text = await closedToAi(async () => {
        const reader = readerOf(ctx); const { member, pronouns } = await memberFor(reader, response.member_id); const data = { member, ...told, ...(i.before ? { text_written_before: i.before, ...(i.change ? { change_asked_for: i.change } : {}) } : {}) }; const areas = told.needs.map((n) => n.area);
        const r = await generate(reader, { kind: 'write_assessment_summary', material: { data, pronouns }, schema: z.object({ text: z.string().trim().min(20).max(2500), covered: z.array(z.string()).max(40) }), form: '{"text": "the summary", "covered": ["each area from needs that the text names"]}',
          task: `Write the short summary at the end of an assessment, for the clinician who reviews it and the care team: three to seven sentences. Name every need in needs, what the member wants help with now first. Then the member's goals and strengths, and what gets in the way, if given. Say what was heard, and give no cause, diagnosis or advice.${!i.before ? '' : i.change ? ' Rewrite text_written_before: make the change in change_asked_for, and keep the rest, with what the person added to it. Leave a need out only if the change asks for that.' : ' Rewrite text_written_before in another way, and keep what the person added to it.'}`,
          check: (v) => { const bad = newNumbers(v.text, data); const miss = i.before && i.change ? [] : areas.filter((a) => !v.covered.includes(a)); return [...(bad.length ? [`These numbers are not in the data: ${bad.join(', ')}.`] : []), ...(miss.length ? [`These needs are missing: ${miss.join(', ')}.`] : [])]; } });
        return r.text;
      });
      return { text, by: 'ai' };
    } catch (e) { if (i.before) throw e; return { text: summaryLines(told), by: 'app' }; } // A rewrite that fails leaves the person's own draft alone.
  },
});

// ---------- Finishing ----------
/** What has to be settled before the assessment is completed: the tier with its reasons, and a word when staff chose another tier than the answers suggest. */
export async function settleTier(ctx: Ctx, response: Row, def: FormDefinition, evaluation: FormEvaluation, facts: Record<string, unknown>): Promise<Answers> {
  if (!def.contactTiers?.length) return {}; const chosen = evaluation.values.acuity_tier; if (isEmpty(chosen)) return {}; const s = await tierFor(ctx, response.episode_id as string | null, def, evaluation, facts); if (!s) return {};
  if (s.tier && s.tier !== chosen && String(evaluation.values.acuity_why ?? '').trim().length < 3) throw fieldError('acuity_why', 'Give the reason for a different tier.');
  return { acuity_reasons: s.reasons.filter((r) => r.tier === chosen).map((r) => r.key) };
}
export async function tierFor(ctx: Ctx, episodeId: string | null, def: FormDefinition, evaluation: Pick<FormEvaluation, 'values' | 'visible'>, facts: Record<string, unknown>) {
  const [p] = episodeId ? await query<{ name: string }>(`select coalesce(p.name, '') as name from o_episode e join o_payer p on p.id = e.payer_id where e.agency_id = $1 and e.id = $2`, [ctx.agency.id, episodeId]) : []; return suggestTier(def, evaluation, p?.name, { ctx: facts, today: todayOf(ctx) });
}
/** People named in the answers join the care team, once. What was said in private names nobody there. */
export async function joinCareTeam(ctx: Ctx, response: RecordRow, def: FormDefinition, evaluation: FormEvaluation): Promise<number> {
  const named = allFields(def).filter((f) => f.team && !f.sensitive && !f.private && evaluation.visible[f.key] && String((evaluation.values[f.key] as Row | undefined)?.name ?? '').trim()); if (!named.length || !ctx.can('care_team_member.create')) return 0;
  const have = new Set((await query<{ name: string }>(`select lower(trim(name)) as name from o_care_team_member where agency_id = $1 and member_id = $2 and deleted_at is null`, [ctx.agency.id, response.member_id])).map((r) => r.name)); const roles = await listOf(ctx.agency.id, 'care_team_role'); let n = 0;
  for (const f of named) { const c = evaluation.values[f.key] as Row; const name = String(c.name).trim(); if (have.has(name.toLowerCase())) continue; const role = roles.find((o) => o.label === f.team!.role)?.value ?? 'other'; await createRecord(ctx, 'care_team_member', { member_id: response.member_id, episode_id: response.episode_id ?? null, kind: 'outside', name, role, organization_name: c.organization || null, phone: c.phone || null, notes: `Named in ${String(response.form_name)} ${String(response.number)}` }); have.add(name.toLowerCase()); n += 1; }
  return n;
}

// ---------- Medicines ----------
const medicinesLeft = (a: Answers) => a.medicine_list === 'later' || (a.medicine_list === 'done' && a.medicine_more === 'later');
/** The list is finished another day: one task says so, from the moment it is said, and it closes when the rest was added. */
export async function medicinesLater(ctx: Ctx, response: RecordRow, before: Answers, after: Answers): Promise<void> {
  if (medicinesLeft(before) === medicinesLeft(after)) return; const key = `form_response:${response.id}:medicines`;
  if (medicinesLeft(after)) await createTask(ctx, { subject: 'Finish the medication list', description: 'Ask them to have their medicine bottles ready. Add the medicines on the health record.', member_id: String(response.member_id), episode_id: (response.episode_id as string | null) ?? null, due_date: addDays(todayOf(ctx), 7), source: 'Assessment', source_key: key });
  else await closeTask(ctx, key, after.medicine_list === 'done' ? undefined : 'Not needed any more');
}
const medicinesOf = (ctx: Ctx, memberId: string) => query<Row>(`select id, name, dose, frequency, route, prescriber, last_verified_on::text as checked, (coalesce(sensitive, false) or sensitive_tags is not null) as closed from o_medication where agency_id = $1 and member_id = $2 and deleted_at is null and status in ('active', 'on_hold') order by lower(name)`, [ctx.agency.id, memberId]);
/** The copy of the list that the finished assessment keeps. A restricted medicine stays on the record alone: an assessment is copied, printed and sent. */
export async function medicinesCopy(ctx: Ctx, response: Row, def: FormDefinition, evaluation: FormEvaluation): Promise<Answers> {
  const field = allFields(def).find((f) => f.chart === 'medication'); if (!field || !evaluation.visible[field.key] || !ctx.can('medication.view')) return {}; const routes = await listOf(ctx.agency.id, 'med_route');
  const rows = (await medicinesOf(ctx, String(response.member_id))).filter((m) => !m.closed); return rows.length ? { [field.key]: rows.map((m) => ({ name: m.name, dose: m.dose ?? '', often: m.frequency ?? '', taken: routes.find((o) => o.value === m.route)?.label ?? '', prescriber: m.prescriber ?? '' })) } : {};
}
/** Going through the whole list with the member is a medication review: every line was checked since the assessment began. "Takes none" is one as well. */
export async function medicinesReviewed(ctx: Ctx, response: RecordRow, evaluation: FormEvaluation): Promise<void> {
  const said = evaluation.values.medicine_list; if (!['done', 'none'].includes(String(said)) || !ctx.can('medication_reconciliation.create')) return; const memberId = String(response.member_id); const rows = await medicinesOf(ctx, memberId);
  if (said === 'none') { if (!rows.length) await (await import('./health-record.js')).recordNoMedications(ctx, memberId, 'member'); return; }
  const from = toDay(response.administered_on) ?? todayOf(ctx); if (!rows.length || evaluation.values.medicine_more !== 'no' || rows.some((m) => !m.checked || m.checked < from)) return;
  const { keptItems } = await import('./reconciliation-items.js'); const items = rows.map((m) => ({ medication_id: String(m.id), name: String(m.name), dose: m.dose, route: m.route, frequency: m.frequency, prescriber: m.prescriber, action: 'continue' as const, note: null })); const signer = signerOf(ctx);
  const made = await createRecord(ctx, 'medication_reconciliation', { member_id: memberId, performed_on: rows.map((m) => String(m.checked)).sort().at(-1), sources: ['member'], items: await keptItems(ctx, memberId, items) });
  await sysUpdate(ctx, 'medication_reconciliation', made.id, { completed_at: now().toISOString(), completed_by_name: [signer.name, signer.credentials].filter(Boolean).join(', ') });
}

// ---------- For the care plan ----------
/** The answers of a finished assessment with what they showed, and the areas where every question was really answered and nothing was found. Null for any other form. */
export async function answersWithFindings(ctx: Ctx, response: RecordRow): Promise<{ answers: Answers; closed: Set<string>; found: { list: FiredFinding[]; clear: Set<string>; minor: boolean; notes: PlanNotes } } | null> {
  const [v] = await query<{ definition: FormDefinition }>(`select definition from o_form_version where agency_id = $1 and id = $2`, [ctx.agency.id, response.form_version_id]); const def = v?.definition; if (!def?.findings?.length) return null;
  const { facts, age } = await formContext(ctx, String(response.member_id), response.episode_id as string | null); const given = (response.answers ?? {}) as Answers; const e = evaluateForm(def, given, { ctx: facts, today: String(response.administered_on ?? todayOf(ctx)).slice(0, 10) });
  const fields = new Map(allFields(def).map((f) => [f.key, f])); const real = (k: string) => !unanswered(fields.get(k)!, e.values[k]) && !['not_sure', 'not_today', 'declined'].includes(String(e.values[k])); const screens: Record<string, FormField[]> = { behavioral: [], substance: [] };
  for (const f of fields.values()) if (f.type === 'tool' && e.visible[f.key]) screens[f.tools?.some((t) => ['cage_aid', 'audit_c', 'dast10'].includes(t)) ? 'substance' : 'behavioral']!.push(f);
  const clear = new Set([...new Set(def.findings.map((f) => f.area))].filter((area) => { const keys = [...new Set(def.findings!.filter((f) => f.area === area).flatMap((f) => conditionFields(f.when).map((k) => k.split('.')[0]!)))].filter((k) => fields.has(k) && e.visible[k] && isInput(fields.get(k)!) && fields.get(k)!.type !== 'calculated' && !fields.get(k)!.optional).concat((screens[area] ?? []).map((f) => f.key)); return keys.length > 0 && keys.every(real) && !e.findings.some((f) => f.area === area); }));
  const said = (k: string) => (typeof e.values[k] === 'string' ? String(e.values[k]).trim() : ''); const own = ((Array.isArray(e.values.goals_top) ? e.values.goals_top : []) as Row[]).map((g) => String(g.goal ?? '').trim()).filter(Boolean);
  const notes = planNotes(def, e, { ctx: facts, today: todayOf(ctx) }); const lines = (list: PlanNote[]) => list.map((n) => n.text).join('\n');
  // Questions from before the ideas say nothing for the plan themselves: there the two answers are taken as they stand.
  const answers: Answers = { ...Object.fromEntries(Object.entries(given).filter(([k]) => e.visible[k] !== false)), strengths: lines(notes.strength) || [said('strengths_good_at'), said('strengths_coping')].filter(Boolean).join('\n'), barriers: lines(notes.barrier), culture: lines(notes.culture), member_goals: [...new Set([...own, said('goals_one_thing'), ...notes.step.filter((n) => n.field.startsWith('goals_one_thing') && !n.own).map((n) => n.said ?? n.text), said('goals_work_together')].filter(Boolean))].join('\n') };
  return { answers, closed: new Set([...fields.values()].filter((f) => f.sensitive).map((f) => f.key)), found: { list: e.findings, clear, minor: age !== null && age < 18, notes } };
}

// ---------- One line for the list of assessments ----------
/** A need in the words of one line, by the area of a finding, of a question `<area>_need` or of a found need. The list compares these words with the goals of the care plan (web MemberForms.tsx). */
const NEED_WORDS: Record<string, string> = { housing: 'housing', foster: 'foster care', school: 'school', development: 'growing and learning', adulthood: 'adult life', income: 'money', food: 'food', transportation: 'rides', social: 'support', physical: 'health', oral: 'teeth', medications: 'medicines', functional: 'daily living', caregiver: 'caregiver help', palliative: 'comfort care', pregnancy: 'pregnancy', behavioral: 'mental health', cognitive: 'memory', substance: 'substance use', safety: 'safety', legal: 'legal help', finance: 'money', utilities: 'money', employment: 'work and school', education: 'work and school' };
/** "Needs housing, food, rides". The line stands in a list, so nothing that only a restricted answer or a restricted need says is in it. */
async function needsLine(ctx: Ctx, response: RecordRow): Promise<string | null> {
  const [v] = await query<{ definition: FormDefinition }>(`select definition from o_form_version where agency_id = $1 and id = $2`, [ctx.agency.id, response.form_version_id]); const def = v?.definition; if (!def) return null;
  const { facts } = await formContext(ctx, String(response.member_id), response.episode_id as string | null); const given = (response.answers ?? {}) as Answers;
  const e = evaluateForm(def, given, { ctx: facts, today: toDay(response.administered_on) ?? todayOf(ctx) }); const closed = new Set(allFields(def).filter((f) => f.sensitive).map((f) => f.key));
  const said = Object.entries(given).flatMap(([k, x]) => (k.endsWith('_need') && !closed.has(k) && e.visible[k] !== false && (x === true || x === 'yes') ? [k.slice(0, -5)] : []));
  const found = await query<{ domain: string; status: string; sensitive: boolean | null }>(`select domain, status, sensitive from o_identified_need where agency_id = $1 and response_id = $2 and deleted_at is null`, [ctx.agency.id, response.id]);
  const dropped = new Set(found.filter((n) => n.status === 'dismissed').map((n) => NEED_WORDS[n.domain]));
  const areas = [...e.findings.filter((f) => !f.restricted).map((f) => f.area), ...said, ...found.filter((n) => n.sensitive !== true).map((n) => n.domain)];
  const words = [...new Set(areas.map((a) => NEED_WORDS[a]).filter((w) => w !== undefined && !dropped.has(w)))];
  return words.length ? `Needs ${words.join(', ')}` : null;
}
defineCopy({
  key: 'assessment needs', reason: 'What the signed assessment found', object: 'form_response', workSets: ['needs_summary'],
  when: (r) => `${r}.form_key = '${ownAssessment.key}' and ${r}.status in ('signed', 'amended')`,
  work: async (ctx, row) => ({ needs_summary: await needsLine(ctx, row) }),
  follows: { form_response: (c) => [c.record.id], identified_need: (c) => both(c, 'response_id') },
});

// ---------- The clinician ----------
/** The license with which this person signs as the clinician, or a refusal that says what is missing. */
export async function clinicianLicense(ctx: Ctx): Promise<string> {
  const { license, problem } = await licenseOf(ctx, ctx.user.id, { types: setupOf(ctx.agency.settings).signers }); if (!license) throw forbidden(`A licensed clinician signs this assessment. ${problem}`); return [license.type_label, license.number].filter(Boolean).join(' ');
}
/** Who has the signed assessment now, and whether that person can sign it as the clinician. */
export async function clinicianAsked(ctx: Ctx, id: string): Promise<{ name: string | null; licensed: boolean }> {
  const [r] = await query<{ user_id: string | null; name: string | null }>(`select i.reviewer_id as user_id, u.name from o_review_item i left join "user" u on u.id = i.reviewer_id where i.agency_id = $1 and i.object = 'form_response' and i.record_id = $2 and i.deleted_at is null order by i.created_at desc limit 1`, [ctx.agency.id, id]);
  return { name: r?.name ?? null, licensed: Boolean(r?.user_id && (await licenseOf(ctx, r.user_id, { types: setupOf(ctx.agency.settings).signers })).license) };
}
/** Whom the assessment goes to: the case's supervisor when licensed, else another licensed clinician who can open the case, else the supervisor. */
export async function clinicianFor(ctx: Ctx, episodeId: string | null): Promise<string | null> {
  const types = setupOf(ctx.agency.settings).signers; const first = await supervisorOf(ctx, ctx.user.id, episodeId); const may = async (id: string) => id !== ctx.user.id && Boolean((await licenseOf(ctx, id, { types })).license) && (!episodeId || await opensRecord(ctx.agency.id, id, 'episode', episodeId));
  if (first && await may(first)) return first; for (const id of await ableTo(ctx.agency.id, 'notes.cosign')) { if (id !== first && await may(id)) return id; } return first === ctx.user.id ? null : first;
}
/** The longest time between contacts that a tier allows, by the case's acuity: once a week, three times a month and once a month (Form C, July 2026, page 18). */
const TIER_DAYS: Record<string, number> = { high: 7, normal: 10, low: 30 };
/** The tier that the clinician signed becomes the case's priority, with the reasons, and says how often to be in contact. */
export async function tierToCase(ctx: Ctx, response: RecordRow, def: FormDefinition, evaluation: FormEvaluation, facts: Record<string, unknown>): Promise<void> {
  if (!response.episode_id || !def.contactTiers?.length) return; const s = await tierFor(ctx, String(response.episode_id), def, evaluation, facts); const t = s?.set.tiers.find((x) => x.key === evaluation.values.acuity_tier); if (!s || !t) return;
  const why = String(evaluation.values.acuity_why ?? '').trim(); const reasons = s.reasons.filter((r) => r.tier === t.key).map((r) => r.label); const words = [String(typeof t.label === 'string' ? t.label : t.label.en), ...(why ? [why] : reasons)].join('. ').slice(0, 300);
  const days = TIER_DAYS[t.acuity] ?? null; const [e] = await query<{ acuity: string | null; acuity_reason: string | null; contact_days: number | null }>(`select acuity, acuity_reason, contact_days from o_episode where agency_id = $1 and id = $2`, [ctx.agency.id, response.episode_id]); if (e?.acuity === t.acuity && e.acuity_reason === words && Number(e.contact_days ?? 0) === (days ?? 0)) return;
  await updateRecord(ctx, 'episode', String(response.episode_id), { acuity: t.acuity, acuity_reason: words, contact_days: days, acuity_set_on: todayOf(ctx) }, { system: true, reason: `From ${String(response.form_name)} ${String(response.number)}` });
}
