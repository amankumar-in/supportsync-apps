// Values that a field keeps encrypted (FieldDef.sealed), such as a Social Security number: what was stored before the field got this protection is sealed once, at start-up.
import { query } from '../db/client.js';
import { inAgency } from '../db/scope.js';
import { matchKey, sealValue, tagKeyReady } from '../db/tags.js';
import { tableOf } from './ddl.js';
import { allObjects } from './registry.js';

export async function sealStoredValues(): Promise<number> {
  if (!tagKeyReady()) return 0; let done = 0;
  for (const def of allObjects()) for (const f of def.fields) if (f.sealed) {
    const table = tableOf(def);
    for (const a of await query<{ id: string }>(`select distinct agency_id as id from ${table} where "${f.key}" is not null and "${f.key}__match" is null`)) await inAgency(a.id, async () => {
      for (const r of await query<{ id: string; value: string }>(`select id, "${f.key}" as value from ${table} where agency_id = $1 and "${f.key}" is not null and "${f.key}__match" is null`, [a.id])) {
        await query(`update ${table} set "${f.key}" = $3, "${f.key}__match" = $4 where id = $1 and agency_id = $2`, [r.id, a.id, sealValue(a.id, r.value), matchKey(a.id, f.key, r.value)]); done += 1;
      }
    });
  }
  return done;
}
