// One group session: details and the shared part written once, a roster with attendance and each person's own part,
// then one note per person who came. Nothing about other attendees goes into a member's note.
import { CheckCircleFilled, DeleteOutlined, FileDoneOutlined, LockOutlined, SafetyCertificateOutlined, SaveOutlined, UserAddOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, Input, InputNumber, Select, Skeleton, Switch, Tag, Typography } from 'antd';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api } from '../../../lib/api';
import { formatDate, formatDateTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { useRecord, useRecords } from '../../../lib/records';
import type { RecordRow } from '../../../lib/types';
import { DateInput, LookupInput, PicklistInput, TimeInput, UserInput } from '../../../platform/FieldInput';
import { cGet, cPost, errorText, useRefreshClinical, useToday, type FormDetail } from '../api';
import { FormRenderer } from '../FormRenderer';
import type { Answers, FormDefinition } from '../forms-eval';
import { Blank, Facts, LoadError, PageHead, PickTag, usePickLabel } from '../shared';
import { minutesBetween, useNoteTemplates, type Attendee, type GroupSessionRow, type NoteRow } from './data';
import { Field } from './EditorParts';
import { NoteTags } from './NoteParts';

type Values = Partial<GroupSessionRow>;
const CAME = ['attended', 'late', 'left_early'];
const EDITABLE: Array<keyof GroupSessionRow> = ['title', 'program_id', 'session_date', 'start_time', 'end_time', 'duration_minutes', 'facilitator_id', 'co_facilitators', 'contact_method', 'place_of_service', 'template_form_id', 'shared_narrative', 'shared_content', 'attendees', 'service_code', 'modifiers', 'billable'];

/** The template's "shared" section is filled in once for the group; the rest is each person's own. */
function splitTemplate(def: FormDefinition | null): { shared: FormDefinition | null; individual: FormDefinition | null } {
  if (!def) return { shared: null, individual: null };
  const part = (keep: (key: string) => boolean): FormDefinition | null => {
    const pages = def.pages.map((p) => ({ ...p, sections: p.sections.filter((s) => keep(s.key)) })).filter((p) => p.sections.length);
    return pages.length ? { ...def, pages, scoring: undefined, alerts: undefined, stops: undefined, skips: undefined, validations: undefined } : null;
  };
  const hasShared = def.pages.some((p) => p.sections.some((s) => s.key === 'shared'));
  return hasShared ? { shared: part((k) => k === 'shared'), individual: part((k) => k !== 'shared') } : { shared: null, individual: def };
}

function Session({ id }: { id: string | null }) {
  const { meta, can } = useMeta();
  const { message, modal } = App.useApp();
  const navigate = useNavigate();
  const refresh = useRefreshClinical();
  const today = useToday();
  const label = usePickLabel();
  const record = useRecord('group_session', id ?? undefined);
  const templates = useNoteTemplates();
  const [values, setValues] = useState<Values | null>(id ? null : { title: '', session_date: today, facilitator_id: meta.user.id, billable: true, attendees: [], shared_narrative: '', shared_content: {} });
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState<'save' | 'create' | 'sign' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [adding, setAdding] = useState(0);
  const [signResult, setSignResult] = useState<{ signed: number; problems: Array<{ id: string; number: string; message: string }> } | null>(null);
  const defaulted = useRef(false);
  const session = record.data as GroupSessionRow | undefined;
  useEffect(() => { if (session && !dirty) setValues(session); }, [session, dirty]);
  // A new session starts with the group note template when the agency has one.
  useEffect(() => {
    if (id || defaulted.current || !templates.data) return;
    defaulted.current = true;
    const group = templates.data.forms.find((f) => f.key === 'note_group') ?? templates.data.forms.find((f) => f.note_types?.includes('group_session'));
    if (group) setValues((v) => (v && !v.template_form_id ? { ...v, template_form_id: group.id } : v));
  }, [id, templates.data]);

  const templateId = values?.template_form_id ?? null;
  const [templateDef, setTemplateDef] = useState<{ id: string; def: FormDefinition } | null>(null);
  useEffect(() => {
    if (!templateId) return;
    let live = true;
    cGet<FormDetail>(`/forms/${templateId}`).then((d) => { if (live && d.form.draft) setTemplateDef({ id: templateId, def: d.form.draft }); }).catch(() => undefined);
    return () => { live = false; };
  }, [templateId]);
  const parts = useMemo(() => splitTemplate(templateId && templateDef?.id === templateId ? templateDef.def : null), [templateId, templateDef]);
  const notes = useRecords('note', { filters: [{ field: 'group_session_id', op: 'eq', value: id }], pageSize: 200 }, Boolean(id) && session?.status === 'notes_created');

  if (id && record.isLoading) return <div className="ss-page"><Skeleton active paragraph={{ rows: 10 }} /></div>;
  if (id && (record.error || !session)) return <div className="ss-page"><LoadError page error={record.error} onRetry={() => void record.refetch()} /></div>;
  if (!values) return <div className="ss-page"><Skeleton active /></div>;

  const locked = session?.status === 'notes_created';
  const mayEdit = !locked && (id ? can('group_session.edit') : can('group_session.create'));
  const attendees = values.attendees ?? [];
  const set = (patch: Values) => { setValues((v) => ({ ...v, ...patch })); setDirty(true); };
  const setAttendee = (memberId: string, patch: Partial<Attendee>) => set({ attendees: attendees.map((a) => (a.member_id === memberId ? { ...a, ...patch } : a)) });
  const setTimes = (patch: Values) => {
    const start = patch.start_time !== undefined ? patch.start_time : values.start_time;
    const end = patch.end_time !== undefined ? patch.end_time : values.end_time;
    const minutes = minutesBetween(start?.slice(0, 5), end?.slice(0, 5));
    set({ ...patch, ...(minutes !== null ? { duration_minutes: minutes } : {}) });
  };
  const addMember = async (memberId: string | null) => {
    if (!memberId) return;
    setAdding((n) => n + 1);
    if (attendees.some((a) => a.member_id === memberId)) { message.info('Member is already on the list'); return; }
    try {
      const [member, episodes] = await Promise.all([
        api<RecordRow>(`/api/o/member/${memberId}`),
        api<{ records: RecordRow[] }>('/api/o/episode/query', { json: { filters: [{ field: 'member_id', op: 'eq', value: memberId }], sort: [{ field: 'created_at', dir: 'desc' }], pageSize: 20 } }).catch(() => ({ records: [] as RecordRow[] })),
      ]);
      const episode = episodes.records.find((e) => !e.closed_on) ?? null;
      set({ attendees: [...attendees, { member_id: memberId, member_name: member._name ?? 'Member', episode_id: episode?.id ?? null, attendance: 'attended', individual_narrative: '', individual_content: {}, minutes: null }] });
    } catch (e) { message.error(errorText(e)); }
  };
  const save = async (): Promise<string | null> => {
    if (!values.title?.trim()) { setError('Group or topic is required.'); document.getElementById('clg-title')?.focus(); return null; }
    if (!values.session_date) { setError('Date is required.'); return null; }
    setBusy('save'); setError(null);
    try {
      const body = Object.fromEntries(EDITABLE.map((k) => [k, values[k] ?? null]));
      const saved = id ? await api<GroupSessionRow>(`/api/o/group_session/${id}`, { method: 'PATCH', json: body }) : await api<GroupSessionRow>('/api/o/group_session', { json: body });
      setDirty(false); refresh();
      if (!id) navigate(`/notes/groups/${saved.id}`, { replace: true }); else { setValues(saved); message.success('Session saved'); }
      return saved.id;
    } catch (e) { setError(errorText(e, 'Could not save the session.')); return null; } finally { setBusy(null); }
  };
  const came = attendees.filter((a) => CAME.includes(a.attendance));
  const noShows = attendees.filter((a) => a.attendance === 'no_show');
  const none = attendees.filter((a) => ['absent', 'excused'].includes(a.attendance));
  const createNotes = () => {
    if (!attendees.length) { setError('Add at least one attendee before creating notes.'); return; }
    modal.confirm({
      title: 'Create notes for this session?', okText: 'Create notes', width: 520,
      content: (
        <ul className="cln-plain-list">
          <li>{came.length} note{came.length === 1 ? '' : 's'} for attendees</li>
          {noShows.length > 0 && <li>{noShows.length} no-show note{noShows.length === 1 ? '' : 's'} (not billable)</li>}
          {none.length > 0 && <li>{none.length} absent or excused (no note)</li>}
          <li>The session is locked after notes are created.</li>
        </ul>
      ),
      onOk: async () => {
        const sessionId = dirty || !id ? await save() : id;
        if (!sessionId) return;
        setBusy('create');
        try {
          const result = await cPost<{ created: number; updated: number }>(`/group-sessions/${sessionId}/create-notes`);
          message.success(`${result.created} note${result.created === 1 ? '' : 's'} created as drafts`);
          refresh(); void record.refetch();
        } catch (e) { setError(errorText(e)); } finally { setBusy(null); }
      },
    });
  };
  const signAll = async () => {
    if (!id) return;
    setBusy('sign'); setError(null);
    try {
      const result = await cPost<{ signed: number; problems: Array<{ id: string; number: string; message: string }> }>(`/group-sessions/${id}/sign-notes`);
      setSignResult(result); refresh(); void notes.refetch();
      if (result.signed && !result.problems.length) message.success(`${result.signed} note${result.signed === 1 ? '' : 's'} signed`);
    } catch (e) { setError(errorText(e)); } finally { setBusy(null); }
  };
  const noteRows = (notes.data?.records ?? []) as NoteRow[];
  const noteFor = (a: Attendee) => noteRows.find((n) => n.id === a.note_id) ?? noteRows.find((n) => n.member_id === a.member_id);
  const myDrafts = noteRows.filter((n) => n.status === 'draft' && n.author_id === meta.user.id);
  const sharedContent = (values.shared_content ?? {}) as Answers;

  return (
    <div className="ss-page cln-editor">
      <PageHead
        kind={session ? `Group session ${session.number}` : 'Group session'} title={values.title?.trim() || 'New group session'} back="/notes"
        tags={session ? <PickTag list="group_session_status" value={session.status} /> : undefined}
        sub={locked ? `Notes created ${formatDateTime(session?.notes_created_at)}` : undefined}
      />
      <div className="cl-stack">
        {error && <Alert type="error" showIcon closable title={error} onClose={() => setError(null)} />}
        {locked && <Alert type="info" showIcon icon={<LockOutlined />} title="Session locked: notes created" />}

        {locked ? (
          <Card className="cl-card" title="Session">
            <Facts
              columns={4}
              items={[
                { label: 'Date', value: formatDate(values.session_date) }, { label: 'Time', value: [values.start_time?.slice(0, 5), values.end_time?.slice(0, 5)].filter(Boolean).join(' to ') }, { label: 'Duration (minutes)', value: values.duration_minutes },
                { label: 'Facilitator', value: session?._labels?.facilitator_id }, { label: 'Co-facilitators', value: values.co_facilitators }, { label: 'Contact method', value: label('outreach_method', values.contact_method) },
                { label: 'Place of service', value: label('place_of_service', values.place_of_service) }, { label: 'Billing', value: values.billable ? [values.service_code, values.modifiers].filter(Boolean).join(' ') || 'Billable' : 'Not billable' },
              ]}
            />
            {values.shared_narrative && <div className="cln-shared cl-pre ss-gap-top">{values.shared_narrative}</div>}
            {parts.shared && <div className="ss-gap-top"><FormRenderer def={parts.shared} answers={sharedContent} readOnly idPrefix="gs" /></div>}
          </Card>
        ) : (
          <>
            <Card className="cl-card" title="Session details">
              <div className="cln-grid">
                <Field label="Group or topic" id="clg-title" required wide><Input id="clg-title" disabled={!mayEdit} maxLength={200} value={values.title ?? ''} onChange={(e) => set({ title: e.target.value })}  /></Field>
                <Field label="Date" id="clg-date" required><DateInput id="clg-date" disabled={!mayEdit} value={values.session_date?.slice(0, 10)} onChange={(v) => v && set({ session_date: v })} /></Field>
                <Field label="Start time" id="clg-start"><TimeInput id="clg-start" disabled={!mayEdit} value={values.start_time?.slice(0, 5)} onChange={(v) => setTimes({ start_time: v })} /></Field>
                <Field label="End time" id="clg-end"><TimeInput id="clg-end" disabled={!mayEdit} value={values.end_time?.slice(0, 5)} onChange={(v) => setTimes({ end_time: v })} /></Field>
                <Field label="Duration (minutes)" id="clg-minutes"><InputNumber id="clg-minutes" className="ss-full" disabled={!mayEdit} min={0} max={1440} value={values.duration_minutes ?? null} onChange={(v) => set({ duration_minutes: v })} /></Field>
                <Field label="Facilitator" id="clg-fac"><UserInput id="clg-fac" disabled={!mayEdit} value={values.facilitator_id ?? undefined} onChange={(v) => set({ facilitator_id: (v as string) ?? null })} /></Field>
                <Field label="Co-facilitators" id="clg-cofac"><Input id="clg-cofac" disabled={!mayEdit} value={values.co_facilitators ?? ''} onChange={(e) => set({ co_facilitators: e.target.value || null })} /></Field>
                <Field label="Contact method" id="clg-method"><PicklistInput id="clg-method" disabled={!mayEdit} picklist="outreach_method" value={values.contact_method ?? undefined} onChange={(v) => set({ contact_method: (v as string) ?? null })} /></Field>
                <Field label="Place of service" id="clg-place"><PicklistInput id="clg-place" disabled={!mayEdit} picklist="place_of_service" value={values.place_of_service ?? undefined} onChange={(v) => set({ place_of_service: (v as string) ?? null })} /></Field>
                <Field label="Program" id="clg-program"><LookupInput id="clg-program" disabled={!mayEdit} object="program" initialLabel={session?._labels?.program_id} value={values.program_id ?? undefined} onChange={(v) => set({ program_id: v ?? null })} /></Field>
              </div>
              <div className="cln-grid ss-gap-top">
                <div className="cln-switch-row cln-field-wide"><Switch id="clg-billable" disabled={!mayEdit} checked={values.billable !== false} onChange={(v) => set({ billable: v })} /><label htmlFor="clg-billable">Billable</label></div>
                {values.billable !== false && <>
                  <Field label="Procedure code" id="clg-code"><Input id="clg-code" disabled={!mayEdit} maxLength={10} value={values.service_code ?? ''} onChange={(e) => set({ service_code: e.target.value.toUpperCase() || null })} /></Field>
                  <Field label="Modifiers" id="clg-mod"><Input id="clg-mod" disabled={!mayEdit} maxLength={20} value={values.modifiers ?? ''} onChange={(e) => set({ modifiers: e.target.value.toUpperCase() || null })} /></Field>
                </>}
              </div>
            </Card>

            <Card
              className="cl-card" title="Shared group section"
              extra={<Select aria-label="Note template" className="cln-template-select" variant="borderless" popupMatchSelectWidth={false} disabled={!mayEdit} value={values.template_form_id ?? ''} onChange={(v) => set({ template_form_id: v || null, shared_content: {} })} options={[{ value: '', label: 'No template' }, ...(templates.data?.forms ?? []).map((f) => ({ value: f.id, label: f.name }))]} />}
            >
              <div className="cl-stack">
                {parts.shared
                  ? <FormRenderer def={parts.shared} answers={sharedContent} onChange={mayEdit ? (answers) => set({ shared_content: answers }) : undefined} today={today} idPrefix="gs" />
                  : <Field label="Shared narrative" id="clg-shared" hint="Copied to every attendee’s note. Don’t name members."><Input.TextArea id="clg-shared" disabled={!mayEdit} autoSize={{ minRows: 4, maxRows: 16 }} spellCheck value={values.shared_narrative ?? ''} onChange={(e) => set({ shared_narrative: e.target.value })} /></Field>}
                {parts.shared && <Typography.Text type="secondary" className="cl-small">Copied to every attendee’s note. Don’t name members.</Typography.Text>}
              </div>
            </Card>
          </>
        )}

        <Card className="cl-card" title={`Attendees (${attendees.length})`} extra={attendees.length ? <span className="cl-muted">{came.length} attended · {noShows.length} no-show · {none.length} absent or excused</span> : null}>
          <div className="cl-stack">
            {mayEdit && (
              <div className="cln-add-member">
                <UserAddOutlined aria-hidden />
                <div className="cl-grow"><LookupInput key={adding} object="member" placeholder="Add attendee" onChange={(v) => void addMember(v)} /></div>
              </div>
            )}
            {!attendees.length && <Blank>No attendees</Blank>}
            {attendees.map((a) => {
              const present = CAME.includes(a.attendance);
              const note = locked ? noteFor(a) : undefined;
              const htmlId = `clg-a-${a.member_id}`;
              return (
                <section key={a.member_id} className="cln-attendee" aria-label={a.member_name ?? 'Member'}>
                  <div className="cln-attendee-head">
                    <Link to={`/o/member/${a.member_id}`} className="ss-row-link">{a.member_name ?? 'Member'}</Link>
                    {locked ? <PickTag list="group_attendance_status" value={a.attendance} /> : (
                      <div className="cln-attendance"><PicklistInput id={`${htmlId}-att`} disabled={!mayEdit} picklist="group_attendance_status" value={a.attendance} onChange={(v) => v && setAttendee(a.member_id, { attendance: v as string })} /></div>
                    )}
                    <span className="cl-grow" />
                    {note && <><NoteTags note={note} compact /><Link to={`/notes/${note.id}`}><Button size="small" type={note.status === 'draft' ? 'primary' : 'default'}>{note.status === 'draft' ? 'Sign note' : 'Open note'} {note.number}</Button></Link></>}
                    {locked && !note && !notes.isLoading && <Tag variant="outlined">No note ({label('group_attendance_status', a.attendance).toLowerCase()})</Tag>}
                    {mayEdit && <Button type="text" danger icon={<DeleteOutlined />} aria-label={`Remove ${a.member_name ?? 'member'}`} onClick={() => set({ attendees: attendees.filter((x) => x.member_id !== a.member_id) })} />}
                  </div>
                  {!locked && present && (
                    <div className="cln-attendee-body">
                      {parts.individual
                        ? <FormRenderer def={parts.individual} answers={(a.individual_content ?? {}) as Answers} onChange={mayEdit ? (answers) => setAttendee(a.member_id, { individual_content: answers }) : undefined} today={today} idPrefix={htmlId} />
                        : <Field label="Participation and response" id={`${htmlId}-text`}><Input.TextArea id={`${htmlId}-text`} disabled={!mayEdit} autoSize={{ minRows: 2, maxRows: 10 }} spellCheck value={a.individual_narrative ?? ''} onChange={(e) => setAttendee(a.member_id, { individual_narrative: e.target.value })} /></Field>}
                      <Field label="Duration override (minutes)" id={`${htmlId}-min`}><InputNumber id={`${htmlId}-min`} className="cln-minutes" disabled={!mayEdit} min={0} max={1440} value={a.minutes ?? null} onChange={(v) => setAttendee(a.member_id, { minutes: v })} /></Field>
                    </div>
                  )}
                  {!locked && a.attendance === 'no_show' && <div className="cl-muted cl-small">No-show note (not billable)</div>}
                  {!locked && ['absent', 'excused'].includes(a.attendance) && <div className="cl-muted cl-small">No note</div>}
                </section>
              );
            })}
          </div>
        </Card>

        {signResult && (
          <Alert
            type={signResult.problems.length ? 'warning' : 'success'} showIcon closable onClose={() => setSignResult(null)}
            title={`${signResult.signed} note${signResult.signed === 1 ? '' : 's'} signed${signResult.problems.length ? `, ${signResult.problems.length} not signed` : ''}`}
            description={signResult.problems.length ? <ul className="cln-plain-list">{signResult.problems.map((p) => <li key={p.id}><Link to={`/notes/${p.id}`}>{p.number}</Link>: {p.message}</li>)}</ul> : undefined}
          />
        )}
      </div>

      <div className="cln-bar cl-no-print">
        {locked
          ? <span className="cln-save cln-save-saved"><CheckCircleFilled /> {noteRows.filter((n) => n.status !== 'draft').length} of {noteRows.length} {noteRows.length === 1 ? 'note' : 'notes'} signed</span>
          : <span className={`cln-save cln-save-${dirty ? 'dirty' : 'saved'}`} role="status">{dirty ? 'Unsaved changes' : id ? 'Saved' : 'Not saved'}</span>}
        <span className="cl-grow" />
        {!locked && mayEdit && <Button icon={<SaveOutlined />} loading={busy === 'save'} disabled={!dirty && Boolean(id)} onClick={() => void save()}>Save</Button>}
        {!locked && can('note.create') && <Button type="primary" size="large" icon={<FileDoneOutlined />} loading={busy === 'create'} onClick={createNotes}>Create notes</Button>}
        {locked && myDrafts.length > 0 && <Button type="primary" size="large" icon={<SafetyCertificateOutlined />} loading={busy === 'sign'} onClick={() => modal.confirm({ title: `Sign ${myDrafts.length} draft note${myDrafts.length === 1 ? '' : 's'}?`, content: 'Notes with missing required fields stay as drafts.', okText: 'Sign notes', onOk: signAll })}>Sign my notes</Button>}
      </div>
    </div>
  );
}

export function GroupSessionPage() {
  const { id } = useParams();
  const isNew = !id || id === 'new';
  return <Session key={id ?? 'new'} id={isNew ? null : id!} />;
}
