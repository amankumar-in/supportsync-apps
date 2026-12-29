import { refuseOtherPerson } from './tab-person.js';
import { nameInLog } from './safe-log.js';
import { assertTraineeStays } from '../platform/trainee-limits.js';
import { refuseWhileReadOnly } from '../modules/platform-console/read-only.js';
import type { SensitiveTag } from '../platform/sensitive.js';
import { dayIn } from './agency-date.js';
import { MORE_ROLES, OWN_MEMBERS, type Reach, type RolePart, together } from '../platform/staff-roles.js';
import { WITHIN_SQL, type Within } from '../platform/within.js';
import { createHash } from 'node:crypto';
import { cameFromElsewhere, otherSite } from './same-site.js';
import { insideHours, openGrant } from '../auth/access-hours.js';
import { passwordExpires } from '../auth/passwords.js';
import { factOf, signInLacks } from '../auth/devices.js';
import { checkSession } from '../auth/sessions.js';
import { fromNodeHeaders } from 'better-auth/node';
import type { FastifyRequest } from 'fastify';
import { auth } from '../auth/auth.js';
import { query } from '../db/client.js';
import { across, enterAgency, enterSupport, inAgency } from '../db/scope.js';
import { assistantScope, CLOSED_TO_ASSISTANT } from '../modules/assistant/scope.js';
import { heldPermissions, isCompanyAgency, moduleOfRoute, noteDenied, routeRefusal, type Why } from '../modules/platform-console/holdings.js';
import { assertNotOff, switchedOff } from '../modules/platform-console/switches.js';
import { SEAT_OUT } from '../modules/platform-console/usage.js';
import { withoutOff } from '../platform/features.js';
import { now } from './clock.js';
import { forbidden, HttpError, unauthenticated } from './errors.js';

declare module 'fastify' { interface FastifyRequest { /** The agency this request is about, once it is known: refusals are worded in its own words. */ ownAgency?: string; /** Somebody on the member website or a partner's page, for the entry of a refusal (platform/audit-requests.ts). */ outsider?: { agencyId: string; id: string; name: string; kind: 'member website' | 'partner page' }; /** Who is asking, for a refusal in the audit trail. */ staff?: { userId: string; userName: string; agencyId: string | null; role: string | null; session: string | null; sessionId: string; signedInAt?: Date | string; device?: string | null; /** The approval of an outside auditor: each page and list of theirs is an entry. */ auditor?: string; /** The number of a support access, when SupportSync staff ask. */ support?: string } } }
export interface SessionUser { id: string; name: string; email: string; image?: string | null }

/** A sentence sent in a header, which holds only plain letters, so it arrives encoded. */
const saidReason = (value: unknown): string | undefined => { try { return decodeURIComponent(String(value ?? '')).trim().slice(0, 500) || undefined; } catch { return undefined; } };

/** What the device's own clock said when it sent a change. The server's time decides; this one stands beside it in the audit trail. */
const deviceTime = (request: FastifyRequest): Date | null => { const at = new Date(String(request.headers['x-device-time'] ?? '')); return Number.isNaN(at.getTime()) || Math.abs(at.getTime() - Date.now()) > 400 * 86_400_000 ? null : at; };

export interface AgencyRow {
  id: string; name: string; slug: string; legal_name: string | null; npi: string | null; tax_id: string | null;
  timezone: string; phone: string | null; address: Record<string, string> | null;
  branding: { primaryColor?: string; logoUrl?: string; logoNamed?: boolean; appName?: string; secondColor?: string; iconUrl?: string; signInUrl?: string; emailHeader?: string }; settings: Record<string, unknown>; status: string;
}

