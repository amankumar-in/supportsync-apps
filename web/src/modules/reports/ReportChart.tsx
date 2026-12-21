// Charts for a report result. Loaded on demand (the chart library is large), colored from the
// Ant Design theme so light and dark both work, and clickable: a bar or slice drills to its records.
import { Area, Bar, Column, Funnel, Line, Pie, Scatter } from '@ant-design/plots';
import { Empty, theme } from 'antd';
import { useMemo } from 'react';
import type { ChartType, GridColumn, GridRow, ReportResult } from './api';
import { formatCompact, formatMeasure } from './format';

export interface DrillTarget { rows: Array<string | null>; cols: Array<string | null>; measure?: string; label: string }
interface Point { x: string; y: number; series: string; row: GridRow; column: GridColumn | null; measure: string; y2?: number }

const isDark = (hex: string) => parseInt(hex.replace('#', '').slice(0, 2), 16) < 80;

function usePalette() {
  const { token } = theme.useToken();
  return useMemo(() => ({
    // One series uses the agency's brand color. Several series use a categorical order checked for color-blind
    // separation (adjacent pairs) in light and dark, assigned in fixed order and never cycled; past eight, a report
    // should group into "Other". The earlier Ant Design hues failed that check (orange next to green).
    brand: token.colorPrimary,
    colors: isDark(token.colorBgContainer)
      ? ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263']
      : ['#257de0', '#f47230', '#00b894', '#f2a600', '#ee7fac', '#008a17', '#6a4ce2', '#ec4647'],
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

export default function ReportChart({ result, type: asked, measure, measure2, height, showLabels, onDrill }: { result: ReportResult; type: ChartType; measure?: string; measure2?: string; height: number; showLabels?: boolean; onDrill?: (target: DrillTarget) => void }) {
  const palette = usePalette();
  const { points, series, measureIndex } = useMemo(() => chartPoints(result, asked, measure, measure2), [result, asked, measure, measure2]);
  const meta = result.measures[measureIndex];
  const many = series.length > 1;
  // A line through two points draws a slope that is not there: with fewer than three periods it becomes columns.
  const periods = new Set(points.map((p) => p.x)).size;
  const columned: ChartType = (asked === 'line' || asked === 'area') && periods < 3 ? 'column' : asked;
  // Category names too long to sit under a column are not turned sideways: the chart lays its bars horizontally.
  const longest = points.reduce((m, p) => Math.max(m, p.x.length), 0);
  const type: ChartType = longest > 12 && (columned === 'column' || columned === 'stacked_column') ? (columned === 'column' ? 'bar' : 'stacked_bar') : columned;
  const bars = ['bar', 'column', 'stacked_bar', 'stacked_column'].includes(type);
  // Counts get whole-number ticks (no "1.5 members"), starting at zero.
  const maxY = points.reduce((m, p) => Math.max(m, p.y), 0);
  const whole = (meta?.decimals ?? 0) === 0 && meta?.format !== 'currency' && meta?.format !== 'percent' && points.every((p) => Number.isInteger(p.y));
  // Values are written on the bars when there are few enough to read; otherwise the tooltip and table carry them.
  const labelled = showLabels ?? (bars && !many && points.length <= 12);
  const data = useMemo(() => points.map((p, index) => ({ x: p.x, y: p.y, y2: p.y2, series: p.series, index })), [points]);

  const common = useMemo(() => {
    const fmt = (value: number) => formatMeasure(value, meta);
    const axisText = { labelFill: palette.text, labelFillOpacity: 1, titleFill: palette.text, lineStroke: palette.grid, tickStroke: palette.grid, gridStroke: palette.grid, gridStrokeOpacity: 1, labelFontFamily: palette.font };
    return {
      data,
      height,
      autoFit: true,
      ...(labelled && bars ? (type.endsWith('bar') ? { insetRight: 28 } : { insetTop: 20 }) : {}),
      theme: { type: palette.dark ? 'classicDark' : 'classic', view: { viewFill: 'transparent' } },
      animate: false as const,
      scale: { color: { range: palette.colors }, ...(bars || type === 'line' || type === 'area' ? { y: { nice: true, domainMin: 0, ...(whole && maxY <= 5 ? { tickCount: Math.max(1, Math.ceil(maxY)) } : {}) } } : {}) },
      axis: {
        x: { ...axisText, title: false as const, labelAutoHide: true, labelAutoEllipsis: true },
        y: { ...axisText, title: false as const, labelFormatter: (value: number) => (whole && !Number.isInteger(Number(value)) ? '' : formatCompact(Number(value), meta?.format)) },
      },
      legend: many || type.startsWith('stacked') || type === 'pie' || type === 'donut' ? { color: { position: 'bottom' as const, itemLabelFill: palette.text, itemLabelFillOpacity: 1, layout: { justifyContent: 'center' as const } } } : false as const,
      tooltip: { title: (d: { x: string }) => d.x, items: [(d: { y: number; series: string }) => ({ name: d.series, value: fmt(d.y) })] },
      label: labelled ? { text: (d: { y: number }) => formatCompact(d.y, meta?.format), fill: palette.text, fillOpacity: 1, fontSize: 11, ...(bars && (!type.startsWith('stacked') || !many) ? { ...(type.endsWith('bar') ? { position: 'right' as const, textAlign: 'start' as const, textBaseline: 'middle' as const, dx: 6 } : { position: 'top' as const, textAlign: 'center' as const, textBaseline: 'bottom' as const, dy: -4 }) } : {}) } : undefined,
      onReady: (ready: unknown) => {
        if (!onDrill || result.suppressed) return;
        const plot = ready as { chart?: { on: (event: string, handler: (event: { data?: { data?: { index?: number } } }) => void) => void } };
        plot.chart?.on('element:click', (event) => {
          const point = points[event.data?.data?.index ?? -1];
          if (point) onDrill({ rows: point.row.keys, cols: point.column?.keys ?? [], measure: point.measure, label: [point.x, point.column ? point.series : null].filter(Boolean).join(' · ') });
        });
      },
    };
  }, [data, height, palette, many, type, meta, labelled, bars, whole, maxY, onDrill, points, result.suppressed]);

  if (!points.length) return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Nothing to show for these filters." />;

  // One series takes the theme's first palette color; several series take the palette in order.
  const color = many ? { colorField: 'series' } : {};
  // Thin bars with a rounded data end and a 2px gap between neighbours.
  const shape = { maxWidth: 40, radiusTopLeft: 4, radiusTopRight: 4, inset: 1 };
  // Chart-library mark settings (not CSS), passed through the library's own option.
  const stackedShape = { style: { maxWidth: 40, inset: 1 } };
  const fill = many ? { style: shape } : { style: { ...shape, fill: palette.brand } };
  const stroke = many ? { style: { lineWidth: 2 } } : { style: { stroke: palette.brand, lineWidth: 2 } };
  switch (type) {
    case 'bar': return <Bar {...common} xField="x" yField="y" {...color} {...fill} group={many} />;
    case 'stacked_bar': return <Bar {...common} xField="x" yField="y" colorField="series" stack {...stackedShape} />;
    case 'column': return <Column {...common} xField="x" yField="y" {...color} {...fill} group={many} />;
    case 'stacked_column': return <Column {...common} xField="x" yField="y" colorField="series" stack {...stackedShape} />;
    case 'line': return <Line {...common} xField="x" yField="y" {...color} {...stroke} point={{ shapeField: 'circle', sizeField: 4 }} />;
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
