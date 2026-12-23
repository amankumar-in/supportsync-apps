// The line of vaccines to report: what puts a dose in it, sending, answers, changes and deletions. Every person is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('immunization registry', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let reg: typeof import('../../src/modules/immunizations/registry.js'); let admin: Ctx; let site: string; let sent: string[] = [];
  const act = async (name: string, input: unknown = {}) => (await (await import('../../src/platform/actions.js')).runAction(admin, name, input)) as any;
  const answer = (err = '', code = 'AA') => async (_u: string, body: string) => { sent.push(body); const id = /VXU\^V04\^VXU_V04\|([^|]+)\|/.exec(body)![1]; return { status: 200, text: `<s:Envelope><s:Body><submitSingleMessageResponse><return>MSH|^~\\&amp;|CAIR IIS|CAIR IIS&#13;MSA|${code}|${id}&#13;${err}</return></submitSingleMessageResponse></s:Body></s:Envelope>` }; };
  const row = async (id: string) => (await db.query<any>(`select * from immunization_report where immunization_id = $1`, [id]))[0];
  const state = (id: string, want: string | undefined) => expect.poll(async () => (await row(id))?.state).toBe(want);
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', IIS_ZZTEST_USERNAME: 'u&1', IIS_ZZTEST_PASSWORD: 'p' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); reg = await import('../../src/modules/immunizations/registry.js'); reg.installImmunizations();
    await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-iis-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Vaccine Agency', slug, timezone: 'America/Los_Angeles' }); const [a] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [agency.id]);
    const id = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.agency_admin!, name: 'Avery Quill', email: `a@${slug}.test`, password: 'violet-Harbor-lamp-1!', credentials: 'RN' }); const [role] = await db.query<{ permissions: string[] }>(`select permissions from role where id = $1`, [agency.roles.agency_admin]); const permissions = new Set(role!.permissions);
    admin = { user: { id, name: 'Avery Quill', email: 'a' }, agency: a!, membership: { id, role_id: agency.roles.agency_admin!, team_id: null, title: null, credentials: 'RN', preferences: {} }, role: { id: agency.roles.agency_admin!, key: 'agency_admin', name: 'Admin', record_access: 'all' }, permissions, can: (p) => permissions.has(p), ip: 'test', userAgent: 'test' };
    site = (await engine.createRecord(admin, 'site', { name: 'ZZTEST Main', status: 'active' }, { system: true })).id;
  }, 120_000);
  afterAll(async () => { await db?.pool.end().catch(() => undefined); });

  it('waits for enrollment and the sharing choice, then sends, corrects and deletes', async () => {
    const m = (await engine.createRecord(admin, 'member', { first_name: 'ZZTEST', last_name: 'Vaxa', date_of_birth: '2015-04-04', sex_at_birth: 'F', race: ['white'], ethnicity: 'hispanic_or_latino', street: '1 Test St', city: 'Goleta', state: 'CA', zip: '93117', phone: '8055550100' })).id;
    const give = (more = {}) => engine.createRecord(admin, 'immunization', { member_id: m, vaccine: 'Tdap', cvx_code: '115', given_on: '2026-12-01', status: 'given', source: 'other', lot_number: 'L1', maker_code: 'skb', expires_on: '2027-01-31', amount: 0.5, route: 'im', body_site: 'LD', eligibility: 'V02', given_by: admin.user.id, ordered_by: admin.user.id, site_id: site, ...more });
    const early = await give(); expect(await row(early.id)).toBeUndefined();
    const base = { on: true, enrolled_on: '2026-11-01', facility: 'DE-1', endpoint: 'https://registry.example.test/iis', credential: 'zztest', orgs: { [site]: 'DE-2' }, auto: false, historical: false };
    await expect(act('save_registry_settings', { ...base, enrolled_on: null })).rejects.toMatchObject({ fields: [{ path: 'enrolled_on' }] }); expect((await act('save_registry_settings', base)).connected).toBe(true);
    await state(early.id, 'needs'); expect((await row(early.id)).messages.map((x: any) => x.message).join()).toContain('Sharing choice'); await act('record_registry_choice', { member_id: m, choice: 'lock', told_on: '2026-11-20' }); await state(early.id, 'ready');
    expect((await act('get_registry_message', { immunization_id: early.id }))).toMatchObject({ sent: false }); expect(await reg.sendReady(admin, {}, answer('ERR', 'AE'))).toEqual({ sent: 0, rejected: 0, failed: 1 }); expect(sent).toHaveLength(0); expect((await row(early.id)).messages[0].message).toContain('Simulated'); await (await import('../sending.js')).allowSending(admin.agency.id); expect(await reg.sendReady(admin, {}, answer('ERR||PID^1^10|102^x^HL70357|W|4^y^HL70533|||Race warning', 'AE'))).toEqual({ sent: 1, rejected: 0, failed: 0 });
    expect(sent[0]).toContain('<urn:username>u&amp;1</urn:username>'); expect(sent[0]).toMatch(/PD1\|{12}Y\|20261120/); expect(sent[0]).toContain('SKB^^MVX'); await state(early.id, 'warning'); expect((await act('get_registry_message', { immunization_id: early.id })).answer).toContain('MSA|AE');
    await engine.updateRecord(admin, 'immunization', early.id, { lot_number: 'L2' }); await expect.poll(async () => (await row(early.id)).action).toBe('U'); sent = []; await reg.sendReady(admin, {}, answer()); expect(sent[0]).toMatch(/\|L2\|.*\|CP\|U/); await state(early.id, 'accepted');
    expect(await reg.sendReady(admin, {}, answer())).toEqual({ sent: 0, rejected: 0, failed: 0 });
    const heard = await give({ status: 'reported', source: 'member' }); const outside = await give({ source: 'outside_record' }); await new Promise((r) => setTimeout(r, 200)); expect([await row(heard.id), await row(outside.id)]).toEqual([undefined, undefined]);
    const second = await give({ vaccine: 'HPV9', cvx_code: '165' }); await state(second.id, 'ready'); expect(await reg.sendReady(admin, {}, async () => { throw new Error('down'); })).toEqual({ sent: 0, rejected: 0, failed: 1 }); await state(second.id, 'ready');
    await reg.sendReady(admin, {}, answer('ERR||RXA^1^5|101^x^HL70357|E|6^y^HL70533|||Bad code', 'AE')); await state(second.id, 'rejected'); expect((await act('list_registry_reports', { state: 'rejected' })).reports[0]).toMatchObject({ vaccine: 'HPV9', messages: [{ message: 'Bad code' }] }); await act('retry_registry_report', { immunization_id: second.id }); await state(second.id, 'ready');
    await engine.deleteRecord(admin, 'immunization', early.id); await expect.poll(async () => (await row(early.id)).action).toBe('D'); await engine.deleteRecord(admin, 'immunization', second.id); await state(second.id, undefined); sent = []; await reg.sendReady(admin, {}, answer()); expect(sent[0]).toMatch(/\|CP\|D/); await state(early.id, undefined);
  });
});
