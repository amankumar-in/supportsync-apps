// A protected address never goes into a plan's file by itself, and a file goes over the connection made for its kind.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import type { RecordRow } from '../../src/platform/types.js';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('protected contact details and connections', () => {
  let engine: typeof import('../../src/platform/engine.js'); let db: typeof import('../../src/db/client.js'); let outbound: typeof import('../../src/modules/exchange/outbound.js'); let ctx: Ctx; let payer: RecordRow; let member: RecordRow; let fileId = '';
  const make = (object: string, data: Record<string, unknown>) => engine.createRecord(ctx, object, data, { system: true });
  const row = async () => (await db.query<Record<string, any>>(`select * from exchange_file_row where file_id = $1`, [fileId]))[0]!;
  const guarded = async () => (await row()).problems.filter((p: { code: string }) => p.code === 'protected_contact').length;
  const ADDRESS = 'ECM_RTF.T5.02';
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', UPLOAD_DIR: mkdtempSync(path.join(tmpdir(), 'zztest-guard-')) });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); outbound = await import('../../src/modules/exchange/outbound.js'); const profiles = await import('../../src/modules/exchange/profiles.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables(); const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-guard-${Date.now()}`;
    const agency = await createAgency({ name: 'ZZTEST Guard', slug, npi: '1234567893' }); const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.agency_admin!, name: 'Avery Admin', email: `a@${slug}.test`, password: 'violet-Harbor-lamp-1!' }); const [a] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [agency.id]);
    ctx = { agency: a!, user: { id, name: 'Avery Admin', email: `a@${slug}.test` }, membership: { id: '', role_id: agency.roles.agency_admin!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles.agency_admin!, key: 'agency_admin', name: 'Agency Admin', record_access: 'all' as const }, permissions: new Set<string>(), can: () => true, ip: 'test', userAgent: 'test' };
    payer = await make('payer', { name: 'ZZTEST Plan', short_name: 'ZZ', type: 'medi_cal_mcp', status: 'active' }); const program = await make('program', { name: 'ECM', code: 'ECM', type: 'ecm', status: 'active' }); await profiles.ensureDefaults(ctx); if (!(await profiles.profileForPayer(ctx, payer.id))) await profiles.createProfile(ctx, { name: 'ZZ', payerId: payer.id });
    member = await make('member', { first_name: 'ZZTEST', last_name: 'Guarded', cin: '90000009A', date_of_birth: '1980-01-01', street: '1 Old Way', city: 'Lompoc', zip: '93436', confidential_address: true }); await make('episode', { member_id: member.id, program_id: program.id, payer_id: payer.id, stage: 'outreach', assigned_on: '2026-01-02' });
    member = await engine.updateRecord(ctx, 'member', member.id, { street: '2 Secret Way' }, { system: true });
  }, 120_000);
  afterAll(async () => { await db?.pool.end(); });
  const month = async () => (await db.query<{ a: string; b: string }>(`select to_char(date_trunc('month', at at time zone 'America/Los_Angeles'), 'YYYY-MM-DD') as a, to_char(date_trunc('month', at at time zone 'America/Los_Angeles') + interval '1 month - 1 day', 'YYYY-MM-DD') as b from audit_log where object = 'member' and record_id = $1 and action = 'update' order by at desc limit 1`, [member.id]))[0]!;

  it('keeps a changed confidential address out and asks a person', async () => {
    const m = await month(); fileId = (await outbound.startOutbound(ctx, { kind: 'ECM_RTF', payerId: payer.id, periodStart: m.a, periodEnd: m.b })).id; const r = await row();
    expect(JSON.stringify(r)).not.toContain('Secret Way'); expect(r.values[ADDRESS]).toBe('0'); expect(await guarded()).toBe(1);
  });
  it('records the decision with its reason, and asks again when the address changes', async () => {
    const { decideProtectedContact, refreshOutbound, changesSinceBuilt } = outbound; const file = () => engine.getRecord(ctx, 'exchange_file', fileId, { system: true });
    await expect(decideProtectedContact(ctx, (await row()).id, { share: false, reason: ' ' })).rejects.toThrow(/Reason/);
    await decideProtectedContact(ctx, (await row()).id, { share: false, reason: 'ZZTEST: member asked us not to' }); expect(await guarded()).toBe(0); expect(JSON.stringify(await row())).not.toContain('Secret Way');
    await decideProtectedContact(ctx, (await row()).id, { share: true, reason: 'ZZTEST: member agreed' }); expect((await row()).overrides[ADDRESS].value).toBe('1'); expect(JSON.stringify((await row()).overrides)).toContain('2 Secret Way');
    await refreshOutbound(ctx, fileId); expect(await guarded()).toBe(0);
    await engine.updateRecord(ctx, 'member', member.id, { street: '3 Newer Way' }, { system: true }); expect((await changesSinceBuilt(ctx, await file())).changed).toHaveLength(1);
    await refreshOutbound(ctx, fileId); expect(await guarded()).toBe(1); expect(JSON.stringify(await row())).not.toMatch(/Secret Way|Newer Way/);
  });
  it('picks the connection that lists the file, never the oldest of several', async () => {
    const { connectionFor } = await import('../../src/modules/exchange/sftp.js'); const add = (name: string, transactions: string[]) => make('exchange_connection', { name, payer_id: payer.id, status: 'active', transactions, host: 'zztest.invalid', username: 'zz', secret_name: 'EXCHANGE_SFTP_ZZTEST' });
    await add('ZZTEST claims', ['837p', '835']); expect(await connectionFor(ctx, payer.id, 'rtf')).toBeNull(); const files = await add('ZZTEST member files', ['mif', 'rtf']);
    expect((await connectionFor(ctx, payer.id, 'rtf'))!.id).toBe(files.id); expect((await connectionFor(ctx, payer.id, '837p'))!.name).toBe('ZZTEST claims');
  });
});
