// The door to SupportSync's own sales. Our sales records live in a workspace of their own, but that workspace is not an agency anybody works at:
// a place on its staff list opens nothing. What opens it is an Operator account that holds a sales permission today, with the console's own second step,
// asked again at every request. What a person may do there follows from those permissions alone, never from a role kept in the workspace.
// Precedents: Shopify's Partner Dashboard beside a store's admin, and Stripe's internal tools beside its customers' dashboards.
import type { FastifyRequest } from 'fastify';
import { query } from '../../../db/client.js';
import { across, inAgency } from '../../../db/scope.js';
import { DEFAULT_ZONE, dayIn } from '../../../lib/agency-date.js';
import { badRequest, forbidden, HttpError, notFound } from '../../../lib/errors.js';
import { permissionsFor } from '../../../platform/default-roles.js';
import { assertConsoleAddress, consoleAudit, type Operator, OPERATOR_KEYS } from '../access.js';
import { secondStepLacks } from '../two-step.js';

export interface SalesRole { key: 'support_sync_sales' | 'support_sync_sales_manager'; name: string; permissions: string[] }

const none = { care: 'none', clinical: 'none', billing: 'none', compliance: 'none', workforce: 'none', setup: 'none', exchange: 'none', foster: 'none' } as const;
/** Works the pipeline: leads, organizations, contacts, opportunities, demos, tasks and mail. Takes no list out and changes no setting. */
const SALES = { key: 'support_sync_sales', name: 'SupportSync sales', description: '', recordAccess: 'all', groups: { ...none, crm: 'edit', work: 'edit', scheduling: 'edit', documents: 'edit', messaging: 'edit', reports: 'view' },
  special: ['reports.view', 'scheduling.cancel', 'scheduling.reschedule', 'scheduling.view_others', 'task.assign', 'task.complete', 'task.cancel'] } as const;
/** Also changes how sales works, deletes, and brings lists in and out. */
const MANAGER = { ...SALES, key: 'support_sync_sales_manager', name: 'SupportSync sales manager', groups: { ...SALES.groups, crm: 'full', work: 'full', scheduling: 'full', reports: 'edit' },
  special: [...SALES.special, 'reports.build', 'data.import', 'data.export', 'data.bulk_edit', 'data.restore', 'scheduling.manage_others', 'scheduling.override_conflicts', 'automation.build', 'setup.customize'] } as const;

/** Whatever the lists above come to, these never open here: people and their access, privacy, care, money and connections belong to an agency. */
const NEVER = /^(phi|offline|portal|intake|plan_form|notes|recordings|transcripts|billing|plan_files|eligibility|authorization|coverage|compliance|privacy|safety|address|dv|workforce|contracts|time|credentialing|training|foster|meds|orders|rx|resources|funding|grants|audit)\.|^(setup\.(agency|users|roles|integrations)|automation\.activate|messaging\.(members|spanish_review)|data\.(export_health|merge_members|approve_export|approve_disposal)|lead\.export_health|episode\.export_rows|document\.purge|forms\.(build|publish|assign))$/;
const of = (t: typeof SALES | typeof MANAGER): SalesRole => ({ key: t.key, name: t.name, permissions: permissionsFor(t as never).filter((p) => !NEVER.test(p)) });

/** What these Operator permissions come to in our own sales, or null when they open none of it. */
export const salesRole = (keys: readonly string[]): SalesRole | null => (!keys.includes('sales.work') ? null : of(keys.includes('sales.settings') ? MANAGER : SALES));

/** The areas our own sales works with. An address outside them does not answer there, so a page about members, care, money or staff stays shut even where it names no permission. */
const AREAS = new Set(['accessibility', 'actions', 'activity', 'announcements', 'approvals', 'assistant', 'calendar', 'chat', 'client-errors', 'crm', 'dashboards', 'data-exports', 'dictation', 'documents', 'duplicates', 'esign', 'form-drafts', 'home', 'imports', 'live', 'me', 'merges', 'messaging', 'meta', 'my-day', 'notifications', 'o', 'release-notes', 'reports', 'sales', 'search', 'session', 'status', 'tasks', 'views']);
const PAGES = new Set(['/api/setup/teams', '/api/setup/roles', '/api/setup/agency', '/api/setup-mark', '/api/workforce/directory', '/api/workforce/assignable', '/api/permissions/catalog']);
/** How people sign in to SupportSync is decided for Operators in the console, never by a setting of our sales. */
const SIGN_IN_ACTION = /identity_provider|sign_on|support_access/;
function assertSalesAddress(request: FastifyRequest): void {
  const route = request.routeOptions.url ?? ''; const [, api, area] = route.split('/');
  if (area === 'actions' && SIGN_IN_ACTION.test((request.params as { name?: string } | undefined)?.name ?? '')) throw notFound('Page');
  if (!(api === 'api' && area && AREAS.has(area)) && !route.startsWith('/api/setup/picklists') && !(PAGES.has(route) && request.method === 'GET')) throw notFound('Page');
}

/** Who may be in our own sales today. Refuses everyone else in the same words, whether or not they stand on its staff list. */
export async function openSales(request: FastifyRequest, userId: string): Promise<SalesRole> {
  assertConsoleAddress(request); assertSalesAddress(request);
  const [o] = await query<{ role: string; keys: string[] | null; scope: string | null; ends_on: string | null }>(`select a.role, o.keys, o.scope_agency_id as scope, o.ends_on::text from platform_admin a left join pc_operator o on o.user_id = a.user_id where a.user_id = $1`, [userId]);
  const live = o && !o.scope && !(o.ends_on && o.ends_on < dayIn(DEFAULT_ZONE)); const role = live ? salesRole(o.role === 'admin' ? Object.keys(OPERATOR_KEYS) : o.keys ?? []) : null;
  if (!role) throw forbidden('You are not a member of this agency.');
  const lacks = await secondStepLacks(userId, request.staff?.sessionId); if (lacks) throw new HttpError(403, 'console_step', lacks);
  return role;
}

/** Everybody whose Operator account opens our sales today, for lists of people. */
export async function salesTeam(): Promise<string[]> {
  return (await across('sign-in', () => query<{ user_id: string }>(`select a.user_id from platform_admin a left join pc_operator o on o.user_id = a.user_id where (a.role = 'admin' or 'sales.work' = any(coalesce(o.keys, '{}'))) and o.scope_agency_id is null and (o.ends_on is null or o.ends_on >= $1::date)`, [dayIn(DEFAULT_ZONE)]))).map((r) => r.user_id);
}

/** Opens Sales in the console: gives the person their line on its staff list, which only names them, and notes the first opening of a day. */
export async function enterSales(operator: Operator): Promise<{ id: string }> {
  const { companyAgency, joinCompany } = await import('./company.js'); const company = await companyAgency();
  if (!company) throw badRequest('Sales is not set up yet.');
  if (operator.scopeAgencyId) throw forbidden('Your Operator account is limited to one agency.');
  await inAgency(company.id, () => joinCompany(company.id, operator.user.id));
  const day = dayIn(DEFAULT_ZONE);
  if (!(await query(`select 1 from pc_audit where user_id = $1 and action = 'sales.open' and (at at time zone $2)::date = $3::date limit 1`, [operator.user.id, DEFAULT_ZONE, day])).length) await consoleAudit(operator, { action: 'sales.open', area: 'sales', summary: 'Opened Sales.' });
  return { id: company.id };
}
/** Of these people, the ones who work in our sales. */
export async function onlySales<T extends { id: string }>(people: T[]): Promise<T[]> { const team = new Set(await salesTeam()); return people.filter((p) => team.has(p.id)); }
