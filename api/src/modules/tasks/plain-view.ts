// What a role without clinical records reads of work about a member: that it is there, never what it says about their care.
// The words stay with whoever does the task or made it.
import { query } from '../../db/client.js';
import type { Ctx } from '../../lib/context.js';
import { alarmSql, CALL_CARE_TEAM, CRISIS, isAlarm, readsAlarms } from '../../platform/alarm.js';
import { registerChangeRule, registerTitles } from '../../platform/change-gate.js';
import { registerPresenter, registerWordCover } from '../../platform/engine.js';

/** Where the words of a task are about money, dates or calling, or were typed by a person. Every other source writes what the care is. */
const PLAIN_SOURCES = new Set(['', 'person', 'automation', 'Billing', 'Authorization', 'authorization', 'Referrals', 'Calendar']);
const NEUTRAL = 'Clinical task';

/** What this person reads in place of the words of a task, or null where they read them as they are. */
function stands(ctx: Ctx, t: { member_id?: unknown; assignee_id?: unknown; created_by?: unknown; source?: unknown; source_key?: unknown }): { subject: string | null } | null {
  // A danger to somebody is never one more clinical task: it says what to do, whoever holds it.
  if (isAlarm(t)) return readsAlarms(ctx) ? null : { subject: t.source === CRISIS ? CALL_CARE_TEAM : null };
  if (ctx.can('note.view') || !t.member_id || t.assignee_id === ctx.user.id || t.created_by === ctx.user.id || PLAIN_SOURCES.has(String(t.source ?? ''))) return null;
  return { subject: NEUTRAL };
}
registerPresenter('task', async (ctx, records) => {
  for (const r of records) {
    const instead = stands(ctx, r); if (!instead) continue;
    if (instead.subject) for (const key of ['subject', '_name'] as const) if (r[key]) r[key] = instead.subject;
    for (const key of ['description', 'description_rich', 'checklist', 'outcome', 'cancel_reason'] as const) if (r[key]) r[key] = null;
  }
});
/** The same words for a filter, a sort order and a search. */
const cover = (words: 'subject' | 'rest') => (ctx: Ctx, column: string, alias: string): string => {
  const me = /^[\w-]+$/.test(ctx.user.id) ? ctx.user.id : '';
  const alarm = readsAlarms(ctx) ? '' : words === 'subject' ? `when ${alias}.source = '${CRISIS}' then '${CALL_CARE_TEAM}' ` : `when ${alarmSql(alias)} then null `;
  const clinical = ctx.can('note.view') ? '' : `when ${alias}.member_id is not null and ${alias}.assignee_id is distinct from '${me}' and ${alias}.created_by is distinct from '${me}' and coalesce(${alias}.source, '') not in (${[...PLAIN_SOURCES].map((s) => `'${s}'`).join(', ')}) and not ${alarmSql(alias)} then ${words === 'subject' ? `'${NEUTRAL}'` : 'null'} `;
  return alarm || clinical ? `(case ${alarm}${clinical}else ${column} end)` : column;
};
registerWordCover('task', 'subject', cover('subject'));
for (const field of ['description', 'outcome', 'cancel_reason']) registerWordCover('task', field, cover('rest'));

/** Which of these tasks this person does not read the words of, with what stands in their place. */
export async function hiddenTasks(ctx: Ctx, ids: string[]): Promise<Map<string, string>> {
  if (!ids.length || (ctx.can('note.view') && readsAlarms(ctx))) return new Map();
  const rows = await query<{ id: string; member_id: string | null; assignee_id: string | null; created_by: string | null; source: string | null; source_key: string | null }>(`select id, member_id, assignee_id, created_by, source, source_key from o_task where agency_id = $1 and id::text = any($2::text[])`, [ctx.agency.id, ids]);
  return new Map(rows.flatMap((r) => { const instead = stands(ctx, r); return instead ? [[r.id, instead.subject ?? NEUTRAL] as const] : []; }));
}
/** The same in SQL, for the ID kept in an entry of the audit trail. */
const hiddenSql = (ctx: Ctx, id: string): string | null => {
  const me = /^[\w-]+$/.test(ctx.user.id) ? ctx.user.id : '';
  const parts = [readsAlarms(ctx) ? null : alarmSql('wt'), ctx.can('note.view') ? null : `(wt.member_id is not null and wt.assignee_id is distinct from '${me}' and wt.created_by is distinct from '${me}' and coalesce(wt.source, '') not in (${[...PLAIN_SOURCES].map((s) => `'${s}'`).join(', ')}))`].filter(Boolean);
  return parts.length ? `exists (select 1 from o_task wt where wt.id::text = ${id}::text and (${parts.join(' or ')}))` : null;
};
registerTitles('task', hiddenTasks, hiddenSql);
/** A search matches the words of a task, so those a person may not read are not found by it either. */
export async function wordsFindable(ctx: Ctx, ids: string[]): Promise<Set<string>> {
  const hidden = await hiddenTasks(ctx, ids); return new Set(ids.filter((id) => !hidden.has(id)));
}
/** In the history of a task the old and new words are hidden as on the task itself. */
registerChangeRule('task', async (ctx, entries) => {
  const hidden = await hiddenTasks(ctx, entries.flatMap((e) => (e.id ? [e.id] : [])));
  return entries.map((e) => (!e.id || hidden.has(e.id) ? (ctx.can('note.view') && readsAlarms(ctx) ? [] : ['subject', 'description', 'description_rich', 'checklist', 'outcome', 'cancel_reason']) : []));
});

// The next step of a case is the words of a task.
registerPresenter('episode', async (ctx, records) => { if (!ctx.can('note.view')) for (const r of records) if (r.next_task) r.next_task = 'Open task'; });
registerPresenter('outreach_attempt', async (ctx, records) => {
  if (!ctx.can('note.view')) for (const r of records) if (r.comment) r.comment = null;
});
