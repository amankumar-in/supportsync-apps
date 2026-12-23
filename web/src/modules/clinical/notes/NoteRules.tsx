// What the agency's rules ask of a note, drawn beside the page: copied text to confirm, the member website, the safety plan, and the pick lists of the
// clinical sections with the person's favorites first.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Checkbox, Form, Input, Modal, Radio, Tooltip } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { DateInput } from '../../../platform/FieldInput';
import { Icon } from '../../../ui/Icon';
import { Side } from '../../../ui/Page';
import { act } from '../../cards/data';
import { errorText } from '../api';
import type { NoteRow, NoteView } from './data';
import type { NoteDraft } from './useNoteDraft';

export function CopiedText({ view, work, edit }: { view: NoteView; work: NoteDraft; edit: boolean }) {
  const { message } = App.useApp(); const [busy, setBusy] = useState<string | null>(null); const from = view.rules.copied?.from; const sections = work.note.copied_fields?.sections ?? []; if (!sections.length) return null;
  const say = async (key: string, confirmed: boolean) => { setBusy(key); try { if (!(await work.save())) return; const r = await act<{ version: string; copied_fields: NoteRow['copied_fields'] }>('confirm_copied_section', { note_id: view.note.id, section: key, confirmed }); work.adopt(r.version, { copied_fields: r.copied_fields }); } catch (e) { void message.error(errorText(e)); } finally { setBusy(null); } };
  return <Side title={`Copied from ${from || 'an earlier note'}`}><p className="nt-hint">Check each part and say that it is still right.</p>{sections.map((s) => <Checkbox key={s.key} className="nt-copied" checked={s.confirmed} disabled={!edit || busy !== null} onChange={(e) => void say(s.key, e.target.checked)}>{s.label}</Checkbox>)}</Side>;
}

