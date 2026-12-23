// Grouping a task list by a field, and by a second field inside each group (Asana "Group by").
import dayjs from 'dayjs';
import type { TaskRow } from './taskUtils';

export const GROUP_FIELDS = [
  { value: 'due', label: 'Due date' }, { value: 'priority', label: 'Priority' }, { value: 'type', label: 'Type' },
  { value: 'member', label: 'Member' }, { value: 'status', label: 'Status' }, { value: 'source', label: 'Deadline source' },
] as const;
export type GroupField = (typeof GROUP_FIELDS)[number]['value'];
export const isGroupField = (v: string | null): v is GroupField => GROUP_FIELDS.some((f) => f.value === v);

export interface Group { key: string; name: string; rows: TaskRow[]; /** What a task added inside this group takes. */ values: Record<string, unknown>; parts?: Group[] }
type Label = (list: string, value: string) => string;

const RANK: Record<string, number> = { urgent: 0, high: 1, normal: 2, low: 3 };
const DUE = ['Overdue', 'Today', 'Next 7 days', 'Later', 'No due date'];

function place(t: TaskRow, field: GroupField, today: string, label: Label): { key: string; name: string; rank: number; values: Record<string, unknown> } {
  if (field === 'due') {
    const day = t.due_date?.slice(0, 10) ?? null;
    const at = !day ? 4 : day < today ? 0 : day === today ? 1 : day <= dayjs(today).add(7, 'day').format('YYYY-MM-DD') ? 2 : 3;
    return { key: `d${at}`, name: DUE[at]!, rank: at, values: at === 1 ? { due_date: today } : {} };
  }
  if (field === 'priority') { const v = t.priority ?? 'normal'; return { key: v, name: label('priority', v), rank: RANK[v] ?? 2, values: { priority: v } }; }
  if (field === 'type') { const v = t.type ?? 'to_do'; return { key: v, name: label('task_type', v), rank: 0, values: { type: v } }; }
  if (field === 'status') return { key: t.status, name: label('task_status', t.status), rank: ['open', 'in_progress', 'waiting', 'done', 'cancelled'].indexOf(t.status), values: {} };
  if (field === 'member') {
    const name = (t._labels as Record<string, string | null> | undefined)?.member_id;
    return t.member_id ? { key: t.member_id, name: name ?? 'Member', rank: 0, values: { member_id: t.member_id } } : { key: 'none', name: 'No member', rank: 1, values: {} };
  }
  const from = t.source === 'workflow' ? 'Workflow deadline' : t.source && t.source !== 'manual' ? 'Set by the app' : 'Set by a person';
  return { key: from, name: from, rank: 0, values: {} };
}

export function groupTasks(rows: TaskRow[], field: GroupField, then: GroupField | null, today: string, label: Label): Group[] {
  const map = new Map<string, Group & { rank: number }>();
  for (const t of rows) {
    const p = place(t, field, today, label);
    const g = map.get(p.key) ?? { key: p.key, name: p.name, rank: p.rank, values: p.values, rows: [] };
    g.rows.push(t); map.set(p.key, g);
  }
  return [...map.values()].sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name))
    .map(({ rank: _rank, ...g }) => (then && then !== field ? { ...g, parts: groupTasks(g.rows, then, null, today, label).map((s) => ({ ...s, values: { ...g.values, ...s.values } })) } : g));
}
