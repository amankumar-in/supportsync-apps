// Suggestions for a care plan that is being written: one field, one goal, or the whole plan, planned from everything on file about the member
// (member-picture.ts) and never only reworded. A suggestion waits beside the field until the person uses it, changes it or dismisses it; nothing
// is written into the plan by this file. The buttons on the writing page and “Ask” both come here. Precedent: Databricks'
// AI suggested description (Mobbin), with the source added beside it.
import { z } from 'zod';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden, HttpError, notFound } from '../../lib/errors.js';
import { now } from '../../lib/clock.js';
import { addDays } from '../../lib/agency-date.js';
import { defineAction } from '../../platform/actions.js';
import { agencyPicklists, getRecord } from '../../platform/engine.js';
import { getCarePlan } from '../clinical/careplans.js';
import { todayOf } from '../clinical/common.js';
import { isBusinessDay } from '../workflow/calendar.js';
import { agencySetup } from '../workflow/store.js';
import { AREAS, findingsOf, signedAssessment } from '../clinical/plan-start.js';
import { planArea } from '../clinical/rules.js';
import { allFields, tr } from '../clinical/forms-eval.js';
import { closedToAi, generate, readerOf } from './generate.js';
import { dropJob, longJob, lookedAt } from './long-job.js';
import { ourWords, withName, type Fault } from './mend.js';
import { madeUpQuotes, unknownNames } from './own-facts.js';
import { memberPicture, type Entry } from './member-picture.js';
import { aiSettings } from './settings.js';
import { aiText } from './texts.js';
import { isAway } from '../assistant/away.js';
import { memberFor, newNumbers } from './write.js';

type Row = Record<string, any>;
export const FIELDS = ['goal', 'reason', 'measurable', 'due_date', 'step', 'action', 'assignee', 'core_services', 'member_words', 'found'] as const;
export type Field = (typeof FIELDS)[number];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const KIND = 'plan_part'; const COVER = 'plan_cover'; /** Words of the record, not of the model. */ const AS_IS = ['due_date', 'assignee', 'core_services', 'member_words', 'found']; const WHO = ['member', 'staff', 'family', 'outside_provider'] as const;

