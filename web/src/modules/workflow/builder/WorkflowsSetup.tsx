// Admin, Workflows: the agency's workflows, the ready-made ones to start from, and what holds for all of them. Precedent: the workflow library of the leading CRM.
import { useMutation } from '@tanstack/react-query';
import { App, Button, Checkbox, Drawer, Dropdown, Form, Input, Select, Skeleton, Switch, Upload } from 'antd';
import { lazy, Suspense, useState } from 'react';
import { PartTabs } from '../../../platform/Views';
import { Route, Routes, useNavigate, useSearchParams } from 'react-router';
import { api } from '../../../lib/api';
import { count } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { LookupInput } from '../../../platform/FieldInput';
import { DataTable } from '../../../platform/DataTable';
import { useOrigin } from '../../../platform/origin';
import { Icon } from '../../../ui/Icon';
import { Count, Facts, Head, MoreActions, Nothing, Page, Section, Status } from '../../../ui/Page';
import { Ask } from '../../programs/Ask';
import { useWords } from '../shared/words';
import type { DefinitionRow, TemplateSummary, WorkflowBody } from '../types';
import { exportWorkflow, readWorkflowFile, unconfirmCopy, type ImportFile } from './files';
import { errorText, sameStart, useDefinitions, useRefreshWorkflows, useTemplates, type Detail } from './model';
import { WorkflowSettings } from './Settings';
import { AskAdmin } from '../../../platform/denied';

const DefinitionEditor = lazy(() => import('./DefinitionEditor').then((m) => ({ default: m.DefinitionEditor })));
const lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);
const NameField = () => <Form.Item name="name" label="Name" rules={[{ required: true, whitespace: true, message: 'Name is required.' }, { min: 2, message: 'Name needs at least 2 letters.' }]}><Input maxLength={120} autoFocus /></Form.Item>;
const Scope = () => <><Form.Item name="programId" label="Program"><LookupInput object="program" placeholder="All programs" /></Form.Item><Form.Item name="payerId" label="Health plan"><LookupInput object="payer" placeholder="All health plans" /></Form.Item></>;

interface NewWorkflow { mode: 'blank' | 'copy' | 'import'; source?: DefinitionRow; file?: ImportFile }

function NewDialog({ of: { mode, source, file }, onClose }: { of: NewWorkflow; onClose: () => void }) {
  const { meta } = useMeta(); const { message } = App.useApp(); const navigate = useNavigate(); const objects = meta.objects.filter((o) => !o.hidden).map((o) => ({ value: o.key, label: o.label }));
  const ok = mode === 'copy' ? 'Copy workflow' : mode === 'import' ? 'Import workflow' : 'New workflow';
  return (
    <Ask title={ok} ok={mode === 'blank' ? 'Create workflow' : ok} done="Workflow created as a draft" onClose={onClose}
      initial={{ name: mode === 'copy' ? `Copy of ${source?.name}` : file?.name ?? '', subjectObject: source?.subject_object ?? file?.subjectObject ?? 'episode', description: source?.description ?? file?.description ?? '', autoStart: mode === 'blank', keepConfirmed: false }}
      run={async (v) => {
        let body: WorkflowBody | null = file?.body ?? null;
        if (mode === 'copy' && source) { const from = await api<Detail>(`/api/workflow/definitions/${source.id}`); const steps = from.draft?.body ?? from.published?.body; if (!steps) throw new Error('This workflow has no steps to copy.'); body = v.keepConfirmed && (v.payerId || null) === (source.payer_id ?? null) ? steps : unconfirmCopy(steps); }
        const made = await api<{ definition: DefinitionRow }>('/api/workflow/definitions', { json: { name: v.name, description: v.description || null, subjectObject: v.subjectObject, programId: v.programId || null, payerId: v.payerId || null, autoStart: Boolean(v.autoStart) } });
        // The workflow exists by now: a refused copy is said on its page, where it can be tried again with Import.
        if (body) try { await api(`/api/workflow/definitions/${made.definition.id}/draft`, { method: 'PUT', json: { body, copiedFrom: mode === 'copy' ? source?.id : null, notes: mode === 'copy' ? `Copied from “${source?.name}”.` : 'Imported from a file.' } }); } catch (e) { message.error(`The steps could not be copied. ${errorText(e)}`, 8); }
        navigate(`/setup/workflows/${made.definition.id}`);
      }}>
      {mode === 'import' && file && <p className="wfb-say">The file has {count(file.body.steps.length, 'step')} in {count(file.body.phases.length, 'phase')}.</p>}
      <NameField />
      <Form.Item name="subjectObject" label="Record type" rules={[{ required: true, message: 'Record type is required.' }]}><Select placeholder="Record type" showSearch={{ optionFilterProp: 'label' }} options={objects} disabled={mode === 'copy'} /></Form.Item>
      <Scope />
      <Form.Item name="description" label="Description"><Input.TextArea autoSize={{ minRows: 2, maxRows: 5 }} maxLength={1000} /></Form.Item>
      <Form.Item name="autoStart" valuePropName="checked" className="wfb-tick"><Checkbox>Start automatically for each new record, once it is in use</Checkbox></Form.Item>
      {mode === 'copy' && <Form.Item name="keepConfirmed" valuePropName="checked" className="wfb-tick" extra="For the same health plan only. For another plan the steps are copied without the first plan’s deadlines and forms."><Checkbox>Keep deadlines confirmed</Checkbox></Form.Item>}
    </Ask>
  );
}

