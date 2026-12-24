// The limits of community health worker, doula and asthma services (src/modules/benefits/rules.ts). Fictional facts.
import { describe, expect, it } from 'vitest';
import { CHW, chwYear, DOULA, ASTHMA, limitsFor, type Benefit, type Evidence, type Facts, type Service } from '../../src/modules/benefits/rules.js';

let n = 0;
const svc = (on: string, code: string, x: Partial<Service> = {}): Service => ({ id: `s${++n}`, number: `CHG-${String(n).padStart(6, '0')}`, on, code, units: 1, minutes: 30, amount: 0, staff_id: 'a', supervisor_id: 'sup', pregnancy_id: null, group_size: null, address: null, ...x });
const rec: Evidence = { kind: 'recommendation', from: '2026-01-01', to: null, pregnancy_id: null };
const codes = (b: Benefit, service: Service, others: Service[] = [], f: Partial<Facts> = {}) => limitsFor(b, { service, others, evidence: [rec], prior: { chw_units: 0, doula_visits: 0, remediation: 0 }, ecm: null, ...f }).map((x) => x.code);

describe('community health worker services', () => {
  it('needs a recommendation in force on the day', () => {
    expect(codes('chw', svc('2026-03-01', '98960'), [], { evidence: [] })).toEqual(['recommendation']);
    expect(codes('chw', svc('2026-03-01', '98960'), [], { evidence: [{ ...rec, to: '2026-02-28' }] })).toEqual(['recommendation']);
    expect(codes('chw', svc('2026-03-01', '98960'))).toEqual([]);
  });
  it('starts the year on the first service', () => { expect(chwYear('2025-05-10', '2026-05-09')).toEqual({ from: '2025-05-10', to: '2026-05-09' }); expect(chwYear('2025-05-10', '2026-05-10').from).toBe('2026-05-10'); });
  it('warns from unit 10 and asks for a plan of care from unit 13', () => {
    const three = [svc('2026-01-05', '98960', { units: 4 }), svc('2026-01-12', '98960', { units: 4 })];
    expect(codes('chw', svc('2026-01-19', '98960', { units: 1 }), three)).toEqual([]); expect(codes('chw', svc('2026-01-19', '98960', { units: 4 }), three)).toEqual(['chw_near']);
    const past = [...three, svc('2026-01-19', '98960', { units: 4 })]; const next = svc('2026-01-26', '98960'); expect(codes('chw', next, past)).toEqual(['chw_plan']);
    expect(codes('chw', next, past, { evidence: [rec, { kind: 'chw_plan', from: '2026-01-20', to: null, pregnancy_id: null }] })).toEqual([]);
    // What another provider gave counts in the first year, and not in the next one.
    expect(codes('chw', svc('2026-01-05', '98960'), [], { prior: { chw_units: 12, doula_visits: 0, remediation: 0 } })).toEqual(['chw_plan']);
    expect(codes('chw', svc('2027-02-01', '98960'), past)).toEqual([]);
  });
  it('holds short sessions, big groups, a fifth unit in a day, two ways of billing and ECM beside it', () => {
    expect(codes('chw', svc('2026-03-01', '98960', { minutes: 15 }))).toEqual(['chw_minutes']); expect(codes('chw', svc('2026-03-01', '98960', { minutes: 16 }))).toEqual([]);
    expect(codes('chw', svc('2026-03-01', '98962', { group_size: 9 }))).toEqual(['chw_group']);
    expect(codes('chw', svc('2026-03-01', '98960', { units: 2 }), [svc('2026-03-01', '98960', { units: 3, staff_id: 'b' })])).toEqual(['chw_day']);
    expect(codes('chw', svc('2026-03-01', '98960'), [svc('2026-03-20', 'G0019')])).toEqual(['chw_two_ways']); expect(codes('chw', svc('2026-03-01', '98960'), [svc('2026-03-20', 'G0019', { supervisor_id: 'other' })])).toEqual([]);
    expect(codes('chw', svc('2026-03-01', '98960'), [], { ecm: 'EP-1' })).toEqual(['chw_ecm_overlap']);
  });
});

