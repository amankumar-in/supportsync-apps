// Roll call for one group session: topic, the real start, and one line per member. Saved together, so attendance is never
// half recorded. Precedent: group notes and attendance in the leading behavioral health records.
import { CheckCircleOutlined, DeleteOutlined, FileTextOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Empty, Form, Input, List, Modal, Radio, Select, Skeleton, Space, Tag, Typography } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { useMeta } from '../../lib/meta';
import { act } from '../cards/data';
import { useCalActions } from './actions';
import { errorText, useCalContext } from './api';
import { TimeSelect } from './shared';
import { dayOf, instantAt, minuteOf, shortDate, today, whenText } from './time';
import type { ActionResult, CalEvent, RosterEntry } from './types';

const ABSENT = ['absent', 'excused'];
interface Mark { attendance?: string | null; evidence?: RosterEntry['evidence'] | null; note?: string }

export function RollCall({ event, roster, onSaved, onRemove }: { event: CalEvent; roster: RosterEntry[]; onSaved: (event: CalEvent) => void; onRemove: (memberId: string) => void }) {
  const { tz, format, boot } = useCalContext();
  const { picklist, option, can } = useMeta();
  const actions = useCalActions();
  const [topic, setTopic] = useState(String(event.class_topic ?? ''));
  const [start, setStart] = useState(() => minuteOf(event.started_at ?? event.start_at, tz));
  const [marks, setMarks] = useState<Record<string, Mark>>({});
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [makeup, setMakeup] = useState<string | null>(null);
  const names = event._labels?.members ?? {};
  const enrolled = roster.filter((r) => r.status === 'enrolled');
  const opts = (key: string) => (picklist(key)?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }));
  const asksEvidence = boot?.agency_settings.participation_evidence_required === true;
  // Attendance is taken from the session's own day, never before.
  const early = dayOf(event.start_at, tz) > today(tz);
  const may = event.can_edit && !early;
  const of = (r: RosterEntry): Mark => ({ attendance: r.attendance, evidence: r.evidence, note: r.attendance_note, ...marks[r.member_id] });
  const mark = (id: string, patch: Mark) => setMarks((m) => ({ ...m, [id]: { ...m[id], ...patch } }));
  const unmarked = enrolled.filter((r) => !of(r).attendance);
  const missing = enrolled.filter((r) => { const m = of(r); return m.attendance && !ABSENT.includes(m.attendance) && !m.evidence; });
  const save = async () => {
    setTried(true);
    if (!topic.trim() || unmarked.length) return;
    setBusy(true);
    const result = await actions.run({
      request: () => act<ActionResult>('confirm_group_roll_call', { event_id: event.instance_id, topic: topic.trim(), started_at: instantAt(dayOf(event.start_at, tz), start, tz).toISOString(),
        marks: enrolled.map((r) => { const m = of(r); return { member_id: r.member_id, attendance: m.attendance, evidence: ABSENT.includes(String(m.attendance)) ? null : m.evidence ?? null, ...(m.note !== undefined ? { note: m.note } : {}) }; }) }),
      done: 'Roll call saved',
    });
    setBusy(false);
    if (result?.event) { setMarks({}); setTried(false); onSaved(result.event); }
  };
  if (!enrolled.length) return <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No one enrolled" />;
  return (
    <>
      {may && (
        <Form layout="vertical" requiredMark={false} className="l-flex l-wrap l-g12">
          <Form.Item required label="Session topic" htmlFor="roll-topic" className="calf-grow" validateStatus={tried && !topic.trim() ? 'error' : undefined} help={tried && !topic.trim() ? 'Session topic is required.' : undefined}><Input id="roll-topic" value={topic} maxLength={200} onChange={(e) => setTopic(e.target.value)} /></Form.Item>
          <Form.Item required label="Actual start" htmlFor="roll-start"><TimeSelect id="roll-start" label="Actual start" step={5} format={format} value={start} onChange={setStart} /></Form.Item>
        </Form>
      )}
      {may && unmarked.length > 1 && <Button size="small" className="ss-gap-bottom" onClick={() => setMarks((m) => ({ ...m, ...Object.fromEntries(unmarked.map((r) => [r.member_id, { ...m[r.member_id], attendance: 'attended' }])) }))}>Mark the rest attended</Button>}
      <List dataSource={enrolled} rowKey="member_id" renderItem={(r) => {
        const m = of(r); const name = names[r.member_id] ?? 'Member'; const absent = ABSENT.includes(String(m.attendance)); const saved = r.attendance === m.attendance;
        return (
          <List.Item>
            <div className="cal-roll">
              <div className="cal-roll-who">
                <Link to={`/o/member/${r.member_id}`}><strong>{name}</strong></Link>
                {r.makeup_for && <Tag color="purple">Make-up for {shortDate(dayOf(r.makeup_for.date, tz))}</Tag>}
                {r.makeup_event_id && <Tag color="purple">Make-up booked</Tag>}
                {!may && r.attendance && <Tag>{option('group_attendance', r.attendance)?.label ?? r.attendance}</Tag>}
                <span className="ss-toolbar-spacer" />
                {event.can_edit && absent && saved && !r.makeup_event_id && <Button size="small" onClick={() => setMakeup(r.member_id)}>Book make-up</Button>}
                {can('note.create') && !absent && ['completed', 'in_session', 'checked_in'].includes(event.status) && r.attendance && (r.note_id ? <Link to={`/notes/${r.note_id}`}><FileTextOutlined /> Note</Link> : <Button size="small" icon={<FileTextOutlined />} onClick={() => void actions.startNote(event, r.member_id)}>Note</Button>)}
                {event.can_edit && <Button size="small" type="text" danger icon={<DeleteOutlined />} aria-label={`Remove ${name}`} onClick={() => onRemove(r.member_id)} />}
              </div>
              {may && (
                <div className="cal-roll-marks">
                  <Select placeholder="Attendance" aria-label={`Attendance for ${name}`} value={m.attendance ?? undefined} options={opts('group_attendance')} status={tried && !m.attendance ? 'error' : undefined} onChange={(v) => mark(r.member_id, { attendance: v, ...(ABSENT.includes(v) ? { evidence: null } : {}) })} />
                  {!absent && <Select allowClear placeholder={asksEvidence ? 'Signature or identity check' : 'Signature (optional)'} aria-label={`Signature or identity check for ${name}`} value={m.evidence ?? undefined} options={opts('participation_evidence')} onChange={(v) => mark(r.member_id, { evidence: v ?? null })} />}
                  <Input placeholder="Comments" aria-label={`Comments for ${name}`} maxLength={500} value={m.note ?? ''} onChange={(e) => mark(r.member_id, { note: e.target.value })} />
                </div>
              )}
            </div>
          </List.Item>
        );
      }} />
      {may && (
        <>
          {tried && unmarked.length > 0 && <Alert type="error" showIcon className="ss-gap-bottom" title={`Mark attendance for ${unmarked.length} more ${unmarked.length === 1 ? 'member' : 'members'}.`} />}
          {asksEvidence && missing.length > 0 && unmarked.length === 0 && <Alert type="warning" showIcon className="ss-gap-bottom" title={`${missing.length} ${missing.length === 1 ? 'member has' : 'members have'} no signature or identity check. ${missing.length === 1 ? 'That charge is on hold' : 'Those charges are on hold'} until it is recorded.`} />}
          <Button type="primary" icon={<CheckCircleOutlined />} loading={busy} onClick={() => void save()}>{event.roll_call_at ? 'Save roll call' : 'Confirm roll call'}</Button>
        </>
      )}
      {makeup && <MakeupDialog event={event} memberId={makeup} name={names[makeup] ?? 'Member'} onClose={() => setMakeup(null)} onSaved={(e) => { setMakeup(null); onSaved(e); }} />}
    </>
  );
}

