// One whole-plan template (/care-plans/templates/:id): what it holds, its source and review, and its versions. A change to a published template is the
// next version, so plans that were started from it keep what they had.
import { historyItem } from '../../../platform/FieldValue';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Drawer, Empty, Form, Input, Select, Skeleton } from 'antd';
import { Icon } from '../../../ui/Icon';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { useRecord } from '../../../lib/records';
import { DataTable } from '../../../platform/DataTable';
import { PicklistInput } from '../../../platform/FieldInput';
import { act } from '../../cards/data';
import { errorText } from '../api';
import '../../../styles/careplan.css';
import { Head, MoreActions, Notice, Page, Section, Status } from '../../../ui/Page';
import { LoadError, usePickLabel } from '../shared';
import { cleanGoal, GoalFields, type GoalDraft } from './GoalFields';
import { queryRows, type TemplateRow } from './data';
import type { PlanSet } from './StartPlanPage';

export function PlanSetPage() {
  const { id } = useParams(); const isNew = id === 'new'; const query = useRecord('care_plan_set', isNew ? undefined : id); const { can } = useMeta();
  if (isNew) return can('care_plan_template.edit') ? <Editor key="new" set={null} /> : <LoadError page error={new Error('Your role does not allow you to change care plan templates.')} />;
  if (query.isLoading) return <Page cards parts className="is-setup"><Skeleton active /></Page>; if (query.error || !query.data) return <LoadError page error={query.error} onRetry={() => void query.refetch()} />;
  return <Template key={id} set={query.data as unknown as PlanSet} />;
}

function Goals({ goals, onOpen, onRemove }: { goals: GoalDraft[]; onOpen?: (i: number) => void; onRemove?: (i: number) => void }) {
  const label = usePickLabel();
  return <DataTable<GoalDraft & { i: number }> rowKey="i" pagination={false} dataSource={goals.map((g, i) => ({ ...g, i }))} opens={onOpen ? { run: (g) => onOpen(g.i) } : null} scroll={{ x: 720 }} locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No goals" /> }}
    expandable={onOpen ? undefined : { expandedRowRender: (g) => <div className="clp-form-grid"><div><b>Objectives</b><ul>{g.objectives?.map((o) => <li key={o.text}>{o.text}{o.days ? ` (${o.days} days)` : ''}</li>)}</ul></div><div><b>Actions</b><ul>{g.interventions?.map((a) => <li key={a.description}>{a.description} <span className="l-quiet">{[label('responsible_type', a.responsible_type ?? 'staff'), a.frequency].filter(Boolean).join(', ')}</span></li>)}</ul></div></div> }}
    columns={[{ title: 'Goal', render: (_, g) => <div><strong>{g.title || g.text}</strong>{g.title && <div>{g.text}</div>}</div> }, { title: 'Care domain', width: 200, render: (_, g) => label('care_domain', g.domain) }, { title: 'Measure', render: (_, g) => g.measurable }, { title: 'Target', width: 100, render: (_, g) => (g.target_days ? `${g.target_days} days` : '') },
      ...(onRemove ? [{ title: '', width: 56, render: (_: unknown, g: GoalDraft & { i: number }) => <Button type="text" danger size="small" icon={<Icon name="trash" />} aria-label={`Remove ${g.title || g.text}`} onClick={() => onRemove(g.i)} /> }] : [])]} />;
}

