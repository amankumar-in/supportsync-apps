// My tasks, after Asana's My Tasks (docs/requirements/tasks-rebuild-precedents.md): only my tasks, in sections I can
// arrange (Recently assigned, Today, Upcoming, Later and my own), shown as a list, a board or a month calendar.
// Dates move tasks up on their own (the server decides where each task sits); I can drag a task anywhere, or use its
// menu to move it without dragging.
import { agencyToday } from '../../lib/format';
import { CalendarOutlined, DeleteOutlined, DownOutlined, EditOutlined, LeftOutlined, MoreOutlined, PlusOutlined, RightOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Dropdown, Empty, Input, Modal, Popover, Skeleton, Typography } from 'antd';
import dayjs from 'dayjs';
import { useMemo, useState, type DragEvent } from 'react';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { listRecords } from '../../lib/records';
import { parseQuickAdd } from './quickAdd';
import { TaskRowView, useTaskActions } from './TaskRowView';
import { compareTasks, type TaskRow } from './taskUtils';

export type MyLayout = 'list' | 'board' | 'calendar';
export type MyShow = 'incomplete' | 'completed' | 'all';
export type MySort = 'manual' | 'due' | 'priority' | 'alpha';
interface Section { id: string; name: string; builtin: string | null; position: number }
interface Board { sections: Section[]; placements: Array<{ taskId: string; sectionId: string; position: number }>; today: string }

const OVERDUE = 'overdue';
const PRIORITY_RANK: Record<string, number> = { urgent: 0, high: 1, normal: 2, low: 3 };
const sorters: Record<Exclude<MySort, 'manual'>, (a: TaskRow, b: TaskRow) => number> = {
  due: compareTasks,
  priority: (a, b) => (PRIORITY_RANK[a.priority ?? 'normal'] ?? 2) - (PRIORITY_RANK[b.priority ?? 'normal'] ?? 2) || compareTasks(a, b),
  alpha: (a, b) => a.subject.localeCompare(b.subject),
};

