// Starting a note: member, episode, type, template, date, place and authorization, filled from where it was started and from
// what the person chose last time. `session=1` opens the session of the contact at once, so that it can be recorded into the note.
// "quick" is the short path for a phone. Precedent: Epic's Haiku quick note.
import { AddAuthorization } from '../../members/AddAuthorization';
import { BookAppointment } from '../../calendar/MemberAppointments';
import { App, Button, Form, Input, InputNumber, Select, Skeleton } from 'antd';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { ApiError } from '../../../lib/api';
import { formatClock, formatDate, zoned } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { useRecord, useRecords } from '../../../lib/records';
import { DateInput, LookupInput, PicklistInput, TimeInput } from '../../../platform/FieldInput';
import { searchBox } from '../../../ui/Choose';
import { Head, MoreActions, Nothing, Notice, Page, Panel } from '../../../ui/Page';
import { useSize } from '../../../ui/size';
import { MemberFacts } from '../../members/Head';
import { cPost, errorText, useClinical, useClinicalSettings, useMemberEpisodes, useToday, type FormRow } from '../api';
import { memberWay } from '../../../lib/member-places';
import { useWayBack } from '../../../lib/way-back';
import { act } from '../../cards/data';
import { TraineeWords } from '../supervision/TraineeAccess';
import type { NoteRow } from './data';
import { AskAdmin } from '../../../platform/denied';
import '../../../styles/notes.css';
import '../../../styles/member-plan-notes.css';

/** A note type that says how the contact took place fills that in: a "Phone contact" was a phone call, a "Home visit" was in person at home. Anything else stays the writer's answer. */
export const METHOD_OF_TYPE: Record<string, { method: string; place?: string }> = { phone_contact: { method: 'phone' }, home_visit: { method: 'in_person', place: '12' } };
interface Last { type?: string; contact_method?: string; place_of_service?: string; templates?: Record<string, string> }
const lastOf = (key: string): Last => { try { return JSON.parse(localStorage.getItem(key) ?? '{}') as Last; } catch { return {}; } };

interface Values {
  member_id?: string; episode_id?: string | null; type?: string; service_date?: string; template_form_id?: string; contact_method?: string | null; place_of_service?: string | null; site_id?: string | null;
  authorization_id?: string | null; encounter_status?: string; narrative?: string; start_time?: string | null; end_time?: string | null; duration_minutes?: number | null;
}

