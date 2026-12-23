// Seats, limits and use. Every active staff account holds one seat of a type; limits are soft, so nobody is stopped by one: the overage is
// shown and told. Meters are counts for a month, taken from the records, and name nobody.
// Precedents: Salesforce company information (licenses used and left), Stripe meters and Atlassian billing (use against the plan).
import { query } from '../../db/client.js';
import { dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import { registerDdl } from '../../platform/ddl.js';
import { consoleAudit } from './access.js';
import { loadAgency, platformInfo } from './tenant-info.js';
registerDdl(`create table if not exists pc_seat_type (key text primary key, name text not null, position integer not null, counted boolean not null default true)`, `insert into pc_seat_type (key, name, position) values ('admin', 'Admin and oversight', 1), ('full', 'Full staff', 2), ('billing', 'Billing', 3), ('trainee', 'Trainee', 4), ('read_only', 'Read-only', 5) on conflict do nothing`, `create table if not exists pc_seat (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, user_id text not null, type text not null, fixed boolean not null default false, ends_on date, assigned_at timestamptz not null, assigned_by_name text not null, released_at timestamptz, released_by_name text, reason text)`, `create unique index if not exists pc_seat_open_idx on pc_seat (agency_id, user_id) where released_at is null`, `create table if not exists pc_limit (agency_id uuid not null references agency(id) on delete cascade, meter text not null, dim text not null default '', max numeric not null, warn_percent integer not null default 80, order_ref text, set_by_name text not null, set_at timestamptz not null, primary key (agency_id, meter, dim))`, `create table if not exists pc_usage (agency_id uuid not null references agency(id) on delete cascade, meter text not null, period text not null, dim text not null default '', n numeric not null, at timestamptz not null, primary key (agency_id, meter, period, dim))`, 
// When a meter was last counted for a month, and whether that worked. Without a line here a month was never counted, which is not zero.
`create table if not exists pc_usage_run (agency_id uuid not null references agency(id) on delete cascade, meter text not null, period text not null, at timestamptz not null, ok boolean not null, primary key (agency_id, meter, period))`, `create table if not exists pc_usage_notice (agency_id uuid not null references agency(id) on delete cascade, meter text not null, dim text not null, period text not null, level text not null, n numeric not null, max numeric not null, at timestamptz not null, primary key (agency_id, meter, dim, period, level))`, `create table if not exists pc_vendor_count (agency_id uuid not null references agency(id) on delete cascade, meter text not null, period text not null, n numeric not null, entered_by_name text not null, entered_at timestamptz not null, primary key (agency_id, meter, period))`);
export const METERS = { seats: ['Seats', 'seat'], members: ['Active members', 'member'], cells: ['Health plans and programs in go-live', 'cell'], texts: ['Text segments', 'segment'], ai_requests: ['AI requests', 'request'], ai_units: ['AI cost units', 'unit'], billing: ['Claims sent and remittances received', 'transaction'], storage: ['Storage', 'GB'] };
export const ACTIVE_MEMBER = { open_case: 'Open case in the month', service: 'At least one billable service in the month', enrolled_last_day: 'Enrolled on the last day of the month' };
export const SEAT_COUNTING = { assigned: 'Every seat assigned at any time in the month', peak: 'The highest number at one time' };
// ---------- Seats ----------
const BY_ROLE = { agency_admin: 'admin', supervisor: 'full', care_manager: 'full', intake_coordinator: 'full', clinician: 'full', nurse: 'full', prescriber: 'full', outreach_marketing: 'full', billing_specialist: 'billing', privacy_officer: 'admin', trainee: 'trainee', auditor: 'read_only' };
/** The seat type of a role: chosen by the agency, else the usual one, else full staff for a role the agency made. */
export const seatTypeOf = (settings, role) => settings.seat_roles?.[role.id] ?? BY_ROLE[role.key] ?? 'full';
/** Gives a seat to everybody who works here and has none, takes it back from who left, and ends a trainee's on the last day. */
export async function syncSeats(agencyId) {
    const a = await loadAgency(agencyId);
    const today = dayIn(a.timezone);
    const at = now();
    await query(`update pc_seat s set released_at = $2, released_by_name = 'SupportSync', reason = 'Access ended' where s.agency_id = $1 and s.released_at is null and not exists (select 1 from membership m where m.agency_id = s.agency_id and m.user_id = s.user_id and m.status = 'active')`, [agencyId, at]);
    const people = await query(`select m.user_id, r.id as role_id, r.key as role_key, to_char(p.end_date, 'YYYY-MM-DD') as end_date, s.id as seat_id, s.type, s.fixed, exists (select 1 from pc_seat x where x.agency_id = m.agency_id and x.user_id = m.user_id and x.reason = 'Released') as had from membership m join role r on r.id = m.role_id left join o_staff_profile p on p.agency_id = m.agency_id and p.user_id = m.user_id and p.deleted_at is null left join pc_seat s on s.agency_id = m.agency_id and s.user_id = m.user_id and s.released_at is null where m.agency_id = $1 and m.status = 'active'`, [agencyId]);
    for (const p of people) {
        const type = seatTypeOf(a.settings, { id: p.role_id, key: p.role_key });
        const ends = type === 'trainee' ? p.end_date : null;
        if (ends && ends < today) {
            await query(`update membership set status = 'deactivated', updated_at = $3 where agency_id = $1 and user_id = $2`, [agencyId, p.user_id, at]);
            await query(`update pc_seat set released_at = $3, released_by_name = 'SupportSync', reason = 'Placement ended' where agency_id = $1 and user_id = $2 and released_at is null`, [agencyId, p.user_id, at]);
            await audit({ agencyId, userId: null, userName: 'SupportSync', action: 'setup', object: 'user', recordId: p.user_id, summary: 'Access ended with the placement' });
            await (await import('../workforce/handover.js')).afterLeaving(agencyId, p.user_id, null);
            continue;
        }
        if (!p.seat_id) {
            if (!p.had)
                await query(`insert into pc_seat (agency_id, user_id, type, ends_on, assigned_at, assigned_by_name) values ($1,$2,$3,$4,$5,'SupportSync') on conflict do nothing`, [agencyId, p.user_id, type, ends, at]);
        }
        else if (!p.fixed && p.type !== type)
            await query(`update pc_seat set type = $2, ends_on = $3 where id = $1`, [p.seat_id, type, ends]);
        else
            await query(`update pc_seat set ends_on = $2 where id = $1 and ends_on is distinct from $2::date`, [p.seat_id, ends]);
    }
}
export async function listSeats(agencyId) {
    await syncSeats(agencyId);
    const seats = await query(`select m.user_id, u.name, u.email, r.name as role, r.key as role_key, r.id as role_id, m.status, s.type, coalesce(s.fixed, false) as fixed, to_char(s.ends_on, 'YYYY-MM-DD') as ends_on, s.assigned_at, (select max(x.created_at) from session x where x.user_id = m.user_id) as last_sign_in from membership m join "user" u on u.id = m.user_id join role r on r.id = m.role_id left join pc_seat s on s.agency_id = m.agency_id and s.user_id = m.user_id and s.released_at is null where m.agency_id = $1 and m.user_id not like 'system%' order by u.name`, [agencyId]);
    const limits = await query(`select dim, max from pc_limit where agency_id = $1 and meter = 'seats'`, [agencyId]);
    const types = await query(`select key, name from pc_seat_type order by position`);
    const all = limits.find((l) => !l.dim);
    return { seats, total: { used: seats.filter((s) => s.type).length, max: all ? Number(all.max) : null }, types: types.map((t) => ({ ...t, used: seats.filter((s) => s.type === t.key).length, max: limits.find((l) => l.dim === t.key) ? Number(limits.find((l) => l.dim === t.key).max) : null })) };
}
export async function setSeats(agencyId, by, input) {
    await syncSeats(agencyId);
    if (input.do === 'release' && input.user_ids.includes(by.id))
        throw badRequest('You cannot release your own seat.');
    if (input.do === 'assign' && input.type && !(await query(`select 1 from pc_seat_type where key = $1`, [input.type])).length)
        throw badRequest('Seat type: choose one from the list.');
    const a = await loadAgency(agencyId);
    let n = 0;
    if (input.do === 'release') {
        const admins = await query(`select m.user_id from membership m join role r on r.id = m.role_id join pc_seat s on s.agency_id = m.agency_id and s.user_id = m.user_id and s.released_at is null where m.agency_id = $1 and m.status = 'active' and r.permissions @> array['setup.users', 'setup.roles']`, [agencyId]);
        if (admins.length && admins.every((x) => input.user_ids.includes(x.user_id)))
            throw badRequest('This is the only person who can manage users and roles. Give that access to someone else first.');
    }
    for (const id of input.user_ids) {
        const [m] = await query(`select r.id as role_id, r.key as role_key, u.name, (select s.id from pc_seat s where s.agency_id = m.agency_id and s.user_id = m.user_id and s.released_at is null) as open from membership m join role r on r.id = m.role_id join "user" u on u.id = m.user_id where m.agency_id = $1 and m.user_id = $2 and m.status = 'active'`, [agencyId, id]);
        if (!m)
            throw badRequest('Only people with access can hold a seat.');
        if (input.do === 'release') {
            if (!m.open)
                continue;
            await query(`update pc_seat set released_at = $2, released_by_name = $3, reason = 'Released' where id = $1`, [m.open, now(), by.name]);
            await (await import('../workforce/handover.js')).afterLeaving(agencyId, id, by.id);
        }
        else {
            const type = input.type || seatTypeOf(a.settings, { id: m.role_id, key: m.role_key });
            if (m.open)
                await query(`update pc_seat set type = $2, fixed = $3 where id = $1`, [m.open, type, Boolean(input.type)]);
            else {
                await query(`update pc_seat set reason = 'Assigned again' where agency_id = $1 and user_id = $2 and reason = 'Released'`, [agencyId, id]);
                await query(`insert into pc_seat (agency_id, user_id, type, fixed, assigned_at, assigned_by_name) values ($1,$2,$3,$4,$5,$6)`, [agencyId, id, type, Boolean(input.type), now(), by.name]);
            }
        }
        n++;
        await audit({ agencyId, userId: by.id, userName: by.name, action: 'setup', object: 'user', recordId: id, recordLabel: m.name, summary: input.do === 'release' ? 'Released the seat' : 'Assigned a seat' });
    }
    await measure(agencyId, ['seats']);
    return n;
}
/** True when an administrator took this person's seat back. An agency without a package has no seats to hold. */
export const SEAT_OUT = `exists (select 1 from pc_seat s where s.agency_id = m.agency_id and s.user_id = m.user_id and s.reason = 'Released') and not exists (select 1 from pc_seat s where s.agency_id = m.agency_id and s.user_id = m.user_id and s.released_at is null)`;
// ---------- Meters ----------
export const periodOf = (zone, at = now()) => dayIn(zone, at).slice(0, 7);
/** Counts one meter from the records of a month. */
async function count(agencyId, meter, period) {
    const from = `${period}-01`;
    const inMonth = (c) => `${c} >= ($2::date::timestamp at time zone (select timezone from agency where id = $1)) and ${c} < (($2::date + interval '1 month')::timestamp at time zone (select timezone from agency where id = $1))`;
    const v = [agencyId, from];
    const rows = async (sql, values = v) => (await query(sql, values)).map((r) => ({ dim: r.dim ?? '', n: Number(r.n) }));
    switch (meter) {
        case 'seats': return rows(`select type as dim, count(*) as n from pc_seat where agency_id = $1 and released_at is null group by 1`, [agencyId]);
        case 'members': {
            const by = platformInfo(await loadAgency(agencyId)).activeMember;
            if (!by)
                return [];
            const e = `select count(distinct member_id) as n, '' as dim from o_episode where agency_id = $1 and deleted_at is null and coalesce(stage, '') <> 'referral'`;
            return by === 'service' ? rows(`select count(distinct member_id) as n, '' as dim from o_service_line where agency_id = $1 and deleted_at is null and status <> 'non_billable' and service_date >= $2::date and service_date < $2::date + interval '1 month'`) : by === 'open_case' ? rows(`${e} and coalesce(enrolled_on, agency_day(agency_id, created_at)) < $2::date + interval '1 month' and (closed_on is null or closed_on >= $2::date)`) : rows(`${e} and enrolled_on < $2::date + interval '1 month' and (closed_on is null or closed_on >= $2::date + interval '1 month')`);
        }
        case 'cells': return rows(`select '' as dim, count(*) as n from pc_cell where agency_id = $1`, [agencyId]);
        // A text is billed by segment: 160 plain characters, or 153 each when it is longer; 70 and 67 with other characters.
        case 'texts': return rows(`select coalesce(kind, 'other') as dim, sum(case when body ~ '[^\\x01-\\x7f]' then case when length(body) <= 70 then 1 else ceil(length(body) / 67.0) end else case when length(body) <= 160 then 1 else ceil(length(body) / 153.0) end end) as n from outbox_message where agency_id = $1 and channel = 'sms' and status in ('sent', 'delivered') and ${inMonth('coalesce(sent_at, created_at)')} group by 1`);
        case 'billing': return [...(await rows(`select 'claims' as dim, count(*) as n from o_claim_submission where agency_id = $1 and deleted_at is null and status not in ('drafted', 'simulated', 'test') and ${inMonth('sent_at')}`)), ...(await rows(`select 'remittances' as dim, count(*) as n from o_remittance where agency_id = $1 and deleted_at is null and ${inMonth('created_at')}`))];
        case 'storage': return rows(`select '' as dim, round(coalesce(sum(size), 0) / 1073741824.0, 9) as n from doc_blob where agency_id = $1`, [agencyId]);
        // The provider's cost unit is a thousand tokens. Questions and answers are never read here.
        case 'ai_requests': return rows(`select role_key as dim, count(*) as n from assistant_run where agency_id = $1 and ${inMonth('started_at')} group by 1`);
        case 'ai_units': return rows(`select role_key as dim, round(sum(input_tokens + output_tokens) / 1000.0, 1) as n from assistant_run where agency_id = $1 and ${inMonth('started_at')} group by 1`);
    }
}
/** Brings the meters of this month up to date and tells the people concerned when a limit is near or passed. */
export async function measure(agencyId, only = null, month = null) {
    const a = await loadAgency(agencyId);
    const period = month ?? periodOf(a.timezone);
    for (const meter of only ?? Object.keys(METERS)) {
        const ran = (ok) => query(`insert into pc_usage_run (agency_id, meter, period, at, ok) values ($1,$2,$3,$4,$5) on conflict (agency_id, meter, period) do update set at = excluded.at, ok = excluded.ok`, [agencyId, meter, period, now(), ok]);
        let list;
        try {
            list = await count(agencyId, meter, period);
        }
        catch (e) {
            console.error('A meter could not be counted', meter, e.message);
            await ran(false);
            continue;
        }
        await query(`delete from pc_usage where agency_id = $1 and meter = $2 and period = $3 and not dim = any($4)`, [agencyId, meter, period, list.map((x) => x.dim)]);
        for (const x of list)
            await query(`insert into pc_usage (agency_id, meter, period, dim, n, at) values ($1,$2,$3,$4,$5,$6) on conflict (agency_id, meter, period, dim) do update set n = excluded.n, at = excluded.at`, [agencyId, meter, period, x.dim, x.n, now()]);
        await ran(true);
    }
    if (month)
        return;
    for (const l of await query(`select meter, dim, max, warn_percent from pc_limit where agency_id = $1`, [agencyId])) {
        const [u] = await query(`select coalesce(sum(n), 0) as n from pc_usage where agency_id = $1 and meter = $2 and period = $3 and ($4 = '' or dim = $4)`, [agencyId, l.meter, period, l.dim]);
        const n = Number(u.n);
        const max = Number(l.max);
        const level = n > max ? 'over' : n >= (max * l.warn_percent) / 100 ? 'near' : null;
        if (!level)
            continue;
        const made = await query(`insert into pc_usage_notice (agency_id, meter, dim, period, level, n, max, at) values ($1,$2,$3,$4,$5,$6,$7,$8) on conflict do nothing returning 1`, [agencyId, l.meter, l.dim, period, level, n, max, now()]);
        if (!made.length)
            continue;
        const what = `${METERS[l.meter][0]}: ${n} of ${max}`;
        const people = await query(`select m.user_id from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.status = 'active' and r.key = 'agency_admin'`, [agencyId]);
        const { notifyMany } = await import('../messaging/notify.js');
        await notifyMany(agencyId, people.map((p) => p.user_id), { kind: 'warning', title: level === 'over' ? 'Your agency is over a limit' : 'Your agency is close to a limit', body: `${what}. Nothing is stopped.`, link: '/setup/package' });
        if (level === 'over')
            await consoleAudit(null, { action: 'limit.over', area: 'usage', agencyId, target: l.meter, summary: `${a.name} is over its limit. ${what}.` });
    }
}
export async function measureAll() {
    for (const a of await query(`select id from agency where status <> 'closed'`)) {
        try {
            await syncSeats(a.id);
            await measure(a.id);
            const info = await loadAgency(a.id);
            const today = dayIn(info.timezone);
            // The last hours of a month are counted in the first days of the next one. Seats, plans and storage are what they were on the last count.
            if (Number(today.slice(8)) <= 3)
                await measure(a.id, ['members', 'texts', 'ai_requests', 'ai_units', 'billing'], periodOf(info.timezone, new Date(now().getTime() - 4 * 86_400_000)));
        }
        catch (e) {
            console.error('Usage could not be measured', a.id, e.message);
        }
    }
}
export async function usageOf(agencyId, period) {
    const a = await loadAgency(agencyId);
    const p = period ?? periodOf(a.timezone);
    const used = await query(`select meter, dim, n from pc_usage where agency_id = $1 and period = $2`, [agencyId, p]);
    const limits = await query(`select meter, dim, max, warn_percent from pc_limit where agency_id = $1`, [agencyId]);
    const types = new Map((await query(`select key, name from pc_seat_type`)).map((t) => [t.key, t.name]));
    const lines = [];
    const runs = new Map((await query(`select meter, ok from pc_usage_run where agency_id = $1 and period = $2`, [agencyId, p])).map((r) => [r.meter, r.ok]));
    const line = (meter, dim, n) => { const l = limits.find((x) => x.meter === meter && x.dim === dim); const max = l ? Number(l.max) : null; lines.push({ meter, name: METERS[meter][0], dim, label: dim ? types.get(dim) ?? dim.replace(/_/g, ' ') : METERS[meter][0], n, max, warn_percent: l?.warn_percent ?? null, state: meter === 'members' && !platformInfo(a).activeMember ? 'not_defined' : !runs.has(meter) ? 'not_counted' : !runs.get(meter) ? 'failed' : max === null ? 'no_limit' : n > max ? 'over' : n >= (max * l.warn_percent) / 100 ? 'near' : 'ok' }); };
    for (const meter of Object.keys(METERS)) {
        line(meter, '', used.filter((u) => u.meter === meter).reduce((s, u) => s + Number(u.n), 0));
        for (const u of used.filter((x) => x.meter === meter && x.dim))
            line(meter, u.dim, Number(u.n));
        for (const l of limits.filter((x) => x.meter === meter && x.dim && !used.some((u) => u.meter === meter && u.dim === x.dim)))
            line(meter, l.dim, 0);
    }
    return { period: p, lines, months: (await query(`select distinct period from pc_usage where agency_id = $1 order by 1 desc limit 24`, [agencyId])).map((x) => x.period) };
}
/** Limits are soft by design: there is no setting that would make one stop work. */
export async function setLimit(o, agencyId, input) {
    if (!input.order_ref?.trim() && !input.reason?.trim())
        throw badRequest('Order reference or reason is required.');
    const a = await loadAgency(agencyId);
    const dim = input.dim ?? '';
    if (input.meter === 'seats' && dim && !(await query(`select 1 from pc_seat_type where key = $1`, [dim])).length)
        throw notFound('Seat type');
    const [before] = await query(`select max from pc_limit where agency_id = $1 and meter = $2 and dim = $3`, [agencyId, input.meter, dim]);
    if (input.max === null)
        await query(`delete from pc_limit where agency_id = $1 and meter = $2 and dim = $3`, [agencyId, input.meter, dim]);
    else
        await query(`insert into pc_limit (agency_id, meter, dim, max, warn_percent, order_ref, set_by_name, set_at) values ($1,$2,$3,$4,$5,$6,$7,$8) on conflict (agency_id, meter, dim) do update set max = excluded.max, warn_percent = excluded.warn_percent, order_ref = excluded.order_ref, set_by_name = excluded.set_by_name, set_at = excluded.set_at`, [agencyId, input.meter, dim, input.max, input.warn_percent ?? 80, input.order_ref?.trim() || null, o.user.name, now()]);
    await query(`delete from pc_usage_notice where agency_id = $1 and meter = $2 and dim = $3`, [agencyId, input.meter, dim]);
    await consoleAudit(o, { action: 'limit.set', area: 'usage', agencyId, target: input.meter, summary: `${a.name}: the limit of ${METERS[input.meter][0].toLowerCase()}${dim ? ` (${dim.replace(/_/g, ' ')})` : ''} is ${input.max === null ? 'removed' : input.max}.`, before: before ? Number(before.max) : null, after: input.max, reason: input.reason ?? input.order_ref ?? null, agencySummary: `Your limit of ${METERS[input.meter][0].toLowerCase()} is ${input.max === null ? 'removed' : `now ${input.max}`}.` });
    await measure(agencyId, [input.meter]);
}
/** What is known only for today: an earlier month cannot be counted again. */
const NOW_ONLY = new Set(['seats', 'cells', 'storage']);
/** Counts again from the records, and against what a vendor reported, and says where the meter differs. */
export async function reconcileUsage(agencyId, period, tolerance) {
    const current = periodOf((await loadAgency(agencyId)).timezone);
    const out = [];
    for (const meter of Object.keys(METERS)) {
        const [u] = await query(`select coalesce(sum(n), 0) as n from pc_usage where agency_id = $1 and meter = $2 and period = $3`, [agencyId, meter, period]);
        const metered = Number(u.n);
        const recounted = NOW_ONLY.has(meter) && period !== current ? null : await count(agencyId, meter, period).then((l) => l.reduce((s, x) => s + x.n, 0));
        const [v] = await query(`select n from pc_vendor_count where agency_id = $1 and meter = $2 and period = $3`, [agencyId, meter, period]);
        const vendor = v ? Number(v.n) : null;
        const far = (x) => x !== null && Math.abs(x - metered) > Math.max(1, metered) * (tolerance / 100);
        out.push({ meter, name: METERS[meter][0], metered, recounted, vendor, off: (recounted !== null && Math.abs(recounted - metered) > 0.0005) || far(vendor) });
    }
    return out;
}
export async function setVendorCount(o, agencyId, input) { await query(`insert into pc_vendor_count (agency_id, meter, period, n, entered_by_name, entered_at) values ($1,$2,$3,$4,$5,$6) on conflict (agency_id, meter, period) do update set n = excluded.n, entered_by_name = excluded.entered_by_name, entered_at = excluded.entered_at`, [agencyId, input.meter, input.period, input.n, o.user.name, now()]); await consoleAudit(o, { action: 'usage.vendor', area: 'usage', agencyId, target: input.meter, summary: `Entered the vendor’s count of ${METERS[input.meter][0].toLowerCase()} for ${input.period}.`, after: input.n }); }
