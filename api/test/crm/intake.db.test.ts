// Leads that come by email or from a photographed business card.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import type { OcrLine } from '../../src/modules/cards/read-card.js';

const url = process.env.TEST_DATABASE_URL;
const line = (text: string, confidence = 95): OcrLine => ({ words: text.split(' ').map((t, i) => ({ text: t, confidence, x0: i, x1: i + 1 })) });
describe('reading a business card or cover sheet', () => {
  it('finds name, title, organization, numbers and address, and says what it was unsure of', async () => {
    const { readPerson } = await import('../../src/modules/crm/business-card.js');
    const card = readPerson([line('COASTAL COMMUNITY CLINIC'), line('Maria L. de la Cruz, LCSW'), line('Director of Social Services', 60), line('Office: (805) 555-0142 ext. 12'), line('Cell 805.555.0143 | Fax 805.555.0144'), line('mcruz@coastalclinic.org'), line('www.coastalclinic.org'), line('100 Main Street, Suite 4'), line('Santa Maria, CA 93454')]);
    expect(card.values).toEqual({ first_name: 'Maria', last_name: 'de la Cruz', company: 'Coastal Community Clinic', job_title: 'Director of Social Services', phone: '8055550142', extension: '12', mobile: '8055550143', fax: '8055550144', email: 'mcruz@coastalclinic.org', website: 'https://www.coastalclinic.org', street: '100 Main Street, Suite 4', city: 'Santa Maria', state: 'CA', zip: '93454' });
    expect(card.unsure).toEqual(['job_title']);
  });
  it('reads the sender of a cover sheet, never the patient or the addressee', async () => {
    const { readPerson } = await import('../../src/modules/crm/business-card.js');
    const { values } = readPerson([line('FAX COVER SHEET'), line('To: Harbor Community Care'), line('From: Dan Okafor, RN'), line('Organization: Valley Hospital'), line('Phone: 805-555-0150'), line('Fax: 805-555-0151'), line('Patient: Zztest Person'), line('DOB: 01/02/1980'), line('Re: Referral for services')]);
    expect(values).toEqual({ first_name: 'Dan', last_name: 'Okafor', company: 'Valley Hospital', phone: '8055550150', fax: '8055550151' });
  });
});

describe('the intake address', () => {
  it('finds who wrote a forwarded message', async () => {
    const { writerOf } = await import('../../src/modules/crm/intake-email.js');
    const text = 'See below.\n\n---------- Forwarded message ---------\nFrom: Rosa Zztest <rosa@example.com>\nDate: Mon\nSubject: Help\nTo: staff@example.org\n\nI need help.';
    expect(writerOf({ from: 'Ana Staff <ana@example.org>', subject: 'Fwd: Help', text }, true)).toMatchObject({ name: 'Rosa Zztest', email: 'rosa@example.com' });
    expect(writerOf({ from: 'Rosa Zztest <rosa@example.com>', subject: 'Help', text: 'I need help.\nFrom: nobody' }, false)).toMatchObject({ name: 'Rosa Zztest', email: 'rosa@example.com' });
    expect(writerOf({ from: 'Ana Staff <ana@example.org>', subject: 'A lead', text: 'Call this person.' }, true).email).toBeNull();
  });

});

