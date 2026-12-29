// The menu of the console, the same in Sales and in the rest of it. A place shows only with a permission that opens it.
import type { MenuArea } from '../ui/Frame';
import type { IconName } from '../ui/Icon';

type Item = { path: string; label: string; needs?: string; /** Not for an Operator of one agency. */ every?: true; /** What people also call it, for the search. */ words?: string; /** Used less than daily. */ more?: true };
interface Area { key: string; label: string; icon: IconName; /** Opened by a sales permission alone. Everything else is about agencies or the platform. */ sales?: true; pages: Item[] }
/** Six areas of work, so that a page is found by what it is for: what waits for you, selling to agencies, serving them, what they can buy, keeping it running, and SupportSync's own setup. */
export const AREAS: Area[] = [
  { key: 'home', label: 'Home', icon: 'home', sales: true, pages: [
    { path: '/console/today', label: 'Today', words: 'inbox to do brief' }, { path: '/console/approvals', label: 'Approvals', needs: '!sales' }, { path: '/console/playbooks', label: 'Playbooks', needs: '!sales' },
  ] },
  { key: 'sales', label: 'Sales', icon: 'partners', sales: true, pages: [
    { path: '/console/sales/o/opportunity', label: 'Pipeline', needs: 'sales.work', words: 'opportunities deals agencies we are selling to stages' }, { path: '/console/sales/o/lead', label: 'Leads', needs: 'sales.work', words: 'agency leads prospects' },
    { path: '/console/demos', label: 'Demos', needs: 'sales.work' }, { path: '/console/sales/renewals', label: 'Renewals', needs: 'sales.work', words: 'renewal change existing agency' }, { path: '/console/sales/crm/forecast', label: 'Forecast', needs: 'sales.work' },
    { path: '/console/sales/o/organization', label: 'Organizations', needs: 'sales.work' }, { path: '/console/sales/o/contact', label: 'Contacts', needs: 'sales.work' },
    { path: '/console/sales/tasks', label: 'Tasks', needs: 'sales.work', more: true }, { path: '/console/sales/calendar', label: 'Calendar', needs: 'sales.work', more: true }, { path: '/console/sales/inbox', label: 'Inbox', needs: 'sales.work', more: true },
    { path: '/console/sales/crm/activities', label: 'Activities', needs: 'sales.work', more: true }, { path: '/console/sales/o/crm_request', label: 'Requests', needs: 'sales.work', more: true }, { path: '/console/sales/o/campaign', label: 'Campaigns', needs: 'sales.work', more: true },
    { path: '/console/sales/documents', label: 'Documents', needs: 'sales.work', more: true }, { path: '/console/sales/reports', label: 'Reports', needs: 'sales.work', more: true },
    { path: '/console/demo-hours', label: 'Demo hours', needs: 'sales.settings', more: true }, { path: '/console/sales/admin/crm', label: 'Sales settings', needs: 'sales.settings', words: 'stages pipelines scoring forms', more: true },
  ] },
  { key: 'agencies', label: 'Agencies', icon: 'office', pages: [
    { path: '/console/agencies', label: 'All agencies' }, { path: '/console/requests', label: 'Requests', needs: 'tenants.manage|entitlements.edit|readiness.manage' }, { path: '/console/deletions', label: 'Deleted agencies', needs: 'tenants.manage' }, { path: '/console/support-access', label: 'Support access', needs: 'support.request' }, { path: '/console/onboarding', label: 'Onboarding' }, { path: '/console/readiness', label: 'Go-live' }, { path: '/console/migrations', label: 'Migrations', needs: 'imports.manage' },
    { path: '/console/people', label: 'Find a person', needs: 'tenants.manage|operations.manage' }, { path: '/console/signals', label: 'Agency signals' },
  ] },
  { key: 'catalog', label: 'Catalog', icon: 'tag', pages: [
    { path: '/console/packages', label: 'Packages' }, { path: '/console/packs', label: 'Setup packs', needs: 'packs.manage' }, { path: '/console/prices', label: 'Price book', needs: 'entitlements.edit' }, { path: '/console/guidance', label: 'Guidance' }, { path: '/console/plan-forms', label: 'Plan forms' }, { path: '/console/plan-file-layouts', label: 'Plan file layouts' },
    { path: '/console/plan-profiles', label: 'Plans and counties' }, { path: '/console/rule-changes', label: 'Rule changes' }, { path: '/console/starter-sets', label: 'Starter sets', needs: 'packs.manage' }, { path: '/console/drift', label: 'Differences', needs: 'packs.manage' },
    { path: '/console/states', label: 'States', every: true, words: 'expansion lookout opportunity' },
  ] },
  { key: 'operations', label: 'Operations', icon: 'vitals', pages: [
    { path: '/console/health', label: 'System health' }, { path: '/console/upkeep', label: 'Upkeep', needs: 'operations.manage' }, { path: '/console/incidents', label: 'Incidents' }, { path: '/console/accessibility', label: 'Accessibility reports' }, { path: '/console/controls', label: 'Controls' }, { path: '/console/services', label: 'Outside services' }, { path: '/console/release-notes', label: 'Release notes' }, { path: '/console/wording', label: 'Spanish wording' },
    { path: '/console/stuck-work', label: 'Stuck work', needs: 'operations.manage' }, { path: '/console/announcements', label: 'Announcements', needs: 'operations.manage' }, { path: '/console/proof', label: 'Proof and answers' },
  ] },
  { key: 'setup', label: 'Setup', icon: 'settings', pages: [
    { path: '/console/setup/onboarding', label: 'Onboarding template', needs: 'readiness.manage' }, { path: '/console/setup/readiness', label: 'Readiness setup', needs: 'readiness.manage' }, { path: '/console/operators', label: 'Operators', needs: 'operators.manage' }, { path: '/console/audit', label: 'Audit trail', needs: 'audit.view' },
    { path: '/console/team', label: 'Roles and cover', every: true, words: 'away vacation permissions risks' },
  ] },
];

