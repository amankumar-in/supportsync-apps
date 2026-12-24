// A fictional member whose address nobody may see: every list, search, report, read step, page of the server and export is asked, and the address must stand in none of them (COMP-155, 156, 158).
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import { fixture, type Fixture } from '../compliance/fixture.js';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
const unzip = (z: Buffer) => { const out: string[] = []; let i = 0; while (z.readUInt32LE(i) === 0x04034b50) { const size = z.readUInt32LE(i + 18); const start = i + 30 + z.readUInt16LE(i + 26) + z.readUInt16LE(i + 28); const data = z.subarray(start, start + size); out.push((z.readUInt16LE(i + 8) ? inflateRawSync(data) : data).toString('utf8')); i = start + size; } return out.join('\n'); };
describe.skipIf(!url)('a confidential address', () => {
  const MARK = 'Zqxhiddenlane'; const real = { street: `14 ${MARK}`, unit: 'B', city: `${MARK}ville`, state: 'CA', zip: '93499', location_notes: `Blue door at ${MARK}` };
  let f: Fixture; let app: FastifyInstance; let member: string; let helper: string; let place: string; let act: (ctx: Ctx, name: string, input?: Record<string, unknown>) => Promise<any>; const headers = new Map<Ctx, Record<string, string>>();
  const clean = (what: string, value: unknown) => { const words = typeof value === 'string' ? value : JSON.stringify(value) ?? ''; const at = words.toLowerCase().indexOf(MARK.toLowerCase()); expect(at < 0 ? null : `${what}: …${words.slice(Math.max(0, at - 120), at + 40)}`).toBeNull(); };
  beforeAll(async () => {
    process.env.UPLOAD_DIR = mkdtempSync(path.join(tmpdir(), 'zz-address-')); f = await fixture(url!); const { runAction } = await import('../../src/platform/actions.js'); act = (ctx, name, input = {}) => runAction(ctx, name, input);
    app = await (await import('../../src/app.js')).buildApp({ logger: false }); let n = 0;
    for (const ctx of [f.officer, f.worker]) { const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', headers: { 'x-forwarded-for': `10.8.0.${++n}`, origin: 'http://localhost:5173' }, payload: { email: ctx.user.email, password: 'violet-Harbor-lamp-1!' } }); headers.set(ctx, { cookie: r.cookies.map((c) => `${c.name}=${c.value}`).join('; '), 'x-agency-id': f.agencyId }); }
    const make = (object: string, input: Record<string, unknown>) => f.engine.createRecord(f.officer, object, input, { system: true, quiet: true } as never);
    // The address was on the record before the member asked, so the audit trail holds it too.
    member = (await make('member', { first_name: 'ZZTEST', last_name: 'Quietly', date_of_birth: '1980-01-01', phone: '8055550188', care_manager_id: f.worker.user.id, ...real, street: '1 Old Road' })).id;
    const program = (await make('program', { name: 'ZZTEST Program', type: 'ecm' })).id; await make('episode', { member_id: member, program_id: program, care_manager_id: f.worker.user.id, opened_on: '2026-11-01', enrolled_on: '2026-11-02', status: 'active' });
    await f.engine.updateRecord(f.backup, 'member', member, { street: real.street });
    helper = (await make('member_contact', { member_id: member, first_name: 'ZZTEST', last_name: 'Sister', relationship: 'sibling', lives_with: true, street: real.street, city: real.city, state: 'CA', zip: real.zip })).id;
    place = (await make('member_address', { member_id: member, kind: 'other', contact_name: 'ZZTEST Friend', street: real.street, city: real.city, state: 'CA', zip: real.zip, confidential: true })).id;
    await f.engine.updateRecord(f.backup, 'member', member, { confidential_address: true, confidential_reason: 'Asked by the member', mailing_street: 'PO Box 100', mailing_city: 'Lompoc', mailing_state: 'CA', mailing_zip: '93436' });
  }, 240_000);
  afterAll(async () => { await app?.close(); await f?.end(); });

  it('stands in no record, list, search, filter, sort order or history', async () => {
    for (const ctx of [f.officer, f.worker]) for (const [object, id] of [['member', member], ['member_contact', helper], ['member_address', place]] as const) {
      const r = await f.engine.getRecord(ctx, object, id); clean(object, r); expect(r._masked).toContain('street'); clean(`${object} history`, await f.engine.recordHistory(ctx, object, id));
      clean(`${object} list`, await f.engine.listRecords(ctx, object, {}));
      for (const options of [{ q: MARK }, { filters: [{ field: 'street', op: 'contains', value: MARK }] }, { filters: [{ field: 'city', op: 'eq', value: real.city }] }]) expect((await f.engine.listRecords(ctx, object, options as never)).records, `${object} ${JSON.stringify(options)}`).toHaveLength(0);
    }
    expect((await f.engine.getRecord(f.officer, 'member', member)).mailing_street).toBe('PO Box 100');
    const { runReport } = await import('../../src/modules/reports/run.js'); const { normalizeDefinition } = await import('../../src/modules/reports/library-parts.js');
    clean('report', await runReport({ ...f.officer, can: () => true } as Ctx, normalizeDefinition({ object: 'member', rows: [{ id: 'r', field: 'city' }], measures: [{ id: 'count', fn: 'count' }] } as never), { details: { pageSize: 100 } }));
  });

  it('stands in no answer of a read step or a page of the server that is asked about the member', async () => {
    const { allActions } = await import('../../src/platform/actions.js'); let asked = 0;
    for (const ctx of [f.officer, f.worker]) for (const a of allActions()) {
      if (a.effect !== 'read' || a.name === 'show_confidential_address') continue; const keys = Object.keys((a.input as any).shape ?? {});
      const inputs = [{ member_id: member }, ...(keys.includes('object') ? [{ object: 'member', id: member }, { object: 'member', record_id: member }] : []), ...(keys.includes('q') ? [{ q: MARK }, { q: 'Quietly' }] : []), ...(keys.includes('date') ? [{ date: '2026-12-22' }] : [])];
      for (const input of inputs) { const answer = await act(ctx, a.name, input).catch(() => null); if (answer !== null) { asked += 1; clean(a.name, answer instanceof Buffer ? answer.toString('latin1') : answer); } }
    }
    expect(asked).toBeGreaterThan(50);
    const { default: Fastify } = await import('fastify'); const paths = new Set<string>(); const list = Fastify({ pluginTimeout: 120_000 }); list.addHook('onRoute', (r) => { if ([r.method].flat().includes('GET') && r.url.startsWith('/api/')) paths.add(r.url); });
    await list.register((await import('@fastify/websocket')).default as any); await list.register((await import('@fastify/multipart')).default as any); await list.register((await import('../../src/platform/routes.js')).platformRoutes); await list.register((await import('../../src/routes/index.js')).moduleRoutes); await list.close(); let pages = 0;
    for (const ctx of [f.officer, f.worker]) for (const p of paths) {
      if (/\/(auth|console|public|live|events\/stream)\b|stream|socket/.test(p)) continue; const at = p.replace(':object', 'member').replace(/:(id|memberId|member|recordId)\b/, member); if (at.includes(':')) continue;
      const r = await app.inject({ method: 'GET', url: `${at}?q=Quietly&member_id=${member}&memberId=${member}`, headers: headers.get(ctx)! }).catch(() => null); if (r && r.statusCode < 400) { pages += 1; clean(at, r.rawPayload.toString('latin1')); }
    }
    expect(pages).toBeGreaterThan(80);
  }, 240_000);

  it('leaves in the agency export only in a file for the few who may see it', async () => {
    const ex = await import('../../src/modules/export/agency-export.js'); const { readBlob } = await import('../../src/modules/documents/storage.js');
    const { export_id: id } = await act(f.backup, 'request_data_export', { parts: ['records', 'health', 'audit'], reason: 'Yearly copy' }); await act(f.officer, 'decide_data_export', { export_id: id, approve: true });
    for (let i = 0; i < 20 && (await ex.exportOf(f.officer, id)).state === 'queued'; i += 1) await ex.exportUpkeep();
    const done = await ex.exportOf(f.officer, id); expect([done.state, done.problem]).toEqual(['ready', null]); const files = new Map<string, string>(); for (const x of done.files) files.set(x.name, unzip(await readBlob(f.agencyId, x.sha256)));
    expect(files.get('confidential-addresses.zip')).toContain(real.street); for (const [name, words] of files) if (name !== 'confidential-addresses.zip') clean(name, words); expect(files.get('records.zip')).toContain('Confidential');
    const without = { ...f.officer, can: (p: string) => p !== 'address.reveal' && f.officer.can(p) } as Ctx; expect((await act(without, 'list_data_exports')).exports[0].files.map((x: any) => x.name)).not.toContain('confidential-addresses.zip');
    await expect(ex.exportFile(without, id, 'confidential-addresses.zip')).rejects.toThrow('not found'); expect((await ex.exportFile(f.officer, id, 'confidential-addresses.zip')).data.length).toBeGreaterThan(100);
  }, 120_000);

  it('is shown to whoever holds the permission, after a reason, and the look is logged', async () => {
    await expect(act(f.worker, 'show_confidential_address', { member_id: member, reason: 'Home visit' })).rejects.toThrow();
    await expect(act(f.officer, 'show_confidential_address', { member_id: member, reason: ' ' })).rejects.toThrow();
    const shown = await act(f.officer, 'show_confidential_address', { member_id: member, reason: 'Home visit today' }); expect(shown.address).toContain(real.street); expect(shown.others).toHaveLength(2);
    const [line] = await f.db.query<{ user_id: string; reason: string }>(`select user_id, reason from audit_log where agency_id = $1 and object = 'member' and record_id = $2 and summary = 'Looked at the confidential address'`, [f.agencyId, member]); expect(line).toEqual({ user_id: f.officer.user.id, reason: 'Home visit today' });
  });

  it('is not changed or opened to everybody by a person without the permission', async () => {
    await expect(f.engine.updateRecord(f.worker, 'member', member, { street: '2 Guess Road' })).rejects.toThrow('confidential'); await expect(f.engine.updateRecord(f.worker, 'member', member, { confidential_address: false })).rejects.toThrow('cannot take this mark off');
    // Saving the rest of the form with the empty address leaves the address as it is.
    await f.engine.updateRecord(f.worker, 'member', member, { street: null, preferred_name: 'Quinn' }); expect((await f.get('member', member)).street).toBe(real.street);
    await expect(act(f.worker, 'change_confidential_address', { member_id: member, street: '3 New Way', city: 'Lompoc', state: 'CA', zip: '93436', reason: 'Moved' })).rejects.toThrow();
    await act(f.officer, 'change_confidential_address', { member_id: member, street: `3 ${MARK}`, city: 'Lompoc', state: 'CA', zip: '93436', reason: 'Moved' }); expect((await f.get('member', member)).street).toBe(`3 ${MARK}`); clean('member history', await f.engine.recordHistory(f.officer, 'member', member));
  });
});
