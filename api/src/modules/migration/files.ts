// The staging area: an encrypted holding space for the agency's own export. Every file becomes a line of the manifest with its
// fingerprint, its size, what it seems to hold and how many rows or pages. Nothing here is searched, reported on or sent to the
// assistant, and it is destroyed after sign-off. Precedent: Salesforce Bulk Data Load staging; research PL-220, PL-221.
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { getDocumentProxy } from 'unpdf';
import { query } from '../../db/client.js';
import { env } from '../../env.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { badRequest, conflict, HttpError, notFound } from '../../lib/errors.js';
import { sha256Of, virusScanner } from '../documents/storage.js';
import { readTable, type Table } from '../exchange/table.js';
import { officerFor } from '../compliance/settings.js';
import { guessFields, isCredential, profile } from '../imports/detect.js';
import { openFor, sealFor } from './agency-key.js';
import { fhirLeftOut, fhirTables } from './fhir-tables.js';
import { CATEGORIES, log, openProject, reach, type Category, type FileRow, type Project } from './tables.js';
import { describesExport, OWN_EXPORT, ownKind } from './own-export.js';
import { LEFT_OUT, TARGETS, targetFields } from './targets.js';
import { looksLikeZip, readZip } from './unzip.js';

const DOCS: Record<string, string> = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', tif: 'image/tiff', tiff: 'image/tiff', gif: 'image/gif', heic: 'image/heic', txt: 'text/plain', rtf: 'application/rtf', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', doc: 'application/msword', xml: 'application/xml', html: 'text/html', htm: 'text/html' };
const ext = (name: string) => /\.([a-z0-9]{1,8})$/i.exec(name)?.[1]?.toLowerCase() ?? '';
const place = (agencyId: string, id: string) => path.join(path.resolve(env.UPLOAD_DIR), agencyId, 'staging', id.slice(0, 2), `${id}.sealed`);

async function keep(agencyId: string, id: string, data: Buffer): Promise<void> { const file = place(agencyId, id); await mkdir(path.dirname(file), { recursive: true }); await writeFile(file, sealFor(agencyId, `staged:${id}`, data), { mode: 0o600 }); }
/** The bytes of a staged file, checked against the fingerprint of the manifest. */
export async function stagedBytes(agencyId: string, f: Pick<FileRow, 'id' | 'sha256' | 'state'>): Promise<Buffer> {
  if (f.state === 'disposed') throw badRequest('This file was destroyed after sign-off.'); let data: Buffer;
  try { data = await openFor(agencyId, `staged:${f.id}`, await readFile(place(agencyId, f.id))); } catch { throw new HttpError(409, 'integrity', 'This file can no longer be read from staging. Upload it again.'); }
  if (sha256Of(data) !== f.sha256) throw new HttpError(409, 'integrity', 'This file has changed since it was saved. Stop and tell the privacy approver.'); return data;
}
/** A copy counts as destroyed only when it is gone. */
export const destroyStaged = (agencyId: string, id: string) => unlink(place(agencyId, id)).catch((e: NodeJS.ErrnoException) => { if (e.code !== 'ENOENT') throw e; });

/** Tables are read again for every step of a run, so the last few stay in memory. They are never written anywhere in the clear. */
const recent = new Map<string, Table>();
export async function stagedTable(agencyId: string, f: FileRow): Promise<Table> {
  const hit = recent.get(f.id); if (hit) { recent.delete(f.id); recent.set(f.id, hit); return hit; }
  const data = await stagedBytes(agencyId, f); const t = f.mime === 'application/fhir+ndjson' ? fhirTables(f.name, data).find((x) => x.sheet === f.sheet)! : await readTable(data, f.name, { sheet: f.sheet });
  t.headers = distinct(t.headers); recent.set(f.id, t); if (recent.size > 6) recent.delete(recent.keys().next().value!); return t;
}
export const forgetTable = (id: string) => recent.delete(id);
function distinct(headers: string[]): string[] { const seen = new Map<string, number>(); return headers.map((h, i) => { const base = h || `Column ${i + 1}`; const n = (seen.get(base) ?? 0) + 1; seen.set(base, n); return n === 1 ? base : `${base} (${n})`; }); }

/** What stops the upload area from opening, in words. */
export function uploadBlocked(p: Project, baa: string | null): string | null {
  if (p.closed_at) return 'This migration is closed.'; if (!p.approval || !p.export_right) return 'Record the written approval and the right to export before uploading.';
  if (p.kind === 'real' && !baa) return 'A signed business associate agreement must be on file before real data is uploaded.'; return null;
}

