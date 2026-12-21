import { describe, expect, it } from 'vitest';
import { describe999Error, parse277CA, parse999 } from '../../src/modules/billing/edi-acks.js';
import { parse835 } from '../../src/modules/billing/edi835.js';
import { allocate, balanceEffect, planLine, type PostingRules } from '../../src/modules/billing/posting-rules.js';
import { CARC, RARC, carcText, dhcsServiceCodes, rootCauseFor } from '../../src/modules/billing/reference.js';
import { ack277, ack999, remit835 } from './samples.js';

const rules: PostingRules = { contractualCarcs: ['45', '253'], caseRateCarcs: [], underpaymentTolerance: 0.01 };

describe('835 remittance', () => {
  const [remit] = parse835(remit835());

  it('reads the payment, the payer and the trace number', () => {
    expect(remit!.payment).toMatchObject({ amount: 50, method: 'ACH', date: '2026-12-18', trace: 'EFT20261218001', creditDebit: 'C' });
    expect(remit!.payer).toMatchObject({ name: 'ZZTEST HEALTH PLAN', id: '95386', ein: '953865941' });
    expect(remit!.payee).toMatchObject({ npi: '1234567893', taxId: '123456789' });
    expect(remit!.productionDate).toBe('2026-12-17');
  });

  it('reads each claim, its status and its lines', () => {
    expect(remit!.claims.map((c) => [c.patientControlNumber, c.status, c.charge, c.paid, c.payerClaimNumber])).toEqual([
      ['CLM-000001', '1', 100, 100, 'PCN0001'], ['CLM-000002', '1', 100, 60, 'PCN0002'], ['CLM-000003', '4', 300, 0, 'PCN0003'], ['CLM-000004', '22', -100, -100, 'PCN0000'],
    ]);
    expect(remit!.claims[0]!.patient).toEqual({ lastName: 'ZZTEST RIVERA', firstName: 'ALMA', memberId: '91234567A' });
    expect(remit!.claims[0]!.services[0]).toMatchObject({ code: 'G9008', modifiers: ['U1'], charge: 100, paid: 100, unitsPaid: 4, serviceDate: '2026-11-01', lineControl: 'CHG-000001', allowed: 100 });
    expect(remit!.claims[1]!.services[0]!.adjustments).toEqual([{ group: 'CO', reason: '45', amount: 40, quantity: null }]);
    const denied = remit!.claims[2]!;
    expect(denied.patientResponsibility).toBe(100);
    expect(denied.services.map((s) => [s.code, s.modifiers.join(','), s.adjustments[0]!.group, s.adjustments[0]!.reason, s.lineControl])).toEqual([
      ['G9008', 'U1', 'CO', '197', 'CHG-000003'], ['G9008', 'U1,GQ', 'CO', '16', 'CHG-000004'], ['G9012', 'U2', 'PR', '1', 'CHG-000005'],
    ]);
    expect(denied.services[1]!.remarks).toEqual(['MA130']);
    expect(remit!.claims[3]!.services[0]).toMatchObject({ charge: -100, paid: -100, unitsPaid: -4 });
  });

  it('reads provider-level adjustments and checks that the file adds up', () => {
    expect(remit!.providerAdjustments).toEqual([
      { providerId: '1234567893', fiscalPeriod: '2026-12-31', reason: 'WO', reference: 'PCN0099', amount: 25 },
      { providerId: '1234567893', fiscalPeriod: '2026-12-31', reason: 'L6', reference: 'INT001', amount: -15 },
    ]);
    expect(remit!.totals).toEqual({ claimsPaid: 60, providerAdjustments: 10, expectedPayment: 50 });
    expect(remit!.balanced).toBe(true);
    expect(remit!.issues).toEqual([]);
    expect(remit!.claims.every((c) => c.balanced)).toBe(true);
  });

  it('says so when the payment does not equal claims less provider adjustments', () => {
    const [bad] = parse835(remit835({ payment: '75' }));
    expect(bad!.balanced).toBe(false);
    expect(bad!.issues[0]).toContain('does not equal');
  });

  it('reads several adjustments on one CAS segment and claim-level interest', () => {
    const text = remit835().replace('CAS*CO*45*40~', 'CAS*CO*45*30**253*10~').replace('DTM*232*20261101~', 'DTM*232*20261101~\nAMT*I*1.25~');
    const [r] = parse835(text);
    expect(r!.claims[1]!.services[0]!.adjustments.map((a) => [a.reason, a.amount])).toEqual([['45', 30], ['253', 10]]);
    expect(r!.claims[0]!.interest).toBe(1.25);
  });
});

