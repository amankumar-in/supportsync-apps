/** What stands on screen and was not taken: a number its field does not allow (ui/number.tsx), or a date or time that could not be read or
 *  chosen (platform/pickers.tsx). A form refuses it with its own rule; this stands behind every other way of saving, such as a table, a box
 *  that saves when it is left, or a button of a dialog that asks no form (lib/api.ts). */
export interface WrongNumber { value: number | null; said: string }
const numbers = new Map<string, WrongNumber>();
export const holdNumber = (id: string, wrong: WrongNumber | null) => { if (wrong) numbers.set(id, wrong); else numbers.delete(id); };

const texts = new Map<string, { box: Element; said: string }>();
export const holdText = (id: string, box: Element | null, said: string | null) => { if (box && said) texts.set(id, { box, said }); else texts.delete(id); };

/** What was last pressed. A request that follows is taken to save what stands in the same dialog or panel, or on the page behind them. */
let pressed: Element | null = null;
if (typeof document !== 'undefined') for (const kind of ['pointerdown', 'keydown']) document.addEventListener(kind, (e) => { if (e.target instanceof Element) pressed = e.target; }, true);
const area = (at: Element | null) => (at?.isConnected ? at.closest('.ant-drawer, .ant-modal') : null) ?? null;

const carries = (body: unknown, value: number): boolean =>
  typeof body === 'number' ? body === value : typeof body === 'string' ? body.trim() !== '' && Number(body) === value
    : typeof body === 'object' && body !== null && Object.values(body).some((part) => carries(part, value));

export const wrongNumberIn = (body: unknown): string | null => {
  for (const { value, said } of numbers.values()) if (value !== null && carries(body, value)) return said;
  return null;
};

/** The sentence about what keeps this request back, or null. A date that was not taken is nowhere in the request, so it is found by where it stands. */
export function heldBack(body: unknown): string | null {
  const number = wrongNumberIn(body); if (number) return number;
  for (const { box, said } of texts.values()) if (box.isConnected && area(box) === area(pressed)) return said;
  return null;
}
