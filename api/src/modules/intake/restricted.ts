// Referrals to a program whose records carry a sensitive tag (domestic violence, substance use treatment): the referral takes the tag as it arrives, by whatever
// way, and until somebody approved opens it nobody reads who it is about or what for. What still has to work is here: who gets it, who hears of it, how a
// task about it is worded, and the neutral line in the inbox. The database keeps the referral itself closed (db/tags.ts).
// Precedent: Epic's restricted referral work queues with break-the-glass: the queue shows that there is work, the record asks for a reason.
import { query } from '../../db/client.js';
import { openTags } from '../../db/scope.js';
import { tagKeyReady } from '../../db/tags.js';
import { agencyToday, todayAt } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { fieldError } from '../../platform/actions.js';
import { closedRecords, getRecord, onRecordEvent, updateRecord } from '../../platform/engine.js';
import { approvedStaff, approvedTags, type SensitiveTag } from '../../platform/sensitive.js';
import { part2Mode } from '../security/part2-mode.js';
import type { HookContext, RecordRow } from '../../platform/types.js';

type Values = Record<string, unknown>;
const tagsIn = (r: Values | null | undefined): string[] => (r?.sensitive_tags as string[] | null | undefined) ?? [];

/** The people a tagged referral may be given to. Null for a referral without a tag: everybody. */
export async function mayWork(ctx: HookContext, next: Values, existing: Values | null): Promise<Set<string> | null> {
  const tags = tagsIn(next).length ? tagsIn(next) : tagsIn(existing); return tags.length ? approvedStaff(ctx.agencyId, tags, await todayAt(ctx.query, ctx.agencyId)) : null;
}
/** On arrival somebody who is not approved is passed over; later a person who chooses them is told. */
export function checkOwners(ctx: HookContext, next: Values, existing: Values | null, may: Set<string> | null): void {
  if (!may) return;
  for (const [key, label] of [['owner_id', 'Owner'], ['backup_owner_id', 'Backup owner']] as const) {
    const id = next[key]; if (typeof id !== 'string' || !id || id === existing?.[key] || may.has(id === 'me' ? ctx.userId : id)) continue;
    if (!existing) next[key] = null; else if (!ctx.system) throw fieldError(key, `${label}: this person is not approved for this restricted referral.`);
  }
}

/** A program can only promise what the server and the agency's settings can keep. */
export async function checkRecordTag(ctx: HookContext, next: Values, existing: Values | null): Promise<void> {
  if (!next.record_tag || next.record_tag === existing?.record_tag) return;
  if (!tagKeyReady()) throw fieldError('record_tag', 'Sensitive tags are not ready on this server yet.');
  if (next.record_tag !== 'part2') return; const [a] = await ctx.query<{ settings: Record<string, unknown> | null }>(`select settings from agency where id = $1`, [ctx.agencyId]);
  if (!part2Mode(a?.settings)) throw fieldError('record_tag', 'Turn on Part 2 mode in Compliance settings first.');
}

