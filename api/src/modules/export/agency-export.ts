// The agency's whole record as files: every record type as a spreadsheet, the documents, and health records as FHIR. Asked for
// by one person, approved by another, made in the background, and gone after seven days. The bulk FHIR export that a
// connected system asks for uses the same line. Precedent: Salesforce Data Export; HL7 FHIR Bulk Data Access; 45 CFR 170.315(b)(10).
import { dayIn } from '../../lib/agency-date.js';
import { wordsOf } from '../../platform/audit-words.js';
import { parseCsv } from '../exchange/table.js';
import { htmlWords } from '../../lib/safe-html.js';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { closedTags, inAgency, openTags } from '../../db/scope.js';
import { TAG_CHILDREN, TAG_RECORDS } from '../../db/tags.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { usDay } from '../../lib/words.js';
import { conflict, fieldError, forbidden, ifMissing, notFound } from '../../lib/errors.js';
import { readableChanges, readableTitles } from '../../platform/change-gate.js';
import { cellWords, changeLines } from '../../platform/readable.js';
import { defineAction } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { registerDdl, tableOf } from '../../platform/ddl.js';
import { approvedTags, mayOpenTags, openFrom, TAG_KEYS, type Place, type SensitiveTag } from '../../platform/sensitive.js';
import { agencyObjects, agencyPicklists, getRecord, listRecords, type ListOptions } from '../../platform/engine.js';
import { apartRows, REVEAL } from '../../platform/confidential-address.js';
import { createTask, closeTask, notify } from '../clinical/common.js';
import { officerFor } from '../compliance/settings.js';
import { dropBuffer, keepBuffer, readBlob, sealBlobs } from '../documents/storage.js';
import { buildZip, uniqueNames } from '../documents/zip.js';
import { collect, labeller, senderOf } from '../health-exchange/collect.js';
import { resourcesOf, type Resource } from '../health-exchange/fhir.js';
import { ACTIVITY_HEAD, AUDIT_HEAD, TEXTS_HEAD, columnsOf, FORMAT_VERSION, formatOf, headOf, INDEX_HEAD, publicFormat, sha } from './export-format.js';
import { lockedZip } from '../documents/locked-zip.js';
import { writeDisclosure } from '../compliance/disclosures.js';
import { readZip } from '../migration/unzip.js';
import { exportParts, plainSettings, SETTINGS_HEAD } from './setup-tables.js';
import { exportMessages } from '../messaging/transfer.js';
import { systemCtx } from '../workflow/store.js';
import { fileBytes } from '../messaging/files.js';
import { every, type Job } from '../../lib/jobs.js';
import { limitsAbout } from '../compliance/limits.js';
import { count } from '../../lib/words.js';

registerDdl(
  `create table if not exists data_export (id uuid primary key default gen_random_uuid(), agency_id uuid not null references agency(id) on delete cascade, kind text not null, state text not null, parts text[] not null default '{}', group_id uuid, reason text, app_id uuid, options jsonb not null default '{}', requested_by text, requested_name text, requested_at timestamptz not null, decided_by text, decided_name text, decided_at timestamptz, decline_reason text, progress text, files jsonb not null default '[]', problem text, started_at timestamptz, finished_at timestamptz, expires_at timestamptz)`,
  `create index if not exists data_export_state on data_export (state, requested_at)`,
);
export const PARTS = { records: 'Records (CSV)', documents: 'Documents', health: 'Health records (FHIR)', audit: 'Audit log (CSV)' } as const; export type Part = keyof typeof PARTS;
export interface ExportFile { name: string; type: string; count: number; sha256: string; size: number; mime: string; /** Sensitive tags of what it holds. Only a person approved for all of them sees and gets it. */ tags?: string[]; /** Only who holds this permission sees and gets it. */ needs?: string; /** The files inside, for the manifest. */ holds?: Array<{ file: string; rows?: number; sha256: string }> }
export interface ExportRow { id: string; agency_id: string; kind: 'agency' | 'bulk' | 'api'; state: 'waiting' | 'queued' | 'running' | 'ready' | 'failed' | 'declined' | 'cancelled' | 'expired'; parts: Part[]; group_id: string | null; reason: string | null; app_id: string | null; options: Record<string, unknown>; requested_by: string | null; requested_name: string | null; requested_at: Date; decided_by: string | null; decided_name: string | null; progress: string | null; files: ExportFile[]; problem: string | null; decline_reason: string | null; started_at: Date | null; finished_at: Date | null; expires_at: Date | null }
export const KEEP_DAYS = 7; const PART_BYTES = 200 * 1024 * 1024; const PAGE = 1000;

