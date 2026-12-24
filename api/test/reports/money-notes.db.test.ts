// The billing and notes reports against plain counts of the tables. The claims go through the real steps: paid, denied, part paid, billed to a second payer, voided, corrected,
// written off, rejected and taken back. Every person, number and amount here is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ReportResult } from '../../src/modules/reports/types.js';
import { billingAgency } from '../billing/agency.js';

const url = process.env.TEST_REPORTS_DATABASE_URL ?? process.env.TEST_DATABASE_URL;
/* eslint-disable @typescript-eslint/no-explicit-any */
describe.skipIf(!url)('billing and notes reports against the tables', () => {
  let b: Awaited<ReturnType<typeof billingAgency>>; let run: typeof import('../../src/modules/reports/run.js'); let library: typeof import('../../src/modules/reports/library.js'); let metrics: typeof import('../../src/modules/reports/metrics.js'); let billing: typeof import('../../src/modules/billing/figures.js');
  const REASON = { acknowledgeWarnings: true, reason: 'ZZTEST: warnings checked against the note' };
  const send = async (claimId: string) => { const batch = await b.claims.createBatch(b.approver, { claimIds: [claimId] }); await b.claims.transmitBatch(b.approver, batch.id); await b.sql(`update o_claim set submitted_at = '2026-11-20T18:00:00Z' where id = $1`, [claimId]); };
  const sent = async () => { const x = await b.approvedClaim(); await send(x.claim.id); return x; };
  let trace = 0;
  const answer = async (claimId: string, paid: number, more: Record<string, unknown> = {}, payerId: string = b.payer.id) => (await b.posting.createManualRemittance(b.ctx, { payerId, paymentDate: '2026-12-01', paymentReference: `ZZ-${(trace += 1)}`, totalPaid: paid, lines: [{ claimId, paid, payerClaimNumber: `PCN-${trace}`, difference: 'pending' as const, ...more }] })).remittance;
  const plain = async (text: string) => (await b.sql<Record<string, any>>(text, [b.ctx.agency.id]));
  const one = async (text: string) => (await plain(text))[0]!;
  const report = (key: string) => run.runReport(b.ctx, library.libraryReport(key)!.definition, { details: { page: 1, pageSize: 100 } } as any);
  const num = (v: unknown) => (typeof v === 'number' ? v : null);
  const metric = async (key: string) => { const r = await run.runReport(b.ctx, metrics.metricReport(metrics.METRICS.find((m) => m.key === key)!), { details: false } as any); return num((r.rows.find((x) => x.total) ?? r.rows[0]!).cells.total?.v.at(-1)); };
  /** The bottom line of a report, by the id of each figure. */
  const totals = (r: ReportResult): Record<string, number | null> => { const row = r.rows.find((x) => x.total) ?? r.rows[0]!; return Object.fromEntries(r.measures.map((m, i) => [m.id, num(row.cells.total?.v[i])])); };
  const lines = (r: ReportResult): Record<string, Record<string, number | null>> => Object.fromEntries(r.rows.filter((x) => !x.total).map((x) => [x.labels.join(' / '), Object.fromEntries(r.measures.map((m, i) => [m.id, num(x.cells.total?.v[i])]))]));

  beforeAll(async () => {
    // The whole server first, so that the agency's tables include the views the reports read, whichever file runs first.
    Object.assign(process.env, { DATABASE_URL: url, BETTER_AUTH_SECRET: 'test-only-secret-0123456789-0123456789', BETTER_AUTH_URL: 'http://localhost:3100', NODE_ENV: 'test', DISABLE_JOBS: 'true' });
    await (await (await import('../../src/app.js')).buildApp()).close(); b = await billingAgency(url!);
    run = await import('../../src/modules/reports/run.js'); library = await import('../../src/modules/reports/library.js'); metrics = await import('../../src/modules/reports/metrics.js'); billing = await import('../../src/modules/billing/figures.js');
    // Every claim bills one service of 75.00.
    await answer((await sent()).claim.id, 75); // paid in full
    await answer((await sent()).claim.id, 0, { denied: true, adjustments: [{ group: 'CO', reason: '197', amount: 75 }] }); // denied, 75 open
    await answer((await sent()).claim.id, 60); // part paid with no reason, 15 open
    await answer((await sent()).claim.id, 60, { adjustments: [{ group: 'CO', reason: '45', amount: 15 }] }); // part paid, the rest adjusted
    await sent(); // no answer yet, 75 open
    // The second payer has the claim too: the 15 that is open stands on both claims.
    const both = await sent(); await b.make('coverage', { member_id: both.member.id, payer_id: b.payer2.id, member_number_text: 'ZZ2-0001', effective_date: '2026-01-01', rank: 2, status: 'active' });
    await answer(both.claim.id, 50, { adjustments: [{ group: 'CO', reason: '45', amount: 10 }, { group: 'PR', reason: '2', amount: 15 }] });
    const second = await b.claims.createSecondaryClaim(b.ctx, both.claim.id); await b.claims.approveClaim(b.approver, second!.id, REASON); await send(second!.id);
    // Voided after it was paid, with the void on its way to the payer; and one canceled before it was sent.
    const paid = await sent(); await answer(paid.claim.id, 75); const gone = await b.claims.voidClaim(b.approver, paid.claim.id, 'ZZTEST: service was not delivered'); await b.claims.approveClaim(b.ctx, gone.voidClaim!.id, REASON); await send(gone.voidClaim!.id);
    const early = await b.approvedClaim(); await b.claims.voidClaim(b.ctx, early.claim.id, 'ZZTEST: built by mistake');
    // Corrected from 75 to 50 and sent again: one service, two claims.
    const wrong = await sent(); await b.engine.updateRecord(b.ctx, 'claim', wrong.claim.id, { payer_claim_number: 'PCN-ORIG' }, { system: true }); const right = await b.claims.replaceClaim(b.approver, wrong.claim.id, 'ZZTEST: units were wrong'); await b.claims.correctLine(b.approver, wrong.line.id, { units: 2, charge: 50 }, 'ZZTEST: units were wrong'); await b.claims.acceptCheck(b.approver, wrong.line.id, 'units_changed', 'ZZTEST: two units, see the note'); await b.claims.approveClaim(b.ctx, right.id, REASON); await send(right.id);
    // Written off with a second person, and one write-off nobody decided yet.
    for (const approve of [true, false]) { const x = await sent(); await answer(x.claim.id, 0, { denied: true, adjustments: [{ group: 'CO', reason: '29', amount: 75 }] }); const [asked] = await b.posting.requestWriteOff(b.ctx, { claimId: x.claim.id, reason: 'timely_filing', notes: 'ZZTEST' }); if (approve) await b.posting.decideWriteOff(b.approver, asked!.id, true); }
    // Paid, then the payer took the money back; and a posting a person undid.
    const back = await sent(); await answer(back.claim.id, 75); await answer(back.claim.id, -75, { reversal: true });
    const undone = await sent(); const remittance = await answer(undone.claim.id, 75); const [line] = await b.sql<{ id: string }>(`select id from o_remittance_line where remittance_id = $1`, [remittance.id]); await b.posting.reverseRemittanceLine(b.ctx, line!.id, 'ZZTEST: posted to the wrong claim');
    // Not on a claim yet: one ready, one on hold.
    const ready = await b.member(); await b.signedNote(ready.member.id); const held = await b.member({ auth: false }); await b.signedNote(held.member.id);
  }, 240_000);
  afterAll(async () => { await b?.end(); });

  it('payer mix, appeals, credits, expected payment and grant costs count each service and amount once', async () => {
    // What follows a posting is still being saved right after it.
    await expect.poll(async () => { const mix = totals(await report('payer_mix')); const services = await one(`select count(*)::int as n, sum(charge)::float as charge, sum(paid)::float as paid from o_service_line where agency_id = $1 and voided_at is null and status <> 'non_billable' and claim_id is not null or (agency_id = $1 and voided_at is null and status in ('ready', 'held'))`);
      return [mix.charge, mix.paid, services.charge > 0].join() === [services.charge, services.paid, true].join(); }, { timeout: 10_000 }).toBe(true);
    expect(Object.values(await lines(await report('payer_mix'))).length).toBeGreaterThan(0);
    for (const key of ['appeals', 'payer_credits', 'claims_past_expected', 'grant_costs', 'days_to_payment_by_month', 'write_offs']) { const r = await report(key); expect([key, r.warnings ?? []]).toEqual([key, []]); }
    expect(totals(await report('write_offs'))).toMatchObject({ amount: 75 });
  }, 120_000);

  it('open balances are the same in the report, its cuts, the metric, the dashboard and the billing pages', async () => {
    // Denied 75, part paid 15, waiting 75, second payer 15, corrected 50, write-off not decided 75, taken back 75, undone 75.
    const open = 75 + 15 + 75 + 15 + 50 + 75 + 75 + 75; expect(await billing.openBalance(b.ctx)).toBe(open);
    for (const key of ['ar_aging', 'ar_aging_by_procedure', 'ar_aging_by_class', 'ar_aging_by_contract', 'ar_aging_by_program', 'ar_aging_by_staff', 'ar_aging_from_sent', 'ar_summary', 'ar_summary_by_month', 'ar_summary_by_site', 'ar_summary_by_provider', 'ar_summary_with_credits']) expect([key, totals(await report(key)).balance]).toEqual([key, open]);
    expect(await metric('open_balance')).toBe(open);
    for (const board of library.LIBRARY_DASHBOARDS) for (const w of board.definition.widgets.filter((x) => x.title === 'Open A/R')) expect(totals(await run.runReport(b.ctx, w.definition!, { details: false } as any)).balance).toBe(open);
    const all = await one(`select count(distinct c.id)::int as claims, sum(l.charge)::float as billed, sum(l.paid)::float as paid, sum(l.adjusted)::float as adjusted, sum(l.written_off)::float as written_off from o_service_line l join o_claim c on c.id = l.claim_id where l.agency_id = $1 and l.voided_at is null and c.submitted_at is not null and c.status not in ('voided', 'superseded', 'draft', 'approved', 'rejected')`);
    expect(totals(await report('ar_summary'))).toMatchObject(all); expect(all).toMatchObject({ billed: 75 * 10 + 50, paid: 75 + 60 + 60 + 50, adjusted: 25, written_off: 75 });
    expect(all.billed - all.paid - all.adjusted - all.written_off).toBe(open);
    const posted = await one(`select coalesce(sum(amount) filter (where type in ('payment', 'recoupment')), 0)::float as paid, coalesce(sum(amount) filter (where type in ('adjustment', 'other_adjustment')), 0)::float as adjusted, coalesce(sum(amount) filter (where type = 'write_off'), 0)::float as written_off from o_billing_transaction where agency_id = $1 and deleted_at is null and status = 'posted' and posted_on > current_date - interval '11 months'`);
    expect(totals(await report('ar_summary_posted'))).toMatchObject(posted);
  });

  it('counts what payers decided once: denial rate, first pass, days to payment, paid against the contract', async () => {
    const denial = await billing.denialRate(b.ctx, '2026-01-01', '2026-12-31'); expect(denial.denied).toBe(3);
    expect(totals(await report('denial_rate'))).toMatchObject({ lines: denial.lines, denied: 3 });
    // Decided: paid, denied, part paid twice, second payer, corrected, two written off or asked for, taken back, undone. A voided or waiting claim has no say in it.
    expect(totals(await report('first_pass_rate'))).toMatchObject({ claims: 10, clean: (await one(`select count(*)::int as n from o_claim c where c.agency_id = $1 and c.status in ('adjudicated', 'closed') and c.frequency = '1' and c.primary_claim_id is null and not exists (select 1 from o_work_item w where w.claim_id = c.id and w.type in ('denial', 'rejection'))`)).n });
    // A denial has the date of its remittance too, but nothing was paid.
    expect(totals(await report('days_to_payment')).count).toBe((await one(`select count(*)::int as n from o_claim where agency_id = $1 and submitted_at is not null and total_paid > 0`)).n);
    expect(totals(await report('underpayments'))).toMatchObject(await one(`select count(*)::int as count, sum(expected)::float as expected, sum(paid)::float as paid, sum(paid - expected)::float as gap from o_service_line where agency_id = $1 and voided_at is null and result in ('paid', 'underpaid', 'overpaid')`));
  });

  it('the practice dashboard shows the figures of its reports: charges, clean claims and money by month', async () => {
    const first = await billing.firstPass(b.ctx, '2026-01-01', '2026-12-31'); expect(totals(await report('clean_claim_rate')).rate).toBe(first.cleanClaimRate);
    const all = await one(`select sum(charge)::float as charge, sum(paid)::float as paid from o_service_line where agency_id = $1 and deleted_at is null and voided_at is null`); expect(totals(await report('charge_totals'))).toMatchObject(all);
    expect(Object.values(totals(await report('cash_flow')))).toContain(75 + 60 + 60 + 50 + 75);
    const board = library.LIBRARY_DASHBOARDS.find((x) => x.key === 'revenue')!; for (const w of board.definition.widgets) { const r = await run.runReport(b.ctx, (w.definition ?? library.libraryReport((w as any).libraryKey)!.definition), { details: false } as any); expect([w.title, r.warnings ?? []]).toEqual([w.title, []]); }
  });

  it('money posted adds up to the ledger, and an entry nobody approved is not in it', async () => {
    const paid = 75 + 60 + 60 + 50 + 75; // the two that were taken back cancel out
    expect(totals(await report('payments_by_payer')).amount).toBe(paid); expect(totals(await report('daily_payments')).amount).toBe(paid);
    expect(totals(await report('payment_detail'))).toEqual(await one(`select count(*)::int as count, sum(amount)::float as amount from o_billing_transaction where agency_id = $1 and status = 'posted'`));
    expect(totals(await report('write_offs'))).toMatchObject({ count: 1, amount: 75 }); expect(totals(await report('adjustments_by_reason')).amount).toBe(15 + 10 + 15);
    // Owed back to the payer: the claim voided after it was paid. Once it is repaid it is off the list.
    expect(totals(await report('overpayments'))).toMatchObject({ count: 1, amount: 75 }); await b.sql(`update o_overpayment_case set status = 'repaid' where agency_id = $1`, [b.ctx.agency.id]); expect((await report('overpayments')).recordCount).toBe(0);
  });

  it('charges and claims by status match the tables, and a sent claim counts once', async () => {
    const services = await one(`select count(*)::int as count, sum(charge)::float as charge, sum(units)::float as units, count(distinct member_id)::int as members from o_service_line where agency_id = $1 and deleted_at is null and status <> 'non_billable'`);
    expect(totals(await report('procedure_utilization'))).toMatchObject(services); expect(totals(await report('diagnosis_utilization'))).toMatchObject(services); expect(totals(await report('production_summary'))).toMatchObject({ count: services.count, units: services.units, charge: services.charge });
    expect(totals(await report('unbilled_charges'))).toMatchObject({ count: 3, charge: 225 }); // ready, on hold, and the one whose claim was canceled before it was sent
    const claims = await plain(`select status, count(*)::int as count, sum(total_charge)::float as charge, sum(total_paid)::float as paid from o_claim where agency_id = $1 and deleted_at is null group by 1`); const shown = lines(await report('claims_by_status'));
    expect(Object.values(shown).reduce((s, x) => s + x.count!, 0)).toBe(claims.reduce((s, x) => s + x.count, 0)); expect(shown.Voided).toMatchObject({ count: 2, charge: 150 }); expect(shown.Replaced).toMatchObject({ count: 1, charge: 75 });
    expect(totals(await report('claims_voided'))).toMatchObject({ count: 2, sent: 1 }); expect(totals(await report('claims_sent')).claims).toBe((await one(`select count(distinct claim_id)::int as n from o_claim_submission where agency_id = $1 and sent_at is not null and status in ('transmitted', 'received', 'accepted', 'rejected')`)).n);
    expect(totals(await report('member_financial_summary'))).toMatchObject(await one(`select count(*)::int as count, sum(charge)::float as charge, sum(paid)::float as paid, sum(balance)::float as balance from o_service_line where agency_id = $1 and status <> 'non_billable'`));
    expect(totals(await report('top_denial_reasons')).count).toBe(3);
  });

  it('the revenue view puts every charge in one place, opens the same charges in the list, and hides amounts and small numbers', async () => {
    const { revenue } = await import('../../src/modules/billing/revenue.js'); const { POSITIONS, OUTSTANDING } = await import('../../src/modules/billing/positions.js'); await (await import('../../src/platform/ddl.js')).syncObjectTables(); const span = { from: '2020-01-01', to: '2030-12-31' };
    const all = await revenue(b.ctx, span); const table = await one(`select count(*)::int as n, coalesce(sum(charge), 0)::float as charge, sum(paid)::float as paid from o_service_line where agency_id = $1 and deleted_at is null`);
    expect(all.recorded).toMatchObject({ charges: table.n, billed: table.charge, paid: table.paid }); expect(all.rows.reduce((s, r) => s + r.charges!, 0)).toBe(table.n); expect(all.rows.reduce((s, r) => s + r.billed!, 0)).toBe(table.charge);
    expect(all.outstanding.open).toBe(await billing.openBalance(b.ctx)); expect(all.recorded.open).toBe(all.outstanding.open);
    for (const r of [...all.rows, all.outstanding]) expect([r.key, (await b.engine.listRecords(b.ctx, 'service_line', { filters: [{ field: 'position', op: 'eq', value: r.key }], pageSize: 1 })).total]).toEqual([r.key, r.charges]);
    expect((await b.engine.listRecords(b.ctx, 'service_line', { filters: [{ field: 'position', op: 'eq', value: 'nowhere' }], pageSize: 1 })).total).toBe(0);
    // The measures are the ones of the reports.
    const measure = (key: string, of = all) => of.measures.find((m) => m.key === key)!; expect(measure('denial_rate').value).toBe((await billing.denialRate(b.ctx, span.from, span.to)).rate); expect(measure('first_pass').basis).toMatch(/of 10 claims$/); expect(measure('net_collection').value).toBeGreaterThan(0);
    // One payer: the other payer's charges are not in it.
    const only = await revenue(b.ctx, { ...span, payer_id: b.payer2.id }); expect(only.recorded.charges).toBe((await one(`select count(*)::int as n from o_service_line where agency_id = $1 and deleted_at is null and payer_id = '${b.payer2.id}'`)).n);
    // Without the right to see rates: how many, never how much. Without the right to open charges: totals only, and nothing that rests on a few people.
    const as = (gone: string[]) => ({ ...b.ctx, can: (p: string) => !gone.includes(p) && b.ctx.can(p) }) as typeof b.ctx; const counts = await revenue(as(['rate.view']), span);
    expect([counts.recorded, ...counts.rows].every((r) => r.charges !== null && r.billed === null && r.paid === null && r.open === null)).toBe(true); expect(counts.measures.some((m) => m.unit === 'money')).toBe(false);
    const outside = await revenue(as(['service_line.view']), span); const small = all.rows.filter((r) => r.charges! > 0 && r.charges! < 11); expect(small.length).toBeGreaterThan(1);
    for (const r of small) expect([r.key, outside.rows.find((x) => x.key === r.key)!.charges]).toEqual([r.key, null]); expect(outside.note).toBeTruthy(); expect(outside.unpriced).toBeNull(); expect(measure('denial_rate', outside)).toMatchObject({ shown: false, value: null, basis: null });
    // The list's own words for the places are the server's.
    const web = (await import('node:fs')).readFileSync(new URL('../../../web/src/modules/billing/Period.tsx', import.meta.url), 'utf8'); for (const p of [...POSITIONS, OUTSTANDING]) expect(web).toContain(`{ value: '${p.key}', label: '${p.label}' }`);
  });

  it('counts a note once, by where it really stands', async () => {
    const m = await b.member(); const day = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString(); const today = (await import('../../src/lib/agency-date.js')).agencyToday(b.ctx); const before = totals(await report('notes_signed_on_time')).notes!;
    const note = (over: Record<string, unknown>) => b.signedNote(m.member.id, { billable: false, service_date: today, signed_at: day(0), ...over });
    await note({ status: 'draft', signed_at: null, signed_by: null }); await note({ status: 'pending_cosign', cosigner_id: b.chwId, signed_at: day(3) });
    await note({ status: 'entered_in_error', cosigner_id: b.chwId, cosigned_at: day(0) }); await note({ status: 'superseded' }); await note({ status: 'amended', cosigner_id: b.chwId, signed_at: day(2), cosigned_at: day(0) }); await note({ status: 'closed_unsigned', signed_at: null, signed_by: null });
    await note({ sign_due_at: day(5), signed_at: day(1) }); await note({ sign_due_at: day(-1) });
    expect(totals(await report('unsigned_notes_aging')).count).toBe(2); expect(totals(await report('cosign_waiting'))).toMatchObject({ count: 1, oldest: 3 }); expect(totals(await report('cosign_turnaround'))).toMatchObject({ count: 1, median: 2 });
    const signed = totals(await report('notes_signed_on_time')); expect(signed.notes).toBe(before + 3); expect(signed.notes! - signed.on_time!).toBe(1);
    expect(totals(await report('services_per_staff'))).toMatchObject({ count: 3, members: 1 }); expect(await metric('notes_on_time')).toBeCloseTo((signed.on_time! / signed.notes!) * 100, 1);
  });

  it('counts every date of a repeating appointment, and a marked date once', async () => {
    const m = await b.member(); const { agencyToday, addDays } = await import('../../src/lib/agency-date.js'); const today = agencyToday(b.ctx); const at = (n: number, h: number) => `${addDays(today, n)}T${h}:00:00Z`; const type = await b.make('appointment_type', { name: 'ZZTEST Visit', duration_minutes: 60 });
    const visit = (from: string, to: string, over: Record<string, unknown> = {}) => b.engine.createRecord(b.ctx, 'calendar_event', { kind: 'appointment', title: 'ZZTEST', status: 'scheduled', member_id: m.member.id, staff_id: b.clinicianId, appointment_type_id: type.id, start_at: from, end_at: to, ...over }, { system: true, skipHooks: true, incomplete: true } as any);
    // Five days in a row, the second missed; the last three nobody marked. And four single visits.
    const series = await visit(at(-10, 17), at(-10, 18), { rrule: 'FREQ=DAILY;COUNT=5' }); await visit(at(-9, 17), at(-9, 18), { series_id: series.id, original_start: at(-9, 17), status: 'no_show', no_show_reason: 'did_not_arrive' });
    await visit(at(-8, 20), at(-8, 21), { status: 'completed' }); await visit(at(-7, 20), at(-7, 21), { status: 'no_show', no_show_reason: 'did_not_arrive' }); await visit(at(-6, 20), at(-6, 21), { status: 'cancelled_by_member', cancel_reason: 'other' }); await visit(at(-5, 20), at(-5, 21), { status: 'rescheduled' });
    const seen = async (key: string, from = -10, to = -1) => run.runReport(b.ctx, library.libraryReport(key)!.definition, { details: { page: 1, pageSize: 100 }, dashboard: { date: [addDays(today, from), addDays(today, to)] } } as any);
    expect(totals(await seen('appointments_by_site'))).toMatchObject({ all: 9, kept: 1, missed: 2, moved: 1 }); expect(totals(await seen('appointments_by_type_status')).count).toBe(9); expect(totals(await seen('booked_hours')).hours).toBe(7);
    expect(totals(await seen('appointments_by_site', -10, -9)).all).toBe(2); expect(totals(await seen('appointments_by_site', -8, -8)).all).toBe(2);
    expect(totals(await seen('appointments_kept_missed'))).toMatchObject({ total: 4, kept: 1, missed: 2, cancelled: 1 }); expect(totals(await seen('missed_by_type'))).toMatchObject({ total: 3, missed: 2 }); expect(totals(await seen('missed_reasons')).count).toBe(2); expect(totals(await seen('cancellation_reasons')).count).toBe(1);
    const listed = (await seen('missed_reasons')).details!; expect(listed.total).toBe(2);
  });

  it('members, cases, forms, trainings and leads: every cut adds up to the same people', async () => {
    const make = (object: string, data: Record<string, unknown>) => b.engine.createRecord(b.ctx, object, data, { system: true, skipHooks: true, incomplete: true } as any);
    const person = (i: number, over: Record<string, unknown> = {}) => make('member', { first_name: 'ZZTEST', last_name: `Cut${i}`, date_of_birth: '1980-01-01', status: 'active', ...over }); const some = []; for (let i = 0; i < 3; i += 1) some.push(await person(i, i ? {} : { county: 'santa_barbara', preferred_language: 'es', race: ['asian', 'white'] })); await person(9, { status: 'inactive' });
    const active = (await one(`select count(*)::int as n from o_member where agency_id = $1 and deleted_at is null and status = 'active'`)).n; for (const [key] of [['members_by_age_band'], ['members_by_county'], ['members_by_gender'], ['members_by_housing'], ['members_by_language'], ['members_by_race']]) { const t = totals(await report(key!)); expect([key, Object.values(t)[0]]).toEqual([key, active]); }
    for (const [i, reason] of ['1', '1', '6'].entries()) await make('episode', { member_id: some[i]!.id, program_id: b.program.id, stage: 'closed', enrolled_on: '2026-08-01', closed_on: '2026-11-01', closure_reason: reason }); await make('episode', { member_id: some[0]!.id, program_id: b.program.id, stage: 'enrolled', enrolled_on: '2026-11-02' });
    expect(Object.values(totals(await report('closure_reasons')))[0]).toBe(3); expect(Object.values(totals(await report('outcomes_by_program')))[0]).toBe(3);
    for (const [status, answer] of [['draft', null], ['sent', null], ['acknowledged', null], ['sent', 'accepted'], ['superseded', null]] as const) await make('plan_form', { member_id: some[0]!.id, payer_id: b.payer.id, form_title: 'ZZTEST form', status, answer, sent_at: '2026-12-01T18:00:00Z' });
    expect(totals(await report('plan_forms_by_status')).count).toBe(4); expect(totals(await report('plan_forms_waiting')).count).toBe(2);
    for (const [status, due] of [['completed', '2026-12-01'], ['assigned', '2026-12-01'], ['assigned', '2099-01-01'], ['no_longer_required', '2026-12-01']]) await make('training_assignment', { user_id: b.chwId, course_title: 'ZZTEST Privacy', status, due_date: due, assigned_on: '2026-11-01' });
    expect(totals(await report('training_status'))).toMatchObject({ all: 3, done: 1, late: 1 }); expect(totals(await report('training_on_time')).count).toBe(1);
    const campaign = await make('campaign', { name: 'ZZTEST Fair', status: 'active' }); for (const [status, from] of [['converted', campaign.id], ['new', campaign.id], ['converted', null]]) await make('lead', { name: 'ZZTEST Lead', status, campaign_id: from, source: 'phone_call' });
    expect(totals(await report('leads_by_source'))).toMatchObject({ leads: 3, converted: 2 }); const campaigns = await report('source_roi_by_campaign'); expect(Object.values(lines(campaigns))).toEqual([{ leads: 2, converted: 1, conversion: 50 }]); expect(totals(campaigns)).toMatchObject({ leads: 2, converted: 1 });
  });

  it('filters only by values that exist, so that no report counts by a word nobody uses', async () => {
    const { loadObjects } = await import('../../src/modules/reports/run.js'); const { agencyPicklists } = await import('../../src/platform/engine.js'); const objects = await loadObjects(b.ctx.agency.id); const lists = new Map((await agencyPicklists(b.ctx.agency.id)).map((p) => [p.key, new Set(p.options.map((o) => o.value))])); const wrong: string[] = [];
    const check = (where: string, object: string, filters: Array<{ field: string; op: string; value?: unknown }> = []) => { for (const x of filters) { const field = objects.get(object)?.fields.find((y: any) => y.key === x.field) as any; if (!field) continue; const list = field.picklist && lists.get(field.picklist); if (!list || !['eq', 'ne', 'in', 'not_in'].includes(x.op)) continue; for (const v of [x.value].flat()) if (!list.has(String(v))) wrong.push(`${where}: ${x.field} ${String(v)}`); } };
    for (const r of [...library.LIBRARY_REPORTS.map((x) => ({ key: x.key, d: x.definition })), ...metrics.METRICS.map((x) => ({ key: x.key, d: x as any }))]) { check(r.key, r.d.object, r.d.filters); for (const x of r.d.measures) check(r.key, r.d.object, x.filters); for (const x of r.d.related ?? []) check(r.key, x.object, x.filters); }
    expect(wrong).toEqual([]);
  });

  it('the billing pages give the same figures as the reports: days to payment, first pass, days in A/R and the work queues', async () => {
    const year = { from: '2026-01-01', to: '2026-12-31' }; const paid = await one(`select count(*)::int as n from o_claim where agency_id = $1 and submitted_at is not null and total_paid > 0 and paid_on >= agency_day(agency_id, submitted_at)`);
    const dar = await billing.daysInAr(b.ctx); expect.soft(dar.daysToPayment.claims, 'a denial is not a payment').toBe(paid.n);
    const first = totals(await report('first_pass_rate')); const shown = await billing.firstPass(b.ctx, year.from, year.to); expect.soft({ decided: shown.decided, clean: shown.right }, 'a corrected claim was not right the first time').toEqual({ decided: first.claims, clean: first.clean });
    // The same rate, the same answer: the metric library, the report and the billing page.
    const denial = await billing.denialRate(b.ctx, year.from, year.to); expect(totals(await report('denial_rate')).rate).toBeCloseTo(denial.rate!, 1); expect(await metric('denial_rate')).toBeCloseTo(denial.rate!, 1); expect(first.rate).toBeCloseTo(shown.firstPassRate!, 1);
    expect(await metric('days_to_payment')).toBe(dar.daysToPayment.median); expect(dar.outstanding).toBe(await metric('open_balance'));
    // 75 for every service on a sent claim, 50 for the corrected one; the voided one is not billed any more.
    expect(dar.chargesLast90Days).toBe(75 * 10 + 50); expect(dar.daysInAr).toBeCloseTo(dar.outstanding / (800 / 90), 1);
    expect(await plain(`select 1 from o_claim where agency_id = $1 and total_paid = 0 and paid_on is not null and not exists (select 1 from o_billing_transaction x where x.claim_id = o_claim.id and x.type = 'payment')`), 'a denied claim has no payment date').toEqual([]);
    // A charge the first payer decided and a second payer has: its 15 stands on two claims and is owed once. Decide the second claim too, so that both stand in the queue.
    const [second] = await plain(`select id from o_claim where agency_id = $1 and primary_claim_id is not null`); await answer(second!.id, 0, { denied: true, adjustments: [{ group: 'CO', reason: '45', amount: 0 }] }, b.payer2.id);
    const { workQueues } = await import('../../src/modules/billing/reports.js');
    const queue = (await workQueues(b.ctx)).queues.find((x) => x.key === 'balance')!; const once = await one(`select sum(l.balance)::float as n from o_service_line l join o_claim c on c.id = l.claim_id where l.agency_id = $1 and c.status = 'adjudicated' and l.balance > 0`); expect.soft(queue.amount, 'a charge with two payers counts once').toBe(once.n);
  });
});
