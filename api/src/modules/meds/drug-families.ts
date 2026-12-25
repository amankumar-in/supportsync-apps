// Which medications are of one family, so that an allergy to penicillin is told for amoxicillin and a brand name for its generic.
// The families are drug classes as the WHO ATC index groups them; the one warning across families, penicillins with cephalosporins, is the
// cross-hypersensitivity warning that the FDA labeling of cephalosporins carries. This is not a drug database: interactions, conditions
// and dose ranges are not told from it, and a medication that is missing here is compared by its name only.

interface Family { key: string; /** As a sentence says it: "Amoxicillin is a penicillin." */ one: string; /** Words that name the whole family when an allergy is written. */ called: string[]; members: string[] }
const FAMILIES: Family[] = [
  { key: 'penicillin', one: 'a penicillin', called: ['penicillin', 'penicillins', 'pcn', 'pcns'], members: ['penicillin', 'amoxicillin', 'ampicillin', 'dicloxacillin', 'nafcillin', 'oxacillin', 'piperacillin', 'ticarcillin'] },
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
  { key: 'insulin', one: 'an insulin', called: ['insulin', 'insulins'], members: ['insulin', 'insulin_glargine', 'insulin_lispro', 'insulin_aspart', 'insulin_detemir', 'insulin_degludec', 'insulin_regular', 'insulin_nph'] },
  { key: 'benzodiazepine', one: 'a benzodiazepine', called: ['benzodiazepine', 'benzodiazepines', 'benzo', 'benzos'], members: ['alprazolam', 'lorazepam', 'clonazepam', 'diazepam', 'temazepam', 'chlordiazepoxide', 'oxazepam', 'midazolam', 'triazolam'] },
];
const CROSS: Array<[string, string, string]> = [['penicillin', 'cephalosporin', 'which can cross-react with penicillins (drug labeling)']];

