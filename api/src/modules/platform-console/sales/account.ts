// What the sales team sees of an agency that bought (SCRM-238): package, go-live readiness, seats, onboarding, open requests and the
// renewal date, read from the operator console. Nothing about members, not even how many there are.
import { query } from '../../../db/client.js';
import { inAgency } from '../../../db/scope.js';
import { entitlementsOf } from '../entitlements.js';
import { listCells } from '../readiness/cells.js';
import { listSeats } from '../usage.js';
import { platformInfo } from '../tenant-info.js';

export async function accountOf(companyId: string, organizationId: string) {
  const sold = await query<{ tenant_id: string; name: string; status: string; settings: Record<string, unknown> }>(
    `select distinct on (a.id) a.id as tenant_id, a.name, a.status, a.settings from pc_request r join o_opportunity o on o.id = r.opportunity_id join agency a on a.id = r.tenant_id
      where o.agency_id = $1 and o.organization_id = $2 and r.kind = 'agency' and r.status = 'done' order by a.id`, [companyId, organizationId]);
  const agencies = [];
  for (const s of sold) agencies.push(await inAgency(s.tenant_id, async () => {
    const entitlements = entitlementsOf({ settings: s.settings });
    const [project] = await query<{ status: string; target_on: string | null; done: number; total: number }>(
      `select p.status, p.target_on::text, (select count(*)::int from ob_task t where t.project_id = p.id and t.status = 'done') as done, (select count(*)::int from ob_task t where t.project_id = p.id) as total from ob_project p where p.agency_id = $1`, [s.tenant_id]);
    const seats = await listSeats(s.tenant_id);
    // The package is read by its name, never by its stored key.
    const [pack] = entitlements?.packageKey ? await query<{ name: string }>(`select name from pc_package where key = $1 order by version desc limit 1`, [entitlements.packageKey]) : [];
    return {
      id: s.tenant_id, name: s.name, status: s.status, kind: platformInfo(s).kind, package: pack?.name ?? (entitlements?.packageKey === 'full' ? 'Full platform' : null),
      termEnd: Object.values(entitlements?.modules ?? {}).map((g) => g.to).filter((d): d is string => Boolean(d)).sort().at(-1) ?? null,
      seats: seats.total,
      programs: (await listCells(s.tenant_id)).map((c) => ({ plan: c.planName, program: c.programName, level: c.levelName, status: c.goLive.statusLabel, live: c.goLive.live })),
      onboarding: project ?? null,
    };
  }));
  const requests = await query<{ kind: string; requested_at: string; opportunity: string }>(
    `select r.kind, r.requested_at, o.name as opportunity from pc_request r join o_opportunity o on o.id = r.opportunity_id where o.agency_id = $1 and o.organization_id = $2 and r.status = 'open' order by r.requested_at desc`, [companyId, organizationId]);
  const [renewal] = await query<{ id: string; close_date: string | null }>(
    `select id, close_date::text from o_opportunity where agency_id = $1 and organization_id = $2 and pipeline = 'existing_agency' and result = 'open' and deleted_at is null order by close_date nulls last limit 1`, [companyId, organizationId]);
  return { agencies, requests, renewal: renewal ?? null };
}
