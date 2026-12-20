import { describe, expect, it } from 'vitest';
import { build270, Build270Error, parse270, validate270, type Build270Input } from '../../src/modules/eligibility/build270.js';
import { checkStructure, clean, detectDelimiters, el, parseX12 } from '../../src/modules/eligibility/x12.js';

const input = (over: Partial<Build270Input> = {}): Build270Input => ({
  sender: { id: 'ZZTESTAGENCY' }, receiver: { id: '953865941' }, usage: 'T', controlNumber: 17, at: new Date('2026-12-20T17:05:00Z'),
  payer: { name: 'CenCal Health', id: '95386' }, provider: { name: 'ZZTEST Community Care', npi: '1234567893' },
  subscriber: { memberId: '90000005a', firstName: 'Alex', lastName: 'Zztestrivera', middleName: 'M', dateOfBirth: '1980-01-15', gender: 'F' },
  serviceDate: '2026-12-20', serviceTypeCodes: ['30'], referenceId: 'ELG-000017', ...over,
});

describe('building a 270', () => {
  it('writes a fixed-width ISA header and the declared separators', () => {
    const { x12 } = build270(input());
    const isa = x12.split('~')[0]!;
    expect(isa).toHaveLength(105);
    expect(x12[3]).toBe('*');
    expect(x12[104]).toBe(':');
    expect(x12[105]).toBe('~');
    const fields = isa.split('*');
    expect(fields).toHaveLength(17);
    expect(fields[6]).toBe('ZZTESTAGENCY   ');
    expect(fields[8]).toBe('953865941      ');
    expect(fields[9]).toBe('261220');
    expect(fields[10]).toBe('1705');
    expect(fields[11]).toBe('^');
    expect(fields[12]).toBe('00501');
    expect(fields[13]).toBe('000000017');
    expect(fields[15]).toBe('T');
  });

  it('writes every loop in order with matching counts and control numbers', () => {
    const built = build270(input());
    const { segments } = parseX12(built.x12);
    expect(segments.map((s) => s.id)).toEqual(['ISA', 'GS', 'ST', 'BHT', 'HL', 'NM1', 'HL', 'NM1', 'HL', 'TRN', 'NM1', 'DMG', 'DTP', 'EQ', 'SE', 'GE', 'IEA']);
    expect(checkStructure(segments)).toEqual([]);
    const by = (id: string, n = 0) => segments.filter((s) => s.id === id)[n]!;
    expect(by('GS').elements.slice(1)).toEqual(['HS', 'ZZTESTAGENCY', '953865941', '20261220', '1705', '17', 'X', '005010X279A1']);
    expect(by('ST').elements).toEqual(['ST', '270', '0001', '005010X279A1']);
    expect(by('BHT').elements).toEqual(['BHT', '0022', '13', 'ELG-000017', '20261220', '1705']);
    expect(by('HL', 0).elements).toEqual(['HL', '1', '', '20', '1']);
    expect(by('HL', 1).elements).toEqual(['HL', '2', '1', '21', '1']);
    expect(by('HL', 2).elements).toEqual(['HL', '3', '2', '22', '0']);
    expect(by('NM1', 0).elements).toEqual(['NM1', 'PR', '2', 'CENCAL HEALTH', '', '', '', '', 'PI', '95386']);
    expect(by('NM1', 1).elements).toEqual(['NM1', '1P', '2', 'ZZTEST COMMUNITY CARE', '', '', '', '', 'XX', '1234567893']);
    // The member ID is sent in capitals, as CenCal's guide requires.
    expect(by('NM1', 2).elements).toEqual(['NM1', 'IL', '1', 'ZZTESTRIVERA', 'ALEX', 'M', '', '', 'MI', '90000005A']);
    expect(by('TRN').elements).toEqual(['TRN', '1', 'ELG-000017', '9123456789']);
    expect(by('DMG').elements).toEqual(['DMG', 'D8', '19800115', 'F']);
    expect(by('DTP').elements).toEqual(['DTP', '291', 'D8', '20261220']);
    expect(by('EQ').elements).toEqual(['EQ', '30']);
    expect(by('SE').elements).toEqual(['SE', '13', '0001']);
    expect(by('GE').elements).toEqual(['GE', '1', '17']);
    expect(by('IEA').elements).toEqual(['IEA', '1', '000000017']);
    expect(built.segmentCount).toBe(13);
    expect(built.controlNumber).toBe('000000017');
  });

  it('puts a dependent in loop 2000D with the trace, date and question there', () => {
    const built = build270(input({
      subscriber: { memberId: 'ZZW123456789', firstName: 'Dana', lastName: 'Zztestpark', dateOfBirth: '1985-02-02' },
      dependent: { firstName: 'Riley', lastName: 'Zztestpark', dateOfBirth: '2015-03-09', gender: 'F', relationship: '19' },
      serviceTypeCodes: ['30', 'MH', '98'], serviceDate: { from: '2026-12-01', to: '2026-12-31' },
    }));
    const { segments } = parseX12(built.x12);
    expect(segments.map((s) => s.id)).toEqual(['ISA', 'GS', 'ST', 'BHT', 'HL', 'NM1', 'HL', 'NM1', 'HL', 'NM1', 'DMG', 'HL', 'TRN', 'NM1', 'DMG', 'INS', 'DTP', 'EQ', 'EQ', 'EQ', 'SE', 'GE', 'IEA']);
    expect(checkStructure(segments)).toEqual([]);
    expect(segments.filter((s) => s.id === 'HL').map((s) => s.elements.slice(1).join('/'))).toEqual(['1//20/1', '2/1/21/1', '3/2/22/1', '4/3/23/0']);
    expect(segments.find((s) => s.id === 'DTP')!.elements).toEqual(['DTP', '291', 'RD8', '20261201-20261231']);
    expect(el(segments.find((s) => s.id === 'SE'), 1)).toBe('19');
    const back = parse270(built.x12);
    expect(back.dependent).toMatchObject({ firstName: 'RILEY', lastName: 'ZZTESTPARK', dateOfBirth: '2015-03-09' });
    expect(back.serviceTypeCodes).toEqual(['30', 'MH', '98']);
    expect(back.serviceDateTo).toBe('2026-12-31');
  });

  it('gives a different control number to each interchange and keeps it in header and trailer', () => {
    const a = parseX12(build270(input({ controlNumber: 1 })).x12).segments;
    const b = parseX12(build270(input({ controlNumber: 999999999 })).x12).segments;
    expect(el(a[0], 13)).toBe('000000001');
    expect(el(a.at(-1), 2)).toBe('000000001');
    expect(el(b[0], 13)).toBe('999999999');
    expect(el(b.at(-1), 2)).toBe('999999999');
  });

  it('never lets data break the message apart', () => {
    const built = build270(input({ subscriber: { memberId: '9000*0005~A', firstName: 'Al:ex', lastName: 'O’Brien^~*José', dateOfBirth: '1980-01-15' } }));
    const { segments } = parseX12(built.x12);
    expect(checkStructure(segments)).toEqual([]);
    const name = segments.filter((s) => s.id === 'NM1')[2]!;
    expect(name.elements).toHaveLength(10);
    expect(el(name, 3)).toBe('O BRIEN JOSE');
    expect(el(name, 9)).toBe('90000005A');
    expect(clean('a*b:c~d^e')).toBe('A B C D E');
  });

  it('can be written with other separators and read back', () => {
    const delimiters = { element: '|', component: '>', segment: '\n', repetition: '!' };
    const built = build270(input({ delimiters }));
    expect(detectDelimiters(built.x12)).toEqual(delimiters);
    expect(parse270(built.x12).subscriber.memberId).toBe('90000005A');
    expect(checkStructure(parseX12(built.x12).segments)).toEqual([]);
  });

  it('explains in plain language what is missing instead of sending a bad request', () => {
    const problems = validate270(input({ provider: { name: 'ZZTEST Community Care', npi: '1234567890' }, payer: { name: 'CenCal Health', id: '' }, subscriber: { firstName: 'Alex', lastName: '', memberId: '' }, serviceDate: '2026-02-31' }));
    expect(problems).toContain('The billing provider NPI is missing or not a valid 10-digit NPI.');
    expect(problems).toContain('The payer ID for eligibility is missing on the payer record.');
    expect(problems).toContain('The date of service is not a valid date.');
    expect(problems.some((p) => p.includes('member ID'))).toBe(true);
    expect(() => build270(input({ controlNumber: 0 }))).toThrow(Build270Error);
  });

  it('allows a search by name and date of birth when there is no member ID', () => {
    const built = build270(input({ subscriber: { firstName: 'Alex', lastName: 'Zztestrivera', dateOfBirth: '1980-01-15' } }));
    expect(parseX12(built.x12).segments.filter((s) => s.id === 'NM1')[2]!.elements).toEqual(['NM1', 'IL', '1', 'ZZTESTRIVERA', 'ALEX']);
  });
});

describe('checking structure', () => {
  it('reports wrong counts and mismatched control numbers', () => {
    const good = build270(input()).x12;
    expect(checkStructure(parseX12(good.replace('SE*13*0001', 'SE*12*0001')).segments)).toEqual(['The transaction says it has 12 segments but 13 were received.']);
    expect(checkStructure(parseX12(good.replace('IEA*1*000000017', 'IEA*1*000000018')).segments)).toEqual(['The control number at the start and end of the message do not match.']);
    expect(checkStructure(parseX12(good.replace('GE*1*17', 'GE*2*18')).segments)).toHaveLength(2);
  });

  it('refuses text that is not X12', () => {
    expect(() => parseX12('')).toThrow();
    expect(() => parseX12('<html>Service unavailable</html>')).toThrow();
  });
});
