// The editor for one workflow: flow canvas, phases board, steps, deadlines, people, starting points, problems,
// compare, publish, apply to running cases, calendar. Edits go to the draft; running cases never change until
// a published version is applied to them.
import { ArrowLeftOutlined, CheckCircleOutlined, CloudUploadOutlined, DownOutlined, EditOutlined, ExportOutlined, ImportOutlined, PlusOutlined, SettingOutlined, SyncOutlined, WarningOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Badge, Breadcrumb, Button, Checkbox, Col, Dropdown, Form, Grid, Input, Modal, Result, Row, Select, Skeleton, Space, Tabs, Tag, Tooltip, Typography, Upload } from 'antd';
import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { api, ApiError } from '../../../lib/api';
import { formatDateTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { LookupInput } from '../../../platform/FieldInput';
import { useBuilderOptions } from '../shared/options';
import type { StepDef, WorkflowBody } from '../types';
import { CalendarSettingsPanel } from './CalendarSettings';
import { downloadJson, EditorContext, errorText, softChecks, useDefinitions, useRefreshWorkflows, type Detail, type Editor, type Part, type PartItem } from './model';
import { ClocksEditor, PeopleEditor, ProblemsList, StartEditor, StepsTable } from './Parts';
import { PhasesBoard } from './PhasesBoard';
import { ApplyModal, CompareView, InstancesList, PublishModal } from './Publish';
import { StepPanel } from './StepPanel';
import { readWorkflowFile } from './WorkflowsSetup';

const FlowCanvas = lazy(() => import('./FlowCanvas').then((m) => ({ default: m.FlowCanvas })));

function SettingsModal({ detail, open, onClose }: { detail: Detail; open: boolean; onClose: (changed: boolean) => void }) {
  const { message } = App.useApp();
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const d = detail.definition;
  const save = async () => {
    const values = await form.validateFields();
    setBusy(true);
    try {
      await api(`/api/workflow/definitions/${d.id}`, { method: 'PATCH', json: { name: values.name, description: values.description || null, programId: values.programId || null, payerId: values.payerId || null, autoStart: Boolean(values.autoStart) } });
      message.success('Saved');
      onClose(true);
    } catch (e) { message.error(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open={open} title="Workflow settings" okText="Save" onOk={() => void save()} confirmLoading={busy} onCancel={() => onClose(false)} destroyOnHidden>
      <Form form={form} layout="vertical" initialValues={{ name: d.name, description: d.description ?? '', programId: d.program_id ?? undefined, payerId: d.payer_id ?? undefined, autoStart: d.auto_start }}>
        <Form.Item name="name" label="Name" rules={[{ required: true, message: 'Name is required.' }, { min: 2, max: 120 }]}><Input /></Form.Item>
        <Form.Item name="description" label="Description"><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={1000} /></Form.Item>
        <Row gutter={12}>
          <Col xs={24} sm={12}><Form.Item name="programId" label="Program"><LookupInput object="program" initialLabel={d.program_name ?? undefined} placeholder="Program" /></Form.Item></Col>
          <Col xs={24} sm={12}><Form.Item name="payerId" label="Health plan"><LookupInput object="payer" initialLabel={d.payer_name ?? undefined} placeholder="Health plan" /></Form.Item></Col>
        </Row>
        <Form.Item name="autoStart" valuePropName="checked" className="ss-tight"><Checkbox>Auto-start on new records</Checkbox></Form.Item>
      </Form>
    </Modal>
  );
}

export function DefinitionEditor() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const client = useQueryClient();
  const refreshAll = useRefreshWorkflows();
  const { meta } = useMeta();
  const { message, modal } = App.useApp();
  const screens = Grid.useBreakpoint();
  const small = !screens.md;
  const [params, setParams] = useSearchParams();
  const queryKey = useMemo(() => ['workflow', 'definition', id], [id]);
  const { data: detail, isLoading, error, refetch } = useQuery({ queryKey, queryFn: () => api<Detail>(`/api/workflow/definitions/${id}`) });
  const options = useBuilderOptions();
  // The list carries the counts of running cases; the detail does not.
  const listRow = useDefinitions().data?.definitions.find((row) => row.id === id);

  // What is on screen: the draft (editable), or a published / older version (read only).
  const [viewing, setViewing] = useState<number | 'draft' | 'published' | null>(null);
  const [body, setBody] = useState<WorkflowBody | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [saving, setSaving] = useState(0);
  const [panel, setPanel] = useState<{ key: string | null; preset?: Partial<StepDef> } | null>(null);
  const [publishOpen, setPublishOpen] = useState(false);
  const [applyOpen, setApplyOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const tab = params.get('tab') ?? (small ? 'steps' : 'flow');
  const setTab = (key: string) => { const next = new URLSearchParams(params); next.set('tab', key); setParams(next, { replace: true }); };

  const mode: number | 'draft' | 'published' | null = viewing ?? (detail ? (detail.draft ? 'draft' : detail.published ? 'published' : null) : null);
  const older = useQuery({
    queryKey: ['workflow', 'definition', id, 'version', mode], enabled: typeof mode === 'number',
    queryFn: () => api<{ version: number; status: string; notes: string | null; publishedAt: string | null; body: WorkflowBody; problems: string[] }>(`/api/workflow/definitions/${id}/versions/${mode}`),
  });

  useEffect(() => {
    if (!detail) return;
    if (viewing === 'draft' && !detail.draft) { setViewing(null); return; }
    const next = mode === 'draft' ? detail.draft?.body : mode === 'published' ? detail.published?.body : older.data?.body;
    if (next) setBody(next);
    setProblems(mode === 'draft' ? detail.draft?.problems ?? [] : mode === 'published' ? [] : older.data?.problems ?? []);
  }, [detail, mode, older.data, viewing]);

  useEffect(() => { const step = params.get('step'); if (step && body?.steps.some((s) => s.key === step)) setPanel({ key: step }); }, [params, body === null]); // eslint-disable-line react-hooks/exhaustive-deps

  const readOnly = mode !== 'draft';
  const apply = (next: WorkflowBody) => setBody(next);
  const failed = async (e: unknown) => {
    message.error(e instanceof ApiError && e.fields.length ? `${e.message}` : errorText(e, 'Could not save changes.'));
    await client.invalidateQueries({ queryKey });
  };

  const saveBody = async (next: WorkflowBody): Promise<boolean> => {
    const before = body;
    apply(next);
    setSaving((n) => n + 1);
    try {
      const result = await api<{ version: number; problems: string[] }>(`/api/workflow/definitions/${id}/draft`, { method: 'PUT', json: { body: next } });
      setProblems(result.problems);
      return true;
    } catch (e) { if (before) apply(before); await failed(e); return false; } finally { setSaving((n) => n - 1); }
  };

  const savePart = async (part: Part, item: PartItem): Promise<boolean> => {
    const current = body;
    if (!current) return false;
    const list = current[part] as PartItem[];
    const index = list.findIndex((x) => x.key === item.key);
    const nextList = index >= 0 ? list.map((x, i) => (i === index ? item : x)) : [...list, item];
    const next = { ...current, [part]: nextList } as WorkflowBody;
    // The small-edit route merges what it is sent, so it cannot clear a setting. When something was cleared, send the whole draft.
    const cleared = index >= 0 && Object.keys(list[index]!).some((key) => (item as unknown as Record<string, unknown>)[key] === undefined);
    if (cleared) return saveBody(next);
    apply(next);
    setSaving((n) => n + 1);
    try {
      const result = await api<{ version: number; problems: string[] }>(`/api/workflow/definitions/${id}/draft/${part}/${item.key}`, { method: 'PUT', json: item });
      setProblems(result.problems);
      return true;
    } catch (e) { apply(current); await failed(e); return false; } finally { setSaving((n) => n - 1); }
  };

  const removePart = async (part: Part, key: string): Promise<boolean> => {
    const current = body;
    if (!current) return false;
    const next = { ...current, [part]: (current[part] as PartItem[]).filter((x) => x.key !== key) } as WorkflowBody;
    if (part === 'steps') {
      next.steps = next.steps.map((s) => (s.next.some((b) => b.to === key) ? { ...s, next: s.next.filter((b) => b.to !== key) } : s));
      // Phase starts and starting points that named the step would become problems; the server only removes arrows.
      if (next.phases.some((p) => p.entry.includes(key)) || (next.start ?? []).some((r) => r.step === key)) {
        next.phases = next.phases.map((p) => (p.entry.includes(key) ? { ...p, entry: p.entry.filter((k) => k !== key) } : p));
        next.start = (next.start ?? []).filter((r) => r.step !== key);
        return saveBody(next);
      }
    }
    apply(next);
    setSaving((n) => n + 1);
    try {
      const result = await api<{ version: number; problems: string[] }>(`/api/workflow/definitions/${id}/draft/${part}/${key}`, { method: 'DELETE' });
      setProblems(result.problems);
      return true;
    } catch (e) { apply(current); await failed(e); return false; } finally { setSaving((n) => n - 1); }
  };

  const editor: Editor | null = detail && body ? {
    definition: { ...detail.definition, running: listRow?.running ?? 0, running_on_older_version: listRow?.running_on_older_version ?? 0 }, body, readOnly, saving: saving > 0, options: options.data, subject: detail.definition.subject_object,
    savePart, removePart, saveBody, openStep: (key) => setPanel({ key }), newStep: (preset) => setPanel({ key: null, preset }),
  } : null;
  const soft = useMemo(() => (body ? softChecks(body) : []), [body]);

  if (isLoading) return <div className="ss-page"><Skeleton active paragraph={{ rows: 10 }} /></div>;
  if (error || !detail) {
    const status = error instanceof ApiError ? error.status : 500;
    return <Result status={status === 404 ? '404' : 'warning'} title={status === 404 ? 'Workflow not found' : 'Could not load workflow'} subTitle={status === 404 ? undefined : errorText(error)} extra={<Space><Button onClick={() => void refetch()}>Retry</Button><Link to="/setup/workflows"><Button type="primary">Back to workflows</Button></Link></Space>} />;
  }
  const d = { ...detail.definition, running: listRow?.running ?? detail.definition.running ?? 0, running_on_older_version: listRow?.running_on_older_version ?? detail.definition.running_on_older_version ?? 0, program_name: detail.definition.program_name ?? listRow?.program_name ?? null, payer_name: detail.definition.payer_name ?? listRow?.payer_name ?? null };
  const objectLabel = meta.objects.find((o) => o.key === d.subject_object)?.label ?? d.subject_object;

  const openDraft = async () => {
    setBusy(true);
    try {
      await api(`/api/workflow/definitions/${id}/draft`, { json: {} });
      await client.invalidateQueries({ queryKey });
      setViewing('draft');
      message.success(detail.published ? `Draft created from version ${detail.published.version}. Active cases are not affected until you publish and apply it.` : 'Draft created');
    } catch (e) { message.error(errorText(e, 'Could not create draft.')); } finally { setBusy(false); }
  };
  const discardDraft = () => modal.confirm({
    title: 'Discard draft?', okText: 'Discard', okButtonProps: { danger: true },
    content: detail.published ? `All changes since version ${detail.published.version} are lost. The published version is unchanged.` : 'This workflow was never published, so discarding the draft leaves it with no steps.',
    onOk: async () => {
      try { await api(`/api/workflow/definitions/${id}/draft`, { method: 'DELETE' }); setViewing(null); await refreshAll(); message.success('Draft discarded'); }
      catch (e) { message.error(errorText(e, 'Could not discard draft.')); }
    },
  });
  const exportJson = () => {
    if (!body) return;
    const version = mode === 'draft' ? detail.draft?.version : mode === 'published' ? detail.published?.version : mode;
    downloadJson(`${d.key}-v${version ?? ''}${mode === 'draft' ? '-draft' : ''}.json`, { format: 'supportsync.workflow', exportedAt: new Date().toISOString(), name: d.name, description: d.description, subjectObject: d.subject_object, version, body });
  };
  const importInto = async (file: File) => {
    try {
      const parsed = await readWorkflowFile(file);
      modal.confirm({
        title: 'Replace draft?', okText: 'Replace draft',
        content: `The file has ${parsed.body.steps.length} ${parsed.body.steps.length === 1 ? 'step' : 'steps'} in ${parsed.body.phases.length} ${parsed.body.phases.length === 1 ? 'phase' : 'phases'}. The current draft is replaced. The published version and active cases are unchanged.`,
        onOk: async () => {
          if (!detail.draft) await api(`/api/workflow/definitions/${id}/draft`, { json: {} });
          setSaving((n) => n + 1);
          try {
            const result = await api<{ problems: string[] }>(`/api/workflow/definitions/${id}/draft`, { method: 'PUT', json: { body: parsed.body, notes: 'Imported from a file.' } });
            await client.invalidateQueries({ queryKey });
            setViewing('draft');
            message.success(result.problems.length ? `Imported. ${result.problems.length} ${result.problems.length === 1 ? 'issue' : 'issues'} to fix before publishing.` : 'Imported into draft');
          } catch (e) { message.error(errorText(e, 'Could not import file.')); } finally { setSaving((n) => n - 1); }
        },
      });
    } catch (e) { message.error(errorText(e)); }
    return false;
  };

  const versionOptions = [
    ...(detail.draft ? [{ value: 'draft' as const, label: `Draft v${detail.draft.version} (editing)` }] : []),
    ...detail.versions.filter((v) => v.status !== 'draft').sort((a, b) => b.version - a.version).map((v) => ({ value: v.status === 'published' ? ('published' as const) : v.version, label: `${v.status === 'published' ? 'Published' : 'Older'} v${v.version}` })),
  ];
  const problemCount = problems.length;

  return (
    <div className="ss-page wfb-editor">
      <Breadcrumb className="ss-breadcrumb" items={[{ title: <Link to="/setup/workflows">Workflows</Link> }, { title: d.name }]} />
      <header className="ss-record-head">
        <div className="ss-record-title">
          <Tooltip title="Back to workflows"><Button type="text" icon={<ArrowLeftOutlined />} aria-label="Back to workflows" onClick={() => navigate('/setup/workflows')} /></Tooltip>
          <div>
            <Typography.Text type="secondary" className="ss-record-kind">{objectLabel} workflow{d.program_name ? ` · ${d.program_name}` : ''}{d.payer_name ? ` · ${d.payer_name}` : ''}</Typography.Text>
            <Typography.Title level={3} className="ss-page-title">{d.name}</Typography.Title>
            <div className="wfb-chips wfb-head-chips">
              {detail.published ? <Tooltip title={`Published ${formatDateTime(detail.published.publishedAt)}`}><Tag color="green" variant="filled" icon={<CheckCircleOutlined />}>Published v{detail.published.version}</Tag></Tooltip> : <Tag>Unpublished</Tag>}
              {detail.draft && <Tooltip title={`Last modified ${formatDateTime(detail.draft.updatedAt)}`}><Tag color="gold" variant="filled" icon={<EditOutlined />}>Draft v{detail.draft.version}</Tag></Tooltip>}
              {d.status === 'archived' && <Tag>Archived</Tag>}
              <Tag>{d.running} active</Tag>
              {d.running_on_older_version > 0 && <Tag color="orange" variant="filled">{d.running_on_older_version} on an older version</Tag>}
              {!readOnly && <Typography.Text type="secondary" className="wfb-save-state" aria-live="polite">{saving > 0 ? <><SyncOutlined spin /> Saving…</> : 'Saved'}</Typography.Text>}
            </div>
          </div>
        </div>
        <div className="ss-record-actions">
          {versionOptions.length > 1 && <Select className="wfb-version-pick" aria-label="Version" value={mode ?? undefined} options={versionOptions} onChange={(value) => setViewing(value)} />}
          {!detail.draft && <Button type="primary" icon={<EditOutlined />} loading={busy} onClick={() => void openDraft()}>Create draft</Button>}
          {detail.draft && mode === 'draft' && <Button type="primary" icon={<CloudUploadOutlined />} onClick={() => setPublishOpen(true)}>Publish</Button>}
          {d.running_on_older_version > 0 && detail.published && <Button icon={<SyncOutlined />} onClick={() => setApplyOpen(true)}>Apply to active cases</Button>}
          <Dropdown trigger={['click']} menu={{ items: [
            { key: 'settings', icon: <SettingOutlined />, label: 'Workflow settings', onClick: () => setSettingsOpen(true) },
            { key: 'export', icon: <ExportOutlined />, label: 'Export version', onClick: exportJson },
            { key: 'import', icon: <ImportOutlined />, label: <Upload accept=".json,application/json" showUploadList={false} beforeUpload={(file) => importInto(file)}><span>Import into draft</span></Upload> },
            ...(detail.published ? [{ key: 'apply', icon: <SyncOutlined />, label: 'Apply published version', onClick: () => setApplyOpen(true) }] : []),
            ...(detail.draft ? [{ type: 'divider' as const }, { key: 'discard', danger: true, label: 'Discard draft', onClick: discardDraft }] : []),
          ] }}>
            <Button aria-label="More actions">More <DownOutlined /></Button>
          </Dropdown>
        </div>
      </header>

      {readOnly && detail.draft && <Alert type="info" showIcon className="ss-gap-bottom" title={`Viewing ${mode === 'published' ? 'published version' : `version ${mode}`} (read-only)`} action={<Button size="small" onClick={() => setViewing('draft')}>Open draft</Button>} />}
      {readOnly && !detail.draft && detail.published && <Alert type="info" showIcon className="ss-gap-bottom" title={`Published version (v${detail.published.version}). Create a draft to edit.`} action={<Button size="small" type="primary" loading={busy} onClick={() => void openDraft()}>Create draft</Button>} />}
      {!readOnly && problemCount > 0 && <Alert type="warning" showIcon className="ss-gap-bottom" icon={<WarningOutlined />} title={`${problemCount} ${problemCount === 1 ? 'issue' : 'issues'} to fix before publishing`} action={<Button size="small" onClick={() => setTab('problems')}>Show</Button>} />}

      {!editor || !body ? (typeof mode === 'number' && older.error ? <Result status="warning" title="Could not load version" subTitle={errorText(older.error)} /> : mode === null ? (
        <Result title="No steps" extra={<Button type="primary" loading={busy} onClick={() => void openDraft()}>Create draft</Button>} />
      ) : <Skeleton active paragraph={{ rows: 8 }} />) : (
        <EditorContext.Provider value={editor}>
          <Tabs
            className="wfb-tabs" activeKey={tab} onChange={setTab} destroyOnHidden
            tabBarExtraContent={!readOnly && !small ? <Button icon={<PlusOutlined />} onClick={() => editor.newStep()}>Add step</Button> : undefined}
            items={[
              { key: 'flow', label: 'Flow', children: <Suspense fallback={<Skeleton active />}><FlowCanvas /></Suspense> },
              { key: 'phases', label: 'Phases', children: <PhasesBoard /> },
              { key: 'steps', label: `Steps (${body.steps.length})`, children: <StepsTable /> },
              { key: 'clocks', label: `Deadlines (${body.clocks.length})`, children: <ClocksEditor /> },
              { key: 'people', label: 'Responsibilities', children: <PeopleEditor /> },
              { key: 'start', label: 'Start rules', children: <StartEditor /> },
              { key: 'problems', label: <span>Issues <Badge count={problemCount} size="small" /> {soft.length > 0 && <Badge count={soft.length} size="small" color="var(--ant-color-warning)" />}</span>, children: <ProblemsList problems={problems} soft={soft} onTab={setTab} /> },
              { key: 'compare', label: 'Versions', children: <CompareView detail={detail} onView={(version) => setViewing(version)} /> },
              { key: 'cases', label: `Active cases (${d.running})`, children: <InstancesList definitionId={id} latest={detail.published?.version ?? null} onApply={() => setApplyOpen(true)} /> },
              { key: 'calendar', label: 'Calendar', children: <CalendarSettingsPanel /> },
            ]}
          />
          <StepPanel state={panel} onClose={() => { setPanel(null); if (params.get('step')) { const next = new URLSearchParams(params); next.delete('step'); setParams(next, { replace: true }); } }} />
        </EditorContext.Provider>
      )}

      <PublishModal open={publishOpen} detail={detail} problems={problems} softCount={soft.length} onClose={async (published) => { setPublishOpen(false); if (published) { setViewing(null); await refreshAll(); if (published.runningOnOlder > 0) setApplyOpen(true); } }} onShowProblems={() => { setPublishOpen(false); setTab('problems'); }} />
      <ApplyModal open={applyOpen} definitionId={id} version={detail.published?.version ?? null} onClose={async (changed) => { setApplyOpen(false); if (changed) await refreshAll(); }} />
      <SettingsModal key={`${d.updated_at}`} detail={{ ...detail, definition: d }} open={settingsOpen} onClose={async (changed) => { setSettingsOpen(false); if (changed) await refreshAll(); }} />
    </div>
  );
}
