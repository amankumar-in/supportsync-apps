// Documentation that is due: unsigned and aging notes, assessments due and care plan reviews due.
import { Card, Segmented, Skeleton, Table, Tag, Typography } from 'antd';
import type { ColumnsType } from 'antd/es/table';
import { lazy, Suspense, useState } from 'react';
import { Link } from 'react-router';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { useClinical } from '../api';
import { Blank, Loadable, MemberLink, PickTag } from '../shared';

const MissingNotes = lazy(() => import('../../calendar/RequestsPage').then((m) => ({ default: m.MissingNotes })));

interface Aging { bucket: string; hoursLeft: number; daysOverdue: number }
interface UnsignedNote { id: string; number: string; type: string; status: string; service_date: string; member_id: string; first_name: string | null; last_name: string | null; author_id: string; author_name: string | null; late_entry: boolean | null; sign_due_at: string | null; cosigner_name: string | null; returned_at: string | null; return_comment: string | null; aging: Aging | null; days_waiting_for_cosign: number | null }
interface UnsignedView { scope: string; signDueHours: number; counts: Record<string, number>; byAuthor: Array<{ author_id: string; author_name: string | null; drafts: number; overdue: number; pending_cosign: number }>; notes: UnsignedNote[] }
interface DueItem { episode_id: string | null; episode_number: string | null; member_id: string; first_name: string | null; last_name: string | null; due_date: string | null; kind: string; overdue?: boolean; response_id?: string | null }
interface ReviewsDue { today: string; reviews: Array<{ id: string; number: string; version: number; review_due: string; member_id: string; first_name: string | null; last_name: string | null; care_manager_name: string | null; overdue: boolean }>; plansDue: Array<{ episode_id: string; episode_number: string; member_id: string; first_name: string | null; last_name: string | null; care_plan_due: string; overdue: boolean }> }

const name = (r: { first_name: string | null; last_name: string | null }) => [r.last_name, r.first_name].filter(Boolean).join(', ');
const BUCKETS: Array<{ key: string; label: string; tone?: 'good' | 'warn' | 'bad' }> = [
  { key: 'not_due', label: 'Not due yet' }, { key: 'due_soon', label: 'Due within a day', tone: 'warn' }, { key: 'overdue', label: 'Past due', tone: 'bad' },
  { key: 'overdue_7_days', label: 'Past due 7 days or more', tone: 'bad' }, { key: 'overdue_30_days', label: 'Past due 30 days or more', tone: 'bad' },
  { key: 'pending_cosign', label: 'Waiting for co-signature' }, { key: 'returned', label: 'Returned to the author', tone: 'warn' },
];
const KIND: Record<string, string> = { initial: 'First assessment', reassessment: 'Reassessment', in_progress: 'Form in progress' };

function agingTag(note: UnsignedNote) {
  if (note.status === 'pending_cosign') return <Tag color={note.days_waiting_for_cosign !== null && note.days_waiting_for_cosign >= 3 ? 'gold' : undefined} variant="outlined">Waiting for {note.cosigner_name ?? 'a co-signer'}{note.days_waiting_for_cosign ? `, ${note.days_waiting_for_cosign} days` : ''}</Tag>;
  const a = note.aging;
  if (!a) return null;
  if (a.bucket === 'not_due') return <Tag variant="outlined">Due in {Math.round(a.hoursLeft)} hours</Tag>;
  if (a.bucket === 'due_soon') return <Tag color="gold" variant="outlined">Due in {Math.max(1, Math.round(a.hoursLeft))} hours</Tag>;
  return <Tag color="red" variant="outlined">{a.daysOverdue < 1 ? 'Past due' : `${a.daysOverdue} day${a.daysOverdue === 1 ? '' : 's'} past due`}</Tag>;
}

