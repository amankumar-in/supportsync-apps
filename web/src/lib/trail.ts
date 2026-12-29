// Where a page belongs, and the pages this person came through. The way back goes one level up (docs/design-rules.md, "The way back"): from a form to the
// place on the member that holds it, from there to the member's overview, from there to the list. It never swaps two pages for each other, because a level up is
// always nearer to the list. When that page is in the history already, the way back goes to it there, so that a list still has its search and its place; when it is
// not (a link in an email, a new tab), it opens in place of this page, so the browser's own button does not lead down again.
// One exception, a work queue: whoever opened this page from a list of work to do goes back to that list. A queue has no way back of its own.
// The names of records stay in memory, because they can be members. A reload keeps the addresses, without what was searched for.
import { BASE } from './sales-home';
import { nameOf } from './title';

export interface Crumb { to: string; label: string }
interface Stop { /** Its entry in the browser's history. */ at: number; path: string; url: string; /** The area the menu marked there. */ area?: string }
const entry = () => (window.history.state as { idx?: number } | null)?.idx ?? 0;
let stops: Stop[] = []; const names = new Map<string, string>(); const kinds = new Map<string, string>(); let read = false;
const KEY = `supportsync.trail${BASE}`; const WORDS = ['q', 'f', 'find'];
const withoutWords = (url: string) => { const [path, asked] = url.split('?'); const p = new URLSearchParams(asked); for (const k of WORDS) p.delete(k); return p.size ? `${path}?${p}` : path!; };
function load(): void { if (read) return; read = true; try { const kept = JSON.parse(sessionStorage.getItem(KEY) ?? '[]') as Stop[]; if (Array.isArray(kept)) stops = kept.filter((s) => typeof s?.path === 'string' && typeof s.url === 'string' && Number.isInteger(s.at)); } catch { /* Nothing kept. */ } }
function keep(): void { try { sessionStorage.setItem(KEY, JSON.stringify(stops.map((s) => ({ ...s, url: withoutWords(s.url) })))); } catch { /* Private browsing: kept until the page is reloaded. */ } }

/** A page is on screen. The list holds what stands before it in the browser's history, entry by entry, and nothing else: what was left with the way back is gone from it. */
export function visit(path: string, search: string): void {
  load(); const at = entry(); const area = stops.find((s) => s.at === at && s.path === path)?.area; stops = stops.filter((s) => s.at < at); stops.push({ at, path, url: path + search, area }); if (stops.length > 60) stops = stops.slice(-60); keep();
}
/** The menu marks this area while the page is on screen. */
export function stoodIn(path: string, area: string | undefined): void { const last = stops.at(-1); if (last?.path !== path || last.area === area) return; last.area = area; keep(); }
/** The page this person came from, and the area the menu marked there. */
export function cameFrom(path: string): { path: string; area?: string } | null { load(); const now = entry(); return stops.findLast((s) => s.at < now && s.path !== path) ?? null; }
/** What a page calls itself, such as the name of the record. */
export const named = (path: string, name: string) => { names.set(path, name); };
export const nameFor = (path: string): string | null => names.get(path) ?? null;
/** What sort of record a page shows, such as "Contact": what is left of its name after a reload. */
export const sortOf = (path: string, kind: string) => { kinds.set(path, kind); };
export const forget = () => { stops = []; names.clear(); kinds.clear(); read = false; };
/** Somebody signs in: the pages of whoever was here before are gone. */
export const startOver = () => { forget(); try { sessionStorage.removeItem(KEY); } catch { /* Nothing kept. */ } };

/** Lists of work that people go through one by one: back from what was opened there is back to the list. None of them has a way back of its own. */
const QUEUES: Array<[RegExp, string]> = [
  [/^\/tasks$/, 'Tasks'], [/^\/inbox$/, 'Inbox'], [/^\/calendar$/, 'Calendar'], [/^\/authorizations$/, 'Authorizations'], [/^\/member-todos$/, 'Member to-dos'], [/^\/supervision$/, 'Supervision'],
  [/^\/referrals$/, 'Referrals'], [/^\/referrals-out$/, 'Outgoing referrals'], [/^\/county-referrals$/, 'County referrals'], [/^\/notes$/, 'Notes'], [/^\/forms$/, 'Assessments'], [/^\/documents$/, 'Documents'], [/^\/documents\/prior-system$/, 'Prior system records'],
  [/^\/orders$/, 'Orders'], [/^\/medications$/, 'Medications'], [/^\/prescriptions$/, 'Prescriptions'], [/^\/eligibility$/, 'Eligibility'], [/^\/clinical\/(outside-records|hospital-follow-ups|pregnancies)$/, 'Follow-up'], [/^\/duplicates$/, 'Duplicates'],
  [/^\/compliance$/, 'Compliance'], [/^\/billing\/(charges|claims|follow-up|remittances|member-accounts|fixes)$/, 'Billing'], [/^\/member-groups\/[^/]+$/, 'Group'], [/^\/foster-care$/, 'Foster care'],
];
export const isQueue = (path: string) => QUEUES.some(([p]) => p.test(path));

/** The part of an address that says which page it is: for a record with places (?tab=) the place counts, everything else (a search, a filter) is how the page was left. */
const place = (url: string) => { const [path, asked] = url.split('?'); const p = new URLSearchParams(asked); return `${path}|${p.get('tab') ?? ''}|${p.get('sub') ?? ''}`; };
const lists = (url: string) => !/[?&](tab|sub)=/.test(url);

export interface Up extends Crumb { /** How many entries back in the browser's history the page stands, when it is there. */ back?: number; /** The person came from a list of work, which now stands in place of the page's parents. */ queue?: boolean }
/** One level up from this page. `parent` is the page it belongs to. */
export function levelUp(path: string, parent: Crumb): Up {
  load(); const now = entry(); const before = stops.filter((s) => s.at < now);
  // The entry before this page, past the other places of the same page.
  const from = [...before].reverse().find((s) => s.path !== path);
  if (from && isQueue(from.path) && from.path !== parent.to.split('?')[0]) return { to: from.url, label: names.get(from.path) ?? nameOf(from.path) ?? QUEUES.find(([p]) => p.test(from.path))![1], back: now - from.at, queue: true };
  const want = place(parent.to); const [parentPath] = parent.to.split('?');
  // A list is the same page whatever is searched or filtered in it. A record's overview is not the same page as one of its places.
  const same = [...before].reverse().find((s) => s.path === parentPath && (/^\/o\/[^/]+\/[^/]+$/.test(parentPath!) || !lists(parent.to) ? place(s.url) === want : true));
  return same ? { to: same.url, label: parent.label, back: now - same.at } : parent;
}
