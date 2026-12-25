// What an agency has bought ("entitlements"). A package is a named, versioned list of modules stored as data;
// assigning it writes one grant per module onto agency.settings.entitlements. Buying something never makes it
// ready (readiness is separate), and a small set of safety and legal functions is in every package and cannot be removed.
// The word "plan" is never used for a package: a plan is always a health plan.
import { dayIn } from '../../lib/agency-date.js';
import { HttpError } from '../../lib/errors.js';
import { usDay } from '../../lib/words.js';

export interface CatalogEntry { key: string; name: string; description: string; neverGated?: boolean; scope: 'tenant' | 'cell' | 'seat' }

/** The module catalog. Keys are lower case; "module.capability" for finer keys. */
export const MODULE_CATALOG: CatalogEntry[] = [
  { key: 'core', name: 'Members, referrals and care records', description: 'Member records, referrals, episodes, organizations, contacts, tasks, roles, the audit trail and setup.', neverGated: true, scope: 'tenant' },
  { key: 'safety', name: 'Safety and privacy protections', description: 'Safety hold, confidential address, sensitive-record separation, consent recording and revocation, records requests, incidents, grievances, corrective actions, compliance duties, legal holds, the disclosure log and the staff-assisted path for every member action.', neverGated: true, scope: 'tenant' },
  { key: 'export', name: 'Full export of the agency’s own data', description: 'The agency can always take a full copy: records, documents, conversations, workflows, reports, roles and settings.', neverGated: true, scope: 'tenant' },
  { key: 'language_es', name: 'Spanish for staff and members', description: 'Spanish fixed text for staff and members.', neverGated: true, scope: 'tenant' },
  { key: 'crm', name: 'Relationships and outreach (CRM)', description: 'Leads, opportunities, campaigns and lead forms.', scope: 'tenant' },
  { key: 'scheduling', name: 'Calendar and scheduling', description: 'Calendars, appointments, availability, booking pages and reminders.', scope: 'tenant' },
  { key: 'clinical', name: 'Clinical documentation', description: 'Notes, assessments, screening tools, care plans and supervision.', scope: 'tenant' },
  { key: 'documents', name: 'Forms, documents and e-signature', description: 'Document library, templates, form filling, electronic signature and fax.', scope: 'tenant' },
  { key: 'messaging', name: 'Messaging', description: 'Secure messages, texts, email and broadcasts with consent checks.', scope: 'tenant' },
  { key: 'eligibility', name: 'Eligibility and authorizations', description: 'Coverage checks, authorization tracking and expiry alerts.', scope: 'tenant' },
  { key: 'billing', name: 'Billing and claims', description: 'Charges, claims, remittances, denials and payment posting.', scope: 'tenant' },
  { key: 'exchange', name: 'Plan data exchange', description: 'Member files, return files and outreach trackers exchanged with health plans.', scope: 'tenant' },
  { key: 'workflow', name: 'Workflows and automation', description: 'Workflow builder, deadlines, approvals and automation rules.', scope: 'tenant' },
  { key: 'reports', name: 'Reports and dashboards', description: 'Report builder, dashboards and scheduled reports.', scope: 'tenant' },
  { key: 'portal', name: 'Member website', description: 'The website for members: to-dos, messages, appointments, documents and records requests.', scope: 'tenant' },
  { key: 'portal.interfaces', name: 'Member website interfaces', description: 'Apps that members connect can open forms, book appointments, send messages, get visit links and read documents.', scope: 'tenant' },
  { key: 'compliance', name: 'Compliance tools', description: 'Policies, their versions and staff signatures.', scope: 'tenant' },
  { key: 'workforce', name: 'Workforce and grants', description: 'Credentials, training, time cards and grants.', scope: 'tenant' },
  { key: 'foster', name: 'Foster care', description: 'Homes, placements, court dates, visits, home training and placement statements.', scope: 'tenant' },
  { key: 'assistant', name: 'Assistant and AI writing', description: 'The chat beside every page, writing help and prepared drafts. Nothing it writes is used until you accept it.', scope: 'tenant' },
  { key: 'telehealth', name: 'Telehealth, recording and AI assistance', description: 'Video visits, recording and AI note help. Recording starts only with everyone’s consent.', scope: 'tenant' },
  { key: 'forms.statewide_prefill', name: 'Statewide form prefill', description: 'Prefill of statewide forms from verified facts.', scope: 'tenant' },
  { key: 'forms.plan_pack', name: 'Health plan form pack', description: 'Prefill of one health plan’s own forms. Offered only at readiness level 2 or higher.', scope: 'cell' },
  { key: 'route.electronic', name: 'Electronic submission route', description: 'Electronic sending for one health plan and program. Needs readiness level 3 and the production switch.', scope: 'cell' },
];

export const NEVER_GATED = MODULE_CATALOG.filter((m) => m.neverGated).map((m) => m.key);
export const catalogEntry = (key: string) => MODULE_CATALOG.find((m) => m.key === key);

export interface Grant { on: boolean; from?: string | null; to?: string | null; orderRef?: string | null; source?: 'package' | 'manual'; packageVersion?: string | null; reason?: string | null; /** Day the work left open at the end was finished. Until then an ended module stays open for it. */ closed?: string | null }
export interface Entitlements { packageKey?: string | null; packageVersion?: string | null; modules: Record<string, Grant>; /** A change that takes effect on a later day. Until then the agency keeps what it has. */ next?: (Omit<Entitlements, 'next'> & { from: string }) | null }

