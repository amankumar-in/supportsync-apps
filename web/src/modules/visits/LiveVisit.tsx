// A running video visit on the staff side: the room, with the checks, the notes, the member's safety details, the link, the recording and the log beside
// it. The recording is made on the host's own device, from everyone's sound, and only while everyone agrees.
import { App, Button, Input, Skeleton } from 'antd';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { formatDateTime, formatPhone } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { Icon } from '../../ui/Icon';
import { Facts, Head, Lead, Nothing, Notice, Page, Status } from '../../ui/Page';
import { SosBell } from '../../shell/SosBell';
import { Checks, openChecks } from './Checks';
import { Invite, SendLinkAgain } from './Invite';
import { VisitLog } from './Log';
import { LiveWords, RecordingRows } from './Recordings';
import { RoomView, type SideTab } from './RoomView';
import { GroupSafety } from './GroupVisit';
import { CallNumber, MemberLanguage } from './CallNumber';
import { logFallback, noteStatusLabel, saveStaffNotes, setModality, startVisitNote, type Seat } from './api';
import { errorText } from './Ask';
import type { LocalMedia } from './devices';
import { useSound } from './sound';
import { visitStrings } from './strings';
import { useRoom, type RoomPeer } from './useRoom';
import type { Tools } from './tools';

