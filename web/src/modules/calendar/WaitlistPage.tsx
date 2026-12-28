// The waitlist: members who want an earlier or currently unavailable time. Each entry can be matched
// to open times (next available that fits their preferences), booked directly, or offered a time by
// text or email; the first to accept gets it.
import { MoreFilters } from '../../platform/Views';
import { MoreActions } from '../../ui/Page';
import { ListSearch, NewButton } from '../../ui/ListBar';
import { Icon } from '../../ui/Icon';
import { Dial } from '../../platform/Dial';
import { CalendarOutlined, MoreOutlined, SendOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Drawer, Dropdown, Empty, Select, Skeleton, Space, Tag, Typography } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { download } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { listRecords, useRecord } from '../../lib/records';
import { formatDateTime } from '../../lib/format';
import { phoneCells } from '../../lib/phoneTable';
import { usePhone } from './frontdesk/common';
import { RecordForm } from '../../platform/RecordForm';
import { useCalActions } from './actions';
import { cal, errorText, useCalContext, useRefreshCalendar } from './api';
import { CalHost } from './host';
import { CalList, StaffAvatar, TO_SCHEDULE } from './shared';
import { useViews } from '../../platform/Views';
import { Stopped } from '../../platform/Stopped';
import { Recalls } from './RecallsPage';
import { clock, dayOf, diffDays, shortDate, type Day } from './time';
import { notSentText } from './not-sent';
import { LogContact } from './LogContact';
import { SlotPicker, type Slot } from '../../platform/SlotPicker';
import { DataTable } from '../../platform/DataTable';

interface Entry { id: string; member_id: string; appointment_type_id: string | null; _labels?: Record<string, string | null>; preferred_staff?: string[] | null; preferred_days?: string[] | null; time_from?: string | null; time_to?: string | null; earliest_date?: string | null; latest_date?: string | null; modality?: string | null; site_id?: string | null; urgency?: string | null; status: string; created_at: string; last_contact_at?: string | null; last_contact_note?: string | null; notes?: string | null }

export function WaitlistPage() {
  const { view, closed } = useViews(TO_SCHEDULE);
  if (!view) return <div className="ss-page"><Stopped kind="refused" title={closed ? `Your role cannot open the ${closed}` : 'Your role cannot open this page'} /></div>;
  return <CalHost>{view === 'recalls' ? <Recalls /> : <Waitlist />}</CalHost>;
}

