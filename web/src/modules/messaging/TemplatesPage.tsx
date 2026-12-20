// Saved replies: templates with merge fields, one version per language, and approval for wording
// that leaves the secure inbox by text or email.
import { CheckCircleOutlined, GlobalOutlined, PlusOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Card, Drawer, Empty, Form, Input, Popconfirm, Result, Segmented, Select, Space, Switch, Table, Tag, Typography } from 'antd';
import { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { api } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { listRecords, useDeleteRecord, useSaveRecord } from '../../lib/records';
import type { RecordRow } from '../../lib/types';
import { PicklistInput } from '../../platform/FieldInput';
import { ChannelTag, PersonPicker, type PersonChoice } from './Bits';
import { errorText, PURPOSE_HELP, PURPOSE_LABELS, type Purpose, smsCount, useBootstrap, useRefreshMessaging } from './data';
import '../../styles/messaging.css';

interface VariantDraft { variantOf: Row }
type Row = RecordRow & { name: string; channel: string; purpose: Purpose; language: string; variant_of_id: string | null; folder: string | null; scope: string; subject: string | null; body: string; shortcut: string | null; approved: boolean | null; active: boolean | null; use_count: number | null };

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
  const canEdit = can('message_template.edit');
  const canApprove = can('setup.customize');
  const all = useMemo(() => (list.data?.records ?? []) as Row[], [list.data]);
  const roots = useMemo(() => all.filter((t) => !t.variant_of_id).filter((t) => (channel === 'all' || t.channel === channel || t.channel === 'any') && (!q || `${t.name} ${t.body} ${t.shortcut ?? ''}`.toLowerCase().includes(q.toLowerCase()))), [all, channel, q]);
  const variantsOf = (id: string) => all.filter((t) => t.variant_of_id === id);
  const done = async () => { await list.refetch(); void refreshMessaging(); };

  if (!can('message_template.view')) return <Result status="403" title="Your role cannot open message templates" extra={<Link to="/"><Button type="primary">Go home</Button></Link>} />;

  const isDraft = (x: Row | 'new' | VariantDraft | null): x is VariantDraft => Boolean(x && x !== 'new' && 'variantOf' in x && typeof x.variantOf === 'object');
  const open = (item: Row | 'new' | VariantDraft) => {
    setEditing(item); setPreview(null); form.resetFields();
    if (item === 'new') form.setFieldsValue({ channel: 'sms', purpose: 'operational', language: 'english', scope: 'team', active: true, body: '' });
    else if (isDraft(item)) form.setFieldsValue({ name: item.variantOf.name, channel: item.variantOf.channel, purpose: item.variantOf.purpose, folder: item.variantOf.folder, scope: item.variantOf.scope, subject: item.variantOf.subject, body: item.variantOf.body, active: true, language: undefined });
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
    try { await api(`/api/messaging/templates/${row.id}/approve`, { json: { approved } }); message.success(approved ? 'Approved for texts and email' : 'Approval withdrawn'); await done(); }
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
    if (!editing || editing === 'new' || isDraft(editing)) { message.info('Save the template first, then preview it for a person.'); return; }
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
        <div><Typography.Title level={3} className="ss-page-title">Message templates</Typography.Title><Typography.Text type="secondary">Saved replies with merge fields. Add a version for each language; the person’s written language picks the version.</Typography.Text></div>
        {can('message_template.create') && <Button type="primary" icon={<PlusOutlined />} onClick={() => open('new')}>New template</Button>}
      </header>
      {boot && !boot.settings.freeTextSms && <Alert type="info" showIcon className="ss-gap-bottom" title="Texts use approved templates only." description={<span>Staff pick a template when they text; they cannot type their own wording. {can('setup.integrations') ? <Link to="/setup/messaging">Change this in Setup</Link> : 'An administrator can change this in Setup.'}</span>} />}
      <Card>
        <div className="ss-list-toolbar">
          <Segmented value={channel} onChange={(v) => setChannel(String(v))} options={[{ value: 'all', label: 'All' }, { value: 'sms', label: 'Texts' }, { value: 'email', label: 'Email' }, { value: 'secure', label: 'Secure messages' }]} />
          <Input.Search allowClear placeholder="Search templates" onChange={(e) => setQ(e.target.value)} className="ss-list-search" aria-label="Search templates" />
        </div>
        <Table<Row> rowKey="id" loading={list.isLoading} dataSource={roots} pagination={{ pageSize: 25, hideOnSinglePage: true }} scroll={{ x: 'max-content' }}
          locale={{ emptyText: <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={q ? 'No templates match' : 'No templates yet'} /> }}
          expandable={{ rowExpandable: (row) => variantsOf(row.id).length > 0, expandedRowRender: (row) => (
            <Table<Row> rowKey="id" size="small" pagination={false} dataSource={variantsOf(row.id)} showHeader={false} columns={[
              { render: (_, v) => <Space><GlobalOutlined /><Button type="link" onClick={() => open(v)}>{languageLabel(v.language)}</Button></Space> },
              { dataIndex: 'body', render: (v: string) => <span className="msg-cell-body">{v}</span> },
              { render: (_, v) => (v.approved ? <Tag color="success" icon={<CheckCircleOutlined />}>Approved</Tag> : <Space><Tag color="warning">Not approved</Tag>{canApprove && <Button size="small" onClick={() => void approve(v, true)}>Approve</Button>}</Space>) },
            ]} />
          ) }}
          columns={[
            { title: 'Template', dataIndex: 'name', render: (name: string, row) => <Space orientation="vertical" size={0}><Button type="link" className="msg-cell-link" onClick={() => open(row)}>{name}</Button>{row.shortcut ? <span className="msg-quiet">/{row.shortcut}</span> : null}</Space> },
            { title: 'Channel', dataIndex: 'channel', render: (v: string) => (v === 'any' ? 'Any' : <ChannelTag channel={v} />) },
            { title: 'Purpose', dataIndex: 'purpose', render: (v: Purpose) => PURPOSE_LABELS[v] ?? v },
            { title: 'Message', dataIndex: 'body', render: (v: string) => <span className="msg-cell-body">{v}</span> },
            { title: 'Languages', render: (_, row) => <Space size={4} wrap><Tag>{languageLabel(row.language)}</Tag>{variantsOf(row.id).map((v) => <Tag key={v.id} color={v.approved ? undefined : 'warning'}>{languageLabel(v.language)}</Tag>)}{canEdit && <Button size="small" type="link" onClick={() => open({ variantOf: row })}>Add language</Button>}</Space> },
            { title: 'Approved', dataIndex: 'approved', render: (v: boolean | null, row) => (v ? <Space><Tag color="success" icon={<CheckCircleOutlined />}>Approved</Tag>{canApprove && <Button size="small" type="link" onClick={() => void approve(row, false)}>Withdraw</Button>}</Space> : canApprove ? <Button size="small" onClick={() => void approve(row, true)}>Approve</Button> : <Tag>Not approved</Tag>) },
            { title: 'Used', dataIndex: 'use_count', align: 'right', render: (v: number | null) => v ?? 0 },
            { title: 'In use', dataIndex: 'active', render: (v: boolean | null, row) => <Switch size="small" checked={v !== false} disabled={!canEdit} aria-label={`${row.name} in use`} onChange={async (next) => { try { await save.mutateAsync({ id: row.id, values: { active: next } }); await done(); } catch (e) { message.error(errorText(e)); } }} /> },
          ]} />
      </Card>
      <Drawer title={editing === 'new' ? 'New template' : isDraft(editing) ? `Add a language: ${editing.variantOf.name}` : `Template: ${editingRow?.name ?? ''}`} open={Boolean(editing)} onClose={() => setEditing(null)} size="large" destroyOnHidden
        extra={<Space>{editingRow && can('message_template.delete') && <Popconfirm title="Delete this template?" okText="Delete" onConfirm={async () => { try { await remove.mutateAsync(editingRow.id); setEditing(null); await done(); } catch (e) { message.error(errorText(e)); } }}><Button danger>Delete</Button></Popconfirm>}{canEdit && <Button type="primary" loading={save.isPending} onClick={() => form.submit()}>Save</Button>}</Space>}>
        <Form form={form} layout="vertical" onFinish={(v) => void submit(v)} disabled={!canEdit}>
          <Form.Item name="name" label="Name" rules={[{ required: true, message: 'Give the template a name.' }]}><Input maxLength={120} /></Form.Item>
          <Space size="middle" wrap className="msg-form-row">
            <Form.Item name="channel" label="Channel" rules={[{ required: true }]}><PicklistInput picklist="template_channel" /></Form.Item>
            <Form.Item name="language" label="Language" rules={[{ required: true, message: 'Choose a language.' }]}>
              <Select className="msg-form-select" showSearch={{ optionFilterProp: 'label' }} options={(picklist('language')?.options ?? []).filter((o) => o.active !== false).map((o) => ({ value: o.value, label: o.label, disabled: usedLanguages.includes(o.value) }))} />
            </Form.Item>
            <Form.Item name="folder" label="Folder"><PicklistInput picklist="template_folder" /></Form.Item>
            <Form.Item name="scope" label="Who can use it"><PicklistInput picklist="template_scope" /></Form.Item>
          </Space>
          <Form.Item name="purpose" label="Purpose" extra={formPurpose ? PURPOSE_HELP[formPurpose] : undefined} rules={[{ required: true }]}><PicklistInput picklist="message_purpose" /></Form.Item>
          {formChannel === 'email' || formChannel === 'any' ? <Form.Item name="subject" label="Email subject" extra="Keep it neutral. A subject can show on a locked screen."><Input maxLength={200} /></Form.Item> : null}
          <Form.Item label="Message" required extra={formChannel === 'sms' ? `${count.length} characters before your agency name and the opt-out line are added${count.segments > 1 ? `; sent as ${count.segments} parts` : ''}.` : 'Your agency name and the way to opt out are added to texts and email for you.'}>
            <Form.Item name="body" noStyle rules={[{ required: true, message: 'Write the message.' }]}><Input.TextArea ref={bodyRef as never} autoSize={{ minRows: 4, maxRows: 14 }} /></Form.Item>
            <div className="msg-merge-fields"><span className="msg-quiet">Insert:</span>{(boot?.mergeFields ?? []).map((f) => <Button key={f.key} size="small" onClick={() => insert(f.key)}>{f.label}</Button>)}</div>
            <Typography.Text type="secondary">Write {'{{person.preferred_name|there}}'} to use “there” when a value is missing.</Typography.Text>
          </Form.Item>
          <Form.Item name="shortcut" label="Shortcut" extra="A short word people can search for in the reply box."><Input maxLength={30} prefix="/" className="msg-form-select" /></Form.Item>
          <Form.Item name="active" label="In use" valuePropName="checked"><Switch /></Form.Item>
        </Form>
        {editingRow && (
          <Card size="small" title="Preview as recipient" className="ss-gap-top">
            <Space.Compact className="ss-full"><PersonPicker value={previewFor} onChange={setPreviewFor} placeholder="Choose a recipient (optional)" /><Button onClick={() => void runPreview()}>Preview</Button></Space.Compact>
            {preview && (
              <div className="ss-gap-top">
                {preview.usedFallback && <Tag color="warning">No version in their language. Using {languageLabel(preview.language)}.</Tag>}
                {preview.missing.length > 0 && <Tag color="error">Missing: {preview.missing.join(', ')}</Tag>}
                <div className="msg-outside-preview">{preview.subject ? <strong className="msg-outside-subject">{preview.subject}</strong> : null}{preview.body}</div>
              </div>
            )}
            <Typography.Paragraph type="secondary" className="ss-gap-top">{editingRow.approved ? `Approved${editingRow.approved_by ? ` by ${meta.people.find((p) => p.id === editingRow.approved_by)?.name ?? 'an administrator'}` : ''}. Changing the wording withdraws the approval until someone approves the new wording.` : 'Not approved for texts or email yet.'}</Typography.Paragraph>
          </Card>
        )}
      </Drawer>
    </div>
  );
}
