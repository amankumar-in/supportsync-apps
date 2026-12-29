// A person's notifications as they are shown: several about the same record are one entry with the newest on top. The bell and the page read the same list.
import { query } from '../../db/client.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';

export const NOTICE_FILTERS = ['all', 'priority', 'unread', 'mentions', 'assigned', 'approvals', 'system', 'bookmarked', 'archived', 'snoozed'] as const;
export type NoticeFilter = (typeof NOTICE_FILTERS)[number];
export interface NoticeRow { id: string; kind: string; event: string | null; severity: string | null; title: string; body: string | null; link: string | null; read_at: Date | null; snoozed_until: Date | null; archived_at: Date | null; bookmarked_at: Date | null; actor_id: string | null; created_at: Date; /** Whose it is, for this reader on the screen. */ member?: string; /** Older ones about the same record. */ more: Array<{ id: string; title: string; created_at: Date; read_at: Date | null }> }

// The record a notice is about is the one its link opens. A reminder and an arrival stand alone: each also shows by itself on the screen.
const ABOUT = `case when kind in ('reminder', 'arrival') then id::text else coalesce(substring(link from '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'), id::text) end`;
function whereOf(filter: NoticeFilter, kind?: string, from?: string, p: unknown[] = []): string {
  const where = ['agency_id = $1', 'user_id = $2', '$3::timestamptz is not null'];
  if (filter === 'archived') where.push('archived_at is not null');
  else if (filter === 'snoozed') where.push('snoozed_until > $3 and archived_at is null');
  else if (filter === 'bookmarked') where.push('bookmarked_at is not null');
  else {
    where.push('archived_at is null', '(snoozed_until is null or snoozed_until <= $3)');
    if (filter === 'unread') where.push('read_at is null');
    if (filter === 'mentions') where.push(`(kind = 'mention' or event like '%.mention')`);
    if (filter === 'assigned') where.push(`event like '%assigned'`);
    if (filter === 'approvals') where.push(`(kind = 'approval' or event like 'approval%' or event like 'template.%')`);
    if (filter === 'system') where.push(`(event like 'import.%' or event like 'integration.%' or event like 'calendar.outside' or event = 'broadcast.finished')`);
  }
  if (kind) { p.push(kind); where.push(`kind = $${p.length}`); } if (from) { p.push(from); where.push(`actor_id = $${p.length}`); }
  return where.join(' and ');
}

/** What is added to a notice when it is shown, never stored with it: a stored notice names nobody. */
type Namer = (ctx: Ctx, rows: NoticeRow[]) => Promise<void>;
const namers: Namer[] = [];
export const registerNoticeNamer = (namer: Namer): void => { namers.push(namer); };

export async function noticeList(ctx: Ctx, q: { filter?: NoticeFilter; kind?: string; from?: string; page?: number; size?: number }): Promise<{ items: NoticeRow[]; total: number; unread: number }> {
  const p: unknown[] = [ctx.agency.id, ctx.user.id, now()]; const where = whereOf(q.filter ?? 'all', q.kind, q.from, p); const size = q.size ?? 50;
  const found = `with n as (select id, kind, event, severity, title, body, link, read_at, snoozed_until, archived_at, bookmarked_at, actor_id, created_at, ${ABOUT} as about from notification where ${where})`;
  const [items, [c]] = await Promise.all([
    query<NoticeRow>(`${found}, r as (select n.*, row_number() over (partition by about order by created_at desc, id) as nr from n)
      select a.id, a.kind, a.event, a.severity, a.title, a.body, a.link, a.read_at, a.snoozed_until, a.archived_at, a.bookmarked_at, a.actor_id, a.created_at,
             coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'title', b.title, 'created_at', b.created_at, 'read_at', b.read_at) order by b.nr) from r b where b.about = a.about and b.nr between 2 and 100), '[]'::jsonb) as more
        from r a where a.nr = 1 order by a.created_at desc limit ${size} offset ${((q.page ?? 1) - 1) * size}`, p),
    query<{ total: number; unread: number }>(`${found} select count(distinct about)::int as total, count(distinct about) filter (where read_at is null)::int as unread from n`, p),
  ]);
  for (const name of namers) await name(ctx, items);
  return { items, total: c!.total, unread: c!.unread };
}
/** How many entries of the bell have something unread. */
export async function unreadNotices(ctx: Ctx): Promise<number> {
  const p: unknown[] = [ctx.agency.id, ctx.user.id, now()]; const [r] = await query<{ n: number }>(`select count(distinct ${ABOUT})::int as n from notification where ${whereOf('unread')}`, p); return r!.n;
}
