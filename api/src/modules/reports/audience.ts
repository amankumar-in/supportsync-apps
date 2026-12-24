// Who a report is made for, and with whose eyes it is run.
//   internal   Each reader sees the records their role shows them, and numbers of just those.
//   totals     Agency totals for readers who may not open the records behind them (leadership, community relations). They get the whole agency's numbers with
//              small ones not shown; a reader who sees all of the records anyway gets the full report.
//   outside    Totals for somebody outside the agency. Small numbers are never shown and a second person approves each copy that leaves.
// Precedent: "run as" of the leading report builders, with the state's de-identification rule (suppress.ts) in place of the runner's full view.
import type { Ctx } from '../../lib/context.js';
import { badRequest } from '../../lib/errors.js';
import type { ResolvedObject } from '../../platform/engine.js';
import { formulaRefs, parseFormula } from './formula.js';
import type { ReportDefinition, ReportFilter } from './types.js';
import { mayRead } from './sources.js';

export const AUDIENCES = ['internal', 'totals', 'outside'] as const;
export type Audience = (typeof AUDIENCES)[number];

const formulaFields = (formula: string | undefined): string[] => (formula ? [...formulaRefs(parseFormula(formula))] : []);

/** The record types a report reads: its own, the ones it follows links to and its related records. */
export function objectsRead(def: ReportDefinition, objects: Map<string, ResolvedObject>): Set<string> {
  const out = new Set<string>([def.object]);
  const follow = (start: string, ref: string | undefined) => {
    let object = objects.get(start); const parts = (ref ?? '').split('.');
    for (const key of parts.slice(0, -1)) { const next = object?.fieldMap.get(key)?.ref; if (!next) return; out.add(next); object = objects.get(next); }
    // A group or a column that is a linked record shows that record's name.
    const last = object?.fieldMap.get(parts.at(-1)!)?.ref; if (last) out.add(last);
  };
  const filters = (list: ReportFilter[] | undefined, start = def.object) => (list ?? []).forEach((f) => follow(start, f.field));
  [...(def.columns ?? []), ...(def.rows ?? []), ...(def.cols ?? [])].forEach((x) => follow(def.object, x.field));
  filters(def.filters);
  for (const m of def.measures ?? []) { follow(def.object, m.field); filters(m.filters); }
  for (const c of def.calcs ?? []) formulaFields(c.formula).forEach((ref) => follow(def.object, ref));
  for (const b of def.buckets ?? []) follow(def.object, b.source);
  for (const b of def.blocks ?? []) { out.add(b.object); follow(b.object, b.row.field); filters(b.filters, b.object); }
  for (const p of def.prompts ?? []) follow(def.object, p.field);
  for (const r of def.related ?? []) { out.add(r.object); follow(r.object, r.field); filters(r.filters, r.object); }
  return out;
}

/** Whether this person may open every record behind the report. */
export function seesAll(ctx: Ctx, def: ReportDefinition, objects: Map<string, ResolvedObject>): boolean {
  return ctx.role.record_access === 'all' && [...objectsRead(def, objects)].every((key) => mayRead(ctx, key));
}

/** What a report cannot hold when its readers may not see the records. The rest (names, days of birth) is refused where the groups are built. */
export function totalsProblem(def: ReportDefinition, objects: Map<string, ResolvedObject>): string | null {
  const mine = (list: ReportFilter[] | undefined) => (list ?? []).some((f) => [f.value].flat().includes('me'));
  if (mine(def.filters) || (def.measures ?? []).some((m) => mine(m.filters)) || (def.related ?? []).some((r) => mine(r.filters))) return 'A report of agency totals cannot be limited to “me”.';
  if (def.blocks?.length) return 'A report with several kinds of records side by side is only for people who may open the records.';
  if (!(def.rows ?? []).length && !(def.cols ?? []).length) return 'Group the report first, so that it shows totals and not individual records.';
  const closed = [...objectsRead(def, objects)].map((key) => objects.get(key)?.base).find((o) => o?.ownAccessRule);
  return closed ? `${closed.plural} are open only to the people named on them, so they can’t be in a report of agency totals.` : null;
}
export function assertTotals(def: ReportDefinition, objects: Map<string, ResolvedObject>): void { const problem = totalsProblem(def, objects); if (problem) throw badRequest(problem); }

/**
 * Reads the whole agency as nobody in particular, so that a report has the same numbers whoever opens it. Records marked as restricted and private rosters stay
 * out. Only ever used with small numbers left out and without the records themselves.
 */
export const totalsCtx = (ctx: Ctx): Ctx => ({
  ...ctx, user: { id: '', name: 'Agency totals', email: '' }, membership: { ...ctx.membership, id: '', team_id: null }, role: { ...ctx.role, record_access: 'all' }, permissions: new Set(),
  can: (permission) => permission.endsWith('.view') && !ctx.withheld?.has(permission),
});
