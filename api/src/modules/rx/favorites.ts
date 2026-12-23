// A prescriber's own favorites and the agency's order sets: the content of a prescription without its member (CLIN-218, CLIN-219).
import type { Ctx } from '../../lib/context.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import { deleteRecord, getRecord, listRecords } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { sysCreate } from '../clinical/common.js';
import { inputFrom, prepareRx, prepares, RX, type RxInput } from './service.js';
import { assertRxOn } from './settings.js';

const FAVORITE = 'rx_favorite';
/** What travels with a favorite: never the member, their records, the pharmacy or a date. */
const PARTS = ['kind', 'name', 'strength', 'ingredients', 'sig_text', 'dose_amount', 'dose_unit', 'route', 'frequency', 'duration_days', 'as_needed', 'prn_reason', 'steps_schedule', 'dose_per_kg', 'quantity', 'quantity_unit', 'days_supply', 'refills', 'daw', 'pharmacy_note', 'indication', 'controlled_schedule'] as const;

export async function saveFavorite(ctx: Ctx, input: { prescription_id: string; name: string; shared?: boolean; set_name?: string | null }): Promise<RecordRow> {
  if (!prepares(ctx) && !ctx.can('rx.manage')) throw forbidden();
  await assertRxOn(ctx);
  const shared = input.shared === true || Boolean(input.set_name?.trim());
  if (shared && !ctx.can('rx.manage')) throw forbidden('Only someone who manages prescribing can save an agency order set.');
  const from = inputFrom(await getRecord(ctx, RX, input.prescription_id)) as Record<string, unknown>;
  const body = Object.fromEntries(PARTS.filter((k) => from[k] !== undefined).map((k) => [k, from[k]]));
  // Dosing by weight is worked out again for each member.
  if (body.dose_per_kg) delete body.dose_amount;
  return sysCreate(ctx, FAVORITE, { name: input.name.trim(), shared, set_name: input.set_name?.trim() || null, drug: from.name, strength: from.strength ?? null, body, owner_id: ctx.user.id });
}

export async function deleteFavorite(ctx: Ctx, id: string): Promise<void> {
  const f = await getRecord(ctx, FAVORITE, id);
  if (f.shared ? !ctx.can('rx.manage') : f.owner_id !== ctx.user.id) throw forbidden('You can delete only your own favorites.');
  await deleteRecord(ctx, FAVORITE, id, { system: true });
}

export async function prepareOrderSet(ctx: Ctx, input: { member_id: string; prescriber_id: string; set_name: string }): Promise<{ records: RecordRow[] }> {
  if (!prepares(ctx)) throw forbidden();
  await assertRxOn(ctx);
  const items = (await listRecords(ctx, FAVORITE, { filters: [{ field: 'set_name', op: 'eq', value: input.set_name }], pageSize: 50 })).records.filter((f) => f.shared === true);
  if (!items.length) throw badRequest('This order set is empty.');
  const records: RecordRow[] = [];
  for (const f of items) records.push(await prepareRx(ctx, { ...(f.body as Partial<RxInput>), member_id: input.member_id, prescriber_id: input.prescriber_id } as RxInput));
  return { records };
}
