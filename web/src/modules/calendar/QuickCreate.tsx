// The small box that opens when an empty slot is clicked or dragged: pick what kind of entry it is,
// fill in the few things that matter, and save, or carry everything over to the full editor.
// Works by keyboard alone: Enter saves from the title, Esc closes.
import { CloseOutlined, ExclamationCircleOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { App, Button, Checkbox, Input, Segmented, Select, Space, Typography } from 'antd';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { useInvalidateRecords } from '../../lib/records';
import { useCalActions } from './actions';
import { calendarApi, errorText, useCalContext } from './api';
import { caseDefaults } from './caseDefaults';
import { confirmPast, whenLabel } from './past';
import { DayPicker, RecordSelect, StaffSelect, TimeSelect } from './shared';
import { addDays, dayOf, diffDays, instantAt, minuteOf, type Day } from './time';
import type { Draft } from './types';

export type QuickKind = 'appointment' | 'event' | 'task' | 'out_of_office' | 'focus_time' | 'blocked';
export interface QuickDraft { start_at: string; end_at: string; all_day: boolean; start_date?: Day; end_date?: Day; staff_id?: string | null; room_id?: string | null; calendar_id?: string | null; kind?: QuickKind; member_id?: string | null }

const KIND_LABELS: Record<QuickKind, string> = { appointment: 'Appointment', event: 'Event', task: 'Task', out_of_office: 'Out of office', focus_time: 'Focus time', blocked: 'Blocked time' };

export function QuickCreate({ draft, onClose, onMore, phone, onTimes }: { draft: QuickDraft; onClose: () => void; onMore: (draft: Partial<Draft>) => void; phone?: boolean; onTimes?: (day: Day, startMin: number, endMin: number, allDay: boolean) => void }) {
  const { boot, tz, format, typeById } = useCalContext();
  const { can, picklist } = useMeta();
  const [offType, setOffType] = useState<string | null>(null);
  const actions = useCalActions();
  const { message, modal } = App.useApp();
  const invalidate = useInvalidateRecords();
  const me = boot?.me;
  const canBook = Boolean(boot?.permissions.calendar_event.create);
  const kinds = useMemo(() => (Object.keys(KIND_LABELS) as QuickKind[]).filter((k) => (k === 'task' ? can('task.create') : canBook)), [can, canBook]);
  const [kind, setKind] = useState<QuickKind>(draft.kind ?? (draft.member_id ? 'appointment' : draft.all_day ? 'event' : 'appointment'));
  const [title, setTitle] = useState('');
  const [memberId, setMemberId] = useState<string | null>(draft.member_id ?? null);
  const [memberName, setMemberName] = useState<string | null>(null);
  const [typeId, setTypeId] = useState<string | null>(null);
  const [staffId, setStaffId] = useState<string | null>(draft.staff_id ?? me?.id ?? null);
  const [allDay, setAllDay] = useState(draft.all_day);
  const [day, setDay] = useState<Day>(draft.start_date ?? dayOf(draft.start_at, tz));
  const [endDay, setEndDay] = useState<Day>(draft.end_date ?? draft.start_date ?? dayOf(draft.start_at, tz));
  const defaultLength = boot?.settings.default_duration ?? 60;
  // An end that a person chose stays; the kind of appointment sets only an end nobody chose.
  const endTyped = useRef(false);
  const [startMin, setStartMin] = useState(draft.all_day ? 9 * 60 : minuteOf(draft.start_at, tz));
  const [endMin, setEndMin] = useState(() => {
    if (draft.all_day) return 9 * 60 + defaultLength;
    const length = Math.round((new Date(draft.end_at).getTime() - new Date(draft.start_at).getTime()) / 60000);
    return minuteOf(draft.start_at, tz) + (length > 0 ? length : defaultLength);
  });
  const [saving, setSaving] = useState(false);
  const [memberMissing, setMemberMissing] = useState(false);
  const titleRef = useRef<HTMLInputElement>(null);
  useEffect(() => { const t = window.setTimeout(() => titleRef.current?.focus({ preventScroll: true }), 180); return () => window.clearTimeout(t); }, [kind]);

  const timed = !allDay || kind === 'appointment';
  // Keep the block drawn on the calendar in step with the times in the box.
  useEffect(() => { onTimes?.(day, startMin, Math.max(endMin, startMin + 15), !timed); }, [day, startMin, endMin, timed, onTimes]);
  const startAt = instantAt(day, startMin, tz);
  // End by the clock time chosen (so a daylight-saving night keeps the times people typed). An end at
  // or past midnight belongs to the next day, and is there only when chosen as such.
  const backwards = timed && endMin <= startMin;
  const endAt = instantAt(addDays(day, Math.floor(endMin / 1440)), endMin % 1440, tz);
  const type = typeId ? typeById.get(typeId) : undefined;
  const types = (boot?.appointment_types ?? []).filter((t) => !t.allowed_staff?.length || !staffId || t.allowed_staff.includes(staffId));

  // Live check: the member already booked that day, a double booking, outside working hours.
  const checkBody = kind === 'appointment' && !backwards && (memberId || staffId) ? { kind, start_at: startAt.toISOString(), end_at: endAt.toISOString(), staff_id: staffId, member_id: memberId, appointment_type_id: typeId, room_id: draft.room_id ?? undefined } : null;
  const { data: check } = useQuery({ queryKey: ['cal', 'quick-check', checkBody], queryFn: () => calendarApi.conflicts(checkBody!), enabled: Boolean(checkBody), staleTime: 15_000 });

  const payload = (): Record<string, unknown> => {
    const base: Record<string, unknown> = { kind, title: title.trim() || (kind === 'appointment' ? type?.name ?? '' : kind === 'focus_time' ? 'Focus time' : kind === 'blocked' ? 'Blocked' : kind === 'out_of_office' ? 'Out of office' : '') };
    if (timed) Object.assign(base, { all_day: false, start_at: startAt.toISOString(), end_at: endAt.toISOString() });
    else Object.assign(base, { all_day: true, start_date: day, end_date: endDay < day ? day : endDay, start_at: instantAt(day, 0, tz).toISOString(), end_at: instantAt(addDays(endDay < day ? day : endDay, 1), 0, tz).toISOString() });
    if (kind === 'appointment') Object.assign(base, { member_id: memberId, appointment_type_id: typeId, staff_id: staffId });
    else if (['out_of_office', 'focus_time', 'blocked'].includes(kind)) base.staff_id = kind === 'blocked' && draft.room_id ? null : staffId;
    if (draft.room_id) base.room_id = draft.room_id;
    if (draft.calendar_id) base.calendar_id = draft.calendar_id;
    if (kind === 'out_of_office') Object.assign(base, { auto_decline: true, time_off_type: offType });
    return base;
  };

  const save = async () => {
    if (saving) return;
    if (kind === 'event' && !title.trim()) { titleRef.current?.focus(); void message.warning('Title is required.'); return; }
    if (kind === 'task' && !title.trim()) { titleRef.current?.focus(); void message.warning('Task title is required.'); return; }
    if (kind === 'appointment' && !memberId) { setMemberMissing(true); void message.warning('Member is required. Use Event for a meeting without a member.'); return; }
    if (backwards) return;
    if (kind === 'out_of_office' && !offType) { void message.warning('Time off type is required.'); return; }
    if (kind === 'appointment' && !allDay) {
      const start = new Date(String(payload().start_at));
      if (start.getTime() < Date.now() && !(await confirmPast(modal, whenLabel(start, tz, format)))) return;
    }
    setSaving(true);
    try {
      if (kind === 'task') {
        await api('/api/o/task', { json: { subject: title.trim(), due_date: day, due_time: allDay ? null : `${String(Math.floor(startMin / 60)).padStart(2, '0')}:${String(startMin % 60).padStart(2, '0')}`, assignee_id: staffId ?? me?.id, member_id: memberId } });
        invalidate();
        actions.announce('Task added');
        void message.success('Task added');
        onClose();
        return;
      }
      const result = await actions.run({ request: (extra) => calendarApi.create(payload(), extra), done: `${KIND_LABELS[kind]} saved`, canSkip: false });
      if (result) onClose();
    } catch (error) { void message.error(errorText(error)); } finally { setSaving(false); }
  };
  const more = () => {
    const p = payload();
    onMore({ ...(p as Partial<Draft>), kind: kind === 'task' ? 'event' : kind, _memberName: memberName } as Partial<Draft>);
  };

  const warnings = check?.warnings ?? [];
  // An appointment begins with its member and what it is for; every other entry with its time.
  const when = (
    <div className="cal-quick-when">
      <DayPicker ariaLabel="Start date" value={day} onChange={(d) => { if (d) { setEndDay(addDays(d, Math.max(0, diffDays(day, endDay)))); setDay(d); } }} className="cal-quick-date" />
      {timed ? (
        <Space size={4} wrap>
          <TimeSelect label="Start time" format={format} day={day} tz={tz} value={startMin} onChange={(m) => { const len = endMin > startMin ? endMin - startMin : defaultLength; setStartMin(m); setEndMin(m + len); }} />
          <span aria-hidden>–</span>
          <TimeSelect label="End time" format={format} day={day} tz={tz} value={endMin} from={startMin} onChange={(m) => { endTyped.current = true; setEndMin(m); }} />{endMin >= 1440 && <Typography.Text type="secondary" className="cal-note">Ends next day</Typography.Text>}{backwards && <Typography.Text type="danger" className="cal-note">End must be after start.</Typography.Text>}
        </Space>
      ) : (
        <Space size={4}><span aria-hidden>to</span><DayPicker ariaLabel="End date" value={endDay} min={day} onChange={(d) => d && setEndDay(d)} className="cal-quick-date" /></Space>
      )}
      {kind !== 'appointment' && <Checkbox checked={allDay} onChange={(e) => setAllDay(e.target.checked)}>All day</Checkbox>}
    </div>
  );
  return (
    <div className="cal-quick" role="dialog" aria-label="New entry" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose(); } if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); void save(); } }}>
      <div className="cal-quick-head">
        {kind === 'appointment'
          ? <Typography.Title level={4} className="cal-editor-name">New appointment</Typography.Title>
          : (
            <Input
              ref={titleRef as never} variant="underlined" size="large" placeholder="Title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200}
              onPressEnter={() => void save()} aria-label="Title" className="cal-quick-title"
            />
          )}
        <Button type="text" icon={<CloseOutlined />} aria-label="Close" onClick={onClose} />
      </div>
      <Segmented
        size="small" className="cal-quick-kinds" value={kind} onChange={(v) => setKind(v as QuickKind)} aria-label="Entry type"
        options={kinds.map((k) => ({ value: k, label: KIND_LABELS[k] }))}
      />
      <div className="cal-quick-body">
        {kind !== 'appointment' && when}
        {kind === 'appointment' && (
          <>
            <div className={memberMissing && !memberId ? 'cal-field-error' : undefined}>
              <RecordSelect canAdd purpose="booking" object="member" value={memberId} label={memberName} placeholder="Member" ariaLabel="Member" onChange={(v: never) => { setMemberId(v as string | null); setMemberMissing(false); if (v && staffId === me?.id) void caseDefaults(v as string, day).then((d) => { if (d.careManagerId && boot?.staff.some((p) => p.id === d.careManagerId)) setStaffId(d.careManagerId); }).catch(() => undefined); }} onLabel={(_, name) => setMemberName(name)} />
              {memberMissing && !memberId && <Typography.Text type="danger" className="cal-note">Member is required.</Typography.Text>}
            </div>
            <Select
              className="ss-full" allowClear placeholder="Appointment type" value={typeId ?? undefined} showSearch={{ optionFilterProp: 'label' }} aria-label="Appointment type"
              options={types.map((t) => ({ value: t.id, label: `${t.name} · ${t.default_duration} min` }))}
              onChange={(v) => { setTypeId(v ?? null); const t = v ? typeById.get(v) : null; if (t?.default_duration && !endTyped.current) setEndMin(startMin + t.default_duration); }}
            />
            {when}
          </>
        )}
        {(kind === 'appointment' || kind === 'out_of_office' || kind === 'focus_time' || kind === 'blocked' || kind === 'task') && (boot?.me.is_scheduler || kind === 'task') && !(kind === 'blocked' && draft.room_id) && (
          <StaffSelect value={staffId} onChange={(v: never) => setStaffId(v)} placeholder={kind === 'task' ? 'Assigned to' : 'Staff'} allowClear={false} />
        )}
        {kind === 'task' && <RecordSelect object="member" value={memberId} label={memberName} placeholder="Member" onChange={(v: never) => setMemberId(v as string | null)} onLabel={(_, name) => setMemberName(name)} />}
        {kind === 'out_of_office' && <Select className="ss-full" placeholder="Time off type" aria-label="Time off type" value={offType ?? undefined} onChange={(t) => setOffType(t)} options={(picklist('time_off_type')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }))} />}
        {kind === 'out_of_office' && <Typography.Text type="secondary" className="cal-note">New invitations are declined during this time.{boot?.agency_settings.time_off_needs_approval ? ' Requires supervisor approval.' : ''}</Typography.Text>}
        {warnings.length > 0 && (
          <div className="cal-quick-warn" role="status">
            <ExclamationCircleOutlined /> <span>{warnings.slice(0, 3).map((w) => w.message).join(' ')}</span>
          </div>
        )}
      </div>
      <div className="cal-quick-foot">
        {kind !== 'task' && <Button type="link" onClick={more} className="cal-link-button">More options</Button>}
        <span className="ss-toolbar-spacer" />
        {phone && <Button onClick={onClose}>Cancel</Button>}
        <Button type="primary" onClick={() => void save()} loading={saving}>{kind === 'appointment' ? 'Book appointment' : 'Save'}</Button>
      </div>
    </div>
  );
}
