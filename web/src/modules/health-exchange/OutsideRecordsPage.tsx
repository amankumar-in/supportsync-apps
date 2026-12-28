// Records other organizations sent, as a work queue: confirm the member, then review. Precedent: Epic's Outside Records queue.
import { Icon } from '../../ui/Icon';
import { PartsFrame } from '../../platform/PartsFrame';
import { Narrow, States } from '../../platform/Views';
import { useQuery } from '@tanstack/react-query';
import { Button, Input } from 'antd';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { formatDate, formatDateTime } from '../../lib/format';
import { landing } from '../../lib/landing';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { Nothing } from '../../ui/Page';
import { StatusTag } from '../foster/CaseFrame';
import { UploadRecord } from './UploadRecord';

interface Data { rows: RecordRow[]; total: number; counts: { unmatched: number; review: number }; can_upload: boolean }
const TABS: Array<[string, string]> = [['unmatched', 'Confirm member'], ['review', 'To review'], ['done', 'Reviewed'], ['discarded', 'Discarded']];
const EMPTY: Record<string, string> = { unmatched: 'No member to confirm', review: 'No records to review', done: 'No reviewed records', discarded: 'No discarded records' };
const nameOf = (r: RecordRow, key: string) => r._labels?.[key] ?? '';

export function RecordsTable({ rows, loading, tab, member, page, total, onPage }: { rows: RecordRow[]; loading: boolean; tab?: string; member?: boolean; page?: number; total?: number; onPage?: (page: number) => void }) {
  const { personName } = useMeta(); const some = (test: (r: RecordRow) => unknown) => rows.some(test);
  return <DataTable<RecordRow> className="pg-rows" rowKey="id" loading={loading} dataSource={rows} opens={{ to: (r) => `/clinical/outside-records/${r.id}` }} scroll={{ x: 'max-content' }} cards={member ? ['Status', 'Received'] : [tab === 'unmatched' ? 'Name on the record' : 'Member', 'Received', 'Entries to review']} locale={{ emptyText: <Nothing sign="check" title={EMPTY[tab ?? ''] ?? 'No outside records'} /> }} pagination={onPage ? { current: page, total, pageSize: 25, hideOnSinglePage: true, showSizeChanger: false, onChange: onPage } : { pageSize: 25, hideOnSinglePage: true }} columns={[
    { title: 'Record', render: (_, r) => <strong className="cp-record">{String(r.title ?? '')}</strong> }, ...(some((r) => r.sender) ? [{ title: 'From', render: (_: unknown, r: RecordRow) => <span className="cp-record">{String(r.sender ?? '')}</span> }] : []),
    ...(member ? [] : [{ title: tab === 'unmatched' ? 'Name on the record' : 'Member', render: (_: unknown, r: RecordRow) => (tab === 'unmatched' ? `${String(r.person_name ?? 'No name')}${r.person_dob ? `, ${formatDate(r.person_dob)}` : ''}` : nameOf(r, 'member_id')) }]),
    { title: 'Number', dataIndex: 'number' }, ...(some((r) => r.document_date) ? [{ title: 'Record date', render: (_: unknown, r: RecordRow) => formatDate(r.document_date) }] : []), { title: 'Received', render: (_, r) => formatDateTime(r.received_at) }, ...(tab === 'done' || tab === 'discarded' ? [] : [{ title: 'Entries to review', render: (_: unknown, r: RecordRow) => Number(r.to_review ?? 0) || '' }]), { title: 'Reviewer', render: (_, r) => personName(r.owner_user_id as string | null) },
    ...(member || !tab ? [{ title: 'Status', render: (_: unknown, r: RecordRow) => <StatusTag list="outside_record_status" value={r.status} /> }] : []),
  ]} />;
}

export function OutsideRecordsPage() {
  const [params, setParams] = useSearchParams(); const [mine, setMine] = useState(false); const [find, setFind] = useState(''); const [page, setPage] = useState(1); const [adding, setAdding] = useState(false);
  const [seen, setSeen] = useState<Record<string, number>>(); const asked = TABS.some(([k]) => k === params.get('tab')) ? params.get('tab')! : null; const tab = landing(asked, 'review', ['unmatched'], seen);
  const q = useQuery({ queryKey: ['outside-records', tab, mine, find, page], queryFn: () => api<Data>(`/api/health-exchange/records?${new URLSearchParams({ tab, mine: String(mine), page: String(page), ...(find.trim() ? { search: find.trim() } : {}) })}`), placeholderData: (old) => old }); const counts = q.data?.counts as Record<string, number> | undefined;
  useEffect(() => { if (counts && !seen) setSeen(counts); }, [counts, seen]);
  return (
    <PartsFrame title="Outside records" actions={q.data?.can_upload && <Button type="primary" icon={<Icon name="upload" />} onClick={() => setAdding(true)}>Upload record</Button>}
      between={<States value={tab} go={(k) => { setPage(1); setParams({ tab: k }, { replace: true }); }} options={TABS.map(([key, label]) => ({ value: key, label, count: counts?.[key] }))} />}>
      <div className="ss-list-toolbar"><Input className="ss-list-search" prefix={<Icon name="search" />} allowClear placeholder="Search outside records" aria-label="Search outside records" value={find} onChange={(e) => { setPage(1); setFind(e.target.value); }} /><Narrow label="Whose records" value={mine ? 'mine' : 'all'} onChange={(v) => { setPage(1); setMine(v === 'mine'); }} options={[{ value: 'all', label: 'Everyone’s records' }, { value: 'mine', label: 'My records' }]} /></div>
      <RecordsTable rows={q.data?.rows ?? []} loading={q.isLoading} tab={tab} page={page} total={q.data?.total} onPage={setPage} />
      {adding && <UploadRecord onClose={() => setAdding(false)} />}
    </PartsFrame>
  );
}
