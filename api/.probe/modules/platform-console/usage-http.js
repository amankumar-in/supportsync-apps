import { z } from 'zod';
import { query } from '../../db/client.js';
import { DEFAULT_ZONE, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { assertCan, requireMember } from '../../lib/context.js';
import { badRequest, HttpError, notFound } from '../../lib/errors.js';
import { usDay } from '../../lib/words.js';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { csvCell } from '../export/agency-export.js';
import { assertAgencyScope, consoleAudit, requireOperator } from './access.js';
import { addOrderLine, addPrice, endOrderLine, invoiceInputs, listPrices, listSponsors, orderLines, saveSponsor, subscriptionOf, UNITS } from './billing-records.js';
import { requireConfirmed } from './confirm.js';
import { loadAgency, patchPlatformInfo, platformInfo } from './tenant-info.js';
import { ACTIVE_MEMBER, listSeats, measureAll, measure, METERS, periodOf, reconcileUsage, SEAT_COUNTING, seatTypeOf, setLimit, setSeats, setVendorCount, syncSeats, usageOf } from './usage.js';
const keys = (o) => Object.keys(o);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Enter a date.');
const month = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Choose a month.');
const money = z.number().min(0, 'Amount cannot be negative.').max(10_000_000);
// ---------- The agency's side ----------
defineAction({ name: 'list_seats', title: 'List seats', effect: 'read', permission: ['setup.users'], description: 'Staff accounts with role, seat type, status, last sign-in and placement end, seats used against the limit, and the seat type of each role.', input: z.object({}),
    run: async (ctx) => { const { seats, types, total } = await listSeats(ctx.agency.id); const roles = await query(`select id, key, name from role where agency_id = $1 order by name`, [ctx.agency.id]); return { seats, types, total, roles: roles.map((r) => ({ id: r.id, name: r.name, type: seatTypeOf(ctx.agency.settings, r) })), me: ctx.user.id }; } });
defineAction({ name: 'assign_seats', title: 'Assign seats', effect: 'change', permission: ['setup.users'], description: 'Gives people with access a seat, or changes its type. Without a type, the type of their role is used. Going over a limit stops nobody.', input: z.object({ user_ids: z.array(z.string().max(80)).min(1, 'Choose at least one person.').max(500).describe('The people.'), type: z.string().max(40).nullable().optional().describe('Seat type; empty for the type of the role.') }),
    run: async (ctx, i) => ({ changed: await setSeats(ctx.agency.id, ctx.user, { user_ids: i.user_ids, do: 'assign', type: i.type }) }) });
defineAction({ name: 'release_seats', title: 'Release seats', effect: 'final', permission: ['setup.users'], description: 'Takes seats back. These people cannot work in the agency until they have a seat again; the seats can be given to others at once. Their records stay.', input: z.object({ user_ids: z.array(z.string().max(80)).min(1, 'Choose at least one person.').max(500).describe('The people.'), leave_open: z.boolean().optional().describe('True after the person saw what stays open and decided to leave it.') }),
    run: async (ctx, i) => { const { openWorkOf } = await import('../workforce/handover.js'); const open = i.leave_open ? [] : (await openWorkOf(ctx, i.user_ids)).filter((p) => p.items.length); if (open.length)
        throw new HttpError(409, 'open_work', `${open.map((p) => `${p.name}: ${p.items.map((x) => `${x.label.toLowerCase()} (${x.n})`).join(', ')}`).join('. ')}. Hand it over first, or release the seat and leave it.`); return { changed: await setSeats(ctx.agency.id, ctx.user, { user_ids: i.user_ids, do: 'release' }) }; } });
defineAction({ name: 'set_role_seat_type', title: 'Set the seat type of a role', effect: 'change', permission: ['setup.users'], description: 'The type of seat people with this role hold, unless one was chosen for the person.', input: z.object({ role_id: z.uuid().describe('The role.'), type: z.string().max(40).describe('Seat type.') }),
    run: async (ctx, i) => {
        const [r] = await query(`select name from role where id = $1 and agency_id = $2`, [i.role_id, ctx.agency.id]);
        if (!r)
            throw notFound('Role');
        const [t] = await query(`select name from pc_seat_type where key = $1`, [i.type]);
        if (!t)
            throw badRequest('Seat type: choose one from the list.');
        await query(`update agency set settings = jsonb_set(settings, '{seat_roles}', coalesce(settings->'seat_roles', '{}'::jsonb) || jsonb_build_object($2::text, $3::text), true) where id = $1`, [ctx.agency.id, i.role_id, i.type]);
        await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'setup', object: 'role', recordId: i.role_id, recordLabel: r.name, summary: `Seat type of ${r.name}: ${t.name}` });
        await syncSeats(ctx.agency.id);
        await measure(ctx.agency.id, ['seats']);
        return { ok: true };
    } });
