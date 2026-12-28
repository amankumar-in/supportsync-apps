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
  /** Other starting values, for a program or for one health plan that published its own. The first that fits holds. */
  starts?: Array<{ programs: string[]; plan?: string; value: string | null; source: string | null }>;
  min?: number; max?: number;
  /** Also asked of a program type that was added by setup and that this catalog does not know. It starts empty there (PROG-249). */
  general?: boolean;
}
const DHCS_REFERRAL = 'DHCS ECM Policy Guide'; const FAQ = 'CenCal Health ECM FAQ (P-CS-ECMFAQ-0125 E), page 7';
const CS_OUTREACH = 'Research on Community Supports outreach: three calls are one method'; const YES = 'yes_no' as const;
const CMS = 'CMS booklet on chronic care management, MLN909188';

export const RULES: RuleEntry[] = [
  // Only a loaded set can be chosen (intake/criteria.ts). The September 2026 Policy Guide set joins the choices once its wording is loaded and checked (MEMB-122).
  { key: 'criteria_set', label: 'Population of Focus criteria', type: 'choice', choices: [{ value: 'aug_2024', label: 'Referral Standards, August 2024' }], programs: ['ecm'], group: 'Eligibility', start: 'aug_2024', startLabel: 'LAW', startSource: 'DHCS ECM Referral Standards, August 2024' },
  { key: 'outreach_attempts', general: true, label: 'Outreach attempts before unable to reach', type: 'number', unit: 'attempts', programs: ['ecm', 'cs', 'ccm'], group: 'Outreach', start: '4', startLabel: 'TV', startSource: 'Suggested value, no source yet', startFor: ['ecm'], starts: [{ programs: ['ecm'], plan: 'P06', value: '3', source: FAQ }, { programs: ['cs'], value: '3', source: CS_OUTREACH }], min: 1, max: 20 },
  { key: 'outreach_attempts_hard', label: 'Attempts for hard-to-reach members', type: 'number', unit: 'attempts', programs: ['ecm'], group: 'Outreach', start: '4', startLabel: 'TV', startSource: FAQ, min: 1, max: 20 },
  { key: 'outreach_in_person', general: true, label: 'Outreach attempts in person', type: 'number', unit: 'attempts', programs: ['ecm', 'cs', 'ccm'], group: 'Outreach', start: '1', startLabel: 'TV', startSource: FAQ, startFor: ['ecm'], min: 0, max: 20 },
  { key: 'outreach_methods', general: true, label: 'Different contact methods', type: 'number', unit: 'methods', programs: ['ecm', 'cs', 'ccm'], group: 'Outreach', start: '2', startLabel: 'TV', startSource: 'Suggested value, no source yet', startFor: ['ecm'], starts: [{ programs: ['ecm'], plan: 'P06', value: null, source: null }, { programs: ['cs'], value: '3', source: CS_OUTREACH }], min: 1, max: 8 },
  { key: 'outreach_spacing_days', general: true, label: 'Days between attempts', type: 'number', unit: 'days', programs: ['ecm', 'cs', 'ccm'], group: 'Outreach', start: null, startLabel: 'TV', startSource: null, min: 1, max: 60 },
  { key: 'outreach_days', general: true, label: 'Outreach period', type: 'number', unit: 'days', programs: ['ecm', 'cs', 'ccm'], group: 'Outreach', start: '42', startLabel: 'TV', startSource: 'Suggested value, no source yet', startFor: ['ecm'], min: 1, max: 365 },
  { key: 'monthly_contacts', label: 'Monthly contact target', type: 'number', unit: 'contacts', programs: ['ecm'], group: 'Services', start: '3', startLabel: 'SS', startSource: 'Agency indicator. Not a billing rule.', min: 1, max: 31 },
  { key: 'esign_accepted', general: true, label: 'Plan accepts electronic staff signatures', type: YES, programs: ['ecm', 'cs', 'ccm', 'chw', 'doula', 'asthma'], group: 'Forms', start: null, startLabel: 'TV', startSource: null },
  { key: 'form_language', general: true, label: 'Form language', type: 'choice', choices: [{ value: 'english', label: 'English edition only' }, { value: 'either', label: 'Any edition' }], programs: ['ecm', 'cs', 'ccm'], group: 'Forms', start: null, startLabel: 'TV', startSource: null },
  { key: 'mh_screening_designated', label: 'Plan designates agency staff for the DHCS mental health screening tool', type: YES, programs: ['ecm', 'bh'], group: 'Assessment', start: null, startLabel: 'TV', startSource: null },
  { key: 'reassess_months', general: true, label: 'Reassessment', type: 'number', unit: 'months', programs: ['ecm', 'ccm'], group: 'Assessment', start: null, startLabel: 'TV', startSource: null, min: 1, max: 24 },
  { key: 'plan_update_lead_days', label: 'Updated care plan due before the authorization ends', type: 'number', unit: 'business days', programs: ['ecm', 'reentry'], group: 'Services', start: null, startLabel: 'TV', startSource: null, starts: [{ programs: ['ecm', 'reentry'], plan: 'P06', value: '15', source: 'Agency practice for CenCal Health. Check it with the plan.' }], min: 1, max: 60 },
  { key: 'adult_forms_lead_days', label: 'Reminder before the 21st birthday', type: 'number', unit: 'days', programs: ['ecm', 'ccm', 'bh'], group: 'Assessment', start: '60', startLabel: 'SS', startSource: 'Agency reminder', min: 7, max: 365 },
  { key: 'provider_change_days', label: 'Provider change expected within', type: 'number', unit: 'days', programs: ['ecm'], group: 'Closing', start: '30', startLabel: 'LAW', startSource: DHCS_REFERRAL, min: 1, max: 180 },
  { key: 'closing_notice_days', label: 'Notice before discontinuation', type: 'number', unit: 'days', programs: ['cs'], group: 'Closing', start: '14', startLabel: 'PLAN', startSource: 'CenCal Health Community Supports discontinuation form: at least 14 days, to the extent possible', min: 1, max: 90 },
  { key: 'pregnancy_notice_days', label: 'Notify the plan about a pregnancy within', type: 'number', unit: 'days', programs: ['tcs', 'ecm', 'doula'], group: 'Services', start: null, startLabel: 'TV', startSource: null, min: 1, max: 60 },
  // What the state allows of the preventive benefits (NFR-227): a change by the state is entered here with its date and source, without a release.
  { key: 'chw_day_units', label: 'Community health worker units a day', type: 'number', unit: 'units', programs: ['chw'], group: 'Services', start: '4', startLabel: 'LAW', startSource: 'Medi-Cal provider manual and APL 24-006, APL 23-024', min: 1 },
  { key: 'chw_group_size', label: 'Largest group for one session', type: 'number', unit: 'people', programs: ['chw'], group: 'Services', start: '8', startLabel: 'LAW', startSource: 'Medi-Cal provider manual and APL 24-006, APL 23-024', min: 1 },
  { key: 'chw_plan_from_unit', label: 'Unit from which a written plan of care is needed', type: 'number', unit: 'units', programs: ['chw'], group: 'Services', start: '13', startLabel: 'LAW', startSource: 'Medi-Cal provider manual and APL 24-006, APL 23-024', min: 1 },
  { key: 'doula_visits', label: 'Prenatal and postpartum doula visits', type: 'number', unit: 'visits', programs: ['doula'], group: 'Services', start: '8', startLabel: 'LAW', startSource: 'Medi-Cal provider manual and APL 24-006, APL 23-024', min: 1 },
  { key: 'doula_more_visits', label: 'More postpartum visits with a recommendation', type: 'number', unit: 'visits', programs: ['doula'], group: 'Services', start: '9', startLabel: 'LAW', startSource: 'Medi-Cal provider manual and APL 24-006, APL 23-024', min: 1 },
  { key: 'asthma_day_units', label: 'Asthma education units a day', type: 'number', unit: 'units', programs: ['asthma'], group: 'Services', start: '4', startLabel: 'LAW', startSource: 'Medi-Cal provider manual and APL 24-006, APL 23-024', min: 1 },
  { key: 'asthma_assessments', label: 'Home assessments in 12 months', type: 'number', unit: 'assessments', programs: ['asthma'], group: 'Services', start: '2', startLabel: 'LAW', startSource: 'Medi-Cal provider manual and APL 24-006, APL 23-024', min: 1 },
  { key: 'asthma_lifetime', label: 'Home remediation in a lifetime', type: 'number', unit: 'dollars', programs: ['asthma'], group: 'Services', start: '7500', startLabel: 'LAW', startSource: 'Medi-Cal provider manual and APL 24-006, APL 23-024', min: 1 },
  { key: 'chw_warn_units', label: 'Warning before the yearly CHW limit', type: 'number', unit: 'units', programs: ['chw'], group: 'Services', start: '10', startLabel: 'SS', startSource: 'Agency reminder', min: 1, max: 12 },
  { key: 'chw_continuation', label: 'Step to continue after the limit', type: 'choice', choices: [{ value: 'attest', label: 'Attest in the plan’s portal' }, { value: 'request', label: 'Request with a plan of care' }, { value: 'none', label: 'No step with the plan' }], programs: ['chw'], group: 'Services', start: 'request', startLabel: 'TV', startSource: 'Suggested value, not confirmed by CenCal Health' },
  { key: 'chw_base_frequency', label: 'Monthly base code may be billed', type: 'choice', choices: [{ value: 'month', label: 'Once a month' }, { value: 'day', label: 'Once a day' }], programs: ['chw'], group: 'Billing', start: null, startLabel: 'TV', startSource: null },
  { key: 'reentry_handoff_days', label: 'Warm handoff before release', type: 'number', unit: 'days', programs: ['reentry', 'prerelease', 'ecm'], group: 'Release', start: '14', startLabel: 'TV', startSource: 'DHCS justice-involved reentry guide', min: 1, max: 90 },
  { key: 'reentry_first_meeting_days', label: 'First meeting after release', type: 'number', unit: 'days', programs: ['reentry', 'ecm'], group: 'Release', start: '2', startLabel: 'TV', startSource: 'DHCS justice-involved reentry guide', min: 0, max: 30 },
  { key: 'reentry_second_meeting_days', label: 'Second meeting after release', type: 'number', unit: 'days', programs: ['reentry', 'ecm'], group: 'Release', start: '7', startLabel: 'TV', startSource: 'DHCS justice-involved reentry guide', min: 1, max: 60 },
  { key: 'reentry_notice_recovery_days', label: 'First meeting after a late release notice', type: 'number', unit: 'days', programs: ['reentry', 'ecm'], group: 'Release', start: null, startLabel: 'TV', startSource: null, min: 1, max: 30 },
  { key: 'reentry_billing', label: 'Reentry billing bundles and modifiers checked against the state manual', type: YES, programs: ['reentry', 'prerelease'], group: 'Billing', start: null, startLabel: 'TV', startSource: null },
  { key: 'reentry_bundle_limit', label: 'Reentry bundles for one release', type: 'number', unit: 'bundles', programs: ['reentry', 'prerelease'], group: 'Billing', start: null, startLabel: 'TV', startSource: null, min: 1, max: 12 },
  { key: 'reentry_modifier', label: 'Modifier on a reentry bundle', type: 'choice', choices: [{ value: 'none', label: 'None' }, ...['U1', 'U2', 'U3', 'U4', 'U5', 'U6', 'U7', 'U8', 'U9', 'UA', 'UB', 'UC', 'UD'].map((m) => ({ value: m, label: m }))], programs: ['reentry', 'prerelease'], group: 'Billing', start: null, startLabel: 'TV', startSource: null },
  { key: 'county_contact_days', label: 'First contact after a county referral', type: 'number', unit: 'days', programs: ['capts'], group: 'Referral', start: null, startLabel: 'TV', startSource: null, min: 1, max: 90 },
  { key: 'county_booking_days', label: 'Booking after a county referral', type: 'number', unit: 'days', programs: ['capts'], group: 'Referral', start: null, startLabel: 'TV', startSource: null, min: 1, max: 90 },
  { key: 'annual_review_months', label: 'Agency’s own reminder to reassess', type: 'number', unit: 'months', programs: ['ccm'], group: 'Assessment', start: '12', startLabel: 'SS', startSource: 'Agency policy. The state sets no timeframe.', min: 1, max: 24 },
  { key: 'no_show_units', label: 'A no-show uses', type: 'choice', choices: [{ value: '0', label: 'No unit' }, { value: '1', label: 'One unit' }], programs: ['capts'], group: 'Billing', start: null, startLabel: 'TV', startSource: null },
  { key: 'late_cancel_units', label: 'A late cancellation uses', type: 'choice', choices: [{ value: '0', label: 'No unit' }, { value: '1', label: 'One unit' }], programs: ['capts'], group: 'Billing', start: null, startLabel: 'TV', startSource: null },
  { key: 'county_report_days', label: 'Progress report after the month ends', type: 'number', unit: 'days', programs: ['capts'], group: 'Reports', start: null, startLabel: 'TV', startSource: null, min: 1, max: 60 },
  { key: 'county_invoice_days', label: 'Invoice after the month ends', type: 'number', unit: 'days', programs: ['capts'], group: 'Reports', start: null, startLabel: 'TV', startSource: null, min: 1, max: 90 },
  { key: 'visit_location', label: 'Location recorded at the start and end of a home or community visit', type: YES, programs: ['ecm', 'cs', 'chw', 'doula', 'asthma', 'tcs', 'maternal', 'medicare', 'ccm', 'reentry', 'prerelease', 'street', 'bh', 'other'], group: 'Services', start: null, startLabel: 'TV', startSource: null },
  { key: 'medicare_minutes', label: 'Minutes in a month before billing', type: 'number', unit: 'minutes', programs: ['medicare'], group: 'Billing', start: '20', startLabel: 'LAW', startSource: `${CMS}. Codes with their own time differ.`, min: 1, max: 240 },
  { key: 'medicare_visit_months', label: 'Initiating visit no older than', type: 'number', unit: 'months', programs: ['medicare'], group: 'Services', start: '12', startLabel: 'LAW', startSource: CMS, min: 1, max: 24 },
  { key: 'medicare_reassess_months', label: 'Care plan review', type: 'number', unit: 'months', programs: ['medicare'], group: 'Assessment', start: null, startLabel: 'TV', startSource: null, min: 1, max: 24 },
  { key: 'group_size', label: 'Group counseling size per facilitator', type: 'number', unit: 'people', programs: ['capts', 'bh'], group: 'Services', start: '6', startLabel: 'TV', startSource: 'Suggested value, no source yet', min: 1, max: 40 },
];
const BY_KEY = new Map(RULES.map((r) => [r.key, r]));
/** A rule of ECM is a rule of every program that is ECM. */
const names = (types: string[], type: string | null | undefined) => Boolean(type) && (types.includes(type!) || (isEcmType(type) && types.includes('ecm')));
const KNOWN = ['ecm', 'cs', 'chw', 'doula', 'asthma', 'tcs', 'maternal', 'medicare', 'ccm', 'reentry', 'prerelease', 'street', 'bh', 'capts', 'foster', 'grant'];
const belongs = (r: RuleEntry, type: string | null | undefined) => names(r.programs, type) || Boolean(r.general && type && !KNOWN.includes(type));
/** The value a program starts with. */
export const startOf = (e: RuleEntry, programType: string | null | undefined, plan?: string | null) => { const own = e.starts?.find((s) => names(s.programs, programType) && (!s.plan || s.plan === plan)); return own ? { value: own.value, label: 'TV' as RuleLabel, source: own.source } : (e.start !== null && e.startFor && !names(e.startFor, programType) ? { value: null, label: 'TV' as RuleLabel, source: null } : { value: e.start, label: e.startLabel, source: e.startSource }); };
export const ruleEntry = (key: string): RuleEntry | undefined => BY_KEY.get(key);
export const rulesForType = (type: string | null | undefined): RuleEntry[] => RULES.filter((r) => belongs(r, type));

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
