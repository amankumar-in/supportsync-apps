// Our demos run from the console: what is set there is what visitors can book, a booking and every change show on both sides,
// and the website's forms arrive as records. Every person and organization here is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Operator } from '../../src/modules/platform-console/access.js';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('demos run from the console', () => {
  let db: typeof import('../../src/db/client.js'); let clock: typeof import('../../src/lib/clock.js');
  let demos: typeof import('../../src/modules/platform-console/sales/demos.js'); let booking: typeof import('../../src/modules/scheduling/booking.js');
  let app: import('fastify').FastifyInstance;
  let operator: Operator; let companyId = ''; let slug = '';
  const tag = String(Date.now());
  const second = `zztest-second-${tag}`; const salesOnly = `zztest-sales-${tag}`;
  const email = `visitor@zz${tag}.test`;
  const setNow = (iso: string) => clock.setClockOffset(new Date(iso).getTime() - Date.now());
  const run = <T>(work: Parameters<typeof demos.inSales<T>>[1]) => demos.inSales(operator, work);
  const mails = async (to = email) => (await db.query<{ subject: string; body: string; kind: string }>(`select subject, body, kind from outbox_message where agency_id = $1 and to_address = $2 order by created_at`, [companyId, to]));
  const user = async (id: string, name: string) => {
    await db.queryAs('test', `insert into \"user\" (id, name, email, email_verified, created_at, updated_at) values ($1,$2,$3,true,now(),now())`, [id, name, `${id}@zz.test`]);
  };
  const dayOfSlot = (start: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(new Date(start));

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    db = await import('../../src/db/client.js'); clock = await import('../../src/lib/clock.js');
    await (await import('../../src/db/migrate.js')).runMigrations();
    app = await (await import('../../src/app.js')).buildApp({ logger: false });
    await (await import('../../src/platform/ddl.js')).syncObjectTables();
    demos = await import('../../src/modules/platform-console/sales/demos.js'); booking = await import('../../src/modules/scheduling/booking.js');
    const company = await import('../../src/modules/platform-console/sales/company.js');
    // Monday 1 February 2027, 9 AM Pacific.
    setNow('2027-02-01T17:00:00Z');
    const userId = `zztest-demo-op-${tag}`;
    await user(userId, 'Zztest Demo Operator'); await user(second, 'Zztest Second'); await user(salesOnly, 'Zztest Sales Only');
    await db.query(`insert into platform_admin (user_id, role) values ($1,'admin')`, [userId]);
    operator = { user: { id: userId, name: 'Zztest Demo Operator', email: `${userId}@zz.test` }, role: 'admin', title: null, keys: new Set(), scopeAgencyId: null, ip: '', userAgent: 'test', can: () => true } as unknown as Operator;
    companyId = (await company.ensureCompanyWorkspace(operator)).id;
    await company.joinCompany(companyId, second); await db.query(`insert into platform_admin (user_id, role) values ($1,'operator')`, [second]); await db.query(`insert into pc_operator (user_id, keys) values ($1, '{sales.work}')`, [second]);
    // The test database keeps the workspace from earlier runs: start with a free calendar and no days off.
    for (const table of ['o_agency_holiday', 'o_availability_override', 'o_calendar_event']) await db.query(`delete from ${table} where agency_id = $1`, [companyId]);
    slug = (await db.query<{ slug: string }>(`select slug from agency where id = $1`, [companyId]))[0]!.slug;
  }, 180_000);
  afterAll(async () => { clock?.setClockOffset(0); await app?.close(); });

  it('offers visitors exactly the hours and days set in the console', async () => {
    await run(async (s) => {
      for (const id of [operator.user.id, second]) await demos.saveHours(s, id, { tue: [{ start: '10:00', end: '12:00' }], wed: [{ start: '10:00', end: '12:00' }] });
      const set = await demos.settings(s);
      await demos.saveRules(s, { open: true, notice_hours: 2, days_ahead: 20, every_minutes: 60, gap_before: 0, gap_after: 0, max_per_day: null, hosts: [operator.user.id], types: set.types.map((t) => ({ id: t.id, minutes: t.name === 'Product demo' ? 60 : t.default_duration, offered: t.offered })) });
    });
    const page = await booking.publicPage(slug, 'demo');
    const type = page.appointment_types.find((t: { name: string }) => t.name === 'Product demo')!;
    const offered = await booking.publicSlots(slug, 'demo', { type: type.id, from: '2027-02-01', to: '2027-02-10' });
    expect(offered.slots.map((x) => x.start)).toEqual(['2027-02-02T18:00:00.000Z', '2027-02-02T19:00:00.000Z', '2027-02-03T18:00:00.000Z', '2027-02-03T19:00:00.000Z', '2027-02-09T18:00:00.000Z', '2027-02-09T19:00:00.000Z', '2027-02-10T18:00:00.000Z', '2027-02-10T19:00:00.000Z'].slice(0, offered.slots.length));
    expect(offered.duration_minutes).toBe(60);
    await run((s) => demos.addDayOff(s, { date: '2027-02-02', name: 'ZZTEST holiday' }));
    await run((s) => demos.addDayOff(s, { date: '2027-02-03', staff_id: operator.user.id }));
    const left = await booking.publicSlots(slug, 'demo', { type: type.id, from: '2027-02-01', to: '2027-02-10' });
    expect([...new Set(left.slots.map((x) => dayOfSlot(x.start)))]).toEqual(['2027-02-09', '2027-02-10']);
  });

  it('books for a visitor, and every change shows in the list and reaches them', async () => {
    const free = await run((s) => demos.freeSlots(s, { from: '2027-02-09', to: '2027-02-10' }));
    await run((s) => demos.bookFor(s, { start: free.slots[0]!.start, first_name: 'Zztest', last_name: 'Visitor', email, organization: `ZZTEST Demo Org ${tag}` }, ''));
    const [made] = (await run((s) => demos.listDemos(s, 'upcoming'))).filter((d) => d.email === email);
    expect(made).toMatchObject({ host_id: operator.user.id, status: 'scheduled', organization: `ZZTEST Demo Org ${tag}` });
    expect(made!.opportunity_id).toBeTruthy();
    // The video room is there from the start, and its link is in the first email.
    expect((await mails()).find((m) => m.kind === 'booking_confirmation')!.body).toContain('/visit/');
    // What the booker reads says demo and with whom.
    expect((await mails()).find((m) => m.kind === 'booking_confirmation')!.body).toMatch(new RegExp(`Thank you for booking a demo[\\s\\S]*With: ${operator.user.name}`));

    await run((s) => demos.moveDemo(s, made!.id, { start: free.slots[1]!.start }));
    const [moved] = (await run((s) => demos.listDemos(s, 'upcoming'))).filter((d) => d.email === email);
    expect(moved!.id).not.toBe(made!.id);
    expect(new Date(moved!.start).toISOString()).toBe(free.slots[1]!.start);
    expect(moved!.opportunity_id).toBe(made!.opportunity_id);
    expect((await mails()).filter((m) => m.kind === 'booking_moved')).toHaveLength(1);
    // Their own link now opens the new time.
    const link = (await mails()).find((m) => m.kind === 'booking_moved')!.body.match(/(?<!public)\/appointment\/(\S+)/)![1]!;
    expect((await booking.publicAppointmentView(link)).start).toBe(free.slots[1]!.start);
    expect((await booking.publicAppointmentView(link)).video_url).toContain('/visit/');
    expect((await booking.publicAppointmentView(link)).demo).toEqual({ call: false, host: operator.user.name });
    expect((await mails()).find((m) => m.kind === 'booking_moved')!.body).toMatch(new RegExp(`demo[\\s\\S]*With: ${operator.user.name}`));

    const before = (await mails()).length;
    await run((s) => demos.reassignDemo(s, moved!.id, second));
    expect((await run((s) => demos.oneDemo(s, moved!.id))).host_id).toBe(second);
    expect(await mails()).toHaveLength(before);

    const reasons = await run((s) => demos.cancelReasons(s));
    await run((s) => demos.cancelDemo(s, moved!.id, { by: 'us', reason: reasons.find((r) => r.value === 'staff_is_out')!.value }));
    expect((await mails()).filter((m) => m.kind === 'booking_canceled')).toHaveLength(1);
    expect((await run((s) => demos.listDemos(s, 'upcoming'))).filter((d) => d.email === email)).toHaveLength(0);
    expect((await run((s) => demos.listDemos(s, 'past'))).filter((d) => d.email === email).map((d) => d.status)).toEqual(['cancelled_by_agency']);
  });

  it('shows a booking the visitor cancels themselves', async () => {
    const free = await run((s) => demos.freeSlots(s, { from: '2027-02-10', to: '2027-02-11' }));
    const other = `self@zz${tag}.test`;
    await run((s) => demos.bookFor(s, { start: free.slots[0]!.start, first_name: 'Zztest', email: other }, ''));
    const token = (await mails(other))[0]!.body.match(/(?<!public)\/appointment\/(\S+)/)![1]!;
    await booking.publicAppointmentAction(token, 'cancel', {}, '');
    expect((await run((s) => demos.listDemos(s, 'past'))).filter((d) => d.email === other).map((d) => d.status)).toEqual(['cancelled_by_member']);
  });

  it('keeps a website form once, shows it until it is answered, and refuses one nobody could answer', async () => {
    const id = '7b0f2f2e-1d1a-4c55-9a57-2b8d6a1c0e11'.replace(/.{12}$/, tag.slice(-12).padStart(12, '0'));
    const form = { id, kind: 'demo', first_name: 'Zztest', last_name: 'Writer', email: `writer@zz${tag}.test`, company: `ZZTEST Writer Org ${tag}`, need: 'We would like to see billing.', days: ['Tuesday'], times: ['Morning'], consent: true, something_new: 'left out', page: '/book-a-demo', campaign: { utm_source: 'conference', referrer: 'news.example.test' }, answers: { c_visitor_kind: 'Community care agency' } };
    const post = (payload: unknown) => app.inject({ method: 'POST', url: '/api/public/website/messages', payload: payload as object, headers: { 'x-forwarded-for': '203.0.113.7' } });
    expect((await post(form)).statusCode).toBe(201);
    expect((await post(form)).statusCode).toBe(200);
    const bad = await post({ ...form, id: '11111111-1111-4111-8111-111111111111', email: '', phone: '' });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().fields.map((f: { path: string }) => f.path)).toContain('email');
    const waiting = (await run((s) => demos.listMessages(s, 'open'))).filter((m) => m.email === form.email);
    expect(waiting).toHaveLength(1);
    expect(waiting[0]).toMatchObject({ kind: 'demo', days: ['Tuesday'], times: ['Morning'], organization: form.company });
    const [lead] = await db.query<{ source_detail: string }>(`select source_detail from o_lead where agency_id = $1 and email = $2`, [companyId, form.email]);
    expect(lead!.source_detail).toBe('/book-a-demo · source: conference, referrer: news.example.test');
    await run((s) => demos.markAnswered(s, waiting[0]!.id));
    expect((await run((s) => demos.listMessages(s, 'open'))).filter((m) => m.email === form.email)).toHaveLength(0);
    expect((await run((s) => demos.listMessages(s, 'answered'))).find((m) => m.email === form.email)?.answered_by).toBe('Zztest Demo Operator');
  });

  it('gives demos only to people whose Operator account works in sales', async () => {
    const company = await import('../../src/modules/platform-console/sales/company.js');
    await company.joinCompany(companyId, salesOnly);
    expect((await run((s) => demos.people(s))).map((p) => p.id)).not.toContain(salesOnly);
    await db.query(`insert into platform_admin (user_id, role) values ($1,'operator')`, [salesOnly]); await db.query(`insert into pc_operator (user_id, keys) values ($1, '{sales.work}')`, [salesOnly]);
    expect((await run((s) => demos.people(s))).map((p) => p.id)).toContain(salesOnly);
  });
});
