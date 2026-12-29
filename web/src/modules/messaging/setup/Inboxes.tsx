// Team inboxes: who works them, their email address, reply target, own hours and the reply outside of them. Precedent: the inbox settings of Front.
import { App, Button, Checkbox, Drawer, Form, Input, InputNumber, Select } from 'antd';
import { useState } from 'react';
import { ApiError } from '../../../lib/api';
import { useMeta } from '../../../lib/meta';
import { useDeleteRecord, useSaveRecord } from '../../../lib/records';
import { DataTable } from '../../../platform/DataTable';
import { PicklistInput, UserInput } from '../../../platform/FieldInput';
import { Choose, searchBox } from '../../../ui/Choose';
import { Notice, Status, Section } from '../../../ui/Page';
import { act } from '../../cards/data';
import { errorText, type OfficeHours, type Queue, type Settings, useBootstrap, useRefreshMessaging } from '../data';
import { hoursWords } from './data';
import { HoursInput } from './HoursInput';

const span = (m: number) => (m >= 60 ? `${Math.round((m / 60) * 10) / 10} h` : `${m} min`);
type Values = Partial<Queue> & { own_hours: 'agency' | 'own' };

/** What a role that manages an inbox changes; the rest needs the setup permission. */
const MANAGED = ['description', 'member_ids', 'categories', 'first_response_minutes', 'next_response_minutes', 'email_signature', 'office_hours', 'after_hours_template_id'];
const ACCESS = [{ value: 'view', label: 'Read only' }, { value: 'reply', label: 'Read and reply' }, { value: 'manage', label: 'Read, reply and manage' }, { value: 'none', label: 'No access' }];
function InboxForm({ queue: q, agency, onClose }: { queue: Queue | null; agency: { settings: Settings }; onClose: () => void }) {
  const { message, modal } = App.useApp(); const { can } = useMeta(); const { data: boot } = useBootstrap(); const refresh = useRefreshMessaging(); const save = useSaveRecord('message_queue'); const remove = useDeleteRecord('message_queue');
  const limited = !can('message_queue.edit');
  const [form] = Form.useForm<Values>(); const [dirty, setDirty] = useState(false); const [problem, setProblem] = useState<string | null>(null); const which = Form.useWatch('own_hours', form); const own = (which ?? (q?.office_hours ? 'own' : 'agency')) === 'own';
  // Sharing out by itself was taken away; an inbox that still does it keeps it until somebody changes it.
  const shares = q?.assignment_method && q.assignment_method !== 'manual'; const agencyHours = hoursWords(agency.settings.officeHours);
  const replies = (boot?.templates ?? []).filter((t) => t.approved && t.scope !== 'personal' && t.purpose === 'operational' && !t.variant_of_id && ['any', 'sms', 'email', 'secure'].includes(t.channel));
  const close = () => { if (dirty) modal.confirm({ title: 'Discard changes?', okText: 'Discard', cancelText: 'Keep editing', onOk: onClose }); else onClose(); };
  const submit = async ({ own_hours, ...v }: Values) => {
    setProblem(null); const values = { ...Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x === undefined || x === '' ? null : x])), office_hours: own_hours === 'own' ? v.office_hours ?? null : null, ...(q ? {} : { assignment_method: 'manual' }) };
    try { if (limited) await act('manage_team_inbox', { id: q!.id, ...Object.fromEntries(MANAGED.filter((k) => k in values).map((k) => [k, values[k as keyof typeof values]])) }); else await save.mutateAsync({ id: q?.id, values }); message.success(q ? 'Team inbox saved' : 'Team inbox created'); void refresh(); onClose(); }
    catch (e) { const known = e instanceof ApiError ? e.fields.filter((f) => f.path in form.getFieldsValue(true)) : []; if (known.length) { form.setFields(known.map((f) => ({ name: f.path as never, errors: [f.message] }))); form.scrollToField(known[0]!.path); } else setProblem(errorText(e, 'The inbox could not be saved.')); }
  };
  const erase = () => modal.confirm({ title: `Delete ${q!.name}?`, content: 'Its conversations stay in Unassigned.', okText: 'Delete', okButtonProps: { danger: true }, onOk: async () => { try { await remove.mutateAsync(q!.id); void refresh(); onClose(); } catch (e) { setProblem(errorText(e)); } } });
  return (
    <Drawer open size={640} className="ss-form-drawer" title={q ? q.name : 'New team inbox'} onClose={close} footer={<div className="ss-drawer-footer">{q && !q.is_default && can('message_queue.delete') && <Button danger type="text" className="msg-foot-left" onClick={erase}>Delete</Button>}<Button onClick={close}>Cancel</Button><Button type="primary" loading={save.isPending} onClick={() => form.submit()}>{q ? 'Save inbox' : 'Create inbox'}</Button></div>}>
      <Notice of={[problem && { tone: 'bad', title: problem }]} />
      <Form form={form} layout="vertical" requiredMark="optional" initialValues={{ active: true, member_ids: [], ...q, own_hours: q?.office_hours ? 'own' : 'agency' }} onValuesChange={() => setDirty(true)} onFinish={(v) => void submit(v)} scrollToFirstError>
        <Form.Item name="name" label="Name" rules={[{ required: true, whitespace: true, message: 'Name is required.' }]}><Input maxLength={80} disabled={limited} /></Form.Item>
        <Form.Item name="description" label="Description"><Input maxLength={300} /></Form.Item>
        <Form.Item name="member_ids" label="Staff"><UserInput multiple /></Form.Item>
        {(boot?.roles.length ?? 0) > 0 && <Section title="Access by role">
          <div className="msg-role-access">{boot!.roles.map((r) => <Form.Item key={r.key} name={['role_access', r.key]} label={r.name} layout="horizontal" colon={false}><Select allowClear placeholder="As the role allows" options={ACCESS} /></Form.Item>)}</div>
        </Section>}
        <Form.Item name="categories" label="Categories"><PicklistInput picklist="conversation_category" multiple /></Form.Item>
        {shares && !limited && <><Form.Item name="assignment_method" label="New conversations go to"><Choose options={[{ value: q.assignment_method!, label: q.assignment_method === 'round_robin' ? 'Round robin' : 'Least busy' }, { value: 'manual', label: 'Manual assignment' }]} /></Form.Item><Form.Item name="max_open_per_person" label="Most open conversations for one person"><InputNumber min={1} max={500} precision={0} /></Form.Item></>}
        {!limited && <><Form.Item name="email_address" label="Email address" extra="Email to this address comes here, and replies leave from it." rules={[{ type: 'email', message: 'Enter an email address such as care@example.org.' }]}><Input maxLength={120} /></Form.Item>
        <Form.Item name="from_name" label="Sender name" extra="If blank, the agency’s name is used."><Input maxLength={60} /></Form.Item></>}
        <Form.Item name="first_response_minutes" label="First reply within"><InputNumber min={1} max={43200} precision={0} suffix="minutes" className="msg-form-select" placeholder={agency.settings.responseTargetMinutes ? String(agency.settings.responseTargetMinutes) : 'No target'} /></Form.Item>
        <Form.Item name="next_response_minutes" label="Later replies within" extra="If blank, uses the first-reply target."><InputNumber min={1} max={43200} precision={0} suffix="minutes" className="msg-form-select" /></Form.Item>
        <Form.Item name="email_signature" label="Email signature" extra="Used on email from this inbox instead of the writer’s own."><Input.TextArea maxLength={1000} autoSize={{ minRows: 2, maxRows: 6 }} /></Form.Item>
        <Form.Item name="own_hours" label="Hours" required rules={[{ required: true, message: 'Choose the hours.' }]}><Choose options={[{ value: 'agency', label: 'Same as the agency', note: agencyHours ?? 'Always open' }, { value: 'own', label: 'Own hours' }]} /></Form.Item>
        {own && <Form.Item name="office_hours" label="Own hours" rules={[{ validator: (_, h: OfficeHours | null) => (!h ? Promise.reject(new Error('Choose at least one open day.')) : Object.values(h).some((d) => d && d.to <= d.from) ? Promise.reject(new Error('Closing time must be after opening time.')) : Promise.resolve()) }]} required><HoursInput /></Form.Item>}
        {(own || agencyHours) && <Form.Item name="after_hours_template_id" label="Reply when closed" extra="Sent once per closed period. Only approved templates."><Select allowClear placeholder="No reply" showSearch={searchBox(replies.length)} options={replies.map((t) => ({ value: t.id, label: t.name }))} notFoundContent="No approved template" /></Form.Item>}
        {!limited && <Form.Item name="is_default" valuePropName="checked"><Checkbox disabled={Boolean(q?.is_default)}>Default inbox</Checkbox></Form.Item>}
        {!limited && !q?.is_default && <Form.Item name="active" valuePropName="checked"><Checkbox>In use</Checkbox></Form.Item>}
      </Form>
    </Drawer>
  );
}

