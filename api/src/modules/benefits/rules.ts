// What Medi-Cal allows of the preventive benefits a care agency gives: community health worker services, doula care and asthma services.
// Plain calculation on facts handed in. A service over a limit waits for a person; nothing is rounded, and use is never reset by a denial,
// a new worker, a move or a change of plan. Sources: Medi-Cal provider manual (CHW, doula and asthma sections), APL 24-006, APL 23-024.
import { addDays } from '../../lib/agency-date.js';
import { count } from '../../lib/words.js';
import { stateCodes, stateNumber, type StateRule } from '../../lib/state-values.js';

export type Benefit = 'chw' | 'doula' | 'asthma';
export interface Service { id: string; number: string; on: string; code: string; units: number; minutes: number | null; amount: number; staff_id: string | null; supervisor_id: string | null; pregnancy_id: string | null; group_size: number | null; address: string | null }
export type EvidenceKind = 'recommendation' | 'chw_plan' | 'doula_additional' | 'asthma_exception';
/** What a person may accept with a reason. The rest needs the missing proof, or is never billed. */
export const REVIEWED = ['doula_ecm_same_time', 'chw_ecm_overlap', 'chw_day', 'chw_group', 'chw_two_ways', 'doula_birth_review', 'doula_two_visits', 'doula_first_minutes', 'asthma_day', 'asthma_occasions', 'asthma_assessments', 'remediation_anniversary'];
export interface Evidence { kind: EvidenceKind; from: string; to: string | null; pregnancy_id: string | null }
/** The state's numbers in force on the day of the service. A program's rules hold them with their dates; these are what was published when they were written. */
export interface Numbers { chw: typeof CHW; doula: typeof DOULA; asthma: typeof ASTHMA }
export interface Facts {
  numbers?: Numbers;
  service: Service; /** The member's other services of the same benefit, whoever gave them, that were not voided. */ others: Service[]; evidence: Evidence[];
  /** Use before this agency, as staff recorded it. */ prior: { chw_units: number; doula_visits: number; remediation: number }; /** Remediation approved and not billed yet. */ reserved?: number; /** Units at which the agency wants to be told, from the program's rules. */ chwWarnAt?: number; /** Episode number of an open ECM case on that day. */ ecm: string | null;
}
export interface Limit { code: string; level: 'hold' | 'warning'; message: string }

export const CHW = { warnAt: 10, planFrom: 13, day: 4, group: 8 }; export const DOULA = { visits: 8, more: 9 }; export const ASTHMA = { day: 4, assessments: 2, lifetime: 7500 };
export const benefitOf = (programType: string | null): Benefit | null => (programType === 'chw' || programType === 'doula' || programType === 'asthma' ? programType : null);
const sum = (l: Service[], f: (s: Service) => number) => Math.round(l.reduce((n, s) => n + f(s), 0) * 100) / 100;
const yearAfter = (d: string) => `${Number(d.slice(0, 4)) + 1}${d.slice(4)}`;
const inForce = (e: Evidence, on: string) => e.from <= on && (!e.to || e.to >= on);

/** The CHW year runs from the first service, not the calendar: the start of the year a day falls in. */
export function chwYear(first: string, on: string): { from: string; to: string } { let from = first; while (yearAfter(from) <= on) from = yearAfter(from); return { from, to: addDays(yearAfter(from), -1) }; }

