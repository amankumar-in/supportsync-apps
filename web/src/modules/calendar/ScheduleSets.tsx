// Named groups of staff and rooms to show side by side: a person's own, their team's and the agency's. Precedent: the
// provider group views in athenaOne and "Other calendars" groups in Outlook.
import { MoreOutlined, PlusOutlined, TeamOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Dropdown, Form, Input, Modal, Radio, Select, Typography } from 'antd';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { act } from '../cards/data';
import { errorText, useCalContext, useSaveFilters } from './api';
import { StaffSelect } from './shared';
import type { Day } from './time';

export interface SharedSet { id: string; name: string; staff_ids: string[]; resource_ids: string[]; shared_with: 'me' | 'team' | 'agency'; owner_name: string | null; can_edit: boolean }

export const useScheduleSets = () => useQuery({ queryKey: ['cal', 'schedule-sets'], queryFn: () => act<{ sets: SharedSet[] }>('list_schedule_sets', {}), staleTime: 60_000 });

/** Shows a set: its people in columns, or its rooms when it has only rooms. */
export function useShowSet(date: Day) {
  const save = useSaveFilters();
  const navigate = useNavigate();
  return (s: Pick<SharedSet, 'staff_ids' | 'resource_ids'>) => { void save({ staff_columns: s.staff_ids, room_columns: s.resource_ids }); navigate(`/calendar/${s.resource_ids.length && !s.staff_ids.length ? 'rooms' : 'staff'}/${date}`); };
}

/** The switch between sets in the toolbar of the staff and room views. */
export function SetSwitcher({ date, compact, staff, rooms }: { date: Day; compact?: boolean; staff: string[]; rooms: string[] }) {
  const { data } = useScheduleSets();
  const show = useShowSet(date);
  const [saving, setSaving] = useState(false);
  const sets = data?.sets ?? [];
  return (
    <>
      <Dropdown trigger={['click']} menu={{ items: [...sets.map((s) => ({ key: s.id, label: s.name })), ...(sets.length ? [{ type: 'divider' as const }] : []), { key: '__save', icon: <PlusOutlined />, label: 'Save as schedule set' }], onClick: ({ key }) => { if (key === '__save') setSaving(true); else { const s = sets.find((x) => x.id === key); if (s) show(s); } } }}>
        <Button icon={<TeamOutlined />} aria-label="Schedule sets">{compact ? '' : 'Schedule sets'}</Button>
      </Dropdown>
      {saving && <SetDialog set={null} shown={{ staff, rooms }} onClose={() => setSaving(false)} />}
    </>
  );
}

/** The list in the side panel. */
export function SetList({ date }: { date: Day }) {
  const { data } = useScheduleSets();
  const show = useShowSet(date);
  const { message, modal } = App.useApp();
  const client = useQueryClient();
  const [editing, setEditing] = useState<SharedSet | null>(null);
  const sets = data?.sets ?? [];
  if (!sets.length) return <Typography.Text type="secondary" className="cal-note">No schedule sets</Typography.Text>;
  const remove = (s: SharedSet) => modal.confirm({ title: `Delete ${s.name}?`, content: s.shared_with === 'me' ? undefined : 'Everyone it is shared with loses it.', okText: 'Delete', okButtonProps: { danger: true }, onOk: async () => { try { await act('delete_schedule_set', { id: s.id }); void client.invalidateQueries({ queryKey: ['cal', 'schedule-sets'] }); } catch (e) { void message.error(errorText(e)); } } });
  return (
    <div className="cal-rail-sets">
      {sets.map((s) => (
        <div key={s.id} className="cal-rail-set">
          <Button type="link" className="cal-link-button" title={s.shared_with === 'me' ? undefined : `Shared by ${s.owner_name ?? 'a colleague'}`} onClick={() => show(s)}>{s.name}</Button>
          <Typography.Text type="secondary" className="cal-rail-set-count">{s.staff_ids.length + s.resource_ids.length}{s.shared_with !== 'me' ? ` · ${s.shared_with === 'team' ? 'Team' : 'Agency'}` : ''}</Typography.Text>
          {s.can_edit && <Dropdown trigger={['click']} menu={{ items: [{ key: 'edit', label: 'Edit' }, { key: 'delete', label: 'Delete', danger: true }], onClick: ({ key }) => (key === 'edit' ? setEditing(s) : remove(s)) }}><Button type="text" size="small" icon={<MoreOutlined />} aria-label={`Options for ${s.name}`} /></Dropdown>}
        </div>
      ))}
      {editing && <SetDialog set={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

export function SetDialog({ set, shown, onClose }: { set: SharedSet | null; /** What is on screen, for a new set. */ shown?: { staff: string[]; rooms: string[] }; onClose: () => void }) {
  const { boot } = useCalContext();
  const { message } = App.useApp();
  const client = useQueryClient();
  const now = boot?.settings.saved_filters;
  const [name, setName] = useState(set?.name ?? '');
  const [staff, setStaff] = useState<string[]>(set?.staff_ids ?? shown?.staff ?? now?.staff_columns ?? []);
  const [rooms, setRooms] = useState<string[]>(set?.resource_ids ?? shown?.rooms ?? now?.room_columns ?? []);
  const [shared, setShared] = useState<SharedSet['shared_with']>(set?.shared_with ?? 'me');
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const none = !staff.length && !rooms.length;
  const onTeam = Boolean(boot?.staff.find((s) => s.id === boot.me.id)?.team_id);
  const save = async () => {
    setTried(true);
    if (!name.trim() || none) return;
    setBusy(true);
    try { await act('save_schedule_set', { ...(set ? { id: set.id } : {}), name: name.trim(), staff_ids: staff, resource_ids: rooms, shared_with: shared }); void client.invalidateQueries({ queryKey: ['cal', 'schedule-sets'] }); void message.success('Schedule set saved'); onClose(); }
    catch (e) { void message.error(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Modal open title={set ? 'Edit schedule set' : 'New schedule set'} okText="Save" okButtonProps={{ loading: busy }} onCancel={onClose} onOk={() => void save()} width={480} destroyOnHidden>
      <Form layout="vertical">
        <Form.Item required label="Name" htmlFor="set-name" validateStatus={tried && !name.trim() ? 'error' : undefined} help={tried && !name.trim() ? 'Name is required.' : undefined}><Input id="set-name" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} /></Form.Item>
        <Form.Item required={!rooms.length} label="Staff" htmlFor="set-staff" validateStatus={tried && none ? 'error' : undefined} help={tried && none ? 'Choose at least one person or room.' : undefined}><StaffSelect id="set-staff" multiple value={staff} onChange={(v: never) => setStaff(v)} /></Form.Item>
        {(boot?.resources ?? []).length > 0 && <Form.Item label="Rooms and equipment" htmlFor="set-rooms"><Select id="set-rooms" mode="multiple" allowClear value={rooms} onChange={setRooms} showSearch={{ optionFilterProp: 'label' }} options={(boot?.resources ?? []).map((r) => ({ value: r.id, label: r.name }))} /></Form.Item>}
        <Form.Item required label="Share with"><Radio.Group value={shared} onChange={(e) => setShared(e.target.value)} options={[{ value: 'me', label: 'Only me' }, { value: 'team', label: 'My team', disabled: !onTeam }, ...(boot?.me.can_manage_others ? [{ value: 'agency', label: 'Everyone' }] : [])]} /></Form.Item>
      </Form>
    </Modal>
  );
}
