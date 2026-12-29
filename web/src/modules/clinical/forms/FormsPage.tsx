// Assessments and forms: what is due across my members, what was asked of members and not yet sent in, and the forms to start. Time points of
// repeating forms show across members. Precedent: REDCap's record status dashboard and Phreesia's intake queue.
import { OneFormPage, Responses } from './ResponsesPage';
import { useQuery } from '@tanstack/react-query';
import { Button, Input } from 'antd';
import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { LeftOut } from '../../../platform/LeftOut';
import { api } from '../../../lib/api';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { DataTable } from '../../../platform/DataTable';
import { PartsFrame } from '../../../platform/PartsFrame';
import { Narrow, States } from '../../../platform/Views';
import { Icon } from '../../../ui/Icon';
import { MoreActions, Nothing, Status, type Tone } from '../../../ui/Page';
import { useSize } from '../../../ui/size';
import { languagesOf, useClinical, type FormRow } from '../api';
import { LoadError, Loadable, NoDueDate } from '../shared';
import { Received, useReceived } from './Received';
import { StartFormModal } from './StartForm';
import '../../../styles/clinical.css';
import '../../../styles/assessment.css';

interface DueItem { episode_id: string; member_id: string; first_name: string | null; last_name: string | null; due_date: string | null; kind: string; overdue: boolean; why?: string; authorization_id?: string | null; form_id?: string; response_id?: string | null; care_manager_id?: string | null }
/** A reassessment or a care plan review that is owed, with where its date comes from. */
interface Owed { kind: 'reassessment' | 'plan_review' | 'rule'; what?: string; episode_id?: string; form_id?: string | null; waiting_id?: string | null; id: string; member_id: string; member: string; title: string; due: string; overdue: boolean; source: string; owner_id?: string | null }
/** One line of the due list, whichever of the two it came from. */
interface DueRow { key: string; memberId: string; member: string; what: string; due: string | null; overdue: boolean; owner: string | null; source?: string; undated?: DueItem; to?: string; start?: { formId?: string; memberId: string; memberName: string; episodeId: string } }
interface Asked { id: string; number: string; name: string; member_id: string; member: string; due_date: string | null; sent_how: string }
const memberName = (r: DueItem) => [r.last_name, r.first_name].filter(Boolean).join(', ');
const KIND: Record<string, string> = { initial: 'First assessment', in_review: 'First assessment, signed, in review', reassessment: 'Reassessment', in_progress: 'Assessment in progress', time_point: 'Time point' };
/** Why a form cannot be started yet, or null. */
const blocked = (f: FormRow) => (f.wording_pending ? 'Wording not loaded' : f.license_confirm_needed && !f.license_confirmed_at ? 'License not confirmed' : null);
type Scheduled = FormRow & { rules?: { schedule?: { points?: Array<{ label: string }> } } };

