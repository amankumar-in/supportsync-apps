// While a note is written, the text comes first. The facts of the contact (date, time, how, where, outcome, who, case, note type) follow it as
// one quiet sentence with one Edit, which opens them all in the form panel; what was done (interventions, response, core services) is a part of
// its own. Precedent: Attio's note on a phone (plain facts, one per line, then the headed text). The signed and the printed note keep the facts
// on top (NotePaper.tsx), because that is a record others read.
import { Button, Checkbox, Drawer, Form, Input, InputNumber, Select, Switch } from 'antd';
import { useEffect, useState } from 'react';
import { count, formatDate, formatTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { DateInput, TimeInput } from '../../../platform/FieldInput';
import { Icon } from '../../../ui/Icon';
import { Section } from '../../../ui/Page';
import { useReading } from '../../../ui/reading';
import { useMemberEpisodes } from '../api';
import { usePickLabel } from '../shared';
import { minutesBetween, participantsOf, type NoteRow } from './data';
import { METHOD_OF_TYPE } from './NewNote';
import { timeWords } from './NotePaper';
import { Picks } from './NoteRules';
import { useTools } from './NoteSlots';

/** Asks the details to open on one field: `openDetails('nt-time')`. */
const OPEN = 'note-details-open';
export const DETAIL_FIELDS = ['nt-type', 'nt-date', 'nt-time', 'nt-method', 'nt-place', 'nt-mobile', 'nt-outcome', 'nt-who', 'nt-episode'];
export const openDetails = (field: string) => window.dispatchEvent(new CustomEvent(OPEN, { detail: field }));
const FIRST: Record<string, string> = { 'nt-time': 'nt-start', 'nt-who': 'nt-participants' };

export function NoteDetails() {
  const { note, set, view, edit, needed } = useTools(); const label = usePickLabel(); const [open, setOpen] = useState<string | null>(null);
  useEffect(() => { const on = (e: Event) => setOpen(String((e as CustomEvent).detail || 'nt-date')); window.addEventListener(OPEN, on); return () => window.removeEventListener(OPEN, on); }, []);
  const status = note.encounter_status ?? 'completed'; const f = note.visit_facts; const measured = f?.ended_at && f.start_time && f.end_time && minutesBetween(f.start_time, f.end_time) ? { start: f.start_time, end: f.end_time } : null;
  const noTime = !note.start_time && !note.end_time && !note.duration_minutes; const asksTime = view.rules.logTimes || needed.has('time');
  const take = (t: { start: string; end: string }) => { const minutes = minutesBetween(t.start.slice(0, 5), t.end.slice(0, 5)); set({ start_time: t.start, end_time: t.end, ...(minutes !== null ? { duration_minutes: minutes } : {}) }); };
  // Short labeled facts, so that each is found at a glance.
  const facts: Array<[string, string | null]> = [
    ['Date', note.service_date ? formatDate(note.service_date) : null], ['Time', timeWords(note) || null], ['Contact', note.contact_method ? label('outreach_method', note.contact_method) : null],
    ['Place', [note.place_of_service && label('place_of_service', note.place_of_service).replace(/^\d+\s+/, ''), note.mobile_team && 'staff went to the member'].filter(Boolean).join(', ') || null], ['Outcome', label('encounter_status', status)], ['With', participantsOf(note).replace(/; /g, ', ')],
    ['Note type', label('note_type', note.type) || 'Not chosen'], ['Case', note._labels?.episode_id ? String(note._labels.episode_id) : null],
  ];
  // What signing asks for and is not there yet is named here, each with the one press that leads to its field.
  const missing: Array<[string, string]> = [
    ...(needed.has('service_date') ? [['nt-date', 'Choose the date'] as [string, string]] : []), ...(noTime && asksTime ? [['nt-time', 'Add the time'] as [string, string]] : []),
    ...(needed.has('contact_method') ? [['nt-method', 'Choose how'] as [string, string]] : []), ...(needed.has('place_of_service') ? [['nt-place', 'Choose the place'] as [string, string]] : []), ...(needed.has('episode_id') ? [['nt-episode', 'Choose the case'] as [string, string]] : []),
  ];
  return (
    <section className="nt-details" aria-label="Visit details">
      <div className="nt-details-line l-base l-flex l-g12"><h3>Visit details</h3>{edit && <Button type="link" size="small" id="nt-details-edit" aria-label="Edit visit details" onClick={() => setOpen('nt-date')}>Edit</Button>}</div>
      <dl className="cp-side l-grid nt-facts">{facts.map(([name, value]) => value && <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
      {edit && (missing.length > 0 || (noTime && (view.booked || measured))) && (
        <p className="nt-details-open">
          {missing.map(([id, words]) => <button key={id} type="button" className="nt-ask" onClick={() => setOpen(id)}><Icon name="warning" />{words}</button>)}
          {noTime && view.booked && <Button size="small" className="nt-booked" onClick={() => take(view.booked!)}>Use the booked time, {formatTime(view.booked.start)} to {formatTime(view.booked.end)}</Button>}
          {noTime && measured && <Button size="small" onClick={() => take(measured)}>Use {note.contact_method === 'in_person' ? 'the time of the visit' : 'the connected time'}, {formatTime(measured.start)} to {formatTime(measured.end)} ({count(minutesBetween(measured.start, measured.end) ?? 0, 'minute')})</Button>}
        </p>
      )}
      {open && <DetailsPanel field={open} onClose={() => setOpen(null)} />}
    </section>
  );
}

type Patch = Partial<NoteRow>;
function DetailsPanel({ field, onClose }: { field: string; onClose: () => void }) {
  const { note, set, view, needed } = useTools(); const { picklist } = useMeta(); const episodes = useMemberEpisodes(note.member_id); const [patch, setPatch] = useState<Patch>({}); const now = { ...note, ...patch } as NoteRow; const put = (p: Patch) => setPatch((x) => ({ ...x, ...p }));
  useEffect(() => { const t = window.setTimeout(() => { const el = document.getElementById(FIRST[field] ?? field); el?.scrollIntoView({ block: 'center' }); (el?.querySelector<HTMLElement>('input') ?? el)?.focus({ preventScroll: true }); }, 350); return () => window.clearTimeout(t); }, [field]);
  const options = (key: string) => (picklist(key)?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }));
  const times = (p: { start_time?: string | null; end_time?: string | null }) => { const minutes = minutesBetween((p.start_time === undefined ? now.start_time : p.start_time)?.slice(0, 5), (p.end_time === undefined ? now.end_time : p.end_time)?.slice(0, 5)); put({ ...p, ...(minutes !== null ? { duration_minutes: minutes } : {}) }); };
  const expected = minutesBetween(now.start_time?.slice(0, 5), now.end_time?.slice(0, 5)); const wrong = Boolean(now.start_time && now.end_time && expected === null);
  const caseWords = (e: { _name?: string | null; _labels?: unknown; closed_on?: unknown }) => `${(e._labels as Record<string, string> | undefined)?.program_id ?? 'Case'}, ${e._name ?? ''}${e.closed_on ? ' (closed)' : ''}`;
  const save = () => { if (wrong) return; if (Object.keys(patch).length) set(patch); onClose(); };
  const need = (key: string, words: string) => (needed.has(key) ? { validateStatus: 'warning' as const, help: words } : {});
  return (
    <Drawer open title="Visit details" size={480} className="ss-form-drawer" onClose={onClose} destroyOnHidden footer={<div className="l-flex l-g8 l-end"><Button onClick={onClose}>Cancel</Button><Button type="primary" disabled={wrong} onClick={save}>Save details</Button></div>}>
      <Form layout="vertical">
        <Form.Item required label="Date of service" htmlFor="nt-date" {...need('service_date', 'Date of service is required.')}><DateInput id="nt-date" value={now.service_date?.slice(0, 10)} onChange={(v) => { if (v) put({ service_date: v }); }} /></Form.Item>
        <div className="nt-details-times">
          <Form.Item required={needed.has('time')} label="Start" htmlFor="nt-start"><TimeInput id="nt-start" value={now.start_time?.slice(0, 5)} onChange={(v) => times({ start_time: v })} /></Form.Item>
          <Form.Item required={needed.has('time')} label="End" htmlFor="nt-end"><TimeInput id="nt-end" value={now.end_time?.slice(0, 5)} onChange={(v) => times({ end_time: v })} /></Form.Item>
          <Form.Item label="Minutes" htmlFor="nt-minutes"><InputNumber id="nt-minutes" className="ss-full" min={0} max={1440} inputMode="numeric" value={now.duration_minutes} onChange={(v) => put({ duration_minutes: v })} /></Form.Item>
        </div>
        {view.booked && !now.start_time && !now.end_time && <p><Button size="small" className="nt-booked" onClick={() => times({ start_time: view.booked!.start, end_time: view.booked!.end })}>Use the booked time, {formatTime(view.booked.start)} to {formatTime(view.booked.end)}</Button></p>}
        {wrong ? <p className="nt-need"><Icon name="warning" />The end time is before the start time.</p> : expected !== null && now.duration_minutes !== null && now.duration_minutes !== expected ? <p className="nt-hint">Start and end give {expected} minutes.</p> : needed.has('time') && !now.duration_minutes && !(now.start_time && now.end_time) ? <p className="nt-need"><Icon name="warning" />The time is required.</p> : null}
        <Form.Item required label="Contact method" htmlFor="nt-method" {...need('contact_method', 'Contact method is required.')}><Select id="nt-method" value={now.contact_method ?? undefined} options={options('outreach_method')} onChange={(v) => put({ contact_method: v })} /></Form.Item>
        <Form.Item label="Place of service" htmlFor="nt-place" {...need('place_of_service', 'Place of service is required.')}><Select id="nt-place" allowClear value={now.place_of_service ?? undefined} options={options('place_of_service')} onChange={(v) => put({ place_of_service: v ?? null })} /></Form.Item>
        {(now.mobile_team || ['in_person', 'street'].includes(now.contact_method ?? '')) && <Form.Item label="Mobile team" htmlFor="nt-mobile"><Select id="nt-mobile" value={now.mobile_team ? 'yes' : 'no'} options={[{ value: 'yes', label: 'Went to the member' }, { value: 'no', label: 'No' }]} onChange={(v) => put(v === 'yes' ? { mobile_team: true, ...(now.place_of_service ? {} : { place_of_service: '15' }) } : { mobile_team: false })} /></Form.Item>}
        <Form.Item label="Encounter status" htmlFor="nt-outcome"><Select id="nt-outcome" value={now.encounter_status ?? 'completed'} options={options('encounter_status')} onChange={(v) => put({ encounter_status: v, ...(v !== 'completed' ? { billable: false } : {}) })} /></Form.Item>
        <Form.Item label="Member present" htmlFor="nt-who"><Switch id="nt-who" checked={now.member_present !== false} onChange={(v) => put({ member_present: v })} /></Form.Item>
        <Form.Item label="Other participants" htmlFor="nt-participants"><Input id="nt-participants" maxLength={500} autoComplete="off" value={now.participants ?? ''} onChange={(e) => put({ participants: e.target.value || null })} /></Form.Item>
        {(now.episode_id || (episodes.data?.length ?? 0) > 0) && <Form.Item label="Case" htmlFor="nt-episode" {...need('episode_id', 'Case is required.')}><Select id="nt-episode" allowClear loading={episodes.isLoading} value={now.episode_id ?? undefined} onChange={(v) => put({ episode_id: v ?? null })} options={(episodes.data ?? []).map((e) => ({ value: e.id, label: caseWords(e) }))} /></Form.Item>}
        <Form.Item label="Note type" htmlFor="nt-type" extra="The type sets what the note requires, how it is billed and who co-signs."><Select id="nt-type" value={now.type ?? undefined} options={options('note_type')} onChange={(v) => { const m = METHOD_OF_TYPE[v]; put({ type: v, ...(m && !now.contact_method ? { contact_method: m.method } : {}), ...(m?.place && !now.place_of_service ? { place_of_service: m.place } : {}) }); }} /></Form.Item>
      </Form>
    </Drawer>
  );
}

/** What was done in the contact: read as words, changed after one Edit. */
export function NoteDone() {
  const { note, view, edit } = useTools(); const services = note.core_services ?? []; const isEcm = note.episode_id ? view.ecmEpisodes.includes(note.episode_id) : view.ecmEpisodes.length > 0;
  const acts = Boolean(note.type && view.note.member_id && edit) || Boolean(note.interventions?.length); const how = Boolean(note.type && view.note.member_id && edit) || Boolean(note.responses?.length); const core = isEcm || services.length > 0;
  if (!acts && !how && !core) return null;
  return (
    <Section title="What was done" edits={edit} className="nt-done">
      {acts && <Done id="nt-used" name="Interventions" list="clinical_intervention" field="interventions" ask="Choose what you did" needs="interventions" />}
      {how && <Done id="nt-response" name="Response" list="member_response_type" field="responses" ask="Select the member’s response" needs="member_response" />}
      {core && <Done id="nt-core" name="ECM core services" list="ecm_core_service" field="core_services" ask="Choose what it was" needs="core_services" plain />}
    </Section>
  );
}
function Done({ id, name, list, field, ask, needs, plain }: { id: string; name: string; list: string; field: 'interventions' | 'responses' | 'core_services'; ask: string; needs: string; /** A list without favorites. */ plain?: boolean }) {
  const { note, set, edit, needed } = useTools(); const reading = useReading() || !edit; const label = usePickLabel(); const { picklist } = useMeta(); const value = note[field] ?? [];
  if (reading) return <div className="nt-done-row" id={id}><b>{name}</b>{value.length ? <span data-shown>{value.map((v) => label(list, v)).join(', ')}</span> : edit ? <span data-shown className={needed.has(needs) ? 'pl-open' : 'pl-none'}>{needed.has(needs) && <Icon name="warning" />}{ask}</span> : <span className="pl-none">Not recorded</span>}</div>;
  return (
    <fieldset className="nt-done-row is-open" id={id}><legend>{name}</legend>
      {plain ? <Checkbox.Group className="nt-checks" value={value} onChange={(v) => set({ [field]: v as string[] })} options={(picklist(list)?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }))} />
        : <Picks list={list} value={value} onChange={(v) => set({ [field]: v })} />}
    </fieldset>
  );
}
