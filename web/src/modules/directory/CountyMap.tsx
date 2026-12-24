// Where the listings are: the counties of California, drawn from our own file, so no address and no search ever goes to a map service. Listings of one ZIP code are one mark with their number.
// Precedents: Google Maps (list beside the map, plus and minus at the edge), findhelp. County outlines: U.S. Census Bureau (public domain) through us-atlas.
import { Button } from 'antd';
import { useMemo, useRef, useState, type PointerEvent } from 'react';
import { count } from '../../lib/format';
import { Icon } from '../../ui/Icon';
import outlines from './california.json';
import type { Mark } from './data';

const FLAT = Math.cos((36.5 * Math.PI) / 180); const X = (lon: number) => (lon + 125) * FLAT * 100; const Y = (lat: number) => (43 - lat) * 100;
interface Shape { n: string; d: string; at: [number, number]; size: number }
const shape = ({ n, p }: { n: string; p: number[][] }): Shape => {
  let big = 0; let at: [number, number] = [0, 0]; const d = p.map((ring) => { let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity]; const pts: string[] = []; for (let i = 0; i < ring.length; i += 2) { const x = X(ring[i]! / 1000); const y = Y(ring[i + 1]! / 1000); x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); pts.push(`${x.toFixed(1)} ${y.toFixed(1)}`); } if ((x1 - x0) * (y1 - y0) > big) { big = (x1 - x0) * (y1 - y0); at = [(x0 + x1) / 2, (y0 + y1) / 2]; } return `M${pts.join('L')}Z`; }).join('');
  return { n, d, at, size: Math.sqrt(big) };
};
interface View { x: number; y: number; w: number }
const WHOLE: View = { x: X(-124.6), y: Y(42.1), w: 940 };

export function CountyMap({ marks, near, active, chosen, onPick, small }: { marks: Mark[]; near: { zip: string | null; place: { lat: number; lon: number } | null } | null; /** The listing under the pointer in the list. */ active?: string | null; chosen?: string | null; onPick?: (zip: string | null) => void; small?: boolean }) {
  const HIGH = small ? 0.625 : 1.15; const counties = useMemo(() => (outlines.counties as Array<{ n: string; p: number[][] }>).map(shape), []); const around = useMemo(() => (outlines.around as Array<{ n: string; p: number[][] }>).map(shape), []);
  // The map starts on what was found, with some room around it, and goes back there when something else was found.
  const fit = useMemo((): View => {
    const at = [...marks, ...(near?.place ? [near.place] : [])]; if (!at.length) return WHOLE; const xs = at.map((m) => X(m.lon)); const ys = at.map((m) => Y(m.lat)); const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const w = Math.min(1100, Math.max(small ? 110 : 60, (x1 - x0) * 1.35, ((y1 - y0) * 1.35) / HIGH)); return { x: (x0 + x1) / 2 - w / 2, y: (y0 + y1) / 2 - (w * HIGH) / 2, w };
  }, [marks, near, HIGH, small]);
  const [moved, setMoved] = useState<{ of: View; view: View } | null>(null); const v = moved?.of === fit ? moved.view : fit; const set = (view: View) => setMoved({ of: fit, view }); const h = v.w * HIGH; const box = useRef<SVGSVGElement>(null); const drag = useRef<{ x: number; y: number; from: View } | null>(null);
  const zoom = (by: number) => { const w = Math.min(1400, Math.max(12, v.w * by)); set({ w, x: v.x + (v.w - w) / 2, y: v.y + (h - w * HIGH) / 2 }); };
  const start = (e: PointerEvent<SVGSVGElement>) => { if ((e.target as Element).closest('[role="button"]')) return; drag.current = { x: e.clientX, y: e.clientY, from: v }; e.currentTarget.setPointerCapture(e.pointerId); };
  const pull = (e: PointerEvent<SVGSVGElement>) => { const d = drag.current; const wide = box.current?.clientWidth; if (!d || !wide) return; const k = d.from.w / wide; set({ ...d.from, x: d.from.x - (e.clientX - d.x) * k, y: d.from.y - (e.clientY - d.y) * k }); };
  const px = v.w / (small ? 320 : 420); const big = [...marks].sort((a, b) => a.ids.length - b.ids.length);
  return (
    <div className={`rd-map${small ? ' is-small' : ''}`}>
      <svg ref={box} viewBox={`${v.x} ${v.y} ${v.w} ${h}`} role="group" aria-label="Map" onPointerDown={start} onPointerMove={pull} onPointerUp={() => { drag.current = null; }} onPointerCancel={() => { drag.current = null; }}>
        <g className="rd-around">{around.map((s) => <path key={s.n} d={s.d} />)}</g>
        <g className="rd-county">{counties.map((s) => <path key={s.n} d={s.d} vectorEffect="non-scaling-stroke" />)}</g>
        <g className="rd-names" fontSize={11 * px} aria-hidden>{counties.filter((s) => s.size / px > s.n.length * 7 && s.at[0] > v.x && s.at[0] < v.x + v.w && s.at[1] > v.y && s.at[1] < v.y + h).map((s) => <text key={s.n} x={s.at[0]} y={s.at[1]} textAnchor="middle">{s.n}</text>)}</g>
        {near?.place && <g className="rd-here" transform={`translate(${X(near.place.lon)} ${Y(near.place.lat)})`}><title>{`ZIP code ${near.zip}`}</title><circle r={17 * px} /><circle r={5 * px} /></g>}
        {big.map((m) => {
          const on = (active && m.ids.includes(active)) || (chosen && m.zip === chosen); const r = (m.ids.length > 1 ? 13 : 9) * px; const pick = () => onPick?.(chosen === m.zip ? null : m.zip); const words = `${count(m.ids.length, 'listing')} in ZIP code ${m.zip}`;
          return <g key={`${m.lat},${m.lon}`} className={`rd-mark${on ? ' is-on' : ''}`} transform={`translate(${X(m.lon)} ${Y(m.lat)})`} {...(onPick && m.zip ? { role: 'button', tabIndex: 0, 'aria-label': words, 'aria-pressed': chosen === m.zip, onClick: pick, onKeyDown: (e: { key: string; preventDefault: () => void }) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } } } : {})}>
            <title>{words}</title><circle r={r} strokeWidth={2 * px} />{m.ids.length > 1 && <text fontSize={12 * px} textAnchor="middle" dy={4.2 * px}>{m.ids.length}</text>}</g>;
        })}
      </svg>
      {!small && <div className="rd-zoom"><Button icon={<Icon name="plus" />} aria-label="Zoom in" onClick={() => zoom(0.6)} /><Button icon={<span aria-hidden>−</span>} aria-label="Zoom out" onClick={() => zoom(1 / 0.6)} />{moved?.of === fit && <Button icon={<Icon name="full" />} aria-label="Show all" onClick={() => setMoved(null)} />}</div>}
    </div>
  );
}
