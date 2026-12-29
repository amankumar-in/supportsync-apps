// SupportSync's own sales has its home in the console, at /console/sales. It uses the pages of the CRM that every agency has, and none of what an agency has around them.
// The address decides when a page is loaded which of the two a tab is; going from one to the other loads the page anew, so a tab is never both. The workspace our sales
// records stand in is kept in this tab's memory only, apart from the agency a person works at (lib/api.ts), so that two tabs never mix them up.
export const SALES = '/console/sales';
const at = /^\/console\/sales(\/|$)/;
/** Whether this tab is Sales in the console. */
export const inSales = at.test(window.location?.pathname ?? '');
/** What stands before every address of the app in this tab. */
export const BASE = inSales ? SALES : '';
/** The address the browser needs for a page of this tab, where a link of the router is not used (a new window, a full load). */
export const address = (path: string): string => (path.startsWith('/') && !path.startsWith('//') ? `${BASE}${path}` : path);
/** The page on screen as the app names it, without what stands before it. */
export const pageHere = (): string => window.location.pathname.slice(BASE.length) || '/';

/** Pages that belong to nobody's sales: they stand at their own address. */
const OWN = /^\/(console|sign-in|choose|forgot-password|reset-password|my|sign|status|accessibility|invite|book|visit|demo|security)(\/|\?|#|$)/;
/** Where a link leads that leaves what this tab is, or null for a page of this tab. */
export function leavesTo(to: string): string | null {
  if (!inSales) return at.test(to) ? to : null;
  return at.test(to) || !OWN.test(to) ? null : to;
}
/** The same page as the router of this tab names it. */
export const local = (to: string): string => (inSales && at.test(to) ? to.slice(SALES.length) || '/' : to);

let company: string | null = null;
/** The workspace of our sales, as the server named it when Sales was opened. */
export const salesCompany = { get: () => company, set: (id: string) => { company = id; }, clear: () => { company = null; } };

/** A sign-in at Google or Microsoft for a calendar or a mailbox comes back to one address for everybody. Whoever left from Sales is sent on to Sales. */
const LEFT = 'supportsync.leftSales';
export const leaveFromSales = (): void => { if (inSales) sessionStorage.setItem(LEFT, '1'); };
export function comeBack(): boolean {
  if (inSales || window.location.pathname !== '/settings/accounts') return false; const was = sessionStorage.getItem(LEFT); sessionStorage.removeItem(LEFT);
  if (!was) return false; window.location.replace(`${SALES}${window.location.pathname}${window.location.search}`); return true;
}
/** Pages of the CRM that an older link or bookmark may name at the address of the agency app. */
export const SALES_PAGE = /^\/(o\/(opportunity|lead|organization|contact|campaign|crm_request|task|calendar_event)|crm|calendar|tasks|inbox)(\/|$)/;
