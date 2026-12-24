// The report page and the dashboards: filters for the reader, search, records side by side, files, folders, versions, one reader for all, long reports, pictures.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import type { DashboardDefinition, ReportDefinition, WidgetSpec } from '../../src/modules/reports/types.js';

const url = process.env.TEST_REPORTS_DATABASE_URL ?? process.env.TEST_DATABASE_URL;

describe.skipIf(!url)('report page and dashboards (needs a test database)', () => {
  let db: typeof import('../../src/db/client.js'); let store: typeof import('../../src/modules/reports/store.js'); let service: typeof import('../../src/modules/reports/service.js'); let widgets: typeof import('../../src/modules/reports/widgets.js');
  let folders: typeof import('../../src/modules/reports/folders.js'); let boards: typeof import('../../src/modules/reports/boards.js'); let normal: (d: Partial<ReportDefinition> & { object: string }) => ReportDefinition; let make: typeof import('../../src/platform/engine.js').createRecord;
  let act: (ctx: Ctx, name: string, input: Record<string, unknown>) => Promise<any>; let agency = ''; let slug = ''; let admin: Ctx; let manager: Ctx; let supervisor: Ctx;
  const total = (r: { rows: Array<{ total?: boolean; cells: Record<string, { v: Array<number | string | null> }> }> }) => r.rows.find((x) => x.total)?.cells.total?.v[0] ?? null;
  const saved = (name: string, definition: Partial<ReportDefinition> & { object: string }, extra: Record<string, unknown> = {}) => store.createReport(admin, { name, definition: normal(definition), visibility: 'shared', ...extra });
  const figure: WidgetSpec = { id: 'w1', kind: 'metric', x: 0, y: 0, w: 4, h: 2 } as WidgetSpec;

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, DISABLE_JOBS: 'true', UPLOAD_DIR: '/tmp/zztest-report-page' });
    await import('../../src/objects/index.js'); const app = await (await import('../../src/app.js')).buildApp(); await (await import('../../src/db/migrate.js')).runMigrations(); await (await import('../../src/platform/ddl.js')).syncObjectTables(); await app.ready();
    db = await import('../../src/db/client.js'); store = await import('../../src/modules/reports/store.js'); service = await import('../../src/modules/reports/service.js'); widgets = await import('../../src/modules/reports/widgets.js'); folders = await import('../../src/modules/reports/folders.js'); boards = await import('../../src/modules/reports/boards.js');
    normal = (await import('../../src/modules/reports/library-parts.js')).normalizeDefinition as typeof normal; make = (await import('../../src/platform/engine.js')).createRecord; const { runAction } = await import('../../src/platform/actions.js'); act = (ctx, name, input) => runAction(ctx, name, input) as Promise<any>;
    slug = `zzpage${Date.now().toString(36)}`; agency = (await (await import('../../src/lib/agencies.js')).createAgency({ name: 'ZZTEST Page', slug, timezone: 'America/Los_Angeles' })).id;
    const person = async (key: string) => {
      const id = `zz-${key}-${slug}`; await db.queryAs('test', `insert into \"user\" (id, name, email, email_verified, created_at, updated_at) values ($1, $2, $3, true, now(), now())`, [id, `ZZTEST ${key}`, `${id}@example.test`]);
      await db.query(`insert into membership (agency_id, user_id, role_id, status, created_at, updated_at) select $1, $2, id, 'active', now(), now() from role where agency_id = $1 and key = $3`, [agency, id, key]); return (await store.ctxForUser(agency, id))!;
    };
    admin = await person('agency_admin'); manager = await person('care_manager'); supervisor = await person('supervisor');
    for (const [first, last, county, ssn] of [['Zoé', 'Zztestone', 'Santa Barbara', '212112222'], ['Ana', 'Zztesttwo', 'Santa Barbara', '212113333'], ['Lee', 'Zztestthree', 'San Luis Obispo', '212114444']]) await make(admin, 'member', { first_name: first, last_name: last, county, ssn, date_of_birth: '1980-02-03' });
  }, 180_000);
  afterAll(async () => { await db.query(`delete from agency where id = $1`, [agency]); await db.pool.end(); });

  it('answers only the filters a report offers its reader', async () => {
    const r = await saved('ZZTEST Members by county', { object: 'member', rows: [{ field: 'county' }], measures: [{ id: 'count', label: 'Members', fn: 'count' }], prompts: [{ field: 'county', op: 'in', value: ['santa_barbara'] }] });
    expect(total(await service.runSaved(admin, r))).toBe(2);
    expect(total(await service.runSaved(admin, r, { dashboard: { asks: [{ field: 'county', op: 'in', value: ['san_luis_obispo'] }] } }))).toBe(1);
    expect(total(await service.runSaved(admin, r, { dashboard: { asks: [{ field: 'county', op: 'in', value: [] }] } }))).toBe(3);
    await expect(service.runSaved(admin, r, { dashboard: { asks: [{ field: 'last_name', op: 'eq', value: 'Zztestone' }] } })).rejects.toThrow(/does not ask/);
  });

  it('finds words in what is shown, and never in a column that is closed to the reader', async () => {
    const r = await saved('ZZTEST Member numbers', { object: 'member', columns: [{ field: 'first_name' }, { field: 'last_name' }, { field: 'ssn' }] }); const closed: Ctx = { ...admin, can: (p: string) => p !== 'phi.sensitive' && admin.can(p) };
    const rows = async (ctx: Ctx, search: string) => (await service.runSaved(ctx, r, { search, details: {} })).details!.rows.length;
    expect(await rows(admin, 'testthree')).toBe(1); expect(await rows(admin, '212-11-3333')).toBe(1); expect(await rows(closed, 'testthree')).toBe(1); expect(await rows(closed, '212113333')).toBe(0);
  });

  it('puts two kinds of records side by side, and leaves out, by name, what the reader may not open', async () => {
    const r = await saved('ZZTEST Members and organizations', { object: 'member', rows: [{ field: 'created_at', grain: 'year' }], measures: [{ id: 'count', label: 'Members', fn: 'count' }], blocks: [{ id: 'orgs', label: 'Organizations', object: 'organization', row: { field: 'created_at', grain: 'year' }, measures: [{ id: 'count', label: 'Organizations', fn: 'count' }] }] });
    await make(admin, 'organization', { name: 'ZZTEST Clinic' }); const both = await service.runSaved(admin, r); expect(both.measures.map((m) => m.label)).toEqual(['Members', 'Organizations']); expect(both.rows.find((x) => x.total)!.cells.total!.v).toEqual([3, 1]);
    const one = await service.runSaved({ ...admin, can: (p: string) => p !== 'organization.view' && admin.can(p) } as Ctx, r); expect(one.measures.map((m) => m.label)).toEqual(['Members']); expect(one.warnings.join()).toContain('“Organizations” is left out');
  });

  it('writes a file in the chosen encoding and only for who may export', async () => {
    const r = await saved('ZZTEST First names', { object: 'member', columns: [{ field: 'first_name' }] }); const file = async (encoding: 'utf-8' | 'utf-16' | 'windows-1252') => (await service.exportReport(admin, r, 'csv', { encoding })).buffer;
    expect((await file('utf-8')).toString('utf8')).toContain('Zoé'); expect(new TextDecoder('utf-16le').decode(await file('utf-16'))).toContain('Zoé'); expect(new TextDecoder('windows-1252').decode(await file('windows-1252'))).toContain('Zoé');
    await expect(service.exportReport({ ...admin, can: (p: string) => p !== 'data.export' && admin.can(p) } as Ctx, r, 'csv')).rejects.toThrow(/cannot export/);
    await act(admin, 'record_table_export', { table: 'ZZTEST table', rows: 7 }); expect((await db.query<any>(`select summary from audit_log where agency_id = $1 and action = 'export' and summary like '%ZZTEST table%'`, [agency])).length).toBe(1);
  });

  it('keeps a limited folder, and every report in it, from everybody who was not let in', async () => {
    const folder = (await folders.saveFolder(admin, null, { name: 'ZZTEST Contracts' })) as { id: string }; const r = await saved('ZZTEST In the folder', { object: 'member' }, { folderId: folder.id });
    expect((await store.getReport(manager, r.id)).id).toBe(r.id);
    await act(admin, 'set_report_folder_access', { id: folder.id, open: false, roles: [{ id: 'supervisor', level: 'view' }], teams: [], users: [] });
    await expect(store.getReport(manager, r.id)).rejects.toThrow(); expect((await store.getReport(supervisor, r.id)).id).toBe(r.id); await expect(store.updateReport(supervisor, r.id, { name: 'ZZTEST Changed' })).rejects.toThrow();
    const names = async (ctx: Ctx) => JSON.stringify(await folders.listFolders(ctx)); expect(await names(manager)).not.toContain('ZZTEST Contracts'); expect(await names(supervisor)).toContain('ZZTEST Contracts');
    expect(JSON.stringify(await store.listReports(manager))).not.toContain('ZZTEST In the folder');
    // A folder inside it is no way around.
    const inner = (await folders.saveFolder(admin, null, { name: 'ZZTEST Inner', parentId: folder.id })) as { id: string }; expect(await names(manager)).not.toContain('ZZTEST Inner'); expect(inner.id).toBeTruthy();
  });

  it('goes back to an earlier dashboard, and to the ready-made one', async () => {
    const definition = (text: string): DashboardDefinition => ({ widgets: [{ ...figure, kind: 'text', text }] }); const b = await store.createDashboard(admin, { name: 'ZZTEST Board', definition: definition('First'), visibility: 'shared' });
    await store.updateDashboard(admin, b.id, { definition: definition('Second') }); const { versions } = await act(admin, 'list_dashboard_versions', { id: b.id }); expect(versions.length).toBeGreaterThanOrEqual(1);
    await act(admin, 'restore_dashboard_version', { id: b.id, version: Math.min(...versions.map((v: { version: number }) => v.version)) }); expect((await store.getDashboard(admin, b.id)).definition.widgets[0]!.text).toBe('First');
    await expect(act(manager, 'list_dashboard_versions', { id: b.id })).rejects.toThrow();
    await (await import('../../src/modules/reports/library.js')).installLibrary(agency, null); const [ready] = await db.query<{ id: string }>(`select id from dashboard where agency_id = $1 and library_key = 'revenue'`, [agency]); const before = (await store.getDashboard(admin, ready!.id)).definition.widgets.length; expect(before).toBeGreaterThan(1);
    await store.updateDashboard(admin, ready!.id, { definition: definition('Ours') }); await act(admin, 'reset_library_dashboard', { id: ready!.id }); expect((await store.getDashboard(admin, ready!.id)).definition.widgets.length).toBe(before);
  });

  it('shows everybody one person’s totals without small numbers, and refuses what would show records', async () => {
    const totals = await saved('ZZTEST Totals', { object: 'member', measures: [{ id: 'count', label: 'Members', fn: 'count' }] }); const list = await saved('ZZTEST List', { object: 'member', columns: [{ field: 'last_name' }] });
    const b = await store.createDashboard(admin, { name: 'ZZTEST One reader', definition: { widgets: [{ ...figure, reportId: totals.id }] }, visibility: 'shared' }); await act(admin, 'set_dashboard_reader', { id: b.id, user_id: admin.user.id });
    const board = await store.getDashboard(manager, b.id); const shown = await widgets.runWidget(manager, board.definition.widgets[0]!, {}, board); expect(JSON.stringify(shown.result.rows)).not.toContain('"v":[3]'); expect(shown.result.details ?? null).toBeNull();
    const named = await store.createDashboard(admin, { name: 'ZZTEST Names', definition: { widgets: [{ ...figure, kind: 'report', reportId: list.id }] }, visibility: 'shared' }); await expect(act(admin, 'set_dashboard_reader', { id: named.id, user_id: admin.user.id })).rejects.toThrow();
  });

  it('offers a board only to people who may read at least one of its reports', async () => {
    const board = async (name: string, objects: string[]) => db.query(`insert into dashboard (agency_id, name, visibility, definition) values ($1, $2, 'shared', $3)`, [agency, name, JSON.stringify({ widgets: objects.map((object, n) => ({ id: `w${n}`, kind: 'report', x: 0, y: n, w: 6, h: 4, definition: { object } })) })]);
    await board('ZZTEST Money', ['claim', 'remittance']); await board('ZZTEST Mixed', ['claim', 'member']); await board('ZZTEST Empty', []); const names = async (ctx: Ctx) => (await store.listDashboards(ctx) as Array<{ name?: unknown }>).map((d) => d.name).filter((x) => String(x).startsWith('ZZTEST'));
    expect(manager.can('claim.view')).toBe(false); expect(await names(admin)).toEqual(expect.arrayContaining(['ZZTEST Money', 'ZZTEST Mixed', 'ZZTEST Empty'])); expect(await names(manager)).not.toContain('ZZTEST Money'); expect(await names(manager)).toEqual(expect.arrayContaining(['ZZTEST Mixed', 'ZZTEST Empty']));
  });

  it('keeps a figure for its reader only, and counts again after a save', async () => {
    const r = await saved('ZZTEST Kept', { object: 'member', measures: [{ id: 'count', label: 'Members', fn: 'count' }] }); const w: WidgetSpec = { ...figure, reportId: r.id }; const count = async (ctx: Ctx) => total((await widgets.runWidget(ctx, w)).result);
    expect(await count(admin)).toBe(3); expect(await count(manager)).toBe(0); await make(admin, 'member', { first_name: 'Ida', last_name: 'Zztestfour', date_of_birth: '1970-01-01' }); await expect.poll(() => count(admin)).toBe(4);
  });

  it('makes a long report in the background for the person who asked, and nobody else opens the file', async () => {
    const r = await saved('ZZTEST Long', { object: 'member', columns: [{ field: 'last_name' }] }); const { run_id } = await act(admin, 'run_report_in_background', { id: r.id, format: 'csv' });
    await expect.poll(async () => (await db.query<{ status: string }>(`select status from report_run where id = $1`, [run_id]))[0]!.status, { timeout: 20_000 }).toBe('sent');
    const copies = await db.query<{ user_id: string }>(`select user_id from report_run_copy where run_id = $1`, [run_id]); expect(copies.map((c) => c.user_id)).toEqual([admin.user.id]);
  });

  it('keeps a picture as a clean WebP file of this agency, and refuses anything else', async () => {
    const sharp = (await import('sharp')).default; const png = await sharp({ create: { width: 40, height: 20, channels: 3, background: '#336699' } }).withExif({ IFD0: { Copyright: 'ZZTEST' } }).png().toBuffer();
    const { id } = await boards.keepImage(admin, png); const kept = (await boards.imageFile(manager, id))!; const info = await sharp(kept).metadata(); expect(info.format).toBe('webp'); expect(info.exif).toBeUndefined();
    await expect(boards.keepImage(admin, Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).rejects.toThrow(/PNG/);
    expect(await boards.imageFile({ ...manager, agency: { ...manager.agency, id: '00000000-0000-4000-8000-000000000000' } } as Ctx, id)).toBeNull();
  });
});
