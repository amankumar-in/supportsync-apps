// Free/busy arithmetic, working hours, find-a-time, booking slots, conflict checks and waitlist
// matching. No database access here: callers load the facts and these functions do the reasoning,
// so every rule can be unit tested.
import { count } from '../../lib/words.js';
import { addDays, dateOf, datesInRange, fromLocal, localDate, parseDate, parseTime, toLocal, weekdayOf, WEEKDAYS, type Weekday } from './tz.js';

export interface Interval { start: number; end: number }
const MIN = 60_000;

/** Sorted, non-overlapping intervals covering the same time. */
export function merge(intervals: Interval[]): Interval[] {
  const sorted = intervals.filter((i) => i.end > i.start).sort((a, b) => a.start - b.start);
  const out: Interval[] = [];
  for (const i of sorted) {
    const last = out[out.length - 1];
    if (last && i.start <= last.end) last.end = Math.max(last.end, i.end);
    else out.push({ ...i });
  }
  return out;
}

/** The parts of `base` not covered by `remove`. */
export function subtract(base: Interval[], remove: Interval[]): Interval[] {
  const cuts = merge(remove);
  const out: Interval[] = [];
  for (const b of merge(base)) {
    let cursor = b.start;
    for (const c of cuts) {
      if (c.end <= cursor) continue;
      if (c.start >= b.end) break;
      if (c.start > cursor) out.push({ start: cursor, end: c.start });
      cursor = Math.max(cursor, c.end);
    }
    if (cursor < b.end) out.push({ start: cursor, end: b.end });
  }
  return out;
}

export function intersect(a: Interval[], b: Interval[]): Interval[] {
  const x = merge(a);
  const y = merge(b);
  const out: Interval[] = [];
  for (let i = 0, j = 0; i < x.length && j < y.length;) {
    const start = Math.max(x[i]!.start, y[j]!.start);
    const end = Math.min(x[i]!.end, y[j]!.end);
    if (end > start) out.push({ start, end });
    if (x[i]!.end < y[j]!.end) i++; else j++;
  }
  return out;
}

export const overlaps = (a: Interval, b: Interval) => a.start < b.end && b.start < a.end;
const covered = (slot: Interval, within: Interval[]) => within.some((w) => w.start <= slot.start && w.end >= slot.end);
const hits = (slot: Interval, busy: Interval[]) => busy.some((b) => overlaps(slot, b));

// ---------- Working hours ----------

export interface HoursBlock {
  start: string; end: string;
  /** Where the person works in this block: a site, home or the field. */
  location?: string; site_id?: string;
  /** When set, only these appointment types, programs or locations can be booked in the block. */
  appointment_type_ids?: string[]; program_ids?: string[]; modalities?: string[];
  /** When set, the block is kept for members of these payers (health plans). */
  payer_ids?: string[];
}
export type WeeklyHours = Partial<Record<Weekday, HoursBlock[]>>;
export interface Schedule {
  hours: WeeklyHours;
  time_zone: string;
  /** First and last calendar date the schedule applies (inclusive); null means open-ended. */
  effective_from?: string | null; effective_to?: string | null;
}
/** One day's hours that replace the weekly schedule. An empty list means not working that day. */
export type DayOverrides = Record<string, HoursBlock[]>;
export interface WorkingBlock extends Interval { block: HoursBlock; date: string }

/**
 * Working time between two instants. When several schedules cover a date, the one that started most
 * recently wins. A date-specific override replaces the whole day.
 */
