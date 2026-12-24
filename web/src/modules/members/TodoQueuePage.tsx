// What members sent from the member website, and what they have not: one queue across the caseload, so nothing a member
// does waits for someone to happen to open their record. Precedent: the MyChart In Basket review queue.
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Tabs, Tag, Typography } from 'antd';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { formatDate, formatDateTime } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { ReviewDialog } from '../../portal/staff/ReviewDialog';
import type { ReviewItem } from '../../portal/staff/ReviewDialog';
import { todoAnswer } from '../../portal/staff/todo-words';

type Bucket = 'verify' | 'call' | 'change' | 'overdue' | 'paper' | 'explain' | 'release';
type Item = ReviewItem & { bucket: Bucket };
const TABS: Array<[Bucket, string]> = [['verify', 'To verify'], ['call', 'Call requested'], ['change', 'Change requested'], ['overdue', 'Overdue'], ['paper', 'Paper requested'], ['explain', 'Needs staff explanation'], ['release', 'Records sent to others']];

export function TodoQueuePage() {
  const [params, setParams] = useSearchParams();
  const q = useQuery({ queryKey: ['member-todos'], queryFn: () => api<{ items: Item[] }>('/api/members/portal-queue') });
  const tab = TABS.find(([key]) => key === params.get('tab'))?.[0] ?? 'verify';
  const [open, setOpen] = useState<Item | null>(null);
  const table = (bucket: Bucket) => {
    const rows = (q.data?.items ?? []).filter((i) => i.bucket === bucket);
    const sent = bucket === 'verify' || bucket === 'change' || bucket === 'release';
    return (
      <DataTable<Item> rowKey="id" loading={q.isLoading} dataSource={rows} opens={sent ? { run: (i) => setOpen(i) } : { to: (i) => i.to }} pagination={{ pageSize: 25, hideOnSinglePage: true }} cards={['member', 'title', 'sent', 'onfile', 'when']} locale={{ emptyText: 'No to-dos' }} columns={[
        { key: 'member', title: 'Member', render: (_, i) => <strong>{i.member_name}</strong> },
        { key: 'title', title: 'To-do', render: (_, i) => <>{i.title}{i.question && <div><Typography.Text type="secondary">{i.question}</Typography.Text></div>}</> },
        ...(sent ? [{ key: 'sent', title: bucket === 'release' ? 'Recipient and request' : 'Member reported - not verified', render: (_: unknown, i: Item) => <>{i.reported ?? todoAnswer(i)}{i.responded_as === 'helper' && <Tag>Helper: {i.responded_name}</Tag>}{i.responded_as === 'staff' && <Tag>Entered by {i.responded_name}</Tag>}</> }, { key: 'onfile', title: bucket === 'release' ? 'Release' : 'Verified on file', render: (_: unknown, i: Item) => i.on_file ?? <Typography.Text type="secondary">Nothing to compare</Typography.Text> }] : []),
        { key: 'when', title: bucket === 'overdue' ? 'Due date' : bucket === 'call' || bucket === 'paper' ? 'Asked' : 'Sent', render: (_, i) => (bucket === 'overdue' ? formatDate(i.due_on) : bucket === 'call' ? (i.call_requested_at ? formatDateTime(i.call_requested_at) : '') : i.responded_at ? formatDateTime(i.responded_at) : '') },
        ...(sent ? [{ key: 'do', title: '', render: (_: unknown, i: Item) => <Button size="small" onClick={() => setOpen(i)}>Review</Button> }] : []),
      ]} />
    );
  };
  return (
    <div className="ss-page">
      <header className="ss-page-head"><Typography.Title level={3} className="ss-page-title">Member to-dos</Typography.Title></header>
      {q.error && <Alert type="error" showIcon title="Could not load member to-dos" description={(q.error as Error).message} action={<Button onClick={() => void q.refetch()}>Try again</Button>} />}
      <Tabs activeKey={tab} onChange={(key) => setParams(key === 'verify' ? {} : { tab: key }, { replace: true })} destroyOnHidden
        items={TABS.map(([key, label]) => { const n = (q.data?.items ?? []).filter((i) => i.bucket === key).length; return { key, label: n ? `${label} (${n})` : label, children: table(key) }; })} />
      <ReviewDialog item={open} onClose={() => setOpen(null)} />
    </div>
  );
}
