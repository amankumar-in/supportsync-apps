// The onboarding questionnaire of one agency: the questions (editable data), the answers with their full history,
// the secure link an agency contact uses before anyone is invited, and what the answers switch on.
import { button, hello, mailIn } from '../../messaging/mail.js';
import type { AgencyRow } from '../../../lib/context.js';
import { part2Arrived } from '../../security/part2-mode.js';
import { systemCtxFor } from '../../workflow/store.js';
import { DEFAULT_ZONE, dayIn } from '../../../lib/agency-date.js';
import { randomBytes } from 'node:crypto';
import { query } from '../../../db/client.js';
import { enterAgency } from '../../../db/scope.js';
import { now } from '../../../lib/clock.js';
import { badRequest, notFound } from '../../../lib/errors.js';
import { registerDdl } from '../../../platform/ddl.js';
import { validNpi } from '../../../platform/engine.js';
import type { Operator } from '../access.js';
import { PLANS, PROGRAMS, planById } from '../registry.js';
import { loadAgency, patchPlatformInfo, platformInfo, type PlatformInfo } from '../tenant-info.js';
import { cellRows, getSetting, openCell, recordChange, setFact, setSetting, type Actor } from './cells.js';
import { DEFAULT_QUESTIONS, LEGAL_TEMPLATES, PER_PLAN_FACT, QUESTION_TYPES, SECTIONS, templateProblems, type Question, type QuestionType } from './defaults.js';
import { answerProblem, cellsFromSelections, deriveCompliance, perPlanEntry, planningFacts, score, type Answers, type Scorecard } from './scorecard.js';

registerDdl(
  `create table if not exists pc_questionnaire (
     agency_id uuid primary key references agency(id) on delete cascade, token text unique, token_created_at timestamptz, token_created_by text,
     selected_plans text[] not null default '{}', assignments jsonb not null default '{}', updated_at timestamptz not null)`,
  `create table if not exists pc_answer (
     id bigserial primary key, agency_id uuid not null references agency(id) on delete cascade, question_id text not null, value jsonb,
     by_id text, by_name text not null, via text not null, at timestamptz not null)`,
  `create index if not exists pc_answer_idx on pc_answer (agency_id, question_id, id desc)`,
  `create table if not exists pc_legal_approval (
     id bigserial primary key, agency_id uuid not null references agency(id) on delete cascade, template_key text not null, template_version text not null,
     approved_on date not null, lawyer_name text, reference text, recorded_by text, recorded_by_name text, recorded_at timestamptz not null)`,
);

/** Who gave an answer. Through the secure link there is no account, so the person's typed name is kept. */
export interface Respondent { id: string | null; name: string; via: 'operator' | 'link' | 'agency'; actor: Actor }

// ---- the questions, stored as data ----
interface QuestionSetting { standard: Record<string, { text?: string; why?: string }>; extra: Question[] }
const loadQuestionSetting = () => getSetting<QuestionSetting>('questions', { standard: {}, extra: [] });

export async function getQuestions(): Promise<Question[]> {
  const setting = await loadQuestionSetting();
  const all = [...DEFAULT_QUESTIONS.map((q) => ({ ...q, ...(setting.standard[q.id] ?? {}) })), ...setting.extra.map((q) => ({ ...q, standard: false }))];
  const order = (section: string) => { const i = SECTIONS.indexOf(section); return i < 0 ? SECTIONS.length : i; };
  return all.map((q, index) => ({ q, index })).sort((a, b) => order(a.q.section) - order(b.q.section) || a.index - b.index).map((x) => x.q);
}

/** Q01 to Q30 keep their ID, type and rules; an Operator may reword the question and the reason it is asked. */
export async function editStandardQuestion(id: string, patch: { text?: string; why?: string }, operator: Operator): Promise<void> {
  if (!DEFAULT_QUESTIONS.some((q) => q.id === id)) throw notFound('Question');
  const setting = await loadQuestionSetting();
  const before = setting.standard[id] ?? null;
  setting.standard[id] = { ...(setting.standard[id] ?? {}), ...(patch.text?.trim() ? { text: patch.text.trim() } : {}), ...(patch.why?.trim() ? { why: patch.why.trim() } : {}) };
  await setSetting('questions', setting, operator);
  await recordChange(operator, { action: 'question.edit', area: 'readiness', target: id, summary: `Wording of onboarding question ${id} changed.`, before, after: setting.standard[id] });
}

