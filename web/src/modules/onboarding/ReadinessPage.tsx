// Health plans and go-live: each plan and program the agency works with, and the drafts its lawyer approves.
import { PlusOutlined } from '@ant-design/icons';
import { Alert, App, Button, Form, Input, Modal, Select, Skeleton, Tabs, Tag, Typography } from 'antd';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../../lib/api';
import { errorText } from '../../console/api';
import { formatDate } from '../../lib/format';
import { CellDrawer, GoLiveTag, LevelTag } from '../../onboarding/CellView';
import { LegalList } from '../../onboarding/Legal';
import type { Cell, CellRequest, LegalTemplate, Option } from '../../onboarding/types';
import { DataTable } from '../../platform/DataTable';
import '../../styles/onboarding.css';

interface Data { cells: Cell[]; requests: CellRequest[]; legal: LegalTemplate[]; plans: Option[]; programs: Option[] }

export function ReadinessPage() {
  const client = useQueryClient();
  const { message } = App.useApp();
  const [open, setOpen] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [form] = Form.useForm();
  const query = useQuery({ queryKey: ['readiness'], queryFn: () => api<Data>('/api/readiness') });
  const refresh = () => client.invalidateQueries({ queryKey: ['readiness'] });
  const d = query.data;
  const label = (list: Option[], value: string) => list.find((o) => o.value === value)?.label ?? value;
  const ask = async (v: Record<string, unknown>) => { setBusy(true); setProblem(null); try { await api('/api/readiness/requests', { json: v }); await refresh(); setAsking(false); void message.success('Request sent to SupportSync'); } catch (e) { setProblem(errorText(e)); } finally { setBusy(false); } };
  const pending = d?.requests.filter((r) => r.status !== 'confirmed') ?? [];
  return (
    <div className="ss-page">
      <header className="ss-page-head"><Typography.Title level={3} className="ss-page-title">Health plans and go-live</Typography.Title><Button type="primary" icon={<PlusOutlined />} onClick={() => { setProblem(null); setAsking(true); }}>Request health plan</Button></header>
      {query.isLoading && <Skeleton active />}
      {query.error && <Alert type="error" showIcon title={errorText(query.error)} />}
      {d && (
        <Tabs items={[
          { key: 'plans', label: 'Health plans', children: (
            <>
              <DataTable<Cell> rowKey="id" pagination={false} dataSource={d.cells} opens={{ run: (c) => setOpen(c.id) }} locale={{ emptyText: 'No health plans' }} columns={[
                { title: 'Health plan', dataIndex: 'planName' }, { title: 'Program', dataIndex: 'programName' },
                { title: 'Readiness', render: (_, c) => <LevelTag cell={c} /> }, { title: 'Checklist', responsive: ['md'], render: (_, c) => `${c.goLive.checked} of ${c.goLive.total}` }, { title: 'Go-live', render: (_, c) => <GoLiveTag cell={c} /> },
              ]} />
              {pending.length > 0 && <><Typography.Title level={5} className="ss-gap-top">Requests</Typography.Title><DataTable<CellRequest> rowKey="id" size="small" pagination={false} dataSource={pending} opens={null} columns={[{ title: 'Health plan', render: (_, r) => label(d.plans, r.plan_id) }, { title: 'Program', render: (_, r) => label(d.programs, r.program) }, { title: 'Requested', render: (_, r) => formatDate(r.requested_at) }, { title: 'Status', render: (_, r) => <Tag color={r.status === 'pending' ? 'blue' : undefined}>{r.status === 'pending' ? 'Pending' : 'Declined'}</Tag> }]} /></>}
            </>
          ) },
          { key: 'legal', label: 'Notices and consents', children: <LegalList templates={d.legal} onRecord={async (key, input) => { await api(`/api/readiness/legal/${key}`, { json: input }); await refresh(); void client.invalidateQueries({ queryKey: ['onboarding'] }); }} /> },
        ]} />
      )}
      {open && <CellDrawer id={open} base="/api/readiness/cells" call={api} side="client" can={() => false} onClose={() => setOpen(null)} />}
      <Modal open={asking} title="Request health plan" okText="Send request" confirmLoading={busy} onOk={() => form.submit()} onCancel={() => setAsking(false)} destroyOnHidden>
        {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
        <Form form={form} layout="vertical" preserve={false} onFinish={(v) => void ask(v)}>
          <Form.Item name="planId" label="Health plan" rules={[{ required: true, message: 'Health plan is required.' }]}><Select options={d?.plans} showSearch={{ optionFilterProp: 'label' }} /></Form.Item>
          <Form.Item name="program" label="Program" rules={[{ required: true, message: 'Program is required.' }]}><Select options={d?.programs} showSearch={{ optionFilterProp: 'label' }} /></Form.Item>
          <Form.Item name="note" label="Note"><Input.TextArea maxLength={1000} autoSize={{ minRows: 2 }} /></Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
