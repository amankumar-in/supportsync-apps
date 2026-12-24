// What Medi-Cal asks of the person who gives community health worker, doula and asthma preventive services (PROG-152, 164, 171). Plain calculation on
// facts handed in. Sources: DHCS CHW qualifications and supervising provider FAQ and APL 24-006; Medi-Cal doula enrollment requirements and APL 23-024;
// Medi-Cal provider manual, Asthma Preventive Services. Precedent: the provider file of a credentialing product, one list of requirements with what is open.
import type { Benefit } from '../benefits/rules.js';
import { count } from '../../lib/words.js';
import { addMonths, readableDay } from './logic.js';

export const WORKER = { chwHours: 2000, chwYears: 3, certificateMonths: 18, chwTraining: 6, doulaTraining: 16, doulaBirths: 3, doulaYears: 5, doulaLetters: 3, doulaCeHours: 3, doulaCeYears: 3, asthmaContact: 16, asthmaTraining: 4 } as const;
export const WORKER_LABEL: Record<Benefit, string> = { chw: 'Community health worker', doula: 'Doula', asthma: 'Asthma preventive services' };

export interface Proof { verified: boolean; issued: string | null; expires: string | null }
export interface WorkerFacts {
  benefit: Benefit; pathway: string | null; certificate: Proof | null; /** Documented hours of work, and the days between which they were worked. */ hours: number | null; hoursFrom: string | null; hoursTo: string | null;
  trainingHours: number | null; births: number | null; years: number | null; letters: number | null; contactHours: number | null; skills: boolean; livedExperience: boolean;
  /** The first visit to a Medi-Cal member: from this day the certificate is due. */ firstVisit: string | null; supervisor: string | null; /** Why no license counts, or null when one does. */ licenseProblem: string | null;
  cpr: Proof | null; privacyTraining: boolean; stateEnrollment: boolean; /** Training hours that count for this work, in the time the rule looks at. */ ceHours: number;
}
/** `must`: without it the person does not qualify. `track`: said, and never a reason to hold a charge. */
export interface WorkerItem { key: string; label: string; level: 'must' | 'track'; ok: boolean; note: string }
export interface WorkerAnswer { qualified: boolean; items: WorkerItem[]; open: WorkerItem[]; /** The day a certificate that is still missing is due. */ certificate_due: string | null }

/** From when training hours count on a day: the last 12 months, for a doula the last three years. */
export const trainingFrom = (benefit: Benefit, on: string): string => addMonths(on, benefit === 'doula' ? -12 * WORKER.doulaCeYears : -12);
const proofProblem = (p: Proof | null, on: string): string | null => (!p ? 'Not on file' : !p.verified ? 'Waiting to be verified' : p.issued && p.issued > on ? `Issued ${readableDay(p.issued)}` : p.expires && p.expires < on ? `Expired ${readableDay(p.expires)}` : null);
const atLeast = (have: number | null, need: number, what: string) => ({ ok: (have ?? 0) >= need, note: have === null ? `Not recorded, ${need.toLocaleString('en-US')} needed` : `${have.toLocaleString('en-US')} of ${need.toLocaleString('en-US')} ${what}` });

export function evaluateWorker(f: WorkerFacts, on: string): WorkerAnswer {
  const items: WorkerItem[] = []; let due: string | null = null;
  const must = (key: string, label: string, ok: boolean, note: string) => items.push({ key, label, level: 'must', ok, note }); const track = (key: string, label: string, ok: boolean, note: string) => items.push({ key, label, level: 'track', ok, note });
  const certificate = proofProblem(f.certificate, on); const has = (p: string | null) => p ?? 'On file';
  if (!f.pathway) must('pathway', 'Qualified by', false, 'Not chosen');
  if (f.benefit === 'chw') {
    if (f.pathway === 'certificate') must('certificate', 'CHW certificate', !certificate, has(certificate));
    if (f.pathway === 'experience') {
      const span = f.hoursFrom && f.hoursTo ? f.hoursFrom >= addMonths(f.hoursTo, -12 * WORKER.chwYears) : false; const h = atLeast(f.hours, WORKER.chwHours, 'hours');
      must('hours', 'Work experience', h.ok && span, h.ok && !span ? (f.hoursFrom && f.hoursTo ? 'The hours were worked over more than three years' : 'Dates of the hours are missing') : h.note);
      must('skills', 'Skills training', f.skills, f.skills ? 'Recorded' : 'Not recorded');
      due = certificate && f.firstVisit ? addMonths(f.firstVisit, WORKER.certificateMonths) : null;
      must('certificate', 'CHW certificate', !certificate || !due || due >= on, !certificate ? 'On file' : !due ? `Due ${WORKER.certificateMonths} months after the first visit` : due >= on ? `Due ${readableDay(due)}` : `Was due ${readableDay(due)}`);
    }
    must('lived', 'Lived experience', f.livedExperience, f.livedExperience ? 'Confirmed' : 'Not confirmed');
  }
  if (f.benefit === 'doula') {
    if (f.pathway === 'training') { const h = atLeast(f.trainingHours, WORKER.doulaTraining, 'hours'); must('training', 'Doula training', h.ok, h.note); const b = atLeast(f.births, WORKER.doulaBirths, 'births'); must('births', 'Births supported', b.ok, b.note); }
    if (f.pathway === 'experience') { const y = atLeast(f.years, WORKER.doulaYears, 'years'); must('years', 'Doula experience in the last seven years', y.ok, y.note); const l = atLeast(f.letters, WORKER.doulaLetters, 'letters'); must('letters', 'Letters of recommendation', l.ok, l.note); }
    const cpr = proofProblem(f.cpr, on); must('cpr', 'Adult and infant CPR', !cpr, !cpr && f.cpr?.expires ? `Expires ${readableDay(f.cpr.expires)}` : has(cpr));
    must('privacy', 'HIPAA training', f.privacyTraining, f.privacyTraining ? 'Completed' : 'Not completed');
    must('state', 'Medi-Cal enrollment', f.stateEnrollment, f.stateEnrollment ? 'Active' : 'Not active');
  }
  if (f.benefit === 'asthma') {
    if (f.pathway === 'license') must('license', 'License', f.licenseProblem === null, f.licenseProblem ?? 'On file');
    if (f.pathway === 'certificate') { must('certificate', 'Asthma certificate', !certificate, has(certificate)); const c = atLeast(f.contactHours, WORKER.asthmaContact, 'hours'); must('contact', 'Face-to-face client contact on asthma', c.ok, c.note); }
  }
  if (f.benefit === 'chw' || (f.benefit === 'asthma' && f.pathway === 'certificate')) must('supervisor', 'Supervising provider', Boolean(f.supervisor), f.supervisor ?? 'Not recorded');
  if (!(f.benefit === 'asthma' && f.pathway === 'license')) {
    const need = f.benefit === 'chw' ? WORKER.chwTraining : f.benefit === 'doula' ? WORKER.doulaCeHours : WORKER.asthmaTraining;
    track('education', 'Continuing training', f.ceHours >= need, `${f.ceHours} of ${count(need, 'hour')} in the last ${f.benefit === 'doula' ? 'three years' : '12 months'}`);
  }
  const open = items.filter((i) => !i.ok); return { qualified: !open.some((i) => i.level === 'must'), items, open, certificate_due: due };
}
