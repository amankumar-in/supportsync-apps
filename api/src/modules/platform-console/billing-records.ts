// What SupportSync agreed with each agency, as entered from the signed order: a price book that starts empty, the lines of one agency's
// subscription, who pays for it, and the counts an invoice is made from. The product works out no price and takes no payment.
// Precedents: Stripe price objects (dated, never overwritten) and Salesforce order products. Research: CONS-188 to CONS-195.
import { query } from '../../db/client.js';
import { DEFAULT_ZONE, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { badRequest, conflict, notFound } from '../../lib/errors.js';
import { registerDdl } from '../../platform/ddl.js';
import { consoleAudit, type Operator } from './access.js';
import { catalogEntry, entitlementsOf } from './entitlements.js';
import { listCells } from './readiness/cells.js';
import { loadAgency } from './tenant-info.js';
import { listSeats, METERS, usageOf } from './usage.js';

registerDdl(
  `create table if not exists pc_price (id uuid primary key default gen_random_uuid(), item text not null, unit text not null, seat_type text, amount numeric(12,2) not null, currency text not null default 'USD', state text, from_on date not null, to_on date, note text, made_by_name text not null, made_at timestamptz not null)`,
  `create table if not exists pc_sponsor (id uuid primary key default gen_random_uuid(), name text not null, counsel_reference text, counsel_by_name text, counsel_at timestamptz, made_by_name text not null, made_at timestamptz not null)`,
  `create table if not exists pc_order_line (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, item text not null, unit text not null, quantity numeric not null, amount numeric(12,2), currency text not null default 'USD', from_on date not null, to_on date, order_ref text not null, sponsor_id uuid references pc_sponsor(id), made_by_name text not null, made_at timestamptz not null, ended_by_name text)`,
);
export const UNITS = { agency: 'Per agency', seat: 'Per seat', cell: 'Per health plan and program', member: 'Per active member', use: 'Per unit used', once: 'One time' } as const; export type Unit = keyof typeof UNITS;

export const listPrices = () => query(`select p.*, to_char(from_on, 'YYYY-MM-DD') as from_on, to_char(to_on, 'YYYY-MM-DD') as to_on, amount::float as amount, t.name as seat_name from pc_price p left join pc_seat_type t on t.key = p.seat_type order by item, state nulls first, from_on desc`);
/** A price is never overwritten: a new one starts on its day and the one before it ends the day before. */
export async function addPrice(o: Operator, i: { item: string; unit: Unit; seat_type?: string | null; amount: number; state?: string | null; from_on: string; note?: string | null }): Promise<void> {
  const item = i.item.trim(); const same = await query<{ id: string; from_on: string }>(`select id, to_char(from_on, 'YYYY-MM-DD') as from_on from pc_price where lower(item) = lower($1) and unit = $2 and coalesce(seat_type, '') = coalesce($3, '') and coalesce(state, '') = coalesce($4, '') and to_on is null order by from_on desc limit 1`, [item, i.unit, i.seat_type ?? null, i.state ?? null]); if (same[0] && same[0].from_on >= i.from_on) throw conflict('A price from this day or later exists. Choose a later start.');
  if (same[0]) await query(`update pc_price set to_on = $2::date - 1 where id = $1`, [same[0].id, i.from_on]); await query(`insert into pc_price (item, unit, seat_type, amount, state, from_on, note, made_by_name, made_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9)`, [item, i.unit, i.seat_type ?? null, i.amount, i.state?.trim().toUpperCase() || null, i.from_on, i.note?.trim() || null, o.user.name, now()]); await consoleAudit(o, { action: 'price.add', area: 'subscriptions', target: item, summary: `Entered a price for ${item} from ${i.from_on}.`, after: { amount: i.amount, unit: i.unit } });
}
export const listSponsors = () => query(`select s.*, (select count(distinct l.agency_id)::int from pc_order_line l where l.sponsor_id = s.id and (l.to_on is null or l.to_on >= $1::date)) as agencies from pc_sponsor s order by name`, [dayIn(DEFAULT_ZONE)]);
/** A sponsor pays and gets nothing else: no account, no data. It cannot be put on an order before counsel looked at the arrangement. */
export async function saveSponsor(o: Operator, i: { id?: string | null; name: string; counsel_reference?: string | null }): Promise<void> {
  const ref = i.counsel_reference?.trim() || null; if (i.id) { const rows = await query(`update pc_sponsor set name = $2, counsel_reference = $3, counsel_by_name = case when $3::text is null then null else $4 end, counsel_at = case when $3::text is null then null else $5::timestamptz end where id = $1 returning 1`, [i.id, i.name.trim(), ref, o.user.name, now()]); if (!rows.length) throw notFound('Sponsor'); } else await query(`insert into pc_sponsor (name, counsel_reference, counsel_by_name, counsel_at, made_by_name, made_at) values ($1,$2,$3,$4,$5,$6)`, [i.name.trim(), ref, ref ? o.user.name : null, ref ? now() : null, o.user.name, now()]); await consoleAudit(o, { action: 'sponsor.save', area: 'subscriptions', target: i.name.trim(), summary: `Saved the sponsor ${i.name.trim()}${ref ? `, counsel review ${ref}` : ', counsel review not on file'}.` });
}
export interface OrderLine { id: string; item: string; unit: Unit; quantity: number; amount: number | null; currency: string; from_on: string; to_on: string | null; order_ref: string; sponsor: string | null; made_by_name: string }
export const orderLines = (agencyId: string) => query<OrderLine>(`select l.id, l.item, l.unit, l.quantity::float as quantity, l.amount::float as amount, l.currency, to_char(l.from_on, 'YYYY-MM-DD') as from_on, to_char(l.to_on, 'YYYY-MM-DD') as to_on, l.order_ref, s.name as sponsor, l.made_by_name from pc_order_line l left join pc_sponsor s on s.id = l.sponsor_id where l.agency_id = $1 order by l.to_on nulls first, l.from_on desc, l.item`, [agencyId]);
export async function addOrderLine(o: Operator, agencyId: string, i: { item: string; unit: Unit; quantity: number; amount?: number | null; from_on: string; to_on?: string | null; order_ref: string; sponsor_id?: string | null }): Promise<void> {
  const a = await loadAgency(agencyId); if (i.to_on && i.to_on < i.from_on) throw badRequest('The end date must be after the start date.'); if (i.sponsor_id) { const [s] = await query<{ counsel_reference: string | null }>(`select counsel_reference from pc_sponsor where id = $1`, [i.sponsor_id]); if (!s) throw notFound('Sponsor'); if (!s.counsel_reference) throw badRequest('Counsel has not reviewed this sponsor’s arrangement. Record the review on the sponsor first.'); }
  await query(`insert into pc_order_line (agency_id, item, unit, quantity, amount, from_on, to_on, order_ref, sponsor_id, made_by_name, made_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`, [agencyId, i.item.trim(), i.unit, i.quantity, i.amount ?? null, i.from_on, i.to_on ?? null, i.order_ref.trim(), i.sponsor_id ?? null, o.user.name, now()]); await consoleAudit(o, { action: 'order.line', area: 'subscriptions', agencyId, target: i.item.trim(), summary: `${a.name}: ${i.item.trim()} added from order ${i.order_ref.trim()}.`, after: i });
}
export async function endOrderLine(o: Operator, agencyId: string, id: string, on: string): Promise<void> { const [l] = await query<{ item: string }>(`update pc_order_line set to_on = $3, ended_by_name = $4 where id = $1 and agency_id = $2 and from_on <= $3::date returning item`, [id, agencyId, on, o.user.name]); if (!l) throw badRequest('The end date must be on or after the start date.'); await consoleAudit(o, { action: 'order.end', area: 'subscriptions', agencyId, target: l.item, summary: `${l.item} ends on ${on}.` }); }

/** The counts of a month beside the order, for the tool that makes the invoice. Counts only: no member, no staff name. */
export async function invoiceInputs(agencyId: string, period: string): Promise<{ header: string[]; rows: Array<Array<string | number>> }> {
  const a = await loadAgency(agencyId); const u = await usageOf(agencyId, period); const last = `${period}-31`; const rows: Array<Array<string | number>> = []; for (const l of (await orderLines(agencyId)).filter((x) => x.from_on <= last && (!x.to_on || x.to_on >= `${period}-01`))) rows.push([a.name, period, 'Order', l.item, UNITS[l.unit], l.quantity, l.amount ?? '', l.order_ref, l.sponsor ?? '']);
  for (const l of u.lines.filter((x) => x.state !== 'not_defined')) rows.push([a.name, period, 'Used', l.dim ? `${METERS[l.meter][0]}: ${l.label}` : l.name, METERS[l.meter][1], l.n, '', l.max === null ? '' : `Limit ${l.max}`, '']); return { header: ['Agency', 'Month', 'Kind', 'Item', 'Unit', 'Quantity', 'Amount', 'Reference', 'Paid by'], rows };
}
/** The agency's own view: what it holds, uses and agreed. Where no amount was entered it says so, with no number. */
export async function subscriptionOf(agencyId: string) {
  const a = await loadAgency(agencyId); const e = entitlementsOf(a); const { types } = await listSeats(agencyId); const u = await usageOf(agencyId); const cells = await listCells(agencyId); const [changed] = await query<{ at: Date }>(`select max(at) as at from pc_audit where agency_id = $1 and area in ('entitlements', 'subscriptions', 'usage') and user_id is not null`, [agencyId]);
  return { modules: Object.entries(e?.modules ?? {}).filter(([k, g]) => g.on && catalogEntry(k)?.scope === 'tenant').map(([k]) => catalogEntry(k)!.name), seats: types.filter((t) => t.used || t.max !== null), usage: u, order: (await orderLines(agencyId)).filter((l) => !l.to_on || l.to_on >= dayIn(a.timezone)), cells: cells.map((c) => ({ plan: c.planName, program: c.programName, level: c.level, live: c.goLive.live })), changed_at: changed?.at ?? null };
}
