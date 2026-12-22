// My day: appointments, video visits and tasks for one day in one list. Follows Epic's schedule beside the In Basket
// and Salesforce's Today's Events and Today's Tasks. Shown as a page, as a card on Home, and (appointments only)
// above the task list, so Tasks shows the day's appointments and Home shows both.
import { CalendarOutlined, CheckSquareOutlined, LeftOutlined, RightOutlined, VideoCameraOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Card, Empty, Skeleton, Space, Tag, Typography } from 'antd';
import dayjs from 'dayjs';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { agencyToday, formatClock, formatDate, formatTime } from '../../lib/format';
import { openVisitFor } from '../visits/api';

interface Appointment { kind: 'appointment' | 'video_visit' | 'event'; id: string; event_id: string; title: string; start: string; end: string; all_day: boolean; status: string; member: { id: string; name: string } | null; visit: { id: string | null; status: string; outcome: string | null; waiting: number; note_id: string | null } | null; note_id: string | null }
interface DayTask { kind: 'task'; id: string; subject: string; due_date: string; due_time: string | null; priority: string | null; status: string; overdue: boolean; member: { id: string; name: string } | null }
interface Day { date: string; appointments: Appointment[]; tasks: DayTask[]; counts: { appointments: number; video_visits: number; tasks_due: number; tasks_overdue: number } }

export const useMyDay = (date?: string | null) => useQuery({ queryKey: ['my-day', date ?? 'today'], queryFn: () => api<Day>(`/api/my-day${date ? `?date=${date}` : ''}`), refetchInterval: 60_000 });

const words = (value: string) => { const text = value.replace(/_/g, ' '); return text.charAt(0).toUpperCase() + text.slice(1); };

function AppointmentLine({ a }: { a: Appointment }) {
  const navigate = useNavigate();
  const join = async () => navigate(`/visits/${a.visit?.id ?? (await openVisitFor(a.id)).id}`);
  return (
    <li className="md-line">
      <span className="md-time">{a.all_day ? 'All day' : `${formatClock(a.start)} – ${formatClock(a.end)}`}</span>
      <span className="md-icon">{a.kind === 'video_visit' ? <VideoCameraOutlined aria-label="Video visit" /> : <CalendarOutlined aria-label="Appointment" />}</span>
      <span className="md-what">
        <Link to={`/o/calendar_event/${a.event_id}`}>{a.title || 'Appointment'}</Link>
        {a.member && <> · <Link to={`/o/member/${a.member.id}`}>{a.member.name}</Link></>}
      </span>
      <span className="md-tags">
        {a.visit?.waiting ? <Tag color="gold" variant="filled">{a.visit.waiting} waiting</Tag> : null}
        {a.visit?.outcome ? <Tag variant="filled">{words(a.visit.outcome)}</Tag> : a.status && !['scheduled', 'confirmed'].includes(a.status) ? <Tag variant="filled">{words(a.status)}</Tag> : null}
        {a.note_id ? <Link to={`/notes/${a.note_id}`}>Note</Link> : null}
        {a.kind === 'video_visit' && !a.visit?.outcome && <Button size="small" type={a.visit?.waiting || a.visit?.status === 'open' ? 'primary' : 'default'} onClick={() => void join()}>{a.visit?.status === 'open' ? 'Join' : 'Open visit'}</Button>}
      </span>
    </li>
  );
}

function TaskLine({ t }: { t: DayTask }) {
  return (
    <li className="md-line">
      <span className="md-time">{t.overdue ? formatDate(t.due_date) : t.due_time ? formatTime(t.due_time) : 'Today'}</span>
      <span className="md-icon"><CheckSquareOutlined aria-label="Task" /></span>
      <span className="md-what"><Link to={`/tasks?task=${t.id}`}>{t.subject}</Link>{t.member && <> · <Link to={`/o/member/${t.member.id}`}>{t.member.name}</Link></>}</span>
      <span className="md-tags">{t.overdue && <Tag color="red" variant="filled">Overdue</Tag>}{t.priority && ['urgent', 'high'].includes(t.priority) && <Tag color="orange" variant="filled">{t.priority === 'urgent' ? 'Urgent' : 'High'}</Tag>}</span>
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
  if (!appointments.length && !tasks.length) return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={only === 'appointments' ? 'No appointments' : only === 'tasks' ? 'No tasks due' : 'Nothing scheduled'} />;
  const total = appointments.length + tasks.length;
  const shownAppointments = max ? appointments.slice(0, max) : appointments;
  const shownTasks = max ? tasks.slice(0, Math.max(0, max - shownAppointments.length)) : tasks;
  return (
    <>
      <ul className="md-list">
        {shownAppointments.map((a) => <AppointmentLine key={a.id} a={a} />)}
        {shownTasks.map((t) => <TaskLine key={t.id} t={t} />)}
      </ul>
      {max && total > max ? <Link to="/my-day">View all ({total})</Link> : null}
    </>
  );
}

/** A card for Home. */
export function MyDayCard({ only }: { only?: 'appointments' | 'tasks' }) {
  const q = useMyDay(null);
  const c = q.data?.counts;
  return (
    <Card size="small" className="ss-home-card md-card" title={only === 'appointments' ? 'Today’s appointments' : 'My day'}
      extra={<Space size={12}>{c && <Typography.Text type="secondary">{only === 'appointments' ? `${c.appointments}` : `${c.appointments} appointment${c.appointments === 1 ? '' : 's'} · ${c.tasks_due + c.tasks_overdue} task${c.tasks_due + c.tasks_overdue === 1 ? '' : 's'}`}</Typography.Text>}<Link to="/my-day">My day</Link></Space>}>
      <MyDayAgenda only={only} max={only === 'appointments' ? 4 : 8} />
    </Card>
  );
}

export function MyDayPage() {
  const [params, setParams] = useSearchParams();
  const today = agencyToday();
  const date = params.get('date') ?? today;
  const q = useMyDay(date === today ? null : date);
  const move = (days: number) => { const next = dayjs(date).add(days, 'day').format('YYYY-MM-DD'); setParams(next === today ? {} : { date: next }); };
  const c = q.data?.counts;
  return (
    <div className="ss-page">
      <header className="ss-page-head">
        <div>
          <Typography.Title level={3} className="ss-page-title">My day</Typography.Title>
          <Typography.Text type="secondary">{dayjs(date).format('dddd, MMMM D, YYYY')}{c ? ` · ${c.appointments} appointment${c.appointments === 1 ? '' : 's'}, ${c.video_visits} video · ${c.tasks_due} task${c.tasks_due === 1 ? '' : 's'} due${c.tasks_overdue ? `, ${c.tasks_overdue} overdue` : ''}` : ''}</Typography.Text>
        </div>
        <Space wrap>
          <Button icon={<LeftOutlined />} aria-label="Previous day" onClick={() => move(-1)} />
          <Button disabled={date === today} onClick={() => setParams({})}>Today</Button>
          <Button icon={<RightOutlined />} aria-label="Next day" onClick={() => move(1)} />
          <Link to="/calendar"><Button>Calendar</Button></Link>
          <Link to="/tasks"><Button>Tasks</Button></Link>
        </Space>
      </header>
      <Card size="small" title="Appointments"><MyDayAgenda date={date === today ? null : date} only="appointments" /></Card>
      <Card size="small" title="Tasks" className="ss-gap-top"><MyDayAgenda date={date === today ? null : date} only="tasks" /></Card>
    </div>
  );
}
