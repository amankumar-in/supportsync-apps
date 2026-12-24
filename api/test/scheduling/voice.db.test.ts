// Appointment reminders by voice call, against a local stand-in of the phone service. Nothing leaves this computer; every person is fictional.
import { createServer, type Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('reminder calls (SCHD-190, 203)', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let clock: typeof import('../../src/lib/clock.js'); let jobs: typeof import('../../src/modules/scheduling/jobs.js'); let voice: typeof import('../../src/modules/scheduling/voice.js');
  let ctx: import('../../src/lib/context.js').Ctx; let server: Server; const asked: URLSearchParams[] = []; let calendarId = ''; let n = 0;
  const make = (o: string, d: Record<string, unknown>) => engine.createRecord(ctx, o, d, { system: true, skipHooks: true });
  const setNow = (iso: string) => clock.setClockOffset(new Date(iso).getTime() - Date.now());
  const agency = async () => (await db.query<any>(`select * from agency where id = $1`, [ctx.agency.id]))[0];
  const member = async (extra: Record<string, unknown> = {}) => (await make('member', { first_name: 'ZZTEST', last_name: `Caller ${++n}`, date_of_birth: '1980-01-01', phone: `+1805555${2100 + n}`, ok_voicemail: true, ...extra })).id as string;
  const visit = async (memberId: string) => (await make('calendar_event', { kind: 'appointment', title: 'Visit', member_id: memberId, calendar_id: calendarId, start_at: '2027-03-10T18:00:00Z', end_at: '2027-03-10T19:00:00Z', status: 'scheduled', reminders: [{ minutes: 1440, channel: 'call', audience: 'member' }], use_default_reminders: false })).id as string;
  beforeAll(async () => {
    server = createServer((req, res) => { let body = ''; req.on('data', (d) => { body += d; }); req.on('end', () => { asked.push(new URLSearchParams(body)); res.writeHead(201, { 'content-type': 'application/json' }); res.end(JSON.stringify({ sid: 'CAzztest' })); }); });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/app.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); clock = await import('../../src/lib/clock.js'); jobs = await import('../../src/modules/scheduling/jobs.js'); voice = await import('../../src/modules/scheduling/voice.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables(); await (await import('../../src/modules/scheduling/tables.js')).ensureSchedulingTables();
    const a = await (await import('../../src/lib/agencies.js')).createAgency({ name: 'ZZTEST Calls Agency', slug: `zztest-calls-${Date.now()}`, timezone: 'America/Los_Angeles' });
    await db.query(`update agency set phone = '+18055550100', settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{platform}', '{"kind":"production","baaReference":"ZZTEST"}'::jsonb) where id = $1`, [a.id]);
    const { systemCtxFor } = await import('../../src/modules/workflow/store.js'); ctx = systemCtxFor((await db.query<any>(`select * from agency where id = $1`, [a.id]))[0]);
    await (await import('../approve-service.js')).approveService('texting', 'twilio');
    setNow('2027-03-08T17:00:00Z');
    calendarId = (await make('calendar', { name: 'ZZTEST Calls', type: 'team', agency_access: 'details' })).id as string;
  }, 120_000);
  afterAll(async () => { for (const k of ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM', 'TWILIO_VOICE_URL']) delete process.env[k]; clock?.setClockOffset(0); server?.close(); await db?.pool.end().catch(() => undefined); });

  it('is hidden and places nothing until the phone service is connected', async () => {
    expect(voice.voiceMode(await agency())).toBe('off');
  });

  it('rings the member a day before, says nothing until 1 is pressed, and counts each call once', async () => {
    Object.assign(process.env, { TWILIO_ACCOUNT_SID: 'ZZTESTSID', TWILIO_AUTH_TOKEN: 'zztest-token', TWILIO_FROM: '+18055550199', TWILIO_VOICE_URL: `http://127.0.0.1:${(server.address() as { port: number }).port}` });
    setNow('2027-03-08T17:00:00Z'); const who = await member(); const event = await visit(who); const never = await member({ reminders_exempt: true }); await visit(never);
    const noCalls = await member({ phone_no_calls: true }); await visit(noCalls);
    setNow('2027-03-09T18:05:00Z'); await jobs.runRemindersFor(await agency()); await jobs.runRemindersFor(await agency());
    expect(asked).toHaveLength(1);
    expect(asked[0]!.get('To')).toMatch(/^\+1805555/); expect(asked[0]!.get('Twiml')).toContain('Press 1'); expect(asked[0]!.get('Twiml')).not.toContain('ZZTEST');
    const [row] = await db.query<{ id: string; status: string }>(`select id, status from voice_reminder where event_id = $1`, [event]); expect(row!.status).toBe('rang');
    expect(await voice.hearReminder(row!.id, '2')).not.toContain('appointment');
    expect(await voice.hearReminder(row!.id, '1')).toContain('ZZTEST Calls Agency. You have an appointment on');
  });
});