/** What an Operator holds, as /api/console/me says it. */
export interface Holds { role: string; title: string | null; keys: string[]; scopeAgencyId: string | null }
/** Whether somebody's only work here is our own sales. */
export const onlySells = (o: Holds): boolean => o.role !== 'admin' && !o.keys.some((k) => !k.startsWith('sales.'));
const may = (o: Holds, needs?: string): boolean => !needs || (needs === '!sales' ? !onlySells(o) : needs.split('|').some((k) => o.keys.includes(k)));

/** The areas and pages of this Operator. The names of pages are their addresses. */
export function areasOf(o: Holds, fresh = 0): Array<MenuArea & { pages: Array<MenuArea['pages'][number] & { words: string }> }> {
  return AREAS.filter((a) => a.sales || !onlySells(o)).map((a) => ({ ...a, pages: a.pages.filter((p) => may(o, p.needs) && !(p.every && o.scopeAgencyId) && !(p.needs?.startsWith('sales.') && o.scopeAgencyId)).map((p) => ({ key: p.path, label: p.label, path: p.path, words: p.words ?? '', more: p.more })) }))
    .filter((a) => a.pages.length).map((a) => ({ key: a.key, label: a.label, icon: a.icon, pages: a.pages, path: a.pages[0]!.path, ...(a.key === 'home' ? { fresh } : {}) }));
}
/** The page of the menu that an address of the browser belongs to: the longest one that it begins with. */
export function standsIn(areas: MenuArea[], address: string): { area?: MenuArea; page?: MenuArea['pages'][number] } {
  const all = areas.flatMap((area) => area.pages.map((page) => ({ area, page }))).filter((x) => address === x.page.path || address.startsWith(`${x.page.path}/`)).sort((a, b) => b.page.path.length - a.page.path.length);
  return all[0] ?? (address.startsWith('/console/sales') ? { area: areas.find((a) => a.key === 'sales') } : {});
}
/** What a person is here, in the words of the menu. */
export const roleOf = (o: Holds): string => (o.role === 'admin' ? 'Administrator' : onlySells(o) && o.keys.length ? (o.keys.includes('sales.settings') ? 'Sales manager' : 'SupportSync sales') : o.title || 'SupportSync staff');
