// Starting a care plan: from the signed assessment, from a template, or from what the AI finds in signed notes, transcripts and the assessment.
// All three propose goals with their source on one page; the person keeps, changes or removes each one, and only then is the draft made. The member's own
// words are never filled in (CLIN-142). Whole-plan templates have versions: a published one never changes, and it says which clinician reviewed it.
import { isEcmType } from '../casework/program-rules.js';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { atOnce, query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import type { Ctx } from '../../lib/context.js';
import { dayIn } from '../../lib/agency-date.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { createRecord, getRecord, updateRecord } from '../../platform/engine.js';
import { assessmentSource, finalOwnSql, finalPlanAssessment, planAssessmentAnswers } from '../planforms/assessment.js';
import { systemCtx } from '../workflow/store.js';
import { evidenceIn, screeningFindings, type Finding } from './care-needs.js';
import { asksAreas, createCarePlan, getCarePlan } from './careplans.js';
import { AREA_NAMES } from './own-assessment.js';
import { answersWithFindings } from './own-assessment-work.js';
import { splitNext, type FiredFinding, type PlanNotes } from './forms-eval.js';
import { countedAnswers, readsAnswers } from './forms.js';
import { sysCreate, sysUpdate, todayOf } from './common.js';
import { stepsMadeFor } from './goal-steps.js';
import { FIRST, FIRST_DAYS, FIRST_GOALS, FIRST_TASKS, HEALTH_GOALS, MORE, OWN_GOALS, URGENT_DAYS, aboutGoals, isStep, lifeArea, stepsOf } from './own-goals.js';
import { LIBRARY_GOALS, LIBRARY_PLANS, type LibraryGoal } from './plan-library.js';
import { addDays, carePlanDomains, NOT_NOW, planArea, saysNoNeed, toDay } from './rules.js';
import { assistantScope } from '../assistant/scope.js';

type Row = Record<string, any>;
const OWN_GOAL = 'The member’s own goal';
const areaName = new Map<string, string>(carePlanDomains.map(([k, l]) => [k, l])); const WHO = ['member', 'staff', 'family', 'outside_provider'] as const;
const words = (n: number) => z.string().trim().min(1).max(n);
const Action = z.object({ description: words(600).describe('The action.'), responsible_type: z.enum(WHO).default('staff').describe('Who does it.'), frequency: z.string().trim().max(120).nullish().describe('How often.'), days: z.number().int().min(0).max(3650).nullish().describe('Days until it is due. An action of staff with a date becomes a task when the plan is approved.'), step: z.number().int().min(1).max(12).nullish().describe('Which step of the goal it gets done: the step’s number, from 1.') });
const Goal = z.object({
  title: z.string().trim().max(200).nullish().describe('Short name.'), text: words(600).describe('The goal.'), domain: words(60).describe('Area of need.'), problem: z.string().trim().max(2000).nullish().describe('The need behind it.'), measurable: z.string().trim().max(1000).nullish().describe('How it is measured.'),
  topic: z.string().trim().max(40).nullish().describe('What it is about in a few words, such as Falls.'),
  target_days: z.number().int().min(1).max(3650).nullish().describe('Days until the target date.'), objectives: z.array(z.object({ text: words(400).describe('The objective.'), days: z.number().int().min(1).max(3650).nullish().describe('Days until it is due.') })).max(12).default([]).describe('Measurable steps.'),
  interventions: z.array(Action).max(15).default([]).describe('Actions.'), member_words: z.string().trim().max(2000).nullish().describe('What the member said about this goal, word for word.'), core_services: z.array(z.string().max(40)).max(7).default([]).describe('ECM core services.'),
  found_in: z.array(z.object({ label: z.string().max(300), quote: z.string().max(4000).nullish(), path: z.string().max(300).nullish() })).max(12).nullish().describe('The assessment findings behind the need.'),
  steps_for: z.string().trim().max(600).nullish().describe('The wording of the goal that the objectives and actions were made for, when the goal was reworded since.'),
});
export type PlanGoal = z.infer<typeof Goal>;
interface Source { kind: 'assessment' | 'screening' | 'template' | 'note' | 'transcript'; label: string; quote?: string | null; path?: string | null }
export interface Proposed extends PlanGoal { key: string; sources: Source[]; /** Library goals that also fit this need. */ others?: Array<{ id: string; title: string }>; /** What the member said to help with it, in our own assessment. Only “now” is chosen from the start; the others stay on offer. */ wants?: 'now' | 'later' | 'no' | null; /** The member named it as the thing to do first. */ mine?: boolean; /** The library goals that a goal in the member’s own words is about. */ about?: string[]; next?: string | null; /** Told in private by somebody under 18: a goal on the plan can be read by a parent, so a person decides whether it stands there. */ private?: boolean; /** More that staff can do for it, not chosen from the start. */ ideas?: string[]; /** One of the few that a plan from our own assessment starts with. */ first?: boolean }
export interface Proposal { from: 'assessment' | 'template' | 'ai'; made_from: string; goals: Proposed[]; no_need: Array<{ domain: string; label: string; source: string }>; ask: Array<{ domain: string; label: string }> }

const fromLibrary = (g: LibraryGoal | Row): PlanGoal => ({ title: g.title, text: String(g.text), domain: String(g.domain ?? 'other'), problem: g.problem ?? null, measurable: g.measurable ?? null, target_days: g.target_days ?? null, objectives: ((g.objectives ?? []) as Row[]).filter((o) => o?.text).map((o) => ({ text: String(o.text), days: o.days ?? null })), interventions: ((g.interventions ?? []) as Row[]).filter((a) => a?.description).map((a) => ({ description: String(a.description), responsible_type: a.responsible_type ?? 'staff', frequency: a.frequency ?? null })), core_services: g.core_services ?? [] });
const uncovered = (p: Pick<Proposal, 'goals' | 'no_need'>) => { const have = new Set([...p.goals.map((g) => planArea(g.domain)), ...p.no_need.map((n) => n.domain)]); return carePlanDomains.filter(([d]) => !have.has(d)).map(([domain, label]) => ({ domain, label })); };

// ---------- From the signed assessment ----------

/** Each area of the assessment, the plan area it belongs to, and the library goal that fits best. */
export const AREAS: Record<string, { domain: string; name: string; goal: (a: Row) => string }> = {
  physical: { domain: 'physical_developmental', name: 'Physical health', goal: (a) => (yes(a.er_past_6_months) ? 'avoid_ed' : a.physical_conditions ? 'chronic_condition' : 'primary_care') }, behavioral: { domain: 'mental_health', name: 'Behavioral health', goal: () => 'mental_health_care' },
  oral: { domain: 'oral_health', name: 'Oral health', goal: () => 'dental' }, substance: { domain: 'substance_use', name: 'Substance use', goal: () => 'sud_treatment' }, medications: { domain: 'medications', name: 'Medications', goal: () => 'medicines' }, cognitive: { domain: 'dementia', name: 'Memory and thinking', goal: (a) => (yes(a.dementia_diagnosis) ? 'dementia_support' : 'memory_evaluation') },
  palliative: { domain: 'palliative', name: 'Serious illness and palliative needs', goal: () => 'palliative_care' }, housing: { domain: 'housing', name: 'Housing', goal: (a) => (/stable/i.test(String(a.housing_situation ?? '')) || /at_risk|at risk/i.test(String(a.housing_situation ?? '')) ? 'keep_housing' : 'find_housing') },
  food: { domain: 'food', name: 'Food', goal: () => 'food' }, transportation: { domain: 'transportation', name: 'Transportation', goal: () => 'transport' }, income: { domain: 'community_social', name: 'Income and benefits', goal: () => 'benefits' }, legal: { domain: 'legal', name: 'Legal', goal: () => 'legal' },
  functional: { domain: 'ltss', name: 'Daily living', goal: (a) => (yes(a.ihss) ? 'stay_home' : 'ihss') }, social: { domain: 'social_supports', name: 'Social supports', goal: () => 'connections' }, caregiver: { domain: 'caregiver', name: 'Caregiver', goal: () => 'caregiver' }, safety: { domain: 'safety', name: 'Safety', goal: () => 'safety_home' },
};
const yes = (v: unknown) => v === true || v === 'yes'; const no = (v: unknown) => v === false || v === 'no';
interface Assessed { answers: Row; label: string; path: string; mayRead: boolean; /** May read restricted answers too. */ reads: boolean; /** The whole form is restricted. */ closed?: boolean; /** Words for the AI, without the parts only people with access to sensitive information read. */ text: string; /** Our own assessment: what the answers showed (own-assessment.ts). */ found?: { list: FiredFinding[]; clear: Set<string>; minor: boolean; /** Strengths, small steps and what gets in the way. */ notes?: PlanNotes } }
/** The member's assessment: the plan's own form once it is final, where the plan has one, else the agency's signed assessment. */
export async function signedAssessment(ctx: Ctx, episode: Row, id?: string | null): Promise<Assessed | null> {
  if ((await assessmentSource(ctx.agency.id, { episodeId: String(episode.id) })).source === 'plan') {
    const f = await finalPlanAssessment(ctx.agency.id, String(episode.id)); if (!f || !ctx.can('plan_form.view')) return null; const a = await planAssessmentAnswers(ctx.agency.id, f.id);
    return { answers: a.answers, label: `Assessment form ${a.number}${a.day ? ` of ${longDay(a.day, ctx.agency.timezone)}` : ''}`, path: `/plan-forms/${f.id}`, mayRead: true, reads: readsAnswers(ctx), text: a.text.split('\n').filter((l) => !SENSITIVE.test(l.split(':')[0]!)).join('\n') };
  }
  const [a] = await query<{ id: string }>(`select id from o_form_response where agency_id = $1 and member_id = $2 and category = 'assessment' and ${finalOwnSql('o_form_response')} and deleted_at is null and (episode_id = $3 or episode_id is null) ${id ? 'and id = $4' : ''} order by signed_at desc limit 1`, id ? [ctx.agency.id, episode.member_id, episode.id, id] : [ctx.agency.id, episode.member_id, episode.id]);
  if (!a) return null; const r = await getRecord(ctx, 'form_response', a.id); const own = await answersWithFindings(ctx, r); const answers = (own?.answers ?? await countedAnswers(ctx, r)) as Row;
  return { answers, label: `Assessment signed ${longDay(new Date(String(r.signed_at)), ctx.agency.timezone)}`, path: `/forms/responses/${r.id}`, ...(own ? { found: own.found } : {}), mayRead: ctx.can('phi.sensitive') || r.sensitive !== true, closed: r.sensitive === true, reads: readsAnswers(ctx), text: Object.entries(answers).filter(([k, v]) => typeof v === 'string' && v.length > 3 && !SENSITIVE.test(k) && !own?.closed.has(k)).map(([k, v]) => `${k.replace(/_/g, ' ')}: ${v}`).join('\n') };
}
const longDay = (v: unknown, zone = 'America/Los_Angeles') => new Date(`${v instanceof Date || /T/.test(String(v)) ? dayIn(zone, new Date(v as string)) : toDay(v)}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

/** Pure, so it can be tested: the needs of an assessment and of the newest screenings as goals, and the areas it found no need in. A "No" beside an answer that shows the need does not rule the need out. */
export function goalsFromAssessment(answers: Row, about: { label: string; path: string | null; mayRead: boolean; reads?: boolean; closed?: boolean }, screened: Finding[] = []): Pick<Proposal, 'goals' | 'no_need'> {
  const goals: Proposed[] = []; const none = new Map<string, string>(); const shown = evidenceIn(answers);
  for (const [area, m] of Object.entries(AREAS)) {
    const said = shown.filter((e) => e.area === area); const other = screened.filter((f) => f.area === area && !(f.path === about.path && said.length)); const need = yes(answers[`${area}_need`]);
    if (!need && !said.length && !other.length) { if (no(answers[`${area}_need`]) && areaName.has(m.domain)) none.set(m.domain, `${about.label}: ${m.name}, no need`); continue; }
    const summary = String(answers[`${area}_summary`] ?? '').trim(); const label = `${about.label}: ${m.name}`; const quoteOf = (e: { words: string; restricted?: boolean }) => (about.mayRead && (about.reads || !e.restricted) ? e.words : null);
    const from = (crisis: boolean): Source[] => [...said.filter((e) => Boolean(e.crisis) === crisis).map((e): Source => ({ kind: 'assessment', label, quote: quoteOf(e), path: about.path })), ...other.filter((f) => Boolean(f.crisis) === crisis).map((f): Source => ({ kind: 'screening', label: f.label, quote: f.quote, path: f.path }))];
    // The problem is saved on the plan, where everybody who opens, prints or copies it reads it. So it never holds a restricted answer or the finding of a screening, and it is the
    // same sentence for whoever may not read them: the quote stands only beside the goal, for who may.
    const closed = (crisis: boolean) => about.closed === true || other.some((f) => Boolean(f.crisis) === crisis) || said.some((e) => Boolean(e.crisis) === crisis && e.restricted);
    const add = (key: string, id: string, sources: Source[], own: string, hides: boolean) => { const base = LIBRARY_GOALS.find((g) => g.key === key)!; goals.push({ ...fromLibrary(base), domain: m.domain, problem: hides || !(own || sources.some((x) => x.quote)) ? (sources.some((x) => x.kind === 'assessment') ? 'An answer in the assessment shows this need.' : 'A screening shows this need.') : own || [...new Set(sources.map((x) => x.quote).filter(Boolean))].join('. '), key: id, sources }); };
    // Thoughts of suicide need a safety plan; care for mental health is a goal of its own.
    const crisis = from(true); if (crisis.length) add('safety_plan', `a_${area}_safety`, crisis, '', closed(true));
    const rest = from(false); if (need || rest.length) add(m.goal(answers), `a_${area}`, need ? [{ kind: 'assessment', label, quote: about.mayRead ? summary || null : null, path: about.path }, ...rest] : rest, about.mayRead ? summary : '', closed(false) || SENSITIVE.test(`${area}_summary`));
  }
  for (const g of goals) none.delete(planArea(g.domain)); return { goals, no_need: [...none].map(([domain, source]) => ({ domain, label: areaName.get(domain)!, source })) };
}

/** The next steps that the assessment writes in by itself. Left as they were, each goal starts with the one that fits it, on its own day. */
const OFFERED = new Set(Object.values(FIRST).map((x) => x.do)); const STEPS = [...new Set([...OFFERED, ...Object.values(MORE).flat().map((x) => x.do)])];
/** Pure: the goals of our own assessment. Each finding names the library goal that fits; findings with the same goal become one. What the member said to help with it goes along, and a need they do not want help with now is kept and not chosen.
 *  An area is without a need only when every question about it was really answered. */
export function goalsFromFindings(answers: Row, about: Assessed, screened: Finding[] = []): Pick<Proposal, 'goals' | 'no_need'> {
  const { list, clear, minor } = about.found!; const goals: Proposed[] = []; const others = screened.filter((f) => f.path !== about.path); const by = new Map<string, FiredFinding[]>(); const lib = (key: string) => [...LIBRARY_GOALS, ...OWN_GOALS].find((g) => g.key === key)!;
  const wants = (area: string) => { const w = answers[`${area}_help`]; return w === 'now' || w === 'later' || w === 'no' ? w as 'now' | 'later' | 'no' : null; };
  // An idea that the member picked is handled further down, with its step. What the member named as a goal in their own words comes first.
  const GOALS = ['goals_one_thing', 'goals_top']; const picks = about.mayRead ? (about.found!.notes?.step ?? []).filter((n) => GOALS.some((k) => n.field.startsWith(k)) && !n.own) : [];
  const named = [String(answers.goals_one_thing ?? '').trim(), ...((Array.isArray(answers.goals_top) ? answers.goals_top : []) as Row[]).map((g) => String(g.goal ?? '').trim())].filter((t, i, a) => t && !picks.some((n) => n.said === t) && a.findIndex((x) => x.toLowerCase() === t.toLowerCase()) === i);
  named.forEach((text, i) => goals.push({ title: OWN_GOAL, text: text.slice(0, 600), about: aboutGoals(text), domain: aboutGoals(text).map((k) => lib(k).domain)[0] ?? 'other', problem: null, measurable: null, target_days: 90, objectives: [], interventions: [], core_services: [], key: `m_${i + 1}`, wants: 'now', sources: [{ kind: 'assessment', label: `${about.label}: Goals`, quote: about.mayRead ? text : null, path: about.path }] }));
  for (const f of list) { const key = f.crisis ? 'safety_plan' : FIRST[f.key]?.goal ?? f.goal ?? AREAS[f.area]?.goal(answers) ?? 'one_team'; by.set(key, [...(by.get(key) ?? []), f]); }
  for (const f of others) { const key = f.crisis ? 'safety_plan' : AREAS[f.area]!.goal(answers); if (!by.has(key)) by.set(key, []); }
  for (const [key, found] of by) {
    const seen = others.filter((f) => (f.crisis ? 'safety_plan' : AREAS[f.area]!.goal(answers)) === key); const base = lib(key); const area = found[0]?.area ?? seen[0]!.area; const said = found.map((f) => wants(f.area)).filter(Boolean); const want = said.includes('now') ? 'now' : said.includes('later') ? 'later' : said[0] ?? null;
    const hides = about.closed === true || seen.length > 0 || found.some((f) => f.restricted); const steps = new Map(found.flatMap((f) => stepsOf(f.key)).map((x) => [x.do, x.days])); const written = [...new Set(found.map((f) => f.area))].map((x) => splitNext(String(answers[`${x}_next`] ?? ''), STEPS)); const ownNext = written.map((w) => w.own.trim()).filter(Boolean);
    // A step that was picked goes to the goal of the finding it was offered for. The first step of a finding is filled in by itself, so alone it says nothing new.
    const chosen = [...new Set(written.flatMap((w) => w.picked))].filter((x) => steps.has(x)); const added = ownNext.length > 0 || chosen.some((x) => !OFFERED.has(x)); const next = added ? [...ownNext, ...chosen].join('. ') : null; const open = about.mayRead && (about.reads || !found.some((f) => f.restricted));
    // The first tasks: what was agreed to happen next, in the words of whoever wrote it, else what fits the findings. What the library knows beyond that is offered. Words from a restricted answer never go on the plan; a ready-made step may, because it says no more than its goal.
    const usual = fromLibrary(base); const staffDo = usual.interventions.filter((a) => a.responsible_type === 'staff'); const fits = [...new Map(found.map((f) => FIRST[f.key]).filter((x) => x !== undefined).sort((a, b) => Number(chosen.includes(b.do)) - Number(chosen.includes(a.do)) || a.days - b.days).map((x) => [x.do, x])).values()]; const agreed = added && (!hides || chosen.length > 0) ? [...(hides ? [] : ownNext).map((x) => ({ do: x.slice(0, 600), days: FIRST_DAYS })), ...chosen.map((x) => ({ do: x, days: steps.get(x)! }))] : [];
    const all = [...agreed, ...(agreed.length ? fits.filter((x) => x.days <= URGENT_DAYS && !chosen.includes(x.do)) : fits), ...(agreed.length || fits.length ? [] : staffDo.slice(0, 1).map((a) => ({ do: a.description, days: key === 'safety_plan' ? 1 : FIRST_DAYS })))]; const first = all.slice(0, Math.max(FIRST_TASKS, agreed.length)); const ideas = [...new Set([...fits.map((x) => x.do), ...steps.keys(), ...staffDo.map((a) => a.description)])].filter((d) => !first.some((x) => x.do === d));
    goals.push({ ...usual, interventions: [...first.map((x) => ({ description: x.do, responsible_type: 'staff' as const, frequency: null, days: x.days })), ...usual.interventions.filter((a) => a.responsible_type !== 'staff')], ideas, key: `f_${key}`, problem: hides ? (found.length ? 'An answer in the assessment shows this need.' : 'A screening shows this need.') : found.map((f) => f.words).join('. '), wants: want, next: open ? next : null, ...(minor && found.some((f) => f.restricted) ? { private: true } : {}),
      sources: [...found.map((f): Source => ({ kind: 'assessment', label: `${about.label}: ${AREA_NAMES[f.area] ?? AREAS[area]?.name ?? 'Assessment'}`, quote: about.mayRead && (about.reads || !f.restricted) ? f.words : null, path: about.path })), ...seen.map((f): Source => ({ kind: 'screening', label: f.label, quote: f.quote, path: f.path }))] });
  }
  // The thread from need to goal to first step: an idea the member picked joins the goal that their answers ask for, with the step and what staff do for it; one that no need asks for is a goal of its own.
  picks.forEach((n, i) => { const source: Source = { kind: 'assessment', label: `${about.label}: Goals`, quote: n.said ?? n.text, path: about.path }; const wish = `Would like to: ${n.said}.`; const staffDo = n.staff ? [{ description: n.staff, responsible_type: 'staff' as const, frequency: null, days: FIRST_DAYS }] : []; const step = { text: n.text, days: 30 };
    const at = goals.findIndex((g) => !g.private && n.goal?.some((k) => g.key === `f_${k}`)); const g = goals[at];
    if (g) goals[at] = { ...g, wants: 'now', mine: true, problem: [g.problem, wish].filter(Boolean).join(' ').replace(/([^.])( Would like to: )/, '$1.$2'), objectives: [step, ...g.objectives], interventions: [...staffDo, ...g.interventions.filter((x) => x.description !== n.staff)], sources: [...g.sources, source] };
    else goals.push({ title: OWN_GOAL, text: n.field === 'goals_top' ? n.said! : n.text, domain: 'physical_developmental', problem: wish, measurable: null, target_days: 90, objectives: n.field === 'goals_top' ? [step] : [], interventions: staffDo, core_services: ['health_promotion'], key: `m_i${i + 1}`, wants: 'now', sources: [source] }); });
  const all = joinOwn(goals); goals.length = 0; goals.push(...all);
  const rank = (g: Proposed) => (g.key.startsWith('m_') || g.mine ? -1 : g.wants === 'now' ? 0 : g.wants === null ? 1 : g.wants === 'later' ? 2 : 3); goals.sort((x, y) => rank(x) - rank(y)); const have = new Set(goals.map((g) => planArea(g.domain))); const inDomain = new Map<string, string[]>();
  for (const [area, m] of Object.entries(AREAS)) { const d = planArea(m.domain); inDomain.set(d, [...(inDomain.get(d) ?? []), area]); }
  // Small steps the member chose about their health and what does them good, last and on offer. They are no need, so they leave "no need" as it is.
  if (about.found!.notes) goals.push(...stepGoals({ ...about.found!.notes, step: about.found!.notes.step.filter((n) => !GOALS.some((k) => n.field.startsWith(k))) }, about).filter((g) => !picks.some((n) => n.text === g.text)));
  return { goals, no_need: carePlanDomains.filter(([d]) => !have.has(d) && inDomain.get(d)?.every((a) => clear.has(a))).map(([domain, label]) => ({ domain, label, source: `${about.label}: no need` })) };
}
/** Pure: the same thing stands once. What the member named and a need that was found are one goal, in the member’s words and with the first tasks of the need; what is a step toward another goal is offered as its first task, for the member to do.
 *  A need that is restricted or was told in private stays by itself: joined, it would say more than either does alone. */
function joinOwn(goals: Proposed[]): Proposed[] {
  let all = [...goals]; const drop = (g: Proposed) => { all = all.filter((x) => x !== g); }; const swap = (was: Proposed, now: Proposed) => { all = all.map((x) => (x === was ? now : x)); }; const open = (g: Proposed) => !g.private && g.sources.every((s) => s.kind === 'assessment') && g.problem !== 'An answer in the assessment shows this need.';
  const said = goals.filter((g) => g.key.startsWith('m_') && g.about?.length); const reach = said.filter((g) => !isStep(g.text)); const steps = said.filter((g) => isStep(g.text));
  for (const g of reach) { const need = g.about!.map((k) => all.find((x) => x.key === `f_${k}` && !x.mine && open(x))).find(Boolean); if (!need) continue; swap(need, { ...need, title: OWN_GOAL, text: g.text, wants: 'now', mine: true, about: g.about, sources: [...need.sources, ...g.sources] }); drop(g); }
  for (const g of steps) {
    // Seeing the doctor is a step toward what the member wants for their health, before it is one toward checkups.
    const same = (x: Proposed) => x !== g && !steps.includes(x) && (x.about ?? [x.key.slice(2)]).some((k) => g.about!.includes(k) || (g.about!.includes('primary_care') && Boolean(x.about) && ['chronic_condition', 'own_pain'].includes(k))); const to = all.find((x) => x.title === OWN_GOAL && x.mine && open(x) && same(x)) ?? all.find((x) => reach.includes(x) && same(x)) ?? all.find((x) => x.key.startsWith('f_') && open(x) && same(x)); if (!to) continue;
    const step = { description: g.text, responsible_type: 'member' as const, frequency: null, days: FIRST_DAYS }; swap(to, { ...to, wants: 'now', mine: true, interventions: [...to.interventions.filter((a) => a.responsible_type === 'member' && a.days !== null && a.days !== undefined), step, ...to.interventions.filter((a) => a.responsible_type !== 'member' || a.days === null || a.days === undefined)], sources: [...to.sources, ...g.sources.filter((s) => !to.sources.some((o) => o.quote === s.quote && o.label === s.label))] }); drop(g);
  }
  // In the order in which the member named them.
  const place = (g: Proposed) => { const i = reach.findIndex((x) => x.text === g.text && g.title === OWN_GOAL); return i < 0 ? reach.length : i; }; return all.sort((a, b) => place(a) - place(b));
}
/** Pure: each change the member would like for their health becomes a goal with its small step; what helps on a hard day and what is fun become one goal with a step for each. */
export function stepGoals(notes: PlanNotes, about: Pick<Assessed, 'label' | 'path' | 'mayRead'>): Proposed[] {
  if (!about.mayRead) return []; const why = notes.why.map((n) => n.text).join(' '); const staffDo = (d: string[]) => [...new Set(d)].map((description) => ({ description, responsible_type: 'staff' as const, frequency: null, days: FIRST_DAYS }));
  const goal = (key: string, g: Pick<PlanGoal, 'text' | 'domain'> & Partial<PlanGoal>, quote: string): Proposed => ({ title: OWN_GOAL, problem: null, measurable: null, target_days: 90, objectives: [], interventions: [], core_services: ['health_promotion'], ...g, text: g.text.slice(0, 600), key: `s_${key}`, wants: null, sources: [{ kind: 'assessment', label: `${about.label}: Strengths`, quote, path: about.path }] });
  const health = notes.step.filter((n) => n.field.startsWith('strengths_improve')).map((n, i) => goal(`health_${i + 1}`, { text: n.text, domain: 'physical_developmental', problem: [n.said ? `Would like to change: ${n.said}.` : '', why ? `Why it matters: ${why}` : ''].filter(Boolean).join(' ').slice(0, 2000) || null, interventions: staffDo(n.staff ? [n.staff] : []) }, n.said ?? n.text));
  const good = notes.step.filter((n) => !n.field.startsWith('strengths_improve')); const help = notes.staff.filter((n) => n.field.startsWith('strengths_fun_help')).map((n) => n.text.slice(0, 600));
  return [...health, ...(good.length ? [goal('joy', { text: 'Make time for what helps and what brings joy', domain: 'community_social', objectives: good.slice(0, 12).map((n) => ({ text: n.text, days: 90 })), interventions: staffDo(help).slice(0, 12) }, [...new Set(good.map((n) => n.said ?? n.text))].join(', '))] : [])];
}
/** The few goals to start with (own-goals.ts, FIRST_GOALS): everything about safety, one about health, and then the member's own and what they want help with now, each from another area of life as long as there is one. The others follow by time, on offer. */
export function firstGoals(all: Proposed[]): Proposed[] {
  const waits = (g: Proposed) => g.wants === 'later' || g.wants === 'no'; const open = all.filter((g) => !waits(g) && !g.private); const health = (g: Proposed) => HEALTH_GOALS.indexOf(HEALTH_GOALS.find((k) => (g.about ?? [g.key.slice(2)]).includes(k)) ?? ''); const own = (g: Proposed) => g.key.startsWith('m_') || g.mine === true;
  const picked = new Set(open.filter((g) => g.key === 'f_safety_plan' || g.domain === 'safety')); let goals = all;
  let one = open.filter((g) => health(g) >= 0).sort((a, b) => Number(b.title === OWN_GOAL) - Number(a.title === OWN_GOAL) || Number(own(b)) - Number(own(a)) || health(a) - health(b))[0];
  // Nothing found asks for one: the usual checkups are offered, unless the member said that they can wait.
  if (!one && !all.some((g) => g.key === 'f_primary_care')) { const usual = fromLibrary(LIBRARY_GOALS.find((g) => g.key === 'primary_care')!); const staffDo = usual.interventions.filter((x) => x.responsible_type === 'staff').map((x) => x.description);
    one = { ...usual, interventions: [{ description: FIRST.checkup!.do, responsible_type: 'staff', frequency: null, days: FIRST.checkup!.days }, ...usual.interventions.filter((x) => x.responsible_type !== 'staff')], key: 'f_primary_care', wants: null, ideas: staffDo, sources: [] }; goals = [...all, one]; }
  if (one) picked.add(one);
  const mine = open.filter(own); const now = open.filter((x) => !own(x) && x.wants === 'now'); const areas = new Set([...picked].map(lifeArea));
  for (const g of [...mine, ...now]) if (picked.size < FIRST_GOALS && !areas.has(lifeArea(g))) { picked.add(g); areas.add(lifeArea(g)); }
  for (const g of [...mine, ...now, ...open]) if (picked.size < FIRST_GOALS) picked.add(g);
  const place = (g: Proposed) => (own(g) ? 0 : g.wants === 'now' ? 1 : !g.wants ? 2 : g.wants === 'later' ? 3 : 4);
  return [...goals].sort((a, b) => Number(picked.has(b)) - Number(picked.has(a)) || place(a) - place(b) || (own(a) ? 0 : (a.target_days ?? 999) - (b.target_days ?? 999))).map((g) => ({ ...g, first: picked.has(g) }));
}
const proposed = (a: Assessed | null, screened: Finding[]) => (a?.found ? goalsFromFindings(a.answers, a, screened) : goalsFromAssessment(a?.answers ?? {}, a ?? { label: 'Assessment', path: null, mayRead: true }, screened));

/** What the signed assessment and the newest screenings found, one line per finding, for a goal to point to. */
export async function findingsOf(ctx: Ctx, episodeId: string): Promise<Array<{ label: string; quote: string | null; path: string | null; domain: string }>> {
  const episode = await getRecord(ctx, 'episode', episodeId); const found = await foundFor(ctx, episode);
  return found.goals.flatMap((g) => g.sources.map((x) => ({ label: x.label, quote: x.quote ?? null, path: x.path ?? null, domain: g.domain })));
}
/** The goals the assessment's findings ask for, ready as the library words them: what a whole plan falls back on for a need nothing else covered. */
export async function goalsFound(ctx: Ctx, episodeId: string): Promise<Proposed[]> { return (await foundFor(ctx, await getRecord(ctx, 'episode', episodeId))).goals; }
/** The needs and the areas without one, from what is on file for this case. */
async function foundFor(ctx: Ctx, episode: Row, assessmentId?: string | null) {
  const a = await signedAssessment(ctx, episode, assessmentId); return proposed(a, await screeningFindings(ctx, String(episode.member_id)));
}

// ---------- The start of the plan ----------

defineAction({
  name: 'set_care_plan_dates', title: 'Change the plan start and review cycle', effect: 'draft', permission: ['care_plan.edit'],
  description: 'Changes when a draft care plan starts and how often it is reviewed. The dates of its goals, objectives and actions were counted from the start; they move by the same number of days when asked.',
  input: z.object({ care_plan_id: z.uuid().describe('The draft care plan.'), start_date: z.iso.date().describe('Plan start.'), review_cycle_months: z.number().int().min(1).max(36).nullish().describe('Months between reviews.'), move_dates: z.boolean().default(false).describe('Move the dates of open goals, objectives and actions with the start.') }),
  run: async (ctx, i) => atOnce(async () => {
    const plan = await getRecord(ctx, 'care_plan', i.care_plan_id); const was = toDay(plan.start_date); await updateRecord(ctx, 'care_plan', i.care_plan_id, { start_date: i.start_date, ...(i.review_cycle_months ? { review_cycle_months: i.review_cycle_months } : {}) });
    const days = was ? Math.round((Date.parse(i.start_date) - Date.parse(was)) / 86_400_000) : 0; if (!i.move_dates || !days) return { ok: true, moved: 0 };
    const move = (v: unknown) => { const d = toDay(v); return d ? addDays(d, days) : null; }; let moved = 0;
    for (const g of await query<Row>(`select id, target_date::text as target_date, objectives from o_care_plan_goal where agency_id = $1 and care_plan_id = $2 and deleted_at is null and coalesce(status, '') not in ('met', 'discontinued')`, [ctx.agency.id, i.care_plan_id])) {
      const steps = Array.isArray(g.objectives) ? (g.objectives as Row[]).map((o) => (o.target_date && !['met', 'done', 'discontinued'].includes(String(o.status)) ? { ...o, target_date: move(o.target_date) } : o)) : null;
      if (!g.target_date && !steps?.some((o) => o.target_date)) continue; await updateRecord(ctx, 'care_plan_goal', String(g.id), { ...(g.target_date ? { target_date: move(g.target_date) } : {}), ...(steps ? { objectives: steps } : {}) }); moved += 1;
    }
    for (const a of await query<Row>(`select id, due_date::text as due_date from o_care_plan_intervention where agency_id = $1 and care_plan_id = $2 and deleted_at is null and due_date is not null and coalesce(status, '') not in ('done', 'completed', 'cancelled')`, [ctx.agency.id, i.care_plan_id])) { await updateRecord(ctx, 'care_plan_intervention', String(a.id), { due_date: move(a.due_date) }); moved += 1; }
    return { ok: true, moved };
  }),
});

// ---------- An area without a need ----------

export interface AgainstNoNeed { domain: string; label: string; /** What shows a need. A quote is left out for whoever may not read it. */ findings: Array<{ label: string; quote: string | null; path: string | null }>; /** The assessment says that there is no need, and nothing on file says otherwise. */ ruled_out: boolean }
/** For each of the state's areas: what on file shows a need there. A need that has a goal of its own on the plan is not held against its area. */
export async function againstNoNeed(ctx: Ctx, episodeId: string, goalDomains: string[] = []): Promise<AgainstNoNeed[]> {
  const episode = await getRecord(ctx, 'episode', episodeId, { system: true }); const found = await foundFor(ctx, episode); const none = new Set(found.no_need.map((n) => n.domain)); const have = new Set(goalDomains);
  return carePlanDomains.map(([domain, label]) => {
    const findings = found.goals.filter((g) => !have.has(g.domain) && planArea(g.domain) === domain).flatMap((g) => g.sources.map((x) => ({ label: x.label, quote: x.quote ?? null, path: x.path ?? null }))); return { domain, label, findings, ruled_out: none.has(domain) && !findings.length };
  });
}
const goalDomainsOf = async (planId: string) => (await query<{ domain: string }>(`select distinct domain from o_care_plan_goal where care_plan_id = $1 and deleted_at is null`, [planId])).map((g) => g.domain);
/** The areas somebody marks as "No need" on the general way of saving a plan, although an answer shows the need. */
export async function refuseNoNeed(agencyId: string, episodeId: string, planId: string | null, areas: string[]): Promise<void> {
  const ctx = await systemCtx(agencyId); const against = (await againstNoNeed(ctx, episodeId, planId ? await goalDomainsOf(planId) : [])).filter((a) => areas.includes(a.domain) && a.findings.length);
  if (against.length) throw badRequest(`The assessment or a screening shows a need: ${against.map((a) => a.label).join(', ')}. Add a goal, or choose “No need identified” on the care plan and give the reason.`);
}
defineAction({
  name: 'mark_area_without_need', title: 'Record that an area has no need', effect: 'draft', permission: ['care_plan.edit'],
  description: 'Marks one area of a draft care plan as “No need identified”. A reason is required unless the signed assessment says that there is no need and no answer says otherwise.',
  input: z.object({ care_plan_id: z.uuid().describe('The draft care plan.'), domain: z.enum(carePlanDomains.map(([d]) => d) as [string, ...string[]]).describe('The area.'), reason: z.string().trim().max(500).nullish().describe('Why there is no need, in the words of the person who decides it.') }),
  run: async (ctx, i) => {
    const plan = await getRecord(ctx, 'care_plan', i.care_plan_id); if (!['draft', 'returned'].includes(String(plan.status))) throw conflict('This care plan is no longer a draft. Start a new version to change it.');
    const { refuseOthersPen } = await import('./pen.js'); await refuseOthersPen(ctx, 'care_plan', i.care_plan_id);
    const goals = await goalDomainsOf(i.care_plan_id); if (goals.some((g) => planArea(g) === i.domain)) throw conflict('This area has a goal. Remove the goal first.');
    const area = (await againstNoNeed(ctx, String(plan.episode_id), goals)).find((a) => a.domain === i.domain)!; const reason = i.reason?.trim() ?? '';
    // The reason is a person's judgment against an answer of the member. The assistant passes on only what the assessment ruled out.
    if (!area.ruled_out && assistantScope()) throw badRequest(`The signed assessment doesn’t rule out a need in: ${area.label}. Leave this area open.`);
    if (!area.ruled_out && reason.length < 3) throw fieldError('reason', 'Reason is required.');
    const reasons = { ...((plan.no_need_reasons ?? {}) as Row) }; delete reasons[i.domain]; if (reason) reasons[i.domain] = { reason, by: ctx.user.id, by_name: ctx.user.name, on: todayOf(ctx) };
    await sysUpdate(ctx, 'care_plan', i.care_plan_id, { domains: { ...((plan.domains ?? {}) as Row), [i.domain]: 'no_need' }, no_need_reasons: reasons }); return { ok: true };
  },
});

// ---------- From a template ----------

async function templateFor(ctx: Ctx, id: string): Promise<Row> { const t = await getRecord(ctx, 'care_plan_set', id); if (t.status !== 'active') throw badRequest('This template is not published.'); return t; }
const fromTemplate = (t: Row): Pick<Proposal, 'goals' | 'no_need'> => ({ no_need: [], goals: ((t.goals ?? []) as Row[]).map((g, i) => ({ ...fromLibrary(g), key: `t${i + 1}`, sources: [{ kind: 'template' as const, label: `${t.name}, version ${t.version}` }] })) });

// ---------- From notes and transcripts, with AI ----------

const Found = z.object({ goals: z.array(z.object({ title: words(120), text: words(400), domain: z.string().max(60), problem: words(500), measurable: words(400), objectives: z.array(words(300)).max(4), actions: z.array(z.object({ what: words(300), who: z.enum(WHO) })).min(1).max(5), sources: z.array(z.object({ source: z.string().max(10), quote: words(400) })).min(1).max(3) })).max(8) });
const flat = (s: string) => s.toLowerCase().replace(/[“”"’'‘]/g, '').replace(/\s+/g, ' ').trim();
async function fromNotes(ctx: Ctx, episode: Row, assessment: Assessed | null): Promise<Pick<Proposal, 'goals' | 'no_need' | 'made_from'>> {
  const { generate, readerOf } = await import('../ai/generate.js'); const { memberFor, newNumbers, notesOf } = await import('../ai/write.js'); const { aiSettings } = await import('../ai/settings.js'); const { agencyPicklists } = await import('../../platform/engine.js'); const { count } = await import('../../lib/words.js');
  if (!aiSettings(ctx.agency).drafts.care_plan) throw forbidden('Your agency has turned AI care plan drafts off.'); const reader = readerOf(ctx); const { member, pronouns } = await memberFor(reader, episode.member_id); const notes = await notesOf(reader, String(episode.member_id), { limit: 15 });
  // A transcript is read by the AI only when the member agreed to AI help with their records, and this person may read it.
  const { sessionWords } = await import('../visits/recordings.js'); const talks = await sessionWords(reader, String(episode.member_id), 3);
  const text = (v: unknown): string => (typeof v === 'string' ? v : JSON.stringify(v ?? '')); const sources = [
    ...notes.map((n) => ({ kind: 'note' as const, label: `Note of ${longDay(n.service_date)}`, path: `/notes/${n.id}`, text: [n.narrative, n.member_response, n.plan, n.template_answers ? text(n.template_answers) : null, ...(n.amendments ?? [])].filter(Boolean).join('\n') })),
    ...talks.map((t) => ({ kind: 'transcript' as const, label: `Transcript of ${longDay(new Date(t.started_at), ctx.agency.timezone)}`, path: null, text: t.text.slice(0, 12_000) })),
    ...(assessment && reader.can('form_response.view') ? [{ kind: 'assessment' as const, label: assessment.label, path: assessment.path, text: assessment.text }] : []),
  ].filter((s) => s.text.trim()).map((s, i) => ({ ...s, key: `R${i + 1}` }));
  if (!sources.length) throw badRequest('There are no signed notes, transcripts or assessment to read yet. Start from a template instead.');
  const domains = ((await agencyPicklists(ctx.agency.id)).find((l) => l.key === 'care_domain')?.options ?? [])
    // The same areas as from the assessment: the state's nine and the ones the library has goals for, without a second name for one of them.
    .filter((o) => o.active !== false && (areaName.has(o.value) || Object.values(AREAS).some((x) => x.domain === o.value))).map((o) => ({ value: o.value, label: o.label }));
  const data = { member, what_was_written: sources.map((s) => ({ source: s.key, from: s.label, text: s.text })), allowed_domains: domains };
  const r = await generate(reader, {
    kind: 'draft_new_plan', material: { data, pronouns }, schema: Found,
    task: 'Propose the goals of a first care plan for this member, only for needs that the text clearly shows. One goal for each need, the most important first, at most eight. Word the goal as what will be different, starting with a verb, not in the first person and not as the member’s words. Give one way to measure it, up to three small steps, and the first actions with who does them. Suggest no treatment, medicine or diagnosis. For each goal name the sources and copy the words that show the need. An empty list is a good answer.',
    form: '{"goals": [{"title": "two to six words", "text": "the goal", "domain": "one of allowed_domains value", "problem": "the need in one sentence", "measurable": "how it is measured", "objectives": ["a small step"], "actions": [{"what": "the action", "who": "staff | member | family | outside_provider"}], "sources": [{"source": "R1", "quote": "words copied exactly, at most 25 words"}]}]}',
    check: (v) => v.goals.flatMap((g, i) => { const at = `Goal ${i + 1}`; const out: string[] = []; if (saysNoNeed(g.text)) out.push(`${at}: leave out an area without a need. It is not a goal.`); if (!domains.some((d) => d.value === g.domain)) out.push(`${at}: use one of the allowed domains.`); for (const s of g.sources) { const found = sources.find((x) => x.key === s.source); if (!found) out.push(`${at}: there is no source ${s.source}.`); else if (!flat(found.text).includes(flat(s.quote).replace(/[.…]+$/, ''))) out.push(`${at}: the quote is not in ${s.source}. Copy the words exactly.`); } if (/^(i|my)\b/i.test(g.text)) out.push(`${at}: do not write in the first person.`); const bad = newNumbers(JSON.stringify([g.title, g.text, g.problem, g.measurable, g.objectives, g.actions]), data); if (bad.length) out.push(`${at}: these numbers are not in the data: ${bad.join(', ')}.`); return out; }),
  });
  // An area the assessment found no need in is answered, however the draft was started.
  const have = new Set(r.goals.map((g) => planArea(g.domain))); const none = assessment ? goalsFromAssessment(assessment.answers, assessment, await screeningFindings(ctx, String(episode.member_id))).no_need.filter((n) => !have.has(n.domain)) : [];
  return { no_need: none, made_from: [notes.length ? count(notes.length, 'signed note') : '', talks.length ? count(talks.length, 'transcript') : '', assessment ? 'the signed assessment' : ''].filter(Boolean).join(', '), goals: r.goals.map((g, i) => ({ key: `n${i + 1}`, title: g.title, text: g.text, domain: g.domain, problem: g.problem, measurable: g.measurable, target_days: null, objectives: g.objectives.map((t) => ({ text: t, days: null })), interventions: g.actions.map((a) => ({ description: a.what, responsible_type: a.who, frequency: null })), core_services: [], sources: g.sources.map((s) => { const x = sources.find((y) => y.key === s.source)!; return { kind: x.kind, label: x.label, quote: s.quote.trim(), path: x.path }; }) })) };
}
/** Assessment answers that only people with access to sensitive information read. They never go to the AI. */
const SENSITIVE = /ltss_6|suicide|substance|overdose|feels_safe|abuse|safety|weapons|legal/i;

defineAction({
  name: 'propose_care_plan', title: 'Propose a care plan', effect: 'read', permission: ['care_plan.create'], description: 'Proposes the goals of a care plan from the signed assessment, from a template, or with AI from signed notes and transcripts. Nothing is saved.',
  input: z.object({ episode_id: z.uuid().describe('The case.'), from: z.enum(['assessment', 'template', 'ai']).describe('Where the goals come from.'), assessment_id: z.uuid().nullish().describe('The signed assessment. The latest one when empty.'), template_id: z.uuid().nullish().describe('The template.') }),
  run: async (ctx, i): Promise<Proposal> => {
    const episode = await getRecord(ctx, 'episode', i.episode_id); let p: Omit<Proposal, 'ask' | 'from'>;
    if (i.from === 'template') { if (!i.template_id) throw fieldError('template_id', 'Template is required.'); const t = await templateFor(ctx, i.template_id); p = { ...fromTemplate(t), made_from: `${t.name}, version ${t.version}` }; } else {
      if (i.from === 'ai') { const { closedToAi } = await import('../ai/generate.js'); p = await closedToAi(async () => fromNotes(ctx, episode, await signedAssessment(ctx, episode, i.assessment_id))); }
      else { const a = await signedAssessment(ctx, episode, i.assessment_id); if (!a) throw badRequest('There is no signed assessment to start from.'); if (!a.found && !Object.keys(AREAS).some((k) => `${k}_need` in a.answers) && !evidenceIn(a.answers).length) throw badRequest('This assessment does not say which areas have a need. Start from a template instead.'); const screened = await screeningFindings(ctx, String(episode.member_id)); const found = proposed(a, screened); p = { ...found, goals: a.found ? firstGoals(found.goals) : found.goals, made_from: a.label }; }
    }
    return { ...p, from: i.from, ask: (await asksAreas(ctx, episode.id)) ? uncovered(p) : [] };
  },
});

async function addGoals(ctx: Ctx, planId: string, memberId: string, goals: PlanGoal[], manager: string | null): Promise<void> {
  // Days until a target count from the day the plan starts.
  const [{ start }] = (await query<{ start: string | null }>(`select start_date::text as start from o_care_plan where id = $1`, [planId])) as [{ start: string | null }]; const today = start ?? todayOf(ctx); const [{ n }] = (await query<{ n: number }>(`select coalesce(max(position), 0)::int as n from o_care_plan_goal where care_plan_id = $1 and deleted_at is null`, [planId])) as [{ n: number }]; const due = (d?: number | null) => (d ? addDays(today, d) : null);
  for (const [i, g] of goals.entries()) {
    const goal = await createRecord(ctx, 'care_plan_goal', { care_plan_id: planId, member_id: memberId, domain: g.domain, problem: g.problem ?? null, goal: g.text, topic: g.topic ?? null, member_words: g.member_words ?? null, measurable: g.measurable ?? null, target_date: due(g.target_days), objectives: g.objectives.length ? g.objectives.map((o) => ({ text: o.text, target_date: due(o.days), status: 'not_started' })) : null, core_services: g.core_services, found_in: g.found_in?.length ? g.found_in : null, position: n + i + 1 });
    /* A need in the member’s own words was seen beside its steps when it was kept. */ const madeFor = g.steps_for ?? (g.title === OWN_GOAL ? null : await stepsMadeFor(ctx, g)); if (madeFor) await sysUpdate(ctx, 'care_plan_goal', goal.id, { steps_for: madeFor });
    for (const [k, a] of g.interventions.entries()) await createRecord(ctx, 'care_plan_intervention', { care_plan_id: planId, goal_id: goal.id, member_id: memberId, description: a.description, step_id: (a.step ? (goal.objectives as Array<{ id: string }> | null)?.[a.step - 1]?.id : null) ?? null, frequency: a.frequency ?? null, responsible_type: a.responsible_type, responsible_user_id: a.responsible_type === 'staff' ? manager : null, ...(a.days !== null && a.days !== undefined ? { due_date: addDays(today, a.days) } : {}), position: k + 1 });
  }
}
defineAction({
  name: 'check_need_answers', title: 'Check answers about needs', effect: 'read', permission: ['form_response.view'], description: 'Finds areas of an assessment where the answer about a need is No although another answer shows one. Asked before the assessment is completed.', input: z.object({ response_id: z.uuid().describe('The assessment.') }),
  run: async (ctx, i) => {
    const response = await getRecord(ctx, 'form_response', i.response_id); const answers = await countedAnswers(ctx, response) as Row;
    // While the form is open, a person is told what they typed themselves, as on the form (`hiddenFields` in forms.ts). Afterwards, and to everybody else, a restricted answer is not named.
    const by = response.status === 'draft' && !assistantScope() ? (response.restricted_by as Record<string, string> | null) : null;
    const own = (e: { fields?: string[] }) => { const given = (e.fields ?? []).filter((f) => answers[f] !== undefined && answers[f] !== null && answers[f] !== ''); return given.length > 0 && given.every((f) => by?.[f] === ctx.user.id); };
    return { against: evidenceIn(answers).filter((e) => no(answers[`${e.area}_need`])).map((e) => ({ field: `${e.area}_need`, area: AREAS[e.area]?.name ?? e.area, shows: e.restricted && !readsAnswers(ctx) && !own(e) ? null : e.words })) };
  },
});
defineAction({
  name: 'start_care_plan', title: 'Start a care plan', effect: 'draft', permission: ['care_plan.create'], description: 'Makes a draft care plan with the goals the person kept, or adds them to a draft that is open. The draft still needs a supervisor’s approval.',
  input: z.object({ episode_id: z.uuid().describe('The case.'), care_plan_id: z.uuid().nullish().describe('A draft to add the goals to.'), assessment_id: z.uuid().nullish().describe('The signed assessment.'), start_date: z.iso.date().nullish().describe('Plan start.'), review_cycle_months: z.number().int().min(1).max(36).nullish().describe('Months between reviews.'), started_from: z.string().trim().max(300).nullish().describe('What it was started from.'), goals: z.array(Goal).max(30).default([]).describe('The goals to keep, as edited.'), no_need: z.array(z.string().max(60)).max(9).default([]).describe('Areas where the assessment found no need.'), later: z.array(z.string().max(60)).max(20).default([]).describe('Areas with a need that the member leaves for later. They stay on the plan without a goal.') }),
  run: async (ctx, i) => {
    const episode = await getRecord(ctx, 'episode', i.episode_id); let plan: Row;
    // "No need" is a finding. The assistant may pass on only what the signed assessment found; a person marks the rest on the plan.
    if (assistantScope() && i.no_need.length) {
      const a = await signedAssessment(ctx, episode, i.assessment_id); const found = new Set(a ? proposed(a, await screeningFindings(ctx, String(episode.member_id))).no_need.map((n) => n.domain) : []); const made = i.no_need.filter((d) => !found.has(d));
      if (made.length) throw badRequest(`The signed assessment doesn’t rule out needs in: ${made.map((d) => areaName.get(d) ?? d).join(', ')}. Leave these areas open.`);
    }
    // An area with an answer that shows a need is left open, whoever sends it as "no need": the page then asks for a goal or a reason.
    const kept = new Set([...i.goals.map((g) => planArea(g.domain)), ...(i.care_plan_id ? (await goalDomainsOf(i.care_plan_id)).map(planArea) : [])]); const open = new Set(i.no_need.length ? (await againstNoNeed(ctx, episode.id, i.goals.map((g) => g.domain))).filter((a) => a.findings.length).map((a) => a.domain) : []);
    if (i.care_plan_id) { plan = await getRecord(ctx, 'care_plan', i.care_plan_id); if (plan.episode_id !== i.episode_id) throw notFound('Care plan'); if (!['draft', 'returned'].includes(String(plan.status))) throw conflict('This care plan is no longer a draft. Start a new version to change it.'); }
    else plan = (await createCarePlan(ctx, { episodeId: i.episode_id, assessmentId: i.assessment_id ?? null, ...(i.start_date ? { startDate: i.start_date } : {}), ...(i.review_cycle_months ? { reviewCycleMonths: i.review_cycle_months } : {}) })).plan as Row;
    await addGoals(ctx, String(plan.id), String(episode.member_id), i.goals, (episode.care_manager_id as string | null) ?? null);
    const covered = new Set((await query<{ domain: string }>(`select distinct domain from o_care_plan_goal where care_plan_id = $1 and deleted_at is null`, [plan.id])).map((g) => g.domain)); const domains = { ...((plan.domains ?? {}) as Row) }; for (const d of i.no_need) if (areaName.has(d) && !covered.has(d) && !kept.has(d) && !open.has(d)) domains[d] = 'no_need'; for (const d of i.later.map((x) => planArea(x))) if (areaName.has(d) && !covered.has(d) && domains[d] !== 'no_need') domains[d] = NOT_NOW; for (const d of covered) delete domains[d];
    // What the member said in the assessment stands in the plan too, also when it starts from a template. Words already in the plan stay.
    const said = i.assessment_id ? await signedAssessment(ctx, episode, i.assessment_id) : null; const carried = (field: string, key: string) => (!plan[field] && said?.mayRead && typeof said.answers[key] === 'string' && String(said.answers[key]).trim() ? { [field]: String(said.answers[key]).trim() } : {});
    await sysUpdate(ctx, 'care_plan', String(plan.id), { domains, ...carried('strengths', 'strengths'), ...carried('barriers', 'barriers'), ...carried('culture', 'culture'), ...carried('member_words', 'member_goals'), ...(i.started_from ? { started_from: [plan.started_from, i.started_from].filter(Boolean).join('; ').slice(0, 300) } : {}) });
    return { care_plan_id: String(plan.id), plan: await getCarePlan(ctx, String(plan.id)) };
  },
});

// ---------- Templates: add, change, publish, review, retire ----------

const mayEdit = (ctx: Ctx) => { if (!ctx.can('care_plan_template.edit')) throw forbidden('Your role does not allow you to change care plan templates.'); };
defineAction({
  name: 'save_care_plan_template', title: 'Save a care plan template', effect: 'change', permission: ['care_plan_template.edit'], description: 'Saves a whole-plan template as a draft. Changing a published template makes the next version as a draft and leaves the published one in use until the new one is published.',
  input: z.object({ id: z.uuid().nullish().describe('The template that is changed.'), name: words(160).describe('Name.'), program_type: z.string().max(40).nullish().describe('Program.'), population: z.string().max(60).nullish().describe('ECM population of focus.'), condition: z.string().trim().max(160).nullish().describe('Condition.'), summary: z.string().trim().max(300).nullish().describe('One line.'), source: z.string().trim().max(400).nullish().describe('Where the content comes from.'), change_note: z.string().trim().max(400).nullish().describe('What changed.'), goals: z.array(Goal).min(1, 'Add at least one goal.').max(40).describe('Goals with their objectives and actions.') }),
  run: async (ctx, i) => {
    mayEdit(ctx); const { id, ...v } = i; const have = new Set(v.goals.map((g) => g.domain)); const values: Row = { ...v, consider: isEcmType(i.program_type) ? carePlanDomains.filter(([d]) => !have.has(d)).map(([d]) => d) : [] };
    if (!id) return { id: String((await sysCreate(ctx, 'care_plan_set', { ...values, version: 1, status: 'draft', lineage_id: randomUUID() })).id) };
    const t = await getRecord(ctx, 'care_plan_set', id); if (t.status === 'draft') { await sysUpdate(ctx, 'care_plan_set', id, { ...values, reviewed_by_name: null, reviewed_on: null }); return { id }; }
    const [open] = await query<{ id: string }>(`select id from o_care_plan_set where agency_id = $1 and lineage_id = $2 and status = 'draft' and deleted_at is null`, [ctx.agency.id, t.lineage_id]); if (open) throw conflict('A draft of the next version is already open. Change that one.');
    const [top] = await query<{ n: number }>(`select max(version)::int as n from o_care_plan_set where agency_id = $1 and lineage_id = $2`, [ctx.agency.id, t.lineage_id]); return { id: String((await sysCreate(ctx, 'care_plan_set', { ...values, version: (top?.n ?? 1) + 1, status: 'draft', lineage_id: t.lineage_id, library_key: t.library_key ?? null })).id) };
  },
});
defineAction({
  name: 'set_care_plan_template_status', title: 'Publish, review or retire a care plan template', effect: 'change', permission: ['care_plan_template.edit'], description: 'Publishes a template, which retires its earlier version; records that a clinician reviewed it; or retires it. Plans started with it do not change.',
  input: z.object({ id: z.uuid().describe('The template.'), step: z.enum(['publish', 'review', 'retire']).describe('What to do.') }),
  run: async (ctx, i) => {
    mayEdit(ctx); const t = await getRecord(ctx, 'care_plan_set', i.id); const today = todayOf(ctx);
    if (i.step === 'review') { if (!ctx.can('notes.cosign')) throw forbidden('A supervisor or clinician who approves care plans reviews a template.'); if (t.status === 'retired') throw badRequest('This template is retired.'); await sysUpdate(ctx, 'care_plan_set', i.id, { reviewed_by_name: ctx.user.name, reviewed_on: today }); }
    else if (i.step === 'retire') { if (t.status === 'retired') throw badRequest('This template is already retired.'); await sysUpdate(ctx, 'care_plan_set', i.id, { status: 'retired', retired_on: today }); }
    else { if (t.status !== 'draft') throw badRequest('Only drafts can be published.'); for (const old of await query<{ id: string }>(`select id from o_care_plan_set where agency_id = $1 and lineage_id = $2 and status = 'active' and deleted_at is null`, [ctx.agency.id, t.lineage_id])) await sysUpdate(ctx, 'care_plan_set', old.id, { status: 'retired', retired_on: today }); await sysUpdate(ctx, 'care_plan_set', i.id, { status: 'active', published_on: today }); }
    return { ok: true };
  },
});

// ---------- The starter content ----------

const EDITION = 1;
/** Gives every agency the starter goals and plan templates once. What an agency changed or retired is never touched or brought back. */
export async function ensurePlanLibrary(agencyId?: string): Promise<number> {
  const agencies = await query<{ id: string }>(`select id from agency where coalesce((settings->>'planLibraryEdition')::int, 0) < $1 ${agencyId ? 'and id = $2' : ''}`, agencyId ? [EDITION, agencyId] : [EDITION]);
  for (const a of agencies) await inAgency(a.id, async () => {
    const ctx = await systemCtx(a.id); const have = new Set((await query<{ k: string }>(`select library_key as k from o_care_plan_template where agency_id = $1 and library_key is not null union all select library_key from o_care_plan_set where agency_id = $1 and library_key is not null`, [a.id])).map((x) => x.k));
    // The first starter goals (before editions) spoke in the member's voice. They go, unless somebody changed them.
    await query(`update o_care_plan_template set status = 'inactive' where agency_id = $1 and library_key is null and updated_at = created_at and title = any($2::text[])`, [a.id, ['Connect with a primary care provider', 'Stable housing', 'Take medications as prescribed', 'Connect with mental health services', 'Enough food at home', 'Reliable transportation to care']]);
    for (const { key, ...g } of LIBRARY_GOALS) if (!have.has(key)) await sysCreate(ctx, 'care_plan_template', { ...g, kind: 'goal', status: 'active', library_key: key });
    for (const p of LIBRARY_PLANS) if (!have.has(`plan:${p.key}`)) await sysCreate(ctx, 'care_plan_set', { name: p.name, version: 1, status: 'active', lineage_id: randomUUID(), program_type: p.program, population: p.population, condition: p.condition, summary: p.summary, source: p.source, consider: p.consider, library_key: `plan:${p.key}`, published_on: todayOf(ctx), goals: p.goals.map((k) => { const { key: _k, source: _s, ...g } = LIBRARY_GOALS.find((x) => x.key === k)!; return g; }) });
    await query(`update agency set settings = coalesce(settings, '{}'::jsonb) || jsonb_build_object('planLibraryEdition', $2::int) where id = $1`, [a.id, EDITION]);
  });
  return agencies.length;
}
