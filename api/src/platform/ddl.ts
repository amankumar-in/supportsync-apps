// Creates and extends the tables behind record types. Only ever adds (tables, columns, indexes);
// nothing is dropped or retyped here, so start-up can never lose data.
import { alwaysSealed, onlySealedSql } from './sealed-tables.js';
import { fileTables, FILE_GONE_DDL, onlyFilesSql } from './file-columns.js';
import { PROGRAM_FUNCTIONS } from './program-name.js';
import { RESTRICTED_CARE } from './restricted-care.js';
import { AGENCY_DAY_SQL } from '../lib/agency-date.js';
import { query } from '../db/client.js';
import { ownerPool } from '../db/owner.js';
import { LOCKS } from '../db/locks.js';
import { protectTables } from '../db/isolation.js';
import { openLedger } from '../db/schema-made.js';
import { asOwner } from '../db/scope.js';
import { TAG_CHILDREN, TAG_RECORDS, TAG_FUNCTIONS, sealingSql, type SealedColumns } from '../db/tags.js';
import { allObjects } from './registry.js';
import type { FieldDef, ObjectDef } from './types.js';

export const tableOf = (def: ObjectDef | string) => `o_${typeof def === 'string' ? def : def.key}`;

/** Texts of a tagged record that stay readable in the database, because work counts or joins with them: keys, checksums and IDs, never what somebody wrote. */
const PLAIN = new Set(['form_key', 'form_name', 'language', 'signature_request_id', 'content_hash', 'words_hash', 'link_token_hash', 'service_code', 'modifiers', 'appointment_id', 'visit_id', 'author_role', 'author_classification',
  'linked_object', 'linked_id', 'external_address', 'merged_into_id', 'mime', 'extension', 'sha256', 'current_version_id', 'source', 'signature_status', 'trashed_from_folder', 'consent_status', 'series_id', 'network_ref', 'source_system', 'external_id']);
/** Which columns of a tagged record are sealed: all its texts, lists of words and JSON. Dates, numbers, links and choices are not. */
export function sealedColumns(def: ObjectDef): SealedColumns {
  const of = (...types: string[]) => def.fields.filter((f) => !f.custom && !f.sql && !PLAIN.has(f.key) && !def.unsealed?.includes(f.key) && types.includes(f.type)).map((f) => f.key);
  return { text: of('text', 'textarea', 'richtext', 'email', 'phone', 'url'), json: [...of('json'), 'custom'], lists: of('tags') };
}

export function sqlType(field: FieldDef): string {
  switch (field.type) {
    case 'number':
    case 'currency':
    case 'percent':
      return 'numeric';
    case 'date':
      return 'date';
    case 'datetime':
      return 'timestamptz';
    case 'time':
      return 'time';
    case 'boolean':
      return 'boolean';
    case 'multipicklist':
    case 'tags':
      return 'text[]';
    case 'lookup':
      return 'uuid';
    case 'json':
      return 'jsonb';
    default:
      return 'text';
  }
}

let made = false;
const inTime = (what: string) => { if (made) throw new Error(`The tables are already made, so this one would be missing until the next start: ${what.slice(0, 120)}. Import the module in app.ts or objects/index.ts.`); };
const extraDdl: string[] = [];
/** Modules that need a table of their own (not a record type) register its "create table if not exists" here. */
export function registerDdl(...statements: string[]): void {
  if (statements[0]) inTime(statements[0]);
  extraDdl.push(...statements);
}

const extraSteps: Array<() => Promise<void>> = [];
/** The same for a module whose tables need more than a list of statements. Runs at start-up, after the statements. */
export function registerTables(make: () => Promise<void>): void { inTime(make.name || 'registerTables'); extraSteps.push(make); }

/** Makes what is missing with the account that owns the tables, then puts the agency rule on every new one (db/isolation.ts). */
export const syncObjectTables = (): Promise<{ changed: boolean }> => asOwner(async () => {
  // One server at a time, start to end: two that start together each change the same rows in their one-time steps and lock each other out.
  // This connection only holds the lock; the work goes through the others. It is the owner's: on a new database the limited account is made by this work.
  const lock = await ownerPool.connect();
  try { await lock.query(`select pg_advisory_lock($1)`, [LOCKS['tables at start-up']]); 
    const ledger = await openLedger(); await asOwner(makeTables, ledger.skips); if (ledger.ran()) await protectTables(); await ledger.finish(); return { changed: ledger.ran() > 0 }; }
  finally { await lock.query(`select pg_advisory_unlock_all()`).catch(() => undefined); lock.release(); }
});
/** The server says that all its tables are made. A module that is loaded later and names a new one is refused, instead of failing at its first use. */
export const tablesDone = (): void => { made = true; };

/** Two servers that start together must not replace a function or view at the same moment: the second one waits. */
const alone = (statement: string) => query(`select pg_advisory_xact_lock(${LOCKS['functions and views']}); ${statement}`);

