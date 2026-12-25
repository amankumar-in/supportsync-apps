// What an agency may not do to a workflow: leave out a step that the law requires, make it easier to finish, give a legal deadline more
// time, or turn a length that nobody confirmed into a deadline (PROG-025). It may add steps, tasks and stricter rules. Each refusal says why.
// Stored versions come back with their keys in another order than the template: parts are compared by what they say.
import { sameState } from '../../platform/setup-history.js';
import type { ClockDef, ClockUnit, ConditionGroup, StepDef, WorkflowBody } from './types.js';
import { lengthWords } from './words.js';

export interface Refusal { /** The same fault has the same id, so that an old fault does not stop an unrelated change. */ id: string; text: string }

const byLaw = (s: StepDef) => s.source.labels.includes('LAW') && s.source.confirmed && !s.informational;
const cited = (s: StepDef) => { const c = s.source.citations.find((x) => x.label === 'LAW')?.text.trim(); return c ? ` Source: ${c.length > 220 ? `${c.slice(0, 217).trimEnd()}…` : c}` : ''; };

/** The fewest and the most calendar days a length can take, so that lengths in different units can be compared without guessing. */
function span(amount: number, unit: ClockUnit): [number, number] | null {
  switch (unit) {
    case 'hours': return [amount / 24, amount / 24];
    case 'calendar_days': return [amount, amount];
    case 'weeks': return [amount * 7, amount * 7];
    case 'months': return [amount * 28, amount * 31];
    // Weekends always count; holidays can only make it longer.
    case 'business_days': case 'working_days': return [amount + 2 * Math.floor(amount / 5), amount + 2 * Math.ceil(amount / 5) + Math.ceil(amount / 10)];
    default: return null;
  }
}
/** Whether the new length gives more room than the one the law gives. After a date: later. Before a date: closer to it. */
function relaxed(was: ClockDef, is: ClockDef): boolean {
  if (was.amount === null) return false;
  if (is.amount === null) return true;
  if (was.unit === is.unit) return was.direction === 'after' ? is.amount > was.amount : is.amount < was.amount;
  const [a, b] = [span(was.amount, was.unit), span(is.amount, is.unit)];
  return !a || !b || (was.direction === 'after' ? b[1] > a[0] : b[0] < a[1]);
}

/** Whether a step can be finished with less proof: by hand or by the clock instead of from the record, or with a condition taken out. */
function easier(law: StepDef, step: StepDef): boolean {
  const [was, is] = [law.completion, step.completion];
  if (was.mode === 'auto') return false;
  if (was.mode === 'manual') return is.mode === 'auto' || is.mode === 'timer';
  if (is.mode !== was.mode || (is.allowManual && !was.allowManual) || is.form !== was.form || (is.proof && !sameState(was.proof, is.proof))) return true;
  if (was.event && (is.event?.object !== was.event.object || is.event.on !== was.event.on || is.event.link !== was.event.link)) return true;
  return looser(was.field, is.field) || looser(was.event?.conditions, is.event?.conditions);
}
function looser(was: ConditionGroup | undefined, is: ConditionGroup | undefined): boolean {
  if (!was?.conditions.length || sameState(was, is)) return false;
  if (!is || (was.match === 'any' && was.conditions.length > 1) || (is.match === 'any' && is.conditions.length > 1)) return true;
  return was.conditions.some((c) => !is.conditions.some((kept) => sameState(c, kept)));
}

function reached(body: WorkflowBody): Set<string> {
  const steps = new Map(body.steps.map((s) => [s.key, s])); const seen = new Set<string>();
  const todo = [...body.phases.flatMap((p) => p.entry), ...body.start.flatMap((r) => (r.step ? [r.step] : []))];
  while (todo.length) { const key = todo.pop()!; if (seen.has(key) || !steps.has(key)) continue; seen.add(key); for (const b of steps.get(key)!.next) if (b.kind !== 'reference') todo.push(b.to); }
  return seen;
}