describe('posting a payer decision', () => {
  const [remit] = parse835(remit835());
  const decision = (claim: number, service = 0) => {
    const c = remit!.claims[claim]!; const s = c.services[service]!;
    return { claimStatus: c.status, billed: s.charge, paid: s.paid, adjustments: s.adjustments, remarks: s.remarks };
  };
  const line = { charge: 100, expected: 80, encounterOnly: false };

  it('paid in full: one payment, nothing to follow up', () => {
    const plan = planLine(decision(0), { ...line, expected: 100 }, rules);
    expect(plan).toMatchObject({ result: 'paid', isDenial: false, workItem: null });
    expect(plan.entries).toEqual([{ type: 'payment', amount: 100, group: null, reason: null, text: null }]);
  });

  it('partly paid: posts the payment and the contractual adjustment, and flags the underpayment', () => {
    const plan = planLine(decision(1), line, rules);
    expect(plan.entries.map((e) => [e.type, e.amount, e.group, e.reason])).toEqual([['payment', 60, null, null], ['adjustment', 40, 'CO', '45']]);
    expect(balanceEffect(plan.entries)).toEqual({ paid: 60, adjusted: 40 });
    expect(plan.result).toBe('underpaid');
    expect(plan.workItem).toMatchObject({ type: 'underpayment', amount: 20, rootCause: 'payer_error' });
    expect(planLine(decision(1), { ...line, expected: 60 }, rules)).toMatchObject({ result: 'paid', workItem: null });
  });

  it('denied for no authorization (CO-197): the amount stays owed and the cause is named', () => {
    const plan = planLine(decision(2, 0), line, rules);
    expect(plan).toMatchObject({ result: 'denied', isDenial: true });
    expect(plan.entries).toEqual([{ type: 'denial', amount: 100, group: 'CO', reason: '197', text: CARC['197'] }]);
    expect(balanceEffect(plan.entries)).toEqual({ paid: 0, adjusted: 0 });
    expect(plan.workItem).toMatchObject({ type: 'denial', amount: 80, codes: 'CO-197', rootCause: 'authorization' });
    expect(plan.workItem!.suggestion).toContain('authorization');
  });

  it('uses the agency’s own category for a reason code before the standard grouping', () => {
    const plan = planLine(decision(2, 0), line, { ...rules, denialCategoryMap: { '197': 'provider_enrollment' } });
    expect(plan.workItem).toMatchObject({ type: 'denial', rootCause: 'provider_enrollment' });
    expect(plan.workItem!.suggestion).toContain('enrolled');
  });

  it('denied for missing information (CO-16)', () => {
    const plan = planLine(decision(2, 1), line, rules);
    expect(plan.workItem).toMatchObject({ type: 'denial', codes: 'CO-16', rootCause: 'missing_information' });
    expect(plan.workItem!.text).toContain('lacks information');
  });

  it('whole amount put on the member (PR-1) on a denied claim is a denial with the amount kept as member responsibility', () => {
    const plan = planLine(decision(2, 2), line, rules);
    expect(plan).toMatchObject({ result: 'denied', isDenial: true, patientResponsibility: 100 });
    expect(plan.entries.map((e) => [e.type, e.amount])).toEqual([['patient_responsibility', 100]]);
    const paidClaim = planLine({ ...decision(2, 2), claimStatus: '1' }, line, rules);
    expect(paidClaim).toMatchObject({ result: 'patient_responsibility', isDenial: true });
    expect(paidClaim.workItem!.suggestion).toContain('cannot be billed');
  });

  it('reversal (claim status 22): posts the negative payment and opens no denial', () => {
    const plan = planLine(decision(3), line, rules);
    expect(plan).toMatchObject({ result: 'reversed', isDenial: false, workItem: null });
    expect(plan.entries.map((e) => [e.type, e.amount])).toEqual([['payment', -100]]);
  });

  it('a line reported only for the record and paid nothing is not a denial', () => {
    expect(planLine({ claimStatus: '1', billed: 0, paid: 0, adjustments: [], remarks: [] }, { charge: 0, expected: 0, encounterOnly: true }, rules)).toMatchObject({ result: 'zero_pay_encounter', isDenial: false, workItem: null });
    const caseRate = planLine({ claimStatus: '1', billed: 50, paid: 0, adjustments: [{ group: 'CO', reason: '97', amount: 50 }], remarks: [] }, { charge: 50, expected: 0, encounterOnly: true }, { ...rules, caseRateCarcs: ['97'] });
    expect(caseRate).toMatchObject({ result: 'zero_pay_encounter', isDenial: false });
    expect(balanceEffect(caseRate.entries)).toEqual({ paid: 0, adjusted: 50 });
    // Until the agency lists the reason code its plan uses for case-rate lines, a person decides.
    expect(planLine({ claimStatus: '1', billed: 50, paid: 0, adjustments: [{ group: 'CO', reason: '97', amount: 50 }], remarks: [] }, { charge: 50, expected: 0, encounterOnly: true }, rules)).toMatchObject({ result: 'denied', isDenial: true });
  });

  it('paid more than the contract rate is flagged as a possible overpayment', () => {
    expect(planLine({ claimStatus: '1', billed: 100, paid: 100, adjustments: [], remarks: [] }, line, rules).workItem).toMatchObject({ type: 'overpayment', amount: 20 });
  });

  it('splits a claim-level amount across lines without losing a cent', () => {
    expect(allocate(100, [1, 1, 1])).toEqual([33.33, 33.33, 33.34]);
    expect(allocate(60, [150, 100])).toEqual([36, 24]);
    expect(allocate(10, [0, 0])).toEqual([5, 5]);
  });
});