export function FormsPage() {
  const [params] = useSearchParams(); const form = params.get('tab') === 'responses' ? params.get('form') : null;
  return form ? <OneFormPage formId={form} /> : <Forms />;
}
function Forms() {
  const navigate = useNavigate();
  const { can, option, meta, personName } = useMeta(); const phone = useSize() === 'phone'; const categoryOf = (f: FormRow) => option('form_category', f.category)?.label ?? f.category;
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') ?? 'due';
  const [mine, setMine] = useState(true);
  const [q, setQ] = useState('');
  const [start, setStart] = useState<{ who?: 'member'; formId?: string; memberId?: string; memberName?: string; episodeId?: string } | null>(null);
  const due = useClinical<{ today: string; items: DueItem[] }>(['assessments-due', mine], `/assessments/due?withinDays=30${mine ? '&mine=true' : ''}`);
  const owed = useClinical<{ items: Owed[] }>(['assessment-compliance'], '/assessment-compliance');
  const owedRows: DueRow[] = [
    ...(due.data?.items ?? []).map((r): DueRow => ({ key: `${r.episode_id}-${r.kind}-${r.due_date}-${r.form_id ?? r.response_id ?? ''}`, memberId: r.member_id, member: memberName(r), what: r.kind === 'time_point' ? r.why ?? 'Time point' : KIND[r.kind] ?? r.kind, due: r.due_date, overdue: r.overdue, owner: r.care_manager_id ?? null, undated: r.due_date ? undefined : r,
      ...(r.response_id && (r.kind === 'in_progress' || r.kind === 'in_review') ? { to: `/forms/responses/${r.response_id}` } : { start: { formId: r.form_id, memberId: r.member_id, memberName: memberName(r), episodeId: r.episode_id } }) })),
    ...(owed.data?.items ?? []).filter((r) => (r.kind !== 'rule' || r.what === 'form') && (!mine || r.owner_id === meta.user.id)).map((r): DueRow => ({ key: `${r.kind}-${r.id}`, memberId: r.member_id, member: r.member, what: r.kind === 'rule' ? r.title : r.kind === 'plan_review' ? `Plan review: ${r.title}` : `Reassessment: ${r.title}`, due: r.due, overdue: r.overdue, owner: r.owner_id ?? null, source: r.source, ...(r.kind === 'rule' && !r.waiting_id ? { start: { formId: r.form_id ?? undefined, memberId: r.member_id, memberName: r.member, episodeId: r.episode_id! } } : { to: r.kind === 'plan_review' ? `/care-plans/${r.id}` : `/forms/responses/${r.waiting_id ?? r.id}` }) })),
  ].sort((a, b) => (a.due ?? '9999').localeCompare(b.due ?? '9999'));
  // Somebody without members of their own (a supervisor, an administrator) would open on an empty list while work waits under All.
  const [chose, setChose] = useState(false); const none = mine && !chose && !due.isLoading && !owed.isLoading && !due.error && !owed.error && owedRows.length === 0;
  useEffect(() => { if (none) setMine(false); }, [none]);
  const asked = useQuery({ queryKey: ['clinical', 'assignments', 'all'], queryFn: () => api<{ assignments: Asked[] }>('/api/forms/assignments'), enabled: can('form_assignment.view') });
  const received = useReceived('new', can('intake.mailbox') && can('form_response.view'));
  const forms = useClinical<{ forms: Scheduled[] }>(['forms', 'startable'], '/forms?status=published');
  const library = (forms.data?.forms ?? []).filter((f) => f.status === 'published' && f.category !== 'note_template' && (!q || f.name.toLowerCase().includes(q.toLowerCase())));
  const scheduled = library.filter((f) => f.rules?.schedule?.points?.length);
  const startable = (f: FormRow) => !blocked(f) && can('form_response.create');
  return (
    <PartsFrame title="Assessments" actions={<>
        <MoreActions items={[
          ...(can('forms.assign') ? [{ key: 'assign', label: 'Assign forms', onClick: () => setStart({ who: 'member' as const }) }] : []),
          ...(can('form_definition.view') ? [{ key: 'manage', label: 'Forms and note templates', onClick: () => navigate('/setup/forms') }] : []),
        ]} />
        {can('form_response.create') && <Button type="primary" onClick={() => setStart({})}>Start form</Button>}
      </>}
      between={<States value={tab} go={(key) => setParams(key === 'due' ? {} : { tab: key }, { replace: true })} options={[
        { value: 'due', label: 'Due', count: owedRows.length },
        can('form_assignment.view') && { value: 'assigned', label: 'Assigned', count: asked.data?.assignments.length },
        (received.data?.used || tab === 'received') && { value: 'received', label: 'From website', count: received.data?.waiting },
        scheduled.length > 0 && { value: 'points', label: 'Time points' },
        { value: 'forms', label: 'Forms' },
        { value: 'responses', label: 'Responses' },
      ]} />}>
      {tab === 'responses' && <Responses />}
      {tab === 'due' && (
        <>
          <div className="ss-list-toolbar"><Narrow label="Whose members" value={mine ? 'mine' : 'all'} onChange={(v) => { setChose(true); setMine(v === 'mine'); }} options={[{ value: 'mine', label: 'My members' }, { value: 'all', label: 'Everyone’s members' }]} /></div>
          <LeftOut />
          {due.error ?? owed.error ? <LoadError error={due.error ?? owed.error} onRetry={() => { void due.refetch(); void owed.refetch(); }} /> : (
            <DataTable<DueRow> className="pg-rows" when={(r) => (r.overdue ? <Status tone="bad">Overdue</Status> : r.due ? formatDate(r.due) : 'No due date')} rowKey="key" loading={due.isLoading || owed.isLoading} dataSource={owedRows} pagination={{ pageSize: 25, hideOnSinglePage: true }} locale={{ emptyText: <Nothing sign="check" title="No assessments due" /> }} cards={['Assessment', 'Due']}
              opens={{ to: (r) => r.to, run: (r) => (r.to ? void navigate(r.to) : r.start && setStart(r.start)), when: (r) => Boolean(r.to) || can('form_response.create') }}
              columns={[
                { title: 'Member', key: 'm', render: (_, r) => <strong>{r.member}</strong> },
                { title: 'Assessment', key: 'k', render: (_, r) => r.what },
                { title: 'Due', key: 'd', render: (_, r) => (r.due ? <div>{formatDate(r.due)} {r.overdue && <Status tone="bad">Overdue</Status>}{r.source && <div><small>{r.source}</small></div>}</div> : <div><Status tone="warn">No due date</Status>{r.undated && <div className="l-small"><NoDueDate item={r.undated} bare /></div>}</div>) },
                { title: 'Owner', key: 'o', render: (_, r) => (r.owner ? personName(r.owner) : 'Unassigned') },
              ]} />
          )}
        </>
      )}
      {tab === 'assigned' && (
        <Loadable query={asked}>
          {(d) => (
            <DataTable<Asked> className="pg-rows" when={(r) => (r.due_date ? formatDate(r.due_date) : 'No due date')} opens={{ to: (r) => `/o/member/${r.member_id}?tab=chart-assessments` }} rowKey="id" dataSource={d.assignments} pagination={{ pageSize: 25, hideOnSinglePage: true }} locale={{ emptyText: <Nothing sign="check" title="No forms waiting" /> }} cards={['Member', 'Due']}
              columns={[
                { title: 'Form', key: 'n', render: (_, r) => <b>{r.name}</b> },
                { title: 'Member', dataIndex: 'member' },
                { title: 'Due', key: 'd', render: (_, r) => (r.due_date ? <>{formatDate(r.due_date)} {r.due_date < (due.data?.today ?? '') && <Status tone="bad">Overdue</Status>}</> : <span className="l-quiet">No due date</span>) },
                { title: 'Sent as', dataIndex: 'sent_how' },
              ]} />
          )}
        </Loadable>
      )}
      {tab === 'received' && <Received />}
      {tab === 'points' && scheduled.map((f) => <Grid key={f.id} form={f} />)}
      {tab === 'forms' && (
        <>
          <div className="ss-list-toolbar"><Input className="ss-list-search" prefix={<Icon name="search" />} allowClear placeholder="Search forms" aria-label="Search forms" value={q} onChange={(e) => setQ(e.target.value)} /></div>
          <Loadable query={forms}>
            {() => (
              <DataTable<Scheduled> className="pg-rows" opens={{ run: (f) => { if (startable(f)) setStart({ formId: f.id }); else navigate(`/forms?tab=responses&form=${f.id}`); } }} rowKey="id" dataSource={library} pagination={{ pageSize: 25, hideOnSinglePage: true }} locale={{ emptyText: 'No forms' }} cards={[]}
                columns={[
                  { title: phone ? '' : 'Form', key: 'name', render: (_, f) => <><b>{f.name}</b>{phone && <div><small>{[categoryOf(f), languagesOf(f)].join(' · ')}</small></div>}{blocked(f) && <div className="rs-why l-quiet l-small"><Icon name="lock" />{phone ? `Locked: ${blocked(f)!.toLowerCase()}` : `${blocked(f)}. An administrator confirms it before the form can be started.`}</div>}</> },
                  ...(phone ? [] : [{ title: 'Category', key: 'cat', render: (_: unknown, f: Scheduled) => categoryOf(f) }, { title: 'Languages', key: 'lang', render: (_: unknown, f: Scheduled) => languagesOf(f) }]),
                  { title: '', key: 'act', align: 'right', render: (_, f) => <MoreActions items={[{ key: 'r', label: 'Responses', onClick: () => navigate(`/forms?tab=responses&form=${f.id}`) }]} /> },
                ]} />
            )}
          </Loadable>
        </>
      )}
      {start && <StartFormModal open who={start.who} formId={start.formId} memberId={start.memberId} memberName={start.memberName} episodeId={start.episodeId} onClose={() => { setStart(null); void asked.refetch(); }} />}
    </PartsFrame>
  );
}

