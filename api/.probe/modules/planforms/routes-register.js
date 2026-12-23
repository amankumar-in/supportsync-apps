import { approvedRoute as approved } from '../billing/route-register.js';
import { isFictionalOnly } from '../platform-console/tenant-info.js';
const TYPE = { portal: 'portal', secure_email: 'secure_email', fax: 'fax', mail: 'paper', phone: 'phone', in_person: 'in_person' };
export const VIA_OF = { portal: 'portal', secure_email: 'secure_email', fax: 'fax', paper: 'mail' };
/** The approved way to send forms to this payer, when it is of this kind. A fax to a plan may go nowhere else. */
export async function approvedRoute(ctx, payerId, via) { const r = await approved(ctx, payerId, 'plan_forms'); return r && (!via || r.route_type === TYPE[via]) ? r : null; }
export async function routeOf(ctx, payerId) {
    const r = await approved(ctx, payerId, 'plan_forms');
    if (!r)
        return null;
    const via = VIA_OF[String(r.route_type)] ?? 'portal';
    return { id: String(r.id), number: String(r.number), via, label: { portal: 'Provider portal', secure_email: 'Secure email', fax: 'Fax', mail: 'Mail', phone: 'Phone', in_person: 'Handed over in person' }[via], destination: r.destination ?? null, users: Array.isArray(r.portal_users) ? r.portal_users.map(String) : [], reference: r.confirmation_reference ?? null, confirmed_on: r.confirmed_on ? String(r.confirmed_on instanceof Date ? r.confirmed_on.toISOString() : r.confirmed_on).slice(0, 10) : null };
}
/** An agency with made-up records only may practice every step without a confirmed way of sending. */
export const practice = (ctx) => isFictionalOnly(ctx.agency);
