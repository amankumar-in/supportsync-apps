// Signature requests from preparing to the sealed copy. Fictional people.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
vi.hoisted(() => { Object.assign(process.env, { DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://localhost/none', BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' }); });

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('signature requests', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let esign: typeof import('../../src/modules/documents/esign.js'); let ctx: import('../../src/lib/context.js').Ctx; let ana: import('../../src/lib/context.js').Ctx; let agencyId: string;
  const make = (object: string, data: Record<string, unknown>) => engine.createRecord(ctx, object, data, { system: true });
  let serial = 0;
  const person = async (data: Record<string, unknown> = {}) => make('member', { first_name: 'ZZTEST', last_name: `Signer${++serial}`, date_of_birth: '1980-01-01', status: 'active', phone: '8055550142', email: `zz${serial}@example.test`, ...data });
  const template = (data: Record<string, unknown> = {}) => make('document_template', { name: `ZZTEST Letter ${++serial}`, kind: 'letter', status: 'active', body: 'I agree.', ...data });
  const signerOf = (m: any) => ({ kind: 'member' as const, name: `${m.first_name} ${m.last_name}`, email: m.email, phone: m.phone, member_id: m.id });
  const draft = async (m: any, signers = [signerOf(m)]) => esign.createRequest(ana, { templateId: (await template()).id as string, memberId: m.id, signers });
  const sent = (id: string) => db.query<any>(`select channel, "to", kind from outbox_message where related_id = $1 order by created_at`, [id]);

  beforeAll(async () => {
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); esign = await import('../../src/modules/documents/esign.js'); await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-esign-${Date.now()}`; const a = await createAgency({ name: 'ZZTEST Signing Agency', slug, timezone: 'America/Los_Angeles' }); agencyId = a.id; const add = (role: string, name: string) => addUserToAgency({ agencyId, roleId: a.roles[role]!, name, email: `${role}@${slug}.test`, password: 'violet-Harbor-lamp-42' });
    const { ctxForUser } = await import('../../src/modules/reports/store.js'); ana = (await ctxForUser(agencyId, await add('supervisor', 'Ana Ortiz')))!; ctx = await (await import('../../src/modules/workflow/store.js')).systemCtx(agencyId);
  }, 120_000);
  afterAll(async () => { await db?.pool.end().catch(() => undefined); });

  describe('who may be sent a message', () => {
    it('sends by the channel the member agreed to', async () => {
      const m = await person({ ok_text: true }); const r = await draft(m); const out = await esign.sendRequest(ana, r.id);
      expect(out.links[0]).toMatchObject({ delivered: true, url: null }); expect(await sent(r.id)).toMatchObject([{ channel: 'sms', to: '+18055550142' }]);
    });
    it('writes nothing and gives no link without permission', async () => {
      const m = await person(); const r = await draft(m); const out = await esign.sendRequest(ana, r.id);
      expect(out.links[0]).toMatchObject({ delivered: false, url: null }); expect(out.links[0]!.refused).toContain('has not agreed'); expect(out.links[0]!.refused).toContain('on paper'); expect(await sent(r.id)).toEqual([]);
      const [s] = await db.query<any>(`select id from sig_signer where request_id = $1`, [r.id]);
      await expect(esign.issueLink(ana, r.id, s.id)).rejects.toThrow('has not agreed'); await expect(esign.remind(ana, r.id)).rejects.toThrow('Nobody could be reminded');
    });
    it('stops everything under a safety hold, whatever was agreed', async () => {
      const m = await person({ ok_text: true, ok_email: true, safety_hold: true }); const r = await draft(m); const out = await esign.sendRequest(ana, r.id);
      expect(out.links[0]!.refused).toContain('safety hold'); expect(out.links[0]!.url).toBeNull(); expect(await sent(r.id)).toEqual([]);
    });
    it('asks a helper’s permission too', async () => {
      const m = await person({ ok_email: true }); const h = await make('member_contact', { member_id: m.id, first_name: 'ZZTEST', last_name: 'Helper', email: 'helper@example.test', may_sign: true, authority_verified_on: '2026-01-05' });
      const signer = { kind: 'helper' as const, name: 'ZZTEST Helper', email: 'helper@example.test', contact_id: h.id as string, member_id: m.id as string };
      const r = await draft(m, [signer as any]); expect((await esign.sendRequest(ana, r.id)).links[0]!.refused).toContain('has not agreed'); expect(await sent(r.id)).toEqual([]);
      await engine.updateRecord(ctx, 'member_contact', h.id as string, { may_receive_messages: true }, { system: true });
      const again = await draft(m, [signer as any]); expect((await esign.sendRequest(ana, again.id)).links[0]!.delivered).toBe(true);
    });
  });
});
