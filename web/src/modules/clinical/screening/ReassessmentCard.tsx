// Reassessments offered after a change in needs or a transition. A task is made only when a person accepts; nothing is scheduled by itself.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Form, Input, Modal } from 'antd';
import { useState } from 'react';
import { useMeta } from '../../../lib/meta';
import { listRecords } from '../../../lib/records';
import { DataTable } from '../../../platform/DataTable';
import { Section } from '../../../ui/Page';
import { act } from '../../cards/data';
import { errorText } from '../api';
import '../../../styles/assessment.css';

type Offer = Record<string, unknown> & { id: string };

/** `recording` opens the dialog for a change in needs: it is asked for from the tab's one menu, also while nothing is offered. */
export function ReassessmentCard({ memberId, recording, onRecorded }: { memberId: string; recording: boolean; onRecorded: () => void }) {
  const { can } = useMeta();
  const { message } = App.useApp();
  const [dismissing, setDismissing] = useState<string | null>(null);
  const [form] = Form.useForm();
  const q = useQuery({ queryKey: ['records', 'reassessment_offer', 'member', memberId], queryFn: () => listRecords('reassessment_offer', { filters: [{ field: 'member_id', op: 'eq', value: memberId }, { field: 'status', op: 'eq', value: 'offered' }], sort: [{ field: 'created_at', dir: 'desc' }], pageSize: 20 }), enabled: can('reassessment_offer.view') });
  const rows = (q.data?.records ?? []) as unknown as Offer[];
  const close = () => { setDismissing(null); onRecorded(); form.resetFields(); };
  const run = async (name: string, input: Record<string, unknown>, done: string) => { try { await act(name, input); await q.refetch(); void message.success(done); close(); } catch (e) { void message.error(errorText(e)); } };
  const may = can('form_response.create');
  return (
    <>
      {rows.length > 0 && (
        <Section title="Reassessment offered">
          <DataTable<Offer> rowKey="id" opens={null} dataSource={rows} pagination={false}
            columns={[
              { title: 'Reason', key: 'r', render: (_, o) => <div><strong>{o.trigger === 'transition' ? 'Transition' : 'Change in needs'}</strong><div>{String(o.detail ?? '')}</div></div> },
              { title: '', key: 'a', align: 'right', render: (_, o) => may && <span className="rs-acts"><Button size="small" onClick={() => void run('answer_reassessment_offer', { offer_id: o.id, answer: 'accept' }, 'Task created')}>Create reassessment task</Button><Button size="small" type="text" onClick={() => { form.resetFields(); setDismissing(o.id); }}>Dismiss</Button></span> },
            ]} />
        </Section>
      )}
      <Modal open={recording} title="Record change in needs" okText="Record change" onCancel={close} destroyOnHidden onOk={async () => { const v = await form.validateFields(); await run('record_needs_change', { member_id: memberId, detail: v.detail }, 'Reassessment offered'); }}>
        <Form form={form} layout="vertical" requiredMark={false}><Form.Item name="detail" label="What changed" rules={[{ required: true, whitespace: true, message: 'What changed is required.' }]}><Input.TextArea maxLength={1000} autoSize={{ minRows: 3, maxRows: 6 }} /></Form.Item></Form>
      </Modal>
      <Modal open={Boolean(dismissing)} title="Dismiss reassessment offer" okText="Dismiss offer" onCancel={close} destroyOnHidden onOk={async () => { const v = await form.validateFields(); await run('answer_reassessment_offer', { offer_id: dismissing, answer: 'dismiss', reason: v.reason }, 'Offer dismissed'); }}>
        <Form form={form} layout="vertical" requiredMark={false}><Form.Item name="reason" label="Reason" rules={[{ required: true, whitespace: true, message: 'Reason is required.' }]}><Input.TextArea maxLength={1000} autoSize={{ minRows: 2, maxRows: 5 }} /></Form.Item></Form>
      </Modal>
    </>
  );
}
