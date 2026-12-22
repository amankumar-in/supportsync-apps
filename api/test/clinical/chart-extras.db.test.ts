// Sticky notes, the photo, the histories and what an exported record says about them. Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('chart extras', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let admin: Ctx; let cm: Ctx; let member: string;
  const act = async (ctx: Ctx, name: string, input: unknown = {}) => (await (await import('../../src/platform/actions.js')).runAction(ctx, name, input)) as any; // eslint-disable-line @typescript-eslint/no-explicit-any
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); await import('../../src/modules/members/chart-notes.js'); await import('../../src/modules/documents/tables.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-extras-${Date.now()}`;
    const agency = await createAgency({ name: 'ZZTEST Chart Agency', slug, timezone: 'America/Los_Angeles' }); const [a] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [agency.id]);
    const person = async (name: string, key: string): Promise<Ctx> => {
      const email = `${key}@${slug}.test`; const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles[key]!, name, email, password: 'violet-Harbor-lamp-1!' });
      const [role] = await db.query<{ permissions: string[] }>(`select permissions from role where id = $1`, [agency.roles[key]]); const [m] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agency.id, id]); const permissions = new Set(role!.permissions);
      return { user: { id, name, email }, agency: a!, membership: { id: m!.id, role_id: agency.roles[key]!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles[key]!, key, name: key, record_access: 'all' }, permissions, can: (p) => permissions.has(p), ip: 'test', userAgent: 'test' };
    };
    admin = await person('Avery Quill', 'agency_admin'); cm = await person('Ana Ortiz', 'care_manager');
    member = (await engine.createRecord(admin, 'member', { first_name: 'ZZTEST', last_name: 'Chart', date_of_birth: '1970-02-03' })).id;
  }, 120_000);
  afterAll(async () => { await db?.pool.end().catch(() => undefined); });

  it('shows a private sticky note only to its writer and drops one past its last day', async () => {
    await act(admin, 'save_sticky_note', { member_id: member, text: 'Call the sister first', visibility: 'staff' }); const mine = await act(cm, 'save_sticky_note', { member_id: member, text: 'Ask about the cat', visibility: 'me' });
    const texts = async (who: Ctx) => (await act(who, 'list_sticky_notes', { member_id: member })).notes.map((n: any) => n.text).sort(); // eslint-disable-line @typescript-eslint/no-explicit-any
    expect(await texts(cm)).toEqual(['Ask about the cat', 'Call the sister first']); expect(await texts(admin)).toEqual(['Call the sister first']);
    await expect(act(admin, 'save_sticky_note', { member_id: member, text: 'x', show_until: '2020-01-01' })).rejects.toMatchObject({ fields: [{ path: 'show_until' }] });
    await db.query(`update o_sticky_note set show_until = '2020-01-01' where id = $1`, [mine.note.id]); expect(await texts(cm)).toEqual(['Call the sister first']);
    const other = (await act(cm, 'list_sticky_notes', { member_id: member })).notes[0]; await expect(act(cm, 'delete_sticky_note', { note_id: other.id })).rejects.toThrow('Only the person who wrote');
  });

  it('accepts a photo only from a picture filed on that member', async () => {
    const doc = async (mime: string, memberId: string | null) => (await (await import('../../src/modules/documents/files.js')).createDocument(admin, { name: `ZZTEST ${mime.replace('/', ' ')} ${memberId ? 'a' : 'b'}.${mime === 'image/png' ? 'png' : 'pdf'}`, mime, sha256: 'a'.repeat(64), size: 10, ...(memberId ? { memberId, link: { object: 'member', recordId: memberId } } : {}) } as never)).id;
    await expect(act(admin, 'set_member_photo', { member_id: member, document_id: await doc('application/pdf', member) })).rejects.toMatchObject({ fields: [{ path: 'document_id' }] });
    await expect(act(admin, 'set_member_photo', { member_id: member, document_id: await doc('image/png', null) })).rejects.toThrow('File the picture on this member');
    const good = await doc('image/png', member); expect((await act(admin, 'set_member_photo', { member_id: member, document_id: good })).member.photo_id).toBe(good); expect((await act(admin, 'set_member_photo', { member_id: member, document_id: null })).member.photo_id).toBeNull();
  });

  it('keeps the histories on the chart and carries them into C-CDA and FHIR, with family history marked genetic', async () => {
    const add = (v: Record<string, unknown>) => engine.createRecord(admin, 'health_history', { member_id: member, ...v });
    await expect(add({ kind: 'family', name: 'Diabetes' })).rejects.toThrow('Relative is required'); const option = async (list: string, label: string) => (await engine.picklistOptions(admin.agency.id, list)).find((o) => o.label === label)!.value;
    await add({ kind: 'family', name: 'Diabetes', relationship: await option('family_relationship', 'Mother'), age_at_onset: 50, deceased: true }); await add({ kind: 'procedure', name: 'Appendectomy', happened_on: '2015-06-01', provider: 'Dr. Test' }); await add({ kind: 'social', name: 'Tobacco use', topic: await option('social_history_topic', 'Tobacco use'), status: 'former', detail: 'Quit in 2019' });
    expect((await (await import('../../src/modules/clinical/health.js')).chartSummary(admin, member)).histories).toHaveLength(3);
    const { collect, labeller, senderOf } = await import('../../src/modules/health-exchange/collect.js'); const s = await collect(admin, member); expect(s.entries.find((e) => e.kind === 'family')!.category).toBe('genetic');
    const labels = await labeller(admin.agency.id); const { resourcesOf } = await import('../../src/modules/health-exchange/fhir.js'); const out = resourcesOf(s, { base: 'http://x/fhir', memberId: member, sender: senderOf(admin), labels, at: new Date() });
    expect(out.find((r) => r.resourceType === 'FamilyMemberHistory')).toMatchObject({ relationship: { text: 'Mother' }, deceasedBoolean: true, condition: [{ code: { text: 'Diabetes' }, onsetAge: { value: 50 } }] });
    expect(out.find((r) => r.resourceType === 'Procedure')).toMatchObject({ code: { text: 'Appendectomy' }, performedDateTime: '2015-06-01' }); expect(JSON.stringify(out.filter((r) => r.resourceType === 'Observation'))).toContain('Former. Quit in 2019');
    const { writeCcda } = await import('../../src/modules/health-exchange/ccda-write.js'); const xml = writeCcda(s, new Set(['procedure', 'family', 'social'] as const), { documentId: 'zztest', at: new Date(), sender: senderOf(admin), author: null, labels, from: null, to: '2026-12-22' });
    for (const x of ['47519-4', 'Appendectomy', '10157-6', 'Diabetes', '29762-2', 'Tobacco use']) expect(xml).toContain(x);
  });

  it('addresses a statement to the guarantor', async () => {
    await engine.createRecord(admin, 'member_contact', { member_id: member, first_name: 'Gail', last_name: 'Payer', is_guarantor: true, street: '1 Test St', city: 'Goleta', state: 'CA', zip: '93117' });
    const { buildStatement } = await import('../../src/modules/billing/statements.js'); expect((await buildStatement(admin, member)).mail_to!.lines).toEqual(['Gail Payer', 'For ZZTEST Chart', '1 Test St', 'Goleta, CA 93117']);
  });
});
