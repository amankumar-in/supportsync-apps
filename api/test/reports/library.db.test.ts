// Who sees what in a report: agency totals for people without the records, related records, outreach attempts that count, and the referral way to enrollment.
// Every person here is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { agencyToday } from '../../src/lib/agency-date.js';
import type { Ctx } from '../../src/lib/context.js';
import type { ReportDefinition, ReportResult } from '../../src/modules/reports/types.js';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('figures of the ready-made reports', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let run: typeof import('../../src/modules/reports/run.js'); let library: typeof import('../../src/modules/reports/library.js') & typeof import('../../src/modules/reports/library-parts.js');
  let service: typeof import('../../src/modules/reports/service.js'); let store: typeof import('../../src/modules/reports/store.js'); let admin: Ctx; let community: Ctx; let manager: Ctx; let privacy: Ctx; let ecm: any; let org: any; let small: any; const referrals: any[] = [];
  const make = async (object: string, data: Record<string, unknown>): Promise<any> => engine.createRecord(admin, object, data, { system: true, skipHooks: true, incomplete: true } as any);
  const def = (d: Partial<ReportDefinition> & { object: string }) => library.normalizeDefinition(d);
  const row = (r: ReportResult, label: string) => { const x = r.rows.find((y) => !y.total && y.labels[0] === label); if (!x) throw new Error(`No row ${label} in ${r.rows.map((y) => y.labels.join('/')).join(', ')}`); return x.cells.total!; };
  const total = (r: ReportResult) => r.rows.find((x) => x.total)!.cells.total!;
  const save = (name: string, d: Partial<ReportDefinition> & { object: string }, audience: 'internal' | 'totals' | 'outside', ctx = admin) => store.createReport(ctx, { name: `ZZTEST ${name}`, definition: def(d), visibility: 'shared', audience });

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); await (await import('../../src/db/migrate.js')).runMigrations(); await (await (await import('../../src/app.js')).buildApp()).close();
    engine = await import('../../src/platform/engine.js'); run = await import('../../src/modules/reports/run.js'); library = { ...(await import('../../src/modules/reports/library.js')), ...(await import('../../src/modules/reports/library-parts.js')) }; service = await import('../../src/modules/reports/service.js'); store = await import('../../src/modules/reports/store.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const slug = `zztest-audience-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Audience', slug, timezone: 'America/Los_Angeles' });
    const user = async (role: string, name: string) => (await store.ctxForUser(agency.id, await addUserToAgency({ agencyId: agency.id, roleId: agency.roles[role]!, name, email: `${name.split(' ')[0]!.toLowerCase()}@${slug}.test`, password: 'violet-Harbor-lamp-1!' })))!;
    admin = await user('agency_admin', 'Avery Admin'); community = await user('outreach_marketing', 'Cleo Community'); manager = await user('care_manager', 'Casey Manager'); privacy = await user('privacy_officer', 'Priya Privacy');
    ecm = await make('program', { name: 'ZZTEST ECM', type: 'ecm', status: 'active' }); org = await make('organization', { name: 'ZZTEST Clinic' }); small = await make('organization', { name: 'ZZTEST Shelter' });
    // Fourteen people from the clinic, twelve accepted, eleven of them enrolled 10 days after the referral; three from the shelter; one referral that was sent out.
    for (let i = 0; i < 18; i += 1) {
      const member = await make('member', { first_name: 'ZZTEST', last_name: `Reader${i}`, date_of_birth: '1980-01-01', status: 'active', county: 'santa_barbara' });
      const r = await make('referral', { direction: i === 17 ? 'out' : 'in', status: 'declined', program_id: ecm.id, received_at: `2026-0${i < 9 ? 3 : 4}-05T20:00:00Z`, origin: i < 14 ? 'provider' : 'community_partner', source_organization_id: i < 14 ? org.id : small.id, person_first_name: 'ZZTEST', person_last_name: `Reader${i}`, member_id: member.id });
      referrals.push(r); if (i < 12) await db.query(`update o_referral set status = 'converted' where id = $1`, [r.id]); // quietly, so that no case opens by itself
      if (i < 11) await make('episode', { member_id: member.id, program_id: ecm.id, stage: 'enrolled', referral_id: r.id, enrolled_on: `2026-0${i < 9 ? 3 : 4}-15` });
    }
  }, 180_000);
  afterAll(async () => { await db?.pool.end(); });

  const read = async (key: string, ctx = admin) => { const item = library.LIBRARY_REPORTS.find((r) => r.key === key)!; const r = await run.runReport(ctx, item.definition, { details: { page: 1, pageSize: 100 }, fiscalStart: 1 }); const total = r.rows.find((x) => x.total); const all = r.columns.find((c) => c.total) ?? r.columns[0]!; return { r, total: total?.cells[all.id]?.v ?? r.rows[0]?.cells[all.id]?.v, rows: r.rows.filter((x) => x.leaf && !x.total).map((x) => [x.labels.at(-1), ...(x.cells[all.id]?.v ?? [])]), names: r.details?.rows.map((d) => d.values) ?? [] }; };
  const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString();

  it('contacts per member count signed contacts only, and a member without one is on the list', async () => {
    const one = await make('member', { first_name: 'ZZTEST', last_name: 'Seen', status: 'active' }); const two = await make('member', { first_name: 'ZZTEST', last_name: 'Unseen', status: 'active' });
    const a = await make('episode', { member_id: one.id, program_id: ecm.id, stage: 'enrolled', care_manager_id: manager.user.id }); const b = await make('episode', { member_id: two.id, program_id: ecm.id, stage: 'enrolled', care_manager_id: manager.user.id }); const today = agencyToday(admin);
    for (const [e, m, more] of [[a, one, {}], [a, one, { contact_method: 'phone' }], [a, one, { status: 'draft' }], [a, one, { status: 'entered_in_error' }], [b, two, { type: 'administrative' }]] as any) await make('note', { member_id: m.id, episode_id: e.id, program_id: ecm.id, type: 'care_coordination', status: 'signed', contact_method: 'in_person', service_date: today, author_id: manager.user.id, ...more });
    const list = await read('service_intensity'); const at = list.r.details!.columns.findIndex((c) => c.field === 'contacts_this_month'); const of = (name: string) => list.names.find((v) => String(v[0]).includes(name))![at];
    expect(of('Seen')).toBe(2); expect(Number(of('Unseen') ?? 0)).toBe(0); const none = (await read('members_without_contact')).names.map((v) => String(v[0])).join(' '); expect(none).toContain('Unseen'); expect(none).not.toMatch(/ZZTEST Seen|Seen, ZZTEST/);
  });

  it('referral timing counts from the referral to the first attempt, the first contact and the enrollment', async () => {
    const m = await make('member', { first_name: 'ZZTEST', last_name: 'Timing', status: 'active' }); const r = await make('referral', { direction: 'in', status: 'declined', program_id: ecm.id, member_id: m.id, received_at: '2025-03-01T20:00:00Z', origin: 'provider', person_first_name: 'ZZTEST', person_last_name: 'Timing' });
    const e = await make('episode', { member_id: m.id, program_id: ecm.id, stage: 'enrolled', referral_id: r.id, enrolled_on: '2025-03-21' });
    for (const [on, outcome, method] of [['2025-03-02', 'no_answer', 'mass'], ['2025-03-04', 'no_answer', 'phone'], ['2025-03-09', 'reached', 'phone']]) await make('outreach_attempt', { member_id: m.id, episode_id: e.id, attempted_at: `${on}T20:00:00Z`, method, outcome });
    const { rows } = await read('referral_timing'); expect(rows.find((x) => x[0] === 'Mar 2025')).toEqual(['Mar 2025', 1, 3, 8, 20, 1]);
  });

  it('open referrals stand in the right age, and one without a status for 31 days is late', async () => {
    const payer = await make('payer', { name: 'ZZTEST Loop Plan' });
    for (const [n, status] of [[-5, 'new'], [-45, 'in_review'], [-75, 'waiting'], [-120, 'waiting']] as const) await make('referral', { direction: 'in', status, program_id: ecm.id, received_at: day(n), origin: 'provider', person_first_name: 'ZZTEST', person_last_name: `Old${-n}`, payer_id: payer.id, loop_status: 'pending', loop_status_date: n === -120 ? day(-3).slice(0, 10) : null });
    await make('referral', { direction: 'out', status: 'new', program_id: ecm.id, received_at: day(-120), person_first_name: 'ZZTEST', person_last_name: 'SentAway' });
    const ages = await read('open_referrals_by_age'); expect(ages.names.map((v) => v[1]).join(' ')).not.toContain('SentAway'); expect(ages.rows.find((x) => x[0] === 'Over 90 days')![1]).toBeGreaterThanOrEqual(1);
    const quiet = await read('referrals_without_update'); const at = quiet.r.details!.columns.findIndex((c) => c.field === 'calc:quiet'); const of = (name: string) => Number(quiet.names.find((v) => v[1] === name)![at]); expect(of('Old45')).toBeGreaterThan(31); expect(of('Old120')).toBeLessThanOrEqual(4);
  });

  it('the audit trail opens to people who may see it, and to nobody else', async () => {
    const m = await make('member', { first_name: 'ZZTEST', last_name: 'Opened', status: 'active' }); const { audit } = await import('../../src/platform/audit.js');
    for (const reason of [null, 'Called by the hospital']) await audit({ agencyId: admin.agency.id, userId: manager.user.id, userName: manager.user.name, action: reason ? 'emergency_access' : 'view', object: 'member', recordId: m.id, recordLabel: 'ZZTEST Opened', summary: 'Opened the record', reason: reason ?? undefined });
    await expect(read('record_access_by_user')).rejects.toThrow(/reason/); const { runAction } = await import('../../src/platform/actions.js'); await runAction(admin, 'open_audit_log', { reason: 'ZZTEST monthly check' });
    const seen = await read('record_access_by_user'); expect(seen.rows.find((x) => x[0] === 'Casey Manager')).toEqual(['Casey Manager', 1, 1]); expect((await read('emergency_access_uses')).names[0]!.join(' ')).toContain('Called by the hospital');
    await expect(read('record_access_by_user', manager)).rejects.toThrow(/does not allow you to see audit trail/); expect((await read('record_access_by_user', privacy)).rows.length).toBeGreaterThan(0);
    const { totalsProblem } = await import('../../src/modules/reports/audience.js'); const objects = await run.loadObjects(admin); expect(totalsProblem(library.LIBRARY_REPORTS.find((r) => r.key === 'exports_log')!.definition, objects)).toMatch(/agency total reports can’t include them/);
  });

  it('takes the period the reader chooses instead of the report’s own, and keeps filters that say what the report is about', async () => {
    const own = def({ object: 'referral', filters: [{ field: 'direction', op: 'ne', value: 'out' }, { field: 'received_at', op: 'relative', value: 'last_7_days' }], dashboardFields: { date: 'received_at' } });
    const n = async (d: ReportDefinition, date?: [string, string]) => Number(total(await run.runReport(admin, d, { dashboard: date ? { date } : null, details: false })).v[0]);
    const march = await n(own, ['2026-03-01', '2026-03-31']); expect(march).toBeGreaterThanOrEqual(9); expect(await n(own)).toBeLessThan(march); // as saved, the last seven days
    const late = def({ object: 'referral', filters: [{ field: 'received_at', op: 'relative', value: 'past' }], dashboardFields: { date: 'received_at' } });
    expect(await n(late, ['2099-01-01', '2099-12-31'])).toBe(0);
  });

  it('archives, marks as official, and puts a ready-made report back to how it came', async () => {
    const { runAction } = await import('../../src/platform/actions.js'); const act = (name: string, ctx: Ctx, input: Record<string, unknown>) => runAction(ctx, name, input) as Promise<any>;
    await library.installLibrary(admin.agency.id, null); const find = async () => (await store.listReports(admin)).find((r) => r.library_key === 'referrals_by_source') as any; const before = await find(); const id = before.id as string;
    await act('mark_report_official', admin, { kind: 'report', id, official: true }); expect((await find()).official_at).toBeTruthy();
    await store.updateReport(admin, id, { definition: def({ object: 'referral' }) }); expect((await find()).official_at).toBeNull(); // another number under the same name is not the official one
    await act('reset_library_report', admin, { id }); expect((await store.getReport(admin, id)).definition.rows).toEqual(library.libraryReport('referrals_by_source')!.definition.rows);
    await db.query(`insert into report_schedule (agency_id, name, target_kind, target_id, spec, timezone, owner_id) values ($1, 'ZZTEST weekly', 'report', $2, '{"frequency":"weekly","time":"07:00"}', 'America/Los_Angeles', $3)`, [admin.agency.id, id, admin.user.id]);
    expect((await act('archive_report', admin, { kind: 'report', id, archived: true })).paused).toBe(1); expect((await find()).archived_at).toBeTruthy(); await act('archive_report', admin, { kind: 'report', id, archived: false }); expect((await find()).archived_at).toBeNull();
    await expect(act('archive_report', manager, { kind: 'report', id, archived: true })).rejects.toThrow(/role does not allow/); const home = (await store.homeDashboard(manager))!; expect(home.default_roles.length).toBeGreaterThan(0);
    await expect(act('archive_report', admin, { kind: 'dashboard', id: home.id, archived: true })).rejects.toThrow(/home page of a role/); expect((await store.homeDashboard(manager))!.id).toBe(home.id);
  });
});
