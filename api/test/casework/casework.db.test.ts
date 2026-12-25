// The case reacts to real work (src/modules/casework/engine.ts). Every person here is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('case engine', () => {
  let db: typeof import('../../src/db/client.js');
  let engine: typeof import('../../src/platform/engine.js');
  let clock: typeof import('../../src/lib/clock.js');
  let admin: Ctx;
  const get = (object: string, id: string) => engine.getRecord(admin, object, id, { system: true });

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); await (await (await import('../../src/app.js')).buildApp()).close(); // loads every module, so that an empty database gets every table
    db = await import('../../src/db/client.js');
    engine = await import('../../src/platform/engine.js');
    clock = await import('../../src/lib/clock.js');
    const { runMigrations } = await import('../../src/db/migrate.js');
    const { syncObjectTables } = await import('../../src/platform/ddl.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    await runMigrations();
    await syncObjectTables();
    (await import('../../src/modules/casework/engine.js')).installCasework();
    await import('../../src/modules/clinical/transitions.js'); await import('../../src/modules/clinical/careplans.js');
    const slug = `zztest-case-${Date.now()}`;
    const agency = await createAgency({ name: 'ZZTEST Case Agency', slug, timezone: 'America/Los_Angeles' });
    const [row] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [agency.id]);
    const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.agency_admin!, name: 'Avery Admin', email: `avery@${slug}.test`, password: 'violet-Harbor-lamp-1!' });
    const [membership] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agency.id, id]);
    admin = { user: { id, name: 'Avery Admin', email: `avery@${slug}.test` }, agency: row!, membership: { id: membership!.id, role_id: agency.roles.agency_admin!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles.agency_admin!, key: 'agency_admin', name: 'Admin', record_access: 'all' }, permissions: new Set(), can: () => true, ip: 'test', userAgent: 'test' };
    clock.setClockOffset(new Date('2027-03-01T18:00:00Z').getTime() - Date.now());
  });
  afterAll(() => clock.setClockOffset(0));

  it('moves the episode and member along as the work happens', async () => {
    const program = await engine.createRecord(admin, 'program', { name: 'ZZTEST ECM', type: 'ecm' }, { system: true });
    const payer = await engine.createRecord(admin, 'payer', { name: 'CenCal Health', payer_id: 'ZZ9', type: 'medi_cal_mcp' }, { system: true });
    const member = await engine.createRecord(admin, 'member', { first_name: 'Zztest', last_name: 'Delgado', date_of_birth: '1980-02-02' }, { system: true });
    expect(member.status).toBe('prospect');
    const referral = await engine.createRecord(admin, 'referral', {
      arrived_by: 'Phone', referral_type: 'community', referrer_relationship: 'Nurse', source_organization_id: (await engine.createRecord(admin, 'organization', { name: 'ZZTEST Referring Clinic' }, { system: true })).id,
      member_id: member.id, program_id: program.id, payer_id: payer.id, status: 'new', direction: 'in', received_at: '2027-03-01T17:00:00Z', origin: 'hospital',
      // The DHCS referral elements: a referral is accepted only with them on file.
      person_first_name: 'Zztest', person_last_name: 'Delgado', person_dob: '1980-02-02', person_cin: '90000001D', person_phone: '8055550111', person_language: 'english',
      referrer_name: 'ZZTEST Hospital', referrer_phone: '8055550122', referral_date: '2027-02-28', populations: ['avoidable_utilization'], member_aware: 'yes',
    }, { system: true });

    // Accepting the referral opens the episode and links both ways.
    await engine.updateRecord(admin, 'referral', referral.id, { status: 'converted' });
    const accepted = await get('referral', referral.id);
    expect(accepted.decided_at).toBeTruthy();
    const episodeId = String(accepted.episode_id);
    let episode = await get('episode', episodeId);
    expect(episode).toMatchObject({ member_id: member.id, program_id: program.id, payer_id: payer.id, referral_id: referral.id });

    // A care manager is assigned today. Coverage was never checked, so the case stays in Referral and one task asks for the check.
    await engine.updateRecord(admin, 'episode', episodeId, { care_manager_id: admin.user.id });
    episode = await get('episode', episodeId);
    expect(episode).toMatchObject({ stage: 'referral', assigned_on: '2027-03-01' });
    const asked = () => db.query<{ status: string }>(`select status from o_task where episode_id = $1 and source_key = $2`, [episodeId, `episode:${episodeId}:coverage`]);
    expect((await asked()).map((t) => t.status)).toEqual(['open']);
    await expect(engine.updateRecord(admin, 'episode', episodeId, { stage: 'outreach' })).rejects.toThrow(/check the member’s coverage/);

    // Two outreach attempts, the second reaches the member.
    await engine.createRecord(admin, 'outreach_attempt', { member_id: member.id, attempted_at: '2027-03-01T18:00:00Z', method: 'phone', outcome: 'no_answer' });
    await engine.createRecord(admin, 'outreach_attempt', { member_id: member.id, attempted_at: '2027-03-02T18:00:00Z', method: 'phone', outcome: 'reached' });
    episode = await get('episode', episodeId);
    expect(episode).toMatchObject({ outreach_attempts: 2, outreach_started_on: '2027-03-01', last_contact_on: '2027-03-02' });
    expect(episode.engagement_status ?? 'pending').toBe('pending'); // only suggested until a person confirms it (MEMB-202)
    // CenCal's minimum: three attempts with one in person (four for hard-to-reach members). Two phone calls are not enough.
    expect(episode).toMatchObject({ outreach_attempts_required: 3, outreach_in_person: 0, outreach_minimum_met: false, benefit_start: null }); // attempts are never a delivered service (MEMB-188)
    await engine.createRecord(admin, 'outreach_attempt', { member_id: member.id, attempted_at: '2027-03-03T18:00:00Z', method: 'in_person', place_of_service: '12', outcome: 'not_home' });
    expect(await get('episode', episodeId)).toMatchObject({ outreach_attempts: 3, outreach_in_person: 1, outreach_minimum_met: true });
    await engine.updateRecord(admin, 'episode', episodeId, { populations: ['homeless_adult'] });
    expect(await get('episode', episodeId)).toMatchObject({ outreach_attempts_required: 4, outreach_minimum_met: false });

    // An active eligibility answer: an empty county is filled and a date on file stays, member county, episode milestone.
    const coverage = await engine.createRecord(admin, 'coverage', { member_id: member.id, payer_id: payer.id, effective_date: '2026-12-01', status: 'active' }, { system: true });
    await engine.createRecord(admin, 'eligibility_check', { member_id: member.id, payer_id: payer.id, coverage_id: coverage.id, service_date: '2027-03-01', active: true, coverage_start: '2027-01-01', county_code: '42', run_at: '2027-03-01T18:00:00Z' }, { system: true });
    expect(await get('coverage', coverage.id)).toMatchObject({ effective_date: '2026-12-01', county: 'santa_barbara' });
    expect((await get('member', member.id)).county).toBe('santa_barbara');
    // The answer lets the case go on, and the task that asked for it is done.
    expect(await get('episode', episodeId)).toMatchObject({ eligibility_verified_on: '2027-03-01', stage: 'outreach' });
    expect((await asked()).map((t) => t.status)).toEqual(['done']);

    // Accepted plus an approved authorization: still not enrolled. The authorization's dates are the authorized period, not the benefit.
    await engine.updateRecord(admin, 'episode', episodeId, { engagement_status: 'accepted' });
    await engine.createRecord(admin, 'authorization', { member_id: member.id, payer_id: payer.id, episode_id: episodeId, status: 'approved', start_date: '2027-03-03', end_date: '2027-09-03', units_authorized: 10 }, { system: true });
    episode = await get('episode', episodeId);
    expect(episode).toMatchObject({ stage: 'outreach', enrolled_on: null, benefit_start: null, benefit_end: null });

    // The first ECM service after the member agreed (a signed note that is not outreach) starts the benefit on its date,
    // the member becomes Active, and a person is asked to confirm the date. The note is linked and records the contact.
    const note = await engine.createRecord(admin, 'note', { member_id: member.id, type: 'care_coordination', service_date: '2027-03-05', status: 'draft' }, { system: true });
    expect((await get('note', note.id)).episode_id).toBe(episodeId);
    // The sharing form is optional: nothing waits for it. The first service only suggests the date (MEMB-204, MEMB-205).
    await engine.updateRecord(admin, 'note', note.id, { status: 'signed' }, { system: true });
    expect((await get('episode', episodeId)).stage).toBe('outreach');
    expect(await get('episode', episodeId)).toMatchObject({ stage: 'outreach', benefit_start: null, benefit_start_suggested: '2027-03-05' });
    await engine.createRecord(admin, 'consent', { member_id: member.id, type: 'ascmi_ab133', declined: true, declined_on: '2027-03-04' }, { system: true });
    // The workflow of the case asks for the same step: the two are one task.
    const confirm = () => db.query<{ status: string }>(`select status from o_task where episode_id = $1 and (source_key = $2 or source_key like 'wf:%:d_enroll')`, [episodeId, `episode:${episodeId}:enroll`]);
    expect((await confirm()).map((t) => t.status)).toEqual(['open']);
    const { runAction } = await import('../../src/platform/actions.js');
    await expect(runAction(admin, 'confirm_enrollment', { episode_id: episodeId, on: '2027-12-01' })).rejects.toThrow(/future/);
    await expect(runAction(admin, 'confirm_enrollment', { episode_id: episodeId, on: '2027-03-01' })).rejects.toThrow(/can’t be earlier/);
    clock.setClockOffset(new Date('2027-03-05T20:00:00Z').getTime() - Date.now());
    await runAction(admin, 'confirm_enrollment', { episode_id: episodeId });
    clock.setClockOffset(new Date('2027-03-01T18:00:00Z').getTime() - Date.now());
    expect((await confirm()).map((t) => t.status)).toEqual(['done']);
    expect(await db.query(`select 1 from o_task where episode_id = $1 and source_key = $2`, [episodeId, `consent_offer:${member.id}`])).toHaveLength(0);
    expect(await get('episode', episodeId)).toMatchObject({ stage: 'enrolled', enrolled_on: '2027-03-05', benefit_start: '2027-03-05', last_contact_on: '2027-03-05', next_contact_due: '2027-04-04' });
    await expect.poll(async () => (await get('member', member.id)).status).toBe('active'); // a listener, after the save
    // The member page's case overview (CM-S06) shows the stage, the consent choice and the authorization.
    const { caseOverview } = await import('../../src/modules/casework/overview.js');
    const overview = await caseOverview(admin, member.id);
    expect(overview.episode).toMatchObject({ id: episodeId, stage: 'enrolled' });
    expect(overview.stages.find((x) => x.state === 'current')!.key).toBe('enrolled');
    expect(overview.consent.ascmi!.status).toBe('declined');
    expect(overview.authorizations.service).toMatchObject({ status: 'approved' });
    expect(overview.contacts.some((c) => c.kind === 'note')).toBe(true);
    // Grievances stand on the timeline under their own readers: one about the person looking is not there for them (MEMB-213).
    const file = (more: Record<string, unknown>) => engine.createRecord(admin, 'grievance', { member_id: member.id, kind: 'grievance', received_on: '2027-03-04', description: 'ZZTEST', ...more }, { system: true, incomplete: true });
    const shown = await file({}); const about = await file({ subject_user_id: admin.user.id });
    const { memberTimeline } = await import('../../src/modules/casework/timeline.js');
    const grievances = (await memberTimeline(admin, member.id, { objects: ['grievance'] })).entries.map((e) => e.recordId);
    expect(grievances).toContain(String(shown.id)); expect(grievances).not.toContain(String(about.id));
    expect(await confirm()).toHaveLength(1);

    // Closing: closing date, and the member becomes Inactive with no other open episode.
    const [reason] = (await engine.agencyPicklists(admin.agency.id)).find((l) => l.key === 'closure_reason')!.options;
    // A person cannot close a case from the record form: the closing screen does it, with its reasons and handoff.
    await expect(engine.updateRecord(admin, 'episode', episodeId, { stage: 'closed', closure_reason: reason!.value })).rejects.toThrow(/Close this case/);
    // The case closes after the enrollment of March 5: what came last decides whether the member is active.
    clock.setClockOffset(new Date('2027-03-06T18:00:00Z').getTime() - Date.now());
    await engine.updateRecord(admin, 'episode', episodeId, { stage: 'closed', closure_reason: reason!.value }, { system: true });
    expect((await get('episode', episodeId)).closed_on).toBe('2027-03-06');
    expect((await get('member', member.id)).status).toBe('inactive');
    clock.setClockOffset(new Date('2027-03-01T18:00:00Z').getTime() - Date.now());

    // The activity panel rolls up what happened on related records, for the case and for the member. Every source is
    // read against a database built from the definitions alone, so a column that is not there fails here, not on a screen.
    const { relatedActivity } = await import('../../src/modules/casework/activity.js');
    const failed: unknown[] = []; const spy = console.error; console.error = (...args: unknown[]) => { failed.push(args); };
    const onCase = await relatedActivity(admin, 'episode', episodeId);
    const onMember = await relatedActivity(admin, 'member', member.id);
    console.error = spy;
    expect(failed).toEqual([]);
    expect(new Set(onCase.map((e) => e.meta.kind))).toContain('outreach_attempt');
    expect(onMember.length).toBeGreaterThanOrEqual(onCase.filter((e) => e.meta.kind !== 'outreach_attempt' && e.meta.kind !== 'assignment').length);
  });

  it('carries what the case already holds into new records', async () => {
    const program = await engine.createRecord(admin, 'program', { name: 'ZZTEST ECM 2', type: 'ecm' }, { system: true });
    const payer = await engine.createRecord(admin, 'payer', { name: 'ZZTEST Medi-Cal Plan', payer_id: 'ZZ8', type: 'medi_cal_mcp' }, { system: true });
    const member = await engine.createRecord(admin, 'member', { first_name: 'Zztest', last_name: 'Carry', date_of_birth: '1975-05-05', cin: '91234567A' }, { system: true });
    // Coverage takes the Medi-Cal ID as the member ID, and no start date is needed.
    const coverage = await engine.createRecord(admin, 'coverage', { member_id: member.id, payer_id: payer.id, status: 'active' });
    expect(coverage.member_number_text).toBe('91234567A');
    // A new episode takes program, payer and referral from the member's referral.
    const referral = await engine.createRecord(admin, 'referral', { member_id: member.id, program_id: program.id, payer_id: payer.id, status: 'in_review', direction: 'in', received_at: '2027-03-01T17:00:00Z' }, { system: true });
    const episode = await engine.createRecord(admin, 'episode', { member_id: member.id });
    expect(episode).toMatchObject({ program_id: program.id, payer_id: payer.id, referral_id: referral.id });
    // Without the plan's decision date a person cannot record the approval: the deadlines run from it, so it is never assumed.
    await expect(engine.createRecord(admin, 'authorization', { member_id: member.id, status: 'approved', start_date: '2027-03-01', end_date: '2027-08-31' })).rejects.toThrow(/date of the plan’s decision/);
    // An authorization started from the member finds the episode and takes member, payer and program from it.
    const auth = await engine.createRecord(admin, 'authorization', { member_id: member.id, status: 'approved', evidence_source: 'portal', plan_reference: 'W1000001', decision_on: '2027-02-26', start_date: '2027-03-01', end_date: '2027-08-31', service_code: 'G9008', modifiers: 'U1', diagnosis_code: 'Z59.00' });
    expect(auth).toMatchObject({ episode_id: episode.id, payer_id: payer.id, program_id: program.id });
    // A note takes the episode, program, authorization and codes.
    const note = await engine.createRecord(admin, 'note', { member_id: member.id, type: 'care_coordination', service_date: '2027-03-10', status: 'draft' }, { system: true });
    expect(note).toMatchObject({ episode_id: episode.id, program_id: program.id, authorization_id: auth.id, service_code: 'G9008', modifiers: 'U1', diagnosis_code: 'Z59.00' });
    // The member's timeline shows what happened across the linked records, newest first, in words.
    const { memberTimeline } = await import('../../src/modules/casework/timeline.js');
    const story = await memberTimeline(admin, member.id);
    expect(story.entries.map((e) => e.object)).toEqual(expect.arrayContaining(['member', 'coverage', 'referral', 'episode', 'authorization', 'note']));
    expect(story.entries.find((e) => e.object === 'note')!.summary).toMatch(/Note created|→/);
    expect([...story.entries].sort((a, b) => b.at.localeCompare(a.at)).map((e) => e.id)).toEqual(story.entries.map((e) => e.id));
    // A case conference keeps what was decided and gives each action item to its owner.
    await import('../../src/modules/casework/conference.js');
    const made = (await (await import('../../src/platform/actions.js')).runAction(admin, 'record_case_conference', { episode_id: episode.id, held_on: '2027-03-10', attendees: 'ZZTEST nurse and care manager', decisions: 'Ask for a new wheelchair', actions: [{ what: 'Call the equipment supplier', owner_id: admin.user.id, due_date: '2027-03-17' }] })) as { note_id: string; tasks: number };
    expect(await engine.getRecord(admin, 'note', made.note_id)).toMatchObject({ type: 'case_conference', billable: false });
    expect((await db.query(`select 1 from o_task where source_key = $1`, [`conference:${made.note_id}:0`])).length).toBe(1);
    // The documents a program asks for stand on its cases as on file, declined, expired or missing.
    await engine.updateRecord(admin, 'program', episode.program_id as string, { required_documents: ['privacy_notice', 'photo_id'] });
    const needed = await (await import('../../src/modules/casework/case-documents.js')).caseDocuments(admin, await engine.getRecord(admin, 'episode', episode.id));
    expect(needed.map((d) => [d.key, d.state])).toEqual([['privacy_notice', 'missing'], ['photo_id', 'missing']]);
    // One case, one person, one word, one day: each narrows the list.
    const ofCase = await memberTimeline(admin, member.id, { episodeId: episode.id });
    expect(ofCase.entries.map((e) => e.object)).toEqual(expect.arrayContaining(['episode', 'authorization', 'note']));
    expect(ofCase.entries.some((e) => e.object === 'member' || e.object === 'coverage')).toBe(false);
    expect((await memberTimeline(admin, member.id, { staff: 'Nobody Here' })).entries).toEqual([]);
    expect((await memberTimeline(admin, member.id, { q: 'no-such-words' })).entries).toEqual([]);
    expect((await memberTimeline(admin, member.id, { to: '2000-01-01' })).entries).toEqual([]);
    expect((await memberTimeline(admin, member.id, { from: '2000-01-01' })).entries.length).toBeGreaterThan(0);
  });

  it('allows one care management program at a time, and closes after a decline or a death', async () => {
    const { runAction } = await import('../../src/platform/actions.js'); const { logContact } = await import('../../src/modules/casework/contact.js');
    const ecm = await engine.createRecord(admin, 'program', { name: 'ZZTEST ECM rules', type: 'ecm' }, { system: true }); const ccm = await engine.createRecord(admin, 'program', { name: 'ZZTEST CCM', type: 'ccm' }, { system: true });
    const open = async (last: string) => { const m = await engine.createRecord(admin, 'member', { first_name: 'Zztest', last_name: last, date_of_birth: '1980-02-02' }, { system: true }); const e = await engine.createRecord(admin, 'episode', { member_id: m.id, program_id: ecm.id, stage: 'outreach', care_manager_id: admin.user.id }, { system: true }); return { m, e }; };
    const closing = async (id: string) => (await db.query<{ status: string; decision_reason: string; dhcs_reason: string | null }>(`select status, decision_reason, dhcs_reason from case_closing where episode_id = $1`, [id]));

    const one = await open('Declines');
    await expect(engine.createRecord(admin, 'episode', { member_id: one.m.id, program_id: ccm.id, stage: 'referral' })).rejects.toThrow(/can’t have both/);
    await expect(runAction(admin, 'confirm_enrollment', { episode_id: one.e.id })).rejects.toThrow(/No billable ECM service/);
    await expect(logContact(admin, one.m.id, { method: 'phone', outcome: 'declined' })).rejects.toThrow(/reason the member gave/);
    const said = await logContact(admin, one.m.id, { method: 'phone', outcome: 'declined', comment: 'My daughter already helps me.' });
    expect(said.next.map((n) => n.path)).toContain(`/closing/${one.e.id}`);
    expect(await get('episode', one.e.id)).toMatchObject({ stage: 'closing', engagement_status: 'declined' });
    // The state's reason is not chosen by the software; the member's own is on file.
    expect(await closing(one.e.id)).toEqual([{ status: 'in_progress', decision_reason: 'The member declined. In their words: My daughter already helps me.', dhcs_reason: null }]);
    await expect(engine.deleteRecord(admin, 'outreach_attempt', String(said.attempt.id))).rejects.toThrow(/never deleted/);

    const two = await open('Passed'); await engine.updateRecord(admin, 'member', two.m.id, { date_of_death: '2027-02-27', death_source: 'family' });
    await expect.poll(async () => (await get('episode', two.e.id)).stage).toBe('closing');
    expect(await get('member', two.m.id)).toMatchObject({ status: 'deceased', portal_enabled: false }); expect((await closing(two.e.id))[0]).toMatchObject({ dhcs_reason: '14' });
    expect(await db.query(`select 1 from o_task where source_key = $1 and status = 'open'`, [`episode:${two.e.id}:death`])).toHaveLength(1);
  });

  it('lists what is still booked and open after a death, and cancels it with one step', async () => {
    const { runAction } = await import('../../src/platform/actions.js'); const { ensurePersonalCalendar } = await import('../../src/modules/scheduling/access.js');
    const program = await engine.createRecord(admin, 'program', { name: 'ZZTEST ECM left', type: 'ecm' }, { system: true });
    const m = await engine.createRecord(admin, 'member', { first_name: 'Zztest', last_name: 'Booked', date_of_birth: '1980-02-02' }, { system: true });
    const e = await engine.createRecord(admin, 'episode', { member_id: m.id, program_id: program.id, stage: 'outreach', care_manager_id: admin.user.id }, { system: true });
    const calendar = await ensurePersonalCalendar(admin, admin.user.id);
    const visit = await engine.createRecord(admin, 'calendar_event', { calendar_id: calendar.id, kind: 'appointment', title: 'ZZTEST visit', member_id: m.id, staff_id: admin.user.id, status: 'scheduled', start_at: '2027-03-05T18:00:00Z', end_at: '2027-03-05T19:00:00Z' }, { system: true });
    await engine.createRecord(admin, 'task', { subject: 'Ask the member about the care plan step', member_id: m.id, assignee_id: admin.user.id, status: 'open' }, { system: true });
    await engine.updateRecord(admin, 'member', m.id, { date_of_death: '2027-02-27', death_source: 'family' });
    await expect.poll(async () => (await db.query(`select 1 from o_task where source_key = $1`, [`episode:${e.id}:death`])).length).toBe(1);
    const [task] = await db.query<{ id: string; description_rich: string }>(`select id, description_rich from o_task where source_key = $1`, [`episode:${e.id}:death`]);
    expect(task!.description_rich).toContain('Booked visit'); expect(task!.description_rich).toContain('care plan step');
    expect((await get('calendar_event', visit.id)).status).toBe('scheduled');
    expect(await runAction(admin, 'cancel_left_open', { task_id: task!.id })).toMatchObject({ visits: 1, tasks: 1, kept: [] });
    expect(await get('calendar_event', visit.id)).toMatchObject({ status: 'cancelled_by_agency', cancel_reason: 'deceased' });
    await expect.poll(async () => (await get('episode', e.id)).next_contact_due ?? null).toBeNull();
  });

  it('keeps a logged attempt as it was, keeps the staff type of the day, and ends the calls after a decline', async () => {
    const { logContact, proposeUnableToReach } = await import('../../src/modules/casework/contact.js');
    const program = await engine.createRecord(admin, 'program', { name: 'ZZTEST ECM log', type: 'ecm' }, { system: true });
    const m = await engine.createRecord(admin, 'member', { first_name: 'Zztest', last_name: 'Logged', date_of_birth: '1980-02-02' }, { system: true });
    const e = await engine.createRecord(admin, 'episode', { member_id: m.id, program_id: program.id, stage: 'outreach' }, { system: true });
    const [profile] = await db.query<{ id: string }>(`select id from o_staff_profile where agency_id = $1 and user_id = $2`, [admin.agency.id, admin.user.id]);
    if (profile) await db.query(`update o_staff_profile set staff_classification = 'clinical' where id = $1`, [profile.id]);
    else await engine.createRecord(admin, 'staff_profile', { user_id: admin.user.id, staff_classification: 'clinical' }, { system: true });
    const first = await logContact(admin, m.id, { method: 'phone', outcome: 'no_answer' });
    await db.query(`update o_staff_profile set staff_classification = 'non_clinical' where agency_id = $1 and user_id = $2`, [admin.agency.id, admin.user.id]);
    expect(await get('outreach_attempt', String(first.attempt.id))).toMatchObject({ staff_classification: 'clinical' });
    await expect(engine.updateRecord(admin, 'outreach_attempt', String(first.attempt.id), { outcome: 'reached' })).rejects.toThrow(/You can’t edit a logged attempt/);
    const fixed = await logContact(admin, m.id, { method: 'phone', outcome: 'left_message', correctsId: String(first.attempt.id), consentException: 'ZZTEST the member asked us to' });
    expect(await get('outreach_attempt', String(fixed.attempt.id))).toMatchObject({ corrects_id: String(first.attempt.id) });
    // Before the minimum, a proposal needs the reason for not waiting.
    await expect(proposeUnableToReach(admin, m.id, 'Number is gone')).rejects.toThrow(/explain why it can’t wait/);
    const todo = await db.query<{ id: string }>(`insert into portal_todo (agency_id, member_id, episode_id, kind, title, created_by, created_by_name, created_at, updated_at) values ($1, $2, $3, 'other', 'ZZTEST to-do', 'zztest', 'ZZTEST', $4, $4) returning id`, [admin.agency.id, m.id, e.id, clock.now()]);
    await logContact(admin, m.id, { method: 'in_person', placeOfService: '12', outcome: 'declined', comment: 'ZZTEST not now', wantsOtherPrograms: true });
    await expect.poll(async () => (await db.query<{ status: string }>(`select status from portal_todo where id = $1`, [todo[0]!.id]))[0]!.status).toBe('cancelled');
    await expect.poll(async () => (await db.query(`select 1 from o_task where member_id = $1 and source_key = $2`, [m.id, `decline:${e.id}:other-programs`])).length).toBe(1);
  });

  it('removes the goals and actions of a care plan with the plan, and brings them back with it', async () => {
    const m = await engine.createRecord(admin, 'member', { first_name: 'Zztest', last_name: 'Goals', date_of_birth: '1980-02-02' }, { system: true });
    const program = await engine.createRecord(admin, 'program', { name: 'ZZTEST ECM goals', type: 'ecm' }, { system: true }); const e = await engine.createRecord(admin, 'episode', { member_id: m.id, program_id: program.id, stage: 'referral' }, { system: true });
    const plan = await engine.createRecord(admin, 'care_plan', { member_id: m.id, episode_id: e.id, status: 'draft' }, { system: true });
    const goal = await engine.createRecord(admin, 'care_plan_goal', { care_plan_id: plan.id, member_id: m.id, domain: 'housing', goal: 'Stable housing' }, { system: true });
    const live = async () => (await db.query(`select 1 from o_care_plan_goal where id = $1 and deleted_at is null`, [goal.id])).length;
    await engine.deleteRecord(admin, 'care_plan', plan.id); expect(await live()).toBe(0);
    await engine.restoreRecord(admin, 'care_plan', plan.id); expect(await live()).toBe(1);
  });

  describe('in the evening and at the end of a month', () => {
    const at = (iso: string) => clock.setClockOffset(new Date(iso).getTime() - Date.now());
    let program: Record<string, unknown>; let payer: Record<string, unknown>;
    afterAll(() => at('2027-03-01T18:00:00Z'));
    beforeAll(async () => {
      await (await import('../../src/modules/workflow/index.js')).initWorkflowModule();
      program = await engine.createRecord(admin, 'program', { name: 'ZZTEST ECM evening', type: 'ecm' }, { system: true });
      payer = await engine.createRecord(admin, 'payer', { name: 'ZZTEST Evening Plan', payer_id: 'ZZ7', type: 'medi_cal_mcp' }, { system: true });
      const definitions = await import('../../src/modules/workflow/definitions.js'); const runtime = await import('../../src/modules/workflow/runtime.js');
      await definitions.createDefinition(admin.agency.id, runtime.actorOf(admin), { name: 'ZZTEST ECM evening', subjectObject: 'episode', programId: String(program.id), payerId: String(payer.id), templateKey: 'cencal_ecm', publish: true });
    });
    /** A member who agreed and declined to share, with a case in outreach. */
    const person = async (last: string) => {
      const member = await engine.createRecord(admin, 'member', { first_name: 'Zztest', last_name: last, date_of_birth: '1980-02-02' }, { system: true });
      const episode = await engine.createRecord(admin, 'episode', { member_id: member.id, program_id: program.id, payer_id: payer.id, stage: 'outreach', care_manager_id: admin.user.id }, { system: true });
      await engine.updateRecord(admin, 'episode', episode.id, { engagement_status: 'accepted' });
      await engine.createRecord(admin, 'consent', { member_id: member.id, type: 'ascmi_ab133', declined: true, declined_on: '2027-03-30' }, { system: true });
      return { member, episodeId: String(episode.id) };
    };
    const check = (memberId: string, day: string) => engine.createRecord(admin, 'eligibility_check', { member_id: memberId, payer_id: payer.id, service_date: day, active: true, coverage_start: '2027-01-01', run_at: clock.now().toISOString() }, { system: true });
    const enroll = async (episodeId: string) => (await import('../../src/platform/actions.js')).runAction(admin, 'confirm_enrollment', { episode_id: episodeId });
    const visit = async (memberId: string, day: string) => { const n = await engine.createRecord(admin, 'note', { member_id: memberId, type: 'care_coordination', service_date: day, status: 'draft' }, { system: true }); await engine.updateRecord(admin, 'note', n.id, { status: 'signed' }, { system: true }); };
    const approve = (memberId: string, episodeId: string, decision: string | null) => engine.createRecord(admin, 'authorization', { member_id: memberId, payer_id: payer.id, episode_id: episodeId, program_id: program.id, type: 'initial', status: 'approved', decision_on: decision, start_date: '2027-03-31', end_date: '2027-09-30' }, { system: true });

    it('counts an eligibility check run at 5:30 PM Pacific on the last day of the month, and dates everything that day', async () => {
      at('2027-04-01T00:30:00Z');
      const { member, episodeId } = await person('Evening');
      await check(member.id, '2027-03-31');
      expect((await get('episode', episodeId)).eligibility_verified_on).toBe('2027-03-31');
      await visit(member.id, '2027-03-31');
      await enroll(episodeId);
      expect(await get('episode', episodeId)).toMatchObject({ stage: 'enrolled', enrolled_on: '2027-03-31', benefit_start: '2027-03-31' });
      // No decision yet: no date is made up, and the case is listed with the reason.
      const { undatedCases } = await import('../../src/modules/casework/due-dates.js');
      const why = async () => (await undatedCases(admin, 'assessment_due', false)).find((c) => c.episode_id === episodeId)?.why;
      expect(await why()).toBe('No approved services authorization');
      const auth = await approve(member.id, episodeId, null);
      expect(await why()).toBe(`${String(auth.number)} has no decision date`);
      await engine.updateRecord(admin, 'authorization', auth.id, { decision_on: '2027-03-31' }, { system: true });
      expect(await get('episode', episodeId)).toMatchObject({ assessment_due: '2027-04-30', care_plan_due: '2027-05-30' });
      expect(await why()).toBeUndefined();
      // A renewal asks for the care plan again, by the same clock from its own decision (PROG-077).
      const again = await engine.createRecord(admin, 'authorization', { member_id: member.id, program_id: (await get('episode', episodeId)).program_id, payer_id: (await get('episode', episodeId)).payer_id, episode_id: episodeId, type: 'reauthorization', status: 'approved', decision_on: '2027-04-20', start_date: '2027-05-01', end_date: '2027-10-31' }, { system: true });
      expect(await db.query(`select to_char(due_date, 'YYYY-MM-DD') as due from o_task where source_key = $1`, [`authorization:${again.id}:care-plan`])).toEqual([{ due: '2027-06-19' }]);
      // The plan corrected its decision date: both deadlines follow.
      await engine.updateRecord(admin, 'authorization', auth.id, { decision_on: '2027-03-29' }, { system: true });
      expect(await get('episode', episodeId)).toMatchObject({ assessment_due: '2027-04-28', care_plan_due: '2027-05-28' });
    });

    it('sets the same due dates whichever way the case is enrolled', async () => {
      // The authorization is approved first, then the check is run the evening after the visit (the same coverage month).
      at('2027-03-31T18:00:00Z');
      const first = await person('Later');
      await approve(first.member.id, first.episodeId, '2027-03-30');
      await visit(first.member.id, '2027-03-29');
      expect((await get('episode', first.episodeId)).stage).toBe('outreach');
      at('2027-04-01T01:00:00Z');
      await check(first.member.id, '2027-03-31');
      await enroll(first.episodeId);
      expect(await get('episode', first.episodeId)).toMatchObject({ stage: 'enrolled', enrolled_on: '2027-03-29', assessment_due: '2027-04-29', care_plan_due: '2027-05-29' });

      // A person moves the stage by hand: refused while there is no service, then dated from the service.
      const byHand = await person('Byhand');
      await check(byHand.member.id, '2027-03-31');
      await approve(byHand.member.id, byHand.episodeId, '2027-03-30');
      await expect(engine.updateRecord(admin, 'episode', byHand.episodeId, { stage: 'enrolled' })).rejects.toThrow(/no ECM service is signed yet/);
      await engine.updateRecord(admin, 'episode', byHand.episodeId, { stage: 'enrolled', benefit_start: '2027-03-31' });
      expect(await get('episode', byHand.episodeId)).toMatchObject({ enrolled_on: '2027-03-31', assessment_due: '2027-04-29', care_plan_due: '2027-05-29' });

      // The case arrives already enrolled (an import), with the authorization after it.
      const { member } = await person('Import');
      const imported = await engine.createRecord(admin, 'episode', { member_id: member.id, program_id: program.id, payer_id: payer.id, stage: 'enrolled', benefit_start: '2027-03-15', enrolled_on: '2027-03-15' }, { system: true });
      await approve(member.id, String(imported.id), '2027-03-30');
      expect(await get('episode', String(imported.id))).toMatchObject({ assessment_due: '2027-04-29', care_plan_due: '2027-05-29' });
    });
  });
});
