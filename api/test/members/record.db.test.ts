// The member record: contact answers, inactive and death, former names, other addresses. Every person here is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('member record', () => {
  let db: typeof import('../../src/db/client.js');
  let engine: typeof import('../../src/platform/engine.js');
  let clock: typeof import('../../src/lib/clock.js');
  let admin: Ctx;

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
        const slug = `zztest-member-${Date.now()}`;
    const agency = await createAgency({ name: 'ZZTEST Member Agency', slug, timezone: 'America/Los_Angeles' });
    const [row] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [agency.id]);
    const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.agency_admin!, name: 'Avery Admin', email: `avery@${slug}.test`, password: 'violet-Harbor-lamp-1!' });
    const [membership] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agency.id, id]);
    admin = { user: { id, name: 'Avery Admin', email: `avery@${slug}.test` }, agency: row!, membership: { id: membership!.id, role_id: agency.roles.agency_admin!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles.agency_admin!, key: 'agency_admin', name: 'Admin', record_access: 'all' }, permissions: new Set(), can: () => true, ip: 'test', userAgent: 'test' };
    clock.setClockOffset(new Date('2027-03-01T18:00:00Z').getTime() - Date.now());
  });
  afterAll(() => clock.setClockOffset(0));

  const person = (extra: Record<string, unknown> = {}) => ({ first_name: 'Zztest', last_name: 'Reyes', date_of_birth: '1979-04-05', ...extra });

  it('keeps an answer of no email, and clears the address', async () => {
    const m = await engine.createRecord(admin, 'member', person({ email: 'zz@example.test', ok_email: true }));
    const after = await engine.updateRecord(admin, 'member', m.id, { email_declined: true });
    expect(after).toMatchObject({ email: null, ok_email: false, email_declined: true });
    const again = await engine.updateRecord(admin, 'member', m.id, { email: 'zz2@example.test' });
    expect(again.email_declined).toBe(false);
  });

  it('asks why a member is inactive and how a death is known', async () => {
    const m = await engine.createRecord(admin, 'member', person({ last_name: 'Inactive' }));
    await expect(engine.updateRecord(admin, 'member', m.id, { status: 'inactive' })).rejects.toThrow('Choose why');
    const off = await engine.updateRecord(admin, 'member', m.id, { status: 'inactive', inactive_reason: 'moved' });
    expect(off.inactive_on).toBeTruthy();
    const back = await engine.updateRecord(admin, 'member', m.id, { status: 'active' });
    expect(back).toMatchObject({ inactive_on: null, inactive_reason: null });
    await expect(engine.updateRecord(admin, 'member', m.id, { date_of_death: '2027-02-20' })).rejects.toThrow('How the agency learned of the death is required');
  });

  it('keeps a CIN of the wrong length, and says so before an eligibility check', async () => {
    const m = await engine.createRecord(admin, 'member', person({ last_name: 'Cin', cin: '9123 4567' }));
    expect(m.cin).toBe('91234567');
    await expect(engine.updateRecord(admin, 'member', m.id, { cin: '9123#567A' })).rejects.toThrow('letters and digits only');
    const payer = await engine.createRecord(admin, 'payer', { name: 'ZZTEST Plan', type: 'medi_cal_mcp' });
    await engine.createRecord(admin, 'coverage', { member_id: m.id, payer_id: payer.id, effective_date: '2027-01-01' });
    const { runCheck } = await import('../../src/modules/eligibility/service.js');
    await expect(runCheck(admin, { memberId: m.id })).rejects.toThrow('has 8 characters. A CIN has 9');
  });

  it('leaves inactive and deceased members out of the list and pickers until someone looks for them', async () => {
    const gone = await engine.createRecord(admin, 'member', person({ last_name: 'Gonequist' }));
    await engine.updateRecord(admin, 'member', gone.id, { status: 'inactive', inactive_reason: 'moved' });
    const ids = async (o: Record<string, unknown>) => (await engine.listRecords(admin, 'member', { pageSize: 200, ...o })).records.map((r) => r.id);
    expect(await ids({ current: true })).not.toContain(gone.id);
    expect(await ids({ current: true, q: 'Gonequist' })).toContain(gone.id);
    expect(await ids({ current: true, filters: [{ field: 'status', op: 'in', value: ['inactive'] }] })).toContain(gone.id);
    expect((await engine.lookupSearch(admin, 'member', '', 50)).map((o) => o.id)).not.toContain(gone.id);
    expect((await engine.lookupSearch(admin, 'member', 'Gonequist')).find((o) => o.id === gone.id)?.name).toContain('(inactive)');
  });

  it('keeps the date of death and the status together, and ends the calls still to be made', async () => {
    const m = await engine.createRecord(admin, 'member', person({ last_name: 'Passed' }));
    await expect(engine.updateRecord(admin, 'member', m.id, { status: 'deceased' })).rejects.toThrow('Give the date of death');
    const call = await engine.createRecord(admin, 'task', { subject: 'Call the member back', type: 'call', status: 'open', member_id: m.id, assignee_id: admin.user.id });
    const dead = await engine.updateRecord(admin, 'member', m.id, { date_of_death: '2027-02-20', death_source: 'family' });
    expect(dead.status).toBe('deceased');
    await expect.poll(async () => (await engine.getRecord(admin, 'task', call.id)).status).toBe('cancelled');
    const undone = await engine.updateRecord(admin, 'member', m.id, { date_of_death: null });
    expect(undone).toMatchObject({ status: 'active', reminders_exempt: false, death_source: null });
  });

  it('finds a person by a former name, and matches on it', async () => {
    const m = await engine.createRecord(admin, 'member', person({ last_name: 'Valdez', former_names: 'Zztest Marquez' }));
    const found = await engine.listRecords(admin, 'member', { q: 'Marquez' });
    expect(found.records.map((r) => r.id)).toContain(m.id);
    const { findDuplicates } = await import('../../src/routes/crm.js');
    const matches = await findDuplicates(admin, 'member', { first_name: 'Zztest', last_name: 'Marquez', date_of_birth: '1979-04-05' });
    expect(matches.find((c) => c.id === m.id)?.reasons).toContain('Former name and same date of birth');
  });

  it('does not propose two payers as the same only because they share a payer ID', async () => {
    const { findDuplicates } = await import('../../src/routes/crm.js');
    const make = (name: string) => engine.createRecord(admin, 'payer', { name, payer_id: 'ZZ77001', type: 'medi_cal_mcp', status: 'active' });
    const one = await make('ZZTEST Harbor Health Plan'); const other = await make('Quillmere County Medical Services'); const alike = await make('ZZTEST Harbor Health');
    const ids = (await findDuplicates(admin, 'payer', one, one.id)).map((c) => c.id);
    expect(ids).toContain(alike.id); expect(ids).not.toContain(other.id);
  });

  it('keeps another address for a member, and leaves the Social Security number off the form until an admin turns it on', async () => {
    const m = await engine.createRecord(admin, 'member', person({ last_name: 'Places' }));
    const other = await engine.createRecord(admin, 'member_address', { member_id: m.id, contact_name: 'ZZTEST Shelter desk', phone: '8055550100', ok_call: true, confidential: true });
    expect(other).toMatchObject({ member_id: m.id, confidential: true });
    const def = (await engine.agencyObjects(admin.agency.id)).find((o) => o.key === 'member')!;
    const onForm = def.sections.flatMap((x) => x.fields);
    expect(onForm).not.toContain('ssn'); expect(onForm).not.toContain('occupation');
    expect(def.fields.map((f) => f.key)).toContain('ssn');
  });

  it('says why an address or number is confidential, and keeps who marked it', async () => {
    const m = await engine.createRecord(admin, 'member', person({ last_name: 'Quiet', street: '1 Fictional Way' }));
    await expect(engine.updateRecord(admin, 'member', m.id, { confidential_address: true })).rejects.toThrow('asked for it to be confidential');
    const marked = await engine.updateRecord(admin, 'member', m.id, { confidential_address: true, confidential_reason: 'Asked by the member', mailing_street: 'PO Box 100' });
    expect(marked).toMatchObject({ confidential_by: admin.user.id });
    expect(marked.confidential_on).toBeTruthy();
    const cleared = await engine.updateRecord(admin, 'member', m.id, { confidential_address: false });
    expect(cleared).toMatchObject({ confidential_reason: null, confidential_by: null, confidential_on: null });
  });

  it('keeps the dates another address was used, in order', async () => {
    const m = await engine.createRecord(admin, 'member', person({ last_name: 'Dates' }));
    await expect(engine.createRecord(admin, 'member_address', { member_id: m.id, contact_name: 'ZZTEST Friend', used_from: '2027-02-01', used_until: '2027-01-01' })).rejects.toThrow('cannot be before');
    const kept = await engine.createRecord(admin, 'member_address', { member_id: m.id, contact_name: 'ZZTEST Friend', used_from: '2027-01-01', ok_voicemail: false });
    expect(kept).toMatchObject({ ok_voicemail: false });
  });

  it('takes an address’s person from Family and helpers, and follows a corrected phone', async () => {
    const m = await engine.createRecord(admin, 'member', person({ last_name: 'Sister' }));
    const sis = await engine.createRecord(admin, 'member_contact', { member_id: m.id, first_name: 'Zztest', last_name: 'Ana', relationship: 'sibling', phone: '8055550144' });
    const at = await engine.createRecord(admin, 'member_address', { member_id: m.id, contact_id: sis.id, street: '2 Fictional Way' });
    expect(at).toMatchObject({ contact_name: 'Zztest Ana', phone: expect.stringContaining('0144') });
    await engine.updateRecord(admin, 'member_contact', sis.id, { phone: '8055550155' });
    await expect.poll(async () => String((await engine.getRecord(admin, 'member_address', at.id)).phone)).toContain('0155');
    await expect(engine.createRecord(admin, 'member_address', { member_id: m.id })).rejects.toThrow('Name the person or place');
  });
});
