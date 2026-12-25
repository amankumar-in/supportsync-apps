import { describe, expect, it } from 'vitest';
import { scrubClaim, type ScrubFacts } from '../../src/modules/billing/claim-scrub.js';
import { build837P, validate837P } from '../../src/modules/billing/edi837.js';
import { cms1500, invoicePayload, portalWorksheet } from '../../src/modules/billing/forms.js';
import { parseX12 } from '../../src/modules/billing/x12.js';
import { claimDoc, envelope } from './samples.js';

const segs = (text: string) => text.split('~').map((s) => s.trim()).filter(Boolean);

describe('837P claim file', () => {
  const built = build837P([claimDoc()], envelope());
  const lines = segs(built.text);

  it('has a fixed-width ISA header, matching control numbers and correct counts', () => {
    const isa = lines[0]!;
    expect(isa.length).toBe(105);
    expect(isa.split('*')).toHaveLength(17);
    expect(isa).toContain('*ZZ*ZZTESTSENDER   *ZZ*953865941      *261201*0930*^*00501*000000017*0*T*:');
    expect(lines[1]).toBe('GS*HC*ZZTESTSENDER*953865941*20261201*0930*17*X*005010X222A1');
    expect(lines[2]).toBe('ST*837*0001*005010X222A1');
    expect(lines.at(-1)).toBe('IEA*1*000000017');
    expect(lines.at(-2)).toBe('GE*1*17');
    const se = lines.at(-3)!.split('*');
    const st = lines.indexOf('ST*837*0001*005010X222A1');
    expect(se[0]).toBe('SE');
    expect(Number(se[1])).toBe(lines.length - 2 - st);
    expect(se[2]).toBe('0001');
    expect(built.sets).toEqual([{ claimNumber: 'CLM-000001', setControl: '0001', segmentCount: Number(se[1]) }]);
  });

  it('writes every required loop in order', () => {
    const body = lines.slice(2, -2);
    expect(body).toEqual([
      'ST*837*0001*005010X222A1',
      'BHT*0019*00*BAT-000001*20261201*0930*CH',
      'NM1*41*2*ZZTEST COMMUNITY CARE SERVICES*****46*ZZTESTSENDER',
      'PER*IC*BLAKE BILLER*TE*8055550100',
      'NM1*40*2*ZZTEST HEALTH PLAN*****46*953865941',
      'HL*1**20*1',
      'PRV*BI*PXC*251B00000X',
      'NM1*85*2*ZZTEST COMMUNITY CARE SERVICES*****XX*1234567893',
      'N3*100 TEST STREET',
      'N4*SANTA MARIA*CA*934541234',
      'REF*EI*123456789',
      'HL*2*1*22*0',
      'SBR*P*18*******MC',
      'NM1*IL*1*ZZTEST RIVERA*ALMA****MI*91234567A',
      'N3*200 SAMPLE AVE*APT 2',
      'N4*SANTA MARIA*CA*93454',
      'DMG*D8*19610314*F',
      'NM1*PR*2*ZZTEST HEALTH PLAN*****PI*95386',
      'CLM*CLM-000001*250***12:B:1*Y*A*Y*Y',
      'REF*G1*W1234567',
      'HI*ABK:Z5900*ABF:Z7189',
      'LX*1',
      'SV1*HC:G9008:U1*150*UN*3***1:2',
      'DTP*472*D8*20261103',
      'REF*6R*CHG-000001',
      'NM1*82*1*CLINICIAN*RILEY****XX*1245319599',
      'PRV*PE*PXC*101YM0800X',
      'LX*2',
      'SV1*HC:G9012:U2:GQ*100*UN*2*02**1',
      'DTP*472*D8*20261110',
      'REF*6R*CHG-000002',
      'SE*32*0001',
    ]);
  });

  it('passes its own structure check and reads back with the same totals', () => {
    const check = validate837P(built.text);
    expect(check.errors).toEqual([]);
    expect(check.claims).toMatchObject([{ claimNumber: 'CLM-000001', setControl: '0001', total: 250, lines: 2 }]);
    expect(parseX12(built.text).sets[0]!.segments.at(-1)!.position).toBe(32);
  });

  it('puts each claim in its own transaction set so one can be rejected without the others', () => {
    const two = build837P([claimDoc(), claimDoc({ claimNumber: 'CLM-000002' })], envelope({ firstSetControl: 41 }));
    expect(two.sets.map((s) => s.setControl)).toEqual(['0041', '0042']);
    expect(two.text).toContain('GE*2*17~');
    expect(validate837P(two.text)).toMatchObject({ ok: true });
    expect(validate837P(two.text).claims.map((c) => c.claimNumber)).toEqual(['CLM-000001', 'CLM-000002']);
  });

  it('marks a replacement (7) and a void (8) with the payer’s original claim number', () => {
    const replacement = build837P([claimDoc({ frequency: '7', originalPayerClaimNumber: 'PCN0001' })], envelope()).text;
    expect(replacement).toContain('CLM*CLM-000001*250***12:B:7*Y*A*Y*Y~\nREF*G1*W1234567~\nREF*F8*PCN0001~');
    expect(build837P([claimDoc({ frequency: '8', originalPayerClaimNumber: 'PCN0001' })], envelope()).text).toContain('12:B:8*');
    expect(validate837P(replacement).ok).toBe(true);
    const missing = validate837P(build837P([claimDoc({ frequency: '7' })], envelope()).text);
    expect(missing.errors.join(' ')).toContain('REF*F8');
  });

  it('reports the rendering provider once at claim level when every line has the same one', () => {
    const rendering = { lastName: 'Clinician', firstName: 'Riley', npi: '1245319599', taxonomy: null };
    const doc = claimDoc({ rendering });
    doc.lines = doc.lines.map((l) => ({ ...l, rendering }));
    const out = segs(build837P([doc], envelope()).text);
    expect(out.filter((s) => s.startsWith('NM1*82'))).toHaveLength(1);
    expect(out.indexOf('NM1*82*1*CLINICIAN*RILEY****XX*1245319599')).toBeLessThan(out.indexOf('LX*1'));
  });

  it('carries the first payer’s decision on a claim to the next payer (loops 2320, 2330 and 2430)', () => {
    const doc = claimDoc({
      payer: { name: 'ZZTEST Second Plan', payerId: 'ZZ002', filingIndicator: 'CI', responsibility: 'S' }, authorizationNumber: null,
      otherPayers: [{ responsibility: 'P', name: 'ZZTEST Health Plan', payerId: '95386', filingIndicator: 'MC', memberId: '91234567A', subscriberLastName: 'ZZTEST Rivera', subscriberFirstName: 'Alma', paidAmount: 160, paidDate: '2026-12-18', adjustments: [] }],
    });
    doc.lines[0]!.adjudication = [{ payerId: '95386', paid: 100, paidDate: '2026-12-18', adjustments: [{ group: 'CO', reason: '45', amount: 30 }, { group: 'PR', reason: '2', amount: 20 }] }];
    doc.lines[1]!.adjudication = [{ payerId: '95386', paid: 60, paidDate: '2026-12-18', adjustments: [{ group: 'CO', reason: '45', amount: 40 }] }];
    const text = build837P([doc], envelope()).text;
    const out = segs(text);
    expect(out).toContain('SBR*S*18*******CI');
    const other = out.indexOf('SBR*P*18*******MC');
    expect(out.slice(other, other + 5)).toEqual(['SBR*P*18*******MC', 'AMT*D*160', 'OI***Y***Y', 'NM1*IL*1*ZZTEST RIVERA*ALMA****MI*91234567A', 'NM1*PR*2*ZZTEST HEALTH PLAN*****PI*95386']);
    const svd = out.indexOf('SVD*95386*100*HC:G9008:U1**3');
    expect(out.slice(svd, svd + 4)).toEqual(['SVD*95386*100*HC:G9008:U1**3', 'CAS*CO*45*30', 'CAS*PR*2*20', 'DTP*573*D8*20261218']);
    expect(validate837P(text).ok).toBe(true);
  });

  it('strips characters that would break the file', () => {
    const doc = claimDoc();
    doc.subscriber.lastName = 'O*Neil~Ruiz: José';
    const text = build837P([doc], envelope()).text;
    expect(text).toContain('NM1*IL*1*O NEIL RUIZ JOSE*ALMA');
    expect(validate837P(text).ok).toBe(true);
  });

  it('catches a file that was changed after it was built', () => {
    expect(validate837P(built.text.replace('SE*32*0001', 'SE*31*0001')).errors.join(' ')).toContain('SE01');
    expect(validate837P(built.text.replace('IEA*1*000000017', 'IEA*1*000000018')).errors.join(' ')).toContain('IEA02');
    expect(validate837P(built.text.replace('SV1*HC:G9008:U1*150', 'SV1*HC:G9008:U1*160')).errors.join(' ')).toContain('claim total');
    expect(validate837P(built.text.replace('HI*ABK:Z5900*ABF:Z7189~\n', '')).ok).toBe(false);
    expect(validate837P(built.text.replace('NM1*PR*2*ZZTEST HEALTH PLAN*****PI*95386~\n', '')).errors.join(' ')).toContain('2010BB');
  });
});