const SECRET = /(hash|secret|token)/; // Never leaves the server, even in a full export.
export const csvCell = (v: unknown): string => { if (v === null || v === undefined) return ''; const raw = v instanceof Date ? v.toISOString() : typeof v === 'object' ? JSON.stringify(v) : String(v); const s = /^[=+\-@\t\r]/.test(raw) && !/^[-+]?\d+(\.\d+)?$/.test(raw) ? `'${raw}` : raw; return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
const csv = (head: string[], rows: unknown[][]) => Buffer.from(`\uFEFF${[head, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`, 'utf8');
/** What the agency has here and this export does not hold. It stands in the file, so that nobody takes it for everything. */
export const NOT_IN_EXPORT: Array<[string, string]> = [['Automatic reminders and notices', 'Texts and emails sent by the product outside any conversation'], ['Conversations with the assistant', 'They belong to the person who had them'], ['Staff passwords, sign-in codes and connection secrets', 'Never exported'], ['Sign-in history', 'Sign-ins are in the audit log'], ['Records with a sensitive tag', 'Exported in a separate file for approved people'], ['Confidential addresses', 'They come in confidential-addresses.zip, for people who may see them. The records say “Confidential”']];
/** Whose records: everybody's, a member group's, one member's, or the members with an Episode in a program or at a site in a period. */
export interface Scope { member_id?: string; program_id?: string; site_id?: string; from?: string; to?: string; /** Staff who may download it too. */ recipients?: string[]; /** Whoever gets it outside the agency. */ sent_to?: { name: string; state: string | null; purpose: string; legal_basis: string; basis_detail: string | null }; left_at?: string; disclosed?: number }
const scopeOf = (row: ExportRow) => row.options as Scope;
export const partOnly = (row: ExportRow): boolean => { const s = scopeOf(row); return Boolean(row.group_id || s.member_id || s.program_id || s.site_id || s.from || s.to); };
const chosen = new WeakMap<ExportRow, string[]>();
/** The chosen members, asked once for each export. Null: everybody. */
async function memberIds(ctx: Ctx, row: ExportRow): Promise<string[]> {
  const known = chosen.get(row); if (known) return known; const s = scopeOf(row); let out: string[] = [];
  if (s.member_id) out = [s.member_id];
  // The program was checked when the export was asked for: whoever asked may open what its tag closes.
  else if (s.program_id || s.site_id || s.from || s.to) out = (await openTags('export', () => query<{ id: string }>(`select distinct m.id from o_member m join o_episode e on e.member_id = m.id and e.deleted_at is null where m.agency_id = $1 and m.deleted_at is null and ($2::uuid is null or e.program_id = $2) and ($3::uuid is null or m.site_id = $3) and ($4::date is null or e.closed_on is null or e.closed_on >= $4) and ($5::date is null or coalesce(e.enrolled_on, agency_day($1, e.created_at)) <= $5)`, [ctx.agency.id, s.program_id ?? null, s.site_id ?? null, s.from ?? null, s.to ?? null]))).map((r) => r.id);
  else for (let page = 1; ; page++) { const { records } = await listRecords(ctx, 'member', { system: true, filters: row.group_id ? [{ field: 'member_group', op: 'in', value: [row.group_id] }] : [], sort: [{ field: 'created_at', dir: 'asc' }], page, pageSize: PAGE }); out.push(...records.map((r) => r.id)); if (records.length < PAGE) break; }
  chosen.set(row, out); return out;
}
const audience = async (ctx: Ctx, row: ExportRow, object: string): Promise<ListOptions['filters']> => (partOnly(row) ? [{ field: object === 'member' ? 'id' : 'member_id', op: 'in', value: await memberIds(ctx, row) }] : []);
/** The lists of answers of the agency, for the description of the format. */
const choicesOf = async (agencyId: string) => new Map((await agencyPicklists(agencyId)).map((l) => [l.key, l.options.map((o) => o.label)]));

type Step = (words: string) => Promise<void>;
async function recordsZip(ctx: Ctx, row: ExportRow, step: Step): Promise<ExportFile> {
  const { entries, total } = await recordTables(ctx, row, step); return zipFile(ctx, 'records.zip', 'Records', total, entries);
}
/** Every record of the agency read back from the export's own files, against what the database holds: the record types whose numbers or IDs differ (CONS-266).
 *  Nothing is written and no file is kept. */
export async function reconcileExport(agencyId: string): Promise<string[]> {
  const ctx = await systemCtx(agencyId); const wrong: string[] = [];
  await closedTags(async () => {
    // Only the record types this agency has something of: the others have nothing to lose on the way.
    const objects = await agencyObjects(agencyId); const has: Array<{ key: string }> = [];
    // A few types to a question: one question about all of them took the database a great deal of memory to plan.
    for (let i = 0; i < objects.length; i += 25) has.push(...await query<{ key: string }>(objects.slice(i, i + 25).map((o) => `select '${o.key}' as key where exists (select 1 from ${tableOf(o)} where agency_id = $1 and deleted_at is null)`).join(' union all '), [agencyId]));
    const only = new Set(has.map((h) => h.key)); if (!only.size) return;
    const { entries } = await recordTables(ctx, { parts: ['records'], group_id: null, options: {} } as unknown as ExportRow, async () => {}, only); const files = new Map(entries.map((e) => [e.name, e.data]));
    for (const o of objects.filter((x) => only.has(x.key))) {
      const data = files.get(`${o.key}.csv`); const read = data ? parseCsv(data.toString('utf8').replace(/^\uFEFF/, '')).slice(1).filter((r) => r.length > 1).map((r) => r[0]!) : [];
      const held = await query<{ id: string }>(`select id from ${tableOf(o)} where agency_id = $1 and deleted_at is null`, [agencyId]); const ids = new Set(read);
      if (read.length !== held.length || held.some((h) => !ids.has(h.id))) wrong.push(o.key);
    }
  });
  return wrong;
}
async function recordTables(ctx: Ctx, row: ExportRow, step: Step, types?: Set<string>): Promise<{ entries: Array<{ name: string; data: Buffer }>; total: number }> {
  const lists = new Map((await agencyPicklists(ctx.agency.id)).map((l) => [l.key, new Map(l.options.map((o) => [o.value, o.label]))])); const entries: Array<{ name: string; data: Buffer; rows?: number }> = []; const index: unknown[][] = []; let total = 0; const some = partOnly(row);
  const put = (name: string, title: string, head: readonly string[], rows: unknown[][]) => { const data = csv([...head], rows); entries.push({ name, data, rows: rows.length }); index.push([name, title, rows.length, sha(data)]); total += rows.length; };
  for (const o of (await agencyObjects(ctx.agency.id)).filter((x) => !types || types.has(x.key))) {
    const about = o.key === 'member' || o.fieldMap.get('member_id')?.ref === 'member'; if (some && !about) continue;
    const columns = columnsOf(o); const rows: unknown[][] = []; await step(o.plural);
    for (let page = 1; ; page++) {
      const { records } = await listRecords(ctx, o.key, { system: true, filters: await audience(ctx, row, o.key), sort: [{ field: 'created_at', dir: 'asc' }], page, pageSize: PAGE });
      const apart = await apartRows(ctx.agency.id, o, records);
      for (const r of records) rows.push(columns.map((c) => {
        const f = o.fieldMap.get(c.key); const v = (r as Record<string, unknown>)[c.key]; if (c.as === 'name') return (r._labels as Record<string, string> | undefined)?.[c.key] ?? '';
        if (f?.apart && apart.has(r)) return v === null || v === undefined || v === '' ? '' : 'Confidential';
        if (f?.type === 'picklist') return v === null || v === undefined ? '' : lists.get(f.picklist!)?.get(String(v)) ?? v;
        if (f?.type === 'richtext' && f.custom && typeof v === 'string') return htmlWords(v);
        return f?.type === 'multipicklist' ? ((v as string[] | null) ?? []).map((x) => lists.get(f.picklist!)?.get(x) ?? x).join('; ') : v;
      }));
      if (records.length < PAGE) break;
    }
    if (rows.length) put(`${o.key}.csv`, o.plural, columns.map((c) => c.title), rows);
  }
  if (types) return { entries, total };
  const only = some ? await memberIds(ctx, row) : null;
  const notes = await query<Record<string, unknown>>(`select a.id, a.object, a.record_id, a.type, a.subject, a.body, a.occurred_at, u.name from activity a left join "user" u on u.id = a.user_id where a.agency_id = $1 and a.deleted_at is null and ($2::uuid[] is null or (a.object = 'member' and a.record_id = any($2))) order by a.occurred_at`, [ctx.agency.id, only]);
  if (notes.length) put('activity.csv', 'Activity on records', ACTIVITY_HEAD, notes.map((n) => [n.id, n.object, n.record_id, n.type, n.subject, n.body, n.occurred_at, n.name]));
  for (const t of (await exportMessages(ctx.agency.id, only)).tables) if (t.rows.length) put(t.name, t.title, t.head, t.rows);
  if (!some) { for (const t of await exportParts(ctx.agency.id)) put(t.name, t.title, t.head, t.rows); const set = Object.entries(plainSettings(ctx.agency.settings as Record<string, unknown>)); if (set.length) put('settings.csv', 'Settings of the agency', SETTINGS_HEAD, set.map(([k, v]) => [k, JSON.stringify(v)])); }
  const left: string[][] = [...NOT_IN_EXPORT, ...(Object.keys(PARTS) as Part[]).filter((p) => !row.parts.includes(p)).map((p) => [PARTS[p], 'Not chosen for this export']), ...(scopeOf(row).sent_to ? [['Records with a sensitive tag, for the recipient', 'They leave the agency only with the consent that covers them: use a records request or a health summary']] : []), ...(some ? [['Everybody else’s records', 'And records that belong to no member'], ['Roles, settings, workflows, reports and staff chat', 'They are in an export of the whole agency']] : [])]; entries.unshift({ name: 'not included.csv', data: csv(['Not included', 'About'], left) });
  entries.unshift({ name: 'about this export.txt', data: Buffer.from(await footerOf(ctx, row), 'utf8') }); entries.unshift({ name: 'index.csv', data: csv([...INDEX_HEAD], index) }); return { entries, total };
}
/** Whose export it is, when it was made and for whom: the footer that a file cannot carry on each page. */
async function footerOf(ctx: Ctx, row: ExportRow): Promise<string> {
  const when = new Intl.DateTimeFormat('en-US', { timeZone: ctx.agency.timezone, dateStyle: 'long', timeStyle: 'short' }).format(now()); const to = scopeOf(row).sent_to;
  return [ctx.agency.name, `Exported ${when} for ${row.requested_name ?? 'the agency'}`, to ? `For: ${to.name}` : '', row.reason ? `Reason: ${row.reason}` : '', 'This export holds protected health information. Signed documents in it are unchanged, so their fingerprints still match.', ''].filter(Boolean).join('\r\n');
}
const zipFile = async (ctx: Ctx, name: string, type: string, count: number, entries: Array<{ name: string; data: Buffer; rows?: number }>): Promise<ExportFile> => ({ ...(await keep(ctx, name, type, count, buildZip(entries, now()), 'application/zip')), holds: entries.map((e) => ({ file: e.name, ...(e.rows === undefined ? {} : { rows: e.rows }), sha256: sha(e.data) })) });
/** Everything with a sensitive tag, apart from the rest: the stored values of each table, what belongs to the records, and their files. */
async function restrictedZip(ctx: Ctx, row: ExportRow, step: Step): Promise<ExportFile | null> {
  await step('Records with a sensitive tag'); const members = partOnly(row) ? await memberIds(ctx, row) : null; const tags = new Set<string>(); const entries: Array<{ name: string; data: Buffer }> = []; let total = 0;
  const add = (name: string, rows: Array<Record<string, unknown>>) => { if (!rows.length) return; const head = Object.keys(rows[0]!).filter((k) => !SECRET.test(k) && !k.startsWith('sealed') && !['agency_id', 'tsv', 'search_text', 'member_of_tags', 'record_of_tags'].includes(k)); rows.forEach((r) => ((r.sensitive_tags as string[]) ?? []).forEach((t) => tags.add(t))); entries.push({ name: `${name}.csv`, data: csv(head, rows.map((r) => head.map((k) => r[k]))) }); total += rows.length; };
  const files: Array<{ number: string; name: string; sha256: string }> = [];
  if (row.parts.includes('records') || row.parts.includes('documents')) for (const o of await agencyObjects(ctx.agency.id)) if (o.fieldMap.has('sensitive_tags')) {
    const rows = await query<Record<string, unknown>>(`select * from ${tableOf(o.base)} where agency_id = $1 and sensitive_tags is not null and deleted_at is null and ($2::uuid[] is null or member_id = any($2)) order by created_at`, [ctx.agency.id, members]);
    if (o.key === 'document' && row.parts.includes('documents')) files.push(...rows.filter((r) => r.sha256).map((r) => ({ number: String(r.number), name: String(r.name), sha256: String(r.sha256) }))); if (row.parts.includes('records') || o.key === 'document') add(o.key, rows);
  }
  if (row.parts.includes('records')) for (const table of [...Object.keys(TAG_CHILDREN), ...Object.keys(TAG_RECORDS)]) if (table !== 'audit_log') add(table, await query<Record<string, unknown>>(`select * from ${table} where agency_id = $1 and sensitive_tags is not null and ($2::uuid[] is null or member_of_tags = any($2))`, [ctx.agency.id, members]));
  if (row.parts.includes('audit')) {
    const sealed = await query<Record<string, unknown> & { changes: Record<string, unknown> | null; sealed_changes: Record<string, unknown> | null }>(`select * from audit_log where agency_id = $1 and sealed_changes is not null order by at`, [ctx.agency.id]);
    const lines = await readableChanges(ctx, sealed.map((l) => ({ ...l, changes: l.sealed_changes ?? l.changes })), (l) => { const r = l as Record<string, unknown>; return { object: r.object as string | null, id: r.record_id as string | null }; });
    add('audit_texts', await wordsOf(ctx.agency.id, lines)); add('audit_log', lines);
  }
  for (const f of files) entries.push({ name: `documents/${`${f.number} ${f.name}`.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').slice(0, 160)}`, data: await readBlob(ctx.agency.id, f.sha256) });
  if (!entries.length) return null; const names = uniqueNames(entries.map((e) => e.name)); return { ...(await zipFile(ctx, 'restricted-records.zip', 'Records with a sensitive tag', total, entries.map((e, i) => ({ ...e, name: names[i]! })))), tags: [...tags] };
}
/** The addresses that the records only name as confidential, in a file for the few who may see them (COMP-209). */
async function addressZip(ctx: Ctx, row: ExportRow, step: Step): Promise<ExportFile | null> {
  if (!row.parts.includes('records')) return null; await step('Confidential addresses'); const entries: Array<{ name: string; data: Buffer }> = []; let total = 0;
  for (const o of await agencyObjects(ctx.agency.id)) {
    const fields = o.fields.filter((f) => f.apart); if (!fields.length) continue; const rows: unknown[][] = [];
    for (let page = 1; ; page++) {
      const { records } = await listRecords(ctx, o.key, { system: true, filters: await audience(ctx, row, o.key), sort: [{ field: 'created_at', dir: 'asc' }], page, pageSize: PAGE });
      for (const r of await apartRows(ctx.agency.id, o, records)) rows.push([r.id, r.number ?? r._name, ...fields.map((f) => r[f.key])]);
      if (records.length < PAGE) break;
    }
    if (rows.length) { entries.push({ name: `${o.key}.csv`, data: csv(['Record ID', 'Record', ...fields.map((f) => f.label)], rows) }); total += rows.length; }
  }
  return entries.length ? { ...(await zipFile(ctx, 'confidential-addresses.zip', 'Confidential addresses', total, entries)), needs: REVEAL } : null;
}
const keep = async (ctx: Ctx, name: string, type: string, count: number, data: Buffer, mime: string): Promise<ExportFile> => ({ name, type, count, mime, ...(await keepBuffer(ctx.agency.id, data, mime)) });

async function documentZips(ctx: Ctx, row: ExportRow, step: Step): Promise<ExportFile[]> {
  const members = partOnly(row) ? await memberIds(ctx, row) : null; const docs = await query<{ id: string; number: string; name: string; sha256: string; size: string; member: string | null }>(`select d.id, d.number, d.name, d.sha256, d.size, case when m.id is null then null else concat(m.number, ' ', m.last_name, ' ', m.first_name) end as member from o_document d left join o_member m on m.id = d.member_id where d.agency_id = $1 and d.deleted_at is null and d.sha256 is not null and ($2::uuid[] is null or d.member_id = any($2)) order by d.created_at`, [ctx.agency.id, members]);
  const out: ExportFile[] = []; let batch: Array<{ name: string; data: Buffer }> = []; let bytes = 0; const missing: unknown[][] = [];
  const close = async () => { if (!batch.length) return; const names = uniqueNames(batch.map((b) => b.name)); out.push(await zipFile(ctx, `documents-${out.length + 1}.zip`, 'Documents', batch.length, batch.map((b, i) => ({ ...b, name: names[i]! })))); batch = []; bytes = 0; };
  for (const [i, d] of docs.entries()) {
    if (i % 100 === 0) await step(`Documents, ${i} of ${docs.length}`); const safe = (v: string) => v.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').slice(0, 120);
    try { const data = await readBlob(ctx.agency.id, d.sha256); if (bytes + data.length > PART_BYTES) await close(); batch.push({ name: `${d.member ? safe(d.member) : 'Agency'}/${safe(`${d.number} ${d.name}`)}`, data }); bytes += data.length; } catch (e) { missing.push([d.number, d.name, (e as Error).message]); }
  }
  const chat = members ? [] : await query<{ id: string; name: string; storage_key: string }>(`select id, name, storage_key from attachment where agency_id = $1 and object = 'chat_channel' and deleted_at is null and storage_key like 'messaging%'`, [ctx.agency.id]); const { readFile } = await import('node:fs/promises'); const { resolve } = await import('node:path'); const { env } = await import('../../env.js');
  for (const f of [...(await exportMessages(ctx.agency.id, members)).files, ...chat.map((a) => ({ name: `${a.id} ${a.name}`, read: () => fileBytes(a) }))]) try { const data = await f.read(); if (bytes + data.length > PART_BYTES) await close(); batch.push({ name: `Messages/${f.name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '-').slice(0, 160)}`, data }); bytes += data.length; } catch (e) { missing.push(['Message attachment', f.name, (e as Error).message]); }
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
  await step('Audit log');
  const rows = await readableChanges(ctx, await readableTitles(ctx, await query<Record<string, unknown> & { changes: Record<string, unknown> | null }>(`select at, user_name, action, object, record_id, record_label, summary, reason, changes, ip from audit_log where agency_id = $1 order by at`, [ctx.agency.id])), (r) => ({ object: r.object as string | null, id: r.record_id as string | null }));
  // The changes in words, and beside them exactly what was stored: an auditor needs the record's own ID and values.
  const texts = await wordsOf(ctx.agency.id, rows); const said: string[] = []; for (let i = 0; i < rows.length; i += 1000) said.push(...(await changeLines(ctx, rows.slice(i, i + 1000).map((r) => ({ object: r.object as string | null, record_id: r.record_id as string | null, changes: r.changes as Record<string, unknown> | null })))).map(cellWords));
  return zipFile(ctx, 'audit-log.zip', 'Audit log', rows.length, [{ name: 'audit-log.csv', rows: rows.length, data: csv([...AUDIT_HEAD], rows.map((r, i) => [r.at, r.user_name, r.action, r.object, r.record_id, r.record_label, r.summary, r.reason, said[i], r.changes, r.ip])) },
    // Long texts stand once, under the pointer that the stored values name.
    { name: 'audit-texts.csv', rows: texts.length, data: csv([...TEXTS_HEAD], texts.map((t) => [t.id, t.object, t.record_id, t.text, t.created_at])) }]);
}

// ---------- The line ----------
type BulkReader = (ctx: Ctx, row: ExportRow) => Promise<{ members: string[]; only: string[] | null; read: (id: string) => Promise<Resource[]> }>;
let bulkReader: BulkReader | null = null; export const setBulkReader = (r: BulkReader) => { bulkReader = r; };
/** An extract that a system asked for with its API key (modules/developer/jobs.ts). */
type ApiReader = (ctx: Ctx, row: ExportRow, step: Step, keepFile: (name: string, type: string, count: number, data: Buffer, mime: string) => Promise<ExportFile>) => Promise<ExportFile[]>;
let apiReader: ApiReader | null = null; export const setApiReader = (r: ApiReader) => { apiReader = r; };
export async function runExport(id: string): Promise<void> {
  const [row] = await query<ExportRow>(`update data_export set state = 'running', started_at = $2, progress = null, problem = null where id = $1 and state = 'queued' returning *`, [id, now()]); if (!row) return; const ctx = await systemCtx(row.agency_id);
  const step: Step = async (words) => { const [on] = await query<{ state: string }>(`update data_export set progress = $2, started_at = $3 where id = $1 and state = 'running' returning state`, [id, words, now()]); if (!on) throw new Error('cancelled'); }; const files: ExportFile[] = [];
  try {
    // Tagged records stand in none of these files. A connected system never gets them; the agency gets them in a file of their own.
    await closedTags(async () => {
    if (row.kind === 'api') files.push(...await apiReader!(ctx, row, step, (...f) => keep(ctx, ...f)));
    else if (row.kind === 'bulk') { const b = await bulkReader!(ctx, row); files.push(...await healthFiles(ctx, b.members, step, b.only, b.read)); }
    else { if (row.parts.includes('records')) files.push(await recordsZip(ctx, row, step)); if (row.parts.includes('documents')) files.push(...await documentZips(ctx, row, step)); if (row.parts.includes('health')) { const made = await healthFiles(ctx, await memberIds(ctx, row), step, null); if (made.length) { const inside = await Promise.all(made.map(async (f) => ({ name: f.name, data: await readBlob(ctx.agency.id, f.sha256), rows: f.count }))); files.push(await zipFile(ctx, 'health-records-fhir.zip', 'Health records', made.reduce((n, f) => n + f.count, 0), inside)); for (const f of made) await dropBuffer(ctx.agency.id, f.sha256); } } if (row.parts.includes('audit')) files.push(await auditCsv(ctx, step)); }
    });
    const apart = row.kind === 'agency' && !scopeOf(row).sent_to ? await openTags('export', () => restrictedZip(ctx, row, step)) : null; const homes = row.kind === 'agency' && !scopeOf(row).sent_to ? await closedTags(() => addressZip(ctx, row, step)) : null; if (homes) { files.push(homes); await sealBlobs(ctx.agency.id, [homes.sha256]); } if (apart) { files.push(apart); await sealBlobs(ctx.agency.id, [apart.sha256]); }
    if (row.kind === 'agency') {
      const problems = await compare(ctx, files); if (problems.length) throw new Error(`does not match its format: ${problems[0]}`); const some = partOnly(row);
      const manifest = { name: publicFormat().name, format: FORMAT_VERSION, agency: ctx.agency.name, made_at: now().toISOString(), requested_by: row.requested_name, approved_by: row.decided_name, for: scopeOf(row).sent_to?.name ?? null, members: some ? (await memberIds(ctx, row)).length : 'All', files: files.map((f) => ({ file: f.name, holds: f.type, entries: f.count, bytes: f.size, sha256: f.sha256, inside: f.holds ?? [] })) };
      const format = { ...publicFormat(), files: formatOf(await agencyObjects(ctx.agency.id), await choicesOf(ctx.agency.id)) };
      files.push(await keep(ctx, 'manifest.json', 'What is in this export', files.length, Buffer.from(JSON.stringify(manifest, null, 2), 'utf8'), 'application/json'), await keep(ctx, 'format.json', 'What each file and column is', format.files.length, Buffer.from(JSON.stringify(format, null, 2), 'utf8'), 'application/json'));
    }
    const done = await query(`update data_export set state = 'ready', files = $2, progress = null, finished_at = $3, expires_at = $4 where id = $1 and state = 'running' returning 1`, [id, JSON.stringify(files.map(({ holds: _, ...f }) => f)), now(), new Date(now().getTime() + KEEP_DAYS * 86_400_000)]); if (!done.length) throw new Error('cancelled');
    for (const to of new Set([row.requested_by, ...(scopeOf(row).recipients ?? [])])) if (to) await notify(ctx, to, 'A data export is ready', `Download it by ${usDay(dayIn(ctx.agency.timezone, new Date(now().getTime() + KEEP_DAYS * 86_400_000)))}.`, '/admin/data-export');
  } catch (e) { for (const f of files) await dropBuffer(row.agency_id, f.sha256); if ((e as Error).message !== 'cancelled') { await query(`update data_export set state = 'failed', problem = $2, finished_at = $3 where id = $1`, [id, 'The export stopped before it was finished. Start it again.', now()]); console.error('Data export failed', id, e); if (row.requested_by) await notify(ctx, row.requested_by, 'Your data export stopped', 'Start it again.', '/admin/data-export'); } }
}
/** Reads the finished files again: each opens, has the fingerprint it was written with, and each CSV file has the columns of the published format. */
async function compare(ctx: Ctx, files: ExportFile[], inside?: Map<string, NonNullable<ExportFile['holds']>>): Promise<string[]> {
  const out: string[] = []; const heads = new Map(formatOf(await agencyObjects(ctx.agency.id)).filter((f) => f.columns.length).map((f) => [f.file, f.columns.map((c) => c.title).join('\u0001')]));
  for (const f of files) {
    const data = await readBlob(ctx.agency.id, f.sha256); if (sha(data) !== f.sha256) { out.push(`${f.name} is not the file that was made.`); continue; } if (!f.name.endsWith('.zip')) continue;
    const said = new Map((f.holds ?? inside?.get(f.name) ?? []).map((x) => [x.file, x.sha256]));
    for (const e of readZip(data)) {
      if (!e.data) { out.push(`${f.name}, ${e.path}: ${e.problem}`); continue; } const was = said.get(e.path); if (was && was !== sha(e.data)) out.push(`${f.name}, ${e.path}: the fingerprint is different.`); said.delete(e.path);
      const want = heads.get(`${f.name}/${e.path}`); if (want !== undefined && headOf(e.data).join('\u0001') !== want) out.push(`${f.name}, ${e.path}: the columns are not those of format ${FORMAT_VERSION}.`);
    }
    for (const gone of said.keys()) if (!f.name.startsWith('documents-')) out.push(`${f.name}: ${gone} is missing.`);
  }
  return out;
}
/** Nobody who asked us not to share with the recipient is in an export for them. */
async function refuseLimited(ctx: Ctx, row: ExportRow): Promise<void> {
  const to = scopeOf(row).sent_to; if (!to) return; const kept = new Set((await limitsAbout(ctx.agency.id, { name: to.name })).filter((l) => !l.kinds.length || l.kinds.some((k) => ['general_medical', 'health_insurance'].includes(k))).map((l) => l.member_id)); if (!kept.size) return;
  const n = (await memberIds(ctx, row)).filter((id) => kept.has(id)).length; if (n) throw conflict(n === 1 && scopeOf(row).member_id ? `This member asked us not to share with ${to.name}, and we agreed.` : `${count(n, 'member')} of this export asked us not to share with ${to.name}, and we agreed. Export a member group without them.`);
}
/** One entry in the disclosure log for each member of an export that somebody outside received (45 CFR 164.528). Goes on where it stopped. */
async function logRecipients(row: ExportRow): Promise<void> {
  const s = scopeOf(row); if (!s.sent_to || !s.left_at) return; const ctx = await systemCtx(row.agency_id); const ids = [...await memberIds(ctx, row)].sort(); const [who] = await query<{ by: string }>(`select options ->> 'left_by' as by from data_export where id = $1`, [row.id]);
  for (let i = s.disclosed ?? 0; i < ids.length; i += 1) {
    await writeDisclosure(ctx, { memberId: ids[i]!, recipientName: s.sent_to.name, recipientState: s.sent_to.state, purpose: s.sent_to.purpose, categories: ['general_medical', 'health_insurance'], description: `Data export: ${row.parts.map((p) => PARTS[p]).join(', ')}. Records with a sensitive tag were left out.`, documentRef: `Data export ${row.id.slice(0, 8)}`, legalBasis: s.sent_to.legal_basis, basisDetail: s.sent_to.basis_detail, at: s.left_at, by: who?.by ?? null });
    await query(`update data_export set options = options || jsonb_build_object('disclosed', $2::int) where id = $1`, [row.id, i + 1]);
  }
}
/** Next in line, exports cut off by a restart, and files past their last day. */
export async function exportUpkeep(): Promise<void> {
  await query(`update data_export set state = 'queued' where state = 'running' and started_at < $1`, [new Date(now().getTime() - 30 * 60_000)]);
  for (const r of await query<ExportRow>(`update data_export set state = 'expired' where state = 'ready' and expires_at < $1 returning *`, [now()])) await inAgency(r.agency_id, () => dropFiles(r));
  for (const r of await query<ExportRow>(`select * from data_export where options ? 'left_at' and state in ('ready', 'expired') and requested_at > $1 and (options -> 'logged') is null order by requested_at limit 5`, [new Date(now().getTime() - 60 * 86_400_000)])) await inAgency(r.agency_id, async () => { await logRecipients(r); await query(`update data_export set options = options || '{"logged": true}' where id = $1`, [r.id]); });
  const [next] = await query<{ id: string; agency_id: string }>(`select id, agency_id from data_export where state = 'queued' and not exists (select 1 from data_export where state = 'running') order by requested_at limit 1`); if (next) await inAgency(next.agency_id, () => runExport(next.id));
}
const dropFiles = async (r: ExportRow) => { for (const f of r.files) await dropBuffer(r.agency_id, f.sha256); await query(`update data_export set files = '[]' where id = $1`, [r.id]); };
let timer: Job | null = null; let busy = false;
export function startExportJobs(log: { error: (o: object, m: string) => void }): void { if (timer) return; timer = every(() => { if (busy) return Promise.resolve(); busy = true; return exportUpkeep().catch((e: Error) => log.error({ error: e.message }, 'Data export job failed')).finally(() => { busy = false; }); }, 20_000); }

// ---------- Actions ----------
const may = ['setup.agency', 'data.export']; const asks = (ctx: Ctx) => may.every((p) => ctx.can(p)); const decides = (ctx: Ctx) => ctx.can('data.approve_export'); const HEALTH = 'data.export_health';
/** Sees the list. Whoever is only named to receive an export, or exports single members, sees just those. */
const reviewer = (ctx: Ctx) => decides(ctx) || asks(ctx);
const mineOnly = (ctx: Ctx, r: { requested_by?: unknown; options?: unknown }) => r.requested_by === ctx.user.id || ((r.options as Scope | null)?.recipients ?? []).includes(ctx.user.id);
export async function exportOf(ctx: Ctx, id: string): Promise<ExportRow> { const [r] = await query<ExportRow>(`select * from data_export where id = $1 and agency_id = $2`, [id, ctx.agency.id]); if (!r) throw notFound('Data export'); return r; }
const note = (ctx: Ctx, id: string, summary: string, reason?: string, rows?: 'all') => audit({ rows, agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', object: 'data_export', recordId: id, summary, reason, ip: ctx.ip, userAgent: ctx.userAgent });
defineAction({
  name: 'list_data_exports', title: 'List data exports', effect: 'read', permission: [], description: 'Exports of the agency’s whole record, newest first, with who asked, who approved and the files.', input: z.object({}),
  run: async (ctx) => { const mine = await approvedTags(ctx); const rows = await query<Record<string, unknown>>(`select e.id, e.kind, e.state, e.parts, e.reason, e.options, e.requested_by, e.requested_name, e.requested_at, e.decided_name, e.decided_at, e.decline_reason, e.progress, e.problem, e.finished_at, e.expires_at, g.name as group_name, a.name as app_name, (select jsonb_agg(jsonb_build_object('name', f ->> 'name', 'count', f -> 'count', 'size', f -> 'size', 'type', f ->> 'type', 'tags', f -> 'tags', 'needs', f -> 'needs')) from jsonb_array_elements(e.files) f) as files from data_export e left join o_member_group g on g.id = e.group_id left join fhir_app a on a.id = e.app_id where e.agency_id = $1 order by e.requested_at desc limit 100`, [ctx.agency.id]); const all = reviewer(ctx); const seen = rows.filter((r) => all || mineOnly(ctx, r)); if (!all && !ctx.can(HEALTH) && !seen.length) throw forbidden();
    const wide = new Map(await Promise.all(seen.map(async (r) => [r.id, await audienceWords(ctx, r.options as Scope)] as const)));
    return { can_ask: asks(ctx), can_ask_member: ctx.can(HEALTH), format: FORMAT_VERSION, parts: Object.entries(PARTS).map(([value, label]) => ({ value, label })), exports: seen.map(({ requested_by: by, files, options, ...r }) => ({ ...r, audience: r.group_name ?? wide.get(r.id) ?? null, sent_to: (options as Scope).sent_to?.name ?? null, files: ((files as Array<Pick<ExportFile, 'name' | 'count' | 'size' | 'type' | 'tags' | 'needs'>> | null) ?? []).filter((f) => (!f.needs || ctx.can(f.needs)) && (!f.tags || f.tags.every((t) => mine.includes(t as SensitiveTag)))).map(({ tags: _, needs: _n, ...f }) => f), mine: by === ctx.user.id, can_decide: decides(ctx) && r.state === 'waiting' && by !== ctx.user.id })) }; },
});
/** Whose records an export holds, for somebody who may not know the member or the program. */
async function audienceWords(ctx: Ctx, s: Scope): Promise<string | null> {
  const seen = async (object: string, id: string, otherwise: string) => String((await getRecord(ctx, object, id, { audit: false }).catch(ifMissing(null)))?._name ?? otherwise);
  if (s.member_id) return seen('member', s.member_id, 'One member'); const parts: string[] = [];
  if (s.program_id) { const [p] = await query<{ name: string; tag: string | null }>(`select name, record_tag as tag from o_program where agency_id = $1 and id = $2`, [ctx.agency.id, s.program_id]); parts.push(p && !p.tag ? p.name : 'Restricted program'); }
  if (s.site_id) parts.push(await seen('site', s.site_id, 'One site')); if (s.from || s.to) parts.push(`Episodes ${[s.from && `from ${usDay(s.from)}`, s.to && `to ${usDay(s.to)}`].filter(Boolean).join(' ')}`);
  return parts.length ? parts.join(', ') : null;
}
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const SENT_TO = z.object({ name: z.string().trim().min(2, 'Recipient is required.').max(200).describe('The person or organization outside the agency.'), state: z.string().trim().length(2).nullable().default(null).describe('US state of the recipient, two letters.'), purpose: z.enum(['care_coordination', 'treatment', 'payment', 'operations', 'member_request', 'legal']).describe('Purpose of the disclosure.'), legal_basis: z.enum(['treatment_payment_operations', 'release_of_information', 'required_by_law', 'member_request']).describe('Legal basis.'), basis_detail: z.string().trim().max(500).nullable().default(null).describe('The document it rests on, such as the signed release.') });
const optionsOf = (o: Scope): string => JSON.stringify(Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && !(Array.isArray(v) && !v.length))));
async function assertRecipients(ctx: Ctx, ids: string[]): Promise<void> { if (ids.length && (await query(`select 1 from membership where agency_id = $1 and user_id = any($2) and status = 'active'`, [ctx.agency.id, ids])).length !== new Set(ids).size) throw fieldError('recipient_ids', 'Who may download it: choose people who work at the agency.'); }
defineAction({
  name: 'export_member_record', title: 'Export one member’s health information', effect: 'final', permission: [HEALTH], description: 'Makes files with everything the agency holds about one member: records as CSV, documents and health records as FHIR. Records with a sensitive tag come in a file of their own for people approved to open them, and never for a recipient outside.',
  input: z.object({ member_id: z.uuid().describe('The member.'), reason: z.string().trim().min(5, 'Reason is required.').max(500).describe('Why it is needed.'), sent_to: SENT_TO.nullable().optional().describe('Whoever gets it outside the agency. Left out, it stays in the agency.') }),
  run: async (ctx, i) => {
    await getRecord(ctx, 'member', i.member_id); await refuseLimited(ctx, { options: { member_id: i.member_id, sent_to: i.sent_to ?? undefined } } as unknown as ExportRow);
    const [r] = await query<ExportRow>(`insert into data_export (agency_id, kind, state, parts, reason, options, requested_by, requested_name, requested_at) values ($1,'agency','queued',$2,$3,$4,$5,$6,$7) returning *`, [ctx.agency.id, ['records', 'documents', 'health'], i.reason, optionsOf({ member_id: i.member_id, sent_to: i.sent_to ?? undefined }), ctx.user.id, ctx.user.name, now()]);
    await audit({ rows: 1, agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'export', object: 'member', recordId: i.member_id, summary: 'Exported the member’s health information', reason: i.reason, ip: ctx.ip, userAgent: ctx.userAgent }); return { export_id: r!.id, state: r!.state };
  },
});
defineAction({
  name: 'check_data_export', title: 'Check a data export', effect: 'read', permission: [], description: 'Opens every file of a finished export, compares it with its fingerprint and with the published format, and lists what differs.', input: z.object({ export_id: z.uuid().describe('The export.') }),
  run: async (ctx, i) => {
    const r = await exportOf(ctx, i.export_id); if (!reviewer(ctx) && !mineOnly(ctx, r)) throw notFound('Data export'); if (r.state !== 'ready') throw conflict('The files of this export are not here.');
    const at = r.files.find((f) => f.name === 'manifest.json'); const manifest = at ? JSON.parse((await readBlob(ctx.agency.id, at.sha256)).toString('utf8')) as { files: Array<{ file: string; inside: NonNullable<ExportFile['holds']> }> } : null;
    const problems = await compare(ctx, r.files, new Map((manifest?.files ?? []).map((f) => [f.file, f.inside]))); return { files: r.files.length, format: FORMAT_VERSION, problems };
  },
});
defineAction({
  name: 'request_data_export', title: 'Ask for a data export', effect: 'change', permission: may, description: 'Asks for the agency’s whole record, or one member group’s, as files. Another person must approve it before anything is made.',
  input: z.object({ parts: z.array(z.enum(Object.keys(PARTS) as [Part, ...Part[]])).min(1, 'Choose what to include.').describe('records: every record type as CSV. documents: the files. health: FHIR. audit: the audit log (whole agency only).'), group_id: z.uuid().nullable().optional().describe('Only the members of this member group.'),
    program_id: z.uuid().nullable().optional().describe('Only members with an Episode in this program.'), site_id: z.uuid().nullable().optional().describe('Only members of this site.'), from: day.nullable().optional().describe('Only members with an Episode that was open on or after this day.'), to: day.nullable().optional().describe('Only members with an Episode that was open on or before this day.'),
    recipient_ids: z.array(z.string().max(80)).max(10).default([]).describe('Staff who may download it too.'), sent_to: SENT_TO.nullable().optional().describe('Whoever gets it outside the agency. Each member then gets an entry in the disclosure log.'), reason: z.string().trim().min(5, 'Reason is required.').max(500).describe('Why it is needed.') }),
  run: async (ctx, i) => {
    if ((await query(`select 1 from data_export where agency_id = $1 and kind = 'agency' and state in ('waiting', 'queued', 'running')`, [ctx.agency.id])).length) throw conflict('Another data export is already in progress.'); if (i.group_id) await listRecords(ctx, 'member', { filters: [{ field: 'member_group', op: 'in', value: [i.group_id] }], pageSize: 1 });
    if (i.from && i.to && i.to < i.from) throw fieldError('to', 'To: choose a day after the first one.'); await assertRecipients(ctx, i.recipient_ids);
    if (i.program_id) { const p = await getRecord(ctx, 'program', i.program_id); if (p.record_tag && !(await mayOpenTags(ctx, [String(p.record_tag)]))) throw fieldError('program_id', 'Program: you may not open this program’s records.'); }
    const options: Scope = { program_id: i.program_id ?? undefined, site_id: i.site_id ?? undefined, from: i.from ?? undefined, to: i.to ?? undefined, recipients: i.recipient_ids, sent_to: i.sent_to ?? undefined }; const some = Boolean(i.group_id || i.program_id || i.site_id || i.from || i.to); if (some && i.parts.every((p) => p === 'audit')) throw fieldError('parts', 'The audit log covers the whole agency. Choose other contents.');
    await refuseLimited(ctx, { group_id: i.group_id ?? null, options } as unknown as ExportRow);
    const [r] = await query<ExportRow>(`insert into data_export (agency_id, kind, state, parts, group_id, reason, requested_by, requested_name, requested_at, options) values ($1,'agency','waiting',$2,$3,$4,$5,$6,$7,$8) returning *`, [ctx.agency.id, some ? i.parts.filter((p) => p !== 'audit') : i.parts, i.group_id ?? null, i.reason, ctx.user.id, ctx.user.name, now(), optionsOf(options)]); await note(ctx, r!.id, `Asked for a data export: ${r!.parts.map((p) => PARTS[p]).join(', ')}`, i.reason);
    const system = await systemCtx(ctx.agency.id); const officer = await officerFor(ctx.agency.id, [ctx.user.id]); if (officer) { await createTask(system, { subject: 'Approve or decline a data export', assignee_id: officer, due_date: null, source: 'Data export', source_key: `data_export:${r!.id}:decide`, priority: 'high' }); await notify(system, officer, `${ctx.user.name} asked for a data export`, 'Open it to approve or decline.', '/admin/data-export'); }
    return { export_id: r!.id, state: r!.state };
  },
});
defineAction({
  name: 'decide_data_export', title: 'Approve or decline a data export', effect: 'final', permission: [], description: 'Approves or declines an export another person asked for. Nobody approves their own.', input: z.object({ export_id: z.uuid('Data export is required.').describe('The export.'), approve: z.boolean().describe('true: make it. false: decline.'), reason: z.string().trim().max(500).optional().describe('Why it was declined.') }),
  run: async (ctx, i) => {
    if (!decides(ctx)) throw forbidden(); const r = await exportOf(ctx, i.export_id); if (r.state !== 'waiting') throw conflict('This export was already decided.'); if (r.requested_by === ctx.user.id) throw forbidden('Another person must approve an export you asked for.');
    if (r.kind === 'api' && (await query(`select 1 from api_key where id = $1 and created_by = $2`, [r.app_id, ctx.user.id])).length) throw forbidden('Another person must approve an extract for a key that you made.');
    if (i.approve) await refuseLimited(await systemCtx(ctx.agency.id), r);
    await query(`update data_export set state = $2, decided_by = $3, decided_name = $4, decided_at = $5, decline_reason = $6 where id = $1`, [r.id, i.approve ? 'queued' : 'declined', ctx.user.id, ctx.user.name, now(), i.approve ? null : i.reason ?? null]); await note(ctx, r.id, i.approve ? 'Approved a data export' : 'Declined a data export', i.reason); await closeTask(await systemCtx(ctx.agency.id), `data_export:${r.id}:decide`); if (r.requested_by) await notify(ctx, r.requested_by, i.approve ? 'Your data export was approved' : 'Your data export was declined', i.approve ? 'We’ll notify you when it’s ready.' : 'Open it to see why.', '/admin/data-export'); return { state: i.approve ? 'queued' : 'declined' };
  },
});
defineAction({
  name: 'cancel_data_export', title: 'Cancel or delete a data export', effect: 'change', permission: [], description: 'Stops an export that is waiting or running, or deletes the files of a finished one now.', input: z.object({ export_id: z.uuid('Data export is required.').describe('The export.') }),
  run: async (ctx, i) => { const r = await exportOf(ctx, i.export_id); if (!reviewer(ctx) && r.requested_by !== ctx.user.id) throw forbidden(); if (!['waiting', 'queued', 'running', 'ready'].includes(r.state)) throw conflict('This export has already ended.'); await query(`update data_export set state = $2 where id = $1`, [r.id, r.state === 'ready' ? 'expired' : 'cancelled']); if (r.state === 'ready') await dropFiles(r); await closeTask(await systemCtx(ctx.agency.id), `data_export:${r.id}:decide`); await note(ctx, r.id, r.state === 'ready' ? 'Deleted the files of a data export' : 'Canceled a data export'); return { ok: true }; },
});
/** A file of a finished export: for the person who asked, or the one who approved. */
export async function exportFile(ctx: Ctx, id: string, name: string, place: Place = 'unknown'): Promise<{ file: ExportFile; data: Buffer }> {
  const r = await exportOf(ctx, id); if (![r.requested_by, r.decided_by, ...(scopeOf(r).recipients ?? [])].includes(ctx.user.id)) throw forbidden('Only the person who asked for this export, whoever approved it and the people named on it can download it.'); const file = r.state === 'ready' ? r.files.find((f) => f.name === name) : null; if (!file || (file.needs && !ctx.can(file.needs)) || (file.tags && !(await mayOpenTags(ctx, file.tags)))) throw notFound('File'); if (file.tags && openFrom(TAG_KEYS.filter((t) => file.tags!.includes(t)), place).length < file.tags.length) { await note(ctx, id, `Blocked ${name} of a data export: outside California`); throw forbidden('This file can be downloaded only in California.'); } await note(ctx, id, `Downloaded ${name} of a data export`, undefined, 'all'); return { file, data: await readBlob(ctx.agency.id, file.sha256) };
}

/** The file as it leaves: in a zip that opens only with the password the person typed. The product does not keep it. */
export async function lockedFile(ctx: Ctx, id: string, name: string, password: string, place: Place): Promise<{ name: string; data: Buffer }> {
  if (password.length < 12) throw fieldError('password', 'Use at least 12 characters.'); const { file, data } = await exportFile(ctx, id, name, place);
  await query(`update data_export set options = options || jsonb_build_object('left_at', $2::text, 'left_by', $3::text) where id = $1 and options ? 'sent_to' and not options ? 'left_at'`, [id, now().toISOString(), ctx.user.id]);
  return { name: `${file.name.replace(/\.(zip|json)$/, '')}-PHI-locked.zip`, data: lockedZip({ name: file.name, data }, password, now()) };
}
