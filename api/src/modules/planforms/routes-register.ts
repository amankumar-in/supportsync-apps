// How a plan's forms may be sent: the entry "Plan forms" of the one route register (billing/route-register.ts), with the plan's own confirmation behind it.
import type { Ctx } from '../../lib/context.js';
import type { RecordRow } from '../../platform/types.js';
import { approvedRoute as approved } from '../billing/route-register.js';
import { isFictionalOnly } from '../platform-console/tenant-info.js';

export type Via = 'portal' | 'secure_email' | 'fax' | 'phone' | 'mail' | 'in_person';
const TYPE: Record<Via, string> = { portal: 'portal', secure_email: 'secure_email', fax: 'fax', mail: 'paper', phone: 'phone', in_person: 'in_person' };
export const VIA_OF: Record<string, Via> = { portal: 'portal', secure_email: 'secure_email', fax: 'fax', paper: 'mail' };
/** The approved way to send forms to this payer, when it is of this kind. A fax to a plan may go nowhere else. */
export async function approvedRoute(ctx: Ctx, payerId: string, via?: Via): Promise<RecordRow | null> { const r = await approved(ctx, payerId, 'plan_forms'); return r && (!via || r.route_type === TYPE[via]) ? r : null; }
export interface RouteView { id: string; number: string; via: Via; label: string; destination: string | null; users: string[]; reference: string | null; confirmed_on: string | null }
export async function routeOf(ctx: Ctx, payerId: string): Promise<RouteView | null> {
  const r = await approved(ctx, payerId, 'plan_forms'); if (!r) return null; const via = VIA_OF[String(r.route_type)] ?? 'portal';
  return { id: String(r.id), number: String(r.number), via, label: { portal: 'Provider portal', secure_email: 'Secure email', fax: 'Fax', mail: 'Mail', phone: 'Phone', in_person: 'Handed over in person' }[via], destination: (r.destination as string | null) ?? null, users: Array.isArray(r.portal_users) ? r.portal_users.map(String) : [], reference: (r.confirmation_reference as string | null) ?? null, confirmed_on: r.confirmed_on ? String(r.confirmed_on instanceof Date ? r.confirmed_on.toISOString() : r.confirmed_on).slice(0, 10) : null };
}
/** An agency with made-up records only may practice every step without a confirmed way of sending. */
export const practice = (ctx: Ctx) => isFictionalOnly(ctx.agency);
