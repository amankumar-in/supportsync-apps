// What every record page can do beside its own fields: show what a person opened last, give a record and its open work to somebody else, print it, and bring back what was deleted.
import { inInitials } from './search.js';
import { assertPrint } from '../../platform/record-rights.js';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { forbidden, notFound } from '../../lib/errors.js';
import { defineAction, fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { registerDdl } from '../../platform/ddl.js';
import { getRecord, listRecords, objectFor, objectsFor, picklistOptions, restorableSince, updateRecord, visibleNames, type ListOptions } from '../../platform/engine.js';
import { openWorkIds } from '../workforce/handover.js';

registerDdl(
  `create table if not exists record_seen (agency_id uuid not null references agency(id) on delete cascade, user_id text not null, object text not null, record_id uuid not null, seen_at timestamptz not null, primary key (agency_id, user_id, object, record_id))`,
  `create index if not exists record_seen_idx on record_seen (agency_id, user_id, seen_at desc)`,
);
const objectKey = z.string().regex(/^[a-z_]+$/).max(60); const recordId = z.uuid().describe('The record');
const KEEP = 60;

// ----- Recently viewed -----
defineAction({
  name: 'remember_record', title: 'Record that a record was opened', effect: 'change', permission: [], description: 'Puts a record on the person’s own list of recently viewed records.', input: z.object({ object: objectKey.describe('Record type'), id: recordId }),
  run: async (ctx, i) => {
    await objectFor(ctx, i.object); if (!(await visibleNames(ctx, i.object, [i.id])).size) return { ok: false }; const me = [ctx.agency.id, ctx.user.id];
    await query(`insert into record_seen (agency_id, user_id, object, record_id, seen_at) values ($1, $2, $3, $4, $5) on conflict (agency_id, user_id, object, record_id) do update set seen_at = excluded.seen_at`, [...me, i.object, i.id, now()]);
    // Per record type, so that a day among claims does not push out last week's partners.
    await query(`delete from record_seen where agency_id = $1 and user_id = $2 and object = $3 and record_id not in (select record_id from record_seen where agency_id = $1 and user_id = $2 and object = $3 order by seen_at desc limit ${KEEP})`, [...me, i.object]);
    return { ok: true };
  },
});
defineAction({
  name: 'list_recent_records', title: 'List recently viewed records', effect: 'read', permission: [], description: 'The records this person opened last, newest first, across the product or of one record type.', input: z.object({ object: objectKey.optional().describe('Only this record type'), limit: z.number().int().min(1).max(50).optional().describe('How many, 10 unless given'), initials: z.boolean().optional().describe('Member names as initials, for a screen others can see') }),
  run: async (ctx, i) => {
    const types = new Map((await objectsFor(ctx)).filter((o) => ctx.can(`${o.key}.view`)).map((o) => [o.key, o]));
    const rows = await query<{ object: string; record_id: string; seen_at: Date }>(`select object, record_id, seen_at from record_seen where agency_id = $1 and user_id = $2 and object = any($3) order by seen_at desc limit 200`, [ctx.agency.id, ctx.user.id, i.object ? [i.object] : [...types.keys()]]);
    const names = new Map(await Promise.all([...new Set(rows.map((r) => r.object))].filter((k) => types.has(k)).map(async (k) => [k, await visibleNames(ctx, k, rows.filter((r) => r.object === k).map((r) => r.record_id))] as const)));
    let records = rows.flatMap((r) => { const name = names.get(r.object)?.get(r.record_id); return name === undefined ? [] : [{ object: r.object, label: types.get(r.object)!.label, id: r.record_id, name, seen_at: r.seen_at }]; }).slice(0, i.limit ?? 10);
    if (i.initials) for (const object of new Set(records.map((r) => r.object))) { const short = new Map((await inInitials(ctx, object, records.filter((r) => r.object === object), ['name'], (r) => r.id)).map((r) => [r.id, r.name])); records = records.map((r) => (r.object === object ? { ...r, name: short.get(r.id) ?? r.name } : r)); }
    return { records };
  },
});

// ----- Owner -----
interface Work { key: string; label: string; ids: string[]; field: string; object: string }
/** The open work around a record that belongs to its present owner. Cases, tasks, conversations and referrals are open as Staff counts them (workforce/handover.ts);
 *  other related records are open until they reach a closed stage. */
async function openWork(ctx: Ctx, key: string, id: string, owner: string): Promise<Work[]> {
  const object = await objectFor(ctx, key); const types = new Map((await objectsFor(ctx)).map((o) => [o.key, o])); const out: Work[] = []; const may = (k: string) => types.has(k) && ctx.can(`${k}.view`) && ctx.can(`${k}.edit`);
  const find = async (other: string, filters: NonNullable<ListOptions['filters']>) => { const ids: string[] = []; for (let page = 1; ; page++) { const r = await listRecords(ctx, other, { filters, pageSize: 200, page }); ids.push(...r.records.map((x) => x.id)); if (!r.records.length || ids.length >= r.total) return ids; } };
  const kinds = await openWorkIds(ctx, owner);
  for (const k of kinds) {
    const link = types.get(k.object)?.fields.find((f) => f.type === 'lookup' && f.ref === key && f.key === `${key}_id`); if (!link || !k.ids.length || !may(k.object)) continue;
    out.push({ key: k.key, label: k.label, object: k.object, field: k.field, ids: await find(k.object, [{ field: link.key, op: 'eq', value: id }, { field: 'id', op: 'in', value: k.ids }]) });
  }
  for (const rel of object.related ?? []) {
    const other = types.get(rel.object); const stage = other?.fields.find((f) => f.key === other.base.stageField); if (!other || kinds.some((k) => k.object === rel.object) || !stage?.picklist || !may(rel.object)) continue;
    const closed = (await picklistOptions(ctx.agency.id, stage.picklist)).filter((o) => o.closed).map((o) => o.value); if (!closed.length) continue;
    out.push({ key: `${rel.object}.${rel.field}`, label: `Open ${(rel.label ?? other.plural).toLowerCase()}`, object: rel.object, field: 'owner_id', ids: await find(rel.object, [{ field: rel.field, op: 'eq', value: id }, { field: 'owner_id', op: 'eq', value: owner }, { field: stage.key, op: 'not_in', value: closed }]) });
  }
  return out.filter((w) => w.ids.length);
}
defineAction({
  name: 'check_owner_change', title: 'Check a change of owner', effect: 'read', permission: [], description: 'The open tasks and open related records of a record’s owner, which can move to the next owner with it.', input: z.object({ object: objectKey.describe('Record type'), id: recordId }),
  run: async (ctx, i) => { const record = await getRecord(ctx, i.object, i.id, { audit: false }); return { owner_id: record.owner_id ?? null, work: record.owner_id ? (await openWork(ctx, i.object, i.id, String(record.owner_id))).map((w) => ({ key: w.key, label: w.label, count: w.ids.length })) : [] }; },
});
defineAction({
  name: 'change_record_owner', title: 'Change owner', effect: 'change', permission: [], description: 'Gives a record to another person, with the chosen open tasks and open related records of the present owner.',
  input: z.object({ object: objectKey.describe('Record type'), id: recordId, owner_id: z.string().max(80).describe('The new owner'), with: z.array(z.string().max(120)).max(40).optional().describe('Keys of the open work to move too, from check_owner_change') }),
  run: async (ctx, i) => {
    if (!ctx.can(`${i.object}.edit`)) throw forbidden(); const record = await getRecord(ctx, i.object, i.id, { audit: false }); if (record.owner_id === i.owner_id) throw fieldError('owner_id', 'This person is already the owner.');
    const work = i.with?.length && record.owner_id ? (await openWork(ctx, i.object, i.id, String(record.owner_id))).filter((w) => i.with!.includes(w.key)) : [];
    await updateRecord(ctx, i.object, i.id, { owner_id: i.owner_id }); let moved = 0; let left = 0;
    // A related record that its own rules keep back stays with the person who had it, and is counted.
    for (const w of work) for (const id of w.ids) try { await updateRecord(ctx, w.object, id, { [w.field]: i.owner_id }); moved += 1; } catch { left += 1; }
    return { moved, left };
  },
});

// ----- Print -----
defineAction({
  name: 'record_print', title: 'Record that a record was printed', effect: 'change', permission: [], description: 'Keeps in the audit log that the details of a record were printed or saved as a PDF.', input: z.object({ object: objectKey.describe('Record type'), id: recordId }),
  run: async (ctx, i) => { assertPrint(ctx, i.object); const record = await getRecord(ctx, i.object, i.id); await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'print', object: i.object, recordId: i.id, recordLabel: String(record._name ?? ''), summary: 'Printed the record', ip: ctx.ip, userAgent: ctx.userAgent }); return { ok: true }; },
});

