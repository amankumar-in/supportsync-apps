// Compliance clocks and checks, as pure functions so they can be tested exactly.
// "Law" periods are legal limits: an agency may work to a shorter period, never a longer one. Periods the research
// marks unconfirmed have no built-in value, or carry "Not confirmed" on screen until the agency confirms them.
import { addBusinessDays, addCalendarDays, addMonths, isBusinessDay, type BusinessCalendar } from '../workflow/calendar.js';

export interface ComplianceSettings {
  privacy_officer_id: string | null; backup_officer_id: string | null;
  /** Grievance clocks in calendar days. None is built in: the health plan contract decides. */
  ack_days: number | null; resolution_days: number | null; expedited_hours: number | null;
  /** Records requests. Health and Safety Code 123110: 5 working days to inspect, 15 days for copies; 45 CFR 164.524: 30 days. */
  inspect_business_days: number; copies_days: number;
  /** 45 CFR 164.528(c): 60 days. The shorter working period is a proposal until the agency confirms it. */
  accounting_business_days: number; accounting_leaves_out_tpo: boolean;
  /** 45 CFR 164.526(b): 60 days. */
  amendment_days: number;
  /** 45 CFR 164.404: 60 calendar days from discovery. */
  breach_days: number;
  triage_hours_critical: number; triage_hours_other: number; review_business_days: number;
  /** Copy fees. Without a rate and a cap no fee can be charged. */
  fee_per_page: number | null; fee_cap: number | null; fee_source: string | null;
  plan_escalation_text: string | null;
  safety_review_days: number;
  /** Settings the agency has confirmed with counsel or its contract. */
  confirmed: string[];
}

export const LAW = { inspect_business_days: 5, copies_days: 15, records_outer_days: 30, accounting_days: 60, amendment_days: 60, breach_days: 60, large_breach: 500 } as const;

export const DEFAULTS: ComplianceSettings = {
  privacy_officer_id: null, backup_officer_id: null, ack_days: null, resolution_days: null, expedited_hours: null,
  inspect_business_days: LAW.inspect_business_days, copies_days: LAW.copies_days, accounting_business_days: 10, accounting_leaves_out_tpo: false, amendment_days: LAW.amendment_days, breach_days: LAW.breach_days,
  triage_hours_critical: 1, triage_hours_other: 4, review_business_days: 10, fee_per_page: null, fee_cap: null, fee_source: null, plan_escalation_text: null, safety_review_days: 90, confirmed: [],
};
/** Built-in working values the research calls unconfirmed. They are shown with that label until someone confirms them. */
export const UNCONFIRMED = ['accounting_business_days', 'triage_hours_critical', 'triage_hours_other', 'review_business_days', 'safety_review_days'] as const;

const LIMITS: Array<[keyof ComplianceSettings, number, string]> = [
  ['inspect_business_days', LAW.inspect_business_days, 'Inspection within 5 working days'], ['copies_days', LAW.copies_days, 'Copies within 15 days'],
  ['amendment_days', LAW.amendment_days, 'Amendment decision within 60 days'], ['breach_days', LAW.breach_days, 'Breach notices within 60 days'], ['accounting_business_days', 40, 'Accounting of disclosures within 60 days'],
];
/** A legal limit can be shortened, not lengthened. Returns what is wrong, or null. */
export function settingsProblem(s: ComplianceSettings): string | null {
  for (const [key, max, law] of LIMITS) { const v = Number(s[key]); if (!(v >= 1) || v > max) return `${law} is a legal limit. Enter a number from 1 to ${max}.`; }
  if (s.fee_per_page !== null && s.fee_cap === null) return 'Enter the fee cap before a fee per page.';
  return null;
}

export interface Clock { due: string; outer: string | null; basis: string }
const earlier = (a: string, b: string) => (a < b ? a : b);

