// Code lists for the X12 270/271 eligibility transaction (005010X279A1), the 999 and TA1
// acknowledgments, in plain language. Wording is ours; the code values are the standard's.

/** EB01: what a benefit line says. */
export const benefitCodes: Record<string, string> = {
  '1': 'Active coverage', '2': 'Active, full risk capitation', '3': 'Active, services capitated', '4': 'Active, services capitated to primary care provider',
  '5': 'Active, pending investigation', '6': 'Inactive', '7': 'Inactive, pending eligibility update', '8': 'Inactive, pending investigation',
  A: 'Coinsurance', B: 'Copay', C: 'Deductible', CB: 'Coverage basis', D: 'Benefit description', E: 'Exclusions', F: 'Limitations', G: 'Out-of-pocket maximum',
  H: 'Unlimited', I: 'Not covered', J: 'Cost containment', K: 'Reserve', L: 'Primary care provider', M: 'Pre-existing condition', MC: 'Managed care coordinator',
  N: 'Services restricted to the following provider', O: 'Not deemed a medical necessity', P: 'Benefit disclaimer', Q: 'Second surgical opinion required',
  R: 'Other or additional payer', S: 'Prior year(s) history', T: 'Card(s) reported lost or stolen', U: 'Contact the following entity for eligibility or benefit information',
  V: 'Cannot process', W: 'Other source of data', X: 'Health care facility', Y: 'Spend-down (share of cost)',
};
export const activeBenefitCodes = new Set(['1', '2', '3', '4', '5']);
export const inactiveBenefitCodes = new Set(['6', '7', '8']);

/** EB02: who the benefit applies to. */
export const coverageLevels: Record<string, string> = {
  CHD: 'Children only', DEP: 'Dependents only', ECH: 'Employee and children', EMP: 'Employee only', ESP: 'Employee and spouse', FAM: 'Family', IND: 'Individual', SPC: 'Spouse and children', SPO: 'Spouse only',
};

/** EB03 / EQ01: service type codes most used by community care agencies, plus the common medical set. */
export const serviceTypes: Record<string, string> = {
  '1': 'Medical care', '2': 'Surgical', '3': 'Consultation', '4': 'Diagnostic X-ray', '5': 'Diagnostic lab', '6': 'Radiation therapy', '7': 'Anesthesia', '8': 'Surgical assistance',
  '12': 'Durable medical equipment purchase', '13': 'Ambulatory service center facility', '18': 'Durable medical equipment rental', '20': 'Second surgical opinion',
  '23': 'Diagnostic dental', '30': 'Health benefit plan coverage', '33': 'Chiropractic', '35': 'Dental care', '40': 'Oral surgery', '42': 'Home health care', '45': 'Hospice',
  '47': 'Hospital', '48': 'Hospital inpatient', '50': 'Hospital outpatient', '51': 'Hospital emergency accident', '52': 'Hospital emergency medical', '53': 'Hospital ambulatory surgical',
  '54': 'Long-term care', '56': 'Medically related transportation', '60': 'General benefits', '62': 'MRI or CAT scan', '65': 'Newborn care', '68': 'Well-baby care', '73': 'Diagnostic medical',
  '76': 'Dialysis', '78': 'Chemotherapy', '80': 'Immunizations', '81': 'Routine physical', '82': 'Family planning', '86': 'Emergency services', '88': 'Pharmacy', '93': 'Podiatry',
  '98': 'Professional (physician) visit, office', '99': 'Professional (physician) visit, inpatient', A0: 'Professional (physician) visit, outpatient', A3: 'Professional (physician) visit, home',
  A4: 'Psychiatric', A5: 'Psychiatric, room and board', A6: 'Psychotherapy', A7: 'Psychiatric, inpatient', A8: 'Psychiatric, outpatient', A9: 'Rehabilitation', AD: 'Occupational therapy',
  AE: 'Physical medicine', AF: 'Speech therapy', AG: 'Skilled nursing care', AI: 'Substance abuse', AJ: 'Alcoholism', AK: 'Drug addiction', AL: 'Vision (optometry)', AM: 'Frames', AO: 'Lenses',
  BG: 'Cardiac rehabilitation', BH: 'Pediatric', BU: 'Obstetrical', BV: 'Obstetrical and gynecological', BY: 'Physician visit, office: sick', BZ: 'Physician visit, office: well',
  CE: 'Mental health, provider inpatient', CF: 'Mental health, provider outpatient', CG: 'Mental health, facility inpatient', CH: 'Mental health, facility outpatient',
  CI: 'Substance abuse, facility inpatient', CJ: 'Substance abuse, facility outpatient', CK: 'Screening X-ray', CL: 'Screening laboratory', CM: 'Mammogram, high-risk patient',
  CN: 'Mammogram, low-risk patient', CO: 'Flu vaccination', CP: 'Eyewear and eyewear accessories', CQ: 'Case management', DG: 'Dermatology', DM: 'Durable medical equipment',
  DS: 'Diabetic supplies', GF: 'Generic prescription drug, formulary', GN: 'Generic prescription drug, non-formulary', GY: 'Allergy', IC: 'Intensive care', MA: 'Medicare Part A',
  MB: 'Medicare Part B', MC: 'Medicaid', MH: 'Mental health', NI: 'Neonatal intensive care', ON: 'Oncology', PT: 'Physical therapy', PU: 'Pulmonary', RN: 'Renal', RT: 'Residential psychiatric treatment',
  TC: 'Transitional care', TN: 'Transitional nursery care', UC: 'Urgent care',
};
export const serviceTypeLabel = (code: string) => serviceTypes[code] ?? `Unrecognized code ${code}`;

