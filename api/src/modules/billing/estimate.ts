// A cost estimate for a member who pays themselves or has no insurance (ELIG-155): the appointments on the calendar, each with the agency's
// own charge from the fee schedule. Precedent: the good faith estimate of SimplePractice and Tebra. A service the schedule does not price
// is listed and says so; no amount is guessed, and the total then says it is not the whole.
import type { Ctx } from '../../lib/context.js';
import { forbidden } from '../../lib/errors.js';
import { addDays, agencyToday, dayIn } from '../../lib/agency-date.js';
import { getRecord } from '../../platform/engine.js';
import { expandRows, INACTIVE_STATUSES, loadRows } from '../scheduling/events.js';
import { startOfDay } from '../scheduling/tz.js';
import { rows } from './store.js';
import { slidingFeeOn, slidingShare } from './sliding-fee.js';

export interface FeeRow { service_code: string; modifier_1: string | null; amount: number | string; effective_from: string; effective_to: string | null; description: string | null }
export interface Expected { date: string; code: string | null; service: string; amount: number | null }

const day = (v: unknown) => String(v instanceof Date ? v.toISOString() : v).slice(0, 10);

/** The fee for a code on a date: the newest row in effect, one without a modifier first. */
export function feeFor(fees: FeeRow[], code: string, on: string): FeeRow | null {
  const live = fees.filter((f) => f.service_code === code && day(f.effective_from) <= on && (!f.effective_to || day(f.effective_to) >= on));
  live.sort((a, b) => Number(Boolean(a.modifier_1)) - Number(Boolean(b.modifier_1)) || day(b.effective_from).localeCompare(day(a.effective_from)));
  return live[0] ?? null;
}

export async function costEstimate(ctx: Ctx, memberId: string, months = 12) {
  if (!ctx.can('service_line.view')) throw forbidden('Your role does not include charges.');
  const member = await getRecord(ctx, 'member', memberId);
  const tz = ctx.agency.timezone; const today = agencyToday(ctx); const last = addDays(today, Math.min(Math.max(months, 1), 12) * 30);
  const from = startOfDay(today, tz); const to = startOfDay(addDays(last, 1), tz);
  const events = await loadRows(ctx.agency.id, from, to, { memberIds: [memberId], where: `t.kind = 'appointment'` });
  const { instances } = await expandRows(ctx.agency.id, events, from, to, tz);
  const fees = (await rows(ctx, 'fee_schedule_item', 'true', [], 'order by t.effective_from desc')) as unknown as FeeRow[];
  const types = new Map((await rows(ctx, 'appointment_type', 'true', [])).map((t) => [String(t.id), t as Record<string, unknown>]));
  const expected: Expected[] = [];
  for (const i of instances.sort((a, b) => a.start.getTime() - b.start.getTime())) {
    const row = i.row as unknown as Record<string, unknown>;
    if (INACTIVE_STATUSES.includes(String(row.status)) || row.status === 'no_show' || row.billable === false) continue;
    const date = dayIn(tz, i.start); const type = types.get(String(row.appointment_type_id)); const code = String(row.service_code || type?.service_code || '') || null;
    const fee = code ? feeFor(fees, code, date) : null;
    expected.push({ date, code, service: String(type?.name ?? fee?.description ?? 'Appointment'), amount: fee ? Number(fee.amount) : null });
  }
  const priced = expected.filter((e) => e.amount !== null); const total = Math.round(priced.reduce((n, e) => n + e.amount!, 0) * 100) / 100;
  const sliding = await slidingFeeOn(ctx, memberId, today);
  const discounted = sliding ? Math.round(priced.reduce((n, e) => n + slidingShare(sliding.band, e.amount!), 0) * 100) / 100 : null;
  return { member: { name: `${member.first_name} ${member.last_name}`, date_of_birth: String(member.date_of_birth ?? '') }, from: today, to: last, made_on: today,
    services: expected, total, unpriced: expected.length - priced.length, after_sliding_fee: discounted };
}
