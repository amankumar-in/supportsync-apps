// Setup → Approval processes: which records need a second person to agree, when, who is asked and what is locked meanwhile.
import { ArrowDownOutlined, ArrowUpOutlined, DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Collapse, Drawer, Empty, Form, Input, Result, Select, Skeleton, Space, Switch, Table, Tag, Typography } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../../lib/api';
import { formatDateTime } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import type { ObjectDef } from '../../../lib/types';
import { PicklistInput, UserInput } from '../../../platform/FieldInput';
import { ActionsEditor, describeAction } from '../shared/ActionsEditor';
import { ConditionEditor, describeConditions } from '../shared/ConditionEditor';
import { useBuilderOptions } from '../shared/options';
import type { Action, ApprovalProcess, Approver, ConditionGroup, ProcessBody } from '../types';
import { SIGNATURE_NOTE } from './common';

type StepDraft = ProcessBody['steps'][number];
interface Draft { id?: string; name: string; description: string; object: string; enabled: boolean; entry?: ConditionGroup; steps: StepDraft[]; lockAll: boolean; lockFields: string[]; gateField?: string; gateValues: string[]; noSelfApproval: boolean; onSubmit: Action[]; onApprove: Action[]; onReject: Action[] }

const APPROVER_TYPES: Array<{ value: Approver['type']; label: string }> = [
  { value: 'supervisor_of_submitter', label: 'Submitter’s supervisor' }, { value: 'supervisor_of_owner', label: 'Record owner’s supervisor' }, { value: 'agency_role', label: 'Role' },
  { value: 'user', label: 'User' }, { value: 'record_field', label: 'User field on record' }, { value: 'team_lead', label: 'Team lead' },
];

const blank = (object: string): Draft => ({ name: '', description: '', object, enabled: true, steps: [{ label: 'Supervisor approval', approver: { type: 'supervisor_of_submitter' }, require: 'any' }], lockAll: false, lockFields: [], gateValues: [], noSelfApproval: true, onSubmit: [], onApprove: [], onReject: [] });
const toDraft = (p: ApprovalProcess): Draft => {
  const body = (p.body ?? { steps: [], lockFields: [] }) as ProcessBody;
  return {
    id: p.id, name: p.name, description: p.description ?? '', object: p.object, enabled: p.enabled, entry: body.entry, steps: body.steps?.length ? body.steps : blank(p.object).steps, lockAll: (body.lockFields ?? []).includes('*'), lockFields: (body.lockFields ?? []).filter((f) => f !== '*'),
    gateField: body.gate?.field, gateValues: body.gate?.values ?? [], noSelfApproval: body.noSelfApproval ?? false, onSubmit: body.onSubmit ?? [], onApprove: body.onApprove ?? [], onReject: body.onReject ?? [],
  };
};
const toPayload = (d: Draft) => {
  const gate = d.gateField && d.gateValues.length ? { field: d.gateField, values: d.gateValues } : null;
  const body: ProcessBody = {
    ...(d.entry?.conditions.length ? { entry: d.entry } : {}), steps: d.steps.map((s) => ({ label: s.label.trim() || 'Approval', approver: s.approver, require: s.require ?? 'any' })), lockFields: d.lockAll ? ['*'] : d.lockFields,
    ...(d.onSubmit.length ? { onSubmit: d.onSubmit } : {}), ...(d.onApprove.length ? { onApprove: d.onApprove } : {}), ...(d.onReject.length ? { onReject: d.onReject } : {}), noSelfApproval: d.noSelfApproval, ...(gate ? { gate } : {}),
  };
  return { name: d.name.trim(), description: d.description.trim() || null, object: d.object, enabled: d.enabled, body, gate };
};

function approverText(approver: Approver, def: ObjectDef | undefined, roleName: (key: string) => string, personName: (id: unknown) => string): string {
  switch (approver.type) {
    case 'agency_role': return `Role: ${roleName(approver.roleKey)}`;
    case 'user': return personName(approver.userId);
    case 'record_field': return `Record field: ${def?.fields.find((f) => f.key === approver.field)?.label ?? approver.field}`;
    default: return APPROVER_TYPES.find((t) => t.value === approver.type)?.label ?? approver.type;
  }
}

