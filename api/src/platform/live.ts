// What changed since the page was opened: one small question every few seconds while the page is in sight, so that counts, lists and the open
// record are never stale, and the page says who else has the record open. It answers with times and names of colleagues, never with a record.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { query } from '../db/client.js';
import { now } from '../lib/clock.js';
import { requireMember } from '../lib/context.js';
import { ifMissing } from '../lib/errors.js';
import { unreadNotices } from '../modules/messaging/notice-list.js';
import { noticeFor } from '../modules/platform-console/service.js';
import { registerDdl, tableOf } from './ddl.js';
import { objectFor, visibleIds } from './engine.js';

registerDdl(`create table if not exists record_viewer (agency_id uuid not null references agency(id) on delete cascade, user_id text not null, object text not null, record_id uuid not null, editing boolean not null default false, seen_at timestamptz not null, primary key (agency_id, user_id, object, record_id))`,
  `create index if not exists record_viewer_record_idx on record_viewer (agency_id, object, record_id)`);

/** A page asks every ten seconds; after three missed questions the person has left. */
const GONE = 35_000;
const NAME = /^[a-z_]{1,60}$/; const UUID = /^[0-9a-f-]{36}$/;

export async function liveRoutes(app: FastifyInstance) {
  app.get('/api/live', async (request) => {
    const ctx = await requireMember(request); const at = now();
    const q = z.object({ record: z.string().max(100).optional(), editing: z.enum(['1']).optional(), lists: z.string().max(300).optional() }).parse(request.query);
    const [object, id] = q.record?.split(':') ?? []; let record: string | null = null; let viewers: Array<{ id: string; name: string; editing: boolean }> = [];
    if (object && id && NAME.test(object) && UUID.test(id) && ctx.can(`${object}.view`)) {
      const def = await objectFor(ctx, object).catch(ifMissing(null));
      if (def && (await visibleIds(ctx, object, [id])).has(id)) {
        const [r] = await query<{ at: Date | null }>(`select greatest((select updated_at from ${tableOf(def)} where agency_id = $1 and id = $2), (select max(updated_at) from activity where agency_id = $1 and object = $3 and record_id = $2)) as at`, [ctx.agency.id, id, object]); record = r?.at ? new Date(r.at).toISOString() : null;
        // Somebody of SupportSync who only looks on is named in the audit trail, not here.
        if (!ctx.support) await query(`insert into record_viewer (agency_id, user_id, object, record_id, editing, seen_at) values ($1,$2,$3,$4,$5,$6) on conflict (agency_id, user_id, object, record_id) do update set editing = excluded.editing, seen_at = excluded.seen_at`, [ctx.agency.id, ctx.user.id, object, id, q.editing === '1', at]);
        viewers = await query(`select v.user_id as id, u.name, v.editing from record_viewer v join "user" u on u.id = v.user_id where v.agency_id = $1 and v.object = $2 and v.record_id = $3 and v.user_id <> $4 and v.seen_at > $5 order by u.name limit 10`, [ctx.agency.id, object, id, ctx.user.id, new Date(at.getTime() - GONE)]);
      }
    }
    const lists: Record<string, string | null> = {};
    for (const key of [...new Set((q.lists ?? '').split(',').filter((k) => NAME.test(k)))].slice(0, 5)) {
      if (!ctx.can(`${key}.view`)) continue; const def = await objectFor(ctx, key).catch(ifMissing(null)); if (!def) continue;
      const [r] = await query<{ at: Date | null }>(`select max(updated_at) as at from ${tableOf(def)} where agency_id = $1`, [ctx.agency.id]); lists[key] = r?.at ? new Date(r.at).toISOString() : null;
    }
    return { service: await noticeFor(ctx.agency.id), unread: await unreadNotices(ctx), record, viewers, lists };
  });
}
/** People who closed their page without a word are forgotten within the hour. */
export const forgetViewers = () => query(`delete from record_viewer where seen_at < $1`, [new Date(now().getTime() - 3600_000)]);
