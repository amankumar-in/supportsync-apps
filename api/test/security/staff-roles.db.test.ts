// More than one role, locked permissions, retired roles, access that ends by itself, and an administrator who opens no cases. Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addDays, dayIn } from '../../src/lib/agency-date.js';

const url = process.env.TEST_DATABASE_URL; const PASS = 'violet-Harbor-lamp-42'; const ZONE = 'America/Los_Angeles';
describe.skipIf(!url)('roles of staff', () => {
  let app: Awaited<ReturnType<typeof import('../../src/app.js')['buildApp']>>; let db: typeof import('../../src/db/client.js'); let agencyId: string; let roles: Record<string, string>; const people: Record<string, { id: string; cookie: string }> = {}; const at = Date.now(); let ip = 1; const today = dayIn(ZONE, new Date());
  const send = async (who: string, method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, payload?: object) => { const r = await app.inject({ method, url: path, headers: { cookie: people[who]!.cookie, 'x-agency-id': agencyId, 'x-forwarded-for': `10.7.0.${ip++ % 250}` }, ...(payload ? { payload } : {}) }); return { s: r.statusCode, b: r.body ? r.json() : {} }; };
  const act = (who: string, name: string, input: object) => send(who, 'POST', `/api/actions/${name}`, input);
  const signIn = async (name: string) => { const r = await app.inject({ method: 'POST', url: '/api/auth/sign-in/email', headers: { 'x-forwarded-for': `10.8.0.${ip++ % 250}` }, payload: { email: `zztest-${name}-${at}@example.com`, password: PASS } }); return [r.headers['set-cookie']].flat().map((c) => String(c).split(';')[0]).join('; '); };

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); await (await import('../../src/db/migrate.js')).runMigrations(); const { syncObjectTables } = await import('../../src/platform/ddl.js'); await syncObjectTables();
    app = await (await import('../../src/app.js')).buildApp({ logger: false }); await syncObjectTables(); const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    const agency = await createAgency({ name: 'ZZTEST Roles Agency', slug: `zztest-roles-${at}`, timezone: ZONE }); agencyId = agency.id; roles = agency.roles as Record<string, string>;
    for (const [name, role] of [['ada', 'agency_admin'], ['bea', 'agency_admin'], ['mia', 'outreach_marketing'], ['tom', 'trainee'], ['sam', 'supervisor']] as const) people[name] = { id: await addUserToAgency({ agencyId, roleId: roles[role]!, name: `ZZTEST ${name}`, email: `zztest-${name}-${at}@example.com`, password: PASS }), cookie: await signIn(name) };
  }, 120_000);
  afterAll(async () => { await app?.close(); await db?.pool.end().catch(() => undefined); });

  it('adds what a second role allows from the next request, and takes it away after its last day', async () => {
    expect((await send('mia', 'POST', '/api/o/member/query', {})).s).toBe(403);
    expect((await act('sam', 'add_staff_role', { user_id: people.mia!.id, role_id: roles.care_manager })).s).toBe(403);
    const added = await act('ada', 'add_staff_role', { user_id: people.mia!.id, role_id: roles.care_manager, ends_on: today }); expect(added.s, JSON.stringify(added.b)).toBe(200);
    const meta = (await send('mia', 'GET', '/api/meta')).b; expect(JSON.stringify(meta)).toContain('member.view');
    const [held] = await db.query<{ p: string[] }>(`select held_permissions($1, $2) as p`, [agencyId, people.mia!.id]); expect(held!.p).toEqual(expect.arrayContaining(['member.view', 'partners.manage'])); expect(held!.p).not.toContain('setup.users');
    // Community Relations sees every record of its own types; a care manager sees the team's members. The wider reach does not carry over.
    const { ctxForUser } = await import('../../src/modules/reports/store.js'); const { reachOf } = await import('../../src/platform/staff-roles.js'); const ctx = (await ctxForUser(agencyId, people.mia!.id))!; expect([reachOf(ctx, 'member'), reachOf(ctx, 'lead')]).toEqual(['team', 'all']);
    await db.query(`update staff_role set ends_on = $2 where agency_id = $1`, [agencyId, addDays(today, -1)]); expect(JSON.stringify((await send('mia', 'GET', '/api/meta')).b)).not.toContain('member.view');
    const { endDatedAccess } = await import('../../src/modules/workforce/leaving.js'); expect((await endDatedAccess(agencyId, today)).ended).toBe(1); expect(await db.query(`select 1 from staff_role where agency_id = $1`, [agencyId])).toHaveLength(0);
    expect((await db.query(`select 1 from audit_log where agency_id = $1 and object = 'user' and record_id = $2 and summary like 'Role Care Manager ended%'`, [agencyId, people.mia!.id]))).toHaveLength(1);
  });

  it('finds the people of a role by its copies and additional roles too, so that a notice for it reaches somebody', async () => {
    const { holdersOf, hasRole } = await import('../../src/platform/by-role.js'); const { ctxForUser } = await import('../../src/modules/reports/store.js'); const ids = async (r: string | string[]) => (await holdersOf(agencyId, r)).map((h) => [h.user_id, h.role]);
    expect(await ids('privacy_officer')).toEqual([]);
    // Nobody has it as the main role: whoever holds it as an additional one, inside its dates.
    await db.query(`insert into staff_role (agency_id, user_id, role_id, starts_on, created_at) values ($1, $2, $3, $4, now())`, [agencyId, people.bea!.id, roles.privacy_officer, addDays(today, 1)]); expect(await ids('privacy_officer')).toEqual([]);
    await db.query(`update staff_role set starts_on = null where agency_id = $1`, [agencyId]); expect(await ids('privacy_officer')).toEqual([[people.bea!.id, 'privacy_officer']]);
    // The agency's own copy as somebody's main role goes before it.
    const [copy] = await db.query<{ id: string }>(`insert into role (agency_id, key, name, permissions, record_access, system, based_on, created_at, updated_at) select agency_id, 'custom_zz_privacy', 'ZZTEST Privacy lead', permissions, record_access, false, key, now(), now() from role where id = $1 returning id`, [roles.privacy_officer]);
    await db.query(`update membership set role_id = $3 where agency_id = $1 and user_id = $2`, [agencyId, people.mia!.id, copy!.id]);
    expect(await ids('privacy_officer')).toEqual([[people.mia!.id, 'privacy_officer']]); expect(await ids(['supervisor', 'privacy_officer', 'agency_admin'])).toEqual([[people.sam!.id, 'supervisor'], [people.mia!.id, 'privacy_officer'], [people.ada!.id, 'agency_admin'], [people.bea!.id, 'agency_admin']]);
    const ctx = (await ctxForUser(agencyId, people.mia!.id))!; expect([hasRole(ctx, 'privacy_officer'), hasRole(ctx, 'supervisor')]).toEqual([true, false]);
    const { agencyPeople } = await import('../../src/modules/workflow/store.js'); expect((await agencyPeople(agencyId)).filter((p) => p.role_keys.includes('privacy_officer')).map((p) => p.user_id).sort()).toEqual([people.mia!.id, people.bea!.id].sort());
    await db.query(`update membership set role_id = $3 where agency_id = $1 and user_id = $2`, [agencyId, people.mia!.id, roles.outreach_marketing]); await db.query(`delete from staff_role where agency_id = $1`, [agencyId]); await db.query(`delete from role where id = $1`, [copy!.id]);
  });

  it('counts an additional role wherever work, reports and folders go by role, and gives nothing to somebody without a seat', async () => {
    const { ableTo, holdersOf } = await import('../../src/platform/by-role.js'); const { ctxForUser, canSee } = await import('../../src/modules/reports/store.js'); const { recipientsOf } = await import('../../src/modules/reports/deliver.js'); const { levelIn } = await import('../../src/modules/reports/folders.js'); const { leastBusy } = await import('../../src/modules/tasks/defaults.js');
    const mia = people.mia!.id; const ada = people.ada!.id; const sam = people.sam!.id;
    const now = async () => { const ctx = (await ctxForUser(agencyId, mia))!; return { able: (await ableTo(agencyId, 'claim.create', { first: ['billing_specialist'] })).includes(mia), sent: (await recipientsOf(agencyId, { roles: ['billing_specialist'] } as never, ada)).map((p) => p.id), folder: levelIn(ctx, { owner_id: null, wider: null, access: { roles: { billing_specialist: 'edit' } } } as never), report: canSee(ctx, { owner_id: ada, visibility: 'shared', folder_level: 'view', shared_roles: ['billing_specialist'] } as never) }; };
    expect(await now()).toEqual({ able: false, sent: [], folder: null, report: false });
    expect((await act('ada', 'add_staff_role', { user_id: mia, role_id: roles.billing_specialist })).s).toBe(200);
    expect(await now()).toEqual({ able: true, sent: [mia], folder: 'edit', report: true });
    // The one named goes first, then the roles in their order; an administrator only when nobody else is left, and never the person left out.
    expect((await ableTo(agencyId, 'claim.create', { first: ['billing_specialist'] }))[0]).toBe(mia); expect((await ableTo(agencyId, 'claim.create', { first: ['billing_specialist'], prefer: ada }))[0]).toBe(ada);
    expect((await ableTo(agencyId, 'member.view', { last: ['agency_admin'], first: ['agency_admin'], not: ada })).includes(ada)).toBe(false); expect((await ableTo(agencyId, ['member.view', 'no.such_right']))).toEqual([]);
    const seen = await ableTo(agencyId, 'member.view', { last: ['agency_admin'] }); expect(seen.indexOf(sam)).toBeLessThan(seen.indexOf(ada));
    // Of two people in a role, the one with less open work; the next role only when nobody has the first.
    await db.query(`update o_task set status = 'done' where agency_id = $1`, [agencyId]); await db.query(`insert into o_task (id, agency_id, subject, status, assignee_id, created_at, updated_at) values (gen_random_uuid(), $1, 'ZZTEST Open work', 'open', $2, now(), now())`, [agencyId, ada]);
    expect((await leastBusy(agencyId, await holdersOf(agencyId, ['agency_admin', 'supervisor'])))?.user_id).toBe(people.bea!.id);
    // Whose seat was taken back cannot sign in, so no work goes there.
    await db.query(`insert into pc_seat (agency_id, user_id, type, assigned_at, assigned_by_name, reason, released_at) values ($1, $2, 'full', now(), 'ZZTEST', 'Released', now())`, [agencyId, mia]); expect((await now()).able).toBe(false);
    await db.query(`delete from pc_seat where agency_id = $1 and user_id = $2`, [agencyId, mia]); await db.query(`delete from staff_role where agency_id = $1`, [agencyId]);
  });

  it('gives a trainee no second role', async () => { expect((await act('ada', 'add_staff_role', { user_id: people.tom!.id, role_id: roles.care_manager })).b.message).toMatch(/one role only/); expect((await act('ada', 'add_staff_role', { user_id: people.mia!.id, role_id: roles.auditor })).b.message).toMatch(/one role only/); });

  it('refuses protected permissions to a role the agency makes, and keeps the limits of a copy', async () => {
    const make = (name: string, permissions: string[], basedOn?: string) => send('ada', 'POST', '/api/setup/roles', { name, permissions, recordAccess: 'own', ...(basedOn ? { basedOn } : {}) });
    expect((await make('ZZTEST Officer', ['privacy.grant_sensitive'])).b.message).toMatch(/privacy officer/); expect((await make('ZZTEST Student', ['claim.view'], 'trainee')).b.message).toMatch(/billing/); expect((await make('ZZTEST Outside', ['member.edit'], 'auditor')).b.message).toMatch(/only reads/);
    expect((await make('ZZTEST Member', ['member.view'], 'member')).s).toBe(400); expect((await make('ZZTEST Student', ['member.view'], 'trainee')).s).toBe(201);
    const { b } = await send('ada', 'GET', '/api/setup/roles?retired=1'); expect(b.roles.find((r: any) => r.name === 'ZZTEST Student').locks['data.export']).toBeTruthy(); expect(b.new_locks['privacy.access_review']).toBeTruthy();
  });

  it('retires a role that somebody had, and deletes one that nobody had', async () => {
    const make = async (name: string) => (await send('ada', 'POST', '/api/setup/roles', { name, permissions: ['task.view'], recordAccess: 'own' })).b.id as string; const [used, never] = [await make('ZZTEST Used'), await make('ZZTEST Never')];
    await act('ada', 'add_staff_role', { user_id: people.mia!.id, role_id: used }); expect((await send('ada', 'DELETE', `/api/setup/roles/${used}`)).s).toBe(409); await act('ada', 'remove_staff_role', { user_id: people.mia!.id, role_id: used });
    expect((await send('ada', 'DELETE', `/api/setup/roles/${used}`)).s).toBeLessThan(300); expect((await send('ada', 'DELETE', `/api/setup/roles/${never}`)).s).toBeLessThan(300);
    expect((await db.query<{ id: string }>(`select id from role where id = any($1::uuid[])`, [[used, never]])).map((r) => r.id)).toEqual([used]); expect((await act('ada', 'add_staff_role', { user_id: people.mia!.id, role_id: used })).s).toBe(400);
    expect((await send('ada', 'GET', '/api/setup/roles')).b.roles.some((r: any) => r.id === used)).toBe(false); expect((await send('ada', 'POST', `/api/setup/roles/${used}/restore`, {})).s).toBe(200);
  });

  it('ends access on its last day, with sessions, authenticator and shared lists', async () => {
    expect((await act('ada', 'set_access_end', { user_id: people.ada!.id, ends_on: today })).s).toBe(403); const [q] = await db.query<{ id: string }>(`insert into o_message_queue (agency_id, name, member_ids, created_at, updated_at) values ($1, 'ZZTEST Inbox', $2, now(), now()) returning id`, [agencyId, JSON.stringify([people.sam!.id])]);
    expect((await act('ada', 'set_access_end', { user_id: people.sam!.id, ends_on: today })).s).toBe(200); const { endDatedAccess } = await import('../../src/modules/workforce/leaving.js');
    expect(await endDatedAccess(agencyId, today)).toMatchObject({ ended: 0, told: 1 }); expect(await endDatedAccess(agencyId, today)).toMatchObject({ ended: 0, told: 0 }); expect((await send('sam', 'GET', '/api/meta')).s).toBe(200);
    await db.query(`update membership set access_ends_on = $3 where agency_id = $1 and user_id = $2`, [agencyId, people.sam!.id, addDays(today, -1)]); expect((await send('sam', 'GET', '/api/meta')).b.code).toBe('access_ended');
    await db.query(`update "user" set two_factor_enabled = true where id = $1`, [people.sam!.id]); expect((await endDatedAccess(agencyId, today)).ended).toBe(1); expect((await send('sam', 'GET', '/api/meta')).s).toBe(401);
    expect((await db.query(`select two_factor_enabled as on, (select status from membership where user_id = u.id) as status from "user" u where id = $1`, [people.sam!.id]))[0]).toMatchObject({ on: false, status: 'deactivated' });
    // The inbox had one member. Empty, it would be open to everybody.
    const [left] = await db.query<{ member_ids: string[] }>(`select member_ids from o_message_queue where id = $1`, [q!.id]); expect(left!.member_ids).toHaveLength(1); expect(left!.member_ids).not.toContain(people.sam!.id);
  });

  it('leaves the administrator of a real agency without cases, also after new permissions arrive', async () => {
    const { adminWithoutCases } = await import('../../src/platform/staff-roles.js'); await adminWithoutCases(agencyId); for (const [o, s] of [['member', 403], ['note', 403], ['claim', 403], ['task', 200], ['staff_profile', 200], ['payer', 200]] as const) expect((await send('ada', 'POST', `/api/o/${o}/query`, {})).s, o).toBe(s);
    await db.query(`update agency set settings = jsonb_set(jsonb_set(settings, '{knownObjects}', '[]'), '{knownSpecialPermissions}', '[]') where id = $1`, [agencyId]); await (await import('../../src/lib/agencies.js')).syncRolePermissions(); await (await import('../../src/modules/compliance/role-sync.js')).grantModulePermissions(); expect((await send('ada', 'POST', '/api/o/member/query', {})).s).toBe(403);
    expect((await act('ada', 'add_staff_role', { user_id: people.bea!.id, role_id: roles.care_manager })).s).toBe(200); expect((await send('bea', 'POST', '/api/o/member/query', {})).s).toBe(200); expect((await send('bea', 'GET', '/api/setup/roles')).b.roles[0].permissions).toBeTruthy();
  });

  it('opens the access review by itself and flags what needs a look', async () => {
    await db.query(`update agency set created_at = created_at - interval '4 months' where id = $1`, [agencyId]); await db.query(`update membership set role_id = $2 where agency_id = $1 and user_id = $3`, [agencyId, roles.privacy_officer, people.mia!.id]); await db.query(`update membership set created_at = created_at - interval '4 months' where agency_id = $1 and user_id = $2`, [agencyId, people.tom!.id]);
    await db.queryAs('sign-in', `delete from session where user_id = $1`, [people.tom!.id]); await db.query(`insert into tag_approval (agency_id, tag, role_id, approved, decided_by, decided_by_name, decided_at) values ($1, 'mental_health', $2, true, 'x', 'ZZTEST', now())`, [agencyId, roles.privacy_officer]).catch(() => undefined);
    const { accessReviewDue } = await import('../../src/modules/compliance/program.js'); const { systemCtx } = await import('../../src/modules/workflow/store.js'); const ctx = await systemCtx(agencyId); expect(await accessReviewDue(ctx, 3)).toBe(true); expect(await accessReviewDue(ctx, 3)).toBe(false);
    const [r] = await db.query<{ id: string; reviewer_id: string; people: any[] }>(`select id, reviewer_id, people from o_access_review where agency_id = $1`, [agencyId]); expect(r!.reviewer_id).toBe(people.mia!.id); const of = (n: string) => r!.people.find((p) => p.user_id === people[n]!.id); expect(of('tom').flags).toContain('idle'); expect(of('ada').flags).not.toContain('idle'); expect(of('bea').more_roles).toEqual(['Care Manager']);
    expect((await send('mia', 'POST', `/api/compliance/access-reviews/${r!.id}/decide`, { user_id: people.tom!.id, decision: 'remove' })).s).toBe(400); for (const n of ['ada', 'bea']) await send('mia', 'POST', `/api/compliance/access-reviews/${r!.id}/decide`, { user_id: people[n]!.id, decision: 'keep' });
    expect((await send('mia', 'POST', `/api/compliance/access-reviews/${r!.id}/decide`, { user_id: people.tom!.id, decision: 'remove', note: 'Left in June' })).b).toMatchObject({ change_count: 0, remove_count: 1 });
  });
});
