// The signing settings and sending one template to many people, both opened from the inbox.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Checkbox, Drawer, Form, Input, InputNumber, Select } from 'antd';
import { useRef, useState } from 'react';
import { Link } from 'react-router';
import { api, ApiError } from '../../../lib/api';
import type { ListResult } from '../../../lib/types';
import { LookupInput } from '../../../platform/FieldInput';
import { searchBox } from '../../../ui/Choose';
import { Nothing, Notice } from '../../../ui/Page';
import { errorText } from '../api';
import type { SigningSettings } from './types';
// The template page opens a drawer from here too, so the styles come with it.
import '../../../styles/documents-sign.css';

export function SettingsDrawer({ onClose }: { onClose: () => void }) {
  const { message } = App.useApp();
  const client = useQueryClient();
  const [form] = Form.useForm<SigningSettings>();
  const { data, error, refetch } = useQuery({ queryKey: ['signing-settings'], queryFn: () => api<SigningSettings>('/api/esign/settings') });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const verbal = Form.useWatch('verbal_consent_allowed', form);
  const save = async () => {
    setBusy(true); setProblem(null);
    try { await api('/api/esign/settings', { method: 'PUT', json: await form.validateFields() }); await client.invalidateQueries({ queryKey: ['signing-settings'] }); message.success('Settings saved'); onClose(); }
    catch (e) { if (e instanceof ApiError && e.fields.length) form.setFields(e.fields.map((f) => ({ name: f.path as keyof SigningSettings, errors: [f.message] }))); else if (e instanceof Error) setProblem(e.message); } finally { setBusy(false); }
  };
  const days = (label: string, name: keyof SigningSettings, min: number, max: number) => <Form.Item label={label} name={name} rules={[{ required: true, message: `${label} is required.` }]}><InputNumber className="ss-full" min={min} max={max} precision={0} /></Form.Item>;
  return (
    <Drawer open title="Signing settings" size={640} onClose={onClose} className="ss-form-drawer" footer={<div className="sg-foot"><Button onClick={onClose}>Cancel</Button><Button type="primary" loading={busy} disabled={!data} onClick={() => void save()}>Save settings</Button></div>}>
      {error ? <Nothing title="Settings could not load" action={<Button onClick={() => void refetch()}>Try again</Button>}>{errorText(error)}</Nothing> : data && (
        <Form form={form} layout="vertical" initialValues={data}>
          <Notice of={[problem && { tone: 'bad', title: problem }]} />
          <div className="sg-two">
            {days('Days until a request expires', 'signing_expiry_days', 1, 365)}
            {days('Days before the expiry warning', 'expiry_warning_days', 0, 60)}
            {days('Days before the first reminder', 'first_reminder_days', 0, 60)}
            {days('Days between reminders', 'reminder_days', 0, 30)}
          </div>
          <Form.Item name="verbal_consent_allowed" valuePropName="checked"><Checkbox>Allow verbal consent</Checkbox></Form.Item>
          <Form.Item label="Plan’s written acceptance" name="verbal_consent_reference" rules={verbal ? [{ required: true, whitespace: true, message: 'Plan’s written acceptance is required.' }] : []} extra="The email or letter, with its date."><Input maxLength={300} /></Form.Item>
          <Form.Item name="require_meaning" valuePropName="checked"><Checkbox>Staff state the meaning of their signature</Checkbox></Form.Item>
          <Form.Item label="Lawyer approval of the electronic records notice" name="disclosure_approval" extra={data.disclosure_approval ? undefined : 'Until this is filled in, the shipped wording is a template for your lawyer.'}><Input maxLength={300} placeholder="Name and date" /></Form.Item>
        </Form>
      )}
    </Drawer>
  );
}

interface Sent { batch: string; sent: number; total: number; results: Array<{ name: string; request_id: string | null; number: string | null; problem: string | null }> }
/** One person per line: name, email, phone. */
const people = (text: string) => text.split('\n').flatMap((line) => {
  const [name = '', ...rest] = line.split(/[,;\t]/).map((x) => x.trim());
  if (!name || /^name$/i.test(name)) return [];
  return [{ name, email: rest.find((x) => x.includes('@')) ?? null, phone: rest.find((x) => !x.includes('@') && x.replace(/\D/g, '').length >= 7) ?? null }];
});

