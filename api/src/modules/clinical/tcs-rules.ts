// Transitional care and pregnancy support: the state's paths, clocks and checklist as plain rules, without a database.
// Source: DHCS Population Health Management Policy Guide, July 2026, sections F.2 to F.5. The plan stays accountable; these
// clocks are for the agency whose care manager leads. A person confirms every path; missing answers never mean "lower risk".
import { addDays, daysBetween } from './rules.js';
import { stateNumber } from '../../lib/state-values.js';

export const TCS_SOURCE = 'DHCS Population Health Management Policy Guide, July 2026, section F';
/** A stay that moves the member from one care setting to another. An emergency visit alone is followed up on its own. */
export const QUALIFYING = ['hospital_admission', 'psychiatric_admission', 'snf', 'residential_treatment'];
export type Path = 'review' | 'high' | 'lower' | 'maternal_high' | 'maternal_moderate';
export type Answer = 'yes' | 'no' | 'unknown';
export interface Criterion { key: string; label: string }

export const PREGNANCY: Criterion = { key: 'pregnancy', label: 'Pregnant, or within 12 months after a pregnancy ended' };
export const CRITERIA: Criterion[] = [
  { key: 'ecm_ccm', label: 'Enrolled in or starting ECM or Complex Care Management' },
  { key: 'ltss', label: 'Needs long-term services and supports' },
  { key: 'cshcn', label: 'Child with special health care needs' },
  { key: 'spd', label: 'Senior or person with a disability who meets the plan’s high-risk policy' },
  { key: 'flagged', label: 'Flagged high risk by the plan or the facility' },
  { key: 'county_bh', label: 'County specialty mental health or Drug Medi-Cal service in the last 12 months' },
  { key: 'bh_need', label: 'Specialty mental health need or substance use disorder identified by the plan or facility' },
  { key: 'snf', label: 'Moving to or from a skilled nursing facility' },
];
export const MATERNAL_CRITERIA: Criterion[] = [
  { key: 'admission', label: 'Hospital admission unrelated to delivery, during pregnancy or in the 12 months after' },
  { key: 'plan_tier', label: 'High general or birthing risk tier from the plan' },
  { key: 'comorbidity', label: 'Obstetric comorbidity index above 6, reviewed by a clinician' },
  { key: 'county_bh', label: 'County specialty mental health or Drug Medi-Cal eligibility or service in the last 24 months' },
  { key: 'bh_claims', label: 'Known or suspected significant behavioral health or substance use need' },
  { key: 'ecm_cs', label: 'Potential ECM or Community Supports need shown by the plan' },
  { key: 'cs_auth', label: 'Current Community Supports authorization' },
  { key: 'general', label: 'Any general high-risk reason, such as ECM, Complex Care Management or long-term services' },
  { key: 'referred', label: 'Referred as high intensity by a facility or clinician' },
];

export interface Verdict { path: Path; reasons: string[]; open: string[]; conflicts: string[] }
const judge = (list: Criterion[], answers: Record<string, unknown>, record: Record<string, string>, high: Path, low: Path): Verdict => {
  const yes = list.filter((c) => answers[c.key] === 'yes'); const open = list.filter((c) => !['yes', 'no'].includes(String(answers[c.key] ?? '')));
  // The record says yes and the person says no: somebody has to look again.
  const conflicts = list.filter((c) => record[c.key] && answers[c.key] === 'no').map((c) => record[c.key]!);
  const path = yes.length ? high : open.length || conflicts.length ? 'review' : low;
  return { path, reasons: yes.map((c) => c.label), open: open.map((c) => c.label), conflicts };
};
/** The path of one stay. `record` holds what the member's record already shows, one sentence per criterion. */
export function screenStay(answers: Record<string, unknown>, record: Record<string, string> = {}): Verdict {
  if (answers.pregnancy === 'yes') return { path: 'review', reasons: [PREGNANCY.label], open: [], conflicts: [] };
  const v = judge(CRITERIA, answers, record, 'high', 'lower');
  if (answers.pregnancy !== 'no') return { ...v, path: v.path === 'high' ? 'high' : 'review', open: [PREGNANCY.label, ...v.open] };
  if (record.pregnancy) return { ...v, path: v.path === 'high' ? 'high' : 'review', conflicts: [record.pregnancy, ...v.conflicts] };
  return v;
}
export const screenPregnancy = (answers: Record<string, unknown>, record: Record<string, string> = {}): Verdict => judge(MATERNAL_CRITERIA, answers, record, 'maternal_high', 'maternal_moderate');

