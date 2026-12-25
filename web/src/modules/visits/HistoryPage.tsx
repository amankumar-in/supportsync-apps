// The sessions a person may see, with what became of each. Shown on the visits page and, for one member, on the member record.
// Precedent: Epic's telehealth encounter list and Doxy.me's meeting history. Requirement: TELE-063.
import { useQuery } from '@tanstack/react-query';
import { Button, Form, Input, Skeleton } from 'antd';
import { useEffect, useState } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router';
import { formatDateTime } from '../../lib/format';
import { DateInput, UserInput } from '../../platform/FieldInput';
import { DataTable } from '../../platform/DataTable';
import { Choose } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Nothing, Status } from '../../ui/Page';
import '../../styles/visits.css';
import { getSessions, noteStatusLabel, placeWord, type Session } from './api';
import { Ask, errorText } from './Ask';

const FILTERS = ['staff', 'outcome', 'note', 'from', 'to'] as const; type Filters = Partial<Record<(typeof FILTERS)[number], string>>;
const NOTES = [{ value: 'none', label: 'Not started' }, { value: 'draft', label: 'Draft' }, { value: 'signed', label: 'Signed' }];
const outcomeTag = (s: Session) => (s.outcome_label ? <Status tone={s.outcome === 'completed' ? 'good' : s.outcome === 'no_show' || s.outcome === 'technical_failure' ? 'bad' : 'none'}>{s.outcome_label}</Status> : s.status === 'ended' ? <Status tone="warn">Outcome not set</Status> : s.status === 'open' ? <Status tone="info">In progress</Status> : <Status tone="none">Not started</Status>);

export function SessionList({ memberId, compact, finish, title }: { memberId?: string; compact?: boolean; /** Heading over the list; with one, nothing at all is shown while there are no sessions. */ title?: string; /** Only the person's own sessions that still need an outcome or a signed note. */ finish?: boolean }) {
  const [params, setParams] = useSearchParams(); const [text, setText] = useState(''); const [find, setFind] = useState(''); const [asking, setAsking] = useState(false); const plain = compact || finish;
  useEffect(() => { const t = window.setTimeout(() => setFind(text.trim()), 300); return () => window.clearTimeout(t); }, [text]);
  const chosen: Filters = plain ? {} : Object.fromEntries(FILTERS.map((k) => [k, params.get(k)]).filter(([, v]) => v)); const count = Object.keys(chosen).length;
  const set = (f: Filters) => { const next = new URLSearchParams(params); for (const k of FILTERS) { if (f[k]) next.set(k, f[k]); else next.delete(k); } setParams(next, { replace: true }); };
  const key = new URLSearchParams({ ...(finish ? { finish: '1' } : {}), ...(memberId ? { member: memberId } : {}), ...(find ? { q: find } : {}), ...chosen }).toString();
  const query = useQuery({ queryKey: ['visit-history', key], queryFn: () => getSessions(key), placeholderData: (old) => old }); const rows = query.data?.sessions ?? [];
  if (title && !query.error && !rows.length) return null;
  return (
    <>
      {title && <h2 className="vv-title">{title}</h2>}
      {!plain && (
        <div className="vv-tools">
          <Input allowClear className="ss-list-search" prefix={<Icon name="search" />} placeholder="Search member or appointment" aria-label="Search sessions" value={text} onChange={(e) => setText(e.target.value)} />
          <Button icon={<Icon name="filter" />} onClick={() => setAsking(true)}>{count ? `Filter (${count})` : 'Filter'}</Button>{count > 0 && <Button type="text" onClick={() => set({})}>Clear</Button>}
        </div>
      )}
      {query.error ? <Nothing title="The sessions could not be loaded" action={<Button onClick={() => void query.refetch()}>Try again</Button>}>{errorText(query.error)}</Nothing> : query.isPending ? <Skeleton active /> : (
        <DataTable<Session> opens={{ to: (s) => `/visits/${s.id}` }} size={compact ? 'small' : undefined} rowKey="id" dataSource={rows} pagination={{ pageSize: 50, hideOnSinglePage: true, showSizeChanger: false }} scroll={{ x: 'max-content' }} cards={['Status', ...(memberId ? [] : ['Date']), 'Note', 'Type', 'Staff']}
          locale={{ emptyText: finish ? 'No incomplete sessions' : count || find ? 'No sessions match' : 'No sessions' }} columns={[
            ...(memberId ? [] : [{ title: 'Member', render: (_: unknown, s: Session) => <strong>{s.member?.name ?? s.title}</strong> }]),
            { title: 'Date', render: (_, s) => (memberId ? <strong>{formatDateTime(s.started_at ?? s.scheduled)}</strong> : formatDateTime(s.started_at ?? s.scheduled)) },
            { title: 'Type', render: (_, s) => (s.place === 'video' && s.modality === 'audio_only' ? 'Video visit, audio only' : placeWord[s.place]) },
            ...(finish ? [] : [{ title: 'Staff', render: (_: unknown, s: Session) => s.staff ?? '' }]),
            { title: 'Status', render: (_, s) => outcomeTag(s) },
            { title: 'Length', align: 'right', render: (_, s) => (s.minutes ? `${s.minutes} min` : '') },
            { title: 'Note', render: (_, s) => (s.note ? <Link to={`/notes/${s.note.id}`}>{noteStatusLabel(s.note)}</Link> : s.status === 'ended' ? 'Not started' : '') },
          ]} />
      )}
      {asking && (
        <Ask title="Filter sessions" ok="Apply filters" start={chosen} onClose={() => setAsking(false)} onOk={async (v: Filters) => set(v)}>
          <Form.Item name="staff" label="Staff"><UserInput /></Form.Item>
          <Form.Item name="outcome" label="Outcome"><Choose label="Outcome" placeholder="Any" options={[...(query.data?.outcomes ?? []), { value: 'none', label: 'Not set' }]} /></Form.Item>
          <Form.Item name="note" label="Note"><Choose label="Note" options={NOTES} /></Form.Item>
          <div className="vv-pair"><Form.Item name="from" label="From"><DateInput /></Form.Item><Form.Item name="to" label="To"><DateInput /></Form.Item></div>
        </Ask>
      )}
    </>
  );
}
/** The address the list had before it became a tab. */
export const VisitHistoryPage = () => <Navigate to="/visits?tab=past" replace />;
