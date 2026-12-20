// Notes work list: my drafts, co-signatures waiting for me, notes returned to me, unsigned notes by age, and every note with filters.
import { PlusOutlined, SearchOutlined, TeamOutlined } from '@ant-design/icons';
import { Alert, Button, DatePicker, Input, Segmented, Select, Table, Tabs, Typography } from 'antd';
import dayjs from 'dayjs';
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useMeta } from '../../../lib/meta';
import { useRecords } from '../../../lib/records';
import type { Filter } from '../../../lib/types';
import { LookupInput } from '../../../platform/FieldInput';
import { errorText, useClinical } from '../api';
import { Blank, LoadError, PageHead, StatTile } from '../shared';
import type { NoteRow, UnsignedView } from './data';
import { NoteList, PersonFilter, PickFilter, rowFromNote, rowFromUnsigned } from './NoteList';

type TabKey = 'drafts' | 'cosign' | 'returned' | 'aging' | 'all';
const BUCKETS: Array<{ key: string; label: string }> = [{ key: 'all', label: 'All unsigned' }, { key: 'due_soon', label: 'Due soon' }, { key: 'overdue', label: 'Overdue' }, { key: 'overdue_7_days', label: 'Over 7 days' }, { key: 'overdue_30_days', label: 'Over 30 days' }];

function AllNotes() {
  const [q, setQ] = useState('');
  const [memberId, setMemberId] = useState<string | null>(null);
  const [type, setType] = useState<string | null>(null);
  const [authorId, setAuthorId] = useState<string | null>(null);
  const [status, setStatus] = useState<string[]>([]);
  const [billable, setBillable] = useState<string | null>(null);
  const [range, setRange] = useState<[string, string] | null>(null);
  const [page, setPage] = useState(1);
  const filters = useMemo<Filter[]>(() => [
    ...(memberId ? [{ field: 'member_id', op: 'eq' as const, value: memberId }] : []),
    ...(type ? [{ field: 'type', op: 'eq' as const, value: type }] : []),
    ...(authorId ? [{ field: 'author_id', op: 'eq' as const, value: authorId }] : []),
    ...(status.length ? [{ field: 'status', op: 'in' as const, value: status }] : []),
    ...(billable ? [{ field: 'billable', op: 'eq' as const, value: billable === 'yes' }] : []),
    ...(range ? [{ field: 'service_date', op: 'between' as const, value: range }] : []),
  ], [memberId, type, authorId, status, billable, range]);
  const notes = useRecords('note', { q: q.trim() || undefined, filters, sort: [{ field: 'service_date', dir: 'desc' }], page, pageSize: 25 });
  const active = filters.length > 0 || q.trim();
  const clear = () => { setQ(''); setMemberId(null); setType(null); setAuthorId(null); setStatus([]); setBillable(null); setRange(null); setPage(1); };
  return (
    <div>
      <div className="cl-toolbar cln-filters">
        <Input className="cl-toolbar-search" prefix={<SearchOutlined />} allowClear placeholder="Search the text of notes" aria-label="Search notes" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
        <div className="cln-filter"><LookupInput key={memberId ?? 'any'} object="member" placeholder="Any member" value={memberId ?? undefined} onChange={(v) => { setMemberId(v ?? null); setPage(1); }} /></div>
        <PickFilter list="note_type" placeholder="Any type" value={type} onChange={(v) => { setType(v); setPage(1); }} />
        <PersonFilter placeholder="Written by anyone" value={authorId} onChange={(v) => { setAuthorId(v); setPage(1); }} />
        <Select className="cln-filter" mode="multiple" allowClear maxTagCount="responsive" placeholder="Any status" aria-label="Status" value={status} onChange={(v) => { setStatus(v); setPage(1); }} options={[{ value: 'draft', label: 'Draft' }, { value: 'pending_cosign', label: 'Waiting for co-signature' }, { value: 'signed', label: 'Signed' }, { value: 'amended', label: 'Amended' }]} />
        <Select className="cln-filter-small" allowClear placeholder="Billable or not" aria-label="Billable" value={billable ?? undefined} onChange={(v) => { setBillable(v ?? null); setPage(1); }} options={[{ value: 'yes', label: 'Billable' }, { value: 'no', label: 'Not billable' }]} />
        <DatePicker.RangePicker className="cln-filter-range" format="MM/DD/YYYY" aria-label="Date of service" value={range ? [dayjs(range[0]), dayjs(range[1])] : null} onChange={(dates) => { setRange(dates?.[0] && dates[1] ? [dates[0].format('YYYY-MM-DD'), dates[1].format('YYYY-MM-DD')] : null); setPage(1); }} presets={[{ label: 'Last 7 days', value: [dayjs().subtract(6, 'day'), dayjs()] }, { label: 'Last 30 days', value: [dayjs().subtract(29, 'day'), dayjs()] }, { label: 'This month', value: [dayjs().startOf('month'), dayjs()] }]} />
        {active ? <Button type="link" onClick={clear}>Clear filters</Button> : null}
      </div>
      {notes.error
        ? <LoadError error={notes.error} onRetry={() => void notes.refetch()} />
        : <NoteList rows={(notes.data?.records as NoteRow[] | undefined ?? []).map(rowFromNote)} loading={notes.isFetching} empty={<Blank>{active ? 'No notes match these filters.' : 'No notes have been written yet.'}</Blank>} pagination={{ current: page, pageSize: 25, total: notes.data?.total ?? 0, showSizeChanger: false, showTotal: (total) => `${total} note${total === 1 ? '' : 's'}` }} onChange={(p) => setPage(p.current ?? 1)} />}
    </div>
  );
}

