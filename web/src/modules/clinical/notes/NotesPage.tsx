// Notes work list: my drafts, co-signatures waiting for me, notes returned to me, unsigned notes by age, and every note with filters.
import { NOT_IN_CHART } from './data';
import { agencyDay } from '../../../lib/format';
import { PlusOutlined, SearchOutlined, SettingOutlined, TeamOutlined } from '@ant-design/icons';
import { Alert, Button, Input, Segmented, Select, Tabs, Typography } from 'antd';
import { DatePicker } from '../../../platform/pickers';
import dayjs from 'dayjs';
import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useMeta } from '../../../lib/meta';
import { useRecords } from '../../../lib/records';
import type { Filter } from '../../../lib/types';
import { LookupInput } from '../../../platform/FieldInput';
import { errorText, useClinical } from '../api';
import { Blank, LoadError, PageHead, StatLine } from '../shared';
import type { NoteRow, UnsignedView } from './data';
import { NoteList, PersonFilter, PickFilter, rowFromNote, rowFromUnsigned } from './NoteList';
import { NoteSettings } from './NoteSettings';
import { DataTable } from '../../../platform/DataTable';
import { DATE_FORMATS } from '../../../lib/dates-input';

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
    status.length ? { field: 'status', op: 'in' as const, value: status } : { field: 'status', op: 'not_in' as const, value: NOT_IN_CHART },
    ...(billable ? [{ field: 'billable', op: 'eq' as const, value: billable === 'yes' }] : []),
    ...(range ? [{ field: 'service_date', op: 'between' as const, value: range }] : []),
  ], [memberId, type, authorId, status, billable, range]);
  const notes = useRecords('note', { q: q.trim() || undefined, filters, sort: [{ field: 'service_date', dir: 'desc' }], page, pageSize: 25 });
  const active = filters.length > 1 || status.length > 0 || q.trim();
  const clear = () => { setQ(''); setMemberId(null); setType(null); setAuthorId(null); setStatus([]); setBillable(null); setRange(null); setPage(1); };
  return (
    <div>
      <div className="cl-toolbar cln-filters">
        <Input className="cl-toolbar-search" prefix={<SearchOutlined />} allowClear placeholder="Search notes" aria-label="Search notes" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
        <div className="cln-filter"><LookupInput key={memberId ?? 'any'} object="member" placeholder="Member" value={memberId ?? undefined} onChange={(v) => { setMemberId(v ?? null); setPage(1); }} /></div>
        <PickFilter list="note_type" placeholder="Note type" value={type} onChange={(v) => { setType(v); setPage(1); }} />
        <PersonFilter placeholder="Author" value={authorId} onChange={(v) => { setAuthorId(v); setPage(1); }} />
        <Select className="cln-filter" mode="multiple" allowClear maxTagCount="responsive" placeholder="Status" aria-label="Status" value={status} onChange={(v) => { setStatus(v); setPage(1); }} options={[{ value: 'draft', label: 'Draft' }, { value: 'pending_cosign', label: 'Pending co-signature' }, { value: 'signed', label: 'Signed' }, { value: 'amended', label: 'Amended' }, { value: 'superseded', label: 'Superseded' }, { value: 'entered_in_error', label: 'Entered in error' }]} />
        <Select className="cln-filter-small" allowClear placeholder="Billable" aria-label="Billable" value={billable ?? undefined} onChange={(v) => { setBillable(v ?? null); setPage(1); }} options={[{ value: 'yes', label: 'Billable' }, { value: 'no', label: 'Not billable' }]} />
        <DatePicker.RangePicker className="cln-filter-range" format={DATE_FORMATS} aria-label="Date of service" value={range ? [dayjs(range[0]), dayjs(range[1])] : null} onChange={(dates) => { setRange(dates?.[0] && dates[1] ? [dates[0].format('YYYY-MM-DD'), dates[1].format('YYYY-MM-DD')] : null); setPage(1); }} presets={[{ label: 'Last 7 days', value: [agencyDay().subtract(6, 'day'), agencyDay()] }, { label: 'Last 30 days', value: [agencyDay().subtract(29, 'day'), agencyDay()] }, { label: 'This month', value: [agencyDay().startOf('month'), agencyDay()] }]} />
        {active ? <Button type="link" onClick={clear}>Clear filters</Button> : null}
      </div>
      {notes.error
        ? <LoadError error={notes.error} onRetry={() => void notes.refetch()} />
        : <NoteList rows={(notes.data?.records as NoteRow[] | undefined ?? []).map(rowFromNote)} loading={notes.isFetching} empty={<Blank>No notes</Blank>} pagination={{ current: page, pageSize: 25, total: notes.data?.total ?? 0, showSizeChanger: false, showTotal: (total) => `${total} note${total === 1 ? '' : 's'}` }} onChange={(p) => setPage(p.current ?? 1)} />}
    </div>
  );
}

