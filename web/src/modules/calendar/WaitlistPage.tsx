// The waitlist: members who want an earlier or currently unavailable time. Each entry can be matched
// to open times (next available that fits their preferences), booked directly, or offered a time by
// text or email; the first to accept gets it.
import { CalendarOutlined, PlusOutlined, SendOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Drawer, Empty, Input, Select, Skeleton, Space, Table, Tag, Typography } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { useMeta } from '../../lib/meta';
import { listRecords, useRecord } from '../../lib/records';
import { formatPhone } from '../../lib/format';
import { phoneCells } from '../../lib/phoneTable';
import { RecordForm } from '../../platform/RecordForm';
import { useCalActions } from './actions';
import { cal, errorText, useCalContext, useRefreshCalendar } from './api';
import { CalHost } from './host';
import { CalPage, StaffAvatar } from './shared';
import { clock, dayOf, shortDate, timeRange } from './time';

interface Entry { id: string; member_id: string; appointment_type_id: string | null; _labels?: Record<string, string | null>; preferred_staff?: string[] | null; preferred_days?: string[] | null; time_from?: string | null; time_to?: string | null; earliest_date?: string | null; latest_date?: string | null; modality?: string | null; site_id?: string | null; urgency?: string | null; status: string; created_at: string; last_contact_at?: string | null; notes?: string | null }

export function WaitlistPage() {
  return <CalHost><Waitlist /></CalHost>;
}

function Waitlist() {
  const { boot, format } = useCalContext();
  const { option, picklist, can } = useMeta();
  const [status, setStatus] = useState<string[]>(['waiting', 'offered']);
  const [q, setQ] = useState('');
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Entry | null>(null);
  const [matching, setMatching] = useState<Entry | null>(null);
  const list = useQuery({
    queryKey: ['records', 'waitlist_entry', 'page', status, q],
    queryFn: () => listRecords('waitlist_entry', { q: q || undefined, filters: status.length ? [{ field: 'status', op: 'in', value: status }] : [], sort: [{ field: 'urgency', dir: 'desc' }, { field: 'created_at', dir: 'asc' }], pageSize: 200 }),
  });
  const rows = (list.data?.records ?? []) as unknown as Entry[];
  const hhmm = (t: string) => clock(Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5)), format);
  const [loadedAt] = useState(() => Date.now());
  const days = (iso: string) => Math.max(0, Math.floor((loadedAt - new Date(iso).getTime()) / 86_400_000));
  const statusOptions = (picklist('waitlist_status')?.options ?? []).map((o) => ({ value: o.value, label: o.label }));
  return (
    <CalPage
      title="Waitlist" subtitle={`${rows.length} ${rows.length === 1 ? 'member' : 'members'} shown`} wide
      extra={can('waitlist_entry.create') ? <Button type="primary" icon={<PlusOutlined />} onClick={() => setAdding(true)}>Add to waitlist</Button> : null}
    >
      <Space wrap className="calf-toolbar">
        <Input.Search allowClear placeholder="Find a member" onSearch={setQ} className="calf-search" aria-label="Find a member" />
        <Select mode="multiple" allowClear placeholder="Any status" value={status} onChange={setStatus} options={statusOptions} className="calf-status-select" aria-label="Status" maxTagCount="responsive" />
      </Space>
      {list.error ? <Alert type="error" showIcon title={errorText(list.error)} /> : list.isPending ? <Skeleton active /> : rows.length === 0 ? <Empty description="No one is waiting." /> : (
        <div className="ss-list ss-list-embedded"><Table
          rowKey="id" dataSource={rows} pagination={{ pageSize: 50, hideOnSinglePage: true }} scroll={{ x: 980 }}
          columns={phoneCells<Entry>([
            { title: 'Member', key: 'm', render: (_, r: Entry) => <Link to={`/o/member/${r.member_id}`}>{r._labels?.member_id ?? 'Member'}</Link> },
            { title: 'Wants', key: 't', render: (_, r: Entry) => r._labels?.appointment_type_id ?? (r.appointment_type_id ? boot?.appointment_types.find((t) => t.id === r.appointment_type_id)?.name : 'Any appointment') },
            { title: 'Preferences', key: 'p', render: (_, r: Entry) => <Typography.Text type="secondary">{[r.preferred_days?.length ? r.preferred_days.map((d) => d.slice(0, 1).toUpperCase() + d.slice(1, 3)).join(', ') : null, r.time_from || r.time_to ? `${r.time_from ? hhmm(r.time_from) : 'any time'} – ${r.time_to ? hhmm(r.time_to) : 'any time'}` : null, r.modality ? option('appointment_modality', r.modality)?.label : null, r.preferred_staff?.length ? r.preferred_staff.map((s) => boot?.staff.find((x) => x.id === s)?.name).filter(Boolean).join(', ') : null].filter(Boolean).join(' · ') || 'Any time'}</Typography.Text> },
            { title: 'Urgency', key: 'u', render: (_, r: Entry) => { const o = option('priority', r.urgency); return r.urgency ? <Tag color={o?.color && o.color !== 'default' ? o.color : undefined}>{o?.label ?? r.urgency}</Tag> : null; } },
            { title: 'Waiting', key: 'w', render: (_, r: Entry) => `${days(r.created_at)} days`, sorter: (a: Entry, b: Entry) => a.created_at.localeCompare(b.created_at) },
            { title: 'Status', key: 's', render: (_, r: Entry) => <Tag>{option('waitlist_status', r.status)?.label ?? r.status}</Tag> },
            { title: '', key: 'a', width: 220, render: (_, r: Entry) => (
              <Space>
                {['waiting', 'offered'].includes(r.status) && <Button type="primary" size="small" icon={<CalendarOutlined />} onClick={() => setMatching(r)}>Find a time</Button>}
                {can('waitlist_entry.edit') && <Button size="small" onClick={() => setEditing(r)}>Edit</Button>}
              </Space>
            ) },
          ])}
        /></div>
      )}
      <RecordForm object="waitlist_entry" open={adding || Boolean(editing)} record={editing as never} onClose={() => { setAdding(false); setEditing(null); }} onSaved={() => { setAdding(false); setEditing(null); void list.refetch(); }} title={editing ? 'Edit waitlist entry' : 'Add to waitlist'} />
      {matching && <MatchDrawer entry={matching} onClose={() => setMatching(null)} onDone={() => { setMatching(null); void list.refetch(); }} />}
    </CalPage>
  );
}

