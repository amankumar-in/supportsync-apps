// The end of an agreement: after an agency is closed, its data is deleted on its own written instruction, and SupportSync signs for it.
// One Operator asks, another approves. Records under a legal hold stay, and are told with their hold, until the hold ends. Companies that work for
// SupportSync get a line each until somebody confirmed that their copy is gone. The certificate is signed by a person of SupportSync, never by the software.
// Precedents: Microsoft 365 end of a subscription (dated stages, deletion is final) and Iron Mountain's certificate of destruction (what, when, who signed).
// Research: COMP-190, 191, 195 to 199; 45 CFR 164.504(e)(2)(ii)(J).
import { agencyFolders, keepFile } from '../../../platform/kept-files.js';
import { operatorWork } from '../../../db/scope.js';
import { readdir, rm, stat, unlink } from 'node:fs/promises';
import path from 'node:path';
import type pg from 'pg';
import { query, queryAs } from '../../../db/client.js';
import { ownerPool } from '../../../db/owner.js';
import { sweepFiles } from '../../../platform/file-sweep.js';
import { DEFAULT_ZONE, addDays, dayIn } from '../../../lib/agency-date.js';
import { now } from '../../../lib/clock.js';
import { badRequest, conflict, forbidden, notFound } from '../../../lib/errors.js';
import { count, usDay } from '../../../lib/words.js';
import { registerDdl } from '../../../platform/ddl.js';
import { aboutRow, active, covers } from '../../../platform/holds.js';
import { allObjects } from '../../../platform/registry.js';
import { textToPdf } from '../../documents/pdf.js';
import { consoleAudit, type Operator } from '../access.js';
import { SERVICES, type Service } from '../processors.js';
import { loadAgency } from '../tenant-info.js';
import { CHOICES, lastClosing, type Choice } from './closing.js';

// It names the agency without a link to it, because it stays when the agency is gone.
registerDdl(`create table if not exists pc_deletion (
  id uuid primary key default gen_random_uuid(), agency_id uuid not null, agency_name text not null, state text not null default 'asked', instruction jsonb not null, orders jsonb not null default '[]',
  reason text not null, asked_at timestamptz not null, asked_by text not null, asked_by_name text not null, approved_at timestamptz, approved_by_name text, declined_reason text, problem text,
  counts jsonb not null default '{}', files integer not null default 0, kept jsonb not null default '[]', deleted_at timestamptz, providers jsonb not null default '[]',
  backup_days integer, backup_months integer, backups_until date, signed_at timestamptz, signed_by_name text, signed_title text, certificate text, sent_to text, sent_on date, sent_by_name text)`,
`create unique index if not exists pc_deletion_one on pc_deletion (agency_id) where state <> 'declined'`);

export type DeletionState = 'asked' | 'declined' | 'approved' | 'held' | 'stopped' | 'deleted' | 'signed';
export interface Instruction { choice: Choice; text: string | null; by: string | null; title: string | null; at: Date | null; reference: string | null; keep_until: string | null; export_at: Date | null; export_to: string | null; last_day: string; reason: string }
export interface ProviderLine { id: string; name: string; service: string; outcome: 'deleted' | 'none' | null; on: string | null; reference: string | null; by_name: string | null }
/** What a hold still keeps, by kind. No member is named. */
export interface KeptLine { hold_id: string; number: string; matter: string; records: number }
export interface Deletion {
  id: string; agency_id: string; agency_name: string; state: DeletionState; instruction: Instruction; reason: string; asked_at: Date; asked_by: string; asked_by_name: string; approved_at: Date | null; approved_by_name: string | null; declined_reason: string | null; problem: string | null;
  counts: Record<string, number>; files: number; kept: KeptLine[]; deleted_at: Date | null; providers: ProviderLine[]; backup_days: number | null; backup_months: number | null; backups_until: string | null; signed_at: Date | null; signed_by_name: string | null; signed_title: string | null; sent_to: string | null; sent_on: string | null; sent_by_name: string | null;
}
const COLUMNS = `id, agency_id, agency_name, state, instruction, reason, asked_at, asked_by, asked_by_name, approved_at, approved_by_name, declined_reason, problem, counts, files, kept, deleted_at, providers, backup_days, backup_months, to_char(backups_until, 'YYYY-MM-DD') as backups_until, signed_at, signed_by_name, signed_title, sent_to, to_char(sent_on, 'YYYY-MM-DD') as sent_on, sent_by_name`;
export const listDeletions = () => query<Deletion>(`select ${COLUMNS} from pc_deletion order by asked_at desc`);
export async function getDeletion(id: string): Promise<Deletion> { const [d] = await query<Deletion>(`select ${COLUMNS} from pc_deletion where id = $1`, [id]); if (!d) throw notFound('Deletion'); return d; }
const today = () => dayIn(DEFAULT_ZONE);
const inState = (d: Deletion, ...states: DeletionState[]) => { if (!states.includes(d.state)) throw conflict('This step is already done, or not open yet.'); };

