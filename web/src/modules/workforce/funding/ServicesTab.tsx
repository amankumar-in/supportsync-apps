// Services tab. Follows the program-service links of a Salesforce Nonprofit Cloud award (services delivered under the award)
// with a duplicate-funding check on every link: a service paid by a health plan and also counted or charged to a grant is
// shown for a person to review. The check never changes a claim or a figure.
import { CheckCircleOutlined, LinkOutlined, ReloadOutlined, WarningFilled } from '@ant-design/icons';
import { Alert, App, Button, Form, Input, InputNumber, Modal, Select, Space, Switch, Tag, Typography } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { ApiError } from '../../../lib/api';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { LookupInput, PicklistInput } from '../../../platform/FieldInput';
import { fundingPaths, fundingPost, useFunding, useFundingRefresh, type GrantService, type GrantSummary } from './data';
import { ActionModal, errorText, Loaded, Money, NothingHere, PickTag, type ActionRequest } from './shared';
import { DataTable } from '../../../platform/DataTable';

interface Linked { allocation: { id: string }; flag: { id: string; level?: string; message?: string; detail?: string } | null }

export function ServicesTab({ grantId, summary, closed }: { grantId: string; summary: GrantSummary; closed: boolean }) {
  const { message } = App.useApp();
  const { can } = useMeta();
  const refresh = useFundingRefresh();
  const allowed = can('grant_allocation.view');
  const query = useFunding<{ services: GrantService[]; can_link: boolean; message: string }>(['services', grantId], `/grants/${grantId}/services`, allowed);
  const [linking, setLinking] = useState(false);
  const [action, setAction] = useState<ActionRequest | null>(null);
  const [showRemoved, setShowRemoved] = useState(false);
  const [checking, setChecking] = useState(false);
  const [result, setResult] = useState<{ type: 'success' | 'warning'; text: string } | null>(null);
  const canManage = summary.can.manage && !closed;

  const runCheck = async () => {
    setChecking(true);
    try {
      const r = await fundingPost<{ checked: number; raised: number; upgraded: number; cleared: number }>(`/grants/${grantId}/check`);
      setResult({ type: r.raised || r.upgraded ? 'warning' : 'success', text: `Checked ${r.checked} ${r.checked === 1 ? 'service' : 'services'} · ${r.raised} flag${r.raised === 1 ? '' : 's'} raised · ${r.upgraded} upgraded to review · ${r.cleared} cleared` });
      refresh();
    } catch (e) { message.error(errorText(e)); }
    finally { setChecking(false); }
  };
  const remove = (row: GrantService) => setAction({
    title: `Remove ${row.service_number ?? 'service'} from grant`, okText: 'Remove', danger: true,
    onSubmit: async (v) => { await fundingPost(`/services/${row.id}/remove`, { reason: v.reason }); message.success('Service removed from grant'); refresh(); },
  });
  if (!allowed) return <Alert type="info" showIcon title="You can't view services linked to grants." />;
  return (
    <div className="wf-fund-tab">
      <div className="wf-fund-tab-head">
        <Typography.Title level={5}>Services</Typography.Title>
        <Space wrap>
          <Space size={6}><Switch size="small" checked={showRemoved} onChange={setShowRemoved} aria-label="Show removed" /><span>Show removed</span></Space>
          {summary.can.manage && <Button icon={<ReloadOutlined />} loading={checking} onClick={() => void runCheck()}>Run duplicate funding check</Button>}
          {canManage && <Button type="primary" icon={<LinkOutlined />} disabled={query.data ? !query.data.can_link : false} onClick={() => setLinking(true)}>Link service</Button>}
        </Space>
      </div>
      {result && <Alert closable onClose={() => setResult(null)} type={result.type} showIcon className="ss-gap-bottom" title={result.text} />}
      {summary.flags.review + summary.flags.watch > 0 && (
        <Alert type={summary.flags.review ? 'error' : 'warning'} showIcon icon={<WarningFilled />} className="ss-gap-bottom" title={summary.flags.message}
          description={<span>{summary.flags.review} to review · {summary.flags.watch} to watch · <Link to={`${fundingPaths.flags}?grant=${grantId}`}>Open duplicate funding</Link></span>} />
      )}
      <Loaded query={query} rows={4}>
        {(data) => {
          const rows = data.services.filter((s) => showRemoved || !s.removed_at);
          return (
            <DataTable<GrantService> opens={{ to: (s) => (can('service_line.view') ? `/o/service_line/${s.service_line_id}` : null) }}
              size="small" rowKey="id" dataSource={rows} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} rowClassName={(s) => (s.removed_at ? 'wf-fund-removed' : '')}
              locale={{ emptyText: <NothingHere text="No services" /> }}
              columns={[
                { title: 'Charge', key: 'charge', sorter: (a, b) => String(a.service_number ?? '').localeCompare(String(b.service_number ?? '')), render: (_, s) => (can('service_line.view') ? <Link to={`/o/service_line/${s.service_line_id}`} className="ss-row-link">{s.service_number ?? 'Charge'}</Link> : (s.service_number ?? '—')) },
                { title: 'Date of service', dataIndex: 'service_date', sorter: (a, b) => String(a.service_date ?? '').localeCompare(String(b.service_date ?? '')), defaultSortOrder: 'descend', render: (v: string | null) => formatDate(v) || '—' },
                { title: 'Service code', dataIndex: 'service_code', render: (v: string | null) => v ?? '—' },
                { title: 'Units', dataIndex: 'units', align: 'right', render: (v: number | null) => v ?? '—' },
                { title: 'Charge amount', dataIndex: 'charge', align: 'right', render: (v: number | null) => <Money value={v} /> },
                { title: 'Payer', dataIndex: 'payer_name', render: (v: string | null) => v ?? '—' },
                { title: 'Claim', dataIndex: 'claim_number', render: (v: string | null) => v ?? '—' },
                { title: 'Relation', dataIndex: 'kind', render: (v: string) => <PickTag list="grant_allocation_kind" value={v} /> },
                { title: 'Amount charged', dataIndex: 'amount', align: 'right', render: (v: number | null) => (v === null ? '—' : <Money value={v} />) },
                { title: 'Budget line', dataIndex: 'budget_line_name', render: (v: string | null) => v ?? '—' },
                {
                  title: 'Duplicate funding check', key: 'check', sorter: (a, b) => (a.flag_level === 'review' ? 2 : a.flag_level ? 1 : 0) - (b.flag_level === 'review' ? 2 : b.flag_level ? 1 : 0),
                  render: (_, s) => (s.removed_at ? <Tag variant="filled">Removed</Tag>
                    : s.flag_level === 'review' ? <Link to={`${fundingPaths.flags}?grant=${grantId}`}><Tag color="red" variant="filled" icon={<WarningFilled />}>Review</Tag></Link>
                    : s.flag_level === 'watch' ? <Link to={`${fundingPaths.flags}?grant=${grantId}`}><Tag color="gold" variant="filled" icon={<WarningFilled />}>Watch</Tag></Link>
                    : <Tag color="green" variant="filled" icon={<CheckCircleOutlined />}>No flag</Tag>),
                },
                { title: 'Note', key: 'note', render: (_, s) => (s.removed_at ? `Removed: ${s.removed_reason ?? ''}` : s.note ?? '—') },
                { title: 'Linked by', dataIndex: 'allocated_by_name', render: (v: string | null) => v ?? '—' },
                ...(canManage ? [{ title: 'Actions', key: 'actions', align: 'right' as const, render: (_: unknown, s: GrantService) => (s.removed_at ? null : <Button size="small" danger onClick={() => remove(s)}>Remove</Button>) }] : []),
              ]}
            />
          );
        }}
      </Loaded>
      <LinkModal grantId={grantId} summary={summary} open={linking} onClose={() => setLinking(false)} onLinked={(r) => { setResult(r.flag ? { type: 'warning', text: `Service linked. ${String(r.flag.message ?? summary.flags.message)} ${r.flag.detail ?? ''}`.trim() } : { type: 'success', text: 'Service linked. No duplicate funding found.' }); refresh(); }} />
      <ActionModal request={action} onClose={() => setAction(null)} />
    </div>
  );
}

