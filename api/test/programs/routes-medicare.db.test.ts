// Behavioral health by route, dyadic services apart from family therapy, Medicare care management, and plans and programs added without a release. Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('routes, family work and Medicare', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let app: import('fastify').FastifyInstance; let ctx: any; const id: Record<string, string> = {}; const on = '2026-11-10';
  const make = async (object: string, data: Record<string, unknown>): Promise<any> => engine.createRecord(ctx, object, data, { system: true, skipHooks: true, incomplete: true } as any);
  const limits = async (program: string, line: Record<string, unknown>): Promise<Array<{ code: string; message: string }>> => { const row = await make('service_line', { program_id: id[program], payer_id: id.plan, service_date: on, units: 1, charge: 50, status: 'ready', ...line }); return (await (await import('../../src/modules/programs/limits.js')).programLimits(ctx, row, program)) ?? []; };
  const codes = async (program: string, line: Record<string, unknown>) => (await limits(program, line)).map((l) => l.code);

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); await (await import('../../src/db/migrate.js')).runMigrations(); app = await (await import('../../src/app.js')).buildApp(); await app.ready(); engine = await import('../../src/platform/engine.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const { ctxForUser } = await import('../../src/modules/reports/store.js'); const slug = `zztest-routes-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Routes', slug, timezone: 'America/Los_Angeles' } as any);
    ctx = await ctxForUser(agency.id, await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.agency_admin!, name: 'Ada ZZTEST', email: `ada@${slug}.test`, password: 'violet-Harbor-lamp-1!' }));
    for (const type of ['bh', 'medicare']) id[type] = (await make('program', { name: `ZZTEST ${type}`, type })).id; id.plan = (await make('payer', { name: 'ZZTEST Plan', type: 'medi_cal_mcp' })).id; id.partB = (await make('payer', { name: 'ZZTEST Part B', type: 'medicare_b' })).id;
    id.contract = (await make('payer_contract', { name: 'ZZTEST contract', payer_id: id.plan, effective_from: '2026-01-01', status: 'active' })).id; await make('program_service', { service: 'bh_plan', payer_id: id.plan, mode: 'direct', contract_id: id.contract, effective_from: '2026-01-01' });
    id.child = (await make('member', { first_name: 'ZZTEST', last_name: 'Child', date_of_birth: '2020-01-01' })).id; id.adult = (await make('member', { first_name: 'ZZTEST', last_name: 'Adult', date_of_birth: '1950-01-01' })).id;
  }, 180_000);
  afterAll(async () => { await app?.close(); await db?.pool.end(); });

  it('keeps the contract and the codes of a behavioral health route to that route', async () => {
    const [plan, county, none] = [await make('episode', { member_id: id.child, program_id: id.bh, payer_id: id.plan, stage: 'enrolled', service_key: 'bh_plan' }), await make('episode', { member_id: id.child, program_id: id.bh, payer_id: id.plan, stage: 'enrolled', service_key: 'bh_county' }), await make('episode', { member_id: id.child, program_id: id.bh, payer_id: id.plan, stage: 'enrolled' })];
    await make('service_code', { code: 'H0004', name: 'ZZTEST county counseling', service_key: 'bh_county', status: 'active' }); const line = (e: any, code: string) => ({ member_id: id.child, episode_id: e.id, service_code: code });
    expect(await codes('bh', line(plan, '90834'))).toEqual([]); expect(await codes('bh', line(county, '90834'))).toContain('service_contract'); expect(await codes('bh', line(none, '90834'))).toContain('service_contract');
    expect(await codes('bh', line(plan, 'H0004'))).toContain('code_service'); expect(await codes('bh', line(county, 'H0004'))).not.toContain('code_service');
  });
  it('never bills family therapy as a dyadic service, or the other way round', async () => {
    const e = await make('episode', { member_id: id.child, program_id: id.bh, payer_id: id.plan, stage: 'enrolled', service_key: 'bh_plan' }); await make('service_code', { code: 'H1011', name: 'ZZTEST dyadic visit', family_work: 'dyadic', status: 'active' });
    const note = (type: string) => make('note', { member_id: id.child, episode_id: e.id, program_id: id.bh, type, status: 'signed', service_date: on }); const [d, f, v] = [await note('dyadic'), await note('family_therapy'), await note('home_visit')]; const line = (n: any, code: string) => codes('bh', { member_id: id.child, episode_id: e.id, note_id: n.id, service_code: code });
    expect(await line(d, 'H1011')).toEqual([]); expect(await line(f, '90847')).toEqual([]); expect(await line(d, '90847')).toEqual(['family_work']); expect(await line(f, 'H1011')).toEqual(['family_work']); expect(await line(v, 'H1011')).toEqual(['family_work']); expect(await line(d, '90834')).toEqual(['family_work']); expect(await line(v, '90834')).toEqual([]);
  });
  it('signs a dyadic note only for a member under 21, with the people present', async () => {
    const { ruleProblems } = await import('../../src/modules/clinical/note-rules.js'); const said = async (note: any) => (await ruleProblems(ctx, { status: 'draft', encounter_status: 'completed', service_date: on, author_id: ctx.user.id, start_time: '09:00', end_time: '10:00', ...note })).map((p) => p.message).join(' ');
    expect(await said({ type: 'dyadic', member_id: id.child })).toMatch(/People present is required/); expect(await said({ type: 'dyadic', member_id: id.child, participants: 'Mother' })).not.toMatch(/under 21|People present/); expect(await said({ type: 'dyadic', member_id: id.adult, participants: 'Son' })).toMatch(/under 21/); expect(await said({ type: 'family_therapy', member_id: id.adult, participants: 'Son' })).not.toMatch(/under 21/);
  });
  it('holds Medicare care management until the agreement, the initiating visit and the time are there, once a month', async () => {
    const e = await make('episode', { member_id: id.adult, program_id: id.medicare, payer_id: id.partB, stage: 'enrolled', enrolled_on: '2026-11-01' }); const line = (code: string) => codes('medicare', { member_id: id.adult, episode_id: e.id, payer_id: id.partB, service_code: code, status: 'non_billable' });
    expect(await line('99490')).toEqual(['medicare_agreement', 'medicare_visit', 'medicare_minutes']); const set = (v: any) => engine.updateRecord(ctx, 'episode', e.id, v, { system: true, skipHooks: true, incomplete: true } as any);
    await set({ engagement_status: 'accepted', initiating_visit_on: '2025-10-01' }); expect(await line('99490')).toEqual(['medicare_visit', 'medicare_minutes']); await set({ initiating_visit_on: '2026-10-20' }); for (const n of [12, 8]) await make('note', { member_id: id.adult, episode_id: e.id, program_id: id.medicare, type: 'phone_contact', status: 'signed', service_date: on, duration_minutes: n });
    expect(await line('99490')).toEqual([]); await make('service_line', { member_id: id.adult, episode_id: e.id, program_id: id.medicare, payer_id: id.partB, service_date: on, service_code: '99490', units: 1, status: 'ready' }); expect(await line('99491')).toEqual(['medicare_month']); expect(await line('99439')).toEqual([]);
  });
  it('takes a new plan and a new program into every list, with nothing assumed', async () => {
    const { PLANS, PROGRAMS } = await import('../../src/modules/platform-console/registry.js'); const { loadAdded } = await import('../../src/modules/platform-console/registry-added.js'); const { setSetting, getSetting } = await import('../../src/modules/platform-console/readiness/cells.js'); const { rulesForType, startOf } = await import('../../src/modules/programs/rule-catalog.js'); const { picklistOptions } = await import('../../src/platform/engine.js');
    const before = await getSetting('added_registry', { plans: [], programs: [] }); await setSetting('added_registry', { plans: [{ id: 'P98', name: 'ZZTEST Added Health', shortName: 'ZZTEST Added' }], programs: [{ key: 'ZZTEST_PACE', name: 'ZZTEST Pace', recordType: 'zztest_pace' }] }, null); await loadAdded(); await loadAdded();
    expect(PLANS.filter((p) => p.id === 'P98')).toEqual([{ id: 'P98', name: 'ZZTEST Added Health', shortName: 'ZZTEST Added', formsCollected: false }]); expect(PROGRAMS.filter((p) => p.key === 'ZZTEST_PACE')).toHaveLength(1);
    expect((await picklistOptions(ctx.agency.id, 'program_type')).some((o) => o.value === 'zztest_pace')).toBe(true); const rules = rulesForType('zztest_pace'); expect(rules.length).toBeGreaterThan(5); expect(rules.every((r) => startOf(r, 'zztest_pace').value === null)).toBe(true);
    const p = await engine.createRecord(ctx, 'program', { name: 'ZZTEST Pace', type: 'zztest_pace' }, { system: true, incomplete: true }); expect(p.type).toBe('zztest_pace'); await setSetting('added_registry', before, null);
    for (const [method, path] of [['POST', '/api/console/readiness/plans'], ['GET', '/api/console/readiness/added']] as const) expect((await app.inject({ method, url: path, ...(method === 'POST' ? { payload: { name: 'x', shortName: 'x' } } : {}) })).statusCode).toBeGreaterThanOrEqual(401);
  });
});
