import { describe, expect, it } from 'vitest';
import { rejectReasons } from '../../src/modules/eligibility/codes.js';
import { parse271, parse999, parseResponse, parseTA1, readMediCalText, summarize271 } from '../../src/modules/eligibility/parse271.js';
import * as samples from './samples.js';

const read = (x12: string) => { const parsed = parse271(x12); return { parsed, summary: summarize271(parsed) }; };

describe('reading a 271', () => {
  it('1. active Medi-Cal managed care', () => {
    const { parsed, summary } = read(samples.activeMediCalManagedCare);
    expect(parsed.structureIssues).toEqual([]);
    expect(parsed.envelope).toMatchObject({ senderId: '953865941', receiverId: 'ZZTESTAGENCY', controlNumber: '000000101', usage: 'T', version: '005010X279A1' });
    expect(parsed.transaction).toMatchObject({ referenceId: 'ELG-000101', purpose: '11', date: '2026-12-20' });
    expect(parsed.payer).toMatchObject({ name: 'CENCAL HEALTH', id: '95386', idQualifier: 'PI' });
    expect(parsed.payer!.contacts[0]).toMatchObject({ name: 'PROVIDER SERVICES', phone: '8055550100' });
    expect(parsed.provider).toMatchObject({ id: '1234567893' });
    expect(parsed.subscriber).toMatchObject({ memberId: '90000005A', firstName: 'ALEX', lastName: 'ZZTESTRIVERA', dateOfBirth: '1980-01-15', gender: 'F' });
    expect(parsed.subscriber!.address).toMatchObject({ city: 'SANTA MARIA', state: 'CA', zip: '93454', countyCode: '42' });
    expect(parsed.subscriber!.benefits).toHaveLength(5);
    expect(parsed.subscriber!.benefits[1]!.serviceTypeCodes).toEqual(['1', '33', '47', '48', '50', '86', '88', '98', 'AL', 'MH', 'UC']);
    expect(summary).toMatchObject({
      status: 'active', active: true, planName: 'CenCal Health Medi-Cal', coverageStart: '2026-01-01', coverageEnd: null, aidCode: 'M1', countyCode: '42', shareOfCost: 0,
      managedCarePlan: 'CenCal Health', primaryCareProvider: 'PAT ZZTESTPCP', primaryCareProviderPhone: '8055550111', groupNumber: 'GRP42',
      traceNumber: 'ELG-000101', payerTraceNumber: 'PAYER778899', memberId: '90000005A', medicare: null, retryable: false,
    });
    expect(summary.otherPayers).toEqual([]);
    expect(summary.costShares).toEqual([expect.objectContaining({ kind: 'copay', amount: 0, period: 'Visit', serviceTypeCodes: ['98'] })]);
    expect(summary.serviceTypes.find((s) => s.code === 'MH')).toEqual({ code: 'MH', label: 'Mental health', status: 'active' });
    expect(summary.headline).toBe('Coverage is active with CenCal Health Medi-Cal.');
  });

  it('2. inactive', () => {
    const { summary } = read(samples.inactive);
    expect(summary).toMatchObject({ status: 'inactive', active: false, coverageStart: '2025-01-01', coverageEnd: '2026-11-30' });
    expect(summary.headline).toBe('Coverage is not active on this date (ended Nov 30, 2026).');
    expect(summary.messages).toEqual(['COVERAGE ENDED']);
  });

  it('3. share of cost', () => {
    const { summary } = read(samples.shareOfCost);
    expect(summary).toMatchObject({ status: 'active', shareOfCost: 250, shareOfCostRemaining: 250, aidCode: '17', countyCode: '42', coverageStart: '2026-12-01', coverageEnd: '2026-12-31' });
    expect(summary.costShares.filter((c) => c.kind === 'share_of_cost').map((c) => [c.amount, c.period])).toEqual([[250, 'Month'], [250, 'Remaining']]);
    expect(summary.headline).toContain('share of cost of $250.00');
  });

  it('4. Medicare with an MBI', () => {
    const { parsed, summary } = read(samples.medicare);
    expect(parsed.subscriber!.memberId).toBe('1EG4TE5MK73');
    expect(summary.status).toBe('active');
    expect(summary.medicare).toMatchObject({ partA: true, partB: true, partAStart: '2010-07-01', partBStart: '2010-07-01', advantagePlan: 'Zztest Medicare Advantage' });
    const deductibles = summary.costShares.filter((c) => c.kind === 'deductible');
    expect(deductibles.map((d) => [d.amount, d.period])).toEqual([[100, 'Calendar year'], [40, 'Remaining']]);
    expect(summary.costShares.find((c) => c.kind === 'coinsurance')).toMatchObject({ percent: 0.2, period: 'Visit' });
    const advantage = parsed.subscriber!.benefits.find((b) => b.code === 'U')!;
    expect(advantage.references[0]).toMatchObject({ qualifier: '18', value: 'H0000 001' });
    expect(advantage.entities[0]!.contacts[0]!.phone).toBe('8055550142');
  });

  it('5. subscriber not found (AAA 75)', () => {
    const { parsed, summary } = read(samples.subscriberNotFound);
    expect(summary.status).toBe('not_found');
    expect(summary.active).toBeNull();
    expect(parsed.rejections).toEqual([expect.objectContaining({ level: 'subscriber', code: '75', requestValid: false, followUpCode: 'C', retry: false })]);
    expect(summary.rejections[0]!.meaning).toBe('The payer could not find this member.');
    expect(summary.rejections[0]!.fix).toContain('insurance card');
    expect(summary.headline).toBe('The payer could not find this member.');
  });

  it('6. payer unavailable (AAA 42)', () => {
    const { parsed, summary } = read(samples.payerUnavailable);
    expect(summary).toMatchObject({ status: 'payer_unavailable', active: null, retryable: true });
    expect(parsed.rejections[0]).toMatchObject({ level: 'payer', code: '42', requestValid: true, retry: true });
    expect(parsed.payer!.name).toBe('CENCAL HEALTH');
    expect(parsed.subscriber).toBeNull();
    // "Do not resend" from the payer switches automatic retry off.
    expect(summarize271(parse271(samples.payerUnavailable.replace('AAA*Y**42*R', 'AAA*Y**42*N'))).retryable).toBe(false);
  });

  it('7. dependent', () => {
    const { parsed, summary } = read(samples.dependent);
    expect(parsed.patient).toBe('dependent');
    expect(parsed.subscriber).toMatchObject({ memberId: 'ZZW123456789', firstName: 'DANA' });
    expect(parsed.subscriber!.benefits).toEqual([]);
    expect(parsed.dependent).toMatchObject({ firstName: 'RILEY', dateOfBirth: '2015-03-09', relationshipCode: '19', relationship: 'Child' });
    expect(parsed.dependent!.traces).toEqual([{ type: '2', number: 'ELG-000107', originator: '9123456789' }]);
    expect(summary).toMatchObject({ status: 'active', planName: 'Zztest PPO Silver', coverageStart: '2026-01-01', coverageEnd: '2026-12-31', memberName: 'RILEY ZZTESTPARK', groupNumber: 'GROUP77', traceNumber: 'ELG-000107' });
    expect(summary.costShares.find((c) => c.kind === 'copay')).toMatchObject({ amount: 25, authorizationRequired: 'N', inNetwork: 'Y', period: 'Visit' });
    expect(summary.costShares.filter((c) => c.kind === 'deductible').map((c) => c.amount)).toEqual([3000, 1250.5]);
    expect(summary.costShares.find((c) => c.kind === 'out_of_pocket')).toMatchObject({ amount: 8000, coverageLevel: 'Family' });
    const therapy = parsed.dependent!.benefits.find((b) => b.code === 'A')!;
    expect(therapy).toMatchObject({ percent: 0.3, quantityQualifier: 'VS', quantity: 20, authorizationRequired: 'Y', serviceTypes: ['Psychiatric, outpatient'] });
    expect(therapy.deliveries[0]).toMatchObject({ quantity: 20, period: 'Years' });
  });

  it('8. other insurance', () => {
    const { summary } = read(samples.otherInsurance);
    expect(summary.status).toBe('active');
    expect(summary.aidCode).toBe('60');
    expect(summary.countyCode).toBe('40');
    expect(summary.otherPayers).toEqual([
      { name: 'Zztest Commercial Health', id: '99999', rank: 'primary', insuranceType: 'Commercial', policyNumber: 'ZZTEST12345', groupNumber: 'GRP9', from: '2026-01-01', to: '2026-12-31', notes: [] },
      { name: 'Medicare Part A', id: '', rank: '', insuranceType: 'Medicare Part A', policyNumber: '', groupNumber: '', from: '2024-01-01', to: null, notes: [] },
    ]);
    expect(summary.medicare).toMatchObject({ partA: true, partB: false });
  });

  it('9. provider not on file (AAA 51)', () => {
    const { summary } = read(samples.providerNotOnFile);
    expect(summary.status).toBe('rejected');
    expect(summary.rejections[0]).toMatchObject({ level: 'provider', code: '51' });
    expect(summary.headline).toBe('Your provider is not on file with the payer.');
  });

  it('reads the same answer whatever separators the sender declares', () => {
    const standard = read(samples.activeMediCalManagedCare);
    const other = read(samples.activeWithOtherSeparators);
    expect(other.parsed.delimiters).toEqual({ element: '|', component: '>', segment: '\n', repetition: '!' });
    expect(other.parsed.structureIssues).toEqual([]);
    expect(other.summary).toEqual(standard.summary);
    expect(other.parsed.subscriber!.benefits).toEqual(standard.parsed.subscriber!.benefits);
    // Line breaks after each "~" are also common.
    const wrapped = read(samples.activeMediCalManagedCare.replace(/~/g, '~\r\n'));
    expect(wrapped.summary).toEqual(standard.summary);
  });

  it('reads a procedure-level benefit written with a composite', () => {
    const x12 = samples.activeMediCalManagedCare.replace('EB*B*IND*98***27*0', 'EB*B*IND****27*15******HC:G9008:U1:GQ');
    const benefit = parse271(x12).subscriber!.benefits.find((b) => b.code === 'B')!;
    expect(benefit.procedure).toEqual({ qualifier: 'HC', code: 'G9008', modifiers: ['U1', 'GQ'] });
    expect(benefit.amount).toBe(15);
  });

  it('flags a wrong segment count but still reads the content', () => {
    const { parsed, summary } = read(samples.inactive.replace(/SE\*\d+\*0001/, 'SE*99*0001'));
    expect(parsed.structureIssues).toHaveLength(1);
    expect(summary.status).toBe('inactive');
  });

  it('explains every rejection code in plain language with something to do', () => {
    const codes = ['04', '15', '33', '35', '41', '42', '43', '44', '45', '46', '47', '48', '49', '50', '51', '52', '53', '54', '55', '56', '57', '58', '60', '61', '62', '63', '64', '65', '66', '67', '68', '69', '70', '71', '72', '73', '74', '75', '76', '77', '78', '79', '80', '97', '98', 'AA', 'AE', 'AF', 'AG', 'AO', 'CI', 'E8', 'IA', 'MA', 'T4'];
    for (const code of codes) {
      expect(rejectReasons[code], code).toBeDefined();
      expect(rejectReasons[code]!.meaning.length, code).toBeGreaterThan(15);
      expect(rejectReasons[code]!.fix.length, code).toBeGreaterThan(10);
    }
    const unknown = parse271(samples.subscriberNotFound.replace('AAA*N**75*C', 'AAA*N**ZQ*C')).rejections[0]!;
    expect(unknown.meaning).toContain('ZQ');
    expect(unknown.fix).toBeTruthy();
  });

  it('reads Medi-Cal text for aid code, county and share of cost', () => {
    expect(readMediCalText('PRMY AID CODE 17. CNTY CODE 42. MEDI-CAL ELIGIBLE W/ SOC 250.00')).toEqual({ aidCode: '17', countyCode: '42', shareOfCost: 250 });
    expect(readMediCalText('AID CODE: 3N COUNTY CODE: 19 NO SOC')).toEqual({ aidCode: '3N', countyCode: '19', shareOfCost: 0 });
    expect(readMediCalText('ELIGIBLE')).toEqual({ aidCode: '', countyCode: '', shareOfCost: null });
  });
});

