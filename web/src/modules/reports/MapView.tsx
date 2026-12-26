// Figures by county on the map of California: five steps of one color, each with its range in words, the figure written where it fits. A county opens its records.
// Precedent: Looker's static map (regions). Nothing smaller than a county is drawn, so a map never points at where a person lives.
import { useMemo, useState } from 'react';
import { california, X, Y } from '../directory/shapes';
import type { GridRow, ReportResult } from './api';
import { formatCompact, formatMeasure, isHidden } from './format';
import type { DrillTarget } from './ReportChart';

const STEPS = 5;
const plain = (name: string) => name.toLowerCase().replace(/ county$/, '').trim();

export function MapView({ result, measure, height, onDrill }: { result: ReportResult; measure?: string; height: number; onDrill?: (target: DrillTarget) => void }) {
  const { counties, around } = useMemo(() => california(), []); const [over, setOver] = useState<string | null>(null);
  const index = Math.max(0, result.measures.findIndex((m) => m.id === measure)); const meta = result.measures[index];
  const rows = result.rows.filter((r) => !r.total && r.level === 1); const byCounty = new Map(rows.map((r) => [plain(r.labels[0] ?? ''), r])); const known = new Set(counties.map((c) => plain(c.n)));
  const value = (r: GridRow | undefined) => { const cell = r?.cells.total; const v = cell && !isHidden(cell, index) ? cell.v[index] : null; return typeof v === 'number' ? v : null; };
  const most = Math.max(0, ...rows.filter((r) => known.has(plain(r.labels[0] ?? ''))).map((r) => value(r) ?? 0)); const whole = (meta?.decimals ?? 0) === 0 && most >= STEPS && meta?.format !== 'percent';
  const steps = Math.min(STEPS, whole || most > 1 ? STEPS : 1); const edge = (i: number) => (whole ? Math.ceil((most * i) / steps) : (most * i) / steps);
  const stepOf = (v: number) => { for (let i = 1; i <= steps; i += 1) if (v <= edge(i)) return i; return steps; };
  // Not on the map: no county on file, or a value that is no county. Said under it, so that the figures add up.
  const elsewhere = rows.filter((r) => !known.has(plain(r.labels[0] ?? '')) && value(r) !== null); const said = (r: GridRow | undefined) => (r && isHidden(r.cells.total, index) ? 'Not shown' : formatMeasure(value(r) ?? 0, meta));
  const open = (r: GridRow) => onDrill?.({ rows: r.keys, cols: [], measure: meta?.id, label: r.labels[0] ?? '' }); const tall = Math.max(260, height - 24); const scale = 1130 / tall;
  return (
    <div className="rp-map">
      <svg viewBox={`${X(-124.6)} ${Y(42.1)} 940 1130`} height={tall} role="group" aria-label={meta?.label}>
        <g className="rd-around">{around.map((s) => <path key={s.n} d={s.d} />)}</g>
        {counties.map((s) => {
          const row = byCounty.get(plain(s.n)); const v = value(row); const name = `${s.n}: ${said(row)}`;
          return (
            <g key={s.n} onPointerEnter={() => setOver(s.n)} onPointerLeave={() => setOver(null)} className={`${v ? `is-s${stepOf(v)}` : 'is-empty'}${row && v && onDrill ? ' can-open l-press' : ''}`} {...(row && v && onDrill ? { role: 'button', tabIndex: 0, 'aria-label': name, onFocus: () => setOver(s.n), onBlur: () => setOver(null), onClick: () => open(row), onKeyDown: (e: React.KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(row); } } } : {})}>
              <title>{name}</title><path className="rp-county" d={s.d} vectorEffect="non-scaling-stroke" />
            </g>
          );
        })}
        <g className="rp-map-values" fontSize={12 * scale} aria-hidden>{counties.map((s) => { const v = value(byCounty.get(plain(s.n))); const words = v ? formatCompact(v, meta?.format) : ''; return v && s.size / scale > words.length * 8 ? <text key={s.n} className={stepOf(v) > 2 ? 'is-light' : undefined} x={s.at[0]} y={s.at[1] + 4 * scale} textAnchor="middle">{words}</text> : null; })}</g>
      </svg>
      <div className="rp-map-side">
        <p aria-live="polite"><b>{over ?? meta?.label}</b>{over && <span>{said(byCounty.get(plain(over)))}</span>}</p>
        {most > 0 && <ul>{Array.from({ length: steps }, (_, i) => <li key={i}><i className={`is-s${i + 1}`} />{whole ? `${formatMeasure(i ? edge(i) + 1 : 1, meta)} to ${formatMeasure(edge(i + 1), meta)}` : `Up to ${formatMeasure(edge(i + 1), meta)}`}</li>).reverse()}</ul>}
        {elsewhere.map((r) => <p key={r.id}>{onDrill && value(r) ? <button type="button" className="ss-rt-drill" onClick={() => open(r)}>{r.labels[0]}: {said(r)}</button> : `${r.labels[0]}: ${said(r)}`}</p>)}
      </div>
    </div>
  );
}
