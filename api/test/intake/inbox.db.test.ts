// Phase 2 of docs/ehr-flow.md, end to end: a referral that arrives by another route waits in the shared inbox
// with its age and missing elements, is claimed, asks for what is missing, gets its member, and is accepted,
// which opens the case. A duplicate is caught; a referral nobody opens goes to the backup and the supervisors.
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('referral inbox', () => {
  let db: typeof import('../../src/db/client.js');
  let engine: typeof import('../../src/platform/engine.js');
  let clock: typeof import('../../src/lib/clock.js');
  let intake: typeof import('../../src/modules/intake/inbox.js');
  let intakeUser: Ctx;
  let other: Ctx;
  let supervisorId = ''; let supervisor: Ctx;
  let hospital: { id: string };
  let act: (name: string, input: Record<string, unknown>) => Promise<any>;
  let program: { id: string };
  let payer: { id: string };

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', UPLOAD_DIR: mkdtempSync(path.join(os.tmpdir(), 'zztest-intake-')) });
    await import('../../src/objects/index.js');
    const { allActions } = await import('../../src/platform/actions.js');
    await import('../../src/modules/intake/criteria.js');
    await import('../../src/modules/intake/program-criteria.js');
    act = async (name, input) => { const a = allActions().find((x) => x.name === name)!; return a.run(intakeUser, a.input.parse(input)); };
    db = await import('../../src/db/client.js');
    engine = await import('../../src/platform/engine.js');
    clock = await import('../../src/lib/clock.js');
    intake = await import('../../src/modules/intake/inbox.js');
    const { runMigrations } = await import('../../src/db/migrate.js');
    const { syncObjectTables } = await import('../../src/platform/ddl.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    await runMigrations();
    await syncObjectTables();
    (await import('../../src/modules/casework/engine.js')).installCasework();
    const slug = `zztest-intake-${Date.now()}`;
    const agency = await createAgency({ name: 'ZZTEST Intake Agency', slug, timezone: 'America/Los_Angeles' });
    const [row] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [agency.id]);
    const person = async (name: string, role: string): Promise<Ctx> => {
      const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles[role]!, name, email: `${name.split(' ')[0]!.toLowerCase()}@${slug}.test`, password: 'violet-Harbor-lamp-1!' });
      const [m] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agency.id, id]);
      return { user: { id, name, email: `${id}@x.test` }, agency: row!, membership: { id: m!.id, role_id: agency.roles[role]!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles[role]!, key: role, name: role, record_access: 'all' }, permissions: new Set(), can: () => true, ip: 'test', userAgent: 'test' };
    };
    intakeUser = await person('Ida Intake', 'intake_coordinator');
    other = await person('Casey Caremanager', 'care_manager');
    supervisor = await person('Sam Supervisor', 'supervisor'); supervisorId = supervisor.user.id;
    clock.setClockOffset(new Date('2027-03-01T18:00:00Z').getTime() - Date.now());
    program = await engine.createRecord(intakeUser, 'program', { name: 'ZZTEST ECM', type: 'ecm' }, { system: true });
    hospital = await engine.createRecord(intakeUser, 'organization', { name: 'ZZTEST General Hospital' }, { system: true });
    payer = await engine.createRecord(intakeUser, 'payer', { name: 'ZZTEST Plan', payer_id: 'ZZ9', type: 'medi_cal_mcp' }, { system: true });
  });
  afterAll(async () => { clock.setClockOffset(0); await db?.pool.end(); });

  const hospitalReferral = (extra: Record<string, unknown> = {}) => engine.createRecord(intakeUser, 'referral', {
    direction: 'in', status: 'new', program_id: program.id, payer_id: payer.id, origin: 'hospital', received_at: '2027-03-01T15:00:00Z',
    person_first_name: 'Nora', person_last_name: 'Zztestvega', person_dob: '1975-04-04', person_phone: '8055550170', referrer_name: 'ZZTEST General Hospital', arrived_by: 'Fax', referral_type: 'community', referrer_relationship: 'Discharge planner', source_organization_id: hospital.id, owner_id: null, ...extra,
  }, { system: true });

  it('gives a new referral an owner and a backup on arrival, and shows its age, missing elements and counts beside each view', async () => {
    const r = await hospitalReferral();
    // The intake coordinator with the fewest open referrals owns it; with no second coordinator, a supervisor is the backup.
    expect(r).toMatchObject({ owner_id: intakeUser.user.id, backup_owner_id: supervisorId });
    const page = await intake.inbox(intakeUser, { view: 'mine' });
    const row = page.rows.find((x) => x.id === r.id)!;
    expect(row).toMatchObject({ name: 'Nora Zztestvega', age_hours: 3 });
    expect(row.missing).toBeGreaterThan(0);
    // The product itself asks for what is missing, naming who must supply it; it fills nothing in (MEMB-087).
    await expect.poll(async () => (await db.query<{ description: string }>(`select description from o_task where referral_id = $1 and source_key = $2 and status = 'open'`, [r.id, `referral:${r.id}:missing`]))[0]?.description ?? '').toMatch(/^Ask .+ for: .*medi-cal/i);
    expect(page.counts.mine).toBeGreaterThanOrEqual(1);
    // A referral time in the future (a fast clock on someone's computer) is taken as now.
    const future = await hospitalReferral({ person_first_name: 'Tia', received_at: '2027-03-02T18:00:00Z' });
    expect(new Date(String(future.received_at)).getTime()).toBeLessThanOrEqual(new Date('2027-03-01T18:01:00Z').getTime());
    const detail = await intake.detail(intakeUser, r.id);
    expect(detail.missing.map((m) => m.key)).toEqual(expect.arrayContaining(['person_cin', 'person_language', 'referrer_phone', 'referral_date', 'populations', 'member_aware']));
    // Opening it records that it was opened, so it is not sent on as unopened.
    const [opened] = await db.query<{ opened_at: string | null }>(`select opened_at from o_referral where id = $1`, [r.id]);
    expect(opened!.opened_at).not.toBeNull();
  });

  it('is claimed by one person, waits on missing information with a task, then is accepted and opens the case', async () => {
    const r = await hospitalReferral({ person_first_name: 'Olga', person_last_name: 'Zztestruiz', person_dob: '1968-06-06', owner_id: null });
    await db.query(`update o_referral set owner_id = null where id = $1`, [r.id]);
    await intake.claim(intakeUser, r.id);
    await expect(intake.claim(other, r.id)).rejects.toThrow(/already owns/);
    expect((await intake.inbox(intakeUser, { view: 'mine' })).rows.map((x) => x.id)).toContain(r.id);
    await intake.assign(intakeUser, r.id, { backupOwnerId: other.user.id });
    expect((await intake.inbox(other, { view: 'backup' })).rows.map((x) => x.id)).toContain(r.id);
    await expect(intake.assign(intakeUser, r.id, { ownerId: other.user.id, backupOwnerId: other.user.id })).rejects.toThrow(/different person/);

    await intake.requestInformation(intakeUser, r.id, { what: 'Medi-Cal ID and preferred language', dueDate: '2027-03-03' });
    expect((await engine.getRecord(intakeUser, 'referral', r.id)).status).toBe('waiting');
    const [task] = await db.query<{ subject: string; assignee_id: string }>(`select subject, assignee_id from o_task where referral_id = $1 and status = 'open'`, [r.id]);
    expect(task).toMatchObject({ assignee_id: intakeUser.user.id });
    expect(task!.subject).toMatch(/Medi-Cal ID/);

    // Not accepted while elements are missing or no member is linked.
    await expect(intake.accept(intakeUser, r.id, { otherProgram: 'later' })).rejects.toThrow(/Before accepting/);
    // The stage bar or any other route is held to the same checks.
    await expect(engine.updateRecord(intakeUser, 'referral', r.id, { status: 'converted' })).rejects.toThrow(/cannot be accepted yet/);
    await engine.updateRecord(intakeUser, 'referral', r.id, { person_cin: '91234567Z', person_language: 'spanish', referral_date: '2027-02-27', populations: ['homeless_adult'], member_aware: 'yes', referrer_phone: '8055550199' });
    // Accepting creates the member when nobody on file may be the same person.
    const accepted = await intake.accept(intakeUser, r.id, { otherProgram: 'yes', otherProgramName: 'Example Waiver', careManagerId: other.user.id, backupCareManagerId: supervisorId });
    expect(accepted.status).toBe('converted');
    expect(accepted.episode_id).toBeTruthy();
    const episode = await engine.getRecord(intakeUser, 'episode', String(accepted.episode_id));
    expect(episode).toMatchObject({ member_id: accepted.member_id, program_id: program.id, referral_id: r.id });
    // The answers given on acceptance are on the case, and the care team is on the member record too.
    expect(episode).toMatchObject({ duplicative_program: true, duplicative_program_name: 'Example Waiver', care_manager_id: other.user.id, backup_care_manager_id: supervisorId });
    expect(episode.exclusion_screened_on).toBeTruthy();
    expect(await engine.getRecord(intakeUser, 'member', String(accepted.member_id), { system: true })).toMatchObject({ care_manager_id: other.user.id, backup_care_manager_id: supervisorId });
    // Whoever was chosen here is told as on the case page, once, and nobody is asked to fill the seats again.
    const handed = await db.query<{ subject: string; assignee_id: string }>(`select subject, assignee_id from o_task where episode_id = $1 and source_key like '%:acknowledge:%'`, [episode.id]);
    expect(handed).toHaveLength(1); expect(handed[0]).toMatchObject({ assignee_id: other.user.id }); expect(handed[0]!.subject).toMatch(/^Read the handoff/);
    expect(await db.query(`select subject from o_task where episode_id = $1 and status = 'open' and subject ilike '%assign a%care manager%'`, [episode.id])).toEqual([]);
    // What the referral held reached the member and opened the coverage the eligibility check needs.
    const made = await engine.getRecord(intakeUser, 'member', String(accepted.member_id));
    expect(made).toMatchObject({ cin: '91234567Z', spoken_language: 'spanish' });
    expect(String(made.phone)).toMatch(/8055550170/);
    expect(await db.query(`select member_number_text from o_coverage where member_id = $1 and payer_id = $2`, [accepted.member_id, payer.id])).toEqual([{ member_number_text: '91234567Z' }]);
    expect((await intake.inbox(intakeUser, { view: 'decided' })).rows.map((x) => x.id)).toContain(r.id);
  });

  it('asks the supervisor instead of opening ECM beside Complex Care Management', async () => {
    const r = await hospitalReferral({ person_first_name: 'Cy', person_last_name: 'Zztestccm', person_phone: '8055550111', person_dob: '1970-01-01', person_cin: '95555556C', person_language: 'english', referral_date: '2027-02-27', populations: ['homeless_adult'], member_aware: 'yes', referrer_phone: '8055550199' });
    const ccm = await engine.createRecord(intakeUser, 'program', { name: 'ZZTEST Complex Care', type: 'ccm' }, { system: true });
    await intake.linkMember(intakeUser, r.id, { create: true });
    const member = String((await engine.getRecord(intakeUser, 'referral', r.id)).member_id);
    await engine.createRecord(intakeUser, 'episode', { member_id: member, program_id: ccm.id, stage: 'enrolled', care_manager_id: supervisorId }, { system: true, incomplete: true });
    await expect(intake.accept(intakeUser, r.id, { otherProgram: 'no' })).rejects.toThrow(/supervisor was asked/);
    expect(await db.query(`select type from o_review_item where record_id = $1`, [r.id])).toHaveLength(1);
  });

  it('asks who consents before a child’s referral becomes a case', async () => {
    const child = await hospitalReferral({ person_first_name: 'Ana', person_last_name: 'Zztestnino', person_dob: '2016-05-05', person_cin: '95555555C', person_language: 'spanish', referral_date: '2027-02-27', populations: ['homeless_adult'], member_aware: 'yes', referrer_phone: '8055550177', person_phone: '8055550178' });
    await expect(intake.accept(intakeUser, child.id, { otherProgram: 'no' })).rejects.toThrow(/guardian consent/);
    await engine.updateRecord(intakeUser, 'referral', child.id, { guardian_consent: 'yes' });
    expect((await intake.accept(intakeUser, child.id, { otherProgram: 'no' })).status).toBe('converted');
  });

  it('catches a second referral for the same person and records it as a duplicate', async () => {
    const first = await hospitalReferral({ person_first_name: 'Pia', person_last_name: 'Zztestlee', person_dob: '1990-01-01', person_cin: '91111111P' });
    const second = await hospitalReferral({ person_first_name: 'Pia', person_last_name: 'Zztestlee', person_dob: '1990-01-01', origin: 'self_or_family' });
    const page = await intake.inbox(intakeUser, { view: 'duplicates' });
    expect(page.rows.find((x) => x.id === second.id)!.duplicates[0]).toMatchObject({ object: 'referral', id: first.id, why: 'Same last name and birth date' });
    await intake.markDuplicate(intakeUser, second.id, { ofReferralId: first.id, note: 'Same person, called in by her daughter' });
    expect((await engine.getRecord(intakeUser, 'referral', second.id))).toMatchObject({ status: 'duplicate', duplicate_of_id: first.id });
    await expect(intake.decline(intakeUser, first.id, { reason: ' ' })).rejects.toThrow(/Decline reason is required/);
  });

  it('sends a referral nobody opened within the agency’s time to the backup and the supervisors, once', async () => {
    const r = await hospitalReferral({ person_first_name: 'Quin', person_last_name: 'Zztestmora', received_at: '2027-02-27T15:00:00Z', backup_owner_id: other.user.id });
    expect((await intake.inbox(intakeUser, { view: 'late' })).rows.find((x) => x.id === r.id)?.not_opened).toBe(true);
    await intake.escalateUnopened();
    const notices = await db.query<{ user_id: string; title: string; body: string }>(`select user_id, title, body from notification where agency_id = $1 and event = 'referral.not_opened'`, [intakeUser.agency.id]);
    expect(notices.map((n) => n.user_id)).toEqual(expect.arrayContaining([other.user.id, supervisorId]));
    // The notice names no member.
    expect(notices.every((n) => !/Quin|Zztestmora/.test(n.title + n.body))).toBe(true);
    const before = notices.length;
    await intake.escalateUnopened();
    expect((await db.query(`select 1 from notification where agency_id = $1 and event = 'referral.not_opened'`, [intakeUser.agency.id])).length).toBe(before);
  });
  it('keeps the date of each status, and reminds the owner once when it has stood too long', async () => {
    const r = await hospitalReferral({ person_first_name: 'Sal', person_last_name: 'Zztestreyes' });
    expect((await engine.getRecord(intakeUser, 'referral', r.id)).status_date).toBeTruthy();
    await db.query(`update o_referral set status_date = status_date - 40 where id = $1`, [r.id]);
    const mine = () => db.query(`select 1 from notification where agency_id = $1 and event = 'referral.status_stale' and link = $2`, [intakeUser.agency.id, `/referrals/${r.id}`]);
    await intake.escalateUnopened(); await intake.escalateUnopened();
    expect((await mine()).length).toBe(1);
  });

  it('ticks the checklist in the person’s name, works out each population and locks it', async () => {
    const r = await hospitalReferral({ person_first_name: 'Tia', person_last_name: 'Zztestvega', person_dob: '1980-01-01' });
    const tick = (item: string) => act('tick_referral_criterion', { referral_id: r.id, item, ticked: true });
    await tick('3A.A');
    expect((await tick('3A.B')).tables[0]).toMatchObject({ result: 'meets' });
    expect((await engine.getRecord(intakeUser, 'referral', r.id)).populations_met).toEqual(['homeless_adult']);
    await act('answer_other_program', { referral_id: r.id, program: 'T5.B', answer: 'yes' });
    expect((await db.query(`select 1 from o_task where referral_id = $1 and source_key = $2`, [r.id, `referral:${r.id}:overlap:T5.B`])).length).toBe(1);
    await act('lock_referral_checklist', { referral_id: r.id });
    await expect(tick('3B.A')).rejects.toThrow(/locked/);
    expect(await act('start_referral_review', { referral_id: r.id })).toMatchObject({ locked: null, reviews: 1 });
  });

  it('marks a program’s own eligibility criteria, overrides only by a reviewer, and takes the program’s intake roles', async () => {
    const [sup] = await db.query<{ role_id: string }>(`select role_id from membership where user_id = $1`, [supervisorId]);
    const own = await engine.createRecord(intakeUser, 'program', { name: 'ZZTEST CHW', type: 'chw', eligibility_criteria: 'Health: Has a chronic condition\nHealth: Visited an emergency room', intake_role_ids: [sup!.role_id], reviewer_role_ids: [sup!.role_id] }, { system: true });
    const r = await engine.createRecord(intakeUser, 'referral', { direction: 'in', status: 'new', program_id: own.id, person_first_name: 'ZZTEST', person_last_name: 'Criteria' }) as any;
    expect(r.owner_id).toBe(supervisorId);
    await act('mark_program_criterion', { referral_id: r.id, criterion: 'Health: Has a chronic condition', met: true });
    const view = await act('mark_program_criterion', { referral_id: r.id, criterion: 'Health: Visited an emergency room', met: false });
    expect(view.categories.map((c: any) => [c.name, c.result])).toEqual([['Health', 'not_met']]);
    expect(view.may_override).toBe(false);
    await expect(act('override_program_eligibility', { referral_id: r.id, reason: 'Seen twice' })).rejects.toThrow('reviewer');
  });

  it('keeps a full program’s referrals in line by priority, and records why one is not taken on', async () => {
    const one = await hospitalReferral({ person_first_name: 'Uma', person_last_name: 'Zztestone' });
    const two = await hospitalReferral({ person_first_name: 'Vic', person_last_name: 'Zztesttwo' });
    await expect(act('set_referral_waitlist', { referral_id: one.id, priority: 10, reason: 'No place yet' })).rejects.toThrow(/keeps no waitlist/);
    await db.query(`update o_program set keeps_waitlist = true where id = $1`, [program.id]);
    await act('set_referral_waitlist', { referral_id: one.id, priority: 10, reason: 'No place yet' });
    await act('set_referral_waitlist', { referral_id: two.id, priority: 90, reason: 'No place yet' });
    const places = await intake.waitlistPositions(intakeUser.agency.id);
    expect([places.get(two.id), places.get(one.id)]).toEqual([1, 2]);
    await act('set_referral_waitlist', { referral_id: two.id, priority: null, reason: 'A place opened' });
    expect((await engine.getRecord(intakeUser, 'referral', two.id)).status).toBe('in_review');
    await intake.decline(intakeUser, one.id, { reason: 'Moved to another county', outcome: 'referred_elsewhere' });
    expect(await engine.getRecord(intakeUser, 'referral', one.id)).toMatchObject({ status: 'declined', decision_outcome: 'referred_elsewhere', waitlist_priority: null });
  });

  it('keeps an email in the intake mailbox unchanged until a person keys it, and refuses a personal mailbox', async () => {
    await import('../../src/modules/intake/mailbox.js');
    const eml = Buffer.from('From: ZZTEST Desk <desk@example.test>\r\nSubject: Referral\r\nMessage-ID: <zz1@example.test>\r\n\r\nPlease see this person.\r\n');
    const file = eml.toString('base64');
    const { id } = await act('add_intake_email', { file });
    expect(await act('add_intake_email', { file })).toMatchObject({ id, added: false });
    expect(await act('get_intake_email', { message_id: id })).toMatchObject({ subject: 'Referral', original: file });
    await expect(act('settle_intake_email', { message_id: id })).rejects.toThrow(/Reason it’s not a referral is required/);
    await act('settle_intake_email', { message_id: id, reason: 'Not about a referral' });
    expect((await act('list_intake_emails', {})).emails).toEqual([]);
  });

  it('keeps the original referral document on the referral, and on the member once the referral is linked', async () => {
    const files = await import('../../src/modules/documents/files.js');
    const r = await hospitalReferral({ person_first_name: 'Dora', person_last_name: 'Zztestdocs', person_dob: '1980-01-02', person_phone: '8055550181' });
    const doc = await files.createDocumentFromBuffer(intakeUser, Buffer.from('Fictional referral letter for Dora Zztestdocs.'), { name: 'referral letter.txt', mime: 'text/plain', category: 'referral', links: [{ object: 'referral', recordId: r.id }] });
    expect(doc).toMatchObject({ member_id: null, category: 'referral' });
    expect(doc.sha256).toMatch(/^[0-9a-f]{64}$/);
    // On the referral before there is a member.
    expect((await files.listDocuments(intakeUser, { object: 'referral', recordId: r.id, viaRecord: true })).documents.map((d) => d.id)).toEqual([doc.id]);
    const linked = await intake.linkMember(intakeUser, r.id, { create: true });
    const memberId = String(linked.member_id);
    // On the member afterwards, the same file with the same fingerprint, and still on the referral.
    const onMember = await files.listDocuments(intakeUser, { memberId, viaRecord: true });
    expect(onMember.documents.map((d) => ({ id: d.id, sha256: d.sha256 }))).toEqual([{ id: doc.id, sha256: doc.sha256 }]);
    expect((await files.listDocuments(intakeUser, { object: 'referral', recordId: r.id, viaRecord: true })).total).toBe(1);
  });
  it('shows who on file may be the same person before a new member is made, and makes nobody twice', async () => {
    const onFile = await engine.createRecord(intakeUser, 'member', { first_name: 'Marisol', last_name: 'Zztestortega', date_of_birth: '1962-05-06', cin: '94440001A', phone: '8055550191' }, { system: true });
    // Same name and birth date, a different phone: a strong match.
    const twin = await hospitalReferral({ person_first_name: 'Marisol', person_last_name: 'Zztestortega', person_dob: '1962-05-06', person_phone: '8055550192' });
    const seen = (await intake.detail(intakeUser, twin.id)).matches;
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ id: onFile.id, strong: true, same: { name: true, dob: true, cin: false, phone: false } });
    expect(seen[0]!.reasons.join(' ')).toMatch(/name and date of birth/i);
    // A close match is a supervisor's to decide (PROG-047): intake can neither make a new person, link the two, nor say they differ.
    const { runAction } = await import('../../src/platform/actions.js'); const boss = { ...intakeUser, user: { ...intakeUser.user, id: supervisorId }, role: { ...intakeUser.role, key: 'supervisor' } }; const answer = (as: typeof intakeUser, a: string) => runAction(as, 'answer_referral_match', { referral_id: twin.id, member_id: onFile.id, answer: a });
    expect(seen[0]!.mayLink).toBe(false);
    for (const input of [{ memberId: onFile.id }, { create: true, notSamePerson: true, reason: 'Sure' }]) await expect(intake.linkMember(intakeUser, twin.id, input)).rejects.toThrow(/supervisor/);
    await expect(answer(intakeUser, 'different')).rejects.toThrow(/supervisor/); await answer(intakeUser, 'not_sure'); await answer(intakeUser, 'not_sure');
    const asked = () => db.query<{ status: string }>(`select status from o_task where referral_id = $1 and source_key like '%:match:%'`, [twin.id]); expect(await asked()).toEqual([{ status: 'open' }]);
    await expect(intake.linkMember(boss, twin.id, { create: true })).rejects.toThrow(/may be this person: Marisol Zztestortega/);
    await expect(intake.linkMember(boss, twin.id, { create: true, notSamePerson: true })).rejects.toThrow(/why this is a different person/);
    const made = await intake.linkMember(boss, twin.id, { create: true, notSamePerson: true, reason: 'Cousins with the same name; confirmed with the referrer by phone.' });
    expect(made.member_id).not.toBe(onFile.id); expect(await asked()).toEqual([{ status: 'done' }]);
    expect(String(made.identity_confirmed_how)).toMatch(/after looking at 1 possible match: Cousins with the same name/);
    // The same Medi-Cal ID is never a new person.
    const sameId = await hospitalReferral({ person_first_name: 'Mari', person_last_name: 'Ortega', person_dob: '1962-05-06', person_cin: '94440001A', person_phone: '8055550193' });
    await expect(intake.linkMember(intakeUser, sameId.id, { create: true, notSamePerson: true, reason: 'x' })).rejects.toThrow(/already has this Medi-Cal ID/);
    expect((await intake.linkMember(intakeUser, sameId.id, { memberId: onFile.id })).member_id).toBe(onFile.id);
    // A weak match (the phone only) needs the person to say so, with no reason demanded.
    const phoneOnly = await hospitalReferral({ person_first_name: 'Teodoro', person_last_name: 'Zztestlima', person_dob: '1990-09-09', person_phone: '8055550191' });
    expect((await intake.detail(intakeUser, phoneOnly.id)).matches[0]).toMatchObject({ id: onFile.id, strong: false, same: { phone: true } });
    expect((await intake.linkMember(intakeUser, phoneOnly.id, { create: true, notSamePerson: true })).member_id).toBeTruthy();
    // Nobody alike on file: the member is simply made.
    const fresh = await hospitalReferral({ person_first_name: 'Xiomara', person_last_name: 'Zztestquispe', person_dob: '1971-03-03', person_phone: '8055550195' });
    expect((await intake.detail(intakeUser, fresh.id)).matches).toEqual([]);
    expect(String((await intake.linkMember(intakeUser, fresh.id, { create: true })).identity_confirmed_how)).toMatch(/no matches found/);
  });
  it('remembers "different person" and gives "not sure" to a supervisor as a task', async () => {
    const onFile = await engine.createRecord(intakeUser, 'member', { first_name: 'Perpetua', last_name: 'Zztestanswer', date_of_birth: '1955-04-03', phone: '8055550171' }, { system: true });
    const r = await hospitalReferral({ person_first_name: 'Perpetua', person_last_name: 'Zztestanswer', person_dob: '1955-04-03', person_phone: '8055550172' });
    await act('answer_referral_match', { referral_id: r.id, member_id: onFile.id, answer: 'not_sure' });
    expect((await intake.detail(intakeUser, r.id)).matches).toHaveLength(1);
    const tasks = await engine.listRecords(intakeUser, 'task', { filters: [{ field: 'referral_id', op: 'eq', value: r.id }], page: 1, pageSize: 20 });
    expect(tasks.records.map((t) => String(t.subject)).join(' ')).toMatch(/matches an existing member/);
    // A close match is for a supervisor to rule out, not for the person who takes the referral in.
    await expect(act('answer_referral_match', { referral_id: r.id, member_id: onFile.id, answer: 'different' })).rejects.toThrow(/a supervisor decides/);
    const { allActions } = await import('../../src/platform/actions.js'); const decide = allActions().find((x) => x.name === 'answer_referral_match')!; await decide.run(supervisor, decide.input.parse({ referral_id: r.id, member_id: onFile.id, answer: 'different' }));
    expect((await intake.detail(intakeUser, r.id)).matches).toEqual([]);
  });
});