function Waitlist() {
  const { boot, format, tz } = useCalContext();
  const phone = usePhone();
  const { option, picklist, can } = useMeta();
  const { message } = App.useApp();
  const [status, setStatus] = useState<string[]>(['waiting', 'offered']);
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Entry | null>(null);
  const [matching, setMatching] = useState<Entry | null>(null);
  const [calling, setCalling] = useState<Entry | null>(null);
  const [type, setType] = useState<string | null>(null);
  const [urgency, setUrgency] = useState<string | null>(null);
  const filters = [...(status.length ? [{ field: 'status', op: 'in' as const, value: status }] : []), ...(type ? [{ field: 'appointment_type_id', op: 'eq' as const, value: type }] : []), ...(urgency ? [{ field: 'urgency', op: 'eq' as const, value: urgency }] : [])];
  const list = useQuery({
    queryKey: ['records', 'waitlist_entry', 'page', status, q, type, urgency],
    queryFn: () => listRecords('waitlist_entry', { q: q || undefined, filters, sort: [{ field: 'urgency', dir: 'desc' }, { field: 'created_at', dir: 'asc' }], pageSize: 200 }),
  });
  const rows = (list.data?.records ?? []) as unknown as Entry[];
  const hhmm = (t: string) => clock(Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5)), format);
  const [loadedAt] = useState(() => Date.now());
  const days = (iso: string) => Math.max(0, Math.floor((loadedAt - new Date(iso).getTime()) / 86_400_000));
  // The list as filtered, with the product's own export (it is written to the audit log).
  const downloadCsv = () => { void download('/api/o/waitlist_entry/export', { q: q || undefined, filters, sort: [{ field: 'created_at', dir: 'asc' }], columns: ['member_id', 'appointment_type_id', 'urgency', 'status', 'preferred_days', 'time_from', 'time_to', 'created_at', 'last_contact_at', 'last_contact_note'] }).catch((e) => void message.error(errorText(e))); };
  const statusOptions = (picklist('waitlist_status')?.options ?? []).map((o) => ({ value: o.value, label: o.label }));
  return (
    <CalList title="To schedule" views={TO_SCHEDULE}
      actions={<>
        {can('data.export&waitlist_entry.export') && rows.length > 0 && <MoreActions items={[{ key: 'export', label: 'Export', icon: <Icon name="download" />, onClick: downloadCsv }]} />}
        {can('waitlist_entry.create') && <NewButton words="Add to waitlist" onClick={() => setAdding(true)} />}
      </>}
      tools={<>
        <span className="ss-toolbar-spacer" />
        <ListSearch what="members" value={q} onChange={setQ} />
        <MoreFilters active={(type ? 1 : 0) + (urgency ? 1 : 0) + (status.join() === 'waiting,offered' ? 0 : 1)}>
          <Select mode="multiple" allowClear placeholder="Any status" value={status} onChange={setStatus} options={statusOptions} className="calf-status-select" aria-label="Status" maxTagCount="responsive" />
          <Select allowClear placeholder="Any appointment type" aria-label="Appointment type" className="calf-staff-select" value={type ?? undefined} onChange={(v) => setType(v ?? null)} showSearch={{ optionFilterProp: 'label' }} options={(boot?.appointment_types ?? []).map((t) => ({ value: t.id, label: t.name }))} />
          <Select allowClear placeholder="Any urgency" aria-label="Urgency" className="calf-staff-select" value={urgency ?? undefined} onChange={(v) => setUrgency(v ?? null)} options={(picklist('priority')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} />
        </MoreFilters>
      </>}
    >
      {list.error ? <Alert type="error" showIcon title={errorText(list.error)} /> : list.isPending ? <Skeleton active /> : rows.length === 0 ? <Empty description="No waitlist entries" /> : (
        <div className="ss-list ss-list-embedded"><DataTable opens={{ to: (r) => `/o/waitlist_entry/${r.id}` }}
          rowKey="id" dataSource={rows} pagination={{ pageSize: 50, hideOnSinglePage: true }} scroll={{ x: 1080 }}
          columns={phoneCells<Entry>([
            { title: 'Member', key: 'm', render: (_, r: Entry) => <Link to={`/o/member/${r.member_id}`}>{r._labels?.member_id ?? 'Member'}</Link> },
            { title: 'Appointment type', key: 't', render: (_, r: Entry) => { const type = r._labels?.appointment_type_id ?? (r.appointment_type_id ? boot?.appointment_types.find((t) => t.id === r.appointment_type_id)?.name : null); return phone ? `${type ?? 'Any appointment'} · waiting ${days(r.created_at)} ${days(r.created_at) === 1 ? 'day' : 'days'}` : type ?? 'Any'; } },
            { title: 'Preferences', key: 'p', render: (_, r: Entry) => <Typography.Text type="secondary">{[r.preferred_days?.length ? r.preferred_days.map((d) => d.slice(0, 1).toUpperCase() + d.slice(1, 3)).join(', ') : null, r.time_from || r.time_to ? `${r.time_from ? hhmm(r.time_from) : 'any time'} – ${r.time_to ? hhmm(r.time_to) : 'any time'}` : null, r.modality ? option('appointment_modality', r.modality)?.label : null, r.preferred_staff?.length ? r.preferred_staff.map((s) => boot?.staff.find((x) => x.id === s)?.name).filter(Boolean).join(', ') : null].filter(Boolean).join(' · ') || 'Any time'}</Typography.Text> },
            { title: 'Urgency', key: 'u', render: (_, r: Entry) => { const o = option('priority', r.urgency); return r.urgency ? <Tag color={o?.color && o.color !== 'default' ? o.color : undefined}>{o?.label ?? r.urgency}</Tag> : null; } },
            { title: 'Date added', key: 'c', render: (_, r: Entry) => shortDate(dayOf(r.created_at, tz), true), sorter: (a: Entry, b: Entry) => a.created_at.localeCompare(b.created_at) },
            { title: 'Last contact', key: 'l', render: (_, r: Entry) => (r.last_contact_at ? <span>{shortDate(dayOf(r.last_contact_at, tz), true)}{r.last_contact_note && <><br /><Typography.Text type="secondary">{r.last_contact_note}</Typography.Text></>}</span> : ''), sorter: (a: Entry, b: Entry) => (a.last_contact_at ?? '').localeCompare(b.last_contact_at ?? '') },
            { title: 'Waiting', key: 'w', render: (_, r: Entry) => `${days(r.created_at)} ${days(r.created_at) === 1 ? 'day' : 'days'}`, sorter: (a: Entry, b: Entry) => a.created_at.localeCompare(b.created_at) },
            { title: 'Status', key: 's', render: (_, r: Entry) => <Tag>{option('waitlist_status', r.status)?.label ?? r.status}</Tag> },
            { title: '', key: 'a', width: 170, render: (_, r: Entry) => (
              <Space size={4} onClick={(e) => e.stopPropagation()}>
                {['waiting', 'offered'].includes(r.status) && <Button type="primary" size="small" icon={<CalendarOutlined />} onClick={() => setMatching(r)}>Find a time</Button>}
                {can('waitlist_entry.edit') && <Dropdown trigger={['click']} placement="bottomRight" menu={{ items: [...(['waiting', 'offered'].includes(r.status) ? [{ key: 'contact', label: 'Log contact' }] : []), { key: 'edit', label: 'Edit' }], onClick: ({ key }) => (key === 'edit' ? setEditing(r) : setCalling(r)) }}><Button size="small" type="text" icon={<MoreOutlined />} aria-label={`More actions for ${r._labels?.member_id ?? 'member'}`} /></Dropdown>}
              </Space>
            ) },
          ])}
        /></div>
      )}
      <RecordForm object="waitlist_entry" open={adding || Boolean(editing)} record={editing as never} onClose={() => { setAdding(false); setEditing(null); }} onSaved={() => { setAdding(false); setEditing(null); void list.refetch(); }} title={editing ? 'Edit waitlist entry' : 'Add to waitlist'} />
      {calling && <LogContact about={{ waitlist_entry_id: calling.id }} name={calling._labels?.member_id ?? 'Member'} onClose={() => { setCalling(null); void list.refetch(); }} />}
      {matching && <MatchDrawer entry={matching} onClose={() => setMatching(null)} onDone={() => { setMatching(null); void list.refetch(); }} />}
    </CalList>
  );
}

