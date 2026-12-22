// The form builder: design, logic, scoring, preview and test, settings and versions for one form or note template.
// The working copy saves itself; people only ever fill in a published version.
import { CheckCircleOutlined, CloudSyncOutlined, DownOutlined, ExclamationCircleOutlined, EyeOutlined, LockOutlined, RedoOutlined, UndoOutlined } from '@ant-design/icons';
import { useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Dropdown, Result, Skeleton, Tabs, Tag, Tooltip, Typography } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { ApiError } from '../../../lib/api';
import { fromNow } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { cPost, cPut, errorText, useClinical, type FormDetail } from '../api';
import { checkDefinition, pendingWording, type FormDefinition } from '../forms-eval';
import { LoadError, PageHead, PickTag, useAsk } from '../shared';
import { BuildView, type Selection } from './BuildView';
import { CATEGORY_LABELS, downloadJson, findField, text } from './defs';
import type { Mutate } from './FieldProperties';
import { LicenseModal, LoadWordingModal, NewFormModal } from './FormDialogs';
import { PreviewPanel } from './PreviewPanel';
import { LogicPanel, ScoringPanel } from './RulesPanels';
import { SettingsPanel, VersionsPanel } from './SettingsVersions';
import '../../../styles/clinical.css';

type SaveState = 'saved' | 'waiting' | 'saving' | 'blocked' | 'error';
const sameDef = (a: FormDefinition | null, b: FormDefinition | null) => JSON.stringify(a) === JSON.stringify(b);