/** EB04: kind of insurance. */
export const insuranceTypes: Record<string, string> = {
  '12': 'Medicare secondary, working aged', '13': 'Medicare secondary, end-stage renal disease', '14': 'Medicare secondary, no-fault insurance', '15': 'Medicare secondary, workers’ compensation',
  '16': 'Medicare secondary, Public Health Service or other federal agency', '41': 'Medicare secondary, black lung', '42': 'Medicare secondary, Veterans Affairs', '43': 'Medicare secondary, disabled under 65',
  '47': 'Medicare secondary, other liability insurance', AP: 'Auto insurance policy', C1: 'Commercial', CO: 'COBRA', CP: 'Medicare conditionally primary', D: 'Disability', DB: 'Disability benefits',
  EP: 'Exclusive provider organization', FF: 'Family or friends', GP: 'Group policy', HM: 'Health maintenance organization (HMO)', HN: 'HMO, Medicare risk', HS: 'Special low-income Medicare beneficiary',
  IN: 'Indemnity', IP: 'Individual policy', LC: 'Long-term care', LD: 'Long-term policy', LI: 'Life insurance', LT: 'Litigation', MA: 'Medicare Part A', MB: 'Medicare Part B', MC: 'Medicaid',
  MH: 'Medigap Part A', MI: 'Medigap Part B', MP: 'Medicare primary', OT: 'Other', PE: 'Property insurance, personal', PL: 'Personal', PP: 'Personal payment (cash)', PR: 'Preferred provider organization (PPO)',
  PS: 'Point of service (POS)', QM: 'Qualified Medicare beneficiary', RP: 'Property insurance, real', SP: 'Supplemental policy', TF: 'Tax Equity and Fiscal Responsibility Act (TEFRA)', WC: 'Workers’ compensation', WU: 'Wrap-up policy',
};

/** EB06: the period an amount applies to. */
export const timePeriods: Record<string, string> = {
  '6': 'Hour', '7': 'Day', '13': '24 hours', '21': 'Years', '22': 'Service year', '23': 'Calendar year', '24': 'Year to date', '25': 'Contract', '26': 'Episode', '27': 'Visit', '28': 'Outlier',
  '29': 'Remaining', '30': 'Exceeded', '31': 'Not exceeded', '32': 'Lifetime', '33': 'Lifetime remaining', '34': 'Month', '35': 'Week', '36': 'Admission',
};

