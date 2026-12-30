// The agency's library of goal and action templates for care plans (/care-plans/library).
import { SearchOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { App, Button, Drawer, Dropdown, Empty, Form, Input, Radio, Select } from 'antd';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { useMeta } from '../../../lib/meta';
import { cPost, errorText, useRefreshClinical } from '../api';
import { LoadError, usePickLabel } from '../shared';
import { GoalFields } from './GoalFields';
import { PlanSets } from './PlanSets';
import { queryRows, removeRow, saveRow, type TemplateRow } from './data';
import { DataTable } from '../../../platform/DataTable';
import { FilterFold, PartTabs } from '../../../platform/Views';
import { useOrigin } from '../../../platform/origin';
import { Icon } from '../../../ui/Icon';
import { Head, MoreActions, Page, Status } from '../../../ui/Page';
import { PlanSettings } from './PlanSettings';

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
        <Form.Item name="kind" label="Type" rules={[{ required: true }]}><Radio.Group optionType="button" disabled={Boolean(template)} options={[{ value: 'goal', label: 'Goal' }, { value: 'intervention', label: 'Action' }]} /></Form.Item>
        <GoalFields kind={current} />
        <Form.Item name="status" label="Status" className="clp-form-title"><Radio.Group options={[{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Retired' }]} /></Form.Item>
      </Form>
    </Drawer>
  );
}

export function GoalLibraryPage() {
  const origin = useOrigin<TemplateRow>('care_goals', (r) => r.title);
  const { can, picklist } = useMeta();
  const { message, modal } = App.useApp();
  const label = usePickLabel();
  const refresh = useRefreshClinical();
  const [kind, setKind] = useState<'all' | 'goal' | 'intervention'>('all');
  const [status, setStatus] = useState<'active' | 'inactive' | 'all'>('active');
  const [domain, setDomain] = useState<string | undefined>();
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState<{ template: TemplateRow | null; kind: 'goal' | 'intervention' } | null>(null);
  const [settings, setSettings] = useState(false); const [seeding, setSeeding] = useState(false); const [params, setParams] = useSearchParams(); const plans = params.get('tab') === 'plans'; const navigate = useNavigate();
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
    <Page cards parts className="is-setup">
      <Head title="Care plan library" actions={<>{can('setup.customize') && <MoreActions items={[{ key: 'settings', label: 'Care plan settings', onClick: () => setSettings(true) }]} />}{canCreate && plans ? <Button type="primary" icon={<Icon name="plus" />} onClick={() => void navigate('/care-plans/templates/new')}>Add plan template</Button> : canCreate ? (
        <Dropdown trigger={['click']} menu={{ items: [{ key: 'goal', label: 'Goal template', onClick: () => setEditing({ template: null, kind: 'goal' }) }, { key: 'action', label: 'Action template', onClick: () => setEditing({ template: null, kind: 'intervention' }) }] }}><Button type="primary" icon={<Icon name="plus" />}>Add template</Button></Dropdown>
      ) : null}</>} />
      {settings && <PlanSettings onClose={() => setSettings(false)} />}
      <PartTabs activeKey={plans ? 'plans' : 'goals'} onChange={(k) => setParams(k === 'plans' ? { tab: 'plans' } : {}, { replace: true })} items={[{ key: 'goals', label: 'Goals and actions' }, { key: 'plans', label: 'Plan templates' }]} />
      {plans ? <PlanSets /> : <section className="pg-sheet">
      <div className="ss-list-toolbar">
        <Input className="ss-list-search" allowClear prefix={<SearchOutlined />} placeholder="Search templates" aria-label="Search templates" value={q} onChange={(e) => setQ(e.target.value)} />
        <FilterFold active={(kind === 'all' ? 0 : 1) + (domain ? 1 : 0) + (status === 'active' ? 0 : 1)}><Select aria-label="Type" value={kind} onChange={setKind} options={[{ value: 'all', label: 'Every type' }, { value: 'goal', label: `Goals (${all.filter((t) => t.kind === 'goal' && t.status !== 'inactive').length})` }, { value: 'intervention', label: `Actions (${all.filter((t) => t.kind === 'intervention' && t.status !== 'inactive').length})` }]} />
        <Select className="clp-compare-select" allowClear placeholder="Care domain" aria-label="Care domain" value={domain} onChange={setDomain} options={(picklist('care_domain')?.options ?? []).map((o) => ({ value: o.value, label: o.label }))} />
        <Select aria-label="Status" value={status} onChange={setStatus} options={[{ value: 'active', label: 'Active' }, { value: 'inactive', label: 'Retired' }, { value: 'all', label: 'Active and retired' }]} /></FilterFold>
      </div>
      {query.error ? <LoadError error={query.error} onRetry={() => void query.refetch()} /> : (
          <DataTable<TemplateRow> opens={{ run: (t) => setEditing({ template: t, kind: t.kind }), when: () => canEdit }}
            cards={['Type', 'Care domain', 'Status']} rowKey="id" loading={query.isLoading} dataSource={shown} scroll={{ x: 720 }} pagination={shown.length > 25 ? { pageSize: 25, showSizeChanger: false } : false}
            locale={{ emptyText: all.length ? <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No templates" /> : (
              <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No templates">
                {can('setup.customize') ? <Button type="primary" loading={seeding} onClick={() => void seed()}>Add starter library</Button> : canCreate ? <Button type="primary" onClick={() => setEditing({ template: null, kind: 'goal' })}>Add template</Button> : null}
              </Empty>
            ) }}
            columns={[
              { title: 'Template', key: 'title', render: (_, t) => <div><strong>{t.title}</strong><div className="l-faint l-tiny cl-pre l-any l-pre">{t.text}</div></div> },
              { title: 'Type', dataIndex: 'kind', width: 100, render: (v: string) => (v === 'goal' ? 'Goal' : 'Action') },
              { title: 'Care domain', dataIndex: 'domain', width: 200, render: (v: string | null) => label('care_domain', v) || <span className="ss-empty">—</span> },
              { title: 'Holds', key: 'with', width: 170, render: (_, t) => (t.kind === 'goal' ? `${(t.interventions ?? []).length === 1 ? '1 action' : `${(t.interventions ?? []).length} actions`}${t.target_days ? `, ${t.target_days === 1 ? '1 day' : `${t.target_days} days`}` : ''}` : t.frequency ?? '') },
              { title: 'Status', dataIndex: 'status', width: 110, render: (v: string) => (v === 'inactive' ? <Status tone="none">Retired</Status> : <Status tone="good">Active</Status>) },
              ...origin,
              ...(canEdit ? [{
                title: <span className="ss-sr-only">Actions</span>, key: 'actions', width: 56,
                render: (_: unknown, t: TemplateRow) => (
                  <Dropdown trigger={['click']} placement="bottomRight" menu={{ items: [
                    { key: 'r', label: t.status === 'inactive' ? 'Reactivate' : 'Retire', onClick: () => void act(() => saveRow('care_plan_template', t.id, { status: t.status === 'inactive' ? 'active' : 'inactive' }), t.status === 'inactive' ? 'Reactivated' : 'Retired') },
                    ...(can('care_plan_template.delete') ? [{ type: 'divider' as const }, { key: 'd', danger: true, label: 'Delete', onClick: () => void modal.confirm({ title: 'Delete template?', content: 'Existing care plans are not changed.', okText: 'Delete', okButtonProps: { danger: true }, onOk: () => act(() => removeRow('care_plan_template', t.id), 'Template deleted') }) }] : []),
                  ] }}><Button type="text" size="small" icon={<Icon name="more" />} aria-label={`More actions for ${t.title}`} /></Dropdown>
                ),
              }] : []),
            ]}
          />
      )}
      </section>}
      <TemplateDrawer open={Boolean(editing)} template={editing?.template ?? null} kind={editing?.kind ?? 'goal'} onClose={() => setEditing(null)} onSaved={reload} />
    </Page>
  );
}
