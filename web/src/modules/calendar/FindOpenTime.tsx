// Find open time: choose what the visit needs, see when someone is free, and book it. Precedent: the "find next available"
// search in athenaOne and Google Calendar's "Find a time". The times come from working hours, entries, buffers and holidays.
import { useQueryClient } from '@tanstack/react-query';
import { Button, Checkbox, Drawer, Form, InputNumber, Select } from 'antd';
import { TimePicker } from '../../platform/pickers';
import dayjs from 'dayjs';
import { useState } from 'react';
import { useMeta } from '../../lib/meta';
import { useRecord } from '../../lib/records';
import { SlotPicker, type Slot } from '../../platform/SlotPicker';
import { act } from '../cards/data';
import { useCalActions } from './actions';
import { cal, useCalContext } from './api';
import { useCalHost } from './host';
import { RecordSelect, StaffSelect, WEEKDAY_KEYS, WEEKDAY_LABELS } from './shared';
import { diffDays, type Day } from './time';
import type { ActionResult } from './types';

interface Found { duration_minutes: number; language_matched: boolean; staff: Array<{ staff_id: string; staff_name: string; slots: Array<{ start_at: string; end_at: string }> }> }
/** One open time and everyone who is free then. */
type StaffedSlot = Slot & { staff: string[] };
/** What the visit is held as, for each way it can happen. */
const PLACE: Record<string, string> = { in_person: 'site', video: 'telehealth', phone: 'phone', home_visit: 'member_home', community: 'community' };

