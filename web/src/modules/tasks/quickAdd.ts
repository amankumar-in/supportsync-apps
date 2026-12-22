// Quick add, in the manner of Todoist: dates, times, priority, assignee, labels and repeats typed into one line.
// Recognised words are taken out of the title and shown as chips while typing. Words in "quotes" are kept as typed.
// A weekday or a number date counts only after on / by / due / next / this, or at the end of the line, so
// "Call Monday Health Plan" keeps "Monday" and "Fax 1/2 of the packet" keeps "1/2".

export interface QuickPerson { id: string; name: string }
export interface QuickToken { kind: 'due' | 'time' | 'priority' | 'assignee' | 'label' | 'repeat'; text: string; label: string }
export interface QuickResult {
  subject: string; due: string | null; time: string | null; priority: string | null; assigneeId: string | null; labels: string[]; recurrence: string | null;
  tokens: QuickToken[]; warnings: string[];
}

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
const DAY_CODES = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
const MONTHS = ['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december'];
const DAY_RE = '(sun|mon|tue|tues|wed|thu|thur|thurs|fri|sat)(?:day|nesday|sday|rsday|urday)?';
const MONTH_RE = '(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\\.?';

const addDays = (day: string, n: number) => { const d = new Date(`${day}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const weekdayOf = (day: string) => new Date(`${day}T12:00:00Z`).getUTCDay();
const dayIndex = (word: string) => DAYS.findIndex((d) => d.startsWith(word.toLowerCase().slice(0, 3)));
const validDate = (y: number, m: number, d: number) => m >= 1 && m <= 12 && d >= 1 && d <= new Date(Date.UTC(y, m, 0)).getUTCDate();
const iso = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const pretty = (day: string) => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(`${day}T12:00:00Z`));
function addMonths(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const total = y * 12 + m - 1 + n; const ny = Math.floor(total / 12); const nm = total % 12 + 1;
  return iso(ny, nm, Math.min(d, new Date(Date.UTC(ny, nm, 0)).getUTCDate()));
}
/** The next date with this month and day, this year or next. */
const nextMonthDay = (today: string, m: number, d: number, year?: number) => {
  const y = year ?? Number(today.slice(0, 4));
  if (!validDate(y, m, d)) return null;
  const candidate = iso(y, m, d);
  return year || candidate >= today ? candidate : validDate(y + 1, m, d) ? iso(y + 1, m, d) : null;
};

export function parseQuickAdd(text: string, today: string, people: QuickPerson[] = []): QuickResult {
  const out: QuickResult = { subject: '', due: null, time: null, priority: null, assigneeId: null, labels: [], recurrence: null, tokens: [], warnings: [] };
  // Quoted words are protected: replaced by placeholders and put back at the end.
  const kept: string[] = [];
  let s = ` ${text.replace(/"([^"]*)"/g, (_, inner: string) => { kept.push(inner); return ` \uE000${kept.length - 1}\uE000 `; })} `;
  let putBack = '';
  const take = (re: RegExp, fn: (m: RegExpMatchArray) => QuickToken | null) => {
    const m = s.match(re);
    if (!m) return false;
    putBack = '';
    const token = fn(m);
    if (!token) return false;
    out.tokens.push(token);
    s = s.slice(0, m.index) + ` ${putBack} ` + s.slice(m.index! + m[0].length);
    return true;
  };
  const END = '(?=\\s*(?:at\\s+\\S+\\s*)?$)';

  // Priority: !high, p1 to p4 (p1 is urgent).
  take(/\s!(urgent|high|normal|low)(?=\s)/i, (m) => { out.priority = m[1]!.toLowerCase(); return { kind: 'priority', text: m[0].trim(), label: `${out.priority} priority` }; });
  if (!out.priority) take(/\s[pP]([1-4])(?=\s)/, (m) => { out.priority = ['urgent', 'high', 'normal', 'low'][Number(m[1]) - 1]!; return { kind: 'priority', text: m[0].trim(), label: `${out.priority} priority` }; });

  // Assignee: @first or @first last, matched against active people.
  take(/\s@([A-Za-z][\w.'-]*)(?:\s([A-Za-z][\w.'-]*))?(?=\s)/, (m) => {
    const first = m[1]!.toLowerCase(); const second = m[2]?.toLowerCase();
    const full = second ? people.find((p) => p.name.toLowerCase() === `${first} ${second}`) : undefined;
    const byFirst = people.filter((p) => p.name.toLowerCase().split(/\s+/)[0] === first || p.name.toLowerCase().replace(/\s+/g, '') === first || p.name.toLowerCase().replace(/\s+/g, '.') === first);
    const person = full ?? (byFirst.length === 1 ? byFirst[0] : undefined);
    if (!person) { out.warnings.push(byFirst.length > 1 ? `More than one user matches ${m[1]}. Enter the full name, for example @${byFirst[0]!.name.replace(/\s+/g, ' ')}.` : `No user named ${m[1]}.`); return null; }
    out.assigneeId = person.id;
    if (!full && m[2]) putBack = m[2]; // the second word was not part of the name
    return { kind: 'assignee', text: full ? m[0].trim() : `@${m[1]}`, label: person.name };
  });

  // Labels: #word, any number.
  while (take(/\s#([\w-]{1,40})(?=\s)/, (m) => { out.labels.push(m[1]!.toLowerCase()); return { kind: 'label', text: m[0].trim(), label: `#${m[1]!.toLowerCase()}` }; })) { /* each label */ }

  // Repeats: every day / weekday / week / 2 weeks / month / year / monday and thursday.
  take(new RegExp(`\\severy\\s+(other\\s+|\\d{1,2}\\s+)?(day|days|weekday|weekdays|week|weeks|month|months|year|years|${DAY_RE}(?:\\s*(?:,|and)\\s*${DAY_RE})*)(?=\\s)`, 'i'), (m) => {
    const n = m[1]?.trim().toLowerCase() === 'other' ? 2 : Number(m[1] ?? 1) || 1;
    const what = m[2]!.toLowerCase();
    let rule: string;
    if (/^weekday/.test(what)) rule = 'FREQ=WEEKDAYS;INTERVAL=1';
    else if (/^day/.test(what)) rule = `FREQ=DAILY;INTERVAL=${n}`;
    else if (/^week/.test(what)) rule = `FREQ=WEEKLY;INTERVAL=${n}`;
    else if (/^month/.test(what)) rule = `FREQ=MONTHLY;INTERVAL=${n}`;
    else if (/^year/.test(what)) rule = `FREQ=YEARLY;INTERVAL=${n}`;
    else {
      const days = [...what.matchAll(new RegExp(DAY_RE, 'gi'))].map((d) => dayIndex(d[1]!)).filter((d) => d >= 0);
      const unique = [...new Set(days)].sort();
      rule = `FREQ=WEEKLY;INTERVAL=${n};BYDAY=${unique.map((d) => DAY_CODES[d]).join(',')}`;
      if (!out.due) { const t = weekdayOf(today); const soonest = unique.map((d) => (d - t + 7) % 7).sort((a, b) => a - b)[0] ?? 0; out.due = addDays(today, soonest); }
    }
    out.recurrence = rule;
    return { kind: 'repeat', text: m[0].trim(), label: m[0].trim().replace(/^every/i, 'Every') };
  });

  const setDue = (day: string, text: string) => { out.due = day; return { kind: 'due' as const, text: text.trim(), label: pretty(day) }; };
  // Relative words. "today's" and "tomorrow's" are words, not dates.
  void (take(/\s(?:due\s+|by\s+)?(today|tonight|eod)(?![\w'’])/i, (m) => { const r = setDue(today, m[0]); if (m[1]!.toLowerCase() === 'tonight' && !out.time) out.time = '18:00'; return r; })
    || take(/\s(?:due\s+|by\s+)?(tomorrow|tmrw|tmr)(?![\w'’])/i, (m) => setDue(addDays(today, 1), m[0]))
    || take(/\s(?:due\s+|by\s+)?in\s+(\d{1,3}|a|an|one|two|three)\s+(day|days|week|weeks|month|months)(?=\s)/i, (m) => {
      const n = ({ a: 1, an: 1, one: 1, two: 2, three: 3 } as Record<string, number>)[m[1]!.toLowerCase()] ?? Number(m[1]);
      const unit = m[2]!.toLowerCase();
      return setDue(unit.startsWith('month') ? addMonths(today, n) : addDays(today, n * (unit.startsWith('week') ? 7 : 1)), m[0]);
    })
    || take(/\s(?:due\s+|by\s+)?next\s+week(?=\s)/i, (m) => setDue(addDays(today, ((1 - weekdayOf(today) + 7) % 7) || 7), m[0]))
    || take(/\s(?:due\s+|by\s+)?next\s+month(?=\s)/i, (m) => setDue(addMonths(today, 1).slice(0, 8) + '01', m[0]))
    || take(/\s(?:due\s+|by\s+)?this\s+weekend(?=\s)/i, (m) => setDue(addDays(today, (6 - weekdayOf(today) + 7) % 7), m[0]))
    // Month names: "Dec 28", "December 28th, 2027".
    || take(new RegExp(`\\s(?:due\\s+|by\\s+|on\\s+)?${MONTH_RE}\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?(?=\\s)`, 'i'), (m) => {
      const month = MONTHS.findIndex((x) => x.startsWith(m[1]!.toLowerCase().slice(0, 3))) + 1;
      const day = nextMonthDay(today, month, Number(m[2]), m[3] ? Number(m[3]) : undefined);
      if (!day) { out.warnings.push(`${m[0].trim()} is not a date.`); return null; }
      return setDue(day, m[0]);
    })
    // Number dates: only after on/by/due, or at the end.
    || take(new RegExp(`\\s(?:(?:due|by|on)\\s+(\\d{1,2})\\/(\\d{1,2})(?:\\/(\\d{2,4}))?(?=\\s)|(\\d{1,2})\\/(\\d{1,2})(?:\\/(\\d{2,4}))?${END})`, 'i'), (m) => {
      const mo = Number(m[1] ?? m[4]); const d = Number(m[2] ?? m[5]); const yText = m[3] ?? m[6];
      const year = yText ? (yText.length === 2 ? 2000 + Number(yText) : Number(yText)) : undefined;
      const day = nextMonthDay(today, mo, d, year);
      if (!day) { out.warnings.push(`${mo}/${d} is not a date.`); return null; }
      return setDue(day, m[0]);
    })
    // Weekdays: after on/by/due/next/this, or at the end.
    || take(new RegExp(`\\s(?:(?:due|by|on|next|this)\\s+${DAY_RE}(?=\\s)|${DAY_RE}${END})`, 'i'), (m) => {
      const word = m[1] ?? m[2]!;
      const target = dayIndex(word);
      // The coming one; "Monday" typed on a Monday means next week's.
      const diff = ((target - weekdayOf(today) + 7) % 7) || 7;
      return setDue(addDays(today, diff), m[0]);
    }));

  // Times: "at 3pm", "3:30 pm", "at 15:00", "noon".
  void (take(/\s(?:at\s+)?(noon|midnight)(?=\s)/i, (m) => { out.time = m[1]!.toLowerCase() === 'noon' ? '12:00' : '00:00'; return { kind: 'time', text: m[0].trim(), label: m[1]!.toLowerCase() === 'noon' ? '12:00 PM' : '12:00 AM' }; })
    || take(/\s(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s?(am|pm|a\.m\.|p\.m\.)(?=\s)/i, (m) => {
      let h = Number(m[1]); const mi = Number(m[2] ?? 0);
      if (h < 1 || h > 12 || mi > 59) return null;
      const pm = m[3]!.toLowerCase().startsWith('p');
      h = (h % 12) + (pm ? 12 : 0);
      out.time = `${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}`;
      return { kind: 'time', text: m[0].trim(), label: `${(h % 12) || 12}:${String(mi).padStart(2, '0')} ${pm ? 'PM' : 'AM'}` };
    })
    || take(/\sat\s+([01]?\d|2[0-3]):([0-5]\d)(?=\s)/i, (m) => {
      out.time = `${String(Number(m[1])).padStart(2, '0')}:${m[2]}`;
      const h = Number(m[1]);
      return { kind: 'time', text: m[0].trim(), label: `${(h % 12) || 12}:${m[2]} ${h >= 12 ? 'PM' : 'AM'}` };
    }));
  if (out.time && !out.due) { out.due = today; out.tokens.push({ kind: 'due', text: '', label: pretty(today) }); }

  out.subject = s.replace(/\uE000(\d+)\uE000/g, (_, i: string) => kept[Number(i)] ?? '').replace(/\s+/g, ' ').trim();
  return out;
}
