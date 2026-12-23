/* The one chart of the product. Every chart starts at the same left edge as its title and ends at the same right edge, where the
   scale or the value stands; the grid can be seen but stays behind the data; the same series always has the same color. Colors are
   checked for color blindness and contrast on both surfaces (tokens.css, --ss-chart-…), in fixed order, never repeated: from the
   eighth series on they are gray and named when pointed at. A mark that opens its records works with the keyboard too. */
import { useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import '../styles/chart.css';

export type ChartKind = 'bar' | 'column' | 'stacked_bar' | 'stacked_column' | 'line' | 'area' | 'pie' | 'donut' | 'funnel' | 'scatter';
export interface ChartPoint { x: string; y: number; series: string; /** Scatter only: where it stands along the horizontal scale. */ across?: number }
export interface ChartProps {
  kind: ChartKind; points: ChartPoint[]; height: number;
  /** The full value (tooltip) and its short form (scale, labels on marks). */
  words: (value: number) => string; short: (value: number) => string;
  /** The order along the scale, when a series may lack a figure for some of it. */
  order?: string[];
  /** Whole numbers only on the scale: people and tasks have no halves. */
  whole?: boolean; labels?: boolean; onPick?: (index: number) => void;
  /** Scatter: what the two scales measure. */
  axes?: [string, string]; acrossWords?: (value: number) => string;
}

const TICK = 12; const PER_LETTER = 6.6; const MAX_SERIES = 7;
const widthOf = (text: string) => Math.ceil(text.length * PER_LETTER);
const cut = (text: string, room: number) => (widthOf(text) <= room ? text : `${text.slice(0, Math.max(1, Math.floor(room / PER_LETTER) - 1)).trimEnd()}…`);

/** Round steps from zero (or from below it) to past the largest value. */
export function scaleOf(low: number, high: number, whole: boolean, wanted = 4): number[] {
  if (low === high) { if (high === 0) high = 1; else if (high > 0) low = 0; else high = 0; }
  const rough = (high - low) / wanted; const size = 10 ** Math.floor(Math.log10(rough));
  let step = [1, 2, 2.5, 5, 10].map((m) => m * size).find((s) => s >= rough * 0.999) ?? 10 * size;
  if (whole) step = Math.max(1, Math.ceil(step));
  const from = Math.floor(low / step) * step; const ticks: number[] = [];
  for (let i = 0; from + i * step < high + step * 0.999; i += 1) ticks.push(Number((from + i * step).toFixed(10)));
  return ticks;
}

interface Tip { x: number; y: number; title: string; rows: Array<{ series: string; value: string; color: string }> }
const plainColor = (index: number) => `is-c${index < MAX_SERIES ? index + 1 : 'rest'}`;
/** Steps of one thing (up to five) get one hue that grows stronger; the last step is always the strongest. */
const stepColor = (count: number) => (index: number) => `is-s${count < 2 ? 3 : count <= 5 ? Math.min(5, index + (count < 4 ? 2 : 1) + (count === 2 && index ? 1 : 0)) : Math.min(5, 1 + Math.floor((index * 5) / count))}`;
/** Series that say how long something has waited: "0-3 days", "31 to 60", "Over 14 days", "90+". */
const AGE = /^(?:current|(?:over|under|less than|more than)? ?\d+(?: ?(?:-|–|to) ?\d+)?\+? ?(?:days?|weeks?|months?|years?)?(?: or more)?)$/i;

export function Chart({ kind, points, height, words, short, order, whole = false, labels, onPick, axes, acrossWords = words }: ChartProps) {
  const frame = useRef<HTMLDivElement>(null); const [width, setWidth] = useState(0); const [tip, setTip] = useState<Tip | null>(null);
  useLayoutEffect(() => {
    const node = frame.current!; setWidth(Math.floor(node.clientWidth));
    const watch = new ResizeObserver(([entry]) => setWidth(Math.floor(entry!.contentRect.width))); watch.observe(node); return () => watch.disconnect();
  }, []);
  const round = kind === 'pie' || kind === 'donut'; const funnel = kind === 'funnel';
  const cats = useMemo(() => { const has = new Set(points.map((p) => p.x)); return order ? [...new Set(order)].filter((x) => has.has(x)) : [...has]; }, [points, order]);
  const series = useMemo(() => (round ? cats : [...new Set(points.map((p) => p.series))]), [points, cats, round]);
  const many = series.length > 1; const legend = many && kind !== 'funnel' && kind !== 'scatter';
  const colorClass = many && !round && series.every((s) => AGE.test(s)) ? stepColor(series.length) : plainColor;
  const seriesAt = new Map(series.map((s, i) => [s, i])); const catAt = new Map(cats.map((c, i) => [c, i]));
  const room = height - (legend ? 28 : 0);

  const pick = (index: number, name: string) => (onPick ? {
    role: 'button', tabIndex: 0, 'aria-label': name, className: 'can-open', onClick: () => onPick(index),
    onKeyDown: (e: KeyboardEvent) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onPick(index); } },
  } : {});
  const name = (p: ChartPoint) => `${p.x}${many && !round ? `, ${p.series}` : ''}: ${words(p.y)}`;
  const show = (x: number, y: number, cat: string) => setTip((was) => (was?.title === cat && was.x === x ? was : { x, y, title: cat, rows: points.filter((p) => p.x === cat).map((p) => ({ series: p.series, value: words(p.y), color: colorClass(seriesAt.get(p.series)!) })) }));

  let drawing: ReactNode = null; let tall = room; let track: ((x: number, y: number) => void) | null = null;
  if (width > 0 && points.length) {
    if (round) drawing = <Round {...{ points, width, room, donut: kind === 'donut', short, words, pick, name, setTip, labels }} />;
    else if (funnel) { tall = Math.max(room, points.length * 40); drawing = <FunnelRows {...{ points, width, height: tall, words, pick, name }} />; }
    else {
      const flat = kind === 'bar' || kind === 'stacked_bar'; const stacked = kind.startsWith('stacked') || (kind === 'area' && many);
      const sums = new Map<string, [number, number]>();
      if (stacked) for (const p of points) { const [neg, pos] = sums.get(p.x) ?? [0, 0]; sums.set(p.x, p.y < 0 ? [neg + p.y, pos] : [neg, pos + p.y]); }
      const values = stacked ? [...sums.values()].flat() : points.map((p) => p.y);
      const zero = kind !== 'scatter';
      const ticks = scaleOf(Math.min(zero ? 0 : Infinity, ...values), Math.max(zero ? 0 : -Infinity, ...values), whole);
      const [low, high] = [ticks[0]!, ticks.at(-1)!];
      const gutter = Math.max(40, ...ticks.map((t) => widthOf(short(t)) + 12), ...(flat && labels ? [...(stacked ? [...sums.values()].map(([a, b]) => a + b) : points.map((p) => p.y))].map((v) => widthOf(short(v)) + 12) : []));
      const W = Math.max(40, width - gutter);
      if (flat) {
        const inRow = stacked ? 1 : series.length; const bar = inRow > 1 ? (labels ? 11 : Math.max(5, Math.min(9, 26 / inRow))) : cats.length < 4 ? Math.max(12, Math.min(32, (room - 24) / cats.length / 3)) : 12; const apart = labels && inRow > 1 ? 4 : 2; const few = cats.length < 4 && inRow === 1; const row = Math.max(Math.min((room - 24) / cats.length, few ? 104 : 56), 20 + (bar + apart) * inRow + 6);
        // A bar that carries its own figure needs no scale below it.
        const plain = Boolean(labels) && !stacked; const H = Math.ceil(row * cats.length); tall = Math.max(Math.min(room, 140), H + (plain ? 4 : 24)); const at = (v: number) => ((v - low) / (high - low)) * W; const seen = new Map<string, [number, number]>();
        track = (_px, py) => { const i = Math.max(0, Math.min(cats.length - 1, Math.floor(py / row))); show(Math.min(W * 0.6, width - 200), row * i + row, cats[i]!); };
        // Few figures across a narrow plot: a tick whose words would touch the one before is left out.
        const written = ticks.reduce<number[]>((kept, t) => { const before = kept.at(-1); return before === undefined || at(t) - widthOf(short(t)) / 2 > at(before) + widthOf(short(before)) / 2 + 8 ? [...kept, t] : kept; }, []);
        drawing = (
          <>
            {ticks.filter((t) => !plain || t === 0).map((t) => <line key={t} className={t === 0 ? 'ch-base' : 'ch-grid'} x1={Math.round(at(t)) + 0.5} x2={Math.round(at(t)) + 0.5} y1={0} y2={H} />)}
            {!plain && written.map((t) => <text key={t} className="ch-tick" x={at(t)} y={H + 18} textAnchor={t === low ? 'start' : 'middle'}>{short(t)}</text>)}
            {cats.map((c, i) => <text key={c} className="ch-cat" x={0} y={row * i + 14}>{cut(c, width - 8)}</text>)}
            {points.map((p, index) => {
              const i = catAt.get(p.x)!; const k = seriesAt.get(p.series)!; let from = 0;
              if (stacked) { const s = seen.get(p.x) ?? [0, 0]; from = p.y < 0 ? s[0] : s[1]; seen.set(p.x, p.y < 0 ? [s[0] + p.y, s[1]] : [s[0], s[1] + p.y]); }
              const [a, b] = [at(from), at(from + p.y)].sort((m, n) => m - n) as [number, number]; const y = row * i + 20 + (stacked ? 0 : k * (bar + apart)); const gap = stacked && a > at(0) ? 1 : 0; const w = Math.max(p.y === 0 ? 0 : 1.5, b - a - gap); const r = Math.min(3, w);
              const ends = !stacked || Math.abs(from + p.y) >= Math.abs(p.y < 0 ? sums.get(p.x)![0] : sums.get(p.x)![1]) - 1e-9;
              const shape = p.y >= 0 && ends ? `M${a + gap} ${y}h${w - r}q${r} 0 ${r} ${r}v${bar - 2 * r}q0 ${r} ${-r} ${r}h${r - w}z` : `M${a + gap} ${y}h${w}v${bar}h${-w}z`;
              return <g key={index} {...pick(index, name(p))}><path className={`ch-mark ${colorClass(k)}`} d={shape} />{labels && !stacked && <text className="ch-value" x={width} y={y + bar / 2 + 4} textAnchor="end">{short(p.y)}</text>}</g>;
            })}
            {labels && stacked && cats.map((c, i) => <text key={c} className="ch-value" x={width} y={row * i + 20 + bar / 2 + 4} textAnchor="end">{short(sums.get(c)![0] + sums.get(c)![1])}</text>)}
          </>
        );
      } else {
        const top = labels ? 20 : 8; const H = tall - 24; const at = (v: number) => top + (H - top) * (1 - (v - low) / (high - low));
        const grid = ticks.map((t) => <g key={t}><line className={t === 0 ? 'ch-base' : 'ch-grid'} x1={0} x2={W} y1={Math.round(at(t)) + 0.5} y2={Math.round(at(t)) + 0.5} /><text className="ch-tick" x={width} y={at(t) + 4} textAnchor="end">{short(t)}</text></g>);
        if (kind === 'scatter') {
          const across = points.map((p) => p.across ?? 0); const marks = scaleOf(Math.min(...across), Math.max(...across), false); const [l, h] = [marks[0]!, marks.at(-1)!]; const ax = (v: number) => 6 + ((v - l) / (h - l)) * (W - 12);
          drawing = (
            <>
              {grid}{marks.map((t) => <text key={t} className="ch-tick" x={ax(t)} y={H + 18} textAnchor={t === l ? 'start' : 'middle'}>{short(t)}</text>)}
              {points.map((p, index) => <g key={index} {...pick(index, `${p.x}: ${words(p.y)}`)} onPointerEnter={() => setTip({ x: ax(p.across ?? 0), y: at(p.y), title: p.x, rows: [{ series: axes?.[0] ?? '', value: acrossWords(p.across ?? 0), color: plainColor(0) }, { series: axes?.[1] ?? '', value: words(p.y), color: plainColor(0) }] })}><circle className="ch-ring is-c1" cx={ax(p.across ?? 0)} cy={at(p.y)} r={5} /></g>)}
            </>
          );
        } else {
          const lined = kind === 'line' || kind === 'area'; const band = W / cats.length; const mid = (i: number) => (lined ? (cats.length === 1 ? W / 2 : 6 + ((W - 12) / (cats.length - 1)) * i) : band * i + band / 2);
          const space = lined ? W / Math.max(1, cats.length - 1) : band; const every = Math.max(1, Math.ceil((Math.max(...cats.map((c) => Math.min(widthOf(c), 90))) + 10) / space));
          const names = cats.map((c, i) => ((cats.length - 1 - i) % every ? null : <text key={c} className="ch-tick" x={mid(i)} y={H + 18} textAnchor={lined && i === 0 && cats.length > 1 ? 'start' : lined && i === cats.length - 1 && cats.length > 1 ? 'end' : 'middle'} dx={lined && i === 0 ? -6 : lined && i === cats.length - 1 ? 6 : 0}>{cut(c, every * space)}</text>));
          track = (px) => { const i = Math.max(0, Math.min(cats.length - 1, lined ? Math.round((px - 6) / (cats.length > 1 ? (W - 12) / (cats.length - 1) : W)) : Math.floor(px / band))); show(mid(i), at(Math.max(...points.filter((p) => p.x === cats[i]).map((p) => p.y))), cats[i]!); };
          if (lined) {
            const below = new Map<string, number>();
            const lines = series.map((s, k) => {
              const own = cats.map((c) => points.findIndex((p) => p.x === c && p.series === s));
              const spots = own.map((index, i) => { if (index < 0) return null; const from = stacked ? below.get(cats[i]!) ?? 0 : 0; const to = from + points[index]!.y; if (stacked) below.set(cats[i]!, to); return { x: mid(i), y: at(to), base: at(from), index }; });
              // A period without a figure is a gap, not a line drawn through it.
              const runs: Array<Array<NonNullable<(typeof spots)[number]>>> = [[]]; for (const p of spots) { if (p) runs.at(-1)!.push(p); else if (runs.at(-1)!.length) runs.push([]); }
              return (
                <g key={s}>
                  {kind === 'area' && runs.map((r, n) => r.length > 1 && <path key={n} className={`ch-area ${colorClass(k)}${many ? ' is-solid' : ''}`} d={`M${r.map((p) => `${p.x} ${p.y}`).join('L')}L${[...r].reverse().map((p) => `${p.x} ${p.base}`).join('L')}Z`} />)}
                  {runs.map((r, n) => r.length > 1 && <path key={n} className={`ch-line ${colorClass(k)}`} d={`M${r.map((p) => `${p.x} ${p.y}`).join('L')}`} />)}
                  {spots.map((p, i) => p && <g key={i} {...pick(p.index, name(points[p.index]!))}><circle className={`ch-ring ${colorClass(k)}${i === spots.length - 1 || runs.some((r) => r.length === 1 && r[0] === p) ? '' : ' is-small'}`} cx={p.x} cy={p.y} r={i === spots.length - 1 ? 4.5 : 3.5} /></g>)}
                </g>
              );
            });
            const end = !many && points.at(-1); drawing = <>{grid}{names}{lines}{end && <text className="ch-value" x={mid(cats.length - 1) + 6} y={Math.max(12, at(end.y) - 11)} textAnchor="end">{short(end.y)}</text>}</>;
          } else {
            const inBand = stacked ? 1 : series.length; const bar = Math.max(2, Math.min(inBand > 1 ? 22 : 36, (band * (inBand > 1 ? 0.76 : 0.56) - (inBand - 1) * 2) / inBand)); const seen = new Map<string, [number, number]>();
            const fits = labels && (inBand === 1 || stacked) && band > 24; const plain = fits && !stacked;
            drawing = (
              <>
                {plain ? <line className="ch-base" x1={0} x2={width} y1={Math.round(at(0)) + 0.5} y2={Math.round(at(0)) + 0.5} /> : grid}{names}
                {points.map((p, index) => {
                  const i = catAt.get(p.x)!; const k = seriesAt.get(p.series)!; let from = 0;
                  if (stacked) { const s = seen.get(p.x) ?? [0, 0]; from = p.y < 0 ? s[0] : s[1]; seen.set(p.x, p.y < 0 ? [s[0] + p.y, s[1]] : [s[0], s[1] + p.y]); }
                  const [a, b] = [at(from), at(from + p.y)].sort((m, n) => m - n) as [number, number]; const x = mid(i) - (bar * inBand + (inBand - 1) * 2) / 2 + (stacked ? 0 : k * (bar + 2)); const gap = stacked && from !== 0 ? 1 : 0; const h = Math.max(p.y === 0 ? 0 : 1.5, b - a - gap); const r = Math.min(3, h, bar / 2);
                  const ends = !stacked || Math.abs(from + p.y) >= Math.abs(p.y < 0 ? sums.get(p.x)![0] : sums.get(p.x)![1]) - 1e-9;
                  const shape = p.y >= 0 && ends ? `M${x} ${a + h}v${r - h}q0 ${-r} ${r} ${-r}h${bar - 2 * r}q${r} 0 ${r} ${r}v${h - r}z` : `M${x} ${a}h${bar}v${h}h${-bar}z`;
                  return <g key={index} {...pick(index, name(p))}><path className={`ch-mark ${colorClass(k)}`} d={shape} />{fits && !stacked && <text className="ch-value" x={mid(i)} y={(p.y < 0 ? at(0) : a) - 6} textAnchor="middle">{short(p.y)}</text>}</g>;
                })}
                {fits && stacked && cats.map((c, i) => <text key={c} className="ch-value" x={mid(i)} y={at(sums.get(c)![1]) - 6} textAnchor="middle">{short(sums.get(c)![0] + sums.get(c)![1])}</text>)}
              </>
            );
          }
        }
      }
    }
  }
  const tipWide = tip ? Math.min(240, Math.max(120, 28 + Math.max(widthOf(tip.title), ...tip.rows.map((r) => widthOf(`${many && !round ? r.series : ''} ${r.value}`) + 24)))) : 0; const tipTall = tip ? 34 + Math.min(tip.rows.length, 9) * 20 : 0;
  return (
    <figure className={`ch${onPick ? ' opens' : ''}`}>
      {legend && <div className="ch-legend">{series.slice(0, MAX_SERIES).map((s, i) => <span key={s}><i className={`${colorClass(i)}${kind === 'line' ? ' is-line' : ''}`} />{s}</span>)}{series.length > MAX_SERIES && <span><i className="is-crest" />{series.length - MAX_SERIES} more</span>}</div>}
      <div ref={frame} className="ch-plot" onPointerLeave={() => setTip(null)}>
        {width > 0 && (
          <svg width={width} height={tall} fontSize={TICK} onPointerMove={track ? (e) => { const at = e.currentTarget.getBoundingClientRect(); track!(e.clientX - at.left, e.clientY - at.top); } : undefined}>
            {drawing}
            {tip && (
              <foreignObject className="ch-tip-at" x={Math.max(0, Math.min(width - tipWide, tip.x + 10))} y={Math.max(0, Math.min(tall - tipTall, tip.y - tipTall / 2))} width={tipWide} height={tipTall}>
                <div className="ch-tip"><b>{tip.title}</b>{tip.rows.slice(0, 9).map((r, i) => <span key={i}>{(many || kind === 'scatter') && <><i className={r.color} /><em>{round ? '' : r.series}</em></>}<strong>{r.value}</strong></span>)}</div>
              </foreignObject>
            )}
          </svg>
        )}
      </div>
    </figure>
  );
}

