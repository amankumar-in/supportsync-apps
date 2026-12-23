// The pages this person came through, so that "back" leads to where they came from. Kept in memory only, never in the browser's storage, because the names can be members.
interface Stop { path: string; url: string; label: string | null }
let stops: Stop[] = []; const names = new Map<string, string>();
/** A page that is only a step on the way (a new record, a print view) is no place to go back to. */
const PASSING = /\/(new|start|edit|print|packet|face-sheet|activity-print|notes-report)(\/|$)/;

export function visit(path: string, search: string, label: string | null, replaced: boolean): void {
  const stop = { path, url: path + search, label }; const top = stops.at(-1);
  if (top?.path === path) stops[stops.length - 1] = stop;
  else if (stops.at(-2)?.path === path) { stops.pop(); stops[stops.length - 1] = stop; }
  else { if (replaced) stops.pop(); if (stops.at(-1)?.path === path) stops.pop(); stops.push(stop); }
  if (stops.length > 40) stops = stops.slice(-40);
}
/** What a page calls itself, such as the name of the record. */
export const named = (path: string, name: string) => { names.set(path, name); };
export const forget = () => { stops = []; names.clear(); };
/** The page this person was on before this one. */
export function cameFrom(path: string): { to: string; label: string } | null {
  const last = stops.at(-1); const before = last?.path === path ? stops.slice(0, -1) : stops.at(-2)?.path === path ? stops.slice(0, -2) : stops;
  for (const s of [...before].reverse()) { const label = names.get(s.path) ?? s.label; if (s.path !== path && label && !PASSING.test(s.path)) return { to: s.url, label }; }
  return null;
}
