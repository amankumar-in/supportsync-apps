// Who may use the platform console, and the console's own append-only record of what they did.
// Operators are SupportSync's staff. An Operator account is never an account inside an agency, and an Operator
// has no standing access to any agency's member data (see support-access.ts for the time-limited exception).
import { auth } from '../../auth/auth.js';
import { fromNodeHeaders } from 'better-auth/node';
import { secondStepLacks } from './two-step.js';
import { usDays } from '../../lib/words.js';
import { DEFAULT_ZONE, dayIn } from '../../lib/agency-date.js';
import { createHash } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import { query, transaction } from '../../db/client.js';
import { across, enterOperator, enterWay } from '../../db/scope.js';
import { now } from '../../lib/clock.js';
import { requirePlatformAdmin, type SessionUser } from '../../lib/context.js';
import { forbidden, notFound } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import { registerDdl } from '../../platform/ddl.js';

registerDdl(
  `create table if not exists pc_operator (
     user_id text primary key, title text, keys text[] not null default '{}', scope_agency_id uuid, ends_on date,
     created_at timestamptz not null default now(), updated_at timestamptz not null default now())`,
  `create table if not exists pc_audit (
     id bigserial primary key, at timestamptz not null, user_id text, user_name text, action text not null, area text not null,
     agency_id uuid, target text, summary text not null, before jsonb, after jsonb, reason text, ip text,
     prev_hash text, hash text not null)`,
  `create index if not exists pc_audit_at_idx on pc_audit (at desc)`,
  `create index if not exists pc_audit_agency_idx on pc_audit (agency_id, at desc)`,
);

/** Separate keys, so duties can be split between people. The platform_admin role "admin" holds every key. */
export const OPERATOR_KEYS: Record<string, string> = {
  'sales.work': 'Manage the sales pipeline, tasks, and demo calendar',
  'sales.settings': 'Change sales stages, availability, email templates and assignment',
  'console.view': 'Read agencies, the catalog and operations, and change nothing',
  'tenants.manage': 'Create agencies, change their details and status',
  'entitlements.edit': 'Change packages and what an agency holds',
  'flags.change': 'Change feature flags and kill switches',
  'readiness.manage': 'Manage onboarding questionnaires, health plan readiness, and go-live checklists',
  'forms.map': 'Add health plan forms and map their fields',
  'forms.approve': 'Approve form maps and new editions, and take forms out of use',
  'golive.approve': 'Approve go-live for SupportSync',
  'production.switch': 'Switch production on for a health plan',
  'packs.manage': 'Export and install configuration packs',
  'imports.manage': 'Run data import and migration jobs',
  'support.request': 'Ask an agency for time-limited support access',
  'operations.manage': 'Publish announcements and release notes, and manage health alerts',
  'operators.manage': 'Add Operators and change their keys',
  'audit.view': 'Read and export the console audit trail',
};

export interface Operator { user: SessionUser; role: string; title: string | null; keys: Set<string>; scopeAgencyId: string | null; /** The agency's written request or order that a change follows. */ reference?: string; ip: string; userAgent: string; can: (key: string) => boolean }

/** With CONSOLE_HOST set, the console answers only the pages of its own address, never those of the agency app (CONS-001). */
export function assertConsoleAddress(request: FastifyRequest): void {
  const own = process.env.CONSOLE_HOST?.trim().toLowerCase(); if (!own) return;
  const from = String(request.headers.origin ?? request.headers.referer ?? ''); const host = URL.canParse(from) ? new URL(from).host.toLowerCase() : '';
  if (host !== own) throw notFound('Page');
}
/** Holds a permission about something else than our own sales. `console.view` is the one for somebody who only reads. */
export const worksOnAgencies = (o: Pick<Operator, 'keys'>): boolean => [...o.keys].some((k) => !k.startsWith('sales.'));
/** The pages of the console that are about the person who asks. Each of them answers with that person's own things only. */
const EVERYBODY = new Set(['/api/console/me', '/api/console/confirm', '/api/console/today', '/api/console/today/count', '/api/console/today/seen', '/api/console/today/brief']);

