// Posting payments: rules per payer and reason code, figures that don't add up, corrections, payment rosters by member and month, the search of what was
// posted, unapplied payer money in the ledger, and the first payer's decision with a paper claim. Runs only against a throwaway database; everything is fictional.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { billingAgency } from './agency.js';

const url = process.env.TEST_DATABASE_URL;
describe.skipIf(!url)('payments from payers', () => {
  let t: Awaited<ReturnType<typeof billingAgency>>; let trace = 0; const on = '2026-12-10';
  beforeAll(async () => { t = await billingAgency(url!); await import('../../src/modules/billing/remittance-work.js'); await import('../../src/modules/billing/payer-credit.js'); await import('../../src/modules/billing/payment-batches.js'); }, 180_000);
  afterAll(async () => { await t?.end(); });
  const sent = async (over: Record<string, unknown> = {}) => { const c = await t.approvedClaim(over); await t.sql(`update o_claim set status = 'submitted', submitted_at = '2026-11-20T18:00:00Z' where id = $1`, [c.claim.id]); return c; };
  const pay = (claimId: string, line: Record<string, unknown>, more: Record<string, unknown> = {}) => t.posting.createManualRemittance(t.ctx, { payerId: t.payer.id, paymentDate: on, paymentReference: `ZZTEST-${(trace += 1)}`, paymentMethod: 'check', totalPaid: Number(line.paid), lines: [{ claimId, ...line } as never], ...more });
  const lineOf = async (remittanceId: string) => (await t.sql(`select * from o_remittance_line where remittance_id = $1 and deleted_at is null order by created_at`, [remittanceId]))[0]!;

  it('asks what a difference is, and keeps a posting error back until the line is corrected', async () => {
    const { claim, line } = await sent();
    await expect(pay(claim.id, { paid: 50 })).rejects.toThrow('$25.00 of the charge is not explained'); await expect(pay(claim.id, { paid: 90, difference: 'underpayment' })).rejects.toThrow('That is not an underpayment');
    expect((await t.sql(`select count(*)::int as n from o_remittance where agency_id = $1 and payment_reference like 'ZZTEST-%'`, [t.ctx.agency.id]))[0]!.n).toBe(0);
    const wrong = await pay(claim.id, { paid: 50, difference: 'posting_error', comment: 'ZZTEST letter unreadable' }); expect(wrong.problems[0]).toContain('$25.00 is not explained'); expect(wrong.posting).toMatchObject({ posted: 0, held: 1 });
    expect(wrong.remittance).toMatchObject({ claims_done: 0, claims_waiting: 1, balanced: false });
    const l = await lineOf(wrong.remittance.id); await t.act(t.ctx, 'edit_remittance_line', { remittance_line_id: l.id, adjustments: [{ group: 'co', reason: '45', amount: 25 }] });
    expect(await t.read('remittance', wrong.remittance.id)).toMatchObject({ balanced: true, issues: [] });
    expect(await t.posting.postRemittance(t.ctx, wrong.remittance.id)).toMatchObject({ posted: 1, held: 0, remittance: { claims_done: 1, claims_waiting: 0 } });
    expect(await t.read('service_line', line.id)).toMatchObject({ paid: 50, adjusted: 25, balance: 0 }); await expect(t.act(t.ctx, 'edit_remittance_line', { remittance_line_id: l.id, paid: 75 })).rejects.toThrow('This line is posted');
    expect((await t.sql(`select notes from o_billing_transaction where remittance_line_id = $1 and type = 'payment'`, [l.id]))[0]!.notes).toBe('ZZTEST letter unreadable');
  });

  it('leaves a pending difference on the balance and follows up an underpayment', async () => {
    const a = await sent(); await pay(a.claim.id, { paid: 50, allowed: 50, adjustments: [{ group: 'PR', reason: '2', amount: 5 }], difference: 'pending' }); expect(await t.read('service_line', a.line.id)).toMatchObject({ paid: 50, balance: 25 });
    const b = await sent(); await t.sql(`update o_service_line set expected = null where id = $1`, [b.line.id]); await pay(b.claim.id, { paid: 60, difference: 'underpayment' });
    expect((await t.sql(`select type, amount::float as amount from o_work_item where claim_id = $1`, [b.claim.id]))).toEqual([{ type: 'underpayment', amount: 15 }]);
  });

  it('posts by the approved rule of the payer and code, after a second person approved it', async () => {
    const ask = (input: Record<string, unknown>) => t.act(t.ctx, 'ask_posting_rule', { payer_id: t.payer.id, note: 'ZZTEST letter of the plan', ...input });
    await expect(ask({ reason: 'ZZZ', action: 'member' })).rejects.toThrow('not on the list'); const rule = await ask({ reason: '97', action: 'case_rate' }); await expect(ask({ reason: '97', action: 'denial' })).rejects.toThrow('already waiting');
    const zero = async () => { const c = await sent(); const r = await pay(c.claim.id, { paid: 0, adjustments: [{ group: 'CO', reason: '97', amount: 75 }] }); return (await lineOf(r.remittance.id)).result; };
    expect(await zero()).toBe('denied'); await expect(t.act(t.ctx, 'decide_posting_rule', { rule_id: rule.id, approve: true })).rejects.toThrow('someone else must approve'); await t.act(t.approver, 'decide_posting_rule', { rule_id: rule.id, approve: true }); expect(await zero()).toBe('zero_pay_encounter');
    const deny = await ask({ reason: '253', action: 'denial' }); await t.act(t.approver, 'decide_posting_rule', { rule_id: deny.id, approve: true }); const c = await sent();
    const saved = await pay(c.claim.id, { paid: 70, adjustments: [{ group: 'CO', reason: '253', amount: 5 }] }, { post: false }); const l = await lineOf(saved.remittance.id);
    expect((await t.posting.proposals(t.ctx, saved.remittance, [l]))[l.id]).toMatchObject({ result: 'underpaid', opens: 'denial', amount: 5, held: null }); await t.posting.postRemittance(t.ctx, saved.remittance.id); expect(await t.read('service_line', c.line.id)).toMatchObject({ paid: 70, adjusted: 0, balance: 5 });
    await t.act(t.ctx, 'end_posting_rule', { rule_id: rule.id }); expect(await zero()).toBe('denied');
    const list = await t.act(t.ctx, 'list_posting_rules', {}); expect(list.rules.map((r: any) => [r.reason, r.action, r.status])).toEqual([['253', 'denial', 'approved']]);
    const { billingSettings, saveBillingSettings } = await import('../../src/modules/billing/store.js'); expect(t.posting.postsByItself(t.ctx, t.payer.id)).toBe(false); await saveBillingSettings(t.ctx, { autoPostPayers: { [t.payer.id]: true } }); expect(t.posting.postsByItself(t.ctx, t.payer.id)).toBe(true); expect(t.posting.postsByItself(t.ctx, t.payer2.id)).toBe(false); await saveBillingSettings(t.ctx, { autoPostPayers: {} }); expect(billingSettings(t.ctx).autoPost).toBe(false);
  });

  it('posts a roster to the charge of each member and month, and lists who is missing on either side', async () => {
    const program = await t.make('program', { name: 'ZZTEST Monthly program', code: 'ZZMONTH', type: 'ecm', status: 'active' });
    const contract = await t.make('payer_contract', { name: 'ZZTEST monthly contract', payer_id: t.payer.id, program_id: program.id, billing_provider_id: t.provider.id, effective_from: '2026-01-01', unit_rule: 'per_15_any', auth_required: false, claim_form: '837p', terms_confirmed: true, claim_grouping: 'member_month' });
    await t.make('rate', { contract_id: contract.id, service_code: 'G9008', modifier_1: 'U1', staff_classification: 'clinical', payment_basis: 'case_rate_month', amount: 300, charge_amount: 100, effective_from: '2026-01-01', contract_clause: 'ZZTEST' });
    const month = async () => { const c = await sent({ program_id: program.id }); const l = await t.read('service_line', c.line.id); return { ...c, line: l, cin: String(c.member.cin) }; };
    const full = await month(); const short = await month(); const missing = await month(); expect(Number(full.line.expected)).toBe(300); const noCharge = await t.member(); await t.make('episode', { member_id: noCharge.member.id, program_id: program.id, payer_id: t.payer.id, stage: 'enrolled', enrolled_on: '2026-10-01' });
    const file = `Member ID,Name,Month,Amount\n${full.cin},"Zztest, A",2026-11,300.00\n${short.cin},,11/2026,"$250.00"\n${noCharge.member.cin},,Nov 2026,300\n99999999Z,Nobody,2026-11,300\n`;
    const check = await t.act(t.ctx, 'check_payment_roster', { payer_id: t.payer.id, content: file });
    expect(check).toMatchObject({ rows: 4, total: 1150, months: ['2026-11'], problems: [], matched: 2, matched_total: 550 }); expect(check.other_amount).toMatchObject([{ paid: 250, expected: 300 }]); expect(check.open.map((o: any) => o.on_caseload)).toEqual([true, false]); expect(check.not_paid).toMatchObject([{ member_id: missing.member.id, why: 'Not on the roster' }]);
    const add = (more: Record<string, unknown>) => t.act(t.ctx, 'add_payment_roster', { payer_id: t.payer.id, content: file, payment_date: on, reference: 'ZZTEST ROSTER', method: 'check', total: 1150, ...more });
    await expect(add({ total: 1000 })).rejects.toThrow('The rows add up to $1150.00'); await expect(add({ content: `${file}x,,,\n` })).rejects.toThrow('Row 6'); const made = await add({}); expect(made).toMatchObject({ matched: 2, open: 2, not_paid: 1 }); await expect(add({})).rejects.toThrow('already added');
    expect(await t.posting.postRemittance(t.ctx, made.id)).toMatchObject({ posted: 2, unmatched: 2, held: 0, underpayments: 1, remittance: { claims_done: 2, claims_waiting: 2 } });
    const paid = await t.read('service_line', full.line.id); expect(paid.paid).toBe(300); expect((await t.act(t.ctx, 'list_roster_not_paid', { remittance_id: made.id })).members.map((m: any) => m.member_id)).toEqual([missing.member.id]);
  });

  it('finds what was posted, counts each charge once, and names who entered it', async () => {
    const { claim, member } = await sent(); await pay(claim.id, { paid: 70, adjustments: [{ group: 'CO', reason: '45', amount: 5 }] });
    const find = (input: Record<string, unknown>) => t.act(t.ctx, 'search_posted_claims', { member_id: member.id, ...input }); const all = await find({}); expect(all.claims).toHaveLength(1); expect(all.totals).toMatchObject({ claims: 1, charges: 1, charged: 75, paid: 70, adjusted: 5, balance: 0 });
    const today = (await import('../../src/lib/agency-date.js')).agencyToday(t.ctx);
    for (const yes of [{ type: 'adjustment' }, { posted: { from: today, to: today } }, { service: { from: '2026-11-01', to: '2026-11-30' } }, { submitted: { from: '2026-11-20', to: '2026-11-20' } }, { user_id: t.clinicianId }, { q: String(claim.number) }, { balance_to: 0 }, { payer_id: t.payer.id }]) expect((await find(yes)).claims, JSON.stringify(yes)).toHaveLength(1);
    for (const no of [{ type: 'write_off' }, { write_off_reason: 'small_balance' }, { posted: { to: '2026-01-01' } }, { owes: 'member' }, { owes: 'payer' }, { balance_from: 1 }, { tag: 'needs_review' }, { payer_id: t.payer2.id }]) expect((await find(no)).claims, JSON.stringify(no)).toHaveLength(0);
    const { entries } = await t.act(t.ctx, 'list_claim_postings', { claim_ids: [claim.id] }); expect(entries.map((e: any) => [e.type, e.amount, e.entered_by])).toEqual(expect.arrayContaining([['payment', 70, 'Avery Admin'], ['adjustment', 5, 'Avery Admin']]));
  });

  it('puts a reversed line back to post, closes what it opened, and holds the money of a line that cannot be posted', async () => {
    const { claim, line } = await sent(); await t.sql(`update o_service_line set expected = null where id = $1`, [line.id]); const saved = await pay(claim.id, { paid: 60, difference: 'underpayment' }); const l = await lineOf(saved.remittance.id);
    expect(await t.posting.recordDeposit(t.ctx, saved.remittance.id, { date: '2026-12-11', amount: 60 })).toMatchObject({ status: 'reconciled' });
    await t.posting.reverseRemittanceLine(t.ctx, l.id, 'ZZTEST wrong amount');
    expect(await t.read('service_line', line.id)).toMatchObject({ paid: 0, balance: 75 }); expect(await t.read('remittance', saved.remittance.id)).toMatchObject({ unposted: 60, claims_waiting: 1, to_post: true, status: 'new' });
    expect(await t.sql(`select status, outcome_code from o_work_item where claim_id = $1`, [claim.id])).toEqual([{ status: 'resolved', outcome_code: 'withdrawn' }]);
    expect(await t.posting.postRemittance(t.ctx, saved.remittance.id)).toMatchObject({ posted: 1 }); expect(await t.read('service_line', line.id)).toMatchObject({ paid: 60, balance: 15 });
    await t.posting.reverseRemittanceLine(t.ctx, l.id, 'ZZTEST wrong member'); expect(await t.read('service_line', line.id)).toMatchObject({ paid: 0, balance: 75 });
    const hold = { payer_id: t.payer.id, remittance_line_id: l.id, received_on: '2026-12-10', kind: 'unidentified', comment: 'ZZTEST asked the payer' };
    await expect(t.act(t.ctx, 'hold_payer_money', { ...hold, amount: 20 })).rejects.toThrow('The whole payment of the line is held: $60.00.'); await t.act(t.ctx, 'hold_payer_money', { ...hold, amount: 60 });
    expect(await t.read('remittance', saved.remittance.id)).toMatchObject({ unposted: 0, claims_waiting: 0, to_post: false, status: 'reconciled' }); expect(await t.posting.postRemittance(t.ctx, saved.remittance.id)).toMatchObject({ posted: 0 });
    expect(await t.read('service_line', line.id)).toMatchObject({ paid: 0, balance: 75 });
  });

  it('finds a claim by its member in a picker, and says whose it is', async () => {
    const { claim } = await sent(); const { lookupSearch } = await import('../../src/platform/engine.js'); const m = await t.read('member', claim.member_id);
    const found = (await lookupSearch(t.ctx, 'claim', String(m.last_name), 50)).find((o) => o.id === claim.id); expect(found).toMatchObject({ name: claim.number, subtitle: expect.stringContaining(String(m.last_name)) });
  });

  it('keeps unapplied payer money in the ledger to the last cent, refund included', async () => {
    const { line } = await sent(); const held = await t.act(t.ctx, 'hold_payer_money', { payer_id: t.payer.id, amount: 100, received_on: '2026-12-01', kind: 'unidentified', reference: 'ZZTEST 1', comment: 'ZZTEST no claim number' });
    const book = async (number: string) => (await t.sql(`select type, amount::float as amount from o_billing_transaction where agency_id = $2 and reason_text like $1 and type in ('payer_credit', 'payer_refund') and deleted_at is null order by created_at`, [`${number}%`, t.ctx.agency.id])).map((r: any) => [r.type, r.amount]);
    expect(await book(held.number)).toEqual([['payer_credit', 100]]); await t.act(t.ctx, 'apply_payer_credit', { credit_id: held.id, charge_id: line.id, amount: 40, reason: 'ZZTEST found the claim' });
    const ask = await t.act(t.ctx, 'request_payer_refund', { credit_id: held.id, amount: 60, reason: 'ZZTEST paid twice' }); expect(await book(held.number)).toHaveLength(2); await t.act(t.approver, 'decide_payer_refund', { refund_id: ask.id, approve: true }); await t.act(t.ctx, 'record_payer_refund', { refund_id: ask.id, method: 'check', sent_on: '2026-12-02', proof: 'ZZTEST 77' });
    expect(await book(held.number)).toEqual([['payer_credit', 100], ['payer_credit', -40], ['payer_refund', -60]]);
    // A credit from before the ledger entries gets its opening one with its first use.
    const old = await t.act(t.ctx, 'hold_payer_money', { payer_id: t.payer.id, amount: 30, received_on: '2026-12-01', kind: 'advance', comment: 'ZZTEST older credit' }); await t.sql(`delete from o_billing_transaction where agency_id = $2 and reason_text like $1`, [`${old.number}%`, t.ctx.agency.id]);
    await t.act(t.ctx, 'transfer_payer_credit', { credit_id: old.id, to_payer_id: t.payer2.id, amount: 10, reason: 'ZZTEST wrong name' }); expect(await book(old.number)).toEqual([['payer_credit', 30], ['payer_credit', -10]]);
  });

  it('finds a payment batch by check, claim, payer, member and date', async () => {
    const { claim, member } = await sent(); const { batch } = await t.act(t.ctx, 'save_payment_batch', { name: 'ZZTEST morning mail', deposit_date: on, control_total: 75 });
    const { items } = await t.act(t.ctx, 'add_batch_payment', { batch_id: batch.id, kind: 'payer', payer_id: t.payer.id, amount: 75, method: 'check', reference: 'ZZCHK-9', payment_date: on }); const saved = await pay(claim.id, { paid: 75 }, { post: false }); await (await import('../../src/modules/billing/payment-batches.js')).attachToBatch(t.ctx, items[0].id, saved.remittance);
    const n = async (i: Record<string, unknown>) => (await t.act(t.ctx, 'list_payment_batches', i)).batches.length; for (const yes of [{ q: 'zzchk-9' }, { q: String(claim.number) }, { q: 'morning' }, { q: String(batch.number) }, { payer_id: t.payer.id }, { member_id: member.id }, { from: on, to: on }]) expect(await n(yes), JSON.stringify(yes)).toBe(1);
    for (const no of [{ q: 'other' }, { payer_id: t.payer2.id }, { to: '2026-01-01' }, { status: 'posted' }]) expect(await n(no), JSON.stringify(no)).toBe(0);
  });

  it('bills other coverage before Medi-Cal, wherever it stands in the list, and prints the first payer’s decision with the next claim', async () => {
    const m = await t.member(); const other = await t.make('coverage', { member_id: m.member.id, payer_id: t.payer2.id, member_number_text: 'ZZ-COM-1', effective_date: '2026-01-01', rank: 2, status: 'active' }); const { resolveCoverage } = t.lines;
    expect((await resolveCoverage(t.ctx, m.member.id, '2026-11-03', null, { programType: 'bh' }))!.id).toBe(other.id); expect((await resolveCoverage(t.ctx, m.member.id, '2026-11-03', null, { programType: 'ecm' }))!.id).toBe(m.coverage.id);
    const { line } = await t.signedNote(m.member.id); const [built] = (await t.claims.buildClaims(t.ctx, { lineIds: [line!.id] })).claims; await t.sql(`update o_claim set status = 'submitted', payer_id = $2, coverage_id = $3 where id = $1`, [built!.id, t.payer2.id, other.id]);
    await t.posting.createManualRemittance(t.ctx, { payerId: t.payer2.id, paymentDate: on, paymentReference: 'ZZTEST PRIMARY', totalPaid: 50, lines: [{ claimId: built!.id, paid: 50, allowed: 60, adjustments: [{ group: 'CO', reason: '45', amount: 15 }, { group: 'PR', reason: '2', amount: 10 }] }] });
    const [next] = await t.sql(`select id, payer_id, payer_rank::int as payer_rank from o_claim where primary_claim_id = $1 and deleted_at is null`, [built!.id]); expect(next).toMatchObject({ payer_id: t.payer.id, payer_rank: 2 });
    const [page] = (await (await import('../../src/modules/billing/remittance-work.js')).primaryRemittance(t.ctx, next!.id))!; expect(page).toMatchObject({ payer: 'ZZTEST Second Plan', member_id: 'ZZ-COM-1', payments: [{ date: on, reference: 'ZZTEST PRIMARY' }], totals: { charged: 75, paid: 50, member: 10 } }); expect(page!.codes.map((c) => c.code)).toEqual(['CO-45', 'PR-2']);
    // The claim to Medi-Cal is explained against what the first payer left open.
    const second = await pay(next!.id, { paid: 10 }); expect(second.problems).toEqual([]); expect(await t.read('service_line', line!.id)).toMatchObject({ paid: 60, balance: 0 });
  });
});
