// What the time clock does by itself: says when a meal period has to start and when a clock-out is missing, and asks for time cards
// when a pay period ends. It never fills in a time.
import { moduleOpen } from '../platform-console/holdings.js';
import { query } from '../../db/client.js';
import { inAgency } from '../../db/scope.js';
import { addDays, agencyToday, dayIn } from '../../lib/agency-date.js';
import { now } from '../../lib/clock.js';
import type { Ctx } from '../../lib/context.js';
import { createTask, closeTask } from '../clinical/common.js';
import { systemCtx } from '../workflow/store.js';
import { runWorkforceReminders, tell } from '../workforce/service.js';
import { cardsFor } from './cards.js';
import { entriesOf, segmentOf } from './entries.js';
import { mealDueAt, periodOf, previousPeriod } from './rules.js';
import { approverFor, setupOf, staffRows, timeSettings } from './settings.js';

const once = async (agencyId: string, key: string) => (await query(`insert into time_notice (agency_id, key, at) values ($1,$2,$3) on conflict do nothing returning 1`, [agencyId, key, now()])).length > 0;

/** Every few minutes: meal periods about to be due, and clocks left running. */
export async function runTimeNow(agencyId: string): Promise<void> {
  const ctx = await systemCtx(agencyId); if (!ctx) return; const s = await timeSettings(agencyId); if (!s.on) return; const at = now().getTime();
  const open = await query<{ id: string; user_id: string; day: string; start_at: Date }>(`select id, user_id, day::text as day, start_at from o_time_entry where agency_id = $1 and status = 'open' and deleted_at is null`, [agencyId]);
  const setup = await setupOf(agencyId, open.map((o) => o.user_id));
  for (const o of open) {
    if (at - new Date(o.start_at).getTime() > s.max_hours * 3_600_000) {
      if (await once(agencyId, `missing:${o.id}`)) await tell(agencyId, o.user_id, 'Your clock-out is missing', 'Enter when your shift ended.', `/workforce/time?period=${periodOf(s, o.day).start}`);
      if (dayIn(ctx.agency.timezone) > o.day) await createTask(ctx, { subject: 'Enter a missing clock-out', assignee_id: o.user_id, due_date: agencyToday(ctx), source: 'Time cards', source_key: `time_entry:${o.id}:finish` });
      continue;
    }
    const who = setup.get(o.user_id)!; if (s.meals !== 'california' || who.exempt) continue;
    const due = mealDueAt((await entriesOf(agencyId, [o.user_id], o.day, o.day)).map(segmentOf), at); if (!due || (due.meal === 1 ? who.waiver_first_on : who.waiver_second_on)) continue;
    if (due.by - at <= 30 * 60_000 && due.by > at && await once(agencyId, `meal:${o.user_id}:${o.day}:${due.meal}`)) await tell(agencyId, o.user_id, 'Your meal period is due', `Start it by ${new Intl.DateTimeFormat('en-US', { timeZone: ctx.agency.timezone, hour: 'numeric', minute: '2-digit' }).format(due.by)}.`, '/workforce/time');
  }
  // A missing clock-out that has been entered needs no task.
  for (const t of await query<{ source_key: string }>(`select t.source_key from o_task t where t.agency_id = $1 and starts_with(t.source_key, 'time_entry:') and t.status not in ('done','cancelled') and t.deleted_at is null and not exists (select 1 from o_time_entry e where e.agency_id = t.agency_id and e.id::text = split_part(t.source_key, ':', 2) and e.status = 'open')`, [agencyId])) await closeTask(ctx, t.source_key);
}

/** Once a day: the period that ended asks each person for their card. */
export async function runTimeDay(agencyId: string): Promise<void> {
  const ctx: Ctx | null = await systemCtx(agencyId); if (!ctx) return; const s = await timeSettings(agencyId);
  await query(`insert into time_run (agency_id, ran_on) values ($1,$2) on conflict (agency_id) do update set ran_on = excluded.ran_on`, [agencyId, agencyToday(ctx)]);
  if (!s.on) return;
  const today = agencyToday(ctx); const ended = previousPeriod(s, periodOf(s, today)); if (addDays(ended.end, 14) < today) return;
  const staff = (await staffRows(agencyId)).filter((p) => p.status === 'active');
  for (const c of await cardsFor(ctx, staff, ended)) {
    if (!c.totals.worked && !c.missing) continue;
    if (['open', 'returned'].includes(c.status)) await createTask(ctx, { subject: 'Submit your time card', assignee_id: c.user_id, due_date: addDays(ended.end, 1), source: 'Time cards', source_key: `time_card:${ended.start}:${c.user_id}` });
    if (c.status === 'submitted') { const who = await approverFor(agencyId, c.user_id); if (who) await createTask(ctx, { subject: 'Approve time cards', assignee_id: who, due_date: addDays(ended.end, 1), source: 'Time cards', source_key: `time_cards:${ended.start}:${who}` }); }
  }
}
export async function runTimeJobs(): Promise<void> {
  let day = false;
  for (const a of await query<{ id: string; timezone: string; ran_on: string | null }>(`select a.id, a.timezone, r.ran_on::text as ran_on from agency a left join time_run r on r.agency_id = a.id where ${moduleOpen('a.id', 'workforce')}`)) await inAgency(a.id, async () => {
    await runTimeNow(a.id).catch((e: Error) => console.error('Time clock checks failed', a.id, e.message));
    if (a.ran_on !== dayIn(a.timezone, now())) { day = true; await runTimeDay(a.id).catch((e: Error) => console.error('Daily time card checks failed', a.id, e.message)); }
  });
  // Credential, training and payer enrollment reminders are due daily too; each is sent once, so a second run sends nothing.
  if (day) await runWorkforceReminders().catch((e: Error) => console.error('Staff reminders failed', e.message));
}
