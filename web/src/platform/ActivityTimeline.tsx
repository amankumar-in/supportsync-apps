// What happened with a record, newest first, and above it what is planned. Everyone writes notes here; how a contact is logged depends on
// the record: a member's contacts are outreach attempts, a partner's or a lead's go through LogContact.
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Dropdown, Form, Input, Segmented, Select, Skeleton, Tooltip } from 'antd';
import { useState } from 'react';
import { ApiError, api } from '../lib/api';
import { formatDate, formatDateTime, fromNow } from '../lib/format';
import { useMeta } from '../lib/meta';
import { LogContact } from '../modules/crm/LogContact';
import { ContactDialog } from '../modules/members/ContactDialog';
import { DateInput } from './FieldInput';
import { Icon, type IconName } from '../ui/Icon';
import { Nothing, Notice, Status } from '../ui/Page';

interface Entry { id: string; type: string; subject: string | null; body: string | null; pinned: boolean; occurred_at: string; user_id: string | null; user_name: string | null; meta: Record<string, unknown> }
interface Planned { kind: 'task' | 'meeting'; id: string; subject: string; at: string | null; all_day: boolean; overdue: boolean; person: string | null; link: string }

const TYPES: Array<{ value: string; label: string; many: string; icon: IconName; verb: string; log?: string }> = [
  { value: 'note', label: 'Note', many: 'Notes', icon: 'note', verb: 'wrote a note' },
  { value: 'call', label: 'Call', many: 'Calls', icon: 'phone', verb: 'logged a call', log: 'Log a call' },
  { value: 'email', label: 'Email', many: 'Emails', icon: 'mail', verb: 'logged an email', log: 'Log an email' },
  { value: 'sms', label: 'Text', many: 'Texts', icon: 'chat', verb: 'logged a text message', log: 'Log a text' },
  { value: 'meeting', label: 'Meeting', many: 'Meetings', icon: 'group', verb: 'logged a meeting', log: 'Log a meeting' },
  { value: 'visit', label: 'Visit', many: 'Visits', icon: 'visit', verb: 'logged a visit' },
  { value: 'presentation', label: 'Presentation', many: 'Presentations', icon: 'group', verb: 'logged a presentation' },
  { value: 'letter', label: 'Letter', many: 'Letters', icon: 'mail', verb: 'logged a letter' },
  { value: 'fax', label: 'Fax', many: 'Faxes', icon: 'file', verb: 'logged a fax' },
];
/** Record types whose contacts are logged with an outcome and a next step. */
const CRM = ['lead', 'contact', 'organization', 'opportunity'];
/** One icon per kind of related record, so the list can be scanned. */
const RELATED_ICON: Record<string, IconName> = {
  task: 'tasks', consent: 'shield', note: 'note', eligibility_check: 'shield', outreach_attempt: 'phone', assignment: 'person', authorization: 'assessment', referral_out: 'referrals', signature_request: 'signature',
  form_response: 'assessment', care_plan: 'assessment', transition_event: 'swap', calendar_event: 'calendar', service_line: 'billing', claim: 'billing', document: 'file', message: 'chat',
};
/** How many stand in the column before "Show all". */
const FIRST = 8;
/** A date a server text carries is written as every other date; a file keeps its own name. */
const plain = (text: unknown) => String(text ?? '').replace(/\b\d{4}-\d{2}-\d{2}\b(?!\.\w{3,4}\b)/g, (d) => formatDate(d));
/** What the filter counts an entry as. */
const kindOf = (e: Entry) => (e.type !== 'related' ? e.type : e.meta.kind === 'message' ? (String(e.meta.verb).includes('text') ? 'sms' : 'email') : e.meta.kind === 'calendar_event' ? 'meeting' : String(e.meta.kind));