const t = visitStrings('en');
export interface LiveProps extends Tools { seat: Seat; media: LocalMedia; now: number; onDone: () => void; /** Out of the waiting room: nothing to record. */ onBack: () => void; onSpoken: (m: { id: string; name: string }) => void }
export function LiveVisit({ seat, media, now, onDone, onBack, onSpoken, ...tools }: LiveProps) {
  const { v, set, refresh, run } = tools; const { message } = App.useApp(); const client = useQueryClient(); const room = useRoom({ ticket: seat.ticket, seatId: seat.seatId, iceServers: seat.iceServers, media, onEnded: onDone });
  const rec = room.recording; const mine = rec.hostSeat === room.me.id && (rec.state === 'on' || rec.state === 'paused') ? rec.id : null; const own = media.stream; const sounds = room.peers.map((p) => p.media?.camera).filter((s): s is MediaStream => Boolean(s));
  const key = [own, ...sounds].flatMap((s) => s?.getAudioTracks().map((x) => x.id) ?? []).join('|');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const tracks = useMemo(() => [own, ...sounds].flatMap((s) => s?.getAudioTracks() ?? []), [key]);
  const saved = useCallback(() => { void client.invalidateQueries({ queryKey: ['visit-recordings', v.id] }); }, [client, v.id]); const sound = useSound({ visitId: v.id, run: mine, state: rec.state === 'paused' ? 'paused' : 'on', tracks, onSaved: saved });
  const waiting = room.waiting.length; const before = useRef(0);
  // A new arrival is heard as well as seen.
  useEffect(() => {
    const more = waiting > before.current; before.current = waiting; if (!more || typeof AudioContext === 'undefined') return undefined;
    const ctx = new AudioContext(); const osc = ctx.createOscillator(); const gain = ctx.createGain(); gain.gain.value = 0.08; osc.frequency.value = 660; osc.connect(gain); gain.connect(ctx.destination); osc.start(); osc.stop(ctx.currentTime + 0.18);
    const timer = window.setTimeout(() => void ctx.close(), 400); return () => window.clearTimeout(timer);
  }, [waiting]);
  useEffect(() => { refresh(); }, [refresh, room.peers.length, waiting, rec.state]);
  // A picture the member agreed to: one frame of their camera, kept with the visit.
  const { snapshot, peers, actions } = room; const taken = useRef('');
  useEffect(() => {
    if (!snapshot || taken.current === snapshot.id) return; taken.current = snapshot.id; actions.clearSnapshot();
    if (!snapshot.agreed) { void message.info(`${snapshot.name} did not agree to a picture.`); return; }
    const track = peers.find((p) => p.id === snapshot.seat)?.media?.camera; if (!track) return;
    void frameOf(track).then((blob) => api(`/api/visits/${v.id}/snapshot?grant=${encodeURIComponent(snapshot.id)}`, { method: 'POST', body: blob, headers: { 'Content-Type': 'application/octet-stream' } })).then(() => { void message.success('Picture saved with the member'); refresh(); }, (e) => { void message.error(errorText(e, 'The picture could not be taken.')); });
  }, [snapshot, peers, actions, v.id, message, refresh]);

  const minutes = Math.max(0, Math.floor((now - new Date(v.startedAt ?? now).getTime()) / 60_000)); const endsIn = Math.ceil((new Date(v.appointment.end).getTime() - now) / 60_000);
  const tabs: SideTab[] = [
    { key: 'checks', label: v.group ? 'Members' : 'Visit checks', icon: v.group ? 'person' : 'shield', badge: openChecks(v), inBar: true, content: <Checks {...tools} onSpoken={onSpoken} /> }, { key: 'notes', label: 'Notes', icon: 'note', inBar: true, content: <Notes {...tools} beside /> }, { key: 'member', label: 'Safety', icon: 'firstAid', inBar: true, content: <MemberSafety {...tools} /> },
    { key: 'invite', label: 'Link and guests', icon: 'link', content: <Invite {...tools} onLocked={(on) => room.actions.tellLocked(on)} /> },
    ...(v.settings.features.recording ? [{ key: 'recordings', label: 'Recording and transcript', icon: 'sound' as const, content: <div className="vv-stack"><RecordingRows {...tools} /><LiveWords v={v} live /></div> }] : []), { key: 'log', label: 'Visit log', icon: 'history', content: <VisitLog {...tools} /> },
  ];
  const toPhone = <Button onClick={() => void run(() => setModality(v.id, 'audio_only').then(set), 'Switched to audio only')}>Continue by phone</Button>; const logCall = <Button onClick={() => void run(() => logFallback(v.id, 'called_callback_number').then(set), 'Call logged')}>I called</Button>;
  const unreachable = (p: RoomPeer) => ({ title: `${p.name} can’t be reached by video`, text: p.role === 'member' ? <>Call <CallNumber v={v} call={v.group?.members.find((m) => m.as === p.name)?.call} /></> : undefined, actions: <>{logCall}{toPhone}</> });
  // Whoever took part and has not agreed yet is named before the visit is ended for everyone: afterwards they are gone.
  const noConsent = v.group ? v.group.members.filter((m) => (m.inside || m.came) && m.consent === 'missing').map((m) => m.name) : v.checks.consent.missing.filter((m) => !m.waiting).map((m) => m.name);
  if (room.status === 'connecting') return <Page><Skeleton active /></Page>;
  if (room.status === 'waiting') return <Page><Head title={v.member?.name ?? v.appointment.title} tab="Visit" back={{ to: '/visits', label: 'Video and phone visits' }} status={<Status tone="info">In waiting room</Status>} /><Lead icon="clock" tone="here" title="The host will let you in" actions={<Button onClick={() => { room.actions.leave(); onBack(); }}>Leave waiting room</Button>}>{room.staffMessages.at(-1)?.text ?? 'If you join as an observer, the member is asked first.'}</Lead></Page>;
  if (room.status === 'removed' || room.status === 'invalid') return <Page><Nothing title="You left the visit" action={<Button onClick={onDone}>Back to the visit</Button>} /></Page>;
  return (
    <RoomView backgrounds={v.settings.backgrounds} room={room} media={media} t={t} lang="en" features={v.settings.features} staff visitId={v.id} member={v.member} ticket={seat.ticket} tabs={tabs} quickReplies={v.settings.quickReplies} unreachable={unreachable} noConsent={noConsent} onLeave={onDone}
      dropped={room.dropped ? { title: `${room.dropped.name} lost the connection`, text: room.dropped.member ? <>Call <CallNumber v={v} /></> : undefined, actions: <>{logCall}<Button type="text" onClick={() => room.actions.clearDropped()}>Close</Button></> }
        : v.late && v.can.host && v.member && !waiting ? { title: `${v.member.name} has not joined`, text: <>Call <CallNumber v={v} /></>, actions: <><SendLinkAgain {...tools} />{logCall}</> } : null}
      recorder={{ level: sound.on ? sound.level : null, quiet: sound.quiet > 15, saving: sound.saving, problem: sound.problem, retry: sound.retry }}
      header={<><b>{v.member?.name ?? v.appointment.title}</b><span>{minutes} min</span>{v.modality === 'audio_only' && <Status tone="info">Audio only</Status>}{endsIn <= v.settings.endWarningMinutes && endsIn > -60 && <Status tone={endsIn <= 0 ? 'bad' : 'warn'}>{endsIn > 0 ? `${endsIn} min left` : 'Past scheduled end'}</Status>}<span className="vv-bell"><SosBell /></span></>} />
  );
}
async function frameOf(stream: MediaStream): Promise<Blob> {
  const el = document.createElement('video'); el.muted = true; el.playsInline = true; el.srcObject = stream; await el.play(); if (!el.videoWidth) await new Promise((r) => { el.onresize = r; window.setTimeout(r, 1500); });
  const canvas = document.createElement('canvas'); canvas.width = el.videoWidth; canvas.height = el.videoHeight; canvas.getContext('2d')!.drawImage(el, 0, 0); el.srcObject = null;
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('The picture could not be taken.'))), 'image/jpeg', 0.92));
}

