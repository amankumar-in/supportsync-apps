// A lead or a contact written where there is no signal, or anywhere the person would rather not wait: it goes into the one outbox of this device and is saved once (SCRM-207).
// It asks only what stands on a business card and what was said. Precedent: the quick create of the leading CRM's phone app.
import { App, Form, Input, Modal, Select } from 'antd';
import { useState } from 'react';
import { keep } from '../../lib/offline';

/** Fixed, because this page may stand alone without the agency's lists; one the agency stopped using waits for a correction. */
const SOURCES = [['outreach_event', 'Outreach event'], ['community_partner', 'Community partner'], ['walk_in', 'Walk-in'], ['phone_call', 'Phone call'], ['street_outreach', 'Street outreach'], ['self_referral', 'Self-referral']].map(([value, label]) => ({ value: value!, label: label! }));
interface Values { first_name: string; last_name?: string; company?: string; job_title?: string; phone?: string; email?: string; source?: string; note?: string }

export function NewPerson({ kind, onClose }: { kind: 'lead' | 'contact'; onClose: () => void }) {
  const [form] = Form.useForm<Values>(); const { message } = App.useApp(); const [busy, setBusy] = useState(false); const lead = kind === 'lead';
  const save = async () => {
    const v = await form.validateFields().catch(() => null); if (!v) return; setBusy(true);
    try { await keep(kind, { ...v }, [v.first_name, v.last_name].filter(Boolean).join(' ')); form.resetFields(); void message.success('Saved on this device'); onClose(); }
    catch (e) { void message.error(e instanceof Error ? e.message : 'Not saved on this device.'); } finally { setBusy(false); }
  };
  return (
    <Modal open title={lead ? 'New lead' : 'New contact'} okText="Save" confirmLoading={busy} onOk={() => void save()} onCancel={onClose} destroyOnHidden>
      <Form form={form} layout="vertical" requiredMark={false} initialValues={lead ? { source: 'outreach_event' } : {}}>
        <Form.Item name="first_name" label="First name" rules={[{ required: true, whitespace: true, message: 'First name is required.' }]}><Input maxLength={200} autoFocus /></Form.Item>
        <Form.Item name="last_name" label="Last name" rules={lead ? [] : [{ required: true, whitespace: true, message: 'Last name is required.' }]}><Input maxLength={200} /></Form.Item>
        {lead ? <Form.Item name="company" label="Organization"><Input maxLength={200} /></Form.Item> : <Form.Item name="job_title" label="Job title"><Input maxLength={200} /></Form.Item>}
        <Form.Item name="phone" label="Phone"><Input type="tel" inputMode="tel" maxLength={40} /></Form.Item>
        <Form.Item name="email" label="Email" rules={[{ type: 'email', message: 'Enter a valid email address.' }]}><Input type="email" inputMode="email" maxLength={200} /></Form.Item>
        {lead && <Form.Item name="source" label="Source" rules={[{ required: true, message: 'Source is required.' }]}><Select options={SOURCES} /></Form.Item>}
        <Form.Item name="note" label="Notes"><Input.TextArea autoSize={{ minRows: 3, maxRows: 8 }} maxLength={10_000} /></Form.Item>
      </Form>
    </Modal>
  );
}