export type ClockState = 'waiting' | 'due' | 'late' | 'met' | 'met_late' | 'moved';
export interface Clock { key: 'contact' | 'visit' | 'checkpoint' | 'support'; label: string; from: string | null; days: number; due: string | null; done: string | null; state: ClockState; required: boolean; note: string | null }
const clock = (key: Clock['key'], label: string, from: string | null, days: number, done: string | null, today: string, required = true, note: string | null = null): Clock => {
  const due = from ? addDays(from, days) : null;
  const state: ClockState = done ? (due && done > due ? 'met_late' : 'met') : !due ? 'waiting' : today > due ? 'late' : 'due';
  return { key, label, from, days, due, done, state, required, note };
};
export interface StayFacts { path: Path; discharge: string | null; contactOn: string | null; visitOn: string | null; closedOn: string | null; movedTo?: string | null; agencyContactDays: number; today: string }
/** The clocks of a stay. Until a person confirms the path the high-risk clocks run, so nothing is lost while it is reviewed. */
export function stayClocks(f: StayFacts): Clock[] {
  const lower = f.path === 'lower';
  const contact = lower
    ? clock('contact', 'Contact with the member', f.discharge, f.agencyContactDays, f.contactOn, f.today, false, 'Agency goal')
    : clock('contact', 'Live contact with the member', f.discharge, stateNumber('tcs_contact_days', f.discharge), f.contactOn, f.today);
  const visit = clock('visit', lower ? 'Completed ambulatory visit' : 'Completed provider follow-up visit', f.discharge, stateNumber(lower ? 'tcs_lower_visit_days' : 'tcs_visit_days', f.discharge), f.visitOn, f.today);
  const list = [contact, ...(lower ? [clock('checkpoint', 'Visit checkpoint', f.discharge, stateNumber('tcs_checkpoint_days', f.discharge), f.visitOn, f.today, false, 'Encouraged, not required')] : []),
    f.movedTo && !f.visitOn ? { ...visit, state: 'moved' as const, note: `Counts from the later discharge, ${f.movedTo}` } : visit];
  const support = clock('support', 'Earliest end of support', f.discharge, stateNumber('tcs_support_days', f.discharge), null, f.today);
  return [...list, { ...support, done: f.closedOn, state: !support.due ? 'waiting' : f.closedOn ? 'met' : 'due' }];
}
/** A second high-risk discharge within 7 days: the provider visit counts from the last one. */
export const movesVisit = (first: string, second: string): boolean => second >= first && daysBetween(first, second) <= stateNumber('tcs_repeat_days', second);

export interface PregnancyFacts { path: Path; identifiedOn: string; dueDate: string | null; endedOn: string | null; contactOn: string | null; closedOn: string | null; laterDischarge: string | null; today: string }
export interface PregnancyClock { key: 'start' | 'contact' | 'support' | 'plan'; label: string; due: string | null; done: string | null; state: ClockState; required: boolean; note: string | null }
/** The third trimester starts at 28 weeks: 84 days before the estimated due date (40 weeks). */
export const thirdTrimester = (dueDate: string): string => addDays(dueDate, -stateNumber('preg_trimester_days', dueDate));
export function pregnancyClocks(f: PregnancyFacts & { startedOn: string | null }): PregnancyClock[] {
  const moderate = f.path === 'maternal_moderate';
  const startDue = moderate && f.dueDate ? [thirdTrimester(f.dueDate), f.identifiedOn].sort().at(-1)! : moderate && !f.endedOn ? null : f.identifiedOn;
  const as = (due: string | null, done: string | null): ClockState => (done ? (due && done > due ? 'met_late' : 'met') : !due ? 'waiting' : f.today > due ? 'late' : 'due');
  const contactDue = f.endedOn ? addDays(f.endedOn, stateNumber(moderate ? 'preg_moderate_contact_days' : 'preg_contact_days', f.endedOn)) : null;
  // The longest support period wins: 60 days after the pregnancy ended, and 30 days after a later unrelated discharge.
  const floors = [f.endedOn ? addDays(f.endedOn, stateNumber('preg_support_days', f.endedOn)) : null, !moderate && f.laterDischarge ? addDays(f.laterDischarge, stateNumber('preg_later_discharge_days', f.laterDischarge)) : null].filter((d): d is string => Boolean(d)).sort();
  const support = f.endedOn ? floors.at(-1) ?? null : null;
  return [
    { key: 'start', label: 'Support started', due: startDue, done: f.startedOn, state: as(startDue, f.startedOn), required: true, note: moderate && !f.dueDate && !f.endedOn ? 'Enter the estimated due date' : null },
    { key: 'contact', label: 'Live contact after the pregnancy ended', due: contactDue, done: f.contactOn, state: as(contactDue, f.contactOn), required: true, note: null },
    { key: 'support', label: 'Earliest end of support', due: support, done: f.closedOn, state: !support ? 'waiting' : f.closedOn ? 'met' : 'due', required: true, note: null },
  ];
}
/** The pregnancy pathway covers the 12 months after the pregnancy ended. */
export const withinYear = (endedOn: string, on: string): boolean => { const end = `${Number(endedOn.slice(0, 4)) + 1}${endedOn.slice(4)}`; return on >= endedOn && on <= end; };

