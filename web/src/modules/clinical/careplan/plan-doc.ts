// The care plan as one page of parts (ui/document/parts.ts): the words of the plan, its goals, objectives and actions in reading order, each tied to
// the field it is saved in, with the controls for status, person and date between them. Built from the records every time, never kept as a page.
import type { JSONContent } from '@tiptap/core';
import type { Look } from '../../../ui/document/parts';
import type { GoalRow, PlanView } from './data';

const KNOWN = ['comment'];
/** Plain words as paragraphs, as they were typed before the plan was a document. */
const fromPlain = (text: string | null | undefined): JSONContent[] => { const lines = (text ?? '').replace(/\r\n/g, '\n').split('\n'); return lines.map((l) => (l ? { type: 'paragraph', content: [{ type: 'text', text: l }] } : { type: 'paragraph' })); };
/** A place whose comment is resolved is no longer marked. */
const tidy = (blocks: JSONContent[], open: Set<string>): JSONContent[] => blocks.map((b) => ({ ...b, ...(b.marks ? { marks: b.marks.filter((m) => !KNOWN.includes(m.type) || open.has(String(m.attrs?.id))) } : {}), ...(b.content ? { content: tidy(b.content, open) } : {}) }));

export const keyOf = (object: 'care_plan' | 'care_plan_goal' | 'care_plan_intervention', id: string, field: string) => `${object}:${id}:${field}`;
export const splitKey = (key: string) => { const [object, id, field] = key.split(':') as [string, string, string]; return { object, id, field }; };
/** What each part holds on its record now: a save says what it started from, so that nothing written elsewhere is lost. */
export function plainParts(view: PlanView): Map<string, string> {
  const out = new Map<string, string>(); const put = (k: string, v: unknown) => out.set(k, String(v ?? '').replace(/\r\n/g, '\n').replace(/[ \t]+$/gm, '').replace(/^\s+|\s+$/g, ''));
  for (const f of ['member_words', 'summary', 'preferences', 'culture', 'strengths', 'barriers', 'graduation'] as const) put(keyOf('care_plan', view.plan.id, f), view.plan[f]);
  for (const g of view.goals) { put(keyOf('care_plan_goal', g.id, 'goal'), g.goal); put(keyOf('care_plan_goal', g.id, 'problem'), g.problem); (g.objectives ?? []).forEach((o, i) => put(keyOf('care_plan_goal', g.id, `objectives.${i}`), o.text)); for (const a of g.interventions) put(keyOf('care_plan_intervention', a.id, 'description'), a.description); }
  return out;
}

export interface Ghosts { rows: Record<string, string[]>; goals: string[] }
export function planDoc(view: PlanView, edit: boolean, ghosts: Ghosts, added: Array<{ after: string; id: string; kind: 'objective' | 'action' }>, /** One topic of the steps: a goal by its id, 'goals' when there is none, or 'about'. */ only?: string): JSONContent {
  const open = new Set(view.words.comments.map((c) => c.id)); const plain = plainParts(view); const out: JSONContent[] = [];
  const slot = (kind: string, id: string) => out.push({ type: 'slot', attrs: { kind, id } });
  const part = (key: string, look: Look, o: { line?: boolean; hint?: string; before?: string } = {}) => {
    const kept = view.words.parts[key]; const text = plain.get(key) ?? '';
    out.push({ type: 'part', attrs: { key, look, line: Boolean(o.line), hint: o.hint ?? '', before: o.before ?? '' }, content: kept ? tidy(kept, open) : fromPlain(o.line ? text.replace(/\s*\n\s*/g, ' ') : text) });
  };
  const has = (key: string) => Boolean(plain.get(key)); const field = (f: string) => keyOf('care_plan', view.plan.id, f);
  const names = view.levels; const steps = names.objective.shown;
  const goalsHere = !only || only !== 'about';
  // Written a topic at a time, each group has one heading over it, so that no field repeats what it is.
  const titled = Boolean(only); const over = (words: string) => { if (titled) slot('label', words); };
  if (goalsHere && !view.goals.length && !ghosts.goals.length) { slot('h', 'Goals'); slot('noGoals', ''); }
  view.goals.forEach((g: GoalRow, i) => {
    if (only && only !== `goal:${g.id}`) return;
    const mine = (kind: 'objective' | 'action') => added.filter((a) => a.after === g.id && a.kind === kind);
    over(`${names.goal.label} ${i + 1}`); part(keyOf('care_plan_goal', g.id, 'goal'), 'title', { line: true, before: titled ? undefined : `${names.goal.label} ${i + 1}.`, hint: `The ${names.goal.label.toLowerCase()}` }); slot('goal', g.id); if (edit && g.steps_to_review) slot('steps', g.id);
    const problem = keyOf('care_plan_goal', g.id, 'problem'); if ((edit && names.need.shown) || has(problem)) { over('Why it matters now'); part(problem, 'text', { hint: 'Why this goal matters now' }); }
    if ((g.objectives ?? []).length || (steps && mine('objective').length)) over('How we know it works');
    const before = titled ? undefined : `${names.objective.label}.`;
    (g.objectives ?? []).forEach((_, n) => { part(keyOf('care_plan_goal', g.id, `objectives.${n}`), 'objective', { line: true, before, hint: 'A step that can be measured' }); slot('objective', `${g.id}/${n}`); });
    if (steps) for (const a of mine('objective')) { part(`new:${a.id}:objective/${g.id}`, 'objective', { line: true, before, hint: 'A step that can be measured' }); slot('fresh', a.id); }
    const ai = ghosts.rows[g.id] ?? []; if (g.interventions.length || mine('action').length || ai.length) slot('head', g.id); else if (!edit) slot('noRows', g.id);
    for (const a of g.interventions) { part(keyOf('care_plan_intervention', a.id, 'description'), 'row', { line: true, hint: 'What will be done' }); slot('row', a.id); }
    for (const a of mine('action')) { part(`new:${a.id}:action/${g.id}`, 'row', { line: true, hint: 'What will be done' }); slot('fresh', a.id); }
    for (const key of ai) slot('aiRow', key);
    if (edit) slot('add', g.id); slot('more', g.id);
  });
  if (!only || only === 'goals') { for (const key of ghosts.goals) slot('aiGoal', key); if (edit) slot('addGoal', ''); }
  if (!only || only === 'about') {
  // What is said about the member follows the goals: the plan's work is seen first.
  slot('h', 'In my own words'); if (edit || has(field('member_words'))) part(field('member_words'), 'own', { hint: 'What the member wants, as they said it' }); else slot('none', 'Not recorded');
  if (edit || has(field('summary'))) { slot('h', 'Summary'); part(field('summary'), 'text', { hint: 'The plan in a few sentences' }); }
  if (edit || has(field('preferences'))) { slot('h', 'Preferences'); part(field('preferences'), 'text', { hint: 'How the member wants care to be given' }); }
  if (edit || has(field('culture'))) { slot('h', 'Culture, language and beliefs'); part(field('culture'), 'text', { hint: 'What the team should know and respect' }); }
  if (edit || has(field('strengths'))) { slot('h', 'Strengths'); part(field('strengths'), 'text', { hint: 'What helps: people, skills, routines' }); }
  if (edit || has(field('barriers'))) { slot('h', 'Barriers'); part(field('barriers'), 'text', { hint: 'What gets in the way' }); }
  if (edit || has(field('graduation'))) { slot('h', 'Ready to leave the program when'); part(field('graduation'), 'text', { hint: 'What has to be in place before the member graduates' }); }
  }
  return { type: 'doc', content: out };
}