export interface Ctx {
  user: SessionUser;
  agency: AgencyRow;
  membership: { id: string; role_id: string; team_id: string | null; title: string | null; credentials: string | null; preferences: Record<string, unknown> };
  role: { id: string; key: string; /** The standard role an agency's own role is a copy of: its limits hold for the copy too. */ based_on?: string | null; name: string; record_access: Reach; /** With more than one role: how far the person sees in one record type (`reachOf`). */ reach?: (object: string) => Reach; /** Every role held today. */ held?: Array<{ id: string; key: string; name: string; based_on?: string | null; permissions?: string[] }> };
  permissions: Set<string>;
  /** Why member records are closed to this person: they are not cleared to work with members. */ notCleared?: string | null;
  /** Permissions of the role that the agency's package, its status or an off switch took away, and why. */
  withheld?: Map<string, Why>;
  can: (permission: string) => boolean;
  ip: string;
  userAgent: string;
  /** SupportSync staff who look into a ticket with the agency's approval (platform-console/support-access.ts): they only read. `members`: only these, or null for all. */
  /** An outside auditor, with what the privacy officer approved (modules/compliance/auditors.ts). */
  auditor?: import('../platform/auditor-scope.js').AuditorScope;
  /** The members this person is, or acts for, on the member website: closed to them at work (PLAT-041). */
  ownMembers?: string[];
  /** The programs and sites this person is held to, beside their role (platform/within.ts). */
  within?: Within | null;
  /** Set for one figure of late work (modules/home/agency-totals.ts): tasks of the compliance and referral registers are counted, never read. */
  countsRegisterWork?: boolean;
  support?: { id: string; name: string; /** True: they work in Admin and see no member. */ setup?: boolean; members: string[] | null; tags: SensitiveTag[]; ends: Date };
  /** A system that calls the agency's API with a key (modules/developer). It never sees a tagged record or a code that gives one away. */
  api?: { keyId: string };
  /** The sign-in this request belongs to, when it came from a signed-in person. */
  sessionId?: string;
  /** Names the open browser window the request came from (clinical/pen.ts). */
  window?: string;
  /** The reason the person gave for going on in spite of a medication warning (modules/meds/safety.ts). */
  goAhead?: string;
  /** Something happened without this person: a booking page, the member website, a calendar feed. `user` is only whose work it becomes, and the record says that it came from here. */
  from?: string;
}

/** What works outside the agency's access hours: reading the hours and giving the reason. */
const HOURS_OPEN = ['/api/meta', '/api/me/access-hours', '/api/actions/start_after_hours_access'];
export const AGENCY_HEADER = 'x-agency-id';
/** What stays open while a person has not yet set up required two-step verification. */
const TWO_STEP_OPEN = ['/api/meta', '/api/me/', '/api/session', '/api/notifications'];
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (value: unknown): value is string => typeof value === 'string' && uuidPattern.test(value);

/** Who is signed in. The sessions and the limits of all the person's agencies are looked at, and nothing else is opened by it. */
export const requireUser = (request: FastifyRequest): Promise<SessionUser> => across('sign-in', () => signedIn(request));
/** The same behind a locked screen: only for unlocking it. */
export const requireUserLocked = (request: FastifyRequest): Promise<SessionUser> => across('sign-in', () => signedIn(request, true));
async function signedIn(request: FastifyRequest, locked = false): Promise<SessionUser> {
  if (cameFromElsewhere(request)) throw otherSite();
  const result = await auth.api.getSession({ headers: fromNodeHeaders(request.headers) });
  if (!result) throw unauthenticated();
  // A tab that was opened for somebody else goes no further (lib/tab-person.ts).
  refuseOtherPerson(request, result.user.id);
  const verdict = await checkSession(result.session, request.headers['x-activity-at'], request.headers['user-agent']);
  if (!verdict.ok && !(locked && verdict.code === 'session_locked')) throw new HttpError(verdict.code === 'session_locked' ? 423 : 401, verdict.code, verdict.message);
  request.staff = { userId: result.user.id, userName: result.user.name, agencyId: null, role: null, session: sessionMark(result.session.id), sessionId: result.session.id, signedInAt: result.session.createdAt };
  return result.user;
}
/** Names a sign-in in the audit trail without being of any use to sign in with. */
export const sessionMark = (id: string): string => createHash('sha256').update(id).digest('hex').slice(0, 16);

