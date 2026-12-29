// Admin, Approval processes: which records need a second person to agree, who is asked, what is locked meanwhile and what happens after.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Form, Input, Select, Skeleton, Switch, type FormRule as Rule } from 'antd';
import { useState } from 'react';
import { api } from '../../../lib/api';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import type { ObjectDef } from '../../../lib/types';
import { DataTable } from '../../../platform/DataTable';
import { useOrigin } from '../../../platform/origin';
import { PicklistInput, UserInput } from '../../../platform/FieldInput';
import { Choose, searchBox } from '../../../ui/Choose';
import { Icon } from '../../../ui/Icon';
import { Fold, Folds, Head, MoreActions, Nothing, Notice, Page, Section, Status } from '../../../ui/Page';
import { FormPanel, need, type Values } from '../../programs/FormPanel';
import { Lines } from '../builder/fields';
import { ActionsEditor, actionsProblem, cleanActions } from '../shared/ActionsEditor';
import { cleanConditions, ConditionEditor, conditionProblem } from '../shared/ConditionEditor';
import { useBuilderOptions } from '../shared/options';
import { useWords } from '../shared/words';
import type { Action, ApprovalProcess, Approver, ConditionGroup, ProcessBody } from '../types';

type Step = ProcessBody['steps'][number];
const APPROVERS: Array<{ value: Approver['type']; label: string }> = [
  { value: 'supervisor_of_submitter', label: 'Supervisor of the person who asks' }, { value: 'supervisor_of_owner', label: 'Supervisor of the record’s owner' }, { value: 'team_lead', label: 'Lead of the team of the person who asks' },
  { value: 'agency_role', label: 'Everybody with a role' }, { value: 'user', label: 'One person' }, { value: 'record_field', label: 'A person named on the record' },
];
const problemOf = (a: Approver) => (a.type === 'agency_role' && !a.roleKey ? 'Role is required.' : a.type === 'user' && !a.userId ? 'Person is required.' : a.type === 'record_field' && !a.field ? 'Field is required.' : null);

function StepsInput({ value = [], onChange, def, roles, disabled }: { value?: Step[]; onChange?: (steps: Step[]) => void; def: ObjectDef | undefined; roles: Array<{ key: string; name: string }>; disabled?: boolean }) {
  const people = [...(def?.fields ?? []).filter((f) => f.type === 'user').map((f) => ({ value: f.key, label: f.label })), ...(def?.fields.some((f) => f.key === 'owner_id') ? [] : [{ value: 'owner_id', label: 'Owner' }])];
  const start = (type: Approver['type']): Approver => (type === 'agency_role' ? { type, roleKey: '' } : type === 'user' ? { type, userId: '' } : type === 'record_field' ? { type, field: '' } : { type });
  return <Lines<Step> items={value} onChange={(steps) => onChange?.(steps)} readOnly={disabled} numbered name="step" addLabel="Add step" empty="No steps" most={10} add={() => ({ label: '', approver: { type: 'supervisor_of_submitter' }, require: 'any' })} render={(step, update, index) => {
    const a = step.approver; const set = (approver: Approver) => update({ ...step, approver });
    return <div className="l-grid l-g8 l-min0">
      <Input aria-label={`Name of step ${index + 1}`} placeholder="Name, for example Supervisor approval" maxLength={120} value={step.label} disabled={disabled} onChange={(e) => update({ ...step, label: e.target.value })} />
      <Select aria-label={`Approver of step ${index + 1}`} value={a.type} disabled={disabled} options={APPROVERS} onChange={(type) => set(start(type))} />
      {a.type === 'agency_role' && <Select aria-label="Role" placeholder="Role" value={a.roleKey || undefined} disabled={disabled} showSearch={searchBox(roles.length)} options={roles.map((r) => ({ value: r.key, label: r.name }))} onChange={(roleKey: string) => set({ type: 'agency_role', roleKey })} />}
      {a.type === 'user' && <UserInput placeholder="Person" value={a.userId || undefined} disabled={disabled} onChange={(id) => set({ type: 'user', userId: (id as string | null) ?? '' })} />}
      {a.type === 'record_field' && <Select aria-label="Field" placeholder="Field" value={a.field || undefined} disabled={disabled} showSearch={searchBox(people.length)} options={people} onChange={(field: string) => set({ type: 'record_field', field })} />}
      {a.type === 'agency_role' && <Choose label="Who has to approve" value={step.require ?? 'any'} disabled={disabled} onChange={(require) => update({ ...step, require })} options={[{ value: 'any', label: 'One of them' }, { value: 'all', label: 'All of them' }]} />}
    </div>;
  }} />;
}
const Conditions = ({ object, value, onChange }: { object: string; value?: ConditionGroup; onChange?: (v: ConditionGroup | undefined) => void }) => <ConditionEditor object={object} value={value} onChange={(v) => onChange?.(v)} allowChanged={false} emptyText="Always" />;
const Actions = ({ object, value, onChange }: { object: string; value?: Action[]; onChange?: (v: Action[]) => void }) => <ActionsEditor object={object} value={value ?? []} onChange={(v) => onChange?.(v)} context="approval" />;
const check = <V,>(say: (v: V) => string | null) => ({ validator: (_: unknown, v: V) => { const p = say(v); return p ? Promise.reject(new Error(p)) : Promise.resolve(); } }) as Rule;

