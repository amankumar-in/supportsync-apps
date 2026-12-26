// What happened with a record, newest first, and above it what is planned. Everyone writes notes here; how a contact is logged depends on
// the record: a member's contacts are outreach attempts, a partner's or a lead's go through LogContact.
import { Link } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Badge, Button, Dropdown, Form, Input, Segmented, Select, Skeleton, Tooltip } from 'antd';
import { useEffect, useMemo, useState } from 'react';
import { ApiError, api } from '../lib/api';
import { agencyToday, displayTimeZone, dueWords, formatDate, formatDateTime, fromNow, nearDays } from '../lib/format';
import { useMeta } from '../lib/meta';
import { canKeep, keep } from '../lib/offline';
import { htmlToText, textToHtml } from '../lib/richtext';
import { LogContact } from '../modules/crm/LogContact';
import { Meet } from '../modules/crm/Meet';
import { ContactDialog } from '../modules/members/ContactDialog';
import { DateInput } from './FieldInput';
import { NoteEditor } from './NoteEditor';
import { Edited, Files, resolveNote, type Said, Talk, useNotTold, Versions, Words } from './Talk';
import { Drop } from '../ui/Drop';
import { Icon, type IconName } from '../ui/Icon';
import { Nothing, Notice, Panel, Side, Status } from '../ui/Page';

interface Entry { id: string; type: string; subject: string | null; body: string | null; pinned: boolean; occurred_at: string; user_id: string | null; user_name: string | null; edited_at?: string | null; resolved_at?: string | null; resolved_by_name?: string | null; replies?: Said[]; meta: Record<string, unknown> }
interface Data { entries: Entry[]; upcoming?: Planned[]; more?: boolean; draft?: string | null }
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
  task: 'tasks', consent: 'shield', note: 'note', eligibility_check: 'shield', outreach_attempt: 'phone', assignment: 'person', authorization: 'assessment', referral_out: 'referrals', resource_share: 'referrals', signature_request: 'signature',
  form_response: 'assessment', care_plan: 'assessment', transition_event: 'swap', calendar_event: 'calendar', service_line: 'billing', claim: 'billing', document: 'file', message: 'chat',
};
/** How many stand in the column before "Show all". */
const FIRST = 8;
/** A date a server text carries is written as every other date; a file keeps its own name. */
const plain = (text: unknown) => String(text ?? '').replace(/\b\d{4}-\d{2}-\d{2}\b(?!\.\w{3,4}\b)/g, (d) => formatDate(d));
/** What the filter counts an entry as. */
const kindOf = (e: Entry) => (e.type !== 'related' ? e.type : e.meta.kind === 'message' ? (String(e.meta.verb).includes('text') ? 'sms' : 'email') : e.meta.kind === 'calendar_event' ? 'meeting' : String(e.meta.kind));

/** One conversation by email stands once: what was written first, and the answers under it. */
function Thread({ of }: { of: Entry[] }) {
  const [open, setOpen] = useState(false); const [first, ...rest] = of; const newest = rest.at(-1);
  return (
    <>
      {rest.length > 0 && <button type="button" className="at-group at-replies" aria-expanded={open} onClick={() => setOpen(!open)}>{rest.length} {rest.length === 1 ? 'reply' : 'replies'}<Icon name={open ? 'up' : 'down'} size={12} /></button>}
      {open
        ? <ol className="at-thread">{rest.map((e) => <li key={e.id}><div className="ss-longtext">{plain(e.meta.body ?? e.meta.text)}</div><div className="at-by">{e.user_name ?? (e.meta.incoming ? 'They' : 'System')} {String(e.meta.verb)}, {formatDateTime(e.occurred_at)}</div></li>)}</ol>
        : newest && <div className="at-by">Last: {newest.user_name ?? (newest.meta.incoming ? 'they' : 'System')} {String(newest.meta.verb)}, {fromNow(newest.occurred_at)}</div>}
      {!rest.length && Boolean(first!.meta.body) && <div className="ss-longtext at-clip">{plain(first!.meta.body)}</div>}
    </>
  );
}

/** The agency's day of a planned thing, as the day itself. */
const dayIn = (at: string) => { const m = /^(\d{4}-\d{2}-\d{2})(?:$|T00:00:00)/.exec(at); return m ? m[1]! : new Intl.DateTimeFormat('en-CA', { timeZone: displayTimeZone() }).format(new Date(at)); };
interface Narrow { kind?: string | null; who?: string | null; from?: string | null; to?: string | null }

