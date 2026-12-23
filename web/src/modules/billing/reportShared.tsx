// Pieces shared by the billing reports: the period in the address bar, the report frame, numbers and bars.
import { agencyDay } from '../../lib/format';
import { DownloadOutlined } from '@ant-design/icons';
import { Button, Card, Select, Typography } from 'antd';
import { DatePicker } from '../../platform/pickers';
import dayjs, { type Dayjs } from 'dayjs';
import { useCallback, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { DATE_FORMATS } from '../../lib/dates-input';

export const REPORT_TABS = ['aging', 'denials', 'appeals', 'unbilled', 'expected', 'payments', 'authorizations', 'productivity', 'holds'] as const;
export type ReportTab = typeof REPORT_TABS[number];

const DAY = 'YYYY-MM-DD';
const isDay = (value: string | null): value is string => Boolean(value && /^\d{4}-\d{2}-\d{2}$/.test(value));

const PRESETS: Array<{ value: string; label: string; range: (now: Dayjs) => [Dayjs, Dayjs] }> = [
  { value: 'this_month', label: 'This month', range: (n) => [n.startOf('month'), n] },
  { value: 'last_month', label: 'Last month', range: (n) => [n.subtract(1, 'month').startOf('month'), n.subtract(1, 'month').endOf('month')] },
  { value: 'quarter', label: 'This quarter', range: (n) => [n.month(Math.floor(n.month() / 3) * 3).startOf('month'), n] },
  { value: 'six_months', label: 'Last 6 months', range: (n) => [n.subtract(5, 'month').startOf('month'), n] },
  { value: 'year', label: 'Year to date', range: (n) => [n.startOf('year'), n] },
];
const presetRange = (key: string): [string, string] => {
  const [from, to] = (PRESETS.find((p) => p.value === key) ?? PRESETS[3]!).range(agencyDay());
  return [from.format(DAY), to.format(DAY)];
};

/** The tab, the period and any other choice live in the address, so a report can be bookmarked or sent to a colleague. */
export function useReportParams() {
  const [params, setParams] = useSearchParams();
  const tab = (REPORT_TABS as readonly string[]).includes(params.get('tab') ?? '') ? (params.get('tab') as ReportTab) : 'aging';
  const [defaultFrom, defaultTo] = presetRange('six_months');
  const from = isDay(params.get('from')) ? params.get('from')! : defaultFrom;
  const to = isDay(params.get('to')) ? params.get('to')! : defaultTo;
  const set = useCallback((changes: Record<string, string | null>) => {
    setParams((current) => {
      const next = new URLSearchParams(current);
      for (const [key, value] of Object.entries(changes)) { if (value === null) next.delete(key); else next.set(key, value); }
      return next;
    }, { replace: true });
  }, [setParams]);
  return { tab, from, to, set, get: (key: string) => params.get(key), periodQuery: `from=${from}&to=${to}` };
}

export function PeriodPicker({ from, to, onChange }: { from: string; to: string; onChange: (from: string, to: string) => void }) {
  const preset = PRESETS.find((p) => { const [a, b] = presetRange(p.value); return a === from && b === to; })?.value;
  return (
    <div className="bl-rep-period">
      <Select
        aria-label="Period" className="bl-rep-preset" value={preset ?? 'custom'}
        options={[...PRESETS.map((p) => ({ value: p.value, label: p.label })), ...(preset ? [] : [{ value: 'custom', label: 'Custom' }])]}
        onChange={(key) => { if (key !== 'custom') onChange(...presetRange(key)); }}
      />
      <DatePicker.RangePicker
        aria-label="Date range" allowClear={false} format={DATE_FORMATS} value={[dayjs(from), dayjs(to)]}
        onChange={(range) => { if (range?.[0] && range[1]) onChange(range[0].format(DAY), range[1].format(DAY)); }}
      />
    </div>
  );
}

/** One report: title, filters, an export button and the content. */
export function ReportCard({ title, about, controls, onExport, exportLabel = 'Export CSV', children }: { title: string; about?: ReactNode; controls?: ReactNode; onExport?: (() => void) | null; exportLabel?: string; children: ReactNode }) {
  return (
    <Card className="bl-rep-card" size="small">
      <div className="bl-rep-card-head">
        <div className="bl-grow">
          <Typography.Title level={5} className="bl-section-title">{title}</Typography.Title>
          {about && <Typography.Text type="secondary">{about}</Typography.Text>}
        </div>
        <div className="bl-row">
          {controls}
          {onExport !== undefined && <Button icon={<DownloadOutlined />} disabled={!onExport} onClick={() => onExport?.()}>{exportLabel}</Button>}
        </div>
      </div>
      {children}
    </Card>
  );
}

export interface Stat { label: string; value: ReactNode; hint?: ReactNode }
export function Stats({ items }: { items: Stat[] }) {
  return (
    <dl className="bl-rep-stats">
      {items.map((item) => (
        <div key={item.label} className="bl-rep-stat">
          <dt>{item.label}</dt>
          <dd>{item.value}</dd>
          {item.hint && <span className="bl-hint">{item.hint}</span>}
        </div>
      ))}
    </dl>
  );
}

export interface BarPart { key: string; label: string; value: number; tone: string }
/** A bar split into parts. The same numbers are always in the table beside it; the bar only helps the eye. */
export function StackBar({ parts, total, name }: { parts: BarPart[]; total?: number; name: string }) {
  const sum = total ?? parts.reduce((s, p) => s + Math.max(0, p.value), 0);
  let x = 0;
  const text = parts.filter((p) => p.value > 0).map((p) => `${p.label}: ${p.value.toLocaleString('en-US')}`).join(', ') || 'nothing';
  return (
    <svg className="bl-rep-bar" viewBox="0 0 100 8" preserveAspectRatio="none" role="img" aria-label={`${name}: ${text}`}>
      <rect className="bl-rep-bar-track" x="0" y="0" width="100" height="8" rx="1" />
      {sum > 0 && parts.map((part) => {
        const width = Math.max(0, Math.min(100 - x, (Math.max(0, part.value) / sum) * 100));
        const rect = width > 0 ? <rect key={part.key} className={`bl-rep-fill-${part.tone}`} x={x} y="0" width={width} height="8"><title>{`${part.label}: ${part.value.toLocaleString('en-US')}`}</title></rect> : null;
        x += width;
        return rect;
      })}
    </svg>
  );
}
export function Legend({ items }: { items: Array<{ tone: string; label: string }> }) {
  return (
    <ul className="bl-rep-legend" aria-label="Legend">
      {items.map((item) => <li key={item.label}><svg viewBox="0 0 10 10" className="bl-rep-swatch" aria-hidden="true"><rect className={`bl-rep-fill-${item.tone}`} width="10" height="10" rx="2" /></svg>{item.label}</li>)}
    </ul>
  );
}

export interface ColumnSeries { key: string; label: string; tone: string }
/** Side-by-side columns per period (payments by month). Values are also in the table under the chart. */
export function ColumnChart({ rows, series, name, format }: { rows: Array<{ label: string; values: Record<string, number> }>; series: ColumnSeries[]; name: string; format: (value: number) => string }) {
  const max = Math.max(1, ...rows.flatMap((r) => series.map((s) => Math.abs(r.values[s.key] ?? 0))));
  const groupWidth = 100 / Math.max(1, rows.length);
  const barWidth = Math.min(8, (groupWidth * 0.8) / series.length);
  const summary = rows.map((r) => `${r.label}: ${series.map((s) => `${s.label} ${format(r.values[s.key] ?? 0)}`).join(', ')}`).join('. ');
  return (
    <figure className="bl-rep-chart">
      <svg viewBox="0 0 100 44" role="img" aria-label={`${name}. ${summary}`} className="bl-rep-chart-svg">
        {[0, 0.5, 1].map((t) => <line key={t} className="bl-rep-grid" x1="0" x2="100" y1={36 - t * 34} y2={36 - t * 34} />)}
        {rows.map((row, i) => {
          const start = i * groupWidth + (groupWidth - barWidth * series.length) / 2;
          return (
            <g key={row.label}>
              {series.map((s, j) => {
                const height = (Math.abs(row.values[s.key] ?? 0) / max) * 34;
                return <rect key={s.key} className={`bl-rep-fill-${s.tone}`} x={start + j * barWidth} y={36 - height} width={Math.max(0.5, barWidth - 0.4)} height={height} rx="0.4"><title>{`${row.label} ${s.label}: ${format(row.values[s.key] ?? 0)}`}</title></rect>;
              })}
              <text className="bl-rep-axis" x={i * groupWidth + groupWidth / 2} y="42" textAnchor="middle">{row.label}</text>
            </g>
          );
        })}
      </svg>
      <figcaption className="bl-hint">Maximum: {format(max)}</figcaption>
      <Legend items={series.map((s) => ({ tone: s.tone, label: s.label }))} />
    </figure>
  );
}

export const csvName = (report: string, from?: string, to?: string) => `billing-${report}${from && to ? `-${from}-to-${to}` : `-${agencyDay().format(DAY)}`}.csv`;
export const monthLabel = (period: string | undefined) => (period ? dayjs(`${period}-01`).format('MMM YYYY') : '');
