// The figures of required reports against a count by hand: a health plan or the state acts on these numbers. Every person here is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('required reports', () => {
  let db: typeof import('../../src/db/client.js'); let engine: typeof import('../../src/platform/engine.js'); let required: typeof import('../../src/modules/reports/required.js'); let figures: typeof import('../../src/modules/reports/required-figures.js');
  let service: typeof import('../../src/modules/reports/service.js'); let admin: Ctx; let second: Ctx; let ecm: any; let other: any; let plan: any; let plan2: any; let n = 0;
  const make = async (object: string, data: Record<string, unknown>): Promise<any> => engine.createRecord(admin, object, data, { system: true, skipHooks: true, incomplete: true } as any);
  const act = async (name: string, input: Record<string, unknown>, ctx = admin) => (await import('../../src/platform/actions.js')).runAction(ctx, name, input) as Promise<any>;
  const person = () => { n += 1; return make('member', { first_name: 'ZZTEST', last_name: `Figure${n}`, status: 'active' }); };
  /** A case with its notes: [date, more]. */
  const kase = async (e: Record<string, unknown>, notes: Array<[string, Record<string, unknown>?]> = []) => {
    const m = await person(); const made = await make('episode', { member_id: m.id, program_id: ecm.id, payer_id: plan.id, stage: 'enrolled', ...e });
    for (const [on, more] of notes) await make('note', { member_id: m.id, episode_id: made.id, program_id: made.program_id, type: 'care_coordination', service_date: on, status: 'signed', contact_method: 'phone', ...more });
    return { m, e: made };
  };
  const tries = async (k: any, list: Array<[string, string, Record<string, unknown>?]>) => { for (const [on, outcome, more] of list) await make('outreach_attempt', { member_id: k.m.id, episode_id: k.e.id, attempted_at: `${on}T20:00:00Z`, method: 'phone', outcome, ...more }); };
  const Q1 = { from: '2026-01-01', to: '2026-03-31' };

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await import('../../src/objects/index.js'); db = await import('../../src/db/client.js'); await (await import('../../src/db/migrate.js')).runMigrations(); await (await (await import('../../src/app.js')).buildApp()).close();
    engine = await import('../../src/platform/engine.js'); required = await import('../../src/modules/reports/required.js'); figures = await import('../../src/modules/reports/required-figures.js'); service = await import('../../src/modules/reports/service.js');
    const { createAgency, addUserToAgency } = await import('../../src/lib/agencies.js'); const store = await import('../../src/modules/reports/store.js'); const slug = `zztest-required-${Date.now()}`; const agency = await createAgency({ name: 'ZZTEST Required', slug, timezone: 'America/Los_Angeles' });
    const user = async (role: string, name: string) => (await store.ctxForUser(agency.id, await addUserToAgency({ agencyId: agency.id, roleId: agency.roles[role]!, name, email: `${name.split(' ')[0]!.toLowerCase()}@${slug}.test`, password: 'violet-Harbor-lamp-1!' })))!;
    admin = await user('agency_admin', 'Avery Admin'); second = await user('agency_admin', 'Sam Second');
    ecm = await make('program', { name: 'ZZTEST ECM', type: 'ecm', status: 'active' }); other = await make('program', { name: 'ZZTEST Supports', type: 'cs', status: 'active' }); plan = await make('payer', { name: 'ZZTEST Plan' }); plan2 = await make('payer', { name: 'ZZTEST Second Plan' });

    // A: enrolled Jan 10. Two services, one in person with the member. Not services: supervision, a no-show, a draft, a contact before enrollment that is not billed and one after the quarter.
    await kase({ enrolled_on: '2026-01-10' }, [['2026-01-10', { contact_method: 'in_person' }], ['2026-02-02'], ['2026-02-03', { type: 'supervision' }], ['2026-02-04', { encounter_status: 'no_show' }], ['2026-02-05', { status: 'draft' }], ['2026-01-05', { billable: false }], ['2026-04-02']]);
    // B: enrolled last year, closed Feb 15. One visit with a relative only, which is no service with the member; a note after the closing.
    await kase({ enrolled_on: '2025-06-01', closed_on: '2026-02-15', stage: 'closed', closure_reason: '1' }, [['2026-02-10', { contact_method: 'in_person', member_present: false }], ['2026-03-01']]);
    // C: enrolled, no service. D: closed before the quarter. E: another plan. F: not ECM.
    await kase({ enrolled_on: '2026-03-31' }); await kase({ enrolled_on: '2025-01-01', closed_on: '2025-12-31', stage: 'closed', closure_reason: '1' }, [['2025-12-01']]);
    await kase({ enrolled_on: '2026-01-02', payer_id: plan2.id }, [['2026-01-20']]); await kase({ enrolled_on: '2026-01-02', program_id: other.id }, [['2026-01-21']]);
    // G: outreach only: two attempts, one corrected; reached. H: tried once, no answer, then closed without enrolling. I: assigned, nobody tried.
    const g = await kase({ stage: 'outreach', assigned_on: '2026-01-15' }); await tries(g, [['2026-01-20', 'no_answer'], ['2026-02-20', 'reached'], ['2026-02-21', 'reached', { method: 'mass' }], ['2026-04-20', 'reached']]);
    const [wrong] = await db.query<{ id: string }>(`select id from o_outreach_attempt where member_id = $1 and outcome = 'no_answer'`, [g.m.id]); await tries(g, [['2026-01-20', 'left_message', { corrects_id: wrong!.id }]]);
    const h = await kase({ stage: 'closed', assigned_on: '2026-02-01', closed_on: '2026-03-15', closure_reason: '4' }); await tries(h, [['2026-02-10', 'no_answer']]);
    await kase({ stage: 'outreach', assigned_on: '2026-03-20' });
  }, 180_000);
  afterAll(async () => { await db?.pool.end(); });

  it('counts ECM services like a person with the charts would', async () => {
    expect(await figures.figuresFor(admin, 'services', { ...Q1, payerId: plan.id })).toEqual({ members: 3, served: 1, contacts: 2, in_person: 1, closed: 1 });
    expect(await figures.figuresFor(admin, 'services', { ...Q1, payerId: null })).toEqual({ members: 4, served: 2, contacts: 3, in_person: 1, closed: 1 });
    // The note that is not signed is named as open work, the supervision note is not.
    expect(await figures.gapsFor(admin, 'services', { ...Q1, payerId: plan.id })).toMatchObject([{ text: '1 note is not signed' }]);
  });

  it('counts outreach the same way, and every figure lists as many rows as it counts', async () => {
    // Assigned in the quarter: G, H and I, and A and C, whose cases were open before they enrolled.
    const o = await figures.figuresFor(admin, 'outreach', { ...Q1, payerId: plan.id }); expect(o).toMatchObject({ assigned: 5, tried: 2, attempts: 3, reached: 1, enrolled: 2, no_contact: 2 });
    for (const set of ['outreach', 'services']) for (const row of figures.FIGURES[set]!.rows) expect((await figures.figureRows(admin, set, row.key, { ...Q1, payerId: plan.id })).length, row.key).toBe((await figures.figuresFor(admin, set, { ...Q1, payerId: plan.id }))[row.key]);
  });

  it('the ECM summary has the same members, and leaves other programs out', async () => {
    const s = await service.ecmSummary(admin, { ...Q1, payerId: plan.id }); const total = (title: string) => s.sections.find((x) => x.title === title)!.result!.rows.find((x) => x.total)!.cells.total!.v; expect(s.sections.map((x) => x.error)).toEqual(s.sections.map(() => null));
    expect(total('Members enrolled')[0]).toBe(3); expect(total('Members with at least one outreach attempt')).toEqual([2, 1, 3]); expect(total('Enrollments')).toEqual([2, 2]); expect(total('Closed cases by reason')).toEqual([2, 1, 2]);
    const all = await service.ecmSummary(admin, Q1); expect(all.sections[0]!.result!.rows.find((x) => x.total)!.cells.total!.v[0]).toBe(4);
  });

  it('a report that is written once counts the period it covers, and a changed schedule leaves no empty period behind', async () => {
    const base = { name: 'ZZTEST One review', goes_to: 'ZZTEST Plan', payer_id: plan.id, figures: 'services', every: 'once', confirmed: false, sections: [{ key: 'summary', label: 'Summary' }] }; const due = { kind: 'date', date: '2026-05-15' };
    await expect(act('save_required_report', { ...base, due })).rejects.toThrow(/Period is required/); await expect(act('save_required_report', { ...base, due: { ...due, from: '2026-03-31', to: '2026-01-01' } })).rejects.toThrow(/starts after/);
    const { id } = await act('save_required_report', { ...base, due: { ...due, ...Q1 } }); const mine = async () => { const l = await act('list_required_reports', {}); return [...l.due, ...l.sent].filter((x: any) => x.name === 'ZZTEST One review'); };
    const [line] = await mine(); expect(line).toMatchObject({ period: 'Jan to Mar 2026', due: '2026-05-15' }); const open = await act('get_required_report', { id: line.key }); expect(open.figures.rows.find((x: any) => x.key === 'members').now).toBe(3);
    await act('save_required_report', { ...base, id, due: { ...due, from: '2026-02-10', to: '2026-03-31' } }); expect((await mine()).map((x: any) => x.period)).toEqual(['Feb 10, 2026 to Mar 31, 2026']);
  });

  it('is approved by a second person, does not change after that, and shows the day it was sent', async () => {
    const { id } = await act('save_required_report', { name: 'ZZTEST Quarter', goes_to: 'ZZTEST Plan', payer_id: plan.id, figures: 'services', every: 'quarter', due: { kind: 'days_after', days: 30 }, confirmed: false, sections: [{ key: 'summary', label: 'Summary' }], starts_on: '2026-01-01' });
    const [p] = await db.query<{ id: string }>(`select id from required_report_period where report_id = $1 and period_start = '2026-01-01'`, [id]); await expect(act('send_required_report_for_approval', { id: p!.id })).rejects.toThrow(/Summary is empty/);
    await act('save_required_report_text', { id: p!.id, section: 'summary', text: 'We served {{served}} members.' }); await act('send_required_report_for_approval', { id: p!.id });
    await kase({ enrolled_on: '2026-01-03' }, [['2026-01-04']]); expect((await act('get_required_report', { id: p!.id })).figures.rows.find((x: any) => x.key === 'served').now).toBe(1);
    await expect(act('decide_required_report', { id: p!.id, approve: true })).rejects.toThrow(/The preparer can’t approve their own report/); await act('decide_required_report', { id: p!.id, approve: true }, second);
    await expect(act('record_required_report_sent', { id: p!.id, sent_on: '2026-04-20', how: 'portal' })).rejects.toThrow(/Proof is required/); await act('record_required_report_sent', { id: p!.id, sent_on: '2026-04-20', how: 'portal', reference: 'ZZ-100' }); expect((await act('list_required_reports', {})).sent.find((x: any) => x.key === p!.id)).toMatchObject({ sent_on: '2026-04-20', status: { text: 'Sent' } });
    // The fixed copy of the approved version is on the page.
    const one = await act('get_required_report', { id: p!.id }); expect(one.sent).toMatchObject({ on: '2026-04-20', proof: 'ZZ-100' }); expect(one.copy_id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('holds back a report whose figures do not pass its checks, and makes the file the receiver asked for from the approved version', async () => {
    const outreach = { name: 'ZZTEST Outreach file', goes_to: 'ZZTEST Plan', payer_id: plan.id, figures: 'outreach', every: 'quarter', due: { kind: 'days_after', days: 30 }, confirmed: false, sections: [{ key: 'summary', label: 'Summary' }], starts_on: '2026-01-01' };
    const columns = [{ header: 'NPI', from: 'npi', required: true }, { header: 'Start', from: 'period_start' }, { header: 'Assigned', from: 'figure', key: 'assigned' }, { header: 'Summary', from: 'section', key: 'summary' }, { header: 'Version', from: 'text', key: '=1' }];
    const layout = { format: 'csv', rows: 'report', dates: 'YYYYMMDD', name: 'ECM_{period}', columns };
    await expect(act('save_required_report', { ...outreach, checks: [{ figure: 'served', compare: 'at_most', other: 'assigned' }] })).rejects.toMatchObject({ fields: [{ path: 'checks' }] });
    await expect(act('save_required_report', { ...outreach, layout: { ...layout, columns: [{ header: 'X', from: 'section', key: 'gone' }] } })).rejects.toMatchObject({ fields: [{ path: 'layout' }] });
    const { id } = await act('save_required_report', { ...outreach, checks: [{ figure: 'tried', compare: 'at_most', other: 'assigned' }, { figure: 'reached', compare: 'at_least', number: 500 }], layout });
    const [p] = await db.query<{ id: string }>(`select id from required_report_period where report_id = $1 and period_start = '2026-01-01'`, [id]); await act('save_required_report_text', { id: p!.id, section: 'summary', text: 'Tried {{tried}}, "all" told.' });
    const failed = (await act('get_required_report', { id: p!.id })).todo.filter((t: any) => t.key.startsWith('check:')); expect(failed.map((t: any) => t.text)).toEqual(['Members reached (1) can’t be less than 500']);
    await expect(act('send_required_report_for_approval', { id: p!.id })).rejects.toThrow(/can’t be less than 500/); await expect(required.requiredReportFile(admin, p!.id)).rejects.toThrow(/after the report is approved/);
    // A change of the rule is on the history of the setup, in words.
    await act('save_required_report', { ...outreach, id, checks: [{ figure: 'tried', compare: 'at_most', other: 'assigned' }], layout }); const [change] = await db.query<any>(`select before, after from setup_change where kind = 'required_report' and item = $1 order by number desc limit 1`, [id]);
    expect([change.before.checks, change.after.checks]).toEqual(['Members with at least one attempt can’t be more than Members assigned for outreach; Members reached can’t be less than 500', 'Members with at least one attempt can’t be more than Members assigned for outreach']);
    await act('send_required_report_for_approval', { id: p!.id }); await act('decide_required_report', { id: p!.id, approve: true }, second);
    await expect(required.requiredReportFile(admin, p!.id)).rejects.toThrow('The file needs NPI. It is empty.'); await db.query(`update agency set npi = '1234567893' where id = $1`, [admin.agency.id]);
    // A later change of the layout does not touch what was approved.
    await act('save_required_report', { ...outreach, id, layout: { ...layout, columns: columns.slice(0, 1) } }); const f = await required.requiredReportFile(admin, p!.id); expect(f.name).toBe('ECM_Jan-to-Mar-2026.csv');
    const [head, line] = f.bytes.toString().replace(/^\uFEFF/, '').trim().split(/\r?\n/); expect(head).toBe('NPI,Start,Assigned,Summary,Version'); expect(line).toContain('1234567893,20260101,5,"Tried 2, ""all"" told."'); expect(line).not.toMatch(/,=1$/);
    expect((await act('get_required_report', { id: p!.id })).file).toBe('csv');
  });

  it('counts justice-involved ECM after release as ECM, care before release not, and a member with two cases once', async () => {
    const after = await make('program', { name: 'ZZTEST After release', type: 'reentry', status: 'active' }); const before = await make('program', { name: 'ZZTEST Before release', type: 'prerelease', status: 'active' }); const plan3 = await make('payer', { name: 'ZZTEST Third Plan' });
    // J: an ECM case and an after-release case, one service in each. K: after release only, no service. L: before release only.
    const j = await kase({ enrolled_on: '2026-01-12', payer_id: plan3.id }, [['2026-01-13']]); const again = await make('episode', { member_id: j.m.id, program_id: after.id, payer_id: plan3.id, stage: 'enrolled', enrolled_on: '2026-02-01' });
    await make('note', { member_id: j.m.id, episode_id: again.id, program_id: after.id, type: 'care_coordination', service_date: '2026-02-02', status: 'signed', contact_method: 'in_person' });
    await kase({ enrolled_on: '2026-02-10', payer_id: plan3.id, program_id: after.id }); await kase({ enrolled_on: '2026-02-11', payer_id: plan3.id, program_id: before.id }, [['2026-02-12']]);
    const span = { ...Q1, payerId: plan3.id }; expect(await figures.figuresFor(admin, 'services', span)).toEqual({ members: 2, served: 1, contacts: 2, in_person: 1, closed: 0 }); expect(await figures.figuresFor(admin, 'outreach', span)).toMatchObject({ enrolled: 2 });
    const s = await service.ecmSummary(admin, span); expect(s.sections.find((x) => x.title === 'Members enrolled')!.result!.rows.find((x) => x.total)!.cells.total!.v).toEqual([2, 3]);
  });

  it('moves a last business day off the agency’s holiday', async () => {
    expect(required.dueOf({ kind: 'last_business_day' }, '2027-05-31')).toBe('2027-05-31');
    const { agencySetup } = await import('../../src/modules/workflow/store.js'); const own = (await agencySetup(admin.agency.id)).calendar; expect(required.dueOf({ kind: 'last_business_day' }, '2027-05-31', own)).toBe('2027-05-28');
  });
});
