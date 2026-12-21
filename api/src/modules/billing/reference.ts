// Reference data for billing: what payer codes mean in plain words, what to do about a denial,
// and the DHCS code table for Enhanced Care Management and Community Supports.
import { CARC } from './data/carc.js';
import { CLAIM_STATUS_CATEGORY } from './data/claim-status-category.js';
import { CLAIM_STATUS } from './data/claim-status.js';
import { CLP_STATUS } from './data/clp-status.js';
import { PLB_REASON } from './data/plb-reason.js';
import { PLACE_OF_SERVICE } from './data/pos.js';
import { RARC } from './data/rarc.js';
import type { Adjustment } from './edi837.js';

export { CARC, RARC, CLAIM_STATUS, CLAIM_STATUS_CATEGORY, CLP_STATUS, PLB_REASON, PLACE_OF_SERVICE };

export const groupCodes: Record<string, string> = {
  CO: 'Contractual obligation: the provider absorbs this amount under its contract.',
  PR: 'Patient responsibility: the payer says the member owes this amount.',
  OA: 'Other adjustment.',
  PI: 'Payer-initiated reduction: the payer believes it is not responsible; the provider may dispute it.',
  CR: 'Correction or reversal of an earlier decision.',
};

export const carcText = (code: string) => CARC[code] ?? `Reason code ${code} (not in the loaded list)`;
export const rarcText = (code: string) => RARC[code] ?? `Remark code ${code} (not in the loaded list)`;
export const describeAdjustment = (a: Adjustment) => `${a.group}-${a.reason}: ${carcText(a.reason)}`;

/** Values of the "Root cause" dropdown list. */
export type RootCause = 'eligibility' | 'authorization' | 'coding' | 'duplicate' | 'timely_filing' | 'missing_information' | 'provider_enrollment' | 'coordination_of_benefits' | 'medical_necessity' | 'payer_error' | 'other';

const causeCodes: Record<Exclude<RootCause, 'payer_error' | 'other'>, string[]> = {
  eligibility: ['26', '27', '31', '32', '33', '34', '140', '177', '200', '204', '258', 'A1'],
  authorization: ['15', '39', '197', '198', '284', '288', '296', '302'],
  coding: ['4', '5', '6', '7', '8', '9', '10', '11', '12', '49', '59', '97', '107', '146', '167', '181', '182', '189', '199', '231', '234', '236', 'B15', 'P12'],
  duplicate: ['18'],
  timely_filing: ['29'],
  missing_information: ['16', '129', '148', '163', '164', '226', '227', '250', '251', '252', 'A8'],
  provider_enrollment: ['8', '38', '170', '171', '172', '183', '184', '185', '208', '242', '243', 'B7'],
  coordination_of_benefits: ['19', '20', '21', '22', '23', '24', '109', '136', '201'],
  medical_necessity: ['50', '54', '55', '56', '58', '150', '151', '152', '153', '154', '186'],
};

const nextSteps: Record<RootCause, string> = {
  eligibility: 'Check the member’s coverage for the date of service. If they were covered, record the eligibility check and dispute; if another plan covered them, bill that plan.',
  authorization: 'Find the authorization that covers this date and code. Add its number and send a replacement claim, or ask the plan for a retroactive authorization.',
  coding: 'Compare the code, modifiers, units and diagnosis with the note and the contract’s code table. Correct the claim and send a replacement.',
  duplicate: 'Confirm whether the payer already paid this service on another claim. If it did, close this item; if the services were separate, dispute with both notes.',
  timely_filing: 'Look for proof the claim was first sent in time (the submission record and acknowledgment). Dispute with that proof, or request a write-off.',
  missing_information: 'Read the remark codes to see what the payer could not find. Add it and send a replacement claim.',
  provider_enrollment: 'Check that the billing and rendering providers are enrolled with this payer for the date of service, with the right NPI and taxonomy.',
  coordination_of_benefits: 'Another payer may be responsible first. Confirm the order of coverage, bill the primary payer, then send this payer a claim with the primary’s decision.',
  medical_necessity: 'Ask the care team for the documentation that supports the service and send it with a dispute or appeal.',
  payer_error: 'Contact the payer’s claims team with the claim number and ask for reprocessing.',
  other: 'Read the payer’s reason and remark codes, then choose the root cause and the next step.',
};

export const ROOT_CAUSES = Object.keys(nextSteps) as RootCause[];

/** The category of a denial: the agency's own mapping of reason codes first (BILL-200), then the standard grouping. */
export function rootCauseFor(adjustments: Array<Pick<Adjustment, 'reason'>>, agencyMap: Record<string, string> = {}): { cause: RootCause; suggestion: string } {
  for (const a of adjustments) {
    const mapped = agencyMap[a.reason] as RootCause | undefined;
    if (mapped && nextSteps[mapped]) return { cause: mapped, suggestion: nextSteps[mapped] };
  }
  for (const a of adjustments) {
    for (const [cause, codes] of Object.entries(causeCodes) as Array<[RootCause, string[]]>) {
      if (codes.includes(a.reason)) return { cause, suggestion: nextSteps[cause] };
    }
  }
  return { cause: 'other', suggestion: nextSteps.other };
}
export const nextStepFor = (cause: RootCause) => nextSteps[cause] ?? nextSteps.other;

