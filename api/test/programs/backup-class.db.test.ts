// A backup facilitator takes over a county class and finishes it: replies, roll call, a missing signature, a make-up, units and the three county outputs, with nothing typed twice (PROG-225).
// And counseling notes stay out of what the county gets (PROG-226). Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('a county class run by a backup facilitator', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let actions: typeof import('../../src/modules/scheduling/actions.js'); let classes: typeof import('../../src/modules/scheduling/classes.js'); let clock: typeof import('../../src/lib/clock.js');
  let admin: any; let lead: any; let backup: any; let today: string; const id: Record<string, string> = {}; let act: (name: string, input: unknown, as?: any) => Promise<any>;
  const addDays = (d: string, k: number) => new Date(Date.parse(`${d}T12:00:00Z`) + k * 86_400_000).toISOString().slice(0, 10);
  const make = async (object: string, data: Record<string, unknown>): Promise<any> => engine.createRecord(admin, object, data, { system: true, skipHooks: true, incomplete: true });
  const at = (day: string, hour = 18) => `${day}T${hour}:00:00Z`;

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); await (await import('../../src/db/migrate.js')).runMigrations(); await (await (await import('../../src/app.js')).buildApp()).close(); engine = await import('../../src/platform/engine.js'); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-backup-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Backup class', slug, timezone: 'America/Los_Angeles' }); const { ctxForUser } = await import('../../src/modules/reports/store.js');
    await db.query(`update agency set settings = jsonb_set(coalesce(settings, '{}'), '{scheduling}', coalesce(settings->'scheduling', '{}') || '{"participation_evidence_required": true}') where id = $1`, [agency.id]); (await import('../../src/platform/engine.js')).invalidateAgencySetup?.(agency.id);
    const user = async (role: string, name: string) => (await ctxForUser(agency.id, await addUserToAgency({ agencyId: agency.id, roleId: agency.roles[role]!, name, email: `${name.split(' ')[0]!.toLowerCase()}@${slug}.test`, password: 'violet-Harbor-lamp-1!' })))!;
    admin = await user('agency_admin', 'Avery Admin'); lead = await user('care_manager', 'Lee Lead'); backup = await user('care_manager', 'Bo Backup');
    const { runAction } = await import('../../src/platform/actions.js'); act = (name, input, as = admin) => runAction(as, name, input); today = (await import('../../src/lib/agency-date.js')).agencyToday(admin); actions = await import('../../src/modules/scheduling/actions.js'); classes = await import('../../src/modules/scheduling/classes.js'); clock = await import('../../src/lib/clock.js');
    id.capts = (await make('program', { name: 'ZZTEST county', type: 'capts' })).id; id.county = (await make('payer', { name: 'ZZTEST County', type: 'county' })).id; id.paper = (await make('document', { name: 'ZZTEST letter.pdf' })).id; id.type = (await engine.createRecord(admin, 'appointment_type', { name: 'ZZTEST Parenting class', default_duration: 60, group_allowed: true })).id;
    for (const [key, more] of Object.entries({ yes: {}, no: {}, silent: {}, unreachable: { ok_text: false }, walkin: {}, unsigned: {} })) {
      const n = Object.keys(id).length; const m = await make('member', { first_name: 'ZZTEST', last_name: key, date_of_birth: '1985-01-01', phone: `80555502${String(n).padStart(2, "0")}`, ok_text: true, care_manager_id: lead.user.id, ...more }); id[key] = m.id;
      const r = await make('county_authorization', { member_id: m.id, program_id: id.capts, payer_id: id.county, service: 'parenting_class', source: 'ZZTEST desk', received_at: new Date().toISOString(), referral_number: `ZZ-${key}`, people: 'One parent', start_date: addDays(today, -30), end_date: addDays(today, 60), units: 8, document_id: id.paper }); await act('accept_county_referral', { id: r.id, confirmed: ['service', 'people', 'dates', 'units'] }); id[`${key}Ref`] = r.id;
    }
  }, 180_000);
  afterAll(async () => { clock?.setClockOffset(0); await db?.pool.end(); });

  it('goes from the replies to the three county outputs with every person accounted for', async () => {
    const day = addDays(today, 1); const people = ['yes', 'no', 'silent', 'unreachable', 'walkin', 'unsigned'].map((k) => ({ member_id: id[k]! }));
    const event = (await actions.createEvent(lead, { kind: 'appointment', title: 'ZZTEST Parenting', is_group: true, is_class: true, group_service: 'parenting_class', appointment_type_id: id.type, program_id: id.capts, start_at: at(day), end_at: at(day, 19), location_type: 'site', roster: people }, { check_conflicts: false })).event as any;
    const later = (await actions.createEvent(lead, { kind: 'appointment', title: 'ZZTEST Parenting', is_group: true, is_class: true, group_service: 'parenting_class', appointment_type_id: id.type, program_id: id.capts, start_at: at(addDays(today, 8)), end_at: at(addDays(today, 8), 19), location_type: 'site' }, { check_conflicts: false })).event as any;
    await classes.saveClassPlan(lead, event.id, null, { topic: 'Calm evenings', objectives: 'Each parent plans one evening.' }); await classes.approveClassPlan(admin, event.id);
    // The lead is ill: the supervisor side puts the backup on both classes. The backup sees the plan and everybody's standing, and works from there.
    for (const e of [event, later]) await actions.updateEvent(admin, e.id, { staff_id: backup.user.id }, { check_conflicts: false });
    let view = await classes.classView(backup, event.id); expect(view).toMatchObject({ facilitator: 'Bo Backup', can_edit: true, plan: { topic: 'Calm evenings', approved_by: 'Avery Admin' } }); expect(view.roster).toHaveLength(6); expect(view.roster.every((r) => r.authorized === true)).toBe(true);
    const preview = await classes.classReminderPreview(backup, event.id); expect(preview).toMatchObject({ will_send: 5, will_not: 1 }); expect(preview.recipients.find((r) => r.member_id === id.unreachable)!.reason).toBeTruthy(); expect((await classes.sendClassReminders(backup, event.id, null)).sent).toBe(5);
    const [row] = await db.query<any>(`select roster from o_calendar_event where id = $1`, [event.id]); const token = (k: string) => row.roster.find((r: any) => r.member_id === id[k]).invite_token; await classes.publicClassAnswer(token('yes'), 'accepted'); await classes.publicClassAnswer(token('no'), 'declined'); await classes.publicClassAnswer(token('unsigned'), 'accepted');
    // The class: one said yes and came, one declined, two never answered, one came without answering, one came and did not sign.
    clock.setClockOffset(new Date(at(day, 20)).getTime() - Date.now()); view = await classes.classView(backup, event.id); const invite = Object.fromEntries(view.roster.map((r) => [r.name.split(' ').at(-1), r.invite])); expect(invite).toMatchObject({ yes: 'accepted', no: 'declined', unsigned: 'accepted' }); expect(invite.silent).not.toBe('accepted'); expect(invite.unreachable).not.toBe('accepted');
    const mark = (k: string, attendance: string, evidence?: string) => ({ member_id: id[k], attendance, ...(evidence ? { evidence } : {}) });
    const roll = await act('confirm_group_roll_call', { event_id: event.id, marks: [mark('yes', 'attended', 'signature'), mark('no', 'excused'), mark('silent', 'absent'), mark('unreachable', 'absent'), mark('walkin', 'late', 'signature'), mark('unsigned', 'attended')] }, backup); expect(roll.missing_evidence).toEqual([id.unsigned]);
    const signatureTask = () => db.query<any>(`select assignee_id, status from o_task where source_key = $1 and deleted_at is null`, [`group_evidence:${event.id}:${id.unsigned}`]); expect(await signatureTask()).toMatchObject([{ assignee_id: backup.user.id, status: 'open' }]);
    // The make-up is offered from the class itself and needs no second entry.
    const open = await act('list_makeup_sessions', { event_id: event.id, member_id: id.silent }, backup); expect(open.sessions.map((s: any) => s.instance_id.slice(0, 36))).toContain(later.id); await act('book_makeup_session', { event_id: event.id, member_id: id.silent, session_id: later.id }, backup);
    await act('confirm_group_roll_call', { event_id: event.id, marks: [mark('yes', 'attended', 'signature'), mark('no', 'excused'), mark('silent', 'absent'), mark('unreachable', 'absent'), mark('walkin', 'late', 'signature'), mark('unsigned', 'attended', 'signature')] }, backup); expect((await signatureTask())[0].status).toBe('done');
    clock.setClockOffset(new Date(at(addDays(today, 8), 20)).getTime() - Date.now()); await act('confirm_group_roll_call', { event_id: later.id, topic: 'Calm evenings', marks: [mark('silent', 'attended', 'signature')] }, backup);
    // Attendance is already on every referral. The office accepts the units as the rules suggest: who came uses one, a missed session none, the make-up one.
    await expect(act('show_county_referral', { id: id.yesRef }, backup)).rejects.toThrow(/not found/);
    for (const k of ['yes', 'no', 'silent', 'unreachable', 'walkin', 'unsigned']) await act('accept_county_suggestions', { id: id[`${k}Ref`] });
    const ledger = async (k: string) => (await act('show_county_ledger', { id: id[`${k}Ref`] })); expect((await Promise.all(['yes', 'no', 'silent', 'unreachable', 'walkin', 'unsigned'].map(ledger))).map((l) => l.used)).toEqual([1, 0, 1, 0, 1, 1]); expect((await ledger('silent')).sessions.map((s: any) => s.makeup).sort()).toEqual([false, true]);
    // The three outputs count the same people, and nothing is left open.
    const { figuresFor, gapsFor } = await import('../../src/modules/reports/required-figures.js'); const span = { from: today, to: addDays(today, 9), payerId: id.county! };
    expect(await figuresFor(admin, 'county_progress', span)).toMatchObject({ participants: 6, attended: 4, missed: 3 }); expect(await figuresFor(admin, 'county_attendance', span)).toEqual({ attended: 4, signed: 4, unsigned: 0, missed: 3, makeups: 1 }); expect(await figuresFor(admin, 'county_invoice', span)).toEqual({ lines: 4, participants: 4, undecided: 0, outside: 0 }); expect(await gapsFor(admin, 'county_progress', span)).toEqual([]);
    clock.setClockOffset(0);
  });

  it('keeps what was said in counseling in a restricted note, and refuses to copy it into a county report', async () => {
    const member = (await make('member', { first_name: 'ZZTEST', last_name: 'Counsel', date_of_birth: '1985-01-01', care_manager_id: lead.user.id })).id; const referral = await make('county_authorization', { member_id: member, program_id: id.capts, payer_id: id.county, service: 'county_counseling', source: 'ZZTEST desk', received_at: new Date().toISOString(), referral_number: 'ZZ-c', people: 'One', start_date: addDays(today, -30), end_date: addDays(today, 60), units: 8, document_id: id.paper }); await act('accept_county_referral', { id: referral.id, confirmed: ['service', 'people', 'dates', 'units'] });
    const event = (await actions.createEvent(admin, { kind: 'appointment', title: 'ZZTEST Talk', member_id: member, program_id: id.capts, staff_id: backup.user.id, start_at: at(addDays(today, -1)), end_at: at(addDays(today, -1), 19) }, { check_conflicts: false })).event as any; await actions.changeStatus(admin, event.id, 'complete');
    // The counselor writes on the ordinary note screen; the note is private from its first line. Its writer and people with that access open it, others don't.
    const { note } = await actions.startNote(backup, event.id); expect(note).toMatchObject({ sensitive: true, restriction_reason: 'county_service' }); const said = 'She told me that her brother drinks at night and she sleeps badly because of it.';
    const { saveDraft } = await import('../../src/modules/clinical/notes.js'); await saveDraft(backup, String(note.id), { narrative: said });
    const { unsignedWorklist } = await import('../../src/modules/clinical/notes.js'); expect((await unsignedWorklist(backup)).notes.map((n: any) => n.id)).toContain(note.id); expect((await engine.getRecord(admin, 'note', String(note.id))).narrative).toBe(said); await expect(engine.getRecord(lead, 'note', String(note.id))).rejects.toThrow();
    // A parenting class note is an ordinary note.
    expect((await engine.createRecord(backup, 'note', { member_id: id.yes, type: 'group_session', program_id: id.capts, service_date: today })).sensitive).not.toBe(true);
    await act('start_county_reports', { program_id: id.capts, payer_id: id.county }); const [report] = await db.query<any>(`select id from required_report where agency_id = $1 and figures = 'county_progress'`, [admin.agency.id]); const list = await db.query<any>(`select id from required_report_period where report_id = $1 order by period_start`, [report.id]); const period = list[0].id;
    await expect(act('save_required_report_text', { id: period, section: 'progress', text: 'The participant reports that HER BROTHER drinks at night, and she sleeps badly because of it.' })).rejects.toThrow(/repeats part of a restricted note/);
    await act('save_required_report_text', { id: period, section: 'progress', text: 'Participants came to {{attended}} sessions and missed {{missed}}.' }); expect(JSON.stringify(await act('get_required_report', { id: period }))).not.toContain('brother');
  });
});