export interface Uploaded { added: number; same: number; unreadable: number; /** Files that only describe an export of ours. */ described: number; files: Array<{ id: string; name: string; problem: string | null; rows: number | null }> }
export async function stage(ctx: Ctx, projectId: string, name: string, data: Buffer, waveId: string | null = null): Promise<Uploaded> {
  const p = await openProject(ctx, projectId); const { platformInfo } = await import('../platform-console/tenant-info.js'); const blocked = uploadBlocked(p, platformInfo(ctx.agency).baaReference); if (blocked) throw badRequest(blocked); if (!data.length) throw badRequest('This file is empty.');
  if (waveId && !(await query(`select 1 from mig_wave where id = $1 and project_id = $2`, [waveId, p.id])).length) throw badRequest('Select a wave.');
  const out: Uploaded = { added: 0, same: 0, unreadable: 0, described: 0, files: [] }; const xlsx = /\.xls[xm]$/i.test(name);
  if (looksLikeZip(data) && !xlsx && ext(name) !== 'docx') for (const e of readZip(data)) await one(ctx, p, waveId, e.path, e.data, e.problem, out); else await one(ctx, p, waveId, name, data, null, out);
  await log(ctx, p.id, 'upload', `${out.added} added, ${out.same} already there, ${out.unreadable} unreadable`, name); if (out.added) { await reach(p.id, 'inventory'); await refreshCategories(p.id); } return out;
}

