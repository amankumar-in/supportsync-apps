// Vital signs. In the health record a card with the last value of each measurement, how it moved, and a word when it is outside the range; a press shows that measurement over time. Alone
// (?section=vitals) the readings stand side by side with the normal range and its source, as in the vitals flowsheet of Epic. A reading is never marked by color alone.
import { Button, Drawer, Tooltip } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { agencyToday, formatClock, formatDate, formatDateTime, zoned } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import type { RecordRow } from '../../../lib/types';
import { DataTable } from '../../../platform/DataTable';
import { Rows, type RowItem } from '../../../ui/Cards';
import { Panel, Status } from '../../../ui/Page';
import { useSize } from '../../../ui/size';
import { TimeChart } from '../../../ui/TimeChart';
import type { ChartView } from '../api';
import { line as facts, Quiet } from './kit';

interface Line { key: string; label: string; unit?: string; second?: string; growth?: 'weight' | 'height' | 'bmi' }
const LINES: Line[] = [
  { key: 'systolic', second: 'diastolic', label: 'Blood pressure', unit: 'mm Hg' }, { key: 'glucose', label: 'Glucose', unit: 'mg/dL' }, { key: 'a1c', label: 'A1c', unit: '%' }, { key: 'weight_lb', label: 'Weight', unit: 'lb', growth: 'weight' }, { key: 'bmi', label: 'BMI', growth: 'bmi' },
  { key: 'pulse', label: 'Pulse', unit: 'per minute' }, { key: 'oxygen_saturation', label: 'Oxygen saturation', unit: '%' }, { key: 'temperature_f', label: 'Temperature', unit: '°F' }, { key: 'respirations', label: 'Respirations', unit: 'per minute' }, { key: 'pain', label: 'Pain', unit: '0 to 10' }, { key: 'height_in', label: 'Height', unit: 'in', growth: 'height' },
];
const has = (v: unknown) => v !== null && v !== undefined && v !== '';
const words = (r: RecordRow, l: Line) => (has(r[l.key]) ? (l.second ? `${String(r[l.key])}/${has(r[l.second]) ? String(r[l.second]) : '?'}` : String(Number(r[l.key]))) : '');

/** Everything the two views ask of the readings. */
function read(chart: ChartView) {
  const v = chart.vitals; const range = (key: string) => v.ranges.find((r) => r.vital === key);
  const span = (key: string) => { const r = range(key); return r ? (r.low !== null && r.high !== null ? `${r.low} to ${r.high}` : r.high !== null ? `up to ${r.high}` : `from ${r.low}`) : ''; };
  return {
    v, lines: LINES.filter((l) => v.recent.some((r) => has(r[l.key]))), of: (l: Line) => v.recent.filter((r) => has(r[l.key])),
    flag: (r: RecordRow, l: Line) => v.readings[r.id]?.flags[l.key] ?? (l.second ? v.readings[r.id]?.flags[l.second] : undefined), share: (r: RecordRow, l: Line) => (l.growth ? v.readings[r.id]?.percentiles?.[l.growth] ?? null : null),
    normal: (l: Line) => { const a = range(l.key); const b = l.second ? range(l.second) : undefined; return a && b ? `${a.low}/${b.low} to ${a.high}/${b.high}` : span(l.key); },
    shade: (l: Line): [number, number] | null => { const a = range(l.key); return !l.second && a?.low != null && a.high != null ? [a.low, a.high] : null; },
    points: (key: string) => v.recent.filter((r) => has(r[key])).map((r) => ({ on: zoned(r.taken_at).format('YYYY-MM-DD'), value: Number(r[key]) })).reverse(),
  };
}
/** The last value of each measurement in one line each, what is outside the range first. */
export function readingLines(chart: ChartView): Array<{ key: string; label: string; value: string; flag?: 'low' | 'high' }> {
  const d = read(chart);
  return d.lines.map((l) => { const last = d.of(l)[0]!; return { key: l.key, label: l.label, value: [words(last, l), l.unit && !['per minute', '0 to 10'].includes(l.unit) ? l.unit : ''].filter(Boolean).join(' '), flag: d.flag(last, l) }; }).sort((a, b) => Number(Boolean(b.flag)) - Number(Boolean(a.flag)));
}
const Flag = ({ flag }: { flag?: 'low' | 'high' }) => (flag ? <Status tone="warn">{flag === 'high' ? 'High' : 'Low'}</Status> : null);