export interface ExtraQuestionInput { section: string; text: string; why: string; type: QuestionType; required: boolean; blocksGoLive: boolean; options?: string[] }
/** Extra questions (for a market or program) get their own IDs, X01 onward. Q01 to Q30 are never changed by this. */
export async function saveExtraQuestion(id: string | null, input: ExtraQuestionInput, operator: Operator): Promise<Question> {
  if (!QUESTION_TYPES.includes(input.type)) throw badRequest('Choose an answer type from the list.');
  if (!input.text.trim() || !input.section.trim()) throw badRequest('A question needs its wording and a section.');
  const setting = await loadQuestionSetting();
  const existing = id ? setting.extra.find((q) => q.id === id) : undefined;
  if (id && !existing) throw notFound('Question');
  const numbers = setting.extra.map((q) => Number(q.id.slice(1))).filter(Number.isFinite);
  const question: Question = {
    id: existing?.id ?? `X${String((numbers.length ? Math.max(...numbers) : 0) + 1).padStart(2, '0')}`, section: input.section.trim(), text: input.text.trim(), why: input.why.trim(),
    type: existing?.type ?? input.type, required: input.required, blocksGoLive: input.blocksGoLive, standard: false,
    ...(input.options?.length ? { options: input.options.filter((o) => o.trim()).map((o) => ({ value: o.trim(), label: o.trim() })) } : {}),
  };
  setting.extra = existing ? setting.extra.map((q) => (q.id === question.id ? question : q)) : [...setting.extra, question];
  await setSetting('questions', setting, operator);
  await recordChange(operator, { action: existing ? 'question.extra.edit' : 'question.extra.add', area: 'readiness', target: question.id, summary: `Extra onboarding question ${question.id} ${existing ? 'changed' : 'added'}: "${question.text}".`, before: existing ?? null, after: question });
  return question;
}

export async function removeExtraQuestion(id: string, reason: string, operator: Operator): Promise<void> {
  const setting = await loadQuestionSetting();
  const existing = setting.extra.find((q) => q.id === id);
  if (!existing) throw notFound('Question');
  if (!reason.trim()) throw badRequest('Reason for removing the question is required.');
  setting.extra = setting.extra.filter((q) => q.id !== id);
  await setSetting('questions', setting, operator);
  await recordChange(operator, { action: 'question.extra.remove', area: 'readiness', target: id, summary: `Extra onboarding question ${id} removed. Answers already given are kept in the history.`, before: existing, reason });
}

/** Whether a count of zero in Q18 turns confidential-address substitution on. Research default; not confirmed. */
export interface ZeroCountSetting { value: boolean; confirmed: boolean; note: string }
export const zeroCountSetting = () => getSetting<ZeroCountSetting>('q18_zero_turns_on', { value: true, confirmed: false, note: 'Research default: any entered value turns it on. Not confirmed by a lawyer or contract.' });

// ---- one agency's questionnaire ----
interface QuestionnaireRow { agency_id: string; token: string | null; token_created_at: Date | null; selected_plans: string[]; assignments: Record<string, { name: string; email?: string | null }>; updated_at: Date }
export interface AnswerRecord { questionId: string; value: unknown; byName: string; via: string; at: string }

async function row(agencyId: string): Promise<QuestionnaireRow> {
  const [existing] = await query<QuestionnaireRow>(`select * from pc_questionnaire where agency_id = $1`, [agencyId]);
  if (existing) return existing;
  await loadAgency(agencyId);
  const [made] = await query<QuestionnaireRow>(`insert into pc_questionnaire (agency_id, updated_at) values ($1, $2) on conflict (agency_id) do update set updated_at = pc_questionnaire.updated_at returning *`, [agencyId, now()]);
  return made!;
}

export async function currentAnswers(agencyId: string): Promise<Map<string, AnswerRecord>> {
  const rows = await query<{ question_id: string; value: unknown; by_name: string; via: string; at: Date }>(`select distinct on (question_id) question_id, value, by_name, via, at from pc_answer where agency_id = $1 order by question_id, id desc`, [agencyId]);
  return new Map(rows.map((r) => [r.question_id, { questionId: r.question_id, value: r.value, byName: r.by_name, via: r.via, at: new Date(r.at).toISOString() }]));
}