/** Signed-in SupportSync staff. Pass a key to require it; the refusal names the missing key in plain words. */
export async function requireOperator(request: FastifyRequest, key?: string, options: { beforeTwoStep?: boolean } = {}): Promise<Operator> {
  assertConsoleAddress(request);
  const operator = await across('sign-in', () => operatorOf(request, key));
  // A page that names no permission is about agencies, health plans or the platform: it opens to whoever works on those, not to somebody whose only work is our own sales (or nothing yet).
  if (!key && !worksOnAgencies(operator) && !EVERYBODY.has(request.routeOptions.url ?? '')) throw forbidden('Your Operator account does not open this page.');
  enterWay('console'); enterOperator();
  // Only the page that sets the second step up is answered without it.
  const lacks = options.beforeTwoStep ? null : await across('sign-in', () => secondStepLacks(operator.user.id, request.staff?.sessionId)); if (lacks) throw forbidden(lacks);
  return operator;
}
const referenceOf = (request: FastifyRequest): string | undefined => { const h = request.headers['x-request-reference']; if (typeof h !== 'string') return undefined; try { return decodeURIComponent(h).trim().slice(0, 120) || undefined; } catch { return undefined; } };
async function operatorOf(request: FastifyRequest, key?: string): Promise<Operator> {
  const user = await requirePlatformAdmin(request);
  const [row] = await query<{ role: string; title: string | null; keys: string[] | null; scope_agency_id: string | null; ends_on: string | null }>(
    `select a.role, o.title, o.keys, o.scope_agency_id, o.ends_on from platform_admin a left join pc_operator o on o.user_id = a.user_id where a.user_id = $1`, [user.id]);
  if (!row) throw forbidden('This area is for SupportSync staff.');
  if (row.ends_on && row.ends_on < dayIn(DEFAULT_ZONE)) throw forbidden('This Operator account has reached its end date.');
  const keys = new Set(row.role === 'admin' ? Object.keys(OPERATOR_KEYS) : row.keys ?? []);
  const operator: Operator = { user, role: row.role, title: row.title, keys, scopeAgencyId: row.scope_agency_id, ...(referenceOf(request) ? { reference: referenceOf(request) } : {}), ip: request.ip, userAgent: String(request.headers['user-agent'] ?? '').slice(0, 300), can: (k) => keys.has(k) };
  if (key && !keys.has(key)) throw forbidden(`Your Operator account does not have this permission: ${OPERATOR_KEYS[key] ?? key}.`);
  // Who is an Operator, and of what, concerns every agency.
  if (key === 'operators.manage' && operator.scopeAgencyId) throw forbidden('Your Operator account is limited to one agency.');
  return operator;
}

export interface Access { role: string; keys: string[]; scope_agency_id: string | null; ends_on: string | null }
/** What an Operator holds now, or null for somebody who is none. */
export async function accessOf(userId: string): Promise<Access | null> {
  const [row] = await query<Access>(`select a.role, coalesce(o.keys, '{}') as keys, o.scope_agency_id, o.ends_on::text from platform_admin a left join pc_operator o on o.user_id = a.user_id where a.user_id = $1`, [userId]);
  return row ?? null;
}
/**
 * Nobody gives out access they do not have themselves. What somebody already holds may stay or be taken away, but reaching more agencies
 * or lasting longer counts as giving all of it again. Precedents: Google Cloud IAM and AWS permission boundaries refuse the same.
 */
export function assertMayGive(by: Pick<Operator, 'role' | 'can'>, next: Access, had: Access | null): void {
  if (by.role === 'admin') return;
  if (next.role === 'admin') throw forbidden('Only an administrator can give administrator access.');
  const wider = !had || Boolean(had.scope_agency_id && had.scope_agency_id !== next.scope_agency_id) || Boolean(had.ends_on && (!next.ends_on || next.ends_on > had.ends_on));
  const lacks = next.keys.filter((k) => !by.can(k) && (wider || !had!.keys.includes(k)));
  if (lacks.length) throw forbidden(`You can only give permissions that you have yourself. You do not have: ${lacks.map((k) => OPERATOR_KEYS[k] ?? k).join('; ')}.`);
}
/** A link that opens somebody's account is handed only to an Operator who holds everything that account opens in the console. */
export async function assertMayOpen(by: Pick<Operator, 'role' | 'can'>, userId: string): Promise<void> {
  const them = await accessOf(userId); if (!them || by.role === 'admin') return;
  if (them.role === 'admin' || them.keys.some((k) => !by.can(k))) throw forbidden('This person has access in the console that you do not have. Ask an administrator to send the link.');
}