interface Session { instance_id: string; title: string; topic: string | null; start_at: string; end_at: string; staff_id: string | null; enrolled: number; capacity: number | null; full: boolean; on_roster: boolean }

/** Choose a later session of the same kind. The missed session stays as it was recorded. */
function MakeupDialog({ event, memberId, name, onClose, onSaved }: { event: CalEvent; memberId: string; name: string; onClose: () => void; onSaved: (event: CalEvent) => void }) {
  const { tz, format, staffById } = useCalContext();
  const { message } = App.useApp();
  const actions = useCalActions();
  const [picked, setPicked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const list = useQuery({ queryKey: ['cal', 'makeups', event.instance_id, memberId], queryFn: () => act<{ sessions: Session[] }>('list_makeup_sessions', { event_id: event.instance_id, member_id: memberId }) });
  const book = async () => {
    if (!picked) { void message.error('Session is required.'); return; }
    setBusy(true);
    const result = await actions.run({ request: () => act<ActionResult>('book_makeup_session', { event_id: event.instance_id, member_id: memberId, session_id: picked }), done: 'Make-up booked' });
    setBusy(false);
    if (result?.event) onSaved(result.event);
  };
  return (
    <Modal open title="Book make-up session" okText="Book" okButtonProps={{ loading: busy, disabled: !picked }} onCancel={onClose} onOk={() => void book()} width={520} zIndex={2200} destroyOnHidden>
      <Typography.Paragraph type="secondary">{name} · Missed {whenText(event, tz, format)}</Typography.Paragraph>
      {list.error ? <Alert type="error" showIcon title={errorText(list.error)} /> : list.isPending ? <Skeleton active /> : !list.data.sessions.length ? <Empty description="No upcoming sessions of this type" /> : (
        <Radio.Group className="cal-scope cal-makeups" value={picked} onChange={(e) => setPicked(e.target.value)}>
          {list.data.sessions.map((s) => (
            <Radio key={s.instance_id} value={s.instance_id} disabled={s.full || s.on_roster}>
              <Space orientation="vertical" size={0}><span>{whenText({ ...event, start_at: s.start_at, end_at: s.end_at, all_day: false }, tz, format)}</span>
                <Typography.Text type="secondary">{[s.topic ?? s.title, s.staff_id ? staffById.get(s.staff_id)?.name : null, s.on_roster ? 'Already enrolled' : s.full ? 'Full' : s.capacity ? `${s.enrolled} of ${s.capacity}` : null].filter(Boolean).join(' · ')}</Typography.Text></Space>
            </Radio>
          ))}
        </Radio.Group>
      )}
    </Modal>
  );
}
