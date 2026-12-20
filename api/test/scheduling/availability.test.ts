// Free/busy arithmetic, working hours, find-a-time, booking slots, conflicts and waitlist matching.
import { describe, expect, it } from 'vitest';
import { bookingSlots, blockAllows, detectConflicts, findTimes, intersect, matchWaitlist, merge, subtract, validateHours, workingBlocks, type BusyEvent, type Schedule } from '../../src/modules/scheduling/availability.js';
import { fromLocal } from '../../src/modules/scheduling/tz.js';

const LA = 'America/Los_Angeles';
/** An instant from Los Angeles wall-clock time in March 2027. */
const t = (day: number, h: number, mi = 0, month = 3) => fromLocal({ y: 2027, m: month, d: day, h, mi, s: 0 }, LA).getTime();
const span = (day: number, h1: number, m1: number, h2: number, m2: number) => ({ start: t(day, h1, m1), end: t(day, h2, m2) });
const clock = (ms: number) => new Intl.DateTimeFormat('en-US', { timeZone: LA, month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: false }).format(ms);
const busy = (id: string, day: number, h1: number, m1: number, h2: number, m2: number, extra: Partial<BusyEvent> = {}): BusyEvent => ({ id, title: id, ...span(day, h1, m1, h2, m2), staff_ids: [], resource_ids: [], member_ids: [], kind: 'appointment', ...extra });

const weekdays: Schedule = { time_zone: LA, hours: { mon: [{ start: '09:00', end: '12:00' }, { start: '13:00', end: '17:00' }], tue: [{ start: '09:00', end: '17:00' }], wed: [{ start: '09:00', end: '12:00' }, { start: '13:00', end: '17:00' }], thu: [{ start: '09:00', end: '17:00' }], fri: [{ start: '09:00', end: '15:00' }] } };

describe('interval arithmetic', () => {
  it('merges, subtracts and intersects', () => {
    expect(merge([{ start: 5, end: 9 }, { start: 1, end: 3 }, { start: 2, end: 6 }])).toEqual([{ start: 1, end: 9 }]);
    expect(subtract([{ start: 0, end: 10 }], [{ start: 2, end: 4 }, { start: 8, end: 12 }])).toEqual([{ start: 0, end: 2 }, { start: 4, end: 8 }]);
    expect(intersect([{ start: 0, end: 5 }, { start: 7, end: 9 }], [{ start: 3, end: 8 }])).toEqual([{ start: 3, end: 5 }, { start: 7, end: 8 }]);
  });
});

describe('working hours', () => {
  it('gives several blocks per day in local time, also across the daylight saving change', () => {
    const blocks = workingBlocks([weekdays], {}, t(12, 0), t(16, 0), LA); // Fri Mar 12 to Mon Mar 15 (clocks change on the 14th)
    expect(blocks.map((b) => `${clock(b.start)}-${clock(b.end)}`)).toEqual(['3/12, 09:00-3/12, 15:00', '3/15, 09:00-3/15, 12:00', '3/15, 13:00-3/15, 17:00']);
    expect(new Date(blocks[0]!.start).toISOString()).toBe('2027-03-12T17:00:00.000Z');
    expect(new Date(blocks[1]!.start).toISOString()).toBe('2027-03-15T16:00:00.000Z');
  });
  it('a date-specific change replaces the whole day, and an empty one means a day off', () => {
    const blocks = workingBlocks([weekdays], { '2027-03-08': [{ start: '10:00', end: '11:00' }], '2027-03-09': [] }, t(8, 0), t(10, 0), LA);
    expect(blocks.map((b) => `${clock(b.start)}-${clock(b.end)}`)).toEqual(['3/8, 10:00-3/8, 11:00']);
  });
  it('the schedule that started most recently applies', () => {
    const summer: Schedule = { time_zone: LA, effective_from: '2027-03-09', hours: { tue: [{ start: '07:00', end: '11:00' }] } };
    const blocks = workingBlocks([weekdays, summer], {}, t(8, 0), t(10, 0), LA);
    expect(blocks.map((b) => clock(b.start))).toEqual(['3/8, 09:00', '3/8, 13:00', '3/9, 07:00']);
  });
  it('checks hours as they are entered', () => {
    expect(() => validateHours({ mon: [{ start: '09:00', end: '12:00' }, { start: '11:00', end: '13:00' }] })).toThrow(/overlap/);
    expect(() => validateHours({ mon: [{ start: '17:00', end: '09:00' }] })).toThrow(/end after/);
    expect(blockAllows({ start: '09:00', end: '10:00', appointment_type_ids: ['intake'] }, { appointment_type_id: 'follow-up' })).toBe(false);
  });
});