function LinkModal({ grantId, summary, open, onClose, onLinked }: { grantId: string; summary: GrantSummary; open: boolean; onClose: () => void; onLinked: (r: Linked) => void }) {
  const [form] = Form.useForm();
  const kind = Form.useWatch('kind', form);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const close = () => { form.resetFields(); setError(null); onClose(); };
  const submit = async () => {
    let v: Awaited<ReturnType<typeof form.validateFields>>;
    try { v = await form.validateFields(); } catch { return; }
    setBusy(true); setError(null);
    try {
      const r = await fundingPost<Linked>(`/grants/${grantId}/services`, { service_line_id: v.service_line_id, kind: v.kind, amount: v.kind === 'charged_to' ? v.amount ?? null : null, budget_line_id: v.budget_line_id ?? null, note: v.note?.trim() || null });
      onLinked(r); close();
    } catch (e) { setError(e instanceof ApiError ? e.message : errorText(e)); }
    finally { setBusy(false); }
  };
  return (
    <Modal open={open} title="Link service" okText="Link service" onOk={() => void submit()} onCancel={close} confirmLoading={busy} destroyOnHidden>
      {error && <Alert type="error" showIcon className="ss-gap-bottom" title={error} />}
      <Form form={form} layout="vertical" requiredMark="optional" initialValues={{ kind: 'counts_toward' }}>
        <Form.Item name="service_line_id" label="Charge" rules={[{ required: true, message: 'Charge is required.' }]}><LookupInput object="service_line" /></Form.Item>
        <Form.Item name="kind" label="Relation" rules={[{ required: true, message: 'Relation is required.' }]}><PicklistInput picklist="grant_allocation_kind" /></Form.Item>
        {kind === 'charged_to' && <Form.Item name="amount" label="Amount charged" rules={[{ required: true, message: 'Amount charged is required.' }]}><InputNumber className="ss-full" prefix="$" min={0} precision={2} /></Form.Item>}
        <Form.Item name="budget_line_id" label="Budget line"><Select allowClear placeholder="Select" showSearch={{ optionFilterProp: 'label' }} options={summary.budget.lines.map((l) => ({ value: l.id, label: `${l.code ? `${l.code} ` : ''}${l.name}` }))} /></Form.Item>
        <Form.Item name="note" label="Note"><Input maxLength={300} /></Form.Item>
      </Form>
    </Modal>
  );
}
