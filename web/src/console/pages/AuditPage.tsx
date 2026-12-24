import { Alert, Button, Descriptions, Form, Input, Modal, Select, Space, Typography } from 'antd';
import { useState } from 'react';
import { formatDateTime } from '../../lib/format';
import { fetchBytes, saveBytes } from '../../modules/documents/api';
import { DataTable } from '../../platform/DataTable';
import { Structure } from '../../platform/Structure';
import { capi, errorText, useConsole } from '../api';
import { PageHead, Problem, QueryState } from '../bits';
import { DayInput } from '../DayInput';
import type { Tenant } from './AgenciesPage';
import { Page } from '../../ui/Page';

interface Entry { id: string; at: string; user_name: string; action: string; area: string; agency: string | null; summary: string; reason: string | null; before: unknown; after: unknown }

export function AuditTable({ agencyId }: { agencyId?: string }) {
  const [page, setPage] = useState(1);
  const [q, setQ] = useState('');
  const [area, setArea] = useState<string | null>(null);
  const [agency, setAgency] = useState<string | null>(null);
  const [open, setOpen] = useState<Entry | null>(null);
  const agencies = useConsole<{ agencies: Tenant[] }>(['agencies'], '/api/console/agencies', { enabled: !agencyId }).data?.agencies ?? [];
  const params = new URLSearchParams({ page: String(page), ...(q ? { q } : {}), ...(area ? { area } : {}), ...(agencyId ?? agency ? { agency: (agencyId ?? agency)! } : {}) });
  const query = useConsole<{ entries: Entry[]; total: number; areas: string[] }>(['audit', params.toString()], `/api/console/audit?${params}`, { placeholderData: (old) => old });
  const words = (text: string) => text.replace(/[._]/g, ' ').replace(/^./, (c) => c.toUpperCase());
  return (
    <QueryState query={query}>
      {({ entries, total, areas }) => (
        <>
          <Space wrap className="ss-gap-bottom">
            <Input.Search allowClear placeholder="Search" aria-label="Search the audit trail" onSearch={(v) => { setQ(v.trim()); setPage(1); }} />
            <Select allowClear className="pc-filter" placeholder="Area" aria-label="Area" value={area} onChange={(v) => { setArea(v ?? null); setPage(1); }} options={areas.map((a) => ({ value: a, label: words(a) }))} />
            {!agencyId && <Select allowClear className="pc-filter" placeholder="Agency" aria-label="Agency" value={agency} onChange={(v) => { setAgency(v ?? null); setPage(1); }} options={agencies.map((a) => ({ value: a.id, label: a.name }))} showSearch={{ optionFilterProp: 'label' }} />}
          </Space>
          <DataTable<Entry> locale={{ emptyText: 'No entries' }} cards={['Change', 'Person', 'Agency']} rowKey="id" size="middle" scroll={{ x: 'max-content' }} dataSource={entries} opens={{ run: setOpen }} pagination={{ current: page, pageSize: 50, total, onChange: setPage, showSizeChanger: false, hideOnSinglePage: true }} columns={[
            { title: 'Date and time', render: (_, e) => formatDateTime(e.at) }, { title: 'Person', dataIndex: 'user_name' },
            ...(agencyId ? [] : [{ title: 'Agency', dataIndex: 'agency' }]), { title: 'Change', className: 'pc-wrap', render: (_: unknown, e: Entry) => <>{e.summary}{e.reason && <><br /><Typography.Text type="secondary">{e.reason}</Typography.Text></>}</> },
          ]} />
          <Modal open={Boolean(open)} title="Change" footer={null} onCancel={() => setOpen(null)} width={680}>
            {open && <Descriptions column={1} size="small" bordered items={[
              { key: 'a', label: 'Date and time', children: formatDateTime(open.at) }, { key: 'b', label: 'Person', children: open.user_name }, { key: 'c', label: 'Change', children: open.summary },
              ...(open.reason ? [{ key: 'r', label: 'Reason', children: open.reason }] : []), ...(open.before ? [{ key: 'd', label: 'Before', children: <Structure value={open.before} /> }] : []), ...(open.after ? [{ key: 'e', label: 'After', children: <Structure value={open.after} /> }] : []),
            ]} />}
          </Modal>
        </>
      )}
    </QueryState>
  );
}

export function AuditPage() {
  const [result, setResult] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState(false);
  const verify = async () => { setBusy(true); try { const r = await capi<{ intact: boolean; checked?: number }>('/api/console/audit/verify'); setResult(r.intact ? { type: 'success', text: 'No entry was changed or removed.' } : { type: 'error', text: 'The audit trail was changed outside the product.' }); } catch (e) { setResult({ type: 'error', text: errorText(e) }); } finally { setBusy(false); } };
  return (
    <Page>
      <PageHead title="Audit trail" actions={<Space><Button onClick={() => setAsk(true)}>Export evidence</Button><Button loading={busy} onClick={() => void verify()}>Verify</Button></Space>} />
      {result && <Alert type={result.type} showIcon title={result.text} closable={{ onClose: () => setResult(null) }} className="ss-gap-bottom" />}
      <AuditTable />
      {ask && <EvidenceDialog onClose={() => setAsk(false)} />}
    </Page>
  );
}

/** For an auditor: the Operators with their permissions and every change of access, flags, off switches and sending in a period. */
function EvidenceDialog({ onClose }: { onClose: () => void }) {
  const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const agencies = useConsole<{ agencies: Tenant[] }>(['agencies'], '/api/console/agencies').data?.agencies ?? [];
  const get = async (v: { from: string; to: string; agency?: string }) => { setBusy(true); setProblem(null); try { const f = await fetchBytes(`/api/console/audit/evidence?from=${v.from}&to=${v.to}${v.agency ? `&agency=${v.agency}` : ''}`); saveBytes(f.data, f.type, f.name); onClose(); } catch (e) { setProblem(errorText(e)); } finally { setBusy(false); } };
  return <Modal open title="Export evidence" okText="Export" confirmLoading={busy} onOk={() => form.submit()} onCancel={onClose} destroyOnHidden><Problem error={problem} /><Form form={form} layout="vertical" onFinish={(v) => void get(v as { from: string; to: string })}><Form.Item name="from" label="From" rules={[{ required: true, message: 'From is required.' }]}><DayInput /></Form.Item><Form.Item name="to" label="To" rules={[{ required: true, message: 'To is required.' }]}><DayInput /></Form.Item><Form.Item name="agency" label="Agency"><Select allowClear placeholder="All agencies and Operators" options={agencies.map((a) => ({ value: a.id, label: a.name }))} /></Form.Item></Form></Modal>;
}