describe('find a time', () => {
  const working = workingBlocks([weekdays], {}, t(8, 0), t(10, 0), LA);
  const ana = { id: 'ana', working, busy: [span(8, 9, 0, 10, 30)] };
  const ben = { id: 'ben', working, busy: [span(8, 11, 0, 12, 0), span(8, 13, 0, 16, 0)] };
  it('suggests only times when every required person is free and working', () => {
    const found = findTimes({ from: t(8, 0), to: t(9, 0), durationMin: 30, required: [ana, ben], limit: 10 });
    expect(found.map((s) => clock(s.start))).toEqual(['3/8, 10:30', '3/8, 16:00', '3/8, 16:15', '3/8, 16:30']);
  });
  it('needs one free room and says which', () => {
    const rooms = [{ id: 'room-a', busy: [span(8, 10, 0, 11, 0)] }, { id: 'room-b', busy: [span(8, 16, 0, 17, 0)] }];
    const found = findTimes({ from: t(8, 0), to: t(9, 0), durationMin: 30, required: [ana, ben], rooms, limit: 10 });
    expect(found.map((s) => `${clock(s.start)} ${s.room_id}`)).toEqual(['3/8, 10:30 room-b', '3/8, 16:00 room-a', '3/8, 16:15 room-a', '3/8, 16:30 room-a']);
  });
  it('reports optional people as free or busy without blocking on them', () => {
    const found = findTimes({ from: t(8, 0), to: t(9, 0), durationMin: 30, required: [ana, ben], optional: [{ id: 'cy', busy: [span(8, 10, 0, 11, 0)] }], limit: 2 });
    expect(found[0]).toMatchObject({ optional_busy: ['cy'], optional_free: [] });
    expect(found[1]).toMatchObject({ optional_free: ['cy'] });
  });
  it('keeps the buffer around existing appointments and never suggests the past', () => {
    const found = findTimes({ from: t(8, 0), to: t(9, 0), durationMin: 30, required: [ana], bufferBeforeMin: 15, bufferAfterMin: 15, notBefore: t(8, 11, 5), limit: 3 });
    expect(found.map((s) => clock(s.start))).toEqual(['3/8, 11:15', '3/8, 11:30', '3/8, 13:00']);
  });
  it('someone with no working hours set counts as always available', () => {
    expect(findTimes({ from: t(8, 6), to: t(8, 8), durationMin: 60, required: [{ id: 'new', busy: [], working: null }] }).map((s) => clock(s.start))[0]).toBe('3/8, 06:00');
  });
});

describe('conflict detection', () => {
  const base = { tz: LA, names: { ana: 'Ana Ortiz', 'room-a': 'Room A', m1: 'Zztest Member' } };
  const candidate = { ...span(8, 10, 0, 11, 0), staff_ids: ['ana'], resource_ids: ['room-a'], member_ids: ['m1'] };
  it('finds a double-booked person, room and member', () => {
    const others = [busy('visit', 8, 10, 30, 11, 30, { staff_ids: ['ana'] }), busy('team meeting', 8, 9, 0, 10, 15, { resource_ids: ['room-a'] }), busy('other visit', 8, 10, 45, 11, 15, { member_ids: ['m1'] })];
    const found = detectConflicts({ ...base, candidate, others });
    expect(found.map((w) => w.code).sort()).toEqual(['member_double_booked', 'room_double_booked', 'staff_double_booked']);
    expect(found.find((w) => w.code === 'staff_double_booked')!.message).toBe('Ana Ortiz already has "visit" at this time.');
  });
  it('touching appointments are not a conflict, and the entry itself is ignored', () => {
    const others = [busy('before', 8, 9, 0, 10, 0, { staff_ids: ['ana'] }), busy('self', 8, 10, 0, 11, 0, { staff_ids: ['ana'] })];
    expect(detectConflicts({ ...base, candidate: { ...candidate, id: 'self' }, others })).toEqual([]);
  });
  it('warns outside working hours, during time off and on a holiday', () => {
    const working = { ana: workingBlocks([weekdays], {}, t(8, 0), t(9, 0), LA) };
    const lunch = { ...span(8, 11, 30, 12, 30), staff_ids: ['ana'], resource_ids: [], member_ids: [] };
    expect(detectConflicts({ ...base, candidate: lunch, others: [], working }).map((w) => w.code)).toEqual(['outside_working_hours']);
    expect(detectConflicts({ ...base, candidate, others: [], working })).toEqual([]);
    const off = [busy('Vacation', 8, 0, 0, 23, 59, { staff_ids: ['ana'], kind: 'out_of_office' })];
    expect(detectConflicts({ ...base, candidate, others: off }).map((w) => w.code)).toEqual(['time_off']);
    const holiday = detectConflicts({ ...base, candidate, others: [], holidays: [{ date: '2027-03-08', name: 'Founders Day' }, { date: '2027-03-09', name: 'Other' }] });
    expect(holiday).toEqual([{ code: 'holiday', message: 'Monday, March 8 is a holiday (Founders Day).' }]);
  });
  it('warns when the buffer of the appointment type is not kept, and on daily limits', () => {
    const others = [busy('earlier', 8, 9, 0, 9, 50, { staff_ids: ['ana'] })];
    expect(detectConflicts({ ...base, candidate: { ...candidate, buffer_before_min: 15 }, others }).map((w) => w.code)).toEqual(['buffer']);
    expect(detectConflicts({ ...base, candidate, others: [], limits: { ana: { perDay: 6, dayCount: 6, weekCount: 10 } } }).map((w) => w.code)).toEqual(['daily_limit']);
  });
});

