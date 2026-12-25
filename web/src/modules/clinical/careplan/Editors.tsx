// Drawers and dialogs that add or change parts of a care plan: goals, actions, care team members, progress and the member's signature.
import { DeleteOutlined, PlusOutlined, UploadOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Checkbox, Collapse, Drawer, Form, Input, InputNumber, Modal, Radio, Select, Slider, Switch, Typography, Upload } from 'antd';
import { useEffect, useState, type ReactNode } from 'react';
import dayjs from 'dayjs';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import type { RecordRow } from '../../../lib/types';
import { DateInput, ListWords, LookupInput, PicklistInput, UserInput } from '../../../platform/FieldInput';
import { cPost, errorText } from '../api';
import { uploadFile } from '../../documents/api';
import { Choose, searchBox } from '../../../ui/Choose';
import { act } from '../../cards/data';
import { OBJECTIVE_STATUS, queryRows, saveRow, type ActionRow, type Finding, type GoalRow, type PlanRow, type PlanView, type TeamRow } from './data';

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
export function GoalDrawer({ open, onClose, onSaved, plan, goal, defaults, ecm }: DrawerProps & { ecm: boolean; plan: PlanRow; goal?: GoalRow | null; defaults?: Partial<GoalRow> }) {
  const [form] = Form.useForm();
  const { saving, run } = useSaver(() => { onSaved(); onClose(); });
  const diagnoses = useQuery({
    queryKey: ['records', 'diagnosis', 'for-plan', plan.member_id], enabled: open,
    queryFn: () => queryRows<RecordRow>('diagnosis', { filters: [{ field: 'member_id', op: 'eq', value: plan.member_id }, { field: 'status', op: 'eq', value: 'active' }], pageSize: 100 }),
  });
  const findings = useQuery({ queryKey: ['assessment-findings', plan.episode_id], enabled: open, queryFn: async () => (await act<{ findings: Finding[] }>('assessment_findings', { episode_id: plan.episode_id })).findings });
  useEffect(() => {
    if (!open) return;
    form.resetFields();
    form.setFieldsValue(goal ? { ...goal, objectives: goal.objectives ?? [] } : { status: 'not_started', need_status: 'open', priority: 'normal', progress_pct: 0, objectives: [], core_services: [], ...defaults });
  }, [open, goal, defaults, form]);
  const save = () => run(async () => {
    const values = await form.validateFields();
    const objectives = ((values.objectives ?? []) as Array<{ text?: string }>).filter((o) => o?.text?.trim());
    await saveRow('care_plan_goal', goal?.id, { ...values, objectives, ...(goal ? {} : { care_plan_id: plan.id, member_id: plan.member_id, position: defaults?.position ?? null }) });
  }, goal ? 'Goal saved' : 'Goal added');
  return (
    <EditDrawer open={open} onClose={onClose} title={goal ? 'Edit goal' : 'Add goal'} saving={saving} onSave={() => void save()} saveText={goal ? 'Save goal' : 'Add goal'}>
      <Form form={form} layout="vertical" requiredMark="optional">
        <div className="clp-form-grid">
          <Form.Item name="domain" label="Care domain" rules={[{ required: true, message: 'Care domain is required.' }]}><PicklistInput picklist="care_domain" /></Form.Item>
          <Form.Item name="priority" label="Priority"><PicklistInput picklist="priority" /></Form.Item>
        </div>
        <Form.Item name="problem" label="Problem"><Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} /></Form.Item>
        <Form.Item name="goal" label="Goal" rules={[{ required: true, whitespace: true, message: 'Goal is required.' }]}><Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} /></Form.Item>
        <Form.Item name="member_words" label="Member’s words" rules={ecm ? [{ required: true, whitespace: true, message: 'Member’s words are required.' }] : []}><Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} autoComplete="off" /></Form.Item>
        <div className="clp-form-grid">
          <Form.Item name="start_date" label="Start"><DateInput /></Form.Item>
          <Form.Item name="target_date" label="Target date"><DateInput /></Form.Item>
          <Form.Item name="status" label="Status" rules={[{ required: true, message: 'Status is required.' }]}><PicklistInput picklist="goal_status" /></Form.Item>
          <Form.Item name="progress_pct" label="Progress (%)"><InputNumber min={0} max={100} className="ss-full" /></Form.Item>
        </div>
        {(ecm || (goal?.core_services ?? []).length > 0) && <Form.Item name="core_services" label="ECM core services"><PicklistInput picklist="ecm_core_service" multiple /></Form.Item>}
        <div className="clp-form-grid"><Form.Item name="owner_id" label="Responsible for the goal"><UserInput /></Form.Item><Form.Item name="need_status" label="Need status"><PicklistInput picklist="need_status" /></Form.Item></div>
        {findings.data && findings.data.length > 0 && <Form.Item name="found_in" label="Assessment finding" rules={ecm ? [{ required: true, message: 'Found in the assessment is required.' }] : []} getValueProps={(v: Finding[] | null) => ({ value: (v ?? []).map((f) => f.label) })} getValueFromEvent={(v: string[]) => v.map((l) => findings.data!.find((f) => f.label === l) ?? (goal?.found_in ?? []).find((f) => f.label === l)).filter(Boolean)}><Select mode="multiple" allowClear placeholder="Select" showSearch={searchBox(findings.data.length)} options={findings.data.map((f) => ({ value: f.label, label: f.label }))} /></Form.Item>}
        <Form.Item name="diagnosis_id" label="Diagnosis">
          <Select allowClear loading={diagnoses.isLoading} placeholder="Select diagnosis" showSearch={{ optionFilterProp: 'label' }} options={(diagnoses.data ?? []).map((d) => ({ value: d.id, label: String(d._name ?? d.description ?? '') }))} />
        </Form.Item>

        <Typography.Title level={5} className="clp-form-title">Objectives</Typography.Title>
        <Form.List name="objectives">
          {(fields, { add, remove }) => (
            <div className="clp-list-edit">
              {fields.map((field, index) => (
                <div key={field.key} className="clp-list-card">
                  <div className="clp-list-card-head"><Typography.Text strong>Objective {index + 1}</Typography.Text><Button type="text" danger size="small" icon={<DeleteOutlined />} onClick={() => remove(field.name)}>Remove</Button></div>
                  <Form.Item name={[field.name, 'text']} label="Objective" rules={[{ required: true, whitespace: true, message: 'Objective is required.' }]}><Input.TextArea autoSize={{ minRows: 1, maxRows: 5 }} /></Form.Item>
                  <div className="clp-form-grid">
                    <Form.Item name={[field.name, 'baseline']} label="Baseline"><Input /></Form.Item>
                    <Form.Item name={[field.name, 'target']} label="Target"><Input /></Form.Item>
                    <Form.Item name={[field.name, 'measure']} label="Measure"><Input /></Form.Item>
                    <Form.Item name={[field.name, 'target_date']} label="Target date"><DateInput /></Form.Item>
                    <Form.Item name={[field.name, 'status']} label="Status" initialValue="not_started"><Select options={OBJECTIVE_STATUS} /></Form.Item>
                  </div>
                </div>
              ))}
              <Button icon={<PlusOutlined />} onClick={() => add({ status: 'not_started' })}>Add objective</Button>
            </div>
          )}
        </Form.List>

        <Collapse
          ghost className="clp-form-collapse"
          items={[
            {
              key: 'smart', label: 'SMART criteria', forceRender: true,
              children: (
                <>
                  <Form.Item name="specific" label="Specific"><Input.TextArea autoSize={{ minRows: 1, maxRows: 6 }} /></Form.Item>
                  <Form.Item name="measurable" label="Measurable"><Input.TextArea autoSize={{ minRows: 1, maxRows: 6 }} /></Form.Item>
                  <Form.Item name="achievable" label="Achievable"><Input.TextArea autoSize={{ minRows: 1, maxRows: 6 }} /></Form.Item>
                  <Form.Item name="relevant" label="Relevant"><Input.TextArea autoSize={{ minRows: 1, maxRows: 6 }} /></Form.Item>
                  <Form.Item name="time_bound" label="Time-bound"><Input.TextArea autoSize={{ minRows: 1, maxRows: 6 }} /></Form.Item>
                </>
              ),
            },
            {
              key: 'context', label: 'Strengths and barriers', forceRender: true,
              children: (
                <>
                  <Form.Item name="strengths" label="Strengths"><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} /></Form.Item>
                  <Form.Item name="barriers" label="Barriers"><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} /></Form.Item>
                  <Form.List name="barrier_plans">{(rows, { add, remove }) => <div className="clp-list-edit">{rows.map((r) => (
                    <div key={r.key} className="clp-list-card"><div className="clp-list-card-head"><Typography.Text strong>Barrier {r.name + 1}</Typography.Text><Button type="text" danger size="small" icon={<DeleteOutlined />} onClick={() => remove(r.name)}>Remove</Button></div>
                      <Form.Item name={[r.name, 'barrier']} label="Barrier" rules={[{ required: true, whitespace: true, message: 'Barrier is required.' }]}><Input maxLength={300} /></Form.Item><Form.Item name={[r.name, 'plan']} label="Plan to address it"><Input.TextArea maxLength={1000} autoSize={{ minRows: 1, maxRows: 4 }} /></Form.Item></div>))}
                    <Button icon={<PlusOutlined />} onClick={() => add({})}>Add barrier with a plan</Button></div>}</Form.List>
                </>
              ),
            },
          ]}
        />
      </Form>
    </EditDrawer>
  );
}

