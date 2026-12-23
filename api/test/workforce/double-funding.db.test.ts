// One service, two payers: what a grant pays for is not billed to the plan as well, a shared service gets a flag that two people decide, a report that already
// told the funder is marked for a correction, costs stay inside the award, and staff time is only listed. Every person, number and amount here is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Ctx } from '../../src/lib/context.js';
import { billingAgency } from '../billing/agency.js';
import { resolutionProblem } from '../../src/modules/workforce/funding/rules.js';

const url = process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
it('says what each outcome needs', () => {
  expect(resolutionProblem({ resolution: 'exception', note: 'x' })).toMatchObject({ field: 'counsel' });
  expect(resolutionProblem({ resolution: 'claim_voided', note: 'x' })).toMatchObject({ field: 'resolution' });
  expect(resolutionProblem({ resolution: 'reporting_only', note: ' ' })).toMatchObject({ field: 'note' });
  expect(resolutionProblem({ resolution: 'exception', note: 'x', counsel: 'Letter of 11/02/2026' })).toBeNull();
});
describe.skipIf(!url)('a service that a plan and a grant share', () => {
  let b: Awaited<ReturnType<typeof billingAgency>>; let double: typeof import('../../src/modules/workforce/funding/double-funding.js'); let funding: typeof import('../../src/modules/workforce/funding/service.js');
  let grant: any; let staff: any; let supplies: any; let first: Ctx; let second: Ctx; let trace = 0;
  const flagOf = async (allocation: string) => (await b.sql(`select * from o_funding_flag where allocation_id = $1 order by created_at desc limit 1`, [allocation]))[0]!;
  const rec = async (object: string, id: string) => (await b.sql(`select * from o_${object} where id = $1`, [id]))[0]!;
  const task = async (key: string) => (await b.sql(`select status from o_task where source_key like $1 || '%' order by created_at desc`, [key]))[0]?.status;
  const link = (line: string, amount?: number, budget: string | null = staff.id) => funding.allocateService(b.ctx, grant.id, { service_line_id: line, kind: amount ? 'charged_to' : 'counts_toward', amount, budget_line_id: amount ? budget : null });
  const send = async (claimId: string) => { const batch = await b.claims.createBatch(b.approver, { claimIds: [claimId] }); await b.claims.transmitBatch(b.approver, batch.id); };
  const pay = (claimId: string, paid = 75) => b.posting.createManualRemittance(b.ctx, { payerId: b.payer.id, paymentDate: '2026-12-01', paymentReference: `ZZF-${(trace += 1)}`, totalPaid: paid, lines: [{ claimId, paid }] } as any);
  const report = async (title: string, delivered: string) => { const d = await b.make('grant_deliverable', { grant_id: grant.id, title, type: 'report', due_date: '2026-12-15', assignee_id: b.ctx.user.id, status: 'open' }); return funding.completeDeliverable(b.ctx, d.id, { delivered_on: delivered, delivery_method: 'Funder portal' }); };

  beforeAll(async () => {
    b = await billingAgency(url!); await (await (await import('../../src/app.js')).buildApp()).close(); await (await import('../../src/platform/ddl.js')).syncObjectTables();
    double = await import('../../src/modules/workforce/funding/double-funding.js'); funding = await import('../../src/modules/workforce/funding/service.js');
    const may = (c: Ctx): Ctx => ({ ...c, can: () => true }) as Ctx; first = may(b.ctx); second = may(b.approver);
    const funder = await b.make('organization', { name: 'ZZTEST Family Fund' });
    grant = await b.make('grant', { name: 'ZZTEST outreach grant', funder_id: funder.id, period_start: '2026-07-01', period_end: '2026-12-31', award_amount: 1000, status: 'draft', manager_id: b.ctx.user.id });
    staff = await b.make('grant_budget_line', { grant_id: grant.id, code: 'STAFF', name: 'Staff', budgeted: 600 }); supplies = await b.make('grant_budget_line', { grant_id: grant.id, code: 'SUP', name: 'Supplies', budgeted: 100 });
    await funding.changeGrantStatus(b.ctx, grant.id, 'active');
  }, 240_000);
  afterAll(async () => { await b?.end(); });

  it('holds a charge that a grant pays for, and frees it when it is off the grant', async () => {
    const { member } = await b.member(); const { line } = await b.signedNote(member.id); expect(line!.status).toBe('ready');
    const { allocation } = await link(line!.id, 75); await expect.poll(async () => (await rec('service_line', line!.id)).status, { timeout: 10_000 }).toBe('held');
    expect(((await b.read('service_line', line!.id)).check_results as any).findings.map((f: any) => f.code)).toContain('funding_conflict');
    await b.lines.setNonBillable(b.ctx, line!.id, 'ZZTEST: paid by the grant'); await expect(b.lines.restoreBillable(b.ctx, line!.id)).rejects.toThrow(/ZZTEST outreach grant pays for this service/);
    await funding.removeAllocation(b.ctx, allocation.id, 'ZZTEST: linked by mistake'); expect((await b.lines.restoreBillable(b.ctx, line!.id)).status).toBe('ready');
  });

  it('keeps every cost inside the period and what is left of the line and the award', async () => {
    const add = (over: Record<string, unknown>) => b.engine.createRecord(b.ctx, 'grant_expense', { grant_id: grant.id, budget_line_id: supplies.id, spent_on: '2026-11-05', amount: 10, description: 'ZZTEST supplies', ...over });
    await expect(add({ spent_on: '2027-01-05' })).rejects.toThrow(/period ended on 12\/31\/2026/); await expect(add({ spent_on: '2026-06-30' })).rejects.toThrow(/period starts on 07\/01\/2026/);
    const kept = await add({ amount: 80 }); await expect(add({ amount: 21 })).rejects.toThrow(/Supplies has \$20\.00 left/); await b.engine.updateRecord(b.ctx, 'grant_expense', kept.id, { amount: 100 }); await expect(add({ amount: 1 })).rejects.toThrow(/Nothing is left/);
    await add({ amount: -40 }); const file = 'Budget line code,Date,Amount\nSUP,11/06/2026,30\nSUP,11/07/2026,20\nSUP,01/07/2027,1'; const tried = await funding.importExpenses(b.ctx, grant.id, file, false);
    expect(tried.rows.map((r) => r.problem)).toEqual([null, 'The budget line Supplies has $10.00 left.', 'The grant period ended on 12/31/2026.']);
    const { member } = await b.member(); const { line } = await b.signedNote(member.id); await expect(link(line!.id, 601)).rejects.toThrow(/Staff has \$600\.00 left/); await expect(link(line!.id, 50, null)).rejects.toThrow(/Budget line is required/);
    const { allocation } = await link(line!.id, 600); const s = await funding.grantSummary(b.ctx, grant.id); expect(s.budget.lines.map((l) => [l.name, l.actual])).toEqual([['Staff', 600], ['Supplies', 60]]); expect((await funding.fundingOverview(b.ctx)).grants[0]!.actual).toBe(660);
    await funding.removeAllocation(b.ctx, allocation.id, 'ZZTEST');
  });

  it('reminds the owner once per day set, and makes the next period when the last one is past', async () => {
    const today = String((await b.sql(`select agency_day($1, now())::text as d`, [b.ctx.agency.id]))[0]!.d); const at = (n: number) => new Date(Date.parse(`${today}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
    const own = { grant_id: grant.id, type: 'financial', assignee_id: b.approver.user.id, status: 'open' }; const soon = await b.make('grant_deliverable', { ...own, title: 'ZZTEST soon', due_date: at(5) }); await b.make('grant_deliverable', { ...own, title: 'ZZTEST far', due_date: at(200) });
    const month = await b.make('grant_deliverable', { ...own, title: 'ZZTEST monthly', due_date: at(-40), recurrence: 'monthly' });
    expect(await funding.remindDeliverables(b.ctx)).toBe(1); expect(await funding.remindDeliverables(b.ctx)).toBe(0); expect(Number((await rec('grant_deliverable', soon.id)).reminded_days)).toBe(7);
    expect((await b.sql(`select title, body from notification where user_id = $1 and title = 'A grant deliverable is due'`, [b.approver.user.id])).length).toBe(1);
    const next = await b.sql(`select id from o_grant_deliverable where previous_id = $1`, [month.id]); expect(next).toHaveLength(1);
    await funding.completeDeliverable(b.ctx, month.id, { evidence: 'ZZTEST' } as any); expect(await b.sql(`select id from o_grant_deliverable where previous_id = $1`, [month.id])).toHaveLength(1);
    for (const title of ['ZZTEST soon', 'ZZTEST far', 'ZZTEST monthly']) for (const r of await b.sql(`select id from o_grant_deliverable where title = $1 and status = 'open'`, [title])) await funding.waiveDeliverable(b.ctx, r.id, 'ZZTEST done');
  });

  it('two people decide; reporting only takes the amount off the grant and marks the report that told it', async () => {
    const x = await b.approvedClaim(); await send(x.claim.id); const { allocation, flag } = await link(x.line.id, 75); expect(flag).toMatchObject({ level: 'review', status: 'open' }); expect(await task(`funding_flag:${flag!.id}:review`)).toBe('open');
    const sent = await report('ZZTEST report A', (await b.sql(`select agency_day($1, now())::text as d`, [b.ctx.agency.id]))[0]!.d); await pay(x.claim.id);
    await expect.poll(async () => (await flagOf(allocation.id)).report_id, { timeout: 10_000 }).toBe(sent.id); expect((await flagOf(allocation.id)).detail).toMatch(/after the report “ZZTEST report A” went to the funder/);
    await double.proposeOutcome(first, flag!.id, { resolution: 'reporting_only', note: 'ZZTEST: the plan pays, the grant counts' }); await expect(double.decideOutcome(first, flag!.id, { approve: true })).rejects.toThrow(/someone else must decide/);
    await double.decideOutcome(second, flag!.id, { approve: false, note: 'ZZTEST: say more' }); expect(await flagOf(allocation.id)).toMatchObject({ status: 'open', proposed_resolution: null });
    await double.proposeOutcome(first, flag!.id, { resolution: 'reporting_only', note: 'ZZTEST: section 4 of the award' }); expect((await funding.grantSummary(b.ctx, grant.id)).flags.review).toBe(1);
    await double.decideOutcome(second, flag!.id, { approve: true }); expect(await flagOf(allocation.id)).toMatchObject({ status: 'resolved', resolution: 'reporting_only' }); expect(await rec('grant_allocation', allocation.id)).toMatchObject({ kind: 'counts_toward', amount: null, removed_at: null });
    const marked = await rec('grant_deliverable', sent.id); expect(marked.needs_correction).toBe(true); expect(marked.corrections[0]).toMatchObject({ old_amount: 75, new_amount: 0, old_total: 75, new_total: 0, old_services: 1, new_services: 1 }); expect(await task(`grant_report:${sent.id}:correct`)).toBe('open');
    // The claim itself is as it was.
    expect((await rec('claim', x.claim.id)).voided_at).toBeNull();
    await double.recordReportCorrection(b.ctx, sent.id, { sent_on: '2027-01-02', method: 'Funder portal' }); expect((await rec('grant_deliverable', sent.id)).needs_correction).toBe(false); expect(await task(`grant_report:${sent.id}:correct`)).toBe('done');
  });

  it('taken off the grant marks the report too; a claim to void waits for billing and links its overpayment', async () => {
    const x = await b.approvedClaim(); await send(x.claim.id); await pay(x.claim.id); const y = await b.approvedClaim(); await send(y.claim.id); await pay(y.claim.id);
    const one = await link(x.line.id, 75); const two = await link(y.line.id, 75); const sent = await report('ZZTEST report B', (await b.sql(`select agency_day($1, now())::text as d`, [b.ctx.agency.id]))[0]!.d);
    await double.proposeOutcome(first, one.flag!.id, { resolution: 'remove_from_grant', note: 'ZZTEST' }); await double.decideOutcome(second, one.flag!.id, { approve: true });
    expect((await rec('grant_allocation', one.allocation.id)).removed_at).not.toBeNull(); const marked = await rec('grant_deliverable', sent.id); expect(marked.corrections[0]).toMatchObject({ old_amount: 75, new_amount: 0, old_total: 150, new_total: 75 });
    expect((await funding.grantSummary(b.ctx, grant.id)).deliverables.to_correct).toBe(1);
    await double.proposeOutcome(first, two.flag!.id, { resolution: 'claim_voided', note: 'ZZTEST: the grant pays' }); await double.decideOutcome(second, two.flag!.id, { approve: true });
    expect(await flagOf(two.allocation.id)).toMatchObject({ status: 'approved' }); expect((await rec('claim', y.claim.id)).voided_at).toBeNull(); expect(await task(`funding_flag:${two.flag!.id}:void`)).toBe('open');
    const gone = await b.claims.voidClaim(b.approver, y.claim.id, 'ZZTEST: the grant pays'); await expect.poll(async () => (await flagOf(two.allocation.id)).status, { timeout: 10_000 }).toBe('resolved');
    expect((await flagOf(two.allocation.id)).overpayment_id).toBe(gone.overpayment!.id); expect((await b.sql(`select id from o_overpayment_case where claim_id = $1`, [y.claim.id])).length).toBe(1); expect(await task(`funding_flag:${two.flag!.id}:void`)).toBe('done');
  });

  it('an approved exception with counsel frees the charge; a service that is closed to a person has no code', async () => {
    const { member } = await b.member(); const { line } = await b.signedNote(member.id); const { allocation, flag } = await link(line!.id, 20); await expect.poll(async () => (await rec('service_line', line!.id)).status, { timeout: 10_000 }).toBe('held');
    await expect(double.proposeOutcome(first, flag!.id, { resolution: 'exception', note: 'ZZTEST' })).rejects.toThrow(/Counsel reference/);
    await double.proposeOutcome(first, flag!.id, { resolution: 'exception', note: 'ZZTEST: different part of the service', counsel: 'ZZTEST letter 11/02/2026' }); await double.decideOutcome(second, flag!.id, { approve: true });
    await expect.poll(async () => (await rec('service_line', line!.id)).status, { timeout: 10_000 }).toBe('ready'); expect((await rec('grant_allocation', allocation.id)).amount).toBe(20);
    const seen = (await double.listFlags(first, { status: 'closed' })).flags.find((f: any) => f.id === flag!.id) as any; expect(seen.service_code).toBeTruthy();
    const own = { ...first, role: { ...first.role, key: 'care_manager', record_access: 'own' }, user: { ...first.user, id: b.chwId } } as Ctx; const veiled = (await double.listFlags(own, { status: 'closed' })).flags.find((f: any) => f.id === flag!.id) as any;
    expect(veiled).toMatchObject({ closed: true, service_code: null, service_number: null, claim_number: null, allocation_amount: 20 });
  });

  it('carries over the earlier answers and opens the ones that say nothing certain', async () => {
    const { member } = await b.member(); const { line } = await b.signedNote(member.id); const { allocation, flag } = await link(line!.id);
    const old = (resolution: string) => b.sql(`update o_funding_flag set status = 'resolved', resolution = $2, resolution_note = 'ZZTEST old', resolved_at = now() where id = $1`, [flag!.id, resolution]); const sync = async () => (await import('../../src/platform/ddl.js')).syncObjectTables();
    await old('allowed_by_terms'); await sync(); expect(await flagOf(allocation.id)).toMatchObject({ status: 'resolved', resolution: 'reporting_only' });
    await old('not_same_service'); await sync(); const again = await flagOf(allocation.id); expect(again).toMatchObject({ status: 'open', resolution: null }); expect(again.history.at(-1).detail).toBe('Earlier answer: not the same service. ZZTEST old');
  });

  it('lists staff time that a grant and a plan both paid for, and only that', async () => {
    const x = await b.approvedClaim(); const day = String(x.line.service_date).slice(0, 10); const source = (await b.sql(`select funding_source_id as id from o_grant where id = $1`, [grant.id]))[0]!.id; const other = await b.make('funding_source', { name: 'ZZTEST plan time', type: 'other', active: true });
    const time = (minutes: number, id: string) => b.make('staff_time', { user_id: b.clinicianId, date: day, activity: 'documentation', minutes, funding_source_id: id }); 
    const ask = (c: Ctx) => b.act<{ list: any[] }>(c, 'list_grant_time_overlap', { from: '2026-11-01', to: '2026-11-30' });
    const [billed] = await b.sql<{ n: number }>(`select sum(s.minutes)::int as n from o_service_line s join o_claim c on c.id = s.claim_id and c.voided_at is null and c.status not in ('voided', 'superseded') where s.rendering_user_id = $1 and s.service_date = $2 and s.voided_at is null`, [b.clinicianId, day]);
    await time(60, source); expect((await ask(first)).list).toMatchObject([{ grant_minutes: 60, day_minutes: 60, billed_minutes: billed!.n, overlap: billed!.n, grants: ['ZZTEST outreach grant'] }]);
    await time(billed!.n, other.id); expect((await ask(first)).list).toEqual([]);
  });
});
