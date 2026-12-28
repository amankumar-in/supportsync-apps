// From a member's record: start a grievance, incident report or records request filled in with the member. What was filed
// shows only to the people who run compliance, so a complaint never changes how the member is treated.
import { useQuery } from '@tanstack/react-query';
import { App, Button } from 'antd';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { api } from '../../lib/api';
import { act } from '../../lib/act';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { ObjectListPage } from '../../platform/ObjectListPage';
import { RecordForm } from '../../platform/RecordForm';
import { Notice, Panel } from '../../ui/Page';
import '../../styles/member-papers.css';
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
  return <div className="mpp-cards plc-stack">{(can('compliance.manage') || can('compliance.legal_hold')) && <HoldsOf member={member} />}{KINDS.filter(([o]) => can(`${o}.view`)).map(([object, label]) => <Panel key={object} title={`${label}s`}><ObjectListPage object={object} embedded openCreated fixedFilters={[{ field: 'member_id', op: 'eq', value: member.id }]} defaults={{ member_id: member.id }} defaultLabels={{ member_id: String(member._name ?? '') }} /></Panel>)}</div>;
}
/** A hold stops every deletion about the member. Only the people who place holds and run compliance are told. */
function HoldsOf({ member }: { member: RecordRow }) {
  const q = useQuery({ queryKey: ['member-holds', member.id], queryFn: () => api<{ holds: Array<{ id: string; number: string }> }>(`/api/compliance/holds/of/${member.id}`) }); const holds = q.data?.holds ?? []; if (!holds.length) return null;
  return <Notice of={[{ tone: 'warn', title: holds.length === 1 ? 'Under legal hold' : `Under ${holds.length} legal holds`, why: <>{holds.map((h, i) => <span key={h.id}>{i > 0 && ', '}<Link to={`/o/legal_hold/${h.id}`}>{h.number}</Link></span>)}. Records about this member cannot be deleted.</> }]} />;
}
