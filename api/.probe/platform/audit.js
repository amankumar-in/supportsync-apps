import { query } from '../db/client.js';
import { now } from '../lib/clock.js';
import { assistantScope } from '../modules/assistant/scope.js';
export async function audit(entry, q = query) {
    await q(`insert into audit_log (agency_id, user_id, user_name, at, action, object, record_id, record_label, summary, changes, reason, ip, user_agent)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`, [
        entry.agencyId ?? null, entry.userId ?? null, entry.userName && assistantScope() ? `${entry.userName} (assistant)` : entry.userName ?? null, now(), entry.action, entry.object ?? null,
        entry.recordId ?? null, entry.recordLabel ?? null, entry.summary ?? null, entry.changes ? JSON.stringify(entry.changes) : null,
        entry.reason ?? null, entry.ip ?? null, entry.userAgent ?? null,
    ]);
}
