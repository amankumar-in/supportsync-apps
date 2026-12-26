// The signing settings and sending one template to many people, both opened from the inbox.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Checkbox, Drawer, Form, Input, InputNumber, Select, Tabs } from 'antd';
import { useRef, useState } from 'react';
import { Link } from 'react-router';
import { api, ApiError } from '../../../lib/api';
import type { ListResult } from '../../../lib/types';
import { LookupInput } from '../../../platform/FieldInput';
import { searchBox } from '../../../ui/Choose';
import { Nothing, Notice } from '../../../ui/Page';
import { errorText } from '../api';
import type { SigningSettings, WordingKey } from './types';
// The template page opens a drawer from here too, so the styles come with it.
import '../../../styles/documents-sign.css';

/** What an agency can say in its own words. The placeholder shows what is said without them. */
const WORDS: Array<{ key: WordingKey; label: string; most: number; long?: boolean }> = [
  { key: 'ask_subject', label: 'Subject of the request', most: 90 }, { key: 'ask', label: 'Request to sign', most: 160 }, { key: 'welcome', label: 'Greeting on the signing page', most: 400, long: true },
  { key: 'thanks', label: 'Thank-you after signing', most: 400, long: true }, { key: 'copy_subject', label: 'Subject when the signed copy is ready', most: 90 }, { key: 'copy', label: 'Message when the signed copy is ready', most: 160 },
];

export function SettingsDrawer({ onClose }: { onClose: () => void }) {
  const { message } = App.useApp();
  const client = useQueryClient();
  const [form] = Form.useForm<SigningSettings>();
  const { data, error, refetch } = useQuery({ queryKey: ['signing-settings'], queryFn: () => api<SigningSettings>('/api/esign/settings') });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const save = async () => {
    setBusy(true); setProblem(null);
    try { await form.validateFields(); await api('/api/esign/settings', { method: 'PUT', json: form.getFieldsValue() }); await client.invalidateQueries({ queryKey: ['signing-settings'] }); message.success('Settings saved'); onClose(); }
    catch (e) { if (e instanceof ApiError && e.fields.length) form.setFields(e.fields.map((f) => ({ name: f.path.split('.') as never, errors: [f.message] }))); else if (e instanceof Error) setProblem(e.message); } finally { setBusy(false); }
  };
  const days = (label: string, name: keyof SigningSettings, min: number, max: number) => <Form.Item label={label} name={name} rules={[{ required: true, message: `${label} is required.` }]}><InputNumber className="ss-full" min={min} max={max} precision={0} /></Form.Item>;
  return (
    <Drawer open title="Signing settings" size={640} onClose={onClose} className="ss-form-drawer" footer={<div className="sg-foot l-flex l-g8 l-end"><Button onClick={onClose}>Cancel</Button><Button type="primary" loading={busy} disabled={!data} onClick={() => void save()}>Save settings</Button></div>}>
      {error ? <Nothing title="Settings could not load" action={<Button onClick={() => void refetch()}>Try again</Button>}>{errorText(error)}</Nothing> : data && (
        <Form form={form} layout="vertical" initialValues={data}>
          <Notice of={[problem && { tone: 'bad', title: problem }]} />
          <div className="sg-two">
            {days('Days until a request expires', 'signing_expiry_days', 1, 365)}
            {days('Days before the expiry warning', 'expiry_warning_days', 0, 60)}
            {days('Days before the first reminder', 'first_reminder_days', 0, 60)}
            {days('Days between reminders', 'reminder_days', 0, 30)}
          </div>
          <Form.Item name="require_meaning" valuePropName="checked" extra="Also when they sign notes, assessments, care plans, and prescriptions. They enter their password or signing PIN each time."><Checkbox>Staff say what their signature means: author, reviewer, or approver</Checkbox></Form.Item>
          <Form.Item label="Lawyer approval of the electronic records notice" name="disclosure_approval" extra={data.disclosure_approval ? undefined : 'Until a lawyer approves it, this default wording is only a template.'}><Input maxLength={300} placeholder="Name and date" /></Form.Item>
          <Form.Item label="Federal e-signature law covers health consents" name="law_confirmed" extra={data.law_confirmed ? undefined : 'Not confirmed. Enter who confirmed it and when.'}><Input maxLength={300} placeholder="Name and date" /></Form.Item>
          <h3 className="sg-words-title">Your wording</h3>
          <Tabs items={(['en', 'es'] as const).map((l) => ({ key: l, label: l === 'en' ? 'English' : 'Spanish', forceRender: true, children: <>
            {WORDS.map((w) => <Form.Item key={w.key} label={w.label} name={['wording', l, w.key]}>{w.long ? <Input.TextArea autoSize={{ minRows: 2 }} maxLength={w.most} /> : <Input maxLength={w.most} placeholder={data.standard_wording[l][w.key]} />}</Form.Item>)}
            {l === 'es' && <Form.Item label="Spanish checked by" name={['wording', 'es_reviewed_by']} extra="Your Spanish is used after a qualified translator has checked it. Changed wording has to be checked again."><Input maxLength={200} placeholder="Name and date" /></Form.Item>}
          </> }))} />
          <p className="l-quiet l-m0">{'{agency}'} becomes your agency’s name. The private link and its last day are added to each message.</p>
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
  const signable = (templates.data?.records ?? []).filter((t) => (t.kind === 'signable' || t.kind === 'letter') && !(members.length && t.consent_type));
  const count = members.length + people(list).length;
  const send = async () => {
    if (!template || (!count && !group)) { setTried(true); return; }
    setBusy(true); setProblem(null);
    try { setDone(await api<Sent>('/api/esign/bulk', { json: { template_id: template, group_id: group, member_ids: members.map((m) => m.id), people: people(list) } })); await client.invalidateQueries({ queryKey: ['esign-inbox'] }); }
    catch (e) { setProblem(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Drawer open title="Send to many" size={640} onClose={onClose} className="ss-form-drawer" footer={<div className="sg-foot l-flex l-g8 l-end">{done ? <Button type="primary" onClick={onClose}>Close</Button> : <><Button onClick={onClose}>Cancel</Button><Button type="primary" loading={busy} onClick={() => void send()}>Send requests</Button></>}</div>}>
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
