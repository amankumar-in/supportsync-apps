// The signing inbox: what is waiting for my signature, what I am waiting on, drafts and what is finished.
import { SearchOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Badge, Button, Card, Empty, Input, Table, Tabs, Tag, Typography, type TableColumnsType } from 'antd';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { api } from '../../../lib/api';
import { formatDateTime, fromNow } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { errorText } from '../api';
import { StartSigningButton } from './StartSigning';
import type { Inbox, InboxRow } from './types';
import '../../../styles/documents-sign.css';

export function SigningInboxPage() {
  const { can, option, personName } = useMeta();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ['esign-inbox'], queryFn: () => api<Inbox>('/api/esign/inbox'), refetchInterval: 60_000 });
  const [search, setSearch] = useState('');
  const [tab, setTab] = useState<string | null>(null);
  const [opening, setOpening] = useState<string | null>(null);

  const match = (rows: InboxRow[] | undefined) => { const q = search.trim().toLowerCase(); return (rows ?? []).filter((r) => !q || `${r.number} ${r.title} ${(r.waiting_on ?? []).join(' ')} ${(r.signers ?? []).map((s) => s.name).join(' ')}`.toLowerCase().includes(q)); };
  const sign = async (row: InboxRow) => {
    setOpening(row.id);
    try { const link = await api<{ url: string }>(`/api/esign/requests/${row.id}/my-link`, { json: {} }); navigate(link.url); }
    catch (e) { message.error(errorText(e)); } finally { setOpening(null); }
  };
  const status = (value: string) => { const o = option('signature_status', value); return <Tag color={o?.color}>{o?.label ?? value}</Tag>; };
  const name: TableColumnsType<InboxRow>[number] = { title: 'Request', key: 'title', render: (_, row) => <><Link to={`/documents/signing/${row.id}`}>{row.title}</Link><br /><Typography.Text type="secondary">{row.number}</Typography.Text></> };
  const people: TableColumnsType<InboxRow>[number] = { title: 'Waiting on', key: 'waiting', render: (_, row) => <div className="ss-sig-people">{(row.waiting_on ?? []).map((n) => <Tag key={n}>{n}</Tag>)}{row.signers?.some((s) => s.staff_explain_needed) && <Tag color="orange">Needs the document explained</Tag>}</div> };
  const sent: TableColumnsType<InboxRow>[number] = { title: 'Sent', dataIndex: 'sent_at', render: (v: string | null) => (v ? <span title={formatDateTime(v)}>{fromNow(v)}</span> : '') };
  const expires: TableColumnsType<InboxRow>[number] = { title: 'Expires', dataIndex: 'expires_at', render: (v: string | null) => (v ? formatDateTime(v) : 'No end date') };
  const owner: TableColumnsType<InboxRow>[number] = { title: 'Sent by', dataIndex: 'owner_id', render: (v: string | null) => (v ? personName(v) : '') };
  const table = (rows: InboxRow[], columns: TableColumnsType<InboxRow>, empty: string, action = false) => (
    <Table<InboxRow> rowKey={(r) => `${r.id}:${r.signer_id ?? ''}`} size="middle" loading={isLoading} dataSource={rows} columns={columns} pagination={rows.length > 25 ? { pageSize: 25 } : false} scroll={{ x: 'max-content' }}
      locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={search ? 'Nothing matches your search' : empty}>{action && !search && <StartSigningButton type="primary">New signature request</StartSigningButton>}</Empty> }} />
  );
  const mine = match(data?.mine), waiting = match(data?.waiting), drafts = match(data?.drafts), completed = match(data?.completed), closed = match(data?.closed);
  const active = tab ?? (data && !data.mine.length && data.waiting.length ? 'waiting' : 'mine');

  return (
    <div className="ss-page">
      <header className="ss-page-head">
        <div><Typography.Title level={3} className="ss-page-title">Signing</Typography.Title><Typography.Text type="secondary">Documents waiting for a signature, yours and other people’s. Nobody can sign in another person’s place.</Typography.Text></div>
        <StartSigningButton type="primary">New signature request</StartSigningButton>
      </header>
      {error && <Alert type="error" showIcon title={errorText(error)} action={<Button size="small" onClick={() => void refetch()}>Try again</Button>} className="ss-gap-bottom" />}
      <Card>
        <div className="ss-sig-toolbar"><Input className="ss-sig-search" allowClear prefix={<SearchOutlined />} placeholder="Search by title, number or person" aria-label="Search signature requests" value={search} onChange={(e) => setSearch(e.target.value)} /></div>
        <Tabs className="ss-sig-tabs" activeKey={active} onChange={setTab} items={[
          { key: 'mine', label: <Badge count={data?.mine.length ?? 0} size="small" offset={[10, 0]}>Waiting for my signature</Badge>, children: table(mine, [name, { title: 'Progress', dataIndex: 'progress' }, sent, expires,
            { title: '', key: 'go', fixed: 'right', render: (_, row) => (row.my_turn ? <Button type="primary" loading={opening === row.id} onClick={() => void sign(row)}>Read and sign</Button> : <Typography.Text type="secondary">Others sign first: {(row.waiting_on ?? []).join(', ')}</Typography.Text>) }], 'Nothing is waiting for your signature.') },
          { key: 'waiting', label: <Badge count={data?.waiting.length ?? 0} size="small" color="blue" offset={[10, 0]}>Waiting on others</Badge>, children: table(waiting, [name, { title: 'Status', dataIndex: 'status', render: status }, { title: 'Progress', dataIndex: 'progress' }, people, sent, expires, owner], 'Nothing is out for signature.', can('signature_request.create')) },
          { key: 'drafts', label: `Drafts${data?.drafts.length ? ` (${data.drafts.length})` : ''}`, children: table(drafts, [name, owner, { title: '', key: 'go', render: (_, row) => <Link to={`/documents/signing/${row.id}`}>Finish and send</Link> }], 'No drafts. A draft is a request you started but have not sent.', can('signature_request.create')) },
          { key: 'completed', label: 'Completed', children: table(completed, [name, { title: 'Progress', dataIndex: 'progress' }, { title: 'Completed', dataIndex: 'completed_at', render: (v: string | null) => formatDateTime(v) }, owner], 'Nothing has been fully signed yet.') },
          { key: 'closed', label: 'Declined, expired or cancelled', children: table(closed, [name, { title: 'Status', dataIndex: 'status', render: status }, { title: 'Progress', dataIndex: 'progress' }, sent, owner], 'Nothing has been declined, has expired or was cancelled.') },
        ]} />
      </Card>
    </div>
  );
}
