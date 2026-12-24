import { query } from '../db/client.js';
import { now } from '../lib/clock.js';
import { registerDdl } from './ddl.js';
import { logFailure } from '../lib/errors.js';
import { assistantScope } from '../modules/assistant/scope.js';

registerDdl(`alter table audit_log add column if not exists restricted boolean`, `alter table audit_log add column if not exists rows integer`, `alter table audit_log add column if not exists user_role text`,
  `create index if not exists audit_user_at_idx on audit_log (agency_id, user_id, at) where restricted or rows is not null`);

/** Something that watches what is written, such as the signals for the privacy officer. It runs after the entry and never stops the work. */
type Watcher = (entry: AuditEntry) => Promise<void>;
const watchers: Watcher[] = [];
export const watchAudit = (watcher: Watcher) => { watchers.push(watcher); };

export interface AuditEntry {
  agencyId?: string | null;
  userId?: string | null;
  userName?: string | null;
  action: string;
  object?: string | null;
  recordId?: string | null;
  recordLabel?: string | null;
  summary?: string | null;
  changes?: Record<string, { from: unknown; to: unknown }> | null;
  reason?: string | null;
  ip?: string | null;
  userAgent?: string | null;
  /** The record that was opened is restricted. */
  restricted?: boolean;
  /** How many records left in a file. 'all': the whole agency's or a whole source file. Every export of more than one record says it. */
  rows?: number | 'all';
}

export async function audit(entry: AuditEntry, q: typeof query = query): Promise<void> {
  await q(
    `insert into audit_log (agency_id, user_id, user_name, at, action, object, record_id, record_label, summary, changes, reason, ip, user_agent, restricted, rows, user_role)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,
       (select r.name from membership m join role r on r.id = m.role_id where m.agency_id = $1 and m.user_id = $2 limit 1))`,
    [
      entry.agencyId ?? null, entry.userId ?? null, entry.userName && assistantScope() ? `${entry.userName} (assistant)` : entry.userName ?? null, now(), entry.action, entry.object ?? null,
      entry.recordId ?? null, entry.recordLabel ?? null, entry.summary ?? null, entry.changes ? JSON.stringify(entry.changes) : null,
      entry.reason ?? null, entry.ip ?? null, entry.userAgent ?? null, entry.restricted || null, typeof entry.rows === 'number' ? entry.rows : null,
    ],
  );
  for (const watch of watchers) await watch(entry).catch(logFailure('A check on the audit trail failed'));
}
