// Compliance clocks and checks, as pure functions so they can be tested exactly.
// "Law" periods are legal limits: an agency may work to a shorter period, never a longer one. Periods the research
// marks unconfirmed have no built-in value, or carry "Not confirmed" on screen until the agency confirms them.
import { usDay } from '../../lib/words.js';
import { addBusinessDays, addCalendarDays, addMonths, isBusinessDay, type BusinessCalendar } from '../workflow/calendar.js';

export interface ComplianceSettings {
  privacy_officer_id: string | null; backup_officer_id: string | null;
  /** Whom to reach in an incident, besides the two above. */
  incident_contacts: Array<{ role: string; name: string; phone: string; email?: string | null }>;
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
  /** How often the privacy officer reviews who has access. */
  access_review_months: number;
  /** Signals to the Privacy Officer: how many times a person's usual number, and at least how many restricted records in a day; and how many records exported in a day. */
  signal_times: number; signal_opens: number; signal_rows: number; signal_matches: number;
  /** Notice from a vendor to the agency: the agreement decides. 45 CFR 164.410(b) allows 60 days at most. */
  vendor_notice_business_days: number;
  /** Whether the agency is a clinic, health facility, home health agency or hospice licensed under Health and Safety Code 1204, 1250, 1725 or 1745. */
  licensed_facility: boolean;
  /** Civil Code 1798.82(b): whoever maintains data it does not own tells the owner at once. Whether it applies to the agency is for counsel. */
  tells_data_owner: boolean;
  /** Whether the agency has decided that the information-blocking rules (45 CFR part 171) apply to it. Off until it says so. */
  info_blocking_applies: boolean;
  /** Ways of sending that the agency has agreed on as secure. Member information leaves in a notice only by one of these. */
  secure_methods: string[];
  /** The agency runs a substance use treatment program under 42 CFR Part 2 (modules/security/part2-mode.ts). */
  part2_mode: boolean;
  /** The notice of 42 CFR 2.32 in the words that counsel gave, and who gave them. Empty: the short statement of the regulation itself. */
  part2_notice: string | null; part2_notice_by: string | null;
  /** What staff do when the system is down (downtime.ts). Empty: the starting text is shown as not confirmed. */
  downtime_steps: string | null;
  /** Settings the agency has confirmed with counsel or its contract. */
  confirmed: string[];
}

export const LAW = { inspect_business_days: 5, copies_days: 15, records_outer_days: 30, accounting_days: 60, amendment_days: 60, breach_days: 60, large_breach: 500, page_fee: 0.25 } as const;

export const DEFAULTS: ComplianceSettings = {
  part2_mode: false, part2_notice: null, part2_notice_by: null, downtime_steps: null,
  privacy_officer_id: null, backup_officer_id: null, incident_contacts: [], ack_days: null, resolution_days: null, expedited_hours: null,
  inspect_business_days: LAW.inspect_business_days, copies_days: LAW.copies_days, accounting_business_days: 10, accounting_leaves_out_tpo: true, amendment_days: LAW.amendment_days, breach_days: LAW.breach_days,
  triage_hours_critical: 1, triage_hours_other: 4, review_business_days: 10, fee_per_page: null, fee_cap: null, fee_source: null, plan_escalation_text: null, safety_review_days: 90, access_review_months: 3, signal_times: 3, signal_opens: 20, signal_rows: 500, signal_matches: 3, vendor_notice_business_days: 5, licensed_facility: false, info_blocking_applies: false, tells_data_owner: true, secure_methods: ['plan_portal', 'secure_email', 'in_person'], confirmed: [],
};
/** Built-in working values the research calls unconfirmed. They are shown with that label until someone confirms them. */
export const UNCONFIRMED = ['accounting_business_days', 'triage_hours_critical', 'triage_hours_other', 'review_business_days', 'safety_review_days', 'access_review_months', 'signal_times', 'signal_opens', 'signal_rows', 'signal_matches', 'vendor_notice_business_days', 'tells_data_owner'] as const;

const LIMITS: Array<[keyof ComplianceSettings, number, string]> = [
  ['inspect_business_days', LAW.inspect_business_days, 'Inspection within 5 working days (Health and Safety Code 123110(a))'], ['copies_days', LAW.copies_days, 'Copies within 15 days (Health and Safety Code 123110(b))'],
  ['amendment_days', LAW.amendment_days, 'Amendment decision within 60 days (45 CFR 164.526(b)(2))'], ['breach_days', LAW.breach_days, 'Breach notices within 60 days (45 CFR 164.404(b))'], ['accounting_business_days', 40, 'Accounting of disclosures within 60 days (45 CFR 164.528(c)(1))'],
  ['vendor_notice_business_days', 40, 'Notice from a vendor within 60 days (45 CFR 164.410(b))'],
];
/** A legal limit can be shortened, not lengthened. Returns what is wrong, or null. */
export function settingsProblem(s: ComplianceSettings): string | null {
  for (const [key, max, law] of LIMITS) { const v = Number(s[key]); if (!(v >= 1) || v > max) return `${law} is a legal limit. Enter a number from 1 to ${max}.`; }
  if (!(s.access_review_months >= 1 && s.access_review_months <= 12)) return 'Access review: enter 1 to 12 months.';
  if (s.fee_per_page !== null && s.fee_per_page > LAW.page_fee) return `A copy fee cannot be above $${LAW.page_fee.toFixed(2)} a page (Health and Safety Code 123110(j)(2)).`;
  if (s.fee_per_page !== null && s.fee_cap === null) return 'Enter the fee cap before a fee per page.';
  if (s.part2_notice?.trim() && !s.part2_notice_by?.trim()) return 'Name the attorney who supplied the notice for Part 2 records.';
  return null;
}