function Template({ set }: { set: PlanSet }) {
  const { can } = useMeta(); const { message, modal } = App.useApp(); const label = usePickLabel(); const client = useQueryClient(); const [editing, setEditing] = useState(false); const [busy, setBusy] = useState(false); const edit = can('care_plan_template.edit');
  const versions = useQuery({ queryKey: ['records', 'care_plan_set', 'versions', set.lineage_id], queryFn: () => queryRows<PlanSet>('care_plan_set', { filters: [{ field: 'lineage_id', op: 'eq', value: set.lineage_id }], sort: [{ field: 'version', dir: 'desc' }] }) }); const draft = versions.data?.find((v) => v.status === 'draft');
  const step = async (s: 'publish' | 'review' | 'retire', done: string) => { setBusy(true); try { await act('set_care_plan_template_status', { id: set.id, step: s }); void message.success(done); await client.invalidateQueries(); } catch (e) { void message.error(errorText(e)); } finally { setBusy(false); } };
  if (editing) return <Editor set={set} onClose={() => setEditing(false)} />;
  return (
    <Page cards parts className="is-setup">
      <Head back={{ to: '/care-plans/library?tab=plans', label: 'Care plan library' }} title={set.name} status={<><Status tone={set.status === 'active' ? 'good' : 'none'}>{label('plan_set_status', set.status)}</Status>{!set.reviewed_on && <> <Status tone="warn">Not reviewed</Status></>}</>} about={<span className="pg-who">{['Care plan template', `Version ${set.version}`, label('program_type', set.program_type), set.population && label('ecm_population', set.population) !== set.name ? label('ecm_population', set.population) : null, set.condition].filter(Boolean).map((x) => <span key={String(x)}>{x}</span>)}</span>}
        actions={edit && set.status !== 'retired' ? <><MoreActions items={[historyItem('care_plan_set', set.id), { key: 'r', label: 'Retire', onClick: () => void modal.confirm({ title: 'Retire this template?', content: 'It can no longer be used to start a plan. Plans that use it do not change.', okText: 'Retire', onOk: () => step('retire', 'Template retired') }) }]}>{can('notes.cosign') && !set.reviewed_on && <Button data-saves loading={busy} onClick={() => void step('review', 'Review recorded')}>Record clinical review</Button>}{set.status === 'draft' && <Button onClick={() => setEditing(true)}>Edit</Button>}</MoreActions>{set.status === 'draft' ? <Button type="primary" loading={busy} onClick={() => void step('publish', 'Template published')}>Publish</Button> : null}</> : <MoreActions items={[historyItem('care_plan_set', set.id)]} />}
        save={edit && set.status === 'active' && !draft && <Button onClick={() => setEditing(true)}>Edit</Button>} />
      <Notice of={[set.status === 'active' && draft && { tone: 'info', title: `Version ${draft.version} is a draft`, action: <Link to={`/care-plans/templates/${draft.id}`}><Button>Open draft</Button></Link> }]} />
      <Section title="About this template"><dl className="pl-about">
        {([['Summary', set.summary], ['Source', set.source], ['Clinical review', set.reviewed_on ? `${set.reviewed_by_name}, ${formatDate(set.reviewed_on)}` : null], ['Areas to ask about', (set.consider ?? []).map((d) => label('care_domain', d)).join(', ')], ['What changed', set.change_note]] as const).filter(([, v]) => v).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
      </dl></Section>
      <Section title="Goals" count={(set.goals ?? []).length}><Goals goals={set.goals ?? []} /></Section>
      {(versions.data?.length ?? 0) > 1 && <Section title="Versions"><DataTable<PlanSet> rowKey="id" pagination={false} dataSource={versions.data} opens={{ to: (v) => `/care-plans/templates/${v.id}` }} columns={[{ title: 'Version', render: (_, v) => <strong>v{v.version}</strong> }, { title: 'Status', render: (_, v) => label('plan_set_status', v.status) }, { title: 'Published', render: (_, v) => formatDate(v.published_on) }, { title: 'Retired', render: (_, v) => formatDate(v.retired_on) }, { title: 'What changed', dataIndex: 'change_note' }]} /></Section>}
    </Page>
  );
}

function Editor({ set, onClose }: { set: PlanSet | null; onClose?: () => void }) {
  const { message } = App.useApp(); const navigate = useNavigate(); const client = useQueryClient(); const [form] = Form.useForm(); const [goalForm] = Form.useForm(); const [goals, setGoals] = useState<GoalDraft[]>(set?.goals ?? []); const [open, setOpen] = useState<number | 'new' | null>(null); const [busy, setBusy] = useState(false); const [error, setError] = useState<string | null>(null);
  const library = useQuery({ queryKey: ['records', 'care_plan_template', 'goals'], queryFn: () => queryRows<TemplateRow>('care_plan_template', { filters: [{ field: 'kind', op: 'eq', value: 'goal' }, { field: 'status', op: 'eq', value: 'active' }], pageSize: 500, sort: [{ field: 'title', dir: 'asc' }] }) });
  const show = (i: number | 'new') => { goalForm.resetFields(); goalForm.setFieldsValue(i === 'new' ? { objectives: [], interventions: [], core_services: [] } : goals[i]); setOpen(i); };
  const saveGoal = async () => { const v = await goalForm.validateFields().catch(() => null); if (!v) return; const g = cleanGoal(v); setGoals(open === 'new' ? [...goals, g] : goals.map((x, i) => (i === open ? g : x))); setOpen(null); };
  const save = async () => { const v = await form.validateFields().catch(() => null); if (!v) return; setBusy(true); setError(null); try { const r = await act<{ id: string }>('save_care_plan_template', { ...v, id: set?.id ?? null, goals: goals.map(cleanGoal) }); await client.invalidateQueries({ queryKey: ['records'] }); void message.success('Draft saved'); onClose?.(); navigate(`/care-plans/templates/${r.id}`, { replace: true }); } catch (e) { setError(errorText(e)); } finally { setBusy(false); } };
  return (
    <Page cards parts className="is-setup">
      <Head back={onClose ? { label: set?.name ?? 'Template', onBack: onClose } : { to: '/care-plans/library?tab=plans', label: 'Care plan library' }} title={set ? `Edit ${set.name}` : 'New plan template'} actions={<Button type="primary" loading={busy} onClick={() => void save()}>{set?.status === 'active' ? `Save as version ${set.version + 1}` : 'Save draft'}</Button>} />
      <Notice of={[error && { tone: 'bad', title: error }]} />
      <Section title="About this template"><Form form={form} layout="vertical" requiredMark="optional" initialValues={set ? { ...set, change_note: set.status === 'draft' ? set.change_note : null } : {}}>
        <div className="clp-form-grid"><Form.Item name="name" label="Name" rules={[{ required: true, whitespace: true, message: 'Name is required.' }]}><Input maxLength={160} /></Form.Item><Form.Item name="program_type" label="Program"><PicklistInput picklist="program_type" /></Form.Item><Form.Item name="population" label="Population of focus"><PicklistInput picklist="ecm_population" /></Form.Item><Form.Item name="condition" label="Condition"><Input maxLength={160} /></Form.Item></div>
        <Form.Item name="summary" label="Summary"><Input maxLength={300} /></Form.Item><Form.Item name="source" label="Source"><Input maxLength={400} /></Form.Item>{set && <Form.Item name="change_note" label="What changed"><Input maxLength={400} /></Form.Item>}
      </Form></Section>
      <Section title="Goals" count={goals.length}><div className="ss-list-toolbar"><Select className="ss-list-search" showSearch={{ optionFilterProp: 'label' }} value={null} placeholder="Add goal from library" aria-label="Add goal from library" loading={library.isLoading} options={(library.data ?? []).map((t) => ({ value: t.id, label: t.title }))} onChange={(v) => { const t = library.data?.find((x) => x.id === v); if (t) setGoals([...goals, cleanGoal(t as unknown as GoalDraft)]); }} /><Button icon={<Icon name="plus" />} onClick={() => show('new')}>Add goal</Button></div>
      <Goals goals={goals} onOpen={show} onRemove={(i) => setGoals(goals.filter((_, k) => k !== i))} /></Section>
      <Drawer open={open !== null} onClose={() => setOpen(null)} size={640} title={open === 'new' ? 'Add goal' : 'Edit goal'} footer={<div className="clp-drawer-foot"><Button onClick={() => setOpen(null)}>Cancel</Button><Button type="primary" onClick={() => void saveGoal()}>Done</Button></div>}><Form form={goalForm} layout="vertical" requiredMark="optional"><GoalFields kind="goal" /></Form></Drawer>
    </Page>
  );
}