export function limitsFor(b: Benefit, f: Facts): Limit[] {
  const { chw, doula, asthma } = f.numbers ?? { chw: CHW, doula: DOULA, asthma: ASTHMA };
  const code = (k: StateRule) => stateCodes(k, f.service.on); const minutes = (k: StateRule) => stateNumber(k, f.service.on);
  const EDUCATION = code('codes_education'); const MONTHLY = code('codes_chw_monthly'); const DOULA_REGULAR = code('codes_doula_regular'); const BIRTH = code('codes_birth');
  const INITIAL = code('codes_doula_initial'); const LONG = code('codes_doula_long'); const MISCARRIAGE = code('codes_miscarriage'); const ABORTION = code('codes_abortion'); const HOME = code('codes_home_assessment'); const REMEDIATION = code('codes_remediation');
  const s = f.service; const out: Limit[] = []; const hold = (code: string, message: string) => out.push({ code, level: 'hold', message }); const all = [...f.others, s]; const day = all.filter((x) => x.on === s.on);
  if (!f.evidence.some((e) => e.kind === 'recommendation' && inForce(e, s.on) && (!e.pregnancy_id || !s.pregnancy_id || e.pregnancy_id === s.pregnancy_id))) hold('recommendation', 'No licensed provider recommendation is on file for this date. Add one for the member or use the statewide standing recommendation.');
  if (b === 'chw') {
    if (f.ecm) hold('chw_ecm_overlap', `The member has ECM (case ${f.ecm}) on this day. ECM already includes community health worker services. Bill both only if the plan says this service is separate.`);
    if (EDUCATION.includes(s.code)) {
      if (s.code === EDUCATION[0] && (s.minutes ?? 0) < minutes('chw_session_minutes')) hold('chw_minutes', s.minutes === null ? `The minutes of this session are not recorded. An individual session is billed from ${minutes('chw_session_minutes')} minutes.` : `The session took ${count(s.minutes, 'minute')}. An individual session is billed from ${minutes('chw_session_minutes')} minutes.`);
      if (s.group_size !== null && s.group_size > chw.group) hold('chw_group', `${s.group_size} people attended. The codes cover a group of up to ${chw.group}.`);
      const units = sum(day.filter((x) => EDUCATION.includes(x.code)), (x) => x.units); if (units > chw.day) hold('chw_day', `${count(units, 'unit')} on this day, counting every worker. More than ${chw.day} need a review.`);
      const std = all.filter((x) => EDUCATION.includes(x.code)).sort((x, y) => (x.on < y.on ? -1 : 1)); const year = chwYear(std[0]!.on, s.on); const used = sum(std.filter((x) => x.on >= year.from && x.on <= s.on && (x.on < s.on || x.id === s.id || x.number < s.number)), (x) => x.units) + (year.from === std[0]!.on ? f.prior.chw_units : 0);
      const plan = f.evidence.some((e) => e.kind === 'chw_plan' && inForce(e, s.on));
      if (used >= chw.planFrom && !plan) hold('chw_plan', `This brings the year that began ${year.from} to ${count(used, 'unit')}. From unit ${chw.planFrom}, a licensed provider’s written plan of care must be on file.`);
      else if (used >= (f.chwWarnAt ?? chw.warnAt) && !plan) out.push({ code: 'chw_near', level: 'warning', message: `${count(used, 'unit')} in the year that began ${year.from}. Ask a licensed provider for a written plan of care before unit ${chw.planFrom}.` });
      const monthly = all.find((x) => MONTHLY.includes(x.code) && x.on.slice(0, 7) === s.on.slice(0, 7) && x.supervisor_id !== null && x.supervisor_id === s.supervisor_id); if (monthly) hold('chw_two_ways', `${monthly.code} (${monthly.number}) is billed for this month under the same supervisor. Bill this service only one way.`);
    }
  }
  if (b === 'doula') {
    const mine = s.pregnancy_id ? all.filter((x) => x.pregnancy_id === s.pregnancy_id) : [s]; if (!s.pregnancy_id) hold('doula_pregnancy', 'This visit is not linked to a pregnancy. The limits count for one pregnancy.');
    if (INITIAL.includes(s.code)) { if (mine.filter((x) => INITIAL.includes(x.code)).length > 1) hold('doula_first', 'An initial visit is already recorded for this pregnancy. Only one is billed per pregnancy, for any provider.'); if ((s.minutes ?? 0) < minutes('doula_first_minutes')) hold('doula_first_minutes', `${s.minutes === null ? 'The initial visit has no minutes recorded' : `The initial visit took ${count(s.minutes, 'minute')}`}. It needs ${minutes('doula_first_minutes')} actual minutes.`); }
    if (DOULA_REGULAR.includes(s.code)) {
      const same = day.filter((x) => DOULA_REGULAR.includes(x.code) && x.pregnancy_id === s.pregnancy_id); if (same.length > 1) hold('doula_two_visits', `Two regular visits are recorded on this day (${same.filter((x) => x.id !== s.id).map((x) => x.number).join(', ')}).`);
      const before = mine.filter((x) => DOULA_REGULAR.includes(x.code) && (x.on < s.on || x.id === s.id || (x.on === s.on && x.number < s.number))).length + f.prior.doula_visits; const more = f.evidence.some((e) => e.kind === 'doula_additional' && inForce(e, s.on) && (!e.pregnancy_id || e.pregnancy_id === s.pregnancy_id));
      if (before > doula.visits && s.code === DOULA_REGULAR[0]) hold('doula_visits', `This is regular visit ${before}. Prenatal and postpartum visits share ${doula.visits}.`);
      else if (before > doula.visits && !more) hold('doula_visits', `This is regular visit ${before} of ${doula.visits}. Up to ${doula.more} more postpartum visits need a written recommendation for this member from a licensed practitioner. The statewide recommendation does not cover them.`);
      else if (before > doula.visits + doula.more) hold('doula_visits', `This is regular visit ${before}. Even with a recommendation the limit is ${doula.visits + doula.more}.`);
    }
    if (LONG.includes(s.code)) { if ((s.minutes ?? 0) < minutes('doula_long_minutes')) hold('doula_long_minutes', `An extended postpartum visit needs at least ${minutes('doula_long_minutes')} minutes.`); if (s.units > minutes('doula_long_units')) hold('doula_long_units', `An extended postpartum visit has at most ${minutes('doula_long_units')} units.`); if (new Set(mine.filter((x) => LONG.includes(x.code)).map((x) => x.on)).size > minutes('doula_long_dates')) hold('doula_long_dates', `Extended postpartum visits are billed on ${minutes('doula_long_dates')} days per pregnancy.`); }
    if ([...BIRTH, ...MISCARRIAGE, ...ABORTION].includes(s.code)) hold('doula_birth_review', 'Check in the signed note that this support was provided. An appointment alone is not enough.');
    for (const [codes, what] of [[BIRTH, 'Support at the birth'], [MISCARRIAGE, 'Support after a miscarriage'], [ABORTION, 'Support at an abortion']] as const) if ((codes as readonly string[]).includes(s.code) && mine.filter((x) => (codes as readonly string[]).includes(x.code)).length > 1) hold('doula_once', `${what} is billed once per pregnancy.`);
  }
  if (b === 'asthma') {
    const from = `${Number(s.on.slice(0, 4)) - 1}${s.on.slice(4)}`; const year = all.filter((x) => x.on > from && x.on <= s.on);
    if (EDUCATION.includes(s.code)) { const units = sum(day.filter((x) => EDUCATION.includes(x.code)), (x) => x.units); if (units > asthma.day) hold('asthma_day', `${count(units, 'unit')} of asthma education on this day. More than ${asthma.day} need a review.`); const days = new Set(year.filter((x) => EDUCATION.includes(x.code)).map((x) => x.on)).size; if (days > minutes('asthma_occasions')) hold('asthma_occasions', `This is day ${days} of asthma education in a year. More than ${minutes('asthma_occasions')} need a review.`); }
    if (HOME.includes(s.code)) { const n = new Set(year.filter((x) => HOME.includes(x.code)).map((x) => x.on)).size; if (n > asthma.assessments) hold('asthma_assessments', `This is home assessment ${n} in a year. More than ${asthma.assessments} need a review. A move does not start the count again.`); }
    if (REMEDIATION.includes(s.code)) {
      const last = all.filter((x) => HOME.includes(x.code) && x.on <= s.on && x.address !== null && x.address === s.address).map((x) => x.on).sort().at(-1); const until = last ? yearAfter(last) : null;
      if (!last || s.on > until!) hold('remediation_assessment', 'Remediation requires a home assessment at this address in the previous 12 months.'); else if (s.on === until) hold('remediation_anniversary', `The home assessment was on ${last}, exactly 12 months ago. Review before billing.`);
      const spent = Math.round((sum(all.filter((x) => REMEDIATION.includes(x.code)), (x) => x.amount) + f.prior.remediation + (f.reserved ?? 0)) * 100) / 100; if (spent > asthma.lifetime && !f.evidence.some((e) => e.kind === 'asthma_exception' && inForce(e, s.on))) hold('remediation_lifetime', `This brings asthma remediation to $${spent.toFixed(2)}. The limit for a lifetime is $${asthma.lifetime.toLocaleString('en-US')}, unless the plan agrees that the member’s condition changed.`);
    }
  }
  return out;
}
