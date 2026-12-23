// The note screen: a draft opens in the editor (autosave, history, signing); a signed note opens locked,
// with amendments beneath it and, for a supervisor, the co-signature review.
import { NoteChargeBanner } from '../../billing/RecordExtras';
import { useRecords } from '../../../lib/records';
import { BookOutlined, CheckCircleFilled, CheckOutlined, CloudSyncOutlined, DeleteOutlined, DownOutlined, EditOutlined, ExclamationCircleFilled, HistoryOutlined, LockOutlined, PrinterOutlined, RollbackOutlined, SafetyCertificateOutlined, TeamOutlined, SendOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, Dropdown, Input, InputNumber, Select, Skeleton, Switch, Tooltip, Typography, ConfigProvider } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { ApiError, api } from '../../../lib/api';
import { formatDate, formatDateTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { DateInput, PicklistInput, TimeInput } from '../../../platform/FieldInput';
import { DocumentPage, penReason, useDocumentPen, useKeptWords } from '../../../ui/document/pen';
import { cPatch, cPost, errorText, useClinical, useClinicalSettings, useMemberEpisodes, useRefreshClinical, useToday } from '../api';
import { ASSISTANT_MARK, useAssistantAnswers } from '../../assistant/filled';
import { PhraseArea, Phrases } from './phrases';
import { FormRenderer, focusFormField, useFormEvaluation } from '../FormRenderer';
import type { Answers } from '../forms-eval';
import { LoadError, MemberLink, PageHead, memberPath, usePickLabel } from '../shared';
import { HEADER_LABELS, agingText, minutesBetween, useNote, useNoteTemplates, type GoalLink, type NoteRow, type NoteView, type OverlapWarning, type SignatureCheck } from './data';
import { CorrectionMenu, StandingAlert } from './Corrections';
import { AmendModal, BillingSection, Field, GoalLinksEditor, ReferenceDrawer, SignDialog, VersionsDrawer, type SignProblem } from './EditorParts';
import { NewReferralDrawer } from '../referrals/NewReferral';
import { NewNote } from './NewNote';
import { NoteDocument, NoteTags } from './NoteParts';

type SaveState = 'idle' | 'dirty' | 'saving' | 'saved' | 'error' | 'conflict';
const focusId = (id: string) => { const el = document.getElementById(id); el?.scrollIntoView({ behavior: 'smooth', block: 'center' }); window.setTimeout(() => el?.focus({ preventScroll: true }), 250); };

function SaveIndicator({ state, savedAt, error, onRetry }: { state: SaveState; savedAt: string | null; error: string | null; onRetry: () => void }) {
  let body: ReactNode;
  if (state === 'saving') body = <><CloudSyncOutlined spin /> Saving…</>;
  else if (state === 'dirty') body = <><EditOutlined /> Unsaved changes</>;
  else if (state === 'error' || state === 'conflict') body = <><ExclamationCircleFilled /> Could not save{error ? `: ${error.replace(/\.$/, '')}` : ''}. <Button type="link" size="small" disabled={false} className="cln-link-button" onClick={onRetry}>{state === 'conflict' ? 'Load latest version' : 'Retry'}</Button></>;
  else if (savedAt) body = <><CheckCircleFilled /> Saved {formatDateTime(savedAt).split(' ').slice(-2).join(' ')}</>;
  else body = <><CheckCircleFilled /> No changes</>;
  return <Tooltip title={state === 'error' || state === 'conflict' ? undefined : 'Ctrl+S or ⌘S saves now'}><span className={`cln-save cln-save-${state}`} role="status" aria-live="polite">{body}</span></Tooltip>;
}

/** The place on the screen of each field that a link can ask for. */
const FIELD_IDS: Record<string, string> = { type: 'cln-type', service_date: 'cln-date', contact_method: 'cln-method', start_time: 'cln-start', end_time: 'cln-end', duration_minutes: 'cln-minutes', place_of_service: 'cln-place', episode_id: 'cln-episode', participants: 'cln-participants', service_code: 'cln-code', modifiers: 'cln-mod', units: 'cln-units', diagnosis_code: 'cln-dx', authorization_id: 'cln-auth' };

function NoteEditor({ view, reload, tab, writing, stopped }: { view: NoteView; reload: () => void; tab: string; writing: boolean; /** Why nothing can be written here now. */ stopped?: string }) {
  const off = ConfigProvider.useConfig().componentDisabled === true;
  const kept = useKeptWords();
  const { meta, can } = useMeta();
  const { message, modal } = App.useApp();
  const navigate = useNavigate();
  const refresh = useRefreshClinical();
  const today = useToday();
  const label = usePickLabel();
  const settings = useClinicalSettings();
  const id = view.note.id;
  const [server, setServer] = useState<NoteRow>(view.note);
  const [local, setLocal] = useState<Partial<NoteRow>>({});
  const [warnings, setWarnings] = useState<OverlapWarning[]>(view.warnings);
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedAt, setSavedAt] = useState<string | null>(view.note.autosaved_at);
  const [signOpen, setSignOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [referring, setReferring] = useState(false);
  const [referenceOpen, setReferenceOpen] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const serverRef = useRef(server);
  const pending = useRef<Partial<NoteRow>>({});
  const inFlight = useRef<Promise<boolean> | null>(null);
  const timer = useRef<number | undefined>(undefined);
  const episodes = useMemberEpisodes(server.member_id);
  const templates = useNoteTemplates();

  const note = useMemo<NoteRow>(() => ({ ...server, ...local }), [server, local]);
  const template = view.template && view.note.template_form_id === note.template_form_id ? view.template.definition : null;
  const content = useMemo<Answers>(() => note.content ?? {}, [note.content]);
  const evaluation = useFormEvaluation(template ?? undefined, content, { today });

  const save = useCallback(async (keepVersion = false, extra?: Partial<NoteRow>): Promise<boolean> => {
    window.clearTimeout(timer.current);
    if (inFlight.current) await inFlight.current;
    const sending = { ...pending.current, ...extra };
    if (!Object.keys(sending).length && !keepVersion) return true;
    pending.current = {};
    setSaveState('saving');
    const run = (async () => {
      try {
        const result = await cPatch<{ note: NoteRow; warnings: OverlapWarning[] }>(`/notes/${id}/draft`, { patch: sending, version: serverRef.current.updated_at, keepVersion, tab });
        serverRef.current = result.note;
        setServer(result.note); setWarnings(result.warnings); setSavedAt(result.note.autosaved_at ?? new Date().toISOString()); setSaveError(null);
        setLocal((current) => { const next = { ...current } as Record<string, unknown>; for (const key of Object.keys(sending)) if (!(key in pending.current)) delete next[key]; return next as Partial<NoteRow>; });
        setSaveState(Object.keys(pending.current).length ? 'dirty' : 'saved');
        return true;
      } catch (e) {
        pending.current = { ...sending, ...pending.current };
        setSaveError(errorText(e, 'Check your connection.'));
        setSaveState(e instanceof ApiError && e.status === 409 ? 'conflict' : 'error');
        return false;
      } finally { inFlight.current = null; }
    })();
    inFlight.current = run;
    return run;
  }, [id, tab]);

  const set = useCallback((patch: Partial<NoteRow>) => {
    setLocal((current) => ({ ...current, ...patch }));
    Object.assign(pending.current, patch);
    setSaveState('dirty');
    window.clearTimeout(timer.current);
    // Saved a moment after typing stops, so "not saved yet" is on screen only briefly.
    timer.current = window.setTimeout(() => void save(), 700);
  }, [save]);

  // Leaving with unsaved changes: the browser warns; moving inside the app saves on the way out.
  useEffect(() => {
    const warn = (e: BeforeUnloadEvent) => { if (Object.keys(pending.current).length || inFlight.current) { e.preventDefault(); e.returnValue = ''; } };
    window.addEventListener('beforeunload', warn);
    return () => { window.removeEventListener('beforeunload', warn); window.clearTimeout(timer.current); if (Object.keys(pending.current).length) void save(); };
  }, [save]);

  const cosign = useMemo(() => {
    const s = settings.data?.settings;
    if (s?.cosignRoles.includes(meta.role.key)) return { required: true, reason: 'Notes by your role need a supervisor’s co-signature.' };
    if (meta.membership.preferences?.requires_cosign === true) return { required: true, reason: 'Your notes need a supervisor’s co-signature.' };
    if (s?.cosignNoteTypes.includes(note.type)) return { required: true, reason: 'This note type needs a co-signature.' };
    return { required: false, reason: null };
  }, [settings.data, meta, note.type]);

  // A link may ask for one field (?field=duration_minutes), for example from a billing check.
  const wanted = FIELD_IDS[useSearchParams()[0].get('field') ?? ''];
  useEffect(() => { if (!wanted) return undefined; const t = window.setTimeout(() => focusId(wanted), 400); return () => window.clearTimeout(t); }, [wanted]);

  const problems = useMemo<SignProblem[]>(() => {
    const list: SignProblem[] = [];
    if (!note.type) list.push({ message: 'Note type is required.', go: () => focusId('cln-type') });
    if (!note.service_date) list.push({ message: 'Date of service is required.', go: () => focusId('cln-date') });
    if (!note.contact_method) list.push({ message: 'Contact method is required.', go: () => focusId('cln-method') });
    if (template) {
      for (const e of evaluation?.errors ?? []) list.push({ message: e.message, go: () => focusFormField('note', e.field) });
    }
    const hasText = [note.narrative, note.shared_section].some((v) => typeof v === 'string' && v.trim()) || Object.values(content).some((v) => v !== null && v !== '' && !(Array.isArray(v) && !v.length));
    if (!hasText && !(template && evaluation?.errors.length)) list.push({ message: 'Narrative is required.', go: () => (template ? undefined : focusId('cln-narrative')) });
    // An attempt that reached no one can be billed as outreach (the server decides from the agency's outreach note types).
    if (!['completed', 'attempted'].includes(note.encounter_status ?? 'completed') && note.billable === true) list.push({ message: 'Billing is not allowed when Encounter status is not Completed or Attempted.', go: () => focusId('cln-billable') });
    if (note.contact_method === 'in_person' && ['02', '10'].includes(String(note.place_of_service ?? ''))) list.push({ message: 'Contact method is In person, but Place of service is telehealth (02 or 10).', go: () => focusId('cln-place') });
    if (note.sensitive && !note.restriction_reason) list.push({ message: 'Restriction reason is required.', go: () => focusId('cln-restriction') });
    return list;
  }, [note, template, evaluation, content]);

  const openSign = useCallback(() => { setShowErrors(true); void save().then(() => setSignOpen(true)); }, [save]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || !writing) return;
      if (e.key.toLowerCase() === 's') { e.preventDefault(); void save(true).then((ok) => { if (ok) message.success({ content: 'Saved', key: 'cln-saved', duration: 1.5 }); }); }
      if (e.key === 'Enter' && !signOpen) { e.preventDefault(); openSign(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [save, openSign, signOpen, message, writing]);

  // Somebody took the pen. With nothing unsaved this window follows them; otherwise the words stay here until the person has copied them.
  const wrote = useRef(writing);
  useEffect(() => { const lost = wrote.current && !writing; wrote.current = writing; if (lost && saveState !== 'saving' && saveState !== 'conflict' && !Object.keys(pending.current).length) reload(); }, [writing]); // eslint-disable-line react-hooks/exhaustive-deps -- only at the moment the pen changes hands

  const afterServerChange = () => { pending.current = {}; refresh(); reload(); };
  const retry = () => { if (saveState === 'conflict') kept(Object.entries(pending.current).filter(([k, v]) => typeof v === 'string' && ['narrative', 'shared_section', 'plan', 'member_response'].includes(k)).map(([, v]) => String(v)).concat(Object.values((pending.current.content ?? {}) as Record<string, unknown>).filter((v): v is string => typeof v === 'string' && v.length > 20)).join('\n\n'), () => { pending.current = {}; setLocal({}); reload(); }); else void save(); };
  const changeTemplate = (templateId: string | null) => {
    const go = async () => { const ok = await save(false, { template_form_id: templateId, ...(templateId ? {} : { content: null }) } as Partial<NoteRow>); if (ok) reload(); else message.error('The template could not be changed.'); };
    if (Object.keys(content).length) modal.confirm({ title: 'Change template?', content: 'Sections missing from the new template are hidden.', okText: 'Change template', onOk: go });
    else void go();
  };
  const discard = () => modal.confirm({
    title: 'Delete draft?', content: 'The draft is removed from your list. It stays in the audit trail.', okText: 'Delete draft', okButtonProps: { danger: true },
    onOk: async () => {
      try { pending.current = {}; await api(`/api/o/note/${id}`, { method: 'DELETE' }); message.success('Draft deleted'); refresh(); navigate('/notes'); }
      catch (e) { message.error(errorText(e)); }
    },
  });
  const setTimes = (patch: { start_time?: string | null; end_time?: string | null }) => {
    const start = patch.start_time !== undefined ? patch.start_time : note.start_time;
    const end = patch.end_time !== undefined ? patch.end_time : note.end_time;
    const minutes = minutesBetween(start?.slice(0, 5), end?.slice(0, 5));
    set({ ...patch, ...(minutes !== null ? { duration_minutes: minutes } : {}) });
  };

  const copied = note.copied_fields?.fields ?? [];
  const copyMark = `Copied from note ${note.copied_fields?.from_number ?? ''}${note.copied_fields?.from_service_date ? ` (${formatDate(note.copied_fields.from_service_date)})` : ''}`;
  const written = useAssistantAnswers('note', note.status === 'draft' ? note.id : undefined, server.updated_at as string);
  const marks: Record<string, ReactNode> = { ...Object.fromEntries(copied.map((f) => [f, copyMark])), ...Object.fromEntries([...written].map((f) => [f, ASSISTANT_MARK])) };
  const contentMarks = { ...(copied.includes('content') ? Object.fromEntries(Object.keys(view.note.content ?? {}).map((k) => [k, copyMark])) : {}), ...Object.fromEntries([...written].map((k) => [k, ASSISTANT_MARK])) };
  // What “Write with AI” may read of this note, unsaved words included.
  const writer = { goals: () => links.map((l) => ({ goal_id: l.goal_id, progress_note: l.progress_note ?? null, status: l.status ?? null, progress_pct: l.progress_pct ?? null })), place: 'note' as const, recordId: id, memberId: note.member_id, around: () => Object.fromEntries([['Narrative', note.narrative], ['Member response', note.member_response], ['Plan', note.plan], ...Object.entries(content)].filter((x): x is [string, string] => typeof x[1] === 'string' && x[1].trim() !== '')) };
  const aging = agingText(view.aging);
  const timesWrong = note.start_time && note.end_time && minutesBetween(note.start_time.slice(0, 5), note.end_time.slice(0, 5)) === null;
  const expected = minutesBetween(note.start_time?.slice(0, 5), note.end_time?.slice(0, 5));
  const links = note.goal_links ?? [];
  const unsaved = saveState === 'error' || saveState === 'conflict';
  const signTip = unsaved ? 'Save the note first.' : !view.can.sign ? 'Only the author can sign this note.' : !can('notes.sign') && !cosign.required ? 'Your role needs a co-signature to sign notes.' : 'Ctrl+Enter or ⌘Enter';

  return (
    <div className="ss-page cln-editor">
      <PageHead
        kind={<>Note {note.number} · <MemberLink id={note.member_id} name={note._labels?.member_id} />{note.ai_origin?.approved_by && <> · Drafted with AI, reviewed by {note.ai_origin.approved_by}</>}</>}
        title={`${label('note_type', note.type) || 'Note'}, ${formatDate(note.service_date)}`}
        tags={<NoteTags note={note} />} back={memberPath(note.member_id)}
        sub={aging ? <span className={`cln-aging-${aging.tone}`}>{aging.text}</span> : undefined}
        extra={(
          <>
            <Button icon={<BookOutlined />} disabled={false} onClick={() => setReferenceOpen(true)}>Reference</Button>
            <Button icon={<HistoryOutlined />} disabled={false} onClick={() => void (writing ? save() : Promise.resolve()).then(() => setHistoryOpen(true))}>History</Button>
            <Dropdown
              trigger={['click']}
              menu={{ items: [
                ...(can('referral_out.create') && note.member_id ? [{ key: 'refer', icon: <SendOutlined />, label: 'Create referral', onClick: () => setReferring(true) }] : []),
                { key: 'print', icon: <PrinterOutlined />, label: <Link to={`/notes/${id}/print`}>Print draft</Link> },
                { key: 'record', icon: <LockOutlined />, label: <Link to={`/o/note/${id}`}>Audit trail</Link> },
                ...(can('note.delete') ? [{ type: 'divider' as const }, { key: 'delete', icon: <DeleteOutlined />, danger: true, label: 'Delete draft', onClick: discard }] : []),
              ] }}
            ><Button aria-label="More actions">More <DownOutlined /></Button></Dropdown>
            {view.can.close && <CorrectionMenu note={note} onDone={() => void reload()} />}
          </>
        )}
      />

      <div className="cl-stack">
        {note.returned_at && note.return_comment && (
          <Alert type="warning" showIcon title={`Returned ${formatDateTime(note.returned_at)}`} description={<div className="cl-pre">{note.return_comment}</div>} />
        )}
        <StandingAlert note={note} />
        {warnings.map((w) => (
          <Alert key={w.noteId} type="warning" showIcon title={w.message} action={<Link to={`/notes/${w.noteId}`} target="_blank"><Button size="small">Open {w.number}</Button></Link>} />
        ))}
        {note.late_entry && <Alert type="info" showIcon title="Late entry" description={`Date of service ${formatDate(note.service_date)} · Started ${formatDateTime(note.entered_at)} · Agency limit ${settings.data?.settings.noteLateEntryHours ?? 24} ${(settings.data?.settings.noteLateEntryHours ?? 24) === 1 ? 'hour' : 'hours'}. Enter a late-entry reason when you sign.`} />}
        {copied.length > 0 && <Alert type="info" showIcon title={`Copied from note ${note.copied_fields?.from_number ?? ''}`} description={`Copied fields: ${copied.map((f) => HEADER_LABELS[f] ?? f).join(', ')}`} />}
        {note.group_session_id && <Alert type="info" showIcon icon={<TeamOutlined />} title="Group session note" action={<Link to={`/notes/groups/${note.group_session_id}`}><Button size="small">Open group session</Button></Link>} />}

        <Card title="Encounter details" className="cl-card">
          <div className="cln-grid">
            <Field label="Note type" id="cln-type" required mark={marks.type}><PicklistInput id="cln-type" picklist="note_type" value={note.type} onChange={(v) => v && set({ type: v as string })} /></Field>
            <Field label="Date of service" id="cln-date" required><DateInput id="cln-date" value={note.service_date?.slice(0, 10)} onChange={(v) => v && set({ service_date: v })} /></Field>
            <Field label="Encounter status" id="cln-outcome"><PicklistInput id="cln-outcome" picklist="encounter_status" value={note.encounter_status ?? 'completed'} onChange={(v) => v && set({ encounter_status: v as string, ...(v !== 'completed' ? { billable: false } : {}) })} /></Field>
            <Field label="Start time" id="cln-start"><TimeInput id="cln-start" value={note.start_time?.slice(0, 5)} onChange={(v) => setTimes({ start_time: v })} /></Field>
            <Field label="End time" id="cln-end" hint={timesWrong ? <span className="cln-aging-bad">The end time is before the start time.</span> : undefined}><TimeInput id="cln-end" value={note.end_time?.slice(0, 5)} onChange={(v) => setTimes({ end_time: v })} /></Field>
            <Field label="Duration (minutes)" id="cln-minutes" hint={expected !== null && note.duration_minutes !== null && note.duration_minutes !== expected ? `Start and end times give ${expected} ${expected === 1 ? 'minute' : 'minutes'}.` : undefined}>
              <InputNumber id="cln-minutes" className="ss-full" min={0} max={1440} inputMode="numeric" value={note.duration_minutes} onChange={(v) => set({ duration_minutes: v })} />
            </Field>
            <Field label="Contact method" id="cln-method" required mark={marks.contact_method}><PicklistInput id="cln-method" picklist="outreach_method" value={note.contact_method ?? undefined} onChange={(v) => set({ contact_method: (v as string) ?? null })} /></Field>
            <Field label="Place of service" id="cln-place" mark={marks.place_of_service}><PicklistInput id="cln-place" picklist="place_of_service" value={note.place_of_service ?? undefined} onChange={(v) => set({ place_of_service: (v as string) ?? null })} /></Field>
            <Field label="Episode" id="cln-episode">
              <Select id="cln-episode" className="ss-full" allowClear loading={episodes.isLoading} value={note.episode_id ?? undefined} onChange={(v) => set({ episode_id: v ?? null })} options={(episodes.data ?? []).map((e) => ({ value: e.id, label: `${e._name ?? 'Episode'} · ${e._labels?.program_id ?? ''}${e.closed_on ? ' (closed)' : ''}` }))} placeholder="No episode" />
            </Field>
            <Field label="Member present" id="cln-member-present">
              <Switch id="cln-member-present" checked={note.member_present !== false} onChange={(v) => set({ member_present: v })} checkedChildren="Yes" unCheckedChildren="No" />
            </Field>
            <Field label="Participants" id="cln-participants" wide mark={marks.participants}>
              <Input id="cln-participants" maxLength={500} value={note.participants ?? ''} onChange={(e) => set({ participants: e.target.value || null })} />
            </Field>
            {(note.episode_id ? view.ecmEpisodes.includes(note.episode_id) : view.ecmEpisodes.length > 0) || (note.core_services ?? []).length > 0 ? <Field label="ECM core services" id="cln-core" wide mark={marks.core_services}>
              <PicklistInput id="cln-core" picklist="ecm_core_service" multiple value={note.core_services ?? []} onChange={(v) => set({ core_services: (v as string[]) ?? [] })} />
            </Field> : null}
          </div>
        </Card>

        <Card
          title="Note" className="cl-card"
          extra={(
            <Select
              aria-label="Template" className="cln-template-select" variant="borderless" popupMatchSelectWidth={false} value={note.template_form_id ?? ''} onChange={(v) => changeTemplate(v || null)}
              options={[{ value: '', label: 'No template' }, ...(templates.data?.forms ?? []).map((f) => ({ value: f.id, label: f.name }))]}
            />
          )}
        >
          <Phrases memberId={note.member_id}><div className="cl-stack">
            {note.shared_section && <div><div className="cln-field-label">Shared group section</div><div className="cln-shared cl-pre">{note.shared_section}</div></div>}
            {template
              ? <FormRenderer def={template} answers={content} onChange={(answers) => set({ content: answers })} evaluation={evaluation} today={today} showErrors={showErrors} idPrefix="note" staffNotes marks={contentMarks} ai={writer} attachTo={{ object: 'note', id: note.id }} />
              : note.template_form_id
                ? <Skeleton active paragraph={{ rows: 4 }} />
                : (
                  <Field label="Narrative" id="cln-narrative" required mark={marks.narrative} ai={{ ...writer, field: 'narrative', value: note.narrative ?? '', onChange: (v) => set({ narrative: v }) }}>
                    <PhraseArea id="cln-narrative" autoSize={{ minRows: 6, maxRows: 24 }} spellCheck value={note.narrative ?? ''} onChange={(v) => set({ narrative: v })} status={showErrors && !note.narrative?.trim() ? 'error' : undefined} />
                  </Field>
                )}
            {!template && !note.template_form_id && (
              <Field label="Member response" id="cln-response" mark={marks.member_response}><PhraseArea id="cln-response" autoSize={{ minRows: 2, maxRows: 12 }} spellCheck value={note.member_response ?? ''} onChange={(v) => set({ member_response: v })} /></Field>
            )}
            {!(template && template.pages.some((p) => p.sections.some((s) => s.fields.some((f) => f.key === 'plan')))) && (
              <Field label="Plan" id="cln-plan" mark={marks.plan} ai={{ ...writer, field: 'plan', value: note.plan ?? '', onChange: (v) => set({ plan: v }) }}><PhraseArea id="cln-plan" autoSize={{ minRows: 2, maxRows: 12 }} spellCheck value={note.plan ?? ''} onChange={(v) => set({ plan: v })} /></Field>
            )}
          </div></Phrases>
        </Card>

        <Card title="Care plan goals" className="cl-card">
          <GoalLinksEditor memberId={note.member_id} value={links} onChange={(next: GoalLink[]) => set({ goal_links: next })} />
        </Card>

        <Card title="Billing" className="cl-card">
          <BillingSection note={note} set={set} marks={marks} />
          <NoteChargeBanner note={note} />
          <NoteAppointment noteId={note.id} />
        </Card>

        {(can('phi.sensitive') || note.sensitive) && (
          <Card title="Privacy" className="cl-card">
            <div className="cl-stack-sm">
              <div className="cln-switch-row">
                <Switch id="cln-sensitive" disabled={!can('phi.sensitive')} checked={note.sensitive === true} onChange={(v) => set({ sensitive: v, ...(v ? {} : { restriction_reason: null }) })} />
                <label htmlFor="cln-sensitive">Restricted note</label>
              </div>
              {note.sensitive && <Field label="Restriction reason" id="cln-restriction" required><PicklistInput id="cln-restriction" disabled={!can('phi.sensitive')} picklist="note_restriction_reason" value={note.restriction_reason ?? undefined} onChange={(v) => set({ restriction_reason: (v as string) ?? null })} /></Field>}
            </div>
          </Card>
        )}
      </div>

      <div className="cln-bar cl-no-print">
        <SaveIndicator state={saveState} savedAt={savedAt} error={saveError} onRetry={retry} />
        <span className="cl-grow" />
        {problems.length > 0 && showErrors && <span className="cln-bar-problems">{problems.length} incomplete item{problems.length === 1 ? '' : 's'}</span>}
        <Tooltip title={stopped ?? signTip}><Button type="primary" size="large" icon={<SafetyCertificateOutlined />} disabled={off || !view.can.sign || unsaved || !writing} onClick={openSign}>Sign note</Button></Tooltip>
      </div>

      <SignDialog open={signOpen && writing} onClose={() => setSignOpen(false)} view={{ ...view, note }} template={template} problems={problems} cosign={cosign} flush={(extra) => save(false, extra)} onSigned={() => { setSignOpen(false); afterServerChange(); }} />
      {/* A need found while writing the note: the referral starts here and keeps a link to this note. */}
      {referring && note.member_id && <NewReferralDrawer open onClose={() => setReferring(false)} member={{ id: String(note.member_id), name: String(view.note._labels?.member_id ?? '') }} from={{ noteId: id, episodeId: note.episode_id ? String(note.episode_id) : null }} />}
      <VersionsDrawer noteId={id} open={historyOpen} onClose={() => setHistoryOpen(false)} canRestore={view.can.edit && writing} template={template} onRestored={afterServerChange} />
      <ReferenceDrawer open={referenceOpen} onClose={() => setReferenceOpen(false)} memberId={note.member_id} noteId={id} />
    </div>
  );
}

function ReviewCard({ note, onDone }: { note: NoteRow; onDone: () => void }) {
  const { meta } = useMeta();
  const { message } = App.useApp();
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState<'approve' | 'return' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const act = async (kind: 'approve' | 'return') => {
    if (kind === 'return' && comment.trim().length < 3) { setError('Comments are required to return a note.'); document.getElementById('cln-review-comment')?.focus(); return; }
    setBusy(kind); setError(null);
    try {
      if (kind === 'approve') await cPost(`/notes/${note.id}/cosign`, { comment: comment.trim() || null }); else await cPost(`/notes/${note.id}/return`, { comment: comment.trim() });
      message.success(kind === 'approve' ? 'Note co-signed' : 'Note returned');
      onDone();
    } catch (e) { setError(errorText(e)); } finally { setBusy(null); }
  };
  const [waiting] = useState(() => (note.signed_at ? Math.floor((Date.now() - new Date(note.signed_at).getTime()) / 86_400_000) : 0));
  return (
    <Card className="cl-card cln-review" title="Your review">
      <div className="cl-stack-sm">
        <Typography.Text>Signed by {note.signer_name} · {formatDateTime(note.signed_at)}{waiting >= 1 ? ` (${waiting} day${waiting === 1 ? '' : 's'} ago)` : ''}{note.cosign_reason ? ` · ${note.cosign_reason}` : ''}</Typography.Text>
        <Field label="Comment" id="cln-review-comment">
          <Input.TextArea id="cln-review-comment" autoSize={{ minRows: 3, maxRows: 10 }} maxLength={4000} value={comment} onChange={(e) => setComment(e.target.value)} onKeyDown={(e) => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') { e.preventDefault(); void act('approve'); } }} />
        </Field>
        {error && <Alert type="error" showIcon title={error} />}
        <div className="cl-row">
          <Button type="primary" icon={<CheckOutlined />} loading={busy === 'approve'} disabled={busy === 'return'} onClick={() => void act('approve')}>Co-sign</Button>
          <Button icon={<RollbackOutlined />} loading={busy === 'return'} disabled={busy === 'approve'} onClick={() => void act('return')}>Return to author</Button>
          <span className="cl-muted cl-small">Co-signing as {meta.user.name}{meta.membership.credentials ? `, ${meta.membership.credentials}` : ''}</span>
        </div>
      </div>
    </Card>
  );
}

function NoteLocked({ view, reload }: { view: NoteView; reload: () => void }) {
  const refresh = useRefreshClinical();
  const label = usePickLabel();
  const note = view.note;
  const [amendOpen, setAmendOpen] = useState(false);
  const signature = useClinical<SignatureCheck>(['note-signature', note.id, note.updated_at], note.content_hash ? `/notes/${note.id}/signature` : null);
  const done = () => { refresh(); reload(); };
  const draft = note.status === 'draft';
  return (
    <div className="ss-page cln-editor">
      <PageHead
        kind={<>Note {note.number} · <MemberLink id={note.member_id} name={note._labels?.member_id} />{note.ai_origin?.approved_by && <> · Drafted with AI, reviewed by {note.ai_origin.approved_by}</>}</>}
        title={`${label('note_type', note.type) || 'Note'}, ${formatDate(note.service_date)}`} tags={<NoteTags note={note} />} back={memberPath(note.member_id)}
        extra={(
          <>
            {view.can.amend && <Button icon={<EditOutlined />} onClick={() => setAmendOpen(true)}>Amend note</Button>}
            <Link to={`/notes/${note.id}/print`}><Button icon={<PrinterOutlined />}>Print</Button></Link>
            <Link to={`/o/note/${note.id}`}><Button>Audit trail</Button></Link>
            {(view.can.correct || view.can.close) && <CorrectionMenu note={note} onDone={done} />}
          </>
        )}
      />
      <div className="cl-stack">
        <StandingAlert note={note} />
        {draft && <Alert type="info" showIcon title="Read-only draft: your role can’t edit it" />}
        {note.status === 'pending_cosign' && !view.can.cosign && <Alert type="warning" showIcon title="Pending co-signature" description={`Signed by ${note.signer_name ?? 'the author'} · ${formatDateTime(note.signed_at)} · ${note.cosigner_name || note._labels?.cosigner_id ? `Sent to ${note.cosigner_name ?? note._labels?.cosigner_id}` : 'Shared co-signature queue'}. Excluded from billing and reports until co-signed.`} />}
        {view.can.cosign && <ReviewCard note={note} onDone={done} />}
        {signature.data?.signed && signature.data.intact === false && <Alert type="error" showIcon title="Note differs from the signed copy" description="Notify your privacy officer. The audit trail shows what changed." />}
        <Card className="cl-card cln-locked-card" title={!draft ? <span><LockOutlined /> {note.status === 'closed_unsigned' ? 'Unsigned note' : 'Signed note'}</span> : 'Note'} extra={signature.data?.signed && signature.data.intact ? <span className="cln-intact"><SafetyCertificateOutlined /> Unchanged since signing</span> : null}>
          <NoteDocument note={note} template={view.template?.definition} goals={view.goals} />
        </Card>
      </div>
      <AmendModal open={amendOpen} onClose={() => setAmendOpen(false)} note={note} onDone={done} />
    </div>
  );
}

function NoteScreen({ id }: { id: string }) {
  const query = useNote(id);
  // The editor keeps its own copy while typing. It starts again from the server's copy only when asked to
  // (after signing, restoring a version or changing the template), never because of a background refresh.
  const { meta } = useMeta(); const writes = query.data?.note.status === 'draft' && Boolean(query.data.can.edit); const pen = useDocumentPen('note', id, writes, query.refetch, query.data?.note.updated_at);
  if (query.isLoading) return <div className="ss-page"><Skeleton active paragraph={{ rows: 12 }} /></div>;
  if (query.error || !query.data) return <div className="ss-page"><LoadError page error={query.error} onRetry={() => void query.refetch()} /></div>;
  const view = query.data;
  if (writes) return <DocumentPage pen={pen} me={meta.user.id}><NoteEditor key={pen.copy} view={view} reload={pen.restart} tab={pen.pen.tab} writing={pen.pen.state !== 'other'} stopped={penReason(pen.pen, meta.user.id)} /></DocumentPage>;
  return <NoteLocked view={view} reload={pen.restart} />;
}

export function NoteEditorPage() {
  const { id } = useParams();
  if (!id || id === 'new') return <NewNote />;
  return <NoteScreen key={id} id={id} />;
}

/** The appointment this note was written for, when there is one. */
function NoteAppointment({ noteId }: { noteId: string }) {
  const { can } = useMeta();
  const found = useRecords('calendar_event', { filters: [{ field: 'note_id', op: 'eq', value: noteId }], pageSize: 1 }, can('calendar_event.view'));
  const event = found.data?.records[0];
  if (!event) return null;
  return <Typography.Text>Appointment: <Link to={`/o/calendar_event/${event.id}`}>{String(event.title || 'Appointment')} · {formatDateTime(String(event.start_at))}</Link></Typography.Text>;
}
