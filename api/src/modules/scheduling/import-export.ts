// Bringing entries in from a calendar file or a spreadsheet, with a look before anything is saved, and taking a date range out.
// What leaves is neutral ("Appointment", times) unless a person allowed to export asks for details and says why.
import { mayExport } from '../../platform/record-rights.js';
import { rowOpened } from '../../platform/sensitive.js';
import { openTags } from '../../db/scope.js';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import { count } from '../../lib/words.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { parseCsv } from '../exchange/table.js';
import { calendarLevel, eventAccess, neutralTitle, requireCalendar } from './access.js';
import { TABLE, type EventRow } from './events.js';
import { buildIcs, parseIcs, type IcsEvent, type ParsedIcsEvent } from './ics.js';
import { assertCanImport, importParsed } from './interop.js';
import { toIcsEvent } from './notify.js';
import { fromLocal, startOfDay } from './tz.js';

export interface FileRow { line: number; item: ParsedIcsEvent | null; title: string; problem: string | null }

const HEADERS: Record<string, string[]> = {
  title: ['subject', 'title', 'summary', 'event name', 'name'], startDate: ['start date', 'date', 'start day'], startTime: ['start time', 'time'], endDate: ['end date', 'end day'], endTime: ['end time'],
  allDay: ['all day event', 'all day', 'all-day'], description: ['description', 'notes', 'body'], location: ['location', 'where', 'address'], private: ['private', 'sensitivity'], showAs: ['show time as', 'show as'],
};
const yes = (v: string) => /^(true|yes|y|1|x|private|confidential)$/i.test(v.trim());

export function readDate(text: string): string | null {
  const t = text.trim();
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t); const us = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4}|\d{2})$/.exec(t);
  const [y, m, d] = iso ? [Number(iso[1]), Number(iso[2]), Number(iso[3])] : us ? [Number(us[3]) + (us[3]!.length === 2 ? 2000 : 0), Number(us[1]), Number(us[2])] : [0, 0, 0];
  const real = new Date(Date.UTC(y!, m! - 1, d));
  return y && real.getUTCMonth() === m! - 1 && real.getUTCDate() === d ? real.toISOString().slice(0, 10) : null;
}
export function readTime(text: string): { h: number; mi: number } | null {
  const m = /^(\d{1,2})(?::(\d{2}))?(?::\d{2})?\s*([ap])?\.?\s*m?\.?$/i.exec(text.trim());
  if (!m) return null;
  let h = Number(m[1]); const mi = Number(m[2] ?? 0);
  if (m[3]) { if (h < 1 || h > 12) return null; h = (h % 12) + (m[3].toLowerCase() === 'p' ? 12 : 0); }
  return h > 23 || mi > 59 ? null : { h, mi };
}

