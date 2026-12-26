// A group visit, member by member: who in the room is who, how staff know, where they are, consent, and afterwards the attendance. The roster and the attendance are
// the calendar's (roll call); the note is the group session. Precedents: SimplePractice group telehealth, the attendee list of Zoom. Requirements: TELE-036, 052, 055, 056.
import { App, Button, Checkbox, Form, Input, Select } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { useMeta } from '../../lib/meta';
import { calendarApi } from '../calendar/api';
import { RecordSelect } from '../calendar/shared';
import { act } from '../cards/data';
import { SendConsentButton } from '../consents/SendConsentButton';
import { MoreActions, Status } from '../../ui/Page';
import { Icon } from '../../ui/Icon';
import { Ask, needed, neededText } from './Ask';
import type { GroupMember, VisitView } from './api';
import { CallNumber } from './CallNumber';
import { STATES } from './states';
import type { Tools } from './tools';

const ABSENT = ['absent', 'excused', 'no_show'];
/** Members in the visit whom staff have not confirmed yet, and members who came without consent. */
export const openInGroup = (v: VisitView): number => (v.group ? v.group.unknown.length + v.group.members.filter((m) => m.came && (!m.identity || m.consent === 'missing')).length : 0);
/** Somebody in the visit who is not matched yet may be this member: the line then does not say that they are missing. */
const where = (v: VisitView, m: GroupMember) => (m.inside ? `In the visit${m.as && m.as !== m.name ? ` as “${m.as}”` : ''}` : m.came ? (v.status === 'ended' ? 'Was in the visit' : 'Left the visit') : v.group!.unknown.length ? 'Not confirmed' : v.status === 'ended' ? 'Was not in the visit' : 'Not in the visit');

export function GroupMembers({ v, set, refresh, readOnly, onSpoken }: Tools & { readOnly?: boolean; onSpoken: (member: { id: string; name: string }) => void }) {
  const { can } = useMeta(); const [ask, setAsk] = useState<GroupMember | null>(null); const [adding, setAdding] = useState(false); const g = v.group!; /** Who somebody was can still be matched after the visit, until attendance is taken. */ const may = v.can.host && (v.status === 'open' || (v.status === 'ended' && !g.rollCallAt)); const spoken = v.can.host && can('consent.create') && can('signature_request.create');
  return (
    <div className="vv-stack">
      {g.unknown.length > 0 && <p className="vv-late">{g.unknown.map((u) => u.name).join(', ')}: not matched with a member. Select <b>Confirm</b> next to the member.</p>}
      <ul className="vv-group">
        {g.members.map((m) => (
          <li key={m.id}>
            <div className="vv-group-who"><Link to={`/o/member/${m.id}`}><b>{m.name}</b></Link>{m.safetyHold && <Status tone="warn">Safety hold</Status>}
              <small>{v.status === 'not_started' ? '' : where(v, m)}</small>
              {v.checks.consent.type && m.consent !== 'on_file' && <small className="vv-late">{m.consent === 'waiting' ? 'Consent pending signature' : 'No consent on file'}</small>}
              {m.identity && <small><Icon name="ok" /> {m.identity.identifiers.join(', ')}</small>}{m.came && v.place !== 'in_person' && <small className={m.location ? undefined : 'vv-late'}>{m.location ? `At ${m.location.description}, ${m.location.state}` : 'Location not confirmed'}</small>}
              {m.location && m.location.state !== 'CA' && <small className="vv-late">Outside California. Check your agency’s licensing rule.</small>}
              {!m.inside && !readOnly && <small><CallNumber call={m.call} /></small>}</div>
            <div className="vv-row">{may && <Button size="small" onClick={() => setAsk(m)}>{m.identity ? 'Change' : 'Confirm'}</Button>}
              {v.checks.consent.type && m.consent === 'missing' && v.can.host && <SendConsentButton memberId={m.id} preset={v.checks.consent.type} size="small" label="Send consent" />}
              {spoken && v.checks.consent.type && m.consent !== 'on_file' && <MoreActions items={[{ key: 'spoken', label: 'Record verbal consent', icon: <Icon name="mic" />, onClick: () => onSpoken({ id: m.id, name: m.name }) }]} />}</div>
          </li>
        ))}
      </ul>
      {!g.members.length && <p className="vv-quiet">No one enrolled</p>}
      {v.can.host && can('calendar_event.edit') && !g.rollCallAt && !readOnly && <div><Button size="small" icon={<Icon name="plus" />} onClick={() => setAdding(true)}>Add member</Button></div>}
      {adding && <AddMember v={v} refresh={refresh} onClose={() => setAdding(false)} />}
      {g.hidden > 0 && <p className="vv-quiet">{g.hidden} more {g.hidden === 1 ? 'member' : 'members'} your role can’t open</p>}
      {ask && <ConfirmMember v={v} set={set} m={ask} onClose={() => setAsk(null)} />}
    </div>
  );
}

