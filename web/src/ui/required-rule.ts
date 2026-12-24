/** A "required" rule that waits for the save, or for a value that is taken out again.
 *  The library reads a rule as one for text as soon as it holds more than `required` and its message, and would then refuse every date, number and list.
 *  `type: 'required'` asks only whether there is a value. */
export const waitsForSave = (r: Record<string, unknown>): Record<string, unknown> => ({ ...r, validateTrigger: 'onChange', ...(Object.keys(r).every((k) => k === 'required' || k === 'message') ? { type: 'required' } : {}) });
