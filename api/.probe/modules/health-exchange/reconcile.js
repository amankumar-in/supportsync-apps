// The review of an outside record: each entry beside what the chart has, and one decision for each. Added and updated entries
// are ordinary chart records made with the reviewer's own permissions; they say where they came from.
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { assertCan } from '../../lib/context.js';
import { badRequest, conflict, forbidden, notFound } from '../../lib/errors.js';
import { count } from '../../lib/words.js';
import { audit } from '../../platform/audit.js';
import { createRecord, getRecord, listRecords, picklistOptions, updateRecord } from '../../platform/engine.js';
import { closeTask, sysUpdate, todayOf } from '../clinical/common.js';
import { enterResults } from '../meds/clinical-orders.js';
import { toDay } from '../clinical/rules.js';
import { labeller } from './collect.js';
import { detailOf } from './send.js';
import { compareEntry } from './compare.js';
import { KINDS, KIND_LABELS, OBJECT_OF } from './model.js';
import { assertOpenRecord, RECORD, suggestions } from './receive.js';
const itemsOf = (ctx, id) => query(`select i.id, i.position, i.kind, i.entry, i.restricted, i.state, i.object, i.target_id, i.reason, i.decided_by, u.name as decided_name, i.decided_at from outside_item i left join "user" u on u.id = i.decided_by where i.agency_id = $1 and i.record_id = $2 order by i.position`, [ctx.agency.id, id]);
async function chartOf(ctx, memberId, kinds) {
    const out = new Map();
    for (const kind of kinds) {
        const object = OBJECT_OF[kind];
        if (!object || !ctx.can(`${object}.view`))
            continue;
        const got = await listRecords(ctx, object, { filters: [{ field: 'member_id', op: 'eq', value: memberId }], pageSize: 5000 });
        out.set(kind, got.records.filter((r) => r.status !== 'entered_in_error' && !r.replaced_by_id));
    }
    return out;
}
const WRITES = (ctx, kind, what) => { const o = OBJECT_OF[kind]; return Boolean(o) && ctx.can(`${o}.${what}`); };
/** Everything the review page shows. Restricted entries are left out for people who may not see them, and the page says so. */
export async function openRecord(ctx, id) {
    const record = await getRecord(ctx, RECORD, id);
    const all = await itemsOf(ctx, id);
    const mine = ctx.can('phi.sensitive') ? all : all.filter((i) => !i.restricted);
    const member = record.member_id ? await getRecord(ctx, 'member', String(record.member_id)) : null;
    const chart = member ? await chartOf(ctx, String(member.id), new Set(mine.map((i) => i.kind))) : new Map();
    const orders = member ? await matchingOrders(ctx, String(member.id), mine) : new Map();
    const label = await labeller(ctx.agency.id);
    const day = (v) => toDay(v);
    const ours = (kind, r) => detailOf({ kind, code: r.code ?? null, data: { ...r, target_date: day(r.target_date), admit_date: day(r.admit_date), discharge_date: day(r.discharge_date) } }, label);
    const nameOf = (r) => String(r.description ?? r.vaccine ?? r.allergen ?? r.test_name ?? r.name ?? r._name ?? 'Entry');
    const compared = (i, kind) => { if (!member || !OBJECT_OF[kind] || !chart.has(kind))
        return { standing: null, match: null, differences: [] }; const c = compareEntry(i.entry, chart.get(kind)); return { standing: c.standing, match: c.match ? { id: c.match.id, name: nameOf(c.match), detail: ours(kind, c.match) } : null, differences: c.differences }; };
    const groups = KINDS.filter((k) => mine.some((i) => i.kind === k)).map((kind) => ({
        kind, label: KIND_LABELS[kind], object: OBJECT_OF[kind] ?? null, can_add: WRITES(ctx, kind, 'create'), can_update: WRITES(ctx, kind, 'edit'),
        items: mine.filter((i) => i.kind === kind).map((i) => ({ id: i.id, name: i.entry.name, detail: detailOf(i.entry, label), code: i.entry.code ?? null, system: i.entry.system ?? null, date: i.entry.date ?? null, data: i.entry.data, restricted: i.restricted, state: i.state, reason: i.reason, decided_by: i.decided_name, decided_at: i.decided_at, target_id: i.target_id,
            order: orders.get(String(i.entry.data.order_number ?? '')) ?? null, ...compared(i, kind) })),
        // What the chart holds that the record does not mention: worth asking about for the lists a person keeps current.
        only_here: member && ['problem', 'medication', 'allergy'].includes(kind) ? (chart.get(kind) ?? []).filter((r) => r.status === 'active' && !mine.some((i) => i.kind === kind && compareEntry(i.entry, [r]).match)).map((r) => ({ id: r.id, name: String(r.description ?? r.name ?? r.allergen) })) : [],
    }));
    return { record, member: member ? { id: member.id, name: `${member.first_name} ${member.last_name}`, number: member.number, date_of_birth: member.date_of_birth } : null, groups, hidden: all.length - mine.length, suggestions: record.status === 'unmatched' && ctx.can(`${RECORD}.edit`) ? await suggestions(ctx, record.person) : [], can_edit: ctx.can(`${RECORD}.edit`) };
}
/** Results that name one of our own order numbers belong to that order. */
async function matchingOrders(ctx, memberId, items) {
    const numbers = [...new Set(items.filter((i) => i.kind === 'result').map((i) => String(i.entry.data.order_number ?? '')).filter(Boolean))];
    if (!numbers.length)
        return new Map();
    const rows = await query(`select id, number from o_clinical_order where agency_id = $1 and member_id = $2 and deleted_at is null and number = any($3)`, [ctx.agency.id, memberId, numbers]);
    return new Map(rows.map((r) => [r.number, r]));
}
/** An agency that keeps its own list of sources may not have ours. */
const sourceOf = async (ctx) => ((await picklistOptions(ctx.agency.id, 'med_source')).some((o) => o.value === 'outside_record') ? 'outside_record' : 'other');
/** The chart record an entry becomes. Only fields the record type has; empty ones stay empty. */
function recordFrom(ctx, r, i, source) {
    const d = { ...i.entry.data };
    const object = OBJECT_OF[i.kind];
    const from = `From ${r.sender ?? 'another organization'}, ${r.title}${r.document_date ? ` of ${String(r.document_date).slice(0, 10)}` : ''} (${r.number}).`;
    for (const k of ['cancelled', 'attending', 'panel', 'order_number', 'role_text', 'time_known'])
        delete d[k];
    for (const k of Object.keys(d))
        if (d[k] === null || d[k] === '')
            delete d[k];
    const base = { ...d, member_id: r.member_id, notes: from };
    if (object === 'diagnosis')
        return { ...base, kind: 'diagnosis', source, sensitive: i.restricted };
    if (object === 'medication')
        return { ...base, source, sensitive: i.restricted, last_verified_on: todayOf(ctx) };
    if (object === 'allergy')
        return { ...base, source };
    if (object === 'immunization')
        return { ...base, source };
    if (object === 'lab_result')
        return { ...base, source, sensitive: i.restricted, document_id: r.document_id };
    if (object === 'health_history')
        return { ...base, kind: i.kind, source, sensitive: i.restricted };
    if (object === 'vital_sign')
        return { ...base, source, taken_by: null };
    if (object === 'care_team_member')
        return { ...base, kind: 'outside', sharing_basis: 'none', active: true };
    return { ...base, source: 'facility', source_detail: from, learned_on: todayOf(ctx), ...(i.entry.data.discharge_date && r.format !== 'hl7' ? { discharge_papers_received: true } : {}) };
}
export async function decideItems(ctx, id, decisions) {
    const r = await assertOpenRecord(ctx, id);
    if (!r.member_id)
        throw badRequest('Confirm the member first.');
    const items = await itemsOf(ctx, id);
    const problems = [];
    const doneWithOrder = new Set();
    let changed = 0;
    const orders = await matchingOrders(ctx, String(r.member_id), items);
    for (const d of decisions) {
        const i = items.find((x) => x.id === d.item_id);
        if (!i)
            throw notFound('Entry');
        if (i.restricted && !ctx.can('phi.sensitive'))
            throw forbidden('This entry is restricted.');
        if (doneWithOrder.has(i.id))
            continue;
        const label = i.entry.name;
        try {
            if (d.choice === 'reopen') {
                if (['added', 'updated'].includes(i.state))
                    throw conflict('This entry is already in the chart. Correct it in the chart.');
                await setItem(ctx, i, 'open', null, null, null);
                changed += 1;
                continue;
            }
            if (i.state !== 'open')
                throw conflict('Someone already decided this entry.');
            const object = OBJECT_OF[i.kind];
            if (!object)
                throw badRequest('This entry is kept with the original only.');
            if (d.choice === 'leave_out') {
                await setItem(ctx, i, 'left_out', null, null, d.reason ?? null);
                changed += 1;
                continue;
            }
            if (i.entry.data.cancelled && d.choice === 'add')
                throw badRequest('The sender canceled this.');
            const compared = compareEntry(i.entry, (await chartOf(ctx, String(r.member_id), new Set([i.kind]))).get(i.kind) ?? []);
            if (d.choice === 'update') {
                if (!compared.match)
                    throw badRequest('The chart has no matching entry to update.');
                const take = compared.differences.filter((x) => !d.fields || d.fields.includes(x.field));
                if (!take.length)
                    throw badRequest('Choose what to update.');
                const patch = Object.fromEntries(take.map((x) => [x.field, x.theirs]));
                if (object === 'medication')
                    patch.last_verified_on = todayOf(ctx);
                await updateRecord(ctx, object, compared.match.id, patch, { reason: `Updated from outside record ${r.number}` });
                await setItem(ctx, i, 'updated', object, compared.match.id, null);
                changed += 1;
                continue;
            }
            const order = i.kind === 'result' ? orders.get(String(i.entry.data.order_number ?? '')) : undefined;
            if (order) {
                const together = items.filter((x) => x.kind === 'result' && x.state === 'open' && String(x.entry.data.order_number ?? '') === order.number && (!x.restricted || ctx.can('phi.sensitive')) && x.entry.data.result_status === i.entry.data.result_status);
                const day = (k) => together.map((x) => x.entry.data[k]).find(Boolean) ?? null;
                const status = i.entry.data.result_status === 'preliminary' ? 'partial' : i.entry.data.result_status === 'corrected' ? 'corrected' : 'final';
                await enterResults(ctx, order.id, { lines: together.map((x) => ({ test_name: x.entry.name, loinc_code: x.entry.data.loinc_code ?? null, value: String(x.entry.data.value), unit: x.entry.data.unit ?? null, reference_range: x.entry.data.reference_range ?? null, flag: String(x.entry.data.flag ?? 'unknown') })), status, collected_on: day('collected_on'), resulted_on: day('resulted_on') ?? todayOf(ctx), lab_name: i.entry.data.lab_name ?? null, document_id: r.document_id ?? null, notes: null });
                for (const x of together) {
                    await setItem(ctx, x, 'added', 'clinical_order', order.id, null);
                    doneWithOrder.add(x.id);
                    changed += 1;
                }
                continue;
            }
            if (compared.standing === 'same') {
                await setItem(ctx, i, 'in_chart', object, compared.match.id, null);
                changed += 1;
                continue;
            }
            const allowed = Object.fromEntries(Object.entries(d.values ?? {}).filter(([k]) => !['member_id', 'source', 'sensitive', 'notes', 'document_id'].includes(k)));
            const made = await createRecord(ctx, object, { ...recordFrom(ctx, r, i, await sourceOf(ctx)), ...allowed }, { reason: `Added from outside record ${r.number}` });
            await setItem(ctx, i, 'added', object, String(made.id), null);
            changed += 1;
        }
        catch (error) {
            const known = error;
            if (!known.statusCode || known.statusCode >= 500)
                throw error;
            problems.push({ item_id: d.item_id, message: `${label}: ${known.message}` });
        }
    }
    const [left] = await query(`select count(*)::int as n from outside_item where agency_id = $1 and record_id = $2 and state = 'open' and kind = any($3)`, [ctx.agency.id, id, Object.keys(OBJECT_OF)]);
    await sysUpdate(ctx, RECORD, id, { to_review: left.n });
    return { changed, problems, left: left.n };
}
async function setItem(ctx, i, state, object, target, reason) {
    i.state = state;
    await query(`update outside_item set state = $3, object = $4, target_id = $5, reason = $6, decided_by = $7, decided_at = $8 where agency_id = $1 and id = $2`, [ctx.agency.id, i.id, state, object, target, reason?.slice(0, 500) ?? null, state === 'open' ? null : ctx.user.id, state === 'open' ? null : now()]);
}
/** Ends the review. Entries nobody decided are kept with the original and recorded as left out. */
export async function finishReview(ctx, id, reason) {
    const r = await assertOpenRecord(ctx, id);
    if (!r.member_id)
        throw badRequest('Confirm the member first.');
    const items = await itemsOf(ctx, id);
    const open = items.filter((i) => i.state === 'open' && OBJECT_OF[i.kind]);
    if (open.some((i) => i.restricted) && !ctx.can('phi.sensitive'))
        throw forbidden('This record has restricted entries. Someone who may see them finishes the review.');
    if (open.length && !reason?.trim())
        throw badRequest(`${count(open.length, 'entry has', 'entries have')} no decision. Give a reason for leaving them out.`);
    for (const i of open)
        await setItem(ctx, i, 'left_out', null, null, reason.trim());
    await closeTask(ctx, `${RECORD}:${id}:review`);
    const n = (s) => items.filter((i) => i.state === s).length;
    return sysUpdate(ctx, RECORD, id, { status: 'done', to_review: 0, reviewed_by: ctx.user.id, reviewed_at: now().toISOString() }, `Reviewed: ${n('added')} added, ${n('updated')} updated, ${n('in_chart')} already in the chart, ${n('left_out')} left out`);
}
/** The original, for reading or keeping. */
export async function originalOf(ctx, id) {
    assertCan(ctx, `${RECORD}.view`);
    const r = await getRecord(ctx, RECORD, id);
    if (!ctx.can('phi.sensitive') && (await itemsOf(ctx, id)).some((i) => i.restricted))
        throw forbidden('This record has restricted entries. Ask a supervisor or the privacy officer for the original.');
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'view', object: RECORD, recordId: id, recordLabel: String(r.number), summary: 'Original file downloaded' });
    return r;
}
/** Outside records of one member, for the tab on the member record. */
export async function recordsOf(ctx, memberId) {
    if (!ctx.can(`${RECORD}.view`))
        return [];
    return (await listRecords(ctx, RECORD, { filters: [{ field: 'member_id', op: 'eq', value: memberId }], sort: [{ field: 'received_at', dir: 'desc' }], pageSize: 200 })).records;
}
