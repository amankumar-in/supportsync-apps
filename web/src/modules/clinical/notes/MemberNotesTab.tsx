// The Notes tab of the member chart: every note for the member, newest first, with search and filters.
import { PhoneOutlined, PlusOutlined, SearchOutlined, ThunderboltOutlined } from '@ant-design/icons';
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
    ...(status ? [{ field: 'status', op: 'eq' as const, value: status }] : []),
  ], [memberId, type, authorId, status]);
  const notes = useRecords('note', { q: q.trim() || undefined, filters, sort: [{ field: 'service_date', dir: 'desc' }], page, pageSize: 20 }, Boolean(memberId) && can('note.view'));
  if (!member) return null;
  if (!can('note.view')) return <Blank>Your role does not include reading notes.</Blank>;
  const active = Boolean(q.trim() || type || authorId || status);
  const query = `member=${memberId}`;
  return (
    <div className="cln-member-tab">
      <div className="cl-toolbar">
        <Input className="cl-toolbar-search" prefix={<SearchOutlined />} allowClear placeholder="Search this member’s notes" aria-label="Search this member’s notes" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
        <PickFilter list="note_type" placeholder="Any type" value={type} onChange={(v) => { setType(v); setPage(1); }} />
        <PersonFilter placeholder="Written by anyone" value={authorId} onChange={(v) => { setAuthorId(v); setPage(1); }} />
        <Select className="cln-filter-small" allowClear placeholder="Any status" aria-label="Status" value={status ?? undefined} onChange={(v) => { setStatus(v ?? null); setPage(1); }} options={[{ value: 'draft', label: 'Draft' }, { value: 'pending_cosign', label: 'Waiting for co-signature' }, { value: 'signed', label: 'Signed' }, { value: 'amended', label: 'Amended' }]} />
        <span className="cl-grow" />
        {can('note.create') && (
          <div className="cln-new-buttons">
            <Link to={`/notes/new?${query}&quick=attempt`}><Button icon={<PhoneOutlined />}>Log attempt</Button></Link>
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
            empty={<Blank action={!active && can('note.create') ? <Link to={`/notes/new?${query}`}><Button type="primary">Write the first note</Button></Link> : undefined}>{active ? 'No notes match these filters.' : 'No notes have been written for this member yet.'}</Blank>}
            pagination={(notes.data?.total ?? 0) > 20 ? { current: page, pageSize: 20, total: notes.data?.total ?? 0, showSizeChanger: false } : false} onChange={(p) => setPage(p.current ?? 1)}
          />
        )}
    </div>
  );
}
