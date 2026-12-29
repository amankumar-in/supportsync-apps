// The document service: who may see which file, listing and search, creating documents from
// uploads or from content the server made, versions, links to records, trash, the required-document
// checklist and storage use. Routes and the e-signature and template code all go through here.
import { auditorClause } from '../../platform/auditor-scope.js';
import { withinClause } from '../../platform/within.js';
import { withWords } from '../../platform/audit-words.js';
import { readableChanges } from '../../platform/change-gate.js';
import { An, an } from '../../lib/words.js';
import { reachOf } from '../../platform/staff-roles.js';
import { programNameSql } from '../../platform/program-name.js';
import { openedTags, openTags } from '../../db/scope.js';
import { orOpened } from '../../platform/sensitive.js';
import { copyClause } from './copy-access.js';
import { dayIn } from '../../lib/agency-date.js';
import { alone, query, transaction } from '../../db/client.js';
import { shared as oneAnswer } from '../../lib/in-flight.js';
import { now } from '../../lib/clock.js';
import { isUuid, type Ctx } from '../../lib/context.js';
import { HttpError, badRequest, forbidden, ifMissing, logFailure, notFound } from '../../lib/errors.js';
import { fieldError } from '../../platform/actions.js';
import { audit } from '../../platform/audit.js';
import { tableOf } from '../../platform/ddl.js';
import { createRecord, getRecord, nameExpr, openSql, resolveObject, updateRecord, visibleNames, partnerLeadSql } from '../../platform/engine.js';
import { chosenMember, maySaveBeyond } from '../../platform/lookup-purposes.js';
import { refuseHeld } from '../../platform/holds.js';
import { getObject } from '../../platform/registry.js';
import { internal } from './internal.js';
import { refuseSigned, whoIs } from './signed-papers.js';
import { keepClosed } from './said-alone.js';
import { cleanName, extensionOf, keepBuffer, readStored, sealBlobs, sha256Of, type Received } from './storage.js';
import { extractText } from './text.js';
import './tables.js';
import './library-tables.js';
import { assertLevel, blockedFolderIds, fileGrantSql, fileLevel, folderAccess, grantedFolderIds, withinFolder, type Grant } from './access.js';
export { blockedFolderIds };

export interface DocumentRow {
  id: string; number: string; name: string; folder_id: string | null; category: string | null; description: string | null; tags: string[] | null;
  sensitive: boolean | null; document_date: string | null; expires_on: string | null; member_id: string | null; starred: boolean | null;
  kind: string; mime: string; extension: string | null; size: number; sha256: string; version: number; current_version_id: string | null; pages: number | null;
  locked: boolean | null; lock_reason: string | null; source: string | null; signature_status: string | null; superseded_by_id: string | null;
  owner_id: string | null; created_at: string; created_by: string | null; updated_at: string; updated_by: string | null; deleted_at: string | null; /** With a record entered in error (signed-papers.ts). */ error_at?: string | null;
  custom: Record<string, unknown>; sensitive_tags?: string[] | null; /** Closed to parents and helpers for good (said-alone.ts). */ said_alone?: boolean | null;
}

