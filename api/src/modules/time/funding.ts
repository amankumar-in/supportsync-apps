// What pays for staff time and expenses. Each Medi-Cal managed care plan the agency works with has one funding source, made by the
// system (WORK-181); grants bring their own when they start. Staff choose by name and never see a grant's money or terms.
import { isTrainee } from '../../platform/staff-roles.js';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest } from '../../lib/errors.js';
import { sysCreate, sysUpdate } from '../clinical/common.js';
import { systemCtxFor } from '../workflow/store.js';

export interface Source { id: string; name: string; type: string; cost_code: string | null; payer_id: string | null; grant_id: string | null; active: boolean }
/** The agency's own money under its usual name, entered by somebody as another type: it is the same source. */
const OWN_NAME = `(lower(name) = 'agency funds' and payer_id is null and grant_id is null)`;
export async function ensureSources(ctx: Ctx): Promise<void> {
  const system = systemCtxFor(ctx.agency);
  const payers = await query<{ id: string; name: string }>(`select p.id, p.name from o_payer p where p.agency_id = $1 and p.deleted_at is null and p.type = 'medi_cal_mcp' and coalesce(p.status, 'active') = 'active' and not exists (select 1 from o_funding_source f where f.agency_id = p.agency_id and f.payer_id = p.id and f.deleted_at is null)`, [ctx.agency.id]);
  // Two people opening the page together: the second one loses to the unique index, which is what is wanted.
  const make = (values: Record<string, unknown>) => sysCreate(system, 'funding_source', { ...values, active: true, system_created: true }).catch((e: { code?: string }) => { if (e.code !== '23505') throw e; });
  for (const p of payers) await make({ name: p.name, type: 'medi_cal_plan', payer_id: p.id });
  const [own] = await query<{ id: string; type: string }>(`select id, type from o_funding_source where agency_id = $1 and deleted_at is null and (type = 'agency_unfunded' or ${OWN_NAME}) order by type = 'agency_unfunded' desc, created_at limit 1`, [ctx.agency.id]);
  if (!own) await make({ name: 'Agency funds', type: 'agency_unfunded' }); else if (own.type !== 'agency_unfunded') await sysUpdate(system, 'funding_source', own.id, { type: 'agency_unfunded' });
}
/** At the start of the server: an agency whose own money stood in the list twice under the same name has it once. What was coded to the second one is coded to the first. */
export async function joinOwnFunds(): Promise<number> {
  const { inAgency } = await import('../../db/scope.js'); const { deleteRecord } = await import('../../platform/engine.js'); const { systemCtx } = await import('../workflow/store.js'); let joined = 0;
  for (const a of await query<{ id: string }>(`select agency_id as id from o_funding_source where deleted_at is null and ${OWN_NAME} group by agency_id having count(*) > 1`)) await inAgency(a.id, async () => {
    const ctx = await systemCtx(a.id); const noted = `(select count(*) from o_note n where n.agency_id = f.agency_id and n.funding_source_id = f.id)`;
    const [keep, ...extra] = await query<{ id: string; type: string; notes: number }>(`select f.id, f.type, ${noted}::int as notes from o_funding_source f where f.agency_id = $1 and f.deleted_at is null and ${OWN_NAME} order by ${noted} desc, f.type = 'agency_unfunded' desc, f.created_at`, [a.id]);
    // A signed note is not touched: when both stand in notes, both stay.
    for (const x of extra.filter((e) => !e.notes)) {
      for (const table of ['o_program', 'o_staff_time', 'o_staff_expense']) await query(`update ${table} set funding_source_id = $3 where agency_id = $1 and funding_source_id = $2`, [a.id, x.id, keep!.id]);
      await query(`update o_service_line set funding = replace(funding::text, $2::text, $3::text)::jsonb where agency_id = $1 and funding @> jsonb_build_array(jsonb_build_object('source_id', $2::text))`, [a.id, x.id, keep!.id]);
      await query(`update o_funding_source set system_created = false where agency_id = $1 and id = $2`, [a.id, x.id]); await deleteRecord(ctx, 'funding_source', x.id, { system: true }); joined += 1;
    }
    if (keep!.type !== 'agency_unfunded') await sysUpdate(ctx, 'funding_source', keep!.id, { type: 'agency_unfunded' });
  });
  return joined;
}
export async function sources(ctx: Ctx): Promise<Source[]> {
  await ensureSources(ctx);
  const rows = await query<Source & Record<string, unknown>>(`select f.id, case when f.type = 'medi_cal_plan' then coalesce(p.name, f.name) else f.name end as name, f.type, f.cost_code, f.payer_id, f.grant_id, f.active is not false as active from o_funding_source f left join o_payer p on p.id = f.payer_id and p.agency_id = f.agency_id where f.agency_id = $1 and f.deleted_at is null order by 2`, [ctx.agency.id]);
  return isTrainee(ctx) ? rows.filter((r) => r.type !== 'grant') : rows;
}
export async function sourceFor(ctx: Ctx, id: string): Promise<Source> {
  const s = (await sources(ctx)).find((x) => x.id === id); if (!s) throw badRequest('Choose a funding source.'); return s;
}
export const programs = (ctx: Ctx) => query<{ id: string; name: string; code: string | null }>(`select id, name, code from o_program where agency_id = $1 and deleted_at is null and coalesce(status, 'active') = 'active' order by name`, [ctx.agency.id]);
