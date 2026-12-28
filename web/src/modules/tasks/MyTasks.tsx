// My tasks, after Asana's My Tasks (docs/requirements/tasks-rebuild-precedents.md): only my tasks, in sections I can
// arrange (Recently assigned, Do today, Next 7 days, Do later and my own), shown as a list, a board or a month calendar.
// Dates move tasks up on their own (the server decides where each task sits); I can drag a task anywhere, or use its
// menu to move it without dragging.
import { TaskSummaryButton } from './Summary';
import { LeadTask, type DayCounts } from './UpNext';
import { useSize } from '../../ui/size';
import { agencyToday, count } from '../../lib/format';
import { DeleteOutlined, DownOutlined, EditOutlined, MoreOutlined, PlusOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Checkbox, Dropdown, Input, Modal, Skeleton } from 'antd';
import dayjs from 'dayjs';
import { Fragment, useEffect, useMemo, useState, type DragEvent, type ReactNode } from 'react';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { listEvery } from '../../lib/records';
import { Clear } from './Clear';
import { Face } from '../../ui/Face';
import { BulkBar } from './BulkBar';
import { Bundled } from './Bundled';
import { byOwn, groupFields, groupTasks, type Group, type GroupField } from './grouping';
import { QuickRow } from './QuickRow';
import { MonthCalendar, Timeline } from './ScheduleViews';
import { useTaskCovers } from './TaskCover';
import { TaskRowView, useLeading, useNarrow, useTaskActions } from './TaskRowView';
import { useSaidHere } from '../../lib/said-here';
import { compareTasks, isSafety, isToRead, type TaskRow } from './taskUtils';

export type MyLayout = 'list' | 'board' | 'calendar' | 'timeline';
export type MyShow = 'incomplete' | 'completed' | 'all';
export type MySort = 'manual' | 'due' | 'priority' | 'alpha' | 'created' | 'updated' | `own:${string}`;
interface Section { id: string; name: string; builtin: string | null; position: number }
interface Board { sections: Section[]; placements: Array<{ taskId: string; sectionId: string; position: number }>; today: string }