export const quantityQualifiers: Record<string, string> = {
  '8H': 'Minimum', '99': 'Quantity used', CA: 'Covered, actual', CE: 'Covered, estimated', D3: 'Number of co-insurance days', DB: 'Deductible blood units', DY: 'Days', HS: 'Hours',
  LA: 'Life-time reserve, actual', LE: 'Life-time reserve, estimated', M2: 'Maximum', MN: 'Month', P6: 'Number of services or procedures', QA: 'Quantity approved', S7: 'Age, high value',
  S8: 'Age, low value', VS: 'Visits', YY: 'Years',
};

/** DTP01 in the 271. */
export const dateQualifiers: Record<string, string> = {
  '096': 'Discharge', '102': 'Issue', '152': 'Effective date of change', '193': 'Period start', '194': 'Period end', '198': 'Completion', '290': 'Coordination of benefits', '291': 'Plan',
  '292': 'Benefit', '295': 'Primary care provider', '304': 'Latest visit or consultation', '307': 'Eligibility', '318': 'Added', '340': 'COBRA begin', '341': 'COBRA end', '342': 'Premium paid to date begin',
  '343': 'Premium paid to date end', '346': 'Plan begin', '347': 'Plan end', '348': 'Benefit begin', '349': 'Benefit end', '356': 'Eligibility begin', '357': 'Eligibility end', '382': 'Enrollment',
  '435': 'Admission', '442': 'Date of death', '458': 'Certification', '472': 'Service', '539': 'Policy effective', '540': 'Policy expiration', '636': 'Date of last update', '771': 'Status',
};

/** REF01 in the 271 subscriber, dependent and benefit loops. */
export const referenceQualifiers: Record<string, string> = {
  '18': 'Plan number', '1L': 'Group or policy number', '1W': 'Member identification number', '3H': 'Case number', '49': 'Family unit number', '6P': 'Group number', '9F': 'Referral number',
  A6: 'Employee identification number', ALS: 'Alternative list ID', CE: 'Class of contract code', CLI: 'Coverage list ID', CT: 'Contract number', EA: 'Medical record identification number',
  EJ: 'Patient account number', F6: 'Health insurance claim (HIC) number', FO: 'Drug formulary number', G1: 'Prior authorization number', GH: 'Identification card serial number',
  HJ: 'Identity card number', IF: 'Issue number', IG: 'Insurance policy number', M7: 'Medical assistance category', MRC: 'Eligibility category', N5: 'Provider plan network identification number',
  N6: 'Plan network identification number', NQ: 'Medicaid recipient identification number', Q4: 'Prior identifier number', SY: 'Social Security number', Y4: 'Agency claim number', ZZ: 'Mutually defined',
};

/** NM101 entity codes seen in the 271. */
export const entityCodes: Record<string, string> = {
  '03': 'Dependent', '13': 'Contracted service provider', '1I': 'Preferred provider organization', '1P': 'Provider', '2B': 'Third-party administrator', '36': 'Employer', '73': 'Other physician',
  '80': 'Hospital', FA: 'Facility', FR: 'Message from', GP: 'Gateway provider', GW: 'Group', I3: 'Independent physicians association', IL: 'Insured or subscriber', LR: 'Legal representative',
  OC: 'Origin carrier', P3: 'Primary care provider', P4: 'Prior insurance carrier', P5: 'Plan sponsor', PR: 'Payer', PRP: 'Primary payer', SEP: 'Secondary payer', TTP: 'Tertiary payer',
  VER: 'Party performing verification', VN: 'Vendor', VY: 'Organization completing configuration change', X3: 'Utilization management organization', Y2: 'Managed care organization',
};

export const relationshipCodes: Record<string, string> = {
  '01': 'Spouse', '18': 'Self', '19': 'Child', '20': 'Employee', '21': 'Unknown', '34': 'Other adult', '39': 'Organ donor', '40': 'Cadaver donor', '53': 'Life partner', G8: 'Other relationship',
};

export interface RejectionAdvice { meaning: string; fix: string; retry?: boolean }