function ApproverInput({ value, onChange, def, roles }: { value: Approver; onChange: (value: Approver) => void; def: ObjectDef | undefined; roles: Array<{ key: string; name: string }> }) {
  const userFields = (def?.fields ?? []).filter((f) => f.type === 'user');
  return (
    <div className="wf-approver">
      <Select
        className="wf-approver-type" value={value.type} options={APPROVER_TYPES} aria-label="Approver"
        onChange={(type) => onChange(type === 'agency_role' ? { type, roleKey: roles.find((r) => r.key === 'supervisor')?.key ?? roles[0]?.key ?? '' } : type === 'user' ? { type, userId: '' } : type === 'record_field' ? { type, field: userFields[0]?.key ?? 'owner_id' } : { type } as Approver)}
      />
      {value.type === 'agency_role' && <Select className="wf-approver-param" showSearch={{ optionFilterProp: 'label' }} value={value.roleKey || undefined} onChange={(roleKey) => onChange({ type: 'agency_role', roleKey })} options={roles.map((r) => ({ value: r.key, label: r.name }))} placeholder="Select role" aria-label="Role" />}
      {value.type === 'user' && <span className="wf-approver-param"><UserInput value={value.userId || undefined} onChange={(userId) => onChange({ type: 'user', userId: (userId as string) ?? '' })} /></span>}
      {value.type === 'record_field' && <Select className="wf-approver-param" value={value.field} onChange={(field) => onChange({ type: 'record_field', field })} options={[...userFields.map((f) => ({ value: f.key, label: f.label })), { value: 'owner_id', label: 'Owner' }]} aria-label="Record field" />}
    </div>
  );
}

