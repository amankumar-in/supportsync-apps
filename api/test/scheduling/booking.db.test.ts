// Booking pages for members and visitors, codes, self check-in and feedback. Every person is fictional.
import { afterAll, beforeAll, beforeEach, describe, expect, it, } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;
const LA = 'America/Los_Angeles';

describe.skipIf(!url)('booking and check-in', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let clock: typeof import('../../src/lib/clock.js'); let tz: typeof import('../../src/modules/scheduling/tz.js');
  let actions: typeof import('../../src/modules/scheduling/actions.js'); let named: typeof import('../../src/platform/actions.js'); let route: typeof import('../../src/modules/scheduling/day-route.js'); let drive: typeof import('../../src/modules/scheduling/drive-time.js');
  let admin: Ctx; let ana: Ctx; let ben: Ctx; let typeId: string;
  const at = (day: number, h: number, mi = 0) => tz.fromLocal({ y: 2027, m: 5, d: day, h, mi, s: 0 }, LA).toISOString();
  const setNow = (iso: string) => clock.setClockOffset(new Date(iso).getTime() - Date.now());
  const make = (object: string, data: Record<string, unknown>) => engine.createRecord(admin, object, data, { system: true });
  const run = <T = any>(ctx: Ctx, name: string, input: Record<string, unknown> = {}) => named.runAction(ctx, name, input) as Promise<T>;
  let bookingForms: typeof import('../../src/modules/scheduling/booking.js').bookingForms;
  const member = async (last: string, more: Record<string, unknown> = {}) => (await make('member', { first_name: 'ZZTEST', last_name: last, date_of_birth: '1980-01-01', phone: `805555${String(Math.floor(Math.random() * 9000) + 1000)}`, email: `${last.toLowerCase()}@example.test`, ok_text: true, ok_email: true, owner_id: ana.user.id, care_manager_id: ana.user.id, ...more })).id;
  const visit = async (day: number, h: number, memberId: string, extra: Record<string, unknown> = {}, who: Ctx = ana) => String((await actions.createEvent(who, { kind: 'appointment', title: 'Visit', appointment_type_id: typeId, member_id: memberId, start_at: at(day, h), end_at: at(day, h + 1), staff_id: who.user.id, ...extra }, { override_reason: 'Test' })).event!.id);
  const outbox = (memberId: string) => db.query<any>(`select * from outbox_message where agency_id = $1 and member_id = $2 order by created_at`, [admin.agency.id, memberId]);

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', PUBLIC_WEB_URL: 'https://app.example.test' });
    await import('../../src/objects/index.js');
    db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); clock = await import('../../src/lib/clock.js'); tz = await import('../../src/modules/scheduling/tz.js');
    await import('../../src/modules/scheduling/named-actions.js'); await import('../../src/modules/scheduling/booking.js'); await import('../../src/modules/portal/self-booking.js'); const { bookingForms: bf } = await import('../../src/modules/scheduling/booking.js'); bookingForms = bf; await import('../../src/modules/forms/open.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables(); await (await import('../../src/modules/scheduling/tables.js')).ensureSchedulingTables();
    actions = await import('../../src/modules/scheduling/actions.js'); named = await import('../../src/platform/actions.js'); route = await import('../../src/modules/scheduling/day-route.js'); drive = await import('../../src/modules/scheduling/drive-time.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    const slug = `zztest-book-${Date.now()}`;
    const agency = await createAgency({ name: 'ZZTEST Book Agency', slug, timezone: LA });
    const [a] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [agency.id]);
    const person = async (name: string, key: string, recordAccess: 'team' | 'all'): Promise<Ctx> => {
      const email = `${name.split(' ')[0]!.toLowerCase()}@${slug}.test`;
      const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles[key]!, name, email, password: 'violet-Harbor-lamp-1!' });
      const [role] = await db.query<{ permissions: string[] }>(`select permissions from role where id = $1`, [agency.roles[key]]); const [m] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agency.id, id]);
      const permissions = new Set(role!.permissions);
      return { user: { id, name, email }, agency: a!, membership: { id: m!.id, role_id: agency.roles[key]!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles[key]!, key, name: key, record_access: recordAccess }, permissions, can: (p: string) => permissions.has(p), ip: '127.0.0.1', userAgent: 'test' } as unknown as Ctx;
    };
    admin = await person('Avery Admin', 'agency_admin', 'all'); ana = await person('Ana Ortiz', 'care_manager', 'team'); ben = await person('Ben Cho', 'care_manager', 'team');
    setNow('2027-05-03T17:00:00Z');
    typeId = (await make('appointment_type', { online_bookable: true, name: 'Home visit', default_duration: 60 })).id;
  }, 120_000);
  beforeEach(() => setNow('2027-05-03T17:00:00Z'));
  afterAll(async () => { clock?.setClockOffset(0); await db?.pool.end().catch(() => undefined); });

  const set = async (values: Record<string, unknown>) => { const s = { ...(admin.agency.settings.scheduling as object ?? {}), ...values }; for (const c of [admin, ana, ben]) c.agency.settings = { ...c.agency.settings, scheduling: s }; await db.query(`update agency set settings = $2 where id = $1`, [admin.agency.id, JSON.stringify(admin.agency.settings)]); };
  const event = async (id: string) => (await db.query<any>(`select * from o_calendar_event where id = $1`, [id]))[0];
  const week = Object.fromEntries(['mon', 'tue', 'wed', 'thu', 'fri'].map((d) => [d, [{ start: '09:00', end: '12:00' }]]));
  const page = async (more: Record<string, unknown> = {}) => { const id = await make('booking_page', { name: 'Visits', slug: `p${Math.random().toString(36).slice(2, 10)}`, staff_ids: [ana.user.id, ben.user.id], appointment_type_ids: [typeId], mode: 'instant', assignment: 'round_robin_availability', custom_hours: week, time_zone: LA, min_notice_minutes: 0, window_days: 30, show_staff_names: true, active: true, ...more }); if (more.verify_contact !== true) await db.query(`update o_booking_page set verify_contact = false where agency_id = $1`, [admin.agency.id]); return id; };
  const booking = () => import('../../src/modules/scheduling/booking.js');
  const viewOf = async (memberId: string) => ({ agency: admin.agency, settings: {}, account: null, user: null, member: (await db.query<any>(`select * from o_member where id = $1`, [memberId]))[0], viewer: { kind: 'member', memberId }, self: true, scopes: [], people: [], today: '2027-05-03', actorName: 'ZZTEST', ip: '127.0.0.1', preview: false, lang: 'en' }) as any;
  const guest = { first_name: 'ZZTEST', last_name: 'Visitor', email: 'visitor@example.test' };

  it('opens a member page only through the member app, with the member’s own rules and the person they chose', async () => {
    const b = await booking(); const { bookingChoices, startBooking, bookAgain, setFavorite } = await import('../../src/modules/portal/self-booking.js');
    const other = (await make('appointment_type', { online_bookable: true, name: 'New person visit', default_duration: 30 })).id;
    const p = await page({ access: 'portal', appointment_type_ids: [typeId, other], member_rules: { appointment_type_ids: [typeId], min_notice_minutes: 1440 } });
    await expect(b.publicPage(admin.agency.slug, String(p.slug))).rejects.toThrow('member website');
    const who = await member('Alder'); const view = await viewOf(who);
    await setFavorite(view, ben.user.id, true);
    const choices = await bookingChoices(view); const mine = choices.pages.find((x) => x.page_id === p.id)!;
    expect(mine.types.map((x) => x.id)).toEqual([typeId]); expect(mine.staff[0]).toMatchObject({ id: ben.user.id, favorite: true });
    await expect(startBooking(view, { page_id: p.id, appointment_type_id: other })).rejects.toThrow();
    const open = await startBooking(view, { page_id: p.id, appointment_type_id: typeId, staff_id: ben.user.id });
    const slots = (await b.publicSlots(open.agency, open.slug, { type: typeId, from: '2027-05-03', to: '2027-05-06', link: open.link })).slots;
    // A day's notice for members: nothing before the same time on May 4.
    expect(slots[0]!.start).toBe(at(4, 11));
    const made = await b.publicBook(open.agency, open.slug, { start: slots[0]!.start, appointment_type_id: typeId, link: open.link }, '127.0.0.1'); expect(made.status).toBe('scheduled');
    const [row] = await db.query<any>(`select * from o_calendar_event where confirm_token = $1`, [made.manage_token]); expect(row).toMatchObject({ member_id: who, staff_id: ben.user.id, lead_id: null });
    await expect(b.publicBook(open.agency, open.slug, { start: slots[1]!.start, appointment_type_id: typeId, link: open.link }, '127.0.0.1')).rejects.toThrow('already been used');
    expect((await bookAgain(view, row.id)).type_id).toBe(typeId);
    // The calendar file says nothing about the visit.
    const ics = await b.publicAppointmentIcs(row.confirm_token); expect(ics).toContain('SUMMARY:Appointment'); expect(ics).not.toMatch(/Home visit|ZZTEST Book/);
  });

  it('books a meeting with the contact a link was made for, and makes nobody a new inquiry', async () => {
    const b = await booking(); const p = await page(); const org = await make('organization', { name: 'ZZTEST Partner' }); const contact = await make('contact', { first_name: 'ZZTEST', last_name: 'Planner', organization_id: org.id });
    const inquiries = async () => (await db.query<any>(`select count(*)::int as n from o_lead where agency_id = $1`, [admin.agency.id]))[0].n; const before = await inquiries();
    const link = await b.createBookingLink(admin, String(p.id), { contact_id: String(contact.id) }); const token = new URL(link.url).searchParams.get('link')!;
    const slots = (await b.publicSlots(admin.agency.slug, String(p.slug), { type: typeId, from: '2027-05-03', to: '2027-05-06', link: token })).slots;
    const made = await b.publicBook(admin.agency.slug, String(p.slug), { ...guest, start: slots[0]!.start, appointment_type_id: typeId, link: token }, '127.0.0.1');
    const [row] = await db.query<any>(`select contact_id, organization_id, lead_id, member_id from o_calendar_event where confirm_token = $1`, [made.manage_token]); expect(row).toEqual({ contact_id: contact.id, organization_id: org.id, lead_id: null, member_id: null }); expect(await inquiries()).toBe(before);
    await expect(b.createBookingLink(admin, String(p.id), { contact_id: typeId })).rejects.toThrow('contact from the list');
  });

  it('books a visitor only with the right code, and stops guessing', async () => {
    const b = await booking(); const p = await page({ verify_contact: true }); const start = at(5, 9);
    const book = (code?: string) => b.publicBook(admin.agency.slug, String(p.slug), { ...guest, start, appointment_type_id: typeId, code }, '127.0.0.1');
    await expect(book()).rejects.toThrow('Enter the code');
    await expect(b.publicBookingCode(admin.agency.slug, String(p.slug), { phone: '8055550100' })).rejects.toThrow('agree to texts');
    const sent = await b.publicBookingCode(admin.agency.slug, String(p.slug), { email: guest.email }); expect(sent).toEqual({ sent_to: 'v…@example.test', channel: 'email' });
    const [mail] = await db.query<any>(`select body from outbox_message where agency_id = $1 and kind = 'booking_code' order by created_at desc limit 1`, [admin.agency.id]); const code = /\d{6}/.exec(mail.body)![0];
    await expect(book(code === '000000' ? '111111' : '000000')).rejects.toThrow('not right');
    expect((await book(code)).status).toBe('scheduled');
    await expect(b.publicBook(admin.agency.slug, String(p.slug), { ...guest, start: at(6, 9), appointment_type_id: typeId, code }, '127.0.0.1')).rejects.toThrow('expired');
    await b.publicBookingCode(admin.agency.slug, String(p.slug), { email: guest.email });
    for (let i = 0; i < 5; i++) await expect(b.publicBook(admin.agency.slug, String(p.slug), { ...guest, start: at(6, 9), appointment_type_id: typeId, code: 'xxxxxx' }, '127.0.0.1')).rejects.toThrow('not right');
    await expect(b.publicBook(admin.agency.slug, String(p.slug), { ...guest, start: at(6, 9), appointment_type_id: typeId, code: 'xxxxxx' }, '127.0.0.1')).rejects.toThrow('expired');
  });

  it('gives more bookings to the person with the higher weight', async () => {
    const b = await booking(); const p = await page({ assignment: 'round_robin_equal', staff_weights: { [ana.user.id]: 3, [ben.user.id]: 1 } });
    for (const [d, h] of [[10, 9], [10, 11], [11, 9], [11, 11]] as const) await b.publicBook(admin.agency.slug, String(p.slug), { ...guest, start: at(d, h), appointment_type_id: typeId }, '127.0.0.1');
    const stats = await b.bookingAnalytics(admin, p.id); expect(stats.by_staff.map((s) => [s.name, s.bookings])).toEqual([['Ana Ortiz', 3], ['Ben Cho', 1]]); expect(stats.by_type).toHaveLength(1);
  });

  it('signs a member up for an open group and puts the next one on the waiting list', async () => {
    const { bookingChoices, registerForGroup } = await import('../../src/modules/portal/self-booking.js');
    const group = (await make('appointment_type', { online_bookable: true, name: 'Open group', group_allowed: true })).id;
    const ev = async (open: boolean, d: number) => String((await actions.createEvent(ana, { kind: 'appointment', title: 'Cooking', is_group: true, capacity: 1, open_registration: open, appointment_type_id: group, start_at: at(d, 9), end_at: at(d, 10), staff_id: ana.user.id }, { override_reason: 'Test' })).event!.id);
    const id = await ev(true, 13); const closed = await ev(false, 14); const one = await viewOf(await member('Birch')); const two = await viewOf(await member('Cedar'));
    expect((await bookingChoices(one)).groups.map((g) => [g.id, g.left, g.mine])).toEqual([[id, 1, null]]);
    expect(await registerForGroup(one, id, true)).toMatchObject({ waitlisted: false }); expect(await registerForGroup(two, id, true)).toMatchObject({ waitlisted: true });
    await registerForGroup(one, id, false); expect((await bookingChoices(two)).groups[0]).toMatchObject({ mine: 'enrolled' }); await expect(registerForGroup(one, closed, true)).rejects.toThrow();
  });

  it('checks a member in at the kiosk, and gives the same answer for a stranger and for someone with no visit', async () => {
    const { checkInHere } = await import('../../src/modules/scheduling/kiosk.js');
    const point = (await run(admin, 'save_check_in_point', { name: 'Front desk' })).point; const token = point.url.split('/').pop();
    const who = await member('Dogwood'); await member('Elm'); const id = await visit(17, 9, who); setNow(at(17, 8, 50));
    const none = { found: false, time: null, early: false, paperwork: false };
    expect(await checkInHere(token, { last_name: 'Nobody', date_of_birth: '1980-01-01' }, 'ip')).toEqual(none); expect(await checkInHere(token, { last_name: 'Elm', date_of_birth: '1980-01-01' }, 'ip')).toEqual(none);
    expect(await checkInHere(token, { last_name: 'dogwood', date_of_birth: '1980-01-01' }, 'ip')).toEqual({ found: true, time: '9:00 AM', early: false, paperwork: false }); expect((await event(id)).status).toBe('checked_in');
    for (let i = 0; i < 15; i++) await checkInHere(token, { last_name: 'Nobody', date_of_birth: '1980-01-01' }, 'ip');
    await expect(checkInHere(token, { last_name: 'Dogwood', date_of_birth: '1980-01-01' }, 'ip')).rejects.toThrow('front desk');
    await run(admin, 'save_check_in_point', { id: point.id, name: 'Front desk', new_address: true }); await expect(checkInHere(token, { last_name: 'Dogwood', date_of_birth: '1980-01-01' }, 'ip')).rejects.toThrow();
  });

  it('gives the member the forms of the visit to complete themselves at check-in (SCHD-227)', async () => {
    const { checkInHere } = await import('../../src/modules/scheduling/kiosk.js'); const forms = await import('../../src/modules/clinical/forms.js');
    const definition = { schema: 1 as const, key: 'zz_door', title: 'ZZTEST At the door', languages: ['en' as const], settings: { whoMayFill: ['staff' as const, 'member' as const] }, pages: [{ key: 'p1', sections: [{ key: 's1', fields: [{ key: 'news', type: 'short_text' as const, label: 'Anything new?' }] }] }] };
    const made = await forms.createForm(admin, { key: 'zz_door', name: 'ZZTEST At the door', category: 'other', definition: definition as any }); const form = made.form.id as string;
    await forms.publishForm(admin, form);
    const type = (await make('appointment_type', { name: 'ZZTEST With a form', required_forms: [form] })).id;
    const who = await member('Hazel'); await visit(19, 9, who, { appointment_type_id: type }); setNow(at(19, 8, 50));
    const point = (await run(admin, 'save_check_in_point', { name: 'ZZTEST Side door' })).point; const token = point.url.split('/').pop();
    const got = await checkInHere(token, { last_name: 'Hazel', date_of_birth: '1980-01-01' }, 'ip');
    expect(got).toMatchObject({ found: true, paperwork: true, own: { forms_path: expect.stringMatching(/^\/form\//), sign_path: null, desk: false } });
    // Nothing is filled in for them.
    const [response] = await db.query<{ status: string; answers: unknown }>(`select status, answers from o_form_response where member_id = $1 and form_id = $2`, [who, form]);
    expect(response!.status).not.toMatch(/completed|signed/);
    // The booking page names the form, and links it only once the agency opened it to everybody (SCHD-207).
    expect(await bookingForms(admin.agency.id, type as string)).toEqual([{ title: 'ZZTEST At the door', url: null }]);
    await run(admin, 'open_form_to_public', { form_id: form, on: true, challenge: true, owner_id: admin.user.id, notice_url: null });
    expect((await bookingForms(admin.agency.id, type as string))[0]!.url).toMatch(/\/f\/[A-Za-z0-9_-]{30,}$/);
  });

  it('asks once how a visit went and takes one answer', async () => {
    const f = await import('../../src/modules/scheduling/feedback.js'); const who = await member('Fir'); const id = await visit(18, 9, who); setNow(at(18, 13)); await actions.changeStatus(ana, id, 'complete');
    expect(await f.askMembersForFeedback(admin.agency)).toBe(0); await set({ feedback_after_visit: true });
    expect(await f.askMembersForFeedback(admin.agency)).toBe(1); expect(await f.askMembersForFeedback(admin.agency)).toBe(0);
    const [sms] = await outbox(who); const token = /feedback\/([\w-]+)/.exec(sms.body)![1]!; expect(sms.body).not.toMatch(/Home visit|Ana/);
    await f.giveFeedback(token, { rating: 2, comment: 'Long wait', language: 'en' }); await expect(f.giveFeedback(token, { rating: 5, comment: null, language: 'en' })).rejects.toThrow('already');
    expect(await run(admin, 'list_visit_feedback', { max_rating: 3 })).toMatchObject({ average: 2, feedback: [{ rating: 2, comment: 'Long wait' }] });
    await set({ feedback_after_visit: false });
  });
});
