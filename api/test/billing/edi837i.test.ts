// The facility claim file and the UB-04, both drawn from one claim. Everything here is fictional.
import { describe, expect, it } from 'vitest';
import { scrubClaim, type ScrubFacts } from '../../src/modules/billing/claim-scrub.js';
import { build837I, validate837I } from '../../src/modules/billing/edi837i.js';
import { billTypeDigits, resolveFacility, type FacilityDoc } from '../../src/modules/billing/facility.js';
import { portalWorksheet } from '../../src/modules/billing/forms.js';
import { STEDI_INSTITUTIONAL_URL, stediTransport } from '../../src/modules/billing/transports.js';
import { ub04 } from '../../src/modules/billing/ub04.js';
import type { ClaimDoc } from '../../src/modules/billing/edi837.js';
import { claimDoc, envelope } from './samples.js';

const attending = { lastName: 'Clinician', firstName: 'Riley', npi: '1245319599', taxonomy: '101YM0800X' };
const facility = (over: Partial<FacilityDoc> = {}): FacilityDoc => ({
  billType: '086', billFrequency: '3', statementFrom: '2026-11-01', statementTo: '2026-11-30', admissionDate: '2026-10-15', admissionHour: '14', admissionType: '3', pointOfOrigin: '1', dischargeHour: null, dischargeStatus: '30',
  medicalRecordNumber: 'M-000001', conditionCodes: ['D9', 'A1'], occurrences: [{ code: '11', date: '2026-10-01' }], occurrenceSpans: [{ code: '71', from: '2026-09-01', to: '2026-09-10' }], values: [{ code: '80', amount: 30 }], accidentState: null,
  admittingDiagnosis: 'F32.9', visitReasons: [], externalCauses: [], presentOnAdmission: { Z5900: 'Y' }, drg: null, principalProcedure: null, otherProcedures: [], attending, operating: null, otherOperating: null, referring: null, reportRendering: false, serviceFacility: null, ...over,
});
const base = claimDoc();
const doc = (over: Partial<ClaimDoc> = {}, f: Partial<FacilityDoc> = {}): ClaimDoc => claimDoc({
  facility: facility(f), lines: [{ ...base.lines[0]!, revenueCode: '0900', revenueName: 'ZZTEST service' }, { ...base.lines[1]!, code: '', modifiers: [], revenueCode: '1001', nonCovered: 20 }], ...over,
});
const facts = (over: Partial<ScrubFacts> = {}): ScrubFacts => ({ route: 'edi_837p', maxLines: 999, authorizationRequired: false, termsConfirmed: true, heldLines: [], lineWarnings: [], filing: { state: 'on_time', message: '' }, today: '2026-12-01', duplicateOf: null, payerActive: true, ...over });
const codes = (d: ClaimDoc, f?: Partial<ScrubFacts>) => scrubClaim(d, facts(f)).errors.map((e) => e.code);

describe('837I', () => {
  const built = build837I([doc()], envelope());
  const has = (s: string) => expect(built.text).toContain(s);
  it('carries the facility version, type of bill, dates and codes', () => {
    has('ST*837*0001*005010X223A2~'); has('*X*005010X223A2~'); has('CLM*CLM-000001*250***86:A:3**A*Y*Y~');
    has('DTP*434*RD8*20261101-20261130~'); has('DTP*435*DT*202610151400~'); has('CL1*3*1*30~'); has('REF*EA*M-000001~');
    has('HI*ABK:Z5900:::::::Y~'); has('HI*ABJ:F329~'); has('HI*ABF:Z7189~'); has('HI*BH:11:D8:20261001~'); has('HI*BI:71:RD8:20260901-20260910~'); has('HI*BE:80:::30~'); has('HI*BG:D9:A1~'.replace('D9:A1', 'D9*BG:A1'));
    has('NM1*71*1*CLINICIAN*RILEY****XX*1245319599~'); has('PRV*AT*PXC*101YM0800X~');
  });
  it('leads each line with its revenue code', () => {
    has('SV2*0900*HC:G9008:U1*150*UN*3~'); has('SV2*1001**100*UN*2**20~'); has('DTP*472*D8*20261103~');
    expect(build837I([doc({ lines: [{ ...doc().lines[0]!, revenueCode: '0124' }] , totalCharge: 150 })], envelope()).text).toContain('SV2*0124*HC:G9008:U1*150*DA*3~');
  });
  it('passes its own structure check and refuses a broken file', () => {
    expect(validate837I(built.text)).toMatchObject({ ok: true, errors: [], claims: [{ claimNumber: 'CLM-000001', lines: 2, total: 250 }] });
    expect(validate837I(built.text.replace('HI*BH:11:D8:20261001~', 'HI*BH:11~')).errors.join(' ')).toContain('occurrence code 11 has no date');
    expect(validate837I(built.text.replace(/NM1\*71.*~\n?/, '')).ok).toBe(false);
    expect(validate837I(built.text.replace('SV2*0900', 'SV2*900')).errors.join(' ')).toContain('four-digit revenue code');
  });
  it('sets the last digit of the type of bill on a replacement and a void', () => {
    const text = build837I([doc({ frequency: '7', originalPayerClaimNumber: 'PCN1' })], envelope()).text;
    expect(text).toContain('86:A:7*'); expect(text).toContain('REF*F8*PCN1~');
  });
  it('tells the next payer what the first one paid, line by line', () => {
    const d = doc({ payer: { ...base.payer, responsibility: 'S' }, otherPayers: [{ responsibility: 'P', name: 'ZZTEST First', payerId: 'FIRST', filingIndicator: 'MA', memberId: 'X1', subscriberLastName: 'Rivera', paidAmount: 60, paidDate: '2026-12-01', adjustments: [] }] });
    d.lines[0]!.adjudication = [{ payerId: 'FIRST', paid: 60, paidDate: '2026-12-01', units: 3, adjustments: [{ group: 'CO', reason: '45', amount: 90 }] }];
    const text = build837I([d], envelope()).text;
    expect(text).toContain('SVD*FIRST*60*HC:G9008:U1*0900*3~'); expect(validate837I(text).errors).toEqual([]);
    expect(ub04(d).boxes.find((b) => b.box === '54A')?.value).toBe('60.00'); expect(ub04(d).boxes.find((b) => b.box === '50B')?.value).toBe('ZZTEST Health Plan');
  });
});

