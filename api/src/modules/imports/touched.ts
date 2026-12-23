// Whether a person changed a record after an import. Looking at it, printing it or checking it is not a change.
import { query } from '../../db/client.js';

const LOOKS = ['view', 'export', 'verify', 'print', 'download', 'disclose', 'search'];
export async function changedBy(agencyId: string, object: string, recordId: string, after: Date, ownReason = ''): Promise<string | null> {
  const [r] = await query<{ user_name: string | null }>(`select user_name from audit_log where agency_id = $1 and object = $2 and record_id::text = $3 and at > $4 and action <> all($5) and user_id is not null and user_id not in ('system', 'system-automation') and ($6 = '' or coalesce(reason, '') <> $6) order by at desc limit 1`, [agencyId, object, recordId, after, LOOKS, ownReason]); return r ? r.user_name ?? 'a person' : null;
}