defineAction({ name: 'get_subscription', title: 'Get subscription and usage', effect: 'read', permission: ['setup.agency'], description: 'Modules, health plans and programs with their readiness, seats, use against limits, and what the signed order says.', input: z.object({ month: month.nullable().optional().describe('Month, as YYYY-MM; empty for this month.') }),
    run: async (ctx, i) => { if (!i.month || i.month === periodOf(ctx.agency.timezone))
        await measure(ctx.agency.id); return subscriptionOf(ctx.agency.id, i.month ?? undefined); } });
/** Why somebody on the team cannot use something, for the person who leads them. */
defineAction({ name: 'check_staff_access', title: 'Check a staff member’s access', effect: 'read', permission: ['staff_profile.view'], description: 'What keeps a staff member from working: no access, no seat, training that is not complete, or modules the agency does not hold.', input: z.object({ user_id: z.string().max(80).describe('The staff member.') }),
    run: async (ctx, i) => {
        const [m] = await query(`select u.name, m.status, r.permissions, m.team_id, (select t.name from pc_seat s join pc_seat_type t on t.key = s.type where s.agency_id = m.agency_id and s.user_id = m.user_id and s.released_at is null) as seat from membership m join "user" u on u.id = m.user_id join role r on r.id = m.role_id where m.agency_id = $1 and m.user_id = $2`, [ctx.agency.id, i.user_id]);
        if (!m)
            throw notFound('Staff member');
        if (!ctx.can('setup.users') && !(m.team_id && m.team_id === ctx.membership.team_id))
            throw notFound('Staff member');
        const { heldPermissions, moduleOfPermission } = await import('./holdings.js');
        const { catalogEntry } = await import('./entitlements.js');
        const held = heldPermissions(ctx.agency, m.permissions);
        const training = await query(`select distinct a.course_title as name from o_training_assignment a where a.agency_id = $1 and a.user_id = $2 and a.deleted_at is null and a.completion_id is null and a.closed_reason is null and a.due_date < $3::date`, [ctx.agency.id, i.user_id, dayIn(ctx.agency.timezone)]);
        return { name: m.name, access: m.status === 'active', seat: m.seat, training_overdue: training.map((t) => t.name), not_in_package: [...new Set([...held.withheld.keys()].map((p) => catalogEntry(moduleOfPermission(p))?.name).filter(Boolean))] };
    } });
