// Quality measures worked out from the chart. The federal ones follow the 2026 clinician eCQM pages at ecqi.healthit.gov
// (read 2026-12-23). They are SupportSync's own calculation, not certified for submission: code sets are the short lists
// written here, not the official value sets, and what the chart cannot show is named in `limits`.
import { query } from '../../db/client.js';
import { addDays, agencyToday, dayIn } from '../../lib/agency-date.js';
import type { Ctx } from '../../lib/context.js';
import { ageOn } from '../clinical/rules.js';
import { settingsOf } from '../clinical/common.js';

export type Standing = 'met' | 'gap' | 'exception' | 'excluded';
export interface Line { member_id: string; standing: Standing; detail: string; on: string | null; /** For visit-based measures. */ note_id?: string | null; part?: Record<string, boolean | null> }
export interface Measure {
  key: string; name: string; id: string | null; version: string | null; source: string | null; about: string; numerator: string; denominator: string; exclusions: string; limits: string;
  /** false: a lower rate is better, and the rate is the share with a gap. */ higher: boolean; unit: 'members' | 'visits' | 'stays';
  parts?: Array<{ key: string; label: string }>;
  /** What staff may record to close a gap, with the words of the button. */ closes: Array<{ kind: 'follow_up' | 'exception' | 'exclusion'; label: string; reasons: string[] }>;
  lines: (d: Data) => Line[];
}
interface Visit { id: string; member_id: string; day: string; in_person: boolean }
interface Row { member_id: string; [k: string]: any } // eslint-disable-line @typescript-eslint/no-explicit-any
export interface Data {
  from: string; to: string; today: string; members: Map<string, { id: string; dob: string }>; visits: Map<string, Visit[]>; diagnoses: Map<string, Row[]>; vitals: Map<string, Row[]>; screens: Map<string, Row[]>; labs: Map<string, Row[]>;
  history: Map<string, Row[]>; reviews: Map<string, Row[]>; referrals: Map<string, Row[]>; stays: Map<string, Row[]>; entries: Map<string, Row[]>; stayDays: number;
}
const by = <T extends { member_id: string }>(rows: T[]) => { const out = new Map<string, T[]>(); for (const r of rows) out.set(r.member_id, [...(out.get(r.member_id) ?? []), r]); return out; };
const of = <T>(m: Map<string, T[]>, id: string) => m.get(id) ?? [];

