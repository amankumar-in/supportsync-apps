// Billing setup rules (BILL-001 to 041 and 075): the billing provider by date, who is reported, daily units, case rates, plans that pay nothing per line,
// overpayment dates, sent charges after a past-dated rate change, amounts hidden without "Rates: view", alerts, coding releases and dropdown values.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { billingAgency } from './agency.js';

const url = process.env.TEST_DATABASE_URL;
const SYSTEM = Symbol.for('supportsync.system_write');
describe.skipIf(!url)('billing setup rules', () => {
  let t: Awaited<ReturnType<typeof billingAgency>>;
  const codes = (l: any) => ((l.check_results?.findings ?? []) as any[]).filter((f) => f.level === 'hold').map((f) => f.code);
  const again = async (l: any) => (await import('../../src/modules/billing/lines.js')).recheckLine(t.ctx, String(l.id));
  const patch = (object: string, id: unknown, values: Record<string, unknown>) => t.engine.updateRecord(t.ctx, object, String(id), { ...values, [SYSTEM]: true }, { system: true });
  const rule = (values: Record<string, unknown>) => t.make('payer_coding_rule', { payer_id: t.payer.id, effective_from: '2026-01-01', status: 'agency_policy', source: 'ZZTEST policy', ...values });
  const drop = (r: any) => t.engine.deleteRecord(t.ctx, 'payer_coding_rule', String(r.id), { system: true });
  const docOf = async (claimId: unknown) => (await import('../../src/modules/billing/claims.js')).buildClaimDoc(t.ctx, await t.read('claim', claimId));
  beforeAll(async () => { t = await (await import('./agency.js')).billingAgency(url!); await import('../../src/modules/billing/claim-extra.js'); await import('../../src/modules/setup/picklist-actions.js'); }, 240_000);
  afterAll(async () => { await t?.end(); });

  it('uses only the billing provider in effect on the date of service', async () => {
    const m = await t.member(); const { line } = await t.signedNote(m.member.id); expect(line!.status).toBe('ready');
    await patch('billing_provider', t.provider.id, { effective_from: '2026-11-10' });
    const held = await again(line); expect(codes(held)).toContain('billing_provider_not_in_effect'); expect(held.hold_reasons).toContain('setup_incomplete');
    await patch('billing_provider', t.provider.id, { effective_from: '2026-01-01' });
    // Saving the provider checks the waiting charges again by itself.
    await expect.poll(async () => (await t.read('service_line', line!.id)).status, { timeout: 20_000 }).toBe('ready');
    await expect(t.make('billing_provider', { legal_name: 'ZZTEST Lab', npi: '1234567893', clia_number: '12345' })).rejects.toThrow();
  });

  it('reports staff without an NPI as the payer says, and holds the charge without a rule', async () => {
    const [none] = await t.sql(`select id from o_payer_coding_rule where payer_id = $1 and kind = 'no_npi'`, [t.payer.id]); const m = await t.member();
    const chw = { author_id: t.chwId, signed_by: t.chwId, start_time: '13:00', end_time: '13:30', duration_minutes: 30 };
    await drop(none); const { line } = await t.signedNote(m.member.id, chw); expect(codes(line)).toContain('no_npi_rule'); expect(line!.status).toBe('held');
    // A rule nobody answered is not a rule.
    const open = await rule({ kind: 'no_npi', report_as: 'billing_only', status: 'not_configured', source: null }); expect(codes(await again(line))).toContain('no_npi_rule'); await drop(open);
    const sup = await rule({ kind: 'no_npi', report_as: 'supervisor' }); expect(codes(await again(line))).toContain('supervisor_missing');
    await patch('service_line', line!.id, { supervising_user_id: t.clinicianId }); expect((await again(line)).status).toBe('ready');
    const claim = (await t.claims.buildClaims(t.ctx, { lineIds: [String(line!.id)] })).claims[0]!; const doc = await docOf(claim.id); expect(doc.lines[0]!.rendering).toMatchObject({ npi: '1245319599' });
    await drop(sup); await rule({ kind: 'no_npi', report_as: 'billing_only' }); expect((await docOf(claim.id)).lines[0]!.rendering).toBeNull();
  });

  it('adds the modifiers of the supervision rule, places taxonomy codes and maps the place of service', async () => {
    const made = [await rule({ kind: 'incident_to', report_as: 'supervising_too', applies_to: 'unlicensed', modifiers: 'HM' }).catch(() => rule({ kind: 'incident_to', report_as: 'person_and_supervisor', applies_to: 'unlicensed', modifiers: 'HM' })), await rule({ kind: 'taxonomy', report_as: 'billing' }), await rule({ kind: 'place_of_service', contact_method: 'in_person', place_of_service: '99' })];
    const m = await t.member(); const { line } = await t.signedNote(m.member.id, { author_id: t.chwId, signed_by: t.chwId });
    await patch('service_line', line!.id, { supervising_user_id: t.clinicianId }); const ready = await again(line);
    expect(codes(ready)).toEqual([]); expect([ready.modifier_1, ready.modifier_2]).toEqual(['U2', 'HM']); expect(ready.place_of_service).toBe('99'); expect(Number(ready.expected)).toBe(75);
    const claim = (await t.claims.buildClaims(t.ctx, { lineIds: [String(line!.id)] })).claims[0]!; const doc = await docOf(claim.id);
    expect(doc.lines[0]!.supervising).toMatchObject({ npi: '1245319599' }); expect(doc.billingProvider.taxonomy).toBe('251B00000X');
    const other = await t.member(); const own = await t.signedNote(other.member.id); expect(own.line!.modifier_2 ?? null).toBeNull();
    const second = (await t.claims.buildClaims(t.ctx, { lineIds: [String(own.line!.id)] })).claims[0]!; expect((await docOf(second.id)).lines[0]!.rendering?.taxonomy ?? null).toBeNull();
    for (const r of made) await drop(r);
  });

  it('adds up the minutes of a day when the contract says so', async () => {
    await patch('payer_contract', t.contract.id, { unit_aggregation: 'day_sum', unit_rule: 'per_15_rule_of_8' });
    const m = await t.member(); const a = await t.signedNote(m.member.id, { start_time: '09:00', end_time: '09:10', duration_minutes: 10 }); const b = await t.signedNote(m.member.id, { start_time: '15:00', end_time: '15:10', duration_minutes: 10 });
    const [x, y] = [await again(a.line), await again(b.line)]; expect(Number(x.units)).toBe(1); expect(Number(y.units)).toBe(0); expect(String(y.unit_rule_used)).toContain('20 minutes'); expect(y.status).not.toBe('ready');
    await patch('payer_contract', t.contract.id, { unit_aggregation: 'per_contact', unit_rule: 'per_15_any' });
  });

  it('expects nothing per line under capitation, and one payment under a monthly case rate', async () => {
    const other = await t.make('program', { name: 'ZZTEST Monthly', code: `ZM${Date.now() % 100000}`, type: 'other', status: 'active' });
    const k = await t.make('payer_contract', { name: 'ZZTEST monthly', payer_id: t.payer.id, program_id: other.id, billing_provider_id: t.provider.id, effective_from: '2026-01-01', unit_rule: 'per_15_any', claim_form: '837p', terms_confirmed: true, filing_rule: 'months_after_service_month', filing_months: 6, case_rate_trigger: 'first_in_person' });
    const rate = await t.make('rate', { contract_id: k.id, service_code: 'G9012', modifier_1: 'U2', payment_basis: 'case_rate_month', amount: 300, effective_from: '2026-01-01', contract_clause: 'Fictional' });
    const m = await t.member(); const visit = (date: string, over = {}) => t.signedNote(m.member.id, { program_id: other.id, service_code: 'G9012', modifiers: 'U2', service_date: date, author_id: t.chwId, signed_by: t.chwId, ...over });
    const call = (await visit('2026-11-04', { contact_method: 'phone' })).line!; const seen = (await visit('2026-11-05')).line!;
    expect(Number(seen.expected)).toBe(300); const first = await t.read('service_line', call.id); expect(Number(first.expected ?? 0)).toBe(0); expect(first.encounter_only).toBe(true); expect(first.case_rate_line_id).toBe(seen.id);
    await patch('rate', rate.id, { payment_basis: 'capitation', amount: 40 }); const cap = await again(seen); expect(Number(cap.expected)).toBe(0); expect(cap.encounter_only).toBe(true); expect(codes(cap)).not.toContain('rate_not_set');
  });

  it('counts the return date of an overpayment by the contract', async () => {
    const { overpaymentDue } = await import('../../src/modules/billing/payer-rules.js'); const m = await t.member(); const { line } = await t.signedNote(m.member.id); const q = { agencyId: t.ctx.agency.id, query: t.db.query };
    expect(await overpaymentDue(q as any, { lineId: line!.id, found: '2026-11-30' })).toBeNull();
    await patch('payer_contract', t.contract.id, { overpayment_rule: 'days_from_identified', overpayment_days: 45 }); expect(await overpaymentDue(q as any, { lineId: line!.id, found: '2026-11-30' })).toBe('2027-01-14');
    await patch('payer_contract', t.contract.id, { overpayment_rule: 'months_from_remittance', overpayment_months: 2, overpayment_days: null }); expect(await overpaymentDue(q as any, { lineId: line!.id, found: '2026-12-31' })).toBe('2027-02-28');
  });

  it('keeps the contract with a rate change, and lets one person decide only while the exception is on', async () => {
    await import('../../src/modules/billing/payer-credit.js'); const c = await import('../../src/modules/billing/changes.js'); const [r] = await t.sql(`select id from o_rate where contract_id = $1 and service_code = 'G9012' and deleted_at is null limit 1`, [t.contract.id]);
    const ask = () => c.requestChange(t.ctx, { object: 'rate', recordId: r!.id, action: 'update', values: { charge_amount: 77 }, sourceReference: 'ZZTEST amendment 2' }); const refund = async () => {
      const held = await t.act(t.ctx, 'hold_payer_money', { payer_id: t.payer.id, amount: 15, received_on: '2026-12-01', kind: 'advance', comment: 'ZZTEST advance' }); return t.act(t.ctx, 'request_payer_refund', { credit_id: held.id, amount: 15, reason: 'ZZTEST back' });
    };
    const change = await ask(); expect((change.before as any).contract_id).toBe(t.contract.id); const back = await refund();
    await expect(c.approveChange(t.ctx, String(change.id))).rejects.toThrow(/than the requester must approve|someone else must approve/); await expect(t.act(t.ctx, 'decide_payer_refund', { refund_id: back.id, approve: true })).rejects.toThrow(/someone else|than the requester/i);
    await c.requestSinglePersonException(t.ctx, 'ZZTEST one biller'); await c.approveSinglePersonException(t.approver);
    try { expect(await c.approveChange(t.ctx, String(change.id))).toMatchObject({ status: 'applied' }); await t.act(t.ctx, 'decide_payer_refund', { refund_id: back.id, approve: true }); } finally { await c.turnOffSinglePersonException(t.ctx); }
  });

  it('lists sent charges after a past-dated rate change, and changes nothing by itself', async () => {
    const { requestChange, approveChange } = await import('../../src/modules/billing/changes.js'); const sent = await t.approvedClaim(); await patch('claim', sent.claim.id, { status: 'accepted', payer_claim_number: 'ZZPCN1' });
    const [r] = await t.sql(`select id from o_rate where contract_id = $1 and service_code = 'G9008' and modifier_1 = 'U1' and modifier_2 is null`, [t.contract.id]);
    const change = await requestChange(t.ctx, { object: 'rate', recordId: r!.id, action: 'update', values: { amount: 30 }, effectiveDate: '2026-11-01', sourceReference: 'ZZTEST amendment 1' }); await approveChange(t.approver, String(change.id));
    const list = await t.act(t.ctx, 'list_retro_charges', { change_id: change.id }); const mine = list.charges.find((x: any) => x.id === sent.line.id); expect(mine).toMatchObject({ old_expected: 75, new_expected: 90, decision: null });
    expect(Number((await t.read('service_line', sent.line.id)).expected)).toBe(75);
    await t.act(t.ctx, 'decide_retro_charges', { change_id: change.id, charge_ids: [sent.line.id], decision: 'correct', instruction: 'ZZTEST: plan asked for corrected claims' });
    const after = await t.read('service_line', sent.line.id); expect(Number(after.expected)).toBe(90); expect(await t.read('claim', after.claim_id)).toMatchObject({ frequency: '7', status: 'draft' });
    expect((await t.act(t.ctx, 'list_retro_charges', { change_id: change.id })).charges.find((x: any) => x.id === sent.line.id).decision).toBe('correct');
  });

  it('bills a sent charge again on a new first claim with the new price, but not while the plan’s payment stands', async () => {
    const { requestChange, approveChange } = await import('../../src/modules/billing/changes.js'); const claims = await import('../../src/modules/billing/claims.js');
    const free = await t.approvedClaim(); const paid = await t.approvedClaim(); await patch('claim', free.claim.id, { status: 'accepted', payer_claim_number: 'ZZPCN2' }); await patch('claim', paid.claim.id, { status: 'adjudicated', payer_claim_number: 'ZZPCN3', total_paid: 40 });
    const [r] = await t.sql(`select id from o_rate where contract_id = $1 and service_code = 'G9008' and modifier_1 = 'U1' and modifier_2 is null and deleted_at is null order by effective_from desc limit 1`, [t.contract.id]);
    const change = await requestChange(t.ctx, { object: 'rate', recordId: r!.id, action: 'update', values: { amount: 32 }, effectiveDate: '2026-11-01', sourceReference: 'ZZTEST amendment 2' }); await approveChange(t.approver, String(change.id));
    const out = await t.act(t.ctx, 'decide_retro_charges', { change_id: change.id, charge_ids: [free.line.id, paid.line.id], decision: 'rebill', instruction: 'ZZTEST: plan wants a new claim' });
    expect(out).toMatchObject({ done: 1 }); expect(out.failed[0]).toContain('The plan paid $40.00');
    const line = await t.read('service_line', free.line.id); expect(Number(line.expected)).toBe(96); const next = await t.read('claim', line.claim_id); expect(next).toMatchObject({ frequency: '1', status: 'draft', original_claim_id: free.claim.id, rebilled: true });
    expect((await claims.buildClaimDoc(t.ctx, next)).originalPayerClaimNumber).toBeNull(); expect(await t.read('claim', free.claim.id)).toMatchObject({ status: 'superseded' }); expect((await t.read('service_line', paid.line.id)).claim_id).toBe(paid.claim.id);
    await claims.voidClaim(t.ctx, next.id, 'ZZTEST not needed'); expect((await t.read('service_line', free.line.id)).claim_id).toBe(free.claim.id); expect(await t.read('claim', free.claim.id)).toMatchObject({ status: 'accepted' });
  });

  it('filters lists and claim building by a category of payers', async () => {
    await patch('payer', t.payer.id, { category: 'medi_cal_plans' }); const m = await t.member(); const { line } = await t.signedNote(m.member.id); const { buildClaims } = await import('../../src/modules/billing/claims.js');
    expect((await buildClaims(t.ctx, { memberId: String(m.member.id), payerCategory: 'medicare' })).claims).toHaveLength(0); expect((await t.read('service_line', line!.id)).claim_id).toBeNull();
    expect((await buildClaims(t.ctx, { memberId: String(m.member.id), payerCategory: 'medi_cal_plans' })).claims).toHaveLength(1);
    for (const m of ['balances', 'rejection-work', 'batch-work', 'payment-batches', 'remittance-work']) await import(`../../src/modules/billing/${m}.ts`);
    const count = async (name: string, input: Record<string, unknown>, key: string) => (await t.act(t.ctx, name, input))[key].length as number;
    for (const [name, key] of [['list_open_balances', 'balances'], ['list_payer_files', 'files'], ['list_rejections', 'groups'], ['list_payment_batches', 'batches']] as const) {
      expect(await count(name, { payer_category: 'medicare' }, key)).toBe(0); expect(await count(name, { payer_category: 'medi_cal_plans' }, key)).toBe(await count(name, { payer_id: t.payer.id }, key));
    }
  });

  it('shows no amount and no tax ID to people without the permission', async () => {
    const { hideRates, mayHoldRates } = await import('../../src/modules/billing/rates-hidden.js'); const m = await t.member(); const { line } = await t.signedNote(m.member.id);
    const can = (...no: string[]) => ({ ...t.ctx, can: (p: string) => !no.includes(p) }); const without = can('rate.view', 'phi.sensitive');
    const seen = await t.engine.getRecord(without as any, 'service_line', String(line!.id)); expect(seen.expected).toBeNull(); expect(seen.charge).toBeNull(); expect(Number((await t.engine.getRecord(t.ctx, 'service_line', String(line!.id))).charge)).toBeGreaterThan(0);
    await expect(t.engine.listRecords(without as any, 'service_line', { sort: [{ field: 'expected', dir: 'desc' }] } as any)).rejects.toThrow('does not show');
    expect(await hideRates(async () => without as any, { claim: { id: 'x', total_charge: 10, units: 3 }, message: 'Priced at $25.00' })).toEqual({ claim: { id: 'x', total_charge: null, units: 3 }, message: 'Priced at an amount' });
    expect([mayHoldRates('/api/billing/claims/1'), mayHoldRates('/api/billing/receipts?x=1')]).toEqual([true, false]);
    // The tax ID opens with the billing setup permission, on its own page only.
    const setup = can('phi.sensitive'); expect((await t.engine.getRecord(setup as any, 'billing_provider', String(t.provider.id))).tax_id).toContain('6789'); expect((await t.engine.listRecords(setup as any, 'billing_provider', {} as any) as any).records[0]!.tax_id).toBe('•••••');
    expect((await t.engine.getRecord(can('billing_provider.edit') as any, 'billing_provider', String(t.provider.id))).tax_id).toBe('•••••');
  });

  it('tells the owner of the contract and the supervisors before the last day to file, once per stage', async () => {
    const { filingAlerts } = await import('../../src/modules/billing/denials.js'); const { addDays } = await import('../../src/lib/agency-date.js'); const { today } = await import('../../src/modules/billing/store.js');
    await patch('payer_contract', t.contract.id, { billing_owner_id: t.approver.user.id }); const m = await t.member(); const { line } = await t.signedNote(m.member.id); await t.sql(`update o_service_line set filing_deadline = $2 where id = $1`, [line!.id, addDays(today(t.ctx), 2)]);
    const told = async () => (await t.sql(`select title from notification where user_id = $1 and title like '%left to file%'`, [t.approver.user.id])).length;
    expect(await filingAlerts(t.ctx)).toBeGreaterThan(0); expect(await told()).toBe(1); expect(await filingAlerts(t.ctx)).toBe(0);
  });

  it('loads coding edits for the codes in use, and asks what an added value counts as', async () => {
    const { codingFacts } = await import('../../src/modules/billing/coding-edits.js'); const { today } = await import('../../src/modules/billing/store.js'); void today;
    for (const code of ['G9008', 'G9012']) if (!(await t.sql(`select 1 from o_service_code where agency_id = $1 and code = $2 and deleted_at is null`, [t.ctx.agency.id, code])).length) await t.make('service_code', { code, name: `ZZTEST ${code}`, active: true });
    const pair = (a: string, b: string) => ({ code1: a, code2: b, effective_on: '2026-10-01', deleted_on: null, modifier_ok: false });
    expect(await t.act(t.ctx, 'load_coding_release', { kind: 'pairs', edition: '2026 Q4', effective_on: '2026-10-01', left_out: 9, pairs: [pair('G9008', 'G9012'), pair('G9008', '99213')] })).toEqual({ rows: 1 });
    const m = await t.member(); const a = await t.signedNote(m.member.id); const ask = (date: string) => codingFacts({ id: '00000000-0000-4000-8000-000000000000', agencyId: t.ctx.agency.id, memberId: String(m.member.id), staffId: t.clinicianId, date, code: 'G9012', modifiers: [], units: 1 }, 'applies');
    expect((await ask('2026-11-03')).pairs).toMatchObject([{ with: 'G9008', charge: a.line!.number }]);
    await expect(t.act(t.ctx, 'add_picklist_values', { key: 'write_off_reason', labels: ['ZZTEST County waiver'] })).rejects.toThrow('Counts as');
    await t.act(t.ctx, 'add_picklist_values', { key: 'write_off_reason', labels: ['ZZTEST County waiver'], counts_as: 'charity_or_hardship' });
    expect((await t.act(t.ctx, 'get_picklist', { key: 'write_off_reason' })).options.find((o: any) => o.label === 'ZZTEST County waiver')).toMatchObject({ counts_as: 'charity_or_hardship' });
  });

  it('asks once, from August on, to prepare for the diagnosis codes of 1 October', async () => {
    const { askForNewCodes } = await import('../../src/modules/billing/charge-work.js'); const clock = await import('../../src/lib/clock.js'); const before = clock.now().getTime() - Date.now();
    const at = (day: string) => clock.setClockOffset(new Date(`${day}T18:00:00Z`).getTime() - Date.now());
    try {
      at('2027-07-31'); expect(await askForNewCodes(t.ctx)).toBe(false); at('2027-08-02'); expect(await askForNewCodes(t.ctx)).toBe(true); expect(await askForNewCodes(t.ctx)).toBe(false);
      expect(await t.sql(`select subject, due_date::text from o_task where agency_id = $1 and source_key = 'icd10_release:2027'`, [t.ctx.agency.id])).toEqual([{ subject: 'Prepare for the diagnosis code changes on Oct 1, 2027', due_date: '2027-09-15' }]);
    } finally { clock.setClockOffset(before); }
  });
  it('copies the rates of a contract to a new period, all of them or none', async () => {
    const { approveChange } = await import('../../src/modules/billing/changes.js'); const own = await t.make('payer_contract', { payer_id: t.payer.id, name: 'ZZTEST Copied contract', effective_from: '2026-01-01' }); const rate = (service_code: string, effective_from: string) => t.make('rate', { contract_id: own.id, service_code, amount: 10, charge_amount: 20, effective_from });
    await rate('G9008', '2026-01-01'); await rate('G9012', '2026-01-01'); const asked = async () => Number((await t.sql(`select count(*)::int as n from o_billing_change where agency_id = $1 and source_reference = 'ZZTEST amendment 3, page 1'`, [t.ctx.agency.id]))[0]!.n);
    const input = { contract_id: own.id, day: '2027-01-01', source: 'ZZTEST amendment 3, page 1' };
    await expect(t.act(t.ctx, 'copy_contract_rates', { ...input, day: '2025-01-01' })).rejects.toThrow('No rate is in effect'); expect(await asked()).toBe(0);
    expect(await t.act(t.ctx, 'copy_contract_rates', input)).toEqual({ copied: 2 }); expect(await asked()).toBe(4);
    const ends = await t.sql(`select id from o_billing_change where agency_id = $1 and source_reference = $2 and action = 'update' order by created_at limit 1`, [t.ctx.agency.id, input.source]);
    await approveChange(t.approver as any, String(ends[0]!.id));
    expect((await t.sql(`select effective_to::text from o_rate where contract_id = $1 and effective_to is not null`, [own.id])).map((r: any) => r.effective_to)).toEqual(['2026-12-31']);
  });

  it('carries an outside laboratory test on the claim and in the file', async () => {
    const { build837P, isLabCode } = await import('../../src/modules/billing/edi837.js'); expect([isLabCode('80305'), isLabCode('G9008')]).toEqual([true, false]);
    const m = await t.member(); const { line } = await t.signedNote(m.member.id); const claim = (await t.claims.buildClaims(t.ctx, { lineIds: [String(line!.id)] })).claims[0]!;
    await expect(t.act(t.ctx, 'save_claim_information', { claim_id: claim.id, outside_lab: true })).rejects.toThrow('Laboratory charge');
    await t.act(t.ctx, 'save_claim_information', { claim_id: claim.id, outside_lab: true, outside_lab_amount: 12.5, outside_lab_npi: '1234567893', admitted_on: '2026-11-01', admitted_at: '08:15', discharged_on: '2026-11-02', discharged_at: '10:00' });
    const doc = await docOf(claim.id); doc.lines[0]!.code = '80305'; doc.billingProvider.clia = '05D1234567';
    const text = build837P([doc], (await import('./samples.js')).envelope()).text;
    expect(text).toContain('PS1*1234567893*12.5'); expect(text).toContain('NM1*QB*2******XX*1234567893'); expect(text).toContain('REF*X4*05D1234567');
  });
});
