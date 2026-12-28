// My tasks on a month calendar and on a timeline (Asana calendar and timeline). A bar runs from the start date to the due date;
// drag it to move it, or drag an end to change one date. The same dates are fields of the task, for a keyboard.
// On the timeline the task's name stands beside its bar, not in a column that cuts it (ClickUp and Wrike's Gantt charts). A phone reads both
// as days with their tasks: the calendar under a week strip (Todoist's Upcoming), the timeline along a line (Craft, Structured).
import { DownOutlined, LeftOutlined, RightOutlined } from '@ant-design/icons';
import { Button, Popover, Typography } from 'antd';
import dayjs from 'dayjs';
import { useState, type DragEvent } from 'react';
import { count } from '../../lib/format';
import { useSize } from '../../ui/size';
import { reschedule, runOf, type DragMode } from './schedule';
import { TaskRowView, type useTaskActions } from './TaskRowView';
import type { TaskRow } from './taskUtils';

interface Props { tasks: TaskRow[]; today: string; onOpen: (id: string) => void; actions: ReturnType<typeof useTaskActions>; onAddOnDay?: (day: string) => void }
const iso = (d: dayjs.Dayjs) => d.format('YYYY-MM-DD');

function startDrag(t: TaskRow, mode: DragMode, day: string) {
  return (e: DragEvent) => { e.stopPropagation(); e.dataTransfer.setData('text/task', JSON.stringify({ id: t.id, mode, day })); };
}

function useDrop({ tasks, actions }: Pick<Props, 'tasks' | 'actions'>) {
  return (day: string) => ({
    onDragOver: (e: DragEvent) => e.preventDefault(),
    onDrop: (e: DragEvent) => {
      e.preventDefault();
      const raw = e.dataTransfer.getData('text/task'); if (!raw) return;
      const held = JSON.parse(raw) as { id: string; mode: DragMode; day: string };
      const t = tasks.find((x) => x.id === held.id); if (!t) return;
      const change = reschedule(t, held.mode, held.day, day); if (!change) return;
      const before = { start_date: t.start_date, due_date: t.due_date };
      const due = change.due_date ?? t.due_date!.slice(0, 10); const from = change.start_date ?? t.start_date?.slice(0, 10);
      void actions.patch(t, change).then(() => actions.undoable(from && from < due ? `${dayjs(from).format('MMM D')} to ${dayjs(due).format('MMM D')}` : `Due ${dayjs(due).format('ddd, MMM D')}`, () => void actions.patch(t, before, 'Dates restored')));
    },
  });
}

const tone = (t: TaskRow, today: string) => `${t.status === 'done' ? ' is-done' : ''}${t.due_date && t.due_date.slice(0, 10) < today && t.status !== 'done' ? ' is-overdue' : ''}`;
const End = ({ t, mode, day }: { t: TaskRow; mode: 'start' | 'due'; day: string }) => <span className={`tk-end is-${mode}`} draggable onDragStart={startDrag(t, mode, day)} title={mode === 'start' ? 'Drag to change the start date' : 'Drag to change the due date'} aria-hidden="true" />;

/** One day's piece of a task's run. */
function Piece({ t, day, today, label, onOpen }: { t: TaskRow; day: string; today: string; label: boolean; onOpen: (id: string) => void }) {
  const run = runOf(t)!; const range = run.from !== run.to;
  return (
    <button type="button" draggable onDragStart={startDrag(t, 'move', day)} onClick={() => onOpen(t.id)} title={t.subject} aria-label={t.subject}
      className={`tk-cal-item l-rel${tone(t, today)}${range ? ' is-range' : ''}${day === run.from ? ' is-from' : ''}${day === run.to ? ' is-to' : ''}`}>
      {day === run.from && <End t={t} mode="start" day={day} />}
      <span>{label ? <>{t.due_time && day === run.to ? <strong>{dayjs(`2000-01-01T${t.due_time}`).format('h:mm A')} </strong> : null}{t.subject}</> : ' '}</span>
      {day === run.to && <End t={t} mode="due" day={day} />}
    </button>
  );
}

