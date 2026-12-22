// The marketing screens were taken out of the product on 2026-12-22. Their tables and rows stay in the database.
// At start-up, notifications that linked to a post are archived and the permissions leave the roles. An open task to take
// down a published post stays: the post is still public, and the task holds its address. Safe to run again.
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';

export async function closeRemovedAreas(): Promise<{ notifications: number }> {
  const notifications = await query(
    `update notification set link = null, read_at = coalesce(read_at, $1), archived_at = coalesce(archived_at, $1) where link like '/marketing%' returning id`, [now()]);
  await query(
    `update role set permissions = array(select p from unnest(permissions) p where p not like 'marketing.%' and p not like 'marketing\\_%')
     where exists (select 1 from unnest(permissions) p where p like 'marketing.%' or p like 'marketing\\_%')`);
  return { notifications: notifications.length };
}
