// Creates and extends the tables behind record types. Only ever adds (tables, columns, indexes);
// nothing is dropped or retyped here, so start-up can never lose data.
import { AGENCY_DAY_SQL } from '../lib/agency-date.js';
import { query } from '../db/client.js';
import { LOCKS } from '../db/locks.js';
import { protectTables } from '../db/isolation.js';
import { asOwner } from '../db/scope.js';
import { allObjects } from './registry.js';
import type { FieldDef, ObjectDef } from './types.js';

export const tableOf = (def: ObjectDef | string) => `o_${typeof def === 'string' ? def : def.key}`;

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
export const syncObjectTables = (): Promise<void> => asOwner(async () => { await makeTables(); await protectTables(); });
/** The server says that all its tables are made. A module that is loaded later and names a new one is refused, instead of failing at its first use. */
export const tablesDone = (): void => { made = true; };

/** Two servers that start together must not replace a function or view at the same moment: the second one waits. */
const alone = (statement: string) => query(`select pg_advisory_xact_lock(${LOCKS['functions and views']}); ${statement}`);

async function makeTables(): Promise<void> {
  await query(`create extension if not exists pg_trgm`);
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
      await query(`alter table ${table} add column if not exists "${field.key}" ${sqlType(field)}`);
      if (field.type === 'lookup') {
        await query(`create index if not exists ${table}_${field.key}_idx on ${table} (agency_id, "${field.key}")`);
      }
    }
    await query(`create index if not exists ${table}_agency_idx on ${table} (agency_id, created_at desc)`);
  }
  for (const statement of extraDdl) await alone(statement);
  for (const make of extraSteps) await make();
}
