// The member's transitions between mental health delivery systems: the clinician's decision, the state's tool, and whether the member is connected.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Card, Form, Input, Modal, Radio, Space, Tag, Typography } from 'antd';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { agencyToday, formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { listRecords, useInvalidateRecords } from '../../../lib/records';
import { DateInput } from '../../../platform/FieldInput';
import { act } from '../../cards/data';
import { cPost, errorText, type ResponseView } from '../api';

const KIND: Record<string, string> = { transition: 'Transition of care', add_services: 'Addition of services' };
const TO: Record<string, string> = { county_mhp: 'County Mental Health Plan', mcp: 'Managed Care Plan' };

export function TransitionCard({ memberId }: { memberId: string }) {
  const { can } = useMeta();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const invalidate = useInvalidateRecords();
  const [decide, setDecide] = useState(false);
  const [connect, setConnect] = useState<string | null>(null);
  const [form] = Form.useForm();
  const q = useQuery({ queryKey: ['records', 'transition_decision', 'member', memberId], queryFn: () => listRecords('transition_decision', { filters: [{ field: 'member_id', op: 'eq', value: memberId }], sort: [{ field: 'created_at', dir: 'desc' }], pageSize: 20 }), enabled: can('transition_decision.view') });
  if (!can('transition_decision.view')) return null;
  const rows = q.data?.records ?? [];
  const run = async (name: string, input: Record<string, unknown>, done: string) => { try { await act(name, input); invalidate(); await q.refetch(); void message.success(done); setDecide(false); setConnect(null); } catch (e) { void message.error(errorText(e)); } };
  const start = async () => { try { const view = await cPost<ResponseView>('/responses', { formKey: 'dhcs_8765_b', memberId }); navigate(`/forms/responses/${view.response.id}`); } catch (e) { void message.error(errorText(e)); } };
  const waiting = rows.some((d) => !d.response_id);
  return (
    <Card size="small" title="Mental health transitions" className="ss-gap-bottom" extra={can('notes.sign') && !waiting && <Button size="small" onClick={() => { form.resetFields(); setDecide(true); }}>Record decision</Button>}>
      {rows.length === 0 ? <Typography.Text type="secondary">No transition decisions</Typography.Text> : rows.map((d) => (
        <div key={String(d.id)} className="cl-score-row">
          <span><strong>{KIND[String(d.kind)]}</strong> to {TO[String(d.destination)]} · {String(d.clinician_name ?? '')} · {formatDate(String(d.decided_on ?? ''))}</span>
          <Space wrap>
            {d.connected_on ? <Tag color="green">Connected {formatDate(String(d.connected_on))}</Tag> : <Tag color="gold">Not yet connected</Tag>}
            {d.response_id ? <Link to={`/forms/responses/${String(d.response_id)}`}>Transition of Care Tool</Link> : can('form_response.create') && <Button size="small" type="primary" onClick={() => void start()}>Start Transition of Care Tool</Button>}
            {!d.connected_on && can('form_response.edit') && <Button size="small" onClick={() => { form.resetFields(); setConnect(String(d.id)); }}>Record connected</Button>}
          </Space>
        </div>
      ))}
      <Modal open={decide} title="Record decision" okText="Record decision" onCancel={() => setDecide(false)} destroyOnHidden onOk={async () => { const v = await form.validateFields(); await run('record_transition_decision', { member_id: memberId, ...v }, 'Decision recorded'); }}>
        <Form form={form} layout="vertical" requiredMark="optional">
          <Form.Item name="kind" label="Decision" rules={[{ required: true, message: 'Decision is required.' }]}><Radio.Group options={Object.entries(KIND).map(([value, label]) => ({ value, label }))} optionType="button" /></Form.Item>
          <Form.Item name="destination" label="Destination" rules={[{ required: true, message: 'Destination is required.' }]}><Radio.Group options={Object.entries(TO).map(([value, label]) => ({ value, label }))} optionType="button" /></Form.Item>
          <Typography.Text type="secondary">Recorded as your decision, dated today.</Typography.Text>
        </Form>
      </Modal>
      <Modal open={Boolean(connect)} title="Record connected" okText="Record connected" onCancel={() => setConnect(null)} destroyOnHidden onOk={async () => { const v = await form.validateFields(); await run('record_transition_connection', { decision_id: connect, ...v }, 'Connection recorded'); }}>
        <Form form={form} layout="vertical" requiredMark="optional" initialValues={{ connected_on: agencyToday() }}>
          <Form.Item name="connected_on" label="Connected date" rules={[{ required: true, message: 'Connected date is required.' }]}><DateInput /></Form.Item>
          <Form.Item name="provider" label="New provider" rules={[{ required: true, message: 'New provider is required.' }]}><Input maxLength={200} /></Form.Item>
          <Form.Item name="note" label="Comments"><Input.TextArea maxLength={1000} autoSize={{ minRows: 2, maxRows: 5 }} /></Form.Item>
        </Form>
      </Modal>
    </Card>
  );
}
