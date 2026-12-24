// A new version brings new permissions. An agency made with an earlier version ends up with the same standard roles as a new one, and what an administrator took away stays away.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newForRole } from '../../src/modules/setup/standard-roles.js';
import { setupAgency, url } from './people.js';

describe('what a standard role gains', () => {
  it('is only what is new since the last offer', () => {
    const none = new Set<string>();
    expect(newForRole(['task.view', 'task.complete'], ['task.view'], null, none)).toEqual(['task.complete']);
    expect(newForRole(['task.view', 'task.complete', 'task.split'], ['task.view'], ['task.view', 'task.complete'], none)).toEqual(['task.split']);
    expect(newForRole(['note.view', 'note.delete'], ['note.view'], null, new Set(['note.delete']))).toEqual([]);
    // A role that may no longer edit tasks gets no new right to complete them.
    expect(newForRole(['task.view', 'task.edit', 'task.complete'], ['task.view'], null, new Set(['task.edit']))).toEqual([]);
  });
});

describe.skipIf(!url)('standard roles of an agency that is already there', () => {
  let s: Awaited<ReturnType<typeof setupAgency>>; let fresh: Awaited<ReturnType<typeof setupAgency>>; let complete: () => Promise<void>;
  const roles = async (id: string) => Object.fromEntries((await s.db.query<{ key: string; permissions: string[] }>(`select key, permissions from role where agency_id = $1 and system`, [id])).map((r) => [r.key, [...r.permissions].sort()]));
  const strip = (key: string, gone: string[]) => s.db.query(`update role set permissions = array(select p from unnest(permissions) p where not p = any($3)) where agency_id = $1 and key = $2`, [s.agency.id, key, gone]);
  const forget = () => s.db.query(`delete from role_offer where agency_id = $1`, [s.agency.id]);
  beforeAll(async () => { s = await setupAgency('Older roles'); fresh = await setupAgency('New roles'); await (await import('../../src/platform/ddl.js')).syncObjectTables(); complete = (await import('../../src/modules/setup/standard-roles.js')).completeStandardRoles; }, 120_000);
  afterAll(async () => { await s?.db.pool.end(); });

  it('are the same as those of a new agency after the start', async () => {
    for (const [key, gone] of [['care_manager', ['task.assign', 'task.complete', 'task.cancel']], ['clinician', ['note.delete', 'task.complete']], ['agency_admin', ['messaging.spanish_review', 'credentialing.read']], ['nurse', ['member.export']]] as const) await strip(key, [...gone]);
    expect((await roles(s.agency.id)).care_manager).not.toContain('task.complete'); await forget(); await complete();
    expect(await roles(s.agency.id)).toEqual(await roles(fresh.agency.id));
    const said = await s.db.query<{ summary: string }>(`select summary from audit_log where agency_id = $1 and object = 'role' and user_name = 'SupportSync'`, [s.agency.id]); expect(said).toHaveLength(1); expect(said[0]!.summary).toMatch(/^New permissions of this version were added to standard roles: .*Care Manager \(3 permissions\)/);
    await complete(); expect(await s.db.query(`select 1 from audit_log where agency_id = $1 and object = 'role' and user_name = 'SupportSync'`, [s.agency.id])).toHaveLength(1);
  });

  it('keep what an administrator took away, at the first start and at every later one', async () => {
    const roleId = s.agency.roles.care_manager!; const removal = async (gone: string) => { await strip('care_manager', [gone]); await s.db.query(`insert into audit_log (agency_id, user_name, at, action, object, record_id, summary, changes) values ($1, 'ZZTEST Admin', now(), 'setup', 'role', $2, 'Changed role Care Manager', $3)`, [s.agency.id, roleId, JSON.stringify({ permissions: { from: [gone], to: [] } })]); };
    await removal('task.assign'); await strip('care_manager', ['task.cancel']); await forget(); await complete();
    let now = (await roles(s.agency.id)).care_manager!; expect(now).not.toContain('task.assign'); expect(now).toContain('task.cancel');
    // Once offered, a permission that is gone was taken away, whoever did it and however.
    await strip('care_manager', ['task.cancel']); await complete(); now = (await roles(s.agency.id)).care_manager!; expect(now).not.toContain('task.cancel');
    // The way the page Roles and permissions keeps it.
    const admin = await s.person('Zed Zztest', 'agency_admin'); const org = await import('../../src/modules/setup/organization.js'); const before = await org.roleNow(admin, s.agency.roles.nurse!); await strip('nurse', ['task.complete']); await org.roleChanged(admin, s.agency.roles.nurse!, before);
    await forget(); await complete(); expect((await roles(s.agency.id)).nurse).not.toContain('task.complete');
  });

  it('leaves a role that the agency made itself alone', async () => {
    const [own] = await s.db.query<{ id: string }>(`insert into role (agency_id, key, name, permissions, record_access, system, created_at, updated_at) values ($1, 'custom_zz', 'ZZTEST own', '{task.view}', 'own', false, now(), now()) returning id`, [s.agency.id]);
    await complete(); expect((await s.db.query<{ permissions: string[] }>(`select permissions from role where id = $1`, [own!.id]))[0]!.permissions).toEqual(['task.view']);
  });

  it('hold each permission once after two starts, and a start brings back nothing that was taken away', async () => {
    const { START_STEPS } = await import('../../src/startup.js'); const last = START_STEPS.findIndex((x) => x.key === 'standard_roles'); const first = START_STEPS.findIndex((x) => x.key === 'module_permissions');
    const start = async () => { for (const step of START_STEPS.slice(first, last + 1)) await step.run(); };
    await start(); const gone: Array<[string, string]> = [['care_manager', 'authorization.link'], ['biller', 'eligibility.evidence'], ['care_manager', 'messaging.members']];
    for (const [key, p] of gone) await strip(key, [p]);
    // A role the agency made is changed by its administrator too: what is taken from it stays away.
    await s.db.query(`update role set permissions = '{eligibility.run,authorization.edit}' where agency_id = $1 and key = 'custom_zz'`, [s.agency.id]);
    await start(); await start(); const now = await roles(s.agency.id);
    for (const [key, p] of gone) if (now[key]) expect(now[key], `${key} ${p}`).not.toContain(p);
    expect((await s.db.query<{ permissions: string[] }>(`select permissions from role where agency_id = $1 and key = 'custom_zz'`, [s.agency.id]))[0]!.permissions).toEqual(['eligibility.run', 'authorization.edit']);
    expect(await s.db.query(`select key from role r where agency_id = any($1::uuid[]) and cardinality(permissions) <> (select count(distinct p) from unnest(permissions) p)`, [[s.agency.id, fresh.agency.id]])).toEqual([]);
  }, 120_000);
});
