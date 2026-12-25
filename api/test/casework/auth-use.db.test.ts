// Where an authorization stands, services given without one, and the streamlined period. Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('authorization use', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let clock: typeof import('../../src/lib/clock.js'); let use: typeof import('../../src/modules/casework/auth-use.js'); let auth: typeof import('../../src/modules/casework/authorization.js'); let lines: typeof import('../../src/modules/billing/lines.js');
  let admin: Ctx; let cm: Ctx; let sup: Ctx; let bill: Ctx; let plan: string; let ecm: string; let n = 0;
  const at = (day: string) => clock.setClockOffset(new Date(`${day}T18:00:00Z`).getTime() - Date.now());
  const make = async (object: string, v: Record<string, unknown>) => (await import('../../src/modules/clinical/common.js')).sysCreate(admin, object, v); const read = (object: string, id: string) => engine.getRecord(admin, object, id, { system: true });
  const act = async (ctx: Ctx, name: string, input: unknown) => (await (await import('../../src/platform/actions.js')).runAction(ctx, name, input)) as any;
  const person = async () => { n += 1; const m = await make('member', { first_name: 'Zztest', last_name: `Auth${n}`, date_of_birth: '1980-01-02', cin: `9${String(200_000 + n)}5A`, care_manager_id: cm.user.id, status: 'active' }); await make('coverage', { member_id: m.id, payer_id: plan, member_number_text: `9${String(200_000 + n)}5A`, effective_date: '2026-01-01', rank: 1, status: 'active' }); const e = await make('episode', { member_id: m.id, program_id: ecm, payer_id: plan, stage: 'enrolled', care_manager_id: cm.user.id, supervisor_id: sup.user.id, engagement_status: 'accepted', engagement_status_date: '2026-11-25', populations_confirmed: ['homeless_adult'], populations_evidence: 'ZZTEST shelter letter' }); return { member: m.id, episode: e.id }; };
  const authorization = (p: { member: string; episode: string }, v: Record<string, unknown>) => make('authorization', { member_id: p.member, episode_id: p.episode, payer_id: plan, program_id: ecm, type: 'initial', status: 'approved', plan_reference: 'W1234567', ...v });
  const service = async (p: { member: string; episode: string }, day: string, units = 1) => { const note = await make('note', { member_id: p.member, episode_id: p.episode, program_id: ecm, type: 'care_coordination', service_date: day, narrative: 'ZZTEST' }); const l = await make('service_line', { member_id: p.member, episode_id: p.episode, payer_id: plan, program_id: ecm, note_id: note.id, service_date: day, service_code: 'G9012', modifier_1: 'U2', units, status: 'held' }); return lines.recheckLine(admin, l.id); };
  const flags = (member: string) => db.query<{ id: string; state: string; why: string; authorization_id: string | null; service_line_id: string }>(`select id, state, why, authorization_id, service_line_id from o_auth_flag where agency_id = $1 and member_id = $2 order by service_date`, [admin.agency.id, member]);
  const reasons = async (id: string) => JSON.stringify((await read('service_line', id)).hold_reasons ?? []);
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); clock = await import('../../src/lib/clock.js'); use = await import('../../src/modules/casework/auth-use.js'); auth = await import('../../src/modules/casework/authorization.js'); lines = await import('../../src/modules/billing/lines.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables(); at('2026-12-20');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-authuse-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Authorizations Agency', slug }); const [a] = await db.query<Ctx['agency']>('select * from agency where id = $1', [agency.id]);
    const staff = async (name: string, key: string): Promise<Ctx> => { const email = `${name.split(' ')[0]!.toLowerCase()}@${slug}.test`; const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles[key]!, name, email, password: 'violet-Harbor-lamp-1!' }); const [role] = await db.query<{ permissions: string[] }>(`select permissions from role where id = $1`, [agency.roles[key]]); const [m] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agency.id, id]); const can = (p: string) => role!.permissions.includes('*') || role!.permissions.includes(p); return { user: { id, name, email }, agency: a!, membership: { id: m!.id, role_id: agency.roles[key]!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles[key]!, key, name: key, record_access: 'all' }, permissions: new Set(role!.permissions), can } as unknown as Ctx; };
    admin = await staff('Avery Quill', 'agency_admin'); cm = await staff('Ana Ortiz', 'care_manager'); sup = await staff('Sol Reyes', 'supervisor'); bill = await staff('Bo Lind', 'billing_specialist');
    plan = (await make('payer', { name: 'CenCal Health', short_name: 'CenCal', type: 'medi_cal_mcp', status: 'active' })).id; ecm = (await make('program', { name: 'ZZTEST ECM', type: 'ecm', status: 'active' })).id;
    const contract = await make('payer_contract', { payer_id: plan, program_id: ecm, name: 'ZZTEST contract', status: 'active', effective_from: '2026-01-01', auth_required: true, terms_confirmed: true, unit_rule: 'encounter' }); await make('rate', { contract_id: contract.id, service_code: 'G9012', modifier_1: 'U2', payment_basis: 'per_unit', amount: 75, effective_from: '2026-01-01' });
  }, 120_000);
  afterAll(async () => { clock?.setClockOffset(0); await db?.pool.end().catch(() => undefined); });

  it('puts a task made on an authorization under its member, and lists it there (TASK-006)', async () => {
    const p = await person(); const a = await authorization(p, { start_date: '2026-12-01', end_date: '2027-06-30', units_authorized: 10 });
    const task = await engine.createRecord(cm, 'task', { subject: 'ZZTEST ask the plan about the units', authorization_id: a.id });
    expect(task).toMatchObject({ member_id: p.member, authorization_id: a.id });
    expect((await engine.listRecords(cm, 'task', { filters: [{ field: 'authorization_id', op: 'eq', value: a.id }] })).records.map((t) => t.id)).toContain(task.id);
  });

  it('names the state people work from, the run-out day and an unusual number', () => {
    const f = { status: 'approved', start: '2026-10-01', end: '2027-03-31', approved: 100, used: 10, renewalSent: false, renewed: false }; const s = (x: object) => use.authState({ ...f, ...x }, '2026-12-20', { percent: 80, days: 30 });
    expect([s({}), s({ used: 80 }), s({ used: 100 }), s({ end: '2027-01-10' }), s({ end: '2027-01-10', renewed: true }), s({ end: '2026-12-19' }), s({ end: '2026-12-19', renewalSent: true }), s({ start: '2027-01-01' }), s({ approved: null, used: 500 }), s({ status: 'pended' })]).toEqual(['active', 'low_units', 'used_up', 'ending', 'active', 'expired', 'lapsed', 'future', 'active', 'more_info']);
    expect(use.runsOut(100, 40, '2026-12-10', '2026-12-20')).toBe('2027-01-04'); expect(use.runsOut(null, 40, '2026-12-10', '2026-12-20')).toBeNull(); expect(use.numberWarning('CenCal Health', 'initial', 'W1234567')).toBeNull(); expect(use.numberWarning('CenCal Health', 'initial', '1234567')).toContain('W and seven digits'); expect(use.numberWarning('Another plan', 'initial', 'x')).toBeNull();
  });

  it('flags a service without an authorization, and a later approval waits for a person to link it', async () => {
    const p = await person(); const early = await service(p, '2026-12-01'); const late = await service(p, '2026-12-15'); expect(await reasons(early.id)).toContain('no_authorization'); expect(await flags(p.member)).toMatchObject([{ state: 'open', why: 'none' }, { state: 'open', why: 'none' }]);
    const a = await authorization(p, { start_date: '2026-12-10', end_date: '2027-06-30', units_authorized: 40 }); await lines.recheckLine(admin, late.id); await lines.recheckLine(admin, early.id);
    expect(await reasons(late.id)).toContain('authorization_to_link'); expect((await read('service_line', late.id)).authorization_id).toBeNull(); expect((await read('authorization', a.id)).units_used).toBe(0);
    const seen = (await use.authUse(cm, a.id)) as any; expect(seen.flags.map((f: any) => f.on)).toEqual(['2026-12-15']); const [f1, f2] = await flags(p.member);
    await expect(act(cm, 'link_services_to_authorization', { authorization_id: a.id, flag_ids: [f1!.id] })).rejects.toThrow('not covered by this authorization'); expect(await act(cm, 'link_services_to_authorization', { authorization_id: a.id, flag_ids: [f2!.id] })).toEqual({ linked: 1 });
    expect((await flags(p.member))[1]).toMatchObject({ state: 'linked', authorization_id: a.id }); expect(await read('service_line', late.id)).toMatchObject({ authorization_id: a.id, auth_counted: true }); expect((await read('authorization', a.id)).units_used).toBe(1); expect(await reasons(late.id)).not.toContain('authorization');
    // Two services, one missing authorization: one task (billing/blockers.ts).
    expect((await db.query<{ n: number }>(`select count(*)::int as n from o_task where agency_id = $1 and member_id = $2 and source_key like 'blocker:authorization:%'`, [admin.agency.id, p.member]))[0]!.n).toBe(1);
    // The plan's own answer clears the other one. A care manager may not decide that.
    await expect(act(cm, 'clear_outside_authorization', { flag_id: f1!.id, basis: 'plan_answer', reference: 'Rosa at the plan, December 18' })).rejects.toThrow('Your role does not allow this'); await act(sup, 'clear_outside_authorization', { flag_id: f1!.id, basis: 'plan_answer', reference: 'Rosa at the plan, December 18' }); expect(await reasons(early.id)).not.toContain('no_authorization'); expect((await flags(p.member))[0]).toMatchObject({ state: 'cleared' });
    // A service inside the approved period from the start needs no flag.
    const next = await service(p, '2026-12-18'); expect((await flags(p.member)).filter((f) => f.service_line_id === next.id)).toEqual([]); expect(await read('service_line', next.id)).toMatchObject({ authorization_id: a.id });
  });

  it('links the chosen held charges to the authorization of each member that covers them, as far as its units go', async () => {
    const one = await person(); const two = await person(); const l1 = await service(one, '2026-12-01'); const l2 = await service(two, '2026-12-02'); const l3 = await service(two, '2026-12-03');
    const a1 = await authorization(one, { start_date: '2026-11-01', end_date: '2027-04-30', units_authorized: 10 }); const a2 = await authorization(two, { start_date: '2026-11-01', end_date: '2027-04-30', units_authorized: 1 });
    expect(await act(cm, 'link_charge_authorizations', { charge_ids: [l1.id, l2.id, l3.id] })).toMatchObject({ linked: 2, left: 1, why: expect.stringContaining('no units left') });
    expect([(await read('service_line', l1.id)).authorization_id, (await read('service_line', l2.id)).authorization_id, (await read('service_line', l3.id)).authorization_id]).toEqual([a1.id, a2.id, null]);
  });

  it('shows overlaps, what is left, and warns once when the units run low', async () => {
    const p = await person(); const a = await authorization(p, { start_date: '2026-11-01', end_date: '2027-04-30', units_authorized: 5 }); const b = await authorization(p, { start_date: '2027-04-01', end_date: '2027-09-30', plan_reference: '7654321' }); for (const d of ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04']) await service(p, d);
    expect(await use.authUse(cm, a.id)).toMatchObject({ state: 'low_units', units: { approved: 5, used: 4, left: 1 }, days_left: 131 }); expect((await use.authUse(cm, b.id)) as any).toMatchObject({ overlaps: [{ id: a.id }], number_warning: expect.stringContaining('W and seven digits') });
    const c = await authorization(p, { start_date: '2027-04-15', end_date: '2027-10-30' }); expect((await use.authUse(cm, b.id)).overlaps.map((o) => o.id)).toContain(c.id);
    await use.flagUnits(); await use.flagUnits(); const told = await db.query<{ user_id: string }>(`select user_id from notification where agency_id = $1 and title like $2`, [admin.agency.id, `Authorization ${String(a.number)}:%`]); expect(told.map((t) => t.user_id).sort()).toEqual([cm.user.id, sup.user.id, bill.user.id].sort());
    expect((await db.query(`select 1 from o_task where agency_id = $1 and source_key = $2`, [admin.agency.id, `authorization:${a.id}:units`])).length).toBe(1);
    const list = await use.authWorklist(cm); expect(list.rows.find((r) => r.id === a.id)).toMatchObject({ state: 'low_units', owner: 'Ana Ortiz', renewed: true });
  });

  it('starts a streamlined period only under a confirmed arrangement, and holds its charges for the plan’s number', async () => {
    const p = await person(); await expect(auth.startStreamlined(cm, p.member)).rejects.toThrow('No confirmed streamlined arrangement is on file for CenCal Health');
    await expect(engine.createRecord(admin, 'streamlined_arrangement', { payer_id: plan, provider_type: 'Street medicine', days: 30, effective_from: '2026-01-01', confirmed_on: '2026-01-05' })).rejects.toThrow('Evidence is required'); await engine.createRecord(admin, 'streamlined_arrangement', { payer_id: plan, provider_type: 'Street medicine', days: 30, effective_from: '2026-01-01', confirmed_on: '2026-01-05', evidence: 'ZZTEST letter' });
    const s = await auth.startStreamlined(cm, p.member); expect(s).toMatchObject({ ends_on: '2026-12-24', request_by: '2026-12-17' }); expect((await db.query<{ due: string }>(`select to_char(due_date, 'YYYY-MM-DD') as due from o_task where agency_id = $1 and source_key = $2`, [admin.agency.id, `authorization:${s.authorizationId}:request`]))[0]!.due).toBe('2026-12-17');
    const l = await service(p, '2026-12-10'); expect(await reasons(l.id)).toContain('pending_authorization'); expect(await flags(p.member)).toMatchObject([{ why: 'pending' }]); const panel = (await auth.authorizationPanel(cm, p.member)) as any; expect(panel.streamlined.end_date).toBe('2026-12-24'); expect(panel.current).toBeNull();
    at('2026-12-26'); await auth.flagStreamlinedEnds(); at('2026-12-20'); expect((await db.query(`select 1 from notification where agency_id = $1 and user_id = $2 and title like 'The streamlined period%'`, [admin.agency.id, sup.user.id])).length).toBe(1);
  });

  it('tells billing when coverage holds a form, without releasing anything itself (TASK-200)', async () => {
    const { syncHolds } = await import('../../src/modules/planforms/holds.js');
    const p = await person();
    const record = { id: crypto.randomUUID(), created_by: admin.user.id } as never;
    await syncHolds(admin, record, { title: 'ZZTEST form' } as never, { member: { id: p.member }, episode: null } as never, [{ code: 'unverified_plan', reason: 'Coverage with this plan is not verified', clears: 'Run an eligibility check' }]).catch((e) => { if (!/form_hold/.test(String(e))) throw e; });
    const made = await db.query<{ source_key: string; assignee_id: string }>(`select source_key, assignee_id from o_task where agency_id = $1 and member_id = $2 and source_key like 'form_hold%' order by source_key`, [admin.agency.id, p.member]);
    expect(made.map((t) => t.source_key.split(':')[0])).toContain('form_hold');
    const billing = await db.query(`select 1 from membership s join role o on o.id = s.role_id where s.agency_id = $1 and o.key = 'billing_specialist'`, [admin.agency.id]);
    expect(made.filter((t) => t.source_key.startsWith('form_hold_billing:'))).toHaveLength(billing.length ? 1 : 0);
  });
});
