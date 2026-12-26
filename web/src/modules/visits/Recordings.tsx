// What a visit left behind: its recordings, one row each, and the words written down while captions were on. A recording opens on its own page, where
// it is played in step with its transcript. When somebody took back their yes, their choice about the recorded part is asked here.
// Precedents: Otter conversation list, Zoom recordings. Requirements: TELE-082 to 102.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Form, Input } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { formatDate, formatDateTime } from '../../lib/format';
import { Choose } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { MoreActions, Status } from '../../ui/Page';
import { act } from '../cards/data';
import { OpenHere } from '../security/RestrictedRecords';
import { Ask, errorText, needed, neededText } from './Ask';
import { clock, getRecordings, minutesOf, type Passage, type Rec, type VisitView } from './api';
import { Lines } from './playback';
import type { Tools } from './tools';

export const recsKey = (visitId: string) => ['visit-recordings', visitId];
export const useRecordings = (v: VisitView | undefined) => useQuery({ queryKey: recsKey(v?.id ?? ''), queryFn: () => getRecordings(v!.id), enabled: Boolean(v?.can.host), refetchInterval: (q) => (q.state.data?.recordings.some((r) => r.transcript_status === 'running') ? 4000 : false) });
export function transcriptState(r: Rec) {
  if (r.transcript) return r.transcript_source === 'simulator' ? <Status tone="warn">Simulated transcript</Status> : <Status tone="good">{r.corrected_by ? 'Transcript corrected' : 'Transcript ready'}</Status>;
  if (r.transcript_status === 'running') return <Status tone="info">Transcribing</Status>; if (r.transcript_status === 'failed') return <Status tone="bad">Transcript failed</Status>; return <Status tone="none">No transcript</Status>;
}
export const dueWords = (r: Rec) => (r.held ? 'On legal hold' : [r.has_audio && r.audio_due && `audio until ${formatDate(r.audio_due)}`, r.transcript && r.transcript_due && `transcript until ${formatDate(r.transcript_due)}`].filter(Boolean).join(', '));

/** The reason is asked before anything recorded is deleted. */
export function DeleteDialog({ title, ok, children, onOk, onClose }: { title: string; ok: string; children?: string; onOk: (reason: string) => Promise<unknown>; onClose: () => void }) {
  return <Ask title={title} ok={ok} danger onClose={onClose} onOk={(x: { reason?: string }) => onOk(x.reason!.trim())}><p>{children ?? 'This can’t be undone. Signed notes are not changed.'}</p><Form.Item name="reason" label="Reason" rules={neededText('Reason')}><Input.TextArea autoSize={{ minRows: 2 }} maxLength={300} /></Form.Item></Ask>;
}

