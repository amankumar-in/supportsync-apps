// What a reading is compared with, by age, and where the numbers come from (CLIN-211). An agency can replace the list; nothing is a diagnosis.
import { ageOn } from './rules.js';

export const VITALS = ['systolic', 'diastolic', 'pulse', 'respirations', 'temperature_f', 'oxygen_saturation'] as const;
export type VitalKey = (typeof VITALS)[number];
export interface VitalRange { vital: VitalKey; /** Age in months, from and up to but not including. Null: no limit. */ from: number; to: number | null; low: number | null; high: number | null; source: string }

const ADULT = 'MedlinePlus Medical Encyclopedia, Vital signs, adults at rest, reviewed Jan 1, 2025';
const CHILD = 'Pediatric Advanced Life Support guidelines 2015, awake child, as printed in the PedsCases chart of March 2020';
const y = (years: number) => years * 12;
const child = (vital: VitalKey, rows: Array<[number, number, number, number]>): VitalRange[] => rows.map(([from, to, low, high]) => ({ vital, from, to, low, high, source: CHILD }));
/** Adults from 16. The source for children ends at 15 years. No range is given for newborns in their first month or for oxygen: the sources read name none for every age. */
export const DEFAULT_RANGES: VitalRange[] = [
  { vital: 'systolic', from: y(16), to: null, low: 90, high: 120, source: ADULT }, { vital: 'diastolic', from: y(16), to: null, low: 60, high: 80, source: ADULT },
  { vital: 'pulse', from: y(16), to: null, low: 60, high: 100, source: ADULT }, { vital: 'respirations', from: y(16), to: null, low: 12, high: 18, source: ADULT },
  { vital: 'temperature_f', from: y(16), to: null, low: 97.7, high: 99.1, source: ADULT },
  ...child('pulse', [[1, y(1), 100, 190], [y(1), y(3), 98, 140], [y(3), y(6), 80, 120], [y(6), y(12), 75, 118], [y(12), y(16), 60, 100]]),
  ...child('respirations', [[1, y(1), 30, 53], [y(1), y(3), 22, 37], [y(3), y(6), 20, 28], [y(6), y(12), 18, 25], [y(12), y(16), 12, 20]]),
  ...child('systolic', [[1, y(1), 72, 104], [y(1), y(3), 86, 106], [y(3), y(6), 89, 112], [y(6), y(10), 97, 115], [y(10), y(12), 102, 120], [y(12), y(16), 110, 131]]),
  ...child('diastolic', [[1, y(1), 37, 56], [y(1), y(3), 42, 63], [y(3), y(6), 46, 72], [y(6), y(10), 57, 76], [y(10), y(12), 61, 80], [y(12), y(16), 64, 83]]),
];

/** Whole months of age on a day. */
export function monthsOn(dob: string, on: string): number {
  const years = ageOn(dob, on); const m = Number(on.slice(5, 7)) - Number(dob.slice(5, 7)) - (on.slice(8, 10) < dob.slice(8, 10) ? 1 : 0);
  return years * 12 + ((m % 12) + 12) % 12;
}
export const rangesAt = (ranges: VitalRange[], months: number | null): VitalRange[] => (months === null ? [] : ranges.filter((r) => months >= r.from && (r.to === null || months < r.to)));
export function readingOf(ranges: VitalRange[], vital: string, value: unknown): 'low' | 'high' | 'in' | null {
  const r = ranges.find((x) => x.vital === vital); const v = value === null || value === undefined || value === '' ? NaN : Number(value);
  if (!r || Number.isNaN(v)) return null;
  return r.low !== null && v < r.low ? 'low' : r.high !== null && v > r.high ? 'high' : 'in';
}

// ----- Growth of children: the LMS method of the national growth charts -----
/** Share of children of the same age and sex who measure less, in percent. L, M and S come from the published table; the formula is theirs. */
export function percentile(x: number, l: number, m: number, s: number): number {
  const z = Math.abs(l) < 1e-9 ? Math.log(x / m) / s : ((x / m) ** l - 1) / (l * s);
  // The normal distribution (Abramowitz and Stegun 26.2.17, error below 0.0000001).
  const t = 1 / (1 + 0.2316419 * Math.abs(z)); const d = Math.exp((-z * z) / 2) / Math.sqrt(2 * Math.PI);
  const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return Math.round((z >= 0 ? 1 - p : p) * 1000) / 10;
}
