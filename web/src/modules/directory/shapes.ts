// The counties of California as drawing paths, for the maps of the product. Outlines: U.S. Census Bureau (public domain) through us-atlas.
import outlines from './california.json';

const FLAT = Math.cos((36.5 * Math.PI) / 180);
export const X = (lon: number) => (lon + 125) * FLAT * 100;
export const Y = (lat: number) => (43 - lat) * 100;
export interface Shape { n: string; d: string; at: [number, number]; size: number }
const shape = ({ n, p }: { n: string; p: number[][] }): Shape => {
  let big = 0; let at: [number, number] = [0, 0]; const d = p.map((ring) => { let [x0, x1, y0, y1] = [Infinity, -Infinity, Infinity, -Infinity]; const pts: string[] = []; for (let i = 0; i < ring.length; i += 2) { const x = X(ring[i]! / 1000); const y = Y(ring[i + 1]! / 1000); x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); pts.push(`${x.toFixed(1)} ${y.toFixed(1)}`); } if ((x1 - x0) * (y1 - y0) > big) { big = (x1 - x0) * (y1 - y0); at = [(x0 + x1) / 2, (y0 + y1) / 2]; } return `M${pts.join('L')}Z`; }).join('');
  return { n, d, at, size: Math.sqrt(big) };
};
type Outline = { n: string; p: number[][] };
let drawn: { counties: Shape[]; around: Shape[] } | null = null;
/** Worked out once, the first time a map is shown. */
export const california = () => (drawn ??= { counties: (outlines.counties as Outline[]).map(shape), around: (outlines.around as Outline[]).map(shape) });
