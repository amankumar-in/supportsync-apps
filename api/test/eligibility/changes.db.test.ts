// Coverage changes: what an answer may fill in, what waits for a person, and what each decision does. Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import { belongsTo, identityDifferences } from '../../src/modules/eligibility/match.js';
import { answerCovers, coverageWarnings } from '../../src/modules/eligibility/order.js';
import type { Parsed271 } from '../../src/modules/eligibility/parse271.js';

const cov = (id: string, type: string, rank: number, more: object = {}) => ({ id, name: id, type, rank, from: '2026-01-01', to: null, active: true, ...more });
describe('coverage rules', () => {
  it('warns about the payer order', () => {
    const keys = (list: ReturnType<typeof cov>[]) => coverageWarnings(list, '2026-12-20').map((w) => w.key);
    expect(keys([cov('plan', 'medi_cal_mcp', 2), cov('work', 'commercial', 1)])).toEqual([]); expect(keys([cov('plan', 'medi_cal_mcp', 1), cov('work', 'commercial', 2)])).toEqual(['last:plan:work']);
    expect(keys([cov('plan', 'medi_cal_mcp', 1), cov('work', 'commercial', 1)])).toEqual(['rank:plan:work']); expect(keys([cov('plan', 'medi_cal_mcp', 1), cov('old', 'commercial', 1, { to: '2025-12-31', from: '2025-01-01' })])).toEqual([]);
    expect(keys([cov('partb', 'medicare_b', 1), cov('adv', 'medicare_advantage', 2)])).toEqual(['advantage:partb']);
  });
  it('covers a date of service only with an answer about that date', () => {
    const a = (service_date: string, coverage_start: string | null) => answerCovers({ service_date, coverage_start, coverage_end: null }, '2026-12-10');
    expect(a('2026-12-10', null)).toBe(true); expect(a('2026-12-01', '2026-01-01')).toBe(false); expect(a('2026-12-20', null)).toBe(false); expect(a('2026-12-20', '2026-06-01')).toBe(true); expect(a('2026-12-20', '2026-12-15')).toBe(false);
  });
  it('sets aside an answer about somebody else and lists small differences', () => {
    const person = (more: object) => ({ patient: 'subscriber', dependent: null, subscriber: { lastName: 'ZZTESTER', firstName: 'ANA', dateOfBirth: '1980-01-02', memberId: '91234567A', ...more } }) as unknown as Parsed271;
    const member = { last_name: 'Zztester', first_name: 'Ana', date_of_birth: '1980-01-02' }; const coverage = { member_number_text: '91234567A' };
    expect(identityDifferences(member, coverage, '91234567A', person({}))).toEqual([]); const spelled = identityDifferences(member, coverage, '91234567A', person({ firstName: 'ANNA' })); expect(spelled).toMatchObject([{ key: 'first_name', from: 'Ana', to: 'ANNA', state: 'open' }]);
    expect(belongsTo('T1', ['T1'], spelled)).toBe(true); expect(belongsTo('T1', ['T2'], [])).toBe(false); expect(belongsTo('T1', [], identityDifferences(member, coverage, '91234567A', person({ memberId: '98765432B', lastName: 'OTHER' })))).toBe(false); expect(belongsTo('T1', [], identityDifferences(member, coverage, '91234567A', person({ memberId: '98765432B' })))).toBe(true);
  });
});

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('coverage changes with a database', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let clock: typeof import('../../src/lib/clock.js'); let service: typeof import('../../src/modules/eligibility/service.js'); let reviews: typeof import('../../src/modules/eligibility/reviews.js');
  let admin: Ctx; let cm: Ctx; let sup: Ctx; let bill: Ctx; let plan: string; let newPlan: string; let state: string; let ecm: string; let n = 0;
  const make = async (object: string, v: Record<string, unknown>) => engine.createRecord(admin, object, v, { system: true }); const read = (object: string, id: string) => engine.getRecord(admin, object, id, { system: true });
  const charge = async (v: Record<string, unknown>) => (await import('../../src/modules/clinical/common.js')).sysCreate(admin, 'service_line', v);
  const person = async (more: Record<string, unknown> = {}) => { n += 1; const cin = `9${String(10_000 + n)}15A`; const m = await make('member', { first_name: 'Zztest', last_name: `Cover${n}`, date_of_birth: '1980-01-02', sex_at_birth: 'F', cin, care_manager_id: cm.user.id, status: 'active' }); await make('episode', { member_id: m.id, program_id: ecm, payer_id: plan, stage: 'enrolled', care_manager_id: cm.user.id, supervisor_id: sup.user.id }); const c = await make('coverage', { member_id: m.id, payer_id: plan, member_number_text: cin, effective_date: '2026-01-01', rank: 1, status: 'active', ...more }); return { member: m.id, coverage: c.id, cin }; };
  const byHand = (ctx: Ctx, p: { member: string; coverage: string }, result: 'active' | 'inactive', more: object = {}) => service.recordManualCheck(ctx, { memberId: p.member, coverageId: p.coverage, result, evidenceNote: 'ZZTEST portal', ...more });
  const change = async (member: string) => (await db.query<{ id: string; kinds: string[]; status: string }>(`select id, kinds, status from o_coverage_change where agency_id = $1 and member_id = $2 and deleted_at is null order by created_at desc`, [admin.agency.id, member]))[0]!;
  const step = async (ctx: Ctx, id: string, name: string, v: Record<string, unknown> = {}) => (await reviews.runChangeStep(ctx, id, name, v)).detail as any;
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', ELIGIBILITY_TRANSPORT: 'simulator', ELIGIBILITY_RETRY_MS: '1', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); clock = await import('../../src/lib/clock.js'); service = await import('../../src/modules/eligibility/service.js'); reviews = await import('../../src/modules/eligibility/reviews.js'); await import('../../src/modules/billing/lines.js'); await import('../../src/modules/clinical/health.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables(); clock.setClockOffset(new Date('2026-12-20T18:00:00Z').getTime() - Date.now());
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-cover-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Coverage Agency', slug, legalName: 'ZZTEST Care', npi: '1234567893' }); const [a] = await db.query<Ctx['agency']>('select * from agency where id = $1', [agency.id]);
    const staff = async (name: string, key: string): Promise<Ctx> => { const email = `${name.split(' ')[0]!.toLowerCase()}@${slug}.test`; const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles[key]!, name, email, password: 'violet-Harbor-lamp-1!' }); const [role] = await db.query<{ permissions: string[] }>(`select permissions from role where id = $1`, [agency.roles[key]]); const [m] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agency.id, id]); const can = (p: string) => role!.permissions.includes('*') || role!.permissions.includes(p); return { user: { id, name, email }, agency: a!, membership: { id: m!.id, role_id: agency.roles[key]!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles[key]!, key, name: key, record_access: 'all' }, permissions: new Set(role!.permissions), can } as unknown as Ctx; };
    admin = await staff('Avery Quill', 'agency_admin'); cm = await staff('Ana Ortiz', 'care_manager'); sup = await staff('Sol Reyes', 'supervisor'); bill = await staff('Bo Lind', 'billing_specialist');
    plan = (await make('payer', { name: 'CenCal Health', short_name: 'CenCal', type: 'medi_cal_mcp', status: 'active', payer_id: '95386', eligibility_payer_id: '95386', edi_receiver_id: '953865941' })).id; newPlan = (await make('payer', { name: 'ZZTEST Other Plan', type: 'medi_cal_mcp', status: 'active' })).id; state = (await make('payer', { name: 'ZZTEST State Medi-Cal', type: 'medi_cal_ffs', status: 'active' })).id;
    ecm = (await make('program', { name: 'ZZTEST ECM', type: 'ecm', status: 'active' })).id; await make('billing_provider', { legal_name: 'ZZTEST Care', npi: '1234567893', is_default: true });
  }, 120_000);
  afterAll(async () => { clock?.setClockOffset(0); await db?.pool.end().catch(() => undefined); });

  it('fills an empty detail with its source and never overwrites one on file', async () => {
    const empty = await person(); await service.runCheck(admin, { memberId: empty.member }); expect(await read('coverage', empty.coverage)).toMatchObject({ aid_code: 'M1', plan_verified_on: '2026-12-20', state_verified_on: null }); expect(((await read('coverage', empty.coverage)).payer_facts as any).aid_code).toMatchObject({ value: 'M1', source: 'CenCal', on: '2026-12-20' }); expect(await change(empty.member)).toBeUndefined();
    const other = await person({ aid_code: '1H' }); await service.runCheck(admin, { memberId: other.member }); expect((await read('coverage', other.coverage)).aid_code).toBe('1H'); const c = await change(other.member); expect(c.kinds).toEqual(['details']);
    const detail = await step(cm, c.id, 'use', { aid_code: true }); expect(detail.record).toMatchObject({ status: 'resolved', outcome: 'confirmed' }); expect((await read('coverage', other.coverage)).aid_code).toBe('M1');
  });

  it('refuses a second coverage of one kind in one place of the payer order, however it is written', async () => {
    const p = await person(); const add = (v: Record<string, unknown>, opts: object = {}) => engine.createRecord(admin, 'coverage', { member_id: p.member, payer_id: newPlan, member_number_text: '91234567A', rank: 1, effective_date: '2026-12-01', ...v }, opts);
    await expect(add({})).rejects.toThrow('same place of the payer order'); await expect(add({}, { decided: true })).rejects.toThrow('End it on 11/30/2026');
    const second = await add({ rank: 2 }); await expect(engine.updateRecord(admin, 'coverage', second.id, { rank: 1 })).rejects.toThrow('same place');
    const medicare = (await make('payer', { name: 'ZZTEST Medicare', type: 'medicare_b', status: 'active' })).id;
    await expect(add({ payer_id: medicare, member_number_text: 'BADNUMBER' })).rejects.toThrow('not a Medicare number');
    await add({ payer_id: medicare, member_number_text: '1EG4-TE5-MK73' });
    // Ending the older one on the day before lets the new one take its place; what the product writes by itself is kept and told.
    await engine.updateRecord(admin, 'coverage', p.coverage, { end_date: '2026-11-30', end_reason: 'Moved' }); await engine.updateRecord(admin, 'coverage', second.id, { rank: 1 });
    await add({}, { system: true });
  });

  it('speaks about the payer of the member’s care and names another payer’s answer', async () => {
    const { coverageStandings, eligibilityMarker } = await import('../../src/modules/eligibility/questions.js'); const p = await person(); expect(await eligibilityMarker(cm, p.member)).toMatchObject({ state: 'unverified', on: null, covered: true });
    await byHand(cm, p, 'active'); expect(await eligibilityMarker(cm, p.member)).toMatchObject({ state: 'eligible', on: '2026-12-20' }); const second = await make('coverage', { member_id: p.member, payer_id: state, member_number_text: p.cin, effective_date: '2026-01-01', rank: 2, status: 'active' });
    const named = await eligibilityMarker(cm, p.member); expect(named).toMatchObject({ state: 'eligible', others: [{ state: 'unverified' }] }); expect(named.payer).toBeTruthy(); expect(named.others[0]!.payer).not.toBe(named.payer); expect((await coverageStandings(cm, p.member)).map((c) => [c.id, c.state])).toEqual([[p.coverage, 'eligible'], [second.id, 'unverified']]);
    await byHand(cm, { member: p.member, coverage: second.id }, 'inactive'); expect(await eligibilityMarker(cm, p.member)).toMatchObject({ state: 'eligible', others: [{ state: 'not_eligible' }] });
    // The payer of the open case leads, whatever the order of the coverages.
    const { query } = await import('../../src/db/client.js'); await query(`update o_coverage set rank = case when id = $2 then 1 else 3 end where agency_id = $3 and member_id = $1`, [p.member, second.id, cm.agency.id]); expect((await eligibilityMarker(cm, p.member)).state).toBe('not_eligible');
    await query(`update o_coverage set rank = null where agency_id = $2 and id = $1`, [second.id, cm.agency.id]);
    const before = clock.now().getTime() - Date.now(); clock.setClockOffset(new Date('2027-01-02T18:00:00Z').getTime() - Date.now()); expect((await coverageStandings(cm, p.member)).map((c) => c.state)).toEqual(['unverified', 'unverified']); clock.setClockOffset(before);
  });

  it('counts an answer only for the date of service it speaks about', async () => {
    const p = await person(); const line = await charge( { member_id: p.member, payer_id: plan, coverage_id: p.coverage, program_id: ecm, service_date: '2026-12-10', service_code: 'G9012', units: 1, status: 'held' }); const { recheckLine } = await import('../../src/modules/billing/lines.js'); const held = async () => JSON.stringify((await recheckLine(admin, line.id)).hold_reasons ?? []);
    await byHand(cm, p, 'active', { serviceDate: '2026-12-01' }); expect(await held()).toContain('coverage_not_verified'); await byHand(cm, p, 'active', { serviceDate: '2026-12-15', coverageStart: '2026-12-12' }); expect(await held()).toContain('coverage_not_verified'); await byHand(cm, p, 'active', { serviceDate: '2026-12-15', coverageStart: '2026-01-01' }); expect(await held()).not.toContain('coverage_not_verified');
  });

  it('holds what a lost coverage touches, tells the right people and lets a supervisor end it', async () => {
    const p = await person(); await byHand(cm, p, 'active'); const auth = await make('authorization', { member_id: p.member, payer_id: plan, status: 'approved', start_date: '2026-01-01', end_date: '2027-06-30' });
    const line = await charge( { member_id: p.member, payer_id: plan, coverage_id: p.coverage, program_id: ecm, service_date: '2026-12-15', service_code: 'G9012', units: 1, status: 'held' });
    const out = await byHand(cm, p, 'inactive', { coverageEnd: '2026-11-30' }); expect(out.taskId).toBeTruthy(); const c = await change(p.member); expect(c.kinds).toContain('lost_coverage'); expect((await read('coverage', p.coverage)).end_date).toBeNull(); expect(await read('authorization', auth.id)).toMatchObject({ status: 'approved', coverage_ended_on: '2026-11-30' });
    expect((await read('service_line', line.id)).hold_reasons ?? (await read('service_line', line.id)).hold_detail).toBeTruthy(); expect(JSON.stringify(await read('service_line', line.id))).toContain('is open: Coverage was active at the last check');
    const told = (await db.query<{ user_id: string }>(`select distinct user_id from notification where agency_id = $1 and link = $2`, [admin.agency.id, `/eligibility/changes/${c.id}`])).map((x) => x.user_id).sort(); expect(told).toEqual([cm.user.id, sup.user.id, bill.user.id].sort());
    // Asked again with the same answer: the same item, no second task.
    await byHand(cm, p, 'inactive', { coverageEnd: '2026-11-30' }); expect((await db.query(`select 1 from o_coverage_change where agency_id = $1 and member_id = $2`, [admin.agency.id, p.member])).length).toBe(1);
    const mine = (await reviews.changeDetail(cm, c.id)) as any; expect(mine).toMatchObject({ needs_supervisor: true }); expect(mine.steps.map((x: any) => x.key)).not.toContain('end'); await expect(step(cm, c.id, 'end', { on: '2026-11-30' })).rejects.toThrow('not open');
    await expect(step(sup, c.id, 'end', { on: '2025-12-01' })).rejects.toThrow('on or after the coverage began'); expect((await step(sup, c.id, 'end', { on: '2026-11-30' })).record).toMatchObject({ status: 'resolved', outcome: 'confirmed', resolved_by: sup.user.id }); expect(await read('coverage', p.coverage)).toMatchObject({ end_date: '2026-11-30', status: 'inactive' });
    expect((await db.query<{ status: string }>(`select status from o_task where agency_id = $1 and source_key = $2`, [admin.agency.id, `coverage_change:${c.id}:decide`])).map((t) => t.status)).toEqual(['done']);
  });

  it('moves the case and its unbilled charges to a confirmed new plan, and authorizes nothing', async () => {
    const p = await person(); const episode = (await db.query<{ id: string }>(`select id from o_episode where member_id = $1`, [p.member]))[0]!; await byHand(cm, p, 'active', { planName: 'CENCAL' }); await byHand(cm, p, 'active', { planName: 'ZZTEST OTHER PLAN' });
    const before = await charge( { member_id: p.member, episode_id: episode.id, payer_id: plan, program_id: ecm, service_date: '2026-11-15', service_code: 'G9012', units: 1, status: 'held' }); const after = await charge( { member_id: p.member, episode_id: episode.id, payer_id: plan, program_id: ecm, service_date: '2026-12-05', service_code: 'G9012', units: 1, status: 'held' });
    const c = await change(p.member); expect(c.kinds).toEqual(['plan_changed']); await expect(step(sup, c.id, 'new_plan', { payer_id: plan, from: '2026-12-01', member_number: 'X1' })).rejects.toThrow('other than the current one');
    const d = await step(sup, c.id, 'new_plan', { payer_id: newPlan, from: '2026-12-01', member_number: 'X1', move_case: true }); expect(d.record.status).toBe('resolved'); expect(await read('coverage', p.coverage)).toMatchObject({ end_date: '2026-11-30' }); expect(await read('coverage', d.record.new_coverage_id)).toMatchObject({ payer_id: newPlan, effective_date: '2026-12-01', last_verified_on: null });
    expect((await read('episode', episode.id)).payer_id).toBe(newPlan); expect((await read('service_line', before.id)).payer_id).toBe(plan); expect(await read('service_line', after.id)).toMatchObject({ payer_id: newPlan, status: 'held' }); expect((await db.query(`select 1 from o_authorization where agency_id = $1 and member_id = $2`, [admin.agency.id, p.member])).length).toBe(0);
    expect((await db.query<{ subject: string }>(`select subject from o_task where agency_id = $1 and source_key = $2`, [admin.agency.id, `coverage_change:${c.id}:authorization`]))[0]!.subject).toBe('Ask ZZTEST Other Plan for the ECM authorization'); expect((await db.query(`select 1 from o_transition_event where agency_id = $1 and member_id = $2 and type = 'plan_change'`, [admin.agency.id, p.member])).length).toBe(1);
  });

  it('takes the member’s word as a question, and an active answer settles it', async () => {
    const p = await person({ aid_code: 'M1' }); const { runAction } = await import('../../src/platform/actions.js'); await runAction(cm, 'report_coverage_change', { coverage_id: p.coverage, said: 'I got a letter about a new plan' }); const c = await change(p.member); expect(c).toMatchObject({ kinds: ['member_reported'], status: 'open' });
    await service.runCheck(admin, { memberId: p.member }); expect(await read('coverage_change', c.id)).toMatchObject({ status: 'resolved', outcome: 'verified' });
  });

  it('asks a person when the state and the plan disagree', async () => {
    const p = await person(); await byHand(cm, p, 'active'); const s = await make('coverage', { member_id: p.member, payer_id: state, member_number_text: p.cin, effective_date: '2026-01-01', rank: 2, status: 'active' }); await byHand(cm, { member: p.member, coverage: s.id }, 'active', { managedCarePlan: 'ZZTEST OTHER PLAN' });
    const c = await change(p.member); expect(c.kinds).toEqual(['conflict']); expect(await read('coverage', s.id)).toMatchObject({ state_verified_on: '2026-12-20', plan_verified_on: null }); expect(await reviews.doubtOn(admin, p.member, state, '2026-12-21')).toBeTruthy(); expect((await step(cm, c.id, 'resolve', { outcome: 'payer_error', note: 'The state had not caught up' })).record.outcome).toBe('payer_error'); expect(await reviews.doubtOn(admin, p.member, state, '2026-12-21')).toBeNull();
  });

  it('tells a supervisor about an item left open too long, once', async () => {
    const p = await person(); await byHand(cm, p, 'active'); await byHand(cm, p, 'inactive'); const c = await change(p.member); clock.setClockOffset(new Date('2026-12-24T18:00:00Z').getTime() - Date.now()); await reviews.escalateChanges(); await reviews.escalateChanges(); clock.setClockOffset(new Date('2026-12-20T18:00:00Z').getTime() - Date.now());
    expect((await db.query(`select 1 from notification where agency_id = $1 and user_id = $2 and link = $3 and title like '%still open'`, [admin.agency.id, sup.user.id, `/eligibility/changes/${c.id}`])).length).toBe(1);
  });
});
