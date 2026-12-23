// Forms and screening tools: what is due across my members, and the library of forms to start. Precedents: Epic's "due" work list (one list of what is
// owed, with the reason a date is missing) and athenaOne's form library (one table; a row starts the form).
import { Button, Input, Segmented, Select, Tabs } from 'antd';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { DataTable } from '../../../platform/DataTable';
import { Icon } from '../../../ui/Icon';
import { Count, Head, MoreActions, Page, Status } from '../../../ui/Page';
import { useClinical, type FormRow } from '../api';
import { CATEGORY_LABELS } from '../builder/defs';
import { LoadError, MemberLink, NoDueDate } from '../shared';
import { StartFormModal } from './StartForm';
import '../../../styles/assessment.css';

interface DueItem { episode_id: string; member_id: string; first_name: string | null; last_name: string | null; due_date: string | null; kind: string; overdue: boolean; why?: string; authorization_id?: string | null; care_manager_id?: string | null; response_id?: string | null }
interface Owed { kind: 'reassessment' | 'plan_review'; id: string; member_id: string; member: string; title: string; due: string; overdue: boolean; source: string; owner_id?: string | null }
interface Row { key: string; memberId: string; member: string; what: string; due: string | null; overdue: boolean; owner: string | null; source?: string; undated?: DueItem; to?: string; start?: { memberId: string; memberName: string; episodeId: string } }

const WHAT: Record<string, string> = { initial: 'Assessment', reassessment: 'Reassessment', in_progress: 'Assessment in progress' };
const memberName = (r: DueItem) => [r.last_name, r.first_name].filter(Boolean).join(', ');
/** Why a form cannot be started yet, or null. */
const blocked = (f: FormRow) => (f.wording_pending ? 'Wording not loaded' : f.license_confirm_needed && !f.license_confirmed_at ? 'License not confirmed' : null);
const who = (f: FormRow) => { const by = f.who_may_fill ?? []; return by.includes('member') ? (by.includes('staff') || !by.length ? 'Staff or member' : 'Member') : 'Staff'; };

