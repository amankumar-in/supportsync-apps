// Tables beside the record types that hold numbers and details of members as somebody sent them: the rows of a plan's file, of an import, a card that was read, the two records of a merge.
// They are stored encrypted like the fields of a record (FieldDef.sealed), whoever writes them: the database refuses such a value in clear. Reading opens them by itself (db/tags.ts, `openAnswers`).
// A question to the database can still ask whether there is a value, and nothing else. What it must find or count needs a column of its own.
import { sealValue } from '../db/tags.js';
import { tableOf } from './ddl.js';
import { allObjects } from './registry.js';

export interface SealedTable { json?: string[]; text?: string[]; /** Those found by a key beside them (`<column>__match`). */ keyed?: string[] }
export const SEALED_TABLES: Record<string, SealedTable> = {
  exchange_file_row: { json: ['raw', 'values', 'extras', 'overrides', 'problems', 'candidates', 'change_cells'] },
  exchange_plan_value: { text: ['value'] },
  exchange_value_change: { json: ['ours', 'plan'] },
  card_scan: { json: ['reading', 'saved'] },
  import_row: { json: ['raw', 'fixes', 'candidates', 'before', 'saved'] },
  mig_file: { json: ['profile'] },
  merge_log: { json: ['master_before'] },
  eligibility_message: { text: ['content'] },
};
/** JSON in the form it is stored in, inside a larger value. What holds nothing stays readable, so that a question can ask for it. */
export function sealedObject(agencyId: string, value: unknown): unknown {
  if (value === null || value === undefined) return null; const text = JSON.stringify(value); return text === '{}' || text === '[]' ? value : { sealed: sealValue(agencyId, text, 'j') };
}
/** The same as a parameter of a question. */
export const sealedJson = (agencyId: string, value: unknown): string | null => { const v = sealedObject(agencyId, value); return v === null ? null : JSON.stringify(v); };

/** Every column that is stored encrypted on every row, by table. */
export function alwaysSealed(): Map<string, Required<SealedTable>> {
  const out = new Map<string, Required<SealedTable>>();
  for (const def of allObjects()) { const all = def.fields.filter((f) => f.sealed && !f.custom); if (all.length) out.set(tableOf(def), { json: all.filter((f) => f.type === 'json').map((f) => f.key), text: all.filter((f) => f.type !== 'json').map((f) => f.key), keyed: all.filter((f) => f.sealed === true).map((f) => f.key) }); }
  for (const [table, c] of Object.entries(SEALED_TABLES)) out.set(table, { json: c.json ?? [], text: c.text ?? [], keyed: [] });
  return out;
}
/** Which values of a column are in clear. `col` is the column with its table. */
export const inClear = (col: string, json: boolean): string => (json ? `(${col} is not null and jsonb_typeof(${col}) <> 'null' and ${col}::text not in ('{}', '[]') and not (jsonb_typeof(${col}) = 'object' and ${col} ? 'sealed') and not (jsonb_typeof(${col}) = 'array' and ${col}->>0 like '{{sealed1:%') and not (jsonb_typeof(${col}) = 'string' and ${col} #>> '{}' like '{{sealed1:%'))` : `(${col} is not null and ${col} <> '' and ${col} not like '{{sealed1:%')`);
export const ONLY_SEALED = 'zzz_only_sealed';
/** The database refuses such a value in clear, whichever code writes it. A value from before that stays as it is until the start-up step has sealed it. A number that is removed takes its key with it. */
export function onlySealedSql(table: string, c: Required<SealedTable>): string {
  const all = [...c.json.map((k) => [k, true] as const), ...c.text.map((k) => [k, false] as const)];
  const checks = all.map(([k, json]) => `if ${inClear(`new."${k}"`, json)} and (tg_op = 'INSERT' or new."${k}" is distinct from old."${k}") then raise exception '${table}.${k} must be stored encrypted' using errcode = 'SS003'; end if;`).concat(c.keyed.map((k) => `if new."${k}" is null then new."${k}__match" := null; end if;`));
  // The name puts it behind the trigger that seals a tagged row.
  return `create or replace function "only_sealed_${table}"() returns trigger language plpgsql as $f$ begin ${checks.join(' ')} return new; end $f$;
    drop trigger if exists ${ONLY_SEALED} on "${table}"; create trigger ${ONLY_SEALED} before insert or update on "${table}" for each row execute function "only_sealed_${table}"();`;
}
