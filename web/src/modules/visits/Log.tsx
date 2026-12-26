// Who came and left, how, for how long, and every step of the visit. An entry is never changed: a correction is a new entry below it, with its reason.
// Precedents: Zoom for Healthcare meeting reports, Stripe event timeline. Requirements: TELE-063, 064.
import { Button, Form, Input } from 'antd';
import { useState } from 'react';
import { formatDateTime } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { Ask, neededText } from './Ask';
import { correctLog, minutesOf, OUTCOMES, type LogEntry, type VisitView } from './api';
import type { Tools } from './tools';

const WORDS: Record<string, string> = {
  visit_opened: 'opened the visit', waiting: 'arrived in the waiting room', left_waiting_room: 'left the waiting room', admitted: 'was let in', joined: 'joined', rejoined: 'reconnected', left: 'left', not_back: 'did not come back after the connection broke',
  disconnected: 'lost the connection', removed: 'was removed from the visit', removed_from_waiting_room: 'was removed from the waiting room', message_to_waiting_room: 'sent a message to the waiting room',
  audio_only: 'switched to audio only', video_restored: 'turned video back on', breakout_started: 'opened breakout rooms', breakout_ended: 'ended breakout rooms', whiteboard_saved: 'saved the whiteboard to documents', whiteboard_opened: 'opened the whiteboard', whiteboard_closed: 'closed the whiteboard', screen_share_started: 'started sharing a screen', screen_share_stopped: 'stopped sharing', renamed: 'was renamed', made_cohost: 'was made co-host',
  locked: 'locked the visit', unlocked: 'unlocked the visit', passcode_set: 'set a passcode', passcode_removed: 'removed the passcode', guest_invited: 'made a guest link', invite_sent: 'sent the link', invite_refused: 'could not send the link', interpreter_asked: 'asked for an interpreter',
  staff_invited: 'invited a colleague', observer_asked: 'was asked about an observer', observer_agreed: 'agreed to the observer', observer_declined: 'did not agree to the observer', note_started: 'started the note', captions_on: 'turned on captions',
  recording_asked: 'asked to record', recording_agreed: 'agreed to the recording', recording_declined: 'did not agree to the recording', recording_started: 'started recording', recording_paused: 'paused the recording', recording_resumed: 'resumed the recording', recording_stopped: 'stopped recording', recording_saved: 'saved the recording', recording_deleted: 'deleted the recording', recording_discarded: 'did not save the recording', recording_withdrawn: 'withdrew consent to recording', withdrawn_kept: 'asked to keep what was recorded', withdrawn_deleted: 'asked to delete what was recorded',
  transcript_made: 'made the transcript', live_transcript_deleted: 'deleted the live transcript', transcript_deleted: 'deleted the transcript', draft_made: 'made a note draft', draft_approved: 'approved the note draft', summary_sent: 'sent the summary to the member',
  identity_confirmed: 'confirmed identity', group_member_confirmed: 'confirmed a member of the group', location_confirmed: 'confirmed location', callback_confirmed: 'confirmed the callback number', consent_noted: 'recorded consent', consent_to_ask: 'will ask for consent at the start', consent_spoken: 'recorded spoken consent', consent_refused: 'recorded that the member does not agree to telehealth',
  modality_changed: 'changed the kind of visit', fallback: 'added another contact method', outcome_set: 'set the outcome', outcome_changed: 'changed the outcome', ended_for_everyone: 'ended the visit for everyone', closed_automatically: 'Visit closed automatically after its scheduled end', correction: 'added a correction',
  session_started: 'started the session', phone_joined: 'joined by phone, audio only', phone_consent: 'answered about recording by keypad', call_placed: 'placed a call through the agency line', call_ended: 'call through the agency line ended', session_ended: 'ended the session', people_changed: 'changed participants', entered_by_hand: 'entered the visit by hand', file_sent: 'sent a file', file_opened: 'opened a file', chat_filed: 'Chat saved to documents', snapshot_asked: 'asked to take a picture', snapshot_saved: 'saved a picture', snapshot_agreed: 'agreed to a picture', snapshot_declined: 'did not agree to a picture', document_offered: 'gave the member a document to sign', form_offered: 'gave the member a form', payment_offered: 'gave the member a payment',
  private_on: 'made the visit private', private_off: 'ended the private visit',
};
const FALLBACK: Record<string, string> = { called_callback_number: 'called the callback number', resent_link: 'sent the link again', other: 'other' };
/** A step without its own words here still reads as words. */
const wordsOf = (kind: string) => WORDS[kind] ?? kind.replace(/_/g, ' ');
const alone = (kind: string) => /^[A-Z]/.test(wordsOf(kind));

