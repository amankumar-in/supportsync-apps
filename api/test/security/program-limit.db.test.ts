// An agency that keeps its programs apart (MEMB-004, MEMB-139, MEMB-224). Every name is fictional.
import { randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('programs kept apart', () => {
  let db: typeof import('../../src/db/client.js');

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', UPLOAD_DIR: mkdtempSync(path.join(tmpdir(), 'ss-apart-')) });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
  }, 120_000);
  afterAll(async () => { if (db) await db.pool.end(); });

  it('changes nothing until it is on, and then closes the other program’s cases', async () => {
    const { createAgency } = await import('../../src/lib/agencies.js'); const { systemCtx } = await import('../../src/modules/workflow/store.js'); const engine = await import('../../src/platform/engine.js'); const { inAgency } = await import('../../src/db/scope.js');
    const agency = await createAgency({ name: 'ZZTEST Apart Agency', slug: `zztest-apart-${Date.now()}`, npi: '1234567893' });
    await inAgency(agency.id, async () => {
      const sys = await systemCtx(agency.id); const make = (object: string, data: Record<string, unknown>) => engine.createRecord(sys, object, data, { system: true, skipHooks: true });
      const person = async () => { const id = randomUUID(); await db.queryAs('test', `insert into \"user\" (id, name, email) values ($1, 'ZZTEST Staff', $2)`, [id, `${id}@zztest.example`]); await db.query(`insert into membership (id, agency_id, user_id, role_id, status, created_at) select gen_random_uuid(), $1, $2, id, 'active', now() from role where agency_id = $1 and key = 'intake_coordinator'`, [agency.id, id]); return id; };
      const me = await person(); const them = await person();
      const ours = await make('program', { name: 'ZZTEST Ours', type: 'ecm', staff_ids: [me] }); const theirs = await make('program', { name: 'ZZTEST Theirs', type: 'cs', staff_ids: [them] });
      const enrolled = async (first: string, program: string) => { const m = await make('member', { first_name: first, last_name: 'Zztest', date_of_birth: '1980-01-15', status: 'active' }); const e = await make('episode', { member_id: m.id, program_id: program, stage: 'enrolled' }); const t = await make('task', { subject: `ZZTEST call ${first}`, member_id: m.id, episode_id: e.id }); return { m: m.id, e: e.id, t: t.id }; };
      const mine = await enrolled('Alex', ours.id); const other = await enrolled('Sam', theirs.id);
      const as = (apart: boolean) => ({ ...sys, user: { ...sys.user, id: me }, system: false, role: { ...sys.role, key: 'intake_coordinator', record_access: 'all' as const, reach: undefined }, agency: { ...sys.agency, settings: { ...sys.agency.settings, programsApart: apart } }, can: (p: string) => !['setup.users', 'compliance.manage', 'billing.submit'].includes(p) && sys.can(p) });
      const seen = async (apart: boolean, object: string) => new Set((await engine.listRecords(as(apart), object, { pageSize: 50 })).records.map((r) => r.id));
      for (const [object, a, b] of [['member', mine.m, other.m], ['episode', mine.e, other.e], ['task', mine.t, other.t]] as const) {
        const off = await seen(false, object); expect([off.has(a), off.has(b)], `${object} off`).toEqual([true, true]);
        const on = await seen(true, object); expect([on.has(a), on.has(b)], `${object} on`).toEqual([true, false]);
      }
      await expect(engine.getRecord(as(true), 'member', other.m)).rejects.toThrow('not found');
      // A program that names who confirms identity: those roles merge its members, others do not (MEMB-231).
      const { mayMergeMembers } = await import('../../src/modules/members/steward.js');
      const who = { ...as(false), role: { ...as(false).role, id: 'role-of-mine' }, can: (p: string) => p === 'data.merge_members' };
      expect(await mayMergeMembers(who, [mine.m])).toBe(true);
      await db.query(`update o_program set steward_role_ids = '["role-of-another"]'::jsonb where id = $1`, [ours.id]);
      expect(await mayMergeMembers(who, [mine.m])).toBe(false);
      expect(await mayMergeMembers({ ...who, can: () => false, role: { ...who.role, id: 'role-of-another' } }, [mine.m])).toBe(true);
      // Being on the case opens it, whatever the program.
      await db.query(`update o_episode set care_manager_id = $2 where id = $1`, [other.e, me]);
      expect((await seen(true, 'member')).has(other.m)).toBe(true);
    });
  }, 60_000);
});
