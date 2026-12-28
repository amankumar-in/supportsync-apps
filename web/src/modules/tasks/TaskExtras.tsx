// Pieces of the Tasks page that are not My tasks: the supervisor workload view (Asana Workload), recently deleted
// tasks (requirements 07, TASK-023) and the member filter.
import { Presence } from '../../platform/Presence';
import { LeftOutlined, RightOutlined, UndoOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Select, Skeleton, Typography } from 'antd';
import { useState } from 'react';
import { findRecords } from '../../lib/lookup';
import { api } from '../../lib/api';
import { count } from '../../lib/format';
import { Clear } from './Clear';
import { Face } from '../../ui/Face';
import { useMeta } from '../../lib/meta';
import { TaskSummaryButton } from './Summary';


type Day = { tasks: number; minutes: number; load: number; off: 'day' | 'part' | 'holiday' | null };
type Load = { user_id: string; days: Record<string, Day>; overdue: number; undated: number };
const OFF = { day: 'Off', part: 'Partial day off', holiday: 'Holiday' } as const;
const hoursWords = (minutes: number) => `${Math.round((minutes / 60) * 10) / 10} h`;

/** Each person's week as tiles that fill with the work of the day: the darker, the fuller (after Asana Workload and ClickUp's capacity tiles).
 *  A closed day is said once, over its column; who has nothing stands in one line under the sheet. */
