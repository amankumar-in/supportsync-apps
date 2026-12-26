// Document templates: letters, packets, documents to sign, and PDF forms. Precedent: Docusign and Box templates.
import { useQuery } from '@tanstack/react-query';
import { App, AutoComplete, Button, Form, Input, Modal, Select, Skeleton } from 'antd';
import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { act } from '../../../lib/act';
import { api } from '../../../lib/api';
import { formatDate } from '../../../lib/format';
import { useMeta } from '../../../lib/meta';
import { DataTable } from '../../../platform/DataTable';
import '../../../styles/documents-sign.css';
import { Icon } from '../../../ui/Icon';
import { Head, Nothing, Page, Status } from '../../../ui/Page';
import { errorText } from '../api';
import { useForms } from '../../consents/data';

interface Row { id: string; name: string; kind: string; status: string; folder: string | null; program_ids: string[] | null; role_ids: string[] | null; category: string | null; version: number; times_used: number | null; updated_at: string; consent_type: string | null; lawyer_approval: string | null; approved_at: string | null }
/** Whether the agency's own wording may go to a real member. A PDF form is its publisher's wording, and a consent form is approved on its own page. */
export const approvalOf = (t: Pick<Row, 'kind' | 'consent_type' | 'lawyer_approval' | 'approved_at'>): { tone: 'good' | 'warn'; label: string } | null => (t.kind === 'pdf_form' || t.consent_type ? null : t.approved_at || t.lawyer_approval?.trim() ? { tone: 'good', label: 'Approved' } : { tone: 'warn', label: 'Not approved' });
export const KINDS = [{ value: 'letter', label: 'Letter' }, { value: 'packet', label: 'Packet (several pages)' }, { value: 'signable', label: 'Document to sign' }, { value: 'pdf_form', label: 'PDF form to fill in' }];
export const STATUS: Record<string, { tone: 'good' | 'none' | 'warn'; label: string }> = { active: { tone: 'good', label: 'Active' }, draft: { tone: 'warn', label: 'Draft' }, retired: { tone: 'none', label: 'Retired' } };

const NO_FOLDER = '-';
const sharedWith = (r: Row) => [r.program_ids?.length ? `${r.program_ids.length} ${r.program_ids.length === 1 ? 'program' : 'programs'}` : null, r.role_ids?.length ? `${r.role_ids.length} ${r.role_ids.length === 1 ? 'role' : 'roles'}` : null].filter(Boolean).join(', ') || 'Everyone';

