// Entering a result and reviewing it. Precedent: Epic Results Review (values with flags, then a comment and what the patient sees).
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { Alert, App, Button, Checkbox, Drawer, Form, Input, Radio, Space } from 'antd';
import { useState } from 'react';
import { api, ApiError } from '../../lib/api';
import { agencyToday } from '../../lib/format';
import { DateInput, PicklistInput, UserInput } from '../../platform/FieldInput';
import { labelOf, type Item, type OrderDetail } from './types';

const need = (label: string) => [{ required: true, message: `${label} is required.` }];
export function ResultDrawer({ detail: d, onClose }: { detail: OrderDetail; onClose: () => void }) {
  const r = d.record; const { modal, message } = App.useApp(); const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [dirty, setDirty] = useState(false); const [problem, setProblem] = useState<string | null>(null); const again = ['final', 'corrected', 'completed'].includes(String(r.status)); const poc = r.type === 'point_of_care'; const status = Form.useWatch('status', form) as string | undefined;
  const now = d.results.filter((x) => !x.replaced_by_id); const lines = again ? now.map((x) => ({ test_name: x.test_name, value: x.value, unit: x.unit, reference_range: x.reference_range, flag: x.flag })) : ((r.items as Item[] | null) ?? []).map((i) => ({ test_name: i.name, loinc_code: i.loinc_code, unit: i.unit, reference_range: i.reference_range }));
  const save = async (v: Record<string, unknown>) => { setBusy(true); setProblem(null); try { await api(`/api/orders/${r.id}/results`, { json: v }); void message.success('Result saved'); onClose(); } catch (e) { setProblem(e instanceof ApiError ? e.message : 'Could not save. Please try again.'); } finally { setBusy(false); } };
  const close = () => (dirty ? modal.confirm({ title: 'Discard changes?', okText: 'Discard', okButtonProps: { danger: true }, cancelText: 'Keep editing', onOk: onClose }) : onClose());
  const choices = again ? ['corrected'] : r.status === 'partial' ? ['partial', 'final', 'corrected'] : ['partial', 'final']; const words: Record<string, string> = { partial: 'Partial result', final: 'Final result', corrected: 'Corrected result' };
  return (
    <Drawer open size={860} className="ss-form-drawer" title={again ? 'Enter corrected result' : 'Enter result'} onClose={close} footer={<Space className="cp-foot"><Button onClick={close}>Cancel</Button><Button type="primary" loading={busy} onClick={() => form.submit()}>Save result</Button></Space>}>
      <Form form={form} layout="vertical" requiredMark="optional" onValuesChange={() => setDirty(true)} onFinish={(v) => void save({ ...v, status: status ?? choices.at(-1) } as Record<string, unknown>)} initialValues={{ lines, status: again ? 'corrected' : 'final', resulted_on: agencyToday(), lab_name: r.performer_name ?? undefined }}>
        {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}{r.type !== 'imaging' && <Alert type="info" showIcon className="ss-gap-bottom" title="Copy the values and flags exactly as the lab reported them." />}
        <Form.List name="lines">{(rows, { add, remove }) => <>{rows.map((x) => <div key={x.key} className="rx-result">
          <Form.Item name={[x.name, 'loinc_code']} hidden><Input /></Form.Item><Form.Item name={[x.name, 'test_name']} label="Test" rules={need('Test')}><Input maxLength={200} /></Form.Item><Form.Item name={[x.name, 'value']} label="Result" rules={need('Result')}>{r.type === 'imaging' ? <Input.TextArea autoSize={{ minRows: 3 }} maxLength={2000} /> : <Input maxLength={2000} />}</Form.Item>
          {r.type !== 'imaging' && <><Form.Item name={[x.name, 'unit']} label="Unit"><Input maxLength={40} /></Form.Item><Form.Item name={[x.name, 'reference_range']} label="Reference range"><Input maxLength={80} /></Form.Item></>}<Form.Item name={[x.name, 'flag']} label="Flag" rules={need('Flag')}><PicklistInput picklist="lab_flag" /></Form.Item>{rows.length > 1 && <Button type="text" aria-label="Remove test" icon={<DeleteOutlined />} onClick={() => remove(x.name)} />}
        </div>)}<Button icon={<PlusOutlined />} onClick={() => add({})}>Add test</Button></>}</Form.List>
        <div className="cp-two ss-gap-top">
          <Form.Item name="status" required label="Status"><Radio.Group options={choices.map((value) => ({ value, label: words[value]! }))} /></Form.Item><Form.Item name="resulted_on" label="Result date" rules={need('Result date')}><DateInput /></Form.Item><Form.Item name="collected_on" label="Collection date"><DateInput /></Form.Item>
          {poc ? <><Form.Item name="lot_number" label="Test kit lot" rules={need('Test kit lot')}><Input maxLength={60} /></Form.Item><Form.Item name="kit_expires_on" label="Test kit expiration date" rules={need('Test kit expiration date')}><DateInput /></Form.Item></> : <Form.Item name="lab_name" label="Lab"><Input maxLength={160} /></Form.Item>}
        </div>
        <Form.Item name="notes" label="Notes"><Input.TextArea autoSize={{ minRows: 2 }} maxLength={2000} /></Form.Item>
      </Form>
    </Drawer>
  );
}