/** Somebody who joins the group today. The roster is the calendar's, which also says when the group is full. */
function AddMember({ v, refresh, onClose }: Pick<Tools, 'v' | 'refresh'> & { onClose: () => void }) {
  const { message } = App.useApp();
  return (
    <Ask title="Add member" ok="Add member" onClose={onClose} onOk={async (x: { member?: string }) => { const r = await calendarApi.roster(v.group!.eventRef, { add: [x.member], ...(v.appointment.occurrence ? { scope: 'this' } : {}) }); if (r.waitlisted?.length) void message.info('The group is full. The member is on the waiting list.', 8); refresh(); }}>
      <Form.Item name="member" label="Member" rules={needed('Member')}><RecordSelect canAdd purpose="booking" object="member" placeholder="Search members" /></Form.Item>
    </Ask>
  );
}

function ConfirmMember({ v, set, m, onClose }: Pick<Tools, 'v' | 'set'> & { m: GroupMember; onClose: () => void }) {
  const [form] = Form.useForm(); const g = v.group!; const need = Math.max(1, v.checks.identity.required); const own = m.as ? v.seats.find((s) => s.role === 'member' && s.name === m.as) : undefined;
  // The people nobody is matched with yet; the only one is filled in.
  const people = [...(own ? [{ value: own.id, label: own.name }] : []), ...g.unknown.map((u) => ({ value: u.id, label: u.name }))]; const away = v.place !== 'in_person';
  return (
    <Ask form={form} title={`Confirm ${m.name}`} ok="Confirm member" onClose={onClose} start={{ seat: own?.id ?? (people.length === 1 ? people[0]!.value : undefined), identifiers: m.identity?.identifiers ?? [], place: m.location?.description, state: m.location?.state ?? 'CA', home: m.location?.atHome }}
      onOk={async (x: { seat?: string; identifiers?: string[]; place?: string; state?: string; home?: boolean }) => { set(await act<VisitView>('confirm_group_member', { visit_id: v.id, member_id: m.id, seat_id: x.seat ?? null, identifiers: x.identifiers ?? [], place: x.place?.trim() || null, state: x.place?.trim() ? x.state : null, at_home: x.home === true })); }}>
      {v.place === 'video' && (people.length ? <Form.Item name="seat" label="Name in the visit" rules={needed('Name in the visit')}><Select options={people} placeholder="Select a person" /></Form.Item> : <p>No one in the visit is waiting to be matched.</p>)}
      <Form.Item name="identifiers" label={need > 1 ? `Identity confirmed by (at least ${need})` : 'Identity confirmed by'} rules={[{ validator: (_, x?: string[]) => ((x?.length ?? 0) >= need ? Promise.resolve() : Promise.reject(new Error(need > 1 ? `${need} identifiers are required.` : 'Select how identity was confirmed.'))) }]}><Checkbox.Group className="vv-column" options={v.checks.identity.options} /></Form.Item>
      {away && <><div className="vv-place"><Form.Item name="place" label="Current location" rules={[({ getFieldValue }) => ({ validator: (_, x?: string) => (x?.trim() || !getFieldValue('home') ? Promise.resolve() : Promise.reject(new Error('Address is required.'))) })]} dependencies={['home']} extra={m.homeOnFile ? `On file: ${home(m.homeOnFile)}` : m.lastKnownPlace ? `On file: ${m.lastKnownPlace}` : undefined}><Input maxLength={300} placeholder="Address or place" /></Form.Item><Form.Item name="state" label="State"><Select aria-label="State" showSearch={{ optionFilterProp: 'label' }} options={STATES.map((s) => ({ value: s, label: s }))} /></Form.Item></div>
        <Form.Item name="home" valuePropName="checked"><Checkbox onChange={(e) => { if (e.target.checked && m.homeOnFile && !String(form.getFieldValue('place') ?? '').trim()) form.setFieldsValue({ place: m.homeOnFile.place, state: m.homeOnFile.state ?? 'CA' }); }}>At home</Checkbox></Form.Item><p className="vv-quiet">Ask for the address in the waiting room or a private chat, not in front of the group.</p></>}
    </Ask>
  );
}