function ProcessEditor({ draft, onChange, onClose, onSaved }: { draft: Draft; onChange: (draft: Draft) => void; onClose: () => void; onSaved: () => void }) {
  const { meta, object: getObject } = useMeta();
  const { message } = App.useApp();
  const [busy, setBusy] = useState(false);
  const options = useBuilderOptions();
  const roles = { data: options.data?.roles };
  const def = getObject(draft.object);
  const set = (patch: Partial<Draft>) => onChange({ ...draft, ...patch });
  const setStep = (index: number, patch: Partial<StepDraft>) => set({ steps: draft.steps.map((s, i) => (i === index ? { ...s, ...patch } : s)) });
  const moveStep = (index: number, delta: number) => { const next = [...draft.steps]; const target = index + delta; if (target < 0 || target >= next.length) return; [next[index], next[target]] = [next[target]!, next[index]!]; set({ steps: next }); };
  const lockable = (def?.fields ?? []).filter((f) => !f.readOnly && f.type !== 'autonumber');
  const gateFields = (def?.fields ?? []).filter((f) => f.type === 'picklist');
  const gateField = gateFields.find((f) => f.key === draft.gateField);
  const problems = [
    !draft.name.trim() || draft.name.trim().length < 2 ? 'Name is required.' : null,
    !draft.steps.length ? 'Add at least one step.' : null,
    draft.steps.some((s) => (s.approver.type === 'user' && !s.approver.userId) || (s.approver.type === 'agency_role' && !s.approver.roleKey)) ? 'Select an approver for each step.' : null,
    draft.gateField && !draft.gateValues.length ? 'Select the values that require approval, or clear the field.' : null,
  ].filter(Boolean) as string[];
  const save = async () => {
    if (problems.length) { message.error(problems[0]); return; }
    setBusy(true);
    try {
      await api(draft.id ? `/api/approvals/processes/${draft.id}` : '/api/approvals/processes', { method: draft.id ? 'PUT' : 'POST', json: toPayload(draft) });
      message.success(draft.id ? 'Approval process saved' : 'Approval process created');
      onSaved();
    } catch (error) { message.error(error instanceof Error ? error.message : 'Could not save approval process.'); } finally { setBusy(false); }
  };
  const count = (actions: Action[]) => (actions.length ? ` (${actions.length})` : '');

  return (
    <Drawer
      open size="large" onClose={onClose} destroyOnHidden className="ss-form-drawer" title={draft.id ? `Edit approval process: ${draft.name}` : 'New approval process'}
      footer={<div className="ss-drawer-footer"><Button onClick={onClose}>Cancel</Button><Button type="primary" loading={busy} onClick={() => void save()}>Save</Button></div>}
    >
      <Form layout="vertical">
        <Form.Item label="Name" required><Input value={draft.name} maxLength={160} onChange={(e) => set({ name: e.target.value })} /></Form.Item>
        <Form.Item label="Description"><Input.TextArea value={draft.description} maxLength={1000} autoSize={{ minRows: 2, maxRows: 5 }} onChange={(e) => set({ description: e.target.value })} /></Form.Item>
        <Form.Item label="Record type" required extra={draft.id ? 'Cannot be changed after creation.' : undefined}>
          <Select disabled={Boolean(draft.id)} showSearch={{ optionFilterProp: 'label' }} value={draft.object} onChange={(object) => onChange({ ...blank(object), name: draft.name, description: draft.description })} options={meta.objects.filter((o) => !o.hidden).map((o) => ({ value: o.key, label: o.label }))} />
        </Form.Item>
        <Form.Item label="Active"><Switch checked={draft.enabled} onChange={(enabled) => set({ enabled })} checkedChildren="Active" unCheckedChildren="Inactive" /></Form.Item>

        <Typography.Title level={5}>Entry criteria</Typography.Title>
        <div className="wf-editor-block"><ConditionEditor object={draft.object} value={draft.entry} onChange={(entry) => set({ entry })} emptyText="No criteria" /></div>

        <Typography.Title level={5}>Approval steps</Typography.Title>
        {draft.steps.map((step, index) => (
          <div className="wf-chain-step" key={index}>
            <div className="wf-chain-step-head">
              <span className="wf-phase-n">{index + 1}</span>
              <Input value={step.label} maxLength={120} onChange={(e) => setStep(index, { label: e.target.value })} placeholder="Step name" aria-label={`Name of step ${index + 1}`} />
              <Button type="text" icon={<ArrowUpOutlined />} aria-label="Move step up" disabled={index === 0} onClick={() => moveStep(index, -1)} />
              <Button type="text" icon={<ArrowDownOutlined />} aria-label="Move step down" disabled={index === draft.steps.length - 1} onClick={() => moveStep(index, 1)} />
              <Button type="text" danger icon={<DeleteOutlined />} aria-label="Remove step" disabled={draft.steps.length === 1} onClick={() => set({ steps: draft.steps.filter((_, i) => i !== index) })} />
            </div>
            <ApproverInput value={step.approver} onChange={(approver) => setStep(index, { approver })} def={def} roles={roles.data ?? []} />
            <Select className="wf-chain-require" value={step.require ?? 'any'} onChange={(require) => setStep(index, { require })} options={[{ value: 'any', label: 'Any one approver' }, { value: 'all', label: 'All approvers' }]} aria-label="Approvals required" />
          </div>
        ))}
        <Button icon={<PlusOutlined />} onClick={() => set({ steps: [...draft.steps, { label: `Approval ${draft.steps.length + 1}`, approver: { type: 'agency_role', roleKey: 'agency_admin' }, require: 'any' }] })}>Add step</Button>
        <Form.Item className="ss-gap-top" label="Prevent self-approval" extra="If no approver is found, supervisors are asked, then agency administrators.">
          <Switch checked={draft.noSelfApproval} onChange={(noSelfApproval) => set({ noSelfApproval })} checkedChildren="Yes" unCheckedChildren="No" />
        </Form.Item>

        <Typography.Title level={5}>Record locking</Typography.Title>
        <Form.Item label="Lock entire record"><Switch checked={draft.lockAll} onChange={(lockAll) => set({ lockAll })} checkedChildren="Yes" unCheckedChildren="No" /></Form.Item>
        {!draft.lockAll && (
          <Form.Item label="Locked fields" extra="Edits to these fields are blocked until the request is decided or recalled.">
            <Select mode="multiple" allowClear showSearch={{ optionFilterProp: 'label' }} value={draft.lockFields} onChange={(lockFields) => set({ lockFields })} options={lockable.map((f) => ({ value: f.key, label: f.label }))} placeholder="Select fields" />
          </Form.Item>
        )}

        <Typography.Title level={5}>Approval gate</Typography.Title>
        <div className="wf-gate">
          <Select className="wf-gate-field" allowClear value={draft.gateField} onChange={(gateField) => set({ gateField, gateValues: [] })} options={gateFields.map((f) => ({ value: f.key, label: f.label }))} placeholder="Field" aria-label="Field that needs approval" />
          {gateField?.picklist && <span className="wf-gate-values"><PicklistInput picklist={gateField.picklist} multiple value={draft.gateValues} onChange={(values) => set({ gateValues: (values as string[]) ?? [] })} /></span>}
        </div>

        <Typography.Title level={5} className="ss-gap-top">Actions</Typography.Title>
        <Collapse
          items={[
            { key: 'submit', label: `On submit${count(draft.onSubmit)}`, children: <ActionsEditor object={draft.object} value={draft.onSubmit} onChange={(onSubmit) => set({ onSubmit })} context="approval" /> },
            { key: 'approve', label: `On approval${count(draft.onApprove)}`, children: <ActionsEditor object={draft.object} value={draft.onApprove} onChange={(onApprove) => set({ onApprove })} context="approval" /> },
            { key: 'reject', label: `On rejection${count(draft.onReject)}`, children: <ActionsEditor object={draft.object} value={draft.onReject} onChange={(onReject) => set({ onReject })} context="approval" /> },
          ]}
        />
        <Alert className="ss-gap-top" type="info" showIcon title={SIGNATURE_NOTE} description="No automatic action can sign a document or tick an attestation." />
      </Form>
    </Drawer>
  );
}

