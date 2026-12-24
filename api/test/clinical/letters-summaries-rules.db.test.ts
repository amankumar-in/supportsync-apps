// What leaves and what is asked for: restricted entries stay out of letters, a health summary goes only to a confirmed address, and nothing is due by a rule nobody confirmed. Fictional people.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('letters, health summaries and documentation rules', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let actions: typeof import('../../src/platform/actions.js'); let send: typeof import('../../src/modules/health-exchange/send.js'); let merge: typeof import('../../src/modules/documents/merge.js');
  let admin: Ctx; let member: string; let skip: string[] = [];
  const run = (name: string, input: Record<string, unknown>) => actions.runAction(admin, name, input) as Promise<any>;
  const make = (object: string, values: Record<string, unknown>) => engine.createRecord(admin, object, values, { system: true });
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); actions = await import('../../src/platform/actions.js');
    await import('../../src/modules/clinical/documentation-rules.js'); await import('../../src/modules/partners/agreements.js'); send = await import('../../src/modules/health-exchange/send.js'); merge = await import('../../src/modules/documents/merge.js'); await import('../all-tables.js');
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-letters-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Letters Agency', slug, timezone: 'America/Los_Angeles' }); const [a] = await db.query<any>(`select * from agency where id = $1`, [agency.id]);
    const email = `avery@${slug}.test`; const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.agency_admin!, name: 'Avery Quill', email, password: 'violet-Harbor-lamp-1!' });
    const [role] = await db.query<{ permissions: string[]; name: string }>(`select permissions, name from role where id = $1`, [agency.roles.agency_admin]); const [m] = await db.query<{ id: string }>(`select id from membership where agency_id = $1 and user_id = $2`, [agency.id, id]); const permissions = new Set(role!.permissions);
    admin = { user: { id, name: 'Avery Quill', email }, agency: a, membership: { id: m!.id, role_id: agency.roles.agency_admin!, team_id: null, title: null, credentials: null, preferences: {} }, role: { id: agency.roles.agency_admin!, key: 'agency_admin', name: role!.name, record_access: 'all' }, permissions, can: (p: string) => permissions.has(p) } as unknown as Ctx;
    member = (await make('member', { first_name: 'ZZTEST', last_name: 'Signer', date_of_birth: '1980-05-01', status: 'active', county: 'santa_barbara' })).id;
  }, 180_000);
  afterAll(async () => { await db?.pool.end().catch(() => undefined); });

  it('keeps restricted entries out of a letter and says so', async () => {
    await make('medication', { member_id: member, name: 'ZZTEST openpill', dose: '10 mg' }); await make('medication', { member_id: member, name: 'ZZTEST hiddenpill', sensitive: true }); await make('medication', { member_id: member, name: 'ZZTEST oldpill', status: 'stopped' });
    const data = await merge.buildMergeData(admin, { memberId: member }) as any; expect(data.member.medication_list).toBe('ZZTEST openpill, 10 mg'); expect(JSON.stringify(data)).not.toContain('hiddenpill');
    expect(data._held['member.medication_list']).toContain('Restricted'); expect(data.member.allergy_list).toBe('');
  });

  it('sends a summary electronically only to a confirmed address under an agreement, and follows its delivery', async () => {
    const org = (await make('organization', { name: 'ZZTEST Clinic', type: 'clinic_or_medical_group', state: 'CA' })).id;
    const go = (more: Record<string, unknown> = {}) => send.sendSummary(admin, member, { kinds: ['medication'], recipient: { kind: 'other', name: 'ZZTEST Clinic', organization_id: org, purpose: 'care_coordination' }, format: 'pdf', route: 'fax', left_out: skip, ...more } as any, 'http://localhost/fhir');
    const preview = await send.previewSummary(admin, member, { kinds: ['medication'], recipient: { kind: 'other', name: 'ZZTEST Clinic', organization_id: org, purpose: 'care_coordination' } } as any); skip = preview.groups.flatMap((g) => g.entries).filter((e) => !e.allowed || e.restricted).map((e) => e.key);
    await expect(go({ route: null })).rejects.toMatchObject({ statusCode: 400 }); await expect(go()).rejects.toThrow('No agreement');
    await make('partner_agreement', { organization_id: org, type: 'baa', signed_on: '2020-01-01' }); await expect(go()).rejects.toThrow('No confirmed address');
    const route = (await make('partner_route', { organization_id: org, kind: 'fax', value: '8055550142', confirmed_on: '2020-01-02', confirmed_with: 'ZZTEST Front desk', status: 'active' })).id;
    const made = await go(); const [d] = await db.query<any>(`select route_id, delivery, agency_day(agency_id, disclosed_at)::text as day from o_disclosure where id = $1`, [made.disclosure!.id]); expect(d).toMatchObject({ route_id: route, delivery: 'waiting' });
    await run('record_disclosure_delivery', { disclosure_id: made.disclosure!.id, outcome: 'failed', on: d.day, note: 'ZZTEST line busy' }); const open = () => db.query<any>(`select status from o_task where source_key = $1`, [`disclosure:${made.disclosure!.id}:resend`]);
    expect((await open())[0].status).not.toBe('done'); await run('record_disclosure_delivery', { disclosure_id: made.disclosure!.id, outcome: 'received', on: d.day, note: 'ZZTEST front desk called' }); expect((await open())[0].status).toBe('done');
  });

  it('makes nothing due by a rule before its source is confirmed, and asks again after a change', async () => {
    const { nextDue, documentationDue } = await import('../../src/modules/clinical/documentation-rules.js');
    expect(nextDue({ what: 'note', first_days: 30, every_days: 90 }, '2026-01-01', null)).toBe('2026-01-31'); expect(nextDue({ what: 'note', first_days: 30, every_days: 90 }, '2026-01-01', '2026-02-10')).toBe('2026-05-11'); expect(nextDue({ what: 'form', first_days: 30, every_days: null }, '2026-01-01', '2026-02-10')).toBeNull(); expect(nextDue({ what: 'plan_review', first_days: null, every_days: 90 }, '2026-01-01', null)).toBeNull();
    const program = (await make('program', { name: 'ZZTEST Program', type: 'chw' })).id; const episode = (await make('episode', { member_id: member, program_id: program })).id; await db.query(`update o_episode set stage = 'enrolled', enrolled_on = '2026-01-01' where id = $1`, [episode]);
    const rule = (await engine.createRecord(admin, 'documentation_rule', { name: 'ZZTEST quarterly note', what: 'note', note_type: 'care_coordination', program_id: program, first_days: 30, every_days: 90, source_label: 'ZZTEST contract, page 4' })).id;
    const due = async () => (await documentationDue(admin, '2030-01-01')).filter((x) => x.episode_id === episode).map((x) => x.due); expect(await due()).toEqual([]);
    await run('confirm_documentation_rule', { rule_id: rule, source: 'ZZTEST contract, page 4' }); expect(await due()).toEqual(['2026-01-31']);
    const n = await make('note', { member_id: member, episode_id: episode, type: 'care_coordination', service_date: '2026-02-10', contact_method: 'phone', narrative: 'ZZTEST' }); expect((await documentationDue(admin, '2030-01-01'))[0]!.waiting_id).toBe(n.id);
    await db.query(`update o_note set status = 'signed', signed_at = '2026-02-10T18:00:00Z' where id = $1`, [n.id]); expect(await due()).toEqual(['2026-05-11']);
    await engine.updateRecord(admin, 'documentation_rule', rule, { every_days: 60 }); expect(await due()).toEqual([]);
  });
});
