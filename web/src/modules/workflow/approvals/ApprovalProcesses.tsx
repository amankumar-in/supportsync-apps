// Setup → Approval rules: which records need a second person to agree, when, who is asked and what is locked meanwhile.
import { ArrowDownOutlined, ArrowUpOutlined, DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Alert, App, Button, Collapse, Drawer, Empty, Form, Grid, Input, Result, Select, Skeleton, Space, Switch, Table, Tag, Typography } from 'antd';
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
  { value: 'supervisor_of_submitter', label: 'The supervisor of the person who asks' }, { value: 'supervisor_of_owner', label: 'The supervisor of the record’s owner' }, { value: 'agency_role', label: 'Anyone with a role' },
  { value: 'user', label: 'A chosen person' }, { value: 'record_field', label: 'A person named on the record' }, { value: 'team_lead', label: 'The team lead' },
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
    case 'agency_role': return `Anyone with the role ${roleName(approver.roleKey)}`;
    case 'user': return personName(approver.userId);
    case 'record_field': return `${def?.fields.find((f) => f.key === approver.field)?.label ?? approver.field} on the record`;
    default: return APPROVER_TYPES.find((t) => t.value === approver.type)?.label ?? approver.type;
  }
}

function ApproverInput({ value, onChange, def, roles }: { value: Approver; onChange: (value: Approver) => void; def: ObjectDef | undefined; roles: Array<{ key: string; name: string }> }) {
  const userFields = (def?.fields ?? []).filter((f) => f.type === 'user');
  return (
    <div className="wf-approver">
      <Select
        className="wf-approver-type" value={value.type} options={APPROVER_TYPES} aria-label="Who approves"
        onChange={(type) => onChange(type === 'agency_role' ? { type, roleKey: roles.find((r) => r.key === 'supervisor')?.key ?? roles[0]?.key ?? '' } : type === 'user' ? { type, userId: '' } : type === 'record_field' ? { type, field: userFields[0]?.key ?? 'owner_id' } : { type } as Approver)}
      />
      {value.type === 'agency_role' && <Select className="wf-approver-param" showSearch={{ optionFilterProp: 'label' }} value={value.roleKey || undefined} onChange={(roleKey) => onChange({ type: 'agency_role', roleKey })} options={roles.map((r) => ({ value: r.key, label: r.name }))} placeholder="Choose a role" aria-label="Role" />}
      {value.type === 'user' && <span className="wf-approver-param"><UserInput value={value.userId || undefined} onChange={(userId) => onChange({ type: 'user', userId: (userId as string) ?? '' })} /></span>}
      {value.type === 'record_field' && <Select className="wf-approver-param" value={value.field} onChange={(field) => onChange({ type: 'record_field', field })} options={[...userFields.map((f) => ({ value: f.key, label: f.label })), { value: 'owner_id', label: 'Owner' }]} aria-label="Field on the record" />}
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
    !draft.name.trim() || draft.name.trim().length < 2 ? 'Give the approval a name.' : null,
    !draft.steps.length ? 'Add at least one approval step.' : null,
    draft.steps.some((s) => (s.approver.type === 'user' && !s.approver.userId) || (s.approver.type === 'agency_role' && !s.approver.roleKey)) ? 'Choose who approves each step.' : null,
    draft.gateField && !draft.gateValues.length ? 'Choose the values that need approval, or clear the field.' : null,
  ].filter(Boolean) as string[];
  const save = async () => {
    if (problems.length) { message.error(problems[0]); return; }
    setBusy(true);
    try {
      await api(draft.id ? `/api/approvals/processes/${draft.id}` : '/api/approvals/processes', { method: draft.id ? 'PUT' : 'POST', json: toPayload(draft) });
      message.success(draft.id ? 'Approval rule saved' : 'Approval rule created');
      onSaved();
    } catch (error) { message.error(error instanceof Error ? error.message : 'Could not save the approval rule.'); } finally { setBusy(false); }
  };
  const count = (actions: Action[]) => (actions.length ? ` (${actions.length})` : '');

  return (
    <Drawer
      open size="large" onClose={onClose} destroyOnHidden className="ss-form-drawer" title={draft.id ? `Edit approval rule: ${draft.name}` : 'New approval rule'}
      footer={<div className="ss-drawer-footer"><Button onClick={onClose}>Cancel</Button><Button type="primary" loading={busy} onClick={() => void save()}>Save</Button></div>}
    >
      <Form layout="vertical">
        <Form.Item label="Name" required><Input value={draft.name} maxLength={160} onChange={(e) => set({ name: e.target.value })} placeholder="For example: Closing an episode" /></Form.Item>
        <Form.Item label="What it is for"><Input.TextArea value={draft.description} maxLength={1000} autoSize={{ minRows: 2, maxRows: 5 }} onChange={(e) => set({ description: e.target.value })} placeholder="Shown to the person who submits and to the approver" /></Form.Item>
        <Form.Item label="Kind of record" required extra={draft.id ? 'The kind of record cannot be changed after the rule is created.' : undefined}>
          <Select disabled={Boolean(draft.id)} showSearch={{ optionFilterProp: 'label' }} value={draft.object} onChange={(object) => onChange({ ...blank(object), name: draft.name, description: draft.description })} options={meta.objects.filter((o) => !o.hidden).map((o) => ({ value: o.key, label: o.label }))} />
        </Form.Item>
        <Form.Item label="Turned on"><Switch checked={draft.enabled} onChange={(enabled) => set({ enabled })} checkedChildren="On" unCheckedChildren="Off" /></Form.Item>

        <Typography.Title level={5}>When can it be submitted?</Typography.Title>
        <Typography.Paragraph type="secondary">Leave empty to allow any record. Otherwise the record must match before “Submit for approval” works.</Typography.Paragraph>
        <div className="wf-editor-block"><ConditionEditor object={draft.object} value={draft.entry} onChange={(entry) => set({ entry })} emptyText="Any record can be submitted." /></div>

        <Typography.Title level={5}>Who approves, in order</Typography.Title>
        {draft.steps.map((step, index) => (
          <div className="wf-chain-step" key={index}>
            <div className="wf-chain-step-head">
              <span className="wf-phase-n">{index + 1}</span>
              <Input value={step.label} maxLength={120} onChange={(e) => setStep(index, { label: e.target.value })} placeholder="Name of this step" aria-label={`Name of step ${index + 1}`} />
              <Button type="text" icon={<ArrowUpOutlined />} aria-label="Move step up" disabled={index === 0} onClick={() => moveStep(index, -1)} />
              <Button type="text" icon={<ArrowDownOutlined />} aria-label="Move step down" disabled={index === draft.steps.length - 1} onClick={() => moveStep(index, 1)} />
              <Button type="text" danger icon={<DeleteOutlined />} aria-label="Remove step" disabled={draft.steps.length === 1} onClick={() => set({ steps: draft.steps.filter((_, i) => i !== index) })} />
            </div>
            <ApproverInput value={step.approver} onChange={(approver) => setStep(index, { approver })} def={def} roles={roles.data ?? []} />
            <Select className="wf-chain-require" value={step.require ?? 'any'} onChange={(require) => setStep(index, { require })} options={[{ value: 'any', label: 'One of the people asked is enough' }, { value: 'all', label: 'Everyone asked must approve' }]} aria-label="How many must approve" />
          </div>
        ))}
        <Button icon={<PlusOutlined />} onClick={() => set({ steps: [...draft.steps, { label: `Approval ${draft.steps.length + 1}`, approver: { type: 'agency_role', roleKey: 'agency_admin' }, require: 'any' }] })}>Add a step</Button>
        <Form.Item className="ss-gap-top" label="Nobody approves their own request" extra="If nobody fits a step, supervisors are asked, then agency administrators.">
          <Switch checked={draft.noSelfApproval} onChange={(noSelfApproval) => set({ noSelfApproval })} checkedChildren="Yes" unCheckedChildren="No" />
        </Form.Item>

        <Typography.Title level={5}>What is locked while it waits</Typography.Title>
        <Form.Item label="Lock the whole record"><Switch checked={draft.lockAll} onChange={(lockAll) => set({ lockAll })} checkedChildren="Yes" unCheckedChildren="No" /></Form.Item>
        {!draft.lockAll && (
          <Form.Item label="Fields that cannot be changed" extra="A save that changes one of these is refused until the request is decided or taken back.">
            <Select mode="multiple" allowClear showSearch={{ optionFilterProp: 'label' }} value={draft.lockFields} onChange={(lockFields) => set({ lockFields })} options={lockable.map((f) => ({ value: f.key, label: f.label }))} placeholder="Choose fields" />
          </Form.Item>
        )}

        <Typography.Title level={5}>Require approval before a value can be set (optional)</Typography.Title>
        <Typography.Paragraph type="secondary">For example: the stage cannot become “Closed” until a request for the record has been approved.</Typography.Paragraph>
        <div className="wf-gate">
          <Select className="wf-gate-field" allowClear value={draft.gateField} onChange={(gateField) => set({ gateField, gateValues: [] })} options={gateFields.map((f) => ({ value: f.key, label: f.label }))} placeholder="Field" aria-label="Field that needs approval" />
          {gateField?.picklist && <span className="wf-gate-values"><PicklistInput picklist={gateField.picklist} multiple value={draft.gateValues} onChange={(values) => set({ gateValues: (values as string[]) ?? [] })} /></span>}
        </div>

        <Typography.Title level={5} className="ss-gap-top">What happens automatically</Typography.Title>
        <Collapse
          items={[
            { key: 'submit', label: `When it is submitted${count(draft.onSubmit)}`, children: <ActionsEditor object={draft.object} value={draft.onSubmit} onChange={(onSubmit) => set({ onSubmit })} context="approval" /> },
            { key: 'approve', label: `When it is approved${count(draft.onApprove)}`, children: <ActionsEditor object={draft.object} value={draft.onApprove} onChange={(onApprove) => set({ onApprove })} context="approval" /> },
            { key: 'reject', label: `When it is rejected${count(draft.onReject)}`, children: <ActionsEditor object={draft.object} value={draft.onReject} onChange={(onReject) => set({ onReject })} context="approval" /> },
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
  const screens = Grid.useBreakpoint();
  const allowed = can('setup.customize');
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ['approvals', 'processes', '__all'], queryFn: () => api<{ processes: ApprovalProcess[] }>('/api/approvals/processes').then((r) => r.processes), enabled: allowed });
  const options = useBuilderOptions(allowed);
  const roles = { data: options.data?.roles };
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  if (!allowed) return <Result status="403" title="Your role cannot open this part of Setup" subTitle="Ask your agency administrator if you need access." extra={<Link to="/"><Button type="primary">Go home</Button></Link>} />;
  const reload = () => client.invalidateQueries({ queryKey: ['approvals'] });
  const roleName = (key: string) => roles.data?.find((r) => r.key === key)?.name ?? key.replace(/_/g, ' ');
  const toggle = async (p: ApprovalProcess, enabled: boolean) => {
    setBusy(p.id);
    try { await api(`/api/approvals/processes/${p.id}`, { method: 'PUT', json: { ...toPayload(toDraft(p)), enabled } }); message.success(enabled ? 'Turned on' : 'Turned off'); await reload(); }
    catch (e) { message.error(e instanceof Error ? e.message : 'Could not change it.'); } finally { setBusy(null); }
  };
  const starter = async () => {
    setBusy('starter');
    try {
      const result = await api<{ created: unknown }>('/api/approvals/starter', { json: {} });
      const n = Array.isArray(result.created) ? result.created.length : Number(result.created) || 0;
      message.success(n ? `${n} starter ${n === 1 ? 'rule' : 'rules'} added` : 'The starter rules are already here');
      await reload();
    } catch (e) { message.error(e instanceof Error ? e.message : 'Could not add the starter rules.'); } finally { setBusy(null); }
  };
  const summary = (p: ApprovalProcess) => {
    const body = p.body;
    const def = getObject(p.object);
    return (
      <div className="wf-process-summary">
        <div>{(body?.steps ?? []).map((s, i) => <span key={i} className="wf-process-step"><Tag>{i + 1}</Tag>{s.label}: {approverText(s.approver, def, roleName, personName)}</span>)}</div>
        {body?.entry?.conditions.length ? <Typography.Text type="secondary">Only when: {describeConditions(p.object, body.entry) || `${body.entry.conditions.length} ${body.entry.conditions.length === 1 ? 'condition' : 'conditions'}`}</Typography.Text> : null}
        {body?.lockFields?.length ? <Typography.Text type="secondary">Locks: {body.lockFields.includes('*') ? 'the whole record' : body.lockFields.map((k) => def?.fields.find((f) => f.key === k)?.label ?? k).join(', ')}</Typography.Text> : null}
        {[...(body?.onSubmit ?? []), ...(body?.onApprove ?? []), ...(body?.onReject ?? [])].length ? <Typography.Text type="secondary">Automatic actions: {[...(body?.onSubmit ?? []), ...(body?.onApprove ?? []), ...(body?.onReject ?? [])].map((a) => describeAction(a) || a.type.replace(/_/g, ' ')).join('; ')}</Typography.Text> : null}
      </div>
    );
  };

  return (
    <div className="ss-page">
      <header className="ss-page-head">
        <div>
          <Typography.Title level={3} className="ss-page-title">Approval processes</Typography.Title>
          <Typography.Text type="secondary">Decide which records need a second person to agree, who is asked, and what stays locked while a request waits.</Typography.Text>
        </div>
        <Space wrap>
          <Link to="/approvals"><Button>Approvals inbox</Button></Link>
          <Button loading={busy === 'starter'} onClick={() => void starter()}>Add starter rules</Button>
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setDraft(blank(meta.objects.some((o) => o.key === 'episode') ? 'episode' : meta.objects[0]!.key))}>New approval rule</Button>
        </Space>
      </header>
      {!screens.md && <Alert type="info" showIcon className="ss-gap-bottom" title="Editing approval rules is easier on a larger screen." />}
      {isLoading ? <Skeleton active paragraph={{ rows: 6 }} /> : error ? <Empty description={error instanceof Error ? error.message : 'Could not load approval rules.'}><Button onClick={() => void refetch()}>Try again</Button></Empty> : !data?.length ? (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No approval rules yet. Start from the ready-made ones or create your own.">
          <Button type="primary" loading={busy === 'starter'} onClick={() => void starter()}>Add starter rules</Button>
        </Empty>
      ) : (
        <div className="ss-list">
          <Table<ApprovalProcess>
            rowKey="id" dataSource={data} pagination={false} scroll={{ x: 'max-content' }}
            columns={[
              { title: 'Approval', key: 'name', width: 280, render: (_, p) => <><button type="button" className="wf-link-button" onClick={() => setDraft(toDraft(p))}>{p.name}</button>{p.description && <div><Typography.Text type="secondary" className="wf-wrap">{p.description}</Typography.Text></div>}</> },
              { title: 'Record', key: 'object', width: 150, render: (_, p) => getObject(p.object)?.label ?? p.object },
              { title: 'Who approves and what is locked', key: 'summary', width: 420, render: (_, p) => summary(p) },
              { title: 'On', key: 'enabled', width: 80, render: (_, p) => <Switch checked={p.enabled} loading={busy === p.id} onChange={(checked) => void toggle(p, checked)} aria-label={`Turn ${p.name} ${p.enabled ? 'off' : 'on'}`} /> },
              { title: 'Last changed', key: 'updated', width: 180, render: (_, p) => (p.updated_at ? formatDateTime(p.updated_at) : '') },
              { title: <span className="ss-sr-only">Actions</span>, key: 'actions', render: (_, p) => <Button size="small" onClick={() => setDraft(toDraft(p))}>Edit</Button> },
            ]}
          />
        </div>
      )}
      {draft && <ProcessEditor draft={draft} onChange={setDraft} onClose={() => setDraft(null)} onSaved={() => { setDraft(null); void reload(); }} />}
    </div>
  );
}
