// What our own assessment (own-assessment.ts) does besides being a form: the questions reach an agency as a new version, known answers wait to be confirmed with their source,
// a screening tool is opened inside a question and brings its result back, and finishing it settles the contact tier, the care team and the clinician who signs.
// Precedents: Epic's Compass Rose assessments (known facts are confirmed, not asked again), Healthie (a screening inside the intake form), Medallia Interview view (one topic at a time).
import { z } from 'zod';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden, logFailure } from '../../lib/errors.js';
import { ableTo } from '../../platform/by-role.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { agencyPicklists, createRecord, updateRecord } from '../../platform/engine.js';
import { opensRecord } from '../../platform/opens.js';
import type { RecordRow } from '../../platform/types.js';
import { ownAssessmentOn, setupOf } from '../planforms/assessment-choice.js';
import { assertReleased } from '../platform-console/switches.js';
import { licenseOf } from '../workforce/license.js';
import { formContext, logEvent, supervisorOf, sysUpdate, todayOf } from './common.js';
import { allFields, conditionFields, evaluateForm, isEmpty, isInput, suggestTier, unanswered, type Answers, type FiredFinding, type FormDefinition, type FormEvaluation, type FormField, type ToolAnswer } from './forms-eval.js';
import { ownAssessment } from './own-assessment.js';
import { ecmAssessment, EARLIER_EDITIONS } from './standard-forms.js';
import { hashOf } from './rules.js';
import { asShipped } from '../workflow/store.js';

type Row = Record<string, any>;
export const isInterview = (def: FormDefinition | null | undefined): boolean => def?.settings?.layout === 'interview';

// ---------- The questions ----------
/** Checksums of our earlier editions of the questions: a form that still has one of them, unchanged, gets the next edition. */
const EARLIER: string[] = [];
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
  put('member_phone', m.phone, RECORD); put('member_language', (await word('language', m.spoken_language))[0], RECORD); put('member_interpreter', m.interpreter_needed === true ? 'yes' : null, RECORD); put('member_email', m.email, RECORD); put('member_best_contact', m.best_time, RECORD); put('member_preferred_name', m.preferred_name, RECORD, false);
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
  const key = field.record!.slice('member.'.length); if (key === 'interpreter_needed') return [key, value === 'yes']; if (!['spoken_language', 'race'].includes(key)) return [key, value];
  const list = await listOf(ctx.agency.id, key === 'race' ? 'race' : 'language'); const by = (label: unknown) => list.find((o) => o.label === label)?.value; return [key, Array.isArray(value) ? value.map(by).filter(Boolean) : by(value) ?? null];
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
const answerOf = (r: Row, name: string): ToolAnswer => { const done = r.status !== 'draft'; const score = r.total_score === null || r.total_score === undefined ? '' : `Score ${Number(r.total_score)}`; return { response_id: String(r.id), form_key: String(r.form_key), name, done, result: done ? [score, r.score_band].filter(Boolean).join(', ') || null : null, on: done ? String(r.administered_on instanceof Date ? r.administered_on.toISOString() : r.administered_on ?? '').slice(0, 10) || null : null }; };
/** The tool answers of an assessment as the screenings stand now. */
export async function withTools(agencyId: string, def: FormDefinition, answers: Answers): Promise<Answers> {
  const asked = allFields(def).filter((f) => f.type === 'tool' && (answers[f.key] as ToolAnswer | undefined)?.response_id); if (!asked.length) return answers;
  const rows = await query<Row>(`select id, form_key, form_name, status, total_score, score_band, administered_on::text as administered_on from o_form_response where agency_id = $1 and id = any($2::uuid[]) and deleted_at is null`, [agencyId, asked.map((f) => (answers[f.key] as ToolAnswer).response_id)]);
  const out = { ...answers }; for (const f of asked) { const r = rows.find((x) => x.id === (answers[f.key] as ToolAnswer).response_id); if (r) out[f.key] = answerOf(r, String(r.form_name)); else delete out[f.key]; } return out;
}
/** A screening that was opened inside an assessment is completed: its result stands there at once. */
export async function toolDone(ctx: Ctx, tool: RecordRow): Promise<void> {
  if (!tool.asked_in_id) return; const [parent] = await query<{ id: string; status: string }>(`select id, status from o_form_response where agency_id = $1 and id = $2 and deleted_at is null`, [ctx.agency.id, tool.asked_in_id]); if (parent?.status !== 'draft') return;
  const { saveResponse } = await import('./forms.js'); await saveResponse(ctx, parent.id, { [String(tool.asked_in_field)]: answerOf(tool, String(tool.form_name)) }, { merge: true }).catch(logFailure('A screening result was not put into its assessment'));
}
defineAction({
  name: 'start_assessment_tool', title: 'Open a screening tool in an assessment', effect: 'draft', permission: ['form_response.create', 'form_response.edit'], description: 'Starts a screening tool, such as PHQ-9, from its question in an open assessment. The result goes back into the assessment when the tool is completed.',
  input: z.object({ response_id: z.uuid().describe('The open assessment.'), field: z.string().max(120).describe('The question.'), form_key: z.string().max(60).describe('The tool.') }),
  run: async (ctx, i) => {
    const { getResponse, saveResponse, startResponse } = await import('./forms.js'); const parent = await getResponse(ctx, i.response_id); const field = allFields(parent.definition).find((f) => f.key === i.field && f.type === 'tool'); if (!field) throw fieldError('field', 'Choose a question that asks for a screening tool.'); if (parent.response.status !== 'draft') throw badRequest('This assessment is completed.');
    const open = (parent.response.answers as Answers)[i.field] as ToolAnswer | undefined; if (open?.response_id && open.form_key === i.form_key && !open.done) return { id: open.response_id };
    const allowed = await query(`select 1 from o_form_definition where agency_id = $1 and key = $2 and category = 'instrument' and status = 'published' and deleted_at is null`, [ctx.agency.id, i.form_key]); if (!allowed.length) throw fieldError('form_key', 'This screening tool is not published.');
    const how = ({ in_person: 'in_person', phone: 'phone', video: 'video', both: 'in_person' } as Record<string, string>)[String((parent.response.answers as Answers).visit_method)] ?? null;
    const made = await startResponse(ctx, { formKey: i.form_key, memberId: String(parent.response.member_id), episodeId: parent.response.episode_id as string | null, answerSource: how, askedIn: { id: i.response_id, field: i.field } });
    await saveResponse(ctx, i.response_id, { [i.field]: answerOf(made.response, String(made.response.form_name)) }, { merge: true }); return { id: String(made.response.id) };
  },
});

