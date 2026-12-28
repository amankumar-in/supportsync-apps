// Documentation that is due, one list at a time: notes to sign, assessments, care plans, what a health plan asks for, and visits nobody wrote a note for.
// Precedent: Epic In Basket's chart completion and Credible's overdue documentation list.
import { Select, Skeleton } from 'antd';
import { lazy, Suspense, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { DataTable } from '../../../platform/DataTable';
import { LeftOut } from '../../../platform/LeftOut';
import { MoreFilters, Narrow } from '../../../platform/Views';
import { Status, type Tone } from '../../../ui/Page';
import { useClinical } from '../api';
import { StartFormModal } from '../forms/StartForm';
import { Loadable, NoDueDate, usePickLabel, type UndatedCase } from '../shared';

const MissingNotes = lazy(() => import('../../calendar/RequestsPage').then((m) => ({ default: m.MissingNotes })));

interface Aging { bucket: string; hoursLeft: number; daysOverdue: number }
interface UnsignedNote { id: string; number: string; type: string; status: string; service_date: string; member_id: string; first_name: string | null; last_name: string | null; author_id: string; author_name: string | null; late_entry: boolean | null; sign_due_at: string | null; cosigner_name: string | null; returned_at: string | null; return_comment: string | null; aging: Aging | null; days_waiting_for_cosign: number | null }
interface UnsignedView { scope: string; signDueHours: number; counts: Record<string, number>; byAuthor: Array<{ author_id: string; author_name: string | null; drafts: number; overdue: number; pending_cosign: number; oldest_cosign_days: number | null; average_days: number | null; signed: number }>; notes: UnsignedNote[] }
interface DueItem { episode_id: string | null; episode_number: string | null; member_id: string; first_name: string | null; last_name: string | null; due_date: string | null; kind: string; overdue?: boolean; response_id?: string | null; why?: string; authorization_id?: string | null }
interface ReviewsDue { today: string; reviews: Array<{ id: string; number: string; version: number; review_due: string; member_id: string; first_name: string | null; last_name: string | null; care_manager_name: string | null; overdue: boolean }>; plansDue: Array<{ episode_id: string; episode_number: string; member_id: string; first_name: string | null; last_name: string | null; care_plan_due: string; overdue: boolean }>; undated: UndatedCase[] }
/** A document asked for by a confirmed rule of a health plan or program. */
interface Owed { kind: string; id: string; member_id: string; member: string; title: string; due: string; overdue: boolean; source: string; owner_id?: string | null; what?: string; episode_id?: string; form_id?: string | null; waiting_id?: string | null }
type Scope = 'mine' | 'team' | 'all'; type View = 'notes' | 'authors' | 'assessments' | 'plans' | 'rules' | 'visits';

const name = (r: { first_name: string | null; last_name: string | null }) => [r.last_name, r.first_name].filter(Boolean).join(', ');
const days = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;
const BUCKETS = [{ value: 'due_soon', label: 'Due within 24 hours' }, { value: 'overdue', label: 'Overdue' }, { value: 'overdue_7_days', label: 'Overdue 7+ days' }, { value: 'overdue_30_days', label: 'Overdue 30+ days' }, { value: 'pending_cosign', label: 'Pending co-signature' }, { value: 'returned', label: 'Returned' }, { value: 'not_due', label: 'Not due' }];
const KIND: Record<string, string> = { initial: 'Initial assessment', reassessment: 'Reassessment', in_progress: 'Assessment in progress', time_point: 'Time point' };

/** How long a note has, or whom it waits for. */
function standing(note: UnsignedNote): [Tone, string] | null {
  if (note.status === 'pending_cosign') { const waits = note.days_waiting_for_cosign; return [waits !== null && waits >= 3 ? 'warn' : 'none', `Waiting for ${note.cosigner_name ?? 'a co-signer'}${waits ? `, ${days(waits)}` : ''}`]; }
  const a = note.aging; if (!a) return null; const hours = Math.max(1, Math.round(a.hoursLeft));
  if (a.bucket === 'not_due' || a.bucket === 'due_soon') return [a.bucket === 'due_soon' ? 'warn' : 'none', `Due in ${hours} ${hours === 1 ? 'hour' : 'hours'}`];
  return ['bad', a.daysOverdue < 1 ? 'Overdue' : `Overdue ${days(a.daysOverdue)}`];
}
const Due = ({ on, late }: { on: string; late: boolean }) => <>{formatDate(on)} {late && <Status tone="bad">Overdue</Status>}</>;

export function Documentation() {
  const { can, meta } = useMeta(); const label = usePickLabel(); const navigate = useNavigate(); const [params, setParams] = useSearchParams(); const supervisor = can('notes.cosign');
  const [scope, setScope] = useState<Scope>(supervisor ? 'all' : 'mine'); const [bucket, setBucket] = useState<string | null>(null); const [author, setAuthor] = useState<string | null>(null); const [start, setStart] = useState<Owed | null>(null);
  const mine = scope === 'mine' ? '&mine=1' : '';
  const unsigned = useClinical<UnsignedView>(['notes-unsigned', scope], `/notes/unsigned?scope=${scope}`, { keep: true });
  const assessments = useClinical<{ today: string; items: DueItem[] }>(['assessments-due', scope], can('form_response.view') ? `/assessments/due?withinDays=30${mine}` : null);
  const reviews = useClinical<ReviewsDue>(['plan-reviews-due', scope], can('care_plan.view') ? `/care-plans/reviews-due?withinDays=30${mine}` : null);
  const owed = useClinical<{ items: Owed[] }>(['assessment-compliance'], '/assessment-compliance');
  const rules = (owed.data?.items ?? []).filter((r) => r.kind === 'rule' && (scope !== 'mine' || r.owner_id === meta.user.id));
  const plans = [
    ...(reviews.data?.reviews ?? []).map((r) => ({ key: `r-${r.id}`, member_id: r.member_id, member: name(r), what: `Review of ${r.number}, version ${r.version}`, to: `/care-plans/${r.id}`, due: r.review_due as string | null, overdue: r.overdue, undated: null as UndatedCase | null })),
    ...(reviews.data?.plansDue ?? []).map((r) => ({ key: `p-${r.episode_id}`, member_id: r.member_id, member: name(r), what: 'First care plan', to: `/care-plans/start?episode=${r.episode_id}`, due: r.care_plan_due as string | null, overdue: r.overdue, undated: null as UndatedCase | null })),
    ...(reviews.data?.undated ?? []).map((r) => ({ key: `u-${r.episode_id}`, member_id: r.member_id, member: name(r), what: 'First care plan', to: `/care-plans/start?episode=${r.episode_id}`, due: null as string | null, overdue: false, undated: r as UndatedCase | null })),
  ].sort((a, b) => (a.due ?? '9999').localeCompare(b.due ?? '9999'));
  const counted = (text: string, n: number | undefined) => (n ? `${text} (${n})` : text);
  const views: Array<{ value: View; label: string }> = [
    { value: 'notes', label: counted('Notes to sign', unsigned.data?.notes.length) }, ...(supervisor && scope !== 'mine' ? [{ value: 'authors' as const, label: 'By author' }] : []),
    ...(can('form_response.view') ? [{ value: 'assessments' as const, label: counted('Assessments', assessments.data?.items.length) }] : []), ...(can('care_plan.view') ? [{ value: 'plans' as const, label: counted('Care plans', plans.length) }] : []),
    ...(rules.length ? [{ value: 'rules' as const, label: counted('Health plan rules', rules.length) }] : []), ...(can('calendar_event.view') ? [{ value: 'visits' as const, label: 'Visits without notes' }] : []),
  ];
  const view = views.some((v) => v.value === params.get('show')) ? params.get('show') as View : 'notes';
  const show = (v: View) => setParams((p) => { const n = new URLSearchParams(p); if (v === 'notes') n.delete('show'); else n.set('show', v); return n; }, { replace: true });
  const notes = (unsigned.data?.notes ?? []).filter((n) => (!author || n.author_id === author) && (!bucket || (bucket === 'pending_cosign' ? n.status === 'pending_cosign' : bucket === 'returned' ? Boolean(n.returned_at) && n.status === 'draft' : n.aging?.bucket === bucket)));
  const open = (r: Owed) => {
    if (r.waiting_id) void navigate(r.what === 'note' ? `/notes/${r.waiting_id}` : r.what === 'form' ? `/forms/responses/${r.waiting_id}` : `/care-plans/${r.waiting_id}`);
    else if (r.what === 'form') setStart(r); else void navigate(r.what === 'note' ? `/o/member/${r.member_id}?tab=chart-notes` : `/o/member/${r.member_id}?tab=chart-care-plan`);
  };
  const page = { pageSize: 25, hideOnSinglePage: true };
  return (
    <>
      <div className="ss-list-toolbar">
        <Narrow<View> label="Documents" value={view} onChange={show} options={views} />
        {supervisor && view !== 'visits' && <Narrow<Scope> label="Whose documents" value={scope} onChange={(v) => { setScope(v); setAuthor(null); if (v === 'mine' && view === 'authors') show('notes'); }} options={[{ value: 'all', label: 'Everyone' }, { value: 'team', label: 'My team' }, { value: 'mine', label: 'Mine' }]} />}
        {view === 'notes' && <span className="ss-toolbar-spacer" />}
        {view === 'notes' && <MoreFilters active={[bucket, author].filter(Boolean).length}>
          <Select allowClear placeholder="Any status" aria-label="Status" value={bucket} onChange={(v) => setBucket(v ?? null)} options={BUCKETS} />
          {(unsigned.data?.byAuthor.length ?? 0) > 1 && <Select allowClear showSearch={{ optionFilterProp: 'label' }} placeholder="Any author" aria-label="Author" value={author} onChange={(v) => setAuthor(v ?? null)} options={unsigned.data!.byAuthor.map((a) => ({ value: a.author_id, label: a.author_name ?? 'Unknown' }))} />}
        </MoreFilters>}
      </div>
      {view !== 'visits' && <LeftOut />}
      {view === 'notes' && <Loadable query={unsigned}>{() => (
        <DataTable<UnsignedNote> opens={{ to: (n) => `/notes/${n.id}` }} rowKey="id" dataSource={notes} pagination={page} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No notes to sign' }} cards={['Status', 'Date of service']} columns={[
          { title: 'Member', key: 'member', render: (_, n) => <strong>{name(n)}</strong> },
          { title: 'Type', key: 'type', render: (_, n) => <>{label('note_type', n.type)} {n.returned_at && n.status === 'draft' && <Status tone="warn">Returned</Status>}</> },
          { title: 'Date of service', key: 'date', render: (_, n) => <>{formatDate(n.service_date)} {n.late_entry && <Status tone="warn">Late entry</Status>}</> },
          { title: 'Author', key: 'author', render: (_, n) => n.author_name ?? '' },
          { title: 'Status', key: 'due', render: (_, n) => { const s = standing(n); return s && <Status tone={s[0]}>{s[1]}</Status>; } },
        ]} />)}</Loadable>}
      {view === 'authors' && <Loadable query={unsigned}>{(d) => (
        <DataTable opens={{ run: (a) => { setAuthor(a.author_id); show('notes'); } }} rowKey="author_id" dataSource={d.byAuthor} pagination={page} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No notes to sign' }} cards={['Not signed', 'Overdue']} columns={[
          { title: 'Author', key: 'author', render: (_, a) => <strong>{a.author_name ?? 'Unknown'}</strong> },
          { title: 'Not signed', key: 'drafts', align: 'right', render: (_, a) => a.drafts },
          { title: 'Overdue', key: 'overdue', align: 'right', render: (_, a) => (a.overdue ? <Status tone="bad">{a.overdue}</Status> : 0) },
          { title: 'Pending co-signature', key: 'cosign', align: 'right', render: (_, a) => a.pending_cosign },
          { title: 'Longest wait', key: 'wait', align: 'right', render: (_, a) => (a.oldest_cosign_days === null ? '' : days(a.oldest_cosign_days)) },
          { title: 'Service to signature, last 90 days', key: 'avg', align: 'right', render: (_, a) => (a.average_days === null ? 'No signed notes' : days(a.average_days)) },
        ]} />)}</Loadable>}
      {view === 'assessments' && <Loadable query={assessments}>{(d) => (
        <DataTable<DueItem> opens={{ to: (r) => (r.response_id ? `/forms/responses/${r.response_id}` : `/o/member/${r.member_id}?tab=chart-assessments`) }} rowKey={(r) => `${r.episode_id}-${r.kind}-${r.response_id ?? ''}-${r.due_date ?? ''}`} dataSource={d.items} pagination={page} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No assessments due' }} cards={['Due', 'Assessment']} columns={[
          { title: 'Member', key: 'member', render: (_, r) => <strong>{name(r)}</strong> },
          { title: 'Assessment', key: 'what', render: (_, r) => (r.kind === 'time_point' ? r.why ?? KIND.time_point : KIND[r.kind] ?? r.kind) },
          { title: 'Due', key: 'due', render: (_, r) => (r.due_date ? <Due on={r.due_date} late={Boolean(r.overdue) || r.due_date.slice(0, 10) < d.today} /> : <NoDueDate item={r} />) },
        ]} />)}</Loadable>}
      {view === 'plans' && <Loadable query={reviews}>{() => (
        <DataTable opens={{ to: (r) => r.to }} rowKey="key" dataSource={plans} pagination={page} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No care plans due' }} cards={['Due', 'Care plan']} columns={[
          { title: 'Member', key: 'member', render: (_, r) => <strong>{r.member}</strong> }, { title: 'Care plan', key: 'what', render: (_, r) => r.what },
          { title: 'Due', key: 'due', render: (_, r) => (r.undated ? <NoDueDate item={r.undated} /> : <Due on={r.due!} late={r.overdue} />) },
        ]} />)}</Loadable>}
      {view === 'rules' && <DataTable<Owed> opens={{ run: open }} rowKey="id" loading={owed.isLoading} dataSource={rules} pagination={page} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No documents due' }} cards={['Due', 'Document']} columns={[
        { title: 'Member', key: 'member', render: (_, r) => <strong>{r.member}</strong> }, { title: 'Document', key: 'what', render: (_, r) => r.title }, { title: 'Due', key: 'due', render: (_, r) => <Due on={r.due} late={r.overdue} /> }, { title: 'Source', key: 'source', render: (_, r) => r.source },
      ]} />}
      {view === 'visits' && <Suspense fallback={<Skeleton active />}><MissingNotes /></Suspense>}
      {start && <StartFormModal open formId={start.form_id ?? undefined} memberId={start.member_id} memberName={start.member} episodeId={start.episode_id} onClose={() => setStart(null)} />}
    </>
  );
}
