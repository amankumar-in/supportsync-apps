// Drawers and dialogs that add or change parts of a care plan: goals, actions, care team members, progress and the member's signature.
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, AutoComplete, Button, Checkbox, Collapse, Drawer, Form, Input, InputNumber, Modal, Radio, Select, Slider, Switch, Typography } from 'antd';
import { useEffect, useState, type ReactNode } from 'react';
import { useMeta } from '../../../lib/meta';
import type { RecordRow } from '../../../lib/types';
import { DateInput, LookupInput, PicklistInput, UserInput } from '../../../platform/FieldInput';
import { cPost, errorText } from '../api';
import { FREQUENCIES, OBJECTIVE_STATUS, queryRows, saveRow, type ActionRow, type GoalRow, type PlanRow, type PlanView, type TeamRow } from './data';

interface DrawerProps { open: boolean; onClose: () => void; onSaved: () => void }

function EditDrawer({ open, onClose, title, saving, onSave, children, saveText = 'Save' }: { open: boolean; onClose: () => void; title: string; saving: boolean; onSave: () => void; children: ReactNode; saveText?: string }) {
  return (
    <Drawer
      open={open} onClose={onClose} title={title} size={640} destroyOnHidden className="clp-drawer"
      footer={<div className="clp-drawer-foot"><Button onClick={onClose}>Cancel</Button><Button type="primary" loading={saving} onClick={onSave}>{saveText}</Button></div>}
    >
      {children}
    </Drawer>
  );
}

/** Runs a save, shows the server's message when it fails. */
function useSaver(onDone: () => void) {
  const { message } = App.useApp();
  const [saving, setSaving] = useState(false);
  const run = async (work: () => Promise<unknown>, done: string) => {
    setSaving(true);
    try { await work(); message.success(done); onDone(); }
    catch (e) { if (!(e && typeof e === 'object' && 'errorFields' in e)) message.error(errorText(e)); }
    finally { setSaving(false); }
  };
  return { saving, run };
}