/** AAA03: why the payer or a network in between did not answer the question, and what to do about it. */
export const rejectReasons: Record<string, RejectionAdvice> = {
  '04': { meaning: 'The payer does not accept this many checks in one request.', fix: 'Run the check again for fewer members at a time.' },
  '15': { meaning: 'The request is missing information the payer needs.', fix: 'Fill in the member’s ID, first name, last name and date of birth on the coverage and member record, then check again.' },
  '33': { meaning: 'The payer could not use the information that was sent.', fix: 'Compare the member’s ID, name and date of birth with their insurance card, correct them and check again.' },
  '35': { meaning: 'The payer says your agency is outside its network.', fix: 'Confirm the billing provider NPI in Setup. If it is right, call the payer’s provider services line.' },
  '41': { meaning: 'Your agency is not authorized to ask this payer about eligibility.', fix: 'Finish enrollment for eligibility checks with this payer (or the clearinghouse) and confirm the sign-in details for the connection.' },
  '42': { meaning: 'The payer’s system could not answer right now.', fix: 'This is usually temporary. Try again in a few minutes. If it keeps happening, check the payer’s portal.', retry: true },
  '43': { meaning: 'The payer does not recognize your provider ID.', fix: 'Check the billing provider NPI in Setup and confirm it is enrolled with this payer.' },
  '44': { meaning: 'The payer does not recognize your provider name.', fix: 'Make the billing provider’s legal name match what is on file with the payer.' },
  '45': { meaning: 'The payer does not recognize your provider specialty.', fix: 'Confirm the taxonomy code on the billing provider, or call the payer.' },
  '46': { meaning: 'The provider phone number does not match the payer’s records.', fix: 'Call the payer’s provider services line to update your details.' },
  '47': { meaning: 'The provider state does not match the payer’s records.', fix: 'Check the billing provider address in Setup, or call the payer.' },
  '48': { meaning: 'The referring provider ID is not valid.', fix: 'Correct the referring provider’s NPI.' },
  '49': { meaning: 'Your provider is not this member’s primary care provider.', fix: 'The member or the primary care provider must update the payer’s records.' },
  '50': { meaning: 'Your provider is not allowed to ask about this kind of service.', fix: 'Check the service type chosen, or call the payer.' },
  '51': { meaning: 'Your provider is not on file with the payer.', fix: 'Check the billing provider NPI and complete enrollment or credentialing with this payer.' },
  '52': { meaning: 'The date of service is outside the dates your provider is enrolled with the payer.', fix: 'Check the date of service, or call the payer about your enrollment dates.' },
  '53': { meaning: 'The question does not fit your provider type.', fix: 'Check the service type and the billing provider’s taxonomy code.' },
  '54': { meaning: 'The service code qualifier is not valid.', fix: 'Remove the procedure code from the check, or correct it.' },
  '55': { meaning: 'The service code is not valid.', fix: 'Correct the procedure code, or check by service type instead.' },
  '56': { meaning: 'The date is not acceptable to the payer.', fix: 'Use a date of service inside the range the payer allows (many payers allow up to 12–24 months back and the current month ahead).' },
  '57': { meaning: 'The date of service is missing or not valid.', fix: 'Enter a valid date of service and check again.' },
  '58': { meaning: 'The date of birth is missing or not valid.', fix: 'Enter the member’s date of birth and check again.' },
  '60': { meaning: 'The date of birth is after the date of service.', fix: 'Correct the date of birth or the date of service.' },
  '61': { meaning: 'The payer shows a date of death before the date of service.', fix: 'Check the date of service. If the member is living, they need to contact the payer.' },
  '62': { meaning: 'The date of service is outside the period the payer lets you ask about.', fix: 'Choose a more recent date of service.' },
  '63': { meaning: 'The payer does not answer for future dates of service.', fix: 'Check for today’s date, then check again closer to the visit.' },
  '64': { meaning: 'The patient’s ID is missing or not valid.', fix: 'Enter the ID from the patient’s insurance card.' },
  '65': { meaning: 'The patient’s name does not match the payer’s records.', fix: 'Spell the name exactly as on the insurance card.' },
  '66': { meaning: 'The patient’s sex is missing or does not match the payer’s records.', fix: 'Enter the sex shown in the payer’s records.' },
  '67': { meaning: 'The payer found the subscriber but not this patient.', fix: 'Check the patient’s name and date of birth. If the patient has their own ID card, check them as the subscriber.' },
  '68': { meaning: 'More than one person matches this patient ID.', fix: 'Add the patient’s date of birth and full name, then check again.' },
  '69': { meaning: 'The request does not fit the patient’s age.', fix: 'Check the date of birth.' },
  '70': { meaning: 'The request does not fit the patient’s sex.', fix: 'Check the sex recorded for the patient.' },
  '71': { meaning: 'The date of birth does not match the payer’s records.', fix: 'Compare the date of birth with the member’s ID or insurance card. If ours is right, the member should contact the payer.' },
  '72': { meaning: 'The member ID is missing or not valid.', fix: 'Enter the ID exactly as on the insurance card, without spaces.' },
  '73': { meaning: 'The member’s name does not match the payer’s records.', fix: 'Spell the name exactly as on the insurance card (try a former or hyphenated name).' },
  '74': { meaning: 'The member’s sex is missing or does not match the payer’s records.', fix: 'Enter the sex shown in the payer’s records.' },
  '75': { meaning: 'The payer could not find this member.', fix: 'Compare the member ID, name and date of birth with the insurance card. The member may be covered by a different payer.' },
  '76': { meaning: 'More than one member matches this ID.', fix: 'Add the member’s date of birth and full name, then check again.' },
  '77': { meaning: 'The payer found the subscriber but not the dependent.', fix: 'Check the dependent’s name and date of birth.' },
  '78': { meaning: 'The member is not in the group or plan named in the request.', fix: 'Remove or correct the group number on the coverage.' },
  '79': { meaning: 'The payer ID or connection details were not accepted.', fix: 'Check the payer ID for eligibility and the connection settings on the payer record.' },
  '80': { meaning: 'The payer did not answer in time.', fix: 'Try again in a few minutes.', retry: true },
  '97': { meaning: 'The provider address is missing or not valid.', fix: 'Complete the billing provider address in Setup.' },
  '98': { meaning: 'The payer treats this service as experimental.', fix: 'Call the payer.' },
  AA: { meaning: 'The authorization number was not found.', fix: 'Check the authorization or referral number.' },
  AE: { meaning: 'The primary care provider must authorize this first.', fix: 'Get a referral or authorization from the primary care provider.' },
  AF: { meaning: 'The diagnosis code is missing or not valid.', fix: 'Correct the diagnosis code.' },
  AG: { meaning: 'The procedure code is missing or not valid.', fix: 'Correct the procedure code.' },
  AO: { meaning: 'The payer needs more information about the member’s condition.', fix: 'Call the payer.' },
  CI: { meaning: 'The authorization details do not match the payer’s records.', fix: 'Check the authorization or referral number.' },
  E8: { meaning: 'The payer requires a medical review.', fix: 'Call the payer.' },
  IA: { meaning: 'The authorization number is not in the right format.', fix: 'Correct the authorization number.' },
  MA: { meaning: 'The authorization number is missing.', fix: 'Add the authorization or referral number.' },
  T4: { meaning: 'The payer name or ID is missing.', fix: 'Fill in the payer ID for eligibility on the payer record.' },
};

