// The staff side of a video visit: get ready, let people in, run the visit with the member's safety details and the
// start-of-visit checks beside the picture, then choose the outcome. Reached from the appointment, the member's
// chart or the waiting list; each opens the same visit.
import {
  ArrowLeftOutlined, AudioOutlined, CheckCircleFilled, CopyOutlined, ExclamationCircleFilled, FileTextOutlined, HistoryOutlined, LockOutlined, MailOutlined, MessageOutlined, MinusCircleOutlined, PhoneOutlined, SafetyOutlined,
  UnlockOutlined, UserAddOutlined, UserOutlined, VideoCameraOutlined,
} from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Checkbox, Descriptions, Form, Input, Modal, Radio, Result, Select, Skeleton, Space, Tag, Timeline, Typography } from 'antd';
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { ApiError } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { UserInput } from '../../platform/FieldInput';
import '../../styles/visits.css';
import { correctLog, getVisit, inviteStaff, logFallback, makeGuestLink, noteStatusLabel, OUTCOMES, saveChecks, saveStaffNotes, sendInvite, setLock, setModality, setOutcome, setPasscode, startVisitNote, takeSeat, type LogEntry, type Seat, type VisitView } from './api';
import { useLocalMedia, type LocalMedia } from './devices';
import { Recordings, useRecorder } from './Recording';
import { Precall } from './parts';
import { RoomView, type SideTab } from './RoomView';
import { visitStrings } from './strings';
import { useRoom, type RoomPeer } from './useRoom';