export function NotesPage() {
  const { meta, can } = useMeta();
  const [params, setParams] = useSearchParams();
  const supervisor = can('notes.cosign'); const [settings, setSettings] = useState(false);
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
        title="Notes"
        extra={can('note.create') ? (
          <>
            {can('setup.customize') && <Button icon={<SettingOutlined />} onClick={() => setSettings(true)}>Settings</Button>}
            <Link to="/notes/groups/new"><Button icon={<TeamOutlined />}>New group session</Button></Link>
            <Link to="/notes/new"><Button type="primary" icon={<PlusOutlined />}>New note</Button></Link>
          </>
        ) : undefined}
      />
      {settings && <NoteSettings onClose={() => setSettings(false)} />}
      {mine.error ? <div className="ss-gap-bottom"><Alert type="error" showIcon title={errorText(mine.error)} /></div> : (
        <StatLine items={[
          { label: 'my notes due soon', value: mine.isLoading ? '…' : counts.due_soon ?? 0, tone: counts.due_soon ? 'warn' : undefined, hint: mine.data ? `Sign within ${mine.data.signDueHours} ${mine.data.signDueHours === 1 ? 'hour' : 'hours'} of service` : undefined, onClick: () => { setScope('mine'); setBucket('due_soon'); setTab('aging'); } },
          { label: 'overdue', value: mine.isLoading ? '…' : overdue, tone: overdue ? 'bad' : undefined, onClick: () => { setScope('mine'); setBucket('overdue'); setTab('aging'); } },
          mySent.length ? { label: 'my notes pending co-signature', value: mySent.length } : null,
        ]} />
      )}
      <Tabs
        activeKey={tab} onChange={setTab} className="ss-view-tabs" destroyOnHidden
        items={[
          {
            key: 'drafts', label: <span>My drafts {badge(myDrafts.length)}</span>,
            children: (
              <div className="cl-stack">
                <NoteList rows={myDrafts.map(rowFromUnsigned)} loading={mine.isLoading} showAuthor={false} showDue empty={<Blank action={can('note.create') ? <Link to="/notes/new"><Button type="primary">New note</Button></Link> : undefined}>No drafts</Blank>} />
                {mySent.length > 0 && <div><Typography.Title level={5}>Pending co-signature</Typography.Title><NoteList rows={mySent.map(rowFromUnsigned)} showAuthor={false} showDue /></div>}
              </div>
            ),
          },
          ...(supervisor ? [{
            key: 'cosign', label: <span>Co-signature queue {badge(forMe.length)}</span>,
            children: everyone.error ? <LoadError error={everyone.error} onRetry={() => void everyone.refetch()} /> : <NoteList rows={forMe.map(rowFromUnsigned)} loading={everyone.isLoading} showDue empty={<Blank>No notes pending co-signature</Blank>} />,
          }] : []),
          { key: 'returned', label: <span>Returned to me {badge(returned.length)}</span>, children: <NoteList rows={returned.map(rowFromUnsigned)} loading={mine.isLoading} showAuthor={false} showDue empty={<Blank>No returned notes</Blank>} /> },
          {
            key: 'aging', label: 'Unsigned',
            children: (
              <div className="cl-stack-sm">
                <div className="cl-toolbar">
                  {supervisor && <Segmented value={scope} onChange={(v) => { setScope(v as typeof scope); setAuthor(null); }} options={[{ value: 'mine', label: 'Mine' }, { value: 'team', label: 'My team' }, { value: 'all', label: 'Everyone' }]} />}
                  <Select className="cln-filter" aria-label="Aging" value={bucket} onChange={setBucket} options={BUCKETS.map((b) => ({ value: b.key, label: `${b.label}${b.key !== 'all' && agingData ? ` (${agingData.counts[b.key] ?? 0})` : ''}` }))} />
                  {author && <Button type="link" onClick={() => setAuthor(null)}>Clear author</Button>}
                </div>
                {scope !== 'mine' && agingData && agingData.byAuthor.length > 0 && (
                  <div className="cl-table">
                    <DataTable opens={{ run: (row) => setAuthor(row.author_id) }}
                      size="small" rowKey="author_id" pagination={false} dataSource={agingData.byAuthor} scroll={{ x: 'max-content' }}
                      columns={[
                        { title: 'Author', key: 'name', render: (_, row) => <Button type="link" className="cln-link-button" onClick={() => setAuthor(row.author_id)}>{row.author_name}</Button> },
                        { title: 'Drafts', dataIndex: 'drafts', align: 'right' as const }, { title: 'Overdue', dataIndex: 'overdue', align: 'right' as const, render: (v: number) => <span className={v ? 'cln-aging-bad' : undefined}>{v}</span> },
                        { title: 'Pending co-signature', dataIndex: 'pending_cosign', align: 'right' as const },
                      ]}
                    />
                  </div>
                )}
                {(scope === 'mine' ? mine.error : aging.error)
                  ? <LoadError error={scope === 'mine' ? mine.error : aging.error} />
                  : <NoteList rows={agingRows.map(rowFromUnsigned)} loading={scope === 'mine' ? mine.isLoading : aging.isLoading} showAuthor={scope !== 'mine'} showDue empty={<Blank>No unsigned notes</Blank>} />}
              </div>
            ),
          },
          { key: 'all', label: 'All notes', children: <AllNotes /> },
        ]}
      />
    </div>
  );
}