// ----- Goal -----
export function GoalDrawer({ open, onClose, onSaved, plan, goal, defaults }: DrawerProps & { plan: PlanRow; goal?: GoalRow | null; defaults?: Partial<GoalRow> }) {
  const [form] = Form.useForm();
  const { saving, run } = useSaver(() => { onSaved(); onClose(); });
  const diagnoses = useQuery({
    queryKey: ['records', 'diagnosis', 'for-plan', plan.member_id], enabled: open,
    queryFn: () => queryRows<RecordRow>('diagnosis', { filters: [{ field: 'member_id', op: 'eq', value: plan.member_id }, { field: 'status', op: 'eq', value: 'active' }], pageSize: 100 }),
  });
  useEffect(() => {
    if (!open) return;
    form.resetFields();
    form.setFieldsValue(goal ? { ...goal, objectives: goal.objectives ?? [] } : { status: 'not_started', priority: 'normal', progress_pct: 0, objectives: [], core_services: [], ...defaults });
  }, [open, goal, defaults, form]);
  const save = () => run(async () => {
    const values = await form.validateFields();
    const objectives = ((values.objectives ?? []) as Array<{ text?: string }>).filter((o) => o?.text?.trim());
    await saveRow('care_plan_goal', goal?.id, { ...values, objectives, ...(goal ? {} : { care_plan_id: plan.id, member_id: plan.member_id, position: defaults?.position ?? null }) });
  }, goal ? 'Goal saved' : 'Goal added');
  return (
    <EditDrawer open={open} onClose={onClose} title={goal ? 'Change goal' : 'Add a goal'} saving={saving} onSave={() => void save()} saveText={goal ? 'Save goal' : 'Add goal'}>
      <Form form={form} layout="vertical" requiredMark="optional">
        <div className="clp-form-grid">
          <Form.Item name="domain" label="Area of need" rules={[{ required: true, message: 'Choose the area of need.' }]}><PicklistInput picklist="care_domain" /></Form.Item>
          <Form.Item name="priority" label="Priority"><PicklistInput picklist="priority" /></Form.Item>
        </div>
        <Form.Item name="problem" label="Need or problem" extra="What the assessment or the member identified."><Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} /></Form.Item>
        <Form.Item name="goal" label="Goal" rules={[{ required: true, whitespace: true, message: 'Write the goal.' }]} extra="One clear statement of what will be different."><Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} /></Form.Item>
        <Form.Item name="member_words" label="In the member’s own words" extra="Write what the member said. This is never filled in for you."><Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} autoComplete="off" /></Form.Item>
        <div className="clp-form-grid">
          <Form.Item name="start_date" label="Start"><DateInput /></Form.Item>
          <Form.Item name="target_date" label="Target date"><DateInput /></Form.Item>
          <Form.Item name="status" label="Status" rules={[{ required: true, message: 'Choose a status.' }]}><PicklistInput picklist="goal_status" /></Form.Item>
          <Form.Item name="progress_pct" label="Progress (%)"><InputNumber min={0} max={100} className="ss-full" /></Form.Item>
        </div>
        <Form.Item name="core_services" label="ECM core services this goal belongs to"><PicklistInput picklist="ecm_core_service" multiple /></Form.Item>
        <Form.Item name="diagnosis_id" label="Related problem or diagnosis" extra={diagnoses.data && !diagnoses.data.length ? 'No active problems are on the member’s health record yet.' : undefined}>
          <Select allowClear loading={diagnoses.isLoading} placeholder="Choose from the problem list" showSearch={{ optionFilterProp: 'label' }} options={(diagnoses.data ?? []).map((d) => ({ value: d.id, label: String(d._name ?? d.description ?? '') }))} />
        </Form.Item>

        <Typography.Title level={5} className="clp-form-title">Objectives</Typography.Title>
        <Typography.Paragraph type="secondary">Smaller measurable steps toward the goal.</Typography.Paragraph>
        <Form.List name="objectives">
          {(fields, { add, remove }) => (
            <div className="clp-list-edit">
              {fields.map((field, index) => (
                <div key={field.key} className="clp-list-card">
                  <div className="clp-list-card-head"><Typography.Text strong>Objective {index + 1}</Typography.Text><Button type="text" danger size="small" icon={<DeleteOutlined />} onClick={() => remove(field.name)}>Remove</Button></div>
                  <Form.Item name={[field.name, 'text']} label="What will happen" rules={[{ required: true, whitespace: true, message: 'Describe the objective, or remove it.' }]}><Input.TextArea autoSize={{ minRows: 1, maxRows: 5 }} /></Form.Item>
                  <div className="clp-form-grid">
                    <Form.Item name={[field.name, 'baseline']} label="Where things are now"><Input /></Form.Item>
                    <Form.Item name={[field.name, 'target']} label="Target"><Input /></Form.Item>
                    <Form.Item name={[field.name, 'measure']} label="How it is measured"><Input /></Form.Item>
                    <Form.Item name={[field.name, 'target_date']} label="By when"><DateInput /></Form.Item>
                    <Form.Item name={[field.name, 'status']} label="Status" initialValue="not_started"><Select options={OBJECTIVE_STATUS} /></Form.Item>
                  </div>
                </div>
              ))}
              <Button icon={<PlusOutlined />} onClick={() => add({ status: 'not_started' })}>Add an objective</Button>
            </div>
          )}
        </Form.List>

        <Collapse
          ghost className="clp-form-collapse"
          items={[
            {
              key: 'smart', label: 'SMART check (optional)', forceRender: true,
              children: (
                <>
                  <Form.Item name="specific" label="Specific: what exactly will happen"><Input.TextArea autoSize={{ minRows: 1, maxRows: 6 }} /></Form.Item>
                  <Form.Item name="measurable" label="Measurable: how we will know"><Input.TextArea autoSize={{ minRows: 1, maxRows: 6 }} /></Form.Item>
                  <Form.Item name="achievable" label="Achievable: why it is realistic"><Input.TextArea autoSize={{ minRows: 1, maxRows: 6 }} /></Form.Item>
                  <Form.Item name="relevant" label="Relevant: why it matters to the member"><Input.TextArea autoSize={{ minRows: 1, maxRows: 6 }} /></Form.Item>
                  <Form.Item name="time_bound" label="Time-bound: by when"><Input.TextArea autoSize={{ minRows: 1, maxRows: 6 }} /></Form.Item>
                </>
              ),
            },
            {
              key: 'context', label: 'Strengths and barriers for this goal', forceRender: true,
              children: (
                <>
                  <Form.Item name="strengths" label="Strengths"><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} /></Form.Item>
                  <Form.Item name="barriers" label="Barriers, and what will be done about each"><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} /></Form.Item>
                </>
              ),
            },
          ]}
        />
      </Form>
    </EditDrawer>
  );
}