export function SendManyDrawer({ templateId, onClose }: { templateId?: string; onClose: () => void }) {
  const client = useQueryClient();
  const [template, setTemplate] = useState<string | null>(templateId ?? null);
  const [group, setGroup] = useState<string | null>(null);
  const [members, setMembers] = useState<Array<{ id: string; name: string }>>([]);
  // The lookup says the name just before it says who was chosen.
  const picked = useRef('');
  const [list, setList] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const [done, setDone] = useState<Sent | null>(null);
  const templates = useQuery({ queryKey: ['sign-templates'], queryFn: () => api<ListResult>('/api/o/document_template/query', { json: { filters: [{ field: 'status', op: 'eq', value: 'active' }], pageSize: 200, sort: [{ field: 'name', dir: 'asc' }] } }) });
  const signable = (templates.data?.records ?? []).filter((t) => t.kind === 'signable' || t.kind === 'letter');
  const count = members.length + people(list).length;
  const send = async () => {
    if (!template || (!count && !group)) { setTried(true); return; }
    setBusy(true); setProblem(null);
    try { setDone(await api<Sent>('/api/esign/bulk', { json: { template_id: template, group_id: group, member_ids: members.map((m) => m.id), people: people(list) } })); await client.invalidateQueries({ queryKey: ['esign-inbox'] }); }
    catch (e) { setProblem(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Drawer open title="Send to many" size={640} onClose={onClose} className="ss-form-drawer" footer={<div className="sg-foot">{done ? <Button type="primary" onClick={onClose}>Close</Button> : <><Button onClick={onClose}>Cancel</Button><Button type="primary" loading={busy} onClick={() => void send()}>Send requests</Button></>}</div>}>
      {done ? (
        <>
          <p><b>{done.sent} of {done.total} sent</b></p>
          <ul className="sg-results">{done.results.map((r, i) => <li key={i}>{r.request_id ? <Link to={`/documents/signing/${r.request_id}`}>{r.name}</Link> : <span>{r.name}</span>}<small>{r.problem ?? 'Sent'}</small></li>)}</ul>
        </>
      ) : (
        <Form layout="vertical">
          <Notice of={[problem && { tone: 'bad', title: problem }]} />
          <Form.Item label="Template" required {...(tried && !template ? { validateStatus: 'error' as const, help: 'Template is required.' } : {})}><Select showSearch={searchBox(signable.length)} loading={templates.isLoading} value={template} onChange={setTemplate} placeholder="Select template" notFoundContent="No templates" options={signable.map((t) => ({ value: t.id, label: String(t.name) }))} /></Form.Item>
          <Form.Item label="Member group" {...(tried && !count && !group ? { validateStatus: 'error' as const, help: 'Choose a group, members, or other people.' } : {})}><LookupInput object="member_group" filters={[{ field: 'of_object', op: 'in', value: ['member'] }]} value={group ?? undefined} onChange={setGroup} /></Form.Item>
          <Form.Item label="Members">
            <LookupInput key={members.length} object="member" placeholder="Add a member" onPick={(name) => { picked.current = name ?? ''; }} onChange={(id) => { const name = picked.current; if (id) setMembers((m) => (m.some((x) => x.id === id) ? m : [...m, { id, name }])); }} />
            {members.length > 0 && <ul className="sg-results">{members.map((m) => <li key={m.id}><span>{m.name || 'Member'}</span><Button size="small" type="text" onClick={() => setMembers((all) => all.filter((x) => x.id !== m.id))}>Remove</Button></li>)}</ul>}
          </Form.Item>
          <Form.Item label="Other people"><Input.TextArea value={list} onChange={(e) => setList(e.target.value)} autoSize={{ minRows: 3, maxRows: 10 }} placeholder="Name, email, phone" /></Form.Item>
        </Form>
      )}
    </Drawer>
  );
}
