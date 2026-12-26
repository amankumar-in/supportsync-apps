// The notes work list: my drafts, what waits for my co-signature, every note, a supervisor's view by author, billing's coding
// queue and a therapist's own psychotherapy notes. One table a tab. Precedent: Epic's In Basket and unsigned-note list.
import { later } from '../../../lib/ahead';
import { Badge, Button, Input, Popover, Select, Tabs } from 'antd';
import dayjs from 'dayjs';
import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { DATE_FORMATS } from '../../../lib/dates-input';
import { agencyDay } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { useRecords } from '../../../lib/records';
import type { Filter } from '../../../lib/types';
import { DataTable } from '../../../platform/DataTable';
import { LookupInput } from '../../../platform/FieldInput';
import { DatePicker } from '../../../platform/pickers';
import { Icon } from '../../../ui/Icon';
import { Count, Head, MoreActions, Nothing, Page } from '../../../ui/Page';
import { useSize } from '../../../ui/size';
import { useClinical } from '../api';
import { CodingTab } from './CodingTab';
import { NOT_IN_CHART, type NoteRow, type UnsignedView } from './data';
import { FavoritePicks } from './FavoritePicks';
import { NoteList, PersonFilter, PickFilter, rowFromNote, rowFromUnsigned } from './NoteList';
import { PsychotherapyTab } from './PsychotherapyTab';
import { AskAdmin } from '../../../platform/denied';
import '../../../styles/notes.css';

const STATUSES = [{ value: 'draft', label: 'Draft' }, { value: 'pending_cosign', label: 'Pending co-signature' }, { value: 'signed', label: 'Signed' }, { value: 'amended', label: 'Amended' }, { value: 'superseded', label: 'Superseded' }, { value: 'entered_in_error', label: 'Entered in error' }];
const failed = (retry: () => void) => <Nothing title="Could not load notes" action={<Button onClick={retry}>Try again</Button>} />;

function AllNotes() {
  const [q, setQ] = useState(''); const [memberId, setMemberId] = useState<string | null>(null); const [type, setType] = useState<string | null>(null);
  const [authorId, setAuthorId] = useState<string | null>(null); const [status, setStatus] = useState<string | null>(null); const [billable, setBillable] = useState<string | null>(null);
  const [range, setRange] = useState<[string, string] | null>(null); const [page, setPage] = useState(1);
  const filters = useMemo<Filter[]>(() => [
    ...(memberId ? [{ field: 'member_id', op: 'eq' as const, value: memberId }] : []),
    ...(type ? [{ field: 'type', op: 'eq' as const, value: type }] : []),
    ...(authorId ? [{ field: 'author_id', op: 'eq' as const, value: authorId }] : []),
    status ? { field: 'status', op: 'eq' as const, value: status } : { field: 'status', op: 'not_in' as const, value: NOT_IN_CHART },
    ...(billable ? [{ field: 'billable', op: 'eq' as const, value: billable === 'yes' }] : []),
    ...(range ? [{ field: 'service_date', op: 'between' as const, value: range }] : []),
  ], [memberId, type, authorId, status, billable, range]);
  const notes = useRecords('note', { q: q.trim() || undefined, filters, sort: [{ field: 'service_date', dir: 'desc' }], page, pageSize: 25 });
  const folded = [memberId, authorId, billable, range].filter(Boolean).length; const active = folded || type || status || q.trim();
  const set = <T,>(f: (v: T) => void) => (v: T) => { f(v); setPage(1); };
  const clear = () => { setQ(''); setMemberId(null); setType(null); setAuthorId(null); setStatus(null); setBillable(null); setRange(null); setPage(1); };
  return (
    <>
      <div className="nt-bar">
        <Input className="nt-search" prefix={<Icon name="search" />} allowClear placeholder="Search notes" aria-label="Search notes" value={q} onChange={(e) => set(setQ)(e.target.value)} />
        <PickFilter list="note_type" placeholder="Note type" value={type} onChange={set(setType)} />
        <Select className="cln-filter" allowClear placeholder="Status" aria-label="Status" value={status ?? undefined} onChange={(v) => set(setStatus)(v ?? null)} options={STATUSES} />
        <Popover trigger="click" placement="bottomLeft" content={(
          <div className="nt-more-filters">
            <LookupInput key={memberId ?? 'any'} object="member" placeholder="Member" value={memberId ?? undefined} onChange={(v) => set(setMemberId)(v ?? null)} />
            <PersonFilter placeholder="Author" value={authorId} onChange={set(setAuthorId)} />
            <Select allowClear placeholder="Billable" aria-label="Billable" value={billable ?? undefined} onChange={(v) => set(setBillable)(v ?? null)} options={[{ value: 'yes', label: 'Billable' }, { value: 'no', label: 'Not billable' }]} />
            <DatePicker.RangePicker format={DATE_FORMATS} aria-label="Date of service" value={range ? [dayjs(range[0]), dayjs(range[1])] : null} onChange={(dates) => set(setRange)(dates?.[0] && dates[1] ? [dates[0].format('YYYY-MM-DD'), dates[1].format('YYYY-MM-DD')] : null)} presets={[{ label: 'Last 7 days', value: [agencyDay().subtract(6, 'day'), agencyDay()] }, { label: 'Last 30 days', value: [agencyDay().subtract(29, 'day'), agencyDay()] }, { label: 'This month', value: [agencyDay().startOf('month'), agencyDay()] }]} />
          </div>
        )}>
          <Badge count={folded}><Button type="text" icon={<Icon name="filter" />}>Filter</Button></Badge>
        </Popover>
        {active ? <Button type="link" onClick={clear}>Clear filters</Button> : null}
      </div>
      {notes.error ? failed(() => void notes.refetch())
        : <NoteList rows={(notes.data?.records as NoteRow[] | undefined ?? []).map(rowFromNote)} loading={notes.isFetching} empty={<Nothing title="No notes" />} pagination={(notes.data?.total ?? 0) > 25 ? { current: page, pageSize: 25, total: notes.data?.total ?? 0, showSizeChanger: false } : false} onChange={(p) => setPage(p.current ?? 1)} />}
    </>
  );
}

