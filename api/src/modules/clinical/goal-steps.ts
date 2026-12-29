// The objectives and actions under a goal belong to its wording. When a goal is reworded, from a template, the assessment, the AI or by hand, its steps are offered
// again: the library's steps for goals of the same area, or steps written for the new wording. The person keeps, adds or removes each one. A goal remembers the wording
// its steps were made for (`steps_for`), so that a goal whose steps are still those of another goal says so.
import { assertAiOn } from '../ai/gate.js';
import { z } from 'zod';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { createRecord, getRecord, updateRecord } from '../../platform/engine.js';
import { getCarePlan } from './careplans.js';
import { sysUpdate, todayOf } from './common.js';
import { LIBRARY_GOALS } from './plan-library.js';
import { addDays, planArea, sameGoal, sharedWords, toDay } from './rules.js';
import { aiText } from '../ai/texts.js';

type Row = Record<string, any>;
const WHO = ['member', 'staff', 'family', 'outside_provider'] as const;
const Objective = z.object({ id: z.string().max(40).nullish().describe('Its id, for one that is on the goal already.'), text: z.string().trim().min(1).max(400).describe('The objective.'), target_date: z.iso.date().nullish().describe('Target date.'), days: z.number().int().min(1).max(3650).nullish().describe('Days from the start of the plan, when there is no date.'), status: z.string().max(40).nullish().describe('Status, for one that is on the goal already.') });
const NewAction = z.object({ description: z.string().trim().min(1).max(600).describe('The action.'), responsible_type: z.enum(WHO).default('staff').describe('Who does it.'), frequency: z.string().trim().max(120).nullish().describe('How often.'), step: z.number().int().min(1).max(12).nullish().describe('Which of the objectives, by its number in the list given, it gets done.') });
interface Fits { title: string; goal: string; source: string; objectives: Array<{ text: string; days: number | null }>; interventions: Array<{ description: string; responsible_type: string; frequency: string | null; step?: number | null }> }

/** The library's goals of the same area, the closest wording first. The agency's own library comes first: it may have changed or retired a starter goal. */
export async function libraryFor(ctx: Ctx, goal: { text: string; domain: string }): Promise<Fits[]> {
  const own = await query<Row>(`select title, text, domain, objectives, interventions from o_care_plan_template where agency_id = $1 and kind = 'goal' and status = 'active' and deleted_at is null`, [ctx.agency.id]);
  const all: Row[] = own.length ? own : LIBRARY_GOALS;
  return all.filter((g) => planArea(g.domain) === planArea(goal.domain)).map((g) => ({ g, score: sharedWords(goal.text, `${g.title} ${g.text}`) })).sort((a, b) => b.score - a.score || String(a.g.title).localeCompare(String(b.g.title))).slice(0, 4)
    .map(({ g }) => ({ title: String(g.title), goal: String(g.text), source: 'Goal library', objectives: ((g.objectives ?? []) as Row[]).filter((o) => o?.text).map((o) => ({ text: String(o.text), days: o.days ?? null })), interventions: ((g.interventions ?? []) as Row[]).filter((a) => a?.description).map((a) => ({ description: String(a.description), responsible_type: a.responsible_type ?? 'staff', frequency: a.frequency ?? null })) }));
}

/** The goal whose steps these are, when they were taken over unchanged from a library goal or a template. */
export async function stepsMadeFor(ctx: Ctx, goal: { text: string; objectives: Array<{ text: string }> }): Promise<string | null> {
  if (!goal.objectives.length) return null; const key = (o: Row[]) => o.map((x) => String(x?.text ?? '').trim()).join('\n'); const mine = key(goal.objectives);
  const known = await query<Row>(`select text, objectives from o_care_plan_template where agency_id = $1 and kind = 'goal' and deleted_at is null union all select g ->> 'text', g -> 'objectives' from o_care_plan_set s cross join lateral jsonb_array_elements(case when jsonb_typeof(s.goals) = 'array' then s.goals else '[]'::jsonb end) g where s.agency_id = $1 and s.deleted_at is null`, [ctx.agency.id]);
  const from = [...known, ...(LIBRARY_GOALS as Row[])].filter((g) => Array.isArray(g.objectives) && key(g.objectives) === mine); if (!from.length || from.some((g) => sameGoal(String(g.text), goal.text))) return null; return String(from[0]!.text);
}