export function NewNote() {
  const [params] = useSearchParams(); const navigate = useNavigate(); const { can, option, meta } = useMeta(); const { message } = App.useApp(); const today = useToday();
  const quick = params.get('quick'); const attempt = quick === 'attempt'; const session = !quick && params.get('session') === '1' && can('calendar_event.view'); const phone = useSize() === 'phone';
  const storeKey = `supportsync.note.last.${meta.user.id}`; const [last] = useState(() => lastOf(storeKey));
  // A task carries its member and case with it.
  const task = useRecord('task', params.get('task') ?? undefined);
  const [form] = Form.useForm<Values>();
  const memberId = Form.useWatch('member_id', form); const type = Form.useWatch('type', form); const episodeId = Form.useWatch('episode_id', form); const outcome = Form.useWatch('encounter_status', form);
  const member = useRecord('member', memberId);
  const episodes = useMemberEpisodes(memberId);
  const open = (episodes.data ?? []).filter((e) => !e.closed_on);
  const programId = String(episodes.data?.find((e) => e.id === episodeId)?.program_id ?? '');
  const wanted = params.get('template'); // chosen on the way here: shown at once, before there is a note type
  const templates = useClinical<{ forms: FormRow[]; default_template_id: string | null }>(['note-templates', type ?? '', programId], !quick && (type || wanted) ? `/note-templates?${new URLSearchParams({ ...(type ? { noteType: type } : {}), ...(programId ? { programId } : {}) })}` : null);
  const authorizations = useRecords('authorization', { filters: [{ field: 'episode_id', op: 'eq', value: episodeId }, { field: 'status', op: 'in', value: ['approved', 'partial'] }], pageSize: 20 }, Boolean(episodeId) && !quick && can('authorization.view'));
  const settings = useClinicalSettings(); const sites = useRecords('site', { sort: [{ field: 'name', dir: 'asc' }], pageSize: 100 }, !quick && can('site.view')).data?.records ?? [];
  // A note that is opened from a goal is about it, and starts in the DIRT format (offered with our own assessment).
  const goalId = params.get('goal'); const goal = useRecord('care_plan_goal', goalId ?? undefined); const about = goalId && goal.data?.member_id === memberId ? goal.data : null;
  const [busy, setBusy] = useState<'new' | 'copy' | null>(null); const [problem, setProblem] = useState<string | null>(null); const started = useRef(false);
  const [mustBook, setMustBook] = useState<string | null>(null);

  useEffect(() => { if (task.data) form.setFieldsValue({ member_id: (task.data.member_id as string) ?? form.getFieldValue('member_id'), episode_id: (task.data.episode_id as string) ?? undefined }); }, [task.data, form]);
  // A note about a call that this person logged today takes the method and time of that call: nobody types them twice. They stay two records.
  const calls = useRecords('outreach_attempt', { filters: [{ field: 'episode_id', op: 'eq', value: episodeId }], sort: [{ field: 'attempted_at', dir: 'desc' }], pageSize: 1 }, Boolean(episodeId) && !quick && can('outreach_attempt.view'));
  const call = calls.data?.records[0]; const callAt = call?.attempted_at && call.outcome === 'reached' && call.created_by === meta.user?.id && zoned(call.attempted_at).format('YYYY-MM-DD') === today ? zoned(call.attempted_at) : null; const callId = callAt ? String(call!.id) : null;
  useEffect(() => {
    if (!callAt || !call || params.get('method')) return; const untouched = (name: keyof Values) => !form.isFieldTouched(name);
    form.setFieldsValue({ ...(untouched('contact_method') && call.method ? { contact_method: String(call.method) } : {}), ...(untouched('start_time') ? { start_time: callAt.format('HH:mm') } : {}) });
  }, [callId]); // eslint-disable-line react-hooks/exhaustive-deps
  // The member's open episode is filled in when there is one.
  useEffect(() => {
    if (!episodes.data) return; const now = form.getFieldValue('episode_id') as string | undefined;
    if (!now || !episodes.data.some((e) => e.id === now)) form.setFieldsValue({ episode_id: open[0]?.id });
  }, [episodes.data]); // eslint-disable-line react-hooks/exhaustive-deps
  // The template: the one asked for, then the type's own, then the one used last for this type.
  useEffect(() => {
    if (!templates.data) return; const offered = (id: string | null | undefined) => (id && templates.data.forms.some((f) => f.id === id) ? id : undefined);
    form.setFieldsValue({ template_form_id: offered(wanted) ?? (goalId ? templates.data.forms.find((f) => f.key === 'note_dirt')?.id : undefined) ?? offered(templates.data.default_template_id) ?? offered(last.templates?.[type ?? '']) ?? '' });
  }, [templates.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const create = async (values: Values) => {
    setBusy('new'); setProblem(null); setMustBook(null);
    try {
      const { template_form_id, narrative, ...rest } = values;
      const body: Record<string, unknown> = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined && v !== null && v !== ''));
      if (template_form_id) body.template_form_id = template_form_id;
      if (about) body.goal_id = about.id;
      // The task this note does the work of is completed when the note is signed.
      if (task.data && (!task.data.member_id || task.data.member_id === body.member_id)) body.from_task_id = task.data.id;
      if (quick) Object.assign(body, { narrative: narrative?.trim() || null, ...(values.encounter_status !== 'completed' ? { billable: false, start_time: undefined, end_time: undefined, duration_minutes: undefined } : {}) });
      const result = await cPost<{ note: NoteRow; templateSkipped?: string | null }>('/notes', body);
      localStorage.setItem(storeKey, JSON.stringify({ ...last, type: values.type, contact_method: values.contact_method ?? last.contact_method, place_of_service: values.place_of_service ?? last.place_of_service, templates: { ...last.templates, ...(values.type && !quick ? { [values.type]: template_form_id ?? '' } : {}) } }));
      if (result.templateSkipped) void message.warning(result.templateSkipped);
      if (quick) void message.success('Draft saved');
      // The session is about a contact of today. When it cannot be opened, the note is there and says why.
      if (session && result.note.service_date.slice(0, 10) === today) { try { const visit = await act<{ visit_id: string }>('open_note_session', { note_id: result.note.id }); navigate(`/visits/${visit.visit_id}`, { replace: true }); return; } catch (e) { void message.error(errorText(e)); } }
      navigate(`/notes/${result.note.id}`, { replace: true });
    } catch (e) {
      const field = e instanceof ApiError ? e.fields[0]?.path : undefined;
      if (e instanceof ApiError && e.code === 'needs_appointment' && can('calendar_event.create')) setMustBook(values.member_id ?? null);
      if (field && field in values) form.setFields([{ name: field as keyof Values, errors: [errorText(e)] }]); else setProblem(errorText(e, 'Could not create the note.'));
    } finally { setBusy(null); }
  };
  const copyForward = async () => {
    setBusy('copy'); setProblem(null);
    try {
      const result = await cPost<{ note: NoteRow; from: { number: string } }>('/notes/copy-forward', { memberId, serviceDate: form.getFieldValue('service_date') });
      void message.info(`Copied from note ${result.from.number}`); navigate(`/notes/${result.note.id}`, { replace: true });
    } catch (e) { setProblem(errorText(e, 'Could not copy the earlier note.')); } finally { setBusy(null); }
  };

  const initial: Values = {
    member_id: params.get('member') ?? undefined, episode_id: params.get('episode') ?? undefined, type: params.get('type') ?? (attempt ? 'outreach' : quick ? last.type ?? 'phone_contact' : last.type), service_date: today,
    contact_method: attempt ? 'phone' : params.get('method') ?? last.contact_method, place_of_service: quick ? undefined : last.place_of_service, encounter_status: attempt ? 'attempted' : 'completed', template_form_id: '',
  };
  // Where the agency skips the start screen, a note whose member and type are known opens at once (CLIN-015).
  const skip = Boolean(settings.data && (settings.data.settings as unknown as { skipNoteStartScreen?: boolean }).skipNoteStartScreen && !quick && params.get('member') && params.get('type'));
  useEffect(() => {
    if (!skip || started.current || !episodes.data || !can('note.create')) return;
    started.current = true; void create({ ...initial, episode_id: params.get('episode') ?? open[0]?.id, template_form_id: undefined, contact_method: undefined, place_of_service: undefined });
  }, [skip, episodes.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const from = params.get('member'); const called = member.data ? [member.data.preferred_name || member.data.first_name, member.data.last_name].filter(Boolean).join(' ') : null; const back = useWayBack(from ? memberWay(from, called, 'notes') : { to: '/notes', label: 'Notes' });
  const title = attempt ? 'Log outreach attempt' : quick ? 'Quick note' : session ? 'Record a session' : 'New note';
  if (!can('note.create')) return <Page cards><Head title={title} back={back} /><Panel><Nothing title="Your role does not write notes"><AskAdmin /></Nothing></Panel></Page>;
  if (skip && !problem) return <Page cards><Head title={title} back={back} /><Panel><Skeleton active /></Panel></Page>;
  const episodeLabel = (e: NonNullable<typeof episodes.data>[number]) => `${e._labels?.program_id ?? 'Program'} · ${e._name ?? 'Episode'} · ${option('episode_stage', e.stage)?.label ?? ''}${e.closed_on ? ' (closed)' : ''}`;
  const offered = templates.data?.forms ?? [];
  const main = <Button type="primary" loading={busy === 'new'} disabled={busy === 'copy'} onClick={() => form.submit()}>{quick ? 'Save draft' : session ? 'Open the session' : 'Create note'}</Button>;
  return (
    <Page cards className="mpn-new">
      <Head title={title} back={back} about={from && called ? <span className="pg-who"><span>For {called}</span><MemberFacts id={from} /></span> : undefined} reach={phone ? main : undefined} actions={(
        <>
          {!quick && !session && <MoreActions items={[{ key: 'copy', label: 'Copy last note', disabled: !memberId || busy !== null, onClick: () => void copyForward() }]} />}
          {!phone && main}
        </>
      )} />
      <Form<Values> form={form} layout="vertical" className="plc-stack" initialValues={initial} onFinish={(v) => void create(v)} scrollToFirstError
        onValuesChange={(changed: Partial<Values>) => { const m = changed.type ? METHOD_OF_TYPE[changed.type] : undefined; if (m) form.setFieldsValue({ contact_method: m.method, ...(m.place && !quick ? { place_of_service: m.place } : {}) }); }}>
        <TraineeWords />
        <Notice of={[problem && { tone: 'bad', title: problem }]} />
        {mustBook && <BookAppointment memberId={mustBook} />}
        <Panel title="Who and what">
          <div className="nt-pair">
            <Form.Item name="member_id" label="Member" hidden={Boolean(from && member.data)} rules={[{ required: true, message: 'Member is required.' }]} extra={member.data?.date_of_birth ? `Born ${formatDate(member.data.date_of_birth)}` : undefined}>
              <LookupInput key={member.data?._name ?? ''} object="member" initialLabel={member.data?._name ?? undefined} onPick={() => form.setFieldsValue({ episode_id: undefined })} />
            </Form.Item>
            <Form.Item name="type" label="Note type" rules={[{ required: true, message: 'Note type is required.' }]}><PicklistInput picklist="note_type" /></Form.Item>
            {!quick && (type || wanted) && (
              <Form.Item name="template_form_id" label="Template" extra={templates.data && !offered.length ? (can('setup.customize') ? <a href="/notes/settings?tab=templates">No approved template. Approve templates</a> : 'No approved template') : undefined}>
                <Select showSearch={searchBox(offered.length + 1)} loading={templates.isLoading} options={[{ value: '', label: 'No template' }, ...offered.map((f) => ({ value: f.id, label: f.name }))]} />
              </Form.Item>
            )}
            {Boolean(memberId && episodes.data?.length) && (
              <Form.Item name="episode_id" label="Episode" hidden={open.length === 1 && episodes.data?.length === 1} rules={[{ required: open.length > 0, message: 'Episode is required.' }]}>
                <Select allowClear={!open.length} options={(episodes.data ?? []).map((e) => ({ value: e.id, label: episodeLabel(e) }))} />
              </Form.Item>
            )}
            {!quick && Boolean(episodeId) && can('authorization.view') && authorizations.data && (
              <Form.Item name="authorization_id" label="Authorization" extra={memberId && !authorizations.data.records.length ? <AddAuthorization memberId={memberId} /> : undefined}>
                <Select allowClear disabled={!authorizations.data.records.length} placeholder={authorizations.data.records.length ? 'Selected by date of service' : 'No approved authorization'} options={(authorizations.data?.records ?? []).map((a) => ({ value: a.id, label: [a._name, a.service_code].filter(Boolean).join(' · ') }))} />
              </Form.Item>
            )}
          </div>
          {about && <p className="nt-provider">Goal: <b>{String(about.goal)}</b></p>}
        </Panel>
        <Panel title="When and how">
          <div className="nt-pair">
            <Form.Item name="service_date" label="Date of service" rules={[{ required: true, message: 'Date of service is required.' }]}><DateInput /></Form.Item>
            {!quick && <Form.Item name="start_time" label="Start time" extra={callAt && !params.get('method') ? `From the contact you logged at ${formatClock(callAt.toISOString())}.` : undefined}><TimeInput /></Form.Item>}
            <Form.Item name="contact_method" label="Contact method" rules={[{ required: Boolean(quick), message: 'Contact method is required.' }]}><PicklistInput picklist="outreach_method" /></Form.Item>
            {!quick && <Form.Item name="place_of_service" label="Place of service"><PicklistInput picklist="place_of_service" /></Form.Item>}
            {!quick && sites.length > 0 && <Form.Item name="site_id" label="Site"><Select allowClear showSearch={searchBox(sites.length)} options={sites.map((x) => ({ value: x.id, label: String(x._name ?? '') }))} /></Form.Item>}
            {quick && <Form.Item name="encounter_status" label="Encounter status" rules={[{ required: true }]}><Select options={[{ value: 'completed', label: 'Completed' }, { value: 'attempted', label: 'Attempted' }, { value: 'no_show', label: 'No-show' }, { value: 'cancelled', label: 'Canceled' }]} /></Form.Item>}
            {quick && outcome === 'completed' && <><Form.Item name="start_time" label="Start time"><TimeInput /></Form.Item><Form.Item name="end_time" label="End time"><TimeInput /></Form.Item><Form.Item name="duration_minutes" label="Duration (minutes)"><InputNumber className="ss-full" min={0} max={1440} inputMode="numeric" /></Form.Item></>}
          </div>
        </Panel>
        {quick && <Panel title="What happened"><Form.Item name="narrative" label="Narrative"><Input.TextArea autoSize={{ minRows: 4, maxRows: 12 }} /></Form.Item></Panel>}
        <p className="nt-provider">Written by <b>{meta.user.name}</b>{meta.membership.credentials ? `, ${meta.membership.credentials}` : ''}</p>
      </Form>
    </Page>
  );
}
