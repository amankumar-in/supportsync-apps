import * as Icons from '@ant-design/icons';
import type { ReactNode } from 'react';
import type { ObjectDef } from '../lib/types';
import { moduleNav, moduleRoutes } from '../modules/registry';

/** Record-type groups. Used by Admin (record types, roles) to sort record types; the menu itself is AREAS below. */
export const GROUPS: Array<{ key: string; label: string; icon: ReactNode }> = [
  { key: 'work', label: 'My work', icon: <Icons.CheckSquareOutlined /> },
  { key: 'crm', label: 'Relationships', icon: <Icons.ContactsOutlined /> },
  { key: 'care', label: 'Members and care', icon: <Icons.TeamOutlined /> },
  { key: 'scheduling', label: 'Scheduling', icon: <Icons.CalendarOutlined /> },
  { key: 'clinical', label: 'Clinical', icon: <Icons.MedicineBoxOutlined /> },
  { key: 'messaging', label: 'Messages', icon: <Icons.MessageOutlined /> },
  { key: 'documents', label: 'Documents', icon: <Icons.FolderOpenOutlined /> },
  { key: 'billing', label: 'Billing', icon: <Icons.DollarOutlined /> },
  { key: 'exchange', label: 'Plan data files', icon: <Icons.SwapOutlined /> },
  { key: 'compliance', label: 'Compliance', icon: <Icons.SafetyOutlined /> },
  { key: 'workforce', label: 'Workforce', icon: <Icons.IdcardOutlined /> },
  { key: 'reports', label: 'Reports', icon: <Icons.BarChartOutlined /> },
  { key: 'setup', label: 'Setup', icon: <Icons.SettingOutlined /> },
];

/** One screen inside an area. `object` makes it the record type's list (its own screen when it has one) and checks view permission. */
interface PageDef { label: string; path?: string; object?: string; permission?: string; also?: string[] }
interface AreaDef { key: string; label: string; icon: ReactNode; pages: PageDef[] }
interface AdminGroupDef { key: string; label: string; icon: ReactNode; description: string; pages: PageDef[] }

/** The main menu: ten areas for daily work. Each area's other screens show as tabs across the top of the page. */
const AREAS: AreaDef[] = [
  { key: 'home', label: 'Home', icon: <Icons.HomeOutlined />, pages: [{ label: 'Home', path: '/' }] },
  { key: 'inbox', label: 'Inbox', icon: <Icons.InboxOutlined />, pages: [
    { label: 'Messages', path: '/inbox' }, { label: 'Staff chat', path: '/chat' }, { label: 'Notifications', path: '/notifications' }, { label: 'Broadcasts', path: '/messages/broadcasts' },
  ] },
  { key: 'tasks', label: 'Tasks', icon: <Icons.CheckSquareOutlined />, pages: [{ label: 'Tasks', path: '/tasks', object: 'task' }, { label: 'Approvals', path: '/approvals' }] },
  { key: 'calendar', label: 'Calendar', icon: <Icons.CalendarOutlined />, pages: [
    { label: 'Calendar', path: '/calendar', permission: 'calendar_event.view' }, { label: 'Day sheet', path: '/calendar/day-sheet' }, { label: 'Waitlist', path: '/calendar/waitlist' },
    { label: 'Recall list', object: 'recall' }, { label: 'Booking pages', path: '/calendar/booking-pages' }, { label: 'Working hours and time off', path: '/calendar/availability' },
  ] },
  { key: 'members', label: 'Members', icon: <Icons.TeamOutlined />, pages: [{ label: 'Members', object: 'member' }, { label: 'Episodes', object: 'episode' }, { label: 'Authorizations', object: 'authorization' }] },
  { key: 'referrals', label: 'Referrals', icon: <Icons.ShareAltOutlined />, pages: [
    { label: 'Incoming', object: 'referral' }, { label: 'Outgoing', path: '/referrals-out', object: 'referral_out' }, { label: 'Leads', object: 'lead' }, { label: 'Lead capture forms', path: '/crm/lead-forms' },
  ] },
  { key: 'clinical', label: 'Clinical', icon: <Icons.MedicineBoxOutlined />, pages: [
    { label: 'Notes', path: '/notes', object: 'note' }, { label: 'Assessments', path: '/forms' }, { label: 'Completed forms', path: '/forms/responses' }, { label: 'Care plans', object: 'care_plan' },
    { label: 'Group sessions', object: 'group_session' }, { label: 'Transitions of care', path: '/clinical/hospital-follow-ups' }, { label: 'Supervision and review', path: '/supervision' },
    { label: 'Consents', object: 'consent' }, { label: 'E-prescribing', path: '/clinical/e-prescribing' },
  ] },
  { key: 'billing', label: 'Billing', icon: <Icons.DollarOutlined />, pages: [
    { label: 'Work queue', path: '/billing' }, { label: 'Charges', path: '/billing/charges' }, { label: 'Claims', path: '/billing/claims' }, { label: 'Batches', path: '/billing/batches' },
    { label: 'Remittances', path: '/billing/remittances' }, { label: 'Denials', path: '/billing/follow-up' }, { label: 'Eligibility', path: '/eligibility' }, { label: 'Overpayments', object: 'overpayment_case' },
    { label: 'Billing reports', path: '/billing/reports' },
  ] },
  { key: 'documents', label: 'Documents', icon: <Icons.FolderOpenOutlined />, pages: [{ label: 'Library', object: 'document' }, { label: 'Signature requests', object: 'signature_request' }, { label: 'Sent', object: 'document_send' }] },
  { key: 'reports', label: 'Reports', icon: <Icons.BarChartOutlined />, pages: [
    { label: 'Reports and dashboards', path: '/reports', also: ['/dashboards'] }, { label: 'Scheduled reports', path: '/reports/schedules' }, { label: 'ECM provider summary', path: '/reports/ecm-summary' },
  ] },
  { key: 'partners', label: 'Partners', icon: <Icons.ContactsOutlined />, pages: [
    { label: 'Organizations', object: 'organization' }, { label: 'Contacts', object: 'contact' }, { label: 'Opportunities', object: 'opportunity' }, { label: 'Campaigns', object: 'campaign' }, { label: 'Posts', object: 'marketing_post' },
  ] },
];

