// Everything that happened with a lead, contact, organization or opportunity in one list, and above it what is planned: entries people
// logged, tasks, meetings, and messages. Each part is read with the rights of the person who looks.
import { query } from '../../db/client.js';
import { agencyToday } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { listRecords, visibleIds } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { CRM_OBJECTS, mayClear, readable } from './contact-log.js';

type Entry = Record<string, unknown> & { id: string; occurred_at: Date | string };
export interface Planned { kind: 'task' | 'meeting'; id: string; subject: string; at: string | null; all_day: boolean; overdue: boolean; person: string | null; link: string }

const iso = (v: unknown) => (v ? new Date(v as string).toISOString() : null); const day = (v: unknown) => (v ? iso(v)!.slice(0, 10) : null);
const TASK_LINK: Record<string, string> = { lead: 'lead_id', contact: 'contact_id', organization: 'organization_id', opportunity: 'opportunity_id' };

export async function crmTimeline(ctx: Ctx, object: string, id: string, most = 500): Promise<{ entries: Entry[]; upcoming: Planned[] }> {
  if (!CRM_OBJECTS.includes(object)) return { entries: [], upcoming: [] };
  // An organization's page also tells what happened with its people and its opportunities.
  const parts: Array<{ object: string; id: string; name: string | null }> = [{ object, id, name: null }];
  if (object === 'organization') {
    for (const [key, name] of [['contact', `concat_ws(' ', first_name, last_name)`], ['opportunity', 'name']] as const) {
      const rows = await query<{ id: string; name: string }>(`select id, ${name} as name from o_${key} where agency_id = $1 and organization_id = $2 and deleted_at is null order by updated_at desc limit 200`, [ctx.agency.id, id]);
      const seen = ctx.can(`${key}.view`) ? await visibleIds(ctx, key, rows.map((r) => r.id)) : new Set<string>();
      parts.push(...rows.filter((r) => seen.has(r.id)).map((r) => ({ object: key, ...r })));
    }
  }
  const may = await mayClear(ctx); const ids = parts.map((p) => p.id); const nameOf = new Map(parts.map((p) => [p.id, p]));
  const logged = await query<Entry & { record_id: string; object: string }>(
    `select a.id, a.type, a.subject, a.body, a.meta, a.pinned, a.occurred_at, a.user_id, u.name as user_name, a.created_at, a.updated_at, a.object, a.record_id,
            (select jsonb_agg(jsonb_build_object('object', l.object, 'id', l.record_id)) from activity_link l where l.activity_id = a.id) as also
       from activity a left join "user" u on u.id = a.user_id
      where a.agency_id = $1 and a.deleted_at is null and a.parent_id is null and ((a.object = any($2) and a.record_id = any($3::uuid[])) or a.id in (select activity_id from activity_link where agency_id = $1 and record_id = any($3::uuid[])))
      order by a.pinned desc, a.occurred_at desc limit $4`, [ctx.agency.id, [...new Set(parts.map((p) => p.object))], ids, most]);
  const entries: Entry[] = logged.map(({ record_id, object: from, ...e }) => {
    const at = nameOf.get(record_id); const elsewhere = record_id !== id;
    return readable(ctx, may, { ...e, pinned: elsewhere ? false : e.pinned, meta: { ...(e.meta as object ?? {}), ...(elsewhere ? { from: at?.name ?? null, from_link: `/o/${from}/${record_id}`, elsewhere: true } : {}) } }) as Entry;
  });
  const upcoming: Planned[] = []; const today = agencyToday(ctx); const people = new Map<string, string>();
  const related = (kind: string, verb: string, rid: string, at: string, by: string | null, text: string, link: string, extra: object = {}): Entry => ({ id: `${kind}:${rid}`, type: 'related', subject: null, body: null, pinned: false, occurred_at: at, user_id: null, user_name: by, created_at: at, updated_at: at, meta: { related: true, kind, verb, text, link, ...extra } });
  const labels = (r: RecordRow, k: string) => (r._labels as Record<string, string> | undefined)?.[k] ?? people.get(String(r[k])) ?? null;

  // What is linked to the record, or to one of the people and opportunities that stand under it: a demo is booked with a contact and belongs to the organization too.
  const linked = async (key: 'task' | 'calendar_event', sort: string, pageSize: number) => {
    const found = new Map<string, RecordRow>();
    for (const of of new Set(parts.map((p) => p.object))) {
      const { records } = await listRecords(ctx, key, { filters: [{ field: TASK_LINK[of]!, op: 'in', value: parts.filter((p) => p.object === of).map((p) => p.id) }], sort: [{ field: sort, dir: 'desc' }], pageSize });
      for (const r of records) found.set(r.id, r);
    }
    return [...found.values()];
  };
  if (ctx.can('task.view')) {
    const records = await linked('task', 'updated_at', 200);
    for (const t of records) {
      if (t.status === 'done') { if (t.completed_at) entries.push(related('task', 'finished a task', t.id, iso(t.completed_at)!, labels(t, 'completed_by'), String(t.subject), `/o/task/${t.id}`)); }
      else if (t.status !== 'cancelled') { const due = day(t.due_date); upcoming.push({ kind: 'task', id: t.id, subject: String(t.subject), at: due, all_day: true, overdue: Boolean(due && due < today), person: labels(t, 'assignee_id'), link: `/o/task/${t.id}` }); }
    }
  }
  if (ctx.can('calendar_event.view')) {
    const records = await linked('calendar_event', 'start_at', 100);
    for (const e of records) {
      const over = new Date(String(e.end_at ?? e.start_at)) < now(); const off = String(e.status).startsWith('cancel');
      if (!over && !off) upcoming.push({ kind: 'meeting', id: e.id, subject: String(e.title), at: iso(e.start_at), all_day: e.all_day === true, overdue: false, person: labels(e, 'staff_id'), link: `/o/calendar_event/${e.id}` });
      else entries.push(related('calendar_event', off ? 'Canceled' : e.status === 'no_show' ? 'Missed' : 'Held', e.id, iso(off ? e.cancelled_at ?? e.start_at : e.start_at)!, labels(e, 'staff_id'), String(e.title), `/o/calendar_event/${e.id}`, { when: iso(e.start_at) }));
    }
  }
  if (ctx.can('conversation.view') && ['lead', 'contact', 'organization'].includes(object)) {
    const { listThreads } = await import('../messaging/service.js');
    const { threads } = await listThreads(ctx, { linkedObject: object, linkedId: id, pageSize: 50 });
    if (threads.length) {
      const messages = await query<{ id: string; thread_id: string; direction: string; channel: string; subject: string | null; body: string; author_name: string | null; created_at: Date; sent_at: Date | null }>(
        `select id, thread_id, direction, channel, subject, left(body, 400) as body, author_name, created_at, sent_at from msg_message where agency_id = $1 and thread_id = any($2::uuid[]) and deleted_at is null and direction in ('in', 'out') and scheduled_at is null order by created_at desc limit 200`, [ctx.agency.id, threads.map((t) => t.id)]);
      // A message the software noted here itself (an automatic one) stands in the list once.
      for (const m of messages) entries.push(related('message', m.channel === 'call' ? (m.direction === 'in' ? 'called us' : 'logged a call') : m.channel === 'fax' || m.channel === 'voicemail' ? `sent a ${m.channel}` : m.direction === 'in' ? 'wrote' : `sent ${m.channel === 'sms' ? 'a text' : m.channel === 'email' ? 'an email' : 'a message'}`, m.id, iso(m.sent_at ?? m.created_at)!, m.author_name, m.subject || m.body, `/inbox?c=${m.thread_id}`, { channel: m.channel, thread: m.thread_id, incoming: m.direction === 'in', body: m.subject ? m.body : null }));
    }
  }
  entries.sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || new Date(b.occurred_at).getTime() - new Date(a.occurred_at).getTime());
  upcoming.sort((a, b) => (a.at ?? '9999').localeCompare(b.at ?? '9999'));
  return { entries, upcoming };
}
