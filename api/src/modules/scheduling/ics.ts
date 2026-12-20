// iCalendar (.ics) writing and reading, RFC 5545. Used for single-event downloads, invitation
// attachments, the secret subscription feed per calendar, and importing files or subscribed feeds.
import { fromLocal, isValidTimeZone, localKey, parseLocalKey, toLocal, type Local } from './tz.js';

export interface IcsEvent {
  uid: string;
  title: string;
  description?: string | null;
  location?: string | null;
  start: Date; end: Date;
  /** For all-day events: first day and the day after the last day, "YYYY-MM-DD". */
  allDay?: { start: string; endExclusive: string } | null;
  timeZone: string;
  rrule?: string | null;
  /** Removed occurrences, as local keys "YYYYMMDDTHHMMSS". */
  exdates?: string[];
  /** For a changed occurrence of a series: the occurrence's original start. */
  recurrenceId?: Date | null;
  status?: 'CONFIRMED' | 'TENTATIVE' | 'CANCELLED';
  transparent?: boolean;
  private?: boolean;
  organizer?: { name?: string; email: string } | null;
  attendees?: Array<{ name?: string; email: string; rsvp?: 'yes' | 'no' | 'maybe' | null; optional?: boolean }>;
  url?: string | null;
  /** Minutes before the start for display alarms. */
  alarms?: number[];
  sequence?: number;
  updatedAt?: Date;
  createdAt?: Date;
}

const escapeText = (value: string) => value.replace(/\\/g, '\\\\').replace(/\r?\n/g, '\\n').replace(/;/g, '\\;').replace(/,/g, '\\,');
const unescapeText = (value: string) => value.replace(/\\([nN;,\\])/g, (_m, c: string) => (c === 'n' || c === 'N' ? '\n' : c));
const utcStamp = (date: Date) => date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

/** Lines longer than 75 bytes are folded with CRLF + space. */
function fold(line: string): string {
  const bytes = Buffer.from(line, 'utf8');
  if (bytes.length <= 75) return line;
  const parts: string[] = [];
  let current = '';
  let size = 0;
  for (const char of line) {
    const charSize = Buffer.byteLength(char, 'utf8');
    if (size + charSize > (parts.length ? 74 : 75)) { parts.push(current); current = ''; size = 0; }
    current += char; size += charSize;
  }
  parts.push(current);
  return parts.join('\r\n ');
}

const partstat = { yes: 'ACCEPTED', no: 'DECLINED', maybe: 'TENTATIVE' } as const;

