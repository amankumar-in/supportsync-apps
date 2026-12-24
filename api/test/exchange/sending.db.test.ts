// The way out of a plan file, against a real database: one delivery per destination, tries again without a second copy, the server's own key,
// encryption, approvals and proof. Every plan, server and key here is made up, and no connection is opened.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { decrypt, generateKey, readMessage, readPrivateKey } from 'openpgp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import type { RecordRow } from '../../src/platform/types.js';
import { allowSending } from '../sending.js';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('sending plan files', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let profiles: typeof import('../../src/modules/exchange/profiles.js'); let packaging: typeof import('../../src/modules/exchange/packaging.js');
  let inbound: typeof import('../../src/modules/exchange/inbound.js'); let layouts: typeof import('../../src/modules/exchange/layouts.js'); let schema: typeof import('../../src/modules/exchange/schema.js'); let clock: typeof import('../../src/lib/clock.js'); let ctx: Ctx; let payer: RecordRow; let setup: RecordRow;
  let sftp: typeof import('../../src/modules/exchange/sftp.js'); let send: typeof import('../../src/modules/exchange/send.js'); let store: typeof import('../../src/modules/exchange/store.js'); let connections: typeof import('../../src/modules/exchange/connections.js');
  const make = (object: string, data: Record<string, unknown>) => engine.createRecord(ctx, object, data, { system: true });
  const act = async (name: string, input: Record<string, unknown>) => (await import('../../src/platform/actions.js')).runAction(ctx, name, input) as Promise<any>;
  const paperOf = async (name: string) => (await import('../../src/modules/documents/files.js')).createDocumentFromBuffer(ctx, Buffer.from(name), { name, mime: 'text/plain' });
  const remote = new Map<string, Buffer>(); const server = { key: 'SHA256:AAAA', down: 0, takesAway: false, puts: 0 }; let connection: RecordRow; let n = 0;
  /** A file that is made and not sent yet. */
  const file = async (more: Record<string, unknown> = {}) => { n += 1; const data = Buffer.from(`ZZTEST ${n}`); const kept = await store.keepFile(ctx.agency.id, data); return make('exchange_file', { kind: 'ECM_RTF', direction: 'outbound', status: 'generated', payer_id: payer.id, profile_id: setup.id, version: 1, period_start: `20${10 + n}-01-01`, period_end: `20${10 + n}-01-31`, file_name: `ZZTEST_${n}.csv`, sha256: kept.sha256, size_bytes: kept.size, row_count: 0, practice: false, generated_at: '2026-01-02T00:00:00Z', ...more }); };
  const status = async (id: string) => String((await engine.getRecord(ctx, 'exchange_file', id, { system: true })).status); const sends = async (id: string) => (await act('list_plan_file_sends', { file_id: id })).sends as Array<Record<string, any>>;
  const connect = () => sftp.setSftpConnector(async (s) => {
    if (!s.hostFingerprint || connections.plainFingerprint(s.hostFingerprint) !== connections.plainFingerprint(server.key)) throw new connections.HostKeyError(server.key); if (server.down) { server.down -= 1; throw Object.assign(new Error('connect ETIMEDOUT'), { code: 'ETIMEDOUT' }); }
    if (s.secret !== 'zztest-made-up') throw new Error('All configured authentication methods failed');
    return { list: async (folder) => [...remote.keys()].filter((k) => k.startsWith(`${folder}/`)).map((k) => ({ name: k.slice(folder.length + 1), size: remote.get(k)!.length, modifiedAt: 1 })), get: async (p) => remote.get(p)!, put: async (data, p) => { server.puts += 1; if (!server.takesAway) remote.set(p, data); }, exists: async (p) => remote.has(p), close: async () => undefined };
  });

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', UPLOAD_DIR: mkdtempSync(path.join(tmpdir(), 'zztest-sending-')) });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); profiles = await import('../../src/modules/exchange/profiles.js'); packaging = await import('../../src/modules/exchange/packaging.js'); inbound = await import('../../src/modules/exchange/inbound.js'); layouts = await import('../../src/modules/exchange/layouts.js'); schema = await import('../../src/modules/exchange/schema.js'); clock = await import('../../src/lib/clock.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables(); const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-sending-${Date.now()}`;
    const agency = await createAgency({ name: 'ZZTEST Sending Agency', slug, npi: '1234567893' }); const admin = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.agency_admin!, name: 'Avery Admin', email: `admin@${slug}.test`, password: 'violet-Harbor-lamp-1!' }); const [row] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [agency.id]);
    ctx = { agency: row!, user: { id: admin, name: 'Avery Admin', email: `admin@${slug}.test` }, membership: { id: '', role_id: agency.roles.agency_admin!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles.agency_admin!, key: 'agency_admin', name: 'Agency Admin', record_access: 'all' }, permissions: new Set<string>(), can: () => true, ip: 'test', userAgent: 'test' } as unknown as Ctx;
    payer = await make('payer', { name: 'ZZTEST Plan', type: 'medi_cal_mcp', status: 'active' }); await db.query(`delete from exchange_layout_edition where edition like 'ZZTEST%'`); await db.query(`delete from exchange_value_list where source like 'ZZTEST%'`); await layouts.ensureLayouts(true);
  }, 120_000);
  beforeAll(async () => {
    sftp = await import('../../src/modules/exchange/sftp.js'); send = await import('../../src/modules/exchange/send.js'); store = await import('../../src/modules/exchange/store.js'); connections = await import('../../src/modules/exchange/connections.js'); clock = await import('../../src/lib/clock.js');
    setup = await profiles.createProfile(ctx, { name: 'ZZTEST files', payerId: payer.id }); await db.query(`update o_exchange_profile set status = 'confirmed', files = jsonb_set(files, '{ECM_RTF,route}', '"sftp"') where id = $1`, [setup.id]); connect();
  });
  const reload = async () => { const [row] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [ctx.agency.id]); ctx.agency = row!; };
  afterAll(async () => { sftp?.setSftpConnector(null); clock?.setClockOffset(0); if (db) await db.pool.end(); });

  it('a demo simulates, which never counts as sent, and a real agency waits for the go-ahead', async () => {
    connection = await make('exchange_connection', { name: 'ZZTEST plan server', payer_id: payer.id, host: 'files.example.test', username: 'zztest', inbound_folder: '/in', outbound_folder: '/out' });
    const f = await file(); await send.deliverOutbound(ctx, f.id, { route: 'sftp' }); expect(await status(f.id)).toBe('simulated'); expect(remote.size).toBe(0); expect(await sends(f.id)).toMatchObject([{ state: 'simulated', sent_at: null }]);
    const { patchPlatformInfo } = await import('../../src/modules/platform-console/tenant-info.js'); await patchPlatformInfo(ctx.agency.id, { kind: 'production', baaReference: 'ZZTEST' }); await reload();
    await expect(send.deliverOutbound(ctx, (await file()).id, { route: 'portal' })).rejects.toThrow(/go-ahead is not on record/);
    await expect(inbound.receiveInbound(ctx, { kind: 'MIF', payerId: payer.id, fileName: 'x.csv', data: Buffer.from('x'), source: 'upload' })).rejects.toThrow(/go-ahead is not on record/);
    await allowSending(ctx.agency.id); await reload();
  });

  it('a password is written and never read back, and a server nobody approved gets nothing', async () => {
    const f = await file(); await expect(send.deliverOutbound(ctx, f.id, { route: 'sftp' })).rejects.toThrow(/not ready. Missing/);
    await connections.saveSecret(ctx, connection.id, 'zztest-made-up'); expect(JSON.stringify([await engine.getRecord(ctx, 'exchange_connection', connection.id), await act('show_plan_connection', { connection_id: connection.id })])).not.toContain('zztest-made-up');
    // Taken away it signs in with nothing, and can be added again.
    await connections.removeSecret(ctx, connection.id); expect(await connections.secretOf(await engine.getRecord(ctx, 'exchange_connection', connection.id))).toBeNull(); await connections.saveSecret(ctx, connection.id, 'zztest-made-up');
    const [kept] = await db.query<{ sealed: Buffer }>(`select sealed from exchange_secret where connection_id = $1`, [connection.id]); expect(kept!.sealed.toString('utf8')).not.toContain('made-up');
    expect(await sftp.testConnection(ctx, connection.id)).toMatchObject({ ok: false }); await expect(act('approve_plan_host_key', { connection_id: connection.id, fingerprint: 'SHA256:BBBB', how: 'ZZTEST call' })).rejects.toThrow(/another fingerprint/);
    await act('approve_plan_host_key', { connection_id: connection.id, fingerprint: 'SHA256:AAAA', how: 'ZZTEST call with the data team' }); expect(await sftp.testConnection(ctx, connection.id)).toMatchObject({ ok: true });
    await expect(engine.updateRecord(ctx, 'exchange_connection', connection.id, { host_fingerprint: 'SHA256:CCCC' })).rejects.toThrow(/changes only when the server shows a new one/);
  });

  it('sending is switched on only with the plan’s and the agency’s papers and an answer about encryption', async () => {
    await expect(act('set_plan_file_sending', { connection_id: connection.id, mode: 'ask' })).rejects.toThrow(/file encryption confirmed by the plan/);
    await expect(engine.updateRecord(ctx, 'exchange_connection', connection.id, { file_encryption: 'none' })).rejects.toThrow(/Say who at the plan confirmed/);
    await engine.updateRecord(ctx, 'exchange_connection', connection.id, { file_encryption: 'none', encryption_confirmed_by: 'ZZTEST data team' });
    await expect(act('set_plan_file_sending', { connection_id: connection.id, mode: 'ask' })).rejects.toThrow(/Date of the plan’s approval/);
    const paper = await paperOf('ZZTEST approval.pdf');
    await act('set_plan_file_sending', { connection_id: connection.id, mode: 'ask', plan_approved_on: '2026-01-05', plan_approval_id: paper.id, agency_authorized_on: '2026-01-06', agency_authorization_id: paper.id });
  });

  it('sends once per destination, and another way or a second one needs an approval with a reason', async () => {
    const f = await file(); await expect(send.deliverOutbound(ctx, f.id, { route: 'portal' })).rejects.toThrow(/Another way needs an approval/);
    expect(await send.deliverOutbound(ctx, f.id, { route: 'sftp' })).toMatchObject({ status: 'sent', delivery_route: 'sftp', delivery_reference: `/out/${String(f.file_name)}` }); expect(remote.get(`/out/${String(f.file_name)}`)!.toString()).toContain('ZZTEST');
    await expect(send.deliverOutbound(ctx, f.id, { route: 'sftp' })).rejects.toThrow(/already sent on .*never sent twice/); await expect(send.deliverOutbound(ctx, f.id, { route: 'portal' })).rejects.toThrow(/second destination needs an approval/);
    await act('approve_plan_file_destination', { file_id: f.id, route: 'portal', reason: 'ZZTEST the plan asked for a copy' }); await expect(send.deliverOutbound(ctx, f.id, { route: 'portal', at: '2099-01-01T00:00:00Z' })).rejects.toThrow(/in the future/);
    const paper = await paperOf('ZZTEST receipt.png'); const out = await send.deliverOutbound(ctx, f.id, { route: 'portal', reference: 'ZZ-1', document_ids: [paper.id] }); expect(out).toMatchObject({ status: 'sent', delivery_route: 'sftp' }); expect(out.proof).toMatchObject([{ document_id: paper.id, what: 'receipt' }]);
    const list = await sends(f.id); expect(list.map((s) => [s.route, s.state, s.by_hand])).toEqual(expect.arrayContaining([['portal', 'sent', true], ['sftp', 'sent', false]])); expect(new Set(list.map((s) => s.key)).size).toBe(2);
    // Two people at the same moment: one delivery.
    const g = await file(); server.puts = 0; const both = await Promise.allSettled([send.deliverOutbound(ctx, g.id, { route: 'sftp' }), send.deliverOutbound(ctx, g.id, { route: 'sftp' })]); expect(both.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']); expect(server.puts).toBe(1);
  });

  it('a stored file that changed is not sent', async () => {
    const f = await file(); await db.query(`update o_exchange_file set sha256 = $2 where id = $1`, [f.id, 'a'.repeat(64)]); await expect(send.deliverOutbound(ctx, f.id, { route: 'sftp' })).rejects.toThrow(/no longer matches its fingerprint/); expect(await status(f.id)).toBe('generated');
    expect((await db.query(`select 1 from exchange_event where file_id = $1 and action = 'send_refused'`, [f.id])).length).toBe(1);
  });

  it('tries again by itself with the same key, recognizes a copy that arrived, and then asks a person', async () => {
    const f = await file(); server.down = 1; await send.deliverOutbound(ctx, f.id, { route: 'sftp' }); expect(await status(f.id)).toBe('generated'); const [first] = await sends(f.id); expect(first).toMatchObject({ state: 'waiting', tries: 1 });
    await expect(send.deliverOutbound(ctx, f.id, { route: 'sftp' })).rejects.toThrow(/already on its way/); await send.retryDueSends(); expect((await sends(f.id))[0]!.state).toBe('waiting');
    // The first try had arrived after all: no second copy.
    remote.set(`/out/${String(f.file_name)}`, await store.readKept(ctx.agency.id, String(f.sha256))); server.puts = 0; clock.setClockOffset(6 * 60_000); await send.retryDueSends(); expect(server.puts).toBe(0); expect(await sends(f.id)).toMatchObject([{ state: 'sent', tries: 2, key: first!.key }]);
    const g = await file(); server.down = 9; await send.deliverOutbound(ctx, g.id, { route: 'sftp' }); for (const m of [20, 60, 200]) { clock.setClockOffset(m * 60_000); await send.retryDueSends(); }
    const [last] = await sends(g.id); expect(last).toMatchObject({ state: 'failed', tries: 4, owner: 'Avery Admin' }); const task = () => db.query<{ status: string }>(`select status from o_task where agency_id = $1 and source_key = $2 and deleted_at is null`, [ctx.agency.id, `exchange_file:${g.id}:send`]); expect(await task()).toHaveLength(1);
    server.down = 0; expect(await act('retry_plan_file_send', { send_id: last!.id })).toMatchObject({ state: 'sent' }); expect((await task())[0]!.status).toBe('done'); clock.setClockOffset(0);
  });

  it('a file that cannot be seen after the transfer waits for the plan’s word', async () => {
    const f = await file(); server.takesAway = true; await send.deliverOutbound(ctx, f.id, { route: 'sftp' }); server.takesAway = false; expect(await status(f.id)).toBe('generated'); const [s] = await sends(f.id); expect(s!.state).toBe('unsure');
    await act('approve_plan_file_destination', { file_id: f.id, route: 'portal', reason: 'ZZTEST' }); await expect(send.deliverOutbound(ctx, f.id, { route: 'portal' })).rejects.toThrow(/Settle that first/);
    await act('settle_plan_file_send', { send_id: s!.id, arrived: true, note: 'ZZTEST the data team has it' }); expect(await status(f.id)).toBe('sent');
  });

  it('a changed server key stops everything until it is approved', async () => {
    const f = await file(); server.key = 'SHA256:DDDD'; await send.deliverOutbound(ctx, f.id, { route: 'sftp' }); expect(await sends(f.id)).toMatchObject([{ state: 'failed' }]); expect(remote.has(`/out/${String(f.file_name)}`)).toBe(false);
    const c = await engine.getRecord(ctx, 'exchange_connection', connection.id); expect(c).toMatchObject({ host_fingerprint: 'SHA256:AAAA', offered_fingerprint: 'SHA256:DDDD' });
    await act('approve_plan_host_key', { connection_id: connection.id, fingerprint: 'SHA256:DDDD', how: 'ZZTEST letter of the plan' }); await act('retry_plan_file_send', { send_id: (await sends(f.id))[0]!.id }); expect(await status(f.id)).toBe('sent');
  });

  it('encrypts for the plan’s key only, and a changed key switches sending off', async () => {
    const { publicKey, privateKey } = await generateKey({ type: 'curve25519', userIDs: [{ name: 'ZZTEST' }], date: new Date('2026-01-01T00:00:00Z'), format: 'armored' });
    await expect(engine.updateRecord(ctx, 'exchange_connection', connection.id, { file_encryption: 'pgp', pgp_key: privateKey })).rejects.toThrow(/private key/); await expect(engine.updateRecord(ctx, 'exchange_connection', connection.id, { file_encryption: 'pgp', pgp_key: 'nonsense' })).rejects.toThrow(/not a public key/);
    const c = await engine.updateRecord(ctx, 'exchange_connection', connection.id, { file_encryption: 'pgp', pgp_key: publicKey }); expect(c.send_plan_files).toBe('off'); const f = await file(); await expect(send.deliverOutbound(ctx, f.id, { route: 'sftp' })).rejects.toThrow(/not switched on/);
    const paper = await paperOf('ZZTEST approval 2.pdf'); await act('set_plan_file_sending', { connection_id: connection.id, mode: 'ask', plan_approved_on: '2026-01-05', plan_approval_id: paper.id, agency_authorized_on: '2026-01-06', agency_authorization_id: paper.id });
    await send.deliverOutbound(ctx, f.id, { route: 'sftp' }); const sent = remote.get(`/out/${String(f.file_name)}.pgp`)!; expect(sent.toString('latin1')).not.toContain('ZZTEST'); const { data } = await decrypt({ message: await readMessage({ binaryMessage: new Uint8Array(sent) }), decryptionKeys: await readPrivateKey({ armoredKey: privateKey }), format: 'binary' });
    expect(Buffer.from(data as Uint8Array).toString()).toBe((await store.readKept(ctx.agency.id, String(f.sha256))).toString()); expect(await sends(f.id)).toMatchObject([{ encrypted: true }]);
  });

  it('a file sent or received by hand is on record with its proof, once per period', async () => {
    const input = { direction: 'outbound', kind: 'OUTREACH', payer_id: payer.id, period_start: '2025-01-01', period_end: '2025-01-31', route: 'secure_email', at: '2025-02-03T18:00:00Z', note: 'ZZTEST sent the tracker to the data team', reference: 'ZZ-9' };
    const { file_id } = await act('record_plan_file_by_hand', input); expect(await engine.getRecord(ctx, 'exchange_file', file_id, { system: true })).toMatchObject({ status: 'sent', entered_by_hand: true, delivery_reference: 'ZZ-9' }); await expect(act('record_plan_file_by_hand', input)).rejects.toThrow(/already recorded as sent/);
    const got = await act('record_plan_file_by_hand', { ...input, direction: 'inbound', kind: 'MIF' }); expect(await status(got.file_id)).toBe('recorded'); await expect(act('record_plan_file_by_hand', { ...input, kind: 'MIF' })).rejects.toThrow(/plan sends this file/);
    const { proofPack } = await import('../../src/modules/exchange/report.js'); const pack = await proofPack(ctx, await engine.getRecord(ctx, 'exchange_file', file_id, { system: true })); expect(pack.data.toString('latin1')).toContain('Deliveries.csv');
  });
});