/** Everybody's attendance after the session, filled in from who was there. It is the calendar's roll call. */
export function GroupAttendance({ v, refresh, onClose }: Pick<Tools, 'v' | 'refresh'> & { onClose: () => void }) {
  const { picklist } = useMeta(); const g = v.group!; const options = (picklist('group_attendance')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label })); const [form] = Form.useForm(); const marks = Form.useWatch<Record<string, string> | undefined>('marks', form);
  const evidence = (m: GroupMember) => (!m.identity ? null : v.place === 'in_person' ? 'staff_verified' : 'remote_identity');
  return (
    <Ask form={form} title="Take attendance" ok="Save attendance" wide onClose={onClose} /* Nobody is called absent while somebody in the visit is not matched: staff choose then. */ start={{ topic: g.topic || v.appointment.title, marks: Object.fromEntries(g.members.map((m) => [m.id, m.attendance ?? (m.came ? 'attended' : g.unknown.length ? undefined : 'absent')])) }}
      onOk={async (x: { topic?: string; marks?: Record<string, string> }) => { await act('confirm_group_roll_call', { event_id: g.eventRef, topic: x.topic?.trim(), ...(v.startedAt ? { started_at: v.startedAt } : {}), marks: g.members.map((m) => { const attendance = x.marks?.[m.id] ?? 'absent'; const known = evidence(m); return { member_id: m.id, attendance, ...(ABSENT.includes(attendance) || !known ? {} : { evidence: known }) }; }) }); refresh(); }}>
      <Form.Item name="topic" label="Session topic" rules={neededText('Session topic')}><Input maxLength={200} /></Form.Item>
      <div className="vv-roll l-grid l-g12 ss-gap-bottom">{g.members.map((m) => <div key={m.id}><div><b>{m.name}</b><small>{m.came ? `${m.minutes ? `In the visit for ${m.minutes} min` : 'In the visit'}${m.identity ? ', identity confirmed' : ''}` : g.unknown.length ? 'Not confirmed' : 'Was not in the visit'}</small></div><Form.Item name={['marks', m.id]} rules={needed('Attendance')}><Select placeholder="Select" aria-label={`Attendance for ${m.name}`} options={options} /></Form.Item></div>)}</div>
      {g.members.some((m) => !m.identity && marks?.[m.id] && !ABSENT.includes(marks[m.id]!)) && <p className="vv-quiet">Members without an identity check or signature can still be marked attended.</p>}
      {g.unknown.length > 0 && <p className="vv-late">{g.unknown.map((u) => u.name).join(', ')} took part but {g.unknown.length === 1 ? 'is' : 'are'} not matched with a member.</p>}
    </Ask>
  );
}

const home = (h: { place: string; state: string | null }) => [h.place, h.state].filter(Boolean).join(', ');
/** For an emergency: where each member in the visit is, and the number to call. */
export function GroupSafety({ v }: Pick<Tools, 'v'>) {
  const there = v.group!.members.filter((m) => m.inside || m.came);
  return <div className="vv-stack"><div className="vv-emergency"><b>Emergency: call <a href="tel:911">911</a></b><span>Give the location of the member who needs help.</span><span>Mental health crisis: call or text <a href="tel:988">988</a></span></div>
    {there.length ? <ul className="vv-group">{there.map((m) => <li key={m.id}><div className="vv-group-who"><b>{m.name}</b>{m.safetyHold && <Status tone="warn">Safety hold</Status>}<small className={m.location ? undefined : 'vv-late'}>{m.location ? `${m.location.description}, ${m.location.state}` : 'Location not confirmed'}</small>{!m.location && m.homeOnFile && <small>Home address on file, not confirmed: {home(m.homeOnFile)}</small>}<small><CallNumber call={m.call} /></small></div></li>)}</ul> : <p className="vv-quiet">No confirmed members in the visit</p>}</div>;
}
