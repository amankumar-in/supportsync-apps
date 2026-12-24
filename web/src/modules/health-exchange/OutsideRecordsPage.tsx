// Records other organizations sent, as a work queue: confirm the member, then review. Precedent: Epic's Outside Records queue.
import { Head, Page } from '../../ui/Page';
import { UploadOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Button, Input, Segmented, Space, Tabs } from 'antd';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { formatDate, formatDateTime } from '../../lib/format';
import { landing } from '../../lib/landing';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { StatusTag } from '../foster/CaseFrame';
import { UploadRecord } from './UploadRecord';

interface Data { rows: RecordRow[]; total: number; counts: { unmatched: number; review: number }; can_upload: boolean }
const TABS: Array<[string, string]> = [['unmatched', 'Confirm member'], ['review', 'To review'], ['done', 'Reviewed'], ['discarded', 'Discarded']];
const nameOf = (r: RecordRow, key: string) => r._labels?.[key] ?? '';

export function RecordsTable({ rows, loading, tab, member, page, total, onPage }: { rows: RecordRow[]; loading: boolean; tab?: string; member?: boolean; page?: number; total?: number; onPage?: (page: number) => void }) {
  const { personName } = useMeta();
  return <DataTable<RecordRow> rowKey="id" loading={loading} dataSource={rows} opens={{ to: (r) => `/clinical/outside-records/${r.id}` }} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No outside records' }} pagination={onPage ? { current: page, total, pageSize: 25, hideOnSinglePage: true, showSizeChanger: false, onChange: onPage } : { pageSize: 25, hideOnSinglePage: true }} columns={[
    { title: 'Record', render: (_, r) => <strong className="cp-record">{String(r.title ?? '')}</strong> }, { title: 'From', render: (_, r) => <span className="cp-record">{String(r.sender ?? '')}</span> },
    ...(member ? [] : [{ title: tab === 'unmatched' ? 'Name on the record' : 'Member', render: (_: unknown, r: RecordRow) => (tab === 'unmatched' ? `${String(r.person_name ?? 'No name')}${r.person_dob ? `, ${formatDate(r.person_dob)}` : ''}` : nameOf(r, 'member_id')) }]),
    { title: 'Number', dataIndex: 'number' }, { title: 'Record date', render: (_, r) => formatDate(r.document_date) }, { title: 'Received', render: (_, r) => formatDateTime(r.received_at) }, ...(tab === 'done' || tab === 'discarded' ? [] : [{ title: 'Entries to review', render: (_: unknown, r: RecordRow) => Number(r.to_review ?? 0) || '' }]), { title: 'Reviewer', render: (_, r) => personName(r.owner_user_id as string | null) },
    ...(member || !tab ? [{ title: 'Status', render: (_: unknown, r: RecordRow) => <StatusTag list="outside_record_status" value={r.status} /> }] : []),
  ]} />;
}

export function OutsideRecordsPage() {
  const [params, setParams] = useSearchParams(); const [mine, setMine] = useState(false); const [find, setFind] = useState(''); const [page, setPage] = useState(1); const [adding, setAdding] = useState(false);
  const [seen, setSeen] = useState<Record<string, number>>(); const asked = TABS.some(([k]) => k === params.get('tab')) ? params.get('tab')! : null; const tab = landing(asked, 'review', ['unmatched'], seen);
  const q = useQuery({ queryKey: ['outside-records', tab, mine, find, page], queryFn: () => api<Data>(`/api/health-exchange/records?${new URLSearchParams({ tab, mine: String(mine), page: String(page), ...(find ? { search: find } : {}) })}`), placeholderData: (old) => old }); const counts = q.data?.counts as Record<string, number> | undefined;
  useEffect(() => { if (counts && !seen) setSeen(counts); }, [counts, seen]);
  return (
    <Page>
      <Head title="Outside records" tab="Outside records" actions={q.data?.can_upload && <Button type="primary" icon={<UploadOutlined />} onClick={() => setAdding(true)}>Upload record</Button>} />
      <Tabs activeKey={tab} onChange={(k) => { setPage(1); setParams({ tab: k }, { replace: true }); }} items={TABS.map(([key, label]) => ({ key, label: counts?.[key] ? `${label} (${counts[key]})` : label }))} />
      <div className="cp-bar"><Space wrap><Segmented value={mine ? 'mine' : 'all'} onChange={(v) => { setPage(1); setMine(v === 'mine'); }} options={[{ value: 'all', label: 'All records' }, { value: 'mine', label: 'My records' }]} /><Input.Search allowClear className="cp-filter" placeholder="Search outside records" aria-label="Search outside records" onSearch={(v) => { setPage(1); setFind(v.trim()); }} /></Space></div>
      <RecordsTable rows={q.data?.rows ?? []} loading={q.isLoading} tab={tab} page={page} total={q.data?.total} onPage={setPage} />
      {adding && <UploadRecord onClose={() => setAdding(false)} />}
    </Page>
  );
}