export function ReviewDrawer({ detail: d, onClose }: { detail: OrderDetail; onClose: () => void }) {
  const r = d.record; const { message } = App.useApp(); const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null); const v = (Form.useWatch([], form) ?? {}) as Record<string, unknown>; const by = d.outside && !d.signs;
  const save = async (x: Record<string, unknown>) => { setBusy(true); setProblem(null); try { await api(`/api/orders/${r.id}/review`, { json: { ...x, release: x.release === true } }); void message.success('Result reviewed'); onClose(); } catch (e) { setProblem(e instanceof ApiError ? e.message : 'Could not save. Please try again.'); } finally { setBusy(false); } };
  return (
    <Drawer open size={560} className="ss-form-drawer" title={by ? 'Record provider review' : 'Review result'} onClose={onClose} footer={<Space className="cp-foot"><Button onClick={onClose}>Cancel</Button><Button type="primary" loading={busy} onClick={() => form.submit()}>{by ? 'Save review' : 'Mark as reviewed'}</Button></Space>}>
      <Form form={form} layout="vertical" requiredMark="optional" initialValues={{ release: true, outside_provider: by ? r.ordering_name : undefined, follow_up_by: r.responsible_id }} onFinish={(x) => void save(x as Record<string, unknown>)}>
        {problem && <Alert type="error" showIcon title={problem} className="ss-gap-bottom" />}
        {by && <Form.Item name="outside_provider" label="Reviewed by" rules={need('Reviewed by')}><Input maxLength={160} /></Form.Item>}<Form.Item name="comment" label="Comment for staff"><Input.TextArea autoSize={{ minRows: 3 }} maxLength={2000} /></Form.Item>
        <Form.Item name="release" valuePropName="checked"><Checkbox>Share with the member</Checkbox></Form.Item>{v.release !== false ? <Form.Item name="member_comment" label={`Message to ${labelOf(r, 'member_id') || 'the member'}`}><Input.TextArea autoSize={{ minRows: 2 }} maxLength={1000} /></Form.Item> : <Form.Item name="withheld_reason" label="Reason for not sharing" rules={need('Reason for not sharing')}><Input maxLength={500} /></Form.Item>}
        <Form.Item name="follow_up" label="Follow-up task"><Input maxLength={200} placeholder="Call the member about the result" /></Form.Item>{Boolean(v.follow_up) && <div className="cp-two"><Form.Item name="follow_up_by" label="Assigned to" rules={need('Assigned to')}><UserInput /></Form.Item><Form.Item name="follow_up_due" label="Due"><DateInput /></Form.Item></div>}
      </Form>
    </Drawer>
  );
}