// ----- Tasks -----
/** Whether a referral has a tag. Asked where the answer itself is not shown. */
export const isRestricted = async (agencyId: string, id: string): Promise<boolean> => (await openTags('follow-up', () => query(`select 1 from o_referral where agency_id = $1 and id = $2 and sensitive_tags is not null`, [agencyId, id]))).length > 0;
const quietSubject = (number: unknown) => `Open restricted referral ${String(number)}`;
const tagged = async (ctx: HookContext, id: unknown) => (typeof id === 'string' && id ? (await openTags('follow-up', () => ctx.query<{ number: string; tags: string[]; owner_id: string | null; backup_owner_id: string | null }>(`select number, sensitive_tags as tags, owner_id, backup_owner_id from o_referral where agency_id = $1 and id = $2 and sensitive_tags is not null`, [ctx.agencyId, id])))[0] : undefined);
/** A task is on lists, in reminders and in emails. About a tagged referral it says only which one to open; what was to be done stands on the referral's own timeline, closed like the rest of it. */
export async function quietTask(ctx: HookContext, next: Values, existing: Values | null): Promise<void> {
  const id = next.referral_id !== undefined ? next.referral_id : existing?.referral_id; const r = await tagged(ctx, id); if (!r) return;
  const said = [next.subject, next.description].map((v) => (typeof v === 'string' ? v.trim() : '')); const words = quietSubject(r.number);
  if ((said[0] && said[0] !== words) || said[1]) await openTags('follow-up', () => ctx.query(
    `insert into activity (agency_id, object, record_id, type, subject, body, occurred_at, user_id, created_at, updated_at) values ($1, 'referral', $2, 'note', $3, $4, $5, (select id from "user" where id = $6), $5, $5)`,
    [ctx.agencyId, id, `Task: ${said[0] || words}`.slice(0, 300), said[1] || null, now(), ctx.userId]));
  Object.assign(next, { subject: words, description: null, description_rich: null, member_id: null, episode_id: null });
  // Work goes to somebody who can open it: whoever has the referral, or the privacy officer, who then approves a person.
  const may = await approvedStaff(ctx.agencyId, r.tags, await todayAt(ctx.query, ctx.agencyId));
  // The one who stands in is approved as well: the referral's own backup, or nobody.
  if (!existing || next.backup_assignee_id !== undefined) { if (typeof next.backup_assignee_id !== 'string' || !may.has(next.backup_assignee_id)) next.backup_assignee_id = r.backup_owner_id && may.has(r.backup_owner_id) && r.backup_owner_id !== next.assignee_id ? r.backup_owner_id : null; }
  if (typeof next.assignee_id !== 'string' && existing) return;
  if (typeof next.assignee_id === 'string' && may.has(next.assignee_id)) return; if (existing && !ctx.system) throw fieldError('assignee_id', 'Assigned to: this person is not approved for this restricted referral.');
  next.assignee_id = (r.owner_id && may.has(r.owner_id) ? r.owner_id : null) ?? (await (await import('../compliance/settings.js')).officerFor(ctx.agencyId)) ?? next.assignee_id;
  if (typeof next.assignee_id === 'string') next.owner_id = next.assignee_id;
}
/** The same for the tasks there were before the referral got its tag. Their earlier words leave the audit trail too. */
export async function quietTasks(ctx: Ctx, referralId: string): Promise<void> {
  await openTags('tagging', async () => {
    const tasks = await query<{ id: string; subject: string | null; description: string | null; number: string }>(`select t.id, t.subject, t.description, r.number from o_task t join o_referral r on r.id = t.referral_id where t.agency_id = $1 and t.referral_id = $2 and t.subject is distinct from 'Open restricted referral ' || r.number`, [ctx.agency.id, referralId]);
    for (const t of tasks) {
      await query(`insert into activity (agency_id, object, record_id, type, subject, body, occurred_at, user_id, created_at, updated_at) values ($1, 'referral', $2, 'note', $3, $4, $5, null, $5, $5)`, [ctx.agency.id, referralId, `Task: ${t.subject ?? ''}`.slice(0, 300), t.description, now()]);
      await query(`update o_task set subject = $3, description = null, description_rich = null, member_id = null, episode_id = null where agency_id = $1 and id = $2`, [ctx.agency.id, t.id, quietSubject(t.number)]);
      await query(`update audit_log set record_label = $3, changes = case when changes is null then null else (select jsonb_object_agg(k, case when k in ('subject', 'description', 'description_rich') then '{"from": "(hidden)", "to": "(hidden)"}'::jsonb else v end) from jsonb_each(changes) x(k, v)) end where agency_id = $1 and object = 'task' and record_id = $2`, [ctx.agency.id, t.id, quietSubject(t.number)]);
    }
  });
}

