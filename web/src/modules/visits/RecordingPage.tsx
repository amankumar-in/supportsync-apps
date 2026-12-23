// One recording with its words: search, play from any line, correct who said what, share with one colleague, export, delete. A correction is a new
// version; the words as they were first written stay. Precedents: Otter conversation page, Rev transcript editor. Requirements: TELE-085 to 102.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Form, Input, Skeleton } from 'antd';
import { useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { api, ApiError } from '../../lib/api';
import { formatDateTime } from '../../lib/format';
import { UserInput } from '../../platform/FieldInput';
import { Choose } from '../../ui/Choose';
import { Icon } from '../../ui/Icon';
import { Columns, Facts, Head, MoreActions, Nothing, Page, Section, Side } from '../../ui/Page';
import { act } from '../cards/data';
import { fetchBytes, saveBytes } from '../documents/api';
import { Ask, errorText, needed, neededText } from './Ask';
import { getRecordings, minutesOf, type OneRec, type Passage } from './api';
import { Lines, Player, usePlayback } from './playback';
import { DeleteDialog, dueWords, recsKey, transcriptState } from './Recordings';

interface Version { version: number; source: string; made_at: string; by: string | null; segments: Passage[] }
type Dialog = 'share' | 'delete' | 'versions' | 'export' | 'speaker';
export function RecordingPage() {
  const { id = '', rid = '' } = useParams(); const { message } = App.useApp(); const client = useQueryClient(); const navigate = useNavigate(); const p = usePlayback();
  const one = useQuery({ queryKey: ['visit-recording', id, rid], queryFn: () => act<OneRec>('get_session_recording', { visit_id: id, recording_id: rid }), retry: (n, e) => !(e instanceof ApiError && e.status < 500) && n < 2 });
  // A colleague it was shared with sees the recording, not the visit's other work.
  const all = useQuery({ queryKey: recsKey(id), queryFn: () => getRecordings(id), retry: false, refetchInterval: (q) => (q.state.data?.recordings.some((r) => r.transcript_status === 'running') ? 4000 : false) });
  const [find, setFind] = useState(''); const [ask, setAsk] = useState<Dialog | null>(null); const [edit, setEdit] = useState<Record<number, { text?: string; speaker?: string }> | null>(null); const [busy, setBusy] = useState(false);
  const r = one.data; const full = all.data?.recordings.find((x) => x.id === rid); const lines = useMemo(() => full?.transcript ?? r?.transcript ?? [], [full, r]); const names = useMemo(() => [...new Set(lines.map((l) => l.speaker).filter(Boolean))], [lines]);
  if (one.isError) return <Page><Head title="Recording" tab="Recording" back={{ to: `/visits/${id}`, label: 'Visit' }} /><Nothing title={one.error instanceof ApiError && one.error.status < 500 ? one.error.message : 'The recording could not be loaded'} action={!(one.error instanceof ApiError && one.error.status < 500) && <Button onClick={() => void one.refetch()}>Try again</Button>} /></Page>;
  if (!r) return <Page><Head title="Recording" tab="Recording" back={{ to: `/visits/${id}`, label: 'Visit' }} /><Skeleton active /></Page>;
  const path = r.has_audio ? `/api/visits/${id}/recordings/${rid}/audio` : null; const again = () => Promise.all([client.invalidateQueries({ queryKey: ['visit-recording', id, rid] }), client.invalidateQueries({ queryKey: recsKey(id) })]);
  const go = async (work: () => Promise<unknown>, done?: string) => { setBusy(true); try { await work(); await again(); if (done) void message.success(done); return true; } catch (e) { void message.error(errorText(e)); return false; } finally { setBusy(false); } };
  const changes = Object.entries(edit ?? {}).map(([i, c]) => ({ index: Number(i), ...(c.text !== undefined && c.text.trim() && c.text !== lines[Number(i)]?.text ? { text: c.text.trim() } : {}), ...(c.speaker !== undefined && c.speaker.trim() && c.speaker !== lines[Number(i)]?.speaker ? { speaker: c.speaker.trim() } : {}) })).filter((c) => 'text' in c || 'speaker' in c);
  const save = () => void go(() => act('correct_session_transcript', { visit_id: id, recording_id: rid, version: r.transcript_version ?? full?.transcript_version, changes }), 'Transcript corrected').then((ok) => { if (ok) setEdit(null); });
  const download = async (address: string) => { const f = await fetchBytes(address); await saveBytes(f.data, f.type, f.name); };
  const may = all.data?.can; const hits = find.trim() ? lines.filter((l) => `${l.speaker} ${l.text}`.toLowerCase().includes(find.trim().toLowerCase())).length : null;
  const items = [
    ...(may?.correct && lines.length ? [{ key: 'speaker', label: 'Rename speaker', icon: <Icon name="person" />, onClick: () => setAsk('speaker') }, { key: 'versions', label: 'Earlier versions', icon: <Icon name="history" />, onClick: () => setAsk('versions') }] : []),
    ...(lines.length && (r.can.export || may?.export) ? [{ key: 'export', label: 'Export transcript', icon: <Icon name="download" />, onClick: () => setAsk('export') }] : []), ...(path && (r.can.download || may?.download) ? [{ key: 'download', label: 'Download sound', icon: <Icon name="download" />, onClick: () => void go(() => download(`${path}?download=1`)) }] : []),
    ...(may?.share ? [{ key: 'share', label: 'Share with colleague', icon: <Icon name="send" />, onClick: () => setAsk('share') }] : []), ...(full ? [{ type: 'divider' as const }, { key: 'delete', label: 'Delete', danger: true, icon: <Icon name="trash" />, disabled: full.held, onClick: () => setAsk('delete') }] : []),
  ];
  return (
    <Page>
      <Head title="Recording" tab="Recording" back={{ to: `/visits/${id}`, label: 'Visit' }} status={full && transcriptState(full)} about={[r.member?.name, formatDateTime(r.started_at), minutesOf(r.seconds)].filter(Boolean).join(', ')} actions={edit ? <><Button onClick={() => setEdit(null)}>Cancel</Button><Button type="primary" disabled={!changes.length} loading={busy} onClick={save}>Save corrections</Button></> : <>{items.length > 0 && <MoreActions items={items} />}{may?.correct && lines.length > 0 && <Button onClick={() => setEdit({})}>Correct transcript</Button>}{full && !lines.length && path && full.transcript_status !== 'running' && <Button type="primary" loading={busy} disabled={!all.data?.speech.connected} onClick={() => void go(() => api(`/api/visits/${id}/recordings/${rid}/transcribe`, { json: {} }))}>Make transcript</Button>}</>} />
      <Columns side={full && (
        <>
          <Side title="Who agreed"><Facts items={full.consents.map((c): [string, string] => [c.name, `${c.agreed ? 'Yes' : 'No'}, ${formatDateTime(c.at)}`])} /></Side>
          <Side title="About this recording"><Facts items={[['Recorded by', full.recorded_by ?? 'Not recorded'], ...(full.withdrawn ? [['Agreement taken back', `${full.withdrawn.name}, ${formatDateTime(full.withdrawn.at)}`] as [string, string]] : []), ...(full.pauses.length ? [['Pauses', String(full.pauses.length)] as [string, string]] : []), ['Kept', dueWords(full) || 'No end date'], ...(full.corrected_by ? [['Corrected by', full.corrected_by] as [string, string]] : [])]} /></Side>
          {full.shared_with.length > 0 && <Side title="Shared with"><ul className="vv-plain">{full.shared_with.map((s) => <li key={`${s.name}${s.shared_at}`}><b>{s.name}</b> {formatDateTime(s.shared_at)}<small>{s.reason}</small></li>)}</ul></Side>}
        </>
      )}>
        {path ? <Player p={p} path={path} seconds={r.seconds} /> : <p className="vv-quiet">The sound was deleted. The words are kept.</p>}
        <Section title="Transcript" extra={lines.length > 0 && !edit && <Input.Search allowClear size="small" className="vv-find" placeholder="Search transcript" aria-label="Search transcript" value={find} onChange={(e) => setFind(e.target.value)} />}>
          {r.transcript_source === 'simulator' && <p className="vv-late">Made-up words from the test service, not from this recording.</p>}
          {hits !== null && <p className="vv-quiet" role="status">{hits === 0 ? 'Nothing found' : `${hits} ${hits === 1 ? 'line' : 'lines'} found`}</p>}
          {!lines.length ? <p className="vv-quiet">{full?.transcript_status === 'running' ? 'The transcript is being written. This page updates by itself.' : all.data && !all.data.speech.connected ? 'Speech to text: Not connected' : full?.transcript_error ?? 'No transcript'}</p> : edit ? (
            <ol className="vv-lines is-edit">{lines.map((l, i) => <li key={i}>{path ? <button type="button" onClick={() => void p.play(path, l.at)} aria-label="Play this line"><Icon name="play" /></button> : <span />}<div><Input size="small" aria-label="Speaker" defaultValue={l.speaker} maxLength={80} onChange={(e) => setEdit((x) => ({ ...x, [i]: { ...x?.[i], speaker: e.target.value } }))} /><Input.TextArea aria-label="Words" autoSize defaultValue={l.text} maxLength={4000} onChange={(e) => setEdit((x) => ({ ...x, [i]: { ...x?.[i], text: e.target.value } }))} /></div></li>)}</ol>
          ) : <Lines lines={lines} p={p} path={path} find={find} />}
        </Section>
      </Columns>
      {ask === 'share' && <Ask title="Share with colleague" ok="Share recording" onClose={() => setAsk(null)} onOk={async (x: { user?: string; reason?: string }) => { await act('share_session_recording', { visit_id: id, recording_id: rid, user_id: x.user, reason: x.reason }); await again(); }}><p>They can listen and read, not download or change it. The share is in the audit trail.</p><Form.Item name="person" label="Colleague" rules={needed('Colleague')}><UserInput /></Form.Item><Form.Item name="reason" label="Reason" rules={neededText('Reason')}><Input maxLength={300} /></Form.Item></Ask>}
      {ask === 'export' && <Ask title="Export transcript" ok="Export transcript" start={{ format: 'pdf' }} onClose={() => setAsk(null)} onOk={(x: { format?: string }) => download(`/api/visits/${id}/recordings/${rid}/transcript?format=${x.format}`)}><Form.Item name="format"><Choose label="Format" options={[{ value: 'pdf', label: 'PDF' }, { value: 'docx', label: 'Word' }, { value: 'txt', label: 'Plain text' }]} /></Form.Item></Ask>}
      {ask === 'speaker' && <Ask title="Rename speaker" ok="Rename speaker" onClose={() => setAsk(null)} onOk={async (x: { from?: string; to?: string }) => { await act('correct_session_transcript', { visit_id: id, recording_id: rid, version: r.transcript_version ?? full?.transcript_version, changes: lines.flatMap((l, i) => (l.speaker === x.from ? [{ index: i, speaker: x.to!.trim() }] : [])) }); await again(); }}><Form.Item name="from" label="Speaker" rules={needed('Speaker')}><Choose label="Speaker" options={names.map((n) => ({ value: n, label: n }))} /></Form.Item><Form.Item name="to" label="Right name" rules={neededText('Name')}><Input maxLength={80} /></Form.Item></Ask>}
      {ask === 'versions' && <Versions visitId={id} recordingId={rid} onClose={() => setAsk(null)} />}
      {ask === 'delete' && full && <DeletePart title="Delete" sound={full.has_audio} words={lines.length > 0} onClose={() => setAsk(null)} onOk={async (part, reason) => { await api(`/api/visits/${id}/recordings/${rid}/delete`, { json: { reason, part } }); if (part === 'all' || (part === 'audio' && !lines.length) || (part === 'transcript' && !full.has_audio)) { void client.invalidateQueries({ queryKey: recsKey(id) }); navigate(`/visits/${id}`); } else await again(); }} />}
    </Page>
  );
}
function DeletePart({ sound, words, onOk, onClose }: { title: string; sound: boolean; words: boolean; onOk: (part: 'all' | 'audio' | 'transcript', reason: string) => Promise<unknown>; onClose: () => void }) {
  if (!(sound && words)) return <DeleteDialog title="Delete recording" ok="Delete recording" onClose={onClose} onOk={(reason) => onOk('all', reason)} />;
  return <Ask title="Delete" ok="Delete" danger onClose={onClose} onOk={(x: { part?: 'all' | 'audio' | 'transcript'; reason?: string }) => onOk(x.part!, x.reason!.trim())}><Form.Item name="part" label="What is deleted" rules={needed('A choice')}><Choose label="What is deleted" options={[{ value: 'audio', label: 'The sound', note: 'The transcript stays.' }, { value: 'transcript', label: 'The transcript', note: 'The sound stays.' }, { value: 'all', label: 'Both' }]} /></Form.Item><p>This can’t be undone. What was written into a signed note stays.</p><Form.Item name="reason" label="Reason" rules={neededText('Reason')}><Input.TextArea autoSize={{ minRows: 2 }} maxLength={300} /></Form.Item></Ask>;
}
const SOURCE: Record<string, string> = { corrected: 'Corrected', simulator: 'Simulated transcript', self_hosted: 'First transcript' };
function Versions({ visitId, recordingId, onClose }: { visitId: string; recordingId: string; onClose: () => void }) {
  const q = useQuery({ queryKey: ['visit-recording-versions', recordingId], queryFn: () => act<{ versions: Version[] }>('list_transcript_versions', { visit_id: visitId, recording_id: recordingId }) }); const [n, setN] = useState<number | null>(null); const list = q.data?.versions ?? []; const at = list.find((x) => x.version === n) ?? list[0];
  return <Ask title="Earlier versions" wide onClose={onClose}>{q.isLoading ? <Skeleton active /> : !at ? <p>{q.isError ? errorText(q.error) : 'No versions'}</p> : <><Choose label="Version" value={at.version} onChange={(x) => setN(Number(x))} options={list.map((x) => ({ value: x.version, label: `Version ${x.version}`, note: `${SOURCE[x.source] ?? 'First transcript'}${x.by ? ` by ${x.by}` : ''}, ${formatDateTime(x.made_at)}` }))} /><Lines lines={at.segments} /></>}</Ask>;
}
