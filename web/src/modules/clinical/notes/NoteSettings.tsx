// The agency's own rules for notes: when they are due and frozen, what each note type starts with and requires, which templates
// staff may use and who approved them, and who co-signs for whom. Precedent: the documentation setup of behavioral health records.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Drawer, Form, InputNumber, Modal, Select, Skeleton, Space, Switch } from 'antd';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { api } from '../../../lib/api';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { useRecords } from '../../../lib/records';
import type { RecordRow } from '../../../lib/types';
import { DataTable } from '../../../platform/DataTable';
import { RecordForm } from '../../../platform/RecordForm';
import { PartTabs } from '../../../platform/Views';
import { Choose, searchBox } from '../../../ui/Choose';
import { Head, MoreActions, Nothing, Page, Section, Status } from '../../../ui/Page';
import { act } from '../../cards/data';
import { cPatch, errorText, useClinicalSettings, useRefreshClinical } from '../api';
import { usePickLabel } from '../shared';
import { Icon } from '../../../ui/Icon';
import { AskAdmin } from '../../../platform/denied';
import '../../../styles/notes.css';

interface Values {
  noteSignDueHours: number; noteLateEntryHours: number; noteFreezeDays: number | null; cosignDays: number | null; cosignRoles: string[]; cosignNoteTypes: string[]; signWithoutPlan: 'warn' | 'block' | 'off';
  templatesNeedApproval: boolean; logNoteTimes: boolean; requireNoteTimes: boolean; skipNoteStartScreen: boolean; riskTaskLevel: string | null;
}
const KEYS = ['noteSignDueHours', 'noteLateEntryHours', 'noteFreezeDays', 'cosignDays', 'cosignRoles', 'cosignNoteTypes', 'signWithoutPlan', 'templatesNeedApproval', 'logNoteTimes', 'requireNoteTimes', 'skipNoteStartScreen', 'riskTaskLevel'] as const;
const failed = (retry: () => void) => <Nothing title="Could not load" action={<Button onClick={retry}>Try again</Button>} />;

function General({ values, form, onSaved }: { values: Values; form: ReturnType<typeof Form.useForm<Values>>[0]; onSaved: () => void }) {
  const { picklist } = useMeta(); const { message } = App.useApp(); const logs = Form.useWatch('logNoteTimes', form) ?? values.logNoteTimes;
  const roles = (useQuery({ queryKey: ['setup-roles'], queryFn: () => api<{ roles: Array<{ key: string; name: string }> }>('/api/setup/roles') }).data?.roles ?? []).filter((r) => r.key !== 'trainee').map((r) => ({ value: r.key, label: r.name }));
  const save = async (v: Values) => {
    try { await cPatch('/settings', { ...v, cosignRoles: ['trainee', ...v.cosignRoles], cosignDays: v.cosignDays ?? null, noteFreezeDays: v.noteFreezeDays ?? null, riskTaskLevel: v.riskTaskLevel || null }); void message.success('Settings saved'); onSaved(); } catch (e) { void message.error(errorText(e)); }
  };
  const types = (picklist('note_type')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }));
  const onOff = (name: keyof Values, label: string, extra?: string) => <Form.Item name={name} label={label} valuePropName="checked" required extra={extra}><Switch aria-label={label} /></Form.Item>;
  return (
    <Form form={form} layout="vertical" className="pg-asks" initialValues={{ ...values, cosignRoles: values.cosignRoles.filter((r) => r !== 'trainee'), riskTaskLevel: values.riskTaskLevel ?? '' }} onFinish={(v) => void save(v)} scrollToFirstError>
      <Section title="Signing">
        <Form.Item name="noteSignDueHours" label="Sign notes within" rules={[{ required: true, message: 'Sign notes within is required.' }]}><InputNumber min={1} max={2160} precision={0} suffix="hours" className="ss-full" /></Form.Item>
        <Form.Item name="noteLateEntryHours" label="Late entry after" rules={[{ required: true, message: 'Late entry after is required.' }]}><InputNumber min={1} max={720} precision={0} suffix="hours" className="ss-full" /></Form.Item>
        <Form.Item name="noteFreezeDays" label="Freeze unsigned notes after" extra="Leave blank to never freeze."><InputNumber min={1} max={365} precision={0} suffix="days" className="ss-full" /></Form.Item>
        <Form.Item name="signWithoutPlan" label="Signing without an active care plan" rules={[{ required: true }]}><Choose options={[{ value: 'warn', label: 'Warn' }, { value: 'block', label: 'Not allowed' }, { value: 'off', label: 'Allowed' }]} /></Form.Item>
      </Section>
      <Section title="Time and start">
      {onOff('logNoteTimes', 'Log start and end time')}
      {logs && onOff('requireNoteTimes', 'Require start and end time to sign', 'Ask your health plan whether it requires this.')}
      {onOff('skipNoteStartScreen', 'Skip the start screen when the member and note type are known')}
      {onOff('templatesNeedApproval', 'Note templates need approval before staff use them', 'An administrator approves each version under Templates.')}
      </Section>
      <Section title="Risk">
      <Form.Item name="riskTaskLevel" label="Risk level that opens an urgent task" extra="Your clinical lead decides this level."><Select options={[{ value: '', label: 'Not set' }, { value: 'low', label: 'Low' }, { value: 'moderate', label: 'Moderate' }, { value: 'high', label: 'High' }, { value: 'imminent', label: 'Imminent' }]} /></Form.Item>
      </Section>
      <Section title="Co-signature">
      <Form.Item name="cosignRoles" label="Roles that need a co-signature" extra="Trainees always need one."><Select mode="multiple" showSearch={searchBox(roles.length)} options={roles} /></Form.Item>
      <Form.Item name="cosignNoteTypes" label="Note types that need a co-signature"><Select mode="multiple" showSearch={searchBox(types.length)} options={types} /></Form.Item>
      <Form.Item name="cosignDays" label="Remind the co-signer after" extra="An administrator is notified after twice as long. Leave blank for no reminders."><InputNumber min={1} max={90} precision={0} suffix="days" className="ss-full" /></Form.Item>
      </Section>
    </Form>
  );
}

