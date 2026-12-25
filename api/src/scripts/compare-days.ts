// One piece of work has one last day, wherever it is shown. This asks the places themselves for every member of an agency: the members list, the member's page, the task, the home page of the person who has it,
// the calendar, and the workflow step that sends the reminders. It changes nothing. Run on a copy: npx tsx src/scripts/compare-days.ts [agency slug], with the server's settings. A test runs it on made-up cases.
import { pathToFileURL } from 'node:url';
import { query } from '../db/client.js';
import { inAgency } from '../db/scope.js';
import { addDays, agencyToday } from '../lib/agency-date.js';
import type { Ctx } from '../lib/context.js';
import { myWork } from '../modules/casework/my-work.js';
import { caseOverview, leadOf } from '../modules/casework/overview.js';
import { ctxForUser } from '../modules/reports/store.js';
import { listEvents } from '../modules/scheduling/queries.js';

export interface Difference { member: string; work: string; days: Record<string, string | null> }
/** The assessment and the care plan have a last day of the plan's beside the task's: the next step must show the task's also when it did not find the task. */
const workOf = (key: string) => (/^assessment_(none|draft|returned|signed)$/.test(key) ? 'assessment' : /^plan_(none|draft|returned)$/.test(key) ? 'care_plan' : undefined);
const day = (v: unknown) => (v ? String(v).slice(0, 10) : null);

/** Every member whose next step or open task has another day somewhere. `seen` says how much was compared, so that an empty answer means something. */
export async function compareDays(ctx: Ctx, memberIds?: string[]): Promise<{ members: number; seen: number; differences: Difference[] }> {
  const members = await query<{ id: string; name: string }>(`select id, concat_ws(' ', first_name, last_name) as name from o_member where agency_id = $1 and deleted_at is null and ($2::uuid[] is null or id = any($2)) order by last_name`, [ctx.agency.id, memberIds ?? null]);
  const open = await query<{ id: string; member_id: string; subject: string; due: string | null; step: string | null; work: string | null; assignee_id: string | null }>(`select t.id, t.member_id, t.subject, to_char(t.due_date, 'YYYY-MM-DD') as due, to_char(s.due_date, 'YYYY-MM-DD') as step, s.work, t.assignee_id
    from o_task t left join wf_step s on s.task_id = t.id and s.agency_id = t.agency_id where t.agency_id = $1 and t.deleted_at is null and t.status in ('open', 'in_progress', 'waiting') and t.member_id = any($2::uuid[])`, [ctx.agency.id, members.map((m) => m.id)]);
  const today = agencyToday(ctx); const home = new Map<string, string | null>(); const calendar = new Map<string, string | null>();
  for (const id of new Set(open.map((t) => t.assignee_id).filter((x): x is string => Boolean(x)))) {
    const own = await ctxForUser(ctx.agency.id, id); if (!own) continue;
    if (own.can('task.view')) { const { sections: work } = await myWork(own) as unknown as { sections: { tasks: Array<Record<string, unknown>>; clocks: Array<Record<string, unknown>> } }; for (const t of work.tasks) home.set(String(t.id), day(t.due_date)); for (const c of work.clocks) if (c.task_id) home.set(String(c.task_id), day(c.due_date)); }
    const out = await listEvents(own, { from: new Date(`${addDays(today, -60)}T00:00:00Z`), to: new Date(`${addDays(today, 120)}T00:00:00Z`), include: ['tasks'] } as Parameters<typeof listEvents>[1]) as unknown as { tasks?: Array<Record<string, unknown>> };
    for (const e of out.tasks ?? []) if (e.task_id) calendar.set(String(e.task_id), day(e.start_date));
  }
  const differences: Difference[] = []; let seen = 0;
  for (const m of members) {
    const [listed, page] = [await leadOf(ctx, m.id), (await caseOverview(ctx, m.id)).lead];
    if ((listed?.key ?? null) !== (page?.key ?? null) || (listed?.due ?? null) !== (page?.due ?? null)) differences.push({ member: m.name, work: listed?.title ?? page?.title ?? '', days: { 'Members list': listed?.due ?? null, 'Member page': page?.due ?? null } });
    for (const t of open.filter((x) => x.member_id === m.id)) {
      const days: Record<string, string | null> = { Task: t.due, ...(listed && (listed.task_id === t.id || workOf(listed.key) === t.work) ? { 'Members list': listed.due } : {}), ...(t.step ? { Reminders: t.step } : {}), ...(home.has(t.id) ? { Home: home.get(t.id)! } : {}), ...(calendar.has(t.id) ? { Calendar: calendar.get(t.id)! } : {}) };
      seen += Object.keys(days).length - 1; if (new Set(Object.values(days)).size > 1) differences.push({ member: m.name, work: t.subject, days });
    }
  }
  return { members: members.length, seen, differences };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await import('../db/as-script.js'); await import('../objects/index.js'); const slug = process.argv[2];
  const agencies = await query<{ id: string; name: string }>(`select id, name from agency where $1::text is null or slug = $1 order by created_at`, [slug ?? null]); let wrong = 0;
  for (const a of agencies) await inAgency(a.id, async () => {
    const [who] = await query<{ user_id: string }>(`select m.user_id from membership m join role r on r.id = m.role_id where m.agency_id = $1 and r.key = 'supervisor' and m.status = 'active' order by m.created_at limit 1`, [a.id]); const ctx = who && await ctxForUser(a.id, who.user_id); if (!ctx) return;
    const { members, seen, differences } = await compareDays(ctx); wrong += differences.length;
    console.log(`${a.name}: ${members} members, ${seen} days compared, ${differences.length} differ`); for (const d of differences) console.log(`  ${d.member} | ${d.work} | ${Object.entries(d.days).map(([k, v]) => `${k} ${v ?? 'none'}`).join(', ')}`);
  });
  process.exit(wrong ? 1 : 0);
}