function InstallDialog({ template, onClose }: { template: TemplateSummary; onClose: () => void }) {
  const { message } = App.useApp(); const navigate = useNavigate(); const words = useWords(); const type = lower(words.typeName(template.subject));
  return (
    <Ask title="Install workflow" ok="Install workflow" done="Workflow installed" onClose={onClose} initial={{ name: template.name, publish: template.status === 'full', autoStart: true, startExisting: false }}
      run={async (v) => {
        const r = await api<{ definition: DefinitionRow; alreadyInstalled: boolean; started: { started: number } | null }>(`/api/workflow/templates/${template.key}/install`, { json: { name: v.name || undefined, programId: v.programId || undefined, payerId: v.payerId || undefined, publish: Boolean(v.publish), autoStart: Boolean(v.autoStart), startExisting: Boolean(v.publish && v.startExisting) } });
        if (r.alreadyInstalled) throw new Error('This workflow is already installed for that program and health plan.');
        if (r.started?.started) message.info(`Started for ${count(r.started.started, 'record')} on file`); navigate(`/setup/workflows/${r.definition.id}`);
      }}>
      <NameField /><Scope />
      <Form.Item name="autoStart" valuePropName="checked" className="wfb-tick"><Checkbox>Start automatically for each new {type}</Checkbox></Form.Item>
      <Form.Item name="publish" valuePropName="checked" className="wfb-tick"><Checkbox>Use it at once</Checkbox></Form.Item>
      <Form.Item noStyle dependencies={['publish']}>{({ getFieldValue }) => getFieldValue('publish') && <Form.Item name="startExisting" valuePropName="checked" className="wfb-tick"><Checkbox>Start it for {lower(words.typeName(template.subject))} records on file too</Checkbox></Form.Item>}</Form.Item>
    </Ask>
  );
}

function Library() {
  const templates = useTemplates(); const words = useWords(); const navigate = useNavigate(); const [open, setOpen] = useState<TemplateSummary | null>(null); const [install, setInstall] = useState<TemplateSummary | null>(null);
  if (templates.isLoading) return <Skeleton active />;
  if (templates.error) return <Nothing title="The library could not be loaded" action={<Button onClick={() => void templates.refetch()}>Try again</Button>}>{errorText(templates.error)}</Nothing>;
  const kind = (t: TemplateSummary) => (t.status === 'full' ? 'Complete' : 'Outline'); const doubts = (t: TemplateSummary) => [t.unconfirmedSteps && count(t.unconfirmedSteps, 'step'), t.unconfirmedClocks && count(t.unconfirmedClocks, 'deadline')].filter(Boolean).join(' and ');
  return (
    <>
      <DataTable<TemplateSummary> className="pg-rows" opens={{ run: setOpen }} rowKey="key" dataSource={templates.data?.templates ?? []} pagination={false} cards={['kind', 'installed']} locale={{ emptyText: <Nothing title="No workflows in the library" /> }} columns={[
        { title: 'Workflow', key: 'name', width: '34%', render: (_, t) => <b>{t.name}</b> },
        { title: 'Record type', key: 'type', render: (_, t) => words.typeName(t.subject) },
        { title: 'Health plan', key: 'plan', render: (_, t) => t.payerName ?? 'Any' },
        { title: 'Content', key: 'kind', render: (_, t) => kind(t) },
        { title: 'Steps', key: 'steps', align: 'right', render: (_, t) => t.steps },
        { title: 'Installed', key: 'installed', render: (_, t) => (t.installed.length ? <Status tone="good">{t.installed.length === 1 ? 'Installed' : `${t.installed.length} times`}</Status> : <span className="l-quiet l-plain">No</span>) },
      ]} />
      {open && <Drawer open size={640} title={open.name} onClose={() => setOpen(null)} footer={<div className="ss-drawer-footer"><Button onClick={() => setOpen(null)}>Close</Button><Button type="primary" onClick={() => { setInstall(open); setOpen(null); }}>{open.installed.length ? 'Install again' : 'Install workflow'}</Button></div>}>
        <p className="wfb-say">{open.description}</p>
        <Facts items={[['Record type', words.typeName(open.subject)], ['Health plan', open.payerName ?? 'Any'], ['Content', open.status === 'full' ? 'Complete' : 'Outline only: steps are named, and your agency adds the details'], ['Size', `${count(open.phases, 'phase')}, ${count(open.steps, 'step')}, ${count(open.clocks, 'deadline')}`], ['Edition', open.version], doubts(open) && ['Not confirmed with the health plan', `${doubts(open)}. They send reminders but never set due dates.`]]} />
        {open.installed.length > 0 && <Section title="Installed as" className="wfb-gap"><ul className="wfb-links">{open.installed.map((i) => <li key={i.definitionId}><button type="button" className="wf-link-button" onClick={() => navigate(`/setup/workflows/${i.definitionId}`)}>{i.name}</button>{!i.publishedVersion && ' (draft)'}</li>)}</ul></Section>}
      </Drawer>}
      {install && <InstallDialog template={install} onClose={() => setInstall(null)} />}
    </>
  );
}

