// Who may see a page to sign, and what goes to an outside care team member: a restricted note never goes to a helper, a "no" holds the call and the message. Fictional people.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('member signatures and contact with the care team', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let actions: typeof import('../../src/platform/actions.js'); let service: typeof import('../../src/modules/messaging/service.js');
  let admin: Ctx; let member: string; let helper: string;
  const run = (name: string, input: Record<string, unknown>) => actions.runAction(admin, name, input) as Promise<any>;
  const make = (object: string, values: Record<string, unknown>) => engine.createRecord(admin, object, values, { system: true });
  const note = async (more: Record<string, unknown> = {}) => { const n = await make('note', { member_id: member, type: 'care_coordination', service_date: '2026-12-01', contact_method: 'phone', narrative: 'ZZTEST we talked about the plan.', ...more }); return n.id; };
  const sign = (id: string) => db.query(`update o_note set status = 'signed', signed_at = '2026-12-01T18:00:00Z', signer_name = 'Avery Quill' where id = $1`, [id]);
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); actions = await import('../../src/platform/actions.js');
    await import('../../src/modules/clinical/record-signature.js'); await import('../../src/modules/clinical/care-team-contact.js'); service = await import('../../src/modules/messaging/service.js'); await import('../all-tables.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-member-sign-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Signing Agency', slug, timezone: 'America/Los_Angeles' }); const [a] = await db.query<any>(`select * from agency where id = $1`, [agency.id]);
    const email = `avery@${slug}.test`; const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.agency_admin!, name: 'Avery Quill', email, password: 'violet-Harbor-lamp-1!' });
    const [role] = await db.query<{ permissions: string[]; name: string }>(`select permissions, name from role where id = $1`, [agency.roles.agency_admin]); const [m] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agency.id, id]); const permissions = new Set(role!.permissions);
    admin = { user: { id, name: 'Avery Quill', email }, agency: a, membership: { id: m!.id, role_id: agency.roles.agency_admin!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles.agency_admin!, key: 'agency_admin', name: role!.name, record_access: 'all' }, permissions, can: (p: string) => permissions.has(p) } as unknown as Ctx;
    member = (await make('member', { first_name: 'ZZTEST', last_name: 'Signer', date_of_birth: '1980-05-01', status: 'active', county: 'santa_barbara' })).id;
    helper = (await make('member_contact', { member_id: member, first_name: 'ZZTEST', last_name: 'Helper', relationship: 'other', may_sign: true, authority_basis: 'Conservator' })).id;
    await db.query(`update o_member_contact set authority_verified_on = '2026-12-01' where id = $1`, [helper]);
  }, 180_000);
  afterAll(async () => { await db?.pool.end().catch(() => undefined); });

  it('asks for a signature only on a signed note, once, and from words of that note', async () => {
    const id = await note(); await expect(run('ask_member_signature', { object: 'note', record_id: id, signer: 'member', delivery: 'paper' })).rejects.toMatchObject({ statusCode: 409 });
    await sign(id); const made = await run('ask_member_signature', { object: 'note', record_id: id, signer: 'member', delivery: 'paper' }); expect(made.sign_path).toBeNull();
    const [doc] = await db.query<{ text: string }>(`select explanation -> 'words' ->> 'body' as text from o_signature_request where id = $1`, [made.request_id]); expect(doc!.text).toContain('we talked about the plan'); expect(doc!.text).not.toContain('## Signatures');
    await expect(run('ask_member_signature', { object: 'note', record_id: id, signer: 'member', delivery: 'paper' })).rejects.toMatchObject({ statusCode: 409 });
    expect((await run('show_member_signature', { object: 'note', record_id: id })).lines).toMatchObject([{ waiting: true, wants_paper: true }]);
  });

  it('never offers a restricted note to a helper', async () => {
    const open = await note(); await sign(open); expect((await run('show_member_signature', { object: 'note', record_id: open })).signers.find((s: any) => s.key === helper).blocked).toBeNull();
    const id = await note({ sensitive: true }); await sign(id); const state = await run('show_member_signature', { object: 'note', record_id: id });
    expect(state.signers.find((s: any) => s.key === helper).blocked).toContain('restricted');
    await expect(run('ask_member_signature', { object: 'note', record_id: id, signer: helper, delivery: 'paper' })).rejects.toMatchObject({ statusCode: 400 });
  });

  it('holds a message and a shared call when the care team member has no sharing basis', async () => {
    const person = async (more: Record<string, unknown>) => (await make('care_team_member', { member_id: member, kind: 'outside', name: 'ZZTEST Dr. Vale', role: 'primary_care_provider', email: 'vale@example.test', ...more })).id; const thread = (id: string) => service.createThread(admin, { subject: 'ZZTEST', person: { object: 'care_team_member', id } });
    const call = (id: string, categories: string[]) => run('log_care_team_call', { care_team_member_id: id, outcome: 'reached', categories, description: categories.length ? 'ZZTEST next visit' : '' });
    const none = await person({ sharing_basis: 'none' }); await expect(thread(none)).rejects.toMatchObject({ statusCode: 400 }); await expect(call(none, ['general_medical'])).rejects.toMatchObject({ statusCode: 400 }); await expect(call(none, [])).resolves.toMatchObject({ disclosure_id: null });
    const release = await person({ sharing_basis: 'release' }); await expect(thread(release)).rejects.toMatchObject({ statusCode: 400 });
    const present = await person({ sharing_basis: 'member_present' }); await expect(thread(present)).rejects.toMatchObject({ statusCode: 400 });
    const ok = await person({ sharing_basis: 'treatment' }); await expect(thread(ok)).resolves.toBeTruthy(); expect((await call(ok, ['general_medical'])).disclosure_id).toBeTruthy(); await expect(call(ok, ['mental_health'])).rejects.toBeTruthy();
  });
});