/** The last value of each measurement. What is outside the range stands first. */
export function LastReadings({ chart, onAdd, onEdit, all }: { chart: ChartView; onAdd?: () => void; onEdit: (r: RecordRow) => void; /** The address of the readings side by side. */ all: string }) {
  const d = read(chart); const [seen, setSeen] = useState<Line | null>(null);
  const rows = d.lines.map((l) => { const [last, before] = d.of(l); return { l, last: last!, before, flag: d.flag(last!, l) }; }).sort((a, b) => Number(Boolean(b.flag)) - Number(Boolean(a.flag)));
  const item = ({ l, last, before, flag }: (typeof rows)[number]): RowItem => {
    const share = d.share(last, l);
    return { key: l.key, title: <span className="mhl-name">{l.label}<Flag flag={flag} /></span>, note: facts(before ? `was ${words(before, l)} on ${formatDate(before.taken_at).replace(/, \d{4}$/, '')}` : 'First reading', share !== null && `percentile ${share}`), end: <b className="mhl-value">{words(last, l)}{l.unit && !['per minute', '0 to 10'].includes(l.unit) && <small> {l.unit}</small>}</b>, onClick: () => setSeen(l) };
  };
  const cut = rows.slice(0, Math.max(5, rows.filter((r) => r.flag).length)); const newest = chart.vitals.latest;
  return (
    <Panel title="Last readings" extra={onAdd && <Quiet onClick={onAdd}>Add vital signs</Quiet>}>
      {newest && <p className="mhl-more is-first">{formatDate(newest.taken_at) === formatDate(agencyToday()) ? `Today, ${formatClock(newest.taken_at)}` : formatDate(newest.taken_at)}</p>}
      <Rows label="Last readings" items={cut.map(item)} />
      <Link className="mb-all" to={all}>All readings side by side</Link>
      {seen && <OneReading chart={chart} line={seen} onClose={() => setSeen(null)} onEdit={(r) => { setSeen(null); onEdit(r); }} />}
    </Panel>
  );
}

/** One measurement over time: the chart, the normal range, and every value, which opens to be corrected. */
function OneReading({ chart, line: l, onClose, onEdit }: { chart: ChartView; line: Line; onClose: () => void; onEdit: (r: RecordRow) => void }) {
  const d = read(chart); const { personName } = useMeta(); const normal = d.normal(l); const points = d.points(l.key);
  return (
    <Drawer open size={560} title={l.unit ? `${l.label}, ${l.unit}` : l.label} onClose={onClose}>
      {new Set(points.map((p) => p.on)).size > 1 && <TimeChart label={`${l.label} over time`} lines={l.second ? [{ name: 'Systolic', points }, { name: 'Diastolic', points: d.points(l.second) }] : [{ name: l.label, points }]} range={d.shade(l)} />}
      {normal && <p className="mhl-more">Normal at this age: {normal}</p>}
      <Rows label={`${l.label}, every reading`} items={d.of(l).map((r) => ({ key: r.id, title: <span className="mhl-name">{words(r, l)}<Flag flag={d.flag(r, l)} /></span>, note: facts(formatDateTime(r.taken_at), personName(r.taken_by)), onClick: () => onEdit(r) }))} />
      <Sources chart={chart} />
    </Drawer>
  );
}