export interface QuestionnaireView {
  agencyId: string; questions: Question[]; sections: string[]; selectedPlans: string[]; answers: Record<string, AnswerRecord>;
  assignments: QuestionnaireRow['assignments']; scorecard: Scorecard; compliance: ReturnType<typeof deriveCompliance>; zeroCount: ZeroCountSetting; goLiveApprover: string | null;
}

/** The plans a question must be answered for: those of the agency's own plan and program list, and those ticked for which no program is chosen yet (PROG-260). */
async function plansOf(agencyId: string, selected: string[]): Promise<string[]> {
  const cells = new Set((await query<{ plan_id: string }>(`select distinct plan_id from pc_cell where agency_id = $1`, [agencyId])).map((c) => c.plan_id)); return PLANS.map((p) => p.id).filter((id) => cells.has(id) || selected.includes(id));
}

export async function loadQuestionnaire(agencyId: string): Promise<QuestionnaireView> {
  const [meta, questions, answers, zeroCount] = await Promise.all([row(agencyId), getQuestions(), currentAnswers(agencyId), zeroCountSetting()]); const plans = await plansOf(agencyId, meta.selected_plans);
  // Answers to a question that was later removed stay in the history but are left out of the score.
  const known = new Set(questions.map((q) => q.id));
  const values: Answers = Object.fromEntries([...answers.values()].filter((a) => known.has(a.questionId)).map((a) => [a.questionId, a.value]));
  const q30 = values.Q30;
  return {
    agencyId, questions, sections: [...new Set(questions.map((q) => q.section))], selectedPlans: plans, assignments: meta.assignments ?? {},
    answers: Object.fromEntries([...answers.values()].filter((a) => known.has(a.questionId)).map((a) => [a.questionId, a])),
    scorecard: score(questions, values, plans), compliance: deriveCompliance(values, { zeroCountTurnsOn: zeroCount.value }), zeroCount,
    goLiveApprover: typeof q30 === 'string' && q30.trim() ? q30.trim() : null,
  };
}

/** The name the agency gave in Q30: the agency-side go-live approver. */
export async function goLiveApproverName(agencyId: string): Promise<string | null> {
  const answer = (await currentAnswers(agencyId)).get('Q30')?.value;
  return typeof answer === 'string' && answer.trim() ? answer.trim() : null;
}

/** Saves one answer. The earlier answer is kept. An answer to a question ID that is not in the questionnaire is refused. */
export async function saveAnswer(agencyId: string, questionId: string, value: unknown, who: Respondent): Promise<void> {
  const questions = await getQuestions();
  const question = questions.find((q) => q.id === questionId);
  if (!question) throw badRequest(`"${questionId}" is not a question in the questionnaire.`);
  if (!who.name.trim()) throw badRequest('Your name is required.');
  const problem = answerProblem(question, value);
  if (problem) throw badRequest(`${questionId}: ${problem}`);
  const plans = await plansOf(agencyId, (await row(agencyId)).selected_plans);
  if (question.type === 'per_plan' && value && typeof value === 'object') {
    const outside = Object.keys(value).filter((id) => !plans.includes(id));
    if (outside.length) throw badRequest(`${planById(outside[0]!)?.shortName ?? outside[0]} is not one of the health plans selected for this agency. Select it first.`);
    for (const planId of Object.keys(value)) {
      const bad = (perPlanEntry(value, planId)?.programs ?? []).filter((key) => !PROGRAMS.some((p) => p.key === key));
      if (bad.length) throw badRequest(`"${bad[0]}" is not a program in the program list.`);
    }
  }
  const before = (await currentAnswers(agencyId)).get(questionId);
  if (before && JSON.stringify(before.value) === JSON.stringify(value ?? null)) return;
  await query(`insert into pc_answer (agency_id, question_id, value, by_id, by_name, via, at) values ($1,$2,$3,$4,$5,$6,$7)`, [agencyId, questionId, JSON.stringify(value ?? null), who.id, who.name.trim(), who.via, now()]);
  await query(`update pc_questionnaire set updated_at = $2 where agency_id = $1`, [agencyId, now()]);
  // The audit entry never carries the answer itself: answers can name staff.
  await recordChange(who.actor, { action: 'questionnaire.answer', area: 'readiness', agencyId, target: questionId, summary: `Onboarding answer ${questionId} ${before ? 'changed' : 'given'} by ${who.name.trim()}${who.via === 'link' ? ' through the secure link' : ''}.`, agencySummary: `Onboarding answer ${questionId} ${before ? 'changed' : 'recorded'}${who.via === 'operator' ? ' by SupportSync' : ` by ${who.name.trim()}`}.` }, who.via === 'agency');
  await applyAnswers(agencyId, who);
  if (typeof value === 'string') await fillProfile(agencyId, questionId, value.trim());
  // A program under 42 CFR Part 2 is the agency's own call, with its counsel: its privacy officer gets the task (CONS-062).
  if (questionId === 'Q04' && (value === 'yes' || value === 'unsure')) {
    const [agency] = await query<AgencyRow>(`select * from agency where id = $1`, [agencyId]);
    if (agency) await part2Arrived(await systemCtxFor(agency));
  }
}

