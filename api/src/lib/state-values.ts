// The numbers, dates and billing codes that the state or federal government sets (NFR-227). The values written here are the first edition, so the
// product behaves as published from the first day. A later edition is entered in the console with the day it takes effect and its document, and is
// used only after a second Operator approved it (platform-console/state-rules.ts). Nobody at an agency can change one. Logic stays in code.
import { dayIn, DEFAULT_ZONE } from './agency-date.js';
import { now } from './clock.js';

type Value = number | string[];
interface Definition { group: string; label: string; value: Value; source: string }
const TCS = 'DHCS Population Health Management Policy Guide, July 2026, section F'; const BENEFITS = 'Medi-Cal provider manual and APL 24-006, APL 23-024'; const TEXTS = '47 CFR 64.1200(a)(9)(iv)';
const def = (group: string, source: string) => (label: string, value: Value): Definition => ({ group, label, value, source });
const foster = def('Foster care', 'Welfare and Institutions Code 11403, extended foster care');
const stay = def('Transitional care', TCS); const birth = def('Pregnancy support', TCS); const benefit = def('Benefit billing', BENEFITS); const text = def('Texts without a written agreement', TEXTS);

export const STATE_RULES = {
  foster_age_limit: foster('Age at which foster care ends at the latest', 21),
  tcs_contact_days: stay('Days after discharge to reach a high-risk member', 7), tcs_visit_days: stay('Days after discharge for the provider visit, high risk', 7), tcs_lower_visit_days: stay('Days after discharge for the visit, lower risk', 30),
  tcs_checkpoint_days: stay('Days after discharge for the visit checkpoint', 14), tcs_support_days: stay('Days of support after discharge', 30), tcs_repeat_days: stay('Days within which a second discharge moves the visit', 7), tcs_notice_hours: stay('Hours to tell the care manager after the plan knows', 24),
  preg_trimester_days: birth('Days before the due date when the third trimester starts', 84), preg_contact_days: birth('Days after a pregnancy ended to reach a high-risk member', 7), preg_moderate_contact_days: birth('Days after a pregnancy ended to reach a moderate-risk member', 21),
  preg_support_days: birth('Days of support after a pregnancy ended', 60), preg_later_discharge_days: birth('Days of support after a later discharge', 30),
  chw_session_minutes: benefit('Shortest individual community health worker session, minutes', 16), doula_first_minutes: benefit('Shortest initial doula visit, minutes', 90), doula_long_minutes: benefit('Shortest extended postpartum visit, minutes', 180),
  doula_long_dates: benefit('Dates with extended postpartum visits for one pregnancy', 2), doula_long_units: benefit('Most units of one extended postpartum visit', 12), asthma_occasions: benefit('Asthma education days in 12 months', 2),
  codes_education: benefit('Codes of education and navigation sessions', ['98960', '98961', '98962']), codes_chw_monthly: benefit('Monthly care codes', ['G0019', 'G0022', 'G0023', 'G0024']),
  codes_doula_initial: benefit('Code of the initial doula visit', ['Z1032']), codes_doula_regular: benefit('Codes of regular doula visits', ['Z1034', 'Z1038']), codes_doula_long: benefit('Code of the extended postpartum visit', ['T1032']),
  codes_birth: benefit('Codes of support at a birth', ['59409', '59612', '59620']), codes_miscarriage: benefit('Code of support after a miscarriage', ['T1033']), codes_abortion: benefit('Code of support at an abortion', ['59840']),
  codes_home_assessment: benefit('Code of the asthma home assessment', ['T1028']), codes_remediation: benefit('Code of home remediation', ['S5165']),
  text_day_limit: text('Texts a day', 1), text_week_limit: text('Texts a week', 3), text_length: text('A text must be shorter than, in characters', 160),
} satisfies Record<string, Definition>;
export type StateRule = keyof typeof STATE_RULES;

export interface Edition { key: string; from: string; value: Value }
let approved: Edition[] = [];
/** What the console approved, newest last. Loaded at start and kept current by the console module. */
export function setEditions(list: Edition[]): void { approved = [...list].sort((a, b) => a.from.localeCompare(b.from)); }
/** The value in force on a day; without one, today. */
export function stateValue(key: StateRule, on?: string | null): Value { const day = on ?? dayIn(DEFAULT_ZONE, now()); return approved.filter((e) => e.key === key && e.from <= day).at(-1)?.value ?? STATE_RULES[key].value; }
export const stateNumber = (key: StateRule, on?: string | null): number => stateValue(key, on) as number;
export const stateCodes = (key: StateRule, on?: string | null): string[] => stateValue(key, on) as string[];
