// A text or email of a workflow or automation rule, once delivered, stands on the timeline of a lead or partner contact.
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import { onDelivered } from '../messaging/sender.js';

/** What was sent without anybody pressing Send stands on the timeline. It is not a contact by staff: the first response is still owed. */
onDelivered(async (event) => {
  await query(
    `insert into activity (agency_id, object, record_id, type, subject, body, meta, pinned, occurred_at, user_id, created_at, updated_at)
     select agency_id, meta->>'person_object', (meta->>'person_id')::uuid, channel, coalesce(meta->>'staff_subject', 'Automatic text message'), meta->>'staff_body', jsonb_build_object('automatic', true, 'outbox_id', id), false, $2, null, $2, $2
       from outbox_message o where id = $1 and kind = 'workflow_notice' and meta->>'person_object' in ('lead', 'contact') and not exists (select 1 from activity a where a.agency_id = o.agency_id and a.meta->>'outbox_id' = o.id::text)`, [event.outboxId, now()]);
});