const errorText = (e: unknown) => (e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');
const t = visitStrings('en');
const STATES = ['AL', 'AK', 'AZ', 'AR', 'CA', 'CO', 'CT', 'DE', 'DC', 'FL', 'GA', 'HI', 'ID', 'IL', 'IN', 'IA', 'KS', 'KY', 'LA', 'ME', 'MD', 'MA', 'MI', 'MN', 'MS', 'MO', 'MT', 'NE', 'NV', 'NH', 'NJ', 'NM', 'NY', 'NC', 'ND', 'OH', 'OK', 'OR', 'PA', 'PR', 'RI', 'SC', 'SD', 'TN', 'TX', 'UT', 'VT', 'VA', 'WA', 'WV', 'WI', 'WY'];
const LOG_WORDS: Record<string, string> = {
  visit_opened: 'opened the visit', waiting: 'arrived in the waiting room', left_waiting_room: 'left the waiting room', admitted: 'was let in', joined: 'joined', rejoined: 'came back after a dropped connection', left: 'left',
  disconnected: 'lost the connection', removed: 'was removed from the visit', removed_from_waiting_room: 'was removed from the waiting room', message_to_waiting_room: 'sent a message to the waiting room',
  audio_only: 'switched to sound only', video_restored: 'turned the picture back on', breakout_started: 'opened breakout rooms', breakout_ended: 'brought everyone back from the breakout rooms', whiteboard_opened: 'opened the whiteboard (what was drawn is not kept)', whiteboard_closed: 'closed the whiteboard', screen_share_started: 'started sharing a screen', screen_share_stopped: 'stopped sharing', renamed: 'was renamed', made_cohost: 'was made co-host',
  locked: 'locked the visit', unlocked: 'unlocked the visit', passcode_set: 'set a passcode', passcode_removed: 'removed the passcode', guest_invited: 'made a guest link', invite_sent: 'sent the link', invite_refused: 'tried to send the link; the contact rules refused it',
  staff_invited: 'invited a provider', note_started: 'started the visit note', recording_asked: 'asked to record the visit', recording_agreed: 'agreed to the recording', recording_declined: 'declined the recording', recording_started: 'started recording', recording_stopped: 'stopped recording', recording_saved: 'saved the recording', recording_deleted: 'deleted the recording', transcript_made: 'made the transcript',
  identity_confirmed: 'confirmed who the member is', location_confirmed: 'confirmed where the member is', callback_confirmed: 'confirmed the callback number', consent_noted: 'noted how consent was handled',
  modality_changed: 'changed the kind of visit', fallback: 'used the fallback', outcome_set: 'chose the outcome', outcome_changed: 'changed the outcome', ended_for_everyone: 'ended the visit for everyone', correction: 'added a correction',
};
const detailText = (e: LogEntry): string => {
  const d = e.detail ?? {};
  const bits: string[] = [];
  if (e.how && ['joined', 'rejoined'].includes(e.kind)) bits.push(e.how === 'audio_only' ? 'sound only' : 'video');
  if (e.device && ['joined', 'waiting'].includes(e.kind)) bits.push(e.device);
  if (d.by) bits.push(`by ${String(d.by)}`);
  if (d.guest) bits.push(String(d.guest));
  if (d.channel) bits.push(d.channel === 'sms' ? 'by text' : 'by email');
  if (Array.isArray(d.reasons) && d.reasons.length) bits.push(d.reasons.join(' '));
  if (Array.isArray(d.identifiers)) bits.push(d.identifiers.join(', '));
  if (d.state) bits.push(`${String(d.state)}${d.outsideCalifornia ? ' (outside California)' : ''}`);
  if (d.from && d.to) bits.push(`${d.from === 'video' ? 'video' : 'phone'} to ${d.to === 'video' ? 'video' : 'phone'}`);
  if (d.what) bits.push(d.what === 'called_callback_number' ? 'called the callback number' : d.what === 'resent_link' ? 'sent the link again' : 'other');
  if (d.outcome) bits.push(OUTCOMES.find((o) => o.value === d.outcome)?.label ?? String(d.outcome));
  if (d.correction) bits.push(`“${String(d.correction)}”. Reason: ${String(d.reason ?? '')}`);
  if (d.note) bits.push(String(d.note));
  if (d.reason && !d.correction) bits.push(String(d.reason));
  return bits.join(' · ');
};

export function StaffVisitPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const { message } = App.useApp();
  const queryClient = useQueryClient();
  const media = useLocalMedia();
  const [seat, setSeat] = useState<Seat | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [outcomeOpen, setOutcomeOpen] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const q = useQuery({ queryKey: ['visit', id], queryFn: () => getVisit(id), refetchInterval: seat ? 15_000 : 5_000 });
  const v = q.data;
  const set = useCallback((next: VisitView) => queryClient.setQueryData(['visit', id], next), [id, queryClient]);
  const refresh = useCallback(() => void queryClient.invalidateQueries({ queryKey: ['visit', id] }), [id, queryClient]);
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 15_000); return () => window.clearInterval(timer); }, []);
  useEffect(() => { document.title = 'Video visit'; }, []);

  const run = useCallback(async <T,>(work: () => Promise<T>, done?: string): Promise<T | null> => {
    setBusy(true); setProblem(null);
    try { const result = await work(); if (done) void message.success(done); return result; }
    catch (e) { setProblem(errorText(e)); return null; }
    finally { setBusy(false); }
  }, [message]);
  const start = async () => { const made = await run(() => takeSeat(id)); if (made) { setSeat(made); refresh(); } };

  if (q.isPending) return <div className="ss-page"><Skeleton active /></div>;
  if (q.error || !v) return <div className="ss-page"><Result status="warning" title="This visit could not be opened" subTitle={errorText(q.error)} extra={<Button onClick={() => navigate('/visits')}>Back to video visits</Button>} /></div>;

  const ended = v.status === 'ended';
  const tools = { v, set, refresh, run, busy };
  return (
    <div className={`ss-page vv-staff${seat ? ' vv-staff-live' : ''}`}>
      {!seat && (
        <header className="ss-page-head">
          <div>
            <Link to="/visits" className="vv-back"><ArrowLeftOutlined /> Video visits</Link>
            <Typography.Title level={3} className="ss-page-title">{v.appointment.title}</Typography.Title>
            <Space wrap size={6}>
              <Tag color={ended ? 'default' : v.status === 'open' ? 'green' : 'blue'} variant="filled">{ended ? 'Ended' : v.status === 'open' ? 'In progress' : 'Not started'}</Tag>
              {v.outcome && <Tag variant="outlined">{v.outcome.label}</Tag>}
              <Typography.Text type="secondary">{formatDateTime(v.appointment.start)}{v.member ? ` · ${v.member.name}` : ''}{v.appointment.staffName ? ` · with ${v.appointment.staffName}` : ''}</Typography.Text>
            </Space>
          </div>
          <Space wrap>
            {v.member && <Button icon={<UserOutlined />} onClick={() => navigate(`/o/member/${v.member!.id}`)}>Open the chart</Button>}
            {v.can.host && <Button onClick={() => setOutcomeOpen(true)}>{v.outcome ? 'Change the outcome' : 'Choose the outcome'}</Button>}
          </Space>
        </header>
      )}
      {problem && <Alert className="vv-gap" type="error" showIcon closable onClose={() => setProblem(null)} title={problem} />}

      {!seat && !ended && (
        <div className="vv-ready">
          <section className="vv-card vv-card-wide">
            <Precall media={media} t={t} lang="en" iceServers={v.media.checkServers} action={<Button type="primary" size="large" block icon={<VideoCameraOutlined />} loading={busy} onClick={() => void start()}>{v.status === 'open' ? 'Join the visit' : 'Start the visit'}</Button>}>
              {v.late && <LatePrompt {...tools} onOutcome={() => setOutcomeOpen(true)} />}
              {v.seats.some((s) => s.state === 'waiting') && <Alert type="info" showIcon title={`${v.seats.filter((s) => s.state === 'waiting').map((s) => s.name).join(', ')} ${v.seats.filter((s) => s.state === 'waiting').length === 1 ? 'is' : 'are'} in the waiting room`} description="Start the visit to let them in." />}
            </Precall>
          </section>
          <aside className="vv-ready-side">
            <LinkCard {...tools} />
            <ChecksPanel {...tools} />
          </aside>
        </div>
      )}
      {seat && !ended && <LiveVisit seat={seat} media={media} {...tools} now={now} onDone={() => { setSeat(null); media.stop(); refresh(); setOutcomeOpen(true); }} />}
      {ended && (
        <div className="vv-ready">
          <section className="vv-card vv-card-wide">
            <Descriptions size="small" column={1} items={[
              { key: 'outcome', label: 'Outcome', children: v.outcome ? <>{v.outcome.label} · {v.outcome.by ?? 'Staff'} · {formatDateTime(v.outcome.at)}{v.outcome.note ? <Typography.Text type="secondary"> · {v.outcome.note}</Typography.Text> : null}</> : <Tag color="orange" variant="filled">Not set</Tag> },
              { key: 'note', label: 'Note', children: <NoteStatus v={v} /> },
            ]} />
            <Space wrap>
              {!v.outcome && v.can.host && <Button type="primary" onClick={() => setOutcomeOpen(true)}>Set outcome</Button>}
              {v.outcome && v.can.host && <Button onClick={() => setOutcomeOpen(true)}>Change outcome</Button>}
              <NoteButton {...tools} primary={Boolean(v.outcome)} />
            </Space>
            <Recordings visitId={v.id} canHost={v.can.host} onNote={() => refresh()} />
            <VisitLog {...tools} />
          </section>
          <aside className="vv-ready-side"><ChecksPanel {...tools} readOnly /></aside>
        </div>
      )}
      <OutcomeDialog open={outcomeOpen} onClose={() => setOutcomeOpen(false)} {...tools} />
    </div>
  );
}

