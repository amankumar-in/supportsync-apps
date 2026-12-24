// Codes outside their dates, hidden codes, diagnosis pointers of a template, and entries dated in a closed month. Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('what an agency chooses in billing', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let admin: Ctx; let member: any;
  const act = async (name: string, input: unknown = {}) => (await (await import('../../src/platform/actions.js')).runAction(admin, name, input)) as any;
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js');
    await Promise.all([import('../../src/modules/billing/charge-templates.js'), import('../../src/modules/billing/code-dates.js'), import('../../src/modules/billing/month-end.js'), import('../../src/modules/billing/posting.js'), import('../../src/modules/billing/payer-credit.js')]);
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-choice-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Choice Agency', slug, timezone: 'America/Los_Angeles' }); const [a] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [agency.id]);
    const person = async (name: string, key: string): Promise<Ctx> => { const email = `${name.split(' ')[0]!.toLowerCase()}@${slug}.test`; const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles[key]!, name, email, password: 'violet-Harbor-lamp-1!' }); const [role] = await db.query<{ permissions: string[] }>(`select permissions from role where id = $1`, [agency.roles[key]]); const permissions = new Set([...role!.permissions, 'service_line.view', 'service_line.create', 'setup.agency']); return { user: { id, name, email }, agency: a!, membership: { id, role_id: agency.roles[key]!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles[key]!, key, name: key, record_access: 'all' }, permissions, can: (p) => permissions.has(p), ip: 'test', userAgent: 'test' }; };
    admin = await person('Avery Quill', 'agency_admin');
    member = await engine.createRecord(admin, 'member', { first_name: 'ZZTEST', last_name: 'Choice', date_of_birth: '1980-01-01' }, { system: true });
    await engine.createRecord(admin, 'service_code', { code: 'H0004', name: 'ZZTEST Counseling', status: 'active', effective_from: '2026-01-01', effective_to: '2026-06-30' }, { system: true });
    await engine.createRecord(admin, 'service_code', { code: 'T1016', name: 'ZZTEST Case management', status: 'active' }, { system: true });
  }, 120_000);
  afterAll(async () => { await db?.pool.end().catch(() => undefined); });

  it('refuses a code outside its dates and takes it inside them', async () => {
    const { createCharge } = await import('../../src/modules/billing/lines.js'); const charge = (date: string, over = {}) => createCharge(admin, { member_id: member.id, service_date: date, service_code: 'H0004', units: 1, ...over } as any);
    await expect(charge('2026-07-02')).rejects.toThrow('H0004 ended on Jun 30, 2026'); await expect(charge('2025-12-30')).rejects.toThrow('H0004 starts on Jan 1, 2026'); expect((await charge('2026-06-30')).service_code).toBe('H0004');
    await expect(charge('2026-06-30', { diagnoses: ['ZZ9'] })).rejects.toThrow('ZZ9 is not an ICD-10-CM code');
  });
  it('points each service of a template to its own diagnoses, and saves nothing when one is missing', async () => {
    const t = (await act('save_charge_template', { name: 'Two services', lines: [{ service_code: 'T1016', units: 1, pointers: [2] }, { service_code: 'H0004', units: 1, pointers: [2, 1] }] })).template;
    const add = (diagnoses: string[]) => act('add_template_charges', { template_id: t.id, member_id: member.id, service_date: '2026-06-01', diagnoses });
    await expect(add(['F32.1'])).rejects.toThrow('T1016 points to diagnosis B'); expect((await db.query<any>(`select 1 from o_service_line where member_id = $1 and service_date = '2026-06-01'`, [member.id])).length).toBe(0);
    await add(['F32.1', 'Z59.01']); const rows = await db.query<any>(`select service_code, diagnosis_1, diagnosis_2 from o_service_line where member_id = $1 and service_date = '2026-06-01' order by service_code`, [member.id]);
    expect(rows).toEqual([{ service_code: 'H0004', diagnosis_1: 'Z59.01', diagnosis_2: 'F32.1' }, { service_code: 'T1016', diagnosis_1: 'Z59.01', diagnosis_2: null }]);
  });
  it('leaves a hidden code out of the lists and keeps it valid', async () => {
    const { searchCodes } = await import('../../src/modules/billing/code-sets.js'); const { markHidden } = await import('../../src/platform/hidden-options.js'); await act('hide_code', { set: 'place_of_service', code: '04', hidden: true });
    expect((await searchCodes(admin, 'place_of_service', '04')).codes.some((c) => c.code === '04')).toBe(false); expect((await searchCodes(admin, 'place_of_service', undefined, null, 'hidden')).codes.map((c) => c.code)).toEqual(['04']);
    const list = (await markHidden(admin.agency.id, await engine.agencyPicklists(admin.agency.id))).find((l) => l.key === 'place_of_service')!; expect(list.options.find((o) => o.value === '04')).toMatchObject({ hidden: true }); expect(list.options.find((o) => o.value === '04')!.active).not.toBe(false);
    await act('hide_code', { set: 'place_of_service', code: '04', hidden: false }); expect((await searchCodes(admin, 'place_of_service', '04')).codes.some((c) => c.code === '04')).toBe(true);
  });
  it('refuses an entry in a closed month, or moves it to the open one', async () => {
    const { assertPeriodOpen } = await import('../../src/modules/billing/posting.js'); await engine.createRecord(admin, 'billing_period', { period: '2026-10', status: 'closed', [Symbol.for('supportsync.system_write')]: true }, { system: true });
    expect(await assertPeriodOpen(admin, '2026-11-05')).toBe('2026-11-05'); await expect(assertPeriodOpen(admin, '2026-10-05')).rejects.toThrow();
    await act('save_financial_year', { first_month: 7, late_entries: 'move' }); expect(await assertPeriodOpen(admin, '2026-10-05')).toBe('2026-11-01'); expect(await assertPeriodOpen(admin, '2026-03-05')).toBe('2026-11-01');
    const months = await act('list_billing_months'); expect(months.months.find((m: any) => m.period === '2026-10')).toMatchObject({ year: '2026-27', number: 4 });
    const payer = await engine.createRecord(admin, 'payer', { name: 'ZZTEST Plan', type: 'medi_cal_mcp', street: '1 Test Way', city: 'Santa Barbara', state: 'CA', zip: '93101' }, { system: true }); expect(payer.claims_address).toBe('1 Test Way, Santa Barbara, CA 93101');
    await act('hold_payer_money', { payer_id: payer.id, amount: 25, received_on: '2026-10-09', kind: 'advance', comment: 'ZZTEST advance' }); const [credit] = await db.query<any>(`select to_char(received_on, 'YYYY-MM-DD') as on from payer_credit where agency_id = $1`, [admin.agency.id]); expect(credit.on).toBe('2026-10-09');
    const [entry] = await db.query<any>(`select to_char(posted_on, 'YYYY-MM-DD') as on, amount::float as amount from o_billing_transaction where agency_id = $1 and payer_id = $2`, [admin.agency.id, payer.id]); expect(entry).toEqual({ on: '2026-11-01', amount: 25 });
  });
});