function detailOf(e: LogEntry): string {
  const d = e.detail ?? {}; const out: string[] = []; const say = (x: unknown) => { if (x) out.push(String(x)); };
  if (e.how && ['joined', 'rejoined'].includes(e.kind)) say(e.how === 'audio_only' ? 'audio only' : 'video'); if (['joined', 'waiting'].includes(e.kind)) say(e.device);
  if (d.by) say(`by ${String(d.by)}`); say(d.guest); if (d.channel) say(d.channel === 'sms' ? 'by text' : 'by email'); for (const k of ['reasons', 'identifiers', 'people'] as const) if (Array.isArray(d[k]) && d[k].length) say(d[k].join(', '));
  if (d.state) say(`${String(d.state)}${d.outsideCalifornia ? ' (outside California)' : ''}`); if (e.kind === 'modality_changed') say(d.to === 'video' ? 'to video' : 'to audio only'); if (d.what) say(FALLBACK[String(d.what)] ?? d.what); if (d.language) say(d.language); if (d.title) say(d.title); if (e.kind === 'call_ended') { say(({ completed: 'answered', busy: 'busy', no_answer: 'no answer', failed: 'did not connect', not_placed: 'not placed' } as Record<string, string>)[String(d.result)] ?? String(d.result)); if (Number(d.seconds)) say(`${Math.floor(Number(d.seconds) / 60)} min ${Number(d.seconds) % 60} sec`); } if (e.kind === 'call_placed' && d.simulated) say('simulated, nobody was called'); if (d.minutes) say(`${String(d.minutes)} minutes`);
  if (d.phone) say(d.phone); if (d.witness) say(`heard by ${String(d.witness)}`); if (d.outcome) say(OUTCOMES.find((o) => o.value === d.outcome)?.label ?? d.outcome); if (d.correction) say(`“${String(d.correction)}”`); if (d.note) say(d.note); if (d.reason && d.reason !== 'stopped by the host') say(d.correction ? `Reason: ${String(d.reason)}` : d.reason);
  return out.join(', ');
}

export const logSummary = (v: VisitView) => (v.log.length ? `${v.log.length} ${v.log.length === 1 ? 'entry' : 'entries'}, last ${formatDateTime(v.log.at(-1)!.at)}` : 'No activity');
export function VisitLog({ v, set }: Pick<Tools, 'v' | 'set'>) {
  const [fix, setFix] = useState<LogEntry | null>(null);
  if (!v.log.length) return <p className="vv-quiet">No activity</p>;
  return (
    <>
      <ol className="vv-log l-list">{v.log.map((e) => { const more = detailOf(e); return (
        <li key={String(e.id)} className={e.kind === 'correction' ? 'is-fix' : undefined}><time>{formatDateTime(e.at)}</time><span>{!alone(e.kind) && <b>{e.label ?? 'Someone'} </b>}{wordsOf(e.kind)}{more && `: ${more}`}</span>{v.can.host && e.kind !== 'correction' && <Button size="small" type="text" onClick={() => setFix(e)}>Correct</Button>}</li>
      ); })}</ol>
      {fix && (
        <Ask title="Add correction" ok="Add correction" onClose={() => setFix(null)} onOk={async (x: { correction?: string; reason?: string }) => { set(await correctLog(v.id, Number(fix.id), x.reason!, x.correction!)); }}>
          <p>{fix.label ?? 'Someone'} {wordsOf(fix.kind)}, {formatDateTime(fix.at)}. This entry stays, with the correction below it.</p>
          <Form.Item name="correction" label="Correct value" rules={neededText('Correction')}><Input.TextArea autoSize={{ minRows: 2 }} maxLength={1000} /></Form.Item>
          <Form.Item name="reason" label="Reason" rules={neededText('Reason')}><Input maxLength={500} /></Form.Item>
        </Ask>
      )}
    </>
  );
}

const ROLE: Record<string, string> = { host: 'Host', staff: 'Staff', member: 'Member', guest: 'Guest' };
/** How long each person was in the visit, from the log. */
export function Attendance({ v }: { v: VisitView }) {
  if (v.place !== 'video') { const people = v.byHand?.people ?? v.people; return people.length ? <ul className="vv-plain">{people.map((p) => <li key={p.name}><b>{p.name}</b> {p.role}</li>)}</ul> : <p className="vv-quiet">No participants</p>; }
  return (
    <DataTable opens={null} size="small" rowKey="seat" pagination={false} dataSource={v.times} cards={['Role', 'Duration', 'Connection']} locale={{ emptyText: 'No participants' }} columns={[
      { title: 'Name', key: 'name', dataIndex: 'name', render: (x: string) => <b>{x}</b> }, { title: 'Role', key: 'role', render: (_, t) => v.seats.find((s) => s.id === t.seat)?.guestRole ?? ROLE[t.role ?? ''] ?? '' },
      { title: 'Duration', key: 'time', render: (_, t) => (t.inside ? 'In visit' : minutesOf(t.seconds)) }, { title: 'Connection', key: 'how', render: (_, t) => [t.how === 'audio_only' ? 'Audio only' : 'Video', t.device].filter(Boolean).join(', ') },
    ]} />
  );
}