export function Workload({ onPerson, onDay }: { onPerson: (id: string) => void; onDay?: (id: string, day: string) => void }) {
  const { personName, meta } = useMeta();
  const [from, setFrom] = useState<string | null>(null);
  const { data, isPending, error, refetch } = useQuery({
    queryKey: ['tasks', 'workload', from],
    queryFn: () => api<{ today: string; from: string; to: string; capacity: number; byDay: Load[] }>(`/api/tasks/workload?days=7${from ? `&from=${from}` : ''}`),
  });
  if (isPending) return <Skeleton active />;
  if (error || !data) return <Alert type="error" showIcon title="Workload could not be loaded." action={<Button size="small" onClick={() => void refetch()}>Retry</Button>} />;
  const start = dayjs(data.from);
  const days = Array.from({ length: 7 }, (_, i) => start.add(i, 'day')).map((d) => ({ d, key: d.format('YYYY-MM-DD') }));
  const inWeek = (r: Load) => days.reduce((n, { key }) => n + (r.days[key]?.tasks ?? 0), 0);
  const any = (r: Load) => r.overdue + r.undated + inWeek(r) > 0;
  const all = [...data.byDay].sort((a, b) => b.overdue - a.overdue || inWeek(b) - inWeek(a) || personName(a.user_id).localeCompare(personName(b.user_id)));
  const rows = all.filter(any); const free = all.filter((r) => !any(r)); const most = Math.max(1, ...rows.map((r) => r.overdue)); const undated = rows.some((r) => r.undated);
  const closed = (key: string) => all.length > 0 && all.every((r) => r.days[key]?.off === 'holiday');
  const level = (d: Day | undefined) => (!d?.tasks ? '' : d.off === 'day' || d.off === 'holiday' || d.load > 1 ? ' is-over' : d.load > 0.65 ? ' is-full' : d.load > 0.3 ? ' is-half' : ' is-light');
  const words = (d: Day | undefined) => [d?.off ? OFF[d.off] : null, d?.tasks ? count(d.tasks, 'task') : d?.off ? null : 'No tasks', d?.minutes ? hoursWords(d.minutes) : null].filter(Boolean).join(' · ');
  const role = (id: string) => meta.people.find((p) => p.id === id)?.role;
  const away = (r: Load) => days.some(({ key }) => r.days[key]?.off === 'day');
  return (
    <div className="l-grid l-g10">
      <div className="l-mid l-flex l-g8">
        <Button icon={<LeftOutlined />} aria-label="Previous week" onClick={() => setFrom(start.subtract(7, 'day').format('YYYY-MM-DD'))} />
        <Button onClick={() => setFrom(null)}>This week</Button>
        <Button icon={<RightOutlined />} aria-label="Next week" onClick={() => setFrom(start.add(7, 'day').format('YYYY-MM-DD'))} />
        <Typography.Text strong className="tk-wl-when">{start.format('MMM D')} – {start.add(6, 'day').format('MMM D, YYYY')}</Typography.Text>
      </div>
      <div className={`tk-wl ss-box${undated ? ' has-undated' : ''}`} role="group" aria-label="Workload by person and day">
        <div className="tk-wl-row is-head" aria-hidden>
          <span className="tk-wl-who">Person</span><span className="tk-wl-late">Late</span>
          <span className="tk-wl-week">{days.map(({ d, key }) => <span key={key} className={key === data.today ? 'is-today' : undefined}>{d.format('ddd')}<b>{d.format('D')}</b>{closed(key) && <small>Holiday</small>}</span>)}</span>
          {undated && <span className="tk-wl-none">No date</span>}
        </div>
        {rows.map((r) => (
          <div key={r.user_id} className="tk-wl-row">
            <span className="tk-wl-who">
              <button type="button" className="tk-wl-person" onClick={() => onPerson(r.user_id)}><Presence userId={r.user_id}><Face name={personName(r.user_id)} /></Presence><span><strong>{personName(r.user_id)}</strong>{role(r.user_id) && <small>{role(r.user_id)}</small>}</span></button>
              {away(r) && <TaskSummaryButton purpose="handover" userId={r.user_id} name={personName(r.user_id)} size="small" />}
            </span>
            <span className="tk-wl-late">{r.overdue > 0 && <><b>{r.overdue}</b><span className="ss-sr-only"> late</span><svg viewBox="0 0 100 8" preserveAspectRatio="none" aria-hidden><rect width="100" height="8" /><rect width={(r.overdue / most) * 100} height="8" /></svg></>}</span>
            <span className="tk-wl-week">{days.map(({ d, key }) => {
              const day = r.days[key]; const off = day?.off && day.off !== 'part';
              return (
                <button key={key} type="button" className={`tk-wl-cell${level(day)}${off ? ' is-off' : ''}`} disabled={!day?.tasks} onClick={() => (onDay ? onDay(r.user_id, key) : onPerson(r.user_id))} title={day ? words(day) : undefined}>
                  <span className="ss-sr-only">{`${personName(r.user_id)}, ${d.format('dddd MMM D')}: ${words(day)}`}</span><span aria-hidden="true">{day?.tasks || (day?.off === 'day' ? 'Off' : '')}</span>
                </button>
              );
            })}</span>
            {undated && <span className="tk-wl-none">{r.undated || ''}</span>}
          </div>
        ))}
        <footer className="tk-wl-foot">
          <span className="tk-wl-key" aria-hidden><i className="is-light" /><i className="is-half" /><i className="is-full" /><i className="is-over" /></span>
          <span>Full day: {data.capacity} tasks, or their estimated hours</span>
        </footer>
      </div>
      {free.length > 0 && <div className="tk-wl-free ss-box"><strong>Nothing due</strong>{free.map((r) => <button key={r.user_id} type="button" onClick={() => onPerson(r.user_id)}><Face name={personName(r.user_id)} size="small" />{personName(r.user_id)}</button>)}</div>}
    </div>
  );
}

/** Tasks deleted in the last 30 days that the person may restore. */
export function Deleted({ onRestore }: { onRestore: (id: string) => void }) {
  const { personName, meta } = useMeta();
  const { data, isPending } = useQuery({ queryKey: ['tasks', 'deleted'], queryFn: () => api<{ tasks: Array<{ id: string; subject: string; deleted_at: string; deleted_by: string | null }> }>('/api/tasks/deleted') });
  if (isPending) return <Skeleton active />;
  if (!data?.tasks.length) return <Clear title="No deleted tasks" />;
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
