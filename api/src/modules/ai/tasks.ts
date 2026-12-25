// AI on the task list: what needs a person first and why, and a handover summary of somebody who is away. The order is by rule (danger, urgent, then the date, then priority);
// the AI only puts words beside it. With AI off the lists stay as they are. Precedent: Asana's smart summaries, Salesforce "what to do next".
import { z } from 'zod';
import type { Ctx } from '../../lib/context.js';
import { agencyToday, addDays } from '../../lib/agency-date.js';
import { badRequest, forbidden } from '../../lib/errors.js';
import { defineAction } from '../../platform/actions.js';
import { assertAiOn, pausedMembers } from './gate.js';
import { listRecords } from '../../platform/engine.js';
import { closedToAi, generate, readerOf } from './generate.js';
import { newNumbers } from './write.js';
import { aiText } from './texts.js';

type Row = Record<string, any>;
/** A person who may be in danger comes before everything, then what is urgent, however late the rest is. */
const first = (t: Row): number => (String(t.source_key ?? '').startsWith('crisis:') ? 0 : t.priority === 'urgent' ? 1 : 2);
const RANK: Record<string, number> = { urgent: 0, high: 1, normal: 2, low: 3 };
/** Open tasks of one person in the order the work is due, as far as this reader may see them. */
export async function tasksDue(reader: Ctx, userId: string, until: string | null): Promise<Row[]> {
  const mine = [{ field: 'assignee_id', op: 'eq' as const, value: userId }, { field: 'status', op: 'in' as const, value: ['open', 'in_progress', 'waiting'] }]; const read = async (more: typeof mine) => (await listRecords(reader, 'task', { filters: [...mine, ...more], pageSize: 200, sort: [{ field: 'due_date', dir: 'asc' }] })).records as Row[];
  // The urgent ones are asked for by themselves: behind two hundred late tasks they would not be in the list at all.
  const urgent = await read([{ field: 'priority', op: 'eq', value: 'urgent' }]); const rows = [...urgent, ...(await read([])).filter((t) => !urgent.some((u) => u.id === t.id))];
  const day = (t: Row) => String(t.working_date ?? t.due_date ?? '9999-12-31').slice(0, 10);
  return rows.filter((t) => !until || day(t) <= until).sort((a, b) => first(a) - first(b) || day(a).localeCompare(day(b)) || (RANK[String(a.priority)] ?? 2) - (RANK[String(b.priority)] ?? 2));
}

const Said = z.object({ summary: z.string().trim().min(1).max(700), lines: z.array(z.object({ task: z.string().max(8), why: z.string().trim().min(1).max(200) })).max(30) });

defineAction({
  name: 'summarize_tasks', title: 'Summarize tasks with AI', effect: 'read', permission: ['task.view'], description: 'Says what needs a person first and why, or writes a handover summary of somebody’s open tasks. The order is by due date and priority. Nothing is saved or changed.',
  input: z.object({ purpose: z.enum(['first', 'handover']).describe('What needs me first, or a handover to a colleague.'), user_id: z.string().max(64).nullish().describe('Whose tasks, for a handover. Without it, your own.') }),
  run: async (ctx, i) => closedToAi(async () => {
    await assertAiOn(ctx.agency.id, 'writing');
    const reader = readerOf(ctx); const who = i.purpose === 'handover' && i.user_id ? i.user_id : ctx.user.id; const today = agencyToday(ctx);
    const due = await tasksDue(reader, who, i.purpose === 'first' ? today : addDays(today, 14)); const paused = await pausedMembers(ctx.agency.id, due.flatMap((t) => (t.member_id ? [String(t.member_id)] : [])), 'writing');
    // A task about a member for whom the AI is off is listed without words beside it, and never sent.
    const shown = due.slice(0, i.purpose === 'first' ? 8 : 30); const rows = shown.filter((t) => !paused.has(String(t.member_id)));
    if (!rows.length) throw badRequest(i.purpose === 'first' ? 'Nothing is late or due today.' : 'No task is late or due in the next two weeks.');
    const data = { today, tasks: rows.map((t, k) => ({ task: `T${k + 1}`, subject: t.subject, due: t.due_date ?? null, late: Boolean(t.due_date) && String(t.due_date).slice(0, 10) < today, priority: t.priority ?? 'normal', waiting: t.status === 'waiting', deadline_rests_on: t.deadline_label ?? null, details: String(t.description ?? '').slice(0, 300) })) };
    const r = await generate(reader, {
      kind: 'summarize_tasks', material: { data, pronouns: false }, schema: Said, form: '{"summary": "two or three short sentences", "lines": [{"task": "T1", "why": "one short line"}]}',
      task: i.purpose === 'first'
        ? 'These tasks are already in the order they are to be done. For each, say in one short line why it matters now, from what the data says: how late it is, whose deadline it is, or what waits on it. Do not reorder them. In the summary, say what to start with.'
        : 'Write a handover for a colleague who covers these tasks. The summary says what is urgent and what can wait. For each task, one short line on where it stands and what is still to do, from the data only.',
      check: (v) => { const bad = newNumbers(`${v.summary} ${v.lines.map((l) => l.why).join(' ')}`, data); return bad.length ? [`These numbers are not in the data: ${bad.join(', ')}.`] : []; },
    });
    return { summary: r.summary, tasks: shown.map((t) => ({ id: String(t.id), subject: String(t.subject ?? ''), due_date: t.due_date ? String(t.due_date).slice(0, 10) : null, why: (rows.includes(t) ? r.lines.find((l) => l.task === `T${rows.indexOf(t) + 1}`)?.why : null) ?? null })) };
  }),
});
