// A new edition of a health plan's document puts the go-live item about that plan's forms up for review in every cell of
// the plan (CONS-239). The mark stays until somebody checks the item again. It changes no approval and switches nothing off.
import { dayIn, DEFAULT_ZONE } from '../../../lib/agency-date.js';
import { query } from '../../../db/client.js';
import { registerDdl } from '../../../platform/ddl.js';
import { PLANS } from '../registry.js';

/** The checklist item about the plan's forms. */
export const FORMS_ITEM = 'G05';

registerDdl(`alter table if exists pc_cell add column if not exists forms_review text`);

/** Marks the cells of a plan, named by its number or name. Returns the cells' agencies and programs, for the audit trail. */
export async function markPlanForReview(plan: string, why: string): Promise<string[]> {
  const wanted = plan.trim().toLowerCase(); const found = PLANS.find((p) => [p.id, p.name, p.shortName].some((x) => x.toLowerCase() === wanted)); if (!found) return [];
  const rows = await query<{ agency: string; program: string }>(`update pc_cell c set forms_review = $2 from agency a where a.id = c.agency_id and c.plan_id = $1 returning a.name as agency, c.program`, [found.id, `${why} (${dayIn(DEFAULT_ZONE)})`]);
  return rows.map((r) => `${r.agency}, ${r.program}`);
}
