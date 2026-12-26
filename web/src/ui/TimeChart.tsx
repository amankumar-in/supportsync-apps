/* Measurements of one person over time: scores, weight, blood pressure. The dates stand where they fell, so a long pause looks like one. What happened in
   between (a new care plan, a hospital stay) is a numbered line, named under the chart. The same edges, grid and colors as ui/Chart.tsx. */
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { formatDate } from '../lib/format';
import { scaleOf } from './Chart';
import '../styles/chart.css';

export interface TimePoint { /** YYYY-MM-DD */ on: string; value: number; /** What the value means, such as "Moderate". */ means?: string | null }
export interface TimeEvent { on: string; label: string }
export interface TimeChartProps {
  /** One line each; up to three, such as the upper and lower blood pressure. */ lines: Array<{ name: string; points: TimePoint[] }>; events?: TimeEvent[]; height?: number;
  words?: (value: number) => string; /** Whole numbers only on the scale. */ whole?: boolean; /** A normal range, shaded. */ range?: [number, number] | null; label: string;
}
const DAY = 86_400_000; const at = (on: string) => Date.parse(`${on.slice(0, 10)}T00:00:00Z`) / DAY; const back = (n: number) => new Date(Math.round(n) * DAY).toISOString().slice(0, 10);
const short = (on: string, year: boolean) => new Date(`${on}T00:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', ...(year ? { year: 'numeric' } : { day: 'numeric' }) });

export function TimeChart({ lines, events = [], height = 180, words = String, whole = false, range, label }: TimeChartProps) {
  const frame = useRef<HTMLDivElement>(null); const [width, setWidth] = useState(0); const [tip, setTip] = useState<{ x: number; y: number; on: string } | null>(null);
  useLayoutEffect(() => { const node = frame.current!; setWidth(Math.floor(node.clientWidth)); const watch = new ResizeObserver(([e]) => setWidth(Math.floor(e!.contentRect.width))); watch.observe(node); return () => watch.disconnect(); }, []);
  const all = useMemo(() => lines.flatMap((l) => l.points), [lines]); const dates = useMemo(() => [...new Set(all.map((p) => p.on.slice(0, 10)))].sort(), [all]);
  const marks = useMemo(() => [...events].sort((a, b) => (a.on < b.on ? -1 : 1)).filter((e) => dates.length && e.on >= dates[0]! && e.on <= dates.at(-1)!), [events, dates]);
  if (!all.length) return null;
  const from = at(dates[0]!); const to = Math.max(at(dates.at(-1)!), from + 1); const values = [...all.map((p) => p.value), ...(range ?? [])]; const ticks = scaleOf(Math.min(...values), Math.max(...values), whole, 3); const [low, high] = [ticks[0]!, ticks.at(-1)!];
  const gutter = Math.max(36, ...ticks.map((t) => words(t).length * 6.6 + 12)); const W = Math.max(40, width - gutter); const H = height - 24; const top = marks.length ? 22 : 8;
  const x = (on: string) => 6 + ((at(on) - from) / (to - from)) * (W - 12); const y = (v: number) => top + (H - top) * (1 - (v - low) / (high - low || 1));
  const long = to - from > 400; const count = Math.min(5, Math.max(2, Math.floor(W / 110))); const names = dates.length === 1 ? [dates[0]!] : Array.from({ length: count }, (_, i) => back(from + ((to - from) * i) / (count - 1)));
  const near = (px: number) => { const on = dates.reduce((best, d) => (Math.abs(x(d) - px) < Math.abs(x(best) - px) ? d : best)); setTip({ x: x(on), y: Math.min(...lines.flatMap((l) => l.points.filter((p) => p.on.slice(0, 10) === on).map((p) => y(p.value)))), on }); };
  const shown = tip ? lines.flatMap((l, i) => l.points.filter((p) => p.on.slice(0, 10) === tip.on).map((p) => ({ i, name: l.name, p }))) : [];
  const spoken = lines.map((l) => `${l.name}: ${l.points.map((p) => `${formatDate(p.on)}, ${words(p.value)}${p.means ? `, ${p.means}` : ''}`).join('; ')}`).join('. ');
  return (
    <figure className="ch" aria-label={label}>
      {lines.length > 1 && <div className="ch-legend">{lines.map((l, i) => <span key={l.name}><i className={`is-c${i + 1} is-line`} />{l.name}</span>)}</div>}
      <div ref={frame} className="ch-plot l-min0 l-rel" onPointerLeave={() => setTip(null)}>
        {width > 0 && <svg width={width} height={height} fontSize={12} role="img" aria-label={spoken} onPointerMove={(e) => near(e.clientX - e.currentTarget.getBoundingClientRect().left)}>
          {range && <rect className="ch-range" x={0} width={W} y={y(range[1])} height={Math.max(0, y(range[0]) - y(range[1]))} />}
          {ticks.map((t, i) => <g key={t}><line className={i === 0 ? 'ch-base' : 'ch-grid'} x1={0} x2={W} y1={Math.round(y(t)) + 0.5} y2={Math.round(y(t)) + 0.5} /><text className="ch-tick" x={width} y={y(t) + 4} textAnchor="end">{words(t)}</text></g>)}
          {[...new Set(names)].map((d, i, list) => <text key={d} className="ch-tick" x={list.length === 1 ? x(d) : i === 0 ? 0 : i === list.length - 1 ? W : x(d)} y={H + 18} textAnchor={i === 0 ? 'start' : i === list.length - 1 ? 'end' : 'middle'}>{short(d, long)}</text>)}
          {marks.map((m, i) => <g key={i}><line className="ch-event" x1={x(m.on)} x2={x(m.on)} y1={top} y2={H} /><circle className="ch-event-at" cx={x(m.on)} cy={10} r={8} /><text className="ch-event-no" x={x(m.on)} y={14} textAnchor="middle">{i + 1}</text></g>)}
          {lines.map((l, i) => { const own = [...l.points].sort((a, b) => (a.on < b.on ? -1 : 1)); return <g key={l.name}>{own.length > 1 && <path className={`ch-line is-c${i + 1}`} d={`M${own.map((p) => `${x(p.on)} ${y(p.value)}`).join('L')}`} />}{own.map((p, k) => <circle key={k} className={`ch-ring is-c${i + 1}`} cx={x(p.on)} cy={y(p.value)} r={4.5} />)}{lines.length === 1 && own.length > 0 && <text className="ch-value" x={x(own.at(-1)!.on) - (own.length > 1 ? 0 : -10)} y={Math.max(top + 4, y(own.at(-1)!.value) - 11)} textAnchor={own.length > 1 ? 'end' : 'start'}>{words(own.at(-1)!.value)}</text>}</g>; })}
          {tip && <foreignObject className="ch-tip-at" x={Math.max(0, Math.min(width - 200, tip.x + 10))} y={Math.max(0, Math.min(height - 34 - shown.length * 20, tip.y - 20))} width={200} height={34 + shown.length * 20}>
            <div className="ch-tip"><b>{formatDate(tip.on)}</b>{shown.map(({ i, name, p }, k) => <span key={k}><i className={`is-c${i + 1}`} /><em>{p.means || name}</em><strong>{words(p.value)}</strong></span>)}</div></foreignObject>}
        </svg>}
      </div>
      {marks.length > 0 && <ol className="ch-events">{marks.map((m, i) => <li key={i}><b>{i + 1}</b>{m.label}<span>{formatDate(m.on)}</span></li>)}</ol>}
    </figure>
  );
}