interface Tools { v: VisitView; set: (next: VisitView) => void; refresh: () => void; run: <T>(work: () => Promise<T>, done?: string) => Promise<T | null>; busy: boolean }

/** The visit is running: the call screen, with the checks, the member's safety details and the log beside it. */
function LiveVisit({ seat, media, v, set, refresh, run, busy, now, onDone }: Tools & { seat: Seat; media: LocalMedia; now: number; onDone: () => void }) {
  const room = useRoom({ ticket: seat.ticket, seatId: seat.seatId, iceServers: seat.iceServers, media, onEnded: onDone });
  const tools = { v, set, refresh, run, busy };
  const queries = useQueryClient();
  const recorder = useRecorder(room, media, v.id, () => { void queries.invalidateQueries({ queryKey: ['visit-recordings', v.id] }); });
  const waiting = room.waiting.length;
  // A new arrival is heard as well as seen.
  useEffect(() => {
    if (!waiting || typeof AudioContext === 'undefined') return;
    const ctx = new AudioContext(); const osc = ctx.createOscillator(); const gain = ctx.createGain();
    gain.gain.value = 0.08; osc.frequency.value = 660; osc.connect(gain); gain.connect(ctx.destination); osc.start(); osc.stop(ctx.currentTime + 0.18);
    const timer = window.setTimeout(() => void ctx.close(), 400);
    return () => window.clearTimeout(timer);
  }, [waiting]);
  useEffect(() => { refresh(); }, [refresh, room.peers.length, waiting]);

  const started = v.startedAt ? new Date(v.startedAt).getTime() : now;
  const minutes = Math.max(0, Math.floor((now - started) / 60_000));
  const endsIn = Math.ceil((new Date(v.appointment.end).getTime() - now) / 60_000);
  const todo = [!v.checks.consent.onFile && !v.checks.consent.noted, v.checks.identity.required > 0 && !v.checks.identity.done, !v.checks.location, !v.checks.callback].filter(Boolean).length;
  const tabs: SideTab[] = [
    { key: 'checks', label: 'Start-of-visit checks', icon: <SafetyOutlined />, badge: todo, content: <ChecksPanel {...tools} bare />, inBar: true },
    { key: 'notes', label: 'Notes', icon: <FileTextOutlined />, inBar: true, content: <NotesPanel {...tools} beside /> },
    { key: 'member', label: 'Member and safety', icon: <UserOutlined />, inBar: true, content: <MemberPanel {...tools} /> },
    { key: 'invite', label: 'Link, guests and lock', icon: <UserAddOutlined />, content: <LinkCard {...tools} bare onLocked={(on) => room.actions.tellLocked(on)} /> },
    ...(v.settings.features.recording ? [{ key: 'recordings', label: 'Recordings', icon: <AudioOutlined />, content: <div className="vv-stack">{recorder.problem && <Alert type="error" showIcon title={recorder.problem} />}{recorder.saving && <Typography.Text type="secondary">Saving…</Typography.Text>}<Recordings visitId={v.id} canHost={v.can.host} /></div> }] : []),
    { key: 'log', label: 'Visit log', icon: <HistoryOutlined />, content: <VisitLog {...tools} /> },
  ];
  const unreachable = (p: RoomPeer) => (
    <Alert type="error" showIcon title={`Your device could not connect to ${p.name}`} description={`Some networks block direct video. ${v.checks.callback ? `Call ${v.checks.callback.phone}, the number confirmed at the start.` : v.member?.callbackPhone ? `Call ${v.member.callbackPhone}, the number on file.` : 'Call the member.'} Then record what you did.`}
      action={<Space orientation="vertical"><Button size="small" onClick={() => void run(() => logFallback(v.id, 'called_callback_number').then(set), 'Recorded in the visit log')}>I called the number</Button><Button size="small" onClick={() => void run(() => setModality(v.id, 'audio_only').then(set), 'Changed to a phone visit')}>Change to a phone visit</Button></Space>} />
  );
  if (room.status === 'connecting') return <Skeleton active />;
  if (room.status === 'waiting') return <Result icon={<VideoCameraOutlined />} title="Waiting to be let in" subTitle="You are not on this appointment, so its staff let you in. You are shown to everyone by name and role once inside." />;
  if (room.status === 'removed' || room.status === 'invalid') return <Result status="warning" title="You are no longer in this visit" extra={<Button onClick={onDone}>Back</Button>} />;
  return (
    <RoomView room={room} media={media} t={t} features={v.settings.features} staff tabs={tabs} quickReplies={v.settings.quickReplies} unreachable={unreachable} onLeave={onDone}
      header={<span className="vv-head-info"><strong>{v.member?.name ?? v.appointment.title}</strong><span>{minutes} min</span>{v.modality === 'audio_only' && <Tag color="blue">Phone visit</Tag>}{endsIn <= v.settings.endWarningMinutes && endsIn > -60 && <Tag color={endsIn <= 0 ? 'red' : 'gold'}>{endsIn > 0 ? `${endsIn} min left` : 'Past the scheduled end'}</Tag>}</span>} />
  );
}

