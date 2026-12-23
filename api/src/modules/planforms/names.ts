// What the boxes of a plan form are called on screens, in messages and for the assistant.
import { nearest } from './library/matcher.js';
import type { Control, DateShape } from './maps.js';

export const cleanLabel = (label: string) => label.replace(/\*/g, '').replace(/:\s*$/, '').trim();
/** What a box is called: its full printed words, else the words found beside it. */
export const boxName = (c: Control): string => c.title ?? (c.type === 'check' ? c.labelRight || c.label : nearest(c.label));
/** A box in one line for a message or a list: a choice names its question. */
export const inWords = (c: { label: string; asks?: string }): string => cleanLabel(c.asks ? `${cleanLabel(c.asks)}: ${c.label}` : c.label);

const real = (y: number, m: number, d: number) => { const t = new Date(Date.UTC(y, m - 1, d)); return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : null; };
/** The day written in a date box, read the way the form writes dates; null when it is no date. */
export function dayWritten(text: string, shape: DateShape): string | null {
  const iso = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text.trim()); if (iso) return real(+iso[1]!, +iso[2]!, +iso[3]!);
  const m = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(text.trim()); if (!m) return null;
  const year = m[3]!.length === 2 ? 2000 + +m[3]! : +m[3]!; const [a, b] = [+m[1]!, +m[2]!];
  return shape === 'DD/MM/YY' ? real(year, b, a) : real(year, a, b);
}
/** A day as the form wants it written. */
export function writeDay(day: string, shape: DateShape): string { const [y, m, d] = day.split('-') as [string, string, string]; return shape === 'MM/DD/YYYY' ? `${m}/${d}/${y}` : shape === 'MM/DD/YY' ? `${m}/${d}/${y.slice(2)}` : `${d}/${m}/${y.slice(2)}`; }
