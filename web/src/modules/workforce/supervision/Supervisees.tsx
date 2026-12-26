// Supervision › Supervisees: each person with a supervisor of record, what needs attention, and who supervises whom.
import { Form, Input, Modal, Select, Tooltip } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../../lib/api';
import { agencyToday, formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { DataTable } from '../../../platform/DataTable';
import { DateInput } from '../../../platform/FieldInput';
import { Choose } from '../../../ui/Choose';
import { Fold, Folds, MoreActions, Notice, Section, Status } from '../../../ui/Page';
import { RecordsCard } from '../../billing/RecordsCard';
import { useActions, usePick, useRefreshOnSave } from '../people/helpers';
import { PersonCell, count, useWorkforceRefresh } from '../people/shared';
import type { Card, Overview } from './shared';
import { Hire, PlacementEnd } from './Placement';
import { TraineeAccess } from './TraineeAccess';

export function Supervisees({ overview, onHours }: { overview: Overview; onHours: (userId: string) => void }) {
  const pick = usePick();
  const { can, meta } = useMeta();
  const [access, setAccess] = useState<Card | null>(null); const supervises = (c: Card) => c.trainee && c.supervisors.some((s) => s.user_id === meta.user.id);
  const [changing, setChanging] = useState<Card | null>(null);
  const [ending, setEnding] = useState<Card | null>(null); const [hiring, setHiring] = useState<Card | null>(null);
  useRefreshOnSave('supervision_assignment');
  const change = can('supervision_assignment.edit') && can('supervision_assignment.create');
  const over = overview.supervisors.filter((s) => s.over_limit);
  return (
    <div className="wf-stack l-flex l-col l-g16">
      <Notice of={over.map((s) => ({ tone: 'warn' as const, title: `${s.name} supervises ${s.counted} people individually or in pairs`, why: `The limit in a non-exempt setting is ${overview.limit.persons}. ${overview.limit.source}.` }))} />
      <DataTable<Card> opens={{ run: (c) => onHours(c.user_id) }} rowKey="user_id" size="middle" dataSource={overview.cards} pagination={false} locale={{ emptyText: 'No supervisees' }} cards={['Needs attention', 'Supervisors of record']} scroll={{ x: 'max-content' }}
        columns={[
          { title: 'Supervisee', key: 'n', sorter: (a, b) => a.name.localeCompare(b.name), render: (_, c) => <PersonCell own person={{ user_id: c.user_id, name: c.name }} sub={pick('wf_supervisee_type', c.supervisee_type) || c.role} /> },
          { title: 'Supervisors of record', key: 's', render: (_, c) => c.supervisors.map((s) => s.name + (s.substitute ? ` (substitute until ${formatDate(s.end_date)})` : s.primary ? '' : ' (secondary)')).join(', ') },
          { title: 'Needs attention', key: 'f', render: (_, c) => (c.flags.length ? <span className="tm-entries">{c.flags.map((f) => <Tooltip key={f.text} title={f.rule}><span tabIndex={0}><Status tone="warn">{f.text}</Status></span></Tooltip>)}</span> : null) },
          { title: 'To co-sign', dataIndex: 'awaiting_cosign', align: 'right', render: (v: number) => v || '' },
          { title: 'Approved hours', key: 'h', align: 'right', sorter: (a, b) => a.approved_total - b.approved_total, render: (_, c) => (c.required_total_hours ? `${c.approved_total} of ${c.required_total_hours}` : c.approved_total) },
          { title: 'Supervision', key: 'as', align: 'right', render: (_, c) => c.approved_supervision },
          { title: 'Open cases', key: 'cl', align: 'right', render: (_, c) => c.members_assigned },
          ...(overview.cards.some((c) => c.grants > 0) ? [{ title: 'Restricted access', key: 'g', align: 'right' as const, render: (_: unknown, c: Card) => c.grants || '' }] : []),
          { title: 'Placement ends', key: 'e', render: (_, c) => formatDate(c.placement_end) },
          { title: '', key: 'a', align: 'right', render: (_, c) => <MoreActions items={[{ key: 'hours', label: 'Hours', onClick: () => onHours(c.user_id) }, { key: 'staff', label: <Link to={`/workforce/staff/${c.user_id}?tab=supervision`}>Staff profile</Link> }, ...(supervises(c) ? [{ key: 'access', label: 'Access to restricted records', onClick: () => setAccess(c) }] : []), ...(change ? [{ key: 'change', label: 'Change supervisor', onClick: () => setChanging(c) }] : []), ...(c.trainee && can('supervision_assignment.edit') ? [{ key: 'end', label: 'Change placement end', onClick: () => setEnding(c) }] : []), ...(c.trainee && can('workforce.manage') && can('setup.users') && can('setup.roles') ? [{ key: 'hire', label: 'Hire', onClick: () => setHiring(c) }] : [])]} /> },
        ]} />
      {overview.canManage && (
        <Section title="Supervisors" extra={overview.setting === null ? <Link to="/workforce/settings">Setting status unknown</Link> : undefined}>
          <DataTable opens={{ to: (s) => `/workforce/staff/${s.user_id}` }} rowKey="user_id" size="middle" dataSource={overview.supervisors} pagination={false} locale={{ emptyText: 'No supervisors' }} cards={[]} scroll={{ x: 'max-content' }}
            columns={[
              { title: 'Supervisor', key: 'n', render: (_, s) => <Link className="ss-row-link" to={`/workforce/staff/${s.user_id}`}>{s.name}</Link> },
              { title: 'Supervisees', dataIndex: 'supervisees', align: 'right' },
              { title: 'Individual or triadic', key: 'c', align: 'right', render: (_, s) => (s.over_limit ? <Status tone="warn">{s.counted} of {overview.limit.persons}</Status> : overview.setting === 'non_exempt' ? `${s.counted} of ${overview.limit.persons}` : s.counted) },
            ]} />
          <Folds><Fold title="All assignments"><RecordsCard object="supervision_assignment" title="Supervisors of record" columns={['supervisee_id', 'supervisor_id', 'supervisee_type', 'start_date', 'end_date', 'is_primary', 'is_substitute']} empty="No supervisors of record" addText="Add supervisor of record" /></Fold></Folds>
        </Section>
      )}
      {access && <TraineeAccess card={access} onClose={() => setAccess(null)} />}
      {ending && <PlacementEnd who={ending} onClose={() => setEnding(null)} />}
      {hiring && <Hire who={hiring} onClose={() => setHiring(null)} />}
      {changing && <ChangeSupervisor card={changing} supervisors={overview.supervisors} onClose={() => setChanging(null)} />}
    </div>
  );
}

/** Offers only staff who may be a supervisor of record, and nobody who is one for this person already. */
function ChangeSupervisor({ card, supervisors, onClose }: { card: Card; supervisors: Overview['supervisors']; onClose: () => void }) {
  const act = useActions();
  const refresh = useWorkforceRefresh();
  const [form] = Form.useForm();
  const [busy, setBusy] = useState(false);
  const kind = Form.useWatch('kind', form) as string | undefined;
  const options = supervisors.filter((s) => s.user_id !== card.user_id && !card.supervisors.some((x) => x.user_id === s.user_id)).map((s) => ({ value: s.user_id, label: s.name }));
  return (
    <Modal open title={`Change supervisor of ${card.name}`} okText="Save" confirmLoading={busy} onCancel={onClose} destroyOnHidden
      onOk={() => void form.validateFields().then(async (v) => {
        setBusy(true); const ok = await act.save(() => api('/api/actions/change_supervisor_of_record', { json: { ...v, supervisee_id: card.user_id } }), (r: { moved?: number; result?: { moved?: number } }) => { const moved = r.moved ?? r.result?.moved ?? 0; return moved ? `Supervisor changed. ${count(moved, 'review')} moved.` : 'Supervisor changed'; });
        setBusy(false); if (ok) { refresh(); onClose(); }
      }).catch(() => null)}>
      <Form form={form} layout="vertical" initialValues={{ kind: 'new', start_on: agencyToday() }}>
        <Form.Item name="kind" required label="Type"><Choose options={[{ value: 'new', label: 'New supervisor' }, { value: 'substitute', label: 'Substitute' }]} label="Type" /></Form.Item>
        <Form.Item name="supervisor_id" label={kind === 'substitute' ? 'Substitute' : 'Supervisor'} rules={[{ required: true, message: 'Supervisor is required.' }]}><Select options={options} showSearch={options.length > 7 ? { optionFilterProp: 'label' } : false} notFoundContent={<>No other supervisors. Turn on “May be a supervisor of record” on a <Link to="/workforce/staff">staff profile</Link>.</>} /></Form.Item>
        <Form.Item name="start_on" label="Start date" rules={[{ required: true, message: 'Start date is required.' }]}><DateInput /></Form.Item>
        {kind === 'substitute' && <Form.Item name="end_on" label="End date" rules={[{ required: true, message: 'End date is required.' }]}><DateInput /></Form.Item>}
        <Form.Item name="reason" label="Reason" rules={[{ required: true, whitespace: true, message: 'Reason is required.' }]}><Input.TextArea rows={2} maxLength={300} /></Form.Item>
      </Form>
    </Modal>
  );
}
