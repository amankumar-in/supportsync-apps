// Possible duplicate funding worklist. Follows the exception queues of Salesforce Nonprofit Cloud and Blackbaud Grantmaking
// (an item raised by a rule, reviewed by a person, closed with a recorded decision). The product raises a flag when a
// service linked to a grant is also billed to a payer; it never changes a claim or a figure.
import { SearchOutlined } from '@ant-design/icons';
import { Alert, App, Button, Descriptions, Form, Input, Modal, Segmented, Select, Space, Typography } from 'antd';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { formatDate, formatDateTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { fundingPaths, fundingPost, useFunding, useFundingRefresh, type FlagRow } from './data';
import { errorText, FundingFrame, Loaded, Money, NoAccess, NothingHere, PickTag, usePickLabel } from './shared';
import { DataTable } from '../../../platform/DataTable';

type Status = 'open' | 'resolved' | 'cleared' | 'all';

export function FlagsPage() {
  const { can, picklist } = useMeta();
  const [params, setParams] = useSearchParams();
  const status = (params.get('status') ?? 'open') as Status;
  const grant = params.get('grant') ?? undefined;
  const [level, setLevel] = useState<string | undefined>();
  const [search, setSearch] = useState('');
  const [resolving, setResolving] = useState<FlagRow | null>(null);
  const allowed = can('funding_flag.view');
  const query = useFunding<{ flags: FlagRow[]; message: string; can_review: boolean }>(['flags', status, grant ?? ''], `/flags?status=${status}${grant ? `&grant=${grant}` : ''}`, allowed);
  const grants = useFunding<{ grants: Array<{ id: string; name: string }> }>(['overview'], '/overview', can('grant.view'));
  const pickLabel = usePickLabel();
  const set = (changes: Record<string, string | undefined>) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(changes)) { if (v) next.set(k, v); else next.delete(k); }
    setParams(next, { replace: true });
  };
  if (!allowed) return <FundingFrame title="Duplicate funding"><NoAccess what="see duplicate funding flags" /></FundingFrame>;
  return (
    <FundingFrame title="Duplicate funding">
      <div className="wf-fund-toolbar">
        <Segmented value={status} onChange={(v) => set({ status: v === 'open' ? undefined : String(v) })} options={[{ value: 'open', label: 'Open' }, { value: 'resolved', label: 'Resolved' }, { value: 'cleared', label: 'Cleared' }, { value: 'all', label: 'All' }]} />
        <Input allowClear className="wf-fund-search" prefix={<SearchOutlined />} placeholder="Search flags" aria-label="Search flags" value={search} onChange={(e) => setSearch(e.target.value)} />
        <Select allowClear className="wf-fund-filter" placeholder="Level" aria-label="Level" value={level} onChange={setLevel} options={(picklist('funding_flag_level')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} />
        <Select
          allowClear className="wf-fund-filter" placeholder="Grant" aria-label="Grant" value={grant} onChange={(v) => set({ grant: v })} showSearch={{ optionFilterProp: 'label' }}
          options={(grants.data?.grants ?? []).map((g) => ({ value: g.id, label: g.name }))}
        />
      </div>
      <Loaded query={query} rows={5} title="Could not load duplicate funding flags">
        {(data) => {
          const q = search.trim().toLowerCase();
          const rows = data.flags.filter((f) => (!level || f.level === level) && (!q || `${f.number ?? ''} ${f.grant_name} ${f.service_number ?? ''} ${f.payer_name ?? ''} ${f.claim_number ?? ''} ${f.service_code ?? ''}`.toLowerCase().includes(q)));
          return (
            <DataTable<FlagRow> opens={null}
              size="small" rowKey="id" dataSource={rows} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }}
              locale={{ emptyText: <NothingHere text={status === 'open' ? 'No open flags' : 'No flags'} /> }}
              expandable={{
                expandedRowRender: (f) => (
                  <Descriptions size="small" column={{ xs: 1, md: 2 }} items={[
                    { key: 'detail', label: 'Detail', children: f.detail ?? '—' },
                    { key: 'rel', label: 'Relation', children: f.allocation_kind ? <span>{pickLabel('grant_allocation_kind', f.allocation_kind)}{f.allocation_amount ? <> · <Money value={f.allocation_amount} /></> : null}</span> : '—' },
                    ...(f.allows_payer_overlap ? [{ key: 'terms', label: 'Grant terms', children: `Payer overlap allowed · ${f.overlap_clause ?? ''}` }] : []),
                    ...(f.resolution ? [{ key: 'res', label: 'Resolution', children: `${pickLabel('funding_flag_resolution', f.resolution)} · ${f.resolution_note ?? ''}${f.clause ? ` · Clause: ${f.clause}` : ''}` }] : []),
                    ...(f.history?.length ? [{ key: 'hist', label: 'History', span: 2, children: <ul className="wf-fund-list">{f.history.map((h, i) => <li key={i}>{formatDateTime(h.at)} · {String(h.by_name ?? 'System')} · {String(h.action).replace(/_/g, ' ')}{h.note ? ` · ${String(h.note)}` : ''}</li>)}</ul> }] : []),
                  ]} />
                ),
              }}
              columns={[
                { title: 'Flag', dataIndex: 'number', sorter: (a, b) => String(a.number ?? '').localeCompare(String(b.number ?? '')), render: (v: string | null) => v ?? '—' },
                { title: 'Level', dataIndex: 'level', sorter: (a, b) => a.level.localeCompare(b.level), render: (v: string) => <PickTag list="funding_flag_level" value={v} /> },
                { title: 'Status', dataIndex: 'status', render: (v: string) => <PickTag list="funding_flag_status" value={v} /> },
                { title: 'Grant', dataIndex: 'grant_name', sorter: (a, b) => a.grant_name.localeCompare(b.grant_name), render: (v: string, f) => <Link to={fundingPaths.grantTab(f.grant_id, 'services')}>{v}</Link> },
                { title: 'Charge', key: 'charge', render: (_, f) => (f.service_line_id ? (can('service_line.view') ? <Link to={`/o/service_line/${f.service_line_id}`}>{f.service_number ?? 'Charge'}</Link> : f.service_number) : '—') },
                { title: 'Date of service', dataIndex: 'service_date', sorter: (a, b) => String(a.service_date ?? '').localeCompare(String(b.service_date ?? '')), render: (v: string | null) => formatDate(v) || '—' },
                { title: 'Service code', dataIndex: 'service_code', render: (v: string | null) => v ?? '—' },
                { title: 'Payer', dataIndex: 'payer_name', render: (v: string | null) => v ?? '—' },
                { title: 'Claim', key: 'claim', render: (_, f) => (f.claim_id ? <Link to={`/billing/claims/${f.claim_id}`}>{f.claim_number ?? 'Claim'}</Link> : <span className="ss-empty">No claim</span>) },
                { title: 'Raised date', dataIndex: 'raised_at', sorter: (a, b) => a.raised_at.localeCompare(b.raised_at), defaultSortOrder: 'descend', render: (v: string) => formatDate(v) },
                { title: 'Resolution', key: 'resolution', render: (_, f) => (f.resolution ? <Space orientation="vertical" size={0}><span>{pickLabel('funding_flag_resolution', f.resolution)}</span><Typography.Text type="secondary">{f.resolved_by_name} · {formatDate(f.resolved_at)}</Typography.Text></Space> : <span className="ss-empty">—</span>) },
                ...(data.can_review ? [{ title: 'Actions', key: 'actions', align: 'right' as const, render: (_: unknown, f: FlagRow) => (f.status === 'open' ? <Button size="small" type="primary" onClick={() => setResolving(f)}>Resolve</Button> : null) }] : []),
              ]}
            />
          );
        }}
      </Loaded>
      <ResolveModal flag={resolving} onClose={() => setResolving(null)} />
    </FundingFrame>
  );
}

