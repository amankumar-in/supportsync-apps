// Writing during a visit without a connection: a note, an outreach attempt, a form, a photo. What is typed goes into the encrypted store of this device a moment after the last letter, so a phone that closes the page
// loses nothing. Precedents: Epic Rover (the visit on the phone), Salesforce Field Service (the outbox).
import { App, Button, Form, Input, InputNumber, Select } from 'antd';
import { useCallback, useEffect, useRef, useState } from 'react';
import { agencyNow, fromAgencyWall } from '../../lib/agencyTime';
import { formatClock } from '../../lib/format';
import { holdItem, keep, offlineState, send, type Kind, type Waiting } from '../../lib/offline';
import { TimeInput } from '../../platform/FieldInput';
import { DatePicker } from '../../platform/pickers';
import { searchBox } from '../../ui/Choose';
import type { Answers } from '../clinical/forms-eval';
import { FormRenderer } from '../clinical/FormRenderer';
import { isOf, minutesBetween, photoOf, type Kept } from './data';

type Data = Record<string, unknown>;
const WAIT = 600;
/** Keeps one draft while its page is open. The entry is not sent before the page is left, so the words go out once and whole. */
function useKept(kind: Kind, about: string, was: Waiting | null, start: () => Data) {
  const first = useRef<{ id: string; data: Data } | null>(null); const [data, setData] = useState<Data>(() => was?.data ?? start()); const [at, setAt] = useState<string | null>(null); const [problem, setProblem] = useState<string | null>(null);
  const live = useRef({ data, dirty: false }); const timer = useRef<number | undefined>(undefined); const free = useRef<(() => void) | null>(null); const flight = useRef<Promise<void>>(Promise.resolve());
  // An entry that was sent already gets a follower: a new one, for the same draft.
  if (first.current == null) { const sent = was && !offlineState().waiting.some((w) => w.id === was.id && !w.sending); first.current = { id: was && !sent ? was.id : crypto.randomUUID(), data: sent ? { after_item: was.id } : {} }; }
  const store = useCallback(() => {
    window.clearTimeout(timer.current); if (!live.current.dirty) return flight.current; live.current.dirty = false;
    flight.current = flight.current.then(async () => {
      const item = first.current!; free.current ??= holdItem(item.id);
      try { const id = await keep(kind, { ...live.current.data, ...item.data }, about, item.id); if (id !== item.id) { free.current?.(); first.current = { id, data: { after_item: item.id } }; free.current = holdItem(id); } setAt(new Date().toISOString()); setProblem(null); }
      catch (e) { live.current.dirty = true; setProblem(e instanceof Error ? e.message : 'Not saved on this device.'); }
    }); return flight.current;
  }, [kind, about]);
  const set = (next: Data) => { live.current = { data: next, dirty: true }; setData(next); window.clearTimeout(timer.current); timer.current = window.setTimeout(() => void store(), WAIT); };
  useEffect(() => {
    const away = () => void store(); window.addEventListener('pagehide', away); document.addEventListener('visibilitychange', away);
    return () => { window.removeEventListener('pagehide', away); document.removeEventListener('visibilitychange', away); void store().then(() => { free.current?.(); free.current = null; void send(); }); };
  }, [store]);
  return { data, set, store, state: problem ? <span className="is-late" role="alert">{problem}</span> : at ? <span role="status">Saved on this device {formatClock(at)}</span> : null };
}
/** The draft of this kind that belongs to the visit: one that still waits, or one that was sent since the page was opened. */
export const draftOf = (k: Kept, kind: 'note' | 'form', formId?: string): Waiting | null => { const s = offlineState(); const fits = (w: Waiting) => w.kind === kind && isOf(w, k) && (!formId || w.data.form_id === formId); return s.waiting.filter(fits).at(-1) ?? s.sent.filter(fits).at(-1) ?? null; };
const base = (k: Kept): Data => ({ member_id: k.member.id, event_id: k.event_id, occurrence: k.occurrence });