// ----- Arrival -----
/** The person who has it hears that there is one, in neutral words. When nobody is approved for its tag it still has an owner, and the privacy officer is asked to approve somebody. */
export async function arrived(ctx: Ctx, record: RecordRow): Promise<void> {
  if (record.direction === 'out' || !tagsIn(record).length || ['converted', 'declined', 'duplicate'].includes(String(record.status))) return;
  const [{ createTask, notify }, { systemCtxFor }, { officerFor }] = await Promise.all([import('../clinical/common.js'), import('../workflow/store.js'), import('../compliance/settings.js')]);
  const system = await systemCtxFor(ctx.agency); const may = await approvedStaff(ctx.agency.id, tagsIn(record), agencyToday(ctx)); const owner = record.owner_id ? String(record.owner_id) : null;
  if (owner && may.has(owner)) { if (owner !== ctx.user.id) await notify(system, owner, 'A restricted referral is waiting for you', 'Open it from the referral inbox with a reason.', `/referrals/${record.id}`); return; }
  const officer = await officerFor(ctx.agency.id); if (!officer) return;
  await createTask(system, { subject: `Approve someone to work on restricted referral ${String(record.number)}`, assignee_id: officer, due_date: agencyToday(ctx), priority: 'high', source: 'Compliance', source_key: `referral:${record.id}:approve` });
  await notify(system, officer, 'A restricted referral has nobody who may open it', 'Approve a person or role for its tag. The referral then goes to them.', '/compliance?tab=restricted-access&view=tags');
}
/** After somebody was approved for a tag, or lost it: referrals whose owner cannot open them go to somebody who can. Intake first, then whoever works referrals. */
export async function placeWaiting(agency: Ctx['agency']): Promise<void> {
  const [{ systemCtxFor }, { closeTask }] = await Promise.all([import('../workflow/store.js'), import('../clinical/common.js')]); const system = await systemCtxFor(agency); const today = agencyToday(system);
  await openTags('arrival', async () => {
    const waiting = await query<{ id: string; owner_id: string | null; tags: string[] }>(`select id, owner_id, sensitive_tags as tags from o_referral where agency_id = $1 and deleted_at is null and sensitive_tags is not null and coalesce(direction, 'in') <> 'out' and status not in ('converted', 'declined', 'duplicate') order by received_at`, [agency.id]);
    for (const r of waiting) {
      const may = await approvedStaff(agency.id, r.tags, today); if (r.owner_id && may.has(r.owner_id)) { await closeTask(system, `referral:${r.id}:approve`); continue; }
      const people = await query<{ user_id: string }>(`select m.user_id from membership m join role ro on ro.id = m.role_id where m.agency_id = $1 and m.status = 'active' and m.user_id = any($2::text[]) and (ro.permissions @> '{referral.edit}' or '*' = any(ro.permissions)) order by (ro.key = 'intake_coordinator') desc, m.created_at`, [agency.id, [...may]]);
      if (people[0]) { await updateRecord(system, 'referral', r.id, { owner_id: people[0].user_id, backup_owner_id: people[1]?.user_id ?? null }, { system: true, reason: 'Given to somebody approved for it' }); await closeTask(system, `referral:${r.id}:approve`); }
      await arrived(system, await getRecord(system, 'referral', r.id, { system: true }));
    }
  });
}
onRecordEvent(async ({ type, ctx, object, record }) => { if (object === 'referral' && type === 'created') await arrived(ctx, record); });

// ----- The line in the inbox -----
/** Restricted referrals this person could open with a reason. Somebody without the approval gets none, and nothing says that something is missing. */
export async function restrictedReferrals(ctx: Ctx): Promise<RecordRow[]> {
  const may = await approvedTags(ctx); if (!may.length) return [];
  return (await closedRecords(ctx, 'referral')).filter((r) => r.direction !== 'out' && tagsIn(r).every((t) => may.includes(t as SensitiveTag)));
}
/** Who may hear of a tagged referral that waits: of these people the approved ones, or else the privacy officer. */
export async function whoMayHear(agencyId: string, tags: string[] | null, people: string[], today: string): Promise<string[]> {
  if (!tags?.length) return people; const may = await approvedStaff(agencyId, tags, today); const left = people.filter((p) => may.has(p)); if (left.length) return left;
  const officer = await (await import('../compliance/settings.js')).officerFor(agencyId); return officer ? [officer] : [];
}
