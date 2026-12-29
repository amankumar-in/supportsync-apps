// The editor of one workflow: its steps (chart, phases, list), deadlines, people and starting points, then the review that puts a draft in use, the cases that
// follow it and its versions. Changes go to the draft; a running case changes only when somebody moves it to a newer version.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Checkbox, Form, Input, Skeleton, Tabs, Upload } from 'antd';
import { useEffect, useMemo, useState } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { api, ApiError, isMissing } from '../../../lib/api';
import { count, formatDate } from '../../../lib/format';
import { LookupInput } from '../../../platform/FieldInput';
import { Count, Head, MoreActions, Nothing, Notice, Page, Status } from '../../../ui/Page';
import { Ask } from '../../programs/Ask';
import { useBuilderOptions } from '../shared/options';
import { useWords, type Alias } from '../shared/words';
import type { Responsibility, StepDef, WorkflowBody } from '../types';
import { Cases, MoveCases } from './Cases';
import { Deadlines } from './Deadlines';
import { exportWorkflow, readWorkflowFile } from './files';
import { aliasesOf, EditorContext, errorText, softChecks, useDefinitions, useRefreshWorkflows, type Detail, type Editor, type Part, type PartItem } from './model';
import { People } from './People';
import { Review, ReviewDialogs, useReview } from './Review';
import { Start } from './Start';
import { StepPanel } from './StepPanel';
import { Steps } from './Steps';
import { Versions, viewOf } from './Versions';
import { useSize } from '../../../ui/size';

const NO_ALIASES: Alias[] = [];
const NO_PEOPLE: Responsibility[] = [];
// Links from before the tabs were joined.
const OLD_TABS: Record<string, string> = { flow: 'steps', phases: 'steps', clocks: 'deadlines', problems: 'review', compare: 'versions', calendar: 'steps' };

function Settings({ detail, onClose }: { detail: Detail; onClose: () => void }) {
  const d = detail.definition; const type = useWords().typeName(d.subject_object).toLowerCase();
  return (
    <Ask title="Workflow settings" ok="Save settings" done="Settings saved" onClose={onClose} initial={{ name: d.name, description: d.description ?? '', programId: d.program_id ?? undefined, payerId: d.payer_id ?? undefined, autoStart: d.auto_start }}
      run={(v) => api(`/api/workflow/definitions/${d.id}`, { method: 'PATCH', json: { name: v.name, description: v.description || null, programId: v.programId || null, payerId: v.payerId || null, autoStart: Boolean(v.autoStart) } })}>
      <Form.Item name="name" label="Name" rules={[{ required: true, whitespace: true, message: 'Name is required.' }, { min: 2, message: 'Name needs at least 2 letters.' }]}><Input maxLength={120} /></Form.Item>
      <Form.Item name="description" label="Description"><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} maxLength={1000} /></Form.Item>
      <Form.Item name="programId" label="Program"><LookupInput object="program" initialLabel={d.program_name ?? undefined} placeholder="All programs" /></Form.Item>
      <Form.Item name="payerId" label="Health plan"><LookupInput object="payer" initialLabel={d.payer_name ?? undefined} placeholder="All health plans" /></Form.Item>
      <Form.Item name="autoStart" valuePropName="checked"><Checkbox>Start automatically for each new {type}</Checkbox></Form.Item>
    </Ask>
  );
}