function NoteTypes({ adding, onAdd, onClose }: { adding: boolean; onAdd: () => void; onClose: () => void }) {
  const label = usePickLabel(); const [editing, setEditing] = useState<RecordRow | null>(null);
  const rules = useRecords('note_type_rule', { pageSize: 200, sort: [{ field: 'note_type', dir: 'asc' }] });
  const rows = rules.data?.records ?? [];
  const yes = (v: unknown) => (v === 'yes' ? 'Yes' : v === 'no' ? 'No' : 'Not set');
  if (rules.error) return failed(() => void rules.refetch());
  return (
    <>
      {!rules.isLoading && !rows.length ? <Nothing sign="note" title="No note type rules" action={<Button type="primary" icon={<Icon name="plus" />} onClick={onAdd}>New rule</Button>}>A rule sets the template, codes, billing, and required items of a note type.</Nothing> : (
        <DataTable<RecordRow> opens={{ run: setEditing }} rowKey="id" size="middle" loading={rules.isLoading} pagination={false} dataSource={rows} scroll={{ x: 'max-content' }} cards={['Template', 'Billable']}
          columns={[
            { title: 'Note type', key: 'type', render: (_, r) => <div className="nt-name"><strong>{r.note_type ? label('note_type', r.note_type) : 'Every type'}</strong><span>{[r._labels?.program_id, r._labels?.payer_id].filter(Boolean).join(' · ')}</span></div> },
            { title: 'Template', key: 'template', render: (_, r) => r._labels?.template_form_id ?? 'Not set' },
            { title: 'Code', key: 'code', render: (_, r) => String(r.service_code ?? 'Not set') },
            { title: 'Billable', key: 'billable', render: (_, r) => yes(r.billable) },
            { title: 'Times required', key: 'times', render: (_, r) => yes(r.require_times) },
          ]} />
      )}
      {(adding || editing) && <RecordForm object="note_type_rule" open record={editing ?? undefined} title={editing ? 'Edit rule' : 'New rule'} onClose={() => { setEditing(null); onClose(); }} />}
    </>
  );
}

function Templates() {
  const [open, setOpen] = useState<RecordRow | null>(null); const { message } = App.useApp(); const client = useQueryClient();
  const q = useRecords('form_definition', { filters: [{ field: 'category', op: 'eq', value: 'note_template' }, { field: 'status', op: 'eq', value: 'published' }], pageSize: 200, sort: [{ field: 'name', dir: 'asc' }] });
  const rows = q.data?.records ?? [];
  const refresh = async () => { await client.invalidateQueries({ queryKey: ['records'] }); await client.invalidateQueries({ queryKey: ['clinical'] }); };
  const approved = (r: RecordRow) => Number(r.approved_version ?? 0) === Number(r.published_version);
  const approve = async (r: RecordRow) => { try { await act('approve_note_template', { form_id: r.id }); await refresh(); void message.success('Template approved'); } catch (e) { void message.error(errorText(e)); } };
  if (q.error) return failed(() => void q.refetch());
  return (
    <>
      <section className="pg-sheet" aria-label="Templates">
      {rows.some((r) => !approved(r)) && <p className="l-quiet ss-gap-bottom">Staff can use a template after it is approved.</p>}
      <DataTable<RecordRow> once opens={{ run: setOpen }} rowKey="id" size="middle" loading={q.isLoading} pagination={false} dataSource={rows} scroll={{ x: 'max-content' }} cards={['Status']}
        columns={[
          { title: 'Template', key: 'name', render: (_, r) => <strong>{String(r.name)}</strong> },
          ...(rows.some((r) => !r.standard) ? [{ title: 'Made by', key: 'made', render: (_: unknown, r: RecordRow) => (r.standard ? 'Built in' : 'Your agency') }] : []),
          { title: 'Approved by', key: 'by', render: (_, r) => (approved(r) ? `${r._labels?.approved_by ?? ''}, ${formatDate(r.approved_at)}` : '') },
          { title: 'Status', key: 'status', render: (_, r) => (approved(r) ? <Status tone="good">Approved</Status> : <Status tone="warn">Not approved</Status>) },
          { title: '', key: 'actions', width: 160, align: 'right', render: (_, r) => <span className="l-flex l-mid l-g8 nt-acts">{!approved(r) && <Button size="small" onClick={() => void approve(r)}>Approve</Button>}<MoreActions items={[{ key: 'assign', label: 'Assign', onClick: () => setOpen(r) }]} /></span> },
        ]} />
      </section>
      {open && <Assign template={open} onClose={() => setOpen(null)} onSaved={refresh} />}
    </>
  );
}