describe('UB-04', () => {
  it('shows the same values as the file, by form locator', () => {
    const form = ub04(doc()); const box = (n: string) => form.boxes.find((b) => b.box === n)?.value;
    expect(box('4')).toBe('0863'); expect(box('6')).toBe('110126 113026'); expect(box('10')).toBe('03141961'); expect(box('18–28')).toBe('A1 D9'); expect(box('31–34')).toBe('11 100126'); expect(box('67')).toBe('Z5900 Y'); expect(box('47')).toBe('250.00'); expect(box('81CC')).toBe('B3 251B00000X');
    expect(form.lines[1]).toMatchObject({ '42_revenue_code': '1001', '44_hcpcs': '', '46_units': '2', '48_non_covered': '20.00' });
    expect(portalWorksheet(doc()).fields.some((f) => f.item === '4' && f.value === '0863')).toBe(true);
  });
  it('puts 22 lines on a page and the total on the last one only', () => {
    const form = ub04(doc({ lines: Array.from({ length: 23 }, (_, i) => ({ ...doc().lines[0]!, lineNumber: i + 1 })), totalCharge: 3450 }));
    expect(form.pages).toBe(2); expect(form.sheets[0]!.some((c) => c.text === '0001')).toBe(false); expect(form.sheets[1]!.some((c) => c.text === '0001' && c.row === 41)).toBe(true);
  });
  it('keeps every printed value on the form', () => { for (const c of ub04(doc()).sheets[0]!) { expect(c.row).toBeLessThanOrEqual(66); expect(c.right ? c.col : c.col + c.text.length - 1).toBeLessThanOrEqual(82); } });
});

describe('facility checks', () => {
  it('passes a complete claim without a place of service or diagnosis pointers', () => { expect(codes(doc({ placeOfService: '' }))).toEqual([]); });
  it('names what is missing', () => {
    expect(codes(doc({}, { billType: '', attending: null, dischargeStatus: null, admissionDate: null }))).toEqual(expect.arrayContaining(['type_of_bill', 'attending_provider', 'discharge_status']));
    expect(codes(doc({}, { admittingDiagnosis: null, admissionDate: null }))).toEqual(['admission_date', 'admitting_diagnosis']);
    expect(codes(doc({ lines: [{ ...base.lines[0]!, revenueCode: null }], totalCharge: 150 }))).toContain('line_revenue_code');
    expect(codes(doc({}, { statementTo: '2026-11-05' }))).toContain('statement_dates');
    expect(codes(doc({}, { billFrequency: '7' }))).toContain('type_of_bill');
  });
  it('checks codes only against a table the agency loaded', () => {
    expect(codes(doc(), { listed: () => null })).toEqual([]);
    expect(codes(doc(), { listed: (set) => set !== 'condition_code' })).toEqual(['facility_code_unlisted', 'facility_code_unlisted']);
  });
});

describe('standing values', () => {
  it('uses the claim, then the contract, then the agency, and keeps a value cleared on the claim empty', () => {
    expect(resolveFacility({ point_of_origin: null }, { bill_type: '0861' }, { bill_type: '0771', point_of_origin: '1', discharge_status: '30' })).toEqual({ bill_type: '0861', point_of_origin: null, discharge_status: '30' });
    expect([billTypeDigits('861'), billTypeDigits('0861'), billTypeDigits('8610')]).toEqual(['0861', '0861', null]);
  });
});

it('sends facility claims to the clearinghouse’s facility address', async () => {
  let url = '';
  const t = stediTransport('test', (async (u: string) => { url = u; return new Response(JSON.stringify({ controlNumber: '1' }), { status: 200 }); }) as unknown as typeof fetch);
  await t.send({ name: 'x', text: build837I([doc()], envelope()).text, sha256: 'x', claimNumbers: [] }, { usage: 'T' });
  expect(url).toBe(STEDI_INSTITUTIONAL_URL);
});
