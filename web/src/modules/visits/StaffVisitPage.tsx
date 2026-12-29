// One visit, by video, by phone or in person, from getting ready to the note: the next step stands on top, the checks of a visit stand beside it, and
// everything that happened is folded below. The same page for each way of meeting, reached from the appointment, the member and the visit list.
// Precedents: Epic telehealth visit (checks beside the picture), SimplePractice appointment, Abridge (note draft with its evidence). Requirements: TELE-001 to 141.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Skeleton } from 'antd';
import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { ApiError, isMissing } from '../../lib/api';
import { agencyToday, formatClock, formatDate, formatDateTime } from '../../lib/format';
import { useSize } from '../../ui/size';
import { CallNumber } from './CallNumber';
import { useMeta } from '../../lib/meta';
import '../../styles/visits.css';
import { Icon } from '../../ui/Icon';
import { Columns, Facts, Fold, Folds, Head, Lead, MoreActions, Nothing, Notice, Page, Section, Side, Status } from '../../ui/Page';
import { act } from '../cards/data';
import { MemberFacts } from '../members/Head';
import { RestrictedRecord } from '../security/RestrictedRecords';
import { errorText } from './Ask';
import { NewDictation, useMyDictations } from './Dictations';
import { Brief } from './Brief';
import { Checks, ConsentFirst, openChecks, SpokenConsent } from './Checks';
import { Invite, SendLinkAgain } from './Invite';
import { GroupAttendance } from './GroupVisit';
import { MemberLanguage } from './CallNumber';
import { LiveVisit, MemberSafety, Notes } from './LiveVisit';
import { Attendance, logSummary, VisitLog } from './Log';
import { MemberSummary } from './MemberSummary';
import { VisitToday } from './Today';
import { SafetyCheckIn } from '../calendar/SafetyCheckIn';
import { NoteDraft } from './NoteDraft';
import { Outcome } from './Outcome';
import { LiveWords, RecordingRows, useLiveLines, useRecordings } from './Recordings';
import { EnterByHand, expected, lengthOf, RunningSession, StartSession } from './Session';
import { getDraft, getVisit, isConsentStop, kindOf, logFallback, noteStatusLabel, setModality, setOutcome, startVisitNote, takeSeat, type DraftPassage, type NoteDraft as Draft, type Seat, type VisitView } from './api';
import { useLocalMedia } from './devices';
import { Precall } from './parts';
import { LineCall } from './LineCall';
import { sendLeftOver } from './sound';
import { visitStrings } from './strings';
import type { Tools } from './tools';

const t = visitStrings('en'); type Dialog = 'outcome' | 'start' | 'byHand' | 'dictate' | 'attendance' | null;
export function StaffVisitPage() { const { id = '' } = useParams(); return <Visit key={id} id={id} />; }