/** What the questionnaire asks in the profile's own words goes into the profile when that is still empty, so that it is not typed twice. */
async function fillProfile(agencyId: string, questionId: string, said: string): Promise<void> {
  // Q01 also asks for other trading names: only an answer that is one name is the legal name.
  if (questionId === 'Q01' && said && said.length <= 200 && !/doing business|\bd\.?\/?b\.?\/?a\b|[;\n]/i.test(said)) await query(`update agency set legal_name = $2 where id = $1 and coalesce(legal_name, '') = ''`, [agencyId, said]);
  if (questionId === 'Q03') {
    const numbers = new Set((said.match(/\b\d{10}\b/g) ?? []).filter(validNpi));
    if (numbers.size === 1) await query(`update agency set npi = $2 where id = $1 and coalesce(npi, '') = ''`, [agencyId, [...numbers][0]]);
  }
}

export async function setSelectedPlans(agencyId: string, plans: string[], who: Respondent): Promise<void> {
  const unknown = plans.filter((id) => !PLANS.some((p) => p.id === id));
  if (unknown.length) throw badRequest(`"${unknown[0]}" is not a health plan in the plan list.`);
  const meta = await row(agencyId);
  const next = PLANS.map((p) => p.id).filter((id) => plans.includes(id));
  const kept = (await plansOf(agencyId, [])).filter((id) => !next.includes(id)); if (kept.length) throw badRequest(`${planById(kept[0]!)!.shortName} stays selected: your agency already works with this health plan.`);
  if (JSON.stringify(next) === JSON.stringify(meta.selected_plans)) return;
  await query(`update pc_questionnaire set selected_plans = $2, updated_at = $3 where agency_id = $1`, [agencyId, next, now()]);
  const names = next.map((id) => planById(id)!.shortName).join(', ') || 'none';
  await recordChange(who.actor, { action: 'questionnaire.plans', area: 'readiness', agencyId, summary: `Health plans selected on the onboarding questionnaire: ${names}.`, before: meta.selected_plans, after: next, agencySummary: `Health plans selected for onboarding: ${names}.` }, who.via === 'agency');
  await applyAnswers(agencyId, who);
}

export async function assignQuestion(agencyId: string, questionId: string, assignee: { name: string; email?: string | null } | null, who: Respondent): Promise<void> {
  if (!(await getQuestions()).some((q) => q.id === questionId)) throw badRequest(`"${questionId}" is not a question in the questionnaire.`);
  const meta = await row(agencyId);
  const assignments = { ...(meta.assignments ?? {}) };
  if (assignee?.name.trim()) assignments[questionId] = { name: assignee.name.trim(), email: assignee.email?.trim() || null }; else delete assignments[questionId];
  await query(`update pc_questionnaire set assignments = $2, updated_at = $3 where agency_id = $1`, [agencyId, JSON.stringify(assignments), now()]);
  // The colleague is sent the questionnaire's secure link, once for each address a question is given to (CONS-056). The email names no answer and no member.
  const to = assignee?.name.trim() ? assignee.email?.trim().toLowerCase() : null;
  if (to && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to) && meta.token && meta.assignments?.[questionId]?.email?.toLowerCase() !== to) {
    const { queueOutbox } = await import('../../scheduling/tables.js'); const { publicBaseUrl } = await import('../../scheduling/access.js');
    await queueOutbox({ agencyId, channel: 'email', to, kind: 'onboarding', meta: { staff: true }, at: now(), subject: 'A question for you in your SupportSync setup questionnaire', body: mailIn('en', 'A question for you', hello(assignee!.name.trim().split(' ')[0]), `${who.name} asked for your help with a question in the SupportSync setup questionnaire.`, button('Answer the question', `${publicBaseUrl()}/questionnaire/${meta.token}`, true)) });
  }
  await recordChange(who.actor, { action: 'questionnaire.assign', area: 'readiness', agencyId, target: questionId, summary: `Onboarding question ${questionId} ${assignee?.name.trim() ? 'assigned to a colleague' : 'unassigned'} by ${who.name}.` }, who.via === 'agency');
}

