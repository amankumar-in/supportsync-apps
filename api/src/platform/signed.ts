// What a person signed, or what has left, is not rewritten by any general way in: the list's "Edit field", the pencil on the page, an import or the API.
// All of them save through a record type's `beforeSave`, which asks `rewritten`.

const blank = (v: unknown) => v === null || v === undefined || v === '' || v === false || (Array.isArray(v) && !v.length);
const day = (v: unknown) => (v instanceof Date ? v.toISOString().slice(0, 10) : typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);
const plain = (v: unknown): string => JSON.stringify(v, (_k, x: unknown) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b))) : x));
const same = (a: unknown, b: unknown) => (blank(a) && blank(b)) || plain(a) === plain(b) || (day(a) !== null && day(a) === day(b));

/** The fields that a save would rewrite. `open` may always change; `once` may be filled while it is empty, such as the scan of a paper signature. */
export const rewritten = (next: Record<string, unknown>, existing: Record<string, unknown>, open: (key: string) => boolean, once: string[] = []): string[] =>
  Object.keys(next).filter((k) => next[k] !== undefined && !open(k) && !(once.includes(k) && blank(existing[k])) && !same(next[k], existing[k]));
