// A small starter subset of ICD-10-CM so the problem list is usable on day one: common behavioral
// health codes (F) and the social-determinant codes (Z55-Z65).
//
// THIS IS NOT THE CODE SET. ICD-10-CM has about 74,000 codes and changes every 1 October (with an
// April update). The full, current set must be loaded from the CMS "icd10cm_order_<year>.txt" file
// through POST /api/clinical/icd10/import. Until that is done, codes outside this list are accepted
// by format only and are marked "not checked against the code set".
export const icd10Release = 'starter subset';
export const icd10Seed: Array<[code: string, description: string]> = [
  ['F03.90', 'Unspecified dementia, unspecified severity, without behavioral disturbance, psychotic disturbance, mood disturbance, and anxiety'],
  ['F10.10', 'Alcohol abuse, uncomplicated'], ['F10.20', 'Alcohol dependence, uncomplicated'], ['F10.21', 'Alcohol dependence, in remission'],
  ['F11.10', 'Opioid abuse, uncomplicated'], ['F11.20', 'Opioid dependence, uncomplicated'], ['F11.21', 'Opioid dependence, in remission'],
  ['F12.10', 'Cannabis abuse, uncomplicated'], ['F12.20', 'Cannabis dependence, uncomplicated'],
  ['F13.20', 'Sedative, hypnotic or anxiolytic dependence, uncomplicated'],
  ['F14.10', 'Cocaine abuse, uncomplicated'], ['F14.20', 'Cocaine dependence, uncomplicated'],
  ['F15.10', 'Other stimulant abuse, uncomplicated'], ['F15.20', 'Other stimulant dependence, uncomplicated'],
  ['F17.210', 'Nicotine dependence, cigarettes, uncomplicated'],
  ['F19.10', 'Other psychoactive substance abuse, uncomplicated'], ['F19.20', 'Other psychoactive substance dependence, uncomplicated'],
  ['F20.0', 'Paranoid schizophrenia'], ['F20.9', 'Schizophrenia, unspecified'],
  ['F25.0', 'Schizoaffective disorder, bipolar type'], ['F25.1', 'Schizoaffective disorder, depressive type'], ['F25.9', 'Schizoaffective disorder, unspecified'],
  ['F29', 'Unspecified psychosis not due to a substance or known physiological condition'],
  ['F31.32', 'Bipolar disorder, current episode depressed, moderate'], ['F31.81', 'Bipolar II disorder'], ['F31.9', 'Bipolar disorder, unspecified'],
  ['F32.0', 'Major depressive disorder, single episode, mild'], ['F32.1', 'Major depressive disorder, single episode, moderate'],
  ['F32.2', 'Major depressive disorder, single episode, severe without psychotic features'], ['F32.9', 'Major depressive disorder, single episode, unspecified'], ['F32.A', 'Depression, unspecified'],
  ['F33.0', 'Major depressive disorder, recurrent, mild'], ['F33.1', 'Major depressive disorder, recurrent, moderate'],
  ['F33.2', 'Major depressive disorder, recurrent severe without psychotic features'], ['F33.9', 'Major depressive disorder, recurrent, unspecified'],
  ['F34.1', 'Dysthymic disorder'], ['F40.10', 'Social phobia, unspecified'], ['F41.0', 'Panic disorder [episodic paroxysmal anxiety]'],
  ['F41.1', 'Generalized anxiety disorder'], ['F41.9', 'Anxiety disorder, unspecified'], ['F42.9', 'Obsessive-compulsive disorder, unspecified'],
  ['F43.10', 'Post-traumatic stress disorder, unspecified'], ['F43.12', 'Post-traumatic stress disorder, chronic'],
  ['F43.20', 'Adjustment disorder, unspecified'], ['F43.21', 'Adjustment disorder with depressed mood'], ['F43.22', 'Adjustment disorder with anxiety'],
  ['F43.23', 'Adjustment disorder with mixed anxiety and depressed mood'],
  ['F50.9', 'Eating disorder, unspecified'], ['F60.3', 'Borderline personality disorder'], ['F84.0', 'Autistic disorder'],
  ['F90.0', 'Attention-deficit hyperactivity disorder, predominantly inattentive type'], ['F90.2', 'Attention-deficit hyperactivity disorder, combined type'],
  ['F90.9', 'Attention-deficit hyperactivity disorder, unspecified type'], ['F91.3', 'Oppositional defiant disorder'], ['F99', 'Mental disorder, not otherwise specified'],
  ['Z55.0', 'Illiteracy and low-level literacy'], ['Z55.5', 'Less than a high school diploma'], ['Z55.9', 'Problems related to education and literacy, unspecified'],
  ['Z56.0', 'Unemployment, unspecified'], ['Z56.9', 'Unspecified problems related to employment'],
  ['Z58.6', 'Inadequate drinking-water supply'],
  ['Z59.00', 'Homelessness unspecified'], ['Z59.01', 'Sheltered homelessness'], ['Z59.02', 'Unsheltered homelessness'], ['Z59.10', 'Inadequate housing, unspecified'],
  ['Z59.2', 'Discord with neighbors, lodgers and landlord'], ['Z59.3', 'Problems related to living in residential institution'],
  ['Z59.41', 'Food insecurity'], ['Z59.48', 'Other specified lack of adequate food'], ['Z59.5', 'Extreme poverty'], ['Z59.6', 'Low income'],
  ['Z59.7', 'Insufficient social insurance and welfare support'],
  ['Z59.811', 'Housing instability, housed, with risk of homelessness'], ['Z59.812', 'Housing instability, housed, homelessness in past 12 months'], ['Z59.819', 'Housing instability, housed unspecified'],
  ['Z59.82', 'Transportation insecurity'], ['Z59.86', 'Financial insecurity'], ['Z59.87', 'Material hardship due to limited financial resources, not elsewhere classified'],
  ['Z59.89', 'Other problems related to housing and economic circumstances'], ['Z59.9', 'Problem related to housing and economic circumstances, unspecified'],
  ['Z60.2', 'Problems related to living alone'], ['Z60.3', 'Acculturation difficulty'], ['Z60.4', 'Social exclusion and rejection'], ['Z60.9', 'Problem related to social environment, unspecified'],
  ['Z62.21', 'Child in welfare custody'], ['Z62.810', 'Personal history of physical and sexual abuse in childhood'],
  ['Z63.0', 'Problems in relationship with spouse or partner'], ['Z63.4', 'Disappearance and death of family member'], ['Z63.5', 'Disruption of family by separation and divorce'],
  ['Z63.6', 'Dependent relative needing care at home'], ['Z63.72', 'Alcoholism and drug addiction in family'], ['Z63.8', 'Other specified problems related to primary support group'],
  ['Z63.9', 'Problem related to primary support group, unspecified'], ['Z64.0', 'Problems related to unwanted pregnancy'],
  ['Z65.0', 'Conviction in civil and criminal proceedings without imprisonment'], ['Z65.1', 'Imprisonment and other incarceration'], ['Z65.2', 'Problems related to release from prison'],
  ['Z65.3', 'Problems related to other legal circumstances'], ['Z65.4', 'Victim of crime and terrorism'], ['Z65.8', 'Other specified problems related to psychosocial circumstances'],
  ['Z65.9', 'Problem related to unspecified psychosocial circumstances'],
];

export interface Icd10Row { code: string; description: string; short_description: string | null; billable: boolean }
/**
 * Reads the CMS ICD-10-CM "order" file (fixed width): columns 1-5 order number, 7-13 code without the
 * decimal point, 15 "1" when the code is valid for billing ("0" for a heading), 17-76 short description,
 * 78 onward long description.
 */
export function parseIcd10OrderFile(text: string): { rows: Icd10Row[]; skipped: number } {
  const rows: Icd10Row[] = []; let skipped = 0;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const raw = line.slice(6, 13).trim().toUpperCase(); const flag = line.slice(14, 15);
    if (!/^\d{5}$/.test(line.slice(0, 5)) || !/^[A-Z][0-9][0-9A-Z]{1,5}$/.test(raw) || !['0', '1'].includes(flag)) { skipped++; continue; }
    const code = raw.length > 3 ? `${raw.slice(0, 3)}.${raw.slice(3)}` : raw;
    const short = line.slice(16, 76).trim(); const long = line.slice(77).trim();
    if (!short && !long) { skipped++; continue; }
    rows.push({ code, description: long || short, short_description: short || null, billable: flag === '1' });
  }
  return { rows, skipped };
}
