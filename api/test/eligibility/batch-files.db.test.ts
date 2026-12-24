// A complete round of eligibility by file over a test connection: files out to the payer's folder, acknowledgments and answers back, results on the members and in the work
// list. The server is a stand-in in memory; the answers are made by the simulator. Every person and ID here is fictional.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import type { RecordRow } from '../../src/platform/types.js';
import { allowSending } from '../sending.js';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('eligibility by batch file', () => {
  let service: typeof import('../../src/modules/eligibility/service.js');
  let files: typeof import('../../src/modules/eligibility/batch-files.js');
  let sim: typeof import('../../src/modules/eligibility/simulator.js');
  let sftp: typeof import('../../src/modules/exchange/sftp.js');
  let engine: typeof import('../../src/platform/engine.js');
  let db: typeof import('../../src/db/client.js');
  let adapter: typeof import('../../src/modules/edi/adapter.js');
  let clock: typeof import('../../src/lib/clock.js');
  let ctx: Ctx;
  let payer: RecordRow;
  let connection: RecordRow;
  let serial = 0;
  const remote = new Map<string, Buffer>();
  const server = { down: false };

  const make = (object: string, data: Record<string, unknown>) => engine.createRecord(ctx, object, data, { system: true });
  const member = async (idEnding: string) => {
    serial += 1;
    const cin = `9${String(serial).padStart(5, '0')}${idEnding}A`;
    const record = await make('member', { first_name: 'Alex', last_name: `Zztest${serial}`, date_of_birth: '1980-01-15', status: 'active', cin });
    const coverage = await make('coverage', { member_id: record.id, payer_id: payer.id, member_number_text: cin, effective_date: '2025-01-01', status: 'active' });
    await db.query(`insert into o_episode (id, agency_id, member_id, number, created_at, updated_at) values (gen_random_uuid(), $1, $2, $3, now(), now())`, [ctx.agency.id, record.id, `ZZ-${serial}`]);
    return { member: record, coverage };
  };
  const batchOf = async (id: unknown) => engine.getRecord(ctx, 'eligibility_batch', String(id), { system: true });
  const itemsOf = async (id: unknown) => (await batchOf(id)).items as Array<{ member_id: string; state: string; check_id: string; result: string | null; message: string | null }>;
  const run = async (memberIds: string[]) => {
    const batch = await service.createBatch(ctx, { kind: 'members', memberIds, payerId: payer.id }, { start: false });
    await service.processBatch(ctx, batch.id);
    return batch;
  };
  const sent = () => [...remote.entries()].filter(([k]) => k.startsWith('/out/')).map(([k, v]) => ({ name: k.slice(5), text: v.toString('utf8') }));
  const element = (text: string, segment: string, n: number) => text.split('~').find((s) => s.startsWith(`${segment}*`))!.split('*')[n]!.trim();
  const isa = (control: string) => `ISA*00*          *00*          *ZZ*ZZTESTPLAN     *ZZ*ZZTESTSENDER   *261224*0900*^*00501*${control}*0*P*:~`;
  const ta1 = (file: string, status = 'A', note = '000') => `${isa('000000001')}TA1*${element(file, 'ISA', 13)}*261224*0900*${status}*${note}~IEA*0*000000001~`;
  const ack999 = (file: string, rejected: string[] = []) => {
    const sts = file.split('~').filter((s) => s.startsWith('ST*')).map((s) => s.split('*')[2]!);
    const body = ['ST*999*0001*005010X231A1', `AK1*HS*${element(file, 'GS', 6)}*005010X279A1`, ...sts.flatMap((st) => [`AK2*270*${st}*005010X279A1`, `IK5*${rejected.includes(st) ? 'R*5' : 'A'}`]), `AK9*${rejected.length ? 'P' : 'A'}*${sts.length}*${sts.length}*${sts.length - rejected.length}`];
    return `${isa('000000002')}GS*FA*ZZTESTPLAN*ZZTESTSENDER*20261224*0900*2*X*005010X231A1~${body.join('~')}~SE*${body.length + 1}*0001~GE*1*2~IEA*1*000000002~`;
  };
  const answers = (file: string) => files.splitTransactions(file).transactions.map((one) => sim.simulate271(one, { at: clock.now() }).x12);
  let inbound = 0;
  const arrive = async (...texts: string[]) => { for (const t of texts) { inbound += 1; remote.set(`/in/in-${inbound}.edi`, Buffer.from(t)); } return adapter.collect(ctx, connection.id); };

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', UPLOAD_DIR: mkdtempSync(path.join(tmpdir(), 'zz-elig-')) });
    await import('../../src/objects/index.js');
    db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); clock = await import('../../src/lib/clock.js');
    service = await import('../../src/modules/eligibility/service.js'); files = await import('../../src/modules/eligibility/batch-files.js'); sim = await import('../../src/modules/eligibility/simulator.js');
    sftp = await import('../../src/modules/exchange/sftp.js'); adapter = await import('../../src/modules/edi/adapter.js');
    const connections = await import('../../src/modules/exchange/connections.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    const slug = `zztest-batch-${Date.now()}`;
    const agency = await createAgency({ name: 'ZZTEST Batch Agency', slug, npi: '1234567893' });
    const admin = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.agency_admin!, name: 'Avery Admin', email: `admin@${slug}.test`, password: 'violet-Harbor-lamp-1!' });
    const [row] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [agency.id]);
    ctx = { agency: row!, user: { id: admin, name: 'Avery Admin', email: `admin@${slug}.test` }, membership: { id: '', role_id: agency.roles.agency_admin!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles.agency_admin!, key: 'agency_admin', name: 'Agency Admin', record_access: 'all' }, permissions: new Set(), can: () => true, ip: 'test', userAgent: 'test' } as unknown as Ctx;
    payer = await make('payer', { name: 'ZZTEST Plan', short_name: 'ZZPlan', type: 'medi_cal_mcp', status: 'active', payer_id: 'ZZTEST1', eligibility_payer_id: 'ZZTEST1', edi_receiver_id: 'ZZTESTPLAN', eligibility_batch_limit: 2, eligibility_transport: 'manual' });
    await make('billing_provider', { legal_name: 'ZZTEST Community Care', npi: '1234567893', is_default: true });
    await allowSending(agency.id);
    const [again] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [agency.id]); ctx.agency = again!;
    await make('billing_route', { payer_id: payer.id, transaction: 'eligibility', route_type: 'direct_edi', status: 'approved', confirmation_reference: 'ZZTEST letter', confirmed_on: '2026-01-02' });
    connection = await make('exchange_connection', { name: 'ZZTEST plan server', payer_id: payer.id, route: 'sftp', transactions: ['270'], usage: 'P', certified: ['270'], agreement_signed_on: '2026-01-01', ids_confirmed_on: '2026-01-01', ids_confirmed_by: 'ZZTEST contact', submitter_id: 'ZZTESTSENDER', receiver_id: 'ZZTESTPLAN', host: 'files.example.test', username: 'zztest', inbound_folder: '/in', outbound_folder: '/out', file_encryption: 'none', encryption_confirmed_by: 'ZZTEST contact' });
    await connections.saveSecret(ctx, connection.id, 'zztest-made-up');
    await db.query(`update o_exchange_connection set host_fingerprint = 'SHA256:AAAA' where id = $1`, [connection.id]);
    sftp.setSftpConnector(async () => {
      if (server.down) throw Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
      return { list: async (folder: string) => [...remote.keys()].filter((k) => k.startsWith(`${folder}/`)).map((k) => ({ name: k.slice(folder.length + 1), size: remote.get(k)!.length, modifiedAt: 1 })), get: async (p: string) => remote.get(p)!, put: async (d: Buffer, p: string) => { remote.set(p, d); }, exists: async (p: string) => remote.has(p), close: async () => undefined };
    });
  }, 120_000);
  afterAll(async () => { sftp?.setSftpConnector(null); clock?.setClockOffset(0); if (db) await db.pool.end(); });

  it('sends the members in files no larger than the payer takes, and puts each answer on its member and in the work list', async () => {
    const people = [await member('05'), await member('00'), await member('04')];
    const batch = await run(people.map((p) => p.member.id));
    const out = sent();
    expect(out).toHaveLength(2);
    expect(out[0]!.text.match(/~ST\*270\*/g)!.length).toBe(2);
    expect(element(out[0]!.text, 'GE', 1)).toBe('2');
    expect(out[0]!.text.match(/~ST\*270\*\d{4}/g)).toEqual(['~ST*270*0001', '~ST*270*0002']);
    expect(out[0]!.text.match(/~SE\*\d+\*\d{4}/g)!.map((x) => x.slice(-4))).toEqual(['0001', '0002']);
    expect(element(out[0]!.text, 'ISA', 13)).toBe(element(out[0]!.text, 'IEA', 2));
    let items = await itemsOf(batch.id);
    expect(items.map((i) => i.state)).toEqual(['waiting', 'waiting', 'waiting']);
    expect((await batchOf(batch.id)).status).toBe('sent');

    for (const f of out) await arrive(ta1(f.text));
    expect((await batchOf(batch.id)).status).toBe('envelope_acknowledged');
    for (const f of out) await arrive(ack999(f.text));
    expect((await batchOf(batch.id)).status).toBe('format_accepted');
    await arrive(...answers(out[0]!.text).slice(0, 1));
    expect((await batchOf(batch.id)).status).toBe('partly_answered');
    await arrive(...answers(out[0]!.text).slice(1), ...answers(out[1]!.text));

    const done = await batchOf(batch.id);
    expect(done).toMatchObject({ status: 'completed', done: 3, active_count: 1, inactive_count: 1, not_found_count: 1 });
    expect((done.history as Array<{ state: string }>).map((h) => h.state)).toEqual(expect.arrayContaining(['sent', 'envelope_acknowledged', 'format_accepted', 'partly_answered', 'completed']));
    items = await itemsOf(batch.id);
    const check = await engine.getRecord(ctx, 'eligibility_check', items[0]!.check_id, { system: true });
    expect(check).toMatchObject({ status: 'active', method: 'batch_file' });
    expect(String(check.response_x12)).toContain('ST*271*');
    const coverage = await engine.getRecord(ctx, 'coverage', people[0]!.coverage.id, { system: true });
    expect(coverage.last_check_id).toBe(check.id);
    const work = await db.query(`select 1 from o_coverage_change where agency_id = $1 and member_id = $2`, [ctx.agency.id, people[1]!.member.id]);
    expect(work.length).toBeGreaterThan(0);
    const shown = await files.batchFiles(ctx, batch.id);
    expect(shown.files.map((f) => f.state)).toEqual(['answered', 'answered']);
    expect(shown.messages.map((m) => m.kind)).toEqual(expect.arrayContaining(['270', 'TA1', '999', '271']));
  }, 120_000);

  it('reads the same answer once, and holds an answer that matches no question for a person', async () => {
    const m = await member('05');
    await run([m.member.id]);
    const file = sent().at(-1)!.text;
    const [answer] = answers(file);
    const stray = answer!.replace(/TRN\*2\*ELG-\d+/, 'TRN*2*ZZNOTOURS');
    await arrive(stray);
    let waiting = await files.unmatchedAnswers(ctx);
    expect(waiting).toHaveLength(1);
    expect(String(waiting[0]!.unmatched)).toContain('ZZNOTOURS');
    await files.reviewUnmatched(ctx, String(waiting[0]!.id), 'ZZTEST asked the plan');
    waiting = await files.unmatchedAnswers(ctx);
    expect(waiting).toHaveLength(0);
    const [first] = await arrive(answer!);
    expect(first!.result).toContain('1 answer read');
    const [second] = await arrive(answer!);
    expect(second!.result).toBe('This file was already read.');
  }, 120_000);

  it('says why a file or one question was rejected, and runs only those again', async () => {
    const a = await member('05'); const b = await member('05');
    const batch = await run([a.member.id, b.member.id]);
    await arrive(ta1(sent().at(-1)!.text, 'R', '006'));
    expect((await batchOf(batch.id)).status).toBe('rejected_envelope');
    expect((await itemsOf(batch.id))[0]).toMatchObject({ state: 'failed', result: 'rejected' });
    expect((await itemsOf(batch.id))[0]!.message).toContain('006');

    await service.retryBatch(ctx, batch.id);
    await expect.poll(async () => (await batchOf(batch.id)).status, { timeout: 20_000 }).toBe('sent');
    await arrive(ack999(sent().at(-1)!.text, ['0002']));
    const items = await itemsOf(batch.id);
    expect(items.map((i) => i.state).sort()).toEqual(['failed', 'waiting']);
    await arrive(...answers(sent().at(-1)!.text).slice(0, 1));
    expect((await batchOf(batch.id)).status).toBe('completed_with_problems');
  }, 120_000);

  it('keeps a file the server did not take and sends it at the next run, then says when no answer came', async () => {
    const m = await member('05');
    server.down = true;
    const batch = await run([m.member.id]);
    expect((await batchOf(batch.id)).status).toBe('built');
    server.down = false;
    const before = sent().length;
    await files.workFiles(ctx);
    expect(sent().length).toBe(before + 1);
    expect((await batchOf(batch.id)).status).toBe('sent');
    clock.setClockOffset(25 * 3600_000);
    expect(await files.workFiles(ctx)).toMatchObject({ overdue: expect.any(Number) });
    expect((await batchOf(batch.id)).status).toBe('answer_overdue');
    const tasks = await db.query(`select 1 from o_task where agency_id = $1 and source_key like 'eligibility_overdue:%' and deleted_at is null`, [ctx.agency.id]);
    expect(tasks.length).toBeGreaterThan(0);
    await arrive(...answers(sent().at(-1)!.text));
    clock.setClockOffset(0);
    expect((await batchOf(batch.id)).status).toBe('completed');
  }, 120_000);
});