export function RecordingRows({ v, run, refresh }: Pick<Tools, 'v' | 'run' | 'refresh'>) {
  const q = useRecordings(v); const client = useQueryClient(); const [choice, setChoice] = useState<{ id: string; name: string } | null>(null); const again = () => { void client.invalidateQueries({ queryKey: recsKey(v.id) }); refresh(); };
  if (!q.data) return q.isError ? <p>The recordings could not be loaded. <Button size="small" onClick={() => void q.refetch()}>Try again</Button></p> : null;
  const { recordings, captures } = q.data;
  return (
    <div className="vv-stack">
      {captures.map((c) => <div key={c.id} className="vv-choice"><span><b>{c.name}</b> withdrew consent {formatDateTime(c.at)}. Ask them what happens to the recorded part.</span><Button data-saves size="small" onClick={() => setChoice(c)}>Record decision</Button></div>)}
      {q.data.open_with && <OpenHere about={q.data.open_with} onOpened={again} />}
      {!q.data.open_with && !recordings.length && !captures.length && <p className="vv-quiet">{v.endedAt ? 'No recordings' : 'Recordings appear when they are stopped.'}</p>}
      {recordings.length > 0 && <ul className="vv-recs l-list">{recordings.map((r) => (
        <li key={r.id}><Link to={`/visits/${v.id}/recordings/${r.id}`}><Icon name="sound" size={20} /><span><b>{formatDateTime(r.started_at ?? r.created_at)}</b><small>{[minutesOf(r.seconds), !r.has_audio && 'audio deleted', dueWords(r)].filter(Boolean).join(', ')}</small></span>{transcriptState(r)}<Icon name="next" /></Link>
          {r.waits_for_member && <p className="vv-late">On hold until {r.withdrawn?.name ?? 'the member'} has chosen to keep or delete it.</p>}{r.transcript_status === 'failed' && <p className="vv-late">{r.transcript_error} <Button size="small" onClick={() => void run(() => api(`/api/visits/${v.id}/recordings/${r.id}/transcribe`, { json: {} })).then(again)}>Try again</Button></p>}</li>
      ))}</ul>}
      {choice && (
        <Ask title="Record decision" ok="Save decision" onClose={() => setChoice(null)} onOk={async (x: { choice?: string }) => { await act('record_withdrawn_choice', { visit_id: v.id, capture_id: choice.id, choice: x.choice }); again(); }}>
          <p>{choice.name} decides about the part that was recorded before.</p><Form.Item name="choice" label={`What did ${choice.name} choose?`} rules={needed('A choice')}><Choose label="Decision" options={[{ value: 'keep', label: 'Keep', note: 'Kept with the visit.' }, { value: 'delete', label: 'Delete', note: 'The audio and transcript are deleted. This can’t be undone.' }]} /></Form.Item>
        </Ask>
      )}
    </div>
  );
}

interface LiveLine { id: string; at: string; speaker: string; role: string | null; language: 'en' | 'es' | null; text: string }
/** What was written down while captions and the recording were both on. */
export function useLiveLines(v: VisitView | undefined, live: boolean) { return useQuery({ queryKey: ['visit-live-transcript', v?.id], queryFn: () => api<{ lines: LiveLine[] }>(`/api/visits/${v!.id}/live-transcript`), enabled: Boolean(v?.can.host && v.place === 'video'), refetchInterval: live ? 5000 : false }); }
export function LiveWords({ v, live, onNote }: { v: VisitView; live: boolean; onNote?: () => void }) {
  const { message } = App.useApp(); const client = useQueryClient(); const q = useLiveLines(v, live); const [del, setDel] = useState(false); const [busy, setBusy] = useState(false); const lines = q.data?.lines ?? []; const again = () => client.invalidateQueries({ queryKey: ['visit-live-transcript', v.id] });
  if (!lines.length) return <p className="vv-quiet">{live ? 'No live transcript. It is saved while captions and recording are both on.' : 'No live transcript'}</p>;
  const first = new Date(lines[0]!.at).getTime(); const shown: Passage[] = lines.map((l) => ({ at: Math.max(0, (new Date(l.at).getTime() - first) / 1000), speaker: l.speaker, text: l.text, language: l.language }));
  const toNote = async () => { setBusy(true); try { await api(`/api/visits/${v.id}/live-transcript/to-note`, { json: {} }); await client.invalidateQueries({ queryKey: ['visit'] }); void message.success('Added to the note'); onNote?.(); } catch (e) { void message.error(errorText(e)); } finally { setBusy(false); } };
  return (
    <div className="vv-stack"><p className="vv-quiet">{formatDateTime(lines[0]!.at)}, {lines.length} {lines.length === 1 ? 'line' : 'lines'}, {clock(shown.at(-1)!.at)}</p><Lines lines={shown} />
      {v.can.host && <div className="vv-row"><Button size="small" loading={busy} onClick={() => void toNote()}>Add to note</Button><MoreActions items={[{ key: 'delete', label: 'Delete live transcript', danger: true, icon: <Icon name="trash" />, onClick: () => setDel(true) }]} /></div>}
      {del && <DeleteDialog title="Delete live transcript" ok="Delete live transcript" onClose={() => setDel(false)} onOk={async (reason) => { await api(`/api/visits/${v.id}/live-transcript/delete`, { json: { reason } }); await again(); }} />}</div>
  );
}
