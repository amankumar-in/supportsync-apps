// Signed notes and documents from the system the agency used before, exactly as they were. Read, print and download; never edited or signed here.
// Precedent: legacy archive viewers beside an EHR (Harmony Healthcare IT, MediQuant).
import { historyItem } from '../../platform/FieldValue';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Checkbox, Dropdown, Input, Select, Space, Typography } from 'antd';
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { api } from '../../lib/api';
import { formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { act } from '../cards/data';
import { Facts, Loadable, LoadError, MemberLink, PageHead, PickTag } from '../clinical/shared';
import { fetchBytes, formatBytes, previewKind, saveBytes } from '../documents/api';
import { errorText } from '../imports/data';
import { useSensitiveTags } from '../../platform/SensitiveTags';
import { OrRestricted } from '../security/RestrictedRecords';
import { FileView } from './FileView';
import { Head, MoreActions, Page, Status as Tag } from '../../ui/Page';
import { Icon } from '../../ui/Icon';

const PATH = '/documents/prior-system'; const s = (v: unknown) => (v === null || v === undefined ? '' : String(v));
const Signed = ({ r }: { r: RecordRow }) => (r.signed ? <Tag tone="good">Signed in prior system</Tag> : <Tag tone="none">Not signed</Tag>);
export function PriorList({ memberId }: { memberId?: string }) {
  const { picklist, can } = useMeta(); const [q, setQ] = useState(''); const [type, setType] = useState<string | null>(null); const [review, setReview] = useState(false); const [page, setPage] = useState(1); const list = useQuery({ queryKey: ['prior-records', memberId, q, type, review, page], queryFn: () => act<{ records: RecordRow[]; total: number; in_text: boolean }>('list_prior_records', { member_id: memberId ?? null, q: q || null, type, needs_review: review || undefined, page }) }); if (list.error) return <LoadError error={list.error} onRetry={() => void list.refetch()} />;
  return (
    <>
      <div className="im-bar"><Input.Search allowClear className="im-filter" placeholder="Search records" aria-label="Search records" onSearch={(v) => { setQ(v.trim()); setPage(1); }} /><Select allowClear className="im-match" placeholder="Type" aria-label="Type" value={type} onChange={(v) => { setType(v ?? null); setPage(1); }} options={(picklist('legacy_record_type')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} />{can('consent.edit') && <Checkbox checked={review} onChange={(e) => { setReview(e.target.checked); setPage(1); }}>Needs review</Checkbox>}</div>
      <DataTable<RecordRow> rowKey="id" loading={list.isLoading} dataSource={list.data?.records ?? []} opens={{ to: (r) => `${PATH}/${r.id}` }} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No records' }} pagination={{ current: page, pageSize: 50, total: list.data?.total ?? 0, hideOnSinglePage: true, showSizeChanger: false, onChange: setPage }} columns={[
        { title: 'Title', render: (_, r) => <><strong>{s(r.title)}</strong>{r.needs_review ? <> <Tag tone="warn">Needs review</Tag></> : null}{r.restricted ? <> <Tag tone="bad">Restricted</Tag></> : null}</> }, { title: 'Type', render: (_, r) => <PickTag list="legacy_record_type" value={r.type} /> }, ...(memberId ? [] : [{ title: 'Member', key: 'm', render: (_: unknown, r: RecordRow) => <MemberLink id={s(r.member_id)} name={r._labels?.member_id} /> }]), { title: 'Service date', render: (_, r) => formatDate(s(r.service_date)) }, { title: 'Author', render: (_, r) => s(r.author_name) }, { title: 'Signature', render: (_, r) => <Signed r={r} /> },
      ]} />
    </>
  );
}
export function PriorRecordsPage() { return <Page><Head title="Prior system records" /><PriorList /></Page>; }
export function PriorRecordPage() {
  const { id = '' } = useParams(); const navigate = useNavigate(); const { can } = useMeta(); const client = useQueryClient(); const { message } = App.useApp(); const [checked, setChecked] = useState<{ ok: boolean } | null>(null); const [busy, setBusy] = useState(false); const q = useQuery({ queryKey: ['prior-record', id], queryFn: () => api<RecordRow>(`/api/o/legacy_record/${id}`) }); const path = `/api/prior-records/${id}/file`;
  const run = async (fn: () => Promise<void>) => { setBusy(true); try { await fn(); } catch (e) { void message.error(errorText(e)); } finally { setBusy(false); } };
  const print = () => run(async () => { const f = await fetchBytes(`${path}?use=print`); const url = URL.createObjectURL(new Blob([f.data], { type: f.type })); const frame = document.createElement('iframe'); frame.className = 'dx-print-frame'; frame.src = url; frame.onload = () => { frame.contentWindow?.focus(); frame.contentWindow?.print(); setTimeout(() => { frame.remove(); URL.revokeObjectURL(url); }, 60_000); }; document.body.appendChild(frame); });
  const sensitive = useSensitiveTags('legacy_record', q.data ? { id, memberId: q.data.member_id, tags: q.data.sensitive_tags } : null);
  if (q.error) return <OrRestricted object="legacy_record" id={id} status={q.error}><LoadError page error={q.error} onRetry={() => void q.refetch()} /></OrRestricted>;
  return (
    <Page>{sensitive.dialog}<Loadable query={q}>{(r) => <>
      <PageHead title={s(r.title)} kind="Prior system record" back={() => navigate(-1)} tags={<Space size={4}><Signed r={r} />{r.restricted ? <Tag tone="bad">Restricted</Tag> : null}</Space>} extra={<Space wrap><MoreActions items={[historyItem('legacy_record', id)]} /><Button icon={<Icon name="shield" />} loading={busy} onClick={() => void run(async () => setChecked(await act<{ ok: boolean }>('verify_prior_original', { record_id: id })))}>Verify original</Button>{['pdf', 'image', 'text'].includes(previewKind({ mime: s(r.mime) })) && <Button icon={<Icon name="print" />} onClick={() => void print()}>Print</Button>}<Button icon={<Icon name="download" />} onClick={() => void run(async () => { const f = await fetchBytes(`${path}?use=download`); saveBytes(f.data, f.type, s(r.file_name) || f.name); })}>Download</Button>{Boolean(r.needs_review) && can('consent.edit') && <Button type="primary" loading={busy} onClick={() => void run(async () => { await act('review_prior_record', { record_id: id }); await client.invalidateQueries({ queryKey: ['prior-record', id] }); void client.invalidateQueries({ queryKey: ['prior-records'] }); })}>Mark reviewed</Button>}{sensitive.items.length > 0 && <Dropdown trigger={['click']} menu={{ items: sensitive.items }}><Button aria-label="More actions" icon={<Icon name="more" />} /></Dropdown>}</Space>} />
      {checked && <Alert type={checked.ok ? 'success' : 'error'} showIcon closable className="ss-gap-bottom" title={checked.ok ? 'The original file is unchanged.' : 'The original file has been changed.'} />}
      <Facts columns={4} items={[{ label: 'Member', value: r.member_id ? <MemberLink id={s(r.member_id)} name={r._labels?.member_id} /> : null }, { label: 'Type', value: <PickTag list="legacy_record_type" value={r.type} /> }, { label: 'Service date', value: formatDate(s(r.service_date)) }, { label: 'Author', value: s(r.author_name) }, { label: 'Signed', value: s(r.signed_on) }, { label: 'Signature as exported', value: s(r.signature_evidence) }, { label: 'Prior system', value: s(r.source_system) }, { label: 'ID in prior system', value: s(r.external_id) }, { label: 'Created in prior system', value: s(r.source_created) }, { label: 'Last modified in prior system', value: s(r.source_modified) }, { label: 'File', value: `${s(r.file_name)} (${formatBytes(Number(r.size))})` }, { label: 'Fingerprint', value: <Typography.Text code copyable={{ text: s(r.sha256) }}>{s(r.sha256).slice(0, 10)}</Typography.Text> }, r.reviewed_by_name ? { label: 'Reviewed by', value: `${s(r.reviewed_by_name)}, ${formatDateTime(s(r.reviewed_at))}` } : null, r.amends_id ? { label: 'Amends', value: <a href={`${PATH}/${s(r.amends_id)}`} onClick={(e) => { e.preventDefault(); navigate(`${PATH}/${s(r.amends_id)}`); }}>{s(r._labels?.amends_id) || 'Original'}</a> } : null]} />
      <div className="ss-gap-top"><FileView path={`${path}?use=view`} mime={s(r.mime)} /></div>
    </>}</Loadable></Page>
  );
}