export function Sharing({ view, onDone }: { view: NoteView; onDone: () => void }) {
  const { message, modal } = App.useApp(); const { can } = useMeta(); const [holding, setHolding] = useState(false); const s = view.rules.sharing; if (!s) return null; const draft = view.note.status === 'draft' || view.note.status === 'pending_cosign'; const h = s.hold;
  const end = () => modal.confirm({ title: 'Let the member read this note?', okText: 'End hold', onOk: async () => { try { await act('end_note_hold', { note_id: view.note.id }); void message.success('The member can read the note'); onDone(); } catch (e) { void message.error(errorText(e)); } } });
  return (
    <Side title="Member website" extra={!draft && !s.off && can('notes.sign') && <Button type="link" size="small" onClick={h ? end : () => setHolding(true)}>{h ? 'End hold' : 'Hold back'}</Button>}>
      <p className="pl-step"><span><b>{s.off ? 'Not shown' : h ? (s.shown ? 'The member can read it, helpers cannot' : 'Held back from the member') : draft ? 'The member can read it after it is signed' : 'The member can read it'}</b>
        {s.off ? <span>{s.off}</span> : h ? <><span>{h.label}</span><span>{[h.held_by_name, h.held_by_license, formatDate(h.held_at)].filter(Boolean).join(', ')}</span>{h.detail && <span>{h.detail}</span>}<span>To be looked at again on {formatDate(h.review_on)}</span></> : view.note.sensitive ? <span>Helpers cannot, because the note is restricted</span> : null}</span></p>
      {holding && <HoldNote view={view} onClose={() => setHolding(false)} onDone={() => { setHolding(false); onDone(); }} />}
    </Side>
  );
}
/** The exception, one note at a time: a licensed professional who treats the member, on one of the three grounds of the federal rule, with a date to look again. */
function HoldNote({ view, onClose, onDone }: { view: NoteView; onClose: () => void; onDone: () => void }) {
  const { message } = App.useApp(); const s = view.rules.sharing!; const [form] = Form.useForm<{ reason: string; detail: string; review_on: string; treats: boolean }>(); const [busy, setBusy] = useState(false);
  if (!s.license) return <Modal open title="Hold back this note" onCancel={onClose} footer={<Button type="primary" onClick={onClose}>Close</Button>}><p>Members have a right to read their notes. Only a licensed professional who treats the member can hold one back. </p><p>{s.license_problem ?? 'No professional license is on the staff record.'} Credentials are kept on your staff profile.</p></Modal>;
  const save = async (v: { reason: string; detail: string; review_on: string; treats: boolean }) => { setBusy(true); try { await act('hold_note_from_member', { note_id: view.note.id, ...v }); void message.success('Note held back'); onDone(); } catch (e) { void message.error(errorText(e)); } finally { setBusy(false); } };
  return (
    <Modal open title="Hold back this note" okText="Hold back note" okButtonProps={{ loading: busy }} onOk={() => form.submit()} onCancel={onClose} destroyOnHidden>
      <p>Members have a right to read their notes. A hold is the exception. The member is told that a note is held and can ask another professional to review it.</p>
      <Form form={form} layout="vertical" onFinish={(v) => void save(v)}>
        <Form.Item name="reason" label="Ground" rules={[{ required: true, message: 'Ground is required.' }]}><Radio.Group className="nt-grounds" options={s.reasons} /></Form.Item>
        <Form.Item name="detail" label="What this is based on" rules={[{ required: true, whitespace: true, min: 10, message: 'Write what you based this on.' }]}><Input.TextArea rows={3} maxLength={1000} /></Form.Item>
        <Form.Item name="review_on" label="Look at it again on" rules={[{ required: true, message: 'Review date is required.' }]}><DateInput /></Form.Item>
        <Form.Item name="treats" valuePropName="checked" rules={[{ validator: (_, on) => (on ? Promise.resolve() : Promise.reject(new Error('Confirm that you treat this member.'))) }]}><Checkbox>I treat this member and decide this in my professional judgment as {s.license}.</Checkbox></Form.Item>
      </Form>
    </Modal>
  );
}
export const SafetyPlan = ({ view }: { view: NoteView }) => (view.rules.safetyPlan ? <Side title="Safety plan"><p className="pl-step"><span><b><Link to={`/forms/responses/${view.rules.safetyPlan.id}`} target="_blank">{view.rules.safetyPlan.number}</Link></b><span>{formatDate(view.rules.safetyPlan.on)}</span></span></p></Side> : null);

interface PickList { key: string; label: string; options: Array<{ value: string; label: string; favorite: 'mine' | 'agency' | null }>; mine: string[] }
const PICKS = ['clinical', 'pick-lists'];
export function usePicks(on: boolean) { return useQuery({ queryKey: PICKS, queryFn: () => act<{ lists: PickList[] }>('list_clinical_picks', {}), enabled: on, staleTime: 5 * 60_000 }); }
/** Checkboxes with a star: what a person uses most stands first. */
export function Picks({ list, value, onChange }: { list: string; value: string[]; onChange: (v: string[]) => void }) {
  const { message } = App.useApp(); const client = useQueryClient(); const one = usePicks(true).data?.lists.find((l) => l.key === list); if (!one) return null;
  const star = async (v: string) => { try { const r = await act<{ lists: PickList[] }>('set_pick_favorites', { list, values: one.mine.includes(v) ? one.mine.filter((x) => x !== v) : [...one.mine, v], scope: 'me' }); client.setQueryData(PICKS, r); } catch (e) { void message.error(errorText(e)); } };
  return <div className="nt-picks">{one.options.map((o) => <div key={o.value}><Checkbox checked={value.includes(o.value)} onChange={(e) => onChange(e.target.checked ? [...value, o.value] : value.filter((x) => x !== o.value))}>{o.label}</Checkbox><Tooltip title={o.favorite === 'mine' ? 'Take out of my favorites' : 'Add to my favorites'}><Button type="text" size="small" className={o.favorite === 'mine' ? 'is-mine' : undefined} icon={<Icon name="star" />} aria-pressed={o.favorite === 'mine'} aria-label={`Favorite: ${o.label}`} onClick={() => void star(o.value)} /></Tooltip></div>)}</div>;
}
