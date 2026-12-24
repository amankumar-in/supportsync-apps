// The renewal packet a health plan wants (ELIG-218, 220, 221, 226), kept on the payer: what to gather, whether the request waits for
// it, where the rule comes from and how old it may be. A guide for staff, never part of what is submitted.
import { ArrowDownOutlined, ArrowUpOutlined, DeleteOutlined, EditOutlined, PlusOutlined } from '@ant-design/icons';
import { useQueryClient } from '@tanstack/react-query';
import { App, Button, Checkbox, Form, Input, InputNumber, Modal } from 'antd';
import { useState } from 'react';
import { act } from '../../lib/act';
import { useMeta } from '../../lib/meta';
import type { RecordRow } from '../../lib/types';
import { DataTable } from '../../platform/DataTable';
import { Nothing, Status } from '../../ui/Page';

interface Rule { key?: string; label: string; required: boolean; source: string | null; max_age_days: number | null }

export function RenewalRules({ payer }: { payer: RecordRow }) {
  const { can } = useMeta(); const { message } = App.useApp(); const client = useQueryClient(); const [form] = Form.useForm<Rule>();
  const rules = (payer.renewal_rules as Rule[] | null) ?? []; const edit = can('payer.edit');
  const [open, setOpen] = useState<number | null>(null);
  const save = async (items: Rule[]) => {
    try { await act('set_renewal_rules', { payer_id: payer.id, items }); await client.invalidateQueries(); setOpen(null); } catch (e) { void message.error(e instanceof Error ? e.message : 'The list could not be saved.'); }
  };
  const move = (at: number, by: number) => { const next = [...rules]; const [item] = next.splice(at, 1); next.splice(at + by, 0, item!); void save(next); };
  const start = (at: number) => { form.resetFields(); form.setFieldsValue(rules[at] ?? { required: true }); setOpen(at); };
  return (<>
    {edit && <p><Button icon={<PlusOutlined />} onClick={() => start(rules.length)}>Add item</Button></p>}
    {!rules.length ? <Nothing title="No packet items" /> : <DataTable<Rule & { at: number }> rowKey="at" opens={edit ? { run: (r) => start(r.at) } : null} dataSource={rules.map((r, at) => ({ ...r, at }))} pagination={false}
      columns={[
        { title: 'Item', key: 'label', render: (_, r) => <b>{r.label}</b> },
        { title: 'Needed', key: 'required', render: (_, r) => (r.required ? <Status tone="warn">Required</Status> : <Status tone="none">Optional</Status>) },
        { title: 'Source', key: 'source', render: (_, r) => r.source || 'Not noted' },
        { title: 'Out of date after', key: 'age', render: (_, r) => (r.max_age_days ? `${r.max_age_days} days` : 'Never') },
        ...(edit ? [{ title: '', key: 'do', render: (_: unknown, r: Rule & { at: number }) => <>
          <Button type="text" aria-label={`Move ${r.label} up`} icon={<ArrowUpOutlined />} disabled={r.at === 0} onClick={() => move(r.at, -1)} />
          <Button type="text" aria-label={`Move ${r.label} down`} icon={<ArrowDownOutlined />} disabled={r.at === rules.length - 1} onClick={() => move(r.at, 1)} />
          <Button type="text" aria-label={`Change ${r.label}`} icon={<EditOutlined />} onClick={() => start(r.at)} />
          <Button type="text" danger aria-label={`Remove ${r.label}`} icon={<DeleteOutlined />} onClick={() => Modal.confirm({ title: `Remove “${r.label}”?`, content: 'Renewals will no longer ask for it.', okText: 'Remove', onOk: () => save(rules.filter((_, i) => i !== r.at)) })} />
        </> }] : []),
      ]} />}
    <Modal open={open !== null} title={open !== null && rules[open] ? 'Change item' : 'Add item'} okText="Save item" onCancel={() => setOpen(null)} destroyOnHidden
      onOk={() => void form.validateFields().then((v) => save(open! < rules.length ? rules.map((r, i) => (i === open ? { ...r, ...v } : r)) : [...rules, v]))}>
      <Form form={form} layout="vertical">
        <Form.Item name="label" label="Item" rules={[{ required: true, whitespace: true, message: 'Item is required.' }]}><Input maxLength={200} /></Form.Item>
        <Form.Item name="required" valuePropName="checked"><Checkbox>The request waits for it</Checkbox></Form.Item>
        <Form.Item name="source" label="Source"><Input maxLength={200} placeholder="Plan guide, page or contract section" /></Form.Item>
        <Form.Item name="max_age_days" label="Out of date after (days)"><InputNumber min={1} max={1100} className="ss-full" /></Form.Item>
      </Form>
    </Modal>
  </>);
}
