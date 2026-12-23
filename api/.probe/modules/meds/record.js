// The medication administration record: one line per order, a column per day, and what happened at each time. The paper copy is
// the same grid, or a blank one for a caregiver's log at home. Reports are counted from the same entries.
// Precedents: Epic MAR and the monthly MAR of PointClickCare; the caregiver log follows FFA Interim Licensing Standards 88487.
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { query } from '../../db/client.js';
import { addDays, agencyToday, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import { forbidden } from '../../lib/errors.js';
import { audit } from '../../platform/audit.js';
import { getRecord, listRecords, picklistOptions } from '../../platform/engine.js';
import { addMonths } from '../clinical/rules.js';
import { DOSE_COLUMNS, ordersFor } from './doses.js';
import { iso, planOf } from './med-orders.js';
import { dosesADay, doseState, dueTimes, isTaken } from './rules.js';
import { medSettings } from './settings.js';
export const monthOf = (month) => { const from = `${month}-01`; return { from, to: addDays(addMonths(from, 1), -1) }; };
const on = (o, from, to, tz) => dayIn(tz, new Date(iso(o.start_at))) <= to && (!o.stopped_at || dayIn(tz, new Date(iso(o.stopped_at))) >= from) && (!o.end_at || dayIn(tz, new Date(iso(o.end_at))) >= from);
export async function marMonth(ctx, memberId, month) {
    if (!ctx.can('med_order.view'))
        throw forbidden();
    const member = await getRecord(ctx, 'member', memberId);
    const s = await medSettings(ctx.agency.id);
    const tz = ctx.agency.timezone;
    const { from, to } = monthOf(month);
    const at = now();
    const today = agencyToday(ctx);
    const orders = (await ordersFor(ctx, [{ field: 'member_id', op: 'eq', value: memberId }, { field: 'status', op: 'in', value: ['active', 'held', 'completed', 'stopped', 'replaced'] }])).filter((o) => on(o, from, to, tz));
    const doses = orders.length ? await query(`select ${DOSE_COLUMNS} from o_med_dose d where d.agency_id = $1 and d.order_id = any($2::uuid[]) and d.deleted_at is null and d.corrected is not true and agency_day($1, coalesce(d.due_at, d.at)) between $3::date and $4::date order by d.at`, [ctx.agency.id, orders.map((o) => o.id), from, to]) : [];
    const corrected = orders.length ? await query(`select count(*)::int as n from o_med_dose where agency_id = $1 and order_id = any($2::uuid[]) and corrected and agency_day($1, coalesce(due_at, at)) between $3::date and $4::date`, [ctx.agency.id, orders.map((o) => o.id), from, to]) : [];
    const lines = orders.map((o) => {
        const own = doses.filter((d) => d.order_id === o.id);
        const cells = o.schedule === 'prn'
            ? own.map((d) => ({ day: dayIn(tz, d.at), at: new Date(d.at).toISOString(), state: 'recorded', dose: d }))
            : dueTimes(planOf(o), from, to, tz).map((x) => { const d = own.find((y) => y.due_at && new Date(y.due_at).getTime() === x.at.getTime()); const on = dayIn(tz, x.at); return { day: on, at: x.at.toISOString(), state: d ? 'recorded' : x.held ? 'held' : on > today ? 'later' : doseState(x.at, at, s), dose: d ?? null }; });
        return { order: o, cells };
    });
    return { member: { id: member.id, name: member._name, number: member.number, date_of_birth: member.date_of_birth }, month, from, to, lines, corrected: corrected[0]?.n ?? 0, on: s.on };
}
// ----- Paper -----
const INK = rgb(0.1, 0.1, 0.12);
const LINE = rgb(0.6, 0.62, 0.66);
const SOFT = rgb(0.94, 0.95, 0.96);
export const CODES = { refused: 'R', held: 'H', away: 'A', unavailable: 'N', missed: 'M', other: 'O' };
export const initialsOf = (name) => name.split(/\s+/).filter(Boolean).map((p) => p[0].toUpperCase()).join('').slice(0, 3);
const put = (p, s, x, y, size = 7, bold = false) => p.page.drawText(p.safe(s), { x, y, size, font: bold ? p.bold : p.font, color: INK });
export async function pens() {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const bold = await doc.embedFont(StandardFonts.HelveticaBold);
    const known = new Set(font.getCharacterSet());
    doc.setProducer('SupportSync');
    return { doc, font, bold, safe: (s) => [...s].map((ch) => (known.has(ch.codePointAt(0)) ? ch : '?')).join('') };
}
export function fold(text, font, size, width, safe) {
    const out = [];
    let line = '';
    for (const w of safe(text).split(/\s+/).filter(Boolean)) {
        const next = line ? `${line} ${w}` : w;
        if (!line || font.widthOfTextAtSize(next, size) <= width)
            line = next;
        else {
            out.push(line);
            line = w;
        }
    }
    if (line)
        out.push(line);
    return out;
}
const usDay = (d) => { const x = d ? iso(d).slice(0, 10) : ''; return x ? `${x.slice(5, 7)}/${x.slice(8)}/${x.slice(0, 4)}` : ''; };
const shortTime = (at, tz) => new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(new Date(at));
/** The month as a printable grid. A blank one carries the orders and no initials: initials are never filled in ahead. */
export async function marPdf(ctx, memberId, month, blank) {
    const m = await marMonth(ctx, memberId, month);
    const { doc, font, bold, safe } = await pens();
    const tz = ctx.agency.timezone;
    const routes = await picklistOptions(ctx.agency.id, 'med_route');
    const W = 792;
    const H = 612;
    const X = 28;
    const left = 190;
    const days = Number(m.to.slice(8));
    const cell = (W - X * 2 - left - 44) / days;
    const ROW = 15;
    const title = `${blank ? 'Medication log' : 'Medication administration record'}, ${new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'long', year: 'numeric' }).format(new Date(`${m.from}T00:00:00Z`))}`;
    doc.setTitle(title);
    let pen;
    let y = 0;
    const allergies = await query(`select allergen, no_known_allergies as no from o_allergy where agency_id = $1 and member_id = $2 and deleted_at is null and status = 'active'`, [ctx.agency.id, memberId]);
    const sheet = () => {
        pen = { page: doc.addPage([W, H]), font, bold, safe };
        y = H - 34;
        put(pen, title, X, y, 13, true);
        put(pen, ctx.agency.name, W - X - font.widthOfTextAtSize(safe(ctx.agency.name), 9), y, 9);
        y -= 15;
        put(pen, `${m.member.name}   ${m.member.number ?? ''}   Date of birth ${usDay(m.member.date_of_birth)}   Allergies: ${allergies.filter((a) => !a.no).map((a) => a.allergen).join(', ') || (allergies.some((a) => a.no) ? 'No known allergies' : 'Not recorded')}`, X, y, 8);
        y -= 14;
        pen.page.drawRectangle({ x: X, y: y - 3, width: W - X * 2, height: 12, color: SOFT });
        put(pen, 'Medication and directions', X + 3, y, 7, true);
        put(pen, 'Time', X + left + 3, y, 7, true);
        for (let d = 1; d <= days; d++)
            put(pen, String(d), X + left + 44 + (d - 1) * cell + 3, y, 6, true);
        y -= 3;
    };
    sheet();
    const people = new Map();
    const notes = [];
    for (const { order: o, cells } of m.lines) {
        if (blank && !['active', 'held'].includes(String(o.status)))
            continue;
        const prn = o.schedule === 'prn';
        const times = prn ? (blank ? ['', '', ''] : [...new Set(cells.map((c) => cells.filter((x) => x.day === c.day).indexOf(c)))].map((i) => `As needed ${i + 1}`)) : [...new Set(cells.map((c) => shortTime(c.at, tz)))];
        const about = [...fold([o.name, o.strength].filter(Boolean).join(' '), bold, 8, left - 8, safe).map((t) => ({ t, b: true })), ...fold(`${o.directions}. ${o.instructions ?? ''}`, font, 6.5, left - 8, safe).map((t) => ({ t, b: false })), ...fold(`For ${o.indication}. ${o.prescriber_name ?? ''}, ordered ${usDay(o.ordered_on)}. ${o.number}`, font, 6.5, left - 8, safe).map((t) => ({ t, b: false }))];
        const rows = times.length ? times : [''];
        const height = Math.max(rows.length * ROW, about.length * 8 + 6);
        if (y - height < 60)
            sheet();
        const top = y;
        about.forEach((l, i) => put(pen, l.t, X + 3, top - 9 - i * 8, l.b ? 8 : 6.5, l.b));
        rows.forEach((t, i) => {
            const base = top - (i + 1) * ROW;
            put(pen, t, X + left + 3, base + 5, 6.5);
            for (let d = 1; d <= days; d++) {
                const x = X + left + 44 + (d - 1) * cell;
                const on = `${month}-${String(d).padStart(2, '0')}`;
                pen.page.drawRectangle({ x, y: base, width: cell, height: ROW, borderColor: LINE, borderWidth: 0.4 });
                const c = prn ? cells.filter((k) => k.day === on)[i] : cells.find((k) => k.day === on && shortTime(k.at, tz) === t);
                if (!c) {
                    if (!prn)
                        pen.page.drawRectangle({ x: x + 0.3, y: base + 0.3, width: cell - 0.6, height: ROW - 0.6, color: SOFT });
                    continue;
                }
                if (blank || !c.dose) {
                    if (c.state === 'held')
                        put(pen, 'H', x + 3, base + 5, 6.5);
                    continue;
                }
                const dose = c.dose;
                const taken = isTaken(dose.outcome);
                const ini = initialsOf(dose.given_by_name);
                people.set(ini, dose.given_by_name);
                put(pen, taken ? ini : CODES[dose.outcome] ?? 'O', x + 2, base + 5, 6, !taken);
                if (!taken || prn || dose.reason)
                    notes.push([`${usDay(dayIn(tz, dose.at))} ${shortTime(dose.at, tz)}`, String(o.name), taken ? String(dose.dose) : dose.outcome === 'other' ? 'Not given' : { refused: 'Refused', held: 'Held', away: 'Member away', unavailable: 'Not available', missed: 'Missed' }[dose.outcome] ?? '', dose.symptoms ? `for ${dose.symptoms}` : '', String(dose.reason ?? ''), dose.notified ? `Told: ${dose.notified}` : '', String(dose.observed ?? ''), dose.effect ? `Effect: ${String(dose.effect).replace(/_/g, ' ')}. ${dose.effect_note ?? ''}` : '', ini].filter(Boolean).join('  |  '));
            }
        });
        y = top - height;
        pen.page.drawLine({ start: { x: X, y }, end: { x: W - X, y }, thickness: 0.6, color: LINE });
    }
    if (!m.lines.length)
        put(pen, 'No medication orders this month', X, y - 16, 9);
    const text = (line, size = 7, b = false) => { for (const l of fold(line, b ? bold : font, size, W - X * 2, safe)) {
        if (y < 40)
            sheet();
        y -= size + 3.5;
        put(pen, l, X, y, size, b);
    } };
    y -= 6;
    if (blank) {
        text('Initial each dose when the child takes it, never ahead. For a refusal write R, then the date, time, reason, who was told and what was observed on the lines below.', 7.5, true);
        for (let i = 0; i < 8; i++) {
            if (y < 50)
                sheet();
            y -= 17;
            pen.page.drawLine({ start: { x: X, y }, end: { x: W - X, y }, thickness: 0.4, color: LINE });
        }
        text('Caregiver name and signature: ______________________________________     Initials: ________     Date: ______________', 8);
    }
    else {
        text('R refused   H held   A member away   N not available   M missed   O other', 7);
        if (people.size)
            text(`Initials: ${[...people].map(([i, n]) => `${i} ${n}`).join('   ')}`, 7);
        if (notes.length) {
            y -= 4;
            text('Notes', 8, true);
            notes.sort().forEach((n) => text(n));
        }
        if (m.corrected)
            text(`${m.corrected} corrected ${m.corrected === 1 ? 'entry is' : 'entries are'} kept in the record and not shown here.`, 7);
    }
    doc.getPages().forEach((p, i, all) => p.drawText(safe(`${m.member.number ?? ''}   Printed ${usDay(agencyToday(ctx))}   Page ${i + 1} of ${all.length}`), { x: X, y: 20, size: 7, font, color: INK }));
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', object: 'member', recordId: memberId, recordLabel: String(m.member.name ?? ''), summary: `${title} printed`, ip: ctx.ip, userAgent: ctx.userAgent });
    return Buffer.from(await doc.save());
}
// ----- Stored medications and reports -----
/** Stored medications with how long each will last, soonest problem first. */
export async function stored(ctx) {
    const rows = [];
    for (let page = 1;; page++) {
        const got = await listRecords(ctx, 'med_supply', { filters: [{ field: 'status', op: 'eq', value: 'stored' }], page, pageSize: 200 });
        rows.push(...got.records);
        if (got.records.length < 200)
            break;
    }
    const orders = rows.some((r) => r.order_id) ? await ordersFor(ctx, [{ field: 'status', op: 'in', value: ['active', 'held'] }]) : [];
    const today = agencyToday(ctx);
    const waiting = await query(`select distinct supply_id from o_med_movement where agency_id = $1 and witness_status = 'waiting' and deleted_at is null`, [ctx.agency.id]);
    return rows.map((r) => {
        const o = orders.find((x) => x.id === r.order_id || x.replaces_id === r.order_id);
        const use = o ? dosesADay(planOf(o)) * Number(o.units_per_dose ?? o.dose_amount) : 0;
        const expires = r.expires_on ? iso(r.expires_on).slice(0, 10) : null;
        return { id: r.id, number: r.number, name: r.name, strength: r.strength, unit: r.unit, member_id: r.member_id, member: r._labels?.member_id ?? null, program: r._labels?.program_id ?? null, controlled: r.controlled_schedule, storage: r.storage, on_hand: Number(r.on_hand), days_left: use > 0 ? Math.floor(Number(r.on_hand) / use) : null, expires_on: expires, expired: Boolean(expires && expires < today), order_open: r.order_id ? Boolean(o) : null, last_counted_on: r.last_counted_on ? iso(r.last_counted_on).slice(0, 10) : null, waiting: waiting.some((w) => w.supply_id === r.id) };
    })
        .sort((a, b) => Number(b.expired) - Number(a.expired) || (a.expires_on ?? '9999').localeCompare(b.expires_on ?? '9999') || String(a.name).localeCompare(String(b.name)));
}
export async function reports(ctx, from, to) {
    if (!ctx.can('med_order.view'))
        throw forbidden();
    const tz = ctx.agency.timezone;
    const at = now();
    const s = await medSettings(ctx.agency.id);
    const last = to > agencyToday(ctx) ? agencyToday(ctx) : to;
    const orders = (await ordersFor(ctx, [{ field: 'status', op: 'in', value: ['active', 'held', 'completed', 'stopped', 'replaced'] }])).filter((o) => on(o, from, last, tz));
    const doses = orders.length ? await query(`select ${DOSE_COLUMNS} from o_med_dose d where d.agency_id = $1 and d.order_id = any($2::uuid[]) and d.deleted_at is null and d.corrected is not true and agency_day($1, coalesce(d.due_at, d.at)) between $3::date and $4::date`, [ctx.agency.id, orders.map((o) => o.id), from, last]) : [];
    const by = new Map();
    const open = [];
    const prn = [];
    for (const o of orders) {
        const member = o._labels?.member_id ?? '';
        const own = doses.filter((d) => d.order_id === o.id);
        if (o.schedule === 'prn') {
            if (own.length)
                prn.push({ order_id: o.id, number: o.number, member_id: o.member_id, member, name: o.name, doses: own.filter((d) => isTaken(d.outcome)).length, effective: own.filter((d) => d.effect === 'effective').length, not_effective: own.filter((d) => d.effect === 'not_effective').length, unchecked: own.filter((d) => d.follow_up_at && !d.effect && new Date(d.follow_up_at) <= at).length });
            continue;
        }
        if (o.method === 'family')
            continue;
        const row = by.get(String(o.member_id)) ?? { member_id: String(o.member_id), member, due: 0, on_time: 0, off_time: 0, refused: 0, missed: 0, not_recorded: 0, other: 0 };
        by.set(String(o.member_id), row);
        for (const x of dueTimes(planOf(o), from, last, tz)) {
            if (x.held)
                continue;
            const d = own.find((y) => y.due_at && new Date(y.due_at).getTime() === x.at.getTime());
            if (!d) {
                if (doseState(x.at, at, s) !== 'overdue')
                    continue;
                row.due++;
                row.not_recorded++;
                open.push({ order_id: o.id, number: o.number, member_id: o.member_id, member, name: o.name, due_at: x.at.toISOString() });
                continue;
            }
            row.due++;
            if (isTaken(d.outcome))
                row[doseState(x.at, new Date(d.at), s) === 'due' || d.outcome !== 'given' && d.outcome !== 'assisted' ? 'on_time' : 'off_time']++;
            else if (d.outcome === 'refused')
                row.refused++;
            else if (d.outcome === 'missed')
                row.missed++;
            else
                row.other++;
        }
    }
    const counts = ctx.can('med_count.view') ? await query(`select c.id, c.number, c.at, c.status, c.differences::int as differences, p.name as program from o_med_count c left join o_program p on p.id = c.program_id where c.agency_id = $1 and c.deleted_at is null and agency_day($1, c.at) between $2::date and $3::date and c.differences > 0 order by c.at desc`, [ctx.agency.id, from, last]) : [];
    return { from, to: last, members: [...by.values()].filter((r) => r.due).sort((a, b) => a.member.localeCompare(b.member)), not_recorded: open.sort((a, b) => String(a.due_at).localeCompare(String(b.due_at))), prn, counts };
}
