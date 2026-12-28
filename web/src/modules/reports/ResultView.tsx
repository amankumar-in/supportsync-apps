// Shows a report result: the chart, the grouped table (also the pivot and heat map) and the records.
// Precedent: Looker's Explore and Salesforce report results. A figure opens its records; a rate says what it is out of.
import { count } from '../../lib/format';
import { Button, Drawer, Progress, Skeleton } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { lazy, Suspense, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { formatDate, formatDateTime, formatNumber } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { recordPath } from '../../platform/FieldValue';
import { withQuery } from '../../platform/Views';
import { useMeta } from '../../lib/meta';
import { Icon } from '../../ui/Icon';
import { Nothing, Status } from '../../ui/Page';
import { CHART_TYPES, runDefinition, runSaved, type ChartType, type DashboardFilters, type DetailColumn, type DetailRow, type GridCell, type GridRow, type Highlight, type ReportDefinition, type ReportFilter, type ReportResult } from './api';
import { baseText, formatMeasure, formatValue, highlightClass, isHidden, NOT_SHOWN, NOT_SHOWN_NOTE } from './format';
import { MapView } from './MapView';
import { NoData } from './NoData';
import { arranged, type ColumnView } from './Columns';
import type { DrillTarget } from './ReportChart';

const ReportChart = lazy(() => import('./ReportChart'));
export type { DrillTarget };

const CHARTS: ChartType[] = ['bar', 'column', 'stacked_bar', 'stacked_column', 'line', 'area', 'pie', 'donut', 'funnel', 'scatter', 'combo', 'map'];
export const isChart = (type: ChartType) => CHARTS.includes(type);

/** A record type that the agency has not turned on, said once. */
export const MissingModule = ({ result }: { result: ReportResult }) => <Nothing title={result.missing?.message} />;
/** Under a table or a figure with numbers left out. */
export const NotShownNote = ({ result }: { result: ReportResult }) => (result.hidden ? result.hidden.cells > 0 : result.suppressed) ? <p className="rp-note">{NOT_SHOWN_NOTE}</p> : null;

// ---------- Single number and gauge ----------

function totalCell(result: ReportResult): GridCell | undefined {
  return result.rows.find((r) => r.total)?.cells.total;
}

export function MetricView({ result, measure, target, goal = 'at_least', onDrill }: { result: ReportResult; measure?: string; target?: number; goal?: 'at_least' | 'at_most'; onDrill?: (target: DrillTarget) => void }) {
  const index = Math.max(0, result.measures.findIndex((m) => m.id === measure));
  const meta = result.measures[index];
  const cell = totalCell(result); const hidden = isHidden(cell, index);
  const value = hidden ? null : cell?.v[index];
  const before = result.previous?.value;
  const change = typeof value === 'number' && typeof before === 'number' && before !== 0 ? ((value - before) / Math.abs(before)) * 100 : null;
  const base = hidden ? null : baseText(cell, index, result);
  // An average of nothing is not zero: only a count or a sum of nothing is.
  const shown = hidden ? NOT_SHOWN : value === null || value === undefined ? (meta?.base ? 'No data' : formatMeasure(0, meta)) : formatMeasure(value, meta);
  return (
    <div className="ss-metric">
      {onDrill && meta && !result.suppressed && value ? <button type="button" className="ss-metric-value ss-num ss-rt-drill" aria-label={`${meta.label}: ${shown}. Show the records`} onClick={() => onDrill({ rows: [], cols: [], measure: meta.id, label: meta.label })}>{shown}</button> : <span className={`ss-metric-value ss-num${hidden ? ' is-words' : ''}`}>{shown}</span>}
      <span className="ss-metric-label l-quiet">{value === 1 ? meta?.label.replace(/(?<=[^su])s$/, '') : meta?.label}</span>
      {base && <span className="ss-metric-base">{base}</span>}
      {target !== undefined && typeof value === 'number' && <span className="ss-metric-target"><Status tone={(goal === 'at_least' ? value >= target : value <= target) ? 'good' : 'warn'}>{(goal === 'at_least' ? value >= target : value <= target) ? 'On target' : goal === 'at_least' ? 'Below target' : 'Over target'}</Status> {goal === 'at_least' ? 'At least' : 'At most'} {formatMeasure(target, meta)}</span>}
      {result.previous && (
        <span className="ss-metric-compare">
          {change === null ? (before === null || before === 0 ? `Nothing from ${formatDate(result.previous.from)} to ${formatDate(result.previous.to)}` : null)
            : change === 0 ? `Same as ${formatDate(result.previous.from)} to ${formatDate(result.previous.to)}`
              : <><Icon name={change > 0 ? 'rise' : 'fall'} size={12} label={change > 0 ? 'Up' : 'Down'} /> {Math.abs(change).toFixed(Math.abs(change) < 10 ? 1 : 0)}% from {formatMeasure(before, meta)}, {formatDate(result.previous.from)} to {formatDate(result.previous.to)}</>}
        </span>
      )}
    </div>
  );
}

export function GaugeView({ result, measure, target, size }: { result: ReportResult; measure?: string; target?: number; size: number }) {
  const index = Math.max(0, result.measures.findIndex((m) => m.id === measure));
  const meta = result.measures[index];
  const cell = totalCell(result);
  const value = isHidden(cell, index) ? null : cell?.v[index];
  const goal = target && target > 0 ? target : meta?.format === 'percent' ? 100 : null;
  if (typeof value !== 'number' || !goal) return <MetricView result={result} measure={measure} />;
  const percent = Math.max(0, Math.min(100, (value / goal) * 100));
  return (
    <div className="l-mid l-flex l-col l-g4">
      <Progress type="dashboard" percent={Math.round(percent)} size={size} format={() => <span className="ss-gauge-value ss-num">{formatMeasure(value, meta)}</span>} status={percent >= 100 ? 'success' : 'normal'} aria-label={`${meta?.label}: ${formatMeasure(value, meta)} of ${formatMeasure(goal, meta)}`} />
      <span className="ss-metric-label l-quiet">{meta?.label}, target {formatMeasure(goal, meta)}</span>
    </div>
  );
}

// ---------- Grouped table, pivot and heat map ----------

/** The figure of the period before, and how far this one is from it. */
function Against({ now, was, words }: { now: number | string | null | undefined; was: number | null; words: (v: number) => string }) {
  if (typeof now !== 'number' || was === null) return null; const change = was === 0 ? null : ((now - was) / Math.abs(was)) * 100;
  return <small className="ss-rt-base l-block">{change === null || change === 0 ? null : <><Icon name={change > 0 ? 'rise' : 'fall'} size={12} label={change > 0 ? 'Up' : 'Down'} />{Math.abs(change).toFixed(0)}%, </>}was {words(was)}</small>;
}

interface HeaderCell { text: string; span: number; total: boolean }

function headerRows(result: ReportResult): HeaderCell[][] {
  const levels = result.colGroups.length;
  const perColumn = result.measures.length;
  const rows: HeaderCell[][] = [];
  for (let level = 0; level < levels; level += 1) {
    const row: HeaderCell[] = [];
    let previous: string | null = null;
    for (const column of result.columns) {
      const text = column.labels[level] ?? (column.total && level === column.labels.length ? 'Total' : column.id === 'total' && level === 0 ? 'Total' : '');
      const parent = column.labels.slice(0, level).join('\u0001');
      const key = `${parent}|${text}|${column.total && level >= column.labels.length ? column.id : ''}`;
      if (level < levels - 1 && key === previous && !column.total) row[row.length - 1]!.span += perColumn;
      else row.push({ text, span: perColumn, total: column.total });
      previous = key;
    }
    rows.push(row);
  }
  return rows;
}

export function SummaryTable({ result, definition, heat, onDrill }: { result: ReportResult; definition: Pick<ReportDefinition, 'showSubtotals' | 'showTotals' | 'highlights' | 'chart'>; heat?: boolean; onDrill?: (target: DrillTarget) => void }) {
  const head = useMemo(() => headerRows(result), [result]);
  const depth = result.rowGroups.length;
  const rows = result.rows.filter((row) => (row.total ? definition.showTotals !== false || depth === 0 : true));
  const heatIndex = Math.max(0, result.measures.findIndex((m) => m.id === definition.chart.measure));
  const heatMax = useMemo(() => {
    if (!heat) return 0;
    let max = 0;
    for (const row of result.rows) if (!row.total && row.leaf) for (const column of result.columns) if (!column.total || !result.colGroups.length) { const v = row.cells[column.id]?.v[heatIndex]; if (typeof v === 'number' && v > max) max = v; }
    return max;
  }, [heat, result, heatIndex]);
  const canDrill = Boolean(onDrill) && !result.suppressed;
  // Several kinds of records side by side: each stands under its name.
  const blocks = result.measures.reduce<Array<{ name: string; span: number }>>((list, m) => { const last = list.at(-1); if (m.block && last?.name === m.block) last.span += 1; else if (m.block) list.push({ name: m.block, span: 1 }); return list; }, []);
  const before = result.previous; const was = (row: GridRow, column: string, m: number) => (!before || column !== 'total' ? null : row.total ? before.values?.[m] ?? null : before.rows?.[row.id]?.[m] ?? null);
  const label = (row: GridRow) => (row.total ? row.labels[0] : row.labels[row.labels.length - 1]);
  const groupTitle = result.rowGroups.map((g) => g.label).join(' › ') || result.objectPlural;

  return (
    <div className="ss-rt-wrap" tabIndex={0} role="region" aria-label={`${result.objectPlural} by ${groupTitle}`}>
      <table className={`ss-rt${heat ? ' ss-rt-heat' : ''}`}>
        <thead>
          {head.map((cells, level) => (
            <tr key={level}>
              {level === 0 && <th rowSpan={head.length + (result.measures.length > 1 ? 1 : 0)} scope="col" className="ss-rt-corner">{groupTitle}</th>}
              {cells.map((cell, i) => <th key={i} colSpan={cell.span} scope="colgroup" className={[cell.total && 'ss-rt-total-col', cell.span === 1 && 'ss-rt-num'].filter(Boolean).join(' ') || undefined}>{cell.text}</th>)}
            </tr>
          ))}
          {!head.length && blocks.length > 1 && <tr><th scope="col" className="ss-rt-corner" />{blocks.map((b, i) => <th key={i} colSpan={b.span} scope="colgroup">{b.name}</th>)}</tr>}
          {(result.measures.length > 1 || !head.length) && (
            <tr>
              {!head.length && <th scope="col" className="ss-rt-corner">{groupTitle}</th>}
              {result.columns.flatMap((column) => result.measures.map((measure) => <th key={`${column.id}:${measure.id}`} scope="col" className={`ss-rt-num${column.total && head.length ? ' ss-rt-total-col' : ''}`}>{measure.label}</th>))}
            </tr>
          )}
        </thead>
        <tbody>
          {rows.map((row) => {
            const showNumbers = row.leaf || row.total || definition.showSubtotals !== false;
            return (
              <tr key={row.id} className={row.total ? 'ss-rt-total' : row.leaf ? undefined : 'ss-rt-group'}>
                <th scope="row" className={`ss-rt-label ss-rt-indent-${row.total ? 0 : row.level - 1}`}>{label(row)}</th>
                {result.columns.flatMap((column) => result.measures.map((measure, m) => {
                  const cell = row.cells[column.id];
                  const key = `${column.id}:${measure.id}`;
                  if (!showNumbers || !cell) return <td key={key} className="ss-rt-num" />;
                  if (isHidden(cell, m)) return <td key={key} className="ss-rt-num ss-rt-hidden">{NOT_SHOWN}</td>;
                  const value = cell.v[m]; const base = value === null || value === undefined ? null : baseText(cell, m, result, true);
                  const text = formatMeasure(value, measure);
                  const level = heat && m === heatIndex && row.leaf && (!column.total || !result.colGroups.length) && typeof value === 'number' && heatMax > 0 ? Math.max(1, Math.ceil((value / heatMax) * 5)) : 0;
                  const classes = `ss-rt-num ${highlightClass(definition.highlights, measure.id, value)}${level ? ` ss-heat-${level}` : ''}${column.total && head.length ? ' ss-rt-total-col' : ''}`;
                  const drillable = canDrill && value !== null && value !== undefined && (cell.n ?? 0) > 0;
                  return (
                    <td key={key} className={classes}>
                      {drillable
                        ? <button type="button" className="ss-rt-drill" onClick={() => onDrill!({ rows: row.keys, cols: column.keys, measure: measure.id, label: [...row.labels.filter(() => !row.total), ...column.labels].join(' · ') || 'All records' })} aria-label={`${text}. Show ${count(cell.n ?? 0, 'record')}`}>{text}</button>
                        : text}
                      {base && <small className="ss-rt-base l-block">{base}</small>}
                      {before && <Against now={value} was={was(row, column.id, m)} words={(v) => formatMeasure(v, measure)} />}
                    </td>
                  );
                }))}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// ---------- Records ----------

/** What is missing on a record, each part a link to the form at that field. */
function Missing({ text, column, columns, row, object }: { text: string; column: DetailColumn; columns: DetailColumn[]; row: DetailRow; object: string }) {
  const { can } = useMeta(); const parts = text.split('. ').map((p) => p.replace(/\.$/, '').trim()).filter(Boolean);
  return <>{parts.map((part, i) => {
    const field = column.fill?.find((x) => x.label === part)?.field; const via = field?.includes('.') ? field.split('.')[0]! : null; const at = columns.find((c) => c.field === via);
    const to = !field ? null : via ? (at && row.links[at.id]) ?? null : { object, id: row.id };
    return <span key={part}>{i > 0 && ', '}{to && can(`${to.object}.edit`) ? <Link to={withQuery(recordPath(to.object, to.id), `edit=1&field=${field!.split('.').at(-1)!}`)}>{part}</Link> : part}</span>;
  })}</>;
}

export function DetailTable({ result, highlights, onPage, loading, size, view, onWidths }: { result: ReportResult; highlights?: Highlight[]; /** The reader's own columns. */ view?: ColumnView; onWidths?: (widths: Record<string, number>) => void; onPage?: (page: number, pageSize: number) => void; loading?: boolean; size?: 'small' | 'middle' }) {
  const details = result.details;
  if (!details) return null;
  const own = view ? arranged(details.columns, view) : details.columns; const frozen = view?.freeze ?? 0;
  const columns = own.map((column, place) => { const index = details.columns.indexOf(column); return ({
    key: column.id,
    fixed: place < frozen ? ('left' as const) : undefined,
    title: column.broken ? `${column.label} (field removed)` : column.label,
    align: column.type === 'number' ? ('right' as const) : undefined,
    ellipsis: column.type === 'text' && !view?.wrap,
    className: column.type === 'number' ? 'ss-num' : undefined,
    render: (_: unknown, row: (typeof details.rows)[number]) => {
      const value = row.values[index];
      const link = row.links[column.id];
      if (value === null || value === undefined || value === '') return place === 0 ? <Link to={recordPath(result.object, row.id)} className="ss-row-link">No {column.label.toLowerCase()}</Link> : null;
      const text = column.type === 'date' ? formatDate(value) : column.type === 'datetime' ? formatDateTime(value) : column.type === 'boolean' ? (value ? 'Yes' : 'No') : column.type === 'number' ? formatValue(value as number, column.format, column.decimals ?? (column.format === 'currency' ? 2 : 0)) : String(value);
      if (link) return <Link to={recordPath(link.object, link.id)} className={place === 0 ? 'ss-row-link' : undefined}>{text}</Link>;
      if (place === 0) return <Link to={recordPath(result.object, row.id)} className="ss-row-link">{text}</Link>;
      if (column.fill) return <Missing text={text} column={column} columns={details.columns} row={row} object={result.object} />;
      const mark = highlightClass(highlights, column.field, value);
      return mark ? <span className={mark}>{text}</span> : text;
    },
  }); });
  return (
    <DataTable opens={{ to: (row) => recordPath(result.object, row.id) }}
      className={`ss-report-records${view?.wrap ? ' is-wrapped' : ''}`}
      widths={onWidths ? { of: view?.widths ?? {}, onChange: onWidths } : undefined}
      size={size ?? 'small'}
      rowKey={(row) => row.key ?? row.id}
      loading={loading}
      dataSource={details.rows}
      columns={columns}
      scroll={{ x: 'max-content' }}
      locale={{ emptyText: `No ${result.objectPlural.toLowerCase()}` }}
      pagination={onPage ? { current: details.page, pageSize: details.pageSize, total: details.total, hideOnSinglePage: true, showSizeChanger: details.total > 25, pageSizeOptions: [25, 50, 100, 250], showTotal: (total) => `${formatNumber(total)} ${total === 1 ? result.objectLabel.toLowerCase() : result.objectPlural.toLowerCase()}`, onChange: onPage } : false}
    />
  );
}

// ---------- One result, drawn the way its chart type asks ----------

export function ReportVisual({ result, definition, type, height, onDrill }: { result: ReportResult; definition: ReportDefinition; type?: ChartType; height: number; onDrill?: (target: DrillTarget) => void }) {
  const kind = type ?? definition.chart.type;
  if (result.missing) return <MissingModule result={result} />;
  const grouped = result.rowGroups.length > 0;
  if (kind === 'metric') return <MetricView result={result} measure={definition.chart.measure} target={definition.chart.target} goal={definition.chart.goal} onDrill={onDrill} />;
  if (kind === 'gauge') return <GaugeView result={result} measure={definition.chart.measure} target={definition.chart.target} size={Math.max(100, Math.min(220, height - 40))} />;
  if (isChart(kind)) {
    if (!grouped) return <Nothing title="No data to chart">Group rows by a field to draw this chart.</Nothing>;
    if (!result.rows.some((r) => !r.total)) return <NoData result={result} />;
    if (kind === 'map') return <div className="l-min0 ss-full" role="group" aria-label={`Map of ${result.measures[0]?.label ?? 'values'} by county`}><MapView result={result} measure={definition.chart.measure} height={height} onDrill={onDrill} /></div>;
    return (
      <div className="l-min0 ss-full" role="group" aria-label={`${CHART_TYPES.find((c) => c.value === kind)?.label ?? 'Chart'}: ${result.measures[0]?.label ?? 'values'} by ${result.rowGroups[0]?.label.toLowerCase() ?? ''}`}>
        <Suspense fallback={<Skeleton active paragraph={{ rows: 4 }} />}>
          <ReportChart result={result} type={kind} measure={definition.chart.measure} measure2={definition.chart.measure2} height={height} showLabels={definition.chart.showLabels} onDrill={onDrill} />
        </Suspense>
      </div>
    );
  }
  if (!grouped && !result.colGroups.length && result.details) return <DetailTable result={result} highlights={definition.highlights} />;
  return <SummaryTable result={result} definition={definition} heat={kind === 'heatmap'} onDrill={onDrill} />;
}

// ---------- Drill-down ----------

export interface DrillSource { id?: string; definition?: ReportDefinition; dashboard?: DashboardFilters | null; extraFilters?: ReportFilter[]; search?: string }

/** Where the work behind a figure is done. The list there shows what this person may open, like everywhere else. */
const QUEUES: Record<string, { to: string; label: string; permission?: string }> = {
  authorization: { to: '/authorizations', label: 'Open authorizations' }, claim: { to: '/billing/claims', label: 'Open claims', permission: 'claim.view' }, service_line: { to: '/billing/charges', label: 'Open charges', permission: 'service_line.view' }, claim_payment: { to: '/billing/remittances', label: 'Open remittances', permission: 'claim.view' },
  task: { to: '/tasks', label: 'Open tasks' }, referral: { to: '/referrals', label: 'Open referrals' }, outbound_referral: { to: '/referrals-out', label: 'Open outgoing referrals' }, note: { to: '/notes', label: 'Open notes' }, calendar_event: { to: '/calendar/day-sheet', label: 'Open day sheet' }, coverage: { to: '/eligibility', label: 'Open eligibility' }, eligibility_check: { to: '/eligibility', label: 'Open eligibility' },
  transition: { to: '/clinical/hospital-follow-ups', label: 'Open transitions of care' }, assessment: { to: '/forms', label: 'Open assessments' }, staff_credential: { to: '/workforce/credentials', label: 'Open credentials', permission: 'staff_credential.view' }, incident: { to: '/compliance', label: 'Open compliance' }, grievance: { to: '/compliance', label: 'Open compliance' }, disclosure: { to: '/compliance/disclosures', label: 'Open disclosure log' },
};
export function useQueue() { const { can, object: getObject } = useMeta(); return (object: string | undefined) => { const q = object && getObject(object) && can(`${object}.view`) ? QUEUES[object] : undefined; return q && (!q.permission || can(q.permission)) ? q : null; }; }
export const QueueLink = ({ object }: { object: string | undefined }) => { const queue = useQueue()(object); return queue && <Link to={queue.to}>{queue.label}</Link>; };

export function DrillDrawer({ source, target, onClose }: { source: DrillSource; target: DrillTarget | null; onClose: () => void }) {
  const [paging, setPaging] = useState({ page: 1, pageSize: 50 });
  const body = { dashboard: source.dashboard, extraFilters: source.extraFilters, search: source.search, drill: target ? { rows: target.rows, cols: target.cols, measure: target.measure } : null, page: paging.page, pageSize: paging.pageSize };
  const query = useQuery({
    queryKey: ['reports', 'drill', source.id ?? source.definition, body],
    queryFn: () => (source.id ? runSaved(source.id, body) : runDefinition(source.definition!, body)),
    enabled: Boolean(target),
    retry: false,
  });
  return (
    <Drawer open={Boolean(target)} onClose={() => { setPaging({ page: 1, pageSize: 50 }); onClose(); }} size={960} title={target?.label ?? 'Records'} extra={<QueueLink object={query.data?.object ?? source.definition?.object} />} destroyOnHidden>
      {query.isLoading ? <Skeleton active /> : query.error ? <Nothing title="Could not load the records" action={<Button onClick={() => void query.refetch()}>Try again</Button>}>{(query.error as Error).message}</Nothing>
        : query.data?.details ? <DetailTable result={query.data} loading={query.isFetching} onPage={(page, pageSize) => setPaging({ page, pageSize })} /> : <Nothing title="No records" />}
    </Drawer>
  );
}