function ResolveModal({ flag, onClose }: { flag: FlagRow | null; onClose: () => void }) {
  const { picklist } = useMeta();
  const { message } = App.useApp();
  const refresh = useFundingRefresh();
  const [form] = Form.useForm<{ resolution: string; note: string; clause?: string }>();
  const resolution = Form.useWatch('resolution', form);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const close = () => { form.resetFields(); setError(null); onClose(); };
  const submit = async () => {
    if (!flag) return;
    let v: Awaited<ReturnType<typeof form.validateFields>>;
    try { v = await form.validateFields(); } catch { return; }
    setBusy(true); setError(null);
    try {
      await fundingPost(`/flags/${flag.id}/resolve`, { resolution: v.resolution, note: v.note.trim(), clause: v.clause?.trim() || null });
      message.success(v.resolution === 'escalate' ? 'Escalated to the Agency Admin' : 'Flag resolved');
      refresh(); close();
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(false); }
  };
  return (
    <Modal open={Boolean(flag)} title={flag ? `Resolve flag ${flag.number ?? ''}` : 'Resolve flag'} okText={resolution === 'escalate' ? 'Escalate' : 'Resolve'} onOk={() => void submit()} onCancel={close} confirmLoading={busy} destroyOnHidden>
      {flag && <Typography.Paragraph>{flag.message} {flag.service_number ? `Charge ${flag.service_number}` : ''}{flag.service_code ? ` · ${flag.service_code}` : ''}{flag.claim_number ? ` · Claim ${flag.claim_number}` : ''}</Typography.Paragraph>}
      {flag?.allows_payer_overlap && <Alert type="info" showIcon className="ss-gap-bottom" title={`Payer overlap allowed: ${flag.overlap_clause ?? ''}`} />}
      {error && <Alert type="error" showIcon className="ss-gap-bottom" title={error} />}
      <Form form={form} layout="vertical" requiredMark="optional">
        <Form.Item name="resolution" label="Resolution" rules={[{ required: true, message: 'Resolution is required.' }]}>
          <Select placeholder="Select" options={(picklist('funding_flag_resolution')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} />
        </Form.Item>
        {resolution === 'allowed_by_terms' && <Form.Item name="clause" label="Grant clause" rules={[{ required: true, whitespace: true, message: 'Grant clause is required.' }]}><Input maxLength={300} /></Form.Item>}
        <Form.Item name="note" label="Reason" rules={[{ required: true, whitespace: true, message: 'Reason is required.' }]}><Input.TextArea rows={3} maxLength={1000} showCount /></Form.Item>
      </Form>
    </Modal>
  );
}