/** The member has not arrived: staff choose what to do. The product never marks a no-show by itself. */
function LatePrompt({ v, set, run, onOutcome }: Tools & { onOutcome: () => void }) {
  return (
    <Alert type="warning" showIcon title={`The member has not arrived, ${v.settings.lateAfterMinutes} minutes or more after the start`} description={v.member?.callbackPhone ? `Call ${v.member.callbackPhone}, send the link again, or choose an outcome.` : 'Call the member, send the link again, or choose an outcome.'}
      action={<Space orientation="vertical"><Button size="small" icon={<PhoneOutlined />} onClick={() => void run(() => logFallback(v.id, 'called_callback_number').then(set), 'Recorded in the visit log')}>I called</Button><Button size="small" onClick={onOutcome}>Choose an outcome</Button></Space>} />
  );
}

/** The join link, sending it under the member's contact rules, guest links, the passcode and the lock. */
function LinkCard({ v, refresh, run, busy, bare, onLocked }: Tools & { bare?: boolean; onLocked?: (on: boolean) => void }) {
  const { message, modal } = App.useApp();
  const [guest, setGuest] = useState<{ url: string; role: string } | null>(null);
  const copy = (text: string, what: string) => { void navigator.clipboard.writeText(text).then(() => message.success(`${what} copied`), () => message.error('Could not copy. Select the link and copy it by hand.')); };
  const send = (channel: 'sms' | 'email') => void run(() => sendInvite(v.id, channel)).then((r) => { if (r) { void message.success(r.heldUntil ? `Held until ${formatDateTime(r.heldUntil)}: ${r.reasons.join(' ')}` : `The link was sent by ${channel === 'sms' ? 'text' : 'email'}`); refresh(); } });
  const askStaff = () => { let who: string | null = null; modal.confirm({ title: 'Add provider', icon: null, okText: 'Send invitation', content: <UserInput onChange={(u) => { who = (u as string | null) ?? null; }} />, onOk: async () => { if (!who) throw new Error('Select a user'); const r = await run(() => inviteStaff(v.id, who!)); if (r) { void message.success(`${r.invited} invited`); refresh(); } } }); };
  const askGuest = () => { let role = 'Interpreter'; modal.confirm({ title: 'Invite a guest', icon: null, okText: 'Make the link', content: <div className="vv-stack"><Typography.Text>The link works once, for 24 hours. The guest is shown by this role, sees no chart content, and waits to be let in.</Typography.Text><Select defaultValue="Interpreter" onChange={(x) => { role = x; }} options={['Interpreter', 'Family member', 'Caregiver', 'Supervisor', 'Other provider'].map((x) => ({ value: x, label: x }))} aria-label="Who the guest is" /></div>, onOk: async () => { const made = await run(() => makeGuestLink(v.id, role)); if (made) { setGuest(made); refresh(); } } }); };
  const askPasscode = () => { let code = ''; modal.confirm({ title: v.hasPasscode ? 'Change or remove the passcode' : 'Set a passcode', icon: null, okText: 'Save', content: <div className="vv-stack"><Typography.Text>Anyone joining from the link must enter it. Give it to the member by phone, not in the same message as the link. Leave empty to remove it.</Typography.Text><Input maxLength={12} onChange={(e) => { code = e.target.value; }} placeholder="4 to 12 letters or numbers" aria-label="Passcode" /></div>, onOk: async () => { const r = await run(() => setPasscode(v.id, code.trim() || null), code.trim() ? 'Passcode set' : 'Passcode removed'); if (r) refresh(); } }); };
  const body = (
    <div className="vv-stack">
      <div className="vv-link-row"><Input readOnly value={v.join.url} aria-label="The member’s join link" /><Button icon={<CopyOutlined />} onClick={() => copy(v.join.url, 'Link')}>Copy</Button></div>
      <Typography.Text type="secondary">The link holds a random value only. It opens {formatDateTime(v.join.window.opensAt)} and stops working {formatDateTime(v.join.window.closesAt)}.</Typography.Text>
      {v.can.host && (
        <Space wrap>
          {v.member && <Button icon={<MessageOutlined />} disabled={busy} onClick={() => send('sms')}>Send by text</Button>}
          {v.member && <Button icon={<MailOutlined />} disabled={busy} onClick={() => send('email')}>Send by email</Button>}
          {v.settings.features.guests && <Button icon={<UserAddOutlined />} onClick={askGuest}>Invite a guest</Button>}
          {v.can.host && <Button icon={<UserAddOutlined />} onClick={askStaff}>Add provider</Button>}
          <Button onClick={askPasscode}>{v.hasPasscode ? 'Passcode is set' : 'Set a passcode'}</Button>
          <Button icon={v.locked ? <UnlockOutlined /> : <LockOutlined />} onClick={() => void run(() => setLock(v.id, !v.locked), v.locked ? 'Unlocked' : 'Locked: nobody else can enter, even with a valid link').then((r) => { if (r) { onLocked?.(r.locked); refresh(); } })}>{v.locked ? 'Unlock the visit' : 'Lock the visit'}</Button>
        </Space>
      )}
      {guest && <Alert type="success" showIcon title={`Guest link for: ${guest.role}`} description={<div className="vv-link-row"><Input readOnly value={guest.url} aria-label="Guest link" /><Button icon={<CopyOutlined />} onClick={() => copy(guest.url, 'Guest link')}>Copy</Button></div>} />}
      <Typography.Text type="secondary">Sound and picture: {v.media.label.toLowerCase()}, encrypted, up to {v.media.maxParticipants} people at once. {v.media.relay ? 'A relay is set up for networks that block direct video.' : 'No relay is set up, so some networks cannot connect; the phone is the fallback.'}</Typography.Text>
    </div>
  );
  return bare ? body : <section className="vv-card"><Typography.Title level={5}>The member’s link</Typography.Title>{body}</section>;
}