export function ActivityTimeline({ object, id, canAdd }: { object: string; id: string; canAdd: boolean }) {
  const { meta, option, object: getObject } = useMeta();
  const { message, modal } = App.useApp();
  // On a member, a call, text, email or meeting is a contact attempt: one log, read by the outreach count, clocks and billing.
  const contactLog = object === 'member'; const crm = CRM.includes(object);
  const [contact, setContact] = useState<string | null>(null); const [logging, setLogging] = useState(false);
  const METHOD: Record<string, string> = { call: 'phone', sms: 'text', email: 'email', meeting: 'in_person' };
  const client = useQueryClient();
  const [type, setType] = useState('note'); const [writing, setWriting] = useState(false); const [all, setAll] = useState(false); const [copies, setCopies] = useState(false);
  const [only, setOnly] = useState<string | null>(null); const [find, setFind] = useState(''); const [editing, setEditing] = useState<Entry | null>(null); const [problem, setProblem] = useState<{ text: string; hold: boolean } | null>(null);
  const [form] = Form.useForm();
  const key = ['activity', object, id];
  const { data, isLoading, error, refetch } = useQuery({ queryKey: key, queryFn: () => api<{ entries: Entry[]; upcoming?: Planned[] }>(`/api/o/${object}/${id}/activity`) });
  const refresh = () => client.invalidateQueries({ queryKey: key });
  const failed = (e: unknown) => setProblem({ text: e instanceof Error ? e.message : 'Could not save.', hold: e instanceof ApiError && e.fields.some((f) => f.path === 'body') && /privacy officer/.test(e.message) });
  const add = useMutation({
    mutationFn: (values: { subject?: string; body?: string; occurredAt?: string; hold?: boolean }) => api(`/api/o/${object}/${id}/activity`, { json: { type, subject: values.subject || null, body: values.body || null, ...(values.occurredAt ? { occurredAt: values.occurredAt } : {}), ...(values.hold ? { hold: true } : {}) } }),
    onSuccess: () => { form.resetFields(); setWriting(false); setProblem(null); void refresh(); },
    onError: failed,
  });
  const change = async (entry: Entry, json: object, said?: string) => { try { await api(`/api/activity/${entry.id}`, { method: 'PATCH', json }); setEditing(null); if (said) message.success(said); void refresh(); } catch (e) { message.error(e instanceof Error ? e.message : 'Could not save.'); } };
  const decide = async (entry: Entry, decision: 'keep' | 'remove') => { try { await api('/api/actions/review_partner_note', { json: { entry_id: entry.id, decision } }); message.success(decision === 'keep' ? 'Note kept' : 'Note removed'); void refresh(); } catch (e) { message.error(e instanceof Error ? e.message : 'Could not save.'); } };
  const remove = (entry: Entry) => modal.confirm({ title: 'Delete this entry?', okText: 'Delete entry', okButtonProps: { danger: true }, onOk: async () => { await api(`/api/activity/${entry.id}`, { method: 'DELETE' }); void refresh(); } });
  const icon = (t: string, kind?: unknown): IconName => (t === 'related' ? RELATED_ICON[String(kind)] ?? 'file' : t === 'stage_change' ? 'swap' : TYPES.find((x) => x.value === t)?.icon ?? 'note');
  // The copies the software files of finished records are one line, at the day of the newest, so that they never push out what people did.
  const got = data?.entries ?? []; const kinds = [...new Set(got.map(kindOf))]; const words = find.trim().toLowerCase();
  const kindLabel = (k: string) => (k === 'stage_change' ? 'Stage changes' : TYPES.find((t) => t.value === k)?.many ?? getObject(k)?.plural ?? (k === 'form' ? 'Forms' : k));
  const every = got.filter((e) => (!only || kindOf(e) === only) && (!words || [e.subject, e.body, e.user_name, e.meta?.text, e.meta?.from].some((x) => String(x ?? '').toLowerCase().includes(words))));
  const filed = every.filter((e) => e.meta?.auto && !e.pinned); const entries = filed.length > 1 ? every.filter((e) => !filed.includes(e) || e === filed[0]) : every; const shown = all ? entries : entries.slice(0, FIRST);
  const save = (hold?: boolean) => void form.validateFields().then((values) => add.mutate({ ...values, hold })).catch(() => undefined);
  const types = TYPES.slice(0, 5);

  return (
    <div className="ss-activity">
      {contact && <ContactDialog memberId={id} method={contact} onClose={() => { setContact(null); void refresh(); }} />}
      {logging && <LogContact object={object} id={id} onClose={(saved) => { setLogging(false); if (saved) void refresh(); }} />}
      {canAdd && !writing && (crm
        ? <div className="at-start"><button type="button" className="at-open" onClick={() => setWriting(true)}>Write a note<Icon name="edit" /></button><Button icon={<Icon name="phone" />} onClick={() => setLogging(true)}>Log contact</Button></div>
        : <button type="button" className="at-open" onClick={() => setWriting(true)}>Log a note, call or text<Icon name="edit" /></button>)}
      {canAdd && writing && (
        <Form form={form} layout="vertical" className="ss-activity-composer" onFinish={() => save()}>
          <Notice of={[problem && { tone: 'bad', title: problem.text, action: problem.hold && <Button size="small" onClick={() => save(true)}>Ask privacy officer</Button> }]} />
          {!crm && <Segmented size="small" block value={type} onChange={(value) => setType(String(value))} options={types.map((t) => ({ value: t.value, label: t.label }))} />}
          {type !== 'note' && contactLog && (
            <div className="ss-activity-contact">
              <Button type="primary" icon={<Icon name={TYPES.find((t) => t.value === type)!.icon} />} onClick={() => setContact(METHOD[type] ?? 'phone')}>{TYPES.find((t) => t.value === type)?.log}</Button>
            </div>
          )}
          {type !== 'note' && !contactLog && <Form.Item name="subject" className="ss-tight"><Input placeholder="Subject" maxLength={300} /></Form.Item>}
          {(type === 'note' || !contactLog) && (
            <>
              <Form.Item name="body" className="ss-tight" extra={crm && object !== 'lead' ? 'Leave out member details' : undefined} rules={type === 'note' ? [{ required: true, message: 'Note is required.' }] : undefined}>
                <Input.TextArea autoFocus autoSize={{ minRows: 2, maxRows: 10 }} aria-label={type === 'note' ? 'Note' : 'Details'} placeholder={type === 'note' ? 'Note' : 'Details'} maxLength={50000} />
              </Form.Item>
              <div className="ss-activity-composer-foot">
                {type !== 'note' ? <Form.Item name="occurredAt" className="ss-tight ss-activity-when"><DateInput showTime /></Form.Item> : <span />}
                <span className="at-do"><Button onClick={() => { form.resetFields(); setWriting(false); setProblem(null); }}>Cancel</Button><Button type="primary" htmlType="submit" loading={add.isPending}>{type === 'note' ? 'Save note' : 'Save'}</Button></span>
              </div>
            </>
          )}
        </Form>
      )}
      {(data?.upcoming?.length ?? 0) > 0 && (
        <section className="at-planned" aria-label="Planned">
          <h3>Planned</h3>
          <ul>{data!.upcoming!.map((p) => (
            <li key={p.id}><Icon name={p.kind === 'task' ? 'tasks' : 'calendar'} size={20} /><div>
              <div className="at-what"><Link to={p.link}>{plain(p.subject)}</Link></div>
              <div className={p.overdue ? 'at-by is-late' : 'at-by'}>{p.overdue && <Icon name="warning" size={12} />}{[p.overdue ? 'Overdue' : null, p.at ? (p.all_day ? formatDate(p.at) : formatDateTime(p.at)) : 'No date', p.person].filter(Boolean).join(', ')}</div>
            </div></li>
          ))}</ul>
        </section>
      )}
      {got.length > FIRST && (
        <div className="at-find">
          <Input allowClear prefix={<Icon name="search" />} aria-label="Search activity" placeholder="Search" value={find} onChange={(e) => setFind(e.target.value)} />
          {kinds.length > 1 && <Select aria-label="Show" value={only ?? ''} onChange={(v) => setOnly(v || null)} showSearch={false} popupMatchSelectWidth={false} options={[{ value: '', label: 'All' }, ...kinds.map((k) => ({ value: k, label: kindLabel(k) }))]} />}
        </div>
      )}
      {isLoading ? <Skeleton active /> : error ? <Nothing title="Activity could not load" action={<Button onClick={() => void refetch()}>Try again</Button>} /> : !entries.length ? <p className="ss-quiet">{got.length ? 'Nothing found' : 'No activity yet'}</p> : (
        <ul className="at-list">
          {shown.map((entry) => {
            if (filed.length > 1 && entry === filed[0]) return (
              <li key="filed"><Icon name="file" size={20} /><div>
                <button type="button" className="at-what at-group" aria-expanded={copies} onClick={() => setCopies(!copies)}>{filed.length} documents filed<Icon name={copies ? 'up' : 'down'} size={12} /></button>
                {copies && <ul className="at-copies">{filed.map((e) => <li key={e.id}>{e.meta.link ? <Link to={String(e.meta.link)}>{plain(e.meta.text)}</Link> : plain(e.meta.text)}</li>)}</ul>}
                <div className="at-by">Copies of finished records, last {fromNow(entry.occurred_at)}</div>
              </div></li>
            );
            const m = entry.meta ?? {}; const related = entry.type === 'related'; const attempt = Boolean(m.attempt); const outcome = m.outcome ? option('outreach_outcome', m.outcome) : null;
            const incoming = m.direction === 'in'; const word = TYPES.find((t) => t.value === entry.type);
            const verb = related ? String(m.verb ?? '') : entry.type === 'stage_change' ? 'changed the status' : m.automatic ? `sent ${entry.type === 'sms' ? 'a text' : 'an email'}` : entry.type === 'form' ? 'received a form' : incoming ? `${crm ? 'logged' : 'received'} an incoming ${word?.label.toLowerCase() ?? 'message'}` : word?.verb ?? entry.type;
            const held = Array.isArray(m.held); const mine = entry.user_id === meta.user.id; const free = entry.type !== 'stage_change' && !related && !attempt && !m.elsewhere;
            return (
              <li key={entry.id} className={entry.pinned ? 'is-pinned' : undefined}>
                <Icon name={icon(entry.type, m.kind)} size={20} />
                <div>
                  {related && <div className="at-what">{m.link ? <Link to={String(m.link)}>{plain(m.text)}</Link> : plain(m.text)}{Boolean(m.when) && `, ${formatDateTime(m.when)}`}</div>}
                  {Boolean(m.outcome) && !related && <div className="at-what"><Status tone={outcome?.color === 'green' ? 'good' : 'none'}>{outcome?.label ?? String(m.outcome)}</Status> <span className="ss-quiet">{[m.method ? option('outreach_method', m.method)?.label ?? String(m.method) : '', m.minutes ? `${String(m.minutes)} min` : '', m.contact_used ? String(m.contact_used) : '', m.next_attempt_on || m.next_on ? `next ${attempt ? 'attempt ' : 'step '}${formatDate(m.next_attempt_on ?? m.next_on)}` : ''].filter(Boolean).join(', ')}</span></div>}
                  {entry.subject && <div className="at-what">{plain(entry.subject)}</div>}
                  {editing?.id === entry.id
                    ? <Form layout="vertical" initialValues={{ body: entry.body }} onFinish={(v: { body: string }) => void change(entry, { body: v.body }, 'Entry saved')}><Form.Item name="body" className="ss-tight" rules={[{ required: true, message: 'Write something first.' }]}><Input.TextArea autoFocus aria-label="Edit entry" autoSize={{ minRows: 2, maxRows: 10 }} maxLength={50000} /></Form.Item><span className="at-do at-edit"><Button size="small" onClick={() => setEditing(null)}>Cancel</Button><Button size="small" type="primary" htmlType="submit">Save entry</Button></span></Form>
                    : entry.body && <div className="ss-longtext">{entry.body}</div>}
                  {held && <div className="at-held"><Status tone="warn">With the privacy officer</Status>{Boolean(m.may_clear) && <><Button size="small" onClick={() => void decide(entry, 'keep')}>Keep note</Button><Button size="small" danger onClick={() => void decide(entry, 'remove')}>Remove note</Button></>}</div>}
                  <div className="at-by"><span>{!related || entry.user_name ? `${entry.user_name ?? 'System'} ` : ''}{verb}, <Tooltip title={formatDateTime(entry.occurred_at)}><time dateTime={entry.occurred_at}>{fromNow(entry.occurred_at)}</time></Tooltip></span>{Boolean(m.elsewhere && m.from) && <> on <Link to={String(m.from_link)}>{String(m.from)}</Link></>}</div>
                </div>
                {free && canAdd && (
                  <span className="ss-activity-actions">
                    <Dropdown trigger={['click']} menu={{ items: [
                      { key: 'pin', label: entry.pinned ? 'Unpin' : 'Pin to top', onClick: () => void change(entry, { pinned: !entry.pinned }) },
                      ...(mine && entry.body && !held ? [{ key: 'edit', label: 'Edit', onClick: () => setEditing(entry) }] : []),
                      ...(mine ? [{ type: 'divider' as const }, { key: 'delete', label: 'Delete', danger: true, onClick: () => remove(entry) }] : []),
                    ] }}><Button type="text" size="small" aria-label="More about this entry" icon={<Icon name="more" />} /></Dropdown>
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {entries.length > FIRST && <Button type="link" className="at-all" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${entries.length}`}</Button>}
    </div>
  );
}
