import { Alert, Button, Descriptions, Input, Modal, Select, Space, Typography } from 'antd';
import { useState } from 'react';
import { formatDateTime } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { capi, errorText, useConsole } from '../api';
import { PageHead, QueryState } from '../bits';
import type { Tenant } from './AgenciesPage';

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
          <DataTable<Entry> rowKey="id" size="middle" scroll={{ x: 'max-content' }} dataSource={entries} opens={{ run: setOpen }} pagination={{ current: page, pageSize: 50, total, onChange: setPage, showSizeChanger: false, hideOnSinglePage: true }} columns={[
            { title: 'Date and time', render: (_, e) => formatDateTime(e.at) }, { title: 'Person', dataIndex: 'user_name' },
            ...(agencyId ? [] : [{ title: 'Agency', dataIndex: 'agency' }]), { title: 'Change', className: 'pc-wrap', render: (_: unknown, e: Entry) => <>{e.summary}{e.reason && <><br /><Typography.Text type="secondary">{e.reason}</Typography.Text></>}</> },
          ]} />
          <Modal open={Boolean(open)} title="Change" footer={null} onCancel={() => setOpen(null)} width={680}>
            {open && <Descriptions column={1} size="small" bordered items={[
              { key: 'a', label: 'Date and time', children: formatDateTime(open.at) }, { key: 'b', label: 'Person', children: open.user_name }, { key: 'c', label: 'Change', children: open.summary },
              ...(open.reason ? [{ key: 'r', label: 'Reason', children: open.reason }] : []), ...(open.before ? [{ key: 'd', label: 'Before', children: <pre className="pc-json">{JSON.stringify(open.before, null, 2)}</pre> }] : []), ...(open.after ? [{ key: 'e', label: 'After', children: <pre className="pc-json">{JSON.stringify(open.after, null, 2)}</pre> }] : []),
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
  const verify = async () => { setBusy(true); try { const r = await capi<{ intact: boolean; checked?: number }>('/api/console/audit/verify'); setResult(r.intact ? { type: 'success', text: 'No entry was changed or removed.' } : { type: 'error', text: 'The audit trail was changed outside the product.' }); } catch (e) { setResult({ type: 'error', text: errorText(e) }); } finally { setBusy(false); } };
  return (
    <div className="ss-page">
      <PageHead title="Audit trail" actions={<Button loading={busy} onClick={() => void verify()}>Verify</Button>} />
      {result && <Alert type={result.type} showIcon title={result.text} closable={{ onClose: () => setResult(null) }} className="ss-gap-bottom" />}
      <AuditTable />
    </div>
  );
}
