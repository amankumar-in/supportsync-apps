// The one contact log (flow phase 3): an attempt logged from quick capture, or a text that really went out from the
// Inbox, is the same outreach attempt record the count, the clocks and the member's activity read.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('one contact log', () => {
  let db: typeof import('../../src/db/client.js');
  let engine: typeof import('../../src/platform/engine.js');
  let clock: typeof import('../../src/lib/clock.js');
  let contact: typeof import('../../src/modules/casework/contact.js');
  let admin: Ctx; let viewer: Ctx;
  let memberId = ''; let episodeId = '';

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js');
    db = await import('../../src/db/client.js');
    engine = await import('../../src/platform/engine.js');
    clock = await import('../../src/lib/clock.js');
    contact = await import('../../src/modules/casework/contact.js');
    const { runMigrations } = await import('../../src/db/migrate.js');
    const { syncObjectTables } = await import('../../src/platform/ddl.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    await runMigrations();
    await syncObjectTables();
    (await import('../../src/modules/casework/engine.js')).installCasework();
    const slug = `zztest-contact-${Date.now()}`;
    const agency = await createAgency({ name: 'ZZTEST Contact Agency', slug, timezone: 'America/Los_Angeles' });
    const [row] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [agency.id]);
    const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.agency_admin!, name: 'Avery Admin', email: `avery@${slug}.test`, password: 'violet-Harbor-lamp-1!' });
    const [m] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agency.id, id]);
    admin = { user: { id, name: 'Avery Admin', email: `avery@${slug}.test` }, agency: row!, membership: { id: m!.id, role_id: agency.roles.agency_admin!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles.agency_admin!, key: 'agency_admin', name: 'Admin', record_access: 'all' }, permissions: new Set(), can: () => true, ip: 'test', userAgent: 'test' };
    viewer = { ...admin, can: (p: string) => p.endsWith('.view') };
    clock.setClockOffset(new Date('2027-03-01T18:00:00Z').getTime() - Date.now());
    const program = await engine.createRecord(admin, 'program', { name: 'ZZTEST ECM', type: 'ecm' }, { system: true });
    const payer = await engine.createRecord(admin, 'payer', { name: 'CenCal Health', payer_id: 'ZZ9', type: 'medi_cal_mcp' }, { system: true });
    const member = await engine.createRecord(admin, 'member', { first_name: 'Zztest', last_name: 'Contacto', date_of_birth: '1980-02-02', phone: '8055550111', ok_text: true, best_time: 'Mornings', spoken_language: 'spanish' }, { system: true });
    memberId = member.id;
    await engine.createRecord(admin, 'member_contact', { member_id: memberId, first_name: 'Hilda', last_name: 'Contacto', relationship: 'sibling', phone: '8055550112', may_discuss: false }, { system: true });
    const episode = await engine.createRecord(admin, 'episode', { member_id: memberId, program_id: program.id, payer_id: payer.id, stage: 'outreach', care_manager_id: admin.user.id }, { system: true });
    episodeId = episode.id;
  });
  afterAll(async () => { clock.setClockOffset(0); await db?.pool.end(); });

  it('shows how to reach the member safely and what was tried, then logs an attempt on the case', async () => {
    const before = await contact.contactContext(admin, memberId);
    expect(before.member).toMatchObject({ ok_voicemail: null, ok_text: true, best_time: 'Mornings', language: 'spanish' });
    expect(before.helpers[0]).toMatchObject({ first_name: 'Hilda', may_discuss: false });
    expect(before.episode).toMatchObject({ stage: 'outreach', attempts: 0 });
    expect(before.attempts).toEqual([]);

    // The member has not agreed to voicemail, so a message left on the phone is refused.
    await expect(contact.logContact(admin, memberId, { method: 'phone', outcome: 'left_message' })).rejects.toThrow(/not agreed to voicemail/);
    await expect(contact.logContact(admin, memberId, { method: 'email', outcome: 'no_answer' })).rejects.toThrow(/not agreed to email/);
    await expect(contact.logContact(admin, memberId, { method: 'phone', outcome: 'no_answer', attemptedAt: '2027-03-02T18:00:00Z' })).rejects.toThrow(/future/);
    await expect(contact.logContact(admin, memberId, { method: 'phone', outcome: 'no_answer', nextAttemptOn: '2027-02-27' })).rejects.toThrow(/before this one/);
    await expect(contact.logContact(viewer, memberId, { method: 'phone', outcome: 'no_answer' })).rejects.toThrow(/cannot log contact attempts/);

    const first = await contact.logContact(admin, memberId, { method: 'phone', outcome: 'no_answer', minutes: 2, contactUsed: '(805) 555-0111', nextAttemptOn: '2027-03-03', comment: 'Rang out.' });
    expect(first.attempt).toMatchObject({ member_id: memberId, episode_id: episodeId, method: 'phone', outcome: 'no_answer', staff_id: admin.user.id, source: 'quick_capture' });
    expect(first.next).toEqual([]);
    const second = await contact.logContact(admin, memberId, { method: 'in_person', outcome: 'reached', minutes: 20 });
    expect(second.next.map((n) => n.label)).toEqual(['Record whether the member agreed']);

    const after = await contact.contactContext(admin, memberId);
    expect(after.episode).toMatchObject({ attempts: 2, in_person: 1, last_contact_on: '2027-03-01' });
    expect(after.attempts.map((a) => a.outcome).sort()).toEqual(['no_answer', 'reached']);
    expect(after.nextAttemptOn).toBe('2027-03-03');
    const wrong = await contact.logContact(admin, memberId, { method: 'phone', outcome: 'wrong_number' });
    expect(wrong.next.map((n) => n.label)).toEqual(['Correct the member’s phone number']);
  });

  it('counts an outcome the agency added as the built-in one it was added as, and keeps its own name', async () => {
    const { runAction } = await import('../../src/platform/actions.js'); await import('../../src/modules/setup/picklist-actions.js');
    await (runAction(admin, 'add_picklist_values', { key: 'outreach_outcome', labels: ['Phone turned off'], counts_as: 'no_answer' }));
    const who = String((await engine.createRecord(admin, 'member', { first_name: 'Zztest', last_name: 'Propio', date_of_birth: '1982-04-04', phone: '8055550133' }, { system: true })).id);
    const { attempt } = await contact.logContact(admin, who, { method: 'phone', outcome: 'phone_turned_off' });
    expect(attempt).toMatchObject({ outcome: 'no_answer', outcome_own: 'phone_turned_off' });
    const direct = await engine.createRecord(admin, 'outreach_attempt', { member_id: who, method: 'phone', outcome: 'phone_turned_off' });
    expect(direct).toMatchObject({ outcome: 'no_answer', outcome_own: 'phone_turned_off' });
  });

  it('records a contact made without consent only with its reason, and never counts it as an attempt', async () => {
    const other = String((await engine.createRecord(admin, 'member', { first_name: 'Zztest', last_name: 'Sinpermiso', date_of_birth: '1981-03-03', phone: '8055550122', phone_no_calls: true }, { system: true })).id);
    await expect(contact.logContact(admin, other, { method: 'text', outcome: 'reached' })).rejects.toThrow(/If this contact did happen, explain why/);
    await expect(engine.createRecord(admin, 'outreach_attempt', { member_id: other, method: 'phone', outcome: 'reached' })).rejects.toThrow(/do not call/);
    const { attempt } = await contact.logContact(admin, other, { method: 'text', outcome: 'reached', consentException: 'The member texted first' });
    expect(attempt).toMatchObject({ consent_exception: 'The member texted first', billable: false, not_billable_reason: 'no_contact_consent' });
    const byHand = await engine.createRecord(admin, 'outreach_attempt', { member_id: other, method: 'phone', outcome: 'reached', consent_exception: 'The member called the office' });
    expect(byHand).toMatchObject({ billable: false, not_billable_reason: 'no_contact_consent' });
    // Where nothing was against it, no reason is kept and the attempt counts.
    const visit = await engine.createRecord(admin, 'outreach_attempt', { member_id: other, method: 'mail', outcome: 'no_answer', consent_exception: 'not needed' });
    expect(visit).toMatchObject({ consent_exception: null, billable: true });
  });


  it('counts a text that really went out from the Inbox, once, and never a simulated or bulk one', async () => {
    const sender = await import('../../src/modules/messaging/sender.js');
    contact.installContactLog();
    const count = async () => Number((await db.query<{ n: number }>(`select count(*)::int as n from o_outreach_attempt where member_id = $1 and source = 'message'`, [memberId]))[0]!.n);
    const fire = async (extra: Partial<import('../../src/modules/messaging/sender.js').Delivered>) => {
      // The sender tells its listeners about each delivery; the same event is raised here directly.
      const listeners = (sender as unknown as { __test_delivered?: Array<(e: unknown) => Promise<void>> }).__test_delivered ?? [];
      for (const l of listeners) await l({ agencyId: admin.agency.id, channel: 'sms', address: '+18055550111', memberId, userId: admin.user.id, kind: 'conversation', messageId: '11111111-1111-4111-8111-111111111111', broadcast: false, simulated: false, ...extra });
    };
    await fire({ simulated: true });
    await fire({ broadcast: true });
    await fire({ kind: 'reminder' });
    expect(await count()).toBe(0);
    await fire({});
    await fire({});
    expect(await count()).toBe(1);
    const [row] = await db.query<{ method: string; outcome: string; staff_id: string; contact_used: string }>(`select method, outcome, staff_id, contact_used from o_outreach_attempt where member_id = $1 and source = 'message'`, [memberId]);
    expect(row).toMatchObject({ method: 'text', outcome: 'left_message', staff_id: admin.user.id, contact_used: '+18055550111' });
  });
  it('proposes “unable to reach” only after the plan’s minimum, and acts on the supervisor’s decision', async () => {
    const { addUserToAgency } = await import('../../src/lib/agencies.js');
    const supervision = await import('../../src/modules/clinical/supervision.js');
    const [roles] = await db.query<{ id: string }>(`select id from role where agency_id = $1 and key = 'supervisor'`, [admin.agency.id]);
    const supId = await addUserToAgency({ agencyId: admin.agency.id, roleId: roles!.id, name: 'Sam Supervisor', email: `sam@zz-${Date.now()}.test`, password: 'violet-Harbor-lamp-1!' });
    const supervisor: Ctx = { ...admin, user: { id: supId, name: 'Sam Supervisor', email: 'sam@x.test' }, permissions: new Set(['notes.cosign']) };
    // A second member with too little outreach.
    const m2 = await engine.createRecord(admin, 'member', { first_name: 'Zztest', last_name: 'Pocos', date_of_birth: '1975-05-05' }, { system: true });
    const ep2 = await engine.getRecord(admin, 'episode', episodeId, { system: true });
    const e2 = await engine.createRecord(admin, 'episode', { member_id: m2.id, program_id: ep2.program_id, payer_id: ep2.payer_id, stage: 'outreach', care_manager_id: admin.user.id, supervisor_id: supId }, { system: true });
    await contact.logContact(admin, m2.id, { method: 'phone', outcome: 'no_answer' });
    expect((await contact.contactContext(admin, m2.id)).unableToReach).toMatchObject({ applies: true, eligible: false });
    await expect(contact.proposeUnableToReach(admin, m2.id, 'Tried once.')).rejects.toThrow(/Still needed: 2 more attempts \(1 of 3 made\); one attempt in person/);
    await contact.logContact(admin, m2.id, { method: 'in_person', outcome: 'not_home' });
    await contact.logContact(admin, m2.id, { method: 'phone', outcome: 'no_answer' });
    expect((await contact.contactContext(admin, m2.id)).unableToReach).toMatchObject({ eligible: true, needs: [] });
    await expect(contact.proposeUnableToReach(admin, m2.id, ' ')).rejects.toThrow(/what was tried/);
    const { reviewId } = await contact.proposeUnableToReach(admin, m2.id, 'Three tries on two numbers and one home visit; neighbours say the family moved.');
    const item = await engine.getRecord(admin, 'review_item', reviewId, { system: true });
    expect(item).toMatchObject({ type: 'unable_to_reach', status: 'pending', episode_id: e2.id, reviewer_id: supId });
    expect((item.checklist as unknown[]).length).toBe(3);
    await expect(contact.proposeUnableToReach(admin, m2.id, 'again')).rejects.toThrow(/already waiting/);
    // Returned: the proposer gets a task with what was asked, and may propose again later.
    contact.installContactLog();
    await supervision.decideReview(supervisor, reviewId, 'returned', 'Try the emergency contact first.');
    const [task] = await db.query<{ description: string; assignee_id: string }>(`select description, assignee_id from o_task where agency_id = $1 and episode_id = $2 and subject like 'Contact % again: your supervisor wants more tries%'`, [admin.agency.id, e2.id]);
    expect(task).toMatchObject({ description: 'Try the emergency contact first.', assignee_id: admin.user.id });
    expect((await engine.getRecord(admin, 'episode', e2.id, { system: true })).stage).toBe('outreach');
    // Approved: closing starts with the DHCS reason "unable to connect after multiple attempts".
    const again = await contact.proposeUnableToReach(admin, m2.id, 'Emergency contact also has no number that works.');
    await supervision.decideReview(supervisor, again.reviewId, 'approved');
    expect(await engine.getRecord(admin, 'episode', e2.id, { system: true })).toMatchObject({ stage: 'closing', closure_reason: '4', closing_started_on: '2027-03-01' });
  });
});