export async function answerHistory(agencyId: string, questionId: string) {
  const rows = await query<{ id: number; value: unknown; by_name: string; via: string; at: Date }>(`select id, value, by_name, via, at from pc_answer where agency_id = $1 and question_id = $2 order by id desc`, [agencyId, questionId]);
  return rows.map((r) => ({ id: r.id, value: r.value, byName: r.by_name, via: r.via, at: new Date(r.at).toISOString() }));
}

/**
 * Recalculates everything the current answers decide: compliance settings (kept with question, answer, person and date),
 * planning facts (Q22 to Q27, which change no setting), the cells the selections call for (opened at level 0 at once),
 * and the cell facts fed by Q05 to Q07 (only where a document reference was given).
 */
export async function applyAnswers(agencyId: string, who: Respondent): Promise<void> {
  const view = await loadQuestionnaire(agencyId);
  const values: Answers = Object.fromEntries(Object.values(view.answers).map((a) => [a.questionId, a.value]));
  const agency = await loadAgency(agencyId);
  const info = platformInfo(agency);
  const fromAgency = who.via !== 'operator';

  const compliance: PlatformInfo['compliance'] = { ...info.compliance };
  for (const flag of view.compliance) {
    const answer = view.answers[flag.questionId];
    const stored = compliance[flag.key];
    if (!answer && !stored) continue;
    if (stored && stored.on === flag.on && JSON.stringify(stored.answer ?? null) === JSON.stringify(flag.answer)) continue;
    compliance[flag.key] = { on: flag.on, question: flag.questionId, answer: flag.answer, by: answer?.byName ?? who.name, at: answer?.at ?? now().toISOString(), note: flag.on ? flag.note : 'Off: the current answer does not turn this on.' };
    if ((stored?.on ?? false) !== flag.on) {
      const summary = `${flag.label} turned ${flag.on ? 'on' : 'off'} from onboarding answer ${flag.questionId}.${flag.on ? ` ${flag.note}` : ''}`;
      await recordChange(who.actor, { action: 'compliance.setting', area: 'readiness', agencyId, target: flag.key, summary, before: stored ?? null, after: compliance[flag.key], agencySummary: summary }, fromAgency && who.via === 'agency');
    }
  }
  const facts = { ...info.planningFacts, onboarding: planningFacts(view.questions, values) };
  if (JSON.stringify(compliance) !== JSON.stringify(info.compliance) || JSON.stringify(facts) !== JSON.stringify(info.planningFacts)) await patchPlatformInfo(agencyId, { compliance, planningFacts: facts });

  const operator = who.via === 'operator' ? (who.actor as Operator) : null;
  for (const cell of cellsFromSelections((await row(agencyId)).selected_plans, values.Q09)) await openCell({ agencyId, planId: cell.planId, program: cell.program, operator });

  for (const cell of await cellRows(`where c.agency_id = $1`, [agencyId])) {
    for (const [questionId, factKey] of Object.entries(PER_PLAN_FACT)) {
      const entry = perPlanEntry(values[questionId], cell.plan_id);
      const usable = !!entry && !!entry.value.trim() && entry.value.trim().toLowerCase() !== 'unsure' && !!entry.documentRef?.trim() && (entry.programs ?? []).includes(cell.program);
      const current = cell.facts?.[factKey];
      if (usable) {
        // A confirmation an Operator recorded on the cell itself is never overwritten by the questionnaire.
        if (current?.status === 'confirmed' && current.source !== 'questionnaire') continue;
        await setFact(cell.id, factKey, { status: 'confirmed', documentRef: entry!.documentRef, note: entry!.value.trim(), source: 'questionnaire' }, who.actor ?? { user: { id: 'secure-link', name: `${who.name} (secure link)`, email: '' }, ip: '' }, who.via === 'agency');
      } else if (current?.status === 'confirmed' && current.source === 'questionnaire') {
        await setFact(cell.id, factKey, { status: 'unknown', reason: `Onboarding answer ${questionId} no longer gives a value, a document reference and this program for this plan.`, source: 'questionnaire' }, who.actor, who.via === 'agency');
      }
    }
  }
}