export const todayIn = dayIn;
export const formatWhen = (value: Date | string | null | undefined, timezone: string) =>
  value ? new Intl.DateTimeFormat('en-US', { timeZone: timezone, dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) : '';

class Params {
  values: unknown[] = [];
  p(value: unknown): string { this.values.push(value); return `$${this.values.length}`; }
}

// ---------- Folders ----------

export interface FolderRow { id: string; name: string; parent_id: string | null; description: string | null; color: string | null; position: number | null; restricted: boolean | null; starred: boolean | null; created_by: string | null; grants: Grant[] }

export async function allFolders(agencyId: string): Promise<FolderRow[]> {
  return query<FolderRow>(`select f.id, f.name, f.parent_id, f.description, f.color, f.position, f.restricted, f.starred, f.created_by,
      coalesce((select jsonb_agg(jsonb_build_object('who_type', g.who_type, 'who_id', g.who_id, 'level', g.level)) from doc_grant g where g.target_type = 'folder' and g.target_id = f.id), '[]'::jsonb) as grants
    from o_document_folder f where f.agency_id = $1 and f.deleted_at is null order by f.position nulls last, lower(f.name)`, [agencyId]);
}

export function folderPath(folders: FolderRow[], id: string | null): string {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const names: string[] = [];
  for (let cursor = id ? byId.get(id) : undefined, depth = 0; cursor && depth < 50; cursor = cursor.parent_id ? byId.get(cursor.parent_id) : undefined, depth++) names.unshift(cursor.name);
  return names.join(' / ');
}

// ---------- Who may see what ----------

export const canSeeSensitive = (ctx: Ctx) => ctx.can('phi.sensitive');

/** Registers whose files stay off the member's chart. */
const COMPLIANCE_RECORDS = ['grievance', 'incident_report', 'privacy_incident', 'records_request'];

/** For a list that names documents (alias d) without being the list of documents: leaves out what this person may not open because of what it is about. */
export function mayName(ctx: Ctx, p: (v: unknown) => string): string {
  const where = canSeeSensitive(ctx) ? [] : [`(coalesce(d.sensitive, false) = false${orOpened('d')})`];
  const copies = copyClause(ctx, 'd', p); if (copies) where.push(copies);
  if (!ctx.can('compliance.manage')) where.push(`(d.created_by = ${p(ctx.user.id)} or not exists (select 1 from doc_link cl where cl.document_id = d.id and cl.object = any(${p([...COMPLIANCE_RECORDS])}::text[])))`);
  return where.length ? `(d.id is null or (${where.join(' and ')}))` : 'true';
}

/** A file that hangs on somebody who asked for help and is not yet a member: on their lead, or on an appointment, task or request about them. */
const aboutProspectSql = (document: string): string => `exists (select 1 from doc_link al where al.document_id = ${document} and ((al.object = 'lead' and not ${partnerLeadSql('al.record_id')})
  or ${['calendar_event', 'task', 'crm_request'].map((o) => `(al.object = '${o}' and exists (select 1 from o_${o} ar where ar.id = al.record_id and ar.lead_id is not null and not ${partnerLeadSql('ar.lead_id')}))`).join(' or ')}))`;

/** Work that waits in a queue: it names its member to people who may not open that member. */
const NAMES_ONLY = ['task', 'lead'];
interface Via { object: string; recordId: string }

/**
 * A file about a member does not open to someone only because it hangs on something else they can open: a task in their queue, an organization,
 * a program. They may open the member, the record is itself part of that member's chart (their referral, their claim), or the file is theirs or shared with them.
 */
function memberFileSql(ctx: Ctx, params: Params, via: Via): string {
  const p = (v: unknown) => params.p(v); const me = p(ctx.user.id); const def = getObject(via.object)!;
  const about = `(select d.member_id as id where d.member_id is not null union all select ml.record_id from doc_link ml where ml.document_id = d.id and ml.object = 'member')`;
  const ways = [`not exists ${about}`, `d.created_by = ${me}`, `d.owner_id = ${me}`, fileGrantSql(ctx, 'd', p), `exists (select 1 from ${about} am where ${openSql(ctx, 'member', 'am.id', p)})`];
  if (!NAMES_ONLY.includes(via.object) && def.fields.some((f) => f.key === 'member_id' && f.ref === 'member')) ways.push(`exists (select 1 from ${about} am join ${tableOf(def)} vr on vr.member_id = am.id where vr.id = ${p(via.recordId)})`);
  return `(${ways.join(' or ')})`;
}

/** Record types of a case whose files open only to the people who may open the record. */
const CASE_RECORDS = ['episode', 'note', 'care_plan', 'form_response'];
/**
 * The documents (all, or this one) that hang on a case, a note, a care plan or an assessment which this person may not open. Each kind is asked by itself and only
 * when a file hangs on one. Written into the list as four conditions, the caseload rules made one question of 44,000 characters and 300 sub-questions. The database
 * needed 100 MB to plan it and, with its JIT compiler on, five minutes and over a gigabyte to prepare it, for a list of 180 documents: twice for each page of the
 * list and once more for every thumbnail on it. The server ran out of memory (2026-12-24).
 */
export async function closedByLinks(ctx: Ctx, documentId?: string): Promise<string[]> {
  if (reachOf(ctx, 'document') === 'all' && !ctx.auditor) return [];
  const kinds = await query<{ object: string }>(`select distinct cl.object from doc_link cl where cl.agency_id = $1 and cl.object = any($2::text[])${documentId ? ' and cl.document_id = $3' : ''}`, [ctx.agency.id, CASE_RECORDS, ...(documentId ? [documentId] : [])]);
  const closed = new Set<string>();
  for (const { object } of kinds) {
    if (!getObject(object)) continue;
    const params = new Params(); const open = openSql(ctx, object, 'cl.record_id', (v) => params.p(v)); if (open === 'true') continue;
    const rows = await query<{ document_id: string }>(`select distinct cl.document_id from doc_link cl where cl.agency_id = ${params.p(ctx.agency.id)} and cl.object = ${params.p(object)}${documentId ? ` and cl.document_id = ${params.p(documentId)}` : ''} and not (${open})`, params.values);
    for (const row of rows) closed.add(row.document_id);
  }
  return [...closed];
}

/** The conditions every document query carries: the agency, sensitive files, restricted folders and "own/team" record access. */
function visibility(ctx: Ctx, params: Params, folders: FolderRow[], options: { viaRecord?: boolean; via?: Via; /** From `closedByLinks`. */ closed?: string[] } = {}): string[] {
  const blocked = blockedFolderIds(ctx, folders);
  // Built only where it is used: a value bound but not read is refused by the database.
  const sharedFile = () => fileGrantSql(ctx, 'd', (v) => params.p(v));
  const where = [`d.agency_id = ${params.p(ctx.agency.id)}`];
  // An outside auditor: files about an approved member only, added within the approved days, wherever a file is reached from.
  if (ctx.auditor) where.push(auditorClause(getObject('document')!, ctx.auditor, (v) => params.p(v), 'd'));
  if (!canSeeSensitive(ctx)) where.push(`(coalesce(d.sensitive, false) = false${orOpened('d')})`);
  // Files of a compliance item are for the people who run compliance and the person who made them, never the chart.
  if (!ctx.can('compliance.manage') && !options.viaRecord) where.push(`(d.created_by = ${params.p(ctx.user.id)} or not exists (select 1 from doc_link cl where cl.document_id = d.id and cl.object = any(${params.p([...COMPLIANCE_RECORDS])}::text[])))`);
  // The papers of a staff file are for HR and the person who brought them; everybody else reaches one only through its record, whose own rules then say.
  if (!ctx.can('workforce.hr') && !options.viaRecord) where.push(`(d.created_by = ${params.p(ctx.user.id)} or not exists (select 1 from doc_link cl where cl.document_id = d.id and cl.object in ('staff_document', 'staff_credential')))`);
  if (!ctx.can('member.view')) { const me = params.p(ctx.user.id); where.push(`(d.member_id is null or d.created_by = ${me} or d.owner_id = ${me})`); where.push(`(d.created_by = ${me} or d.owner_id = ${me} or not ${aboutProspectSql('d.id')})`); where.push(`(d.created_by = ${me} or d.owner_id = ${me} or not exists (select 1 from o_consent oc where oc.agency_id = d.agency_id and oc.document_id = d.id))`); }
  // What waits in the unfiled queue may be about anyone: only the people who file, and whoever added it.
  if (!(ctx.can('document.create') && ctx.can('member.view'))) where.push(`(d.created_by = ${params.p(ctx.user.id)} or not exists (select 1 from doc_intake i where i.document_id = d.id and i.filed_at is null))`);
  const copies = copyClause(ctx, 'd', (v) => params.p(v)); if (copies) where.push(copies);
  if (blocked.size) where.push(`(d.folder_id is null or d.folder_id <> all(${params.p([...blocked])}::uuid[]) or coalesce(d.owner_id, d.created_by) = ${params.p(ctx.user.id)} or ${sharedFile()})`);
  if (options.via && options.via.object !== 'member' && reachOf(ctx, 'document') !== 'all') where.push(memberFileSql(ctx, params, options.via));
  // A file on a case, a note, a care plan or an assessment opens to the people of that case, also in the member's list of files (PROG-038): `closedByLinks` found the others.
  if (options.closed?.length) { const me = params.p(ctx.user.id); where.push(`(d.created_by = ${me} or d.owner_id = ${me} or d.id <> all(${params.p(options.closed)}::uuid[]))`); }
  // An outside auditor reads the files of the approved members and days, and nothing of the agency's own: a file about nobody is outside every approval.
  if (ctx.auditor) where.push(auditorClause(getObject('document'), ctx.auditor, (v) => params.p(v), 'd'));
  else if (!options.viaRecord && reachOf(ctx, 'document') !== 'all') {
    const me = params.p(ctx.user.id);
    // Shared library files (not about a member or another record) are open to everyone who can see documents.
    const library = `(d.member_id is null and not exists (select 1 from doc_link l where l.document_id = d.id) and not exists (select 1 from o_consent oc where oc.agency_id = d.agency_id and oc.document_id = d.id))`;
    const shared = () => `${sharedFile()} or d.folder_id = any(${params.p(grantedFolderIds(ctx, folders))}::uuid[])`;
    if (reachOf(ctx, 'document') === 'team' && ctx.membership.team_id) {
      where.push(`(${library} or d.owner_id = ${me} or d.created_by = ${me} or d.owner_id in (select user_id from membership where agency_id = ${params.p(ctx.agency.id)} and team_id = ${params.p(ctx.membership.team_id)}) or ${shared()})`);
    } else where.push(`(${library} or d.owner_id = ${me} or d.created_by = ${me} or ${shared()}${ctx.within && reachOf(ctx, 'document') === 'within' ? ` or (d.member_id is not null and ${withinClause(getObject('document')!, 'd', ctx.within, ctx.agency.id, (v) => params.p(v))})` : ''})`);
  }
  return where;
}

export interface ListQuery {
  folderId?: string | null; inFolder?: boolean; q?: string; category?: string; tag?: string; kind?: string; memberId?: string; object?: string; recordId?: string;
  trash?: boolean; starred?: boolean; recent?: boolean; mine?: boolean; expiring?: boolean; sensitive?: boolean; signature?: string; fileType?: string;
  sort?: string; dir?: 'asc' | 'desc'; page?: number; pageSize?: number; viaRecord?: boolean;
  /** Only this folder and what is under it. */
  within?: string;
  /** Shared with this person by someone else. */
  shared?: boolean; ownerId?: string; from?: string; to?: string; ids?: string[];
}

const SORTS: Record<string, string> = { name: 'lower(d.name)', updated_at: 'd.updated_at', created_at: 'd.created_at', size: 'd.size', category: 'd.category', expires_on: 'd.expires_on', owner_id: 'd.owner_id', kind: 'd.kind', deleted_at: 'd.deleted_at' };

/** Search words become "word:*" terms so "cons" finds "consent". Only letters and digits are kept. */
export function searchQuery(q: string): string {
  return (q.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).slice(0, 8).map((word) => `${word}:*`).join(' & ');
}

/** The newest copy stands for a document: a signed copy for its unsigned original, a final form for its draft. The earlier ones are in its history. */
export const CURRENT_COPY = `(d.superseded_by_id is null or not exists (select 1 from o_document n where n.id = d.superseded_by_id and n.agency_id = d.agency_id and n.deleted_at is null and coalesce(n.sensitive, false) = coalesce(d.sensitive, false)))`;

export async function listDocuments(ctx: Ctx, input: ListQuery) {
  if (!ctx.can('document.view')) throw forbidden('Your role does not allow you to see documents.');
  // The same list asked again while its answer is still on the way (a second click, a second window) waits for that answer and asks nothing.
  const who = [ctx.agency.id, ctx.user.id, ctx.role.id, ctx.support ? 'support' : '', ctx.auditor ? 'auditor' : '', openedTags()].join(':');
  return alone() ? oneAnswer(`documents:${who}:${JSON.stringify(input)}`, () => listNow(ctx, input)) : listNow(ctx, input);
}
async function listNow(ctx: Ctx, input: ListQuery) {
  const folders = await allFolders(ctx.agency.id);
  const params = new Params();
  const where = visibility(ctx, params, folders, { viaRecord: input.viaRecord, via: input.object && input.recordId ? { object: input.object, recordId: input.recordId } : undefined, closed: await closedByLinks(ctx) });
  // The paper of a record entered in error is no waste: it stands with that record only.
  where.push(input.trash ? 'd.deleted_at is not null and d.error_at is null' : 'd.deleted_at is null');
  if (!input.trash && !input.ids) where.push(CURRENT_COPY);
  if (input.ids) where.push(`d.id = any(${params.p(input.ids)}::uuid[])`);
  if (input.ownerId) where.push(`coalesce(d.owner_id, d.created_by) = ${params.p(input.ownerId)}`);
  if (input.from) where.push(`agency_day(d.agency_id, d.updated_at) >= ${params.p(input.from)}::date`);
  if (input.to) where.push(`agency_day(d.agency_id, d.updated_at) <= ${params.p(input.to)}::date`);
  if (input.shared) {
    const mine = fileGrantSql(ctx, 'd', (v) => params.p(v));
    where.push(`coalesce(d.owner_id, d.created_by) <> ${params.p(ctx.user.id)} and (${mine} or d.folder_id = any(${params.p(grantedFolderIds(ctx, folders))}::uuid[]))`);
  }
  if (input.inFolder) {
    if (input.folderId) where.push(`(d.folder_id = ${params.p(input.folderId)} or exists (select 1 from doc_shortcut s where s.document_id = d.id and s.folder_id = ${params.p(input.folderId)}))`);
    else where.push(`d.folder_id is null and d.member_id is null and not exists (select 1 from doc_link l where l.document_id = d.id) and not exists (select 1 from doc_intake i where i.document_id = d.id and i.filed_at is null)`);
  }
  // Several categories, as one folder of a chart can hold.
  if (input.category) where.push(`d.category = any(string_to_array(${params.p(input.category)}, ','))`);
  if (input.kind) where.push(`d.kind = ${params.p(input.kind)}`);
  if (input.tag) where.push(`${params.p(input.tag)} = any(coalesce(d.tags, '{}'))`);
  if (input.memberId) where.push(`(d.member_id = ${params.p(input.memberId)} or exists (select 1 from doc_link l where l.document_id = d.id and l.object = 'member' and l.record_id = ${params.p(input.memberId)}))`);
  if (input.object && input.recordId) {
    const record = params.p(input.recordId);
    where.push(`(exists (select 1 from doc_link l where l.document_id = d.id and l.object = ${params.p(input.object)} and l.record_id = ${record})${input.object === 'member' ? ` or d.member_id = ${record}` : ''})`);
  }
  if (input.within) where.push(`d.folder_id = any(${params.p([...withinFolder(folders, input.within)])}::uuid[])`);
  if (input.starred) where.push('d.starred = true');
  if (input.mine) where.push(`(d.owner_id = ${params.p(ctx.user.id)} or d.created_by = ${params.p(ctx.user.id)})`);
  if (input.sensitive) where.push('d.sensitive = true');
  if (input.signature) where.push(`d.signature_status = ${params.p(input.signature === 'sent' ? 'out' : input.signature)}`);
  if (input.fileType === 'pdf') where.push(`d.mime = 'application/pdf'`);
  else if (input.fileType === 'image') where.push(`d.mime like 'image/%'`);
  else if (input.fileType === 'office') where.push(`(d.mime like 'application/vnd.%' or d.mime in ('application/msword', 'application/rtf'))`);
  else if (input.fileType === 'text') where.push(`d.mime like 'text/%'`);
  else if (input.fileType === 'media') where.push(`(d.mime like 'audio/%' or d.mime like 'video/%')`);
  if (input.expiring) where.push(`d.expires_on is not null and d.expires_on <= (${params.p(todayIn(ctx.agency.timezone))}::date + 60)`);
  if (input.recent) where.push(`d.updated_at > ${params.p(new Date(now().getTime() - 30 * 86400_000))}`);

  const q = input.q?.trim();
  let snippet = 'null::text';
  if (q) {
    const ts = searchQuery(q);
    const like = params.p(`%${q.replace(/[\\%_]/g, '\\$&')}%`);
    if (ts) {
      const tsq = `to_tsquery('simple', ${params.p(ts)})`;
      where.push(`(d.name ilike ${like} or d.number ilike ${like} or x.tsv @@ ${tsq})`);
      snippet = `case when x.tsv @@ ${tsq} and x.content <> '' then ts_headline('simple', left(x.content, 200000), ${tsq}, 'MaxWords=18, MinWords=6, StartSel=[[, StopSel=]]') end`;
    } else where.push(`(d.name ilike ${like})`);
  }
  const page = Math.max(1, Math.floor(input.page ?? 1));
  const pageSize = Math.min(Math.max(1, Math.floor(input.pageSize ?? 50)), 500);
  // A member’s files go by the day each row shows: the day on the paper, else the day it last changed; the latest first within a day.
  const order = input.sort === 'day' ? `coalesce(d.document_date, agency_day(d.agency_id, d.updated_at)) ${input.dir === 'asc' ? 'asc' : 'desc'}, d.updated_at desc, d.id` : `${SORTS[input.sort ?? ''] ?? (input.trash ? 'd.deleted_at' : 'd.updated_at')} ${input.dir === 'asc' ? 'asc' : 'desc'} nulls last, d.id`;
  const member = getObject('member');
  const memberName = member ? `(select ${nameExpr(member, 'm')} from ${tableOf(member)} m where m.id = d.member_id)` : 'null';
  const from = `from o_document d left join doc_text x on x.document_id = d.id where ${where.join(' and ')}`;
  // The count uses the same conditions, without the values only the row columns use.
  const countParams = params.values.length;
  const [rows, count] = await Promise.all([
    query<DocumentRow & { member_name: string | null; snippet: string | null; link_count: number }>(
      `select d.*, ${memberName} as member_name, ${snippet} as snippet, (select count(*)::int from doc_link l where l.document_id = d.id) as link_count,
          ${ctx.can('plan_form.view') ? `(select nullif(p.form_number, '') from o_plan_form p where p.agency_id = d.agency_id and p.final_document_id = d.id and p.deleted_at is null limit 1)` : 'null::text'} as edition,
          (select string_agg(s.name, ', ' order by s.position) from o_signature_request r join sig_signer s on s.request_id = r.id and s.signed_at is not null where r.agency_id = d.agency_id and r.signed_document_id = d.id) as signers,
          ${ctx.can('referral_out.view') ? `(select jsonb_build_object('service', r.service, 'to', coalesce((select o.name from o_organization o where o.agency_id = d.agency_id and o.id = r.organization_id), r.organization_name)) from record_copy c join o_referral_out r on r.agency_id = c.agency_id and r.id::text = c.record_id where c.agency_id = d.agency_id and c.document_id = d.id and c.object = 'referral_out' limit 1)` : 'null::jsonb'} as referral,
          ${ctx.can('note.view') ? `(select jsonb_build_object('type', n.type, 'at', n.start_time) from record_copy c join o_note n on n.agency_id = c.agency_id and n.id::text = c.record_id where c.agency_id = d.agency_id and c.document_id = d.id and c.object = 'note' limit 1)` : 'null::jsonb'} as note,
          (select k.user_id from doc_lock k where k.document_id = d.id and (k.until is null or k.until > ${params.p(now())})) as locked_by,
          (select b.mismatch_at is not null from doc_blob b where b.agency_id = d.agency_id and b.sha256 = d.sha256) as mismatch ${from} order by ${order} limit ${pageSize} offset ${(page - 1) * pageSize}`, params.values),
    query<{ count: number; size: number }>(`select count(*)::int as count, coalesce(sum(d.size), 0)::bigint as size ${from}`, params.values.slice(0, countParams)),
  ]);
  const paths = new Map(folders.map((f) => [f.id, folderPath(folders, f.id)]));
  return { documents: rows.map((row) => ({ ...row, folder_path: row.folder_id ? paths.get(row.folder_id) ?? null : null })), total: count[0]?.count ?? 0, totalSize: Number(count[0]?.size ?? 0), page, pageSize };
}

/** One document the person may see. Anything they may not see looks the same as "not found". */
export async function getDocument(ctx: Ctx, id: string, options: { deleted?: boolean; viaRecord?: boolean; via?: Via } = {}): Promise<DocumentRow> {
  if (!ctx.can('document.view')) throw forbidden('Your role does not allow you to see documents.');
  if (!isUuid(id)) throw notFound('Document');
  if (options.deleted) {
    // The paper of a record entered in error opens to whoever may read that record, and from nowhere else.
    const [kept] = await query<{ error_object: string; error_record_id: string }>(`select error_object, error_record_id from o_document where id = $1 and agency_id = $2 and error_at is not null`, [id, ctx.agency.id]);
    if (kept) { const via = { object: kept.error_object, recordId: kept.error_record_id }; await getRecord(ctx, via.object, via.recordId, { inError: true }).catch((e) => { throw ifMissing(notFound('Document'))(e); }); options = { ...options, viaRecord: true, via }; }
  }
  const folders = await allFolders(ctx.agency.id);
  const params = new Params();
  const where = visibility(ctx, params, folders, { ...options, closed: await closedByLinks(ctx, id) });
  where.push(`d.id = ${params.p(id)}`);
  if (!options.deleted) where.push('d.deleted_at is null');
  let [row] = await query<DocumentRow>(`select d.* from o_document d where ${where.join(' and ')}`, params.values);
  if (!row && !options.viaRecord && reachOf(ctx, 'document') !== 'all') {
    // People with "own" or "team" access may still open a file attached to a record they can open.
    const linked = await query<{ object: string; record_id: string }>(
      `select 'member' as object, member_id as record_id from o_document where id = $1 and agency_id = $2 and member_id is not null union select object, record_id from doc_link where document_id = $1 and agency_id = $2`, [id, ctx.agency.id]);
    for (const link of linked) {
      if (!getObject(link.object) || !ctx.can(`${link.object}.view`)) continue;
      const allowed = await getRecord(ctx, link.object, link.record_id).then(() => true, () => false);
      const found = allowed && await getDocument(ctx, id, { ...options, viaRecord: true, via: { object: link.object, recordId: link.record_id } }).catch(ifMissing(null));
      if (found) return found;
    }
  }
  if (!row) throw notFound('Document');
  row = { ...row, size: Number(row.size) };
  return row;
}

// ---------- Access log ----------

export type AccessAction = 'view' | 'download' | 'print' | 'upload' | 'new_version' | 'restore_version' | 'move' | 'link' | 'unlink' | 'trash' | 'restore' | 'share' | 'sign_request' | 'send';

/** The words read from a file, for searching a scan: the file itself holds none. Only for someone who may open it, under the same rule, and it counts as opening it. */
export async function searchableText(ctx: Ctx, id: string, reason?: string): Promise<string> {
  const doc = await getDocument(ctx, id, { deleted: true });
  if (doc.sensitive && !reason?.trim()) throw new HttpError(428, 'reason_required', 'Say why you are opening this sensitive document. Your reason is recorded.');
  const [row] = await query<{ content: string }>(`select left(content, 500000) as content from doc_text where document_id = $1 and agency_id = $2`, [doc.id, ctx.agency.id]);
  await logAccess(ctx, doc, 'view', 'Searched the text of the document', reason?.trim());
  return row?.content ?? '';
}

/** Every look at a file is written to the audit trail: who, when, from where, and what they did. Never the content. */
export async function logAccess(ctx: Ctx, doc: Pick<DocumentRow, 'id' | 'name'> & { sensitive?: boolean | null }, action: AccessAction, summary?: string, reason?: string): Promise<void> {
  await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: action === 'view' ? 'view' : `document_${action}`, object: 'document', recordId: doc.id, recordLabel: doc.name, summary: summary ?? null, reason: reason ?? null, restricted: Boolean(doc.sensitive) && ['view', 'download', 'print'].includes(action), ...(action === 'download' ? { rows: 1 } : {}), ip: ctx.ip, userAgent: ctx.userAgent });
  // Imported here: the notices look at the document as each person may see it.
  await (await import('./folder-watch.js')).tellWatchers(ctx.agency.id, doc.id, action, { id: ctx.user.id, name: ctx.user.name }).catch(logFailure('Folder notices'));
}

