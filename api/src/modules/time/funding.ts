// What pays for staff time and expenses. Each Medi-Cal managed care plan the agency works with has one funding source, made by the
// system (WORK-181); grants bring their own when they start. Staff choose by name and never see a grant's money or terms.
import { isTraineeRole } from '../../platform/trainee-grants.js';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest } from '../../lib/errors.js';
import { sysCreate } from '../clinical/common.js';
import { systemCtxFor } from '../workflow/store.js';

export interface Source { id: string; name: string; type: string; cost_code: string | null; payer_id: string | null; grant_id: string | null; active: boolean }
export async function ensureSources(ctx: Ctx): Promise<void> {
  const system = systemCtxFor(ctx.agency);
  const payers = await query<{ id: string; name: string }>(`select p.id, p.name from o_payer p where p.agency_id = $1 and p.deleted_at is null and p.type = 'medi_cal_mcp' and coalesce(p.status, 'active') = 'active' and not exists (select 1 from o_funding_source f where f.agency_id = p.agency_id and f.payer_id = p.id and f.deleted_at is null)`, [ctx.agency.id]);
  // Two people opening the page together: the second one loses to the unique index, which is what is wanted.
  const make = (values: Record<string, unknown>) => sysCreate(system, 'funding_source', { ...values, active: true, system_created: true }).catch((e: { code?: string }) => { if (e.code !== '23505') throw e; });
  for (const p of payers) await make({ name: p.name, type: 'medi_cal_plan', payer_id: p.id });
  const [own] = await query(`select 1 from o_funding_source where agency_id = $1 and type = 'agency_unfunded' and deleted_at is null`, [ctx.agency.id]);
  if (!own) await make({ name: 'Agency funds', type: 'agency_unfunded' });
}
export async function sources(ctx: Ctx): Promise<Source[]> {
  await ensureSources(ctx);
  const rows = await query<Source & Record<string, unknown>>(`select f.id, case when f.type = 'medi_cal_plan' then coalesce(p.name, f.name) else f.name end as name, f.type, f.cost_code, f.payer_id, f.grant_id, f.active is not false as active from o_funding_source f left join o_payer p on p.id = f.payer_id and p.agency_id = f.agency_id where f.agency_id = $1 and f.deleted_at is null order by 2`, [ctx.agency.id]);
  return isTraineeRole(ctx.role) ? rows.filter((r) => r.type !== 'grant') : rows;
}
export async function sourceFor(ctx: Ctx, id: string): Promise<Source> {
  const s = (await sources(ctx)).find((x) => x.id === id); if (!s) throw badRequest('Choose a funding source.'); return s;
}
export const programs = (ctx: Ctx) => query<{ id: string; name: string; code: string | null }>(`select id, name, code from o_program where agency_id = $1 and deleted_at is null and coalesce(status, 'active') = 'active' order by name`, [ctx.agency.id]);