/** Brand names, and short names, that stand for generics. */
const BRANDS: Record<string, string> = {
  augmentin: 'amoxicillin clavulanate', amoxil: 'amoxicillin', zosyn: 'piperacillin tazobactam', unasyn: 'ampicillin sulbactam', 'pen vk': 'penicillin', 'pen v': 'penicillin', veetids: 'penicillin', bicillin: 'penicillin',
  keflex: 'cephalexin', ancef: 'cefazolin', rocephin: 'ceftriaxone', omnicef: 'cefdinir', ceftin: 'cefuroxime', duricef: 'cefadroxil',
  bactrim: 'sulfamethoxazole trimethoprim', septra: 'sulfamethoxazole trimethoprim', 'smz tmp': 'sulfamethoxazole trimethoprim', 'smx tmp': 'sulfamethoxazole trimethoprim', 'tmp smx': 'sulfamethoxazole trimethoprim', 'tmp smz': 'sulfamethoxazole trimethoprim', azulfidine: 'sulfasalazine',
  zithromax: 'azithromycin', 'z pak': 'azithromycin', biaxin: 'clarithromycin', cipro: 'ciprofloxacin', levaquin: 'levofloxacin', avelox: 'moxifloxacin', vibramycin: 'doxycycline', cleocin: 'clindamycin', flagyl: 'metronidazole', macrobid: 'nitrofurantoin', diflucan: 'fluconazole',
  advil: 'ibuprofen', motrin: 'ibuprofen', aleve: 'naproxen', naprosyn: 'naproxen', toradol: 'ketorolac', voltaren: 'diclofenac', mobic: 'meloxicam', celebrex: 'celecoxib', indocin: 'indomethacin', excedrin: 'aspirin acetaminophen caffeine', ecotrin: 'aspirin', bayer: 'aspirin', asa: 'aspirin',
  'tylenol 3': 'acetaminophen codeine', 'tylenol 4': 'acetaminophen codeine', 'tylenol with codeine': 'acetaminophen codeine', tylenol: 'acetaminophen', paracetamol: 'acetaminophen', apap: 'acetaminophen',
  percocet: 'oxycodone acetaminophen', oxycontin: 'oxycodone', roxicodone: 'oxycodone', vicodin: 'hydrocodone acetaminophen', norco: 'hydrocodone acetaminophen', dilaudid: 'hydromorphone', duragesic: 'fentanyl', ultram: 'tramadol', suboxone: 'buprenorphine naloxone', subutex: 'buprenorphine', sublocade: 'buprenorphine', demerol: 'meperidine', 'ms contin': 'morphine', narcan: 'naloxone', vivitrol: 'naltrexone', revia: 'naltrexone', antabuse: 'disulfiram', campral: 'acamprosate', chantix: 'varenicline',
  lipitor: 'atorvastatin', zocor: 'simvastatin', crestor: 'rosuvastatin', pravachol: 'pravastatin', zestril: 'lisinopril', prinivil: 'lisinopril', vasotec: 'enalapril', cozaar: 'losartan', diovan: 'valsartan', norvasc: 'amlodipine', lopressor: 'metoprolol', 'toprol': 'metoprolol', tenormin: 'atenolol', coreg: 'carvedilol', inderal: 'propranolol',
  lasix: 'furosemide', hctz: 'hydrochlorothiazide', microzide: 'hydrochlorothiazide', aldactone: 'spironolactone', plavix: 'clopidogrel', coumadin: 'warfarin', jantoven: 'warfarin', eliquis: 'apixaban', xarelto: 'rivaroxaban', lanoxin: 'digoxin',
  glucophage: 'metformin', lantus: 'insulin glargine', basaglar: 'insulin glargine', toujeo: 'insulin glargine', humalog: 'insulin lispro', admelog: 'insulin lispro', novolog: 'insulin aspart', levemir: 'insulin detemir', tresiba: 'insulin degludec', humulin: 'insulin', novolin: 'insulin', glucotrol: 'glipizide', jardiance: 'empagliflozin', januvia: 'sitagliptin', ozempic: 'semaglutide', trulicity: 'dulaglutide',
  synthroid: 'levothyroxine', levoxyl: 'levothyroxine', prilosec: 'omeprazole', protonix: 'pantoprazole', pepcid: 'famotidine', zofran: 'ondansetron', colace: 'docusate', miralax: 'polyethylene glycol', 'milk of magnesia': 'magnesium hydroxide', deltasone: 'prednisone',
  ventolin: 'albuterol', proair: 'albuterol', proventil: 'albuterol', flovent: 'fluticasone', advair: 'fluticasone salmeterol', symbicort: 'budesonide formoterol', spiriva: 'tiotropium', singulair: 'montelukast', claritin: 'loratadine', zyrtec: 'cetirizine', benadryl: 'diphenhydramine',
  xanax: 'alprazolam', ativan: 'lorazepam', klonopin: 'clonazepam', valium: 'diazepam', restoril: 'temazepam', librium: 'chlordiazepoxide', ambien: 'zolpidem', buspar: 'buspirone', vistaril: 'hydroxyzine', atarax: 'hydroxyzine',
  prozac: 'fluoxetine', zoloft: 'sertraline', lexapro: 'escitalopram', celexa: 'citalopram', paxil: 'paroxetine', luvox: 'fluvoxamine', cymbalta: 'duloxetine', effexor: 'venlafaxine', pristiq: 'desvenlafaxine', wellbutrin: 'bupropion', zyban: 'bupropion', remeron: 'mirtazapine', desyrel: 'trazodone', elavil: 'amitriptyline', pamelor: 'nortriptyline',
  haldol: 'haloperidol', seroquel: 'quetiapine', zyprexa: 'olanzapine', risperdal: 'risperidone', abilify: 'aripiprazole', aristada: 'aripiprazole lauroxil', invega: 'paliperidone', geodon: 'ziprasidone', latuda: 'lurasidone', clozaril: 'clozapine', prolixin: 'fluphenazine', thorazine: 'chlorpromazine', cogentin: 'benztropine',
  lithobid: 'lithium', eskalith: 'lithium', depakote: 'valproic acid', divalproex: 'valproic acid', valproate: 'valproic acid', depakene: 'valproic acid', lamictal: 'lamotrigine', tegretol: 'carbamazepine', trileptal: 'oxcarbazepine', topamax: 'topiramate', keppra: 'levetiracetam', dilantin: 'phenytoin', neurontin: 'gabapentin', lyrica: 'pregabalin',
  adderall: 'amphetamine dextroamphetamine', ritalin: 'methylphenidate', concerta: 'methylphenidate', vyvanse: 'lisdexamfetamine', strattera: 'atomoxetine', aricept: 'donepezil', flexeril: 'cyclobenzaprine', lioresal: 'baclofen', minipress: 'prazosin', catapres: 'clonidine',
};
/** Generic names of common drugs that stand in no family and behind no brand above. */
const PLAIN_DRUGS = ['amlodipine', 'hydralazine', 'isosorbide', 'nitroglycerin', 'enoxaparin', 'heparin', 'allopurinol', 'colchicine', 'prednisolone', 'methylprednisolone', 'dexamethasone', 'hydrocortisone', 'tamsulosin', 'finasteride', 'oxybutynin', 'sumatriptan', 'meclizine', 'promethazine', 'metoclopramide', 'loperamide', 'senna', 'bisacodyl', 'lactulose', 'guaifenesin', 'dextromethorphan', 'pseudoephedrine', 'phenylephrine', 'ipratropium', 'levalbuterol', 'mometasone', 'triamcinolone', 'mupirocin', 'nystatin', 'acyclovir', 'valacyclovir', 'oseltamivir', 'hydroxychloroquine', 'methotrexate', 'levetiracetam', 'primidone', 'phenobarbital', 'ropinirole', 'pramipexole', 'carbidopa', 'levodopa', 'memantine', 'guanfacine', 'modafinil', 'nicotine', 'melatonin', 'thiamine', 'multivitamin', 'ferrous', 'zinc', 'glucagon', 'epinephrine', 'lidocaine', 'benzocaine', 'procaine', 'iodine', 'vancomycin', 'gentamicin', 'tobramycin', 'neomycin', 'linezolid', 'rifampin', 'isoniazid', 'contrast',
  'cholecalciferol', 'cyanocobalamin', 'folic_acid', 'valproic_acid', 'ascorbic_acid', 'mycophenolic_acid', 'calcium_carbonate', 'lithium_carbonate', 'sodium_bicarbonate', 'potassium_chloride', 'sodium_chloride', 'magnesium_hydroxide', 'aluminum_hydroxide', 'magnesium_oxide', 'magnesium_sulfate', 'fish_oil', 'castor_oil', 'mineral_oil', 'vitamin_a', 'vitamin_b', 'vitamin_b1', 'vitamin_b6', 'vitamin_b12', 'vitamin_c', 'vitamin_d', 'vitamin_e', 'vitamin_k', 'magnesium', 'potassium', 'calcium', 'iron', 'sodium', 'sulfate', 'citalopram', 'clavulanate', 'tazobactam', 'sulbactam', 'trimethoprim', 'caffeine', 'testosterone', 'estradiol', 'medroxyprogesterone', 'ergocalciferol', 'cerebyx', 'fosphenytoin', 'polyethylene', 'glycol', 'lauroxil'];