export function WriteNote({ kept: k, onDone }: { kept: Kept; onDone: () => void }) {
  const [was] = useState(() => draftOf(k, 'note')); const draft = useKept('note', k.member.name, was, () => ({ ...base(k), patch: {} })); const patch = (draft.data.patch ?? {}) as Data;
  const set = (more: Data) => { const next = { ...patch, ...more }; if ('start_time' in more || 'end_time' in more) next.duration_minutes = minutesBetween(next.start_time, next.end_time); draft.set({ ...draft.data, patch: next }); };
  const words = (key: string, label: string, rows: number) => <Form.Item label={label} htmlFor={`of-${key}`}><Input.TextArea id={`of-${key}`} autoSize={{ minRows: rows }} value={String(patch[key] ?? '')} maxLength={50_000} onChange={(e) => set({ [key]: e.target.value })} /></Form.Item>;
  return (
    <Form layout="vertical" requiredMark={false} className="of-write">
      <div className="of-two"><Form.Item label="Start time" htmlFor="of-start"><TimeInput id="of-start" value={patch.start_time as string} onChange={(v) => set({ start_time: v })} /></Form.Item><Form.Item label="End time" htmlFor="of-end"><TimeInput id="of-end" value={patch.end_time as string} onChange={(v) => set({ end_time: v })} /></Form.Item></div>
      {words('narrative', 'Narrative', 8)}{words('member_response', 'Member response', 3)}{words('plan', 'Plan', 3)}
      <footer className="of-foot"><span>{draft.state}</span><Button type="primary" onClick={() => void draft.store().then(onDone)}>Done</Button></footer>
    </Form>
  );
}

export function FillForm({ kept: k, formId, onDone }: { kept: Kept; formId: string; onDone: () => void }) {
  const f = k.forms.find((x) => x.id === formId); const [was] = useState(() => draftOf(k, 'form', formId)); const draft = useKept('form', `${f?.name ?? 'Form'}, ${k.member.name}`, was, () => ({ ...base(k), form_id: formId, episode_id: k.episode_id, language: 'en', answers: {} })); if (!f) return null;
  return (
    <div className="of-write">
      <FormRenderer def={f.definition} ctx={f.facts} answers={(draft.data.answers ?? {}) as Answers} onChange={(answers) => draft.set({ ...draft.data, answers })} signedIn={false} staffNotes touch idPrefix="of" upload={() => Promise.reject(new Error('Attach files when you are connected.'))} />
      <footer className="of-foot"><span>{draft.state}</span><Button type="primary" onClick={() => void draft.store().then(onDone)}>Done</Button></footer>
    </div>
  );
}

