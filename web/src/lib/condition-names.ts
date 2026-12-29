// What a condition is called on the pages of a member, in the words a person would use. The coded name stays in the entry's details and on everything that is sent or billed.
// Only a code that says nothing more than the plain name gets one: a diagnosis with a complication keeps its full words.
const EXACT: Record<string, string> = {
  'E11.9': 'Type 2 diabetes', 'E10.9': 'Type 1 diabetes', 'I10': 'High blood pressure', 'I50.9': 'Heart failure', 'J44.9': 'COPD', 'J45.909': 'Asthma', 'N18.9': 'Chronic kidney disease',
  'E78.5': 'High cholesterol', 'E66.9': 'Obesity', 'K21.9': 'Acid reflux', 'G47.33': 'Sleep apnea', 'F41.9': 'Anxiety', 'F41.1': 'Generalized anxiety', 'F03.90': 'Dementia', 'Z59.811': 'Risk of losing housing', 'Z59.00': 'Homelessness',
};
/** Depression says its kind and how bad it is in the coded name; on the page it is “Depression”. */
const STARTS: Array<[string, string]> = [['F32', 'Depression'], ['F33', 'Depression']];

export function conditionName(description: unknown, code?: unknown): string {
  const c = String(code ?? '');
  const plain = EXACT[c] ?? STARTS.find(([start]) => c.startsWith(start))?.[1];
  return plain ?? String(description ?? '').replace(/, unspecified\b/g, '');
}