export async function load(ctx: Ctx, from: string, to: string): Promise<Data> {
  const today = agencyToday(ctx); const end = to < today ? to : today; const a = [ctx.agency.id, from, end]; const zone = ctx.agency.timezone;
  const base = `agency_id = $1 and deleted_at is null`; const hide = ctx.can('phi.sensitive') ? '' : ' and sensitive is not true';
  const [members, visits, diagnoses, vitals, screens, labs, history, reviews, referrals, stays, entries] = await Promise.all([
    query<{ id: string; dob: string }>(`select id, date_of_birth::text as dob from o_member where ${base} and date_of_birth is not null and (date_of_death is null or date_of_death > $2::date)`, a.slice(0, 2)),
    query<Visit>(`select id, member_id, service_date::text as day, contact_method in ('in_person', 'street') as in_person from o_note where ${base} and status in ('signed', 'amended') and member_present is not false and contact_method in ('in_person', 'street', 'phone', 'video') and service_date between $2::date and $3::date order by service_date`, a),
    query<Row>(`select member_id, upper(code) as code, status, coalesce(onset_date, diagnosed_on)::text as start, resolved_date::text as stop from o_diagnosis where ${base} and code is not null${hide}`, a.slice(0, 1)),
    query<Row>(`select member_id, taken_at, bmi::float as bmi, systolic::float as systolic, diastolic::float as diastolic, a1c::float as a1c, source from o_vital_sign where ${base} order by taken_at`, a.slice(0, 1)),
    query<Row>(`select member_id, form_name, coalesce(administered_on, agency_day(agency_id, completed_at))::text as day, verified is false as unchecked, ('depression_screen_positive' = any(coalesce(flags, '{}'))) as positive from o_form_response where ${base} and status <> 'draft' and practice_mode is not true and form_key in ('phq9', 'phq2') and coalesce(administered_on, agency_day(agency_id, completed_at)) is not null${hide} order by 3`, a.slice(0, 1)),
    query<Row>(`select member_id, coalesce(collected_on, resulted_on)::text as day, value from o_lab_result where ${base} and replaced_by_id is null and (loinc_code in ('4548-4', '17856-6') or test_name ~* '(a1c|glycated|glycohemoglobin)')${hide}`, a.slice(0, 1)),
    query<Row>(`select member_id, topic, status, coalesce(happened_on, agency_day(agency_id, updated_at))::text as day from o_health_history where ${base} and kind = 'social' and topic in ('tobacco_use', 'vaping')${hide}`, a.slice(0, 1)),
    query<Row>(`select member_id, performed_on::text as day from o_medication_reconciliation where ${base} and performed_on between $2::date and $3::date`, a),
    query<Row>(`select member_id, service, sent_on::text as day from o_referral_out where ${base} and sent_on is not null`, a.slice(0, 1)),
    query<Row>(`select id, member_id, discharge_date::text as day, follow_up_done_on::text as done, care_path as path, visit_due::text as visit_due, pcp_visit_on::text as visit, visit_moved_to_id as moved from o_transition_event where ${base} and discharge_date between $2::date and $3::date`, a),
    query<Row>(`select id, member_id, measure, kind, day::text as day, reason, details from quality_entry where agency_id = $1 and voided_at is null`, a.slice(0, 1)),
  ]);
  for (const v of vitals) v.day = dayIn(zone, new Date(v.taken_at));
  return { from, to: end, today, members: new Map(members.map((m) => [m.id, m])), visits: by(visits), diagnoses: by(diagnoses), vitals: by(vitals), screens: by(screens), labs: by(labs), history: by(history), reviews: by(reviews), referrals: by(referrals), stays: by(stays), entries: by(entries), stayDays: settingsOf(ctx).transitionFollowUpDays };
}

const within = (day: string | null, from: string, to: string) => Boolean(day && day >= from && day <= to);
const has = (d: Data, id: string, re: RegExp, when: 'ever' | 'period') => of(d.diagnoses, id).some((x) => re.test(x.code) && (when === 'ever' || ((!x.start || x.start <= d.to) && (!x.stop || x.stop >= d.from))));
const PREGNANCY = /^(O|Z33|Z34)/; const PALLIATIVE = /^Z51\.?5/; const RENAL = /^(N18\.?6|Z99\.?2|Z94\.?0)/; const BIPOLAR = /^F3[01]/; const DIABETES = /^E1[013]/; const HYPERTENSION = /^I10/;
const entry = (d: Data, id: string, key: string, kind: string) => of(d.entries, id).filter((e) => e.measure === key && e.kind === kind && within(e.day, d.from, d.to)).at(-1);
/** Members with a visit in the period, of the right age, each judged by `judge`. Recorded exclusions and exceptions come first. */
function perMember(d: Data, key: string, age: (dob: string, visits: Visit[]) => boolean, visitsOf: (v: Visit[]) => Visit[], judge: (id: string, visits: Visit[]) => Omit<Line, 'member_id'> | null): Line[] {
  const out: Line[] = [];
  for (const m of d.members.values()) {
    const visits = visitsOf(of(d.visits, m.id)); if (!visits.length || !age(m.dob, visits)) continue;
    const excluded = entry(d, m.id, key, 'exclusion'); if (excluded) { out.push({ member_id: m.id, standing: 'excluded', detail: excluded.reason, on: excluded.day }); continue; }
    const line = judge(m.id, visits); if (!line) continue;
    const exception = line.standing === 'gap' ? entry(d, m.id, key, 'exception') : null;
    out.push({ member_id: m.id, ...line, ...(exception ? { standing: 'exception' as const, detail: exception.reason, on: exception.day } : {}) });
  }
  return out;
}
const HOSPICE = ['Hospice care', 'Palliative care']; const FRAIL = ['Age 66 or older with frailty and advanced illness', 'Age 66 or older living long term in a nursing home'];