describe('999 file acknowledgment', () => {
  it('reads accepted and rejected transactions with the segment and value at fault', () => {
    const [ack] = parse999(ack999());
    expect(ack).toMatchObject({ functionalId: 'HC', groupControl: '17', groupStatus: 'P', groupAccepted: false, included: 2, received: 2, acceptedCount: 1 });
    expect(ack!.sets[0]).toMatchObject({ control: '0001', status: 'A', accepted: true, statusText: 'Accepted', errors: [] });
    const rejected = ack!.sets[1]!;
    expect(rejected).toMatchObject({ control: '0002', status: 'R', accepted: false, reasons: ['One or more segments have errors.'] });
    expect(rejected.errors[0]).toMatchObject({ segmentId: 'NM1', position: 15, loop: '2010BA', code: '8' });
    expect(rejected.errors[0]!.elements[0]).toMatchObject({ position: '9', reference: '67', code: '1', message: 'A required value is missing.' });
    expect(describe999Error(rejected.errors[0]!)).toBe('NM1 segment (number 15 in the claim): The segment has errors in its values. Value 9: A required value is missing.');
  });

  it('refuses a file that is not a 999', () => {
    expect(() => parse999(ack277())).toThrow('No acknowledgment (999)');
  });
});

describe('277CA claim acknowledgment', () => {
  const [ack] = parse277CA(ack277());

  it('reads who sent it and the batch it answers', () => {
    expect(ack).toMatchObject({ source: { name: 'ZZTEST HEALTH PLAN', id: '95386' }, batchReference: 'BAT-000001', receiptDate: '2026-12-19' });
    expect(ack!.fileStatuses[0]).toMatchObject({ category: 'A1', status: '19', entity: 'PR', action: 'WQ' });
  });

  it('marks a claim accepted for processing with the payer’s claim number, in plain words', () => {
    const claim = ack!.claims[0]!;
    expect(claim).toMatchObject({ claimNumber: 'CLM-000001', accepted: true, payerClaimNumber: 'PCN0001', clearinghouseTrace: 'CH0001', serviceFrom: '2026-11-01' });
    expect(claim.statuses[0]).toMatchObject({ category: 'A2', status: '20', action: 'WQ', amount: 100 });
    expect(claim.statuses[0]!.categoryText).toContain('accepted into the adjudication system');
    expect(claim.summary).toBe('Accepted for processing (payer’s claim number PCN0001). This is not a payment decision.');
  });

  it('marks a claim rejected and explains the status codes', () => {
    const claim = ack!.claims[1]!;
    expect(claim).toMatchObject({ claimNumber: 'CLM-000002', accepted: false, payerClaimNumber: null });
    expect(claim.statuses[0]).toMatchObject({ category: 'A7', status: '164', entity: 'IL', action: 'U' });
    expect(claim.lines[0]).toMatchObject({ code: 'G9012', lineControl: 'CHG-000002' });
    expect(claim.lines[0]!.statuses[0]).toMatchObject({ category: 'A7', status: '507' });
    expect(claim.summary).toMatch(/^Rejected before processing: /);
    expect(claim.summary).toContain('(subscriber)');
  });
});

