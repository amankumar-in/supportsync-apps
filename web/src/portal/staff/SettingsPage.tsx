// Admin › Member website: what members see, the words above the message box, and how invitations work. Precedent: Epic MyChart
// administration and the portal settings of SimplePractice.
import { Notice, Section } from '../../ui/Page';
import { PartsFrame } from '../../platform/PartsFrame';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Checkbox, Form, Input, InputNumber, Select, Tag } from 'antd';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { ApiError } from '../../lib/api';
import { act } from '../../modules/cards/data';
import { DataTable } from '../../platform/DataTable';
import { LoadError } from '../../modules/clinical/shared';
import '../../styles/portal-staff.css';

interface Settings { note_delay_days?: number; note_delay_types?: Record<string, number | null>; note_delay_programs?: Record<string, number | null>; score_forms?: Array<{ form_id: string; explain_en: string; explain_es?: string }>; second_step?: boolean; remember_days?: number; todo_rules?: Record<string, { due_days?: number | null; roles?: string[] }>; hidden_by_program?: Record<string, string[]>; labels?: Record<string, { en?: string; es?: string }>; review_skip?: string[]; refill_to?: string | null; welcome_text?: string; welcome_text_es?: string; name_before_sign_in?: boolean; help_line?: string; show_conditions?: boolean; show_notes?: boolean; notes_off_types?: string[]; notes_off_programs?: string[]; notes_off_reason?: string; prepare_days?: number; hidden: string[]; refills: boolean; response_time_text: string; response_time_text_es: string; invite_hours: number; assisted_minutes: number; min_member_age: number; terms_version: string; two_people: boolean; grant_reminder_days: number; proof_policy: Record<string, string | undefined>; todo_templates_only: boolean; message_topics?: boolean; privacy_notice?: string; privacy_notice_es?: string }
interface Answer { queues: Array<{ value: string; label: string }>; scoreForms: Array<{ value: string; label: string }>; spanish: { waiting: boolean; written_by: string | null; mine: boolean; approved_by: string | null }; roles: Array<{ value: string; label: string }>; templates: Array<{ value: string; label: string }>; staff: Array<{ value: string; label: string }>; noteTypes: Array<{ value: string; label: string }>; programs: Array<{ value: string; label: string }>; settings: Settings; parts: Array<{ value: string; label: string; note?: string }>; counts: { members: number; helpers: number; waiting: number } }
/** What the member website calls a part while the agency has no name of its own for it (portal/strings.ts). */
const OUR_NAMES: Record<string, [string, string]> = { messages: ['Messages', 'Mensajes'], care_plan: ['Care plan', 'Mi plan'], health: ['Health', 'Salud'], coverage: ['Insurance', 'Seguro médico'], billing: ['Billing', 'Facturas'] };
/** The tab that holds a field with a mistake, so that a refused save opens it. */
const PLACE: Record<string, string> = { score_forms: 'notes', note_delay_days: 'notes', note_delay_types: 'notes', note_delay_programs: 'notes', notes_off_reason: 'notes', todo_rules: 'todo', prepare_days: 'todo', grant_reminder_days: 'helpers', proof_policy: 'helpers' };
export function MemberAppSettingsPage() {
  const { data, error, refetch } = useQuery({ queryKey: ['member-app-settings'], queryFn: () => act<Answer>('get_portal_settings', {}) }); const { message } = App.useApp(); const client = useQueryClient(); const [busy, setBusy] = useState(false); const [params, setParams] = useSearchParams(); const tab = params.get('tab') ?? 'see'; const setTab = (key: string) => setParams(key === 'see' ? {} : { tab: key }, { replace: true });
  const [form] = Form.useForm();
  if (error) return <LoadError page error={error} onRetry={() => void refetch()} />; if (!data) return <div className="ss-page" aria-busy="true" />;
  const save = async (v: Omit<Settings, 'hidden'> & { shown: string[] }) => {
    const { shown, ...rest } = v; setBusy(true);
    try { // A section that is off elsewhere has no box here, so what was chosen for it before stays.
      const kept = data.settings.hidden.filter((h) => data.parts.some((p) => p.note && p.value === h));
      await act('save_portal_settings', { ...rest, second_step: rest.second_step === true, remember_days: rest.remember_days ?? 0, todo_rules: rest.todo_rules ?? {}, hidden_by_program: rest.hidden_by_program ?? {}, labels: { ...data.settings.labels, ...rest.labels }, review_skip: rest.review_skip ?? ['preferred_name', 'pronouns'], refill_to: rest.refill_to ?? null, note_delay_days: rest.note_delay_days ?? 0, note_delay_programs: rest.note_delay_programs ?? {}, note_delay_types: rest.note_delay_types ?? {}, score_forms: rest.score_forms ?? [], help_line: rest.help_line ?? '', name_before_sign_in: rest.name_before_sign_in === true, welcome_text: rest.welcome_text ?? '', welcome_text_es: rest.welcome_text_es ?? '', response_time_text: rest.response_time_text ?? '', response_time_text_es: rest.response_time_text_es ?? '', privacy_notice: rest.privacy_notice ?? '', privacy_notice_es: rest.privacy_notice_es ?? '', refills: rest.refills === true, message_topics: rest.message_topics === true, two_people: rest.two_people === true, todo_templates_only: rest.todo_templates_only === true, proof_policy: Object.fromEntries(Object.entries(rest.proof_policy ?? {}).map(([k, v2]) => [k, v2?.trim() || undefined])), hidden: [...data.parts.filter((p) => !p.note).map((p) => p.value).filter((p) => !(shown ?? []).includes(p)), ...kept] }); void client.invalidateQueries({ queryKey: ['member-app-settings'] }); void message.success('Member website settings saved'); } catch (e) { void message.error(e instanceof ApiError ? e.message : 'Not saved.'); } finally { setBusy(false); }
  };
  const approve = async () => { setBusy(true); try { await act('approve_member_spanish', {}); void message.success('Spanish words approved'); await refetch(); } catch (e) { void message.error(e instanceof ApiError ? e.message : 'Could not approve.'); } finally { setBusy(false); } };
  const unsure = (label: string) => <>{label} <Tag color="gold">Not confirmed</Tag></>; const need = (label: string) => [{ required: true, message: `${label} is required.` }];
  const saves = <Button type="primary" loading={busy} onClick={() => form.submit()}>Save</Button>;
  return (
    <PartsFrame title="Member website" by="tab" bare actions={saves}
      views={[{ key: 'see', label: 'What members see' }, { key: 'notes', label: 'Notes and scores' }, { key: 'todo', label: 'To-dos and check-in' }, { key: 'words', label: 'Messages and notices' }, { key: 'sign', label: 'Sign-in and safety' }, { key: 'helpers', label: 'Family and helpers' }]}
      notice={<Notice of={data.spanish.waiting ? [{ tone: 'warn' as const, title: 'Spanish text pending approval', why: `Members who read Spanish see the standard text until a second person approves yours${data.spanish.written_by ? `, written by ${data.spanish.written_by}` : ''}.`, action: data.spanish.mine ? undefined : <Button data-saves loading={busy} onClick={() => void approve()}>Approve Spanish text</Button> }] : []} />}>
      {/* A div of its own: a form that stands on the page by itself is drawn as one card, and each part here has its own. */}
      <div><Form form={form} layout="vertical" className="pa-form" requiredMark={false} initialValues={{ ...data.settings, note_delay_days: data.settings.note_delay_days ?? 0, shown: data.parts.map((p) => p.value).filter((p) => !data.settings.hidden.includes(p)) }} onFinish={(v) => void save(v)} onFinishFailed={({ errorFields }) => { const at = errorFields[0]?.name[0]; if (at) setTab(PLACE[String(at)] ?? 'sign'); }}>
        {([
          { key: 'see', children: <>
          <Section title="Sections">
          <p className="l-quiet">Home, to-dos, appointments, documents, records requests, privacy choices, and grievances are always shown.</p>
          <Form.Item name="shown" noStyle><Checkbox.Group className="ss-full l-grid">
          <DataTable className="pa-table" opens={null} rowKey="value" size="middle" pagination={false} dataSource={data.parts.filter((x) => !x.note)} cards={['English name', 'Spanish name']} columns={[
            { title: 'Shown', render: (_, p) => <Checkbox value={p.value}>{p.label}</Checkbox> },
            { title: 'English name', render: (_, p) => <Form.Item name={['labels', p.value, 'en']} noStyle><Input maxLength={30} aria-label={`${p.label}, English name`} placeholder={OUR_NAMES[p.value]?.[0] ?? 'Standard name'} /></Form.Item> },
            { title: 'Spanish name', render: (_, p) => <Form.Item name={['labels', p.value, 'es']} noStyle><Input maxLength={30} lang="es" aria-label={`${p.label}, Spanish name`} placeholder={OUR_NAMES[p.value]?.[1] ?? 'Standard name'} /></Form.Item> },
          ]} />
          </Checkbox.Group></Form.Item>
          </Section>
          {data.programs.length > 0 && <Section title="Hidden sections by program">
          {data.programs.map((g) => <Form.Item key={g.value} name={['hidden_by_program', g.value]} label={g.label}><Select mode="multiple" placeholder="None" options={data.parts.map((p) => ({ value: p.value, label: p.label }))} /></Form.Item>)}
          </Section>}
          <Section title="Conditions and refills">
          <Form.Item name="show_conditions" valuePropName="checked"><Checkbox>Members can read their list of conditions</Checkbox></Form.Item>
          <Form.Item name="refills" valuePropName="checked"><Checkbox>Members can ask for a medication refill</Checkbox></Form.Item>
          <Form.Item name="refill_to" label="Refill requests go to" extra="Without a choice, the member’s care manager gets them."><Select allowClear showSearch optionFilterProp="label" options={[{ label: 'Staff', options: data.staff }, ...(data.queues.length ? [{ label: 'Task queues', options: data.queues }] : [])]} /></Form.Item>
          </Section>
          </> },
          { key: 'notes', children: <>
          <Section title="Notes">
          <Form.Item name="show_notes" valuePropName="checked"><Checkbox>Members can read signed notes</Checkbox></Form.Item>
          <Form.Item name="notes_off_types" label="Hidden note types" extra="A clinician can also hide one note from the note itself."><Select mode="multiple" placeholder="None hidden" showSearch optionFilterProp="label" options={data.noteTypes} /></Form.Item>
          <Form.Item name="notes_off_programs" label="Hidden notes by program"><Select mode="multiple" placeholder="None hidden" showSearch optionFilterProp="label" options={data.programs} /></Form.Item>
          <Form.Item name="note_delay_days" label="Delay after signing" extra="0 = immediately."><InputNumber min={0} max={30} precision={0} suffix="days" placeholder="0" /></Form.Item>
          <details className="ps-why"><summary>Delay by note type</summary>
            {data.noteTypes.map((x) => <Form.Item key={x.value} name={['note_delay_types', x.value]} label={`${x.label}: days`}><InputNumber min={0} max={30} precision={0} placeholder="Same" /></Form.Item>)}
          </details>
          <details className="ps-why"><summary>Delay by program</summary>
            {data.programs.map((x) => <Form.Item key={x.value} name={['note_delay_programs', x.value]} label={`${x.label}: days`}><InputNumber min={0} max={30} precision={0} placeholder="Same" /></Form.Item>)}
          </details>
          <Form.Item className="ss-gap-top" name="notes_off_reason" label="Reason for hiding or delaying notes" extra="Required if any notes are hidden or delayed."><Input maxLength={500} /></Form.Item>
          </Section>
          <Section title="Scores members see">
          <Form.List name="score_forms">
            {(fields, { add, remove }) => <>
              {fields.map((f) => (
                <div key={f.key} className="pa-pair">
                  <Form.Item name={[f.name, 'form_id']} label="Questionnaire" rules={[{ required: true, message: 'Questionnaire is required.' }]}><Select showSearch optionFilterProp="label" options={data.scoreForms} /></Form.Item>
                  <Form.Item name={[f.name, 'explain_en']} label="What it means, in English" rules={[{ required: true, message: 'Write what the score means.' }]}><Input.TextArea rows={2} maxLength={400} /></Form.Item>
                  <Form.Item name={[f.name, 'explain_es']} label="What it means, in Spanish"><Input.TextArea rows={2} maxLength={400} lang="es" /></Form.Item>
                  <Button onClick={() => remove(f.name)}>Remove</Button>
                </div>
              ))}
              <Button onClick={() => add({})}>Add a questionnaire</Button>
            </>}
          </Form.List>
          </Section>
          </> },
          { key: 'todo', children: <>
          <Section title="To-dos">
          <Form.Item name="todo_templates_only" valuePropName="checked"><Checkbox>Staff send to-dos from templates only</Checkbox></Form.Item>
          <p>Without a number of days, a to-do has no due date. <Link to="/messages/templates?tab=todo">Edit templates</Link></p>
          {data.templates.length > 0 && <DataTable className="pa-table" opens={null} rowKey="value" size="middle" pagination={false} dataSource={data.templates} cards={['Due in', 'Roles']} columns={[
            { title: 'Template', render: (_, x) => <strong>{x.label}</strong> },
            { title: 'Due in', render: (_, x) => <Form.Item name={['todo_rules', x.value, 'due_days']} noStyle><InputNumber min={1} max={365} suffix="days" aria-label={`${x.label}: due in days`} /></Form.Item> },
            { title: 'Roles', render: (_, x) => <Form.Item name={['todo_rules', x.value, 'roles']} noStyle><Select className="ss-full" mode="multiple" placeholder="Every role" optionFilterProp="label" options={data.roles} aria-label={`${x.label}: roles that may send it`} /></Form.Item> },
          ]} />}
          </Section>
          <Section title="Check-in and changes">
          <Form.Item name="prepare_days" label="Check-in before a visit" extra="This many days ahead, members can check their details, insurance, medications, and documents. Enter 0 to turn off."><InputNumber min={0} max={30} precision={0} suffix="days" /></Form.Item>
          <Form.Item name="review_skip" label="Member changes that need no review" extra="Phone, email, and anything not selected here are held until staff verify them."><Select mode="multiple" options={[{ value: 'preferred_name', label: 'Preferred name' }, { value: 'pronouns', label: 'Pronouns' }, { value: 'home_address', label: 'Home address' }, { value: 'mailing_address', label: 'Mailing address' }]} /></Form.Item>
          </Section>
          </> },
          { key: 'words', children: <>
          <Section title="Messages">
          <Form.Item name="message_topics" valuePropName="checked" extra="Topics are Care question, Appointment, Bill, and Documents. Assign them to teams in Texting and email, Team inboxes."><Checkbox>Members choose a topic for a new message</Checkbox></Form.Item>
          <div className="pa-two">
          <Form.Item name="response_time_text" label="Response time, English"><Input.TextArea rows={2} maxLength={300} placeholder="We answer within 2 business days. For an emergency, call 911." /></Form.Item>
          <Form.Item name="response_time_text_es" label="Response time, Spanish"><Input.TextArea rows={2} maxLength={300} /></Form.Item>
          </div>
          </Section>
          <Section title="Welcome and privacy notice">
          <div className="pa-two">
          <Form.Item name="welcome_text" label="Welcome, English" extra="Shown at the top of the member’s first page. Say nothing about a health condition or service."><Input.TextArea rows={2} maxLength={400} /></Form.Item>
          <Form.Item name="welcome_text_es" label="Welcome, Spanish" extra="Use a qualified translator. If blank, Spanish readers see no welcome."><Input.TextArea rows={2} maxLength={400} /></Form.Item>
          <Form.Item name="privacy_notice" label="Privacy notice, English" extra="Members can always read it from Documents and Settings."><Input.TextArea rows={4} maxLength={20000} /></Form.Item>
          <Form.Item name="privacy_notice_es" label="Privacy notice, Spanish"><Input.TextArea rows={4} maxLength={20000} /></Form.Item>
          </div>
          </Section>
          </> },
          { key: 'sign', children: <>
          <Section title="Before sign-in">
          <Form.Item name="name_before_sign_in" valuePropName="checked" extra="When off, pages before sign-in say only “Member website”."><Checkbox>Show our name and logo before sign-in</Checkbox></Form.Item>
          <Form.Item name="help_line" label="Help line before sign-in" extra={<>Without a number here, the number for help under <Link to="/setup/messaging?tab=rules">Texting and email</Link> is shown.</>}><Input maxLength={30} /></Form.Item>
          </Section>
          <Section title="Sign-in">
          <Form.Item name="second_step" valuePropName="checked"><Checkbox>Require a code by text after the password</Checkbox></Form.Item>
          <Form.Item name="remember_days" label="Remember device (days)" extra="0 asks for the code every time. Never offered during a safety hold. A member who signs in with face or fingerprint is not asked, and one who cannot get texts signs in with the password alone."><InputNumber min={0} max={90} placeholder="0" /></Form.Item>
          </Section>
          <Section title="Sign-up">
          <div className="pa-two">
          <Form.Item name="invite_tries" label="Failed attempts before an invitation locks" rules={need('Number of tries')}><InputNumber min={3} max={10} precision={0} /></Form.Item>
          <Form.Item name="invite_hours" label={unsure('Invitation link works for')} rules={need('Invitation link time')}><InputNumber min={1} max={336} precision={0} suffix="hours" /></Form.Item>
          <Form.Item name="assisted_minutes" label={unsure('In-person setup code works for')} rules={need('In-person setup code time')}><InputNumber min={5} max={120} precision={0} suffix="minutes" /></Form.Item>
          <Form.Item name="min_member_age" label={unsure('Minimum age for a member’s own account')} rules={need('Minimum age')}><InputNumber min={12} max={18} precision={0} suffix="years" /></Form.Item>
          <Form.Item name="terms_version" label="Terms version" rules={need('Terms version')}><Input maxLength={40} /></Form.Item>
          </div>
          </Section>
          </> },
          { key: 'helpers', children: <>
          <Section title="Approval and reminders">
          <Form.Item className="pa-tick" name="two_people" valuePropName="checked" extra="Without this, one person may both ask for and approve a helper’s access when nobody else who can approve is on duty. The audit log records it."><Checkbox>Always require a second person to approve a helper’s access</Checkbox></Form.Item>
          <Form.Item className="ss-gap-top" name="grant_reminder_days" label={unsure('Remind staff before access ends')} extra="Check this number against your agency’s policy." rules={need('Reminder time')}><InputNumber min={1} max={180} precision={0} suffix="days" /></Form.Item>
          <p className="l-quiet ss-gap-top"><>{data.counts.members} {data.counts.members === 1 ? 'member' : 'members'} and {data.counts.helpers} {data.counts.helpers === 1 ? 'helper' : 'helpers'} signed up, {data.counts.waiting} {data.counts.waiting === 1 ? 'invitation' : 'invitations'} waiting</></p>
          </Section>
          <Section title="Proof accepted">
          <div className="pa-two">
            {([['parent_guardian_of_minor', 'From a parent or guardian'], ['conservator', 'From a conservator'], ['court_order', 'For a court order'], ['member_choice', 'For a helper the member chooses']] as const).map(([key, label]) => <Form.Item key={key} name={['proof_policy', key]} label={label}><Input.TextArea autoSize={{ minRows: 2, maxRows: 4 }} maxLength={500} placeholder="Which papers you accept, and who checks them" /></Form.Item>)}
          </div>
          </Section>
          </> },
        ]).map((part) => <div key={part.key} hidden={part.key !== tab} className={part.key === tab ? 'pg-main' : undefined}>{part.children}</div>)}
      </Form></div>
    </PartsFrame>
  );
}
