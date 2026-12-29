// Signed notes and documents from the system the agency used before, exactly as they were. Read, print and download; never edited or signed here.
// Precedent: legacy archive viewers beside an EHR (Harmony Healthcare IT, MediQuant).
import { historyItem } from '../../platform/FieldValue';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Checkbox, Input, Pagination, Select, Skeleton, Typography } from 'antd';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { api } from '../../lib/api';
import { belongsTo } from '../../lib/belongs';
import { formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { useWayBack } from '../../lib/way-back';
import type { RecordRow } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { act } from '../cards/data';
import { LoadError, MemberLink, PickTag } from '../clinical/shared';
import { fetchBytes, formatBytes, previewKind, saveBytes } from '../documents/api';
import { errorText } from '../imports/data';
import { useSensitiveTags } from '../../platform/SensitiveTags';
import { OrRestricted } from '../security/RestrictedRecords';
import { FileView } from './FileView';
import { Rows } from '../../ui/Cards';
import { Facts, Head, MoreActions, Nothing, Notice, Page, Panel, Status as Tag } from '../../ui/Page';
import '../../styles/member-papers.css';
import { Icon } from '../../ui/Icon';

const PATH = '/documents/prior-system'; const s = (v: unknown) => (v === null || v === undefined ? '' : String(v));
const Signed = ({ r }: { r: RecordRow }) => (r.signed ? <Tag tone="good">Signed in prior system</Tag> : <Tag tone="none">Not signed</Tag>);
export function PriorList({ memberId }: { memberId?: string }) {
  const { picklist, can } = useMeta(); const [q, setQ] = useState(''); const [type, setType] = useState<string | null>(null); const [review, setReview] = useState(false); const [page, setPage] = useState(1); const list = useQuery({ queryKey: ['prior-records', memberId, q, type, review, page], queryFn: () => act<{ records: RecordRow[]; total: number; in_text: boolean }>('list_prior_records', { member_id: memberId ?? null, q: q || null, type, needs_review: review || undefined, page }) }); if (list.error) return <LoadError error={list.error} onRetry={() => void list.refetch()} />;
  // Nothing to search or filter yet: the page says where such records come from.
  if (!memberId && !q && !type && !review && list.data?.total === 0) return <Nothing title="No records from an earlier system" sign="file">A migration brings them here as they were: they cannot be changed or signed again.</Nothing>;
  return (
    <>
      <div className="im-bar"><Input.Search allowClear className="im-filter" placeholder="Search records" aria-label="Search records" onSearch={(v) => { setQ(v.trim()); setPage(1); }} /><Select allowClear className="im-match" placeholder="Type" aria-label="Type" value={type} onChange={(v) => { setType(v ?? null); setPage(1); }} options={(picklist('legacy_record_type')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} />{can('consent.edit') && <Checkbox checked={review} onChange={(e) => { setReview(e.target.checked); setPage(1); }}>Needs review</Checkbox>}</div>
      {memberId ? (list.isLoading ? <Skeleton active paragraph={{ rows: 4 }} /> : !list.data?.records.length ? <Nothing title={q || type || review ? 'No record matches.' : 'Nothing came over from an earlier system for this member.'} /> : <>
        <Rows label="Prior system records" items={list.data.records.map((r) => ({ key: r.id, ...(r.service_date ? { day: s(r.service_date), past: true } : { icon: 'file' as const, tone: 'none' as const }), title: s(r.title), to: `${PATH}/${r.id}`, note: [picklist('legacy_record_type')?.options.find((o) => o.value === r.type)?.label, formatDate(s(r.service_date)), s(r.author_name)].filter(Boolean).join(', '), end: <span className="mpp-acts">{r.needs_review ? <Tag tone="warn">Needs review</Tag> : null}{r.restricted ? <Tag tone="bad">Restricted</Tag> : null}<Signed r={r} /></span> }))} />
        {list.data.total > 50 && <Pagination className="ss-gap-top" size="small" current={page} pageSize={50} total={list.data.total} showSizeChanger={false} onChange={setPage} />}
      </>) : <DataTable<RecordRow> rowKey="id" loading={list.isLoading} dataSource={list.data?.records ?? []} opens={{ to: (r) => `${PATH}/${r.id}` }} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No records' }} pagination={{ current: page, pageSize: 50, total: list.data?.total ?? 0, hideOnSinglePage: true, showSizeChanger: false, onChange: setPage }} columns={[
        { title: 'Title', render: (_, r) => <><strong>{s(r.title)}</strong>{r.needs_review ? <> <Tag tone="warn">Needs review</Tag></> : null}{r.restricted ? <> <Tag tone="bad">Restricted</Tag></> : null}</> }, { title: 'Type', render: (_, r) => <PickTag list="legacy_record_type" value={r.type} /> }, { title: 'Member', key: 'm', render: (_, r) => <MemberLink id={s(r.member_id)} name={r._labels?.member_id} /> }, { title: 'Service date', render: (_, r) => formatDate(s(r.service_date)) }, { title: 'Author', render: (_, r) => s(r.author_name) }, { title: 'Signature', render: (_, r) => <Signed r={r} /> },
      ]} />}
    </>
  );
}
export function PriorRecordsPage() { return <Page cards parts><Head title="Prior system records" /><section className="pg-sheet"><PriorList /></section></Page>; }
export function PriorRecordPage() {
  const { id = '' } = useParams(); const { can, picklist } = useMeta(); const client = useQueryClient(); const { message } = App.useApp(); const [checked, setChecked] = useState<{ ok: boolean } | null>(null); const [busy, setBusy] = useState(false); const q = useQuery({ queryKey: ['prior-record', id], queryFn: () => api<RecordRow>(`/api/o/legacy_record/${id}`) }); const path = `/api/prior-records/${id}/file`;
  const run = async (fn: () => Promise<void>) => { setBusy(true); try { await fn(); } catch (e) { void message.error(errorText(e)); } finally { setBusy(false); } };
  const print = () => run(async () => { const f = await fetchBytes(`${path}?use=print`); const url = URL.createObjectURL(new Blob([f.data], { type: f.type })); const frame = document.createElement('iframe'); frame.className = 'dx-print-frame'; frame.src = url; frame.onload = () => { frame.contentWindow?.focus(); frame.contentWindow?.print(); setTimeout(() => { frame.remove(); URL.revokeObjectURL(url); }, 60_000); }; document.body.appendChild(frame); });
  const sensitive = useSensitiveTags('legacy_record', q.data ? { id, memberId: q.data.member_id, tags: q.data.sensitive_tags } : null);
  const r = q.data; const back = useWayBack(belongsTo(r, can, 'legacy_record') ?? { to: PATH, label: 'Prior system records' });
  if (q.error) return <OrRestricted object="legacy_record" id={id} status={q.error}><LoadError page error={q.error} onRetry={() => void q.refetch()} /></OrRestricted>;
  if (!r) return <Page cards><Skeleton active paragraph={{ rows: 8 }} /></Page>;
  const review = Boolean(r.needs_review) && can('consent.edit');
  return (
    <Page cards>{sensitive.dialog}
      <Head title={s(r.title)} tab="Prior system record" back={back} status={<span className="mpp-acts"><Signed r={r} />{r.restricted ? <Tag tone="bad">Restricted</Tag> : null}{r.needs_review ? <Tag tone="warn">Needs review</Tag> : null}</span>}
        about={<>{r.member_id ? <MemberLink id={s(r.member_id)} name={r._labels?.member_id} /> : null}<span>{[picklist('legacy_record_type')?.options.find((o) => o.value === r.type)?.label, formatDate(s(r.service_date)), s(r.author_name)].filter(Boolean).join(', ')}</span></>}
        actions={<>
          {['pdf', 'image', 'text'].includes(previewKind({ mime: s(r.mime) })) && <Button icon={<Icon name="print" />} onClick={() => void print()}>Print</Button>}
          <Button icon={<Icon name="download" />} onClick={() => void run(async () => { const f = await fetchBytes(`${path}?use=download`); saveBytes(f.data, f.type, s(r.file_name) || f.name); })}>Download</Button>
          {review && <Button type="primary" loading={busy} onClick={() => void run(async () => { await act('review_prior_record', { record_id: id }); await client.invalidateQueries({ queryKey: ['prior-record', id] }); void client.invalidateQueries({ queryKey: ['prior-records'] }); })}>Mark reviewed</Button>}
          <MoreActions items={[{ key: 'verify', label: 'Check that the original is unchanged', disabled: busy, onClick: () => void run(async () => setChecked(await act<{ ok: boolean }>('verify_prior_original', { record_id: id }))) }, historyItem('legacy_record', id), ...sensitive.items]} />
        </>} />
      <Notice of={[checked && { tone: checked.ok ? 'info' : 'bad', title: checked.ok ? 'The original file is unchanged.' : 'The original file has been changed.' }]} />
      <div className="mpp-stack">
        <Panel><FileView path={`${path}?use=view`} mime={s(r.mime)} /></Panel>
        <Panel title="Where it comes from"><Facts items={[r.signed ? ['Signed', s(r.signed_on)] : null, r.signature_evidence ? ['Signature as exported', s(r.signature_evidence)] : null, r.source_system ? ['Prior system', s(r.source_system)] : null, r.external_id ? ['ID in prior system', s(r.external_id)] : null, r.source_created ? ['Created in prior system', s(r.source_created)] : null, r.source_modified ? ['Last modified in prior system', s(r.source_modified)] : null, ['File', `${s(r.file_name)} (${formatBytes(Number(r.size))})`], ['Fingerprint', <Typography.Text key="f" code copyable={{ text: s(r.sha256) }}>{s(r.sha256).slice(0, 10)}</Typography.Text>], r.reviewed_by_name ? ['Reviewed by', `${s(r.reviewed_by_name)}, ${formatDateTime(s(r.reviewed_at))}`] : null, r.amends_id ? ['Amends', <Link key="a" to={`${PATH}/${s(r.amends_id)}`}>{s(r._labels?.amends_id) || 'Original'}</Link>] : null]} /></Panel>
      </div>
    </Page>
  );
}
