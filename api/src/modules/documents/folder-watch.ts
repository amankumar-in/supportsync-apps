// Notices about a folder, set by each person for themselves as in Box: when somebody opens, downloads, adds, comments on or
// shares a document in it. They count for everything under the folder, name no document, and go only to people who may
// open that document today.
import { assertOurs } from '../../platform/ours.js';
import { z } from 'zod';
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { ifMissing } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { notifyUsers } from '../scheduling/notify.js';
import { allFolders, getDocument } from './files.js';
import { atLeast, folderAccess, assertLevel } from './access.js';

export const WATCH_EVENTS = ['view', 'download', 'upload', 'comment', 'share'] as const;
export type WatchEvent = (typeof WATCH_EVENTS)[number];
const SAID: Record<WatchEvent, string> = { view: 'opened a document', download: 'downloaded a document', upload: 'added a document', comment: 'commented on a document', share: 'shared a document' };
/** Which entry of the audit trail is which notice. A new version counts as an upload, a print as a download. */
const OF: Record<string, WatchEvent> = { view: 'view', download: 'download', print: 'download', upload: 'upload', new_version: 'upload', comment: 'comment', share: 'share', send: 'share' };

/** Tells the people who follow the folder of this document. `by` is null for somebody outside the agency. */
export async function tellWatchers(agencyId: string, documentId: string, action: string, by: { id: string; name: string } | null): Promise<void> {
  const event = OF[action]; if (!event) return;
  const watchers = await query<{ user_id: string }>(
    `with recursive up as (select f.id, f.parent_id, 1 as depth from o_document d join o_document_folder f on f.id = d.folder_id and f.agency_id = d.agency_id where d.id = $2 and d.agency_id = $1
       union all select f.id, f.parent_id, up.depth + 1 from o_document_folder f join up on f.id = up.parent_id where f.agency_id = $1 and up.depth < 50)
     select distinct w.user_id from doc_folder_watch w join up on up.id = w.folder_id where w.agency_id = $1 and $3 = any(w.events) and w.user_id is distinct from $4`, [agencyId, documentId, event, by?.id ?? null]);
  if (!watchers.length) return;
  const link = `/documents?doc=${documentId}${event === 'comment' ? '&tab=comments' : ''}`;
  const title = `${by?.name ?? 'Someone outside the agency'} ${SAID[event]} in a folder you follow`;
  const { ctxForUser } = await import('../reports/store.js');
  for (const { user_id } of watchers) {
    const ctx = await ctxForUser(agencyId, user_id);
    // Whoever lost access to the folder or the document since then hears nothing.
    if (!ctx || !(await getDocument(ctx, documentId).catch(ifMissing(null)))) continue;
    // Paging through a document or opening it twice is one notice an hour.
    if ((await query(`select 1 from notification where agency_id = $1 and user_id = $2 and title = $3 and link = $4 and created_at > $5 limit 1`, [agencyId, user_id, title, link, new Date(now().getTime() - 3600_000)])).length) continue;
    await notifyUsers(agencyId, [user_id], { kind: 'action', title, link });
  }
}

const folder_id = z.string().uuid().describe('The folder.');
defineAction({
  name: 'read_folder_notices', title: 'See my notifications for a folder', effect: 'read', permission: ['document.view'], description: 'What this person is told about in a folder.', input: z.object({ folder_id }),
  run: async (ctx: Ctx, i) => ({ events: (await query<{ events: string[] }>(`select events from doc_folder_watch where agency_id = $1 and folder_id = $2 and user_id = $3`, [ctx.agency.id, i.folder_id, ctx.user.id]))[0]?.events ?? [] }),
});
defineAction({
  name: 'set_folder_notices', title: 'Choose my notifications for a folder', effect: 'change', permission: ['document.view'], description: 'Tells this person when documents in a folder, and in the folders under it, are opened, downloaded, added, commented on, or shared. Nothing chosen turns it off.',
  input: z.object({ folder_id, events: z.array(z.enum(WATCH_EVENTS)).describe('view, download, upload, comment, share.') }),
  run: async (ctx: Ctx, i) => {
    const level = folderAccess(ctx, await allFolders(ctx.agency.id), i.folder_id).level;
    if (!atLeast(level, 'previewer')) assertLevel(null, 'previewer', 'that folder');
    await assertOurs(ctx.agency.id, 'folder_id', 'document_folder', i.folder_id);
    if (i.events.length) await query(`insert into doc_folder_watch (agency_id, folder_id, user_id, events) values ($1,$2,$3,$4) on conflict (folder_id, user_id) do update set events = excluded.events`, [ctx.agency.id, i.folder_id, ctx.user.id, [...new Set(i.events)]]);
    else await query(`delete from doc_folder_watch where agency_id = $1 and folder_id = $2 and user_id = $3`, [ctx.agency.id, i.folder_id, ctx.user.id]);
    return { events: i.events };
  },
});
