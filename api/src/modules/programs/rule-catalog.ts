// The numbers and choices that differ from one health plan to the next, kept once per program and plan and never typed into the code that uses them.
// Each entry says what it is, the value the product starts with and where that value was published. A starting value is a reminder until the agency
// records the plan's own document (PROG-011, PROG-055, PROG-242, PROG-253). Sources: docs/requirements/13-workflows-by-program-and-plan.md and the
// research it cites. A value nobody published starts empty and says so.
import { isEcmType } from '../casework/program-rules.js';

export type RuleType = 'number' | 'yes_no' | 'choice' | 'text';
export type RuleLabel = 'LAW' | 'PLAN' | 'SS' | 'TV';
export interface RuleEntry {
  key: string; label: string; type: RuleType; unit?: string; choices?: Array<{ value: string; label: string }>;
  /** Program types the rule belongs to. */
  programs: string[]; group: string;
  start: string | null; startLabel: RuleLabel; startSource: string | null;
  /** The starting value was published for these programs only. Another program starts empty: a rule never moves from one program to another. */
  startFor?: string[];
  min?: number; max?: number;
}
const DHCS_REFERRAL = 'DHCS ECM Policy Guide'; const FAQ = 'CenCal Health ECM FAQ (P-CS-ECMFAQ-0125 E), page 7';
const YES = 'yes_no' as const;