export function DefinitionEditor() {
  const size = useSize();
  const { id = '' } = useParams();
  const client = useQueryClient();
  const refreshAll = useRefreshWorkflows();
  const { message, modal } = App.useApp();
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
  const [moving, setMoving] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const asked = params.get('tab') ?? 'steps'; const tab = OLD_TABS[asked] ?? asked;
  const setTab = (key: string) => setParams((p) => { const next = new URLSearchParams(p); next.set('tab', key); for (const k of ['view', 'phase', 'state', 'step']) next.delete(k); return next; }, { replace: true });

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
    message.error(e instanceof ApiError && e.fields.length ? e.message : errorText(e, 'Could not save changes.'));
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

  // The draft is looked at together with the review only there; everywhere else the check would be asked for after each change.
  const review = useReview(detail, tab === 'review' && mode === 'draft', (p) => { setViewing(null); if (p.runningOnOlder) setMoving(true); });
  const context = body?.context; const aliases = useMemo(() => (context ? aliasesOf({ context } as WorkflowBody) : NO_ALIASES), [context]);
  const words = useWords(aliases, body?.responsibilities ?? NO_PEOPLE);
  const soft = useMemo(() => (body ? softChecks(body) : []), [body]);
  const back = { to: '/setup/workflows', label: 'Workflows' };

  if (isLoading) return <Page><Head title="Workflow" back={back} /><Skeleton active paragraph={{ rows: 10 }} /></Page>;
  if (error || !detail) {
    const gone = isMissing(error);
    return <Page><Head title="Workflow" back={back} /><Nothing title={gone ? 'This workflow does not exist' : 'The workflow could not be loaded'} action={gone ? undefined : <Button onClick={() => void refetch()}>Try again</Button>}>{gone ? undefined : errorText(error)}</Nothing></Page>;
  }
  const d = { ...listRow, ...detail.definition, running: listRow?.running ?? 0, running_on_older_version: listRow?.running_on_older_version ?? 0, program_name: detail.definition.program_name ?? listRow?.program_name ?? null, payer_name: detail.definition.payer_name ?? listRow?.payer_name ?? null };
  const editor: Editor | null = body ? { definition: d, body, readOnly, lockedClocks: detail.lockedClocks, saving: saving > 0, options: options.data, subject: d.subject_object, words, aliases, savePart, removePart, saveBody, openStep: (key) => setPanel({ key }), newStep: (preset) => setPanel({ key: null, preset }) } : null;

  const openDraft = async () => {
    setBusy(true);
    try { await api(`/api/workflow/definitions/${id}/draft`, { json: {} }); await refreshAll(); setViewing('draft'); message.success('Draft created'); }
    catch (e) { message.error(errorText(e)); } finally { setBusy(false); }
  };
  const discard = () => modal.confirm({
    title: 'Discard this draft?', okText: 'Discard draft', okButtonProps: { danger: true }, content: detail.published ? `All changes since version ${detail.published.version} will be lost. That version stays in use.` : 'The workflow was never published, so all its steps are lost.',
    onOk: async () => { try { await api(`/api/workflow/definitions/${id}/draft`, { method: 'DELETE' }); setViewing(null); await refreshAll(); message.success('Draft discarded'); } catch (e) { message.error(errorText(e)); } },
  });
  const number = mode === 'draft' ? detail.draft?.version : mode === 'published' ? detail.published?.version : mode ?? undefined;
  const importInto = async (file: File) => {
    try {
      const parsed = await readWorkflowFile(file);
      modal.confirm({
        title: 'Replace the draft?', okText: 'Replace draft', content: `The file has ${count(parsed.body.steps.length, 'step')} in ${count(parsed.body.phases.length, 'phase')}. It replaces the current draft.`,
        onOk: async () => {
          try {
            if (!detail.draft) await api(`/api/workflow/definitions/${id}/draft`, { json: {} });
            await api(`/api/workflow/definitions/${id}/draft`, { method: 'PUT', json: { body: parsed.body, notes: 'Imported from a file.' } }); await refreshAll(); setViewing('draft'); message.success('Imported into the draft');
          } catch (e) { message.error(errorText(e)); }
        },
      });
    } catch (e) { message.error(errorText(e)); }
    return false;
  };
  const phone = size === 'phone';
  const versions = [...detail.versions].sort((a, b) => b.version - a.version); const waiting = tab === 'review' && review.waiting;
  // On a phone the head keeps two facts, so that the list starts high on the screen.
  const about = [...(phone ? [] : [`${words.typeName(d.subject_object)} workflow`, d.program_name, d.payer_name]), detail.published && `Version ${detail.published.version} in use since ${formatDate(detail.published.publishedAt)}`, count(d.running, 'active case')].filter(Boolean).join(' · ');
  const main = !detail.draft ? { label: 'Create draft', run: () => void openDraft() } : readOnly ? { label: 'Open draft', run: () => setViewing('draft') } : tab === 'review' ? review.main : { label: 'Review draft', run: () => setTab('review') };
  const second = tab === 'review' ? review.other : null; const n = (value: number) => (value ? <Count n={value} /> : null);

  return (
    <Page cards parts className="wfb-editor">
      <Head title={d.name} back={back} about={about} status={d.status === 'archived' ? <Status tone="none">Archived</Status> : mode === 'draft' ? <Status tone="info">Draft of version {number}</Status> : mode === 'published' ? <Status tone="good">In use</Status> : number ? <Status tone="none">Version {number}, not in use</Status> : undefined}
        actions={<>
          <MoreActions items={[
            { key: 'settings', label: 'Workflow settings', onClick: () => setSettingsOpen(true) },
            ...(versions.length > 1 ? [{ key: 'version', label: 'Show version', children: versions.map((v) => ({ key: `v${v.version}`, label: `Version ${v.version}${v.status === 'draft' ? ' (draft)' : v.status === 'published' ? ' (in use)' : ''}`, disabled: v.version === number, onClick: () => setViewing(viewOf(v)) })) }] : []),
            ...(body ? [{ key: 'export', label: 'Export', onClick: () => exportWorkflow(d, number ?? 1, body, mode === 'draft') }] : []),
            { key: 'import', label: <Upload accept=".json,application/json" showUploadList={false} beforeUpload={importInto}><span>Import into draft</span></Upload> },
            ...(detail.published && d.running_on_older_version > 0 ? [{ key: 'move', label: `Move cases to version ${detail.published.version}`, onClick: () => setMoving(true) }] : []),
            ...(detail.draft ? [{ type: 'divider' as const }, { key: 'discard', label: 'Discard draft', danger: true, onClick: discard }] : []),
          ]} />
          {second && <Button loading={review.busy} onClick={second.run}>{second.label}</Button>}
          {main && <Button type={phone && !detail.draft ? 'default' : 'primary'} loading={busy || review.busy} onClick={main.run}>{main.label}</Button>}
        </>} />
      <Notice of={[
        saving > 0 ? null : waiting && review.query.data?.approval && !review.query.data.approval.forMe && { tone: 'info', title: `Waiting for ${review.query.data.approval.approver.name} to approve`, why: 'Changing the draft withdraws the request.' },
        !readOnly && tab !== 'review' && problems.length > 0 && { tone: 'warn', title: `${count(problems.length, 'thing')} to fix before this draft can be used`, action: <Button onClick={() => setTab('review')}>Show</Button> },
        detail.published && d.running_on_older_version > 0 && { tone: 'info', title: `${count(d.running_on_older_version, 'active case')} ${d.running_on_older_version === 1 ? 'follows' : 'follow'} an earlier version`, action: <Button onClick={() => setMoving(true)}>Move cases</Button> },
      ]} />
      {!editor || !body ? (typeof mode === 'number' && older.error ? <Nothing title="This version could not be loaded" action={<Button onClick={() => void older.refetch()}>Try again</Button>}>{errorText(older.error)}</Nothing> : mode === null ? <Nothing title="No steps" /> : <Skeleton active paragraph={{ rows: 8 }} />) : (
        <EditorContext.Provider value={editor}>
          <section className="pg-sheet"><Tabs className="ss-view-tabs" activeKey={tab} onChange={setTab} destroyOnHidden items={[
            { key: 'steps', label: <>Steps{n(body.steps.length)}</>, children: <Steps /> },
            { key: 'deadlines', label: <>Deadlines{n(body.clocks.length)}</>, children: <Deadlines /> },
            { key: 'people', label: 'People', children: <People /> },
            { key: 'start', label: 'Start', children: <Start /> },
            { key: 'review', label: <>Review{n(readOnly ? 0 : problems.length)}</>, children: mode === 'draft' ? <Review review={review} problems={problems} soft={soft} onTab={setTab} /> : <Nothing title="No draft is open">Changes are made in a draft, which is reviewed here before it is used.</Nothing> },
            { key: 'cases', label: <>Cases{n(d.running)}</>, children: <Cases definitionId={id} latest={detail.published?.version ?? null} /> },
            { key: 'versions', label: 'Versions', children: <Versions detail={detail} onView={(v) => { setViewing(v); setTab('steps'); }} /> },
          ]} /></section>
          <StepPanel state={panel} onClose={() => { setPanel(null); if (params.get('step')) setParams((p) => { const next = new URLSearchParams(p); next.delete('step'); return next; }, { replace: true }); }} />
          <ReviewDialogs review={review} running={d.running} />
        </EditorContext.Provider>
      )}
      {moving && <MoveCases definitionId={id} onClose={(changed) => { setMoving(false); if (changed) void refreshAll(); }} />}
      {settingsOpen && <Settings detail={{ ...detail, definition: d }} onClose={() => setSettingsOpen(false)} />}
    </Page>
  );
}