/** Admin: the organization's configuration, for administrators only, with its own menu (like Salesforce Setup or Google Admin). */
const ADMIN: AdminGroupDef[] = [
  { key: 'organization', label: 'Organization', icon: <Icons.BankOutlined />, description: 'Agency profile, programs, sites, users, teams and roles.', pages: [
    { label: 'Agency profile', path: '/setup/agency' }, { label: 'Programs', object: 'program' }, { label: 'Sites', object: 'site' }, { label: 'Users and teams', path: '/setup/users' }, { label: 'Roles and permissions', path: '/setup/roles' },
  ] },
  { key: 'scheduling', label: 'Scheduling', icon: <Icons.CalendarOutlined />, description: 'Scheduling rules, appointment types, rooms, holidays and shared calendars.', pages: [
    { label: 'Scheduling rules', path: '/admin/scheduling' }, { label: 'Appointment types', object: 'appointment_type' }, { label: 'Rooms and resources', object: 'schedule_resource' }, { label: 'Holidays', object: 'agency_holiday' }, { label: 'Calendars', path: '/o/calendar', object: 'calendar' },
  ] },
  { key: 'clinical', label: 'Clinical', icon: <Icons.MedicineBoxOutlined />, description: 'Form and note templates, the goal and action library.', pages: [
    { label: 'Forms and note templates', path: '/setup/forms' }, { label: 'Goal and action library', path: '/care-plans/library', object: 'care_plan_template' },
  ] },
  { key: 'billing', label: 'Billing', icon: <Icons.DollarOutlined />, description: 'Payers, contracts, service codes and billing rules.', pages: [
    { label: 'Billing rules', path: '/billing/setup' }, { label: 'Payers', object: 'payer' }, { label: 'Payer contracts', object: 'payer_contract' }, { label: 'Service codes', object: 'service_code' },
  ] },
  { key: 'documents', label: 'Documents', icon: <Icons.FolderOpenOutlined />, description: 'Document templates and required documents.', pages: [{ label: 'Document templates', object: 'document_template' }, { label: 'Required documents', object: 'document_requirement' }] },
  { key: 'communication', label: 'Communication', icon: <Icons.MessageOutlined />, description: 'Message templates, texting and email providers.', pages: [{ label: 'Message templates', path: '/messages/templates' }, { label: 'Texting and email', path: '/setup/messaging' }] },
  { key: 'automation', label: 'Automation', icon: <Icons.ApartmentOutlined />, description: 'Workflows, automation rules and approval processes.', pages: [
    { label: 'Workflows', path: '/setup/workflows' }, { label: 'Automation rules', path: '/setup/automation' }, { label: 'Approval processes', path: '/setup/approvals' },
  ] },
  { key: 'data', label: 'Data', icon: <Icons.DatabaseOutlined />, description: 'Record types and fields, picklists, health plan data files.', pages: [
    { label: 'Record types and fields', path: '/setup/objects' }, { label: 'Picklists', path: '/setup/lists' }, { label: 'Health plan data files', path: '/exchange', object: 'exchange_file' },
  ] },
  { key: 'security', label: 'Security and compliance', icon: <Icons.SafetyOutlined />, description: 'Audit trail, disclosure log and grants.', pages: [
    { label: 'Audit trail', path: '/setup/audit' }, { label: 'Disclosure log', object: 'disclosure' }, { label: 'Grants', object: 'grant' },
  ] },
];

