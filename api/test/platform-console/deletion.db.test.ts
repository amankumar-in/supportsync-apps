// The end of an agreement: nothing is deleted without the agency's choice, its checked export and a second Operator; a legal hold wins; the
// certificate waits for every outside service and the backups. Every person and agency is fictional.
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('deleting an agency’s data', () => {
  let app: any; let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let del: typeof import('../../src/modules/platform-console/tenants/deletion.js'); let closing: typeof import('../../src/modules/platform-console/tenants/closing.js'); let clock: typeof import('../../src/lib/clock.js'); let dates: typeof import('../../src/lib/agency-date.js'); let agencies: typeof import('../../src/lib/agencies.js');
  const dir = mkdtempSync(path.join(tmpdir(), 'zz-delete-')); const run = Date.now(); const one: any = { user: { id: `zz-op-1-${run}`, name: 'ZZTEST Operator One', email: 'one@example.test' }, ip: '', scopeAgencyId: null, can: () => true, keys: new Set() }; const two: any = { ...one, user: { id: `zz-op-2-${run}`, name: 'ZZTEST Operator Two', email: 'two@example.test' } };
  const act = async (ctx: Ctx, name: string, input: unknown = {}) => (await (await import('../../src/platform/actions.js')).runAction(ctx, name, input)) as any; const n = async (sql: string, p: unknown[]) => (await db.query(sql, p)).length;
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', UPLOAD_DIR: dir });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); await (await import('../../src/db/migrate.js')).runMigrations(); app = await (await import('../../src/app.js')).buildApp({ logger: false }); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    del = await import('../../src/modules/platform-console/tenants/deletion.js'); closing = await import('../../src/modules/platform-console/tenants/closing.js'); clock = await import('../../src/lib/clock.js'); dates = await import('../../src/lib/agency-date.js'); agencies = await import('../../src/lib/agencies.js');
  }, 120_000);
  afterAll(async () => { clock?.setClockOffset(0); await app?.close(); await db?.pool.end().catch(() => undefined); });

  /** An agency with an administrator, a care manager and two members, each with a document. */
  async function made(key: string) {
    const slug = `zztest-del-${key}-${run}`; const name = `ZZTEST Delete ${key} ${run}`; const a = await agencies.createAgency({ name, slug, timezone: 'America/Los_Angeles' }); const { ctxForUser } = await import('../../src/modules/reports/store.js');
    const person = async (who: string, role: string) => (await ctxForUser(a.id, await agencies.addUserToAgency({ agencyId: a.id, roleId: a.roles[role]!, name: `ZZTEST ${who}`, email: `${who}@${slug}.test`, password: 'violet-Harbor-lamp-1!' })))!; const admin = await person('admin', 'agency_admin'); const cm = await person('cm', 'care_manager');
    const { createDocumentFromBuffer } = await import('../../src/modules/documents/files.js'); const members: string[] = []; for (const last of ['Held', 'Free']) { const id = (await engine.createRecord(admin, 'member', { first_name: 'ZZTEST', last_name: last, date_of_birth: '1980-01-01', spoken_language: 'english' })).id; members.push(id); await engine.createRecord(admin, 'allergy', { member_id: id, allergen: 'Dust', status: 'active' }); await createDocumentFromBuffer(admin, Buffer.from(`${key} ${last}`), { name: `${last}.txt`, mime: 'text/plain', memberId: id }); }
    return { id: a.id, name, admin, cm, held: members[0]!, free: members[1]! };
  }
  /** Closed, with the agency's own words where `say` does not leave them out. */
  async function closed(a: Awaited<ReturnType<typeof made>>, keepDays?: number) {
    const today = dates.dayIn('America/Los_Angeles'); await closing.startClosing(one, a.id, { reason: 'Contract ended', last_day: today }); const [x] = await db.query<{ id: string }>(`insert into data_export (agency_id, kind, state, parts, requested_at, finished_at) values ($1, 'agency', 'ready', $2, $3, $3) returning id`, [a.id, ['records', 'documents', 'health', 'audit'], clock.now()]);
    await expect(act(a.cm, 'instruct_agreement_end', { choice: 'return' })).rejects.toThrow(); await expect(act(a.cm, 'confirm_final_export', { export_id: x!.id, checked: true })).rejects.toThrow(); expect((await act(a.cm, 'show_agreement_end')).ending).toBeNull();
    await expect(act(a.admin, 'confirm_final_export', { export_id: x!.id, checked: false })).rejects.toThrow(); await act(a.admin, 'confirm_final_export', { export_id: x!.id, checked: true }); await act(a.admin, 'instruct_agreement_end', { choice: 'return', keep_until: keepDays ? dates.addDays(today, keepDays) : null });
    expect((await act(a.admin, 'show_agreement_end')).ending).toMatchObject({ choice: 'return', choice_by: 'ZZTEST admin', export_to: 'ZZTEST admin' }); await expect(del.askDeletion(one, a.id, 'Too early')).rejects.toThrow('not closed');
    clock.setClockOffset(2 * 86_400_000); await closing.runClosings(); await closing.cutConnections(one, a.id); await closing.finishClosing(one, a.id, a.name);
  }
  const names = async (agencyId: string) => { const out: string[] = []; for (const t of await db.query<{ t: string }>(`select c.relname as t from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attname = 'agency_id' and not a.attisdropped where c.relkind = 'r' and c.relnamespace = 'public'::regnamespace and c.relname not in ('pc_deletion', 'pc_audit')`)) if (await n(`select 1 from "${t.t}" where agency_id = $1 limit 1`, [agencyId])) out.push(t.t); return out; };

  it('deletes everything of one agency after the choice, the export and a second Operator, and nothing of another', async () => {
    const a = await made('a'); const b = await made('b'); try {
      await closed(a, 20); await expect(del.askDeletion(one, a.id, 'Agreement ended')).rejects.toThrow('asked to keep its records until'); clock.setClockOffset(22 * 86_400_000);
      // The administrator also works for the other agency, so that account stays; the care manager's goes.
      const [role] = await db.query<{ id: string }>(`select id from role where agency_id = $1 and key = 'agency_admin'`, [b.id]); await db.query(`insert into membership (user_id, agency_id, role_id, status) values ($1, $2, $3, 'active')`, [a.admin.user.id, b.id, role!.id]);
      const { id } = await del.askDeletion(one, a.id, 'Agreement ended'); await expect(del.askDeletion(two, a.id, 'Agreement ended')).rejects.toThrow('already requested'); await expect(del.decideDeletion(one, id, { approve: true, name: a.name })).rejects.toThrow('Another Operator'); await expect(del.decideDeletion(two, id, { approve: true, name: 'wrong' })).rejects.toThrow('exactly'); await del.runDeletion(id); expect(await names(a.id)).toContain('o_member');
      expect(existsSync(path.join(dir, a.id))).toBe(true); const before = await names(b.id); await del.decideDeletion(two, id, { approve: true, name: a.name }); await del.runDeletion(id); const d = await del.getDeletion(id); expect(d.problem).toBeNull(); expect(d).toMatchObject({ state: 'deleted', kept: [], files: 2, approved_by_name: 'ZZTEST Operator Two' }); expect(d.counts).toMatchObject({ Members: 2, Documents: 2, 'Accounts of staff and members': 1 }); expect(d.counts['Audit trail entries']).toBeGreaterThan(0);
      expect(await names(a.id)).toEqual([]); expect(await n(`select 1 from agency where id = $1`, [a.id])).toBe(0); expect(existsSync(path.join(dir, a.id))).toBe(false); expect(await n(`select 1 from "user" where id = $1`, [a.cm.user.id])).toBe(0); expect(await n(`select 1 from account where user_id = $1`, [a.cm.user.id])).toBe(0); expect(await n(`select 1 from "user" where id = $1`, [a.admin.user.id])).toBe(1);
      expect(await names(b.id)).toEqual(before); expect(await n(`select 1 from o_member where agency_id = $1`, [b.id])).toBe(2); expect(existsSync(path.join(dir, b.id))).toBe(true);
    } finally { clock.setClockOffset(0); }
  }, 120_000);

  it('leaves out what a legal hold keeps, names the hold, and finishes when it has ended', async () => {
    const a = await made('h'); try {
      const hold = await engine.createRecord(a.admin, 'legal_hold', { matter: 'ZZTEST Subpoena', scope: 'member', member_id: a.held, ordered_by: 'Counsel', reason: 'ZZTEST', placed_on: dates.dayIn('America/Los_Angeles') }, { system: true }); await closed(a); const { id } = await del.askDeletion(one, a.id, 'Agreement ended'); await del.decideDeletion(two, id, { approve: true, name: a.name }); await del.runDeletion(id);
      const d = await del.getDeletion(id); expect(d.problem).toBeNull(); expect(d.state).toBe('held'); expect(d.kept).toEqual([expect.objectContaining({ hold_id: hold.id, matter: 'ZZTEST Subpoena' })]); expect(d.kept[0]!.records).toBeGreaterThanOrEqual(3); expect(d.files).toBe(1);
      expect((await db.query<{ id: string }>(`select id from o_member where agency_id = $1`, [a.id])).map((r) => r.id)).toEqual([a.held]); expect(await n(`select 1 from o_allergy where agency_id = $1`, [a.id])).toBe(1); expect(await n(`select 1 from o_document where agency_id = $1`, [a.id])).toBe(1); await expect(del.signCertificate(one, id, { name: one.user.name, title: 'Privacy Officer' })).rejects.toThrow('not deleted');
      // A run while the hold stands keeps the same records.
      await del.resumeDeletion(one, id); await del.runDeletion(id); expect((await del.getDeletion(id)).state).toBe('held'); expect(await n(`select 1 from o_member where agency_id = $1`, [a.id])).toBe(1);
      await del.endHold(one, id, hold.id, { reference: 'L-9', reason: 'Case closed' }); await del.resumeDeletion(one, id); await del.runDeletion(id); const e = await del.getDeletion(id); expect(e.problem).toBeNull(); expect(e).toMatchObject({ state: 'deleted', files: 2 }); expect(e.counts.Members).toBe(2); expect(await names(a.id)).toEqual([]);
    } finally { clock.setClockOffset(0); }
  }, 120_000);

  it('signs a certificate only by a named person, after every outside service and the backups', async () => {
    const service = '00000000-0000-4000-8000-0000000000d1'; await db.query(`insert into pc_processor (id, service, provider, name, purpose, countries, data, approved_at, approved_by_name, created_at, updated_at) values ($1, 'monitoring', $2, 'ZZTEST Watcher', 'ZZTEST', '{US}', '{staff}', now(), 'ZZTEST', now(), now()) on conflict (id) do update set removed_at = null`, [service, `zz-${run}`]); const a = await made('c'); try {
      await closed(a); const { id } = await del.askDeletion(one, a.id, 'Agreement ended'); await del.decideDeletion(two, id, { approve: true, name: a.name }); await del.runDeletion(id); const sign = (name: string) => del.signCertificate(two, id, { name, title: 'Chief Privacy Officer' }); await expect(sign(two.user.name)).rejects.toThrow('ZZTEST Watcher');
      const day = dates.dayIn('America/Los_Angeles', clock.now()); for (const p of (await del.getDeletion(id)).providers) await del.confirmProvider(one, id, p.id, { outcome: p.id === service ? 'deleted' : 'none', on: day, reference: 'T-1' }); await expect(sign(two.user.name)).rejects.toThrow('backup period'); const { until } = await del.recordBackups(one, id, { days: 35, months: 0 }); expect(until).toBe(dates.addDays(day, 35)); await expect(sign('Somebody Else')).rejects.toThrow('your own name'); await sign(two.user.name);
      const d = await del.getDeletion(id); expect(d).toMatchObject({ state: 'signed', signed_by_name: two.user.name, signed_title: 'Chief Privacy Officer' }); expect((await del.certificatePdf(id)).data.subarray(0, 4).toString()).toBe('%PDF'); const text = del.certificateText(d, { name: d.signed_by_name!, title: d.signed_title!, at: d.signed_at! }); for (const w of [a.name, 'ZZTEST Watcher', 'Members: 2', 'T-1', 'expires on']) expect(text).toContain(w); expect(text).not.toMatch(/Held|Free/);
      await expect(del.confirmProvider(one, id, service, { outcome: 'none', on: day })).rejects.toThrow('already done'); await del.recordSent(one, id, { to: 'ZZTEST admin', on: day });
    } finally { clock.setClockOffset(0); await db.query(`delete from pc_processor where id = $1`, [service]); }
  }, 120_000);

  it('asks for an Operator on every address', async () => { for (const [m, u] of [['GET', '/api/console/deletions'], ['GET', '/api/console/deletions/00000000-0000-4000-8000-000000000001/certificate'], ['POST', '/api/console/deletions/00000000-0000-4000-8000-000000000001/decide']]) expect((await app.inject({ method: m, url: u, ...(m === 'POST' ? { payload: {} } : {}) })).statusCode).toBe(401); });
});