function ProcessPanel({ process, onClose }: { process: ApprovalProcess | null; onClose: () => void }) {
  const { meta, object: getObject } = useMeta(); const roles = useBuilderOptions().data?.roles ?? []; const body = process?.body; const lock = body?.lockFields ?? []; const [object, setObject] = useState(process?.object); const def = object ? getObject(object) : undefined; const fixed = Boolean(process?.fixed);
  const lockable = (def?.fields ?? []).filter((f) => !f.readOnly && f.type !== 'autonumber').map((f) => ({ value: f.key, label: f.label })); const gates = (def?.fields ?? []).filter((f) => f.type === 'picklist');
  const save = (v: Values) => {
    const actions = (key: string) => { const list = cleanActions((v[key] as Action[] | undefined) ?? []); return list.length ? { [key]: list } : {}; }; const entry = cleanConditions(v.entry); const gate = v.gateField ? { field: v.gateField as string, values: v.gateValues as string[] } : null;
    const next = { ...(entry ? { entry } : {}), steps: (v.steps as Step[]).map((s) => ({ ...s, label: s.label.trim(), require: s.require ?? 'any' })), lockFields: v.lock === 'all' ? ['*'] : v.lock === 'some' ? v.lockFields : [], ...actions('onSubmit'), ...actions('onApprove'), ...actions('onReject') };
    return api(process ? `/api/approvals/processes/${process.id}` : '/api/approvals/processes', { method: process ? 'PUT' : 'POST', json: { name: v.name.trim(), description: v.description?.trim() || null, object: v.object, enabled: process?.enabled ?? true, body: next, gate } });
  };
  const said = (list: Action[] | undefined) => (list?.length ? `${list.length}` : 'None');
  return (
    <FormPanel title={process ? 'Edit approval' : 'New approval'} ok={process ? 'Save' : 'Create approval'} done={process ? 'Approval saved' : 'Approval created'} onClose={onClose} run={save} initial={{
      name: process?.name, description: process?.description, object: process?.object, steps: body?.steps ?? [{ label: 'Supervisor approval', approver: { type: 'supervisor_of_submitter' }, require: 'any' }], entry: body?.entry,
      lock: lock.includes('*') ? 'all' : lock.length ? 'some' : 'none', lockFields: lock.filter((f) => f !== '*'), gateField: body?.gate?.field, gateValues: body?.gate?.values ?? [], onSubmit: body?.onSubmit ?? [], onApprove: body?.onApprove ?? [], onReject: body?.onReject ?? [],
    }}>
      {fixed && <Notice of={[{ tone: 'info', title: 'Who decides is a fixed rule', why: 'Its approvers cannot be changed, and it cannot be turned off.' }]} />}
      <Form.Item name="name" label="Name" rules={[...need('Name'), { min: 2, message: 'Use at least 2 characters.' }]}><Input maxLength={160} /></Form.Item>
      <Form.Item name="object" label="Record type" rules={need('Record type')}><Select placeholder="Record type" disabled={Boolean(process)} showSearch={{ optionFilterProp: 'label' }} onChange={setObject} options={meta.objects.filter((o) => !o.hidden).map((o) => ({ value: o.key, label: o.label }))} /></Form.Item>
      <Form.Item name="description" label="Description"><Input.TextArea maxLength={1000} autoSize={{ minRows: 2, maxRows: 5 }} /></Form.Item>
      {object && <>
        <Section title="Who approves">
          <Form.Item name="steps" rules={[check((steps: Step[]) => (!steps?.length ? 'At least one step is required.' : steps.some((s) => !s.label.trim()) ? 'Name is required for every step.' : steps.map((s) => problemOf(s.approver)).find(Boolean) ?? null))]}><StepsInput def={def} roles={roles} disabled={fixed} /></Form.Item>
        </Section>
        <Section title="While it waits">
          <Form.Item name="lock" label="Locked" rules={need('Locked')}><Choose options={[{ value: 'none', label: 'Nothing' }, { value: 'some', label: 'Some fields' }, { value: 'all', label: 'The whole record' }]} /></Form.Item>
          <Form.Item noStyle dependencies={['lock']}>{({ getFieldValue }) => getFieldValue('lock') === 'some' && <Form.Item name="lockFields" label="Locked fields" rules={need('Locked fields')}><Select mode="multiple" showSearch={{ optionFilterProp: 'label' }} options={lockable} placeholder="Fields" /></Form.Item>}</Form.Item>
        </Section>
        <Folds>
          <Fold title="When it can be asked for" summary={body?.entry?.conditions.length ? 'Only when conditions are met' : 'Always'} open={Boolean(body?.entry?.conditions.length)}><Form.Item name="entry" rules={[check((v: ConditionGroup | undefined) => conditionProblem(v))]}><Conditions object={object} /></Form.Item></Fold>
          {gates.length > 0 && <Fold title="What needs it first" summary={gates.find((f) => f.key === body?.gate?.field)?.label ?? 'Nothing'} open={Boolean(body?.gate)}>
            <Form.Item name="gateField" label="Field that cannot be set before the approval"><Select allowClear placeholder="Field" showSearch={searchBox(gates.length)} options={gates.map((f) => ({ value: f.key, label: f.label }))} /></Form.Item>
            <Form.Item noStyle dependencies={['gateField']}>{({ getFieldValue }) => { const f = gates.find((x) => x.key === getFieldValue('gateField')); return f?.picklist && <Form.Item name="gateValues" label="To these values" rules={need('To these values')}><PicklistInput picklist={f.picklist} multiple /></Form.Item>; }}</Form.Item>
          </Fold>}
          {([['onSubmit', 'When somebody asks'], ['onApprove', 'When it is approved'], ['onReject', 'When it is rejected']] as const).map(([key, title]) => <Fold key={key} title={title} summary={said(body?.[key])} open={Boolean(body?.[key]?.length)}><Form.Item name={key} rules={[check((v: Action[] | undefined) => actionsProblem(v))]}><Actions object={object} /></Form.Item></Fold>)}
        </Folds>
      </>}
    </FormPanel>
  );
}

