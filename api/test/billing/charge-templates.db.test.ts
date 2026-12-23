// Charge templates, favorite codes and folders limited to people. Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('charge templates and favorites', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let admin: Ctx; let cm: Ctx; let other: Ctx;
  const act = async (ctx: Ctx, name: string, input: unknown = {}) => (await (await import('../../src/platform/actions.js')).runAction(ctx, name, input)) as any;
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); await import('../../src/modules/billing/charge-templates.js'); await import('../../src/modules/documents/tables.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-tpl-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Template Agency', slug, timezone: 'America/Los_Angeles' }); const [a] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [agency.id]);
    const person = async (name: string, key: string): Promise<Ctx> => { const email = `${name.split(' ')[0]!.toLowerCase()}@${slug}.test`; const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles[key]!, name, email, password: 'violet-Harbor-lamp-1!' }); const [role] = await db.query<{ permissions: string[] }>(`select permissions from role where id = $1`, [agency.roles[key]]); const permissions = new Set([...role!.permissions, 'service_line.view', 'service_line.create']); return { user: { id, name, email }, agency: a!, membership: { id, role_id: agency.roles[key]!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles[key]!, key, name: key, record_access: 'all' }, permissions, can: (p) => permissions.has(p), ip: 'test', userAgent: 'test' }; };
    admin = await person('Avery Quill', 'agency_admin'); cm = await person('Ana Ortiz', 'care_manager'); other = await person('Ben Cho', 'care_manager');
  }, 120_000);
  afterAll(async () => { await db?.pool.end().catch(() => undefined); });

  it('keeps personal templates personal, guards shared ones and adds every service at once', async () => {
    const lines = [{ service_code: 'g9012', modifiers: ['u2'], units: 2 }, { service_code: 'H0004', units: 1, place_of_service: '11' }];
    await expect(act(cm, 'save_charge_template', { name: 'x', lines })).rejects.toThrow('H0004 is not in the code library'); await engine.createRecord(admin, 'service_code', { code: 'H0004', name: 'ZZTEST Counseling', status: 'active' }, { system: true });
    const own = (await act(cm, 'save_charge_template', { name: 'Home visit', lines })).template; expect(own.lines[0]).toMatchObject({ service_code: 'G9012', modifiers: ['U2'] }); expect((await act(other, 'list_charge_templates')).templates).toHaveLength(0); await expect(act(other, 'delete_charge_template', { template_id: own.id })).rejects.toThrow('not found');
    await expect(act(cm, 'save_charge_template', { name: 'x', lines, shared: true })).rejects.toThrow('all staff'); const shared = (await act(admin, 'save_charge_template', { name: 'Intake', lines, shared: true })).template; expect((await act(other, 'list_charge_templates')).templates.map((t: any) => t.name)).toEqual(['Intake']); await expect(act(cm, 'delete_charge_template', { template_id: shared.id })).rejects.toThrow('all staff');
    const member = await engine.createRecord(admin, 'member', { first_name: 'ZZTEST', last_name: 'Tpl', date_of_birth: '1980-01-01' }, { system: true }); const made = await act(admin, 'add_template_charges', { template_id: shared.id, member_id: member.id, service_date: '2026-12-01', diagnoses: ['Z59.01'] }); expect(made.charges.map((c: any) => c.service_code)).toEqual(['G9012', 'H0004']);
    const rows = await db.query<any>(`select service_code, units::float as units, modifier_1, diagnosis_1, place_of_service from o_service_line where member_id = $1 order by service_code`, [member.id]); expect(rows[0]).toMatchObject({ units: 2, modifier_1: 'U2', diagnosis_1: 'Z59.01' }); expect(rows[1].place_of_service).toBe('11');
    await db.query(`update o_service_code set deleted_at = now() where agency_id = $1 and code = 'H0004'`, [admin.agency.id]); await expect(act(admin, 'add_template_charges', { template_id: shared.id, member_id: member.id, service_date: '2026-12-02' })).rejects.toThrow('H0004'); expect(await db.query(`select 1 from o_service_line where member_id = $1 and service_date = '2026-12-02'`, [member.id])).toHaveLength(0); await db.query(`update o_service_code set deleted_at = null where agency_id = $1 and code = 'H0004'`, [admin.agency.id]);
    await act(admin, 'save_charge_template', { template_id: shared.id, name: 'Intake', lines, shared: true, active: false }); expect((await act(other, 'list_charge_templates')).templates).toHaveLength(0); await expect(act(admin, 'add_template_charges', { template_id: shared.id, member_id: member.id, service_date: '2026-12-01' })).rejects.toMatchObject({ fields: [{ path: 'template_id' }] });
  });
  it('keeps favorites per person and for the agency, once each', async () => {
    for (let i = 0; i < 2; i++) await act(cm, 'set_favorite_code', { kind: 'service', code: 'g9012', modifiers: 'u2', on: true }); await act(admin, 'set_favorite_code', { kind: 'diagnosis', code: 'Z59.01', on: true, shared: true }); expect((await act(cm, 'list_favorite_codes')).codes.map((c: any) => [c.code, c.shared])).toEqual([['G9012', false], ['Z59.01', true]]); expect((await act(other, 'list_favorite_codes')).codes).toHaveLength(1);
    await act(cm, 'set_favorite_code', { kind: 'service', code: 'G9012', modifiers: 'U2', on: false }); expect((await act(cm, 'list_favorite_codes')).codes).toHaveLength(1); await expect(act(cm, 'set_favorite_code', { kind: 'diagnosis', code: 'Z59.01', on: false, shared: true })).rejects.toThrow('all staff');
  });
  it('opens a folder to its roles and its named people only', async () => {
    const { allFolders, blockedFolderIds } = await import('../../src/modules/documents/files.js'); const f = await engine.createRecord(admin, 'document_folder', { name: 'ZZTEST Private', restricted: true }, { system: true }); await (await import('../../src/modules/documents/sharing.js')).setGrant(admin, { type: 'folder', id: f.id }, { type: 'user', id: cm.user.id }, 'viewer'); const inner = await engine.createRecord(admin, 'document_folder', { name: 'ZZTEST Inner', parent_id: f.id }); const open = await engine.createRecord(admin, 'document_folder', { name: 'ZZTEST Open' });
    const blocked = async (ctx: Ctx) => { const b = blockedFolderIds(ctx, await allFolders(ctx.agency.id)); return [b.has(f.id), b.has(inner.id), b.has(open.id)]; }; expect(await blocked(cm)).toEqual([false, false, false]); expect(await blocked(other)).toEqual([true, true, false]); expect(await blocked(admin)).toEqual([false, false, false]);
  });
});
