// "Remind me again in 10 minutes" on a calendar reminder. Precedent: Outlook's reminder window (Snooze, Dismiss).
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { notFound } from '../../lib/errors.js';
import { notifyUsers } from './notify.js';
import { ensureSchedulingTables } from './tables.js';
export async function snoozeReminder(ctx, notificationId, minutes) {
    await ensureSchedulingTables();
    const [n] = await query(`update notification set read_at = coalesce(read_at, $4) where id = $1 and agency_id = $2 and user_id = $3 and kind = 'reminder' returning title, body, link`, [notificationId, ctx.agency.id, ctx.user.id, now()]);
    if (!n)
        throw notFound('Reminder');
    const due = new Date(now().getTime() + minutes * 60_000);
    // "Starts in 10 minutes" would be wrong by then; the title already carries the time.
    await query(`insert into calendar_snooze (agency_id, user_id, title, link, due_at) values ($1,$2,$3,$4,$5)`, [ctx.agency.id, ctx.user.id, n.title, n.link, due]);
    return { due_at: due };
}
/** Called every minute: reminds again and forgets the snooze. */
export async function runSnoozed(at) {
    const rows = await query(`delete from calendar_snooze where due_at <= $1 returning agency_id, user_id, title, link`, [at]);
    for (const r of rows)
        await notifyUsers(r.agency_id, [r.user_id], { kind: 'reminder', title: r.title, link: r.link });
    return rows.length;
}
