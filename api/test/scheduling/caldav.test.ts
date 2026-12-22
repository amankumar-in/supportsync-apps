// The Apple / CalDAV adapter against a small server that behaves the way RFC 4791 describes. Not a live iCloud account.
import { beforeEach, describe, expect, it } from 'vitest';

describe('CalDAV calendars', () => {
  let adapter: import('../../src/modules/scheduling/sync/caldav.js').CaldavAdapter;
  let files: Map<string, { ics: string; etag: string }>;
  let log: string[];
  let version = 0;
  const account = { server: 'https://dav.zztest.example', username: 'zztest@example.test', password: 'app-pass' };
  const multi = (rows: string) => `<?xml version="1.0"?><multistatus xmlns="DAV:" xmlns:C="urn:ietf:params:xml:ns:caldav">${rows}</multistatus>`;
  const row = (href: string, prop: string) => `<response><href>${href}</href><propstat><prop>${prop}</prop><status>HTTP/1.1 200 OK</status></propstat></response>`;
  const ics = (body: string) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${body}\r\nEND:VCALENDAR\r\n`;

  beforeEach(async () => {
    process.env.DATABASE_URL ??= 'postgres://localhost:5432/unused'; process.env.BETTER_AUTH_SECRET ??= 'test-only-secret-0123456789-0123456789'; process.env.BETTER_AUTH_URL ??= 'http://localhost:3100';
    const { caldavAdapter } = await import('../../src/modules/scheduling/sync/caldav.js');
    files = new Map(); log = [];
    const answer = (status: number, text = '', headers: Record<string, string> = {}) => ({ status, headers: { get: (n: string) => headers[n.toLowerCase()] ?? null }, text: async () => text });
    adapter = caldavAdapter(async (url, init) => {
      const u = new URL(url); log.push(`${init.method} ${u.host}${u.pathname}`);
      if (init.headers.Authorization !== `Basic ${Buffer.from('zztest@example.test:app-pass').toString('base64')}`) return answer(401);
      if (u.pathname === '/away') return answer(302, '', { location: 'https://elsewhere.test/' });
      if (init.method === 'PROPFIND' && u.pathname === '/') return answer(207, multi(row('/', '<current-user-principal><href>/me/</href></current-user-principal>')));
      if (init.method === 'PROPFIND' && u.pathname === '/me/') return answer(207, multi(row('/me/', '<C:calendar-home-set><href>https://p42.zztest.example/cal/</href></C:calendar-home-set>')));
      if (init.method === 'PROPFIND' && u.pathname === '/cal/') return answer(207, multi(
        row('/cal/', '<resourcetype><collection/></resourcetype>')
        + row('/cal/home/', '<resourcetype><collection/><C:calendar/></resourcetype><displayname>Home</displayname><C:supported-calendar-component-set><C:comp name="VEVENT"/></C:supported-calendar-component-set>')
        + row('/cal/todo/', '<resourcetype><collection/><C:calendar/></resourcetype><displayname>Reminders</displayname><C:supported-calendar-component-set><C:comp name="VTODO"/></C:supported-calendar-component-set>')
        + row('/cal/shared/', '<resourcetype><collection/><C:calendar/></resourcetype><displayname>Family</displayname><current-user-privilege-set><privilege><read/></privilege></current-user-privilege-set>')));
      if (init.method === 'PROPFIND' && u.pathname === '/cal/home/') return answer(207, multi(row('/cal/home/', '<resourcetype><collection/></resourcetype>') + [...files].map(([k, f]) => row(k, `<getetag>${f.etag}</getetag><resourcetype/>`)).join('')));
      if (init.method === 'REPORT') return answer(207, multi([...String(init.body).matchAll(/<d:href>([^<]+)<\/d:href>/g)].map((m) => { const f = files.get(m[1]!)!; return row(m[1]!, `<getetag>${f.etag}</getetag><C:calendar-data><![CDATA[${f.ics}]]></C:calendar-data>`); }).join('')));
      const file = files.get(u.pathname);
      if (init.method === 'PUT') {
        if (init.headers['If-None-Match'] === '*' && file) return answer(412);
        if (init.headers['If-Match'] && init.headers['If-Match'] !== file?.etag) return answer(412);
        const etag = `"v${++version}"`; files.set(u.pathname, { ics: init.body!, etag }); return answer(201, '', { etag });
      }
      if (!file) return answer(404);
      if (init.method === 'DELETE') { files.delete(u.pathname); return answer(204); }
      return answer(200, file.ics, { etag: file.etag });
    }, async () => undefined);
  });

  it('finds the calendars, leaving out task lists, and marks a read-only one', async () => {
    const { tokens, email } = await adapter.connect(account);
    expect(email).toBe('zztest@example.test');
    expect(await adapter.listCalendars(tokens)).toEqual([
      { id: 'https://p42.zztest.example/cal/home/', name: 'Home', primary: true, canEdit: true }, { id: 'https://p42.zztest.example/cal/shared/', name: 'Family', primary: false, canEdit: false }]);
  });
  it('says so when the password is refused, and never follows the server to another company', async () => {
    await expect(adapter.connect({ ...account, password: 'wrong' })).rejects.toThrow(/refused that user name and app password/);
    await expect(adapter.connect({ ...account, server: 'https://dav.zztest.example/away' })).rejects.toThrow(/did not answer like a calendar server/);
    expect(log.some((l) => l.includes('elsewhere'))).toBe(false);
  });
  it('reads only what changed, and reports a removed file as deleted', async () => {
    const { tokens } = await adapter.connect(account); const home = 'https://p42.zztest.example/cal/home/'; const since = new Date('2027-01-01T00:00:00Z');
    files.set('/cal/home/a.ics', { etag: '"1"', ics: ics('BEGIN:VEVENT\r\nUID:a\r\nDTSTART:20270326T200000Z\r\nDTEND:20270326T210000Z\r\nSUMMARY:Dentist\r\nEND:VEVENT') });
    files.set('/cal/home/w.ics', { etag: '"1"', ics: ics('BEGIN:VEVENT\r\nUID:w\r\nDTSTART;TZID=America/Los_Angeles:20270301T090000\r\nDTEND;TZID=America/Los_Angeles:20270301T100000\r\nRRULE:FREQ=WEEKLY\r\nEXDATE;TZID=America/Los_Angeles:20270308T090000\r\nSUMMARY:Class\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:w\r\nRECURRENCE-ID;TZID=America/Los_Angeles:20270315T090000\r\nDTSTART;TZID=America/Los_Angeles:20270315T110000\r\nDTEND;TZID=America/Los_Angeles:20270315T120000\r\nSUMMARY:Class\r\nEND:VEVENT') });
    const first = await adapter.listChanges(tokens, home, null, since);
    expect(first.events.map((e) => [e.id.split('/').pop(), e.title, e.recurringEventId ? 'one' : 'whole'])).toEqual([['a.ics', 'Dentist', 'whole'], ['w.ics', 'Class', 'whole'], ['w.ics#20270315T090000', 'Class', 'one']]);
    expect(first.events[1]!.recurrence).toEqual(['RRULE:FREQ=WEEKLY', 'EXDATE;TZID=America/Los_Angeles:20270308T090000']);
    expect(first.events[2]!.originalStart?.dateTime).toBe('2027-03-15T16:00:00.000Z');
    expect((await adapter.listChanges(tokens, home, first.cursor, since)).events).toEqual([]);
    files.delete('/cal/home/a.ics');
    expect((await adapter.listChanges(tokens, home, first.cursor, since)).events).toEqual([{ id: `${home}a.ics`, status: 'cancelled' }]);
  });
  it('writes, changes one occurrence without losing the series, and deletes', async () => {
    const { tokens } = await adapter.connect(account); const home = 'https://p42.zztest.example/cal/home/'; const zone = 'America/Los_Angeles';
    const made = await adapter.insert(tokens, home, { status: 'confirmed', title: 'Busy', start: { dateTime: '2027-03-01T17:00:00Z', timeZone: zone }, end: { dateTime: '2027-03-01T18:00:00Z', timeZone: zone }, recurrence: ['RRULE:FREQ=WEEKLY;COUNT=4'], private: true });
    const id = await adapter.occurrenceId!(tokens, home, made.id, new Date('2027-03-08T17:00:00Z'), false, zone);
    await adapter.patch(tokens, home, id!, { title: 'Busy', start: { dateTime: '2027-03-08T20:00:00Z', timeZone: zone }, end: { dateTime: '2027-03-08T21:00:00Z', timeZone: zone } });
    const back = (await adapter.listChanges(tokens, home, null, new Date('2027-01-01T00:00:00Z'))).events;
    expect(back).toHaveLength(2);
    expect(back[0]!.recurrence).toEqual(['RRULE:FREQ=WEEKLY;COUNT=4']);
    expect(back[1]).toMatchObject({ recurringEventId: made.id, start: { dateTime: '2027-03-08T20:00:00.000Z' } });
    await adapter.remove(tokens, home, made.id); await adapter.remove(tokens, home, made.id);
    expect(files.size).toBe(0);
  });
});
