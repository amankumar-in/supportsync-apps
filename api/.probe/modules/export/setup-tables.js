// The parts of an agency that are not records: roles, teams, its own fields and lists, workflows and their runs, rules, reports, views, staff chat.
// The full export writes each as a table and the loader puts it back. What the new agency already has under the same name is used, not doubled.
// Rules and schedules come back turned off, and a role never brings a permission this product does not know.
import { keepAttachments } from '../messaging/transfer.js';
import { query } from '../../db/client.js';
import { allPermissionKeys } from '../../platform/permissions.js';
export const PARTS_MORE = [
    { table: 'role', title: 'Roles and permissions', order: 'created_at, key', same: ['key'], first: true }, { table: 'team', title: 'Teams', order: 'created_at, name', same: ['name'], users: ['lead_user_id'], first: true }, { table: 'custom_field', title: 'Custom fields', order: 'object, position, key', same: ['object', 'key'], first: true }, { table: 'picklist_override', title: 'Dropdown lists the agency changed', order: 'key', same: ['key'], first: true }, { table: 'object_override', title: 'Record types the agency changed', order: 'object', same: ['object'], first: true },
    { table: 'approval_process', title: 'Approval processes', order: 'created_at, key', same: ['key'], users: ['created_by', 'updated_by'] }, { table: 'auto_rule', title: 'Automation rules', order: 'created_at, name', same: ['object', 'name'], users: ['created_by', 'updated_by'], set: { enabled: false } },
    { table: 'wf_definition', title: 'Workflows', order: 'created_at, key', same: ['key'], users: ['created_by', 'updated_by'], refs: ['program_id', 'payer_id'] }, { table: 'wf_definition_version', title: 'Workflow versions', order: 'definition_id, version', same: ['definition_id', 'version'], users: ['created_by', 'updated_by', 'published_by'], refs: ['definition_id'] },
    { table: 'wf_instance', title: 'Workflow runs', order: 'started_at, id', same: ['definition_id', 'subject_id', 'started_at'], users: ['started_by'], refs: ['definition_id', 'version_id', 'subject_id', 'member_id'] }, { table: 'wf_step', title: 'Workflow steps', order: 'instance_id, available_at, id', same: ['instance_id', 'step_key', 'iteration'], users: ['owner_id', 'completed_by'], refs: ['instance_id', 'task_id'] }, { table: 'wf_event', title: 'Workflow history', order: 'id', same: ['instance_id', 'type', 'at', 'step_key'], users: ['actor_id'], refs: ['instance_id'], noId: true },
    { table: 'report_folder', title: 'Report folders', order: 'name', same: ['name'], users: ['created_by', 'owner_id'] }, { table: 'report', title: 'Saved reports', order: 'created_at, name', same: ['library_key', 'kind', 'name'], users: ['owner_id', 'created_by', 'updated_by'], refs: ['folder_id'] }, { table: 'dashboard', title: 'Dashboards', order: 'created_at, name', same: ['library_key', 'name'], users: ['owner_id', 'created_by', 'updated_by'] }, { table: 'report_schedule', title: 'Scheduled reports', order: 'created_at, name', same: ['name', 'target_id'], users: ['owner_id'], refs: ['target_id'], set: { paused: true } }, { table: 'saved_view', title: 'List views', order: 'object, position, name', same: ['user_id', 'object', 'name'], users: ['user_id'] },
    { table: 'chat_channel', title: 'Staff chat channels', order: 'created_at, id', same: ['kind', 'name', 'dm_key'], users: ['created_by'], refs: ['team_id', 'program_id'] }, { table: 'chat_member', title: 'People in staff chat', order: 'channel_id, user_id', same: ['channel_id', 'user_id'], users: ['user_id'], refs: ['channel_id'], noId: true }, { table: 'chat_message', title: 'Staff chat messages', order: 'created_at, id', same: ['channel_id', 'user_id', 'created_at'], users: ['user_id'], refs: ['channel_id', 'parent_id'] },
];
const SECRET = /(hash|secret|token|password)/i;
const PREFIX = 'setup ';
export const partFile = (p) => `${PREFIX}${p.table.replace(/_/g, ' ')}.csv`;
export const partOf = (name) => PARTS_MORE.find((p) => partFile(p) === name.split('/').at(-1)) ?? null;
/** The ID of a row in the source, also where the table has none of its own. */
export const partKey = (p, head, row) => (p.noId ? p.same.map((c) => row[head.indexOf(c)] ?? '').join(':') : row[head.indexOf('id')] ?? '').trim();
const columns = async (table) => query(`select column_name as name, data_type as type from information_schema.columns where table_schema = 'public' and table_name = $1 order by ordinal_position`, [table]);
export async function exportParts(agencyId) {
    const names = new Map((await query(`select u.id, u.name from "user" u where exists (select 1 from membership m where m.user_id = u.id and m.agency_id = $1)`, [agencyId])).map((u) => [u.id, u.name]));
    const out = [];
    for (const p of PARTS_MORE) {
        const cols = (await columns(p.table)).filter((c) => c.name !== 'agency_id' && !SECRET.test(c.name));
        const rows = await query(`select * from ${p.table} where agency_id = $1 order by ${p.order}`, [agencyId]);
        const users = (p.users ?? []).filter((u) => cols.some((c) => c.name === u));
        if (rows.length)
            out.push({ name: partFile(p), title: p.title, head: [...cols.map((c) => c.name), ...users.map((u) => `${u} name`)], rows: rows.map((r) => [...cols.map((c) => (Array.isArray(r[c.name]) ? JSON.stringify(r[c.name]) : c.type === 'jsonb' && r[c.name] !== null ? JSON.stringify(r[c.name]) : r[c.name])), ...users.map((u) => names.get(String(r[u] ?? '')) ?? '')]) });
    }
    return out;
}
/** Settings of the agency, without what SupportSync keeps about it and without anything that looks like a secret. */
export const SETTINGS_HEAD = ['Setting', 'Value'];
export const OWN_SETTINGS = ['platform', 'entitlements'];
export function plainSettings(settings) { const clean = (v) => (Array.isArray(v) ? v.map(clean) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).filter(([k]) => !SECRET.test(k)).map(([k, x]) => [k, clean(x)])) : v); return Object.fromEntries(Object.entries(settings).filter(([k]) => !OWN_SETTINGS.includes(k) && !SECRET.test(k)).map(([k, v]) => [k, clean(v)])); }
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
export async function loadPart(w, p, r) {
    if (p.table === 'role' && !w.may('setup.roles'))
        return { state: 'failed', detail: 'Roles need the permission to manage roles.', id: null };
    const cols = (await columns(p.table)).filter((c) => c.name !== 'agency_id' && c.name in r && !(c.name === 'id'));
    const row = {};
    const notes = [];
    for (const c of cols) {
        const text = w.clean(r[c.name] ?? '');
        if (text === '')
            continue;
        if (p.users?.includes(c.name)) {
            const id = w.staff(w.clean(r[`${c.name} name`] ?? ''));
            if (id)
                row[c.name] = id;
            else if (['user_id'].includes(c.name))
                return { state: 'failed', detail: 'This person was not matched to a staff member here.', id: null };
            continue;
        }
        if (p.refs?.includes(c.name)) {
            const id = w.ids.get(text);
            if (id)
                row[c.name] = id;
            else
                notes.push(`${c.name.replace(/_id$/, '').replace(/_/g, ' ')} is not here`);
            continue;
        }
        row[c.name] = c.type === 'jsonb' || c.type === 'ARRAY' ? JSON.parse(text.replace(UUID, (u) => w.ids.get(u) ?? u)) : text;
    }
    if (p.table === 'role') {
        const known = new Set(allPermissionKeys());
        const all = row.permissions;
        row.permissions = all.filter((k) => known.has(k));
        if (row.permissions.length < all.length)
            notes.push('Permissions this product does not know were left out.');
    }
    if (p.table === 'chat_channel' && row.dm_key)
        row.dm_key = String(row.dm_key).split('|').map((u) => w.ids.get(`user:${u}`) ?? u).sort().join('|');
    if (p.refs?.some((c) => ['instance_id', 'definition_id', 'channel_id'].includes(c) && r[c] && !row[c]))
        return { state: 'failed', detail: `${notes.join('. ')}.`, id: null };
    if (p.table === 'chat_message' && Array.isArray(row.attachments)) {
        const kept = await keepAttachments({ agencyId: w.agencyId, dry: w.dry, file: w.file }, 'chat_channel', String(row.channel_id), row.attachments, String(row.created_at), notes);
        row.attachments = kept;
    }
    const same = p.same.filter((c) => cols.some((x) => x.name === c));
    const [has] = await query(`select ${p.noId ? `'' as id` : 't.id::text as id'} from ${p.table} t, jsonb_populate_record(null::${p.table}, $2::jsonb) x where t.agency_id = $1 and ${same.map((c) => (row[c] === null || row[c] === undefined ? `t."${c}" is null` : `t."${c}" = x."${c}"`)) /* "=" can use an index; "is not distinct from" read the whole table for every row. */.join(' and ')} limit 1`, [w.agencyId, JSON.stringify(row)]);
    if (has)
        return { state: 'unchanged', detail: null, id: has.id || null };
    if (p.set) {
        for (const [k, v] of Object.entries(p.set)) {
            if (row[k] !== undefined && String(row[k]) !== String(v))
                notes.push(p.table === 'auto_rule' ? 'Turned off. Check it and turn it on.' : 'Paused. Check it and start it.');
            row[k] = v;
        }
    }
    if (p.table === 'role')
        row.system = false;
    if (p.table === 'wf_step')
        delete row.reminders_sent;
    const names = ['agency_id', ...Object.keys(row)];
    const [made] = await query(`insert into ${p.table} (${names.map((n) => `"${n}"`).join(', ')}) select ${names.map((n) => (n === 'agency_id' ? '$1::uuid' : `x."${n}"`)).join(', ')} from jsonb_populate_record(null::${p.table}, $2::jsonb) x returning ${p.noId ? `'' as id` : 'id::text as id'}`, [w.agencyId, JSON.stringify(row)]);
    return { state: 'created', detail: notes.join(' ') || null, id: made.id || null };
}
/** A setting the new agency has not made itself. One it made stays as it is. */
export async function loadSetting(agencyId, key, value) {
    if (OWN_SETTINGS.includes(key) || SECRET.test(key))
        return { state: 'failed', detail: 'This setting belongs to SupportSync.' };
    const [has] = await query(`select settings->$2 as v from agency where id = $1`, [agencyId, key]);
    if (has?.v !== null && has?.v !== undefined)
        return { state: 'unchanged', detail: null };
    await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'), array[$2], $3::jsonb) where id = $1`, [agencyId, key, value]);
    return { state: 'created', detail: null };
}
