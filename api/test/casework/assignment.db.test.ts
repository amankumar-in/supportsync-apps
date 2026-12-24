// Changing the care manager of a case: candidates, the handoff note, the open tasks and the request a member makes.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('care team', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let actions: typeof import('../../src/platform/actions.js');
  let admin: Ctx; let ana: Ctx; let ben: Ctx; let memberId = ''; let episodeId = '';

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js');
    db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); actions = await import('../../src/platform/actions.js');
    await import('../../src/modules/casework/assignment.js');
    const { runMigrations } = await import('../../src/db/migrate.js'); const { syncObjectTables } = await import('../../src/platform/ddl.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    await runMigrations(); await syncObjectTables();
    const slug = `zztest-team-${Date.now()}`;
    const agency = await createAgency({ name: 'ZZTEST Team Agency', slug, timezone: 'America/Los_Angeles' });
    const [row] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [agency.id]);
    const person = async (name: string): Promise<Ctx> => {
      const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.agency_admin!, name, email: `${name.split(' ')[0]!.toLowerCase()}@${slug}.test`, password: 'violet-Harbor-lamp-1!' });
      const [m] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agency.id, id]);
      const [role] = await db.query<{ permissions: string[] }>(`select permissions from role where id = $1`, [agency.roles.agency_admin!]);
      return { user: { id, name, email: `${id}@${slug}.test` }, agency: row!, membership: { id: m!.id, role_id: agency.roles.agency_admin!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles.agency_admin!, key: 'agency_admin', name: 'Agency admin', permissions: role!.permissions }, can: () => true } as unknown as Ctx;
    };
    admin = await person('Avery Admin'); ana = await person('Ana First'); ben = await person('Ben Second');
    const program = await engine.createRecord(admin, 'program', { name: 'ZZTEST ECM team', type: 'ecm' }, { system: true });
    memberId = (await engine.createRecord(admin, 'member', { first_name: 'Zztest', last_name: 'Moved', date_of_birth: '1980-02-02' }, { system: true })).id;
    episodeId = (await engine.createRecord(admin, 'episode', { member_id: memberId, program_id: program.id, stage: 'outreach', care_manager_id: ana.user.id }, { system: true })).id;
    await engine.createRecord(admin, 'task', { subject: 'ZZTEST call', member_id: memberId, episode_id: episodeId, assignee_id: ana.user.id }, { system: true });
  });
  afterAll(async () => { await db?.pool.end(); });

  it('needs a handoff note, moves the open tasks and asks the new lead to take on the case', async () => {
    const { people } = await actions.runAction(admin, 'list_care_manager_choices', { episode_id: episodeId }) as { people: Array<{ user_id: string; cases: number; in_program: boolean }> };
    expect(people.find((p) => p.user_id === ana.user.id)).toMatchObject({ cases: 1, in_program: true });
    await expect(actions.runAction(admin, 'assign_case', { episode_id: episodeId, role: 'lead', user_id: ben.user.id })).rejects.toThrow(/Enter notes for the new care manager/);
    const done = await actions.runAction(admin, 'assign_case', { episode_id: episodeId, role: 'lead', user_id: ben.user.id, note: 'Speaks Spanish; mornings' }) as { moved: number };
    expect(done.moved).toBeGreaterThan(0);
    expect(await db.query(`select 1 from o_task where episode_id = $1 and assignee_id = $2 and status <> 'done' and deleted_at is null`, [episodeId, ana.user.id])).toHaveLength(0);
    expect(await db.query(`select 1 from o_task where source_key = $1`, [`episode:${episodeId}:acknowledge:${ben.user.id}`])).toHaveLength(1);
    await expect(actions.runAction(admin, 'assign_case', { episode_id: episodeId, role: 'backup', user_id: ben.user.id })).rejects.toThrow(/cannot also be the backup/);
  });

  it('gives the supervisor a task when the member asks for a change', async () => {
    await actions.runAction(admin, 'request_care_manager_change', { episode_id: episodeId, wants: 'provider', note: 'ZZTEST wants another provider' });
    expect(await db.query(`select 1 from o_task where source_key = $1 and subject like '%tell the health plan%'`, [`episode:${episodeId}:change-request:provider`])).toHaveLength(1);
  });
});