/** AAA04: what the payer asks the sender to do next. */
export const followUpActions: Record<string, string> = {
  C: 'Correct the information and send again', N: 'Do not send again', P: 'Send the original again later', R: 'Send again later', S: 'Do not send again; the payer will answer by other means',
  W: 'Wait 30 days and send again', X: 'Wait 10 days and send again', Y: 'Do not send again; we have asked the payer for an answer',
};

export function explainRejection(code: string): RejectionAdvice {
  return rejectReasons[code] ?? { meaning: `The payer rejected the request (reason ${code}).`, fix: 'Check the member and payer details, then try again or use the payer’s portal.' };
}

/** TA104 and TA105: interchange acknowledgment. */
export const ta1AckCodes: Record<string, string> = { A: 'Accepted', E: 'Accepted with errors', R: 'Rejected' };
export const ta1NoteCodes: Record<string, string> = {
  '000': 'No error', '001': 'The control number in the header and trailer do not match', '002': 'This standard is not supported', '003': 'This version is not supported', '004': 'The segment terminator is not valid',
  '005': 'The sender ID qualifier is not valid', '006': 'The sender ID is not valid', '007': 'The receiver ID qualifier is not valid', '008': 'The receiver ID is not valid', '009': 'Unknown receiver ID',
  '010': 'The authorization information qualifier is not valid', '011': 'The authorization information is not valid', '012': 'The security information qualifier is not valid', '013': 'The security information is not valid',
  '014': 'The interchange date is not valid', '015': 'The interchange time is not valid', '016': 'The standards identifier is not valid', '017': 'The version ID is not valid', '018': 'The control number is not valid',
  '019': 'The acknowledgment requested value is not valid', '020': 'The test indicator is not valid', '021': 'The number of groups does not match', '022': 'A control structure is not valid',
  '023': 'The file ended too early', '024': 'The interchange content is not valid', '025': 'Duplicate interchange control number', '026': 'The data element separator is not valid', '027': 'The component element separator is not valid',
  '028': 'The delivery date is not valid', '029': 'The delivery time is not valid', '030': 'The delivery time code is not valid', '031': 'The grade of service code is not valid',
};

