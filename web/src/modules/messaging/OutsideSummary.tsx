// A secure summary to an outside care team member (MEMB-168): the may-share check decides, and what leaves is logged.
import { App, Checkbox, Form, Input, Modal, Select } from 'antd';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useMeta } from '../../lib/meta';
import { listRecords } from '../../lib/records';
import { PicklistInput } from '../../platform/FieldInput';
import { Notice } from '../../ui/Page';
import { act } from '../cards/data';
import { errorText, firstReason } from './data';

interface Values { care_team_member_id: string; categories: string[]; purpose: string; subject: string; message: string; days: number; password: string; address_confirmed: boolean }

export function OutsideSummary({ memberId, onClose, onSent }: { memberId: string; onClose: () => void; onSent: () => void }) {
  const { picklist } = useMeta(); const { message } = App.useApp(); const [form] = Form.useForm<Values>();
  const [busy, setBusy] = useState(false); const [problem, setProblem] = useState<string | null>(null);
  const team = useQuery({ queryKey: ['messaging', 'outside-team', memberId], queryFn: () => listRecords('care_team_member', { filters: [{ field: 'member_id', op: 'eq', value: memberId }], pageSize: 100 } as Parameters<typeof listRecords>[1]) });
  const people = (team.data?.records ?? []).filter((p) => p.kind === 'outside' && p.active !== false);
  const send = async () => {
    const v = await form.validateFields(); setBusy(true); setProblem(null);
    try {
      const done = await act('send_outside_summary', { ...v }) as { sent: boolean; reasons: string[] };
      if (!done.sent) { setProblem(firstReason(done.reasons)); return; }
      void message.success('Summary sent'); onSent(); onClose();
    } catch (e) { setProblem(errorText(e, 'The summary was not sent.')); } finally { setBusy(false); }
  };
  return (
    <Modal open title="Secure summary" okText="Send" confirmLoading={busy} onOk={() => void send()} onCancel={onClose} width={640}>
      <Notice of={[team.isError && { tone: 'bad', title: 'The care team could not be loaded', why: errorText(team.error) }, problem && { tone: 'bad', title: problem }, team.isSuccess && people.length === 0 && { tone: 'info', title: 'No outside care team member', why: 'Add one on the care plan’s care team, with an email address.' }]} />
      <Form form={form} layout="vertical" requiredMark="optional" initialValues={{ purpose: 'care_coordination', days: 7 }}>
        <Form.Item name="care_team_member_id" label="Send to" rules={[{ required: true, message: 'Choose who receives it.' }]}>
          <Select loading={team.isLoading} placeholder="Select" options={people.map((p) => ({ value: p.id, label: p.email ? String(p.name) : `${String(p.name)} (no email address)`, disabled: !p.email }))} />
        </Form.Item>
        <Form.Item name="address_confirmed" valuePropName="checked" rules={[{ validator: (_, v) => (v ? Promise.resolve() : Promise.reject(new Error('Confirm the email address with them first.'))) }]}><Checkbox>I have confirmed this email address with them</Checkbox></Form.Item>
        <Form.Item name="categories" label="Kinds of information in it" rules={[{ required: true, message: 'Choose the kinds of information shared.' }]}>
          <Select mode="multiple" placeholder="Select" options={(picklist('disclosure_category')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} />
        </Form.Item>
        <Form.Item name="purpose" label="Purpose" rules={[{ required: true, message: 'Purpose is required.' }]}><PicklistInput picklist="disclosure_purpose" /></Form.Item>
        <Form.Item name="subject" label="Subject" extra="Visible before the email is opened. Don’t include a name or condition." rules={[{ required: true, whitespace: true, message: 'Subject is required.' }]}><Input maxLength={200} /></Form.Item>
        <Form.Item name="message" label="Summary" rules={[{ required: true, whitespace: true, message: 'The summary is empty.' }]}><Input.TextArea autoSize={{ minRows: 5, maxRows: 14 }} maxLength={20000} /></Form.Item>
        <Form.Item name="days" label="Link ends after" rules={[{ required: true, message: 'Choose how long the link lasts.' }]}><Select options={[1, 7, 30, 90].map((d) => ({ value: d, label: d === 1 ? '1 day' : `${d} days` }))} /></Form.Item>
        <Form.Item name="password" label="Password for the reader" extra="Tell it to them by phone." rules={[{ required: true, min: 6, message: 'Use at least 6 characters.' }]}><Input autoComplete="off" maxLength={100} /></Form.Item>
      </Form>
    </Modal>
  );
}
