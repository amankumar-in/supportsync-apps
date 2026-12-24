// The agency's whole record as files: every record type as a spreadsheet, the documents, and health records as FHIR. Asked for
// by one person, approved by another, made in the background, and gone after seven days. The bulk FHIR export that a
// connected system asks for uses the same line. Precedent: Salesforce Data Export; HL7 FHIR Bulk Data Access; 45 CFR 170.315(b)(10).
import { z } from 'zod';
import { query } from '../../db/client.js';
import { closedTags, inAgency, openTags } from '../../db/scope.js';
import { TAG_CHILDREN, TAG_RECORDS } from '../../db/tags.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { conflict, forbidden, notFound } from '../../lib/errors.js';
import { cellWords, changeLines } from '../../platform/readable.js';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { registerDdl, tableOf } from '../../platform/ddl.js';
import { approvedTags, mayOpenTags, openFrom, TAG_KEYS, type Place, type SensitiveTag } from '../../platform/sensitive.js';
import { agencyObjects, agencyPicklists, listRecords, type ListOptions } from '../../platform/engine.js';
import { apartRows, REVEAL, withoutAddresses } from '../../platform/confidential-address.js';
import { createTask, closeTask, notify } from '../clinical/common.js';
import { officerFor } from '../compliance/settings.js';
import { dropBuffer, keepBuffer, readBlob, sealBlobs } from '../documents/storage.js';
import { buildZip, uniqueNames } from '../documents/zip.js';
import { collect, labeller, senderOf } from '../health-exchange/collect.js';
import { resourcesOf, type Resource } from '../health-exchange/fhir.js';
import { exportParts, plainSettings, SETTINGS_HEAD } from './setup-tables.js';
import { exportMessages } from '../messaging/transfer.js';
import { systemCtx } from '../workflow/store.js';

registerDdl(
  `create table if not exists data_export (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, kind text not null, state text not null, parts text[] not null default '{}', group_id uuid, reason text, app_id uuid, options jsonb not null default '{}', requested_by text, requested_name text, requested_at timestamptz not null, decided_by text, decided_name text, decided_at timestamptz, decline_reason text, progress text, files jsonb not null default '[]', problem text, started_at timestamptz, finished_at timestamptz, expires_at timestamptz)`,
  `create index if not exists data_export_state on data_export (state, requested_at)`,
);
export const PARTS = { records: 'Records (CSV)', documents: 'Documents', health: 'Health records (FHIR)', audit: 'Audit log (CSV)' } as const; export type Part = keyof typeof PARTS;
export interface ExportFile { name: string; type: string; count: number; sha256: string; size: number; mime: string; /** Sensitive tags of what it holds. Only a person approved for all of them sees and gets it. */ tags?: string[]; /** Only who holds this permission sees and gets it. */ needs?: string }
export interface ExportRow { id: string; agency_id: string; kind: 'agency' | 'bulk'; state: 'waiting' | 'queued' | 'running' | 'ready' | 'failed' | 'declined' | 'cancelled' | 'expired'; parts: Part[]; group_id: string | null; reason: string | null; app_id: string | null; options: Record<string, unknown>; requested_by: string | null; requested_name: string | null; requested_at: Date; decided_by: string | null; progress: string | null; files: ExportFile[]; problem: string | null; started_at: Date | null; finished_at: Date | null; expires_at: Date | null }
export const KEEP_DAYS = 7; const PART_BYTES = 200 * 1024 * 1024; const PAGE = 1000;

