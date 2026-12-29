// The prescribing work queue: what waits for approval, what is still to be sent, what failed, and what pharmacies ask.
// Precedents: the DoseSpot notification queues and the athenaOne clinical inbox.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Input, Skeleton, Space } from 'antd';
import { Narrow, States } from '../../platform/Views';
import { AccessView } from './PrescribersPage';
import { ReportsView } from './ReportsPage';
import { RxFrame, useRxView } from './Frame';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { Icon } from '../../ui/Icon';
import { Head, MoreActions, Nothing, Notice, Page } from '../../ui/Page';
import { ReasonDialog, RequestDialog, RxTable } from './parts';
import { RxDrawer } from './RxDrawer';
import { act, problem, type FormData, type RequestRow, type RxList } from './types';
import '../../styles/rx.css';

const TABS: Array<[string, string, string]> = [['approval', 'To approve', 'No prescriptions to approve'], ['drafts', 'Drafts', 'No drafts'], ['send', 'To send', 'No prescriptions to send'], ['failed', 'Failed', 'No failed prescriptions'], ['sent', 'Sent', 'No prescriptions'], ['canceled', 'Canceled', 'No canceled prescriptions'], ['requests', 'Pharmacy requests', 'No pharmacy requests']];

/** The page shows the view that is asked for (`?view=`). */
export function PrescriptionsPage() {
  const { view, closed } = useRxView();
  return view === 'access' ? <AccessView /> : view === 'reports' ? <ReportsView /> : view ? <Queue /> : <Page cards parts><Head title="Prescriptions" /><Nothing title={`Your role cannot open ${closed ?? 'prescriptions'}`} /></Page>;
}

function Queue() {
  const { can, option } = useMeta(); const navigate = useNavigate(); const { message } = App.useApp(); const [params] = useSearchParams();
  const tab = TABS.some(([k]) => k === params.get('tab')) ? params.get('tab')! : 'approval';
  const [mine, setMine] = useState(false); const [find, setFind] = useState(''); const [adding, setAdding] = useState(false); const [recording, setRecording] = useState(false); const [denying, setDenying] = useState<RequestRow | null>(null);
  const q = useQuery({ queryKey: ['rx', 'list', tab, mine, find], queryFn: () => act<RxList>('list_prescriptions', { tab: tab === 'requests' ? 'approval' : tab, mine, search: find.trim() || null }), placeholderData: (old) => old });
  const requests = useQuery({ queryKey: ['rx', 'requests'], queryFn: () => act<{ rows: RequestRow[] }>('list_pharmacy_requests'), enabled: tab === 'requests' });
  const d = q.data;
  const choices = useQuery({ queryKey: ['rx', 'form', undefined], queryFn: () => act<FormData>('get_prescription_form'), enabled: recording });
  const answer = async (r: RequestRow, replacing: boolean) => { try { const out = await act<{ record: { id: string } }>('answer_pharmacy_request', { request_id: r.id, replacing }); navigate(`/prescriptions/${out.record.id}`); } catch (e) { void message.error(problem(e)); } };
  if (q.error && !d) return <RxFrame><Nothing title="Prescriptions could not be loaded" action={<Button onClick={() => void q.refetch()}>Try again</Button>}>{problem(q.error)}</Nothing></RxFrame>;
  const links = [
    { key: 'pharmacies', label: <Link to="/prescriptions/pharmacies">Pharmacies</Link> },
    ...(can('setup.agency') ? [{ key: 'settings', label: <Link to="/admin/prescribing">Prescribing settings</Link> }] : []),
  ];
  const starts = Boolean(d?.on && d.can_prepare);
  return (
    <RxFrame actions={<><MoreActions items={links} />{starts && <Button type="primary" onClick={() => (tab === 'requests' ? setRecording(true) : setAdding(true))}>{tab === 'requests' ? 'Record request' : 'New prescription'}</Button>}</>}
      between={<States value={tab} options={TABS.map(([key, label]) => ({ value: key, label, count: d?.counts[key], late: key === 'failed' }))} />}
      notice={d && <Notice of={[!d.on && { tone: 'info', title: d.problem ?? 'Prescribing is off for this agency.', action: can('setup.agency') ? <Button onClick={() => navigate('/admin/prescribing')}>Prescribing settings</Button> : undefined }]} />}>
      {!d ? <Skeleton active /> : <>
        {tab !== 'requests' && <div className="ss-list-toolbar"><Input className="ss-list-search" prefix={<Icon name="search" />} allowClear placeholder="Medication or number" aria-label="Search prescriptions" value={find} onChange={(e) => setFind(e.target.value)} /><Narrow label="Whose" value={mine ? 'mine' : 'all'} onChange={(v) => setMine(v === 'mine')} options={[{ value: 'all', label: 'All prescribers' }, { value: 'mine', label: 'My prescriptions' }]} /></div>}
        {tab !== 'requests' ? <RxTable rows={d.rows} loading={q.isLoading} empty={TABS.find(([k]) => k === tab)![2]} /> : <DataTable<RequestRow> className="pg-rows" rowKey="id" loading={requests.isLoading} dataSource={requests.data?.rows ?? []} opens={{ to: (r) => (r.result_id ? `/prescriptions/${String(r.result_id)}` : `/o/member/${String(r.member_id)}?tab=chart-health`) }} pagination={{ pageSize: 25, hideOnSinglePage: true }} cards={['Member', 'Request']} locale={{ emptyText: <Nothing sign="check" title="No pharmacy requests" /> }} columns={[
          { title: 'Medication', render: (_, r) => <strong>{r.medication || String(r.number)}</strong> },
          { title: 'Member', render: (_, r) => (r._labels as Record<string, string> | undefined)?.member_id ?? '' },
          { title: 'Request', render: (_, r) => `${option('rx_request_kind', r.kind)?.label}: ${String(r.message)}` },
          { title: 'Received', render: (_, r) => formatDate(r.received_on) },
          { title: 'Prescriber', dataIndex: 'prescriber' },
          { title: 'Actions', align: 'right' as const, render: (_, r) => (d.on && (r.can_prepare || r.can_answer) ? <Space wrap>
            {r.result_id ? <Button onClick={() => navigate(`/prescriptions/${String(r.result_id)}`)}>Open prescription</Button> : <><Button onClick={() => void answer(r, false)}>{r.can_answer ? 'Approve' : 'Prepare renewal'}</Button><MoreActions items={[{ key: 'replace', label: 'Replace', onClick: () => void answer(r, true) }, ...(r.can_answer ? [{ key: 'deny', label: 'Deny', danger: true, onClick: () => setDenying(r) }] : [])]} /></>}
          </Space> : null) },
        ]} />}
      </>}
      {adding && <RxDrawer onClose={() => setAdding(false)} onSaved={(id) => navigate(`/prescriptions/${id}`)} />}
      {recording && choices.data && <RequestDialog prescribers={choices.data.prescribers} onClose={() => setRecording(false)} />}
      {denying && <ReasonDialog title={`Deny request ${String(denying.number)}`} ok="Deny request" danger onClose={() => setDenying(null)} run={(v) => act('deny_pharmacy_request', { request_id: denying.id, reason: v.reason })} />}
    </RxFrame>
  );
}
