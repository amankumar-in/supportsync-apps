// Vital signs as a flowsheet: one line per measurement, the latest readings side by side, the normal range with its source, and the chart of the chosen
// line. A reading outside the range is marked with a word, never by color alone. Precedent: the vitals flowsheet of Epic.
import { EmptyRow } from '../../../platform/TabParts';
import { Button, Drawer, Tooltip } from 'antd';
import { useState } from 'react';
import { agencyToday, formatClock, formatDate, formatDateTime, zoned } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import type { RecordRow } from '../../../lib/types';
import { DataTable } from '../../../platform/DataTable';
import { Icon } from '../../../ui/Icon';
import { MoreActions, Section } from '../../../ui/Page';
import { useSize } from '../../../ui/size';
import { TimeChart } from '../../../ui/TimeChart';
import type { ChartView } from '../api';

interface Line { key: string; label: string; unit?: string; second?: string; growth?: 'weight' | 'height' | 'bmi' }
const LINES: Line[] = [
  { key: 'systolic', second: 'diastolic', label: 'Blood pressure', unit: 'mm Hg' }, { key: 'pulse', label: 'Pulse', unit: 'per minute' }, { key: 'respirations', label: 'Respirations', unit: 'per minute' }, { key: 'temperature_f', label: 'Temperature', unit: '°F' }, { key: 'oxygen_saturation', label: 'Oxygen saturation', unit: '%' },
  { key: 'weight_lb', label: 'Weight', unit: 'lb', growth: 'weight' }, { key: 'height_in', label: 'Height', unit: 'in', growth: 'height' }, { key: 'bmi', label: 'BMI', growth: 'bmi' }, { key: 'pain', label: 'Pain', unit: '0 to 10' }, { key: 'glucose', label: 'Glucose', unit: 'mg/dL' }, { key: 'a1c', label: 'A1c', unit: '%' },
];
const has = (v: unknown) => v !== null && v !== undefined && v !== '';
const words = (r: RecordRow, l: Line) => (has(r[l.key]) ? (l.second ? `${String(r[l.key])}/${has(r[l.second]) ? String(r[l.second]) : '?'}` : String(Number(r[l.key]))) : '');