async function one(ctx: Ctx, p: Project, waveId: string | null, full: string, data: Buffer | null, problem: string | null, out: Uploaded): Promise<void> {
  const name = full.split('/').at(-1)!.slice(0, 250); const folder = full.includes('/') ? full.slice(0, full.lastIndexOf('/')).slice(0, 500) : null; const sha = sha256Of(data ?? Buffer.from(`unreadable:${full}`));
  if ((await query(`select 1 from mig_file where project_id = $1 and sha256 = $2 and coalesce(folder, '') = coalesce($3, '') and name = $4 and state = 'staged'`, [p.id, sha, folder, name])).length) { out.same++; return; }
  if (data && !problem && describesExport(name, data)) { out.described++; return; }
  const type = ext(name); let scan = 'not scanned'; let why = problem; const sheets: Array<Partial<FileRow>> = [];
  if (data && virusScanner().connected) {
    const tmp = path.join(path.resolve(env.UPLOAD_DIR), 'tmp', `${sha}.scan`); await mkdir(path.dirname(tmp), { recursive: true }); await writeFile(tmp, data, { mode: 0o600 }); const r = await virusScanner().scan(tmp).catch(() => null); await unlink(tmp).catch(() => undefined);
    if (!r) why = 'The file could not be checked for viruses. Upload it again.'; else if (!r.clean) { why = 'The file did not pass the virus check.'; await warnPrivacy(ctx, p, `A file did not pass the virus check: ${name}`); } else scan = 'clean';
  }
  if (!why && data) try {
    if (['csv', 'xlsx', 'xlsm', 'tsv'].includes(type)) { const t = await readTable(data, name); for (const s of t.sheetNames ?? [undefined]) { const x = s && s !== t.sheet ? await readTable(data, name, { sheet: s }).catch((e: Error) => e) : t; if (x instanceof Error) sheets.push({ kind: 'unreadable', sheet: s, problem: `The sheet “${s}” could not be read.` }); else if (x.rows.length) sheets.push(describe(x, name)); } if (!sheets.length) why = 'The file has no rows.'; }
    else if (type === 'xls') why = 'Old Excel files (.xls) cannot be read. Save the file as .xlsx and upload it again.';
    else if (type === 'ndjson' || (type === 'json' && /"resourceType"/.test(data.subarray(0, 4000).toString('utf8')))) { for (const t of fhirTables(name, data)) sheets.push({ ...describe(t), mime: 'application/fhir+ndjson' }); for (const [kind, n] of Object.entries(fhirLeftOut(data))) await raise(p.id, `fhir:${sha}:${kind}`, `${n} ${kind} ${n === 1 ? 'record' : 'records'} in ${name}: not imported`, true); if (!sheets.length) why = 'The file has no health records of a type that can be imported.'; }
    else if (DOCS[type]) sheets.push(await describeDocument(data, type)); else why = `Files of the type .${type || '?'} cannot be imported.`;
  } catch (e) { why = e instanceof HttpError ? e.message : 'The file could not be read.'; }
  if (why) { sheets.length = 0; sheets.push({ kind: 'unreadable', problem: why, category: folder ? 'attachments' : null }); out.unreadable++; } else out.added++;
  for (const s of sheets) {
    const [older] = await query<{ id: string; version: number; category: string | null; object: string | null }>(`select id, version, category, object from mig_file where project_id = $1 and name = $2 and coalesce(folder, '') = coalesce($3, '') and coalesce(sheet, '') = coalesce($4, '') and replaced_by is null order by version desc limit 1`, [p.id, name, folder, s.sheet ?? null]);
    const [f] = await query<{ id: string }>(`insert into mig_file (agency_id, project_id, wave_id, name, folder, category, object, sha256, size, mime, kind, sheet, rows, pages, headers, profile, version, problem, scan, uploaded_by_name, uploaded_at) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21) returning id`,
      [ctx.agency.id, p.id, waveId, name, folder, s.category ?? older?.category ?? null, s.object ?? older?.object ?? null, sha, data?.length ?? 0, s.mime ?? null, s.kind ?? 'unreadable', s.sheet ?? null, s.rows ?? null, s.pages ?? null, JSON.stringify(s.headers ?? []), JSON.stringify(s.profile ?? {}), (older?.version ?? 0) + 1, s.problem ?? null, scan, ctx.user.name, now()]);
    if (older) await query(`update mig_file set replaced_by = $2 where id = $1`, [older.id, f!.id]); if (data && !why) await keep(ctx.agency.id, f!.id, data); if (out.files.length < 200) out.files.push({ id: f!.id, name: s.sheet && sheets.length > 1 ? `${name}, ${s.sheet}` : name, problem: s.problem ?? null, rows: s.rows ?? null });
  }
}
function describe(t: Table, name = ''): Partial<FileRow> {
  const headers = distinct(t.headers); const best = Object.keys(TARGETS).map((k) => { const g = guessFields(headers, targetFields(k)); return { k, n: g.filter((x) => x.sure).length + (TARGETS[k]!.hints ?? []).filter((h) => h.test(headers.join('|'))).length * 2 }; }).sort((a, b) => b.n - a.n)[0]; // Our own full export needs no mapping.
  const own = ownKind(name, headers); const object = own ? OWN_EXPORT : best && best.n >= 2 ? best.k : null;
  return { kind: 'table', mime: 'text/csv', sheet: t.sheet ?? null, rows: t.rows.length, headers, profile: Object.fromEntries(headers.map((h, i) => [h, profile(t.rows.map((r) => (isCredential(h) ? '' : r[i] ?? '')))])), object, category: TARGETS[object ?? '']?.category ?? null };
}
async function describeDocument(data: Buffer, type: string): Promise<Partial<FileRow>> {
  let pages: number | null = null; if (type === 'pdf') { if (!data.subarray(0, 1024).includes('%PDF-')) throw badRequest('The file is damaged.'); let pdf; try { pdf = await getDocumentProxy(new Uint8Array(data)); } catch (e) { throw badRequest(/password/i.test((e as Error).message) ? 'The file is password protected.' : 'The file is damaged.'); } pages = pdf.numPages; await pdf.loadingTask.destroy(); }
  return { kind: 'document', mime: DOCS[type]!, pages, category: 'attachments' };
}
export async function warnPrivacy(ctx: Ctx, p: Project, title: string): Promise<void> { const { notifyMany } = await import('../messaging/notify.js'); await notifyMany(ctx.agency.id, [p.approvers.privacy ?? (await officerFor(ctx.agency.id, [])), ctx.user.id], { kind: 'warning', title, body: null, link: `/migrations/${p.id}` }); }

// ---------- The manifest and what it covers ----------

export async function manifest(projectId: string): Promise<FileRow[]> { return query<FileRow>(`select * from mig_file where project_id = $1 order by replaced_by is not null, kind = 'document', category nulls last, folder nulls first, name, version desc limit 20000`, [projectId]); }
export async function currentFiles(projectId: string, waveId?: string | null): Promise<FileRow[]> { return (await manifest(projectId)).filter((f) => !f.replaced_by && f.state === 'staged' && (waveId === undefined || waveId === null || f.wave_id === waveId)); }
export async function fileOf(projectId: string, id: string): Promise<FileRow> { const [f] = await query<FileRow>(`select * from mig_file where id = $1 and project_id = $2`, [id, projectId]); if (!f) throw notFound('File'); return f; }

