// Sites and access: a site out of use, payers and staff by site, the paper of a site or program, and what a custom role, the test of a rule and a notice may open. Everybody is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import { limitFor, placeFindings, type PlaceLimit } from '../../src/modules/billing/place-map.js';
import { setupAgency, url } from './people.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
describe('payers and staff of a place', () => {
  const all: PlaceLimit[] = [{ id: '1', site_id: 's1', county: null, payer_ids: ['p1'], user_ids: [] }, { id: '2', site_id: null, county: 'santa_barbara', payer_ids: [], user_ids: ['u1'] }];
  it('takes the site before its county, and the member’s county only without a site', () => {
    expect(limitFor(all, { id: 's1', county: 'santa_barbara' }, null)?.id).toBe('1'); expect(limitFor(all, { id: 's2', county: 'santa_barbara' }, 'ventura')?.id).toBe('2');
    expect(limitFor(all, null, 'santa_barbara')?.id).toBe('2'); expect(limitFor(all, { id: 's2', county: 'ventura' }, 'santa_barbara')).toBeNull();
  });
  it('names what does not fit, and an empty list means everybody', () => {
    const of = (l: PlaceLimit, payer_id: string | null, user_id: string | null) => placeFindings(l, 'Main', { payer_id, user_id, payer: 'Plan A', staff: 'Ana' });
    expect(of(all[0]!, 'p1', 'u9')).toEqual([]); expect(of(all[0]!, 'p2', 'u9')).toMatchObject([{ code: 'payer_not_at_place', level: 'hold' }]); expect(of(all[1]!, 'p2', 'u9')).toMatchObject([{ code: 'staff_not_at_place' }]); expect(of(all[0]!, null, null)).toEqual([]);
  });
});

