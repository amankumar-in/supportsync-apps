// Setups of health plans for plan files, against a real database: versions, planned changes, confirmation with its document, the sample plan, and
// new editions and code lists loaded by an Operator. Every plan and value here is made up.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import type { RecordRow } from '../../src/platform/types.js';
import { mifRow } from './samples.js';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('setups for plan files', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let profiles: typeof import('../../src/modules/exchange/profiles.js'); let packaging: typeof import('../../src/modules/exchange/packaging.js');
  let inbound: typeof import('../../src/modules/exchange/inbound.js'); let layouts: typeof import('../../src/modules/exchange/layouts.js'); let schema: typeof import('../../src/modules/exchange/schema.js'); let clock: typeof import('../../src/lib/clock.js'); let ctx: Ctx; let payer: RecordRow; let setup: RecordRow;
  const make = (object: string, data: Record<string, unknown>) => engine.createRecord(ctx, object, data, { system: true });
  const receive = async (n: number, name = `ZZTEST ${n}.csv`) => (await inbound.receiveInbound(ctx, { kind: 'MIF', payerId: payer.id, fileName: name, data: (await packaging.writePlanFile(profiles.toProfile((await profiles.profileForPayer(ctx, payer.id))!), 'MIF', [mifRow(n)])).buffer, source: 'upload' })).file;

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', UPLOAD_DIR: mkdtempSync(path.join(tmpdir(), 'zztest-setups-')) });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); profiles = await import('../../src/modules/exchange/profiles.js'); packaging = await import('../../src/modules/exchange/packaging.js'); inbound = await import('../../src/modules/exchange/inbound.js'); layouts = await import('../../src/modules/exchange/layouts.js'); schema = await import('../../src/modules/exchange/schema.js'); clock = await import('../../src/lib/clock.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables(); const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-setups-${Date.now()}`;
    const agency = await createAgency({ name: 'ZZTEST Setups Agency', slug, npi: '1234567893' }); const admin = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.agency_admin!, name: 'Avery Admin', email: `admin@${slug}.test`, password: 'violet-Harbor-lamp-1!' }); const [row] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [agency.id]);
    ctx = { agency: row!, user: { id: admin, name: 'Avery Admin', email: `admin@${slug}.test` }, membership: { id: '', role_id: agency.roles.agency_admin!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles.agency_admin!, key: 'agency_admin', name: 'Agency Admin', record_access: 'all' }, permissions: new Set<string>(), can: () => true, ip: 'test', userAgent: 'test' } as unknown as Ctx;
    payer = await make('payer', { name: 'ZZTEST Plan', type: 'medi_cal_mcp', status: 'active' }); await db.query(`delete from exchange_layout_edition where edition like 'ZZTEST%'`); await db.query(`delete from exchange_value_list where source like 'ZZTEST%'`); await layouts.ensureLayouts(true);
  }, 120_000);
  afterAll(async () => { clock?.setClockOffset(0); if (db) { await db.query(`delete from exchange_layout_edition where edition like 'ZZTEST%'`); await db.query(`delete from exchange_value_list where source like 'ZZTEST%'`); await db.pool.end(); } });

  it('keeps every change as a version with its day, person and reason, and a file names the version it was read with', async () => {
    setup = await profiles.createProfile(ctx, { name: 'ZZTEST files', payerId: payer.id }); expect((await receive(1)).profile_version).toBe(1); const files = () => profiles.toProfile(setup).files;
    await expect(profiles.updateProfile(ctx, setup.id, { files: { MIF: { ...files().MIF, format: 'csv' } } })).rejects.toThrow(/Reason is required/);
    await expect(profiles.updateProfile(ctx, setup.id, { files: { MIF: { ...files().MIF, format: 'csv' } }, reason: 'x', effectiveOn: '2020-01-01' })).rejects.toThrow(/today or later/);
    setup = await profiles.updateProfile(ctx, setup.id, { files: { MIF: { ...files().MIF, format: 'csv' } }, reason: 'ZZTEST: the plan sends CSV' }); expect((await receive(2)).profile_version).toBe(2);
    const v = await profiles.versionsOf(ctx, setup.id); expect(v.map((x) => [x.version, x.reason, x.changed_by_name])).toEqual([[2, 'ZZTEST: the plan sends CSV', 'Avery Admin'], [1, 'Added as a copy of "DHCS statewide layout"', 'Avery Admin']]); expect([v[1]!.snapshot.files.MIF!.format, v[0]!.snapshot.files.MIF!.format]).toEqual(['xlsx', 'csv']);
    const same = await profiles.updateProfile(ctx, setup.id, { files: files() }); expect(same.version).toBe(2);
  });

  it('is confirmed only with the plan’s document, and a later change takes the confirmation back', async () => {
    await expect(profiles.confirmProfile(ctx, setup.id, { confirmationRef: 'ZZTEST email' })).rejects.toThrow(/Attach what the plan sent/);
    await expect(profiles.confirmProfile(ctx, setup.id, { confirmationRef: 'ZZTEST email', documentId: '00000000-0000-4000-8000-000000000000' })).rejects.toThrow(/not found/);
    setup = await profiles.confirmProfile(ctx, setup.id, { confirmationRef: 'ZZTEST email of the data team', cites: 'ZZTEST Data Guide, page 4' }); expect(setup).toMatchObject({ status: 'confirmed', version: 3, confirmation_cites: 'ZZTEST Data Guide, page 4' }); expect((await receive(3)).practice).toBe(false);
    setup = await profiles.updateProfile(ctx, setup.id, { name: 'ZZTEST renamed' }); expect(setup.status).toBe('confirmed');
    setup = await profiles.updateProfile(ctx, setup.id, { holidays: ['2026-12-25'], reason: 'ZZTEST: holidays of the plan' }); expect(setup).toMatchObject({ status: 'confirmed', holidays: ['2026-12-25'] });
    await expect(profiles.unconfirmProfile(ctx, setup.id, '')).rejects.toThrow(/Reason is required/);
  });

  it('a change planned for a later day waits, and counts from that day by itself', async () => {
    const files = profiles.toProfile(setup).files; const day = new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10); const before = Number(setup.version);
    await profiles.updateProfile(ctx, setup.id, { files: { MIF: { ...files.MIF, dateFormat: 'YYYYMMDD' } }, reason: 'ZZTEST: new dates', effectiveOn: day });
    expect(profiles.toProfile((await profiles.profileForPayer(ctx, payer.id))!).files.MIF!.dateFormat).toBe('MM/DD/YYYY'); expect((await profiles.versionsOf(ctx, setup.id))[0]).toMatchObject({ version: null, effective_on: day });
    await expect(profiles.updateProfile(ctx, setup.id, { files: { MIF: { ...files.MIF, dateFormat: 'YYYY-MM-DD' } }, reason: 'ZZTEST', effectiveOn: day })).rejects.toThrow(/planned already/);
    clock.setClockOffset(11 * 86_400_000); const later = (await profiles.profileForPayer(ctx, payer.id))!; clock.setClockOffset(0);
    expect(later).toMatchObject({ status: 'not_confirmed', version: before + 1 }); expect(profiles.toProfile(later).files.MIF!.dateFormat).toBe('YYYYMMDD'); expect((await profiles.versionsOf(ctx, setup.id))[0]).toMatchObject({ version: before + 1, effective_on: day, reason: 'ZZTEST: new dates' });
  });

  it('a demo can add the sample plan once; it cannot be confirmed, and an agency with real records is refused', async () => {
    const sample = await profiles.createProfile(ctx, { name: 'Sample plan', from: 'sample' }); expect(sample.status).toBe('fictional'); await expect(profiles.createProfile(ctx, { name: 'Sample plan', from: 'sample' })).rejects.toThrow(/already has/);
    await expect(profiles.confirmProfile(ctx, sample.id, { confirmationRef: 'ZZTEST', cites: 'ZZTEST' })).rejects.toThrow(/made up/);
    const real = { ...ctx, agency: { ...ctx.agency, settings: { ...((ctx.agency as { settings?: object }).settings ?? {}), platform: { kind: 'production', baaReference: 'ZZTEST' } } } } as Ctx;
    await expect(profiles.createProfile(real, { name: 'Sample plan', from: 'sample' })).rejects.toThrow(/for demos/); await expect(profiles.requireProfile(real, String(sample.payer_id))).rejects.toThrow(/for demos/);
  });

  it('checks gender, language and Medi-Cal ID against a list only after an Operator loaded it', async () => {
    const problems = async (n: number) => (await db.query<{ problems: Array<{ label: string; message: string }> }>(`select problems from exchange_file_row where file_id = $1`, [(await receive(n)).id])).flatMap((r) => r.problems).filter((p) => /Gender/.test(p.label ?? '')); expect(await problems(4)).toEqual([]);
    await expect(layouts.loadValueList({ key: 'gender', source: 'ZZTEST list', edition: '1', text: 'X' }, 'ZZTEST')).rejects.toThrow(/one code and its meaning/); await layouts.loadValueList({ key: 'gender', source: 'ZZTEST list', edition: '1', text: 'ZQ Made up\nZR Made up too' }, 'ZZTEST');
    expect(await problems(5)).toMatchObject([{ message: expect.stringContaining('ZZTEST list, 1') }]); await expect(layouts.loadValueList({ key: 'cin', source: 'ZZTEST', edition: '1', pattern: '\\d+' }, 'ZZTEST')).rejects.toThrow(/Start the form with/); await layouts.dropValueList('gender');
  });

  it('loads a new edition beside the old one: compared first, used from its day, and every file names its edition', async () => {
    const book = new ExcelJS.Workbook(); await book.xlsx.load((await layouts.editionWorkbook('OUTREACH')) as unknown as ArrayBuffer); const sheet = book.getWorksheet('Columns')!; const row = sheet.actualRowCount + 1; ['OUTREACH.T8.05', 'T8', 'ZZTEST New Column', 'Optional', '', 'text', '', '30'].forEach((v, i) => { sheet.getCell(row, i + 1).value = v; });
    const data = Buffer.from(await book.xlsx.writeBuffer()); const input = { kind: 'OUTREACH' as const, edition: 'ZZTEST 2027', sourceTitle: 'ZZTEST Guidance', effectiveOn: '2027-01-01' };
    const made = await layouts.stageEdition(input, data, 'a.xlsx', 'ZZTEST'); expect(made.changes).toMatchObject({ added: ['ZZTEST New Column'], removed: [], changed: [], codes: [] }); expect(schema.versionInForce('OUTREACH', '2027-02-01')).toBe(schema.SCHEMA_VERSION);
    await layouts.activateEdition(made.id, 'ZZTEST'); expect(schema.versionInForce('OUTREACH', '2026-12-31')).toBe(schema.SCHEMA_VERSION); const next = schema.versionInForce('OUTREACH', '2027-01-01'); expect(next).toContain('ZZTEST-2027'); expect(schema.columnsOf('OUTREACH', next)).toHaveLength(5); expect(schema.columnsOf('OUTREACH')).toHaveLength(4);
    await expect(layouts.stageEdition(input, data, 'a.xlsx', 'ZZTEST')).rejects.toThrow(/loaded already/); sheet.getCell(2, 1).value = 'OUTREACH.T8.77'; await expect(layouts.stageEdition({ ...input, edition: 'ZZTEST 2028' }, Buffer.from(await book.xlsx.writeBuffer()), 'a.xlsx', 'ZZTEST')).rejects.toThrow(/rows are matched to members/);
    await layouts.retireEdition(made.id); expect(schema.versionInForce('OUTREACH', '2027-01-01')).toBe(schema.SCHEMA_VERSION); expect(schema.columnsOf('OUTREACH', next)).toHaveLength(5);
  });
});
