import { Button, Form, Input, Modal, Segmented, Space, Typography } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { formatDateTime, count } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { useConsole } from '../api';
import { PageHead, Problem, QueryState } from '../bits';
import { useSave } from '../useSave';
import { Page, Status as Tag } from '../../ui/Page';

export interface TenantRequest { custom: Record<string, unknown> | null; id: string; kind: 'demo' | 'agency'; status: 'open' | 'done' | 'declined'; opportunity_id: string | null; opportunity_name: string | null; opportunity_number: string | null; organization: string | null; contact_name: string | null; contact_email: string | null; details: { days?: number; note?: string | null }; tenant_id: string | null; tenant_name: string | null; requested_by_name: string | null; requested_at: string; decided_by_name: string | null; decided_at: string | null; note: string | null }

export function RequestsPage() {
  const query = useConsole<{ requests: TenantRequest[] }>(['requests'], '/api/console/requests');
  const [show, setShow] = useState<'open' | 'closed'>('open');
  const [declining, setDeclining] = useState<TenantRequest | null>(null);
  const { save, busy, problem, clear } = useSave();
  const [form] = Form.useForm();
  return (
    <Page>
      <PageHead title="Requests" actions={<Segmented value={show} onChange={setShow} options={[{ value: 'open', label: 'Open' }, { value: 'closed', label: 'Closed' }]} />} />
      <QueryState query={query}>
        {({ requests }) => (
          <DataTable<TenantRequest> cards={['Organization', 'Requested', 'Contact']} rowKey="id" pagination={false} scroll={{ x: 'max-content' }} opens={{ to: (r) => (r.status === 'open' ? `/console/agencies/new?request=${r.id}` : r.tenant_id ? `/console/agencies/${r.tenant_id}` : null) }} dataSource={requests.filter((r) => (r.status === 'open') === (show === 'open'))} locale={{ emptyText: 'No requests' }} columns={[
            { title: 'Request', render: (_, r) => <Tag tone={r.kind === 'agency' ? 'info' : 'none'}>{r.kind === 'agency' ? 'New agency' : `Demo, ${r.details.days ?? 14} days`}</Tag> },
            { title: 'Organization', render: (_, r) => <><strong>{r.organization ?? r.opportunity_name}</strong><br /><Typography.Text type="secondary">{r.opportunity_number}</Typography.Text></> },
            { title: 'Contact', render: (_, r) => <>{r.contact_name}<br /><Typography.Text type="secondary">{r.contact_email}</Typography.Text></> },
            { title: 'Requested', render: (_, r) => <>{r.requested_by_name}<br /><Typography.Text type="secondary">{formatDateTime(r.requested_at)}</Typography.Text></> },
            { title: 'Ordered', render: (_, r) => [r.custom?.c_seats ? count(Number(r.custom.c_seats), 'seat') : null, r.custom?.c_storage_gb ? `${r.custom.c_storage_gb} GB` : null, r.custom?.c_addons as string | undefined].filter(Boolean).join(', ') },
            { title: 'Note', render: (_, r) => (r.status === 'open' ? r.details.note : r.note) ?? '' },
            ...(show === 'open' ? [{ key: 'do', render: (_: unknown, r: TenantRequest) => <Space><Link to={`/console/agencies/new?request=${r.id}`}><Button type="primary" size="small">Create</Button></Link><Button size="small" onClick={() => { clear(); setDeclining(r); }}>Decline</Button></Space> }]
              : [{ title: 'Result', render: (_: unknown, r: TenantRequest) => (r.status === 'done' ? <Tag tone="good">{r.tenant_name ?? 'Deleted'}</Tag> : <Tag tone="none">Declined</Tag>) }]),
          ]} />
        )}
      </QueryState>
      <Modal open={Boolean(declining)} title="Decline request" okText="Decline" okButtonProps={{ danger: true }} confirmLoading={busy} onOk={() => form.submit()} onCancel={() => setDeclining(null)} destroyOnHidden>
        <Problem error={problem} />
        <Form form={form} layout="vertical" preserve={false} onFinish={async (v) => { if (await save(`/api/console/requests/${declining!.id}/decline`, 'POST', v, 'Request declined')) setDeclining(null); }}>
          <Form.Item name="reason" label="Reason" rules={[{ required: true, whitespace: true, message: 'Reason is required.' }]}><Input.TextArea maxLength={1000} autoSize={{ minRows: 2 }} /></Form.Item>
        </Form>
      </Modal>
    </Page>
  );
}
