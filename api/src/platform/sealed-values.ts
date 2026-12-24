// Values that a field keeps encrypted (FieldDef.sealed), such as a Social Security number or a claim file, the rows of files and imports (SEALED_TABLES), and addresses that are confidential: what was stored before it got this protection is sealed once, at start-up.
import { query } from '../db/client.js';
import { inAgency } from '../db/scope.js';
import { matchKey, sealValue, tagKeyReady } from '../db/tags.js';
import { tableOf } from './ddl.js';
import { apartSql } from './confidential-address.js';
import { allObjects } from './registry.js';
import { isText, sealedAs } from './sealed-fields.js';
import { inClear, SEALED_TABLES, sealedJson } from './sealed-tables.js';

const LOT = 200;
export async function sealStoredValues(): Promise<number> {
  if (!tagKeyReady()) return 0; let done = 0;
  for (const def of allObjects()) {
    const table = tableOf(def);
    for (const f of def.fields) if (!f.custom && (f.sealed || (f.apart && isText(f)))) {
      const col = `t."${f.key}"`; const where = `${inClear(col, f.type === 'json')}${f.sealed ? '' : ` and ${apartSql(f, 't')}`}`;
      for (const a of await query<{ id: string }>(`select distinct t.agency_id as id from ${table} t where ${where}`)) await inAgency(a.id, async () => {
        for (;;) {
          const rows = await query<{ id: string; value: unknown }>(`select t.id, ${col} as value from ${table} t where t.agency_id = $1 and ${where} limit ${LOT}`, [a.id]);
          for (const r of rows) {
            const match = f.sealed === true ? matchKey(a.id, f.key, String(r.value)) : null;
            await query(`update ${table} set "${f.key}" = $3${match ? `, "${f.key}__match" = $4` : ''} where id = $1 and agency_id = $2`, [r.id, a.id, sealedAs(a.id, f, r.value), ...(match ? [match] : [])]); done += 1;
          }
          if (rows.length < LOT) break;
        }
      });
    }
  }
  for (const [table, c] of Object.entries(SEALED_TABLES)) for (const [k, json] of [...(c.json ?? []).map((x) => [x, true] as const), ...(c.text ?? []).map((x) => [x, false] as const)]) {
    const where = inClear(`t."${k}"`, json);
    for (const a of await query<{ id: string }>(`select distinct t.agency_id as id from ${table} t where ${where}`)) await inAgency(a.id, async () => {
      for (;;) {
        const rows = await query<{ at: string; value: unknown }>(`select t.ctid::text as at, t."${k}" as value from ${table} t where t.agency_id = $1 and ${where} limit ${LOT}`, [a.id]);
        for (const r of rows) { await query(`update ${table} set "${k}" = $3 where ctid = $1::tid and agency_id = $2`, [r.at, a.id, json ? sealedJson(a.id, r.value) : sealValue(a.id, String(r.value))]); done += 1; }
        if (rows.length < LOT) break;
      }
    });
  }
  return done;
}
