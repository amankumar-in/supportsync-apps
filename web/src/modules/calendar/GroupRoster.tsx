// A group session's roster: who is enrolled or waiting, roll call for this session, adding and
// removing members, and starting each attendee's note. Attendance is recorded only by a person.
import { DeleteOutlined, UserAddOutlined } from '@ant-design/icons';
import { App, Button, Drawer, List, Segmented, Space, Tag, Typography } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { isRepeating, useCalActions } from './actions';
import { calendarApi, fetchEvent, useCalContext } from './api';
import { RecordSelect } from './shared';
import { whenText } from './time';
import type { CalEvent, RosterEntry } from './types';
import { RollCall } from './RollCall';
import { ClassSession } from './ClassSession';

export function GroupRosterDrawer({ event, onClose }: { event: CalEvent; onClose: () => void }) {
  const { tz, format } = useCalContext();
  const actions = useCalActions();
  const { message } = App.useApp();
  const [roster, setRoster] = useState<RosterEntry[]>(event.roster ?? []);
  const [adding, setAdding] = useState<string | null>(null);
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
    if (result?.waitlisted?.length) void message.info(`${result.waitlisted.length} added to the waiting list (group full)`);
    if (result?.promoted?.length) void message.info(`${result.promoted.length} moved from the waiting list to the group`);
  };
  const row = (r: RosterEntry) => (
    <List.Item
      key={r.member_id}
      actions={event.can_edit ? [<Button key="r" size="small" type="text" danger icon={<DeleteOutlined />} aria-label={`Remove ${names[r.member_id] ?? 'member'}`} onClick={() => void send({ remove: [r.member_id] }, 'Removed from the group')} />] : undefined}
    >
      <List.Item.Meta
        title={<Link to={`/o/member/${r.member_id}`}>{names[r.member_id] ?? 'Member'}</Link>}
      />
    </List.Item>
  );
  return (
    <Drawer open onClose={onClose} title={event.title} size={720} destroyOnHidden extra={<Tag>{enrolled.length}{event.capacity ? ` of ${event.capacity}` : ''} enrolled</Tag>}>
      {asClass ? (
        <Segmented block className="ss-gap-bottom" value={tab} onChange={(k) => setTab(k as 'class' | 'roll')} options={[{ value: 'class', label: 'Class plan and invitations' }, { value: 'roll', label: 'Take attendance' }]} />
      ) : event.can_edit ? (
        <Button className="ss-gap-bottom" onClick={() => { setAsClass(true); setTab('class'); }}>Convert to class</Button>
      ) : null}
      {asClass && tab === 'class' ? <ClassSession event={event} onRosterChanged={() => void reloadRoster()} /> : (<>
      <Typography.Paragraph type="secondary">{whenText(event, tz, format)}{isRepeating(event) ? ' · Roll call applies to this session only' : ''}</Typography.Paragraph>
      {event.can_edit && (
        <Space.Compact className="ss-full ss-gap-bottom">
          <RecordSelect canAdd purpose="booking" object="member" value={adding} onChange={(v: never) => setAdding(v)} placeholder="Add member" />
          <Button type="primary" icon={<UserAddOutlined />} disabled={!adding} onClick={() => { if (adding) { void send({ add: [adding] }, 'Added to the group'); setAdding(null); } }}>Add</Button>
        </Space.Compact>
      )}
      <RollCall key={event.instance_id} event={event} roster={roster} onSaved={(e) => setRoster(e.roster ?? [])} onRemove={(id) => void send({ remove: [id] }, 'Removed from the group')} />
      {waiting.length > 0 && (
        <>
          <Typography.Title level={5} className="ss-gap-top">Waiting list</Typography.Title>
          <List dataSource={waiting} renderItem={row} />
        </>
      )}
      </>)}
    </Drawer>
  );
}
