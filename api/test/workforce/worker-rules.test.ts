// How a community health worker, a doula and somebody who gives asthma services qualify (PROG-152, 164, 171).
import { describe, expect, it } from 'vitest';
import { evaluateWorker, type WorkerFacts } from '../../src/modules/workforce/worker-rules.js';

const none: WorkerFacts = { benefit: 'chw', pathway: null, certificate: null, hours: null, hoursFrom: null, hoursTo: null, trainingHours: null, births: null, years: null, letters: null, contactHours: null, skills: false, livedExperience: false, firstVisit: null, supervisor: null, licenseProblem: null, cpr: null, privacyTraining: false, stateEnrollment: false, ceHours: 0 };
const good = { verified: true, issued: '2025-01-10', expires: null };
const open = (f: Partial<WorkerFacts>, on: string) => evaluateWorker({ ...none, ...f }, on).open.filter((i) => i.level === 'must').map((i) => i.key);

describe('community health workers', () => {
  const worker: Partial<WorkerFacts> = { benefit: 'chw', pathway: 'experience', hours: 2000, hoursFrom: '2023-02-01', hoursTo: '2026-01-31', skills: true, livedExperience: true, supervisor: 'ZZTEST Clinic', firstVisit: '2026-02-28' };
  it('gives 18 months from the first visit for the certificate, and not a day more', () => {
    expect(evaluateWorker({ ...none, ...worker }, '2026-06-01').certificate_due).toBe('2027-08-28');
    expect(open(worker, '2027-08-28')).toEqual([]); expect(open(worker, '2027-08-29')).toEqual(['certificate']);
    expect(open({ ...worker, certificate: { ...good, verified: false } }, '2027-08-29')).toEqual(['certificate']);
    const done = evaluateWorker({ ...none, ...worker, certificate: good }, '2027-08-29'); expect(done.qualified).toBe(true); expect(done.certificate_due).toBeNull();
  });
  it('asks for 2,000 hours within three years, a supervising provider and lived experience', () => {
    expect(open({ ...worker, hours: 1999 }, '2026-06-01')).toEqual(['hours']); expect(open({ ...worker, hoursFrom: '2022-12-01' }, '2026-06-01')).toEqual(['hours']);
    expect(open({ ...worker, supervisor: null, livedExperience: false }, '2026-06-01')).toEqual(['lived', 'supervisor']);
    expect(open({ ...worker, pathway: 'certificate' }, '2026-06-01')).toEqual(['certificate']);
  });
  it('says that yearly training is short without holding anything', () => {
    const a = evaluateWorker({ ...none, ...worker, ceHours: 5.5 }, '2026-06-01'); expect(a.qualified).toBe(true); expect(a.open.map((i) => i.note)).toEqual(['5.5 of 6 hours in the last 12 months']);
  });
});
describe('doulas', () => {
  const doula: Partial<WorkerFacts> = { benefit: 'doula', pathway: 'training', trainingHours: 16, births: 3, cpr: { verified: true, issued: null, expires: '2026-06-30' }, privacyTraining: true, stateEnrollment: true };
  it('qualifies by training or by experience, with CPR, HIPAA training and Medi-Cal enrollment', () => {
    expect(open(doula, '2026-06-30')).toEqual([]); expect(open(doula, '2026-07-01')).toEqual(['cpr']); expect(open({ ...doula, births: 2, stateEnrollment: false }, '2026-06-01')).toEqual(['births', 'state']);
    expect(open({ ...doula, pathway: 'experience', years: 5, letters: 2 }, '2026-06-01')).toEqual(['letters']); expect(open({ ...doula, supervisor: null }, '2026-06-01')).toEqual([]);
  });
});
describe('asthma services', () => {
  it('asks for a license, or for the asthma certificate with client contact and supervision', () => {
    expect(open({ benefit: 'asthma', pathway: 'license', licenseProblem: 'No professional license is on the staff record.' }, '2026-06-01')).toEqual(['license']); expect(open({ benefit: 'asthma', pathway: 'license' }, '2026-06-01')).toEqual([]);
    expect(open({ benefit: 'asthma', pathway: 'certificate', certificate: good, contactHours: 15 }, '2026-06-01')).toEqual(['contact', 'supervisor']); expect(open({ benefit: 'asthma' }, '2026-06-01')).toEqual(['pathway']);
  });
});