// ----- Deleted records -----
/** These have a trash of their own on their own page. */
const OWN_TRASH = ['document', 'task', 'calendar_event'];
defineAction({
  name: 'list_deleted_records', title: 'List deleted records', effect: 'read', permission: ['data.restore'], description: 'Deleted records that can be restored, with who deleted them and when. Merged records, documents, tasks and calendar entries are restored on their own pages.',
  input: z.object({ object: objectKey.optional().describe('Only this record type'), q: z.string().max(100).optional().describe('Part of the name'), page: z.number().int().min(1).optional().describe('Page, 50 records each') }),
  run: async (ctx, i) => {
    const types = new Map((await objectsFor(ctx)).filter((o) => ctx.can(`${o.key}.view`) && !OWN_TRASH.includes(o.key)).map((o) => [o.key, o])); if (i.object && !types.has(i.object)) throw notFound('Record type');
    const said = await query<{ object: string; record_id: string; record_label: string | null; at: Date; user_name: string | null; reason: string | null }>(
      `select distinct on (object, record_id) object, record_id, record_label, at, user_name, reason from audit_log l where l.agency_id = $1 and l.action = 'delete' and l.object = any($2) and l.record_id ~ '^[0-9a-f-]{36}$'
          and ($3::text is null or l.record_label ilike $3) and not exists (select 1 from merge_log m where m.agency_id = $1 and m.undone_at is null and m.duplicate_id::text = l.record_id) and ($4::timestamptz is null or l.at >= $4) order by object, record_id, at desc`, [ctx.agency.id, i.object ? [i.object] : [...types.keys()], i.q?.trim() ? `%${i.q.trim().replace(/[\\%_]/g, '\\$&')}%` : null, restorableSince(ctx)]);
    // Only what is still deleted, and what this person may open.
    const gone = new Map<string, string>(); for (const key of new Set(said.map((r) => r.object))) for (const [id, name] of await visibleNames(ctx, key, said.filter((x) => x.object === key).map((x) => x.record_id), { deleted: true })) gone.set(id, name);
    const all = said.filter((r) => gone.has(r.record_id)).sort((a, b) => b.at.getTime() - a.at.getTime()); const at = ((i.page ?? 1) - 1) * 50;
    const types_ = [...new Set(all.map((r) => r.object))].map((k) => ({ key: k, label: types.get(k)!.plural })).sort((a, b) => a.label.localeCompare(b.label));
    return { total: all.length, types: types_, restore_days: (ctx.agency.settings.records as { restore_days?: number | null } | undefined)?.restore_days ?? null, records: all.slice(at, at + 50).map((r) => ({ object: r.object, label: types.get(r.object)!.label, id: r.record_id, name: gone.get(r.record_id) || r.record_label || types.get(r.object)!.label, deleted_at: r.at, deleted_by: r.user_name, reason: r.reason })) };
  },
});
defineAction({
  name: 'set_restore_period', title: 'Set how long deleted records can be restored', effect: 'change', permission: ['setup.customize'], description: 'Sets for how many days a deleted record can be restored. Empty means no limit. Nothing is erased when the time is over.', input: z.object({ days: z.number().int().min(7).max(3650).nullable().describe('Days, or empty for no limit') }),
  run: async (ctx, i) => {
    const from = (ctx.agency.settings.records as { restore_days?: number | null } | undefined)?.restore_days ?? null; if (from === i.days) return { ok: true };
    await query(`update agency set settings = jsonb_set(coalesce(settings, '{}'::jsonb), '{records}', coalesce(settings->'records', '{}'::jsonb) || $2::jsonb) where id = $1`, [ctx.agency.id, JSON.stringify({ restore_days: i.days })]);
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'update', object: 'agency', recordId: ctx.agency.id, recordLabel: 'Deleted records', summary: `Deleted records can be restored ${i.days ? `for ${i.days} days` : 'without a time limit'}`, changes: { restore_days: { from, to: i.days } }, ip: ctx.ip, userAgent: ctx.userAgent });
    return { ok: true };
  },
});
