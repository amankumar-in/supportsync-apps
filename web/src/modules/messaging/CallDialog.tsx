// Writes a phone call into the conversation it belongs to (COMM-002). Precedent: "Log a call" on a CRM record: direction, outcome, time, length and words.
import { formatPhone } from '../../lib/format';
import { App, Form, Input, InputNumber, Modal, Radio } from 'antd';
import { useEffect, useState } from 'react';
import { ApiError } from '../../lib/api';
import { act } from '../../lib/act';
import { useMeta } from '../../lib/meta';
import { DateInput, PicklistInput } from '../../platform/FieldInput';
import { AiText } from '../ai/AiText';
import { errorText, type ThreadDetail } from './data';

interface Values { direction: 'out' | 'in'; outcome: string; at: string; minutes?: number | null; number?: string; note?: string; consent_exception?: string }

export function CallDialog({ open, onClose, detail, onDone }: { open: boolean; onClose: () => void; detail: ThreadDetail; onDone: () => void }) {
  const { message } = App.useApp(); const { picklist } = useMeta(); const [form] = Form.useForm<Values>(); const [busy, setBusy] = useState(false); const [asked, setAsked] = useState<string | null>(null);
  const them = detail.participants.find((p) => p.id === detail.primaryParticipantId); const member = detail.person?.object === 'member';
  const outcome = Form.useWatch('outcome', form); const direction = Form.useWatch('direction', form); const declined = (picklist('outreach_outcome')?.options.find((o) => o.value === outcome)?.counts_as ?? outcome) === 'declined';
  useEffect(() => { if (open) { form.resetFields(); form.setFieldsValue({ direction: 'out', at: new Date().toISOString(), number: them?.phone ? formatPhone(them.phone) : undefined }); setAsked(null); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async (v: Values) => {
    setBusy(true);
    try { await act('log_conversation_call', { thread_id: detail.thread.id, ...v, minutes: v.minutes ?? null, number: v.number || null, note: v.note || null, consent_exception: v.consent_exception || null }); message.success('Call logged'); onDone(); onClose(); }
    catch (e) {
      const consent = e instanceof ApiError ? e.fields.find((f) => f.path === 'consent_exception') : undefined;
      if (consent) setAsked(consent.message); else if (e instanceof ApiError && e.fields.length) form.setFields(e.fields.map((f) => ({ name: f.path as keyof Values, errors: [f.message] }))); else message.error(errorText(e));
    } finally { setBusy(false); }
  };
  return (
    <Modal title="Log a call" open={open} onCancel={onClose} okText="Log call" confirmLoading={busy} onOk={() => form.submit()} destroyOnHidden>
      <Form form={form} layout="vertical" onFinish={(v) => void save(v)}>
        <Form.Item name="direction" label="Direction"><Radio.Group optionType="button" options={[{ value: 'out', label: 'Outgoing' }, { value: 'in', label: 'Incoming' }]} /></Form.Item>
        <Form.Item name="outcome" label="Outcome" rules={[{ required: true, message: 'Outcome is required.' }]}><PicklistInput picklist="outreach_outcome" /></Form.Item>
        <Form.Item name="at" label="Date and time" rules={[{ required: true, message: 'Date and time is required.' }]}><DateInput showTime /></Form.Item>
        <Form.Item name="number" label="Number"><Input maxLength={40} inputMode="tel" /></Form.Item>
        <Form.Item name="minutes" label="Minutes"><InputNumber min={0} max={600} precision={0} /></Form.Item>
        {declined && member && direction === 'out'
          ? <Form.Item name="note" label="Reason the member gave" rules={[{ required: true, whitespace: true, message: 'Reason the member gave is required.' }]}><Input.TextArea maxLength={4000} autoSize={{ minRows: 3, maxRows: 10 }} /></Form.Item>
          : <AiText place="form" memberId={member ? detail.thread.member_id : null} name="note" field="call_note" label="Notes" rows={[3, 10]} max={4000} />}
        {asked && <Form.Item name="consent_exception" label="Why it took place" extra={asked} rules={[{ required: true, whitespace: true, message: 'Why it took place is required.' }]}><Input.TextArea maxLength={500} autoSize={{ minRows: 2 }} /></Form.Item>}
      </Form>
    </Modal>
  );
}
