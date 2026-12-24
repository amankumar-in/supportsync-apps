// Who sees what in a report: agency totals for people without the records, related records, outreach attempts that count, and the referral way to enrollment.
// Every person here is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import type { ReportDefinition, ReportResult } from '../../src/modules/reports/types.js';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('reports for people without the records', () => {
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

  it('follows a referral to its enrollment, like the volume on the organization’s page', async () => {
    const item = library.LIBRARY_REPORTS.find((r) => r.key === 'referrals_by_organization')!; const r = await run.runReport(admin, item.definition, { details: false });
    expect(r.measures.map((m) => m.id)).toEqual(['total', 'accepted', 'conversion', 'decision_days', 'enrolled', 'enrolled_rate', 'enrollment_days', 'last']);
    const clinic = row(r, 'ZZTEST Clinic').v; expect(clinic.slice(0, 2)).toEqual([14, 12]); expect(clinic[2]).toBeCloseTo(85.7, 0); expect([clinic[4], ...clinic.slice(6)]).toEqual([11, 10, '2026-04-05']);
    const page = await (await import('../../src/modules/crm/partners.js')).partnerVolume(admin, org.id) as any; expect([page.count, page.accepted_rate, page.days_to_enrollment, page.last_referral]).toEqual([14, 86, 10, '2026-04-05']);
    // The referral that was sent out is not one that came in.
    expect(total(r).v[0]).toBe(17); expect(row(r, 'ZZTEST Shelter').v[4]).toBe(0);
  });

  it('gives a reader without the records the agency’s totals, small numbers left out, and never the records', async () => {
    expect(community.can('referral.view')).toBe(false); await store.getSettings(admin.agency.id); await library.installLibrary(admin.agency.id, null);
    const list = await store.listReports(community); const id = String(list.find((x) => x.library_key === 'referrals_by_organization')!.id); const saved = await store.getReport(community, id);
    const r = await service.runSaved(community, saved, { details: {} }); expect(r.totalsOnly).toBe(true); expect(r.details).toBeNull();
    // 14 and 3 with a total of 17: the total would give the small one away, so nothing but the enrolled and accepted of nobody else is safe.
    expect(r.rows.flatMap((x) => x.cells.total!.v)).not.toContain(3); expect(row(r, 'ZZTEST Shelter').s ?? row(r, 'ZZTEST Shelter').h?.includes(0)).toBeTruthy();
    // One total less another finds one person, so no period or filter of the reader's own.
    const narrowed = await service.runSaved(community, saved, { dashboard: { date: ['2026-04-01', '2026-04-30'] }, extraFilters: [{ field: 'status', op: 'eq', value: 'declined' }] }); expect(narrowed.rows).toEqual(r.rows); expect(narrowed.notApplied).toContain('date range');
    await expect(service.runSaved(community, saved, { drill: { rows: [null] } })).rejects.toThrow(/not the records/);
    // Somebody who may open every record gets the full report.
    const full = await service.runSaved(admin, saved, {}); expect(full.totalsOnly).toBeUndefined(); expect(total(full).v[0]).toBe(17);
  });

  it('is the same for everybody without the records, and an ordinary report still shows each person only their own', async () => {
    const totals = await save('totals', { object: 'referral', rows: [{ field: 'status' }] }, 'totals'); const own = await save('own', { object: 'referral', rows: [{ field: 'status' }] }, 'internal');
    expect((await service.runSaved(manager, totals)).rows).toEqual((await service.runSaved(community, totals)).rows);
    expect((await service.runSaved(manager, own)).recordCount).toBe(0); await expect(service.runSaved(community, own)).rejects.toThrow(/does not allow you/);
  });

  it('refuses what would name a person, and only somebody who sees everything decides', async () => {
    const check = (d: Partial<ReportDefinition> & { object: string }, ctx = admin) => service.checkAudience(ctx, def(d), 'totals');
    await expect(check({ object: 'referral', rows: [{ field: 'person_last_name' }] })).rejects.toThrow(/free text/); await expect(check({ object: 'referral', rows: [{ field: 'member_id' }] })).rejects.toThrow(/single records/);
    await expect(check({ object: 'member', rows: [{ field: 'date_of_birth', grain: 'month' }] })).rejects.toThrow(/use years/); await expect(check({ object: 'referral', rows: [{ field: 'received_at', grain: 'day' }] })).rejects.toThrow(/months, quarters/);
    await expect(check({ object: 'member', calcs: [{ id: 'who', label: 'Who', formula: 'CONCAT([first_name], [last_name])' }], rows: [{ field: 'calc:who' }] })).rejects.toThrow(/free text/);
    await expect(check({ object: 'member', calcs: [{ id: 'age', label: 'Age', formula: 'AGE([date_of_birth])' }], rows: [{ field: 'calc:age' }] })).rejects.toThrow(/ranges/);
    await expect(check({ object: 'referral' })).rejects.toThrow(/Group the report/); await expect(check({ object: 'referral', filters: [{ field: 'owner_id', op: 'in', value: ['me'] }], rows: [{ field: 'status' }] })).rejects.toThrow(/“me”/);
    await expect(check({ object: 'referral', rows: [{ field: 'status' }] }, manager)).rejects.toThrow(/open all of the records/); await expect(check({ object: 'referral', rows: [{ field: 'status' }, { field: 'received_at', grain: 'month' }] })).resolves.toBeUndefined();
  });

  it('counts a corrected attempt once, as it was corrected, and leaves out mailings and contacts without consent', async () => {
    const [first] = await db.query<{ id: string; member_id: string }>(`select id, member_id from o_episode where agency_id = $1 and enrolled_on = '2026-03-15' limit 1`, [admin.agency.id]); const add = (more: Record<string, unknown>) => make('outreach_attempt', { member_id: first!.member_id, episode_id: first!.id, attempted_at: '2026-03-10T18:00:00Z', method: 'phone', outcome: 'no_answer', ...more });
    const wrong = await add({}); await add({ corrects_id: wrong.id, outcome: 'reached', method: 'in_person' }); await add({ method: 'mass' }); const refused = await add({}); await db.query(`update o_outreach_attempt set not_billable_reason = 'no_contact_consent' where id = $1`, [refused.id]); await add({ method: 'text', outcome: 'declined' });
    const item = library.LIBRARY_REPORTS.find((r) => r.key === 'outreach_attempts_success')!; const r = await run.runReport(admin, item.definition, { details: false });
    expect(total(r).v).toEqual([2, 2, 100]); expect(r.rows.filter((x) => !x.total).map((x) => x.keys[0]).sort()).toEqual(['in_person', 'text']);
    // The same number as on the case and in the report to the plan.
    const { outreachMade } = await import('../../src/modules/programs/outreach.js'); expect((await outreachMade(db.query, admin.agency.id, first!.id)).n).toBe(2);
    const { FIGURES } = await import('../../src/modules/reports/required-figures.js'); const args = [admin.agency.id, '2026-03-01', '2026-03-31', null];
    expect(await db.query(FIGURES.outreach!.sql('attempts'), args)).toHaveLength(2); expect(await db.query(FIGURES.outreach!.sql('reached'), args)).toHaveLength(1);
    const summary = await service.ecmSummary(admin, { from: '2026-03-01', to: '2026-03-31' }); const attempts = summary.sections.find((s) => s.title === 'Outreach attempts by method and outcome')!; expect(total(attempts.result!).v[0]).toBe(2);
  });

  it('counts, totals and filters by related records, with the reader’s own access to them', async () => {
    const related = [{ id: 'cases', label: 'Episodes', object: 'episode', via: 'referral_id', fn: 'count' as const }, { id: 'open', label: 'Open since April', object: 'episode', via: 'referral_id', fn: 'count' as const, filters: [{ field: 'enrolled_on', op: 'gte', value: '2026-04-01' }] }];
    const base = { object: 'referral', filters: [{ field: 'direction', op: 'eq', value: 'in' }], related };
    const count = async (more: Partial<ReportDefinition>, ctx = admin) => total(await run.runReport(ctx, def({ ...base, ...more }), { details: false })).v;
    expect(await count({ filters: [...base.filters, { field: 'rel:cases', op: 'with' }] })).toEqual([11]); expect(await count({ filters: [...base.filters, { field: 'rel:open', op: 'without' }] })).toEqual([15]); expect(await count({ filters: [...base.filters, { field: 'rel:open', op: 'gte', value: 1 }] })).toEqual([2]);
    expect(await count({ measures: [{ id: 's', fn: 'sum', field: 'rel:cases' }] })).toEqual([11]);
    const listed = await run.runReport(admin, def({ ...base, columns: [{ field: 'number' }, { field: 'rel:cases' }] }), { details: {} }); expect(listed.details!.rows.filter((x) => x.values[1] === 1)).toHaveLength(11);
    // Same role without episodes: refused, not counted as none.
    await expect(run.runReport({ ...admin, can: (p) => p !== 'episode.view' }, def({ ...base, filters: [{ field: 'rel:cases', op: 'without' }] }), { details: false })).rejects.toThrow(/cannot see episodes/);
    await expect(run.runReport(admin, def({ ...base, related: [{ ...related[0]!, via: 'member_id' }], filters: [{ field: 'rel:cases', op: 'with' }] }), { details: false })).rejects.toThrow(/not linked/);
  });

  it('the ready-made library filters only by values that exist in the lists', async () => {
    const { getObject, getPicklist } = await import('../../src/platform/registry.js'); const { LIBRARY_REPORTS, LIBRARY_DASHBOARDS } = await import('../../src/modules/reports/library.js');
    const definitions = [...LIBRARY_REPORTS.map((r) => [r.key, r.definition] as const), ...LIBRARY_DASHBOARDS.flatMap((d) => d.definition.widgets.filter((w) => w.definition).map((w) => [`${d.key}: ${w.title}`, w.definition!] as const))];
    const wrong: string[] = []; let checked = 0;
    for (const [key, def] of definitions) for (const [start, filter] of [...def.filters, ...def.measures.flatMap((m) => m.filters ?? [])].map((x) => [def.object, x] as const).concat((def.related ?? []).flatMap((r) => (r.filters ?? []).map((x) => [r.object, x] as const)))) {
      let object = getObject(start); const parts = filter.field.split('.'); for (const part of parts.slice(0, -1)) object = getObject(object?.fields.find((x) => x.key === part)?.ref ?? '');
      const list = object?.fields.find((x) => x.key === parts.at(-1))?.picklist; if (!list || filter.op === 'relative') continue;
      const known = getPicklist(list)?.options.map((o: any) => o.value); if (!known) continue;
      for (const v of [filter.value].flat()) if (v !== undefined && v !== null && v !== 'me') { checked += 1; 
        // Reaches the list with the consent work of the members area; the shared count already asks for it.
        if (v !== 'no_contact_consent' && !known.includes(v)) wrong.push(`${key}: ${filter.field} ${String(v)}`); }
    }
    expect(checked).toBeGreaterThan(60); expect(wrong).toEqual([]);
  });

  it('defines each metric once, says how it is counted, and lets the agency add its own in versions', async () => {
    const { runAction } = await import('../../src/platform/actions.js'); const metrics = await import('../../src/modules/reports/metrics.js'); const listed = (await runAction(admin, 'list_metrics', {})) as any;
    expect(new Set(listed.metrics.map((m: any) => m.name)).size).toBe(listed.metrics.length); expect(listed.uncounted.every((u: any) => u.why)).toBe(true);
    for (const m of listed.metrics) { const r = await run.runReport(admin, m.definition, { details: false }); expect(r.missing, m.key).toBeUndefined(); expect(r.warnings, m.key).toEqual([]); }
    const rate = listed.metrics.find((m: any) => m.key === 'reach_rate'); const main = rate.how.measures.at(-1); expect(main).toMatchObject({ what: 'Reached ÷ Outreach attempts', out_of: { label: 'Outreach attempts' }, metric: { basis_label: 'SupportSync', version: 2, newer: false } }); expect(main.top.only[0]).toContain('Outcome is any of Reached'); expect(rate.how).toMatchObject({ records: 'Outreach attempts', period: 'Date and time' }); expect(JSON.stringify(rate.how)).not.toMatch(/rel:|calc:|not_billable/);
    const body = { measures: [{ id: 'n', fn: 'count', label: 'Declined referrals' }], filters: [{ field: 'status', op: 'eq', value: 'declined' }], date: 'received_at' };
    const made = (await runAction(admin, 'save_metric', { key: null, name: 'ZZTEST declined', means: 'Referrals declined.', object: 'referral', body })) as any; expect(made.version).toBe(1);
    await expect(runAction(admin, 'save_metric', { key: null, name: 'Reach rate', means: 'x', object: 'referral', body })).rejects.toThrow(/“Reach rate” already exists/); await expect(runAction(admin, 'save_metric', { key: null, name: 'ZZTEST broken', means: 'x', object: 'referral', body: { measures: [{ id: 'n', fn: 'sum', field: 'nowhere' }] } })).rejects.toThrow();
    const old = metrics.metricReport((await metrics.agencyMetrics(admin.agency.id))[0]!); expect((await runAction(admin, 'save_metric', { key: made.key, name: 'ZZTEST declined', means: 'Referrals declined or withdrawn.', object: 'referral', body }) as any).version).toBe(2);
    // A report made before the change keeps its version and says that there is a newer one.
    expect((await metrics.howCounted(admin, old)).measures[0]!.metric).toMatchObject({ version: 1, newer: true, basis_label: 'Agency-defined' }); expect(await metrics.metricVersions(admin.agency.id, old)).toEqual([{ key: made.key, name: 'ZZTEST declined', version: 2, basis: 'agency' }]);
    await expect(runAction(manager, 'save_metric', { key: null, name: 'ZZTEST no', means: 'x', object: 'referral', body })).rejects.toThrow();
  });

  it('gives the base of a rate or an average, inside the agency only, and hides what rests on a few people', async () => {
    const d = def({ object: 'referral', filters: [{ field: 'direction', op: 'eq', value: 'in' }], rows: [{ field: 'origin' }], related: [{ id: 'enrolled', label: 'Enrollment date', object: 'episode', via: 'referral_id', fn: 'min', field: 'enrolled_on', filters: [{ field: 'enrolled_on', op: 'gte', value: '2026-04-01' }] }], calcs: [{ id: 'd', label: 'Days', formula: 'DATEDIFF([rel:enrolled], [received_at])' }],
      measures: [{ id: 'all', fn: 'count', label: 'All' }, { id: 'days', fn: 'avg', field: 'calc:d', label: 'Average days' }, { id: 'ok', fn: 'count', label: 'Accepted', filters: [{ field: 'status', op: 'eq', value: 'converted' }] }, { id: 'rate', fn: 'formula', formula: 'ok / all * 100', format: 'percent', label: 'Rate' }] });
    const inside = await run.runReport(admin, d, { details: false }); expect(inside.measures.map((m) => m.base)).toEqual([undefined, 'records', undefined, 'All']); expect(row(inside, 'Provider').b).toEqual([null, 2, null, 14]);
    // Two of the fourteen have the date, so the average is about two people.
    const out = await run.runReport(admin, d, { details: false, suppress: 11 }); expect(JSON.stringify(out.rows)).not.toContain('"b"'); expect(total(out).v[0]).toBe(17); expect(total(out).v[1]).toBeNull(); expect(total(out).h).toContain(1);
  });

  it('marks a column whose field is gone and opens the rest; a filter that is gone stops the report', async () => {
    const r = await run.runReport(admin, def({ object: 'referral', columns: [{ field: 'number' }, { field: 'no_such_field', label: 'Old field' }] }), { details: {} }); expect(r.details!.columns[1]).toMatchObject({ label: 'Old field', broken: true }); expect(r.details!.rows[0]!.values[0]).toBeTruthy(); expect(r.warnings[0]).toContain('Old field');
    await expect(run.runReport(admin, def({ object: 'referral', filters: [{ field: 'no_such_field', op: 'eq', value: 'x' }] }), { details: {} })).rejects.toThrow(/not a field/);
  });

  it('lets only the copy that a second person approved leave, and that copy never changes', async () => {
    const release = await import('../../src/modules/reports/release.js'); const { runAction } = await import('../../src/platform/actions.js'); const { readFile, writeFile } = await import('node:fs/promises'); const { blobPath } = await import('../../src/modules/documents/storage.js');
    const report = await save('referrals for the plan', { object: 'referral', filters: [{ field: 'direction', op: 'eq', value: 'in' }], rows: [{ field: 'origin' }], measures: [{ id: 'n', fn: 'count', label: 'Referrals' }], dashboardFields: { date: 'received_at' } }, 'outside');
    const ask = (more: Record<string, unknown> = {}) => release.requestRelease(admin, report, { recipient: 'ZZTEST Health Plan', purpose: 'Quarterly partner meeting', ...more } as any);
    await expect(ask()).rejects.toThrow(/written approval/); await expect(runAction(manager, 'record_outside_sharing_approval', { approved_by: 'Dr. ZZTEST', approved_on: '2026-01-05', method: 'small_numbers' })).rejects.toThrow();
    await runAction(privacy, 'record_outside_sharing_approval', { approved_by: 'ZZTEST Director', approved_on: '2026-01-05', method: 'small_numbers' });
    await expect(service.exportReport(admin, report, 'pdf')).rejects.toThrow(/approved copy/); await expect(ask({ purpose: 'About ZZTEST Reader3 and others' })).rejects.toThrow(/name of a member/);
    const one = await ask({ date: ['2026-01-01', '2026-12-31'] }); const id = String(one.id); await expect(ask()).rejects.toThrow(/already waiting/); await expect(release.releasedFile(admin, id, 'pdf')).rejects.toThrow(/has to approve/);
    const seen = (await runAction(privacy, 'show_report_release', { id })) as any; expect(seen.copy.practice).toBe(true); expect(seen.copy.left_out.length).toBeGreaterThan(0); expect(JSON.stringify(seen.copy.result.rows)).not.toContain('[3]'); expect(JSON.stringify(seen)).not.toMatch(/pdf_path/); expect(seen.may_not_decide).toBeNull();
    // Whoever built it or asked for it can't approve it.
    await expect(release.decideRelease(admin, id, { approve: true })).rejects.toThrow(/someone else/); await expect(release.decideRelease(manager, id, { approve: true })).rejects.toThrow(/cannot approve/); await expect(engine.updateRecord(admin, 'report_release', id, { status: 'approved' })).rejects.toThrow(/its own page/); await release.decideRelease(privacy, id, { approve: true });
    const first = await release.releasedFile(admin, id, 'xlsx'); const [copy] = await db.query<{ data_path: string }>(`select data_path from report_release_copy where release_id = $1`, [id]);
    // Two more referrals arrive. The released copy stays; the next copy leaves out the numbers that the first one would give away.
    for (let i = 0; i < 2; i += 1) await make('referral', { direction: 'in', status: 'declined', program_id: ecm.id, received_at: '2026-05-05T20:00:00Z', origin: 'provider', person_first_name: 'ZZTEST', person_last_name: `Later${i}` });
    expect((await release.releasedFile(admin, id, 'xlsx')).buffer.equals(first.buffer)).toBe(true); const two = await ask({ date: ['2026-01-01', '2026-12-31'] }); const next = (await runAction(privacy, 'show_report_release', { id: String(two.id) })) as any;
    expect(next.copy.left_out.some((x: any) => x.reason === 'differencing')).toBe(true); expect(next.copy.cautions.join(' ')).toMatch(/earlier released copy/); expect(JSON.stringify(next.copy.result.rows)).not.toContain('[19]'); expect(next.history).toHaveLength(2);
    // Another period has other people in it.
    const three = await ask({ date: ['2025-01-01', '2025-12-31'], recipient: 'ZZTEST County' }); expect(((await runAction(privacy, 'show_report_release', { id: String(three.id) })) as any).copy.left_out.some((x: any) => x.reason === 'differencing')).toBe(false);
    await runAction(admin, 'withdraw_report_release', { id: String(three.id) }); await expect(release.decideRelease(privacy, String(three.id), { approve: true })).rejects.toThrow(/already been decided/);
    // A file that somebody changed on the disk is not given out.
    const at = blobPath(admin.agency.id, copy!.data_path.slice('blob:'.length)); await writeFile(at, Buffer.concat([await readFile(at), Buffer.from('x')])); await expect(release.releasedFile(admin, id, 'xlsx')).rejects.toThrow(/no longer matches/);
  });
});
