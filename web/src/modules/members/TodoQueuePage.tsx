// What members sent from the member website, and what they have not: one queue across the caseload, so nothing a member
// does waits for someone to happen to open their record. Precedent: the MyChart In Basket review queue.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Tabs, Tag, Typography } from 'antd';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { todoAnswer, type StaffTodo } from '../../portal/staff/todo-words';

type Bucket = 'verify' | 'call' | 'change' | 'overdue' | 'paper' | 'explain';
type Item = StaffTodo & { type: 'todo' | 'details' | 'signature'; member_id: string; member_name: string; bucket: Bucket; reported: string | null; on_file: string | null; to: string };
const TABS: Array<[Bucket, string]> = [['verify', 'To verify'], ['call', 'Call requested'], ['change', 'Change requested'], ['overdue', 'Overdue'], ['paper', 'Paper requested'], ['explain', 'Staff must explain']];

export function TodoQueuePage() {
  const { message } = App.useApp();
  const { can } = useMeta();
  const client = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [busy, setBusy] = useState<string | null>(null);
  const q = useQuery({ queryKey: ['member-todos'], queryFn: () => api<{ items: Item[] }>('/api/members/portal-queue') });
  const tab = TABS.find(([key]) => key === params.get('tab'))?.[0] ?? 'verify';
  const verify = async (item: Item) => {
    setBusy(item.id);
    try { await api(`/api/members/${item.member_id}/portal/${item.type === 'details' ? 'changes' : 'todos'}/${item.id}/action`, { json: { action: 'verify' } }); void message.success('Verified'); await client.invalidateQueries({ queryKey: ['member-todos'] }); }
    catch (e) { void message.error(e instanceof Error ? e.message : 'Could not save.'); }
    finally { setBusy(null); }
  };
  const table = (bucket: Bucket) => {
    const rows = (q.data?.items ?? []).filter((i) => i.bucket === bucket);
    const sent = bucket === 'verify' || bucket === 'change';
    return (
      <DataTable<Item> rowKey="id" loading={q.isLoading} dataSource={rows} opens={{ to: (i) => i.to }} pagination={{ pageSize: 25, hideOnSinglePage: true }} cards={['member', 'title', 'sent', 'onfile', 'when']} locale={{ emptyText: 'No to-dos' }} columns={[
        { key: 'member', title: 'Member', render: (_, i) => <strong>{i.member_name}</strong> },
        { key: 'title', title: 'To-do', render: (_, i) => <>{i.title}{i.question && <div><Typography.Text type="secondary">{i.question}</Typography.Text></div>}</> },
        ...(sent ? [{ key: 'sent', title: 'Member reported - not verified', render: (_: unknown, i: Item) => <>{i.reported ?? todoAnswer(i)}{i.responded_as === 'helper' && <Tag>Helper: {i.responded_name}</Tag>}{i.responded_as === 'staff' && <Tag>Entered by {i.responded_name}</Tag>}</> }, { key: 'onfile', title: 'Verified on file', render: (_: unknown, i: Item) => i.on_file ?? <Typography.Text type="secondary">Nothing to compare</Typography.Text> }] : []),
        { key: 'when', title: bucket === 'overdue' ? 'Due date' : bucket === 'call' || bucket === 'paper' ? 'Asked' : 'Sent', render: (_, i) => (bucket === 'overdue' ? formatDate(i.due_on) : bucket === 'call' ? (i.call_requested_at ? formatDateTime(i.call_requested_at) : '') : i.responded_at ? formatDateTime(i.responded_at) : '') },
        ...(sent && can('member.edit') ? [{ key: 'do', title: '', render: (_: unknown, i: Item) => <Button size="small" loading={busy === i.id} onClick={() => void verify(i)}>Verify</Button> }] : []),
      ]} />
    );
  };
  return (
    <div className="ss-page">
      <header className="ss-page-head"><Typography.Title level={3} className="ss-page-title">Member to-dos</Typography.Title></header>
      {q.error && <Alert type="error" showIcon title="Could not load member to-dos" description={(q.error as Error).message} action={<Button onClick={() => void q.refetch()}>Try again</Button>} />}
      <Tabs activeKey={tab} onChange={(key) => setParams(key === 'verify' ? {} : { tab: key }, { replace: true })} destroyOnHidden
        items={TABS.map(([key, label]) => { const n = (q.data?.items ?? []).filter((i) => i.bucket === key).length; return { key, label: n ? `${label} (${n})` : label, children: table(key) }; })} />
    </div>
  );
}
