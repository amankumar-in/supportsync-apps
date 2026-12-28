// Reads the number, the expiration date and the status from the words of an official page. It only suggests: a person checks each value and says what the page said.
// When two people, numbers or dates fit, it gives none of them.
const MONTHS = 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
const DATE = String.raw`(?:(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?,? *(?:\d{1,2}(?:st|nd|rd|th)?[,.]? *)?\d{4}|\d{1,2} *[\/-] *\d{1,2} *[\/-] *\d{2,4}|\d{4}-\d{2}-\d{2}|\d{1,2}\/\d{4})(?!\d)`;
const two = (n: number) => String(n).padStart(2, '0'); const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
/** A date as pages write it, or '' when it is none. A month without a day ends on its last day. */
export function toIso(text: string): string {
  let y = 0; let m = 0; let d = 0; let x: RegExpExecArray | null; const s = text.toLowerCase().trim();
  if ((x = /^([a-z]{3})[a-z]*\.?,? *(?:(\d{1,2})(?:st|nd|rd|th)?[,.]? *)?(\d{4})$/.exec(s))) { m = MONTHS.indexOf(x[1]!) + 1; y = Number(x[3]); d = x[2] ? Number(x[2]) : lastDay(y, m); }
  else if ((x = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s))) { y = Number(x[1]); m = Number(x[2]); d = Number(x[3]); }
  else if ((x = /^(\d{1,2}) *[/-] *(\d{1,2}) *[/-] *(\d{2}|\d{4})$/.exec(s))) { m = Number(x[1]); d = Number(x[2]); y = Number(x[3]) < 100 ? 2000 + Number(x[3]) : Number(x[3]); }
  else if ((x = /^(\d{1,2})\/(\d{4})$/.exec(s))) { m = Number(x[1]); y = Number(x[2]); d = lastDay(y, m); }
  return y >= 1950 && y < 2100 && m >= 1 && m <= 12 && d >= 1 && d <= lastDay(y, m) ? `${y}-${two(m)}-${two(d)}` : '';
}
const NUMBER = /\b(?:(?:license|licence|certificate|certification|credential|registration|registry|certificant|cadtp|ccapp|e-?card|card|coach|personnel|per|hca|npi|policy)(?: *\/ *(?:license|hca|registration))? *(?:number|num\b|no\b\.?|#|id\b|code)|npi(?= *[:#]? *\d{10}))/i;
const EXPIRES = /\b(?:expir(?:ation|es|e|y|ed)|exp\b\.?|(?:recommended )?renew(?:al)?(?: by)?|valid (?:until|through|thru|to))(?: *(?:date|on|by)\b)?/i;
const STATUS = /\b(?:(?:license|certificate|certification|credential|primary) )?status *[:|]?/i;
const KNOWN = /\b(?:active|current|clear|valid|certified|registered|renewed|expired|inactive|delinquent|cancell?ed|retired|suspended|revoked|surrendered|probation|pending|denied)\b/i;
const wordsOf = (s: string) => s.toLowerCase().replace(/['’]s\b/g, '').replace(/[^a-z]+/g, ' ').trim().split(' ').filter((w) => w && w !== 'and');
const datesIn = (s: string) => s.match(new RegExp(DATE, 'gi')) ?? [];
const numberIn = (s: string): string => { for (const t of s.replace(new RegExp(DATE, 'gi'), ' ').split(/[\s,;|()]+/)) { const v = t.replace(/^[#:.]+|[.:]+$/g, ''); if (/^[a-z]{0,7}-?\d[\da-z-]*$/i.test(v) && (v.match(/\d/g) ?? []).length >= 3) return v.toUpperCase(); } return ''; };
const dateIn = (s: string): string => { const d = datesIn(s)[0]; return d ? toIso(d) : ''; };
/** Every value after a label: on the same line, or alone on the next one. */
function after(lines: string[], label: RegExp, pick: (s: string) => string): string[] {
  const out: string[] = [];
  lines.forEach((l, i) => { const m = label.exec(l); if (!m) return; const rest = l.slice(m.index + m[0].length); const next = lines[i + 1] ?? ''; const v = pick(rest) || (!/[a-z0-9]/i.test(rest) && !next.includes(':') ? pick(next) : ''); if (v) out.push(v); });
  return [...new Set(out)];
}
export interface Reader { first: string; last: string; formerNames?: string[] }
const hasName = (s: string, who: Reader): boolean => { const w = wordsOf(s); const has = (n: string) => wordsOf(n).length > 0 && wordsOf(n).every((x) => w.includes(x)); return has(who.first) && [who.last, ...(who.formerNames ?? [])].some(has); };

export interface PageWords { number: string; expires: string; status: string; /** The person's name is on the page. */ name: boolean; /** Several people, numbers or dates fit, so nothing is suggested. */ many: boolean; /** Another license type than the one asked for. */ otherType: string }
export function readPageWords(text: string | null | undefined, who: Reader, type = ''): PageWords {
  const lines = String(text ?? '').replace(/[ \t]+/g, ' ').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const out: PageWords = { number: '', expires: '', status: '', name: hasName(lines.join(' '), who), many: false, otherType: '' };
  // Several results on one page: only the one with this person's name counts.
  const starts = lines.flatMap((l, i) => (/^(?:full |licensee )?name *[:|]/i.test(l) ? [i] : [])); let use = lines;
  if (starts.length > 1) { const mine = starts.map((s, i) => lines.slice(s, starts[i + 1])).filter((b) => hasName(b[0]!, who) || hasName(b.slice(0, 2).join(' '), who)); if (mine.length !== 1) return { ...out, many: true }; use = mine[0]!; }
  const numbers = after(use, NUMBER, numberIn); if (numbers.length > 1) return { ...out, many: true };
  const dates = after(use, EXPIRES, dateIn); out.number = numbers[0] ?? ''; if (dates.length === 1) out.expires = dates[0]!;
  out.status = after(use, STATUS, (s) => (/[a-z][a-z &/-]{3,40}/i.exec(s)?.[0] ?? '').trim())[0] ?? '';
  // Under a table heading that ends with "Status" stands somebody's row, not a status.
  if (out.status && !KNOWN.test(out.status) && !use.some((l) => STATUS.test(l) && l.includes(out.status))) out.status = '';
  // A table of results: the headings on one line, one person on each line under it.
  if (!out.number && !dates.length) {
    const h = use.findIndex((l) => /expir/i.test(l) && !/\d{3}/.test(l) && /name|number|status|\bid\b/i.test(l)); const rows = h < 0 ? [] : use.slice(h + 1).filter((l) => hasName(l, who)); if (rows.length > 1) return { ...out, many: true };
    if (rows[0]) {
      const on = datesIn(rows[0]).map(toIso); const head = use[h]!.toLowerCase(); const other = head.search(/issu|effective|original|reg\S* date|cert\S* date/); const first = head.search(/expir/) < other;
      out.number = numberIn(rows[0]); out.expires = (first ? on[0] : on.at(-1)) ?? ''; out.status = KNOWN.exec(rows[0])?.[0] ?? '';
    }
  }
  const said = after(use, /\blicense type *[:|]?/i, (s) => (/[a-z].*/i.exec(s)?.[0] ?? '').trim())[0];
  if (type && said) { const w = wordsOf(said); if (!wordsOf(type.split(' - ')[0]!).every((x) => w.includes(x))) out.otherType = said.slice(0, 60); }
  return out;
}
