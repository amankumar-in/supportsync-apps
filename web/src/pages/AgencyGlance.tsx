// How the agency is doing, drawn for Home: one leading figure with its curve, then referrals, caseload and money, each said once.
// The figures are those of the dashboard the role gets on Home, asked part by part with this person's own access; its tiles, filters
// and menus stay under Reports. Precedents: the creator overviews of Spotify and eBay (one figure leads, with its curve), Canva's usage
// report (a figure with its parts in a divided row under it) and Revolut's analytics (what a total is made of as one split bar).
import { Fragment, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Grid, Skeleton } from 'antd';
import { Link } from 'react-router';
import { count } from '../lib/format';
import { Face } from '../ui/Face';
import { Icon } from '../ui/Icon';
import { periodLabel, useWidgetRun, type GridRow, type MeasureMeta, type ReportResult, type SavedDashboard, type WidgetSpec } from '../modules/reports/api';
import { formatMeasure, isHidden } from '../modules/reports/format';

/** The parts this page knows how to draw: the four figures by their name, the reports by their key in the library. */
const FIGURES = ['Members enrolled now', 'Enrolled in period', 'Referrals received in period', 'Open A/R'];
const REPORTS = ['enrollment_trend', 'caseload_by_manager_stage', 'referrals_by_source', 'ecm_populations_mix', 'unbilled_charges', 'ar_aging', 'days_to_payment', 'closure_reasons'];
const nameOf = (w: WidgetSpec) => (w.kind === 'metric' ? w.title ?? '' : w.libraryKey ?? '');
/** Whether a dashboard is the one this page draws: every part of it is known here. One an agency changed stands on Home as it was built. */
export const drawnHere = (board: SavedDashboard) => board.library_key === 'home_executive' && board.definition.widgets.every((w) => (w.kind === 'metric' ? FIGURES : REPORTS).includes(nameOf(w)));

export interface Part { result: ReportResult | undefined; loading: boolean; failed: boolean; /** Nothing of it may be drawn: closed to this person, or its module is off. */ closed: boolean; to: string | null; title: string }
export function usePart(board: SavedDashboard, name: string, title: string): Part | null {
  const widget = board.definition.widgets.find((w) => nameOf(w) === name);
  const run = useWidgetRun(widget ?? { id: 'none', kind: 'text', x: 0, y: 0, w: 0, h: 0 }, board, { filters: board.definition.filters ?? {}, compare: widget?.compare ? 'previous' : 'none' }, Boolean(widget));
  if (!widget) return null;
  const result = run.data?.result;
  return { result, loading: run.isLoading, failed: Boolean(run.error), closed: Boolean(result && (result.suppressed || result.missing || result.hidden)), to: widget.reportId && !board.run_as ? `/reports/${widget.reportId}` : null, title };
}
export const groups = (r: ReportResult | undefined): GridRow[] => r?.rows.filter((row) => !row.total && row.level === 1) ?? [];
export const sum = (r: ReportResult | undefined) => r?.rows.find((row) => row.total);
/** One number of a row, or nothing when it is not there or not shown to this person. */
export function num(row: GridRow | undefined, index = 0, column = 'total'): number | null {
  const cell = row?.cells[column]; if (!cell || isHidden(cell, index)) return null;
  const v = cell.v[index]; return typeof v === 'number' ? v : null;
}
export const measure = (r: ReportResult | undefined, id: string): [number, MeasureMeta | undefined] => { const i = Math.max(0, r?.measures.findIndex((m) => m.id === id) ?? 0); return [i, r?.measures[i]]; };
/** A figure in words. A total that counted no record is 0 of its kind; one this person may not see says so. */
export const said = (r: ReportResult | undefined, row: GridRow | undefined, id: string) => { const [i, m] = measure(r, id); const cell = row?.cells.total; if (cell && isHidden(cell, i)) return 'Restricted'; return formatMeasure(num(row, i) ?? (m?.format === 'currency' || m?.format === 'number' ? 0 : null), m); };
export const ready = (p: Part | null): p is Part => Boolean(p && p.result && !p.closed);

function useWidth() {
  const ref = useRef<HTMLDivElement>(null); const [width, setWidth] = useState(0);
  useLayoutEffect(() => { const node = ref.current; if (!node) return; const watch = new ResizeObserver(([entry]) => setWidth(Math.floor(entry!.contentRect.width))); watch.observe(node); return () => watch.disconnect(); }, []);
  return [ref, width] as const;
}

