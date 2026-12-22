// Saved replies: templates with merge fields, one version per language, and approval for wording
// that leaves the secure inbox by text or email.
import { CheckCircleOutlined, GlobalOutlined, PlusOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Card, Drawer, Empty, Form, Input, Popconfirm, Result, Segmented, Select, Space, Switch, Tag, Typography } from 'antd';
import { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { listRecords, useDeleteRecord, useSaveRecord } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { PicklistInput } from '../../platform/FieldInput';
import { ChannelTag, PersonPicker, type PersonChoice } from './Bits';
import { errorText, PURPOSE_HELP, PURPOSE_LABELS, type Purpose, smsCount, useBootstrap, useRefreshMessaging } from './data';
import { DataTable } from '../../platform/DataTable';
import '../../styles/messaging.css';

interface VariantDraft { variantOf: Row }
type Row = RecordRow & { name: string; channel: string; purpose: Purpose; language: string; variant_of_id: string | null; folder: string | null; scope: string; subject: string | null; body: string; shortcut: string | null; todo_kind: string | null; approved: boolean | null; active: boolean | null; use_count: number | null };

export function TemplatesPage() {
  const { message } = App.useApp();
  const { can, option, picklist, meta } = useMeta();
  const refreshMessaging = useRefreshMessaging();
  const { data: boot } = useBootstrap(can('conversation.view'));
  const list = useQuery({ queryKey: ['records', 'message_template', 'all'], queryFn: () => listRecords('message_template', { pageSize: 500, sort: [{ field: 'name', dir: 'asc' }] }), enabled: can('message_template.view') });
  const save = useSaveRecord('message_template');
  const remove = useDeleteRecord('message_template');
  const [form] = Form.useForm();
  const [editing, setEditing] = useState<Row | 'new' | VariantDraft | null>(null);
  const [channel, setChannel] = useState<string>('all');
  const [q, setQ] = useState('');
  const [previewFor, setPreviewFor] = useState<PersonChoice | null>(null);
  const [preview, setPreview] = useState<{ body: string; subject: string | null; missing: string[]; language: string | null; usedFallback: boolean } | null>(null);
  const bodyRef = useRef<{ resizableTextArea?: { textArea: HTMLTextAreaElement } }>(null);
  const body = Form.useWatch('body', form) as string | undefined;
  const formChannel = Form.useWatch('channel', form) as string | undefined;
  const formPurpose = Form.useWatch('purpose', form) as Purpose | undefined;
  const toDo = formChannel === 'todo'; const todoKind = Form.useWatch('todo_kind', form) as string | undefined;
  const bodyLabel = !toDo ? 'Message' : todoKind === 'answer' ? 'Question' : todoKind === 'confirm' ? 'Confirmation' : todoKind === 'review' ? 'Text to read' : 'Details';
  const canEdit = can('message_template.edit');
  const canApprove = can('setup.customize');
  const all = useMemo(() => (list.data?.records ?? []) as Row[], [list.data]);
  const roots = useMemo(() => all.filter((t) => !t.variant_of_id).filter((t) => (channel === 'all' || t.channel === channel || (t.channel === 'any' && channel !== 'todo')) && (!q || `${t.name} ${t.body} ${t.shortcut ?? ''}`.toLowerCase().includes(q.toLowerCase()))), [all, channel, q]);
  const variantsOf = (id: string) => all.filter((t) => t.variant_of_id === id);
  const done = async () => { await list.refetch(); void refreshMessaging(); };

  if (!can('message_template.view')) return <Result status="403" title="You don’t have access to message templates" extra={<Link to="/"><Button type="primary">Home</Button></Link>} />;

  const isDraft = (x: Row | 'new' | VariantDraft | null): x is VariantDraft => Boolean(x && x !== 'new' && 'variantOf' in x && typeof x.variantOf === 'object');
  const open = (item: Row | 'new' | VariantDraft) => {
    setEditing(item); setPreview(null); form.resetFields();
    if (item === 'new') form.setFieldsValue({ channel: channel === 'todo' ? 'todo' : 'sms', purpose: 'operational', language: 'english', scope: 'team', active: true, body: '' });
    else if (isDraft(item)) form.setFieldsValue({ name: item.variantOf.name, channel: item.variantOf.channel, purpose: item.variantOf.purpose, todo_kind: item.variantOf.todo_kind, folder: item.variantOf.folder, scope: item.variantOf.scope, subject: item.variantOf.subject, body: item.variantOf.body, active: true, language: undefined });
    else form.setFieldsValue(item);
  };
  const submit = async (values: Record<string, unknown>) => {
    try {
      const variantOf = isDraft(editing) ? editing.variantOf.id : undefined;
      await save.mutateAsync({ id: editing && editing !== 'new' && !isDraft(editing) ? editing.id : undefined, values: { ...values, ...(variantOf ? { variant_of_id: variantOf } : {}) } });
      message.success('Template saved'); setEditing(null); await done();
    } catch (e) { message.error(errorText(e, 'Could not save the template.')); }
  };
  const approve = async (row: Row, approved: boolean) => {
    try { await api(`/api/messaging/templates/${row.id}/approve`, { json: { approved } }); message.success(approved ? 'Approved' : 'Approval withdrawn'); await done(); }
    catch (e) { message.error(errorText(e)); }
  };
  const insert = (key: string) => {
    const el = bodyRef.current?.resizableTextArea?.textArea;
    const current = (form.getFieldValue('body') as string) ?? '';
    const at = el ? el.selectionStart : current.length;
    form.setFieldValue('body', `${current.slice(0, at)}{{${key}}}${current.slice(el ? el.selectionEnd : at)}`);
    el?.focus();
  };
  const runPreview = async () => {
    if (!editing || editing === 'new' || isDraft(editing)) { message.info('Save the template before previewing.'); return; }
    try { setPreview(await api('/api/messaging/templates/render', { json: { templateId: editing.id, person: previewFor ? { object: previewFor.object, id: previewFor.id } : null } })); }
    catch (e) { message.error(errorText(e)); }
  };
  const count = smsCount(body ?? '');
  const editingRow = editing && editing !== 'new' && !isDraft(editing) ? editing : null;
  const languageLabel = (value: string | null) => option('language', value ?? 'english')?.label ?? value ?? 'English';
  const usedLanguages = isDraft(editing) ? [editing.variantOf.language, ...variantsOf(editing.variantOf.id).map((v) => v.language)] : [];

  return (
    <div className="ss-page">
      <header className="ss-page-head">
        <div><Typography.Title level={3} className="ss-page-title">Message templates</Typography.Title></div>
        {can('message_template.create') && <Button type="primary" icon={<PlusOutlined />} onClick={() => open('new')}>New template</Button>}
      </header>
      {boot && !boot.settings.freeTextSms && <Alert type="info" showIcon className="ss-gap-bottom" title="Texts use approved templates only" description={can('setup.integrations') ? <Link to="/setup/messaging">Change in Setup</Link> : 'An administrator can change this in Setup.'} />}
      <Card>
        <div className="ss-list-toolbar">
          <Segmented value={channel} onChange={(v) => setChannel(String(v))} options={[{ value: 'all', label: 'All' }, { value: 'sms', label: 'Texts' }, { value: 'email', label: 'Email' }, { value: 'secure', label: 'Secure messages' }, { value: 'todo', label: 'Member to-dos' }]} />
          <Input.Search allowClear placeholder="Search templates" onChange={(e) => setQ(e.target.value)} className="ss-list-search" aria-label="Search templates" />
        </div>
        <DataTable<Row> opens={{ run: (row) => open(row) }} rowKey="id" loading={list.isLoading} dataSource={roots} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }}
          locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={q ? 'No templates' : 'No templates yet'} /> }}
          expandable={{ rowExpandable: (row) => variantsOf(row.id).length > 0, expandedRowRender: (row) => (
            <DataTable<Row> opens={{ run: (v) => open(v) }} rowKey="id" size="small" pagination={false} dataSource={variantsOf(row.id)} showHeader={false} columns={[
              { render: (_, v) => <Space><GlobalOutlined /><Button type="link" onClick={() => open(v)}>{languageLabel(v.language)}</Button></Space> },
              { dataIndex: 'body', render: (v: string) => <span className="msg-cell-body">{v}</span> },
              { render: (_, v) => (v.approved ? <Tag color="success" icon={<CheckCircleOutlined />}>Approved</Tag> : <Space><Tag color="warning">Not approved</Tag>{canApprove && <Button size="small" onClick={() => void approve(v, true)}>Approve</Button>}</Space>) },
            ]} />
          ) }}
          columns={[
            { title: 'Template', dataIndex: 'name', render: (name: string, row) => <Space orientation="vertical" size={0}><Button type="link" className="msg-cell-link" onClick={() => open(row)}>{name}</Button>{row.shortcut ? <span className="msg-quiet">/{row.shortcut}</span> : null}</Space> },
            { title: 'Channel', dataIndex: 'channel', render: (v: string) => (v === 'any' ? 'Any' : <ChannelTag channel={v} />) },
            { title: 'Purpose', dataIndex: 'purpose', render: (v: Purpose, row) => (row.channel === 'todo' ? option('todo_kind', row.todo_kind ?? '')?.label : PURPOSE_LABELS[v] ?? v) },
            { title: 'Message', dataIndex: 'body', render: (v: string) => <span className="msg-cell-body">{v}</span> },
            { title: 'Languages', render: (_, row) => <Space size={4} wrap><Tag>{languageLabel(row.language)}</Tag>{variantsOf(row.id).map((v) => <Tag key={v.id} color={v.approved ? undefined : 'warning'}>{languageLabel(v.language)}</Tag>)}{canEdit && <Button size="small" type="link" onClick={() => open({ variantOf: row })}>Add language</Button>}</Space> },
            { title: 'Approved', dataIndex: 'approved', render: (v: boolean | null, row) => (v ? <Space><Tag color="success" icon={<CheckCircleOutlined />}>Approved</Tag>{canApprove && <Button size="small" type="link" onClick={() => void approve(row, false)}>Withdraw approval</Button>}</Space> : canApprove ? <Button size="small" onClick={() => void approve(row, true)}>Approve</Button> : <Tag>Not approved</Tag>) },
            { title: 'Used', dataIndex: 'use_count', align: 'right', render: (v: number | null) => v ?? 0 },
            { title: 'In use', dataIndex: 'active', render: (v: boolean | null, row) => <Switch size="small" checked={v !== false} disabled={!canEdit} aria-label={`${row.name} in use`} onChange={async (next) => { try { await save.mutateAsync({ id: row.id, values: { active: next } }); await done(); } catch (e) { message.error(errorText(e)); } }} /> },
          ]} />
      </Card>
      <Drawer title={editing === 'new' ? 'New template' : isDraft(editing) ? `Add language · ${editing.variantOf.name}` : `Template: ${editingRow?.name ?? ''}`} open={Boolean(editing)} onClose={() => setEditing(null)} size="large" destroyOnHidden
        extra={<Space>{editingRow && can('message_template.delete') && <Popconfirm title="Delete this template?" okText="Delete" onConfirm={async () => { try { await remove.mutateAsync(editingRow.id); setEditing(null); await done(); } catch (e) { message.error(errorText(e)); } }}><Button danger>Delete</Button></Popconfirm>}{canEdit && <Button type="primary" loading={save.isPending} onClick={() => form.submit()}>Save</Button>}</Space>}>
        <Form form={form} layout="vertical" onFinish={(v) => void submit(v)} disabled={!canEdit}>
          <Form.Item name="name" label="Name" rules={[{ required: true, message: 'Name is required.' }]}><Input maxLength={120} /></Form.Item>
          <Space size="middle" wrap className="msg-form-row">
            <Form.Item name="channel" label="Channel" rules={[{ required: true }]}><PicklistInput picklist="template_channel" /></Form.Item>
            <Form.Item name="language" label="Language" rules={[{ required: true, message: 'Language is required.' }]}>
              <Select className="msg-form-select" showSearch={{ optionFilterProp: 'label' }} options={(picklist('language')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label, disabled: usedLanguages.includes(o.value) }))} />
            </Form.Item>
            <Form.Item name="folder" label="Folder"><PicklistInput picklist="template_folder" /></Form.Item>
            <Form.Item name="scope" label="Scope"><PicklistInput picklist="template_scope" /></Form.Item>
          </Space>
          {toDo ? <Form.Item name="todo_kind" label="Type" rules={[{ required: true, message: 'Type is required.' }]}><PicklistInput picklist="todo_kind" disabled={isDraft(editing) || Boolean(editingRow?.variant_of_id)} /></Form.Item> : <Form.Item name="purpose" label="Purpose" extra={formPurpose ? PURPOSE_HELP[formPurpose] : undefined} rules={[{ required: true }]}><PicklistInput picklist="message_purpose" /></Form.Item>}
          {toDo && <Form.Item name="subject" label="Title" extra="Do not include a diagnosis or service name. The title can show on a lock screen." rules={[{ required: true, whitespace: true, message: 'Title is required.' }]}><Input maxLength={160} /></Form.Item>}
          {formChannel === 'email' || formChannel === 'any' ? <Form.Item name="subject" label="Email subject" extra="Keep it neutral. Subjects can show on a locked screen."><Input maxLength={200} /></Form.Item> : null}
          <Form.Item label={bodyLabel} required extra={toDo ? undefined : formChannel === 'sms' ? `${count.length} ${count.length === 1 ? 'character' : 'characters'}${count.segments > 1 ? ` · ${count.segments} parts` : ''} · Agency name and opt-out line are added` : 'Agency name and opt-out line are added.'}>
            <Form.Item name="body" noStyle rules={[{ required: true, message: `${bodyLabel} is required.` }]}><Input.TextArea ref={bodyRef as never} autoSize={{ minRows: 4, maxRows: 14 }} /></Form.Item>
            {!toDo && <><div className="msg-merge-fields"><span className="msg-quiet">Insert:</span>{(boot?.mergeFields ?? []).map((f) => <Button key={f.key} size="small" onClick={() => insert(f.key)}>{f.label}</Button>)}</div>
            <Typography.Text type="secondary">Fallback format: {'{{person.preferred_name|there}}'}</Typography.Text></>}
          </Form.Item>
          {!toDo && <Form.Item name="shortcut" label="Shortcut"><Input maxLength={30} prefix="/" className="msg-form-select" /></Form.Item>}
          <Form.Item name="active" label="In use" valuePropName="checked"><Switch /></Form.Item>
        </Form>
        {editingRow && editingRow.channel !== 'todo' && (
          <Card size="small" title="Preview" className="ss-gap-top">
            <Space.Compact className="ss-full"><PersonPicker value={previewFor} onChange={setPreviewFor} placeholder="Select recipient" /><Button onClick={() => void runPreview()}>Preview</Button></Space.Compact>
            {preview && (
              <div className="ss-gap-top">
                {preview.usedFallback && <Tag color="warning">No version in the recipient’s language · Using {languageLabel(preview.language)}</Tag>}
                {preview.missing.length > 0 && <Tag color="error">Missing: {preview.missing.join(', ')}</Tag>}
                <div className="msg-outside-preview">{preview.subject ? <strong className="msg-outside-subject">{preview.subject}</strong> : null}{preview.body}</div>
              </div>
            )}
            <Typography.Paragraph type="secondary" className="ss-gap-top">{editingRow.approved ? `Approved${editingRow.approved_by ? ` · ${meta.people.find((p) => p.id === editingRow.approved_by)?.name ?? 'Administrator'}` : ''}. Changing the wording withdraws the approval.` : 'Not approved'}</Typography.Paragraph>
          </Card>
        )}
      </Drawer>
    </div>
  );
}
