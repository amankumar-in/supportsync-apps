// Which medications are of one family, so that an allergy to penicillin is told for amoxicillin and a brand name for its generic.
// The families are drug classes as the WHO ATC index groups them; the one warning across families, penicillins with cephalosporins, is the
// cross-hypersensitivity warning that the FDA labeling of cephalosporins carries. This is not a drug database: interactions, conditions
// and dose ranges are not told from it, and a medication that is missing here is compared by its name only.

interface Family { key: string; /** As a sentence says it: "Amoxicillin is a penicillin." */ one: string; /** Words that name the whole family when an allergy is written. */ called: string[]; members: string[] }
const FAMILIES: Family[] = [
  { key: 'penicillin', one: 'a penicillin', called: ['penicillin', 'penicillins', 'pcn'], members: ['penicillin', 'amoxicillin', 'ampicillin', 'dicloxacillin', 'nafcillin', 'oxacillin', 'piperacillin', 'ticarcillin'] },
  { key: 'cephalosporin', one: 'a cephalosporin', called: ['cephalosporin', 'cephalosporins'], members: ['cephalexin', 'cefadroxil', 'cefazolin', 'cefaclor', 'cefprozil', 'cefuroxime', 'cefoxitin', 'cefdinir', 'cefixime', 'cefpodoxime', 'ceftriaxone', 'cefotaxime', 'ceftazidime', 'cefepime', 'ceftaroline'] },
  { key: 'carbapenem', one: 'a carbapenem', called: ['carbapenem', 'carbapenems'], members: ['meropenem', 'imipenem', 'ertapenem', 'doripenem'] },
  { key: 'sulfonamide', one: 'a sulfonamide antibiotic', called: ['sulfa', 'sulfas', 'sulfonamide', 'sulfonamides', 'sulpha'], members: ['sulfamethoxazole', 'sulfadiazine', 'sulfisoxazole', 'sulfasalazine'] },
  { key: 'macrolide', one: 'a macrolide antibiotic', called: ['macrolide', 'macrolides'], members: ['azithromycin', 'clarithromycin', 'erythromycin'] },
  { key: 'fluoroquinolone', one: 'a fluoroquinolone antibiotic', called: ['fluoroquinolone', 'fluoroquinolones', 'quinolone', 'quinolones'], members: ['ciprofloxacin', 'levofloxacin', 'moxifloxacin', 'ofloxacin'] },
  { key: 'tetracycline', one: 'a tetracycline antibiotic', called: ['tetracycline', 'tetracyclines'], members: ['tetracycline', 'doxycycline', 'minocycline'] },
  { key: 'nsaid', one: 'a nonsteroidal anti-inflammatory drug (NSAID)', called: ['nsaid', 'nsaids', 'anti inflammatory', 'anti inflammatories'], members: ['aspirin', 'ibuprofen', 'naproxen', 'ketorolac', 'ketoprofen', 'diclofenac', 'indomethacin', 'meloxicam', 'piroxicam', 'nabumetone', 'etodolac', 'oxaprozin', 'celecoxib', 'salsalate', 'diflunisal'] },
  { key: 'opioid', one: 'an opioid', called: ['opioid', 'opioids', 'opiate', 'opiates', 'narcotic', 'narcotics'], members: ['morphine', 'codeine', 'hydrocodone', 'oxycodone', 'hydromorphone', 'oxymorphone', 'fentanyl', 'methadone', 'meperidine', 'tramadol', 'tapentadol', 'buprenorphine'] },
  { key: 'statin', one: 'a statin', called: ['statin', 'statins'], members: ['atorvastatin', 'simvastatin', 'rosuvastatin', 'pravastatin', 'lovastatin', 'fluvastatin', 'pitavastatin'] },
  { key: 'ace', one: 'an ACE inhibitor', called: ['ace inhibitor', 'ace inhibitors'], members: ['lisinopril', 'enalapril', 'ramipril', 'benazepril', 'captopril', 'quinapril', 'fosinopril', 'perindopril', 'trandolapril', 'moexipril'] },
  { key: 'arb', one: 'an angiotensin receptor blocker', called: ['arb', 'arbs', 'angiotensin receptor blocker', 'angiotensin receptor blockers'], members: ['losartan', 'valsartan', 'irbesartan', 'olmesartan', 'candesartan', 'telmisartan'] },
  { key: 'benzodiazepine', one: 'a benzodiazepine', called: ['benzodiazepine', 'benzodiazepines', 'benzo', 'benzos'], members: ['alprazolam', 'lorazepam', 'clonazepam', 'diazepam', 'temazepam', 'chlordiazepoxide', 'oxazepam', 'midazolam', 'triazolam'] },
];
const CROSS: Array<[string, string, string]> = [['penicillin', 'cephalosporin', 'which can cross-react with penicillins (drug labeling)']];

