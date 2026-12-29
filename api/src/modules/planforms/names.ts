// What the boxes of a plan form are called on screens, in messages and for the assistant.
import { nearest } from './library/matcher.js';
import type { Control, DateShape } from './maps.js';

export const cleanLabel = (label: string) => label.replace(/\*/g, '').replace(/:\s*$/, '').trim();
/** What a box is called: its full printed words, else the words found beside it. */
export const boxName = (c: Control): string => c.title ?? (c.type === 'check' ? c.labelRight || c.label : nearest(c.label));
/** A box in one line for a message or a list: a choice names its question. */
export const inWords = (c: { label: string; asks?: string }): string => cleanLabel(c.asks ? `${cleanLabel(c.asks)}: ${c.label}` : c.label);

/** The tick boxes that stand before a question and say only that it was asked (“☐ How strongly do you agree…?”), or who answered it (“☐ Member:”), each with the box or choice that holds the answer. A screen reads them as one question. */
export function askedBoxes(controls: Array<Pick<Control, 'name' | 'type' | 'section'> & { label: string; asks?: string; one?: string }>): Map<string, { answer: string; question: string; who: string | null }> {
  const out = new Map<string, { answer: string; question: string; who: string | null }>(); const times = new Map<string, number>(); for (const c of controls) times.set(c.name, (times.get(c.name) ?? 0) + 1);
  let question = ''; let waiting: Array<{ name: string; who: string | null }> = []; let part: string | undefined;
  for (const c of controls) {
    if (c.section !== part) { part = c.section; question = ''; waiting = []; }
    const label = cleanLabel(c.label); const alone = c.type === 'check' && times.get(c.name) === 1 && !c.one && !c.asks; const who = /: (Member|AR)$/.exec(label)?.[1] ?? null;
    if (alone && /\?/.test(label) && /\b(how|what|when|have you)\b/i.test(label)) { question = label; waiting = [{ name: c.name, who: null }]; continue; }
    if (alone && who && question) { waiting.push({ name: c.name, who }); continue; }
    if (c.type !== 'signature' && !alone) for (const w of waiting) out.set(w.name, { answer: c.name, question, who: w.who });
    waiting = [];
  }
  return out;
}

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
