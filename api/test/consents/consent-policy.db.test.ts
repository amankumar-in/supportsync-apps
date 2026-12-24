// What decides about sharing: the county's rule for housing, a recipient outside California, who may sign for an adult, and what the chart on paper leaves out. Fictional people.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('consent rules by county, plan and program', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let actions: typeof import('../../src/platform/actions.js'); let consents: typeof import('../../src/modules/clinical/consents.js'); let policy: typeof import('../../src/modules/consents/policy.js');
  let admin: Ctx; let trainee: Ctx; let member: string;
  const set = async (clinical: Record<string, unknown>) => { await db.query(`update agency set settings = jsonb_set(settings, '{clinical}', $2::jsonb) where id = $1`, [admin.agency.id, JSON.stringify(clinical)]); admin.agency.settings = { ...admin.agency.settings, clinical }; };
  const make = (object: string, values: Record<string, unknown>) => engine.createRecord(admin, object, values, { system: true });
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); actions = await import('../../src/platform/actions.js'); await import('../../src/modules/consents/actions.js');
    policy = await import('../../src/modules/consents/policy.js'); consents = await import('../../src/modules/clinical/consents.js'); await import('../all-tables.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-consent-policy-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Consent Agency', slug, timezone: 'America/Los_Angeles' }); const [a] = await db.query<any>(`select * from agency where id = $1`, [agency.id]);
    const staff = async (name: string, key: string): Promise<Ctx> => {
      const email = `${name.split(' ')[0]!.toLowerCase()}@${slug}.test`; const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles[key]!, name, email, password: 'violet-Harbor-lamp-1!' });
      const [role] = await db.query<{ permissions: string[]; name: string }>(`select permissions, name from role where id = $1`, [agency.roles[key]]); const [m] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agency.id, id]);
      const permissions = new Set(role!.permissions);
      return { user: { id, name, email }, agency: a, membership: { id: m!.id, role_id: agency.roles[key]!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles[key]!, key, name: role!.name, record_access: 'all' }, permissions, can: (p: string) => permissions.has(p), ip: null, userAgent: null } as unknown as Ctx;
    };
    admin = await staff('Avery Quill', 'agency_admin'); trainee = await staff('Tess Moss', 'trainee');
    member = (await make('member', { first_name: 'ZZTEST', last_name: 'Policy', date_of_birth: '1980-05-01', status: 'active', county: 'santa_barbara', phone: '8055550123' })).id;
  }, 180_000);
  afterAll(async () => { await db?.pool.end().catch(() => undefined); });

  it('holds housing information back until the member’s own county was checked', async () => {
    const ask = async () => (await consents.canDisclose(admin, { memberId: member, category: 'housing', recipientName: 'ZZTEST Shelter', purpose: 'care_coordination' })).allowed;
    await set({}); expect(await ask()).toBe(false);
    await set({ housingCounties: [{ county: 'ventura', required: false, source: 'ZZTEST notice' }] }); expect(await ask()).toBe(false);
    await set({ housingCounties: [{ county: 'santa_barbara', required: false, source: 'ZZTEST notice' }] }); expect(await ask()).toBe(true);
    await set({ housingConsentRequired: false, housingCounties: [{ county: 'santa_barbara', required: true, source: 'ZZTEST notice' }] }); expect(await ask()).toBe(false); await set({});
  });

  it('knows a recipient outside California by its address, whatever staff said', async () => {
    const far = await make('organization', { name: 'ZZTEST Far Clinic', state: 'TX' }); const near = await make('organization', { name: 'ZZTEST Near Clinic', state: 'CA' });
    const why = async (id: string, said?: boolean) => (await consents.canDisclose(admin, { memberId: member, category: 'reproductive_health', recipientOrganizationId: id, outOfState: said })).reason;
    expect(await why(far.id, false)).toContain('outside California'); expect(await why(near.id)).not.toContain('outside California'); expect(await why(near.id, true)).toContain('outside California');
  });

  it('adds what a county or program asks for, and nothing for the others', async () => {
    await set({ consentChecklist: ['services'], consentRules: [{ types: ['telehealth_video'], county: 'santa_barbara' }, { types: ['telehealth_audio'], county: 'ventura' }] });
    expect(await policy.expectedConsents(admin, member)).toEqual(['services', 'telehealth_video']); await set({});
  });

  it('lets somebody sign for an adult only with an authority that was checked', async () => {
    const { createDocumentFromBuffer } = await import('../../src/modules/documents/files.js'); const scan = await createDocumentFromBuffer(admin, Buffer.from('%PDF-1.4 ZZTEST'), { name: 'ZZTEST scan.pdf', mime: 'application/pdf', memberId: member } as any);
    const helper = await make('member_contact', { member_id: member, first_name: 'ZZTEST', last_name: 'Helper', relationship: 'other', may_sign: true, authority_basis: 'Conservator' });
    const today = (await import('../../src/lib/agency-date.js')).agencyToday(admin);
    const consent = (more: Record<string, unknown>) => engine.createRecord(admin, 'consent', { member_id: member, type: 'services', method: 'written', document_id: scan.id, signed_on: today, signers: ['representative'], signer_name: 'Somebody', legal_rep_authority: true, ...more });
    await expect(consent({})).rejects.toMatchObject({ statusCode: 400 }); await expect(consent({ signer_contact_id: helper.id })).rejects.toMatchObject({ statusCode: 400 });
    await db.query(`update o_member_contact set authority_verified_on = $2 where id = $1`, [helper.id, today]);
    const saved = await consent({ signer_contact_id: helper.id }); expect(saved.signer_name).toBe('ZZTEST Helper'); expect(saved.legal_rep_authority).toBe(true);
    await expect(consent({ signers: ['member'], signer_name: 'ZZTEST Policy' })).resolves.toBeTruthy();
  });

  it('asks once for a basis when a member is in two programs, and once for the sharing form', async () => {
    const [one, two] = [await make('program', { name: 'ZZTEST One', type: 'ecm', status: 'active' }), await make('program', { name: 'ZZTEST Two', type: 'cs', status: 'active' })];
    const episode = (program_id: string) => make('episode', { member_id: member, program_id, stage: 'outreach', care_manager_id: admin.user.id });
    const tasks = async (key: string) => (await db.query(`select 1 from o_task where agency_id = $1 and source_key = $2 and status = 'open'`, [admin.agency.id, `${key}:${member}`])).length;
    await episode(one.id); expect(await policy.programPairs(admin, member)).toEqual([]); await episode(two.id); await expect.poll(() => tasks('program_sharing')).toBe(1);
    await actions.runAction(admin, 'record_program_sharing', { member_id: member, program_a: two.id, program_b: one.id, basis: 'care', detail: 'ZZTEST decision' });
    expect((await policy.programPairs(admin, member))[0]).toMatchObject({ basis: 'care', by: 'Avery Quill' }); expect(await tasks('program_sharing')).toBe(0);
    await db.query(`update o_episode set stage = 'enrolled' where agency_id = $1 and program_id = $2`, [admin.agency.id, one.id]); await policy.offerSharingForms(admin); await policy.offerSharingForms(admin); expect(await tasks('consent_offer')).toBe(1);
  });

  it('prints the chart without restricted records, says how many are missing, and prints nothing for a trainee', async () => {
    const { chartPaper } = await import('../../src/modules/clinical/chart-paper.js'); await make('allergy', { member_id: member, allergen: 'ZZTEST peanuts', status: 'active' });
    const clean = await chartPaper(admin, member, { parts: ['summary'] }); expect(clean.left).toBe(0);
    await make('diagnosis', { member_id: member, code: 'I10', description: 'ZZTEST restricted problem', status: 'active', sensitive: true });
    const paper = await chartPaper(admin, member, { parts: ['summary'] }); expect(paper.left).toBe(1); expect(Buffer.from(paper.bytes).subarray(0, 4).toString()).toBe('%PDF');
    await expect(chartPaper(trainee, member, { parts: ['summary'] })).rejects.toMatchObject({ statusCode: 403 });
  });
});
