// The agency's library of goal and action templates for care plans (/care-plans/library).
import { DeleteOutlined, PlusOutlined, SearchOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { App, AutoComplete, Button, Drawer, Dropdown, Empty, Form, Input, InputNumber, Radio, Segmented, Select, Tag, Typography } from 'antd';
import { useEffect, useMemo, useState } from 'react';
import { useMeta } from '../../../lib/meta';
import { PicklistInput } from '../../../platform/FieldInput';
import { cPost, errorText, useRefreshClinical } from '../api';
import { LoadError, PageHead, PickTag, usePickLabel } from '../shared';
import { FREQUENCIES, queryRows, removeRow, saveRow, type TemplateRow } from './data';
import { DataTable } from '../../../platform/DataTable';

function TemplateDrawer({ open, template, kind, onClose, onSaved }: { open: boolean; template: TemplateRow | null; kind: 'goal' | 'intervention'; onClose: () => void; onSaved: () => void }) {
  const [form] = Form.useForm();
  const { message } = App.useApp();
  const [saving, setSaving] = useState(false);
  const current = Form.useWatch('kind', form) ?? kind;
  useEffect(() => {
    if (!open) return;
    form.resetFields();
    form.setFieldsValue(template ? { ...template, interventions: template.interventions ?? [], objectives: template.objectives ?? [] } : { kind, status: 'active', interventions: [], objectives: [], core_services: [] });
  }, [open, template, kind, form]);
  const save = async () => {
    try {
      const values = await form.validateFields();
      setSaving(true);
      await saveRow('care_plan_template', template?.id, {
        ...values,
        interventions: values.kind === 'goal' ? ((values.interventions ?? []) as Array<{ description?: string }>).filter((a) => a?.description?.trim()) : [],
        objectives: values.kind === 'goal' ? ((values.objectives ?? []) as Array<{ text?: string }>).filter((o) => o?.text?.trim()) : [],
      });
      message.success(template ? 'Template saved' : 'Template added'); onSaved(); onClose();
    } catch (e) { if (!(e && typeof e === 'object' && 'errorFields' in e)) message.error(errorText(e)); } finally { setSaving(false); }
  };
  return (
    <Drawer open={open} onClose={onClose} size={640} destroyOnHidden title={template ? 'Edit template' : 'Add template'} footer={<div className="clp-drawer-foot"><Button onClick={onClose}>Cancel</Button><Button type="primary" loading={saving} onClick={() => void save()}>Save</Button></div>}>
      <Form form={form} layout="vertical" requiredMark="optional">
        <Form.Item name="kind" label="Type" rules={[{ required: true }]}><Radio.Group optionType="button" disabled={Boolean(template)} options={[{ value: 'goal', label: 'Goal' }, { value: 'intervention', label: 'Intervention' }]} /></Form.Item>
        <Form.Item name="title" label="Title" rules={[{ required: true, whitespace: true, message: 'Title is required.' }]}><Input maxLength={200} /></Form.Item>
        <Form.Item name="domain" label="Care domain"><PicklistInput picklist="care_domain" /></Form.Item>
        {current === 'goal' && <Form.Item name="problem" label="Problem"><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} /></Form.Item>}
        <Form.Item name="text" label={current === 'goal' ? 'Goal text' : 'Intervention text'} rules={[{ required: true, whitespace: true, message: 'Text is required.' }]}><Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} /></Form.Item>
        {current === 'goal' ? (
          <>
            <div className="clp-form-grid">
              <Form.Item name="measurable" label="Measure"><Input.TextArea autoSize={{ minRows: 1, maxRows: 4 }} /></Form.Item>
              <Form.Item name="target_days" label="Target days"><InputNumber min={0} max={3650} className="ss-full" /></Form.Item>
            </div>
            <Form.Item name="core_services" label="ECM core services"><PicklistInput picklist="ecm_core_service" multiple /></Form.Item>
            <Typography.Title level={5} className="clp-form-title">Objectives</Typography.Title>
            <Form.List name="objectives">
              {(fields, { add, remove }) => (
                <div className="clp-list-edit">
                  {fields.map((field) => (
                    <div key={field.key} className="clp-inline-row">
                      <Form.Item name={[field.name, 'text']} className="cl-grow" rules={[{ required: true, whitespace: true, message: 'Objective is required.' }]}><Input aria-label="Objective" placeholder="Objective" /></Form.Item>
                      <Button type="text" danger icon={<DeleteOutlined />} aria-label="Remove objective" onClick={() => remove(field.name)} />
                    </div>
                  ))}
                  <Button icon={<PlusOutlined />} onClick={() => add({ status: 'not_started' })}>Add objective</Button>
                </div>
              )}
            </Form.List>
            <Typography.Title level={5} className="clp-form-title">Interventions</Typography.Title>
            <Form.List name="interventions">
              {(fields, { add, remove }) => (
                <div className="clp-list-edit">
                  {fields.map((field, index) => (
                    <div key={field.key} className="clp-list-card">
                      <div className="clp-list-card-head"><Typography.Text strong>Intervention {index + 1}</Typography.Text><Button type="text" danger size="small" icon={<DeleteOutlined />} onClick={() => remove(field.name)}>Remove</Button></div>
                      <Form.Item name={[field.name, 'description']} label="Intervention" rules={[{ required: true, whitespace: true, message: 'Intervention is required.' }]}><Input.TextArea autoSize={{ minRows: 1, maxRows: 4 }} /></Form.Item>
                      <div className="clp-form-grid">
                        <Form.Item name={[field.name, 'responsible_type']} label="Responsible party" initialValue="staff"><PicklistInput picklist="responsible_type" /></Form.Item>
                        <Form.Item name={[field.name, 'frequency']} label="Frequency"><AutoComplete options={FREQUENCIES.map((value) => ({ value }))} /></Form.Item>
                      </div>
                    </div>
                  ))}
                  <Button icon={<PlusOutlined />} onClick={() => add({ responsible_type: 'staff' })}>Add intervention</Button>
                </div>
              )}
            </Form.List>
          </>
        ) : (
          <div className="clp-form-grid">
            <Form.Item name="responsible_type" label="Responsible party"><PicklistInput picklist="responsible_type" /></Form.Item>
            <Form.Item name="frequency" label="Frequency"><AutoComplete options={FREQUENCIES.map((value) => ({ value }))} /></Form.Item>
          </div>
        )}
        <Form.Item name="status" label="Status" className="clp-form-title"><Radio.Group options={[{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Retired' }]} /></Form.Item>
      </Form>
    </Drawer>
  );
}

export function GoalLibraryPage() {
  const { can, picklist } = useMeta();
  const { message, modal } = App.useApp();
  const label = usePickLabel();
  const refresh = useRefreshClinical();
  const [kind, setKind] = useState<'all' | 'goal' | 'intervention'>('all');
  const [status, setStatus] = useState<'active' | 'inactive' | 'all'>('active');
  const [domain, setDomain] = useState<string | undefined>();
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState<{ template: TemplateRow | null; kind: 'goal' | 'intervention' } | null>(null);
  const [seeding, setSeeding] = useState(false);
  const query = useQuery({ queryKey: ['records', 'care_plan_template', 'library'], queryFn: () => queryRows<TemplateRow>('care_plan_template', { pageSize: 500, sort: [{ field: 'title', dir: 'asc' }] }), retry: false });
  const all = useMemo(() => query.data ?? [], [query.data]);
  const shown = useMemo(() => all.filter((t) => (kind === 'all' || t.kind === kind) && (status === 'all' || (t.status ?? 'active') === status) && (!domain || t.domain === domain) && (!q.trim() || `${t.title} ${t.text} ${t.problem ?? ''}`.toLowerCase().includes(q.trim().toLowerCase()))), [all, kind, status, domain, q]);
  const reload = () => { void query.refetch(); refresh(); };
  const canCreate = can('care_plan_template.create'); const canEdit = can('care_plan_template.edit');
  const act = async (work: () => Promise<unknown>, done: string) => { try { await work(); message.success(done); reload(); } catch (e) { message.error(errorText(e)); } };
  const seed = async () => {
    setSeeding(true);
    try { const r = await cPost<{ created: number }>('/care-plans/library/seed'); message.success(r.created ? `${r.created} starter templates added` : 'Library already has templates'); reload(); }
    catch (e) { message.error(errorText(e)); } finally { setSeeding(false); }
  };

  if (!can('care_plan_template.view')) return <LoadError page error={new Error('You don’t have access to the goal library.')} />;
  return (
    <div className="ss-page">
      <PageHead
        title="Goal and intervention library"
        extra={canCreate ? (
          <Dropdown.Button type="primary" icon={<PlusOutlined />} onClick={() => setEditing({ template: null, kind: 'goal' })} menu={{ items: [{ key: 'goal', label: 'Add goal template', onClick: () => setEditing({ template: null, kind: 'goal' }) }, { key: 'action', label: 'Add intervention template', onClick: () => setEditing({ template: null, kind: 'intervention' }) }] }}>Add template</Dropdown.Button>
        ) : undefined}
      />
      <div className="cl-toolbar">
        <Input className="cl-toolbar-search" allowClear prefix={<SearchOutlined />} placeholder="Search templates" aria-label="Search templates" value={q} onChange={(e) => setQ(e.target.value)} />
        <Segmented value={kind} onChange={(v) => setKind(v as typeof kind)} options={[{ value: 'all', label: 'All' }, { value: 'goal', label: `Goals (${all.filter((t) => t.kind === 'goal' && t.status !== 'inactive').length})` }, { value: 'intervention', label: `Interventions (${all.filter((t) => t.kind === 'intervention' && t.status !== 'inactive').length})` }]} />
        <Select className="clp-compare-select" allowClear placeholder="Care domain" aria-label="Care domain" value={domain} onChange={setDomain} options={(picklist('care_domain')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} />
        <Select aria-label="Status" value={status} onChange={setStatus} options={[{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Retired' }, { value: 'all', label: 'All' }]} />
      </div>
      {query.error ? <LoadError error={query.error} onRetry={() => void query.refetch()} /> : (
        <div className="cl-table">
          <DataTable<TemplateRow> opens={{ run: (t) => setEditing({ template: t, kind: t.kind }), when: () => canEdit }}
            rowKey="id" loading={query.isLoading} dataSource={shown} size="middle" scroll={{ x: 720 }} pagination={shown.length > 25 ? { pageSize: 25, showSizeChanger: false } : false}
            locale={{ emptyText: all.length ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No templates" /> : (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No templates">
                {can('setup.customize') ? <Button type="primary" loading={seeding} onClick={() => void seed()}>Add starter library</Button> : canCreate ? <Button type="primary" onClick={() => setEditing({ template: null, kind: 'goal' })}>Add template</Button> : null}
              </Empty>
            ) }}
            columns={[
              { title: 'Template', key: 'title', render: (_, t) => <div><Button type="link" className="clp-link" disabled={!canEdit} onClick={() => setEditing({ template: t, kind: t.kind })}>{t.title}</Button><div className="cl-muted cl-small cl-pre">{t.text}</div></div> },
              { title: 'Type', dataIndex: 'kind', width: 100, render: (v: string) => <Tag variant="filled">{v === 'goal' ? 'Goal' : 'Intervention'}</Tag> },
              { title: 'Care domain', dataIndex: 'domain', width: 200, responsive: ['md'], render: (v: string | null) => label('care_domain', v) || <span className="ss-empty">—</span> },
              { title: 'Details', key: 'with', width: 150, responsive: ['lg'], render: (_, t) => (t.kind === 'goal' ? `${(t.interventions ?? []).length === 1 ? '1 intervention' : `${(t.interventions ?? []).length} interventions`}${t.target_days ? ` · ${t.target_days === 1 ? '1 day' : `${t.target_days} days`}` : ''}` : t.frequency ?? '') },
              { title: 'Status', dataIndex: 'status', width: 110, render: (v: string) => <PickTag list="active_status" value={v === 'inactive' ? 'inactive' : 'active'} /> },
              ...(canEdit ? [{
                title: <span className="ss-sr-only">Actions</span>, key: 'actions', width: 170,
                render: (_: unknown, t: TemplateRow) => (
                  <div className="cl-row">
                    <Button size="small" onClick={() => void act(() => saveRow('care_plan_template', t.id, { status: t.status === 'inactive' ? 'active' : 'inactive' }), t.status === 'inactive' ? 'Reactivated' : 'Retired')}>{t.status === 'inactive' ? 'Reactivate' : 'Retire'}</Button>
                    {can('care_plan_template.delete') && <Button size="small" type="text" danger icon={<DeleteOutlined />} aria-label={`Delete ${t.title}`} onClick={() => modal.confirm({ title: 'Delete template?', content: 'Existing care plans are not changed.', okText: 'Delete', okButtonProps: { danger: true }, onOk: () => act(() => removeRow('care_plan_template', t.id), 'Template deleted') })} />}
                  </div>
                ),
              }] : []),
            ]}
          />
        </div>
      )}
      <TemplateDrawer open={Boolean(editing)} template={editing?.template ?? null} kind={editing?.kind ?? 'goal'} onClose={() => setEditing(null)} onSaved={reload} />
    </div>
  );
}
