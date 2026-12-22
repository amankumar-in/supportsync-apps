// Repeat rules (RFC 5545 RRULE, without the "RRULE:" prefix) for the repeat picker. The server expands
// and describes them; this file only builds and reads the common shapes.
import { dayName, dayNumber, monthName, weekday, daysInMonth, type Day } from './time';

export const BYDAY = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'] as const;
export type Freq = 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';
export interface Rule {
  freq: Freq; interval: number; byday: string[]; bymonthday: number | null; bysetpos: number | null;
  ends: 'never' | 'until' | 'count'; until: Day | null; count: number | null;
}

const ORDINALS = ['first', 'second', 'third', 'fourth', 'fifth'];
export const nthOfMonth = (day: Day) => Math.ceil(dayNumber(day) / 7);
export const isLastOfMonth = (day: Day) => dayNumber(day) + 7 > daysInMonth(day);

export function parseRule(text: string | null | undefined): Rule | null {
  if (!text) return null;
  const parts = Object.fromEntries(text.replace(/^RRULE:/i, '').split(';').map((p) => p.split('=') as [string, string]));
  const freq = parts.FREQ as Freq;
  if (!['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'].includes(freq)) return null;
  const until = parts.UNTIL ? `${parts.UNTIL.slice(0, 4)}-${parts.UNTIL.slice(4, 6)}-${parts.UNTIL.slice(6, 8)}` : null;
  return {
    freq, interval: Number(parts.INTERVAL ?? 1) || 1, byday: parts.BYDAY ? parts.BYDAY.split(',') : [],
    bymonthday: parts.BYMONTHDAY ? Number(parts.BYMONTHDAY) : null, bysetpos: parts.BYSETPOS ? Number(parts.BYSETPOS) : null,
    ends: until ? 'until' : parts.COUNT ? 'count' : 'never', until, count: parts.COUNT ? Number(parts.COUNT) : null,
  };
}

export function buildRule(rule: Rule): string {
  const out = [`FREQ=${rule.freq}`];
  if (rule.interval > 1) out.push(`INTERVAL=${rule.interval}`);
  if (rule.byday.length) out.push(`BYDAY=${rule.byday.join(',')}`);
  if (rule.bymonthday) out.push(`BYMONTHDAY=${rule.bymonthday}`);
  if (rule.bysetpos) out.push(`BYSETPOS=${rule.bysetpos}`);
  if (rule.ends === 'until' && rule.until) out.push(`UNTIL=${rule.until.replace(/-/g, '')}T235959Z`);
  if (rule.ends === 'count' && rule.count) out.push(`COUNT=${rule.count}`);
  return out.join(';');
}

export interface Preset { value: string; label: string }
/** The presets offered for a start date, as Google Calendar offers them. */
export function presets(day: Day): Preset[] {
  const wd = BYDAY[weekday(day)]!;
  const nth = nthOfMonth(day);
  const list: Preset[] = [
    { value: 'FREQ=DAILY', label: 'Daily' },
    { value: `FREQ=WEEKLY;BYDAY=${wd}`, label: `Weekly on ${dayName(day)}` },
    { value: `FREQ=WEEKLY;INTERVAL=2;BYDAY=${wd}`, label: `Every 2 weeks on ${dayName(day)}` },
    { value: 'FREQ=MONTHLY', label: `Monthly on day ${dayNumber(day)}` },
  ];
  if (nth <= 4) list.push({ value: `FREQ=MONTHLY;BYDAY=${nth}${wd}`, label: `Monthly on the ${ORDINALS[nth - 1]} ${dayName(day)}` });
  if (isLastOfMonth(day)) list.push({ value: `FREQ=MONTHLY;BYDAY=-1${wd}`, label: `Monthly on the last ${dayName(day)}` });
  list.push({ value: 'FREQ=YEARLY', label: `Annually on ${monthName(day)} ${dayNumber(day)}` });
  list.push({ value: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', label: 'Every weekday (Monday to Friday)' });
  return list;
}

/** A plain description good enough while the server's own description loads. */
export function describe(text: string | null | undefined, day: Day): string {
  if (!text) return 'Does not repeat';
  const preset = presets(day).find((p) => p.value === text);
  if (preset) return preset.label;
  const rule = parseRule(text);
  if (!rule) return 'Repeats';
  const unit = { DAILY: 'day', WEEKLY: 'week', MONTHLY: 'month', YEARLY: 'year' }[rule.freq];
  let base = rule.interval > 1 ? `Every ${rule.interval} ${unit}s` : `Every ${unit}`;
  if (rule.byday.length && rule.freq === 'WEEKLY') base += ` on ${rule.byday.map((d) => dayName(`2027-01-${String(3 + BYDAY.indexOf(d as never)).padStart(2, '0')}`)).join(', ')}`;
  if (rule.ends === 'count') base += `, ${rule.count === 1 ? 'once' : `${rule.count} times`}`;
  if (rule.ends === 'until' && rule.until) base += `, until ${monthName(rule.until, true)} ${dayNumber(rule.until)}, ${rule.until.slice(0, 4)}`;
  return base;
}