export interface MyFilter { q: string; type: string | null; priority: string | null; due: 'week' | 'overdue' | null }
export function MyTasks({ layout, show, sort, openId, onOpen, filter, onAddOnDay }: { layout: MyLayout; show: MyShow; sort: MySort; openId: string | null; onOpen: (id: string) => void; filter: MyFilter; onAddOnDay?: (day: string) => void }) {
  const { meta } = useMeta();
  const { message, modal } = App.useApp();
  const actions = useTaskActions(onOpen);
  const me = meta.user.id;
  const board = useQuery({ queryKey: ['tasks', 'my', show], queryFn: () => api<Board>(`/api/tasks/my?show=${show}`), refetchInterval: 60_000 });
  const tasks = useQuery({
    queryKey: ['records', 'task', 'my-tasks', show],
    queryFn: () => listRecords('task', {
      filters: [{ field: 'assignee_id', op: 'eq', value: me }, ...(show === 'incomplete' ? [{ field: 'status', op: 'in' as const, value: ['open', 'in_progress', 'waiting'] }] : show === 'completed' ? [{ field: 'status', op: 'eq' as const, value: 'done' }] : [{ field: 'status', op: 'ne' as const, value: 'cancelled' }])],
      sort: [{ field: 'due_date', dir: 'asc' }], pageSize: 500,
    }),
    refetchInterval: 60_000,
  });
  const [collapsed, setCollapsed] = useState<string[]>([]);
  const [dragging, setDragging] = useState<string | null>(null);
  const today = board.data?.today ?? agencyToday();

  const bySection = useMemo(() => {
    const term = filter.q.trim().toLowerCase();
    const weekEnd = dayjs(board.data?.today).add(7, 'day').format('YYYY-MM-DD');
    const keep = (t: TaskRow) => (!term || [t.subject, t.description, (t._labels as Record<string, string | null> | undefined)?.member_id, ...(t.labels ?? [])].some((v) => v && String(v).toLowerCase().includes(term)))
      && (!filter.type || t.type === filter.type) && (!filter.priority || t.priority === filter.priority)
      && (!filter.due || (filter.due === 'overdue' ? Boolean(t.due_date && t.due_date < String(board.data?.today)) : Boolean(t.due_date && t.due_date <= weekEnd)));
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
          if (t.status === 'done' || !t.due_date || t.due_date > String(board.data?.today)) return true;
          const to = t.due_date < String(board.data?.today) ? OVERDUE : todayId ?? key;
          if (to === key) return true;
          moving.push({ to, task: t });
          return false;
        }));
      }
      for (const m of moving) map.set(m.to, [...(map.get(m.to) ?? []), m.task]);
    }
    for (const [key, list] of map) map.set(key, [...list].sort(key === OVERDUE ? compareTasks : sort === 'manual' ? (a, b) => a._pos - b._pos || compareTasks(a, b) : sorters[sort]));
    return map;
  }, [tasks.data, board.data, sort, filter, show]);

  if (board.error || tasks.error) return <Alert type="error" showIcon title="Tasks could not be loaded." action={<Button size="small" onClick={() => { void board.refetch(); void tasks.refetch(); }}>Retry</Button>} />;
  if (board.isPending || tasks.isPending) return <Skeleton active paragraph={{ rows: 8 }} />;
  const sections = board.data!.sections;
  // Overdue (when there is any) and Today stand first; the person's own order of the others is kept.
  const late = bySection.get(OVERDUE)?.length ? [{ id: OVERDUE, name: 'Overdue', builtin: OVERDUE, position: 0 }] : [];
  const ordered: Section[] = [...late, ...sections.filter((s) => s.builtin === 'today'), ...sections.filter((s) => s.builtin !== 'today')];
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
  const drop = (sectionId: string, beforeId?: string) => (e: DragEvent) => {
    e.preventDefault(); e.stopPropagation();
    const id = e.dataTransfer.getData('text/task');
    setDragging(null);
    if (id && id !== beforeId && sectionId !== OVERDUE) void place(id, sectionId, beforeId);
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
    title: `Delete “${s.name}”?`, content: 'Its tasks move to Today, Upcoming or Later by due date.', okText: 'Delete section', okButtonProps: { danger: true },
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
      ...(sort === 'manual' && current !== OVERDUE ? [{ key: 'up', label: 'Move up', disabled: at <= 0 }, { key: 'down', label: 'Move down', disabled: at < 0 || at >= list.length - 1 }, { type: 'divider' as const }] : []),
      ...sections.filter((s) => s.id !== current).map((s) => ({ key: s.id, label: `Move to ${s.name}` })),
    ], onClick: ({ key }) => (key === 'up' ? shift(-1) : key === 'down' ? shift(1) : void place(t.id, key)) }}>
      <Button size="small" type="text" icon={<MoreOutlined />} aria-label={`Move ${t.subject}`} />
    </Dropdown>
    );
  };

  if (layout === 'calendar') return <MonthCalendar tasks={[...bySection.values()].flat()} today={today} onOpen={onOpen} actions={actions} onAddOnDay={onAddOnDay} />;

  if (layout === 'board') {
    return (
      <div className="tk-board tk-board-my">
        {ordered.map((s) => {
          const list = bySection.get(s.id) ?? [];
          return (
            <section key={s.id} className={`tk-col${dragging ? ' is-drop' : ''}`} aria-label={s.name} onDragOver={(e) => e.preventDefault()} onDrop={drop(s.id)}>
              <div className="tk-col-head"><Typography.Text strong>{s.name}</Typography.Text><span className="tk-col-count">{list.length}</span></div>
              {list.map((t) => (
                <div key={t.id} className="tk-card" {...dragProps(t)} onDragOver={(e) => e.preventDefault()} onDrop={drop(s.id, t.id)} onClick={() => onOpen(t.id)} role="button" tabIndex={0} aria-label={t.subject} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(t.id); } }}>
                  <div className="tk-card-top"><div className="tk-card-title">{t.subject}</div><span onClick={(e) => e.stopPropagation()}>{moveMenu(t, s.id)}</span></div>
                  <div className="tk-meta">
                    {t.due_date && <span className={t.due_date < today && t.status !== 'done' ? 'tk-overdue' : undefined}><CalendarOutlined /> {dayjs(t.due_date).format('MMM D')}</span>}
                    {t.member_id && <span>{(t._labels as Record<string, string | null> | undefined)?.member_id ?? 'Member'}</span>}
                  </div>
                </div>
              ))}
              {s.id !== OVERDUE && <InlineAdd sectionId={s.id} section={s} today={today} onAdded={actions.refresh} />}
            </section>
          );
        })}
        <Button className="tk-add-section-col" icon={<PlusOutlined />} onClick={addSection}>Add section</Button>
      </div>
    );
  }

  const total = [...bySection.values()].reduce((n, l) => n + l.length, 0);
  return (
    <div className="tk-list tk-list-my">
      {total === 0 && show === 'incomplete' && <Empty className="tk-empty-my" image={Empty.PRESENTED_IMAGE_SIMPLE} description="No tasks assigned" />}
      {ordered.map((s) => {
        const list = bySection.get(s.id) ?? [];
        const closed = collapsed.includes(s.id);
        return (
          <section key={s.id} className={`tk-group tk-section${dragging ? ' is-drop' : ''}`} aria-label={s.name} onDragOver={(e) => e.preventDefault()} onDrop={drop(s.id)}>
            <div className="tk-section-head">
              <button type="button" className="tk-section-toggle" aria-expanded={!closed} onClick={() => setCollapsed(closed ? collapsed.filter((x) => x !== s.id) : [...collapsed, s.id])}>
                <DownOutlined className={closed ? 'is-closed' : undefined} /> <span className="tk-section-name">{s.name}</span> <span className="tk-group-count">{list.length}</span>
              </button>
              {s.id !== OVERDUE && <Dropdown trigger={['click']} menu={sectionMenu(s)}><Button size="small" type="text" icon={<MoreOutlined />} aria-label={`Section options for ${s.name}`} /></Dropdown>}
            </div>
            {!closed && (
              <>
                {list.map((t) => (
                  <div key={t.id} onDragOver={(e) => e.preventDefault()} onDrop={drop(s.id, t.id)}>
                    <TaskRowView task={t} today={today} open={openId === t.id} onOpen={onOpen} actions={actions} draggableProps={dragProps(t)} trailing={moveMenu(t, s.id)} />
                  </div>
                ))}
                {show !== 'completed' && s.id !== OVERDUE && <InlineAdd sectionId={s.id} section={s} today={today} onAdded={actions.refresh} />}
              </>
            )}
          </section>
        );
      })}
      <Button type="text" icon={<PlusOutlined />} onClick={addSection} className="tk-add-section">Add section</Button>
    </div>
  );
}