// ----- Action -----
export function ActionDrawer({ open, onClose, onSaved, plan, goals, team, action, goalId, progressOnly }: DrawerProps & { plan: PlanRow; goals: GoalRow[]; team: TeamRow[]; action?: ActionRow | null; goalId?: string; progressOnly?: boolean }) {
  const [form] = Form.useForm();
  const type = Form.useWatch('responsible_type', form);
  const { saving, run } = useSaver(() => { onSaved(); onClose(); });
  useEffect(() => {
    if (!open) return;
    form.resetFields();
    form.setFieldsValue(action ?? { goal_id: goalId, responsible_type: 'staff', status: 'planned' });
  }, [open, action, goalId, form]);
  const save = () => run(async () => {
    const values = await form.validateFields();
    const body = progressOnly ? { status: values.status, completed_on: values.completed_on ?? null, notes: values.notes ?? null } : { ...values, ...(values.responsible_type === 'staff' ? { responsible_name: null } : { responsible_user_id: null }) };
    await saveRow('care_plan_intervention', action?.id, { ...body, ...(action ? {} : { care_plan_id: plan.id, member_id: plan.member_id }) });
  }, action ? 'Action saved' : 'Action added');
  const outside = team.filter((t) => t.active !== false);
  return (
    <EditDrawer open={open} onClose={onClose} title={progressOnly ? 'Update this action' : action ? 'Change action' : 'Add an action'} saving={saving} onSave={() => void save()} saveText={action ? 'Save action' : 'Add action'}>
      <Form form={form} layout="vertical" requiredMark="optional">
        {progressOnly && <Alert className="ss-gap-bottom" type="info" showIcon title="This plan is approved, so only the status and notes of an action can change. Start a new version to change anything else." />}
        <Form.Item name="goal_id" label="Goal" rules={[{ required: true, message: 'Choose the goal this action belongs to.' }]}>
          <Select disabled={progressOnly || Boolean(action)} options={goals.map((g) => ({ value: g.id, label: g.goal }))} />
        </Form.Item>
        <Form.Item name="description" label="What will be done" rules={[{ required: true, whitespace: true, message: 'Describe the action.' }]}><Input.TextArea disabled={progressOnly} autoSize={{ minRows: 2, maxRows: 8 }} /></Form.Item>
        <Form.Item name="responsible_type" label="Who is responsible" rules={[{ required: true }]}><PicklistInput picklist="responsible_type" disabled={progressOnly} /></Form.Item>
        {type === 'staff'
          ? <Form.Item name="responsible_user_id" label="Staff member" extra="With a due date, this becomes a task on their list when the plan is approved."><UserInput disabled={progressOnly} /></Form.Item>
          : (
            <>
              <Form.Item name="responsible_name" label={type === 'member' ? 'Name (leave empty for the member)' : 'Name'}><Input disabled={progressOnly} autoComplete="off" /></Form.Item>
              {type !== 'member' && outside.length > 0 && <Form.Item name="care_team_member_id" label="Care team member"><Select allowClear disabled={progressOnly} options={outside.map((t) => ({ value: t.id, label: `${t.name} (${t.role})` }))} onChange={(id) => { const found = outside.find((t) => t.id === id); if (found && !form.getFieldValue('responsible_name')) form.setFieldValue('responsible_name', found.name); }} /></Form.Item>}
            </>
          )}
        <div className="clp-form-grid">
          <Form.Item name="frequency" label="How often"><AutoComplete disabled={progressOnly} options={FREQUENCIES.map((value) => ({ value }))} placeholder="For example Weekly" /></Form.Item>
          <Form.Item name="status" label="Status" rules={[{ required: true }]}><PicklistInput picklist="intervention_status" /></Form.Item>
          <Form.Item name="start_date" label="Start"><DateInput disabled={progressOnly} /></Form.Item>
          <Form.Item name="due_date" label="Due"><DateInput disabled={progressOnly} /></Form.Item>
          <Form.Item name="completed_on" label="Done on"><DateInput /></Form.Item>
        </div>
        <Form.Item name="notes" label="Notes"><Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} /></Form.Item>
      </Form>
    </EditDrawer>
  );
}

