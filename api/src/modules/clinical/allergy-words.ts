// One way to say a member's allergies, for every line that names them (the member's head, a note, an order, a dose, a paper): the worst first,
// and a life-threatening one says so beside its name. A screen or a paper that lists allergies asks here, so that none names the worst last.

/** From the worst to the mildest. An allergy whose severity nobody recorded stands before a mild one. */
export const ALLERGY_RANK = ['life_threatening', 'severe', 'moderate', 'unknown', 'mild'];
const at = (severity: unknown): number => { const i = ALLERGY_RANK.indexOf(String(severity ?? 'unknown')); return i < 0 ? ALLERGY_RANK.length : i; };

/** The same order in SQL, for a question that lists allergies itself. */
export const worstAllergySql = (alias = ''): string => `array_position(array['${ALLERGY_RANK.join("','")}'], coalesce(${alias ? `${alias}.` : ''}severity, 'unknown')), ${alias ? `${alias}.` : ''}allergen`;

/** The worst first; equal ones by name. */
export function worstAllergiesFirst<T extends { allergen?: unknown; severity?: unknown }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => at(a.severity) - at(b.severity) || String(a.allergen ?? '').localeCompare(String(b.allergen ?? '')));
}

/** "Sulfa (life-threatening)", "Latex (hives)", "Sulfa (life-threatening, hives)" with `reaction`. */
export function allergyName(a: { allergen?: unknown; severity?: unknown; reaction?: unknown }, withReaction = false): string {
  const beside = [String(a.severity ?? '') === 'life_threatening' ? 'life-threatening' : '', withReaction && a.reaction ? String(a.reaction) : ''].filter(Boolean);
  return `${String(a.allergen ?? '')}${beside.length ? ` (${beside.join(', ')})` : ''}`;
}
