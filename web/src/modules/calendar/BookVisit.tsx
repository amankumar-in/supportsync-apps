// "Book visit" on a member's page (design/member-pages, book visit): how it is held, with whom and how long, a free day and time, and nothing else. Everything a visit can carry besides
// (guests, repeating, a room, an interpreter) stands behind "All fields", which opens the calendar's own form with what was chosen. Precedent: athenaOne's "find next available" and
// Google Calendar's "Find a time".
import { useQueryClient } from '@tanstack/react-query';
import { App, Button, Checkbox, Drawer, Radio, Select } from 'antd';
import { useState } from 'react';
import { useMeta } from '../../lib/meta';
import { SlotPicker, type Slot } from '../../platform/SlotPicker';
import { slotWords } from '../../platform/slot-words';
import { Ways } from '../../ui/Actions';
import { Icon, type IconName } from '../../ui/Icon';
import { useSize } from '../../ui/size';
import { act } from '../cards/data';
import { useCalActions } from './actions';
import { cal, useCalContext } from './api';
import { useCalHost } from './host';
import { diffDays, type Day } from './time';
import type { ActionResult } from './types';

interface Found { staff: Array<{ staff_id: string; slots: Array<{ start_at: string; end_at: string }> }> }
const WAYS: Array<{ value: string; label: string; icon: IconName; modality: string }> = [
  { value: 'member_home', label: 'Home', icon: 'home', modality: 'home_visit' }, { value: 'site', label: 'Office', icon: 'office', modality: 'in_person' },
  { value: 'telehealth', label: 'Video', icon: 'video', modality: 'video' }, { value: 'phone', label: 'Phone', icon: 'phone', modality: 'phone' },
];
const lengthWords = (m: number) => (m < 60 ? `${m} minutes` : m % 60 ? `${Math.floor(m / 60)} hr ${m % 60} min` : `${m / 60} ${m === 60 ? 'hour' : 'hours'}`);

export interface BookAsk { typeId?: string | null; staffId?: string | null; recallId?: string }