describe('reading acknowledgments', () => {
  it('999 rejection names the segment, element and problem', () => {
    const ack = parse999(samples.rejected999);
    expect(ack.accepted).toBe(false);
    expect(ack.group).toMatchObject({ functionalId: 'HS', controlNumber: '17', status: 'R', statusLabel: 'Rejected', included: 1, received: 1, accepted: 0 });
    expect(ack.transactions[0]).toMatchObject({ setId: '270', controlNumber: '0001', status: 'R' });
    expect(ack.transactions[0]!.segmentErrors[0]).toMatchObject({ segment: 'NM1', position: 8, loop: '2100C', code: '8' });
    expect(ack.problems[0]).toBe('NM1 (segment 8) in loop 2100C, element 9: The value has a character that is not allowed (“9000 0005A”).');
    expect(ack.problems).toContain('One or more segments have errors.');
  });

  it('999 acceptance', () => {
    const ack = parse999(samples.accepted999);
    expect(ack.accepted).toBe(true);
    expect(ack.problems).toEqual([]);
  });

  it('TA1 rejection', () => {
    const ack = parseTA1(samples.rejectedTA1);
    expect(ack).toMatchObject({ controlNumber: '000000017', date: '2026-12-20', status: 'R', statusLabel: 'Rejected', noteCode: '009', note: 'Unknown receiver ID', accepted: false });
  });

  it('works out which kind of message came back', () => {
    expect(parseResponse(samples.inactive).kind).toBe('271');
    expect(parseResponse(samples.rejected999).kind).toBe('999');
    expect(parseResponse(samples.rejectedTA1).kind).toBe('TA1');
    expect(() => parse271(samples.rejected999)).toThrow();
  });
});