const Source = z.object({ source: z.string().max(10), quote: z.string().trim() });
// What is harmless in an answer is taken: a number written as text, more of a list than was asked. What a quote or a name must be is checked as before.
// A part that cannot be read is put right or left out by itself, so that it never costs the whole suggestion.
const number = (max: number) => z.preprocess((v) => { const n = Math.round(Number.parseFloat(String(one(v)))); return n >= 1 ? Math.min(n, max) : undefined; }, z.number().optional());
/** The agency\u2019s own work, which the member never reads as a goal, a step or an action. */
const AGENCY_WORK = /\b(sign(?:s|ing)? the note|the note is signed|(?:Enhanced Care Management|ECM) (?:service|enrol+ment|authorization)|get(?:ting)? started with (?:Enhanced Care Management|ECM)|enrol+(?:ment)? (?:in|into|for) (?:Enhanced Care Management|ECM|care management|the program)|authorization (?:for|of) (?:Enhanced Care Management|ECM|care management)|go(?:ne)? (?:over|through) (?:your|the) care plan|paperwork for (?:us|the agency))\b/i;
/** A list where one thing was asked, or one thing where a list was asked, is read all the same: nothing is lost for its form. */
const one = (v: unknown): unknown => (Array.isArray(v) ? v.find((x) => x !== '' && x != null) : v);
const several = (v: unknown): unknown[] => (Array.isArray(v) ? v : v == null || v === '' ? [] : typeof v === 'string' && /^[\w-]+([,; ]+[\w-]+)+$/.test(v.trim()) ? v.trim().split(/[,; ]+/) : [v]);
const long = (max: number) => z.preprocess((v) => { const t = Array.isArray(v) ? v.filter((x) => typeof x === 'string').join(' ') : v; return typeof t === 'string' ? t.trim().slice(0, max) || undefined : t ?? undefined; }, z.string().optional());
const key = (max: number) => z.preprocess((v) => { const t = one(v); return typeof t === 'string' ? t.trim().slice(0, max) || undefined : undefined; }, z.string().optional());
const list = <T extends z.ZodType>(item: T, most: number) => z.preprocess((v) => several(v).filter((x) => item.safeParse(x).success).slice(0, most), z.array(item));
const who = z.preprocess((v) => { const w = typeof v === 'string' ? v.trim().toLowerCase().replaceAll(' ', '_') : ''; return (WHO as readonly string[]).includes(w) ? w : 'staff'; }, z.enum(WHO));
const field = z.preprocess((v) => { const f = String(v ?? '').trim().toLowerCase().replaceAll(' ', '_'); return ({ steps: 'step', actions: 'action', goals: 'new_goal', new_goals: 'new_goal' } as Record<string, string>)[f] ?? f; }, z.enum([...FIELDS, 'new_goal']));
/** A step of a new goal arrives with its own actions inside it, so that neither stands alone. Read into the two lists the plan keeps, each action with the number of its step. */
const nested = (v: unknown): unknown => {
  const raw = v as { steps?: unknown; actions?: unknown } | null; if (!raw || !Array.isArray(raw.steps) || !raw.steps.some((x) => x && typeof x === 'object')) return v;
  const steps = (raw.steps as Array<{ what?: unknown; days?: unknown; actions?: unknown }>).filter((x) => typeof x?.what === 'string' && x.what.trim().length >= 3).slice(0, 4);
  const inside = steps.flatMap((x, n) => several(x.actions).map((a) => ({ ...(a as object), step: n + 1 })));
  return { ...raw, steps: steps.map((x) => x.what), step_days: steps.map((x, n) => (Number(x.days) >= 1 ? Math.round(Number(x.days)) : 30 * (n + 1))), actions: inside.length ? inside : raw.actions };
};
const Item = z.preprocess(nested, z.object({
    goal: key(10), topic: z.preprocess((v) => String(v ?? '').trim().slice(0, 40), z.string()), field, value: z.preprocess((v) => (typeof v === 'string' ? v.trim().slice(0, 600) : v), z.string().min(1)),
    reason: long(600), domain: key(60), measurable: long(400), steps: list(z.string().trim().min(3).max(600), 4),
    actions: list(z.object({ what: z.string().trim().min(3).max(600), who, days: number(730), step: number(12) }), 8), step_days: list(z.coerce.number().int().min(1).max(730), 4), action: key(10), months: number(24),
    core_services: list(z.string().max(40), 3), member_words: key(10), findings: list(z.string().max(10), 4), covers: list(z.string().max(10), 12),
    why: z.preprocess((v) => String(v ?? '').trim().slice(0, 300), z.string()), sources: list(Source, 3),
}));
type Item = z.infer<typeof Item>;
export const Answer = z.object({ suggestions: list(Item, 20), covered_by_plan: list(z.object({ item: z.string().max(10), goal: z.string().max(10) }), 60), open: list(z.object({ item: z.string().max(10), why: z.string().trim().max(200) }), 60) });
/** The form the model has to keep to (the service’s strict tool calls, beta). What does not apply is "", [] or 0. */
const obj = (properties: Record<string, unknown>) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false });
const text = { type: 'string' }; const count = { type: 'integer' }; const texts = { type: 'array', items: text };
const FORM = { name: 'care_plan_answer', schema: obj({
  suggestions: { type: 'array', items: obj({ goal: text, field: { type: 'string', enum: [...FIELDS, 'new_goal'] }, value: text, months: count, action: text,
    actions: { type: 'array', items: obj({ what: text, who: { type: 'string', enum: [...WHO] }, days: count, step: count }) }, steps: { type: 'array', items: obj({ what: text, days: count, actions: { type: 'array', items: obj({ what: text, who: { type: 'string', enum: [...WHO] }, days: count }) } }) }, reason: text, domain: text,
    core_services: texts, findings: texts, member_words: text, measurable: text, covers: texts, why: text, sources: { type: 'array', items: obj({ source: text, quote: text }) } }) },
  covered_by_plan: { type: 'array', items: obj({ item: text, goal: text }) }, open: { type: 'array', items: obj({ item: text, why: text }) },
}) };
/** Illnesses and worries the record names in words, with no diagnosis on file. */
const Named = z.object({ matters: z.array(z.object({ what: z.string().min(2).max(120), source: z.string().max(10), quote: z.string(), illness: z.boolean().catch(false) })).max(12) });
/** Which goal really deals with each need. */
const Judged = z.object({ needs: z.array(z.object({ item: z.string().max(10), goal: z.coerce.number().int() })) });
const wordsOf = (s: string) => new Set(s.toLowerCase().match(/\p{L}{4,}/gu) ?? []);
/** A note says what is so and what somebody meant to do next. The second is no fact about the member, so the model reads it apart. */
const MEANT = /(?:^|\n)(?:Plan|Next steps): ([^]*?)(?=\n[A-Z][A-Za-z ]+: |$)/g;
const soFar = (e: Entry) => (e.kind === 'note' ? e.text.replace(MEANT, '').trim() : e.text);
const meant = (e: Entry) => (e.kind === 'note' ? [...e.text.matchAll(MEANT)].map((m) => m[1]!.trim()).filter(Boolean) : []);
/** How much two goals say the same: shared words over the fewer. */
const alike = (a: string, b: string) => { const x = wordsOf(a); const y = wordsOf(b); return [...x].filter((w) => y.has(w)).length / Math.max(1, Math.min(x.size, y.size)); };
/** The parts of a wish: "a place to live and staying out of hospital" is two, "get out and see family" is one. A list after "asked for help with" is split at every comma and "and". */
const parts = (t: string, list: boolean): string[] => t.split(list ? /[,;]|\band\b/i : /[;.\n]/).flatMap((p) => { if (list) return [p]; const two = p.split(/\band\b/i); return two.length === 2 && two.every((x) => x.trim().split(/\s+/).length >= 3) ? two : [p]; }).map((p) => p.trim().replace(/[.!?]+$/, '')).filter((p) => p.length > 2 && !/^(none|n\/a|no|unknown|not sure)$/i.test(p));
/** What the person asked for themselves, read from the record by rule, so that it never depends on the model noticing it: the assessment's priorities and goals, a request for help in its summary or a note, and the person's own messages (English). */
export function askedFor(answers: Record<string, unknown>, notes: string[], messages: string[]): string[] {
  const own = ['member_priorities', 'member_goals', 'goals_one_thing'].flatMap((k) => parts(String(answers[k] ?? ''), false));
  const told = [String(answers.assessor_summary ?? ''), ...notes].flatMap((t) => [...t.matchAll(/\b(?:asked|asks|asking|wants|would like)\s+(?:us\s+)?(?:for\s+)?help\s+(?:with|to)\s+([^.\n]+)/gi)].flatMap((m) => parts(m[1]!, true)));
  // English and Spanish, the languages members write in here.
  const said = messages.flatMap((t) => [...t.matchAll(/(?<!\p{L})(?:i need help(?: with)?|help me(?: with| to)?|i need|i want|i would like|i\u2019d like|i'd like|necesito ayuda(?: con| para)?|ay[u\u00fa]d(?:e|a)me(?: con| a)?|me pueden? ayudar(?: con| a)?|necesito|quiero|quisiera|me gustar[i\u00ed]a)\s+([^.?!\n]+)/giu)].map((m) => m[1]!.trim()));
  return [...told, ...own, ...said.slice(0, 3)].slice(0, 10);
}
/** A line that says how often to measure something, or at which reading to call, when no record orders that measurement. That is the doctor\u2019s to say, never ours. */
const MEASURED = [/blood pressure/i, /blood sugar|glucose/i, /\bweigh|weight\b/i, /oxygen/i, /\bpulse\b/i];
const OFTEN = 'daily|each day|every day|each morning|every morning|twice a day|each week|every week|weekly|once a week';
export function unordered(line: string, onFile: string): boolean {
  const kind = MEASURED.find((m) => m.test(line)); if (!kind || /\b(?:ask|agree|agrees|how often|goes over|go over|talk)\b/i.test(line)) return false;
  const often = new RegExp(`\\b(?:check|weigh|measure|take|record|write down)\\b.*\\b(?:${OFTEN})\\b|\\b(?:${OFTEN})\\b.*\\b(?:check|weigh|measure|record)`, 'i');
  const limit = /\b(?:reading|pressure|sugar|weight)\b.{0,30}\b(?:is|goes|gets) (?:off|high|low|up)\b/i;
  if (!often.test(line) && !limit.test(line)) return false;
  // Ordered: a record names this measurement together with how often.
  return !onFile.split(/(?<=[.!?"])\s*/).some((x) => kind.test(x) && new RegExp(`\\b(?:${OFTEN})\\b`, 'i').test(x));
}
const flat = (s: string) => s.toLowerCase().replace(/[“”"’'‘]/g, '').replace(/\s+/g, ' ').trim();
/* Rules the app holds itself, whatever the model wrote. */
const MEMORY = /\b(?:memory|dementia|forgetful\w*|cognit\w*)\b/i;
/** A score or reading to reach that no record sets (“PHQ-9 lower than 9”). */
export function unsetTarget(line: string, onFile: string): boolean {
  if (!/\b(?:PHQ|GAD|AUDIT|score|A1c|blood pressure|blood sugar|glucose|weight|BMI|pain)/i.test(line)) return false;
  const t = /\b(?:below|under|lower than|less than|above|over|higher than|at most|at least|to)\s+(\d+(?:[./]\d+)?)(?![\d-])/i.exec(line);
  return Boolean(t) && !new RegExp(`\\b(?:below|under|lower than|less than|above|over|higher than|at most|at least|goal of|target(?: of)?)\\s+${t![1]!.replace('.', '\\.')}(?![\\d])`, 'i').test(onFile);
}
/** No action is due after its step, no step after its goal. */
function inOrder(goal: NonNullable<Suggestion['goal']>, last: string | null | undefined): void {
  if (last) goal.step_dates = goal.step_dates.map((d) => (d > last ? last : d));
  for (const a of goal.actions) { const limit = (a.step ? goal.step_dates[a.step - 1] : undefined) ?? last; if (limit && a.date > limit) a.date = limit; }
}

export interface Suggestion {
  id: string; plan_id: string; goal_id: string | null; field: Field | 'new_goal'; value: string; why: string;
  sources: Array<{ label: string; path: string | null; quote: string; question?: string }>; made_from: string;
  /** For an action or a person responsible: who, as the plan keeps it. */ who?: { responsible_type: string; responsible_user_id: string | null; name: string } | null;
  /** The action whose person is suggested. */ action_id?: string | null;
  /** For a date. */ date?: string | null;
  /** What a whole new goal holds; `area` is the state\u2019s area that holds its domain. */ goal?: { domain: string; topic?: string | null; area?: string; problem: string | null; measurable: string | null; objectives: string[]; step_dates: string[]; actions: Array<{ what: string; who: string; date: string; step?: number }> } | null;
  /** For a suggested action of a goal on the plan: the number of the step it gets done. */ step?: number;
  /** Lines that could not be checked against the record, marked for the person to look at. */ doubts?: Array<{ line: string; why: string }>;
  /** What the plan asks of a goal beside its words, taken from the record and never written by the model: its services, what the member said, what the assessment found. */
  core_services?: Array<{ value: string; label: string }>; member_words?: { text: string; from: string } | null; findings?: Array<{ label: string; quote: string | null; path: string | null }>;
}

const rows = async (ctx: Ctx, planId: string) => query<{ id: string; content: Omit<Suggestion, 'id'> }>(`select id::text, content from ai_draft where agency_id = $1 and kind = $2 and record_type = 'care_plan' and record_id = $3 and owner_id = $4 and status = 'ready' order by created_at, material`, [ctx.agency.id, KIND, planId, ctx.user.id]);
const shown = (r: { id: string; content: Omit<Suggestion, 'id'> }): Suggestion => ({ ...r.content, id: r.id, ...(r.content.goal ? { goal: { ...r.content.goal, area: planArea(r.content.goal.domain) } } : {}) });

async function draftPlan(ctx: Ctx, id: string): Promise<Row> {
  const view = await getCarePlan(ctx, id) as Row; if (!['draft', 'returned'].includes(String(view.plan.status))) throw conflict('This care plan is no longer a draft. Start a new version to change it.');
  if (!ctx.can('care_plan.edit')) throw forbidden(); return view;
}

interface Asked { goal_id?: string | null; field?: Field | 'new_goal' | null; ask?: string | null }
/** One press of a button while it works, and how the last one ended. Kept in the server's memory: after a restart the person presses again, and what had arrived is on file. */
interface Run extends Asked { stop: AbortController; answering: boolean; /** What is being done now, said on the page. */ phase: 'reading' | 'waiting' | 'writing' | 'rest'; since: number; over: boolean; added: number; left: number; failed: string | null }
const runs = new Map<string, Run>();
const placeOf = (ctx: Ctx, planId: string, i: Asked) => `${ctx.user.id}:${planId}:${i.goal_id ?? ''}:${i.field ?? ''}`;

/** Plans, and hands each suggestion to `keep` as soon as it is whole and checked. `waiting` holds what an earlier try already brought. */
async function make(ctx: Ctx, view: Row, i: Asked, run: Run, waiting: Suggestion[], keep: (s: Omit<Suggestion, 'id'>) => Promise<string | null>): Promise<void> {
  if (!aiSettings(ctx.agency).drafts.care_plan) throw forbidden('Your agency has turned AI care plan drafts off.');
  const plan = view.plan as Row; const goals = [...(view.goals as Row[])]; const reader = readerOf(ctx); const { member, pronouns } = await memberFor(reader, plan.member_id);
  const episode = await getRecord(reader, 'episode', String(plan.episode_id)); const assessment = reader.can('form_response.view') ? await signedAssessment(reader, episode, plan.assessment_id as string | null) : null;
  const picture = await memberPicture(reader, String(plan.member_id), { plan: String(plan.id), assessment });
  const domains = ((await agencyPicklists(ctx.agency.id)).find((l) => l.key === 'care_domain')?.options ?? []).filter((o) => o.active !== false && Object.values(AREAS).some((x) => x.domain === o.value)).map((o) => ({ value: o.value, label: o.label }));
  // A suggested goal that nobody has used yet can be worked on too: its fields are asked for as if it stood on the plan, and nothing is written there.
  if (i.goal_id && !goals.some((g) => g.id === i.goal_id)) {
    const w = (await rows(ctx, String(plan.id))).find((r) => r.id === i.goal_id && r.content.field === 'new_goal')?.content;
    if (w?.goal) goals.push({ id: i.goal_id, goal: w.value, problem: w.goal.problem, domain: w.goal.domain, measurable: w.goal.measurable, target_date: w.date ?? null, objectives: w.goal.objectives.map((text) => ({ text })), interventions: w.goal.actions.map((a, n) => ({ id: `${i.goal_id}:${n}`, description: a.what, responsible_type: a.who, status: 'planned' })), core_services: (w.core_services ?? []).map((c) => c.value), member_words: w.member_words?.text ?? null, found_in: w.findings ?? [] });
  }
  const goalKey = new Map(goals.map((g, n) => [`G${n + 1}`, g])); const acts = goals.flatMap((g) => (g.interventions as Row[]).filter((a) => a.status !== 'cancelled')); const actKey = new Map(acts.map((a, n) => [`A${n + 1}`, a]));
  const one = i.goal_id ? goals.find((g) => g.id === i.goal_id) : null; if (i.goal_id && !one) throw notFound('Goal');
  const oneKey = one ? `G${goals.indexOf(one) + 1}` : null;
  // The plan as it stands is a source too: a step may follow from the goal itself.
  const sources: Entry[] = [...picture.entries, ...goals.map((g, n) => ({ key: `G${n + 1}`, kind: 'goal', label: `Goal ${n + 1} of this plan`, path: null, text: [g.goal, g.problem, g.measurable].filter(Boolean).join('\n') })).filter((e) => e.text)];
  const lists = await agencyPicklists(ctx.agency.id); const services = (lists.find((l) => l.key === 'ecm_core_service')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }));
  const found = reader.can('form_response.view') ? (await findingsOf(reader, String(plan.episode_id))).filter((f) => f.quote) : [];
  const findKey = new Map(found.map((f, n) => [`F${n + 1}`, f]));
  // What the member said, in their own words: the goals they named in the assessment and their messages. The model picks one by its key and never types it.
  const answered = assessment?.mayRead ? ['goals_one_thing', 'member_goals'].map((k) => String(assessment.answers[k] ?? '').trim()).filter(Boolean).map((text) => ({ text, from: assessment.label })) : [];
  const said = [...answered, ...found.filter((f) => f.label.endsWith(': Goals')).map((f) => ({ text: f.quote!, from: f.label })), ...picture.entries.filter((e) => e.text.startsWith('From the member, ')).map((e) => ({ text: e.text.slice(e.text.indexOf(': ') + 2), from: e.label }))];
  const saidKey = new Map(said.map((x, n) => [`M${n + 1}`, x]));
  // Everything a whole plan has to answer: each diagnosis, each thing the assessment found and each open need. None of them may go missing without a word.
  const line = (text: string, name: string) => new RegExp(`^${name}: (.+)$`, 'mi').exec(text)?.[1]?.trim() ?? '';
  const must = [
    ...picture.entries.filter((e) => e.kind === 'diagnosis' && !/resolved|inactive|ruled out/i.test(line(e.text, 'Status'))).map((e) => ({ kind: 'diagnosis', label: line(e.text, 'Description') || line(e.text, 'Code') })),
    ...[...new Set(found.map((f) => f.label))].map((label) => ({ kind: 'assessment', label: `${label.replace(/^[^:]+: /, '')}: ${[...new Set(found.filter((f) => f.label === label).map((f) => String(f.quote).replace(/\.$/, '')))].join('; ')}` })),
    ...picture.entries.filter((e) => e.kind === 'need' && !/met|closed|dismissed|resolved/i.test(line(e.text, 'Status'))).map((e) => ({ kind: 'need', label: line(e.text, 'Detail') || line(e.text, 'Domain') })),
  ].filter((m, n, all) => m.label && all.findIndex((x) => x.label.toLowerCase() === m.label.toLowerCase()) === n).map((m, n) => ({ ...m, key: `N${n + 1}` }));
  const whole = !i.goal_id && !i.field;
  if (whole) {
    const line_ = (kind: string, from: RegExp) => picture.entries.filter((e) => e.kind === kind).flatMap((e) => from.exec(e.text)?.[1] ?? []);
    const wishes = askedFor(assessment?.mayRead ? assessment.answers : {}, line_('note', /(?:^|\n)(?:Narrative|Member response): ([^]*?)(?=\n[A-Z][a-z ]+: |$)/), line_('contact', /^From the member, [^:]+: ([^]+)$/));
    // One that an item of the list already names in full is not listed twice.
    for (const wish of wishes) if (!must.some((m) => alike(m.label, wish) >= 1 || flat(m.label).includes(flat(wish)))) must.push({ kind: 'asked', label: wish, key: `N${must.length + 1}` });
    // A serious illness often stands only in the words of the assessment or a note. It is asked for first, so that the plan cannot pass it by.
    try {
      const named = await generate(reader, { kind: 'draft_plan_part', material: { data: { already_listed: must.map((m) => m.label), on_file: picture.entries.filter((e) => ['assessment', 'note', 'contact', 'transcript', 'history'].includes(e.kind)).map((e) => ({ source: e.key, what: e.label, text: soFar(e) })) }, pronouns: true }, schema: Named, think: false, signal: run.stop.signal, patient: true,
        task: 'List what these records say the member has or is going through now and already_listed does not hold: every illness first, also one named only inside a sentence, then symptoms, changes of medicine, mental health troubles and safety risks, and help the member asked for. Name each with the record’s own words, one thing at a time. A plan, a next step, an instruction, a task or an appointment says nothing about how the member is: never make something that is to be done into something the member has not done. Only what a record says, the most serious first. None is a fine answer.',
        form: '{"matters": [{"what": "a few words, such as the name of the illness", "source": "R1", "quote": "words copied exactly from that source", "illness": "true for an illness, a symptom, a medicine or a mental health trouble; else false"}]}' });
      for (const x of named.matters.slice(0, 10)) { const from = sources.find((e) => e.key === x.source); if (from && flat(from.text).includes(flat(x.quote).replace(/[.\u2026]+$/, '')) && !must.some((m) => alike(m.label, x.what) >= 1)) must.push({ kind: x.illness ? 'illness' : 'named', label: x.what, key: `N${must.length + 1}` }); }
    } catch (e) { if (run.stop.signal.aborted) throw e; console.error('AI: the record could not be read for what has no diagnosis', e); }
  }
  /* Illnesses are numbered and read first. */ const sick = (m: { kind: string }) => m.kind === 'diagnosis' || m.kind === 'illness';
  must.sort((a, b) => Number(sick(b)) - Number(sick(a))); must.forEach((m, n) => { m.key = `N${n + 1}`; });
  const illnesses = (keys: string[]) => keys.filter((k) => must.some((m) => m.key === k && sick(m)));
  const covers = new Map<string, { by: string[]; goals: string[]; why: string }>(must.map((m) => [m.key, { by: [], goals: [], why: '' }]));
  const data = {
    member, ...(whole ? { must_cover: must.map((m) => ({ item: m.key, kind: m.kind, what: m.label })) } : {}),
    core_services: services, assessment_findings: found.map((f, n) => ({ finding: `F${n + 1}`, area: f.domain, about: f.label, words: f.quote })), the_members_own_words: said.map((x, n) => ({ said: `M${n + 1}`, from: x.from, words: x.text })),
    the_plan_now: goals.map((g, n) => ({ goal: `G${n + 1}`, missing: [(g.core_services ?? []).length ? '' : 'core_services', String(g.member_words ?? '').trim() ? '' : 'member_words', (g.found_in ?? []).length ? '' : 'found'].filter(Boolean), text: g.goal, reason: g.problem, domain: g.domain, due: g.target_date, steps: ((g.objectives ?? []) as Row[]).map((o) => o.text), actions: (g.interventions as Row[]).filter((a) => a.status !== 'cancelled').map((a) => ({ action: `A${acts.indexOf(a) + 1}`, what: a.description, who: a.responsible_type, due: a.due_date })) })),
    missed_and_canceled_visits: picture.entries.filter((e) => e.kind === 'visit' && /The member did not come|The visit was canceled/.test(e.text)).map((e) => ({ source: e.key, what: e.label, text: e.text })),
    already_suggested: waiting.map((w) => ({ field: w.field, goal: w.goal_id ? `G${goals.findIndex((g) => g.id === w.goal_id) + 1}` : '', words: w.value })),
    on_file: picture.entries.filter((e) => !e.staff).map((e) => ({ source: e.key, what: e.label, text: soFar(e) })),
    planned_next: picture.entries.flatMap((e) => meant(e).map((what) => ({ source: e.key, from: e.label, what }))),
    allowed_domains: domains,
  };
  const wanted = i.field === 'new_goal' ? 'Suggest only new goals (field "new_goal") for needs on file that no goal of the plan covers yet. At most four.'
    : i.field ? `Suggest only the field "${i.field}" of ${oneKey}. ${i.field === 'step' || i.field === 'action' ? 'Up to three, each one thing, none that is already there.' : 'Exactly one.'}`
      : oneKey ? `Suggest what would make ${oneKey} better: its goal wording, reason, due date, steps, actions and who does them. Leave out every field that is good as it stands.`
        : goals.length ? 'Rework the whole plan: new goals for every need on file that no goal covers, and better or missing goal wording, reasons, due dates, steps, actions and who does them for the goals there are. Leave out every field that is good as it stands.'
          : 'Write the whole plan from nothing: a new goal (field "new_goal") for every need on file that matters, the member’s own priorities and the most serious risks first, each with its reason, how it is measured, the months, its steps and its actions with who does each.';
  const me = { responsible_type: 'staff', responsible_user_id: ctx.user.id, name: ctx.user.name };
  const lead = episode.care_manager_id ? { responsible_type: 'staff', responsible_user_id: String(episode.care_manager_id), name: String((episode._labels as Row | undefined)?.care_manager_id ?? 'Care manager') } : me;
  const person = (w: string) => (w === 'member' ? { responsible_type: 'member', responsible_user_id: null, name: 'The member' } : w === 'staff' ? lead : null);
  const today = todayOf(ctx); const ahead = (months: number) => addDays(today, Math.round(months * 30.4));
  // A step or action that is already on the goal is not offered again, nor one that waits since an earlier try.
  const same = (a: unknown, b: unknown) => flat(String(a)).replace(/\.$/, '') === flat(String(b)).replace(/\.$/, '');
  const there = (s: Item) => { const g = goalKey.get(s.goal ?? ''); const had = s.field === 'step' ? ((g?.objectives ?? []) as Row[]).map((o) => o.text) : s.field === 'action' ? ((g?.interventions ?? []) as Row[]).filter((a) => a.status !== 'cancelled').map((a) => a.description) : [];
    return had.some((h) => same(h, s.value)) || (s.field === 'new_goal' && goals.some((x) => planArea(x.domain) === planArea(s.domain ?? '') && same(x.goal, s.value))) || [...waiting, ...sent].some((w) => w.field === s.field && same(w.value, s.value)); };
  /** Where the step an action serves stands among the goal’s steps: its number, from 1. Nothing when it is not there. */
  const stepOf = (steps: string[], words?: string) => { const same_ = words ? steps.indexOf(words) : -1; const n = same_ >= 0 || !words ? same_ : steps.findIndex((x) => alike(x, words) >= 0.6); return n < 0 ? {} : { step: n + 1 }; };
  // A date for every step and action, before the goal's own: what the model gave, or else spread over the time there is. A person can change each.
  const dated = (months: number, steps: string[], actions: Array<{ what: string; who: string; days?: number | null; on?: string }>, days: number[]) => {
    const last = Math.max(2, Math.round(months * 30.4)); const on = (n: number) => addDays(today, Math.min(last - 1, Math.max(1, Math.round(n))));
    const when = steps.map((x, n) => ({ x, d: due(x, on(days[n] ?? (last * (n + 1)) / (steps.length + 1))) })).sort((a, b) => a.d.localeCompare(b.d));
    return { objectives: when.map((v) => v.x), step_dates: when.map((v) => v.d), actions: actions.map((a) => ({ what: a.what, who: a.who, date: due(a.what, on(a.days ?? 14)), ...stepOf(when.map((v) => v.x), a.on) })) };
  };
  const ordered = (goal: NonNullable<Suggestion['goal']>, last: string | null | undefined) => { inOrder(goal, last); goal.actions.sort((a, b) => a.date.localeCompare(b.date)); return goal; };
  const sent: Array<Omit<Suggestion, 'id'>> = [];
  const { calendar } = await agencySetup(ctx.agency.id);
  const working = (d: string, step: 1 | -1 = 1) => { let x = d; for (let n = 0; n < 14 && !isBusinessDay(x, calendar); n += 1) x = addDays(x, step); return x; };
  const booked = picture.entries.flatMap((e) => (e.booked && e.booked.on >= today ? [e.booked] : [])).sort((a, b) => a.on.localeCompare(b.on));
  /** A line that belongs to a booked visit is due on its day, or the working day before when it says \u201cbefore\u201d; any other on a working day. */
  const due = (words: string, date: string) => {
    const named = booked.find((v) => { const [, m, d] = v.on.split('-').map(Number); return new RegExp(`\\b${MONTHS[m! - 1]} ${d}\\b`, 'i').test(words); })
      ?? (/\b(?:missed|did not|after|last|next one|following)\b/i.test(words) ? undefined : booked.find((v) => v.title && words.toLowerCase().includes(v.title.toLowerCase())));
    // What keeps somebody safe is learned in the first two weeks.
    if (!named) return working(/\b(?:warning signs?|what to watch|when to call|who to call if|get(?:s)? worse|emergency|call for help)\b/i.test(words) && date > addDays(today, 14) ? addDays(today, 14) : date, /\b(?:warning signs?|what to watch|when to call|get(?:s)? worse|emergency|call for help)\b/i.test(words) ? -1 : 1);
    return /\bbefore\b/i.test(words) ? working(addDays(named.on, -1), -1) : named.on;
  };
  /* The goals an earlier try left waiting count as written: they are matched to the needs like the new ones. */
  const held: Array<{ id: string; s: Omit<Suggestion, 'id'>; covers: string[] }> = waiting.filter((w) => w.field === 'new_goal' && w.goal).map((w) => ({ id: w.id, s: w, covers: [] }));
  const rewrite = (id: string, content: Omit<Suggestion, 'id'>) => query(`update ai_draft set content = $3 where agency_id = $1 and id = $2 and status = 'ready'`, [ctx.agency.id, id, JSON.stringify(content)]);
  const made = async (s: Item) => {
    if (s.field === 'new_goal' && AGENCY_WORK.test(s.value)) return;
    // The member reads these: "staff" is their care team to them.
    const toMember = (x: string) => x.replace(/^Bring (.+?) (?:to|for) ((?:your|the) .*home visit.*?)\.?$/i, 'Have $1 ready for $2').replace(/\b([Tt])ell (?:the )?staff\b/g, '$1ell your care manager').replace(/\b(?:the )?staff\b/g, 'your care team').replace(/^your care team/, 'Your care team');
    s.steps = s.steps.map(toMember); for (const x of s.actions) x.what = toMember(x.what);
    /* The step is held by its words while steps are left out or put in order. */ const acts_ = s.actions.map((a) => Object.assign(a, { on: s.field === 'new_goal' && a.step ? s.steps[a.step - 1] : undefined })); s.actions = acts_;
    const bare = !s.reason && !s.measurable;
    const theirs = (x: string) => !AGENCY_WORK.test(x); const said_ = held.flatMap((h) => [...(h.s.goal?.actions.map((a) => a.what) ?? []), ...(h.s.goal?.objectives ?? [])]);
    const fresh = (x: string) => theirs(x) && !said_.some((y) => alike(x, y) >= 0.9);
    const days = s.step_days; s.step_days = s.steps.map((x, n) => ({ x, d: days[n] })).filter((v) => fresh(v.x)).map((v) => v.d).filter((d): d is number => d !== undefined);
    s.steps = s.steps.filter(fresh); s.actions = s.actions.filter((a) => fresh(a.what));
    // A refill that is still being decided is no step toward taking a medicine.
    if (refillOpen) { const not = (x: string) => !/\brefill/i.test(x); s.steps = s.steps.filter(not); s.actions = s.actions.filter((a) => not(a.what)); }
    // An action that only says its step again adds nothing.
    s.actions = s.actions.filter((a) => { const { on } = a as (typeof acts_)[number]; return !(on && alike(a.what, on) >= 0.85); });
    if (s.measurable && unsetTarget(s.measurable, onFile)) s.measurable = undefined;
    if (s.field === 'measurable' && unsetTarget(s.value, onFile)) return;
    if (s.field === 'new_goal') {
      const empty = (x: string) => /^you (?:have|are|feel|live in) (?:a |an )?(?:safer|better|healthier|improved)\b[^,]{0,30}$/i.test(x.replace(/\.$/, ''));
      const kept = s.steps.map((x, n) => ({ x, d: s.step_days[n] })).filter((v, n, all) => !empty(v.x) && !(all.length > 1 && (alike(v.x, s.measurable ?? '') >= 0.95 || alike(v.x, s.value) >= 0.95)) && !all.slice(0, n).some((y) => alike(y.x, v.x) >= 0.8));
      s.steps = kept.map((v) => v.x); s.step_days = kept.map((v) => v.d).filter((d): d is number => d !== undefined);
      // The action of a step that was left out goes to the step that says nearly the same, or to the one that took its place.
      for (const a of acts_) if (a.on && s.steps.length && !s.steps.includes(a.on)) a.on = s.steps.find((x) => alike(x, a.on!) >= 0.6) ?? s.steps[Math.min((a.step ?? 1), s.steps.length) - 1];
      if (s.reason && s.steps.length === 1 && alike(s.measurable ?? '', s.steps[0]!) >= 0.9) s.measurable = undefined;
      // A goal with nothing in it helps nobody. One for an illness stays, marked, so that the illness is not passed by.
      if (!s.steps.length && !s.actions.length && !illnesses(s.covers).length) return;
    }
    const extra = {
      core_services: (s.core_services ?? []).map((c) => services.find((x) => x.value === c)!), member_words: s.member_words ? saidKey.get(s.member_words)! : null,
      findings: (s.findings ?? []).map((f) => { const x = findKey.get(f)!; return { label: x.label, quote: x.quote, path: x.path }; }),
    };
    const one: Omit<Suggestion, 'id'> = {
      ...extra,
      plan_id: String(plan.id), goal_id: s.field === 'new_goal' ? null : String(goalKey.get(s.goal!)!.id), field: s.field,
      // These three are words of the record, not of the model.
      value: s.field === 'member_words' ? saidKey.get(s.member_words!)!.text : s.field === 'core_services' ? extra.core_services.map((c) => c.label).join(', ') : s.field === 'found' ? extra.findings.map((f) => `${f.label}: ${f.quote}`).join('\n') : s.value, why: s.why, made_from: picture.made_from,
      sources: s.sources.map((q) => { const f = sources.find((x) => x.key === q.source)!; return { label: f.label, path: f.path, ...quoted(f, q.quote) }; }),
      who: s.field === 'action' ? person(s.actions?.[0]?.who ?? 'staff') : s.field === 'assignee' ? person(s.value.toLowerCase().startsWith('member') ? 'member' : 'staff') : null,
      ...(s.field === 'action' && s.actions?.[0]?.step ? { step: s.actions[0].step } : {}),
      action_id: s.field === 'assignee' ? String(actKey.get(s.action!)!.id) : null, date: s.field === 'due_date' || (s.field === 'new_goal' && s.months) ? working(ahead(s.months!)) : null,
      goal: s.field === 'new_goal' ? ordered({ domain: s.domain!, topic: s.topic || null, problem: s.reason ?? null, measurable: s.measurable ?? null, ...dated(s.months ?? 6, s.steps ?? [], s.actions ?? [], s.step_days ?? []) }, working(ahead(s.months ?? 6))) : null,
    };
    one.doubts = doubtsOf(one);
    // A second goal for the same thing adds what it brings to the first.
    const own_ = illnesses(s.covers); const twin = one.goal ? held.find((h) => h.s.goal && ((MEMORY.test(h.s.value) && MEMORY.test(one.value)) || h.s.goal.domain === one.goal!.domain && !(own_.length && illnesses(h.covers).length && !illnesses(h.covers).some((k) => own_.includes(k))) && (bare !== bareOf(h.s) || h.covers.some((k) => s.covers.includes(k)) || alike(`${h.s.value} ${h.s.goal.objectives.join(' ')}`, `${one.value} ${one.goal!.objectives.join(' ')}`) >= 0.6))) : undefined;
    if (twin) {
      const g = twin.s.goal!; const more = one.goal!;
      // The one that says why leads.
      if (bareOf(twin.s) && !bare) { Object.assign(twin.s, { value: one.value, why: one.why, sources: one.sources }); g.problem = more.problem; g.measurable = more.measurable; }
      for (const [n, step] of more.objectives.entries()) if (g.objectives.length < 4 && !g.objectives.some((x) => alike(x, step) >= 0.6)) { g.objectives.push(step); g.step_dates.push(more.step_dates[n]!); }
      for (const a of more.actions) if (g.actions.length < 8 && !g.actions.some((x) => alike(x.what, a.what) >= 0.6)) g.actions.push({ what: a.what, who: a.who, date: a.date, step: stepOf(g.objectives, a.step ? more.objectives[a.step - 1] : undefined).step ?? g.objectives.length });
      ordered(g, twin.s.date);
      // What was in doubt stays marked, as far as its line is still there.
      const still = linesOf(twin.s); twin.s.doubts = [...(twin.s.doubts ?? []), ...(one.doubts ?? [])].filter((d, n, all) => still.includes(d.line) && all.findIndex((x) => x.line === d.line && x.why === d.why) === n);
      twin.covers.push(...s.covers); await rewrite(twin.id, twin.s); return;
    }
    sent.push(one); const id = await keep(one); if (id) held.push({ id, s: one, covers: [...s.covers] });
  };
  const name = String((member as Row | null)?.first_name ?? '');
  const onFile = JSON.stringify(data);
  const refillOpen = picture.entries.some((e) => e.text.split(/(?<=[.!?])\s+|\n/).some((x) => /\brefill/i.test(x) && /\b(?:decide|decision|whether|undecided|not yet|pending)\b/i.test(x)));
  // The assessment’s own questions, so that what is quoted reads as question and answer and never as a stored field.
  const questions = new Map<string, { label: string; options: Map<string, string> }>();
  const response = /^\/forms\/responses\/([0-9a-f-]{36})/.exec(assessment?.path ?? '')?.[1];
  if (response) {
    const [v] = await query<{ definition: Parameters<typeof allFields>[0] }>(`select v.definition from o_form_response r join o_form_version v on v.id = r.form_version_id and v.agency_id = r.agency_id where r.agency_id = $1 and r.id = $2`, [ctx.agency.id, response]);
    for (const f of v ? allFields(v.definition) : []) questions.set(f.key.replace(/_/g, ' '), { label: tr(f.label), options: new Map((f.options ?? []).map((o) => [String(o.value), tr(o.label)])) });
  }
  const quoted = (from: Entry, words: string): { question?: string; quote: string } => {
    const bare = words.replace(/(\p{L})_(?=\p{L})/gu, '$1 ').replace(/^[a-z][a-z0-9 ]{2,40}: /, '');
    if (from.kind !== 'assessment') return { quote: bare };
    const line = from.text.split('\n').find((l) => flat(l.replace(/_/g, ' ')).includes(flat(bare))); const at = /^([a-z][a-z0-9 ]{1,60}): (.*)$/.exec(line ?? ''); const q = at ? questions.get(at[1]!) : undefined;
    return q && at ? { question: q.label, quote: (q.options.get(at[2]!) ?? at[2]!).slice(0, 300) } : { quote: bare };
  };
  /** What the member reads of a suggestion, line by line. */
  const linesOf = (one: Omit<Suggestion, 'id'>) => (one.goal ? [one.value, one.goal.problem, one.goal.measurable, ...one.goal.objectives, ...one.goal.actions.map((a) => a.what)] : [one.value]).filter((x): x is string => Boolean(x));
  const bareOf = (one: Omit<Suggestion, 'id'>) => Boolean(one.goal && !one.goal.problem && !one.goal.measurable);
  /** The lines that could not be checked, each with why, in words for the person who decides. */
  const doubtsOf = (one: Omit<Suggestion, 'id'>): Array<{ line: string; why: string }> => {
    if (AS_IS.includes(one.field)) return [];
    const out: Array<{ line: string; why: string }> = []; const mark = (line: string, why: string) => out.push({ line, why });
    for (const line of linesOf(one)) {
      const numbers = newNumbers(line, data); if (numbers.length) mark(line, `${numbers.join(', ')} is not on file.`);
      if (madeUpQuotes(line, onFile).length) mark(line, 'The words in quotation marks are not on file.');
      const names = unknownNames(line, onFile); if (names.length) mark(line, `${names.join(', ')} is not on file.`);
      if (unordered(line, onFile)) mark(line, 'How often and at which reading is for the doctor to say. Nothing on file says it.');
    }
    if (!one.sources.length) mark(one.value, 'Nothing on file is quoted for this.');
    if (one.goal) {
      if (!one.goal.objectives.length) mark(one.value, 'It has no step yet.');
      one.goal.objectives.forEach((x, n) => { if (!one.goal!.actions.some((a) => a.step === n + 1)) mark(x, 'No action gets this step done yet.'); });
    }
    return out;
  };
  const own = (s: Item) => ({ value: s.field === 'member_words' || s.field === 'core_services' || s.field === 'found' ? '' : s.value, reason: s.reason, measurable: s.measurable, steps: s.steps, actions: s.actions.map((a) => a.what), why: s.why });
  // What does not belong is taken out by itself: a quotation that is not where it says (it may stand in another record), a finding, service or words of the member that do not exist.
  const mend = (s: Item) => {
    s.sources = s.sources.flatMap((q) => { const quote = q.quote.replace(/^["“”']+|["“”'.…]+$/g, '').slice(0, 400); if (flat(quote).length < 2) return []; const has = (e: Entry) => flat(e.text).includes(flat(quote)); const at = sources.find((x) => x.key === q.source); const to = at && has(at) ? at : sources.find(has); return to ? [{ source: to.key, quote }] : []; });
    s.core_services = s.core_services.filter((c) => services.some((x) => x.value === c)); s.findings = s.findings.filter((f) => findKey.has(f)); s.covers = s.covers.filter((k) => covers.has(k));
    if (s.field !== 'member_words' && s.member_words && !saidKey.has(s.member_words)) s.member_words = undefined;
    if (oneKey && s.field !== 'new_goal' && !s.goal) s.goal = oneKey;
    if (s.field === 'new_goal' && !domains.some((d) => d.value === s.domain)) s.domain = domains.find((d) => flat(d.label) === flat(s.domain ?? ''))?.value ?? s.findings.map((f) => findKey.get(f)!.domain).find((d) => domains.some((x) => x.value === d)) ?? domains.find((d) => d.value === 'other')?.value ?? s.domain;
  };
  /** One thing said twice in one goal. It is only asked to be said again (generate): a goal is never lost for it. */
  const unclear = (s: Item): string[] => {
    const acts = s.actions.map((a) => a.what); const out: string[] = [];
    if (s.measurable && alike(s.measurable, s.value) >= 0.85) out.push('"measurable" repeats the goal. Say what will be seen or counted when it works, or leave "measurable" empty.');
    if (s.reason && (alike(s.reason, s.value) >= 0.85 || (s.measurable && alike(s.reason, s.measurable) >= 0.85))) out.push('"reason" repeats the goal or "measurable". Say what happened, from the record.');
    const twice = s.steps.filter((x) => acts.some((a) => alike(x, a) >= 0.85));
    if (twice.length) out.push(`A step and an action say the same sentence. The step says what the member then has or knows; the action says who does what to get there: ${twice.join(' | ')}`);
    return out;
  };
  const faults = (s: Item): Fault[] => {
    const out: Fault[] = []; const bad = (kind: Fault['kind'], reason: Fault['reason'], words: string) => out.push({ kind, reason, words });
    if (!s.sources.length) bad('doubt', 'no_source_on_file', 'None of the quotes is in a source. Copy the words exactly.');
    const numbers = newNumbers(JSON.stringify(own(s)), data); if (numbers.length) bad('doubt', 'number_not_on_file', `These numbers are not in the data: ${numbers.join(', ')}.`);
    const often = [s.value, s.reason ?? '', s.measurable ?? '', ...s.steps, ...s.actions.map((a) => a.what)].filter((x) => unordered(x, onFile));
    if (!AS_IS.includes(s.field) && often.length) bad('doubt', 'not_ordered', `How often to check, and at which reading to call, is the doctor’s to say and no record says it. Write that it is agreed with the doctor: ${[...new Set(often)].join(' | ')}`);
    if (s.field === 'new_goal') {
      const idle = s.steps.filter((_x, n) => !s.actions.some((a) => a.step === n + 1));
      if (!s.steps.length) bad('doubt', 'no_action', 'A goal holds at least one step with the action that gets it done.');
      else if (idle.length) bad('doubt', 'no_action', `Each step holds the action that gets it done, inside it. These have none: ${idle.join(' | ')}`);
    }
    if (i.field && s.field !== i.field) bad('not_asked', 'not_what_was_asked', `Suggest only the field ${i.field}.`); if (oneKey && s.field !== 'new_goal' && s.goal !== oneKey) bad('not_asked', 'not_what_was_asked', `Suggest only for ${oneKey}.`);
    if (s.field !== 'new_goal' && !goalKey.has(s.goal ?? '')) bad('shape', 'record_not_named', 'Name the goal, such as G1.'); if (s.field === 'new_goal' && !domains.some((d) => d.value === s.domain)) bad('shape', 'record_not_named', 'Use one of the allowed domains.');
    if (s.field === 'due_date' && !s.months) bad('shape', 'no_content', 'Give the months from today.'); if (s.field === 'assignee' && !actKey.has(s.action ?? '')) bad('shape', 'record_not_named', 'Name the action, such as A1.');
    if (s.field === 'member_words' && !saidKey.has(s.member_words ?? '')) bad('fact', 'quotation_not_on_file', 'Name one of the_members_own_words, or leave this suggestion out.');
    if (out.every((f) => f.kind === 'doubt') && there(s)) bad('already_there', 'already_there', 'It is on the plan already.');
    if (out.every((f) => f.kind === 'doubt')) for (const words of unclear(s)) bad('wording', 'hard_to_read', words);
    return out;
  };
  const fix = (s: Item) => { const t = (v: string) => ourWords(pronouns ? v : withName(v, name)); const o = <V extends string | undefined>(v: V) => (v === undefined ? v : t(v) as V); if (s.field !== 'member_words') s.value = t(s.value); s.reason = o(s.reason); s.measurable = o(s.measurable); s.why = t(s.why).split(/(?<=[.!?])\s+/).filter((x) => !/\bno diagnosis\b|\bdiagnosis\b.{0,30}\bnot (?:on file|recorded)\b/i.test(x)).join(' '); s.steps = s.steps.map(t); for (const a of s.actions) a.what = t(a.what).replace(/\.+$/, ''); };
  const claimed = new Set<string>(); // Items the writer says a goal of the same answer covers.
  /** What the answer says beside its suggestions: which items a goal of the plan already answers, and why one has none. */
  const beside = (v: unknown) => { const p = Answer.safeParse(v); if (!p.success) return; for (const c of p.data.covered_by_plan) { const g = goalKey.get(c.goal); if (g) covers.get(c.item)?.goals.push(String(g.id)); } for (const o of p.data.open) { const c = covers.get(o.item); if (c && /\balready\b[^.]*\b(?:covers?|suggested|written)\b|\bcovers\b/i.test(o.why)) claimed.add(o.item); else if (c && !/already_|must_cover|covered_by|\bN\d\b/.test(o.why)) c.why = withName(o.why, pronouns ? '' : name); } };
  const ask = async (want: string, think = true) => {
    if (run.phase === 'reading') run.phase = 'waiting';
    const r = await generate(reader, {
      kind: 'draft_plan_part', material: { data, pronouns }, schema: Answer, answerAs: FORM, think, signal: AbortSignal.any([run.stop.signal, AbortSignal.timeout(600_000)]), patient: true,
      each: { key: 'suggestions', schema: Item, take: (x) => made(x as Item), left: (f) => { if (f.kind !== 'already_there') run.left += 1; }, began: () => { run.answering = true; if (run.phase === 'waiting') run.phase = 'writing'; }, mend: (x) => { mend(x as Item); for (const a of (x as Item).actions) a.what = a.what.replace(/\.+$/, ''); }, check: (x) => faults(x as Item), own: (x) => own(x as Item), fix: (x) => fix(x as Item), answer: beside },
      task: `Answer by calling care_plan_answer once. Think briefly: settle which goals the record gives reason for, then answer. Do not draft the whole answer before giving it. You help a care manager write a member's care plan. First of all: every word about the member is something a record says. A record that is silent on a thing means the plan is silent on it: no people the member lives with, no trouble with rent or money, nothing skipped or missed, no level or target, and no ride, paper or appointment that no record names. A wish to keep something, such as a home or health, is no trouble with it: the goal holds on to it, without help for a trouble nobody recorded. A booking belongs to the visit or day its record names, counted from that record’s date; a second or backup way is written only where a first one is booked. planned_next holds what somebody meant to do: it can be a step or action of a goal about the trouble it serves, and is never a goal of its own, never a sign of a trouble and never something the member failed to do. Plan from everything on file, not only from the words already in the plan. Never suggest what is already done, already planned, already a task, already referred or already scheduled; build on it (follow up, not start again). Cite the record in which the fact happened (the visit, the call, the note), not a task that only follows up on it. When something on file stands in the way (a missed visit, a missed ride, a refusal, a denial), plan around it. Read the_plan_now first: never add a step or action that says what one already there says, even in other words; add only what comes before, after or beside it. Every need in assessment_findings gets a goal. Each step and action of a new_goal has its days from today, all before the goal is due. Every new_goal has its core_services, the findings it answers, and member_words only when one of the_members_own_words is really about that goal. For a goal of the plan, suggest what its "missing" names when the record has it, and leave it out when it does not. Cover every finding with a goal, or leave its area open. Suggest no treatment, medicine or diagnosis. The plan is the member\u2019s own, so value, reason, measurable, steps and actions speak to the member as \"you\": never their name, never \"the member\", never he, she or they for them. A goal starts with a verb; a step reads \"You ...\"; an action of staff or of somebody else reads such as \"Help you ...\"; an action of the member starts with a verb, such as \"Bring ...\". The reason never speaks of the assessment, the record or dates of records: it says to the member why this matters. Only \"why\" is for staff: there call the member by member.first_name. Do not write in the first person. Words in "value" are what goes into the field: a goal says what will be different and starts with a verb; a reason is the need in one or two sentences; a step is one thing that changes for the member, said as what the member has or does (never staff paperwork such as sending, documenting or confirming); an action is the work the staff, or somebody else, does to bring that about. Weigh missed_and_canceled_visits: plan around what kept the visit from happening. Never write about how this app or the agency is set up. A goal is about the member\u2019s life or health, never about office work: not a goal for a decision, a screening result, a referral answer, a form, papers or a record; such things are at most an action inside the goal they serve. Write as a good care manager would: actions change something in the person\u2019s life (arrange, book, sign up, set up, get the thing, visit, name who checks in), and are never only talking about it or finding out; think of what the trouble calls for, such as making the home safe, a way to call for help and somebody who looks in on a person who lives alone, where the record gives reason. Give the member one or two small actions of their own (who: member) where they fit. A visit at home comes to the member: never arrange a ride or a choice of phone for it. The agency\u2019s own work never stands in the plan: not the program\u2019s first service, signing or writing notes, paperwork, enrolment, authorizations or going over the care plan. Steps stand in the order they can happen and every action is due no later than the step it serves. \"measurable\" says what will be different for the person, with a number where the record has one (from how often now to how often in a stated time), never that something is counted, gathered, recorded or reviewed. An action of somebody outside the care team starts with who they are and says what they do with you, such as \"Your doctor goes over ... with you\"; never \"Agree with you\". No two actions or steps of a goal say the same thing. An action of somebody outside the care team starts with their name from the record, or without one with what kind they are, such as \"Your doctor\u2019s office\" or \"The housing program\", never \"outside provider\". No step only says something is safer or better: say what is different. Safety comes first in time: what to watch for, when to call and when to go to the emergency room is learned within the first two weeks. What has to be agreed, booked or set up comes before what uses it, and a ride is booked before a visit that needs one. Nothing is brought to a visit at home: it is had ready for the visit. A goal\u2019s own words and measure reach further than its first step. Where the measure starts from a number in the record, it names the number to reach. Each part of a goal has its own job, and no part says what another says. The examples show the kind of line; their facts are never yours. Goal: one short outcome in the member’s life, such as \"Read your mail again\". Reason: what the record says happened or is so, such as \"Your glasses broke in the summer and you have not had new ones.\". Where the record says no more than that help is needed with something, leave reason empty: the goal already says it. \"measurable\" (how we will know): something one can see or check that is not the goal in other words, such as \"You can read the labels on your pill bottles.\"; leave it empty when there is nothing of that kind. Step: what is reached by its day, such as \"You have an eye exam booked.\". Action: one job for one person, such as \"Help you call the eye clinic to book an exam.\"; three things to settle are three actions. In a new_goal every action stands inside the step it gets done, and every step holds at least one action. An action for a goal on the plan names in step the number of the step it gets done, from 1 in the order of its steps in the_plan_now (0 only when that goal has no step it serves). A step or action says what is to be reached or done, not the history behind it, and nothing on a day that has passed is spoken of as still to come. A goal does not join two things that pull against each other, such as keeping a home and moving out of it. Never write that a diagnosis is missing. One goal for one thing: never two goals that largely say the same. A plan has only the goals the record gives reason for, usually three to six, more when the illnesses on file call for it. Everything the member asked for help with, also where only the assessor\u2019s words say so, is dealt with by a goal or named in open. Each item of must_cover of kind diagnosis or illness has a goal that names that illness in its own words, the one behind a hospital stay or emergency visits first; two illnesses share a goal only when its words name both, and none is folded into a goal about health in general. For an item of kind named, write a goal about that trouble itself. A ride is at most a step toward such a goal. An item of kind asked is the person\u2019s own wish: a goal, or a step or action of a goal, serves it, or it is named in open. Under that goal, once, say what is to be agreed with your doctor, in words that fit that one trouble and what it means for this person. No other goal repeats it, and no sentence stands under two goals. Never state a target, dose or treatment the data does not hold. How often to measure or check something, and at which reading to call, is the doctor’s to say: where no record says it, never write daily, weekly or a limit, but that it is agreed with the doctor. Name a medicine, a refill or an appointment only as its record names it, and never add which one it is meant to be. A wish to keep what a record says is already so, such as a stable home, needs no goal of its own: serve it from another goal or name it in open. Where the record says no more than that help is needed with two things that are one job, such as health care and a regular doctor, write one goal. Every new_goal has at least one step with its action: when the record gives nothing to do, write no goal and name the item in open. Do not repeat anything in already_suggested. "why" says in one short sentence what on file leads to it. ${want}${i.ask ? ` The care manager asks: ${i.ask}` : ''}`,
      form: '{"suggestions": [{"goal": "G1 and so on; empty for new_goal", "field": "goal | reason | measurable | due_date | step | action | assignee | new_goal", "topic": "for new_goal: what it is about in one to three words, such as Falls or Heart failure", "value": "the words; for due_date: a few words such as In three months; for assignee: member or staff; for new_goal: the goal", "months": "for due_date and new_goal: months from today", "action": "for assignee: A1 and so on", "actions": "only for field action: [{\\"what\\": \\"the value\\", \\"who\\": \\"staff | member | family | outside_provider\\", \\"days\\": 14, \\"step\\": 1}]; empty for new_goal", "steps": "for new_goal: up to four steps in order, each with its own actions inside it: [{\\"what\\": \\"the step\\", \\"days\\": 30, \\"actions\\": [{\\"what\\": \\"\\", \\"who\\": \\"staff | member | family | outside_provider\\", \\"days\\": 14}]}]", "reason": "for new_goal: the need", "domain": "for new_goal: one of allowed_domains value", "core_services": "for new_goal and field core_services: values of core_services", "findings": "for new_goal and field found: F1 and so on", "member_words": "for new_goal and field member_words: M1 and so on, or empty", "measurable": "for new_goal: how it is measured", "covers": "for new_goal: items of must_cover that a step or action of this goal deals with", "why": "", "sources": [{"source": "R1 or G1", "quote": "words copied exactly from that source, at most 20 words"}]}], "covered_by_plan": [{"item": "N1", "goal": "G1, only for a goal already on the plan that deals with it"}], "open": [{"item": "N2", "why": "one short sentence: why no goal is written for it"}]}',
  check: (v) => v.suggestions.flatMap((s, n) => { mend(s); return faults(s).filter((f) => f.kind !== 'already_there').map((f) => `Suggestion ${n + 1}: ${f.words}`); }),
    });
    // An answer that did not arrive in pieces.
    for (const s of r.suggestions) await made(s);
  };
  /** Each need is matched to the goal that really deals with it, read again by itself; the writer\u2019s own claim does not count. */
  const judge = async () => {
    if (!must.length || run.stop.signal.aborted) return;
    const all = [...held.map((h) => ({ id: h.id, plan: false, goal: h.s.value, steps: h.s.goal?.objectives ?? [], actions: (h.s.goal?.actions ?? []).map((a) => a.what), isNew: Boolean(h.s.goal) })).filter((g) => g.isNew), ...goals.map((g) => ({ id: String(g.id), plan: true, goal: String(g.goal), steps: ((g.objectives ?? []) as Row[]).map((o) => String(o.text)), actions: (g.interventions as Row[]).map((a) => String(a.description)), isNew: false }))];
    for (const c of covers.values()) { c.by = []; c.goals = []; }
    if (!all.length) return;
    try {
      const r = await generate(reader, { kind: 'draft_plan_part', material: { data: { needs: must.map((m) => ({ item: m.key, kind: m.kind, what: m.label })), goals: all.map((g, n) => ({ number: n + 1, goal: g.goal, steps: g.steps, actions: g.actions })) }, pronouns: true }, schema: Judged, think: false, signal: run.stop.signal, patient: true,
        task: 'For each need give the number of the one goal that really deals with it: a step or action of that goal changes the need itself. A goal about finding out, deciding, recording or sending something does not deal with it, nor a goal that only mentions it. A ride that only serves another goal does not deal with that goal\u2019s need, but a goal about getting places does deal with a need for transport. An illness, of kind diagnosis or illness, is dealt with only by a goal whose own goal line names that illness; a general goal about health does not deal with it, whatever its steps mention. An item of kind asked is the member\u2019s own wish: it is dealt with when a step or action of a goal serves it. A broad wish, such as to stay well or to keep a home, is dealt with by a goal that plainly moves the member toward it: give that goal. Give 0 when no goal does, or when in doubt.',
        form: '{"needs": [{"item": "N1", "goal": 0}]}' });
      for (const m of r.needs) { const g = all[m.goal - 1]; const c = covers.get(m.item); if (g && c) (g.plan ? c.goals : c.by).push(g.id); }
    } catch (e) { if (run.stop.signal.aborted) throw e; console.error('AI: the needs could not be matched to the goals', e); }
  };
  /** \u201cManage my health\u201d or \u201ckeep my home\u201d is served by the goal about health or about the home, whatever the second reading said. */
  const broad = () => {
    for (const m of must) {
      const c = covers.get(m.key)!; if (c.by.length || c.goals.length) continue;
      // An assessment finding the writer calls covered, with a goal in that very area, is covered.
      const area = claimed.has(m.key) ? found.find((f) => m.label.toLowerCase().includes(String(f.quote).replace(/\.$/, '').toLowerCase()))?.domain : undefined;
      if (m.kind !== 'asked' && !area) continue;
      const areas = area ? [area] : /\b(?:health|healthy|stay(?:ing)? well|salud)\b/i.test(m.label) ? ['physical_developmental', 'medications', 'mental_health'] : /\b(?:home|house|housing|place to live|casa|hogar)\b/i.test(m.label) ? ['housing'] : [];
      c.by.push(...held.filter((h) => areas.includes(String(h.s.goal?.domain))).slice(0, 1).map((h) => h.id));
      c.goals.push(...goals.filter((g) => areas.includes(String(g.domain))).slice(0, 1).map((g) => String(g.id)));
    }
  };
  const missing = () => must.filter((m) => { const c = covers.get(m.key)!; return !c.by.length && !c.goals.length; });
  await ask(whole ? `${wanted} Every item of must_cover is dealt with by a goal (name it in covers), by a goal already on the plan (covered_by_plan), or named in open with why. One goal may deal with several. Write the goal for the most serious risk to life or safety first.` : wanted);
  if (!whole) return;
  await judge(); broad();
  // What the first answer passed over is asked for once more, by itself. What is still without a goal after that is named as open, never filled with a goal that says nothing.
  if (missing().length) {
    run.phase = 'rest';
    data.already_suggested.push(...sent.map((w) => ({ field: w.field, goal: '', words: [w.value, ...(w.goal?.objectives ?? []), ...(w.goal?.actions.map((a) => a.what) ?? [])].join(' ') })));
    try { await ask(`Suggest only new goals (field "new_goal") for these items of must_cover, which have no goal yet: ${missing().map((m) => m.key).join(', ')}. The most serious first. Name each in covers. Do not write a goal again that already_suggested holds. One that needs no goal goes in open with why.`, false); await judge(); broad(); }
    catch (e) { if (run.stop.signal.aborted) throw e; console.error('AI: the needs without a goal could not be asked again', e); }
  }
  // A goal for an illness that stands only in words tells staff, beside the suggestion, that its diagnosis is not on file. The member never reads it.
  // Where each came up is kept with it, so that what stays open is said truly.
  const heard = (m: { kind: string; label: string }) => (m.kind === 'assessment' || picture.entries.some((e) => e.kind === 'assessment' && flat(e.text).includes(flat(m.label))) ? 'came up in the assessment' : m.kind === 'diagnosis' || m.kind === 'need' ? 'is on file' : 'came up in the record');
  const items = must.map((m) => ({ label: `${m.label.charAt(0).toUpperCase()}${m.label.slice(1).replace(/\.$/, '')} ${heard(m)}`, ...covers.get(m.key)! }));
  // One row for this person and plan, whatever became of it before.
  const had = await query<{ id: string }>(`select id::text from ai_draft where agency_id = $1 and kind = $2 and material = $3`, [ctx.agency.id, COVER, `${plan.id}:${ctx.user.id}:cover`]);
  if (had.length) await query(`update ai_draft set content = $3, made_at = $4, status = 'ready', decided_at = null where agency_id = $1 and id = $2`, [ctx.agency.id, had[0]!.id, JSON.stringify({ items }), now()]);
  else await query(`insert into ai_draft (agency_id, kind, material, owner_id, member_id, record_type, record_id, status, tries, title, made_from, content, made_at, created_at) values ($1,$2,$3,$4,$5,'care_plan',$6,'ready',1,'Care plan needs',$7,$8,$9,$9)`, [ctx.agency.id, COVER, `${plan.id}:${ctx.user.id}:cover`, ctx.user.id, plan.member_id, plan.id, picture.made_from, JSON.stringify({ items }), now()]);
}

/** What the last whole plan found no goal for, or whose suggestion was since dismissed. */
async function stillOpen(ctx: Ctx, planId: string): Promise<Array<{ label: string; why: string }>> {
  const [row] = await query<{ content: { items: Array<{ label: string; by: string[]; goals: string[]; why: string }> } }>(`select content from ai_draft where agency_id = $1 and kind = $2 and record_id = $3 and owner_id = $4 and status = 'ready' order by made_at desc limit 1`, [ctx.agency.id, COVER, planId, ctx.user.id]);
  if (!row) return [];
  const there = new Set((await query<{ id: string }>(`select id::text from ai_draft where agency_id = $1 and id::text = any($2::text[]) and status in ('ready', 'accepted')`, [ctx.agency.id, row.content.items.flatMap((x) => x.by)])).map((x) => x.id));
  const goals = new Set((await query<{ id: string }>(`select id::text from o_care_plan_goal where agency_id = $1 and care_plan_id = $2 and deleted_at is null`, [ctx.agency.id, planId])).map((x) => x.id));
  return row.content.items.filter((x) => !x.by.some((id) => there.has(id)) && !x.goals.some((id) => goals.has(id))).map((x) => ({ /* A row of an earlier version began with who asked. */ label: x.label.replace(/^The member asked: (.)(.*?)\.?$/, (_, a: string, b: string) => `${a.toUpperCase()}${b} came up in the assessment`), why: x.why || (x.by.length ? 'The suggestion for it was dismissed.' : 'No goal covers it yet.') }));
}

defineAction({
  name: 'suggest_for_plan', title: 'Suggest changes to a care plan draft', effect: 'draft', permission: ['care_plan.edit'],
  description: 'Plans from everything on file about the member and puts suggestions beside the fields of a draft care plan: for one field, one goal, or the whole plan (leave out goal_id and field; it also writes a plan that has no goals yet). Set field to the thing the person named: “a step” is step, “an action” is action, “the reason” is reason, “the date” is due_date, “who does it” is assignee, “a goal” is new_goal. When it is not clear which goal or which of these they mean, ask them before using this. Use it for any request to draft, improve, shorten or extend something in a care plan. The person uses, changes or dismisses each suggestion on the page; nothing is written into the plan by this step.',
  input: z.object({ plan_id: z.uuid().describe('The draft care plan.'), goal_id: z.uuid().nullish().describe('Only this goal. A suggested new goal that still waits is named by the ID of its suggestion.'), field: z.enum([...FIELDS, 'new_goal']).nullish().describe('Only this field of the goal; new_goal for goals the plan does not have yet.'), ask: z.string().trim().max(500).nullish().describe('What the person asked for, in their words, such as “make this shorter” or “add a step for transport”.'), more: z.boolean().nullish().describe('True to go on after a try that stopped: what arrived stays and only the rest is asked for.'), later: z.boolean().nullish().describe('True from a page: answer at once and go on writing, the page shows each suggestion as it arrives.') }),
  run: async (ctx, i) => {
    const view = await draftPlan(ctx, i.plan_id); if (i.field && i.field !== 'new_goal' && !i.goal_id) throw badRequest('Choose the goal.');
    const place = placeOf(ctx, i.plan_id, i); const busy = runs.get(place);
    if (busy && !busy.over) return { added: 0, suggestions: (await rows(ctx, i.plan_id)).map(shown) };
    const run: Run = { goal_id: i.goal_id, field: i.field, ask: i.ask, stop: new AbortController(), answering: false, phase: 'reading', since: now().getTime(), over: false, added: 0, left: 0, failed: null };
    runs.set(place, run);
    const waiting = i.more ? (await rows(ctx, i.plan_id)).map(shown) : [];
    // Each is on file the moment it is whole, so it can be used at once and is still there on coming back.
    const keep = async (s: Omit<Suggestion, 'id'>) => {
      if (run.stop.signal.aborted) return null;
      // What waited for the same place is replaced, once something new is there.
      if (!run.added && !i.more) await query(`update ai_draft set status = 'replaced', decided_at = $7, content = null where agency_id = $1 and kind = $2 and record_id = $3 and owner_id = $4 and status = 'ready' and ($5::text is null or content ->> 'goal_id' = $5) and ($6::text is null or content ->> 'field' = $6)`, [ctx.agency.id, KIND, i.plan_id, ctx.user.id, i.goal_id ?? null, i.field ?? null, now()]);
      const [row] = await query<{ id: string }>(`insert into ai_draft (agency_id, kind, material, owner_id, member_id, record_type, record_id, status, tries, title, made_from, content, made_at, created_at) values ($1,$2,$3,$4,$5,'care_plan',$6,'ready',1,$7,$8,$9,$10,$10) returning id::text`, [ctx.agency.id, KIND, `${i.plan_id}:${ctx.user.id}:${now().getTime()}:${run.added}`, ctx.user.id, view.plan.member_id, i.plan_id, 'Care plan suggestion', s.made_from, JSON.stringify(s), now()]);
      run.added += 1; return row!.id;
    };
    // The service now and then breaks off, before or after words are on the page: one quiet try for the rest, then the page says so. What arrived is on file and counts.
    const work = async () => { try { await closedToAi(() => make(ctx, view, i, run, waiting, keep)); } catch (e) { if (run.stop.signal.aborted || isAway() || !(e instanceof HttpError) || e.code !== 'ai_unreachable') throw e; const now_ = (await rows(ctx, i.plan_id)).map(shown); await closedToAi(() => make(ctx, view, i, run, now_, keep)); } };
    const job = async () => {
      try { await work(); }
      catch (e) { if (!run.stop.signal.aborted) { run.failed = e instanceof HttpError ? e.message : aiText('writing_unreachable'); throw e; } }
      finally { run.over = true; }
      return run.added;
    };
    const done = longJob(ctx, { key: place, what: `Care plan suggestions (${String((view.plan as Row).number)})`, link: `/care-plans/${i.plan_id}?at=suggested`, again: `&again=${i.goal_id ?? ''}:${i.field ?? ''}` }, job);
    // From a page the answer goes back at once; the failure, if one comes, stands on the page and in the notification.
    if (i.later) done.catch((e) => { if (!(e instanceof HttpError)) console.error('AI: care plan suggestions', e); });
    else await done;
    return { added: run.added, suggestions: (await rows(ctx, i.plan_id)).map(shown) };
  },
});

defineAction({
  name: 'stop_plan_suggestions', title: 'Stop suggesting for a care plan', effect: 'change', permission: ['care_plan.edit'], description: 'Stops the suggestions that are being made for this person on a care plan. What has arrived stays.',
  input: z.object({ plan_id: z.uuid().describe('The care plan.') }),
  run: async (ctx, i) => {
    for (const [place, run] of runs) if (place.startsWith(`${ctx.user.id}:${i.plan_id}:`)) { run.stop.abort(); runs.delete(place); await dropJob(ctx.agency.id, place); }
    return { ok: true };
  },
});

defineAction({
  name: 'list_plan_suggestions', title: 'List the suggestions on a care plan', effect: 'read', permission: ['care_plan.view'], description: 'The suggestions that wait for this person beside the fields of a draft care plan.',
  input: z.object({ plan_id: z.uuid().describe('The care plan.') }),
  run: async (ctx, i) => {
    const plan = await getRecord(ctx, 'care_plan', i.plan_id); const waiting = (await rows(ctx, i.plan_id)).map(shown);
    // What the assessment shows by area, so that an area still open is never called empty when something was found there.
    const found = waiting.length && ctx.can('form_response.view') ? await findingsOf(ctx, String(plan.episode_id)) : [];
    // What is being made for this person, and what stopped short.
    const own = [...runs].filter(([place]) => place.startsWith(`${ctx.user.id}:${i.plan_id}:`)).map(([place, r]) => { lookedAt(place); return r; });
    const at = (r: Run) => ({ goal_id: r.goal_id ?? null, field: r.field ?? null, ask: r.ask ?? null, answering: r.answering, phase: r.phase, seconds: Math.max(0, Math.round((now().getTime() - r.since) / 1000)), added: r.added, left: r.left });
    const nothing = own.filter((r) => r.over && !r.failed && !r.added && !r.left).map((r) => ({ goal_id: r.goal_id ?? null, field: r.field ?? null }));
    return { suggestions: waiting, nothing, working: own.filter((r) => !r.over).map(at), failed: own.filter((r) => r.failed).map((r) => ({ ...at(r), message: r.failed! })), open: await stillOpen(ctx, i.plan_id), left: own.filter((r) => r.over && !r.failed).reduce((n, r) => n + r.left, 0), shows: found.filter((f) => f.quote).map((f) => ({ domain: planArea(f.domain), words: f.quote! })) };
  },
});

defineAction({
  name: 'decide_plan_suggestion', title: 'Use or dismiss a care plan suggestion', effect: 'change', permission: ['care_plan.edit'], description: 'Takes a suggestion off the page after the person used or dismissed it. The plan itself is not changed by this step.',
  input: z.object({ id: z.uuid().describe('The suggestion.'), used: z.boolean().describe('True when the person used it, changed or not.') }),
  run: async (ctx, i) => {
    const ok = await query(`update ai_draft set status = $4, decided_at = $5, decided_by = $3, decided_by_name = $6, content = null where agency_id = $1 and id = $2 and kind = $7 and owner_id = $3 and status = 'ready' returning id`, [ctx.agency.id, i.id, ctx.user.id, i.used ? 'accepted' : 'dismissed', now(), ctx.user.name, KIND]);
    if (!ok.length) throw conflict('This suggestion was already used or dismissed.'); return { ok: true };
  },
});