/** The rows of a spreadsheet saved by Google Calendar, Outlook or by hand. Times are read in the calendar's own zone. */
export function readCsv(text: string, tz: string): FileRow[] {
  const table = parseCsv(text.replace(/^\uFEFF/, '')).filter((r) => r.some((c) => c.trim()));
  const head = (table[0] ?? []).map((h) => h.trim().toLowerCase());
  const at = (key: string) => head.findIndex((h) => HEADERS[key]!.includes(h));
  const col = Object.fromEntries(Object.keys(HEADERS).map((k) => [k, at(k)])) as Record<string, number>;
  if (col.title! < 0 || col.startDate! < 0) throw badRequest('The first row must name the columns, with at least Subject and Start Date.');
  return table.slice(1).map((cells, i): FileRow => {
    const get = (key: string) => (col[key]! >= 0 ? (cells[col[key]!] ?? '').trim() : '');
    const line = i + 2; const title = get('title');
    const bad = (problem: string): FileRow => ({ line, item: null, title, problem });
    if (!title) return bad('Subject is missing.');
    const startDate = readDate(get('startDate')); if (!startDate) return bad(get('startDate') ? `Start Date "${get('startDate')}" is not a date.` : 'Start Date is missing.');
    const endDate = get('endDate') ? readDate(get('endDate')) : startDate; if (!endDate) return bad(`End Date "${get('endDate')}" is not a date.`);
    if (endDate < startDate) return bad('End Date is before Start Date.');
    const allDay = get('allDay') ? yes(get('allDay')) : !get('startTime');
    const base = { uid: `${createHash('sha256').update([title, startDate, get('startTime'), get('location')].join('|')).digest('hex').slice(0, 32)}@csv-import`, title, description: get('description') || null, location: get('location') || null, timeZone: tz, rrule: null, exdates: [], recurrenceId: null, status: null,
      transparent: /^(free|4|3)$/i.test(get('showAs')), private: yes(get('private')), url: null, attendees: [], organizerEmail: null };
    if (allDay) return { line, title, problem: null, item: { ...base, allDay: true, start: null, end: null, startDate, endDate } };
    const from = readTime(get('startTime')); if (!from) return bad(get('startTime') ? `Start Time "${get('startTime')}" is not a time.` : 'Start Time is missing.');
    const to = get('endTime') ? readTime(get('endTime')) : null; if (get('endTime') && !to) return bad(`End Time "${get('endTime')}" is not a time.`);
    const moment = (day: string, t: { h: number; mi: number }) => { const [y, m, d] = day.split('-').map(Number); return fromLocal({ y: y!, m: m!, d: d!, h: t.h, mi: t.mi, s: 0 }, tz); };
    const start = moment(startDate, from); const end = to ? moment(endDate, to) : new Date(start.getTime() + 3_600_000);
    if (end <= start) return bad('The end is not after the start.');
    return { line, title, problem: null, item: { ...base, allDay: false, start, end, startDate: null, endDate: null } };
  });
}

function readFile(text: string, type: 'ics' | 'csv', tz: string): FileRow[] {
  if (type === 'csv') return readCsv(text, tz);
  try { return parseIcs(text, tz).map((item, i) => ({ line: i + 1, item, title: item.title, problem: item.status === 'CANCELLED' ? 'Canceled in the file.' : null })); }
  catch (error) { throw badRequest((error as Error).message); }
}
const file = {
  calendar_id: z.uuid('Calendar is required.').describe('The calendar the entries go into. The person must be able to change it.'),
  file_type: z.enum(['ics', 'csv']).describe('ics for a calendar file, csv for a spreadsheet with Subject, Start Date, Start Time, End Date, End Time, All Day Event, Description, Location and Private columns.'),
  text: z.string().min(1, 'The file is empty.').max(10 * 1024 * 1024).describe('The text of the file.'),
};
async function read(ctx: Ctx, i: { calendar_id: string; file_type: 'ics' | 'csv'; text: string }) {
  const calendar = await assertCanImport(ctx, i.calendar_id);
  const rows = readFile(i.text, i.file_type, calendar.time_zone ?? ctx.agency.timezone);
  if (!rows.length) throw fieldError('text', 'The file has no entries.');
  if (rows.length > 5000) throw fieldError('text', 'The file has more than 5,000 entries. Split it into smaller files.');
  return { calendar, rows };
}

defineAction({
  name: 'preview_calendar_import', title: 'Preview calendar import', effect: 'read', permission: ['calendar_event.create'],
  description: 'Reads a calendar file or spreadsheet and says how many entries would be added or updated, and which rows cannot be read and why. Saves nothing.',
  input: z.object(file),
  run: async (ctx, i) => {
    const { calendar, rows } = await read(ctx, i);
    const known = new Set((await query<{ ics_uid: string }>(`select ics_uid from ${TABLE} where agency_id = $1 and calendar_id = $2 and deleted_at is null and ics_uid = any($3::text[])`, [ctx.agency.id, calendar.id, rows.map((r) => r.item?.uid).filter(Boolean)])).map((r) => r.ics_uid));
    const good = rows.filter((r) => r.item && !r.problem);
    return { calendar: calendar.name, total: rows.length, new: good.filter((r) => !known.has(r.item!.uid ?? '')).length, update: good.filter((r) => known.has(r.item!.uid ?? '')).length,
      problems: rows.filter((r) => r.problem).slice(0, 200).map((r) => ({ line: r.line, title: r.title, problem: r.problem })), problem_count: rows.filter((r) => r.problem).length,
      first: good.slice(0, 50).map((r) => ({ line: r.line, title: r.title, all_day: r.item!.allDay, start_at: r.item!.start?.toISOString() ?? null, end_at: r.item!.end?.toISOString() ?? null, start_date: r.item!.startDate, end_date: r.item!.endDate, repeats: Boolean(r.item!.rrule), known: known.has(r.item!.uid ?? '') })) };
  },
});
defineAction({
  name: 'import_calendar_entries', title: 'Import calendar entries', effect: 'change', permission: ['calendar_event.create'],
  description: 'Adds the readable entries of a calendar file or spreadsheet to a calendar. An entry imported before is updated, not doubled. Rows that cannot be read are left out.',
  input: z.object({ ...file, kind: z.enum(['event', 'blocked', 'out_of_office']).default('event').describe('What the entries are saved as.') }),
  run: async (ctx, i) => {
    const { calendar, rows } = await read(ctx, i);
    const result = await importParsed(ctx, calendar, rows.filter((r) => r.item && !r.problem).map((r) => r.item!), { kind: i.kind });
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'import', object: 'calendar_event', summary: `Imported ${count(result.created, 'entry', 'entries')} into "${calendar.name}"${result.updated ? `, updated ${result.updated}` : ''}`, ip: ctx.ip });
    return { ...result, skipped: result.skipped + rows.filter((r) => r.problem).length };
  },
});