/** 999: IK304 segment errors, IK403 element errors, IK502 transaction errors, AK905 group errors. */
export const segmentErrorCodes: Record<string, string> = {
  '1': 'Unrecognized segment', '2': 'Unexpected segment', '3': 'A required segment is missing', '4': 'A loop occurs too many times', '5': 'A segment occurs too many times', '6': 'Segment not in the defined transaction',
  '7': 'Segment not in the right order', '8': 'Segment has data element errors', I4: 'Segment not used in this implementation', I6: 'A dependent segment is missing', I7: 'A loop occurs too few times',
  I8: 'A segment occurs too few times', I9: 'A dependent segment is missing in this implementation',
};
export const elementErrorCodes: Record<string, string> = {
  '1': 'A required value is missing', '2': 'A conditional required value is missing', '3': 'Too many values', '4': 'The value is too short', '5': 'The value is too long', '6': 'The value has a character that is not allowed',
  '7': 'The code value is not valid', '8': 'The date is not valid', '9': 'The time is not valid', '10': 'A value breaks an exclusion rule', '12': 'Too many repetitions', '13': 'Too many components',
  I10: 'This value is not used in this implementation', I11: 'The value is too short for this implementation', I12: 'The value does not match the required pattern', I13: 'A dependent value is missing', I6: 'The code value is not used in this implementation', I9: 'A dependent value is missing in this implementation',
};
export const transactionErrorCodes: Record<string, string> = {
  '1': 'Transaction not supported', '2': 'The transaction trailer is missing', '3': 'The control numbers in the transaction header and trailer do not match', '4': 'The segment count is wrong',
  '5': 'One or more segments have errors', '6': 'The transaction identifier is missing or not valid', '7': 'The transaction control number is missing or not valid', '18': 'The transaction control number is not unique',
  '19': 'The S3E security end segment is missing', '23': 'The transaction control number is not unique in the group', I5: 'The implementation has one or more segment errors', I6: 'The implementation convention is not supported',
};
export const groupErrorCodes: Record<string, string> = {
  '1': 'Functional group not supported', '2': 'Functional group version not supported', '3': 'The functional group trailer is missing', '4': 'The group control numbers in the header and trailer do not match',
  '5': 'The number of transactions does not match', '6': 'The group control number breaks the syntax rules', '17': 'The transaction count is wrong', '18': 'The date is not valid', '19': 'The time is not valid',
};
export const ackStatusCodes: Record<string, string> = { A: 'Accepted', E: 'Accepted with errors', M: 'Rejected: message authentication failed', P: 'Partially accepted', R: 'Rejected', W: 'Rejected: assurance failed', X: 'Rejected: content could not be analyzed' };
