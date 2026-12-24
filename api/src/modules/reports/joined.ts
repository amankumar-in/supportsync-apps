// A report that puts several kinds of records side by side: visits, notes and charges for each care manager. Each block is a report of its own, run with the
// reader's access, and the blocks meet in the group they share. Precedent: Salesforce joined reports.
import { badRequest } from '../../lib/errors.js';
import type { Ctx } from '../../lib/context.js';
import type { RunOptions } from './run.js';
import type { BlockSpec, GridCell, GridRow, ReportDefinition, ReportResult } from './types.js';

const SEP = '__';
/** The report behind one block. The first one is the report itself, without its blocks. */
export function blockDefinition(def: ReportDefinition, block: BlockSpec | null): ReportDefinition {
  const { blocks: _gone, ...own } = def; if (!block) return { ...own, rows: def.rows.slice(0, 1), cols: [], showDetails: false };
  return { ...own, object: block.object, rows: [block.row], cols: [], measures: block.measures, filters: block.filters ?? [], match: block.match, logic: undefined, calcs: [], buckets: [], related: [], columns: [], prompts: undefined, dashboardFields: undefined, detailSort: undefined, sort: undefined, limit: null, showDetails: false };
}
const zero = (result: ReportResult): GridCell => ({ v: result.measures.map((m) => (m.base || m.format === 'date' || m.format === 'text' ? null : 0)), n: 0 });

export async function joinBlocks(ctx: Ctx, def: ReportDefinition, options: RunOptions, run: (ctx: Ctx, def: ReportDefinition, options: RunOptions) => Promise<ReportResult>, mayRead: (object: string) => boolean): Promise<ReportResult> {
  if (def.rows.length !== 1) throw badRequest('Records side by side need exactly one row group, which they share.');
  if (options.suppress) throw badRequest('A report with records side by side is only for people who may open the records.');
  const blocks = def.blocks ?? [];
  // The records behind a figure are those of its block.
  if (options.drill?.measure?.includes(SEP)) {
    const [id, measure] = options.drill.measure.split(SEP) as [string, string]; const block = blocks.find((b) => b.id === id); if (!block) throw badRequest('This report has changed. Open it again.');
    return run(ctx, { ...blockDefinition(def, block), showDetails: true }, { ...options, dashboard: options.dashboard ? { ...options.dashboard, asks: undefined } : options.dashboard, extraFilters: undefined, drill: { rows: options.drill.rows, measure } });
  }
  if (options.drill || options.skipSummary) return run(ctx, { ...blockDefinition(def, null), showDetails: true }, options);
  const open = blocks.filter((b) => mayRead(b.object)); const plain = { ...options, details: false as const };
  const [lead, ...others] = await Promise.all([run(ctx, blockDefinition(def, null), plain), ...open.map((b) => run(ctx, blockDefinition(def, b), { ...plain, extraFilters: undefined, dashboard: options.dashboard ? { ...options.dashboard, asks: undefined } : options.dashboard }))]);
  if (lead!.missing) return lead!;
  const group = lead!.rowGroups[0]!; const all = [{ id: '', label: lead!.objectPlural, result: lead! }, ...others.map((result, i) => ({ id: open[i]!.id, label: open[i]!.label, result }))];
  for (const x of all.slice(1)) { const g = x.result.rowGroups[0]; if (g && (g.kind !== group.kind || g.grain !== group.grain)) throw badRequest(`“${x.label}” is grouped by ${g.label.toLowerCase()}, which does not match ${group.label.toLowerCase()}.`); }
  const rows = new Map<string, { row: GridRow; from: Map<number, GridCell> }>();
  all.forEach((x, i) => { for (const row of x.result.rows) { const at = rows.get(row.id) ?? { row, from: new Map() }; const cell = row.cells.total; if (cell) at.from.set(i, cell); rows.set(row.id, at); } });
  const merged = [...rows.values()].map(({ row, from }): GridRow => {
    const cells = all.map((x, i) => { const cell = from.get(i); return cell && (cell.n !== 0 || cell.s) ? cell : zero(x.result); }); const base = cells.some((c) => c.b);
    return { ...row, cells: { total: { v: cells.flatMap((c) => c.v), n: cells.reduce((n, c) => n + (c.n ?? 0), 0), ...(base ? { b: cells.flatMap((c) => c.b ?? c.v.map(() => null)) } : {}) } } };
  });
  const measures = all.flatMap((x) => x.result.measures.map((m) => ({ ...m, id: x.id ? `${x.id}${SEP}${m.id}` : m.id, block: x.label })));
  const by = def.sort && def.sort.by !== 'label' ? measures.findIndex((m) => m.id === def.sort!.by) : -1; const down = def.sort?.dir === 'desc' ? -1 : 1; const value = (r: GridRow) => { const v = r.cells.total?.v[by]; return typeof v === 'number' ? v : -Infinity; };
  const last = (r: GridRow) => (r.keys[0] === null ? 1 : 0);
  let lines = merged.filter((r) => !r.total).sort((a, b) => (by >= 0 ? (value(a) - value(b)) * down : 0) || last(a) - last(b) || (group.kind === 'date' ? String(a.keys[0]).localeCompare(String(b.keys[0])) : a.labels[0]!.localeCompare(b.labels[0]!, 'en', { numeric: true })) * (by >= 0 ? 1 : down));
  const groupCount = lines.length; if (def.limit) lines = lines.slice(0, def.limit); const total = merged.find((r) => r.total);
  return {
    ...lead!, measures, rows: [...lines, ...(total ? [total] : [])], groupCount, details: null, objectPlural: 'records', objectLabel: 'record', recordCount: all.reduce((n, x) => n + (x.result.recordCount ?? 0), 0),
    warnings: [...new Set([...all.flatMap((x) => x.result.warnings), ...blocks.filter((b) => !open.includes(b)).map((b) => `“${b.label}” is left out: your role cannot open these records.`)])],
    notApplied: [...new Set(all.flatMap((x) => x.result.notApplied))],
  };
}
