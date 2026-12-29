// One entry of the surgical, family or social history, to add or to correct. Precedent: the Epic History activity.
import { useOpened } from '../../../lib/opened';
import { App, Button, Checkbox, Form, Input, InputNumber, Modal, Select } from 'antd';
import { useState } from 'react';
import { api } from '../../../lib/api';
import { useMeta } from '../../../lib/meta';
import type { RecordRow } from '../../../lib/types';
import { DateInput } from '../../../platform/FieldInput';
import { errorText } from '../api';
import { HISTORY, type HistoryKind } from './HealthCards';

export function HistoryDialog({ kind, record, memberId, onClose, onSaved }: { kind: HistoryKind; record?: RecordRow; memberId: string; onClose: () => void; onSaved: () => void }) {
  const { picklist, can } = useMeta(); const { message, modal } = App.useApp();
  const [form] = Form.useForm(); const [busy, setBusy] = useState(false); const asOpened = useOpened(record);
  const opts = (k: string) => (picklist(k)?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label }));
  // A social history entry may stand in the person's own words ("Lives alone", added on the health record) without a topic: those words stay, and no topic is asked for afterwards.
  const ownWords = kind === 'social' && Boolean(record?.name) && record!.name !== opts('social_history_topic').find((o) => o.value === record!.topic)?.label;
  const initial = record ? { ...record, happened_on: record.happened_on ? String(record.happened_on).slice(0, 10) : undefined, deceased: record.deceased === true ? 'yes' : record.deceased === false ? 'no' : undefined } : {};
  const save = async () => {
    const v = await form.validateFields().catch(() => null); if (!v) return;
    setBusy(true);
    const values = { ...Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x === undefined || x === '' ? null : x])), ...(kind === 'family' ? { deceased: v.deceased === 'yes' ? true : v.deceased === 'no' ? false : null } : {}), ...(kind === 'social' && !ownWords ? { name: opts('social_history_topic').find((o) => o.value === v.topic)?.label ?? v.topic } : {}), sensitive: v.sensitive === true };
    try { await api(`/api/o/health_history${record ? `/${record.id}` : ''}`, { method: record ? 'PATCH' : 'POST', json: record ? asOpened(values) : { member_id: memberId, kind, ...values } }); onSaved(); }
    catch (e) { void message.error(errorText(e)); setBusy(false); }
  };
  const remove = () => modal.confirm({ title: `Delete ${String(record?._name || 'this entry')}?`, content: 'It leaves the health history. An administrator can restore it.', okText: 'Delete', okButtonProps: { danger: true }, onOk: async () => { await api(`/api/o/health_history/${record!.id}`, { method: 'DELETE' }); onSaved(); } });
  const required = (label: string) => [{ required: true, message: `${label} is required.` }];
  return (
    <Modal open title={record ? HISTORY[kind].title : HISTORY[kind].add} okText="Save" okButtonProps={{ loading: busy }} onOk={() => void save()} onCancel={onClose} width={560} destroyOnHidden
      footer={(_, { OkBtn, CancelBtn }) => <div className="cl-dialog-foot">{record && can('health_history.delete') ? <Button danger type="text" onClick={remove}>Delete</Button> : <span />}<span><CancelBtn /> <OkBtn /></span></div>}>
      <Form form={form} layout="vertical" initialValues={initial}>
        {kind === 'procedure' && <>
          <Form.Item name="name" label="Procedure" rules={required('Procedure')}><Input maxLength={200} autoFocus /></Form.Item>
          <div className="cl-two"><Form.Item name="happened_on" label="Date"><DateInput /></Form.Item><Form.Item name="happened_text" label="Approximate date (text)"><Input maxLength={60} placeholder="Summer 2015" /></Form.Item></div>
          <div className="cl-two"><Form.Item name="provider" label="Surgeon or provider"><Input maxLength={120} /></Form.Item><Form.Item name="facility" label="Facility"><Input maxLength={160} /></Form.Item></div>
        </>}
        {kind === 'family' && <>
          <Form.Item name="name" label="Condition" rules={required('Condition')}><Input maxLength={200} autoFocus /></Form.Item>
          <div className="cl-two"><Form.Item name="relationship" label="Relative" rules={required('Relative')}><Select showSearch={{ optionFilterProp: 'label' }} options={opts('family_relationship')} /></Form.Item><Form.Item name="age_at_onset" label="Age at onset"><InputNumber min={0} max={120} precision={0} className="ss-full" /></Form.Item></div>
          <Form.Item name="deceased" label="Relative status"><Select allowClear options={[{ value: 'no', label: 'Living' }, { value: 'yes', label: 'Deceased' }]} /></Form.Item>
        </>}
        {ownWords && <Form.Item name="name" label="Name" rules={required('Name')}><Input maxLength={200} /></Form.Item>}
        {kind === 'social' && <div className="cl-two"><Form.Item name="topic" label="Topic" rules={ownWords ? [] : required('Topic')}><Select allowClear={ownWords} options={opts('social_history_topic')} /></Form.Item><Form.Item name="status" label="Status"><Select allowClear options={opts('social_history_status')} /></Form.Item></div>}
        <Form.Item name="detail" label={kind === 'social' ? 'Details' : 'Comments'}><Input.TextArea rows={3} maxLength={2000} /></Form.Item>
        {kind === 'social' && <Form.Item name="happened_on" label="As of"><DateInput /></Form.Item>}
        <div className="cl-two"><Form.Item name="source" label="Source"><Select allowClear options={opts('med_source')} /></Form.Item></div>
        <Form.Item name="sensitive" valuePropName="checked"><Checkbox>Restricted</Checkbox></Form.Item>
      </Form>
    </Modal>
  );
}
