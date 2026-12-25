// My tasks, after Asana's My Tasks (docs/requirements/tasks-rebuild-precedents.md): only my tasks, in sections I can
// arrange (Recently assigned, Do today, Do next week, Do later and my own), shown as a list, a board or a month calendar.
// Dates move tasks up on their own (the server decides where each task sits); I can drag a task anywhere, or use its
// menu to move it without dragging.
import { agencyToday } from '../../lib/format';
import { CalendarOutlined, DeleteOutlined, DownOutlined, EditOutlined, MoreOutlined, PlusOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Checkbox, Dropdown, Empty, Input, Modal, Skeleton, Typography } from 'antd';
import dayjs from 'dayjs';
import { useEffect, useMemo, useRef, useState, type DragEvent, type ReactNode } from 'react';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { DateInput } from '../../platform/FieldInput';
import { createPortal } from 'react-dom';
import { useHold } from '../../ui/choosing';
import { useSize } from '../../ui/size';
import { listEvery } from '../../lib/records';
import { BulkBar } from './BulkBar';
import { byOwn, groupFields, groupTasks, type Group, type GroupField } from './grouping';
import { QuickRow } from './QuickRow';
import { MonthCalendar, Timeline } from './ScheduleViews';
import { useTaskCovers } from './TaskCover';
import { TaskRowView, useTaskActions } from './TaskRowView';
import { useSaidHere } from '../../lib/said-here';
import { compareTasks, isSafety, type TaskRow } from './taskUtils';

export type MyLayout = 'list' | 'board' | 'calendar' | 'timeline';
export type MyShow = 'incomplete' | 'completed' | 'all';
export type MySort = 'manual' | 'due' | 'priority' | 'alpha' | 'created' | 'updated' | `own:${string}`;
interface Section { id: string; name: string; builtin: string | null; position: number }
interface Board { sections: Section[]; placements: Array<{ taskId: string; sectionId: string; position: number }>; today: string }

