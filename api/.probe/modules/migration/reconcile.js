// The proof that what left the old system arrived: counts by record type and by member, originals against their fingerprints,
// money by payer, units already used, and samples looked at by people. Each report is a numbered snapshot nobody can change.
// Precedents: Salesforce data load reconciliation; close checklists in FloQast; research PL-227, MIG-04, BL-094.
import { PARTS_MORE, partKey } from '../export/setup-tables.js';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { badRequest, notFound } from '../../lib/errors.js';
import { visibleIds } from '../../platform/engine.js';
import { hashOf } from '../platform-console/packs/safety.js';
import { blobExists, readBlob } from '../documents/storage.js';
import { currentFiles, fileOf, stagedTable } from './files.js';
import { latestMapping, sheetKey } from './mapping.js';
import { RESULT_STATES } from './run.js';
import { log, openProject, SLOTS, slotsOf } from './tables.js';
import { OWN_EXPORT, ownKind } from './own-export.js';
import { shownRow, targetOf } from './targets.js';
/** Counted for each member of the export, the member first: a person who waits for review is a difference too. */
const PER_MEMBER = ['member', 'episode', 'coverage', 'authorization', 'calendar_event', 'task', 'legacy_record', 'legacy_claim'];
/** Runs that stand: finished, not a trial and not rolled back. */
const standing = (projectId, waveId) => query(`select * from mig_run where project_id = $1 and mode <> 'dry' and status in ('done', 'cancelled') and ($2::uuid is null or wave_id = $2) order by number`, [projectId, waveId]);
export async function reconcile(p, waveId = null) {
    const runs = await standing(p.id, waveId);
    const ids = runs.map((r) => r.id);
    const files = await currentFiles(p.id, waveId);
    const m = await latestMapping(p.id, true);
    // The last word on each source record is the newest standing run that met it.
    const last = `(select distinct on (r.object, r.external_id) r.* from mig_result r join mig_run u on u.id = r.run_id where r.run_id = any($1::uuid[]) and r.external_id is not null order by r.object, r.external_id, u.number desc, (r.reason = 'duplicate_row'))`;
    const states = await query(`select object, state, count(*)::int as n from ${last} x group by 1, 2`, [ids]);
    const source = new Map();
    const perMember = new Map();
    for (const f of files) {
        if (f.kind === 'table' && f.object === OWN_EXPORT) {
            const kind = ownKind(f.name, f.headers);
            if (kind === 'index')
                continue;
            const set = source.get(kind) ?? new Set();
            source.set(kind, set);
            const part = PARTS_MORE.find((x) => kind === `part_${x.table}`);
            for (const r of (await stagedTable(p.agency_id, f)).rows) {
                const key = part ? partKey(part, f.headers, r) : r[0]?.trim();
                if (key)
                    set.add(key);
            }
            continue;
        }
        if (f.kind !== 'table')
            continue;
        const s = m?.content.sheets.find((x) => x.file_name === sheetKey(f));
        if (!s?.special.external_id)
            continue;
        const t = await stagedTable(p.agency_id, f);
        const id = f.headers.indexOf(s.special.external_id);
        const mm = s.columns.find((c) => c.field === 'member_id');
        const mi = mm ? f.headers.indexOf(mm.column) : -1;
        const set = source.get(s.object) ?? new Set();
        source.set(s.object, set);
        for (const r of t.rows) {
            const ext = (r[id] ?? '').trim();
            if (!ext || set.has(ext))
                continue;
            set.add(ext);
            if (PER_MEMBER.includes(s.object) && (mi >= 0 || s.object === 'member')) {
                const k = s.object === 'member' ? ext : (r[mi] ?? '').trim();
                if (!k)
                    continue;
                const c = perMember.get(k) ?? new Map();
                c.set(s.object, (c.get(s.object) ?? 0) + 1);
                perMember.set(k, c);
            }
        }
    }
    const loose = states.filter((x) => x.object === 'legacy_record').reduce((n, x) => n + x.n, 0) - (source.get('legacy_record')?.size ?? 0);
    const here = new Map((await query(`select object, count(*)::int as n from mig_record where project_id = $1 and ($2 or run_id = any($3::uuid[])) group by object`, [p.id, !waveId, ids])).map((r) => [r.object, r.n]));
    const kinds = [...new Set([...source.keys(), ...states.map((s) => s.object)])].map(targetOf).sort((a, b) => a.order - b.order || a.plural.localeCompare(b.plural));
    const types = kinds.map((t) => {
        const by = Object.fromEntries(RESULT_STATES.map((s) => [s, states.find((x) => x.object === t.key && x.state === s)?.n ?? 0]));
        const total = (source.get(t.key)?.size ?? 0) + (t.key === 'legacy_record' ? Math.max(0, loose) : 0);
        return { object: t.key, label: t.plural, source: total, states: by, here: here.get(t.key) ?? 0, gap: total - RESULT_STATES.reduce((n, s) => n + by[s], 0) };
    });
    const got = new Map();
    for (const r of await query(`select x.member_key as member, x.object, count(*)::int as n from ${last} x where x.member_key is not null and x.object = any($2) and x.state in ('created', 'updated', 'unchanged') and x.external_id not like 'file:%' group by 1, 2`, [ids, PER_MEMBER])) {
        const c = got.get(r.member) ?? new Map();
        c.set(r.object, r.n);
        got.set(r.member, c);
    }
    const names = new Map((await query(`select r.external_id, concat_ws(' ', o.first_name, o.last_name) as name from mig_record r join o_member o on o.id = r.record_id where r.project_id = $1 and r.object = 'member'`, [p.id])).map((r) => [r.external_id, r.name]));
    const differences = [];
    for (const [member, want] of perMember) {
        const have = got.get(member) ?? new Map();
        if ([...want].some(([o, n]) => (have.get(o) ?? 0) !== n))
            differences.push({ member, name: names.get(member) ?? null, ...(want.has('member') || !source.get('member')?.size ? {} : { stranger: true }), counts: Object.fromEntries([...want].map(([o, n]) => [o, { source: n, here: have.get(o) ?? 0 }])) });
    }
    const originals = { checked: 0, missing: [], changed: [] };
    for (const r of await query(`select l.id, l.title, l.sha256, f.sha256 as manifest from mig_record m join o_legacy_record l on l.id = m.record_id and l.deleted_at is null left join lateral (select sha256 from mig_file f where f.project_id = m.project_id and f.sha256 = l.sha256 limit 1) f on true where m.project_id = $1 and m.object = 'legacy_record'`, [p.id])) {
        originals.checked++;
        if (!r.sha256 || !(await blobExists(p.agency_id, r.sha256)))
            originals.missing.push({ id: r.id, title: r.title });
        else if (!r.manifest || !(await readBlob(p.agency_id, r.sha256).then(() => true, () => false)))
            originals.changed.push({ id: r.id, title: r.title });
    }
    const claims = await query(`select coalesce(y.name, 'No payer') as payer, case when coalesce($2::date, c.as_of) - c.service_date <= 30 then '0-30' when coalesce($2::date, c.as_of) - c.service_date <= 60 then '31-60' when coalesce($2::date, c.as_of) - c.service_date <= 90 then '61-90' when coalesce($2::date, c.as_of) - c.service_date <= 120 then '91-120' else 'Over 120' end as bucket, count(*)::int as count, coalesce(sum(c.balance), 0) as balance
    from mig_record m join o_legacy_claim c on c.id = m.record_id and c.deleted_at is null left join o_payer y on y.id = c.payer_id where m.project_id = $1 and m.object = 'legacy_claim' and coalesce(c.balance, 0) <> 0 group by 1, 2`, [p.id, p.billing.as_of]);
    const money = moneyLines(p.billing, claims);
    const units = await usedUnits(p, files.map((f) => f.id));
    const [gaps] = await query(`select count(*) filter (where ${ACTIVE})::int as active, count(*) filter (where not (${ACTIVE}))::int as historical from mig_record m left join o_member b on m.object = 'member' and b.id = m.record_id left join o_episode e on m.object = 'episode' and e.id = m.record_id where m.project_id = $1 and cardinality(m.missing) > 0`, [p.id]);
    const samples = Object.fromEntries(Object.keys(SLOTS).map((s) => [s, { open: 0, passed: 0, failed: 0 }]));
    for (const r of await query(`select slot, result, count(*)::int as n from mig_sample where project_id = $1 group by 1, 2`, [p.id]))
        samples[r.slot][r.result === 'pass' ? 'passed' : r.result === 'fail' ? 'failed' : 'open'] = r.n;
    const [q] = await query(`select count(*)::int as open, count(*) filter (where critical)::int as critical from mig_item where project_id = $1 and (state = 'open' or (state = 'decided' and decision->>'do' = 'export'))`, [p.id]);
    const ok = runs.length > 0 && types.every((t) => t.gap === 0 && !t.states.failed && !t.states.held && !t.states.quarantined) && !originals.missing.length && !originals.changed.length && money.every((x) => !x.difference || x.explanation) && units.used === units.source_used;
    return { runs: runs.map((r) => r.number), mapping_version: m?.version ?? null, types, members_checked: source.get('member')?.size || perMember.size, member_differences: differences.slice(0, 2000), originals, money, units, incomplete: gaps, samples, review: q, ok };
}
const ACTIVE = `(m.object = 'member' and b.status = 'active') or (m.object = 'episode' and coalesce(e.stage, 'referral') <> 'closed') or m.object in ('coverage', 'authorization', 'task')`;
function moneyLines(b, claims) {
    const keys = new Map();
    const flat = (s) => s.trim().toLowerCase();
    for (const x of [...b.totals, ...claims])
        keys.set(`${flat(x.payer)}|${x.bucket}`, { payer: x.payer, bucket: x.bucket });
    return [...keys].map(([k, { payer, bucket }]) => { const s = b.totals.find((x) => `${flat(x.payer)}|${x.bucket}` === k); const c = claims.find((x) => `${flat(x.payer)}|${x.bucket}` === k); const difference = Math.round(((c?.balance ?? 0) - (s?.balance ?? 0)) * 100) / 100; return { payer, bucket, source_count: s?.count ?? 0, source_balance: s?.balance ?? 0, count: c?.count ?? 0, balance: c?.balance ?? 0, difference: difference || ((c?.count ?? 0) !== (s?.count ?? 0) ? 0.001 : 0), explanation: b.explained[k] ?? null }; }).sort((a, z) => a.payer.localeCompare(z.payer) || a.bucket.localeCompare(z.bucket));
}
/** Units used in the old system, as the file says them and as they stand on the authorizations here. */
async function usedUnits(p, _files) { const [r] = await query(`select count(*)::int as authorizations, coalesce(sum(a.units_authorized), 0) as authorized, coalesce(sum(a.units_used_prior), 0) as used, coalesce(sum((m.saved->'in'->>'units_used_prior')::numeric), 0) as source_used from mig_record m join o_authorization a on a.id = m.record_id and a.deleted_at is null where m.project_id = $1 and m.object = 'authorization'`, [p.id]); return r; }
export async function takeSnapshot(ctx, projectId, waveId = null) {
    const p = await openProject(ctx, projectId);
    const report = await reconcile(p, waveId);
    const exceptions = await query(`select key, title, critical, state, decision, decided_by_name from mig_exception where project_id = $1 order by created_at`, [p.id]);
    const manifest = await query(`select name, folder, sha256, size, rows, pages, category, version from mig_file where project_id = $1 order by name, version`, [p.id]);
    const data = { report, exceptions, manifest, source_system: p.source_system, stage: p.stage };
    const [s] = await query(`insert into mig_snapshot (project_id, wave_id, number, data, hash, made_by_name, made_at) values ($1,$2,(select coalesce(max(number), 0) + 1 from mig_snapshot where project_id = $1),$3,$4,$5,$6) returning id, number`, [p.id, waveId, JSON.stringify(data), hashOf(data), ctx.user.name, now()]);
    await log(ctx, p.id, 'snapshot', `Report ${s.number}`);
    return s;
}
export async function snapshotOf(ctx, projectId, id) { const p = await openProject(ctx, projectId); const [s] = await query(`select * from mig_snapshot where id = $1 and project_id = $2`, [id, p.id]); if (!s)
    throw notFound('Report'); return { ...s, intact: hashOf(s.data) === s.hash }; }