export async function documentActivity(ctx: Ctx, id: string) {
  await getDocument(ctx, id, { deleted: true });
  return readableChanges(ctx, await withWords(ctx.agency.id, await query<{ changes: unknown }>(`select id, at, user_id, user_name, action, summary, changes, reason, ip from audit_log where agency_id = $1 and object = 'document' and record_id = $2 and action <> 'refused' order by at desc limit 300`, [ctx.agency.id, id])), () => ({ object: 'document', id }));
}

// ---------- Search index ----------

export async function indexDocument(agencyId: string, id: string, content?: { text: string; with: string } | null): Promise<void> {
  const [doc] = await query<{ name: string; description: string | null; tags: string[] | null; number: string | null; custom: Record<string, unknown> | null }>(`select name, description, tags, number, custom from o_document where id = $1 and agency_id = $2`, [id, agencyId]);
  if (!doc) return;
  // The agency's own fields are searched with the rest.
  const meta = [doc.name, doc.number ?? '', doc.description ?? '', (doc.tags ?? []).join(' '), ...Object.values(doc.custom ?? {}).flat().filter((v) => typeof v === 'string' || typeof v === 'number').map(String)].join(' ');
  if (content === undefined) {
    await query(
      `insert into doc_text (document_id, agency_id, content, tsv, updated_at) values ($1,$2,'', to_tsvector('simple', $3), $4)
       on conflict (document_id) do update set tsv = setweight(to_tsvector('simple', $3), 'A') || to_tsvector('simple', left(doc_text.content, 300000)), updated_at = $4`,
      [id, agencyId, meta, now()]);
    return;
  }
  const text = (content?.text ?? '').replace(/\u0000/g, ''); // eslint-disable-line no-control-regex
  // A scan or a picture has no text of its own: it waits to be read by text recognition.
  if (!text.trim()) await query(
    `insert into doc_ocr (document_id, agency_id, sha256, queued_at) select id, agency_id, sha256, $3 from o_document where id = $1 and agency_id = $2 and (mime = 'application/pdf' or mime in ('image/png','image/jpeg','image/tiff','image/webp','image/bmp'))
     on conflict (document_id) do update set sha256 = excluded.sha256, status = 'waiting', queued_at = excluded.queued_at where doc_ocr.sha256 <> excluded.sha256`, [id, agencyId, now()]);
  await query(
    `insert into doc_text (document_id, agency_id, content, tsv, extracted_with, updated_at) values ($1,$2,$3, setweight(to_tsvector('simple', $4), 'A') || to_tsvector('simple', left($3, 300000)), $5, $6)
     on conflict (document_id) do update set content = excluded.content, tsv = excluded.tsv, extracted_with = excluded.extracted_with, updated_at = excluded.updated_at`,
    [id, agencyId, text, meta, content?.with ?? null, now()]);
}

