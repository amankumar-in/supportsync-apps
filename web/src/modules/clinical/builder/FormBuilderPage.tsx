// The form builder: design, logic, scoring, preview and test, settings and versions for one form or note template.
// The working copy saves itself; people only ever fill in a published version.
import { historyItem } from '../../../platform/FieldValue';
import { useQueryClient } from '@tanstack/react-query';
import { App, Button, Dropdown, Skeleton, Tabs, Tooltip } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { ApiError } from '../../../lib/api';
import { fromNow } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { cGet, cPost, cPut, errorText, useClinical, type FormDetail } from '../api';
import { download } from '../../../lib/api';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../../lib/api';
import { Icon } from '../../../ui/Icon';
import { Head, MoreActions, Notice, Nothing, Page, Status } from '../../../ui/Page';
import { useSize } from '../../../ui/size';
import { DocumentPage, useDocumentPen } from '../../../ui/document/pen';
import { OpenToAll } from './OpenToAll';
import { PdfPanel } from './PdfPanel';
import { act as runAction, FormRulesPanel, LibraryDrawer, PublishModal } from './Extras';
import { ImportModal } from './Import';
import { checkDefinition, pendingWording, type FormDefinition } from '../forms-eval';
import { LoadError } from '../shared';
import { BuildView, type Selection } from './BuildView';
import { logicLines, downloadJson, findField, text } from './defs';
import type { Mutate } from './FieldProperties';
import { LicenseModal, LoadWordingModal, NewFormModal } from './FormDialogs';
import { PreviewPanel } from './PreviewPanel';
import { LogicPanel, ScoringPanel } from './RulesPanels';
import { TranslationsPanel } from './TranslationsPanel';
import { SettingsPanel, VersionsPanel } from './SettingsVersions';
import { AskAdmin } from '../../../platform/denied';
import '../../../styles/clinical.css';

type SaveState = 'saved' | 'waiting' | 'saving' | 'blocked' | 'error';
const sameDef = (a: FormDefinition | null, b: FormDefinition | null) => JSON.stringify(a) === JSON.stringify(b);

