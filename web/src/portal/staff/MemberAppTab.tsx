// Staff side of the member website, on the member's record: whether the member has an account and how it was set up,
// inviting them (a link by email, or set-up together on the spot after checking who they are), what each helper may
// see, the things the member was asked to do and what they answered, the messages between them and the team, and a
// look at what the member sees. Taking access back is here too.
import { CopyOutlined, EyeOutlined, MailOutlined, MoreOutlined, PaperClipOutlined, StopOutlined, UserAddOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Checkbox, Descriptions, Dropdown, Empty, Form, Input, Modal, Radio, Select, Skeleton, Tag, Typography, QRCode } from 'antd';
import { DatePicker } from '../../platform/pickers';
import dayjs, { type Dayjs } from 'dayjs';
import { useState, useEffect } from 'react';
import { api } from '../../lib/api';
import { agencyDay, formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { fileUrl } from '../../modules/messaging/Bits';
import type { RecordRow } from '../../lib/types';
import { dateFormats } from '../../lib/dates-input';
import '../../styles/portal-staff.css';
import { useSearchParams, Link } from 'react-router';
import { SharedDocuments } from './SharedDocuments';
import { AccessChecks } from './AccessChecks';
import { ReviewDialog, type ReviewItem } from './ReviewDialog';
import { todoAnswer, type StaffTodo } from './todo-words';
import { LookupInput } from '../../platform/FieldInput';

const CHECK_STEPS: Record<string, string> = { details: 'Contact details', coverage: 'Insurance', medicines: 'Medicines and allergies' };
interface Overview {
  checkins: Array<{ visit: string; step: string; ok: boolean; note: string | null; by: string | null; proxy: boolean; assisted: boolean; at: string }>;
  member: { id: string; name: string; email: string | null; has_date_of_birth: boolean; old_enough: boolean; account_kind: 'teen' | 'adult' | null; min_age: number; safety_hold: boolean; is_minor_consent: boolean; reads_spanish: boolean };
  todo_templates: Array<{ id: string; name: string; todo_kind: string | null; title: string; body: string; spanish: boolean; due_days?: number | null; detail?: string | null; es?: { title: string; question: string | null; detail: string | null } }>;
  account: null | { id: string; status: string; email: string; lang: string; created_at: string; last_seen_at: string | null; enrolled_channel: string | null; identity_method: string | null; enrolled_by_name: string | null; closed_at: string | null; closed_reason: string | null };
  invites: Array<{ id: string; kind: 'link' | 'assisted' | 'sheet'; contact_id: string | null; email: string | null; expires_at: string; state: 'used' | 'cancelled' | 'waiting' | 'expired'; created_by_name: string; created_at: string }>;
  helpers: Array<{ contact: { id: string; name: string; relationship: string | null; email: string | null; is_guardian: boolean | null }; ceiling: string[]; may_be_told: { words: string; basis: string } | null; grant: null | { id: string; scopes: string[]; basis: string; expires_on: string | null; has_account: boolean; account_id: string | null; working_scopes: string[]; last_seen_at: string | null; episodes: string[]; proof: string | null; checked_by_name: string | null; approved_at: string | null; approved_by_name: string | null; can_approve: boolean; expired: boolean } }>;
  episodes: Array<{ id: string; number: string; program: string | null; label: string; open: boolean; sensitive: boolean; never: boolean }>;
  settings: { proof_policy: Record<string, string | undefined> };
  todos: Array<StaffTodo & { detail: string | null; return_reason: string | null; cancel_reason: string | null; notice: { sent: boolean; channel: 'sms' | 'email' | null; reasons: string[]; helpers?: Array<{ name: string; sent: boolean; reasons: string[] }> } | null; verified_by_name: string | null; verified_at: string | null; created_by_name: string; created_at: string }>;
  todo_templates_only: boolean; facts: Array<{ fact: 'phone' | 'email'; value: string }>;
  change: { id: string; at: string; fields: Array<{ field: string; label: string; now: string | null; sent: string | null }> } | null;
  todo_notice: { sent: boolean; channel: 'sms' | 'email' | null; reasons: string[]; words: { sms: string; email: string; subject: string } };
  reads_content: boolean;
  threads: Array<{ thread: string; name: string; unread: number; total: number; last_at: string }>;
}
interface Thread { messages?: Array<{ id: string; conversation_id: string; direction: 'in' | 'out'; author_name: string; author_role: string | null; body: string; created_at: string; read_at: string | null; files: Array<{ id: string; name: string }> }> }

const SCOPES: Record<string, string> = { appointments: 'Appointments', todos: 'To do', messages: 'Messages', documents: 'Documents', care_plan: 'Care plan and care team', health: 'Medications and test results', billing: 'Billing', coverage: 'Insurance', notes: 'Visit notes and safety plans' };
const PRESETS: Array<[string, string[]]> = [['Full', Object.keys(SCOPES)], ['Limited', ['appointments', 'todos']], ['Scheduling and billing', ['appointments', 'billing']]];
const BASES: Record<string, string> = { parent_guardian_of_minor: 'Parent or guardian of minor', conservator: 'Conservator', court_order: 'Court order', member_choice: 'Chosen by the member' };
/** How grants recorded before conservator and court order were told apart are shown; not offered for a new one. */
const OLD_BASES: Record<string, string> = { conservator_or_court: 'Conservator or court order' };
const KINDS: Record<string, string> = { answer: 'Question', upload: 'Upload', confirm: 'Confirmation', rsvp: 'Yes or no', review: 'Information to read' };
const ASKS: Record<string, string> = { answer: 'Question', confirm: 'What to confirm', rsvp: 'What the member is asked' };
const ANSWERS: Record<string, Array<{ value: string; label: string }>> = { confirm: [{ value: 'correct', label: 'Correct' }, { value: 'needs_change', label: 'Needs change' }], rsvp: [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }, { value: 'change', label: 'Requested change' }], review: [{ value: 'read', label: 'Read' }] };
const METHODS: Record<string, string> = { photo_id: 'Photo ID', known_to_staff: 'Known to staff', agency_records: 'Agency records', other: 'Other' };
const TODO_STATUS: Record<string, { label: string; color: string }> = { open: { label: 'Pending member', color: 'gold' }, returned: { label: 'Returned', color: 'orange' }, reported: { label: 'Pending review', color: 'blue' }, verified: { label: 'Verified', color: 'green' }, done: { label: 'Done', color: 'green' }, call_requested: { label: 'Call requested', color: 'red' }, cancelled: { label: 'Canceled', color: 'default' } };
type Dialog = null | { kind: 'code'; accountId: string; name: string } | { kind: 'invite'; contactId?: string; name: string } | { kind: 'grant'; contactId: string; name: string; ceiling: string[]; grant: Overview['helpers'][number]['grant'] } | { kind: 'todo'; task?: { id: string; subject: string } } | { kind: 'answer'; todo: Overview['todos'][number] } | { kind: 'reason'; title: string; ok: string; run: (reason: string) => Promise<unknown> } | { kind: 'preview'; grantId?: string; name: string } | { kind: 'thread'; thread: string; name: string };

