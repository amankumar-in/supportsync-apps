// The member's transitions between mental health delivery systems: the clinician's decision, the state's tool, and whether the member is connected.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Form, Input, Modal, Radio } from 'antd';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { agencyToday, formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { listRecords, useInvalidateRecords } from '../../../lib/records';
import { DataTable } from '../../../platform/DataTable';
import { DateInput } from '../../../platform/FieldInput';
import { Section, Status } from '../../../ui/Page';
import { act } from '../../cards/data';
import { cPost, errorText, type ResponseView } from '../api';
import '../../../styles/assessment.css';

const KIND: Record<string, string> = { transition: 'Transition of care', add_services: 'Addition of services' };
const TO: Record<string, string> = { county_mhp: 'County Mental Health Plan', mcp: 'Managed Care Plan' };
type Decision = Record<string, unknown> & { id: string };

export function useTransitions(memberId: string) {
  const { can } = useMeta();
  return useQuery({ queryKey: ['records', 'transition_decision', 'member', memberId], queryFn: () => listRecords('transition_decision', { filters: [{ field: 'member_id', op: 'eq', value: memberId }], sort: [{ field: 'created_at', dir: 'desc' }], pageSize: 20 }), enabled: can('transition_decision.view') });
}

export function TransitionCard({ memberId, deciding, onDecided }: { memberId: string; deciding: boolean; onDecided: () => void }) {
  const { can } = useMeta();
  const { message } = App.useApp();
  const navigate = useNavigate();
  const invalidate = useInvalidateRecords();
  const [connect, setConnect] = useState<string | null>(null);
  const [form] = Form.useForm();
  const q = useTransitions(memberId);
  const rows = (q.data?.records ?? []) as unknown as Decision[];
  const close = () => { setConnect(null); onDecided(); form.resetFields(); };
  const run = async (name: string, input: Record<string, unknown>, done: string) => { try { await act(name, input); invalidate(); await q.refetch(); void message.success(done); close(); } catch (e) { void message.error(errorText(e)); } };
  const start = async () => { try { const view = await cPost<ResponseView>('/responses', { formKey: 'dhcs_8765_b', memberId }); void navigate(`/forms/responses/${view.response.id}`); } catch (e) { void message.error(errorText(e)); } };
  return (
    <>
      {rows.length > 0 && (
        <Section title="Mental health transitions">
          <DataTable<Decision> rowKey="id" opens={null} dataSource={rows} pagination={false} cards={['Status']}
            columns={[
              { title: 'Decision', key: 'd', render: (_, d) => <div><strong>{KIND[String(d.kind)]}</strong> to {TO[String(d.destination)]}<div className="rs-quiet">{String(d.clinician_name ?? '')} · {formatDate(String(d.decided_on ?? ''))}</div></div> },
              { title: 'Status', key: 's', render: (_, d) => (d.connected_on ? <Status tone="good">Connected {formatDate(String(d.connected_on))}</Status> : <Status tone="warn">Not yet connected</Status>) },
              { title: 'Tool', key: 't', render: (_, d) => (d.response_id ? <Link to={`/forms/responses/${String(d.response_id)}`}>Transition of Care Tool</Link> : can('form_response.create') && <Button size="small" onClick={() => void start()}>Start Transition of Care Tool</Button>) },
              { title: '', key: 'a', align: 'right', render: (_, d) => !d.connected_on && can('form_response.edit') && <Button data-saves size="small" onClick={() => { form.resetFields(); setConnect(d.id); }}>Record connected</Button> },
            ]} />
        </Section>
      )}
      <Modal open={deciding} title="Record transition decision" okText="Record decision" onCancel={close} destroyOnHidden onOk={async () => { const v = await form.validateFields(); await run('record_transition_decision', { member_id: memberId, ...v }, 'Decision recorded'); }}>
        <Form form={form} layout="vertical" requiredMark={false}>
          <Form.Item name="kind" label="Decision" rules={[{ required: true, message: 'Decision is required.' }]}><Radio.Group options={Object.entries(KIND).map(([value, label]) => ({ value, label }))} optionType="button" /></Form.Item>
          <Form.Item name="destination" label="Destination" rules={[{ required: true, message: 'Destination is required.' }]}><Radio.Group options={Object.entries(TO).map(([value, label]) => ({ value, label }))} optionType="button" /></Form.Item>
          <p className="rs-quiet">Recorded as your decision, dated today.</p>
        </Form>
      </Modal>
      <Modal open={Boolean(connect)} title="Record connected" okText="Record connected" onCancel={close} destroyOnHidden onOk={async () => { const v = await form.validateFields(); await run('record_transition_connection', { decision_id: connect, ...v }, 'Connection recorded'); }}>
        <Form form={form} layout="vertical" requiredMark={false} initialValues={{ connected_on: agencyToday() }}>
          <Form.Item name="connected_on" label="Connected date" rules={[{ required: true, message: 'Connected date is required.' }]}><DateInput what="Connected date" max="today" /></Form.Item>
          <Form.Item name="provider" label="New provider" rules={[{ required: true, message: 'New provider is required.' }]}><Input maxLength={200} /></Form.Item>
          <Form.Item name="note" label="Comments"><Input.TextArea maxLength={1000} autoSize={{ minRows: 2, maxRows: 5 }} /></Form.Item>
        </Form>
      </Modal>
    </>
  );
}
