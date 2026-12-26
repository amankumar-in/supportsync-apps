// The signing inbox: what needs my signature, what I am waiting on, drafts and what is finished. Precedent: the DocuSign inbox.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Input, Select, Skeleton, Tabs, type TableColumnsType } from 'antd';
import dayjs from 'dayjs';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { api } from '../../../lib/api';
import { agencyToday, formatDate } from '../../../lib/format';
import { useSize } from '../../../ui/size';
import { useMeta } from '../../../lib/meta';
import { DataTable } from '../../../platform/DataTable';
import { LookupInput } from '../../../platform/FieldInput';
import { Icon } from '../../../ui/Icon';
import { Count, Head, MoreActions, Nothing, Page, Status } from '../../../ui/Page';
import { errorText } from '../api';
import { MySignature, RequestStatus } from './parts';
import { SigningReport } from './ReportsPage';
import { SignDrawer } from './SignDrawer';
import { SendManyDrawer, SettingsDrawer } from './SigningDialogs';
import { StartSigningButton } from './StartSigning';
import type { Inbox, InboxRow } from './types';
import '../../../styles/documents-sign.css';

const TABS = [['mine', 'Needs my signature'], ['waiting', 'Waiting for others'], ['drafts', 'Drafts'], ['completed', 'Completed'], ['all', 'All']] as const;
type Tab = (typeof TABS)[number][0];

