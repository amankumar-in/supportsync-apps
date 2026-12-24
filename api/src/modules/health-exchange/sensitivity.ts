// Which kind of protected information an entry is. California and federal law treat some kinds apart (42 CFR Part 2,
// AB 352, HIV and genetic results, services a minor consented to), and the sharing check needs the kind.
// This sorts by the code's own chapter and by plain words in the name. It only ever moves an entry to a more protected
// kind; staff who may see restricted records can correct it, and a restricted entry nothing explains stays unsorted
// until a person says what it is, and unsorted entries are not shared.
import type { DisclosureCategory } from '../clinical/rules.js';
import type { Entry } from './model.js';

const ICD: Array<[RegExp, DisclosureCategory]> = [
  [/^(F1[0-689]|Z71\.[45]|Z72\.2|Z79\.891)/, 'sud_part2'], [/^(F64|Z87\.890)/, 'gender_affirming_care'], [/^(F7[0-9]|F84|Q90)/, 'idd'], [/^(B20|Z21|R75|O98\.7|Z20\.6)/, 'hiv'],
  [/^(O|Z3[0-3]|Z64\.0|N96|Z97\.5)/, 'reproductive_health'], [/^(Z14|Z15)/, 'genetic'], [/^Z59/, 'housing'], [/^Z65\.[0-3]/, 'criminal_legal'], [/^(F(?!17)|R45\.851|Z91\.5|T14\.91)/, 'mental_health'],
];
export const SENSITIVE_WORDS: Array<[RegExp, DisclosureCategory]> = [
  [/buprenorphine|suboxone|subutex|sublocade|methadone|naltrexone|vivitrol|disulfiram|acamprosate|opioid use|alcohol (use|depend)|substance use|drug (screen|abuse)|drugs of abuse|toxicology|urine drug|cocaine|amphetamine use/i, 'sud_part2'],
  [/\bhiv\b|human immunodeficiency|antiretroviral|biktarvy|genvoya|descovy|truvada|dolutegravir|emtricitabine|tenofovir|cd4 count/i, 'hiv'],
  [/abortion|mifepristone|misoprostol|contracepti|birth control|levonorgestrel|etonogestrel|medroxyprogesterone|intrauterine device|pregnan/i, 'reproductive_health'],
  [/gender (affirm|dysphor|identity)|transgender/i, 'gender_affirming_care'], [/genetic|genotype|brca|karyotype/i, 'genetic'],
];

/** What a sensitive tag (platform/sensitive.ts) means for a disclosure: the kind of information a permission has to cover. */
export const TAG_KIND: Record<string, DisclosureCategory> = { part2: 'sud_part2', minor_consent: 'minor_consent_service', abortion: 'reproductive_health', hiv: 'hiv', mental_health: 'mental_health' };

export function categoryOf(entry: Pick<Entry, 'kind' | 'name' | 'code' | 'system' | 'sensitive' | 'data'>): DisclosureCategory | 'unsorted' {
  // Family health history is genetic information (45 CFR 160.103).
  if (entry.kind === 'family') return 'genetic';
  if (entry.system === 'icd10' && entry.code) { const hit = ICD.find(([re]) => re.test(entry.code!.toUpperCase())); if (hit) return hit[1]; }
  const text = [entry.name, entry.data.indication, entry.data.reason, entry.data.problem, entry.data.detail].filter(Boolean).join(' ');
  const hit = SENSITIVE_WORDS.find(([re]) => re.test(text));
  if (hit) return hit[1];
  return entry.sensitive ? 'unsorted' : 'general_medical';
}

/** Security labels (HL7 v3 ActCode and Confidentiality) that travel with the entry in FHIR. */
const LABEL: Partial<Record<DisclosureCategory, string>> = { sud_part2: 'SUD', sud_other: 'SUD', mental_health: 'PSY', hiv: 'HIV', genetic: 'GDIS', reproductive_health: 'SEX', gender_affirming_care: 'SEX' };
export function securityLabels(entry: Pick<Entry, 'category' | 'sensitive'>): Array<{ system: string; code: string }> {
  const special = entry.sensitive || (entry.category && !['general_medical', 'health_insurance'].includes(entry.category));
  if (!special) return [];
  const kind = LABEL[entry.category as DisclosureCategory];
  return [{ system: 'http://terminology.hl7.org/CodeSystem/v3-Confidentiality', code: 'R' }, ...(kind ? [{ system: 'http://terminology.hl7.org/CodeSystem/v3-ActCode', code: kind }] : [])];
}
