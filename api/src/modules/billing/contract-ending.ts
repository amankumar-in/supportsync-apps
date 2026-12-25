// A payer contract and its rates stop on their last day: charges dated later are held for want of a contract. The person who bills that payer is told
// beforehand, once for each last day. Precedent: the contract renewal alerts of practice management products.
import { query } from '../../db/client.js';
import { agencyDay, addDays } from '../../lib/agency-date.js';
import type { Ctx } from '../../lib/context.js';
import { createTask, todayOf } from '../clinical/common.js';
import { billingPeople } from './payer-rules.js';

export const CONTRACT_NOTICE_DAYS = 60;

export async function tellEndingContracts(ctx: Ctx): Promise<number> {
  const today = todayOf(ctx);
  // Nothing is asked when a later period of the same payer and program is on file.
  const rows = await query<{ id: string; name: string; payer_id: string; program_id: string | null; owner: string | null; ends: string }>(
    `select c.id, c.name, c.payer_id, c.program_id, c.billing_owner_id as owner, to_char(c.effective_to, 'YYYY-MM-DD') as ends from o_payer_contract c
      where c.agency_id = $1 and c.deleted_at is null and coalesce(c.status, 'active') = 'active' and c.effective_to between $2::date - 30 and $2::date + $3::int
        and not exists (select 1 from o_payer_contract n where n.agency_id = c.agency_id and n.deleted_at is null and coalesce(n.status, 'active') = 'active' and n.payer_id = c.payer_id
          and n.program_id is not distinct from c.program_id and coalesce(n.effective_to, 'infinity'::date) > c.effective_to)`, [ctx.agency.id, today, CONTRACT_NOTICE_DAYS]);
  let told = 0;
  for (const c of rows) {
    const key = `payer_contract:${c.id}:ends:${c.ends}`;
    const [asked] = await query(`select 1 from o_task where agency_id = $1 and source_key = $2 limit 1`, [ctx.agency.id, key]);
    if (asked) continue;
    const who = c.owner ?? (await billingPeople(ctx, { payerId: c.payer_id, programId: c.program_id }))[0] ?? null;
    const over = c.ends < today;
    await createTask(ctx, {
      subject: over ? 'Enter the new period of a payer contract that has ended' : 'Enter the new period of a payer contract before it ends',
      lines: [['Contract', c.name], ['Last day', agencyDay(ctx, c.ends) ?? c.ends]], assignee_id: who, due_date: over ? today : addDays(c.ends, -7) < today ? today : addDays(c.ends, -7),
      priority: over ? 'high' : 'normal', source: 'Billing', source_key: key,
    });
    told += 1;
  }
  return told;
}
