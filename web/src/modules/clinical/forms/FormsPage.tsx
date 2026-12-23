// Assessments and forms: what is due across my members, what was asked of members and not yet sent in, and the forms to start. Time points of
// repeating forms show across members. Precedent: REDCap's record status dashboard and Phreesia's intake queue.
import { useQuery } from '@tanstack/react-query';
import { Button, Input, Segmented, Tabs } from 'antd';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { api } from '../../../lib/api';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { DataTable } from '../../../platform/DataTable';
import { Icon } from '../../../ui/Icon';
import { Head, MoreActions, Page, Status, type Tone } from '../../../ui/Page';
import { useSize } from '../../../ui/size';
import { languagesOf, useClinical, type FormRow } from '../api';
import { Loadable, MemberLink, NoDueDate } from '../shared';
import { AssignDrawer } from './Assign';
import { StartFormModal } from './StartForm';
import '../../../styles/clinical.css';

interface DueItem { episode_id: string; member_id: string; first_name: string | null; last_name: string | null; due_date: string | null; kind: string; overdue: boolean; why?: string; authorization_id?: string | null; form_id?: string; response_id?: string | null }
interface Asked { id: string; number: string; name: string; member_id: string; member: string; due_date: string | null; sent_how: string }
const memberName = (r: DueItem) => [r.last_name, r.first_name].filter(Boolean).join(', ');
const KIND: Record<string, string> = { initial: 'First assessment', reassessment: 'Reassessment', in_progress: 'Assessment in progress', time_point: 'Time point' };
type Scheduled = FormRow & { rules?: { schedule?: { points?: Array<{ label: string }> } } };