describe('booking slots', () => {
  const working = workingBlocks([weekdays], {}, t(8, 0), t(10, 0), LA);
  const input = { from: t(8, 0), to: t(9, 0), now: t(7, 12), tz: LA, working, busy: [], durationMin: 60 };
  it('offers start times inside working hours only, on the chosen step', () => {
    expect(bookingSlots(input).map(clock)).toEqual(['3/8, 09:00', '3/8, 10:00', '3/8, 11:00', '3/8, 13:00', '3/8, 14:00', '3/8, 15:00', '3/8, 16:00']);
    expect(bookingSlots({ ...input, incrementMin: 30 }).map(clock).slice(0, 5)).toEqual(['3/8, 09:00', '3/8, 09:30', '3/8, 10:00', '3/8, 10:30', '3/8, 11:00']);
  });
  it('keeps buffers clear around existing bookings', () => {
    const slots = bookingSlots({ ...input, incrementMin: 30, busy: [span(8, 10, 0, 11, 0)], bufferBeforeMin: 15, bufferAfterMin: 30 });
    // 09:00 would end at 10:00 and needs 30 clear minutes after: not offered. After the 11:00 end, 15 minutes before must be clear: 11:30 is not possible (ends 12:30, past the block), so the next is 13:00.
    expect(slots.map(clock)).toEqual(['3/8, 13:00', '3/8, 13:30', '3/8, 14:00', '3/8, 14:30', '3/8, 15:00', '3/8, 15:30', '3/8, 16:00']);
  });
  it('stays out of the buffers of appointments that are already booked', () => {
    const booked = span(8, 10, 0, 11, 0);
    const slots = bookingSlots({ ...input, busy: [booked], busyPadded: [{ start: booked.start, end: booked.end + 15 * 60000 }], bufferAfterMin: 15 });
    expect(slots.map(clock)).toEqual(['3/8, 13:00', '3/8, 14:00', '3/8, 15:00', '3/8, 16:00']);
  });
  it('respects minimum notice', () => {
    const slots = bookingSlots({ ...input, now: t(8, 9, 40), minNoticeMin: 240 });
    expect(slots.map(clock)).toEqual(['3/8, 14:00', '3/8, 15:00', '3/8, 16:00']);
  });
  it('respects the most bookings per day and how far ahead booking is open', () => {
    expect(bookingSlots({ ...input, to: t(10, 0), maxPerDay: 2, bookedPerDay: { '2027-03-08': 2 } }).map(clock)[0]).toBe('3/9, 09:00');
    const far = bookingSlots({ ...input, to: t(20, 0), working: workingBlocks([weekdays], {}, t(8, 0), t(20, 0), LA), maxAdvanceDays: 2 });
    expect(clock(far[far.length - 1]!)).toBe('3/9, 16:00');
  });
  it('never offers a time that overlaps a booking', () => {
    const slots = bookingSlots({ ...input, incrementMin: 15, busy: [span(8, 9, 30, 10, 15)] });
    expect(slots.map(clock).slice(0, 3)).toEqual(['3/8, 10:15', '3/8, 10:30', '3/8, 10:45']);
  });
});

describe('waitlist matching when a slot frees up', () => {
  const slot = { ...span(8, 10, 0, 11, 0), staff_id: 'ana', appointment_type_id: 'intake', tz: LA };
  const added = t(1, 9);
  it('ranks by urgency, then fit, and leaves out people the slot does not suit', () => {
    const matches = matchWaitlist([
      { id: 'any', added_at: added },
      { id: 'urgent', urgency: 'urgent', added_at: t(5, 9) },
      { id: 'prefers-ana', preferred_staff: ['ana'], appointment_type_id: 'intake', added_at: added },
      { id: 'tuesdays-only', preferred_days: ['tue'], added_at: added },
      { id: 'afternoons', time_from: '13:00', added_at: added },
      { id: 'other-type', appointment_type_id: 'follow-up', added_at: added },
      { id: 'too-late', latest_date: '2027-03-05', added_at: added },
      { id: 'prefers-ben', preferred_staff: ['ben'], added_at: added },
    ], slot);
    expect(matches.map((m) => m.id)).toEqual(['urgent', 'prefers-ana', 'any', 'prefers-ben']);
    expect(matches[1]!.reasons).toContain('With a preferred staff member');
  });
  it('between equal matches, the person who has waited longest comes first', () => {
    expect(matchWaitlist([{ id: 'newer', added_at: t(6, 9) }, { id: 'older', added_at: t(2, 9) }], slot).map((m) => m.id)).toEqual(['older', 'newer']);
  });
});