const Item = ({ ok, optional, title, children }: { ok: boolean; optional?: boolean; title: string; children: React.ReactNode }) => (
  <div className="vv-check-item">{ok ? <CheckCircleFilled className="vv-ok" /> : optional ? <MinusCircleOutlined className="vv-muted" /> : <ExclamationCircleFilled className="vv-warn" />}<div className="vv-check-body"><Typography.Text strong>{title}</Typography.Text>{children}</div></div>
);

/** Confirmations at the start of a visit. Each is saved with who confirmed it and when, and written to the log. */
function ChecksPanel({ v, set, run, busy, bare, readOnly }: Tools & { bare?: boolean; readOnly?: boolean }) {
  const [form] = Form.useForm();
  const c = v.checks;
  const kind = v.modality === 'audio_only' ? 'phone' : 'video';
  const can = v.can.host && !readOnly;
  const done = (s: { byName: string; at: string }) => <Typography.Text type="secondary">Confirmed by {s.byName}, {formatDateTime(s.at)}</Typography.Text>;
  const save = (body: Record<string, unknown>, ok: string) => void run(() => saveChecks(v.id, body).then(set), ok).then(() => form.resetFields());
  const body = (
    <Form form={form} layout="vertical" requiredMark={false} className="vv-stack">
      <Item ok={Boolean(c.consent.onFile || c.consent.noted)} title={`Telehealth consent for ${kind}`}>
        {c.consent.onFile
          ? <Typography.Text type="secondary">On file{c.consent.onFile.signedOn ? ` since ${c.consent.onFile.signedOn}` : ''}{c.consent.onFile.method === 'verbal' ? ' (recorded spoken consent)' : ''}.</Typography.Text>
          : <>
            <Typography.Text type="warning">No consent for a {kind} visit is on file.</Typography.Text>
            {v.member && <Typography.Text type="secondary">Record it on the chart (a signed form, or spoken consent where your agency accepts it): <a href={`/o/member/${v.member.id}?group=documents&tab=chart-consents`} target="_blank" rel="noreferrer">open consents</a>. Or note here how it was handled.</Typography.Text>}
            {c.consent.noted ? <Typography.Text type="secondary">Noted by {c.consent.noted.byName}: {c.consent.noted.note}</Typography.Text> : can && <Space.Compact className="vv-wide"><Form.Item name="consentNote" noStyle><Input placeholder="For example: read the agency’s script; member agreed" maxLength={500} aria-label="How consent was handled" /></Form.Item><Button disabled={busy} onClick={() => { const note = String(form.getFieldValue('consentNote') ?? '').trim(); if (note) save({ consent: { note } }, 'Noted'); }}>Save</Button></Space.Compact>}
          </>}
        {can && <Button size="small" type="link" className="vv-inline-link" onClick={() => void run(() => setModality(v.id, v.modality === 'video' ? 'audio_only' : 'video').then(set), `Changed to a ${v.modality === 'video' ? 'phone' : 'video'} visit. The consent for that kind of visit now applies.`)}>Change to a {v.modality === 'video' ? 'phone' : 'video'} visit</Button>}
      </Item>
      <Item ok={Boolean(c.identity.done)} optional={c.identity.required === 0} title={c.identity.required ? `Who the member is (${c.identity.required} ${c.identity.required === 1 ? 'check' : 'checks'} needed)` : 'Who the member is (optional for this agency)'}>
        {c.identity.done ? <><Typography.Text>{c.identity.done.identifiers.join(', ')}</Typography.Text>{done(c.identity.done)}</> : can ? <><Form.Item name="identifiers" noStyle><Checkbox.Group className="vv-check-options" options={c.identity.options} /></Form.Item><Button size="small" disabled={busy} onClick={() => save({ identity: { identifiers: (form.getFieldValue('identifiers') as string[] | undefined) ?? [] } }, 'Identity confirmed')}>Confirm</Button></> : <Typography.Text type="secondary">Not confirmed.</Typography.Text>}
      </Item>
      <Item ok={Boolean(c.location)} title="Where the member is right now">
        {c.location ? <>
          <Typography.Text>{c.location.description}, {c.location.state}{c.location.atHome ? ' · At home' : ''}</Typography.Text>{done(c.location)}
          {c.location.state !== 'CA' && <Alert type="warning" showIcon title="The member is outside California" description="Your agency’s licensing rule may apply. This product does not decide whether the visit may go on." />}
        </> : can ? <>
          {v.member?.lastKnownPlace && <Typography.Text type="secondary">On file: {v.member.lastKnownPlace}. Ask; do not assume.</Typography.Text>}
          <Space.Compact className="vv-wide"><Form.Item name="place" noStyle><Input placeholder="Address or description" maxLength={300} aria-label="Where the member is" /></Form.Item><Form.Item name="state" noStyle initialValue="CA"><Select className="vv-state" showSearch options={STATES.map((s) => ({ value: s, label: s }))} aria-label="State" /></Form.Item><Button disabled={busy} onClick={() => save({ location: { description: String(form.getFieldValue('place') ?? ''), state: String(form.getFieldValue('state') ?? 'CA'), atHome: Boolean(form.getFieldValue('atHome')) } }, 'Location confirmed')}>Confirm</Button></Space.Compact>
          <Form.Item name="atHome" valuePropName="checked" noStyle><Checkbox>Member is at home</Checkbox></Form.Item>
        </> : <Typography.Text type="secondary">Not confirmed.</Typography.Text>}
      </Item>
      <Item ok={Boolean(c.callback)} title="Number to call if the visit drops">
        {c.callback ? <><Typography.Text>{c.callback.phone}</Typography.Text>{done(c.callback)}</> : can
          ? <Space.Compact className="vv-wide"><Form.Item name="phone" noStyle initialValue={v.member?.callbackPhone ?? ''}><Input placeholder="Phone number" maxLength={40} aria-label="Callback number" /></Form.Item><Button disabled={busy} onClick={() => save({ callback: { phone: String(form.getFieldValue('phone') ?? ''), confirmed: true } }, 'Callback number confirmed')}>Confirm</Button></Space.Compact>
          : <Typography.Text type="secondary">Not confirmed.</Typography.Text>}
      </Item>
    </Form>
  );
  return bare ? body : <section className="vv-card"><Typography.Title level={5}>Start-of-visit checks</Typography.Title>{body}</section>;
}

