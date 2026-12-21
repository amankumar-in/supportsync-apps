// Pieces of the Tasks page that are not My tasks: the supervisor workload view (Asana Workload), recently deleted
// tasks (requirements 07, TASK-023) and the member filter.
import { LeftOutlined, RightOutlined, UndoOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { useQuery } from '@tanstack/react-query';
import { Alert, Avatar, Button, Empty, Select, Skeleton, Typography } from 'antd';
import { useState } from 'react';
import { api } from '../../lib/api';
import { initials } from '../../lib/format';
import { useMeta } from '../../lib/meta';


/**
 * Workload, after Asana Workload: one row per person, one column per day, each cell the tasks due that day against the
 * person's daily capacity (red when over, amber near it), with overdue and undated work beside them. A cell opens that
 * person's tasks for the day so they can be moved to someone else; the person's name opens all their tasks.
 */
export function Workload({ onPerson, onDay }: { onPerson: (id: string) => void; onDay?: (id: string, day: string) => void }) {
  const { personName } = useMeta();
  const [from, setFrom] = useState<string | null>(null);
  const { data, isPending, error, refetch } = useQuery({
    queryKey: ['tasks', 'workload', from],
    queryFn: () => api<{ today: string; from: string; to: string; capacity: number; byDay: Array<{ user_id: string; days: Record<string, { tasks: number; minutes: number }>; overdue: number; undated: number }> }>(`/api/tasks/workload?days=7${from ? `&from=${from}` : ''}`),
  });
  if (isPending) return <Skeleton active />;
  if (error || !data) return <Alert type="error" showIcon title="Workload could not be loaded." action={<Button size="small" onClick={() => void refetch()}>Try again</Button>} />;
  const start = dayjs(data.from);
  const days = Array.from({ length: 7 }, (_, i) => start.add(i, 'day'));
  const rows = [...data.byDay].sort((a, b) => b.overdue - a.overdue || personName(a.user_id).localeCompare(personName(b.user_id)));
  const level = (n: number) => (n > data.capacity ? 'is-over' : n >= Math.ceil(data.capacity * 0.8) ? 'is-near' : n ? 'is-ok' : '');
  return (
    <div className="tk-wl">
      <div className="tk-wl-head">
        <Button icon={<LeftOutlined />} aria-label="Previous week" onClick={() => setFrom(start.subtract(7, 'day').format('YYYY-MM-DD'))} />
        <Button onClick={() => setFrom(null)}>This week</Button>
        <Button icon={<RightOutlined />} aria-label="Next week" onClick={() => setFrom(start.add(7, 'day').format('YYYY-MM-DD'))} />
        <Typography.Text strong>{start.format('MMM D')} – {start.add(6, 'day').format('MMM D, YYYY')}</Typography.Text>
        <Typography.Text type="secondary">Capacity {data.capacity} tasks a day (To Do setup)</Typography.Text>
      </div>
      <div className="tk-wl-grid" role="table" aria-label="Workload by person and day">
        <div className="tk-wl-row tk-wl-header" role="row">
          <span role="columnheader">Person</span><span role="columnheader">Overdue</span>
          {days.map((d) => <span key={d.toString()} role="columnheader" className={d.format('YYYY-MM-DD') === data.today ? 'is-today' : undefined}>{d.format('ddd D')}</span>)}
          <span role="columnheader">No date</span>
        </div>
        {rows.map((r) => (
          <div key={r.user_id} className="tk-wl-row" role="row">
            <button type="button" className="tk-wl-person" onClick={() => onPerson(r.user_id)} aria-label={`All tasks for ${personName(r.user_id)}`}>
              <Avatar size={22} className="ss-avatar">{initials(personName(r.user_id))}</Avatar><span>{personName(r.user_id)}</span>
            </button>
            <span role="cell" className={r.overdue ? 'tk-wl-overdue' : 'tk-wl-zero'}>{r.overdue || ''}</span>
            {days.map((d) => {
              const key = d.format('YYYY-MM-DD');
              const n = r.days[key]?.tasks ?? 0;
              return (
                <button key={key} type="button" role="cell" className={`tk-wl-cell ${level(n)}`} disabled={!n} onClick={() => (onDay ? onDay(r.user_id, key) : onPerson(r.user_id))}
                  aria-label={`${personName(r.user_id)}, ${d.format('dddd MMM D')}: ${n} task${n === 1 ? '' : 's'}${r.days[key]?.minutes ? `, about ${Math.round(r.days[key]!.minutes / 60 * 10) / 10} hours` : ''}`}>
                  {n ? <><span className={`tk-wl-bar w-${Math.min(4, Math.max(1, Math.ceil((n / data.capacity) * 4)))}`} /><span className="tk-wl-n">{n}</span></> : null}
                </button>
              );
            })}
            <span role="cell" className={r.undated ? undefined : 'tk-wl-zero'}>{r.undated || ''}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/** Tasks deleted in the last 30 days that the person may restore. */
export function Deleted({ onRestore }: { onRestore: (id: string) => void }) {
  const { personName, meta } = useMeta();
  const { data, isPending } = useQuery({ queryKey: ['tasks', 'deleted'], queryFn: () => api<{ tasks: Array<{ id: string; subject: string; deleted_at: string; deleted_by: string | null }> }>('/api/tasks/deleted') });
  if (isPending) return <Skeleton active />;
  if (!data?.tasks.length) return <Empty description="No tasks deleted in the last 30 days." />;
  const when = (iso: string) => new Intl.DateTimeFormat('en-US', { timeZone: meta.agency.timezone, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
  return (
    <div className="tk-list">
      {data.tasks.map((t) => (
        <div key={t.id} className="tk-deleted-row"><span className="tk-subject">{t.subject}</span><Typography.Text type="secondary">Deleted {when(t.deleted_at)}{t.deleted_by ? ` by ${personName(t.deleted_by)}` : ''}</Typography.Text><Button size="small" icon={<UndoOutlined />} onClick={() => onRestore(t.id)}>Restore</Button></div>
      ))}
    </div>
  );
}

export function MemberFilter({ value, onChange }: { value: string | null; onChange: (id: string | null) => void }) {
  const [term, setTerm] = useState('');
  const { data, isFetching } = useQuery({ queryKey: ['lookup', 'member', term], queryFn: () => api<{ options: Array<{ id: string; name: string; subtitle?: string | null }> }>(`/api/o/member/lookup?q=${encodeURIComponent(term)}&limit=20`), enabled: term.length >= 2 || Boolean(value), staleTime: 30_000 });
  return (
    <Select
      allowClear showSearch={{ filterOption: false, onSearch: setTerm }} placeholder="Any member" value={value ?? undefined} onChange={(v) => onChange(v ?? null)} loading={isFetching} className="tk-filter tk-member" aria-label="Member"
      options={(data?.options ?? []).map((o) => ({ value: o.id, label: o.subtitle ? `${o.name} · ${o.subtitle}` : o.name }))} notFoundContent={term.length < 2 ? 'Type a name' : 'No matches'}
    />
  );
}