const SAFETY = 'safety'; const OVERDUE = 'overdue'; const fixed = (id: string) => id === OVERDUE || id === SAFETY; const STEP = 100;
const PRIORITY_RANK: Record<string, number> = { urgent: 0, high: 1, normal: 2, low: 3 };
const sorters: Record<Exclude<MySort, 'manual' | `own:${string}`>, (a: TaskRow, b: TaskRow) => number> = {
  due: compareTasks,
  priority: (a, b) => (PRIORITY_RANK[a.priority ?? 'normal'] ?? 2) - (PRIORITY_RANK[b.priority ?? 'normal'] ?? 2) || compareTasks(a, b),
  alpha: (a, b) => a.subject.localeCompare(b.subject),
  created: (a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')),
  updated: (a, b) => String(b.updated_at ?? '').localeCompare(String(a.updated_at ?? '')),
};

export interface MyFilter { q: string; type: string | null; priority: string | null; due: 'week' | 'overdue' | null }
export function MyTasks({ layout, show, sort, group, then, selecting, onSelecting, openId, onOpen, filter, onAddOnDay }: { layout: MyLayout; show: MyShow; sort: MySort; group: GroupField | null; then: GroupField | null; /** Boxes to tick, for a screen without Ctrl and Shift. */ selecting: boolean; onSelecting: (on: boolean) => void; openId: string | null; onOpen: (id: string) => void; filter: MyFilter; onAddOnDay?: (day: string) => void }) {
  const { meta, option, object, can } = useMeta();
  const { message, modal } = App.useApp(); const phone = useSize() === 'phone';
  // Overdue has one way to give all of its tasks a new day (after Todoist's Overdue, Reschedule).
  const [moving, setMoving] = useState<TaskRow[] | null>(null); const [newDay, setNewDay] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const actions = useTaskActions(onOpen);
  const me = meta.user.id;
  const board = useQuery({ queryKey: ['tasks', 'my', show], queryFn: () => api<Board>(`/api/tasks/my?show=${show}`), refetchInterval: 60_000 });
  const tasks = useQuery({
    queryKey: ['records', 'task', 'my-tasks', show],
    queryFn: () => listEvery('task', {
      filters: [{ field: 'assignee_id', op: 'eq', value: me }, ...(show === 'incomplete' ? [{ field: 'status', op: 'in' as const, value: ['open', 'in_progress', 'waiting'] }] : show === 'completed' ? [{ field: 'status', op: 'eq' as const, value: 'done' }] : [{ field: 'status', op: 'ne' as const, value: 'cancelled' }])],
      sort: [{ field: 'due_date', dir: 'asc' }],
    }),
    refetchInterval: 60_000,
  });
  const [collapsed, setCollapsed] = useState<string[]>([]);
  // A long section shows its first rows; its count is always the whole of it.
  const [shownOf, setShownOf] = useState<Record<string, number>>({});
  const some = <T,>(key: string, list: T[]): T[] => list.slice(0, shownOf[key] ?? STEP);
  const more = (key: string, list: unknown[]) => { const at = shownOf[key] ?? STEP; return list.length > at ? <Button type="link" className="tk-more" onClick={() => setShownOf({ ...shownOf, [key]: at + STEP })}>Show {Math.min(STEP, list.length - at)} more</Button> : null; };
  const [dragging, setDragging] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [anchor, setAnchor] = useState<string | null>(null);
  // On a phone rows are chosen as in every list: hold one, or "Select tasks", then tap.
  const choosing = phone && (selecting || selected.length > 0); const hold = useHold('.tk-select');
  const chose = useRef(selecting); useEffect(() => { if (chose.current && !selecting) setSelected([]); chose.current = selecting; }, [selecting]);
  const done = () => { setSelected([]); onSelecting(false); };
  // The row under which a new one is being written (Enter).
  const [below, setBelow] = useState<string | null>(null);
  const today = board.data?.today ?? agencyToday();
  const cover = useTaskCovers(layout === 'board' ? (tasks.data?.records ?? []).map((t) => String(t.id)) : []);
  const fields = groupFields(object('task')?.fields ?? []);
  const added = fields.find((f) => f.value === sort)?.field;
  const inOrder: (a: TaskRow, b: TaskRow) => number = sort === 'manual' ? compareTasks : added ? byOwn(added, (list, value) => option(list, value)?.label ?? value) : sorters[sort as keyof typeof sorters] ?? compareTasks;

  const bySection = useMemo(() => {
    const term = filter.q.trim().toLowerCase();
    const weekEnd = dayjs(board.data?.today).add(7, 'day').format('YYYY-MM-DD');
    /** Snoozed until a later day: not of today, as on Home. */
    const asleep = (t: TaskRow) => Boolean(t.snoozed_until && String(t.snoozed_until).slice(0, 10) > String(board.data?.today));
    const keep = (t: TaskRow) => (!term || [t.subject, t.description, (t._labels as Record<string, string | null> | undefined)?.member_id, ...(t.labels ?? [])].some((v) => v && String(v).toLowerCase().includes(term)))
      && (!filter.type || t.type === filter.type) && (!filter.priority || t.priority === filter.priority)
      && (!filter.due || (filter.due === 'overdue' ? Boolean(t.due_date && t.due_date < String(board.data?.today) && !asleep(t)) : Boolean(t.due_date && t.due_date <= weekEnd)));
    const rows = new Map(((tasks.data?.records ?? []) as unknown as TaskRow[]).filter(keep).map((t) => [t.id, t]));
    const map = new Map<string, Array<TaskRow & { _pos: number }>>();
    for (const p of board.data?.placements ?? []) {
      const t = rows.get(p.taskId);
      if (t) map.set(p.sectionId, [...(map.get(p.sectionId) ?? []), { ...t, _pos: p.position }]);
    }
    // What is late or due today is seen first, whatever section it sits in: late in its own group on top, today's under Today.
    if (show !== 'completed') {
      const todayId = board.data?.sections.find((s) => s.builtin === 'today')?.id;
      // Taken out of every section first and put in afterwards, so that no move undoes another.
      const moving: Array<{ to: string; task: TaskRow & { _pos: number } }> = [];
      for (const [key, list] of map) {
        map.set(key, list.filter((t) => {
          if (t.status === 'done' || (!isSafety(t) && (!t.due_date || t.due_date > String(board.data?.today) || asleep(t)))) return true;
          const to = isSafety(t) ? SAFETY : String(t.due_date) < String(board.data?.today) ? OVERDUE : todayId ?? key;
          if (to === key) return true;
          moving.push({ to, task: t });
          return false;
        }));
      }
      for (const m of moving) map.set(m.to, [...(map.get(m.to) ?? []), m.task]);
    }
    for (const [key, list] of map) map.set(key, [...list].sort(fixed(key) ? compareTasks : sort === 'manual' ? (a, b) => a._pos - b._pos || compareTasks(a, b) : inOrder));
    return map;
  }, [tasks.data, board.data, sort, filter, show]);
  useSaidHere((bySection.get(SAFETY) ?? []).map((t) => t.id));

  const reschedule = async () => {
    if (!moving || !newDay) return; setBusy(true);
    const results = await Promise.allSettled(moving.map((t) => api(`/api/o/task/${t.id}`, { method: 'PATCH', json: { due_date: newDay } })));
    const failed = results.flatMap((r) => (r.status === 'rejected' ? [r.reason instanceof Error ? r.reason.message : 'Could not save.'] : [])); const moved = moving.length - failed.length;
    setBusy(false); setMoving(null); void board.refetch(); void tasks.refetch();
    if (!failed.length) void message.success(moved === 1 ? '1 task rescheduled' : `${moved} tasks rescheduled`);
    else void message.warning(`${moved} rescheduled, ${failed.length} not changed: ${[...new Set(failed)].slice(0, 3).join(' ')}`, 8);
  };
  if (board.error || tasks.error) return <Alert type="error" showIcon title="Tasks could not be loaded." action={<Button size="small" onClick={() => { void board.refetch(); void tasks.refetch(); }}>Retry</Button>} />;
  if (board.isPending || tasks.isPending) return <Skeleton active paragraph={{ rows: 8 }} />;
  const sections = board.data!.sections;
  // Overdue (when there is any) and Today stand first; the person's own order of the others is kept.
  const urgent = bySection.get(SAFETY)?.length ? [{ id: SAFETY, name: 'Someone may be in danger', builtin: SAFETY, position: 0 }] : [];
  const late = bySection.get(OVERDUE)?.length ? [{ id: OVERDUE, name: 'Overdue', builtin: OVERDUE, position: 0 }] : [];
  const ordered: Section[] = [...urgent, ...late, ...sections.filter((s) => s.builtin === 'today'), ...sections.filter((s) => s.builtin !== 'today')];
  const movable = sections.filter((s) => s.builtin !== 'today');

  const place = async (taskId: string, sectionId: string, beforeId?: string) => {
    const list = (bySection.get(sectionId) ?? []).filter((t) => t.id !== taskId);
    let position: number;
    const at = beforeId ? list.findIndex((t) => t.id === beforeId) : -1;
    if (at < 0) position = (list.at(-1)?._pos ?? 0) + 1;
    else position = at === 0 ? list[0]!._pos - 1 : (list[at - 1]!._pos + list[at]!._pos) / 2;
    try { await api('/api/tasks/my/place', { json: { taskId, sectionId, position } }); actions.refresh(); }
    catch (e) { void message.error(e instanceof Error ? e.message : 'Could not move task.'); }
  };
  // Several at once keep their order, one after another, before the row they are dropped on.
  const placeAll = async (ids: string[], sectionId: string, beforeId?: string) => {
    if (ids.length === 1) { await place(ids[0]!, sectionId, beforeId); return; }
    const rest = (bySection.get(sectionId) ?? []).filter((t) => !ids.includes(t.id));
    const at = beforeId ? rest.findIndex((t) => t.id === beforeId) : -1;
    const lo = at < 0 ? (rest.at(-1)?._pos ?? 0) : at === 0 ? rest[0]!._pos - 1 : rest[at - 1]!._pos;
    const hi = at < 0 ? lo + ids.length + 1 : rest[at]!._pos;
    try { for (const [i, taskId] of ids.entries()) await api('/api/tasks/my/place', { json: { taskId, sectionId, position: lo + ((hi - lo) * (i + 1)) / (ids.length + 1) } }); }
    catch (e) { void message.error(e instanceof Error ? e.message : 'Could not move tasks.'); }
    actions.refresh();
  };
  const drop = (sectionId: string, beforeId?: string) => (e: DragEvent) => {
    e.preventDefault(); e.stopPropagation();
    const id = e.dataTransfer.getData('text/task');
    setDragging(null);
    if (id && id !== beforeId && !fixed(sectionId)) void placeAll(selected.includes(id) ? selected : [id], sectionId, beforeId);
  };
  const dragProps = (t: TaskRow) => ({ draggable: true, onDragStart: (e: DragEvent) => { e.dataTransfer.setData('text/task', t.id); setDragging(t.id); }, onDragEnd: () => setDragging(null) });

  const renameSection = (s: Section) => {
    let value = s.name;
    modal.confirm({
      title: 'Rename section', icon: null, okText: 'Rename',
      content: <Input defaultValue={s.name} maxLength={80} autoFocus onChange={(e) => { value = e.target.value; }} onPressEnter={() => { void api(`/api/tasks/my/sections/${s.id}`, { method: 'PATCH', json: { name: value } }).then(actions.refresh); Modal.destroyAll(); }} aria-label="Section name" />,
      onOk: async () => { await api(`/api/tasks/my/sections/${s.id}`, { method: 'PATCH', json: { name: value } }); actions.refresh(); },
    });
  };
  const moveSection = async (s: Section, dir: -1 | 1) => {
    const i = movable.findIndex((x) => x.id === s.id);
    const other = movable[i + dir];
    if (!other) return;
    await api(`/api/tasks/my/sections/${s.id}`, { method: 'PATCH', json: { position: other.position } });
    await api(`/api/tasks/my/sections/${other.id}`, { method: 'PATCH', json: { position: s.position } });
    actions.refresh();
  };
  const deleteSection = (s: Section) => modal.confirm({
    title: `Delete “${s.name}”?`, content: 'Its tasks move to Do today, Do next week or Do later by due date.', okText: 'Delete section', okButtonProps: { danger: true },
    onOk: async () => { await api(`/api/tasks/my/sections/${s.id}`, { method: 'DELETE' }); actions.refresh(); },
  });
  const addSection = () => {
    let value = '';
    modal.confirm({
      title: 'Add a section', icon: null, okText: 'Add',
      content: <Input placeholder="Section name" maxLength={80} autoFocus onChange={(e) => { value = e.target.value; }} onPressEnter={() => { if (value.trim()) { void api('/api/tasks/my/sections', { json: { name: value } }).then(actions.refresh); Modal.destroyAll(); } }} aria-label="Section name" />,
      onOk: async () => { await api('/api/tasks/my/sections', { json: { name: value } }); actions.refresh(); },
    });
  };
  const sectionMenu = (s: Section) => ({
    items: [
      { key: 'rename', icon: <EditOutlined />, label: 'Rename' },
      ...(s.builtin === 'today' ? [] : [
        { key: 'up', label: 'Move section up', disabled: movable.findIndex((x) => x.id === s.id) === 0 },
        { key: 'down', label: 'Move section down', disabled: movable.findIndex((x) => x.id === s.id) === movable.length - 1 },
      ]),
      ...(s.builtin ? [] : [{ type: 'divider' as const }, { key: 'delete', icon: <DeleteOutlined />, label: 'Delete section', danger: true }]),
    ],
    onClick: ({ key }: { key: string }) => { if (key === 'rename') renameSection(s); else if (key === 'up') void moveSection(s, -1); else if (key === 'down') void moveSection(s, 1); else if (key === 'delete') deleteSection(s); },
  });
  const moveMenu = (t: TaskRow, current: string) => {
    const list = bySection.get(current) ?? [];
    const at = list.findIndex((x) => x.id === t.id);
    const shift = (dir: -1 | 1) => {
      const other = list[at + dir];
      if (!other) return;
      // Above the one before it, or below the one after it.
      const position = dir === -1 ? (list[at - 2] ? (list[at - 2]!._pos + other._pos) / 2 : other._pos - 1) : (list[at + 2] ? (other._pos + list[at + 2]!._pos) / 2 : other._pos + 1);
      void api('/api/tasks/my/place', { json: { taskId: t.id, sectionId: current, position } }).then(actions.refresh);
    };
    return (
    <Dropdown trigger={['click']} menu={{ items: [
      ...(sort === 'manual' && !fixed(current) ? [{ key: 'up', label: 'Move up', disabled: at <= 0 }, { key: 'down', label: 'Move down', disabled: at < 0 || at >= list.length - 1 }, { type: 'divider' as const }] : []),
      ...sections.filter((s) => s.id !== current).map((s) => ({ key: s.id, label: `Move to ${s.name}` })),
    ], onClick: ({ key }) => (key === 'up' ? shift(-1) : key === 'down' ? shift(1) : void place(t.id, key)) }}>
      <Button size="small" type="text" icon={<MoreOutlined />} aria-label={`Move ${t.subject}`} />
    </Dropdown>
    );
  };

  if (layout === 'calendar') return <MonthCalendar tasks={[...bySection.values()].flat()} today={today} onOpen={onOpen} actions={actions} onAddOnDay={onAddOnDay} />;
  if (layout === 'timeline') return <Timeline tasks={[...bySection.values()].flat()} today={today} onOpen={onOpen} actions={actions} />;

  if (layout === 'board') {
    return (
      <div className="tk-board tk-board-my">
        {ordered.map((s) => {
          const list = bySection.get(s.id) ?? [];
          return (
            <section key={s.id} className={`tk-col${dragging ? ' is-drop' : ''}`} aria-label={s.name} onDragOver={(e) => e.preventDefault()} onDrop={drop(s.id)}>
              <div className="tk-col-head"><Typography.Text strong>{s.name}</Typography.Text><span className="tk-col-count">{list.length}</span></div>
              {some(s.id, list).map((t) => (
                <div key={t.id} className="tk-card" {...dragProps(t)} onDragOver={(e) => e.preventDefault()} onDrop={drop(s.id, t.id)} onClick={() => onOpen(t.id)}>
                  {cover(t.id)}
                  <div className="tk-card-top"><button type="button" className="tk-card-title" onClick={(e) => { e.stopPropagation(); onOpen(t.id); }}>{t.subject}</button><span onClick={(e) => e.stopPropagation()}>{moveMenu(t, s.id)}</span></div>
                  <div className="tk-meta">
                    {t.due_date && <span className={t.due_date < today && t.status !== 'done' ? 'tk-overdue' : undefined}><CalendarOutlined /> {dayjs(t.due_date).format('MMM D')}</span>}
                    {t.member_id && <span>{(t._labels as Record<string, string | null> | undefined)?.member_id ?? 'Member'}</span>}
                  </div>
                </div>
              ))}
              {more(s.id, list)}
              {!fixed(s.id) && <QuickRow today={today} due={s.builtin === 'today' ? today : null} sectionId={s.id} into={s.name} label={`Add task to ${s.name}`} onAdded={actions.refresh} />}
            </section>
          );
        })}
        <Button className="tk-add-section-col" icon={<PlusOutlined />} onClick={addSection}>Add section</Button>
      </div>
    );
  }

  const total = [...bySection.values()].reduce((n, l) => n + l.length, 0);
  const cut = tasks.data && tasks.data.total > tasks.data.records.length ? <Alert className="ss-gap-bottom" type="warning" showIcon title={`The first ${tasks.data.records.length.toLocaleString()} of ${tasks.data.total.toLocaleString()} tasks are shown, earliest due date first.`} /> : null;
  const all = [...bySection.values()].flat();
  const label = (list: string, value: string) => option(list, value)?.label ?? value;
  const grouped = group ? groupTasks([...all].sort(inOrder), group, then, today, label, fields) : null;
  // Rows in the order they are on screen, for Shift-click.
  const shownRows = grouped ? grouped.flatMap((g) => (g.parts ? g.parts.flatMap((p) => some(`g:${g.key}/${p.key}`, p.rows)) : some(`g:${g.key}`, g.rows))) : ordered.flatMap((s) => (collapsed.includes(s.id) ? [] : some(s.id, bySection.get(s.id) ?? [])));
  const select = (id: string, how: 'one' | 'range') => {
    const from = shownRows.findIndex((t) => t.id === anchor); const to = shownRows.findIndex((t) => t.id === id);
    if (how === 'range' && from >= 0 && to >= 0) setSelected([...new Set([...selected, ...shownRows.slice(Math.min(from, to), Math.max(from, to) + 1).map((t) => t.id)])]);
    else setSelected(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);
    setAnchor(id);
  };
  // The names of the columns, once, above the list (Attio's tasks).
  // A column that says nothing in any row shown is left out.
  const bare = [!all.some((t) => t.priority && t.priority !== 'normal') && 'no-priority', !all.some((t) => t.member_id) && 'no-member'].filter(Boolean).join(' ');
  const heads = !phone && total > 0 ? <div className={selecting ? 'tk-row tk-row-my tk-heads is-selecting' : 'tk-row tk-row-my tk-heads'} aria-hidden>{selecting && <span />}<span /><span>Task</span><span className="tk-priority-cell">Priority</span><span>Due date</span><span className="tk-col-member">Member</span><span>Area</span></div> : null;
  const box = (t: TaskRow) => (selecting || choosing ? <Checkbox className="tk-select" checked={selected.includes(t.id)} onChange={() => select(t.id, 'one')} aria-label={`Select ${t.subject}`} /> : undefined);
  const bar = <BulkBar tasks={all.filter((t) => selected.includes(t.id))} sections={grouped ? [] : movable} onMove={(ids, sectionId) => placeAll(ids, sectionId)} onDone={actions.refresh} onClear={done} phone={phone} />;
  const toggle = (id: string) => setCollapsed(collapsed.includes(id) ? collapsed.filter((x) => x !== id) : [...collapsed, id]);
  const row = (t: TaskRow, key: string, extra?: { drag?: Record<string, unknown>; trailing?: ReactNode }) => (
    <TaskRowView task={t} today={today} open={openId === t.id} onOpen={onOpen} actions={actions} draggableProps={extra?.drag} trailing={extra?.trailing} leading={box(t)}
      columns={!phone} selected={selected.includes(t.id)} onSelect={(how) => select(t.id, how)}
      choosing={choosing} touch={phone ? hold(choosing, () => { onSelecting(true); select(t.id, 'one'); }, () => select(t.id, 'one')) : undefined} onAddBelow={() => setBelow(`${key}:${t.id}`)} />
  );
  const addBelow = (t: TaskRow, key: string, props: { values?: Record<string, unknown>; sectionId?: string; position?: number }) => (below === `${key}:${t.id}` ? (
    <QuickRow key={`below-${t.id}`} today={today} label={`Add task below ${t.subject}`} autoFocus onClose={() => setBelow(null)} onAdded={(id) => { setBelow(`${key}:${id}`); actions.refresh(); }} {...props} />
  ) : null);

  if (grouped) {
    const part = (g: Group, key: string, sub: boolean) => (
      <section key={key} className={sub ? 'tk-subgroup' : 'tk-group tk-section'} aria-label={g.name}>
        <div className="tk-section-head">
          <button type="button" className="tk-section-toggle" aria-expanded={!collapsed.includes(key)} onClick={() => toggle(key)}>
            <DownOutlined className={collapsed.includes(key) ? 'is-closed' : undefined} /> <span className="tk-section-name">{g.name}</span> <span className="tk-group-count">{g.rows.length}</span>
          </button>
        </div>
        {!collapsed.includes(key) && (g.parts ? g.parts.map((p) => part(p, `${key}/${p.key}`, true)) : <>{some(key, g.rows).map((t) => (
          <div key={t.id}>{row(t, key)}{addBelow(t, key, { values: g.values })}</div>
        ))}{more(key, g.rows)}</>)}
      </section>
    );
    return (
      <div className={`tk-list tk-list-my tk-cols ${bare}`}>
        {bar}{choosing && createPortal(<div className="ss-choose-line" role="status">
        <b>{selected.length ? '' : 'Select tasks'}</b>
        <Button type="link" className="ss-choose-all" onClick={() => { setSelected(shownRows.map((t) => t.id)); }}>Select all</Button>
        <Button type="link" onClick={done}>Done</Button>
      </div>, document.body)}{cut}{heads}
        {total === 0 && <Empty className="tk-empty-my" image={Empty.PRESENTED_IMAGE_SIMPLE} description="No tasks" />}
        {grouped.map((g) => part(g, `g:${g.key}`, false))}
      </div>
    );
  }

  return (
    <div className={`tk-list tk-list-my tk-cols ${bare}`}>
      {bar}{choosing && createPortal(<div className="ss-choose-line" role="status">
        <b>{selected.length ? '' : 'Select tasks'}</b>
        <Button type="link" className="ss-choose-all" onClick={() => { setSelected(shownRows.map((t) => t.id)); }}>Select all</Button>
        <Button type="link" onClick={done}>Done</Button>
      </div>, document.body)}{cut}{heads}
      {moving && (
        <Modal open title={`Reschedule ${moving.length === 1 ? '1 overdue task' : `${moving.length} overdue tasks`}`} okText="Reschedule" okButtonProps={{ disabled: !newDay, loading: busy }} onCancel={() => setMoving(null)} onOk={() => void reschedule()}>
          <label className="tk-resched-day"><span>New due date</span><DateInput value={newDay ?? undefined} onChange={(v) => setNewDay(v ?? null)} min={today} aria-label="New due date" /></label>
        </Modal>
      )}
      {total === 0 && show === 'incomplete' && <Empty className="tk-empty-my" image={Empty.PRESENTED_IMAGE_SIMPLE} description="No tasks assigned" />}
      {ordered.map((s) => {
        const list = bySection.get(s.id) ?? [];
        const closed = collapsed.includes(s.id);
        const due = s.builtin === 'today' ? today : null;
        // A section with nothing in it is one line that takes a task; a task can be dropped on it too.
        if (!phone && !list.length && !fixed(s.id) && show !== 'completed') return (
          <section key={s.id} className={`tk-group tk-section tk-empty-line${dragging ? ' is-drop' : ''}`} aria-label={s.name} onDragOver={(e) => e.preventDefault()} onDrop={drop(s.id)}>
            <span className="tk-section-name">{s.name}</span>
            <QuickRow today={today} due={due} sectionId={s.id} into={s.name} label={`Add task to ${s.name}`} onAdded={actions.refresh} />
            <Dropdown trigger={['click']} menu={sectionMenu(s)}><Button size="small" type="text" icon={<MoreOutlined />} aria-label={`Section options for ${s.name}`} /></Dropdown>
          </section>
        );
        return (
          <section key={s.id} className={`tk-group tk-section${dragging ? ' is-drop' : ''}`} aria-label={s.name} onDragOver={(e) => e.preventDefault()} onDrop={drop(s.id)}>
            <div className="tk-section-head">
              <button type="button" className="tk-section-toggle" aria-expanded={!closed} onClick={() => toggle(s.id)}>
                <DownOutlined className={closed ? 'is-closed' : undefined} /> <span className={s.id === SAFETY ? 'tk-section-name is-bad' : 'tk-section-name'}>{s.name}</span> <span className="tk-group-count">{list.length}</span>
              </button>
              {phone && s.id === OVERDUE && can('task.edit') && list.length > 0 && <Button type="link" size="small" className="tk-resched" onClick={() => { setNewDay(null); setMoving(list); }}>Reschedule</Button>}
              {!fixed(s.id) && <Dropdown trigger={['click']} menu={sectionMenu(s)}><Button size="small" type="text" icon={<MoreOutlined />} aria-label={`Section options for ${s.name}`} /></Dropdown>}
            </div>
            {!closed && (
              <>
                {some(s.id, list).map((t, i) => (
                  <div key={t.id} onDragOver={(e) => e.preventDefault()} onDrop={drop(s.id, t.id)}>
                    {row(t, s.id, { drag: dragProps(t), trailing: moveMenu(t, s.id) })}
                    {addBelow(t, s.id, fixed(s.id) ? { values: { due_date: today } } : { sectionId: s.id, position: list[i + 1] ? (t._pos + list[i + 1]!._pos) / 2 : t._pos + 1, values: due ? { due_date: due } : undefined })}
                  </div>
                ))}
                {more(s.id, list)}
                {show !== 'completed' && !fixed(s.id) && <QuickRow today={today} due={due} sectionId={s.id} into={s.name} label={`Add task to ${s.name}`} onAdded={actions.refresh} />}
              </>
            )}
          </section>
        );
      })}
      <Button type="text" icon={<PlusOutlined />} onClick={addSection} className="tk-add-section">Add section</Button>
    </div>
  );
}