/** Why the data of a closed agency may not be deleted today. */
export async function deletionBlocks(...input: Parameters<typeof runDeletionBlocks>) { return operatorWork('ending', () => runDeletionBlocks(...input)); }
async function runDeletionBlocks(agencyId: string): Promise<string[]> {
  const a = await loadAgency(agencyId); const c = await lastClosing(agencyId); const out: string[] = [];
  if (a.status !== 'closed' || c?.state !== 'closed') return ['The agency is not closed.'];
  if (!c.choice || !c.keep_at) out.push('The agency’s instruction to return or delete its records is not recorded.');
  if (!c.export_at) out.push('The agency has not confirmed its final export.');
  if (c.keep_until && c.keep_until >= dayIn(a.timezone)) out.push(`The agency asked to keep its records until ${usDay(c.keep_until)}.`);
  return out;
}
export async function deletionOf(agencyId: string): Promise<{ id: string; state: DeletionState } | null> { const [d] = await query<{ id: string; state: DeletionState }>(`select id, state from pc_deletion where agency_id = $1 and state <> 'declined'`, [agencyId]); return d ?? null; }

export async function askDeletion(...input: Parameters<typeof runAskDeletion>) { return operatorWork('ending', () => runAskDeletion(...input)); }
async function runAskDeletion(o: Operator, agencyId: string, reason: string): Promise<{ id: string }> {
  const a = await loadAgency(agencyId); const left = await deletionBlocks(agencyId); if (left.length) throw badRequest(left.join(' ')); const c = (await lastClosing(agencyId))!;
  const instruction: Instruction = { choice: c.choice!, text: c.keep_text, by: c.choice_by_name, title: c.choice_title, at: c.keep_at, reference: c.keep_reference, keep_until: c.keep_until, export_at: c.export_at, export_to: c.export_to, last_day: c.last_day, reason: c.reason };
  // What SupportSync agreed with the agency is its own business record and is kept beside the certificate.
  const orders = await query(`select item, unit, quantity::float as quantity, amount::float as amount, currency, to_char(from_on, 'YYYY-MM-DD') as from_on, to_char(to_on, 'YYYY-MM-DD') as to_on, order_ref from pc_order_line where agency_id = $1 order by from_on`, [agencyId]);
  const [d] = await query<{ id: string }>(`insert into pc_deletion (agency_id, agency_name, instruction, orders, reason, asked_at, asked_by, asked_by_name) values ($1,$2,$3,$4,$5,$6,$7,$8) on conflict do nothing returning id`, [agencyId, a.name, JSON.stringify(instruction), JSON.stringify(orders), reason.trim(), now(), o.user.id, o.user.name]);
  if (!d) throw conflict('The deletion of this agency’s data was already requested.');
  await consoleAudit(o, { action: 'deletion.ask', area: 'tenants', agencyId, target: d.id, summary: `Asked to delete the data of ${a.name}.`, reason }); return d;
}
export async function decideDeletion(...input: Parameters<typeof runDecideDeletion>) { return operatorWork('ending', () => runDecideDeletion(...input)); }
async function runDecideDeletion(o: Operator, id: string, i: { approve: boolean; name?: string | null; reason?: string | null }): Promise<void> {
  const d = await getDeletion(id); inState(d, 'asked');
  if (!i.approve) { if (!i.reason?.trim()) throw badRequest('Reason is required.'); await query(`update pc_deletion set state = 'declined', declined_reason = $2, approved_by_name = $3, approved_at = $4 where id = $1`, [id, i.reason.trim(), o.user.name, now()]); await consoleAudit(o, { action: 'deletion.decline', area: 'tenants', agencyId: d.agency_id, target: id, summary: `The data of ${d.agency_name} is not deleted.`, reason: i.reason }); return; }
  if (d.asked_by === o.user.id) throw forbidden('Another Operator must approve the deletion you requested.');
  if ((i.name ?? '').trim() !== d.agency_name) throw badRequest('Type the agency’s name exactly as it is shown.');
  const left = await deletionBlocks(d.agency_id); if (left.length) throw badRequest(left.join(' '));
  await query(`update pc_deletion set state = 'approved', approved_at = $2, approved_by_name = $3, problem = null where id = $1 and state = 'asked'`, [id, now(), o.user.name]);
  await consoleAudit(o, { action: 'deletion.approve', area: 'tenants', agencyId: d.agency_id, target: id, summary: `Approved deleting the data of ${d.agency_name}.` });
}
/** After a stop, or when a hold has ended, the work that was approved goes on. */
export async function resumeDeletion(o: Operator, id: string): Promise<void> { const d = await getDeletion(id); inState(d, 'stopped', 'held'); await query(`update pc_deletion set state = 'approved', problem = null where id = $1`, [id]); await consoleAudit(o, { action: 'deletion.resume', area: 'tenants', agencyId: d.agency_id, target: id, summary: `Went on deleting the data of ${d.agency_name}.` }); }
/** Nobody of a closed agency can sign in, so its written word that a hold has ended is recorded here. */
export async function endHold(...input: Parameters<typeof runEndHold>) { return operatorWork('ending', () => runEndHold(...input)); }
async function runEndHold(o: Operator, id: string, holdId: string, i: { reference: string; reason: string }): Promise<void> {
  const d = await getDeletion(id); inState(d, 'held'); const line = d.kept.find((k) => k.hold_id === holdId); if (!line) throw notFound('Legal hold');
  await query(`update o_legal_hold set released_on = $3, release_reason = $4, updated_at = $5 where agency_id = $1 and id = $2 and released_on is null`, [d.agency_id, holdId, today(), `${i.reason.trim()}. Reference ${i.reference.trim()}, recorded by ${o.user.name} (SupportSync).`, now()]);
  await query(`update pc_deletion set kept = $2 where id = $1`, [id, JSON.stringify(d.kept.filter((k) => k !== line))]);
  await consoleAudit(o, { action: 'deletion.hold_ended', area: 'tenants', agencyId: d.agency_id, target: id, summary: `Recorded that legal hold ${line.number} of ${d.agency_name} has ended.`, reason: `${i.reason.trim()}. Reference ${i.reference.trim()}` });
}

