// The one way out of a server that holds everything: the email of SupportSync's own sales workspace to people who asked about the product.
// Nothing of any other agency leaves by it. Everyone is fictional.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('email of the sales workspace', () => {
  let db: typeof import('../../src/db/client.js'); let sender: typeof import('../../src/modules/messaging/sender.js'); let outside: typeof import('../../src/modules/platform-console/outside.js');
  const was = { env: process.env.ENVIRONMENT, sales: process.env.SALES_EMAIL }; const slug = `zztest-sales-mail-${Date.now()}`;
  const agency = { sales: '', demoSales: '', demo: '', real: '', none: '' };
  const net = vi.fn(async (_url: any, _init?: any) => new Response(JSON.stringify({ request_id: 'RE1' }), { status: 200 }));
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', ZEPTOMAIL_API_URL: 'https://api.zeptomail.example.test', ZEPTOMAIL_TOKEN: 'test', MAIL_FROM: 'test@example.test' });
    db = await import('../../src/db/client.js'); await import('../../src/app.js'); sender = await import('../../src/modules/messaging/sender.js'); outside = await import('../../src/modules/platform-console/outside.js');
    const { createAgency } = await import('../../src/lib/agencies.js'); const { patchPlatformInfo } = await import('../../src/modules/platform-console/tenant-info.js');
    for (const k of Object.keys(agency) as Array<keyof typeof agency>) agency[k] = (await createAgency({ name: `ZZTEST ${k}`, slug: `${slug}-${k.toLowerCase()}` })).id;
    await patchPlatformInfo(agency.sales, { kind: 'production', company: true });
    await patchPlatformInfo(agency.demoSales, { kind: 'demo', company: true });
    await patchPlatformInfo(agency.demo, { kind: 'demo', baaReference: 'ZZTEST BAA' });
    await patchPlatformInfo(agency.real, { kind: 'production', baaReference: 'ZZTEST BAA' });
  }, 120_000);
  beforeEach(() => { net.mockClear(); vi.stubGlobal('fetch', net); });
  afterAll(async () => {
    vi.unstubAllGlobals(); for (const k of ['ZEPTOMAIL_TOKEN', 'ZEPTOMAIL_API_URL', 'MAIL_FROM']) delete process.env[k];
    if (was.env === undefined) delete process.env.ENVIRONMENT; else process.env.ENVIRONMENT = was.env;
    if (was.sales === undefined) delete process.env.SALES_EMAIL; else process.env.SALES_EMAIL = was.sales;
    // The two made-up sales workspaces stop being one, or the next test would take them for ours.
    for (const id of [agency.sales, agency.demoSales]) await db.query(`update agency set settings = settings #- '{platform,company}' where id = $1`, [id]).catch(() => undefined);
    await db?.pool.end().catch(() => undefined);
  });

  const send = async (id: string, to: string, kind: string, channel: 'sms' | 'email' = 'email') => {
    const [row] = await db.query<{ id: string }>(`insert into outbox_message (agency_id, channel, "to", to_address, subject, body, status, kind, meta, created_at) values ($1, $2, $3, $3, 'ZZTEST', 'ZZTEST body', 'queued', $4, '{}', now() - interval '1 minute') returning id`, [id, channel, to, kind]);
    for (let i = 0; i < 40; i++) { const [m] = await db.query<{ status: string; simulated: boolean | null; error: string | null }>(`select status, (meta->>'simulated')::boolean as simulated, error from outbox_message where id = $1`, [row!.id]); if (m!.status !== 'queued') return m!; await sender.deliverDue(50, net as any); }
    throw new Error('never delivered');
  };
  const sentTo = (address: string) => net.mock.calls.filter(([, i]) => String(i?.body).includes(address)).length;
  const KINDS = ['booking_code', 'booking_confirmation', 'reminder', 'message'];

  for (const [server, sales] of [['a server that holds everything, with SALES_EMAIL=on', true], ['a production server', false]] as const) it(`${server}: only the sales workspace's email reaches a real address`, async () => {
    if (sales) Object.assign(process.env, { ENVIRONMENT: 'staging', SALES_EMAIL: 'on' }); else { delete process.env.ENVIRONMENT; delete process.env.SALES_EMAIL; }
    for (const kind of KINDS) {
      const m = await send(agency.sales, `booker-${kind}@example.test`, kind); expect([m.simulated, sentTo(`booker-${kind}@`)], `${kind}: ${m.error}`).not.toEqual([true, 0]); expect(sentTo(`booker-${kind}@`), `${kind}: ${m.error}`).toBe(1);
    }
    // Every other agency is as it was: a demo stays in the simulator. A real agency is held on the held server, and on a production one still needs the email vendor's agreement.
    for (const k of ['demoSales', 'demo', 'none'] as const) for (const kind of KINDS) { const m = await send(agency[k], `other-${k.toLowerCase()}@example.test`, kind); expect(m.simulated, `${k} ${kind}: ${m.error}`).toBe(true); expect(sentTo(`other-${k.toLowerCase()}@`)).toBe(0); }
    const real = await send(agency.real, 'other-real@example.test', 'message'); expect(sentTo('other-real@'), String(real.error)).toBe(0);
    for (const k of Object.keys(agency) as Array<keyof typeof agency>) { expect(await outside.reachesOutside(agency[k], 'email'), k).toBe(k === 'sales' || (!sales && k === 'real')); if (sales) for (const door of ['text', 'claims', 'webhook', 'eligibility'] as const) expect(await outside.reachesOutside(agency[k], door), `${k} ${door}`).toBe(false); }
  });

  it('a held server without the setting sends nothing, also not for the sales workspace', async () => {
    process.env.ENVIRONMENT = 'staging'; delete process.env.SALES_EMAIL;
    const m = await send(agency.sales, 'quiet@example.test', 'booking_code'); expect(m.simulated, String(m.error)).toBe(true); expect(sentTo('quiet@')).toBe(0);
  });
});
