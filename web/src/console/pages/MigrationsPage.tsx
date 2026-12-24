// Every agency's move from its prior system on one list, and the templates the next move starts from. Counts only, never member data.
// Precedent: Salesforce Setup lists. Research: MIGR-118.
import { App, Button, Form, Input, Modal, Tabs, Typography } from 'antd';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { formatDate, formatNumber } from '../../lib/format';
import { StageTag } from '../../modules/migration/bits';
import { DataTable } from '../../platform/DataTable';
import { useConsole } from '../api';
import { PageHead, Problem, QueryState } from '../bits';
import { useSave } from '../useSave';
import { Page, Status as Tag } from '../../ui/Page';
import { Icon } from '../../ui/Icon';

interface Move { id: string; agency_id: string; agency: string; name: string; source_system: string; kind: string; stage: string; stage_label: string; cutover_on: string | null; exceptions: number; review: number; critical: number; lead: string | null }
interface Template { id: string; source_system: string; name: string; notes: string | null; made_by_name: string; made_at: string; files: number }
export function MigrationsPage() {
  const query = useConsole<{ migrations: Move[]; templates: Template[] }>(['migrations'], '/api/console/migrations'); const [params, setParams] = useSearchParams(); const [editing, setEditing] = useState<Template | null>(null); const { save, busy, problem, clear } = useSave(); const { modal } = App.useApp(); const [form] = Form.useForm();
  const remove = (t: Template) => modal.confirm({ title: `Delete ${t.name}?`, content: 'The next migration from this system starts without it.', okText: 'Delete', okButtonProps: { danger: true }, onOk: () => save(`/api/console/migration-templates/${t.id}`, 'DELETE', undefined, 'Template deleted') });
  return (
    <Page>
      <PageHead title="Migrations" />
      <QueryState query={query}>{({ migrations, templates }) => (
        <Tabs activeKey={params.get('tab') ?? 'all'} onChange={(tab) => setParams(tab === 'all' ? {} : { tab }, { replace: true })} items={[
          { key: 'all', label: `Migrations (${migrations.length})`, children: <DataTable<Move> cards={['Stage', 'Cutover date', 'To review', 'Exceptions', 'Lead']} rowKey="id" dataSource={migrations} opens={{ to: (m) => `/console/agencies/${m.agency_id}` }} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No migrations' }} columns={[
            { title: 'Agency', render: (_, m) => <><strong>{m.agency}</strong><div><Typography.Text type="secondary">{m.name}</Typography.Text></div></> }, { title: 'Prior system', dataIndex: 'source_system' }, { title: 'Stage', render: (_, m) => <StageTag stage={m.stage} label={m.stage_label} /> }, { title: 'Data', render: (_, m) => (m.kind === 'real' ? <Tag tone="info">Real</Tag> : <Tag tone="none">Fictional</Tag>) }, { title: 'Cutover date', sorter: (a, b) => (a.cutover_on ?? '9').localeCompare(b.cutover_on ?? '9'), render: (_, m) => formatDate(m.cutover_on) }, { title: 'Exceptions', align: 'right', render: (_, m) => formatNumber(m.exceptions) }, { title: 'To review', align: 'right', render: (_, m) => (m.critical ? <Tag tone="bad">{formatNumber(m.review)} ({formatNumber(m.critical)} critical)</Tag> : formatNumber(m.review)) }, { title: 'Lead', dataIndex: 'lead' },
          ]} /> },
          { key: 'templates', label: `Templates (${templates.length})`, children: <DataTable<Template> rowKey="id" dataSource={templates} opens={{ run: (t) => { clear(); setEditing(t); } }} pagination={false} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No templates' }} columns={[
            { title: 'Name', render: (_, t) => <strong>{t.name}</strong> }, { title: 'Prior system', dataIndex: 'source_system' }, { title: 'Files', dataIndex: 'files', align: 'right' }, { title: 'Made by', dataIndex: 'made_by_name' }, { title: 'Date', render: (_, t) => formatDate(t.made_at) }, { title: '', key: 'x', width: 48, render: (_, t) => <Button type="text" size="small" icon={<Icon name="trash" />} aria-label={`Delete ${t.name}`} onClick={() => remove(t)} /> },
          ]} /> },
        ]} />
      )}</QueryState>
      <Modal open={Boolean(editing)} title="Edit template" okText="Save" confirmLoading={busy} onOk={() => form.submit()} onCancel={() => setEditing(null)} destroyOnHidden>
        <Problem error={problem} />
        <Form key={editing?.id} form={form} layout="vertical" preserve={false} initialValues={editing ?? {}} onFinish={async (v) => { if (await save(`/api/console/migration-templates/${editing!.id}`, 'PATCH', { ...v, notes: v.notes || null }, 'Template saved')) setEditing(null); }}>
          <Form.Item name="name" label="Name" rules={[{ required: true, whitespace: true, message: 'Name is required.' }]}><Input maxLength={120} /></Form.Item><Form.Item name="source_system" label="Prior system" rules={[{ required: true, whitespace: true, message: 'Prior system is required.' }]}><Input maxLength={120} /></Form.Item><Form.Item name="notes" label="Notes"><Input.TextArea maxLength={4000} autoSize={{ minRows: 4 }} /></Form.Item>
        </Form>
      </Modal>
    </Page>
  );
}