export function Vitals({ chart, onAdd, onEdit }: { chart: ChartView; onAdd: () => void; onEdit: (r: RecordRow) => void }) {
  const { can, personName } = useMeta(); const v = chart.vitals; const size = useSize(); const [chosen, setChosen] = useState<string | null>(null); const [all, setAll] = useState(false); const shown = v.recent.slice(0, size === 'phone' ? 1 : size === 'tablet' ? 3 : 5);
  const lines = LINES.filter((l) => v.recent.some((r) => has(r[l.key]))); const line = lines.find((l) => l.key === chosen); const today = agencyToday();
  const range = (key: string) => v.ranges.find((r) => r.vital === key); const span = (key: string) => { const r = range(key); return r ? (r.low !== null && r.high !== null ? `${r.low} to ${r.high}` : r.high !== null ? `up to ${r.high}` : `from ${r.low}`) : ''; };
  const normal = (l: Line) => (l.second && range(l.key) && range(l.second) ? `${range(l.key)!.low}/${range(l.second)!.low} to ${range(l.key)!.high}/${range(l.second)!.high}` : span(l.key)); const ranged = lines.some((l) => normal(l)); const sources = ranged ? [...new Set(v.ranges.map((r) => r.source))] : [];
  const cell = (r: RecordRow, l: Line) => { const flag = v.readings[r.id]?.flags[l.key] ?? (l.second ? v.readings[r.id]?.flags[l.second] : undefined); const share = l.growth ? v.readings[r.id]?.percentiles?.[l.growth] : null; return has(r[l.key]) ? <span className={flag ? 'hr-out' : undefined}>{words(r, l)}{flag && <small>{flag === 'high' ? 'High' : 'Low'}</small>}{share != null && <small className="hr-share">Percentile {share}</small>}</span> : null; };
  const when = (r: RecordRow) => { const day = formatDate(r.taken_at); return <Button type="link" size="small" onClick={() => onEdit(r)} aria-label={`Readings of ${formatDateTime(r.taken_at)}`}>{day === formatDate(today) ? `Today, ${formatClock(r.taken_at)}` : day}</Button>; };
  const points = (key: string) => v.recent.filter((r) => has(r[key])).map((r) => ({ on: zoned(r.taken_at).format('YYYY-MM-DD'), value: Number(r[key]) })).reverse();
  if (!v.recent.length) return <EmptyRow name="Vital signs" state="None recorded" items={can('vital_sign.create') ? [{ key: 'add', label: 'Add vital signs', onClick: onAdd }] : []} />;
  return (
    <Section title="Vital signs" extra={<span className="hr-acts"><MoreActions items={v.recent.length ? [{ key: 'all', label: 'All readings', onClick: () => setAll(true) }] : []} />{can('vital_sign.create') && <Button type="text" icon={<Icon name="plus" />} onClick={onAdd}>Add vital signs</Button>}</span>}>
      {!lines.length ? <p className="hr-none">No vital signs</p> : (
        <>
          <DataTable<Line> rowKey="key" dataSource={lines} pagination={false} opens={{ run: (l) => setChosen(l.key === chosen ? null : l.key) }} rowClassName={(l) => (l.key === chosen ? 'is-chosen' : '')} columns={[
            { title: 'Measurement', key: 'l', render: (_, l) => <><b>{l.label}</b>{l.unit && <span className="hr-unit">{l.unit}</span>}</> },
            ...shown.map((r) => ({ title: size === 'phone' ? formatDate(r.taken_at) : when(r), key: r.id, render: (_: unknown, l: Line) => cell(r, l) })),
            ...(ranged ? [{ title: 'Normal at this age', key: 'n', render: (_: unknown, l: Line) => (normal(l) ? <span className="hr-normal">{normal(l)}</span> : null) }] : []),
          ]} />
          {line && <div className="hr-chart"><h3>{line.label}{line.unit && `, ${line.unit}`}</h3>{new Set(points(line.key).map((p) => p.on)).size > 1 ? <TimeChart label={`${line.label} over time`} lines={line.second ? [{ name: 'Systolic', points: points(line.key) }, { name: 'Diastolic', points: points(line.second) }] : [{ name: line.label, points: points(line.key) }]} range={!line.second && range(line.key)?.low != null && range(line.key)?.high != null ? [range(line.key)!.low!, range(line.key)!.high!] : null} /> : <p>One day of readings so far.</p>}</div>}
          {sources.length > 0 && <p className="hr-source">Normal ranges: {sources.join('; ')}. <Tooltip title="An administrator changes or confirms the ranges under Admin, Health record."><span className="hr-unconfirmed">{v.ranges_confirmed ? null : 'Not confirmed by your agency.'}</span></Tooltip></p>}
          {v.growth_missing && <p className="hr-source">{v.growth_missing === 'age' ? 'Percentiles start at 2 years.' : 'Percentiles need the sex at birth on the member’s record.'}</p>}
          {v.growth_source && <p className="hr-source">Percentiles: {v.growth_source}.</p>}
        </>
      )}
      {all && <Drawer open size={640} title="All readings" onClose={() => setAll(false)}><DataTable<RecordRow> opens={{ run: (r) => { setAll(false); onEdit(r); } }} rowKey="id" dataSource={v.recent} pagination={{ pageSize: 20, hideOnSinglePage: true }} cards={['Readings']} columns={[{ title: 'Time taken', key: 't', render: (_, r) => <b>{formatDateTime(r.taken_at)}</b> }, { title: 'Readings', key: 'r', render: (_, r) => LINES.filter((l) => has(r[l.key])).map((l) => `${l.label} ${words(r, l)}`).join(', ') }, { title: 'By', key: 'b', render: (_, r) => personName(r.taken_by) }]} /></Drawer>}
    </Section>
  );
}
