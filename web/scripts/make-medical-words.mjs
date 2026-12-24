// Makes src/lib/spelling/medical-words.txt: words of health care that the plain English dictionary does not know. Run by hand when the sources change:
//   node scripts/make-medical-words.mjs <openFDA generic names .json> <RxNorm display names .json>
// Sources, all free to use: ICD-10-CM 2027 descriptions (CDC, in api/data), openFDA (api.fda.gov/drug/label.json?count=openfda.generic_name.exact)
// and RxNorm (rxnav.nlm.nih.gov/REST/displaynames.json), and the words of community care below.
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import nspell from 'nspell';

const here = new URL('.', import.meta.url); const read = (path) => readFileSync(new URL(path, here));
const plain = nspell(read('../node_modules/dictionary-en/index.aff'), read('../node_modules/dictionary-en/index.dic'));
const CARE = `aftercare afebrile ambulate ambulated ambulates ambulating appt appts caregiving casework caseworker caseworkers checkup comorbid comorbidities comorbidity copay copays copayment copayments deescalate deescalated deescalation decompensate decompensated decompensation dialyze
  detox doula doulas dx eConsult glucometer glucometers habilitation habilitative hospitalist hospitalists housemate housemates hx hyperglycemic hypoglycemic inpatient inpatients keto landlord lcsw lvn med meds multidisciplinary naloxone nebulizer nebulizers nephrologist nephrologists neurodevelopmental
  nonadherence nonadherent noncompliance noncompliant nonemergency nonmedical nonverbal nonambulatory normotensive onboard onboarded onboarding opioid opioids outpatient outpatients overdosed paratransit peripartum phlebotomist phlebotomy podiatrist podiatrists podiatry polypharmacy polysubstance postdischarge
  postpartum prediabetes prediabetic prenatally promotora promotoras promotores psychoeducation psychoeducational psychopharmacology psychosocial psychotropic psychotropics pt pts reassess reassessed reassessment reassessments recert recertification recertify rehab rehospitalization rehospitalized rehospitalizations reunification
  respite rollator rx rxs sx telehealth telemedicine telemonitoring telepsychiatry tx underinsured unhoused uninsured urinalysis voicemail voicemails walkthrough warmline wellbeing workup`.split(/\s+/);
const words = new Set(CARE.map((w) => w.toLowerCase()));
/** A short piece from a list of medicines is more often a code than a word, and a code would let a slip of the pen pass. */
const add = (text, least) => { for (const part of text.toLowerCase().match(/[a-z]+/g) ?? []) if (part.length >= least && /[aeiouy]/.test(part) && !/([a-z])\1\1|^[^aeiouy]{5}/.test(part)) words.add(part); };
for (const line of gunzipSync(read('../../api/data/icd10cm-2027.tsv.gz')).toString().split('\n')) add(line.split('\t')[2] ?? '', 5);
const fda = process.argv[2]; const rx = process.argv[3];
if (fda) for (const x of JSON.parse(readFileSync(fda, 'utf8')).results) add(x.term, 6);
if (rx) for (const x of JSON.parse(readFileSync(rx, 'utf8')).displayTermsList.term) if (x.length < 40 && !/[()[\]/]/.test(x)) add(x, 6);
/** Everyday slips that stand in the sources themselves. */
const SLIPS = new Set('recieve recieved seperate occured adress'.split(' '));
const out = [...words].filter((w) => !SLIPS.has(w) && !plain.correct(w)).sort();
writeFileSync(new URL('../src/lib/spelling/medical-words.txt', here), `${out.join('\n')}\n`); console.log(`${out.length} words`);