async function makeTables(): Promise<void> {
  await query(`create extension if not exists pg_trgm`);
  await query(`create extension if not exists fuzzystrmatch`); // Names that sound the same (dmetaphone), for the search.
  await alone(AGENCY_DAY_SQL);
  await query(`create table if not exists counter (agency_id uuid not null, key text not null, value bigint not null default 0, primary key (agency_id, key))`);
  // Things done once per agency (or once per agency and day), whichever server gets there first.
  await query(`create table if not exists startup_step (key text not null, agency_id uuid not null references agency(id) on delete cascade, done_at timestamptz not null default now(), primary key (key, agency_id))`);
  for (const def of allObjects()) {
    const table = tableOf(def);
    await query(`create table if not exists ${table} (
      id uuid primary key default gen_random_uuid(),
      agency_id uuid not null references agency(id) on delete cascade,
      owner_id text,
      custom jsonb not null default '{}',
      created_at timestamptz not null default now(),
      created_by text,
      updated_at timestamptz not null default now(),
      updated_by text,
      deleted_at timestamptz
    )`);
    for (const field of def.fields) {
      if (field.sql) continue; // worked out when read
      await query(`alter table ${table} add column if not exists "${field.key}" ${sqlType(field)}`);
      if (field.sealed === true) await query(`alter table ${table} add column if not exists "${field.key}__match" text; create index if not exists ${table}_${field.key}_match_idx on ${table} (agency_id, "${field.key}__match") where "${field.key}__match" is not null`);
      if (field.type === 'lookup') {
        await query(`create index if not exists ${table}_${field.key}_idx on ${table} (agency_id, "${field.key}")`);
      }
    }
    await query(`create index if not exists ${table}_agency_idx on ${table} (agency_id, created_at desc)`);
    await query(`create index if not exists ${table}_changed_idx on ${table} (agency_id, updated_at desc)`); // The newest change in a list (platform/live.ts).
  }
  // A view comes after every table: which module is loaded first must not decide whether a new database starts.
  const view = (s: string) => /^\s*create or replace view/i.test(s);
  for (const statement of [...extraDdl.filter((s) => !view(s)), ...extraDdl.filter(view)]) await alone(statement);
  for (const make of extraSteps) await make();
  await alone(TAG_FUNCTIONS); if ((await query<{ t: string | null }>(`select to_regclass('public.o_program')::text as t`))[0]!.t) await alone(PROGRAM_FUNCTIONS);
  for (const def of allObjects()) if (def.fields.some((f) => f.key === 'sensitive_tags')) {
    const table = tableOf(def);
    // A column that follows another by itself, so that nobody has to keep it: a lead has a member only after it became one.
    if (def.memberFrom !== undefined) await alone(`alter table ${table} add column if not exists member_id uuid generated always as (${def.memberFrom ? `"${def.memberFrom}"` : 'null::uuid'}) stored`);
    await alone(sealingSql(table, sealedColumns(def), def.restrictedField ?? (def.fields.some((f) => f.key === 'sensitive') ? 'sensitive' : null)));
    await query(`create index if not exists ${table}_tagged_idx on ${table} (agency_id, member_id) where sensitive_tags is not null`);
  }
  if ((await query<{ n: number }>(`select count(*)::int as n from pg_attribute where attrelid in (to_regclass('public.o_episode'), to_regclass('public.o_care_team_member')) and attname = 'sensitive_tags' and not attisdropped`))[0]!.n === 2) await alone(RESTRICTED_CARE);
  // A tool that loads only some modules has only their tables; the test of tagged records checks that the whole server has them all.
  const tables = new Set((await query<{ t: string }>(`select relname as t from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r', 'p')`)).map((r) => r.t)); const there = (table: string) => tables.has(table);
  for (const [table, c] of Object.entries(TAG_CHILDREN)) {
    if (!(there(table)) || !(there(c.parent))) continue;
    await alone(`alter table ${table} add column if not exists sensitive_tags text[], add column if not exists member_of_tags uuid, add column if not exists record_of_tags uuid; ${sealingSql(table, c, null)}
      drop trigger if exists tags_from_parent on ${table}; create trigger tags_from_parent before insert or update of ${c.by} on ${table} for each row execute function tags_from_parent('${c.parent}', '${c.by}');
      drop trigger if exists tags_to_${table} on ${c.parent}; create trigger tags_to_${table} after update of sensitive_tags, member_id on ${c.parent} for each row when (old.sensitive_tags is distinct from new.sensitive_tags or (new.sensitive_tags is not null and old.member_id is distinct from new.member_id)) execute function tags_to_children('${table}', '${c.by}');`);
  }
  for (const [table, c] of Object.entries(TAG_RECORDS)) if (there(table)) await alone(`alter table ${table} add column if not exists sensitive_tags text[], add column if not exists member_of_tags uuid, add column if not exists record_of_tags uuid; ${sealingSql(table, c, null)}
    drop trigger if exists tags_from_record on ${table}; create trigger tags_from_record before insert or update on ${table} for each row execute function tags_from_record('${c.object}', '${c.id}');`);
  // A file is refused in every column that holds the reference to one, and removed from the store when its row is.
  for (const s of FILE_GONE_DDL) await alone(s);
  for (const [table, c] of fileTables()) if (there(table)) await alone(onlyFilesSql(table, c));
  // What is stored encrypted on every row is refused in clear.
  for (const [table, c] of alwaysSealed()) if (there(table)) await alone(onlySealedSql(table, c));
  // When a tagged record goes to another member (two files of one person joined, or apart again), the words kept about it go along.
  const about: string[] = []; for (const [table, c] of Object.entries(TAG_RECORDS)) if (there(table)) about.push(table, c.object, c.id);
  if (about.length) for (const def of allObjects()) if (def.fields.some((f) => f.key === 'sensitive_tags')) {
    const table = tableOf(def); await alone(`drop trigger if exists tags_to_records on ${table}; create trigger tags_to_records after update of member_id on ${table} for each row when (new.sensitive_tags is not null and old.member_id is distinct from new.member_id) execute function tags_to_records('${def.key}', ${about.map((a) => `'${a}'`).join(', ')});`);
  }
  // The audit trail stays readable for everyone who may read it: who, when and which fields, without what stood in them.
  await alone(`alter table audit_log add column if not exists sealed_changes jsonb; drop trigger if exists zz_seal on audit_log; create trigger zz_seal before insert or update of changes, record_label on audit_log for each row execute function seal_audit();`);
}
