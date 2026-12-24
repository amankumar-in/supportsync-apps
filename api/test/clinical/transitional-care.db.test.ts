// Transitional care and pregnancy support. The rules first, then the whole path in a database. Every person is fictional.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import { BIRTH_SUPPORTS, CRITERIA, firstLiveContact, firstVisit, MATERNAL_CRITERIA, movesVisit, pregnancyClocks, screenPregnancy, screenStay, stayClocks, thirdTrimester, withinYear } from '../../src/modules/clinical/tcs-rules.js';

const all = (list: Array<{ key: string }>, value: string, more: Record<string, string> = {}) => ({ ...Object.fromEntries(list.map((c) => [c.key, value])), ...more });
describe('transitional care rules', () => {
  it('never calls a stay lower risk while an answer is missing or the record disagrees', () => {
    expect(screenStay(all(CRITERIA, 'no', { pregnancy: 'no' })).path).toBe('lower');
    expect(screenStay(all(CRITERIA, 'no', { pregnancy: 'no', ltss: 'yes' }))).toMatchObject({ path: 'high', reasons: ['Needs long-term services and supports'] });
    expect(screenStay(all(CRITERIA, 'no', { pregnancy: 'no', county_bh: 'unknown' })).path).toBe('review');
    expect(screenStay(all(CRITERIA, 'no', { pregnancy: 'unknown' }))).toMatchObject({ path: 'review' });
    expect(screenStay(all(CRITERIA, 'no', { pregnancy: 'no' }), { ecm_ccm: 'Case EP-1 is open in ECM.' })).toMatchObject({ path: 'review', conflicts: ['Case EP-1 is open in ECM.'] });
    expect(screenStay({}).path).toBe('review'); expect(screenPregnancy(all(MATERNAL_CRITERIA, 'no')).path).toBe('maternal_moderate'); expect(screenPregnancy(all(MATERNAL_CRITERIA, 'no', { admission: 'yes' })).path).toBe('maternal_high');
  });
  it('counts each clock from the actual discharge', () => {
    const f = { discharge: '2026-12-01', contactOn: null, visitOn: null, closedOn: null, agencyContactDays: 7, today: '2026-12-09' };
    expect(stayClocks({ ...f, path: 'high' }).map((c) => [c.key, c.due, c.state, c.required])).toEqual([['contact', '2026-12-08', 'late', true], ['visit', '2026-12-08', 'late', true], ['support', '2026-12-31', 'due', true]]);
    expect(stayClocks({ ...f, path: 'lower' }).map((c) => [c.key, c.due, c.state, c.required])).toEqual([['contact', '2026-12-08', 'late', false], ['checkpoint', '2026-12-15', 'due', false], ['visit', '2026-12-31', 'due', true], ['support', '2026-12-31', 'due', true]]);
    expect(stayClocks({ ...f, path: 'review' })[1]).toMatchObject({ key: 'visit', due: '2026-12-08' }); expect(stayClocks({ ...f, path: 'high', discharge: null })[0]).toMatchObject({ due: null, state: 'waiting' });
    expect(stayClocks({ ...f, path: 'high', movedTo: 'TR-2' })[1]).toMatchObject({ due: '2026-12-08', state: 'moved' }); expect(movesVisit('2026-12-01', '2026-12-08')).toBe(true); expect(movesVisit('2026-12-01', '2026-12-09')).toBe(false);
  });
  it('counts conversations and completed visits, never attempts or bookings', () => {
    const row = (purpose: string, outcome: string, method: string | null, on: string, provider_role: string | null = null) => ({ purpose, outcome, method, on, provider_role });
    expect(firstLiveContact([row('member', 'voicemail', 'phone', '2026-12-02'), row('member', 'someone_else', 'phone', '2026-12-02'), row('member', 'member', 'text', '2026-12-02'), row('member', 'member', 'phone', '2026-11-30')], '2026-12-01')).toBeNull();
    expect(firstLiveContact([row('member', 'representative', 'video', '2026-12-04'), row('member', 'member', 'phone', '2026-12-03')], '2026-12-01')).toBe('2026-12-03');
    expect(firstVisit([row('visit', 'booked', null, '2026-12-02'), row('visit', 'missed', null, '2026-12-03')], '2026-12-01', false)).toBeNull();
    const other = [row('visit', 'completed', null, '2026-12-05', 'other')]; expect(firstVisit(other, '2026-12-01', false)).toBe('2026-12-05'); expect(firstVisit(other, '2026-12-01', true)).toBeNull();
  });
  it('keeps the longest support period after a pregnancy', () => {
    const f = { identifiedOn: '2026-07-01', dueDate: '2026-12-20', endedOn: '2026-12-10', contactOn: null, closedOn: null, laterDischarge: null, startedOn: null, today: '2026-12-15' };
    const due = (x: object) => Object.fromEntries(pregnancyClocks({ ...f, path: 'maternal_high', ...x }).map((c) => [c.key, c.due]));
    expect(due({})).toEqual({ start: '2026-07-01', contact: '2026-12-17', support: '2027-02-08' }); expect(due({ laterDischarge: '2027-02-01' }).support).toBe('2027-03-03'); expect(due({ path: 'maternal_moderate', laterDischarge: '2027-02-01' })).toEqual({ start: thirdTrimester('2026-12-20'), contact: '2026-12-31', support: '2027-02-08' });
    expect(due({ endedOn: null })).toMatchObject({ contact: null, support: null }); expect(thirdTrimester('2026-12-20')).toBe('2026-09-27'); expect(withinYear('2025-12-20', '2026-12-20')).toBe(true); expect(withinYear('2025-12-20', '2026-12-21')).toBe(false); expect(BIRTH_SUPPORTS).toHaveLength(24);
  });
});

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('transitional care, worked through', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let clock: typeof import('../../src/lib/clock.js'); let tcs: typeof import('../../src/modules/clinical/tcs.js');
  let admin: Ctx; let cm: Ctx; let intake: Ctx; let other: Ctx; let ecm: string; let n = 0;
  const at = (day: string) => clock.setClockOffset(new Date(`${day}T18:00:00Z`).getTime() - Date.now());
  const step = async (ctx: Ctx, kind: 'transition_event' | 'pregnancy', id: string, name: string, v: Record<string, unknown> = {}) => (await tcs.runCareStep(ctx, kind, id, name, v)) as any;
  const act = async (ctx: Ctx, name: string, input: unknown) => (await (await import('../../src/platform/actions.js')).runAction(ctx, name, input)) as any;
  const read = (object: string, id: string) => engine.getRecord(admin, object, id, { system: true });
  const open = async (prefix: string) => (await db.query<{ source_key: string; due: string; assignee_id: string }>(`select source_key, to_char(due_date, 'YYYY-MM-DD') as due, assignee_id from o_task where agency_id = $1 and starts_with(source_key, $2) and deleted_at is null and status not in ('done', 'cancelled')`, [admin.agency.id, prefix]));
  const steps = async (prefix: string) => (await open(prefix)).map((t) => t.source_key.split(':')[2]).sort();
  const person = async (more: Record<string, unknown> = {}) => (await engine.createRecord(admin, 'member', { first_name: 'ZZTEST', last_name: `Stay${++n}`, date_of_birth: '1970-02-03', care_manager_id: cm.user.id, ...more }, { system: true })).id;
  const stay = (ctx: Ctx, member: string, v: Record<string, unknown>) => engine.createRecord(ctx, 'transition_event', { member_id: member, type: 'hospital_admission', facility: 'Zztest Regional', source: 'facility', ...v });
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); clock = await import('../../src/lib/clock.js'); await import('../../src/modules/clinical/health.js'); tcs = await import('../../src/modules/clinical/tcs.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-tcs-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Transitions Agency', slug, timezone: 'America/Los_Angeles' }); const [a] = await db.query<Ctx['agency']>('select * from agency where id = $1', [agency.id]);
    const staff = async (name: string, key: string): Promise<Ctx> => {
      const email = `${name.split(' ')[0]!.toLowerCase()}@${slug}.test`; const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles[key]!, name, email, password: 'violet-Harbor-lamp-1!' });
      const [role] = await db.query<{ permissions: string[] }>(`select permissions from role where id = $1`, [agency.roles[key]]); const [m] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agency.id, id]); const can = (p: string) => role!.permissions.includes('*') || role!.permissions.includes(p);
      return { user: { id, name, email }, agency: a!, membership: { id: m!.id, role_id: agency.roles[key]!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles[key]!, key, name: key, record_access: 'all' }, permissions: new Set(role!.permissions), can } as unknown as Ctx;
    };
    admin = await staff('Avery Quill', 'agency_admin'); cm = await staff('Ana Ortiz', 'care_manager'); intake = await staff('Ivy Pham', 'supervisor'); other = await staff('Ben Cho', 'care_manager');
    ecm = (await engine.createRecord(admin, 'program', { name: 'ZZTEST ECM', type: 'ecm', status: 'active' }, { system: true })).id;
  }, 120_000);
  beforeEach(() => at('2026-12-02'));
  afterAll(async () => { clock?.setClockOffset(0); await db?.pool.end().catch(() => undefined); });

  it('takes a high-risk stay from the first notice to a reviewed closing', async () => {
    const member = await person(); await engine.createRecord(admin, 'episode', { member_id: member, program_id: ecm, stage: 'enrolled', care_manager_id: cm.user.id }, { system: true });
    const s = await stay(intake, member, { admit_date: '2026-11-28', discharge_date: '2026-12-01' }); const id = s.id;
    // Intake records it; the care manager leads it. Until it is screened the high-risk deadlines apply.
    expect(await read('transition_event', id)).toMatchObject({ owner_user_id: cm.user.id, care_path: 'review' }); expect(await steps(`transition:${id}:`)).toEqual(expect.arrayContaining(['close', 'follow_up', 'med_rec', 'screen', 'summary', 'visit']));
    expect((await open(`transition:${id}:visit`))[0]).toMatchObject({ due: '2026-12-08', assignee_id: cm.user.id });
    const detail = (await tcs.careDetail(cm, 'transition_event', id)) as any; const ask = detail.steps.find((x: any) => x.key === 'screen').asks.find((x: any) => x.key === 'ecm_ccm'); expect(ask).toMatchObject({ initial: 'yes' }); expect(ask.help).toContain('open in ECM');
    await expect(step(cm, 'transition_event', id, 'screen', { pregnancy: 'no' })).rejects.toThrow('Enrolled in or starting ECM');
    expect((await step(cm, 'transition_event', id, 'screen', all(CRITERIA, 'no', { pregnancy: 'no', ecm_ccm: 'yes' }))).detail).toMatchObject({ path: 'high' }); expect(await steps(`transition:${id}:screen`)).toEqual([]);
    await expect(step(cm, 'transition_event', id, 'screen', all(CRITERIA, 'no', { pregnancy: 'no' }))).rejects.toThrow('Note is required');
    // Attempts are kept and change nothing.
    await expect(step(cm, 'transition_event', id, 'contact', { outcome: 'voicemail', method: 'phone', happened_on: '2026-12-02' })).rejects.toThrow('hasn’t agreed to voicemail');
    let d = (await step(cm, 'transition_event', id, 'contact', { outcome: 'voicemail', method: 'phone', happened_on: '2026-12-02', details: 'ZZTEST asked for one on the last call.' })).detail; expect(d.clocks[0]).toMatchObject({ state: 'due', due: '2026-12-08' }); expect(d.contacts).toHaveLength(1);
    await expect(step(cm, 'transition_event', id, 'contact', { outcome: 'member', method: 'text', happened_on: '2026-12-02' })).rejects.toThrow('in person, phone or video'); await expect(step(cm, 'transition_event', id, 'contact', { outcome: 'completed', method: 'phone', happened_on: '2026-12-02' })).rejects.toThrow('choose one of the options');
    d = (await step(cm, 'transition_event', id, 'contact', { outcome: 'member', method: 'phone', happened_on: '2026-12-02' })).detail; expect(d.clocks[0]).toMatchObject({ state: 'met', done: '2026-12-02' }); expect(await steps(`transition:${id}:follow_up`)).toEqual([]);
    // An entry made in error stays in the log and gives the deadline back.
    await act(cm, 'correct_transition_contact', { contact_id: d.contacts.find((c: any) => c.outcome === 'member').id, reason: 'Wrong member' }); expect((await read('transition_event', id)).follow_up_done_on).toBeNull(); expect(await steps(`transition:${id}:follow_up`)).toEqual(['follow_up']);
    await step(cm, 'transition_event', id, 'contact', { outcome: 'member', method: 'in_person', happened_on: '2026-12-02' });
    await step(cm, 'transition_event', id, 'visit', { outcome: 'booked', booked_for: '2026-12-07', provider_name: 'ZZTEST Clinic', provider_role: 'physician' }); expect((await read('transition_event', id)).pcp_visit_on).toBeNull(); expect((await open(`transition:${id}:booked`))[0]).toMatchObject({ due: '2026-12-08' });
    at('2026-12-09'); expect(await tcs.escalateMissed()).toBeGreaterThanOrEqual(1); expect(await read('transition_event', id)).toMatchObject({ visit_missed_on: '2026-12-09', contact_missed_on: null }); const told = async () => (await db.query(`select 1 from notification where agency_id = $1 and title like $2`, [admin.agency.id, `${String(s.number)}: the provider visit%`])).length; expect(await told()).toBe(1); await tcs.escalateMissed(); expect(await told()).toBe(1);
    d = (await step(cm, 'transition_event', id, 'visit', { outcome: 'completed', happened_on: '2026-12-09', provider_name: 'ZZTEST Clinic', provider_role: 'physician' })).detail; expect(d.clocks.find((c: any) => c.key === 'visit')).toMatchObject({ state: 'met_late' });
    // Two reconciliations, a discharge plan, and supports with what was received.
    await step(cm, 'transition_event', id, 'facility_meds', { on: '2026-12-01', by: 'R. Lane, PharmD' }); await expect(step(cm, 'transition_event', id, 'licensed_meds', { on: '2026-11-30', by: 'K. Moss, RN' })).rejects.toThrow('on or after the event'); await step(cm, 'transition_event', id, 'licensed_meds', { on: '2026-12-04', by: 'K. Moss, RN' });
    await expect(step(cm, 'transition_event', id, 'plan', { pcp_sent_on: '2026-12-04', pcp_received_on: '2026-12-03' })).rejects.toThrow('on or after it was sent'); await step(cm, 'transition_event', id, 'plan', { summary_received_on: '2026-12-03', plan_accepted: 'yes', plan_understood: 'yes' }); expect(await steps(`transition:${id}:summary`)).toEqual([]);
    const support = { record_type: 'transition_event', record_id: id, support: 'transport' }; await expect(act(cm, 'update_transition_support', { ...support, status: 'received' })).rejects.toThrow('Details are required'); await act(cm, 'update_transition_support', { ...support, status: 'needed' });
    // No automatic closing: day 30 opens the review, and what is open needs a supervisor.
    expect((await tcs.careDetail(cm, 'transition_event', id)).steps.map((x) => x.key)).not.toContain('close'); at('2026-12-31'); expect(await read('transition_event', id)).toMatchObject({ status: 'open' });
    expect((await tcs.careDetail(cm, 'transition_event', id)).steps.map((x) => x.key)).not.toContain('close'); await expect(step(admin, 'transition_event', id, 'close', {})).rejects.toThrow('Why it can close with these items open is required');
    await act(cm, 'update_transition_support', { ...support, status: 'received', detail: 'Rides arranged and used' }); expect((await step(cm, 'transition_event', id, 'close', {})).detail.record).toMatchObject({ status: 'closed', closed_on: '2026-12-31' }); expect(await steps(`transition:${id}:`)).toEqual([]);
    await expect(act(cm, 'update_transition_support', { ...support, status: 'needed' })).rejects.toThrow('closed'); expect((await step(cm, 'transition_event', id, 'reopen', { why: 'New need' })).detail.record.status).toBe('open');
  });

  it('counts the provider visit from the last of two close discharges and keeps the same lead', async () => {
    const member = await person(); const first = await stay(other, member, { admit_date: '2026-11-25', discharge_date: '2026-11-28', owner_user_id: other.user.id }); const second = await stay(intake, member, { admit_date: '2026-11-30', discharge_date: '2026-12-02' });
    expect(await read('transition_event', second.id)).toMatchObject({ owner_user_id: other.user.id, prior_transition_id: first.id, visit_due: '2026-12-09' }); expect(await read('transition_event', first.id)).toMatchObject({ visit_moved_to_id: second.id, visit_due: '2026-12-05', follow_up_due: '2026-12-05' });
    expect(((await tcs.careDetail(other, 'transition_event', first.id)) as any).clocks[1]).toMatchObject({ state: 'moved' }); expect(await steps(`transition:${first.id}:visit`)).toEqual([]); expect(await steps(`transition:${second.id}:visit`)).toEqual(['visit']);
    // An emergency visit alone is followed up on the agency's own target, with no risk screen.
    const er = await stay(cm, member, { type: 'ed_visit', admit_date: '2026-12-01', discharge_date: '2026-12-01' }); const d = (await tcs.careDetail(cm, 'transition_event', er.id)) as any; expect(d.clocks).toHaveLength(1); expect(d.steps.map((x: any) => x.key)).not.toContain('screen');
  });

  it('gives a lower-risk stay the 30-day visit and only counts a qualified provider', async () => {
    const s = await stay(cm, await person(), { admit_date: '2026-11-29', discharge_date: '2026-12-01' }); await step(cm, 'transition_event', s.id, 'screen', all(CRITERIA, 'no', { pregnancy: 'no' }));
    expect(await read('transition_event', s.id)).toMatchObject({ care_path: 'lower', visit_due: '2026-12-31' }); expect((await open(`transition:${s.id}:checkpoint`))[0]).toMatchObject({ due: '2026-12-15' }); expect((await open(`transition:${s.id}:visit`))[0]).toMatchObject({ due: '2026-12-31' });
    const visit = { outcome: 'completed', happened_on: '2026-12-02', provider_name: 'ZZTEST' }; await step(cm, 'transition_event', s.id, 'visit', { ...visit, provider_role: 'other' }); expect((await read('transition_event', s.id)).pcp_visit_on).toBeNull(); await step(cm, 'transition_event', s.id, 'visit', { ...visit, provider_role: 'advanced_practice' }); expect(await read('transition_event', s.id)).toMatchObject({ pcp_visit_on: '2026-12-02' }); expect(await steps(`transition:${s.id}:checkpoint`)).toEqual([]);
  });

  it('moves a pregnant member to the pregnancy record and keeps its outcome private', async () => {
    const member = await person(); const s = await stay(cm, member, { admit_date: '2026-11-30', discharge_date: '2026-12-02' }); const out = await step(cm, 'transition_event', s.id, 'screen', { pregnancy: 'yes', delivery: 'no' }); expect(out.detail.path).toBe('maternal_high'); const id = String(out.go).split('/').at(-1)!; expect(out.detail.clocks.map((c: any) => c.key)).toEqual(['contact', 'support']);
    await expect(engine.createRecord(cm, 'pregnancy', { member_id: member, identified_on: '2026-12-01', source: 'member' })).rejects.toThrow('already has an open pregnancy record');
    let d = (await tcs.careDetail(cm, 'pregnancy', id)) as any; expect(d.steps.find((x: any) => x.key === 'screen').asks[0]).toMatchObject({ key: 'admission', initial: 'yes' }); expect(d.supports.map((x: any) => x.key)).not.toContain('infant_visits');
    d = (await step(cm, 'pregnancy', id, 'screen', all(MATERNAL_CRITERIA, 'no', { admission: 'yes' }))).detail; expect(d.path).toBe('maternal_high'); await expect(step(cm, 'pregnancy', id, 'screen', all(MATERNAL_CRITERIA, 'no'))).rejects.toThrow('Note is required to lower'); await step(cm, 'pregnancy', id, 'start', { on: '2026-12-02', lead: cm.user.id });
    at('2026-12-20'); d = (await step(cm, 'pregnancy', id, 'end', { ended_on: '2026-12-19', outcome: 'loss' })).detail; expect(d.record).toMatchObject({ contact_due: '2026-12-26', support_until: '2027-02-17', rescreen_due: '2026-12-20', infant_support: false }); expect(d.supports.map((x: any) => x.key)).not.toContain('infant_visits');
    // Another care manager cannot open it, find it in a list or read its log; nothing on the task names the outcome.
    await expect(engine.getRecord(other, 'pregnancy', id)).rejects.toThrow(); expect((await engine.listRecords(other, 'pregnancy', {})).records.map((r) => r.id)).not.toContain(id); await step(cm, 'pregnancy', id, 'contact', { outcome: 'member', method: 'phone', happened_on: '2026-12-20', details: 'ZZTEST' }); expect((await engine.listRecords(other, 'transition_contact', { filters: [{ field: 'member_id', op: 'eq', value: member }] })).total).toBe(0);
    expect((await db.query<{ t: string }>(`select string_agg(subject || coalesce(description, ''), ' ') as t from o_task where agency_id = $1 and starts_with(source_key, $2)`, [admin.agency.id, `pregnancy:${id}:`]))[0]!.t).not.toMatch(/loss|pregnan/i);
    await engine.createRecord(cm, 'diagnosis', { member_id: member, code: 'O90.89', description: 'ZZTEST', status: 'active' }); expect((await read('pregnancy', id)).contact_on).toBe('2026-12-20');
  });
});