/** Allergies that are no drug: nothing is compared and nothing needs comparing by hand. */
const NON_DRUG = new Set(['peanut', 'peanuts', 'nut', 'nuts', 'tree', 'shellfish', 'fish', 'milk', 'dairy', 'lactose', 'egg', 'eggs', 'soy', 'wheat', 'gluten', 'sesame', 'strawberry', 'strawberries', 'latex', 'bee', 'wasp', 'stings', 'sting', 'venom', 'pollen', 'dust', 'mites', 'mold', 'dander', 'cat', 'dog', 'adhesive', 'tape', 'nickel', 'fragrance', 'food']);

/** Words that say the form, strength or way of a medication, or the salt it comes as: they are not what it is. */
const FORM = /^(\d.*|mg|mcg|g|ml|unit|units|iu|tablets?|tabs?|capsules?|caps?|chewable|solution|suspension|syrup|liquid|powder|elixir|injection|injectable|inj|pen|vial|flexpen|kwikpen|solostar|cream|ointment|gel|lotion|topical|patch|inhaler|inhalation|nebulizer|neb|diskus|drops?|spray|nasal|ophthalmic|otic|eye|ear|rectal|suppository|oral|sublingual|film|low|high|dose|strength|extra|daily|nightly|as|needed|the|for|and|of|with|to|extended|delayed|immediate|release|er|xr|xl|sr|dr|odt|hfa|drug|drugs|allergy|allergic|medication|medications|class|antibiotic|antibiotics)$/;
const SALT = /^(hydrochloride|hcl|hydrobromide|sodium|potassium|calcium|magnesium|sulfate|succinate|tartrate|maleate|mesylate|besylate|fumarate|citrate|acetate|phosphate|bitartrate|monohydrate|trihydrate|hyclate|pamoate|decanoate|enanthate|palmitate)$/;
/** Words that only name a medication together with the word before them ("folic acid"), or after them ("vitamin D"). */
const TAIL = new Set(['acid', 'oil', 'carbonate', 'bicarbonate', 'chloride', 'hydroxide', 'oxide']);
const HEAD = new Set(['vitamin', 'insulin']);
const GENERAL = new Set([...TAIL, 'vitamin']);
// "Acetaminofén" keeps its e: the mark is taken off the letter, the letter stays.
const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
// "Not penicillin": the word after "not" or "no" is what the person is not allergic to.
const affirmed = (s: string) => plain(s).replace(/\b(not|no) (?!known\b)[a-z0-9]+/g, ' ').replace(/ +/g, ' ').trim();

