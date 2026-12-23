// What the migration page shows: one project with everything its tabs need, and the list of projects. The list says how far each
// one is and never what is in it.
import { visibleNames } from '../../platform/engine.js';
import { query } from '../../db/client.js';
import { platformInfo } from '../platform-console/tenant-info.js';
import { manifest, uploadBlocked } from './files.js';
import { latestMapping, sheetKey, sheetProblems, fieldsOf } from './mapping.js';
import { disposalDue, signOffBlocks } from './project.js';
import { RESULT_STATES } from './run.js';
import { CATEGORIES, loadProject, openProject, REASONS, SLOTS, slotsOf, SPECIALS, STAGES } from './tables.js';
import { OWN_EXPORT } from './own-export.js';
import { LEFT_OUT, shownRow, TARGETS } from './targets.js';
const COUNTS = `(select count(*)::int from mig_exception e where e.project_id = p.id and e.state = 'open') as exceptions, (select count(*)::int from mig_item i where i.project_id = p.id and i.state = 'open') as review, (select count(*)::int from mig_item i where i.project_id = p.id and i.state = 'open' and i.critical) as critical`;
export async function listProjects(ctx) {
    const rows = await query(`select p.id, p.name, p.source_system, p.kind, p.stage, p.cutover_on, p.approvers, u.name as lead, ${COUNTS}, exists (select 1 from mig_person x where x.project_id = p.id and x.user_id = $2 and x.state = 'approved') as mine from mig_project p left join "user" u on u.id = p.lead_id where p.agency_id = $1 order by p.closed_at is not null, p.created_at desc`, [ctx.agency.id, ctx.user.id]);
    return rows.map(({ approvers, ...r }) => ({ ...r, mine: r.mine || Object.values(approvers).includes(ctx.user.id) })).filter((r) => r.mine || ctx.can('setup.agency'));
}
/** For SupportSync's onboarding team: stage and counts of every agency's migration, nothing that names a member. */
export const listForOperators = (agencyId) => query(`select p.id, p.agency_id, a.name as agency, p.name, p.source_system, p.kind, p.stage, p.cutover_on, u.name as lead, ${COUNTS} from mig_project p join agency a on a.id = p.agency_id left join "user" u on u.id = p.lead_id where ($1::uuid is null or p.agency_id = $1) order by p.closed_at is not null, p.cutover_on nulls last`, [agencyId]);
/** Settings of a project for administrators who are not on its list: enough to set it up, nothing from staging. */
export async function setupView(ctx, id) {
    const p = await loadProject(ctx.agency.id, id);
    const people = await query(`select x.user_id, u.name, x.state, x.asked_by_name, x.decided_by_name, x.decided_at from mig_person x join "user" u on u.id = x.user_id where x.project_id = $1 and x.state <> 'removed' order by u.name`, [p.id]);
    const names = new Map((await query(`select id, name from "user" where id = any($1::text[])`, [[...Object.values(p.approvers), p.lead_id]])).map((u) => [u.id, u.name]));
    const inside = slotsOf(p, ctx.user.id).length > 0 || people.some((x) => x.user_id === ctx.user.id && x.state === 'approved');
    return { project: { ...p, lead: names.get(p.lead_id) ?? null }, stages: Object.entries(STAGES).map(([key, label]) => ({ key, label })), slots: Object.entries(SLOTS).map(([key, label]) => ({ key, label, user_id: p.approvers[key] ?? null, name: names.get(p.approvers[key] ?? '') ?? null })), people, inside, my_slots: slotsOf(p, ctx.user.id), lead: p.lead_id === ctx.user.id, upload_blocked: uploadBlocked(p, platformInfo(ctx.agency).baaReference), baa: Boolean(platformInfo(ctx.agency).baaReference), can_setup: ctx.can('setup.agency') };
}
export async function projectView(ctx, id) {
    const head = await setupView(ctx, id);
    if (!head.inside)
        return { ...head, detail: null };
    const p = await openProject(ctx, id);
    const [files, categories, exceptions, runs, mapping, checks, snapshots, signoffs, review, waves, disposals, readers] = await Promise.all([
        manifest(p.id), query(`select * from mig_category where project_id = $1`, [p.id]), query(`select e.*, u.name as owner from mig_exception e left join "user" u on u.id = e.owner_id where e.project_id = $1 order by e.state = 'closed', e.critical desc, e.created_at`, [p.id]), query(`select * from mig_run where project_id = $1 order by number desc limit 200`, [p.id]), latestMapping(p.id),
        query(`select c.*, u.name as owner from mig_check c left join "user" u on u.id = c.owner_id where c.project_id = $1 order by c.kind, c.position`, [p.id]), query(`select id, number, wave_id, made_by_name, made_at, (data->'report'->>'ok')::boolean as ok from mig_snapshot where project_id = $1 order by number desc limit 50`, [p.id]), query(`select * from mig_signoff where project_id = $1 order by at`, [p.id]), query(`select reason, count(*)::int as n from mig_item where project_id = $1 and state = 'open' group by reason`, [p.id]), query(`select * from mig_wave where project_id = $1 order by position, name`, [p.id]), query(`select id, at, by_name, method, jsonb_array_length(lines) as files from mig_disposal where project_id = $1 order by at desc`, [p.id]), query(`select f.id, u.name, f.until, f.approved_by_name, f.ended_at from mig_fallback f left join "user" u on u.id = f.user_id where f.project_id = $1 order by f.ended_at is not null, f.until`, [p.id])
    ]);
    // What a rollback left in place, by name for who may open it.
    const left = runs.flatMap((r) => r.rollback_result?.kept ?? []);
    for (const object of new Set(left.map((k) => k.object))) {
        const names = await visibleNames(ctx, object, [...new Set(left.filter((k) => k.object === object).map((k) => k.record_id))]);
        for (const k of left)
            if (k.object === object)
                k.name = names.get(k.record_id) ?? null;
    }
    const docs = files.filter((f) => f.kind === 'document' && !f.replaced_by);
    return { ...head, detail: {
            files: files.filter((f) => f.kind !== 'document').slice(0, 2000).map(({ profile: _p, ...f }) => f), documents: { count: docs.length, size: docs.reduce((n, f) => n + Number(f.size), 0), pages: docs.reduce((n, f) => n + (f.pages ?? 0), 0) },
            categories: Object.entries(CATEGORIES).map(([key, label]) => { const c = categories.find((x) => x.category === key); return { key, label, state: c?.state ?? 'missing', reason: c?.reason ?? null, decided_by_name: c?.decided_by_name ?? null, files: files.filter((f) => f.category === key && !f.replaced_by).length }; }), exceptions, runs, result_states: RESULT_STATES, checks, snapshots, signoffs, waves, disposals, readers, disposal_due: disposalDue(p),
            review: review.map((r) => ({ ...r, label: REASONS[r.reason] })), sign_off_blocks: await signOffBlocks(p, null), mapping: mapping ? { version: mapping.version, state: mapping.state } : null, targets: [...Object.values(TARGETS).map((t) => ({ value: t.key, label: t.plural })), { value: OWN_EXPORT, label: 'Full export' }, { value: LEFT_OUT, label: 'Not imported' }],
        } };
}
export async function mappingView(ctx, id, version) {
    const p = await openProject(ctx, id);
    const [m] = version ? await query(`select * from mig_mapping where project_id = $1 and version = $2`, [p.id, version]) : [await latestMapping(p.id)];
    const versions = await query(`select version, state, reason, author_name, created_at, published_at from mig_mapping where project_id = $1 order by version desc`, [p.id]);
    if (!m)
        return { mapping: null, versions, sheets: [] };
    const files = (await manifest(p.id)).filter((f) => f.kind === 'table' && !f.replaced_by);
    const { stagedTable } = await import('./files.js');
    const { picklistOptions } = await import('../../platform/engine.js');
    const { guessValue } = await import('../imports/detect.js');
    const { cellOf } = await import('../imports/rows.js');
    const sheets = await Promise.all(m.content.sheets.map(async (s) => {
        const f = files.find((x) => sheetKey(x) === s.file_name);
        const fields = await fieldsOf(p.agency_id, s.object);
        const staged = f && f.state === 'staged';
        const table = staged ? await stagedTable(p.agency_id, f) : null;
        const options = {};
        const words = {};
        for (const c of s.columns) {
            const field = fields.find((x) => x.key === c.field);
            if (!field?.picklist || !table)
                continue;
            const list = await picklistOptions(p.agency_id, field.picklist);
            options[field.key] = list.filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }));
            const seen = new Map();
            for (const r of table.rows) {
                const v = cellOf({ ...c, fallback: null }, (x) => r[f.headers.indexOf(x)] ?? '');
                if (v)
                    seen.set(v, (seen.get(v) ?? 0) + 1);
            }
            words[c.column] = [...seen].slice(0, 200).map(([word, count]) => { const g = guessValue(word, list); return { word, count, target: c.values?.[word] !== undefined ? c.values[word] : g.target ?? undefined, suggested: g.suggested }; });
        }
        return { ...s, name: f ? (f.sheet ? `${f.name}, ${f.sheet}` : f.name) : s.file_name, file_id: f?.id ?? null, label: TARGETS[s.object]?.plural ?? s.object, rows: f?.rows ?? 0, headers: f?.headers ?? s.columns.map((c) => c.column), profile: staged ? f.profile : {}, fields: fields.map((x) => ({ key: x.key, label: x.label, type: x.type, required: Boolean(x.required) })), specials: TARGETS[s.object].specials.map((k) => ({ key: k, label: SPECIALS[k] })), options, words, preview: table ? table.rows.slice(0, 5).map((r) => shownRow(f.headers, r, () => null).map((c) => c.value)) : [], problems: f ? await sheetProblems(p, s, f) : ['This file is not in staging.'] };
    }));
    return { mapping: { version: m.version, state: m.state, author_name: m.author_name, reason: m.reason, published_at: m.published_at }, versions, sheets };
}
