import type { UseQueryResult } from '@tanstack/react-query';
import { Button, Drawer, Form, Input, Modal, Radio, Segmented, Space, Tabs, Typography } from 'antd';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { formatDateTime, count } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { useConsole, useOperator } from '../api';
import { PageHead, Problem, QueryState } from '../bits';
import { useSave } from '../useSave';
import { Facts, Page, Status as Tag } from '../../ui/Page';
import { REQUEST_AREAS, RequestStatus, Thread, type SetupRequest } from '../../modules/setup/home/SetupRequests';
import { DayInput } from '../DayInput';
import '../../styles/setup.css';

/** What a won sale already knows about the agency to be made (tenants/sale-facts.ts). */
export interface SaleFacts { orderReference: string | null; baaReference: string | null; baaSignedOn: string | null; legalName: string | null; npi: string | null; termStart: string | null; termEnd: string | null; goLiveOn: string | null; cells: Array<{ planId: string; program: string }> }
export interface TenantRequest { sale?: SaleFacts | null; custom: Record<string, unknown> | null; id: string; kind: 'demo' | 'agency'; status: 'open' | 'done' | 'declined'; opportunity_id: string | null; opportunity_name: string | null; opportunity_number: string | null; organization: string | null; contact_name: string | null; contact_email: string | null; details: { days?: number; note?: string | null }; tenant_id: string | null; tenant_name: string | null; requested_by_name: string | null; requested_at: string; decided_by_name: string | null; decided_at: string | null; note: string | null }

