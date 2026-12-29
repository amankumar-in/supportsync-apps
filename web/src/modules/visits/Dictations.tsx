// Dictation: a staff member tells what happened, or brings a sound file, and gets a draft of the note in the chosen template. Files without a member
// wait in the list until somebody says who they are about. Only the person who dictated sees them. Precedent: Dragon Medical One and Epic Haiku dictation.
// Requirements: TELE-105, 121, 127.
import { Narrow } from '../../platform/Views';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Form, Input, Progress, Skeleton } from 'antd';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { LookupInput } from '../../platform/FieldInput';
import { Choose } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Fold, Folds, Head, Lead, MoreActions, Nothing, Notice, Page, Status } from '../../ui/Page';
import { act } from '../cards/data';
import '../../styles/visits.css';
import { MemberFacts } from '../members/Head';
import { clock, type Dictation, type NoteDraft as Draft, type OneDictation, type Stop } from './api';
import { Ask, errorText, needed } from './Ask';
import { NoteDraft } from './NoteDraft';
import { Lines, Player, usePlayback } from './playback';
import { openMicrophone, recordType } from './sound';

const MOST = 60 * 1024 * 1024;
const soundPath = (id: string) => `/api/visits/dictations/${id}/audio`;
interface Mine { stops: Stop[]; templates: Array<{ id: string; name: string }>; dictations: Dictation[]; waiting: number }
const isDone = (d: Dictation) => Boolean(d.note_id) || d.draft === 'approved';
function stateOf(d: Dictation) {
  if (isDone(d)) return <Status tone="good">Used in a note</Status>; if (d.status === 'failed') return <Status tone="bad">No transcript</Status>; if (d.status === 'listening') return <Status tone="info">Transcribing</Status>;
  if (!d.member_id) return <Status tone="warn">Member needed</Status>; if (d.draft === 'ready') return <Status tone="warn">Draft to review</Status>; if (d.draft === 'making') return <Status tone="info">Drafting</Status>;
  return d.draft === 'failed' ? <Status tone="bad">No draft</Status> : <Status tone="none">No draft</Status>;
}

/** The person's dictations, and what stops them from dictating. */
export const useMyDictations = (enabled = true) => useQuery({ queryKey: ['my-dictations'], enabled, queryFn: () => act<Mine>('list_my_dictations', {}), refetchInterval: (x) => (x.state.data?.dictations.some((d) => d.status === 'listening' || d.draft === 'making') ? 4000 : false) });

/** A person's dictations, a view of Notes (`/notes?tab=dictations`; a page of its own until 2026-12-26). Its two states stand in `?state=`. */
export function Dictations() {
  const [params, setParams] = useSearchParams(); const [adding, setAdding] = useState(false); const tab = params.get('state') === 'done' ? 'done' : 'open';
  const setState = (k: string) => { const next = new URLSearchParams(params); if (k === 'done') next.set('state', 'done'); else next.delete('state'); setParams(next, { replace: true }); };
  const q = useMyDictations();
  const all = q.data?.dictations ?? []; const open = all.filter((d) => !isDone(d)); const done = all.filter(isDone); const stop = q.data?.stops[0];
  return (
    <>
      <Notice of={[stop && { tone: 'info', title: 'Dictation is off', why: stop.text }]} />
      {q.error ? <Nothing title="The dictations could not be loaded" action={<Button onClick={() => void q.refetch()}>Try again</Button>}>{errorText(q.error)}</Nothing> : q.isPending ? <Skeleton active /> : (
        <>
          <div className="ss-list-toolbar">
            <Narrow label="Show" value={tab} onChange={setState} options={[{ value: 'open', label: open.length ? `To do (${open.length})` : 'To do' }, { value: 'done', label: done.length ? `Used in a note (${done.length})` : 'Used in a note' }]} />
            <span className="ss-toolbar-spacer" />
            {!stop && <Button type="text" icon={<Icon name="mic" />} onClick={() => setAdding(true)}>New dictation</Button>}
          </div>
          <DataTable<Dictation> opens={{ to: (d) => `/dictations/${d.id}` }} rowKey="id" dataSource={tab === 'done' ? done : open} pagination={{ pageSize: 50, hideOnSinglePage: true, showSizeChanger: false }} scroll={{ x: 'max-content' }} cards={['Status', 'Member', 'Date', 'Length']} locale={{ emptyText: <Nothing sign="check" title="No dictations" /> }} columns={[
            { title: 'Name', render: (_, d) => <strong>{d.name}</strong> }, { title: 'Member', render: (_, d) => d.member ?? '' }, { title: 'Status', render: (_, d) => stateOf(d) },
            { title: 'Length', align: 'right', render: (_, d) => (d.seconds ? clock(d.seconds) : '') }, { title: 'Date', render: (_, d) => formatDateTime(d.made_at) },
          ]} />
        </>
      )}
      {adding && <NewDictation templates={q.data?.templates ?? []} onClose={() => setAdding(false)} />}
    </>
  );
}

