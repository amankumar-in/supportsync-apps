// On a member's (or episode's) record: the next appointment at a glance, and every appointment
// across staff and sites the person may see, with booking from the record.
import { inCase, ListCase, useListCase } from '../members/ListCase';
import { SessionList } from '../visits/HistoryPage';
import { CalendarOutlined, PlusOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Empty, Segmented, Skeleton, Space, Typography } from 'antd';
import { StatLine } from '../clinical/shared';
import { useState } from 'react';
import { Link } from 'react-router';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { cal, errorText, useCalContext } from './api';
import { useEventActions, useReschedule, RowActions } from './frontdesk/common';
import { CalHost, useCalHost } from './host';
import { StatusTag } from './shared';
import { dayOf, shortDate, timeRange, whenText } from './time';
import type { CalEvent } from './types';
import { DataTable } from '../../platform/DataTable';

interface Result { next: CalEvent | null; previous: CalEvent | null; upcoming: CalEvent[]; past: CalEvent[]; counts: { completed: number; no_show: number; cancelled: number; late_cancel: number } }
const useAppointments = (memberId: string | undefined) => useQuery({ queryKey: ['cal', 'member-appointments', memberId], queryFn: () => cal<Result>(`/api/calendar/members/${memberId}/appointments`), enabled: Boolean(memberId), staleTime: 30_000 });

export function NextAppointmentBanner({ member }: { member: RecordRow }) {
  return <CalHost><Banner member={member} /></CalHost>;
}

function Banner({ member }: { member: RecordRow }) {
  const { can } = useMeta();
  const host = useCalHost();
  const { tz, format } = useCalContext();
  const { data } = useAppointments(can('calendar_event.view') ? String(member.id) : undefined);
  if (!data?.next) return null;
  const next = data.next;
  return <Alert type="info" showIcon icon={<CalendarOutlined />} className="cal-next-banner" action={<Button size="small" onClick={() => host.showEvent(next)}>Open</Button>} title={<span>Next appointment: <strong>{whenText(data.next, tz, format)}</strong>{data.next._labels?.staff_id ? ` with ${data.next._labels.staff_id}` : ''}</span>} />;
}

export function MemberAppointmentsTab({ member, episode }: { member?: RecordRow; episode?: RecordRow }) {
  return <CalHost><Tab member={member} episode={episode} /></CalHost>;
}

function Tab({ member, episode }: { member?: RecordRow; episode?: RecordRow }) {
  const memberId = member ? String(member.id) : episode?.member_id ? String(episode.member_id) : undefined;
  const { tz, format, boot } = useCalContext();
  const host = useCalHost();
  const reschedule = useReschedule();
  const get = useEventActions({ onReschedule: reschedule.open });
  const [which, setWhich] = useState<'upcoming' | 'past'>('upcoming');
  const { data, isPending, error, refetch } = useAppointments(memberId); const chosen = useListCase(member ? memberId : undefined); const only = episode ? String(episode.id) : chosen;
  if (!memberId) return <Empty description="No member" />;
  if (isPending) return <Skeleton active />;
  if (error) return <Alert type="error" showIcon title={errorText(error)} action={<Button size="small" onClick={() => void refetch()}>Retry</Button>} />;
  const rows = (which === 'upcoming' ? data!.upcoming : data!.past).filter((e) => inCase(only, e));
  return (
    <div className="cal-member-tab">
      {member && memberId && <ListCase memberId={memberId} />}
      <Space wrap className="cal-member-tab-head">
        <StatLine items={[{ label: 'completed', value: data!.counts.completed }, { label: 'no-shows', value: data!.counts.no_show, tone: 'warn' as const }, { label: data!.counts.late_cancel ? `canceled (${data!.counts.late_cancel} late)` : 'canceled', value: data!.counts.cancelled }].filter((x) => x.value > 0)} />
        <span className="ss-toolbar-spacer" />
        <Segmented value={which} onChange={(w) => setWhich(w as 'upcoming' | 'past')} options={[{ value: 'upcoming', label: `Upcoming (${data!.upcoming.length})` }, { value: 'past', label: `Past (${data!.past.length})` }]} />
        {boot?.permissions.calendar_event.create && <Button type="primary" icon={<PlusOutlined />} onClick={() => host.newEntry({ kind: 'appointment', _tab: 'find', member_id: memberId, episode_id: only ?? undefined, _memberName: member?._name ?? (episode?._labels as Record<string, string> | undefined)?.member_id } as never)}>Book appointment</Button>}
      </Space>
      <DataTable opens={{ run: (e) => host.showEvent(e) }}
        size="small" rowKey="instance_id" dataSource={rows} pagination={{ pageSize: 20, hideOnSinglePage: true }} scroll={{ x: 720 }}
        locale={{ emptyText: which === 'upcoming' ? 'No upcoming appointments' : 'No past appointments' }}
        columns={[
          { title: 'Date and time', key: 'when', render: (_, e: CalEvent) => <button type="button" className="calf-linklike" onClick={() => host.showEvent(e)}>{shortDate(dayOf(e.start_at, tz), true)}, {timeRange(e.start_at, e.end_at, tz, format)}</button> },
          { title: 'Type', key: 'type', render: (_, e: CalEvent) => e._labels?.appointment_type_id ?? e.title },
          { title: 'Staff', key: 'staff', render: (_, e: CalEvent) => e._labels?.staff_id ?? '' },
          { title: 'Location', key: 'where', render: (_, e: CalEvent) => e._labels?.room_id ?? e._labels?.site_id ?? (e.location_type === 'telehealth' ? 'Video' : e.location_type === 'phone' ? 'Phone' : e.address ?? '') },
          { title: 'Status', key: 'status', render: (_, e: CalEvent) => <StatusTag status={e.status} own={e.agency_status} /> },
          { title: 'Note', key: 'note', render: (_, e: CalEvent) => (e.note_id ? <Link to={`/notes/${e.note_id}`}>Open note</Link> : e.status === 'completed' ? <Typography.Text type="warning">No note</Typography.Text> : null) },
          { title: '', key: 'act', width: 120, render: (_, e: CalEvent) => <RowActions event={e} get={get} label={e.title} /> },
        ]}
      />
      {!episode && (
        <section aria-label="Video sessions">
          <Typography.Title level={5}>Video sessions</Typography.Title>
          <SessionList memberId={memberId} compact />
        </section>
      )}
      {reschedule.dialog}
    </div>
  );
}

/** "Book appointment" from anywhere outside the calendar, for one member. */
export function BookAppointment({ memberId }: { memberId: string }) {
  return <CalHost><Book memberId={memberId} /></CalHost>;
}
function Book({ memberId }: { memberId: string }) {
  const host = useCalHost();
  return <Button icon={<CalendarOutlined />} onClick={() => host.newEntry({ kind: 'appointment', _tab: 'find', member_id: memberId })}>Book appointment</Button>;
}