export const MEASURES: Measure[] = [
  {
    key: 'depression_screening', name: 'Depression screening and follow-up', id: 'CMS2', version: 'v15', source: 'https://ecqi.healthit.gov/ecqm/ec/2026/cms0002v15', higher: true, unit: 'members',
    about: 'Members 12 and older screened for depression, with a follow-up plan when the screen is positive.', denominator: 'Members 12 or older on the first day of the period with a visit in it.', numerator: 'A PHQ-9 or PHQ-2 on the day of a visit or up to 14 days before. When positive, a follow-up plan on the day of the visit or up to 2 days after.',
    exclusions: 'Bipolar disorder. Exceptions: the member refused; a medical reason.', limits: 'Counts the PHQ-9 and PHQ-2. A follow-up plan is a mental health referral sent or a follow-up recorded here. Treatment described only in notes isn’t counted.',
    closes: [{ kind: 'follow_up', label: 'Record follow-up plan', reasons: ['Referred for further evaluation', 'Medication started or changed', 'Therapy or other treatment', 'Active depression management'] }, { kind: 'exception', label: 'Record exception', reasons: ['Member refused', 'Medical reason', 'Urgent or emergency situation'] }],
    lines: (d) => perMember(d, 'depression_screening', (dob) => ageOn(dob, d.from) >= 12, (v) => v, (id, visits) => {
      if (has(d, id, BIPOLAR, 'ever')) return { standing: 'excluded', detail: 'Bipolar disorder', on: null };
      const all = visits.flatMap((v) => of(d.screens, id).filter((s) => within(s.day, addDays(v.day, -14), v.day)).map((s) => ({ v, s }))).sort((x, y) => x.s.day.localeCompare(y.s.day) || x.v.day.localeCompare(y.v.day));
      // Answers the member sent count once somebody checked them; until then the line says that, not that there was no screening.
      const pairs = all.filter((x) => x.s.unchecked !== true);
      const last = pairs.at(-1); if (!last) { const waiting = of(d.screens, id).filter((x) => x.unchecked === true).at(-1); return { standing: 'gap', detail: waiting ? 'Waiting for a check of the answers' : 'Not screened', on: (waiting?.day as string | undefined) ?? visits.at(-1)!.day }; }
      if (!last.s.positive) return { standing: 'met', detail: 'Negative screen', on: last.s.day };
      const plan = pairs.filter((x) => x.s === last.s).some(({ v }) => of(d.entries, id).some((e) => e.measure === 'depression_screening' && e.kind === 'follow_up' && within(e.day, v.day, addDays(v.day, 2))) || of(d.referrals, id).some((r) => r.service === 'mental_health_services' && within(r.day, v.day, addDays(v.day, 2))));
      return plan ? { standing: 'met', detail: 'Positive screen with a follow-up plan', on: last.s.day } : { standing: 'gap', detail: 'Positive screen, no follow-up plan within 2 days', on: last.s.day };
    }),
  },
  {
    key: 'bmi_screening', name: 'Weight screening and follow-up', id: 'CMS69', version: 'v14', source: 'https://ecqi.healthit.gov/ecqm/ec/2026/cms0069v14', higher: true, unit: 'members',
    about: 'Adults with a measured BMI, and a follow-up plan when it is outside 18.5 to 25.', denominator: 'Members 18 or older on the day of an in-person visit in the period.', numerator: 'A BMI from height and weight measured by staff in the period. When below 18.5 or 25 and above, a follow-up plan in the period.',
    exclusions: 'Pregnancy, palliative care or hospice in the period. Exceptions: the member refused; a medical reason.', limits: 'Vital signs reported by the member or family are not counted. A follow-up plan counts when it is recorded here.',
    closes: [{ kind: 'follow_up', label: 'Record follow-up plan', reasons: ['Education', 'Referral to a dietitian or other provider', 'Exercise counseling', 'Nutrition counseling', 'Medication or supplements'] }, { kind: 'exception', label: 'Record exception', reasons: ['Member refused measurement', 'Medical reason', 'Urgent or emergency situation'] }, { kind: 'exclusion', label: 'Record exclusion', reasons: ['Pregnancy', ...HOSPICE] }],
    lines: (d) => perMember(d, 'bmi_screening', (dob, v) => v.some((x) => ageOn(dob, x.day) >= 18), (v) => v.filter((x) => x.in_person), (id, visits) => {
      if (has(d, id, PREGNANCY, 'period')) return { standing: 'excluded', detail: 'Pregnancy', on: null }; if (has(d, id, PALLIATIVE, 'period')) return { standing: 'excluded', detail: 'Palliative care', on: null };
      const last = of(d.vitals, id).filter((v) => v.bmi && within(v.day, d.from, d.to) && !['member', 'family'].includes(v.source)).at(-1);
      if (!last) return { standing: 'gap', detail: 'No measured BMI', on: visits.at(-1)!.day }; if (last.bmi >= 18.5 && last.bmi < 25) return { standing: 'met', detail: `BMI ${last.bmi}`, on: last.day };
      return entry(d, id, 'bmi_screening', 'follow_up') ? { standing: 'met', detail: `BMI ${last.bmi} with a follow-up plan`, on: last.day } : { standing: 'gap', detail: `BMI ${last.bmi}, no follow-up plan`, on: last.day };
    }),
  },
  {
    key: 'blood_pressure_control', name: 'Blood pressure control', id: 'CMS165', version: 'v14', source: 'https://ecqi.healthit.gov/ecqm/ec/2026/cms0165v14', higher: true, unit: 'members',
    about: 'Members with high blood pressure whose latest reading is under 140/90.', denominator: 'Members 18 to 85 at the end of the period with a visit in it and essential hypertension that began before the period or in its first six months.', numerator: 'The latest reading in the period is under 140 and under 90. On a day with several readings the lowest of each counts. No reading counts as not controlled.',
    exclusions: 'End-stage kidney disease, dialysis or kidney transplant; pregnancy; hospice or palliative care; frailty with advanced illness; long-term nursing home.', limits: 'Hypertension is ICD-10 I10. Frailty and nursing home residence aren’t derived from the chart; record them as exclusions.',
    closes: [{ kind: 'exclusion', label: 'Record exclusion', reasons: [...HOSPICE, ...FRAIL, 'Age 81 or older with frailty', 'Pregnancy', 'Kidney transplant or dialysis'] }],
    lines: (d) => { const end = `${d.from.slice(0, 4)}-12-31`; const half = `${d.from.slice(0, 4)}-06-30`; return perMember(d, 'blood_pressure_control', (dob) => ageOn(dob, end) >= 18 && ageOn(dob, end) <= 85, (v) => v, (id, visits) => {
      if (!of(d.diagnoses, id).some((x) => HYPERTENSION.test(x.code) && (!x.start || x.start <= half) && (!x.stop || x.stop >= d.from))) return null;
      if (has(d, id, RENAL, 'ever')) return { standing: 'excluded', detail: 'Kidney transplant or dialysis', on: null }; if (has(d, id, PREGNANCY, 'period')) return { standing: 'excluded', detail: 'Pregnancy', on: null }; if (has(d, id, PALLIATIVE, 'period')) return { standing: 'excluded', detail: 'Palliative care', on: null };
      const all = of(d.vitals, id).filter((v) => v.systolic && v.diastolic && within(v.day, d.from, d.to)); const last = all.at(-1); if (!last) return { standing: 'gap', detail: 'No reading', on: visits.at(-1)!.day };
      const same = all.filter((v) => v.day === last.day); const s = Math.min(...same.map((v) => v.systolic)); const t = Math.min(...same.map((v) => v.diastolic)); return { standing: s < 140 && t < 90 ? 'met' : 'gap', detail: `${s}/${t}`, on: last.day };
    }); },
  },
  {
    key: 'diabetes_control', name: 'Diabetes: A1c above 9% or not tested', id: 'CMS122', version: 'v14', source: 'https://ecqi.healthit.gov/ecqm/ec/2026/cms0122v14', higher: false, unit: 'members',
    about: 'Members with diabetes whose latest A1c is above 9%, or who had none. A lower rate is better.', denominator: 'Members 18 to 75 at the end of the period with diabetes and a visit in it.', numerator: 'The latest A1c in the period is above 9.0%, or there is none. With several results on one day the lowest counts.',
    exclusions: 'Hospice or palliative care; frailty with advanced illness; long-term nursing home.', limits: 'Diabetes is ICD-10 E10, E11 or E13. A glucose management indicator is not recorded in the chart. Frailty and nursing home residence: record them as an exclusion.',
    closes: [{ kind: 'exclusion', label: 'Record exclusion', reasons: [...HOSPICE, ...FRAIL] }],
    lines: (d) => { const end = `${d.from.slice(0, 4)}-12-31`; return perMember(d, 'diabetes_control', (dob) => ageOn(dob, end) >= 18 && ageOn(dob, end) <= 75, (v) => v, (id, visits) => {
      if (!has(d, id, DIABETES, 'period')) return null; if (has(d, id, PALLIATIVE, 'period')) return { standing: 'excluded', detail: 'Palliative care', on: null };
      const results = [...of(d.labs, id).map((l) => ({ day: l.day as string, value: Number.parseFloat(String(l.value)) })), ...of(d.vitals, id).filter((v) => v.a1c).map((v) => ({ day: v.day as string, value: v.a1c as number }))].filter((r) => within(r.day, d.from, d.to) && Number.isFinite(r.value)).sort((x, y) => x.day.localeCompare(y.day));
      const last = results.at(-1); if (!last) return { standing: 'gap', detail: 'No A1c', on: visits.at(-1)!.day }; const low = Math.min(...results.filter((r) => r.day === last.day).map((r) => r.value)); return { standing: low > 9 ? 'gap' : 'met', detail: `A1c ${low}%`, on: last.day };
    }); },
  },
  {
    key: 'tobacco_screening', name: 'Tobacco screening and help to quit', id: 'CMS138', version: 'v14', source: 'https://ecqi.healthit.gov/ecqm/ec/2026/cms0138v14', higher: true, unit: 'members', parts: [{ key: 'screened', label: 'Screened' }, { key: 'helped', label: 'Tobacco users helped to quit' }],
    about: 'Members 12 and older asked about tobacco, and helped to quit when they use it.', denominator: 'Members 12 or older with two visits in the period.', numerator: 'Asked about tobacco or vaping in the period and, for a user, counseling or medication in the period or the six months before it.',
    exclusions: 'Hospice in the period.', limits: 'Screening is a Tobacco use or Vaping entry in Social history with a date in the period. The page also admits one preventive visit, which the chart does not mark. Age is taken on the first day of the period. Written handouts do not count as help to quit.',
    closes: [{ kind: 'follow_up', label: 'Record help to quit', reasons: ['Brief counseling', 'Medication to quit', 'Counseling and medication'] }, { kind: 'exclusion', label: 'Record exclusion', reasons: ['Hospice care'] }],
    lines: (d) => perMember(d, 'tobacco_screening', (dob) => ageOn(dob, d.from) >= 12, (v) => (v.length >= 2 ? v : []), (id, visits) => {
      const asked = of(d.history, id).filter((h) => ['current', 'former', 'never'].includes(h.status) && within(h.day, d.from, d.to)); if (!asked.length) return { standing: 'gap', detail: 'Not asked', on: visits.at(-1)!.day, part: { screened: false, helped: null } };
      const user = asked.some((h) => h.status === 'current'); const day = asked.map((h) => h.day as string).sort().at(-1)!; if (!user) return { standing: 'met', detail: 'Not a user', on: day, part: { screened: true, helped: null } };
      const helped = of(d.entries, id).some((e) => e.measure === 'tobacco_screening' && e.kind === 'follow_up' && within(e.day, addDays(d.from, -182), d.to)); return { standing: helped ? 'met' : 'gap', detail: helped ? 'User, helped to quit' : 'User, no help to quit recorded', on: day, part: { screened: true, helped } };
    }),
  },
  {
    key: 'medication_list', name: 'Current medications documented', id: 'CMS68', version: 'v15', source: 'https://ecqi.healthit.gov/ecqm/ec/2026/cms0068v15', higher: true, unit: 'visits',
    about: 'Visits at which the medication list was reviewed.', denominator: 'Signed visits in the period.', numerator: 'A medication review dated the day of the visit.', exclusions: 'None. Exception: a health crisis in which delay would put the member at risk.', limits: 'Every signed visit counts; the official list of visit codes is not loaded. The page reports a known issue with this version (EKI-39).',
    closes: [{ kind: 'exception', label: 'Record exception', reasons: ['Acute health crisis'] }],
    lines: (d) => [...d.visits.values()].flat().filter((v) => d.members.has(v.member_id)).map((v) => {
      if (of(d.reviews, v.member_id).some((r) => r.day === v.day)) return { member_id: v.member_id, standing: 'met' as const, detail: 'Reviewed', on: v.day, note_id: v.id };
      const x = of(d.entries, v.member_id).find((e) => e.measure === 'medication_list' && e.kind === 'exception' && e.day === v.day); return { member_id: v.member_id, standing: x ? 'exception' as const : 'gap' as const, detail: x ? x.reason : 'No medication review that day', on: v.day, note_id: v.id };
    }),
  },
  {
    key: 'discharge_follow_up', name: 'Follow-up after a hospital stay', id: null, version: null, source: null, higher: true, unit: 'stays',
    about: 'Hospital and emergency stays followed up within your agency’s number of days.', denominator: 'Stays that ended in the period and whose follow-up is done or past due.', numerator: 'Follow-up done within the days set in Clinical settings.', exclusions: 'None.', limits: 'Your agency’s own measure, not a federal one.', closes: [],
    lines: (d) => [...d.stays.values()].flat().filter((s) => d.members.has(s.member_id)).flatMap((s): Line[] => { const due = addDays(s.day, d.stayDays); if (!s.done && due >= d.today) return []; const ok = s.done && s.done <= due; return [{ member_id: s.member_id, standing: ok ? 'met' : 'gap', detail: s.done ? `Done ${ok ? 'on time' : 'late'}` : 'Not done', on: s.day }]; }),
  },
  {
    key: 'transition_visit', name: 'Provider visit after discharge', id: null, version: null, source: null, higher: true, unit: 'stays',
    about: 'Hospital and facility stays followed by a completed provider visit in time.', denominator: 'Stays discharged in the period that a person screened as high or lower risk, once their deadline has passed or the visit is done.', numerator: 'A completed visit within 7 days of a high-risk discharge or 30 days of a lower-risk one.',
    exclusions: 'The first of two high-risk discharges within 7 days, because its visit counts from the second.', limits: 'State transitional care deadlines (Population Health Management Policy Guide, July 2026, section F). It is not a published rate. Stays no one screened are left out.', closes: [],
    lines: (d) => [...d.stays.values()].flat().filter((s) => d.members.has(s.member_id) && ['high', 'lower'].includes(s.path) && s.visit_due && !s.moved).flatMap((s): Line[] => { if (!s.visit && s.visit_due >= d.today) return []; const ok = s.visit && s.visit <= s.visit_due; return [{ member_id: s.member_id, standing: ok ? 'met' : 'gap', detail: s.visit ? `Visit ${ok ? 'on time' : 'late'}` : 'No completed visit', on: s.day }]; }),
  },
];
export const measure = (key: string) => MEASURES.find((m) => m.key === key);

export interface Rate { eligible: number; met: number; gap: number; exception: number; excluded: number; rate: number | null }
export function rateOf(m: Pick<Measure, 'higher'>, lines: Line[]): Rate {
  const n = (s: Standing) => lines.filter((l) => l.standing === s).length; const met = n('met'); const gap = n('gap'); const counted = met + gap;
  return { eligible: lines.length, met, gap, exception: n('exception'), excluded: n('excluded'), rate: counted ? Math.round(((m.higher ? met : gap) / counted) * 1000) / 10 : null };
}
