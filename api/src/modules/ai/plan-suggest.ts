// Suggestions for a care plan that is being written: one field, one goal, or the whole plan, planned from everything on file about the member
// (member-picture.ts) and never only reworded. A suggestion waits beside the field until the person uses it, changes it or dismisses it; nothing
// is written into the plan by this file. The buttons on the writing page and “Ask” both come here. Precedent: Databricks'
// AI suggested description (Mobbin), with the source added beside it.
import { z } from 'zod';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { now } from '../../lib/clock.js';
import { addDays } from '../../lib/agency-date.js';
import { defineAction } from '../../platform/actions.js';
import { agencyPicklists, getRecord } from '../../platform/engine.js';
import { getCarePlan } from '../clinical/careplans.js';
import { todayOf } from '../clinical/common.js';
import { AREAS, findingsOf, goalsFound, signedAssessment } from '../clinical/plan-start.js';
import { planArea } from '../clinical/rules.js';
import { closedToAi, generate, readerOf } from './generate.js';
import { memberPicture, type Entry } from './member-picture.js';
import { aiSettings } from './settings.js';
import { memberFor, newNumbers } from './write.js';

type Row = Record<string, any>;
export const FIELDS = ['goal', 'reason', 'due_date', 'step', 'action', 'assignee', 'core_services', 'member_words', 'found'] as const;
export type Field = (typeof FIELDS)[number];
const KIND = 'plan_part'; const WHO = ['member', 'staff', 'family', 'outside_provider'] as const;

const Source = z.object({ source: z.string().max(10), quote: z.string().trim().min(2).max(400) });
const Answer = z.object({
  suggestions: z.array(z.object({
    goal: z.string().max(10).nullish(), field: z.enum([...FIELDS, 'new_goal']), value: z.string().trim().min(1).max(600),
    reason: z.string().trim().max(600).nullish(), domain: z.string().max(60).nullish(), measurable: z.string().trim().max(400).nullish(), steps: z.array(z.string().trim().min(3).max(300)).max(4).nullish(),
    actions: z.array(z.object({ what: z.string().trim().min(3).max(300), who: z.enum(WHO), days: z.number().int().min(1).max(730).nullish() })).max(4).nullish(), step_days: z.array(z.number().int().min(1).max(730)).max(4).nullish(), action: z.string().max(10).nullish(), months: z.number().int().min(1).max(24).nullish(),
    core_services: z.array(z.string().max(40)).max(3).nullish(), member_words: z.string().max(10).nullish(), findings: z.array(z.string().max(10)).max(4).nullish(),
    why: z.string().trim().min(3).max(300), sources: z.array(Source).min(1).max(3),
  })).max(20),
});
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

