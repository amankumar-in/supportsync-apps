// The actions and tabs the generic record page needs for program records: duties, policies,
// access reviews and corrective actions.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Progress, Space, Tag, Typography } from 'antd';
import { useState } from 'react';
import { api, ApiError } from '../../lib/api';
import { agencyToday, formatDate, formatDateTime } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { StepDialog, type Dialog } from './StepDialog';
import type { Ask, CaseDetail } from './types';

const date = (key: string, label: string): Ask => ({ key, label, type: 'date', required: true, initial: agencyToday() });
const area = (key: string, label: string, required = true): Ask => ({ key, label, type: 'textarea', required });

export function useReload() { const client = useQueryClient(); return () => Promise.all([client.invalidateQueries({ queryKey: ['record'] }), client.invalidateQueries({ queryKey: ['records'] }), client.invalidateQueries({ queryKey: ['compliance'] })]); }

export function ProgramActions({ object, record }: { object: string; record: RecordRow }) {
  const { can, meta } = useMeta(); const { message, modal } = App.useApp(); const reload = useReload(); const [dialog, setDialog] = useState<Dialog | null>(null);
  const manages = can('compliance.manage'); const id = record.id;
  const post = async (path: string, json: unknown, done: string) => { await api(`/api/compliance/${path}`, { json }); await reload(); void message.success(done); };
  const now = (path: string, done: string) => void post(path, {}, done).catch((e: unknown) => message.error(e instanceof ApiError ? e.message : 'Could not save. Please try again.'));
  const ask = (label: string, asks: Ask[], path: string, done: string, warning?: string) => setDialog({ label, asks, warning, run: (v) => post(path, v, done) });
  const steps = useQuery({ queryKey: ['compliance', 'case', object, id], queryFn: () => api<CaseDetail>(`/api/compliance/case/corrective_action/${id}`), enabled: object === 'corrective_action' });
  const acks = usePolicyAcks(object === 'policy' && record.status === 'active' ? id : null);
  const buttons = object === 'compliance_duty' ? (record.active !== false && (manages || record.assignee_id === meta.user.id) ? <Button onClick={() => ask('Mark complete', [date('done_on', 'Completed date'), area('note', 'Note', false)], `duties/${id}/complete`, 'Duty completed')}>Mark complete</Button> : null)
    : object === 'policy' ? <>
      {manages && record.status !== 'retired' && <Button onClick={() => ask(record.status === 'draft' ? 'Approve' : 'Approve new version', [date('effective_on', 'Effective date')], `policies/${id}/publish`, 'Policy in effect')}>{record.status === 'draft' ? 'Approve' : 'Approve new version'}</Button>}
      {manages && record.status === 'active' && <Button onClick={() => modal.confirm({ title: 'Retire this policy?', okText: 'Retire', onOk: () => now(`policies/${id}/retire`, 'Policy retired') })}>Retire</Button>}
      {record.status === 'active' && record.needs_ack === true && acks.data && !acks.data.mine && <Button type="primary" onClick={() => now(`policies/${id}/acknowledge`, 'Policy acknowledged')}>Acknowledge</Button>}
    </>
    : object === 'access_review' ? (!record.signed_at ? <Button type="primary" onClick={() => modal.confirm({ title: 'Sign this access review?', content: 'It cannot be changed after you sign it.', okText: 'Sign', onOk: () => now(`access-reviews/${id}/sign`, 'Access review signed') })}>Sign</Button> : null)
    : <>{(steps.data?.steps ?? []).map((s) => <Button key={s.key} danger={s.danger} onClick={() => setDialog({ ...s, run: (v) => post(`case/corrective_action/${id}/${s.key}`, v, `${s.label}: saved`) })}>{s.label}</Button>)}</>;
  return <>{buttons}{dialog && <StepDialog step={dialog} onClose={() => setDialog(null)} />}</>;
}

