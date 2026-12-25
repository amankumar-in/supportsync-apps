// Grouping a task list by a field, and by a second field inside each group (Asana "Group by").
import dayjs from 'dayjs';
import { formatDate } from '../../lib/format';
import type { FieldDef } from '../../lib/types';
import type { TaskRow } from './taskUtils';

const FIXED = [
  { value: 'due', label: 'Due date' }, { value: 'priority', label: 'Priority' }, { value: 'type', label: 'Type' },
  { value: 'member', label: 'Member' }, { value: 'status', label: 'Status' }, { value: 'source', label: 'Deadline source' }, { value: 'rests', label: 'Deadline basis' },
];
/** A fixed field, or `own:<key>` for one the agency added to tasks. */
export type GroupField = string;
export interface TaskGroupField { value: GroupField; label: string; field?: FieldDef }
/** What tasks can be grouped and sorted by: the product's fields, then the agency's own (TASK-048). */
export const groupFields = (fields: FieldDef[]): TaskGroupField[] => [...FIXED,
  ...fields.filter((f) => f.custom && f.type !== 'textarea' && f.type !== 'json').map((f) => ({ value: `own:${f.key}`, label: f.label, field: f }))];

/** An agency's own value in words, and in the order of its list. */
function own(t: TaskRow, f: FieldDef, label: Label): { key: string; name: string; rank: number; values: Record<string, unknown> } {
  const v = t[f.key];
  if (v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length)) return { key: 'none', name: `No ${f.label.toLowerCase()}`, rank: 1, values: {} };
  const named = (t._labels as Record<string, string | null> | undefined)?.[f.key];
  const name = v === '•••••' ? 'Restricted' : f.type === 'boolean' ? (v ? 'Yes' : 'No') : f.type === 'date' ? formatDate(String(v)) : Array.isArray(v) ? v.map((x) => (f.picklist ? label(f.picklist, String(x)) : String(x))).join(', ') : f.picklist ? label(f.picklist, String(v)) : named ?? String(v);
  return { key: String(v), name, rank: 0, values: { [f.key]: v } };
}

/** Sorting by an agency's own field: empty ones last, numbers and dates in order, words from A to Z. */
export const byOwn = (f: FieldDef, label: Label) => (a: TaskRow, b: TaskRow) => {
  const [x, y] = [a, b].map((t) => own(t, f, label)); if (x!.rank !== y!.rank) return x!.rank - y!.rank;
  return f.type === 'date' || f.type === 'number' || f.type === 'currency' ? (Number(new Date(String(a[f.key]))) || Number(a[f.key])) - (Number(new Date(String(b[f.key]))) || Number(b[f.key])) : x!.name.localeCompare(y!.name);
};

export interface Group { key: string; name: string; rows: TaskRow[]; /** What a task added inside this group takes. */ values: Record<string, unknown>; parts?: Group[] }
type Label = (list: string, value: string) => string;

const RANK: Record<string, number> = { urgent: 0, high: 1, normal: 2, low: 3 };
const DUE = ['Overdue', 'Today', 'Next 7 days', 'Later', 'No due date'];

function place(t: TaskRow, field: GroupField, today: string, label: Label, fields: TaskGroupField[]): { key: string; name: string; rank: number; values: Record<string, unknown> } {
  const added = fields.find((x) => x.value === field)?.field; if (added) return own(t, added, label);
  if (field === 'rests') { const v = (t.deadline_label as string | null | undefined) ?? null; return v ? { key: v, name: v, rank: 0, values: {} } : { key: 'none', name: 'No deadline rule', rank: 1, values: {} }; }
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
  const from = t.source === 'workflow' ? 'Workflow deadline' : t.source && t.source !== 'manual' ? 'Automatic' : 'Manual';
  return { key: from, name: from, rank: 0, values: {} };
}

export function groupTasks(rows: TaskRow[], field: GroupField, then: GroupField | null, today: string, label: Label, fields: TaskGroupField[] = []): Group[] {
  const map = new Map<string, Group & { rank: number }>();
  for (const t of rows) {
    const p = place(t, field, today, label, fields);
    const g = map.get(p.key) ?? { key: p.key, name: p.name, rank: p.rank, values: p.values, rows: [] };
    g.rows.push(t); map.set(p.key, g);
  }
  return [...map.values()].sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name))
    .map(({ rank: _rank, ...g }) => (then && then !== field ? { ...g, parts: groupTasks(g.rows, then, null, today, label, fields).map((s) => ({ ...s, values: { ...g.values, ...s.values } })) } : g));
}
