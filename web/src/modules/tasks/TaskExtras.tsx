// Pieces of the Tasks page that are not My tasks: the supervisor workload view (Asana Workload), recently deleted
// tasks (requirements 07, TASK-023) and the member filter.
import { Presence } from '../../platform/Presence';
import { LeftOutlined, RightOutlined, UndoOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { useSize } from '../../ui/size';
import { useQuery } from '@tanstack/react-query';
import { Alert, Avatar, Button, Empty, Select, Skeleton, Typography, Tag } from 'antd';
import { useState } from 'react';
import { findRecords } from '../../lib/lookup';
import { api } from '../../lib/api';
import { initials } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { TaskSummaryButton } from './Summary';


type Day = { tasks: number; minutes: number; load: number; off: 'day' | 'part' | 'holiday' | null };
type Load = { user_id: string; days: Record<string, Day>; overdue: number; undated: number };
const OFF = { day: 'Off', part: 'Partial day off', holiday: 'Holiday' } as const;
const hoursWords = (minutes: number) => `${Math.round((minutes / 60) * 10) / 10} h`;

/** Each person's week, after Asana Workload: a grid on a wide screen; on a phone a list of people, one opened at a time for the days. */
export function Workload({ onPerson, onDay }: { onPerson: (id: string) => void; onDay?: (id: string, day: string) => void }) {
  const { personName } = useMeta();
  const phone = useSize() === 'phone';
  const [from, setFrom] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const { data, isPending, error, refetch } = useQuery({
    queryKey: ['tasks', 'workload', from],
    queryFn: () => api<{ today: string; from: string; to: string; capacity: number; byDay: Load[] }>(`/api/tasks/workload?days=7${from ? `&from=${from}` : ''}`),
  });
  if (isPending) return <Skeleton active />;
  if (error || !data) return <Alert type="error" showIcon title="Workload could not be loaded." action={<Button size="small" onClick={() => void refetch()}>Retry</Button>} />;
  const start = dayjs(data.from);
  const days = Array.from({ length: 7 }, (_, i) => start.add(i, 'day'));
  const rows = [...data.byDay].sort((a, b) => b.overdue - a.overdue || personName(a.user_id).localeCompare(personName(b.user_id)));
  const level = (d: Day | undefined) => (!d?.tasks ? '' : d.off === 'day' || d.off === 'holiday' || d.load > 1 ? 'is-over' : d.load >= 0.8 ? 'is-near' : 'is-ok');
  const count = (n: number) => `${n} task${n === 1 ? '' : 's'}`;
  const words = (d: Day | undefined) => [d?.off ? OFF[d.off] : null, d?.tasks ? count(d.tasks) : d?.off ? null : 'No tasks', d?.minutes ? hoursWords(d.minutes) : null].filter(Boolean).join(' · ');
  const toDay = (userId: string, key: string) => (onDay ? onDay(userId, key) : onPerson(userId));
  const who = (id: string) => <><Presence userId={id}><Avatar size={22} className="ss-avatar">{initials(personName(id))}</Avatar></Presence><span>{personName(id)}</span></>;
  return (
    <div className="l-grid l-g10">
      <div className="l-mid l-flex l-wrap l-g8">
        <Button icon={<LeftOutlined />} aria-label="Previous week" onClick={() => setFrom(start.subtract(7, 'day').format('YYYY-MM-DD'))} />
        <Button onClick={() => setFrom(null)}>This week</Button>
        <Button icon={<RightOutlined />} aria-label="Next week" onClick={() => setFrom(start.add(7, 'day').format('YYYY-MM-DD'))} />
        <Typography.Text strong>{start.format('MMM D')} – {start.add(6, 'day').format('MMM D, YYYY')}</Typography.Text>
        <Typography.Text type="secondary">Full day: {data.capacity} tasks without an estimate, or their estimated hours</Typography.Text>
      </div>
      {phone ? (
        <div className="tk-wl-grid ss-box">
          {rows.map((r) => {
            const today = r.days[data.today];
            const inView = days.reduce((n, d) => n + (r.days[d.format('YYYY-MM-DD')]?.tasks ?? 0), 0);
            const thisWeek = data.from === data.today;
            return (
              <div key={r.user_id} className="tk-wl-block">
                <button type="button" className="tk-wl-line" aria-expanded={open === r.user_id} onClick={() => setOpen(open === r.user_id ? null : r.user_id)}>
                  <span className="tk-wl-name">{who(r.user_id)}{today?.off ? <Tag>{OFF[today.off]}</Tag> : null}</span>
                  <span className="tk-wl-sums">
                    {r.overdue ? <span className="tk-wl-overdue">{r.overdue} overdue</span> : null}
                    {thisWeek ? <span>{today?.tasks ?? 0} today</span> : null}
                    <span>{inView} {thisWeek ? 'this week' : 'that week'}</span>
                  </span>
                </button>
                {open === r.user_id && (
                  <div className="tk-wl-days">
                    {days.map((d) => {
                      const key = d.format('YYYY-MM-DD'); const day = r.days[key];
                      return <button key={key} type="button" className={`tk-wl-day ${level(day)}`} disabled={!day?.tasks} onClick={() => toDay(r.user_id, key)}><span>{d.format('ddd, MMM D')}</span><span>{words(day)}</span></button>;
                    })}
                    <TaskSummaryButton purpose="handover" userId={r.user_id} name={personName(r.user_id)} size="small" />
                    <Button type="link" onClick={() => onPerson(r.user_id)}>All tasks{r.undated ? ` (${r.undated} with no due date)` : ''}</Button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <div className="tk-wl-grid ss-box" role="group" aria-label="Workload by person and day">
          <div className="tk-wl-row tk-wl-header">
            <span>Person</span><span>Overdue</span>
            {days.map((d) => <span key={d.toString()} className={d.format('YYYY-MM-DD') === data.today ? 'is-today' : undefined}>{d.format('ddd D')}</span>)}
            <span>No due date</span>
          </div>
          {rows.map((r) => (
            <div key={r.user_id} className="tk-wl-row">
              <span className="tk-wl-who"><button type="button" className="tk-wl-person" onClick={() => onPerson(r.user_id)} title={`All tasks for ${personName(r.user_id)}`}>{who(r.user_id)}</button>
                {days.some((d) => { const off = r.days[d.format('YYYY-MM-DD')]?.off; return off && off !== 'holiday' && off !== 'part'; }) && <TaskSummaryButton purpose="handover" userId={r.user_id} name={personName(r.user_id)} size="small" />}</span>
              <span className={r.overdue ? 'tk-wl-overdue' : 'tk-wl-zero'}>{r.overdue || ''}</span>
              {days.map((d) => {
                const key = d.format('YYYY-MM-DD'); const day = r.days[key];
                return (
                  <button key={key} type="button" className={`tk-wl-cell ${level(day)}${day?.off && day.off !== 'part' ? ' is-off' : ''}`} disabled={!day?.tasks} onClick={() => toDay(r.user_id, key)}
                    title={day ? words(day) : undefined}>
                    <span className="ss-sr-only">{`${personName(r.user_id)}, ${d.format('dddd MMM D')}: ${words(day)}`}</span>
                    <span aria-hidden="true" className="tk-wl-shown">{day?.tasks ? <span className={`tk-wl-bar w-${Math.min(4, Math.max(1, Math.ceil(day.load * 4)))}`} /> : null}
                    <span className="tk-wl-n">{day?.off ? <span className="tk-wl-offword">{day.off === 'holiday' ? 'Holiday' : 'Off'}</span> : null}{day?.tasks || ''}</span></span>
                  </button>
                );
              })}
              <span className={r.undated ? undefined : 'tk-wl-zero'}>{r.undated || ''}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/** Tasks deleted in the last 30 days that the person may restore. */
export function Deleted({ onRestore }: { onRestore: (id: string) => void }) {
  const { personName, meta } = useMeta();
  const { data, isPending } = useQuery({ queryKey: ['tasks', 'deleted'], queryFn: () => api<{ tasks: Array<{ id: string; subject: string; deleted_at: string; deleted_by: string | null }> }>('/api/tasks/deleted') });
  if (isPending) return <Skeleton active />;
  if (!data?.tasks.length) return <Empty description="No deleted tasks" />;
  const when = (iso: string) => new Intl.DateTimeFormat('en-US', { timeZone: meta.agency.timezone, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
  return (
    <div className="tk-list">
      {data.tasks.map((t) => (
        <div key={t.id} className="tk-deleted-row"><span className="tk-subject l-cut">{t.subject}</span><Typography.Text type="secondary">Deleted {when(t.deleted_at)}{t.deleted_by ? ` by ${personName(t.deleted_by)}` : ''}</Typography.Text><Button size="small" icon={<UndoOutlined />} onClick={() => onRestore(t.id)}>Restore</Button></div>
      ))}
    </div>
  );
}

export function MemberFilter({ value, onChange }: { value: string | null; onChange: (id: string | null) => void }) {
  const [term, setTerm] = useState('');
  const { data, isFetching } = useQuery({ queryKey: ['lookup', 'member', term], queryFn: () => findRecords('member', { q: term }), enabled: term.length >= 2 || Boolean(value), staleTime: 30_000 });
  return (
    <Select
      allowClear showSearch={{ filterOption: false, onSearch: setTerm }} placeholder="Member" value={value ?? undefined} onChange={(v) => onChange(v ?? null)} loading={isFetching} className="tk-filter tk-member" aria-label="Member"
      options={(data?.options ?? []).map((o) => ({ value: o.id, label: o.subtitle ? `${o.name} · ${o.subtitle}` : o.name }))} notFoundContent={term.length < 2 ? 'Search members' : 'No matches'}
    />
  );
}