function Mine({ rows, query, onNew }: { rows: DefinitionRow[]; query: ReturnType<typeof useDefinitions>; onNew: (n: NewWorkflow) => void }) {
  const origin = useOrigin<DefinitionRow>('workflows', (r) => r.name);
  const refresh = useRefreshWorkflows(); const words = useWords(); const { message, modal } = App.useApp(); const [search, setSearch] = useState(''); const [archived, setArchived] = useState(false); const gone = rows.filter((d) => d.status === 'archived').length; const term = search.trim().toLowerCase();
  const patch = useMutation({ mutationFn: ({ row, json }: { row: DefinitionRow; json: Record<string, unknown>; done: string }) => api(`/api/workflow/definitions/${row.id}`, { method: 'PATCH', json }), onSuccess: (_, v) => { message.success(v.done); return refresh(); }, onError: (e) => { message.error(errorText(e)); } });
  const auto = (row: DefinitionRow, on: boolean) => {
    const run = () => patch.mutateAsync({ row, json: { autoStart: on }, done: on ? 'Starts automatically for new records' : 'No longer starts by itself' }); const twice = on && row.published_version ? sameStart(rows, row) : null;
    if (twice) modal.confirm({ title: `Start “${row.name}” automatically?`, content: twice, okText: 'Start automatically', onOk: run }); else void run().catch(() => undefined);
  };
  const save = async (row: DefinitionRow) => { try { const d = await api<Detail>(`/api/workflow/definitions/${row.id}`); const from = d.draft ?? d.published; if (!from) throw new Error('This workflow has no steps.'); exportWorkflow(row, from.version, from.body, Boolean(d.draft)); } catch (e) { message.error(errorText(e)); } };
  const archive = (row: DefinitionRow) => modal.confirm({ title: `Archive “${row.name}”?`, content: `No new cases start with it.${row.running ? ` ${count(row.running, 'active case')} ${row.running === 1 ? 'goes' : 'go'} on.` : ''}`, okText: 'Archive workflow', onOk: () => patch.mutateAsync({ row, json: { status: 'archived' }, done: 'Workflow archived' }) });
  if (query.isLoading) return <Skeleton active />;
  if (query.error) return <Nothing title="The workflows could not be loaded" action={<Button onClick={() => void query.refetch()}>Try again</Button>}>{errorText(query.error)}</Nothing>;
  return (
    <>
      <section className="pg-sheet"><div className="ss-list-toolbar"><Input allowClear prefix={<Icon name="search" />} className="ss-list-search" placeholder="Search workflows" aria-label="Search workflows" value={search} onChange={(e) => setSearch(e.target.value)} />{gone > 0 && <Checkbox checked={archived} onChange={(e) => setArchived(e.target.checked)}>Show archived ({gone})</Checkbox>}</div>
      <DataTable<DefinitionRow> className="pg-rows" opens={{ to: (r) => `/setup/workflows/${r.id}` }} rowKey="id" pagination={false} cards={['status', 'running']} dataSource={rows.filter((d) => (archived || d.status !== 'archived') && (!term || `${d.name} ${d.program_name ?? ''} ${d.payer_name ?? ''}`.toLowerCase().includes(term)))} locale={{ emptyText: <Nothing title={term ? 'No workflows found' : 'No workflows'} /> }} columns={[
        { title: 'Workflow', key: 'name', render: (_, r) => <b className="wf-name">{r.name}</b> },
        { title: 'Record type', key: 'type', render: (_, r) => words.typeName(r.subject_object) },
        { title: 'Program', key: 'program', render: (_, r) => r.program_name ?? 'All' },
        { title: 'Health plan', key: 'plan', render: (_, r) => r.payer_name ?? 'All' },
        { title: 'Status', key: 'status', render: (_, r) => (r.status === 'archived' ? <Status tone="none">Archived</Status> : <>{r.published_version ? <Status tone="good">In use</Status> : null}{r.draft_version ? <>{r.published_version ? ' ' : ''}<Status tone="info">Draft</Status></> : null}{!r.published_version && !r.draft_version ? <Status tone="none">Empty</Status> : null}</>) },
        ...origin,
        { title: 'Active cases', key: 'running', align: 'right', render: (_, r) => r.running },
        { title: 'Starts automatically', key: 'auto', render: (_, r) => <><Switch size="small" checked={r.auto_start} disabled={r.status === 'archived'} loading={patch.isPending && patch.variables?.row.id === r.id} aria-label={`${r.name} starts by itself`} onChange={(on) => auto(r, on)} />{r.auto_start && !r.published_version && r.status !== 'archived' ? <small className="ss-quiet"> Once it is published</small> : null}</> },
        { key: 'actions', title: <span className="ss-sr-only">Actions</span>, width: 56, render: (_, r) => <Dropdown trigger={['click']} menu={{ items: [
          { key: 'copy', label: 'Copy', onClick: () => onNew({ mode: 'copy', source: r }) }, { key: 'export', label: 'Export', onClick: () => void save(r) }, { type: 'divider' },
          r.status === 'archived' ? { key: 'restore', label: 'Restore', onClick: () => patch.mutate({ row: r, json: { status: 'active' }, done: 'Workflow restored' }) } : { key: 'archive', label: 'Archive', onClick: () => archive(r) },
        ] }}><Button type="text" icon={<Icon name="more" />} aria-label={`Actions for ${r.name}`} /></Dropdown> },
      ]} /></section>
    </>
  );
}

