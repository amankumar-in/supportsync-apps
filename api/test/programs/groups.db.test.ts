// Groups under a county referral: who may be on the roster of a domestic violence group, who may see it, what a message says, and the size of a counseling group. Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('groups under a county referral', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let ctx: any; let second: any; let actions: typeof import('../../src/modules/scheduling/actions.js'); let classes: typeof import('../../src/modules/scheduling/classes.js');
  let act: (name: string, input: unknown) => Promise<any>; let today: string; let n = 0; const id: Record<string, string> = {}; let survivor: any; let survivorRef: any; let accountable: any; let group: any;
  const addDays = (d: string, k: number) => new Date(Date.parse(`${d}T12:00:00Z`) + k * 86_400_000).toISOString().slice(0, 10);
  const make = async (object: string, data: Record<string, unknown>, hooks = true): Promise<any> => engine.createRecord(ctx, object, data, hooks ? {} : { system: true, skipHooks: true, incomplete: true });
  const person = async (more: Record<string, unknown> = {}) => { n += 1; return make('member', { first_name: 'ZZTEST', last_name: `Group${n}`, date_of_birth: '1980-01-01', county: 'santa_barbara', phone: `805555010${n % 10}`, ok_text: true, ...more }); };
  const referred = async (member: any, service: string) => {
    const r = await make('county_authorization', { member_id: member.id, program_id: id.capts, payer_id: id.county, service, source: 'ZZTEST', received_at: new Date().toISOString(), referral_number: `ZZ-${n}-${service}`, people: 'One', start_date: today, end_date: addDays(today, 90), units: 9, document_id: id.paper });
    await act('accept_county_referral', { id: r.id, confirmed: ['service', 'people', 'dates', 'units'] }); return r;
  };
  const session = async (day: number, more: Record<string, unknown> = {}, as = ctx) => (await actions.createEvent(as, { kind: 'appointment', title: 'ZZTEST Tuesday circle', is_group: true, appointment_type_id: id.type, program_id: id.capts, start_at: `${addDays(today, day)}T18:00:00Z`, end_at: `${addDays(today, day)}T19:00:00Z`, address: 'ZZTEST 12 Hidden Way', location_type: 'address', ...more }, { check_conflicts: false })).event as any;
  const add = (event: any, member: any, as = ctx) => actions.changeRoster(as, event.id, { add: [member.id] });
  const outbox = () => db.query<{ body: string; subject: string | null }>(`select body, subject from outbox_message where agency_id = $1 order by created_at`, [ctx.agency.id]);

  /** The participant answers for every contact detail on file; `not` names the ones that are not safe. */
  const check = async (referral: string, not: string[] = []) => { const v = await act('show_safe_contact', { id: referral }); return act('confirm_safe_contact', { id: referral, contacts: v.details.map((d: any) => ({ key: d.key, safe: !not.some((x) => d.value.includes(x)) })) }); };

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); await (await import('../../src/db/migrate.js')).runMigrations(); await (await (await import('../../src/app.js')).buildApp()).close(); engine = await import('../../src/platform/engine.js'); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-groups-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Groups', slug, timezone: 'America/Los_Angeles' }); const { ctxForUser } = await import('../../src/modules/reports/store.js');
    const user = async (role: string, name: string) => (await ctxForUser(agency.id, await addUserToAgency({ agencyId: agency.id, roleId: agency.roles[role]!, name, email: `${name.split(' ')[0]!.toLowerCase()}@${slug}.test`, password: 'violet-Harbor-lamp-1!' })))!; ctx = await user('agency_admin', 'Avery Admin'); second = await user('supervisor', 'Sam Supervisor');
    const { runAction } = await import('../../src/platform/actions.js'); act = (name, input) => runAction(ctx, name, input); today = (await import('../../src/lib/agency-date.js')).agencyToday(ctx); actions = await import('../../src/modules/scheduling/actions.js'); classes = await import('../../src/modules/scheduling/classes.js');
    id.capts = (await make('program', { name: 'ZZTEST county', type: 'capts' }, false)).id; id.county = (await make('payer', { name: 'ZZTEST County', type: 'county' }, false)).id; id.paper = (await make('document', { name: 'ZZTEST county letter.pdf' }, false)).id;
    id.type = (await make('appointment_type', { name: 'ZZTEST Group', default_duration: 60, group_allowed: true })).id;
    survivor = await person(); survivorRef = await referred(survivor, 'dv_survivor'); accountable = await person(); await referred(accountable, 'dv_accountability');
  }, 180_000);
  afterAll(async () => { await db?.pool.end(); });

  it('only people with the permission make, see or change the group', async () => {
    await expect(session(1, { group_service: 'dv_survivor' }, second)).rejects.toThrow(/does not include these groups/);
    group = await session(1, { group_service: 'dv_survivor' }); expect(group.group_service).toBe('dv_survivor');
    const { getEvent } = await import('../../src/modules/scheduling/queries.js'); const seen = (await getEvent(second, group.id)) as any; expect(JSON.stringify(seen)).not.toMatch(/circle|Hidden|dv_/); expect(seen.event).toMatchObject({ access: 'busy', can_edit: false });
    await expect(engine.getRecord(second, 'calendar_event', group.id)).rejects.toThrow(); await expect(classes.classView(second, group.id)).rejects.toThrow(); await expect(add(group, survivor, second)).rejects.toThrow();
    const plain = await session(2); await expect(actions.updateEvent(second, plain.id, { group_service: 'dv_accountability' }, { check_conflicts: false })).rejects.toThrow(/does not include these groups/);
    await expect(actions.updateEvent(ctx, group.id, { open_registration: true }, { check_conflicts: false })).rejects.toThrow(/sign up/);
  });

  it('nobody gets on the roster without the right referral, by any way', async () => {
    const nobody = await person(); await expect(add(group, nobody)).rejects.toThrow(/active county referral/); await expect(add(group, accountable)).rejects.toThrow(/can’t be mixed/); await expect(classes.registerForClass(ctx, group.id, null, [accountable.id])).rejects.toThrow(/can’t be mixed/);
    await expect(session(3, { group_service: 'dv_survivor', roster: [{ member_id: accountable.id }] })).rejects.toThrow(/can’t be mixed/); await expect(actions.updateEvent(ctx, group.id, { roster: [{ member_id: nobody.id }] }, { check_conflicts: false })).rejects.toThrow(/active county referral/);
    await add(group, survivor);
    // The county referral is what authorizes the service: its dates count, and nothing asks for a plan's authorization.
    expect((await classes.classView(ctx, group.id)).roster[0]).toMatchObject({ authorized: true }); const late = await session(91, { group_service: 'dv_survivor' }); await add(late, survivor); expect((await classes.classView(ctx, late.id)).roster[0]).toMatchObject({ authorized: false });
    // Not marked as such, the group would be open to all: the person is refused, in words that say nothing about them.
    const plain = await session(4); await expect(add(plain, survivor)).rejects.toThrow('This participant can’t be added to this group. Check their county referral first.');
    const other = await session(5, { program_id: null }); await add(other, survivor); await expect(add(other, accountable)).rejects.toThrow('This participant can’t be added');
    await expect(actions.updateEvent(ctx, group.id, { group_service: 'dv_accountability' }, { check_conflicts: false })).rejects.toThrow(/can’t be mixed/);
  });

  it('no message goes out without a safe-contact check of the last 30 days, and what goes out names nothing', async () => {
    const before = (await outbox()).length; const held = await classes.classReminderPreview(ctx, group.id); expect(held).toMatchObject({ will_send: 0, will_not: 1 }); expect(held.recipients[0]!.reason).toContain('safety check'); expect(held.recipients[0]!.name).toBe(`ZZTEST ${survivor.last_name}`);
    expect((await classes.sendClassReminders(ctx, group.id, null)).sent).toBe(0); expect((await outbox()).length).toBe(before);
    expect((await classes.classView(ctx, group.id)).roster[0]!.safe_contact).toMatchObject({ referral_id: survivorRef.id, ok: false });
    // An ordinary appointment of the same person is held too, and the person who holds the referral is asked once.
    const visit = (await actions.createEvent(ctx, { kind: 'appointment', title: 'ZZTEST visit', member_id: survivor.id, start_at: `${addDays(today, 6)}T18:00:00Z`, end_at: `${addDays(today, 6)}T19:00:00Z` }, { check_conflicts: false })).event as any; const row = (await db.query<any>(`select * from o_calendar_event where id = $1`, [visit.id]))[0]!;
    const { messageMember } = await import('../../src/modules/scheduling/notify.js'); expect(await messageMember(ctx.agency, row, survivor.id, 'reminder')).toEqual({ queued: false, reason: 'safe_contact' });
    const { askSafeContact } = await import('../../src/modules/programs/groups.js'); await askSafeContact(ctx, survivor.id, ctx.user.id); await askSafeContact(ctx, survivor.id, ctx.user.id);
    const asks = () => db.query<{ status: string; subject: string }>(`select status, subject from o_task where agency_id = $1 and source_key = $2 and deleted_at is null`, [ctx.agency.id, `county:${survivorRef.id}:safe_contact`]); expect(await asks()).toMatchObject([{ status: 'open' }]);
    await check(survivorRef.id); expect((await asks())[0]!.status).toBe('done');
    await actions.updateEvent(ctx, group.id, { class_topic: 'ZZTEST Safety planning' }, { check_conflicts: false }); expect((await classes.sendClassReminders(ctx, group.id, null)).sent).toBe(1);
    const sent = (await outbox()).at(-1)!; expect(sent.body).toContain('your appointment'); expect(`${sent.subject} ${sent.body}`).not.toMatch(/circle|Safety|Hidden|class /i);
    const token = /class\/([\w-]+)/.exec(sent.body)![1]!; const page = await classes.publicClassInvite(token); expect(page).toMatchObject({ title: 'Appointment', topic: null, where: null, neutral: true });
    await db.query(`update safe_contact_check set on_date = $2 where referral_id = $1`, [survivorRef.id, addDays(today, -31)]); expect((await classes.sendClassReminders(ctx, group.id, null)).sent).toBe(0);
  });

  it('no other way of writing goes around the check: a staff message, a helper, or a message that waited', async () => {
    const { sendToPerson } = await import('../../src/modules/messaging/send.js'); const { deliverDue } = await import('../../src/modules/messaging/sender.js'); const { queueOutbox } = await import('../../src/modules/scheduling/tables.js'); const p = await person({ phone: '8055550177', email: 'zztest.p@example.test', ok_email: true }); const words = { en: 'Please call us when you can.' };
    const ask = (to: any) => sendToPerson({ agencyId: ctx.agency.id, userId: ctx.user.id, to, channel: 'email', use: 'workflow_notice', words, subject: 'Please call us', ask: true }) as Promise<any>; const codes = async (to: any) => ((await ask(to)).checks ?? []).filter((c: any) => !c.passed).map((c: any) => c.code);
    expect(await codes({ memberId: p.id })).not.toContain('safe_contact'); const ref = await referred(p, 'dv_survivor'); expect(await codes({ memberId: p.id })).toContain('safe_contact');
    const helper = await make('member_contact', { member_id: p.id, first_name: 'ZZTEST', last_name: 'Helper', email: 'zztest.h@example.test', may_receive_messages: true }, false); expect(await codes({ helperId: helper.id })).toContain('safe_contact');
    await check(ref.id); expect(await codes({ memberId: p.id })).not.toContain('safe_contact'); expect(await codes({ helperId: helper.id })).not.toContain('safe_contact');
    // The check runs out while two messages wait: the one to the member stays here, the one about the member to somebody else goes.
    const mine = await queueOutbox({ agencyId: ctx.agency.id, channel: 'sms', to: '(805) 555-0177', body: 'ZZTEST reminder', memberId: p.id, kind: 'member_reminder', at: new Date() } as any); await make('organization', { name: 'ZZTEST Partner', email: 'ZZTEST.Partner@example.test' }, false); const theirs = await queueOutbox({ agencyId: ctx.agency.id, channel: 'email', to: 'zztest.partner@example.test', subject: 'ZZTEST', body: 'ZZTEST', memberId: p.id, kind: 'interpreter_request', at: new Date() } as any);
    await db.query(`update safe_contact_check set on_date = $2 where referral_id = $1`, [ref.id, addDays(today, -31)]); await db.query(`update outbox_message set created_at = '2000-01-01' where id = any($1::uuid[])`, [[mine, theirs]]); /* First in the queue, before what other test files left. */ await deliverDue(2);
    const rows = await db.query<{ id: string; status: string; error: string | null }>(`select id, status, error from outbox_message where id = any($1::uuid[])`, [[mine, theirs]]); expect(rows.find((r) => r.id === mine)).toMatchObject({ status: 'blocked', error: 'Contact details need a safety check first.' }); expect(rows.find((r) => r.id === theirs)!.error ?? '').not.toContain('safety check');
  });

  it('knows every place where a number or email of the person can stand, and stops what goes to one nobody can place', async () => {
    const { isOwn, ownPlaces, PROFESSIONAL } = await import('../../src/modules/programs/reach.js'); const { unsafeAddress } = await import('../../src/modules/programs/safe-contact.js'); const p = await person({ phone: '8055550181', phone_alt: '8055550182', email: 'zztest.own@example.test' }); const ref = await referred(p, 'dv_survivor'); const agency = ctx.agency.id; const stops = async (a: string, m: string | null = p.id) => (await unsafeAddress(agency, m, a))?.problem ?? null;
    const contact = await make('member_contact', { member_id: p.id, first_name: 'ZZTEST', last_name: 'Aunt', phone: '8055550183', email: 'zztest.aunt@example.test' }, false);
    await make('member_address', { member_id: p.id, line1: 'ZZTEST 1', phone: '8055550184' }, false); await make('coverage', { member_id: p.id, subscriber_phone: '8055550185' }, false); await make('referral', { member_id: p.id, person_phone: '8055550186', referrer_phone: '8055550187' }, false); await make('consent', { member_id: p.id, contact_phone: '8055550188' }, false);
    await make('records_request', { member_id: p.id, requester_email: 'zztest.asks@example.test' }, false); await make('lead', { converted_member_id: p.id, phone: '8055550189' }, false); await make('care_team_member', { member_id: p.id, name: 'ZZTEST Neighbor', phone: '8055550190' }, false);
    await db.query(`insert into sig_signer (agency_id, request_id, kind, name, email, member_id, created_at) values ($1, gen_random_uuid(), 'member', 'ZZTEST', 'zztest.signs@example.test', $2, now())`, [agency, p.id]); await db.query(`insert into msg_address (agency_id, channel, address, person_object, person_id, created_at) values ($1, 'sms', '+18055550191', 'member_contact', $2, now())`, [agency, contact.id]);
    const own = ['(805) 555-0181', '+18055550182', 'ZZTEST.OWN@example.test', '8055550183', 'zztest.aunt@example.test', '8055550184', '8055550185', '8055550186', '8055550188', 'zztest.asks@example.test', '8055550189', '8055550190', 'zztest.signs@example.test', '8055550191'];
    // Also a message that names no member, such as the reminder of an online booking.
    for (const a of own) { expect(await isOwn(agency, p.id, a), a).toBe(true); expect(await stops(a), a).toContain('safety check'); expect(await stops(a, null), a).toContain('safety check'); }
    expect(await stops('8055550187')).toBeNull(); expect(await stops('zztest.partner@example.test')).toBeNull(); expect(await stops('zztest.nobody-knows@example.test')).toContain('safety check'); expect(await stops('zztest.nobody-knows@example.test', null)).toBeNull();
    // A new phone or email field of a record about a member is covered without a line here; the professional ones are named and exist.
    const places = ownPlaces(); for (const [o, fields] of Object.entries(PROFESSIONAL)) for (const f of fields) expect(places.some((x) => x.table === `o_${o}` && x.column === f), `${o}.${f}`).toBe(true); for (const t of ['o_member', 'o_member_contact', 'o_member_address', 'o_coverage', 'o_consent', 'o_records_request', 'o_lead']) expect(places.some((x) => x.table === t && !x.professional), t).toBe(true);
    // An invitation or visit link that staff sent is checked again too, and once the check is made everything goes.
    const { queueOutbox } = await import('../../src/modules/scheduling/tables.js'); const { deliverDue } = await import('../../src/modules/messaging/sender.js'); const link = await queueOutbox({ agencyId: agency, channel: 'sms', to: '8055550184', body: 'ZZTEST link', memberId: p.id, kind: 'visit_invite', at: new Date(), meta: { staff: true } } as any); await deliverDue(200); expect((await db.query<any>(`select status, error from outbox_message where id = $1`, [link]))[0]).toMatchObject({ status: 'blocked', error: 'Contact details need a safety check first.' });
    await check(ref.id); for (const a of own) expect(await stops(a), a).toBeNull();
  });

  it('a detail that is added or changed after the check makes it out of date at once, and somebody is asked to check it', async () => {
    const p = await person({ phone: '8055550171', email: 'zztest.turn@example.test', street: 'ZZTEST 5 Elm', city: 'Lompoc' }); const ref = await referred(p, 'dv_survivor'); const { safeContactProblem, unsafeAddress } = await import('../../src/modules/programs/safe-contact.js'); const agency = ctx.agency.id;
    const tasks = () => db.query<any>(`select status, assignee_id, description from o_task where agency_id = $1 and source_key = $2 and deleted_at is null order by created_at`, [agency, `county:${ref.id}:safe_contact`]); const why = async () => (await act('show_safe_contact', { id: ref.id })).why;
    // The check is asked for as soon as the referral is verified, and every detail needs an answer.
    expect(await why()).toBe('never'); expect(await tasks()).toMatchObject([{ status: 'open', assignee_id: ctx.user.id }]); const seen = await act('show_safe_contact', { id: ref.id }); expect(seen.details.map((d: any) => [d.kind, d.value, d.places])).toEqual([['phone', '+18055550171', ['Main phone']], ['email', 'zztest.turn@example.test', ['Email']], ['address', 'ZZTEST 5 Elm, Lompoc', ['Address']]]);
    await expect(act('confirm_safe_contact', { id: ref.id, contacts: [{ key: seen.details[0].key, safe: true }] })).rejects.toThrow(/Not answered yet: zztest.turn@example.test; ZZTEST 5 Elm/);
    await check(ref.id, ['zztest.turn@example.test']); expect(await why()).toBeNull(); expect((await tasks())[0].status).toBe('done');
    // One number is safe, the email is not.
    expect(await safeContactProblem(agency, p.id, today, '(805) 555-0171')).toBeNull(); expect(await safeContactProblem(agency, p.id, today, 'zztest.turn@example.test')).toContain('must not be used'); expect((await unsafeAddress(agency, null, 'zztest.turn@example.test'))?.problem).toContain('must not be used');
    for (const change of [{ phone_alt: '8055550172' }, { email: 'zztest.new@example.test' }, { mailing_street: 'ZZTEST PO Box 9' }]) {
      await engine.updateRecord(ctx, 'member', p.id, change); expect(await why(), JSON.stringify(change)).toBe('changed'); expect(await safeContactProblem(agency, p.id, today, '8055550171')).toContain('safety check');
      await expect.poll(async () => (await tasks()).filter((t) => t.status === 'open').length).toBe(1); expect((await tasks()).at(-1).description).toContain('added or changed after the last check'); await check(ref.id); expect(await why()).toBeNull();
    }
    // The same number typed another way, or a name that changes, asks for nothing. A helper's number does.
    await engine.updateRecord(ctx, 'member', p.id, { phone: '(805) 555-0171', preferred_name: 'ZZ' }); expect(await why()).toBeNull(); await make('member_contact', { member_id: p.id, first_name: 'ZZTEST', last_name: 'Aunt', phone: '8055550173' }, false); expect(await why()).toBe('changed'); await check(ref.id, ['8055550173']);
    // Closing the referral ends the checks, but what the person called unsafe stays unsafe.
    await db.query(`update o_county_authorization set status = 'closed' where id = $1`, [ref.id]); expect(await safeContactProblem(agency, p.id, today, '8055550171')).toBeNull(); expect(await safeContactProblem(agency, p.id, today, '8055550173')).toContain('must not be used'); expect((await unsafeAddress(agency, p.id, '8055550173'))?.problem).toContain('must not be used');
  });

  it('attendance can still be marked after the referral has closed, and a date of a series keeps its people', async () => {
    await check(survivorRef.id); const series = await session(7, { group_service: 'dv_survivor', rrule: 'FREQ=WEEKLY;COUNT=4', roster: [{ member_id: survivor.id }] });
    await db.query(`update o_county_authorization set status = 'closed' where id = $1`, [survivorRef.id]); const { searchKey } = { searchKey: `${addDays(today, 14).replaceAll('-', '')}` };
    const keys = await db.query<{ start_at: Date }>(`select start_at from o_calendar_event where id = $1`, [series.id]); const { localKey, toLocal } = await import('../../src/modules/scheduling/tz.js'); const at = new Date(keys[0]!.start_at.getTime() + 7 * 86_400_000); const key = localKey(toLocal(at, 'America/Los_Angeles')); expect(key.slice(0, 8)).toBe(searchKey);
    const marked = await actions.changeRoster(ctx, series.id, { occurrence: key, attendance: [{ member_id: survivor.id, attendance: 'attended' }] }); expect((marked.event as any).roster[0].attendance).toBe('attended');
    const again = await person(); await expect(actions.changeRoster(ctx, series.id, { occurrence: key, add: [again.id] })).rejects.toThrow(/active county referral/);
    await db.query(`update o_county_authorization set status = 'active' where id = $1`, [survivorRef.id]);
  });

  it('a counseling group stops at the size in the program’s rules and asks for a review, whatever its own capacity says', async () => {
    await act('set_program_rule', { program_id: id.capts, rule_key: 'group_size', value: '2' }); const talk = await session(8, { group_service: 'county_counseling', capacity: 10 }); const three = [await person(), await person(), await person()];
    expect(await classes.classView(ctx, talk.id)).toMatchObject({ capacity: 2, capacity_from: 'rule', capacity_confirmed: false, service: 'County-Referred Counseling' });
    const out = await actions.changeRoster(ctx, talk.id, { add: three.map((m) => m.id) }); expect(out.waitlisted).toEqual([three[2].id]);
    const review = await db.query<{ subject: string }>(`select subject from o_task where agency_id = $1 and source_key = $2 and deleted_at is null`, [ctx.agency.id, `class_full:${talk.id}`]); expect(review).toHaveLength(1);
  });
});
