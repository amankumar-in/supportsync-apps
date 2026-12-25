// One way to say a member's allergies on every line that names them: the server sends them worst first (`clinical/allergy-words.ts`),
// and a life-threatening one says so beside its name.

type Allergy = Record<string, unknown>;

/** "Sulfa (life-threatening)". */
export const allergyName = (a: Allergy): string => `${String(a.allergen ?? '')}${String(a.severity ?? '') === 'life_threatening' ? ' (life-threatening)' : ''}`;

/** The first few by name, worst first as they came, and how many more. */
export function allergyWords(list: Allergy[], show = 3): string {
  const worst = [...list].sort((a, b) => Number(String(b.severity ?? '') === 'life_threatening') - Number(String(a.severity ?? '') === 'life_threatening'));
  return `${worst.slice(0, show).map(allergyName).filter(Boolean).join(', ')}${worst.length > show ? ` and ${worst.length - show} more` : ''}`;
}
