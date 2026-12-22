// The immunization message against the published guide, and the registry's answers. Every person is fictional.
import { describe, expect, it } from 'vitest';
import { buildVxu, cleanName, outcomeOf, problemsOf, readAck, suffixOf, type Dose, type Patient } from '../../src/modules/immunizations/vxu.js';

const who: Patient = { number: 'M-000123', first: 'George', middle: 'M', last: 'O’Neil-Jones', suffix: 'JR', dob: '2014-02-27', dod: null, sex: 'M', race: ['white', 'asian'], ethnicity: 'not_hispanic_or_latino', street: '1234 W First St', unit: null, city: 'Goleta', state: 'CA', zip: '93117', home: '(805) 555-5555', mobile: '+18055552222', email: 'a@example.test', language: 'english', share: true, share_asked_on: '2026-01-05', next_of_kin: [{ first: 'Martha', last: 'Jones', relationship: 'parent', phone: '8055555555' }] };
const dose: Dose = { id: 'd1', vaccine: 'Tdap', cvx: '115', ndc: '58160-0842-52', given_on: '2026-02-03', amount: 0.5, unit: 'mL', lot: '0039F', expires_on: '2027-05-31', maker: 'SKB', route: 'im', site: 'LD', eligibility: 'V03', given_by: { first: 'Janet', last: 'Smith', npi: null, suffix: 'RN' }, ordered_by: { first: 'Jimmy', last: 'Brown', npi: '1234567893', suffix: 'MD' }, historical: false, refused_by_parent: false, action: 'A' };
const env = { facility: 'DE-000001', org: 'DE-000002', controlId: 'CA0001', sentAt: '20260203180000+0000', system: 'SupportSync' };
const read = (m: string) => { const segs = m.split('\r').filter(Boolean).map((l) => l.split('|')); return (name: string, f: number, nth = 0) => { const s = segs.filter((x) => x[0] === name)[nth]; return s?.[name === 'MSH' ? f - 1 : f] ?? ''; }; };

