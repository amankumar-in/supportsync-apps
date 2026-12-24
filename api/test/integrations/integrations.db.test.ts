// The list of integrations: states come from the modules, exchanges from their own records, failures are cleaned of anything that points to a person, a check is kept,
// administrators hear once, files are collected on their schedule and a plan's own file is left alone. All data is made up; the file server is held in memory.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('Integrations', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let service: typeof import('../../src/modules/integrations/service.js'); let job: typeof import('../../src/modules/edi/collect-job.js'); let health: typeof import('../../src/modules/platform-console/health.js'); let app: any;
  let ctx: Ctx; let other: Ctx; let payerId = ''; let partnerId = ''; const remote = new Map<string, Buffer>(); let refuse = false;
  const person = async (slug: string): Promise<Ctx> => {
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const agency = await createAgency({ name: `ZZTEST ${slug}`, slug, npi: '1234567893' });
    const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.agency_admin!, name: 'Avery Admin', email: `avery@${slug}.test`, password: 'violet-Harbor-lamp-1!' });
    await db.query(`update agency set settings = coalesce(settings, '{}'::jsonb) || $2::jsonb where id = $1`, [agency.id, JSON.stringify({ platform: { kind: 'production', baaReference: 'ZZ-1', goAhead: { reference: 'ZZ-1', by: 'ZZTEST', at: '2026-12-01' } } })]);
    const { systemCtx } = await import('../../src/modules/workflow/store.js'); const s = await systemCtx(agency.id); return { ...s, user: { id, name: 'Avery Admin', email: 'a@x.test' } } as Ctx;
  };
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', EXCHANGE_SFTP_ZZTEST: 'fictional-secret' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); await (await import('../../src/db/migrate.js')).runMigrations(); app = await (await import('../../src/app.js')).buildApp({ logger: false }); await app.ready();
    service = await import('../../src/modules/integrations/service.js'); job = await import('../../src/modules/edi/collect-job.js'); health = await import('../../src/modules/platform-console/health.js');
    (await import('../../src/modules/exchange/sftp.js')).setSftpConnector(async () => { if (refuse) throw new Error('All configured authentication methods failed'); return {
      list: async (folder) => [...remote.keys()].filter((k) => k.startsWith(`${folder}/`)).map((k) => ({ name: k.slice(folder.length + 1), size: remote.get(k)!.length, modifiedAt: 1 })), get: async (p) => remote.get(p)!, put: async (d, p) => { remote.set(p, d); }, exists: async (p) => remote.has(p), close: async () => undefined }; });
    const at = Date.now(); ctx = await person(`zztest-int-${at}`); other = await person(`zztest-int-b-${at}`); payerId = (await engine.createRecord(ctx, 'payer', { name: 'ZZTEST Health Plan', payer_id: '95386', type: 'medi_cal_mcp' }, { system: true })).id;
    partnerId = (await engine.createRecord(ctx, 'exchange_connection', { name: 'ZZTEST plan SFTP', payer_id: payerId, route: 'sftp', transactions: ['ack', '835'], submitter_id: 'ZZSUB', receiver_id: '953865941', usage: 'T', host: 'sftp.zztest.example', username: 'zz', auth: 'password', secret_name: 'EXCHANGE_SFTP_ZZTEST', inbound_folder: '/out', outbound_folder: '/in', collect_every: 'hour' }, { system: true })).id;
  }, 120_000);
  afterAll(async () => { await app?.close(); await db?.pool.end(); });
  const one = async (key: string, c = ctx) => (await service.integrations(c)).find((x) => x.key === key)!;

  it('shows each connection once, with what is missing, and another agency sees none of it', async () => {
    const list = await service.integrations(ctx); expect(new Set(list.map((x) => x.key)).size).toBe(list.length); expect(list.find((x) => x.key === 'fax')).toMatchObject({ state: 'missing', needs: ['An account with a fax service'] });
    expect(await one(`partner_${partnerId}`)).toMatchObject({ name: 'ZZTEST plan SFTP', state: 'test', provider: 'Secure file transfer (SFTP)', testable: true, good: null }); expect((await service.integrations(other)).some((x) => x.key.startsWith('partner_'))).toBe(false); await expect(service.integration(other, `partner_${partnerId}`)).rejects.toThrow('Integration');
  });

  it('counts real exchanges only, and a reason names no phone number or address', async () => {
    const row = (status: string, provider: string | null, error: string | null) => db.query(`insert into outbox_message (agency_id, channel, "to", body, status, provider_id, error, sent_at, created_at) values ($1,'sms','+18055550101','x',$2,$3,$4,$5,$5)`, [ctx.agency.id, status, provider, error, new Date()]);
    await row('delivered', 'SIM-1', null); expect(await one('sms')).toMatchObject({ good: null, failed: 0 }); expect((await one('sms')).simulated).toBeTruthy(); await row('sent', 'SM123', null); expect((await one('sms')).good).toBeTruthy();
    for (let i = 0; i < 5; i++) await row('failed', null, `The number +1 (805) 555-0101 of zztest@example.test is not valid (ID 12345678).`);
    const s = await service.integration(ctx, 'sms', true); expect(s.failed).toBe(5); expect(s.exchanges).toHaveLength(5); expect(s.exchanges[0]!.why).toBe('The number (number) of (address) is not valid (ID (number)).');
  });

  it('tells the administrators once when a connection stops working', async () => {
    const told = () => db.query<{ title: string; link: string }>(`select title, link from notification where agency_id = $1 and event = 'integration.trouble'`, [ctx.agency.id]);
    await health.evaluateAlerts(); await health.evaluateAlerts(); expect(await told()).toEqual([{ title: 'Texting: the connection is not working', link: '/admin/integrations' }]);
  });

  it('does not call a connection broken over a few wrong numbers among many', async () => {
    const { failing } = await import('../../src/modules/integrations/links.js'); const at = new Date(); expect(failing({ good: at, last_failed: at, failed: 6, worked: 400 })).toBe(false); expect(failing({ good: null, last_failed: at, failed: 1, worked: 0 }, true)).toBe(true); expect(failing({ good: null, last_failed: at, failed: 1, worked: 0 })).toBe(false);
  });

  it('collects X12 files on schedule, leaves a plan’s own file, and tries an unreadable one again', async () => {
    remote.set('/out/members.csv', Buffer.from('CIN,Name\n')); remote.set('/out/members.txt', Buffer.from('CIN|Name\n')); remote.set('/out/ack.999', Buffer.from('ISA*00*broken~ST*999*0001~'));
    const log = () => db.query<{ file_name: string; ok: boolean }>(`select file_name, ok from edi_transfer where connection_id = $1 order by at`, [partnerId]);
    expect(await job.collectDue()).toMatchObject({ failed: 0 }); expect(await log()).toEqual([{ file_name: 'ack.999', ok: false }]); expect(await one(`partner_${partnerId}`)).toMatchObject({ state: 'trouble', note: 'The last try failed.' });
    expect(await job.collectDue()).toEqual({ collected: 0, failed: 0 }); await db.query(`update exchange_claim set at = at - interval '1 hour' where agency_id = $1`, [ctx.agency.id]); await db.query(`update o_exchange_connection set last_pull_at = last_pull_at - interval '1 hour' where id = $1`, [partnerId]);
    await job.collectDue(); expect(await log()).toHaveLength(1);
  });

  it('keeps the result of a check, and a refused sign-in waits for the next turn', async () => {
    expect(await service.check(ctx, `partner_${partnerId}`)).toMatchObject({ ok: true }); expect((await one(`partner_${partnerId}`)).state).toBe('test'); refuse = true; expect(await service.check(ctx, `partner_${partnerId}`)).toMatchObject({ ok: false }); expect((await one(`partner_${partnerId}`)).state).toBe('trouble');
    await db.query(`update o_exchange_connection set last_pull_at = last_pull_at - interval '2 hours' where id = $1`, [partnerId]); expect(await job.collectDue()).toEqual({ collected: 0, failed: 1 }); expect(await job.collectDue()).toEqual({ collected: 0, failed: 0 });
    await expect(service.check(ctx, 'sms')).rejects.toThrow('has no check');
  });

  it('lists the routes, what was sent and what failed, each failure with an owner until somebody handles it', async () => {
    const { runAction } = await import('../../src/platform/actions.js'); await import('../../src/modules/integrations/routes-register.js'); await import('../../src/modules/integrations/sent.js'); await import('../../src/modules/integrations/failures.js');
    const run = async <T>(name: string, input: Record<string, unknown> = {}) => (await runAction(ctx, name, input)) as T;
    const routes = (await run<{ routes: Array<{ receiver: string; status: string }> }>('list_outside_routes')).routes;
    expect(routes.find((r) => r.receiver === 'ZZTEST Health Plan')).toBeTruthy(); expect(routes.every((r) => ['not_offered', 'planned', 'pending', 'test', 'production'].includes(r.status))).toBe(true);
    expect((await run<{ items: unknown[] }>('list_sent_items')).items).toBeInstanceOf(Array);
    await db.query(`insert into outbox_message (agency_id, channel, "to", body, status, error, created_at) values ($1,'sms','+18055550111','ZZTEST','failed','The number +1 805 555 0111 is not valid', $2)`, [ctx.agency.id, new Date()]);
    const failed = async () => (await run<{ items: Array<{ source: string; ref: string; why: string; owner: string }> }>('list_failed_sends')).items.filter((x) => x.source === 'message');
    const mine = (await failed())[0]!; expect(mine.owner).toBe('Avery Admin'); expect(mine.why).not.toContain('555');
    await run('assign_failed_send', { source: mine.source, ref: mine.ref, user_id: ctx.user.id }); await run('set_failure_owner', { user_id: ctx.user.id });
    const before = (await failed()).length; await run('settle_failed_send', { source: mine.source, ref: mine.ref, note: 'ZZTEST called instead' }); expect(await failed()).toHaveLength(before - 1);
  });

});
