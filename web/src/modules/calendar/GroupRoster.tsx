// A group session's roster: who is enrolled or waiting, roll call for this session, adding and
// removing members, and starting each attendee's note. Attendance is recorded only by a person.
import { DeleteOutlined, FileTextOutlined, UserAddOutlined } from '@ant-design/icons';
import { App, Button, Drawer, Empty, Input, List, Segmented, Select, Space, Tag, Typography } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { useMeta } from '../../lib/meta';
import { isRepeating, useCalActions } from './actions';
import { calendarApi, fetchEvent, useCalContext } from './api';
import { RecordSelect } from './shared';
import { whenText } from './time';
import type { CalEvent, RosterEntry } from './types';
import { ClassSession } from './ClassSession';

export function GroupRosterDrawer({ event, onClose }: { event: CalEvent; onClose: () => void }) {
  const { tz, format } = useCalContext();
  const { picklist, can } = useMeta();
  const actions = useCalActions();
  const { message } = App.useApp();
  const [roster, setRoster] = useState<RosterEntry[]>(event.roster ?? []);
  const [adding, setAdding] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const attendance = (picklist('group_attendance')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }));
  const names = event._labels?.members ?? {};
  const enrolled = roster.filter((r) => r.status === 'enrolled');
  const waiting = roster.filter((r) => r.status === 'waitlisted');
  const scope = isRepeating(event) ? 'this' : undefined;
  // A class is a group session with a plan. Any group can be made one; once it is, its plan shows first.
  const [asClass, setAsClass] = useState(Boolean(event.is_class));
  const [tab, setTab] = useState<'class' | 'roll'>(event.is_class ? 'class' : 'roll');
  const reloadRoster = async () => { try { const fresh = await fetchEvent(event.instance_id); if (fresh?.event?.roster) setRoster(fresh.event.roster); } catch { /* the list refreshes on the next open */ } };

  const send = async (body: Record<string, unknown>, done: string) => {
    const result = await actions.run({ request: () => calendarApi.roster(event.instance_id, { ...body, scope }), done });
    if (result?.event?.roster) setRoster(result.event.roster);
    if (result?.waitlisted?.length) void message.info(`${result.waitlisted.length} added to the waiting list: the group is full.`);
    if (result?.promoted?.length) void message.info(`${result.promoted.length} moved from the waiting list into the group.`);
  };
  const row = (r: RosterEntry) => (
    <List.Item
      key={r.member_id}
      actions={event.can_edit ? [
        <Select key="a" size="small" className="cal-roster-att" placeholder="Attendance" aria-label={`Attendance for ${names[r.member_id] ?? 'member'}`} value={r.attendance ?? undefined} options={attendance} disabled={r.status !== 'enrolled'}
          onChange={(v) => void send({ attendance: [{ member_id: r.member_id, attendance: v, note: notes[r.member_id] || undefined }] }, 'Attendance saved')} />,
        r.status === 'enrolled' && can('note.create') && ['completed', 'in_session', 'checked_in'].includes(event.status) ? (
          r.note_id ? <Link key="n" to={`/notes/${r.note_id}`}><FileTextOutlined /> Note</Link> : <Button key="n" size="small" icon={<FileTextOutlined />} onClick={() => void actions.startNote(event, r.member_id)}>Note</Button>
        ) : null,
        <Button key="r" size="small" type="text" danger icon={<DeleteOutlined />} aria-label={`Remove ${names[r.member_id] ?? 'member'}`} onClick={() => void send({ remove: [r.member_id] }, 'Removed from the group')} />,
      ].filter(Boolean) : undefined}
    >
      <List.Item.Meta
        title={<Link to={`/o/member/${r.member_id}`}>{names[r.member_id] ?? 'Member'}</Link>}
        description={event.can_edit && r.status === 'enrolled' ? <Input size="small" placeholder="Attendance note (optional)" value={notes[r.member_id] ?? r.attendance_note ?? ''} onChange={(e) => setNotes({ ...notes, [r.member_id]: e.target.value })} maxLength={300} aria-label="Attendance note" /> : r.attendance_note}
      />
    </List.Item>
  );
  return (
    <Drawer open onClose={onClose} title={event.title} size={asClass ? 720 : 520} destroyOnHidden extra={<Tag>{enrolled.length}{event.capacity ? ` of ${event.capacity}` : ''} enrolled</Tag>}>
      {asClass ? (
        <Segmented block className="ss-gap-bottom" value={tab} onChange={(k) => setTab(k as 'class' | 'roll')} options={[{ value: 'class', label: 'Class plan and invitations' }, { value: 'roll', label: 'Roll call' }]} />
      ) : event.can_edit ? (
        <Button className="ss-gap-bottom" onClick={() => { setAsClass(true); setTab('class'); }}>Make this a class with a plan</Button>
      ) : null}
      {asClass && tab === 'class' ? <ClassSession event={event} onRosterChanged={() => void reloadRoster()} /> : (<>
      <Typography.Paragraph type="secondary">{whenText(event, tz, format)}{isRepeating(event) ? '. Roll call applies to this session only.' : ''}</Typography.Paragraph>
      {event.can_edit && (
        <Space.Compact className="ss-full ss-gap-bottom">
          <RecordSelect object="member" value={adding} onChange={(v: never) => setAdding(v)} placeholder="Add a member to the group" />
          <Button type="primary" icon={<UserAddOutlined />} disabled={!adding} onClick={() => { if (adding) { void send({ add: [adding] }, 'Added to the group'); setAdding(null); } }}>Add</Button>
        </Space.Compact>
      )}
      {event.can_edit && enrolled.length > 0 && attendance.length > 0 && (
        <Space className="ss-gap-bottom" wrap>
          <Typography.Text type="secondary">Mark everyone:</Typography.Text>
          {attendance.slice(0, 3).map((a) => <Button key={a.value} size="small" onClick={() => void send({ attendance: enrolled.map((r) => ({ member_id: r.member_id, attendance: a.value })) }, 'Attendance saved')}>{a.label}</Button>)}
        </Space>
      )}
      {enrolled.length ? <List dataSource={enrolled} renderItem={row} /> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No one is enrolled yet." />}
      {waiting.length > 0 && (
        <>
          <Typography.Title level={5} className="ss-gap-top">Waiting list</Typography.Title>
          <Typography.Paragraph type="secondary" className="cal-note">When a place opens, the person who has waited longest moves in.</Typography.Paragraph>
          <List dataSource={waiting} renderItem={row} />
        </>
      )}
      </>)}
    </Drawer>
  );
}
