// Staff side of the member website, on the member's record: whether the member has an account and how it was set up,
// inviting them (a link by email, or set-up together on the spot after checking who they are), what each helper may
// see, the things the member was asked to do and what they answered, the messages between them and the team, and a
// look at what the member sees. Taking access back is here too.
import { CopyOutlined, EyeOutlined, MailOutlined, MoreOutlined, PaperClipOutlined, StopOutlined, UserAddOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Checkbox, Descriptions, Dropdown, Empty, Form, Input, Modal, Radio, Select, Skeleton, Tag, Typography } from 'antd';
import { DatePicker } from '../../platform/pickers';
import dayjs, { type Dayjs } from 'dayjs';
import { useState } from 'react';
import { api } from '../../lib/api';
import { agencyDay, formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { fileUrl } from '../../modules/messaging/Bits';
import type { RecordRow } from '../../lib/types';
import { dateFormats } from '../../lib/dates-input';
import '../../styles/portal-staff.css';

interface Overview {
  member: { id: string; name: string; email: string | null; has_date_of_birth: boolean; old_enough: boolean; min_age: number; safety_hold: boolean; is_minor_consent: boolean; reads_spanish: boolean };
  todo_templates: Array<{ id: string; name: string; todo_kind: string | null; title: string; body: string; spanish: boolean }>;
  account: null | { id: string; status: string; email: string; lang: string; created_at: string; last_seen_at: string | null; enrolled_channel: string | null; identity_method: string | null; enrolled_by_name: string | null; closed_at: string | null; closed_reason: string | null };
  invites: Array<{ id: string; kind: 'link' | 'assisted'; contact_id: string | null; email: string | null; expires_at: string; state: 'used' | 'cancelled' | 'waiting' | 'expired'; created_by_name: string; created_at: string }>;
  helpers: Array<{ contact: { id: string; name: string; relationship: string | null; email: string | null; is_guardian: boolean | null }; ceiling: string[]; may_be_told: { words: string; basis: string } | null; grant: null | { id: string; scopes: string[]; basis: string; expires_on: string | null; has_account: boolean; working_scopes: string[]; last_seen_at: string | null; episodes: string[]; proof: string | null; checked_by_name: string | null; approved_at: string | null; approved_by_name: string | null; can_approve: boolean; expired: boolean } }>;
  episodes: Array<{ id: string; number: string; program: string | null; sensitive: boolean; never: boolean }>;
  settings: { proof_policy: Record<string, string | undefined> };
  todos: Array<{ id: string; kind: string; title: string; question: string | null; due_on: string | null; status: string; response: { text?: string; choice?: string; file?: { name: string } } | null; responded_at: string | null; responded_name: string | null; return_reason: string | null; created_by_name: string; created_at: string }>;
  threads: Array<{ thread: string; name: string; unread: number; total: number; last_at: string }>;
}
interface Thread { messages?: Array<{ id: string; conversation_id: string; direction: 'in' | 'out'; author_name: string; author_role: string | null; body: string; created_at: string; read_at: string | null; files: Array<{ id: string; name: string }> }> }

const SCOPES: Record<string, string> = { appointments: 'Appointments', todos: 'To do', messages: 'Messages', documents: 'Documents', care_plan: 'Care plan and care team', health: 'Medications and test results', billing: 'Billing', coverage: 'Insurance' };
const BASES: Record<string, string> = { parent_guardian_of_minor: 'Parent or guardian of minor', conservator: 'Conservator', court_order: 'Court order', member_choice: 'Chosen by the member' };
/** How grants recorded before conservator and court order were told apart are shown; not offered for a new one. */
const OLD_BASES: Record<string, string> = { conservator_or_court: 'Conservator or court order' };
const KINDS: Record<string, string> = { answer: 'Question', upload: 'Upload', confirm: 'Confirmation', review: 'Information to read' };
const METHODS: Record<string, string> = { photo_id: 'Photo ID', known_to_staff: 'Known to staff', agency_records: 'Agency records', other: 'Other' };
const TODO_STATUS: Record<string, { label: string; color: string }> = { open: { label: 'Pending member', color: 'gold' }, returned: { label: 'Returned', color: 'orange' }, reported: { label: 'Pending review', color: 'blue' }, verified: { label: 'Verified', color: 'green' }, done: { label: 'Done', color: 'green' }, call_requested: { label: 'Call requested', color: 'red' }, cancelled: { label: 'Canceled', color: 'default' } };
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
    catch (e) { setProblem(e instanceof Error ? e.message : 'Could not save.'); return null; }
    finally { setBusy(false); }
  };
  const open = (next: Dialog) => { setProblem(null); for (const f of forms) f.resetFields(); setDialog(next); };

  if (q.isLoading) return <Skeleton active paragraph={{ rows: 8 }} />;
  if (q.error || !q.data) return <Alert type="error" showIcon title="Could not load member website" description={(q.error as Error | null)?.message} />;
  const d = q.data;
  const active = d.account?.status === 'active';
  const waiting = d.invites.find((i) => i.state === 'waiting' && !i.contact_id);
  const cannotInvite = !d.member.has_date_of_birth ? 'Date of birth is required to invite the member.' : !d.member.old_enough ? `Members under ${d.member.min_age} can’t have their own account. Invite a parent or guardian as a helper.` : null;
  const messages = (thread.data && !Array.isArray(thread.data) ? thread.data.messages : thread.data) ?? [];
  const answer = (t: Overview['todos'][number]) => (t.response ? [t.response.choice === 'correct' ? 'Correct' : t.response.choice === 'needs_change' ? 'Needs change' : t.response.choice === 'read' ? 'Read' : null, t.response.text, t.response.file ? `File: ${t.response.file.name}` : null].filter(Boolean).join(' · ') : null);

  return (
    <div className="ps-tab">
      {d.member.safety_hold && <Alert type="error" showIcon title="Safety hold" description="Helpers have no access while the hold is on. The member can’t reset their own password." />}
      <section className="ps-card" aria-label="Member account">
        <header className="ps-head">
          <Typography.Title level={5}>Member account</Typography.Title>
          <span className="ps-actions">
            <Button icon={<EyeOutlined />} onClick={() => open({ kind: 'preview', name: d.member.name })}>Preview member website</Button>
            {editable && !active && <Button type="primary" icon={<UserAddOutlined />} disabled={Boolean(cannotInvite)} onClick={() => { setLink(null); open({ kind: 'invite', name: d.member.name }); }}>{waiting ? 'Resend invitation' : 'Invite to member website'}</Button>}
            {editable && active && <Button danger icon={<StopOutlined />} onClick={() => open({ kind: 'reason', title: `Revoke ${d.member.name}’s member website access`, ok: 'Revoke access', run: (reason) => api(`/api/members/${id}/portal/revoke`, { json: { reason } }) })}>Revoke access</Button>}
          </span>
        </header>
        {cannotInvite && !active && <Alert type="info" showIcon title={cannotInvite} />}
        {d.account ? (
          <Descriptions size="small" column={{ xs: 1, md: 2 }} items={[
            { key: 'status', label: 'Status', children: <Tag color={active ? 'green' : 'default'} variant="filled">{active ? 'Active' : 'Closed'}</Tag> },
            { key: 'email', label: 'Email', children: d.account.email },
            { key: 'set', label: 'Enrolled', children: `${formatDate(d.account.created_at)} · ${d.account.enrolled_channel === 'in_person' ? 'In person' : 'Emailed link'}${d.account.enrolled_by_name ? ` · ${d.account.enrolled_by_name}` : ''}` },
            { key: 'seen', label: 'Last sign-in', children: d.account.last_seen_at ? formatDateTime(d.account.last_seen_at) : 'Never' },
            { key: 'lang', label: 'Language', children: d.account.lang === 'es' ? 'Spanish' : 'English' },
            ...(d.account.closed_at ? [{ key: 'closed', label: 'Closed', children: `${formatDate(d.account.closed_at)}${d.account.closed_reason ? ` · ${d.account.closed_reason}` : ''}` }] : []),
          ]} />
        ) : <Typography.Paragraph type="secondary">{waiting ? `Invitation pending · Expires ${formatDateTime(waiting.expires_at)}` : 'No member website account'}</Typography.Paragraph>}
        {link && (
          <Alert type="success" showIcon title={link.kind === 'assisted' ? 'Open this link on the member’s device' : link.emailed ? 'Invitation emailed' : 'Invitation link'} description={<><Typography.Text code copyable={{ icon: <CopyOutlined /> }} className="ps-link">{link.url}</Typography.Text><br />One-time link. Expires {formatDateTime(link.expires)}. Shown once.</>} closable onClose={() => setLink(null)} />
        )}
        {d.invites.filter((i) => !i.contact_id).length > 0 && (
          <ul className="ps-list">{d.invites.filter((i) => !i.contact_id).slice(0, 4).map((i) => (
            <li key={i.id}><span>{i.kind === 'assisted' ? 'In person' : `Email link: ${i.email ?? 'member'}`} · {formatDateTime(i.created_at)} · {i.created_by_name}</span><span className="ps-actions"><Tag color={i.state === 'waiting' ? 'gold' : i.state === 'used' ? 'green' : 'default'} variant="filled">{{ waiting: 'Pending', used: 'Used', cancelled: 'Canceled', expired: 'Expired' }[i.state]}</Tag>{editable && i.state === 'waiting' && <Button size="small" onClick={() => void run(() => api(`/api/members/${id}/portal/invites/${i.id}/revoke`, { json: {} }), 'Invitation canceled')}>Cancel invitation</Button>}</span></li>
          ))}</ul>
        )}
      </section>

      <section className="ps-card" aria-label="Family and helpers">
        <header className="ps-head"><Typography.Title level={5}>Family and helpers</Typography.Title></header>
        {d.helpers.length === 0 ? <Typography.Paragraph type="secondary">No helpers</Typography.Paragraph> : (
          <ul className="ps-list">{d.helpers.map((h) => (
            <li key={h.contact.id}>
              <span className="ps-main"><strong>{h.contact.name}</strong>{h.contact.is_guardian && <Tag variant="filled">Guardian</Tag>}{h.grant && !h.grant.approved_at && <Tag color="gold" variant="filled">Waiting for approval</Tag>}{h.grant?.expired && <Tag color="red" variant="filled">Expired</Tag>}
                <Typography.Text type="secondary" className="ps-block">{h.grant ? `Access: ${h.grant.scopes.map((s) => SCOPES[s] ?? s).join(', ') || 'None'} · ${BASES[h.grant.basis] ?? OLD_BASES[h.grant.basis] ?? h.grant.basis}${h.grant.expires_on ? ` · ${h.grant.expired ? 'Ended' : 'Ends'} ${formatDate(h.grant.expires_on)}` : ''}${h.grant.has_account ? '' : ' · No sign-in'}` : 'No access'}</Typography.Text>
                {h.grant && <Typography.Text type="secondary" className="ps-block">{h.grant.episodes.length ? `Episodes: ${h.grant.episodes.map((e) => d.episodes.find((x) => x.id === e)?.number ?? '').join(', ')}` : 'Episodes: all that are not sensitive'}{h.grant.checked_by_name ? ` · Proof checked by ${h.grant.checked_by_name}` : ''}{h.grant.approved_by_name ? ` · Approved by ${h.grant.approved_by_name}` : ''}</Typography.Text>}
                {h.ceiling.length === 0 && <Typography.Text type="secondary" className="ps-block">Access can be granted after what they may do is ticked on their record.</Typography.Text>}
                {h.may_be_told && <Typography.Text type={h.may_be_told.basis === 'none' ? 'danger' : 'secondary'} className="ps-block">{h.may_be_told.words}</Typography.Text>}
                {h.grant?.approved_at && !h.grant.expired && h.grant.working_scopes.length < h.grant.scopes.length && <Typography.Text type="warning" className="ps-block">Paused: {h.grant.scopes.filter((s) => !h.grant!.working_scopes.includes(s)).map((s) => SCOPES[s] ?? s).join(', ')} (safety hold, member-only consent, or authority on record)</Typography.Text>}
              </span>
              {editable && (
                <span className="ps-actions">
                  {h.grant?.can_approve && <Button size="small" onClick={() => void run(() => api(`/api/members/${id}/portal/grants/${h.grant!.id}/approve`, { json: {} }), 'Approved')}>Approve</Button>}
                  <Button size="small" disabled={h.ceiling.length === 0} onClick={() => open({ kind: 'grant', contactId: h.contact.id, name: h.contact.name, ceiling: h.ceiling, grant: h.grant })}>{h.grant ? 'Edit' : 'Grant access'}</Button>
                  {h.grant && (
                    <Dropdown trigger={['click']} menu={{ items: [
                      { key: 'preview', label: 'Preview', icon: <EyeOutlined />, onClick: () => open({ kind: 'preview', grantId: h.grant!.id, name: h.contact.name }) },
                      ...(h.grant.has_account ? [] : [{ key: 'invite', label: 'Invite', icon: <MailOutlined />, onClick: () => { setLink(null); open({ kind: 'invite', contactId: h.contact.id, name: h.contact.name }); inviteForm.setFieldsValue({ email: h.contact.email }); } }]),
                      { key: 'revoke', label: 'Revoke access', danger: true, onClick: () => open({ kind: 'reason', title: `Revoke ${h.contact.name}’s access`, ok: 'Revoke access', run: (reason) => api(`/api/members/${id}/portal/grants/${h.grant!.id}/revoke`, { json: { reason } }) }) },
                    ] }}><Button size="small" icon={<MoreOutlined />} aria-label={`More for ${h.contact.name}`} /></Dropdown>
                  )}
                </span>
              )}
            </li>
          ))}</ul>
        )}
      </section>

      <section className="ps-card" aria-label="To do">
        <header className="ps-head"><Typography.Title level={5}>To do</Typography.Title>{editable && <Button onClick={() => open({ kind: 'todo' })}>New to-do</Button>}</header>
        {d.todos.length === 0 ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No to-dos" /> : (
          <ul className="ps-list">{d.todos.slice(0, 30).map((t) => (
            <li key={t.id}>
              <span className="ps-main"><strong>{t.title}</strong> <Tag color={TODO_STATUS[t.status]?.color ?? 'default'} variant="filled">{TODO_STATUS[t.status]?.label ?? t.status}</Tag>
                <Typography.Text type="secondary" className="ps-block">{KINDS[t.kind] ?? t.kind}{t.question ? ` · ${t.question}` : ''}{t.due_on ? ` · Due ${formatDate(t.due_on)}` : ''} · {t.created_by_name} · {formatDate(t.created_at)}</Typography.Text>
                {answer(t) && <Typography.Text className="ps-block ps-answer">Response · {t.responded_name ?? 'Member'}{t.responded_at ? ` · ${formatDateTime(t.responded_at)}` : ''}: {answer(t)}</Typography.Text>}
              </span>
              {editable && (
                <span className="ps-actions">
                  {t.status === 'reported' && <Button size="small" type="primary" onClick={() => void run(() => api(`/api/members/${id}/portal/todos/${t.id}/action`, { json: { action: 'verify' } }), 'Verified')}>Verify</Button>}
                  {t.status === 'reported' && <Button size="small" onClick={() => open({ kind: 'reason', title: 'Return to member', ok: 'Return', run: (reason) => api(`/api/members/${id}/portal/todos/${t.id}/action`, { json: { action: 'return', reason } }) })}>Return</Button>}
                  {['open', 'returned', 'call_requested'].includes(t.status) && <Button size="small" onClick={() => open({ kind: 'reason', title: 'Cancel to-do', ok: 'Cancel to-do', run: (reason) => api(`/api/members/${id}/portal/todos/${t.id}/action`, { json: { action: 'cancel', reason } }) })}>Cancel</Button>}
                </span>
              )}
            </li>
          ))}</ul>
        )}
      </section>

      {can('conversation.view') && <section className="ps-card" aria-label="Messages">
        <header className="ps-head"><Typography.Title level={5}>Messages</Typography.Title><Button onClick={() => { setReply(''); open({ kind: 'thread', thread: 'member', name: d.member.name }); }}>Open messages</Button></header>
        {d.threads.length === 0 ? <Typography.Paragraph type="secondary">No messages</Typography.Paragraph> : (
          <ul className="ps-list">{d.threads.map((t) => {
            const name = t.name;
            return <li key={t.thread}><span><strong>{name}</strong>{t.thread !== 'member' ? ' (helper)' : ''} · {t.total} {t.total === 1 ? 'message' : 'messages'} · Last {formatDateTime(t.last_at)}</span><span className="ps-actions">{t.unread > 0 && <Tag color="red" variant="filled">{t.unread} unread</Tag>}<Button size="small" onClick={() => { setReply(''); open({ kind: 'thread', thread: t.thread, name }); }}>Open</Button></span></li>;
          })}</ul>
        )}
      </section>}

      <Modal open={dialog?.kind === 'invite'} title={dialog?.kind === 'invite' ? `Invite ${dialog.name}` : ''} okText="Create invitation" confirmLoading={busy} onCancel={() => setDialog(null)} destroyOnHidden
        onOk={() => void inviteForm.validateFields().then(async (values: { kind: 'link' | 'assisted'; email?: string; identity_method?: string; send?: boolean }) => {
          const result = await run(() => api<{ url: string; emailed: boolean; expires_at: string; kind: string }>(`/api/members/${id}/portal/invites`, { json: { kind: values.kind, email: values.email?.trim() || null, identity_method: values.kind === 'assisted' ? values.identity_method : null, contact_id: (dialog as { contactId?: string }).contactId ?? null, send: values.kind === 'link' && values.send !== false } }), 'Invitation created');
          if (result) setLink({ url: (result as { url: string }).url, emailed: (result as { emailed: boolean }).emailed, expires: (result as { expires_at: string }).expires_at, kind: values.kind });
        })}>
        {problem && <Alert className="ps-alert" type="error" showIcon title={problem} />}
        <Form form={inviteForm} layout="vertical" requiredMark={false} initialValues={{ kind: 'link', email: d.member.email ?? '', send: true }}>
          <Form.Item name="kind" label="Method">
            <Radio.Group className="ps-choices" options={[{ value: 'link', label: 'Email link' }, { value: 'assisted', label: 'In person, after verifying identity' }]} />
          </Form.Item>
          <Form.Item noStyle shouldUpdate={(a, b) => a.kind !== b.kind}>
            {({ getFieldValue }) => (getFieldValue('kind') === 'assisted' ? (
              <Form.Item name="identity_method" label="Identity verification" rules={[{ required: true, message: 'Identity verification is required.' }]}><Select options={Object.entries(METHODS).map(([value, label]) => ({ value, label }))} /></Form.Item>
            ) : (
              <>
                <Form.Item name="email" label="Email" rules={[{ required: true, type: 'email', message: 'Enter a valid email address.' }]} extra="Each person needs their own email."><Input type="email" /></Form.Item>
                <Form.Item name="send" valuePropName="checked"><Checkbox>Email link now. The email says only that an account is ready.</Checkbox></Form.Item>
              </>
            ))}
          </Form.Item>
        </Form>
      </Modal>

      <Modal open={dialog?.kind === 'grant'} title={dialog?.kind === 'grant' ? `Access for ${dialog.name}` : ''} okText="Save" confirmLoading={busy} onCancel={() => setDialog(null)} destroyOnHidden
        onOk={() => void grantForm.validateFields().then(async (values: { scopes: string[]; basis: string; expires_on?: Dayjs | null; episodes?: string[]; proof?: string }) => {
          const g = dialog as { contactId: string; grant: { id: string } | null };
          const body = { contact_id: g.contactId, scopes: values.scopes, basis: values.basis, expires_on: values.expires_on ? values.expires_on.format('YYYY-MM-DD') : null, episodes: values.episodes ?? [], proof: values.proof?.trim() || null };
          const saved = await run(() => (g.grant ? api(`/api/members/${id}/portal/grants/${g.grant.id}`, { method: 'PUT', json: body }) : api(`/api/members/${id}/portal/grants`, { json: body })), 'Saved') as { note: string | null; waiting: boolean } | null;
          if (saved?.note) void message.info(saved.note, 8);
          if (saved?.waiting) void message.info('Another person approves it before the helper sees anything.', 8);
        })}>
        {problem && <Alert className="ps-alert" type="error" showIcon title={problem} />}
        {dialog?.kind === 'grant' && (
          <Form form={grantForm} layout="vertical" requiredMark={false} initialValues={{ scopes: dialog.grant?.scopes ?? [], basis: dialog.grant?.basis ?? 'member_choice', episodes: dialog.grant?.episodes ?? [], proof: dialog.grant?.proof ?? '', expires_on: dialog.grant?.expires_on ? dayjs(dialog.grant.expires_on) : null }}>
            <Form.Item name="scopes" label="Access" extra="Helpers never see the member’s own messages or items the member marked private.">
              <Checkbox.Group className="ps-choices" options={dialog.ceiling.map((s) => ({ value: s, label: SCOPES[s] ?? s }))} />
            </Form.Item>
            <Form.Item name="basis" label="Basis" rules={[{ required: true, message: 'Basis is required.' }]}><Select options={[...Object.entries(BASES), ...(dialog.grant && OLD_BASES[dialog.grant.basis] ? Object.entries(OLD_BASES) : [])].map(([value, label]) => ({ value, label }))} /></Form.Item>
            <Form.Item noStyle shouldUpdate={(a, b) => a.basis !== b.basis}>
              {({ getFieldValue }) => {
                const basis = String(getFieldValue('basis') ?? '');
                return <Form.Item name="proof" label="Proof of authority checked" rules={basis === 'member_choice' ? [] : [{ required: true, whitespace: true, message: 'Proof of authority checked is required.' }]} extra={basis === 'member_choice' ? 'The member’s signed release naming this person has to be on file.' : d.settings.proof_policy[basis] ? `Agency policy: ${d.settings.proof_policy[basis]}` : 'Proof policy not set. Describe what you saw.'}><Input.TextArea autoSize={{ minRows: 2, maxRows: 4 }} maxLength={1000} /></Form.Item>;
              }}
            </Form.Item>
            <Form.Item name="expires_on" label="Expiration date" rules={[{ required: true, message: 'Expiration date is required.' }]}><DatePicker format={dateFormats('MMM D, YYYY')} disabledDate={(x) => !x.isAfter(agencyDay(), 'day')} className="ps-wide" /></Form.Item>
            {d.episodes.length > 0 && <Form.Item name="episodes" label="Episodes" extra="None chosen: every Episode that is not sensitive."><Select mode="multiple" allowClear showSearch={{ optionFilterProp: 'label' }} placeholder="All that are not sensitive" options={d.episodes.map((e) => ({ value: e.id, disabled: e.never, label: [e.number, e.program, e.sensitive ? 'sensitive' : null].filter(Boolean).join(' · ') }))} /></Form.Item>}
          </Form>
        )}
      </Modal>

      <Modal open={dialog?.kind === 'todo'} title="New to-do" okText="Send" confirmLoading={busy} onCancel={() => setDialog(null)} destroyOnHidden
        onOk={() => void todoForm.validateFields().then((values: { kind: string; title: string; question?: string; detail?: string; due_on?: Dayjs | null; only_member?: boolean; template_id?: string }) => run(() => api(`/api/members/${id}/portal/todos`, { json: { kind: values.kind, title: values.title, question: values.question || null, detail: values.detail || null, due_on: values.due_on ? values.due_on.format('YYYY-MM-DD') : null, only_member: values.only_member === true, template_id: values.template_id ?? null } }), 'Sent'))}>
        {problem && <Alert className="ps-alert" type="error" showIcon title={problem} />}
        <Form form={todoForm} layout="vertical" requiredMark={false} initialValues={{ kind: 'answer' }}>
          {d.todo_templates.length > 0 && <Form.Item name="template_id" label="Template"><Select allowClear showSearch={{ optionFilterProp: 'label' }} placeholder="Select template" options={d.todo_templates.map((x) => ({ value: x.id, label: d.member.reads_spanish && !x.spanish ? `${x.name} · English only` : x.name }))} onChange={(pick?: string) => { const x = d.todo_templates.find((y) => y.id === pick); if (x) todoForm.setFieldsValue({ kind: x.todo_kind, title: x.title, ...(x.todo_kind === 'answer' || x.todo_kind === 'confirm' ? { question: x.body, detail: undefined } : { question: undefined, detail: x.body }) }); }} /></Form.Item>}
          {d.member.reads_spanish && <Form.Item noStyle shouldUpdate>{() => { const v = todoForm.getFieldsValue() as { template_id?: string; kind?: string; title?: string; question?: string; detail?: string }; const x = d.todo_templates.find((y) => y.id === v.template_id); const asks = v.kind === 'answer' || v.kind === 'confirm'; const same = x?.spanish && v.kind === x.todo_kind && v.title === x.title && (asks ? v.question === x.body && !v.detail : v.detail === x.body); return same ? null : <Alert className="ps-alert" type="warning" showIcon title="The member reads Spanish. This to-do will show in English." />; }}</Form.Item>}
          <Form.Item name="kind" label="Type"><Select options={Object.entries(KINDS).map(([value, label]) => ({ value, label }))} /></Form.Item>
          <Form.Item name="title" label="Title" extra="Do not include a diagnosis or service name. The title can show on a lock screen." rules={[{ required: true, whitespace: true, message: 'Title is required.' }]}><Input maxLength={160} /></Form.Item>
          <Form.Item noStyle shouldUpdate={(a, b) => a.kind !== b.kind}>
            {({ getFieldValue }) => (
              <>
                {['answer', 'confirm'].includes(getFieldValue('kind')) && <Form.Item name="question" label={getFieldValue('kind') === 'answer' ? 'Question' : 'Confirmation'} rules={[{ required: true, whitespace: true, message: getFieldValue('kind') === 'answer' ? 'Question is required.' : 'Confirmation is required.' }]}><Input.TextArea autoSize={{ minRows: 2 }} maxLength={1000} /></Form.Item>}
                <Form.Item name="detail" label={getFieldValue('kind') === 'review' ? 'Text to read' : 'Details'} rules={getFieldValue('kind') === 'review' ? [{ required: true, whitespace: true, message: 'Text to read is required.' }] : undefined}><Input.TextArea autoSize={{ minRows: 2 }} maxLength={2000} /></Form.Item>
              </>
            )}
          </Form.Item>
          <Form.Item name="due_on" label="Due date"><DatePicker format={dateFormats('MMM D, YYYY')} className="ps-wide" /></Form.Item>
          <Form.Item name="only_member" valuePropName="checked"><Checkbox>Member only (hide from helpers)</Checkbox></Form.Item>
        </Form>
      </Modal>

      <Modal open={dialog?.kind === 'reason'} title={dialog?.kind === 'reason' ? dialog.title : ''} okText={dialog?.kind === 'reason' ? dialog.ok : 'OK'} okButtonProps={{ danger: true }} confirmLoading={busy} onCancel={() => setDialog(null)} destroyOnHidden
        onOk={() => void reasonForm.validateFields().then((values: { reason: string }) => run(() => (dialog as { run: (reason: string) => Promise<unknown> }).run(values.reason.trim()), 'Done'))}>
        {problem && <Alert className="ps-alert" type="error" showIcon title={problem} />}
        <Form form={reasonForm} layout="vertical" requiredMark={false}><Form.Item name="reason" label="Reason" extra="Saved to the record. Members see the reason only when you return a to-do." rules={[{ required: true, whitespace: true, message: 'Reason is required.' }]}><Input.TextArea autoSize={{ minRows: 2 }} maxLength={500} /></Form.Item></Form>
      </Modal>

      <Modal open={dialog?.kind === 'thread'} title={dialog?.kind === 'thread' ? `Messages with ${dialog.name}` : ''} footer={null} onCancel={() => setDialog(null)} destroyOnHidden width={640}>
        {problem && <Alert className="ps-alert" type="error" showIcon title={problem} />}
        {thread.isLoading ? <Skeleton active /> : (
          <>
            {messages.length === 0 ? <Typography.Paragraph type="secondary">No messages</Typography.Paragraph> : (
              <ol className="ps-thread">{messages.map((m) => <li key={m.id} className={m.direction === 'out' ? 'is-out' : 'is-in'}><div className="ps-bubble">{m.body}{m.files.map((f) => <div key={f.id}><a href={fileUrl(f.id)} target="_blank" rel="noreferrer"><PaperClipOutlined /> {f.name}</a></div>)}</div><Typography.Text type="secondary" className="ps-meta">{m.author_name} · {formatDateTime(m.created_at)}{m.direction === 'out' ? (m.read_at ? ` · Read ${formatDateTime(m.read_at)}` : ' · Not read') : ''}</Typography.Text></li>)}</ol>
            )}
            {editable && can('conversation.edit') && (
              <div className="ps-reply">
                <Input.TextArea value={reply} onChange={(e) => setReply(e.target.value)} autoSize={{ minRows: 2, maxRows: 8 }} maxLength={4000} placeholder="Message" aria-label="Reply" />
                <Button type="primary" loading={busy} disabled={!reply.trim()} onClick={() => void run(() => api(`/api/members/${id}/portal/messages`, { json: { thread: (dialog as { thread: string }).thread, body: reply.trim() } }), 'Sent', true).then((ok) => { if (ok) { setReply(''); void thread.refetch(); } })}>Send</Button>
              </div>
            )}
          </>
        )}
      </Modal>

      <Modal open={dialog?.kind === 'preview'} title={dialog?.kind === 'preview' ? `Member website preview: ${dialog.name}` : ''} footer={null} onCancel={() => setDialog(null)} destroyOnHidden width={640}>
        <Alert className="ps-alert" type="info" showIcon title="Preview only" description="Opening this preview is logged. Nothing here can be answered, sent, or signed." />
        {preview.isLoading ? <Skeleton active /> : preview.error || !preview.data ? <Alert type="error" showIcon title={(preview.error as Error | null)?.message ?? 'Could not load preview.'} /> : (() => {
          const p = preview.data as { scopes: string[]; todos: Array<{ id: string; title: string }>; toSign: Array<{ id: string; title: string }>; forms: Array<{ id: string; title: string }>; nextAppointment: { start: string; kind_name: string | null } | null; unread: number; documents: { available: boolean; documents: Array<{ id: string; name: string }> }; carePlan: { shared?: boolean } | null };
          const line = (label: string, value: string) => <li key={label}><strong>{label}</strong><Typography.Text type="secondary" className="ps-block">{value}</Typography.Text></li>;
          return (
            <ul className="ps-list ps-preview">
              {line('Access', p.scopes.map((s) => SCOPES[s] ?? s).join(', ') || 'None')}
              {line('To do', [...p.toSign.map((x) => `Sign: ${x.title}`), ...p.todos.map((x) => x.title), ...p.forms.map((x) => `Form: ${x.title}`)].join(' · ') || 'None')}
              {line('Next appointment', p.nextAppointment ? `${formatDateTime(p.nextAppointment.start)}${p.nextAppointment.kind_name ? ` · ${p.nextAppointment.kind_name}` : ''}` : 'None')}
              {line('Messages', p.unread ? `${p.unread} unread` : 'None')}
              {line('Documents', p.documents.available ? (p.documents.documents.map((x) => x.name).join(' · ') || 'None') : 'Hidden')}
              {(() => { const h = (preview.data as { health?: { available: boolean; medications?: Array<{ name: string }>; results?: unknown[] } }).health; return line('Health', h?.available ? `${h.medications!.map((m) => m.name).join(', ') || 'No medications'} · ${h.results!.length} shared test result${h.results!.length === 1 ? '' : 's'}` : 'Hidden'); })()}
              {line('Care plan', p.carePlan?.shared ? 'Shared summary' : 'Not shared')}
              {(() => { const b = (preview.data as { billing?: { available: boolean; balance?: number; statements?: unknown[]; receipts?: unknown[] } }).billing; return b?.available ? line('Billing', `Balance $${(b.balance ?? 0).toFixed(2)} · ${(b.statements ?? []).length} statement${(b.statements ?? []).length === 1 ? '' : 's'} · ${(b.receipts ?? []).length} receipt${(b.receipts ?? []).length === 1 ? '' : 's'}`) : null; })()}
            </ul>
          );
        })()}
      </Modal>
    </div>
  );
}