const SAFETY = 'safety'; const READ = 'read'; const OVERDUE = 'overdue'; const fixed = (id: string) => id === OVERDUE || id === SAFETY || id === READ; const STEP = 100;
const PRIORITY_RANK: Record<string, number> = { urgent: 0, high: 1, normal: 2, low: 3 };
const sorters: Record<Exclude<MySort, 'manual' | `own:${string}`>, (a: TaskRow, b: TaskRow) => number> = {
  due: compareTasks,
  priority: (a, b) => (PRIORITY_RANK[a.priority ?? 'normal'] ?? 2) - (PRIORITY_RANK[b.priority ?? 'normal'] ?? 2) || compareTasks(a, b),
  alpha: (a, b) => a.subject.localeCompare(b.subject),
  created: (a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')),
  updated: (a, b) => String(b.updated_at ?? '').localeCompare(String(a.updated_at ?? '')),
};

export interface MyFilter { q: string; type: string | null; priority: string | null; due: 'week' | 'overdue' | null }
export function MyTasks({ waiting, layout, show, sort, group, then, selecting, openId, onOpen, filter, onAddOnDay, hide, same, onCount, onStart }: { /** The queue of the day, offered on the first card of a phone. */ onStart?: () => void; /** The rows of approvals and fixes, placed among the sections of the list. */ waiting?: ReactNode; /** How many tasks the status, the search and the filters leave, and how many of them are `same`. */ onCount?: (kept: number, same: number, day: DayCounts) => void; /** Tasks that an approval or a billing fix about the same record stands for: counted always, left out with `hide`. */ same?: string[]; /** Leave the `same` tasks out: their other row is in the list. */ hide?: boolean; layout: MyLayout; show: MyShow; sort: MySort; group: GroupField | null; then: GroupField | null; /** Boxes to tick, for a screen without Ctrl and Shift. */ selecting: boolean; openId: string | null; onOpen: (id: string) => void; filter: MyFilter; onAddOnDay?: (day: string) => void }) {
  const { meta, option, object } = useMeta();
  const { message, modal } = App.useApp();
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
    const passing = ((tasks.data?.records ?? []) as unknown as TaskRow[]).filter(keep);
    const twice = passing.filter((t) => same?.includes(t.id)).length;
    const rows = new Map(passing.filter((t) => !(hide && same?.includes(t.id))).map((t) => [t.id, t]));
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
          const to = isSafety(t) ? SAFETY : isToRead(t) ? READ : String(t.due_date) < String(board.data?.today) ? OVERDUE : todayId ?? key;
          if (to === key) return true;
          moving.push({ to, task: t });
          return false;
        }));
      }
      for (const m of moving) map.set(m.to, [...(map.get(m.to) ?? []), m.task]);
    }
    for (const [key, list] of map) map.set(key, [...list].sort(fixed(key) ? compareTasks : sort === 'manual' ? (a, b) => a._pos - b._pos || compareTasks(a, b) : inOrder));
    return Object.assign(map, { kept: passing.length, hidden: twice });
  }, [tasks.data, board.data, sort, filter, show, hide, same]);
  const loaded = Boolean(tasks.data && board.data); const { kept, hidden } = bySection;
  // The band over the list says the same numbers as the heads of the sections.
  const todayKey = board.data?.sections.find((s) => s.builtin === 'today')?.id; const inSection = (id?: string) => (id ? bySection.get(id)?.length ?? 0 : 0); const urgentNow = inSection(SAFETY); const readNow = inSection(READ); const lateNow = inSection(OVERDUE); const todayNow = inSection(todayKey);
  useEffect(() => { if (loaded) onCount?.(kept, hidden, { urgent: urgentNow, read: readNow, late: lateNow, today: todayNow }); }, [loaded, kept, hidden, urgentNow, readNow, lateNow, todayNow]); // eslint-disable-line react-hooks/exhaustive-deps
  // The first row of the list: open beside it on a computer, a card of its own over it on a phone.
  const leading = [SAFETY, READ, OVERDUE, todayKey, ...(board.data?.sections ?? []).map((s) => s.id)].map((k) => (k ? bySection.get(k)?.[0] : undefined)).find(Boolean);
  useLeading(loaded ? leading?.id ?? null : undefined);
  const phone = useSize() === 'phone'; const beside = useNarrow() && !phone; const [empties, setEmpties] = useState(false); const [column, setColumn] = useState<string | null>(null);
  const lead = phone && layout === 'list' && !group && !selecting && show === 'incomplete' ? bySection.get(OVERDUE)?.[0] ?? (inSection(SAFETY) + inSection(READ) ? undefined : bySection.get(todayKey ?? '')?.[0]) : undefined;
  useSaidHere((bySection.get(SAFETY) ?? []).map((t) => t.id));

  if (board.error || tasks.error) return <Alert type="error" showIcon title="Tasks could not be loaded." action={<Button size="small" onClick={() => { void board.refetch(); void tasks.refetch(); }}>Retry</Button>} />;
  if (board.isPending || tasks.isPending) return <Skeleton active paragraph={{ rows: 8 }} />;
  const sections = board.data!.sections;
  // Danger, messages to read, Late (each when there is any) and Today stand first; the person's own order of the others is kept.
  const urgent = bySection.get(SAFETY)?.length ? [{ id: SAFETY, name: 'Someone may be in danger', builtin: SAFETY, position: 0 }] : [];
  const read = bySection.get(READ)?.length ? [{ id: READ, name: 'Messages to read first', builtin: READ, position: 0 }] : [];
  const late = bySection.get(OVERDUE)?.length ? [{ id: OVERDUE, name: 'Late', builtin: OVERDUE, position: 0 }] : [];
  const ordered: Section[] = [...urgent, ...read, ...late, ...sections.filter((s) => s.builtin === 'today'), ...sections.filter((s) => s.builtin !== 'today')];
  // What waits for an approval or a fix stands under danger and what is late, above the person's own sections.
  const firstOwn = ordered.findIndex((s) => !fixed(s.id));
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
    // Both move or neither: a refused second step puts the first one back, so that no two sections share a place.
    try { await api(`/api/tasks/my/sections/${other.id}`, { method: 'PATCH', json: { position: s.position } }); }
    catch (e) { await api(`/api/tasks/my/sections/${s.id}`, { method: 'PATCH', json: { position: s.position } }).catch(() => undefined); void message.error(e instanceof Error ? e.message : 'Could not save.'); }
    actions.refresh();
  };
  const deleteSection = (s: Section) => modal.confirm({
    title: `Delete “${s.name}”?`, content: 'Its tasks move to Do today, Next 7 days or Do later by due date.', okText: 'Delete section', okButtonProps: { danger: true },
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
    // On a phone one column at a time, chosen from the row of them on top (Structured, Google Calendar's day strip).
    const seen = ordered.find((s) => s.id === column) ?? ordered.find((s) => bySection.get(s.id)?.length) ?? ordered[0]; const short = (s: Section) => (s.builtin ? s.name.replace(/^Do (.)/, (_, c: string) => c.toUpperCase()).replace(/^Recently assigned$/, 'Recent').replace(/^Next 7 days$/, '7 days').replace(/^Someone may be in danger$/, 'Danger').replace(/^Messages to read first$/, 'To read') : s.name);
    return (
      <>
        {phone && <div className="tk-days" role="group" aria-label="Section">{ordered.map((s) => <button key={s.id} type="button" className={s.id === seen?.id ? 'is-on' : undefined} aria-pressed={s.id === seen?.id} onClick={() => setColumn(s.id)}><span>{short(s)}</span><b>{bySection.get(s.id)?.length ?? 0}</b></button>)}</div>}
      <div className="tk-board tk-board-my">
        {(phone && seen ? [seen] : ordered).map((s) => {
          const list = bySection.get(s.id) ?? [];
          return (
            <section key={s.id} className={`tk-col${dragging ? ' is-drop' : ''}${s.id === OVERDUE ? ' is-late' : ''}`} aria-label={s.name} onDragOver={(e) => e.preventDefault()} onDrop={drop(s.id)}>
              {!phone && <h2 className="tk-col-head">{s.name} <span className="tk-col-count">{list.length}</span></h2>}
              {some(s.id, list).map((t) => {
                const who = (t._labels as Record<string, string | null> | undefined)?.member_id ?? 'Member'; const overdue = t.due_date && t.due_date < today && t.status !== 'done';
                return (
                <div key={t.id} className="tk-card ss-box" {...dragProps(t)} onDragOver={(e) => e.preventDefault()} onDrop={drop(s.id, t.id)} onClick={() => onOpen(t.id)}>
                  {cover(t.id)}
                  <button type="button" className="tk-card-title l-medium" onClick={(e) => { e.stopPropagation(); onOpen(t.id); }}>{t.subject.replace(/(?<=[A-Z])-(?=\d)/g, '\u2011')}</button><span className="tk-card-more" onClick={(e) => e.stopPropagation()}>{moveMenu(t, s.id)}</span>
                  {(t.member_id || t.due_date) && <div className="tk-meta">
                    {t.member_id && <span className="tk-card-who"><Face name={who} size="small" /><span>{who}</span></span>}
                    {t.due_date && <span className={overdue ? 'tk-overdue' : undefined}>{overdue ? `${count(dayjs(today).diff(dayjs(t.due_date), 'day'), 'day')} late` : dayjs(t.due_date).format('MMM D')}</span>}
                  </div>}
                </div>
                );
              })}
              {more(s.id, list)}
              {!fixed(s.id) && <QuickRow today={today} due={s.builtin === 'today' ? today : null} sectionId={s.id} into={s.name} label={`Add task to ${s.name}`} onAdded={actions.refresh} />}
            </section>
          );
        })}
      </div>
      <Button type="text" className="tk-add-section" icon={<PlusOutlined />} onClick={addSection}>Add section</Button>
      </>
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
  const box = (t: TaskRow) => (selecting ? <Checkbox className="tk-select" checked={selected.includes(t.id)} onChange={() => select(t.id, 'one')} aria-label={`Select ${t.subject}`} /> : undefined);
  const bar = <BulkBar tasks={all.filter((t) => selected.includes(t.id))} sections={grouped ? [] : movable} onMove={(ids, sectionId) => placeAll(ids, sectionId)} onDone={actions.refresh} onClear={() => setSelected([])} />;
  const toggle = (id: string) => setCollapsed(collapsed.includes(id) ? collapsed.filter((x) => x !== id) : [...collapsed, id]);
  const row = (t: TaskRow, key: string, extra?: { drag?: Record<string, unknown>; trailing?: ReactNode }) => (
    <TaskRowView task={t} today={today} open={openId === t.id} onOpen={selecting ? (id) => select(id, 'one') : onOpen} actions={actions} draggableProps={extra?.drag} trailing={extra?.trailing} leading={box(t)}
      selected={selected.includes(t.id)} onSelect={(how) => select(t.id, how)} onAddBelow={() => setBelow(`${key}:${t.id}`)} />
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
      <div className="tk-list tk-list-my">
        {bar}{cut}
        {total === 0 && !waiting && <Clear title="No tasks" />}
        {waiting}
        {grouped.map((g) => part(g, `g:${g.key}`, false))}
      </div>
    );
  }

  // What is finished is read back by its day: the days are the sections, and the same work for many people is one line.
  if (show === 'completed') {
    const days = new Map<string, TaskRow[]>(); for (const t of [...all].sort((a, b) => String(b.completed_at ?? '').localeCompare(String(a.completed_at ?? '')))) { const day = t.completed_at ? dayjs(String(t.completed_at)).format('YYYY-MM-DD') : ''; days.set(day, [...(days.get(day) ?? []), t]); }
    const named = (day: string) => (!day ? 'Earlier' : day === today ? 'Today' : day === dayjs(today).subtract(1, 'day').format('YYYY-MM-DD') ? 'Yesterday' : dayjs(day).format('ddd, MMM D'));
    // A phone shows one day at a time, chosen from the tiles over it, as its board does with the columns: one short list and not a log.
    if (phone && days.size > 0) {
      const day = column !== null && days.has(column) ? column : [...days.keys()][0]!; const list = days.get(day)!;
      return (
        <div className="tk-done-days">
          {bar}{cut}
          <div className="tk-days" role="group" aria-label="Day">{[...days].map(([d, l]) => <button key={d} type="button" className={d === day ? 'is-on' : undefined} aria-pressed={d === day} onClick={() => setColumn(d)}><b>{l.length}</b>{d ? dayjs(d).format('ddd D') : 'Earlier'}</button>)}</div>
          <div className="tk-list tk-list-my"><section className="tk-group tk-section" aria-label={named(day)}>
            <div className="tk-section-head"><span className="tk-section-toggle"><span className="tk-section-name">{named(day)}</span></span></div>
            {selecting ? some(day, list).map((t) => <Fragment key={t.id}>{row(t, day)}</Fragment>) : <Bundled rows={some(day, list)} row={(t) => row(t, day)} />}{more(day, list)}
          </section></div>
        </div>
      );
    }
    return (
      <div className="tk-list tk-list-my tk-done-days">
        {bar}{cut}
        {total === 0 ? <Clear title="No completed tasks" /> : [...days].map(([day, list]) => <section key={day} className="tk-group tk-section" aria-label={named(day)}>
          <div className="tk-section-head"><span className="tk-section-toggle"><span className="tk-section-name">{named(day)}</span> <span className="tk-group-count">{list.length}</span></span></div>
          {selecting ? some(day, list).map((t) => <Fragment key={t.id}>{row(t, day)}</Fragment>) : <Bundled rows={some(day, list)} row={(t) => row(t, day)} />}{more(day, list)}
        </section>)}
      </div>
    );
  }

  const without = ordered.filter((s) => !fixed(s.id) && !bySection.get(s.id)?.length).length;
  return (
    <>{lead && <LeadTask subject={lead.subject} who={(lead._labels as Record<string, string | null> | undefined)?.member_id ?? null} late={lead.due_date && lead.due_date < today ? `${count(dayjs(today).diff(dayjs(lead.due_date), 'day'), 'day')} late` : 'Today'} more={lead.priority && lead.priority !== 'normal' ? `${label('priority', lead.priority)} priority` : null} onOpen={() => onOpen(lead.id)} onStart={onStart} />}
    <div className="tk-list tk-list-my">
      {bar}{cut}
      {/* With something to approve or to fix the list is not empty: its rows lead, and nothing is said above them. */}
      {total === 0 && show === 'incomplete' && !waiting ? <Clear title="No tasks assigned" /> : ordered.map((s, at) => {
        const whole = bySection.get(s.id) ?? []; const list = lead ? whole.filter((t) => t.id !== lead.id) : whole;
        const closed = collapsed.includes(s.id);
        if (s.id === OVERDUE && !list.length) return <Fragment key={s.id}>{at === firstOwn && waiting}</Fragment>;
        const due = s.builtin === 'today' ? today : null;
        // Beside the open task a section without tasks waits under one word, and comes when something is dragged.
        if (beside && !whole.length && !empties && !dragging) return <Fragment key={s.id}>{at === firstOwn && waiting}</Fragment>;
        return (
          <Fragment key={s.id}>{at === firstOwn && waiting}
          <section className={`tk-group tk-section${dragging ? ' is-drop' : ''}${s.id === OVERDUE ? ' is-late' : s.id === SAFETY ? ' is-danger' : ''}`} aria-label={s.name} onDragOver={(e) => e.preventDefault()} onDrop={drop(s.id)}>
            <div className="tk-section-head">
              <button type="button" className="tk-section-toggle" aria-expanded={!closed} onClick={() => toggle(s.id)}>
                <DownOutlined className={closed ? 'is-closed' : undefined} /> <span className={s.id === SAFETY ? 'tk-section-name is-bad' : 'tk-section-name'}>{list.length < whole.length ? `${s.id === OVERDUE ? 'Also late' : `Also: ${s.name}`}` : s.name}</span> <span className="tk-group-count">{list.length}</span>
              </button>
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
                {!fixed(s.id) && <QuickRow today={today} due={due} sectionId={s.id} into={s.name} label={`Add task to ${s.name}`} onAdded={actions.refresh} />}
              </>
            )}
          </section>
          </Fragment>
        );
      })}
      {firstOwn < 0 && waiting}
      <div className="tk-list-end">
      {(total > 0 || waiting || show !== 'incomplete') && <Button type="text" icon={<PlusOutlined />} onClick={addSection} className="tk-add-section">Add section</Button>}
      {beside && without > 0 && <Button type="text" onClick={() => setEmpties(!empties)} className="tk-add-section">{empties ? 'Hide empty sections' : `Show ${count(without, 'empty section')}`}</Button>}
      </div>
    </div>
    {lead && <div className="tk-after"><TaskSummaryButton purpose="first" /></div>}</>
  );
}