// ----- Intervention -----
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
    <EditDrawer open={open} onClose={onClose} title={progressOnly ? 'Update action' : action ? 'Edit action' : 'Add action'} saving={saving} onSave={() => void save()} saveText={action ? 'Save action' : 'Add action'}>
      <Form form={form} layout="vertical" requiredMark="optional">
        {progressOnly ? <p className="pl-about-it"><b>{action?.description}</b><span>The plan is approved, so only its progress can change.</span></p> : <>
        <Form.Item name="goal_id" label="Goal" rules={[{ required: true, message: 'Goal is required.' }]}>
          <Select disabled={Boolean(action)} options={goals.map((g) => ({ value: g.id, label: g.goal }))} />
        </Form.Item>
        <Form.Item name="description" label="Action" rules={[{ required: true, whitespace: true, message: 'Action is required.' }]}><Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} /></Form.Item>
        <Form.Item name="responsible_type" label="Responsible party" rules={[{ required: true }]}><PicklistInput picklist="responsible_type" /></Form.Item>
        {type === 'staff'
          ? <Form.Item name="responsible_user_id" label="Staff member"><UserInput /></Form.Item>
          : (
            <>
              <Form.Item name="responsible_name" label={type === 'member' ? 'Name' : 'Name'}><Input autoComplete="off" /></Form.Item>
              {type !== 'member' && outside.length > 0 && <Form.Item name="care_team_member_id" label="Care team member"><Select allowClear options={outside.map((t) => ({ value: t.id, label: `${t.name} (${t.role})` }))} onChange={(id) => { const found = outside.find((t) => t.id === id); if (found && !form.getFieldValue('responsible_name')) form.setFieldValue('responsible_name', found.name); }} /></Form.Item>}
            </>
          )}
        <div className="clp-form-grid">
          <Form.Item name="service_type" label="Service type"><PicklistInput picklist="action_service_type" /></Form.Item>
          <Form.Item name="frequency" label="Frequency"><ListWords picklist="action_frequency" /></Form.Item>
          <Form.Item name="duration" label="Duration"><ListWords picklist="action_duration" /></Form.Item>
          <Form.Item name="start_date" label="Start"><DateInput /></Form.Item>
          <Form.Item name="due_date" label="Due"><DateInput /></Form.Item>
        </div></>}
        <div className="clp-form-grid">
          <Form.Item name="status" label="Status" rules={[{ required: true }]}><PicklistInput picklist="intervention_status" /></Form.Item>
          <Form.Item name="completed_on" label="Completed on"><DateInput /></Form.Item>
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
    <EditDrawer open={open} onClose={onClose} title={person ? 'Edit care team member' : 'Add care team member'} saving={saving} onSave={() => void save()} saveText={person ? 'Save member' : 'Add to care team'}>
      <Form form={form} layout="vertical" requiredMark="optional">
        <Form.Item name="kind" label="Type" rules={[{ required: true }]}>
          <Radio.Group optionType="button" options={[{ value: 'internal', label: 'Agency staff' }, { value: 'outside', label: 'External provider or support' }]} onChange={(e) => { if (e.target.value === 'internal' && form.getFieldValue('sharing_basis') === 'none') form.setFieldValue('sharing_basis', 'treatment'); }} />
        </Form.Item>
        {kind === 'internal' && (
          <Form.Item name="user_id" label="Staff member" rules={[{ required: true, message: 'Staff member is required.' }]}>
            <UserInput onChange={(id) => { const found = meta.people.find((p) => p.id === id); if (found) form.setFieldValue('name', found.name); }} />
          </Form.Item>
        )}
        <div className="clp-form-grid">
          <Form.Item name="name" label="Name" rules={[{ required: true, whitespace: true, message: 'Name is required.' }]}><Input autoComplete="off" /></Form.Item>
          <Form.Item name="role" label="Role" rules={[{ required: true, message: 'Role is required.' }]}><PicklistInput picklist="care_team_role" /></Form.Item>
        </div>
        {kind !== 'internal' && (
          <div className="clp-form-grid">
            <Form.Item name="organization_id" label="Organization"><LookupInput object="organization" initialLabel={person?._labels?.organization_id} /></Form.Item>
            <Form.Item name="organization_name" label="Organization name"><Input autoComplete="off" /></Form.Item>
            <Form.Item name="npi" label="NPI" rules={[{ pattern: /^\d{10}$/, message: 'Enter a 10-digit NPI.' }]}><Input inputMode="numeric" autoComplete="off" /></Form.Item>
          </div>
        )}
        <div className="clp-form-grid">
          <Form.Item name="phone" label="Phone"><Input inputMode="tel" autoComplete="off" /></Form.Item>
          <Form.Item name="fax" label="Fax"><Input inputMode="tel" autoComplete="off" /></Form.Item>
          <Form.Item name="email" label="Email" rules={[{ type: 'email', message: 'Enter a valid email address.' }]}><Input type="email" autoComplete="off" /></Form.Item>
        </div>
        <Typography.Title level={5} className="clp-form-title">Information sharing</Typography.Title>
        <Form.Item name="sharing_basis" label="Sharing basis" rules={[{ required: true }]}><PicklistInput picklist="sharing_basis" /></Form.Item>
        {basis === 'none' && <Alert className="ss-gap-bottom" type="warning" showIcon title="Sharing basis is required before any information is shared." />}
        {(basis === 'ascmi' || basis === 'release') && (
          <Form.Item name="consent_id" label="Consent">
            <Select allowClear loading={consents.isLoading} options={(consents.data ?? []).map((c) => ({ value: c.id, label: `${String(c._name ?? '')} (${String(c.status ?? '').replace(/_/g, ' ')})` }))} />
          </Form.Item>
        )}
        <Form.Item name="sharing_note" label="Sharing note"><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} /></Form.Item>
        <div className="clp-form-grid">
          <Form.Item name="start_date" label="From"><DateInput /></Form.Item>
          <Form.Item name="end_date" label="Until"><DateInput /></Form.Item>
          <Form.Item name="is_primary" label="Primary for role" valuePropName="checked"><Switch checkedChildren="Yes" unCheckedChildren="No" /></Form.Item>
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
    <Modal open={Boolean(goal)} onCancel={onClose} title="Record progress" okText="Record progress" confirmLoading={saving} onOk={() => void save()} destroyOnHidden>
      <Typography.Paragraph strong>{goal?.goal}</Typography.Paragraph>
      <Form form={form} layout="vertical" requiredMark="optional">
        <Form.Item name="progress_pct" label="Progress (%)" className="pl-slide"><Slider min={0} max={100} step={5} marks={{ 0: '0', 25: '25', 50: '50', 75: '75', 100: '100' }} /></Form.Item>
        <Form.Item name="status" label="Status"><PicklistInput picklist="goal_status" /></Form.Item>
        <Form.Item name="note" label="Progress note" rules={[{ required: true, whitespace: true, message: 'Progress note is required.' }]}><Input.TextArea autoSize={{ minRows: 3, maxRows: 8 }} /></Form.Item>
      </Form>
    </Modal>
  );
}