/** The signed-in person's access inside one agency. The web app names the agency in the x-agency-id header. */
export async function requireMember(request: FastifyRequest): Promise<Ctx> {
  const ctx = await across('sign-in', () => memberOf(request)); await refuseWhileReadOnly(request, ctx.agency.id);
  // From here on the database shows this request nothing but this agency.
  enterAgency(ctx.agency.id, ctx.user.id, { role: ctx.role.name, session: request.staff?.session ?? null, device: request.staff?.device ?? null, clock: deviceTime(request), ...(ctx.support ? { support: ctx.support.name } : {}) });
  // Support access that names its members: the database shows nobody else, whatever the code asks.
  if (ctx.support?.members) enterSupport(ctx.support.members);
  // Our own sales has no members, and no mistake in a query can show one: the database holds back every row about a member.
  if (isCompanyAgency(ctx.agency)) enterSupport([]);
  const goAhead = saidReason(request.headers['x-medication-reason']); if (goAhead) ctx.goAhead = goAhead;
  // Tagged records stay closed unless this request names what the person opened with a reason.
  if (request.headers['x-restricted-open'] || (request.query as Record<string, unknown> | undefined)?.restricted_open) await (await import('../platform/sensitive.js')).useOpening(ctx, request);
  return ctx;
}
async function memberOf(request: FastifyRequest): Promise<Ctx> {
  const user = await requireUser(request);
  const fromQuery = (request.query as Record<string, unknown> | undefined)?.agency;
  const header = request.headers[AGENCY_HEADER] ?? (typeof fromQuery === 'string' ? fromQuery : undefined);
  const agencyId = isUuid(header) ? header : undefined;

  const rows = await query<Record<string, unknown>>(
    `select m.id as m_id, m.role_id, m.team_id, m.title, m.credentials, m.preferences,
            r.key as r_key, r.name as r_name, r.record_access, r.permissions, r.based_on, m.access_ends_on, ${MORE_ROLES}, ${OWN_MEMBERS}, ${WITHIN_SQL}, (select f.device_id::text from session_fact f where f.session_id = ${agencyId ? '$3' : '$2'}) as device_id, row_to_json(a) as agency, ${SEAT_OUT} as seat_out
       from staff_account m join role r on r.id = m.role_id join agency a on a.id = m.agency_id
      where m.user_id = $1 and m.status = 'active' ${agencyId ? 'and m.agency_id = $2' : /* Our own sales is never where somebody lands without asking for it. */ `and a.settings->'platform'->>'company' is distinct from 'true'`}
      order by m.created_at asc limit 1`,
    [user.id, ...(agencyId ? [agencyId] : []), request.staff?.sessionId ?? null],
  );
  const row = rows[0];
  if (!row) {
    const s = agencyId ? await (await import('../modules/platform-console/support-access.js')).supportCtx(request, user, agencyId) : null;
    // Nobody visits our own sales as support: it opens by its own permission or not at all.
    if (s && !isCompanyAgency(s.agency)) { request.ownAgency = s.agency.id; nameInLog(request, s.agency.id, user.id); if (request.staff) request.staff.device = (await factOf(request.staff.sessionId)).device_id; const { permissions, withheld } = heldPermissions(s.agency, s.permissions, (await switchedOff('read_only', s.agency.id))?.message); return { ...s.ctx, agency: s.agency, permissions, withheld, can: (p) => permissions.has(p), ip: request.ip, sessionId: request.staff!.sessionId, userAgent: String(request.headers['user-agent'] ?? '').slice(0, 300) }; }
    throw agencyId ? forbidden('You are not a member of this agency.') : new HttpError(403, 'no_agency', 'Your account is not linked to an agency yet.');
  }
  const agency = row.agency as AgencyRow; request.ownAgency = agency.id; nameInLog(request, agency.id, user.id); if (request.staff) Object.assign(request.staff, { agencyId: agency.id, role: row.r_name, device: row.device_id });
  if (row.seat_out) throw new HttpError(403, 'no_seat', 'You have no seat in this agency. Your agency administrator can assign one.');
  if (agency.status === 'closed') throw new HttpError(403, 'agency_closed', 'This agency’s workspace is closed. Contact SupportSync.');
  // SupportSync's own sales opens to an Operator with the permission for it, and what they may do follows from that permission: the place and the role on its list open nothing.
  const sales = isCompanyAgency(agency) ? await (await import('../modules/platform-console/sales/door.js')).openSales(request, user.id) : null;
  if (sales) Object.assign(row, { r_key: sales.key, r_name: sales.name, permissions: sales.permissions, record_access: 'all', based_on: null, more_roles: [], within: null });
  const all = rolesOfRow(row, agency.timezone); if (request.staff) request.staff.role = all.roles.map((r) => r.name).join(', ');
  if (row.access_ends_on && String(row.access_ends_on) < dayIn(agency.timezone, now())) throw new HttpError(403, 'access_ended', 'Your access to this agency has ended. Your administrator can extend it.');
  // Work the assistant does for this person: their access without the restricted records, which never go to an AI provider.
  const held = heldPermissions(agency, all.permissions.filter((p) => !assistantScope() || !CLOSED_TO_ASSISTANT.includes(p)), (await switchedOff('read_only', agency.id))?.message);
  withoutOff(agency, held.permissions, held.withheld);
  assertTraineeStays(roleOfRow(row, all), request.url, user.id);
  // A person not yet cleared to work with members keeps their own pages and loses member records (workforce/clearance.ts).
  const { permissions, notCleared } = await (await import('../modules/workforce/clearance.js')).accessAfterClearance(agency, user.id, held.permissions); const withheld = held.withheld;
  const refused = routeRefusal(agency, request.method, request.url); if (refused) { noteDenied(agency.id, '', row.r_key as string, moduleOfRoute(request.url)); throw new HttpError(refused.code === 'not_in_package' ? 404 : 403, refused.code, refused.message); }
  if (/\/export(\/|\?|$)/.test(request.url) && !request.url.startsWith('/api/actions/')) await assertNotOff('exports', agency.id);
  // A passkey or two-step verification, as the agency requires it: until it is set up, only the screens needed to set it up work.
  const policy = await (await import('../modules/platform-console/two-step.js')).policyHere(agency as unknown as { settings: Record<string, unknown> });
  const settingUp = TWO_STEP_OPEN.some((path) => request.url.startsWith(path));
  const admin = ['setup.customize', 'setup.users', 'setup.roles', 'setup.agency'].some((p) => permissions.has(p));
  let viaSso = false;
  if (request.staff) {
    const fact = await factOf(request.staff.sessionId); const lacks = await signInLacks(policy, admin, user.id, fact, (user as SessionUser & { twoFactorEnabled?: boolean | null }).twoFactorEnabled === true, agency.id); viaSso = fact.method === 'sso';
    // The wrong way in opens nothing at all; a missing second step leaves the screens that set it up.
    if (lacks && (!settingUp || lacks.code === 'sso_needed' || lacks.code === 'sso_elsewhere')) throw new HttpError(403, lacks.code, lacks.message);
  }
  if (policy.passwordExpiryDays !== null && !settingUp && !viaSso) {
    const due = await passwordExpires(user.id);
    if (due && due <= now()) throw new HttpError(403, 'password_expired', 'Your password has expired. Change it in Settings › Password and security to continue.');
  }
  // Administrators are never held, so an agency cannot lock itself out.
  const hours = policy.accessHours;
  if (hours && !permissions.has('setup.users') && !hours.exemptUsers.includes(user.id) && !all.roles.some((r) => hours.exemptRoles.includes(r.id)) && !insideHours(hours, agency.timezone, now()) && !HOURS_OPEN.some((path) => request.url.startsWith(path)) && !(await openGrant(agency.id, user.id))) {
    throw new HttpError(403, 'outside_hours', 'Your agency does not allow access at this time.');
  }
  const auditors = await import('../modules/compliance/auditors.js'); const auditor = auditors.isAuditor({ key: row.r_key as string, based_on: row.based_on as string | null }) ? await inAgency(agency.id, () => auditors.auditorScope(request, { agency, user, role: roleOfRow(row, all) })) : null;
  return {
    ...(auditor ? { auditor } : {}),
    user,
    agency,
    membership: { id: row.m_id as string, role_id: row.role_id as string, team_id: row.team_id as string | null, title: row.title as string | null, credentials: row.credentials as string | null, preferences: (row.preferences ?? {}) as Record<string, unknown> },
    // An auditor is never treated as somebody who sees the whole agency.
    role: auditor ? { ...roleOfRow(row, all), record_access: 'own', reach: undefined } : roleOfRow(row, all),
    ownMembers: (row.own_members ?? []) as string[], within: (row.within ?? null) as Within | null,
    permissions,
    withheld,
    notCleared,
    can: (permission) => permissions.has(permission),
    ip: request.ip, sessionId: request.staff?.sessionId,
    userAgent: String(request.headers['user-agent'] ?? '').slice(0, 300),
    ...(typeof request.headers['x-window'] === 'string' ? { window: request.headers['x-window'].slice(0, 64) } : {}),
  };
}

