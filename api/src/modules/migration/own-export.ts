// The agency's own full export (Admin > Data export) loaded into an empty agency: every record type, the documents with their fingerprints
// and the notes on records, with the numbers, dates and states they had. The columns are ours, so nothing is mapped or guessed; only staff
// are matched by name. Used to prove an export, to move an agency to another database, and as a way back in.
import { count } from '../../lib/words.js';
import { storedValues } from '../../platform/sealed-fields.js';
import { sealedJson } from '../../platform/sealed-tables.js';
import { atOnce, query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { audit } from '../../platform/audit.js';
import { tableOf } from '../../platform/ddl.js';
import { nameExpr, picklistOptions, resolveObject } from '../../platform/engine.js';
import { getObject } from '../../platform/registry.js';
import type { FieldDef } from '../../platform/types.js';
import { loadLink, loadMessage, loadParticipant, MESSAGE_HEADS, type MessageLoad } from '../messaging/transfer.js';
import { loadPart, loadSetting, SETTINGS_HEAD, partKey, partOf, PARTS_MORE, type PartLoad } from '../export/setup-tables.js';
import { invalidateAgencySetup } from '../../platform/engine.js';
import { INDEX_HEAD, publicFormat } from '../export/export-format.js';
import type { FileRow } from './tables.js';

export const OWN_EXPORT = 'own';
const HEAD = ['File,What it holds,Rows', INDEX_HEAD.join(), 'Not included,About']; const SECRET = /(hash|secret|token)/; // The same columns the export leaves out.
/** Which record type a file of our export holds: its key, "activity", or null for a file that is not of ours. */
export function ownKind(name: string, headers: string[]): string | null {
  const key = name.split('/').at(-1)!.replace(/\.csv$/i, ''); if (HEAD.includes(headers.join())) return 'index'; if (headers.join() === SETTINGS_HEAD.join() && key === 'settings') return 'settings'; const part = partOf(name); if (part && headers.includes(part.noId ? part.same[0]! : 'id')) return `part_${part.table}`; if (key === 'activity' && headers[0] === 'Entry ID') return 'activity'; for (const k of ['people', 'messages', 'links'] as const) if (headers.join() === MESSAGE_HEADS[k].join()) return `msg_${k}`; return headers[0] === 'Record ID' && headers.includes('Created by ID') && getObject(key) ? key : null;
}
/** The papers beside our export (what is in it, what each column is, who made it) describe the records and are none: they are not taken in. */
export function describesExport(name: string, data: Buffer): boolean {
  if (name === 'about this export.txt') return data.toString('utf8').includes('This export holds protected health information.');
  return (name === 'manifest.json' || name === 'format.json') && data.subarray(0, 300).toString('utf8').includes(`"name": "${publicFormat().name}"`);
}
export interface OwnTable { file: FileRow; kind: string; headers: string[]; rows: string[][] }
interface Column { field: FieldDef | null; key: string; at: number; label?: number }
const bare = (v: string) => (/^'[=+\-@\t\r]/.test(v) ? v.slice(1) : v);
/** The columns in the order the export writes them. A field that this agency does not have is said, not dropped. */
async function columnsOf(agencyId: string, t: OwnTable): Promise<{ columns: Column[]; unknown: string[] }> {
  const fields = (await resolveObject(agencyId, t.kind)).fields.filter((f) => !SECRET.test(f.key) && !f.sql); const taken = new Set<number>(); const find = (label: string) => { const i = t.headers.findIndex((h, k) => !taken.has(k) && (h === label || h.replace(/ \(\d+\)$/, '') === label)); if (i >= 0) taken.add(i); return i; };
  const columns: Column[] = []; for (const f of fields) { if (f.type === 'lookup' || f.type === 'user') { const at = find(`${f.label} ID`); const label = find(f.label); if (at >= 0) columns.push({ field: f, key: f.key, at, label }); } else { const at = find(f.label); if (at >= 0) columns.push({ field: f, key: f.key, at }); } }
  for (const own of ['Record ID', 'Created', 'Created by ID', 'Created by', 'Last changed']) find(own); return { columns, unknown: t.headers.filter((_, i) => !taken.has(i)) };
}
/** Staff names in our export, for matching. */
export async function ownStaff(agencyId: string, tables: OwnTable[]): Promise<Map<string, number>> {
  const seen = new Map<string, number>(); const add = (v: string | undefined) => { const n = bare(v ?? '').trim(); if (n && n !== 'SupportSync automation') seen.set(n, (seen.get(n) ?? 0) + 1); };
  for (const t of tables) { if (t.kind === 'index' || t.kind === 'settings') continue; if (t.kind.startsWith('part_')) { for (const [i, h] of t.headers.entries()) if (h.endsWith(' name') && t.headers.includes(h.slice(0, -5))) for (const r of t.rows) add(r[i]); continue; } if (t.kind.startsWith('msg_')) { const col = (h: string) => t.headers.indexOf(h); for (const r of t.rows) if (t.kind === 'msg_links') add(r[col('Created by')]); else if (t.kind === 'msg_people' ? r[col('Staff ID')] : r[col('Sender staff ID')]) add(r[col(t.kind === 'msg_people' ? 'Name' : 'Sender')]); continue; } if (t.kind === 'activity') { const i = t.headers.indexOf('Staff'); for (const r of t.rows) add(r[i]); continue; } const { columns } = await columnsOf(agencyId, t); const at = [...columns.filter((c) => c.field?.type === 'user' && c.label !== undefined && c.label >= 0).map((c) => c.label!), t.headers.indexOf('Created by')]; for (const r of t.rows) for (const i of at) if (i >= 0) add(r[i]); } return seen;
}

export interface OwnResult { file_id: string; n: number; object: string; external_id: string | null; member_key: string | null; state: 'created' | 'unchanged' | 'failed' | 'skipped'; reason: string | null; detail: string | null; record_id: string | null; before: null }
interface Work { ctx: Ctx; dry: boolean; reason: string; staff: Map<string, string>; /** `plain`: a message attachment, which is not kept as a document. */
  document: (number: string, name: string, plain?: boolean) => Promise<{ data: Buffer; text: string | null } | null>; keep: (data: Buffer, mime: string) => Promise<void>; remember: (object: string, file: FileRow, n: number, ext: string, id: string, missing: string[]) => Promise<void>; known: (object: string, ext: string) => Promise<string | null>; done: (rows: OwnResult[]) => Promise<boolean> }

const order = (tables: OwnTable[]): OwnTable[] => { const by = new Map(tables.map((t) => [t.kind, t])); const out: OwnTable[] = []; const on = new Set<string>(); const visit = (t: OwnTable) => { if (on.has(t.kind)) return; on.add(t.kind); for (const f of getObject(t.kind)?.fields ?? []) if (f.type === 'lookup' && f.ref !== t.kind && by.has(f.ref!)) visit(by.get(f.ref!)!); out.push(t); }; for (const t of tables) visit(t); return out; };
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;

/** Loads the tables. Stops early, and can go on later, when `done` answers false. */
export async function loadOwn(w: Work, tables: OwnTable[]): Promise<boolean> {
  const { ctx } = w; const agency = ctx.agency.id; const ids = new Map<string, string>(); const late: Array<{ table: string; id: string; column: string; custom: boolean; value: string; json: boolean; sealed?: boolean }> = []; const all = order(tables.filter((t) => t.kind !== 'index' && t.kind !== 'settings' && t.kind !== 'activity' && !t.kind.startsWith('msg_') && !t.kind.startsWith('part_'))); const highest = new Map<string, number>();
  const more = tables.filter((t) => t.kind.startsWith('part_')); for (const t of more) for (const [i, h] of t.headers.entries()) if (h.endsWith(' name')) { const at = t.headers.indexOf(h.slice(0, -5)); if (at >= 0) for (const r of t.rows) { const id = w.staff.get(bare(r[i] ?? '').trim()); if (r[at] && id) ids.set(`user:${r[at]}`, id); } }
  const partLoad: PartLoad = { agencyId: agency, may: (p) => ctx.can(p) || ctx.user.id === 'system', ids, staff: (n) => w.staff.get(n.trim()) ?? null, clean: bare, dry: w.dry, file: async (id, name) => (await w.document(id, name, true))?.data ?? null };
  // A field that holds words, such as formatted task details, is exported as the words themselves; the column takes JSON.
  const asJson = (text: string) => { try { JSON.parse(text); return text; } catch { return JSON.stringify(text); } };
  const loadParts = async (first: boolean): Promise<boolean> => { for (const p of PARTS_MORE.filter((x) => Boolean(x.first) === first)) for (const t of more.filter((x) => x.kind === `part_${p.table}`)) { let out: OwnResult[] = []; for (const [i, row] of t.rows.entries()) { const r = Object.fromEntries(t.headers.map((h, k) => [h, row[k] ?? ''])); const ext = partKey(p, t.headers, row); let done: Awaited<ReturnType<typeof loadPart>>; try { done = await atOnce(() => loadPart(partLoad, p, r)); } catch (e) { console.error('A setup row failed', p.table, e); done = { state: 'failed', detail: 'This row could not be saved.', id: null }; } if (done.id && r.id) ids.set(r.id, done.id); out.push({ file_id: t.file.id, n: i + 1, object: t.kind, external_id: ext, member_key: null, record_id: null, before: null, state: done.state, detail: done.detail, reason: done.state === 'failed' ? 'refused' : null }); if (out.length >= 40) { if (!(await w.done(out))) return false; out = []; } } if (!(await w.done(out))) return false; } invalidateAgencySetup(agency); return true; };
  // Fields and lists of the agency come before the records that use them.
  if (!(await loadParts(true))) return false;
  for (const t of all) {
    const def = getObject(t.kind)!; const table = tableOf(def); const { columns, unknown } = await columnsOf(agency, t); const lists = new Map<string, Map<string, string>>(); for (const c of columns) if (c.field?.picklist && !lists.has(c.field.picklist)) lists.set(c.field.picklist, new Map((await picklistOptions(agency, c.field.picklist)).flatMap((o) => [[o.value, o.value], [o.label, o.value]] as Array<[string, string]>))); let batch: OwnResult[] = [];
    for (const [i, r] of t.rows.entries()) {
      const ext = r[0]!.trim(); const base = { file_id: t.file.id, n: i + 1, object: t.kind, external_id: ext, member_key: null, reason: null, detail: null, record_id: null, before: null }; const already = await w.known(t.kind, ext); if (already) { ids.set(ext, already); batch.push({ ...base, state: 'unchanged', record_id: already }); continue; }
      try {
        const values: Record<string, unknown> = {}; const custom: Record<string, unknown> = {}; const wait: Array<{ column: string; custom: boolean; value: string; json: boolean; sealed?: boolean }> = []; const missing: string[] = [];
        for (const c of columns) {
          const f = c.field!; const text = bare(r[c.at] ?? ''); if (text === '') continue; const put = (v: unknown) => { if (f.custom) custom[f.key] = v; else values[f.key] = v; };
          if (f.type === 'user') { const name = bare(r[c.label ?? -1] ?? '').trim(); const id = w.staff.get(name); if (id) put(id); else missing.push(f.key); }
          else if (f.type === 'lookup') { const id = ids.get(text) ?? (await w.known(f.ref!, text)); if (id) put(id); else wait.push({ column: f.key, custom: Boolean(f.custom), value: text, json: false }); }
          else if (f.type === 'picklist') { const v = lists.get(f.picklist!)?.get(text); if (v === undefined) throw new Error(`${f.label}: “${text}” is not in the list of this agency.`); put(v); }
          else if (f.type === 'multipicklist') { const list = text.split('; ').map((x) => lists.get(f.picklist!)?.get(x) ?? null); if (list.includes(null)) throw new Error(`${f.label}: “${text}” holds a value that is not in the list of this agency.`); put(list); }
          else if (f.type === 'boolean') put(text === 'true'); else if (f.type === 'tags') put(JSON.parse(text)); else if (f.type === 'json') { put(f.custom ? JSON.parse(text) : f.sealed ? JSON.parse(asJson(text)) : asJson(text)); if (text.match(UUID)) wait.push({ column: f.key, custom: Boolean(f.custom), value: text, json: true, sealed: Boolean(f.sealed) }); } else put(text);
        }
        await atOnce(async () => {
        // Setup that a new agency already has (a program, a payer, a template) is used, not made twice.
        const twin = def.phi || def.fields.some((f) => f.type === 'lookup' && f.required) ? null : (await query<{ id: string }>(`select t.id from ${table} t where t.agency_id = $1 and t.deleted_at is null and ${nameExpr(def)} = (select ${nameExpr(def)} from jsonb_populate_record(null::${table}, $2::jsonb) t) limit 1`, [agency, JSON.stringify(values)]))[0]; if (twin && !(await hasOwn(agency, t.kind, twin.id))) { ids.set(ext, twin.id); await w.remember(t.kind, t.file, i + 1, ext, twin.id, []); batch.push({ ...base, state: 'unchanged', record_id: twin.id, detail: 'Already in this agency.' }); return; }
        let file: { data: Buffer; text: string | null } | null = null; if (t.kind === 'document' && values.sha256) { file = await w.document(String(values.number ?? ''), String(values.name ?? '')); if (!file) throw new Error('The file of this document is not in the export.'); if ((await import('../documents/storage.js')).sha256Of(file.data) !== values.sha256) throw new Error('This document’s file has changed since it was saved.'); }
        const createdBy = w.staff.get(bare(r[t.headers.indexOf('Created by')] ?? '').trim()) ?? ctx.user.id; const created = r[t.headers.indexOf('Created')] || now().toISOString(); const changed = r[t.headers.indexOf('Last changed')] || created; const kept = storedValues(agency, def.fields, values); const keys = Object.keys(kept);
        const [row] = await query<{ id: string }>(`insert into ${table} (agency_id, custom, created_at, created_by, updated_at, updated_by${keys.map((k) => `, "${k}"`).join('')}) values ($1,$2,$3,$4,$5,$4${keys.map((_, k) => `, $${k + 6}`).join('')}) returning id`, [agency, JSON.stringify(custom), created, createdBy, changed, ...keys.map((k) => kept[k])]); const id = row!.id; ids.set(ext, id);
        if (file) { await w.keep(file.data, String(values.mime ?? 'application/octet-stream')); const [v] = await query<{ id: string }>(`insert into doc_version (agency_id, document_id, version, sha256, size, mime, name, note, created_by, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) returning id`, [agency, id, values.version ?? 1, values.sha256, file.data.length, values.mime ?? 'application/octet-stream', values.name, 'Loaded from a full export', createdBy, created]); await query(`update o_document set current_version_id = $2 where id = $1`, [id, v!.id]); const { indexDocument } = await import('../documents/files.js'); await indexDocument(agency, id, file.text === null ? null : { text: file.text, with: 'known' }); }
        for (const x of wait) late.push({ table, id, ...x }); const n = /^[A-Z]+-(\d+)$/.exec(String(values.number ?? ''))?.[1]; if (n) highest.set(t.kind, Math.max(highest.get(t.kind) ?? 0, Number(n)));
        await audit({ agencyId: agency, userId: ctx.user.id, userName: ctx.user.name, action: 'create', object: t.kind, recordId: id, summary: null, reason: w.reason }); await w.remember(t.kind, t.file, i + 1, ext, id, missing); batch.push({ ...base, state: 'created', record_id: id, detail: missing.length ? `Staff not matched: ${missing.join(', ')}` : unknown.length && i === 0 ? `Columns this agency does not have: ${unknown.join(', ')}` : null });
        });
      } catch (e) { const known = !(e as { code?: string }).code; ids.delete(ext); if (!known) console.error('Own export row failed', t.kind, e); batch.push({ ...base, state: 'failed', reason: 'refused', detail: known ? (e as Error).message.slice(0, 500) : 'This row could not be saved.' }); }
      if (batch.length >= 40) { if (!(await w.done(batch))) return false; batch = []; }
    }
    if (!(await w.done(batch))) return false;
  }
  // Records that point at each other, or at a later file, are joined once all of them are here.
  const left: string[] = []; for (const x of late) {
    const value = x.json ? x.value.replace(UUID, (u) => ids.get(u) ?? u) : ids.get(x.value); if (value === undefined) { left.push(`${x.table.slice(2)}.${x.column}`); continue; }
    if (x.custom) await query(`update ${x.table} set custom = jsonb_set(custom, array[$2], $3::jsonb) where id = $1`, [x.id, x.column, x.json ? value : JSON.stringify(value)]); else await query(`update ${x.table} set "${x.column}" = $2 where id = $1`, [x.id, x.sealed ? sealedJson(agency, JSON.parse(value)) : value]);
  }
  for (const [kind, n] of highest) await query(`insert into counter (agency_id, key, value) values ($1,$2,$3) on conflict (agency_id, key) do update set value = greatest(counter.value, excluded.value)`, [agency, kind, n]);
  for (const t of tables.filter((x) => x.kind === 'activity')) {
    const at = (h: string) => t.headers.indexOf(h); const out: OwnResult[] = []; for (const [i, r] of t.rows.entries()) { const target = ids.get(r[at('Record ID')]!); const base = { file_id: t.file.id, n: i + 1, object: 'activity', external_id: r[0]!, member_key: null, reason: null, record_id: null, before: null }; if (!target) { out.push({ ...base, state: 'failed', reason: 'refused', detail: 'The record this entry belongs to wasn’t found.' }); continue; }
      const [has] = await query(`select 1 from activity where agency_id = $1 and object = $2 and record_id = $3 and occurred_at = $4 and coalesce(body, '') = $5 and type = $6 limit 1`, [agency, r[at('Record type')], target, r[at('Date')], bare(r[at('Text')] ?? ''), r[at('Type')]]); if (has) { out.push({ ...base, state: 'unchanged', detail: null }); continue; }
      await query(`insert into activity (agency_id, object, record_id, type, subject, body, occurred_at, user_id, created_at, updated_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$7,$7)`, [agency, r[at('Record type')], target, r[at('Type')], bare(r[at('Subject')] ?? '') || null, bare(r[at('Text')] ?? '') || null, r[at('Date')], w.staff.get(bare(r[at('Staff')] ?? '').trim()) ?? null]); out.push({ ...base, state: 'created', detail: null }); }
    if (!(await w.done(out))) return false;
  }
  const people = new Map<string, string>(); const load: MessageLoad = { agencyId: agency, dry: w.dry, id: (old) => ids.get(old) ?? null, staff: (n) => w.staff.get(n.trim()) ?? null, file: async (id, name) => (await w.document(id, name, true))?.data ?? null, clean: bare };
  for (const kind of ['msg_people', 'msg_messages', 'msg_links']) for (const t of tables.filter((x) => x.kind === kind)) { let out: OwnResult[] = []; for (const [i, row] of t.rows.entries()) { const r = Object.fromEntries(t.headers.map((h, k) => [h, row[k] ?? ''])); const base = { file_id: t.file.id, n: i + 1, object: kind, external_id: row[0]!, member_key: null, record_id: null, before: null }; let done: { state: OwnResult['state']; detail: string | null }; try { done = await atOnce(() => (kind === 'msg_people' ? loadParticipant(load, r, people) : kind === 'msg_messages' ? loadMessage(load, r, people) : loadLink(load, r))); } catch (e) { console.error('A message row failed', e); done = { state: 'failed', detail: 'This row could not be saved.' }; } out.push({ ...base, ...done, reason: done.state === 'failed' ? 'refused' : null }); if (out.length >= 40) { if (!(await w.done(out))) return false; out = []; } } if (!(await w.done(out))) return false; }
  if (!(await loadParts(false))) return false;
  for (const t of tables.filter((x) => x.kind === 'settings')) { const out: OwnResult[] = []; for (const [i, r] of t.rows.entries()) { const value = bare(r[1] ?? '').replace(UUID, (u) => ids.get(u) ?? u); let done: Awaited<ReturnType<typeof loadSetting>>; try { done = await atOnce(() => loadSetting(agency, r[0]!, value)); } catch { done = { state: 'failed', detail: 'This setting could not be read.' }; } out.push({ file_id: t.file.id, n: i + 1, object: 'settings', external_id: r[0]!, member_key: null, record_id: null, before: null, ...done, reason: done.state === 'failed' ? 'refused' : null }); } if (!(await w.done(out))) return false; }
  if (left.length) await query(`insert into mig_log (agency_id, project_id, at, user_name, action, detail) select $1, null, $2, 'SupportSync', 'links_left_out', $3`, [agency, now(), `${count(left.length, 'link')} to records that are not in the export: ${[...new Set(left)].slice(0, 20).join(', ')}`]); return true;
}
/** True when this record itself came out of the export, so that two of one name stay two. */
const hasOwn = async (agency: string, object: string, id: string) => (await query(`select 1 from mig_record where agency_id = $1 and object = $2 and record_id = $3 limit 1`, [agency, object, id])).length > 0;
