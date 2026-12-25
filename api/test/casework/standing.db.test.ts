// "No contact this month", "authorizations ending" and the supervisor's other figures against a count by hand, and the same number on Home, My work, supervision and in the reports. Every person here is fictional.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('where cases stand', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let dashboard: typeof import('../../src/modules/casework/supervisor.js')['supervisorDashboard'];
  let supervisor: Ctx; let manager: Ctx; let other: Ctx; let ecm: any; let supports: any; let plan: any; let n = 0;
  const make = async (object: string, data: Record<string, unknown>): Promise<any> => engine.createRecord(supervisor, object, data, { system: true, skipHooks: true, incomplete: true } as any);
  const kase = async (e: Record<string, unknown> = {}) => { n += 1; const m = await make('member', { first_name: 'ZZTEST', last_name: `Standing${n}`, status: 'active' }); return make('episode', { member_id: m.id, program_id: ecm.id, payer_id: plan.id, stage: 'enrolled', care_manager_id: manager.user.id, assigned_on: '2026-01-05', ...e }); };
  const note = (e: any, on: string, more: Record<string, unknown> = {}) => make('note', { member_id: e.member_id, episode_id: e.id, program_id: e.program_id, type: 'care_coordination', service_date: on, status: 'signed', contact_method: 'phone', author_id: manager.user.id, ...more });
  const auth = (e: any, end: string, more: Record<string, unknown> = {}) => make('authorization', { member_id: e.member_id, episode_id: e.id, payer_id: plan.id, program_id: e.program_id, type: 'initial', status: 'approved', start_date: '2026-01-01', end_date: end, ...more });

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); await (await import('../../src/db/migrate.js')).runMigrations(); await (await (await import('../../src/app.js')).buildApp()).close();
    engine = await import('../../src/platform/engine.js'); dashboard = (await import('../../src/modules/casework/supervisor.js')).supervisorDashboard;
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const store = await import('../../src/modules/reports/store.js'); const slug = `zztest-standing-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Standing', slug, timezone: 'America/Los_Angeles' });
    const user = async (role: string, name: string) => (await store.ctxForUser(agency.id, await addUserToAgency({ agencyId: agency.id, roleId: agency.roles[role]!, name, email: `${name.split(' ')[0]!.toLowerCase()}@${slug}.test`, password: 'violet-Harbor-lamp-1!' })))!;
    supervisor = await user('supervisor', 'Sam Supervisor'); manager = await user('care_manager', 'Casey Manager'); other = await user('care_manager', 'Olga Other');
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-06-20T19:00:00Z') });
    ecm = await make('program', { name: 'ZZTEST ECM', type: 'ecm', status: 'active' }); supports = await make('program', { name: 'ZZTEST Supports', type: 'cs', status: 'active' }); plan = await make('payer', { name: 'ZZTEST Plan' });

    // A: a phone contact this month; the authorization ends in 11 days.
    const a = await kase(); await note(a, '2026-06-05'); await auth(a, '2026-07-01');
    // B: the last contact was in May. This month only a missed visit, a supervision note, a draft, a talk with the family and a visit without the member. Renewed until December; the old benefit end on the case says nothing.
    const b = await kase({ benefit_end: '2026-07-01' }); await note(b, '2026-05-28');
    for (const [on, more] of [['2026-06-06', { encounter_status: 'no_show' }], ['2026-06-07', { type: 'supervision' }], ['2026-06-08', { status: 'draft' }], ['2026-06-09', { contact_method: 'collateral' }], ['2026-06-10', { member_present: false }]] as const) await note(b, on, more);
    await auth(b, '2026-07-10'); await auth(b, '2026-12-31', { type: 'reauthorization', start_date: '2026-07-11' });
    // C, with Olga: no contact at all. A Community Supports authorization that runs longer does not renew the one for ECM.
    const c = await kase({ care_manager_id: other.user.id }); await auth(c, '2026-07-15'); await auth(c, '2026-12-31', { program_id: supports.id, episode_id: null });
    // D: in outreach since January and nobody tried this week; its outreach authorization ends. E: closing. F: closed, with an authorization that ends.
    const d = await kase({ stage: 'outreach' }); await auth(d, '2026-07-01', { type: 'outreach' }); await kase({ stage: 'closing' }); await auth(await kase({ stage: 'closed', closed_on: '2026-06-01' }), '2026-07-01');
    // G: Community Supports. Another service of the program that runs longer does not renew this one.
    const g = await kase({ program_id: supports.id }); await note(g, '2026-06-02'); await auth(g, '2026-07-05', { service_code: 'H0043' }); await auth(g, '2026-12-31', { service_code: 'S5170' });
    // H: two open cases, one authorization that names neither, ending on the last day that counts. I: ends a day later.
    const h = await kase(); await note(h, '2026-06-01'); const h2 = await make('episode', { member_id: h.member_id, program_id: supports.id, payer_id: plan.id, stage: 'enrolled', care_manager_id: manager.user.id }); await note(h2, '2026-06-01'); await auth(h, '2026-07-20', { episode_id: null });
    const i = await kase(); await note(i, '2026-06-19'); await auth(i, '2026-07-21');
  }, 180_000);
  afterAll(async () => { vi.useRealTimers(); await db?.pool.end(); });
  const report = async (key: string, ctx = supervisor) => { const { LIBRARY_REPORTS } = await import('../../src/modules/reports/library.js'); const { runReport } = await import('../../src/modules/reports/run.js'); return runReport(ctx, LIBRARY_REPORTS.find((r) => r.key === key)!.definition, { details: { page: 1, pageSize: 100 }, fiscalStart: 1 }); };
  const counted = (r: any, label: string) => { const row = r.rows.find((x: any) => !x.total && x.labels[0] === label); return row ? Object.values<any>(row.cells).at(-1).v[0] : 0; };
  const sum = (r: any) => Object.values<any>(r.rows.find((x: any) => x.total).cells).at(-1).v[0];
  it('says the same on the dashboard, in supervision, in My work and in the reports', async () => {
    const d = await dashboard(supervisor, 'all'); expect(d.counts).toMatchObject({ noContact: 2, authWindows: 4, missedOutreach: 1 });
    expect(Object.fromEntries(d.workload.map((w) => [w.user_id, [w.caseload, w.no_contact, w.enrolled, w.contacts]]))).toMatchObject({ [manager.user.id]: [8, 1, 6, 5], [other.user.id]: [1, 1, 1, 0] });

    const { caseloadSummary } = await import('../../src/modules/clinical/supervision.js'); const people = (await caseloadSummary(supervisor)).managers as any[]; const of = (id: string) => people.find((p) => p.care_manager_id === id);
    expect([of(manager.user.id), of(other.user.id)].map((p) => [p.no_contact_this_month, p.authorizations_ending])).toEqual([[1, 3], [1, 1]]);

    const { myWork } = await import('../../src/modules/casework/my-work.js'); const mine = await myWork(manager); expect(mine.sections.noContact.map((r) => [r.stage, r.last_contact_on])).toEqual(expect.arrayContaining([['enrolled', '2026-05-28'], ['outreach', null]])); expect(mine.sections.noContact).toHaveLength(2);
    expect(mine.sections.authorizations.map((r) => r.end_date)).toEqual(['2026-07-01', '2026-07-05', '2026-07-20']);
    // One average across the enrolled ECM members of the caseload (TASK-228).
    expect(mine.encounters).toEqual({ members: 4, average: 0.8 });

    expect(sum(await report('members_without_contact'))).toBe(2); const ending = await report('authorizations_expiring'); expect([counted(ending, '0–30 days'), counted(ending, '31–60 days')]).toEqual([4, 1]);
    const per = await report('service_intensity'); const at = per.details!.columns.findIndex((c) => c.field === 'contacts_this_month'); const cell = (r: any) => { const c = (r.cells ?? r.values)[at]; return Number(c?.v ?? c); }; expect(per.details!.rows.map(cell).sort()).toEqual([0, 0, 1, 1, 1, 1, 1]);
  });
  it('has one rule for an overdue contact: the case list, supervision and My work', async () => {
    const { listRecords } = await import('../../src/platform/engine.js'); const { caseloadSummary } = await import('../../src/modules/clinical/supervision.js'); const { myWork } = await import('../../src/modules/casework/my-work.js'); const { contactsDue } = await import('../../src/modules/casework/caseload-fields.js');
    // Seen this month, but the acuity asks for a contact sooner. A closed case with an old date is nobody's work.
    const [seen] = await db.query<{ id: string }>(`select e.id from o_episode e where e.care_manager_id = $1 and e.stage = 'enrolled' and exists (select 1 from o_note n where n.episode_id = e.id and n.service_date = '2026-06-19') limit 1`, [manager.user.id]);
    await db.query(`update o_episode set next_contact_due = null where agency_id = $1`, [manager.agency.id]); await db.query(`update o_episode set next_contact_due = '2026-06-15' where id = $1 or (agency_id = $2 and stage = 'closed')`, [seen!.id, manager.agency.id]);
    const rows = (await listRecords(manager, 'episode', { pageSize: 50 } as never)).records.filter((r) => r.contact_overdue_days != null); expect(rows.map((r) => [r.id, Number(r.contact_overdue_days)])).toEqual([[seen!.id, 5]]);
    expect((await myWork(manager)).sections.noContact.filter((r) => r.contact_overdue_days != null).map((r) => [r.episode_id, Number(r.contact_overdue_days)])).toEqual([[seen!.id, 5]]); expect((await contactsDue(manager, { today: '2026-06-20' })).map((r) => r.episode_id)).toEqual([seen!.id]);
    const people = (await caseloadSummary(supervisor)).managers as any[]; expect(people.find((p) => p.care_manager_id === manager.user.id).contact_overdue).toBe(1);
  });

  it('a missed visit does not count as a contact on the case, a kept one does', async () => {
    const e = await kase(); const at = async () => (await engine.getRecord(supervisor, 'episode', e.id, { system: true })) as any; const { onNote } = await import('../../src/modules/casework/engine.js'); const signed = { status: { from: 'draft', to: 'signed' } };
    await onNote(supervisor, await note(e, '2026-06-18', { encounter_status: 'no_show' }), signed); expect((await at()).last_contact_on).toBeNull();
    await onNote(supervisor, await note(e, '2026-06-19'), signed); expect(String((await at()).last_contact_on)).toContain('2026-06-19'); await db.query(`update o_episode set deleted_at = now() where id = $1`, [e.id]);
  });

  it('counts referrals by age, and those the plan heard nothing about for 31 days', async () => {
    const other_ = await make('program', { name: 'ZZTEST Grant', type: 'grant', status: 'active' });
    for (const [on, more] of [['2026-06-10', {}], ['2026-05-06', { loop_status: 'pending', loop_status_date: '2026-06-15' }], ['2026-04-06', {}], ['2026-02-20', { status: 'in_review' }], ['2026-02-20', { program_id: other_.id, payer_id: null }], ['2026-02-20', { direction: 'out' }], ['2026-02-20', { status: 'declined' }]] as const) await make('referral', { direction: 'in', status: 'new', origin: 'provider', program_id: ecm.id, payer_id: plan.id, person_first_name: 'ZZTEST', person_last_name: 'Waiting', received_at: `${on}T20:00:00Z`, ...more });
    expect((await dashboard(supervisor, 'all')).counts).toMatchObject({ referrals30: 1, referrals60: 1, referrals90: 1, referralsOlder: 2, noStatus: 2 });
    expect((await dashboard(supervisor, 'all', ecm.id)).counts).toMatchObject({ referralsOlder: 1, noStatus: 2 });
    const quiet = await report('referrals_without_update'); const late = quiet.measures.findIndex((m) => m.id === 'late'); expect(Object.values(quiet.rows.find((x) => x.labels[0] === 'ZZTEST Plan')!.cells).at(-1)!.v[late]).toBe(2);
  });

  it('counts plan forms by why they stand still, rejected claims by cause, and deadlines due, met and missed', async () => {
    const e = await kase(); await note(e, '2026-06-02'); const form = (more: Record<string, unknown>) => make('plan_form', { form_title: 'ZZTEST Form', member_id: e.member_id, episode_id: e.id, payer_id: plan.id, status: 'draft', ...more });
    await form({}); await form({ review_status: 'pending' }); await form({ review_status: 'returned' }); await form({ status: 'finalized' }); await form({ status: 'rejected' }); const old = await form({ status: 'rejected' }); await form({ correction_of_id: old.id });
    for (const more of [{ root_cause: 'eligibility' }, { root_cause: 'eligibility' }, { root_cause: 'coding', status: 'resolved' }]) await make('work_item', { type: 'rejection', status: 'open', payer_id: plan.id, ...more });
    const [def] = await db.query<{ id: string; version: string }>(`select d.id, v.id as version from wf_definition d join wf_definition_version v on v.definition_id = d.id where d.agency_id = $1 limit 1`, [supervisor.agency.id]);
    const [run] = await db.query<{ id: string }>(`insert into wf_instance (agency_id, definition_id, version_id, version, subject_object, subject_id, member_id, status) values ($1, $2, $3, 1, 'episode', $4, $5, 'active') on conflict (definition_id, subject_id) where status = 'active' do update set updated_at = now() returning id`, [supervisor.agency.id, def!.id, def!.version, e.id, e.member_id]);
    // Due this week; late now; done in time; done late; late since May; skipped.
    const steps: Array<[string, string, string | null]> = [['2026-06-25', 'available', null], ['2026-06-12', 'available', null], ['2026-06-10', 'done', '2026-06-10T20:00:00Z'], ['2026-06-10', 'done', '2026-06-12T20:00:00Z'], ['2026-05-10', 'blocked', null], ['2026-06-10', 'skipped', null]];
    for (const [i, [due, status, done]] of steps.entries()) await db.query(`insert into wf_step (agency_id, instance_id, step_key, phase_key, status, due_date, completed_at, deadline) values ($1, $2, $3, 'p', $4, $5, $6, '{"label":"ZZTEST","confirmed":true}')`, [supervisor.agency.id, run!.id, `zz${i}`, status, due, done]);
    const d = await dashboard(supervisor, 'all'); expect(d.counts).toMatchObject({ formsReview: 1, formsReturned: 1, formsUnsent: 1, formsRejected: 1 }); expect(d.rejected).toEqual([{ cause: 'eligibility', n: 2, ids: [expect.any(String), expect.any(String)] }]);
    expect(d.clocks.find((c) => c.label === 'ZZTEST')).toMatchObject({ label: 'ZZTEST', confirmed: true, due: 1, overdue: 2, met: 1, missed: 2 });
  });

  it('counts only what the person may open', async () => {
    const e = await kase(); await note(e, '2026-06-03', { status: 'pending_cosign' }); await note(e, '2026-06-03', { status: 'pending_cosign', sensitive: true }); expect((await dashboard(supervisor, 'all')).counts.cosign).toBe(2);
    const without = { ...supervisor, user: { ...supervisor.user, id: other.user.id }, can: (p: string) => p !== 'phi.sensitive' && supervisor.can(p) } as Ctx; expect((await dashboard(without, 'all')).counts.cosign).toBe(1);
  });
  it('limits the dashboard to a program or a site (TASK-239)', async () => {
    const site = await make('site', { name: 'ZZTEST North' });
    await kase({ site_id: site.id });
    const all = await dashboard(supervisor, 'all'); const north = await dashboard(supervisor, 'all', null, site.id); const supportsOnly = await dashboard(supervisor, 'all', supports.id);
    expect(north.sites.map((x) => x.name)).toContain('ZZTEST North');
    expect(north.workload.reduce((n, w) => n + w.caseload, 0)).toBe(1);
    expect(supportsOnly.workload.reduce((n, w) => n + w.caseload, 0)).toBeLessThan(all.workload.reduce((n, w) => n + (w.caseload ?? 0), 0));
  });
});
