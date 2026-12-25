// Authorization for ECM services (flow phase 5): what the request needs, the plan's decision clock in business days,
// a request for more information and the reply, an approval that starts the clocks, a denial, and a late decision.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('closing: authorization for ECM services', () => {
  let db: typeof import('../../src/db/client.js');
  let engine: typeof import('../../src/platform/engine.js');
  let clock: typeof import('../../src/lib/clock.js');
  let closing: typeof import('../../src/modules/casework/closing.js');
  let admin: Ctx; let viewer: Ctx; let supervisor: Ctx;
  let program: { id: string }; let payer: { id: string };
  let n = 0;

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); await (await (await import('../../src/app.js')).buildApp()).close(); // loads every module, so that an empty database gets every table
    db = await import('../../src/db/client.js');
    engine = await import('../../src/platform/engine.js');
    clock = await import('../../src/lib/clock.js');
    closing = await import('../../src/modules/casework/closing.js');
    await import('../../src/modules/clinical/health.js');
    const { runMigrations } = await import('../../src/db/migrate.js');
    const { syncObjectTables } = await import('../../src/platform/ddl.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    await runMigrations();
    await syncObjectTables();
    const slug = `zztest-closing-${Date.now()}`;
    const agency = await createAgency({ name: 'ZZTEST Closing Agency', slug, timezone: 'America/Los_Angeles' });
    const [row] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [agency.id]);
    const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.agency_admin!, name: 'Avery Admin', email: `avery@${slug}.test`, password: 'violet-Harbor-lamp-1!' });
    const [m] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agency.id, id]);
    admin = { user: { id, name: 'Avery Admin', email: `avery@${slug}.test` }, agency: row!, membership: { id: m!.id, role_id: agency.roles.agency_admin!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles.agency_admin!, key: 'agency_admin', name: 'Admin', record_access: 'all' }, permissions: new Set(), can: () => true, ip: 'test', userAgent: 'test' };
    viewer = { ...admin, can: (p: string) => p.endsWith('.view') };
    const supId = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.supervisor!, name: 'Sam Supervisor', email: `sam@${slug}.test`, password: 'violet-Harbor-lamp-1!' });
    supervisor = { ...admin, user: { id: supId, name: 'Sam Supervisor', email: `sam@${slug}.test` } };
    // Monday 1 March 2027, 10 am Pacific.
    clock.setClockOffset(new Date('2027-03-01T18:00:00Z').getTime() - Date.now());
    program = await engine.createRecord(admin, 'program', { name: 'ZZTEST ECM', type: 'ecm' }, { system: true });
    // The first ECM program brings its workflow. This agency works without one, so that the tasks counted below are the case's own.
    await db.query(`delete from wf_definition where agency_id = $1`, [agency.id]);
    payer = await engine.createRecord(admin, 'payer', { name: 'ZZTEST Plan', payer_id: 'ZZ9', type: 'medi_cal_mcp' }, { system: true });
  });
  afterAll(async () => { clock.setClockOffset(0); await db?.pool.end(); });

  const newCase = async (extra: Record<string, unknown> = {}, origin = 'plan_assignment_file') => {
    n += 1;
    const member = await engine.createRecord(admin, 'member', { first_name: 'Zztest', last_name: `Auth${n}`, date_of_birth: '1980-02-02' }, { system: true });
    const referral = await engine.createRecord(admin, 'referral', { member_id: member.id, program_id: program.id, payer_id: payer.id, status: 'in_review', direction: 'in', origin, received_at: '2027-02-20T17:00:00Z', person_first_name: 'Zztest', person_last_name: `Auth${n}` }, { system: true });
    await engine.createRecord(admin, 'authorization', { member_id: member.id, program_id: program.id, payer_id: payer.id, type: 'initial', status: 'approved', decision_on: '2027-02-21', start_date: '2027-02-21', end_date: '2028-02-20' }, { system: true });
    const episode = await engine.createRecord(admin, 'episode', { member_id: member.id, program_id: program.id, payer_id: payer.id, referral_id: referral.id, stage: 'outreach', care_manager_id: admin.user.id, engagement_status: 'accepted', engagement_status_date: '2027-02-22', populations: ['avoidable_utilization'], ...extra }, { system: true });
    await engine.createRecord(admin, 'eligibility_check', { member_id: member.id, payer_id: payer.id, service_date: '2027-03-01', active: true, run_at: '2027-03-01T17:00:00Z' }, { system: true });
    return { memberId: member.id as string, episodeId: episode.id as string };
  };


  it('reviews graduation, records each reason in its own list, resolves open work, needs a second person, and closes with the dates the return file reads', async () => {
    const A = admin.agency.id;
    const { memberId, episodeId } = await newCase({ stage: 'outreach', enrolled_on: '2026-09-01' });
    await db.query(`update o_episode set stage = 'enrolled' where id = $1`, [episodeId]);
    const task = await engine.createRecord(admin, 'task', { subject: 'ZZTEST call the pharmacy', status: 'open', assignee_id: admin.user.id, member_id: memberId, episode_id: episodeId, due_date: '2027-03-05' }, { system: true });
    await db.query(`insert into portal_todo (agency_id, member_id, kind, title, status, created_by, created_by_name, created_at, updated_at) values ($1, $2, 'upload', 'ZZTEST send a photo of your card', 'open', $3, 'Avery Admin', now(), now())`, [A, memberId, admin.user.id]);
    // The review: continue needs a reason and ends there; discontinue starts the closing.
    let view = await closing.closingView(admin, episodeId);
    expect(view).toMatchObject({ closing: null, reasons: { loopOpen: true } });
    expect(view.reasons.dhcs).toHaveLength(15);
    expect(view.reasons.loop.map((r) => r.label)).not.toContain('Authorization Denied');
    const first = await closing.startReview(admin, episodeId);
    expect((await closing.startReview(admin, episodeId)).id).toBe(first.id);
    await expect(closing.decide(admin, first.id, { decision: 'continue', reason: 'no' })).rejects.toThrow(/Explain in one sentence, based on the goals, the member’s wishes, and the contact record/);
    expect(await closing.decide(admin, first.id, { decision: 'continue', reason: 'ZZTEST: two goals are still open; the member wants to go on.' })).toMatchObject({ status: 'continued', decision: 'continue' });
    expect((await engine.getRecord(admin, 'episode', episodeId, { system: true })).stage).toBe('enrolled');
    const row = await closing.startReview(admin, episodeId);
    expect(row.id).not.toBe(first.id);
    await expect(closing.saveReasons(admin, row.id, { dhcsReason: '1' })).rejects.toThrow(/Decide the graduation review first/);
    await closing.decide(admin, row.id, { decision: 'discontinue', reason: 'ZZTEST: every goal is met and the member agrees ECM can end.' });
    expect(await engine.getRecord(admin, 'episode', episodeId, { system: true })).toMatchObject({ stage: 'closing' });
    // Reasons: each list has its own choice; the plan's own "Authorization Denied" cannot be reported; "Other" needs words.
    await expect(closing.saveReasons(admin, row.id, { dhcsReason: '99' })).rejects.toThrow(/state’s discontinuation reasons/);
    await expect(closing.saveReasons(admin, row.id, { dhcsReason: '1', loopReason: '7' })).rejects.toThrow(/Authorization Denied/);
    await expect(closing.saveReasons(admin, row.id, { dhcsReason: '15' })).rejects.toThrow(/Describe the reason/);
    // "All goals met" while a goal is open: the record contradicts the reason, so it needs a written explanation.
    const plan = await engine.createRecord(admin, 'care_plan', { member_id: memberId, episode_id: episodeId }, { system: true, skipHooks: true }); await db.query(`update o_care_plan set status = 'active' where id = $1`, [plan.id]);
    const goal = await engine.createRecord(admin, 'care_plan_goal', { care_plan_id: plan.id, member_id: memberId, goal: 'ZZTEST find a home', domain: 'housing', status: 'not_started' }, { system: true, skipHooks: true });
    await closing.saveReasons(admin, row.id, { dhcsReason: '1' }); view = await closing.closingView(admin, episodeId);
    expect(view.contradictions).toEqual(['1 goal of 1 is not marked met.']); expect(view.gaps.forApproval.join(' ')).toMatch(/explain the reason under Details/);
    await closing.saveReasons(admin, row.id, { dhcsReason: '1', detail: 'ZZTEST: the home was found last week; the goal is updated at the next visit.' }); expect((await closing.closingView(admin, episodeId)).gaps.forApproval.join(' ')).not.toMatch(/explain the reason/);
    await db.query(`update o_care_plan_goal set status = 'met' where id = $1`, [goal.id]); await closing.saveReasons(admin, row.id, { dhcsReason: '1' });
    view = await closing.closingView(admin, episodeId); expect(view.contradictions).toEqual([]);
    expect(view.reasons.suggestedLoop).toBe('1');
    expect(view.gaps.forApproval).toEqual(expect.arrayContaining(['choose the closed-loop referral reason', 'record the discussion with the member, or why there was none', 'enter the date services are to end', 'record an outcome for 1 open task']));
    await expect(closing.requestApproval(admin, row.id, supervisor.user.id)).rejects.toThrow(/Not ready for approval/);
    await closing.saveReasons(admin, row.id, { dhcsReason: '1', loopReason: '1' });
    await expect(closing.saveDiscussion(admin, row.id, { discussed: true, on: '2027-02-27', note: 'ok' })).rejects.toThrow(/what was discussed/);
    await closing.saveDiscussion(admin, row.id, { discussed: true, on: '2027-02-27', note: 'ZZTEST: talked through what ends and that the clinic visits continue.' });
    await closing.saveHandoff(admin, row.id, { receivingService: 'ZZTEST primary care clinic', levelOfCare: 'Basic population health management', endDate: '2027-03-20' });
    await expect(closing.resolveTask(admin, row.id, String(task.id), { action: 'cancel' })).rejects.toThrow(/Cancellation reason is required/);
    await closing.resolveTask(admin, row.id, String(task.id), { action: 'cancel', reason: 'ZZTEST the pharmacy called back' });
    expect((await engine.getRecord(admin, 'task', String(task.id), { system: true })).status).toBe('cancelled');
    // The closing’s own task (its return by the supervisor) does not hold it, and sending it again finishes that task.
    const own = await (await import('../../src/modules/clinical/common.js')).createTask(admin, { subject: 'ZZTEST correct the closing', assignee_id: admin.user.id, due_date: '2027-03-05', member_id: memberId, episode_id: episodeId, source: 'Case closing', source_key: `closing-returned:${row.id}` });
    expect((await closing.closingView(admin, episodeId)).gaps.forApproval).toEqual([]);
    // A second person approves; the preparer cannot.
    await closing.requestApproval(admin, row.id, supervisor.user.id); expect((await engine.getRecord(admin, 'task', String((own as any).id ?? own), { system: true })).status).toBe('done');
    await expect(closing.saveReasons(admin, row.id, { dhcsReason: '2' })).rejects.toThrow(/The closure is in review/);
    await expect(closing.decideApproval(admin, row.id, 'approved')).rejects.toThrow(/your own work/);
    await expect(closing.decideApproval(supervisor, row.id, 'returned')).rejects.toThrow(/what needs to change/);
    expect(await closing.decideApproval(supervisor, row.id, 'approved')).toMatchObject({ status: 'approved', review_status: 'approved', reviewed_by_name: 'Sam Supervisor' });
    // The plan's form has a notice clock: ten days before services end, counted from the day it was sent.
    view = await closing.closingView(admin, episodeId);
    expect(view.notice).toMatchObject({ days: 10, send_by: '2027-03-10', lead: 19, short: false, state: 'waiting' });
    // This payer has no discontinuation form set up, so nothing more is owed to the plan; the case cannot close before its end date.
    expect(view.form.required).toBe(false);
    await expect(closing.close(admin, row.id)).rejects.toThrow(/closes on or after that day/);
    clock.setClockOffset(new Date('2027-03-22T18:00:00Z').getTime() - Date.now());
    // Forms asked of the member end with the case, like their to-dos.
    const [asked] = await db.query<{ id: string }>(`insert into o_form_assignment (agency_id, number, name, member_id, episode_id, status, items, owner_id, created_at, updated_at) values ($1, 'FA-ZZ-1', 'ZZTEST forms', $2, $3, 'open', '[]', $4, now(), now()) returning id`, [A, memberId, episodeId, admin.user.id]);
    const done = await closing.close(admin, row.id);
    expect((await db.query<{ status: string }>(`select status from o_form_assignment where id = $1`, [asked!.id]))[0]!.status).toBe('cancelled');
    expect(done.closing).toMatchObject({ status: 'closed', closed_by_name: 'Avery Admin' });
    expect(done.episode).toMatchObject({ stage: 'closed', closed_on: '2027-03-20', benefit_end: '2027-03-20', closure_reason: '1', closure_approved_by: supervisor.user.id });
    const [ref] = await db.query<{ loop_status: string; loop_status_date: string; reason: string }>(`select loop_status, to_char(loop_status_date, 'YYYY-MM-DD') as loop_status_date, loop_closure_reason as reason from o_referral where agency_id = $1 and member_id = $2`, [A, memberId]);
    expect(ref).toMatchObject({ loop_status: 'loop_closed', loop_status_date: '2027-03-20', reason: '1' });
    expect((await db.query<{ status: string; cancel_reason: string }>(`select status, cancel_reason from portal_todo where agency_id = $1 and member_id = $2`, [A, memberId]))[0]).toMatchObject({ status: 'cancelled', cancel_reason: 'The case was closed' });
    // Closed stays closed and read-only to a second closing.
    await expect(closing.close(admin, row.id)).rejects.toThrow(/already closed/);
    await expect(closing.startReview(admin, episodeId)).rejects.toThrow(/already closed/);
    clock.setClockOffset(new Date('2027-03-01T18:00:00Z').getTime() - Date.now());
  });

  it('counts short notice, takes "no discussion" with a reason, and a closing can be stopped', async () => {
    const { episodeId } = await newCase({ enrolled_on: '2026-09-01' });
    await db.query(`update o_episode set stage = 'enrolled' where id = $1`, [episodeId]);
    const row = await closing.startReview(admin, episodeId, 'Unable to reach was approved');
    await closing.decide(admin, row.id, { decision: 'discontinue', reason: 'ZZTEST: eight attempts over six weeks with no contact.' });
    await closing.saveReasons(admin, row.id, { dhcsReason: '4', loopReason: '3' });
    await expect(closing.saveDiscussion(admin, row.id, { discussed: false, whyNot: 'n/a' })).rejects.toThrow(/Explain why the member couldn’t take part in the decision/);
    await closing.saveDiscussion(admin, row.id, { discussed: false, whyNot: 'ZZTEST: the member could not be reached by phone, text, letter or visit.' });
    await closing.saveHandoff(admin, row.id, { endDate: '2027-03-04' });
    const view = await closing.closingView(admin, episodeId);
    expect(view.notice).toMatchObject({ send_by: '2027-02-22', lead: 3, short: true, state: 'late' });
    expect(view.outreach).toMatchObject({ attempts: 0 }); expect(view.contradictions).toContain('0 unsuccessful attempts on file.');
    expect(view.closing).toMatchObject({ started_from: 'Unable to reach was approved', discussed: false });
    await expect(closing.cancel(admin, row.id, 'oops')).rejects.toThrow(/why you’re stopping the closure/);
    expect(await closing.cancel(admin, row.id, 'ZZTEST: the member called back and wants to continue.')).toMatchObject({ status: 'cancelled' });
    expect((await engine.getRecord(admin, 'episode', episodeId, { system: true }))).toMatchObject({ stage: 'enrolled', closure_reason: null });
  });

  it('makes a graduation review task at the agency’s interval and when every goal is met, once', async () => {
    const { memberId, episodeId } = await newCase({ enrolled_on: '2026-08-01' });
    await db.query(`update o_episode set stage = 'enrolled' where id = $1`, [episodeId]);
    const mine = async () => (await db.query<{ subject: string; source_key: string }>(`select subject, source_key from o_task where agency_id = $1 and episode_id = $2 and source_key like 'graduation-review:%' and deleted_at is null`, [admin.agency.id, episodeId]));
    await closing.makeGraduationReviews();
    expect((await mine()).map((t) => t.source_key)).toEqual([`graduation-review:${episodeId}:interval:2027-02-01`]);
    await closing.makeGraduationReviews();
    expect(await mine()).toHaveLength(1);
    // Every goal met brings the review up as well.
    await db.query(`insert into o_care_plan (agency_id, member_id, episode_id, number, version, status) values ($1, $2, $3, 'CP-ZZ-G', 1, 'active')`, [admin.agency.id, memberId, episodeId]);
    const [plan] = await db.query<{ id: string }>(`select id from o_care_plan where agency_id = $1 and episode_id = $2`, [admin.agency.id, episodeId]);
    await db.query(`insert into o_care_plan_goal (agency_id, care_plan_id, member_id, goal, status) values ($1, $2, $3, 'ZZTEST stable housing', 'met')`, [admin.agency.id, plan!.id, memberId]);
    await closing.makeGraduationReviews();
    expect((await mine()).map((t) => t.source_key).sort()).toEqual([`graduation-review:${episodeId}:goals:first`, `graduation-review:${episodeId}:interval:2027-02-01`]);
  });
});
