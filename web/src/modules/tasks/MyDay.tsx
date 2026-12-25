// Today on Home: appointments, video visits and the tasks due, each line opening its record. Follows Salesforce's
// Today's Events and Today's Tasks. There is no page of its own: Home and Tasks show the same things.
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Skeleton } from 'antd';
import { Link, useNavigate } from 'react-router';
import { api } from '../../lib/api';
import { formatClock, formatDate, formatNumber, formatTime, zoned } from '../../lib/format';
import { Icon } from '../../ui/Icon';
import { Status, type Tone } from '../../ui/Page';
import { openVisitFor } from '../visits/api';
import '../../styles/day.css';

interface Appointment { kind: 'appointment' | 'video_visit' | 'event'; id: string; event_id: string; title: string; start: string; end: string; all_day: boolean; status: string; member: { id: string; name: string } | null; visit: { id: string | null; status: string; outcome: string | null; waiting: number; note_id: string | null } | null; note_id: string | null; /** Of a restricted case that is not opened: it opens from the calendar, with a reason. */ restricted?: boolean }
interface DayTask { kind: 'task'; id: string; subject: string; short: string | null; about: string | null; due_date: string; due_time: string | null; priority: string | null; status: string; overdue: boolean; member: { id: string; name: string } | null }
export interface Day { date: string; appointments: Appointment[]; tasks: DayTask[]; counts: { appointments: number; video_visits: number; tasks_due: number; tasks_overdue: number } }

export const useMyDay = (enabled = true) => useQuery({ queryKey: ['my-day'], queryFn: () => api<Day>('/api/my-day'), refetchInterval: 60_000, enabled });

const words = (value: string) => { const text = value.replace(/_/g, ' '); return text.charAt(0).toUpperCase() + text.slice(1); };
/** How an appointment stands. Finished is quiet, arrived is moving, a missed one is a problem. */
const TONE: Record<string, Tone> = { completed: 'good', checked_in: 'info', in_session: 'info', in_progress: 'info', arrived: 'info', no_show: 'bad', missed: 'bad', cancelled: 'none', canceled: 'none', late_cancelled: 'none', confirmed: 'none', scheduled: 'none' };
const clock = (at: string) => formatClock(at).replace(/ [AP]M$/, '');

function AppointmentLine({ a }: { a: Appointment }) {
  const navigate = useNavigate();
  const join = async () => navigate(`/visits/${a.visit?.id ?? (await openVisitFor(a.id)).id}`);
  const event = a.restricted ? `/calendar?date=${zoned(a.start).format('YYYY-MM-DD')}&event=${a.event_id}` : `/o/calendar_event/${a.event_id}`; const status = a.visit?.outcome ?? a.status; const video = a.kind === 'video_visit';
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
        {video && !a.restricted && !a.visit?.outcome && <Button size="small" onClick={() => void join()}>{a.visit?.status === 'open' ? 'Join' : 'Open visit'}</Button>}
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

/** Today's appointments, or the tasks due and late, on Home. */
export function MyDayAgenda({ only, max }: { only: 'appointments' | 'tasks'; /** Show this many lines, then a link to all of them. */ max: number }) {
  const q = useMyDay();
  if (q.isPending) return <Skeleton active paragraph={{ rows: 3 }} title={false} />;
  if (q.error || !q.data) return <Alert type="error" showIcon title={only === 'tasks' ? 'Tasks could not be loaded' : 'The schedule could not be loaded'} action={<Button size="small" onClick={() => void q.refetch()}>Retry</Button>} />;
  const lines = only === 'tasks' ? q.data.tasks : q.data.appointments;
  if (!lines.length) return <p className="dy-none">{only === 'tasks' ? 'No tasks due' : 'No appointments'}</p>;
  return (
    <>
      <ul className="dy-list">
        {lines.slice(0, max).map((x) => (x.kind === 'task' ? <TaskLine key={x.id} t={x} /> : <AppointmentLine key={x.id} a={x} />))}
      </ul>
      {lines.length > max ? <Link to={only === 'tasks' ? '/tasks' : `/calendar/day/${q.data.date}`} className="dy-more">View all {formatNumber(only === 'tasks' ? Math.max(lines.length, q.data.counts.tasks_due + q.data.counts.tasks_overdue) : lines.length)}</Link> : null}
    </>
  );
}