/** The curve of the leading figure: a filled line from edge to edge, each point with its number over it and its month under it. */
function Curve({ points }: { points: Array<{ label: string; value: number }> }) {
  const [ref, width] = useWidth(); const H = 132; const top = 30; const foot = 28; const side = 28;
  const high = Math.max(...points.map((p) => p.value), 1);
  const at = (i: number): [number, number] => [side + (i / Math.max(points.length - 1, 1)) * (width - side * 2), top + (1 - points[i]!.value / high) * (H - top - foot)];
  const line = points.map((_, i) => at(i).join(',')).join(' ');
  const few = points.length <= 6;
  return (
    <div className="ag-curve" ref={ref}>
      {width > 0 && (
        <svg viewBox={`0 0 ${width} ${H}`} width={width} height={H} role="img" aria-label={points.map((p) => `${p.label}: ${p.value}`).join(', ')}>
          <defs><linearGradient id="ag-fill" x1="0" y1="0" x2="0" y2="1"><stop offset="0" className="ag-fill-a" /><stop offset="1" className="ag-fill-b" /></linearGradient></defs>
          <polygon className="ag-area" points={`0,${H - foot} ${0},${at(0)[1]} ${line} ${width},${at(points.length - 1)[1]} ${width},${H - foot}`} />
          <polyline className="ag-line" points={`0,${at(0)[1]} ${line} ${width},${at(points.length - 1)[1]}`} />
          {points.map((p, i) => { const [x, y] = at(i); const shown = few || i === points.length - 1; return (
            <g key={p.label}>
              {shown && <circle className="ag-dot" cx={x} cy={y} r={i === points.length - 1 ? 5 : 3.5} />}
              {shown && <text className="ag-at" x={x} y={y - 12} textAnchor="middle">{p.value}</text>}
              {(few || i === 0 || i === points.length - 1) && <text className="ag-when" x={x} y={H - 8} textAnchor={i === 0 && !few ? 'start' : 'middle'}>{p.label.replace(/ \d{4}$/, '')}</text>}
            </g>
          ); })}
        </svg>
      )}
    </div>
  );
}

/** Where each part of a bar begins: the sum of those before it. */
const starts = (widths: number[]) => widths.map((_, i) => widths.slice(0, i).reduce((sum, w) => sum + w, 0));
/** What a total is made of: one bar in parts, and each part named with its figure under it. */
export function Split({ parts, name }: { parts: Array<{ label: string; value: number; shown: string }>; name: string }) {
  const all = parts.reduce((s, p) => s + p.value, 0) || 1; const widths = parts.map((p) => (p.value / all) * 100); const from = starts(widths);
  // One part compares nothing: it is said in words, without a bar.
  if (parts.length === 1) return <p className="ag-one"><b className="ss-num">{parts[0]!.shown}</b> {parts[0]!.label}</p>;
  return (
    <div className="ag-split">
      <svg className="ag-split-bar" viewBox="0 0 100 10" preserveAspectRatio="none" role="img" aria-label={`${name}: ${parts.map((p) => `${p.label} ${p.shown}`).join(', ')}`}>
        {parts.map((p, i) => <rect key={p.label} className={`ag-c${(i % 4) + 1}`} x={from[i]! + (i ? 0.6 : 0)} y="0" width={Math.max(widths[i]! - (i ? 0.6 : 0), 0.6)} height="10" />)}
      </svg>
      <ul className="ag-key l-list">{parts.map((p, i) => <li key={p.label}><i className={`ag-c${(i % 4) + 1}`} aria-hidden /><span>{p.label}</span><b className="ss-num">{p.shown}</b></li>)}</ul>
    </div>
  );
}
/** One thin bar of a list, in up to two parts, against the longest of the list. */
export function Thin({ values, of }: { values: number[]; of: number }) {
  const widths = values.map((v) => (v / (of || 1)) * 100); const from = starts(widths);
  return <svg className="ag-thin" viewBox="0 0 100 6" preserveAspectRatio="none" aria-hidden>{widths.map((w, i) => <rect key={i} className={`ag-c${i + 1}`} x={from[i]} y="0" width={w} height="6" />)}</svg>;
}

export function Card({ title, to, lead, children }: { title: string; to: string | null; lead?: boolean; children: ReactNode }) {
  return (
    <section className={`ag-card${lead ? ' is-lead' : ''}`} aria-label={title}>
      <h3 className="ag-title">{to ? <Link to={to}>{title}<Icon name="right" size={16} /></Link> : title}</h3>
      {children}
    </section>
  );
}
export const Fact = ({ value, label, small }: { value: ReactNode; label: string; small?: ReactNode }) => <div className="ag-fact"><dd className="ss-num">{value}</dd><dt>{label}{small && <small>{small}</small>}</dt></div>;