/** A category is present when a file belongs to it. What nobody has decided is missing, and a missing one is an exception with an owner. */
export async function refreshCategories(projectId: string): Promise<void> {
  const have = new Set((await query<{ category: string }>(`select distinct category from mig_file where project_id = $1 and category is not null and kind <> 'unreadable'`, [projectId])).map((r) => r.category));
  // Identifiers, timestamps and staff assignments come inside other files: a published mapping shows whether they are there.
  const [m] = await query<{ content: { sheets: Array<{ special: Record<string, string>; columns: Array<{ field: string | null }> }> } }>(`select content from mig_mapping where project_id = $1 order by version desc limit 1`, [projectId]); if (m?.content.sheets.some((s) => s.special.external_id)) have.add('identifiers'); if (m?.content.sheets.some((s) => s.special.created || s.special.modified)) have.add('timestamps'); if (m?.content.sheets.some((s) => s.columns.some((c) => ['care_manager_id', 'staff_id', 'owner_id'].includes(c.field ?? '')))) have.add('staff');
  for (const c of Object.keys(CATEGORIES) as Category[]) {
    const [row] = await query<{ state: string }>(`select state from mig_category where project_id = $1 and category = $2`, [projectId, c]); if (row?.state === 'na' && !have.has(c)) continue; const state = have.has(c) ? 'present' : 'missing';
    if (row?.state !== state) await query(`insert into mig_category (project_id, category, state) values ($1,$2,$3) on conflict (project_id, category) do update set state = excluded.state, reason = null, decided_by_name = null, decided_at = null`, [projectId, c, state]);
    if (state === 'missing') await raise(projectId, `category:${c}`, `${CATEGORIES[c]}: missing from the export`, true); else await settle(projectId, `category:${c}`, 'Received');
  }
}
export const raise = (projectId: string, key: string, title: string, critical = false) => query(`insert into mig_exception (project_id, key, title, critical, created_at) values ($1,$2,$3,$4,$5) on conflict (project_id, key) do update set state = case when mig_exception.decided_by_name is null then 'open' else mig_exception.state end`, [projectId, key, title, critical, now()]);
export const settle = (projectId: string, key: string, decision: string) => query(`update mig_exception set state = 'closed', decision = coalesce(decision, $3) where project_id = $1 and key = $2 and state = 'open'`, [projectId, key, decision]);
export async function setCategory(ctx: Ctx, projectId: string, category: Category, input: { state: 'na' | 'needed'; reason?: string | null }): Promise<void> {
  const p = await openProject(ctx, projectId); if (input.state === 'na' && !input.reason?.trim()) throw badRequest('Reason is required.'); const [has] = await query<{ state: string }>(`select state from mig_category where project_id = $1 and category = $2`, [p.id, category]); if (has?.state === 'present' && input.state === 'na') throw conflict('The export holds files of this category.'); if (input.state === 'na') { const { mustDecide } = await import('./project.js'); mustDecide(p, ctx.user.id, `category:${category}`); }
  await query(`insert into mig_category (project_id, category, state, reason, decided_by_name, decided_at) values ($1,$2,$3,$4,$5,$6) on conflict (project_id, category) do update set state = excluded.state, reason = excluded.reason, decided_by_name = excluded.decided_by_name, decided_at = excluded.decided_at`, [p.id, category, input.state === 'na' ? 'na' : 'missing', input.reason?.trim() || null, ctx.user.name, now()]);
  if (input.state === 'na') await query(`update mig_exception set state = 'closed', decision = $3, decided_by_name = $4, decided_at = $5 where project_id = $1 and key = $2`, [p.id, `category:${category}`, `Not applicable: ${input.reason!.trim()}`, ctx.user.name, now()]); else { await query(`update mig_exception set state = 'open', decision = null, decided_by_name = null where project_id = $1 and key = $2`, [p.id, `category:${category}`]); await refreshCategories(p.id); }
  await log(ctx, p.id, 'category', `${CATEGORIES[category]}: ${input.state === 'na' ? 'not applicable' : 'needed'}`);
}
export async function setFile(ctx: Ctx, projectId: string, id: string, patch: { category?: Category | null; object?: string | null; wave_id?: string | null }): Promise<void> {
  const p = await openProject(ctx, projectId, { lead: true }); const f = await fileOf(p.id, id); if (patch.object && f.kind === 'table' && !TARGETS[patch.object] && patch.object !== LEFT_OUT && !(patch.object === OWN_EXPORT && ownKind(f.name, f.headers))) throw badRequest('Record type: choose one from the list.');
  await query(`update mig_file set category = $2, object = $3, wave_id = $4 where id = $1`, [f.id, patch.category === undefined ? (patch.object && patch.object !== f.object ? TARGETS[patch.object]?.category ?? (patch.object === LEFT_OUT ? null : f.category) : f.category) : patch.category, patch.object === undefined ? f.object : patch.object, patch.wave_id === undefined ? f.wave_id : patch.wave_id]); await refreshCategories(p.id);
}
