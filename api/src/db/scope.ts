// Whose rows the running code may reach. The database enforces it (db/isolation.ts); this file only says which agency, or which named way
// over all agencies, the current work is in. It follows the work through every await, timer and listener that the work starts.
import { AsyncLocalStorage } from 'node:async_hooks';

/** The only ways to read across agencies. A new one is a decision: name it here with its reason, and add it to test/platform/isolation.db.test.ts. */
export const WAYS = {
  'sign-in': 'Finding the person, their sessions and the agencies they work for, before an agency is chosen',
  public: 'Pages without a sign-in: a link, a form or a booking page finds its agency by its token or address',
  'connected-app': 'Apps and partner systems on /fhir, until the address names the agency',
  'member-website': 'Finding the member website account of a signed-in person, before its agency is known',
  console: 'SupportSync Operators, after their Operator account was checked',
  controls: 'Off switches, flags, packages, prices and failures of the server, which are kept for all agencies in one place',
  'audit-log': 'Writing an entry that belongs to no agency, or to another agency than the one at work',
  jobs: 'Background work that looks for what is due in all agencies',
  'start-up': 'What the server repairs or adds once when it starts',
  script: 'A script that a person runs by hand (src/scripts)',
  test: 'The set-up of a test, never the request it sends',
} as const;
export type Way = keyof typeof WAYS;

export interface Scope { agency: string | null; way: Way | null; /** Changing tables, at start-up only. */ owner?: boolean; /** Of one request: it may still find out which agency it is for. */ request?: boolean }

const current = new AsyncLocalStorage<Scope>();
let fallback: Way | null = null;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** For scripts and tests, which start without a request. The server never sets it, so work without a scope is refused there. */
export const setDefaultWay = (way: 'script' | 'test'): void => { fallback = way; };

export const scopeNow = (): Scope | null => current.getStore() ?? (fallback ? { agency: null, way: fallback } : null);

/** Work for one agency: the database shows and accepts only its rows. */
export function inAgency<T>(agencyId: string, run: () => T): T {
  if (!uuid.test(agencyId)) throw new Error('An agency is named by its ID');
  return current.run({ agency: agencyId, way: null }, run);
}
/** Work over all agencies, by one of the named ways. Keep what runs inside as small as the reason for it. */
export const across = <T>(way: Way, run: () => T): T => current.run({ agency: null, way }, run);
/** Creating and changing tables, with the account that owns them. Used by db/migrate.ts and platform/ddl.ts only; a test refuses other places. */
export const asOwner = <T>(run: () => T): T => current.run({ agency: null, way: null, owner: true }, run);

/** A request starts closed: until someone is recognized it reaches no agency at all. `way` is for addresses that have no sign-in. */
export const requestScope = (way: Way | null): Scope => ({ agency: null, way, request: true });
export const runScope = <T>(scope: Scope, run: () => T): T => current.run(scope, run);
/** The rest of this request belongs to this agency. Called where the person or the link was checked, never with an ID that was only sent along.
 *  Outside a request it changes nothing: a job names the agency with inAgency. */
export function enterAgency(agencyId: string): void {
  const at = current.getStore();
  if (!at?.request) return;
  if (!uuid.test(agencyId)) throw new Error('An agency is named by its ID');
  if (at.agency && at.agency !== agencyId) throw new Error('This work already belongs to another agency');
  at.agency = agencyId; at.way = null;
}
/** The rest of this request works over all agencies, after the check that allows it. */
export function enterWay(way: Way): void { const at = current.getStore(); if (at?.request) { at.agency = null; at.way = way; } }
