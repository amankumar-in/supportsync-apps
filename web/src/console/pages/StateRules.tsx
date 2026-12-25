// The numbers, dates and billing codes the state or federal government sets (NFR-227): the value in force, and new editions that a second
// Operator approves. Precedent: the plan form library, where one person maps and another approves.
import { Button, Form, Input, Modal, Space } from 'antd';
import { useState } from 'react';
import { formatDate } from '../../lib/format';
import { DataTable } from '../../platform/DataTable';
import { useConsole } from '../api';
import { Problem, QueryState } from '../bits';
import { DayInput } from '../DayInput';
import { useSave } from '../useSave';

interface Edition { id: string; from: string; value: string; source: string; proposed_by: string; proposed_by_name: string }
interface Rule { key: string; group: string; label: string; value: string; from: string | null; source: string; waiting: Edition[] }

export function StateRules({ may }: { may: boolean }) {
  const query = useConsole<{ rules: Rule[]; me: string }>(['state-rules'], '/api/console/state-rules'); const [open, setOpen] = useState<Rule | null>(null);
  const { save, busy, problem, clear } = useSave(); const [form] = Form.useForm();
  const rule = query.data?.rules.find((r) => r.key === open?.key) ?? null;
  const submit = async (v: { value: string; effective_from: string; source: string }) => { if (await save('/api/console/state-rules', 'POST', { key: open!.key, ...v }, 'Edition saved')) setOpen(null); };
  return (
    <QueryState query={query}>{(d) => <>
      <DataTable<Rule> rowKey="key" pagination={false} scroll={{ x: 'max-content' }} cards={['Value', 'Waiting', 'Since']} dataSource={d.rules} opens={{ run: (r) => { clear(); form.resetFields(); setOpen(r); } }} locale={{ emptyText: 'No state rules' }} columns={[
        { title: 'Rule', render: (_, r) => <><strong>{r.label}</strong><div>{r.group}</div></> }, { title: 'Value', dataIndex: 'value' }, { title: 'Since', render: (_, r) => (r.from ? formatDate(r.from) : 'First edition') }, { title: 'Document', dataIndex: 'source' },
        { title: 'Waiting', render: (_, r) => r.waiting.map((e) => `${e.value} from ${formatDate(e.from)}`).join(', ') }]} />
      <Modal open={Boolean(open)} title={open?.label} onCancel={() => setOpen(null)} okText="Save edition" confirmLoading={busy} onOk={() => form.submit()} footer={may ? undefined : null}>
        <Problem error={problem} />
        {rule?.waiting.map((e) => <Space key={e.id} wrap className="ss-gap-bottom"><span>{e.value} from {formatDate(e.from)}, {e.source}, entered by {e.proposed_by_name}</span>
          {may && e.proposed_by !== d.me && <Button data-saves loading={busy} onClick={() => void save(`/api/console/state-rules/${e.id}/approve`, 'POST', {}, 'Edition approved')}>Approve</Button>}
          {may && <Button type="text" danger onClick={() => void save(`/api/console/state-rules/${e.id}`, 'DELETE', undefined, 'Edition removed')}>Remove</Button>}</Space>)}
        <Form form={form} layout="vertical" disabled={!may} onFinish={(v) => void submit(v)}>
          <Form.Item name="value" label="New value" extra={`In force now: ${open?.value ?? ''}`} rules={[{ required: true, whitespace: true, message: 'New value is required.' }]}><Input maxLength={400} /></Form.Item>
          <Form.Item name="effective_from" label="Takes effect on" rules={[{ required: true, message: 'Takes effect on is required.' }]}><DayInput /></Form.Item>
          <Form.Item name="source" label="Document" rules={[{ required: true, whitespace: true, message: 'Document is required.' }]}><Input maxLength={300} /></Form.Item>
        </Form>
      </Modal>
    </>}</QueryState>
  );
}