// ----- The work -----
type Db = pg.PoolClient; const quoted = (name: string) => `"${name.replace(/"/g, '""')}"`;
/** SupportSync's own books. They hold no member data and stay. */
const OWN = ['pc_deletion', 'pc_audit'];
interface Columns { table: string; columns: string[] }
const tablesOf = async (db: Db): Promise<Columns[]> => (await db.query<Columns>(`select c.relname as table, array_agg(a.attname::text) as columns from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' group by 1 order by 1`)).rows;
const COUNTED: Array<[string, string]> = [['Members', 'o_member'], ['Episodes', 'o_episode'], ['Notes', 'o_note'], ['Documents', 'o_document'], ['Appointments', 'o_calendar_event'], ['Charges', 'o_service_line'], ['Claims', 'o_claim'], ['Messages', 'msg_message'], ['Audit trail entries', 'audit_log']];
const add = (to: Record<string, number>, label: string, n: number) => { if (n) to[label] = (to[label] ?? 0) + n; };

/** Deletes what no hold keeps. Setup, plan files, reports and the audit trail stay with the held records until the last hold ends. */
async function deleteUnheld(db: Db, agencyId: string, all: Columns[], counts: Record<string, number>): Promise<void> {
  const has = new Map(all.map((t) => [t.table, t.columns])); const heldMembers = `select h.member_id::text from o_legal_hold h where h.agency_id = $1 and ${active('h')} and h.deleted_at is null and h.member_id is not null`;
  // A hold on the whole agency can cover records of every member, so their members and Episodes stay.
  const whole = Boolean((await db.query(`select 1 from o_legal_hold h where h.agency_id = $1 and ${active('h')} and h.deleted_at is null and h.member_id is null limit 1`, [agencyId])).rowCount);
  for (const def of allObjects()) {
    const table = `o_${def.key}`; const columns = has.get(table); if (!columns || def.key === 'legal_hold' || !(def.key === 'member' || def.key === 'document' || columns.includes('member_id'))) continue; if (whole && ['member', 'episode'].includes(def.key)) continue;
    const about = aboutRow(def.key); const mine = def.key === 'member' ? 'true' : `cardinality(${about.members}) > 0`;
    const keep = def.key === 'episode' ? `t.member_id::text in (${heldMembers})` : `exists (select 1 from o_legal_hold h where h.agency_id = t.agency_id and ${active('h')} and ${covers('h', about)})`;
    const gone = (await db.query<{ id: string }>(`delete from ${quoted(table)} t where t.agency_id = $1 and ${mine} and not (${keep}) returning t.id::text as id`, [agencyId])).rows.map((r) => r.id); if (!gone.length) continue;
    const label = COUNTED.find(([, t]) => t === table)?.[0]; if (label) add(counts, label, gone.length); add(counts, 'All records', gone.length);
    // What hangs on a record by its type and ID goes with it.
    for (const t of all) if (!t.table.startsWith('audit_') && t.columns.includes('agency_id') && t.columns.includes('record_id') && t.columns.includes('object')) await db.query(`delete from ${quoted(t.table)} where agency_id = $1 and object = $2 and record_id::text = any($3)`, [agencyId, def.key, gone]);
    if (def.key === 'document') for (const t of all) if (t.columns.includes('agency_id') && t.columns.includes('document_id') && !t.table.startsWith('o_')) await db.query(`delete from ${quoted(t.table)} where agency_id = $1 and document_id::text = any($2)`, [agencyId, gone]);
  }
  if (!whole) for (const t of all) if (!t.table.startsWith('o_') && !t.table.startsWith('audit_') && t.columns.includes('agency_id') && t.columns.includes('member_id')) add(counts, 'All records', (await db.query(`delete from ${quoted(t.table)} where agency_id = $1 and member_id is not null and member_id::text not in (${heldMembers})`, [agencyId])).rowCount ?? 0);
  if (has.has('data_export')) await db.query(`update data_export set state = 'expired', files = '[]' where agency_id = $1 and state = 'ready'`, [agencyId]);
}
async function keptBy(db: Db, agencyId: string, all: Columns[]): Promise<KeptLine[]> {
  const have = new Set(all.map((t) => t.table)); const holds = (await db.query<{ id: string; number: string; matter: string }>(`select h.id::text as id, h.number, h.matter from o_legal_hold h where h.agency_id = $1 and ${active('h')} and h.deleted_at is null order by h.number`, [agencyId])).rows; const out: KeptLine[] = [];
  for (const h of holds) { let n = 0; for (const def of allObjects()) if (have.has(`o_${def.key}`) && def.key !== 'legal_hold') n += (await db.query<{ n: number }>(`select count(*)::int as n from ${quoted(`o_${def.key}`)} t join o_legal_hold h on h.id = $2 where t.agency_id = $1 and ${covers('h', aboutRow(def.key))}`, [agencyId, h.id])).rows[0]!.n; out.push({ hold_id: h.id, number: h.number, matter: h.matter, records: n }); }
  return out;
}
/** Everything with this agency's key, and the accounts of people who used SupportSync for this agency only. */
async function deleteAll(db: Db, agencyId: string, all: Columns[], counts: Record<string, number>): Promise<void> {
  const keyed = all.filter((t) => t.columns.includes('agency_id') && !OWN.includes(t.table));
  const people = (await db.query<{ id: string; email: string }>(`select u.id, lower(u.email) as email from "user" u where u.id in (select user_id from membership where agency_id = $1 union select user_id from portal_account where agency_id = $1)
    and not exists (select 1 from membership m where m.user_id = u.id and m.agency_id <> $1) and not exists (select 1 from portal_account p where p.user_id = u.id and p.agency_id <> $1) and not exists (select 1 from platform_admin a where a.user_id = u.id)`, [agencyId])).rows;
  for (const [label, table] of COUNTED) if (keyed.some((t) => t.table === table)) add(counts, label, (await db.query<{ n: number }>(`select count(*)::int as n from ${quoted(table)} where agency_id = $1`, [agencyId])).rows[0]!.n);
  for (const t of keyed) add(counts, 'All records', (await db.query<{ n: number }>(`select count(*)::int as n from ${quoted(t.table)} where agency_id = $1`, [agencyId])).rows[0]!.n);
  await db.query(`delete from agency where id = $1`, [agencyId]);
  for (const t of keyed) await db.query(`delete from ${quoted(t.table)} where agency_id = $1`, [agencyId]);
  if (people.length) {
    const ids = people.map((p) => p.id); const emails = people.map((p) => p.email); await db.query(`delete from verification where value = any($1) or lower(identifier) = any($2)`, [ids, emails]); await db.query(`delete from auth_event where user_id = any($1) or lower(email) = any($2)`, [ids, emails]);
    for (const t of all) if (!t.columns.includes('agency_id') && t.columns.includes('user_id') && !t.table.startsWith('pc_') && t.table !== 'platform_admin') await db.query(`delete from ${quoted(t.table)} where user_id = any($1)`, [ids]);
    await db.query(`delete from "user" where id = any($1)`, [ids]); add(counts, 'Accounts of staff and members', ids.length);
  }
  // The proof: a table that still names the agency stops the work, and everything is as it was.
  for (const t of keyed) if ((await db.query(`select 1 from ${quoted(t.table)} where agency_id = $1 limit 1`, [agencyId])).rowCount) throw new Error(`${t.table} still holds records of the agency`);
}
async function filesIn(dir: string): Promise<string[]> { if (!(await stat(dir).catch((e: NodeJS.ErrnoException) => { if (e.code === 'ENOENT') return null; throw e; }))) return []; return (await readdir(dir, { recursive: true, withFileTypes: true })).filter((f) => f.isFile()).map((f) => path.join(f.parentPath, f.name)); }
/** Files of deleted records go; a file that any remaining row names stays. */
async function dropUnnamed(agencyId: string, all: Columns[]): Promise<number> {
  const named = new Set<string>(); for (const t of all) if (t.columns.includes('agency_id') && t.table !== 'doc_blob') for (const c of t.columns.filter((x) => /sha256/.test(x))) for (const r of (await ownerPool.query<{ s: string }>(`select distinct ${quoted(c)}::text as s from ${quoted(t.table)} where agency_id = $1 and ${quoted(c)} is not null`, [agencyId])).rows) for (const s of r.s.match(/[0-9a-f]{64}/g) ?? []) named.add(s);
  const attached = new Set((await ownerPool.query<{ k: string }>(`select storage_key as k from attachment where agency_id = $1`, [agencyId])).rows.map((r) => path.basename(r.k))); let n = 0; const [own, , , messaging] = agencyFolders(agencyId);
  for (const f of await filesIn(own!)) if (/^[0-9a-f]{64}$/.test(path.basename(f)) && !named.has(path.basename(f))) { await unlink(f); n++; }
  for (const f of await filesIn(messaging!)) if (!attached.has(path.basename(f))) { await unlink(f); n++; }
  n += await sweepFiles({ agency: agencyId });
  await ownerPool.query(`delete from doc_blob where agency_id = $1 and not (sha256 = any($2))`, [agencyId, [...named]]); return n;
}