function ByAuthor() {
  const all = useClinical<UnsignedView>(['notes-unsigned', 'all'], '/notes/unsigned?scope=all');
  const [author, setAuthor] = useState<{ id: string; name: string } | null>(null);
  if (all.error) return failed(() => void all.refetch());
  if (author) {
    return (
      <>
        <div className="nt-bar"><Button icon={<Icon name="back" />} onClick={() => setAuthor(null)}>All authors</Button><strong>{author.name}</strong></div>
        <NoteList rows={(all.data?.notes ?? []).filter((n) => n.author_id === author.id).map(rowFromUnsigned)} loading={all.isLoading} showAuthor={false} empty={<Nothing title="No unsigned notes" />} />
      </>
    );
  }
  const rows = all.data?.byAuthor ?? [];
  if (!all.isLoading && !rows.length) return <Nothing title="No unsigned notes" />;
  return (
    <DataTable opens={{ run: (row) => setAuthor({ id: row.author_id, name: row.author_name }) }} rowKey="author_id" size="middle" loading={all.isLoading} pagination={false} dataSource={rows} scroll={{ x: 'max-content' }}
      columns={[
        { title: 'Author', key: 'name', render: (_, row) => <strong>{row.author_name}</strong> },
        { title: 'Drafts', dataIndex: 'drafts', align: 'right' as const }, { title: 'Overdue', dataIndex: 'overdue', align: 'right' as const },
        { title: 'To co-sign', dataIndex: 'pending_cosign', align: 'right' as const },
      ]} />
  );
}