// ---- the secure link ----
export async function createLink(agencyId: string, operator: Operator): Promise<string> {
  await row(agencyId);
  const token = randomBytes(24).toString('base64url');
  await query(`update pc_questionnaire set token = $2, token_created_at = $3, token_created_by = $4 where agency_id = $1`, [agencyId, token, now(), operator.user.name]);
  await recordChange(operator, { action: 'questionnaire.link', area: 'readiness', agencyId, summary: 'A new secure link to the onboarding questionnaire was made. Any earlier link stopped working.', agencySummary: 'SupportSync made a secure link to your onboarding questionnaire.' });
  return token;
}
export async function revokeLink(agencyId: string, operator: Operator): Promise<void> {
  await query(`update pc_questionnaire set token = null where agency_id = $1`, [agencyId]);
  await recordChange(operator, { action: 'questionnaire.link.revoke', area: 'readiness', agencyId, summary: 'The secure link to the onboarding questionnaire was turned off.', agencySummary: 'SupportSync turned off the secure link to your onboarding questionnaire.' });
}
export async function linkInfo(agencyId: string): Promise<{ token: string | null; createdAt: string | null }> {
  const meta = await row(agencyId);
  return { token: meta.token, createdAt: meta.token_created_at ? new Date(meta.token_created_at).toISOString() : null };
}
export async function agencyByToken(token: string): Promise<{ agencyId: string; agencyName: string }> {
  const [found] = token.length >= 20 ? await query<{ agency_id: string; name: string }>(`select q.agency_id, a.name from pc_questionnaire q join agency a on a.id = q.agency_id where q.token = $1`, [token]) : [];
  if (!found) throw notFound('This link is no longer valid. Ask SupportSync for a new one. Questionnaire');
  enterAgency(found.agency_id);
  return { agencyId: found.agency_id, agencyName: found.name };
}

// ---- legal template pack ----
export interface LegalApproval { templateKey: string; templateVersion: string; approvedOn: string; lawyerName: string | null; reference: string | null; recordedByName: string | null; recordedAt: string }
export async function legalPack(agencyId: string) {
  const rows = await query<{ template_key: string; template_version: string; approved_on: string; lawyer_name: string | null; reference: string | null; recorded_by_name: string | null; recorded_at: Date }>(`select * from pc_legal_approval where agency_id = $1 order by id desc`, [agencyId]);
  return LEGAL_TEMPLATES.map((template) => {
    const approvals: LegalApproval[] = rows.filter((r) => r.template_key === template.key).map((r) => ({ templateKey: r.template_key, templateVersion: r.template_version, approvedOn: r.approved_on, lawyerName: r.lawyer_name, reference: r.reference, recordedByName: r.recorded_by_name, recordedAt: new Date(r.recorded_at).toISOString() }));
    const problems = templateProblems(template);
    // Approval counts only for the version of the draft that is current.
    const approval = approvals.find((a) => a.templateVersion === template.version) ?? null;
    return { ...template, problems, approval, earlierApprovals: approvals.filter((a) => a !== approval), usableWithMembers: !!approval && problems.length === 0 };
  });
}
export async function recordLegalApproval(agencyId: string, templateKey: string, input: { version: string; approvedOn: string; lawyerName?: string | null; reference?: string | null }, actor: Actor, fromAgency = false): Promise<void> {
  const template = LEGAL_TEMPLATES.find((t) => t.key === templateKey);
  if (!template) throw notFound('Template');
  if (!input.version.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(input.approvedOn)) throw badRequest('Record the version the lawyer approved and the date of approval.');
  if (input.approvedOn > dayIn(DEFAULT_ZONE)) throw badRequest('The approval date cannot be in the future.');
  await loadAgency(agencyId);
  await query(`insert into pc_legal_approval (agency_id, template_key, template_version, approved_on, lawyer_name, reference, recorded_by, recorded_by_name, recorded_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [agencyId, templateKey, input.version.trim(), input.approvedOn, input.lawyerName?.trim() || null, input.reference?.trim() || null, actor?.user.id ?? null, actor?.user.name ?? null, now()]);
  const summary = `The agency lawyer's approval of "${template.title}" (version ${input.version.trim()}, ${input.approvedOn}) was recorded.`;
  await recordChange(actor, { action: 'legal.approval', area: 'readiness', agencyId, target: templateKey, summary, after: input, agencySummary: summary }, fromAgency);
}