// ----- Member signature -----
export function SignatureModal({ open, onClose, onSaved, planId, member, memberId }: DrawerProps & { planId: string; member: string | null; memberId: string }) {
  const [form] = Form.useForm(); const { can } = useMeta(); const { message } = App.useApp(); const [scan, setScan] = useState<{ id: string; name: string } | null>(null); const [uploading, setUploading] = useState(false); const method = Form.useWatch('method', form);
  const upload = async (file: File) => {
    setUploading(true);
    try { const r = await uploadFile('/api/documents/upload', file, { object: 'member', record_id: memberId, on_duplicate: 'keep_both' }, () => undefined).done; const doc = r.results?.find((x) => x.document)?.document; if (!doc) throw new Error(r.results?.[0]?.message ?? 'Scan not saved.'); setScan({ id: doc.id, name: doc.name }); }
    catch (e) { void message.error(errorText(e)); } finally { setUploading(false); }
  };
  const declined = Form.useWatch('declined', form);
  const { saving, run } = useSaver(() => { onSaved(); onClose(); });
  useEffect(() => { if (open) { form.resetFields(); setScan(null); } }, [open, form]);
  const save = () => run(async () => {
    const values = await form.validateFields();
    await cPost<PlanView>(`/care-plans/${planId}/member-signature`, values.declined ? { declined: true, reason: values.reason, note: values.note?.trim() || null } : { signerName: values.signerName.trim(), relationship: values.relationship ?? null, method: values.method, signedOn: values.signedOn, fileId: values.method === 'written' ? scan?.id ?? null : null, note: values.note?.trim() || null });
  }, 'Recorded');
  return (
    <Modal open={open} onCancel={onClose} title="Record paper or spoken signature" okText={declined ? 'Save reason' : 'Record signature'} confirmLoading={saving} onOk={() => void save()} destroyOnHidden>
      <Form form={form} layout="vertical" requiredMark="optional" initialValues={{ declined: false, signerName: member ?? undefined }}>
        <Form.Item name="declined" valuePropName="checked"><Checkbox>The member does not sign</Checkbox></Form.Item>
        {declined && <Form.Item name="reason" label="Reason" rules={[{ required: true, message: 'Reason is required.' }]}><PicklistInput picklist="signature_decline_reason" /></Form.Item>}
        {!declined && (
          <>
            <Form.Item name="signerName" label="Signer name" rules={[{ required: true, whitespace: true, message: 'Signer name is required.' }]}><Input autoComplete="off" /></Form.Item>
            <Form.Item name="relationship" label="Relationship to member"><PicklistInput picklist="relationship" /></Form.Item>
            <Form.Item name="method" label="Signature method" rules={[{ required: true, message: 'Signature method is required.' }]}><Choose options={[{ value: 'written', label: 'On paper' }, { value: 'verbal', label: 'Spoken' }]} /></Form.Item>
            <Form.Item name="signedOn" label="Date signed" rules={[{ required: true, message: 'Date signed is required.' }]}><DateInput what="Date signed" max="today" /></Form.Item>
            {method === 'written' && can('document.create') && <Form.Item label="Scan of the signed paper"><Upload accept=".pdf,.jpg,.jpeg,.png" maxCount={1} showUploadList={false} beforeUpload={(f) => { void upload(f as File); return false; }}><Button icon={<UploadOutlined />} loading={uploading}>{scan ? `Uploaded: ${scan.name}` : 'Upload scan'}</Button></Upload></Form.Item>}
          </>
        )}
        <Form.Item name="note" label="Note"><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} /></Form.Item>
      </Form>
    </Modal>
  );
}