export function Documentation() {
  const { can } = useMeta();
  const supervisor = can('notes.cosign');
  const [scope, setScope] = useState<'mine' | 'team' | 'all'>(supervisor ? 'all' : 'mine');
  const [bucket, setBucket] = useState<string | null>(null);
  const [author, setAuthor] = useState<string | null>(null);
  const unsigned = useClinical<UnsignedView>(['notes-unsigned', scope], `/notes/unsigned?scope=${scope}`, { keep: true });
  const assessments = useClinical<{ today: string; items: DueItem[] }>(['assessments-due', scope], can('form_response.view') ? `/assessments/due?withinDays=30${scope === 'mine' ? '&mine=1' : ''}` : null);
  const reviews = useClinical<ReviewsDue>(['plan-reviews-due', scope], can('care_plan.view') ? `/care-plans/reviews-due?withinDays=30${scope === 'mine' ? '&mine=1' : ''}` : null);

  const inBucket = (n: UnsignedNote) => !bucket || (bucket === 'pending_cosign' ? n.status === 'pending_cosign' : bucket === 'returned' ? Boolean(n.returned_at) && n.status === 'draft' : n.aging?.bucket === bucket);
  const noteColumns: ColumnsType<UnsignedNote> = [
    { title: 'Note', dataIndex: 'number', render: (v: string, n) => <Link to={`/notes/${n.id}`} className="ss-row-link">{v}</Link> },
    { title: 'Type', dataIndex: 'type', render: (v: string) => <PickTag list="note_type" value={v} /> },
    { title: 'Member', key: 'member', render: (_, n) => <MemberLink id={n.member_id} name={name(n)} /> },
    { title: 'Date of service', dataIndex: 'service_date', sorter: (a, b) => a.service_date.localeCompare(b.service_date), render: (v: string, n) => <span>{formatDate(v)}{n.late_entry ? <Tag className="cls-gap-tag" color="gold" variant="outlined">Late entry</Tag> : null}</span> },
    { title: 'Written by', dataIndex: 'author_name' },
    { title: 'Status', key: 'status', render: (_, n) => (n.returned_at && n.status === 'draft' ? <Tag color="orange" variant="outlined">Returned for changes</Tag> : <PickTag list="note_status" value={n.status} />) },
    { title: 'Signature due', key: 'aging', sorter: (a, b) => (a.aging?.hoursLeft ?? 9e9) - (b.aging?.hoursLeft ?? 9e9), defaultSortOrder: 'ascend', render: (_, n) => agingTag(n) },
  ];

  return (
    <div className="cl-stack">
      {supervisor && <div className="cl-toolbar"><Segmented<'mine' | 'team' | 'all'> value={scope} onChange={(v) => { setScope(v); setAuthor(null); }} aria-label="Whose documentation" options={[{ value: 'all', label: 'Everyone' }, { value: 'team', label: 'My team' }, { value: 'mine', label: 'Mine' }]} /></div>}
      <Loadable query={unsigned}>
        {(data) => {
          const notes = data.notes.filter((n) => inBucket(n) && (!author || n.author_id === author));
          return (
            <div className="cl-stack">
              <Segmented<string>
                aria-label="Which unsigned notes" value={bucket ?? 'all'} onChange={(v) => setBucket(v === 'all' ? null : v)}
                options={[{ value: 'all', label: 'All unsigned' }, ...BUCKETS.map((b) => ({ value: b.key, label: `${b.label}${data.counts[b.key] ? ` (${data.counts[b.key]})` : ''}` }))]}
              />
              <Typography.Text type="secondary" className="cl-small">A note should be signed within {data.signDueHours} hours of the service. This is your agency’s setting, not a plan rule.</Typography.Text>
              {data.byAuthor.length > 1 && (
                <Card size="small" title="By author" className="cl-card cl-card-flush">
                  <Table
                    rowKey="author_id" size="small" pagination={false} dataSource={data.byAuthor} scroll={{ x: 'max-content' }}
                    onRow={(row) => ({ onClick: () => setAuthor(author === row.author_id ? null : row.author_id), className: author === row.author_id ? 'cls-row-on cls-row-click' : 'cls-row-click' })}
                    columns={[
                      { title: 'Author', dataIndex: 'author_name' },
                      { title: 'Unsigned drafts', dataIndex: 'drafts', align: 'right', sorter: (a, b) => a.drafts - b.drafts },
                      { title: 'Past due', dataIndex: 'overdue', align: 'right', sorter: (a, b) => a.overdue - b.overdue, render: (v: number) => <span className={v ? 'cls-bad ss-num' : 'ss-num'}>{v}</span> },
                      { title: 'Waiting for co-signature', dataIndex: 'pending_cosign', align: 'right', sorter: (a, b) => a.pending_cosign - b.pending_cosign },
                    ]}
                  />
                </Card>
              )}
              <Card size="small" title={`Unsigned notes (${notes.length})`} className="cl-card cl-card-flush">
                <Table<UnsignedNote> rowKey="id" size="small" columns={noteColumns} dataSource={notes} pagination={notes.length > 25 ? { pageSize: 25 } : false} scroll={{ x: 'max-content' }} showSorterTooltip={false} locale={{ emptyText: <Blank>{bucket || author ? 'No notes match.' : 'Every note is signed.'}</Blank> }} />
              </Card>
            </div>
          );
        }}
      </Loadable>
      {can('form_response.view') && (
        <Card size="small" title="Assessments due in the next 30 days" className="cl-card cl-card-flush">
          <Loadable query={assessments} rows={2}>
            {(data) => (
              <Table<DueItem>
                rowKey={(r) => `${r.episode_id}-${r.kind}-${r.response_id ?? ''}`} size="small" pagination={false} dataSource={data.items} scroll={{ x: 'max-content' }} locale={{ emptyText: <Blank>No assessments are due.</Blank> }}
                columns={[
                  { title: 'Member', key: 'member', render: (_, r) => <MemberLink id={r.member_id} name={name(r)} /> },
                  { title: 'Episode', dataIndex: 'episode_number' },
                  { title: 'What is due', dataIndex: 'kind', render: (v: string, r) => (r.response_id ? <Link to={`/forms/responses/${r.response_id}`}>{KIND[v] ?? v}</Link> : KIND[v] ?? v) },
                  { title: 'Due', dataIndex: 'due_date', render: (v: string | null, r) => <span>{formatDate(v)} {r.overdue || (v && v.slice(0, 10) < data.today) ? <Tag color="red" variant="outlined">Overdue</Tag> : null}</span> },
                ]}
              />
            )}
          </Loadable>
        </Card>
      )}
      {can('care_plan.view') && (
        <Card size="small" title="Care plans due in the next 30 days" className="cl-card cl-card-flush">
          <Loadable query={reviews} rows={2}>
            {(data) => {
              const rows = [
                ...data.reviews.map((r) => ({ key: `r-${r.id}`, member_id: r.member_id, member: name(r), what: <Link to={`/care-plans/${r.id}`}>Review of {r.number} version {r.version}</Link>, due: r.review_due, overdue: r.overdue })),
                ...data.plansDue.map((r) => ({ key: `p-${r.episode_id}`, member_id: r.member_id, member: name(r), what: <span>First care plan for {r.episode_number}</span>, due: r.care_plan_due, overdue: r.overdue })),
              ].sort((a, b) => a.due.localeCompare(b.due));
              return (
                <Table
                  rowKey="key" size="small" pagination={false} dataSource={rows} scroll={{ x: 'max-content' }} locale={{ emptyText: <Blank>No care plans are due.</Blank> }}
                  columns={[
                    { title: 'Member', key: 'member', render: (_, r) => <MemberLink id={r.member_id} name={r.member} /> },
                    { title: 'What is due', dataIndex: 'what' },
                    { title: 'Due', dataIndex: 'due', render: (v: string, r) => <span>{formatDate(v)} {r.overdue ? <Tag color="red" variant="outlined">Overdue</Tag> : null}</span> },
                  ]}
                />
              );
            }}
          </Loadable>
        </Card>
      )}
      {can('calendar_event.view') && (
        <Card size="small" title="Completed visits without a note" className="cl-card">
          <Suspense fallback={<Skeleton active />}><MissingNotes /></Suspense>
        </Card>
      )}
    </div>
  );
}