// ---------- Creating documents ----------

export interface NewDocument {
  name: string; sha256: string; size: number; mime: string;
  folderId?: string | null; category?: string | null; description?: string | null; tags?: string[]; sensitive?: boolean; expiresOn?: string | null; documentDate?: string | null;
  memberId?: string | null; links?: Array<{ object: string; recordId: string }>; kind?: string; source?: string; locked?: boolean; lockReason?: string;
  signatureStatus?: string | null; pages?: number | null; ownerId?: string | null; note?: string;
  /** Text to index for search when it is already known (generated letters), or null to read it from the stored file. */
  text?: string | null;
  /** Sensitive tags of what it was made from, on top of those of the records it is linked to. */
  sensitiveTags?: string[];
  /** The documents it was made from. What one of them keeps from parents and helpers, it keeps too. */
  from?: string[];
}

/** The tags of the records a file is linked to: a copy of a tagged note is as closed as the note. */
const tagsOfLinks = (ctx: Ctx, links: Array<{ object: string; recordId: string }>): Promise<string[]> => openTags('inherit', async () => {
  const out = new Set<string>();
  for (const l of links) { const def = getObject(l.object); if (!def?.fields.some((f) => f.key === 'sensitive_tags') || !isUuid(l.recordId)) continue; for (const r of await query<{ tags: string[] }>(`select sensitive_tags as tags from ${tableOf(def)} where agency_id = $1 and id = $2 and sensitive_tags is not null`, [ctx.agency.id, l.recordId])) r.tags.forEach((t) => out.add(t)); }
  return [...out];
});
/** Tags a file and closes its contents, every version. */
async function closeFile(ctx: Ctx, id: string, tags: string[]): Promise<void> {
  const { setTags } = await import('../security/sensitive-records.js'); await setTags(ctx, 'document', id, tags);
}