export function ActivityTimeline({ object, id, canAdd, allTo, frame, only }: { object: string; id: string; canAdd: boolean; /** Where the whole story of this record stands, when the page has it as a tab. */ allTo?: string; /** The part of the page it stands in: its buttons then stand beside the heading Activity. */ frame?: 'side' | 'panel'; /** `planned`: only what is late or next, as a part of its own, and nothing when there is none. `past`: everything but that. */ only?: 'planned' | 'past' }) {
  const { meta, option, object: getObject } = useMeta();
  const { message, modal } = App.useApp();
  // On a member, a call, text, email or meeting is a contact attempt: one log, read by the outreach count, clocks and billing.
  const contactLog = object === 'member'; const crm = CRM.includes(object);
  const [contact, setContact] = useState<string | null>(null); const [logging, setLogging] = useState<'typed' | 'dialed' | null>(null);
  // Dialing this record's number opens the call's outcome beside the call, so it is written down while people talk.
  const canLog = canAdd && (contactLog || crm);
  useEffect(() => {
    if (!canLog) return undefined;
    const dialed = (e: MouseEvent) => { const link = e.target instanceof Element ? e.target.closest<HTMLElement>('a[data-dial]') : null; if (link?.dataset.dial !== id) return; if (contactLog) setContact((was) => was ?? 'phone'); else setLogging((was) => was ?? 'dialed'); };
    document.addEventListener('click', dialed, true); return () => document.removeEventListener('click', dialed, true);
  }, [canLog, contactLog, id]);
  const METHOD: Record<string, string> = { call: 'phone', sms: 'text', email: 'email', meeting: 'in_person' };
  const client = useQueryClient();
  const [type, setType] = useState('note'); const [writing, setWriting] = useState(false); const [all, setAll] = useState(false); const [copies, setCopies] = useState(false);
  const [narrow, setNarrow] = useState<Narrow>({}); const [find, setFind] = useState(''); const [editing, setEditing] = useState<Entry | null>(null); const [problem, setProblem] = useState<{ text: string; hold: boolean } | null>(null);
  const [form] = Form.useForm(); const notTold = useNotTold(); const [versions, setVersions] = useState<string | null>(null);
  const key = ['activity', object, id];
  const set = Object.values(narrow).filter(Boolean).length; const words = find.trim().toLowerCase();
  // Somebody who searches looks through everything, not only through the newest part of a busy record.
  const { data: part, isLoading, error, refetch } = useQuery({ queryKey: key, queryFn: () => api<Data>(`/api/o/${object}/${id}/activity`) });
  const whole = useQuery({ queryKey: [...key, 'all'], queryFn: () => api<Data>(`/api/o/${object}/${id}/activity?all=1`), enabled: Boolean(part?.more && (set || words || all)) }); const data = whole.data ?? part;
  const refresh = () => client.invalidateQueries({ queryKey: key });
  const failed = (e: unknown) => setProblem({ text: e instanceof Error ? e.message : 'Could not save.', hold: e instanceof ApiError && e.fields.some((f) => f.path === 'body') && /privacy officer/.test(e.message) });
  /** Without a signal, an entry of a CRM record goes into the outbox of this device (SCRM-207). False when it cannot, and the error is shown as usual. */
  const keptHere = async (e: unknown, entry: { type: string; subject?: string | null; body?: string | null; occurredAt?: string }) => {
    if (!(e instanceof ApiError) || e.status !== 0 || !canKeep() || !['lead', 'contact', 'organization', 'opportunity'].includes(object) || !['note', 'call', 'email', 'meeting'].includes(entry.type)) return false;
    await keep('activity', { object, record_id: id, ...entry }, entry.subject || (entry.body ?? '').slice(0, 60)); void message.success('Saved on this device. It is sent when you are connected.'); return true;
  };
  const add = useMutation({
    mutationFn: async (values: { subject?: string; body?: string; occurredAt?: string; hold?: boolean }) => api(`/api/o/${object}/${id}/activity`, { json: { type, subject: values.subject || null, body: values.body || null, ...(values.occurredAt ? { occurredAt: values.occurredAt } : {}), ...(values.hold ? { hold: true } : {}) } }).catch(async (e: unknown) => { if (!(await keptHere(e, { type, subject: values.subject || null, body: values.body || null, occurredAt: values.occurredAt }))) throw e; }),
    onSuccess: () => { form.resetFields(); setWriting(false); setProblem(null); void refresh(); },
    onError: failed,
  });
  const change = async (entry: Entry, json: object) => { try { await api(`/api/activity/${entry.id}`, { method: 'PATCH', json }); void refresh(); } catch (e) { message.error(e instanceof Error ? e.message : 'Could not save.'); } };
  const decide = async (entry: Entry, decision: 'keep' | 'remove') => { try { await api('/api/actions/review_partner_note', { json: { entry_id: entry.id, decision } }); message.success(decision === 'keep' ? 'Note saved' : 'Note removed'); void refresh(); } catch (e) { message.error(e instanceof Error ? e.message : 'Could not save.'); } };
  const failedTo = (e: unknown) => void message.error(e instanceof Error ? e.message : 'Could not save.');
  const remove = (entry: Entry) => modal.confirm({ title: entry.meta?.mail ? 'Don’t log this email?' : entry.subject ? `Delete “${entry.subject}”?` : 'Delete this entry?', content: entry.meta?.mail ? 'It leaves every record it was logged on, and is never logged again.' : 'Its words, replies and reactions leave this record for everybody.', okText: entry.meta?.mail ? 'Remove email' : 'Delete entry', okButtonProps: { danger: true }, onOk: async () => { await api(`/api/activity/${entry.id}`, { method: 'DELETE' }); void refresh(); } });
  const icon = (t: string, kind?: unknown): IconName => (t === 'related' ? RELATED_ICON[String(kind)] ?? 'file' : t === 'stage_change' ? 'swap' : TYPES.find((x) => x.value === t)?.icon ?? 'note');
  // The copies the software files of finished records are one line, at the day of the newest, so that they never push out what people did.
  const got = useMemo(() => data?.entries ?? [], [data]); const kinds = [...new Set(got.map(kindOf))]; const writers = [...new Set(got.map((e) => e.user_name).filter((n): n is string => Boolean(n)))].sort((a, b) => a.localeCompare(b));
  const threads = useMemo(() => { const m = new Map<string, Entry[]>(); for (const e of got) if (e.meta?.thread && e.meta.channel === 'email') m.set(String(e.meta.thread), [e, ...(m.get(String(e.meta.thread)) ?? [])]); return m; }, [got]);
  const day = (at: string) => new Intl.DateTimeFormat('en-CA', { timeZone: meta.agency.timezone }).format(new Date(at));
  const kindLabel = (k: string) => (k === 'stage_change' ? 'Stage changes' : TYPES.find((t) => t.value === k)?.many ?? getObject(k)?.plural ?? (k === 'form' ? 'Forms' : k));
  const hit = got.filter((e) => (!narrow.kind || kindOf(e) === narrow.kind) && (!narrow.who || e.user_name === narrow.who) && (!narrow.from || day(e.occurred_at) >= narrow.from) && (!narrow.to || day(e.occurred_at) <= narrow.to)
    && (!words || [e.subject, e.body, e.user_name, e.meta?.text, e.meta?.from, e.meta?.body, ...((e.meta?.files as Array<{ name: string }> | undefined) ?? []).map((f) => f.name), ...(e.replies ?? []).flatMap((r) => [r.body, r.user_name])].some((x) => String(x ?? '').toLowerCase().includes(words))));
  // An email conversation stands at the place of its newest message that fits.
  const placed = new Set<string>(); const every = hit.filter((e) => { const t = String(e.meta?.thread ?? ''); if (!threads.has(t) || e.meta.channel !== 'email') return true; if (placed.has(t)) return false; placed.add(t); return true; });
  const filed = every.filter((e) => e.meta?.auto && !e.pinned); const entries = filed.length > 1 ? every.filter((e) => !filed.includes(e) || e === filed[0]) : every; const shown = all ? entries : entries.slice(0, FIRST);
  const saveNote = async (note: object, hold?: boolean) => { setProblem(null); try { notTold((await api<{ not_told?: string[] }>(`/api/o/${object}/${id}/activity`, { json: { type: 'note', ...note, ...(hold ? { hold: true } : {}) } })).not_told); } catch (e) { const rich = (note as { rich?: string; body?: string }); if (!(await keptHere(e, { type: 'note', body: rich.rich ? htmlToText(rich.rich) : rich.body }))) { failed(e); throw null; } } setWriting(false); void refresh(); };
  const amend = async (entry: Entry, note: object) => { notTold((await api<{ not_told?: string[] }>(`/api/activity/${entry.id}`, { method: 'PATCH', json: note })).not_told); setEditing(null); message.success('Entry saved'); void refresh(); };
  const cancel = () => { form.resetFields(); setWriting(false); setProblem(null); void refresh(); };
  // What opens the editor is a button beside the heading, never a line that looks like a field. A begun draft says so, with its first words under the heading.
  // One button at the heading on every record: on a member it opens the editor, elsewhere it offers the note, the contact and the meeting.
  const begun = htmlToText(data?.draft);
  const tools = canAdd && !writing && <span className="at-start">{crm
    ? <Meet object={object} recordId={id} onDone={() => void refresh()}>{(more, pick) => <Dropdown trigger={['click']} menu={{ items: [{ key: 'note', label: begun ? 'Continue draft' : 'Note' }, { key: 'contact', label: 'Call or other contact' }, ...more], onClick: ({ key }) => (key === 'note' ? setWriting(true) : key === 'contact' ? setLogging('typed') : pick(key)) }}><Button size="small">Log activity</Button></Dropdown>}</Meet>
    : <Button size="small" icon={contactLog && !begun ? <Icon name="chat" /> : undefined} onClick={() => setWriting(true)}>{begun ? 'Continue draft' : contactLog ? 'Comment for the team' : 'Log activity'}</Button>}</span>;
  const save = (hold?: boolean) => void form.validateFields().then((values) => add.mutate({ ...values, hold })).catch(() => undefined);
  const types = TYPES.slice(0, 5);

  // The circle of an open task finishes it, as in Tasks, and a wrong press can be taken back for a few seconds.
  const finishTask = async (taskId: string, subject: string) => {
    const again = () => { void client.invalidateQueries({ queryKey: ['records', 'task'] }); void client.invalidateQueries({ queryKey: ['tasks'] }); void refresh(); };
    try {
      await api(`/api/o/task/${taskId}`, { method: 'PATCH', json: { status: 'done' } }); again(); const key = `done-${taskId}`;
      const undo = async () => { message.destroy(key); try { await api(`/api/o/task/${taskId}`, { method: 'PATCH', json: { status: 'open' } }); again(); } catch (e) { void message.error(e instanceof Error ? e.message : 'Could not reopen the task.'); } };
      void message.open({ key, type: 'success', duration: 8, content: <span>Completed: {subject} <Button type="link" size="small" onClick={() => void undo()}>Undo</Button></span> });
    } catch (e) { void message.error(e instanceof Error ? e.message : 'Could not save.'); }
  };
  const planned = (data?.upcoming?.length ?? 0) > 0 && (
        <section className="at-planned" aria-label="Planned">
          {only !== 'planned' && <h3>Planned</h3>}
          <ul>{data!.upcoming!.map((p) => (
            <li key={p.id}>{p.kind === 'task' ? <button type="button" className="at-tick" aria-label={`Mark complete: ${plain(p.subject)}`} onClick={() => void finishTask(p.id, plain(p.subject))}><Icon name="todo" size={20} /></button> : <Icon name="calendar" size={20} />}<div>
              <div className="at-what"><Link to={p.link}>{plain(p.subject)}</Link></div>
              <div className={p.overdue ? 'at-by is-late' : 'at-by'}>{p.overdue && <Icon name="warning" size={12} />}{[p.overdue && p.at ? dueWords(dayIn(p.at), agencyToday()).words : p.overdue ? 'Late' : p.at ? nearDays(p.all_day ? formatDate(p.at) : formatDateTime(p.at)) : 'No date', p.person].filter(Boolean).join(', ')}</div>
            </div></li>
          ))}</ul>
        </section>
  );
  if (only === 'planned') return planned ? <Panel title="Late or next" className="at-next">{planned}</Panel> : null;
  const body = (
    <div className="ss-activity">
      {contact && <ContactDialog memberId={id} method={contact} onClose={() => { setContact(null); void refresh(); }} />}
      {versions && <Versions id={versions} noun="note" onClose={() => setVersions(null)} />}
      {logging && <LogContact object={object} id={id} dialed={logging === 'dialed'} onClose={(saved) => { setLogging(null); if (saved) void refresh(); }} />}
      {!frame && tools}
      {canAdd && !writing && begun && <p className="at-draft">{begun}</p>}
      {/* On a member a call, text or meeting is logged with Log contact in the head, the one way to do it: this box only writes the short note for the team. */}
      {canAdd && writing && !crm && !contactLog && <Segmented size="small" block value={type} onChange={(value) => { setType(String(value)); setProblem(null); }} options={types.map((t) => ({ value: t.value, label: t.label }))} />}
      {canAdd && writing && type === 'note' && <NoteEditor object={object} id={id} draft start={data?.draft} okText="Save note" hint={!crm ? undefined : object === 'lead' ? 'Leave out health details' : 'Leave out member details'} problem={problem} onSave={saveNote} onCancel={cancel} />}
      {canAdd && writing && type !== 'note' && (
        <Form form={form} layout="vertical" className="ss-activity-composer" onFinish={() => save()}>
          <Notice of={[problem && { tone: 'bad', title: problem.text, action: problem.hold && <Button size="small" onClick={() => save(true)}>Ask privacy officer</Button> }]} />
          {contactLog && (
            <div className="ss-activity-contact">
              <Button type="primary" icon={<Icon name={TYPES.find((t) => t.value === type)!.icon} />} onClick={() => setContact(METHOD[type] ?? 'phone')}>{TYPES.find((t) => t.value === type)?.log}</Button>
            </div>
          )}
          {!contactLog && <Form.Item name="subject" className="ss-tight"><Input placeholder="Subject" maxLength={300} /></Form.Item>}
          {!contactLog && (
            <>
              <Form.Item name="body" className="ss-tight">
                <Input.TextArea autoSize={{ minRows: 2, maxRows: 10 }} aria-label="Details" placeholder={object === 'lead' ? 'Details. Leave out health details' : 'Details'} maxLength={50000} />
              </Form.Item>
              <div className="ss-activity-composer-foot">
                <Form.Item name="occurredAt" className="ss-tight ss-activity-when"><DateInput showTime /></Form.Item>
                <span className="at-do"><Button onClick={cancel}>Cancel</Button><Button type="primary" htmlType="submit" loading={add.isPending}>Save</Button></span>
              </div>
            </>
          )}
        </Form>
      )}
      {only !== 'past' && planned}
      {(got.length > FIRST || set > 0) && (
        <div className="at-find">
          <Input allowClear prefix={<Icon name="search" />} aria-label="Search activity" placeholder="Search" value={find} onChange={(e) => setFind(e.target.value)} />
          <Drop end title="Filter activity" content={(
            <Form layout="vertical" requiredMark={false} className="at-filter">
              <Form.Item label="Type"><Select allowClear placeholder="All" value={narrow.kind ?? undefined} onChange={(v) => setNarrow({ ...narrow, kind: v ?? null })} showSearch={false} options={kinds.map((k) => ({ value: k, label: kindLabel(k) }))} /></Form.Item>
              <Form.Item label="Staff member"><Select allowClear placeholder="All" value={narrow.who ?? undefined} onChange={(v) => setNarrow({ ...narrow, who: v ?? null })} showSearch={writers.length > 7} options={writers.map((w) => ({ value: w, label: w }))} /></Form.Item>
              <Form.Item label="From"><DateInput value={narrow.from ?? undefined} onChange={(v) => setNarrow({ ...narrow, from: (v as string | null) ?? null })} /></Form.Item>
              <Form.Item label="To"><DateInput value={narrow.to ?? undefined} onChange={(v) => setNarrow({ ...narrow, to: (v as string | null) ?? null })} /></Form.Item>
              <Button disabled={!set} onClick={() => setNarrow({})}>Clear filters</Button>
            </Form>
          )}><Button icon={<Icon name="filter" />} aria-label={set ? `Filter activity, ${set} set` : 'Filter activity'}>{set > 0 && <Badge count={set} size="small" color="var(--ant-color-primary)" />}</Button></Drop>
        </div>
      )}
      {isLoading ? <Skeleton active /> : error ? <Nothing title="Activity could not load" action={<Button onClick={() => void refetch()}>Try again</Button>} /> : !entries.length ? <p className="ss-quiet">{got.length ? 'Nothing found' : 'No activity yet'}</p> : (
        <ul className="at-list">
          {shown.map((entry) => {
            if (filed.length > 1 && entry === filed[0]) return (
              <li key="filed"><Icon name="file" size={20} /><div>
                <button type="button" className="at-what at-group" aria-expanded={copies} onClick={() => setCopies(!copies)}>{filed.length} documents filed<Icon name={copies ? 'up' : 'down'} size={12} /></button>
                {copies && <ul className="at-copies">{filed.map((e) => <li key={e.id}>{e.meta.link ? <Link to={String(e.meta.link)}>{plain(e.meta.text)}</Link> : plain(e.meta.text)}</li>)}</ul>}
                <div className="at-by">{fromNow(entry.occurred_at)}</div>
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
                  {related && <div className="at-what">{m.link ? <Link to={String(m.link)}>{nearDays(plain(m.text))}</Link> : nearDays(plain(m.text))}{Boolean(m.when) && `, ${nearDays(formatDateTime(m.when))}`}</div>}
                  {Boolean(m.outcome) && !related && <div className="at-what"><Status tone={outcome?.color === 'green' ? 'good' : 'none'}>{outcome?.label ?? String(m.outcome)}</Status> <span className="ss-quiet">{[m.method ? option('outreach_method', m.method)?.label ?? String(m.method) : '', m.minutes ? `${String(m.minutes)} min` : '', m.contact_used ? String(m.contact_used) : '', m.next_attempt_on || m.next_on ? `next ${attempt ? 'attempt ' : 'step '}${formatDate(m.next_attempt_on ?? m.next_on)}` : ''].filter(Boolean).join(', ')}</span></div>}
                  {entry.subject && <div className="at-what">{plain(entry.subject)}</div>}
                  {Boolean(m.thread) && threads.has(String(m.thread)) && <Thread of={threads.get(String(m.thread))!} />}
                  {editing?.id === entry.id
                    ? <NoteEditor object={object} id={id} start={typeof m.rich === 'string' ? m.rich : textToHtml(entry.body ?? '')} okText="Save entry" onSave={(note) => amend(entry, note)} onCancel={() => setEditing(null)} />
                    : entry.body && <Words of={entry} />}
                  <Files of={entry} />
                  {held && <div className="at-held"><Status tone="warn">With the privacy officer</Status>{Boolean(m.may_clear) && <><Button size="small" onClick={() => void decide(entry, 'keep')}>Keep note</Button><Button size="small" danger onClick={() => void decide(entry, 'remove')}>Remove note</Button></>}</div>}
                  <div className="at-by"><span>{!related || entry.user_name ? `${entry.user_name ?? 'System'} ` : ''}{verb}, <Tooltip title={formatDateTime(entry.occurred_at)}><time dateTime={entry.occurred_at}>{fromNow(entry.occurred_at)}</time></Tooltip></span>{Boolean(m.elsewhere && m.from) && <> on <Link to={String(m.from_link)}>{String(m.from)}</Link></>}<Edited of={entry} onOpen={() => setVersions(entry.id)} /></div>
                  {free && !held && <Talk entry={entry} object={object} recordId={id} canAdd={canAdd} post={(note) => api(`/api/o/${object}/${id}/activity`, { json: { type: 'note', ...note } })} onChanged={() => void refresh()} />}
                </div>
                {free && canAdd && (
                  <span className="ss-activity-actions">
                    <Dropdown trigger={['click']} menu={{ items: [
                      { key: 'pin', label: entry.pinned ? 'Unpin' : 'Pin to top', onClick: () => void change(entry, { pinned: !entry.pinned }) },
                      { key: 'resolve', label: entry.resolved_at ? 'Reopen' : 'Resolve', onClick: () => void resolveNote(entry.id, !entry.resolved_at).then(() => refresh(), failedTo) },
                      ...(mine && entry.body && !held ? [{ key: 'edit', label: 'Edit', onClick: () => setEditing(entry) }] : []),
                      ...(mine ? [{ type: 'divider' as const }, { key: 'delete', label: entry.meta?.mail ? 'Don’t log this email' : 'Delete', danger: true, onClick: () => remove(entry) }] : []),
                    ] }}><Button type="text" size="small" aria-label="More about this entry" icon={<Icon name="more" />} /></Dropdown>
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {entries.length > FIRST && (allTo ? <Link className="at-all" to={allTo}>Open timeline</Link> : <Button type="link" className="at-all" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${entries.length}`}</Button>)}
    </div>
  );
  return frame === 'side' ? <Side title="Activity" extra={tools}>{body}</Side> : frame === 'panel' ? <Panel title="Activity" extra={tools}>{body}</Panel> : body;
}