function Builder({ initial, formId }: { initial: FormDetail; formId: string }) {
  const { can, meta, option } = useMeta();
  const { message, modal } = App.useApp();
  const client = useQueryClient();
  const navigate = useNavigate();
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
  const [publishOpen, setPublishOpen] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const phone = useSize() === 'phone';
  const settings = useQuery({ queryKey: ['clinical', 'form-settings'], queryFn: () => api<{ requireApproval: boolean }>('/api/forms/settings') });
  const saved = useRef<FormDefinition>(structuredClone(initial.form.draft!) as FormDefinition);
  const version = useRef(initial.form.updated_at);
  const lastEdit = useRef(0);
  const defRef = useRef(def);
  useEffect(() => { defRef.current = def; }, [def]);
  const saving = useRef<Promise<boolean> | null>(null);

  const form = detail.form;
  const manage = can('forms.build');
  const mayPublish = can('forms.publish');
  const locked = Boolean(form.locked_content);
  const reload = useCallback(() => cGet<FormDetail>(`/forms/${formId}`).then((next) => { setDetail(next); version.current = next.form.updated_at; if (next.form.draft && sameDef(defRef.current, saved.current)) { saved.current = next.form.draft; defRef.current = next.form.draft; setDef(next.form.draft); } }), [formId]);
  // One window writes a form at a time; the others read along.
  const writer = useDocumentPen('form_definition', formId, manage && !locked, reload, form.updated_at);
  const readOnly = !manage || locked || writer.reading;
  const categoryLabel = option('form_category', form.category)?.label ?? form.category;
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
    while (saving.current) await saving.current;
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
          setState('error'); setSaveError(e.message);
          modal.confirm({
            title: 'Form changed by another person', content: 'Your last changes were not saved. Loading the saved copy discards them.', okText: 'Load saved copy', cancelText: 'Keep my copy',
            onOk: async () => { const fresh = await cGet<FormDetail>(`/forms/${formId}`); if (fresh.form.draft) { accept(fresh); saved.current = fresh.form.draft; defRef.current = fresh.form.draft; setDef(fresh.form.draft); setPast([]); setFuture([]); setState('saved'); } },
          });
        } else { setState('error'); setSaveError(errorText(e)); }
        return false;
      } finally { saving.current = null; }
    })();
    saving.current = run;
    return run;
  }, [accept, formId, modal]);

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
    if (!locked && !(await save())) { message.warning('Fix the listed problems before publishing.'); return; }
    setPublishOpen(true);
  };
  const doPublish = async (changeNote: string, effectiveOn: string | null) => {
    try {
      const next = await cPost<FormDetail>(`/forms/${formId}/publish`, { changeNote: changeNote || undefined, effectiveOn });
      accept(next);
      message.success((next.form as unknown as { publish_request?: unknown }).publish_request ? 'Sent for approval' : 'Published');
      return true;
    } catch (e) { message.error(errorText(e)); return false; }
  };
  const file = (path: string) => void download(path).catch((e: unknown) => void message.error(errorText(e)));
  const indicator = readOnly ? null
    : state === 'saved' ? <span role="status">Saved {fromNow(form.updated_at)}</span>
      : state === 'blocked' ? <span role="status">Not saved</span>
        : state === 'error' ? <span role="alert">Not saved</span>
          : <span role="status">{state === 'saving' ? 'Saving…' : 'Unsaved changes'}</span>;

  const unpublished = !form.published_version || state !== 'saved' || detail.changed;
  const asked = (form as unknown as { publish_request?: { by: string; byName: string; checksum: string } | null }).publish_request;
  const approving = Boolean(asked && asked.by !== meta.user.id);
  const canPublish = mayPublish && !pending.length && !(form.license_confirm_needed && !form.license_confirmed_at) && fieldCount > 0 && !problems.length && form.status !== 'retired' && !(asked && asked.by === meta.user.id && detail.requested && state === 'saved');
  const unlicensed = Boolean(form.license_confirm_needed && !form.license_confirmed_at);
  // A phone has one menu for everything, so undo and redo are named entries in it, not bare icons.
  const steps = phone && !readOnly ? [{ key: 'undo', label: 'Undo', disabled: !past.length, onClick: undo }, { key: 'redo', label: 'Redo', disabled: !future.length, onClick: redo }, { type: 'divider' as const }] : [];
  const menu = [
    ...steps,
    { key: 'preview', label: 'Preview', onClick: () => setTab('preview') },
    ...(!readOnly ? [{ key: 'library', label: 'Question library', onClick: () => setLibraryOpen(true) }] : []),
    ...(manage ? [{ key: 'copy', label: 'Clone', onClick: () => setCopyOpen(true) }, { key: 'template', label: 'Save as template', onClick: () => void runAction('save_form_block', { name: text(def.title), kind: 'form', content: def }).then(() => message.success('Saved as a template')).catch((e: unknown) => void message.error(errorText(e))) }] : []),
    ...(!readOnly ? [{ key: 'import', label: 'Import questions', onClick: () => setImportOpen(true) }] : []),
    historyItem('form_definition', form.id),
    { type: 'divider' as const },
    { key: 'export', label: 'Download as JSON', onClick: () => downloadJson(`${form.key}.json`, def) },
    { key: 'csv', label: 'Download questions (CSV)', onClick: () => file(`/api/forms/${formId}/questions-file?format=csv`) },
    { key: 'xlsx', label: 'Download questions (Excel)', onClick: () => file(`/api/forms/${formId}/questions-file?format=xlsx`) },
    ...(form.published_version ? [{ key: 'blank', label: 'Download blank PDF', onClick: () => file(`/api/forms/${formId}/blank-pdf`) }] : []),
    ...(mayPublish && unlicensed ? [{ key: 'license', label: 'Confirm license', onClick: () => setLicenseOpen(true) }] : []),
    ...(manage && locked && form.wording_pending ? [{ key: 'wording', label: 'Load wording', onClick: () => setWordingOpen(true) }] : []),
    ...(mayPublish && form.status === 'published' ? [{ type: 'divider' as const }, { key: 'retire', danger: true, label: 'Retire', onClick: () => modal.confirm({ title: 'Retire form?', content: 'Staff can no longer start this form. Completed forms are kept.', okText: 'Retire', okButtonProps: { danger: true }, onOk: () => act('Retired', () => cPost<FormDetail>(`/forms/${formId}/retire`, { retire: true })) }) }] : []),
    ...(mayPublish && form.status === 'retired' ? [{ key: 'unretire', label: 'Reactivate', onClick: () => void act('Reactivated', () => cPost<FormDetail>(`/forms/${formId}/retire`, { retire: false })) }] : []),
  ];
  const ruleCount = logicLines(def).length;

  const views = [
    { key: 'build', label: `Questions (${fieldCount})`, children: <BuildView def={def} mutate={mutate} selection={selection} setSelection={setSelection} disabled={readOnly} published={Boolean(form.published_version)} /> },
    { key: 'logic', label: `Logic${ruleCount ? ` (${ruleCount})` : ''}`, children: <div className="ss-box clb-sheet"><LogicPanel def={def} mutate={mutate} disabled={readOnly} onSelect={(s) => { setTab('build'); setSelection(s); }} /></div> },
    { key: 'scoring', label: `Scoring and alerts${(def.scoring?.length ?? 0) + (def.alerts?.length ?? 0) ? ` (${(def.scoring?.length ?? 0) + (def.alerts?.length ?? 0)})` : ''}`, children: <div className="ss-box clb-sheet"><ScoringPanel def={def} mutate={mutate} disabled={readOnly} /></div> },
    { key: 'preview', label: 'Preview', children: <div className="ss-box clb-sheet"><PreviewPanel def={def} formId={formId} canUseServer={manage} /></div> },
    { key: 'translations', label: `Translations${def.languages.length > 1 ? ` (${def.languages.length - 1})` : ''}`, children: <div className="ss-box clb-sheet"><TranslationsPanel detail={detail} def={def} mutate={mutate} disabled={readOnly} mayReview={mayPublish && !writer.reading} saveNow={save} onDone={accept} /></div> },
    { key: 'pdf', label: 'PDF', children: <div className="ss-box clb-sheet"><PdfPanel form={form} def={def} disabled={!manage || writer.reading} onSaved={accept} /></div> },
    { key: 'settings', label: 'Settings', children: <div className="ss-box clb-sheet"><SettingsPanel def={def} mutate={mutate} form={form} disabled={readOnly} canManage={manage && !writer.reading} onRecordSaved={() => void reload()} /><FormRulesPanel form={form} def={def} disabled={!manage} onSaved={accept} /><OpenToAll form={form} disabled={!mayPublish} /></div> },
    { key: 'versions', label: `Versions (${detail.versions.length})`, children: <div className="ss-box clb-sheet"><VersionsPanel detail={detail} def={def} saveNow={save} disabled={readOnly} onRestore={(definition) => mutate((draft) => { for (const k of Object.keys(draft)) delete (draft as unknown as Record<string, unknown>)[k]; Object.assign(draft, { ...definition, key: form.key }); })} /></div> },
  ];

  return (
    <DocumentPage pen={writer} me={meta.user.id} inside>
    <Page cards parts className="clb-page-root is-setup">
      <Head
        back={{ to: '/setup/forms', label: 'Forms' }} title={text(def.title) || form.name}
        status={<Status tone={form.status === 'published' ? 'good' : 'none'}>{form.status === 'published' ? `Version ${form.published_version}` : form.status === 'retired' ? 'Retired' : 'Draft'}</Status>}
        about={<><span>{categoryLabel}</span>{indicator}{locked && <span>Standard form</span>}</>}
        actions={(
          <>
            <MoreActions items={menu}>
              {!readOnly && !phone && <><Tooltip title="Undo (Ctrl or ⌘ + Z)"><Button icon={<Icon name="undo" />} aria-label="Undo" disabled={!past.length} onClick={undo} /></Tooltip>
                <Tooltip title="Redo (Ctrl or ⌘ + Shift + Z)"><Button icon={<Icon name="refresh" />} aria-label="Redo" disabled={!future.length} onClick={redo} /></Tooltip></>}
            </MoreActions>
            {mayPublish && !(locked && form.published_version) && !(!unpublished && form.status === 'published') && !(phone && !canPublish) && <Button type={writer.reading || !canPublish ? 'default' : 'primary'} loading={busy} disabled={writer.reading || !canPublish} onClick={() => void publish()}>{approving ? 'Approve and publish' : form.published_version ? 'Publish changes' : 'Publish'}</Button>}
          </>
        )}
      />
      <Notice of={[
        problems.length > 0 && !readOnly && { tone: 'bad', title: `${problems.length} problem${problems.length === 1 ? ' stops' : 's stop'} saving`, why: <ul className="clb-list">{problems.slice(0, 6).map((p) => { const key = /"([a-z][a-z0-9_]*)"/.exec(p)?.[1]; return <li key={p}>{key && findField(def, key) ? <button type="button" className="clb-map-name" onClick={() => { setTab('build'); setSelection({ kind: 'field', key }); }}>{p}</button> : p}</li>; })}</ul> },
        state === 'error' && { tone: 'bad', title: saveError, action: <Button onClick={() => void save()}>Retry</Button> },
        pending.length > 0 && { tone: 'warn', title: `Wording is not loaded for ${pending.length} question${pending.length === 1 ? '' : 's'}`, action: manage ? <Button onClick={() => (unlicensed ? setLicenseOpen(true) : setWordingOpen(true))}>{unlicensed ? 'Confirm license' : 'Load wording'}</Button> : undefined },
        !pending.length && unlicensed && { tone: 'warn', title: 'License not confirmed', why: 'Staff can’t start or publish this form until the wording is loaded.', action: mayPublish ? <Button data-saves onClick={() => setLicenseOpen(true)}>Confirm license</Button> : undefined },
        Boolean(asked) && { tone: 'info', title: `Pending approval. Submitted by ${asked!.byName}.` },
        locked && manage && { tone: 'info', title: 'The wording and scoring of this standard form can’t be changed', action: <Button onClick={() => setCopyOpen(true)}>Clone form</Button> },
      ]} />
      {/* A phone shows one part at a time, chosen by its name; a computer has them as tabs. */}
      {phone ? (
        <>
          <Dropdown trigger={['click']} menu={{ selectedKeys: [tab], onClick: ({ key }) => setTab(key), items: views.map((v) => ({ key: v.key, label: v.label })) }}><button type="button" className="pg-views clb-view"><b>{views.find((v) => v.key === tab)?.label}</b><Icon name="down" size={16} /></button></Dropdown>
          {views.find((v) => v.key === tab)?.children}
        </>
      ) : <Tabs activeKey={tab} onChange={setTab} destroyOnHidden items={views} />}
      <NewFormModal open={copyOpen} copyFrom={form} onClose={() => setCopyOpen(false)} onCreated={(created) => { setCopyOpen(false); navigate(`/setup/forms/${created.form.id}`); }} />
      <LicenseModal form={licenseOpen ? form : null} onClose={() => setLicenseOpen(false)} onDone={(next) => { setLicenseOpen(false); accept(next); }} />
      <PublishModal open={publishOpen} version={(form.published_version ?? 0) + 1} needsApproval={Boolean(settings.data?.requireApproval) && !approving} onClose={() => setPublishOpen(false)} onPublish={doPublish} />
      <LibraryDrawer open={libraryOpen} onClose={() => setLibraryOpen(false)} def={def} mutate={mutate} selected={{ field: selection?.kind === 'field' ? selection.key : undefined, section: selection?.kind === 'section' ? { page: selection.page, key: selection.key } : undefined }} />
      <ImportModal open={importOpen} onClose={() => setImportOpen(false)} formId={formId} def={def} mutate={mutate} onSaved={accept} />
      <LoadWordingModal form={wordingOpen ? form : null} onClose={() => setWordingOpen(false)} onDone={(next) => { setWordingOpen(false); accept(next); if (next.form.draft) { saved.current = next.form.draft; defRef.current = next.form.draft; setDef(next.form.draft); } }} />
    </Page>
    </DocumentPage>
  );
}

export function FormBuilderPage() {
  const { id } = useParams();
  const { can } = useMeta();
  const query = useClinical<FormDetail>(['form', id], id ? `/forms/${id}` : null);
  if (!can('form_definition.view')) return <Page><Nothing title="Access denied">Your role does not open forms. <AskAdmin /></Nothing></Page>;
  if (query.isLoading) return <Page><Skeleton active paragraph={{ rows: 12 }} /></Page>;
  if (query.error || !query.data) return <Page><LoadError page error={query.error} onRetry={() => void query.refetch()} /></Page>;
  if (!query.data.form.draft) return <Page><Nothing title="This form has no content" /></Page>;
  return <Builder key={query.data.form.id} initial={query.data} formId={query.data.form.id} />;
}
