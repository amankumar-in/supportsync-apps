/** Somebody's own words, in one pair of quotation marks, also when they were typed with marks of their own. */
export const quoted = (words: unknown): string => { const w = String(words ?? '').trim(); const inner = /^["“”][^"“”]*["“”]$/.test(w) ? w.slice(1, -1).trim() : w; return `“${inner}”`; };
