// The agency's library of goal and action templates for care plans (/care-plans/library).
import { DeleteOutlined, PlusOutlined, SearchOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { App, AutoComplete, Button, Drawer, Dropdown, Empty, Form, Input, InputNumber, Radio, Segmented, Select, Table, Tag, Typography } from 'antd';
import { useEffect, useMemo, useState } from 'react';
import { useMeta } from '../../../lib/meta';
import { PicklistInput } from '../../../platform/FieldInput';
import { cPost, errorText, useRefreshClinical } from '../api';
import { LoadError, PageHead, PickTag, StatTile, usePickLabel } from '../shared';
import { FREQUENCIES, queryRows, removeRow, saveRow, type TemplateRow } from './data';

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
    <Drawer open={open} onClose={onClose} size={640} destroyOnHidden title={template ? 'Change template' : 'Add a template'} footer={<div className="clp-drawer-foot"><Button onClick={onClose}>Cancel</Button><Button type="primary" loading={saving} onClick={() => void save()}>Save</Button></div>}>
      <Form form={form} layout="vertical" requiredMark="optional">
        <Form.Item name="kind" label="Type" rules={[{ required: true }]}><Radio.Group optionType="button" disabled={Boolean(template)} options={[{ value: 'goal', label: 'Goal' }, { value: 'intervention', label: 'Action' }]} /></Form.Item>
        <Form.Item name="title" label="Title" rules={[{ required: true, whitespace: true, message: 'Give the template a short title.' }]} extra="Staff see this when they search the library."><Input maxLength={200} /></Form.Item>
        <Form.Item name="domain" label="Area of need"><PicklistInput picklist="care_domain" /></Form.Item>
        {current === 'goal' && <Form.Item name="problem" label="Need or problem it answers"><Input.TextArea autoSize={{ minRows: 2, maxRows: 6 }} /></Form.Item>}
        <Form.Item name="text" label={current === 'goal' ? 'Goal wording' : 'Action wording'} rules={[{ required: true, whitespace: true, message: 'Write the wording staff will start from.' }]} extra="Staff edit this to fit each member. A template never fills in the member’s own words."><Input.TextArea autoSize={{ minRows: 2, maxRows: 8 }} /></Form.Item>
        {current === 'goal' ? (
          <>
            <div className="clp-form-grid">
              <Form.Item name="measurable" label="How progress is measured"><Input.TextArea autoSize={{ minRows: 1, maxRows: 4 }} /></Form.Item>
              <Form.Item name="target_days" label="Usual days to reach it"><InputNumber min={0} max={3650} className="ss-full" /></Form.Item>
            </div>
            <Form.Item name="core_services" label="ECM core services"><PicklistInput picklist="ecm_core_service" multiple /></Form.Item>
            <Typography.Title level={5} className="clp-form-title">Objectives that come with this goal</Typography.Title>
            <Form.List name="objectives">
              {(fields, { add, remove }) => (
                <div className="clp-list-edit">
                  {fields.map((field) => (
                    <div key={field.key} className="clp-inline-row">
                      <Form.Item name={[field.name, 'text']} className="cl-grow" rules={[{ required: true, whitespace: true, message: 'Describe the objective, or remove it.' }]}><Input aria-label="Objective" placeholder="Objective" /></Form.Item>
                      <Button type="text" danger icon={<DeleteOutlined />} aria-label="Remove objective" onClick={() => remove(field.name)} />
                    </div>
                  ))}
                  <Button icon={<PlusOutlined />} onClick={() => add({ status: 'not_started' })}>Add an objective</Button>
                </div>
              )}
            </Form.List>
            <Typography.Title level={5} className="clp-form-title">Actions that come with this goal</Typography.Title>
            <Form.List name="interventions">
              {(fields, { add, remove }) => (
                <div className="clp-list-edit">
                  {fields.map((field, index) => (
                    <div key={field.key} className="clp-list-card">
                      <div className="clp-list-card-head"><Typography.Text strong>Action {index + 1}</Typography.Text><Button type="text" danger size="small" icon={<DeleteOutlined />} onClick={() => remove(field.name)}>Remove</Button></div>
                      <Form.Item name={[field.name, 'description']} label="What will be done" rules={[{ required: true, whitespace: true, message: 'Describe the action, or remove it.' }]}><Input.TextArea autoSize={{ minRows: 1, maxRows: 4 }} /></Form.Item>
                      <div className="clp-form-grid">
                        <Form.Item name={[field.name, 'responsible_type']} label="Who usually does it" initialValue="staff"><PicklistInput picklist="responsible_type" /></Form.Item>
                        <Form.Item name={[field.name, 'frequency']} label="How often"><AutoComplete options={FREQUENCIES.map((value) => ({ value }))} /></Form.Item>
                      </div>
                    </div>
                  ))}
                  <Button icon={<PlusOutlined />} onClick={() => add({ responsible_type: 'staff' })}>Add an action</Button>
                </div>
              )}
            </Form.List>
          </>
        ) : (
          <div className="clp-form-grid">
            <Form.Item name="responsible_type" label="Who usually does it"><PicklistInput picklist="responsible_type" /></Form.Item>
            <Form.Item name="frequency" label="How often"><AutoComplete options={FREQUENCIES.map((value) => ({ value }))} /></Form.Item>
          </div>
        )}
        <Form.Item name="status" label="Status" className="clp-form-title"><Radio.Group options={[{ value: 'active', label: 'In use' }, { value: 'inactive', label: 'Retired (hidden from staff)' }]} /></Form.Item>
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
    try { const r = await cPost<{ created: number }>('/care-plans/library/seed'); message.success(r.created ? `${r.created} starter templates added` : 'The library already has templates, so nothing was added.'); reload(); }
    catch (e) { message.error(errorText(e)); } finally { setSeeding(false); }
  };

  if (!can('care_plan_template.view')) return <LoadError page error={new Error('Your role does not include the goal and action library.')} />;
  return (
    <div className="ss-page">
      <PageHead
        title="Goal and action library" sub="Wording your staff can start from when they write a care plan. Change it, retire it or add your own."
        extra={canCreate ? (
          <Dropdown.Button type="primary" icon={<PlusOutlined />} onClick={() => setEditing({ template: null, kind: 'goal' })} menu={{ items: [{ key: 'goal', label: 'Add a goal template', onClick: () => setEditing({ template: null, kind: 'goal' }) }, { key: 'action', label: 'Add an action template', onClick: () => setEditing({ template: null, kind: 'intervention' }) }] }}>Add a template</Dropdown.Button>
        ) : undefined}
      />
      <div className="cl-tiles">
        <StatTile label="Goal templates" value={all.filter((t) => t.kind === 'goal' && t.status !== 'inactive').length} onClick={() => { setKind('goal'); setStatus('active'); }} active={kind === 'goal' && status === 'active'} />
        <StatTile label="Action templates" value={all.filter((t) => t.kind === 'intervention' && t.status !== 'inactive').length} onClick={() => { setKind('intervention'); setStatus('active'); }} active={kind === 'intervention' && status === 'active'} />
        <StatTile label="Retired" value={all.filter((t) => t.status === 'inactive').length} onClick={() => { setKind('all'); setStatus('inactive'); }} active={status === 'inactive'} />
      </div>
      <div className="cl-toolbar">
        <Input className="cl-toolbar-search" allowClear prefix={<SearchOutlined />} placeholder="Search templates" aria-label="Search templates" value={q} onChange={(e) => setQ(e.target.value)} />
        <Segmented value={kind} onChange={(v) => setKind(v as typeof kind)} options={[{ value: 'all', label: 'All' }, { value: 'goal', label: 'Goals' }, { value: 'intervention', label: 'Actions' }]} />
        <Select className="clp-compare-select" allowClear placeholder="Any area of need" aria-label="Area of need" value={domain} onChange={setDomain} options={(picklist('care_domain')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} />
        <Select aria-label="Status" value={status} onChange={setStatus} options={[{ value: 'active', label: 'In use' }, { value: 'inactive', label: 'Retired' }, { value: 'all', label: 'In use and retired' }]} />
      </div>
      {query.error ? <LoadError error={query.error} onRetry={() => void query.refetch()} /> : (
        <div className="cl-table">
          <Table<TemplateRow>
            rowKey="id" loading={query.isLoading} dataSource={shown} size="middle" scroll={{ x: 720 }} pagination={shown.length > 25 ? { pageSize: 25, showSizeChanger: false } : false}
            locale={{ emptyText: all.length ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No templates match." /> : (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="The library is empty.">
                {can('setup.customize') ? <Button type="primary" loading={seeding} onClick={() => void seed()}>Add the starter library</Button> : canCreate ? <Button type="primary" onClick={() => setEditing({ template: null, kind: 'goal' })}>Add a template</Button> : null}
              </Empty>
            ) }}
            columns={[
              { title: 'Template', key: 'title', render: (_, t) => <div><Button type="link" className="clp-link" disabled={!canEdit} onClick={() => setEditing({ template: t, kind: t.kind })}>{t.title}</Button><div className="cl-muted cl-small cl-pre">{t.text}</div></div> },
              { title: 'Type', dataIndex: 'kind', width: 100, render: (v: string) => <Tag variant="filled">{v === 'goal' ? 'Goal' : 'Action'}</Tag> },
              { title: 'Area of need', dataIndex: 'domain', width: 200, responsive: ['md'], render: (v: string | null) => label('care_domain', v) || <span className="ss-empty">—</span> },
              { title: 'Comes with', key: 'with', width: 150, responsive: ['lg'], render: (_, t) => (t.kind === 'goal' ? `${(t.interventions ?? []).length} actions${t.target_days ? `, ${t.target_days} days` : ''}` : t.frequency ?? '') },
              { title: 'Status', dataIndex: 'status', width: 110, render: (v: string) => <PickTag list="active_status" value={v === 'inactive' ? 'inactive' : 'active'} /> },
              ...(canEdit ? [{
                title: <span className="ss-sr-only">Actions</span>, key: 'actions', width: 170,
                render: (_: unknown, t: TemplateRow) => (
                  <div className="cl-row">
                    <Button size="small" onClick={() => void act(() => saveRow('care_plan_template', t.id, { status: t.status === 'inactive' ? 'active' : 'inactive' }), t.status === 'inactive' ? 'Back in use' : 'Retired')}>{t.status === 'inactive' ? 'Use again' : 'Retire'}</Button>
                    {can('care_plan_template.delete') && <Button size="small" type="text" danger icon={<DeleteOutlined />} aria-label={`Delete ${t.title}`} onClick={() => modal.confirm({ title: 'Delete this template?', content: 'Plans already written from it are not changed.', okText: 'Delete', okButtonProps: { danger: true }, onOk: () => act(() => removeRow('care_plan_template', t.id), 'Template deleted') })} />}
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