// ---------- A new one ----------

interface Taken { sound: Blob; name: string | null; seconds: number | null }
/** Records with the microphone of this device or takes a file. The sound stays in this window until it is saved. */
function SoundInput({ value, onChange }: { value?: Taken | null; onChange?: (v: Taken | null) => void }) {
  const [state, setState] = useState<'idle' | 'on' | 'paused'>('idle'); const [problem, setProblem] = useState<string | null>(null); const [seconds, setSeconds] = useState(0); const [level, setLevel] = useState(0); const [quiet, setQuiet] = useState(0); const file = useRef<HTMLInputElement>(null);
  const live = useRef<{ rec: MediaRecorder; stream: MediaStream; ctx: AudioContext; parts: Blob[]; drop: boolean; heard: () => number } | null>(null); const time = useRef(0);
  const address = useMemo(() => (value ? URL.createObjectURL(value.sound) : null), [value]); useEffect(() => () => { if (address) URL.revokeObjectURL(address); }, [address]);
  useEffect(() => () => { const l = live.current; if (l) { l.drop = true; if (l.rec.state !== 'inactive') l.rec.stop(); } }, []);
  useEffect(() => {
    if (state !== 'on') return undefined; let silent = 0;
    const t = window.setInterval(() => { time.current += 0.5; setSeconds(Math.floor(time.current)); const x = live.current?.heard() ?? 0; setLevel(x); silent = x > 2 ? 0 : silent + 0.5; setQuiet(silent); }, 500); return () => window.clearInterval(t);
  }, [state]);
  const start = async () => {
    setProblem(null); const type = recordType(); if (!type) { setProblem('This browser can’t record sound. Upload a file instead.'); return; }
    try {
      const stream = await openMicrophone(); const ctx = new AudioContext(); const meter = ctx.createAnalyser(); meter.fftSize = 1024; ctx.createMediaStreamSource(stream).connect(meter); const wave = new Float32Array(meter.fftSize);
      const rec = new MediaRecorder(stream, { mimeType: type, audioBitsPerSecond: 32_000 }); const l = { rec, stream, ctx, parts: [] as Blob[], drop: false, heard: () => { meter.getFloatTimeDomainData(wave); return Math.min(100, Math.round(Math.sqrt(wave.reduce((a, x) => a + x * x, 0) / wave.length) * 400)); } };
      rec.ondataavailable = (e) => { if (e.data.size) l.parts.push(e.data); };
      rec.onstop = () => { stream.getTracks().forEach((x) => x.stop()); void ctx.close(); live.current = null; if (!l.drop) { setState('idle'); onChange?.({ sound: new Blob(l.parts, { type }), name: null, seconds: Math.max(1, Math.round(time.current)) }); } };
      live.current = l; time.current = 0; setSeconds(0); setQuiet(0); onChange?.(null); rec.start(2000); setState('on');
    } catch (e) { setProblem(errorText(e, 'The microphone could not be opened.')); }
  };
  const pause = () => { live.current?.rec.pause(); setState('paused'); setLevel(0); }; const resume = () => { live.current?.rec.resume(); setState('on'); };
  const pick = (f: File | undefined) => { setProblem(null); if (!f) return; if (!/^(audio|video)\//.test(f.type)) { setProblem('Select an audio file, such as MP3, M4A, or WAV.'); return; } if (f.size > MOST) { setProblem('The file is larger than 60 MB. Choose a shorter one.'); return; } onChange?.({ sound: f, name: f.name.replace(/\.[^.]+$/, ''), seconds: null }); };
  return (
    <div className="vv-take l-grid l-g12">
      {state !== 'idle' ? (
        <><p className="l-mid l-flex l-g8" role="status"><Icon name={state === 'on' ? 'record' : 'pause'} on={state === 'on'} /><b>{state === 'on' ? 'Recording' : 'Paused'}</b><span className="ss-num">{clock(seconds)}</span>{state === 'on' && <Progress className="vv-meter" percent={level} showInfo={false} size="small" aria-label="Microphone level" />}</p>
          {quiet > 8 && <p className="vv-late">No audio detected. Check the microphone.</p>}
          <div className="vv-row">{state === 'on' ? <Button icon={<Icon name="pause" />} onClick={pause}>Pause</Button> : <Button icon={<Icon name="mic" />} onClick={resume}>Resume</Button>}<Button icon={<Icon name="stop" />} onClick={() => live.current?.rec.stop()}>Done</Button></div></>
      ) : value ? (
        <><p><b>{value.name ?? 'Recording'}</b>{value.seconds ? `, ${clock(value.seconds)}` : ''}</p>{address && <audio controls src={address} aria-label="Playback" />}<div className="vv-row"><Button onClick={() => onChange?.(null)}>Start over</Button></div></>
      ) : <div className="vv-row"><Button data-saves icon={<Icon name="mic" />} onClick={() => void start()}>Record</Button><Button icon={<Icon name="upload" />} onClick={() => file.current?.click()}>Upload a file</Button></div>}
      {problem && <p className="vv-late" role="alert">{problem}</p>}<input ref={file} type="file" accept="audio/*,video/mp4,video/webm" hidden aria-label="Audio file" onChange={(e) => { pick(e.target.files?.[0]); e.target.value = ''; }} />
    </div>
  );
}
/** From the list, or after a session (`visit`), where the member is known. */
export function NewDictation({ templates, visit, onClose, onSaved }: { templates: Array<{ id: string; name: string }>; visit?: { id: string; name: string }; onClose: () => void; onSaved?: () => void }) {
  const navigate = useNavigate(); const client = useQueryClient(); const [form] = Form.useForm(); const taken = Form.useWatch<Taken | null | undefined>('sound', form);
  const save = async (v: { sound: Taken; member?: string; template?: string; name?: string }) => {
    const q = new URLSearchParams({ name: v.name?.trim() || v.sound.name || 'Dictation', ...(visit ? { visit: visit.id } : v.member ? { member: v.member } : {}), ...(v.template ? { template: v.template } : {}), ...(v.sound.seconds ? { seconds: String(v.sound.seconds) } : {}) });
    const d = await api<OneDictation>(`/api/visits/dictations?${q.toString()}`, { method: 'POST', body: v.sound.sound, headers: { 'Content-Type': v.sound.sound.type || 'audio/webm' } });
    void client.invalidateQueries({ queryKey: ['my-dictations'] }); onSaved?.(); navigate(`/dictations/${d.id}`);
  };
  return (
    <Ask form={form} title={visit ? 'Dictate note' : 'New dictation'} ok="Save dictation" okOff={!taken} onClose={onClose} onOk={save as never}>
      <p>Dictate after the session, without the member present.</p>
      <Form.Item name="sound" label="Audio"><SoundInput /></Form.Item>
      {!visit && <Form.Item name="member" label="Member"><LookupInput object="member" /></Form.Item>}
      {templates.length > 0 && <Form.Item name="template" label="Template"><Choose label="Template" options={templates.map((t) => ({ value: t.id, label: t.name }))} /></Form.Item>}
      {!visit && <Form.Item name="name" label="Name"><Input maxLength={160} /></Form.Item>}
    </Ask>
  );
}

// ---------- One dictation ----------

export function DictationPage() {
  const { id = '' } = useParams(); const navigate = useNavigate(); const client = useQueryClient(); const { message } = App.useApp(); const p = usePlayback(); const [ask, setAsk] = useState<'delete' | 'member' | null>(null); const [busy, setBusy] = useState(false); const key = ['dictation', id];
  const q = useQuery({ queryKey: key, queryFn: () => act<OneDictation>('get_dictation', { dictation_id: id }), refetchInterval: (x) => (x.state.data?.status === 'listening' ? 2500 : false) });
  const put = (d: OneDictation) => { client.setQueryData(key, d); void client.invalidateQueries({ queryKey: ['my-dictations'] }); }; const d = q.data; const back = { to: '/notes?tab=dictations', label: 'Dictations' };
  if (q.error) return <Page cards parts><Head title="Dictation" back={back} /><Nothing title="The dictation could not be loaded" action={<Button onClick={() => void q.refetch()}>Try again</Button>}>{errorText(q.error)}</Nothing></Page>;
  if (!d) return <Page cards parts><Head title="Dictation" back={back} /><Skeleton active /></Page>;
  const used = d.draft?.status === 'approved'; const again = async () => { setBusy(true); try { put(await act<OneDictation>('retry_dictation', { dictation_id: id })); } catch (e) { void message.error(errorText(e)); } finally { setBusy(false); } };
  const words = d.words ?? []; const menu = [...(d.member && !d.visit_id && !used ? [{ key: 'member', label: 'Change member', icon: <Icon name="person" />, onClick: () => setAsk('member') }] : []), { key: 'delete', label: 'Delete dictation', icon: <Icon name="trash" />, danger: true, onClick: () => setAsk('delete') }];
  return (
    <Page cards parts>
      <Head title={d.name} tab="Dictation" back={back} status={d.simulated ? <Status tone="warn">Simulated transcript</Status> : undefined} about={<>{d.member && <><b>{d.member.name}</b> <MemberFacts id={d.member.id} /> </>}<span>{[formatDateTime(d.made_at), d.seconds && clock(d.seconds)].filter(Boolean).join(', ')}</span></>} actions={<MoreActions items={menu} />} />
      {d.status === 'listening' ? <Lead icon="sound" tone="here" title="Transcription in progress">You can leave this page.</Lead>
        : d.status === 'failed' ? <Lead icon="error" tone="bad" title="No transcript" actions={<Button type="primary" loading={busy} onClick={() => void again()}>Try again</Button>}>{d.problem ?? 'The audio could not be transcribed.'}</Lead>
          : !d.member ? <Lead icon="person" tone="here" title="Select the member" actions={<Button type="primary" onClick={() => setAsk('member')}>Select member</Button>}>The note is drafted for this member.</Lead>
            : <NoteDraft key={d.draft?.id} draft={d.draft} stops={[]} canMake templates={d.templates} wishes={d.wishes} reasons={d.reasons} pathOf={() => (used ? null : soundPath(id))} refresh={() => void q.refetch()} onChange={(x: Draft) => put({ ...d, draft: x })} make={async (x) => put(await act<OneDictation>('match_dictation', { dictation_id: id, member_id: d.member!.id, template_form_id: x.template_form_id ?? null }))} />}
      <Folds><Fold title="Transcript" open={!d.member || d.status === 'failed'} summary={words.length ? words[0]!.text.slice(0, 80) : 'No transcript'}>{!used && <Player p={p} path={soundPath(id)} seconds={d.seconds} />}{words.length > 0 && <Lines lines={words} p={p} path={used ? null : soundPath(id)} />}</Fold></Folds>
      {ask === 'member' && <MemberFor d={d} onClose={() => setAsk(null)} onDone={put} />}
      {ask === 'delete' && <Ask title="Delete dictation" ok="Delete dictation" danger onClose={() => setAsk(null)} onOk={async () => { await act('delete_dictation', { dictation_id: id }); void client.invalidateQueries({ queryKey: ['my-dictations'] }); navigate('/dictations'); }}><p>{used ? 'The audio and transcript are deleted. The note stays.' : 'The audio, transcript, and draft are deleted.'}</p></Ask>}
    </Page>
  );
}
function MemberFor({ d, onClose, onDone }: { d: OneDictation; onClose: () => void; onDone: (d: OneDictation) => void }) {
  return (
    <Ask title={d.member ? 'Change member' : 'Select member'} ok="Draft note" onClose={onClose} onOk={async (v: { member?: string; template?: string }) => onDone(await act<OneDictation>('match_dictation', { dictation_id: d.id, member_id: v.member, template_form_id: v.template ?? null }))}>
      <Form.Item name="member" label="Member" rules={needed('Member')}><LookupInput object="member" /></Form.Item>
      {d.templates.length > 0 && <Form.Item name="template" label="Template"><Choose label="Template" options={d.templates.map((t) => ({ value: t.id, label: t.name }))} /></Form.Item>}
    </Ask>
  );
}
