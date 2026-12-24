// Report maths against a real database: grouping, matrix totals, measures, linked record types,
// fiscal periods, record access, suppression, exports, approvals and scheduled delivery.
// Runs only when a throwaway database is named:
//   createdb supportsync_test_reports
//   TEST_REPORTS_DATABASE_URL=postgres://localhost:5432/supportsync_test_reports npm test
// Every person and record here is fictional.
import { mkdtempSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import ExcelJS from 'exceljs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import type { RecordRow } from '../../src/platform/types.js';
import { bucketStart } from '../../src/modules/reports/period.js';
import type { GridRow, ReportDefinition, ReportResult } from '../../src/modules/reports/types.js';

const url = process.env.TEST_REPORTS_DATABASE_URL;

describe.skipIf(!url)('reports with a database', () => {
  let db: typeof import('../../src/db/client.js');
  let engine: typeof import('../../src/platform/engine.js');
  let run: typeof import('../../src/modules/reports/run.js');
  let library: typeof import('../../src/modules/reports/library.js') & typeof import('../../src/modules/reports/library-parts.js');
  let store: typeof import('../../src/modules/reports/store.js');
  let service: typeof import('../../src/modules/reports/service.js') & typeof import('../../src/modules/reports/deliver.js');
  let admin: Ctx;
  let cmA: Ctx;
  let cmB: Ctx;
  let teamId: string;
  let program: RecordRow;
  const members: RecordRow[] = [];
  const episodes: RecordRow[] = [];

  const def = (partial: Partial<ReportDefinition> & { object: string }) => library.normalizeDefinition(partial);
  const report = (partial: Partial<ReportDefinition> & { object: string }, options: Parameters<typeof run.runReport>[2] = {}, ctx: Ctx = admin) => run.runReport(ctx, def(partial), { details: false, ...options });
  const rowOf = (result: ReportResult, ...labels: string[]): GridRow => {
    const row = result.rows.find((r) => !r.total && r.labels.length === labels.length && r.labels.every((l, i) => l === labels[i]));
    if (!row) throw new Error(`No row ${labels.join(' / ')} in [${result.rows.map((r) => r.labels.join('/')).join(', ')}]`);
    return row;
  };
  const total = (result: ReportResult) => result.rows.find((r) => r.total)!;
  const col = (result: ReportResult, ...labels: string[]) => {
    const column = result.columns.find((c) => c.labels.length === labels.length && c.labels.every((l, i) => l === labels[i]));
    if (!column) throw new Error(`No column ${labels.join(' / ')} in [${result.columns.map((c) => c.labels.join('/')).join(', ')}]`);
    return column.id;
  };
  const value = (row: GridRow, column = 'total', measure = 0) => row.cells[column]?.v[measure] ?? null;

  function ctxFor(base: Ctx, user: { id: string; name: string }, role: Partial<Ctx['role']>, options: { team?: string | null; deny?: string[] } = {}): Ctx {
    const deny = new Set(options.deny ?? []);
    return { ...base, user: { id: user.id, name: user.name, email: `${user.id}@zztest.test` }, role: { ...base.role, ...role }, membership: { ...base.membership, team_id: options.team ?? null }, can: (permission) => !deny.has(permission) };
  }

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true', UPLOAD_DIR: mkdtempSync(path.join(tmpdir(), 'zztest-reports-')) });
    // The reports read views over tables of other areas, so the whole server is loaded.
    await import('../../src/app.js');
    db = await import('../../src/db/client.js');
    engine = await import('../../src/platform/engine.js');
    store = await import('../../src/modules/reports/store.js');
    run = await import('../../src/modules/reports/run.js');
    library = { ...(await import('../../src/modules/reports/library.js')), ...(await import('../../src/modules/reports/library-parts.js')) };
    service = { ...(await import('../../src/modules/reports/service.js')), ...(await import('../../src/modules/reports/deliver.js')) };
    const { runMigrations } = await import('../../src/db/migrate.js');
    const { syncObjectTables } = await import('../../src/platform/ddl.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js');
    await runMigrations();
    await syncObjectTables();
    const slug = `zztest-reports-${Date.now()}`;
    const agency = await createAgency({ name: 'ZZTEST Reports Agency', slug, legalName: 'ZZTEST Community Care' });
    const adminId = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.agency_admin!, name: 'Avery Admin', email: `admin@${slug}.test`, password: 'violet-Harbor-lamp-1!' });
    const aId = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.care_manager!, name: 'Casey Caremanager', email: `a@${slug}.test`, password: 'violet-Harbor-lamp-1!' });
    const bId = await addUserToAgency({ agencyId: agency.id, roleId: agency.roles.care_manager!, name: 'Devon Caremanager', email: `b@${slug}.test`, password: 'violet-Harbor-lamp-1!' });
    const [team] = await db.query<{ id: string }>(`insert into team (agency_id, name) values ($1, 'ZZTEST North team') returning id`, [agency.id]);
    teamId = team!.id;
    await db.query(`update membership set team_id = $1 where agency_id = $2 and user_id = $3`, [teamId, agency.id, aId]);
    // An agency-added field, to prove reports can group by fields the agency made itself.
    await db.query(`insert into custom_field (agency_id, object, key, label, type, config) values ($1, 'member', 'c_veteran', 'Veteran', 'boolean', '{}')`, [agency.id]);
    engine.invalidateAgencySetup(agency.id);
    const [row] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [agency.id]);
    admin = {
      user: { id: adminId, name: 'Avery Admin', email: `admin@${slug}.test` }, agency: row!, membership: { id: '', role_id: agency.roles.agency_admin!, team_id: null, title: null, credentials: null, preferences: {} },
      role: { id: agency.roles.agency_admin!, key: 'agency_admin', name: 'Agency Admin', record_access: 'all' }, permissions: new Set(), can: () => true, ip: 'test', userAgent: 'test',
    };
    cmA = ctxFor(admin, { id: aId, name: 'Casey Caremanager' }, { key: 'care_manager', record_access: 'own' }, { team: teamId });
    cmB = ctxFor(admin, { id: bId, name: 'Devon Caremanager' }, { key: 'care_manager', record_access: 'own' });

    const make = (object: string, data: Record<string, unknown>) => engine.createRecord(admin, object, data, { system: true });
    program = await make('program', { name: 'Enhanced Care Management', code: 'ECM', type: 'ecm', status: 'active' });
    // Twelve members: 1 to 7 in Santa Barbara with care manager A, 8 to 12 in San Luis Obispo with care manager B.
    const births = ['2015-01-01', '2015-01-01', '2015-01-01', '1990-01-01', '1990-01-01', '1990-01-01', '1990-01-01', '1950-01-01', '1950-01-01', '1950-01-01', '1950-01-01', '1950-01-01'];
    const stages = ['enrolled', 'enrolled', 'enrolled', 'enrolled', 'outreach', 'outreach', 'outreach', 'enrolled', 'enrolled', 'closed', 'closed', 'closed'];
    const enrolled = ['2026-06-15', '2026-06-30', '2026-07-01', '2026-08-10', null, null, null, '2026-10-05', '2026-12-01', null, null, null];
    const reasons = [null, null, null, null, null, null, null, null, null, '1', '1', '4'];
    const populations = [['homeless_adult'], ['homeless_adult', 'avoidable_utilization'], [], [], [], [], [], ['avoidable_utilization'], [], [], [], []];
    for (let i = 0; i < 12; i += 1) {
      const owner = i < 7 ? aId : bId;
      const member = await make('member', {
        first_name: 'Alex', last_name: `Zztest${String(i + 1).padStart(2, '0')}`, date_of_birth: births[i], status: 'active', county: i < 7 ? 'santa_barbara' : 'san_luis_obispo',
        care_manager_id: owner, owner_id: owner, ssn: i === 0 ? '123-45-6789' : undefined, c_veteran: i < 2,
      });
      members.push(member);
      episodes.push(await make('episode', {
        member_id: member.id, program_id: program.id, stage: stages[i], care_manager_id: owner, owner_id: owner, outreach_attempts: i + 1, enrolled_on: enrolled[i],
        closure_reason: reasons[i], closed_on: reasons[i] ? '2026-11-15' : undefined, populations: populations[i],
      }));
    }
    for (const [index, method, outcome] of [[0, 'phone', 'reached'], [0, 'phone', 'no_answer'], [0, 'in_person', 'reached'], [7, 'phone', 'left_message'], [7, 'text', 'reached']] as const) {
      await make('outreach_attempt', { member_id: members[index]!.id, episode_id: episodes[index]!.id, attempted_at: '2026-11-10T18:00:00Z', method, outcome, staff_id: index < 7 ? aId : bId });
    }
    // 5:00 AM UTC on November 11 is still the evening of November 10 in Los Angeles.
    await make('outreach_attempt', { member_id: members[1]!.id, episode_id: episodes[1]!.id, attempted_at: '2026-11-11T05:00:00Z', method: 'mail', outcome: 'no_answer' });
    // Every attempt belongs to care manager B, and each episode's attempt counter is set back to a known number (1 to 12).
    await db.query(`update o_outreach_attempt set owner_id = $2, created_by = $2 where agency_id = $1`, [agency.id, bId]);
    for (let i = 0; i < 12; i += 1) await db.query(`update o_episode set outreach_attempts = $2 where id = $1`, [episodes[i]!.id, i + 1]);
  }, 180_000);

  afterAll(async () => { await db?.pool.end(); });

  it('counts a matrix with row totals, column totals and a grand total', async () => {
    const result = await report({ object: 'episode', rows: [{ field: 'care_manager_id' }], cols: [{ field: 'stage' }] });
    const a = rowOf(result, 'Casey Caremanager');
    const b = rowOf(result, 'Devon Caremanager');
    expect(value(a, col(result, 'Enrolled'))).toBe(4);
    expect(value(a, col(result, 'Outreach'))).toBe(3);
    expect(a.cells[col(result, 'Closed')]).toBeUndefined();
    expect(value(a)).toBe(7);
    expect(value(b, col(result, 'Enrolled'))).toBe(2);
    expect(value(b, col(result, 'Closed'))).toBe(3);
    expect(value(b)).toBe(5);
    expect(value(total(result), col(result, 'Enrolled'))).toBe(6);
    expect(value(total(result), col(result, 'Outreach'))).toBe(3);
    expect(value(total(result), col(result, 'Closed'))).toBe(3);
    expect(value(total(result))).toBe(12);
    // Stage columns follow the order of the dropdown list, not the alphabet.
    expect(result.columns.filter((c) => !c.total).map((c) => c.labels[0])).toEqual(['Outreach', 'Enrolled', 'Closed']);
    expect(result.recordCount).toBe(12);
  });

  it('works out sum, average, median, lowest, highest and different values per group and overall', async () => {
    const result = await report({
      object: 'episode', rows: [{ field: 'care_manager_id' }],
      measures: [
        { id: 'sum', fn: 'sum', field: 'outreach_attempts' }, { id: 'avg', fn: 'avg', field: 'outreach_attempts' }, { id: 'median', fn: 'median', field: 'outreach_attempts' },
        { id: 'min', fn: 'min', field: 'outreach_attempts' }, { id: 'max', fn: 'max', field: 'outreach_attempts' }, { id: 'stages', fn: 'count_distinct', field: 'stage' }, { id: 'n', fn: 'count' },
      ],
    });
    expect(rowOf(result, 'Casey Caremanager').cells.total!.v).toEqual([28, 4, 4, 1, 7, 2, 7]);
    expect(rowOf(result, 'Devon Caremanager').cells.total!.v).toEqual([50, 10, 10, 8, 12, 2, 5]);
    // Totals are worked out from the records, not by adding or averaging the groups.
    expect(total(result).cells.total!.v).toEqual([78, 6.5, 6.5, 1, 12, 3, 12]);
  });

  it('groups three levels deep with subtotals at each level', async () => {
    const result = await report({ object: 'episode', rows: [{ field: 'care_manager_id' }, { field: 'stage' }, { field: 'member_id.county' }], measures: [{ id: 'n', fn: 'count' }, { id: 'sum', fn: 'sum', field: 'outreach_attempts' }] });
    expect(rowOf(result, 'Casey Caremanager').cells.total!.v).toEqual([7, 28]);
    expect(rowOf(result, 'Casey Caremanager', 'Enrolled').cells.total!.v).toEqual([4, 10]);
    expect(rowOf(result, 'Casey Caremanager', 'Outreach', 'Santa Barbara').cells.total!.v).toEqual([3, 18]);
    expect(rowOf(result, 'Devon Caremanager', 'Closed', 'San Luis Obispo').cells.total!.v).toEqual([3, 33]);
    expect(result.rows.filter((r) => r.level === 1).length).toBe(2);
    expect(result.rows.filter((r) => r.level === 3 && r.leaf).length).toBe(4);
    // Each subtotal equals the sum of the rows under it.
    for (const parent of result.rows.filter((r) => r.level === 2)) {
      const kids = result.rows.filter((r) => r.level === 3 && r.keys[0] === parent.keys[0] && r.keys[1] === parent.keys[1]);
      expect(kids.reduce((sum, r) => sum + Number(value(r)), 0)).toBe(value(parent));
    }
  });

  it('groups columns two levels deep with column subtotals', async () => {
    const result = await report({ object: 'episode', rows: [{ field: 'member_id.county' }], cols: [{ field: 'care_manager_id' }, { field: 'stage' }] });
    const sb = rowOf(result, 'Santa Barbara');
    expect(value(sb, col(result, 'Casey Caremanager', 'Enrolled'))).toBe(4);
    expect(value(sb, col(result, 'Casey Caremanager'))).toBe(7);
    expect(value(rowOf(result, 'San Luis Obispo'), col(result, 'Devon Caremanager', 'Closed'))).toBe(3);
    expect(value(total(result), col(result, 'Devon Caremanager'))).toBe(5);
  });

  it('follows links one and two record types away', async () => {
    const oneAway = await report({ object: 'episode', rows: [{ field: 'member_id.county' }] });
    expect(value(rowOf(oneAway, 'Santa Barbara'))).toBe(7);
    expect(value(rowOf(oneAway, 'San Luis Obispo'))).toBe(5);
    const twoAway = await report({ object: 'outreach_attempt', rows: [{ field: 'episode_id.member_id.county' }], cols: [{ field: 'episode_id.stage' }] });
    expect(value(rowOf(twoAway, 'Santa Barbara'))).toBe(4);
    expect(value(rowOf(twoAway, 'San Luis Obispo'))).toBe(2);
    expect(value(total(twoAway), col(twoAway, 'Enrolled'))).toBe(6);
    await expect(report({ object: 'outreach_attempt', rows: [{ field: 'episode_id.member_id.site_id.name' }] })).rejects.toThrow(/two levels deep/);
    await expect(report({ object: 'episode', rows: [{ field: 'stage.name' }] })).rejects.toThrow(/does not link/);
    await expect(report({ object: 'episode', rows: [{ field: 'no_such_field' }] })).rejects.toThrow(/not a field/);
  });

  it('groups by a person’s team and by an agency-added field', async () => {
    const byTeam = await report({ object: 'episode', rows: [{ field: 'care_manager_id.team' }] });
    expect(value(rowOf(byTeam, 'ZZTEST North team'))).toBe(7);
    expect(value(rowOf(byTeam, 'Not set'))).toBe(5);
    const custom = await report({ object: 'member', rows: [{ field: 'c_veteran' }] });
    expect(value(rowOf(custom, 'Yes'))).toBe(2);
    expect(value(rowOf(custom, 'No'))).toBe(10);
    const linked = await report({ object: 'episode', filters: [{ field: 'member_id.c_veteran', op: 'eq', value: true }] });
    expect(value(total(linked))).toBe(2);
  });

  it('counts with a condition, works out a rate from two measures and shows shares of the total', async () => {
    const result = await report({
      object: 'episode', rows: [{ field: 'care_manager_id' }],
      measures: [
        { id: 'total', fn: 'count' }, { id: 'enrolled', fn: 'count', filters: [{ field: 'stage', op: 'in', value: ['enrolled'] }] },
        { id: 'rate', fn: 'formula', formula: 'ROUND(enrolled / total * 100, 2)' }, { id: 'share', fn: 'count', show: 'pct_total' }, { id: 'pot', fn: 'formula', formula: 'ROUND(PERCENT_OF_TOTAL(total), 2)' },
      ],
    });
    expect(rowOf(result, 'Casey Caremanager').cells.total!.v.slice(0, 3)).toEqual([7, 4, 57.14]);
    expect(rowOf(result, 'Devon Caremanager').cells.total!.v.slice(0, 3)).toEqual([5, 2, 40]);
    expect(total(result).cells.total!.v.slice(0, 3)).toEqual([12, 6, 50]);
    expect(Number(value(rowOf(result, 'Casey Caremanager'), 'total', 3)).toFixed(2)).toBe('58.33');
    expect(value(rowOf(result, 'Devon Caremanager'), 'total', 4)).toBe(41.67);
    expect(result.measures[3]!.format).toBe('percent');
  });

  it('puts a calculated age into bands, in the order the bands were written', async () => {
    const result = await report({
      object: 'episode', calcs: [{ id: 'age', label: 'Age', formula: 'AGE([member_id.date_of_birth])' }],
      buckets: [{ id: 'band', label: 'Age band', source: 'calc:age', other: 'Not known', ranges: [{ label: '65 and over', from: 65 }, { label: '0 to 17', from: 0, to: 18 }, { label: '18 to 64', from: 18, to: 65 }] }],
      rows: [{ field: 'bucket:band' }], measures: [{ id: 'n', fn: 'count' }, { id: 'avg_age', fn: 'avg', field: 'calc:age' }],
    });
    expect(result.rows.filter((r) => !r.total).map((r) => [r.labels[0], r.cells.total!.v[0]])).toEqual([['65 and over', 5], ['0 to 17', 3], ['18 to 64', 4]]);
    expect(Number(value(rowOf(result, '0 to 17'), 'total', 1))).toBeGreaterThanOrEqual(11);
  });

  it('groups dates by fiscal quarter and fiscal year, and agrees with the plain-function rule', async () => {
    const enrolledOnly = [{ field: 'enrolled_on', op: 'is_not_empty' }];
    const fiscalQuarter = await report({ object: 'episode', filters: enrolledOnly, rows: [{ field: 'enrolled_on', grain: 'quarter' }] }, { fiscalStart: 7 });
    expect(fiscalQuarter.rows.filter((r) => !r.total).map((r) => [r.keys[0], r.labels[0], r.cells.total!.v[0]])).toEqual([['2026-04-01', 'FY2026 Q4', 2], ['2026-07-01', 'FY2027 Q1', 2], ['2026-10-01', 'FY2027 Q2', 2]]);
    const fiscalYear = await report({ object: 'episode', filters: enrolledOnly, rows: [{ field: 'enrolled_on', grain: 'year' }] }, { fiscalStart: 7 });
    expect(fiscalYear.rows.filter((r) => !r.total).map((r) => [r.keys[0], r.labels[0], r.cells.total!.v[0]])).toEqual([['2025-07-01', 'FY2026', 2], ['2026-07-01', 'FY2027', 4]]);
    const calendarYear = await report({ object: 'episode', filters: enrolledOnly, rows: [{ field: 'enrolled_on', grain: 'year' }] }, { fiscalStart: 1 });
    expect(calendarYear.rows.filter((r) => !r.total).map((r) => [r.labels[0], r.cells.total!.v[0]])).toEqual([['2026', 6]]);
    const october = await report({ object: 'episode', filters: enrolledOnly, rows: [{ field: 'enrolled_on', grain: 'quarter' }] }, { fiscalStart: 10 });
    expect(october.rows.filter((r) => !r.total).map((r) => [r.labels[0], r.cells.total!.v[0]])).toEqual([['FY2026 Q3', 2], ['FY2026 Q4', 2], ['FY2027 Q1', 2]]);
    // The database and the plain functions must put every date in the same period, for every grain and fiscal start.
    const dates = ['2026-06-15', '2026-06-30', '2026-07-01', '2026-08-10', '2026-10-05', '2026-12-01'];
    for (const grain of ['day', 'week', 'month', 'quarter', 'year'] as const) for (const fiscalStart of [1, 4, 7, 10]) {
      const result = await report({ object: 'episode', filters: enrolledOnly, rows: [{ field: 'enrolled_on', grain }] }, { fiscalStart });
      expect(result.rows.filter((r) => !r.total).map((r) => r.keys[0])).toEqual([...new Set(dates.map((d) => bucketStart(d, grain, fiscalStart)))].sort());
    }
  });

  it('reads a timestamp in the agency’s time zone when grouping by day', async () => {
    // 6:00 PM UTC on November 10 and 5:00 AM UTC on November 11 are both November 10 in Los Angeles.
    const result = await report({ object: 'outreach_attempt', rows: [{ field: 'attempted_at', grain: 'day' }] });
    expect(result.rows.filter((r) => !r.total).map((r) => [r.keys[0], r.cells.total!.v[0]])).toEqual([['2026-11-10', 6]]);
  });

  it('counts a record once per value of a multi-choice field, but once in the total', async () => {
    const result = await report({ object: 'episode', rows: [{ field: 'populations' }] });
    expect(value(rowOf(result, 'Adults and families experiencing homelessness'))).toBe(2);
    expect(value(rowOf(result, 'At risk for avoidable hospital or ED use'))).toBe(2);
    expect(value(rowOf(result, 'Not set'))).toBe(9);
    expect(value(total(result))).toBe(12);
  });

  it('combines filters with AND, OR and written logic, and understands "me"', async () => {
    const filters = [{ field: 'stage', op: 'in', value: ['enrolled'] }, { field: 'member_id.county', op: 'in', value: ['san_luis_obispo'] }, { field: 'outreach_attempts', op: 'lte', value: 2 }];
    expect(value(total(await report({ object: 'episode', filters })))).toBe(0);
    expect(value(total(await report({ object: 'episode', filters, match: 'or' })))).toBe(9);
    expect(value(total(await report({ object: 'episode', filters, logic: '1 AND (2 OR 3)' })))).toBe(4);
    expect(value(total(await report({ object: 'episode', filters, logic: '1 and not (2 or 3)' })))).toBe(2);
    await expect(report({ object: 'episode', filters, logic: '1 AND 2' })).rejects.toThrow(/every filter number/);
    await expect(report({ object: 'episode', filters, logic: '1 AND (2 OR 9)' })).rejects.toThrow(/no filter number 9/);
    await expect(report({ object: 'episode', filters, logic: '1; drop table o_member' })).rejects.toThrow(/Filter logic/);
    const mine = await report({ object: 'episode', filters: [{ field: 'care_manager_id', op: 'in', value: ['me'] }] }, {}, ctxFor(admin, cmA.user, {}));
    expect(value(total(mine))).toBe(7);
    await expect(report({ object: 'episode', filters: [{ field: 'outreach_attempts', op: 'gt', value: 'lots' }] })).rejects.toThrow(/does not fit/);
  });

  it('sorts groups by a measure and keeps the top N', async () => {
    const result = await report({ object: 'episode', rows: [{ field: 'stage' }], measures: [{ id: 'sum', fn: 'sum', field: 'outreach_attempts' }], sort: { by: 'sum', dir: 'desc' }, limit: 2 });
    expect(result.rows.filter((r) => !r.total).map((r) => [r.labels[0], r.cells.total!.v[0]])).toEqual([['Closed', 33], ['Enrolled', 27]]);
    expect(result.groupCount).toBe(3);
    expect(value(total(result))).toBe(78);
  });

  it('drills from a number to the records behind it', async () => {
    const definition = { object: 'episode', rows: [{ field: 'care_manager_id' }], cols: [{ field: 'stage' }], columns: [{ field: 'number' }, { field: 'member_id' }, { field: 'stage' }, { field: 'member_id.county' }, { field: 'outreach_attempts' }] };
    const result = await report(definition, { drill: { rows: [cmA.user.id], cols: ['enrolled'] }, details: { page: 1, pageSize: 50 }, skipSummary: true });
    expect(result.details!.total).toBe(4);
    expect(result.details!.rows.map((r) => r.values[1]).sort()).toEqual(['Zztest01, Alex', 'Zztest02, Alex', 'Zztest03, Alex', 'Zztest04, Alex']);
    expect(result.details!.rows[0]!.values[2]).toBe('Enrolled');
    expect(result.details!.rows[0]!.values[3]).toBe('Santa Barbara');
    expect(result.details!.rows[0]!.links.c1).toEqual({ object: 'member', id: expect.any(String) });
    const byDate = await report({ object: 'episode', rows: [{ field: 'enrolled_on', grain: 'quarter' }] }, { fiscalStart: 7, drill: { rows: ['2026-07-01'] }, details: {}, skipSummary: true });
    expect(byDate.details!.total).toBe(2);
    const byPopulation = await report({ object: 'episode', rows: [{ field: 'populations' }] }, { drill: { rows: ['homeless_adult'] }, details: {}, skipSummary: true });
    expect(byPopulation.details!.total).toBe(2);
    const empty = await report({ object: 'episode', rows: [{ field: 'populations' }] }, { drill: { rows: [null] }, details: {}, skipSummary: true });
    expect(empty.details!.total).toBe(9);
  });

  it('shows each person only the records their role lets them see', async () => {
    const own = await report({ object: 'episode', rows: [{ field: 'stage' }] }, {}, cmB);
    expect(value(total(own))).toBe(5);
    const team = await report({ object: 'episode' }, {}, ctxFor(admin, cmA.user, { record_access: 'team' }, { team: teamId }));
    expect(value(total(team))).toBe(7);
    // Linked records follow the same rule: B owns all six outreach attempts, but four of them belong to
    // care manager A's members, so B gets no county for those.
    const linked = await report({ object: 'outreach_attempt', rows: [{ field: 'episode_id.member_id.county' }] }, {}, cmB);
    expect(linked.rows.filter((r) => !r.total).map((r) => [r.labels[0], r.cells.total!.v[0]])).toEqual([['San Luis Obispo', 2], ['Not set', 4]]);
    const noMembers = ctxFor(admin, admin.user, {}, { deny: ['member.view'] });
    await expect(report({ object: 'episode', rows: [{ field: 'member_id.county' }] }, {}, noMembers)).rejects.toThrow(/cannot see members/);
    await expect(report({ object: 'member' }, {}, noMembers)).rejects.toThrow(/does not allow you to see members/);
  });

  it('keeps sensitive fields out unless the role may see them', async () => {
    const limited = ctxFor(admin, admin.user, {}, { deny: ['phi.sensitive'] });
    await expect(report({ object: 'member', rows: [{ field: 'ssn' }] }, {}, limited)).rejects.toThrow(/sensitive/);
    await expect(report({ object: 'member', filters: [{ field: 'ssn', op: 'starts_with', value: '1' }] }, {}, limited)).rejects.toThrow(/sensitive/);
    await expect(report({ object: 'member', calcs: [{ id: 'x', label: 'x', formula: 'LEFT([ssn], 3)' }], rows: [{ field: 'calc:x' }] }, {}, limited)).rejects.toThrow(/sensitive/);
    const masked = await report({ object: 'member', columns: [{ field: 'last_name' }, { field: 'ssn' }], filters: [{ field: 'last_name', op: 'eq', value: 'Zztest01' }] }, { details: {} }, limited);
    expect(masked.details!.rows[0]!.values).toEqual(['Zztest01', '•••••']);
    const allowed = await report({ object: 'member', columns: [{ field: 'ssn' }], filters: [{ field: 'last_name', op: 'eq', value: 'Zztest01' }] }, { details: {} });
    expect(allowed.details!.rows[0]!.values).toEqual(['123456789']);
  });

  it('never reads another agency’s records', async () => {
    const { createAgency } = await import('../../src/lib/agencies.js');
    const other = await createAgency({ name: 'ZZTEST Other Agency', slug: `zztest-other-${Date.now()}` });
    const [row] = await db.query<Ctx['agency']>(`select * from agency where id = $1`, [other.id]);
    const outsider: Ctx = { ...admin, agency: row! };
    expect(value(total(await report({ object: 'episode' }, {}, outsider)))).toBe(0);
    expect(value(total(await report({ object: 'outreach_attempt', rows: [{ field: 'episode_id.member_id.county' }] }, {}, outsider)))).toBe(0);
  });

  it('hides small numbers, and one more beside each, when a report is for outside sharing', async () => {
    const definition = { object: 'episode', rows: [{ field: 'member_id.county' }], cols: [{ field: 'stage' }], columns: [{ field: 'number' }] };
    const open = await report(definition);
    expect(value(rowOf(open, 'Santa Barbara'), col(open, 'Outreach'))).toBe(3);
    const result = await report(definition, { suppress: 4, details: { page: 1 } });
    const sb = rowOf(result, 'Santa Barbara');
    const slo = rowOf(result, 'San Luis Obispo');
    // Santa Barbara: outreach 3 is small, so enrolled 4 is hidden with it. San Luis Obispo: enrolled 2 and closed 3 are both small.
    expect(sb.cells[col(result, 'Outreach')]).toEqual({ v: [null], n: null, s: true });
    expect(sb.cells[col(result, 'Enrolled')]!.s).toBe(true);
    expect(slo.cells[col(result, 'Enrolled')]!.s).toBe(true);
    expect(slo.cells[col(result, 'Closed')]!.s).toBe(true);
    // San Luis Obispo’s two are 3 or less, so its total goes as well, and Santa Barbara’s with it. Only the number of all is left.
    expect(slo.cells.total!.s).toBe(true);
    expect(sb.cells.total!.s).toBe(true);
    expect(total(result).cells[col(result, 'Outreach')]!.s).toBe(true);
    expect(value(total(result))).toBe(12);
    expect(result.suppressed).toBe(true);
    // Individual records are never part of a suppressed report.
    expect(result.details).toBeNull();
    const list = await report({ object: 'episode', rows: [{ field: 'stage' }] }, { suppress: 11 });
    expect(list.rows.filter((r) => !r.total).every((r) => r.cells.total!.s)).toBe(true);
    expect(value(total(list))).toBe(12);
  });

  it('applies dashboard filters to the right field of each record type and says when one does not apply', async () => {
    const enrolledIn = (date: [string, string]) => report({ object: 'episode', filters: [{ field: 'enrolled_on', op: 'is_not_empty' }], dashboardFields: { date: 'enrolled_on' } }, { dashboard: { date } });
    expect(value(total(await enrolledIn(['2026-07-01', '2026-09-30'])))).toBe(2);
    expect(value(total(await report({ object: 'episode' }, { dashboard: { careManager: [cmB.user.id] } })))).toBe(5);
    expect(value(total(await report({ object: 'episode' }, { dashboard: { team: teamId } })))).toBe(7);
    expect(value(total(await report({ object: 'episode' }, { dashboard: { program: [program.id] } })))).toBe(12);
    // Outreach attempts have no program of their own: the filter goes through the episode.
    expect(value(total(await report({ object: 'outreach_attempt' }, { dashboard: { program: [program.id] } })))).toBe(6);
    const organizations = await report({ object: 'organization' }, { dashboard: { program: [program.id], payer: [program.id] } });
    expect(organizations.notApplied).toEqual(['program', 'payer']);
  });

  it('says which module a report is waiting for instead of failing', async () => {
    const result = await report({ object: 'zz_not_installed' });
    expect(result.missing!.message).toMatch(/needs the .* module/);
    expect(result.rows).toEqual([]);
  });

  it('runs every ready-made report without an error', async () => {
    const wrong: string[] = []; await (await import('../../src/platform/actions.js')).allActions().find((a) => a.name === 'open_audit_log')!.run(admin, { reason: 'ZZTEST reports' });
    for (const item of library.LIBRARY_REPORTS) {
      const result = await run.runReport(admin, item.definition, { fiscalStart: 7 }).catch((error: Error) => error);
      if (result instanceof Error) wrong.push(`${item.key}: ${result.message}`);
      else if (result.missing ? !/needs the/.test(result.missing.message) : !result.rows.length || result.warnings.length) wrong.push(`${item.key}: ${result.missing?.message ?? (result.warnings.join(' ') || 'no rows')}`);
    }
    expect(wrong).toEqual([]);
  });

  it('installs the ready-made library once, wires dashboards to its reports and gives each role a home', async () => {
    const first = await library.installLibrary(admin.agency.id, admin.user);
    expect(first.reports).toBe(library.LIBRARY_REPORTS.length + library.LIBRARY_PACKS.length);
    expect(first.dashboards).toBe(library.LIBRARY_DASHBOARDS.length);
    expect(await library.installLibrary(admin.agency.id, admin.user)).toEqual({ reports: 0, dashboards: 0 });
    const home = await store.homeDashboard(ctxFor(admin, cmA.user, { key: 'care_manager' }));
    expect(home!.name).toBe('Care manager home');
    expect(home!.definition.widgets.filter((w) => w.libraryKey).every((w) => Boolean(w.reportId))).toBe(true);
    const fallback = await store.homeDashboard(ctxFor(admin, cmA.user, { key: 'some_custom_role' }));
    expect(fallback).toBeNull(); // a role without a dashboard of its own works from what waits for it (home/waiting.ts)
    // A deleted ready-made report stays deleted until someone restores it.
    const reports = await store.listReports(admin);
    const funnel = reports.find((r) => r.library_key === 'lead_funnel')!;
    await store.deleteReport(admin, String(funnel.id));
    expect((await library.installLibrary(admin.agency.id, admin.user)).reports).toBe(0);
    expect((await library.installLibrary(admin.agency.id, admin.user, { restore: true })).reports).toBe(1);
  });

  it('brings untouched ready-made reports and dashboards up to date, and leaves ones the agency changed alone', async () => {
    const rows = await db.query<{ id: string; library_key: string }>(`select id, library_key from report where agency_id = $1 and library_key in ('referrals_by_source', 'closure_reasons') and deleted_at is null`, [admin.agency.id]);
    const byKey = new Map(rows.map((r) => [r.library_key, r.id]));
    // An older library: both reports differ from today's; the agency saved its own closure report once more.
    await db.query(`update report set definition = jsonb_set(definition, '{chart,measure}', '"old"') where id = any($1)`, [[...byKey.values()]]);
    await db.query(`insert into report_version (agency_id, report_id, version, name, definition, note, saved_by_name, saved_at) select agency_id, id, 2, name, definition, 'Agency change', 'Admin', now() from report where id = $1`, [byKey.get('closure_reasons')]);
    const board = (await db.query<{ id: string }>(`select id from dashboard where agency_id = $1 and library_key = 'home_executive'`, [admin.agency.id]))[0]!;
    await db.query(`update dashboard set definition = '{"widgets":[]}' where id = $1`, [board.id]);
    await store.saveSettings(admin.agency.id, { libraryVersion: 1 });
    await library.installLibrary(admin.agency.id, admin.user);
    const after = new Map((await db.query<{ library_key: string; definition: { chart: { measure?: string } } }>(`select library_key, definition from report where id = any($1)`, [[...byKey.values()]])).map((r) => [r.library_key, r.definition]));
    expect(after.get('referrals_by_source')!.chart.measure).toBe('total');
    expect(after.get('closure_reasons')!.chart.measure).toBe('old');
    const widgets = (await db.query<{ definition: { widgets: Array<{ libraryKey?: string }> } }>(`select definition from dashboard where id = $1`, [board.id]))[0]!.definition.widgets;
    expect(widgets.map((w) => w.libraryKey)).toContain('unbilled_charges');
  });

  it('keeps private reports private, shares by role and records every saved version', async () => {
    const definition = def({ object: 'episode', rows: [{ field: 'stage' }] });
    const mine = await store.createReport(admin, { name: 'ZZTEST my report', definition });
    const other = ctxFor(admin, cmA.user, { key: 'care_manager' }, { deny: ['setup.roles'] });
    await expect(store.getReport(other, mine.id)).rejects.toThrow(/not found/);
    const changed = await store.updateReport(admin, mine.id, { definition: { ...definition, rows: [{ field: 'care_manager_id' }] }, note: 'Group by care manager', visibility: 'shared', sharedRoles: ['supervisor'] });
    expect(changed.version).toBe(2);
    await expect(store.getReport(other, mine.id)).rejects.toThrow(/not found/);
    await store.updateReport(admin, mine.id, { sharedRoles: ['care_manager'] });
    expect((await store.getReport(other, mine.id)).name).toBe('ZZTEST my report');
    // Sharing alone is not a new version of the report.
    expect((await store.reportVersions(admin, mine.id)).map((v) => v.version)).toEqual([2, 1]);
    expect((await store.reportVersion(admin, mine.id, 1)).definition.rows).toEqual([{ field: 'stage' }]);
    const viewer = ctxFor(admin, cmA.user, { key: 'care_manager' }, { deny: ['setup.roles', 'reports.build'] });
    await expect(store.updateReport(viewer, mine.id, { name: 'Hijacked' })).rejects.toThrow(/not change it/);
  });

  it('exports to Excel, CSV and PDF with the same numbers as the screen, and logs the export', async () => {
    const saved = await store.createReport(admin, { name: 'ZZTEST caseload export', definition: def({ object: 'episode', rows: [{ field: 'care_manager_id' }], cols: [{ field: 'stage' }], columns: [{ field: 'number' }, { field: 'stage' }], showDetails: true }) });
    const xlsx = await service.exportReport(admin, saved, 'xlsx');
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(xlsx.buffer as unknown as ArrayBuffer);
    const sheet = book.getWorksheet('Summary')!;
    const lines: unknown[][] = [];
    sheet.eachRow((row) => lines.push((row.values as unknown[]).slice(1)));
    const header = lines.findIndex((line) => line[0] === 'Lead care manager');
    expect(lines[header]).toEqual(['Lead care manager', 'Outreach', 'Enrolled', 'Closed', 'Total']);
    expect(lines[header + 1]).toEqual(['Casey Caremanager', 3, 4, undefined, 7]);
    expect(lines[header + 2]!.filter((v) => v !== undefined && v !== null)).toEqual(['Devon Caremanager', 2, 3, 5]);
    expect(lines[header + 3]).toEqual(['Total', 3, 6, 3, 12]);
    expect(book.getWorksheet('Records')!.rowCount).toBeGreaterThan(12);
    const csv = (await service.exportReport(admin, saved, 'csv')).buffer.toString('utf8');
    expect(csv).toContain('Casey Caremanager,3,4,,7');
    const pdf = await service.exportReport(admin, saved, 'pdf');
    expect(pdf.buffer.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.fileName).toMatch(/^zztest-caseload-export-PHI-\d{4}-\d{2}-\d{2}\.pdf$/);
    const logged = await db.query<{ summary: string }>(`select summary from audit_log where agency_id = $1 and action = 'export' and object = 'report' and record_id = $2 order by id`, [admin.agency.id, saved.id]);
    expect(logged.map((l) => l.summary)).toEqual([expect.stringContaining('as XLSX (12 rows)'), expect.stringContaining('as CSV'), expect.stringContaining('as PDF')]);
    await expect(service.exportReport(ctxFor(admin, admin.user, {}, { deny: ['data.export'] }), saved, 'csv')).rejects.toThrow(/cannot export/);
  });

  it('delivers a scheduled report as a copy of their own to every recipient, and tells the owner who dropped out', async () => {
    const saved = await store.createReport(admin, { name: 'ZZTEST weekly caseload', visibility: 'shared', definition: def({ object: 'episode', rows: [{ field: 'stage' }], showDetails: true, columns: [{ field: 'member_id' }] }) });
    type Row = import('../../src/modules/reports/deliver.js').ScheduleRow;
    const insert = async (extra: Record<string, unknown> = {}) => {
      const values: Record<string, unknown> = {
        agency_id: admin.agency.id, name: 'ZZTEST weekly caseload', target_kind: 'report', target_id: saved.id, spec: JSON.stringify({ frequency: 'weekly', time: '07:00', weekdays: [1] }), timezone: 'America/Los_Angeles', format: 'csv',
        recipients: JSON.stringify({ users: [admin.user.id, cmA.user.id] }), deliver_in_app: true, deliver_email: true, owner_id: admin.user.id, next_run_at: '2020-01-06T15:00:00Z', ...extra,
      };
      const keys = Object.keys(values);
      const [row] = await db.query<Row>(`insert into report_schedule (${keys.join(', ')}) values (${keys.map((_, i) => `$${i + 1}`).join(', ')}) returning *`, Object.values(values));
      return row!;
    };
    const again = async (row: Row) => (await db.query<Row>(`select * from report_schedule where id = $1`, [row.id]))[0]!;
    type CopyRow = { user_id: string; status: string; message: string | null; file_path: string | null; row_count: number | null };
    const copies = async (runId: string) => new Map((await db.query<CopyRow>(`select * from report_run_copy where run_id = $1`, [runId])).map((c) => [c.user_id, c]));
    const notices = (user: Ctx, link: string) => db.query<{ title: string; body: string }>(`select title, body from notification where agency_id = $1 and user_id = $2 and link = $3 order by created_at`, [admin.agency.id, user.user.id, link]);
    // The care manager may download too: without that they get the notice and no file.
    await db.query(`update role set permissions = permissions || array['data.export', 'episode.export'] where agency_id = $1 and key = 'care_manager'`, [admin.agency.id]);
    // Earlier test runs leave their own schedules in this database; only this agency's may run here.
    await db.query(`update report_schedule set paused = true where agency_id <> $1`, [admin.agency.id]);
    const schedule = await insert();
    expect(await service.runDueSchedules()).toBe(1);
    const after = await again(schedule);
    expect(after.last_status).toBe('sent');
    expect(new Date(after.next_run_at!).getTime()).toBeGreaterThan(Date.now());
    expect(await service.runDueSchedules()).toBe(0);
    const [runRow] = await db.query<{ id: string; status: string; delivered: unknown[] }>(`select * from report_run where schedule_id = $1`, [schedule.id]);
    expect(runRow!.status).toBe('sent');
    expect(runRow!.delivered).toHaveLength(4);
    // The heart of it: the care manager's file holds their seven episodes, the administrator's all twelve.
    const first = await copies(runRow!.id); const mine = first.get(cmA.user.id)!; const all = first.get(admin.user.id)!;
    expect(all.file_path).not.toBe(mine.file_path);
    const [own, whole] = await Promise.all([readFile(mine.file_path!, 'utf8'), readFile(all.file_path!, 'utf8')]);
    expect(own).toMatch(/Total.*7/); expect(own).not.toMatch(/Closed/);
    expect(whole).toMatch(/Total.*12/); expect(whole).toMatch(/Closed/);
    expect(await notices(cmA, `/reports/runs/${runRow!.id}`)).toHaveLength(1);
    const emails = await db.query<{ status: string; subject: string; body: string; meta: unknown }>(`select status, subject, body, meta from outbox_message where agency_id = $1 and related_id = $2`, [admin.agency.id, runRow!.id]);
    expect(emails).toHaveLength(2);
    expect(emails[0]!.status).toBe('queued');
    // The email carries the link and nothing else: no report name, no figure, no file.
    expect(JSON.stringify(emails)).not.toMatch(/zztest weekly|caseload|file_path|attachment/i);
    expect(emails[0]!.body).toContain(`/reports/runs/${runRow!.id}`);

    // The same with names: the file of one care manager never holds a member of another one's caseload, and the other way round.
    const roster = await store.createReport(admin, { name: 'ZZTEST roster', visibility: 'shared', definition: def({ object: 'episode', columns: [{ field: 'member_id' }, { field: 'care_manager_id' }] }) });
    for (const format of ['csv', 'xlsx'] as const) {
      const sent = await copies((await service.executeSchedule(await insert({ target_id: roster.id, format, recipients: JSON.stringify({ users: [admin.user.id], roles: ['care_manager'] }) }))).runId);
      const text = async (user: Ctx) => { const file = sent.get(user.user.id)!.file_path!; if (format === 'csv') return readFile(file, 'utf8'); const book = new ExcelJS.Workbook(); await book.xlsx.readFile(file); return JSON.stringify(book.worksheets.map((sheet) => sheet.getSheetValues())); };
      const names = async (user: Ctx) => [...new Set((await text(user)).match(/Zztest\d\d/g))].sort(); const all12 = Array.from({ length: 12 }, (_, i) => `Zztest${String(i + 1).padStart(2, '0')}`);
      expect(await names(cmA)).toEqual(all12.slice(0, 7)); expect(await names(cmB)).toEqual(all12.slice(7)); expect(await names(admin)).toEqual(all12);
      expect(await text(cmA)).not.toContain('Devon Caremanager');
    }

    // "Send only if there are rows": an empty report sends nothing.
    const emptyReport = await store.createReport(admin, { name: 'ZZTEST nothing', visibility: 'shared', definition: def({ object: 'episode', filters: [{ field: 'outreach_attempts', op: 'gt', value: 1000 }] }) });
    const quiet = await service.executeSchedule(await insert({ target_id: emptyReport.id, only_if_rows: true }));
    expect(quiet).toMatchObject({ status: 'skipped', message: '2 skipped' });

    // A threshold is measured on each person's own figure, and is told again only after that figure has gone back.
    const alerting = await insert({ alert: JSON.stringify({ measure: 'count', op: 'gte', value: 12 }) });
    const crossed = await service.executeSchedule(alerting); const crossedCopies = await copies(crossed.runId);
    expect(crossed).toMatchObject({ status: 'sent', message: '1 skipped' });
    expect(crossedCopies.get(admin.user.id)!.message).toMatch(/it is now 12/);
    expect(crossedCopies.get(cmA.user.id)).toMatchObject({ status: 'skipped', message: expect.stringMatching(/No alert.*7/) });
    const stateful = await again(alerting);
    expect(stateful.alert_state!.people).toEqual({ [admin.user.id]: true, [cmA.user.id]: false });
    const second = await service.executeSchedule(stateful);
    expect(second.status).toBe('skipped');
    expect((await copies(second.runId)).get(admin.user.id)!.message).toMatch(/already sent/);

    // A role as recipient means whoever has the role on the day.
    const byRole = await service.executeSchedule(await insert({ recipients: JSON.stringify({ roles: ['care_manager'] }) }));
    expect([...(await copies(byRole.runId)).keys()].sort()).toEqual([cmA.user.id, cmB.user.id].sort());

    // Sharing the report with administrators only takes it away from the care manager at the next run. The owner is told, once.
    const narrowed = await insert(); await store.updateReport(admin, saved.id, { sharedRoles: ['agency_admin'] });
    const before = (await notices(admin, '/reports/schedules')).length; const less = await service.executeSchedule(narrowed); const closed = (await copies(less.runId)).get(cmA.user.id)!;
    expect(less).toMatchObject({ status: 'sent', message: '1 without access' });
    expect(closed).toMatchObject({ status: 'no_access', file_path: null, message: 'The report is not shared with this person' });
    expect(await notices(cmA, `/reports/runs/${less.runId}`)).toHaveLength(0);
    const told = await notices(admin, '/reports/schedules');
    expect(told).toHaveLength(before + 1);
    expect(told.at(-1)!.body).toMatch(/Casey Caremanager: The report is not shared/);
    await service.executeSchedule(await again(narrowed));
    expect(await notices(admin, '/reports/schedules')).toHaveLength(before + 1);
    await store.updateReport(admin, saved.id, { sharedRoles: [] });

    // A role that may no longer download gets the notice without a file; one that may not open reports gets nothing.
    await db.query(`update role set permissions = array_remove(permissions, 'data.export') where agency_id = $1 and key = 'care_manager'`, [admin.agency.id]);
    expect((await copies((await service.executeSchedule(await insert())).runId)).get(cmA.user.id)).toMatchObject({ status: 'sent', file_path: null });
    await db.query(`update role set permissions = array_remove(permissions, 'reports.view') where agency_id = $1 and key = 'care_manager'`, [admin.agency.id]);
    expect((await copies((await service.executeSchedule(await insert())).runId)).get(cmA.user.id)).toMatchObject({ status: 'no_access', message: 'Role cannot open reports' });

    // A recipient who has left gets nothing. A schedule whose owner has left fails with a plain reason, and the people who manage roles hear of it.
    await db.query(`update membership set status = 'inactive' where agency_id = $1 and user_id = $2`, [admin.agency.id, cmB.user.id]);
    expect((await copies((await service.executeSchedule(await insert({ recipients: JSON.stringify({ users: [admin.user.id, cmB.user.id] }) }))).runId)).get(cmB.user.id)).toMatchObject({ status: 'no_access', message: 'No longer active' });
    const orphan = await service.executeSchedule(await insert({ owner_id: cmB.user.id }));
    expect(orphan).toMatchObject({ status: 'failed', message: expect.stringMatching(/no longer active/) });
    expect((await notices(admin, '/reports/schedules?tab=runs')).at(-1)!.body).toMatch(/take it over/);
  });

  it('builds the ECM provider summary for a period and labels it as internal', async () => {
    const summary = await service.ecmSummary(admin, { from: '2026-07-01', to: '2026-12-31' });
    expect(summary.label).toMatch(/not an official/);
    const section = (title: string) => summary.sections.find((s) => s.title.startsWith(title))!.result!;
    // Enrolled on or before Dec 31 and not closed before Jul 1: members 1 to 4, 8 and 9.
    expect(value(total(section('Members enrolled')))).toBe(6);
    expect(value(total(section('Enrollments')))).toBe(4);
    expect(value(total(section('Outreach attempts')))).toBe(6);
    expect(total(section('Members with at least one')).cells.total!.v).toEqual([3, 2, 6]);
    const closed = section('Closed cases');
    expect(value(rowOf(closed, '1 Member met care plan goals'))).toBe(2);
    expect(value(rowOf(closed, '4 Unable to connect after multiple attempts'))).toBe(1);
    const file = await service.exportEcmSummary(admin, { from: '2026-07-01', to: '2026-12-31' }, 'xlsx');
    expect(file.fileName).toBe('ecm-provider-summary-2026-07-01-to-2026-12-31.xlsx');
  });
});