defineAction({
  name: 'export_calendar', title: 'Export calendar', effect: 'final', permission: [],
  description: 'Makes a calendar file of one calendar, for all dates or a range. Members’ appointments are "Appointment" with their time only, unless details are asked for with a reason by someone allowed to export data.',
  input: z.object({
    calendar_id: z.uuid('Calendar is required.').describe('The calendar.'), from: z.iso.date().optional().describe('First day. Left out: everything.'), to: z.iso.date().optional().describe('Last day.'),
    details: z.boolean().default(false).describe('Include titles, notes and places.'), reason: z.string().trim().max(500).optional().describe('Why the details are needed. Required with details.'),
  }),
  run: async (ctx, i) => {
    const calendar = await requireCalendar(ctx, i.calendar_id, 'details');
    if (i.details && !mayExport(ctx, 'calendar_event')) throw forbidden('Your role does not allow you to export details.');
    if (i.details && !i.reason) throw fieldError('reason', 'Reason is required.');
    if (i.from && i.to && i.to < i.from) throw fieldError('to', 'Last day must be on or after First day.');
    const tz = calendar.time_zone ?? ctx.agency.timezone; const level = calendarLevel(ctx, calendar);
    const from = i.from ? startOfDay(i.from, tz) : null; const to = i.to ? new Date(startOfDay(i.to, tz).getTime() + 26 * 3_600_000) : null;
    const rows = await openTags('calendar', () => query<EventRow>(`select * from ${TABLE} where agency_id = $1 and calendar_id = $2 and deleted_at is null and ($4::timestamptz is null or start_at < $4) and ($3::timestamptz is null or end_at > $3 or (rrule is not null and (series_until is null or series_until > $3))) order by start_at limit 20000`, [ctx.agency.id, calendar.id, from, to]));
    const byId = new Map(rows.map((r) => [r.id, r]));
    const events: IcsEvent[] = rows.filter((r) => !(r.series_id && r.original_start && !byId.has(r.series_id))).map((r) => {
      const master = r.series_id ? byId.get(r.series_id) : undefined;
      const open = i.details && eventAccess(ctx, level, r).see === 'details' && rowOpened(r);
      return { ...toIcsEvent(r, ctx.agency.timezone, { minimal: !open, title: open ? r.title : neutralTitle(r), recurrenceId: master ? r.original_start : null }), ...(master ? { uid: master.ics_uid ?? `${master.id}@supportsync` } : {}) };
    });
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', rows: events.length, object: 'calendar_event', summary: `Exported calendar "${calendar.name}" (${count(events.length, 'entry', 'entries')}, ${i.details ? `with details: ${i.reason}` : 'times only'})`, ip: ctx.ip });
    return { file_name: `${calendar.name.replace(/[^\w -]+/g, '').trim() || 'calendar'}.ics`, entries: events.length, ics: buildIcs(events, { name: calendar.name, timeZone: tz, now: now() }) };
  },
});