// ----- Plan dates -----
/** A plan that starts long before the member was enrolled is most often a slip of the year. */
const FAR_DAYS = 30;
export const startsFarBefore = (start: string | null | undefined, enrolled: string | null | undefined): boolean => Boolean(start && enrolled) && dayjs(enrolled).diff(dayjs(start), 'day') > FAR_DAYS;
export const askStart = (modal: ReturnType<typeof App.useApp>['modal'], start: string, enrolled: string): Promise<boolean> => new Promise((yes) => { modal.confirm({ title: `Start this plan on ${formatDate(start)}?`, content: `The member was enrolled on ${formatDate(enrolled)}.`, okText: 'Keep this date', cancelText: 'Change date', onOk: () => yes(true), onCancel: () => yes(false) }); });

export function DatesModal({ open, onClose, plan, enrolled, dated, run }: { open: boolean; onClose: () => void; plan: PlanRow; enrolled: string | null; /** Goals, objectives or actions have dates. */ dated: boolean; run: (work: () => Promise<unknown>, done?: string) => Promise<boolean> }) {
  const { modal } = App.useApp(); const [form] = Form.useForm(); const start = Form.useWatch('start_date', form) as string | null | undefined; const changed = Boolean(start && plan.start_date && start !== plan.start_date);
  const save = async () => { const v = await form.validateFields(); if (enrolled && changed && startsFarBefore(v.start_date, enrolled) && !(await askStart(modal, v.start_date, enrolled))) return; if (await run(() => act('set_care_plan_dates', { care_plan_id: plan.id, start_date: v.start_date, review_cycle_months: v.review_cycle_months ?? null, move_dates: changed && dated && v.move_dates !== false }), 'Saved')) onClose(); };
  return (
    <Modal open={open} onCancel={onClose} title="Plan start and review cycle" okText="Save" onOk={() => void save()} destroyOnHidden>
      <Form form={form} layout="vertical" requiredMark="optional" initialValues={{ start_date: plan.start_date, review_cycle_months: plan.review_cycle_months, move_dates: true }}>
        <Form.Item name="start_date" label="Plan start" rules={[{ required: true, message: 'Plan start is required.' }]}><DateInput /></Form.Item>
        {changed && dated && <Form.Item name="move_dates" valuePropName="checked"><Checkbox>Move the dates of goals, objectives and actions by the same number of days</Checkbox></Form.Item>}
        <Form.Item name="review_cycle_months" label="Review every (months)" rules={[{ type: 'number', min: 1, max: 36, message: 'Enter a number from 1 to 36.' }]}><InputNumber min={1} max={36} className="ss-full" /></Form.Item>
      </Form>
    </Modal>
  );
}