// ----- Care team -----
export function TeamDrawer({ open, onClose, onSaved, plan, person }: DrawerProps & { plan: PlanRow; person?: TeamRow | null }) {
  const [form] = Form.useForm();
  const { meta } = useMeta();
  const kind = Form.useWatch('kind', form);
  const basis = Form.useWatch('sharing_basis', form);
  const { saving, run } = useSaver(() => { onSaved(); onClose(); });
  const consents = useQuery({
    queryKey: ['records', 'consent', 'for-plan', plan.member_id], enabled: open,
    queryFn: () => queryRows<RecordRow>('consent', { filters: [{ field: 'member_id', op: 'eq', value: plan.member_id }], pageSize: 100 }),
  });
  useEffect(() => {
    if (!open) return;
    form.resetFields();
    form.setFieldsValue(person ?? { kind: 'outside', sharing_basis: 'none', active: true });
  }, [open, person, form]);
  const save = () => run(async () => {
    const values = await form.validateFields();
    await saveRow('care_team_member', person?.id, { ...values, ...(person ? {} : { member_id: plan.member_id, episode_id: plan.episode_id }) });
  }, person ? 'Care team member saved' : 'Care team member added');
  return (
    <EditDrawer open={open} onClose={onClose} title={person ? 'Change care team member' : 'Add a care team member'} saving={saving} onSave={() => void save()}>
      <Form form={form} layout="vertical" requiredMark="optional">
        <Form.Item name="kind" label="Type" rules={[{ required: true }]}>
          <Radio.Group optionType="button" options={[{ value: 'internal', label: 'Our staff' }, { value: 'outside', label: 'Outside provider or supporter' }]} onChange={(e) => { if (e.target.value === 'internal' && form.getFieldValue('sharing_basis') === 'none') form.setFieldValue('sharing_basis', 'treatment'); }} />
        </Form.Item>
        {kind === 'internal' && (
          <Form.Item name="user_id" label="Staff member" rules={[{ required: true, message: 'Choose the staff member.' }]}>
            <UserInput onChange={(id) => { const found = meta.people.find((p) => p.id === id); if (found) form.setFieldValue('name', found.name); }} />
          </Form.Item>
        )}
        <div className="clp-form-grid">
          <Form.Item name="name" label="Name" rules={[{ required: true, whitespace: true, message: 'Enter the name.' }]}><Input autoComplete="off" /></Form.Item>
          <Form.Item name="role" label="Role" rules={[{ required: true, message: 'Choose the role.' }]}><PicklistInput picklist="care_team_role" /></Form.Item>
        </div>
        {kind !== 'internal' && (
          <div className="clp-form-grid">
            <Form.Item name="organization_id" label="Organization (from your list)"><LookupInput object="organization" initialLabel={person?._labels?.organization_id} /></Form.Item>
            <Form.Item name="organization_name" label="Or type the organization’s name"><Input autoComplete="off" /></Form.Item>
            <Form.Item name="npi" label="NPI" rules={[{ pattern: /^\d{10}$/, message: 'An NPI has 10 digits.' }]}><Input inputMode="numeric" autoComplete="off" /></Form.Item>
          </div>
        )}
        <div className="clp-form-grid">
          <Form.Item name="phone" label="Phone"><Input inputMode="tel" autoComplete="off" placeholder="(805) 555-0100" /></Form.Item>
          <Form.Item name="fax" label="Fax"><Input inputMode="tel" autoComplete="off" /></Form.Item>
          <Form.Item name="email" label="Email" rules={[{ type: 'email', message: 'Enter a valid email address.' }]}><Input type="email" autoComplete="off" /></Form.Item>
        </div>
        <Typography.Title level={5} className="clp-form-title">Sharing information with this person</Typography.Title>
        <Form.Item name="sharing_basis" label="Basis for sharing" rules={[{ required: true }]}><PicklistInput picklist="sharing_basis" /></Form.Item>
        {basis === 'none' && <Alert className="ss-gap-bottom" type="warning" showIcon title="Nothing may be shared with this person until a basis is recorded." />}
        {(basis === 'ascmi' || basis === 'release') && (
          <Form.Item name="consent_id" label="Consent or release it rests on" extra={consents.data && !consents.data.length ? 'No consents are on file for this member yet.' : undefined}>
            <Select allowClear loading={consents.isLoading} options={(consents.data ?? []).map((c) => ({ value: c.id, label: `${String(c._name ?? '')} (${String(c.status ?? '').replace(/_/g, ' ')})` }))} />
          </Form.Item>
        )}
        <Form.Item name="sharing_note" label="What may be shared"><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} placeholder="For example: appointment dates and housing status only" /></Form.Item>
        <div className="clp-form-grid">
          <Form.Item name="start_date" label="From"><DateInput /></Form.Item>
          <Form.Item name="end_date" label="Until"><DateInput /></Form.Item>
          <Form.Item name="is_primary" label="Main contact for this role" valuePropName="checked"><Switch checkedChildren="Yes" unCheckedChildren="No" /></Form.Item>
          <Form.Item name="active" label="Active" valuePropName="checked"><Switch checkedChildren="Yes" unCheckedChildren="No" /></Form.Item>
        </div>
        <Form.Item name="notes" label="Notes"><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} /></Form.Item>
      </Form>
    </EditDrawer>
  );
}

