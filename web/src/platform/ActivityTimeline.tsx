import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Form, Input, Segmented, Skeleton, Tooltip } from 'antd';
import { useState } from 'react';
import { api } from '../lib/api';
import { formatDate, formatDateTime, fromNow } from '../lib/format';
import { useMeta } from '../lib/meta';
import { ContactDialog } from '../modules/members/ContactDialog';
import { DateInput } from './FieldInput';
import { Icon, type IconName } from '../ui/Icon';
import { Status } from '../ui/Page';

interface Entry { id: string; type: string; subject: string | null; body: string | null; pinned: boolean; occurred_at: string; user_id: string | null; user_name: string | null; meta: Record<string, unknown> }

const TYPES: Array<{ value: string; label: string; icon: IconName; verb: string; log?: string }> = [
  { value: 'note', label: 'Note', icon: 'note', verb: 'wrote a note' },
  { value: 'call', label: 'Call', icon: 'phone', verb: 'logged a call', log: 'Log a call' },
  { value: 'email', label: 'Email', icon: 'mail', verb: 'logged an email', log: 'Log an email' },
  { value: 'sms', label: 'Text', icon: 'chat', verb: 'logged a text message', log: 'Log a text' },
  { value: 'meeting', label: 'Meeting', icon: 'group', verb: 'logged a meeting', log: 'Log a meeting' },
];

/** One icon per kind of related record, so the list can be scanned. */
const RELATED_ICON: Record<string, IconName> = {
  task: 'tasks', consent: 'shield', note: 'note', eligibility_check: 'shield', outreach_attempt: 'phone', assignment: 'person', authorization: 'assessment', referral_out: 'referrals', signature_request: 'signature',
  form_response: 'assessment', care_plan: 'assessment', transition_event: 'swap', calendar_event: 'calendar', service_line: 'billing', claim: 'billing', document: 'file',
};
/** How many stand in the column before "Show all". */
const FIRST = 8;
/** A date a server text carries is written as every other date; a file keeps its own name. */
const plain = (text: unknown) => String(text ?? '').replace(/\b\d{4}-\d{2}-\d{2}\b(?!\.\w{3,4}\b)/g, (d) => formatDate(d));