/** Does the approved deletions. Called by the console's timer; a second server leaves one alone that is being worked on. What stopped keeps its reason. */
export async function runDeletions(): Promise<number> { let n = 0; for (const d of await query<{ id: string }>(`select id from pc_deletion where state = 'approved' order by approved_at`)) { await runDeletion(d.id); n++; } return n; }
export async function runDeletion(...input: Parameters<typeof runDeletionNow>) { return operatorWork('ending', () => runDeletionNow(...input)); }
async function runDeletionNow(id: string): Promise<void> {
  const db = await ownerPool.connect(); let d: Deletion;
  try {
    if (!(await db.query<{ ok: boolean }>(`select pg_try_advisory_lock(hashtext('pc_deletion'), hashtext($1)) as ok`, [id])).rows[0]!.ok) return;
    d = await getDeletion(id); if (d.state !== 'approved') return;
    try {
      const all = await tablesOf(db); const counts = { ...d.counts }; let kept: KeptLine[] = []; const there = Boolean((await db.query(`select 1 from agency where id = $1`, [d.agency_id])).rowCount);
      if (there) {
        await db.query('begin');
        try {
          if ((await db.query<{ status: string }>(`select status from agency where id = $1 for update`, [d.agency_id])).rows[0]!.status !== 'closed') throw new Error('The agency is not closed');
          if ((await db.query(`select 1 from o_legal_hold h where h.agency_id = $1 and ${active('h')} and h.deleted_at is null limit 1`, [d.agency_id])).rowCount) { await deleteUnheld(db, d.agency_id, all, counts); kept = await keptBy(db, d.agency_id, all); } else await deleteAll(db, d.agency_id, all, counts);
          await db.query('commit');
        } catch (e) { await db.query('rollback'); throw e; }
      }
      let files = 0; if (kept.length) files = await dropUnnamed(d.agency_id, all); else for (const dir of agencyFolders(d.agency_id)) { files += (await filesIn(dir)).length; await rm(dir, { recursive: true, force: true }); }
      if (kept.length) { await query(`update pc_deletion set state = 'held', counts = $2, files = files + $3, kept = $4 where id = $1`, [id, JSON.stringify(counts), files, JSON.stringify(kept)]); await consoleAudit(null, { action: 'deletion.held', area: 'tenants', agencyId: d.agency_id, target: id, summary: `Deleted the data of ${d.agency_name} that no legal hold keeps. ${count(kept.length, 'legal hold')} still keep records: ${kept.map((k) => k.number).join(', ')}.` }); return; }
      const providers = (await query<{ id: string; name: string; service: Service }>(`select id, name, service from pc_processor where approved_at is not null order by service, name`)).map((p): ProviderLine => ({ id: p.id, name: p.name, service: SERVICES[p.service] ?? p.service, outcome: null, on: null, reference: null, by_name: null }));
      await query(`update pc_deletion set state = 'deleted', counts = $2, files = files + $3, kept = '[]', deleted_at = $4, providers = $5 where id = $1`, [id, JSON.stringify(counts), files, now(), JSON.stringify(providers)]);
      await consoleAudit(null, { action: 'deletion.done', area: 'tenants', agencyId: d.agency_id, target: id, summary: `Deleted the data of ${d.agency_name}: ${count(counts['All records'] ?? 0, 'record')} and ${count(files, 'file')}.` });
    } catch (e) { await query(`update pc_deletion set state = 'stopped', problem = $2 where id = $1`, [id, e instanceof Error ? e.message.slice(0, 500) : 'Unknown problem']); await consoleAudit(null, { action: 'deletion.stopped', area: 'tenants', agencyId: d.agency_id, target: id, summary: `The deletion of the data of ${d.agency_name} stopped.` }); }
  } finally { await db.query(`select pg_advisory_unlock_all()`).catch(() => undefined); db.release(); }
}