export function ApprovalProcesses() {
  const { can, object: getObject, personName, meta } = useMeta();
  const { message } = App.useApp();
  const client = useQueryClient();
  const allowed = can('setup.customize');
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ['approvals', 'processes', '__all'], queryFn: () => api<{ processes: ApprovalProcess[] }>('/api/approvals/processes').then((r) => r.processes), enabled: allowed });
  const options = useBuilderOptions(allowed);
  const roles = { data: options.data?.roles };
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  if (!allowed) return <Result status="403" title="Access denied" subTitle="You don't have permission to open this page. Ask your administrator for access." extra={<Link to="/"><Button type="primary">Home</Button></Link>} />;
  const reload = () => client.invalidateQueries({ queryKey: ['approvals'] });
  const roleName = (key: string) => roles.data?.find((r) => r.key === key)?.name ?? key.replace(/_/g, ' ');
  const toggle = async (p: ApprovalProcess, enabled: boolean) => {
    setBusy(p.id);
    try { await api(`/api/approvals/processes/${p.id}`, { method: 'PUT', json: { ...toPayload(toDraft(p)), enabled } }); message.success(enabled ? 'Activated' : 'Deactivated'); await reload(); }
    catch (e) { message.error(e instanceof Error ? e.message : 'Could not update.'); } finally { setBusy(null); }
  };
  const starter = async () => {
    setBusy('starter');
    try {
      const result = await api<{ created: unknown }>('/api/approvals/starter', { json: {} });
      const n = Array.isArray(result.created) ? result.created.length : Number(result.created) || 0;
      message.success(n ? `${n} starter ${n === 1 ? 'rule' : 'rules'} added` : 'Starter rules already added');
      await reload();
    } catch (e) { message.error(e instanceof Error ? e.message : 'Could not add starter rules.'); } finally { setBusy(null); }
  };
  const summary = (p: ApprovalProcess) => {
    const body = p.body;
    const def = getObject(p.object);
    return (
      <div className="wf-process-summary">
        <div>{(body?.steps ?? []).map((s, i) => <span key={i} className="wf-process-step"><Tag>{i + 1}</Tag>{s.label}: {approverText(s.approver, def, roleName, personName)}</span>)}</div>
        {body?.entry?.conditions.length ? <Typography.Text type="secondary">Entry criteria: {describeConditions(p.object, body.entry) || `${body.entry.conditions.length} ${body.entry.conditions.length === 1 ? 'condition' : 'conditions'}`}</Typography.Text> : null}
        {body?.lockFields?.length ? <Typography.Text type="secondary">Locks: {body.lockFields.includes('*') ? 'entire record' : body.lockFields.map((k) => def?.fields.find((f) => f.key === k)?.label ?? k).join(', ')}</Typography.Text> : null}
        {[...(body?.onSubmit ?? []), ...(body?.onApprove ?? []), ...(body?.onReject ?? [])].length ? <Typography.Text type="secondary">Actions: {[...(body?.onSubmit ?? []), ...(body?.onApprove ?? []), ...(body?.onReject ?? [])].map((a) => describeAction(a) || a.type.replace(/_/g, ' ')).join('; ')}</Typography.Text> : null}
      </div>
    );
  };

  return (
    <div className="ss-page">
      <header className="ss-page-head">
        <div>
          <Typography.Title level={3} className="ss-page-title">Approval processes</Typography.Title>
        </div>
        <Space wrap>
          <Link to="/approvals"><Button>Approvals</Button></Link>
          <Button loading={busy === 'starter'} onClick={() => void starter()}>Add starter rules</Button>
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setDraft(blank(meta.objects.some((o) => o.key === 'episode') ? 'episode' : meta.objects[0]!.key))}>New approval process</Button>
        </Space>
      </header>
      {isLoading ? <Skeleton active paragraph={{ rows: 6 }} /> : error ? <Empty description={error instanceof Error ? error.message : 'Could not load approval processes.'}><Button onClick={() => void refetch()}>Retry</Button></Empty> : !data?.length ? (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No approval processes">
          <Button type="primary" loading={busy === 'starter'} onClick={() => void starter()}>Add starter rules</Button>
        </Empty>
      ) : (
        <div className="ss-list">
          <Table<ApprovalProcess>
            rowKey="id" dataSource={data} pagination={false} scroll={{ x: 'max-content' }}
            columns={[
              { title: 'Name', key: 'name', width: 280, render: (_, p) => <><button type="button" className="wf-link-button" onClick={() => setDraft(toDraft(p))}>{p.name}</button>{p.description && <div><Typography.Text type="secondary" className="wf-wrap">{p.description}</Typography.Text></div>}</> },
              { title: 'Record type', key: 'object', width: 150, render: (_, p) => getObject(p.object)?.label ?? p.object },
              { title: 'Steps', key: 'summary', width: 420, render: (_, p) => summary(p) },
              { title: 'Active', key: 'enabled', width: 80, render: (_, p) => <Switch checked={p.enabled} loading={busy === p.id} onChange={(checked) => void toggle(p, checked)} aria-label={`Turn ${p.name} ${p.enabled ? 'off' : 'on'}`} /> },
              { title: 'Last modified', key: 'updated', width: 180, render: (_, p) => (p.updated_at ? formatDateTime(p.updated_at) : '') },
              { title: <span className="ss-sr-only">Actions</span>, key: 'actions', render: (_, p) => <Button size="small" onClick={() => setDraft(toDraft(p))}>Edit</Button> },
            ]}
          />
        </div>
      )}
      {draft && <ProcessEditor draft={draft} onChange={setDraft} onClose={() => setDraft(null)} onSaved={() => { setDraft(null); void reload(); }} />}
    </div>
  );
}