export function buildIcs(events: IcsEvent[], options: { name?: string; method?: 'PUBLISH' | 'REQUEST' | 'CANCEL'; timeZone?: string; now?: Date } = {}): string {
  const stamp = utcStamp(options.now ?? new Date(0));
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//SupportSync//Calendar//EN', 'CALSCALE:GREGORIAN', `METHOD:${options.method ?? 'PUBLISH'}`];
  if (options.name) lines.push(`X-WR-CALNAME:${escapeText(options.name)}`);
  if (options.timeZone) lines.push(`X-WR-TIMEZONE:${options.timeZone}`);
  for (const e of events) {
    lines.push('BEGIN:VEVENT', `UID:${e.uid}`, `DTSTAMP:${e.updatedAt ? utcStamp(e.updatedAt) : stamp}`);
    if (e.allDay) {
      lines.push(`DTSTART;VALUE=DATE:${e.allDay.start.replace(/-/g, '')}`, `DTEND;VALUE=DATE:${e.allDay.endExclusive.replace(/-/g, '')}`);
    } else if (e.rrule) {
      // A repeating event keeps its own time zone so that it stays at the same local time all year.
      lines.push(`DTSTART;TZID=${e.timeZone}:${localKey(toLocal(e.start, e.timeZone))}`, `DTEND;TZID=${e.timeZone}:${localKey(toLocal(e.end, e.timeZone))}`);
    } else {
      lines.push(`DTSTART:${utcStamp(e.start)}`, `DTEND:${utcStamp(e.end)}`);
    }
    if (e.rrule) lines.push(`RRULE:${e.rrule.replace(/^RRULE:/i, '')}`);
    if (e.exdates?.length) {
      for (const key of e.exdates) lines.push(e.allDay ? `EXDATE;VALUE=DATE:${key.slice(0, 8)}` : `EXDATE;TZID=${e.timeZone}:${key}`);
    }
    if (e.recurrenceId) lines.push(e.allDay ? `RECURRENCE-ID;VALUE=DATE:${localKey(toLocal(e.recurrenceId, e.timeZone)).slice(0, 8)}` : `RECURRENCE-ID:${utcStamp(e.recurrenceId)}`);
    lines.push(`SUMMARY:${escapeText(e.title)}`);
    if (e.description) lines.push(`DESCRIPTION:${escapeText(e.description)}`);
    if (e.location) lines.push(`LOCATION:${escapeText(e.location)}`);
    if (e.url) lines.push(`URL:${e.url}`);
    lines.push(`STATUS:${e.status ?? 'CONFIRMED'}`, `TRANSP:${e.transparent ? 'TRANSPARENT' : 'OPAQUE'}`, `SEQUENCE:${e.sequence ?? 0}`);
    if (e.private) lines.push('CLASS:PRIVATE');
    if (e.createdAt) lines.push(`CREATED:${utcStamp(e.createdAt)}`);
    if (e.updatedAt) lines.push(`LAST-MODIFIED:${utcStamp(e.updatedAt)}`);
    if (e.organizer) lines.push(`ORGANIZER${e.organizer.name ? `;CN="${e.organizer.name.replace(/"/g, '')}"` : ''}:mailto:${e.organizer.email}`);
    for (const a of e.attendees ?? []) {
      lines.push(`ATTENDEE${a.name ? `;CN="${a.name.replace(/"/g, '')}"` : ''};ROLE=${a.optional ? 'OPT-PARTICIPANT' : 'REQ-PARTICIPANT'};PARTSTAT=${a.rsvp ? partstat[a.rsvp] : 'NEEDS-ACTION'};RSVP=TRUE:mailto:${a.email}`);
    }
    for (const minutes of e.alarms ?? []) lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:Reminder', `TRIGGER:-PT${Math.max(0, Math.round(minutes))}M`, 'END:VALARM');
    lines.push('END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

export interface ParsedIcsEvent {
  uid: string | null;
  title: string;
  description: string | null;
  location: string | null;
  allDay: boolean;
  /** For timed events. */
  start: Date | null; end: Date | null;
  /** For all-day events: first day and last day (inclusive). */
  startDate: string | null; endDate: string | null;
  timeZone: string | null;
  rrule: string | null;
  exdates: string[];
  recurrenceId: string | null;
  status: string | null;
  transparent: boolean;
  private: boolean;
  url: string | null;
  attendees: Array<{ email: string; name: string | null; rsvp: 'yes' | 'no' | 'maybe' | null; optional: boolean }>;
  organizerEmail: string | null;
}

interface Prop { name: string; params: Record<string, string>; value: string }

function parseLine(line: string): Prop | null {
  // The value starts at the first colon that is not inside a quoted parameter.
  let quoted = false;
  let split = -1;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') quoted = !quoted;
    else if (ch === ':' && !quoted) { split = i; break; }
  }
  if (split < 1) return null;
  const [name, ...rawParams] = line.slice(0, split).split(/;(?=(?:[^"]*"[^"]*")*[^"]*$)/);
  const params: Record<string, string> = {};
  for (const p of rawParams) {
    const eq = p.indexOf('=');
    if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, '');
  }
  return { name: name!.toUpperCase(), params, value: line.slice(split + 1) };
}

// A few Windows zone names that Outlook writes instead of IANA names.
const WINDOWS_ZONES: Record<string, string> = {
  'Pacific Standard Time': 'America/Los_Angeles', 'Mountain Standard Time': 'America/Denver', 'US Mountain Standard Time': 'America/Phoenix',
  'Central Standard Time': 'America/Chicago', 'Eastern Standard Time': 'America/New_York', 'Alaskan Standard Time': 'America/Anchorage',
  'Hawaiian Standard Time': 'Pacific/Honolulu', 'UTC': 'UTC', 'GMT Standard Time': 'Europe/London',
};

function readTime(prop: Prop, fallbackTz: string): { date?: string; instant?: Date; tz: string | null; local?: Local } {
  if (prop.params.VALUE === 'DATE' || /^\d{8}$/.test(prop.value)) {
    const l = parseLocalKey(prop.value);
    return { date: `${prop.value.slice(0, 4)}-${prop.value.slice(4, 6)}-${prop.value.slice(6, 8)}`, tz: null, local: l };
  }
  const local = parseLocalKey(prop.value);
  if (prop.value.endsWith('Z')) return { instant: new Date(Date.UTC(local.y, local.m - 1, local.d, local.h, local.mi, local.s)), tz: 'UTC', local };
  const named = prop.params.TZID ? (WINDOWS_ZONES[prop.params.TZID] ?? prop.params.TZID) : null;
  const tz = named && isValidTimeZone(named) ? named : fallbackTz;
  return { instant: fromLocal(local, tz), tz, local };
}

const addDay = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** Reads the events out of an .ics file. Unknown properties are ignored. Throws when the text is not a calendar. */
export function parseIcs(text: string, fallbackTz: string): ParsedIcsEvent[] {
  if (!/BEGIN:VCALENDAR/i.test(text)) throw new Error('This file is not a calendar file (.ics).');
  const lines = text.replace(/\r\n[ \t]/g, '').replace(/\n[ \t]/g, '').split(/\r?\n/);
  const out: ParsedIcsEvent[] = [];
  let current: Prop[] | null = null;
  let nested = 0;
  for (const raw of lines) {
    const line = raw.trimEnd();
    if (/^BEGIN:VEVENT$/i.test(line)) { current = []; nested = 0; continue; }
    if (!current) continue;
    if (/^BEGIN:/i.test(line)) { nested++; continue; }
    if (/^END:VEVENT$/i.test(line)) { out.push(toEvent(current, fallbackTz)); current = null; continue; }
    if (/^END:/i.test(line)) { nested = Math.max(0, nested - 1); continue; }
    if (nested) continue;
    const prop = parseLine(line);
    if (prop) current.push(prop);
  }
  return out.filter((e) => e.allDay ? e.startDate : e.start);
}

function toEvent(props: Prop[], fallbackTz: string): ParsedIcsEvent {
  const one = (name: string) => props.find((p) => p.name === name);
  const text = (name: string) => { const p = one(name); return p ? unescapeText(p.value).trim() || null : null; };
  const startProp = one('DTSTART');
  const endProp = one('DTEND');
  const start = startProp ? readTime(startProp, fallbackTz) : null;
  let end = endProp ? readTime(endProp, start?.tz ?? fallbackTz) : null;
  const allDay = Boolean(start?.date);
  if (start?.instant && !end?.instant) {
    const duration = /^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(one('DURATION')?.value ?? '');
    const ms = duration ? (((Number(duration[1] ?? 0) * 7 + Number(duration[2] ?? 0)) * 24 + Number(duration[3] ?? 0)) * 60 + Number(duration[4] ?? 0)) * 60000 + Number(duration[5] ?? 0) * 1000 : 3_600_000;
    end = { instant: new Date(start.instant.getTime() + ms), tz: start.tz };
  }
  const exdates: string[] = [];
  for (const p of props.filter((x) => x.name === 'EXDATE')) {
    for (const value of p.value.split(',')) {
      const t = readTime({ ...p, value }, start?.tz ?? fallbackTz);
      if (t.date) exdates.push(`${t.date.replace(/-/g, '')}T000000`);
      else if (t.instant) exdates.push(localKey(toLocal(t.instant, start?.tz && start.tz !== 'UTC' ? start.tz : fallbackTz)));
    }
  }
  const recurrence = one('RECURRENCE-ID');
  const recurrenceTime = recurrence ? readTime(recurrence, start?.tz ?? fallbackTz) : null;
  const zone = start?.tz && start.tz !== 'UTC' ? start.tz : null;
  return {
    uid: text('UID'), title: text('SUMMARY') ?? '(No title)', description: text('DESCRIPTION'), location: text('LOCATION'),
    allDay, start: start?.instant ?? null, end: end?.instant ?? null,
    startDate: start?.date ?? null, endDate: allDay ? (end?.date && end.date > start!.date! ? addDay(end.date, -1) : start!.date!) : null,
    timeZone: zone, rrule: one('RRULE')?.value ?? null, exdates,
    recurrenceId: recurrenceTime ? (recurrenceTime.date ? `${recurrenceTime.date.replace(/-/g, '')}T000000` : localKey(toLocal(recurrenceTime.instant!, zone ?? fallbackTz))) : null,
    status: text('STATUS')?.toUpperCase() ?? null, transparent: text('TRANSP')?.toUpperCase() === 'TRANSPARENT', private: ['PRIVATE', 'CONFIDENTIAL'].includes(text('CLASS')?.toUpperCase() ?? ''),
    url: text('URL'),
    attendees: props.filter((p) => p.name === 'ATTENDEE').map((p) => ({
      email: p.value.replace(/^mailto:/i, '').toLowerCase(), name: p.params.CN ?? null,
      rsvp: p.params.PARTSTAT === 'ACCEPTED' ? 'yes' as const : p.params.PARTSTAT === 'DECLINED' ? 'no' as const : p.params.PARTSTAT === 'TENTATIVE' ? 'maybe' as const : null,
      optional: p.params.ROLE === 'OPT-PARTICIPANT',
    })).filter((a) => a.email.includes('@')),
    organizerEmail: one('ORGANIZER')?.value.replace(/^mailto:/i, '').toLowerCase() ?? null,
  };
}
