// Charts for a report result, drawn by the shared chart (ui/Chart.tsx). A bar, point or slice opens its records.
import { NoData } from './NoData';
import { useMemo } from 'react';
import { Chart, type ChartKind } from '../../ui/Chart';
import type { ChartType, GridColumn, GridRow, ReportResult } from './api';
import { formatCompact, formatMeasure, isHidden } from './format';

export interface DrillTarget { rows: Array<string | null>; cols: Array<string | null>; measure?: string; label: string }
interface Point { x: string; y: number; series: string; row: GridRow; column: GridColumn | null; measure: string; y2?: number }

/** Turns the grid of a result into chart points. Hidden (suppressed) and empty cells are left out. */
export function chartPoints(result: ReportResult, type: ChartType, measureId?: string, measure2Id?: string): { points: Point[]; series: string[]; measureIndex: number } {
  const first = Math.max(0, result.measures.findIndex((m) => m.id === measureId));
  const rows = result.rows.filter((r) => !r.total && r.level === 1);
  const points: Point[] = [];
  const leafColumns = result.columns.filter((c) => !c.total);
  const totalColumn = result.columns.find((c) => c.id === 'total') ?? null;
  const number = (row: GridRow, column: string, index: number) => { const cell = row.cells[column]; const v = cell && !isHidden(cell, index) ? cell.v[index] : null; return typeof v === 'number' ? v : null; };
  if (type === 'scatter') {
    const second = Math.max(0, result.measures.findIndex((m) => m.id === measure2Id));
    for (const row of rows) {
      const [x, y] = [number(row, 'total', first), number(row, 'total', second === first ? Math.min(1, result.measures.length - 1) : second)];
      if (x !== null && y !== null) points.push({ x: row.labels[0]!, y, y2: x, series: row.labels[0]!, row, column: null, measure: result.measures[first]!.id });
    }
  } else if (type === 'combo') {
    // Columns for the first figure, a line for the second.
    const second = result.measures.findIndex((m) => m.id === measure2Id); const line = second >= 0 && second !== first ? second : result.measures.findIndex((_, i) => i !== first);
    for (const row of rows) for (const index of [first, line].filter((i) => i >= 0)) { const y = number(row, 'total', index); if (y !== null) points.push({ x: row.labels[0]!, y, series: result.measures[index]!.label, row, column: null, measure: result.measures[index]!.id }); }
  } else if (leafColumns.length && type !== 'pie' && type !== 'donut' && type !== 'funnel') {
    for (const row of rows) for (const column of leafColumns) {
      const y = number(row, column.id, first);
      if (y !== null) points.push({ x: row.labels[0]!, y, series: column.labels.join(' › '), row, column, measure: result.measures[first]!.id });
    }
  } else {
    // No column groups: one series per measure of the same kind, unless one measure was chosen.
    const sameKind = measureId || ['pie', 'donut', 'funnel'].includes(type) ? [first] : result.measures.map((m, i) => (m.format === result.measures[first]!.format ? i : -1)).filter((i) => i >= 0).slice(0, 6);
    for (const row of rows) for (const index of sameKind) {
      const y = number(row, totalColumn?.id ?? 'total', index);
      if (y !== null) points.push({ x: row.labels[0]!, y, series: result.measures[index]!.label, row, column: null, measure: result.measures[index]!.id });
    }
  }
  return { points, series: [...new Set(points.map((p) => p.series))], measureIndex: first };
}

export default function ReportChart({ result, type: asked, measure, measure2, height, showLabels, onDrill }: { result: ReportResult; type: ChartType; measure?: string; measure2?: string; height: number; showLabels?: boolean; onDrill?: (target: DrillTarget) => void }) {
  const { points, series, measureIndex } = useMemo(() => chartPoints(result, asked, measure, measure2), [result, asked, measure, measure2]);
  if (!points.length) return <NoData result={result} />;
  const meta = result.measures[measureIndex];
  // A line through two points draws a slope that is not there: with fewer than three periods it becomes columns.
  const periods = new Set(points.map((p) => p.x)).size;
  const columned: ChartType = (asked === 'line' || asked === 'area') && periods < 3 ? 'column' : asked;
  // Category names too long to sit under a column are not turned sideways: the chart lays its bars horizontally.
  const longest = points.reduce((m, p) => Math.max(m, p.x.length), 0);
  const type = (longest > 12 && (columned === 'column' || columned === 'stacked_column') ? (columned === 'column' ? 'bar' : 'stacked_bar') : columned) as ChartKind;
  // Values are written on the bars when there are few enough to read; otherwise the tooltip and the table carry them.
  const few = ['pie', 'donut'].includes(type) || (['bar', 'column', 'stacked_bar', 'stacked_column', 'combo'].includes(type) && periods <= 12 && (series.length === 1 || type === 'combo' || type.startsWith('stacked')));
  const lineAt = type === 'combo' ? result.measures.find((m) => m.label === series.find((s) => s !== meta?.label)) : undefined; const other = lineAt && lineAt.format !== meta?.format;
  const second = result.measures[Math.max(0, result.measures.findIndex((m) => m.id === measure2))];
  return (
    <Chart
      kind={type} height={height} labels={showLabels ?? few} points={points.map((p) => ({ x: p.x, y: p.y, series: p.series, across: p.y2 }))}
      order={result.rows.filter((r) => !r.total && r.level === 1).map((r) => r.labels[0]!)}
      whole={(meta?.decimals ?? 0) === 0 && meta?.format !== 'currency' && meta?.format !== 'percent' && points.every((p) => Number.isInteger(p.y))}
      words={(value) => formatMeasure(value, type === 'scatter' ? second : meta)} short={(value) => formatCompact(value, meta?.format)} acrossWords={(value) => formatMeasure(value, meta)} axes={[meta?.label ?? '', second?.label ?? '']}
      line={lineAt ? { series: lineAt.label, ...(other ? { words: (v: number) => formatMeasure(v, lineAt), short: (v: number) => formatCompact(v, lineAt.format) } : {}) } : undefined}
      onPick={onDrill && !result.suppressed ? (index) => { const p = points[index]!; onDrill({ rows: p.row.keys, cols: p.column?.keys ?? [], measure: p.measure, label: [p.x, p.column ? p.series : null].filter(Boolean).join(', ') }); } : undefined}
    />
  );
}