describe('claim checks before approval', () => {
  const facts = (over: Partial<ScrubFacts> = {}): ScrubFacts => ({ route: 'edi_837p', maxLines: 50, authorizationRequired: true, termsConfirmed: true, heldLines: [], lineWarnings: [], filing: { state: 'on_time', message: '' }, today: '2026-12-01', duplicateOf: null, payerActive: true, ...over });

  it('passes a complete claim with only advisory warnings', () => {
    const result = scrubClaim(claimDoc(), facts());
    expect(result.errors).toEqual([]);
    expect(result.passed).toBe(true);
    expect(result.warnings.map((w) => w.code)).toEqual(['no_rendering_provider']);
  });

  it('asks a number only of the charges the contract wants it for', () => {
    const doc = claimDoc({ authorizationNumber: null }); const line = doc.lines[0]!; const outreach = { ...line, lineNumber: 2, authorizationNumber: null, authorizationExempt: true };
    doc.lines = [{ ...line, authorizationNumber: 'ZZAUTH1' }, outreach]; expect(scrubClaim(doc, facts()).errors.map((e) => e.code)).not.toContain('authorization_number');
    doc.lines = [{ ...line, authorizationNumber: null }, outreach]; expect(scrubClaim(doc, facts()).errors.map((e) => e.code)).toContain('authorization_number');
  });

  it('names each thing that is missing', () => {
    const doc = claimDoc({ diagnoses: [], authorizationNumber: null });
    doc.billingProvider.npi = '1234567890';
    doc.billingProvider.taxId = null;
    doc.subscriber.memberId = '';
    doc.lines[0]!.units = 0;
    doc.lines[0]!.authorizationNumber = null;
    doc.lines[1]!.serviceDate = '2027-01-05';
    const codes = scrubClaim(doc, facts({ heldLines: ['CHG-000009'], duplicateOf: 'CLM-000007', filing: { state: 'past', message: 'The filing deadline passed on 2026-09-30.' } })).errors.map((e) => e.code);
    expect(codes).toEqual(expect.arrayContaining(['billing_provider_npi', 'billing_provider_tax_id', 'member_id', 'no_diagnosis', 'authorization_number', 'line_units', 'line_future', 'line_pointer', 'line_held', 'duplicate_claim', 'past_timely_filing']));
  });

  it('refuses an electronic claim whose billing provider has a 5-digit ZIP (837P loop 2010AA needs ZIP+4)', () => {
    const doc = claimDoc();
    doc.billingProvider.zip = '93454';
    expect(scrubClaim(doc, facts()).errors.map((e) => e.code)).toContain('billing_provider_zip9');
    expect(scrubClaim(doc, facts({ route: 'paper' })).errors.map((e) => e.code)).not.toContain('billing_provider_zip9');
  });

  it('holds more than 50 lines, a replacement without the original number, and unconfirmed terms', () => {
    const doc = claimDoc({ frequency: '7' });
    doc.lines = Array.from({ length: 51 }, (_, i) => ({ ...doc.lines[0]!, lineNumber: i + 1, controlNumber: `CHG-${i}`, serviceDate: `2026-11-${String((i % 28) + 1).padStart(2, '0')}`, charge: 1 }));
    doc.totalCharge = 51;
    const result = scrubClaim(doc, facts({ termsConfirmed: false }));
    expect(result.errors.map((e) => e.code)).toEqual(expect.arrayContaining(['too_many_lines', 'original_claim_number', 'terms_not_confirmed']));
  });
});