function Undated({ tasks, onOpen }: { tasks: TaskRow[]; onOpen: (id: string) => void }) {
  if (!tasks.length) return null;
  return (
    <aside className="tk-cal-tray ss-box" aria-label="No due date">
      <Typography.Text strong>No due date <span className="tk-group-count">{tasks.length}</span></Typography.Text>
      {tasks.slice(0, 40).map((t) => <button key={t.id} type="button" draggable onDragStart={startDrag(t, 'move', '')} className="tk-cal-item l-rel" onClick={() => onOpen(t.id)} title={t.subject}>{t.subject}</button>)}
    </aside>
  );
}

function Move({ back, forward, reset, unit, title }: { back: () => void; forward: () => void; reset: () => void; unit: string; title: string }) {
  return (
    <div className="l-mid l-flex l-wrap l-g8">
      <Button icon={<LeftOutlined />} aria-label={`Previous ${unit}`} onClick={back} />
      <Button onClick={reset}>Today</Button>
      <Button icon={<RightOutlined />} aria-label={`Next ${unit}`} onClick={forward} />
      <Typography.Title level={5} className="tk-cal-title">{title}</Typography.Title>
    </div>
  );
}

/** The tasks whose run covers a day, the longest first so that bars sit above single tasks. */
const on = (tasks: TaskRow[], day: string) => tasks.filter((t) => { const r = runOf(t); return r && r.from <= day && day <= r.to; })
  .sort((a, b) => runOf(a)!.from.localeCompare(runOf(b)!.from) || runOf(b)!.to.localeCompare(runOf(a)!.to) || a.id.localeCompare(b.id));

const dayName = (day: string, today: string) => { const n = dayjs(day).diff(dayjs(today), 'day'); return n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : n === -1 ? 'Yesterday' : dayjs(day).format('dddd'); };

/** A phone's calendar: the week with a mark on each day that has tasks, the month behind its name, and from the chosen day on every day with its tasks. */
function PhoneCalendar({ tasks, today, onOpen, actions, onAddOnDay }: Props) {
  const [picked, setPicked] = useState(today); const [whole, setWhole] = useState(false);
  const from = whole ? dayjs(picked).startOf('month').startOf('week') : dayjs(picked).startOf('week');
  const days = Array.from({ length: whole ? 42 : 7 }, (_, i) => from.add(i, 'day'));
  const step = (n: number) => setPicked(iso(dayjs(picked).add(n, whole ? 'month' : 'week')));
  const rest = Array.from({ length: 14 }, (_, i) => iso(dayjs(picked).add(i, 'day'))).map((day) => ({ day, list: tasks.filter((t) => t.due_date?.slice(0, 10) === day) })).filter((d) => d.day === picked || d.list.length);
  return (
    <div className="tk-agenda">
      <header className="tk-week">
        <div className="l-flex l-mid l-between">
          <button type="button" className="tk-week-name" aria-expanded={whole} onClick={() => setWhole(!whole)}>{dayjs(picked).format('MMMM YYYY')} <DownOutlined /></button>
          <span className="l-flex l-mid l-g4">
            {picked !== today && <Button type="text" onClick={() => setPicked(today)}>Today</Button>}
            <Button type="text" icon={<LeftOutlined />} aria-label={whole ? 'Previous month' : 'Previous week'} onClick={() => step(-1)} /><Button type="text" icon={<RightOutlined />} aria-label={whole ? 'Next month' : 'Next week'} onClick={() => step(1)} />
          </span>
        </div>
        <div className="tk-week-days" role="group" aria-label={dayjs(picked).format('MMMM YYYY')}>
          {['S', 'M', 'T', 'W', 'T', 'F', 'S'].map((d, i) => <span key={i} aria-hidden>{d}</span>)}
          {days.map((d) => { const key = iso(d); const n = on(tasks, key).length; return (
            <button type="button" key={key} aria-pressed={key === picked} aria-label={`${d.format('dddd, MMMM D')}, ${count(n, 'task')}`} onClick={() => setPicked(key)}
              className={`${key === picked ? 'is-picked' : ''}${key === today ? ' is-today' : ''}${whole && d.month() !== dayjs(picked).month() ? ' is-other' : ''}`}><b>{d.date()}</b><i className={n ? (n > 3 ? 'is-many' : 'is-some') : undefined} /></button>); })}
        </div>
      </header>
      {rest.map(({ day, list }) => (
        <section key={day} className="tk-agenda-day" aria-label={dayjs(day).format('dddd, MMMM D')}>
          <h3>{dayName(day, today)} <small>{dayjs(day).format('MMM D')}</small></h3>
          {list.length ? list.map((t) => <TaskRowView key={t.id} task={t} today={today} open={false} onOpen={onOpen} actions={actions} />)
            : <p className="l-flex l-mid l-between"><span>Nothing due</span>{onAddOnDay && <Button type="link" onClick={() => onAddOnDay(day)}>Add task</Button>}</p>}
        </section>
      ))}
    </div>
  );
}

