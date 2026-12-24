// Placing a lab, imaging, equipment or service order. Precedent: athenahealth order entry (search or an order set, diagnoses,
// where it goes).
import { useQuery } from '@tanstack/react-query';
import { App, Button, Checkbox, Drawer, Form, Input, InputNumber, Select, Skeleton, Space } from 'antd';
import { useState } from 'react';
import { api } from '../../lib/api';
import { agencyToday } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { DateInput, LookupInput, PicklistInput, UserInput } from '../../platform/FieldInput';
import { searchBox } from '../../ui/Choose';
import { Notice } from '../../ui/Page';
import { problem } from './parts';
import type { Item, Person } from './types';

interface Orderable extends Item { id: string; type: string; fasting: boolean | null; questions: string | null; due_days: number | null }
interface Data { prescribers: Person[]; items: Orderable[]; sets: Array<{ id: string; name: string; type: string; item_ids: string[] | null; reason: string | null }>; episodes: Array<{ id: string; number: string; program: string | null; care_manager_id: string | null }>; diagnoses: Array<{ id: string; code: string | null; description: string }> }
const need = (label: string) => [{ required: true, message: `${label} is required.` }];
export interface OrderStart { type?: string; names?: string[]; reason?: string; monitoring_id?: string | null }

export function OrderDrawer({ member, start = {}, onClose, onSaved }: { member?: { id: string; name: string }; start?: OrderStart; onClose: () => void; onSaved: (r: RecordRow) => void }) {
  const { meta } = useMeta(); const { modal } = App.useApp(); const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [dirty, setDirty] = useState(false); const [org, setOrg] = useState<string | null>(null); const [failed, setFailed] = useState<string | null>(null); const v = (Form.useWatch([], form) ?? {}) as Record<string, unknown>;
  const memberId = (member?.id ?? v.member_id) as string | undefined; const q = useQuery({ queryKey: ['orders', 'form', memberId], queryFn: () => api<Data>(`/api/orders/form${memberId ? `?member_id=${memberId}` : ''}`), placeholderData: (old) => old }); const d = q.data;
  const type = (v.type as string | undefined) ?? start.type ?? 'lab'; const names = (v.items as string[] | undefined) ?? []; const catalog = (d?.items ?? []).filter((i) => i.type === type); const known = names.flatMap((n) => catalog.find((c) => c.name === n) ?? []); const questions = [...new Set(known.flatMap((k) => (k.questions ?? '').split('\n').map((x) => x.trim()).filter(Boolean)))]; const result = ['lab', 'imaging', 'point_of_care'].includes(type);
  const changed = (x: Record<string, unknown>) => { setDirty(true); if ('type' in x) form.setFieldsValue({ items: [], set: undefined, collect_here: x.type === 'point_of_care' }); if ('set' in x) { const s = d?.sets.find((y) => y.id === x.set); if (s) form.setFieldsValue({ items: [...new Set([...names, ...(s.item_ids ?? []).flatMap((id) => d!.items.find((i) => i.id === id)?.name ?? [])])], reason: form.getFieldValue('reason') || s.reason }); } if ('episode_id' in x) { const e = d?.episodes.find((y) => y.id === x.episode_id); if (e?.care_manager_id) form.setFieldsValue({ responsible_id: e.care_manager_id }); } };
  const save = async (x: Record<string, unknown>) => {
    setBusy(true); setFailed(null); const { set: _set, items: _items, answers, who, ...rest } = x; void _set; void _items; const answered = (answers as string[] | undefined) ?? [];
    try { onSaved((await api<{ record: RecordRow }>('/api/orders', { json: { ...rest, performer_name: org ?? rest.performer_name ?? null, type, member_id: memberId, monitoring_id: start.monitoring_id ?? null, ordered_by: who === 'outside' ? null : who, items: names.map((name) => { const k = known.find((y) => y.name === name); return k ? { item_id: k.id, name, code: k.code, loinc_code: k.loinc_code, unit: k.unit, reference_range: k.reference_range, specimen: k.specimen } : { name }; }), answers: questions.map((question, i) => ({ question, answer: answered[i] ?? '' })), fasting: Boolean(x.fasting) || known.some((k) => k.fasting), collect_here: Boolean(x.collect_here), repeat_unit: x.repeat_every ? x.repeat_unit : null } })).record); } catch (e) { setFailed(problem(e)); document.querySelector('.md-drawer .ant-drawer-body')?.scrollTo({ top: 0 }); } finally { setBusy(false); }
  };
  const close = () => (dirty ? modal.confirm({ title: 'Discard changes?', okText: 'Discard', okButtonProps: { danger: true }, cancelText: 'Keep editing', onOk: onClose }) : onClose()); const sets = (d?.sets ?? []).filter((s) => s.type === type); const only = d?.episodes.length === 1 ? d.episodes[0]! : undefined; const mine = d?.prescribers.some((p) => p.id === meta.user.id);
  return (
    <Drawer open size={720} rootClassName="md-drawer" className="ss-form-drawer" title="New order" onClose={close} footer={<div className="md-foot"><Button onClick={close}>Cancel</Button><Button type="primary" loading={busy} disabled={!d} onClick={() => form.submit()}>{v.who && v.who !== 'outside' ? 'Save for signature' : 'Save order'}</Button></div>}>
      {!d ? (q.error ? <Notice of={[{ tone: 'bad', title: problem(q.error, 'The order form could not be loaded.') }]} /> : <Skeleton active />) : (
        <Form form={form} layout="vertical" onValuesChange={changed} onFinish={(x) => void save(x as Record<string, unknown>)} scrollToFirstError initialValues={{ type: start.type ?? 'lab', items: start.names ?? [], reason: start.reason, priority: 'routine', ordered_on: agencyToday(), repeat_unit: 'month', who: mine ? meta.user.id : d.prescribers.length === 1 ? d.prescribers[0]!.id : d.prescribers.length ? undefined : 'outside', episode_id: only?.id, responsible_id: only?.care_manager_id ?? meta.user.id, collect_here: start.type === 'point_of_care' }}>
          <Notice of={[failed && { tone: 'bad', title: failed }]} />
          <div className="md-two">
            {!member && <Form.Item name="member_id" label="Member" rules={need('Member')}><LookupInput object="member" /></Form.Item>}{d.episodes.length > 0 && <Form.Item name="episode_id" label="Episode"><Select allowClear options={d.episodes.map((e) => ({ value: e.id, label: [e.program, e.number].filter(Boolean).join(', ') }))} /></Form.Item>}
            <Form.Item name="type" label="Order type" rules={need('Order type')}><PicklistInput picklist="order_type" /></Form.Item><Form.Item name="priority" label="Priority" rules={need('Priority')}><PicklistInput picklist="order_priority" /></Form.Item>{sets.length > 0 && <Form.Item name="set" label="Order set"><Select allowClear showSearch={searchBox(sets.length)} options={sets.map((s) => ({ value: s.id, label: s.name }))} /></Form.Item>}
          </div>
          <Form.Item name="items" label="Tests or items" rules={[{ required: true, type: 'array', min: 1, message: 'Tests or items is required.' }]} extra="Select from the list, or enter a name and press Enter."><Select mode="tags" options={catalog.map((i) => ({ value: i.name, label: [i.name, i.code && `(${i.code})`].filter(Boolean).join(' ') }))} /></Form.Item>
          {questions.map((x, i) => <Form.Item key={x} name={['answers', i]} label={x} rules={need('An answer')}><Input maxLength={500} /></Form.Item>)}
          {d.diagnoses.length > 0 && <Form.Item name="diagnosis_ids" label="Diagnoses"><Select mode="multiple" optionFilterProp="label" options={d.diagnoses.map((x) => ({ value: x.id, label: [x.code, x.description].filter(Boolean).join(' ') }))} /></Form.Item>}
          <Form.Item name="reason" label="Reason for the order"><Input maxLength={500} /></Form.Item>
          <div className="md-two">
            <Form.Item name="who" label="Ordering provider" rules={need('Ordering provider')}><Select showSearch={searchBox(d.prescribers.length + 1)} options={[...d.prescribers.map((p) => ({ value: p.id, label: p.name })), { value: 'outside', label: 'Provider outside the agency' }]} /></Form.Item>{v.who === 'outside' && <Form.Item name="ordering_name" label="Provider name" rules={need('Provider name')}><Input maxLength={160} /></Form.Item>}
            <Form.Item name="ordered_on" label="Order date" rules={need('Order date')}><DateInput what="Order date" max="today" /></Form.Item><Form.Item name="responsible_id" label="Responsible staff" rules={need('Responsible staff')}><UserInput /></Form.Item>
            {type !== 'point_of_care' && <Form.Item name="organization_id" label="Lab or supplier"><LookupInput object="organization" onPick={setOrg} /></Form.Item>}{type !== 'point_of_care' && !v.organization_id && <Form.Item name="performer_name" label="Name, if not in the list"><Input maxLength={160} /></Form.Item>}
            <Form.Item name="due_on" label={result ? 'Result due' : 'Due'}><DateInput /></Form.Item>
          </div>
          <Form.Item name="instructions" label="Instructions"><Input.TextArea autoSize={{ minRows: 2 }} maxLength={1000} /></Form.Item>
          <Space wrap>{['lab', 'point_of_care'].includes(type) && <Form.Item name="collect_here" valuePropName="checked"><Checkbox>Collected at the agency</Checkbox></Form.Item>}{type === 'lab' && <Form.Item name="fasting" valuePropName="checked"><Checkbox>Fasting</Checkbox></Form.Item>}<Form.Item name="sensitive" valuePropName="checked"><Checkbox>Restricted</Checkbox></Form.Item></Space>
          <div className="md-two"><Form.Item label="Standing order, repeat every"><Space.Compact className="ss-full"><Form.Item name="repeat_every" noStyle><InputNumber min={1} max={104} aria-label="Repeat every" /></Form.Item><Form.Item name="repeat_unit" noStyle><PicklistInput picklist="order_repeat" /></Form.Item></Space.Compact></Form.Item>{Boolean(v.repeat_every) && <Form.Item name="repeat_until" label="Repeat until" rules={need('Repeat until')}><DateInput /></Form.Item>}</div>
        </Form>
      )}
    </Drawer>
  );
}