/** "Add task" at the foot of a section (Asana adds the row in the section you are in). Typed dates, !priority and #labels work. */
function InlineAdd({ sectionId, section, today, onAdded }: { sectionId: string; section: Section; today: string; onAdded: () => void }) {
  const { meta } = useMeta();
  const { message } = App.useApp();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const add = async () => {
    const parsed = parseQuickAdd(text, today, meta.people.filter((p) => p.status === 'active').map((p) => ({ id: p.id, name: p.name })));
    if (!parsed.subject) return;
    setBusy(true);
    try {
      const due = parsed.due ?? (section.builtin === 'today' ? today : null);
      const created = await api<{ id: string }>('/api/o/task', { json: { subject: parsed.subject, due_date: due, due_time: parsed.time, priority: parsed.priority ?? 'normal', assignee_id: parsed.assigneeId ?? meta.user.id, labels: parsed.labels.length ? parsed.labels : undefined, recurrence: parsed.recurrence, status: 'open', type: 'to_do' } });
      const mine = !parsed.assigneeId || parsed.assigneeId === meta.user.id;
      if (mine) await api('/api/tasks/my/place', { json: { taskId: created.id, sectionId } });
      setText(''); onAdded();
      const person = meta.people.find((p) => p.id === parsed.assigneeId)?.name;
      void message.success(mine ? `Added to ${section.name}${due ? `, due ${dayjs(due).format('ddd, MMM D')}` : ''}` : `Assigned to ${person ?? 'user'}${due ? `, due ${dayjs(due).format('ddd, MMM D')}` : ''}`);
    } catch (e) { void message.error(e instanceof Error ? e.message : 'Could not add.'); } finally { setBusy(false); }
  };
  return (
    <div className="tk-inline-add">
      <PlusOutlined aria-hidden />
      <Input variant="borderless" size="small" placeholder="Add task" value={text} onChange={(e) => setText(e.target.value)} onPressEnter={() => void add()} disabled={busy} aria-label={`Add task to ${section.name}`} />
    </div>
  );
}

