// Recording a visit's sound for the visit note. The host's browser mixes everyone's sound and records it while the
// room says recording is on (everyone agreed); the file is saved when it stops. The list shows each recording with
// who agreed, lets staff play it, make a transcript and add that to the note. Only sound is recorded, never picture.
import { App, Button, Descriptions, Space, Tag, Typography } from 'antd';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { api, ApiError } from '../../lib/api';
import { API_URL } from '../../config';
import { activeAgency } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import type { LocalMedia } from './devices';
import type { Room } from './useRoom';

interface Segment { at: number; speaker: string; text: string }
interface Rec { id: string; seconds: number | null; size: number; started_at: string | null; recorded_by: string | null; consents: Array<{ name: string; role: string; agreed: boolean; at: string }>; created_at: string; transcript: Segment[] | null; transcript_status?: 'running' | 'done' | 'failed' | null; transcript_error?: string | null; transcript_source: string | null; transcribed_at: string | null }
interface Recs { enabled: boolean; speech: { connected: boolean; test: boolean; label: string }; recordings: Rec[] }

const pickMime = () => ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m)) ?? null;
export const canRecord = () => typeof MediaRecorder !== 'undefined' && typeof AudioContext !== 'undefined' && pickMime() !== null;

/** Records while the room says recording is on and this person is the one who started it. Saves the file when it stops. */
export function useRecorder(room: Room, media: LocalMedia, visitId: string, onSaved: () => void): { saving: boolean; problem: string | null } {
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const mine = room.recording.state === 'on' && room.recording.hostSeat === room.me.id;
  const peers = useRef(room.peers);
  const local = useRef(media.stream);
  const saved = useRef(onSaved);
  useEffect(() => { peers.current = room.peers; local.current = media.stream; saved.current = onSaved; });
  useEffect(() => {
    if (!mine) return undefined;
    const mime = pickMime();
    if (!mime) { setProblem('This browser can’t record audio.'); return undefined; }
    const ctx = new AudioContext();
    const out = ctx.createMediaStreamDestination();
    const tracks = [...(local.current?.getAudioTracks() ?? []), ...peers.current.flatMap((p) => p.media?.camera?.getAudioTracks() ?? [])];
    for (const track of tracks) ctx.createMediaStreamSource(new MediaStream([track])).connect(out);
    const recorder = new MediaRecorder(out.stream, { mimeType: mime, audioBitsPerSecond: 32000 });
    const chunks: Blob[] = [];
    const started = new Date();
    recorder.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    recorder.onstop = () => {
      void ctx.close();
      const blob = new Blob(chunks, { type: mime.split(';')[0] });
      const seconds = Math.round((Date.now() - started.getTime()) / 1000);
      if (!blob.size) return;
      setSaving(true); setProblem(null);
      api(`/api/visits/${visitId}/recordings?seconds=${seconds}&started=${encodeURIComponent(started.toISOString())}`, { method: 'POST', body: blob, headers: { 'Content-Type': mime.split(';')[0]! } })
        .then(() => saved.current(), (e: unknown) => setProblem(e instanceof ApiError ? e.message : 'Could not save the recording.'))
        .finally(() => setSaving(false));
    };
    recorder.start(5000);
    return () => { if (recorder.state !== 'inactive') recorder.stop(); };
  }, [mine, visitId]);
  return { saving, problem };
}

