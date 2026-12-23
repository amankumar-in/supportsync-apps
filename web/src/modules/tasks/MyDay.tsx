// My day: appointments, video visits and tasks for one day in one list. Follows Epic's schedule beside the In Basket
// and Salesforce's Today's Events and Today's Tasks. Shown as a page, as a card on Home, and (appointments only)
// above the task list, so Tasks shows the day's appointments and Home shows both.
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Skeleton } from 'antd';
import dayjs from 'dayjs';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { agencyToday, formatClock, formatDate, formatTime } from '../../lib/format';
import { Icon } from '../../ui/Icon';
import { Head, Page, Section, Status, type Tone } from '../../ui/Page';
import { openVisitFor } from '../visits/api';
import '../../styles/day.css';

interface Appointment { kind: 'appointment' | 'video_visit' | 'event'; id: string; event_id: string; title: string; start: string; end: string; all_day: boolean; status: string; member: { id: string; name: string } | null; visit: { id: string | null; status: string; outcome: string | null; waiting: number; note_id: string | null } | null; note_id: string | null }
interface DayTask { kind: 'task'; id: string; subject: string; due_date: string; due_time: string | null; priority: string | null; status: string; overdue: boolean; member: { id: string; name: string } | null }
export interface Day { date: string; appointments: Appointment[]; tasks: DayTask[]; counts: { appointments: number; video_visits: number; tasks_due: number; tasks_overdue: number } }

export const useMyDay = (date?: string | null, enabled = true) => useQuery({ queryKey: ['my-day', date ?? 'today'], queryFn: () => api<Day>(`/api/my-day${date ? `?date=${date}` : ''}`), refetchInterval: 60_000, enabled });

const words = (value: string) => { const text = value.replace(/_/g, ' '); return text.charAt(0).toUpperCase() + text.slice(1); };
/** How an appointment stands. Finished is quiet, arrived is moving, a missed one is a problem. */
const TONE: Record<string, Tone> = { completed: 'good', checked_in: 'info', in_session: 'info', in_progress: 'info', arrived: 'info', no_show: 'bad', missed: 'bad', cancelled: 'none', canceled: 'none', late_cancelled: 'none', confirmed: 'none', scheduled: 'none' };
const clock = (at: string) => formatClock(at).replace(/ [AP]M$/, '');

function AppointmentLine({ a }: { a: Appointment }) {
  const navigate = useNavigate();
  const join = async () => navigate(`/visits/${a.visit?.id ?? (await openVisitFor(a.id)).id}`);
  const event = `/o/calendar_event/${a.event_id}`; const status = a.visit?.outcome ?? a.status; const video = a.kind === 'video_visit';
  return (
    <li className={`dy-line${['completed', 'cancelled', 'no_show'].includes(status) ? ' is-done' : ''}`}>
      <span className="dy-time">{a.all_day ? 'All day' : <>{clock(a.start)}<small>{formatClock(a.end)}</small></>}</span>
      <Icon name={video ? 'video' : 'calendar'} size={20} label={video ? 'Video visit' : 'Appointment'} />
      <span className="dy-what">
        {a.member ? <><Link to={`/o/member/${a.member.id}`}>{a.member.name}</Link><small><Link to={event}>{a.title || 'Appointment'}</Link></small></> : <Link to={event}>{a.title || 'Appointment'}</Link>}
      </span>
      <span className="dy-end">
        {a.note_id ? <Link to={`/notes/${a.note_id}`}>Note</Link> : null}
        {a.visit?.waiting ? <Status tone="warn">{a.visit.waiting} waiting</Status> : status && !['scheduled', 'confirmed'].includes(status) ? <Status tone={TONE[status] ?? 'none'}>{words(status)}</Status> : null}
        {video && !a.visit?.outcome && <Button size="small" onClick={() => void join()}>{a.visit?.status === 'open' ? 'Join' : 'Open visit'}</Button>}
      </span>
    </li>
  );
}