/** Why nobody was told, one reason to a line. */
/** The first reason only: what stops everything, then what can be put right. */
const Reasons = ({ list }: { list: string[] }) => <div>{list[0]}</div>;

/** Minutes and seconds until a set-up link stops working, so that staff see whether to make a new one (PORT-008). The server decides. */
function TimeLeft({ until }: { until: string }) {
  const left = () => Math.max(0, Math.round((Date.parse(until) - Date.now()) / 1000));
  const [seconds, setSeconds] = useState(left);
  useEffect(() => { const timer = setInterval(() => setSeconds(left()), 1000); return () => clearInterval(timer); });
  return <p role="timer" aria-live="off">{seconds ? `Works for ${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}` : 'This link has stopped working. Invite again.'}</p>;
}

export function MemberAppTab({ member }: { member: RecordRow }) {
  const id = String(member.id);
  const { message } = App.useApp();
  const [reviewing, setReviewing] = useState<ReviewItem | null>(null);
  const { can } = useMeta();
  const client = useQueryClient();
  const q = useQuery({ queryKey: ['member-app', id], queryFn: () => api<Overview>(`/api/members/${id}/portal`) });
  const [dialog, setDialog] = useState<Dialog>(null);
  const [busy, setBusy] = useState(false);
  // “Ask the member” on a task opens the new to-do here, linked to that task.
  const [params, setParams] = useSearchParams();
  const asked = params.get('ask');
  const [problem, setProblem] = useState<string | null>(null);
  const [link, setLink] = useState<{ url: string; emailed: boolean; texted?: boolean; notTexted?: string[]; expires: string; kind: string; code?: string | null; sheet?: { path: string; code: string } | null } | null>(null);
  // One form per dialog: a shared one carried the last dialog's answers into the next.
  const [code, setCode] = useState<string | null>(null);
  const [codeForm] = Form.useForm(); const danger = Form.useWatch('danger', codeForm);
  const [inviteForm] = Form.useForm();
  const [grantForm] = Form.useForm();
  const [todoForm] = Form.useForm();
  const [reasonForm] = Form.useForm();
  const [answerForm] = Form.useForm();
  const forms = [inviteForm, grantForm, todoForm, reasonForm, answerForm];
  const [reply, setReply] = useState('');
  const [canceled, setCanceled] = useState(false);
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
  useEffect(() => {
    if (!asked) return;
    void api<{ record: { id: string; subject: string } } & { id?: string; subject?: string }>(`/api/o/task/${asked}`).then((r) => { const task = r.record ?? r; open({ kind: 'todo', task: { id: asked, subject: String(task.subject) } }); })
      .catch((e: unknown) => void message.error(e instanceof Error ? e.message : 'The task could not be opened.'))
      .finally(() => setParams((p) => { p.delete('ask'); return p; }, { replace: true }));
    // Once for each task asked about.
  }, [asked]); // eslint-disable-line react-hooks/exhaustive-deps

  if (q.isLoading) return <Skeleton active paragraph={{ rows: 8 }} />;
  if (q.error || !q.data) return <Alert type="error" showIcon title="Could not load member website" description={(q.error as Error | null)?.message} />;
  const d = q.data;
  const active = d.account?.status === 'active';
  const waiting = d.invites.find((i) => i.state === 'waiting' && !i.contact_id);
  const cannotInvite = !d.member.has_date_of_birth ? 'Date of birth is required to invite the member.' : !d.member.old_enough ? `Members under ${d.member.min_age} can’t have their own account. Invite a parent or guardian as a helper.` : null;
  const messages = (thread.data && !Array.isArray(thread.data) ? thread.data.messages : thread.data) ?? [];
  // Who said it: what a member or helper sends stays "not verified" until a named person verifies it (PORT-085, PORT-086).
  // That answers are the member's own word, and not verified, is said once above the list. A row names only what differs.
  const said = (t: Overview['todos'][number]) => [t.status === 'verified' ? `Verified by ${t.verified_by_name}` : null,
    t.responded_as === 'staff' ? `Entered by ${t.responded_name}` : t.responded_as === 'helper' ? `Entered by proxy: ${t.responded_name}` : null, t.responded_at ? formatDateTime(t.responded_at) : null].filter(Boolean).join(' · ');
  // What the member sent is opened before it is accepted, the same way as in the review queue.
  const review = async (itemId: string) => {
    const found = (await api<{ items: ReviewItem[] }>(`/api/members/portal-queue?member=${id}`)).items.find((x) => x.id === itemId);
    if (found) setReviewing(found); else { void message.info('This item is no longer pending.'); await q.refetch(); }
  };
  const act = (todoId: string, action: 'reopen', done: string) => void run(() => api(`/api/members/${id}/portal/todos/${todoId}/action`, { json: { action } }), done);

  return (
    <div className="l-grid l-g32">
      {d.member.safety_hold && <Alert type="error" showIcon title="Safety hold" description="Helpers have no access while the hold is on. The member can’t reset their own password." />}
      <section className="l-grid l-g12" aria-label="Member account">
        <header className="ps-head">
          <Typography.Title level={5}>Member account</Typography.Title>
          <span className="ps-actions">
            <Button icon={<EyeOutlined />} onClick={() => open({ kind: 'preview', name: d.member.name })}>Preview member website</Button>
            {editable && !active && <Button type="primary" icon={<UserAddOutlined />} disabled={Boolean(cannotInvite)} onClick={() => { setLink(null); open({ kind: 'invite', name: d.member.name }); }}>{waiting ? 'Resend invitation' : 'Invite to member website'}</Button>}
            {editable && active && <Button onClick={() => { setCode(null); codeForm.resetFields(); open({ kind: 'code', accountId: d.account!.id, name: d.member.name }); }}>Give sign-in code</Button>}
            {editable && active && <Button danger icon={<StopOutlined />} onClick={() => open({ kind: 'reason', title: `Revoke ${d.member.name}’s member website access`, ok: 'Revoke access', run: (reason) => api(`/api/members/${id}/portal/revoke`, { json: { reason } }) })}>Revoke access</Button>}
          </span>
        </header>
        {cannotInvite && !active && <Alert type="info" showIcon title={cannotInvite} />}
        {d.account ? (
          <Descriptions size="small" column={{ xs: 1, md: 2 }} items={[
            { key: 'status', label: 'Status', children: <Tag color={active ? 'green' : 'default'} variant="filled">{active ? 'Active' : 'Closed'}</Tag> },
            { key: 'email', label: 'Email', children: d.account.email },
            { key: 'kind', label: 'Account type', children: d.member.account_kind === 'teen' ? 'Teen account (under 18). Parents and guardians lose access on the 18th birthday.' : 'Adult account' },
            { key: 'set', label: 'Enrolled', children: `${formatDate(d.account.created_at)} · ${d.account.enrolled_channel === 'in_person' ? 'In person' : 'Emailed link'}${d.account.enrolled_by_name ? ` · ${d.account.enrolled_by_name}` : ''}` },
            { key: 'seen', label: 'Last sign-in', children: d.account.last_seen_at ? formatDateTime(d.account.last_seen_at) : 'Never' },
            { key: 'lang', label: 'Language', children: d.account.lang === 'es' ? 'Spanish' : 'English' },
            ...(d.account.closed_at ? [{ key: 'closed', label: 'Closed', children: `${formatDate(d.account.closed_at)}${d.account.closed_reason ? ` · ${d.account.closed_reason}` : ''}` }] : []),
          ]} />
        ) : <Typography.Paragraph type="secondary">{waiting ? `Invitation pending · Expires ${formatDateTime(waiting.expires_at)}` : 'No member website account'}</Typography.Paragraph>}
        {link?.sheet && (
          <Modal open title="Access sheet" onCancel={() => setLink(null)} footer={[<Button key="print" type="primary" onClick={() => window.print()}>Print</Button>]}>
            <div className="ps-sheet">
              <h2>{d.member.name}</h2>
              <p>1. On a phone or computer, go to <strong>{new URL(link.sheet.path, window.location.origin).href}</strong><br />1. En un teléfono o computadora, visite la dirección de arriba.</p>
              <p>2. Type this code: / Escriba este código:</p>
              <p className="ps-sheet-code">{link.sheet.code}</p>
              <p>The code works once, until {formatDateTime(link.expires)}. Keep this paper private.<br />El código sirve una sola vez. Guarde esta hoja en privado.</p>
            </div>
          </Modal>
        )}
        {link && !link.sheet && (
          <Alert type="success" showIcon title={link.kind === 'assisted' ? 'Scan with the member’s own device' : link.emailed && link.texted ? 'Invitation emailed and texted' : link.emailed ? 'Invitation emailed' : link.texted ? 'Invitation texted' : 'Invitation link'} description={<>{link.notTexted && link.notTexted.length > 0 && <><Typography.Text type="danger">Not texted. {link.notTexted.join(' ')}</Typography.Text><br /></>}{link.kind === 'assisted' && <><QRCode value={link.url} /><TimeLeft until={link.expires} /></>}<Typography.Text code copyable={{ icon: <CopyOutlined /> }} className="ps-link">{link.url}</Typography.Text><br />One-time link. Expires {formatDateTime(link.expires)}. Shown once.{link.code && <><br />They also need this code. Give it by phone or on paper, never in a text or email:<Typography.Title level={3} copyable>{link.code}</Typography.Title></>}</>} closable onClose={() => setLink(null)} />
        )}
        {d.invites.filter((i) => !i.contact_id).length > 0 && (
          <ul className="ps-list">{d.invites.filter((i) => !i.contact_id).slice(0, 4).map((i) => (
            <li key={i.id}><span>{i.kind === 'assisted' ? 'In person' : i.kind === 'sheet' ? 'Printed sheet' : `Email link: ${i.email ?? 'member'}`} · {formatDateTime(i.created_at)} · {i.created_by_name}</span><span className="ps-actions"><Tag color={i.state === 'waiting' ? 'gold' : i.state === 'used' ? 'green' : 'default'} variant="filled">{{ waiting: 'Pending', used: 'Used', cancelled: 'Canceled', expired: 'Expired' }[i.state]}</Tag>{editable && i.state === 'waiting' && <Button size="small" onClick={() => void run(() => api(`/api/members/${id}/portal/invites/${i.id}/revoke`, { json: {} }), 'Invitation canceled')}>Cancel invitation</Button>}</span></li>
          ))}</ul>
        )}
      </section>

      <section className="l-grid l-g12" aria-label="Family and helpers">
        <header className="ps-head"><Typography.Title level={5}>Family and helpers</Typography.Title></header>
        {d.helpers.length === 0 ? <Typography.Paragraph type="secondary">No helpers</Typography.Paragraph> : (
          <ul className="ps-list">{d.helpers.map((h) => (
            <li key={h.contact.id}>
              <span className="l-grow l-min0"><strong>{h.contact.name}</strong>{h.contact.is_guardian && <Tag variant="filled">Guardian</Tag>}{h.grant && !h.grant.approved_at && <Tag color="gold" variant="filled">Waiting for approval</Tag>}{h.grant?.expired && <Tag color="red" variant="filled">Expired</Tag>}
                <Typography.Text type="secondary" className="ps-block">{h.grant ? `Access: ${h.grant.scopes.map((s) => SCOPES[s] ?? s).join(', ') || 'None'} · ${BASES[h.grant.basis] ?? OLD_BASES[h.grant.basis] ?? h.grant.basis}${h.grant.expires_on ? ` · ${h.grant.expired ? 'Ended' : 'Ends'} ${formatDate(h.grant.expires_on)}` : ''}${h.grant.has_account ? '' : ' · No sign-in'}` : 'No access'}</Typography.Text>
                {h.grant && <Typography.Text type="secondary" className="ps-block">{h.grant.episodes.length ? `Episodes: ${h.grant.episodes.map((e) => d.episodes.find((x) => x.id === e)?.number ?? '').join(', ')}` : 'Episodes: all that are not sensitive'}{h.grant.checked_by_name ? ` · Proof checked by ${h.grant.checked_by_name}` : ''}{h.grant.approved_by_name ? ` · Approved by ${h.grant.approved_by_name}` : ''}</Typography.Text>}
                {h.ceiling.length === 0 && <Typography.Text type="secondary" className="ps-block">Access can be granted after their permissions are selected on their record.</Typography.Text>}
                {h.grant?.approved_at && !h.grant.expired && h.grant.working_scopes.length < h.grant.scopes.length && <Typography.Text type="warning" className="ps-block">Paused: {h.grant.scopes.filter((s) => !h.grant!.working_scopes.includes(s)).map((s) => SCOPES[s] ?? s).join(', ')} (safety hold, member-only consent, or authority on record)</Typography.Text>}
              </span>
              {editable && (
                <span className="ps-actions">
                  {h.grant?.can_approve && <Button data-saves size="small" onClick={() => void run(() => api(`/api/members/${id}/portal/grants/${h.grant!.id}/approve`, { json: {} }), 'Approved')}>Approve</Button>}
                  <Button size="small" disabled={h.ceiling.length === 0} onClick={() => open({ kind: 'grant', contactId: h.contact.id, name: h.contact.name, ceiling: h.ceiling, grant: h.grant })}>{h.grant ? 'Edit' : 'Grant access'}</Button>
                  {h.grant && (
                    <Dropdown trigger={['click']} menu={{ items: [
                      { key: 'preview', label: 'Preview', icon: <EyeOutlined />, onClick: () => open({ kind: 'preview', grantId: h.grant!.id, name: h.contact.name }) },
                      ...(h.grant.has_account ? [] : [{ key: 'invite', label: 'Invite', icon: <MailOutlined />, onClick: () => { setLink(null); open({ kind: 'invite', contactId: h.contact.id, name: h.contact.name }); inviteForm.setFieldsValue({ email: h.contact.email }); } }]),
                      ...(h.grant.account_id ? [{ key: 'code', label: 'Give sign-in code', onClick: () => { setCode(null); codeForm.resetFields(); open({ kind: 'code', accountId: h.grant!.account_id!, name: h.contact.name }); } }] : []),
                      { key: 'revoke', label: 'Revoke access', danger: true, onClick: () => open({ kind: 'reason', title: `Revoke ${h.contact.name}’s access`, ok: 'Revoke access', run: (reason) => api(`/api/members/${id}/portal/grants/${h.grant!.id}/revoke`, { json: { reason } }) }) },
                    ] }}><Button size="small" icon={<MoreOutlined />} aria-label={`More for ${h.contact.name}`} /></Dropdown>
                  )}
                </span>
              )}
            </li>
          ))}</ul>
        )}
      </section>

      {d.checkins.length > 0 && <section className="l-grid l-g12" aria-label="Check-ins before visits">
        <Typography.Title level={5}>Check-ins before visits</Typography.Title>
        <ul className="ps-list">{d.checkins.map((c) => <li key={`${c.visit}:${c.step}`}><span><Typography.Text strong>{CHECK_STEPS[c.step]}</Typography.Text><Typography.Text type={c.ok ? 'secondary' : 'warning'} className="ps-block">{c.ok ? 'No change' : `Changed: ${c.note}`} · {c.proxy ? `Entered by proxy: ${c.by}` : c.assisted ? `Staff-assisted: ${c.by}` : c.by} · {formatDateTime(c.at)}</Typography.Text></span></li>)}</ul>
      </section>}
      <section className="l-grid l-g12" aria-label="To do">
        {d.change && (
          <div className="ps-change" role="group" aria-label="New contact details">
            <Typography.Text strong>New contact details from the member, not verified</Typography.Text>
            <ul className="ps-reasons">{d.change.fields.map((f) => <li key={f.field}>{f.label}: {f.sent ?? 'Removed'} <Typography.Text type="secondary">(on file: {f.now ?? 'Not recorded'})</Typography.Text></li>)}</ul>
            {editable && <span className="ps-actions"><Button size="small" onClick={() => void review(d.change!.id)}>Review</Button></span>}
          </div>
        )}
        <header className="ps-head"><Typography.Title level={5}>To do</Typography.Title>{editable && <Button onClick={() => open({ kind: 'todo' })}>New to-do</Button>}</header>
        {d.todos.some((t) => t.status === 'reported') && <Typography.Paragraph type="secondary">Answers marked pending review are what the member reported. They are not verified.</Typography.Paragraph>}
        {!d.todo_notice.sent && d.todos.some((t) => ['open', 'returned'].includes(t.status)) && <details className="ps-why"><summary>No text or email reaches this member. Why</summary><Reasons list={d.todo_notice.reasons} /></details>}
        {d.todos.length === 0 ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No to-dos" /> : (
          <ul className="ps-list">{d.todos.filter((t) => canceled || t.status !== 'cancelled').slice(0, 30).map((t) => (
            <li key={t.id}>
              <span className="l-grow l-min0"><strong>{t.title}</strong> <Tag color={TODO_STATUS[t.status]?.color ?? 'default'} variant="filled">{TODO_STATUS[t.status]?.label ?? t.status}</Tag>
                <Typography.Text type="secondary" className="ps-block">{KINDS[t.kind] ?? t.kind}{t.question ? ` · ${t.question}` : ''}{t.due_on ? ` · Due ${formatDate(t.due_on)}` : ''} · {t.created_by_name} · {formatDate(t.created_at)}</Typography.Text>
                {t.response && <Typography.Text className="ps-block ps-answer">{said(t)}: {todoAnswer(t)}{t.response.file?.document_id && <> · <Link to={`/o/document/${t.response.file.document_id}`}>Open file</Link></>}</Typography.Text>}
                {t.notice && ['open', 'returned'].includes(t.status) && t.notice.sent !== d.todo_notice.sent && <Typography.Text type={t.notice.sent ? 'secondary' : 'warning'} className="ps-block">{t.notice.sent ? `Told by ${t.notice.channel === 'sms' ? 'text' : 'email'}. ${t.notice.reasons[0] ?? ''}` : 'Not told by text or email.'}</Typography.Text>}
                {['open', 'returned'].includes(t.status) && t.notice?.helpers?.map((h) => <Typography.Text key={h.name} type={h.sent ? 'secondary' : 'warning'} className="ps-block">{h.sent ? `${h.name} (helper) was told.` : `${h.name} (helper) was not told: ${h.reasons[0]}`}</Typography.Text>)}
                {t.status === 'call_requested' && t.call_requested_at && <Typography.Text type="warning" className="ps-block">Asked for a call {formatDateTime(t.call_requested_at)}</Typography.Text>}
              </span>
              {editable && (
                <span className="ps-actions">
                  {t.status === 'reported' && <Button size="small" onClick={() => void review(t.id)}>Review</Button>}
                  {['open', 'returned', 'call_requested'].includes(t.status) && <Button size="small" onClick={() => open({ kind: 'answer', todo: t })}>Complete with member</Button>}
                  {['open', 'returned', 'call_requested'].includes(t.status) && <Dropdown trigger={['click']} menu={{ items: [
                    ...(t.status === 'call_requested' ? [{ key: 'reopen', label: 'Reopen', onClick: () => void act(t.id, 'reopen', 'Reopened') }] : []),
                    { key: 'cancel', label: 'Cancel to-do', danger: true, onClick: () => open({ kind: 'reason', title: 'Cancel to-do', ok: 'Cancel to-do', run: (reason) => api(`/api/members/${id}/portal/todos/${t.id}/action`, { json: { action: 'cancel', reason } }) }) },
                  ] }}><Button size="small" icon={<MoreOutlined />} aria-label={`More for ${t.title}`} /></Dropdown>}
                </span>
              )}
            </li>
          ))}</ul>
        )}
        {/* Canceled ones are history: they stand aside until asked for. */}
        {d.todos.some((t) => t.status === 'cancelled') && <Button type="link" onClick={() => setCanceled(!canceled)}>{canceled ? 'Hide canceled' : `Show canceled (${d.todos.filter((t) => t.status === 'cancelled').length})`}</Button>}
      </section>

      <SharedDocuments memberId={id} canEdit={editable} />
      <AccessChecks memberId={id} parts={SCOPES} />
      {can('conversation.view') && d.reads_content && <section className="l-grid l-g12" aria-label="Messages">
        <header className="ps-head"><Typography.Title level={5}>Messages</Typography.Title><Button onClick={() => { setReply(''); open({ kind: 'thread', thread: 'member', name: d.member.name }); }}>Open messages</Button></header>
        {d.threads.length === 0 ? <Typography.Paragraph type="secondary">No messages</Typography.Paragraph> : (
          <ul className="ps-list">{d.threads.map((t) => {
            const name = t.name;
            return <li key={t.thread}><span><strong>{name}</strong>{t.thread !== 'member' ? ' (helper)' : ''} · {t.total} {t.total === 1 ? 'message' : 'messages'} · Last {formatDateTime(t.last_at)}</span><span className="ps-actions">{t.unread > 0 && <Tag color="red" variant="filled">{t.unread} unread</Tag>}<Button size="small" onClick={() => { setReply(''); open({ kind: 'thread', thread: t.thread, name }); }}>Open</Button></span></li>;
          })}</ul>
        )}
      </section>}

      <ReviewDialog item={reviewing} onClose={() => setReviewing(null)} onDone={() => void refresh()} />
      <Modal open={dialog?.kind === 'invite'} title={dialog?.kind === 'invite' ? `Invite ${dialog.name}` : ''} okText="Create invitation" confirmLoading={busy} onCancel={() => setDialog(null)} destroyOnHidden
        onOk={() => void inviteForm.validateFields().then(async (values: { kind: 'link' | 'assisted' | 'sheet'; email?: string; identity_method?: string; send?: boolean; text?: boolean }) => {
          const result = await run(() => api<{ url: string; emailed: boolean; texted?: boolean; not_texted?: string[]; expires_at: string; kind: string; code?: string | null; sheet?: { path: string; code: string } | null }>(`/api/members/${id}/portal/invites`, { json: { kind: values.kind, email: values.email?.trim() || null, identity_method: values.identity_method, contact_id: (dialog as { contactId?: string }).contactId ?? null, send: values.kind === 'link' && values.send !== false } }), 'Invitation created');
          if (result) setLink({ sheet: (result as { sheet?: { path: string; code: string } | null }).sheet, code: (result as { code?: string | null }).code, url: (result as { url: string }).url, emailed: (result as { emailed: boolean }).emailed, texted: (result as { texted?: boolean }).texted, notTexted: (result as { not_texted?: string[] }).not_texted, expires: (result as { expires_at: string }).expires_at, kind: values.kind });
        })}>
        {problem && <Alert className="l-mb12" type="error" showIcon title={problem} />}
        <Form form={inviteForm} layout="vertical" requiredMark="optional" initialValues={{ kind: 'link', email: d.member.email ?? '', send: true }}>
          <Form.Item name="kind" label="Method" required>
            <Radio.Group className="l-grid l-g8" options={[{ value: 'link', label: 'Email link' }, { value: 'assisted', label: 'In person, after verifying identity' }, { value: 'sheet', label: 'Printed sheet, after verifying identity' }]} />
          </Form.Item>
          <Form.Item name="identity_method" label="Identity verification" rules={[{ required: true, message: 'Identity verification is required.' }]}><Select options={Object.entries(METHODS).map(([value, label]) => ({ value, label }))} /></Form.Item>
          <Form.Item noStyle shouldUpdate={(a, b) => a.kind !== b.kind}>
            {({ getFieldValue }) => (getFieldValue('kind') === 'link' && (
              <>
                <Form.Item name="email" label="Email" rules={[{ required: true, type: 'email', message: 'Enter a valid email address.' }]} extra="Each person needs their own email."><Input type="email" /></Form.Item>
                <Form.Item name="send" valuePropName="checked"><Checkbox>Email link now. The email says only that an account is ready.</Checkbox></Form.Item>
                <Form.Item name="text" valuePropName="checked"><Checkbox>Text link now. Needs their agreement to texts on record.</Checkbox></Form.Item>
              </>
            ))}
          </Form.Item>
        </Form>
      </Modal>

      <Modal open={dialog?.kind === 'code'} title={dialog?.kind === 'code' ? `Sign-in code for ${dialog.name}` : ''} okText="Show code" footer={code ? <Button type="primary" onClick={() => setDialog(null)}>Done</Button> : undefined} confirmLoading={busy} onCancel={() => setDialog(null)} destroyOnHidden
        onOk={() => void codeForm.validateFields().then(async (values: { identity_method: string; danger?: boolean; no_notice?: string }) => {
          // Not through run(): that closes the dialog, and the code has to stay on screen to be read out.
          setBusy(true); setProblem(null);
          try { setCode((await api<{ code: string }>(`/api/members/${id}/portal/recovery-code`, { json: { account_id: (dialog as { accountId: string }).accountId, identity_method: values.identity_method, no_notice: values.danger ? values.no_notice : null } })).code); }
          catch (e) { setProblem((e as Error).message); } finally { setBusy(false); }
        }).catch(() => undefined)}>
        {problem && <Alert className="ss-gap-bottom" type="error" showIcon title={problem} />}
        {code ? (
          <>
            <Typography.Paragraph>Read this code to them. They type it on the new password page, after opening the link in their email. It works for one hour.</Typography.Paragraph>
            <Typography.Title level={3} copyable>{code}</Typography.Title>
          </>
        ) : (
          <Form form={codeForm} layout="vertical" requiredMark="optional">
            <Typography.Paragraph type="secondary">Only after you’ve checked who they are. They need to select “Forgot your password?” first.</Typography.Paragraph>
            <Form.Item name="identity_method" label="Identity verification" rules={[{ required: true, message: 'Identity verification is required.' }]}><Select options={Object.entries(METHODS).filter(([value]) => !d.member.safety_hold || value === 'photo_id').map(([value, label]) => ({ value, label }))} /></Form.Item>
            <Form.Item name="danger" valuePropName="checked" extra="They get a text or email that a code was given."><Checkbox>Do not send this notice. It could put them in danger.</Checkbox></Form.Item>
            {danger && <Form.Item name="no_notice" label="Reason" rules={[{ required: true, whitespace: true, message: 'Reason is required.' }]}><Input maxLength={500} /></Form.Item>}
          </Form>
        )}
      </Modal>

      <Modal open={dialog?.kind === 'grant'} title={dialog?.kind === 'grant' ? `Access for ${dialog.name}` : ''} okText="Save" confirmLoading={busy} onCancel={() => setDialog(null)} destroyOnHidden
        onOk={() => void grantForm.validateFields().then(async (values: { scopes: string[]; basis: string; expires_on?: Dayjs | null; episodes?: string[]; proof?: string }) => {
          const g = dialog as { contactId: string; grant: { id: string } | null };
          const body = { contact_id: g.contactId, scopes: values.scopes, basis: values.basis, expires_on: values.expires_on ? values.expires_on.format('YYYY-MM-DD') : null, episodes: values.episodes ?? [], proof: values.proof?.trim() || null };
          const saved = await run(() => (g.grant ? api(`/api/members/${id}/portal/grants/${g.grant.id}`, { method: 'PUT', json: body }) : api(`/api/members/${id}/portal/grants`, { json: body })), 'Saved') as { note: string | null; waiting: boolean } | null;
          if (saved?.note) void message.info(saved.note, 8);
          if (saved?.waiting) void message.info('Another person approves it before the helper sees anything.', 8);
        })}>
        {problem && <Alert className="l-mb12" type="error" showIcon title={problem} />}
        {dialog?.kind === 'grant' && (
          <Form form={grantForm} layout="vertical" requiredMark="optional" initialValues={{ scopes: dialog.grant?.scopes ?? [], basis: dialog.grant?.basis ?? 'member_choice', episodes: dialog.grant?.episodes ?? [], proof: dialog.grant?.proof ?? '', expires_on: dialog.grant?.expires_on ? dayjs(dialog.grant.expires_on) : null }}>
            {/* The usual levels, as starting points: what is ticked below is what is saved (PORT-054). */}
            <div className="ps-actions">{PRESETS.map(([label, scopes]) => <Button key={label} size="small" onClick={() => grantForm.setFieldValue('scopes', scopes.filter((s) => dialog.ceiling.includes(s)))}>{label}</Button>)}</div>
            <Form.Item name="scopes" label="Access" required extra="Helpers never see the member’s own messages or items the member marked private.">
              <Checkbox.Group className="l-grid l-g8" options={dialog.ceiling.map((s) => ({ value: s, label: SCOPES[s] ?? s }))} />
            </Form.Item>
            <Form.Item name="basis" label="Basis" rules={[{ required: true, message: 'Basis is required.' }]}><Select options={[...Object.entries(BASES), ...(dialog.grant && OLD_BASES[dialog.grant.basis] ? Object.entries(OLD_BASES) : [])].map(([value, label]) => ({ value, label }))} /></Form.Item>
            <Form.Item noStyle shouldUpdate={(a, b) => a.basis !== b.basis}>
              {({ getFieldValue }) => {
                const basis = String(getFieldValue('basis') ?? '');
                return <Form.Item name="proof" label="What did you check?" rules={basis === 'member_choice' ? [] : [{ required: true, whitespace: true, message: 'Describe what you checked.' }]} extra={basis === 'member_choice' ? 'The member’s signed release naming this person has to be on file.' : d.settings.proof_policy[basis] ? `Your agency accepts: ${d.settings.proof_policy[basis]}` : 'For example a court order, a birth certificate or a conservatorship letter.'}><Input.TextArea autoSize={{ minRows: 2, maxRows: 4 }} maxLength={1000} /></Form.Item>;
              }}
            </Form.Item>
            <Form.Item name="expires_on" label="Expiration date" rules={[{ required: true, message: 'Expiration date is required.' }]}><DatePicker format={dateFormats('MMM D, YYYY')} disabledDate={(x) => !x.isAfter(agencyDay(), 'day')} className="ss-full" /></Form.Item>
            {d.episodes.length > 0 && <Form.Item name="episodes" label="Episodes" extra="None chosen: every Episode that is not sensitive."><Select mode="multiple" allowClear showSearch={{ optionFilterProp: 'label' }} placeholder="All that are not sensitive" options={d.episodes.map((e) => ({ value: e.id, disabled: e.never, label: [e.number, e.program, e.sensitive ? 'sensitive' : null].filter(Boolean).join(' · ') }))} /></Form.Item>}
          </Form>
        )}
      </Modal>

      <Modal open={dialog?.kind === 'todo'} title="New to-do" okText="Send" confirmLoading={busy} onCancel={() => setDialog(null)} destroyOnHidden
        onOk={() => void todoForm.validateFields().then((values: { kind: string; title: string; question?: string; detail?: string; due_on?: Dayjs | null; only_member?: boolean; template_id?: string; episode_id?: string; fact?: string }) => run(() => api(`/api/members/${id}/portal/todos`, { json: { task_id: dialog?.kind === 'todo' ? dialog.task?.id ?? null : null, kind: values.kind, title: values.title, question: values.question || null, detail: values.detail || null, due_on: values.due_on ? values.due_on.format('YYYY-MM-DD') : null, only_member: values.only_member === true, template_id: values.template_id && !values.template_id.startsWith('std:') ? values.template_id : null, episode_id: values.episode_id ?? null, fact: values.kind === 'confirm' ? values.fact ?? null : null } }), 'Sent'))}>
        {problem && <Alert className="l-mb12" type="error" showIcon title={problem} />}
        <Form form={todoForm} layout="vertical" requiredMark="optional" initialValues={{ kind: 'answer' }}>
          {dialog?.kind === 'todo' && dialog.task && <Typography.Paragraph type="secondary">From the task: {dialog.task.subject}</Typography.Paragraph>}
          {(d.todo_templates.length > 0 || d.todo_templates_only) && <Form.Item name="template_id" label="Template" rules={d.todo_templates_only ? [{ required: true, message: 'Template is required.' }] : undefined}><Select allowClear showSearch={{ optionFilterProp: 'label' }} placeholder="Select template" options={d.todo_templates.map((x) => ({ value: x.id, label: d.member.reads_spanish && !x.spanish ? `${x.name} · English only` : x.name }))} onChange={(pick?: string) => { const x = d.todo_templates.find((y) => y.id === pick); if (x) todoForm.setFieldsValue({ ...(x.due_days ? { due_on: agencyDay().add(x.due_days, 'day') } : {}), kind: x.todo_kind, title: x.title, ...(x.todo_kind && ASKS[x.todo_kind] ? { question: x.body, detail: x.detail ?? undefined } : { question: undefined, detail: x.body }) }); }} /></Form.Item>}
          {d.member.reads_spanish && <Form.Item noStyle shouldUpdate>{() => { const v = todoForm.getFieldsValue() as { template_id?: string; kind?: string; title?: string; question?: string; detail?: string }; const x = d.todo_templates.find((y) => y.id === v.template_id); const asks = Boolean(ASKS[v.kind ?? '']); const same = x?.spanish && v.kind === x.todo_kind && v.title === x.title && (asks ? v.question === x.body && (v.detail ?? '') === (x.detail ?? '') : v.detail === x.body); return same ? null : <Alert className="l-mb12" type="warning" showIcon title="The member reads Spanish. This to-do will show in English." />; }}</Form.Item>}
          <Form.Item name="kind" label="Type" required><Select disabled={d.todo_templates_only} options={Object.entries(KINDS).map(([value, label]) => ({ value, label }))} /></Form.Item>
          <Form.Item name="title" label="Title" extra="Do not include a diagnosis or service name. The title can show on a lock screen." rules={[{ required: true, whitespace: true, message: 'Title is required.' }]}><Input maxLength={160} readOnly={d.todo_templates_only} /></Form.Item>
          <Form.Item noStyle shouldUpdate={(a, b) => a.kind !== b.kind}>
            {({ getFieldValue }) => (
              <>
                {ASKS[getFieldValue('kind')] && <Form.Item name="question" label={ASKS[getFieldValue('kind')]} rules={[{ required: true, whitespace: true, message: `${ASKS[getFieldValue('kind')]} is required.` }]}><Input.TextArea autoSize={{ minRows: 2 }} maxLength={1000} /></Form.Item>}
                <Form.Item name="detail" label={getFieldValue('kind') === 'review' ? 'Text to read' : 'Details'} rules={getFieldValue('kind') === 'review' ? [{ required: true, whitespace: true, message: 'Text to read is required.' }] : undefined}><Input.TextArea autoSize={{ minRows: 2 }} maxLength={2000} /></Form.Item>
              </>
            )}
          </Form.Item>
          {d.facts.length > 0 && <Form.Item noStyle shouldUpdate={(a, b) => a.kind !== b.kind}>{({ getFieldValue }) => (getFieldValue('kind') === 'confirm' ? <Form.Item name="fact" label="Show what is on file" extra="Only a confirmed phone number or email can be shown to the member."><Select allowClear options={d.facts.map((f) => ({ value: f.fact, label: f.value }))} /></Form.Item> : null)}</Form.Item>}
          {d.episodes.some((e) => e.open) && <Form.Item name="episode_id" label="Episode"><Select allowClear options={d.episodes.filter((e) => e.open).map((e) => ({ value: e.id, label: e.label }))} /></Form.Item>}
          <Form.Item name="due_on" label="Due date"><DatePicker format={dateFormats('MMM D, YYYY')} className="ss-full" /></Form.Item>
          <Form.Item noStyle shouldUpdate={(a, b) => a.episode_id !== b.episode_id}>{({ getFieldValue }) => <Form.Item name="only_member" valuePropName="checked" extra={getFieldValue('episode_id') ? 'Only helpers whose access covers this Episode can see it.' : undefined}><Checkbox>Member only (hide from helpers)</Checkbox></Form.Item>}</Form.Item>
          <Form.Item noStyle shouldUpdate>{() => {
            const v = todoForm.getFieldsValue() as { title?: string; question?: string; detail?: string; only_member?: boolean; episode_id?: string; template_id?: string };
            const hidden = Boolean(v.only_member);
            const std = d.todo_templates.find((x) => x.id === v.template_id);
            const es = d.member.reads_spanish && std?.es && v.title === std.title && (v.question ?? '') === (std.es.question ? std.body : '') ? std.es : null;
            return (
              <section className="ps-seen" aria-label="What the member will see">
                <Typography.Text type="secondary">What the member will see</Typography.Text>
                <strong>{es?.title ?? (v.title || 'No title yet')}</strong>
                {(es ? es.detail : v.detail) && <span>{es ? es.detail : v.detail}</span>}
                {(es ? es.question : v.question) && <span>{es ? es.question : v.question}</span>}
                <Typography.Text type="secondary">{hidden ? 'Helpers do not see it.' : 'Helpers who may see to-dos see it too.'}</Typography.Text>
                <Typography.Text type={d.todo_notice.sent ? 'secondary' : 'warning'}>{d.todo_notice.sent ? (d.todo_notice.channel === 'sms' ? `Text message: ${d.todo_notice.words.sms}` : `Email “${d.todo_notice.words.subject}”: ${d.todo_notice.words.email}`) : <>No text or email will be sent:<Reasons list={d.todo_notice.reasons} /></>}</Typography.Text>
              </section>
            );
          }}</Form.Item>
        </Form>
      </Modal>

      <Modal open={dialog?.kind === 'answer'} title="Complete with member" okText="Save" confirmLoading={busy} onCancel={() => setDialog(null)} destroyOnHidden
        onOk={() => void answerForm.validateFields().then((values: { choice?: string; text?: string; method: string; present: string; document_id?: string }) => run(() => api(`/api/members/${id}/portal/todos/${(dialog as { todo: { id: string } }).todo.id}/answer`, { json: { choice: values.choice ?? null, text: values.text?.trim() || null, method: values.method, present: values.present.trim(), document_id: values.document_id ?? null } }), 'Saved'))}>
        {problem && <Alert className="l-mb12" type="error" showIcon title={problem} />}
        {dialog?.kind === 'answer' && (
          <Form form={answerForm} layout="vertical" requiredMark="optional">
            <Typography.Paragraph>{dialog.todo.question ?? dialog.todo.title}</Typography.Paragraph>
            {ANSWERS[dialog.todo.kind] && <Form.Item name="choice" label="Answer" rules={[{ required: true, message: 'Answer is required.' }]}><Radio.Group className="l-grid l-g8" options={ANSWERS[dialog.todo.kind]} /></Form.Item>}
            {dialog.todo.kind !== 'review' && <Form.Item name="text" label="What the member said" rules={dialog.todo.kind === 'answer' ? [{ required: true, whitespace: true, message: 'Enter what the member said.' }] : undefined}><Input.TextArea autoSize={{ minRows: 2 }} maxLength={4000} /></Form.Item>}
            {dialog.todo.kind === 'upload' && <Form.Item name="document_id" label="File" extra="Add the file to the member’s documents first." rules={[{ required: true, message: 'File is required.' }]}><LookupInput object="document" filters={[{ field: 'member_id', op: 'eq', value: id }]} /></Form.Item>}
            <Form.Item name="method" label="How" rules={[{ required: true, message: 'How is required.' }]}><Radio.Group options={[{ value: 'in_person', label: 'In person' }, { value: 'phone', label: 'By phone' }]} /></Form.Item>
            <Form.Item name="present" label="Who was present" rules={[{ required: true, whitespace: true, message: 'Who was present is required.' }]}><Input maxLength={200} /></Form.Item>
          </Form>
        )}
      </Modal>

      <Modal open={dialog?.kind === 'reason'} title={dialog?.kind === 'reason' ? dialog.title : ''} okText={dialog?.kind === 'reason' ? dialog.ok : 'OK'} okButtonProps={{ danger: true }} confirmLoading={busy} onCancel={() => setDialog(null)} destroyOnHidden
        onOk={() => void reasonForm.validateFields().then((values: { reason: string }) => run(() => (dialog as { run: (reason: string) => Promise<unknown> }).run(values.reason.trim()), 'Done'))}>
        {problem && <Alert className="l-mb12" type="error" showIcon title={problem} />}
        <Form form={reasonForm} layout="vertical" requiredMark="optional"><Form.Item name="reason" label="Reason" extra="Saved to the record. Members see the reason only when you return a to-do." rules={[{ required: true, whitespace: true, message: 'Reason is required.' }]}><Input.TextArea autoSize={{ minRows: 2 }} maxLength={500} /></Form.Item></Form>
      </Modal>

      <Modal open={dialog?.kind === 'thread'} title={dialog?.kind === 'thread' ? `Messages with ${dialog.name}` : ''} footer={null} onCancel={() => setDialog(null)} destroyOnHidden width={640}>
        {problem && <Alert className="l-mb12" type="error" showIcon title={problem} />}
        {thread.isLoading ? <Skeleton active /> : (
          <>
            {messages.length === 0 ? <Typography.Paragraph type="secondary">No messages</Typography.Paragraph> : (
              <ol className="ps-thread">{messages.map((m) => <li key={m.id} className={m.direction === 'out' ? 'is-out' : 'is-in'}><div className="ps-bubble">{m.body}{m.files.map((f) => <div key={f.id}><a href={fileUrl(f.id)} target="_blank" rel="noreferrer"><PaperClipOutlined /> {f.name}</a></div>)}</div><Typography.Text type="secondary" className="l-tiny">{m.author_name} · {formatDateTime(m.created_at)}{m.direction === 'out' ? (m.read_at ? ` · Read ${formatDateTime(m.read_at)}` : ' · Not read') : ''}</Typography.Text></li>)}</ol>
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
        <Alert className="l-mb12" type="info" showIcon title="Preview only" description="Opening this preview is logged. Nothing here can be answered, sent, or signed." />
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