// ----- Goal progress -----
export function ProgressModal({ goal, onClose, onSaved }: { goal: GoalRow | null; onClose: () => void; onSaved: () => void }) {
  const [form] = Form.useForm();
  const { saving, run } = useSaver(() => { onSaved(); onClose(); });
  useEffect(() => { if (goal) { form.resetFields(); form.setFieldsValue({ progress_pct: goal.progress_pct ?? 0, status: goal.status, note: '' }); } }, [goal, form]);
  const save = () => run(async () => {
    const values = await form.validateFields();
    await cPost(`/goals/${goal!.id}/progress`, { progress_pct: values.progress_pct, status: values.status, note: values.note?.trim() || null });
  }, 'Progress recorded');
  return (
    <Modal open={Boolean(goal)} onCancel={onClose} title="Record progress on this goal" okText="Record progress" confirmLoading={saving} onOk={() => void save()} destroyOnHidden>
      <Typography.Paragraph strong>{goal?.goal}</Typography.Paragraph>
      <Form form={form} layout="vertical" requiredMark="optional">
        <Form.Item name="progress_pct" label="How far along (%)"><Slider min={0} max={100} step={5} marks={{ 0: '0', 25: '25', 50: '50', 75: '75', 100: '100' }} /></Form.Item>
        <Form.Item name="status" label="Status"><PicklistInput picklist="goal_status" /></Form.Item>
        <Form.Item name="note" label="What happened" rules={[{ required: true, whitespace: true, message: 'Say what happened since the last update.' }]}><Input.TextArea autoSize={{ minRows: 3, maxRows: 8 }} /></Form.Item>
      </Form>
    </Modal>
  );
}

// ----- Member signature -----
export function SignatureModal({ open, onClose, onSaved, planId }: DrawerProps & { planId: string }) {
  const [form] = Form.useForm();
  const declined = Form.useWatch('declined', form);
  const { saving, run } = useSaver(() => { onSaved(); onClose(); });
  useEffect(() => { if (open) form.resetFields(); }, [open, form]);
  const save = () => run(async () => {
    const values = await form.validateFields();
    await cPost<PlanView>(`/care-plans/${planId}/member-signature`, values.declined ? { declined: true, note: values.note?.trim() || null } : { signerName: values.signerName.trim(), relationship: values.relationship ?? null, method: values.method, note: values.note?.trim() || null });
  }, 'Recorded');
  return (
    <Modal open={open} onCancel={onClose} title="Member’s signature on the plan" okText={declined ? 'Record that they declined' : 'Record the signature'} confirmLoading={saving} onOk={() => void save()} destroyOnHidden>
      <Typography.Paragraph type="secondary">Record a signature only after the member or their representative has signed. The name is typed by you from the signed copy; it is never filled in for you. This is separate from the supervisor’s approval.</Typography.Paragraph>
      <Form form={form} layout="vertical" requiredMark="optional" initialValues={{ declined: false }}>
        <Form.Item name="declined" valuePropName="checked"><Checkbox>The member chose not to sign</Checkbox></Form.Item>
        {!declined && (
          <>
            <Form.Item name="signerName" label="Full name of the person who signed" rules={[{ required: true, whitespace: true, message: 'Type the name of the person who signed.' }]}><Input autoComplete="off" /></Form.Item>
            <Form.Item name="relationship" label="Relationship to the member" extra="Leave empty when the member signed for themself."><PicklistInput picklist="relationship" /></Form.Item>
            <Form.Item name="method" label="How it was signed" rules={[{ required: true, message: 'Choose how it was signed.' }]}><PicklistInput picklist="consent_method" /></Form.Item>
          </>
        )}
        <Form.Item name="note" label={declined ? 'Reason or note' : 'Note'}><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} /></Form.Item>
      </Form>
    </Modal>
  );
}
