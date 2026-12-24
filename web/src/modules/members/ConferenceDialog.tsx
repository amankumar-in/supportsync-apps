// Record a case conference and its action items in one window. Precedent: a care conference note with tasks.
import { AiTextItem } from '../ai/AiTextItem';
import { App, Button, Form, Input, Modal, Select } from 'antd';
import { useState } from 'react';
import { act } from '../../lib/act';
import { agencyToday } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DateInput } from '../../platform/FieldInput';

interface Values { held_on: string; attendees: string; decisions: string; actions?: Array<{ what: string; owner_id: string; due_date: string }> }

export function ConferenceDialog({ episodeId, memberId, onClose }: { episodeId: string; memberId: string; onClose: (changed: boolean) => void }) {
  const { message } = App.useApp(); const { meta } = useMeta(); const [busy, setBusy] = useState(false);
  const [form] = Form.useForm<Values>();
  const people = meta.people.map((p) => ({ value: p.id, label: p.name }));
  const save = async () => {
    const v = await form.validateFields(); setBusy(true);
    try { await act('record_case_conference', { episode_id: episodeId, ...v, actions: v.actions ?? [] }); message.success('Conference recorded.'); onClose(true); }
    catch (error) { message.error((error as Error).message); } finally { setBusy(false); }
  };
  const need = (label: string) => [{ required: true, whitespace: true, message: `${label} is required.` }];
  return (
    <Modal open title="Record case conference" okText="Record conference" confirmLoading={busy} onOk={() => void save()} onCancel={() => onClose(false)} destroyOnHidden width={640}>
      <Form form={form} layout="vertical" initialValues={{ held_on: agencyToday(), actions: [] }}>
        <Form.Item name="held_on" label="Date" rules={[{ required: true, message: 'Date is required.' }]}><DateInput /></Form.Item>
        <Form.Item name="attendees" label="Who attended" rules={need('Who attended')}><Input.TextArea autoSize={{ minRows: 2 }} maxLength={2000} /></Form.Item>
        <AiTextItem name="decisions" label="What was decided" memberId={memberId} rules={need('What was decided')} rows={3} maxRows={12} maxLength={4000} />
        <Form.List name="actions">{(rows, { add, remove }) => (
          <>
            {rows.map((row) => (
              <div key={row.key} className="mb-action-item">
                <Form.Item name={[row.name, 'what']} label="To do" rules={need('To do')}><Input maxLength={200} /></Form.Item>
                <Form.Item name={[row.name, 'owner_id']} label="Who" rules={[{ required: true, message: 'Attendees are required.' }]}><Select showSearch={{ optionFilterProp: 'label' }} options={people} /></Form.Item>
                <Form.Item name={[row.name, 'due_date']} label="Due" rules={[{ required: true, message: 'Due is required.' }]}><DateInput /></Form.Item>
                <Button type="link" danger onClick={() => remove(row.name)}>Remove</Button>
              </div>
            ))}
            {rows.length < 20 && <Button onClick={() => add()}>Add action item</Button>}
          </>
        )}</Form.List>
      </Form>
    </Modal>
  );
}