/** Month calendar of my tasks by due date (Asana My Tasks calendar). Drag a task to another day to change its due date. */
function MonthCalendar({ tasks, today, onOpen, actions, onAddOnDay }: { tasks: TaskRow[]; today: string; onOpen: (id: string) => void; actions: ReturnType<typeof useTaskActions>; onAddOnDay?: (day: string) => void }) {
  const [month, setMonth] = useState(() => dayjs(today).startOf('month'));
  const start = month.startOf('week');
  const days = Array.from({ length: 42 }, (_, i) => start.add(i, 'day'));
  const byDay = new Map<string, TaskRow[]>();
  for (const t of tasks) if (t.due_date) byDay.set(t.due_date.slice(0, 10), [...(byDay.get(t.due_date.slice(0, 10)) ?? []), t]);
  const undatedList = tasks.filter((t) => !t.due_date);
  const dropOn = (day: string) => (e: DragEvent) => {
    e.preventDefault(); const id = e.dataTransfer.getData('text/task'); const t = tasks.find((x) => x.id === id);
    if (t && t.due_date?.slice(0, 10) !== day) { const before = t.due_date; void actions.patch(t, { due_date: day }).then(() => actions.undoable(`Due ${dayjs(day).format('ddd, MMM D')}`, () => void actions.patch(t, { due_date: before }, 'Date restored'))); }
  };
  // Two lines: the time, then as much of the subject as fits.
  const item = (t: TaskRow, key: string) => (
    <button key={t.id} type="button" draggable onDragStart={(e) => e.dataTransfer.setData('text/task', t.id)} className={`tk-cal-item${t.status === 'done' ? ' is-done' : ''}${key < today && t.status !== 'done' ? ' is-overdue' : ''}`} onClick={() => onOpen(t.id)} title={t.subject}>
      <span>{t.due_time ? <strong>{dayjs(`2000-01-01T${t.due_time}`).format('h:mm A')} </strong> : null}{t.subject}</span>
    </button>
  );
  return (
    <div className="tk-cal">
      <div className="tk-cal-head">
        <Button icon={<LeftOutlined />} aria-label="Previous month" onClick={() => setMonth(month.subtract(1, 'month'))} />
        <Button onClick={() => setMonth(dayjs(today).startOf('month'))}>Today</Button>
        <Button icon={<RightOutlined />} aria-label="Next month" onClick={() => setMonth(month.add(1, 'month'))} />
        <Typography.Title level={5} className="tk-cal-title">{month.format('MMMM YYYY')}</Typography.Title>

      </div>
      <div className="tk-cal-wrap">
      <div className="tk-cal-grid" role="grid" aria-label={month.format('MMMM YYYY')}>
        {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => <div key={d} className="tk-cal-dow" role="columnheader">{d}</div>)}
        {days.map((d) => {
          const key = d.format('YYYY-MM-DD');
          const list = byDay.get(key) ?? [];
          return (
            <div key={key} role="gridcell" className={`tk-cal-cell${d.month() !== month.month() ? ' is-other' : ''}${key === today ? ' is-today' : ''}`} onDragOver={(e) => e.preventDefault()} onDrop={dropOn(key)}>
              {onAddOnDay ? <button type="button" className="tk-cal-date tk-cal-add" onClick={() => onAddOnDay(key)} aria-label={`Add task on ${d.format('dddd, MMMM D')}`} title="Add task">{d.date()}</button> : <span className="tk-cal-date">{d.date()}</span>}
              {list.slice(0, 3).map((t) => item(t, key))}
              {list.length > 3 && (
                <Popover trigger="click" title={d.format('dddd, MMM D')} content={<div className="tk-cal-all">{list.map((t) => item(t, key))}</div>}>
                  <Button type="link" size="small" className="tk-cal-more">+{list.length - 3} more</Button>
                </Popover>
              )}
            </div>
          );
        })}
      </div>
      <aside className="tk-cal-tray" aria-label="No due date" onDragOver={(e) => e.preventDefault()}>
        <Typography.Text strong>No due date <span className="tk-group-count">{undatedList.length}</span></Typography.Text>
        {undatedList.slice(0, 40).map((t) => <button key={t.id} type="button" draggable onDragStart={(e) => e.dataTransfer.setData('text/task', t.id)} className="tk-cal-item" onClick={() => onOpen(t.id)} title={t.subject}>{t.subject}</button>)}
      </aside>
      </div>
    </div>
  );
}
