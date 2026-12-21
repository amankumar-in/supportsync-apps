// Pieces of the Tasks page that are not My tasks: the supervisor workload view (Asana Workload), recently deleted
// tasks (requirements 07, TASK-023) and the member filter.
import { UndoOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, Avatar, Button, Empty, Select, Skeleton, Table, Tag, Typography } from 'antd';
import { useState } from 'react';
import { api } from '../../lib/api';
import { initials } from '../../lib/format';
import { useMeta } from '../../lib/meta';


/** Supervisor view: open, overdue and due-today counts per person; a row opens that person's tasks. */
export function Workload({ onPerson }: { onPerson: (id: string) => void }) {
  const { personName } = useMeta();
  const { data, isPending, error, refetch } = useQuery({ queryKey: ['tasks', 'workload'], queryFn: () => api<{ today: string; people: Array<{ user_id: string; open: number; overdue: number; due_today: number; no_date: number; urgent: number; done_7d: number }> }>('/api/tasks/workload') });
  if (isPending) return <Skeleton active />;
  if (error) return <Alert type="error" showIcon title="Workload could not be loaded." action={<Button size="small" onClick={() => void refetch()}>Try again</Button>} />;
  const rows = [...data!.people].sort((a, b) => b.overdue - a.overdue || b.open - a.open);
  return (
    <div className="ss-list ss-list-embedded">
      <Table rowKey="user_id" size="small" dataSource={rows} pagination={false} onRow={(r) => ({ onClick: () => onPerson(r.user_id), className: 'tk-clickable' })}
        columns={[
          { title: 'Person', key: 'p', render: (_, r) => <span className="tk-assignee-label"><Avatar size={24} className="ss-avatar">{initials(personName(r.user_id))}</Avatar>{personName(r.user_id)}</span>, onCell: () => ({ className: 'ss-cell-primary' }) },
          { title: 'Open', dataIndex: 'open', sorter: (a, b) => a.open - b.open, onCell: () => ({ 'data-label': 'Open' }) as never },
          { title: 'Overdue', dataIndex: 'overdue', sorter: (a, b) => a.overdue - b.overdue, render: (v: number) => (v ? <Tag color="red">{v}</Tag> : 0), onCell: () => ({ 'data-label': 'Overdue' }) as never },
          { title: 'Due today', dataIndex: 'due_today', onCell: () => ({ 'data-label': 'Due today' }) as never },
          { title: 'No due date', dataIndex: 'no_date', onCell: () => ({ 'data-label': 'No due date' }) as never },
          { title: 'Urgent or high', dataIndex: 'urgent', onCell: () => ({ 'data-label': 'Urgent or high' }) as never },
          { title: 'Completed, 7 days', dataIndex: 'done_7d', onCell: () => ({ 'data-label': 'Completed, 7 days' }) as never },
        ]} />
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