describe.skipIf(!url)('sites and access', () => {
  let at: Awaited<ReturnType<typeof setupAgency>>; let scope: typeof import('../../src/db/scope.js'); let admin: Ctx; let cm: Ctx; let main: any; let old: any; let mine: any; let hers: any;
  const own = <T>(run: () => Promise<T>): Promise<T> => scope.runScope(scope.requestScope(null), async () => { scope.enterAgency(at.agency.id); return run(); });
  const make = (object: string, values: Record<string, unknown>) => at.engine.createRecord(admin, object, values, { system: true });
  /** The person as the server makes them for each request: with their roles and what the agency holds. */
  const again = async (who: Ctx): Promise<Ctx> => (await (await import('../../src/modules/reports/store.js')).ctxForUser(at.agency.id, who.user.id))!;
  beforeAll(async () => {
    at = await setupAgency('Sites Access'); scope = await import('../../src/db/scope.js'); await import('../../src/app.js'); admin = await at.person('Avery Quill', 'agency_admin'); cm = await at.person('Ana Ortiz', 'care_manager');
    main = await make('site', { name: 'ZZTEST Main', street: '1 Example Ave', city: 'Santa Maria', state: 'CA', zip: '93454', county: 'santa_barbara', phone: '8055550101' }); old = await make('site', { name: 'ZZTEST Old', county: 'santa_barbara' });
    mine = await make('member', { first_name: 'Zztest', last_name: 'Mine', date_of_birth: '1980-01-01', care_manager_id: cm.user.id, site_id: main.id }); hers = await make('member', { first_name: 'Zztest', last_name: 'Hers', date_of_birth: '1981-01-01' });
  }, 240_000);
  afterAll(async () => { await at?.db.pool.end().catch(() => undefined); });

  it('keeps one main site, and takes a site out of use for new records only', async () => {
    const site = (id: string) => at.engine.getRecord(admin, 'site', id); expect((await site(main.id)).is_primary).toBe(true); expect((await site(old.id)).is_primary).toBe(false);
    await at.engine.updateRecord(admin, 'site', old.id, { is_primary: true }); expect((await site(main.id)).is_primary).toBe(false); await expect(at.engine.updateRecord(admin, 'site', old.id, { status: 'inactive' })).rejects.toThrow('main site');
    await at.engine.updateRecord(admin, 'member', hers.id, { site_id: old.id }, { system: true }); await at.engine.updateRecord(admin, 'site', main.id, { is_primary: true }); await at.engine.updateRecord(admin, 'site', old.id, { status: 'inactive' });
    await expect(at.engine.updateRecord(cm, 'member', mine.id, { site_id: old.id })).rejects.toThrow('inactive'); expect((await at.engine.getRecord(admin, 'member', hers.id, { system: true })).site_id).toBe(old.id);
    await at.engine.updateRecord(admin, 'site', old.id, { status: 'active' }); await at.engine.updateRecord(cm, 'member', mine.id, { site_id: old.id }); await at.engine.updateRecord(cm, 'member', mine.id, { site_id: main.id });
  });

  it('holds a charge of a payer or a person that the site does not have, and lets it go when the list changes', async () => {
    const [a, b] = [await make('payer', { name: 'ZZTEST Plan A', type: 'commercial' }), await make('payer', { name: 'ZZTEST Plan B', type: 'commercial' })];
    const line = await make('service_line', { member_id: mine.id, service_date: '2026-12-01', service_code: 'H0004', units: 1, charge: 10, payer_id: b.id, site_id: main.id, rendering_user_id: cm.user.id, status: 'ready', [Symbol.for('supportsync.system_write')]: true });
    const codes = async () => { const [r] = await at.db.query<any>(`select check_results->'findings' as f from o_service_line where id = $1`, [line.id]); return ((r.f ?? []) as any[]).map((f) => f.code); };
    await expect(at.act(cm, 'save_place_limit', { site_id: main.id, payer_ids: [a.id], user_ids: [] })).rejects.toThrow();
    const saved = await at.act(admin, 'save_place_limit', { site_id: main.id, payer_ids: [a.id], user_ids: [admin.user.id] }); expect(saved.checked).toBeGreaterThan(0); expect(await codes()).toEqual(expect.arrayContaining(['payer_not_at_place', 'staff_not_at_place']));
    expect((await at.db.query<any>(`select status from o_service_line where id = $1`, [line.id]))[0].status).toBe('held'); await expect(at.act(admin, 'save_place_limit', { site_id: main.id, payer_ids: [b.id], user_ids: [] })).rejects.toThrow('already');
    await at.act(admin, 'save_place_limit', { limit_id: saved.id, site_id: main.id, payer_ids: [a.id, b.id], user_ids: [] }); expect((await codes()).filter((c) => c.endsWith('_at_place'))).toEqual([]);
    await at.act(admin, 'remove_place_limit', { limit_id: saved.id }); expect((await at.act(admin, 'list_place_limits', {})).limits).toEqual([]);
  });

  it('prints the letterhead of the program, then the site, then the agency, and never that of a restricted program', async () => {
    const { letterheadOf } = await import('../../src/modules/setup/brand.js'); const agency = (await again(admin)).agency; const about = { paper: 'letter' as const, memberId: mine.id };
    expect((await letterheadOf(agency, about)).name).toBe(agency.name); await at.act(admin, 'save_place_letterhead', { place: 'site', place_id: main.id, letterhead: { footer: 'ZZTEST site footer' } });
    expect(await letterheadOf(agency, about)).toMatchObject({ name: agency.name, line: '1 Example Ave, Santa Maria, CA 93454 · Phone (805) 555-0101', footer: 'ZZTEST site footer' });
    const open = await make('program', { name: 'ZZTEST Open', code: `O${Date.now() % 1e6}`, type: 'ecm', status: 'active' }); await at.act(admin, 'save_place_letterhead', { place: 'program', place_id: open.id, letterhead: { name: 'ZZTEST Program Paper' } });
    expect(await letterheadOf(agency, { ...about, programId: open.id })).toMatchObject({ name: 'ZZTEST Program Paper', footer: 'ZZTEST site footer' }); await at.db.query(`update o_program set record_tag = 'minor_consent' where id = $1`, [open.id]);
    expect((await letterheadOf(agency, { ...about, programId: open.id })).name).toBe(agency.name); await expect(at.act(admin, 'save_place_letterhead', { place: 'program', place_id: open.id, letterhead: { name: 'x' } })).rejects.toThrow('restricted program');
    await expect(at.act(admin, 'save_paper_addresses', { addresses: { letter: 'mailing' } })).rejects.toThrow('mailing address'); await at.act(admin, 'save_paper_addresses', { addresses: { letter: 'street' } }); expect((await letterheadOf((await again(admin)).agency, about)).line).not.toContain('1 Example Ave');
    const sample = await at.act(admin, 'preview_place_letterhead', { place: 'site', place_id: main.id, letterhead: { name: 'ZZTEST Try' } }); expect(Buffer.from(sample.pdf, 'base64').subarray(0, 4).toString()).toBe('%PDF');
    await expect(at.act(cm, 'get_place_letterhead', { place: 'site', place_id: main.id })).rejects.toThrow();
  });

  it('puts a custom role with every permission through each check of a standard role', async () => {
    const { allPermissionKeys } = await import('../../src/platform/permissions.js'); const [role] = await at.db.query<{ id: string }>(`insert into role (agency_id, key, name, permissions, record_access, system, created_at, updated_at) values ($1, 'zz_all', 'ZZTEST Everything', $2, 'own', false, now(), now()) returning id`, [at.agency.id, allPermissionKeys()]);
    at.agency.roles.zz_all = role!.id; const made = await at.person('Cleo Marsh', 'zz_all'); let who = await again(made); const opens = async (id: string, object = 'member') => own(() => at.engine.getRecord(who, object, id)).then(() => true, () => false);
    // Assignment: the role alone opens nobody.
    expect([await opens(mine.id), await opens(hers.id)]).toEqual([false, false]); expect((await own(() => at.engine.listRecords(who, 'member', {}))).records).toEqual([]);
    // Program: work on one case opens the member, not the case of another program.
    const [p, q] = [await make('program', { name: 'ZZTEST P', code: `P${Date.now() % 1e6}`, type: 'ecm', status: 'active' }), await make('program', { name: 'ZZTEST Q', code: `Q${Date.now() % 1e6}`, type: 'other', status: 'active' })];
    const his = await make('episode', { member_id: mine.id, program_id: p.id, stage: 'referral', care_manager_id: who.user.id }); const theirs = await make('episode', { member_id: mine.id, program_id: q.id, stage: 'referral', care_manager_id: cm.user.id });
    expect([await opens(mine.id), await opens(his.id, 'episode'), await opens(theirs.id, 'episode'), await opens(hers.id)]).toEqual([true, true, false, false]);
    // Tags: a restricted record of the same case stays closed.
    const note = await make('note', { member_id: mine.id, episode_id: his.id, type: 'care_coordination', author_id: who.user.id, service_date: '2026-12-01', narrative: 'Zztest' }); expect(await opens(note.id, 'note')).toBe(true);
    await scope.inAgency(at.agency.id, async () => (await import('../../src/modules/security/sensitive-records.js')).setTags(admin, 'note', note.id, ['minor_consent'])); expect(await opens(note.id, 'note')).toBe(false);
    // Holds: nothing under a legal hold is deleted.
    const order = await make('medication', { member_id: mine.id, name: 'ZZTEST', status: 'active' }); await make('legal_hold', { matter: 'ZZTEST matter', scope: 'member', ordered_by: 'ZZTEST Counsel', member_id: mine.id, reason: 'Fictional', placed_on: '2026-11-01' }); await expect(own(() => at.engine.deleteRecord(who, 'medication', order.id))).rejects.toThrow('legal hold');
    // What the agency holds: a module that is not in its package leaves the role.
    expect(who.can('claim.view')).toBe(true); const { MODULE_CATALOG } = await import('../../src/modules/platform-console/entitlements.js'); const modules = Object.fromEntries(MODULE_CATALOG.filter((m) => m.key !== 'billing').map((m) => [m.key, { on: true }]));
    await at.db.query(`update agency set settings = jsonb_set(coalesce(settings, '{}'), '{entitlements}', $2::jsonb) where id = $1`, [at.agency.id, JSON.stringify({ modules })]); who = await again(made); expect(who.can('claim.view')).toBe(false); await at.db.query(`update agency set settings = settings - 'entitlements' where id = $1`, [at.agency.id]);
    // Another agency, and going live: neither asks for a role.
    who = await again(made); const other = await setupAgency('Sites Other'); const stranger = await other.person('Dana Reed', 'agency_admin'); const far = await other.engine.createRecord(stranger, 'member', { first_name: 'Zztest', last_name: 'Far', date_of_birth: '1980-01-01' }, { system: true }); expect(await opens(far.id)).toBe(false);
    const { sendGate } = await import('../../src/modules/platform-console/send-gate.js'); expect((await sendGate(who.agency, { what: 'claims' })).go).toBe('simulate');
  });

  it('tests a rule with what the tester may read, and tells nobody about records their role does not open', async () => {
    const { testRule } = await import('../../src/modules/workflow/automation.js'); const task = await make('task', { subject: 'ZZTEST Call', member_id: hers.id, assignee_id: cm.user.id, owner_id: cm.user.id });
    const body = (userId: string) => ({ trigger: { type: 'record_created' }, conditions: { match: 'all', conditions: [{ field: 'member.last_name', op: 'eq', value: 'Hers' }] }, actions: [{ type: 'notify', title: 'Look', to: { type: 'users', userIds: [userId] } }] }) as any; const caseload = { ...(await again(cm)) }; caseload.role = { ...caseload.role, record_access: 'own', reach: undefined };
    await expect(own(() => testRule(caseload, 'member', { ...body(cm.user.id), conditions: undefined }, hers.id))).rejects.toThrow(); const closed = await own(() => testRule(caseload, 'task', body(cm.user.id), task.id)); expect(closed.conditionsMet).toBe(false); expect(closed.unseen).toContain('Member'); expect(JSON.stringify(closed)).not.toContain('"actual":"Hers"');
    const open = await own(() => testRule({ ...caseload, role: { ...caseload.role, record_access: 'all' } }, 'task', body(cm.user.id), task.id)); expect([open.conditionsMet, open.unseen]).toEqual([true, []]);
  });
});