/** Open times that fit one waiting member, with Book and Offer. */
function MatchDrawer({ entry, onClose, onDone }: { entry: Entry; onClose: () => void; onDone: () => void }) {
  const { tz, format, staffById, boot } = useCalContext();
  const { option, picklist } = useMeta();
  const actions = useCalActions();
  const refresh = useRefreshCalendar();
  const { message, modal } = App.useApp();
  const [channel, setChannel] = useState<'sms' | 'email' | undefined>();
  const [staff, setStaff] = useState<string | null>(null); const [picked, setPicked] = useState<Slot | null>(null);
  const params = new URLSearchParams();
  // A visit always says what kind it is and where, also when the waitlist entry never did.
  const [typeId, setTypeId] = useState<string | null>(entry.appointment_type_id ?? null); const [where, setWhere] = useState<string | null>(null);
  if (typeId) params.set('appointment_type_id', typeId);
  if (entry.preferred_staff?.length) params.set('staff_ids', entry.preferred_staff.join(','));
  if (entry.preferred_days?.length) params.set('weekdays', entry.preferred_days.join(','));
  if (entry.time_from) params.set('time_from', entry.time_from.slice(0, 5));
  if (entry.time_to) params.set('time_to', entry.time_to.slice(0, 5));
  if (entry.site_id) params.set('site_id', entry.site_id);
  if (entry.modality) params.set('modality', entry.modality);
  if (entry.earliest_date) params.set('from', entry.earliest_date);
  const member = useRecord('member', entry.member_id ?? undefined);
  const language = typeof member.data?.spoken_language === 'string' && member.data.spoken_language !== 'english' ? member.data.spoken_language : null;
  if (language) params.set('language', language);
  params.set('days', '45'); params.set('per_staff', '1');
  const slots = useQuery({ queryKey: ['cal', 'waitlist', 'next-available', entry.id, language], enabled: !entry.member_id || !member.isPending, queryFn: () => cal<{ language?: string | null; language_matched?: boolean; no_hours?: boolean; duration_minutes: number; staff: Array<{ staff_id: string; staff_name: string; slots: Array<{ start_at: string; end_at: string }> }> }>(`/api/calendar/next-available?${params}`) });
  const withTimes = (slots.data?.staff ?? []).filter((x) => x.slots.length); const staffId = staff ?? withTimes[0]?.staff_id ?? null;
  const load = async (from: Day, to: Day): Promise<Slot[]> => {
    const start = entry.earliest_date && entry.earliest_date.slice(0, 10) > from ? entry.earliest_date.slice(0, 10) : from; if (start > to) return [];
    const p = new URLSearchParams(params); p.set('staff_ids', staffId!); p.set('from', start); p.set('days', String(diffDays(start, to) + 1)); p.set('every', 'true'); p.delete('language');
    const r = await cal<{ staff: Array<{ slots: Array<{ start_at: string; end_at: string }> }> }>(`/api/calendar/next-available?${p}`);
    return (r.staff[0]?.slots ?? []).map((x) => ({ start: x.start_at, end: x.end_at }));
  };
  const book = async (staffId: string, slot: { start_at: string; end_at: string }) => {
    if (!typeId) { void message.warning('Appointment type is required.'); return; }
    if (!where && !entry.site_id && entry.modality !== 'video' && entry.modality !== 'phone') { void message.warning('Location is required.'); return; }
    const result = await actions.run({ request: (extra) => cal(`/api/calendar/waitlist/${entry.id}/book`, { json: { event: { start_at: slot.start_at, end_at: slot.end_at, staff_id: staffId, appointment_type_id: typeId, site_id: entry.site_id, ...(where ? { location_type: where } : entry.modality === 'video' ? { location_type: 'telehealth' } : entry.modality === 'phone' ? { location_type: 'phone' } : {}), kind: 'appointment' }, override_reason: extra.override_reason ?? null, notify: true } }), done: 'Booked from the waitlist' });
    if (result) onDone();
  };
  const offer = async (staffId: string, slot: { start_at: string; end_at: string }) => {
    try {
      const r = await cal<{ results: Array<{ offered: boolean; reason?: string; channel?: string; send_after?: string | null }> }>('/api/calendar/waitlist/offer', { json: { entry_ids: [entry.id], slot: { ...slot, staff_id: staffId, appointment_type_id: typeId, site_id: entry.site_id }, channel } });
      const first = r.results[0];
      if (first?.offered) { const by = first.channel === 'sms' ? 'text' : 'email'; const later = first.send_after && Date.parse(first.send_after) > Date.now(); if (later) void message.info(`The offer goes out by ${by} on ${formatDateTime(first.send_after)}`, 8); else void message.success(`Offer sent by ${by}`); refresh(); onDone(); }
      else {
        modal.info({ title: 'Offer not sent', content: notSentText(first?.reason) });
      }
    } catch (e) { void message.error(errorText(e)); }
  };
  return (
    <Drawer open onClose={onClose} title={`Open times for ${entry._labels?.member_id ?? 'this member'}`} size={900} destroyOnHidden extra={<Select placeholder="Offer channel" allowClear value={channel} onChange={setChannel} options={[{ value: 'sms', label: 'Text' }, { value: 'email', label: 'Email' }]} aria-label="Send offers by" className="calf-channel" />}>
      <MemberContact memberId={entry.member_id} />
      <Space wrap className="ss-gap-bottom">
        {!entry.appointment_type_id && <Select className="calf-staff-select" placeholder="Appointment type" aria-label="Appointment type" value={typeId ?? undefined} onChange={(v) => { setTypeId(v); setPicked(null); }} showSearch={{ optionFilterProp: 'label' }} options={(boot?.appointment_types ?? []).map((t) => ({ value: t.id, label: t.name }))} />}
        <Select allowClear className="calf-staff-select" placeholder="Location" aria-label="Location" value={where ?? undefined} onChange={(v) => setWhere(v ?? null)} options={(picklist('event_location_type')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }))} />
      </Space>
      {slots.data?.language && <Alert className="ss-gap-bottom" type={slots.data.language_matched ? 'info' : 'warning'} showIcon title={slots.data.language_matched ? `Showing staff who speak ${option('language', slots.data.language)?.label ?? slots.data.language}.` : `No staff have ${option('language', slots.data.language)?.label ?? slots.data.language} listed on their profile, so everyone is shown. Arrange an interpreter.`} />}
      {slots.error ? <Alert type="error" showIcon title={errorText(slots.error)} /> : slots.isPending ? <Skeleton active /> : !withTimes.length ? (slots.data?.no_hours ? <Empty description="No staff have working hours set"><Link to="/calendar/availability"><Button type="primary">Set working hours</Button></Link></Empty> : <Empty description="No open times in the next 45 days" />) : (
        <>
          <Space className="ss-gap-bottom" wrap><StaffAvatar person={staffById.get(staffId!)} size={24} /><Select aria-label="Staff" className="calf-staff" showSearch={{ optionFilterProp: 'label' }} value={staffId} onChange={(v) => { setStaff(v); setPicked(null); }} options={withTimes.map((x) => ({ value: x.staff_id, label: x.staff_name }))} /></Space>
          <SlotPicker key={staffId} queryKey={['cal', 'waitlist', 'open-times', entry.id, staffId]} load={load} tz={tz} format={format} windowDays={120} picked={picked} onPick={setPicked}
            action={<><Button icon={<SendOutlined />} disabled={!picked} onClick={() => void offer(staffId!, { start_at: picked!.start, end_at: picked!.end })}>Offer</Button><Button type="primary" disabled={!picked} onClick={() => void book(staffId!, { start_at: picked!.start, end_at: picked!.end })}>Book</Button></>} />
        </>
      )}
    </Drawer>
  );
}

/** The member's phone and contact choices, so staff can call when an offer cannot be sent. */
function MemberContact({ memberId }: { memberId: string }) {
  const { data } = useRecord('member', memberId);
  const m = data as Record<string, unknown> | undefined;
  if (!m) return null;
  return (
    <Alert type="info" className="ss-gap-bottom" showIcon title={<span>{String(m._name ?? 'Member')}{' · '}<Dial of={m} /></span>}
      description={`Texts: ${m.ok_text ? 'Agreed' : 'Not agreed'} · Email: ${m.ok_email ? 'Agreed' : 'Not agreed'}${m.safety_hold ? ' · Safety hold (no messages)' : ''}`} />
  );
}
