// Group sessions and their notes (/notes/groups). The sessions are those of the calendar; a session that was never booked is put there first, so that who
// came has one place. Precedent: the "encounters to close" list of the leading health records.
import { Narrow } from '../../../platform/Views';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Form, Input, Modal, Radio } from 'antd';
import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { agencyToday, formatClock, formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { DataTable } from '../../../platform/DataTable';
import { DateInput, LookupInput, TimeInput, UserInput } from '../../../platform/FieldInput';
import { Icon } from '../../../ui/Icon';
import { Nothing, Status } from '../../../ui/Page';
import { RecordSelect } from '../../calendar/shared';
import { act } from '../../cards/data';
import { errorText } from '../api';
import { LoadError } from '../shared';
import '../../../styles/note.css';

interface Session { instance_id: string; title: string; topic: string | null; start_at: string; end_at: string; staff_id: string | null; enrolled: number; came: number; marked: boolean; over: boolean; notes_id: string | null; notes: number; unsigned: number }
const open = (s: Session) => s.over && s.enrolled > 0 && (!s.marked || (s.came > 0 && (s.notes < s.came || s.unsigned > 0)));

function RecordSession({ onClose, onDone }: { onClose: () => void; onDone: (instance: string) => void }) {
  const { meta, option } = useMeta(); const { message } = App.useApp(); const [form] = Form.useForm(); const [busy, setBusy] = useState(false);
  const save = async (v: Record<string, unknown>) => { setBusy(true); try { const r = await act<{ instance_id: string }>('record_past_group_session', v); onDone(r.instance_id); } catch (e) { void message.error(errorText(e)); } finally { setBusy(false); } };
  return (
    <Modal open title="Record a past session" okText="Record session" confirmLoading={busy} onCancel={onClose} onOk={() => form.submit()} destroyOnHidden>
      <p className="nt-hint">For a session that wasn’t on the calendar. It’s added with its members, then you take roll and write notes.</p>
      <Form form={form} layout="vertical" initialValues={{ date: agencyToday(), staff_id: meta.user.id }} onFinish={(v) => void save(v as Record<string, unknown>)}>
        <Form.Item name="title" label="Group name" rules={[{ required: true, whitespace: true, message: 'Group name is required.' }]}><Input maxLength={200} autoComplete="off" /></Form.Item>
        <div className="nt-three">
          <Form.Item name="date" label="Date" rules={[{ required: true, message: 'Date is required.' }]}><DateInput /></Form.Item>
          <Form.Item name="start" label="Start time" rules={[{ required: true, message: 'Start time is required.' }]}><TimeInput /></Form.Item>
          <Form.Item name="end" label="End time" rules={[{ required: true, message: 'End time is required.' }]}><TimeInput /></Form.Item>
        </div>
        <Form.Item name="staff_id" label="Led by" rules={[{ required: true, message: 'Led by is required.' }]}><UserInput /></Form.Item>
        <Form.Item name="contact_method" label="Contact method" rules={[{ required: true, message: 'Contact method is required.' }]}><Radio.Group options={['in_person', 'video', 'phone'].map((v) => ({ value: v, label: option('outreach_method', v)?.label ?? v }))} /></Form.Item>
        <Form.Item name="program_id" label="Program"><LookupInput object="program" /></Form.Item>
        <Form.Item name="member_ids" label="Members" rules={[{ required: true, message: 'Choose at least one member.' }]}><RecordSelect object="member" multiple placeholder="Search members" /></Form.Item>
      </Form>
    </Modal>
  );
}

/** Group sessions, a view of Notes (`/notes?tab=groups`; a page of its own until 2026-12-26). Its two states stand in `?state=`. */
export function GroupSessions() {
  const { can, personName } = useMeta(); const { message } = App.useApp(); const navigate = useNavigate(); const client = useQueryClient(); const [params, setParams] = useSearchParams(); const [recording, setRecording] = useState(params.get('record') === '1'); const tab = params.get('state') === 'all' ? 'all' : 'open'; const setState = (k: string) => { const next = new URLSearchParams(params); if (k === 'all') next.set('state', 'all'); else next.delete('state'); next.delete('record'); setParams(next, { replace: true }); };
  const q = useQuery({ queryKey: ['clinical', 'group-sessions'], queryFn: () => act<{ sessions: Session[] }>('list_group_sessions', { days: 60 }) }); const all = useMemo(() => q.data?.sessions ?? [], [q.data]); const todo = useMemo(() => all.filter(open), [all]);
  const start = async (instance: string) => { try { const r = await act<{ id: string }>('open_group_notes', { event_id: instance }); void client.invalidateQueries({ queryKey: ['clinical', 'group-sessions'] }); void navigate(`/notes/groups/${r.id}`); } catch (e) { void message.error(errorText(e)); } };
  const state = (s: Session) => (!s.over ? <Status tone="none">Not held yet</Status> : !s.marked ? <Status tone="warn">Roll call missing</Status> : !s.came ? <Status tone="none">No one came</Status> : s.notes < s.came ? <Status tone="warn">{s.notes ? `${s.came - s.notes} without a note` : 'Notes to write'}</Status> : s.unsigned ? <Status tone="warn">{`${s.unsigned} to sign`}</Status> : <Status tone="good">Signed</Status>);
  return (
    <>
      <div className="ss-list-toolbar">
        <Narrow label="Show" value={tab} onChange={setState} options={[{ value: 'open', label: todo.length ? `To finish (${todo.length})` : 'To finish' }, { value: 'all', label: 'All sessions' }]} />
        <span className="ss-toolbar-spacer" />
        {can('calendar_event.create') && can('note.create') && <Button type="text" icon={<Icon name="plus" />} onClick={() => setRecording(true)}>Record a past session</Button>}
      </div>
      {q.error ? <LoadError error={q.error} onRetry={() => void q.refetch()} /> : (
        <DataTable<Session> rowKey="instance_id" loading={q.isLoading} opens={{ run: (s) => { if (s.notes_id) void navigate(`/notes/groups/${s.notes_id}`); else if (!s.over) void navigate(`/calendar?event=${encodeURIComponent(s.instance_id)}`); else void start(s.instance_id); } }} dataSource={tab === 'all' ? all : todo} pagination={{ pageSize: 25, hideOnSinglePage: true }} locale={{ emptyText: <Nothing sign="check" title={tab === 'all' ? 'No group sessions in the last 60 days' : 'No group sessions to finish'} /> }} cards={['Status', 'Date', 'Attendance']}
          columns={[
            { title: 'Group', key: 'g', render: (_, s) => <><b>{s.title}</b>{s.topic && <div className="nt-hint">{s.topic}</div>}</> }, { title: 'Date', key: 'd', render: (_, s) => `${formatDate(s.start_at)}, ${formatClock(s.start_at)}` }, { title: 'Led by', key: 'l', render: (_, s) => (s.staff_id ? personName(s.staff_id) : '') },
            { title: 'Attendance', key: 'c', render: (_, s) => (s.marked ? `${s.came} of ${s.enrolled}` : `${s.enrolled} enrolled`) }, { title: 'Status', key: 's', render: (_, s) => state(s) },
          ]} />
      )}
      {recording && <RecordSession onClose={() => setRecording(false)} onDone={(instance) => { setRecording(false); void start(instance); }} />}
    </>
  );
}