/** The member a record is about, so a file linked to an episode or referral also shows on the member. */
export async function memberOfRecord(ctx: Ctx, object: string, recordId: string): Promise<string | null> {
  if (object === 'member') return recordId;
  if (COMPLIANCE_RECORDS.includes(object)) return null;
  const def = getObject(object);
  if (!def || !def.fields.some((f) => f.key === 'member_id' && f.ref === 'member')) return null;
  const [row] = await query<{ member_id: string | null }>(`select member_id from ${tableOf(def)} where id = $1 and agency_id = $2`, [recordId, ctx.agency.id]);
  return row?.member_id ?? null;
}

/** Checks the person may attach files to a record: they must be able to open it. */
export async function assertRecordAccess(ctx: Ctx, object: string, recordId: string): Promise<void> {
  if (!getObject(object) || !isUuid(recordId)) throw badRequest('Choose a record to attach the file to.');
  await getRecord(ctx, object, recordId);
}
/** Whom and what a letter, form or signature request is about: the person must be able to open the member, the case and the record. */
export async function assertSubject(ctx: Ctx, s: { memberId?: string | null; episodeId?: string | null; object?: string | null; recordId?: string | null }): Promise<void> {
  if (s.memberId) await assertRecordAccess(ctx, 'member', s.memberId);
  if (s.episodeId) await assertRecordAccess(ctx, 'episode', s.episodeId);
  if (s.object && s.recordId) await assertRecordAccess(ctx, s.object, s.recordId);
}

export async function createDocument(ctx: Ctx, input: NewDocument): Promise<DocumentRow> {
  const name = cleanName(input.name);
  let memberId = input.memberId ?? null;
  for (const link of input.links ?? []) memberId ??= await memberOfRecord(ctx, link.object, link.recordId);
  const record = await createRecord(ctx, 'document', internal({
    name, folder_id: input.folderId ?? null, category: input.category ?? null, description: input.description ?? null, tags: input.tags ?? [],
    sensitive: Boolean(input.sensitive), expires_on: input.expiresOn ?? null, document_date: input.documentDate ?? null, member_id: memberId,
    kind: input.kind ?? (input.source === 'generated' ? 'generated' : 'file'), mime: input.mime, extension: extensionOf(name), size: input.size, sha256: input.sha256, version: 1, pages: input.pages ?? null,
    locked: Boolean(input.locked), lock_reason: input.lockReason ?? null, source: input.source ?? 'upload', signature_status: input.signatureStatus ?? null,
    ...(input.ownerId ? { owner_id: input.ownerId } : {}),
  }), { system: true });
  const at = now();
  const [version] = await query<{ id: string }>(
    `insert into doc_version (agency_id, document_id, version, sha256, size, mime, name, note, created_by, created_at) values ($1,$2,1,$3,$4,$5,$6,$7,$8,$9) returning id`,
    [ctx.agency.id, record.id, input.sha256, input.size, input.mime, name, input.note ?? null, ctx.user.id, at]);
  await query(`update o_document set current_version_id = $2 where id = $1`, [record.id, version!.id]);
  for (const link of input.links ?? []) {
    await query(`insert into doc_link (agency_id, document_id, object, record_id, created_by, created_at) values ($1,$2,$3,$4,$5,$6) on conflict do nothing`, [ctx.agency.id, record.id, link.object, link.recordId, ctx.user.id, at]);
  }
  await indexDocument(ctx.agency.id, record.id, typeof input.text === 'string' ? { text: input.text, with: 'known' } : await extractText(() => readStored(ctx.agency.id, input.sha256), input.mime));
  await keepClosed(ctx.agency.id, record.id, input.from);
  // Tags of the case came with the save; those of the linked records and of what it was made from are added here.
  const tags = new Set([...((record.sensitive_tags as string[] | null) ?? []), ...(input.sensitiveTags ?? []), ...(await tagsOfLinks(ctx, input.links ?? []))]);
  if (tags.size) { await closeFile(ctx, record.id, [...tags]); return openTags('inherit', () => getDocument(ctx, record.id, { viaRecord: true })); }
  return getDocument(ctx, record.id, { viaRecord: true });
}