export interface Clock { due: string | null; outer: string | null; basis: string }
const earlier = (a: string, b: string) => (a < b ? a : b);

/** When a records request is due. The day it was received is day zero. */
export function recordsClock(kind: string, received: string, s: ComplianceSettings, calendar: BusinessCalendar): Clock {
  if (kind === 'limit') return { due: null, outer: null, basis: 'The law sets no deadline for this answer, 45 CFR 164.522(a)' };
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

// ---------- Breach notices ----------
// Sources, read on 2026-12-23: 45 CFR 164.400 to 164.414 (ecfr.gov), California Civil Code 1798.82 as in force from 2026-01-01, and
// Health and Safety Code 1280.15. Each clock names its source. Whether a law applies is a person's answer, never worked out here.
export const BREACH_LAW = { california_days: 30, facility_business_days: 15, attorney_general_days: 15, oral_delay_days: 30, facility_written_delay_days: 60, large_state: 500 } as const;

export type Source = 'law' | 'plan' | 'contract' | 'policy';
export interface BreachClock { key: string; label: string; due: string | null; /** A moment, for a clock in hours. */ at?: string | null; basis: string; source: Source; confirmed: boolean; paused_until?: string | null }
export interface Delay { until: string | null; written: boolean; stated_on: string | null }

/** 45 CFR 164.412: a written statement delays for the time it names. An oral one delays 30 days at most, unless a written one follows. */
export function delayProblem(d: { written: boolean; stated_on: string; until: string }): string | null {
  if (d.until <= d.stated_on) return 'Delay until must be after the date of the request.';
  const max = addCalendarDays(d.stated_on, BREACH_LAW.oral_delay_days);
  return !d.written && d.until > max ? `An oral request can delay the notice for up to 30 days, until ${usDay(max)}. A longer delay needs a written statement (45 CFR 164.412(b)).` : null;
}
/** A law enforcement delay moves a deadline only while it lasts past that deadline. */
const delayed = (due: string, d: Delay | null): string => (d?.until && d.until > due ? d.until : due);

export interface BreachFacts {
  /** The day anyone at the agency first knew. */ discovered: string | null; delay: Delay | null;
  /** Unencrypted computer data about California residents. */ california: string | null;
  vendor: boolean; /** The day the vendor first knew, when it told the agency. */ vendor_discovered: string | null; owner: boolean;
}
/** Every legal clock for telling the members, and the clocks between a vendor, the agency and the owner of the data. */
export function breachClocks(f: BreachFacts, s: ComplianceSettings, calendar: BusinessCalendar, today: string): BreachClock[] {
  if (!f.discovered) return [];
  const paused = f.delay?.until && today <= f.delay.until ? f.delay.until : null; const out: BreachClock[] = [];
  out.push({ key: 'federal', label: 'Member notices, federal limit', due: delayed(addCalendarDays(f.discovered, s.breach_days), f.delay), basis: `${s.breach_days} days from discovery, 45 CFR 164.404(b)`, source: 'law', confirmed: true, paused_until: paused });
  // Until a person has answered, the shorter limit is shown and marked, so that nobody finds out about it too late.
  if (f.california !== 'no') out.push({ key: 'california', label: 'Member notices, California limit', due: delayed(addCalendarDays(f.discovered, BREACH_LAW.california_days), f.delay), basis: `${BREACH_LAW.california_days} calendar days from discovery, Civil Code 1798.82(a)(2)`, source: 'law', confirmed: f.california === 'yes', paused_until: paused });
  if (s.licensed_facility) {
    // This law has its own limits for a delay: 60 days when written, 30 when spoken, and the notice follows within 15 business days after it ends.
    const cap = f.delay?.until && f.delay.stated_on ? earlier(f.delay.until, addCalendarDays(f.delay.stated_on, f.delay.written ? BREACH_LAW.facility_written_delay_days : BREACH_LAW.oral_delay_days)) : null;
    const from = addBusinessDays(f.discovered, BREACH_LAW.facility_business_days, calendar);
    out.push({ key: 'facility', label: 'State health department and member notices, licensed facility', due: cap && cap >= f.discovered ? addBusinessDays(cap, BREACH_LAW.facility_business_days, calendar) : from, basis: `${BREACH_LAW.facility_business_days} business days from detection, Health and Safety Code 1280.15`, source: 'law', confirmed: true, paused_until: cap && today <= cap ? cap : null });
  }
  if (f.vendor) out.push({ key: 'vendor', label: 'Vendor’s notice to the agency', due: addBusinessDays(f.vendor_discovered ?? f.discovered, s.vendor_notice_business_days, calendar), basis: `${s.vendor_notice_business_days} business days, vendor agreement; legal limit 60 days, 45 CFR 164.410(b)`, source: 'contract', confirmed: s.confirmed.includes('vendor_notice_business_days') });
  if (f.owner && s.tells_data_owner) out.push({ key: 'owner', label: 'Notice to the owner of the data', due: f.discovered, basis: 'Immediately after discovery, Civil Code 1798.82(b)', source: 'law', confirmed: s.confirmed.includes('tells_data_owner') });
  return out;
}
const MEMBER_CLOCKS = ['federal', 'california', 'facility'];
/** The date the members must be told by: the earliest of the laws that apply. */
export const memberNoticeDue = (clocks: BreachClock[]): string | null => clocks.filter((c) => MEMBER_CLOCKS.includes(c.key) && c.due).map((c) => c.due!).sort()[0] ?? null;

export interface OutsideLine {
  key: string; to: string; name: string | null; due: string | null; /** The exact time, for a plan that counts hours. */ at?: string | null; basis: string; required: boolean; source?: Source; confirmed?: boolean;
  /** How this recipient wants to be told. */ contact?: Array<{ label: string; value: string; href?: string }>;
  sent_on?: string | null; sent_at?: string | null; method?: string | null; reference?: string | null; document_id?: string | null; by_name?: string | null;
}
const leap = (y: number) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

/** The outside notices a breach needs, from how many people it affects. Pure, so that each threshold is tested. */
export function breachLines(f: { affected: number; discovered: string; notice_due: string | null; first_sent: string | null; california: boolean; licensed: string | null; substitutes: number }): OutsideLine[] {
  const large = f.affected >= LAW.large_breach; const next = Number(f.discovered.slice(0, 4)) + 1; const law = { required: true, source: 'law' as const, confirmed: true, name: null };
  const out: OutsideLine[] = [{ ...law, key: 'hhs', to: 'hhs', due: large ? f.notice_due : `${next}-${leap(next) ? '02-29' : '03-01'}`, basis: large ? '500 or more people: with the member notices, 45 CFR 164.408(b)' : 'Under 500 people: 60 days after the end of the year, 45 CFR 164.408(c)' }];
  if (f.affected > BREACH_LAW.large_state) out.push({ ...law, key: 'media', to: 'media', due: f.notice_due, basis: 'More than 500 residents of one state, 45 CFR 164.406' });
  if (f.california && f.affected > BREACH_LAW.large_state) out.push({ ...law, key: 'ag', to: 'ag', due: f.first_sent ? addCalendarDays(f.first_sent, BREACH_LAW.attorney_general_days) : f.notice_due ? addCalendarDays(f.notice_due, BREACH_LAW.attorney_general_days) : null, basis: 'More than 500 California residents: a sample of the notice within 15 days after the members are told, Civil Code 1798.82(f)' });
  if (f.licensed) out.push({ ...law, key: 'state', to: 'state', name: 'State department of public health', due: f.licensed, basis: '15 business days from detection, Health and Safety Code 1280.15(b)' });
  if (f.substitutes >= 10) out.push({ ...law, key: 'website', to: 'other', name: 'Notice on the agency’s website for 90 days, or in major media, with a toll-free number', due: f.notice_due, basis: '10 or more members could not be reached at an address on file, 45 CFR 164.404(d)(2)(ii)' });
  return out;
}

/** What a notice to a member must say (45 CFR 164.404(c)), under the headings of Civil Code 1798.82(d)(1), which serve both laws. */
export const NOTICE_PARTS = ['What happened', 'What information was involved', 'What we are doing', 'What you can do', 'For more information'] as const;
/** What a letter still lacks before it can be filed as sent. */
export function noticeProblem(letter: string): string | null {
  const open = [...new Set(letter.match(/\[[A-Z][^\]]+\]/g) ?? [])]; if (open.length) return `Still to write in the letter: ${open.map((x) => x.slice(1, -1).replace(/\.$/, '')).join('; ')}.`;
  const parts = letter.split(/^##\s*/m).slice(1).map((x) => { const at = x.indexOf('\n'); return { title: (at < 0 ? x : x.slice(0, at)).trim().toLowerCase().replace(/\?$/, ''), text: at < 0 ? '' : x.slice(at).trim() }; });
  const missing = NOTICE_PARTS.filter((p) => !parts.some((x) => x.title === p.toLowerCase() && x.text));
  return missing.length ? `The notice must say: ${missing.join(', ')} (45 CFR 164.404(c)).` : null;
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
export const everyMonths = (frequency: string): number | null => ({ monthly: 1, quarterly: 3, semiannual: 6, yearly: 12, two_years: 24, three_years: 36 } as Record<string, number>)[frequency] ?? null;
export function nextDuty(due: string, frequency: string, done: string): string | null {
  const months = everyMonths(frequency);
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
/** A member's own number or birth date, which has no place in a letter that can be opened by somebody else. */
export function identifierIn(value: string): string | null { return PATTERNS.slice(0, 4).find(([re]) => re.test(value))?.[1] ?? null; }
