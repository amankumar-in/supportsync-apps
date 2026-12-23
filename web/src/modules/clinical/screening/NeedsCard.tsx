// Social needs found by screens: a person accepts, changes or dismisses each, and picks and confirms a Z code before it reaches the problem list.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Dropdown, Form, Input, Modal, Select } from 'antd';
import { useState } from 'react';
import { useMeta } from '../../../lib/meta';
import { listRecords, useInvalidateRecords } from '../../../lib/records';
import { DataTable } from '../../../platform/DataTable';
import { Icon } from '../../../ui/Icon';
import { Section, Status } from '../../../ui/Page';
import { act } from '../../cards/data';
import { errorText, useClinical } from '../api';
import '../../../styles/assessment.css';

export const NEED_DOMAINS = [{ value: 'food', label: 'Food' }, { value: 'housing', label: 'Housing' }, { value: 'transportation', label: 'Transportation' }, { value: 'utilities', label: 'Utilities' }, { value: 'safety', label: 'Safety' }, { value: 'finance', label: 'Finance' }, { value: 'employment', label: 'Employment' }, { value: 'education', label: 'Education' }];
/** Where the codes that are offered come from, in the words of api/src/modules/clinical/needs.ts. */
const CODE_SOURCE = 'State priority codes: All Plan Letter 21-009, revised Feb 3, 2022. Which code belongs to which need: not confirmed.';
type Dialog = null | { kind: 'edit' | 'dismiss' | 'code'; id: string; domain: string; detail: string };
type Need = Record<string, unknown> & { id: string; status: string; domain: string };

export function useNeeds(memberId: string) {
  const { can } = useMeta();
  return useQuery({ queryKey: ['records', 'identified_need', 'member', memberId], queryFn: () => listRecords('identified_need', { filters: [{ field: 'member_id', op: 'eq', value: memberId }], sort: [{ field: 'created_at', dir: 'desc' }], pageSize: 50 }), enabled: can('identified_need.view') });
}

export function NeedsCard({ memberId }: { memberId: string }) {
  const { can } = useMeta();
  const { message } = App.useApp();
  const invalidate = useInvalidateRecords();
  const [dialog, setDialog] = useState<Dialog>(null);
  const [form] = Form.useForm();
  const q = useNeeds(memberId);
  const codes = useClinical<Record<string, Array<{ code: string; description: string; priority?: boolean }>>>(['need-codes'], dialog?.kind === 'code' ? '/need-codes' : null);
  const rows = (q.data?.records ?? []) as unknown as Need[];
  if (!rows.length) return null;
  const run = async (name: string, input: Record<string, unknown>, done: string) => { try { await act(name, input); await q.refetch(); invalidate('diagnosis'); void message.success(done); setDialog(null); } catch (e) { void message.error(errorText(e)); } };
  const open = (kind: 'edit' | 'dismiss' | 'code', n: Need) => { form.resetFields(); setDialog({ kind, id: n.id, domain: n.domain, detail: String(n.detail ?? '') }); };
  const may = can('form_response.edit');
  const more = (n: Need) => [
    ...(may && n.status !== 'dismissed' ? [{ key: 'edit', label: 'Edit', onClick: () => open('edit', n) }] : []),
    ...(can('diagnosis.create') && n.status !== 'dismissed' && !n.diagnosis_id && n.domain !== 'safety' ? [{ key: 'code', label: 'Add Z code', onClick: () => open('code', n) }] : []),
    ...(may && n.status === 'identified' ? [{ key: 'dismiss', label: 'Dismiss', onClick: () => open('dismiss', n) }] : []),
  ];
  return (
    <Section title="Social needs">
      <DataTable<Need> rowKey="id" opens={null} dataSource={rows} pagination={{ pageSize: 10, hideOnSinglePage: true }} cards={['Status']}
        columns={[
          { title: 'Need', key: 'n', render: (_, n) => <div><strong>{NEED_DOMAINS.find((d) => d.value === n.domain)?.label}</strong><div>{String(n.detail ?? '')}</div></div> },
          { title: 'Found by', key: 'f', render: (_, n) => String(n.found_by ?? '') },
          { title: 'Status', key: 's', render: (_, n) => <Status tone={n.status === 'accepted' ? 'good' : n.status === 'dismissed' ? 'none' : 'warn'}>{n.status === 'accepted' ? 'Accepted' : n.status === 'dismissed' ? 'Dismissed' : 'Identified'}</Status> },
          { title: 'Code', key: 'c', render: (_, n) => String(n.code ?? '') },
          { title: '', key: 'a', align: 'right', render: (_, n) => <span className="rs-acts">{may && n.status === 'identified' && <Button size="small" onClick={() => void run('accept_identified_need', { need_id: n.id }, 'Need accepted')}>Accept</Button>}{more(n).length > 0 && <Dropdown trigger={['click']} menu={{ items: more(n) }}><Button size="small" type="text" aria-label="More actions" icon={<Icon name="more" />} /></Dropdown>}</span> },
        ]} />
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
        <Form form={form} layout="vertical" requiredMark={false}><Form.Item name="code" label="Suggested code" extra={CODE_SOURCE} rules={[{ required: true, message: 'Code is required.' }]}>
          <Select loading={codes.isLoading} placeholder="Select code" popupMatchSelectWidth={false} classNames={{ popup: { root: 'rs-codes' } }} options={(codes.data?.[dialog?.domain ?? ''] ?? []).map((c) => ({ value: c.code, label: `${c.code} ${c.description}${c.priority ? ' · State priority' : ''}` }))} />
        </Form.Item></Form>
      </Modal>
    </Section>
  );
}