interface Attempt { method: string; outcome: string; at: ReturnType<typeof agencyNow>; minutes?: number | null; contact_used?: string; place_of_service?: string; comment?: string; next?: ReturnType<typeof agencyNow> | null }
const REACHED_BY = ['phone', 'text', 'email', 'video'];
export function LogAttempt({ kept: k, onDone }: { kept: Kept; onDone: () => void }) {
  const [form] = Form.useForm<Attempt>(); const { message } = App.useApp(); const method = Form.useWatch('method', form); const outcome = Form.useWatch('outcome', form); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const now = agencyNow(k.time_zone);
  const save = async (v: Attempt) => {
    setBusy(true); setProblem(null);
    try {
      await keep('outreach', { member_id: k.member.id, method: v.method, outcome: v.outcome, attempted_at: fromAgencyWall(v.at, k.time_zone), minutes: v.minutes ?? null, contact_used: v.contact_used?.trim() || null, comment: v.comment?.trim() || null, place_of_service: v.method === 'in_person' ? v.place_of_service ?? null : null, next_attempt_on: v.next ? v.next.format('YYYY-MM-DD') : null }, k.member.name);
      void message.success('Outreach attempt saved on this device'); onDone();
    } catch (e) { setProblem(e instanceof Error ? e.message : 'Not saved on this device.'); setBusy(false); }
  };
  const list = (key: 'outreach_method' | 'outreach_outcome' | 'place_of_service', id?: string) => <Select id={id} showSearch={searchBox(k.options[key].length)} options={k.options[key]} placeholder="Select" />;
  return (
    <Form form={form} layout="vertical" className="of-write" onFinish={(v) => void save(v)} initialValues={{ method: 'in_person', at: now }}>
      <Form.Item name="method" label="Method" rules={[{ required: true, message: 'Method is required.' }]}>{list('outreach_method')}</Form.Item>
      <Form.Item name="outcome" label="Outcome" rules={[{ required: true, message: 'Outcome is required.' }]}>{list('outreach_outcome')}</Form.Item>
      <div className="of-two">
        <Form.Item name="at" label="Date and time" rules={[{ required: true, message: 'Date and time is required.' }, { validator: (_, v) => (v && v.isAfter(agencyNow(k.time_zone)) ? Promise.reject(new Error('The time of the attempt cannot be in the future.')) : Promise.resolve()) }]}><DatePicker className="ss-full" showTime={{ use12Hours: true, format: 'h:mm A' }} format="MM/DD/YYYY h:mm A" /></Form.Item>
        <Form.Item name="minutes" label="Minutes"><InputNumber className="ss-full" min={0} max={600} precision={0} /></Form.Item>
      </div>
      {REACHED_BY.includes(method) && <Form.Item name="contact_used" label={method === 'email' ? 'Email used' : 'Number used'}><Input maxLength={200} /></Form.Item>}
      {method === 'in_person' && <Form.Item name="place_of_service" label="Place of service">{list('place_of_service')}</Form.Item>}
      <Form.Item name="comment" label={outcome === 'declined' ? 'Reason for declining' : 'Comment'} dependencies={['outcome']} rules={[{ required: outcome === 'declined', message: 'Reason for declining is required.' }]}><Input.TextArea autoSize={{ minRows: 3 }} maxLength={4000} /></Form.Item>
      <Form.Item name="next" label="Next attempt"><DatePicker className="ss-full" format="MM/DD/YYYY" disabledDate={(d) => d.isBefore(now, 'day')} /></Form.Item>
      <footer className="of-foot"><span>{problem && <span className="is-late" role="alert">{problem}</span>}</span><Button type="primary" htmlType="submit" loading={busy}>Save outreach attempt</Button></footer>
    </Form>
  );
}

export function AddPhoto({ kept: k, onDone }: { kept: Kept; onDone: () => void }) {
  const picker = useRef<HTMLInputElement>(null); const [file, setFile] = useState<File | null>(null); const [shown, setShown] = useState<string | null>(null); const [words, setWords] = useState(''); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const { message } = App.useApp();
  useEffect(() => { if (!file) { setShown(null); return undefined; } const url = URL.createObjectURL(file); setShown(url); return () => URL.revokeObjectURL(url); }, [file]);
  const save = async () => {
    if (!file) { setProblem('Photo is required.'); return; } setBusy(true); setProblem(null);
    try { const p = await photoOf(file); await keep('photo', { member_id: k.member.id, name: p.name, description: words.trim() || null, file: p.file }, k.member.name); void message.success('Photo saved on this device'); onDone(); } catch (e) { setProblem(e instanceof Error ? e.message : 'Not saved on this device.'); setBusy(false); }
  };
  return (
    <Form layout="vertical" className="of-write" onFinish={() => void save()}>
      <input ref={picker} type="file" accept="image/*" capture="environment" hidden aria-hidden tabIndex={-1} onChange={(e) => { setFile(e.target.files?.[0] ?? null); setProblem(null); e.target.value = ''; }} />
      <Form.Item label="Photo" required help={problem} validateStatus={problem ? 'error' : undefined}>{shown && <img className="of-photo" src={shown} alt="The photo you took" />}<Button onClick={() => picker.current?.click()}>{file ? 'Take another photo' : 'Take photo'}</Button></Form.Item>
      <Form.Item label="Description" htmlFor="of-photo-words"><Input id="of-photo-words" value={words} maxLength={500} onChange={(e) => setWords(e.target.value)} /></Form.Item>
      <footer className="of-foot"><span /><Button type="primary" htmlType="submit" loading={busy}>Save photo</Button></footer>
    </Form>
  );
}