/** The recordings of one visit. */
export function Recordings({ visitId, canHost, onNote }: { visitId: string; canHost: boolean; onNote?: (noteId: string) => void }) {
  const { message, modal } = App.useApp();
  const client = useQueryClient();
  const q = useQuery({ queryKey: ['visit-recordings', visitId], queryFn: () => api<Recs>(`/api/visits/${visitId}/recordings`), refetchInterval: (query) => (query.state.data?.recordings.some((r) => r.transcript_status === 'running') ? 5000 : false) });
  const [busy, setBusy] = useState<string | null>(null);
  const [audio, setAudio] = useState<Record<string, string>>({});
  useEffect(() => () => { for (const url of Object.values(audio)) URL.revokeObjectURL(url); }, [audio]);
  if (!q.data || (!q.data.enabled && !q.data.recordings.length)) return null;
  const run = async (key: string, work: () => Promise<unknown>, done?: string) => { setBusy(key); try { await work(); await client.invalidateQueries({ queryKey: ['visit-recordings', visitId] }); if (done) void message.success(done); } catch (e) { void message.error(e instanceof ApiError ? e.message : 'Something went wrong.'); } finally { setBusy(null); } };
  const play = (r: Rec) => run(`p${r.id}`, async () => {
    const agency = activeAgency.get();
    const response = await fetch(`${API_URL}/api/visits/${visitId}/recordings/${r.id}/audio`, { credentials: 'include', headers: agency ? { 'x-agency-id': agency } : {} });
    if (!response.ok) throw new ApiError(response.status, 'error', 'Could not play the recording.');
    const url = URL.createObjectURL(await response.blob());
    setAudio((all) => ({ ...all, [r.id]: url }));
  });
  const remove = (r: Rec) => { let why = ''; modal.confirm({ title: 'Delete recording?', okText: 'Delete', okButtonProps: { danger: true }, content: <label>Reason<textarea className="ant-input" rows={2} maxLength={300} aria-label="Reason" onChange={(e) => { why = e.target.value; }} /></label>, onOk: () => run(`d${r.id}`, () => api(`/api/visits/${visitId}/recordings/${r.id}/delete`, { json: { reason: why } }), 'Recording deleted') }); };
  return (
    <section aria-label="Recordings" className="vv-stack">
      <Typography.Title level={5}>Recordings</Typography.Title>
      {!q.data.recordings.length && <Typography.Text type="secondary">No recordings</Typography.Text>}
      {q.data.recordings.map((r) => (
        <div key={r.id} className="vv-stack">
          <Descriptions size="small" column={1} items={[
            { key: 'when', label: 'Recorded', children: `${formatDateTime(r.started_at ?? r.created_at)}${r.seconds ? ` · ${Math.floor(r.seconds / 60)}:${String(r.seconds % 60).padStart(2, '0')}` : ''}${r.recorded_by ? ` · ${r.recorded_by}` : ''}` },
            { key: 'consent', label: 'Consent', children: r.consents.map((c) => `${c.name} (${c.role})`).join(', ') },
            { key: 'transcript', label: 'Transcript', children: r.transcript ? <>{r.transcript_source === 'simulator' ? <Tag color="orange" variant="filled">Simulated</Tag> : null}{formatDateTime(r.transcribed_at)}</> : r.transcript_status === 'running' ? <Tag color="blue" variant="filled">In progress</Tag> : r.transcript_status === 'failed' ? <><Tag color="red" variant="filled">Failed</Tag>{r.transcript_error}</> : <Tag variant="filled">Not started</Tag> },
          ]} />
          {audio[r.id] && <audio className="vv-rec-audio" controls src={audio[r.id]}><track kind="captions" /></audio>}
          {r.transcript && <div className="vv-transcript">{r.transcript.map((s, i) => <p key={`${s.at}${i}`}>{s.speaker ? <><strong>{s.speaker}:</strong> </> : null}{s.text}</p>)}</div>}
          <Space wrap>
            {!audio[r.id] && <Button size="small" loading={busy === `p${r.id}`} onClick={() => void play(r)}>Play</Button>}
            {canHost && !r.transcript && <Button size="small" disabled={!q.data.speech.connected || r.transcript_status === 'running'} loading={busy === `t${r.id}`} onClick={() => void run(`t${r.id}`, () => api(`/api/visits/${visitId}/recordings/${r.id}/transcribe`, { json: {} }))}>Transcribe</Button>}
            {r.transcript && <Button size="small" loading={busy === `n${r.id}`} onClick={() => void run(`n${r.id}`, async () => { const note = await api<{ id: string }>(`/api/visits/${visitId}/recordings/${r.id}/to-note`, { json: {} }); onNote?.(note.id); }, 'Transcript added to the note')}>Add to note</Button>}
            {canHost && <Button size="small" danger loading={busy === `d${r.id}`} onClick={() => remove(r)}>Delete</Button>}
          </Space>
          {canHost && !r.transcript && !q.data.speech.connected && <Typography.Text type="secondary">Speech-to-text: not connected</Typography.Text>}
        </div>
      ))}
    </section>
  );
}

interface LiveLine { id: string; at: string; speaker: string; text: string }

/** What was said during the visit, written down from live captions while the visit was recorded. */
export function LiveTranscript({ visitId, canHost, live, onNote }: { visitId: string; canHost: boolean; live?: boolean; onNote?: (noteId: string) => void }) {
  const { message, modal } = App.useApp();
  const client = useQueryClient();
  const q = useQuery({ queryKey: ['visit-live-transcript', visitId], queryFn: () => api<{ lines: LiveLine[] }>(`/api/visits/${visitId}/live-transcript`), refetchInterval: live ? 5000 : false });
  const [busy, setBusy] = useState<string | null>(null);
  const lines = q.data?.lines ?? [];
  if (!lines.length && !live) return null;
  const run = async (key: string, work: () => Promise<unknown>, done: string) => { setBusy(key); try { await work(); await client.invalidateQueries({ queryKey: ['visit-live-transcript', visitId] }); void message.success(done); } catch (e) { void message.error(e instanceof ApiError ? e.message : 'Something went wrong.'); } finally { setBusy(null); } };
  const remove = () => { let why = ''; modal.confirm({ title: 'Delete live transcript?', okText: 'Delete', okButtonProps: { danger: true }, content: <label>Reason<textarea className="ant-input" rows={2} maxLength={300} aria-label="Reason" onChange={(e) => { why = e.target.value; }} /></label>, onOk: () => run('d', () => api(`/api/visits/${visitId}/live-transcript/delete`, { json: { reason: why } }), 'Live transcript deleted') }); };
  return (
    <section aria-label="Live transcript" className="vv-stack">
      <Typography.Title level={5}>Live transcript</Typography.Title>
      {!lines.length ? <Typography.Text type="secondary">No lines. Lines are saved while captions and recording are both on.</Typography.Text> : (
        <ul className="vv-live-lines">{lines.map((l) => <li key={l.id}><time>{formatDateTime(l.at)}</time><strong>{l.speaker}:</strong> {l.text}</li>)}</ul>
      )}
      {lines.length > 0 && (
        <Space wrap>
          <Button size="small" loading={busy === 'n'} onClick={() => void run('n', async () => { const note = await api<{ id: string }>(`/api/visits/${visitId}/live-transcript/to-note`, { json: {} }); onNote?.(note.id); }, 'Live transcript added to the note')}>Add to note</Button>
          {canHost && <Button size="small" danger loading={busy === 'd'} onClick={remove}>Delete</Button>}
        </Space>
      )}
    </section>
  );
}