/** Brand names, and short names, that stand for generics. */
const BRANDS: Record<string, string> = {
  augmentin: 'amoxicillin clavulanate', amoxil: 'amoxicillin', zosyn: 'piperacillin tazobactam', unasyn: 'ampicillin sulbactam', keflex: 'cephalexin', ancef: 'cefazolin', rocephin: 'ceftriaxone', omnicef: 'cefdinir', ceftin: 'cefuroxime',
  bactrim: 'sulfamethoxazole trimethoprim', septra: 'sulfamethoxazole trimethoprim', azulfidine: 'sulfasalazine', zithromax: 'azithromycin', biaxin: 'clarithromycin', cipro: 'ciprofloxacin', levaquin: 'levofloxacin',
  advil: 'ibuprofen', motrin: 'ibuprofen', aleve: 'naproxen', naprosyn: 'naproxen', toradol: 'ketorolac', voltaren: 'diclofenac', mobic: 'meloxicam', celebrex: 'celecoxib', indocin: 'indomethacin', excedrin: 'aspirin acetaminophen caffeine', ecotrin: 'aspirin', bayer: 'aspirin',
  tylenol: 'acetaminophen', paracetamol: 'acetaminophen', apap: 'acetaminophen', asa: 'aspirin', percocet: 'oxycodone acetaminophen', oxycontin: 'oxycodone', roxicodone: 'oxycodone', vicodin: 'hydrocodone acetaminophen', norco: 'hydrocodone acetaminophen', dilaudid: 'hydromorphone', duragesic: 'fentanyl', ultram: 'tramadol', suboxone: 'buprenorphine naloxone', subutex: 'buprenorphine', demerol: 'meperidine', 'ms contin': 'morphine',
  lipitor: 'atorvastatin', zocor: 'simvastatin', crestor: 'rosuvastatin', zestril: 'lisinopril', prinivil: 'lisinopril', vasotec: 'enalapril', cozaar: 'losartan', diovan: 'valsartan', xanax: 'alprazolam', ativan: 'lorazepam', klonopin: 'clonazepam', valium: 'diazepam', restoril: 'temazepam',
  glucophage: 'metformin', synthroid: 'levothyroxine', norvasc: 'amlodipine', prozac: 'fluoxetine', zoloft: 'sertraline', lexapro: 'escitalopram', desyrel: 'trazodone', seroquel: 'quetiapine', zyprexa: 'olanzapine', risperdal: 'risperidone', abilify: 'aripiprazole', invega: 'paliperidone', depakote: 'divalproex', lamictal: 'lamotrigine', neurontin: 'gabapentin', coumadin: 'warfarin', eliquis: 'apixaban', prilosec: 'omeprazole', ventolin: 'albuterol', proair: 'albuterol',
};
/** Words that say the form, strength or way of a medication, or the salt it comes as: they are not what it is. */
const FORM = /^(\d.*|mg|mcg|g|ml|unit|units|iu|tablets?|tabs?|capsules?|caps?|solution|suspension|syrup|injection|inj|cream|ointment|patch|inhaler|drops?|spray|oral|the|for|and|of|with|to|extended|delayed|immediate|release|er|xr|sr|dr|hfa|drug|drugs|allergy|medication|medications|class|antibiotic|antibiotics)$/;
const SALT = /^(hydrochloride|hcl|hydrobromide|sodium|potassium|calcium|magnesium|sulfate|succinate|tartrate|maleate|mesylate|besylate|fumarate|citrate|acetate|phosphate|bitartrate|monohydrate|trihydrate|hyclate|pamoate|decanoate|enanthate|palmitate)$/;
const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** What a name is made of: generic names, a brand turned into its generics, without strength, form and salt. */
export function ingredients(name: string): string[] {
  let text = plain(name);
  for (const [brand, generic] of Object.entries(BRANDS)) if (` ${text} `.includes(` ${brand} `)) text = ` ${text} `.replace(` ${brand} `, ` ${generic} `).trim();
  const words = text.split(' ').filter((w) => w.length > 1 && !FORM.test(w));
  const drugs = words.filter((w) => !SALT.test(w));
  // "Potassium chloride" is a medication of its own; "losartan potassium" is losartan.
  return [...new Set(drugs.length && !(drugs.length === 1 && drugs[0] === 'chloride') ? drugs : words)];
}

const familiesOfDrug = (words: string[]) => FAMILIES.filter((f) => words.some((w) => f.members.includes(w)));
/** The families an allergy means: named as a family ("Sulfa", "NSAIDs"), or through the drug it names. */
function familiesOfAllergy(allergen: string): Family[] {
  const text = ` ${plain(allergen)} `;
  return FAMILIES.filter((f) => f.called.some((c) => text.includes(` ${c} `)) || familiesOfDrug(ingredients(allergen)).includes(f));
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
/**
 * Why this medication meets this allergy: nothing, the same name, the same family, or a family that can cross-react.
 * `why` is the sentence that follows the allergy, or empty when the names say it.
 */
export function meetsAllergy(name: string, allergen: string): { why: string } | null {
  const drug = ingredients(name); const said = ingredients(allergen);
  if (drug.some((w) => said.includes(w))) return { why: '' };
  const mine = familiesOfDrug(drug); const theirs = familiesOfAllergy(allergen);
  const same = mine.find((f) => theirs.includes(f)); const shown = capital(name.trim());
  if (same) return { why: `${shown} is ${same.one}.` };
  for (const [a, b, words] of CROSS) {
    const other = mine.find((f) => theirs.some((t) => (t.key === a && f.key === b) || (t.key === b && f.key === a)));
    if (other) return { why: `${shown} is ${other.one}, ${words.replace('with penicillins', other.key === 'penicillin' ? 'with cephalosporins' : 'with penicillins')}.` };
  }
  return null;
}

const GENERICS = new Set(Object.values(BRANDS).flatMap((g) => g.split(' ')));
/** Whether this list knows the name at all: a family, or a generic a brand stands for. What it does not know is compared by its name only. */
export const knownDrug = (name: string): boolean => { const words = ingredients(name); return familiesOfAllergy(name).length > 0 || words.some((w) => GENERICS.has(w)); };

/** Whether two names are the same medication: the same generics, whatever strength, form or brand. */
export function sameMedication(a: string, b: string): boolean {
  const x = ingredients(a); const y = ingredients(b);
  return x.some((w) => y.includes(w));
}
