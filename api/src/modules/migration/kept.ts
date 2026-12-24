// Why a rollback leaves a record in place: a person has worked on it since, something made here depends on it, or it was already sent.
import { an } from '../../lib/words.js';
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { tableOf } from '../../platform/ddl.js';
import { nameExpr, visibleIds } from '../../platform/engine.js';
import { allObjects, getObject } from '../../platform/registry.js';
import { keptRecord } from '../imports/rows.js';
import { changedBy } from '../imports/touched.js';
import type { Run } from './run.js';

export async function keptBecause(run: Run, r: { object: string; record_id: string; state: string }): Promise<string | null> {
  const who = await changedBy(run.agency_id, r.object, r.record_id, run.started_at); if (who) return `Changed by ${who} after the import.`; if (r.state !== 'created') return null;
  for (const o of allObjects()) for (const x of o.fields) if (x.type === 'lookup' && x.ref === r.object) {
    // Records of the same project go with it; anything made here since holds it in place.
    const [used] = await query(`select 1 from ${tableOf(o)} t where t.agency_id = $1 and t."${x.key}" = $2 and t.deleted_at is null and not exists (select 1 from mig_record m where m.agency_id = t.agency_id and m.record_id = t.id) and coalesce(t.created_by, '') not in ('system', 'system-automation') limit 1`, [run.agency_id, r.record_id]); if (used) return `Used by ${an(o.label.toLowerCase())} added after the import.`;
  }
  return null;
}

/** Records that had this ID in the system they came from, for the search at the top. Only an exact ID, and only records the person may open. */
export async function byPriorId(ctx: Ctx, object: string, q: string, not: string[]): Promise<Array<{ id: string; name: string; subtitle: string | null }>> {
  const rows = await query<{ id: string; system: string; external_id: string }>(`select distinct on (record_key) record_key as id, system, external_id from import_external_id where agency_id = $1 and object = $2 and lower(external_id) = lower($3) limit 6`, [ctx.agency.id, object, q.trim()]); for (const r of rows) r.id = await keptRecord(ctx.agency.id, object, r.id); const fresh = rows.filter((r) => !not.includes(r.id)); if (!fresh.length) return [];
  const open = await visibleIds(ctx, object, fresh.map((r) => r.id)); const out = []; for (const r of fresh) if (open.has(r.id)) out.push({ id: r.id, name: (await query<{ name: string | null }>(`select ${nameExpr(getObject(object)!)} as name from ${tableOf(object)} t where t.id = $1`, [r.id]))[0]?.name || 'Untitled', subtitle: `ID in prior system: ${r.external_id}` }); return out;
}