export function RequestsPage() {
  const me = useOperator().data; const may = Boolean(me?.keys.includes('entitlements.edit') || me?.keys.includes('readiness.manage')); const [params, setParams] = useSearchParams(); const asks = useConsole<{ requests: SetupRequest[] }>(['setup-requests'], '/api/console/setup-requests', { enabled: may }); const open = asks.data?.requests.filter((r) => !r.closed_at).length ?? 0;
  if (!me?.keys.includes('tenants.manage')) return <Page><PageHead title="Requests" />{may && <AgencyRequests query={asks} />}</Page>;
  return <Page><PageHead title="Requests" /><Tabs activeKey={params.get('tab') ?? 'new'} onChange={(t) => setParams(t === 'new' ? {} : { tab: t }, { replace: true })} destroyOnHidden items={[{ key: 'new', label: 'New agencies and demos', children: <NewAgencies /> }, ...(may ? [{ key: 'agencies', label: open ? `From agencies (${open})` : 'From agencies', children: <AgencyRequests query={asks} /> }] : [])]} /></Page>;
}
/** What agencies ask from their own Admin: a setting they cannot change, something missing, their package. */
function AgencyRequests({ query }: { query: UseQueryResult<{ requests: SetupRequest[] }> }) {
  const [picked, setPicked] = useState<string | null>(null); const [params, setParams] = useSearchParams(); const show = params.get('show') === 'closed'; const { save, busy, problem, clear } = useSave(); const [form] = Form.useForm(); const state = Form.useWatch('state', form) as string | undefined;
  return <QueryState query={query}>{({ requests }) => { const r = requests.find((x) => x.id === picked); return <>
    <div className="ss-list-toolbar"><Segmented value={show ? 'closed' : 'open'} onChange={(v) => setParams((p) => { if (v === 'closed') p.set('show', 'closed'); else p.delete('show'); return p; }, { replace: true })} options={[{ value: 'open', label: 'Open' }, { value: 'closed', label: 'Closed' }]} /></div>
    <DataTable<SetupRequest> rowKey="id" pagination={{ pageSize: 50, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} dataSource={requests.filter((x) => Boolean(x.closed_at) === show)} opens={{ run: (x) => { clear(); setPicked(x.id); } }} cards={['Agency', 'Status']} locale={{ emptyText: show ? 'No closed requests' : 'No open requests' }} columns={[
      { title: 'Subject', key: 'title', render: (_, x) => <strong>{x.title}</strong> }, { title: 'Agency', dataIndex: 'agency' }, { title: 'About', key: 'area', render: (_, x) => REQUEST_AREAS[x.area] ?? x.area }, { title: 'Status', key: 'state', render: (_, x) => <RequestStatus r={x} /> }, { title: 'Asked by', render: (_, x) => <>{x.asked_by_name}<br /><Typography.Text type="secondary">{formatDateTime(x.asked_at)}</Typography.Text></> },
    ]} />
    {r && <Drawer open size={600} className="ss-form-drawer" title={r.title} onClose={() => setPicked(null)} footer={<Space className="l-end ss-full"><Button onClick={() => setPicked(null)}>Close</Button>{r.state !== 'withdrawn' && <Button type="primary" loading={busy} onClick={() => form.submit()}>Send answer</Button>}</Space>}>
      <Problem error={problem} /><Facts items={[['Agency', r.agency], ['About', REQUEST_AREAS[r.area] ?? r.area], ['Status', <RequestStatus key="s" r={r} />], r.page && ['Page', r.page]]} /><Thread r={r} />
      {r.state !== 'withdrawn' && <Form form={form} layout="vertical" preserve={false} initialValues={{ state: r.state === 'open' ? 'open' : r.state }} onFinish={async (v: { text: string; state: string; planned_on?: string }) => { if (await save(`/api/console/setup-requests/${r.id}/answer`, 'POST', v, 'Answer sent')) form.resetFields(['text']); }}>
        <Form.Item name="text" label="Answer" rules={[{ required: true, whitespace: true, min: 3, message: 'Answer is required.' }]}><Input.TextArea maxLength={4000} autoSize={{ minRows: 4 }} /></Form.Item>
        <Form.Item name="state" label="Status after this answer"><Radio.Group options={[{ value: 'open', label: 'Open' }, { value: 'planned', label: 'Planned' }, { value: 'done', label: 'Done' }, { value: 'declined', label: 'Declined' }]} /></Form.Item>
        {state === 'planned' && <Form.Item name="planned_on" label="Planned for"><DayInput /></Form.Item>}
      </Form>}
    </Drawer>}
  </>; }}</QueryState>;
}
function NewAgencies() {
  const navigate = useNavigate();
  const query = useConsole<{ requests: TenantRequest[] }>(['requests'], '/api/console/requests');
  const [show, setShow] = useState<'open' | 'closed'>('open');
  const [declining, setDeclining] = useState<TenantRequest | null>(null);
  const { save, busy, problem, clear } = useSave();
  const [form] = Form.useForm();
  // The setup starts with what the sale agreed, and goes on with the one that is open already.
  const setup = async (r: TenantRequest) => { const made = await save<{ id: string }>('/api/console/guided-setup', 'POST', { requestId: r.id }, ''); if (made) navigate(`/console/agencies/setup?draft=${made.id}`); };
  return (
    <>
      <div className="ss-list-toolbar"><Segmented value={show} onChange={setShow} options={[{ value: 'open', label: 'Open' }, { value: 'closed', label: 'Closed' }]} /></div>
      {!declining && <Problem error={problem} />}
      <QueryState query={query}>
        {({ requests }) => (
          <DataTable<TenantRequest> cards={['Organization', 'Requested', 'Contact']} rowKey="id" pagination={false} scroll={{ x: 'max-content' }} opens={{ to: (r) => (r.status === 'open' ? `/console/agencies/new?request=${r.id}` : r.tenant_id ? `/console/agencies/${r.tenant_id}` : null) }} dataSource={requests.filter((r) => (r.status === 'open') === (show === 'open'))} locale={{ emptyText: 'No requests' }} columns={[
            { title: 'Request', render: (_, r) => <Tag tone={r.kind === 'agency' ? 'info' : 'none'}>{r.kind === 'agency' ? 'New agency' : `Demo, ${r.details.days ?? 14} days`}</Tag> },
            { title: 'Organization', render: (_, r) => <><strong>{r.organization ?? r.opportunity_name}</strong><br /><Typography.Text type="secondary">{r.opportunity_number}</Typography.Text></> },
            { title: 'Contact', render: (_, r) => <>{r.contact_name}<br /><Typography.Text type="secondary">{r.contact_email}</Typography.Text></> },
            { title: 'Requested', render: (_, r) => <>{r.requested_by_name}<br /><Typography.Text type="secondary">{formatDateTime(r.requested_at)}</Typography.Text></> },
            { title: 'Ordered', render: (_, r) => [r.custom?.c_seats ? count(Number(r.custom.c_seats), 'seat') : null, r.custom?.c_storage_gb ? `${r.custom.c_storage_gb} GB` : null, r.custom?.c_addons as string | undefined].filter(Boolean).join(', ') },
            { title: 'Note', render: (_, r) => (r.status === 'open' ? r.details.note : r.note) ?? '' },
            ...(show === 'open' ? [{ key: 'do', render: (_: unknown, r: TenantRequest) => <Space><Link to={`/console/agencies/new?request=${r.id}`}><Button type="primary" size="small">Create</Button></Link>{r.kind === 'agency' && <Button size="small" onClick={() => void setup(r)}>Guided setup</Button>}<Button size="small" onClick={() => { clear(); setDeclining(r); }}>Decline</Button></Space> }]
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
    </>
  );
}