/** What a name is made of: generic names, a brand turned into its generics, without strength, form and salt. */
export function ingredients(name: string): string[] {
  let text = ` ${plain(name)} `;
  // Longest first, so that "Tylenol 3" is read before "Tylenol".
  for (const [brand, generic] of BY_LENGTH) if (text.includes(` ${brand} `)) text = text.replace(` ${brand} `, ` ${generic} `);
  const words = text.trim().split(' ').filter((w, i, all) => (w.length > 1 && !FORM.test(w)) || (w.length === 1 && all[i - 1] === 'vitamin'));
  const joined: string[] = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!; const next = words[i + 1];
    if ((HEAD.has(w) || TAIL.has(next ?? '')) && next) { joined.push(`${w}_${next === 'd3' ? 'd' : next}`); i++; } else joined.push(w);
  }
  const drugs = joined.filter((w) => !SALT.test(w));
  // "Magnesium sulfate" is a medication of its own; "losartan potassium" is losartan.
  return [...new Set(drugs.length || !joined.length ? drugs : [joined.join('_')])];
}
const BY_LENGTH = Object.entries(BRANDS).sort((a, b) => b[0].length - a[0].length);

/** Every generic name this list knows. */
const GENERICS = new Set([...PLAIN_DRUGS, ...FAMILIES.flatMap((f) => f.members), ...Object.values(BRANDS).flatMap((g) => ingredients0(g))]);
function ingredients0(generic: string): string[] { const words = generic.split(' '); return words[0] === 'insulin' && words[1] ? [`insulin_${words[1]}`] : TAIL.has(words[1] ?? '') ? [words.join('_')] : words; }
/** Every single word a name is made of, to tell a misspelled word from a known one. */
const VOCABULARY = new Set([...GENERICS].flatMap((g) => g.split('_')).concat(Object.keys(BRANDS).flatMap((b) => b.split(' ')), FAMILIES.flatMap((f) => f.called.flatMap((c) => c.split(' '))), [...NON_DRUG]).filter((w) => w.length > 2));

/** Edits from one word to another, two letters swapped counted once. */
function distance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0]![j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    d[i]![j] = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i]![j] = Math.min(d[i]![j]!, d[i - 2]![j - 2]! + 1);
  }
  return d[a.length]![b.length]!;
}
// Names of one class end alike and differ in front: saxagliptin is not a misspelled sitagliptin. Where both words carry
// the same ending, the part before it may differ by one letter only.
const STEMS = ['gliptin', 'gliflozin', 'glutide', 'sartan', 'statin', 'prazole', 'conazole', 'tidine', 'floxacin', 'cillin', 'mycin', 'cycline', 'azepam', 'azolam', 'dipine', 'triptan', 'setron', 'parin', 'xaban', 'olol', 'pril', 'vir'];
function otherOfClass(word: string, known: string): boolean {
  const stem = STEMS.find((t) => word.endsWith(t) && known.endsWith(t));
  return !!stem && distance(word.slice(0, -stem.length), known.slice(0, -stem.length)) > 1;
}
function nearest(word: string): string | null {
  let best: string | null = null; let at = word.length < 8 ? 2 : 3;
  for (const known of VOCABULARY) if (Math.abs(known.length - word.length) < at && known[0] === word[0] && !otherOfClass(word, known)) { const n = distance(word, known); if (n < at) { at = n; best = known; } }
  // "Cefalexin" for cephalexin: f and ph sound alike, and so the first letters may differ only there.
  if (!best && word.includes('f')) { const ph = word.replace('f', 'ph'); if (VOCABULARY.has(ph)) best = ph; }
  return best;
}
/** The known word that a word was most likely meant to be. */
function meant(word: string): string | null {
  if (word.length < 5 || VOCABULARY.has(word) || FORM.test(word) || SALT.test(word) || TAIL.has(word) || HEAD.has(word) || /^(tolerate[sd]?|tolerating|known|allergies|reaction)$/.test(word)) return null;
  const best = nearest(word); if (best) return best;
  // The Spanish name of a medication is the same word with a last letter: cefalexina, azitromicina, ibuprofeno.
  if (word.length > 6 && /[ao]$/.test(word)) { const bare = word.slice(0, -1); return VOCABULARY.has(bare) ? bare : nearest(bare); }
  return null;
}
/** The name with its misspelled words put right, or nothing when no word looks misspelled. */
export function didYouMean(name: string): string | null {
  const words = plain(name).split(' '); const put = words.map((w) => meant(w) ?? w);
  return put.some((w, i) => w !== words[i]) ? capital(put.join(' ')) : null;
}

