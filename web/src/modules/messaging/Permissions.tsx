// What a person allows on each channel: whose number it is, the agreement, opt-outs, and whether a text may tell details of an appointment.
// Precedent: the contact permissions panel of care CRMs (one block for each number, one line for each question, the proof beside the answer).
import { useQuery } from '@tanstack/react-query';
import { App, Button, Form, Input, Modal, Skeleton } from 'antd';
import { useState } from 'react';
import { ApiError, api } from '../../lib/api';
import { formatDate, formatDateTime } from '../../lib/format';
import { Choose } from '../../ui/Choose';
import { Facts, Notice, Panel, Section, Status } from '../../ui/Page';
import { Link } from 'react-router';
import { useMeta } from '../../lib/meta';
import { act } from '../cards/data';
import { type Agreement, AgreementLines, shownAddress } from './Agreements';
import { errorText, OPT_OUT_METHODS } from './data';

export interface CommunicationLog {
  rules?: { safe_phone: string | null; ok_voicemail: boolean | null; quiet_start: string | null; quiet_end: string | null; spoken_language: string | null; written_language: string | null; discreet_notices: boolean | null; unsafe_to_text: boolean | null; website: string | null } | null;
  blocked: Array<{ id: string; channel: string; to_address: string | null; purpose: string | null; outcome: string; reasons: string[]; created_at: string; thread_id: string | null; by_name: string | null }>;
  other: Array<{ id: string; channel: string; to_address: string | null; subject: string | null; body: string; status: string; error: string | null; kind: string | null; scheduled_at: string | null; sent_at: string | null; created_at: string; simulated: string | null }>;
  consent: Array<{ id: string; channel: string; address: string; action: string; keyword: string | null; honor_by: string | null; applied_at: string | null; source: string | null; method: string | null; created_at: string }>;
  calls: Array<{ id: string; attempted_at: string; outcome: string; duration_minutes: number | null; contact_used: string | null; comment: string | null; by_name: string | null; direction?: 'in' | 'out'; outcome_label?: string | null }>;
  addresses: Array<{ channel: 'sms' | 'email'; address: string | null; permission: boolean | null; verified: boolean; optedOut: boolean; sharedWith: number }>;
  agreements: Agreement[]; topics: Array<{ value: string; label: string; always_written: boolean }>; given_topics: string[]; numbers: Array<{ channel: 'sms' | 'email'; address: string; label: string }>;
  person: { name: string; safetyHold: boolean; language: string | null; kind: string; memberId: string | null; unsafeToText: boolean } | null;
}
export const useCommunicationLog = (object: string | undefined, id: string | undefined, enabled = true) =>
  useQuery({ queryKey: ['messaging', 'log', object, id], queryFn: () => api<CommunicationLog>(`/api/messaging/log/${object}/${id}`), enabled: Boolean(object && id) && enabled });


