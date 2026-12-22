// Staff side of the member app, on the member's record: whether the member has an account and how it was set up,
// inviting them (a link by email, or set-up together on the spot after checking who they are), what each helper may
// see, the things the member was asked to do and what they answered, the messages between them and the team, and a
// look at what the member sees. Taking access back is here too.
import { CopyOutlined, EyeOutlined, MailOutlined, StopOutlined, UserAddOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Checkbox, DatePicker, Descriptions, Empty, Form, Input, Modal, Radio, Select, Skeleton, Tag, Typography } from 'antd';
import type { Dayjs } from 'dayjs';
import { useState } from 'react';
import { api } from '../../lib/api';
import { formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import '../../styles/portal-staff.css';

interface Overview {
  member: { id: string; name: string; email: string | null; has_date_of_birth: boolean; old_enough: boolean; min_age: number; safety_hold: boolean; is_minor_consent: boolean };
  account: null | { id: string; status: string; email: string; lang: string; created_at: string; last_seen_at: string | null; enrolled_channel: string | null; identity_method: string | null; enrolled_by_name: string | null; closed_at: string | null; closed_reason: string | null };
  invites: Array<{ id: string; kind: 'link' | 'assisted'; contact_id: string | null; email: string | null; expires_at: string; state: 'used' | 'cancelled' | 'waiting' | 'expired'; created_by_name: string; created_at: string }>;
  helpers: Array<{ contact: { id: string; name: string; relationship: string | null; email: string | null; is_guardian: boolean | null }; ceiling: string[]; grant: null | { id: string; scopes: string[]; basis: string; expires_on: string | null; has_account: boolean; working_scopes: string[]; last_seen_at: string | null } }>;
  todos: Array<{ id: string; kind: string; title: string; question: string | null; due_on: string | null; status: string; response: { text?: string; choice?: string; file?: { name: string } } | null; responded_at: string | null; responded_name: string | null; return_reason: string | null; created_by_name: string; created_at: string }>;
  records_requests: Array<{ id: string; want: string; format: string | null; status: string; requested_at: string; note: string | null }>;
  threads: Array<{ thread: string; unread: number; total: number; last_at: string }>;
}
interface Thread { messages?: Array<{ id: string; direction: 'in' | 'out'; author_name: string; body: string; created_at: string }> }

const SCOPES: Record<string, string> = { appointments: 'Appointments', todos: 'Things to do', messages: 'Their own messages with the team', documents: 'Documents', care_plan: 'Care plan and care team', billing: 'Bills and payments' };
const BASES: Record<string, string> = { parent_guardian_of_minor: 'Parent or guardian of a minor', conservator_or_court: 'Conservator or court order', member_choice: 'The member’s own choice' };
const KINDS: Record<string, string> = { answer: 'Answer a question', upload: 'Send a photo or paper', confirm: 'Confirm something is correct', review: 'Read something' };
const METHODS: Record<string, string> = { photo_id: 'Photo ID', known_to_staff: 'Known to staff in person', agency_records: 'Checked against our records', other: 'Another way (say how in the member’s notes)' };
const TODO_STATUS: Record<string, { label: string; color: string }> = { open: { label: 'Waiting for the member', color: 'gold' }, returned: { label: 'Sent back to the member', color: 'orange' }, reported: { label: 'Answered: check it', color: 'blue' }, verified: { label: 'Checked', color: 'green' }, done: { label: 'Done', color: 'green' }, call_requested: { label: 'Asked for a call', color: 'red' }, cancelled: { label: 'Cancelled', color: 'default' } };
type Dialog = null | { kind: 'invite'; contactId?: string; name: string } | { kind: 'grant'; contactId: string; name: string; ceiling: string[]; grant: Overview['helpers'][number]['grant'] } | { kind: 'todo' } | { kind: 'reason'; title: string; ok: string; run: (reason: string) => Promise<unknown> } | { kind: 'preview'; grantId?: string; name: string } | { kind: 'thread'; thread: string; name: string };

export function MemberAppTab({ member }: { member: RecordRow }) {
  const id = String(member.id);
  const { message } = App.useApp();
  const { can } = useMeta();
  const client = useQueryClient();
  const q = useQuery({ queryKey: ['member-app', id], queryFn: () => api<Overview>(`/api/members/${id}/portal`) });
  const [dialog, setDialog] = useState<Dialog>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [link, setLink] = useState<{ url: string; emailed: boolean; expires: string; kind: string } | null>(null);
  // One form per dialog: a shared one carried the last dialog's answers into the next.
  const [inviteForm] = Form.useForm();
  const [grantForm] = Form.useForm();
  const [todoForm] = Form.useForm();
  const [reasonForm] = Form.useForm();
  const forms = [inviteForm, grantForm, todoForm, reasonForm];
  const [reply, setReply] = useState('');
  const thread = useQuery({ queryKey: ['member-app-thread', id, dialog?.kind === 'thread' ? dialog.thread : null], queryFn: () => api<Thread | Thread['messages']>(`/api/members/${id}/portal/messages?thread=${encodeURIComponent((dialog as { thread: string }).thread)}`), enabled: dialog?.kind === 'thread' });
  const preview = useQuery({ queryKey: ['member-app-preview', id, dialog?.kind === 'preview' ? dialog.grantId ?? 'self' : null], queryFn: () => api<Record<string, unknown>>(`/api/members/${id}/portal/preview${(dialog as { grantId?: string }).grantId ? `?grant=${(dialog as { grantId: string }).grantId}` : ''}`), enabled: dialog?.kind === 'preview' });
  const editable = can('member.edit');
  const refresh = () => client.invalidateQueries({ queryKey: ['member-app', id] });
  const run = async (work: () => Promise<unknown>, done: string, keepOpen = false) => {
    setBusy(true); setProblem(null);
    try { const result = await work(); void message.success(done); if (!keepOpen) { setDialog(null); for (const f of forms) f.resetFields(); } await refresh(); return result; }
    catch (e) { setProblem(e instanceof Error ? e.message : 'That could not be saved.'); return null; }
    finally { setBusy(false); }
  };
  const open = (next: Dialog) => { setProblem(null); for (const f of forms) f.resetFields(); setDialog(next); };

  if (q.isLoading) return <Skeleton active paragraph={{ rows: 8 }} />;
  if (q.error || !q.data) return <Alert type="error" showIcon title="The member app details could not be opened." description={(q.error as Error | null)?.message} />;
  const d = q.data;
  const active = d.account?.status === 'active';
  const waiting = d.invites.find((i) => i.state === 'waiting' && !i.contact_id);
  const cannotInvite = !d.member.has_date_of_birth ? 'Add the member’s date of birth first.' : !d.member.old_enough ? `A member under ${d.member.min_age} does not get a sign-in of their own. Invite a parent or guardian as a helper.` : null;
  const messages = (thread.data && !Array.isArray(thread.data) ? thread.data.messages : thread.data) ?? [];
  const answer = (t: Overview['todos'][number]) => (t.response ? [t.response.choice === 'correct' ? 'Correct' : t.response.choice === 'needs_change' ? 'Needs change' : t.response.choice === 'read' ? 'Read' : null, t.response.text, t.response.file ? `File: ${t.response.file.name}` : null].filter(Boolean).join(' · ') : null);

  return (
    <div className="ps-tab">
      {d.member.safety_hold && <Alert type="error" showIcon title="A safety hold is on this member" description="Helpers see nothing while the hold is on, and the member cannot recover a lost password by themselves." />}
      <section className="ps-card" aria-label="The member’s account">
        <header className="ps-head">
          <Typography.Title level={5}>The member’s account</Typography.Title>
          <span className="ps-actions">
            <Button icon={<EyeOutlined />} onClick={() => open({ kind: 'preview', name: d.member.name })}>See what the member sees</Button>
            {editable && !active && <Button type="primary" icon={<UserAddOutlined />} disabled={Boolean(cannotInvite)} onClick={() => { setLink(null); open({ kind: 'invite', name: d.member.name }); }}>{waiting ? 'Invite again' : 'Invite to the member app'}</Button>}
            {editable && active && <Button danger icon={<StopOutlined />} onClick={() => open({ kind: 'reason', title: `Take back ${d.member.name}’s member app access`, ok: 'Take back access', run: (reason) => api(`/api/members/${id}/portal/revoke`, { json: { reason } }) })}>Take back access</Button>}
          </span>
        </header>
        {cannotInvite && !active && <Alert type="info" showIcon title={cannotInvite} />}
        {d.account ? (
          <Descriptions size="small" column={{ xs: 1, md: 2 }} items={[
            { key: 'status', label: 'Status', children: <Tag color={active ? 'green' : 'default'} variant="filled">{active ? 'Active' : 'Closed'}</Tag> },
            { key: 'email', label: 'Signs in with', children: d.account.email },
            { key: 'set', label: 'Set up', children: `${formatDate(d.account.created_at)}${d.account.enrolled_channel === 'in_person' ? ', together with staff' : ', from an emailed link'}${d.account.enrolled_by_name ? ` (${d.account.enrolled_by_name})` : ''}` },
            { key: 'seen', label: 'Last used', children: d.account.last_seen_at ? formatDateTime(d.account.last_seen_at) : 'Not yet' },
            { key: 'lang', label: 'Language', children: d.account.lang === 'es' ? 'Spanish' : 'English' },
            ...(d.account.closed_at ? [{ key: 'closed', label: 'Closed', children: `${formatDate(d.account.closed_at)}${d.account.closed_reason ? `: ${d.account.closed_reason}` : ''}` }] : []),
          ]} />
        ) : <Typography.Paragraph type="secondary">{waiting ? `An invitation is waiting. It stops working ${formatDateTime(waiting.expires_at)}.` : 'The member has no account yet. With one they can see appointments, answer questions, message the team and sign documents from their own phone.'}</Typography.Paragraph>}
        {link && (
          <Alert type="success" showIcon title={link.kind === 'assisted' ? 'Open this link now on the member’s device, with them' : link.emailed ? 'The invitation was emailed. You can also give the member this link' : 'Give the member this link'} description={<><Typography.Text code copyable={{ icon: <CopyOutlined /> }} className="ps-link">{link.url}</Typography.Text><br />It works once and stops working {formatDateTime(link.expires)}. It is shown only now.</>} closable onClose={() => setLink(null)} />
        )}
        {d.invites.filter((i) => !i.contact_id).length > 0 && (
          <ul className="ps-list">{d.invites.filter((i) => !i.contact_id).slice(0, 4).map((i) => (
            <li key={i.id}><span>{i.kind === 'assisted' ? 'Set up together' : `Link to ${i.email ?? 'the member'}`} · {formatDateTime(i.created_at)} · {i.created_by_name}</span><span className="ps-actions"><Tag color={i.state === 'waiting' ? 'gold' : i.state === 'used' ? 'green' : 'default'} variant="filled">{{ waiting: 'Waiting', used: 'Used', cancelled: 'Cancelled', expired: 'Expired' }[i.state]}</Tag>{editable && i.state === 'waiting' && <Button size="small" onClick={() => void run(() => api(`/api/members/${id}/portal/invites/${i.id}/revoke`, { json: {} }), 'Invitation cancelled.')}>Cancel</Button>}</span></li>
          ))}</ul>
        )}
      </section>

      <section className="ps-card" aria-label="Family and helpers">
        <header className="ps-head"><Typography.Title level={5}>Family and helpers</Typography.Title></header>
        {d.helpers.length === 0 ? <Typography.Paragraph type="secondary">No family member or helper is on the member’s record. Add one under Record, Family and helpers, with the legal basis for what they may do.</Typography.Paragraph> : (
          <ul className="ps-list">{d.helpers.map((h) => (
            <li key={h.contact.id}>
              <span className="ps-main"><strong>{h.contact.name}</strong>{h.contact.is_guardian && <Tag variant="filled">Guardian</Tag>}
                <Typography.Text type="secondary" className="ps-block">{h.grant ? `May see: ${h.grant.scopes.map((s) => SCOPES[s] ?? s).join(', ') || 'nothing'} · ${BASES[h.grant.basis] ?? h.grant.basis}${h.grant.expires_on ? ` · until ${formatDate(h.grant.expires_on)}` : ''}${h.grant.has_account ? '' : ' · has not set up a sign-in'}` : 'Sees nothing in the member app.'}</Typography.Text>
                {h.grant && h.grant.working_scopes.length < h.grant.scopes.length && <Typography.Text type="warning" className="ps-block">Paused right now for: {h.grant.scopes.filter((s) => !h.grant!.working_scopes.includes(s)).map((s) => SCOPES[s] ?? s).join(', ')} (a safety hold, the member consenting alone, or their authority on the record).</Typography.Text>}
              </span>
              {editable && (
                <span className="ps-actions">
                  {h.grant && <Button size="small" icon={<EyeOutlined />} onClick={() => open({ kind: 'preview', grantId: h.grant!.id, name: h.contact.name })}>See what they see</Button>}
                  <Button size="small" disabled={h.ceiling.length === 0} onClick={() => open({ kind: 'grant', contactId: h.contact.id, name: h.contact.name, ceiling: h.ceiling, grant: h.grant })}>{h.grant ? 'Change' : 'Give access'}</Button>
                  {h.grant && !h.grant.has_account && <Button size="small" icon={<MailOutlined />} onClick={() => { setLink(null); open({ kind: 'invite', contactId: h.contact.id, name: h.contact.name }); inviteForm.setFieldsValue({ email: h.contact.email }); }}>Invite</Button>}
                  {h.grant && <Button size="small" danger onClick={() => open({ kind: 'reason', title: `Stop ${h.contact.name}’s access`, ok: 'Stop access', run: (reason) => api(`/api/members/${id}/portal/grants/${h.grant!.id}/revoke`, { json: { reason } }) })}>Stop</Button>}
                </span>
              )}
            </li>
          ))}</ul>
        )}
      </section>

      <section className="ps-card" aria-label="Things the member was asked to do">
        <header className="ps-head"><Typography.Title level={5}>Things the member was asked to do</Typography.Title>{editable && <Button onClick={() => open({ kind: 'todo' })}>Ask the member something</Button>}</header>
        {d.todos.length === 0 ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="Nothing has been asked through the member app." /> : (
          <ul className="ps-list">{d.todos.slice(0, 30).map((t) => (
            <li key={t.id}>
              <span className="ps-main"><strong>{t.title}</strong> <Tag color={TODO_STATUS[t.status]?.color ?? 'default'} variant="filled">{TODO_STATUS[t.status]?.label ?? t.status}</Tag>
                <Typography.Text type="secondary" className="ps-block">{KINDS[t.kind] ?? t.kind}{t.question ? `: ${t.question}` : ''}{t.due_on ? ` · by ${formatDate(t.due_on)}` : ''} · asked by {t.created_by_name}, {formatDate(t.created_at)}</Typography.Text>
                {answer(t) && <Typography.Text className="ps-block ps-answer">{t.responded_name ?? 'The member'} answered{t.responded_at ? ` ${formatDateTime(t.responded_at)}` : ''}: {answer(t)}</Typography.Text>}
              </span>
              {editable && (
                <span className="ps-actions">
                  {t.status === 'reported' && <Button size="small" type="primary" onClick={() => void run(() => api(`/api/members/${id}/portal/todos/${t.id}/action`, { json: { action: 'verify' } }), 'Marked as checked.')}>Checked</Button>}
                  {t.status === 'reported' && <Button size="small" onClick={() => open({ kind: 'reason', title: 'Send it back to the member', ok: 'Send back', run: (reason) => api(`/api/members/${id}/portal/todos/${t.id}/action`, { json: { action: 'return', reason } }) })}>Send back</Button>}
                  {['open', 'returned', 'call_requested'].includes(t.status) && <Button size="small" onClick={() => open({ kind: 'reason', title: 'Cancel this to-do', ok: 'Cancel the to-do', run: (reason) => api(`/api/members/${id}/portal/todos/${t.id}/action`, { json: { action: 'cancel', reason } }) })}>Cancel</Button>}
                </span>
              )}
            </li>
          ))}</ul>
        )}
      </section>

      <section className="ps-card" aria-label="Messages">
        <header className="ps-head"><Typography.Title level={5}>Messages in the member app</Typography.Title><Button onClick={() => { setReply(''); open({ kind: 'thread', thread: 'member', name: d.member.name }); }}>Open the member’s messages</Button></header>
        {d.threads.length === 0 ? <Typography.Paragraph type="secondary">No messages yet.</Typography.Paragraph> : (
          <ul className="ps-list">{d.threads.map((t) => {
            const helper = t.thread.startsWith('helper:') ? d.helpers.find((h) => h.grant && t.thread.endsWith(String((h.grant as { account_id?: string }).account_id ?? '#'))) : null;
            const name = t.thread === 'member' ? d.member.name : helper?.contact.name ?? 'A helper';
            return <li key={t.thread}><span><strong>{name}</strong>{t.thread !== 'member' ? ' (helper: their own thread)' : ''} · {t.total} {t.total === 1 ? 'message' : 'messages'} · last {formatDateTime(t.last_at)}</span><span className="ps-actions">{t.unread > 0 && <Tag color="red" variant="filled">{t.unread} not read</Tag>}<Button size="small" onClick={() => { setReply(''); open({ kind: 'thread', thread: t.thread, name }); }}>Open</Button></span></li>;
          })}</ul>
        )}
      </section>

      {d.records_requests.length > 0 && (
        <section className="ps-card" aria-label="Records requests">
          <header className="ps-head"><Typography.Title level={5}>Records requests from the member app</Typography.Title></header>
          <ul className="ps-list">{d.records_requests.map((r) => <li key={r.id}><span><strong>{r.want === 'inspect' ? 'Wants to look at their records' : `Wants copies (${r.format ?? 'electronic'})`}</strong> · {formatDateTime(r.requested_at)}{r.note ? ` · ${r.note}` : ''}</span><Tag variant="filled">{r.status.replace(/_/g, ' ')}</Tag></li>)}</ul>
        </section>
      )}

      <Modal open={dialog?.kind === 'invite'} title={dialog?.kind === 'invite' ? `Invite ${dialog.name}` : ''} okText="Make the invitation" confirmLoading={busy} onCancel={() => setDialog(null)} destroyOnHidden
        onOk={() => void inviteForm.validateFields().then(async (values: { kind: 'link' | 'assisted'; email?: string; identity_method?: string; send?: boolean }) => {
          const result = await run(() => api<{ url: string; emailed: boolean; expires_at: string; kind: string }>(`/api/members/${id}/portal/invites`, { json: { kind: values.kind, email: values.email?.trim() || null, identity_method: values.kind === 'assisted' ? values.identity_method : null, contact_id: (dialog as { contactId?: string }).contactId ?? null, send: values.kind === 'link' && values.send !== false } }), 'Invitation made.');
          if (result) setLink({ url: (result as { url: string }).url, emailed: (result as { emailed: boolean }).emailed, expires: (result as { expires_at: string }).expires_at, kind: values.kind });
        })}>
        {problem && <Alert className="ps-alert" type="error" showIcon title={problem} />}
        <Form form={inviteForm} layout="vertical" requiredMark={false} initialValues={{ kind: 'link', email: d.member.email ?? '', send: true }}>
          <Form.Item name="kind" label="How">
            <Radio.Group className="ps-choices" options={[{ value: 'link', label: 'Email a link. They set a password and confirm their date of birth.' }, { value: 'assisted', label: 'Set it up together now, on their device, after checking who they are.' }]} />
          </Form.Item>
          <Form.Item noStyle shouldUpdate={(a, b) => a.kind !== b.kind}>
            {({ getFieldValue }) => (getFieldValue('kind') === 'assisted' ? (
              <Form.Item name="identity_method" label="How you checked who they are" rules={[{ required: true, message: 'Say how you checked.' }]}><Select options={Object.entries(METHODS).map(([value, label]) => ({ value, label }))} /></Form.Item>
            ) : (
              <>
                <Form.Item name="email" label="Email they will sign in with" rules={[{ required: true, type: 'email', message: 'Enter their email address.' }]} extra="One email belongs to one person. A helper needs their own."><Input type="email" /></Form.Item>
                <Form.Item name="send" valuePropName="checked"><Checkbox>Email the link now. The email says only that an account is ready to set up.</Checkbox></Form.Item>
              </>
            ))}
          </Form.Item>
        </Form>
      </Modal>

      <Modal open={dialog?.kind === 'grant'} title={dialog?.kind === 'grant' ? `What ${dialog.name} may see` : ''} okText="Save" confirmLoading={busy} onCancel={() => setDialog(null)} destroyOnHidden
        onOk={() => void grantForm.validateFields().then((values: { scopes: string[]; basis: string; expires_on?: Dayjs | null }) => {
          const g = dialog as { contactId: string; grant: { id: string } | null };
          const body = { contact_id: g.contactId, scopes: values.scopes, basis: values.basis, expires_on: values.expires_on ? values.expires_on.format('YYYY-MM-DD') : null };
          return run(() => (g.grant ? api(`/api/members/${id}/portal/grants/${g.grant.id}`, { method: 'PUT', json: body }) : api(`/api/members/${id}/portal/grants`, { json: body })), 'Saved.');
        })}>
        {problem && <Alert className="ps-alert" type="error" showIcon title={problem} />}
        {dialog?.kind === 'grant' && (
          <Form form={grantForm} layout="vertical" requiredMark={false} initialValues={{ scopes: dialog.grant?.scopes ?? [], basis: dialog.grant?.basis ?? 'member_choice' }}>
            <Form.Item name="scopes" label="May see" extra="Only what this person’s authority on the member’s record allows is offered. They never see the member’s own messages, and never anything the member marked as theirs alone.">
              <Checkbox.Group className="ps-choices" options={dialog.ceiling.map((s) => ({ value: s, label: SCOPES[s] ?? s }))} />
            </Form.Item>
            <Form.Item name="basis" label="On what basis" rules={[{ required: true }]}><Select options={Object.entries(BASES).map(([value, label]) => ({ value, label }))} /></Form.Item>
            <Form.Item name="expires_on" label="Ends on (optional)"><DatePicker format="MMM D, YYYY" className="ps-wide" /></Form.Item>
          </Form>
        )}
      </Modal>

      <Modal open={dialog?.kind === 'todo'} title="Ask the member something" okText="Send to the member app" confirmLoading={busy} onCancel={() => setDialog(null)} destroyOnHidden
        onOk={() => void todoForm.validateFields().then((values: { kind: string; title: string; question?: string; detail?: string; due_on?: Dayjs | null; only_member?: boolean }) => run(() => api(`/api/members/${id}/portal/todos`, { json: { kind: values.kind, title: values.title, question: values.question || null, detail: values.detail || null, due_on: values.due_on ? values.due_on.format('YYYY-MM-DD') : null, only_member: values.only_member === true } }), 'Sent to the member app.'))}>
        {problem && <Alert className="ps-alert" type="error" showIcon title={problem} />}
        <Form form={todoForm} layout="vertical" requiredMark={false} initialValues={{ kind: 'answer' }}>
          <Form.Item name="kind" label="What kind"><Select options={Object.entries(KINDS).map(([value, label]) => ({ value, label }))} /></Form.Item>
          <Form.Item name="title" label="Title the member sees" extra="Keep it plain. Do not name a diagnosis or a service: the title can show on a lock screen." rules={[{ required: true, whitespace: true, message: 'Write a short title.' }]}><Input maxLength={160} /></Form.Item>
          <Form.Item noStyle shouldUpdate={(a, b) => a.kind !== b.kind}>
            {({ getFieldValue }) => (
              <>
                {['answer', 'confirm'].includes(getFieldValue('kind')) && <Form.Item name="question" label={getFieldValue('kind') === 'answer' ? 'The question' : 'What they should confirm'} rules={[{ required: true, whitespace: true, message: 'Write it out.' }]}><Input.TextArea autoSize={{ minRows: 2 }} maxLength={1000} /></Form.Item>}
                <Form.Item name="detail" label={getFieldValue('kind') === 'review' ? 'What they should read' : 'More detail (optional)'} rules={getFieldValue('kind') === 'review' ? [{ required: true, whitespace: true, message: 'Write what they should read.' }] : undefined}><Input.TextArea autoSize={{ minRows: 2 }} maxLength={2000} /></Form.Item>
              </>
            )}
          </Form.Item>
          <Form.Item name="due_on" label="By when (optional)"><DatePicker format="MMM D, YYYY" className="ps-wide" /></Form.Item>
          <Form.Item name="only_member" valuePropName="checked"><Checkbox>Only the member sees this, never a helper.</Checkbox></Form.Item>
        </Form>
      </Modal>

      <Modal open={dialog?.kind === 'reason'} title={dialog?.kind === 'reason' ? dialog.title : ''} okText={dialog?.kind === 'reason' ? dialog.ok : 'OK'} okButtonProps={{ danger: true }} confirmLoading={busy} onCancel={() => setDialog(null)} destroyOnHidden
        onOk={() => void reasonForm.validateFields().then((values: { reason: string }) => run(() => (dialog as { run: (reason: string) => Promise<unknown> }).run(values.reason.trim()), 'Done.'))}>
        {problem && <Alert className="ps-alert" type="error" showIcon title={problem} />}
        <Form form={reasonForm} layout="vertical" requiredMark={false}><Form.Item name="reason" label="Reason" extra="Kept in the record. The member is not shown staff reasons, except what you write when sending a to-do back." rules={[{ required: true, whitespace: true, message: 'Give the reason.' }]}><Input.TextArea autoSize={{ minRows: 2 }} maxLength={500} /></Form.Item></Form>
      </Modal>

      <Modal open={dialog?.kind === 'thread'} title={dialog?.kind === 'thread' ? `Messages with ${dialog.name}` : ''} footer={null} onCancel={() => setDialog(null)} destroyOnHidden width={640}>
        {problem && <Alert className="ps-alert" type="error" showIcon title={problem} />}
        {thread.isLoading ? <Skeleton active /> : (
          <>
            {messages.length === 0 ? <Typography.Paragraph type="secondary">No messages yet.</Typography.Paragraph> : (
              <ol className="ps-thread">{messages.map((m) => <li key={m.id} className={m.direction === 'out' ? 'is-out' : 'is-in'}><div className="ps-bubble">{m.body}</div><Typography.Text type="secondary" className="ps-meta">{m.author_name} · {formatDateTime(m.created_at)}</Typography.Text></li>)}</ol>
            )}
            {editable && (
              <div className="ps-reply">
                <Input.TextArea value={reply} onChange={(e) => setReply(e.target.value)} autoSize={{ minRows: 2, maxRows: 8 }} maxLength={4000} placeholder="Write to them. Staff show by first name and role." aria-label="Reply" />
                <Button type="primary" loading={busy} disabled={!reply.trim()} onClick={() => void run(() => api(`/api/members/${id}/portal/messages`, { json: { thread: (dialog as { thread: string }).thread, body: reply.trim() } }), 'Sent.', true).then((ok) => { if (ok) { setReply(''); void thread.refetch(); } })}>Send</Button>
              </div>
            )}
          </>
        )}
      </Modal>

      <Modal open={dialog?.kind === 'preview'} title={dialog?.kind === 'preview' ? `What ${dialog.name} sees in the member app` : ''} footer={null} onCancel={() => setDialog(null)} destroyOnHidden width={640}>
        <Alert className="ps-alert" type="info" showIcon title="A preview only" description="This is what they would see right now. Looking is recorded; nothing here can be answered, sent or signed." />
        {preview.isLoading ? <Skeleton active /> : preview.error || !preview.data ? <Alert type="error" showIcon title={(preview.error as Error | null)?.message ?? 'The preview could not be opened.'} /> : (() => {
          const p = preview.data as { scopes: string[]; todos: Array<{ id: string; title: string }>; toSign: Array<{ id: string; title: string }>; forms: Array<{ id: string; title: string }>; nextAppointment: { start: string; kind_name: string | null } | null; unread: number; documents: { available: boolean; documents: Array<{ id: string; name: string }> }; carePlan: { shared?: boolean } | null };
          const line = (label: string, value: string) => <li key={label}><strong>{label}</strong><Typography.Text type="secondary" className="ps-block">{value}</Typography.Text></li>;
          return (
            <ul className="ps-list ps-preview">
              {line('May open', p.scopes.map((s) => SCOPES[s] ?? s).join(', ') || 'Nothing')}
              {line('Things to do', [...p.toSign.map((x) => `Sign: ${x.title}`), ...p.todos.map((x) => x.title), ...p.forms.map((x) => `Form: ${x.title}`)].join(' · ') || 'Nothing to do')}
              {line('Next appointment', p.nextAppointment ? `${formatDateTime(p.nextAppointment.start)}${p.nextAppointment.kind_name ? ` · ${p.nextAppointment.kind_name}` : ''}` : 'None shown')}
              {line('Messages', p.unread ? `${p.unread} not read` : 'No new messages')}
              {line('Documents', p.documents.available ? (p.documents.documents.map((x) => x.name).join(' · ') || 'None shared') : 'Not shown')}
              {line('Care plan', p.carePlan?.shared ? 'The shared summary' : 'Not shared')}
              {(() => { const b = (preview.data as { billing?: { available: boolean; balance?: number; statements?: unknown[]; receipts?: unknown[] } }).billing; return b?.available ? line('Bills and payments', `Owes $${(b.balance ?? 0).toFixed(2)} · ${(b.statements ?? []).length} statement${(b.statements ?? []).length === 1 ? '' : 's'} · ${(b.receipts ?? []).length} receipt${(b.receipts ?? []).length === 1 ? '' : 's'}`) : null; })()}
            </ul>
          );
        })()}
      </Modal>
    </div>
  );
}
