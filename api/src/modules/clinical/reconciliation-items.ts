// The lines of a medication review. A review is read by more people than a restricted medication on it, so such a line is kept by its record only,
// and its name is read again for the person who may open the medication.
import { query } from '../../db/client.js';
import { openedTags, openTags } from '../../db/scope.js';
import type { Ctx } from '../../lib/context.js';

export type RecItem = { medication_id?: string | null; name: string; dose?: string | null; route?: string | null; frequency?: string | null; prescriber?: string | null; action?: string | null; note?: string | null; new_dose?: string | null; new_frequency?: string | null };
export const HIDDEN_MEDICATION = 'Restricted medication';

/** What is kept on the review: a restricted medication without its name, dose or note. */
export async function keptItems(ctx: Ctx, memberId: string, items: RecItem[]): Promise<RecItem[]> {
  const ids = items.map((i) => i.medication_id).filter(Boolean); if (!ids.length) return items;
  const closed = new Set((await openTags('medication check', () => query<{ id: string }>(`select id from o_medication where agency_id = $1 and member_id = $2 and id = any($3::uuid[]) and (sensitive or sensitive_tags is not null)`, [ctx.agency.id, memberId, ids]))).map((r) => r.id));
  return items.map((i) => (i.medication_id && closed.has(i.medication_id) ? { medication_id: i.medication_id, name: HIDDEN_MEDICATION, action: i.action ?? null } : i));
}
/** The same lines for this reader: with the name and dose where they may open the medication, or where the member asked for their own record. */
export async function readableItems(ctx: Ctx, memberId: string, items: RecItem[], own = false): Promise<RecItem[]> {
  const ids = items.filter((i) => i.name === HIDDEN_MEDICATION).map((i) => i.medication_id); if (!ids.length) return items;
  const names = new Map((await query<{ id: string; name: string; dose: string | null; route: string | null; frequency: string | null; prescriber: string | null; tagged: boolean; mine: boolean }>(
    `select id, name, dose, route, frequency, prescriber, sensitive_tags is not null as tagged, created_by = $4 as mine from o_medication where agency_id = $1 and member_id = $2 and id = any($3::uuid[])`, [ctx.agency.id, memberId, ids, ctx.user.id])).filter((m) => (m.tagged ? Boolean(openedTags()) : own || ctx.can('phi.sensitive') || m.mine)).map((m) => [m.id, m]));
  return items.map((i) => { const m = i.name === HIDDEN_MEDICATION && i.medication_id ? names.get(i.medication_id) : undefined; return m ? { ...i, name: m.name, dose: m.dose, route: m.route, frequency: m.frequency, prescriber: m.prescriber } : i; });
}