export const Heading = ({ children, period }: { children: ReactNode; period: string }) => <header className="ag-head l-flex l-mid"><h2>{children} <small>{period}</small></h2><Link to="/reports?tab=dashboards">Reports<Icon name="right" size={16} /></Link></header>;
/** What of the figures is closed, could not be loaded or counts only a part: said once under them. */
export function Limits({ parts }: { parts: Part[] }) {
  const shut = parts.filter((p) => p.closed || p.failed);
  return (
    <>
      {shut.length > 0 && <p className="ag-foot">{shut.map((p) => `${p.title}: ${p.failed ? 'could not be loaded' : p.result?.missing?.message ?? 'Restricted'}`).join(' · ')}</p>}
      {parts.some((p) => p.result?.partial) && <p className="ag-foot">Only records you can open</p>}
    </>
  );
}

/** The cards of Home's lower half: one leads, two stand under it and the rest beside it, so that no card is stretched to its neighbor's height. On a phone they follow each other in `order`. */
export function Board({ lead, pair, side, order }: { lead: ReactNode; pair: ReactNode[]; side: ReactNode[]; order: ReactNode[] }) {
  const wide = Grid.useBreakpoint().lg; const some = (list: ReactNode[]) => list.filter(Boolean).map((card, i) => <Fragment key={i}>{card}</Fragment>);
  if (!wide) return <div className="ag-stack">{some(order)}</div>;
  const [under, beside] = [some(pair), some(side)];
  return (
    <div className={`ag-board${beside.length ? '' : ' is-single'}`}>
      <div className="ag-stack">{lead}{under.length > 0 && <div className="ag-pair">{under}</div>}</div>
      {beside.length > 0 && <div className="ag-stack">{beside}</div>}
    </div>
  );
}