/** Where the normal ranges and the percentiles come from. */
function Sources({ chart }: { chart: ChartView }) {
  const v = chart.vitals; const d = read(chart); const from = d.lines.some((l) => d.normal(l)) ? [...new Set(v.ranges.map((r) => r.source))] : [];
  return (
    <>
      {from.length > 0 && <p className="mhl-more">Normal ranges: {from.join('; ')}.{!v.ranges_confirmed && <Tooltip title="An administrator changes or confirms the ranges under Admin, Health record."><span> Not confirmed by your agency.</span></Tooltip>}</p>}
      {v.growth_missing && <p className="mhl-more">{v.growth_missing === 'age' ? 'Percentiles start at 2 years.' : 'Percentiles need the sex at birth on the member’s record.'}</p>}
      {v.growth_source && <p className="mhl-more">Percentiles: {v.growth_source}.</p>}
    </>
  );
}

/** The readings side by side: one line per measurement, a column per reading. The heads of the columns open a reading to correct it. */
export function Vitals({ chart, onAdd, onEdit }: { chart: ChartView; onAdd?: () => void; onEdit: (r: RecordRow) => void }) {
  const d = read(chart); const v = d.v; const size = useSize(); const { personName } = useMeta(); const [chosen, setChosen] = useState<Line | null>(null); const today = agencyToday();
  const shown = v.recent.slice(0, size === 'phone' ? 1 : size === 'web' ? 5 : 3); const ranged = d.lines.some((l) => d.normal(l));
  const cell = (r: RecordRow, l: Line) => { if (!has(r[l.key])) return null; const flag = d.flag(r, l); const share = d.share(r, l); return <span className="mhl-cell"><span className={flag ? 'is-out' : undefined}>{words(r, l)}</span><Flag flag={flag} />{share !== null && <small>Percentile {share}</small>}</span>; };
  const when = (r: RecordRow) => { const on = formatDate(r.taken_at); return <Button type="link" size="small" onClick={() => onEdit(r)} aria-label={`Readings of ${formatDateTime(r.taken_at)}`}>{on === formatDate(today) ? `Today, ${formatClock(r.taken_at)}` : on}</Button>; };
  return (
    <>
      <Panel title="Vital signs" extra={onAdd && <Quiet onClick={onAdd}>Add vital signs</Quiet>}>
        {!d.lines.length ? <p className="mhl-none">No vital signs</p> : <>
          <DataTable<Line> rowKey="key" dataSource={d.lines} pagination={false} opens={{ run: setChosen }} columns={[
            { title: 'Measurement', key: 'l', render: (_, l) => <><b>{l.label}</b>{l.unit && <small className="mhl-unit">{l.unit}</small>}</> },
            ...shown.map((r) => ({ title: size === 'phone' ? formatDate(r.taken_at) : when(r), key: r.id, render: (_: unknown, l: Line) => cell(r, l) })),
            ...(ranged ? [{ title: 'Normal at this age', key: 'n', render: (_: unknown, l: Line) => d.normal(l) || null }] : []),
          ]} />
          <Sources chart={chart} />
        </>}
      </Panel>
      {v.recent.length > 0 && <Panel title="Every reading" count={v.recent.length}>
        <DataTable<RecordRow> opens={{ run: onEdit }} rowKey="id" dataSource={v.recent} pagination={{ pageSize: 20, hideOnSinglePage: true }} cards={['Readings']} columns={[{ title: 'Time taken', key: 't', render: (_, r) => <b>{formatDateTime(r.taken_at)}</b> }, { title: 'Readings', key: 'r', render: (_, r) => LINES.filter((l) => has(r[l.key])).map((l) => `${l.label} ${words(r, l)}`).join(', ') }, { title: 'By', key: 'b', render: (_, r) => personName(r.taken_by) }]} />
      </Panel>}
      {chosen && <OneReading chart={chart} line={chosen} onClose={() => setChosen(null)} onEdit={(r) => { setChosen(null); onEdit(r); }} />}
    </>
  );
}
