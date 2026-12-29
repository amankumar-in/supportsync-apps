// The agency's texting numbers: which team each one belongs to, its carrier registration, and whether texts from it are free to the member.
// Precedent: the phone numbers of a business texting console (one row for each number with its registration state).
import { App, Button, Checkbox, Drawer, Form, Input, Select } from 'antd';
import { useState } from 'react';
import { ApiError } from '../../../lib/api';
import { formatPhone } from '../../../lib/format';
import { DataTable } from '../../../platform/DataTable';
import { Choose, searchBox } from '../../../ui/Choose';
import { Nothing, Notice, Status } from '../../../ui/Page';
import { act } from '../../cards/data';
import { errorText, useBootstrap } from '../data';
import type { SettingsData, TextNumber } from './data';

const REGISTRATION: Record<TextNumber['registration'], [string, 'good' | 'warn' | 'bad' | 'none']> = { approved: ['Approved', 'good'], pending: ['Pending', 'warn'], not_started: ['Not started', 'none'], rejected: ['Rejected', 'bad'] };
const FREE: Record<TextNumber['free_to_member'], string> = { yes: 'Yes', no: 'No', unknown: 'Not confirmed' };
interface Shared { data: SettingsData; onSaved: () => Promise<unknown>; said: (text: string) => void }

function NumberForm({ number: n, data, onSaved, said, onClose }: Shared & { number: TextNumber | null; onClose: () => void }) {
  const { modal } = App.useApp(); const { data: boot } = useBootstrap(); const [form] = Form.useForm<Partial<TextNumber>>(); const [dirty, setDirty] = useState(false); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const free = Form.useWatch('free_to_member', form) ?? n?.free_to_member; const inboxes = (boot?.queues ?? []).filter((q) => q.active !== false || q.id === n?.queue_id); const onlyMain = !data.numbers.length || n?.is_main === true;
  const close = () => { if (dirty) modal.confirm({ title: 'Discard changes?', okText: 'Discard', cancelText: 'Keep editing', onOk: onClose }); else onClose(); };
  const submit = async (v: Partial<TextNumber>) => {
    setBusy(true); setProblem(null);
    try { await act('save_text_number', { ...v, id: n?.id ?? null, queue_id: v.queue_id ?? null, free_proof: v.free_to_member === 'yes' ? v.free_proof : null, is_main: onlyMain || v.is_main === true }); said(n ? 'Number saved' : 'Number added'); await onSaved(); onClose(); }
    catch (e) { const known = e instanceof ApiError ? e.fields.filter((f) => f.path in form.getFieldsValue(true) || f.path === 'free_proof') : []; if (known.length) { form.setFields(known.map((f) => ({ name: f.path as never, errors: [f.message] }))); form.scrollToField(known[0]!.path); } else setProblem(errorText(e, 'The number could not be saved.')); } finally { setBusy(false); }
  };
  const retire = () => modal.confirm({ title: `Stop using ${n!.label}?`, content: 'You’ll no longer receive texts at this number. Its conversations stay.', okText: 'Stop using', okButtonProps: { danger: true }, onOk: async () => { try { await act('retire_text_number', { id: n!.id }); said('Number no longer in use'); await onSaved(); onClose(); } catch (e) { setProblem(errorText(e)); } } });
  return (
    <Drawer open size={560} className="ss-form-drawer" title={n ? n.label : 'New number'} onClose={close} footer={<div className="ss-drawer-footer">{n && <Button danger type="text" className="msg-foot-left" onClick={retire}>Stop using</Button>}<Button onClick={close}>Cancel</Button><Button type="primary" loading={busy} onClick={() => form.submit()}>{n ? 'Save number' : 'Add number'}</Button></div>}>
      <Notice of={[problem && { tone: 'bad', title: problem }]} />
      <Form form={form} layout="vertical" requiredMark="optional" initialValues={n ? { ...n, address: formatPhone(n.address) } : { registration: 'not_started', free_to_member: 'unknown', answers_keywords: false, is_main: false }} onValuesChange={() => setDirty(true)} onFinish={(v) => void submit(v)} scrollToFirstError>
        <Form.Item name="label" label="Name" rules={[{ required: true, whitespace: true, message: 'Name is required.' }]}><Input maxLength={60} /></Form.Item>
        <Form.Item name="address" label="Phone number" rules={[{ required: true, whitespace: true, message: 'Phone number is required.' }]}><Input maxLength={30} inputMode="tel" placeholder="(805) 555-0100" /></Form.Item>
        <Form.Item name="queue_id" label="Team inbox" extra="Texts to this number come here."><Select allowClear placeholder="By the assignment rules" showSearch={searchBox(inboxes.length)} options={inboxes.map((q) => ({ value: q.id, label: q.name }))} /></Form.Item>
        <Form.Item name="registration" label="Carrier registration" required><Choose options={(Object.keys(REGISTRATION) as Array<TextNumber['registration']>).map((value) => ({ value, label: REGISTRATION[value][0] }))} /></Form.Item>
        <Form.Item name="free_to_member" label="Free to the member" required extra="Texts sent without a written agreement must be free to the member."><Choose options={(Object.keys(FREE) as Array<TextNumber['free_to_member']>).map((value) => ({ value, label: FREE[value] }))} /></Form.Item>
        {free === 'yes' && <Form.Item name="free_proof" label="Contract clause" rules={[{ required: true, whitespace: true, message: 'Contract clause is required.' }]}><Input maxLength={300} /></Form.Item>}
        <Form.Item name="answers_keywords" valuePropName="checked"><Checkbox>The provider answers STOP, START and HELP itself</Checkbox></Form.Item>
        {!onlyMain && <Form.Item name="is_main" valuePropName="checked" extra="Texts are sent from the main number unless the person wrote to another one."><Checkbox>Main number</Checkbox></Form.Item>}
      </Form>
    </Drawer>
  );
}

