// Reassessments offered after a change in needs or a transition. A task is made only when a person accepts; nothing is scheduled by itself.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Card, Form, Input, Modal, Space, Typography } from 'antd';
import { useState } from 'react';
import { useMeta } from '../../../lib/meta';
import { listRecords } from '../../../lib/records';
import { act } from '../../cards/data';
import { errorText } from '../api';

export function ReassessmentCard({ memberId }: { memberId: string }) {
  const { can } = useMeta();
  const { message } = App.useApp();
  const [dialog, setDialog] = useState<null | 'change' | { dismiss: string }>(null);
  const [form] = Form.useForm();
  const q = useQuery({ queryKey: ['records', 'reassessment_offer', 'member', memberId], queryFn: () => listRecords('reassessment_offer', { filters: [{ field: 'member_id', op: 'eq', value: memberId }, { field: 'status', op: 'eq', value: 'offered' }], sort: [{ field: 'created_at', dir: 'desc' }], pageSize: 20 }), enabled: can('reassessment_offer.view') });
  if (!can('reassessment_offer.view')) return null;
  const rows = q.data?.records ?? [];
  const act_ = async (name: string, input: Record<string, unknown>, done: string) => { try { await act(name, input); await q.refetch(); void message.success(done); setDialog(null); } catch (e) { void message.error(errorText(e)); } };
  const may = can('form_response.create');
  return (
    <Card size="small" title="Reassessment" className="ss-gap-bottom" extra={may && <Button size="small" onClick={() => { form.resetFields(); setDialog('change'); }}>Record change in needs</Button>}>
      {rows.length === 0 ? <Typography.Text type="secondary">No reassessment offered</Typography.Text> : rows.map((o) => (
        <div key={String(o.id)} className="cl-score-row">
          <span><strong>{o.trigger === 'transition' ? 'Transition' : 'Change in needs'}</strong> · {String(o.detail ?? '')}</span>
          {may && <Space wrap><Button size="small" onClick={() => void act_('answer_reassessment_offer', { offer_id: o.id, answer: 'accept' }, 'Task created')}>Create reassessment task</Button><Button size="small" onClick={() => { form.resetFields(); setDialog({ dismiss: String(o.id) }); }}>Dismiss</Button></Space>}
        </div>
      ))}
      <Modal open={dialog === 'change'} title="Record change in needs" okText="Record change" onCancel={() => setDialog(null)} destroyOnHidden onOk={async () => { const v = await form.validateFields(); await act_('record_needs_change', { member_id: memberId, detail: v.detail }, 'Reassessment offered'); }}>
        <Form form={form} layout="vertical" requiredMark={false}><Form.Item name="detail" label="What changed" rules={[{ required: true, whitespace: true, message: 'What changed is required.' }]}><Input.TextArea maxLength={1000} autoSize={{ minRows: 3, maxRows: 6 }} /></Form.Item></Form>
      </Modal>
      <Modal open={Boolean(dialog && typeof dialog === 'object')} title="Dismiss reassessment offer" okText="Dismiss offer" onCancel={() => setDialog(null)} destroyOnHidden onOk={async () => { const v = await form.validateFields(); if (dialog && typeof dialog === 'object') await act_('answer_reassessment_offer', { offer_id: dialog.dismiss, answer: 'dismiss', reason: v.reason }, 'Offer dismissed'); }}>
        <Form form={form} layout="vertical" requiredMark={false}><Form.Item name="reason" label="Reason" rules={[{ required: true, whitespace: true, message: 'Reason is required.' }]}><Input.TextArea maxLength={1000} autoSize={{ minRows: 2, maxRows: 5 }} /></Form.Item></Form>
      </Modal>
    </Card>
  );
}
