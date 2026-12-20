// Calendar files (.ics), the Google and Microsoft adapters against a fake HTTP layer, token
// encryption and reminder rules. No network and no database.
import { describe, expect, it } from 'vitest';
import { resolveReminders as resolveType } from '../../src/modules/scheduling/jobs-rules.js';
import { buildIcs, parseIcs } from '../../src/modules/scheduling/ics.js';
import { ProviderError, type FetchLike } from '../../src/modules/scheduling/sync/adapter.js';
import { fromGoogle, googleAdapter, toGoogle } from '../../src/modules/scheduling/sync/google.js';
import { microsoftAdapter, toGraph, toGraphRecurrence } from '../../src/modules/scheduling/sync/microsoft.js';

const LA = 'America/Los_Angeles';

describe('calendar files', () => {
  const event = {
    uid: 'abc-123@supportsync', title: 'Team huddle; room B, 2nd floor', description: 'Line one\nLine two', location: 'Santa Maria office', timeZone: LA,
    start: new Date('2027-03-01T17:00:00Z'), end: new Date('2027-03-01T17:30:00Z'), rrule: 'FREQ=WEEKLY;BYDAY=MO,WE', exdates: ['20270308T090000'], alarms: [10],
    organizer: { name: 'Ana Ortiz', email: 'ana@example.test' }, attendees: [{ email: 'guest@example.test', name: 'Guest', rsvp: 'yes' as const, optional: true }],
  };
  it('writes a repeating event with its time zone, removed dates, guests and a reminder', () => {
    const ics = buildIcs([event], { name: 'Ana', now: new Date('2027-01-01T00:00:00Z') });
    expect(ics).toContain('DTSTART;TZID=America/Los_Angeles:20270301T090000');
    expect(ics).toContain('RRULE:FREQ=WEEKLY;BYDAY=MO,WE');
    expect(ics).toContain('EXDATE;TZID=America/Los_Angeles:20270308T090000');
    expect(ics).toContain('SUMMARY:Team huddle\\; room B\\, 2nd floor');
    expect(ics).toContain('DESCRIPTION:Line one\\nLine two');
    expect(ics).toContain('TRIGGER:-PT10M');
    expect(ics.split('\r\n').every((line) => Buffer.byteLength(line) <= 75)).toBe(true);
  });
  it('reads back what it wrote', () => {
    const [parsed] = parseIcs(buildIcs([event]), 'UTC');
    expect(parsed).toMatchObject({ uid: 'abc-123@supportsync', title: 'Team huddle; room B, 2nd floor', description: 'Line one\nLine two', location: 'Santa Maria office', allDay: false, timeZone: LA, rrule: 'FREQ=WEEKLY;BYDAY=MO,WE', exdates: ['20270308T090000'] });
    expect(parsed!.start!.toISOString()).toBe('2027-03-01T17:00:00.000Z');
    expect(parsed!.attendees).toEqual([{ email: 'guest@example.test', name: 'Guest', rsvp: 'yes', optional: true }]);
  });
  it('reads all-day events, UTC times, durations and Outlook time zone names', () => {
    const text = ['BEGIN:VCALENDAR', 'BEGIN:VEVENT', 'UID:1', 'SUMMARY:Conference', 'DTSTART;VALUE=DATE:20270310', 'DTEND;VALUE=DATE:20270313', 'END:VEVENT',
      'BEGIN:VEVENT', 'UID:2', 'SUMMARY:Call', 'DTSTART:20270310T180000Z', 'DURATION:PT45M', 'TRANSP:TRANSPARENT', 'CLASS:PRIVATE', 'END:VEVENT',
      'BEGIN:VEVENT', 'UID:3', 'SUMMARY:Outlook meeting', 'DTSTART;TZID="Pacific Standard Time":20270315T090000', 'DTEND;TZID="Pacific Standard Time":20270315T100000', 'BEGIN:VALARM', 'TRIGGER:-PT15M', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
    const [conference, call, outlook] = parseIcs(text, LA);
    expect(conference).toMatchObject({ allDay: true, startDate: '2027-03-10', endDate: '2027-03-12' });
    expect(call).toMatchObject({ transparent: true, private: true });
    expect(call!.end!.toISOString()).toBe('2027-03-10T18:45:00.000Z');
    expect(outlook!.start!.toISOString()).toBe('2027-03-15T16:00:00.000Z');
    expect(() => parseIcs('hello', LA)).toThrow(/not a calendar file/);
  });
});

describe('Google Calendar adapter', () => {
  const tokens = { access_token: 'test-access', refresh_token: 'test-refresh', expires_at: Date.now() + 3_600_000 };
  const fake = (handler: (url: URL, init: { method?: string; headers?: Record<string, string>; body?: string }) => { status?: number; body: unknown }) => {
    const calls: Array<{ url: URL; method: string; headers: Record<string, string>; body: unknown }> = [];
    const fetchImpl: FetchLike = async (url, init = {}) => {
      const parsed = new URL(url);
      calls.push({ url: parsed, method: init.method ?? 'GET', headers: init.headers ?? {}, body: init.body && init.headers?.['Content-Type'] === 'application/json' ? JSON.parse(init.body) : init.body });
      const { status = 200, body } = handler(parsed, init);
      return { ok: status < 400, status, text: async () => (body === undefined ? '' : JSON.stringify(body)) };
    };
    return { fetchImpl, calls };
  };

  it('reads changes page by page and keeps the sync token for next time', async () => {
    const { fetchImpl, calls } = fake((url) => url.searchParams.get('pageToken')
      ? { body: { items: [{ id: 'e2', status: 'cancelled' }], nextSyncToken: 'sync-2' } }
      : { body: { items: [{ id: 'e1', etag: '"1"', status: 'confirmed', summary: 'Dentist', start: { dateTime: '2027-03-01T09:00:00-08:00', timeZone: LA }, end: { dateTime: '2027-03-01T10:00:00-08:00', timeZone: LA }, transparency: 'transparent', visibility: 'private' }], nextPageToken: 'p2' } });
    const page = await googleAdapter(fetchImpl).listChanges(tokens, 'primary', 'sync-1', new Date('2027-01-01T00:00:00Z'));
    expect(page).toMatchObject({ cursor: 'sync-2', fullResync: false });
    expect(page.events.map((e) => [e.id, e.status])).toEqual([['e1', 'confirmed'], ['e2', 'cancelled']]);
    expect(page.events[0]).toMatchObject({ title: 'Dentist', showAs: 'free', private: true });
    expect(calls[0]!.url.pathname).toBe('/calendar/v3/calendars/primary/events');
    expect(calls[0]!.url.searchParams.get('syncToken')).toBe('sync-1');
    expect(calls[0]!.url.searchParams.has('timeMin')).toBe(false);
    expect(calls[0]!.headers.Authorization).toBe('Bearer test-access');
  });
  it('starts over with a full read when Google has expired the sync token (410)', async () => {
    const { fetchImpl, calls } = fake((url) => (url.searchParams.get('syncToken') ? { status: 410, body: { error: { code: 410 } } } : { body: { items: [], nextSyncToken: 'fresh' } }));
    const page = await googleAdapter(fetchImpl).listChanges(tokens, 'primary', 'stale', new Date('2027-01-01T00:00:00Z'));
    expect(page).toMatchObject({ cursor: 'fresh', fullResync: true });
    expect(calls[1]!.url.searchParams.get('timeMin')).toBe('2027-01-01T00:00:00.000Z');
  });
  it('creates, changes conditionally and deletes, without Google emailing anyone', async () => {
    const { fetchImpl, calls } = fake((url, init) => (init.method === 'DELETE' ? { status: 410, body: {} } : { body: { id: 'new-1', etag: '"2"', status: 'confirmed' } }));
    const adapter = googleAdapter(fetchImpl);
    await adapter.insert(tokens, 'a@b.test', { status: 'confirmed', title: 'Appointment', start: { dateTime: '2027-03-01T17:00:00.000Z', timeZone: LA }, end: { dateTime: '2027-03-01T18:00:00.000Z', timeZone: LA }, recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=MO'], private: true });
    await adapter.patch(tokens, 'a@b.test', 'new-1', { title: 'Moved' }, '"2"');
    await adapter.remove(tokens, 'a@b.test', 'new-1'); // already gone on Google's side: treated as done
    expect(calls.map((c) => `${c.method} ${c.url.pathname}`)).toEqual(['POST /calendar/v3/calendars/a%40b.test/events', 'PATCH /calendar/v3/calendars/a%40b.test/events/new-1', 'DELETE /calendar/v3/calendars/a%40b.test/events/new-1']);
    expect(calls.every((c) => c.url.searchParams.get('sendUpdates') === 'none')).toBe(true);
    expect(calls[0]!.body).toMatchObject({ summary: 'Appointment', visibility: 'private', recurrence: ['RRULE:FREQ=WEEKLY;BYDAY=MO'], start: { timeZone: LA } });
    expect(calls[1]!.headers['If-Match']).toBe('"2"');
  });
  it('refreshes an expired access token and surfaces other failures', async () => {
    const { fetchImpl, calls } = fake((url) => (url.hostname === 'oauth2.googleapis.com' ? { body: { access_token: 'next', expires_in: 3600 } } : { status: 403, body: { error: 'forbidden' } }));
    const adapter = googleAdapter(fetchImpl, () => 1_000_000);
    expect(await adapter.refresh(tokens)).toMatchObject({ access_token: 'next', refresh_token: 'test-refresh', expires_at: 1_000_000 + 3_600_000 });
    expect(String(calls[0]!.body)).toContain('grant_type=refresh_token');
    await expect(adapter.listCalendars(tokens)).rejects.toBeInstanceOf(ProviderError);
  });
  it('maps fields both ways', () => {
    expect(toGoogle({ showAs: 'free', private: false, attendees: [{ email: 'g@x.test', rsvp: 'maybe' }] })).toEqual({ transparency: 'transparent', visibility: 'default', attendees: [{ email: 'g@x.test', displayName: undefined, optional: false, responseStatus: 'tentative' }] });
    expect(fromGoogle({ id: 'x', recurringEventId: 'series', originalStartTime: { dateTime: '2027-03-08T09:00:00-08:00' }, attendees: [{ email: 'A@X.test', responseStatus: 'declined' }] })).toMatchObject({ recurringEventId: 'series', attendees: [{ email: 'a@x.test', rsvp: 'no' }] });
  });
});

describe('Microsoft 365 adapter', () => {
  it('turns common repeat rules into Graph patterns and leaves out ones Graph cannot express', () => {
    expect(toGraphRecurrence('RRULE:FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,WE;COUNT=6', '2027-03-01')).toEqual({ pattern: { type: 'weekly', interval: 2, daysOfWeek: ['monday', 'wednesday'], firstDayOfWeek: 'monday' }, range: { type: 'numbered', startDate: '2027-03-01', numberOfOccurrences: 6 } });
    expect(toGraphRecurrence('FREQ=MONTHLY;BYDAY=-1FR', '2027-01-29')).toMatchObject({ pattern: { type: 'relativeMonthly', daysOfWeek: ['friday'], index: 'last' }, range: { type: 'noEnd' } });
    expect(toGraphRecurrence('FREQ=MONTHLY;BYDAY=5FR', '2027-01-29')).toBeNull();
    expect(toGraph({ title: 'Appointment', start: { date: '2027-03-10' }, end: { date: '2027-03-11' }, private: true })).toMatchObject({ subject: 'Appointment', isAllDay: true, sensitivity: 'private' });
  });
  it('follows the delta link and skips the series master rows', async () => {
    const pages: Record<string, unknown> = {
      first: { value: [{ id: 'm', type: 'seriesMaster' }, { id: 'o1', type: 'occurrence', subject: 'Standup', start: { dateTime: '2027-03-01T17:00:00.0000000', timeZone: 'UTC' }, end: { dateTime: '2027-03-01T17:15:00.0000000', timeZone: 'UTC' } }], '@odata.nextLink': 'https://graph.microsoft.com/v1.0/next' },
      next: { value: [{ id: 'gone', '@removed': { reason: 'deleted' } }], '@odata.deltaLink': 'https://graph.microsoft.com/v1.0/delta-token' },
    };
    const fetchImpl: FetchLike = async (url) => ({ ok: true, status: 200, text: async () => JSON.stringify(url.endsWith('/next') ? pages.next : pages.first) });
    const page = await microsoftAdapter(fetchImpl).listChanges({ access_token: 't', expires_at: Date.now() + 1000 }, 'cal', null, new Date('2027-01-01T00:00:00Z'));
    expect(page.cursor).toBe('https://graph.microsoft.com/v1.0/delta-token');
    expect(page.events.map((e) => [e.id, e.status, e.start?.dateTime])).toEqual([['o1', 'confirmed', '2027-03-01T17:00:00Z'], ['gone', 'cancelled', undefined]]);
  });
});

describe('which reminders apply', () => {
  const calendar = { default_reminders: [{ minutes: 10, channel: 'in_app' as const }], default_all_day_reminders: [] };
  it('staff get the calendar defaults and the member gets the appointment type reminders', () => {
    const list = resolveType({ reminders: null, use_default_reminders: true, kind: 'appointment', member_id: 'm1', all_day: false }, calendar, [{ minutes: 1440, channel: 'sms' }], [{ minutes: 120, channel: 'email' }]);
    expect(list).toEqual([{ minutes: 10, channel: 'in_app', audience: 'staff' }, { minutes: 1440, channel: 'sms', audience: 'member' }]);
  });
  it('the entry’s own reminders win, and a meeting never texts anyone', () => {
    const own = resolveType({ reminders: [{ minutes: 30, channel: 'email' }, { minutes: 60, channel: 'sms' }], use_default_reminders: true, kind: 'event', member_id: null, all_day: false }, calendar, null, [{ minutes: 120, channel: 'sms' }]);
    expect(own).toEqual([{ minutes: 30, channel: 'email', audience: 'staff' }]);
  });
  it('falls back to the agency’s member reminders, and "no reminders" means none', () => {
    expect(resolveType({ reminders: null, use_default_reminders: true, kind: 'appointment', member_id: 'm1', all_day: false }, undefined, [], [{ minutes: 120, channel: 'sms' }])).toEqual([{ minutes: 120, channel: 'sms', audience: 'member' }]);
    expect(resolveType({ reminders: [], use_default_reminders: false, kind: 'appointment', member_id: 'm1', all_day: false }, calendar, null, [{ minutes: 120, channel: 'sms' }])).toEqual([]);
  });
});