function Visit({ id }: { id: string }) {
  const navigate = useNavigate(); const { message } = App.useApp(); const { can } = useMeta(); const client = useQueryClient(); const [params] = useSearchParams(); const media = useLocalMedia(); const phone = useSize() === 'phone';
  const [seat, setSeat] = useState<Seat | null>(null); const [busy, setBusy] = useState(false); const [ask, setAsk] = useState<Dialog>(null); const [spoken, setSpoken] = useState<{ id: string; name: string; why?: string; after?: () => void } | null>(null); const [first, setFirst] = useState<{ again: () => Promise<void> } | null>(null); const [now, setNow] = useState(() => Date.now());
  const q = useQuery({ queryKey: ['visit', id], queryFn: () => getVisit(id), refetchInterval: (x) => (x.state.data?.status === 'ended' ? 30_000 : seat ? 15_000 : 5_000), retry: (n, e) => !(e instanceof ApiError && e.status < 500) && n < 2 }); const v = q.data;
  const set = useCallback((next: VisitView) => { client.setQueryData(['visit', id], next); void client.invalidateQueries({ queryKey: ['visit-recordings', id] }); }, [id, client]); const refresh = useCallback(() => { void client.invalidateQueries({ queryKey: ['visit', id] }); void client.invalidateQueries({ queryKey: ['visit-recordings', id] }); }, [id, client]);
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 15_000); return () => window.clearInterval(timer); }, []);
  // Sound that could not be sent before (a lost connection, a closed page) goes out now.
  useEffect(() => { void sendLeftOver(id).then((r) => { if (r.sent) refresh(); }); }, [id, refresh]);
  const run = useCallback(async <T,>(work: () => Promise<T>, done?: string): Promise<T | null> => { setBusy(true); try { const result = await work(); if (done) void message.success(done); return result; } catch (e) { void message.error(errorText(e)); return null; } finally { setBusy(false); } }, [message]);
  const recs = useRecordings(v); const ended = v?.status === 'ended'; const held = !v?.outcome || ['completed', 'interrupted'].includes(v.outcome.value);
  const draft = useQuery({ queryKey: ['visit-draft', id], queryFn: () => getDraft(id), enabled: Boolean(ended && held && v?.can.host && (v.member || v.group) && can('note.create')) }); const setDraft = (d: Draft) => client.setQueryData(['visit-draft', id], (x: typeof draft.data) => (x ? { ...x, draft: d } : x)); const redraft = () => { void client.invalidateQueries({ queryKey: ['visit-draft', id] }); refresh(); };
  const voice = useMyDictations(Boolean(ended && held && v?.can.host && v.member && can('note.create')));
  const words = useLiveLines(v, false); const status = draft.data?.draft?.status;
  // The link of a notification leads to the draft.
  useEffect(() => { if (params.get('tab') === 'note' && status) document.getElementById('visit-draft')?.scrollIntoView({ block: 'start' }); }, [params, status]);

  const closed = useQuery({ queryKey: ['visit-restricted', id], queryFn: () => act<{ record_id: string | null }>('find_restricted_visit', { visit_id: id }), enabled: isMissing(q.error), retry: false });

  if (q.isPending || closed.isLoading) return <Page cards parts className="vv-visit"><Skeleton active /></Page>;
  if (!v) { const gone = q.error instanceof ApiError && q.error.status < 500; const page = <Page cards parts className="vv-visit"><Head title="Visit" tab="Visit" back={{ to: '/visits', label: 'Video and phone visits' }} /><Nothing title={gone ? errorText(q.error) : 'The visit could not be loaded'} action={!gone && <Button onClick={() => void q.refetch()}>Try again</Button>} /></Page>; return closed.data?.record_id ? <RestrictedRecord whole object="calendar_event" id={closed.data.record_id} title="Restricted visit" back={{ to: '/visits', label: 'Video and phone visits' }} other={page} /> : page; }

  const tools: Tools = { v, set, refresh, run, busy }; const video = v.place === 'video';
  const enter = async (later: boolean) => { setSeat(await takeSeat(id, later)); refresh(); };
  const start = async () => { setBusy(true); try { await enter(false); } catch (e) { if (isConsentStop(e)) setFirst({ again: () => enter(true) }); else void message.error(errorText(e)); } finally { setBusy(false); } };
  const here = v.place === 'in_person';
  const startHere = () => run(() => act<VisitView>('start_session', { visit_id: v.id, people: expected(v) })).then((n) => { if (n) set(n); });
  const writeNote = () => run(() => startVisitNote(v.id)).then((n) => { if (n) navigate(`/notes/${n.id}`); });
  const groupNote = () => run(() => act<{ id: string }>('start_group_note', { visit_id: v.id })).then((n) => { if (n) navigate(`/notes/groups/${n.id}`); });
  const mayNote = Boolean(v.member && (v.note || can('note.create')) && held); const open = openChecks(v);
  const mayDictate = Boolean(voice.data && !voice.data.stops.length && v.can.host && v.member && !(draft.data?.group));
  // In person and on the phone the visit goes on in its note: what was typed here is its first words. A recording waits for its draft on this page.
  const toNote = (next: VisitView) => next.place !== 'video' && !next.group && Boolean(next.member) && !next.note && can('note.create') && next.can.host && ['completed', 'interrupted'].includes(next.outcome?.value ?? '') && !(recs.data?.recordings.length) && !next.here;
  const dialogs = (
    <>
      {ask === 'attendance' && <GroupAttendance v={v} refresh={refresh} onClose={() => setAsk(null)} />}
      {ask === 'dictate' && v.member && <NewDictation visit={{ id: v.id, name: v.member.name }} templates={voice.data?.templates ?? []} onClose={() => setAsk(null)} />}
      {ask === 'outcome' && <Outcome v={v} set={(next) => { set(next); void client.invalidateQueries({ queryKey: ['visit-draft', id] }); if (toNote(next)) void run(() => startVisitNote(next.id)).then((n) => { if (n) navigate(`/notes/${n.id}`); }); }} onClose={() => setAsk(null)} onConsent={(o) => { const m = v.checks.consent.missing.find((x) => !x.waiting && (!v.group || v.group.members.some((g) => g.id === x.id && g.came))) ?? v.checks.consent.missing[0]; if (m) setSpoken({ id: m.id, name: m.name, why: `The outcome “${o.label}” needs the consent of ${m.name}. It is set as soon as the consent is recorded.`, after: () => void run(() => setOutcome(v.id, o.value, o.note)).then((n) => { if (n) { set(n); void client.invalidateQueries({ queryKey: ['visit-draft', id] }); } }) }); }} />}
      {ask === 'start' && <StartSession v={v} set={set} onClose={() => setAsk(null)} onConsent={(again) => setFirst({ again })} />}{ask === 'byHand' && <EnterByHand v={v} set={set} onClose={() => setAsk(null)} onConsent={(again) => setFirst({ again })} />}
      {first && <ConsentFirst v={v} askLater={v.place === 'phone' && v.byHand ? 'Save without consent' : 'Start and record consent'} again={first.again} onClose={() => setFirst(null)} onSpoken={setSpoken} />}{spoken && <SpokenConsent v={v} set={set} member={spoken} why={spoken.why} after={spoken.after} onClose={() => setSpoken(null)} />}
    </>
  );
  if (seat && !ended) return <div className="vv-staff-live"><LiveVisit {...tools} seat={seat} media={media} now={now} onSpoken={setSpoken} onBack={() => { setSeat(null); media.stop(); refresh(); }} onDone={() => { setSeat(null); media.stop(); refresh(); if (v.can.host) setAsk('outcome'); }} />{dialogs}</div>;

  const state = ended ? (v.outcome ? <Status tone={v.outcome.value === 'completed' ? 'good' : 'none'}>{v.outcome.label}</Status> : <Status tone="warn">Outcome not set</Status>) : v.status === 'open' ? <Status tone="good">In progress</Status> : <Status tone="info">Not started</Status>;
  const menu = [
    ...(v.member ? [{ key: 'chart', label: `${v.member.name}’s record`, icon: <Icon name="person" />, onClick: () => navigate(`/o/member/${v.member!.id}`) }] : []), ...(v.can.host && video && !ended ? [{ key: 'kind', label: v.modality === 'video' ? 'Switch to audio only' : 'Switch to video', icon: <Icon name={v.modality === 'video' ? 'phone' : 'video'} />, onClick: () => void run(() => setModality(v.id, v.modality === 'video' ? 'audio_only' : 'video').then(set)) }] : []),
    ...(v.can.host && v.place === 'phone' && v.status === 'not_started' ? [{ key: 'hand', label: 'Log phone visit', icon: <Icon name="edit" />, onClick: () => setAsk('byHand') }] : []), ...(v.can.host && (v.outcome || !ended) ? [{ key: 'outcome', label: v.outcome ? 'Change outcome' : 'Set outcome', icon: <Icon name="flag" />, onClick: () => setAsk('outcome') }] : []),
  ];
  const noteReady = status === 'ready' || status === 'making' || status === 'failed';
  // The title says whose visit it is and what kind, from the appointment; the line under it carries the day and how the visit stands.
  const title = v.group ? v.appointment.title : v.member ? `${v.member.name}’s ${v.place === 'video' && v.modality === 'audio_only' ? 'video visit, sound only' : v.appointment.kind}` : kindOf(v);
  const stands = ended ? [formatDate(v.byHand?.start ?? v.startedAt ?? v.appointment.start), lengthOf(v), v.byHand && 'entered manually'].filter(Boolean).join(', ') : v.status === 'open' && v.startedAt ? `Started ${formatClock(v.startedAt)}` : formatDateTime(v.appointment.start);
  const back = here ? { to: `/calendar?event=${v.appointment.occurrence ? `${v.appointment.id}_${v.appointment.occurrence}` : v.appointment.id}`, label: 'Calendar' } : { to: '/visits', label: 'Video and phone visits' };
  const endHere = () => run(() => act<VisitView>('end_session', { visit_id: v.id })).then((n) => { if (n) { set(n); setAsk('outcome'); } });
  // A visit starts on its own day, as on the calendar.
  const notYet = new Intl.DateTimeFormat('en-CA', { timeZone: v.appointment.timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(v.appointment.start)) > agencyToday();
  const step = !v.can.host || !here || ended || (notYet && v.status !== 'open') ? null : v.status === 'open' ? <Button type="primary" loading={busy} onClick={() => void endHere()}>End visit</Button> : <Button type="primary" loading={busy} onClick={() => void startHere()}>Start visit</Button>;
  const head = <Head title={title} tab="Visit" back={back} status={state} reach={phone ? step : undefined} about={<>{v.group && <span>{kindOf(v)}, {v.group.members.length + v.group.hidden} members</span>}<span>{[stands, v.appointment.staffName && !v.can.host && `with ${v.appointment.staffName}`].filter(Boolean).join(', ')}</span>{v.member && <MemberFacts id={v.member.id} />}</>} actions={<>{menu.length > 0 && <MoreActions items={menu} />}{!phone && step}</>} />;

  // The one next step of a visit that is over. A draft that waits brings its own.
  const next = !ended ? null : !v.outcome ? (v.can.host ? <Lead icon="flag" tone="warn" title="Set outcome" actions={<Button type="primary" onClick={() => setAsk('outcome')}>Set outcome</Button>}>The visit ended without an outcome.</Lead> : null)
    : v.group && held && v.can.host && !v.group.rollCallAt ? <Lead icon="group" tone="here" title="Take attendance" actions={<Button type="primary" onClick={() => setAsk('attendance')}>Take attendance</Button>}>{v.group.unknown.length ? `${v.group.unknown.map((u) => u.name).join(', ')} ${v.group.unknown.length === 1 ? 'is' : 'are'} not matched with a member yet.` : `${v.group.members.filter((m) => m.came).length} of ${v.group.members.length} members were in the visit.`}</Lead>
    : v.group && held && !noteReady && (v.group.session || (can('group_session.create') && can('note.create'))) ? <Lead icon="note" tone={v.group.session ? 'good' : 'here'} title={v.group.session ? 'Finish the group note' : 'Document the group'} actions={<Button type="primary" loading={busy} onClick={() => void groupNote()}>{v.group.session ? 'Open group note' : 'Write group note'}</Button>}>{v.group.session?.number ?? (v.staffNotes.text ? 'Your visit notes are included.' : 'Each member who came gets a note of their own.')}</Lead>
    : !mayNote || noteReady ? null : !v.note ? <Lead icon="note" tone="here" title="Document the visit" actions={<>{mayDictate && <Button icon={<Icon name="mic" />} onClick={() => setAsk('dictate')}>Dictate</Button>}<Button type="primary" loading={busy} onClick={() => void writeNote()}>Write note</Button></>}>{v.staffNotes.text ? 'Your visit notes are included.' : 'The service is documented by a signed note.'}</Lead>
    : v.note.status === 'draft' ? <Lead icon="note" tone="here" title="Finish and sign the note" actions={<Button type="primary" onClick={() => navigate(`/notes/${v.note!.id}`)}>Open note</Button>}>{v.note.number}, {noteStatusLabel(v.note).toLowerCase()}</Lead>
    : <Lead icon="ok" tone="good" title={v.note.status === 'pending_cosign' ? 'Note pending co-signature' : 'The note is signed'} actions={<Button onClick={() => navigate(`/notes/${v.note!.id}`)}>Open note</Button>}>{v.note.number}{v.note.signedAt ? `, ${formatDate(v.note.signedAt)}` : ''}</Lead>;

  // During a call or a visit in person the checks are the work, so they stand in the main column; on a phone the side column comes last.
  const checksFirst = !video && !ended && v.status === 'open';
  const side = (
    <>
      {!checksFirst && <Side title={v.group ? 'Members' : 'Visit checks'} extra={open > 0 && (!ended || v.group) ? <Status tone="warn">{open} open</Status> : undefined}><Checks {...tools} readOnly={ended} onSpoken={setSpoken} /></Side>}
      {ended ? v.outcome && <Side title="Outcome"><Facts items={[['Outcome', v.outcome.label], ['Set by', `${v.outcome.by ?? 'Staff'}, ${formatDateTime(v.outcome.at)}`], v.outcome.note && ['Comments', v.outcome.note]]} /></Side> : <>{video && <Side title="Link and guests"><Invite {...tools} /></Side>}<Side title="Member and safety"><MemberSafety v={v} onPage numberShown={here && v.status !== 'open' && Boolean(v.member)} /></Side></>}
    </>
  );
  const pathOf = (x: DraftPassage) => (x.recording && recs.data?.recordings.find((r) => r.id === x.recording)?.has_audio ? `/api/visits/${id}/recordings/${x.recording}/audio` : null); const lines = words.data?.lines.length ?? 0; const count = recs.data?.recordings.length ?? 0;
  const rest = (
    <Folds>
      {(count > 0 || Boolean(recs.data?.captures.length) || Boolean(recs.data?.open_with) || recs.data?.enabled) && <Fold title="Recordings" open={Boolean(recs.data?.captures.length)} summary={count ? `${count} ${count === 1 ? 'recording' : 'recordings'}` : recs.data?.open_with ? 'Restricted' : 'None'}><RecordingRows {...tools} /></Fold>}
      {lines > 0 && <Fold title="Live transcript" summary={`${lines} ${lines === 1 ? 'line' : 'lines'}`}><LiveWords v={v} live={false} /></Fold>}
      <Fold title="Participants" summary={video ? `${v.times.length} ${v.times.length === 1 ? 'person' : 'people'}` : (v.byHand?.people ?? v.people).map((p) => p.name).join(', ') || 'No participants'}><Attendance v={v} /></Fold><Fold title="Visit log" summary={logSummary(v)}><VisitLog {...tools} /></Fold>
    </Folds>
  );
  const draftPart = ended && draft.data && held && !(v.note && v.note.status !== 'draft' && !draft.data.draft) && (draft.data.draft || draft.data.can_make || count > 0) ? (
    <div id="visit-draft"><NoteDraft later={!v.outcome} key={draft.data.draft?.id} draft={draft.data.draft} stops={draft.data.stops} canMake={draft.data.can_make} templates={draft.data.templates} wishes={draft.data.wishes} reasons={draft.data.reasons} onChange={setDraft} refresh={redraft} pathOf={pathOf} side={status === 'ready' ? side : undefined}
      group={draft.data.group ? { speakers: draft.data.speakers, members: draft.data.members } : null} make={async (x) => { await act('draft_session_note', { visit_id: id, ...x }); redraft(); }} byHand={noteReady && mayNote && <Button onClick={() => void writeNote()}>Write manually</Button>} /></div>
  ) : null;
  const summary = ended && draft.data?.member_summary && v.can.host && held ? <MemberSummary visitId={id} spanish={v.member?.language === 'spanish'} canMake={!draft.data.stops.length} /> : null;

  // Before any call or visit: the member's safety instructions are named first, on every kind of visit.
  const hold = v.member?.safetyHold ? <Notice of={[{ tone: 'warn', title: 'Safety hold', why: 'Read the safety instructions before you contact this member.', action: <Link to={`/o/member/${v.member.id}?group=record`}>Safety instructions</Link> }]} /> : null;
  const eventKey = v.appointment.occurrence ? `${v.appointment.id}_${v.appointment.occurrence}` : v.appointment.id;
  // A check-in that still runs after the visit ended stays in sight with its check out: at the expected time somebody is alerted.
  if (ended) return <Page cards parts className="vv-visit">{head}{here && <SafetyCheckIn eventId={eventKey} offer={false} />}{next}{status === 'ready' ? <>{draftPart}{summary}{rest}</> : <Columns side={side}>{draftPart}{summary}{rest}</Columns>}{dialogs}</Page>;
  const waiting = v.seats.filter((s) => s.state === 'waiting'); const live = v.status === 'open';
  return (
    <Page cards parts className="vv-visit">{head}{hold}
      <Columns side={side}>
        {v.late && v.place !== 'phone' && <Lead icon="late" tone="warn" title={`${v.member?.name ?? 'The member'} ${video ? 'has not joined' : 'has not arrived'}`} actions={<span className="pg-line-do l-flex l-wrap l-g8">{video && v.can.host && v.member && <SendLinkAgain {...tools} />}<Button onClick={() => void run(() => logFallback(v.id, 'called_callback_number').then(set), 'Call logged')}>I called</Button><Button onClick={() => setAsk('outcome')}>Set outcome</Button></span>}>Scheduled for {formatClock(v.appointment.start)}.</Lead>}
        {waiting.length > 0 && <Lead icon="arrived" tone="here" title={`${waiting.map((s) => s.name).join(', ')} ${waiting.length === 1 ? 'is' : 'are'} waiting`}>Join to let {waiting.length === 1 ? 'them' : 'everyone'} in.</Lead>}
        {video ? <Section title="Camera and audio"><Precall quiet backgrounds={v.settings.backgrounds} media={media} t={t} lang="en" iceServers={v.media.checkServers} action={v.can.host || v.can.cosign ? <Button type="primary" size="large" block icon={<Icon name="video" />} loading={busy} onClick={() => void start()}>{live ? 'Join visit' : 'Start visit'}</Button> : <Button type="primary" size="large" block loading={busy} onClick={() => void start()}>Ask to join</Button>} /></Section>
          : live ? <RunningSession {...tools} recs={recs.data} onEnded={() => setAsk('outcome')} first={here ? <>{v.can.host && <Section title="Notes"><Notes {...tools} /></Section>}{v.member && <VisitToday visitId={v.id} memberId={v.member.id} />}</> : undefined} checks={<Section title="Visit checks" extra={open > 0 ? <Status tone="warn">{open} open</Status> : undefined}><Checks {...tools} onSpoken={setSpoken} /></Section>} />
          : here ? <Where v={v} open={open} />
          : <Lead icon={v.place === 'phone' ? 'phone' : 'visit'} tone="here" title={v.place === 'phone' ? 'Ready to call' : 'Ready to start'} actions={v.can.host && <>{v.place === 'phone' && <Button type={v.line && v.line.mode !== 'off' ? 'default' : 'primary'} onClick={() => setAsk('start')}>Start phone visit</Button>}{v.place === 'phone' && <LineCall primary v={v} set={set} onConsent={(again) => setFirst({ again })} />}</>}>{v.member && <>Language: <MemberLanguage v={v} />. </>}{open ? `${open} ${open === 1 ? 'check is' : 'checks are'} open. You can also confirm them during the ${v.place === 'phone' ? 'call' : 'session'}.` : 'Visit checks complete.'}</Lead>}
        {here && <SafetyCheckIn titled={!live} eventId={eventKey} offer={v.can.host} />}
        {v.member && !(here && live) && <VisitToday visitId={v.id} memberId={v.member.id} />}
        {v.member && <Section title="Pre-visit brief" extra={<Link to={`/o/member/${v.member.id}`}>{v.member.name}’s record</Link>}><Brief memberId={v.member.id} /></Section>}
        {v.can.host && !(here && live) && <Section title="Notes"><Notes {...tools} /></Section>}
        {live && <Folds><Fold title="Visit log" summary={logSummary(v)}><VisitLog {...tools} /></Fold></Folds>}
      </Columns>{dialogs}</Page>
  );
}

/** Before a visit in person: where it is and how to reach the member. The address is the appointment's, else the home on file, never a confidential one. */
function Where({ v, open }: { v: VisitView; open: number }) {
  const m = v.member; const w = v.appointment.where; const atHome = v.appointment.kind === 'home visit';
  // Only a home visit is held at the member's address: an office visit never says that theirs is missing.
  const home = atHome && m?.homeOnFile ? [m.homeOnFile.place, m.homeOnFile.state].filter(Boolean).join(', ') : null;
  return (
    <Section title="Where">
      <Facts items={[atHome ? ['Address', w?.address ?? home ?? 'Not on file'] : ['Place', w?.address ?? (v.appointment.kind === 'office visit' ? 'Office (no room assigned)' : 'Not set on the appointment')], w?.notes && ['Location notes', w.notes], m && ['Number to call', <CallNumber key="c" v={v} />], open > 0 && ['Visit checks', `${open} open, confirm ${open === 1 ? 'it' : 'them'} during the visit`]]} />
    </Section>
  );
}