export function AgencyGlance({ board }: { board: SavedDashboard }) {
  const now = usePart(board, 'Members enrolled now', 'Members enrolled'); const inPeriod = usePart(board, 'Enrolled in period', 'Enrolled'); const referred = usePart(board, 'Referrals received in period', 'Referrals'); const open = usePart(board, 'Open A/R', 'Open balance');
  const trend = usePart(board, 'enrollment_trend', 'Enrollment'); const caseload = usePart(board, 'caseload_by_manager_stage', 'Caseload'); const sources = usePart(board, 'referrals_by_source', 'Referrals'); const focus = usePart(board, 'ecm_populations_mix', 'Populations of focus');
  const unbilled = usePart(board, 'unbilled_charges', 'Unbilled charges'); const aging = usePart(board, 'ar_aging', 'Open balance by age'); const days = usePart(board, 'days_to_payment', 'Days to payment'); const closed = usePart(board, 'closure_reasons', 'Closed cases');
  const all = [now, inPeriod, referred, open, trend, caseload, sources, focus, unbilled, aging, days, closed].filter((p): p is Part => Boolean(p));
  const period = periodLabel(board.definition.filters?.date).toLowerCase();
  if (!all.length) return null;
  if (all.some((p) => p.loading && !p.result)) return <section className="ag" aria-label="The agency"><Skeleton active paragraph={{ rows: 6 }} /></section>;

  const points = ready(trend) ? groups(trend.result).map((r) => ({ label: r.labels[0]!, value: num(r) ?? 0 })) : [];
  const before = ready(inPeriod) ? inPeriod.result!.previous?.value : undefined;
  const stages = ready(caseload) ? caseload.result!.columns.filter((c) => !c.total) : []; const people = groups(caseload?.result); const most = Math.max(...people.map((r) => num(r) ?? 0), 1);
  const from = groups(sources?.result); const [accepted] = measure(sources?.result, 'accepted'); const [enrolled] = measure(sources?.result, 'enrolled');
  const mix = groups(focus?.result);
  const ages = ready(aging) ? aging.result!.columns.filter((c) => !c.total).map((c) => ({ label: c.labels.join(' '), value: num(sum(aging.result), 0, c.id) ?? 0, shown: formatMeasure(num(sum(aging.result), 0, c.id), aging.result!.measures[0]) })).filter((a) => a.value > 0) : [];
  const charges = groups(unbilled?.result); const reasons = groups(closed?.result);

  const nothing = ready(now) && (num(sum(now.result)) ?? 0) === 0 && !points.length && !from.length && !people.length && !ages.length && !charges.length;
  if (nothing) return (
    <section className="ag" aria-label="The agency">
      <Link to="/o/referral" className="ag-card ag-start"><span className="ag-start-mark"><Icon name="members" size={24} /></span><span><b>No members enrolled yet</b><small>Referrals</small></span><Icon name="right" size={16} /></Link>
    </section>
  );
  const lead = (
          <Card title="Members enrolled" to={trend?.to ?? null} lead>
          <p className="ag-big ss-num">{ready(now) ? said(now.result, sum(now.result), 'count') : 'Restricted'}<small>now</small></p>
          {points.length > 1 && <p className="ag-over">Newly enrolled by month</p>}
          {points.length > 1 ? <Curve points={points} /> : <p className="ag-quiet">{points.length ? `${points[0]!.value} enrolled in ${points[0]!.label}` : `None enrolled ${period}`}</p>}
          <dl className="ag-facts">
            {ready(inPeriod) && points.length > 0 && <Fact value={said(inPeriod.result, sum(inPeriod.result), 'count')} label="Newly enrolled" small={typeof before === 'number' && before > 0 ? `${before} before` : undefined} />}
            {ready(referred) && <Fact value={said(referred.result, sum(referred.result), 'count')} label="Referrals" />}
            {ready(open) && <Fact value={said(open.result, sum(open.result), 'balance')} label="Open balance" />}
          </dl>
        </Card>
        );
  const referrals = ready(sources) && from.length > 0 && (
          <Card title="Referrals" to={sources.to}>
            <Split name="Referrals by source" parts={from.map((r) => ({ label: r.labels[0]!, value: num(r) ?? 0, shown: String(num(r) ?? 0) }))} />
            <dl className="ag-facts is-ruled">
              <Fact value={formatMeasure(num(sum(sources.result), accepted), sources.result!.measures[accepted])} label="Accepted" small={said(sources.result, sum(sources.result), 'conversion')} />
              <Fact value={formatMeasure(num(sum(sources.result), enrolled), sources.result!.measures[enrolled])} label="Enrolled" small={said(sources.result, sum(sources.result), 'enrolled_rate')} />
              <Fact value={said(sources.result, sum(sources.result), 'decision_days')} label="Median to acceptance" />
            </dl>
          </Card>
        );
  const cases = ready(caseload) && people.length > 0 && (
          <Card title="Caseload" to={caseload.to}>
            <Split name="Open cases by stage" parts={stages.map((c) => ({ label: c.labels.join(' '), value: num(sum(caseload.result), 0, c.id) ?? 0, shown: String(num(sum(caseload.result), 0, c.id) ?? 0) }))} />
            <ul className="ag-rows l-list">
              {people.map((r) => <li key={r.id} className={people.length > 1 ? undefined : 'is-alone'}><Face name={r.labels[0]!} size="small" /><span className="ag-row-name">{r.labels[0]}</span>{people.length > 1 && <Thin values={stages.map((c) => num(r, 0, c.id) ?? 0)} of={most} />}<b className="ss-num">{num(r) ?? 0}</b></li>)}
            </ul>
            {ready(closed) && <p className="ag-foot">{reasons.length ? <>Closed {period}: {reasons.map((r) => `${r.labels[0]} ${num(r) ?? 0}`).join(', ')}</> : `No cases closed ${period}`}</p>}
          </Card>
        );
  const populations = ready(focus) && mix.length > 0 && (
          <Card title="Populations of focus" to={focus.to}>
            <ol className="ag-ranked l-list">{mix.map((r) => <li key={r.id}><b className="ss-num">{num(r) ?? 0}</b><span>{r.labels[0]}</span></li>)}</ol>
          </Card>
        );
  const money = ((ready(aging) && ages.length > 0) || (ready(unbilled) && charges.length > 0) || (ready(days) && groups(days.result).length > 0)) && (
          <Card title="Money" to={aging?.to ?? unbilled?.to ?? null}>
            {ready(aging) && ages.length > 0 && <Split name="Open balance by age" parts={ages} />}
            <ul className="ag-money l-list">
              {ready(unbilled) && charges.map((r) => <li key={r.id}><span>{r.labels[0]}<small>{count(num(r, measure(unbilled.result, 'count')[0]) ?? 0, 'charge')}</small></span><b className="ss-num">{said(unbilled.result, r, 'charge')}</b></li>)}
              {ready(days) && groups(days.result).length > 0 && <li><span>Median to payment</span><b className="ss-num">{said(days.result, sum(days.result), 'median_days')}</b></li>}
            </ul>
          </Card>
        );
  return (
    <section className="ag" aria-label="The agency">
      <Heading period={period}>The agency</Heading>
      <Board lead={lead} pair={[referrals, cases]} side={[populations, money]} order={[lead, referrals, cases, populations, money]} />
      <Limits parts={all} />
    </section>
  );
}