/** A contractor Operator scoped to one agency may only work on that agency. */
export function assertAgencyScope(operator: Operator, agencyId: string): void {
  if (operator.scopeAgencyId && operator.scopeAgencyId !== agencyId) throw forbidden('Your Operator account is limited to one agency, and this is a different one.');
}

export interface ConsoleAuditEntry { action: string; area: string; agencyId?: string | null; target?: string | null; summary: string; before?: unknown; after?: unknown; reason?: string | null; /** Plain words shown in the agency's own change history. Omit to keep the entry console-only. */ agencySummary?: string | null }

export const chainHash = (prev: string | null, body: string) => createHash('sha256').update(`${prev ?? ''}\n${body}`).digest('hex');

/** The same text for the same content: the database keeps an object's keys in an order of its own, so they are sorted here. */
export function canonical(value: unknown): string {
  const sorted = (v: unknown): unknown => (Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([k, x]) => [k, sorted(x)])) : v);
  return JSON.stringify(sorted(JSON.parse(JSON.stringify(value))));
}

/**
 * Writes one entry to the console's append-only, hash-chained audit trail. Entries are never edited or deleted.
 * When the action affects an agency, the same event is written in plain words to that agency's own change history.
 * Never put a member's name or member content in an entry.
 */
export async function consoleAudit(operator: Pick<Operator, 'user' | 'ip' | 'reference'> | null, given: ConsoleAuditEntry): Promise<void> {
  const asked = given.agencyId && operator?.reference ? `Request ${operator.reference}` : null; const entry = { ...given, reason: [given.reason, asked].filter(Boolean).join('. ') || null, summary: usDays(given.summary), agencySummary: given.agencySummary ? usDays(given.agencySummary) : given.agencySummary };
  // One writer at a time, so two entries never follow the same one.
  await transaction(async (q) => {
    await q(`select pg_advisory_xact_lock(hashtext('pc_audit'))`);
    const at = now();
    const [last] = await q<{ hash: string }>(`select hash from pc_audit order by id desc limit 1`);
    const body = canonical([at.toISOString(), operator?.user.id ?? null, entry.action, entry.area, entry.agencyId ?? null, entry.target ?? null, entry.summary, entry.before ?? null, entry.after ?? null, entry.reason ?? null]);
    await q(
      `insert into pc_audit (at, user_id, user_name, action, area, agency_id, target, summary, before, after, reason, ip, prev_hash, hash) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
      [at, operator?.user.id ?? null, operator?.user.name ?? 'System', entry.action, entry.area, entry.agencyId ?? null, entry.target ?? null, entry.summary,
        entry.before === undefined ? null : JSON.stringify(entry.before), entry.after === undefined ? null : JSON.stringify(entry.after), entry.reason ?? null, operator?.ip ?? null, last?.hash ?? null, chainHash(last?.hash ?? null, body)],
    );
  });
  if (entry.agencyId && entry.agencySummary) {
    await audit({ agencyId: entry.agencyId, userId: operator?.user.id ?? null, userName: operator ? `${operator.user.name} (SupportSync)` : 'SupportSync', action: 'platform', summary: entry.agencySummary, reason: entry.reason ?? null, ip: operator?.ip ?? null });
  }
}

/** Recomputes the chain and reports the first entry that does not match. */
export async function verifyConsoleAudit(): Promise<{ intact: boolean; entries: number; brokenAt: number | null }> {
  const rows = await query<{ id: number; at: Date; user_id: string | null; action: string; area: string; agency_id: string | null; target: string | null; summary: string; before: unknown; after: unknown; reason: string | null; prev_hash: string | null; hash: string }>(`select * from pc_audit order by id asc`);
  let prev: string | null = null;
  for (const row of rows) {
    const body = canonical([new Date(row.at).toISOString(), row.user_id, row.action, row.area, row.agency_id, row.target, row.summary, row.before ?? null, row.after ?? null, row.reason]);
    if (row.prev_hash !== prev || row.hash !== chainHash(prev, body)) return { intact: false, entries: rows.length, brokenAt: row.id };
    prev = row.hash;
  }
  return { intact: true, entries: rows.length, brokenAt: null };
}