// ---------- Samples ----------
const LOOKS_AT = { clinical: ['member', 'episode', 'legacy_record', 'calendar_event'], billing: ['coverage', 'authorization', 'legacy_claim', 'legacy_open_item'], privacy: ['legacy_record', 'member_contact', 'member'], owner: ['member', 'episode'] };
/** Draws records at random for one approver. What was already looked at stays. */
export async function drawSample(ctx, projectId, slot) {
    const p = await openProject(ctx, projectId, { slot });
    const size = p.settings.sample_size;
    if (!size)
        throw badRequest('Set the sample size first.');
    let drawn = 0;
    for (const object of LOOKS_AT[slot]) {
        const rows = await query(`select external_id from mig_record r where project_id = $1 and object = $2 and not exists (select 1 from mig_sample s where s.project_id = $1 and s.slot = $3 and s.object = $2 and s.external_id = r.external_id) order by random() limit greatest(0, $4 - (select count(*)::int from mig_sample s where s.project_id = $1 and s.slot = $3 and s.object = $2))`, [p.id, object, slot, size]);
        for (const r of rows) {
            await query(`insert into mig_sample (project_id, slot, object, external_id) values ($1,$2,$3,$4) on conflict do nothing`, [p.id, slot, object, r.external_id]);
            drawn++;
        }
    }
    await log(ctx, p.id, 'sample', `${SLOTS[slot]}: ${drawn} drawn`);
    return { drawn };
}
export async function listSamples(ctx, projectId) { const p = await openProject(ctx, projectId); const mine = slotsOf(p, ctx.user.id); const rows = await query(`select * from mig_sample where project_id = $1 order by slot, object, external_id`, [p.id]); return { samples: rows.map((r) => ({ ...r, label: targetOf(r.object).label, mine: mine.includes(r.slot) })), size: p.settings.sample_size }; }
/** The row of the export beside the record it became. */
export async function openSample(ctx, projectId, id) {
    const p = await openProject(ctx, projectId);
    const [s] = await query(`select * from mig_sample where id = $1 and project_id = $2`, [id, p.id]);
    if (!s)
        throw notFound('Sample');
    const [r] = await query(`select * from mig_record where project_id = $1 and object = $2 and external_id = $3`, [p.id, s.object, s.external_id]);
    const f = r ? await fileOf(p.id, r.file_id) : null;
    const table = f && f.kind === 'table' && f.state === 'staged' ? await stagedTable(p.agency_id, f) : null;
    const cells = r && r.n > 0 ? table?.rows[r.n - 1] : null;
    const m = await latestMapping(p.id, true);
    const sheet = f ? m?.content.sheets.find((x) => x.file_name === sheetKey(f)) : null;
    const may = r ? (await visibleIds(ctx, s.object, [r.record_id])).has(r.record_id) : false;
    await log(ctx, p.id, 'view_row', `Sample ${targetOf(s.object).label}`, f?.name);
    return { sample: { ...s, label: targetOf(s.object).label }, record_id: may ? r.record_id : null, hidden: Boolean(r) && !may, row: cells ? shownRow(f.headers, cells, (h) => sheet?.columns.find((c) => c.column === h)?.field ?? null) : [], source_dates: r?.source_dates ?? {} };
}
export async function answerSample(ctx, projectId, id, input) {
    const p = await openProject(ctx, projectId);
    const [s] = await query(`select * from mig_sample where id = $1 and project_id = $2`, [id, p.id]);
    if (!s)
        throw notFound('Sample');
    if (!slotsOf(p, ctx.user.id).includes(s.slot))
        throw badRequest(`Only the ${SLOTS[s.slot].toLowerCase()} approver checks this sample.`);
    if (input.result === 'fail' && !input.comments?.trim())
        throw badRequest('Comments are required.');
    await query(`update mig_sample set result = $2, comments = $3, by_name = $4, at = $5 where id = $1`, [id, input.result, input.comments?.trim() || null, ctx.user.name, now()]);
    const { raise, settle } = await import('./files.js');
    const key = `sample:${id}`;
    if (input.result === 'fail')
        await raise(p.id, key, `${targetOf(s.object).label} ${s.external_id} did not match its source`, true);
    else
        await settle(p.id, key, 'Checked again and matched');
    await log(ctx, p.id, 'sample', `${targetOf(s.object).label}: ${input.result}`);
}
/** Active records that came without something required today. Staff complete them; nobody fills them with a guess. */
export async function incompleteRecords(ctx, projectId) {
    const p = await openProject(ctx, projectId);
    const rows = await query(`select m.object, m.record_id, m.external_id, m.missing from mig_record m left join o_member b on m.object = 'member' and b.id = m.record_id left join o_episode e on m.object = 'episode' and e.id = m.record_id where m.project_id = $1 and cardinality(m.missing) > 0 and (${ACTIVE}) order by m.object, m.external_id limit 2000`, [p.id]);
    const out = [];
    const { tableOf } = await import('../../platform/ddl.js');
    const { getObject } = await import('../../platform/registry.js');
    for (const r of rows) {
        const [now_] = await query(`select * from ${tableOf(r.object)} where id = $1 and deleted_at is null`, [r.record_id]);
        if (!now_)
            continue;
        const left = r.missing.filter((k) => now_[k] === null || now_[k] === undefined);
        if (left.length)
            out.push({ object: r.object, label: targetOf(r.object).label, record_id: r.record_id, external_id: r.external_id, missing: left.map((k) => getObject(r.object).fields.find((f) => f.key === k)?.label ?? k) });
    }
    return { records: out };
}