describe('paper, portal and invoice outputs', () => {
  it('maps all 33 boxes of the CMS-1500', () => {
    const form = cms1500(claimDoc());
    const top = new Set(form.boxes.map((b) => b.box.replace(/[a-d]$/, '')));
    expect([...top].map(Number).sort((a, b) => a - b)).toEqual(Array.from({ length: 33 }, (_, i) => i + 1));
    const box = (n: string) => form.boxes.find((b) => b.box === n)!.value;
    expect(box('1')).toBe('Medicaid');
    expect(box('1a')).toBe('91234567A');
    expect(box('2')).toBe('ZZTEST Rivera, Alma');
    expect(box('3')).toBe('03/14/1961 F');
    expect(box('21')).toBe('A. Z5900  B. Z7189');
    expect(box('22')).toBeNull();
    expect(box('23')).toBe('W1234567');
    expect(box('25')).toBe('123456789');
    expect(box('26')).toBe('CLM-000001');
    expect(box('28')).toBe('250.00');
    expect(box('33a')).toBe('1234567893');
    expect(box('33b')).toBe('ZZ251B00000X');
    expect(box('12')).toBeNull();
    expect(box('31')).toBeNull();
    expect(form.lines[0]).toMatchObject({ '24A_from': '11/03/2026', '24B_place_of_service': '12', '24D_procedure': 'G9008', '24D_modifiers': ['U1'], '24E_diagnosis_pointer': 'AB', '24F_charges': '150.00', '24G_units': '3', '24J_rendering_npi': '1245319599' });
    expect(form.lines[1]).toMatchObject({ '24B_place_of_service': '02', '24D_modifiers': ['U2', 'GQ'], '24E_diagnosis_pointer': 'A' });
    expect(cms1500(claimDoc({ frequency: '7', originalPayerClaimNumber: 'PCN0001' })).boxes.find((b) => b.box === '22')!.value).toBe('7 PCN0001');
  });

  it('builds a portal worksheet and a DHCS-labelled invoice from the same claim', () => {
    const sheet = portalWorksheet(claimDoc());
    expect(sheet.fields.find((f) => f.item === '23')).toMatchObject({ value: 'W1234567' });
    expect(sheet.lines).toHaveLength(2);
    const invoice = invoicePayload(claimDoc(), { number: '0000000042', date: '2026-12-01', homelessIndicator: true });
    expect(invoice.member).toMatchObject({ 'Member Client Identification Number (CIN)': '91234567A', 'Member Homelessness Indicator': '1', 'Member Residential Address': 'HOMELESS', 'Member Date of Birth (MM/DD/YYYY)': '03/14/1961' });
    expect(invoice.provider['Billing Provider Phone Number']).toBe('8055550100');
    expect(invoice.services[0]).toMatchObject({ 'Procedure Code(s)': 'G9008', 'Procedure Code Modifier(s)': 'U1', 'Service Unit Count(s)': '3', 'Service Unit Cost(s)': '50.00', 'Service Charge Amount(s)': '150.00', 'Member Diagnosis Code(s)': 'Z5900, Z7189' });
    expect(invoice['Invoice Amount']).toBe('250.00');
    expect(invoice.administrative['Invoice Number']).toMatch(/^\d{10}$/);
  });
});

describe('drug and payer provider number', () => {
  it('writes loop 2410 after the line and REF*G2 after the payer', () => {
    const doc = claimDoc(); doc.lines[0]!.drug = { ndc: '00026400048', quantity: 2.5, unit: 'ML' }; doc.billingProvider.payerProviderNumber = 'ZZP123'; const out = segs(build837P([doc], envelope()).text);
    const lin = out.indexOf('LIN**N4*00026400048'); expect(lin).toBeGreaterThan(out.findIndex((x) => x.startsWith('REF*6R'))); expect(out[lin + 1]).toBe('CTP****2.5*ML'); expect(out[out.findIndex((x) => x.startsWith('NM1*PR')) + 1]).toBe('REF*G2*ZZP123'); expect(validate837P(build837P([doc], envelope()).text).errors).toEqual([]);
    expect(cms1500(doc).lines[0]!['24_shaded']).toBe('N400026400048 ML2.5');
  });
});
