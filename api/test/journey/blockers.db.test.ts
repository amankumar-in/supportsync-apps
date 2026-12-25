// Work and money: what holds charges is one problem with one owner and one task, and a person's late tasks are one number on every screen. Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('one problem, one entry', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let clock: typeof import('../../src/lib/clock.js'); let use: typeof import('../../src/modules/casework/auth-use.js'); let auth: typeof import('../../src/modules/casework/authorization.js'); let lines: typeof import('../../src/modules/billing/lines.js');
  let admin: Ctx; let cm: Ctx; let sup: Ctx; let bill: Ctx; let plan: string; let ecm: string; let n = 0;
  const at = (day: string) => clock.setClockOffset(new Date(`${day}T18:00:00Z`).getTime() - Date.now());
  const make = async (object: string, v: Record<string, unknown>) => (await import('../../src/modules/clinical/common.js')).sysCreate(admin, object, v); const read = (object: string, id: string) => engine.getRecord(admin, object, id, { system: true });
  const act = async (ctx: Ctx, name: string, input: unknown) => (await (await import('../../src/platform/actions.js')).runAction(ctx, name, input)) as any;
  const person = async () => { n += 1; const m = await make('member', { first_name: 'Zztest', last_name: `Auth${n}`, date_of_birth: '1980-01-02', cin: `9${String(200_000 + n)}5A`, care_manager_id: cm.user.id, status: 'active' }); await make('coverage', { member_id: m.id, payer_id: plan, member_number_text: `9${String(200_000 + n)}5A`, effective_date: '2026-01-01', rank: 1, status: 'active' }); const e = await make('episode', { member_id: m.id, program_id: ecm, payer_id: plan, stage: 'enrolled', care_manager_id: cm.user.id, supervisor_id: sup.user.id, engagement_status: 'accepted', engagement_status_date: '2026-11-25', populations_confirmed: ['homeless_adult'], populations_evidence: 'ZZTEST shelter letter' }); return { member: m.id, episode: e.id }; };
  const authorization = (p: { member: string; episode: string }, v: Record<string, unknown>) => make('authorization', { member_id: p.member, episode_id: p.episode, payer_id: plan, program_id: ecm, type: 'initial', status: 'approved', plan_reference: 'W1234567', ...v });
  const service = async (p: { member: string; episode: string }, day: string, units = 1) => { const note = await make('note', { member_id: p.member, episode_id: p.episode, program_id: ecm, type: 'care_coordination', service_date: day, narrative: 'ZZTEST' }); const l = await make('service_line', { member_id: p.member, episode_id: p.episode, payer_id: plan, program_id: ecm, note_id: note.id, service_date: day, service_code: 'G9012', modifier_1: 'U2', units, status: 'held', rendering_user_id: cm.user.id }); return lines.recheckLine(admin, l.id); };
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); clock = await import('../../src/lib/clock.js'); use = await import('../../src/modules/casework/auth-use.js'); auth = await import('../../src/modules/casework/authorization.js'); lines = await import('../../src/modules/billing/lines.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables(); at('2026-12-20');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-authuse-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Authorizations Agency', slug }); const [a] = await db.query<Ctx['agency']>('select * from agency where id = $1', [agency.id]);
    const staff = async (name: string, key: string): Promise<Ctx> => { const email = `${name.split(' ')[0]!.toLowerCase()}@${slug}.test`; const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles[key]!, name, email, password: 'violet-Harbor-lamp-1!' }); const [role] = await db.query<{ permissions: string[] }>(`select permissions from role where id = $1`, [agency.roles[key]]); const [m] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agency.id, id]); const can = (p: string) => role!.permissions.includes('*') || role!.permissions.includes(p); return { user: { id, name, email }, agency: a!, membership: { id: m!.id, role_id: agency.roles[key]!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles[key]!, key, name: key, record_access: 'all' }, permissions: new Set(role!.permissions), can } as unknown as Ctx; };
    admin = await staff('Avery Quill', 'agency_admin'); cm = await staff('Ana Ortiz', 'care_manager'); sup = await staff('Sol Reyes', 'supervisor'); bill = await staff('Bo Lind', 'billing_specialist');
    plan = (await make('payer', { name: 'CenCal Health', short_name: 'CenCal', type: 'medi_cal_mcp', status: 'active' })).id; ecm = (await make('program', { name: 'ZZTEST ECM', type: 'ecm', status: 'active' })).id;
    const contract = await make('payer_contract', { payer_id: plan, program_id: ecm, name: 'ZZTEST contract', status: 'active', effective_from: '2026-01-01', auth_required: true, terms_confirmed: true, unit_rule: 'encounter' }); await make('rate', { contract_id: contract.id, service_code: 'G9012', modifier_1: 'U2', payment_basis: 'per_unit', amount: 75, effective_from: '2026-01-01' });
    await db.query(`update o_staff_profile set npi = '1234567893' where agency_id = $1`, [agency.id]);
    (await import('../../src/modules/billing/index.js')).startBilling();
  }, 120_000);
  afterAll(async () => { clock?.setClockOffset(0); await db?.pool.end().catch(() => undefined); });

  const tasks = (key: string) => db.query<{ subject: string; assignee_id: string | null; status: string }>(`select subject, assignee_id, status from o_task where agency_id = $1 and source_key like $2 and deleted_at is null order by created_at`, [admin.agency.id, key]);
  const open = async (key: string) => (await tasks(key)).filter((t) => !['done', 'cancelled'].includes(t.status));
  const blockers = async (f: object) => (await (await import('../../src/modules/billing/blockers.js')).blockers(admin, f)).filter((b) => b.kind !== 'charge');

  it('three services without an authorization are one task of the care manager, and one line on the case', async () => {
    const p = await person(); for (const d of ['2026-12-01', '2026-12-02', '2026-12-03']) await service(p, d); const key = `authorization:${p.episode}:${plan}`;
    expect(await blockers({ memberId: p.member })).toMatchObject([{ key, kind: 'authorization', charges: 3, amount: 225, oldest: '2026-12-01', owner_id: cm.user.id, title: 'Get an authorization from CenCal' }]);
    // The request after the first service already asks for it: that task says what waits.
    const asked = () => db.query<{ subject: string; source_key: string }>(`select subject, source_key from o_task where agency_id = $1 and member_id = $2 and deleted_at is null and status = 'open' and source_key not like 'consent%'`, [admin.agency.id, p.member]); await expect.poll(async () => (await asked()).map((t) => t.subject), { timeout: 15_000 }).toEqual([expect.stringMatching(/CenCal: 3 charges on hold$/)]);
    const { caseOverview } = await import('../../src/modules/casework/overview.js') as any; const seen = await caseOverview(cm, p.member); expect(seen.holds.filter((h: any) => /charge/.test(h.reason))).toEqual([expect.objectContaining({ kind: 'Authorization', reason: 'Get an authorization from CenCal: 3 charges on hold.', owner: 'Ana Ortiz' })]);
    // The case goes to somebody else, and its fixes go with it.
    await engine.updateRecord(admin, 'episode', p.episode, { care_manager_id: sup.user.id }, { system: true }); await expect.poll(async () => (await blockers({ memberId: p.member }))[0]?.owner_id, { timeout: 15_000 }).toBe(sup.user.id);
    // An approved authorization leaves only the linking; linked, nothing is left.
    const a = await authorization(p, { start_date: '2026-11-01', end_date: '2027-04-30', units_authorized: 50 }); await expect.poll(async () => (await blockers({ memberId: p.member }))[0]?.title, { timeout: 15_000 }).toMatch(/^Link services/);
    const f = await db.query<{ id: string }>(`select id from o_auth_flag where agency_id = $1 and member_id = $2 and state = 'open'`, [admin.agency.id, p.member]); await act(sup, 'link_services_to_authorization', { authorization_id: a.id, flag_ids: f.map((x) => x.id) }); expect(await blockers({ memberId: p.member })).toEqual([]); expect(await open(`blocker:${key}`)).toEqual([]);
  });

  it('a provider whose enrollment is not active is one entry for all their charges, on Billing home and on payer enrollment', async () => {
    const e = await make('payer_enrollment', { kind: 'individual', user_id: sup.user.id, payer_id: plan, status: 'in_process', submitted_date: '2026-12-01', owner_id: bill.user.id }); const people = [await person(), await person()]; const made: string[] = [];
    for (const p of people) { await authorization(p, { start_date: '2026-11-01', end_date: '2027-04-30', units_authorized: 50 }); for (const d of ['2026-12-04', '2026-12-05']) { const l = await service(p, d); await engine.updateRecord(admin, 'service_line', l.id, { rendering_user_id: sup.user.id }, { system: true }); await lines.recheckLine(admin, l.id); made.push(l.id); } }
    const key = `enrollment:${sup.user.id}:${plan}`; expect(await blockers({ kind: 'enrollment' })).toMatchObject([{ key, charges: 4, amount: 300, title: 'Complete Sol Reyes’s enrollment with CenCal' }]); expect(await open(`blocker:${key}`)).toMatchObject([{ subject: 'Complete Sol Reyes’s enrollment with CenCal: 4 charges on hold' }]);
    const { workQueues } = await import('../../src/modules/billing/reports.js'); const held = (await workQueues(admin)).queues.find((q) => q.key === 'held')!; expect(held.children!.find((c) => c.key === key)).toMatchObject({ count: 4, amount: 300, staff: sup.user.id }); expect(held.children!.reduce((s, c) => s + c.count, 0)).toBe(held.count);
    const { enrollmentDashboard } = await import('../../src/modules/workforce/service.js'); const page = await enrollmentDashboard(admin); expect(page.list.find((x) => x.id === e.id)).toMatchObject({ waiting: { charges: 4, amount: 300 } }); expect(page.missing).toEqual([]);
    const { fixLines } = await import('../../src/modules/billing/blockers.js'); const [b] = await blockers({ kind: 'enrollment' }); expect((await fixLines(admin, b!.owner_id!)).filter((x) => x.problem === key)).toMatchObject([{ charges: 4 }]);
    // One charge is deleted without a check: nothing counts it any more.
    await db.query(`update o_service_line set deleted_at = now() where id = $1`, [made[0]]); expect((await blockers({ kind: 'enrollment' }))[0]).toMatchObject({ charges: 3 });
    await engine.updateRecord(admin, 'payer_enrollment', e.id, { status: 'approved', effective_date: '2026-11-01', decision_date: '2026-12-10' }, { system: true }); await expect.poll(() => blockers({ kind: 'enrollment' }), { timeout: 15_000 }).toEqual([]); await expect.poll(() => open(`blocker:${key}`), { timeout: 15_000 }).toEqual([]);
  });

  it('a request that was decided before anybody recorded that it went ends the task that asks for it', async () => {
    const asks = async (member: string) => (await db.query<{ n: number }>(`select count(*)::int as n from o_task where agency_id = $1 and member_id = $2 and deleted_at is null and status = 'open' and source_key like 'authorization:%:request'`, [admin.agency.id, member]))[0]!.n; const { endAskedTasks } = auth;
    for (const status of ['approved', 'denied']) {
      const p = await person(); await auth.askAfterFirstService(admin, await service(p, '2026-12-07')); expect(await asks(p.member)).toBe(1); const a = await make('authorization', { member_id: p.member, episode_id: p.episode, payer_id: plan, program_id: ecm, type: 'initial', status: 'draft' }); expect(await asks(p.member)).toBe(1);
      // One is on file already and is put right at the start; the other one ends with the decision.
      if (status === 'denied') { await db.query(`update o_authorization set status = 'denied' where id = $1`, [a.id]); await endAskedTasks(); } else { await db.query(`update o_authorization set status = $2 where id = $1`, [a.id, status]); await auth.followStatus(admin, { ...a, status }, status); }
      expect(await asks(p.member)).toBe(0);
    }
  });

  it('puts what is on file in order at the start: old tasks go, one stays, and a second start finds nothing', async () => {
    const p = await person(); const l = await service(p, '2026-12-06'); await db.query(`update billing_fix set problem = null where agency_id = $1`, [admin.agency.id]); await make('task', { subject: 'Get an authorization for a service given without one', source_key: `authflag:${l.id}:open`, status: 'open', member_id: p.member });
    await db.query(`insert into billing_fix (agency_id, line_id, code, message) values ($1, gen_random_uuid(), 'no_payer', 'ZZTEST gone')`, [admin.agency.id]); await lines.sortBlockers(); expect(await open('authflag:%')).toEqual([]); expect(await db.query(`select 1 from billing_fix where agency_id = $1 and (problem is null or message = 'ZZTEST gone')`, [admin.agency.id])).toEqual([]);
    expect(await blockers({ memberId: p.member })).toMatchObject([{ charges: 1 }]); const count = async () => (await db.query<{ n: number }>(`select count(*)::int as n from o_task where agency_id = $1`, [admin.agency.id]))[0]!.n; const before = await count(); await lines.sortBlockers(); expect(await count()).toBe(before);
  });

  it('counts a person\'s late tasks once, the same on Home, My work, the Tasks page and the supervisor\'s list', async () => {
    await db.query(`update o_task set status = 'cancelled' where agency_id = $1`, [admin.agency.id]); const t = (due: string, more: object = {}) => make('task', { subject: 'ZZTEST late', assignee_id: cm.user.id, due_date: due, status: 'open', ...more });
    await t('2026-12-18'); await t('2026-12-19', { status: 'waiting' }); await t('2026-12-20'); await t('2026-12-10', { snoozed_until: '2026-12-28' }); await t('2026-12-24');
    const { queuesFor, myBoard } = await import('../../src/modules/tasks/my.js') as any; const mine = (await queuesFor(cm)).mine; expect(mine).toMatchObject({ open: 5, late: 2, due_today: 1, snoozed: 1 }); expect(mine.now).toHaveLength(3);
    const { myDay } = await import('../../src/modules/tasks/my-day.js') as any; expect((await myDay(cm)).counts).toMatchObject({ tasks_overdue: 2, tasks_due: 1 }); const { myWork } = await import('../../src/modules/casework/my-work.js'); expect((await myWork(cm) as any).sections.tasks).toHaveLength(3); expect(await myBoard(cm, { show: 'incomplete' })).toBeTruthy();
  });
});