export function Inboxes({ data, adding, onAdded }: { data: { settings: Settings }; adding: boolean; onAdded: () => void }) {
  const { can, personName } = useMeta(); const { data: boot } = useBootstrap(); const [open, setOpen] = useState<Queue | null>(null); const edit = can('message_queue.edit');
  return (
    <>
      <DataTable<Queue> className="pg-rows" opens={edit || boot?.queues.some((q) => q.manages) ? { run: setOpen } : null} rowKey="id" pagination={false} dataSource={(boot?.queues ?? []).filter((q) => edit || q.manages || can('setup.customize'))} loading={!boot} scroll={{ x: 'max-content' }} cards={['Staff', 'Reply within', 'Hours']} locale={{ emptyText: 'No team inboxes' }} columns={[
        { title: 'Name', dataIndex: 'name', render: (v: string, q) => <span className="msg-inline"><strong>{v}</strong>{q.is_default && <Status tone="none">Default</Status>}{q.active === false && <Status tone="none">Not in use</Status>}</span> },
        { title: 'Staff', dataIndex: 'member_ids', render: (v: string[] | null) => (v?.length ? v.map((u) => personName(u)).join(', ') : 'None') },
        { title: 'Email address', dataIndex: 'email_address', render: (v: string | null) => v ?? 'None' },
        { title: 'Reply within', dataIndex: 'first_response_minutes', render: (v: number | null) => { const m = v ?? data.settings.responseTargetMinutes; return m ? span(m) : 'No target'; } },
        { title: 'Hours', render: (_, q) => hoursWords(q.office_hours) ?? hoursWords(data.settings.officeHours) ?? 'Always open' },
        { title: 'Reply when closed', render: (_, q) => { const t = boot?.templates.find((x) => x.id === q.after_hours_template_id); return t?.name ?? 'No reply'; } },
      ]} />
      {(open || adding) && <InboxForm key={open?.id ?? 'new'} queue={open} agency={data} onClose={() => { setOpen(null); onAdded(); }} />}
    </>
  );
}