function Builder({ initial, formId }: { initial: FormDetail; formId: string }) {
  const { can } = useMeta();
  const { message, modal } = App.useApp();
  const client = useQueryClient();
  const navigate = useNavigate();
  const ask = useAsk();
  const [detail, setDetail] = useState(initial);
  const [def, setDef] = useState<FormDefinition>(() => structuredClone(initial.form.draft!) as FormDefinition);
  const [past, setPast] = useState<FormDefinition[]>([]);
  const [future, setFuture] = useState<FormDefinition[]>([]);
  const [selection, setSelection] = useState<Selection>(null);
  const [tab, setTab] = useState('build');
  const [state, setState] = useState<SaveState>('saved');
  const [saveError, setSaveError] = useState('');
  const [busy, setBusy] = useState(false);
  const [copyOpen, setCopyOpen] = useState(false);
  const [licenseOpen, setLicenseOpen] = useState(false);
  const [wordingOpen, setWordingOpen] = useState(false);
  const saved = useRef<FormDefinition>(structuredClone(initial.form.draft!) as FormDefinition);
  const version = useRef(initial.form.updated_at);
  const lastEdit = useRef(0);
  const defRef = useRef(def);
  useEffect(() => { defRef.current = def; }, [def]);
  const saving = useRef<Promise<boolean> | null>(null);

  const form = detail.form;
  const manage = can('setup.customize');
  const locked = Boolean(form.locked_content);
  const readOnly = !manage || locked;
  const problems = useMemo(() => checkDefinition(def), [def]);
  const pending = useMemo(() => pendingWording(def), [def]);
  const fieldCount = useMemo(() => def.pages.reduce((n, p) => n + p.sections.reduce((m, s) => m + s.fields.length, 0), 0), [def]);

  const accept = useCallback((next: FormDetail) => {
    setDetail(next); version.current = next.form.updated_at;
    client.setQueryData(['clinical', 'form', formId], next);
    void client.invalidateQueries({ queryKey: ['clinical', 'forms'] });
  }, [client, formId]);

  /** Changes the working copy. Quick runs of typing count as one step for Undo. */
  const mutate: Mutate = useCallback((change) => {
    if (readOnly) return;
    const current = defRef.current;
    const next = structuredClone(current);
    change(next);
    if (sameDef(current, next)) return;
    const now = Date.now();
    if (now - lastEdit.current > 900) setPast((p) => [...p.slice(-79), current]);
    lastEdit.current = now;
    setFuture([]);
    defRef.current = next;
    setDef(next);
  }, [readOnly]);
  const undo = useCallback(() => setPast((p) => { if (!p.length) return p; const previous = p[p.length - 1]!; setFuture((f) => [defRef.current, ...f]); defRef.current = previous; setDef(previous); lastEdit.current = 0; return p.slice(0, -1); }), []);
  const redo = useCallback(() => setFuture((f) => { if (!f.length) return f; const next = f[0]!; setPast((p) => [...p, defRef.current]); defRef.current = next; setDef(next); lastEdit.current = 0; return f.slice(1); }), []);

  const save = useCallback(async (): Promise<boolean> => {
    if (saving.current) await saving.current;
    const current = defRef.current;
    if (sameDef(current, saved.current)) { setState('saved'); return true; }
    if (checkDefinition(current).length) { setState('blocked'); return false; }
    setState('saving');
    const run = (async () => {
      try {
        const next = await cPut<FormDetail>(`/forms/${formId}/draft`, { definition: current, version: version.current });
        saved.current = current;
        accept(next);
        setState(sameDef(defRef.current, current) ? 'saved' : 'waiting');
        return true;
      } catch (e) {
        if (e instanceof ApiError && e.status === 409) {
          setState('error'); setSaveError('Form was changed by another user.');
          modal.confirm({
            title: 'Form changed by another user', content: 'Your latest changes were not saved. Loading their version discards your unsaved changes.', okText: 'Load latest version', cancelText: 'Keep my version',
            onOk: async () => { const fresh = await client.fetchQuery<FormDetail>({ queryKey: ['clinical', 'form', formId], queryFn: () => cPost<FormDetail>(`/forms/${formId}/retire`, { retire: form.status === 'retired' }), staleTime: 0 }).catch(() => null); if (fresh?.form.draft) { accept(fresh); saved.current = fresh.form.draft; defRef.current = fresh.form.draft; setDef(fresh.form.draft); setPast([]); setFuture([]); setState('saved'); } },
          });
        } else { setState('error'); setSaveError(errorText(e)); }
        return false;
      } finally { saving.current = null; }
    })();
    saving.current = run;
    return run;
  }, [accept, client, form.status, formId, modal]);

  // Saves a moment after the last change.
  useEffect(() => {
    if (readOnly || sameDef(def, saved.current)) return;
    if (problems.length) { setState('blocked'); return; }
    setState('waiting');
    const timer = window.setTimeout(() => void save(), 1200);
    return () => window.clearTimeout(timer);
  }, [def, problems.length, readOnly, save]);
  // Leaving with unsaved work asks first.
  useEffect(() => {
    const dirty = state !== 'saved';
    const warn = (e: BeforeUnloadEvent) => { if (dirty) e.preventDefault(); };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [state]);
  // Ctrl/Cmd+Z and Ctrl/Cmd+Shift+Z outside text boxes (inside one, the box's own undo applies). Ctrl/Cmd+S saves now.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      const key = e.key.toLowerCase();
      if (key === 's') { e.preventDefault(); void save(); return; }
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      if (key === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); }
      if (key === 'y') { e.preventDefault(); redo(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [redo, save, undo]);

  const act = async (label: string, run: () => Promise<FormDetail>) => {
    setBusy(true);
    try { accept(await run()); message.success(label); return true; }
    catch (e) { if (e instanceof ApiError && e.status === 409) message.info(e.message); else message.error(errorText(e)); return false; }
    finally { setBusy(false); }
  };
  const publish = async () => {
    if (!locked && !(await save())) { message.warning('Resolve the listed problems before publishing.'); return; }
    const note = await ask({ title: form.published_version ? `Publish v${form.published_version + 1}` : 'Publish form', label: 'Change note', okText: 'Publish', intro: <Typography.Paragraph type="secondary">A published version can’t be edited. Forms in progress keep their version.</Typography.Paragraph>, rows: 3 });
    if (note === null) return;
    await act('Published', () => cPost<FormDetail>(`/forms/${formId}/publish`, { changeNote: note || undefined }));
  };
  const importInto = () => {
    const input = document.createElement('input');
    input.type = 'file'; input.accept = '.json,application/json';
    input.onchange = async () => {
      const file = input.files?.[0]; if (!file) return;
      try {
        const parsed = JSON.parse(await file.text()) as { definition?: FormDefinition } & FormDefinition;
        const incoming = { ...(parsed.definition ?? parsed), key: def.key } as FormDefinition;
        const found = checkDefinition(incoming);
        if (found.length) { modal.error({ title: 'File cannot be imported', content: found.slice(0, 5).join(' ') }); return; }
        modal.confirm({ title: 'Replace draft with this file?', content: 'You can undo this.', okText: 'Replace', onOk: () => { mutate((draft) => { for (const k of Object.keys(draft)) delete (draft as unknown as Record<string, unknown>)[k]; Object.assign(draft, incoming); }); setSelection(null); } });
      } catch { modal.error({ title: 'Not a form file', content: 'Select a file saved with Export.' }); }
    };
    input.click();
  };

  const indicator = readOnly ? null
    : state === 'saved' ? <span className="clb-save clb-save-ok" role="status"><CheckCircleOutlined /> Saved {fromNow(form.updated_at)}</span>
      : state === 'blocked' ? <span className="clb-save clb-save-warn" role="status"><ExclamationCircleOutlined /> Not saved: {problems.length} problem{problems.length === 1 ? '' : 's'}</span>
        : state === 'error' ? <span className="clb-save clb-save-bad" role="alert"><ExclamationCircleOutlined /> Not saved. {saveError} <Button type="link" size="small" onClick={() => void save()}>Retry</Button></span>
          : <span className="clb-save" role="status"><CloudSyncOutlined spin={state === 'saving'} /> {state === 'saving' ? 'Saving…' : 'Unsaved changes'}</span>;

  // "saved" means the working copy equals the last saved version, so it also covers unsaved edits.
  const unpublished = !form.published_version || state !== 'saved' || new Date(form.updated_at) > new Date(form.published_at ?? 0);
  const canPublish = manage && !pending.length && fieldCount > 0 && !problems.length && form.status !== 'retired';
  const menu = [
    ...(manage ? [{ key: 'copy', label: 'Clone', onClick: () => setCopyOpen(true) }] : []),
    { key: 'export', label: 'Export', onClick: () => downloadJson(`${form.key}.json`, def) },
    ...(!readOnly ? [{ key: 'import', label: 'Import and replace…', onClick: importInto }] : []),
    ...(manage && form.license_confirm_needed && !form.license_confirmed_at ? [{ key: 'license', label: 'Confirm license', onClick: () => setLicenseOpen(true) }] : []),
    ...(manage && locked && form.wording_pending ? [{ key: 'wording', label: 'Load wording', onClick: () => setWordingOpen(true) }] : []),
    ...(manage && form.status === 'published' ? [{ type: 'divider' as const }, { key: 'retire', danger: true, label: 'Retire', onClick: () => modal.confirm({ title: 'Retire form?', content: 'Staff can no longer start this form. Completed forms are kept.', okText: 'Retire', okButtonProps: { danger: true }, onOk: () => act('Retired', () => cPost<FormDetail>(`/forms/${formId}/retire`, { retire: true })) }) }] : []),
    ...(manage && form.status === 'retired' ? [{ key: 'unretire', label: 'Reactivate', onClick: () => void act('Reactivated', () => cPost<FormDetail>(`/forms/${formId}/retire`, { retire: false })) }] : []),
  ];
  const ruleCount = (def.skips?.length ?? 0) + (def.stops?.length ?? 0) + (def.validations?.length ?? 0) + def.pages.reduce((n, p) => n + (p.showIf ? 1 : 0) + p.sections.reduce((m, s) => m + (s.showIf ? 1 : 0) + s.fields.filter((f) => f.showIf || f.requiredIf).length, 0), 0);

  return (
    <div className="ss-page clb-page-root">
      <PageHead
        back="/setup/forms" kind={CATEGORY_LABELS[form.category]?.replace(/s$/, '') ?? 'Form'} title={text(def.title) || form.name}
        tags={<><PickTag list="form_status" value={form.status} />{form.published_version ? <Tag variant="outlined">v{form.published_version} published</Tag> : null}{locked && <Tag icon={<LockOutlined />} variant="outlined">Standard form</Tag>}</>}
        sub={indicator}
        extra={(
          <>
            {!readOnly && <Tooltip title="Undo (Ctrl or ⌘ + Z)"><Button icon={<UndoOutlined />} aria-label="Undo" disabled={!past.length} onClick={undo} /></Tooltip>}
            {!readOnly && <Tooltip title="Redo (Ctrl or ⌘ + Shift + Z)"><Button icon={<RedoOutlined />} aria-label="Redo" disabled={!future.length} onClick={redo} /></Tooltip>}
            <Button icon={<EyeOutlined />} onClick={() => setTab('preview')}>Preview</Button>
            {manage && !(locked && form.published_version) && <Tooltip title={!canPublish ? (pending.length ? 'Load the wording first.' : !fieldCount ? 'Add a question first.' : problems.length ? 'Resolve the listed problems first.' : form.status === 'retired' ? 'Reactivate the form first.' : '') : ''}><Button type="primary" loading={busy} disabled={!canPublish || (!unpublished && form.status === 'published')} onClick={() => void publish()}>{form.published_version ? 'Publish changes' : 'Publish'}</Button></Tooltip>}
            <Dropdown trigger={['click']} menu={{ items: menu }}><Button aria-label="More actions">More <DownOutlined /></Button></Dropdown>
          </>
        )}
      />
      {locked && <Alert type="info" showIcon className="clb-gap-bottom" title="Standard form: wording, order, and scoring are locked." action={manage ? <Button type="primary" onClick={() => setCopyOpen(true)}>Clone form</Button> : undefined} />}
      {!manage && <Alert type="warning" showIcon className="clb-gap-bottom" title="Read-only" />}
      {pending.length > 0 && <Alert type="warning" showIcon className="clb-gap-bottom" title={`Wording not loaded for ${pending.length} question${pending.length === 1 ? '' : 's'}`} description={`Load the licensed wording before publishing. Questions: ${pending.join(', ')}`} action={manage ? <div className="cl-row">{form.license_confirm_needed && !form.license_confirmed_at && <Button onClick={() => setLicenseOpen(true)}>Confirm license</Button>}<Button onClick={() => setWordingOpen(true)}>Load wording</Button></div> : undefined} />}
      {form.license_confirm_needed && !form.license_confirmed_at && !pending.length && <Alert type="warning" showIcon className="clb-gap-bottom" title="License not confirmed" description="Staff can’t start this form until an administrator confirms the license." action={manage ? <Button onClick={() => setLicenseOpen(true)}>Confirm license</Button> : undefined} />}
      {problems.length > 0 && !readOnly && (
        <Alert type="error" showIcon className="clb-gap-bottom" title={`${problems.length} problem${problems.length === 1 ? '' : 's'} block saving and publishing`}
          description={<ul className="clb-list">{problems.slice(0, 8).map((p) => { const key = /"([a-z][a-z0-9_]*)"/.exec(p)?.[1]; const isField = key ? Boolean(findField(def, key)) : false; return <li key={p}>{isField ? <Button type="link" className="clb-link" onClick={() => { setTab('build'); setSelection({ kind: 'field', key: key! }); }}>{p}</Button> : p}</li>; })}{problems.length > 8 && <li>{problems.length - 8} more</li>}</ul>} />
      )}
      <Tabs
        activeKey={tab} onChange={setTab} className="clb-tabs" destroyOnHidden
        items={[
          { key: 'build', label: `Questions (${fieldCount})`, children: <BuildView def={def} mutate={mutate} selection={selection} setSelection={setSelection} disabled={readOnly} published={Boolean(form.published_version)} /> },
          { key: 'logic', label: `Logic${ruleCount ? ` (${ruleCount})` : ''}`, children: <LogicPanel def={def} mutate={mutate} disabled={readOnly} onSelect={(s) => { setTab('build'); setSelection(s); }} /> },
          { key: 'scoring', label: `Scoring and alerts${(def.scoring?.length ?? 0) + (def.alerts?.length ?? 0) ? ` (${(def.scoring?.length ?? 0) + (def.alerts?.length ?? 0)})` : ''}`, children: <ScoringPanel def={def} mutate={mutate} disabled={readOnly} /> },
          { key: 'preview', label: 'Preview', children: <PreviewPanel def={def} formId={formId} canUseServer={manage} /> },
          { key: 'settings', label: 'Settings', children: <SettingsPanel def={def} mutate={mutate} form={form} disabled={readOnly} canManage={manage} onRecordSaved={() => void client.fetchQuery<FormDetail>({ queryKey: ['clinical', 'form', formId, 'reload'], queryFn: () => import('../api').then((m) => m.cGet<FormDetail>(`/forms/${formId}`)), staleTime: 0 }).then(accept)} /> },
          { key: 'versions', label: `Versions (${detail.versions.length})`, children: <VersionsPanel detail={detail} def={def} saveNow={save} disabled={readOnly} onRestore={(definition) => mutate((draft) => { for (const k of Object.keys(draft)) delete (draft as unknown as Record<string, unknown>)[k]; Object.assign(draft, { ...definition, key: form.key }); })} /> },
        ]}
      />
      <NewFormModal open={copyOpen} copyFrom={form} onClose={() => setCopyOpen(false)} onCreated={(created) => { setCopyOpen(false); navigate(`/setup/forms/${created.form.id}`); }} />
      <LicenseModal form={licenseOpen ? form : null} onClose={() => setLicenseOpen(false)} onDone={(next) => { setLicenseOpen(false); accept(next); }} />
      <LoadWordingModal form={wordingOpen ? form : null} onClose={() => setWordingOpen(false)} onDone={(next) => { setWordingOpen(false); accept(next); if (next.form.draft) { saved.current = next.form.draft; defRef.current = next.form.draft; setDef(next.form.draft); } }} />
    </div>
  );
}

export function FormBuilderPage() {
  const { id } = useParams();
  const { can } = useMeta();
  const query = useClinical<FormDetail>(['form', id], id ? `/forms/${id}` : null);
  if (!can('setup.customize') && !can('form_definition.view')) return <Result status="403" title="Access denied" />;
  if (query.isLoading) return <div className="ss-page"><Skeleton active paragraph={{ rows: 12 }} /></div>;
  if (query.error || !query.data) return <div className="ss-page"><LoadError page error={query.error} onRetry={() => void query.refetch()} /></div>;
  if (!query.data.form.draft) return <div className="ss-page"><Result status="warning" title="Form has no content" /></div>;
  return <Builder key={query.data.form.id} initial={query.data} formId={query.data.form.id} />;
}