export function workingBlocks(schedules: Schedule[], overrides: DayOverrides, from: number, to: number, fallbackTz: string): WorkingBlock[] {
  const out: WorkingBlock[] = [];
  const zones = new Set(schedules.map((s) => s.time_zone));
  if (!zones.size) zones.add(fallbackTz);
  for (const tz of zones) {
    for (const date of datesInRange(from - 86_400_000, to + 86_400_000, tz)) {
      let blocks: HoursBlock[] | undefined;
      if (overrides[date]) { if (tz === (schedules[0]?.time_zone ?? fallbackTz)) blocks = overrides[date]; else continue; }
      else {
        const active = schedules
          .filter((s) => s.time_zone === tz && (!s.effective_from || s.effective_from <= date) && (!s.effective_to || s.effective_to >= date))
          .sort((a, b) => (b.effective_from ?? '').localeCompare(a.effective_from ?? ''))[0];
        // Only the winning schedule across all zones counts for this date.
        const winner = schedules
          .filter((s) => (!s.effective_from || s.effective_from <= date) && (!s.effective_to || s.effective_to >= date))
          .sort((a, b) => (b.effective_from ?? '').localeCompare(a.effective_from ?? ''))[0];
        if (!active || active !== winner) continue;
        const day = parseDate(date);
        blocks = active.hours[WEEKDAYS[weekdayOf(day.y, day.m, day.d)]!] ?? [];
      }
      const day = parseDate(date);
      for (const block of blocks ?? []) {
        const s = parseTime(block.start);
        const e = parseTime(block.end);
        const start = fromLocal({ ...day, h: s.h, mi: s.mi, s: 0 }, tz).getTime();
        // "24:00" means the block runs to midnight.
        const end = (e.h === 24 ? fromLocal({ ...addDays(day, 1), h: 0, mi: 0, s: 0 }, tz) : fromLocal({ ...day, h: e.h, mi: e.mi, s: 0 }, tz)).getTime();
        const clipped = { start: Math.max(start, from), end: Math.min(end, to) };
        if (clipped.end > clipped.start) out.push({ ...clipped, block, date });
      }
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

export function validateHours(hours: unknown): WeeklyHours {
  const out: WeeklyHours = {};
  if (!hours || typeof hours !== 'object') return out;
  for (const day of WEEKDAYS) {
    const list = (hours as Record<string, unknown>)[day];
    if (!Array.isArray(list)) continue;
    const blocks = list.map((raw) => validateBlock(raw)).sort((a, b) => a.start.localeCompare(b.start));
    for (let i = 1; i < blocks.length; i++) if (blocks[i]!.start < blocks[i - 1]!.end) throw new Error('Working hours on the same day cannot overlap.');
    out[day] = blocks;
  }
  return out;
}

export function validateBlock(raw: unknown): HoursBlock {
  const block = (raw ?? {}) as Record<string, unknown>;
  const time = /^([01]\d|2[0-3]):[0-5]\d$/;
  const start = String(block.start ?? '');
  const end = String(block.end ?? '');
  if (!time.test(start) || !(time.test(end) || end === '24:00')) throw new Error('Enter working hours as times such as 09:00 and 17:30.');
  if (end <= start) throw new Error('Working hours must end after they start.');
  const list = (v: unknown) => (Array.isArray(v) && v.length ? v.map(String) : undefined);
  return {
    start, end,
    ...(block.location ? { location: String(block.location) } : {}), ...(block.site_id ? { site_id: String(block.site_id) } : {}),
    ...(list(block.appointment_type_ids) ? { appointment_type_ids: list(block.appointment_type_ids) } : {}),
    ...(list(block.program_ids) ? { program_ids: list(block.program_ids) } : {}), ...(list(block.modalities) ? { modalities: list(block.modalities) } : {}),
    ...(list(block.payer_ids) ? { payer_ids: list(block.payer_ids) } : {}),
  };
}

/** Whether a working block may be used for this kind of appointment. */
export function blockAllows(block: HoursBlock, want: { appointment_type_id?: string | null; program_id?: string | null; modality?: string | null; site_id?: string | null; payer_id?: string | null }): boolean {
  if (block.payer_ids?.length && want.payer_id && !block.payer_ids.includes(want.payer_id)) return false;
  if (block.appointment_type_ids?.length && want.appointment_type_id && !block.appointment_type_ids.includes(want.appointment_type_id)) return false;
  if (block.program_ids?.length && want.program_id && !block.program_ids.includes(want.program_id)) return false;
  if (block.modalities?.length && want.modality && !block.modalities.includes(want.modality)) return false;
  if (block.site_id && want.site_id && block.site_id !== want.site_id) return false;
  return true;
}

// ---------- Find a time ----------

export interface Party {
  id: string;
  busy: Interval[];
  /** Working time; null or undefined means "no working hours set", which counts as always available. */
  working?: Interval[] | null;
}

export interface FindTimeInput {
  from: number; to: number;
  durationMin: number;
  /** Candidate start times fall on this grid, counted from each hour (default 15). */
  stepMin?: number;
  required: Party[];
  optional?: Party[];
  /** Any one of these must be free (for example "a room at the Santa Maria site"). */
  rooms?: Party[];
  limit?: number;
  /** Start no earlier than this instant (for example "now"). */
  notBefore?: number;
  bufferBeforeMin?: number; bufferAfterMin?: number;
  /** Time zone that decides what "one suggestion per part of the day" means; when set, results are spread over days. */
  spreadTz?: string;
}
export interface SuggestedTime { start: number; end: number; room_id: string | null; optional_free: string[]; optional_busy: string[] }

/** Times when every required person is free and working, and (when rooms are given) a room is free. */
export function findTimes(input: FindTimeInput): SuggestedTime[] {
  const step = (input.stepMin ?? 15) * MIN;
  const duration = input.durationMin * MIN;
  const before = (input.bufferBeforeMin ?? 0) * MIN;
  const after = (input.bufferAfterMin ?? 0) * MIN;
  const limit = input.limit ?? 10;
  let open: Interval[] = [{ start: Math.max(input.from, input.notBefore ?? -Infinity), end: input.to }];
  for (const person of input.required) {
    if (person.working) open = intersect(open, person.working);
    open = subtract(open, person.busy.map((b) => ({ start: b.start - after, end: b.end + before })));
  }
  const out: SuggestedTime[] = [];
  const perDay = new Map<string, number>();
  /** When the times of one day are spread, each starts after the one before has ended: three real choices. */
  const taken = new Map<string, number>();
  for (const window of open) {
    for (let start = Math.ceil(window.start / step) * step; start + duration <= window.end; start += step) {
      const slot = { start, end: start + duration };
      let room: string | null = null;
      if (input.rooms?.length) {
        const free = input.rooms.find((r) => !hits(slot, r.busy));
        if (!free) continue;
        room = free.id;
      }
      if (input.spreadTz) {
        const day = localDate(start, input.spreadTz);
        const count = perDay.get(day) ?? 0;
        if (count >= 3) break;
        if (start < (taken.get(day) ?? 0)) continue;
        perDay.set(day, count + 1);
        taken.set(day, start + duration);
      }
      const optional = input.optional ?? [];
      const free = optional.filter((p) => !hits(slot, p.busy) && (!p.working || covered(slot, p.working)));
      out.push({ start, end: slot.end, room_id: room, optional_free: free.map((p) => p.id), optional_busy: optional.filter((p) => !free.includes(p)).map((p) => p.id) });
      if (out.length >= limit) return out;
    }
  }
  return out;
}

// ---------- Public booking slots ----------

export interface BookingSlotInput {
  from: number; to: number; now: number; tz: string;
  working: Interval[]; busy: Interval[];
  /** The same busy times widened by each existing appointment's own buffers; a new appointment may not start or end inside them. */
  busyPadded?: Interval[];
  durationMin: number;
  /** Start times are offered every this many minutes, counted from the start of each working block. */
  incrementMin?: number;
  bufferBeforeMin?: number; bufferAfterMin?: number;
  /** The earliest bookable start is this long after now. */
  minNoticeMin?: number;
  /** Nothing is offered further ahead than this many days from today. */
  maxAdvanceDays?: number;
  /** Appointments allowed per local day, counting what is already booked. */
  maxPerDay?: number | null;
  bookedPerDay?: Record<string, number>;
}

/**
 * Bookable start times. The appointment itself must sit inside working time; the buffers around it
 * only have to be clear of other bookings (they may spill outside working hours). Buffers work both
 * ways: the new appointment keeps its own, and stays out of the buffers of what is already booked.
 */
export function bookingSlots(input: BookingSlotInput): number[] {
  const duration = input.durationMin * MIN;
  const increment = (input.incrementMin ?? input.durationMin) * MIN;
  const before = (input.bufferBeforeMin ?? 0) * MIN;
  const after = (input.bufferAfterMin ?? 0) * MIN;
  const earliest = input.now + (input.minNoticeMin ?? 0) * MIN;
  let latest = input.to;
  if (input.maxAdvanceDays !== undefined && input.maxAdvanceDays !== null) {
    const lastDay = addDays(toLocal(input.now, input.tz), input.maxAdvanceDays + 1);
    latest = Math.min(latest, fromLocal({ ...lastDay, h: 0, mi: 0, s: 0 }, input.tz).getTime());
  }
  const busy = merge(input.busy);
  const busyPadded = input.busyPadded ? merge(input.busyPadded) : null;
  const out: number[] = [];
  for (const window of merge(input.working)) {
    for (let start = window.start; start + duration <= window.end; start += increment) {
      if (start < input.from || start < earliest || start + duration > latest) continue;
      if (hits({ start: start - before, end: start + duration + after }, busy)) continue;
      if (busyPadded && hits({ start, end: start + duration }, busyPadded)) continue;
      if (input.maxPerDay) {
        const day = localDate(start, input.tz);
        if ((input.bookedPerDay?.[day] ?? 0) >= input.maxPerDay) continue;
      }
      out.push(start);
    }
  }
  return out;
}

// ---------- Conflicts ----------

export type ConflictCode =
  | 'staff_double_booked' | 'room_double_booked' | 'member_double_booked' | 'outside_working_hours' | 'time_off' | 'holiday'
  | 'buffer' | 'daily_limit' | 'weekly_limit' | 'room_over_capacity' | 'authorization' | 'type_not_allowed' | 'notice' | 'credential' | 'block_limit' | 'agency_rule' | 'long_visit' | 'cannot_open' | 'member_record';

export interface ConflictWarning {
  code: ConflictCode;
  /** Plain-language sentence shown to the person scheduling. */
  message: string;
  /** Who or what the warning is about: a user id, resource id or member id. */
  subject_id?: string; subject_name?: string;
  /** The other event involved, when there is one. */
  event_id?: string;
  /** For a repeating event: which occurrence the warning belongs to. */
  occurrence?: string;
  /** The agency's rule refuses this; no reason overrides it. */
  blocking?: boolean;
  /** Only a question, so that a slip is noticed: whoever may save the entry may answer yes, and nothing is kept as an override. */
  ask?: boolean;
}

/** A visit longer than this is asked about: it is nearly always a wrong time or a wrong end date. */
export const LONG_VISIT_HOURS = 8;

export interface BusyEvent extends Interval {
  id: string; title: string;
  staff_ids: string[]; resource_ids: string[]; member_ids: string[];
  /** out_of_office blocks are reported as time off instead of a double booking. */
  kind: string;
  /** Who may be told this entry's own title in a conflict message: its owners. Everyone else gets a neutral name. */
  guard?: { restricted?: boolean; private: boolean; outside: boolean; owners: string[]; hasMember: boolean; /** Somebody who is not yet a member. */ lead?: string | null };
  buffer_before_min?: number; buffer_after_min?: number;
}

export interface ConflictInput {
  candidate: Interval & { id?: string | null; staff_ids: string[]; resource_ids: string[]; member_ids: string[]; all_day?: boolean; buffer_before_min?: number; buffer_after_min?: number; travel_before_min?: number; travel_after_min?: number };
  /** Events that take up time (not cancelled, not marked "free"), around the candidate. */
  others: BusyEvent[];
  /** Working time per staff id; a missing or null entry means no working hours are set. */
  working?: Record<string, Interval[] | null | undefined>;
  holidays?: Array<{ date: string; name: string }>;
  tz: string;
  names?: Record<string, string>;
  /** Appointments already on the same local day / week, per staff id, and the limits that apply. */
  limits?: Record<string, { perDay?: number | null; perWeek?: number | null; dayCount: number; weekCount: number }>;
}

export function detectConflicts(input: ConflictInput): ConflictWarning[] {
  const { candidate: c } = input;
  const out: ConflictWarning[] = [];
  const name = (id: string) => input.names?.[id] ?? 'This person';
  const padded = { start: c.start - (c.buffer_before_min ?? 0) * MIN, end: c.end + (c.buffer_after_min ?? 0) * MIN };
  for (const other of input.others) {
    if (other.id === c.id) continue;
    const otherPadded = { start: other.start - (other.buffer_before_min ?? 0) * MIN, end: other.end + (other.buffer_after_min ?? 0) * MIN };
    const direct = overlaps(c, other);
    const near = !direct && (overlaps(padded, other) || overlaps(c, otherPadded));
    // The way there and back is taken too.
    const travel = !direct && overlaps({ start: c.start - (c.travel_before_min ?? 0) * MIN, end: c.end + (c.travel_after_min ?? 0) * MIN }, other);
    if (!direct && !near && !travel) continue;
    for (const staff of c.staff_ids) {
      if (!other.staff_ids.includes(staff)) continue;
      if (other.kind === 'out_of_office') { if (direct) out.push({ code: 'time_off', message: `${name(staff)} is out of the office at this time.`, subject_id: staff, subject_name: input.names?.[staff], event_id: other.id }); }
      else if (direct) out.push({ code: 'staff_double_booked', message: `${name(staff)} already has "${other.title}" at this time.`, subject_id: staff, subject_name: input.names?.[staff], event_id: other.id });
      else if (travel) out.push({ code: 'buffer', message: `${name(staff)}: the travel time runs into “${other.title}”.`, subject_id: staff, subject_name: input.names?.[staff], event_id: other.id });
      else out.push({ code: 'buffer', message: `${name(staff)}: “${other.title}” is within the buffer time set for this appointment type.`, subject_id: staff, subject_name: input.names?.[staff], event_id: other.id });
    }
    if (!direct) continue;
    for (const resource of c.resource_ids) {
      if (other.resource_ids.includes(resource)) out.push({ code: 'room_double_booked', message: `${input.names?.[resource] ?? 'This room or resource'} is already booked for "${other.title}" at this time.`, subject_id: resource, subject_name: input.names?.[resource], event_id: other.id });
    }
    for (const member of c.member_ids) {
      if (other.member_ids.includes(member)) out.push({ code: 'member_double_booked', message: `${input.names?.[member] ?? 'This member'} already has another appointment at this time.`, subject_id: member, subject_name: input.names?.[member], event_id: other.id });
    }
  }
  if (!c.all_day) {
    for (const staff of c.staff_ids) {
      const working = input.working?.[staff];
      if (working && !covered(c, merge(working))) out.push({ code: 'outside_working_hours', message: `This is outside ${name(staff)}'s working hours.`, subject_id: staff, subject_name: input.names?.[staff] });
    }
  }
  if (input.holidays?.length) {
    const days = new Set(datesInRange(c.start, c.end, input.tz));
    for (const holiday of input.holidays) if (days.has(holiday.date)) out.push({ code: 'holiday', message: `${formatDate(holiday.date)} is a holiday (${holiday.name}).` });
  }
  for (const staff of c.staff_ids) {
    const limit = input.limits?.[staff];
    if (!limit) continue;
    if (limit.perDay && limit.dayCount >= limit.perDay) out.push({ code: 'daily_limit', message: `${name(staff)} already has ${count(limit.dayCount, 'appointment')} that day (the limit is ${limit.perDay}).`, subject_id: staff, subject_name: input.names?.[staff] });
    if (limit.perWeek && limit.weekCount >= limit.perWeek) out.push({ code: 'weekly_limit', message: `${name(staff)} already has ${count(limit.weekCount, 'appointment')} that week (the limit is ${limit.perWeek}).`, subject_id: staff, subject_name: input.names?.[staff] });
  }
  return out;
}

const formatDate = (date: string) => {
  const d = parseDate(date);
  return new Intl.DateTimeFormat('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(d.y, d.m - 1, d.d)));
};

// ---------- Waitlist ----------

export interface WaitlistPrefs {
  id: string;
  appointment_type_id?: string | null;
  preferred_staff?: string[] | null;
  /** Weekday keys (mon, tue, …). Empty means any day. */
  preferred_days?: string[] | null;
  time_from?: string | null; time_to?: string | null;
  earliest_date?: string | null; latest_date?: string | null;
  site_id?: string | null; modality?: string | null;
  urgency?: string | null;
  /** When the person joined the list (ms). */
  added_at: number;
}
export interface OpenSlot { start: number; end: number; staff_id?: string | null; appointment_type_id?: string | null; site_id?: string | null; modality?: string | null; tz: string }
export interface WaitlistMatch { id: string; score: number; reasons: string[] }

const URGENCY: Record<string, number> = { urgent: 300, high: 200, normal: 100, low: 0 };

/** Waitlist entries a freed slot suits, best first: urgency, then how well it fits, then who has waited longest. */
export function matchWaitlist(entries: WaitlistPrefs[], slot: OpenSlot): WaitlistMatch[] {
  const local = toLocal(slot.start, slot.tz);
  const endLocal = toLocal(slot.end, slot.tz);
  const date = dateOf(local);
  const day = WEEKDAYS[weekdayOf(local.y, local.m, local.d)]!;
  const startTime = `${String(local.h).padStart(2, '0')}:${String(local.mi).padStart(2, '0')}`;
  const endTime = dateOf(endLocal) === date ? `${String(endLocal.h).padStart(2, '0')}:${String(endLocal.mi).padStart(2, '0')}` : '24:00';
  const out: Array<WaitlistMatch & { added: number }> = [];
  for (const e of entries) {
    const reasons: string[] = [];
    if (e.appointment_type_id && slot.appointment_type_id && e.appointment_type_id !== slot.appointment_type_id) continue;
    if (e.earliest_date && date < e.earliest_date) continue;
    if (e.latest_date && date > e.latest_date) continue;
    if (e.preferred_days?.length && !e.preferred_days.includes(day)) continue;
    if (e.time_from && startTime < e.time_from.slice(0, 5)) continue;
    if (e.time_to && endTime > e.time_to.slice(0, 5)) continue;
    if (e.site_id && slot.site_id && e.site_id !== slot.site_id) continue;
    if (e.modality && slot.modality && e.modality !== slot.modality) continue;
    let score = URGENCY[e.urgency ?? 'normal'] ?? 100;
    if (e.urgency === 'urgent' || e.urgency === 'high') reasons.push(e.urgency === 'urgent' ? 'Marked urgent' : 'High priority');
    if (e.preferred_staff?.length) {
      if (slot.staff_id && e.preferred_staff.includes(slot.staff_id)) { score += 40; reasons.push('With a preferred staff member'); }
      else score -= 30;
    }
    if (e.appointment_type_id && e.appointment_type_id === slot.appointment_type_id) { score += 20; reasons.push('Same appointment type'); }
    if (e.preferred_days?.length) { score += 10; reasons.push('On a preferred day'); }
    if (e.time_from || e.time_to) { score += 10; reasons.push('Within preferred hours'); }
    const waited = Math.max(0, Math.floor((slot.start - e.added_at) / 86_400_000));
    reasons.push(waited === 1 ? 'Waiting 1 day' : `Waiting ${count(waited, 'day')}`);
    out.push({ id: e.id, score: score + Math.min(waited, 60) * 0.5, reasons, added: e.added_at });
  }
  return out.sort((a, b) => b.score - a.score || a.added - b.added).map(({ added: _added, ...rest }) => rest);
}