interface AgencyLike { settings?: Record<string, unknown> | null; status?: string }

export function entitlementsOf(agency: AgencyLike, today: string = dayIn((agency as { timezone?: string | null }).timezone)): Entitlements | null {
  let raw = agency.settings?.entitlements as Entitlements | undefined; if (raw?.next && raw.next.from <= today) raw = raw.next;
  return raw && typeof raw === 'object' && raw.modules && typeof raw.modules === 'object' ? raw : null;
}

export type EntitlementAnswer = { allowed: true; reason: 'never_gated' | 'granted' | 'legacy' } | { allowed: false; reason: 'not_in_package' | 'not_started' | 'ended' | 'unknown_key' };

/**
 * The one answer to "may this agency use this module today?".
 * - Never-gated keys are always allowed (they cannot be sold separately or removed).
 * - An unknown key is refused and is an engineering error, never treated as allowed.
 * - An agency created before entitlements existed (no entitlements on its settings) keeps everything it had.
 */
export function checkEntitlement(agency: AgencyLike, key: string, today: string = dayIn((agency as { timezone?: string | null }).timezone)): EntitlementAnswer {
  const entry = catalogEntry(key);
  if (!entry) return { allowed: false, reason: 'unknown_key' };
  if (entry.neverGated) return { allowed: true, reason: 'never_gated' };
  const entitlements = entitlementsOf(agency, today);
  if (!entitlements) return { allowed: true, reason: 'legacy' };
  const grant = entitlements.modules[key];
  if (grant && !grant.on && grant.to) return { allowed: false, reason: 'ended' };
  if (!grant || !grant.on) return { allowed: false, reason: 'not_in_package' };
  if (grant.from && grant.from > today) return { allowed: false, reason: 'not_started' };
  if (grant.to && grant.to < today) return { allowed: false, reason: 'ended' };
  return { allowed: true, reason: 'granted' };
}

/** Middleware-style check: `if (!agencyHas(ctx.agency, 'billing')) ...`. */
export const agencyHas = (agency: AgencyLike, key: string, today?: string): boolean => checkEntitlement(agency, key, today).allowed;

/** Throws the refusal the API returns for a module the agency does not hold: "not found", with a plain reason. */
export function requireEntitlement(agency: AgencyLike, key: string, today?: string): void {
  const answer = checkEntitlement(agency, key, today);
  if (answer.allowed) return;
  if (answer.reason === 'unknown_key') throw new Error(`Unknown entitlement key "${key}". Add it to the module catalog.`);
  throw new HttpError(404, 'not_in_package', `${notHeldWords(agency, key, today)}. Your agency administrator can ask SupportSync about it.`);
}
/** The day a module starts, where it is ordered and has not started. */
export const startsOn = (agency: AgencyLike, key: string, today?: string): string | null => (checkEntitlement(agency, key, today).reason === 'not_started' ? entitlementsOf(agency, today)!.modules[key]!.from ?? null : null);
/** Why a module is not there: it starts later, or it was not ordered. */
export function notHeldWords(agency: AgencyLike, key: string, today?: string): string {
  const name = catalogEntry(key)?.name ?? 'This feature'; const from = startsOn(agency, key, today); return from ? `${name} starts on ${usDay(from)}` : `${name} is not part of your agency’s package`;
}

/** Builds the grants a package gives. The never-gated floor is always added and can never be left out. */
export function grantsForPackage(input: { packageKey: string; version: string; modules: string[]; from: string; to?: string | null; orderRef?: string | null }): Entitlements {
  const unknown = input.modules.filter((m) => !catalogEntry(m));
  if (unknown.length) throw new HttpError(400, 'bad_request', `Unknown module: ${unknown.join(', ')}.`);
  const modules: Record<string, Grant> = {};
  for (const entry of MODULE_CATALOG) {
    if (entry.neverGated) modules[entry.key] = { on: true, from: input.from, source: 'package', packageVersion: input.version };
    else if (input.modules.includes(entry.key)) modules[entry.key] = { on: true, from: input.from, to: input.to ?? null, orderRef: input.orderRef ?? null, source: 'package', packageVersion: input.version };
  }
  return { packageKey: input.packageKey, packageVersion: input.version, modules };
}

/** A package edit that drops a never-gated key is refused, naming the key. */
export function assertFloorKept(modules: string[]): void {
  const missing = NEVER_GATED.filter((k) => !modules.includes(k));
  if (missing.length) throw new HttpError(400, 'bad_request', `Every package includes ${missing.map((k) => catalogEntry(k)!.name).join(', ')}. This cannot be removed.`);
}

/** The capability list the web app receives for menus. The server still decides on every call. */
export function capabilityList(agency: AgencyLike, today?: string): Array<{ key: string; name: string; allowed: boolean; reason: string }> {
  return MODULE_CATALOG.map((m) => { const a = checkEntitlement(agency, m.key, today); return { key: m.key, name: m.name, allowed: a.allowed, reason: a.reason }; });
}