/** A phone's timeline: the days with something due, down one line, what is late first. */
function PhoneTimeline({ tasks, today, onOpen, actions }: Props) {
  const due = tasks.filter((t) => t.due_date).sort((a, b) => a.due_date!.localeCompare(b.due_date!));
  const late = due.filter((t) => t.due_date!.slice(0, 10) < today && t.status !== 'done');
  const stops = new Map<string, TaskRow[]>(); for (const t of due) { if (late.includes(t)) continue; const d = t.due_date!.slice(0, 10); stops.set(d, [...(stops.get(d) ?? []), t]); }
  const none = tasks.filter((t) => !t.due_date);
  const stop = (key: string, look: string, top: string, big: string, list: TaskRow[]) => (
    <li key={key} className={`tk-stop${look}`}>
      <span className="tk-stop-day"><small>{top}</small><b>{big}</b></span>
      <div className="tk-stop-card">{list.map((t) => <TaskRowView key={t.id} task={t} today={today} open={false} onOpen={onOpen} actions={actions} />)}</div>
    </li>
  );
  return (
    <ol className="tk-stops l-list">
      {late.length > 0 && stop('late', ' is-late', 'Late', String(late.length), late)}
      {[...stops].map(([d, list]) => stop(d, d === today ? ' is-today' : '', d === today ? 'Today' : dayjs(d).format('ddd'), dayjs(d).format('MMM D'), list))}
      {none.length > 0 && stop('none', '', 'No', 'date', none)}
    </ol>
  );
}

export function MonthCalendar(props: Props) {
  return useSize() === 'phone' ? <PhoneCalendar {...props} /> : <WideCalendar {...props} />;
}

function WideCalendar({ tasks, today, onOpen, actions, onAddOnDay }: Props) {
  const [month, setMonth] = useState(() => dayjs(today).startOf('month'));
  const start = month.startOf('week'); const drop = useDrop({ tasks, actions });
  const days = Array.from({ length: 42 }, (_, i) => start.add(i, 'day'));
  return (
    <div className="l-grid l-g10">
      <Move unit="month" title={month.format('MMMM YYYY')} back={() => setMonth(month.subtract(1, 'month'))} forward={() => setMonth(month.add(1, 'month'))} reset={() => setMonth(dayjs(today).startOf('month'))} />
      <div className={`tk-cal-wrap${tasks.some((t) => !t.due_date) ? '' : ' is-alone'}`}>
        <div className="tk-cal-grid ss-box" role="group" aria-label={month.format('MMMM YYYY')}>
          {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => <div key={d} className="tk-cal-dow">{d}</div>)}
          {days.map((d) => {
            const key = iso(d); const list = on(tasks, key);
            return (
              <div key={key} className={`tk-cal-cell${d.month() !== month.month() ? ' is-other' : ''}${key === today ? ' is-today' : ''}`} {...drop(key)}>
                {onAddOnDay ? <button type="button" className="tk-cal-date tk-cal-add" onClick={() => onAddOnDay(key)} aria-label={`Add task on ${d.format('dddd, MMMM D')}`} title="Add task">{d.date()}</button> : <span className="tk-cal-date">{d.date()}</span>}
                {list.slice(0, 3).map((t) => <Piece key={t.id} t={t} day={key} today={today} onOpen={onOpen} label={key === runOf(t)!.from || d.day() === 0} />)}
                {list.length > 3 && (
                  <Popover trigger="click" title={d.format('dddd, MMM D')} content={<div className="tk-cal-all">{list.map((t) => <Piece key={t.id} t={t} day={key} today={today} onOpen={onOpen} label />)}</div>}>
                    <Button type="link" size="small" className="tk-cal-more">+{list.length - 3} more</Button>
                  </Popover>
                )}
              </div>
            );
          })}
        </div>
        <Undated tasks={tasks.filter((t) => !t.due_date)} onOpen={onOpen} />
      </div>
    </div>
  );
}

