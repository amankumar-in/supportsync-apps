// From a member's record: start a grievance, incident report or records request filled in with the member. What was filed
// shows only to the people who run compliance, so a complaint never changes how the member is treated.
import { App, Button, Typography } from 'antd';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { act } from '../../lib/act';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { ObjectListPage } from '../../platform/ObjectListPage';
import { RecordForm } from '../../platform/RecordForm';
import { Icon } from '../../ui/Icon';
import { PATHS } from './types';

const KINDS = [['records_request', 'Records request'], ['grievance', 'Grievance'], ['incident_report', 'Incident report']] as const;
export function MemberActions({ member }: { member: RecordRow }) {
  const { can } = useMeta(); const navigate = useNavigate(); const [open, setOpen] = useState<string | null>(null);
  const kinds = KINDS.filter(([o]) => can(`${o}.create`));
  const { message } = App.useApp(); const [busy, setBusy] = useState(false);
  const mark = async () => { setBusy(true); try { await act('mark_vip_record', { member_id: member.id, vip: !member.vip }); void message.success(member.vip ? 'VIP mark removed' : 'Marked as VIP'); } catch (e) { void message.error(e instanceof Error ? e.message : 'Not saved. Try again.'); } finally { setBusy(false); } };
  if (!kinds.length && !can('compliance.manage')) return null;
  return <>{kinds.map(([key, label]) => <Button key={key} icon={<Icon name="file" />} onClick={() => setOpen(key)}>File {label.toLowerCase()}</Button>)}{can('compliance.manage') && <Button icon={<Icon name="star" />} loading={busy} onClick={mark}>{member.vip ? 'Remove VIP mark' : 'Mark as VIP'}</Button>}{open && <RecordForm object={open} open defaults={{ member_id: member.id }} defaultLabels={{ member_id: String(member._name ?? '') }} onClose={() => setOpen(null)} onSaved={(r) => navigate(`${PATHS[open]}/${r.id}`)} />}</>;
}
export function MemberTab({ member }: { member: RecordRow }) {
  const { can } = useMeta();
  return <>{KINDS.filter(([o]) => can(`${o}.view`)).map(([object, label]) => <section key={object} className="cp-part"><Typography.Title level={5}>{label}s</Typography.Title><ObjectListPage object={object} embedded openCreated fixedFilters={[{ field: 'member_id', op: 'eq', value: member.id }]} defaults={{ member_id: member.id }} defaultLabels={{ member_id: String(member._name ?? '') }} /></section>)}</>;
}
