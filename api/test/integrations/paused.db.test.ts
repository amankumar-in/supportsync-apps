// While SupportSync has a service off nothing leaves; what a person left waiting goes once when it is back; a fax goes only to a number that was confirmed; and a call that was
// taken already is refused (PLAT-220, 222, 225, 228). Everything here is made up, and the fax service is held in memory.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('paused services', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let held: typeof import('../../src/modules/integrations/held.js'); let sw: typeof import('../../src/modules/platform-console/switches.js'); let calls: typeof import('../../src/modules/integrations/repeated-calls.js'); let clock: typeof import('../../src/lib/clock.js'); let app: any;
  let ctx: Ctx; let documentId = ''; const run = Date.now(); const sent = vi.fn(async (_: { to: string }) => ({ reference: 'FX1' }));
  const op: any = { user: { id: `zz-op-${run}`, name: 'ZZTEST Operator', email: 'op@example.test' }, ip: '', scopeAgencyId: null, can: () => true, keys: new Set() };
  const act = async (name: string, input: unknown = {}) => (await (await import('../../src/platform/actions.js')).runAction(ctx, name, input)) as any; const off = (on: boolean) => sw.setSwitch(op, 'fax', { agencyId: ctx.agency.id, on, reason: 'ZZTEST provider is down' });
  const file = async (name: string) => { const { createDocumentFromBuffer } = await import('../../src/modules/documents/files.js'); const { PDFDocument } = await import('pdf-lib'); const pdf = await PDFDocument.create(); pdf.addPage(); pdf.setTitle(name); return createDocumentFromBuffer(ctx, Buffer.from(await pdf.save()), { name, fileName: `${name}.pdf`, mime: 'application/pdf' } as any); };
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); await (await import('../../src/db/migrate.js')).runMigrations(); app = await (await import('../../src/app.js')).buildApp({ logger: false }); await app.ready();
    held = await import('../../src/modules/integrations/held.js'); sw = await import('../../src/modules/platform-console/switches.js'); calls = await import('../../src/modules/integrations/repeated-calls.js'); clock = await import('../../src/lib/clock.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const agency = await createAgency({ name: 'ZZTEST Paused', slug: `zztest-paused-${run}`, timezone: 'America/Los_Angeles' });
    const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.agency_admin!, name: 'Avery Admin', email: `avery@zz${run}.test`, password: 'violet-Harbor-lamp-1!' });
    await db.query(`update agency set settings = coalesce(settings, '{}'::jsonb) || $2::jsonb where id = $1`, [agency.id, JSON.stringify({ platform: { kind: 'production', baaReference: 'ZZ-1', goAhead: { reference: 'ZZ-1', by: 'ZZTEST', at: '2026-12-01' } } })]);
    ctx = (await (await import('../../src/modules/reports/store.js')).ctxForUser(agency.id, id))!; (await import('../../src/modules/documents/fax.js')).setFaxAdapter({ name: 'zz', connected: true, status: () => ({ connected: true, label: 'zz', detail: '' }), send: sent as any }); await (await import('../approve-service.js')).approveService('fax', 'zz');
    const org = await engine.createRecord(ctx, 'organization', { name: 'ZZTEST Clinic' }); await engine.createRecord(ctx, 'partner_route', { organization_id: org.id, kind: 'fax', value: '(805) 555-0142', confirmed_with: 'ZZTEST Front desk', confirmed_on: '2026-12-01' }); documentId = String((await file('ZZTEST letter')).id);
  }, 180_000);
  afterAll(async () => { await app?.close(); await db?.pool.end(); });
  const fax = { recipient: 'ZZTEST Clinic', number: '805-555-0142' };

  it('faxes only to a number that was confirmed', async () => {
    await expect(act('fax_document', { document_id: documentId, recipient: 'Somebody', number: '805-555-0199' })).rejects.toThrow(/not recorded/); expect(sent).not.toHaveBeenCalled();
    expect((await act('list_fax_numbers')).numbers).toMatchObject([{ name: 'ZZTEST Clinic', number: '(805) 555-0142', plan: false }]);
  });

  it('stops at the door while the service is off, keeps what is left waiting, and sends it once when it is back', async () => {
    await off(true); const asked = { document_id: documentId, ...fax }; const no = await act('fax_document', asked).catch((e) => e); expect(no).toMatchObject({ statusCode: 503, code: 'switched_off', details: { waits: 'fax_document' } }); expect(no.message).toContain('ZZTEST provider is down');
    expect((await act('list_paused_services')).paused).toMatchObject([{ key: 'fax', name: 'Fax' }]); await expect(act('wait_to_send', { action: 'cancel_waiting_send', input: {} })).rejects.toThrow(/cannot wait/);
    const { id } = await act('wait_to_send', { action: 'fax_document', input: asked }); expect((await act('wait_to_send', { action: 'fax_document', input: asked })).id).toBe(id);
    expect(await held.releaseHeld(ctx.agency.id)).toBe(0); expect(sent).not.toHaveBeenCalled(); await off(false); expect(await held.releaseHeld(ctx.agency.id)).toBe(1); expect(await held.releaseHeld(ctx.agency.id)).toBe(0);
    expect(sent).toHaveBeenCalledTimes(1); expect((await act('list_waiting_sends')).sends[0]).toMatchObject({ id, state: 'sent', mine: true }); expect((await db.query(`select 1 from o_document_send where agency_id = $1 and document_id = $2`, [ctx.agency.id, documentId])).length).toBe(1);
    // The input held what was sent; it is not kept afterwards.
    expect(await db.query(`select input from held_send where id = $1`, [id])).toEqual([{ input: {} }]); await expect(act('wait_to_send', { action: 'fax_document', input: asked })).rejects.toThrow(/back on/);
  });

  it('does not send what was canceled, what waited too long, or what the person may no longer send', async () => {
    const [a, b, c] = [String((await file('ZZTEST a')).id), String((await file('ZZTEST b')).id), String((await file('ZZTEST c')).id)]; await off(true); const wait = async (d: string) => (await act('wait_to_send', { action: 'fax_document', input: { document_id: d, ...fax } })).id as string; const first = await wait(a); const second = await wait(b); const third = await wait(c);
    await act('cancel_waiting_send', { id: first }); await db.query(`update held_send set asked_at = asked_at - interval '8 days' where id = $1`, [second]); await db.query(`update held_send set user_id = 'nobody' where id = $1`, [third]); await off(false); sent.mockClear(); expect(await held.releaseHeld(ctx.agency.id)).toBe(0); expect(sent).not.toHaveBeenCalled();
    expect((await db.query<{ state: string }>(`select state from held_send where id = any($1::uuid[]) order by array_position($1::uuid[], id)`, [[first, second, third]])).map((r) => r.state)).toEqual(['cancelled', 'expired', 'failed']);
  });

  it('does not turn a second try into a send to somebody else', async () => {
    const [before] = await db.query<{ id: string }>(`select id from o_document_send where agency_id = $1 and document_id = $2`, [ctx.agency.id, documentId]);
    await expect(engine.createRecord(ctx, 'document_send', { document_id: documentId, destination: 'ZZTEST Other', route: 'mail', retry_of_id: before!.id, retry_reason: 'ZZTEST again' }, { system: true })).rejects.toThrow(/cannot change the receiver/);
  });

  it('refuses a call from outside that was taken already, and one of a phone call that must be over', async () => {
    expect(await calls.takenBefore('zz', String(run))).toBe(false); await calls.markTaken('zz', String(run)); expect(await calls.takenBefore('zz', String(run))).toBe(true); expect(await calls.takenBefore('zz', `${run}x`)).toBe(false);
    expect(await calls.callIsOver(`CA${run}`)).toBe(false); expect(await calls.callIsOver(`CA${run}`)).toBe(false); clock.setClockOffset(5 * 3_600_000); try { expect(await calls.callIsOver(`CA${run}`)).toBe(true); } finally { clock.setClockOffset(0); } expect(await calls.callIsOver(undefined)).toBe(true);
  });
});