const POINT: Record<string, [Tone, string]> = { done: ['good', 'Done'], due: ['warn', 'Due'], missed: ['bad', 'Missed'], upcoming: ['none', 'Upcoming'] };
interface GridRow { episodeId: string; memberId: string; member: string; points: Array<{ label: string; due: string; state: string; responseId: string | null }> }
function Grid({ form }: { form: FormRow }) {
  const q = useQuery({ queryKey: ['clinical', 'grid', form.id], queryFn: () => api<{ points: Array<{ label: string }>; rows: GridRow[] }>(`/api/forms/${form.id}/grid`) });
  return (
    <section className="cl-grid-block">
      <h2>{form.name}</h2>
      <LeftOut />
      <Loadable query={q}>
        {(d) => (
          <DataTable<GridRow> opens={{ to: (r) => `/o/member/${r.memberId}?tab=chart-assessments` }} rowKey="episodeId" dataSource={d.rows} pagination={{ pageSize: 25, hideOnSinglePage: true }} locale={{ emptyText: 'No open cases' }} scroll={{ x: 'max-content' }} cards={d.points.map((p) => p.label)}
            columns={[
              { title: 'Member', key: 'm', render: (_, r) => <b>{r.member}</b> },
              ...d.points.map((p, i) => ({ title: p.label, key: p.label, render: (_: unknown, r: GridRow) => { const x = r.points[i]!; const tag = <Status tone={POINT[x.state]?.[0] ?? 'none'}>{POINT[x.state]?.[1]} · {formatDate(x.due)}</Status>; return x.responseId ? <a href={`/forms/responses/${x.responseId}`}>{tag}</a> : tag; } })),
            ]} />
        )}
      </Loadable>
    </section>
  );
}