/** Says what an uploaded file turned out to be: proof of a send, a paper signature. A document the product made keeps its own kind. */
export const setKind = (agencyId: string, id: string, kind: 'evidence' | 'manual_item' | 'paper_signature') => query(`update o_document set kind = $3 where id = $1 and agency_id = $2 and kind = 'file'`, [id, agencyId, kind]);

/** Stores content the server made (a letter, a filled form, a signed copy) as a new document. */
export async function createDocumentFromBuffer(ctx: Ctx, data: Buffer | Uint8Array, input: Omit<NewDocument, 'sha256' | 'size'>): Promise<DocumentRow> {
  const kept = await keepBuffer(ctx.agency.id, data, input.mime);
  return createDocument(ctx, { ...input, ...kept });
}

export async function findSameName(ctx: Ctx, name: string, folderId: string | null, link?: { object: string; recordId: string }): Promise<DocumentRow | null> {
  const params = [ctx.agency.id, cleanName(name).toLowerCase()];
  let scope: string;
  if (link) { params.push(link.object, link.recordId); scope = `exists (select 1 from doc_link l where l.document_id = d.id and l.object = $3 and l.record_id = $4)`; }
  else if (folderId) { params.push(folderId); scope = `d.folder_id = $3`; }
  else scope = `d.folder_id is null and d.member_id is null and not exists (select 1 from doc_link l where l.document_id = d.id)`;
  const [row] = await query<DocumentRow>(`select d.* from o_document d where d.agency_id = $1 and d.deleted_at is null and lower(d.name) = $2 and ${scope} order by d.created_at desc limit 1`, params);
  return row ?? null;
}

/** A name not yet used in the folder: "ID card.pdf" becomes "ID card (2).pdf". */
export async function freeName(ctx: Ctx, name: string, folderId: string | null, link?: { object: string; recordId: string }): Promise<string> {
  const clean = cleanName(name);
  const dot = clean.lastIndexOf('.');
  const [stem, ending] = dot > 0 ? [clean.slice(0, dot), clean.slice(dot)] : [clean, ''];
  for (let n = 2; n < 200; n++) {
    const candidate = `${stem} (${n})${ending}`;
    if (!(await findSameName(ctx, candidate, folderId, link))) return candidate;
  }
  return `${stem} (${now().getTime()})${ending}`;
}

// ---------- Versions ----------

export const listVersions = (ctx: Ctx, id: string) => query<{ id: string; version: number; sha256: string; size: number; mime: string; name: string; note: string | null; restored_from: number | null; created_by: string | null; created_at: string }>(
  `select v.id, v.version, v.sha256, v.size, v.mime, v.name, v.note, v.restored_from, v.created_by, v.created_at, u.name as created_by_name from doc_version v left join "user" u on u.id = v.created_by where v.agency_id = $1 and v.document_id = $2 order by v.version desc`, [ctx.agency.id, id]);

/** Refuses a change to a finished copy (and records the refusal), and to a file someone else holds. */
export async function assertChangeable(ctx: Ctx, doc: DocumentRow, tried: string): Promise<void> {
  if (doc.locked) {
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'security_event', object: 'document', recordId: doc.id, recordLabel: doc.number, summary: `Refused to ${tried} a finished copy`, ip: ctx.ip, userAgent: ctx.userAgent });
    throw badRequest(doc.lock_reason || 'This document is locked and can’t be changed.');
  }
  const [held] = await query<{ name: string | null; kind: string }>(`select u.name, k.kind from doc_lock k left join "user" u on u.id = k.user_id where k.document_id = $1 and k.user_id <> $2 and (k.until is null or k.until > $3)`, [doc.id, ctx.user.id, now()]);
  if (held) throw badRequest(`${held.name ?? 'Another user'} has this document ${held.kind === 'checkout' ? 'checked out' : 'locked'}.`);
}

/** The person's access to the file itself, for changes on top of what their role allows. */
export async function assertFileLevel(ctx: Ctx, doc: DocumentRow, need: 'viewer' | 'commenter' | 'editor' | 'manager'): Promise<void> {
  assertLevel(await fileLevel(ctx, await allFolders(ctx.agency.id), doc), need, 'this document');
}
/** Whatever makes a copy that leaves this screen (a download, a print, a new file from it) is closed to a previewer. */
export const assertTakesAway = (ctx: Ctx, doc: DocumentRow) => assertFileLevel(ctx, doc, 'viewer');

export async function addVersion(ctx: Ctx, id: string, file: { sha256: string; size: number; mime: string; name: string; text?: string | null }, note: string | null, restoredFrom: number | null = null): Promise<DocumentRow> {
  if (!ctx.can('document.edit')) throw forbidden();
  const doc = await getDocument(ctx, id);
  await assertChangeable(ctx, doc, 'replace');
  await refuseSigned(whoIs(ctx), id, 'replace');
  await assertFileLevel(ctx, doc, 'editor');
  if (file.sha256 === doc.sha256 && restoredFrom === null) throw badRequest('This file is exactly the same as the current version, so no new version was added.');
  const at = now();
  await transaction(async (q) => {
    const [last] = await q<{ version: number }>(`select max(version) as version from doc_version where document_id = $1`, [id]);
    const next = (last?.version ?? doc.version) + 1;
    const [row] = await q<{ id: string }>(
      `insert into doc_version (agency_id, document_id, version, sha256, size, mime, name, note, restored_from, created_by, created_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning id`,
      [ctx.agency.id, id, next, file.sha256, file.size, file.mime, cleanName(file.name), note, restoredFrom, ctx.user.id, at]);
    await q(`update o_document set sha256 = $2, size = $3, mime = $4, extension = $5, version = $6, current_version_id = $7, updated_at = $8, updated_by = $9 where id = $1 and agency_id = $10`,
      [id, file.sha256, file.size, file.mime, extensionOf(file.name) || doc.extension, next, row!.id, at, ctx.user.id, ctx.agency.id]);
  });
  await logAccess(ctx, doc, restoredFrom === null ? 'new_version' : 'restore_version', restoredFrom === null ? `Added a new version${note ? `: ${note}` : ''}` : `Restored version ${restoredFrom}${note ? `: ${note}` : ''}`);
  await indexDocument(ctx.agency.id, id, typeof file.text === 'string' ? { text: file.text, with: 'known' } : await extractText(() => readStored(ctx.agency.id, file.sha256), file.mime));
  if (doc.sensitive_tags) await sealBlobs(ctx.agency.id, [file.sha256]);
  return getDocument(ctx, id);
}

export async function restoreVersion(ctx: Ctx, id: string, version: number, note: string | null): Promise<DocumentRow> {
  const [old] = await query<{ sha256: string; size: number; mime: string; name: string }>(`select sha256, size, mime, name from doc_version where agency_id = $1 and document_id = $2 and version = $3`, [ctx.agency.id, id, version]);
  if (!old) throw notFound('Version');
  return addVersion(ctx, id, { ...old, size: Number(old.size) }, note, version);
}

// ---------- Changing details, moving, linking ----------

