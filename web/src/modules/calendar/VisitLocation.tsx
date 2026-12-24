// Where a home or community visit began and ended, at an agency whose plan asks for it. The browser is asked for the place only when the person presses the button, once, and they see it before anything is saved.
// Precedent: the visit start and end of electronic visit verification apps.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Checkbox, Form, Input, Modal, Spin } from 'antd';
import { useState } from 'react';
import { act } from '../../lib/act';
import { formatDateTime } from '../../lib/format';
import { Facts } from '../../ui/Page';
import { Ask } from '../programs/Ask';

type Step = 'start' | 'end';
interface Place { at: string; latitude: number; longitude: number; accuracy_m: number | null; by_name: string }
interface View { on: boolean; why: string | null; start: Place | null; end: Place | null; mine: boolean; today: boolean; source: string | null; notice: { id: string; words: string; language: 'english' | 'spanish' } | null }
const spot = (p: Pick<Place, 'latitude' | 'longitude' | 'accuracy_m'>) => `${p.latitude.toFixed(5)}, ${p.longitude.toFixed(5)}${p.accuracy_m === null ? '' : `, within ${Math.round(p.accuracy_m).toLocaleString('en-US')} m`}`;
const NAME: Record<Step, string> = { start: 'Start location', end: 'End location' };
const WHY: Record<number, string> = { 1: 'This browser may not use your location. Allow it for this site in the browser’s settings.', 2: 'Your device could not find its location.', 3: 'Your device took too long to find its location. Try again.' };

export function VisitLocation({ eventId, occurrence }: { eventId: string; occurrence: string | null }) {
  const client = useQueryClient(); const [taking, setTaking] = useState<Step | null>(null); const [removing, setRemoving] = useState<Step | null>(null);
  const q = useQuery({ queryKey: ['visit-location', eventId, occurrence], queryFn: () => act<View>('show_visit_location', { event_id: eventId, occurrence }) }); const d = q.data; if (!d) return null;
  if (!d.on && !d.start && !d.end) return d.why ? <Alert type="info" showIcon className="ss-gap-top" title={d.why} /> : null;
  const line = (step: Step): [React.ReactNode, React.ReactNode] => { const p = d[step]; return [NAME[step], p ? <>{formatDateTime(p.at)}<br />{spot(p)} {d.mine && <Button type="link" size="small" onClick={() => setRemoving(step)}>Remove</Button>}</> : 'Not recorded']; };
  const next: Step | null = !d.on || !d.mine || !d.today ? null : !d.start ? 'start' : !d.end ? 'end' : null;
  return (
    <div className="ss-gap-top">
      <Facts items={[line('start'), line('end')]} />
      {next && <Button onClick={() => setTaking(next)}>{next === 'start' ? 'Record start location' : 'Record end location'}</Button>}
      {taking && d.notice && <Take view={d} step={taking} eventId={eventId} occurrence={occurrence} onClose={() => setTaking(null)} />}
      {removing && <Ask title={`Remove ${NAME[removing].toLowerCase()}`} ok="Remove location" done="Location removed" danger onClose={() => { setRemoving(null); void client.invalidateQueries({ queryKey: ['visit-location'] }); }} run={(v) => act('remove_visit_location', { event_id: eventId, occurrence, step: removing, reason: String(v.reason) })}>
        <Form.Item name="reason" label="Reason" rules={[{ required: true, whitespace: true, message: 'Reason is required.' }]}><Input.TextArea autoSize={{ minRows: 2 }} maxLength={500} /></Form.Item>
      </Ask>}
    </div>
  );
}

function Take({ view, step, eventId, occurrence, onClose }: { view: View; step: Step; eventId: string; occurrence: string | null; onClose: () => void }) {
  const { message } = App.useApp(); const client = useQueryClient(); const notice = view.notice!; const known = Boolean(view.start); const [given, setGiven] = useState(known); const [found, setFound] = useState<{ latitude: number; longitude: number; accuracy_m: number | null; at: string } | null>(null);
  const [busy, setBusy] = useState<'finding' | 'saving' | null>(null); const [problem, setProblem] = useState<string | null>(null);
  const find = () => {
    setProblem(null); if (!('geolocation' in navigator)) { setProblem('This browser cannot tell your location.'); return; } setBusy('finding');
    navigator.geolocation.getCurrentPosition((p) => { setBusy(null); setFound({ latitude: p.coords.latitude, longitude: p.coords.longitude, accuracy_m: Number.isFinite(p.coords.accuracy) ? p.coords.accuracy : null, at: new Date().toISOString() }); }, (e) => { setBusy(null); setProblem(WHY[e.code] ?? WHY[2]!); }, { enableHighAccuracy: true, timeout: 20_000, maximumAge: 0 });
  };
  const save = async () => {
    setBusy('saving'); setProblem(null);
    try { await act('record_visit_location', { event_id: eventId, occurrence, step, latitude: found!.latitude, longitude: found!.longitude, accuracy_m: found!.accuracy_m, taken_at: found!.at, notice_id: notice.id, notice_given: true }); void message.success('Location recorded'); await client.invalidateQueries(); onClose(); }
    catch (e) { setProblem(e instanceof Error ? e.message : 'This could not be saved. Try again.'); setBusy(null); }
  };
  return (
    <Modal open width={480} destroyOnHidden title={step === 'start' ? 'Record start location' : 'Record end location'} onCancel={onClose} footer={[<Button key="no" onClick={onClose}>Cancel</Button>, ...(found ? [<Button key="again" disabled={busy !== null} onClick={find}>Get location again</Button>] : []), <Button key="yes" type="primary" disabled={!given} loading={busy !== null} onClick={() => (found ? void save() : find())}>{found ? 'Save location' : 'Get location'}</Button>]}>
      {!known && <><blockquote className="cal-notice" lang={notice.language === 'spanish' ? 'es' : 'en'}>{notice.words}</blockquote><p><Checkbox checked={given} onChange={(e) => setGiven(e.target.checked)}>I gave the member this notice</Checkbox></p></>}
      {busy === 'finding' && !found && <Spin />}
      {found && <Facts items={[['Time', formatDateTime(found.at)], ['Location', spot(found)], view.source && ['Required by', view.source]]} />}
      {problem && <Alert type="error" showIcon title={problem} />}
    </Modal>
  );
}