describe('immunization message', () => {
  it('puts each value where the guide says', () => {
    const m = buildVxu(who, [dose], env); const at = read(m); expect(m.split('\r').filter(Boolean).map((l) => l.slice(0, 3))).toEqual(['MSH', 'PID', 'PD1', 'NK1', 'ORC', 'RXA', 'RXR', 'OBX', 'OBX']);
    expect([at('MSH', 4), at('MSH', 9), at('MSH', 10), at('MSH', 11), at('MSH', 12), at('MSH', 16), at('MSH', 21), at('MSH', 22)]).toEqual(['DE-000001', 'VXU^V04^VXU_V04', 'CA0001', 'P', '2.5.1', 'AL', 'Z22^CDCPHINVS', 'DE-000002']);
    expect([at('PID', 3), at('PID', 5), at('PID', 7), at('PID', 8), at('PID', 13)]).toEqual(['M-000123^^^SupportSync^MR', "O'Neil-Jones^George^M^JR^^^L", '20140227', 'M', '^PRN^PH^^^805^5555555~^PRN^CP^^^805^5552222~^NET^Internet^a@example.test']);
    expect(at('PID', 10)).toBe('2106-3^White^CDCREC~2028-9^Asian^CDCREC'); expect(at('PID', 11)).toBe('1234 W First St^^Goleta^CA^93117^^H'); expect(at('PID', 22)).toBe('2186-5^Not Hispanic or Latino^CDCREC'); expect([at('PD1', 12), at('PD1', 13), at('PD1', 16)]).toEqual(['N', '20260105', 'A']);
    expect([at('ORC', 1), at('ORC', 12)]).toEqual(['RE', '1234567893^Brown^Jimmy^^^^^^CMS_NPPES^L^^^NPI^^^^^^^^MD']); expect(at('ORC', 12).split('^')[20]).toBe('MD');
    expect([at('RXA', 1), at('RXA', 2), at('RXA', 3), at('RXA', 5), at('RXA', 6), at('RXA', 9), at('RXA', 11), at('RXA', 15), at('RXA', 16), at('RXA', 17), at('RXA', 20), at('RXA', 21)]).toEqual(['0', '1', '20260203', '58160-0842-52^Tdap^NDC^115^Tdap^CVX', '0.5', '00^New immunization record^NIP001', '^^^DE-000002', '0039F', '20270531', 'SKB^^MVX', 'CP', 'A']);
    expect(at('RXA', 10).split('^')[20]).toBe('RN'); expect([at('RXR', 1), at('RXR', 2)]).toEqual(['C28161^Intramuscular^NCIT', 'LD^Left deltoid^HL70163']); expect([at('OBX', 5), at('OBX', 5, 1), at('OBX', 11)]).toEqual(['V03^VFC eligible, uninsured^HL70064', 'VXC51^Public VFC^CDCPHINVS', 'F']);
  });
  it('locks the record when the member chose so, and handles history, refusal and delimiters', () => {
    expect(read(buildVxu({ ...who, share: false }, [dose], env))('PD1', 12)).toBe('Y');
    const past = read(buildVxu(who, [{ ...dose, historical: true }], env)); expect([past('RXA', 6), past('RXA', 9), past('RXA', 15), past('OBX', 3)]).toEqual(['999', '01^Historical information^NIP001', '', '']);
    const no = read(buildVxu(who, [{ ...dose, refused_by_parent: true }], env)); expect([no('RXA', 18), no('RXA', 20)]).toEqual(['00^Parental decision^NIP002', 'RE']); expect(buildVxu({ ...who, street: 'A|B^C' }, [dose], env)).toContain('A\\F\\B\\S\\C');
    expect(read(buildVxu({ ...who, race: ['declined_to_answer'], dod: '2026-03-01' }, [dose], env))('PID', 10)).toBe('PHC1175^Prefer Not to Say^CDCREC'); expect(read(buildVxu({ ...who, dod: '2026-03-01' }, [dose], env))('PD1', 16)).toBe('P'); expect(cleanName('José 3rd (Pepe)')).toBe('Jose rd Pepe'); expect([suffixOf('Ph.D., R.N.'), suffixOf('LCSW')]).toEqual(['PHD', null]);
  });
  it('says what is missing and never guesses the sharing choice', () => {
    const where = { facility: 'DE', org: 'DE' }; expect(problemsOf(who, dose, where)).toEqual([]); expect(problemsOf({ ...who, share: null }, dose, where)).toMatchObject([{ level: 'needed', about: 'member' }]);
    expect(problemsOf({ ...who, race: [] }, { ...dose, lot: null }, where).map((p) => [p.level, p.about])).toEqual([['needed', 'dose'], ['warning', 'member']]); expect(problemsOf(who, { ...dose, historical: true, lot: null, maker: null, given_by: null, eligibility: null }, where)).toEqual([]);
  });
  it('reads the answers printed in the guide', () => {
    const ack = (code: string, err = '') => readAck(`MSH|^~\\&|CAIR IIS2.8.3.6|CAIR IIS|EPIC|DE-000002|20230306113614-0800||ACK^V04^ACK|21859394|P|2.5.1|||NE|NE|||||Z23^CDCPHINVS|CAIR IIS|DE-000001\rMSA|${code}|21859394\r${err}`);
    expect(outcomeOf(ack('AA', 'ERR||RXA^1|205^Duplicate key identifier^HL70357|I|3^Illogical Value error^HL70533|||Incoming Immunization already exists in the system.'), 1)).toEqual({ outcome: 'accepted', messages: ['Incoming Immunization already exists in the system.'] });
    expect(outcomeOf(ack('AE', 'ERR||PID^1^10|102^Data type error^HL70357|W|4^Invalid value^HL70533|||Warning: PID-10 Race Code was not present. Correct and resubmit.'), 1).outcome).toBe('warning');
    expect(outcomeOf(ack('AE', 'ERR||PID^1^5^2|101^Required field missing^HL70357|E|6^Required observation missing^HL70533|||MESSAGE REJECTED. REQUIRED FIELD PID-5-2 MISSING.'), 2).outcome).toBe('rejected'); const second = ack('AE', 'ERR||RXA^2^5|101^x^HL70357|E|6^y^HL70533|||RXA-5 invalid'); expect([outcomeOf(second, 1).outcome, outcomeOf(second, 2).outcome]).toEqual(['accepted', 'rejected']);
    expect(outcomeOf(ack('AR'), 1).outcome).toBe('rejected'); expect(outcomeOf(readAck('hello'), 1).outcome).toBe('rejected');
  });
});
