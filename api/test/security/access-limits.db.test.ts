// Somebody held to some programs and sites (PLAT-026), and somebody whose care of a member ended (PLAT-027). Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('what a person may still open', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let act: (who: any, name: string, input: unknown) => Promise<any>; let ctxForUser: typeof import('../../src/modules/reports/store.js')['ctxForUser'];
  let agencyId = ''; let admin: any; const who: Record<string, string> = {}; const id: Record<string, string> = {};
  const as = (name: string): Promise<any> => ctxForUser(agencyId, who[name]!);
  const make = async (key: string, object: string, data: Record<string, unknown>) => { id[key] = (await engine.createRecord(admin, object, data, { system: true, skipHooks: true, incomplete: true })).id; return id[key]!; };
  const sees = async (name: string, object: string) => (await engine.listRecords(await as(name), object, { pageSize: 100 })).records.map((r) => Object.keys(id).find((k) => id[k] === r.id)).filter(Boolean).sort();
  const limit = (name: string, programs: string[], sites: string[]) => act(admin, 'set_access_limits', { user_id: who[name], program_ids: programs, site_ids: sites });
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); await (await import('../../src/db/migrate.js')).runMigrations(); await (await (await import('../../src/app.js')).buildApp()).close(); engine = await import('../../src/platform/engine.js');
    const { allActions } = await import('../../src/platform/actions.js'); act = async (c, name, input) => { const a = allActions().find((x) => x.name === name)!; return a.run(c, a.input.parse(input) as never); };
    ({ ctxForUser } = await import('../../src/modules/reports/store.js')); const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-limits-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Limits', slug, timezone: 'America/Los_Angeles' }); agencyId = agency.id;
    for (const [name, role] of [['Admin', 'agency_admin'], ['Bo', 'billing_specialist'], ['Second', 'agency_admin'], ['Ada', 'care_manager'], ['Cruz', 'care_manager']] as const) who[name] = await addUserToAgency({ agencyId, roleId: agency.roles[role]!, name: `ZZTEST ${name}`, email: `${name.toLowerCase()}@${slug}.test`, password: 'violet-Harbor-lamp-1!' });
    admin = await as('Admin'); const p1 = await make('p1', 'program', { name: 'ZZTEST One', type: 'ecm' }); const p2 = await make('p2', 'program', { name: 'ZZTEST Two', type: 'cs' }); const s1 = await make('s1', 'site', { name: 'ZZTEST North' }); const s2 = await make('s2', 'site', { name: 'ZZTEST South' });
    for (const [key, program, site] of [['a', p1, s1], ['b', p2, s1], ['c', p1, s2]] as const) {
      const m = await make(`m_${key}`, 'member', { first_name: 'ZZTEST', last_name: `Limit ${key}`, site_id: site, date_of_birth: '1980-01-01' }); const e = await make(`e_${key}`, 'episode', { member_id: m, program_id: program, stage: 'enrolled' });
      await make(`n_${key}`, 'note', { member_id: m, episode_id: e, type: 'care_coordination', status: 'draft' }); await make(`t_${key}`, 'task', { subject: `ZZTEST ${key}`, member_id: m, status: 'open' }); await make(`g_${key}`, 'allergy', { member_id: m, allergen: 'ZZTEST' });
    }
    await make('m_none', 'member', { first_name: 'ZZTEST', last_name: 'Nowhere', date_of_birth: '1980-01-01' }); await make('own', 'member', { first_name: 'ZZTEST', last_name: 'Own', date_of_birth: '1980-01-01', owner_id: who.Second });
  }, 180_000);
  afterAll(async () => { await db?.pool.end(); });

  it('shows somebody with every record only the programs and sites they are held to, and what is their own', async () => {
    expect(await sees('Second', 'member')).toEqual(['m_a', 'm_b', 'm_c', 'm_none', 'own']);
    await limit('Second', [id.p1!], []); expect(await sees('Second', 'member')).toEqual(['m_a', 'm_c', 'own']); expect(await sees('Second', 'episode')).toEqual(['e_a', 'e_c']); expect(await sees('Second', 'task')).toEqual(['t_a', 't_c']); expect(await sees('Second', 'allergy')).toEqual(['g_a', 'g_c']);
    await limit('Second', [], [id.s1!]); expect(await sees('Second', 'member')).toEqual(['m_a', 'm_b', 'own']); expect(await sees('Second', 'episode')).toEqual(['e_a', 'e_b']);
    await limit('Second', [id.p1!], [id.s1!]); expect(await sees('Second', 'member')).toEqual(['m_a', 'own']); await expect(engine.getRecord(await as('Second'), 'member', id.m_b!)).rejects.toThrow();
    for (const object of ['site', 'program', 'organization', 'claim', 'document', 'calendar_event', 'referral', 'care_plan_goal', 'conversation', 'lead']) await expect(engine.listRecords(await as('Second'), object, { pageSize: 5 }), object).resolves.toBeTruthy();
    expect((await act(admin, 'list_roles_of_staff', { user_id: who.Second })).limits).toEqual({ programs: [{ id: id.p1, name: 'ZZTEST One' }], sites: [{ id: id.s1, name: 'ZZTEST North' }] });
    const [log] = await db.query<{ n: number }>(`select count(*)::int as n from audit_log where agency_id = $1 and record_id = $2 and summary = 'Limited access to programs and sites'`, [agencyId, who.Second]); expect(log!.n).toBe(3);
    await limit('Second', [], []); expect(await sees('Second', 'member')).toHaveLength(5);
  });
  it('lets nobody change their own limit or shut out the only administrator', async () => {
    await expect(act(admin, 'set_access_limits', { user_id: who.Admin, program_ids: [id.p1], site_ids: [] })).rejects.toThrow(/Somebody else/); await expect(limit('Bo', [who.Bo!], [])).rejects.toThrow(); await expect(limit('Bo', ['11111111-1111-4111-8111-111111111111'], [])).rejects.toThrow(/of your agency/);
  });
  it('closes a member to whoever cared for them once their care ends, also what they wrote', async () => {
    await engine.updateRecord(admin, 'episode', id.e_b!, { care_manager_id: who.Ada }, { system: true }); await make('mine', 'allergy', { member_id: id.m_b, allergen: 'ZZTEST mine', owner_id: who.Ada }); await make('todo', 'task', { subject: 'ZZTEST todo', member_id: id.m_b, status: 'open', assignee_id: who.Ada, owner_id: who.Ada });
    await make('signed', 'note', { member_id: id.m_b, episode_id: id.e_b, type: 'care_coordination', status: 'draft', owner_id: who.Ada }); await db.query(`update o_note set status = 'signed', signed_at = '2026-01-02T10:00:00Z' where id = $1`, [id.signed]); await make('unsigned', 'note', { member_id: id.m_b, episode_id: id.e_b, type: 'care_coordination', status: 'draft', owner_id: who.Ada });
    expect(await sees('Ada', 'member')).toEqual(['m_b']); expect(await sees('Ada', 'allergy')).toEqual(['g_b', 'mine']); expect(await sees('Ada', 'note')).toEqual(['n_b', 'signed', 'unsigned']);
    await engine.updateRecord(admin, 'episode', id.e_b!, { care_manager_id: who.Cruz }, { system: true });
    expect(await sees('Ada', 'member')).toEqual([]); expect(await sees('Ada', 'allergy')).toEqual([]); expect(await sees('Ada', 'note')).toEqual(['unsigned']); expect(await sees('Ada', 'task')).toEqual(['todo']); expect(await sees('Cruz', 'allergy')).toEqual(['g_b', 'mine']);
    // The same for somebody who sees the records of a team; what a teammate wrote stays open to the team.
    const [t] = await db.query<{ id: string }>(`insert into team (agency_id, name) values ($1, 'ZZTEST Team') returning id`, [agencyId]); await db.query(`update membership set team_id = $2 where agency_id = $1 and user_id = $3`, [agencyId, t!.id, who.Ada]); expect(await sees('Ada', 'allergy')).toEqual([]);
    await db.query(`update membership set team_id = $2 where agency_id = $1 and user_id = $3`, [agencyId, t!.id, who.Cruz]); expect(await sees('Ada', 'allergy')).toEqual(['g_b', 'mine']); await db.query(`update membership set team_id = null where agency_id = $1`, [agencyId]);
    // Back on the care team, everything is there again.
    await engine.updateRecord(admin, 'episode', id.e_b!, { backup_care_manager_id: who.Ada }, { system: true }); expect(await sees('Ada', 'allergy')).toEqual(['g_b', 'mine']); expect(await sees('Ada', 'note')).toEqual(['n_b', 'signed', 'unsigned']);
  });
  it('asks why before a restricted record opens, whatever the role, and keeps the reason with the view', async () => {
    const d = await make('restricted', 'diagnosis', { member_id: id.m_a, description: 'ZZTEST', sensitive: true, owner_id: who.Second }); const open = async (name: string) => engine.getRecord(await as(name), 'diagnosis', d, { audit: true });
    await expect(open('Second')).rejects.toMatchObject({ statusCode: 428, code: 'opening_reason', details: { object: 'diagnosis', record_id: d } });
    await expect(act(await as('Second'), 'give_opening_reason', { object: 'diagnosis', record_id: d, reason: 'nothing' })).rejects.toThrow(/choose one/); const reasons = await engine.picklistOptions(agencyId, 'restricted_open_reason');
    await act(await as('Second'), 'give_opening_reason', { object: 'diagnosis', record_id: d, reason: reasons[0]!.value, details: 'ZZTEST visit' }); expect((await open('Second')).id).toBe(d); await expect(open('Bo')).rejects.toThrow();
    const [seen] = await db.query<{ reason: string; restricted: boolean }>(`select reason, restricted from audit_log where agency_id = $1 and record_id = $2 and action = 'view' and user_id = $3 order by at desc limit 1`, [agencyId, d, who.Second]); expect(seen).toEqual({ reason: `${reasons[0]!.label}. ZZTEST visit`, restricted: true });
    // The reason ends after half an hour.
    await db.query(`update opening_reason set at = at - interval '31 minutes' where agency_id = $1`, [agencyId]); await expect(open('Second')).rejects.toMatchObject({ code: 'opening_reason' });
  });
});
