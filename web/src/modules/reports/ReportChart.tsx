// Charts for a report result. Loaded on demand (the chart library is large), colored from the
// Ant Design theme so light and dark both work, and clickable: a bar or slice drills to its records.
import { Area, Bar, Column, Funnel, Line, Pie, Scatter } from '@ant-design/plots';
import { theme } from 'antd';
import { useMemo } from 'react';
import type { ChartType, GridColumn, GridRow, ReportResult } from './api';
import { formatCompact, formatMeasure } from './format';

export interface DrillTarget { rows: Array<string | null>; cols: Array<string | null>; measure?: string; label: string }
interface Point { x: string; y: number; series: string; row: GridRow; column: GridColumn | null; measure: string; y2?: number }

function usePalette() {
  const { token } = theme.useToken();
  return useMemo(() => ({
    colors: [token.colorPrimary, token.cyan6, token.gold6, token.purple6, token.green6, token.volcano6, token.geekblue6, token.magenta6, token.lime7, token.orange6, token.blue4, token.cyan4],
    text: token.colorTextSecondary, grid: token.colorBorderSecondary, bg: token.colorBgContainer, font: token.fontFamily,
    dark: token.colorBgBase.toLowerCase() === '#000' || token.colorBgBase.toLowerCase() === '#000000' || parseInt(token.colorBgContainer.replace('#', '').slice(0, 2), 16) < 80,
  }), [token]);
}

/** Turns the grid of a result into chart points. Hidden (suppressed) and empty cells are left out. */
export function chartPoints(result: ReportResult, type: ChartType, measureId?: string, measure2Id?: string): { points: Point[]; series: string[]; measureIndex: number } {
  const first = Math.max(0, result.measures.findIndex((m) => m.id === measureId));
  const rows = result.rows.filter((r) => !r.total && r.level === 1);
  const points: Point[] = [];
  const leafColumns = result.columns.filter((c) => !c.total);
  const totalColumn = result.columns.find((c) => c.id === 'total') ?? null;
  const number = (row: GridRow, column: string, index: number) => { const cell = row.cells[column]; const v = cell && !cell.s ? cell.v[index] : null; return typeof v === 'number' ? v : null; };
  if (type === 'scatter') {
    const second = Math.max(0, result.measures.findIndex((m) => m.id === measure2Id));
    for (const row of rows) {
      const [x, y] = [number(row, 'total', first), number(row, 'total', second === first ? Math.min(1, result.measures.length - 1) : second)];
      if (x !== null && y !== null) points.push({ x: row.labels[0]!, y, y2: x, series: row.labels[0]!, row, column: null, measure: result.measures[first]!.id });
    }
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

export default function ReportChart({ result, type, measure, measure2, height, showLabels, onDrill }: { result: ReportResult; type: ChartType; measure?: string; measure2?: string; height: number; showLabels?: boolean; onDrill?: (target: DrillTarget) => void }) {
  const palette = usePalette();
  const { points, series, measureIndex } = useMemo(() => chartPoints(result, type, measure, measure2), [result, type, measure, measure2]);
  const meta = result.measures[measureIndex];
  const many = series.length > 1;
  const data = useMemo(() => points.map((p, index) => ({ x: p.x, y: p.y, y2: p.y2, series: p.series, index })), [points]);

  const common = useMemo(() => {
    const fmt = (value: number) => formatMeasure(value, meta);
    const axisText = { labelFill: palette.text, labelFillOpacity: 1, titleFill: palette.text, lineStroke: palette.grid, tickStroke: palette.grid, gridStroke: palette.grid, gridStrokeOpacity: 1, labelFontFamily: palette.font };
    return {
      data,
      height,
      autoFit: true,
      theme: { type: palette.dark ? 'classicDark' : 'classic', view: { viewFill: 'transparent' } },
      animate: false as const,
      scale: { color: { range: palette.colors } },
      axis: {
        x: { ...axisText, title: false as const, labelAutoHide: true, labelAutoEllipsis: true },
        y: { ...axisText, title: false as const, labelFormatter: (value: number) => formatCompact(Number(value), meta?.format) },
      },
      legend: many || type === 'pie' || type === 'donut' ? { color: { position: 'bottom' as const, itemLabelFill: palette.text, itemLabelFillOpacity: 1, layout: { justifyContent: 'center' as const } } } : false as const,
      tooltip: { title: (d: { x: string }) => d.x, items: [(d: { y: number; series: string }) => ({ name: d.series, value: fmt(d.y) })] },
      label: showLabels ? { text: (d: { y: number }) => formatCompact(d.y, meta?.format), fill: palette.text, fillOpacity: 1, fontSize: 11 } : undefined,
      onReady: (ready: unknown) => {
        if (!onDrill || result.suppressed) return;
        const plot = ready as { chart?: { on: (event: string, handler: (event: { data?: { data?: { index?: number } } }) => void) => void } };
        plot.chart?.on('element:click', (event) => {
          const point = points[event.data?.data?.index ?? -1];
          if (point) onDrill({ rows: point.row.keys, cols: point.column?.keys ?? [], measure: point.measure, label: [point.x, point.column ? point.series : null].filter(Boolean).join(' · ') });
        });
      },
    };
  }, [data, height, palette, many, type, meta, showLabels, onDrill, points, result.suppressed]);

  // One series takes the theme's first palette color; several series take the palette in order.
  const color = many ? { colorField: 'series' } : {};
  const fill = many ? {} : { style: { fill: palette.colors[0] } };
  const stroke = many ? {} : { style: { stroke: palette.colors[0] } };
  switch (type) {
    case 'bar': return <Bar {...common} xField="x" yField="y" {...color} {...fill} group={many} />;
    case 'stacked_bar': return <Bar {...common} xField="x" yField="y" colorField="series" stack />;
    case 'column': return <Column {...common} xField="x" yField="y" {...color} {...fill} group={many} />;
    case 'stacked_column': return <Column {...common} xField="x" yField="y" colorField="series" stack />;
    case 'line': return <Line {...common} xField="x" yField="y" {...color} {...stroke} point={{ shapeField: 'circle', sizeField: 3 }} />;
    case 'area': return <Area {...common} xField="x" yField="y" {...color} {...fill} stack={many} />;
    case 'pie': case 'donut':
      return <Pie {...common} axis={undefined} angleField="y" colorField="x" innerRadius={type === 'donut' ? 0.6 : 0} label={showLabels === false ? undefined : { text: (d: { y: number }) => formatCompact(d.y, meta?.format), position: 'outside', fill: palette.text, fillOpacity: 1, fontSize: 11 }} tooltip={{ items: [(d: { x: string; y: number }) => ({ name: d.x, value: formatMeasure(d.y, meta) })] }} />;
    case 'funnel':
      return <Funnel {...common} axis={undefined} xField="x" yField="y" legend={false} label={[{ text: (d: { x: string; y: number }) => `${d.x}: ${formatMeasure(d.y, meta)}`, position: 'inside', fontSize: 12 }]} />;
    case 'scatter':
      return <Scatter {...common} xField="y2" yField="y" colorField="series" sizeField={6} axis={{ ...common.axis, x: { ...common.axis.x, labelFormatter: (value: number) => formatCompact(Number(value), meta?.format) } }} tooltip={{ title: (d: { x: string }) => d.x, items: [(d: { y: number; y2: number }) => ({ name: result.measures[measureIndex]?.label ?? '', value: formatMeasure(d.y2, meta) }), (d: { y: number }) => ({ name: 'Value', value: String(d.y) })] }} />;
    default: return null;
  }
}
