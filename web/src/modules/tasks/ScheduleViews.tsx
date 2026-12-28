// My tasks on a month calendar and on a timeline (Asana calendar and timeline). A bar runs from the start date to the due date;
// drag it to move it, or drag an end to change one date. The same dates are fields of the task, for a keyboard.
import { LeftOutlined, RightOutlined } from '@ant-design/icons';
import { Button, Popover, Typography } from 'antd';
import dayjs from 'dayjs';
import { useState, type DragEvent } from 'react';
import { useSize } from '../../ui/size';
import { reschedule, runOf, type DragMode } from './schedule';
import type { useTaskActions } from './TaskRowView';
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

export function MonthCalendar({ tasks, today, onOpen, actions, onAddOnDay }: Props) {
  const [month, setMonth] = useState(() => dayjs(today).startOf('month'));
  const start = month.startOf('week'); const drop = useDrop({ tasks, actions });
  const days = Array.from({ length: 42 }, (_, i) => start.add(i, 'day'));
  // A phone has no room for titles in a month: a day shows how many, and the chosen day's tasks stand below.
  const phone = useSize() === 'phone'; const [picked, setPicked] = useState(today); const chosen = on(tasks, picked);
  return (
    <div className="l-grid l-g10">
      <Move unit="month" title={month.format('MMMM YYYY')} back={() => setMonth(month.subtract(1, 'month'))} forward={() => setMonth(month.add(1, 'month'))} reset={() => setMonth(dayjs(today).startOf('month'))} />
      <div className={`tk-cal-wrap${tasks.some((t) => !t.due_date) ? '' : ' is-alone'}`}>
        <div className="tk-cal-grid ss-box" role="group" aria-label={month.format('MMMM YYYY')}>
          {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => <div key={d} className="tk-cal-dow">{d}</div>)}
          {days.map((d) => {
            const key = iso(d); const list = on(tasks, key);
            if (phone) return (
              <button type="button" key={key} className={`tk-cal-cell tk-cal-day${d.month() !== month.month() ? ' is-other' : ''}${key === today ? ' is-today' : ''}${key === picked ? ' is-picked' : ''}`} aria-pressed={key === picked} aria-label={`${d.format('dddd, MMMM D')}, ${list.length} ${list.length === 1 ? 'task' : 'tasks'}`} onClick={() => setPicked(key)}>
                <span className="tk-cal-date">{d.date()}</span>{list.length > 0 && <span className="tk-cal-count">{list.length}</span>}
              </button>
            );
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
        {phone && <div className="tk-cal-all"><Typography.Text strong>{dayjs(picked).format('dddd, MMM D')}</Typography.Text>{chosen.length ? chosen.map((t) => <Piece key={t.id} t={t} day={picked} today={today} onOpen={onOpen} label />) : <Typography.Text type="secondary">No tasks</Typography.Text>}{onAddOnDay && <Button type="link" size="small" onClick={() => onAddOnDay(picked)}>Add task</Button>}</div>}
        <Undated tasks={tasks.filter((t) => !t.due_date)} onOpen={onOpen} />
      </div>
    </div>
  );
}

const DAYS = 35;
export function Timeline({ tasks, today, onOpen, actions }: Props) {
  // A phone shows about a week of it: that week begins with today.
  const phone = useSize() === 'phone'; const from = () => (phone ? dayjs(today) : dayjs(today).startOf('week').subtract(1, 'week'));
  const [start, setStart] = useState(from); const drop = useDrop({ tasks, actions });
  const days = Array.from({ length: DAYS }, (_, i) => start.add(i, 'day'));
  const [first, last] = [iso(days[0]!), iso(days[DAYS - 1]!)];
  const rows = tasks.filter((t) => { const r = runOf(t); return r && r.to >= first && r.from <= last; })
    .sort((a, b) => runOf(a)!.from.localeCompare(runOf(b)!.from) || runOf(a)!.to.localeCompare(runOf(b)!.to));
  const cell = (d: dayjs.Dayjs) => `tk-tl-day l-flex l-col l-center l-min0${d.day() === 0 || d.day() === 6 ? ' is-weekend' : ''}${iso(d) === today ? ' is-today' : ''}`;
  return (
    <div className="l-grid l-g10">
      <Move unit="week" title={`${days[0]!.format('MMM D')} to ${days[DAYS - 1]!.format('MMM D, YYYY')}`} back={() => setStart(start.subtract(1, 'week'))} forward={() => setStart(start.add(1, 'week'))} reset={() => setStart(from())} />
      <div className="tk-cal-wrap is-wide">
        <div className="tk-tl ss-box" role="group" aria-label="Timeline">
          <div className="tk-tl-row is-head">
            <div className="tk-tl-name">Task</div>
            {days.map((d) => <div key={iso(d)} className={cell(d)} title={d.format('dddd, MMMM D')}>{(d.day() === 1 || d.date() === 1) && <small>{d.format('MMM')}</small>}<span>{d.date()}</span></div>)}
          </div>
          {rows.map((t) => {
            const run = runOf(t)!;
            return (
              <div key={t.id} className="tk-tl-row">
                <div className="tk-tl-name"><button type="button" onClick={() => onOpen(t.id)} title={t.subject}>{t.subject}</button></div>
                {days.map((d) => { const key = iso(d); return <div key={key} className={cell(d)} {...drop(key)}>{run.from <= key && key <= run.to && <Piece t={t} day={key} today={today} onOpen={onOpen} label={false} />}</div>; })}
              </div>
            );
          })}
          {/* An empty row, so that an undated task can be dropped on a day. */}
          <div className="tk-tl-row">
            <div className="tk-tl-name">{rows.length === 0 ? 'No tasks in these weeks' : ''}</div>
            {days.map((d) => <div key={iso(d)} className={cell(d)} {...drop(iso(d))} />)}
          </div>
        </div>
        <Undated tasks={tasks.filter((t) => !t.due_date)} onOpen={onOpen} />
      </div>
    </div>
  );
}