/** A paper of these kinds is about one person. Without a member it would be the agency's own, and open to everybody who sees documents. A blank form of the agency is a template. */
const ABOUT_A_MEMBER = ['consent', 'release', 'id', 'insurance', 'authorization', 'assessment', 'care_plan', 'clinical'];
export function assertWhose(category: string | null | undefined): void {
  if (category && ABOUT_A_MEMBER.includes(category)) throw fieldError('member_id', 'Member is required for this category. Attach the file to the member first, or file a blank form of the agency under Template.');
}
export interface DocumentPatch { name?: string; folder_id?: string | null; category?: string | null; description?: string | null; tags?: string[]; sensitive?: boolean; expires_on?: string | null; document_date?: string | null; starred?: boolean; member_id?: string | null; owner_id?: string | null; custom?: Record<string, unknown> }

export async function updateDocument(ctx: Ctx, id: string, patch: DocumentPatch): Promise<DocumentRow> {
  if (!ctx.can('document.edit')) throw forbidden();
  const doc = await getDocument(ctx, id);
  // A star and a move change nothing in the file; everything else needs editing access to it.
  if (Object.keys(patch).some((k) => k !== 'starred')) await assertFileLevel(ctx, doc, 'editor');
  if (!doc.locked && Object.keys(patch).some((k) => !['starred', 'tags', 'folder_id'].includes(k))) await assertChangeable(ctx, doc, 'change');
  if (patch.member_id !== undefined && (patch.member_id ?? null) !== (doc.member_id ?? null) && doc.member_id) await refuseSigned(whoIs(ctx), id, 'move to another member');
  if (patch.sensitive !== undefined && patch.sensitive !== Boolean(doc.sensitive) && !canSeeSensitive(ctx)) throw forbidden('Only people allowed to see sensitive information can mark or unmark a document as sensitive.');
  if (patch.name !== undefined) {
    // The file ending stays with the file: renaming never changes what kind of file it is.
    const ending = doc.extension ? `.${doc.extension}` : '';
    const wanted = cleanName(patch.name);
    patch.name = ending && !wanted.toLowerCase().endsWith(ending) ? `${wanted.replace(/\.[a-z0-9]{1,8}$/i, '')}${ending}` : wanted;
  }
  if (patch.folder_id) {
    const folders = await allFolders(ctx.agency.id);
    if (!folders.some((f) => f.id === patch.folder_id)) throw badRequest('Choose a folder you can open.');
    assertLevel(folderAccess(ctx, folders, patch.folder_id).level, 'editor', 'that folder');
  }
  // Filing under a category needs the details the agency set for it.
  if (patch.category && patch.category !== doc.category) {
    if (!(patch.member_id === undefined ? doc.member_id : patch.member_id) && !(await query(`select 1 from doc_link where agency_id = $1 and document_id = $2 limit 1`, [ctx.agency.id, id])).length) assertWhose(patch.category);
    const [setup] = await query<{ required_fields: Array<'document_date' | 'expires_on' | 'member_id' | 'description'> }>(`select required_fields from doc_category_setup where agency_id = $1 and category = $2`, [ctx.agency.id, patch.category]);
    const words = { document_date: 'Document date', expires_on: 'Expiration date', member_id: 'Member', description: 'Description' } as const;
    const missing = (setup?.required_fields ?? []).find((key) => !(patch[key] === undefined ? doc[key] : patch[key]));
    if (missing) throw fieldError(missing, `${words[missing]} is required for this category.`);
  }
  const { custom, ...known } = patch;
  if (doc.locked) {
    const allowed = new Set(['folder_id', 'tags', 'starred', 'description', 'owner_id']);
    if (Object.keys(known).some((key) => !allowed.has(key)) || custom) throw badRequest('This signed or finished copy can’t be changed. You can move, tag, or describe it, but not rename or recategorize it.');
  }
  // Only fields the agency added itself are accepted from the "custom" part; built-in facts about the file are never set from outside.
  const customKeys = new Set((await resolveObject(ctx.agency.id, 'document')).fields.filter((f) => f.custom).map((f) => f.key));
  const extra = Object.fromEntries(Object.entries(custom ?? {}).filter(([key]) => customKeys.has(key)));
  await updateRecord(ctx, 'document', id, internal({ ...extra, ...known }), { system: true });
  if (patch.folder_id !== undefined && patch.folder_id !== doc.folder_id) await logAccess(ctx, doc, 'move', 'Moved to another folder');
  if (patch.name !== undefined || patch.description !== undefined || patch.tags !== undefined || patch.custom !== undefined) await indexDocument(ctx.agency.id, id);
  return getDocument(ctx, id);
}

export async function documentLinks(ctx: Ctx, id: string) {
  const rows = await query<{ object: string; record_id: string; created_at: string }>(`select object, record_id, created_at from doc_link where agency_id = $1 and document_id = $2 order by created_at`, [ctx.agency.id, id]);
  const out: Array<{ object: string; record_id: string; label: string; name: string }> = [];
  for (const row of rows) {
    const def = getObject(row.object);
    if (!def) continue;
    // The name of a record is shown only to people who may open that record.
    const name = (await visibleNames(ctx, row.object, [row.record_id])).get(row.record_id);
    out.push({ object: row.object, record_id: row.record_id, label: def.label, name: name !== undefined ? name || 'Untitled' : `${An(def.label.toLowerCase())} you cannot open` });
  }
  return out;
}

export async function linkDocument(ctx: Ctx, id: string, object: string, recordId: string): Promise<void> {
  if (!ctx.can('document.edit')) throw forbidden();
  const doc = await getDocument(ctx, id);
  // A letter can belong to a member outside the filer's caseload (platform/lookup-purposes.ts).
  if (object !== 'member' || !maySaveBeyond(ctx, 'document')) await assertRecordAccess(ctx, object, recordId); else await chosenMember(ctx, recordId, 'document', id);
  await fileOn(ctx, doc, object, recordId);
  await logAccess(ctx, doc, 'link', `Attached to ${an(getObject(object)!.label.toLowerCase())}`);
}
/** Puts a file on a record, and on the member the record is about. Who may do it is asked before. */
export async function fileOn(ctx: Ctx, doc: { id: string; member_id?: unknown; sensitive_tags?: unknown }, object: string, recordId: string): Promise<void> {
  const id = doc.id;
  await query(`insert into doc_link (agency_id, document_id, object, record_id, created_by, created_at) values ($1,$2,$3,$4,$5,$6) on conflict do nothing`, [ctx.agency.id, id, object, recordId, ctx.user.id, now()]);
  await keepClosed(ctx.agency.id, id);
  // A file on a tagged record is as closed as the record, also when it was filed first.
  const had = (doc.sensitive_tags as string[] | null | undefined) ?? []; const tags = new Set([...had, ...(await tagsOfLinks(ctx, [{ object, recordId }]))]); if (tags.size > had.length) await closeFile(ctx, id, [...tags]);
  const memberId = await memberOfRecord(ctx, object, recordId);
  if (memberId && !doc.member_id) await openTags('inherit', () => query(`update o_document set member_id = $2 where id = $1 and agency_id = $3`, [id, memberId, ctx.agency.id]));
}

export async function unlinkDocument(ctx: Ctx, id: string, object: string, recordId: string): Promise<void> {
  if (!ctx.can('document.edit')) throw forbidden();
  const doc = await getDocument(ctx, id);
  // Taking the member or the Episode off a file would take it out of the hold.
  if (object === 'member' || object === 'episode') await refuseHeld(ctx, 'document', { id });
  await refuseSigned(whoIs(ctx), id, 'take away', object === 'member' ? undefined : { object, id: recordId });
  // Whose request a records copy was made for says who may read it (portal/wired.ts).
  if (object === 'records_request') throw badRequest('This file was made for a records request and stays with it.');
  await query(`delete from doc_link where agency_id = $1 and document_id = $2 and object = $3 and record_id = $4`, [ctx.agency.id, id, object, recordId]);
  if (object === 'member' && doc.member_id === recordId) await query(`update o_document set member_id = null where id = $1 and agency_id = $2`, [id, ctx.agency.id]);
  await logAccess(ctx, doc, 'unlink', `Removed from ${an(getObject(object)?.label.toLowerCase() ?? 'record')}`);
}