const touches = (a: string, b: string) => a === b || (a.startsWith(`${b}_`) && !GENERAL.has(b)) || (b.startsWith(`${a}_`) && !GENERAL.has(a));
const familiesOfDrug = (words: string[]) => FAMILIES.filter((f) => words.some((w) => f.members.includes(w) || (f.key === 'insulin' && w.startsWith('insulin_'))));
/** The families an allergy means: named as a family ("Sulfa", "NSAIDs"), or through the drug it names. */
function familiesOfAllergy(allergen: string): Family[] {
  const text = ` ${affirmed(allergen)} `;
  return FAMILIES.filter((f) => f.called.some((c) => text.includes(` ${c} `)) || familiesOfDrug(ingredients(text)).includes(f));
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
function meets(name: string, allergen: string): { why: string } | null {
  const drug = ingredients(name); const said = ingredients(affirmed(allergen));
  // An allergy to "fish" is told for fish oil; one to "insulin" for every insulin.
  if (said.some((a) => drug.some((d) => touches(d, a) || (!GENERAL.has(a) && d.split('_').includes(a))))) return { why: '' };
  const mine = familiesOfDrug(drug); const theirs = familiesOfAllergy(allergen);
  const same = mine.find((f) => theirs.includes(f)); const shown = capital(name.trim());
  if (same) return { why: `${shown} is ${same.one}.` };
  for (const [a, b, words] of CROSS) {
    const other = mine.find((f) => theirs.some((t) => (t.key === a && f.key === b) || (t.key === b && f.key === a)));
    if (other) return { why: `${shown} is ${other.one}, ${words.replace('with penicillins', other.key === 'penicillin' ? 'with cephalosporins' : 'with penicillins')}.` };
  }
  return null;
}
/**
 * Why this medication meets this allergy: nothing, the same name, the same family, or a family that can cross-react.
 * `why` is the sentence that follows the allergy, or empty when the names say it. A misspelled name is read as what it most likely
 * means, and said so.
 */
export function meetsAllergy(name: string, allergen: string): { why: string } | null {
  const found = meets(name, allergen); if (found) return found;
  const [drug, said] = [didYouMean(name), didYouMean(allergen)];
  if (!drug && !said) return null;
  const read = meets(drug ?? name, said ?? allergen); if (!read) return null;
  const note = [said ? `"${allergen.trim()}" is read as ${said.toLowerCase()}.` : '', drug ? `"${name.trim()}" is read as ${drug.toLowerCase()}.` : ''].filter(Boolean).join(' ');
  return { why: [note, read.why].filter(Boolean).join(' ') };
}

/** Whether this list knows every part of the name. What it does not know is compared by its name only, and a person is told so. */
export const knownDrug = (name: string): boolean => {
  // A misspelled name that was read as a known one is compared like it, so it is not handed to a person as well.
  const text = affirmed(didYouMean(name) ?? name); if (!text) return false;
  if (FAMILIES.some((f) => f.called.some((c) => ` ${text} `.includes(` ${c} `)))) return true;
  const words = ingredients(text);
  return words.length > 0 && words.every((w) => GENERICS.has(w) || NON_DRUG.has(w) || w.startsWith('insulin_'));
};

/** Whether two names are the same medication: the same generics, whatever strength, form or brand. */
export function sameMedication(a: string, b: string): boolean {
  const x = ingredients(didYouMean(a) ?? a); const y = ingredients(didYouMean(b) ?? b);
  return x.some((w) => y.some((z) => touches(w, z)));
}

const listed = (s: string) => capital(s.replace(/_/g, ' '));
/** Names offered while somebody types: generics and brands, and for an allergy also the families and common other allergies. */
export function drugNames(forAllergy: boolean): string[] {
  const names = [...GENERICS].filter((g) => !['polyethylene', 'glycol', 'contrast', 'sulfate', 'sodium', 'lauroxil'].includes(g)).map(listed).concat(Object.keys(BRANDS).filter((b) => b.length > 3).map(capital));
  if (forAllergy) names.push('Penicillin', 'Sulfa', 'NSAIDs', 'Cephalosporins', 'Opioids', 'Statins', 'ACE inhibitors', 'Benzodiazepines', 'Macrolides', 'Latex', 'Peanuts', 'Shellfish', 'Eggs', 'Milk', 'Bee stings', 'Contrast dye', 'Adhesive tape');
  return [...new Set(names)].sort((a, b) => a.localeCompare(b));
}