export function ApprovalProcesses() {
  const origin = useOrigin<ApprovalProcess>('approvals', (r) => r.name);
  const { can, personName, object: getObject } = useMeta(); const words = useWords(); const { message } = App.useApp(); const client = useQueryClient(); const allowed = can('setup.customize'); const [open, setOpen] = useState<ApprovalProcess | 'new' | null>(null); const [busy, setBusy] = useState<string | null>(null);
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ['approvals', 'processes', '__all'], queryFn: () => api<{ processes: ApprovalProcess[] }>('/api/approvals/processes').then((r) => r.processes), enabled: allowed }); const roles = useBuilderOptions(allowed).data?.roles;
  if (!allowed) return <Page cards parts><Head title="Approval processes" /><Nothing title="You cannot open this page">Ask your administrator for access.</Nothing></Page>;
  const failed = (e: unknown) => void message.error(e instanceof Error ? e.message : 'This could not be saved. Try again.'); const reload = () => client.invalidateQueries({ queryKey: ['approvals'] });
  const toggle = async (p: ApprovalProcess, enabled: boolean) => {
    const { gate, ...body } = p.body!; setBusy(p.id);
    try { await api(`/api/approvals/processes/${p.id}`, { method: 'PUT', json: { name: p.name, description: p.description, object: p.object, enabled, body, gate: gate ?? null } }); void message.success(enabled ? 'Turned on' : 'Turned off'); await reload(); } catch (e) { failed(e); } finally { setBusy(null); }
  };
  const starter = async () => { try { const { created } = await api<{ created: string[] }>('/api/approvals/starter', { json: {} }); void message.success(created.length ? 'Starter approvals added' : 'They are here already'); await reload(); } catch (e) { failed(e); } };
  const who = (p: ApprovalProcess, a: Approver) => (a.type === 'agency_role' ? roles?.find((r) => r.key === a.roleKey)?.name ?? 'A role that no longer exists' : a.type === 'user' ? personName(a.userId) : a.type === 'record_field' ? getObject(p.object)?.fields.find((f) => f.key === a.field)?.label ?? (a.field === 'owner_id' ? 'Owner' : 'A field that no longer exists') : APPROVERS.find((t) => t.value === a.type)?.label);
  return (
    <Page cards parts>
      <Head title="Approval processes" actions={<><MoreActions items={[{ key: 'starter', label: 'Add starter approvals', onClick: () => void starter() }]} /><Button type="primary" icon={<Icon name="plus" />} onClick={() => setOpen('new')}>New approval</Button></>} />
      {isLoading ? <Skeleton active paragraph={{ rows: 6 }} /> : error ? <Nothing title="The approvals could not be loaded" action={<Button onClick={() => void refetch()}>Try again</Button>}>{error.message}</Nothing> : (
        <DataTable<ApprovalProcess> className="pg-rows" opens={{ run: setOpen }} rowKey="id" dataSource={data} pagination={false} cards={['on', 'who']} locale={{ emptyText: <Nothing title="No approvals" /> }} columns={[
          { title: 'Approval', key: 'name', width: '28%', render: (_, p) => <b>{p.name}</b> },
          { title: 'Record type', key: 'type', render: (_, p) => words.typeName(p.object) },
          { title: 'Approvers', key: 'who', render: (_, p) => (p.body?.steps ?? []).map((s) => who(p, s.approver)).join(', then ') },
          ...origin,
          { title: 'Changed', key: 'changed', render: (_, p) => formatDate(p.updated_at) },
          { title: 'On', key: 'on', render: (_, p) => (p.fixed ? <Status tone="none">Always on</Status> : <Switch size="small" checked={p.enabled} loading={busy === p.id} aria-label={`${p.name} is on`} onChange={(on) => void toggle(p, on)} />) },
        ]} />
      )}
      {open && <ProcessPanel process={open === 'new' ? null : open} onClose={() => setOpen(null)} />}
    </Page>
  );
}