// ---------- Trash ----------

export async function trashDocument(ctx: Ctx, id: string, reason?: string): Promise<void> {
  if (!ctx.can('document.delete')) throw forbidden('Your role does not allow you to delete documents.');
  const doc = await getDocument(ctx, id);
  if (doc.locked) {
    await audit({ agencyId: ctx.agency.id, userId: ctx.user.id, userName: ctx.user.name, action: 'security_event', object: 'document', recordId: doc.id, recordLabel: doc.number, summary: 'Refused to delete a finished copy', ip: ctx.ip, userAgent: ctx.userAgent });
    throw badRequest('Signed copies and finished forms cannot be deleted. If one is wrong, make a corrected version; the earlier copy stays on file.');
  }
  await assertChangeable(ctx, doc, 'delete');
  await refuseSigned(whoIs(ctx), id, 'delete');
  await assertFileLevel(ctx, doc, 'editor');
  const open = await openTags('keeping', () => query(`select 1 from o_signature_request where agency_id = $1 and document_id = $2 and deleted_at is null and status in ('sent','viewed','partly_signed') limit 1`, [ctx.agency.id, id]));
  if (open.length) throw badRequest('This document is out for signature. Cancel the signature request first.');
  await refuseHeld(ctx, 'document', { id });
  const at = now();
  await query(`update o_document set deleted_at = $3, updated_at = $3, updated_by = $4 where id = $1 and agency_id = $2`, [id, ctx.agency.id, at, ctx.user.id]);
  await logAccess(ctx, doc, 'trash', 'Moved to the trash', reason);
}

export async function restoreDocument(ctx: Ctx, id: string): Promise<DocumentRow> {
  if (!ctx.can('document.delete') && !ctx.can('data.restore')) throw forbidden();
  const doc = await getDocument(ctx, id, { deleted: true });
  if (!doc.deleted_at) return doc;
  if (doc.error_at) throw badRequest('This paper belongs to a record entered in error and stays with it.');
  // If its folder is gone, the file comes back at the top level rather than vanishing.
  const folder = doc.folder_id ? await query(`select 1 from o_document_folder where id = $1 and agency_id = $2 and deleted_at is null`, [doc.folder_id, ctx.agency.id]) : [1];
  await query(`update o_document set deleted_at = null, folder_id = $3, updated_at = $4, updated_by = $5 where id = $1 and agency_id = $2`, [id, ctx.agency.id, folder.length ? doc.folder_id : null, now(), ctx.user.id]);
  await logAccess(ctx, doc, 'restore', 'Restored from Trash');
  return getDocument(ctx, id);
}

// ---------- Required documents ----------

export interface ChecklistItem { id: string; label: string; category: string; program: string | null; /** Asked for by one service only. */ service: string | null; state: 'present' | 'missing' | 'expired' | 'expiring'; help: string | null; document: { id: string; name: string; expires_on: string | null } | null }

/** What a member must have on file (by the programs of their open episodes) and what is there, missing or expired. */
export async function memberChecklist(ctx: Ctx, memberId: string): Promise<ChecklistItem[]> {
  await getRecord(ctx, 'member', memberId);
  const today = todayIn(ctx.agency.timezone);
  const programs = await query<{ program_id: string; name: string }>(
    `select distinct e.program_id, ${programNameSql('p', 'e.member_id', 'e')} as name from o_episode e join o_program p on p.id = e.program_id where e.agency_id = $1 and e.member_id = $2 and e.deleted_at is null and e.closed_on is null and e.program_id is not null`, [ctx.agency.id, memberId]);
  const requirements = await query<{ id: string; label: string; category: string; program_id: string | null; service_key: string | null; must_be_current: boolean | null; must_be_signed: boolean | null; help: string | null }>(
    `select id, label, category, program_id, service_key, must_be_current, must_be_signed, help from o_document_requirement where agency_id = $1 and deleted_at is null and coalesce(active, true) and (program_id is null or program_id = any($2::uuid[]))
        and (service_key is null or exists (select 1 from o_episode e where e.agency_id = $1 and e.member_id = $3 and e.deleted_at is null and e.closed_on is null and e.service_key = o_document_requirement.service_key and (o_document_requirement.program_id is null or e.program_id = o_document_requirement.program_id))) order by position nulls last, label`,
    [ctx.agency.id, programs.map((p) => p.program_id), memberId]);
  if (!requirements.length) return [];
  const { documents } = await listDocuments(ctx, { memberId, pageSize: 500, viaRecord: true, sort: 'created_at', dir: 'desc' });
  return requirements.map((req) => {
    const matches = documents.filter((d) => d.category === req.category && (!req.must_be_signed || d.kind === 'signed' || d.kind === 'paper_signature' || d.signature_status === 'completed'));
    const current = matches.find((d) => !d.expires_on || d.expires_on >= today);
    const chosen = current ?? matches[0] ?? null;
    let state: ChecklistItem['state'] = 'missing';
    if (chosen) {
      const expired = Boolean(chosen.expires_on && chosen.expires_on < today);
      const soon = Boolean(chosen.expires_on && !expired && chosen.expires_on <= new Date(new Date(`${today}T00:00:00Z`).getTime() + 30 * 86400_000).toISOString().slice(0, 10));
      state = expired ? (req.must_be_current === false ? 'present' : 'expired') : soon ? 'expiring' : 'present';
    }
    return { id: req.id, label: req.label, category: req.category, program: programs.find((p) => p.program_id === req.program_id)?.name ?? null, service: req.service_key, state, help: req.help, document: chosen ? { id: chosen.id, name: chosen.name, expires_on: chosen.expires_on } : null };
  });
}

// ---------- Storage use ----------

export async function storageUsage(ctx: Ctx) {
  const [stored] = await query<{ bytes: number; files: number }>(`select coalesce(sum(size), 0)::bigint as bytes, count(*)::int as files from doc_blob where agency_id = $1`, [ctx.agency.id]);
  const [docs] = await query<{ documents: number; trashed: number; versions: number }>(
    `select count(*) filter (where deleted_at is null)::int as documents, count(*) filter (where deleted_at is not null and error_at is null)::int as trashed, (select count(*)::int from doc_version where agency_id = $1) as versions from o_document where agency_id = $1`, [ctx.agency.id]);
  const byCategory = await query<{ category: string | null; bytes: number; documents: number }>(`select category, coalesce(sum(size), 0)::bigint as bytes, count(*)::int as documents from o_document where agency_id = $1 and deleted_at is null group by category order by 2 desc`, [ctx.agency.id]);
  const limit = Number((ctx.agency.settings.documents as { storage_limit_gb?: number } | undefined)?.storage_limit_gb ?? 0);
  return { bytes: Number(stored?.bytes ?? 0), files: stored?.files ?? 0, documents: docs?.documents ?? 0, trashed: docs?.trashed ?? 0, versions: docs?.versions ?? 0, byCategory: byCategory.map((r) => ({ ...r, bytes: Number(r.bytes) })), limitBytes: limit > 0 ? limit * 1024 ** 3 : null };
}

export { sha256Of, type Received };
