/** The number boxes on screen that hold something their field does not allow (ui/number.tsx). Nothing that carries such a number is
 *  sent: a form refuses it with its own rule, and this stands behind every other way of saving, such as a table or a box that saves
 *  when it is left (lib/api.ts). */
export interface WrongNumber { value: number | null; said: string }
const held = new Map<string, WrongNumber>();
export const holdNumber = (id: string, wrong: WrongNumber | null) => { if (wrong) held.set(id, wrong); else held.delete(id); };

const carries = (body: unknown, value: number): boolean =>
  typeof body === 'number' ? body === value : typeof body === 'string' ? body.trim() !== '' && Number(body) === value
    : typeof body === 'object' && body !== null && Object.values(body).some((part) => carries(part, value));

/** The sentence about the first such number that this request would send, or null. */
export function wrongNumberIn(body: unknown): string | null {
  for (const { value, said } of held.values()) if (value !== null && carries(body, value)) return said;
  return null;
}
