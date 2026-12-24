// The resource directory through the real database: search with distance, suggestions and their verification, favorites and lists, sharing, needs, import. Every person and program is fictional.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import { hoursWords, readHours } from '../../src/modules/resources/hours.js';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe('hours in a spreadsheet', () => {
  it('reads what is certain and nothing else', () => {
    expect(hoursWords(readHours('Mon-Fri 9am-5pm; Sat 9-12'))).toBe('Mon to Fri 9 AM to 5 PM; Sat 9 AM to 12 PM'); expect(hoursWords(readHours('Monday, Wednesday 8:30 - 12:00, 1-4:30'))).toContain('Mon 8:30 AM to 12 PM and 1 PM to 4:30 PM'); expect(readHours('24/7')).toEqual({ always: true });
    expect(hoursWords(readHours('Weekdays 8-5'))).toBe('Mon to Fri 8 AM to 5 PM'); for (const odd of ['by appointment', '9-5', 'First Tuesday 9-12', 'Mon 25-30', 'Fri-Mon 9-5']) expect(readHours(odd), odd).toBeNull();
  });
});
describe.skipIf(!url)('resource directory', () => {
  let app: any; let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let svc: typeof import('../../src/modules/imports/service.js'); let admin: Ctx; let cm: Ctx; let agencyId: string; let roles: any; let need: Record<string, string> = {}; let pantry: any; let shelter: any; let line: any; let member: any;
  const act = async (ctx: Ctx, name: string, input: unknown = {}) => (await (await import('../../src/platform/actions.js')).runAction(ctx, name, input)) as any;
  const fresh = async (ctx: Ctx) => (await (await import('../../src/modules/reports/store.js')).ctxForUser(agencyId, ctx.user.id))!;
  const names = (r: any) => r.listings.map((x: any) => x.name);
  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', UPLOAD_DIR: mkdtempSync(path.join(tmpdir(), 'zz-import-')) });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); engine = await import('../../src/platform/engine.js'); await (await import('../../src/db/migrate.js')).runMigrations(); app = await (await import('../../src/app.js')).buildApp(); await (await import('../../src/platform/ddl.js')).syncObjectTables(); svc = await import('../../src/modules/imports/service.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const { ctxForUser } = await import('../../src/modules/reports/store.js'); const slug = `zztest-directory-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Import Agency', slug, timezone: 'America/Los_Angeles' }); agencyId = agency.id; roles = agency.roles;
    const person = async (name: string, key: string) => (await ctxForUser(agencyId, await addUserToAgency({ agencyId, roleId: roles[key]!, name, email: `${key}@${slug}.test`, password: 'violet-Harbor-lamp-1!' })))!;
    admin = await person('ZZTEST Avery', 'agency_admin'); cm = await person('ZZTEST Ana', 'care_manager'); svc = await import('../../src/modules/imports/service.js'); await (await import('../../src/modules/resources/needs.js')).ensureNeeds(agencyId);
    need = Object.fromEntries((await db.query<{ code: string; id: string }>(`select code, id from o_need_category where agency_id = $1`, [agencyId])).map((x) => [x.code, x.id]));
    const add = (values: Record<string, unknown>) => act(admin, 'save_resource', { values: { accepting: 'yes', ...values } });
    pantry = await add({ name: 'ZZTEST Harbor Pantry', needs: [need.food], description: 'Groceries every week', street: '1 Example St', city: 'Goleta', state: 'CA', zip: '93117', phone: '(805) 555-0101', languages: ['english', 'spanish'], groups: ['families'], cost: 'free', hours: { days: { mon: [['09:00', '17:00']], sat: [['09:00', '12:00']] } }, translations: { spanish: { description: 'Comida cada semana' } } });
    shelter = await add({ name: 'ZZTEST Quiet House', needs: [need.housing], description: 'Beds for one night', street: '77 Hidden Way', city: 'Santa Maria', state: 'CA', zip: '93454', confidential_address: true, phone: '(805) 555-0102', accepting: 'waitlist' });
    line = await add({ name: 'ZZTEST Food Line', needs: [need.food], description: 'Tells you where to find a meal', phone: '(805) 555-0103', hours: { always: true } });
    member = await engine.createRecord(admin, 'member', { first_name: 'ZZTEST Lena', last_name: 'Ortiz', date_of_birth: '1980-02-03', zip: '93117', street: '9 Sample Rd', city: 'Goleta', state: 'CA', written_language: 'spanish', phone: '(805) 555-0104', owner_id: cm.user.id });
  }, 120_000);
  afterAll(async () => { await app?.close(); await db?.pool.end().catch(() => undefined); });

  it('finds by need, words, distance, hours and language, and never uses a confidential address', async () => {
    const north = await act(admin, 'save_resource', { values: { name: 'ZZTEST North Office', needs: [need.housing], description: 'Help with rent', city: 'Santa Maria', state: 'CA', zip: '93454' } });
    const all = await act(cm, 'search_resources', { zip: '93117' }); expect(names(all)).toEqual(['ZZTEST Harbor Pantry', 'ZZTEST North Office', 'ZZTEST Food Line', 'ZZTEST Quiet House']); expect(all.listings[0].miles).toBe(0); expect(all.listings[1].miles).toBeGreaterThan(30); expect(all.listings[2].miles).toBeNull(); expect(all.marks).toHaveLength(2); await engine.updateRecord(admin, 'resource', north.id, { status: 'closed' });
    expect(names(await act(cm, 'search_resources', { zip: '93117', miles: 10 }))).toEqual(['ZZTEST Harbor Pantry', 'ZZTEST Food Line', 'ZZTEST Quiet House']); expect(names(await act(cm, 'search_resources', { q: 'comida' }))).toHaveLength(2); expect(names(await act(cm, 'search_resources', { q: 'groceries goleta' }))).toEqual(['ZZTEST Harbor Pantry']);
    expect(names(await act(cm, 'search_resources', { needs: [need.food], languages: ['spanish'], groups: ['families'], open: 'weekends', accepting: true, cost: ['free'] }))).toEqual(['ZZTEST Harbor Pantry']); await expect(act(cm, 'search_resources', { zip: '00001' })).rejects.toThrow(/ZIP code/);
    expect((await act(cm, 'search_resources', { member_id: member.id })).near).toMatchObject({ zip: '93117', from: 'member' });
    await engine.updateRecord(admin, 'member', member.id, { confidential_address: true, confidential_reason: 'Asked for it', mailing_street: 'PO Box 1', mailing_city: 'Goleta', mailing_state: 'CA', mailing_zip: '93117' }); const hidden = (await act(cm, 'search_resources', { member_id: member.id })).near; expect(hidden).toMatchObject({ zip: null, place: null }); expect(hidden.ask).toContain('confidential'); await engine.updateRecord(admin, 'member', member.id, { confidential_address: false });
  });
  it('flags a suggested change until somebody with the right verified it', async () => {
    const r = await act(cm, 'suggest_resource_change', { resource_id: pantry.id, kind: 'edit', changes: { phone: '(805) 555-0199', city: 'Goleta' }, note: 'They moved' }); let shown = await act(cm, 'show_resource', { resource_id: pantry.id }); expect(shown.state).toBe('flagged'); expect(shown.listing.phone).toContain('0101'); expect(Object.keys(shown.pending[0].changes)).toEqual(['phone']);
    expect(names(await act(cm, 'search_resources', { state: 'flagged' }))).toEqual(['ZZTEST Harbor Pantry']); await expect(act(cm, 'decide_resource_suggestion', { suggestion_id: r.id, decision: 'accept', verified_how: 'phone' })).rejects.toThrow(); await expect(act(admin, 'decide_resource_suggestion', { suggestion_id: r.id, decision: 'accept' })).rejects.toThrow(/verified/);
    await expect(engine.updateRecord(cm, 'resource', pantry.id, { phone: '(805) 555-0000' })).rejects.toThrow(); const [task] = await db.query<{ status: string; assignee_id: string }>(`select status, assignee_id from o_task where source_key = $1`, [`resource:${pantry.id}:suggestion`]); expect(task).toMatchObject({ status: 'open', assignee_id: admin.user.id });
    await act(admin, 'decide_resource_suggestion', { suggestion_id: r.id, decision: 'accept', verified_how: 'phone' }); shown = await act(cm, 'show_resource', { resource_id: pantry.id }); expect(shown.state).toBeNull(); expect(shown.listing.phone).toContain('0199'); expect(shown.listing.verified_how).toBe('By phone'); expect((await db.query<{ status: string }>(`select status from o_task where source_key = $1`, [`resource:${pantry.id}:suggestion`]))[0]!.status).toBe('done');
    expect((await db.query(`select 1 from notification where user_id = $1 and link = $2`, [cm.user.id, `/directory/${pantry.id}`])).length).toBe(1);
  });
  it('asks to verify again only after the days the agency set', async () => {
    const dir = await import('../../src/modules/resources/directory.js'); expect(await dir.verifyUpkeep(admin)).toBe(0); await act(admin, 'save_referral_settings', { link_days: 14, verify_days: 30, without_agreement: { answer: 'not_confirmed' }, networks: {} }); const { setClockOffset } = await import('../../src/lib/clock.js');
    try {
      setClockOffset(31 * 86_400_000); const later = await fresh(admin); expect(await dir.verifyUpkeep(later)).toBe(3); expect((await act(later, 'search_resources', {})).listings.every((x: any) => x.state === 'verify')).toBe(true); expect(await db.query(`select 1 from o_task where agency_id = $1 and source_key = 'resource:verify' and status = 'open'`, [agencyId])).toHaveLength(1);
      for (const x of [pantry, shelter, line]) await act(later, 'verify_resource', { resource_id: x.id, verified_how: 'website' }); expect(await db.query(`select 1 from o_task where agency_id = $1 and source_key = 'resource:verify' and status = 'open'`, [agencyId])).toHaveLength(0);
    } finally { setClockOffset(0); }
  });
  it('keeps favorites to the person and unpublished lists to those who make them', async () => {
    await act(cm, 'set_resource_favorite', { resource_id: line.id, favorite: true }); expect(names(await act(cm, 'search_resources', { favorites: true }))).toEqual(['ZZTEST Food Line']); expect(names(await act(admin, 'search_resources', { favorites: true }))).toEqual([]);
    const list = await engine.createRecord(admin, 'resource_list', { name: 'ZZTEST Food help', items: [pantry.id, line.id], published: false }); expect((await engine.listRecords(cm, 'resource_list', {})).records).toHaveLength(0); await expect(act(cm, 'search_resources', { list_id: list.id })).rejects.toThrow();
    await engine.updateRecord(admin, 'resource_list', list.id, { published: true }); expect((await act(cm, 'search_resources', { list_id: list.id })).total).toBe(2);
  });
  it('shares program details in the member’s language, without a confidential street, and keeps it on the timeline', async () => {
    const ready = await act(cm, 'check_resource_share', { member_id: member.id, resource_ids: [pantry.id, shelter.id] }); expect(ready.language).toBe('spanish'); expect(ready.not_translated.map((x: any) => x.name)).toEqual(['ZZTEST Quiet House']); expect(ready.email.words).toContain('Servicios: Comida cada semana'); expect(JSON.stringify(ready)).not.toMatch(/Hidden Way|Lena|Ortiz/); expect(ready.text.ok).toBe(false); expect(ready.text.reasons.length).toBeGreaterThan(0);
    await expect(act(cm, 'share_resources', { member_id: member.id, resource_ids: [pantry.id], method: 'text' })).rejects.toThrow(); expect(await db.query(`select 1 from o_resource_share where agency_id = $1`, [agencyId])).toHaveLength(0);
    const made = await act(cm, 'share_resources', { member_id: member.id, resource_ids: [pantry.id, shelter.id], method: 'print' }); const paper = await (await import('../../src/modules/resources/share.js')).sharePaper(cm, made.id); expect(paper.bytes.subarray(0, 4).toString()).toBe('%PDF');
    const { memberTimeline } = await import('../../src/modules/casework/timeline.js'); expect((await memberTimeline(cm, member.id)).entries.some((e) => e.object === 'resource_share')).toBe(true);
    const { createReferralOut } = await import('../../src/modules/clinical/referrals.js'); const { referral } = await createReferralOut(cm, { member_id: member.id, service: 'food_assistance', reason: 'Needs food', organization_name: 'ZZTEST Harbor Pantry', resource_id: pantry.id, route: 'phone' }); expect(referral).toMatchObject({ resource_id: pantry.id, need_id: need.food });
  });
  it('keeps the street and ZIP code of a confidential place apart, for who manages the directory only', async () => {
    const mine = await engine.getRecord(admin, 'resource', shelter.id); expect(mine).toMatchObject({ street: null, zip: null, latitude: null, city: 'Santa Maria', private_address: '77 Hidden Way, Santa Maria, CA 93454' });
    expect(JSON.stringify([await engine.getRecord(cm, 'resource', shelter.id), await act(cm, 'show_resource', { resource_id: shelter.id }), await act(cm, 'search_resources', { q: 'Quiet', zip: '93454' })])).not.toMatch(/Hidden Way|93454"?,"?lat|CA 93454/);
    await act(admin, 'save_resource', { resource_id: shelter.id, values: { hours_note: 'Call first' } }); expect((await engine.getRecord(admin, 'resource', shelter.id)).private_address).toContain('77 Hidden Way');
  });
  it('links needs to services and answers, one need for a service', async () => {
    const setup = await act(admin, 'get_need_setup'); expect(setup.fields.some((f: any) => f.key === 'service_detail')).toBe(true); const base = { need_id: need.legal, name: 'Legal help', services: ['legal_aid'], status: 'active', answers: [] };
    await expect(act(admin, 'save_need', { ...base, services: ['legal_aid', 'dental'], required_fields: [] })).rejects.toThrow(/Health care/); await expect(act(admin, 'save_need', { ...base, required_fields: ['sent_by'] })).rejects.toThrow(); await expect(act(cm, 'save_need', { ...base, required_fields: [] })).rejects.toThrow();
    await act(admin, 'save_need', { ...base, required_fields: ['service_detail'] }); const { createReferralOut } = await import('../../src/modules/clinical/referrals.js'); await expect(createReferralOut(cm, { member_id: member.id, service: 'legal_aid', reason: 'Needs advice', organization_name: 'ZZTEST Law', route: 'phone' })).rejects.toThrow(/Service details/i);
  });
  it('loads a spreadsheet: what is wrong stops a row, what is unsure is said, a second file updates', async () => {
    const load = async (text: string, set: Record<string, unknown> = {}) => { const { import_id: id } = await act(admin, 'start_import', { object: 'resource', text }); const v = await act(admin, 'get_import', { import_id: id }); const put = await act(admin, 'set_import_columns', { import_id: id, mapping: v.batch.mapping, ...set }); expect(put.problems).toEqual([]); await act(admin, 'check_import', { import_id: id }); await svc.drainImports(); return { id, rows: (await act(admin, 'list_import_rows', { import_id: id })).rows as any[] }; };
    await engine.createRecord(admin, 'organization', { name: 'ZZTEST Tides Center', phone: '(805) 555-0150' }); const head = 'Source ID,Program name,Needs,Services offered,Organization,Hours,Phone,New clients\n';
    const a = await load(`${head}77,ZZTEST Tides Meals,Food; Housing,Hot meals,ZZTEST Tides Center,Mon-Fri 9am-5pm,805-555-0151,Accepting new clients\n78,ZZTEST Boat Rides,Boats,Rides,,,805-555-0152,Not known\n79,ZZTEST Harbor Pantry,Food,Groceries,ZZTEST Tides Centre,by appointment,805-555-0199,Not known`);
    expect(a.rows.map((r) => r.state)).toEqual(['create', 'error', 'duplicate']); expect(a.rows[1].issues[0].message).toContain('“Boats” is not one of your need categories'); expect(a.rows[2].issues.map((x: any) => x.message).join(' ')).toMatch(/loaded without a link.*kept as a note/);
    await act(admin, 'decide_import_rows', { import_id: a.id, rows: [3], decision: 'skip' }); await act(admin, 'run_import', { import_id: a.id }); await svc.drainImports(); const [got] = await db.query<any>(`select * from o_resource where agency_id = $1 and source_key = '77'`, [agencyId]); expect(got.organization_id).toBeTruthy(); expect(got.loaded_at).toBeTruthy(); expect(got.verified_on).toBeNull(); expect(got.hours.days.fri).toEqual([['09:00', '17:00']]); expect(got.needs).toHaveLength(2);
    const b = await load('Source ID,Services offered\n77,Hot meals and soup', { mode: 'update', match_field: 'source_key' }); expect(b.rows.map((r) => r.state)).toEqual(['update']); await act(admin, 'run_import', { import_id: b.id }); await svc.drainImports(); expect((await engine.getRecord(admin, 'resource', got.id)).description).toBe('Hot meals and soup');
  });
});