export interface Support { key: string; label: string; group?: 'member' | 'private' | 'infant'; stays?: 'snf' }
export const STAY_SUPPORTS: Support[] = [
  { key: 'pcp', label: 'Primary care follow-up' }, { key: 'specialist', label: 'Specialist follow-up' }, { key: 'medicines', label: 'Medicines picked up and affordable' }, { key: 'transport', label: 'Transportation' },
  { key: 'home_health', label: 'Home health' }, { key: 'equipment', label: 'Medical equipment' }, { key: 'bh', label: 'Behavioral health care continues' }, { key: 'food', label: 'Food' }, { key: 'housing', label: 'A safe place to stay' },
  { key: 'caregiver', label: 'Caregiver support' }, { key: 'community_supports', label: 'Community Supports' }, { key: 'arrival', label: 'Safe arrival at the next facility', stays: 'snf' }, { key: 'pcp_info', label: 'Facility has the primary care contact', stays: 'snf' },
];
/** The 24 topics of the state's birthing support checklist. `infant` ones wait until a person confirms they apply. */
export const BIRTH_SUPPORTS: Support[] = [
  { key: 'visits', label: 'Prenatal and postpartum visits' }, { key: 'mood', label: 'Mood and substance use screening' }, { key: 'violence', label: 'Intimate partner violence screening', group: 'private' }, { key: 'planning', label: 'Reproductive planning', group: 'private' },
  { key: 'infant_visits', label: 'Infant visits through two months', group: 'infant' }, { key: 'specialty', label: 'Specialty follow-up' }, { key: 'primary_care', label: 'Primary care' }, { key: 'wic', label: 'WIC for the member' }, { key: 'calfresh', label: 'CalFresh' },
  { key: 'lactation', label: 'Lactation support', group: 'private' }, { key: 'transport', label: 'Transportation' }, { key: 'doula', label: 'Doula services' }, { key: 'scheduling', label: 'Scheduling help' }, { key: 'breast_pump', label: 'Breast pump', group: 'private' },
  { key: 'ecm', label: 'Enhanced Care Management' }, { key: 'community_supports', label: 'Community Supports' }, { key: 'chw', label: 'Community health worker services' }, { key: 'family_leave', label: 'Paid family leave' }, { key: 'home_visiting', label: 'Home visiting', group: 'private' },
  { key: 'parenting', label: 'Parenting support', group: 'private' }, { key: 'infant_coverage', label: 'Infant health coverage', group: 'infant' }, { key: 'infant_wic', label: 'Infant WIC and formula', group: 'infant' }, { key: 'bh', label: 'Behavioral health' }, { key: 'dyadic', label: 'Dyadic services', group: 'private' },
];
export type SupportStatus = 'needed' | 'offered' | 'arranged' | 'received' | 'declined' | 'unavailable' | 'alternative' | 'not_needed';
export interface SupportLine { key: string; status: SupportStatus; detail: string | null; on: string; by: string; referral_id?: string | null }
/** Settled means that nobody has to do anything more about it. */
export const settled = (s?: Pick<SupportLine, 'status'> | null): boolean => Boolean(s && ['received', 'declined', 'unavailable', 'alternative', 'not_needed'].includes(s.status));

/** What counts as reaching the member. An attempt, a voicemail, a text or a booking never does. */
export const LIVE = ['member', 'representative'];
export const LIVE_METHODS = ['in_person', 'phone', 'video'];
export interface ContactRow { purpose: string; outcome: string; method: string | null; on: string; provider_role?: string | null }
export const firstLiveContact = (rows: ContactRow[], since: string | null): string | null =>
  rows.filter((r) => r.purpose === 'member' && LIVE.includes(r.outcome) && LIVE_METHODS.includes(String(r.method)) && (!since || r.on >= since)).map((r) => r.on).sort()[0] ?? null;
/** For the lower-risk visit the state names a prescribing physician or a qualified advanced practice provider. */
export const firstVisit = (rows: ContactRow[], since: string | null, lower: boolean): string | null =>
  rows.filter((r) => r.purpose === 'visit' && r.outcome === 'completed' && (!since || r.on >= since) && (!lower || ['physician', 'advanced_practice'].includes(String(r.provider_role)))).map((r) => r.on).sort()[0] ?? null;
