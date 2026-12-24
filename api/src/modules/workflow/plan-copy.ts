// A workflow copied for another health plan keeps its structure and loses everything that belongs to the first plan (PROG-254): the length, source and confirmation of
// every deadline that is not the state's, the forms and answers read from the plan's documents, and the plan's name. What is cleared says so, so that nobody takes an
// empty place for a finished one. State law stays, because it holds for every plan.
import type { ClockDef, StepDef, WorkflowBody } from './types.js';

export const NOT_RESEARCHED = 'Not yet researched for this health plan.';
const ofPlan = (label: string | undefined) => label !== 'LAW';

function clearClock(c: ClockDef): ClockDef {
  const { confirmationNote: _n, confirmedOn: _o, ...rest } = c; if (!ofPlan(c.label)) return { ...rest, confirmed: false };
  const { sources: _s, edition: _e, warnDays: _w, leadTimes: _l, ...bare } = rest; return { ...bare, amount: null, label: 'TV', text: NOT_RESEARCHED, confirmed: false };
}
function clearStep(s: StepDef, lost: Set<string>): StepDef {
  const plan = s.source.labels.includes('PLAN') || s.source.citations.some((c) => c.label === 'PLAN'); const d = s.deadline;
  // A deadline written on the step itself has no place for “no length”: the step keeps none until the plan's own is added.
  const deadline = !d ? undefined : d.clock ? d : ofPlan(d.label) ? undefined : { ...d, confirmed: false }; if (d && !deadline) lost.add(s.key);
  const open = [...new Set([...(s.source.openItems ?? []).filter(() => !plan), ...(plan || (d && !deadline) ? [NOT_RESEARCHED] : [])])];
  const { guidance, deadline: _d, ...rest } = s;
  return { ...rest, ...(deadline ? { deadline } : {}), ...(guidance && !plan ? { guidance } : {}), description: plan ? NOT_RESEARCHED : s.description,
    source: { ...s.source, labels: s.source.labels.filter((l) => l !== 'PLAN').length ? s.source.labels.filter((l) => l !== 'PLAN') : ['TV'], confirmed: false, citations: s.source.citations.filter((c) => c.label !== 'PLAN'), sources: plan ? [] : s.source.sources, bestPractice: plan ? undefined : s.source.bestPractice, openItems: open.length ? open : undefined } };
}

/** `names`: how the first plan is called, longest first. */
export function forAnotherPlan(body: WorkflowBody, names: string[]): WorkflowBody {
  const lost = new Set<string>();
  const next: WorkflowBody = { ...body, clocks: body.clocks.map(clearClock), steps: body.steps.map((s) => clearStep(s, lost)), sources: body.sources && Object.fromEntries(Object.entries(body.sources).filter(([, v]) => !names.some((n) => v.publisher.includes(n) || v.title.includes(n)))), notes: [NOT_RESEARCHED] };
  delete next.meta;
  const words = names.filter((n) => n.trim().length > 2).sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')); if (!words.length) return next;
  const name = new RegExp(`(^|[^\\p{L}\\p{N}_])(?:${words.join('|')})(?![\\p{L}\\p{N}_])`, 'gu');
  // Only what people read: a key or a field path never holds a plan's name.
  const walk = (v: unknown): unknown => (typeof v === 'string' ? v.replace(name, (_m, before: string) => `${before}${before === '' ? 'The' : 'the'} health plan`) : Array.isArray(v) ? v.map(walk) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)])) : v);
  return walk(next) as WorkflowBody;
}
