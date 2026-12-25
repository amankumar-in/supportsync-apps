// Stored medications: what came in, what each dose took, what was wasted, returned or destroyed, and the shift count of
// controlled substances by two people. Every change is one entry with the balance after it. Nobody confirms as the second
// person except that person, signed in as themselves.
// Precedent: PointClickCare controlled-substance count and the centrally stored medication and destruction record of
// California Title 22 § 80075(k) and (l).
import { query } from '../../db/client.js';
import { registerDdl } from '../../platform/ddl.js';
import { agencyToday } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, forbidden } from '../../lib/errors.js';
import { getRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { closeTask, createTask, notify, sysCreate, sysUpdate } from '../clinical/common.js';
import { day } from './med-orders.js';
import { assertMedsOn, mayDo, medManager } from './settings.js';

export const SUPPLY = 'med_supply'; export const MOVE = 'med_movement'; export const COUNT = 'med_count';
// Balances are changed by the database in one statement, so two people giving a dose at once cannot both use the last tablet.
registerDdl(`create unique index if not exists med_dose_once on o_med_dose (order_id, due_at) where due_at is not null and corrected is not true and deleted_at is null`);

export const gives = (ctx: Ctx) => { if (!ctx.can('meds.give')) throw forbidden('Your role does not allow you to record medications.'); };
const manages = (ctx: Ctx) => { if (!ctx.can('meds.manage')) throw forbidden('Only a medication manager can do this.'); };

/** The second person: someone else at the agency who works with medications. */
export async function checkSecond(ctx: Ctx, id: string | null | undefined): Promise<string> {
  if (!id) throw badRequest('Second person is required.');
  if (id === ctx.user.id) throw badRequest('The second person must be someone else.');
  if (!(await mayDo(ctx.agency.id, id, 'meds.give')) && !(await mayDo(ctx.agency.id, id, 'meds.manage'))) throw badRequest('The second person’s role must allow them to record medications.');
  return id;
}
export async function askSecond(ctx: Ctx, object: string, id: string, who: string): Promise<void> {
  await createTask(ctx, { subject: 'Confirm a medication entry as the second person', short: 'Confirm a medication entry', assignee_id: who, due_date: agencyToday(ctx), priority: 'urgent', source: 'Medications', source_key: `${object}:${id}:witness` });
  await notify(ctx, who, 'Confirm a medication entry', 'Open it to confirm what you saw.', '/medications?tab=confirm');
}

/** Changes the balance and writes the entry. Refuses to go below zero. */
export async function moveStock(ctx: Ctx, supply: Pick<RecordRow, 'id'> & Record<string, unknown>, type: string, change: number, extra: Record<string, unknown> = {}): Promise<RecordRow> {
  const [row] = await query<{ on_hand: string }>(`update o_med_supply set on_hand = coalesce(on_hand, 0) + $3, updated_at = $4, status = case when coalesce(on_hand, 0) + $3 > 0 then 'stored' else status end where id = $1 and agency_id = $2 and deleted_at is null and coalesce(on_hand, 0) + $3 >= 0 returning on_hand`, [supply.id, ctx.agency.id, change, now()]);
  if (!row) throw conflict(`There is not enough of ${supply.name} in ${supply.number}. Count it first.`);
  const entry = await sysCreate(ctx, MOVE, { supply_id: supply.id, member_id: supply.member_id ?? null, type, quantity: change, balance: Number(row.on_hand), at: now().toISOString(), by_id: ctx.user.id, sensitive: supply.sensitive === true, ...extra });
  return entry;
}
const ENDS: Record<string, string> = { dose: 'empty', wasted: 'empty', returned: 'returned', destroyed: 'destroyed', released: 'released', count: 'empty' };
export async function closeIfEmpty(ctx: Ctx, supplyId: string, type: string): Promise<void> {
  const r = await getRecord(ctx, SUPPLY, supplyId, { system: true });
  if (Number(r.on_hand) === 0 && r.status === 'stored' && ENDS[type]) await sysUpdate(ctx, SUPPLY, supplyId, { status: ENDS[type] });
}

export interface ReceiveInput { member_id?: string | null; order_id?: string | null; program_id: string; site_id?: string | null; name: string; strength?: string | null; unit: string; controlled_schedule?: string | null; quantity: number; received_on: string; rx_number?: string | null; pharmacy?: string | null; prescriber_name?: string | null; filled_on?: string | null; expires_on?: string | null; refills?: number | null; lot_number?: string | null; storage?: string | null; custody?: string | null; second_id?: string | null }
export async function receive(ctx: Ctx, input: ReceiveInput): Promise<RecordRow> {
  gives(ctx); const s = await assertMedsOn(ctx, input.program_id); const { quantity, second_id, ...rest } = input;
  const order = input.order_id ? await getRecord(ctx, 'med_order', input.order_id) : null; const member = input.member_id ? await getRecord(ctx, 'member', input.member_id) : null;
  if (order && order.member_id !== input.member_id) throw badRequest('This order belongs to another member.');
  if (!(quantity > 0)) throw badRequest('Quantity: enter a number above 0.');
  if (input.received_on > agencyToday(ctx)) throw badRequest('Received cannot be in the future.');
  if (input.expires_on && input.expires_on < agencyToday(ctx)) throw badRequest('This medication has expired. Do not store it for use.');
  // What a licensed community care facility must keep for a prescription medication it stores (80075(k)(7)).
  if (s.community_care && member && input.rx_number) for (const [k, l] of [['prescriber_name', 'Prescriber'], ['strength', 'Strength'], ['filled_on', 'Date filled'], ['pharmacy', 'Pharmacy'], ['expires_on', 'Expiration date']] as const) if (!input[k]) throw badRequest(`${l} is required.`);
  if (s.community_care && member && input.rx_number && input.refills == null) throw badRequest('Refills is required.');
  const second = input.controlled_schedule ? await checkSecond(ctx, second_id) : null;
  const made = await sysCreate(ctx, SUPPLY, { ...rest, name: input.name.trim(), received_quantity: quantity, received_by: ctx.user.id, on_hand: 0, status: 'stored', sensitive: order?.sensitive === true || member?.is_minor_consent === true });
  const entry = await moveStock(ctx, made, 'received', quantity, second ? { witness_id: second, witness_status: 'waiting' } : {}); if (second) await askSecond(ctx, MOVE, entry.id, second);
  return getRecord(ctx, SUPPLY, made.id);
}

export type MoveType = 'wasted' | 'returned' | 'destroyed' | 'released' | 'brought_back' | 'count';
export async function moveSupply(ctx: Ctx, id: string, input: { type: MoveType; quantity: number; second_id?: string | null; reason?: string | null; given_to?: string | null }): Promise<void> {
  gives(ctx); const r = await getRecord(ctx, SUPPLY, id); await assertMedsOn(ctx); const { type } = input;
  if (type === 'destroyed' || type === 'count') manages(ctx);
  if (r.status !== 'stored' && !['brought_back', 'count'].includes(type)) throw badRequest('Nothing is left in this container.');
  if (!(input.quantity > 0) && type !== 'count') throw badRequest('Quantity: enter a number above 0.');
  if (['wasted', 'destroyed', 'returned', 'count'].includes(type) && !input.reason?.trim()) throw badRequest('Reason is required.');
  if (type === 'released' && !input.given_to?.trim()) throw badRequest('Given to is required.');
  const change = type === 'count' ? input.quantity - Number(r.on_hand) : type === 'brought_back' ? input.quantity : -input.quantity;
  if (type === 'count' && r.controlled_schedule) throw badRequest('Correct a controlled substance through a count by two people.');
  if (change === 0) throw badRequest('This is already the balance on record.');
  const second = type === 'destroyed' || (r.controlled_schedule && type !== 'count') ? await checkSecond(ctx, input.second_id) : null;
  const entry = await moveStock(ctx, r, type, change, { reason: input.reason ?? null, given_to: input.given_to ?? null, ...(second ? { witness_id: second, witness_status: 'waiting' } : {}) });
  if (second) await askSecond(ctx, MOVE, entry.id, second);
  await closeIfEmpty(ctx, id, type); await closeTask(ctx, `${SUPPLY}:${id}:expired`);
}

/** The second person says whether they saw it. Only the person named can answer. */
export async function witness(ctx: Ctx, kind: 'dose' | 'movement', id: string, agree: boolean, reason: string | null): Promise<void> {
  const object = kind === 'dose' ? 'med_dose' : MOVE; const r = await getRecord(ctx, object, id, { system: true });
  if (r.witness_id !== ctx.user.id) throw forbidden('Only the second person named on this entry can confirm it.');
  if (r.witness_status !== 'waiting') throw conflict('This entry was already answered.');
  if (!agree && !reason?.trim()) throw badRequest('Reason is required.');
  await sysUpdate(ctx, object, id, { witness_status: agree ? 'confirmed' : 'refused', witnessed_at: now().toISOString() }, agree ? 'Confirmed by the second person' : `Not confirmed: ${reason}`);
  await closeTask(ctx, `${object}:${id}:witness`);
  if (!agree) { const who = await medManager(ctx.agency.id); if (who) await createTask(ctx, { subject: 'Look into a medication entry the second person did not confirm', short: 'Look into a medication entry', description: reason, assignee_id: who, due_date: agencyToday(ctx), priority: 'urgent', source: 'Medications', source_key: `${object}:${id}:refused` }); }
}

// ----- Counts -----
export interface CountLine { supply_id: string; number: string; name: string; strength: string | null; unit: string; member_id: string | null; expected: number; counted: number }
const countable = (ctx: Ctx, programId: string, siteId: string | null) => query<{ id: string; number: string; name: string; strength: string | null; unit: string; member_id: string | null; storage: string | null; on_hand: string }>(
  `select id, number, name, strength, unit, member_id, storage, on_hand from o_med_supply where agency_id = $1 and program_id = $2 and deleted_at is null and status = 'stored' and controlled_schedule is not null and ($3::uuid is null or site_id = $3) order by storage nulls last, name, number`, [ctx.agency.id, programId, siteId]);
/** What there is to count. The balance on record is not shown, so that the count is a real one. */
export async function countSheet(ctx: Ctx, programId: string, siteId: string | null) { gives(ctx); await assertMedsOn(ctx, programId); return (await countable(ctx, programId, siteId)).map(({ on_hand: _hidden, ...r }) => r); }

export async function saveCount(ctx: Ctx, input: { program_id: string; site_id?: string | null; second_id: string; lines: Array<{ supply_id: string; counted: number }>; recounted: boolean }): Promise<{ recount: string[] } | { count: RecordRow }> {
  gives(ctx); await assertMedsOn(ctx, input.program_id); const second = await checkSecond(ctx, input.second_id); const rows = await countable(ctx, input.program_id, input.site_id ?? null);
  if (!rows.length) throw badRequest('There are no controlled substances to count here.');
  const got = new Map(input.lines.map((l) => [l.supply_id, l.counted]));
  const lines: CountLine[] = rows.map((r) => { const counted = got.get(r.id); if (counted === undefined || counted < 0) throw badRequest(`Enter the count of ${r.name}, ${r.number}.`); return { supply_id: r.id, number: r.number, name: r.name, strength: r.strength, unit: r.unit, member_id: r.member_id, expected: Number(r.on_hand), counted }; });
  const off = lines.filter((l) => l.expected !== l.counted); if (off.length && !input.recounted) return { recount: off.map((l) => l.supply_id) };
  const count = await sysCreate(ctx, COUNT, { program_id: input.program_id, site_id: input.site_id ?? null, at: now().toISOString(), counted_by: ctx.user.id, second_id: second, status: 'waiting', lines, differences: off.length });
  await createTask(ctx, { subject: 'Confirm the medication count as the second person', short: 'Confirm the count', lines: [['Count', String(count.number)]], assignee_id: second, due_date: agencyToday(ctx), priority: 'urgent', source: 'Medications', source_key: `${COUNT}:${count.id}:witness` }); await notify(ctx, second, 'Confirm a medication count', 'Open it to confirm what you counted.', '/medications?tab=confirm');
  return { count };
}
export async function confirmCount(ctx: Ctx, id: string, agree: boolean, reason: string | null): Promise<void> {
  const r = await getRecord(ctx, COUNT, id, { system: true });
  if (r.second_id !== ctx.user.id) throw forbidden('Only the second person named on this count can confirm it.');
  if (r.status !== 'waiting') throw conflict('This count was already answered.');
  if (!agree && !reason?.trim()) throw badRequest('Reason is required.');
  const off = Number(r.differences) > 0; await sysUpdate(ctx, COUNT, id, { status: !agree ? 'rejected' : off ? 'difference' : 'matched', confirmed_at: now().toISOString(), ...(agree ? {} : { resolution: reason }) }); await closeTask(ctx, `${COUNT}:${id}:witness`);
  if (agree) for (const l of r.lines as CountLine[]) await sysUpdate(ctx, SUPPLY, l.supply_id, { last_counted_on: day(r.at) });
  if (agree && off) { const who = await medManager(ctx.agency.id, r.counted_by); if (who) { await createTask(ctx, { subject: 'Resolve the difference in the medication count', short: 'Resolve the count difference', lines: [['Count', String(r.number)]], assignee_id: who, due_date: agencyToday(ctx), priority: 'urgent', source: 'Medications', source_key: `${COUNT}:${id}:resolve` }); await notify(ctx, who, 'A medication count did not match', 'Open it to resolve the difference.', '/medications?tab=counts'); } }
}
/** Closes a difference: the balance becomes what two people counted, with the reason. The person who counted cannot close it. */
export async function resolveCount(ctx: Ctx, id: string, resolution: string): Promise<void> {
  manages(ctx); const r = await getRecord(ctx, COUNT, id);
  if (r.status !== 'difference') throw conflict('This count has no open difference.');
  if (r.counted_by === ctx.user.id) throw forbidden('Someone other than the person who counted resolves the difference.');
  for (const l of (r.lines as CountLine[]).filter((x) => x.counted !== x.expected)) { await moveStock(ctx, await getRecord(ctx, SUPPLY, l.supply_id, { system: true }), 'count', l.counted - l.expected, { count_id: id, reason: resolution }); await closeIfEmpty(ctx, l.supply_id, 'count'); }
  await sysUpdate(ctx, COUNT, id, { status: 'resolved', resolution, resolved_by: ctx.user.id, resolved_at: now().toISOString() }); await closeTask(ctx, `${COUNT}:${id}:resolve`);
}