/** What staff may need in a hurry: the emergency numbers, where the member is, and who to call. Never hidden behind a setting. */
export function MemberSafety({ v, onPage = false, numberShown = false }: Pick<Tools, 'v'> & { /** The page has named the safety hold at its top. */ onPage?: boolean; /** The number to call already stands on the page. */ numberShown?: boolean }) {
  if (v.group) return <GroupSafety v={v} />;
  const m = v.member; const place = v.checks.location ? `${v.checks.location.description}, ${v.checks.location.state}` : null;
  // At the office the member is with the staff: the numbers close the card and nothing is missing about where somebody is.
  const atOffice = v.place === 'in_person' && v.appointment.kind === 'office visit';
  return (
    <div className="vv-stack">
      {!atOffice && <div className="vv-emergency"><b>Emergency: call <a href="tel:911">911</a></b><span>{place ? `The member is at ${place}.` : 'Member location is not confirmed.'}</span>{!place && m?.homeOnFile && <span>Home address on file, not confirmed: {[m.homeOnFile.place, m.homeOnFile.state].filter(Boolean).join(', ')}</span>}<span>Mental health crisis: call or text <a href="tel:988">988</a></span></div>}
      {m?.safetyHold && !onPage && <Notice of={[{ tone: 'warn', title: 'Safety hold', why: 'Read the safety instructions before you contact this member.', action: <a href={`/o/member/${m.id}?group=record`} target="_blank" rel="noreferrer">Safety instructions</a> }]} />}
      {!m ? <p className="vv-quiet">No member on this appointment</p> : <><Facts items={[['Language', <MemberLanguage key="l" v={v} />], !numberShown && ['Number to call', <CallNumber key="c" v={v} />], ...(m.emergencyContacts.length ? m.emergencyContacts.map((c): [string, string] => ['Emergency contact', [c.name, c.relationship, c.phone && formatPhone(c.phone)].filter(Boolean).join(', ')]) : [['Emergency contact', 'None on file'] as [string, string]])]} /></>}
      {atOffice && <p className="vv-quiet">Emergency: call <a href="tel:911">911</a>. Mental health crisis: call or text <a href="tel:988">988</a>.</p>}
    </div>
  );
}

/** Notes typed during the visit. They are kept as they are typed and become the text of the visit note. */
export function Notes({ v, refresh, beside }: Tools & { beside?: boolean }) {
  const { message } = App.useApp(); const { can } = useMeta(); const [text, setText] = useState(v.staffNotes.text); const [saved, setSaved] = useState(v.staffNotes.at); const [failed, setFailed] = useState(false); const [busy, setBusy] = useState(false); const last = useRef(v.staffNotes.text);
  const save = useCallback(async (words: string) => { if (words === last.current) return; try { const r = await saveStaffNotes(v.id, words); last.current = words; setSaved(r.at); setFailed(false); } catch { setFailed(true); } }, [v.id]);
  useEffect(() => { if (v.note || text === last.current) return undefined; const timer = window.setTimeout(() => void save(text), failed ? 5000 : 900); return () => window.clearTimeout(timer); }, [text, v.note, save, failed]);
  const open = async () => { setBusy(true); try { await save(text); const id = v.note?.id ?? (await startVisitNote(v.id)).id; refresh(); if (beside) window.open(`/notes/${id}`, 'visit-note', 'popup,width=820,height=900'); else window.location.assign(`/notes/${id}`); } catch (e) { void message.error(errorText(e)); } finally { setBusy(false); } };
  return (
    <div className="vv-stack">
      {v.note ? <p><Link to={`/notes/${v.note.id}`} {...(v.status === 'ended' ? {} : { target: '_blank' })}>{v.note.number}</Link>: {noteStatusLabel(v.note)}</p> : <><Input.TextArea aria-label="Notes" autoSize={{ minRows: beside ? 12 : 4, maxRows: 24 }} maxLength={20000} value={text} onChange={(e) => setText(e.target.value)} onBlur={() => void save(text)} placeholder={v.place === 'in_person' ? 'What happened, what you saw and what you did' : 'Added to the note after the visit.'} /><p className={failed ? 'vv-late' : 'vv-quiet'} role="status">{failed ? 'Not saved. Retrying.' : saved ? `Saved ${formatDateTime(saved)}` : v.place === 'in_person' ? 'The note of this visit begins with these words.' : ''}</p></>}
      {v.member && (v.note || can('note.create')) && beside && <div><Button icon={<Icon name="note" />} loading={busy} onClick={() => void open()}>{v.note ? 'Open note' : 'Write note'}</Button></div>}
    </div>
  );
}
