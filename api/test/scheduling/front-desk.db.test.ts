// Appointment requests, roll call and make-ups, who pays, missed visits, statuses and recalls. Every person is fictional.
import { afterAll, beforeAll, beforeEach, describe, expect, it, } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;
const LA = 'America/Los_Angeles';

describe.skipIf(!url)('front desk', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let clock: typeof import('../../src/lib/clock.js'); let tz: typeof import('../../src/modules/scheduling/tz.js');
  let actions: typeof import('../../src/modules/scheduling/actions.js'); let named: typeof import('../../src/platform/actions.js'); let route: typeof import('../../src/modules/scheduling/day-route.js'); let drive: typeof import('../../src/modules/scheduling/drive-time.js');
  let admin: Ctx; let ana: Ctx; let ben: Ctx; let typeId: string;
  const at = (day: number, h: number, mi = 0) => tz.fromLocal({ y: 2027, m: 5, d: day, h, mi, s: 0 }, LA).toISOString();
  const setNow = (iso: string) => clock.setClockOffset(new Date(iso).getTime() - Date.now());
  const make = (object: string, data: Record<string, unknown>) => engine.createRecord(admin, object, data, { system: true });
  const run = <T = any>(ctx: Ctx, name: string, input: Record<string, unknown> = {}) => named.runAction(ctx, name, input) as Promise<T>;
  const member = async (last: string, more: Record<string, unknown> = {}) => (await make('member', { first_name: 'ZZTEST', last_name: last, date_of_birth: '1980-01-01', phone: `805555${String(Math.floor(Math.random() * 9000) + 1000)}`, email: `${last.toLowerCase()}@example.test`, ok_text: true, ok_email: true, owner_id: ana.user.id, care_manager_id: ana.user.id, ...more })).id;
  const visit = async (day: number, h: number, memberId: string, extra: Record<string, unknown> = {}, who: Ctx = ana) => String((await actions.createEvent(who, { kind: 'appointment', title: 'Visit', appointment_type_id: typeId, member_id: memberId, start_at: at(day, h), end_at: at(day, h + 1), staff_id: who.user.id, ...extra }, { override_reason: 'Test' })).event!.id);
  const outbox = (memberId: string) => db.query<any>(`select * from outbox_message where agency_id = $1 and member_id = $2 order by created_at`, [admin.agency.id, memberId]);

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', PUBLIC_WEB_URL: 'https://app.example.test' });
    await import('../../src/objects/index.js');
    db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); clock = await import('../../src/lib/clock.js'); tz = await import('../../src/modules/scheduling/tz.js');
    await import('../../src/modules/scheduling/named-actions.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables(); await (await import('../../src/modules/scheduling/tables.js')).ensureSchedulingTables();
    actions = await import('../../src/modules/scheduling/actions.js'); named = await import('../../src/platform/actions.js'); route = await import('../../src/modules/scheduling/day-route.js'); drive = await import('../../src/modules/scheduling/drive-time.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    const slug = `zztest-desk-${Date.now()}`;
    const agency = await createAgency({ name: 'ZZTEST Desk Agency', slug, timezone: LA });
    // This agency texts the day and time to everybody; who must agree first is tested with the templates.
    await db.query(`update agency set settings = jsonb_set(coalesce(settings, '{}'), '{messaging}', '{"textDetails": "all"}') where id = $1`, [agency.id]);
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
    typeId = (await make('appointment_type', { name: 'Home visit', default_duration: 60 })).id;
  }, 120_000);
  beforeEach(() => setNow('2027-05-03T17:00:00Z'));
  afterAll(async () => { clock?.setClockOffset(0); await db?.pool.end().catch(() => undefined); });

  const set = async (values: Record<string, unknown>) => { const s = { ...(admin.agency.settings.scheduling as object ?? {}), ...values }; for (const c of [admin, ana, ben]) c.agency.settings = { ...c.agency.settings, scheduling: s }; await db.query(`update agency set settings = $2 where id = $1`, [admin.agency.id, JSON.stringify(admin.agency.settings)]); };
  const event = async (id: string) => (await db.query<any>(`select * from o_calendar_event where id = $1`, [id]))[0];
  const ask = async (memberId: string) => (await import('../../src/modules/scheduling/requests.js')).openRequest(admin, { member_id: memberId, reason: 'Knee pain', preferred: 'Mornings', asked_by: 'The member', tell: ana.user.id });

  it('books a member app request and tells the member, without the reason', async () => {
    const who = await member('Aster'); const id = await ask(who);
    const [line] = (await run(ana, 'list_appointment_requests')).requests;
    expect(line).toMatchObject({ id, source: 'member_app', name: 'ZZTEST Aster', preferred: 'Mornings', proposed: false, event: null });
    await expect(run(ana, 'accept_appointment_request', { id })).rejects.toMatchObject({ fields: [{ path: 'start_at' }] });
    const done = await run(ana, 'accept_appointment_request', { id, start_at: at(10, 9), appointment_type_id: typeId, staff_id: ana.user.id });
    expect(done.told.queued).toBe(true); expect(done.event).toMatchObject({ status: 'scheduled', member_id: who, request_id: id });
    const [sms] = await outbox(who); expect(sms.body).toContain('9:00'); expect(sms.body).not.toMatch(/knee/i);
    expect((await run(ana, 'list_appointment_requests')).requests).toHaveLength(0);
    await expect(run(ana, 'accept_appointment_request', { id, start_at: at(10, 11) })).rejects.toThrow('already answered');
  });

  it('proposes a time, takes a no back to the queue and a yes onto the calendar', async () => {
    const booking = await import('../../src/modules/scheduling/booking.js');
    const who = await member('Bay'); const id = await ask(who);
    const first = await run(ana, 'propose_appointment_time', { id, start_at: at(11, 9), appointment_type_id: typeId, staff_id: ana.user.id });
    const held = await event(first.event.id); expect(held.status).toBe('requested'); expect(held.proposed_at).not.toBeNull();
    expect(await booking.publicAppointmentView(held.confirm_token)).toMatchObject({ proposed: true, can_confirm: false });
    await booking.publicAppointmentAction(held.confirm_token, 'decline', {}, '127.0.0.1');
    expect((await run(ana, 'list_appointment_requests')).requests[0]).toMatchObject({ id, proposed: false, event: null, answer_note: expect.stringContaining('Declined') });
    const second = await run(ana, 'propose_appointment_time', { id, start_at: at(11, 14), appointment_type_id: typeId, staff_id: ana.user.id });
    await booking.publicAppointmentAction((await event(second.event.id)).confirm_token, 'accept', {}, '127.0.0.1');
    expect(await event(second.event.id)).toMatchObject({ status: 'confirmed', proposed_at: null });
    await expect(booking.publicAppointmentAction(held.confirm_token, 'accept', {}, '127.0.0.1')).rejects.toThrow('no longer be answered');
  });

  it('declines without telling the reason, and refuses one that is not in the list', async () => {
    const who = await member('Cassia'); const id = await ask(who);
    await expect(run(ana, 'decline_appointment_request', { id, reason: 'made_up' })).rejects.toMatchObject({ fields: [{ path: 'reason' }] });
    await run(ana, 'decline_appointment_request', { id, reason: 'not_eligible_for_this_service', note: 'Outside the county' });
    const [sms] = await outbox(who); expect(sms.body).toContain('Please call us'); expect(sms.body).not.toMatch(/eligible|county/i);
    const [r] = await db.query<any>(`select status, decline_reason from o_appointment_request where id = $1`, [id]); expect(r).toEqual({ status: 'declined', decline_reason: 'not_eligible_for_this_service' });
  });

  it('never counts a made-up session twice, and asks for a signature only where it is missing', async () => {
    const group = (await make('appointment_type', { name: 'Skills group', default_duration: 60, group_allowed: true, capacity: 8 })).id;
    const [a, b, c] = [await member('Dahlia'), await member('Erica'), await member('Fern')];
    const session = async (d: number, ids: string[]) => String((await actions.createEvent(ana, { kind: 'appointment', title: 'Skills group', is_group: true, appointment_type_id: group, start_at: at(d, 9), end_at: at(d, 10), staff_id: ana.user.id, roster: ids.map((m) => ({ member_id: m })) }, { override_reason: 'Test' })).event!.id);
    const missed = await session(12, [a, b, c]); const later = await session(19, []);
    const marks = [{ member_id: a, attendance: 'attended', evidence: 'signature' }, { member_id: b, attendance: 'late' }, { member_id: c, attendance: 'absent' }];
    await expect(run(ana, 'confirm_group_roll_call', { event_id: missed, topic: 'Budgeting', marks })).rejects.toThrow('opens when the session starts');
    setNow(at(12, 10)); await set({ participation_evidence_required: true });
    await expect(run(ana, 'confirm_group_roll_call', { event_id: missed, topic: 'Budgeting', marks: marks.slice(0, 2) })).rejects.toMatchObject({ fields: [{ path: 'marks' }] });
    await expect(run(ana, 'confirm_group_roll_call', { event_id: missed, marks })).rejects.toMatchObject({ fields: [{ path: 'topic' }] });
    const rolled = await run(ana, 'confirm_group_roll_call', { event_id: missed, topic: 'Budgeting', started_at: at(12, 9, 5), marks });
    expect(rolled.missing_evidence).toEqual([b]);
    const open = () => db.query<any>(`select member_id from o_task where agency_id = $1 and source_key like 'group_evidence:%' and status not in ('done','cancelled')`, [admin.agency.id]);
    expect((await open()).map((t) => t.member_id)).toEqual([b]);
    // The charge of the unsigned participant alone waits.
    const { evidenceMissing } = await import('../../src/modules/scheduling/visit-rules.js');
    await actions.changeStatus(ana, missed, 'complete');
    const noteB = (await actions.startNote(ana, missed, { member_id: b })).note as any; const noteA = (await actions.startNote(ana, missed, { member_id: a })).note as any;
    expect(await evidenceMissing(ana.agency, noteB.id)).toContain('no signature'); expect(await evidenceMissing(ana.agency, noteA.id)).toBeNull();
    await run(ana, 'confirm_group_roll_call', { event_id: missed, marks: [{ member_id: b, attendance: 'late', evidence: 'staff_verified' }] });
    expect(await open()).toHaveLength(0); expect(await evidenceMissing(ana.agency, noteB.id)).toBeNull();

    await expect(run(ana, 'book_makeup_session', { event_id: missed, member_id: a, session_id: later })).rejects.toMatchObject({ fields: [{ path: 'member_id' }] });
    expect((await run(ana, 'list_makeup_sessions', { event_id: missed, member_id: c })).sessions.map((s: any) => s.instance_id)).toEqual([later]);
    await run(ana, 'book_makeup_session', { event_id: missed, member_id: c, session_id: later });
    await expect(run(ana, 'book_makeup_session', { event_id: missed, member_id: c, session_id: later })).rejects.toThrow('already has a make-up');
    const line = async (id: string) => (await event(id)).roster.find((e: any) => e.member_id === c);
    expect(await line(missed)).toMatchObject({ attendance: 'absent', makeup_event_id: later }); expect(await line(later)).toMatchObject({ attendance: null, makeup_for: { event_id: missed } });
    await actions.changeRoster(ana, later, { remove: [c] });
    expect((await line(missed)).makeup_event_id).toBeUndefined(); expect((await line(missed)).attendance).toBe('absent');
    await set({ participation_evidence_required: false });
  });

  it('refuses self-pay and a copay for a Medi-Cal member at booking', async () => {
    const plan = (await make('payer', { name: 'ZZTEST Medi-Cal Plan', type: 'medi_cal_mcp' })).id; const second = (await make('payer', { name: 'ZZTEST Commercial', type: 'commercial' })).id;
    const who = await member('Heather');
    await make('coverage', { member_id: who, payer_id: second, rank: 2, effective_date: '2027-01-01', status: 'active' }); await make('coverage', { member_id: who, payer_id: plan, rank: 1, effective_date: '2027-01-01', status: 'active' });
    const id = await visit(13, 9, who); expect(await event(id)).toMatchObject({ payer_id: plan, payer_2_id: second, billable: true });
    await expect(visit(13, 13, who, { self_pay: true })).rejects.toMatchObject({ fields: [{ path: 'self_pay' }] });
    await expect(actions.updateEvent(ana, id, { copay: 20 })).rejects.toMatchObject({ fields: [{ path: 'copay' }] });
    await expect(actions.updateEvent(ana, id, { payer_2_id: plan })).rejects.toThrow('listed once');
  });

  it('asks for a review once at the agency’s own limit, and offers a fee only where one is set and allowed', async () => {
    const who = await member('Iris');
    const miss = async (d: number) => { setNow('2027-05-03T17:00:00Z'); const id = await visit(d, 9, who); setNow(at(d, 12)); return { id, result: await actions.changeStatus(ana, id, 'no_show', { reason: 'did_not_arrive' }) as any }; };
    expect((await miss(4)).result.missed_alert).toBeUndefined();
    await set({ missed_alert_count: 2, missed_alert_days: 30 });
    expect((await miss(5)).result.missed_alert).toMatchObject({ missed: 2, days: 30 }); const third = await miss(6); expect(third.result.missed_fee).toBeUndefined();
    expect(await db.query(`select 1 from o_task where agency_id = $1 and member_id = $2 and subject = 'Review repeated missed appointments'`, [admin.agency.id, who])).toHaveLength(1);
    await expect(run(admin, 'charge_missed_visit_fee', { event_id: third.id })).rejects.toThrow('No fee');
    const { saveMemberBillingSettings } = await import('../../src/modules/billing/member-billing.js') as any; void saveMemberBillingSettings;
    for (const c of [admin, ana]) c.agency.settings = { ...c.agency.settings, billing: { memberBilling: { on: true, classes: ['self_pay'] } } };
    await set({ no_show_fee: 25 });
    const fee = await run(admin, 'charge_missed_visit_fee', { event_id: third.id }); expect(fee.charge).toMatchObject({ status: 'member_bill', self_pay: true, charge_label: 'Missed appointment fee' }); expect(Number(fee.charge.charge)).toBe(25);
    await expect(run(admin, 'charge_missed_visit_fee', { event_id: third.id })).rejects.toThrow('No fee');
    await set({ missed_alert_count: null, missed_alert_days: null, no_show_fee: null });
  });

  it('puts an agency status on a fixed one, and allows only the steps the agency allows', async () => {
    const config = await import('../../src/modules/scheduling/status-config.js');
    const own = config.keyedStatuses([{ label: 'With the nurse', color: 'purple', base: 'checked_in', active: true }], []); expect(own[0]!.key).toBe('with_the_nurse');
    expect(config.keyedStatuses([], own)).toMatchObject([{ key: 'with_the_nurse', active: false }]);
    expect(() => config.checkedRules({ complete: ['requested'] })).toThrow(); expect(config.checkedRules({ start: ['checked_in'] })).toEqual({ start: ['checked_in'] });
    await set({ agency_statuses: own, status_rules: { start: ['checked_in'] } }); engine.invalidateAgencySetup(admin.agency.id);
    const id = await visit(14, 9, await member('Juniper')); setNow(at(14, 9));
    await expect(actions.changeStatus(ana, id, 'start')).rejects.toThrow('cannot be started');
    await run(ana, 'set_appointment_status', { event_id: id, status: 'with_the_nurse' }); expect(await event(id)).toMatchObject({ status: 'checked_in', agency_status: 'with_the_nurse' });
    await actions.changeStatus(ana, id, 'start'); expect(await event(id)).toMatchObject({ status: 'in_session', agency_status: null });
    await set({ agency_statuses: [], status_rules: {} });
  });

  it('says the agency’s own status the same way everywhere, until the visit moves on by any hand', async () => {
    const config = await import('../../src/modules/scheduling/status-config.js'); const queries = await import('../../src/modules/scheduling/queries.js'); const { roomBoard } = await import('../../src/modules/scheduling/board.js');
    const own = config.keyedStatuses([{ label: 'In the lobby', color: 'purple', base: 'checked_in', active: true }], []); await set({ agency_statuses: own }); engine.invalidateAgencySetup(admin.agency.id);
    const who = await member('Lobelia'); const id = await visit(14, 11, who); setNow(at(14, 11)); await run(ana, 'set_appointment_status', { event_id: id, status: own[0]!.key }); const words = await engine.listWords(admin.agency.id);
    const day = await queries.agenda(admin, '2027-05-14', 1, [ana.user.id]); expect(queries.daySheetCsv(day.days, day.time_zone, words)).toContain('In the lobby');
    const places = await roomBoard(admin); expect([...places.unplaced, ...places.locations.flatMap((l) => l.members)].find((m) => m.event_id === id)).toMatchObject({ status: 'checked_in', agency_status: 'in_the_lobby' });
    expect((await engine.agencyPicklists(admin.agency.id)).find((l) => l.key === 'appointment_agency_status')!.options).toMatchObject([{ value: 'in_the_lobby', label: 'In the lobby', color: 'purple' }]);
    const { relatedActivity } = await import('../../src/modules/casework/activity.js'); expect((await relatedActivity(admin, 'member', who)).map((e) => JSON.stringify(e.meta)).join()).toContain('(in the lobby)');
    // Whoever moves the fixed status (a reply to a text, a signed note), the own one that stood on the old one goes.
    await engine.updateRecord(ana, 'calendar_event', id, { title: 'Visit at home' }, { system: true }); expect(await event(id)).toMatchObject({ agency_status: 'in_the_lobby' });
    await engine.updateRecord(ana, 'calendar_event', id, { status: 'in_session' }, { system: true }); expect(await event(id)).toMatchObject({ status: 'in_session', agency_status: null });
    await set({ agency_statuses: [] }); engine.invalidateAgencySetup(admin.agency.id);
  });

  it('calls a value by the agency’s name in a record’s name and in the texts of the server', async () => {
    const options = (await engine.picklistOptions(admin.agency.id, 'outreach_method')).map((o) => (o.value === 'in_person' ? { ...o, label: 'Face to face' } : o));
    await db.query(`insert into picklist_override (agency_id, key, options) values ($1, 'outreach_method', $2)`, [admin.agency.id, JSON.stringify(options)]); engine.invalidateAgencySetup(admin.agency.id);
    expect((await engine.listWords(admin.agency.id))('outreach_method', 'in_person')).toBe('Face to face');
    const def = (await import('../../src/platform/registry.js')).getObject('outreach_attempt')!; const [row] = await db.query<{ name: string }>(`select ${engine.nameExpr(def)} as name from (select $1::uuid as agency_id, 'in_person'::text as method, 'spoke_with_member'::text as outcome, null::text as outcome_own) t`, [admin.agency.id]);
    expect(row!.name).toMatch(/^Face to face /);
    await db.query(`delete from picklist_override where agency_id = $1 and key = 'outreach_method'`, [admin.agency.id]); engine.invalidateAgencySetup(admin.agency.id);
  });

  it('keeps each call to a member, closes the recall with the booking and opens it again when the visit is cancelled', async () => {
    const who = await member('Kalmia'); const recall = (await make('recall', { member_id: who, due_date: '2027-05-10', reason: 'Six-month visit', appointment_type_id: typeId, staff_id: ana.user.id })).id;
    await run(ana, 'log_schedule_contact', { recall_id: recall, method: 'phone', outcome: 'no_answer' }); const two = await run(ana, 'log_schedule_contact', { recall_id: recall, method: 'phone', outcome: 'left_message', note: 'Asked to call back' });
    expect(two.attempts).toBe(2); expect((await run(ana, 'list_schedule_contacts', { recall_id: recall })).attempts).toHaveLength(2);
    const id = await visit(17, 9, who); const row = async () => (await db.query<any>(`select status, booked_event_id, close_reason from o_recall where id = $1`, [recall]))[0];
    expect(await row()).toMatchObject({ status: 'scheduled', booked_event_id: id });
    const cancelled = await actions.cancelEvent(ana, id, { reason: 'staff_is_out', cancelled_by: 'staff' }); expect(cancelled.event).toMatchObject({ status: 'cancelled_by_agency', cancelled_by_party: 'staff' });
    expect(await row()).toMatchObject({ status: 'contacted', booked_event_id: null });
    await run(ana, 'close_recall', { recall_id: recall, reason: 'member_declined' }); expect(await row()).toMatchObject({ status: 'closed', close_reason: 'member_declined' });
    await expect(run(ana, 'log_schedule_contact', { recall_id: recall, method: 'phone', outcome: 'reached' })).rejects.toThrow('closed');
  });

  it('says which consents and forms the visit still needs', async () => {
    const form = (await make('form_definition', { key: `zz_intake_${Date.now()}`, name: 'ZZTEST Intake' })).id;
    const type = (await make('appointment_type', { name: 'Video check', telehealth_allowed: true, required_forms: [form], required_consents: ['privacy_notice'] })).id;
    const who = await member('Laurel'); const id = await visit(18, 9, who, { appointment_type_id: type, location_type: 'telehealth' });
    const { visitNeeds } = await import('../../src/modules/scheduling/visit-rules.js');
    expect((await visitNeeds(ana, await event(id), who)).map((n) => [n.kind, n.key, n.done])).toEqual([['consent', 'privacy_notice', false], ['consent', 'telehealth_video', false], ['form', form, false]]);
    await make('form_response', { form_id: form, member_id: who, status: 'completed' });
    expect((await visitNeeds(ana, await event(id), who))[2]!.done).toBe(true);
  });
});