export const RULES: RuleEntry[] = [
  // Only a loaded set can be chosen (intake/criteria.ts). The September 2026 Policy Guide set joins the choices once its wording is loaded and checked (MEMB-122).
  { key: 'criteria_set', label: 'Population of Focus criteria', type: 'choice', choices: [{ value: 'aug_2024', label: 'Referral Standards, August 2024' }], programs: ['ecm'], group: 'Eligibility', start: 'aug_2024', startLabel: 'LAW', startSource: 'DHCS ECM Referral Standards, August 2024. The September 2026 Policy Guide criteria are not loaded' },
  { key: 'outreach_attempts', label: 'Outreach attempts before unable to reach', type: 'number', unit: 'attempts', programs: ['ecm', 'cs', 'ccm'], group: 'Outreach', start: '3', startLabel: 'TV', startSource: FAQ, startFor: ['ecm'], min: 1, max: 20 },
  { key: 'outreach_attempts_hard', label: 'Attempts for hard-to-reach members', type: 'number', unit: 'attempts', programs: ['ecm'], group: 'Outreach', start: '4', startLabel: 'TV', startSource: FAQ, min: 1, max: 20 },
  { key: 'outreach_in_person', label: 'Of these, in person', type: 'number', unit: 'attempts', programs: ['ecm', 'cs', 'ccm'], group: 'Outreach', start: '1', startLabel: 'TV', startSource: FAQ, startFor: ['ecm'], min: 0, max: 20 },
  { key: 'outreach_methods', label: 'Different contact methods', type: 'number', unit: 'methods', programs: ['ecm', 'cs', 'ccm'], group: 'Outreach', start: null, startLabel: 'TV', startSource: null, min: 1, max: 8 },
  { key: 'outreach_spacing_days', label: 'Days between attempts', type: 'number', unit: 'days', programs: ['ecm', 'cs', 'ccm'], group: 'Outreach', start: null, startLabel: 'TV', startSource: null, min: 1, max: 60 },
  { key: 'outreach_days', label: 'Outreach period', type: 'number', unit: 'days', programs: ['ecm', 'cs', 'ccm'], group: 'Outreach', start: '42', startLabel: 'TV', startSource: 'Research default of six weeks', startFor: ['ecm'], min: 1, max: 365 },
  { key: 'monthly_contacts', label: 'Contacts a month to watch for', type: 'number', unit: 'contacts', programs: ['ecm'], group: 'Services', start: '3', startLabel: 'SS', startSource: 'Agency indicator. Not a billing rule.', min: 1, max: 31 },
  { key: 'esign_accepted', label: 'Plan accepts electronic staff signatures', type: YES, programs: ['ecm', 'cs', 'ccm', 'chw', 'doula', 'asthma'], group: 'Forms', start: null, startLabel: 'TV', startSource: null },
  { key: 'form_language', label: 'Form language', type: 'choice', choices: [{ value: 'english', label: 'English edition only' }, { value: 'either', label: 'Any edition' }], programs: ['ecm', 'cs', 'ccm'], group: 'Forms', start: null, startLabel: 'TV', startSource: null },
  { key: 'mh_screening_designated', label: 'Plan designates agency staff for the DHCS mental health screening tool', type: YES, programs: ['ecm', 'bh'], group: 'Assessment', start: null, startLabel: 'TV', startSource: null },
  { key: 'reassess_months', label: 'Reassessment', type: 'number', unit: 'months', programs: ['ecm', 'ccm'], group: 'Assessment', start: null, startLabel: 'TV', startSource: null, min: 1, max: 24 },
  { key: 'adult_forms_lead_days', label: 'Reminder before the 21st birthday', type: 'number', unit: 'days', programs: ['ecm', 'ccm', 'bh'], group: 'Assessment', start: '60', startLabel: 'SS', startSource: 'Agency reminder', min: 7, max: 365 },
  { key: 'provider_change_days', label: 'Provider change expected within', type: 'number', unit: 'days', programs: ['ecm'], group: 'Closing', start: '30', startLabel: 'LAW', startSource: DHCS_REFERRAL, min: 1, max: 180 },
  { key: 'closing_notice_days', label: 'Notice before discontinuation', type: 'number', unit: 'days', programs: ['cs'], group: 'Closing', start: '14', startLabel: 'PLAN', startSource: 'CenCal Health Community Supports discontinuation form: at least 14 days, to the extent possible', min: 1, max: 90 },
  { key: 'pregnancy_notice_days', label: 'Tell the plan about a pregnancy within', type: 'number', unit: 'days', programs: ['tcs', 'ecm', 'doula'], group: 'Services', start: null, startLabel: 'TV', startSource: null, min: 1, max: 60 },
  { key: 'chw_warn_units', label: 'Warning before the yearly CHW limit', type: 'number', unit: 'units', programs: ['chw'], group: 'Services', start: '10', startLabel: 'SS', startSource: 'Agency reminder', min: 1, max: 12 },
  { key: 'chw_continuation', label: 'Step to continue after the limit', type: 'choice', choices: [{ value: 'attest', label: 'Attest in the plan’s portal' }, { value: 'request', label: 'Request with a plan of care' }, { value: 'none', label: 'No step with the plan' }], programs: ['chw'], group: 'Services', start: 'request', startLabel: 'TV', startSource: 'Research on CenCal Health' },
  { key: 'chw_base_frequency', label: 'Monthly base code may be billed', type: 'choice', choices: [{ value: 'month', label: 'Once a month' }, { value: 'day', label: 'Once a day' }], programs: ['chw'], group: 'Billing', start: null, startLabel: 'TV', startSource: null },
  { key: 'reentry_handoff_days', label: 'Warm handoff before release', type: 'number', unit: 'days', programs: ['reentry', 'prerelease', 'ecm'], group: 'Release', start: '14', startLabel: 'TV', startSource: 'DHCS justice-involved reentry guide', min: 1, max: 90 },
  { key: 'reentry_first_meeting_days', label: 'First meeting after release', type: 'number', unit: 'days', programs: ['reentry', 'ecm'], group: 'Release', start: '2', startLabel: 'TV', startSource: 'DHCS justice-involved reentry guide', min: 0, max: 30 },
  { key: 'reentry_second_meeting_days', label: 'Second meeting after release', type: 'number', unit: 'days', programs: ['reentry', 'ecm'], group: 'Release', start: '7', startLabel: 'TV', startSource: 'DHCS justice-involved reentry guide', min: 1, max: 60 },
  { key: 'reentry_notice_recovery_days', label: 'First meeting after a late release notice', type: 'number', unit: 'days', programs: ['reentry', 'ecm'], group: 'Release', start: null, startLabel: 'TV', startSource: null, min: 1, max: 30 },
  { key: 'reentry_billing', label: 'Reentry billing bundles and modifiers checked against the state manual', type: YES, programs: ['reentry', 'prerelease'], group: 'Billing', start: null, startLabel: 'TV', startSource: null },
  { key: 'county_contact_days', label: 'First contact after a county referral', type: 'number', unit: 'days', programs: ['capts'], group: 'Referral', start: null, startLabel: 'TV', startSource: null, min: 1, max: 90 },
  { key: 'county_booking_days', label: 'Booking after a county referral', type: 'number', unit: 'days', programs: ['capts'], group: 'Referral', start: null, startLabel: 'TV', startSource: null, min: 1, max: 90 },
  { key: 'no_show_units', label: 'A no-show uses', type: 'choice', choices: [{ value: '0', label: 'No unit' }, { value: '1', label: 'One unit' }], programs: ['capts'], group: 'Billing', start: null, startLabel: 'TV', startSource: null },
  { key: 'late_cancel_units', label: 'A late cancellation uses', type: 'choice', choices: [{ value: '0', label: 'No unit' }, { value: '1', label: 'One unit' }], programs: ['capts'], group: 'Billing', start: null, startLabel: 'TV', startSource: null },
  { key: 'county_report_days', label: 'Progress report after the month ends', type: 'number', unit: 'days', programs: ['capts'], group: 'Reports', start: null, startLabel: 'TV', startSource: null, min: 1, max: 60 },
  { key: 'county_invoice_days', label: 'Invoice after the month ends', type: 'number', unit: 'days', programs: ['capts'], group: 'Reports', start: null, startLabel: 'TV', startSource: null, min: 1, max: 90 },
  { key: 'group_size', label: 'Group counseling size per facilitator', type: 'number', unit: 'people', programs: ['capts', 'bh'], group: 'Services', start: '6', startLabel: 'TV', startSource: 'Research default', min: 1, max: 40 },
];
const BY_KEY = new Map(RULES.map((r) => [r.key, r]));
/** A rule of ECM is a rule of every program that is ECM. */
const names = (types: string[], type: string | null | undefined) => Boolean(type) && (types.includes(type!) || (isEcmType(type) && types.includes('ecm')));
/** The value a program starts with. */
export const startOf = (e: RuleEntry, programType: string | null | undefined) => (e.start !== null && e.startFor && !names(e.startFor, programType) ? { value: null, label: 'TV' as RuleLabel, source: null } : { value: e.start, label: e.startLabel, source: e.startSource });
export const ruleEntry = (key: string): RuleEntry | undefined => BY_KEY.get(key);
export const rulesForType = (type: string | null | undefined): RuleEntry[] => RULES.filter((r) => names(r.programs, type));

/** The value as people read it. */
export function ruleText(entry: RuleEntry, value: string | null): string {
  if (value === null || value === '') return 'Not known';
  if (entry.type === 'yes_no') return value === 'yes' ? 'Yes' : 'No';
  if (entry.type === 'choice') return entry.choices?.find((c) => c.value === value)?.label ?? value;
  return entry.unit ? `${value} ${value === '1' ? entry.unit.replace(/s$/, '').replace(/people$/, 'person') : entry.unit}` : value;
}
/** Why a typed value is refused, or null. */
export function ruleProblem(entry: RuleEntry, value: string): string | null {
  if (entry.type === 'number') { const n = Number(value); if (!Number.isInteger(n)) return 'Enter a whole number.'; if (entry.min !== undefined && n < entry.min) return `The lowest value is ${entry.min}.`; if (entry.max !== undefined && n > entry.max) return `The highest value is ${entry.max}.`; }
  if (entry.type === 'yes_no' && !['yes', 'no'].includes(value)) return 'Select yes or no.';
  if (entry.type === 'choice' && !entry.choices?.some((c) => c.value === value)) return 'Select one of the values.';
  return null;
}