export function ActivityTimeline({ object, id, canAdd }: { object: string; id: string; canAdd: boolean }) {
  const { meta, option } = useMeta();
  const { message, modal } = App.useApp();
  // On a member, a call, text, email or meeting is a contact attempt: one log, read by the outreach count, clocks and billing.
  const contactLog = object === 'member';
  const [contact, setContact] = useState<string | null>(null);
  const METHOD: Record<string, string> = { call: 'phone', sms: 'text', email: 'email', meeting: 'in_person' };
  const client = useQueryClient();
  const [type, setType] = useState('note'); const [writing, setWriting] = useState(false); const [all, setAll] = useState(false); const [copies, setCopies] = useState(false);
  const [form] = Form.useForm();
  const key = ['activity', object, id];
  const { data, isLoading } = useQuery({ queryKey: key, queryFn: () => api<{ entries: Entry[] }>(`/api/o/${object}/${id}/activity`) });
  const refresh = () => client.invalidateQueries({ queryKey: key });
  const add = useMutation({
    mutationFn: (values: { subject?: string; body?: string; occurredAt?: string }) => api(`/api/o/${object}/${id}/activity`, { json: { type, subject: values.subject || null, body: values.body || null, ...(values.occurredAt ? { occurredAt: values.occurredAt } : {}) } }),
    onSuccess: () => { form.resetFields(); setWriting(false); void refresh(); },
    onError: (e) => message.error(e instanceof Error ? e.message : 'Could not save.'),
  });
  const pin = async (entry: Entry) => { await api(`/api/activity/${entry.id}`, { method: 'PATCH', json: { pinned: !entry.pinned } }); void refresh(); };
  const remove = (entry: Entry) => modal.confirm({ title: 'Delete this entry?', okText: 'Delete', okButtonProps: { danger: true }, onOk: async () => { await api(`/api/activity/${entry.id}`, { method: 'DELETE' }); void refresh(); } });
  const icon = (t: string, kind?: unknown): IconName => (t === 'related' ? RELATED_ICON[String(kind)] ?? 'file' : t === 'stage_change' ? 'swap' : TYPES.find((x) => x.value === t)?.icon ?? 'note');
  // The copies the software files of finished records are one line, at the day of the newest, so that they never push out what people did.
  const every = data?.entries ?? []; const filed = every.filter((e) => e.meta?.auto && !e.pinned); const entries = filed.length > 1 ? every.filter((e) => !filed.includes(e) || e === filed[0]) : every; const shown = all ? entries : entries.slice(0, FIRST);

  return (
    <div className="ss-activity">
      {contact && <ContactDialog memberId={id} method={contact} onClose={() => { setContact(null); void refresh(); }} />}
      {canAdd && !writing && <button type="button" className="at-open" onClick={() => setWriting(true)}>Log a note, call or text<Icon name="edit" /></button>}
      {canAdd && writing && (
        <Form form={form} layout="vertical" className="ss-activity-composer" onFinish={(values) => add.mutate(values)}>
          <Segmented size="small" block value={type} onChange={(value) => setType(String(value))} options={TYPES.map((t) => ({ value: t.value, label: t.label }))} />
          {type !== 'note' && contactLog && (
            <div className="ss-activity-contact">
              <Button type="primary" icon={<Icon name={TYPES.find((t) => t.value === type)!.icon} />} onClick={() => setContact(METHOD[type] ?? 'phone')}>{TYPES.find((t) => t.value === type)?.log}</Button>
            </div>
          )}
          {type !== 'note' && !contactLog && <Form.Item name="subject" className="ss-tight"><Input placeholder="Subject" maxLength={300} /></Form.Item>}
          {(type === 'note' || !contactLog) && (
            <>
              <Form.Item name="body" className="ss-tight" rules={type === 'note' ? [{ required: true, message: 'Note is required.' }] : undefined}>
                <Input.TextArea autoFocus autoSize={{ minRows: 2, maxRows: 10 }} placeholder={type === 'note' ? 'Note' : 'Details'} maxLength={50000} />
              </Form.Item>
              <div className="ss-activity-composer-foot">
                {type !== 'note' ? <Form.Item name="occurredAt" className="ss-tight ss-activity-when"><DateInput showTime /></Form.Item> : <span />}
                <span className="at-do"><Button onClick={() => { form.resetFields(); setWriting(false); }}>Cancel</Button><Button type="primary" htmlType="submit" loading={add.isPending}>Save</Button></span>
              </div>
            </>
          )}
        </Form>
      )}
      {isLoading ? <Skeleton active /> : !entries.length ? <p className="ss-quiet">No activity yet</p> : (
        <ul className="at-list">
          {shown.map((entry) => {
            if (filed.length > 1 && entry === filed[0]) return (
              <li key="filed"><Icon name="file" size={20} /><div>
                <button type="button" className="at-what at-group" aria-expanded={copies} onClick={() => setCopies(!copies)}>{filed.length} documents filed<Icon name={copies ? 'up' : 'down'} size={12} /></button>
                {copies && <ul className="at-copies">{filed.map((e) => <li key={e.id}>{e.meta.link ? <Link to={String(e.meta.link)}>{plain(e.meta.text)}</Link> : plain(e.meta.text)}</li>)}</ul>}
                <div className="at-by">Copies of finished records, last {fromNow(entry.occurred_at)}</div>
              </div></li>
            );
            const m = entry.meta ?? {}; const related = entry.type === 'related'; const attempt = Boolean(m.attempt); const outcome = attempt ? option('outreach_outcome', m.outcome) : null;
            const verb = related ? String(m.verb ?? '') : entry.type === 'stage_change' ? 'changed the status' : m.automatic ? `sent ${entry.type === 'sms' ? 'a text' : 'an email'}` : m.direction === 'in' ? 'received an email' : entry.type === 'form' ? 'received a form' : TYPES.find((t) => t.value === entry.type)?.verb ?? entry.type;
            return (
              <li key={entry.id} className={entry.pinned ? 'is-pinned' : undefined}>
                <Icon name={icon(entry.type, m.kind)} size={20} />
                <div>
                  {related && <div className="at-what">{m.link ? <Link to={String(m.link)}>{plain(m.text)}</Link> : plain(m.text)}{Boolean(m.when) && `, ${formatDateTime(m.when)}`}</div>}
                  {attempt && <div className="at-what"><Status tone={outcome?.color === 'green' ? 'good' : 'none'}>{outcome?.label ?? String(m.outcome)}</Status> <span className="ss-quiet">{[option('outreach_method', m.method)?.label ?? String(m.method), m.minutes ? `${String(m.minutes)} min` : '', m.contact_used ? String(m.contact_used) : '', m.next_attempt_on ? `next attempt ${formatDate(m.next_attempt_on)}` : ''].filter(Boolean).join(', ')}</span></div>}
                  {entry.subject && <div className="at-what">{plain(entry.subject)}</div>}
                  {entry.body && <div className="ss-longtext">{entry.body}</div>}
                  <div className="at-by"><span>{!related || entry.user_name ? `${entry.user_name ?? 'System'} ` : ''}{verb}, <Tooltip title={formatDateTime(entry.occurred_at)}><time dateTime={entry.occurred_at}>{fromNow(entry.occurred_at)}</time></Tooltip></span></div>
                </div>
                {entry.type !== 'stage_change' && !related && !attempt && (
                  <span className="ss-activity-actions">
                    <Button type="text" size="small" aria-label={entry.pinned ? 'Unpin' : 'Pin to top'} icon={<Icon name="pin" on={entry.pinned} />} onClick={() => void pin(entry)} />
                    {entry.user_id === meta.user.id && <Button type="text" size="small" aria-label="Delete entry" icon={<Icon name="trash" />} onClick={() => remove(entry)} />}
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