// ---------- Finishing ----------
/** What has to be settled before the assessment is completed: the tier with its reasons, and a word when staff chose another tier than the answers suggest. */
export async function settleTier(ctx: Ctx, response: Row, def: FormDefinition, evaluation: FormEvaluation, facts: Record<string, unknown>): Promise<Answers> {
  if (!def.contactTiers?.length) return {}; const chosen = evaluation.values.acuity_tier; if (isEmpty(chosen)) return {}; const s = await tierFor(ctx, response.episode_id as string | null, def, evaluation, facts); if (!s) return {};
  if (s.tier && s.tier !== chosen && String(evaluation.values.acuity_why ?? '').trim().length < 3) throw fieldError('acuity_why', 'Give the reason for a different contact tier.');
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

// ---------- For the care plan ----------
/** The answers of a finished assessment with what they showed, and the areas where every question was really answered and nothing was found. Null for any other form. */
export async function answersWithFindings(ctx: Ctx, response: RecordRow): Promise<{ answers: Answers; closed: Set<string>; found: { list: FiredFinding[]; clear: Set<string>; minor: boolean } } | null> {
  const [v] = await query<{ definition: FormDefinition }>(`select definition from o_form_version where agency_id = $1 and id = $2`, [ctx.agency.id, response.form_version_id]); const def = v?.definition; if (!def?.findings?.length) return null;
  const { facts, age } = await formContext(ctx, String(response.member_id), response.episode_id as string | null); const given = (response.answers ?? {}) as Answers; const e = evaluateForm(def, given, { ctx: facts, today: String(response.administered_on ?? todayOf(ctx)).slice(0, 10) });
  const fields = new Map(allFields(def).map((f) => [f.key, f])); const real = (k: string) => !unanswered(fields.get(k)!, e.values[k]) && !['not_sure', 'not_today'].includes(String(e.values[k])); const screens: Record<string, FormField[]> = { behavioral: [], substance: [] };
  for (const f of fields.values()) if (f.type === 'tool' && e.visible[f.key]) screens[f.tools?.some((t) => ['cage_aid', 'audit_c', 'dast10'].includes(t)) ? 'substance' : 'behavioral']!.push(f);
  const clear = new Set([...new Set(def.findings.map((f) => f.area))].filter((area) => { const keys = [...new Set(def.findings!.filter((f) => f.area === area).flatMap((f) => conditionFields(f.when).map((k) => k.split('.')[0]!)))].filter((k) => fields.has(k) && e.visible[k] && isInput(fields.get(k)!) && fields.get(k)!.type !== 'calculated' && !fields.get(k)!.optional).concat((screens[area] ?? []).map((f) => f.key)); return keys.length > 0 && keys.every(real) && !e.findings.some((f) => f.area === area); }));
  const said = (k: string) => (typeof e.values[k] === 'string' ? String(e.values[k]).trim() : ''); const own = ((Array.isArray(e.values.goals_top) ? e.values.goals_top : []) as Row[]).map((g) => String(g.goal ?? '').trim()).filter(Boolean);
  const answers: Answers = { ...Object.fromEntries(Object.entries(given).filter(([k]) => e.visible[k] !== false)), strengths: [said('strengths_good_at'), said('strengths_coping')].filter(Boolean).join('\n'), member_goals: [...new Set([...own, said('goals_one_thing'), said('goals_work_together')].filter(Boolean))].join('\n') };
  return { answers, closed: new Set([...fields.values()].filter((f) => f.sensitive).map((f) => f.key)), found: { list: e.findings, clear, minor: age !== null && age < 18 } };
}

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