export function FormsPage() {
  const navigate = useNavigate();
  const { can, meta, personName } = useMeta();
  const [params, setParams] = useSearchParams();
  const tab = params.get('tab') === 'forms' ? 'forms' : 'due';
  const [mine, setMine] = useState(true);
  const [category, setCategory] = useState<string | null>(null);
  const [q, setQ] = useState('');
  const [start, setStart] = useState<{ formId?: string; memberId?: string; memberName?: string; episodeId?: string } | null>(null);
  const due = useClinical<{ today: string; items: DueItem[] }>(['assessments-due', mine], `/assessments/due?withinDays=30${mine ? '&mine=true' : ''}`);
  const owed = useClinical<{ items: Owed[] }>(['assessment-compliance'], '/assessment-compliance');
  const forms = useClinical<{ forms: FormRow[] }>(['forms', 'startable'], '/forms?status=published');
  const may = can('form_response.create');

  const rows: Row[] = [
    ...(due.data?.items ?? []).map((r): Row => ({ key: `${r.episode_id}-${r.kind}-${r.response_id ?? ''}`, memberId: r.member_id, member: memberName(r), what: WHAT[r.kind] ?? r.kind, due: r.due_date, overdue: r.overdue, owner: r.care_manager_id ?? null, undated: r.due_date ? undefined : r,
      to: r.response_id ? `/forms/responses/${r.response_id}` : undefined, start: r.response_id || !may ? undefined : { memberId: r.member_id, memberName: memberName(r), episodeId: r.episode_id } })),
    ...(owed.data?.items ?? []).filter((r) => !mine || r.owner_id === meta.user.id).map((r): Row => ({ key: r.id, memberId: r.member_id, member: r.member, what: r.kind === 'plan_review' ? `Plan review: ${r.title}` : `Reassessment: ${r.title}`, due: r.due, overdue: r.overdue, owner: r.owner_id ?? null, source: r.source, to: r.kind === 'plan_review' ? `/care-plans/${r.id}` : `/forms/responses/${r.id}` })),
  ].sort((a, b) => (a.due ?? '9999').localeCompare(b.due ?? '9999'));
  const startable = (forms.data?.forms ?? []).filter((f) => f.status === 'published' && f.category !== 'note_template');
  const library = startable.filter((f) => (!category || f.category === category) && (!q || f.name.toLowerCase().includes(q.toLowerCase())));
  const failed = due.error ?? owed.error;

  return (
    <Page>
      <Head title="Assessments and screenings" actions={<>
        <MoreActions items={[...(can('setup.customize') ? [{ key: 'manage', label: 'Manage forms', onClick: () => void navigate('/setup/forms') }] : []), { key: 'responses', label: 'Form responses', onClick: () => void navigate('/forms/responses') }]} />
        {may && <Button type="primary" onClick={() => setStart({})}>Start form</Button>}
      </>} />
      <Tabs activeKey={tab} onChange={(key) => setParams(key === 'due' ? {} : { tab: key }, { replace: true })} items={[
        { key: 'due', label: <span>Due {due.data && owed.data && <Count n={rows.length} />}</span> },
        { key: 'forms', label: <span>Forms {forms.data && <Count n={startable.length} />}</span> },
      ]} />
      {tab === 'due' ? <>
        <div className="rs-filters"><Segmented value={mine ? 'mine' : 'all'} onChange={(v) => setMine(v === 'mine')} options={[{ value: 'mine', label: 'My members' }, { value: 'all', label: 'All' }]} aria-label="Whose members" /></div>
        {failed ? <LoadError error={failed} onRetry={() => { void due.refetch(); void owed.refetch(); }} /> : (
          <DataTable<Row> rowKey="key" loading={due.isLoading || owed.isLoading} dataSource={rows} pagination={{ pageSize: 25, hideOnSinglePage: true }} locale={{ emptyText: 'Nothing due in the next 30 days' }} cards={['What', 'Due']}
            opens={{ to: (r) => r.to, run: (r) => (r.to ? void navigate(r.to) : r.start && setStart(r.start)), when: (r) => Boolean(r.to || r.start) }}
            columns={[
              { title: 'Member', key: 'm', render: (_, r) => <strong><MemberLink id={r.memberId} name={r.member} /></strong> },
              { title: 'What', key: 'w', render: (_, r) => r.what },
              { title: 'Due', key: 'd', render: (_, r) => (r.due ? <div><span className={r.overdue ? 'rs-late' : undefined}>{r.overdue && <Icon name="late" />}{formatDate(r.due)}</span>{r.source && <div className="rs-quiet">{r.source}</div>}</div> : <Status tone="warn">No due date</Status>) },
              { title: 'Why no due date', key: 'y', render: (_, r) => (r.undated ? <NoDueDate item={{ ...r.undated, why: r.undated.why }} bare /> : '') },
              { title: 'Owner', key: 'o', render: (_, r) => (r.owner ? personName(r.owner) : <span className="rs-quiet">Unassigned</span>) },
            ]} />
        )}
      </> : <>
        <div className="rs-filters">
          <Input.Search allowClear placeholder="Search forms" onChange={(e) => setQ(e.target.value)} aria-label="Search forms" />
          <Select allowClear placeholder="Kind" aria-label="Kind" value={category} onChange={(v) => setCategory(v ?? null)} options={Object.entries(CATEGORY_LABELS).filter(([k]) => k !== 'note_template').map(([value, label]) => ({ value, label }))} />
        </div>
        {forms.error ? <LoadError error={forms.error} onRetry={() => void forms.refetch()} /> : (
          <DataTable<FormRow> rowKey="id" loading={forms.isLoading} dataSource={library} pagination={{ pageSize: 50, hideOnSinglePage: true }} locale={{ emptyText: 'No forms' }} cards={['Kind', 'Completed by']}
            opens={{ run: (f) => setStart({ formId: f.id }), when: (f) => may && !blocked(f) }}
            columns={[
              { title: 'Form', key: 'n', render: (_, f) => <div><strong>{f.name}</strong>{blocked(f) ? <div className="rs-why"><Icon name="lock" />{blocked(f)}. An administrator confirms it before the form can be started.</div> : f.description ? <div className="rs-quiet rs-one">{f.description}</div> : null}</div> },
              { title: 'Kind', key: 'k', render: (_, f) => CATEGORY_LABELS[f.category] ?? f.category },
              { title: 'Completed by', key: 'c', render: (_, f) => [who(f), (f.languages ?? []).includes('es') && 'English and Spanish'].filter(Boolean).join(' · ') },
              { title: 'Source', key: 's', render: (_, f) => f.source_name ?? '' },
              { title: 'Last version', key: 'v', render: (_, f) => f.published_version },
            ]} />
        )}
      </>}
      {start && <StartFormModal open formId={start.formId} memberId={start.memberId} memberName={start.memberName} episodeId={start.episodeId} onClose={() => setStart(null)} />}
    </Page>
  );
}