describe('reference data', () => {
  it('has the reason and remark code descriptions', () => {
    expect(Object.keys(CARC).length).toBeGreaterThanOrEqual(150);
    expect(Object.keys(RARC).length).toBeGreaterThanOrEqual(150);
    expect(carcText('197')).toBe('Precertification/authorization/notification/pre-treatment absent.');
    expect(carcText('ZZZ')).toContain('not in the loaded list');
    expect(RARC.MA130).toContain('unprocessable');
  });

  it('suggests a root cause from the reason code', () => {
    expect(rootCauseFor([{ reason: '29' }]).cause).toBe('timely_filing');
    expect(rootCauseFor([{ reason: '18' }]).cause).toBe('duplicate');
    expect(rootCauseFor([{ reason: '27' }]).cause).toBe('eligibility');
    expect(rootCauseFor([{ reason: '22' }]).cause).toBe('coordination_of_benefits');
    expect(rootCauseFor([{ reason: '50' }]).cause).toBe('medical_necessity');
    expect(rootCauseFor([{ reason: '999' }]).cause).toBe('other');
  });

  it('holds the 51 DHCS combinations: 9 for ECM, 40 for Community Supports, 2 for housing outreach', () => {
    expect(dhcsServiceCodes).toHaveLength(51);
    const key = (c: (typeof dhcsServiceCodes)[number]) => [c.code, c.modifier_1, c.modifier_2].filter(Boolean).join(' ');
    expect(new Set(dhcsServiceCodes.map(key)).size).toBe(51);
    expect(dhcsServiceCodes.filter((c) => c.program_type === 'ecm')).toHaveLength(9);
    expect(dhcsServiceCodes.filter((c) => c.code === 'T1016').map(key)).toEqual(['T1016 U8', 'T1016 U8 GQ']);
    expect(dhcsServiceCodes.filter((c) => c.program_type === 'ecm').every((c) => c.unit_rule === 'encounter')).toBe(true);
    expect(dhcsServiceCodes.find((c) => key(c) === 'T2040 U6')!.unit_rule).toBe('per_15_rule_of_8');
    expect(dhcsServiceCodes.filter((c) => c.amount_required).map(key).sort()).toEqual(['H0044 U2', 'H2022 U5', 'S5165 U6', 'T2038 U4', 'T2038 U5']);
    expect(dhcsServiceCodes.find((c) => c.code === 'G9007')).toMatchObject({ modifier_1: null, auto_select: false });
  });
});