type Pick = (index: number, name: string) => object;
function Round({ points, width, room, donut, short, words, pick, name, setTip, labels }: { points: ChartPoint[]; width: number; room: number; donut: boolean; short: (v: number) => string; words: (v: number) => string; pick: Pick; name: (p: ChartPoint) => string; setTip: (t: Tip | null) => void; labels?: boolean }) {
  const total = points.reduce((sum, p) => sum + Math.max(0, p.y), 0) || 1; const R = Math.max(30, Math.min(width / 2 - 44, room / 2 - (labels === false ? 4 : 20))); const inner = donut ? R * 0.62 : 0; const [cx, cy] = [Math.min(width / 2, R + 44), room / 2]; const turns = points.map((_, i) => -Math.PI / 2 + (points.slice(0, i).reduce((sum, p) => sum + Math.max(0, p.y), 0) / total) * Math.PI * 2);
  return (
    <>
      {points.map((p, i) => {
        const share = Math.max(0, p.y) / total; const a = turns[i]!; const b = a + share * Math.PI * 2; const m = (a + b) / 2; const spot = (r: number, t: number) => `${cx + r * Math.cos(t)} ${cy + r * Math.sin(t)}`;
        const whole = share > 0.9999; const big = b - a > Math.PI ? 1 : 0; const back = inner ? `L${spot(inner, b)}A${inner} ${inner} 0 ${big} 0 ${spot(inner, a)}Z` : `L${cx} ${cy}Z`;
        return (
          <g key={i} {...pick(i, name(p))} onPointerEnter={() => setTip({ x: cx + R * 0.7 * Math.cos(m), y: cy + R * 0.7 * Math.sin(m), title: p.x, rows: [{ series: '', value: `${words(p.y)} (${Math.round(share * 100)}%)`, color: plainColor(i) }] })}>
            {whole ? <circle className={`ch-whole ${plainColor(i)}`} cx={cx} cy={cy} r={inner ? (R + inner) / 2 : R / 2} strokeWidth={inner ? R - inner : R} /> : share > 0 && <path className={`ch-mark ch-slice ${plainColor(i)}`} d={`M${spot(R, a)}A${R} ${R} 0 ${big} 1 ${spot(R, b)}${back}`} />}
            {labels !== false && share > 0.03 && <text className="ch-value" x={cx + (R + 12) * Math.cos(m)} y={cy + (R + 12) * Math.sin(m) + 4} textAnchor={Math.cos(m) > 0.2 ? 'start' : Math.cos(m) < -0.2 ? 'end' : 'middle'}>{short(p.y)}</text>}
          </g>
        );
      })}
      {donut && <text className="ch-total" x={cx} y={cy + 7} textAnchor="middle">{short(total)}</text>}
    </>
  );
}

/** Steps of a process as bars from the same left edge, each with its share of the first. */
function FunnelRows({ points, width, height, words, pick, name }: { points: ChartPoint[]; width: number; height: number; words: (v: number) => string; pick: Pick; name: (p: ChartPoint) => string }) {
  const most = Math.max(1, ...points.map((p) => p.y)); const row = Math.min(56, height / points.length); const gutter = Math.max(...points.map((p) => widthOf(words(p.y)))) + 56;
  return <>{points.map((p, i) => <g key={i} {...pick(i, name(p))}><text className="ch-cat" x={0} y={row * i + 14}>{cut(p.x, width - 8)}</text><rect className="ch-track" x={0} y={row * i + 20} width={width - gutter} height={12} rx={3} /><rect className="ch-mark is-c1" x={0} y={row * i + 20} width={Math.max(2, (p.y / most) * (width - gutter))} height={12} rx={3} /><text className="ch-value" x={width} y={row * i + 30} textAnchor="end">{words(p.y)}{points[0]!.y > 0 ? `, ${Math.round((p.y / points[0]!.y) * 100)}%` : ''}</text></g>)}</>;
}