const usePolicyAcks = (id: string | null) => useQuery({ queryKey: ['compliance', 'acks', id], queryFn: () => api<{ version: number; mine: string | null; people: Array<{ user_id: string; name: string; at: string | null }> }>(`/api/compliance/policies/${id}/acks`), enabled: Boolean(id) });
export function PolicyAcks({ id }: { id: string }) {
  const q = usePolicyAcks(id); const people = q.data?.people ?? []; const done = people.filter((p) => p.at).length;
  return <>{people.length > 0 && <Progress percent={Math.round((done / people.length) * 100)} format={() => `${done} of ${people.length}`} className="cp-progress" />}<DataTable rowKey="user_id" size="small" loading={q.isLoading} dataSource={people} opens={null} pagination={{ pageSize: 25, hideOnSinglePage: true }} locale={{ emptyText: 'No staff' }} columns={[{ title: 'Staff', dataIndex: 'name', render: (v: string) => <strong>{v}</strong> }, { title: 'Acknowledged', dataIndex: 'at', render: (v: string | null) => (v ? formatDateTime(v) : <Tag color="gold">Not acknowledged</Tag>) }]} /></>;
}
export function DutyHistory({ record }: { record: RecordRow }) {
  return <DataTable size="small" rowKey={(r) => `${r.due}${r.done_on}`} dataSource={(record.completions as Array<{ due: string; done_on: string; by: string; note: string | null; late: boolean }> | null) ?? []} opens={null} pagination={false} locale={{ emptyText: 'Not completed yet' }} columns={[{ title: 'Due date', dataIndex: 'due', render: formatDate }, { title: 'Completed date', dataIndex: 'done_on', render: (v: string, r) => <>{formatDate(v)} {r.late && <Tag color="red">Late</Tag>}</> }, { title: 'Completed by', dataIndex: 'by' }, { title: 'Note', dataIndex: 'note' }]} />;
}
interface Reviewed { user_id: string; name: string; role: string; more_roles?: string[]; programs?: string[]; tags?: string[]; special: string[]; two_step?: boolean; passkeys?: number; grants?: string[]; access_ends_on?: string | null; flags?: Array<'idle' | 'past' | 'unused'>; last_seen: string | null; decision: 'keep' | 'change' | 'remove' | null; note: string | null }
const FLAGS = { idle: 'No sign-in for 60 days', past: 'Past its end date', unused: 'No restricted record opened in 90 days' };
const SPECIAL: Record<string, string> = { 'phi.sensitive': 'Restricted records', 'phi.break_glass': 'Emergency access', 'data.export': 'Export', 'compliance.manage': 'Compliance', 'audit.view': 'Audit log', 'setup.users': 'Manages users', 'setup.roles': 'Manages roles', 'privacy.grant_sensitive': 'Approves restricted access', 'safety.lift_hold': 'Lifts safety holds', 'dv.roster': 'Domestic violence groups', 'offline.use': 'Offline', 'compliance.review_withheld': 'Licensed reviewer' };
export function ReviewPeople({ record }: { record: RecordRow }) {
  const reload = useReload(); const { meta } = useMeta(); const { message } = App.useApp(); const [dialog, setDialog] = useState<Dialog | null>(null);
  const decide = async (user_id: string, decision: string, note?: unknown) => { await api(`/api/compliance/access-reviews/${record.id}/decide`, { json: { user_id, decision, note: note ?? null } }); await reload(); };
  return (
    <>
      <DataTable<Reviewed> size="small" rowKey="user_id" dataSource={(record.people as Reviewed[] | null) ?? []} opens={null} pagination={{ pageSize: 50, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No staff' }} columns={[
        { title: 'Staff', dataIndex: 'name', render: (v: string) => <strong>{v}</strong> }, { title: 'Roles', render: (_, p) => <>{[p.role, ...(p.more_roles ?? [])].map((r) => <div key={r}>{r}</div>)}{p.access_ends_on && <Typography.Text type="secondary">Access ends {formatDate(p.access_ends_on)}</Typography.Text>}</> },
        { title: 'Programs', render: (_, p) => (p.programs ?? []).join(', ') }, { title: 'Special access', render: (_, p) => <Space wrap size={4}>{[...p.special.map((s) => SPECIAL[s] ?? s), ...(p.tags ?? []), ...(p.grants ?? [])].map((s) => <Tag key={s}>{s}</Tag>)}</Space> },
        { title: 'Two-step sign-in', render: (_, p) => (p.two_step === undefined ? '' : [p.two_step ? 'Authenticator app' : 'Off', ...(p.passkeys ? [p.passkeys === 1 ? '1 passkey' : `${p.passkeys} passkeys`] : [])].join(', ')) }, { title: 'Last active', dataIndex: 'last_seen', render: formatDate },
        { title: 'Check', render: (_, p) => <Space wrap size={4}>{(p.flags ?? []).map((f) => <Tag key={f} color="gold">{FLAGS[f]}</Tag>)}</Space> },
        { title: 'Decision', render: (_, p) => (p.decision ? <>{p.decision === 'keep' ? <Tag color="green">Keep</Tag> : p.decision === 'change' ? <Tag color="gold">Change</Tag> : <Tag color="red">Remove</Tag>}{p.note}</> : p.user_id === meta.user.id ? 'You' : '') },
        { title: '', render: (_, p) => (record.signed_at || p.user_id === meta.user.id ? null : <><Button size="small" onClick={() => void decide(p.user_id, 'keep').catch((e: unknown) => message.error(e instanceof ApiError ? e.message : 'Could not save.'))}>Keep</Button> <Button size="small" onClick={() => setDialog({ label: 'Request change', asks: [area('note', 'What must change')], run: (v) => decide(p.user_id, 'change', v.note) })}>Change</Button> <Button size="small" onClick={() => setDialog({ label: `Remove the access of ${p.name}`, asks: [area('note', 'Reason')], run: (v) => decide(p.user_id, 'remove', v.note) })}>Remove</Button></>) },
      ]} />
      {dialog && <StepDialog step={dialog} onClose={() => setDialog(null)} />}
    </>
  );
}