/** @param standard what the workflow is measured against: the template it came from, or its published version. @param known confirmed deadlines of the library. */
export function refusals(body: WorkflowBody, standard: WorkflowBody | null, known: ClockDef[] = []): Refusal[] {
  const out: Refusal[] = []; const steps = new Map(body.steps.map((s) => [s.key, s])); const clocks = new Map(body.clocks.map((c) => [c.key, c]));
  if (standard) {
    const oldClocks = new Map(standard.clocks.map((c) => [c.key, c]));
    const [before, after] = [reached(standard), reached(body)];
    for (const law of standard.steps.filter(byLaw)) {
      const say = (id: string, why: string) => out.push({ id: `${law.key}:${id}`, text: `${why}${cited(law)}` }); const step = steps.get(law.key); const name = `“${law.title}”`;
      if (!step) { say('removed', `${name} is required by law, so it cannot be removed.`); continue; }
      if (!step.source.labels.includes('LAW') || !step.source.confirmed) say('source', `${name} is required by law. Its source cannot be changed.`);
      if (step.informational) say('informational', `${name} is required by law, so it cannot be shown for information only.`);
      if (step.routine && !law.routine) say('routine', `${name} is required by law, so it must be completed and can’t become an ongoing step.`);
      if (before.has(law.key) && !after.has(law.key)) say('unreachable', `${name} is required by law, so a step has to lead to it.`);
      if (easier(law, step)) say('completion', `${name} is required by law, so it has to be proven the same way as before, or more strictly.`);
      const kept = new Map((step.evidence ?? []).map((e) => [e.key, e]));
      for (const e of law.evidence ?? []) if (e.required && !kept.get(e.key)?.required) say(`evidence:${e.key}`, `${name} is required by law. “${e.label}” stays required to finish it.`);
      if (law.source.humanSignature && !step.source.humanSignature) say('signature', `${name} is signed by a person. That cannot be turned off.`);
      const clock = law.deadline?.clock ? oldClocks.get(law.deadline.clock) : undefined;
      if (clock?.label === 'LAW' && clock.confirmed && step.deadline?.clock !== clock.key) say('deadline', `${name} keeps the deadline “${clock.name}”, which the law sets. For a shorter time, make that deadline shorter.`);
    }
    for (const law of standard.clocks.filter((c) => (c.label === 'LAW' || c.label === 'PLAN') && c.confirmed)) {
      const clock = clocks.get(law.key); const name = `“${law.name}”`; const by = law.label === 'PLAN' ? 'the health plan' : 'law'; const say = (id: string, why: string) => out.push({ id: `clock:${law.key}:${id}`, text: `${why}${law.text ? ` Source: ${law.text}` : ''}` });
      if (!clock) { say('removed', `The deadline ${name} is set by ${by}, so it cannot be removed.`); continue; }
      if (clock.label !== law.label || !clock.confirmed) say('source', `The deadline ${name} is set by ${by}. Its source cannot be changed, and it stays a deadline.`);
      if (clock.direction !== law.direction || !sameState(clock.anchor, law.anchor)) say('anchor', `The deadline ${name} is set by ${by}, so it keeps counting from the same date.`);
      else if (relaxed(law, clock)) say('longer', `The deadline ${name} is set by ${by}: ${lengthWords(law.amount!, law.unit)}. It can be stricter but not ${law.direction === 'after' ? 'longer' : 'closer to the date'}.`);
      if ((clock.roll ?? 'none') === 'next_business_day' && (law.roll ?? 'none') !== 'next_business_day') say('roll', `The deadline ${name} is set by ${by}, so it cannot move to the next business day.`);
    }
  }
  const confirmedBefore = (clock: ClockDef) => [...(standard?.clocks ?? []), ...known].some((c) => c.key === clock.key && c.confirmed && c.label === clock.label);
  for (const clock of body.clocks) {
    const open = standard?.clocks.find((c) => c.key === clock.key && !c.confirmed && c.label !== 'AGENCY');
    if (clock.confirmed && (clock.label !== 'AGENCY' || open) && !confirmedBefore(clock) && !clock.confirmationNote?.trim())
      out.push({ id: `clock:${clock.key}:unconfirmed`, text: `The length of “${clock.name}” is not confirmed, so it cannot be a deadline yet. Write where it was confirmed, such as a contract section or an email from the plan.` });
    // A confirmation of somebody else's rule names the edition that was read and the day (TASK-134).
    else if (clock.confirmed && clock.label !== 'AGENCY' && !confirmedBefore(clock) && (!clock.edition?.trim() || !clock.confirmedOn))
      out.push({ id: `clock:${clock.key}:undated`, text: `“${clock.name}” needs the edition of its source and the day it was confirmed.` });
  }
  for (const step of body.steps) {
    const d = step.deadline; if (!d || d.clock || d.amount === undefined) continue;
    const was = standard?.steps.find((s) => s.key === step.key)?.deadline; const open = was && !was.clock && was.amount !== undefined && (was.confirmed === false || was.label === 'TV') && was.amount === d.amount;
    if ((d.label === 'TV' && d.confirmed) || (open && d.confirmed !== false && d.label !== 'TV'))
      out.push({ id: `${step.key}:unconfirmed`, text: `The deadline of “${step.title}” is not confirmed, so it stays a reminder. To make it a deadline, add it under Deadlines and write where it was confirmed.` });
  }
  return out;
}