/** A plain quote for a budget or a funder. It says what is held and what was signed; it promises nothing about funding (2 CFR 200.319). */
async function quote(ctx) {
    const s = await subscriptionOf(ctx.agency.id);
    const { textToPdf } = await import('../documents/pdf.js');
    const info = platformInfo(ctx.agency);
    const amount = (n) => (n === null ? 'set by your agreement' : `$${n.toLocaleString('en-US', { minimumFractionDigits: 2 })}`);
    const part = (title, lines) => (lines.length ? [`## ${title}`, ...lines.map((l) => `- ${l}`), ''] : []);
    const text = [`Date: ${usDay(dayIn(ctx.agency.timezone))}`, '', ...part('Modules', s.modules), ...part('Health plans and programs', s.cells.map((c) => `${c.plan}, ${c.program}`)), ...part('Seats', s.seats.map((x) => `${x.name}: ${x.max ?? x.used}`)), ...part('Signed order', s.order.map((l) => `${l.item}, ${UNITS[l.unit].toLowerCase()}, ${l.quantity}: ${amount(l.amount)} (order ${l.order_ref}, from ${usDay(l.from_on)}${l.to_on ? ` to ${usDay(l.to_on)}` : ''})`)), ...(s.order.length ? [] : ['Prices: set by your agreement', '']), ...part('Documents on request', ['Security summary', 'Accessibility statement', info.baaReference ? `Business associate agreement ${info.baaReference}` : 'Business associate agreement'])].join('\n');
    return { name: `subscription-${dayIn(ctx.agency.timezone)}.pdf`, body: Buffer.from(await textToPdf({ title: 'Subscription summary', body: text, agencyName: ctx.agency.name })) };
}
export async function usageRoutes(app) {
    app.get('/api/package/quote', async (request, reply) => { const ctx = await requireMember(request); assertCan(ctx, 'setup.agency'); const f = await quote(ctx); await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', summary: 'Downloaded the subscription summary' }); return reply.header('content-type', 'application/pdf').header('content-disposition', `attachment; filename="${f.name}"`).send(f.body); });
    // ---- the console ----
    const mine = async (request, key) => { const o = await requireOperator(request, key); assertAgencyScope(o, z.uuid().parse(request.params.id)); return o; };
    const all = async (request, key) => { const o = await requireOperator(request, key); if (o.scopeAgencyId)
        throw badRequest('Your Operator account is limited to one agency.'); return o; };
    app.get('/api/console/agencies/:id/usage', async (request) => {
        await mine(request);
        const id = request.params.id;
        const a = await loadAgency(id);
        const p = request.query.month ? month.parse(request.query.month) : periodOf(a.timezone);
        if (p === periodOf(a.timezone)) {
            await syncSeats(id);
            await measure(id);
        }
        const info = platformInfo(a);
        const { types } = await listSeats(id);
        return { usage: await usageOf(id, p), this_month: periodOf(a.timezone), seat_types: types, order: await orderLines(id), units: Object.entries(UNITS).map(([value, label]) => ({ value, label })), meters: Object.entries(METERS).map(([value, [label]]) => ({ value, label })), settings: { active_member: info.activeMember, seat_counting: info.seatCounting, over_limit: info.overLimit }, choices: { active_member: Object.entries(ACTIVE_MEMBER).map(([value, label]) => ({ value, label })), seat_counting: Object.entries(SEAT_COUNTING).map(([value, label]) => ({ value, label })) }, notices: await query(`select meter, dim, period, level, n::float as n, max::float as max, at from pc_usage_notice where agency_id = $1 order by at desc limit 50`, [id]), sponsors: (await listSponsors()).filter((s) => s.counsel_reference) };
    });
    app.put('/api/console/agencies/:id/usage/settings', async (request) => { const o = await mine(request, 'entitlements.edit'); const id = request.params.id; const a = await loadAgency(id); const b = z.object({ active_member: z.enum(keys(ACTIVE_MEMBER)).nullable(), seat_counting: z.enum(keys(SEAT_COUNTING)).nullable(), over_limit: z.string().trim().max(500).nullable() }).parse(request.body); const was = platformInfo(a); await patchPlatformInfo(id, { activeMember: b.active_member, seatCounting: b.seat_counting, overLimit: b.over_limit || null }); await consoleAudit(o, { action: 'usage.settings', area: 'usage', agencyId: id, summary: `Changed how use is counted for ${a.name}.`, before: { active_member: was.activeMember, seat_counting: was.seatCounting, over_limit: was.overLimit }, after: b }); await measure(id, ['members']); return { ok: true }; });
    app.put('/api/console/agencies/:id/usage/limits', async (request) => { const o = await mine(request, 'entitlements.edit'); const raw = request.body; if (raw?.hard)
        throw badRequest('Limits never stop work. A limit cannot be set as a hard limit.'); await setLimit(o, request.params.id, z.object({ meter: z.enum(keys(METERS)), dim: z.string().max(60).nullish(), max: z.number().min(0, 'Limit cannot be negative.').max(1e12).nullable(), warn_percent: z.number().int().min(1).max(100).nullish(), order_ref: z.string().max(200).nullish(), reason: z.string().max(1000).nullish() }).parse(request.body)); return { ok: true }; });
    app.get('/api/console/agencies/:id/usage/reconcile', async (request) => { await mine(request); const q = z.object({ month, tolerance: z.coerce.number().min(0).max(100).default(5) }).parse(request.query); return { rows: await reconcileUsage(request.params.id, q.month, q.tolerance) }; });
    app.put('/api/console/agencies/:id/usage/vendor', async (request) => { await setVendorCount(await mine(request, 'entitlements.edit'), request.params.id, z.object({ meter: z.enum(['texts', 'ai_requests', 'ai_units', 'billing']), period: month, n: z.number().min(0) }).parse(request.body)); return { ok: true }; });
    app.get('/api/console/agencies/:id/usage/invoice', async (request, reply) => { const o = await mine(request); const p = month.parse(request.query.month); const x = await invoiceInputs(request.params.id, p); await consoleAudit(o, { action: 'usage.invoice', area: 'subscriptions', agencyId: request.params.id, summary: `Downloaded the invoice inputs for ${p}.` }); return reply.header('content-type', 'text/csv; charset=utf-8').header('content-disposition', `attachment; filename="invoice-inputs-${p}.csv"`).send([x.header, ...x.rows].map((r) => r.map(csvCell).join(',')).join('\r\n')); });
    const line = z.object({ item: z.string().trim().min(2, 'Item is required.').max(200), unit: z.enum(keys(UNITS)), quantity: z.number().min(0).max(1e9), amount: money.nullish(), from_on: day, to_on: day.nullish(), order_ref: z.string().trim().min(1, 'Order reference is required.').max(200), sponsor_id: z.uuid().nullish() });
    app.post('/api/console/agencies/:id/order', async (request) => { const o = await mine(request, 'entitlements.edit'); await requireConfirmed(request, o); await addOrderLine(o, request.params.id, line.parse(request.body)); return { ok: true }; });
    app.post('/api/console/agencies/:id/order/:line/end', async (request) => { const o = await mine(request, 'entitlements.edit'); await requireConfirmed(request, o); await endOrderLine(o, request.params.id, z.uuid().parse(request.params.line), z.object({ on: day }).parse(request.body).on); return { ok: true }; });
    app.get('/api/console/prices', async (request) => { await all(request); return { prices: await listPrices(), sponsors: await listSponsors(), units: Object.entries(UNITS).map(([value, label]) => ({ value, label })), seat_types: await query(`select key as value, name as label from pc_seat_type order by position`), today: dayIn(DEFAULT_ZONE, now()) }; });
    app.post('/api/console/prices', async (request) => { const o = await all(request, 'entitlements.edit'); await requireConfirmed(request, o); await addPrice(o, z.object({ item: z.string().trim().min(2, 'Item is required.').max(200), unit: z.enum(keys(UNITS)), seat_type: z.string().max(40).nullish(), amount: money, state: z.string().max(2).nullish(), from_on: day, note: z.string().max(500).nullish() }).parse(request.body)); return { ok: true }; });
    app.post('/api/console/sponsors', async (request) => { await saveSponsor(await all(request, 'entitlements.edit'), z.object({ id: z.uuid().nullish(), name: z.string().trim().min(2, 'Name is required.').max(200), counsel_reference: z.string().max(200).nullish() }).parse(request.body)); return { ok: true }; });
    // Once a day the meters of every agency are counted again, and a trainee whose placement ended loses access.
    let timer = null;
    let last = '';
    app.addHook('onReady', async () => { if (process.env.DISABLE_JOBS === 'true' || process.env.NODE_ENV === 'test' || timer)
        return; timer = setInterval(() => { const today = dayIn(DEFAULT_ZONE); if (last === today)
        return; last = today; void measureAll().catch((e) => app.log.error(e, 'Usage count failed')); }, 600_000); timer.unref(); });
    app.addHook('onClose', async () => { if (timer)
        clearInterval(timer); });
}
