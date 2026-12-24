// Ready-made programs, rules taken over from another plan without its values, the one form of a plan that fits, and one referral for each service. Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe('a workflow for another plan', () => {
  it('keeps the steps and the law, and drops what the first plan said', async () => {
    const { forAnotherPlan, NOT_RESEARCHED } = await import('../../src/modules/workflow/plan-copy.js'); const src = { labels: ['PLAN'], confirmed: true, citations: [{ label: 'PLAN' }], sources: ['x'] };
    const body: any = { clocks: [{ key: 'a', name: 'Answer of Gold Plan', label: 'PLAN', amount: 5, unit: 'day', text: 'Gold Plan manual', confirmed: true }, { key: 'b', name: 'State', label: 'LAW', amount: 10, unit: 'day', text: 'Law', confirmed: true }], steps: [{ key: 's', name: 'Send to Gold Plan', description: 'Fax 805', source: src, guidance: 'x', deadline: { label: 'PLAN', amount: 3 } }], edges: [] };
    const next: any = forAnotherPlan(body, ['Gold Plan']); expect(next.steps).toHaveLength(1); expect(JSON.stringify(next)).not.toMatch(/Gold Plan|805/);
    expect(next.clocks[0]).toMatchObject({ amount: null, text: NOT_RESEARCHED, confirmed: false }); expect(next.clocks[1]).toMatchObject({ amount: 10, confirmed: false }); expect(next.steps[0].deadline).toBeUndefined();
  });
});
describe('the form of a plan that fits', () => {
  const form = (id: string, more: any = {}) => ({ id, title: id, kind: 'referral', language: 'English', controls: [], needsAuth: false, ...more }); let choice: typeof import('../../src/modules/planforms/choice.js');
  const subject = (forms: any[], more: any = {}): any => { const set = { key: 'p', plan: 'ZZTEST Plan', planId: 'P02', program: 'ecm', forms }; return { member: { id: 'm' }, referral: { id: 'r' }, episode: null, payer: { id: 'p', name: 'ZZTEST Plan', type: 'medi_cal_mcp' }, set, sets: [set], program: 'ecm', age: 30, county: null, service: null, ...more }; };
  beforeAll(async () => { Object.assign(process.env, { DATABASE_URL: url ?? 'postgres://x@127.0.0.1/x', NODE_ENV: 'test', DISABLE_JOBS: 'true', BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789' }); await import('../../src/objects/index.js'); choice = await import('../../src/modules/planforms/choice.js'); }, 60_000);
  it('chooses by age, referrer and county, and by nothing that is not recorded', () => {
    const state = (forms: any[], more?: any) => choice.choicesOf(subject(forms, more), ['referral'])[0]!; const age = [form('A', { age: [21, 200] }), form('C', { age: [0, 20] })];
    expect(state(age)).toMatchObject({ state: 'one', forms: ['A'] }); expect(state(age, { age: null })).toMatchObject({ state: 'none', forms: [] }); expect(state(age, { age: null }).why).toMatch(/date of birth/);
    const by = [form('IN', { when: { referrer: 'contracted' } }), form('OUT', { when: { referrer: 'other' } })]; expect(state(by).state).toBe('none'); expect(state(by, { referral: { id: 'r', referrer_contracted: 'unsure' } }).state).toBe('none'); expect(state(by, { referral: { id: 'r', referrer_contracted: 'no' } })).toMatchObject({ state: 'one', forms: ['OUT'] });
    const la = [form('LA', { when: { counties: ['los_angeles'] } }), form('REST')]; expect(state(la, { county: 'los_angeles' })).toMatchObject({ state: 'several', forms: ['LA', 'REST'] }); expect(state(la, { county: 'orange' })).toMatchObject({ state: 'one', forms: ['REST'] }); expect(state(la).forms).toEqual(['REST']);
    expect(state([form('X-EN'), form('X-ES', { language: 'Spanish' })])).toMatchObject({ state: 'one', forms: ['X-EN', 'X-ES'] });
  });
});
describe.skipIf(!url)('starter programs and services', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let ctx: any; let act: (name: string, input: unknown) => Promise<any>; const id: Record<string, string> = {};
  const make = async (object: string, data: Record<string, unknown>): Promise<any> => engine.createRecord(ctx, object, data, { system: true, incomplete: true });
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); await (await import('../../src/db/migrate.js')).runMigrations(); await (await (await import('../../src/app.js')).buildApp()).close(); engine = await import('../../src/platform/engine.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const { ctxForUser } = await import('../../src/modules/reports/store.js'); const slug = `zztest-starter-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Starter', slug, timezone: 'America/Los_Angeles' } as any);
    ctx = await ctxForUser(agency.id, await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.agency_admin!, name: 'Ada ZZTEST', email: `ada@${slug}.test`, password: 'violet-Harbor-lamp-1!' }));
    const { runAction } = await import('../../src/platform/actions.js'); act = (name, input) => runAction(ctx, name, input);
  }, 180_000);
  afterAll(async () => { await db?.pool.end(); });

  it('adds every starter program once, with its words and tasks and no plan’s value', async () => {
    const list = (await act('list_starter_programs', {})).programs; expect(list).toHaveLength(14); for (const p of list) id[p.type] = (await act('add_starter_program', { type: p.type })).id;
    await expect(act('add_starter_program', { type: 'ecm' })).rejects.toThrow(/already exists/); expect(await db.query(`select 1 from o_program_rule where agency_id = $1 and value is not null`, [ctx.agency.id])).toHaveLength(0);
    expect((await db.query<any>(`select count(*)::int as n from o_task_template where agency_id = $1 and due_in_days is not null`, [ctx.agency.id]))[0].n).toBe(0);
  });
  it('copies a list of rules to another plan without a value', async () => {
    const [a, b] = [await make('payer', { name: 'ZZTEST One', type: 'medi_cal_mcp' }), await make('payer', { name: 'ZZTEST Two', type: 'medi_cal_mcp' })]; id.payer = a.id; const { rulesForType } = await import('../../src/modules/programs/rule-catalog.js'); const rule = rulesForType('ecm').find((r: any) => r.kind === 'number' || r.type === 'number') ?? rulesForType('ecm')[0]!;
    await make('program_rule', { program_id: id.ecm, payer_id: a.id, rule_key: rule.key, value: '7', status: 'confirmed', source_document: 'ZZTEST manual', effective_from: '2026-01-01' });
    expect((await act('copy_rule_list', { program_id: id.ecm, from_payer_id: a.id, to_payer_id: b.id })).added).toBe(1); expect((await db.query<any>(`select value, status from o_program_rule where payer_id = $1`, [b.id]))).toEqual([{ value: null, status: 'not_confirmed' }]);
    await expect(act('copy_rule_list', { program_id: id.ecm, from_payer_id: a.id, to_payer_id: b.id })).rejects.toThrow(/already has every rule/);
  });
  it('makes one referral and one case for each service', async () => {
    const member = await make('member', { first_name: 'ZZTEST', last_name: 'Services' }); const org = await make('organization', { name: 'ZZTEST Clinic' });
    const r = await make('referral', { program_id: id.cs, payer_id: id.payer, member_id: member.id, service_key: 'meals', person_first_name: 'ZZTEST', person_last_name: 'Services', status: 'in_review', direction: 'in', received_at: new Date().toISOString(), referral_date: '2026-01-05', person_dob: '1980-01-01', person_cin: '91234567A', person_phone: '8055550123', person_language: 'english', referrer_name: 'ZZTEST Referrer', referrer_phone: '8055550100', referrer_relationship: 'Nurse', arrived_by: 'phone', referral_type: 'community', source_organization_id: org.id, populations: ['homeless_adult'], member_aware: 'yes', reason: 'ZZTEST' });
    await expect(act('add_service_referrals', { referral_id: r.id, services: ['meals'] })).rejects.toThrow(/already has a referral/); await expect(act('add_service_referrals', { referral_id: r.id, services: ['doula'] })).rejects.toThrow(/same program/);
    const more = (await act('add_service_referrals', { referral_id: r.id, services: ['respite', 'sobering'] })).referrals; expect(more).toHaveLength(2); expect((await act('list_request_services', { referral_id: more[0].id })).referrals.map((x: any) => x.id)).toContain(r.id);
    for (const x of [r, more[0]]) await engine.updateRecord(ctx, 'referral', x.id, { status: 'converted' }, { system: true, incomplete: true } as any);
    expect((await db.query<any>(`select service_key from o_episode where member_id = $1 order by 1`, [member.id])).map((e) => e.service_key)).toEqual(['meals', 'respite']);
    await expect(engine.createRecord(ctx, 'referral', { program_id: id.ecm, service_key: 'meals' }, { system: true, incomplete: true })).rejects.toThrow(/another program/);
  });
  it('asks a required field of one program only there', async () => {
    const add = (settings: any) => act('add_record_field', { object: 'episode', label: 'ZZTEST Bed', type: 'text', settings: { required: true, ...settings } });
    await expect(add({ visibleWhen: { field: 'program_id', in: ['nope'] } })).rejects.toThrow(/at least one answer/); await add({ visibleWhen: { field: 'program_id', in: [id.cs] } });
    const member = await make('member', { first_name: 'ZZTEST', last_name: 'Field' }); const open = (program: string) => engine.createRecord(ctx, 'episode', { member_id: member.id, program_id: program, stage: 'referral' }, { system: true });
    await expect(open(id.cs!)).rejects.toThrow(/ZZTEST Bed is required/); await expect(open(id.ccm!)).resolves.toBeTruthy();
  });
});