describe.skipIf(!url)('messages to the intake address', () => {
  let db: typeof import('../../src/db/client.js'); let actions: typeof import('../../src/platform/actions.js'); let mail: typeof import('../../src/modules/crm/intake-email.js'); let admin: Ctx; let other: Ctx;
  const person = async (agency: Ctx['agency'], roles: Record<string, string>, name: string, role: string): Promise<Ctx> => {
    const { addUserToAgency } = await import('../../src/lib/agencies.js');
    const id = await addUserToAgency({ agencyId: agency.id, roleId: roles[role]!, name, email: `${name.split(' ')[1]!.toLowerCase()}@${agency.slug}.test`, password: 'violet-Harbor-lamp-1!' });
    const [r] = await db.query<{ record_access: Ctx['role']['record_access']; permissions: string[] }>(`select record_access, permissions from role where id = $1`, [roles[role]!]); const permissions = new Set(r!.permissions);
    return { user: { id, name, email: `${id}@x.test` }, agency, membership: { id: '', role_id: roles[role]!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: roles[role]!, key: role, name: role, record_access: r!.record_access }, permissions, can: (p: string) => permissions.has(p), ip: null, userAgent: null } as unknown as Ctx;
  };
  const fresh = async (c: Ctx) => { [c.agency] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [c.agency.id]) as [Ctx['agency']]; };
  const save = async (c: Ctx, intake_email: string | null) => { const now = await actions.runAction(c, 'get_crm_settings', {}) as Record<string, unknown>; const done = await actions.runAction(c, 'save_crm_settings', { ...now, intake_email }); await fresh(c); return done as Record<string, unknown>; };
  const leadOf = async (email: string) => (await db.query<Record<string, string>>(`select * from o_lead where agency_id = $1 and email = $2`, [admin.agency.id, email]));
  const message = (extra: Record<string, unknown> = {}) => ({ from: 'Rosa Zztest <rosa@one.example>', subject: 'Help with housing', text: 'I need help finding a home.', providerId: `m-${Math.random()}`, files: [], ...extra });

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    db = await import('../../src/db/client.js'); await (await (await import('../../src/app.js')).buildApp({ logger: false })).close(); actions = await import('../../src/platform/actions.js'); mail = await import('../../src/modules/crm/intake-email.js');
    const { createAgency } = await import('../../src/lib/agencies.js');
    for (const key of ['one', 'two']) {
      const made = await createAgency({ name: `ZZTEST Intake ${key}`, slug: `zztest-intake-${key}-${Date.now()}`, timezone: 'America/Los_Angeles' });
      const [agency] = await db.query<Ctx['agency']>(`update agency set settings = coalesce(settings, '{}'::jsonb) || '{"messaging":{"inboundEmail":"care@mail.example"}}'::jsonb where id = $1 returning *`, [made.id]);
      const who = await person(agency!, made.roles, 'ZZTEST Avery', 'agency_admin'); if (key === 'one') admin = who; else other = who;
    }
  });
  afterAll(async () => { await db?.pool.end(); });

  it('takes only an address that reaches us and that nobody else has', async () => {
    await expect(save(admin, 'leads@elsewhere.example')).rejects.toThrow('@mail.example'); await expect(save(admin, 'care@mail.example')).rejects.toThrow('Inbox'); await expect(save(admin, admin.user.email)).rejects.toThrow();
    const address = `leads-${Date.now()}@mail.example`; expect((await save(admin, address.toUpperCase())).intake_email).toBe(address); await expect(save(other, address)).rejects.toThrow('in use');
    expect(await mail.agencyForIntake(['Leads <' + address + '>'])).toBe(admin.agency.id); expect(await mail.agencyForIntake(['care@mail.example'])).toBeNull();
  });

  it('makes one lead with the message and its files, and none twice', async () => {
    const m = message({ files: [{ filename: 'Referral.pdf', content: Buffer.from('%PDF-1.4\nZZTEST') }, { filename: 'invoice.pdf', content: Buffer.from('MZ not a pdf') }], lost: ['large.zip'] });
    const done = await mail.takeIntakeMail(admin.agency.id, m); expect(done).toMatchObject({ isNew: true, refused: ['large.zip', 'invoice.pdf'] }); expect((await mail.takeIntakeMail(admin.agency.id, m)).leadId).toBeNull();
    const [lead, ...more] = await leadOf('rosa@one.example'); expect(more).toHaveLength(0); expect(lead).toMatchObject({ first_name: 'Rosa', last_name: 'Zztest', source: 'email', status: 'new', consent_to_contact: null, sms_ok: null, first_response_at: null });
    const files = await db.query<{ name: string }>(`select d.name from o_document d join doc_link l on l.document_id = d.id where l.object = 'lead' and l.record_id = $1`, [lead!.id]); expect(files.map((x) => x.name)).toEqual(['Referral.pdf']);
    const [entry] = await db.query<{ type: string; subject: string; body: string }>(`select type, subject, body from activity where record_id = $1 and meta->>'mail_id' is not null`, [lead!.id]); expect(entry).toMatchObject({ type: 'email', subject: 'Help with housing' }); expect(entry!.body).toContain('I need help finding a home.'); expect(entry!.body).toContain('Not saved: large.zip, invoice.pdf');
    // The same person writes again: one more entry, not a second lead.
    expect((await mail.takeIntakeMail(admin.agency.id, message({ text: 'Any news?' }))).isNew).toBe(false); expect(await leadOf('rosa@one.example')).toHaveLength(1);
  });

  it('uses the first writer of a message that staff forward, and leaves out robots', async () => {
    const text = 'Please call.\n\nBegin forwarded message:\n\nFrom: "Lopez, Ana" <ana.l@two.example>\nSubject: Question\n\nHello';
    const got = await mail.takeIntakeMail(admin.agency.id, message({ from: `ZZTEST Avery <avery@${admin.agency.slug}.test>`, subject: 'Fwd: Question', text })); expect(got.isNew).toBe(true); expect((await leadOf('ana.l@two.example'))[0]).toMatchObject({ first_name: 'Ana', last_name: 'Lopez' });
    expect((await mail.takeIntakeMail(admin.agency.id, message({ from: 'MAILER-DAEMON@mail.example' }))).leadId).toBeNull(); expect((await mail.takeIntakeMail(admin.agency.id, message({ subject: 'Automatic reply: away' }))).leadId).toBeNull();
  });
});