const SECRET = /(hash|secret|token)/; // Never leaves the server, even in a full export.
export const csvCell = (v: unknown): string => { if (v === null || v === undefined) return ''; const raw = v instanceof Date ? v.toISOString() : typeof v === 'object' ? JSON.stringify(v) : String(v); const s = /^[=+\-@\t\r]/.test(raw) && !/^[-+]?\d+(\.\d+)?$/.test(raw) ? `'${raw}` : raw; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const csv = (head: string[], rows: unknown[][]) => Buffer.from(`\uFEFF${[head, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`, 'utf8');
/** What the agency has here and this export does not hold. It stands in the file, so that nobody takes it for everything. */
export const NOT_IN_EXPORT: Array<[string, string]> = [['Automatic reminders and notices', 'Texts and emails the product sent that belong to no conversation'], ['Conversations with the assistant', 'They belong to the person who had them'], ['Staff passwords, sign-in codes and connection secrets', 'Never exported'], ['Sign-in history', 'The audit log has every sign-in'], ['Records with a sensitive tag', 'They come in a file of their own, for people approved to open them'], ['Confidential addresses', 'They come in confidential-addresses.zip, for people who may see them. The records say “Confidential”']];
const audience = (row: ExportRow): ListOptions['filters'] => (row.group_id ? [{ field: 'member_group', op: 'in', value: [row.group_id] }] : []);

type Step = (words: string) => Promise<void>;
async function recordsZip(ctx: Ctx, row: ExportRow, step: Step): Promise<ExportFile> {
  const lists = new Map((await agencyPicklists(ctx.agency.id)).map((l) => [l.key, new Map(l.options.map((o) => [o.value, o.label]))])); const entries: Array<{ name: string; data: Buffer }> = []; const index: unknown[][] = []; let total = 0;
  for (const o of await agencyObjects(ctx.agency.id)) {
    const about = o.key === 'member' || o.fieldMap.get('member_id')?.ref === 'member'; if (row.group_id && !about) continue;
    const fields = o.fields.filter((f) => !SECRET.test(f.key)); const rows: unknown[][] = []; await step(o.plural);
    for (let page = 1; ; page++) {
      const { records } = await listRecords(ctx, o.key, { system: true, filters: audience(row), sort: [{ field: 'created_at', dir: 'asc' }], page, pageSize: PAGE });
      const apart = await apartRows(ctx.agency.id, o, records);
      for (const r of records) rows.push(['id', ...fields.map((f) => f.key), 'created_at', 'created_by', 'updated_at'].flatMap((k) => { const f = o.fieldMap.get(k); const v = (r as Record<string, unknown>)[k]; const label = (r._labels as Record<string, string> | undefined)?.[k];
        if (f?.apart && apart.has(r)) return [v === null || v === undefined || v === '' ? '' : 'Confidential'];
        if (f?.type === 'lookup' || f?.type === 'user' || k === 'created_by') return [v, label ?? '']; if (f?.type === 'picklist') return [v === null || v === undefined ? '' : lists.get(f.picklist!)?.get(String(v)) ?? v]; if (f?.type === 'multipicklist') return [((v as string[] | null) ?? []).map((x) => lists.get(f.picklist!)?.get(x) ?? x).join('; ')]; return [v]; }));
      if (records.length < PAGE) break;
    }
    if (!rows.length) continue; const head = ['Record ID', ...fields.flatMap((f) => (f.type === 'lookup' || f.type === 'user' ? [`${f.label} ID`, f.label] : [f.label])), 'Created', 'Created by ID', 'Created by', 'Last changed'];
    entries.push({ name: `${o.key}.csv`, data: csv(head, rows) }); index.push([`${o.key}.csv`, o.plural, rows.length]); total += rows.length;
  }
  const notes = await query<Record<string, unknown>>(`select a.id, a.object, a.record_id, a.type, a.subject, a.body, a.occurred_at, u.name from activity a left join "user" u on u.id = a.user_id where a.agency_id = $1 and a.deleted_at is null and ($2::uuid[] is null or (a.object = 'member' and a.record_id = any($2))) order by a.occurred_at`, [ctx.agency.id, row.group_id ? await memberIds(ctx, row) : null]);
  if (notes.length) { entries.push({ name: 'activity.csv', data: csv(['Entry ID', 'Record type', 'Record ID', 'Type', 'Subject', 'Text', 'Date', 'Staff'], notes.map((n) => [n.id, n.object, n.record_id, n.type, n.subject, n.body, n.occurred_at, n.name])) }); index.push(['activity.csv', 'Activity on records', notes.length]); total += notes.length; }
  const talk = await exportMessages(ctx.agency.id, row.group_id ? await memberIds(ctx, row) : null); for (const t of talk.tables) if (t.rows.length) { entries.push({ name: t.name, data: csv([...t.head], t.rows) }); index.push([t.name, t.title, t.rows.length]); total += t.rows.length; }
  if (!row.group_id) { for (const t of await exportParts(ctx.agency.id)) { entries.push({ name: t.name, data: csv(t.head, t.rows) }); index.push([t.name, t.title, t.rows.length]); total += t.rows.length; } const set = Object.entries(plainSettings(ctx.agency.settings as Record<string, unknown>)); if (set.length) { entries.push({ name: 'settings.csv', data: csv([...SETTINGS_HEAD], set.map(([k, v]) => [k, JSON.stringify(v)])) }); index.push(['settings.csv', 'Settings of the agency', set.length]); total += set.length; } }
  const left: string[][] = [...NOT_IN_EXPORT, ...(Object.keys(PARTS) as Part[]).filter((p) => !row.parts.includes(p)).map((p) => [PARTS[p], 'Not chosen for this export']), ...(row.group_id ? [['Members outside the chosen group', 'And records that belong to no member'], ['Roles, settings, workflows, reports and staff chat', 'They are in an export of the whole agency']] : [])]; entries.unshift({ name: 'not included.csv', data: csv(['Not included', 'About'], left) });
  entries.unshift({ name: 'index.csv', data: csv(['File', 'What it holds', 'Rows'], index) }); return keep(ctx, 'records.zip', 'Records', total, buildZip(entries, now()), 'application/zip');
}
/** Everything with a sensitive tag, apart from the rest: the stored values of each table, what belongs to the records, and their files. */
async function restrictedZip(ctx: Ctx, row: ExportRow, step: Step): Promise<ExportFile | null> {
  await step('Records with a sensitive tag'); const members = row.group_id ? await memberIds(ctx, row) : null; const tags = new Set<string>(); const entries: Array<{ name: string; data: Buffer }> = []; let total = 0;
  const add = (name: string, rows: Array<Record<string, unknown>>) => { if (!rows.length) return; const head = Object.keys(rows[0]!).filter((k) => !SECRET.test(k) && !k.startsWith('sealed') && !['agency_id', 'tsv', 'search_text', 'member_of_tags', 'record_of_tags'].includes(k)); rows.forEach((r) => ((r.sensitive_tags as string[]) ?? []).forEach((t) => tags.add(t))); entries.push({ name: `${name}.csv`, data: csv(head, rows.map((r) => head.map((k) => r[k]))) }); total += rows.length; };
  const files: Array<{ number: string; name: string; sha256: string }> = [];
  if (row.parts.includes('records') || row.parts.includes('documents')) for (const o of await agencyObjects(ctx.agency.id)) if (o.fieldMap.has('sensitive_tags')) {
    const rows = await query<Record<string, unknown>>(`select * from ${tableOf(o.base)} where agency_id = $1 and sensitive_tags is not null and deleted_at is null and ($2::uuid[] is null or member_id = any($2)) order by created_at`, [ctx.agency.id, members]);
    if (o.key === 'document' && row.parts.includes('documents')) files.push(...rows.filter((r) => r.sha256).map((r) => ({ number: String(r.number), name: String(r.name), sha256: String(r.sha256) }))); if (row.parts.includes('records') || o.key === 'document') add(o.key, rows);
  }
  if (row.parts.includes('records')) for (const table of [...Object.keys(TAG_CHILDREN), ...Object.keys(TAG_RECORDS)]) if (table !== 'audit_log') add(table, await query<Record<string, unknown>>(`select * from ${table} where agency_id = $1 and sensitive_tags is not null and ($2::uuid[] is null or member_of_tags = any($2))`, [ctx.agency.id, members]));
  if (row.parts.includes('audit')) add('audit_log', await query<Record<string, unknown>>(`select * from audit_log where agency_id = $1 and sealed_changes is not null order by at`, [ctx.agency.id]));
  for (const f of files) entries.push({ name: `documents/${`${f.number} ${f.name}`.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').slice(0, 160)}`, data: await readBlob(ctx.agency.id, f.sha256) });
  if (!entries.length) return null; const names = uniqueNames(entries.map((e) => e.name)); return { ...(await keep(ctx, 'restricted-records.zip', 'Records with a sensitive tag', total, buildZip(entries.map((e, i) => ({ ...e, name: names[i]! })), now()), 'application/zip')), tags: [...tags] };
}
/** The addresses that the records only name as confidential, in a file for the few who may see them (COMP-209). */
async function addressZip(ctx: Ctx, row: ExportRow, step: Step): Promise<ExportFile | null> {
  if (!row.parts.includes('records')) return null; await step('Confidential addresses'); const entries: Array<{ name: string; data: Buffer }> = []; let total = 0;
  for (const o of await agencyObjects(ctx.agency.id)) {
    const fields = o.fields.filter((f) => f.apart); if (!fields.length) continue; const rows: unknown[][] = [];
    for (let page = 1; ; page++) {
      const { records } = await listRecords(ctx, o.key, { system: true, filters: audience(row), sort: [{ field: 'created_at', dir: 'asc' }], page, pageSize: PAGE });
      for (const r of await apartRows(ctx.agency.id, o, records)) rows.push([r.id, r.number ?? r._name, ...fields.map((f) => r[f.key])]);
      if (records.length < PAGE) break;
    }
    if (rows.length) { entries.push({ name: `${o.key}.csv`, data: csv(['Record ID', 'Record', ...fields.map((f) => f.label)], rows) }); total += rows.length; }
  }
  return entries.length ? { ...(await keep(ctx, 'confidential-addresses.zip', 'Confidential addresses', total, buildZip(entries, now()), 'application/zip')), needs: REVEAL } : null;
}
const keep = async (ctx: Ctx, name: string, type: string, count: number, data: Buffer, mime: string): Promise<ExportFile> => ({ name, type, count, mime, ...(await keepBuffer(ctx.agency.id, data, mime)) });
async function memberIds(ctx: Ctx, row: ExportRow): Promise<string[]> { const out: string[] = []; for (let page = 1; ; page++) { const { records } = await listRecords(ctx, 'member', { system: true, filters: audience(row), sort: [{ field: 'created_at', dir: 'asc' }], page, pageSize: PAGE }); out.push(...records.map((r) => r.id)); if (records.length < PAGE) return out; } }

async function documentZips(ctx: Ctx, row: ExportRow, step: Step): Promise<ExportFile[]> {
  const members = row.group_id ? await memberIds(ctx, row) : null; const docs = await query<{ id: string; number: string; name: string; sha256: string; size: string; member: string | null }>(`select d.id, d.number, d.name, d.sha256, d.size, case when m.id is null then null else concat(m.number, ' ', m.last_name, ' ', m.first_name) end as member from o_document d left join o_member m on m.id = d.member_id where d.agency_id = $1 and d.deleted_at is null and d.sha256 is not null and ($2::uuid[] is null or d.member_id = any($2)) order by d.created_at`, [ctx.agency.id, members]);
  const out: ExportFile[] = []; let batch: Array<{ name: string; data: Buffer }> = []; let bytes = 0; const missing: unknown[][] = [];
  const close = async () => { if (!batch.length) return; const names = uniqueNames(batch.map((b) => b.name)); out.push(await keep(ctx, `documents-${out.length + 1}.zip`, 'Documents', batch.length, buildZip(batch.map((b, i) => ({ ...b, name: names[i]! })), now()), 'application/zip')); batch = []; bytes = 0; };
  for (const [i, d] of docs.entries()) {
    if (i % 100 === 0) await step(`Documents, ${i} of ${docs.length}`); const safe = (v: string) => v.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').slice(0, 120);
    try { const data = await readBlob(ctx.agency.id, d.sha256); if (bytes + data.length > PART_BYTES) await close(); batch.push({ name: `${d.member ? safe(d.member) : 'Agency'}/${safe(`${d.number} ${d.name}`)}`, data }); bytes += data.length; } catch (e) { missing.push([d.number, d.name, (e as Error).message]); }
  }
  const chat = members ? [] : await query<{ id: string; name: string; storage_key: string }>(`select id, name, storage_key from attachment where agency_id = $1 and object = 'chat_channel' and deleted_at is null and storage_key like 'messaging%'`, [ctx.agency.id]); const { readFile } = await import('node:fs/promises'); const { resolve } = await import('node:path'); const { env } = await import('../../env.js');
  for (const f of [...(await exportMessages(ctx.agency.id, members)).files, ...chat.map((a) => ({ name: `${a.id} ${a.name}`, read: () => readFile(resolve(env.UPLOAD_DIR, a.storage_key)) }))]) try { const data = await f.read(); if (bytes + data.length > PART_BYTES) await close(); batch.push({ name: `Messages/${f.name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').slice(0, 160)}`, data }); bytes += data.length; } catch (e) { missing.push(['Message attachment', f.name, (e as Error).message]); }
  if (missing.length) batch.push({ name: 'files not included.csv', data: csv(['Document', 'Name', 'Why'], missing) }); await close(); return out;
}

/** One file for each kind of resource, one resource on a line, as FHIR bulk data asks. */
export async function healthFiles(ctx: Ctx, members: string[], step: Step, only: string[] | null, read?: (memberId: string) => Promise<Resource[]>): Promise<ExportFile[]> {
  const labels = await labeller(ctx.agency.id); const lines = new Map<string, string[]>(); const seen = new Set<string>();
  const own = async (memberId: string) => resourcesOf(await collect(ctx, memberId, {}), { base: '', memberId, sender: senderOf(ctx), labels, at: now() });
  for (const [i, id] of members.entries()) { if (i % 25 === 0) await step(`Health records, ${i} of ${members.length}`); for (const r of await (read ?? own)(id)) { const key = `${r.resourceType}/${r.id}`; if (seen.has(key) || (only && !only.includes(r.resourceType))) continue; seen.add(key); lines.set(r.resourceType, [...(lines.get(r.resourceType) ?? []), JSON.stringify(r)]); } }
  const out: ExportFile[] = []; for (const [type, list] of lines) out.push(await keep(ctx, `${type}.ndjson`, type, list.length, Buffer.from(`${list.join('\n')}\n`, 'utf8'), 'application/fhir+ndjson')); return out;
}
async function auditCsv(ctx: Ctx, step: Step): Promise<ExportFile> {
  await step('Audit log'); const types = new Map((await agencyObjects(ctx.agency.id)).map((o) => [o.key, o]));
  const rows = await withoutAddresses(ctx.agency.id, types, await query<Record<string, unknown> & { changes: Record<string, unknown> | null }>(`select at, user_name, action, object, record_id, record_label, summary, reason, changes, ip from audit_log where agency_id = $1 order by at`, [ctx.agency.id]), (r) => ({ object: r.object as string | null, id: r.record_id as string | null }));
  // The changes in words, and beside them exactly what was stored: an auditor needs the record's own ID and values.
  const said: string[] = []; for (let i = 0; i < rows.length; i += 1000) said.push(...(await changeLines(ctx, rows.slice(i, i + 1000).map((r) => ({ object: r.object as string | null, changes: r.changes as Record<string, unknown> | null })))).map(cellWords));
  return keep(ctx, 'audit-log.zip', 'Audit log', rows.length, buildZip([{ name: 'audit-log.csv', data: csv(['Date', 'User', 'Action', 'Record type', 'Record ID', 'Record', 'Summary', 'Reason', 'Changes', 'Stored values', 'IP address'], rows.map((r, i) => [r.at, r.user_name, r.action, r.object, r.record_id, r.record_label, r.summary, r.reason, said[i], r.changes, r.ip])) }], now()), 'application/zip');
}

// ---------- The line ----------
type BulkReader = (ctx: Ctx, row: ExportRow) => Promise<{ members: string[]; only: string[] | null; read: (id: string) => Promise<Resource[]> }>;
let bulkReader: BulkReader | null = null; export const setBulkReader = (r: BulkReader) => { bulkReader = r; };
export async function runExport(id: string): Promise<void> {
  const [row] = await query<ExportRow>(`update data_export set state = 'running', started_at = $2, progress = null, problem = null where id = $1 and state = 'queued' returning *`, [id, now()]); if (!row) return; const ctx = await systemCtx(row.agency_id);
  const step: Step = async (words) => { const [on] = await query<{ state: string }>(`update data_export set progress = $2, started_at = $3 where id = $1 and state = 'running' returning state`, [id, words, now()]); if (!on) throw new Error('cancelled'); }; const files: ExportFile[] = [];
  try {
    // Tagged records stand in none of these files. A connected system never gets them; the agency gets them in a file of their own.
    await closedTags(async () => {
    if (row.kind === 'bulk') { const b = await bulkReader!(ctx, row); files.push(...await healthFiles(ctx, b.members, step, b.only, b.read)); }
    else { if (row.parts.includes('records')) files.push(await recordsZip(ctx, row, step)); if (row.parts.includes('documents')) files.push(...await documentZips(ctx, row, step)); if (row.parts.includes('health')) { const made = await healthFiles(ctx, await memberIds(ctx, row), step, null); if (made.length) { const zip = buildZip(await Promise.all(made.map(async (f) => ({ name: f.name, data: await readBlob(ctx.agency.id, f.sha256) }))), now()); files.push(await keep(ctx, 'health-records-fhir.zip', 'Health records', made.reduce((n, f) => n + f.count, 0), zip, 'application/zip')); for (const f of made) await dropBuffer(ctx.agency.id, f.sha256); } } if (row.parts.includes('audit')) files.push(await auditCsv(ctx, step)); }
    });
    const apart = row.kind === 'agency' ? await openTags('export', () => restrictedZip(ctx, row, step)) : null; const homes = row.kind === 'agency' ? await closedTags(() => addressZip(ctx, row, step)) : null; if (homes) { files.push(homes); await sealBlobs(ctx.agency.id, [homes.sha256]); } if (apart) { files.push(apart); await sealBlobs(ctx.agency.id, [apart.sha256]); }
    const done = await query(`update data_export set state = 'ready', files = $2, progress = null, finished_at = $3, expires_at = $4 where id = $1 and state = 'running' returning 1`, [id, JSON.stringify(files), now(), new Date(now().getTime() + KEEP_DAYS * 86_400_000)]); if (!done.length) throw new Error('cancelled');
    if (row.requested_by) await notify(ctx, row.requested_by, 'Your data export is ready', `Download it within ${KEEP_DAYS} days.`, '/admin/data-export');
  } catch (e) { for (const f of files) await dropBuffer(row.agency_id, f.sha256); if ((e as Error).message !== 'cancelled') { await query(`update data_export set state = 'failed', problem = $2, finished_at = $3 where id = $1`, [id, 'The export stopped before it was finished. Start it again.', now()]); console.error('Data export failed', id, (e as Error).message); if (row.requested_by) await notify(ctx, row.requested_by, 'Your data export stopped', 'Start it again.', '/admin/data-export'); } }
}
/** Next in line, exports cut off by a restart, and files past their last day. */
export async function exportUpkeep(): Promise<void> {
  await query(`update data_export set state = 'queued' where state = 'running' and started_at < $1`, [new Date(now().getTime() - 30 * 60_000)]);
  for (const r of await query<ExportRow>(`update data_export set state = 'expired' where state = 'ready' and expires_at < $1 returning *`, [now()])) await inAgency(r.agency_id, () => dropFiles(r));
  const [next] = await query<{ id: string; agency_id: string }>(`select id, agency_id from data_export where state = 'queued' and not exists (select 1 from data_export where state = 'running') order by requested_at limit 1`); if (next) await inAgency(next.agency_id, () => runExport(next.id));
}
const dropFiles = async (r: ExportRow) => { for (const f of r.files) await dropBuffer(r.agency_id, f.sha256); await query(`update data_export set files = '[]' where id = $1`, [r.id]); };
let timer: NodeJS.Timeout | null = null; let busy = false;
export function startExportJobs(log: { error: (o: object, m: string) => void }): void { if (timer) return; timer = setInterval(() => { if (busy) return; busy = true; exportUpkeep().catch((e: Error) => log.error({ error: e.message }, 'Data export job failed')).finally(() => { busy = false; }); }, 20_000); timer.unref(); }

// ---------- Actions ----------
const may = ['setup.agency', 'data.export']; const reviewer = (ctx: Ctx) => ctx.can('compliance.manage') || (ctx.can('setup.agency') && ctx.can('data.export'));
export async function exportOf(ctx: Ctx, id: string): Promise<ExportRow> { const [r] = await query<ExportRow>(`select * from data_export where id = $1 and agency_id = $2`, [id, ctx.agency.id]); if (!r) throw notFound('Data export'); return r; }
const note = (ctx: Ctx, id: string, summary: string, reason?: string, rows?: 'all') => audit({ rows, agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', object: 'data_export', recordId: id, summary, reason, ip: ctx.ip, userAgent: ctx.userAgent });
defineAction({
  name: 'list_data_exports', title: 'List data exports', effect: 'read', permission: [], description: 'Exports of the agency’s whole record, newest first, with who asked, who approved and the files.', input: z.object({}),
  run: async (ctx) => { if (!reviewer(ctx)) throw forbidden(); const mine = await approvedTags(ctx); const rows = await query<Record<string, unknown>>(`select e.id, e.kind, e.state, e.parts, e.reason, e.requested_by, e.requested_name, e.requested_at, e.decided_name, e.decided_at, e.decline_reason, e.progress, e.problem, e.finished_at, e.expires_at, g.name as group_name, a.name as app_name, (select jsonb_agg(jsonb_build_object('name', f ->> 'name', 'count', f -> 'count', 'size', f -> 'size', 'type', f ->> 'type', 'tags', f -> 'tags', 'needs', f -> 'needs')) from jsonb_array_elements(e.files) f) as files from data_export e left join o_member_group g on g.id = e.group_id left join fhir_app a on a.id = e.app_id where e.agency_id = $1 order by e.requested_at desc limit 100`, [ctx.agency.id]); return { can_ask: may.every((p) => ctx.can(p)), parts: Object.entries(PARTS).map(([value, label]) => ({ value, label })), exports: rows.map(({ requested_by: by, files, ...r }) => ({ ...r, files: ((files as Array<Pick<ExportFile, 'name' | 'count' | 'size' | 'type' | 'tags' | 'needs'>> | null) ?? []).filter((f) => (!f.needs || ctx.can(f.needs)) && (!f.tags || f.tags.every((t) => mine.includes(t as SensitiveTag)))).map(({ tags: _, needs: _n, ...f }) => f), mine: by === ctx.user.id, can_decide: r.state === 'waiting' && by !== ctx.user.id })) }; },
});
defineAction({
  name: 'request_data_export', title: 'Ask for a data export', effect: 'change', permission: may, description: 'Asks for the agency’s whole record, or one member group’s, as files. Another person must approve it before anything is made.',
  input: z.object({ parts: z.array(z.enum(Object.keys(PARTS) as [Part, ...Part[]])).min(1, 'Choose what to include.').describe('records: every record type as CSV. documents: the files. health: FHIR. audit: the audit log (whole agency only).'), group_id: z.uuid().nullable().optional().describe('Only the members of this member group.'), reason: z.string().trim().min(5, 'Reason is required.').max(500).describe('Why it is needed.') }),
  run: async (ctx, i) => {
    if ((await query(`select 1 from data_export where agency_id = $1 and kind = 'agency' and state in ('waiting', 'queued', 'running')`, [ctx.agency.id])).length) throw conflict('Another data export is waiting or running.'); if (i.group_id) await listRecords(ctx, 'member', { filters: [{ field: 'member_group', op: 'in', value: [i.group_id] }], pageSize: 1 });
    const [r] = await query<ExportRow>(`insert into data_export (agency_id, kind, state, parts, group_id, reason, requested_by, requested_name, requested_at) values ($1,'agency','waiting',$2,$3,$4,$5,$6,$7) returning *`, [ctx.agency.id, i.group_id ? i.parts.filter((p) => p !== 'audit') : i.parts, i.group_id ?? null, i.reason, ctx.user.id, ctx.user.name, now()]); await note(ctx, r!.id, `Asked for a data export: ${r!.parts.map((p) => PARTS[p]).join(', ')}`, i.reason);
    const system = await systemCtx(ctx.agency.id); const officer = await officerFor(ctx.agency.id, [ctx.user.id]); if (officer) { await createTask(system, { subject: 'Approve or decline a data export', assignee_id: officer, due_date: null, source: 'Data export', source_key: `data_export:${r!.id}:decide`, priority: 'high' }); await notify(system, officer, `${ctx.user.name} asked for a data export`, 'Open it to approve or decline.', '/admin/data-export'); }
    return { export_id: r!.id, state: r!.state };
  },
});
defineAction({
  name: 'decide_data_export', title: 'Approve or decline a data export', effect: 'final', permission: [], description: 'Approves or declines an export another person asked for. Nobody approves their own.', input: z.object({ export_id: z.uuid('Data export is required.').describe('The export.'), approve: z.boolean().describe('true: make it. false: decline.'), reason: z.string().trim().max(500).optional().describe('Why it was declined.') }),
  run: async (ctx, i) => {
    if (!reviewer(ctx)) throw forbidden(); const r = await exportOf(ctx, i.export_id); if (r.state !== 'waiting') throw conflict('This export was already decided.'); if (r.requested_by === ctx.user.id) throw forbidden('Another person must approve an export you asked for.');
    await query(`update data_export set state = $2, decided_by = $3, decided_name = $4, decided_at = $5, decline_reason = $6 where id = $1`, [r.id, i.approve ? 'queued' : 'declined', ctx.user.id, ctx.user.name, now(), i.approve ? null : i.reason ?? null]); await note(ctx, r.id, i.approve ? 'Approved a data export' : 'Declined a data export', i.reason); await closeTask(await systemCtx(ctx.agency.id), `data_export:${r.id}:decide`); await notify(ctx, r.requested_by, i.approve ? 'Your data export was approved' : 'Your data export was declined', i.approve ? 'You are told when it is ready.' : 'Open it to see why.', '/admin/data-export'); return { state: i.approve ? 'queued' : 'declined' };
  },
});
defineAction({
  name: 'cancel_data_export', title: 'Cancel or delete a data export', effect: 'change', permission: [], description: 'Stops an export that is waiting or running, or deletes the files of a finished one now.', input: z.object({ export_id: z.uuid('Data export is required.').describe('The export.') }),
  run: async (ctx, i) => { if (!reviewer(ctx)) throw forbidden(); const r = await exportOf(ctx, i.export_id); if (!['waiting', 'queued', 'running', 'ready'].includes(r.state)) throw conflict('This export has already ended.'); await query(`update data_export set state = $2 where id = $1`, [r.id, r.state === 'ready' ? 'expired' : 'cancelled']); if (r.state === 'ready') await dropFiles(r); await closeTask(await systemCtx(ctx.agency.id), `data_export:${r.id}:decide`); await note(ctx, r.id, r.state === 'ready' ? 'Deleted the files of a data export' : 'Canceled a data export'); return { ok: true }; },
});
/** A file of a finished export: for the person who asked, or the one who approved. */
export async function exportFile(ctx: Ctx, id: string, name: string, place: Place = 'unknown'): Promise<{ file: ExportFile; data: Buffer }> {
  if (!reviewer(ctx)) throw forbidden(); const r = await exportOf(ctx, id); if (![r.requested_by, r.decided_by].includes(ctx.user.id)) throw forbidden('Only the person who asked for this export, or approved it, can download it.'); const file = r.state === 'ready' ? r.files.find((f) => f.name === name) : null; if (!file || (file.needs && !ctx.can(file.needs)) || (file.tags && !(await mayOpenTags(ctx, file.tags)))) throw notFound('File'); if (file.tags && openFrom(TAG_KEYS.filter((t) => file.tags!.includes(t)), place).length < file.tags.length) { await note(ctx, id, `Refused ${name} of a data export: not in California`); throw forbidden('This file can be downloaded only in California.'); } await note(ctx, id, `Downloaded ${name} of a data export`, undefined, 'all'); return { file, data: await readBlob(ctx.agency.id, file.sha256) };
}
