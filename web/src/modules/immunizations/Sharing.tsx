// The member's choice about the state immunization registry. The law requires telling them first (Health and Safety Code 120440).
import { useQueryClient } from '@tanstack/react-query';
import { App, Form, Modal, Radio } from 'antd';
import { useState } from 'react';
import { ApiError } from '../../lib/api';
import { agencyToday } from '../../lib/format';
import { DateInput } from '../../platform/FieldInput';
import { act } from '../cards/data';

export function SharingDialog({ memberId, initial, onClose }: { memberId: string; initial?: { choice?: string | null; told_on?: string | null }; onClose: (saved: boolean) => void }) {
  const [form] = Form.useForm(); const { message } = App.useApp(); const client = useQueryClient(); const [busy, setBusy] = useState(false);
  const save = async () => { const v = await form.validateFields().catch(() => null); if (!v) return; setBusy(true); try { await act('record_registry_choice', { member_id: memberId, choice: v.choice, told_on: v.told_on }); void client.invalidateQueries(); onClose(true); } catch (e) { void message.error(e instanceof ApiError ? e.message : 'Not saved.'); setBusy(false); } };
  return (
    <Modal open title="Immunization registry sharing" okText="Save" okButtonProps={{ loading: busy }} onOk={() => void save()} onCancel={() => onClose(false)} width={480} destroyOnHidden>
      <Form form={form} layout="vertical" requiredMark={false} initialValues={{ choice: initial?.choice ?? undefined, told_on: initial?.told_on?.slice(0, 10) ?? agencyToday() }}>
        <Form.Item name="choice" label="Who may see the member’s vaccines in CAIR2" rules={[{ required: true, message: 'Choice is required.' }]}><Radio.Group className="l-grid l-g8" options={[{ value: 'share', label: 'Other clinicians who use the registry' }, { value: 'lock', label: 'Only the providers who gave them' }]} /></Form.Item>
        <Form.Item name="told_on" label="Date member or guardian was told" rules={[{ required: true, message: 'Date is required.' }]}><DateInput what="Date member or guardian was told" max="today" /></Form.Item>
      </Form>
    </Modal>
  );
}
