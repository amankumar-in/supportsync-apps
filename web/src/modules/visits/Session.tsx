// A session without a video room: by phone or in person. Staff say who takes part, start it, may record it with their own device after everyone there
// said yes, and end it. A call that was made on another phone is entered by hand and marked so.
// Precedents: Abridge (one button to record a visit in the room), Epic telephone encounter. Requirements: TELE-046 to 049, 073 to 083, 106, 126.
import { App, Button, Form, Input, InputNumber, Progress, Radio } from 'antd';
import dayjs from 'dayjs';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { formatClock } from '../../lib/format';
import { DateInput } from '../../platform/FieldInput';
import { Choose } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Facts, Lead, Section } from '../../ui/Page';
import { act } from '../cards/data';
import { CallNumber } from './CallNumber';
import { LineCall, LineCalls } from './LineCall';
import { Ask, needed, neededText } from './Ask';
import { clock, isConsentStop, stopLink, type Here, type Person, type Recs, type VisitView } from './api';
import { canRecord, openMicrophone, sayAloud, useSound } from './sound';
import type { Tools } from './tools';
import { Why } from '../../platform/Why';

/** Why nothing is recorded, with what to do instead, said once. */
const byHand = (why: string) => (/write the note/i.test(why) ? why : `${why} Write the note yourself.`);
const ROLES = ['Member', 'Parent or guardian', 'Family member', 'Caregiver', 'Interpreter', 'Representative', 'Staff', 'Other'];
/** Who is expected: the member, unless somebody was entered. */
export const expected = (v: VisitView): Person[] => (v.people.length ? v.people : v.member ? [{ name: v.member.name, role: 'Member' }] : []);
/** The words that are read aloud before a recording. */
const NOTICE = { en: 'We would like to record the sound of this session, to write the note from it. Do you agree? Saying no will not change your services.', es: 'Queremos grabar el sonido de esta sesión para escribir la nota. ¿Está de acuerdo? Si dice que no, sus servicios no cambiarán.' };

/** The names and roles of the people, one line each. */
export function PeopleFields({ name = 'people' }: { name?: string }) {
  return (
    <Form.List name={name} rules={[{ validator: (_, x: unknown[] | undefined) => (x?.length ? Promise.resolve() : Promise.reject(new Error('Add participants.'))) }]}>{(rows, { add, remove }, { errors }) => (
      <div className="vv-people-fields l-grid l-g8">
        {rows.map((r) => <div key={r.key}><Form.Item name={[r.name, 'name']} rules={neededText('Name')}><Input maxLength={80} placeholder="Name" aria-label="Name" /></Form.Item><Form.Item name={[r.name, 'role']} rules={needed('Role')}><Choose label="Role" placeholder="Role" options={ROLES.map((x) => ({ value: x, label: x }))} /></Form.Item><Button type="text" icon={<Icon name="close" />} aria-label="Remove person" onClick={() => remove(r.name)} /></div>)}
        <div><Button icon={<Icon name="plus" />} onClick={() => add({ name: '', role: undefined })}>Add person</Button></div><Form.ErrorList errors={errors} />
      </div>
    )}</Form.List>
  );
}