/** Settings: each person's own preferences, for every role. */
export const SETTINGS_SECTIONS: Array<{ key: string; label: string; icon: ReactNode }> = [
  { key: 'profile', label: 'Profile', icon: <Icons.UserOutlined /> },
  { key: 'security', label: 'Password and security', icon: <Icons.LockOutlined /> },
  { key: 'notifications', label: 'Notifications', icon: <Icons.BellOutlined /> },
  { key: 'calendar', label: 'Calendar', icon: <Icons.CalendarOutlined /> },
  { key: 'signature', label: 'Signature', icon: <Icons.EditOutlined /> },
  { key: 'region', label: 'Language and region', icon: <Icons.GlobalOutlined /> },
  { key: 'appearance', label: 'Appearance', icon: <Icons.BgColorsOutlined /> },
  { key: 'accounts', label: 'Connected accounts', icon: <Icons.ApiOutlined /> },
];

export interface NavPage { key: string; label: string; path: string }
export interface NavArea { key: string; label: string; icon: ReactNode; path: string; pages: NavPage[]; prefixes: string[] }
export interface AdminGroup { key: string; label: string; icon: ReactNode; description: string; pages: NavPage[]; prefixes: string[] }

const norm = (p: string) => (p.startsWith('/') ? p : `/${p}`);
const routed = (path: string) => moduleRoutes().some((r) => { const rp = norm(r.path); return rp === path || (rp.endsWith('/*') && (path === rp.slice(0, -2) || path.startsWith(rp.slice(0, -1)))); });

/** Resolves a page to a path the person may open, or null. */
function resolve(page: PageDef, objects: ObjectDef[], can: (permission: string) => boolean): NavPage | null {
  const def = page.object ? objects.find((o) => o.key === page.object) : undefined;
  if (page.object && !def) return null;
  if (def && !can(`${def.key}.view`)) return null;
  if (page.permission && !can(page.permission)) return null;
  let path = page.path;
  if (path && path !== '/' && !path.startsWith('/o/') && !routed(path)) path = undefined;
  if (!path && def) path = def.route && routed(def.route) ? def.route : `/o/${def.key}`;
  if (!path) return null;
  const registered = moduleNav().find((n) => n.path === path);
  if (registered?.permission && !can(registered.permission)) return null;
  return { key: path, label: page.label, path };
}

const prefixesOf = (pages: NavPage[], defs: PageDef[], objects: ObjectDef[]) => [
  ...pages.map((p) => p.path),
  ...defs.flatMap((d) => d.also ?? []),
  ...defs.filter((d) => d.object).map((d) => `/o/${d.object}`),
  ...defs.map((d) => objects.find((o) => o.key === d.object)?.route).filter((r): r is string => Boolean(r)),
];

export function buildAreas(objects: ObjectDef[], can: (permission: string) => boolean): NavArea[] {
  return AREAS.map((area) => {
    const pages = area.pages.map((p) => resolve(p, objects, can)).filter((p): p is NavPage => p !== null);
    return { key: area.key, label: area.label, icon: area.icon, path: pages[0]?.path ?? '/', pages, prefixes: prefixesOf(pages, area.pages, objects) };
  }).filter((a) => a.pages.length > 0);
}

export function buildAdmin(objects: ObjectDef[], can: (permission: string) => boolean): AdminGroup[] {
  if (!isAdmin(can)) return [];
  return ADMIN.map((g) => {
    const pages = g.pages.map((p) => resolve(p, objects, can)).filter((p): p is NavPage => p !== null);
    return { key: g.key, label: g.label, icon: g.icon, description: g.description, pages, prefixes: prefixesOf(pages, g.pages, objects) };
  }).filter((g) => g.pages.length > 0);
}

/** Admin is for people who configure the agency. */
export const isAdmin = (can: (permission: string) => boolean) => ['setup.customize', 'setup.agency', 'setup.users', 'setup.roles'].some((p) => can(p));

const matches = (pathname: string, prefix: string) => (prefix === '/' ? pathname === '/' : pathname === prefix || pathname.startsWith(`${prefix}/`));

/** The longest prefix wins, so /calendar/waitlist belongs to the Waitlist tab, not Calendar. */
export function locate(pathname: string, areas: NavArea[], admin: AdminGroup[]): { kind: 'app' | 'admin' | 'settings'; area?: NavArea; group?: AdminGroup; page?: NavPage } {
  if (pathname === '/settings' || pathname.startsWith('/settings/') || pathname === '/account') return { kind: 'settings' };
  if (pathname === '/admin') return { kind: 'admin' };
  let best: { len: number; kind: 'app' | 'admin'; area?: NavArea; group?: AdminGroup } | null = null;
  for (const g of admin) for (const p of g.prefixes) if (matches(pathname, p) && (!best || p.length > best.len)) best = { len: p.length, kind: 'admin', group: g };
  for (const a of areas) for (const p of a.prefixes) if (matches(pathname, p) && (!best || p.length > best.len)) best = { len: p.length, kind: 'app', area: a };
  if (!best) return { kind: 'app' };
  const pages = best.area?.pages ?? best.group?.pages ?? [];
  const page = [...pages].sort((x, y) => y.path.length - x.path.length).find((p) => matches(pathname, p.path));
  return { kind: best.kind, area: best.area, group: best.group, page };
}