/** Open times that fit one waiting member, with Book and Offer. */
function MatchDrawer({ entry, onClose, onDone }: { entry: Entry; onClose: () => void; onDone: () => void }) {
  const { tz, format, staffById } = useCalContext();
  const { option } = useMeta();
  const actions = useCalActions();
  const refresh = useRefreshCalendar();
  const { message, modal } = App.useApp();
  const [channel, setChannel] = useState<'sms' | 'email' | undefined>();
  const params = new URLSearchParams();
  if (entry.appointment_type_id) params.set('appointment_type_id', entry.appointment_type_id);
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
  params.set('days', '45'); params.set('per_staff', '6');
  const slots = useQuery({ queryKey: ['cal', 'waitlist', 'next-available', entry.id, language], enabled: !entry.member_id || !member.isPending, queryFn: () => cal<{ language?: string | null; language_matched?: boolean; duration_minutes: number; staff: Array<{ staff_id: string; staff_name: string; slots: Array<{ start_at: string; end_at: string }> }> }>(`/api/calendar/next-available?${params}`) });
  const book = async (staffId: string, slot: { start_at: string; end_at: string }) => {
    const result = await actions.run({ request: (extra) => cal(`/api/calendar/waitlist/${entry.id}/book`, { json: { event: { start_at: slot.start_at, end_at: slot.end_at, staff_id: staffId, appointment_type_id: entry.appointment_type_id, site_id: entry.site_id, kind: 'appointment' }, override_reason: extra.override_reason ?? null, notify: true } }), done: 'Booked from the waitlist' });
    if (result) onDone();
  };
  const offer = async (staffId: string, slot: { start_at: string; end_at: string }) => {
    try {
      const r = await cal<{ results: Array<{ offered: boolean; reason?: string; channel?: string }> }>('/api/calendar/waitlist/offer', { json: { entry_ids: [entry.id], slot: { ...slot, staff_id: staffId, appointment_type_id: entry.appointment_type_id, site_id: entry.site_id }, channel } });
      const first = r.results[0];
      if (first?.offered) { void message.success(`Offer sent by ${first.channel === 'sms' ? 'text' : 'email'}. The member gets a link to accept.`); refresh(); onDone(); }
      else {
        const why: Record<string, string> = {
          no_permission: `${entry._labels?.member_id ?? 'This member'} has not agreed to ${channel === 'email' ? 'email' : channel === 'sms' ? 'text messages' : 'texts or email'}. Call them, or book the time for them with "Book".`,
          no_contact_details: 'There is no phone number or email on the member record. Add one, or call and book the time with "Book".',
          safety_hold: 'This member is on a safety hold, so no messages are sent. Book the time with "Book" after speaking with them.',
          quiet_hours: 'It is the member\'s quiet hours and the time would pass before they end. Call them, or book with "Book".',
          member_not_found: 'The member record was not found.',
        };
        modal.info({ title: 'The offer was not sent', content: why[first?.reason ?? ''] ?? 'The offer could not be sent. Call the member, or book the time for them with "Book".' });
      }
    } catch (e) { void message.error(errorText(e)); }
  };
  return (
    <Drawer open onClose={onClose} title={`Open times for ${entry._labels?.member_id ?? 'this member'}`} size={560} destroyOnHidden extra={<Select placeholder="Offer by" allowClear value={channel} onChange={setChannel} options={[{ value: 'sms', label: 'Text' }, { value: 'email', label: 'Email' }]} aria-label="Send offers by" className="calf-channel" />}>
      <MemberContact memberId={entry.member_id} />
      <Typography.Paragraph type="secondary">Times inside each person's working hours that fit the member's preferences. Book it now, or send an offer the member can accept from their phone.</Typography.Paragraph>
      {slots.data?.language && <Alert className="ss-gap-bottom" type={slots.data.language_matched ? 'info' : 'warning'} showIcon title={slots.data.language_matched ? `Showing staff who speak ${option('language', slots.data.language)?.label ?? slots.data.language}.` : `No staff list ${option('language', slots.data.language)?.label ?? slots.data.language} in their profile, so everyone is shown. Arrange an interpreter.`} />}
      {slots.error ? <Alert type="error" showIcon title={errorText(slots.error)} /> : slots.isPending ? <Skeleton active /> : slots.data!.staff.every((s) => !s.slots.length) ? <Empty description="No open time fits in the next 45 days. Loosen the preferences or check working hours." /> : (
        slots.data!.staff.filter((s) => s.slots.length).map((s) => (
          <div key={s.staff_id} className="calf-match">
            <Space className="calf-match-head"><StaffAvatar person={staffById.get(s.staff_id)} size={24} /><strong>{s.staff_name}</strong></Space>
            <div className="calf-match-slots">
              {s.slots.map((slot) => (
                <div key={slot.start_at} className="calf-match-slot">
                  <span>{shortDate(dayOf(slot.start_at, tz))}, {timeRange(slot.start_at, slot.end_at, tz, format)}</span>
                  <Space size={4}>
                    <Button size="small" type="primary" onClick={() => void book(s.staff_id, slot)}>Book</Button>
                    <Button size="small" icon={<SendOutlined />} onClick={() => void offer(s.staff_id, slot)}>Offer</Button>
                  </Space>
                </div>
              ))}
            </div>
          </div>
        ))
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
    <Alert type="info" className="ss-gap-bottom" showIcon title={<span>{String(m._name ?? 'Member')}{m.phone ? <> · <a href={`tel:${String(m.phone)}`}>{formatPhone(m.phone)}</a></> : ' · no phone on file'}</span>}
      description={`Texts: ${m.ok_text ? 'yes' : 'not agreed'} · Email: ${m.ok_email ? 'yes' : 'not agreed'}${m.safety_hold ? ' · on a safety hold (no messages)' : ''}`} />
  );
}