export function TemplatesPage() {
  const { message } = App.useApp();
  const { can, option } = useMeta();
  const navigate = useNavigate();
  const q = useQuery({ queryKey: ['document-templates'], queryFn: () => api<{ records: Row[] }>('/api/o/document_template/query', { json: { pageSize: 200, sort: [{ field: 'name', dir: 'asc' }] } }).then((r) => r.records) });
  const [params, setParams] = useSearchParams();
  const [search, setSearch] = useState('');
  const folder = params.get('folder'); const kind = params.get('type');
  const put = (key: string, value: string | undefined) => setParams((p) => { if (value) p.set(key, value); else p.delete(key); return p; }, { replace: true });
  const all = q.data ?? []; const folders = [...new Set(all.flatMap((r) => (r.folder ? [r.folder] : [])))].sort((a, b) => a.localeCompare(b));
  const rows = all.filter((r) => (!folder || (folder === NO_FOLDER ? !r.folder : r.folder === folder)) && (!kind || r.kind === kind) && (!search.trim() || r.name.toLowerCase().includes(search.trim().toLowerCase())));
  const count = (f: string) => all.filter((r) => (f === NO_FOLDER ? !r.folder : r.folder === f)).length;
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [form] = Form.useForm<{ name: string; kind: string; folder?: string; start?: string }>(); const newKind = Form.useWatch('kind', form);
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
  // Whether a consent form can be given to a member is decided on Consent forms: this list says the same.
  const forms = useForms(can('consent.view'));
  const create = can('document_template.create');
  return (
    <Page>
      <Head title="Document templates" actions={create ? <Button type="primary" onClick={() => { form.resetFields(); if (folder && folder !== NO_FOLDER) form.setFieldValue('folder', folder); setAdding(true); }}>New template</Button> : undefined} />
      {q.isLoading ? <Skeleton active paragraph={{ rows: 6 }} /> : q.error ? <Nothing title={errorText(q.error)} action={<Button onClick={() => void q.refetch()}>Try again</Button>} />
        : !q.data!.length ? <Nothing title="No templates" action={can('setup.customize') ? <Button onClick={() => void starter()}>Add example templates</Button> : undefined} /> : (<>
          <div className="sg-filters l-flex l-wrap l-g8 l-mb12">
            <Input allowClear prefix={<Icon name="search" />} placeholder="Search templates" aria-label="Search templates" value={search} onChange={(e) => setSearch(e.target.value)} />
            {folders.length > 0 && <Select allowClear placeholder="All folders" aria-label="Folder" value={folder ?? undefined} onChange={(v) => put('folder', v)} options={[...folders.map((f) => ({ value: f, label: `${f} (${count(f)})` })), ...(count(NO_FOLDER) ? [{ value: NO_FOLDER, label: `No folder (${count(NO_FOLDER)})` }] : [])]} />}
            <Select allowClear placeholder="All types" aria-label="Type" value={kind ?? undefined} onChange={(v) => put('type', v)} options={KINDS} />
          </div>
          {!rows.length ? <Nothing title="No results" /> : <DataTable<Row> opens={{ to: (r) => `/documents/templates/${r.id}` }} rowKey="id" dataSource={rows} cards={['Folder', 'Type', 'Status', 'Approval']} pagination={rows.length > 50 ? { pageSize: 50 } : false} columns={[
            { title: 'Template', render: (_, r) => <b>{r.name}</b> },
            ...(folders.length ? [{ title: 'Folder', render: (_: unknown, r: Row) => r.folder }] : []),
            { title: 'Type', render: (_, r) => KINDS.find((k) => k.value === r.kind)?.label },
            { title: 'Status', render: (_, r) => { const consent = forms.data?.forms.find((f) => f.key === r.id); return consent?.active && !consent.ready ? <Status tone="warn">Not ready</Status> : <><Status tone={STATUS[r.status]?.tone ?? 'none'}>{STATUS[r.status]?.label ?? r.status}</Status>{r.kind === 'signable' && r.status !== 'retired' && !r.lawyer_approval && <> <Status tone="warn">Not approved for real members</Status></>}</>; } },
            ...(rows.some((r) => approvalOf(r)) ? [{ title: 'Approval', render: (_: unknown, r: Row) => { const a = approvalOf(r); return a && <Status tone={a.tone}>{a.label}</Status>; } }] : []),
            { title: 'Category', render: (_, r) => (r.category ? option('document_category', r.category)?.label : null) },
            { title: 'Shared with', render: (_, r) => sharedWith(r) },
            { title: 'Version', dataIndex: 'version', align: 'right' },
            { title: 'Times used', align: 'right', render: (_, r) => r.times_used ?? 0 },
            { title: 'Date modified', render: (_, r) => formatDate(r.updated_at) },
          ]} />}
        </>)}
      <Modal open={adding} title="New template" okText="Create template" confirmLoading={busy} onCancel={() => setAdding(false)} onOk={() => void make()} destroyOnHidden>
        <Form form={form} layout="vertical" initialValues={{ kind: 'letter' }}>
          <Form.Item name="kind" required label="Type"><Select options={KINDS} /></Form.Item>
          {newKind === 'letter' && <Form.Item name="start" label="Start from"><Select loading={starters.isLoading} allowClear placeholder="A blank page" options={(starters.data ?? []).map((s) => ({ value: s.key, label: s.label }))} onChange={(key: string | undefined) => { const s = starters.data?.find((x) => x.key === key); const typed = form.getFieldValue('name') as string | undefined; if (s && (!typed || starters.data!.some((x) => x.name === typed))) form.setFieldValue('name', s.name); }} /></Form.Item>}
          <Form.Item name="name" label="Name" rules={[{ required: true, whitespace: true, message: 'Name is required.' }]}><Input maxLength={160} /></Form.Item>
          <Form.Item name="folder" label="Folder"><AutoComplete allowClear options={folders.map((f) => ({ value: f }))}><Input maxLength={80} /></AutoComplete></Form.Item>
        </Form>
      </Modal>
    </Page>
  );
}
