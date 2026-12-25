import { usDays } from '../lib/words.js';
import { keepWords } from './audit-words.js';
import { afterwards, query } from '../db/client.js';
import { now } from '../lib/clock.js';
import { registerDdl } from './ddl.js';
import { logFailure } from '../lib/errors.js';
import { scopeNow } from '../db/scope.js';
import { onlyAsking } from '../lib/ask-first.js';
import { assistantScope } from '../modules/assistant/scope.js';

registerDdl(`alter table audit_log add column if not exists outcome text, add column if not exists role_name text, add column if not exists session_id text, add column if not exists device_id text, add column if not exists grant_id uuid, add column if not exists member_id uuid, add column if not exists reworded_at timestamptz`,
  `create index if not exists audit_member_idx on audit_log (agency_id, member_id, at desc) where member_id is not null`,
  `alter table audit_log add column if not exists restricted boolean`, `alter table audit_log add column if not exists rows integer`, `alter table audit_log add column if not exists device_at timestamptz`,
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
  /** Allowed unless the action says that something was refused. */
  outcome?: 'allowed' | 'refused';
  /** How many records left in a file. 'all': the whole agency's or a whole source file. Every export of more than one record says it. */
  rows?: number | 'all';
}

export async function audit(entry: AuditEntry, q: typeof query = query): Promise<void> {
  // A question whether a step is allowed opens nothing for anybody, so it leaves no line of its own.
  if (onlyAsking() && (entry.action === 'view' || entry.action === 'refused')) return;
  const at = scopeNow();
  const refused = entry.outcome === 'refused' || /refused/.test(entry.action) || entry.action === 'security_event';
  if (at?.trace) { at.trace.audited = true; if (entry.action === 'refused') at.trace.refused = true; }
  // What was refused stays in the trail, although the step it was refused in is taken back.
  if (refused) await afterwards(() => write(entry, at, query)); else await write(entry, at, q);
}
async function write(entry: AuditEntry, at: ReturnType<typeof scopeNow>, q: typeof query): Promise<void> {
  // The role and the sign-in belong to the person at work, not to a line about somebody else.
  const as = at?.as && at.user === entry.userId ? at.as : null;
  const changes = await keepWords(entry, q);
  await q(
    `insert into audit_log (agency_id, user_id, user_name, at, action, object, record_id, record_label, summary, changes, reason, ip, user_agent, restricted, rows, outcome, role_name, session_id, device_id, device_at, grant_id)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,
       case when $2::text is not null and $1::uuid is not null and $6 = 'member' then (select e.id from emergency_access e where e.agency_id = $1 and e.user_id = $2 and e.member_id::text = $7 and e.started_at <= $4 and coalesce(e.ended_at, e.expires_at) > $4 order by e.started_at desc limit 1) end)`,
    [
      entry.agencyId ?? null, entry.userId ?? null, entry.userName && assistantScope() ? `${entry.userName} (assistant)` : entry.userName ?? null, now(), entry.action, entry.object ?? null,
      entry.recordId ?? null, entry.recordLabel ?? null, entry.summary ? usDays(entry.summary) : null, changes ? JSON.stringify(changes) : null,
      as?.support && !entry.reason?.startsWith('Support access') ? [`Support access ${as.support}`, entry.reason].filter(Boolean).join('. ') : entry.reason ?? null, entry.ip ?? null, entry.userAgent ?? null, entry.restricted || null, typeof entry.rows === 'number' ? entry.rows : null,
      entry.outcome ?? (/refused/.test(entry.action) ? 'refused' : 'allowed'), as?.role ?? null, as?.session ?? null, as?.device ?? null, as?.clock ?? null,
    ],
  );
  for (const watch of watchers) await watch(entry).catch(logFailure('A check on the audit trail failed'));
}