/** What staff may need in a hurry: who to call, the crisis lines, the safety hold. Never hidden behind a setting. */
function MemberPanel({ v }: Tools) {
  const m = v.member;
  const { picklist } = useMeta();
  const language = m?.language ? picklist('language')?.options.find((o) => o.value === m.language)?.label ?? m.language : 'Not recorded';
  return (
    <div className="vv-stack">
      <Alert type="error" showIcon title="In an emergency call 911" description={`Give the dispatcher the member’s location${v.checks.location ? `: ${v.checks.location.description}, ${v.checks.location.state}` : '. It has not been confirmed in this visit yet'}. For a mental health crisis call or text 988.`} />
      {!m && <Typography.Text type="secondary">This appointment has no member, or you may not see this member’s chart.</Typography.Text>}
      {m && (
        <>
          <Descriptions size="small" column={1} items={[
            { key: 'name', label: 'Member', children: `${m.name} (${m.number})` },
            { key: 'lang', label: 'Language', children: `${language}${m.interpreterNeeded ? ' · interpreter needed' : ''}` },
            { key: 'call', label: 'Callback number', children: v.checks.callback?.phone ?? m.callbackPhone ?? 'None on file' },
            { key: 'ec', label: 'Emergency contact', children: m.emergencyContacts.length ? <div className="vv-stack-tight">{m.emergencyContacts.map((c) => <span key={`${c.name}${c.phone}`}>{c.name}{c.relationship ? ` (${c.relationship})` : ''}{c.phone ? ` · ${c.phone}` : ''}</span>)}</div> : 'None on file' },
          ]} />
          {m.safetyHold && <Alert type="warning" showIcon title="This member is on a safety hold" description="Contact is limited. Check the chart before calling or sending anything." />}
          <Space wrap>
            <Button icon={<UserOutlined />} href={`/o/member/${m.id}`} target="_blank" rel="noreferrer">Open the chart</Button>
            <Button icon={<SafetyOutlined />} href={`/o/member/${m.id}?group=record`} target="_blank" rel="noreferrer">Safety hold</Button>
          </Space>
        </>
      )}
    </div>
  );
}

