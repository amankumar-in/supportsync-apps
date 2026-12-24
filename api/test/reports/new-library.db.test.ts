// Every ready-made report runs for the agency's administrator without a warning or a missing field, and the reports of the front desk, the plan forms and the member list agree with the records.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ReportResult } from '../../src/modules/reports/types.js';
import { billingAgency } from '../billing/agency.js';

const url = process.env.TEST_REPORTS_DATABASE_URL ?? process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('the library of ready-made reports', () => {
  let b: Awaited<ReturnType<typeof billingAgency>>; let run: typeof import('../../src/modules/reports/run.js'); let library: typeof import('../../src/modules/reports/library.js');
  const report = (key: string, dashboard?: any) => run.runReport(b.ctx, library.libraryReport(key)!.definition, { details: { page: 1, pageSize: 100 }, dashboard } as any);
  const episode = (memberId: string) => b.make('episode', { member_id: memberId, program_id: b.program.id, payer_id: b.payer.id, stage: 'enrolled', enrolled_on: '2026-10-01' });
  const totals = (r: ReportResult): Record<string, unknown> => { const row = r.rows.find((x) => x.total) ?? r.rows[0]; return Object.fromEntries(r.measures.map((m, i) => [m.id, row?.cells.total?.v[i] ?? null])); };

  beforeAll(async () => {
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await (await (await import('../../src/app.js')).buildApp()).close(); b = await billingAgency(url!); run = await import('../../src/modules/reports/run.js'); library = await import('../../src/modules/reports/library.js');
  }, 240_000);
  afterAll(async () => { await b?.end(); });

  it('runs every one of them, with every filter it offers', async () => {
    // The reports about the audit trail ask everybody for a reason first.
    await (await import('../../src/platform/actions.js')).runAction(b.ctx, 'open_audit_log', { reason: 'ZZTEST library check' });
    // The reports on the audit log open after a reason, like the log itself.
    await (await import('../../src/platform/actions.js')).runAction(b.ctx, 'open_audit_log', { reason: 'ZZTEST check of the reports' });
    const wrong: string[] = [];
    for (const r of library.LIBRARY_REPORTS) {
      try {
        const result = await run.runReport(b.ctx, r.definition, { details: { page: 1, pageSize: 5 } } as any);
        if (result.missing || result.warnings?.length) wrong.push(`${r.key}: ${result.missing ?? ''} ${(result.warnings ?? []).join(' | ')}`);
        for (const p of r.definition.prompts ?? []) await run.runReport(b.ctx, r.definition, { details: false, dashboard: { asks: [{ field: p.field, op: 'is_not_empty' }] } } as any);
      } catch (error) { wrong.push(`${r.key}: ${(error as Error).message}`); }
    }
    expect(wrong).toEqual([]);
  }, 240_000);

  it('names what is missing on an enrollment, and each part leads to a field that can be filled in', async () => {
    const m = await b.member({ auth: false }); await b.sql(`update o_member set county = null where id = $1`, [m.member.id]); const e = await episode(m.member.id); const { getObject } = await import('../../src/platform/registry.js');
    const r = await report('enrollment_details_missing'); const row = r.details!.rows.find((x) => x.id === e.id)!; const column = r.details!.columns.find((c) => c.fill)!; const at = r.details!.columns.indexOf(column);
    expect(String(row.values[at])).toContain('County.'); const member = r.details!.columns.find((c) => c.field === 'member_id')!; expect(row.links[member.id]).toEqual({ object: 'member', id: m.member.id });
    const formula = library.libraryReport('enrollment_details_missing')!.definition.calcs!.find((c) => c.id === 'missing')!.formula;
    for (const { label, field } of column.fill!) { expect(formula, label).toContain(`"${label}. "`); const on = field.startsWith('member_id.') ? 'member' : 'episode'; const f = getObject(on)!.fields.find((x) => x.key === field.split('.').at(-1)); expect([label, Boolean(f), Boolean(f?.readOnly)]).toEqual([label, true, false]); }
  }, 60_000);

  it('gives somebody who does not see rates the counts of a report about money, and says which amounts were left out', async () => {
    const x = await b.approvedClaim(); await b.sql(`update o_claim set submitted_at = now(), status = 'submitted' where id = $1`, [x.claim.id]);
    const ctx = { ...b.ctx, can: (p: string) => p !== 'rate.view' && b.ctx.can(p) } as typeof b.ctx; const def = library.libraryReport('ar_summary')!.definition; const as = (d: any) => run.runReport(ctx, d, { details: { page: 1, pageSize: 5 } } as any);
    const all = await run.runReport(b.ctx, def, {} as any); const r = await as(def); expect(r.measures.map((m) => m.id)).toEqual(['claims']); expect(totals(r).claims).toBe(totals(all).claims); expect(Number(totals(r).claims)).toBeGreaterThan(0); expect(r.warnings.join()).toMatch(/does not show amounts\. Left out: Billed, Paid/);
    await expect(as({ ...def, chart: { type: 'metric', measure: 'balance' } })).rejects.toThrow(/cannot use in a report/); await expect(as({ ...def, filters: [...def.filters!, { field: 'balance', op: 'gt', value: 100 }] })).rejects.toThrow(/cannot use in a report/);
  }, 60_000);

  it('counts the state of every charge once', async () => {
    const x = await b.approvedClaim(); const held = await b.member({ auth: false }); await b.signedNote(held.member.id);
    const [plain] = await b.sql<any>(`select count(*)::int as n from o_service_line where agency_id = $1 and voided_at is null and deleted_at is null`, [b.ctx.agency.id]);
    const r = await report('revenue_by_status', { date: ['2020-01-01', '2030-01-01'] }); expect(totals(r).count).toBe(plain.n); expect(r.rows.map((row) => row.labels[0])).toEqual(expect.arrayContaining(['On hold', 'Claim approved, not sent'])); expect(x.claim.id).toBeTruthy();
  }, 60_000);

  it('shows a copay with what was taken for it, and leaves a voided receipt out', async () => {
    const m = await b.member(); await b.signedNote(m.member.id); const [line] = await b.sql<any>(`select id from o_service_line where member_id = $1 limit 1`, [m.member.id]);
    const event = '00000000-0000-4000-8000-0000000000c1'; await b.sql(`update o_service_line set copay_due = 20, calendar_event_id = $2 where id = $1`, [line.id, event]);
    const receipt = (amount: number, status: string) => b.sql(`insert into o_member_receipt (agency_id, member_id, received_on, amount, method, payment_for, event_id, status, received_by) values ($1,$2,'2026-12-02',$3,'cash','copay',$4,$5,$6)`, [b.ctx.agency.id, m.member.id, amount, event, status, b.ctx.user.id]);
    await receipt(15, 'issued'); await receipt(5, 'voided');
    expect(totals(await report('copays_collected', { date: ['2020-01-01', '2030-01-01'] }))).toMatchObject({ due: 20, collected: 15, missing: 5, share: 75 });
  }, 60_000);

  it('lists a member with the coverage and episode of today', async () => {
    const m = await b.member(); await episode(m.member.id); const r = await report('member_list'); const row = r.details!.rows.find((d: any) => d.id === m.member.id)!; const at = (field: string) => row.values[r.details!.columns.findIndex((c: any) => c.field === field)];
    expect(at('current_coverage.payer_id')).toBe(b.payer.name); expect(at('current_episode.stage')).toBeTruthy();
    expect((await report('member_list', { asks: [{ field: 'current_coverage.payer_id', op: 'in', value: ['00000000-0000-4000-8000-000000000000'] }] })).recordCount).toBe(0);
  }, 60_000);

  it('drops a plan form from the list once it is sent, and asks again after a renewal', async () => {
    const m = await b.member(); const e = await episode(m.member.id);
    await b.sql(`update o_episode set stage = 'enrolled', assessment_due = '2026-11-01', care_plan_due = null where id = $1`, [e.id]);
    const waiting = async () => (await report('plan_forms_due')).details!.rows.filter((d: any) => JSON.stringify(d.links).includes(m.member.id)).length; expect(await waiting()).toBe(1);
    await b.sql(`insert into o_plan_form (agency_id, member_id, episode_id, payer_id, form_kind, form_id, form_title, status, sent_at) values ($1,$2,$3,$4,'assessment','zz','ZZTEST form','sent','2026-10-20T18:00:00Z')`, [b.ctx.agency.id, m.member.id, e.id, b.payer.id]); expect(await waiting()).toBe(0);
    await b.sql(`update o_authorization set status = 'approved', decision_on = '2026-11-10' where episode_id = $1 or member_id = $2`, [e.id, m.member.id]); await b.sql(`update o_authorization set episode_id = $1 where member_id = $2`, [e.id, m.member.id]); expect(await waiting()).toBe(1);
  }, 60_000);
});