const GroupSessions = later(() => import('./GroupSessionsPage'), 'GroupSessions'); const Dictations = later(() => import('../../visits/Dictations'), 'Dictations');
export function NotesPage() {
  const { meta, can } = useMeta(); const navigate = useNavigate(); const phone = useSize() === 'phone';
  const [params, setParams] = useSearchParams();
  const sees = can('note.view'); const supervisor = sees && can('notes.cosign'); const writes = can('note.create');
  const mine = useClinical<UnsignedView>(['notes-unsigned', 'mine'], sees ? '/notes/unsigned?scope=mine' : null);
  const everyone = useClinical<UnsignedView>(['notes-unsigned', 'all'], supervisor ? '/notes/unsigned?scope=all' : null);
  const [picks, setPicks] = useState(false); const [writing, setWriting] = useState(false);
  const drafts = (mine.data?.notes ?? []).filter((n) => n.status === 'draft');
  const forMe = (everyone.data?.notes ?? []).filter((n) => n.status === 'pending_cosign' && n.author_id !== meta.user.id && (!n.cosigner_id || n.cosigner_id === meta.user.id));
  const count = (n: number) => (n ? <Count n={n} /> : null);
  const tabs = [
    ...(sees ? [{ key: 'drafts', label: <span>My drafts {count(drafts.length)}</span>, children: mine.error ? failed(() => void mine.refetch()) : <NoteList rows={drafts.map(rowFromUnsigned)} loading={mine.isLoading} showAuthor={false} empty={<Nothing title="No drafts" />} /> }] : []),
    ...(supervisor ? [{ key: 'cosign', label: <span>To co-sign {count(forMe.length)}</span>, children: everyone.error ? failed(() => void everyone.refetch()) : <NoteList rows={forMe.map(rowFromUnsigned)} loading={everyone.isLoading} empty={<Nothing title="No notes to co-sign" />} /> }] : []),
    ...(sees ? [{ key: 'all', label: 'All notes', children: <AllNotes /> }] : []),
    ...(supervisor ? [{ key: 'authors', label: 'By author', children: <ByAuthor /> }] : []),
    ...(can('billing.submit') ? [{ key: 'code', label: 'To code', children: <CodingTab /> }] : []),
    // Group sessions and dictations are notes in the making: views here, where they were pages of their own.
    ...(can('group_session.view') ? [{ key: 'groups', label: 'Group sessions', children: <GroupSessions /> }] : []),
    ...(can('note.create') && !(meta.off ?? []).includes('/dictations') ? [{ key: 'dictations', label: 'Dictations', children: <Dictations /> }] : []),
    ...(can('notes.psychotherapy') ? [{ key: 'psychotherapy', label: 'Psychotherapy', children: <PsychotherapyTab writing={writing} onClose={() => setWriting(false)} /> }] : []),
  ];
  const tab = tabs.find((t) => t.key === params.get('tab'))?.key ?? tabs[0]?.key;
  const psychotherapy = tab === 'psychotherapy';
  const items = [
    ...(writes && phone ? [{ key: 'quick', label: 'Quick note', onClick: () => void navigate('/notes/new?quick=1') }] : []),
    ...(writes ? [{ key: 'group', label: 'New group session', onClick: () => void navigate('/notes/groups/new') }] : []),
    ...(sees ? [{ key: 'picks', label: 'Favorite picks', onClick: () => setPicks(true) }, { key: 'phrases', label: 'Text phrases', onClick: () => void navigate('/settings/phrases') }] : []),
    ...(can('setup.customize') ? [{ key: 'settings', label: 'Note settings', onClick: () => void navigate('/notes/settings') }] : []),
  ];
  return (
    <Page>
      <Head title="Notes" actions={(
        <>
          <MoreActions items={items} />
          {psychotherapy ? <Button type="primary" onClick={() => setWriting(true)}>New psychotherapy note</Button>
            : writes ? <Button type="primary" onClick={() => void navigate('/notes/new')}>New note</Button> : null}
        </>
      )} />
      {picks && <FavoritePicks onClose={() => setPicks(false)} />}
      {tabs.length ? <Tabs activeKey={tab} onChange={(key) => setParams(key === tabs[0]!.key ? {} : { tab: key }, { replace: true })} className="ss-view-tabs" destroyOnHidden items={tabs} />
        : <Nothing title="Access denied">Your role does not open notes. <AskAdmin /></Nothing>}
    </Page>
  );
}
