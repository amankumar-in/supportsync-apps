// Social needs found by screens: a person accepts, changes or dismisses each, and picks and confirms a Z code before it reaches the problem list.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Card, Form, Input, Modal, Select, Space, Tag, Typography } from 'antd';
import { useState } from 'react';
import { useMeta } from '../../../lib/meta';
import { listRecords, useInvalidateRecords } from '../../../lib/records';
import { act } from '../../cards/data';
import { errorText, useClinical } from '../api';

export const NEED_DOMAINS = [{ value: 'food', label: 'Food' }, { value: 'housing', label: 'Housing' }, { value: 'transportation', label: 'Transportation' }, { value: 'utilities', label: 'Utilities' }, { value: 'safety', label: 'Safety' }, { value: 'finance', label: 'Finance' }, { value: 'employment', label: 'Employment' }, { value: 'education', label: 'Education' }];
type Dialog = null | { kind: 'edit' | 'dismiss' | 'code'; id: string; domain: string; detail: string };

export function NeedsCard({ memberId }: { memberId: string }) {
  const { can } = useMeta();
  const { message } = App.useApp();
  const invalidate = useInvalidateRecords();
  const [dialog, setDialog] = useState<Dialog>(null);
  const [form] = Form.useForm();
  const q = useQuery({ queryKey: ['records', 'identified_need', 'member', memberId], queryFn: () => listRecords('identified_need', { filters: [{ field: 'member_id', op: 'eq', value: memberId }], sort: [{ field: 'created_at', dir: 'desc' }], pageSize: 50 }), enabled: can('identified_need.view') });
  const codes = useClinical<Record<string, Array<{ code: string; description: string }>>>(['need-codes'], dialog?.kind === 'code' ? '/need-codes' : null);
  if (!can('identified_need.view')) return null;
  const rows = q.data?.records ?? [];
  if (!rows.length) return null;
  const run = async (name: string, input: Record<string, unknown>, done: string) => { try { await act(name, input); await q.refetch(); invalidate('diagnosis'); void message.success(done); setDialog(null); } catch (e) { void message.error(errorText(e)); } };
  const open = (kind: 'edit' | 'dismiss' | 'code', n: Record<string, unknown>) => { form.resetFields(); setDialog({ kind, id: String(n.id), domain: String(n.domain), detail: String(n.detail ?? '') }); };
  const may = can('form_response.edit');
  return (
    <Card size="small" title="Social needs" className="ss-gap-bottom">
      {rows.map((n) => (
        <div key={String(n.id)} className="cl-score-row">
          <span><strong>{NEED_DOMAINS.find((d) => d.value === n.domain)?.label}</strong> · {String(n.detail ?? '')} <Typography.Text type="secondary">{String(n.found_by ?? '')}</Typography.Text></span>
          <Space wrap>
            <Tag color={n.status === 'accepted' ? 'blue' : n.status === 'dismissed' ? undefined : 'gold'}>{n.status === 'accepted' ? 'Accepted' : n.status === 'dismissed' ? 'Dismissed' : 'Identified'}</Tag>
            {Boolean(n.code) && <Tag>{String(n.code)}</Tag>}
            {may && n.status === 'identified' && <Button size="small" onClick={() => void run('accept_identified_need', { need_id: n.id }, 'Need accepted')}>Accept</Button>}
            {may && n.status !== 'dismissed' && <Button size="small" onClick={() => open('edit', n)}>Edit</Button>}
            {may && n.status === 'identified' && <Button size="small" onClick={() => open('dismiss', n)}>Dismiss</Button>}
            {can('diagnosis.create') && n.status !== 'dismissed' && !n.diagnosis_id && n.domain !== 'safety' && <Button size="small" onClick={() => open('code', n)}>Add Z code</Button>}
          </Space>
        </div>
      ))}
      <Modal open={dialog?.kind === 'edit'} title="Edit need" okText="Save need" onCancel={() => setDialog(null)} destroyOnHidden onOk={async () => { const v = await form.validateFields(); await run('edit_identified_need', { need_id: dialog!.id, ...v }, 'Need saved'); }}>
        <Form form={form} layout="vertical" requiredMark={false} initialValues={{ domain: dialog?.domain, detail: dialog?.detail }}>
          <Form.Item name="domain" label="Need domain" rules={[{ required: true, message: 'Need domain is required.' }]}><Select options={NEED_DOMAINS} /></Form.Item>
          <Form.Item name="detail" label="Details" rules={[{ required: true, whitespace: true, message: 'Details is required.' }]}><Input.TextArea maxLength={1000} autoSize={{ minRows: 2, maxRows: 5 }} /></Form.Item>
        </Form>
      </Modal>
      <Modal open={dialog?.kind === 'dismiss'} title="Dismiss need" okText="Dismiss need" onCancel={() => setDialog(null)} destroyOnHidden onOk={async () => { const v = await form.validateFields(); await run('dismiss_identified_need', { need_id: dialog!.id, reason: v.reason }, 'Need dismissed'); }}>
        <Form form={form} layout="vertical" requiredMark={false}><Form.Item name="reason" label="Reason" rules={[{ required: true, whitespace: true, message: 'Reason is required.' }]}><Input.TextArea maxLength={1000} autoSize={{ minRows: 2, maxRows: 5 }} /></Form.Item></Form>
      </Modal>
      <Modal open={dialog?.kind === 'code'} title="Add Z code" okText="Add to problem list" onCancel={() => setDialog(null)} destroyOnHidden onOk={async () => { const v = await form.validateFields(); await run('confirm_need_code', { need_id: dialog!.id, code: v.code }, 'Added to the problem list'); }}>
        <Form form={form} layout="vertical" requiredMark={false}><Form.Item name="code" label="Suggested code" rules={[{ required: true, message: 'Code is required.' }]}>
          <Select loading={codes.isLoading} placeholder="Select code" options={(codes.data?.[dialog?.domain ?? ''] ?? []).map((c) => ({ value: c.code, label: `${c.code} ${c.description}` }))} />
        </Form.Item></Form>
      </Modal>
    </Card>
  );
}
