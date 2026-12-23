// Opening hours of a program: per day of the week any number of times from and to, or open around the clock. An empty day is closed; no hours at all means nobody recorded them.
export const DAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const; export type Day = (typeof DAYS)[number];
export const DAY_NAME: Record<Day, string> = { mon: 'Monday', tue: 'Tuesday', wed: 'Wednesday', thu: 'Thursday', fri: 'Friday', sat: 'Saturday', sun: 'Sunday' };
export interface Hours { always?: boolean; days?: Partial<Record<Day, Array<[string, string]>>> }
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export function hoursProblem(value: unknown): string | null {
  if (value === null || value === undefined) return null; const h = value as Hours; if (typeof h !== 'object' || Array.isArray(h)) return 'Enter the hours by day.'; if (h.always) return null;
  for (const [day, spans] of Object.entries(h.days ?? {})) {
    if (!(DAYS as readonly string[]).includes(day) || !Array.isArray(spans)) return 'Enter the hours by day.'; let last = '';
    for (const span of spans) { if (!Array.isArray(span) || !TIME.test(String(span[0])) || !TIME.test(String(span[1]))) return `${DAY_NAME[day as Day]}: enter both times.`; if (span[1] <= span[0]) return `${DAY_NAME[day as Day]}: the closing time is before the opening time.`; if (span[0] < last) return `${DAY_NAME[day as Day]}: the times overlap.`; last = span[1]; }
  }
  return null;
}
const known = (h: Hours | null | undefined): h is Hours => Boolean(h && (h.always || Object.values(h.days ?? {}).some((d) => d?.length)));
/** Open on this day of the week at this time. Null when nobody recorded the hours. */
export function openAt(h: Hours | null | undefined, day: Day, time: string): boolean | null { if (!known(h)) return null; return h.always === true || (h.days?.[day] ?? []).some(([a, b]) => a <= time && time < b); }
/** Open in the evening (after 5 PM) or on a weekend, the two things people who work ask for. */
export const openEvenings = (h: Hours | null | undefined): boolean => known(h) && (h.always === true || DAYS.slice(0, 5).some((d) => (h.days?.[d] ?? []).some(([, b]) => b > '17:30')));
export const openWeekends = (h: Hours | null | undefined): boolean => known(h) && (h.always === true || (['sat', 'sun'] as Day[]).some((d) => (h.days?.[d] ?? []).length > 0));

const clock = (t: string, es: boolean) => { const [H, M] = t.split(':').map(Number) as [number, number]; const ap = es ? (H < 12 ? 'a. m.' : 'p. m.') : H < 12 ? 'AM' : 'PM'; return `${H % 12 || 12}${M ? `:${String(M).padStart(2, '0')}` : ''} ${ap}`; };
const SHORT: Record<'en' | 'es', Record<Day, string>> = { en: { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun' }, es: { mon: 'lun', tue: 'mar', wed: 'mié', thu: 'jue', fri: 'vie', sat: 'sáb', sun: 'dom' } };
/** "Mon to Fri 9 AM to 5 PM; Sat 9 AM to 12 PM": days next to each other with the same hours stand together. */
export function hoursWords(h: Hours | null | undefined, lang: 'en' | 'es' = 'en'): string | null {
  if (!known(h)) return null; const es = lang === 'es'; if (h.always) return es ? 'Abierto las 24 horas, todos los días' : 'Open 24 hours, every day'; const to = es ? ' a ' : ' to ';
  const said = (d: Day) => (h.days?.[d] ?? []).map(([a, b]) => `${clock(a, es)}${to}${clock(b, es)}`).join(es ? ' y ' : ' and '); const groups: Array<{ from: Day; until: Day; words: string }> = [];
  for (const d of DAYS) { const words = said(d); const last = groups.at(-1); if (!words) continue; if (last && last.words === words && DAYS.indexOf(last.until) === DAYS.indexOf(d) - 1) last.until = d; else groups.push({ from: d, until: d, words }); }
  return groups.map((g) => `${g.from === g.until ? SHORT[lang][g.from] : `${SHORT[lang][g.from]}${to}${SHORT[lang][g.until]}`} ${g.words}`).join('; ');
}
