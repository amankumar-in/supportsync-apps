// Trading partner connections (docs/research/edi-direct-connections.md): for each payer, how each transaction travels
// (direct secure file transfer or real-time HTTPS first; Stedi or Availity as optional clearinghouses; or by hand),
// whether it is test or production, and what is still missing, in plain words. Then the last transfers in and out.
// Laid out like a clearinghouse's payer enrollment list: one row per transaction, the gaps beside it.
import { PlusOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Empty, Space, Table, Tag, Typography } from 'antd';
import { useState } from 'react';
import { api } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { RecordForm } from '../../platform/RecordForm';
import type { RecordRow } from '../../lib/types';

interface Row { transaction: string; route: string | null; connectionId: string | null; usage: 'T' | 'P' | null; certified: boolean; missing: string[] }
interface Data { payers: Array<{ payerId: string; payer: string; transactions: Row[] }>; recent: Array<{ transaction: string; direction: string; route: string; file_name: string | null; ok: boolean; message: string | null; at: string }> }

export function ConnectionsPanel() {
  const { message } = App.useApp();
  const { option, can } = useMeta();
  const client = useQueryClient();
  const q = useQuery({ queryKey: ['edi', 'partners'], queryFn: () => api<Data>('/api/edi/partners') });
  const [editing, setEditing] = useState<{ record?: RecordRow; payerId?: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const edit = can('exchange_connection.edit');
  const refresh = () => client.invalidateQueries({ queryKey: ['edi'] });
  const open = async (id: string) => setEditing({ record: await api<RecordRow>(`/api/o/exchange_connection/${id}`) });
  const collect = async (id: string) => {
    setBusy(id);
    try { const r = await api<{ files: Array<{ name: string; result: string }> }>(`/api/edi/connections/${id}/collect`, { method: 'POST' }); message.success(r.files.length ? `${r.files.length} file${r.files.length === 1 ? '' : 's'} collected` : 'No new files'); await refresh(); }
    catch (e) { message.error((e as Error).message); } finally { setBusy(null); }
  };
  if (q.error) return <Alert type="error" showIcon title="The connections could not be loaded." />;
  return (
    <div className="exch-stack">
      <Typography.Paragraph type="secondary">A direct connection with each payer is the main route; a clearinghouse is optional. Envelope IDs, test or production, and folders are set per payer, so adding a plan is setup, not code. Production stays off until the payer signs the trading partner agreement and certifies each transaction.</Typography.Paragraph>
      {(q.data?.payers ?? []).map((p) => {
        const ids = [...new Set(p.transactions.map((t) => t.connectionId).filter(Boolean))] as string[];
        return (
          <section key={p.payerId} className="exch-card" aria-label={p.payer}>
            <div className="exch-card-head">
              <Typography.Title level={5}>{p.payer}</Typography.Title>
              <Space wrap>
                {ids.map((id) => <Button key={id} size="small" onClick={() => void open(id)}>Edit connection</Button>)}
                {ids.map((id) => <Button key={`c-${id}`} size="small" loading={busy === id} onClick={() => void collect(id)}>Check the payer’s folder</Button>)}
                {edit && <Button size="small" icon={<PlusOutlined />} onClick={() => setEditing({ payerId: p.payerId })}>Add a connection</Button>}
              </Space>
            </div>
            <Table<Row>
              rowKey="transaction" size="small" pagination={false} dataSource={p.transactions} scroll={{ x: 720 }}
              columns={[
                { title: 'Transaction', dataIndex: 'transaction', width: 230, render: (v: string) => option('edi_transaction', v)?.label ?? v },
                { title: 'Route', dataIndex: 'route', width: 260, render: (v: string | null) => (v ? option('edi_route', v)?.label ?? v : <Typography.Text type="secondary">None</Typography.Text>) },
                { title: 'Files', dataIndex: 'usage', width: 120, render: (v: string | null, r) => (v ? <Tag color={v === 'P' ? 'green' : 'default'} variant="filled">{v === 'P' ? 'Production' : r.route ? 'Test' : ''}</Tag> : null) },
                { title: 'Still needed', dataIndex: 'missing', render: (v: string[], r) => (!r.route ? <Typography.Text type="secondary">Not set up</Typography.Text> : v.length ? <Typography.Text type="warning">{v.join('; ')}</Typography.Text> : <Typography.Text type="secondary">Ready</Typography.Text>) },
              ]}
            />
          </section>
        );
      })}
      {q.data && !q.data.payers.length && <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No active payers yet." />}
      <section className="exch-card" aria-label="Recent transfers">
        <Typography.Title level={5}>Recent transfers</Typography.Title>
        <Table
          rowKey={(r) => `${r.at}-${r.file_name}`} size="small" pagination={{ pageSize: 20, hideOnSinglePage: true }} dataSource={q.data?.recent ?? []} scroll={{ x: 760 }} locale={{ emptyText: 'Nothing has been sent or collected yet.' }}
          columns={[
            { title: 'When', dataIndex: 'at', width: 170, render: (v: string) => formatDateTime(v) },
            { title: 'Direction', dataIndex: 'direction', width: 90, render: (v: string) => (v === 'out' ? 'Sent' : 'Received') },
            { title: 'Transaction', dataIndex: 'transaction', width: 160, render: (v: string) => option('edi_transaction', v)?.label ?? v },
            { title: 'File', dataIndex: 'file_name', width: 200 },
            { title: 'Result', dataIndex: 'message', render: (v: string | null, r) => <Typography.Text type={r.ok ? undefined : 'danger'}>{v}</Typography.Text> },
          ]}
        />
      </section>
      {editing && <RecordForm object="exchange_connection" open record={editing.record} defaults={editing.payerId ? { payer_id: editing.payerId, route: 'sftp', usage: 'T' } : undefined} title={editing.record ? 'Edit the connection' : 'Add a trading partner connection'} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void refresh(); }} />}
    </div>
  );
}
