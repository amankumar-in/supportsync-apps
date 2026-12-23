// What a rejected claim says to a biller: the field, on its record, read from the file that was sent. Every person is fictional.
import { describe, expect, it } from 'vitest';
import { parse277CA, parse999 } from '../../src/modules/billing/edi-acks.js';
import { reasonsOf277, reasonsOf999 } from '../../src/modules/billing/rejection-words.js';

const envelope = (kind: string, version: string, body: string[]) => ['ISA*00*          *00*          *ZZ*ZZTESTSENDER   *ZZ*ZZTESTPLAN     *261105*0900*^*00501*000000901*0*P*:', `GS*${kind}*ZZTESTSENDER*ZZTESTPLAN*20261105*0900*901*X*${version}`, ...body, 'GE*1*901', 'IEA*1*000000901', ''].join('~');
// Counted from ST as 1, as a 999 counts: the member's name is the 7th segment.
const claim = ['ST*837*0001*005010X222A1', 'BHT*0019*00*1*20261105*0900*CH', 'NM1*85*2*ZZTEST CARE*****XX*1234567893', 'N3*100 TEST STREET', 'N4*SANTA MARIA*CA*934541234', 'HL*2*1*22*0', 'NM1*IL*1*ZZTEST*ANA****MI*', 'DMG*D8*19800102*F', 'CLM*CLM-1*75***12:B:1*Y*A*Y*Y', 'HI*ABK:Z590', 'LX*1', 'SV1*HC:G9012:U2*25*UN*1***1', 'DTP*472*D8*20261103', 'LX*2', 'SV1*HC:G9012:U2*50*UN*2***1', 'DTP*472*D8*20261207', 'SE*17*0001'];
const file = envelope('HC', '005010X222A1', claim);
const rejected = (...notes: string[]) => parse999(envelope('FA', '005010X231A1', ['ST*999*0001*005010X231A1', 'AK1*HC*901*005010X222A1', 'AK2*837*0001*005010X222A1', ...notes, 'IK5*R*5', 'AK9*R*1*1*0', `SE*${6 + notes.length}*0001`]))[0]!.sets[0]!.errors;

describe('a rejection in plain words', () => {
  it('names the empty field and the record it is put right on, and keeps the file’s words apart', () => {
    const [reason, ...rest] = reasonsOf999(rejected('IK3*NM1*7*2010*8', 'IK4*9*67*1'), file, '0001');
    expect(rest).toEqual([]); expect(reason).toMatchObject({ text: 'Member ID on the coverage is missing.', place: { object: 'coverage', field: 'member_number_text' } });
    expect(reason!.text).not.toMatch(/NM1|segment/i); expect(reason!.detail).toContain('NM1 segment (number 7 in the claim)'); expect(reason!.detail).toContain('NM1*IL*1*ZZTEST*ANA');
  });
  it('says which service line is meant', () => {
    expect(reasonsOf999(rejected('IK3*DTP*16*2400*8', 'IK4*3*1251*8'), file, '0001')[0]).toMatchObject({ text: 'Service line 2: Date of service is not a valid date.', place: { object: 'service_line', field: 'service_date', line: 2 } });
  });
  it('guesses no field when the segment at that place is not the one the payer names, or the file is not there', () => {
    // Number 16 is the date of service, not a name: quoting it would send a biller to the wrong field.
    for (const text of [file, null]) { const [reason] = reasonsOf999(rejected('IK3*NM1*16*2010*8', 'IK4*9*67*1'), text, '0001'); expect(reason!.place).toBeNull(); expect(reason!.detail).not.toContain('20261207'); expect(reason!.text).toBe('The payer could not read a part of the claim.'); }
  });
  it('reads a claim status code as the field it speaks of', () => {
    const [found] = parse277CA(envelope('HN', '005010X214', ['ST*277*0001*005010X214', 'BHT*0085*08*ZZ1*20261105*0900*TH', 'HL*1**20*1', 'NM1*PR*2*ZZTEST PLAN*****PI*ZZ1', 'HL*2*1*21*1', 'NM1*41*2*ZZTEST CARE*****46*ZZTESTSENDER', 'HL*3*2*19*1', 'NM1*85*2*ZZTEST CARE*****XX*1234567893', 'HL*4*3*PT', 'NM1*QC*1*ZZTEST*ANA****MI*97000000A', 'TRN*2*CLM-1', 'STC*A7:164:IL*20261105*U*75', 'SE*13*0001']))[0]!.claims;
    const [reason] = reasonsOf277(found!, () => undefined);
    expect(reason).toMatchObject({ place: { object: 'coverage', field: 'member_number_text' } }); expect(reason!.text).toContain('member'); expect(reason!.text).not.toMatch(/Entity|Usage/); expect(reason!.detail).toContain('A7:164');
  });
});
