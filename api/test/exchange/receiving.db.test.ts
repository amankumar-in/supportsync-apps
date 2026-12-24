// What happens around a received plan file: collected by itself, a corrected file, a member who comes back, differences that a person keeps,
// Medicare that differs, and who hears about work that is late. Fictional data only.
import { cinKey } from '../cin.js';
import { mkdtempSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import type { RecordRow } from '../../src/platform/types.js';
import { mifRow } from './samples.js';

const url = process.env.TEST_DATABASE_URL; const TYPE = 'ECM Member Record: New/Continuing/Returned/Termed (final report)';
describe.skipIf(!url)('receiving plan files', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let inbound: typeof import('../../src/modules/exchange/inbound.js'); let profiles: typeof import('../../src/modules/exchange/profiles.js');
  let packaging: typeof import('../../src/modules/exchange/packaging.js'); let sftp: typeof import('../../src/modules/exchange/sftp.js'); let pickup: typeof import('../../src/modules/exchange/pickup.js'); let settings: typeof import('../../src/modules/exchange/settings.js');
  let ctx: Ctx; let payer: RecordRow; let ecm: RecordRow; let backupId = ''; let uploads = '';
  const make = (object: string, data: Record<string, unknown>) => engine.createRecord(ctx, object, data, { system: true });
  const act = async (name: string, input: Record<string, unknown>) => (await import('../../src/platform/actions.js')).runAction(ctx, name, input) as Promise<any>;
  const data = async (rows: ReturnType<typeof mifRow>[]) => (await packaging.writePlanFile(profiles.toProfile((await profiles.profileForPayer(ctx, payer.id))!), 'MIF', rows)).buffer;
  const receive = async (rows: ReturnType<typeof mifRow>[], name: string) => (await inbound.receiveInbound(ctx, { kind: 'MIF', payerId: payer.id, fileName: name, data: await data(rows), source: 'upload', scope: 'full' })).file;
  const apply = (id: string) => inbound.applyInbound(ctx, id, { acknowledgeNotConfirmed: true });
  const rowsOf = (id: string) => db.query<Record<string, any>>(`select * from exchange_file_row where file_id = $1 order by row_index`, [id]);
  const member = async (n: number) => (await db.query<Record<string, any>>(`select * from o_member where agency_id = $1 and cin__match = $2 and deleted_at is null`, [ctx.agency.id, await cinKey(ctx.agency.id, `9000000${n}A`)]))[0]!;
  const tasks = (like: string) => db.query<Record<string, any>>(`select subject, status, assignee_id, description from o_task where agency_id = $1 and source_key like $2 and deleted_at is null`, [ctx.agency.id, like]);

  beforeAll(async () => {
    uploads = mkdtempSync(path.join(tmpdir(), 'zztest-receiving-')); Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', UPLOAD_DIR: uploads, EXCHANGE_SFTP_ZZTEST: 'zztest-not-a-real-secret' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); (await import('../../src/env.js')).env.UPLOAD_DIR = uploads; inbound = await import('../../src/modules/exchange/inbound.js'); profiles = await import('../../src/modules/exchange/profiles.js');
    packaging = await import('../../src/modules/exchange/packaging.js'); sftp = await import('../../src/modules/exchange/sftp.js'); pickup = await import('../../src/modules/exchange/pickup.js'); settings = await import('../../src/modules/exchange/settings.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables(); const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    const slug = `zztest-recv-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Receiving', slug, legalName: 'ZZTEST Receiving', npi: '1234567893' }); const pw = 'violet-Harbor-lamp-1!';
    const adminId = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.agency_admin!, name: 'Avery Admin', email: `a@${slug}.test`, password: pw }); backupId = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.supervisor!, name: 'Bo Backup', email: `b@${slug}.test`, password: pw });
    const [row] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [agency.id]);
    ctx = { agency: row!, membership: { id: '', role_id: agency.roles.agency_admin!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles.agency_admin!, key: 'agency_admin', name: 'Agency Admin', record_access: 'all' }, permissions: new Set<string>(), can: () => true, ip: 'test', userAgent: 'test', user: { id: adminId, name: 'Avery Admin', email: `a@${slug}.test` } } as Ctx;
    payer = await make('payer', { name: 'CenCal Health', short_name: 'CenCal', type: 'medi_cal_mcp', status: 'active' }); ecm = await make('program', { name: 'Enhanced Care Management', code: 'ECM', type: 'ecm', status: 'active' }); await profiles.ensureDefaults(ctx);
    await settings.saveSettings(ctx, { taskAssigneeId: adminId, backupId });
  }, 180_000);
  afterAll(async () => { sftp?.setSftpConnector(null); await db?.pool.end(); });

  it('keeps the file encrypted, and refuses one that is too large', async () => {
    const file = await receive([mifRow(1), mifRow(2)], 'MIF_1.csv'); const all = (dir: string): string[] => readdirSync(dir).flatMap((n) => { const p = path.join(dir, n); return statSync(p).isDirectory() ? all(p) : [p]; });
    const kept = all(uploads).find((p) => p.includes(String(file.sha256)))!; expect(readFileSync(kept).includes(Buffer.from('90000001A'))).toBe(false); expect((await (await import('../../src/modules/exchange/store.js')).readKept(ctx.agency.id, String(file.sha256))).includes(Buffer.from('90000001A'))).toBe(true);
    const { checkIncoming } = await import('../../src/modules/exchange/store.js'); await expect(checkIncoming(Buffer.alloc(1024 * 1024 + 1), 1)).rejects.toThrow(/larger than 1 MB/); await apply(file.id);
  });

  it('a person keeps our value; the same difference is not asked again, a new value is', async () => {
    const m = await member(1); const file = async (phone: string, name: string) => { const f = await receive([mifRow(1, { 'Member Primary Phone Number': phone, [TYPE]: 'Continuing' }), mifRow(2, { [TYPE]: 'Continuing' })], name); await apply(f.id); }; const open = async () => (await act('list_plan_file_values', { member_id: m.id })).members[0]?.values ?? [];
    await file('8055550123', 'MIF_2.csv'); const [v] = await open(); expect(v).toMatchObject({ part: 'phone' }); await act('decide_plan_file_values', { keep: [v.id], note: 'ZZTEST: confirmed with the member' }); expect((await member(1)).phone).toBe(m.phone);
    await file('8055550123', 'MIF_3.csv'); expect(await open()).toEqual([]); await file('8055550124', 'MIF_4.csv'); expect(await open()).toMatchObject([{ part: 'phone' }]);
    // Somebody writes the plan's value on the record: the question is answered.
    await file(String(m.phone).slice(2), 'MIF_5.csv'); expect(await open()).toEqual([]);
  });

  it('Medicare that differs from the record is a proposal on the coverage, and is not written', async () => {
    const list = await act('list_plan_file_coverage', {}); expect(list.rows.length).toBe(2); await act('add_plan_file_coverage', { change_ids: list.rows.map((r: any) => r.id) }); const m = await member(2); const dual = async () => (await db.query<{ medicare_dual: boolean }>(`select medicare_dual from o_coverage where agency_id = $1 and member_id = $2`, [ctx.agency.id, m.id]))[0]!.medicare_dual; expect(await dual()).toBe(false);
    const label = (await import('../../src/modules/exchange/schema.js')).columnsOf('MIF').find((c) => /Dual/i.test(c.label))!.label; const f = await receive([mifRow(1, { [TYPE]: 'Continuing' }), mifRow(2, { [label]: '1', [TYPE]: 'Continuing' })], 'MIF_6.csv'); await apply(f.id); expect(await dual()).toBe(false);
    const [change] = await db.query<Record<string, any>>(`select id, proposals from o_coverage_change where agency_id = $1 and member_id = $2 and status = 'open'`, [ctx.agency.id, m.id]); expect(change!.proposals).toMatchObject([{ field: 'medicare_dual', from: 'No', to: 'Yes' }]);
  });

  it('coverage recorded another way answers the question from the file', async () => {
    const f = await receive([mifRow(1, { [TYPE]: 'Continuing' }), mifRow(2, { [TYPE]: 'Continuing' }), mifRow(3)], 'MIF_7.csv'); await apply(f.id); expect((await act('list_plan_file_coverage', { file_id: f.id })).rows).toHaveLength(1);
    await make('coverage', { member_id: (await member(3)).id, payer_id: payer.id, plan_name: 'ZZTEST', member_number_text: '90000003A', effective_date: '2026-01-01', status: 'active', rank: 1 });
    await expect.poll(async () => (await act('list_plan_file_coverage', { file_id: f.id })).rows.length).toBe(0); await expect.poll(async () => (await tasks(`exchange_file:${f.id}:coverage`))[0]?.status).toBe('done');
  });

  it('a member who returns is offered the earlier case; linking it reopens nothing', async () => {
    const m = await member(2); const [referral] = await db.query<{ id: string }>(`select id from o_referral where agency_id = $1 and member_id = $2`, [ctx.agency.id, m.id]); const old = await make('episode', { member_id: m.id, program_id: ecm.id, payer_id: payer.id, stage: 'referral', referral_id: referral!.id });
    await db.query(`update o_episode set stage = 'closed', closed_on = '2026-01-31' where id = $1`, [old.id]); await db.query(`update o_referral set status = 'closed', closed_at = '2026-01-31T20:00:00Z' where id = $1`, [referral!.id]).catch(() => db.query(`update o_referral set status = 'converted' where id = $1`, [referral!.id]));
    const f = await receive([mifRow(1, { [TYPE]: 'Continuing' }), mifRow(2, { [TYPE]: 'Returned', 'Member Assignment to ECM Provider (MM/DD/YYYY)': '11/01/2026' }), mifRow(3, { [TYPE]: 'Continuing' })], 'MIF_8.csv'); await apply(f.id);
    const values = (await act('list_plan_file_values', { member_id: m.id })).members[0]?.values ?? []; const earlier = values.find((v: any) => v.part === 'earlier_case'); expect(earlier).toMatchObject({ label: 'Earlier case', ours: expect.stringContaining(String(old.number)), plan: 'Returned' }); expect((await tasks(`plan-returned:${m.id}`))[0]).toMatchObject({ status: 'open' });
    await act('decide_plan_file_values', { take: [earlier.id] }); const [fresh] = await db.query<Record<string, any>>(`select re_referral_of_id from o_referral where agency_id = $1 and member_id = $2 and id <> $3`, [ctx.agency.id, m.id, referral!.id]); expect(fresh!.re_referral_of_id).toBe(referral!.id);
    expect((await engine.getRecord(ctx, 'episode', old.id, { system: true })).stage).toBe('closed'); expect((await tasks(`plan-returned:${m.id}`))[0]!.status).toBe('done');
  });

  it('a corrected file is linked to the first one, and answers the rows that waited there', async () => {
    const wrong = await receive([mifRow(1, { [TYPE]: 'Continuing' }), mifRow(4, { 'Member Primary Phone Number': '12' })], 'MIF_9.csv'); const held = (await rowsOf(wrong.id))[1]!; expect(held).toMatchObject({ match_status: 'review', fits: 'new' }); expect(held.match_reason).toContain('1 value missing or invalid'); await apply(wrong.id); expect(await member(4)).toBeUndefined();
    const right = await receive([mifRow(1, { [TYPE]: 'Continuing' }), mifRow(4)], 'MIF_9_corrected.csv'); expect(right.previous_file_id).toBe(wrong.id); await apply(right.id); expect(await member(4)).toBeTruthy(); expect((await rowsOf(wrong.id))[1]).toMatchObject({ match_status: 'skipped', match_reason: expect.stringContaining(String(right.number)) });
    expect((await tasks(`exchange_file:${wrong.id}:rows:%`)).every((t) => t.status === 'done')).toBe(true); expect(await act('set_corrected_plan_file', { file_id: right.id, earlier_id: null })).toEqual({ file_id: right.id, corrects: null });
  });

  it('a member entered by hand counts as assigned, and nothing of the row is written', async () => {
    const f = await receive([mifRow(6, { 'Member Date of Birth (MM/DD/YYYY)': '1975-13-40' })], 'MIF_10.csv'); await apply(f.id); const [row] = await rowsOf(f.id); expect(row!.match_status).toBe('invalid'); const byHand = await make('member', { first_name: 'Zztesthand', last_name: 'Zztesthand', date_of_birth: '1975-10-12', status: 'prospect' });
    const { row: after } = await inbound.resolveRow(ctx, row!.id, { decision: 'by_hand', memberId: byHand.id }); expect(after).toMatchObject({ match_status: 'by_hand', member_id: byHand.id }); expect(after.applied_at).toBeTruthy(); expect((await engine.getRecord(ctx, 'member', byHand.id, { system: true })).phone).toBeNull();
  });

  it('collects files by itself only after a test that worked, takes known names, and names the rest', async () => {
    // A real agency on record for this test only: a demo one never opens a connection to a plan. The folder is made up.
    const { patchPlatformInfo } = await import('../../src/modules/platform-console/tenant-info.js'); await (await import('../sending.js')).allowSending(ctx.agency.id);
    const known = 'MIF_1234567893_ZZTEST_M_122026_12012026080000.csv'; const remote = new Map<string, Buffer>([[`/in/${known}`, await data([mifRow(7)])], ['/in/Agenda.csv', Buffer.from('a,b\n1,2\n')]]); let down = false;
    sftp.setSftpConnector(async () => { if (down) throw new Error('connect ECONNREFUSED'); return { list: async (f: string) => [...remote].filter(([k]) => k.startsWith(`${f}/`)).map(([k, v]) => ({ name: k.slice(f.length + 1), size: v.length, modifiedAt: 1 })), get: async (p: string) => remote.get(p)!, put: async () => undefined, exists: async () => false, close: async () => undefined } as never; });
    const c = await make('exchange_connection', { name: 'ZZTEST folder', payer_id: payer.id, host: 'sftp.example.invalid', username: 'zztest', secret_name: 'EXCHANGE_SFTP_ZZTEST', inbound_folder: '/in', host_fingerprint: 'SHA256:zztest' });
    await expect(engine.updateRecord(ctx, 'exchange_connection', c.id, { collect_plan_files: 'day' })).rejects.toThrow(/test it first/); await sftp.testConnection(ctx, c.id); const ready = await engine.updateRecord(ctx, 'exchange_connection', c.id, { collect_plan_files: 'day' });
    expect(await pickup.collectAndTell(ctx, ready)).toEqual({ ok: true, collected: 1 }); const [came] = await db.query<Record<string, any>>(`select id, kind, status, source from o_exchange_file where agency_id = $1 and file_name = $2`, [ctx.agency.id, known]); expect(came).toMatchObject({ kind: 'MIF', status: 'checked', source: 'sftp' });
    expect((await tasks(`exchange_file:${came!.id}:check`))[0]).toMatchObject({ status: 'open', assignee_id: ctx.user.id }); const after = await engine.getRecord(ctx, 'exchange_connection', c.id, { system: true }); expect(after).toMatchObject({ last_plan_pull_ok: true, last_plan_pull_message: expect.stringContaining('Agenda.csv') }); expect(await tasks(`plan_pickup:${c.id}:names`)).toHaveLength(1);
    // Nothing twice; and a folder that cannot be reached is one task until it works again.
    expect(await pickup.collectAndTell(ctx, ready)).toEqual({ ok: true, collected: 0 }); down = true; expect((await pickup.collectAndTell(ctx, ready)).ok).toBe(false); await pickup.collectAndTell(ctx, ready); expect(await tasks(`plan_pickup:${c.id}:failed`)).toMatchObject([{ status: 'open' }]); down = false; await pickup.collectAndTell(ctx, ready); expect((await tasks(`plan_pickup:${c.id}:failed`))[0]!.status).toBe('done');
    await apply(came!.id); expect((await tasks(`exchange_file:${came!.id}:check`))[0]!.status).toBe('done');
    // The timer never opens a folder for a demo agency.
    await patchPlatformInfo(ctx.agency.id, { kind: 'demo' }); await db.query(`update o_exchange_connection set last_plan_pull_at = null where id = $1`, [c.id]);
    expect(await (await import('../../src/db/scope.js')).across('jobs', () => pickup.collectDuePlanFiles())).toMatchObject({ collected: 0 });
  });

  it('late work names the backup, who hears of it once', async () => {
    const { makeReportingTasks, tellBackup } = await import('../../src/routes/exchange.js'); const later = new Date(Date.now() + 40 * 86_400_000).toISOString().slice(0, 10); expect(await makeReportingTasks(ctx, later)).toBeGreaterThan(0); expect((await tasks('exchange-report:%'))[0]!.description).toContain('Backup: Bo Backup.');
    const past = new Date(Date.now() + 120 * 86_400_000).toISOString().slice(0, 10); const told = await tellBackup(ctx, past); expect(told).toBeGreaterThan(0); expect(await tellBackup(ctx, past)).toBe(0); const notes = await db.query<{ title: string }>(`select title from notification where agency_id = $1 and user_id = $2 and title = 'A plan file is late'`, [ctx.agency.id, backupId]); expect(notes.length).toBe(told);
  });
});
