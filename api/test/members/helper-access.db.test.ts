// Helper access: proof, a second person's approval through the approvals list, the dates, and which Episodes it covers.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('helper access', () => {
  let db: typeof import('../../src/db/client.js');
  let engine: typeof import('../../src/platform/engine.js');
  let portal: typeof import('../../src/modules/portal/service.js');
  let access: typeof import('../../src/modules/portal/access.js');
  let approvals: typeof import('../../src/modules/workflow/approvals.js');
  let admin: Ctx; let second: Ctx;
  let memberId = ''; let helperId = ''; let openEpisode = ''; let privateEpisode = '';

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js');
    db = await import('../../src/db/client.js');
    engine = await import('../../src/platform/engine.js');
    portal = await import('../../src/modules/portal/service.js');
    access = await import('../../src/modules/portal/access.js');
    approvals = await import('../../src/modules/workflow/approvals.js');
    const { runMigrations } = await import('../../src/db/migrate.js');
    const { syncObjectTables } = await import('../../src/platform/ddl.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    const { ensureWorkflowTables } = await import('../../src/modules/workflow/store.js');
    await runMigrations();
    await syncObjectTables();
    await ensureWorkflowTables();
    const slug = `zztest-helpers-${Date.now()}`;
    const agency = await createAgency({ name: 'ZZTEST Helper Agency', slug, timezone: 'America/Los_Angeles' });
    const [row] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [agency.id]);
    const person = async (name: string): Promise<Ctx> => {
      const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.agency_admin!, name, email: `${name.split(' ')[0]!.toLowerCase()}@${slug}.test`, password: 'violet-Harbor-lamp-1!' });
      const [m] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agency.id, id]);
      return { user: { id, name, email: `${id}@${slug}.test` }, agency: row!, membership: { id: m!.id, role_id: agency.roles.agency_admin!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles.agency_admin!, key: 'agency_admin', name: 'Admin', record_access: 'all' }, permissions: new Set(), can: () => true, ip: 'test', userAgent: 'test' };
    };
    admin = await person('Avery Admin'); second = await person('Sasha Second');
    const program = await engine.createRecord(admin, 'program', { name: 'ZZTEST ECM', type: 'ecm' }, { system: true });
    memberId = (await engine.createRecord(admin, 'member', { first_name: 'Zztest', last_name: 'Helped', date_of_birth: '1980-02-02' }, { system: true })).id;
    helperId = (await engine.createRecord(admin, 'member_contact', { member_id: memberId, first_name: 'Hilda', last_name: 'Helped', relationship: 'sibling', may_discuss: true, may_schedule: true }, { system: true })).id;
    openEpisode = (await engine.createRecord(admin, 'episode', { member_id: memberId, program_id: program.id }, { system: true })).id;
    privateEpisode = (await engine.createRecord(admin, 'episode', { member_id: memberId, program_id: program.id, sensitive: true }, { system: true })).id;
  });
  afterAll(async () => { await db?.pool.end(); });

  const base = { scopes: ['appointments', 'todos'], basis: 'court_order', expires_on: '2099-01-01', proof: 'Court order seen' };

  it('refuses a grant without proof, with a past date, for the wrong basis, or naming a sensitive Episode', async () => {
    await expect(portal.saveGrant(admin, memberId, null, { ...base, contact_id: helperId, proof: '' })).rejects.toThrow(/Description of what you checked is required/);
    await expect(portal.saveGrant(admin, memberId, null, { ...base, contact_id: helperId, expires_on: '2000-01-01' })).rejects.toThrow(/after today/);
    await expect(portal.saveGrant(admin, memberId, null, { ...base, contact_id: helperId, basis: 'parent_guardian_of_minor' })).rejects.toThrow(/18 or older/);
    await expect(portal.saveGrant(admin, memberId, null, { ...base, contact_id: helperId, basis: 'member_choice' })).rejects.toThrow(/signed permission/);
    await expect(portal.saveGrant(admin, memberId, null, { ...base, contact_id: helperId, episodes: [privateEpisode] })).rejects.toThrow(/adult member chose/);
  });

  it('gives no access until a second person approves it, and no grant of access lets staff talk about care', async () => {
    const saved = await portal.saveGrant(admin, memberId, null, { ...base, contact_id: helperId, episodes: [openEpisode] });
    expect(saved.waiting).toBe(true);
    expect((await portal.mayBeTold(admin, memberId)).get(helperId)!.basis).toBe('none');
    const [request] = await db.query<{ id: string }>(`select id from approval_request where agency_id = $1 and record_id = $2 and status = 'pending'`, [admin.agency.id, helperId]);
    await expect(portal.approveGrant(admin, memberId, saved.id!)).rejects.toThrow(/You checked the proof, so someone else must approve it/);
    await approvals.decide(second, request!.id, 'approve');
    expect((await portal.mayBeTold(admin, memberId)).get(helperId)!.basis).toBe('none');
  });

  it('asks staff once to review a member whose parent’s access stopped at 18', async () => {
    const { remindEndingGrants } = await import('../../src/modules/portal/service.js');
    const [grant] = await db.query<{ id: string; member_id: string; basis: string }>(`select id, member_id, basis from portal_grant where revoked_at is null limit 1`);
    await db.query(`update portal_grant set basis = 'parent_guardian_of_minor' where id = $1`, [grant!.id]);
    await db.query(`update o_member set date_of_birth = '1990-01-01' where id = $1`, [grant!.member_id]);
    await remindEndingGrants(); await remindEndingGrants();
    expect(await db.query(`select 1 from o_task where source_key = $1`, [`turned_18:${grant!.member_id}`])).toHaveLength(1);
    await db.query(`update portal_grant set basis = $2 where id = $1`, [grant!.id, grant!.basis]);
  });

  it('asks staff to offer a child their own sign-in and to check a court order at 18, also for a birthday on 29 February', async () => {
    const { remindEndingGrants } = await import('../../src/modules/portal/service.js'); const { setClockOffset } = await import('../../src/lib/clock.js');
    const make = async (last: string, born: string) => (await db.query<{ id: string }>(`insert into o_member (agency_id, first_name, last_name, date_of_birth, status) values ($1, 'ZZTEST', $2, $3, 'active') returning id`, [admin.agency.id, last, born]))[0]!.id;
    const leap = await make('Leap', '2016-02-29'); const grown = await make('Grown', '2010-03-01'); const older = await make('Older', '2015-01-05');
    await db.query(`insert into portal_grant (agency_id, member_id, contact_id, scopes, basis, starts_on, expires_on, episodes, proof, created_by, created_by_name, created_at, updated_at) values ($1, $2, $3, '{todos}', 'court_order', '2026-01-01', '2029-01-01', '{}', 'ZZTEST', 'x', 'x', '2026-01-01', '2026-01-01')`, [admin.agency.id, grown, helperId]);
    const has = async (key: string) => (await db.query(`select 1 from o_task where source_key = $1`, [key])).length;
    try {
      setClockOffset(new Date('2028-02-27T20:00:00Z').getTime() - Date.now()); await remindEndingGrants(admin.agency.id); expect(await has(`own_login:${leap}`)).toBe(0);
      setClockOffset(new Date('2028-03-01T20:00:00Z').getTime() - Date.now()); await remindEndingGrants(admin.agency.id); await remindEndingGrants(admin.agency.id);
      expect([await has(`own_login:${leap}`), await has(`own_login:${older}`), await has(`turned_18_authority:${grown}`)]).toEqual([1, 0, 1]);
    } finally { setClockOffset(0); await db.query(`delete from portal_grant where member_id = $1`, [grown]); }
  });

  it('keeps a sensitive Episode and an unnamed one out, and ends on the date', () => {
    const member = { id: memberId, date_of_birth: '1980-02-02', safety_hold: false, is_minor_consent: false };
    const contact = { id: helperId, member_id: memberId, is_guardian: false, may_discuss: true, may_schedule: true, may_receive_messages: false, may_sign: false, valid_from: null, valid_until: null, revoked_on: null, deleted: false };
    const grant = { id: 'g', member_id: memberId, contact_id: helperId, account_id: 'a', scopes: ['todos'], basis: 'court_order' as const, starts_on: '2020-01-01', expires_on: '2099-01-01', revoked_at: null, episodes: [] as string[] };
    const see = (g: Partial<typeof grant> & { sensitive_ok?: string[] }, item: { episodeId?: string; episodeSensitive?: boolean }) => access.decide({ kind: 'helper', accountId: 'a', grant: { ...grant, ...g }, contact }, member, { scope: 'todos', ...item }, '2027-01-01');
    expect(see({}, { episodeId: openEpisode }).allow).toBe(true);
    expect(see({}, { episodeId: privateEpisode, episodeSensitive: true })).toEqual({ allow: false, reason: 'sensitive' });
    expect(see({ episodes: [openEpisode] }, { episodeId: privateEpisode })).toEqual({ allow: false, reason: 'outside_episode' });
    expect(see({ episodes: [privateEpisode], sensitive_ok: [privateEpisode] }, { episodeId: privateEpisode, episodeSensitive: true }).allow).toBe(true);
    expect(see({ expires_on: '2026-12-31' }, {})).toEqual({ allow: false, reason: 'grant_expired' });
  });
});