/** Who joined and left, how, and every host action. Entries are never changed; a correction is a new entry. */
function VisitLog({ v, set, run }: Tools) {
  const { modal } = App.useApp();
  const correct = (e: LogEntry) => { let correction = ''; let reason = ''; modal.confirm({ title: 'Add a correction', icon: null, okText: 'Add', content: <div className="vv-stack"><Typography.Text>The entry stays as it is. Your correction is added below it with your name.</Typography.Text><Input.TextArea rows={2} placeholder="What is correct" maxLength={1000} onChange={(x) => { correction = x.target.value; }} aria-label="What is correct" /><Input placeholder="Why it is being corrected" maxLength={500} onChange={(x) => { reason = x.target.value; }} aria-label="Reason" /></div>, onOk: async () => { await run(() => correctLog(v.id, Number(e.id), reason, correction).then(set), 'Correction added'); } }); };
  if (!v.log.length) return <Typography.Text type="secondary">Nothing has happened in this visit yet.</Typography.Text>;
  return (
    <Timeline className="vv-log" items={v.log.map((e) => ({
      key: String(e.id), color: e.kind === 'correction' ? 'orange' : ['removed', 'removed_from_waiting_room', 'invite_refused', 'disconnected'].includes(e.kind) ? 'red' : 'blue',
      content: <div className="vv-log-line"><div><Typography.Text strong>{e.label ?? 'Someone'}</Typography.Text>{e.role && <Typography.Text type="secondary"> ({e.role === 'member' ? 'member' : e.role})</Typography.Text>} {LOG_WORDS[e.kind] ?? e.kind}{detailText(e) ? `: ${detailText(e)}` : ''}</div><Space size={8}><Typography.Text type="secondary">{formatDateTime(e.at)}</Typography.Text>{v.can.host && e.kind !== 'correction' && <Button size="small" type="link" onClick={() => correct(e)}>Correct</Button>}</Space></div>,
    }))} />
  );
}

