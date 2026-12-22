// Video session history: every session the person may see, searchable by member, staff, date, outcome and note status.
// The same list, for one member, is shown on the member record. Follows Doxy.me's meeting history and Epic's
// telehealth encounter list.
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Empty, Input, Select, Skeleton, Space, Tag, Typography } from 'antd';
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { ApiError } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { DateInput, UserInput } from '../../platform/FieldInput';
import '../../styles/visits.css';
import { getSessions, noteStatusLabel, type Session } from './api';
import { DataTable } from '../../platform/DataTable';

export function SessionList({ memberId, compact }: { memberId?: string; compact?: boolean }) {
  const [text, setText] = useState('');
  const [q, setQ] = useState('');
  const [outcome, setOutcome] = useState<string | undefined>();
  const [note, setNote] = useState<string | undefined>();
  const [staff, setStaff] = useState<string | undefined>();
  const [from, setFrom] = useState<string | null>(null);
  const [to, setTo] = useState<string | null>(null);
  useEffect(() => { const t = setTimeout(() => setQ(text.trim()), 300); return () => clearTimeout(t); }, [text]);
  const search = new URLSearchParams();
  if (memberId) search.set('member', memberId);
  if (q) search.set('q', q);
  if (outcome) search.set('outcome', outcome);
  if (note) search.set('note', note);
  if (staff) search.set('staff', staff);
  if (from) search.set('from', from);
  if (to) search.set('to', to);
  const key = search.toString();
  const query = useQuery({ queryKey: ['visit-history', key], queryFn: () => getSessions(key), placeholderData: (prev) => prev });
  const filtered = Boolean(q || outcome || note || staff || from || to);
  return (
    <div className="vv-stack">
      {!compact && (
        <div className="vv-filter-row">
          {!memberId && <Input.Search allowClear className="vv-filter-grow" placeholder="Member or appointment" aria-label="Search sessions" value={text} onChange={(e) => setText(e.target.value)} onSearch={(v) => setQ(v.trim())} />}
          <UserInput value={staff} onChange={(v) => setStaff((v as string | null) ?? undefined)} />
          <Select allowClear className="vv-filter" placeholder="Outcome" aria-label="Outcome" value={outcome} onChange={setOutcome} options={[...(query.data?.outcomes ?? []), { value: 'none', label: 'Not set' }]} />
          <Select allowClear className="vv-filter" placeholder="Note" aria-label="Note" value={note} onChange={setNote} options={[{ value: 'none', label: 'Not started' }, { value: 'draft', label: 'Draft' }, { value: 'signed', label: 'Signed' }]} />
          <label className="vv-filter-date">From <DateInput value={from ?? undefined} onChange={(d) => setFrom((d as string | null) ?? null)} /></label>
          <label className="vv-filter-date">To <DateInput value={to ?? undefined} onChange={(d) => setTo((d as string | null) ?? null)} /></label>
        </div>
      )}
      {query.error && <Alert type="error" showIcon title="Could not load sessions" description={query.error instanceof ApiError ? query.error.message : undefined} />}
      {query.isPending ? <Skeleton active /> : (
        <DataTable<Session> opens={{ to: (s) => `/visits/${s.id}` }}
          size={compact ? 'small' : 'middle'} rowKey="id" dataSource={query.data?.sessions ?? []} pagination={(query.data?.sessions.length ?? 0) > 50 ? { pageSize: 50 } : false} scroll={{ x: 'max-content' }}
          locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={filtered ? 'No sessions' : 'No sessions yet'} /> }}
          columns={[
            { title: 'Date and time', render: (_, s) => <Link className="ss-row-link" to={`/visits/${s.id}`}>{formatDateTime(s.started_at ?? s.scheduled)}</Link> },
            ...(memberId ? [] : [{ title: 'Member', render: (_: unknown, s: Session) => (s.member ? <Link to={`/o/member/${s.member.id}`}>{s.member.name}</Link> : s.title) }]),
            { title: 'Staff', render: (_, s) => s.staff ?? '' },
            { title: 'Type', render: (_, s) => (s.modality === 'audio_only' ? 'Audio only' : 'Video') },
            { title: 'Duration', align: 'right', render: (_, s) => (s.minutes ? `${s.minutes} min` : '') },
            { title: 'Attendees', align: 'right', dataIndex: 'attendees' },
            { title: 'Outcome', render: (_, s) => (s.outcome_label ? <Tag variant="filled" color={s.outcome === 'completed' ? 'green' : s.outcome === 'no_show' || s.outcome === 'technical_failure' ? 'red' : undefined}>{s.outcome_label}</Tag> : s.status === 'ended' ? <Tag variant="filled" color="orange">Not set</Tag> : s.status === 'open' ? <Tag variant="filled" color="blue">In progress</Tag> : <Tag variant="filled">Scheduled</Tag>) },
            { title: 'Note', render: (_, s) => (s.note ? <><Tag variant="filled" color={noteStatusLabel(s.note) === 'Signed' ? 'green' : 'gold'}>{noteStatusLabel(s.note)}</Tag> <Link to={`/notes/${s.note.id}`}>{s.note.number}</Link></> : <Tag variant="filled">Not started</Tag>) },
          ]}
        />
      )}
    </div>
  );
}

export function VisitHistoryPage() {
  const navigate = useNavigate();
  return (
    <div className="ss-page">
      <header className="ss-page-head">
        <Typography.Title level={3} className="ss-page-title">Session history</Typography.Title>
        <Space wrap><Button onClick={() => navigate('/visits')}>Video visits</Button></Space>
      </header>
      <SessionList />
    </div>
  );
}