const DAYS = 28;
export function Timeline(props: Props) {
  return useSize() === 'phone' ? <PhoneTimeline {...props} /> : <WideTimeline {...props} />;
}

function WideTimeline({ tasks, today, onOpen, actions }: Props) {
  const from = () => dayjs(today).startOf('week').subtract(1, 'week');
  const [start, setStart] = useState(from); const drop = useDrop({ tasks, actions });
  const days = Array.from({ length: DAYS }, (_, i) => start.add(i, 'day'));
  const [first, last] = [iso(days[0]!), iso(days[DAYS - 1]!)];
  const rows = tasks.filter((t) => { const r = runOf(t); return r && r.to >= first && r.from <= last; })
    .sort((a, b) => runOf(a)!.from.localeCompare(runOf(b)!.from) || runOf(a)!.to.localeCompare(runOf(b)!.to));
  const cell = (d: dayjs.Dayjs) => `tk-tl-day l-min0${d.day() === 0 || d.day() === 6 ? ' is-weekend' : ''}${d.day() === 0 ? ' is-week' : ''}${iso(d) === today ? ' is-today' : ''}`;
  // The name stands behind the bar; near the right edge, before it.
  const name = (t: TaskRow, before: boolean) => { const late = t.status !== 'done' && t.due_date!.slice(0, 10) < today ? dayjs(today).diff(dayjs(t.due_date), 'day') : 0;
    return <button type="button" className={`tk-tl-name${before ? ' is-before' : ''}`} onClick={() => onOpen(t.id)}><span>{t.subject}</span>{late > 0 && <small>{count(late, 'day')} late</small>}</button>; };
  return (
    <div className="l-grid l-g10">
      <Move unit="week" title={`${days[0]!.format('MMM D')} to ${days[DAYS - 1]!.format('MMM D, YYYY')}`} back={() => setStart(start.subtract(1, 'week'))} forward={() => setStart(start.add(1, 'week'))} reset={() => setStart(from())} />
      <div className={`tk-cal-wrap${tasks.some((t) => !t.due_date) ? '' : ' is-alone'}`}>
        <div className="tk-tl ss-box" role="group" aria-label="Timeline">
          <div className="tk-tl-row is-weeks" aria-hidden>{[0, 1, 2, 3].map((w) => <span key={w}>{days[w * 7]!.format('MMM D')} – {days[w * 7 + 6]!.format(days[w * 7]!.month() === days[w * 7 + 6]!.month() ? 'D' : 'MMM D')}</span>)}</div>
          <div className="tk-tl-row is-head">{days.map((d) => <div key={iso(d)} className={cell(d)} title={d.format('dddd, MMMM D')}><small>{d.format('dd')[0]}</small><b>{d.date()}</b></div>)}</div>
          {rows.map((t) => {
            const run = runOf(t)!; const end = run.to > last ? last : run.to; const begin = run.from < first ? first : run.from; const before = end > iso(days[17]!);
            return (
              <div key={t.id} className="tk-tl-row">
                {days.map((d) => { const key = iso(d); return <div key={key} className={cell(d)} {...drop(key)}>{run.from <= key && key <= run.to && <Piece t={t} day={key} today={today} onOpen={onOpen} label={false} />}{key === (before ? begin : end) && name(t, before)}</div>; })}
              </div>
            );
          })}
          {/* An empty row, so that an undated task can be dropped on a day. */}
          <div className="tk-tl-row is-last">{days.map((d) => <div key={iso(d)} className={cell(d)} {...drop(iso(d))} />)}{rows.length === 0 && <p>No tasks in these weeks</p>}</div>
        </div>
        <Undated tasks={tasks.filter((t) => !t.due_date)} onOpen={onOpen} />
      </div>
    </div>
  );
}
