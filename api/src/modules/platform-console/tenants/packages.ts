// Packages: a named, versioned list of modules. Editing a package makes a new version; agencies keep the version they have
// until someone moves them. No prices are kept here: they are on the signed order.
import { query } from '../../../db/client.js';
import { now } from '../../../lib/clock.js';
import { DEFAULT_ZONE, dayIn } from '../../../lib/agency-date.js';
import { badRequest, notFound } from '../../../lib/errors.js';
import { registerDdl } from '../../../platform/ddl.js';
import { slug } from '../../../platform/registry.js';
import { consoleAudit, type Operator } from '../access.js';
import { assertFloorKept, catalogEntry, grantsForPackage, MODULE_CATALOG, NEVER_GATED, type Entitlements } from '../entitlements.js';
import { loadAgency } from '../tenant-info.js';

registerDdl(`create table if not exists pc_package (key text not null, version integer not null, name text not null, description text, modules text[] not null, active boolean not null default true, created_at timestamptz not null, created_by_name text, primary key (key, version))`);

export interface PackageRow { key: string; version: number; name: string; description: string | null; modules: string[]; active: boolean; created_at: Date | null; created_by_name: string | null; agencies?: number }
/** Everything the platform has. It exists before anyone defines a package, so the first agency can be created. */
const FULL: PackageRow = { key: 'full', version: 1, name: 'Full platform', description: null, modules: MODULE_CATALOG.filter((m) => m.scope === 'tenant').map((m) => m.key), active: true, created_at: null, created_by_name: null };

export async function listPackages(): Promise<PackageRow[]> {
  const rows = await query<PackageRow>(`select distinct on (key) * from pc_package order by key, version desc`);
  const all = rows.some((r) => r.key === 'full') ? rows : [FULL, ...rows];
  const used = await query<{ key: string; n: number }>(`select settings->'entitlements'->>'packageKey' as key, count(*)::int as n from agency where settings->'entitlements'->>'packageKey' is not null group by 1`);
  return all.map((p) => ({ ...p, agencies: used.find((u) => u.key === p.key)?.n ?? 0 })).sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name));
}
export async function getPackage(key: string): Promise<PackageRow> {
  const found = (await listPackages()).find((p) => p.key === key);
  if (!found) throw notFound('Package');
  return found;
}

export async function savePackage(key: string | null, input: { name: string; description?: string | null; modules: string[]; active?: boolean }, operator: Operator): Promise<{ key: string; version: number }> {
  if (!input.name.trim()) throw badRequest('Name is required.');
  const modules = [...new Set([...NEVER_GATED, ...input.modules])];
  const unknown = modules.filter((m) => !catalogEntry(m));
  if (unknown.length) throw badRequest(`Unknown module: ${unknown.join(', ')}.`);
  assertFloorKept(modules);
  const existing = key ? await getPackage(key) : null;
  const id = key ?? slug(input.name);
  if (!key && (await listPackages()).some((p) => p.key === id)) throw badRequest('A package with this name already exists.');
  const version = existing ? existing.version + 1 : 1;
  await query(`insert into pc_package (key, version, name, description, modules, active, created_at, created_by_name) values ($1,$2,$3,$4,$5,$6,$7,$8)`, [id, version, input.name.trim(), input.description?.trim() || null, modules, input.active !== false, now(), operator.user.name]);
  await consoleAudit(operator, { action: 'package.save', area: 'entitlements', target: id, summary: `Package "${input.name.trim()}" saved as version ${version}.`, before: existing?.modules, after: modules });
  return { key: id, version };
}

export async function assignPackage(agencyId: string, input: { packageKey: string; from?: string | null; to?: string | null; orderRef?: string | null; reason?: string | null }, operator: Operator): Promise<void> {
  const agency = await loadAgency(agencyId);
  const pack = await getPackage(input.packageKey);
  const before = agency.settings.entitlements as Entitlements | undefined;
  if (before && !input.reason?.trim()) throw badRequest('Reason is required.');
  const from = input.from || dayIn(DEFAULT_ZONE);
  if (input.to && input.to < from) throw badRequest('The end date must be after the start date.');
  const grants = grantsForPackage({ packageKey: pack.key, version: String(pack.version), modules: pack.modules.filter((m) => catalogEntry(m)?.scope === 'tenant'), from, to: input.to ?? null, orderRef: input.orderRef ?? null });
  await query(`update agency set settings = jsonb_set(settings, '{entitlements}', $2::jsonb), updated_at = $3 where id = $1`, [agencyId, JSON.stringify(grants), now()]);
  await consoleAudit(operator, { action: 'package.assign', area: 'entitlements', agencyId, summary: `${agency.name} was given the package "${pack.name}" (version ${pack.version}).`, before: before ? { package: before.packageKey, version: before.packageVersion } : null, after: { package: pack.key, version: pack.version, from, to: input.to ?? null }, reason: input.reason ?? null, agencySummary: `Your package is now ${pack.name}.` });
}