describe('doula services', () => {
  const at = (on: string, code: string, x: Partial<Service> = {}) => svc(on, code, { pregnancy_id: 'p1', minutes: 90, ...x });
  it('gives one initial visit of 90 minutes per pregnancy, never rounded', () => {
    expect(codes('doula', at('2026-02-01', 'Z1032', { minutes: 89 }))).toEqual(['doula_first_minutes']); expect(codes('doula', at('2026-02-01', 'Z1032'))).toEqual([]);
    expect(codes('doula', at('2026-02-02', 'Z1032'), [at('2026-02-01', 'Z1032', { staff_id: 'b' })])).toEqual(['doula_first']); expect(codes('doula', at('2026-02-02', 'Z1032'), [at('2025-02-01', 'Z1032', { pregnancy_id: 'p0' })])).toEqual([]);
  });
  it('shares eight visits before and after the birth, and nine more only with a recommendation for this member', () => {
    const eight = Array.from({ length: 8 }, (_, i) => at(`2026-03-0${i + 1}`, i < 5 ? 'Z1034' : 'Z1038')); const ninth = at('2026-04-01', 'Z1038');
    expect(codes('doula', ninth, eight)).toEqual(['doula_visits']); const more: Evidence = { kind: 'doula_additional', from: '2026-03-20', to: null, pregnancy_id: 'p1' }; expect(codes('doula', ninth, eight, { evidence: [rec, more] })).toEqual([]);
    expect(codes('doula', at('2026-04-01', 'Z1034'), eight, { evidence: [rec, more] })).toEqual(['doula_visits']); expect(codes('doula', ninth, eight, { evidence: [rec, { ...more, pregnancy_id: 'p0' }] })).toEqual(['doula_visits']);
    expect(codes('doula', at('2026-03-01', 'Z1034'), [], { prior: { chw_units: 0, doula_visits: 8, remediation: 0 } })).toEqual(['doula_visits']);
  });
  it('asks for the pregnancy, and holds two visits on a day and a second birth', () => {
    expect(codes('doula', at('2026-02-01', 'Z1034', { pregnancy_id: null }))).toEqual(['doula_pregnancy']); expect(codes('doula', at('2026-02-01', 'Z1034'), [at('2026-02-01', 'Z1034')])).toEqual(['doula_two_visits']);
    expect(codes('doula', at('2026-06-01', '59409'), [at('2026-06-01', '59612')])).toEqual(['doula_birth_review', 'doula_once']); expect(codes('doula', at('2026-06-10', 'T1032', { minutes: 179, units: 12 }))).toEqual(['doula_long_minutes']);
  });
});

describe('asthma services', () => {
  it('needs a home assessment at the same address in the 12 months before remediation', () => {
    const home = svc('2026-03-10', 'T1028', { address: 'h1' }); expect(codes('asthma', svc('2026-05-01', 'S5165', { address: 'h1', amount: 500 }), [home])).toEqual([]); expect(codes('asthma', svc('2026-05-01', 'S5165', { address: 'h2', amount: 500 }), [home])).toEqual(['remediation_assessment']);
    expect(codes('asthma', svc('2027-03-10', 'S5165', { address: 'h1', amount: 500 }), [home])).toEqual(['remediation_anniversary']); expect(codes('asthma', svc('2027-03-11', 'S5165', { address: 'h1', amount: 500 }), [home])).toEqual(['remediation_assessment']);
  });
  it('counts remediation for a lifetime, to the cent', () => {
    const home = svc('2026-03-10', 'T1028', { address: 'h1' }); const big = svc('2026-04-01', 'S5165', { address: 'h1', amount: 7000 }); const last = (amount: number) => svc('2026-05-01', 'S5165', { address: 'h1', amount });
    expect(codes('asthma', last(500), [home, big])).toEqual([]); expect(codes('asthma', last(500.01), [home, big])).toEqual(['remediation_lifetime']); expect(codes('asthma', last(500.01), [home, big], { evidence: [rec, { kind: 'asthma_exception', from: '2026-04-15', to: null, pregnancy_id: null }] })).toEqual([]);
  });
  it('holds a fifth unit of education in a day and a third day in a year', () => {
    expect(codes('asthma', svc('2026-05-01', '98960', { units: 5 }))).toEqual(['asthma_day']); expect(codes('asthma', svc('2026-05-01', '98960'), [svc('2026-01-01', '98960'), svc('2026-02-01', '98961')])).toEqual(['asthma_occasions']); expect(codes('asthma', svc('2027-05-01', '98960'), [svc('2026-01-01', '98960'), svc('2026-02-01', '98961')])).toEqual([]);
  });
});

describe('numbers that change over time', () => {
  it('follows the numbers it is given in place of the built-in ones', () => {
    const numbers = { chw: { ...CHW, dayUnits: 2 }, doula: DOULA, asthma: ASTHMA };
    expect(codes('chw', svc('2026-03-01', '98960', { units: 3 }))).toEqual([]);
    expect(codes('chw', svc('2026-03-01', '98960', { units: 3 }), [], { numbers })).toEqual(['chw_day']);
  });
});
