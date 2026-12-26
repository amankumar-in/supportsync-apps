// The Notes tab of the member chart: every note for the member, newest first, and for an ECM case which of the seven core
// services it shows (CLIN-025). Precedent: the chart notes list of behavioral health records.
import { caseWithin, ListCase, useListCase } from '../../members/ListCase';
import { useQuery } from '@tanstack/react-query';
import { Badge, Button, Input, Popover, Select } from 'antd';
import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { useRecords } from '../../../lib/records';
import type { Filter, RecordRow } from '../../../lib/types';
import { DataTable } from '../../../platform/DataTable';
import { Icon } from '../../../ui/Icon';
import { Fold, MoreActions, Nothing } from '../../../ui/Page';
import { useSize } from '../../../ui/size';
import { act } from '../../cards/data';
import { useMemberEpisodes } from '../api';
import { ChartPaper } from '../ChartPaper';
import { NOT_IN_CHART, type NoteRow } from './data';
import { NoteList, PersonFilter, PickFilter, rowFromNote } from './NoteList';
import { AskAdmin } from '../../../platform/denied';
import '../../../styles/clinical.css';
import '../../../styles/notes.css';

interface Service { value: string; label: string; note_on: string | null; note_id: string | null; goals: number; goal_on: string | null }

function CoreServices({ episodeId }: { episodeId: string }) {
  const q = useQuery({ queryKey: ['core-services', episodeId], queryFn: () => act<{ services: Service[] }>('get_core_services', { episode_id: episodeId }) });
  const rows = q.data?.services ?? []; if (!q.data) return null;
  const done = rows.filter((s) => s.note_on || s.goals).length;
  return (
    <div className="ss-gap-bottom">
      <Fold title="ECM core services" summary={`${done} of ${rows.length} on a note or goal`}>
        <DataTable<Service> opens={{ to: (s) => (s.note_id ? `/notes/${s.note_id}` : null) }} rowKey="value" size="small" pagination={false} dataSource={rows}
          columns={[
            { title: 'Core service', key: 'name', render: (_, s) => <strong>{s.label}</strong> },
            { title: 'Latest note', key: 'note', render: (_, s) => (s.note_on ? formatDate(s.note_on) : 'None') },
            { title: 'Goals', key: 'goals', align: 'right', render: (_, s) => s.goals },
          ]} />
      </Fold>
    </div>
  );
}

export function MemberNotesTab({ member }: { member?: RecordRow }) {
  const { can } = useMeta(); const navigate = useNavigate(); const phone = useSize() === 'phone';
  const memberId = member?.id ?? '';
  const [q, setQ] = useState(''); const [type, setType] = useState<string | null>(null); const [authorId, setAuthorId] = useState<string | null>(null);
  const [printing, setPrinting] = useState(false); const [status, setStatus] = useState<string | null>(null); const [page, setPage] = useState(1);
  const chosen = useListCase(memberId || undefined);
  const filters = useMemo<Filter[]>(() => [
    { field: 'member_id', op: 'eq', value: memberId },
    ...(type ? [{ field: 'type', op: 'eq' as const, value: type }] : []),
    ...(authorId ? [{ field: 'author_id', op: 'eq' as const, value: authorId }] : []),
    status ? { field: 'status', op: 'eq' as const, value: status } : { field: 'status', op: 'not_in' as const, value: NOT_IN_CHART },
  ], [memberId, type, authorId, status]);
  const notes = useRecords('note', { q: q.trim() || undefined, filters, within: caseWithin(chosen), sort: [{ field: 'service_date', dir: 'desc' }], page, pageSize: 20 }, Boolean(memberId) && can('note.view'));
  const episodes = useMemberEpisodes(can('note.view') ? memberId || undefined : undefined);
  const programs = useRecords('program', { filters: [{ field: 'type', op: 'in', value: ['ecm', 'reentry'] }], pageSize: 50 }, Boolean(memberId) && can('note.view'));
  if (!member) return null;
  if (!can('note.view')) return <Nothing title="Access denied">Your role does not open notes. <AskAdmin /></Nothing>;
  const active = Boolean(q.trim() || type || authorId || status);
  const total = notes.data?.total ?? 0;
  // The open case in an ECM program: its core services stand above the list.
  const ecm = (episodes.data ?? []).find((e) => !e.closed_on && (programs.data?.records ?? []).some((p) => p.id === e.program_id));
  const start = `/notes/new?member=${memberId}${chosen ? `&episode=${chosen}` : ''}`;
  const outreach = `/o/member/${memberId}?group=case&contact=1`;
  return (
    <div className="cln-member-tab">
      <ListCase memberId={memberId} />
      <div className="nt-bar">
        <Input className="nt-search" prefix={<Icon name="search" />} allowClear placeholder="Search notes" aria-label="Search notes" value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} />
        <PickFilter list="note_type" placeholder="Note type" value={type} onChange={(v) => { setType(v); setPage(1); }} />
        {!phone && <Select className="cln-filter-small" allowClear placeholder="Status" aria-label="Status" value={status ?? undefined} onChange={(v) => { setStatus(v ?? null); setPage(1); }} options={[{ value: 'draft', label: 'Draft' }, { value: 'pending_cosign', label: 'Pending co-signature' }, { value: 'signed', label: 'Signed' }, { value: 'amended', label: 'Amended' }, { value: 'superseded', label: 'Superseded' }, { value: 'entered_in_error', label: 'Entered in error' }]} />}
        <Popover trigger="click" placement="bottomLeft" content={<div className="nt-more-filters"><PersonFilter placeholder="Author" value={authorId} onChange={(v) => { setAuthorId(v); setPage(1); }} /></div>}>
          <Badge count={authorId ? 1 : 0}><Button type="text" icon={<Icon name="filter" />}>Filter</Button></Badge>
        </Popover>
        <span className="l-grow l-min0" />
        <MoreActions items={[...(can('feature.print') ? [{ key: 'print', label: 'Print notes', onClick: () => setPrinting(true) }] : []), ...(can('note.create') ? [{ key: 'outreach', label: 'Log outreach attempt', onClick: () => void navigate(outreach) }, { key: 'quick', label: 'Quick note', onClick: () => void navigate(`${start}&quick=1`) }] : [])]}>
          <Link to={`/o/member/${memberId}/notes-report`}><Button>Notes report</Button></Link>
        </MoreActions>
      </div>
      {printing && <ChartPaper memberId={memberId} parts={['notes']} onClose={() => setPrinting(false)} />}
      {ecm && <CoreServices episodeId={ecm.id} />}
      {notes.error
        ? <Nothing title="Could not load notes" action={<Button onClick={() => void notes.refetch()}>Try again</Button>} />
        : <NoteList rows={(notes.data?.records as NoteRow[] | undefined ?? []).map(rowFromNote)} loading={notes.isLoading || notes.isFetching} showMember={false}
            empty={<Nothing title="No notes" action={!active && can('note.create') ? <Link to={start}><Button>New note</Button></Link> : undefined} />}
            pagination={total > 20 ? { current: page, pageSize: 20, total, showSizeChanger: false } : false} onChange={(p) => setPage(p.current ?? 1)} />}
    </div>
  );
}