async function make(ctx: Ctx, view: Row, i: { goal_id?: string | null; field?: Field | 'new_goal' | null; ask?: string | null }): Promise<Omit<Suggestion, 'id'>[]> {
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
  const data = {
    member,
    core_services: services, assessment_findings: found.map((f, n) => ({ finding: `F${n + 1}`, area: f.domain, about: f.label, words: f.quote })), the_members_own_words: said.map((x, n) => ({ said: `M${n + 1}`, from: x.from, words: x.text })),
    the_plan_now: goals.map((g, n) => ({ goal: `G${n + 1}`, missing: [(g.core_services ?? []).length ? '' : 'core_services', String(g.member_words ?? '').trim() ? '' : 'member_words', (g.found_in ?? []).length ? '' : 'found'].filter(Boolean), text: g.goal, reason: g.problem, domain: g.domain, due: g.target_date, steps: ((g.objectives ?? []) as Row[]).map((o) => o.text), actions: (g.interventions as Row[]).filter((a) => a.status !== 'cancelled').map((a) => ({ action: `A${acts.indexOf(a) + 1}`, what: a.description, who: a.responsible_type, due: a.due_date })) })),
    on_file: picture.entries.map((e) => ({ source: e.key, what: e.label, text: e.text })),
    allowed_domains: domains,
  };
  const wanted = i.field === 'new_goal' ? 'Suggest only new goals (field "new_goal") for needs on file that no goal of the plan covers yet. At most four.'
    : i.field ? `Suggest only the field "${i.field}" of ${oneKey}. ${i.field === 'step' || i.field === 'action' ? 'Up to three, each one thing, none that is already there.' : 'Exactly one.'}`
      : oneKey ? `Suggest what would make ${oneKey} better: its goal wording, reason, due date, steps, actions and who does them. Leave out every field that is good as it stands.`
        : goals.length ? 'Rework the whole plan: new goals for every need on file that no goal covers, and better or missing goal wording, reasons, due dates, steps, actions and who does them for the goals there are. Leave out every field that is good as it stands.'
          : 'Write the whole plan from nothing: a new goal (field "new_goal") for every need on file that matters, the member’s own priorities first and at most six, each with its reason, how it is measured, the months, its steps and its actions with who does each.';
  const r = await generate(reader, {
    kind: 'draft_plan_part', material: { data, pronouns }, schema: Answer,
    task: `You help a care manager write a member's care plan. Plan from everything on file, not only from the words already in the plan. Never suggest what is already done, already planned, already a task, already referred or already scheduled; build on it (follow up, not start again). Cite the record in which the fact happened (the visit, the call, the note), not a task that only follows up on it. When something on file stands in the way (a missed visit, a missed ride, a refusal, a denial), plan around it. Read the_plan_now first: never add a step or action that says what one already there says, even in other words; add only what comes before, after or beside it. Every need in assessment_findings gets a goal. Each step and action of a new_goal has its days from today, all before the goal is due. Every new_goal has its core_services, the findings it answers, and member_words only when one of the_members_own_words is really about that goal. For a goal of the plan, suggest what its "missing" names when the record has it, and leave it out when it does not. Cover every finding with a goal, or leave its area open. Suggest no treatment, medicine or diagnosis. Do not write in the first person. Words in "value" are what goes into the field: a goal says what will be different and starts with a verb; a reason is the need in one or two sentences; a step is small and can be checked; an action says what somebody does. "why" says in one short sentence what on file leads to it. ${wanted}${i.ask ? ` The care manager asks: ${i.ask}` : ''}`,
    form: '{"suggestions": [{"goal": "G1 and so on; empty for new_goal", "field": "goal | reason | due_date | step | action | assignee | new_goal", "value": "the words; for due_date: a few words such as In three months; for assignee: member or staff; for new_goal: the goal", "months": "for due_date and new_goal: months from today", "action": "for assignee: A1 and so on", "actions": "for new_goal: [{\\"what\\": \\"\\", \\"who\\": \\"staff | member | family | outside_provider\\", \\"days\\": 14}]; for field action: one of these with value as what", "step_days": "for new_goal: days from today for each step, in order", "steps": "for new_goal: up to four short steps", "reason": "for new_goal: the need", "domain": "for new_goal: one of allowed_domains value", "core_services": "for new_goal and field core_services: values of core_services", "findings": "for new_goal and field found: F1 and so on", "member_words": "for new_goal and field member_words: M1 and so on, or empty", "measurable": "for new_goal: how it is measured", "why": "", "sources": [{"source": "R1 or G1", "quote": "words copied exactly from that source, at most 20 words"}]}]}',
    check: (v) => v.suggestions.flatMap((s, n) => {
      const at = `Suggestion ${n + 1}`; const out: string[] = [];
      for (const q of s.sources) { const f = sources.find((x) => x.key === q.source); if (!f) out.push(`${at}: there is no source ${q.source}.`); else if (!flat(f.text).includes(flat(q.quote).replace(/[.…]+$/, ''))) out.push(`${at}: the quote is not in ${q.source}. Copy the words exactly.`); }
      if (s.field !== 'new_goal' && !goalKey.has(s.goal ?? '')) out.push(`${at}: name the goal, such as G1.`); if (oneKey && s.field !== 'new_goal' && s.goal !== oneKey) out.push(`${at}: suggest only for ${oneKey}.`);
      if (i.field && s.field !== i.field) out.push(`${at}: suggest only the field ${i.field}.`); if (s.field === 'new_goal' && !domains.some((d) => d.value === s.domain)) out.push(`${at}: use one of the allowed domains.`);
      if (s.field === 'due_date' && !s.months) out.push(`${at}: give the months from today.`); if (s.field === 'assignee' && !actKey.has(s.action ?? '')) out.push(`${at}: name the action, such as A1.`);
      if (s.field === 'member_words' && !saidKey.has(s.member_words ?? '')) out.push(`${at}: name one of the_members_own_words, or leave this suggestion out.`);
      if (s.member_words && !saidKey.has(s.member_words)) out.push(`${at}: there are no words ${s.member_words}. Leave member_words empty.`);
      for (const f of s.findings ?? []) if (!findKey.has(f)) out.push(`${at}: there is no finding ${f}.`); for (const c of s.core_services ?? []) if (!services.some((x) => x.value === c)) out.push(`${at}: ${c} is not one of core_services.`);
      const bad = newNumbers(JSON.stringify([s.value, s.reason, s.measurable, s.steps, s.actions?.map((a) => a.what), s.why]), data); if (bad.length) out.push(`${at}: these numbers are not in the data: ${bad.join(', ')}.`); return out;
    }),
  });
  const me = { responsible_type: 'staff', responsible_user_id: ctx.user.id, name: ctx.user.name };
  const lead = episode.care_manager_id ? { responsible_type: 'staff', responsible_user_id: String(episode.care_manager_id), name: String((episode._labels as Row | undefined)?.care_manager_id ?? 'Care manager') } : me;
  const person = (who: string) => (who === 'member' ? { responsible_type: 'member', responsible_user_id: null, name: 'The member' } : who === 'staff' ? lead : null);
  const today = todayOf(ctx); const ahead = (months: number) => addDays(today, Math.round(months * 30.4));
  // A step or action that is already on the goal is not offered again.
  const there = (s: (typeof r.suggestions)[number]) => { const g = goalKey.get(s.goal ?? ''); const had = s.field === 'step' ? ((g?.objectives ?? []) as Row[]).map((o) => o.text) : s.field === 'action' ? ((g?.interventions ?? []) as Row[]).filter((a) => a.status !== 'cancelled').map((a) => a.description) : []; return had.some((h) => flat(String(h)).replace(/\.$/, '') === flat(s.value).replace(/\.$/, '')); };
  const extra = (s: (typeof r.suggestions)[number]) => ({
    core_services: (s.core_services ?? []).map((c) => services.find((x) => x.value === c)!), member_words: s.member_words ? saidKey.get(s.member_words)! : null,
    findings: (s.findings ?? []).map((f) => { const x = findKey.get(f)!; return { label: x.label, quote: x.quote, path: x.path }; }),
  });
  // A date for every step and action, before the goal's own: what the model gave, or else spread over the time there is. A person can change each.
  const dated = (months: number, steps: string[], actions: Array<{ what: string; who: string; days?: number | null }>, days: number[]) => {
    const last = Math.max(2, Math.round(months * 30.4)); const on = (n: number) => addDays(today, Math.min(last - 1, Math.max(1, Math.round(n))));
    return { objectives: steps, step_dates: steps.map((_, i) => on(days[i] ?? (last * (i + 1)) / (steps.length + 1))), actions: actions.map((a) => ({ what: a.what, who: a.who, date: on(a.days ?? 14) })) };
  };
  const made: Omit<Suggestion, 'id'>[] = r.suggestions.filter((s) => !there(s) && !(s.field === 'new_goal' && goals.some((g) => planArea(g.domain) === planArea(s.domain ?? '') && flat(String(g.goal)) === flat(s.value)))).map((s) => ({
    ...extra(s),
    plan_id: String(plan.id), goal_id: s.field === 'new_goal' ? null : String(goalKey.get(s.goal!)!.id), field: s.field,
    // These three are words of the record, not of the model.
    value: s.field === 'member_words' ? saidKey.get(s.member_words!)!.text : s.field === 'core_services' ? extra(s).core_services.map((c) => c.label).join(', ') : s.field === 'found' ? extra(s).findings.map((f) => `${f.label}: ${f.quote}`).join('\n') : s.value, why: s.why, made_from: picture.made_from,
    sources: s.sources.map((q) => { const f = sources.find((x) => x.key === q.source)!; return { label: f.label, path: f.path, quote: q.quote.trim().replace(/^["“”']+|["“”']+$/g, '') }; }),
    who: s.field === 'action' ? person(s.actions?.[0]?.who ?? 'staff') : s.field === 'assignee' ? person(s.value.toLowerCase().startsWith('member') ? 'member' : 'staff') : null,
    action_id: s.field === 'assignee' ? String(actKey.get(s.action!)!.id) : null, date: s.field === 'due_date' || (s.field === 'new_goal' && s.months) ? ahead(s.months!) : null,
    goal: s.field === 'new_goal' ? { domain: s.domain!, problem: s.reason ?? null, measurable: s.measurable ?? null, ...dated(s.months ?? 6, s.steps ?? [], s.actions ?? [], s.step_days ?? []) } : null,
  }));
  if (i.goal_id || i.field || !found.length) return made;
  // By the finding’s own area: a ride goal does not answer a need in social supports, though the state counts both under one heading.
  // A whole plan answers every need the assessment found. One the model passed over gets the goal that its finding asks for.
  const covered = new Set([...goals.map((g) => String(g.domain)), ...made.flatMap((m) => (m.goal ? [m.goal.domain] : []))]);
  for (const g of await goalsFound(reader, String(plan.episode_id))) {
    const area = String(g.domain); const from = found.filter((f) => f.domain === area);
    if (covered.has(area) || !from.length || g.private || g.wants === 'no' || g.wants === 'later') continue;
    covered.add(area); const months = Math.max(1, Math.round((g.target_days ?? 90) / 30.4));
    made.push({
      plan_id: String(plan.id), goal_id: null, field: 'new_goal', value: g.text, why: 'The assessment found a need here.', made_from: picture.made_from,
      sources: from.slice(0, 3).map((f) => ({ label: f.label, path: f.path, quote: f.quote! })), who: null, action_id: null, date: ahead(months),
      core_services: (g.core_services ?? []).flatMap((c) => services.filter((x) => x.value === c)), member_words: null, findings: from.map((f) => ({ label: f.label, quote: f.quote, path: f.path })),
      goal: { domain: g.domain, problem: g.problem ?? null, measurable: g.measurable ?? null, ...dated(months, g.objectives.map((o) => o.text), g.interventions.map((a) => ({ what: a.description, who: a.responsible_type, days: a.days })).slice(0, 4), g.objectives.map((o) => o.days!).filter(Boolean)) },
    });
  }
  return made;
}

defineAction({
  name: 'suggest_for_plan', title: 'Suggest changes to a care plan draft', effect: 'draft', permission: ['care_plan.edit'],
  description: 'Plans from everything on file about the member and puts suggestions beside the fields of a draft care plan: for one field, one goal, or the whole plan (leave out goal_id and field; it also writes a plan that has no goals yet). Set field to the thing the person named: “a step” is step, “an action” is action, “the reason” is reason, “the date” is due_date, “who does it” is assignee, “a goal” is new_goal. When it is not clear which goal or which of these they mean, ask them before using this. Use it for any request to draft, improve, shorten or extend something in a care plan. The person uses, changes or dismisses each suggestion on the page; nothing is written into the plan by this step.',
  input: z.object({ plan_id: z.uuid().describe('The draft care plan.'), goal_id: z.uuid().nullish().describe('Only this goal.'), field: z.enum([...FIELDS, 'new_goal']).nullish().describe('Only this field of the goal; new_goal for goals the plan does not have yet.'), ask: z.string().trim().max(500).nullish().describe('What the person asked for, in their words, such as “make this shorter” or “add a step for transport”.') }),
  run: async (ctx, i) => {
    const view = await draftPlan(ctx, i.plan_id); if (i.field && i.field !== 'new_goal' && !i.goal_id) throw badRequest('Choose the goal.');
    const made = await closedToAi(() => make(ctx, view, i));
    // What waited for the same place is replaced.
    await query(`update ai_draft set status = 'replaced', decided_at = $7, content = null where agency_id = $1 and kind = $2 and record_id = $3 and owner_id = $4 and status = 'ready' and ($5::text is null or content ->> 'goal_id' = $5) and ($6::text is null or content ->> 'field' = $6)`, [ctx.agency.id, KIND, i.plan_id, ctx.user.id, i.goal_id ?? null, i.field ?? null, now()]);
    for (const [n, s] of made.entries()) await query(`insert into ai_draft (agency_id, kind, material, owner_id, member_id, record_type, record_id, status, tries, title, made_from, content, made_at, created_at) values ($1,$2,$3,$4,$5,'care_plan',$6,'ready',1,$7,$8,$9,$10,$10)`, [ctx.agency.id, KIND, `${i.plan_id}:${ctx.user.id}:${now().getTime()}:${n}`, ctx.user.id, view.plan.member_id, i.plan_id, 'Care plan suggestion', s.made_from, JSON.stringify(s), now()]);
    return { added: made.length, suggestions: (await rows(ctx, i.plan_id)).map(shown) };
  },
});

defineAction({
  name: 'list_plan_suggestions', title: 'List the suggestions on a care plan', effect: 'read', permission: ['care_plan.view'], description: 'The suggestions that wait for this person beside the fields of a draft care plan.',
  input: z.object({ plan_id: z.uuid().describe('The care plan.') }),
  run: async (ctx, i) => {
    const plan = await getRecord(ctx, 'care_plan', i.plan_id); const waiting = (await rows(ctx, i.plan_id)).map(shown);
    // What the assessment shows by area, so that an area still open is never called empty when something was found there.
    const found = waiting.length && ctx.can('form_response.view') ? await findingsOf(ctx, String(plan.episode_id)) : [];
    return { suggestions: waiting, shows: found.filter((f) => f.quote).map((f) => ({ domain: planArea(f.domain), words: f.quote! })) };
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
