// Leads, follow-up dates and agreements: what a person said and agreed to goes along at conversion, a confidential address does not,
// a second message from the same person is no second lead, and a follow-up date and its task are one thing.
import { solved } from '../challenge.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { Ctx } from '../../src/lib/context.js';
import type { RecordRow } from '../../src/platform/types.js';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('leads and follow-ups', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let clock: typeof import('../../src/lib/clock.js');
  let convert: typeof import('../../src/modules/crm/convert.js'); let inquiries: typeof import('../../src/modules/crm/inquiries.js'); let follow: typeof import('../../src/modules/crm/follow-ups.js');
  let app: FastifyInstance; let admin: Ctx; let privacyId = ''; let programId = '';
  const person = async (agency: Ctx['agency'], roles: Record<string, string>, name: string, role: string): Promise<Ctx> => {
    const { addUserToAgency } = await import('../../src/lib/agencies.js');
    const id = await addUserToAgency({ agencyId: agency.id, roleId: roles[role]!, name, email: `${name.split(' ')[1]!.toLowerCase()}@${agency.slug}.test`, password: 'violet-Harbor-lamp-1!' });
    const [m] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agency.id, id]);
    return { user: { id, name, email: `${id}@x.test` }, agency, membership: { id: m!.id, role_id: roles[role]!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: roles[role]!, key: role, name: role, record_access: 'all' }, permissions: new Set(), can: () => true, ip: 'test', userAgent: 'test' };
  };
  const make = (object: string, input: Record<string, unknown>) => engine.createRecord(admin, object, input);
  const get = (object: string, id: string) => engine.getRecord(admin, object, id, { system: true });
  const tasks = (key: string) => db.query<{ id: string; status: string; due: string; subject: string; assignee_id: string; organization_id: string | null; lead_id: string | null }>(`select id, status, to_char(due_date, 'YYYY-MM-DD') as due, subject, assignee_id, organization_id, lead_id from o_task where agency_id = $1 and source_key = $2 and deleted_at is null order by created_at`, [admin.agency.id, key]);
  const lead = (extra: Record<string, unknown> = {}) => make('lead', { first_name: 'ZZTEST Lena', last_name: 'Quill', phone: '8055550111', email: 'lena@zztest.example', source: 'phone_call', ...extra });

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); clock = await import('../../src/lib/clock.js');
    app = await (await import('../../src/app.js')).buildApp({ logger: false });
    convert = await import('../../src/modules/crm/convert.js'); inquiries = await import('../../src/modules/crm/inquiries.js'); follow = await import('../../src/modules/crm/follow-ups.js');
    const { createAgency } = await import('../../src/lib/agencies.js');
    const made = await createAgency({ name: 'ZZTEST CRM Agency', slug: `zztest-crm-${Date.now()}`, timezone: 'America/Los_Angeles' });
    const [agency] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [made.id]);
    // An ECM referral needs a second person behind it.
    admin = await person(agency!, made.roles, 'ZZTEST Avery', 'agency_admin'); await person(agency!, made.roles, 'ZZTEST Blair', 'agency_admin'); privacyId = (await person(agency!, made.roles, 'ZZTEST Pat', 'privacy_officer')).user.id;
    clock.setClockOffset(new Date('2027-03-01T18:00:00Z').getTime() - Date.now());
    programId = (await engine.createRecord(admin, 'program', { name: 'ZZTEST ECM', type: 'ecm' }, { system: true })).id;
  });
  afterAll(async () => { clock.setClockOffset(0); await app?.close(); await db?.pool.end(); });

  it('leaves a confidential address, or one behind a safety hold, on the member record only', async () => {
    const address = { street: '12 Harbor Way', city: 'Lompoc', state: 'CA', zip: '93436' };
    const open = await make('member', { first_name: 'ZZTEST Omar', last_name: 'Openfield', date_of_birth: '1980-02-02', ...address });
    const hidden = await make('member', { first_name: 'ZZTEST Hana', last_name: 'Hiddenbrook', date_of_birth: '1981-03-03', ...address, confidential_address: true, confidential_reason: 'ZZTEST', mailing_street: 'PO Box 12', mailing_city: 'Lompoc', mailing_state: 'CA', mailing_zip: '93438' });
    const held = await make('member', { first_name: 'ZZTEST Ivo', last_name: 'Heldstone', date_of_birth: '1982-04-04', ...address, safety_hold: true, safety_hold_reason: 'ZZTEST' });
    const addressAfter = async (member: RecordRow) => { const l = await lead({ email: null, phone: null }); const r = await convert.convertLead(admin, l.id, { mode: 'member', existingMemberId: member.id, programId }); return (await get('referral', r.referralId!)).person_address; };
    expect(await addressAfter(open)).toContain('12 Harbor Way'); expect(await addressAfter(hidden)).toBeNull(); expect(await addressAfter(held)).toBeNull();
    // A lead from the website form keeps that on its referral (MEMB-078).
    const web = await lead({ email: null, phone: null, source: 'website_form' }); const made = await convert.convertLead(admin, web.id, { mode: 'member', existingMemberId: (await make('member', { first_name: 'ZZTEST Wes', last_name: 'Webform', date_of_birth: '1983-05-05' })).id, programId });
    // A second lead for somebody who has an open referral there makes no second one.
    await expect(addressAfter(open)).rejects.toThrow('already has an open referral');
    expect((await get('referral', made.referralId!)).arrived_by).toBe('web_form');
  });

  it('keeps what the person agreed to with the contact, and the sending rules read it', async () => {
    const { loadPerson } = await import('../../src/modules/messaging/people.js');
    const after = async (extra: Record<string, unknown>) => { const l = await lead({ company: `ZZTEST Clinic ${Math.random()}`, ...extra }); const r = await convert.convertLead(admin, l.id, { mode: 'partner' }); return (await loadPerson(admin.agency.id, 'contact', r.contactId!))!; };
    const yes = await after({ first_name: 'ZZTEST Yara', email: 'yara@zztest.example', phone: '8055550121', sms_ok: true, consent_to_contact: true }); expect([yes.okText, yes.okEmail]).toEqual([true, true]);
    const no = await after({ first_name: 'ZZTEST Noel', email: 'noel@zztest.example', phone: '8055550122', sms_ok: false, consent_to_contact: false }); expect([no.okText, no.okEmail]).toEqual([false, false]);
    // A mobile number alone is no agreement to be texted.
    const contact = await make('contact', { first_name: 'ZZTEST Mo', last_name: 'Bile', mobile: '8055550123', email: 'mo@zztest.example' }); const p = await loadPerson(admin.agency.id, 'contact', contact.id); expect([p!.okText, p!.okEmail]).toEqual([false, true]);
  });

  it('uses the contact that is already on file and keeps its refusal', async () => {
    const org = await make('organization', { name: 'ZZTEST Bayview Hospital' });
    const known = await make('contact', { first_name: 'ZZTEST Rita', last_name: 'Vale', email: 'rita@zztest.example', organization_id: org.id, sms_ok: false });
    const l = await lead({ first_name: 'ZZTEST Rita', last_name: 'Vale', email: 'rita@zztest.example', phone: '8055550131', company: 'ZZTEST Bayview Hospital', sms_ok: true });
    const r = await convert.convertLead(admin, l.id, { mode: 'partner', existingOrganizationId: org.id }); expect(r.contactId).toBe(known.id);
    const now = await get('contact', known.id); expect(now.sms_ok).toBe(false); expect(now.phone).toBeTruthy();
  });

  it('says everything that is missing at once, and keeps a converted lead as it was', async () => {
    const bare = await make('lead', { first_name: 'ZZTEST Solo', source: 'phone_call' }); await db.query(`update o_lead set source = null where id = $1`, [bare.id]); // as one from before the source was required
    await expect(convert.convertLead(admin, bare.id, { mode: 'member' })).rejects.toThrow('add the program, the lead source, the last name and the date of birth');
    const l = await lead({ date_of_birth: '1990-01-01' }); await convert.convertLead(admin, l.id, { mode: 'member', programId });
    await expect(engine.updateRecord(admin, 'lead', l.id, { need: 'Changed' })).rejects.toThrow('was converted'); await expect(engine.deleteRecord(admin, 'lead', l.id)).rejects.toThrow('It’s the source of its new record');
    await expect(engine.updateRecord(admin, 'lead', bare.id, { status: 'lost' })).rejects.toThrow('Closed reason is required');
  });

  it('puts a second message on the open lead and never replaces what is on file', async () => {
    const say = (facts: Record<string, unknown>) => inquiries.takeInquiry(admin, { ownerId: admin.user.id, title: 'Web-to-lead form: ZZTEST', text: 'Please call me', facts: { source: 'website_form', ...facts } });
    const first = await say({ first_name: 'ZZTEST Bea', last_name: 'Northam', email: 'bea@zztest.example', need: 'Housing' }); expect(first.isNew).toBe(true);
    const again = await say({ first_name: 'ZZTEST Bea', last_name: 'Northam', email: 'BEA@zztest.example', phone: '8055550141', need: 'Something else' }); expect(again).toEqual({ leadId: first.leadId, isNew: false });
    const l = await get('lead', first.leadId); expect(l.need).toBe('Housing'); expect(l.phone).toBeTruthy();
    expect((await db.query(`select 1 from activity where object = 'lead' and record_id = $1 and type = 'form'`, [first.leadId])).length).toBe(2);
    // The same household phone with another name is another person.
    expect((await say({ first_name: 'ZZTEST Tomas', last_name: 'Eriksen', phone: '8055550141' })).isNew).toBe(true);
    const closed = await say({ first_name: 'ZZTEST Kim', last_name: 'Closedham', email: 'kim@zztest.example' }); await engine.updateRecord(admin, 'lead', closed.leadId, { status: 'lost', lost_reason: 'no_response' });
    expect((await say({ first_name: 'ZZTEST Kim', last_name: 'Closedham', email: 'kim@zztest.example' })).isNew).toBe(true);
  });

  it('lets the email decide at a business, and keeps an agreement with its own number', async () => {
    const one = await make('contact', { first_name: 'ZZTEST Gia', last_name: 'Marlow', email: 'gia@one.example', phone: '8055550151' });
    const who = { first_name: 'ZZTEST Gia', last_name: 'Marlow', phone: '8055550151' };
    expect(await inquiries.knownPerson(admin, 'contact', { ...who, email: 'gia@two.example' }, { business: true })).toBeNull();
    expect(await inquiries.knownPerson(admin, 'contact', { ...who, email: 'GIA@one.example' }, { business: true })).toBe(one.id); expect(await inquiries.knownPerson(admin, 'contact', who, { business: true })).toBe(one.id);
    expect(await inquiries.onlyMissing(one, { phone: '8055550199', sms_ok: true })).toEqual({}); expect(await inquiries.onlyMissing(one, { phone: '(805) 555-0151', sms_ok: true })).toEqual({ sms_ok: true }); expect(await inquiries.onlyMissing(one, { phone: '8055550199', sms_ok: false })).toEqual({ sms_ok: false });
  });

  it('takes a public form the same way and names nobody in the notification', async () => {
    const token = `zztest-${Date.now()}`; await db.query(`insert into lead_form (agency_id, name, token, config, created_by, created_at) values ($1,'ZZTEST Ask us',$2,'{"consentText":"You may contact me.","fields":["last_name","email"]}',$3,now())`, [admin.agency.id, token, admin.user.id]);
    const send = async () => app.inject({ method: 'POST', url: `/api/public/lead-forms/${token}`, payload: { challenge: await solved(app, `/api/public/lead-forms/${token}`), first_name: 'ZZTEST Fern', last_name: 'Formley', email: 'fern@zztest.example', consent: true } });
    expect((await send()).statusCode).toBe(200); expect((await send()).statusCode).toBe(200);
    const leads = await db.query<{ id: string }>(`select id from o_lead where agency_id = $1 and email = 'fern@zztest.example'`, [admin.agency.id]); expect(leads.length).toBe(1);
    const [entry] = await db.query<{ meta: Record<string, unknown> }>(`select meta from activity where record_id = $1 and type = 'form' limit 1`, [leads[0]!.id]); expect(entry!.meta.consent_text).toBe('You may contact me.');
    const told = await db.query<{ title: string; body: string }>(`select title, body from notification where agency_id = $1 and link = $2`, [admin.agency.id, `/o/lead/${leads[0]!.id}`]); expect(told.length).toBeGreaterThan(0); expect(JSON.stringify(told)).not.toMatch(/Fern|Formley/);
  });

  it('makes a follow-up date and its task one thing, in both directions', async () => {
    const org = await make('organization', { name: 'ZZTEST Harbor Shelter', next_follow_up: '2027-03-10', owner_id: admin.user.id }); const key = `crm_follow_up:organization:${org.id}`;
    await expect.poll(async () => (await tasks(key)).map((t) => [t.due, t.status, t.subject, t.organization_id])).toEqual([['2027-03-10', 'open', 'Follow up with ZZTEST Harbor Shelter', org.id]]);
    await engine.updateRecord(admin, 'organization', org.id, { next_follow_up: '2027-03-15' }); await expect.poll(async () => (await tasks(key)).map((t) => t.due)).toEqual(['2027-03-15']);
    const [task] = await tasks(key); await engine.updateRecord(admin, 'task', task!.id, { due_date: '2027-03-20' }); await expect.poll(async () => String((await get('organization', org.id)).next_follow_up).slice(0, 10)).toBe('2027-03-20');
    await engine.updateRecord(admin, 'task', task!.id, { status: 'done' }); await expect.poll(async () => (await get('organization', org.id)).next_follow_up).toBeNull();
    await engine.updateRecord(admin, 'organization', org.id, { next_follow_up: '2027-04-01' }); await expect.poll(async () => (await tasks(key)).map((t) => t.status)).toEqual(['done', 'open']);
    await engine.updateRecord(admin, 'organization', org.id, { next_follow_up: null }); await expect.poll(async () => (await tasks(key)).map((t) => t.status)).toEqual(['done', 'cancelled']);
  });

  it('names the person and the lead number, and stops when the lead is closed', async () => {
    const l = await lead({ first_name: 'ZZTEST Wren', next_follow_up: '2027-03-09' }); const key = `crm_follow_up:lead:${l.id}`;
    await expect.poll(async () => (await tasks(key)).map((t) => [t.subject, t.lead_id])).toEqual([[`Follow up with ${String(l.name ?? [l.first_name, l.last_name].filter(Boolean).join(' '))}, lead ${String(l.number)}`, l.id]]);
    await engine.updateRecord(admin, 'lead', l.id, { status: 'lost', lost_reason: 'no_response' }); await expect.poll(async () => (await tasks(key)).map((t) => t.status)).toEqual(['cancelled']);
  });

  it('makes the next step of an opportunity a task, and asks for the reason when it is lost', async () => {
    const o = await make('opportunity', { name: 'ZZTEST Plan contract', next_step: 'Send the application', next_step_date: '2027-03-12' }); const key = `crm_follow_up:opportunity:${o.id}`;
    await expect.poll(async () => (await tasks(key)).map((t) => t.subject)).toEqual(['Send the application: ZZTEST Plan contract']);
    await expect(engine.updateRecord(admin, 'opportunity', o.id, { stage: 'lost' })).rejects.toThrow('Lost reason is required');
  });

  it('keeps who, when and how on a contact, its former employer, and matches the ID on a plan card', async () => {
    const one = await make('organization', { name: 'ZZTEST Old Clinic' }); const two = await make('organization', { name: 'ZZTEST New Clinic' });
    const person = await make('contact', { first_name: 'ZZTEST Lena', last_name: 'Moved', organization_id: one.id, organization_since: '2025-02-01', sms_ok: true, consent_method: 'verbal' });
    expect(person).toMatchObject({ type: 'professional', consent_by: admin.user.id }); expect(person.consent_on).toBeTruthy();
    const moved = await engine.updateRecord(admin, 'contact', person.id, { organization_id: two.id }); expect(moved.organization_since).toBeTruthy();
    const { relationshipsOf } = await import('../../src/modules/crm/partners.js');
    await expect.poll(async () => (await relationshipsOf(admin, 'contact', person.id)).map((r) => [r.name, r.starts_on, Boolean(r.ends_on)])).toEqual([['ZZTEST Old Clinic', '2025-02-01', true]]);
    const m = await engine.createRecord(admin, 'member', { first_name: 'ZZTEST Olga', last_name: 'Card', date_of_birth: '1961-01-02' }, { system: true }); const [payer] = await db.query<{ id: string }>(`select id from o_payer where agency_id = $1 limit 1`, [admin.agency.id]);
    await engine.createRecord(admin, 'coverage', { member_id: m.id, payer_id: payer?.id ?? (await make('payer', { name: 'ZZTEST Card Plan', type: 'medi_cal_mcp', payer_id: 'ZZ9' })).id, member_number_text: 'zz-77001', status: 'active' }, { system: true });
    const { findDuplicates } = await import('../../src/routes/crm.js'); expect((await findDuplicates(admin, 'member', { first_name: 'Other', last_name: 'Name', plan_member_id: 'ZZ-77001' })).map((c) => [c.id, c.reasons])).toEqual([[m.id, ['Same Health plan member ID']]]);
  });

  it('takes the fields an admin mapped along, and refuses a pair that does not fit', async () => {
    const { runAction } = await import('../../src/platform/actions.js'); const none = { member: [], organization: [], contact: [], opportunity: [] };
    const save = (map: object) => runAction(admin, 'save_lead_field_map', { ...none, ...map });
    await expect(save({ contact: [{ from: 'need', to: 'department' }] })).rejects.toThrow(/does not fit|holds only/); await expect(save({ contact: [{ from: 'source', to: 'role' }] })).rejects.toThrow('different picklists');
    await expect(save({ contact: [{ from: 'source_detail', to: 'first_name' }] })).rejects.toThrow('no longer exists');
    await save({ contact: [{ from: 'source_detail', to: 'department' }] }); const [agency] = await db.query<{ settings: Record<string, unknown> }>(`select settings from agency where id = $1`, [admin.agency.id]);
    const ctx = { ...admin, can: admin.can, agency: { ...admin.agency, settings: agency!.settings } } as typeof admin; const l = await lead({ company: 'ZZTEST Mapped Clinic', email: 'mapped@zztest.example', phone: null, source_detail: 'Discharge office' });
    const r = await convert.convertLead(ctx, l.id, { mode: 'partner' }); expect((await engine.getRecord(admin, 'contact', r.contactId!)).department).toBe('Discharge office');
  });

  it('finds the leads nobody answered in time', async () => {
    const lead = await make('lead', { first_name: 'ZZTEST Slow', last_name: 'Answer', source: 'phone_call' }); const { boardFacts } = await import('../../src/modules/crm/stage-facts.js');
    const overdue = async () => (await engine.listRecords(admin, 'lead', { filters: [{ field: 'response_due_at', op: 'relative', value: 'before_now' }, { field: 'first_response_at', op: 'is_empty' }] })).records.some((r) => r.id === lead.id);
    expect(await overdue()).toBe(false); expect((await boardFacts(admin, 'lead', [lead.id]))[lead.id]!.late).toBeUndefined(); const was = clock.now().getTime();
    clock.setClockOffset(was + 30 * 3_600_000 - Date.now()); expect(await overdue()).toBe(true); expect((await boardFacts(admin, 'lead', [lead.id]))[lead.id]!.late).toBe(true); clock.setClockOffset(was - Date.now());
  });

  it('asks the compliance person to renew a BAA or MOU when its end is near, once per end date', async () => {
    const org = await make('organization', { name: 'ZZTEST Mesa Clinic', baa_on_file: true, baa_expires: '2027-04-15', mou_on_file: true, mou_expires: '2027-12-31' }); const baa = `crm_agreement:${org.id}:baa`; const mou = `crm_agreement:${org.id}:mou`;
    await expect.poll(async () => (await tasks(baa)).map((t) => [t.subject, t.due, t.assignee_id])).toEqual([['Renew the BAA with ZZTEST Mesa Clinic', '2027-04-15', privacyId]]); expect(await tasks(mou)).toEqual([]);
    const [task] = await tasks(baa); await engine.updateRecord(admin, 'task', task!.id, { status: 'done' }); await follow.runFollowUps(); expect((await tasks(baa)).length).toBe(1);
    // Months later the MOU is near its end: the daily look finds it.
    clock.setClockOffset(new Date('2027-11-15T18:00:00Z').getTime() - Date.now()); await follow.runFollowUps(); expect((await tasks(mou)).map((t) => t.due)).toEqual(['2027-12-31']);
    await engine.updateRecord(admin, 'organization', org.id, { mou_expires: '2029-12-31' }); await expect.poll(async () => (await tasks(mou)).map((t) => t.status)).toEqual(['done']);
    clock.setClockOffset(new Date('2027-03-01T18:00:00Z').getTime() - Date.now());
  });
});