function TaskLine({ t }: { t: DayTask }) {
  return (
    <li className="dy-line dy-task">
      <span className="dy-what"><Link to={`/tasks?task=${t.id}`}>{t.subject}</Link>{t.member && <small><Link to={`/o/member/${t.member.id}`}>{t.member.name}</Link></small>}</span>
      <span className="dy-end">
        {t.priority && ['urgent', 'high'].includes(t.priority) && <Status tone="warn">{t.priority === 'urgent' ? 'Urgent' : 'High'}</Status>}
        {t.overdue ? <Status tone="bad">Due {formatDate(t.due_date).replace(/, \d{4}$/, '')}</Status> : <span className="dy-date">{t.due_time ? formatTime(t.due_time) : 'Today'}</span>}
      </span>
    </li>
  );
}

/** The day's list. `only` narrows it to appointments (above the task list) or tasks. */
export function MyDayAgenda({ date, only, max }: { date?: string | null; only?: 'appointments' | 'tasks'; /** Show this many lines, then a link to the full day. */ max?: number }) {
  const q = useMyDay(date);
  if (q.isPending) return <Skeleton active paragraph={{ rows: 3 }} title={false} />;
  if (q.error || !q.data) return <Alert type="error" showIcon title="My day could not be loaded" action={<Button size="small" onClick={() => void q.refetch()}>Retry</Button>} />;
  const d = q.data;
  const appointments = only === 'tasks' ? [] : d.appointments;
  const tasks = only === 'appointments' ? [] : d.tasks;
  if (!appointments.length && !tasks.length) return <p className="dy-none">{only === 'appointments' ? 'No appointments' : only === 'tasks' ? 'No tasks due' : 'Nothing scheduled'}</p>;
  const total = appointments.length + tasks.length;
  const shownAppointments = max ? appointments.slice(0, max) : appointments;
  const shownTasks = max ? tasks.slice(0, Math.max(0, max - shownAppointments.length)) : tasks;
  return (
    <>
      <ul className="dy-list">
        {shownAppointments.map((a) => <AppointmentLine key={a.id} a={a} />)}
        {shownTasks.map((t) => <TaskLine key={t.id} t={t} />)}
      </ul>
      {max && total > max ? <Link to="/my-day" className="dy-more">View all {total}</Link> : null}
    </>
  );
}

/** The appointments above the task list, which already shows the tasks. */
export function MyDayCard() {
  const c = useMyDay(null).data?.counts;
  return <Section title="Today’s appointments" count={c?.appointments} extra={<Link to="/my-day">My day</Link>}><MyDayAgenda only="appointments" max={4} /></Section>;
}

export function MyDayPage() {
  const [params, setParams] = useSearchParams();
  const today = agencyToday();
  const date = params.get('date') ?? today;
  const q = useMyDay(date === today ? null : date);
  const move = (days: number) => { const next = dayjs(date).add(days, 'day').format('YYYY-MM-DD'); setParams(next === today ? {} : { date: next }); };
  const c = q.data?.counts; const n = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`; const which = date === today ? null : date;
  return (
    <Page>
      <Head
        title={date === today ? 'My day' : dayjs(date).format('dddd, MMMM D')}
        about={<><span>{dayjs(date).format('dddd, MMMM D, YYYY')}</span>{c && <><span>{n(c.appointments, 'appointment')}, {c.video_visits} video</span><span>{n(c.tasks_due, 'task')} due</span>{c.tasks_overdue > 0 && <span className="dy-late">{c.tasks_overdue} overdue</span>}</>}</>}
        actions={(
          <>
            <Link to="/calendar"><Button>Calendar</Button></Link>
            <Link to="/tasks"><Button>Tasks</Button></Link>
            <Button disabled={date === today} onClick={() => setParams({})}>Today</Button>
            <Button icon={<Icon name="left" />} aria-label="Previous day" onClick={() => move(-1)} />
            <Button icon={<Icon name="right" />} aria-label="Next day" onClick={() => move(1)} />
          </>
        )}
      />
      <Section title="Appointments" count={c?.appointments}><MyDayAgenda date={which} only="appointments" /></Section>
      <Section title="Tasks" count={c ? c.tasks_due + c.tasks_overdue : undefined}><MyDayAgenda date={which} only="tasks" /></Section>
    </Page>
  );
}