type Channel = 'sms' | 'email';
/** One question with one button: saves, says what is missing, and closes when done. */
function Ask({ title, ok, danger, words, children, initial, run, onClose, onDone, done }: { title: string; ok: string; danger?: boolean; words?: React.ReactNode; children: React.ReactNode; initial?: Record<string, unknown>; run: (v: Record<string, unknown>) => Promise<unknown>; onClose: () => void; onDone: () => Promise<void>; done: string }) {
  const { message } = App.useApp(); const [form] = Form.useForm<Record<string, unknown>>(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const save = async (v: Record<string, unknown>) => {
    setBusy(true); setProblem(null);
    try { await run(v); void message.success(done); await onDone(); onClose(); }
    catch (e) { const known = e instanceof ApiError ? e.fields.filter((f) => f.path in v) : []; if (known.length) form.setFields(known.map((f) => ({ name: f.path, errors: [f.message] }))); else setProblem(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open title={title} okText={ok} okButtonProps={{ danger }} confirmLoading={busy} onOk={() => form.submit()} onCancel={onClose} destroyOnHidden width={480}>
      <Notice of={[problem && { tone: 'bad', title: problem }]} />{words}
      <Form form={form} layout="vertical" requiredMark="optional" initialValues={initial} onFinish={(v) => void save(v)}>{children}</Form>
    </Modal>
  );
}

interface TextDetails { on: boolean; for_all: boolean; held: boolean; missing: string | null; warning: { words: string; language: string } | null; history: Array<{ id: string; how: 'told' | 'read' | 'paper'; words: string; shown_at: string; shown_by_name: string | null; ended_at: string | null; ended_why: string | null; ended_by_name: string | null }> }
const HEARD = { told: 'Read out to the member', read: 'Read by the member', paper: 'Signed on paper' };
/** May a text tell the day, time and place of an appointment? Only after the warning that texts are not encrypted. */
function DetailsByText({ memberId, canEdit }: { memberId: string; canEdit: boolean }) {
  const { data: d, refetch } = useQuery({ queryKey: ['messaging', 'text-details', memberId], queryFn: () => act<TextDetails>('get_text_details', { member_id: memberId }) }); const [open, setOpen] = useState<'allow' | 'stop' | null>(null);
  if (!d) return <span className="msg-quiet">Loading…</span>;
  const now = d.history.find((h) => !h.ended_at); const past = d.history.filter((h) => h.ended_at); const reload = async () => { await refetch(); };
  return (
    <div className="msg-answer">
      <span className="msg-inline">{d.held ? <Status tone="bad">Never, safety hold</Status> : d.on ? <Status tone="good">Allowed</Status> : d.for_all ? <Status tone="warn">Allowed for everyone by the agency</Status> : <Status tone="none">Not allowed</Status>}
        {canEdit && !d.held && (d.on ? <Button size="small" type="link" onClick={() => setOpen('stop')}>Stop</Button> : d.warning && <Button size="small" type="link" onClick={() => setOpen('allow')}>Allow</Button>)}</span>
      {now && <span className="msg-quiet">{HEARD[now.how]}, {formatDate(now.shown_at)}{now.shown_by_name ? `, ${now.shown_by_name}` : ''}</span>}
      {!d.on && !d.held && d.missing && <span className="msg-quiet">{d.missing}</span>}
      {past.map((h) => <span key={h.id} className="msg-quiet">{formatDate(h.shown_at)} to {formatDate(h.ended_at!)}{h.ended_why ? `: ${h.ended_why}` : ''}</span>)}
      {open === 'allow' && d.warning && <Ask title="Details in texts" ok="Allow details" done="Details in texts allowed" onClose={() => setOpen(null)} onDone={reload} run={(v) => act('allow_text_details', { member_id: memberId, how: v.how, agreed: true })} words={<blockquote className="msg-warning-words">{d.warning.words}</blockquote>}>
        <Form.Item name="how" label="How the member got this warning and agreed" rules={[{ required: true, message: 'Choose how the member agreed.' }]}><Choose options={Object.entries(HEARD).map(([value, label]) => ({ value, label }))} /></Form.Item>
      </Ask>}
      {open === 'stop' && <Ask title="Stop details in texts" ok="Stop details" done="Details in texts stopped" onClose={() => setOpen(null)} onDone={reload} run={(v) => act('stop_text_details', { member_id: memberId, why: v.why || null })}><Form.Item name="why" label="Reason"><Input maxLength={300} /></Form.Item></Ask>}
    </div>
  );
}

const clock = (t: string) => { const [h, m] = t.split(':').map(Number) as [number, number]; return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`; };
/** What the person allows, in one card of plain words: may we text, email, leave a voicemail, and when not. Everything behind it (proof, opt-outs, agreements) opens with Change. */
export function WhatIsAllowed({ object, id, name, onChange }: { object: string; id: string; name: string; onChange?: () => void }) {
  const { option } = useMeta(); const { data, isLoading, error, refetch } = useCommunicationLog(object, id); const label = (v: string) => option('language', v)?.label ?? v; if (isLoading) return <Panel title={`What ${name} allows`}><Skeleton active paragraph={{ rows: 3 }} /></Panel>;
  if (error || !data) return <Panel title={`What ${name} allows`}><p className="mb-none">This could not be loaded. <Button type="link" size="small" onClick={() => void refetch()}>Try again</Button></p></Panel>;
  const r = data.rules; const p = data.person; const stop = (channel: Channel, address: string | null) => data.consent.find((c) => c.channel === channel && c.address === address && c.action === 'stop');
  const line = (channel: Channel): [React.ReactNode, React.ReactNode] => {
    const sms = channel === 'sms'; const a = data.addresses.find((x) => x.channel === channel); const what = sms ? 'Texts' : 'Email'; if (!a?.address) return [what, <span key={channel} className="mc-quiet">{sms ? 'No phone number on file' : 'No address on file'}</span>];
    const [tone, words] = p?.safetyHold ? ['bad' as const, 'Only “Please call us”'] : sms && p?.unsafeToText ? ['bad' as const, 'Never, unsafe to text'] : a.optedOut ? ['bad' as const, `Opted out${stop(channel, a.address) ? ` ${formatDate(stop(channel, a.address)!.created_at)}` : ''}`] : a.permission ? ['good' as const, 'Yes'] : ['none' as const, 'Not agreed yet'];
    return [what, <span key={channel} className="msg-inline"><Status tone={tone}>{words}</Status>{shownAddress(channel, a.address)}</span>];
  };
  return (
    <Panel title={`What ${name} allows`} extra={onChange && <Button type="link" size="small" onClick={onChange}>Change</Button>}>
      <Facts items={[
        line('sms'), line('email'), r && ['Voicemail', r.ok_voicemail ? <Status key="v" tone="good">Yes</Status> : <Status key="v" tone={r.ok_voicemail === false ? 'bad' : 'none'}>{r.ok_voicemail === false ? 'Never' : 'Not asked yet'}</Status>],
        r?.safe_phone && ['Safe number', shownAddress('sms', r.safe_phone)], r?.quiet_start && r.quiet_end && ['Quiet hours', `${clock(r.quiet_start)} to ${clock(r.quiet_end)}`], r?.discreet_notices && ['Notices', 'Say nothing about care'],
        r && (r.spoken_language || r.written_language) && ['Language', r.written_language && r.written_language !== r.spoken_language ? `Speaks ${r.spoken_language ? label(r.spoken_language) : 'not recorded'}, reads ${label(r.written_language)}` : label((r.spoken_language ?? r.written_language)!)],
        r && ['Member website', r.website === 'active' ? 'Has an account' : 'No account'],
      ]} />
      {object === 'member' && r && onChange && <p className="mc-quiet"><Link to={`/o/member/${id}?edit=1&field=ok_voicemail`}>Change voicemail, quiet hours or languages</Link></p>}
    </Panel>
  );
}

/** What a person has agreed to on each channel, with the buttons to confirm a number or record an opt-out. */
export function ContactPermissions({ object, id, canEdit, onChanged }: { object: string; id: string; canEdit: boolean; onChanged?: () => void }) {
  const { meta } = useMeta(); const { data, refetch, isLoading } = useCommunicationLog(object, id); const { message } = App.useApp(); const [open, setOpen] = useState<{ what: 'confirm' | 'stop' | 'restart'; channel: Channel; address: string } | null>(null);
  const done = async () => { await refetch(); onChanged?.(); }; const close = () => setOpen(null); const o = open; const number = o?.channel === 'sms' ? 'phone number' : 'email address'; const things = o?.channel === 'sms' ? 'texts' : 'email';
  const clear = async (channel: Channel) => { try { await api('/api/messaging/verify', { json: { object, id, channel, verified: false } }); void message.success('Confirmation cleared'); await done(); } catch (e) { void message.error(errorText(e)); } };
  if (isLoading || !data) return <Skeleton active paragraph={{ rows: 4 }} />;
  const r = data.rules; const labelOf = (list: string, v: string | null) => (v ? meta.picklists.find((p) => p.key === list)?.options.find((o) => o.value === v)?.label ?? v : 'Not recorded');
  return (
    <>
      {r && <Section title="Contact rules">
        <Facts items={[
          ['Safe phone number', r.safe_phone ? shownAddress('sms', r.safe_phone) : 'None on file'],
          ['Voicemail', r.ok_voicemail ? 'Voicemail allowed' : 'Do not leave voicemail'],
          r.quiet_start && r.quiet_end && ['No texts or email', `${clock(r.quiet_start)} to ${clock(r.quiet_end)}`],
          r.unsafe_to_text && ['Safety', <Status key="u" tone="bad">Unsafe to text</Status>],
          r.discreet_notices && ['Notices', 'Discreet: they say nothing about care'],
          ['Spoken language', labelOf('language', r.spoken_language)], ['Written language', labelOf('language', r.written_language)],
          ['Member website', r.website === 'active' ? 'Has an account' : 'No account'],
        ]} />
      </Section>}
      {data.addresses.map((a) => {
        const sms = a.channel === 'sms'; const member = data.person?.kind === 'member' ? data.person.memberId : null; const asks = object === 'member' || object === 'member_contact'; const last = data.consent.find((c) => c.channel === a.channel && c.address === a.address && c.action === 'stop');
        return (
          <Section key={a.channel} title={sms ? 'Texts' : 'Email'} extra={<span className="msg-quiet">{a.address ? shownAddress(a.channel, a.address) : `No ${sms ? 'phone number' : 'email address'} on file`}</span>}>
            {a.address && <Facts items={[
              sms && data.person?.unsafeToText && ['Safety', <Status key="u" tone="bad">Unsafe to text</Status>],
              ['Permission', <Status key="p" tone={a.permission ? 'good' : 'none'}>{a.permission ? 'Agreed' : 'Not agreed'}</Status>],
              [sms ? 'Number confirmed' : 'Address confirmed', <span key="c" className="msg-inline"><Status tone={a.verified ? 'good' : 'none'}>{a.verified ? 'Yes' : 'No'}</Status>{canEdit && (a.verified ? <Button size="small" type="link" onClick={() => void clear(a.channel)}>Clear</Button> : <Button size="small" type="link" onClick={() => setOpen({ what: 'confirm', channel: a.channel, address: a.address! })}>Confirm</Button>)}</span>],
              ['Opted out', <div key="o" className="msg-answer"><span className="msg-inline"><Status tone={a.optedOut ? 'bad' : 'none'}>{a.optedOut ? 'Yes' : 'No'}</Status>{canEdit && <Button size="small" type="link" onClick={() => setOpen({ what: a.optedOut ? 'restart' : 'stop', channel: a.channel, address: a.address! })}>{a.optedOut ? 'Record opt-in' : 'Record opt-out'}</Button>}</span>{a.optedOut && last && <span className="msg-quiet">{last.source === 'staff' ? OPT_OUT_METHODS[last.method ?? ''] ?? 'Told staff' : last.source === 'link' ? 'Link in an email' : `Replied ${last.keyword ?? 'STOP'}`}, {formatDateTime(last.created_at)}</span>}</div>],
              sms && member && ['Appointment details', <DetailsByText key="d" memberId={member} canEdit={canEdit} />],
              a.sharedWith > 0 && ['Shared number', <Status key="s" tone="warn">{`On ${a.sharedWith} other ${a.sharedWith === 1 ? 'record' : 'records'}`}</Status>],
            ]} />}
            {asks && <AgreementLines log={data} channel={a.channel} canEdit={canEdit} who={{ object, id }} onChanged={done} />}
          </Section>
        );
      })}
      {o?.what === 'confirm' && <Ask title={`Confirm this ${number}`} ok="Confirm" done="Confirmed" onClose={close} onDone={done} run={(v) => api('/api/messaging/verify', { json: { object, id, channel: o.channel, verified: true, how: v.how || null } })} words={<p>Confirm only after the person has told you that this {number} is theirs and safe to use.</p>}><Form.Item name="how" label="Confirmation method" rules={[{ required: true, message: 'Choose how it was confirmed.' }]}><Choose options={['The person said so', 'Code sent and read back', 'Checked with their ID', 'On a signed form'].map((value) => ({ value, label: value }))} /></Form.Item></Ask>}
      {o?.what === 'stop' && <Ask title={`Record opt-out from ${things}`} ok="Record opt-out" danger done="Opt-out recorded" onClose={close} onDone={done} run={(v) => api('/api/messaging/opt-out', { json: { channel: o.channel, address: o.address, optedOut: true, method: v.method } })} words={<p>No more {things} go to {shownAddress(o.channel, o.address)}, from now on.</p>}><Form.Item name="method" label="How the person said it" rules={[{ required: true, message: 'Choose how the person said it.' }]}><Choose options={Object.entries(OPT_OUT_METHODS).map(([value, label]) => ({ value, label }))} /></Form.Item></Ask>}
      {o?.what === 'restart' && <Ask title={`Record opt-in to ${things}`} ok="Record opt-in" done="Opt-in recorded" onClose={close} onDone={done} run={() => api('/api/messaging/opt-out', { json: { channel: o.channel, address: o.address, optedOut: false } })}><p>Only when the person asked for {things} again.</p></Ask>}
    </>
  );
}
