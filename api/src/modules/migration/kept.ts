// Why a rollback leaves a record in place: a person has worked on it since, something made here depends on it, or it was already sent.
import { query } from '../../db/client.js';
import { tableOf } from '../../platform/ddl.js';
import { allObjects } from '../../platform/registry.js';
import { changedBy } from '../imports/touched.js';
import type { Run } from './run.js';

export async function keptBecause(run: Run, r: { object: string; record_id: string; state: string }): Promise<string | null> {
  const who = await changedBy(run.agency_id, r.object, r.record_id, run.started_at); if (who) return `Changed by ${who} after the import.`; if (r.state !== 'created') return null;
  for (const o of allObjects()) for (const x of o.fields) if (x.type === 'lookup' && x.ref === r.object) {
    // Records of the same project go with it; anything made here since holds it in place.
    const [used] = await query(`select 1 from ${tableOf(o)} t where t.agency_id = $1 and t."${x.key}" = $2 and t.deleted_at is null and not exists (select 1 from mig_record m where m.agency_id = t.agency_id and m.record_id = t.id) and coalesce(t.created_by, '') not in ('system', 'system-automation') limit 1`, [run.agency_id, r.record_id]); if (used) return `Used by a ${o.label.toLowerCase()} added after the import.`;
  }
  return null;
}