export function BookVisit({ memberId, name, episodeId, ask, onClose }: { memberId: string; /** The member's first name. */ name: string; episodeId?: string | null; ask: BookAsk; onClose: () => void }) {
  const { boot, tz, format, typeById } = useCalContext(); const { meta } = useMeta(); const { message } = App.useApp(); const actions = useCalActions(); const host = useCalHost(); const client = useQueryClient(); const phone = useSize() === 'phone';
  const types = boot?.appointment_types ?? [];
  const typeFor = (way: string) => types.find((t) => t.default_location_type === way)?.id ?? null;
  const first = ask.typeId ? typeById.get(ask.typeId) : undefined;
  const [way, setWay] = useState(first?.default_location_type ?? 'member_home'); const [chosen, setChosen] = useState<string | null | undefined>(ask.typeId ?? undefined);
  const typeId = chosen === undefined ? typeFor(way) : chosen; const type = typeId ? typeById.get(typeId) : undefined;
  const [staffId, setStaffId] = useState(ask.staffId ?? meta.user.id); const [length, setLength] = useState<number | null>(null); const [site, setSite] = useState<string | null>(null);
  const [picked, setPicked] = useState<Slot | null>(null); const [notify, setNotify] = useState(false); const [busy, setBusy] = useState(false);
  // The kind is asked only where it says more than Home, Office, Video or Phone already do: a visit opened as an assessment or a meeting. "All fields" has every kind.
  const askKind = Boolean(type) && !/^(home|office|video|phone|community)( visit| call| check-in)?$/i.test(type!.name);
  const minutes = length ?? type?.default_duration ?? 60; const sites = boot?.sites ?? []; const siteId = way === 'site' ? site ?? (sites.length === 1 ? sites[0]!.id : null) : null;
  const criteria = { duration_minutes: minutes, staff_ids: [staffId], modality: WAYS.find((w) => w.value === way)?.modality, ...(typeId ? { appointment_type_id: typeId } : {}), ...(siteId ? { site_id: siteId } : {}) };
  const change = <T,>(set: (v: T) => void) => (v: T) => { set(v); setPicked(null); };
  const load = async (from: Day, to: Day): Promise<Slot[]> => {
    const r = await act<Found>('find_open_times', { ...criteria, from, days: diffDays(from, to) + 1, every: true });
    return r.staff.flatMap((s) => s.slots.map((x) => ({ start: x.start_at, end: x.end_at }))).sort((a, b) => a.start.localeCompare(b.start));
  };
  const entry = () => ({ member_id: memberId, staff_id: staffId, location_type: way, appointment_type_id: typeId, site_id: siteId, ...(episodeId ? { episode_id: episodeId } : {}), ...(picked ? { start_at: picked.start, end_at: picked.end } : {}) });
  const book = async () => {
    if (!picked) { void message.error('Choose a day and a time.'); return; }
    setBusy(true);
    const values = Object.fromEntries(Object.entries(entry()).filter(([k, v]) => v !== null && k !== 'episode_id'));
    const result = await actions.run({ request: (extra) => cal<ActionResult>('/api/actions/book_appointment', { json: { ...values, notify_member: notify, ...(ask.recallId ? { recall_id: ask.recallId } : {}), ...(extra.override_reason ? { override_reason: extra.override_reason } : {}) } }), done: 'Visit booked' });
    setBusy(false);
    if (result) onClose(); else { setPicked(null); void client.invalidateQueries({ queryKey: ['cal', 'find-open-time'] }); }
  };
  return (
    <Drawer open rootClassName="sec-panel vm-book" placement={phone ? 'bottom' : 'right'} size={phone ? '86%' : 500} onClose={onClose} title="Book visit" destroyOnHidden
      footer={<div className="sec-foot"><Button onClick={onClose}>Cancel</Button><Button type="primary" loading={busy} disabled={!picked} onClick={() => void book()}>Book visit</Button></div>}>
      <Radio.Group className="sec-pick vm-ways" optionType="button" aria-label="How it is held" value={way} onChange={(e) => { setWay(String(e.target.value)); setChosen(undefined); setPicked(null); }}
        options={WAYS.map((w) => ({ value: w.value, label: <span className="l-flex l-mid l-g8">{!phone && <Icon name={w.icon} on={way === w.value} />}{w.label}</span> }))} />
      <div className="vm-pair">
        <label className="sec-said">With<Select aria-label="With" showSearch={{ optionFilterProp: 'label' }} value={staffId} onChange={change(setStaffId)} options={(boot?.staff ?? []).map((s) => ({ value: s.id, label: s.id === meta.user.id ? 'You' : s.name }))} /></label>
        <label className="sec-said">How long<Select aria-label="How long" value={minutes} onChange={change(setLength)} options={[...new Set([15, 30, 45, 60, 90, 120, minutes])].sort((a, b) => a - b).map((m) => ({ value: m, label: lengthWords(m) }))} /></label>
      </div>
      {askKind && <label className="sec-said vm-one">Kind of visit<Select aria-label="Kind of visit" allowClear showSearch={{ optionFilterProp: 'label' }} placeholder="Choose a kind" value={typeId ?? undefined} onChange={(v) => { setChosen(v ?? null); setLength(null); setPicked(null); }} options={types.map((t) => ({ value: t.id, label: t.name }))} /></label>}
      {way === 'site' && sites.length > 1 && <label className="sec-said vm-one">Office<Select aria-label="Office" allowClear placeholder="Any" value={site ?? undefined} onChange={(v) => change(setSite)(v ?? null)} options={sites.map((s) => ({ value: s.id, label: s.name }))} /></label>}
      <SlotPicker key={JSON.stringify(criteria)} queryKey={['cal', 'find-open-time', criteria]} load={load} tz={tz} format={format} picked={picked} onPick={setPicked} action={null} foldEvening />
      <div className="vm-under">
        {picked && <p className="vm-when" aria-live="polite">{slotWords(picked, tz, 'en', format).day}, {slotWords(picked, tz, 'en', format).time}</p>}
        <Checkbox checked={notify} onChange={(e) => setNotify(e.target.checked)}>Send {name} the booking</Checkbox>
      </div>
      <Ways items={[{ key: 'all', label: 'All fields', run: () => { host.newEntry({ kind: 'appointment', ...entry() }); onClose(); } }]} />
    </Drawer>
  );
}
