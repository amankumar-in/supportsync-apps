// From a member's record: start a grievance, incident report or records request filled in with the member. What was filed
// shows only to the people who run compliance, so a complaint never changes how the member is treated.
import { DownOutlined } from '@ant-design/icons';
import { Button, Dropdown, Typography } from 'antd';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { ObjectListPage } from '../../platform/ObjectListPage';
import { RecordForm } from '../../platform/RecordForm';
import { PATHS } from './types';

const KINDS = [['records_request', 'Records request'], ['grievance', 'Grievance'], ['incident_report', 'Incident report']] as const;
export function MemberActions({ member }: { member: RecordRow }) {
  const { can } = useMeta(); const navigate = useNavigate(); const [open, setOpen] = useState<string | null>(null);
  const items = KINDS.filter(([o]) => can(`${o}.create`)).map(([key, label]) => ({ key, label, onClick: () => setOpen(key) }));
  if (!items.length) return null;
  return <><Dropdown trigger={['click']} menu={{ items }}><Button>File <DownOutlined /></Button></Dropdown>{open && <RecordForm object={open} open defaults={{ member_id: member.id }} defaultLabels={{ member_id: String(member._name ?? '') }} onClose={() => setOpen(null)} onSaved={(r) => navigate(`${PATHS[open]}/${r.id}`)} />}</>;
}
export function MemberTab({ member }: { member: RecordRow }) {
  return <>{KINDS.map(([object, label]) => <section key={object} className="cp-part"><Typography.Title level={5}>{label}s</Typography.Title><ObjectListPage object={object} embedded openCreated fixedFilters={[{ field: 'member_id', op: 'eq', value: member.id }]} defaults={{ member_id: member.id }} defaultLabels={{ member_id: String(member._name ?? '') }} /></section>)}</>;
}
