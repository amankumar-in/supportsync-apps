// Somebody writes in an open page while the app, or somebody else, changes the same record: the end of a visit writes its times into the note that is still open.
// What was typed is never lost for that, and what came meanwhile is not written over. Each value has three states: as the page knew it, as it stands now and as
// it was typed. Precedent: Google Docs and Notion, where changes of two places in one document stand side by side and only the same words ask.
export type Values = Record<string, unknown>;
const isMap = (v: unknown): v is Values => Boolean(v) && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Date);
/** The same value, however it is written: a time with its seconds, a day as a moment, keys in another order, nothing as null or an empty text. */
function plain(v: unknown): unknown {
  if (v instanceof Date) return plain(v.toISOString());
  if (typeof v === 'string') return /^\d{2}:\d{2}:00(\.0+)?$/.test(v) ? v.slice(0, 5) : /^\d{4}-\d{2}-\d{2}T00:00:00(\.0+)?Z$/.test(v) ? v.slice(0, 10) : v.replace(/\r\n/g, '\n').trim() || null;
  if (Array.isArray(v)) return v.length ? v.map(plain) : null;
  if (isMap(v)) { const kept = Object.keys(v).sort().map((k) => [k, plain(v[k])] as const).filter(([, x]) => x !== null); return kept.length ? Object.fromEntries(kept) : null; }
  return v ?? null;
}
const same = (a: unknown, b: unknown): boolean => JSON.stringify(plain(a)) === JSON.stringify(plain(b));

/** Sentences can stand under each other. A time, a title, a name or a value of a list cannot. */
const isProse = (v: string): boolean => /\n/.test(v) || (/\s/.test(v.trim()) && (v.trim().length > 60 || /[.!?]$/.test(v)));

/** One value out of three. `clash` names what both sides changed in ways that cannot stand together: only then does a person have to choose. */
export function meetValue(was: unknown, now: unknown, typed: unknown, path = ''): { value: unknown; clash: string[] } {
  if (same(now, was) || same(now, typed)) return { value: typed, clash: [] };
  if (same(typed, was)) return { value: now, clash: [] };
  if (isMap(typed) && (isMap(now) || now === null || now === undefined) && (isMap(was) || was === null || was === undefined)) {
    const [w, n] = [(was ?? {}) as Values, (now ?? {}) as Values]; const value: Values = {}; const clash: string[] = [];
    for (const key of new Set([...Object.keys(n), ...Object.keys(typed)])) { const one = meetValue(w[key], n[key], typed[key], path ? `${path}.${key}` : key); clash.push(...one.clash); if (one.value !== undefined && (key in typed || !same(one.value, null))) value[key] = one.value; }
    return { value, clash };
  }
  // Something was added at the end, such as the words of a session: it stands under what was typed.
  if (typeof typed === 'string' && typeof now === 'string') { const before = String(was ?? '').trim(); const added = now.trim().slice(before.length); if (now.trim().startsWith(before) && isProse(added)) return { value: [typed.trimEnd(), added.trim()].filter(Boolean).join('\n\n'), clash: [] }; }
  if (Array.isArray(typed) && Array.isArray(now)) { const before = Array.isArray(was) ? was : []; if (same(now.slice(0, before.length), before)) return { value: [...typed, ...now.slice(before.length).filter((x) => !typed.some((t) => same(t, x)))], clash: [] }; }
  return { value: typed, clash: [path] };
}
/** Everything a page sends, against the record as it stands. A field the page did not change is not in the answer, so the newer value stays. */
export function meetTyped(was: Values, now: Values, typed: Values): { values: Values; clash: string[] } {
  const values: Values = {}; const clash: string[] = [];
  for (const [key, value] of Object.entries(typed)) { if (!(key in was)) { values[key] = value; if (!same(now[key], value)) clash.push(key); continue; } if (same(value, was[key]) && !same(now[key], was[key])) continue; const one = meetValue(was[key], now[key], value, key); values[key] = one.value; clash.push(...one.clash); }
  return { values, clash };
}