function Assign({ template, onClose, onSaved }: { template: RecordRow; onClose: () => void; onSaved: () => Promise<void> }) {
  const { picklist } = useMeta(); const { message } = App.useApp(); const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const navigate = useNavigate();
  const programs = useRecords('program', { pageSize: 100 }); const visits = useRecords('appointment_type', { pageSize: 200 });
  const types = (picklist('note_type')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }));
  const save = async (v: Record<string, unknown>) => {
    setBusy(true);
    try { await api(`/api/o/form_definition/${template.id}`, { method: 'PATCH', json: { note_types: v.note_types ?? [], program_id: v.program_id ?? null, appointment_type_ids: v.appointment_type_ids ?? [], credentials: v.credentials ?? [], copy_forward: Boolean(v.copy_forward) } }); await onSaved(); void message.success('Template saved'); onClose(); } catch (e) { void message.error(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <Drawer open onClose={onClose} size={640} rootClassName="ss-form-drawer" title={String(template.name)} extra={<Button onClick={() => void navigate(`/setup/forms/${template.id}`)}>Edit template</Button>}
      footer={<Space className="ss-modal-actions"><Button onClick={onClose}>Cancel</Button><Button type="primary" loading={busy} onClick={() => form.submit()}>Save template</Button></Space>}>
      <Form form={form} layout="vertical" onFinish={(v) => void save(v)} initialValues={{ note_types: template.note_types ?? [], program_id: template.program_id ?? undefined, appointment_type_ids: template.appointment_type_ids ?? [], credentials: template.credentials ?? [], copy_forward: template.copy_forward === true }}>
        <Form.Item name="note_types" label="Note types"><Select mode="multiple" placeholder="Every type" showSearch={searchBox(types.length)} options={types} /></Form.Item>
        <Form.Item name="program_id" label="Program"><Select allowClear placeholder="Every program" options={(programs.data?.records ?? []).map((p) => ({ value: p.id, label: p._name }))} /></Form.Item>
        <Form.Item name="appointment_type_ids" label="Appointment types"><Select mode="multiple" placeholder="Every type" options={(visits.data?.records ?? []).map((p) => ({ value: p.id, label: p._name }))} /></Form.Item>
        <Form.Item name="credentials" label="Staff credentials"><Select mode="tags" open={false} suffix={null} placeholder="Everyone" tokenSeparators={[',']} /></Form.Item>
        <Form.Item name="copy_forward" label="Copy forward from the last note" valuePropName="checked" required><Switch aria-label="Copy forward from the last note" /></Form.Item>
      </Form>
    </Drawer>
  );
}

function StaffCosign() {
  const { meta } = useMeta(); const settings = useClinicalSettings(); const refresh = useRefreshClinical(); const { message } = App.useApp();
  const [open, setOpen] = useState<{ id: string; name: string } | null>(null); const [form] = Form.useForm(); const [busy, setBusy] = useState(false);
  const all = ((settings.data?.settings as unknown as { cosignStaff?: Record<string, { required: boolean; cosignerId: string | null }> })?.cosignStaff) ?? {};
  const people = meta.people.filter((p) => p.status === 'active');
  const nameOf = (id: string | null | undefined) => people.find((p) => p.id === id)?.name;
  const save = async (v: { required: string; cosigner_id?: string }) => {
    setBusy(true);
    try { await act('set_staff_cosign', { user_id: open!.id, required: v.required === 'yes', cosigner_id: v.cosigner_id ?? null }); refresh(); void message.success('Co-signature saved'); setOpen(null); } catch (e) { void message.error(errorText(e)); } finally { setBusy(false); }
  };
  if (settings.error) return failed(() => void settings.refetch());
  return (
    <>
      <p className="l-quiet">Choose whose notes need a second signature, and who signs them. Without a named co-signer, the supervisor signs.</p>
      <DataTable<{ id: string; name: string }> once opens={{ run: setOpen }} rowKey="id" size="middle" loading={settings.isLoading} pagination={{ pageSize: 50, hideOnSinglePage: true }} dataSource={people} cards={['Co-signature']}
        columns={[
          { title: 'Staff member', key: 'name', render: (_, p) => <strong>{p.name}</strong> },
          { title: 'Co-signature', key: 'required', render: (_, p) => <>{all[p.id]?.required ? 'Always' : 'Optional'}{nameOf(all[p.id]?.cosignerId) && <span className="on-phone">, by {nameOf(all[p.id]?.cosignerId)}</span>}</> },
          { title: 'Co-signer', key: 'who', render: (_, p) => nameOf(all[p.id]?.cosignerId) ?? 'Supervisor' },
        ]} />
      {open && (
        <Modal open title={`Co-signature for ${open.name}`} okText="Save co-signature" confirmLoading={busy} onCancel={() => setOpen(null)} onOk={() => form.submit()} destroyOnHidden>
          <Form form={form} layout="vertical" preserve={false} onFinish={(v) => void save(v)} initialValues={{ required: all[open.id]?.required ? 'yes' : 'no', cosigner_id: all[open.id]?.cosignerId ?? undefined }}>
            <Form.Item name="required" label="Co-signature" rules={[{ required: true }]}><Choose options={[{ value: 'no', label: 'Optional' }, { value: 'yes', label: 'Always' }]} /></Form.Item>
            <Form.Item name="cosigner_id" label="Co-signer"><Select allowClear placeholder="Supervisor" showSearch={searchBox(people.length)} options={people.filter((p) => p.id !== open.id).map((p) => ({ value: p.id, label: p.name }))} /></Form.Item>
          </Form>
        </Modal>
      )}
    </>
  );
}

export function NoteSettings() {
  const { can } = useMeta(); const [params, setParams] = useSearchParams(); const navigate = useNavigate(); const { message } = App.useApp();
  const q = useClinicalSettings(); const refresh = useRefreshClinical(); const client = useQueryClient();
  const [form] = Form.useForm<Values>(); const [adding, setAdding] = useState(false);
  const tab = params.get('tab') ?? 'general';
  const back = { to: '/notes', label: 'Notes' };
  if (!can('setup.customize')) return <Page cards parts className="is-setup"><Head title="Note settings" back={back} /><Nothing title="Access denied">Only someone who sets up the agency changes these. <AskAdmin /></Nothing></Page>;
  const all = q.data?.settings as unknown as Record<string, unknown> | undefined;
  const values = all ? Object.fromEntries(KEYS.map((k) => [k, all[k] ?? null])) as unknown as Values : null;
  const approveAll = async () => {
    try { const r = await act<{ approved: number }>('approve_shipped_templates', {}); await client.invalidateQueries({ queryKey: ['records'] }); await client.invalidateQueries({ queryKey: ['clinical'] }); void message.success(r.approved === 1 ? '1 template approved' : `${r.approved} templates approved`); } catch (e) { void message.error(errorText(e)); }
  };
  const tabs = [
    { key: 'general', label: 'General', children: q.error ? failed(() => void q.refetch()) : values ? <General values={values} form={form} onSaved={refresh} /> : <Skeleton active /> },
    { key: 'types', label: 'Note types', children: <NoteTypes adding={adding} onAdd={() => setAdding(true)} onClose={() => setAdding(false)} /> },
    { key: 'templates', label: 'Templates', children: <Templates /> },
    ...(can('setup.users') ? [{ key: 'cosign', label: 'Staff co-signature', children: <StaffCosign /> }] : []),
  ];
  return (
    <Page cards parts className="is-setup">
      <Head title="Note settings" back={back} save={tab === 'general' && <Button type="primary" disabled={!values} onClick={() => form.submit()}>Save</Button>} actions={tab === 'types' ? <><MoreActions items={[{ key: 'types', label: 'Edit note types', onClick: () => void navigate('/setup/lists/note_type') }]} /><Button type="primary" icon={<Icon name="plus" />} onClick={() => setAdding(true)}>New rule</Button></>
        : tab === 'templates' ? <><MoreActions items={[{ key: 'all', label: 'Approve all shipped templates', onClick: () => void approveAll() }]} /><Button type="primary" icon={<Icon name="plus" />} onClick={() => void navigate('/setup/forms')}>New template</Button></> : null} />
      <PartTabs activeKey={tab} onChange={(key) => setParams(key === 'general' ? {} : { tab: key }, { replace: true })} destroyOnHidden items={tabs} />
    </Page>
  );
}