export function NotesPage() {
  const { meta, can } = useMeta();
  const [params, setParams] = useSearchParams();
  const supervisor = can('notes.cosign');
  const tab = (params.get('tab') as TabKey) ?? 'drafts';
  const setTab = (key: string) => setParams(key === 'drafts' ? {} : { tab: key }, { replace: true });
  const [scope, setScope] = useState<'mine' | 'team' | 'all'>('mine');
  const [bucket, setBucket] = useState('all');
  const [author, setAuthor] = useState<string | null>(null);
  const mine = useClinical<UnsignedView>(['notes-unsigned', 'mine'], '/notes/unsigned?scope=mine');
  const everyone = useClinical<UnsignedView>(['notes-unsigned', 'all'], supervisor ? '/notes/unsigned?scope=all' : null);
  const aging = useClinical<UnsignedView>(['notes-unsigned', scope], scope === 'mine' || !supervisor ? null : `/notes/unsigned?scope=${scope}`);
  const agingData = scope === 'mine' ? mine.data : aging.data;

  const myDrafts = (mine.data?.notes ?? []).filter((n) => n.status === 'draft');
  const mySent = (mine.data?.notes ?? []).filter((n) => n.status === 'pending_cosign');
  const returned = myDrafts.filter((n) => n.returned_at);
  const forMe = (everyone.data?.notes ?? []).filter((n) => n.status === 'pending_cosign' && n.author_id !== meta.user.id && (!n.cosigner_id || n.cosigner_id === meta.user.id));
  const counts = mine.data?.counts ?? {};
  const overdue = (counts.overdue ?? 0) + (counts.overdue_7_days ?? 0) + (counts.overdue_30_days ?? 0);
  const agingRows = (agingData?.notes ?? []).filter((n) => n.status === 'draft' && (bucket === 'all' || n.aging?.bucket === bucket) && (!author || n.author_id === author));

  const badge = (n: number) => (n ? <span className="cln-count">{n}</span> : null);
  return (
    <div className="ss-page">
      <PageHead
        title="Notes" sub="Write, sign and co-sign notes. Drafts save by themselves."
        extra={can('note.create') ? (
          <>
            <Link to="/notes/groups/new"><Button icon={<TeamOutlined />}>New group session</Button></Link>
            <Link to="/notes/new"><Button type="primary" icon={<PlusOutlined />}>New note</Button></Link>
          </>
        ) : undefined}
      />
      {mine.error ? <div className="ss-gap-bottom"><Alert type="error" showIcon title={errorText(mine.error)} /></div> : (
        <div className="cl-tiles">
          <StatTile label="My drafts" value={mine.isLoading ? '…' : myDrafts.length} onClick={() => setTab('drafts')} active={tab === 'drafts'} />
          <StatTile label="Due soon" value={mine.isLoading ? '…' : counts.due_soon ?? 0} tone={counts.due_soon ? 'warn' : undefined} hint={mine.data ? `Sign within ${mine.data.signDueHours} hours of the service` : undefined} onClick={() => { setScope('mine'); setBucket('due_soon'); setTab('aging'); }} />
          <StatTile label="Overdue" value={mine.isLoading ? '…' : overdue} tone={overdue ? 'bad' : 'good'} onClick={() => { setScope('mine'); setBucket('overdue'); setTab('aging'); }} />
          <StatTile label="Returned to me" value={mine.isLoading ? '…' : returned.length} tone={returned.length ? 'warn' : undefined} onClick={() => setTab('returned')} active={tab === 'returned'} />
          <StatTile label="Mine, waiting for a co-signer" value={mine.isLoading ? '…' : mySent.length} hint="Not final until co-signed" />
          {supervisor && <StatTile label="Waiting for my co-signature" value={everyone.isLoading ? '…' : forMe.length} tone={forMe.length ? 'warn' : undefined} onClick={() => setTab('cosign')} active={tab === 'cosign'} />}
        </div>
      )}
      <Tabs
        activeKey={tab} onChange={setTab} className="ss-view-tabs" destroyOnHidden
        items={[
          {
            key: 'drafts', label: <span>My drafts {badge(myDrafts.length)}</span>,
            children: (
              <div className="cl-stack">
                <NoteList rows={myDrafts.map(rowFromUnsigned)} loading={mine.isLoading} showAuthor={false} showDue empty={<Blank action={can('note.create') ? <Link to="/notes/new"><Button type="primary">Write a note</Button></Link> : undefined}>You have no drafts. Every note you started is signed.</Blank>} />
                {mySent.length > 0 && <div><Typography.Title level={5}>Signed by me, waiting for a co-signer</Typography.Title><NoteList rows={mySent.map(rowFromUnsigned)} showAuthor={false} showDue /></div>}
              </div>
            ),
          },
          ...(supervisor ? [{
            key: 'cosign', label: <span>Waiting for my co-signature {badge(forMe.length)}</span>,
            children: everyone.error ? <LoadError error={everyone.error} onRetry={() => void everyone.refetch()} /> : <NoteList rows={forMe.map(rowFromUnsigned)} loading={everyone.isLoading} showDue empty={<Blank>Nothing is waiting for your co-signature.</Blank>} />,
          }] : []),
          { key: 'returned', label: <span>Returned to me {badge(returned.length)}</span>, children: <NoteList rows={returned.map(rowFromUnsigned)} loading={mine.isLoading} showAuthor={false} showDue empty={<Blank>No notes have been returned to you.</Blank>} /> },
          {
            key: 'aging', label: 'Unsigned and aging',
            children: (
              <div className="cl-stack-sm">
                <div className="cl-toolbar">
                  {supervisor && <Segmented value={scope} onChange={(v) => { setScope(v as typeof scope); setAuthor(null); }} options={[{ value: 'mine', label: 'Mine' }, { value: 'team', label: 'My team' }, { value: 'all', label: 'Everyone' }]} />}
                  <Select className="cln-filter" aria-label="How late" value={bucket} onChange={setBucket} options={BUCKETS.map((b) => ({ value: b.key, label: `${b.label}${b.key !== 'all' && agingData ? ` (${agingData.counts[b.key] ?? 0})` : ''}` }))} />
                  {author && <Button type="link" onClick={() => setAuthor(null)}>Show all staff</Button>}
                </div>
                {agingData && <Typography.Text type="secondary">Your agency asks for notes to be signed within {agingData.signDueHours} hours of the service. This is the agency’s own setting.</Typography.Text>}
                {scope !== 'mine' && agingData && agingData.byAuthor.length > 0 && (
                  <div className="cl-table">
                    <Table
                      size="small" rowKey="author_id" pagination={false} dataSource={agingData.byAuthor} scroll={{ x: 'max-content' }}
                      columns={[
                        { title: 'Staff member', key: 'name', render: (_, row) => <Button type="link" className="cln-link-button" onClick={() => setAuthor(row.author_id)}>{row.author_name}</Button> },
                        { title: 'Drafts', dataIndex: 'drafts', align: 'right' as const }, { title: 'Overdue', dataIndex: 'overdue', align: 'right' as const, render: (v: number) => <span className={v ? 'cln-aging-bad' : undefined}>{v}</span> },
                        { title: 'Waiting for co-signature', dataIndex: 'pending_cosign', align: 'right' as const },
                      ]}
                    />
                  </div>
                )}
                {(scope === 'mine' ? mine.error : aging.error)
                  ? <LoadError error={scope === 'mine' ? mine.error : aging.error} />
                  : <NoteList rows={agingRows.map(rowFromUnsigned)} loading={scope === 'mine' ? mine.isLoading : aging.isLoading} showAuthor={scope !== 'mine'} showDue empty={<Blank>No unsigned notes in this group.</Blank>} />}
              </div>
            ),
          },
          { key: 'all', label: 'All notes', children: <AllNotes /> },
        ]}
      />
    </div>
  );
}
