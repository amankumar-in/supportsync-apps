import { Button, Form, Input, Modal, Select, Space, Tabs, Typography } from 'antd';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { formatDate } from '../../lib/format';
import { CellDrawer, GoLiveTag, LevelTag } from '../../onboarding/CellView';
import type { Cell, CellRequest } from '../../onboarding/types';
import { DataTable } from '../../platform/DataTable';
import { capi, useConsole, useOperator } from '../api';
import { PageHead, Problem, QueryState } from '../bits';
import { useSave } from '../useSave';
import { OpenItems } from './OpenItems';
import { Page } from '../../ui/Page';

interface Data { cells: Cell[]; requests: CellRequest[]; plans: Array<{ id: string; name: string; shortName: string }>; programs: Array<{ key: string; name: string }> }

export function CellTable({ cells, agency = true }: { cells: Cell[]; agency?: boolean }) {
  const [open, setOpen] = useState<string | null>(null);
  const keys = useOperator().data?.keys ?? [];
  return (
    <>
      <DataTable<Cell> cards={['Readiness', 'Checklist', 'Approvals', 'Go-live', 'Program']} rowKey="id" pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} dataSource={cells} opens={{ run: (c) => setOpen(c.id) }} locale={{ emptyText: 'No health plans' }} columns={[
        ...(agency ? [{ title: 'Agency', dataIndex: 'agencyName', sorter: (a: Cell, b: Cell) => a.agencyName.localeCompare(b.agencyName) }] : []),
        { title: 'Health plan', dataIndex: 'planName', sorter: (a, b) => a.planName.localeCompare(b.planName) }, { title: 'Program', dataIndex: 'programName' },
        { title: 'Readiness', sorter: (a, b) => a.level - b.level, render: (_, c) => <LevelTag cell={c} /> },
        { title: 'Checklist', render: (_, c) => `${c.goLive.checked} of ${c.goLive.total}` },
        { title: 'Approvals', render: (_, c) => `${Number(Boolean(c.goLive.approvals.agency)) + Number(Boolean(c.goLive.approvals.supportsync))} of 2` },
        { title: 'Go-live', render: (_, c) => <GoLiveTag cell={c} /> },
      ]} />
      {open && <CellDrawer id={open} base="/api/console/cells" call={capi} side="supportsync" can={(k) => keys.includes(k)} onClose={() => setOpen(null)} />}
    </>
  );
}

export function ReadinessPage() {
  const query = useConsole<Data>(['readiness'], '/api/console/readiness');
  const [plan, setPlan] = useState<string | null>(null);
  const [params, setParams] = useSearchParams();
  const [deciding, setDeciding] = useState<{ request: CellRequest; confirm: boolean } | null>(null);
  const { save, busy, problem, clear } = useSave();
  const [form] = Form.useForm();
  return (
    <Page>
      <PageHead title="Go-live" />
      <Tabs activeKey={params.get('tab') ?? 'plans'} onChange={(t) => setParams(t === 'plans' ? {} : { tab: t }, { replace: true })} items={[{ key: 'plans', label: 'Health plans' }, { key: 'items', label: 'Open items' }]} />
      {params.get('tab') === 'items' ? <OpenItems /> : (
      <QueryState query={query}>
        {({ cells, requests, plans, programs }) => {
          const pending = requests.filter((r) => r.status === 'pending');
          return (
            <>
              {pending.length > 0 && (
                <div className="ss-gap-bottom"><Typography.Title level={5}>Requests from agencies</Typography.Title>
                  <DataTable<CellRequest> rowKey="id" size="small" pagination={false} dataSource={pending} opens={null} scroll={{ x: 'max-content' }} columns={[
                    { title: 'Agency', dataIndex: 'agency_name' }, { title: 'Health plan', render: (_, r) => plans.find((p) => p.id === r.plan_id)?.shortName }, { title: 'Program', render: (_, r) => programs.find((p) => p.key === r.program)?.name },
                    { title: 'Requested', render: (_, r) => `${r.requested_by_name ?? ''}, ${formatDate(r.requested_at)}` }, { title: 'Note', dataIndex: 'note' },
                    { key: 'do', render: (_, r) => <Space><Button size="small" type="primary" onClick={() => { clear(); setDeciding({ request: r, confirm: true }); }}>Accept</Button><Button size="small" onClick={() => { clear(); setDeciding({ request: r, confirm: false }); }}>Decline</Button></Space> },
                  ]} /></div>
              )}
              <Select allowClear className="pc-filter ss-gap-bottom" placeholder="Health plan" aria-label="Health plan" value={plan} onChange={(v) => setPlan(v ?? null)} options={plans.filter((p) => cells.some((c) => c.planName === p.shortName)).map((p) => ({ value: p.shortName, label: p.shortName }))} />
              <CellTable cells={cells.filter((c) => !plan || c.planName === plan)} />
            </>
          );
        }}
      </QueryState>
      )}
      <Modal open={Boolean(deciding)} title={deciding?.confirm ? 'Accept request' : 'Decline request'} okText={deciding?.confirm ? 'Accept' : 'Decline'} confirmLoading={busy} onOk={() => form.submit()} onCancel={() => setDeciding(null)} destroyOnHidden>
        <Problem error={problem} />
        <Form form={form} layout="vertical" preserve={false} onFinish={async (v) => { if (await save(`/api/console/cell-requests/${deciding!.request.id}`, 'POST', { confirm: deciding!.confirm, ...v }, deciding!.confirm ? 'Health plan added' : 'Request declined')) setDeciding(null); }}>
          {deciding?.confirm ? <Form.Item name="orderReference" label="Order reference" rules={[{ required: true, whitespace: true, message: 'Order reference is required.' }]}><Input maxLength={200} /></Form.Item>
            : <Form.Item name="note" label="Reason" rules={[{ required: true, whitespace: true, message: 'Reason is required.' }]}><Input.TextArea maxLength={1000} autoSize={{ minRows: 2 }} /></Form.Item>}
        </Form>
      </Modal>
    </Page>
  );
}
