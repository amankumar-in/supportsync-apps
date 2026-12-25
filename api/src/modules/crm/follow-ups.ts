// A follow-up date is a task (precedent: the "Next activity" of Salesforce and HubSpot). The date on an organization, contact or
// lead, and the next step of an opportunity, make one task for the owner. The two always say the same: moving the date moves the
// task, finishing the task clears the date. There is no second list of reminders.
// The end of a BAA or MOU asks the compliance person the same way.
import { query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { addDays, agencyToday } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { onRecordEvent, updateRecord } from '../../platform/engine.js';
import type { RecordRow } from '../../platform/types.js';
import { createTask } from '../clinical/common.js';
import { officerFor } from '../compliance/settings.js';
import { systemCtx } from '../workflow/store.js';

interface Source { date: string; link: string; /** The work is over: no follow-up is owed any more. */ over: (r: RecordRow) => boolean; subject: (r: RecordRow) => string }
const isClosed = (r: RecordRow) => r.result === 'won' || r.result === 'lost';
const nameOf = (r: RecordRow) => String(r.name ?? [r.first_name, r.last_name].filter(Boolean).join(' ')).trim() || String(r.number ?? '');
const FOLLOW: Record<string, Source> = {
  organization: { date: 'next_follow_up', link: 'organization_id', over: (r) => (Array.isArray(r.relationships) ? r.relationships : []).includes('former'), subject: (r) => `Follow up with ${nameOf(r)}` },
  contact: { date: 'next_follow_up', link: 'contact_id', over: (r) => r.status === 'inactive' || r.do_not_contact === true, subject: (r) => `Follow up with ${nameOf(r)}` },
  lead: { date: 'next_follow_up', link: 'lead_id', over: (r) => isClosed(r) || r.do_not_contact === true,
    // The person's name leads, as on a member's task: a notice about a task with a lead on it gives the task's number only (`noticeWords`). A lead of a restricted program keeps to its number.
    subject: (r) => ((Array.isArray(r.sensitive_tags) && r.sensitive_tags.length) || r.sensitive === true || nameOf(r) === String(r.number ?? '') ? `Follow up with lead ${String(r.number ?? '')}` : `Follow up with ${nameOf(r)}, lead ${String(r.number ?? '')}`) },
  opportunity: { date: 'next_step_date', link: 'opportunity_id', over: (r) => isClosed(r), subject: (r) => (String(r.next_step ?? '').trim() ? `${String(r.next_step).trim()}: ${nameOf(r)}` : `Take the next step with ${nameOf(r)}`) },
};
const keyOf = (object: string, id: string) => `crm_follow_up:${object}:${id}`;
const day = (value: unknown): string | null => (value ? (value instanceof Date ? value.toISOString() : String(value)).slice(0, 10) : null);
interface OpenTask { id: string; due_date: string | null; assignee_id: string | null; subject: string }
const openTasks = (agencyId: string, key: string) => query<OpenTask>(`select id, to_char(due_date, 'YYYY-MM-DD') as due_date, assignee_id, subject from o_task where agency_id = $1 and source_key = $2 and deleted_at is null and status not in ('done','cancelled')`, [agencyId, key]);
const cancel = async (ctx: Ctx, tasks: OpenTask[], why: string) => { for (const t of tasks) await updateRecord(ctx, 'task', t.id, { status: 'cancelled', cancel_reason: why }, { system: true }); };

/** Makes the open task say what the record says. Safe to run twice. */
export async function syncFollowUp(ctx: Ctx, object: string, record: RecordRow, gone = false): Promise<void> {
  const source = FOLLOW[object]; if (!source) return;
  const key = keyOf(object, record.id); const due = day(record[source.date]); const open = await openTasks(ctx.agency.id, key);
  if (gone || source.over(record)) return cancel(ctx, open, gone ? 'The record was deleted.' : 'No follow-up is needed.');
  if (!due) return cancel(ctx, open, 'The follow-up date was removed.');
  const subject = source.subject(record).slice(0, 250); const owner = (record.owner_id as string | null) ?? null; const [task] = open;
  if (!task) { await createTask(ctx, { subject, due_date: due, assignee_id: owner, source: 'crm', source_key: key, links: { [source.link]: record.id } }); return; }
  const patch: Record<string, unknown> = { ...(task.due_date !== due ? { due_date: due } : {}), ...(task.subject !== subject ? { subject } : {}), ...(owner && task.assignee_id !== owner ? { assignee_id: owner } : {}) };
  if (Object.keys(patch).length) await updateRecord(ctx, 'task', task.id, patch, { system: true });
}

/** The other direction: a finished or moved task is the finished or moved follow-up. */
async function fromTask(ctx: Ctx, task: RecordRow, changes: Record<string, { from: unknown; to: unknown }>): Promise<void> {
  const [, object, id] = String(task.source_key ?? '').split(':'); const source = FOLLOW[object ?? '']; if (!source || !id) return;
  const [row] = await query<Record<string, unknown>>(`select to_char("${source.date}", 'YYYY-MM-DD') as due from o_${object} where agency_id = $1 and id = $2 and deleted_at is null`, [ctx.agency.id, id]); if (!row) return;
  if (['done', 'cancelled'].includes(String(changes.status?.to))) {
    // A newer date already has its own task: only the date this task stood for is cleared.
    if (row.due && row.due === day(task.due_date) && !(await openTasks(ctx.agency.id, String(task.source_key))).length) await updateRecord(ctx, object!, id, { [source.date]: null, ...(object === 'opportunity' ? { next_step: null } : {}) }, { system: true });
  } else if (changes.due_date && !['done', 'cancelled'].includes(String(task.status)) && day(task.due_date) !== row.due) await updateRecord(ctx, object!, id, { [source.date]: day(task.due_date) }, { system: true });
}

// ---------- Agreements with partners ----------
const AGREEMENTS = [{ field: 'baa_expires', on: 'baa_on_file', name: 'BAA' }, { field: 'mou_expires', on: 'mou_on_file', name: 'MOU' }] as const;
const agreementDays = (agency: { settings?: Record<string, unknown> | null }) => Number((agency.settings?.crm as { agreement_reminder_days?: number } | undefined)?.agreement_reminder_days ?? 60);

/** One task per agreement, once its end is near. A new end date, or an agreement no longer on file, settles the old one. */
export async function syncAgreements(ctx: Ctx, org: RecordRow, gone = false): Promise<void> {
  const until = addDays(agencyToday(ctx), agreementDays(ctx.agency));
  for (const a of AGREEMENTS) {
    const key = `crm_agreement:${org.id}:${a.name.toLowerCase()}`; const ends = day(org[a.field]); const open = await openTasks(ctx.agency.id, key);
    if (gone || org[a.on] !== true || !ends) { await cancel(ctx, open, gone ? 'The record was deleted.' : `No ${a.name} end date is on file.`); continue; }
    if (ends > until) { for (const t of open) await updateRecord(ctx, 'task', t.id, { status: 'done' }, { system: true }); continue; }
    if (open[0]) { if (open[0].due_date !== ends) await updateRecord(ctx, 'task', open[0].id, { due_date: ends }, { system: true }); continue; }
    // Finished once for this end date: not asked again until the date changes.
    if ((await query(`select 1 from o_task where agency_id = $1 and source_key = $2 and due_date = $3::date and deleted_at is null limit 1`, [ctx.agency.id, key, ends])).length) continue;
    await createTask(ctx, { subject: `Renew the ${a.name} with ${nameOf(org)}`, due_date: ends, assignee_id: (await officerFor(ctx.agency.id)) ?? (org.owner_id as string | null), source: 'crm', source_key: key, links: { organization_id: org.id } });
  }
}

/** The daily look: agreements whose end came near, and follow-up dates from before tasks were made for them or from an import. */
export async function runFollowUps(at: Date = now()): Promise<number> {
  let n = 0; const contexts = new Map<string, Ctx>(); const ctxOf = async (id: string) => { const known = contexts.get(id); if (known) return known; const made = await systemCtx(id); contexts.set(id, made); return made; };
  const near = await query<RecordRow & { agency_id: string }>(
    `select o.* from o_organization o join agency a on a.id = o.agency_id and a.status = 'active' where o.deleted_at is null and (
       ${AGREEMENTS.map((x) => `(o.${x.on} and o.${x.field} <= agency_day(a.id, $1) + coalesce((a.settings->'crm'->>'agreement_reminder_days')::int, 60)
         and not exists (select 1 from o_task t where t.agency_id = o.agency_id and t.source_key = 'crm_agreement:' || o.id || ':${x.name.toLowerCase()}' and t.due_date = o.${x.field} and t.deleted_at is null))`).join(' or ')}) limit 500`, [at]);
  for (const org of near) await inAgency(org.agency_id, async () => { await syncAgreements(await ctxOf(org.agency_id), org); n += 1; });
  for (const [object, s] of Object.entries(FOLLOW)) {
    const rows = await query<RecordRow & { agency_id: string }>(
      `select r.* from o_${object} r join agency a on a.id = r.agency_id and a.status = 'active' where r.deleted_at is null and r."${s.date}" is not null
          and not exists (select 1 from o_task t where t.agency_id = r.agency_id and t.source_key = 'crm_follow_up:${object}:' || r.id and t.deleted_at is null and (t.status not in ('done','cancelled') or t.due_date = r."${s.date}")) limit 500`);
    for (const row of rows) await inAgency(row.agency_id, async () => { if (s.over(row)) return; await syncFollowUp(await ctxOf(row.agency_id), object, row); n += 1; });
  }
  return n;
}

let installed = false;
export function installFollowUps(): void {
  if (installed) return; installed = true;
  onRecordEvent(async ({ type, ctx, object, record, changes }) => {
    if (object === 'task') { if (type === 'updated' && String(record.source_key ?? '').startsWith('crm_follow_up:')) await fromTask(ctx, record, changes); return; }
    const source = FOLLOW[object]; if (!source) return;
    // A sale that was just won or lost closed today, and its next step is over (R-276).
    if (object === 'opportunity' && type === 'updated' && changes.result && ['won', 'lost'].includes(String(record.result))) {
      await updateRecord(ctx, 'opportunity', record.id, { close_date: agencyToday(ctx), next_step: null, next_step_date: null }, { system: true }); return;
    }
    const gone = type === 'deleted';
    if (type !== 'updated' || [source.date, 'owner_id', 'status', 'stage', 'relationships', 'next_step', 'name', 'first_name', 'last_name'].some((k) => changes[k])) await syncFollowUp(ctx, object, record, gone);
    if (object === 'organization' && (type !== 'updated' || AGREEMENTS.some((a) => changes[a.field] || changes[a.on]))) await syncAgreements(ctx, record, gone);
  });
}