export function SigningInboxPage() {
  const { can, personName, picklist } = useMeta();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ['esign-inbox'], queryFn: () => api<Inbox>('/api/esign/inbox'), refetchInterval: 60_000 });
  const [search, setSearch] = useState('');
  const [member, setMember] = useState<string | null>(null);
  const [basis, setBasis] = useState<string | null>(null);
  const [opening, setOpening] = useState<string | null>(null);
  const [panel, setPanel] = useState<'many' | 'settings' | 'signature' | null>(params.get('panel') === 'signature' ? 'signature' : null);
  const phone = useSize() === 'phone';

  const all: InboxRow[] = data ? [...new Map([...data.waiting, ...data.drafts, ...data.completed, ...data.closed, ...data.mine].map((r) => [r.id, r])).values()] : [];
  const rows: Record<Tab, InboxRow[]> = { mine: data?.mine ?? [], waiting: data?.waiting ?? [], drafts: data?.drafts ?? [], completed: data?.completed ?? [], all };
  const q = search.trim().toLowerCase();
  const match = (list: InboxRow[]) => list.filter((r) => (!member || r.member_id === member) && (!basis || (r.consent_basis ?? 'not_recorded') === basis) && (!q || `${r.number} ${r.title} ${r.member_name ?? ''} ${(r.waiting_on ?? []).join(' ')} ${(r.signers ?? []).map((s) => s.name).join(' ')}`.toLowerCase().includes(q)));
  const asked = params.get('tab') as Tab | null;
  const report = params.get('tab') === 'reports';
  const tab: Tab = asked && asked in rows ? asked : data && !data.mine.length && data.waiting.length ? 'waiting' : 'mine';
  // One solid button on the page: the request of mine that runs out first.
  const next = [...rows.mine].filter((r) => r.my_turn && r.my_role !== 'editor').sort((a, b) => String(a.expires_at ?? '9').localeCompare(String(b.expires_at ?? '9')))[0]?.id;
  const [signing, setSigning] = useState<{ url: string; title: string } | null>(null);
  const sign = async (row: InboxRow) => {
    setOpening(row.id);
    try { const link = await api<{ url: string }>(`/api/esign/requests/${row.id}/my-link`, { json: {} }); setSigning({ url: link.url, title: row.title }); }
    catch (e) { message.error(errorText(e)); } finally { setOpening(null); }
  };

  // Whose it is comes first, then what it is.
  const whose = (r: InboxRow) => r.member_name || (r.signers ?? []).map((s) => s.name).join(', ') || r.title;
  const name: TableColumnsType<InboxRow>[number] = { title: 'Name', key: 'title', render: (_, r) => <div className="sg-name"><b>{whose(r)}</b><small>{whose(r) === r.title ? r.number : `${r.title} · ${r.number}`}</small></div> };
  const people: TableColumnsType<InboxRow>[number] = { title: 'Waiting for', key: 'waiting', render: (_, r) => <>{(r.waiting_on ?? []).join(', ')}</> };
  const when = (title: string, key: 'sent_at' | 'expires_at' | 'completed_at'): TableColumnsType<InboxRow>[number] => ({ title, dataIndex: key, render: (v: string | null) => (v ? formatDate(v) : '') });
  const status: TableColumnsType<InboxRow>[number] = { title: 'Status', dataIndex: 'status', render: (v: string, r) => (r.nothing_went ? <Status tone="warn">Waiting, no message sent</Status> : <RequestStatus value={v} />) };
  const owner: TableColumnsType<InboxRow>[number] = { title: 'Sent by', dataIndex: 'owner_id', render: (v: string | null) => (v ? personName(v) : '') };
  const go: TableColumnsType<InboxRow>[number] = { title: '', key: 'go', align: 'right', render: (_, r) => (r.my_turn && r.my_role === 'editor' ? <Button onClick={() => void navigate(`/documents/signing/${r.id}`)}>Review and edit</Button> : r.my_turn ? <Button type={r.id === next ? 'primary' : 'default'} loading={opening === r.id} onClick={() => void sign(r)}>Review and sign</Button> : <span>Waiting for {(r.waiting_on ?? []).join(', ')}</span>) };
  const columns: Record<Tab, TableColumnsType<InboxRow>> = {
    mine: [name, when('Sent', 'sent_at'), when('Expires', 'expires_at'), go],
    waiting: [name, status, people, { title: 'Signed', dataIndex: 'progress' }, when('Sent', 'sent_at'), when('Expires', 'expires_at'), owner],
    drafts: [name, owner],
    completed: [name, when('Completed', 'completed_at'), owner],
    all: [name, status, when('Sent', 'sent_at'), owner],
  };
  const empty: Record<Tab, string> = { mine: 'Nothing to sign', waiting: 'No pending requests', drafts: 'No drafts', completed: 'No completed requests', all: 'No signature requests' };

  // On a phone a row is the name, its status and one quiet line. An end date is said only when it is close.
  const near = (r: InboxRow) => (r.expires_at && ['sent', 'viewed', 'partly_signed'].includes(r.status) && dayjs(r.expires_at).diff(agencyToday(), 'day') <= 7 ? `Expires ${formatDate(r.expires_at)}` : null);
  const line: TableColumnsType<InboxRow>[number] = {
    title: 'Name', key: 'title', render: (_, r) => (
      <div className="sg-name"><b>{whose(r)}</b>{whose(r) !== r.title && <small>{r.title}</small>}<span className="sg-line">{r.nothing_went ? <Status tone="warn">Waiting, no message sent</Status> : <RequestStatus value={r.status} />}<small>{[r.waiting_on?.length && `Waiting for ${r.waiting_on.join(', ')}`, r.sent_at && formatDate(r.completed_at ?? r.sent_at), near(r)].filter(Boolean).join(' · ') || r.number}</small></span></div>
    ),
  };
  return (
    <Page>
      <Head title="Signature requests" tab="Signature requests" actions={<>
        <MoreActions items={[
          ...(can('signature_request.create') ? [{ key: 'many', label: 'Send to many', onClick: () => setPanel('many') }] : []),
          ...(can('document_template.view') ? [{ key: 'templates', label: 'Templates', onClick: () => void navigate('/documents/templates') }] : []),
          { key: 'signature', label: 'My signature', onClick: () => setPanel('signature') },
          ...(can('setup.customize') ? [{ key: 'settings', label: 'Signing settings', onClick: () => setPanel('settings') }] : []),
        ]} />
        <StartSigningButton type={next ? 'default' : 'primary'}>Request signature</StartSigningButton>
      </>} />
      {error ? <Nothing title="Signature requests could not load" action={<Button onClick={() => void refetch()}>Try again</Button>}>{errorText(error)}</Nothing> : isLoading ? <Skeleton active paragraph={{ rows: 6 }} /> : (
        <>
          <Tabs activeKey={report ? 'reports' : tab} onChange={(t) => setParams({ tab: t }, { replace: true })} items={[...TABS.map(([key, label]) => ({ key: key as string, label: <>{label}<Count n={match(rows[key]).length} /></> })), { key: 'reports', label: 'Reports' }]} />
          {report ? <SigningReport /> : <>
          <div className="sg-filters l-flex l-wrap l-g8 l-mb12">
            <Input allowClear prefix={<Icon name="search" />} placeholder="Title, number, or person" aria-label="Search signature requests" value={search} onChange={(e) => setSearch(e.target.value)} />
            {can('member.view') && <LookupInput object="member" placeholder="Member" value={member ?? undefined} onChange={setMember} />}
            <Select allowClear placeholder="Consent basis" aria-label="Consent basis" value={basis ?? undefined} onChange={(v) => setBasis(v ?? null)} options={[...(picklist('consent_basis')?.options ?? []).map((o) => ({ value: o.value, label: o.label })), { value: 'not_recorded', label: 'Not recorded' }]} />
          </div>
          {match(rows[tab]).length ? (
            <DataTable<InboxRow> opens={{ to: (r) => `/documents/signing/${r.id}` }} rowKey="id" dataSource={match(rows[tab])} columns={phone ? [line, ...(tab === 'mine' ? [go] : [])] : columns[tab]} pagination={match(rows[tab]).length > 25 ? { pageSize: 25 } : false} />
          ) : <Nothing title={q || member || basis ? 'No results' : empty[tab]} />}
          </>}
        </>
      )}
      {panel === 'many' && <SendManyDrawer onClose={() => setPanel(null)} />}
      <SignDrawer url={signing?.url ?? null} title={signing?.title ?? ''} onClose={() => { setSigning(null); void refetch(); }} />
      {panel === 'settings' && <SettingsDrawer onClose={() => setPanel(null)} />}
      {panel === 'signature' && <MySignature onClose={() => setPanel(null)} />}
    </Page>
  );
}
