// Readiness level of one cell (one agency x one health plan x one program). Pure: no database, no clock.
// Ported from the research scorecard (readiness/scorecard.py). The level is the highest level whose requirements,
// and those of every lower level, are met. Anything unknown is "not yet researched", never "not required".
import { count } from '../../../lib/words.js';
import type { PlanEntry, ProgramEntry } from '../registry.js';
import { STATEWIDE_COMPONENTS } from '../registry.js';
import type { PlanResearch } from './defaults.js';

export const BUILD_NOTICE = 'This level measures build coverage. It is not production readiness, legal approval or a plan’s acceptance.';
export const NOT_RESEARCHED = 'not yet researched';
export const LEVEL_NAMES = ['Manual-assisted', 'Statewide prefill', 'Plan-mapped', 'Route-connected'] as const;
export const LEVEL_WORKS = [
  'Staff attach the plan’s own blank form, fill and sign it by hand and upload it. SupportSync tracks the steps, tasks and deadlines.',
  'Statewide forms and data fill in from verified facts.',
  'This plan’s own forms are mapped, tested and confirmed by a named person.',
  'Electronic sending and receipts for this agency, once go-live is approved and production is switched on.',
];

export type FactKey = 'contract' | 'route' | 'users';
export const FACT_LABEL: Record<FactKey, string> = { contract: 'Contract confirmed in writing', route: 'Approved way to send', users: 'Named portal users' };
export interface Fact { status: 'unknown' | 'confirmed'; documentRef: string | null; source?: 'operator' | 'questionnaire' | 'agency' | null; by?: string | null; at?: string | null; note?: string | null }
export type Facts = Record<FactKey, Fact>;
export const emptyFacts = (): Facts => ({ contract: { status: 'unknown', documentRef: null }, route: { status: 'unknown', documentRef: null }, users: { status: 'unknown', documentRef: null } });

/** A fact counts only when it is recorded as confirmed AND carries a document reference. "Yes" alone never counts. */
export const factConfirmed = (fact: Fact | undefined): boolean => !!fact && fact.status === 'confirmed' && !!fact.documentRef?.trim();

export interface LevelInput {
  plan: PlanEntry;
  program: ProgramEntry;
  /** Statewide components recorded as built. */
  builtComponents: string[];
  /** Form research for this plan and program. null = nothing recorded. */
  research: PlanResearch | null;
  agencyKind: string;
  facts: Facts;
}
export interface LevelStep { level: 1 | 2 | 3; name: string; met: boolean; missing: string[] }
export interface LevelResult {
  level: 0 | 1 | 2 | 3;
  name: string;
  steps: LevelStep[];
  /** Every missing step, lowest level first: "what moves this up". */
  whatMovesUp: Array<{ level: 1 | 2 | 3; text: string }>;
  /** Set when the cell can never pass a level as things stand, with the reason in plain words. */
  capped: string | null;
}

export function computeLevel(input: LevelInput): LevelResult {
  const { plan, program, research } = input;
  let capped: string | null = null;

  // Level 1: every statewide part the program needs is built.
  const one: string[] = [];
  if (!plan.formsCollected) {
    capped = `No forms have been collected for ${plan.shortName}, so it cannot be offered above level 0.`;
    one.push(capped);
  }
  if (program.statewide === null) one.push(`Statewide rules for ${program.name} are ${NOT_RESEARCHED}.`);
  else for (const key of program.statewide) if (!input.builtComponents.includes(key)) one.push(`Build the statewide part: ${STATEWIDE_COMPONENTS[key] ?? key}.`);

  // Level 2: research complete, no known form unmapped, every map confirmed by a named person.
  const two: string[] = [];
  if (!research || research.status === 'not_researched') two.push(`${plan.shortName} forms for ${program.name} are ${NOT_RESEARCHED}.`);
  else {
    if (research.status !== 'complete') two.push(`Finish the form research for ${plan.shortName} ${program.name} (known so far: ${research.forms.length ? `${research.forms.length} form${research.forms.length === 1 ? '' : 's'}` : 'none'}).`);
    const unmapped = research.forms.filter((f) => !f.mapped);
    if (unmapped.length) two.push(`Map and test ${unmapped.length === 1 ? `the form "${unmapped[0]!.title}"` : `${unmapped.length} known forms that are not mapped`}.`);
    const unconfirmed = research.forms.filter((f) => f.mapped && !f.confirmedBy?.trim());
    if (unconfirmed.length) two.push(`A named person must confirm the map of ${unconfirmed.length === 1 ? `"${unconfirmed[0]!.title}"` : `${count(unconfirmed.length, 'form')}`}.`);
  }

  // Level 3: a real agency, and three facts each confirmed in writing with a document reference. Never inferred.
  const three: string[] = [];
  if (input.agencyKind !== 'production') {
    const reason = `This is a ${input.agencyKind} agency with fictional records only. Only a production agency can reach level 3.`;
    three.push(reason);
    capped ??= reason;
  }
  for (const key of ['contract', 'route', 'users'] as FactKey[]) {
    const fact = input.facts[key];
    if (factConfirmed(fact)) continue;
    three.push(fact?.status === 'confirmed' ? `${FACT_LABEL[key]}: add the document reference of the written confirmation.` : `${FACT_LABEL[key]}: record the written confirmation with its document reference.`);
  }

  const steps: LevelStep[] = [
    { level: 1, name: LEVEL_NAMES[1], met: one.length === 0, missing: one },
    { level: 2, name: LEVEL_NAMES[2], met: two.length === 0, missing: two },
    { level: 3, name: LEVEL_NAMES[3], met: three.length === 0, missing: three },
  ];
  // Never skip: stop at the first level that is not met, whatever is true above it.
  let level: 0 | 1 | 2 | 3 = 0;
  for (const step of steps) { if (!step.met) break; level = step.level; }
  return { level, name: LEVEL_NAMES[level], steps, whatMovesUp: steps.flatMap((s) => s.missing.map((text) => ({ level: s.level, text }))), capped };
}

/** Plain reason for a level change, used in the cell history. */
export function levelChangeReason(from: number, to: number, result: LevelResult): string {
  if (to > from) return `The requirements for level ${to} are met.`;
  const lost = result.steps.find((s) => s.level === to + 1);
  return `A requirement for level ${to + 1} is no longer met: ${lost?.missing.join(' ') ?? 'see the cell'}`;
}

/** A cell is exactly one plan and one program. "ALL", "*" and blanks are refused before any lookup. */
export function cellRefusal(planId: string, program: string, plans: PlanEntry[], programs: ProgramEntry[]): string | null {
  const wild = (v: string) => !v?.trim() || ['ALL', '*', 'ANY'].includes(v.trim().toUpperCase());
  if (wild(planId) || wild(program)) return 'A cell is one agency, one health plan and one program. "All plans" or "all programs" is not a cell.';
  if (!plans.some((p) => p.id === planId)) return `"${planId}" is not a health plan in the plan list (P01 to P24).`;
  if (!programs.some((p) => p.key === program)) return `"${program}" is not a program in the program list.`;
  return null;
}