export function FindOpenTime({ memberId: given, typeId: givenType, staffId: givenStaff, recallId, onClose }: { memberId?: string | null; typeId?: string | null; staffId?: string | null; recallId?: string; onClose: () => void }) {
  const { boot, tz, format, typeById, staffById } = useCalContext();
  const { picklist } = useMeta();
  const actions = useCalActions();
  const host = useCalHost();
  const client = useQueryClient();
  const [memberId, setMemberId] = useState<string | null>(given ?? null);
  const [typeId, setTypeId] = useState<string | null>(givenType ?? null);
  const [length, setLength] = useState<number | null>(null);
  const [staffIds, setStaffIds] = useState<string[]>(givenStaff ? [givenStaff] : []);
  const [siteId, setSiteId] = useState<string | null>(null);
  const [modality, setModality] = useState<string | null>(null);
  const [language, setLanguage] = useState<string | null | undefined>(undefined);
  const [specialties, setSpecialties] = useState<string[]>([]);
  const [populations, setPopulations] = useState<string[]>([]);
  const [weekdays, setWeekdays] = useState<string[]>([]);
  const [after, setAfter] = useState<string | null>(null);
  const [before, setBefore] = useState<string | null>(null);
  const [notify, setNotify] = useState(false);
  const [picked, setPicked] = useState<StaffedSlot | null>(null);
  const [who, setWho] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const member = useRecord('member', memberId ?? undefined);
  // The member's own language is searched for until the person chooses another, or none.
  const spoken = typeof member.data?.spoken_language === 'string' && member.data.spoken_language !== 'english' ? member.data.spoken_language : null;
  const speaks = language === undefined ? spoken : language;
  const type = typeId ? typeById.get(typeId) : undefined;
  const wrongTimes = Boolean(after && before && before <= after);
  const criteria = {
    ...(typeId ? { appointment_type_id: typeId } : {}), ...(length ? { duration_minutes: length } : {}), ...(staffIds.length ? { staff_ids: staffIds } : {}), ...(siteId ? { site_id: siteId } : {}), ...(modality ? { modality } : {}),
    ...(speaks ? { language: speaks } : {}), ...(specialties.length ? { specialties } : {}), ...(populations.length ? { populations } : {}), ...(weekdays.length ? { weekdays } : {}), ...(after ? { time_from: after } : {}), ...(before && !wrongTimes ? { time_to: before } : {}),
  };
  const listed = (key: 'specialties' | 'populations') => [...new Set((boot?.staff ?? []).flatMap((p) => p[key] ?? []))].sort().map((value) => ({ value, label: value }));
  const change = <T,>(set: (v: T) => void) => (v: T) => { set(v); setPicked(null); setWho(null); };
  const load = async (from: Day, to: Day): Promise<StaffedSlot[]> => {
    const r = await act<Found>('find_open_times', { ...criteria, from, days: diffDays(from, to) + 1, every: true });
    const all = new Map<string, StaffedSlot>();
    for (const s of r.staff) for (const x of s.slots) { const at = all.get(x.start_at); if (at) at.staff.push(s.staff_id); else all.set(x.start_at, { start: x.start_at, end: x.end_at, staff: [s.staff_id] }); }
    return [...all.values()].sort((a, b) => a.start.localeCompare(b.start));
  };
  const staffId = who ?? picked?.staff[0] ?? null;
  const entry = () => ({ member_id: memberId, start_at: picked!.start, end_at: picked!.end, staff_id: staffId, appointment_type_id: typeId, site_id: siteId, ...(modality ? { location_type: PLACE[modality] } : {}) });
  const book = async () => {
    setTried(true);
    if (!memberId || !picked) return;
    setBusy(true);
    const result = await actions.run({ request: (extra) => cal<ActionResult>('/api/actions/book_appointment', { json: { ...Object.fromEntries(Object.entries(entry()).filter(([, v]) => v !== null)), notify_member: notify, ...(recallId ? { recall_id: recallId } : {}), ...(extra.override_reason ? { override_reason: extra.override_reason } : {}) } }), done: 'Appointment booked' });
    setBusy(false);
    if (result) onClose(); else { setPicked(null); void client.invalidateQueries({ queryKey: ['cal', 'find-open-time'] }); }
  };
  const time = (v: string | null) => (v ? dayjs(`2000-01-01T${v}`) : null);
  const clock = { format: format === '24h' ? 'HH:mm' : 'h:mm A', use12Hours: format !== '24h', minuteStep: 15 as const, needConfirm: false, className: 'ss-full' };
  return (
    <Drawer open onClose={onClose} title="Find open time" size={960} destroyOnHidden>
      <Form layout="vertical" className="cal-find-form">
        <Form.Item required label="Member" htmlFor="find-member" validateStatus={tried && !memberId ? 'error' : undefined} help={tried && !memberId ? 'Member is required.' : undefined}><RecordSelect id="find-member" purpose="booking" object="member" canAdd value={memberId} onChange={change(setMemberId) as never} placeholder="Select member" /></Form.Item>
        <Form.Item label="Appointment type" htmlFor="find-type"><Select id="find-type" allowClear showSearch={{ optionFilterProp: 'label' }} placeholder="Any" value={typeId ?? undefined} onChange={(v) => change(setTypeId)(v ?? null)} options={(boot?.appointment_types ?? []).map((t) => ({ value: t.id, label: t.name }))} /></Form.Item>
        <Form.Item label="Duration" htmlFor="find-length"><InputNumber id="find-length" className="ss-full" min={5} max={480} step={5} suffix="min" placeholder={String(type?.default_duration ?? 60)} value={length} onChange={(v) => change(setLength)(v ?? null)} /></Form.Item>
        <Form.Item label="Staff" htmlFor="find-staff"><StaffSelect id="find-staff" multiple placeholder="Anyone available" value={staffIds} onChange={change(setStaffIds) as never} /></Form.Item>
        {(boot?.sites ?? []).length > 0 && <Form.Item label="Site" htmlFor="find-site"><Select id="find-site" allowClear showSearch={{ optionFilterProp: 'label' }} placeholder="Any" value={siteId ?? undefined} onChange={(v) => change(setSiteId)(v ?? null)} options={boot!.sites.map((s) => ({ value: s.id, label: s.name }))} /></Form.Item>}
        <Form.Item label="Modality" htmlFor="find-modality"><Select id="find-modality" allowClear placeholder="Any" value={modality ?? undefined} onChange={(v) => change(setModality)(v ?? null)} options={(picklist('appointment_modality')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>
        <Form.Item label="Language" htmlFor="find-language"><Select id="find-language" allowClear showSearch={{ optionFilterProp: 'label' }} placeholder="Any" value={speaks ?? undefined} onChange={(v) => change<string | null | undefined>(setLanguage)(v ?? null)} options={(picklist('language')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }))} /></Form.Item>
        {listed('specialties').length > 0 && <Form.Item label="Specialty" htmlFor="find-specialty"><Select id="find-specialty" mode="multiple" maxTagCount="responsive" allowClear placeholder="Any" value={specialties} onChange={change(setSpecialties)} options={listed('specialties')} /></Form.Item>}
        {listed('populations').length > 0 && <Form.Item label="Population" htmlFor="find-population"><Select id="find-population" mode="multiple" maxTagCount="responsive" allowClear placeholder="Any" value={populations} onChange={change(setPopulations)} options={listed('populations')} /></Form.Item>}
        <Form.Item label="Days" htmlFor="find-days"><Select id="find-days" mode="multiple" maxTagCount="responsive" allowClear placeholder="Any" value={weekdays} onChange={change(setWeekdays)} options={WEEKDAY_KEYS.map((d) => ({ value: d, label: WEEKDAY_LABELS[d] }))} /></Form.Item>
        <Form.Item label="Not before" htmlFor="find-after"><TimePicker id="find-after" {...clock} value={time(after)} onChange={(v) => change(setAfter)(v?.format('HH:mm') ?? null)} /></Form.Item>
        <Form.Item label="Not after" htmlFor="find-before" validateStatus={wrongTimes ? 'error' : undefined} help={wrongTimes ? 'Not after must be later than Not before.' : undefined}><TimePicker id="find-before" {...clock} value={time(before)} onChange={(v) => change(setBefore)(v?.format('HH:mm') ?? null)} /></Form.Item>
      </Form>
      <SlotPicker
        key={JSON.stringify(criteria)} queryKey={['cal', 'find-open-time', criteria]} load={load} tz={tz} format={format} picked={picked} onPick={(s) => { setPicked(s as StaffedSlot | null); setWho(null); }}
        action={<>
          {picked && <Select aria-label="Staff" className="cal-find-who" showSearch={{ optionFilterProp: 'label' }} value={staffId} onChange={setWho} options={picked.staff.map((id) => ({ value: id, label: staffById.get(id)?.name ?? 'Staff' }))} />}
          <Checkbox checked={notify} onChange={(e) => setNotify(e.target.checked)}>Notify member</Checkbox>
          <Button disabled={!picked} onClick={() => { host.newEntry({ kind: 'appointment', ...entry() }); onClose(); }}>More options</Button>
          <Button type="primary" disabled={!picked} loading={busy} onClick={() => void book()}>Book</Button>
        </>}
      />
    </Drawer>
  );
}
