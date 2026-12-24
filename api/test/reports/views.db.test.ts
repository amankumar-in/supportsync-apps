// Views of a report: ready-made reports that became views keep their address, favorites, dashboards and schedules; saved views count like their report.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import type { ReportFilter } from '../../src/modules/reports/types.js';

const url = process.env.TEST_REPORTS_DATABASE_URL ?? process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('views of a report (needs TEST_REPORTS_DATABASE_URL)', () => {
  let db: typeof import('../../src/db/client.js'); let store: typeof import('../../src/modules/reports/store.js'); let library: typeof import('../../src/modules/reports/library.js'); let views: typeof import('../../src/modules/reports/views.js');
  let lists: typeof import('../../src/modules/reports/library-views.js'); let service: typeof import('../../src/modules/reports/service.js'); let admin: Ctx; let manager: Ctx; let agency = '';
  const idOf = async (key: string) => (await db.query<{ id: string }>(`select id from report where agency_id = $1 and library_key = $2 order by deleted_at nulls first limit 1`, [agency, key]))[0]!.id;
  const row = async (id: string) => (await db.query<any>(`select * from report where id = $1`, [id]))[0];

  beforeAll(async () => {
    process.env.DATABASE_URL = url;
    await import('../../src/objects/index.js'); const app = await (await import('../../src/app.js')).buildApp(); await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables(); await app.ready();
    db = await import('../../src/db/client.js'); store = await import('../../src/modules/reports/store.js'); library = await import('../../src/modules/reports/library.js'); views = await import('../../src/modules/reports/views.js'); lists = await import('../../src/modules/reports/library-views.js'); service = await import('../../src/modules/reports/service.js');
    const { createAgency } = await import('../../src/lib/agencies.js'); const slug = `zzviews${Date.now().toString(36)}`; const made = await createAgency({ name: 'ZZTEST Views', slug, timezone: 'America/Los_Angeles' }); agency = made.id;
    const person = async (key: string) => {
      const id = `zz-${key}-${slug}`; await db.queryAs('test', `insert into \"user\" (id, name, email, email_verified, created_at, updated_at) values ($1, $2, $3, true, now(), now())`, [id, `ZZTEST ${key}`, `${id}@example.test`]);
      await db.query(`insert into membership (agency_id, user_id, role_id, status, created_at, updated_at) select $1, $2, id, 'active', now(), now() from role where agency_id = $1 and key = $3`, [agency, id, key]); return (await store.ctxForUser(agency, id))!;
    };
    admin = await person('agency_admin'); manager = await person('care_manager'); await library.installLibrary(agency, null);
  }, 120_000);
  afterAll(async () => { await db.query(`delete from agency where id = $1`, [agency]); await db.pool.end(); });

  it('names every view once, on a report that is there', () => {
    const keys = new Set(library.LIBRARY_REPORTS.map((r) => r.key)); const all = lists.FAMILIES.flatMap((f) => [f.of, ...f.views.map(([k]) => k)]);
    expect(new Set(all).size).toBe(all.length); expect(all.filter((k) => !keys.has(k))).toEqual([]); expect(lists.RETIRED.filter((k) => keys.has(k))).toEqual([]);
    for (const f of lists.FAMILIES) { const labels = [f.first, ...f.views.map(([, l]) => l)]; expect(new Set(labels).size).toBe(labels.length); }
  });

  it('lists the report once and offers its old companions as views, under their old names', async () => {
    const rows = await store.listReports(admin); const listed = rows.filter((r) => r.kind === 'report' && !r.view_of); expect(listed.length).toBe(library.LIBRARY_REPORTS.filter((r) => !r.viewOf).length);
    const lead = rows.find((r) => r.library_key === 'service_intensity')!; const view = rows.find((r) => r.library_key === 'members_without_contact')!; expect(view).toMatchObject({ name: 'Members without a contact this month', view_of: lead.id, view_name: 'Without a contact' });
    const offered = await views.viewsOf(admin, await store.getReport(admin, String(view.id))); expect(offered.map((v) => v.label)).toEqual(['All enrolled members', 'Without a contact']); expect(offered.map((v) => v.id)).toEqual([lead.id, view.id]);
    // A person who does the daily work finds it on the start page of their role.
    const mine = (await store.listReports(manager)).filter((r) => r.usual !== null).map((r) => r.library_key); expect(mine).toEqual(expect.arrayContaining(['members_without_contact', 'plan_forms_waiting'])); expect(new Set(mine).size).toBe(mine.length);
  });

  it('brings an agency of an earlier edition over with everything people set up', async () => {
    const old = await idOf('members_without_contact'); const lead = await idOf('service_intensity'); const demographics = await idOf('members_by_age_band'); const changed = await idOf('closure_reasons');
    // As it was: single reports under their old names, three packs, and the two reports nobody acts on.
    await db.query(`update report set view_of = null, view_name = null, view_pos = 0 where agency_id = $1`, [agency]); await db.query(`update report set name = 'Members by age band' where id = $1`, [demographics]);
    await store.updateReport(admin, changed, { name: 'ZZTEST Why we closed' });
    const plain = async (key: string, kind: string, name: string, definition: unknown) => (await db.query<{ id: string }>(`insert into report (agency_id, kind, name, definition, visibility, library_key) values ($1,$2,$3,$4,'shared',$5) returning id`, [agency, kind, name, JSON.stringify(definition), key]))[0]!.id;
    const quarter = await plain('pack_quarterly', 'pack', 'Quarterly agency summary', { object: 'pack', period: 'last_quarter', items: [] }); const year = await plain('pack_annual', 'pack', 'Annual agency summary', { object: 'pack', period: 'last_year', items: [] });
    await db.query(`insert into report_version (agency_id, report_id, version, name, definition, saved_by_name) values ($1,$2,2,'Annual agency summary','{}','ZZTEST Person')`, [agency, year]);
    const task = library.libraryReport('tasks_overdue')!.definition; const unused = await plain('task_activity_counts', 'report', 'Activity counts', task); const used = await plain('blood_pressure', 'report', 'Blood pressure readings', task);
    for (const id of [old, quarter, used]) await store.setFavorite(manager, 'report', id, true);
    const plan = async (target: string) => (await db.query<{ id: string }>(`insert into report_schedule (agency_id, name, target_kind, target_id, spec, timezone, owner_id) values ($1,'ZZTEST','report',$2,'{"frequency":"daily","time":"08:00"}','America/Los_Angeles',$3) returning id`, [agency, target, admin.user.id]))[0]!.id; const onView = await plan(old); const onPack = await plan(quarter);
    const before = await db.query<{ definition: unknown }>(`select definition from dashboard where agency_id = $1 and library_key = 'home_executive'`, [agency]);

    await store.saveSettings(agency, { libraryVersion: 9 }); await library.installLibrary(agency, null);

    expect(await row(old)).toMatchObject({ view_of: lead, view_name: 'Without a contact', deleted_at: null }); expect(await row(demographics)).toMatchObject({ name: 'Members by demographics', view_name: 'By age', view_of: null });
    expect(await row(changed)).toMatchObject({ name: 'ZZTEST Why we closed', view_of: await idOf('outcomes_by_program'), view_name: null });
    expect((await row(unused)).archived_at).not.toBeNull(); expect((await row(used)).archived_at).toBeNull();
    const pack = await idOf('pack_monthly'); expect(await row(quarter)).toMatchObject({ moved_to: pack }); expect((await store.getReport(admin, quarter)).id).toBe(pack); expect((await row(year)).deleted_at).toBeNull();
    const [a, b] = await Promise.all([onView, onPack].map(async (id) => (await db.query<any>(`select target_id, filters from report_schedule where id = $1`, [id]))[0])); expect(a.target_id).toBe(old); expect(b).toEqual({ target_id: pack, filters: { date: 'last_quarter' } });
    const favorites = ((await store.listReports(manager)) as Array<{ id: string; favorite?: boolean }>).filter((r) => r.favorite).map((r) => r.id); expect(favorites).toEqual(expect.arrayContaining([old, pack]));
    expect((await db.query(`select definition from dashboard where agency_id = $1 and library_key = 'home_executive'`, [agency]))[0]).toEqual(before[0]);
    // Running it again changes nothing.
    await store.saveSettings(agency, { libraryVersion: 9 }); await library.installLibrary(agency, null); expect((await row(demographics)).version).toBe(2); expect(await row(old)).toMatchObject({ view_of: lead });
  });

  it('adds the four yearly reports to the summary only when the period is a year or longer', async () => {
    expect(service.isYear(['2026-01-01', '2026-12-31'])).toBe(true); expect(service.isYear(['2024-01-01', '2024-12-31'])).toBe(true); expect(service.isYear(['2026-10-01', '2026-12-31'])).toBe(false); expect(service.isYear(null)).toBe(true);
    const pack = await store.getReport(admin, await idOf('pack_monthly')); expect(pack.definition.items).toHaveLength(12); expect(pack.definition.yearItems).toHaveLength(4);
  });

  it('keeps the choices of the filter bar as a view that counts the same as its report', async () => {
    const source = await store.createReport(admin, { name: 'ZZTEST Closed', visibility: 'shared', definition: library.libraryReport('closure_reasons')!.definition });
    // Somebody who may not build reports still keeps a view, for themselves only.
    expect(manager.can('reports.build')).toBe(false);
    const mine = await views.saveView(manager, source.id, { name: 'Last month', filters: { date: 'last_month', careManager: ['me'] }, shared: false }); expect(mine).toMatchObject({ view_of: source.id, preset: { date: 'last_month', careManager: ['me'] }, visibility: 'private' });
    await expect(views.saveView(manager, source.id, { name: 'For all', filters: {}, shared: true })).rejects.toThrow('for yourself'); await expect(views.saveView(manager, source.id, { name: 'last MONTH', filters: {}, shared: false })).rejects.toThrow('A view with this name already exists');
    expect((await views.viewsOf(admin, source)).map((v) => v.label)).toEqual([]); expect((await views.viewsOf(manager, mine)).map((v) => v.label)).toEqual(['Standard', 'Last month']);
    await expect(store.getReport(admin, mine.id)).rejects.toThrow(/not found/);
    // The report changes, and the view with it. Its own definition cannot be changed.
    const more: ReportFilter = { field: 'closure_reason', op: 'is_not_empty' }; const next = { ...source.definition, filters: [...source.definition.filters, more] }; await store.updateReport(admin, source.id, { definition: next }); expect((await store.getReport(manager, mine.id)).definition.filters).toContainEqual(more);
    await expect(store.updateReport(manager, mine.id, { definition: next })).rejects.toThrow('counts the same as its report');
    // Without other filters it runs with its own.
    const { createRecord } = await import('../../src/platform/engine.js'); const { agencyToday } = await import('../../src/lib/agency-date.js'); const make = (object: string, data: Record<string, unknown>) => createRecord(admin, object, data, { system: true, skipHooks: true, incomplete: true } as any); const month = agencyToday(admin).slice(0, 7);
    const [y, m] = month.split('-').map(Number) as [number, number]; const day = (back: number) => new Date(Date.UTC(y, m - 1 - back, 10)).toISOString().slice(0, 10); const program = await make('program', { name: 'ZZTEST ECM', type: 'ecm', status: 'active' }); const member = await make('member', { first_name: 'ZZTEST', last_name: 'Closed', status: 'active' });
    for (const [back, who] of [[1, manager], [1, manager], [1, admin], [3, manager]] as const) await make('episode', { member_id: member.id, program_id: program.id, stage: 'closed', closure_reason: 'goals_met', closed_on: day(back), care_manager_id: who.user.id });
    const total = async (dashboard?: Record<string, unknown>) => (await service.runSaved(admin, { ...(await store.getReport(manager, mine.id)), preset: { date: 'last_month', careManager: [manager.user.id] } }, { details: false, ...(dashboard ? { dashboard } : {}) })).recordCount;
    expect(await total()).toBe(2); expect(await total({})).toBe(4); expect(await total({ date: 'last_month' })).toBe(3);
    expect(store.fullName(await store.getReport(manager, mine.id))).toBe('ZZTEST Closed: Last month');
    const again = await views.saveView(manager, mine.id, { name: 'This year', filters: { date: 'this_year' }, shared: false, viewId: mine.id }); expect(again).toMatchObject({ id: mine.id, name: 'This year', preset: { date: 'this_year' } });
    await store.deleteReport(admin, source.id); await expect(store.getReport(manager, mine.id)).rejects.toThrow(/not found/);
  });

  it('does not let a view open what its report would not', async () => {
    const totals = await store.getReport(admin, await idOf('referrals_by_organization')); await expect(views.saveView(admin, totals.id, { name: 'ZZTEST', filters: {}, shared: false })).rejects.toThrow('totals only');
    const hidden = await store.createReport(admin, { name: 'ZZTEST Private', definition: library.libraryReport('closure_reasons')!.definition }); await expect(views.saveView(manager, hidden.id, { name: 'x', filters: {}, shared: false })).rejects.toThrow(/not found/);
  });
});