// ----- Copies elsewhere, backups and the certificate -----
export async function confirmProvider(o: Operator, id: string, lineId: string, i: { outcome: 'deleted' | 'none'; on: string; reference?: string | null }): Promise<void> {
  const d = await getDeletion(id); inState(d, 'deleted'); if (i.on > today()) throw badRequest('Date confirmed: choose a day that has passed.');
  const at = d.providers.find((p) => p.id === lineId); if (!at) throw notFound('Outside service'); Object.assign(at, { outcome: i.outcome, on: i.on, reference: i.reference?.trim() || null, by_name: o.user.name });
  await query(`update pc_deletion set providers = $2 where id = $1`, [id, JSON.stringify(d.providers)]); await consoleAudit(o, { action: 'deletion.provider', area: 'tenants', agencyId: d.agency_id, target: id, summary: i.outcome === 'none' ? `${at.name} held no copy of the data of ${d.agency_name}.` : `${at.name} deleted its copy of the data of ${d.agency_name}, confirmed ${i.on}.` });
}
const addMonths = (day: string, n: number) => { const d = new Date(`${day}T12:00:00Z`); const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n + 1, 0, 12)); return new Date(Date.UTC(last.getUTCFullYear(), last.getUTCMonth(), Math.min(d.getUTCDate(), last.getUTCDate()), 12)).toISOString().slice(0, 10); };
/** The last backup with the data was made on the day of the deletion. A monthly copy made from it lives longer. */
export async function recordBackups(o: Operator, id: string, i: { days: number; months: number }): Promise<{ until: string }> {
  const d = await getDeletion(id); inState(d, 'deleted'); const from = dayIn(DEFAULT_ZONE, d.deleted_at!); const a = addDays(from, i.days); const b = i.months ? addMonths(from, i.months) : a; const until = a > b ? a : b;
  await query(`update pc_deletion set backup_days = $2, backup_months = $3, backups_until = $4 where id = $1`, [id, i.days, i.months, until]); await consoleAudit(o, { action: 'deletion.backups', area: 'tenants', agencyId: d.agency_id, target: id, summary: `The last backup with data of ${d.agency_name} expires on ${until}.` }); return { until };
}
/** The backup times recorded for the last deletion: the form starts from them. */
export async function lastBackupTimes(): Promise<{ days: number; months: number } | null> { const [r] = await query<{ days: number; months: number }>(`select backup_days as days, backup_months as months from pc_deletion where backup_days is not null order by deleted_at desc limit 1`); return r ?? null; }

