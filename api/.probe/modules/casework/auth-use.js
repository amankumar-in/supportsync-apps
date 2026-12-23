// Where an authorization stands and what happened outside one. Units come from the charges, never from a typed count. A service
// with no authorization gets a flag that only a person clears. Precedent: the authorization worklists of athenahealth and Waystar
// (state, days left, units left, next action in one row) and the research rules for retroactive approval.
import { z } from 'zod';
import { query } from '../../db/client.js';
import { addDays, agencyToday, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { assertCan } from '../../lib/context.js';
import { badRequest, forbidden, logFailure } from '../../lib/errors.js';
import { count } from '../../lib/words.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { getRecord, listRecords, updateRecord } from '../../platform/engine.js';
import { createTask, closeTask, supervisorOf, sysCreate, sysUpdate } from '../clinical/common.js';
import { notify, systemCtx } from '../workflow/store.js';
const day = (v) => (v ? (v instanceof Date ? v.toISOString() : String(v)).slice(0, 10) : null);
const num = (v) => (v === null || v === undefined || v === '' ? null : Number(v));
const uniq = (list) => [...new Set(list)];
export const FLAG = 'auth_flag';
/** The state people work from. The stored status stays "approved" after the period ends, because services inside the period stay covered. */
export function authState(f, today, warn) {
    if (f.status === 'submitted')
        return 'waiting';
    if (f.status === 'pended')
        return 'more_info';
    if (!['approved', 'partial'].includes(f.status))
        return f.status;
    if (f.end && f.end < today)
        return f.renewalSent ? 'lapsed' : 'expired';
    if (f.approved !== null && f.used >= f.approved)
        return 'used_up';
    if (f.start && f.start > today)
        return 'future';
    if (f.approved !== null && f.approved > 0 && (f.used / f.approved) * 100 >= warn.percent)
        return 'low_units';
    if (f.end && !f.renewed && f.end <= addDays(today, warn.days))
        return 'ending';
    return 'active';
}
/** The day the units run out at the pace so far. Null when nothing was used yet or no units were stated. */
export function runsOut(approved, used, start, today) {
    if (approved === null || used <= 0 || !start || start >= today)
        return null;
    if (used >= approved)
        return today;
    const days = Math.max(1, Math.round((Date.parse(today) - Date.parse(start)) / 86_400_000));
    return addDays(today, Math.ceil((approved - used) / (used / days)));
}
/** The plan's number looks wrong for its kind. A warning only: the format comes from the plan's public guide. */
export function numberWarning(payerName, type, number) {
    if (!/cencal/i.test(payerName) || !number.trim())
        return null;
    const letter = type === 'outreach' ? 'A' : 'W';
    return new RegExp(`^${letter}\\d{7}$`, 'i').test(number.trim()) ? null : `CenCal Health numbers for ${type === 'outreach' ? 'outreach' : 'services'} are usually ${letter} and seven digits. Check the number on the plan’s notice. (From the plan’s public guide, not confirmed.)`;
}
export const authSettings = (agency) => {
    const raw = (agency.settings.casework ?? {});
    const days = Array.isArray(raw.authorizationAlertDays) ? raw.authorizationAlertDays.map(Number).filter((n) => Number.isInteger(n) && n > 0 && n <= 180) : [];
    const p = Number(raw.authorizationUnitPercent);
    return { unitPercent: Number.isInteger(p) && p >= 50 && p <= 100 ? p : 80, alertDays: (days.length ? days : [30, 14, 7]).sort((a, b) => b - a) };
};
/** Everything one authorization shows: units approved, used, booked and left, days left, and the services and visits behind them. */
export async function authUse(ctx, id) {
    assertCan(ctx, 'authorization.view');
    const a = await getRecord(ctx, 'authorization', id);
    const today = agencyToday(ctx);
    const s = authSettings(ctx.agency);
    const seesCharges = ctx.can('service_line.view');
    const { authorizationRoom } = await import('../scheduling/events.js');
    const approved = num(a.units_authorized);
    const used = Number(a.units_used ?? 0);
    const start = day(a.start_date);
    const end = day(a.end_date);
    const room = approved === null ? null : await authorizationRoom(ctx, id, { serviceCode: a.service_code ?? null, minutes: 60, excludeIds: [] });
    const booked = room?.units_left === null || room === null || approved === null ? null : Math.max(0, approved - used - room.units_left);
    const [others, services, visits, flags] = await Promise.all([
        query(`select id, number, status, to_char(start_date, 'YYYY-MM-DD') as start, to_char(end_date, 'YYYY-MM-DD') as "end", type, service_code from o_authorization where agency_id = $1 and member_id = $2 and payer_id = $3 and id <> $4 and deleted_at is null`, [ctx.agency.id, a.member_id, a.payer_id, id]),
        seesCharges ? query(`select id, number, to_char(service_date, 'YYYY-MM-DD') as "on", units::float as units, status from o_service_line where agency_id = $1 and authorization_id = $2 and deleted_at is null and coalesce(auth_counted, false) and status <> 'non_billable' order by service_date desc limit 200`, [ctx.agency.id, id]) : [],
        query(`select id, start_at as at, title, status from o_calendar_event where agency_id = $1 and authorization_id = $2 and deleted_at is null and start_at >= $3 and coalesce(status, '') not in ('cancelled', 'no_show') order by start_at limit 100`, [ctx.agency.id, id, now()]),
        couldCover(ctx, a),
    ]);
    const sameKind = others.filter((o) => ['approved', 'partial'].includes(o.status) && (o.type === 'outreach') === (a.type === 'outreach'));
    const isApproved = ['approved', 'partial'].includes(String(a.status));
    const overlaps = isApproved ? sameKind.filter((o) => (o.service_code ?? null) === (a.service_code ?? null) && (o.start ?? '0000') <= (end ?? '9999') && (start ?? '0000') <= (o.end ?? '9999')) : [];
    const [payer] = await query(`select name from o_payer where id = $1 and agency_id = $2`, [a.payer_id, ctx.agency.id]);
    const state = authState({ status: String(a.status), start, end, approved, used, renewalSent: others.some((o) => ['submitted', 'pended'].includes(o.status) && o.type !== 'outreach'), renewed: sameKind.some((o) => (o.end ?? '9999') > (end ?? '9999')) }, today, { percent: s.unitPercent, days: s.alertDays[0] });
    return {
        id, state, units: { approved, used, booked, left: approved === null ? null : Math.max(0, approved - used - (booked ?? 0)), type: a.unit_type ?? null }, days_left: end ? Math.round((Date.parse(end) - Date.parse(today)) / 86_400_000) : null, runs_out: runsOut(approved, used, start, today),
        overlaps: overlaps.map((o) => ({ id: o.id, number: o.number })), number_warning: a.plan_reference ? numberWarning(payer?.name ?? '', String(a.type ?? ''), String(a.plan_reference)) : null, coverage_ended_on: day(a.coverage_ended_on),
        services, visits, flags: isApproved ? flags : [], can_link: ctx.can('authorization.edit'),
    };
}
// ----- Services outside an authorization -----
/** The billing check found no authorization for a signed service: one open flag per charge, for a person to settle. */
export async function flagOutside(ctx, line, why) {
    const id = String(line.id);
    const [had] = await query(`select id, state, why from o_auth_flag where agency_id = $1 and service_line_id = $2 and deleted_at is null order by created_at desc limit 1`, [ctx.agency.id, id]);
    if (had && had.state === 'open') {
        if (had.why !== why)
            await sysUpdate(ctx, FLAG, had.id, { why });
        return;
    }
    if (had?.state === 'cleared')
        return;
    await sysCreate(ctx, FLAG, { service_line_id: id, note_id: line.note_id ?? null, member_id: line.member_id, payer_id: line.payer_id, episode_id: line.episode_id ?? null, service_date: day(line.service_date), state: 'open', why, found_on: agencyToday(ctx) });
}
/** The charge no longer needs an authorization, or was voided: nothing is left to settle. */
export async function dropFlag(ctx, lineId, reason) {
    for (const f of await query(`select id from o_auth_flag where agency_id = $1 and service_line_id = $2 and deleted_at is null and state = 'open'`, [ctx.agency.id, lineId]))
        await sysUpdate(ctx, FLAG, f.id, { state: 'cleared', cleared_on: agencyToday(ctx), cleared_by: ctx.user.id.startsWith('system') ? null : ctx.user.id, reason }, reason);
}
/** Whether a service flagged earlier still waits for a person to link it. A later approval alone does not clear it. */
export async function openFlagFor(ctx, lineId) { const [f] = await query(`select id from o_auth_flag where agency_id = $1 and service_line_id = $2 and deleted_at is null and state = 'open' limit 1`, [ctx.agency.id, lineId]); return f ?? null; }
/** Open flags whose service falls inside an approved authorization. */
async function couldCover(ctx, a) {
    return query(`select f.id, to_char(f.service_date, 'YYYY-MM-DD') as "on", l.number as charge, l.service_code as code, l.units::float as units, coalesce(l.is_outreach, false) as outreach from o_auth_flag f join o_service_line l on l.id = f.service_line_id
      where f.agency_id = $1 and f.member_id = $2 and f.payer_id = $3 and f.deleted_at is null and f.state = 'open' and ($4::date is null or f.service_date >= $4::date) and ($5::date is null or f.service_date <= $5::date) and ($6::text is null or l.service_code = $6) and coalesce(l.is_outreach, false) = $7 order by f.service_date`, [ctx.agency.id, a.member_id, a.payer_id, day(a.start_date), day(a.end_date), a.service_code ?? null, a.type === 'outreach']);
}
defineAction({
    name: 'link_services_to_authorization', title: 'Link services to an authorization', effect: 'change', permission: ['authorization.edit'], description: 'Links services that were given without an authorization to an approved one that covers them. Their charges are checked again.',
    input: z.object({ authorization_id: z.uuid().describe('The approved authorization.'), flag_ids: z.array(z.uuid()).min(1, 'Choose at least one service.').max(200).describe('The open flags of the services to link.') }),
    run: async (ctx, i) => {
        const a = await getRecord(ctx, 'authorization', i.authorization_id);
        if (!['approved', 'partial'].includes(String(a.status)))
            throw fieldError('authorization_id', 'Choose an approved authorization.');
        const fits = new Map((await couldCover(ctx, a)).map((f) => [f.id, f]));
        const wrong = i.flag_ids.filter((f) => !fits.has(f));
        if (wrong.length)
            throw fieldError('flag_ids', `${count(wrong.length, 'service')} ${wrong.length === 1 ? 'is' : 'are'} not covered by this authorization. Reload the list.`);
        const left = num(a.units_authorized) === null ? Infinity : Number(a.units_authorized) - Number(a.units_used ?? 0);
        const need = i.flag_ids.reduce((n, f) => n + fits.get(f).units, 0);
        if (need > left)
            throw fieldError('flag_ids', `These services need ${count(need, 'unit')} and the authorization has ${Math.max(0, left)} left.`);
        const { recheckLine } = await import('../billing/lines.js');
        const linked = [];
        for (const id of i.flag_ids) {
            const f = await getRecord(ctx, FLAG, id, { system: true });
            await sysUpdate(ctx, FLAG, id, { state: 'linked', authorization_id: a.id, cleared_on: agencyToday(ctx), cleared_by: ctx.user.id, reason: `Covered by ${String(a.number)}` }, `Linked to ${String(a.number)}`);
            await sysUpdate(ctx, 'service_line', String(f.service_line_id), { authorization_id: a.id }, `Linked to authorization ${String(a.number)}`);
            await recheckLine(ctx, String(f.service_line_id));
            linked.push(id);
        }
        return { linked: linked.length };
    },
});
defineAction({
    name: 'clear_outside_authorization', title: 'Clear an outside authorization flag', effect: 'change', permission: ['authorization.edit'], description: 'Clears the flag of a service that needs no authorization, with the plan’s rule or answer that says so. The charge is released from that hold.',
    input: z.object({ flag_id: z.uuid().describe('The open flag.'), basis: z.enum(['plan_rule', 'plan_answer', 'not_billed']).describe('Why no authorization is needed.'), reference: z.string().trim().min(3, 'Reference is required.').max(500).describe('The rule, or who at the plan said so and when.') }),
    run: async (ctx, i) => {
        if (!ctx.can('notes.cosign') && !ctx.can('billing.submit') && !ctx.can('setup.agency'))
            throw forbidden('A supervisor or billing staff clears this flag.');
        const f = await getRecord(ctx, FLAG, i.flag_id);
        if (f.state !== 'open')
            throw badRequest('This flag is already settled.');
        await sysUpdate(ctx, FLAG, f.id, { state: 'cleared', basis: i.basis, reason: i.reference, cleared_on: agencyToday(ctx), cleared_by: ctx.user.id }, i.reference);
        const { recheckLine } = await import('../billing/lines.js');
        await recheckLine(ctx, String(f.service_line_id));
        return { cleared: true };
    },
});
// ----- Streamlined period -----
/** The recorded arrangement that lets the agency start before the plan decides (ELIG-239, ELIG-240). */
export async function arrangementFor(ctx, payerId, populations, on) {
    const rows = await query(`select * from o_streamlined_arrangement where agency_id = $1 and payer_id = $2 and deleted_at is null and confirmed_on is not null and effective_from <= $3::date and (effective_to is null or effective_to >= $3::date)`, [ctx.agency.id, payerId, on]);
    return rows.find((r) => { const p = r.populations ?? []; return !p.length || p.some((x) => populations.includes(x)); }) ?? null;
}
// ----- The worklist -----
export async function authWorklist(ctx, options = {}) {
    assertCan(ctx, 'authorization.view');
    const today = agencyToday(ctx);
    const s = authSettings(ctx.agency);
    const { records } = await listRecords(ctx, 'authorization', { sort: [{ field: 'end_date', dir: 'asc' }], pageSize: 2000 });
    const extra = new Map((await query(`select a.id, coalesce(e.care_manager_id, a.owner_id) as owner, u.name, coalesce(e.stage, '') = 'closed' as closed,
            exists (select 1 from o_authorization n where n.agency_id = a.agency_id and n.member_id = a.member_id and n.payer_id = a.payer_id and n.id <> a.id and n.deleted_at is null and n.status in ('submitted', 'pended') and coalesce(n.type, '') <> 'outreach') as renewal,
            exists (select 1 from o_authorization n where n.agency_id = a.agency_id and n.member_id = a.member_id and n.payer_id = a.payer_id and n.id <> a.id and n.deleted_at is null and n.status in ('approved', 'partial') and coalesce(n.type, '') <> 'outreach' and n.end_date > a.end_date) as renewed
       from o_authorization a left join o_episode e on e.id = a.episode_id left join "user" u on u.id = coalesce(e.care_manager_id, a.owner_id) where a.agency_id = $1 and a.deleted_at is null`, [ctx.agency.id])).map((r) => [r.id, r]));
    const rows = records.map((a) => {
        const x = extra.get(a.id);
        const approved = num(a.units_authorized);
        const used = Number(a.units_used ?? 0);
        const end = day(a.end_date);
        const state = authState({ status: String(a.status), start: day(a.start_date), end, approved, used, renewalSent: x?.renewal ?? false, renewed: x?.renewed ?? false }, today, { percent: s.unitPercent, days: s.alertDays[0] });
        return { id: a.id, number: a.number, member_id: a.member_id, member: a._labels?.member_id ?? '', payer: a._labels?.payer_id ?? '', type: a.type, status: a.status, state, reference: a.plan_reference ?? null, start: day(a.start_date), end, approved, used, days_left: end ? Math.round((Date.parse(end) - Date.parse(today)) / 86_400_000) : null, due: day(a.status === 'pended' ? a.info_due : a.decision_due), owner_id: x?.owner ?? null, owner: x?.name ?? null, closed: x?.closed ?? false, renewed: x?.renewed ?? false, coverage_ended_on: day(a.coverage_ended_on) };
    }).filter((r) => !options.mine || r.owner_id === ctx.user.id);
    const flags = (await listRecords(ctx, FLAG, { filters: [{ field: 'state', op: 'eq', value: 'open' }], sort: [{ field: 'service_date', dir: 'asc' }], pageSize: 1000 })).records;
    const owners = new Map((await query(`select f.id, e.care_manager_id as owner, u.name, l.number as charge from o_auth_flag f join o_service_line l on l.id = f.service_line_id left join o_episode e on e.id = f.episode_id left join "user" u on u.id = e.care_manager_id where f.agency_id = $1 and f.state = 'open'`, [ctx.agency.id])).map((r) => [r.id, r]));
    const outside = flags.map((f) => { const o = owners.get(f.id); return { id: f.id, member_id: f.member_id, member: f._labels?.member_id ?? '', payer: f._labels?.payer_id ?? '', on: day(f.service_date), age: Math.round((Date.parse(today) - Date.parse(day(f.service_date))) / 86_400_000), why: f.why, line_id: f.service_line_id, charge: o?.charge ?? '', owner_id: o?.owner ?? null, owner: o?.name ?? null }; }).filter((r) => !options.mine || r.owner_id === ctx.user.id);
    return { rows, outside, today, settings: s, can_clear: ctx.can('authorization.edit') && (ctx.can('notes.cosign') || ctx.can('billing.submit') || ctx.can('setup.agency')) };
}
// ----- What the daily job does -----
/** Units reaching the agency's threshold: the care manager, the supervisor and billing hear once, and a renewal task is made. */
export async function flagUnits() {
    let told = 0;
    const rows = await query(`select a.id, a.agency_id, a.number, a.member_id, a.episode_id, a.units_authorized::float as approved, coalesce(a.units_used, 0)::float as used, coalesce(e.care_manager_id, a.owner_id) as owner, g.settings, g.timezone from o_authorization a join agency g on g.id = a.agency_id left join o_episode e on e.id = a.episode_id
      where a.deleted_at is null and a.status in ('approved', 'partial') and a.units_authorized > 0 and a.units_alerted_on is null and coalesce(e.stage, '') <> 'closed' and (a.end_date is null or a.end_date >= agency_day(a.agency_id, $1::timestamptz))`, [now()]);
    for (const a of rows) {
        const s = authSettings({ settings: a.settings ?? {} });
        const percent = Math.round((a.used / a.approved) * 100);
        if (percent < s.unitPercent)
            continue;
        const ctx = await systemCtx(a.agency_id);
        const supervisor = a.owner ? await supervisorOf(ctx, a.owner, a.episode_id) : null;
        const billing = await query(`select m.user_id from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' and r.key = 'billing_specialist'`, [a.agency_id]);
        await sysUpdate(ctx, 'authorization', a.id, { units_alerted_on: dayIn(a.timezone, now()) }, `${percent}% of the units are used`);
        for (const id of uniq([a.owner, supervisor, ...billing.map((b) => b.user_id)].filter((x) => Boolean(x))))
            await notify(a.agency_id, id, { title: `Authorization ${a.number}: ${count(a.approved - a.used, 'unit')} left of ${a.approved}`, body: 'Ask the plan for more units, or start the renewal.', link: `/o/authorization/${a.id}`, kind: 'action' });
        if (a.owner)
            await createTask(ctx, { subject: `Ask the plan for more units on ${a.number}`, assignee_id: a.owner, member_id: a.member_id, episode_id: a.episode_id, due_date: addDays(dayIn(a.timezone, now()), 3), priority: 'high', source: 'Authorization', source_key: `authorization:${a.id}:units` });
        told += 1;
    }
    return told;
}
/** One renewal task at the first reminder, due by the payer's own lead time before the period ends (ELIG-208, ELIG-209). */
export async function renewalTask(agencyId, a) {
    if (!a.owner)
        return;
    const ctx = await systemCtx(agencyId);
    const [r] = await query(`select p.renewal_lead_days::int as lead, a.episode_id, e.backup_care_manager_id as backup from o_authorization a join o_payer p on p.id = a.payer_id left join o_episode e on e.id = a.episode_id where a.id = $1`, [a.id]);
    const due = addDays(a.end_date, -(r?.lead ?? 10));
    const task = await createTask(ctx, { subject: `Send the renewal of ${a.number} to the plan`, assignee_id: a.owner, member_id: a.member_id, episode_id: r?.episode_id ?? null, due_date: due < a.today ? a.today : due, priority: 'high', source: 'Authorization', source_key: `authorization:${a.id}:renew`, description: `It ends on ${a.end_date.slice(5, 7)}/${a.end_date.slice(8, 10)}/${a.end_date.slice(0, 4)}. The plan wants a renewal ${count(r?.lead ?? 10, 'day')} before that.` });
    if (r?.backup)
        await updateRecord(ctx, 'task', task.id, { watcher_ids: uniq([...(task.watcher_ids ?? []), r.backup]) }, { system: true }).catch(logFailure('Adding the backup to an authorization task'));
}
export const endRenewalTask = (ctx, authorizationId) => closeTask(ctx, `authorization:${authorizationId}:renew`);
