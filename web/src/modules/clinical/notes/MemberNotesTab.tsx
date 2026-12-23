// The Notes tab of the member chart: every note for the member, newest first, with search and filters.
import { NOT_IN_CHART } from './data';
import { PhoneOutlined, PlusOutlined, PrinterOutlined, SearchOutlined, ThunderboltOutlined } from '@ant-design/icons';
import { Button, Input, Select } from 'antd';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useMeta } from '../../../lib/meta';
import { useRecords } from '../../../lib/records';
import type { Filter, RecordRow } from '../../../lib/types';
import { Blank, LoadError } from '../shared';
import type { NoteRow } from './data';
import { NoteList, PersonFilter, PickFilter, rowFromNote } from './NoteList';
import '../../../styles/clinical.css';

export function MemberNotesTab({ member }: { member?: RecordRow }) {
  const { can } = useMeta();
  const memberId = member?.id ?? '';
  const [q, setQ] = useState('');
  const [type, setType] = useState<string | null>(null);
  const [authorId, setAuthorId] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const filters = useMemo<Filter[]>(() => [
    { field: 'member_id', op: 'eq', value: memberId },
    ...(type ? [{ field: 'type', op: 'eq' as const, value: type }] : []),
    ...(authorId ? [{ field: 'author_id', op: 'eq' as const, value: authorId }] : []),
    status ? { field: 'status', op: 'eq' as const, value: status } : { field: 'status', op: 'not_in' as const, value: NOT_IN_CHART },
  ], [memberId, type, authorId, status]);
  const notes = useRecords('note', { q: q.trim() || undefined, filters, sort: [{ field: 'service_date', dir: 'desc' }], page, pageSize: 20 }, Boolean(memberId) && can('note.view'));
  if (!member) return null;
  if (!can('note.view')) return <Blank>You don’t have access to notes</Blank>;
  const active = Boolean(q.trim() || type || authorId || status);
  const query = `member=${memberId}`;
  return (
    <div className="cln-member-tab">
      <div className="cl-toolbar">
        <Input className="cl-toolbar-search" prefix={<SearchOutlined />} allowClear placeholder="Search notes" aria-label="Search notes" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
        <PickFilter list="note_type" placeholder="Note type" value={type} onChange={(v) => { setType(v); setPage(1); }} />
        <PersonFilter placeholder="Author" value={authorId} onChange={(v) => { setAuthorId(v); setPage(1); }} />
        <Select className="cln-filter-small" allowClear placeholder="Status" aria-label="Status" value={status ?? undefined} onChange={(v) => { setStatus(v ?? null); setPage(1); }} options={[{ value: 'draft', label: 'Draft' }, { value: 'pending_cosign', label: 'Pending co-signature' }, { value: 'signed', label: 'Signed' }, { value: 'amended', label: 'Amended' }, { value: 'superseded', label: 'Superseded' }, { value: 'entered_in_error', label: 'Entered in error' }]} />
        <span className="cl-grow" />
        <Link to={`/o/member/${memberId}/notes-report`}><Button icon={<PrinterOutlined />}>Notes report</Button></Link>
        {can('note.create') && (
          <div className="cln-new-buttons">
            <Link to={`/o/member/${memberId}?group=case&contact=1`}><Button icon={<PhoneOutlined />}>Log outreach attempt</Button></Link>
            <Link to={`/notes/new?${query}&quick=1`}><Button icon={<ThunderboltOutlined />}>Quick note</Button></Link>
            <Link to={`/notes/new?${query}`}><Button type="primary" icon={<PlusOutlined />}>New note</Button></Link>
          </div>
        )}
      </div>
      {notes.error
        ? <LoadError error={notes.error} onRetry={() => void notes.refetch()} />
        : (
          <NoteList
            rows={(notes.data?.records as NoteRow[] | undefined ?? []).map(rowFromNote)} loading={notes.isLoading || notes.isFetching} showMember={false}
            empty={<Blank action={!active && can('note.create') ? <Link to={`/notes/new?${query}`}><Button type="primary">New note</Button></Link> : undefined}>No notes</Blank>}
            pagination={(notes.data?.total ?? 0) > 20 ? { current: page, pageSize: 20, total: notes.data?.total ?? 0, showSizeChanger: false } : false} onChange={(p) => setPage(p.current ?? 1)}
          />
        )}
    </div>
  );
}