function Home() {
  const query = useDefinitions(); const refresh = useRefreshWorkflows(); const { message, modal } = App.useApp(); const [params, setParams] = useSearchParams(); const [creating, setCreating] = useState<NewWorkflow | null>(null);
  const rows = query.data?.definitions ?? []; const asked = params.get('tab'); const tab = asked === 'library' || asked === 'settings' || asked === 'mine' ? asked : query.data && !rows.length ? 'library' : 'mine';
  const pick = async (file: File) => { try { setCreating({ mode: 'import', file: await readWorkflowFile(file) }); } catch (e) { message.error(errorText(e)); } return false; };
  const starter = () => modal.confirm({ title: 'Install the starter set?', content: 'It has the ECM workflow, outlines of other workflows as drafts, and starter automation rules and approvals. What is installed already stays as it is.', okText: 'Install starter set', onOk: async () => { try { await api('/api/workflow/starter', { json: {} }); message.success('Starter set installed'); await refresh(); } catch (e) { message.error(errorText(e)); } } });
  return (
    <Page cards parts>
      <Head title="Workflows" actions={<><MoreActions items={[{ key: 'import', label: <Upload accept=".json,application/json" showUploadList={false} beforeUpload={pick}><span>Import workflow</span></Upload> }, { key: 'starter', label: 'Install starter set', onClick: starter }]} />{tab !== 'settings' && <Button type="primary" icon={<Icon name="plus" />} onClick={() => setCreating({ mode: 'blank' })}>New workflow</Button>}</>} />
      <PartTabs activeKey={tab} onChange={(key) => setParams({ tab: key }, { replace: true })} items={[
        { key: 'mine', label: <>Your workflows{query.data ? <Count n={rows.filter((d) => d.status !== 'archived').length} /> : null}</>, children: <Mine rows={rows} query={query} onNew={setCreating} /> },
        { key: 'library', label: 'Library', children: <Library /> }, { key: 'settings', label: 'Settings', children: <WorkflowSettings /> },
      ]} />
      {creating && <NewDialog of={creating} onClose={() => setCreating(null)} />}
    </Page>
  );
}

export function WorkflowsSetup() {
  const { can } = useMeta();
  if (!can('setup.customize')) return <Page cards parts><Head title="Workflows" /><Nothing title="You cannot open this page"><AskAdmin /></Nothing></Page>;
  return <Suspense fallback={<Page cards parts><Head title="Workflows" /><Skeleton active paragraph={{ rows: 8 }} /></Page>}><Routes><Route index element={<Home />} /><Route path=":id" element={<DefinitionEditor />} /><Route path="*" element={<Home />} /></Routes></Suspense>;
}
