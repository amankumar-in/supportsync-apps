// Demo and practice agencies send nothing outside, whatever is connected. Every door is tried with a service that is connected (and only counts), once for an agency that was
// never given a kind, once for a demo, and once for a real one, which must get through. Everyone is fictional.
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const files = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(d, e.name)) : e.name.endsWith('.ts') ? [join(d, e.name).replaceAll('\\', '/')] : []));
describe('the doors to the outside', () => {
  // A new file that opens a connection fails here until it asks, or is listed with the reason why it does not have to.
  const ASKS = ['modules/developer/webhooks.ts', 'modules/exchange/sftp.ts', 'modules/edi/adapter.ts', 'modules/workflow/actions.ts', 'modules/immunizations/registry.ts', 'modules/messaging/sender.ts', 'modules/billing/claims.ts', 'modules/eligibility/service.ts', 'modules/documents/fax.ts', 'modules/edi/https-upload.ts', 'modules/billing/status-inquiry.ts', 'modules/visits/phone-line.ts', 'modules/documents/sign-identity.ts', 'modules/documents/sealer.ts', 'modules/scheduling/voice.ts'];
  const REASON: Record<string, string> = {
    'auth/sso-protocols.ts': 'the agency’s own identity provider, asked who a staff member is: no member, plan or partner is reached',
    'modules/exchange/ftps.ts': 'only exchange/sftp.ts calls it, which asks',
    'modules/messaging/adapters.ts': 'only messaging/sender.ts calls it, which asks', 'modules/billing/transports.ts': 'only billing/claims.ts calls it, which asks', 'modules/eligibility/transports.ts': 'only eligibility/service.ts calls it, which asks',
    'modules/assistant/provider.ts': 'the AI provider: no person or plan is reached; fictional records only without an agreement', 'modules/visits/speech.ts': 'our own speech server', 'modules/visits/media.ts': 'our own media server: takes somebody out of a visit or mutes them, by the ID of their seat', 'modules/planforms/library/watch.ts': 'looks whether a plan’s public form changed, sends nothing about anybody', 'modules/planforms/blanks.ts': 'fetches a plan’s public blank form, sends nothing',
    'modules/documents/clamav.ts': 'the virus check on our own server',
    'modules/scheduling/sync/google.ts': 'a staff member’s own calendar, connected by themselves', 'modules/scheduling/sync/microsoft.ts': 'as above', 'modules/scheduling/sync/caldav.ts': 'as above', 'modules/scheduling/sync/adapter.ts': 'as above',
    'modules/messaging/mail-providers.ts': 'a staff member’s own mailbox, connected by themselves, only read',
  };
  it('are all known, and each asks right before it opens', () => {
    const open = files('src').filter((f) => !f.includes('/scripts/')).filter((f) => /\bfetch\(|fetchImpl[^:\w]*= fetch|SftpClient\(|new Client\(|https?\.request\(|createTransport\(|new WebSocket\(|createConnection\(/.test(readFileSync(f, 'utf8'))).map((f) => relative('src', f).replaceAll('\\', '/'));
    expect(open.filter((f) => !ASKS.includes(f) && !REASON[f])).toEqual([]); for (const f of ASKS) expect(readFileSync(join('src', f), 'utf8'), f).toMatch(/beforeLeaving\(|reachesOutside\(/);
  });
});

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('a connected service', () => {
  let db: typeof import('../../src/db/client.js'); let sender: typeof import('../../src/modules/messaging/sender.js'); const slug = `zztest-out-${Date.now()}`; const agency: Record<'none' | 'demo' | 'practice' | 'real', string> = { none: '', demo: '', practice: '', real: '' }; const ctx: Record<string, any> = {};
  const net = vi.fn(async (_url: any, _init?: any) => new Response(JSON.stringify({ sid: 'SM1', request_id: 'RE1' }), { status: 200 })); const HELD = ['none', 'demo', 'practice'] as const;
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', TWILIO_ACCOUNT_SID: 'AC-test', TWILIO_AUTH_TOKEN: 'test', TWILIO_FROM: '+15555550111', ZEPTOMAIL_API_URL: 'https://api.zeptomail.example.test', ZEPTOMAIL_TOKEN: 'test', MAIL_FROM: 'test@example.test' });
    db = await import('../../src/db/client.js'); await import('../../src/app.js'); sender = await import('../../src/modules/messaging/sender.js'); const { createAgency } = await import('../../src/lib/agencies.js'); const { patchPlatformInfo } = await import('../../src/modules/platform-console/tenant-info.js'); const { systemCtx } = await import('../../src/modules/workflow/store.js');
    for (const k of ['none', 'demo', 'practice', 'real'] as const) { agency[k] = (await createAgency({ name: `ZZTEST ${k}`, slug: `${slug}-${k}` })).id; if (k !== 'none') await patchPlatformInfo(agency[k], k === 'real' ? { kind: 'production', baaReference: 'ZZTEST BAA' } : { kind: k, baaReference: 'ZZTEST BAA' }); ctx[k] = await systemCtx(agency[k]); }
  }, 120_000);
  beforeEach(() => { net.mockClear(); vi.stubGlobal('fetch', net); }); afterAll(async () => { vi.unstubAllGlobals(); for (const k of ['TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN', 'TWILIO_FROM', 'ZEPTOMAIL_TOKEN', 'ZEPTOMAIL_API_URL', 'MAIL_FROM']) delete process.env[k]; await db?.pool.end().catch(() => undefined); });
  const queue = async (id: string, channel: 'sms' | 'email', kind: string, meta: object = {}, user: string | null = null) => (await db.query<{ id: string }>(`insert into outbox_message (agency_id, channel, "to", to_address, subject, body, status, kind, meta, user_id, created_at) values ($1, $2, $3, $3, 'ZZTEST', 'ZZTEST body', 'queued', $4, $5, $6, now() - interval '1 minute') returning id`, [id, channel, channel === 'sms' ? '+15555550123' : 'zz@example.test', kind, JSON.stringify(meta), user]))[0]!.id;
  const send = async (id: string) => { for (let i = 0; i < 40; i++) { const [m] = await db.query<{ status: string; simulated: boolean | null; error: string | null }>(`select status, (meta->>'simulated')::boolean as simulated, error from outbox_message where id = $1`, [id]); if (m!.status !== 'queued') return m!; await sender.deliverDue(50, net as any); } throw new Error('never delivered'); };

  it('emails a demo agency’s listed test address for real, and nobody beside it', async () => {
    const { env } = await import('../../src/env.js'); env.MAIL_TEST_RECIPIENTS = ' Tester@Example.test ';
    const id = await queue(agency.demo, 'email', 'message'); await db.query(`update outbox_message set "to" = 'tester@example.test', to_address = 'tester@example.test', cc = '[{"name":"Other","address":"other@example.test"}]' where id = $1`, [id]);
    const m = await send(id); env.MAIL_TEST_RECIPIENTS = undefined; expect(m.simulated, String(m.error)).not.toBe(true);
    const call = net.mock.calls.find(([, i]) => String(i?.body).includes('tester@example.test'))!; expect(call).toBeTruthy(); expect(String(call[1]?.body)).not.toContain('other@example.test');
    const other = await send(await queue(agency.demo, 'email', 'message')); expect(other.simulated).toBe(true);
  });

  for (const channel of ['sms', 'email'] as const) it(`${channel}: simulated for a demo, whatever kind of message it is, and sent for a real agency`, async () => {
    // Invitations of members carry the staff mark; a demo agency must not send those either.
    for (const k of HELD) for (const [kind, meta] of [['message', {}], ['portal_invite', { staff: true }], ['visit_invite', { staff: true }], ['booking_confirmation', {}], ['help_reply', {}], ['password_reset', {}]] as const) { const m = await send(await queue(agency[k], channel, kind, meta)); expect([m.status, m.simulated], `${k} ${kind}: ${m.error}`).toEqual(['delivered', true]); }
    const mine = () => net.mock.calls.filter(([u, i]) => String(u).includes(channel === 'sms' ? 'twilio' : 'zeptomail') && /15555550123|zz@example\.test/.test(String(i?.body))).length; expect(mine()).toBe(0); // Rows that other test files left in the queue go out in the same round.
    // Texts leave only in production; elsewhere they stay in the simulator, whatever keys are there.
    const { env } = await import('../../src/env.js'); const was = env.NODE_ENV; if (channel === 'sms') { expect((await send(await queue(agency.real, channel, 'message'))).simulated).toBe(true); expect(mine()).toBe(0); env.NODE_ENV = 'production'; }
    try {
      // Without the vendor's agreement on record, nothing goes to a person (COMM-212, 244).
      const without = await send(await queue(agency.real, channel, 'message')); expect([without.status, mine()], String(without.error)).toEqual(['blocked', 0]); expect(without.error).toContain('not turned on');
      const { patchPlatformInfo, NO_AGREEMENTS } = await import('../../src/modules/platform-console/tenant-info.js');
      await patchPlatformInfo(agency.real, { agreements: { ...NO_AGREEMENTS, textVendorSignedOn: '2026-01-02', textRegisteredOn: '2026-01-02', textReviewedOn: '2026-01-02', emailVendorSignedOn: '2026-01-02' } });
      // Nor before the service itself is approved in the register (PLAT-192).
      const service = channel === 'sms' ? 'texting' : 'email'; const provider = channel === 'sms' ? 'twilio' : 'zeptomail'; await db.query(`delete from pc_processor where service = $1`, [service]); const unlisted = await send(await queue(agency.real, channel, 'message')); expect([unlisted.status, mine()]).toEqual(['blocked', 0]); expect(unlisted.error).toContain('not in the register'); await (await import('../approve-service.js')).approveService(service, provider);
      expect((await send(await queue(agency.real, channel, 'message'))).simulated).not.toBe(true); expect(mine()).toBe(1);
    } finally { env.NODE_ENV = was; await (await import('../../src/modules/platform-console/tenant-info.js')).patchPlatformInfo(agency.real, { agreements: undefined as never }); }
  });
  it('email: while it is held, no way to sign in and no setup step leaves for an address that is not listed', async () => {
    for (const k of ['demo', 'practice'] as const) for (const kind of ['staff_invitation', 'invitation', 'password_reset', 'onboarding']) expect((await send(await queue(agency[k], 'email', kind, { staff: true }))).simulated, `${k} ${kind}`).toBe(true);
    expect(net).not.toHaveBeenCalled();
  });
  it('a held password link is handed over only for somebody who signs in nowhere that sends real email', async () => {
    const { handOverLink } = await import('../../src/auth/held-link.js');
    const person = async (name: string, at: string[]) => { const id = `zz-${slug}-${name}`; await db.queryAs('test', `insert into \"user\" (id, name, email) values ($1, $2, $3)`, [id, `ZZTEST ${name}`, `${id}@example.test`]);
      for (const k of at) await db.query(`insert into membership (id, agency_id, user_id, role_id, status, created_at) select gen_random_uuid(), $1, $2, id, 'active', now() from role where agency_id = $1 limit 1`, [agency[k as 'demo'], id]); return id; };
    const made = await handOverLink(await person('held', ['demo'])); const token = new URL(made).searchParams.get('token')!;
    expect((await db.query(`select 1 from verification where identifier = $1`, [`reset-password:${token}`])).length).toBe(1);
    await expect(handOverLink(await person('both', ['demo', 'real']))).rejects.toThrow('cannot be shown');
  });
  it('fax, plan files, claims, eligibility, registry, calls: refused at the door', async () => {
    const { beforeLeaving } = await import('../../src/modules/platform-console/outside.js'); for (const door of ['call', 'fax', 'plan_files', 'claims', 'eligibility', 'registry', 'webhook', 'text', 'email'] as const) { for (const k of HELD) await expect(beforeLeaving(agency[k], door), `${k} ${door}`).rejects.toThrow('nothing was sent'); await expect(beforeLeaving(agency.real, door)).resolves.toBeUndefined(); }
    await expect(beforeLeaving('00000000-0000-4000-8000-000000000000', 'fax')).rejects.toThrow('nothing was sent');
  });
  it('fax: the connected service is not called', async () => {
    const fax = await import('../../src/modules/documents/fax.js'); const out = vi.fn(async () => ({ reference: 'FX1' })); fax.setFaxAdapter({ name: 'zz', connected: true, status: () => ({ connected: true, label: 'zz', detail: '' }), send: out }); const page = (id: string) => fax.faxAdapter().send({ agencyId: id, to: '8055550100', fileName: 'zz.pdf', data: Buffer.from('zz') });
    for (const k of HELD) await expect(page(agency[k])).rejects.toThrow('nothing was sent'); expect(out).not.toHaveBeenCalled(); await db.query(`delete from pc_processor where service = 'fax'`); await expect(page(agency.real)).rejects.toThrow('not in the register'); expect(out).not.toHaveBeenCalled(); await (await import('../approve-service.js')).approveService('fax', 'zz'); expect((await page(agency.real)).reference).toBe('FX1'); fax.setFaxAdapter(fax.notConnectedFax);
  });
  it('plan files: no connection to the plan’s server is opened, not even to look', async () => {
    const sftp = await import('../../src/modules/exchange/sftp.js'); const put = vi.fn(async () => undefined); const opened = vi.fn(async () => ({ list: async () => [], get: async () => Buffer.from(''), put, exists: async () => false, close: async () => undefined })); sftp.setSftpConnector(opened as any); process.env.EXCHANGE_SFTP_ZZ = 'zz';
    const row = (id: string) => ({ id: '00000000-0000-4000-8000-000000000001', agency_id: id, host: 'sftp.example.test', port: 22, username: 'zz', auth: 'password', secret_name: 'EXCHANGE_SFTP_ZZ', outbound_folder: 'in', inbound_folder: 'out' }) as any;
    for (const k of HELD) { await expect(sftp.pushFile(row(agency[k]), 'zz.txt', Buffer.from('zz'))).rejects.toThrow('nothing was sent'); await expect(sftp.pullFiles(ctx[k], row(agency[k]))).rejects.toThrow('nothing was sent'); } expect(opened).not.toHaveBeenCalled();
    await sftp.pushFile(row(agency.real), 'zz.txt', Buffer.from('zz')); expect(put).toHaveBeenCalledTimes(1); sftp.setSftpConnector(null);
  });
  it('claims, questions to payers and registry reports: the first check says simulated too', async () => {
    const { sendGate } = await import('../../src/modules/platform-console/send-gate.js'); for (const k of HELD) for (const what of ['claims', 'eligibility', 'plan_files', 'authorizations', 'immunizations'] as const) expect((await sendGate(ctx[k].agency, { what })).go, `${k} ${what}`).toBe('simulate');
  });
  it('webhooks: not called', async () => {
const { executeActions } = await import('../../src/modules/workflow/actions.js'); const { agencySetup } = await import('../../src/modules/workflow/store.js');
    const { query } = await import('../../src/db/client.js'); for (const k of [...HELD, 'real' as const]) await query(`insert into auto_destination (agency_id, name, url) values ($1, 'ZZTEST', 'https://hooks.example.test/zz')`, [agency[k]]);
    const run = async (k: 'none' | 'demo' | 'practice' | 'real') => (await executeActions([{ type: 'webhook', url: 'https://hooks.example.test/zz' }], { ctx: ctx[k], object: 'organization', record: { id: '00000000-0000-4000-8000-000000000002' }, scope: {} as any, options: {} as any, calendar: (await agencySetup(agency[k])).calendar, timezone: 'America/Los_Angeles', source: { kind: 'automation', key: 'zz', label: 'ZZTEST' } })).results[0]!;
    for (const k of HELD) { const r = await run(k); expect([r.status, r.detail], k).toEqual(['skipped', 'This agency holds fictional records only, so hooks.example.test was not called.']); } expect(net).not.toHaveBeenCalled(); expect((await run('real')).status).toBe('done'); expect(net).toHaveBeenCalledTimes(1);
  });
});
