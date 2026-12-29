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
import { AREAS, findingsOf, signedAssessment } from '../clinical/plan-start.js';
import { planArea } from '../clinical/rules.js';
import { closedToAi, generate, readerOf } from './generate.js';
import { ourWords, withName, type Fault } from './mend.js';
import { memberPicture, type Entry } from './member-picture.js';
import { aiSettings } from './settings.js';
import { aiText } from './texts.js';
import { memberFor, newNumbers } from './write.js';

type Row = Record<string, any>;
export const FIELDS = ['goal', 'reason', 'due_date', 'step', 'action', 'assignee', 'core_services', 'member_words', 'found'] as const;
export type Field = (typeof FIELDS)[number];
const KIND = 'plan_part'; const COVER = 'plan_cover'; const WHO = ['member', 'staff', 'family', 'outside_provider'] as const;

const Source = z.object({ source: z.string().max(10), quote: z.string().trim() });
// What is harmless in an answer is taken: a number written as text, more of a list than was asked. What a quote or a name must be is checked as before.
// A part that cannot be read is put right or left out by itself, so that it never costs the whole suggestion.
const number = (max: number) => z.preprocess((v) => { const n = Math.round(Number.parseFloat(String(v))); return n >= 1 ? Math.min(n, max) : undefined; }, z.number().optional());
const long = (max: number) => z.preprocess((v) => (typeof v === 'string' ? v.trim().slice(0, max) : v ?? undefined), z.string().optional());
const list = <T extends z.ZodType>(item: T, most: number) => z.preprocess((v) => (Array.isArray(v) ? v.filter((x) => item.safeParse(x).success).slice(0, most) : []), z.array(item));
const who = z.preprocess((v) => { const w = typeof v === 'string' ? v.trim().toLowerCase().replaceAll(' ', '_') : ''; return (WHO as readonly string[]).includes(w) ? w : 'staff'; }, z.enum(WHO));
const field = z.preprocess((v) => { const f = String(v ?? '').trim().toLowerCase().replaceAll(' ', '_'); return ({ steps: 'step', actions: 'action', goals: 'new_goal', new_goals: 'new_goal' } as Record<string, string>)[f] ?? f; }, z.enum([...FIELDS, 'new_goal']));
const Item = z.object({
    goal: long(10), field, value: z.preprocess((v) => (typeof v === 'string' ? v.trim().slice(0, 600) : v), z.string().min(1)),
    reason: long(600), domain: long(60), measurable: long(400), steps: list(z.string().trim().min(3).max(600), 4),
    actions: list(z.object({ what: z.string().trim().min(3).max(600), who, days: number(730) }), 4), step_days: list(z.coerce.number().int().min(1).max(730), 4), action: long(10), months: number(24),
    core_services: list(z.string().max(40), 3), member_words: long(10), findings: list(z.string().max(10), 4), covers: list(z.string().max(10), 12),
    why: z.preprocess((v) => String(v ?? '').trim().slice(0, 300), z.string()), sources: list(Source, 3),
});
type Item = z.infer<typeof Item>;
const Answer = z.object({ suggestions: list(Item, 20), covered_by_plan: list(z.object({ item: z.string().max(10), goal: z.string().max(10) }), 60), open: list(z.object({ item: z.string().max(10), why: z.string().trim().max(200) }), 60) });
const flat = (s: string) => s.toLowerCase().replace(/[“”"’'‘]/g, '').replace(/\s+/g, ' ').trim();

export interface Suggestion {
  id: string; plan_id: string; goal_id: string | null; field: Field | 'new_goal'; value: string; why: string;
  sources: Array<{ label: string; path: string | null; quote: string }>; made_from: string;
  /** For an action or a person responsible: who, as the plan keeps it. */ who?: { responsible_type: string; responsible_user_id: string | null; name: string } | null;
  /** The action whose person is suggested. */ action_id?: string | null;
  /** For a date. */ date?: string | null;
  /** What a whole new goal holds. */ goal?: { domain: string; problem: string | null; measurable: string | null; objectives: string[]; step_dates: string[]; actions: Array<{ what: string; who: string; date: string }> } | null;
  /** What the plan asks of a goal beside its words, taken from the record and never written by the model: its services, what the member said, what the assessment found. */
  core_services?: Array<{ value: string; label: string }>; member_words?: { text: string; from: string } | null; findings?: Array<{ label: string; quote: string | null; path: string | null }>;
}

const rows = async (ctx: Ctx, planId: string) => query<{ id: string; content: Omit<Suggestion, 'id'> }>(`select id::text, content from ai_draft where agency_id = $1 and kind = $2 and record_type = 'care_plan' and record_id = $3 and owner_id = $4 and status = 'ready' order by created_at, material`, [ctx.agency.id, KIND, planId, ctx.user.id]);
const shown = (r: { id: string; content: Omit<Suggestion, 'id'> }): Suggestion => ({ ...r.content, id: r.id });

async function draftPlan(ctx: Ctx, id: string): Promise<Row> {
  const view = await getCarePlan(ctx, id) as Row; if (!['draft', 'returned'].includes(String(view.plan.status))) throw conflict('This care plan is no longer a draft. Start a new version to change it.');
  if (!ctx.can('care_plan.edit')) throw forbidden(); return view;
}

interface Asked { goal_id?: string | null; field?: Field | 'new_goal' | null; ask?: string | null }
/** One press of a button while it works, and how the last one ended. Kept in the server's memory: after a restart the person presses again, and what had arrived is on file. */
interface Run extends Asked { stop: AbortController; answering: boolean; over: boolean; added: number; left: number; failed: string | null }
const runs = new Map<string, Run>();
const placeOf = (ctx: Ctx, planId: string, i: Asked) => `${ctx.user.id}:${planId}:${i.goal_id ?? ''}:${i.field ?? ''}`;

/** Plans, and hands each suggestion to `keep` as soon as it is whole and checked. `waiting` holds what an earlier try already brought. */
async function make(ctx: Ctx, view: Row, i: Asked, run: Run, waiting: Suggestion[], keep: (s: Omit<Suggestion, 'id'>) => Promise<string | null>): Promise<void> {
  if (!aiSettings(ctx.agency).drafts.care_plan) throw forbidden('Your agency has turned AI care plan drafts off.');
  const plan = view.plan as Row; const goals = view.goals as Row[]; const reader = readerOf(ctx); const { member, pronouns } = await memberFor(reader, plan.member_id);
  const episode = await getRecord(reader, 'episode', String(plan.episode_id)); const assessment = reader.can('form_response.view') ? await signedAssessment(reader, episode, plan.assessment_id as string | null) : null;
  const picture = await memberPicture(reader, String(plan.member_id), { plan: String(plan.id), assessment });
  const domains = ((await agencyPicklists(ctx.agency.id)).find((l) => l.key === 'care_domain')?.options ?? []).filter((o) => o.active !== false && Object.values(AREAS).some((x) => x.domain === o.value)).map((o) => ({ value: o.value, label: o.label }));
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
  const covers = new Map<string, { by: string[]; goals: string[]; why: string }>(must.map((m) => [m.key, { by: [], goals: [], why: '' }]));
  const data = {
    member, ...(whole ? { must_cover: must.map((m) => ({ item: m.key, kind: m.kind, what: m.label })) } : {}),
    core_services: services, assessment_findings: found.map((f, n) => ({ finding: `F${n + 1}`, area: f.domain, about: f.label, words: f.quote })), the_members_own_words: said.map((x, n) => ({ said: `M${n + 1}`, from: x.from, words: x.text })),
    the_plan_now: goals.map((g, n) => ({ goal: `G${n + 1}`, missing: [(g.core_services ?? []).length ? '' : 'core_services', String(g.member_words ?? '').trim() ? '' : 'member_words', (g.found_in ?? []).length ? '' : 'found'].filter(Boolean), text: g.goal, reason: g.problem, domain: g.domain, due: g.target_date, steps: ((g.objectives ?? []) as Row[]).map((o) => o.text), actions: (g.interventions as Row[]).filter((a) => a.status !== 'cancelled').map((a) => ({ action: `A${acts.indexOf(a) + 1}`, what: a.description, who: a.responsible_type, due: a.due_date })) })),
    missed_and_canceled_visits: picture.entries.filter((e) => e.kind === 'visit' && /The member did not come|The visit was canceled/.test(e.text)).map((e) => ({ source: e.key, what: e.label, text: e.text })),
    already_suggested: waiting.map((w) => ({ field: w.field, goal: w.goal_id ? `G${goals.findIndex((g) => g.id === w.goal_id) + 1}` : '', words: w.value })),
    on_file: picture.entries.map((e) => ({ source: e.key, what: e.label, text: e.text })),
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
  // A date for every step and action, before the goal's own: what the model gave, or else spread over the time there is. A person can change each.
  const dated = (months: number, steps: string[], actions: Array<{ what: string; who: string; days?: number | null }>, days: number[]) => {
    const last = Math.max(2, Math.round(months * 30.4)); const on = (n: number) => addDays(today, Math.min(last - 1, Math.max(1, Math.round(n))));
    return { objectives: steps, step_dates: steps.map((_, n) => on(days[n] ?? (last * (n + 1)) / (steps.length + 1))), actions: actions.map((a) => ({ what: a.what, who: a.who, date: on(a.days ?? 14) })) };
  };
  const sent: Array<Omit<Suggestion, 'id'>> = [];
  const made = async (s: Item) => {
    const extra = {
      core_services: (s.core_services ?? []).map((c) => services.find((x) => x.value === c)!), member_words: s.member_words ? saidKey.get(s.member_words)! : null,
      findings: (s.findings ?? []).map((f) => { const x = findKey.get(f)!; return { label: x.label, quote: x.quote, path: x.path }; }),
    };
    const one: Omit<Suggestion, 'id'> = {
      ...extra,
      plan_id: String(plan.id), goal_id: s.field === 'new_goal' ? null : String(goalKey.get(s.goal!)!.id), field: s.field,
      // These three are words of the record, not of the model.
      value: s.field === 'member_words' ? saidKey.get(s.member_words!)!.text : s.field === 'core_services' ? extra.core_services.map((c) => c.label).join(', ') : s.field === 'found' ? extra.findings.map((f) => `${f.label}: ${f.quote}`).join('\n') : s.value, why: s.why, made_from: picture.made_from,
      sources: s.sources.map((q) => { const f = sources.find((x) => x.key === q.source)!; return { label: f.label, path: f.path, quote: q.quote }; }),
      who: s.field === 'action' ? person(s.actions?.[0]?.who ?? 'staff') : s.field === 'assignee' ? person(s.value.toLowerCase().startsWith('member') ? 'member' : 'staff') : null,
      action_id: s.field === 'assignee' ? String(actKey.get(s.action!)!.id) : null, date: s.field === 'due_date' || (s.field === 'new_goal' && s.months) ? ahead(s.months!) : null,
      goal: s.field === 'new_goal' ? { domain: s.domain!, problem: s.reason ?? null, measurable: s.measurable ?? null, ...dated(s.months ?? 6, s.steps ?? [], s.actions ?? [], s.step_days ?? []) } : null,
    };
    sent.push(one); const id = await keep(one); if (id) for (const k of s.covers) covers.get(k)?.by.push(id);
  };
  const name = String((member as Row | null)?.first_name ?? '');
  const own = (s: Item) => ({ value: s.field === 'member_words' || s.field === 'core_services' || s.field === 'found' ? '' : s.value, reason: s.reason, measurable: s.measurable, steps: s.steps, actions: s.actions.map((a) => a.what), why: s.why });
  // What does not belong is taken out by itself: a quotation that is not where it says (it may stand in another record), a finding, service or words of the member that do not exist.
  const mend = (s: Item) => {
    s.sources = s.sources.flatMap((q) => { const quote = q.quote.replace(/^["“”']+|["“”'.…]+$/g, '').slice(0, 400); if (flat(quote).length < 2) return []; const has = (e: Entry) => flat(e.text).includes(flat(quote)); const at = sources.find((x) => x.key === q.source); const to = at && has(at) ? at : sources.find(has); return to ? [{ source: to.key, quote }] : []; });
    s.core_services = s.core_services.filter((c) => services.some((x) => x.value === c)); s.findings = s.findings.filter((f) => findKey.has(f)); s.covers = s.covers.filter((k) => covers.has(k));
    if (s.field !== 'member_words' && s.member_words && !saidKey.has(s.member_words)) s.member_words = undefined;
    if (oneKey && s.field !== 'new_goal' && !s.goal) s.goal = oneKey;
    if (s.field === 'new_goal' && !domains.some((d) => d.value === s.domain)) s.domain = domains.find((d) => flat(d.label) === flat(s.domain ?? ''))?.value ?? s.findings.map((f) => findKey.get(f)!.domain).find((d) => domains.some((x) => x.value === d)) ?? domains.find((d) => d.value === 'other')?.value ?? s.domain;
  };
  const faults = (s: Item): Fault[] => {
    const out: Fault[] = []; const bad = (kind: Fault['kind'], reason: Fault['reason'], words: string) => out.push({ kind, reason, words });
    if (!s.sources.length) bad('fact', 'no_source_on_file', 'None of the quotes is in a source. Copy the words exactly.');
    const numbers = newNumbers(JSON.stringify(own(s)), data); if (numbers.length) bad('fact', 'number_not_on_file', `These numbers are not in the data: ${numbers.join(', ')}.`);
    if (i.field && s.field !== i.field) bad('not_asked', 'not_what_was_asked', `Suggest only the field ${i.field}.`); if (oneKey && s.field !== 'new_goal' && s.goal !== oneKey) bad('not_asked', 'not_what_was_asked', `Suggest only for ${oneKey}.`);
    if (s.field !== 'new_goal' && !goalKey.has(s.goal ?? '')) bad('shape', 'record_not_named', 'Name the goal, such as G1.'); if (s.field === 'new_goal' && !domains.some((d) => d.value === s.domain)) bad('shape', 'record_not_named', 'Use one of the allowed domains.');
    if (s.field === 'due_date' && !s.months) bad('shape', 'no_content', 'Give the months from today.'); if (s.field === 'assignee' && !actKey.has(s.action ?? '')) bad('shape', 'record_not_named', 'Name the action, such as A1.');
    if (s.field === 'member_words' && !saidKey.has(s.member_words ?? '')) bad('fact', 'quotation_not_on_file', 'Name one of the_members_own_words, or leave this suggestion out.');
    if (!out.length && there(s)) bad('already_there', 'already_there', 'It is on the plan already.');
    return out;
  };
  const fix = (s: Item) => { const t = (v: string) => ourWords(pronouns ? v : withName(v, name)); const o = <V extends string | undefined>(v: V) => (v === undefined ? v : t(v) as V); if (s.field !== 'member_words') s.value = t(s.value); s.reason = o(s.reason); s.measurable = o(s.measurable); s.why = t(s.why); s.steps = s.steps.map(t); for (const a of s.actions) a.what = t(a.what); };
  /** What the answer says beside its suggestions: which items a goal of the plan already answers, and why one has none. */
  const beside = (v: unknown) => { const p = Answer.safeParse(v); if (!p.success) return; for (const c of p.data.covered_by_plan) { const g = goalKey.get(c.goal); if (g) covers.get(c.item)?.goals.push(String(g.id)); } for (const o of p.data.open) { const c = covers.get(o.item); if (c) c.why = withName(o.why, pronouns ? '' : name); } };
  const ask = async (want: string) => {
    const r = await generate(reader, {
      kind: 'draft_plan_part', material: { data, pronouns }, schema: Answer, think: false, signal: AbortSignal.any([run.stop.signal, AbortSignal.timeout(600_000)]),
      each: { key: 'suggestions', schema: Item, take: (x) => made(x as Item), left: (f) => { if (f.kind !== 'already_there') run.left += 1; }, began: () => { run.answering = true; }, mend: (x) => mend(x as Item), check: (x) => faults(x as Item), own: (x) => own(x as Item), fix: (x) => fix(x as Item), answer: beside },
      task: `You help a care manager write a member's care plan. Plan from everything on file, not only from the words already in the plan. Never suggest what is already done, already planned, already a task, already referred or already scheduled; build on it (follow up, not start again). Cite the record in which the fact happened (the visit, the call, the note), not a task that only follows up on it. When something on file stands in the way (a missed visit, a missed ride, a refusal, a denial), plan around it. Read the_plan_now first: never add a step or action that says what one already there says, even in other words; add only what comes before, after or beside it. Every need in assessment_findings gets a goal. Each step and action of a new_goal has its days from today, all before the goal is due. Every new_goal has its core_services, the findings it answers, and member_words only when one of the_members_own_words is really about that goal. For a goal of the plan, suggest what its "missing" names when the record has it, and leave it out when it does not. Cover every finding with a goal, or leave its area open. Suggest no treatment, medicine or diagnosis. Call the member by member.first_name, never he, she, his or her unless member.pronouns says which. Do not write in the first person. Words in "value" are what goes into the field: a goal says what will be different and starts with a verb; a reason is the need in one or two sentences; a step is one thing that changes for the member, said as what the member has or does (never staff paperwork such as sending, documenting or confirming); an action is the work the staff, or somebody else, does to bring that about. Weigh missed_and_canceled_visits: plan around what kept the visit from happening. Never write about how this app or the agency is set up. Do not repeat anything in already_suggested. "why" says in one short sentence what on file leads to it. ${want}${i.ask ? ` The care manager asks: ${i.ask}` : ''}`,
      form: '{"suggestions": [{"goal": "G1 and so on; empty for new_goal", "field": "goal | reason | due_date | step | action | assignee | new_goal", "value": "the words; for due_date: a few words such as In three months; for assignee: member or staff; for new_goal: the goal", "months": "for due_date and new_goal: months from today", "action": "for assignee: A1 and so on", "actions": "for new_goal: [{\\"what\\": \\"\\", \\"who\\": \\"staff | member | family | outside_provider\\", \\"days\\": 14}]; for field action: one of these with value as what", "step_days": "for new_goal: days from today for each step, in order", "steps": "for new_goal: up to four short steps", "reason": "for new_goal: the need", "domain": "for new_goal: one of allowed_domains value", "core_services": "for new_goal and field core_services: values of core_services", "findings": "for new_goal and field found: F1 and so on", "member_words": "for new_goal and field member_words: M1 and so on, or empty", "measurable": "for new_goal: how it is measured", "covers": "for new_goal: items of must_cover that a step or action of this goal deals with", "why": "", "sources": [{"source": "R1 or G1", "quote": "words copied exactly from that source, at most 20 words"}]}], "covered_by_plan": [{"item": "N1", "goal": "G1, only for a goal already on the plan that deals with it"}], "open": [{"item": "N2", "why": "one short sentence: why no goal is written for it"}]}',
  check: (v) => v.suggestions.flatMap((s, n) => { mend(s); return faults(s).filter((f) => f.kind !== 'already_there').map((f) => `Suggestion ${n + 1}: ${f.words}`); }),
    });
    // An answer that did not arrive in pieces.
    for (const s of r.suggestions) await made(s);
  };
  const missing = () => must.filter((m) => { const c = covers.get(m.key)!; return !c.by.length && !c.goals.length; });
  await ask(whole ? `${wanted} Every item of must_cover is dealt with by a goal (name it in covers), by a goal already on the plan (covered_by_plan), or named in open with why. One goal may deal with several. Write the goal for the most serious risk to life or safety first.` : wanted);
  if (!whole) return;
  // What the first answer passed over is asked for once more, by itself. What is still without a goal after that is named as open, never filled with a goal that says nothing.
  if (missing().length) {
    data.already_suggested.push(...sent.map((w) => ({ field: w.field, goal: '', words: w.value })));
    try { await ask(`Suggest only new goals (field "new_goal") for these items of must_cover, which have no goal yet: ${missing().map((m) => m.key).join(', ')}. The most serious first. Name each in covers. One that needs no goal goes in open with why.`); }
    catch (e) { if (run.stop.signal.aborted) throw e; console.error('AI: the needs without a goal could not be asked again', e); }
  }
  const items = must.map((m) => ({ label: m.label, ...covers.get(m.key)! }));
  const had = await query<{ id: string }>(`select id::text from ai_draft where agency_id = $1 and kind = $2 and record_id = $3 and owner_id = $4 and status = 'ready'`, [ctx.agency.id, COVER, plan.id, ctx.user.id]);
  if (had.length) await query(`update ai_draft set content = $3, made_at = $4 where agency_id = $1 and id = $2`, [ctx.agency.id, had[0]!.id, JSON.stringify({ items }), now()]);
  else await query(`insert into ai_draft (agency_id, kind, material, owner_id, member_id, record_type, record_id, status, tries, title, made_from, content, made_at, created_at) values ($1,$2,$3,$4,$5,'care_plan',$6,'ready',1,'Care plan needs',$7,$8,$9,$9)`, [ctx.agency.id, COVER, `${plan.id}:${ctx.user.id}:cover`, ctx.user.id, plan.member_id, plan.id, picture.made_from, JSON.stringify({ items }), now()]);
}

/** What the last whole plan found no goal for, or whose suggestion was since dismissed. */
async function stillOpen(ctx: Ctx, planId: string): Promise<Array<{ label: string; why: string }>> {
  const [row] = await query<{ content: { items: Array<{ label: string; by: string[]; goals: string[]; why: string }> } }>(`select content from ai_draft where agency_id = $1 and kind = $2 and record_id = $3 and owner_id = $4 and status = 'ready' order by made_at desc limit 1`, [ctx.agency.id, COVER, planId, ctx.user.id]);
  if (!row) return [];
  const there = new Set((await query<{ id: string }>(`select id::text from ai_draft where agency_id = $1 and id::text = any($2::text[]) and status in ('ready', 'accepted')`, [ctx.agency.id, row.content.items.flatMap((x) => x.by)])).map((x) => x.id));
  const goals = new Set((await query<{ id: string }>(`select id::text from o_care_plan_goal where agency_id = $1 and care_plan_id = $2 and deleted_at is null`, [ctx.agency.id, planId])).map((x) => x.id));
  return row.content.items.filter((x) => !x.by.some((id) => there.has(id)) && !x.goals.some((id) => goals.has(id))).map((x) => ({ label: x.label, why: x.why || (x.by.length ? 'The suggestion for it was dismissed.' : 'No suggestion covers it.') }));
}

defineAction({
  name: 'suggest_for_plan', title: 'Suggest changes to a care plan draft', effect: 'draft', permission: ['care_plan.edit'],
  description: 'Plans from everything on file about the member and puts suggestions beside the fields of a draft care plan: for one field, one goal, or the whole plan (leave out goal_id and field; it also writes a plan that has no goals yet). Set field to the thing the person named: “a step” is step, “an action” is action, “the reason” is reason, “the date” is due_date, “who does it” is assignee, “a goal” is new_goal. When it is not clear which goal or which of these they mean, ask them before using this. Use it for any request to draft, improve, shorten or extend something in a care plan. The person uses, changes or dismisses each suggestion on the page; nothing is written into the plan by this step.',
  input: z.object({ plan_id: z.uuid().describe('The draft care plan.'), goal_id: z.uuid().nullish().describe('Only this goal.'), field: z.enum([...FIELDS, 'new_goal']).nullish().describe('Only this field of the goal; new_goal for goals the plan does not have yet.'), ask: z.string().trim().max(500).nullish().describe('What the person asked for, in their words, such as “make this shorter” or “add a step for transport”.'), more: z.boolean().nullish().describe('True to go on after a try that stopped: what arrived stays and only the rest is asked for.') }),
  run: async (ctx, i) => {
    const view = await draftPlan(ctx, i.plan_id); if (i.field && i.field !== 'new_goal' && !i.goal_id) throw badRequest('Choose the goal.');
    const place = placeOf(ctx, i.plan_id, i); const busy = runs.get(place);
    if (busy && !busy.over) return { added: 0, suggestions: (await rows(ctx, i.plan_id)).map(shown) };
    const run: Run = { goal_id: i.goal_id, field: i.field, ask: i.ask, stop: new AbortController(), answering: false, over: false, added: 0, left: 0, failed: null };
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
    // The service now and then breaks off with words already on the page: one quiet try for the rest, then the page says so.
    const work = async () => { try { await closedToAi(() => make(ctx, view, i, run, waiting, keep)); } catch (e) { if (run.stop.signal.aborted || !run.added || !(e instanceof HttpError) || e.code !== 'ai_unreachable') throw e; const now_ = (await rows(ctx, i.plan_id)).map(shown); await closedToAi(() => make(ctx, view, i, run, now_, keep)); } };
    try { await work(); }
    catch (e) { if (!run.stop.signal.aborted) { run.failed = e instanceof HttpError ? e.message : aiText('writing_unreachable'); throw e; } }
    finally { run.over = true; }
    return { added: run.added, suggestions: (await rows(ctx, i.plan_id)).map(shown) };
  },
});

defineAction({
  name: 'stop_plan_suggestions', title: 'Stop suggesting for a care plan', effect: 'change', permission: ['care_plan.edit'], description: 'Stops the suggestions that are being made for this person on a care plan. What has arrived stays.',
  input: z.object({ plan_id: z.uuid().describe('The care plan.') }),
  run: async (ctx, i) => {
    for (const [place, run] of runs) if (place.startsWith(`${ctx.user.id}:${i.plan_id}:`)) { run.stop.abort(); runs.delete(place); }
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
    const own = [...runs].filter(([place]) => place.startsWith(`${ctx.user.id}:${i.plan_id}:`)).map(([, r]) => r);
    const at = (r: Run) => ({ goal_id: r.goal_id ?? null, field: r.field ?? null, ask: r.ask ?? null, answering: r.answering, added: r.added, left: r.left });
    return { suggestions: waiting, working: own.filter((r) => !r.over).map(at), failed: own.filter((r) => r.failed).map((r) => ({ ...at(r), message: r.failed! })), open: await stillOpen(ctx, i.plan_id), left: own.filter((r) => r.over && !r.failed).reduce((n, r) => n + r.left, 0), shows: found.filter((f) => f.quote).map((f) => ({ domain: planArea(f.domain), words: f.quote! })) };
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