export function certificateBlocks(d: Deletion): string[] { const out: string[] = []; if (d.state !== 'deleted') return ['The data is not deleted.']; const open = d.providers.filter((p) => !p.outcome); if (open.length) out.push(`Not confirmed yet: ${open.map((p) => p.name).join(', ')}.`); if (!d.backups_until) out.push('The backup period is not recorded.'); return out; }
const dayOf = (at: Date | string | null) => (at ? usDay(dayIn(DEFAULT_ZONE, new Date(at))) : 'Not recorded');
export function certificateText(d: Deletion, signer: { name: string; title: string; at: Date }): string {
  const i = d.instruction; const counted = Object.entries(d.counts).filter(([k]) => k !== 'All records');
  return [`# Certificate of data deletion`, `**${d.agency_name}**`, `SupportSync deleted the data it held for ${d.agency_name} on ${dayOf(d.deleted_at)}.`,
    `## Instruction of the agency`, `- ${CHOICES[i.choice]}`, ...(i.text ? [`- ${i.text}`] : []), `- Given by ${[i.by, i.title].filter(Boolean).join(', ') || 'the agency'} on ${dayOf(i.at)}${i.reference ? `. Reference: ${i.reference}` : ''}`, `- Final export checked by ${i.export_to ?? 'the agency'} on ${dayOf(i.export_at)}`, `- Last working day: ${usDay(i.last_day)}`,
    `## What was deleted`, ...counted.map(([k, n]) => `- ${k}: ${n.toLocaleString('en-US')}`), `- All records, with setup and history: ${(d.counts['All records'] ?? 0).toLocaleString('en-US')}`, `- Files: ${d.files.toLocaleString('en-US')}`, `- The agency’s own encryption key`,
    `## Copies at outside services`, ...(d.providers.length ? d.providers.map((p) => `- ${p.name} (${p.service}): ${p.outcome === 'none' ? `held no copy, confirmed ${usDay(p.on!)}` : `deleted, confirmed ${usDay(p.on!)}`}${p.reference ? `. Reference: ${p.reference}` : ''}`) : ['- No outside service was in use.']),
    `## Backups`, `The last backup that holds this data expires on ${usDay(d.backups_until!)}. Backups are kept for ${count(d.backup_days!, 'day')}${d.backup_months ? `, and one a month for ${count(d.backup_months, 'month')}` : ''}.`,
    `## Approved by`, `- Requested by ${d.asked_by_name} on ${dayOf(d.asked_at)}`, `- Approved by ${d.approved_by_name} on ${dayOf(d.approved_at)}`, `## Signed for SupportSync`, `**${signer.name}**`, signer.title, `Signed electronically on ${dayOf(signer.at)}`].join('\n\n').replace(/\n\n- /g, '\n- ');
}
/** The person signs with their own account, after their password, and types their own name. */
export async function signCertificate(o: Operator, id: string, i: { name: string; title: string }): Promise<void> {
  const d = await getDeletion(id); const left = certificateBlocks(d); if (left.length) throw badRequest(left.join(' ')); if (i.name.trim().toLowerCase() !== o.user.name.trim().toLowerCase()) throw badRequest(`Type your own name as it is on your account: ${o.user.name}.`);
  const at = now(); const signer = { name: o.user.name, title: i.title.trim(), at }; const pdf = Buffer.from(await textToPdf({ title: 'Certificate of data deletion', agencyName: 'SupportSync', body: certificateText(d, signer) }));
  await query(`update pc_deletion set state = 'signed', signed_at = $2, signed_by_name = $3, signed_title = $4, certificate = $5 where id = $1 and state = 'deleted'`, [id, at, signer.name, signer.title, await keepFile(null, pdf)]); await consoleAudit(o, { action: 'deletion.certificate', area: 'tenants', agencyId: d.agency_id, target: id, summary: `Signed the certificate of data deletion for ${d.agency_name}.` });
}
export async function certificatePdf(id: string): Promise<{ name: string; data: Buffer }> { const [r] = await queryAs<{ certificate: Buffer | null; agency_name: string }>('console', `select certificate, agency_name from pc_deletion where id = $1`, [id]); if (!r?.certificate) throw notFound('Certificate'); return { name: `Certificate of data deletion, ${r.agency_name}.pdf`, data: r.certificate }; }
export async function recordSent(o: Operator, id: string, i: { to: string; on: string }): Promise<void> { const d = await getDeletion(id); inState(d, 'signed'); if (i.on > today()) throw badRequest('Date sent: choose a day that has passed.'); await query(`update pc_deletion set sent_to = $2, sent_on = $3, sent_by_name = $4 where id = $1`, [id, i.to.trim(), i.on, o.user.name]); await consoleAudit(o, { action: 'deletion.sent', area: 'tenants', agencyId: d.agency_id, target: id, summary: `Sent the certificate of ${d.agency_name} to its contact.` }); }