/** When a records request is due. The day it was received is day zero. */
export function recordsClock(kind: string, received: string, s: ComplianceSettings, calendar: BusinessCalendar): Clock {
  if (kind === 'inspect') return { due: addBusinessDays(received, s.inspect_business_days, calendar), outer: addCalendarDays(received, LAW.records_outer_days), basis: `${s.inspect_business_days} working days, Health and Safety Code 123110(a)` };
  if (kind === 'accounting') { const outer = addCalendarDays(received, LAW.accounting_days); return { due: earlier(addBusinessDays(received, s.accounting_business_days, calendar), outer), outer, basis: `${s.accounting_business_days} business days; legal limit 60 days, 45 CFR 164.528(c)` }; }
  if (kind === 'amendment') return { due: addCalendarDays(received, s.amendment_days), outer: addCalendarDays(received, LAW.amendment_days), basis: `${s.amendment_days} days, 45 CFR 164.526(b)` };
  return { due: addCalendarDays(received, s.copies_days), outer: addCalendarDays(received, LAW.records_outer_days), basis: `${s.copies_days} days, Health and Safety Code 123110(b)` };
}

export function grievanceClock(received: string, priority: string, s: ComplianceSettings): { ack: string | null; resolution: string | null } {
  const ack = s.ack_days ? addCalendarDays(received, s.ack_days) : null;
  if (priority === 'expedited') return { ack: s.expedited_hours ? received : ack, resolution: s.expedited_hours ? addCalendarDays(received, Math.ceil(s.expedited_hours / 24)) : null };
  return { ack, resolution: s.resolution_days ? addCalendarDays(received, s.resolution_days) : null };
}

/** The member notice deadline. A law enforcement delay moves it only while the delay lasts past the deadline. */
export function breachDue(discovered: string | null, s: ComplianceSettings, delayUntil: string | null): string | null {
  if (!discovered) return null;
  const due = addCalendarDays(discovered, s.breach_days);
  return delayUntil && delayUntil > due ? delayUntil : due;
}

/** Hours counted only inside the working day (8 am to 5 pm on business days). `at` is local: day and minutes after midnight. */
export function addWorkingHours(day: string, minutes: number, hours: number, calendar: BusinessCalendar): { day: string; minutes: number } {
  const open = 8 * 60; const close = 17 * 60;
  let left = Math.round(hours * 60); let d = day; let m = minutes;
  for (let guard = 0; guard < 400; guard++) {
    if (isBusinessDay(d, calendar) && m < close) {
      const start = Math.max(m, open); const room = close - start;
      if (left <= room) return { day: d, minutes: start + left };
      left -= room;
    }
    d = addCalendarDays(d, 1); m = 0;
  }
  return { day: d, minutes: open };
}

/** The next date of a recurring duty, counted from the date it was due so a late completion does not move the cycle. */
export function nextDuty(due: string, frequency: string, done: string): string | null {
  const months = { monthly: 1, quarterly: 3, semiannual: 6, yearly: 12, two_years: 24, three_years: 36 }[frequency];
  if (!months) return null;
  let n = months; while (addMonths(due, n) <= done) n += months;
  return addMonths(due, n);
}

const PATTERNS: Array<[RegExp, string]> = [
  [/\b\d{3}-\d{2}-\d{4}\b/, 'Social Security number'], [/\b\d{8}[A-Za-z]\b/, 'Medi-Cal number'], [/\b[1-9][A-Za-z][A-Za-z0-9]\d-?[A-Za-z][A-Za-z0-9]\d-?[A-Za-z]{2}\d{2}\b/, 'Medicare number'],
  [/\b(?:dob|date of birth|born)\b[^\n]{0,20}\d/i, 'date of birth'], [/\(?\b\d{3}\)?[ .-]\d{3}[ .-]\d{4}\b/, 'phone number'], [/\b[^\s@]+@[^\s@]+\.[a-z]{2,}\b/i, 'email address'],
];
/** Finds member identifiers typed into a register that must not hold them. */
export function protectedInfoIn(value: string): string | null { return PATTERNS.find(([re]) => re.test(value))?.[1] ?? null; }