const Written = z.object({ objectives: z.array(z.string().trim().min(3).max(300)).max(4), actions: z.array(z.object({ what: z.string().trim().min(3).max(300), who: z.enum(WHO), step: z.number().int().min(0).max(4).optional().catch(undefined) })).max(5) });
async function written(ctx: Ctx, memberId: string, goal: { text: string; domain: string; problem?: string | null; measurable?: string | null }): Promise<Fits> {
  const { generate, readerOf } = await import('../ai/generate.js'); const { memberFor, newNumbers } = await import('../ai/write.js');
  await assertAiOn(ctx.agency.id, 'writing'); const reader = readerOf(ctx); const { member, pronouns } = await memberFor(reader, memberId);
  const data = { member, goal: goal.text, area: goal.domain, need: goal.problem ?? null, measured_by: goal.measurable ?? null };
  const r = await generate(reader, {
    kind: 'goal_steps', material: { data, pronouns }, schema: Written, form: '{"objectives": ["a small step that can be checked"], "actions": [{"what": "the action", "who": "staff | member | family | outside_provider", "step": "the number of the objective it gets done, from 1"}]}',
    task: 'Write up to four small, checkable objectives and up to five first actions that lead to exactly this goal as it is worded. Every step must serve what the goal says and nothing else. Say who does each action and, in step, which objective it gets done. Give no dates or numbers that are not in the data. Suggest no treatment, medicine or diagnosis. Do not write in the first person.',
    check: (v) => { const bad = newNumbers(JSON.stringify(v), data); return [...(bad.length ? [`These numbers are not in the data: ${bad.join(', ')}.`] : []), ...([...v.objectives, ...v.actions.map((a) => a.what)].some((t) => /^(i|my)\b/i.test(t)) ? ['Do not write in the first person.'] : [])]; },
  });
  return { title: 'Written for this goal', goal: goal.text, source: 'AI, from the wording of the goal', objectives: r.objectives.map((text) => ({ text, days: null })), interventions: r.actions.map((a) => ({ description: a.what, responsible_type: a.who, frequency: null, step: a.step || null })) };
}

defineAction({
  name: 'propose_goal_steps', title: 'Propose steps for a goal', effect: 'read', permission: ['care_plan.create', 'care_plan.edit'], description: 'Proposes objectives and actions that fit a care plan goal as it is worded now: from the goal library, or written by AI. Use it after a goal is reworded. Nothing is saved.',
  input: z.object({ episode_id: z.uuid().describe('The case.'), text: z.string().trim().min(3).max(600).describe('The goal as it is worded now.'), domain: z.string().max(60).describe('Area of need.'), problem: z.string().max(2000).nullish().describe('The need behind it.'), measurable: z.string().max(1000).nullish().describe('How it is measured.'), from: z.enum(['library', 'ai']).default('library').describe('Where the steps come from.') }),
  run: async (ctx, i) => { const episode = await getRecord(ctx, 'episode', i.episode_id); return { proposals: i.from === 'ai' ? [await (await import('../ai/generate.js')).closedToAi(() => written(ctx, String(episode.member_id), i))] : await libraryFor(ctx, i) }; },
});

defineAction({
  name: 'set_goal_steps', title: 'Set the steps of a goal', effect: 'change', permission: ['care_plan.edit'], description: 'Saves the objectives and actions that a person kept for a goal on a draft care plan, after the goal was reworded or its steps were looked at again.',
  input: z.object({ goal_id: z.uuid().describe('The goal.'), objectives: z.array(Objective).max(12).describe('All objectives the goal has from now on.'), add_actions: z.array(NewAction).max(15).default([]).describe('Actions to add.'), remove_action_ids: z.array(z.uuid()).max(50).default([]).describe('Actions that no longer fit.') }),
  run: async (ctx, i) => {
    const goal = await getRecord(ctx, 'care_plan_goal', i.goal_id); const plan = await getRecord(ctx, 'care_plan', String(goal.care_plan_id)); if (!['draft', 'returned'].includes(String(plan.status))) throw conflict('This care plan is no longer a draft. Start a new version to change it.');
    const mine = new Map((await query<Row>(`select id, status from o_care_plan_intervention where agency_id = $1 and goal_id = $2 and deleted_at is null`, [ctx.agency.id, i.goal_id])).map((a) => [String(a.id), a])); if (i.remove_action_ids.some((id) => !mine.has(id))) throw badRequest('One of these actions is not on this goal.');
    const saved = await updateRecord(ctx, 'care_plan_goal', i.goal_id, { objectives: i.objectives.length ? i.objectives.map((o) => ({ ...(o.id ? { id: o.id } : {}), text: o.text, target_date: o.target_date ?? (o.days ? addDays(toDay(plan.start_date) ?? todayOf(ctx), o.days) : null), status: o.status ?? 'not_started' })) : null });
    // An action that was worked on stays on the record as cancelled.
    for (const id of i.remove_action_ids) await updateRecord(ctx, 'care_plan_intervention', id, { status: 'cancelled' }, { reason: 'No longer fit the reworded goal' });
    for (const [k, a] of i.add_actions.entries()) await createRecord(ctx, 'care_plan_intervention', { care_plan_id: plan.id, goal_id: i.goal_id, member_id: plan.member_id, description: a.description, step_id: (a.step ? (saved.objectives as Array<{ id: string }> | null)?.[a.step - 1]?.id : null) ?? null, frequency: a.frequency ?? null, responsible_type: a.responsible_type, position: mine.size + k + 1 });
    await sysUpdate(ctx, 'care_plan_goal', i.goal_id, { steps_for: goal.goal }); return getCarePlan(ctx, String(plan.id));
  },
});
