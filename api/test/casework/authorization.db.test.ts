// Authorization for ECM services (flow phase 5): what the request needs, the plan's decision clock in business days,
// a request for more information and the reply, an approval that starts the clocks, a denial, and a late decision.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('authorization for ECM services', () => {
  let db: typeof import('../../src/db/client.js');
  let engine: typeof import('../../src/platform/engine.js');
  let clock: typeof import('../../src/lib/clock.js');
  let auth: typeof import('../../src/modules/casework/authorization.js');
  let admin: Ctx; let viewer: Ctx; let supervisor: Ctx;
  let program: { id: string }; let payer: { id: string };
  let n = 0;

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js');
    db = await import('../../src/db/client.js');
    engine = await import('../../src/platform/engine.js');
    clock = await import('../../src/lib/clock.js');
    auth = await import('../../src/modules/casework/authorization.js');
    const { runMigrations } = await import('../../src/db/migrate.js');
    const { syncObjectTables } = await import('../../src/platform/ddl.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    await runMigrations();
    await syncObjectTables();
    const slug = `zztest-auth-${Date.now()}`;
    const agency = await createAgency({ name: 'ZZTEST Auth Agency', slug, timezone: 'America/Los_Angeles' });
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
    payer = await engine.createRecord(admin, 'payer', { name: 'ZZTEST Plan', payer_id: 'ZZ9', type: 'medi_cal_mcp' }, { system: true });
  });
  afterAll(async () => { clock.setClockOffset(0); await db?.pool.end(); });

  const newCase = async (extra: Record<string, unknown> = {}, origin = 'plan_assignment_file') => {
    n += 1;
    const member = await engine.createRecord(admin, 'member', { first_name: 'Zztest', last_name: `Auth${n}`, date_of_birth: '1980-02-02' }, { system: true });
    const referral = await engine.createRecord(admin, 'referral', { member_id: member.id, program_id: program.id, payer_id: payer.id, status: 'in_review', direction: 'in', origin, received_at: '2027-02-20T17:00:00Z', person_first_name: 'Zztest', person_last_name: `Auth${n}` }, { system: true });
    const episode = await engine.createRecord(admin, 'episode', { member_id: member.id, program_id: program.id, payer_id: payer.id, referral_id: referral.id, stage: 'outreach', care_manager_id: admin.user.id, engagement_status: 'accepted', engagement_status_date: '2027-02-22', populations: ['avoidable_utilization'], populations_confirmed: ['avoidable_utilization'], populations_evidence: 'Test evidence', ...extra }, { system: true });
    await engine.createRecord(admin, 'eligibility_check', { member_id: member.id, payer_id: payer.id, service_date: '2027-03-01', active: true, run_at: '2027-03-01T17:00:00Z' }, { system: true });
    return { memberId: member.id as string, episodeId: episode.id as string };
  };

  it('says what the request needs and when it is due, from the records', async () => {
    const assigned = await newCase();
    let panel = await auth.authorizationPanel(admin, assigned.memberId);
    expect(panel).toMatchObject({ required: true, kind: 'initial', current: null });
    // The plan assigned this member, so no referral form is asked for; Form B is shown as optional.
    expect(panel.checklist!.items.map((i) => [i.key, i.done, Boolean(i.optional)])).toEqual([['engaged', true, false], ['eligible', true, false], ['pof', true, false], ['exclusion', false, true]]);
    expect(panel.checklist!.ready).toBe(true);
    // Engaged 22 Feb: 30 days of services without an authorization end 24 Mar; the request is due five working days before.
    expect(panel.presumptive).toMatchObject({ engaged_on: '2027-02-22', ends_on: '2027-03-24', request_by: '2027-03-17', late: false });
    // A member the agency found needs the plan's referral form sent first.
    const found = await newCase({ populations: [], populations_confirmed: [], populations_evidence: 'Test evidence' }, 'hospital');
    panel = await auth.authorizationPanel(admin, found.memberId);
    expect(panel.checklist!.items.filter((i) => !i.done && !i.optional).map((i) => i.key)).toEqual(['pof', 'referral_form']);
    await expect(auth.submitRequest(admin, found.memberId, { route: 'portal' })).rejects.toThrow(/Not ready to send: a qualified reviewer confirmed at least one Population of Focus; the plan’s ECM referral form was sent/);
    // A person may still send it, saying why, and that is kept on the authorization.
    const sent = await auth.submitRequest(admin, found.memberId, { route: 'portal', overrideReason: 'The plan’s nurse asked us by phone to send it today.' });
    const saved = await engine.getRecord(admin, 'authorization', String(sent.authorizationId), { system: true });
    expect(String(saved.notes)).toMatch(/Sent without: .*Reason: The plan’s nurse asked us by phone/);
    // A named person put it into the plan's portal; once the plan's route names its people, only they can be chosen (PROG-095).
    expect(saved.submitted_by_name).toBe(admin.user.name);
    await db.query(`insert into o_billing_route (id, agency_id, payer_id, transaction, route_type, status, portal_users) select gen_random_uuid(), agency_id, payer_id, 'authorization', 'portal', 'approved', '["Pat Portal"]' from o_authorization where id = $1`, [sent.authorizationId]);
    const next = await newCase({}, 'hospital'); await expect(auth.submitRequest(admin, next.memberId, { route: 'portal', overrideReason: 'ZZTEST' })).rejects.toThrow('Submitted by is required.'); await expect(auth.submitRequest(admin, next.memberId, { route: 'portal', portalUser: 'Someone Else', overrideReason: 'ZZTEST' })).rejects.toThrow(/account on the plan’s portal/);
    const named = await auth.submitRequest(admin, next.memberId, { route: 'portal', portalUser: 'Pat Portal', overrideReason: 'ZZTEST' }); expect((await engine.getRecord(admin, 'authorization', String(named.authorizationId), { system: true })).submitted_by_name).toBe('Pat Portal'); await db.query(`delete from o_billing_route where status = 'approved' and portal_users::text like '%Pat Portal%'`);
    await expect(auth.submitRequest(viewer, assigned.memberId, { route: 'portal' })).rejects.toThrow(/cannot work on authorizations/);
  });

  it('treats a case after release from custody as ECM, and one before release not', async () => {
    const { authUse } = await import('../../src/modules/casework/auth-use.js'); const kind = async (type: string) => { const p = await engine.createRecord(admin, 'program', { name: `ZZTEST ${type}`, type }, { system: true }); return newCase({ program_id: p.id }); };
    const after = await kind('reentry'); expect(await auth.authorizationPanel(admin, after.memberId)).toMatchObject({ required: true, kind: 'initial' });
    const sent = await auth.submitRequest(admin, after.memberId, { route: 'portal', overrideReason: 'ZZTEST asked by phone to send it today.' }); expect(await engine.getRecord(admin, 'authorization', String(sent.authorizationId), { system: true })).toMatchObject({ episode_id: after.episodeId });
    expect((await authUse(admin, String(sent.authorizationId))).ecm).toBe(true);
    const before = await kind('prerelease'); expect((await auth.authorizationPanel(admin, before.memberId)).required).not.toBe(true); await expect(auth.submitRequest(admin, before.memberId, { route: 'portal' })).rejects.toThrow();
  });

  it('keeps the plan’s decision clock in business days, stops it while the plan waits for more, and restarts it on the reply', async () => {
    const { memberId } = await newCase();
    await expect(auth.submitRequest(admin, memberId, { route: 'portal', requestedOn: '2027-03-02' })).rejects.toThrow(/future/);
    // Sent Monday 1 March: five business days is Monday 8 March.
    const sent = await auth.submitRequest(admin, memberId, { route: 'portal', reference: 'Portal 7781', unitsRequested: 40 });
    expect(sent.decisionDue).toBe('2027-03-08');
    await expect(auth.submitRequest(admin, memberId, { route: 'portal' })).rejects.toThrow(/already with the plan/);
    const id = String(sent.authorizationId);
    let panel = await auth.authorizationPanel(admin, memberId);
    expect(panel.current).toMatchObject({ status: 'submitted', requested_on: '2027-03-01', decision_due: '2027-03-08', submitted_via: 'portal', request_reference: 'Portal 7781', decision_late: false });
    expect(panel.checklist).toBeNull();

    await expect(auth.recordInfoRequest(admin, id, { what: ' ', dueOn: '2027-03-05' })).rejects.toThrow(/what the plan asked for/);
    await auth.recordInfoRequest(admin, id, { what: 'Hospital discharge summary', dueOn: '2027-03-05' });
    panel = await auth.authorizationPanel(admin, memberId);
    expect(panel.current).toMatchObject({ status: 'pended', info_requested: 'Hospital discharge summary', info_due: '2027-03-05', decision_due: null });
    // Replied Thursday 4 March: the plan's five business days run to Thursday 11 March.
    clock.setClockOffset(new Date('2027-03-04T18:00:00Z').getTime() - Date.now());
    expect((await auth.recordInfoReply(admin, id, { reference: 'Portal 7790' })).decisionDue).toBe('2027-03-11');

    // No decision by the due date: the care manager is told once.
    clock.setClockOffset(new Date('2027-03-12T18:00:00Z').getTime() - Date.now());
    expect((await auth.authorizationPanel(admin, memberId)).current!.decision_late).toBe(true);
    const notices = async () => (await db.query(`select 1 from notification where agency_id = $1 and event = 'authorization.decision_late' and link like $2`, [admin.agency.id, `%${id}`])).length;
    await auth.flagLateDecisions();
    await auth.flagLateDecisions();
    expect(await notices()).toBe(1);

    // The approval is recorded from the plan's notice, with its number and period.
    await expect(auth.recordDecision(admin, id, { decision: 'approved' })).rejects.toThrow(/plan’s authorization number/);
    await expect(auth.recordDecision(admin, id, { decision: 'approved', evidenceSource: 'portal', planReference: 'w1234567', startDate: '2027-03-12', endDate: '2027-03-01' })).rejects.toThrow(/cannot end before it starts/);
    await auth.recordDecision(admin, id, { decision: 'approved', evidenceSource: 'portal', planReference: 'w1234567', startDate: '2027-03-12', endDate: '2028-03-11', unitsAuthorized: 40 });
    const approved = await engine.getRecord(admin, 'authorization', id, { system: true });
    expect(approved).toMatchObject({ status: 'approved', plan_reference: 'W1234567', decision_on: '2027-03-12', renewal_due: '2028-03-01' });
    await expect(auth.recordDecision(admin, id, { decision: 'denied', reason: 'x' })).rejects.toThrow(/already decided/);
    // With an approved authorization the next request is a reauthorization, which needs the updated care plan form.
    panel = await auth.authorizationPanel(admin, memberId);
    expect(panel).toMatchObject({ kind: 'reauthorization', presumptive: null, checklist: null });
    // Within 60 days of the end, the renewal checklist appears and asks for the updated care plan form.
    clock.setClockOffset(new Date('2028-02-01T18:00:00Z').getTime() - Date.now());
    panel = await auth.authorizationPanel(admin, memberId);
    expect(panel.checklist!.items.find((i) => i.key === 'care_plan')).toMatchObject({ done: false });
    clock.setClockOffset(new Date('2027-03-01T18:00:00Z').getTime() - Date.now());
  });

  it('gives a task whose date has passed its true date, so that it shows as overdue', async () => {
    const { memberId } = await newCase(); clock.setClockOffset(new Date('2027-03-01T18:00:00Z').getTime() - Date.now());
    const id = String((await auth.submitRequest(admin, memberId, { route: 'portal', reference: 'P-9' })).authorizationId);
    // The plan asked last month and the reply date is over before anybody records it.
    await auth.recordInfoRequest(admin, id, { what: 'ZZTEST progress note', askedOn: '2027-02-15', dueOn: '2027-02-22' });
    const due = async (step: string) => (await db.query<{ due: string }>(`select to_char(due_date, 'YYYY-MM-DD') as due from o_task where agency_id = $1 and source_key = $2 and deleted_at is null`, [admin.agency.id, `authorization:${id}:${step}`]))[0]?.due;
    expect(await due('reply')).toBe('2027-02-22');
    await auth.flagLateDecisions();
    await auth.recordInfoReply(admin, id, { reference: 'P-10' });
    const { decision_due: decisionDue } = (await db.query<{ decision_due: string }>(`select to_char(decision_due, 'YYYY-MM-DD') as decision_due from o_authorization where id = $1`, [id]))[0]!;
    clock.setClockOffset(new Date('2027-03-20T18:00:00Z').getTime() - Date.now()); await db.query(`update o_authorization set decision_overdue_flagged_at = null where id = $1`, [id]); await auth.flagLateDecisions();
    expect(await due('late')).toBe(decisionDue);
    clock.setClockOffset(new Date('2027-03-01T18:00:00Z').getTime() - Date.now());
  });

  it('withdraws, copies, appeals and confirms with their reasons, and shows every step', async () => {
    const act = async (name: string, input: unknown) => (await (await import('../../src/platform/actions.js')).runAction(admin, name, input)) as any; await import('../../src/modules/casework/auth-actions.js'); const { memberId } = await newCase(); const open = (key: string) => db.query<{ subject: string }>(`select subject from o_task where agency_id = $1 and source_key = $2 and deleted_at is null and status not in ('done', 'cancelled')`, [admin.agency.id, key]);
    const id = String((await auth.submitRequest(admin, memberId, { route: 'portal', reference: 'P-1' })).authorizationId); await auth.recordInfoRequest(admin, id, { what: 'ZZTEST discharge summary', dueOn: '2027-03-05' }); expect(await open(`authorization:${id}:reply`)).toMatchObject([{ subject: 'Send the plan what it asked for' }]); await auth.recordInfoReply(admin, id, { reference: 'P-2' }); expect(await open(`authorization:${id}:reply`)).toEqual([]);
    clock.setClockOffset(new Date('2027-03-12T18:00:00Z').getTime() - Date.now()); await auth.flagLateDecisions(); expect(await open(`authorization:${id}:late`)).toHaveLength(1); await auth.recordDecision(admin, id, { decision: 'denied', reason: 'ZZTEST not enough' }); expect(await open(`authorization:${id}:late`)).toEqual([]);
    // The member's period comes from what is on file for the plan, and nothing is guessed without it.
    expect(await act('get_authorization_appeal_period', { authorization_id: id })).toMatchObject({ days: null }); const [of] = await db.query<{ payer_id: string }>(`select payer_id from o_authorization where id = $1`, [id]);
    await db.query(`insert into o_plan_requirement (agency_id, payer_id, appeal_days, source, source_edition) values ($1, $2, 60, 'ZZTEST manual', '2027')`, [admin.agency.id, of!.payer_id]);
    expect(await act('get_authorization_appeal_period', { authorization_id: id })).toEqual({ notice_on: '2027-03-12', days: 60, source: 'ZZTEST manual, 2027', confirmed: false });
    await act('record_authorization_appeal', { authorization_id: id, kind: 'reconsideration', due_on: '2027-04-01' }); expect(await open(`authorization:${id}:appeal:reconsideration`)).toHaveLength(1); const seen = await act('get_authorization_steps', { authorization_id: id }); expect(seen.steps.map((x: any) => x.step)).toEqual(['Sent to the plan', 'The plan requested more information', 'Reply sent to the plan', 'Denied']); expect(seen.expected.map((x: any) => x.on)).toEqual(['2027-03-13', '2027-03-16']);
    const other = await engine.createRecord(admin, 'payer', { name: 'ZZTEST Other', type: 'medi_cal_mcp' }, { system: true }); const cover = await engine.createRecord(admin, 'coverage', { member_id: memberId, payer_id: other.id, member_number_text: '91234567A', effective_date: '2027-01-01' }, { system: true }); const copy = await engine.getRecord(admin, 'authorization', (await act('copy_authorization', { authorization_id: id, coverage_id: cover.id })).authorization_id, { system: true }); expect(copy).toMatchObject({ status: 'draft', payer_id: other.id, plan_reference: null, start_date: null, units_authorized: null, evidence_source: null });
    await expect(engine.updateRecord(admin, 'authorization', copy.id, { status: 'approved', decision_on: '2027-03-12', plan_reference: 'W1' })).rejects.toThrow('evidence source'); await act('withdraw_authorization', { authorization_id: copy.id, reason: 'ZZTEST not needed' }); await expect(act('withdraw_authorization', { authorization_id: copy.id, reason: 'again' })).rejects.toThrow('already closed'); await expect(engine.deleteRecord(admin, 'authorization', id)).rejects.toThrow('cannot be deleted');
    const old = await engine.createRecord(admin, 'authorization', { member_id: memberId, payer_id: payer.id, status: 'approved', plan_reference: 'W7654321', start_date: '2027-01-01', end_date: '2027-12-31', imported_unverified: true }, { system: true }); expect(await act('confirm_imported_authorizations', { authorization_ids: [old.id], source: 'portal' })).toEqual({ confirmed: 1 }); expect((await engine.getRecord(admin, 'authorization', old.id, { system: true })).imported_unverified).toBe(false); clock.setClockOffset(new Date('2027-03-01T18:00:00Z').getTime() - Date.now());
  });

  it('decides an urgent request in 72 hours, and a denial leaves a task and keeps the case', async () => {
    const { memberId, episodeId } = await newCase();
    const sent = await auth.submitRequest(admin, memberId, { route: 'x12_278', expedited: true });
    expect(sent.decisionDue).toBe('2027-03-04');
    const id = String(sent.authorizationId);
    await expect(auth.recordDecision(admin, id, { decision: 'denied' })).rejects.toThrow(/reason the plan gave/);
    await auth.recordDecision(admin, id, { decision: 'denied', reason: 'Does not meet a Population of Focus on the plan’s records.' });
    expect(await engine.getRecord(admin, 'authorization', id, { system: true })).toMatchObject({ status: 'denied', decision_on: '2027-03-01' });
    const [task] = await db.query<{ subject: string; assignee_id: string; priority: string }>(`select subject, assignee_id, priority from o_task where agency_id = $1 and episode_id = $2 and subject like '%about the denied authorization%'`, [admin.agency.id, episodeId]);
    expect(task).toMatchObject({ assignee_id: admin.user.id, priority: 'high' });
    expect((await engine.getRecord(admin, 'episode', episodeId, { system: true })).stage).not.toBe('closed');
    // After a denial a new request can be made.
    expect((await auth.authorizationPanel(admin, memberId)).checklist).not.toBeNull();
    expect((await auth.submitRequest(admin, memberId, { route: 'portal' })).decisionDue).toBe('2027-03-08');
  });

  it('renews: staged alerts, a checklist that says ready, missing or out of date, the still-needed decision, the supervisor’s approval, and its own record', async () => {
    const { memberId, episodeId } = await newCase();
    const A = admin.agency.id;
    const first = await engine.createRecord(admin, 'authorization', { member_id: memberId, episode_id: episodeId, payer_id: payer.id, program_id: program.id, type: 'initial', status: 'approved', plan_reference: 'W7000001', decision_on: '2026-09-12', start_date: '2026-09-10', end_date: '2027-03-20' }, { system: true });
    let panel = await auth.authorizationPanel(admin, memberId);
    expect(panel).toMatchObject({ kind: 'reauthorization', renewal: { due: true, ends_on: '2027-03-20', alert_days: [30, 14, 7], lapse: null, draft_id: null } });
    const state = (key: string) => panel.checklist!.items.find((i) => i.key === key)?.state;
    expect([state('plan_reviewed'), state('care_plan'), state('still_needs'), state('extra_unknown')]).toEqual(['missing', 'missing', 'missing', 'to_confirm']);
    // People are told once at each of the agency's lead times, and once more when the period has ended.
    const titles = async () => (await db.query<{ title: string }>(`select title from notification where agency_id = $1 and title like 'Authorization ${String(first.number)}%' order by created_at`, [A])).map((r) => r.title);
    await auth.flagExpiring();
    expect(await titles()).toEqual(expect.arrayContaining([`Authorization ${String(first.number)} ends in 19 days`]));
    const count = (await titles()).length;
    await auth.flagExpiring();
    expect((await titles()).length).toBe(count);
    clock.setClockOffset(new Date('2027-03-10T18:00:00Z').getTime() - Date.now());
    await auth.flagExpiring();
    expect(await titles()).toEqual(expect.arrayContaining([`Authorization ${String(first.number)} ends in 10 days`]));
    clock.setClockOffset(new Date('2027-03-01T18:00:00Z').getTime() - Date.now());

    // The renewal starts as one draft. The decision that the member still needs the service is a person's, with a reason.
    const { authorizationId } = await auth.startRenewal(admin, memberId);
    expect((await auth.startRenewal(admin, memberId)).authorizationId).toBe(authorizationId);
    expect(await engine.getRecord(admin, 'authorization', String(authorizationId), { system: true })).toMatchObject({ type: 'reauthorization', status: 'draft', start_date: '2027-03-21' });
    await expect(auth.decideContinue(admin, memberId, { decision: 'continue', note: 'yes' })).rejects.toThrow(/Enter the reason/);
    await auth.decideContinue(admin, memberId, { decision: 'continue', note: 'ZZTEST: two of four goals are still open and housing is not stable.' });
    await expect(auth.requestPacketReview(admin, memberId, supervisor.user.id)).rejects.toThrow(/not ready for review/);
    // A care plan reviewed and a Form D made final before this authorization began are out of date, not ready.
    await db.query(`insert into o_care_plan (agency_id, member_id, episode_id, number, version, status, last_reviewed_on) values ($1, $2, $3, 'CP-ZZ-1', 1, 'active', '2026-08-01')`, [A, memberId, episodeId]);
    await db.query(`insert into o_plan_form (agency_id, member_id, episode_id, number, form_kind, form_id, form_title, status, version, finalized_at) values ($1, $2, $3, 'PF-ZZ-1', 'care_plan', 'cencal_d', 'Care Management Plan', 'finalized', 1, '2026-08-02T18:00:00Z')`, [A, memberId, episodeId]);
    panel = await auth.authorizationPanel(admin, memberId);
    expect([state('plan_reviewed'), state('care_plan'), state('still_needs')]).toEqual(['out_of_date', 'out_of_date', 'ready']);
    await db.query(`update o_care_plan set last_reviewed_on = '2027-02-25' where agency_id = $1 and episode_id = $2`, [A, episodeId]);
    await db.query(`update o_plan_form set finalized_at = '2027-02-26T18:00:00Z' where agency_id = $1 and episode_id = $2`, [A, episodeId]);
    panel = await auth.authorizationPanel(admin, memberId);
    expect([state('plan_reviewed'), state('care_plan')]).toEqual(['ready', 'ready']);
    // The packet goes to the plan only after a supervisor approved it.
    await expect(auth.submitRequest(admin, memberId, { route: 'portal' })).rejects.toThrow(/Send the packet to a supervisor/);
    await auth.requestPacketReview(admin, memberId, supervisor.user.id);
    await expect(auth.submitRequest(admin, memberId, { route: 'portal' })).rejects.toThrow(/waiting for its reviewer/);
    await expect(auth.decidePacketReview(admin, String(authorizationId), 'approved')).rejects.toThrow(/your own work/);
    await expect(auth.decidePacketReview(supervisor, String(authorizationId), 'returned')).rejects.toThrow(/what needs to change/);
    await auth.decidePacketReview(supervisor, String(authorizationId), 'returned', 'ZZTEST: add the housing goal to Form D.');
    expect((await db.query(`select 1 from o_task where agency_id = $1 and subject = 'Correct the renewal packet and send it for approval again' and assignee_id = $2`, [A, admin.user.id])).length).toBe(1);
    await expect(auth.submitRequest(admin, memberId, { route: 'portal' })).rejects.toThrow(/returned the packet/);
    await auth.requestPacketReview(admin, memberId, supervisor.user.id);
    await auth.decidePacketReview(supervisor, String(authorizationId), 'approved');
    expect((await db.query<{ status: string }>(`select status from o_review_item where agency_id = $1 and object = 'authorization' and record_id = $2`, [A, authorizationId]))[0]!.status).toBe('approved');
    const sent = await auth.submitRequest(admin, memberId, { route: 'portal', startDate: '2027-03-21', endDate: '2027-09-20' });
    expect(sent.authorizationId).toBe(authorizationId);
    // The plan's approval is its own record with its own dates; the earlier one is unchanged.
    await auth.recordDecision(admin, String(authorizationId), { decision: 'approved', evidenceSource: 'portal', planReference: 'w7000002', startDate: '2027-03-21', endDate: '2027-09-20' });
    expect(await engine.getRecord(admin, 'authorization', String(authorizationId), { system: true })).toMatchObject({ status: 'approved', type: 'reauthorization', plan_reference: 'W7000002', start_date: '2027-03-21', end_date: '2027-09-20' });
    expect(await engine.getRecord(admin, 'authorization', String(first.id), { system: true })).toMatchObject({ status: 'approved', plan_reference: 'W7000001', end_date: '2027-03-20' });
    expect((await auth.authorizationPanel(admin, memberId)).renewal).toMatchObject({ due: false, ends_on: '2027-09-20', lapse: null });
  });

  it('shows a lapse when the end date passes with nothing approved, and stops the renewal when the member is ready to step down', async () => {
    const { memberId, episodeId } = await newCase();
    await engine.createRecord(admin, 'authorization', { member_id: memberId, episode_id: episodeId, payer_id: payer.id, program_id: program.id, type: 'initial', status: 'approved', plan_reference: 'W7000009', start_date: '2026-08-21', end_date: '2027-02-20' }, { system: true });
    await db.query(`insert into o_note (agency_id, member_id, episode_id, type, status, service_date, contact_method) values ($1, $2, $3, 'care_coordination', 'signed', '2027-02-24', 'phone')`, [admin.agency.id, memberId, episodeId]);
    const panel = await auth.authorizationPanel(admin, memberId);
    expect(panel.renewal).toMatchObject({ due: true, lapse: { since: '2027-02-20', with_plan: false, notes_after: 1 } });
    await auth.flagExpiring();
    expect((await db.query(`select 1 from notification where agency_id = $1 and title like '%has ended with no renewal approved'`, [admin.agency.id])).length).toBeGreaterThan(0);
    const out = await auth.decideContinue(admin, memberId, { decision: 'step_down', note: 'ZZTEST: all goals met; the member agrees ECM can end.' });
    expect(out.decision).toBe('step_down');
    expect((await db.query<{ status: string }>(`select status from o_authorization where agency_id = $1 and member_id = $2 and type = 'reauthorization'`, [admin.agency.id, memberId]))[0]!.status).toBe('cancelled');
    expect((await db.query<{ subject: string }>(`select subject from o_task where id = $1`, [out.taskId]))[0]!.subject).toContain('Finish the graduation review');
    // The earlier authorization and the note after its end are untouched.
    expect((await db.query(`select 1 from o_note where agency_id = $1 and member_id = $2 and deleted_at is null`, [admin.agency.id, memberId])).length).toBe(1);
  });
});