export function Numbers({ data, adding, onAdded, onAdd, onSaved, said }: Shared & { adding: boolean; onAdded: () => void; onAdd?: () => void }) {
  const { data: boot } = useBootstrap(); const [open, setOpen] = useState<TextNumber | null>(null); const inbox = (id: string | null) => (id ? boot?.queues.find((q) => q.id === id)?.name ?? 'Not in use' : 'By the assignment rules');
  const costs = data.numbers.filter((n) => n.free_to_member !== 'yes'); const waits = data.numbers.filter((n) => n.registration !== 'approved');
  return (
    <>
      <Notice of={[data.numbers.length > 0 && waits.length > 0 && { tone: 'warn', title: 'Carriers may refuse texts from an unregistered number', why: `Not approved: ${waits.map((n) => n.label).join(', ')}.` }, costs.length > 0 && { tone: 'info', title: 'Members without a written agreement get no texts from a number that may cost them', why: `Not free to the member: ${costs.map((n) => n.label).join(', ')}.` }]} />
      <DataTable<TextNumber> className="pg-rows" opens={data.canManage ? { run: setOpen } : null} rowKey="id" pagination={false} dataSource={data.numbers} scroll={{ x: 'max-content' }} cards={['Phone number', 'Team inbox', 'Registration', 'Free to the member']} locale={{ emptyText: <Nothing sign="phone" title="No texting numbers" action={onAdd && <Button type="primary" onClick={onAdd}>Add number</Button>}>Members get texts from the numbers added here.</Nothing> }} columns={[
        { title: 'Name', dataIndex: 'label', render: (v: string, n) => <span className="msg-inline"><strong>{v}</strong>{n.is_main && <Status tone="none">Main</Status>}</span> },
        { title: 'Phone number', dataIndex: 'address', render: (v: string, n) => <span>{formatPhone(v)}{n.toll_free ? ', toll-free' : ''}</span> },
        { title: 'Team inbox', dataIndex: 'queue_id', render: inbox },
        { title: 'Registration', dataIndex: 'registration', render: (v: TextNumber['registration']) => <Status tone={REGISTRATION[v][1]}>{REGISTRATION[v][0]}</Status> },
        { title: 'Free to the member', dataIndex: 'free_to_member', render: (v: TextNumber['free_to_member']) => FREE[v] },
      ]} />
      {(open || adding) && <NumberForm key={open?.id ?? 'new'} number={open} data={data} onSaved={onSaved} said={said} onClose={() => { setOpen(null); onAdded(); }} />}
    </>
  );
}
