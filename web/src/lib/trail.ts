// The pages this person came through, so that "back" leads to where they came from. The names of records stay in memory, because they can be members.
// A reload keeps the addresses, without what was searched for, and the titles of the browser tab, which never name a person.
import { nameOf } from './title';
interface Stop { path: string; url: string; label: string | null; /** Its place in the browser's own history, so that the way back can be a real step back. */ at?: number }
const place = (): number | undefined => { const n = (window.history.state as { idx?: unknown } | null)?.idx; return typeof n === 'number' ? n : undefined; };
let stops: Stop[] = []; const names = new Map<string, string>(); const kinds = new Map<string, string>(); let read = false;
const KEY = 'supportsync.trail'; const WORDS = ['q', 'f'];
const withoutWords = (url: string) => { const [path, asked] = url.split('?'); const p = new URLSearchParams(asked); for (const k of WORDS) p.delete(k); return p.size ? `${path}?${p}` : path!; };
function load(): void { if (read) return; read = true; try { const kept = JSON.parse(sessionStorage.getItem(KEY) ?? '[]') as Stop[]; if (Array.isArray(kept)) stops = kept.filter((s) => typeof s?.path === 'string' && typeof s.url === 'string'); } catch { /* Nothing kept. */ } }
function keep(): void { try { sessionStorage.setItem(KEY, JSON.stringify(stops.map((s) => ({ path: s.path, url: withoutWords(s.url), label: kinds.get(s.path) ?? nameOf(s.path) ?? s.label, at: s.at })))); } catch { /* Private browsing: kept until the page is reloaded. */ } }
/** A page that is only a step on the way (a new record, a print view) is no place to go back to. */
const PASSING = /\/(new|start|edit|print|packet|face-sheet|activity-print|notes-report)(\/|$)/;

export function visit(path: string, search: string, label: string | null, replaced: boolean): void {
  load(); const stop: Stop = { path, url: path + search, label, at: place() }; const top = stops.at(-1);
  if (top?.path === path) stops[stops.length - 1] = stop;
  else if (stops.at(-2)?.path === path) { stops.pop(); stops[stops.length - 1] = stop; }
  else { if (replaced) stops.pop(); if (stops.at(-1)?.path === path) stops.pop(); stops.push(stop); }
  if (stops.length > 40) stops = stops.slice(-40);
  keep();
}
/** What a page calls itself, such as the name of the record. */
export const named = (path: string, name: string) => { names.set(path, name); };
/** What sort of record a page shows, such as "Contact": what is left of its name after a reload. */
export const sortOf = (path: string, kind: string) => { kinds.set(path, kind); };
export const forget = () => { stops = []; names.clear(); kinds.clear(); read = false; };
/** Somebody signs in: the pages of whoever was here before are gone. */
export const startOver = () => { forget(); try { sessionStorage.removeItem(KEY); } catch { /* Nothing kept. */ } };
/** The page this person was on before this one. */
export function cameFrom(path: string): { to: string; label: string; /** How many steps back in the browser's history that page stands, when it is known. */ steps?: number } | null {
  load(); const last = stops.at(-1); const before = last?.path === path ? stops.slice(0, -1) : stops.at(-2)?.path === path ? stops.slice(0, -2) : stops;
  for (const s of [...before].reverse()) { const label = names.get(s.path) ?? s.label; if (s.path !== path && label && !PASSING.test(s.path)) { const here = place(); return { to: s.url, label, steps: here !== undefined && s.at !== undefined && s.at < here ? here - s.at : undefined }; } }
  return null;
}