/** One outcome, chosen by a person. */
function OutcomeDialog({ open, onClose, v, set, run, busy }: Tools & { open: boolean; onClose: () => void }) {
  const [form] = Form.useForm<{ outcome: string; note?: string }>();
  const chosen = Form.useWatch('outcome', form);
  return (
    <Modal open={open} title={v.outcome ? 'Change the outcome' : 'What happened in this visit?'} okText="Save the outcome" confirmLoading={busy} onCancel={onClose} destroyOnHidden
      onOk={() => void form.validateFields().then((values) => run(() => setOutcome(v.id, values.outcome, values.note).then(set), 'Outcome saved')).then((r) => { if (r !== null) onClose(); })}>
      <Typography.Paragraph type="secondary">Choosing an outcome closes the visit. It never creates a charge, and a no-show or a failed visit can never be billed from here.</Typography.Paragraph>
      <Form form={form} layout="vertical" requiredMark={false} initialValues={{ outcome: v.outcome?.value }}>
        <Form.Item name="outcome" rules={[{ required: true, message: 'Choose what happened.' }]}>
          <Radio.Group className="vv-outcomes" options={OUTCOMES.map((o) => ({ value: o.value, label: <span><strong>{o.label}</strong><br /><Typography.Text type="secondary">{o.help}</Typography.Text></span> }))} />
        </Form.Item>
        <Form.Item name="note" label={v.outcome ? 'Why it is being changed' : 'Note (optional)'} rules={v.outcome ? [{ required: true, whitespace: true, message: 'Say why the outcome is being changed.' }] : []}><Input.TextArea rows={2} maxLength={1000} /></Form.Item>
      </Form>
      {chosen === 'completed' && <Alert type="info" showIcon title="Write and sign the note next" description="The signed note records the service, its times and how it was delivered." />}
    </Modal>
  );
}

// ----- The visit note -----

function NoteStatus({ v }: { v: VisitView }) {
  const label = noteStatusLabel(v.note);
  if (!v.note) return <Tag variant="filled">{label}</Tag>;
  return <><Tag color={label === 'Signed' ? 'green' : 'gold'} variant="filled">{label}</Tag> <Link to={`/notes/${v.note.id}`}>{v.note.number}</Link>{v.note.signedAt ? ` · ${formatDateTime(v.note.signedAt)}` : ''}</>;
}

/** Starts the note from the visit (or opens it). During a live visit it opens in its own window so the call goes on. */
function NoteButton({ v, refresh, beside, primary }: Tools & { beside?: boolean; primary?: boolean }) {
  const { message } = App.useApp();
  const { can } = useMeta();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  if (!v.member || (!v.note && !can('note.create'))) return null;
  const go = (id: string) => (beside ? void window.open(`/notes/${id}`, 'visit-note', 'popup,width=820,height=900') : navigate(`/notes/${id}`));
  const open = async () => {
    if (v.note) { go(v.note.id); return; }
    setBusy(true);
    try { const note = await startVisitNote(v.id); refresh(); go(note.id); } catch (e) { void message.error(e instanceof Error ? e.message : 'The note could not be started.'); } finally { setBusy(false); }
  };
  return <Button type={primary ? 'primary' : 'default'} icon={<FileTextOutlined />} loading={busy} onClick={() => void open()}>{v.note ? 'Open note' : 'Write note'}</Button>;
}

/** Notes typed during the call. They are saved as you type and become the narrative of the visit note. */
function NotesPanel({ v, set, refresh, run, busy, beside }: Tools & { beside?: boolean }) {
  const [text, setText] = useState(v.staffNotes.text);
  const [saved, setSaved] = useState<string | null>(v.staffNotes.at);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (v.note || text === v.staffNotes.text) return undefined;
    const timer = window.setTimeout(() => { saveStaffNotes(v.id, text).then((r) => { setSaved(r.at); setFailed(false); }, () => setFailed(true)); }, 900);
    return () => window.clearTimeout(timer);
  }, [text, v.id, v.note, v.staffNotes.text]);
  return (
    <div className="vv-stack">
      <div className="vv-note-head"><span>Note</span><NoteStatus v={v} /></div>
      {!v.note && (
        <>
          <Input.TextArea aria-label="Visit notes" autoSize={{ minRows: 10, maxRows: 22 }} maxLength={20000} value={text} onChange={(e) => setText(e.target.value)} placeholder="Visit notes" />
          <Typography.Text type={failed ? 'danger' : 'secondary'}>{failed ? 'Not saved. Check your connection.' : saved ? `Saved ${formatDateTime(saved)}` : ''}</Typography.Text>
        </>
      )}
      <NoteButton v={v} set={set} refresh={refresh} run={run} busy={busy} beside={beside} primary />
    </div>
  );
}