export function FormsPage() {
  const navigate = useNavigate();
  const { can, option } = useMeta(); const phone = useSize() === 'phone'; const categoryOf = (f: FormRow) => option('form_category', f.category)?.label ?? f.category;
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') ?? 'due';
  const [mine, setMine] = useState(true);
  const [q, setQ] = useState('');
  const [assigning, setAssigning] = useState(false);
  const [start, setStart] = useState<{ formId?: string; memberId?: string; memberName?: string; episodeId?: string } | null>(null);
  const due = useClinical<{ today: string; items: DueItem[] }>(['assessments-due', mine], `/assessments/due?withinDays=30${mine ? '&mine=true' : ''}`);
  const asked = useQuery({ queryKey: ['clinical', 'assignments', 'all'], queryFn: () => api<{ assignments: Asked[] }>('/api/forms/assignments'), enabled: can('form_assignment.view') });
  const forms = useClinical<{ forms: Scheduled[] }>(['forms', 'startable'], '/forms?status=published');
  const library = (forms.data?.forms ?? []).filter((f) => f.status === 'published' && f.category !== 'note_template' && (!q || f.name.toLowerCase().includes(q.toLowerCase())));
  const scheduled = library.filter((f) => f.rules?.schedule?.points?.length);
  const startable = (f: FormRow) => !f.wording_pending && !(f.license_confirm_needed && !f.license_confirmed_at) && can('form_response.create');
  return (
    <Page>
      <Head title="Assessments" tab="Assessments" actions={<>
        <MoreActions items={[
          { key: 'responses', label: 'Form responses', onClick: () => navigate('/forms/responses') },
          ...(can('form_definition.view') ? [{ key: 'manage', label: 'Forms', onClick: () => navigate('/setup/forms') }] : []),
        ]}>{can('forms.assign') && <Button onClick={() => setAssigning(true)}>Assign forms</Button>}</MoreActions>
        {can('form_response.create') && <Button type="primary" icon={<Icon name="plus" />} onClick={() => setStart({})}>Start form</Button>}
      </>} />
      <Tabs activeKey={tab} onChange={(key) => setParams(key === 'due' ? {} : { tab: key }, { replace: true })} items={[
        { key: 'due', label: `Due (${due.data?.items.length ?? 0})` },
        ...(can('form_assignment.view') ? [{ key: 'assigned', label: `Assigned (${asked.data?.assignments.length ?? 0})` }] : []),
        ...(scheduled.length ? [{ key: 'points', label: 'Time points' }] : []),
        { key: 'forms', label: 'Forms' },
      ]} />
      {tab === 'due' && (
        <>
          <div className="clb-filters"><Segmented aria-label="Whose members" value={mine ? 'mine' : 'all'} onChange={(v) => setMine(v === 'mine')} options={[{ value: 'mine', label: 'My members' }, { value: 'all', label: 'All' }]} /></div>
          <Loadable query={due}>
            {(d) => (
              <DataTable<DueItem> opens={{ run: (r) => (r.response_id && r.kind === 'in_progress' ? navigate(`/forms/responses/${r.response_id}`) : setStart({ formId: r.form_id, memberId: r.member_id, memberName: memberName(r), episodeId: r.episode_id })) }} rowKey={(r) => `${r.episode_id}-${r.kind}-${r.due_date}-${r.form_id ?? r.response_id ?? ''}`} dataSource={d.items} pagination={{ pageSize: 25, hideOnSinglePage: true }} locale={{ emptyText: 'No assessments due' }} cards={['Due', 'Assessment']}
                columns={[
                  { title: 'Member', key: 'm', render: (_, r) => <MemberLink id={r.member_id} name={memberName(r)} /> },
                  { title: 'Assessment', key: 'k', render: (_, r) => (r.kind === 'time_point' ? r.why : KIND[r.kind] ?? r.kind) },
                  { title: 'Due', key: 'd', render: (_, r) => (r.due_date ? <>{formatDate(r.due_date)} {r.overdue && <Status tone="bad">Overdue</Status>}</> : <NoDueDate item={r} />), sorter: (a, b) => (a.due_date ?? '').localeCompare(b.due_date ?? ''), defaultSortOrder: 'ascend' },
                ]} />
            )}
          </Loadable>
        </>
      )}
      {tab === 'assigned' && (
        <Loadable query={asked}>
          {(d) => (
            <DataTable<Asked> opens={{ to: (r) => `/o/member/${r.member_id}?tab=chart-assessments` }} rowKey="id" dataSource={d.assignments} pagination={{ pageSize: 25, hideOnSinglePage: true }} locale={{ emptyText: 'No forms waiting' }} cards={['Due', 'Name']}
              columns={[
                { title: 'Member', key: 'm', render: (_, r) => <b>{r.member}</b> },
                { title: 'Name', dataIndex: 'name' },
                { title: 'Due', key: 'd', render: (_, r) => (r.due_date ? <>{formatDate(r.due_date)} {r.due_date < (due.data?.today ?? '') && <Status tone="bad">Overdue</Status>}</> : '') },
                { title: 'Sent by', dataIndex: 'sent_how' },
              ]} />
          )}
        </Loadable>
      )}
      {tab === 'points' && scheduled.map((f) => <Grid key={f.id} form={f} />)}
      {tab === 'forms' && (
        <>
          <div className="clb-filters"><Input.Search allowClear placeholder="Search forms" aria-label="Search forms" onChange={(e) => setQ(e.target.value)} /></div>
          <Loadable query={forms}>
            {() => (
              <DataTable<Scheduled> opens={{ run: (f) => { if (startable(f)) setStart({ formId: f.id }); else navigate(`/forms/responses?form=${f.id}`); } }} rowKey="id" dataSource={library} pagination={{ pageSize: 25, hideOnSinglePage: true }} locale={{ emptyText: 'No forms' }} cards={['Status']}
                columns={[
                  { title: 'Form', key: 'name', render: (_, f) => <><b>{f.name}</b>{phone && <div><small>{[categoryOf(f), languagesOf(f)].join(' · ')}</small></div>}</> },
                  ...(phone ? [] : [{ title: 'Category', key: 'cat', render: (_: unknown, f: Scheduled) => categoryOf(f) }, { title: 'Languages', key: 'lang', render: (_: unknown, f: Scheduled) => languagesOf(f) }]),
                  { title: 'Status', key: 'ready', render: (_, f) => (f.wording_pending || (f.license_confirm_needed && !f.license_confirmed_at) ? <Status tone="warn">License not confirmed</Status> : null) },
                  { title: '', key: 'act', align: 'right', render: (_, f) => <MoreActions items={[{ key: 'r', label: 'Responses', onClick: () => navigate(`/forms/responses?form=${f.id}`) }]} /> },
                ]} />
            )}
          </Loadable>
        </>
      )}
      <AssignDrawer open={assigning} onClose={() => { setAssigning(false); void asked.refetch(); }} />
      {start && <StartFormModal open formId={start.formId} memberId={start.memberId} memberName={start.memberName} episodeId={start.episodeId} onClose={() => setStart(null)} />}
    </Page>
  );
}

const POINT: Record<string, [Tone, string]> = { done: ['good', 'Done'], due: ['warn', 'Due'], missed: ['bad', 'Missed'], upcoming: ['none', 'Upcoming'] };
interface GridRow { episodeId: string; memberId: string; member: string; points: Array<{ label: string; due: string; state: string; responseId: string | null }> }
function Grid({ form }: { form: FormRow }) {
  const q = useQuery({ queryKey: ['clinical', 'grid', form.id], queryFn: () => api<{ points: Array<{ label: string }>; rows: GridRow[] }>(`/api/forms/${form.id}/grid`) });
  return (
    <section className="cl-grid-block">
      <h2>{form.name}</h2>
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