// ---------- DHCS code table ----------

export interface ServiceCodeSeed {
  code: string; modifier_1: string | null; modifier_2: string | null; name: string; description: string; program_type: 'ecm' | 'cs';
  unit_basis: string; unit_rule: string; staff_classification: 'clinical' | 'non_clinical' | null; telehealth: boolean; outreach: boolean; amount_required: boolean; source_page: number;
  /** The software may propose this row from the staff member, contact method and phase. Other rows are chosen by a person. */
  auto_select: boolean;
}

export const DHCS_CODE_SOURCE = 'DHCS ECM and Community Supports HCPCS Coding Guidance, version 1.3 (January 2026)';

const unitRuleFor = (basis: string) => (basis === 'per 15 min' ? 'per_15_rule_of_8' : basis === 'per diem' ? 'per_day' : basis === 'per month' ? 'per_month' : 'encounter');

type Row = [code: string, modifiers: string, name: string, description: string, basis: string, page: number, flags?: string];
const g9008 = 'Coordinated care fee, physician coordinated care oversight services';
const g9012 = 'Other specified case management service not elsewhere classified';
const ecmRows: Row[] = [
  ['G9008', 'U1', 'ECM in person, clinical staff', g9008, 'per encounter', 4, 'clinical'],
  ['G9008', 'U1,GQ', 'ECM phone or telehealth, clinical staff', g9008, 'per encounter', 4, 'clinical telehealth'],
  ['G9008', 'U8', 'ECM outreach in person, clinical staff (one attempt, successful or not)', g9008, 'per attempt', 4, 'clinical outreach'],
  ['G9008', 'U8,GQ', 'ECM outreach by phone or electronic message, clinical staff (one attempt; no mass communications)', g9008, 'per attempt', 5, 'clinical outreach telehealth'],
  ['G9012', 'U2', 'ECM in person, non-clinical staff', g9012, 'per encounter', 6, 'non_clinical'],
  ['G9012', 'U2,GQ', 'ECM phone or telehealth, non-clinical staff', g9012, 'per encounter', 6, 'non_clinical telehealth'],
  ['G9012', 'U8', 'ECM outreach in person, non-clinical staff (one attempt, successful or not)', g9012, 'per attempt', 6, 'non_clinical outreach'],
  ['G9012', 'U8,GQ', 'ECM outreach by phone or electronic message, non-clinical staff (one attempt; no mass communications)', g9012, 'per attempt', 6, 'non_clinical outreach telehealth'],
  ['G9007', '', 'Multidisciplinary team conference, started by the ECM provider’s clinical staff', 'Coordinated care fee, scheduled team conference', 'per conference', 7, 'clinical'],
];
const csRows: Row[] = [
  ['H0043', 'U6', 'Housing Transition Navigation Services', 'Supported housing; per diem', 'per diem', 9],
  ['H2016', 'U6', 'Housing Transition Navigation Services', 'Comprehensive community support services; per diem', 'per diem', 9],
  ['H0044', 'U2', 'Housing Deposits', 'Supported housing, per month', 'per month', 9, 'amount'],
  ['T2040', 'U6', 'Housing Tenancy and Sustaining Services', 'Financial management, self-directed; per 15 minutes', 'per 15 min', 10],
  ['T2050', 'U6', 'Housing Tenancy and Sustaining Services', 'Financial management, self-directed; per diem', 'per diem', 10],
  ['T2041', 'U6', 'Housing Tenancy and Sustaining Services', 'Support brokerage, self-directed; per 15 minutes', 'per 15 min', 10],
  ['T2051', 'U6', 'Housing Tenancy and Sustaining Services', 'Support brokerage, self-directed; per diem', 'per diem', 10],
  ['T2033', 'U6', 'Recuperative Care (Medical Respite)', 'Residential care, not otherwise specified, waiver; per diem', 'per diem', 11],
  ['H0043', 'U3', 'Short-Term Post-Hospitalization Housing', 'Supported housing; per diem', 'per diem', 11],
  ['H0044', 'U3', 'Short-Term Post-Hospitalization Housing', 'Supported housing; per month', 'per month', 11],
  ['H0045', 'U6', 'Caregiver Respite', 'Respite care services, not in the home; per diem', 'per diem', 12],
  ['S5151', 'U6', 'Caregiver Respite', 'Unskilled respite care, not hospice; per diem', 'per diem', 12],
  ['S9125', 'U6', 'Caregiver Respite', 'Respite care, in the home; per diem', 'per diem', 12],
  ['T2012', 'U6', 'Day Habilitation Programs', 'Habilitation, educational; per diem', 'per diem', 12],
  ['T2014', 'U6', 'Day Habilitation Programs', 'Habilitation, prevocational; per diem', 'per diem', 12],
  ['T2018', 'U6', 'Day Habilitation Programs', 'Habilitation, supported employment; per diem', 'per diem', 12],
  ['T2020', 'U6', 'Day Habilitation Programs', 'Day habilitation; per diem', 'per diem', 12],
  ['H2014', 'U6', 'Day Habilitation Programs', 'Skills training and development; per 15 minutes', 'per 15 min', 13],
  ['H2038', 'U6', 'Day Habilitation Programs', 'Skills training and development; per diem', 'per diem', 13],
  ['H2024', 'U6', 'Day Habilitation Programs', 'Supported employment; per diem', 'per diem', 13],
  ['H2026', 'U6', 'Day Habilitation Programs', 'Ongoing support to maintain employment; per diem', 'per diem', 13],
  ['T2038', 'U4', 'Assisted Living Facility Transitions: transition services and expenses', 'Community transition; per service', 'per service', 14, 'amount'],
  ['H2022', 'U5', 'Assisted Living Facility Transitions: ongoing assisted living services', 'Community wrap-around services, assisted living services, per diem', 'per diem', 14, 'amount'],
  ['T2038', 'U5', 'Community or Home Transition Services: transition services and expenses', 'Community transition; per service', 'per service', 14, 'amount'],
  ['H0044', 'U5', 'Community or Home Transition Services: non-recurring set-up expenses', 'Supported housing; per month', 'per month', 14],
  ['S5130', 'U6', 'Personal Care and Homemaker Services', 'Homemaker services; per 15 minutes', 'per 15 min', 15],
  ['T1019', 'U6', 'Personal Care and Homemaker Services', 'Personal care services; per 15 minutes', 'per 15 min', 15],
  ['S5165', 'U6', 'Environmental Accessibility Adaptations (Home Modifications)', 'Home modifications; per service', 'per service', 15, 'amount'],
  ['S5170', 'U6', 'Medically Tailored Meals (per meal)', 'Home delivered prepared meal', 'per meal', 16],
  ['S9452', 'U5', 'Nutrition Education, individual session', 'Nutrition classes, non-physician provider; per session', 'per 15 min', 16],
  ['S9452', 'U6', 'Nutrition Education, group session', 'Nutrition classes, non-physician provider; per session', 'per 15 min', 16],
  ['S9470', 'U6', 'Nutritional Assessment', 'Nutritional counseling, diet', 'per 15 min', 16],
  ['S9977', 'U4', 'Produce Prescription, box', 'Meals; per diem, not otherwise specified', 'per week', 16],
  ['S9977', 'U5', 'Produce Prescription, retail', 'Meals; per diem, not otherwise specified', 'per week', 16],
  ['S9977', 'U6', 'Medically Tailored Groceries', 'Meals; per diem, not otherwise specified', 'per week', 17],
  ['S9977', 'U7', 'Medically Supportive Groceries', 'Meals; per diem, not otherwise specified', 'per week', 17],
  ['S9977', 'U8', 'Food Pharmacy', 'Meals; per diem, not otherwise specified', 'per session', 17],
  ['S9977', 'U9', 'Healthy Food Vouchers', 'Meals; per diem, not otherwise specified', 'per month', 17],
  ['H0014', 'U6', 'Sobering Centers', 'Alcohol and/or drug services; ambulatory detoxification', 'per encounter', 17],
  ['S5165', 'U5', 'Asthma Remediation', 'Home modifications; per service', 'per service', 18],
  ['T1016', 'U8', 'Housing outreach in person (to start Housing Transition Navigation, Housing Deposits or Housing Tenancy and Sustaining)', 'Case management, each 15 minutes', 'per 15 min', 19, 'outreach'],
  ['T1016', 'U8,GQ', 'Housing outreach by phone or electronic message (same three services)', 'Case management, each 15 minutes', 'per 15 min', 20, 'outreach telehealth'],
];

const toSeed = (program: 'ecm' | 'cs') => ([code, modifiers, name, description, basis, page, flags = '']: Row): ServiceCodeSeed => {
  const [m1 = null, m2 = null] = modifiers ? modifiers.split(',') : [];
  const f = flags.split(' ');
  return {
    code, modifier_1: m1, modifier_2: m2, name, description, program_type: program, unit_basis: basis, unit_rule: unitRuleFor(basis),
    staff_classification: f.includes('clinical') ? 'clinical' : f.includes('non_clinical') ? 'non_clinical' : null,
    telehealth: f.includes('telehealth'), outreach: f.includes('outreach'), amount_required: f.includes('amount'), source_page: page,
    auto_select: program === 'ecm' && code !== 'G9007',
  };
};

/** The 51 code and modifier combinations DHCS lists: 9 for ECM, 40 for Community Supports and 2 for housing outreach. */
export const dhcsServiceCodes: ServiceCodeSeed[] = [...ecmRows.map(toSeed('ecm')), ...csRows.map(toSeed('cs'))];

/** Codes that are common on remittances but mean the plan paid as agreed, not that anything is wrong. */
export const defaultContractualCarcs = ['45', '253'];