export function StartSession({ v, set, onClose, onConsent }: Pick<Tools, 'v' | 'set'> & { onClose: () => void; onConsent: (again: () => Promise<void>) => void }) {
  return (
    <Ask title={v.place === 'phone' ? 'Start phone visit' : 'Start session'} ok={v.place === 'phone' ? 'Start phone visit' : 'Start session'} wide start={{ people: expected(v) }} onClose={onClose}
      onOk={async (x: { people?: Person[] }) => { try { set(await act<VisitView>('start_session', { visit_id: v.id, people: x.people })); } catch (e) { if (isConsentStop(e)) { window.setTimeout(() => onConsent(async () => set(await act<VisitView>('start_session', { visit_id: v.id, people: x.people, ask_consent: true }))), 0); return; } throw e; } }}>
      {v.place === 'phone' && <><p>Call <CallNumber v={v} /></p><p>{v.line && v.line.mode !== 'off' ? 'Use Call member to call from the agency line, or your own phone.' : 'The agency line isn’t connected, so call from your own phone.'}</p></>}
      <Form.Item label="Participants" required><PeopleFields /></Form.Item>
    </Ask>
  );
}
interface ByHand { start?: string; minutes?: number; phone?: string; people?: Person[] }
export function EnterByHand({ v, set, onClose, onConsent }: Pick<Tools, 'v' | 'set'> & { onClose: () => void; onConsent: (again: () => Promise<void>) => void }) {
  const enter = (x: ByHand, later = false) => act<VisitView>('enter_phone_visit', { visit_id: v.id, started_at: dayjs(x.start).toISOString(), minutes: x.minutes, phone: x.phone, people: x.people, ...(later ? { ask_consent: true } : {}) });
  return (
    <Ask title="Log phone visit" ok="Log phone visit" wide start={{ start: v.appointment.start, minutes: null, phone: v.checks.callback?.phone ?? v.member?.call.phone ?? '', people: expected(v) }} onClose={onClose}
      onOk={async (x: ByHand) => { try { set(await enter(x)); } catch (e) { if (isConsentStop(e)) { window.setTimeout(() => onConsent(async () => set(await enter(x, true))), 0); return; } throw e; } }}>
      <p>For a call made on another phone. The entry is marked as manual.</p>
      <div className="vv-half"><Form.Item name="start" label="Start" rules={needed('Start time')}><DateInput showTime /></Form.Item><Form.Item name="minutes" label="Duration (minutes)" rules={needed('Duration')}><InputNumber className="ss-full" min={1} max={600} /></Form.Item></div>
      <Form.Item name="phone" label="Number called" rules={neededText('Phone number')}><Input inputMode="tel" maxLength={40} /></Form.Item><Form.Item label="Participants" required><PeopleFields /></Form.Item>
    </Ask>
  );
}
export function ChangePeople({ v, set, onClose }: Pick<Tools, 'v' | 'set'> & { onClose: () => void }) {
  return <Ask title="Edit participants" ok="Save" wide start={{ people: expected(v) }} onClose={onClose} onOk={async (x: { people?: Person[] }) => { set(await act<VisitView>('set_session_people', { visit_id: v.id, people: x.people })); }}>{v.here && <p>Recording pauses until the new participant answers.</p>}<Form.Item><PeopleFields /></Form.Item></Ask>;
}

/** Each person's answer to being recorded, said aloud. Nothing is chosen beforehand. */
function RecordAsk({ v, names, resume, onClose, onDone }: { v: VisitView; names: Person[]; resume: boolean; onClose: () => void; onDone: (r: { recording: Here | null; declined: string | null }) => Promise<void> }) {
  const [lang, setLang] = useState<'en' | 'es'>(v.member?.language === 'spanish' ? 'es' : 'en'); const [form] = Form.useForm<{ said?: string[] }>(); const said = Form.useWatch('said', form); const no = Boolean(said?.includes('no'));
  return (
    <Ask form={form} title={resume ? 'Resume recording' : 'Record session'} ok={no ? 'Save without recording' : resume ? 'Resume recording' : 'Record session'} wide onClose={onClose} onOk={async (x: { said?: string[] }) => { await onDone(await act(resume ? 'resume_session_recording' : 'start_session_recording', { visit_id: v.id, people: names.map((p, i) => ({ ...p, agreed: x.said?.[i] === 'yes' })) })); }}>
      <div className="vv-script"><header><b>Read aloud</b><Radio.Group size="small" optionType="button" value={lang} onChange={(e) => setLang(e.target.value as 'en')} options={[{ value: 'en', label: 'English' }, { value: 'es', label: 'Spanish' }]} /></header><p lang={lang}>{NOTICE[lang]}</p><Button size="small" icon={<Icon name="speaker" />} onClick={() => sayAloud(NOTICE[lang], lang)}>Play aloud</Button></div>
      {names.map((p, i) => <Form.Item key={p.name} name={['said', i]} label={`${p.name} (${p.role}) said`} rules={needed('An answer')}><Choose label={`${p.name}’s answer`} options={[{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }]} /></Form.Item>)}
      <p className="vv-quiet">If anyone declines, the session is not recorded and you write the note manually.</p>
    </Ask>
  );
}

