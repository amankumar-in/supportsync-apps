// Admin › Member website: what members see, the words above the message box, and how invitations work. Precedent: Epic MyChart
// administration and the portal settings of SimplePractice.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Card, Checkbox, Form, Input, InputNumber, Select, Tag, Typography } from 'antd';
import { useState } from 'react';
import { ApiError } from '../../lib/api';
import { act } from '../../modules/cards/data';
import { LoadError } from '../../modules/clinical/shared';
import '../../styles/portal-staff.css';

interface Settings { refill_to?: string | null; welcome_text?: string; welcome_text_es?: string; name_before_sign_in?: boolean; help_line?: string; show_conditions?: boolean; show_notes?: boolean; notes_off_types?: string[]; notes_off_programs?: string[]; notes_off_reason?: string; prepare_days?: number; hidden: string[]; refills: boolean; response_time_text: string; response_time_text_es: string; quick_exit_url: string; invite_hours: number; assisted_minutes: number; min_member_age: number; terms_version: string; two_people: boolean; grant_reminder_days: number; proof_policy: Record<string, string | undefined>; todo_templates_only: boolean; message_topics?: boolean; privacy_notice?: string; privacy_notice_es?: string }
interface Answer { staff: Array<{ value: string; label: string }>; noteTypes: Array<{ value: string; label: string }>; programs: Array<{ value: string; label: string }>; settings: Settings; parts: Array<{ value: string; label: string; note?: string }>; counts: { members: number; helpers: number; waiting: number } }
export function MemberAppSettingsPage() {
  const { data, error, refetch } = useQuery({ queryKey: ['member-app-settings'], queryFn: () => act<Answer>('get_portal_settings', {}) }); const { message } = App.useApp(); const client = useQueryClient(); const [busy, setBusy] = useState(false);
  if (error) return <LoadError page error={error} onRetry={() => void refetch()} />; if (!data) return <div className="ss-page" aria-busy="true" />;
  const save = async (v: Omit<Settings, 'hidden'> & { shown: string[] }) => {
    const { shown, ...rest } = v; setBusy(true);
    try { await act('save_portal_settings', { ...rest, refill_to: rest.refill_to ?? null, help_line: rest.help_line ?? '', name_before_sign_in: rest.name_before_sign_in === true, welcome_text: rest.welcome_text ?? '', welcome_text_es: rest.welcome_text_es ?? '', response_time_text: rest.response_time_text ?? '', response_time_text_es: rest.response_time_text_es ?? '', privacy_notice: rest.privacy_notice ?? '', privacy_notice_es: rest.privacy_notice_es ?? '', refills: rest.refills === true, message_topics: rest.message_topics === true, two_people: rest.two_people === true, todo_templates_only: rest.todo_templates_only === true, proof_policy: Object.fromEntries(Object.entries(rest.proof_policy ?? {}).map(([k, v2]) => [k, v2?.trim() || undefined])), hidden: data.parts.map((p) => p.value).filter((p) => !(shown ?? []).includes(p)) }); void client.invalidateQueries({ queryKey: ['member-app-settings'] }); void message.success('Member website settings saved'); } catch (e) { void message.error(e instanceof ApiError ? e.message : 'Not saved.'); } finally { setBusy(false); }
  };
  const unsure = (label: string) => <>{label} <Tag color="gold">Not confirmed</Tag></>; const need = (label: string) => [{ required: true, message: `${label} is required.` }];
  return (
    <div className="ss-page">
      <header className="ss-page-head"><Typography.Title level={3} className="ss-page-title">Member website</Typography.Title></header>
      <p className="pa-counts">{data.counts.members} {data.counts.members === 1 ? 'member' : 'members'} and {data.counts.helpers} {data.counts.helpers === 1 ? 'helper' : 'helpers'} signed up, {data.counts.waiting} {data.counts.waiting === 1 ? 'invitation' : 'invitations'} waiting</p>
      <Form layout="vertical" requiredMark={false} initialValues={{ ...data.settings, shown: data.parts.map((p) => p.value).filter((p) => !data.settings.hidden.includes(p)) }} onFinish={(v) => void save(v)}>
        <Card title="What members see" className="pa-card">
          <Form.Item name="shown" extra="Home, to-dos, appointments, documents, records requests, privacy choices, and grievances are always shown."><Checkbox.Group className="pa-parts" options={data.parts.map((p) => ({ value: p.value, label: p.note ? <>{p.label} <Typography.Text type="secondary">{p.note}</Typography.Text></> : p.label }))} /></Form.Item>
          <Form.Item name="refills" valuePropName="checked" noStyle><Checkbox>Members can ask for a medication refill</Checkbox></Form.Item>
          <Form.Item name="refill_to" label="Refill requests go to" extra="Without a choice, the member’s care manager gets them." className="ss-gap-top"><Select allowClear showSearch optionFilterProp="label" options={data.staff} /></Form.Item>
          <Form.Item name="show_conditions" valuePropName="checked" noStyle><Checkbox>Members can read their list of conditions</Checkbox></Form.Item>
          <Form.Item name="show_notes" valuePropName="checked" noStyle><Checkbox>Members can read signed notes</Checkbox></Form.Item>
          <Form.Item name="notes_off_types" label="Kinds of note not shown" extra="To keep back one note, a clinician holds it on the note."><Select mode="multiple" showSearch optionFilterProp="label" options={data.noteTypes} /></Form.Item>
          <Form.Item name="notes_off_programs" label="Programs whose notes are not shown"><Select mode="multiple" showSearch optionFilterProp="label" options={data.programs} /></Form.Item>
          <Form.Item name="notes_off_reason" label="Why they are left out" extra="Members have a right to read their notes, so an exception needs its reason."><Input maxLength={500} /></Form.Item>
          <Form.Item name="todo_templates_only" valuePropName="checked" noStyle><Checkbox>Staff send to-dos from templates only</Checkbox></Form.Item>
          <Form.Item name="prepare_days" label="Ask members to get ready before a visit" extra="This many days ahead, the visit asks them to check their details, medicines and papers. 0 is off."><InputNumber min={0} max={30} precision={0} suffix="days" /></Form.Item>
        </Card>
        <Card title="Messages" className="pa-card"><Form.Item name="message_topics" valuePropName="checked" extra="The member picks a question about care, an appointment, a bill or papers. Set which team takes each one under Admin, in Team inboxes."><Checkbox>Members choose a topic for a new message</Checkbox></Form.Item><div className="pa-two">
          <Form.Item name="privacy_notice" label="Privacy notice, English" extra="Members can always read it from Documents and Settings."><Input.TextArea rows={4} maxLength={20000} /></Form.Item><Form.Item name="privacy_notice_es" label="Privacy notice, Spanish"><Input.TextArea rows={4} maxLength={20000} /></Form.Item>
          <Form.Item name="name_before_sign_in" valuePropName="checked" extra="Off: the pages before sign-in say only Member website, so that a person looking over a shoulder learns nothing."><Checkbox>Show our name and logo before sign-in</Checkbox></Form.Item>
          <Form.Item name="help_line" label="Help line before sign-in" extra="Without a number here, the organization’s main number is shown."><Input maxLength={30} /></Form.Item>
          <Form.Item name="welcome_text" label="Welcome, English" extra="Shown at the top of the member’s first page. Say nothing about a health condition or service."><Input.TextArea rows={2} maxLength={400} /></Form.Item><Form.Item name="welcome_text_es" label="Welcome, Spanish" extra="Written by a qualified person. Without it, Spanish readers see no welcome."><Input.TextArea rows={2} maxLength={400} /></Form.Item>
          <Form.Item name="response_time_text" label="Response time, English"><Input.TextArea rows={2} maxLength={300} placeholder="We answer within 2 business days. For an emergency, call 911." /></Form.Item><Form.Item name="response_time_text_es" label="Response time, Spanish"><Input.TextArea rows={2} maxLength={300} /></Form.Item>
        </div></Card>
        <Card title="Sign-up and safety" className="pa-card"><div className="pa-two">
          <Form.Item name="invite_hours" label={unsure('Invitation link works for')} rules={need('Invitation link time')}><InputNumber min={1} max={336} precision={0} suffix="hours" /></Form.Item><Form.Item name="assisted_minutes" label={unsure('In-person setup code works for')} rules={need('In-person setup code time')}><InputNumber min={5} max={120} precision={0} suffix="minutes" /></Form.Item>
          <Form.Item name="min_member_age" label={unsure('Youngest age for a member’s own account')} rules={need('Youngest age')}><InputNumber min={12} max={18} precision={0} suffix="years" /></Form.Item><Form.Item name="terms_version" label="Terms version" rules={need('Terms version')}><Input maxLength={40} /></Form.Item>
          <Form.Item name="quick_exit_url" label="Quick exit opens" rules={[...need('Quick exit address'), { pattern: /^https:\/\//, message: 'Enter an address that starts with https://.' }]}><Input /></Form.Item>
        </div></Card>
        <Card title="Family and helper access" className="pa-card">
          <Form.Item name="two_people" valuePropName="checked" extra="The person who checks the proof cannot approve the access."><Checkbox>A second person approves each helper’s access</Checkbox></Form.Item>
          <div className="pa-two">
            <Form.Item name="grant_reminder_days" label={unsure('Remind staff before access ends')} rules={need('Reminder time')}><InputNumber min={1} max={180} precision={0} suffix="days" /></Form.Item>
          </div>
          <div className="pa-two">
            {([['parent_guardian_of_minor', 'Proof accepted from a parent or guardian'], ['conservator', 'Proof accepted from a conservator'], ['court_order', 'Proof accepted for a court order'], ['member_choice', 'Proof accepted when the member chooses']] as const).map(([key, label]) => <Form.Item key={key} name={['proof_policy', key]} label={label}><Input.TextArea autoSize={{ minRows: 2, maxRows: 4 }} maxLength={500} placeholder="Proof policy not set" /></Form.Item>)}
          </div>
        </Card>
        <Button type="primary" htmlType="submit" loading={busy}>Save</Button>
      </Form>
    </div>
  );
}
