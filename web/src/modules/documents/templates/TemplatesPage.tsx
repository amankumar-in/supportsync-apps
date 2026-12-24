// Document templates: letters, packets, documents to sign, and PDF forms. Precedent: Docusign and Box templates.
import { useQuery } from '@tanstack/react-query';
import { App, Button, Form, Input, Modal, Select, Skeleton } from 'antd';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { act } from '../../../lib/act';
import { api } from '../../../lib/api';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { DataTable } from '../../../platform/DataTable';
import { Head, Nothing, Page, Status } from '../../../ui/Page';
import { errorText } from '../api';

interface Row { id: string; name: string; kind: string; status: string; category: string | null; lawyer_approval: string | null; version: number; times_used: number | null; updated_at: string }
export const KINDS = [{ value: 'letter', label: 'Letter' }, { value: 'packet', label: 'Packet (several pages)' }, { value: 'signable', label: 'Document to sign' }, { value: 'pdf_form', label: 'PDF form to fill in' }];
export const STATUS: Record<string, { tone: 'good' | 'none' | 'warn'; label: string }> = { active: { tone: 'good', label: 'Active' }, draft: { tone: 'warn', label: 'Draft' }, retired: { tone: 'none', label: 'Retired' } };

export function TemplatesPage() {
  const { message } = App.useApp();
  const { can, option } = useMeta();
  const navigate = useNavigate();
  const q = useQuery({ queryKey: ['document-templates'], queryFn: () => api<{ records: Row[] }>('/api/o/document_template/query', { json: { pageSize: 200, sort: [{ field: 'name', dir: 'asc' }] } }).then((r) => r.records) });
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [form] = Form.useForm<{ name: string; kind: string; start?: string }>(); const kind = Form.useWatch('kind', form);
  const starters = useQuery({ queryKey: ['letter-starters'], enabled: adding, staleTime: Infinity, queryFn: () => act<{ starters: Array<{ key: string; label: string; name: string; category: string; body: string }> }>('list_letter_starters', {}).then((r) => r.starters) });
  const make = async () => {
    const values = await form.validateFields().catch(() => null);
    if (!values) return;
    const from = values.kind === 'letter' ? starters.data?.find((s) => s.key === values.start) : undefined; setBusy(true);
    try { const record = await api<{ id: string }>('/api/o/document_template', { json: { name: values.name, kind: values.kind, ...(from ? { category: from.category, body: from.body } : {}) } }); void navigate(`/documents/templates/${record.id}`); }
    catch (error) { void message.error(errorText(error)); }
    finally { setBusy(false); }
  };
  const starter = () => api('/api/documents/starter', { json: {} }).then(() => q.refetch(), (e: unknown) => void message.error(errorText(e)));
  const create = can('document_template.create');
  return (
    <Page>
      <Head title="Document templates" actions={create ? <Button type="primary" onClick={() => { form.resetFields(); setAdding(true); }}>New template</Button> : undefined} />
      {q.isLoading ? <Skeleton active paragraph={{ rows: 6 }} /> : q.error ? <Nothing title={errorText(q.error)} action={<Button onClick={() => void q.refetch()}>Try again</Button>} />
        : !q.data!.length ? <Nothing title="No templates" action={can('setup.customize') ? <Button onClick={() => void starter()}>Add example templates</Button> : undefined} /> : (
          <DataTable<Row> opens={{ to: (r) => `/documents/templates/${r.id}` }} rowKey="id" dataSource={q.data} cards={['Type', 'Status']} pagination={q.data!.length > 50 ? { pageSize: 50 } : false} columns={[
            { title: 'Template', render: (_, r) => <b>{r.name}</b> },
            { title: 'Type', render: (_, r) => KINDS.find((k) => k.value === r.kind)?.label },
            { title: 'Status', render: (_, r) => <><Status tone={STATUS[r.status]?.tone ?? 'none'}>{STATUS[r.status]?.label ?? r.status}</Status>{r.kind === 'signable' && r.status !== 'retired' && !r.lawyer_approval && <> <Status tone="warn">Not approved for real members</Status></>}</> },
            { title: 'Category', render: (_, r) => (r.category ? option('document_category', r.category)?.label : null) },
            { title: 'Version', dataIndex: 'version', align: 'right' },
            { title: 'Times used', align: 'right', render: (_, r) => r.times_used ?? 0 },
            { title: 'Date modified', render: (_, r) => formatDate(r.updated_at) },
          ]} />
        )}
      <Modal open={adding} title="New template" okText="Create template" confirmLoading={busy} onCancel={() => setAdding(false)} onOk={() => void make()} destroyOnHidden>
        <Form form={form} layout="vertical" initialValues={{ kind: 'letter' }}>
          <Form.Item name="kind" required label="Type"><Select options={KINDS} /></Form.Item>
          {kind === 'letter' && <Form.Item name="start" label="Start from"><Select loading={starters.isLoading} allowClear placeholder="A blank page" options={(starters.data ?? []).map((s) => ({ value: s.key, label: s.label }))} onChange={(key: string | undefined) => { const s = starters.data?.find((x) => x.key === key); const typed = form.getFieldValue('name') as string | undefined; if (s && (!typed || starters.data!.some((x) => x.name === typed))) form.setFieldValue('name', s.name); }} /></Form.Item>}
          <Form.Item name="name" label="Name" rules={[{ required: true, whitespace: true, message: 'Name is required.' }]}><Input maxLength={160} /></Form.Item>
        </Form>
      </Modal>
    </Page>
  );
}