/** All roles of a person put together, from a row with the columns of `role` and `MORE_ROLES`. */
export const rolesOfRow = (row: Record<string, unknown>, timezone: string) => together({ id: row.role_id as string, key: row.r_key as string, name: row.r_name as string, based_on: (row.based_on as string | null) ?? null, permissions: row.permissions as string[], record_access: row.record_access as Reach }, row.more_roles as RolePart[], timezone);
/** The main role names the person's work; the others only add to what they may do. */
export const roleOfRow = (row: Record<string, unknown>, all: ReturnType<typeof rolesOfRow>): Ctx['role'] => ({ id: row.role_id as string, key: row.r_key as string, based_on: (row.based_on as string | null) ?? null, name: row.r_name as string, record_access: row.within ? heldTo(all.record_access) : all.record_access, held: all.roles.map(({ id, key, name, based_on, permissions }) => ({ id, key, name, based_on: based_on ?? null, permissions })), ...(all.roles.length > 1 ? { reach: row.within ? (object: string) => heldTo(all.reach(object)) : all.reach } : {}) });
const heldTo = (reach: Reach): Reach => (reach === 'all' ? 'within' : reach);

/** Why this permission is missing: the agency's package, its status or an off switch when one of them took it, else the person's role. */
export function refusal(ctx: Ctx, permission: string, message?: string): HttpError {
  const why = ctx.withheld?.get(permission); if (!why) return forbidden(message); noteDenied(ctx.agency.id, permission, ctx.role.key); return new HttpError(why.code === 'not_in_package' ? 404 : 403, why.code, why.message);
}
export function assertCan(ctx: Ctx, permission: string): void {
  if (!ctx.can(permission)) throw refusal(ctx, permission);
}
/** For duties by law or contract: the person's role allows it, and only the package or a suspension took it away. An off switch still stops it. */
export const mayStill = (ctx: Ctx, permission: string): boolean => ctx.can(permission) || ['read_only', 'not_in_package', 'suspended'].includes(ctx.withheld?.get(permission)?.code ?? '');
/** The person doing this, or nobody when it is the system's own work. */
export const personId = (ctx: Ctx): string | null => (['system', 'system-automation'].includes(ctx.user.id) || ctx.api ? null : ctx.user.id);

/** Who a record says it was made by: the person, or where it came from when nobody of the staff did anything. A name of a helper is not kept in it. */
export const FROM = 'from:';
export const makerId = (ctx: Ctx): string => (ctx.from ? `${FROM}${/^(?!Member).*member website\)$/.test(ctx.from) ? 'Helper (member website)' : ctx.from}` : ctx.user.id);

export async function requirePlatformAdmin(request: FastifyRequest): Promise<SessionUser> {
  const user = await requireUser(request);
  const rows = await across('sign-in', () => query(`select 1 from platform_admin where user_id = $1`, [user.id]));
  if (!rows.length) throw forbidden('This area is for SupportSync staff.');
  return user;
}
