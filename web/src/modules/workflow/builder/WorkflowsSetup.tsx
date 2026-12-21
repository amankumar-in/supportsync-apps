// Setup → Workflows. The library of ready-made workflows, the agency's own workflows, and the editor for each one.
import { CopyOutlined, DownOutlined, ExportOutlined, ImportOutlined, InboxOutlined, PlusOutlined, RocketOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, Checkbox, Col, Dropdown, Empty, Form, Input, Modal, Result, Row, Select, Skeleton, Space, Statistic, Switch, Table, Tabs, Tag, Tooltip, Typography, Upload } from 'antd';
import { lazy, Suspense, useState } from 'react';
import { Link, Route, Routes, useNavigate } from 'react-router';
import { api } from '../../../lib/api';
import { formatDateTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { LookupInput } from '../../../platform/FieldInput';
import type { DefinitionRow, TemplateSummary, WorkflowBody } from '../types';
import { downloadJson, errorText, useDefinitions, useRefreshWorkflows, useTemplates, type Detail } from './model';

const DefinitionEditor = lazy(() => import('./DefinitionEditor').then((m) => ({ default: m.DefinitionEditor })));

interface ImportFile { name?: string; subjectObject?: string; description?: string | null; body: WorkflowBody }

/** Reads a workflow file saved with "Export". Accepts the whole export or a bare definition body. */
export async function readWorkflowFile(file: File): Promise<ImportFile> {
  let parsed: unknown;
  try { parsed = JSON.parse(await file.text()); } catch { throw new Error('This file is not a workflow export. Choose a .json file saved with “Export”.'); }
  const data = parsed as Record<string, unknown>;
  const body = (data.body ?? data) as WorkflowBody;
  if (!body || !Array.isArray(body.steps) || !Array.isArray(body.phases)) throw new Error('This file has no steps or phases, so it is not a workflow.');
  return { name: typeof data.name === 'string' ? data.name : undefined, subjectObject: typeof data.subjectObject === 'string' ? data.subjectObject : undefined, description: typeof data.description === 'string' ? data.description : null, body };
}

/** A copy made for another plan or program: every deadline starts as "not confirmed" until the agency confirms it for that plan. */
export function unconfirmCopy(body: WorkflowBody): WorkflowBody {
  return {
    ...body,
    clocks: body.clocks.map((clock) => ({ ...clock, confirmed: false, confirmationNote: undefined })),
    steps: body.steps.map((step) => ({ ...step, deadline: step.deadline && !step.deadline.clock && step.deadline.amount !== undefined ? { ...step.deadline, confirmed: false } : step.deadline })),
  };
}

function InstallDialog({ template, onClose }: { template: TemplateSummary | null; onClose: (definitionId?: string) => void }) {
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const publish = Form.useWatch('publish', form) as boolean | undefined;
  if (!template) return null;
  const install = async () => {
    const values = await form.validateFields();
    setBusy(true);
    try {
      const result = await api<{ definition: DefinitionRow; published: boolean; alreadyInstalled: boolean; started: { started: number; skipped: unknown[] } | null }>(`/api/workflow/templates/${template.key}/install`, {
        json: { name: values.name || undefined, programId: values.programId || undefined, payerId: values.payerId || undefined, publish: Boolean(values.publish), autoStart: Boolean(values.autoStart), startExisting: Boolean(values.publish && values.startExisting) },
      });
      if (result.alreadyInstalled) message.info('This workflow is already installed for that program and plan. Opening it.');
      else message.success(result.published ? `Installed and published${result.started ? `. Started on ${result.started.started} existing ${result.started.started === 1 ? 'record' : 'records'}.` : '.'}` : 'Installed as a draft. Review it, then publish.');
      onClose(result.definition.id);
    } catch (error) { message.error(errorText(error, 'Could not install the workflow.')); } finally { setBusy(false); }
  };
  return (
    <Modal open title={`Install “${template.name}”`} okText="Install" onOk={() => void install()} confirmLoading={busy} onCancel={() => onClose()} destroyOnHidden>
      <Typography.Paragraph type="secondary">Installing makes your agency’s own copy. You can reshape every step, deadline and owner afterwards.</Typography.Paragraph>
      {template.unconfirmedSteps + template.unconfirmedClocks > 0 && (
        <Alert type="warning" showIcon className="ss-gap-bottom" title={`${template.unconfirmedSteps} steps and ${template.unconfirmedClocks} deadlines are not confirmed with the plan`} description="They are shown as “Not confirmed” and never become due dates until your agency confirms them." />
      )}
      <Form form={form} layout="vertical" initialValues={{ name: template.name, publish: template.status === 'full', autoStart: true, startExisting: false }}>
        <Form.Item name="name" label="Name" rules={[{ required: true, message: 'Give the workflow a name.' }, { min: 2, max: 120 }]}><Input /></Form.Item>
        <Row gutter={12}>
          <Col xs={24} sm={12}><Form.Item name="programId" label="Program" tooltip="Leave empty to use it for any program."><LookupInput object="program" placeholder="Any program" /></Form.Item></Col>
          <Col xs={24} sm={12}><Form.Item name="payerId" label="Health plan" tooltip="Leave empty to use it for any plan."><LookupInput object="payer" placeholder="Any plan" /></Form.Item></Col>
        </Row>
        <Form.Item name="autoStart" valuePropName="checked" className="ss-tight"><Checkbox>Start it automatically on each new {template.subject}</Checkbox></Form.Item>
        <Form.Item name="publish" valuePropName="checked" className="ss-tight"><Checkbox>Publish straight away (otherwise it stays a draft for you to review)</Checkbox></Form.Item>
        <Form.Item name="startExisting" valuePropName="checked" className="ss-tight"><Checkbox disabled={!publish}>Also start it on the {template.subject}s that already exist</Checkbox></Form.Item>
      </Form>
    </Modal>
  );
}

function TemplateLibrary({ onInstalled }: { onInstalled: (id: string) => void }) {
  const { data, isLoading, error, refetch } = useTemplates();
  const refresh = useRefreshWorkflows();
  const { message, modal } = App.useApp();
  const [installing, setInstalling] = useState<TemplateSummary | null>(null);
  const [starterBusy, setStarterBusy] = useState(false);
  const starter = () => modal.confirm({
    title: 'Install the starter set?',
    content: 'This installs the CenCal Health ECM workflow (published and started on existing episodes), the outline workflows as drafts, and the starter automation rules and approvals. It is safe to repeat: nothing already installed is changed.',
    okText: 'Install starter set',
    onOk: async () => {
      setStarterBusy(true);
      try { await api('/api/workflow/starter', { json: {} }); message.success('Starter set installed'); await refresh(); }
      catch (e) { message.error(errorText(e, 'Could not install the starter set.')); } finally { setStarterBusy(false); }
    },
  });
  if (isLoading) return <Skeleton active />;
  if (error) return <Empty description={errorText(error, 'Could not load the library.')}><Button onClick={() => void refetch()}>Try again</Button></Empty>;
  return (
    <>
      <div className="wfb-bar">
        <Typography.Text type="secondary">Ready-made workflows. Installing one makes a copy your agency owns and can change.</Typography.Text>
        <span className="ss-toolbar-spacer" />
        <Button icon={<RocketOutlined />} loading={starterBusy} onClick={starter}>Install starter set</Button>
      </div>
      {!data?.templates.length ? <Empty description="The library is empty." /> : (
        <Row gutter={[16, 16]}>
          {data.templates.map((template) => (
            <Col key={template.key} xs={24} md={12} xl={8}>
              <Card className="wfb-template" title={<span className="wfb-template-title">{template.name}</span>} extra={<Tag color={template.status === 'full' ? 'green' : 'default'} variant="filled">{template.status === 'full' ? 'Full workflow' : 'Outline'}</Tag>}
                actions={[<Button key="install" type="link" icon={<PlusOutlined />} onClick={() => setInstalling(template)}>{template.installed.length ? 'Install again for another plan' : 'Install'}</Button>]}>
                <Typography.Paragraph type="secondary" ellipsis={{ rows: 3, tooltip: template.description }}>{template.description}</Typography.Paragraph>
                <div className="wfb-template-facts">
                  <Statistic title="Phases" value={template.phases} /><Statistic title="Steps" value={template.steps} /><Statistic title="Deadlines" value={template.clocks} />
                </div>
                <div className="wfb-chips">
                  <Tag>Runs on: {template.subject}</Tag>
                  {template.payerName && <Tag color="blue" variant="filled">{template.payerName}</Tag>}
                  <Tag>Version {template.version}</Tag>
                  {template.unconfirmedSteps > 0 && <Tooltip title="Steps whose source is not confirmed with the plan. They are marked on every screen."><Tag color="orange" variant="filled">{template.unconfirmedSteps} steps not confirmed</Tag></Tooltip>}
                  {template.unconfirmedClocks > 0 && <Tooltip title="Deadlines that are not confirmed. They never become due dates until confirmed."><Tag color="orange" variant="filled">{template.unconfirmedClocks} deadlines not confirmed</Tag></Tooltip>}
                </div>
                {template.installed.length > 0 && (
                  <div className="wfb-installed">
                    <Typography.Text type="secondary">Installed as </Typography.Text>
                    {template.installed.map((item, index) => <span key={item.definitionId}>{index > 0 && ', '}<Link to={`/setup/workflows/${item.definitionId}`}>{item.name}</Link>{item.publishedVersion ? '' : ' (draft)'}</span>)}
                  </div>
                )}
              </Card>
            </Col>
          ))}
        </Row>
      )}
      <InstallDialog key={installing?.key ?? 'none'} template={installing} onClose={(id) => { setInstalling(null); if (id) { void refresh(); onInstalled(id); } }} />
    </>
  );
}

interface NewDialogState { mode: 'blank' | 'clone' | 'import'; source?: DefinitionRow; file?: ImportFile }

function NewDefinitionDialog({ state, onClose }: { state: NewDialogState | null; onClose: (definitionId?: string) => void }) {
  const { meta } = useMeta();
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  if (!state) return null;
  const { mode, source, file } = state;
  const objects = meta.objects.filter((o) => !o.hidden).map((o) => ({ value: o.key, label: o.label }));
  const create = async () => {
    const values = await form.validateFields();
    setBusy(true);
    try {
      let body: WorkflowBody | null = null;
      if (mode === 'clone' && source) {
        const detail = await api<Detail>(`/api/workflow/definitions/${source.id}`);
        const from = detail.draft?.body ?? detail.published?.body;
        if (!from) throw new Error('The workflow to copy has no steps yet.');
        body = values.keepConfirmed ? from : unconfirmCopy(from);
      }
      if (mode === 'import' && file) body = file.body;
      const created = await api<{ definition: DefinitionRow }>('/api/workflow/definitions', { json: { name: values.name, description: values.description || null, subjectObject: values.subjectObject, programId: values.programId || null, payerId: values.payerId || null, autoStart: Boolean(values.autoStart) } });
      if (body) {
        try {
          const saved = await api<{ problems: string[] }>(`/api/workflow/definitions/${created.definition.id}/draft`, { method: 'PUT', json: { body, notes: mode === 'clone' ? `Copied from “${source?.name}”.` : `Imported from a file${file?.name ? ` (“${file.name}”)` : ''}.` } });
          message.success(saved.problems.length ? `Created as a draft with ${saved.problems.length} ${saved.problems.length === 1 ? 'thing' : 'things'} to fix before publishing.` : 'Created as a draft. Review it, then publish.');
        } catch (error) {
          message.warning(`The workflow was created, but its steps could not be copied: ${errorText(error)}`);
        }
      } else message.success('Workflow created as a one-step draft.');
      onClose(created.definition.id);
    } catch (error) { message.error(errorText(error, 'Could not create the workflow.')); } finally { setBusy(false); }
  };
  const title = mode === 'clone' ? `Copy “${source?.name}” for another plan or program` : mode === 'import' ? 'Import a workflow from a file' : 'New workflow';
  return (
    <Modal open title={title} okText={mode === 'clone' ? 'Make the copy' : mode === 'import' ? 'Import' : 'Create'} onOk={() => void create()} confirmLoading={busy} onCancel={() => onClose()} destroyOnHidden>
      {mode === 'clone' && <Alert type="info" showIcon className="ss-gap-bottom" title="This is how a new health plan’s workflow is added" description="The copy starts as a draft. Its deadlines start as “Not confirmed”, because one plan’s deadlines are never assumed to be another’s. Confirm each one against the new plan’s documents." />}
      {mode === 'import' && file && <Alert type="info" showIcon className="ss-gap-bottom" title={`${file.body.steps.length} steps in ${file.body.phases.length} phases`} description="The file is imported as a new draft. Nothing runs until you publish it." />}
      <Form form={form} layout="vertical" initialValues={{ name: mode === 'clone' ? `${source?.name} (copy)` : file?.name ?? '', subjectObject: source?.subject_object ?? file?.subjectObject ?? 'episode', description: source?.description ?? file?.description ?? '', autoStart: mode === 'blank', keepConfirmed: false }}>
        <Form.Item name="name" label="Name" rules={[{ required: true, message: 'Give the workflow a name.' }, { min: 2, max: 120 }]}><Input autoFocus placeholder="For example: Gold Coast Health Plan ECM" /></Form.Item>
        <Form.Item name="subjectObject" label="Runs on" tooltip="The kind of record each case of this workflow belongs to." rules={[{ required: true }]}><Select showSearch={{ optionFilterProp: 'label' }} options={objects} disabled={mode === 'clone'} /></Form.Item>
        <Row gutter={12}>
          <Col xs={24} sm={12}><Form.Item name="programId" label="Program"><LookupInput object="program" placeholder="Any program" /></Form.Item></Col>
          <Col xs={24} sm={12}><Form.Item name="payerId" label="Health plan"><LookupInput object="payer" placeholder="Any plan" /></Form.Item></Col>
        </Row>
        <Form.Item name="description" label="What it is for"><Input.TextArea autoSize={{ minRows: 2, maxRows: 5 }} maxLength={1000} /></Form.Item>
        <Form.Item name="autoStart" valuePropName="checked" className="ss-tight"><Checkbox>Start it automatically on each new record once published</Checkbox></Form.Item>
        {mode === 'clone' && <Form.Item name="keepConfirmed" valuePropName="checked" className="ss-tight"><Checkbox>Same plan, different program: keep the deadlines that are already confirmed</Checkbox></Form.Item>}
      </Form>
    </Modal>
  );
}

function DefinitionsList() {
  const { data, isLoading, error, refetch } = useDefinitions();
  const refresh = useRefreshWorkflows();
  const navigate = useNavigate();
  const { meta } = useMeta();
  const { message, modal } = App.useApp();
  const [dialog, setDialog] = useState<NewDialogState | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const objectLabel = (key: string) => meta.objects.find((o) => o.key === key)?.label ?? key;

  const patch = async (row: DefinitionRow, json: Record<string, unknown>, done: string) => {
    setBusyId(row.id);
    try { await api(`/api/workflow/definitions/${row.id}`, { method: 'PATCH', json }); message.success(done); await refresh(); }
    catch (e) { message.error(errorText(e)); } finally { setBusyId(null); }
  };
  const archive = (row: DefinitionRow) => modal.confirm({
    title: `Archive “${row.name}”?`, okText: 'Archive',
    content: row.running ? `${row.running} running ${row.running === 1 ? 'case keeps' : 'cases keep'} going. No new cases will start.` : 'No new cases will start on it. You can bring it back at any time.',
    onOk: () => patch(row, { status: 'archived' }, 'Workflow archived'),
  });
  const exportOne = async (row: DefinitionRow) => {
    try {
      const detail = await api<Detail>(`/api/workflow/definitions/${row.id}`);
      const source = detail.draft ?? detail.published;
      if (!source) throw new Error('This workflow has no steps yet.');
      downloadJson(`${row.key}-v${source.version}.json`, { format: 'supportsync.workflow', exportedAt: new Date().toISOString(), name: row.name, description: row.description, subjectObject: row.subject_object, version: source.version, body: source.body });
    } catch (e) { message.error(errorText(e, 'Could not export.')); }
  };
  const pickFile = async (file: File) => {
    try { setDialog({ mode: 'import', file: await readWorkflowFile(file) }); } catch (e) { message.error(errorText(e)); }
    return false;
  };

  if (isLoading) return <Skeleton active />;
  if (error) return <Empty description={errorText(error, 'Could not load your workflows.')}><Button onClick={() => void refetch()}>Try again</Button></Empty>;
  const rows = (data?.definitions ?? []).filter((d) => showArchived || d.status !== 'archived');
  const archivedCount = (data?.definitions ?? []).filter((d) => d.status === 'archived').length;
  return (
    <>
      <div className="wfb-bar">
        <Typography.Text type="secondary">Your agency’s workflows. A running case keeps the version it started on until you apply a newer one.</Typography.Text>
        <span className="ss-toolbar-spacer" />
        {archivedCount > 0 && <Space size={6}><Switch size="small" checked={showArchived} onChange={setShowArchived} aria-label="Show archived workflows" /><Typography.Text type="secondary">Show archived ({archivedCount})</Typography.Text></Space>}
        <Upload accept=".json,application/json" showUploadList={false} beforeUpload={(file) => pickFile(file)}><Button icon={<ImportOutlined />}>Import</Button></Upload>
        <Button type="primary" icon={<PlusOutlined />} onClick={() => setDialog({ mode: 'blank' })}>New workflow</Button>
      </div>
      <Table<DefinitionRow>
        rowKey="id" dataSource={rows} pagination={false} scroll={{ x: 1000 }} className="wfb-table"
        locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No workflows yet. Install one from the library, or start a new one."><Button type="primary" icon={<PlusOutlined />} onClick={() => setDialog({ mode: 'blank' })}>New workflow</Button></Empty> }}
        columns={[
          { title: 'Workflow', dataIndex: 'name', width: 300, render: (name: string, row) => <div className="wfb-name-cell"><Link to={`/setup/workflows/${row.id}`} className="ss-row-link">{name}</Link>{row.status === 'archived' && <Tag>Archived</Tag>}{row.description && <Typography.Text type="secondary" ellipsis className="wfb-name-desc">{row.description}</Typography.Text>}</div> },
          { title: 'Runs on', dataIndex: 'subject_object', render: (v: string) => objectLabel(v) },
          { title: 'Program', dataIndex: 'program_name', render: (v: string | null) => v ?? <span className="ss-empty">Any</span> },
          { title: 'Health plan', dataIndex: 'payer_name', render: (v: string | null) => v ?? <span className="ss-empty">Any</span> },
          { title: 'Versions', render: (_, row) => <span className="wfb-chips">{row.published_version ? <Tag color="green" variant="filled">Published v{row.published_version}</Tag> : <Tag>Not published</Tag>}{row.draft_version ? <Tag color="gold" variant="filled">Draft v{row.draft_version}</Tag> : null}</span> },
          { title: 'Running', dataIndex: 'running', align: 'right', render: (v: number, row) => <span className="ss-num">{v}{row.running_on_older_version > 0 && <Tooltip title={`${row.running_on_older_version} on an older version. Open the workflow to apply the newest version to them.`}><Tag color="orange" variant="filled" className="wfb-gap-left">{row.running_on_older_version} older</Tag></Tooltip>}</span> },
          { title: 'Starts by itself', dataIndex: 'auto_start', render: (v: boolean, row) => <Switch size="small" checked={v} loading={busyId === row.id} aria-label={`Start ${row.name} automatically on new records`} onChange={(checked) => void patch(row, { autoStart: checked }, checked ? 'It will start on each new record' : 'It will only start when someone starts it')} /> },
          { title: 'Changed', dataIndex: 'updated_at', responsive: ['xxl'], render: (v: string | undefined) => <Typography.Text type="secondary">{formatDateTime(v)}</Typography.Text> },
          {
            key: 'actions', title: <span className="ss-sr-only">Actions</span>, width: 56,
            render: (_, row) => (
              <Dropdown trigger={['click']} menu={{ items: [
                { key: 'open', label: 'Open', onClick: () => navigate(`/setup/workflows/${row.id}`) },
                { key: 'clone', icon: <CopyOutlined />, label: 'Copy for another plan or program', onClick: () => setDialog({ mode: 'clone', source: row }) },
                { key: 'export', icon: <ExportOutlined />, label: 'Export to a file', onClick: () => void exportOne(row) },
                { type: 'divider' },
                row.status === 'archived' ? { key: 'restore', icon: <InboxOutlined />, label: 'Bring back', onClick: () => void patch(row, { status: 'active' }, 'Workflow brought back') } : { key: 'archive', icon: <InboxOutlined />, label: 'Archive', danger: true, onClick: () => archive(row) },
              ] }}>
                <Button type="text" size="small" aria-label={`Actions for ${row.name}`}>⋯ <DownOutlined className="ss-sr-only" /></Button>
              </Dropdown>
            ),
          },
        ]}
      />
      <NewDefinitionDialog key={dialog ? `${dialog.mode}-${dialog.source?.id ?? dialog.file?.name ?? ''}` : 'none'} state={dialog} onClose={(id) => { setDialog(null); if (id) { void refresh(); navigate(`/setup/workflows/${id}`); } }} />
    </>
  );
}

function LibraryPage() {
  const navigate = useNavigate();
  const definitions = useDefinitions();
  const [tab, setTab] = useState<string>();
  const active = tab ?? (definitions.data && !definitions.data.definitions.length ? 'library' : 'mine');
  return (
    <div className="ss-page">
      <header className="ss-page-head">
        <div>
          <Typography.Title level={3} className="ss-page-title">Workflows</Typography.Title>
          <Typography.Text type="secondary">The steps your agency follows for each program and health plan: who does what, by when, and what happens next. Change them to match how you work.</Typography.Text>
        </div>
      </header>
      <Card>
        <Tabs activeKey={active} onChange={setTab} items={[
          { key: 'mine', label: `Your workflows${definitions.data ? ` (${definitions.data.definitions.filter((d) => d.status !== 'archived').length})` : ''}`, children: <DefinitionsList /> },
          { key: 'library', label: 'Library', children: <TemplateLibrary onInstalled={(id) => navigate(`/setup/workflows/${id}`)} /> },
        ]} />
      </Card>
    </div>
  );
}

export function WorkflowsSetup() {
  const { can } = useMeta();
  if (!can('setup.customize')) return <Result status="403" title="Your role cannot open this part of Setup" subTitle="Ask your agency administrator if you need access." extra={<Link to="/"><Button type="primary">Go home</Button></Link>} />;
  return (
    <Suspense fallback={<div className="ss-page"><Skeleton active paragraph={{ rows: 8 }} /></div>}>
      <Routes>
        <Route index element={<LibraryPage />} />
        <Route path=":id" element={<DefinitionEditor />} />
        <Route path="*" element={<LibraryPage />} />
      </Routes>
    </Suspense>
  );
}