type Dialog = 'record' | 'resume' | 'withdraw' | 'people';
/** The session while it runs: its time, who is here, and the recording on this device. */
export function RunningSession({ v, set, refresh, run, busy, recs, onEnded, checks, first }: Tools & { recs: Recs | undefined; onEnded: () => void; checks: ReactNode; /** What stands first: the place to write during a visit in person, whose head says when it started and ends it. */ first?: ReactNode }) {
  const { message } = App.useApp(); const [ask, setAsk] = useState<Dialog | null>(null); const [mic, setMic] = useState<MediaStream | null>(null); const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(t); }, []);
  useEffect(() => () => { mic?.getTracks().forEach((t) => t.stop()); }, [mic]);
  const here = v.here; const mine = here && mic ? here.id : null; const tracks = useMemo(() => mic?.getAudioTracks() ?? [], [mic]); const saved = useCallback(() => refresh(), [refresh]);
  const sound = useSound({ visitId: v.id, run: mine, state: here?.state ?? 'on', tracks, onSaved: saved }); const people = expected(v); const waiting = people.filter((p) => !here?.consents.some((c) => c.name === p.name && c.agreed));
  // The microphone is opened before the question, so that nobody answers for nothing. Without a recording it is closed again.
  const keep = useRef(false); const listen = async () => { try { setMic(await openMicrophone()); return true; } catch (e) { void message.error((e as Error).message); return false; } };
  const stops = recs?.gate.recording ?? []; const minutes = Math.max(0, (now - new Date(v.startedAt ?? now).getTime()) / 1000);
  const answered = async (r: { recording: Here | null; declined: string | null }) => { if (r.declined && !r.recording) { void message.info(`${r.declined} declined. The session is not recorded. Write the note yourself.`, 8); } refresh(); };
  const stop = () => run(() => act('stop_session_recording', { visit_id: v.id })).then(() => { setMic(null); refresh(); });
  const end = async () => { const next = await run(() => act<VisitView>('end_session', { visit_id: v.id })); if (next) { set(next); onEnded(); } };
  return (
    <>
      {v.place !== 'in_person' && <Lead icon={v.place === 'phone' ? 'phone' : 'visit'} tone="here" title={`${v.place === 'phone' ? 'Phone visit' : 'Session'} running for ${clock(minutes)}`} actions={v.can.host && <>{v.place === 'phone' && <LineCall v={v} set={set} />}<Button type="primary" loading={busy} onClick={() => void end()}>{v.place === 'phone' ? 'End phone visit' : 'End session'}</Button></>}>Started {formatClock(v.startedAt)}{people.length ? ` with ${people.map((p) => p.name).join(', ')}` : ''}{v.place === 'phone' && <><br /><CallNumber v={v} /></>}</Lead>}
      {v.place === 'phone' && <LineCalls v={v} />}
      {first}
      {checks}
      {(here || !canRecord() || stops.length > 0 || (recs && !recs.enabled) || v.can.host || Boolean(recs?.recordings.length) || sound.saving || sound.problem) && <Section title="Recording" extra={here && v.can.host ? <Button type="text" size="small" onClick={() => setAsk('withdraw')}>Withdraw consent</Button> : undefined}>
        {!here && (stops.length > 0 || (recs && !recs.enabled) ? (
          <div className="vv-stack"><p>{byHand(recs && !recs.enabled && !stops.length ? 'Recording is off for your agency.' : stops[0]?.text ?? '')}<Why rule={`visit.${stops[0]?.key ?? 'off'}`} /></p>{stops[0]?.to && <Link to={stops[0].to}>{stopLink(stops[0].to)}</Link>}</div>
        ) : !canRecord() ? <p>This browser can’t record audio. Use a current version of Chrome, Edge, Firefox, or Safari.</p> : v.can.host && <div className="vv-stack"><p>This device records audio after everyone present consents.</p><div><Button data-saves icon={<Icon name="record" />} onClick={() => void listen().then((ok) => { if (ok) setAsk('record'); })}>Record session</Button></div></div>)}
        {here && (
          <div className="vv-recording l-mid l-flex l-wrap l-g12" role="status">
            <span className={`vv-mark l-mid l-iflex l-strong l-g4 is-${here.state}`}><Icon name={here.state === 'on' ? 'record' : 'pause'} on />{here.state === 'on' ? 'Recording' : 'Recording paused'}</span>
            {mine && here.state === 'on' && <Progress className="vv-meter" percent={sound.level} showInfo={false} size="small" aria-label="Microphone level" />}
            <span className="vv-row">
              {!mine && <Button data-saves onClick={() => void listen()}>Record on this device</Button>}
              {here.state === 'on' ? <Button icon={<Icon name="pause" />} disabled={busy} onClick={() => void run(() => act('pause_session_recording', { visit_id: v.id })).then(refresh)}>Pause</Button> : <Button icon={<Icon name="record" />} disabled={busy} onClick={() => (waiting.length ? setAsk('resume') : void run(() => act('resume_session_recording', { visit_id: v.id, people: [] })).then(refresh))}>Resume</Button>}
              <Button icon={<Icon name="stop" />} disabled={busy} onClick={() => void stop()}>Stop</Button>
            </span>
            {!mine && <p>Recording is running on another page or device.</p>}
            {here.state === 'paused' && waiting.length > 0 && <p>Awaiting consent from {waiting.map((p) => p.name).join(', ')}.</p>}
            {mine && here.state === 'on' && sound.quiet > 15 && <p className="vv-late">No audio detected. Check that the microphone is on and nearby.</p>}
            <p className="vv-quiet">Keep this page open: a locked phone stops the microphone.</p>
          </div>
        )}
        {!here && !sound.saving && Boolean(recs?.recordings.length) && <p className="vv-quiet">Recorded: {recs!.recordings.map((r) => `${formatClock(r.started_at ?? r.created_at)}, ${clock(r.seconds ?? 0)}`).join('; ')}</p>}
        {sound.saving && <p role="status">Saving the recording…</p>}{sound.problem && <p className="vv-late">{sound.problem} <Button size="small" onClick={sound.retry}>Try again</Button></p>}
      </Section>}
      <Section title="Participants" extra={v.can.host && <Button size="small" type="text" onClick={() => setAsk('people')}>Change</Button>}><Facts items={people.map((p): [string, string] => [p.role, p.name])} /></Section>
      {ask === 'record' && <RecordAsk v={v} names={people} resume={false} onClose={() => { setAsk(null); if (!keep.current) setMic(null); keep.current = false; }} onDone={async (r) => { keep.current = Boolean(r.recording); await answered(r); }} />}
      {ask === 'resume' && <RecordAsk v={v} names={waiting} resume onClose={() => setAsk(null)} onDone={answered} />}
      {ask === 'people' && <ChangePeople v={v} set={set} onClose={() => setAsk(null)} />}
      {ask === 'withdraw' && here && (
        <Ask title="Withdraw consent" ok="Stop recording" onClose={() => setAsk(null)} onOk={async (x: { name?: string }) => { const r = await act<{ ask: boolean }>('withdraw_recording_agreement', { visit_id: v.id, name: x.name }); setMic(null); refresh(); if (r.ask) void message.info('Ask them whether the recorded part is kept or deleted.', 8); }}>
          <p>Recording stops now and can’t restart in this session.</p><Form.Item name="name" label="Withdrawn by" rules={needed('Person')}><Choose label="Person" options={here.consents.filter((c) => c.agreed && c.role !== 'host').map((c) => ({ value: c.name, label: c.name }))} /></Form.Item>
        </Ask>
      )}
    </>
  );
}
/** When the session is over: the time it took. */
export const lengthOf = (v: VisitView): string | null => (v.byHand ? `${v.byHand.minutes} min` : v.startedAt && v.endedAt ? `${Math.max(1, Math.round((new Date(v.endedAt).getTime() - new Date(v.startedAt).getTime()) / 60_000))} min` : null);
