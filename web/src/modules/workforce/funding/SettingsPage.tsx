// Funding settings and funding sources. Follows the Setup pages of Salesforce Nonprofit Cloud (alert thresholds and the
// funding source list that costs and charges are coded to). Defaults are research values until the agency confirms them.
import { DeleteOutlined, EditOutlined, PlusOutlined } from '@ant-design/icons';
import { Alert, App, Button, Card, Checkbox, Form, InputNumber, Select, Space, Tag } from 'antd';
import { useEffect, useState } from 'react';
import { useDeleteRecord, useRecords } from '../../../lib/records';
import { useMeta } from '../../../lib/meta';
import type { RecordRow } from '../../../lib/types';
import { fundingPut, useFunding, useFundingRefresh, type FundingSettings } from './data';
import { errorText, FundingFrame, Loaded, NoAccess, NothingHere, PickTag, RecordModal } from './shared';
import { DataTable } from '../../../platform/DataTable';

const SOURCE_FIELDS = ['name', 'type', 'payer_id', 'cost_code', 'active', 'notes'];

export function SettingsPage() {
  const { can } = useMeta();
  const allowed = can('grant.view');
  const query = useFunding<{ settings: FundingSettings; can_edit: boolean }>(['settings'], '/settings', allowed);
  if (!allowed) return <FundingFrame title="Funding settings"><NoAccess what="see funding settings" /></FundingFrame>;
  return (
    <FundingFrame title="Funding settings">
      <Loaded query={query} rows={5} title="Could not load funding settings">
        {(data) => (
          <div className="wf-fund-settings">
            <SettingsForm settings={data.settings} canEdit={data.can_edit} />
            <SourcesCard canEdit={data.can_edit} />
          </div>
        )}
      </Loaded>
    </FundingFrame>
  );
}

function SettingsForm({ settings, canEdit }: { settings: FundingSettings; canEdit: boolean }) {
  const { message } = App.useApp();
  const refresh = useFundingRefresh();
  const [form] = Form.useForm<FundingSettings>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { form.setFieldsValue(settings); }, [settings, form]);
  const save = async () => {
    let v: Awaited<ReturnType<typeof form.validateFields>>;
    try { v = await form.validateFields(); } catch { return; }
    setBusy(true); setError(null);
    try {
      await fundingPut('/settings', { budgetAlertPercent: v.budgetAlertPercent ?? null, budgetAlertConfirmed: Boolean(v.budgetAlertConfirmed), reminderDays: (v.reminderDays ?? []).map(Number), reminderDaysConfirmed: Boolean(v.reminderDaysConfirmed) });
      message.success('Settings saved'); refresh();
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(false); }
  };
  return (
    <Card size="small" title="Alerts and reminders">
      {error && <Alert type="error" showIcon className="ss-gap-bottom" title={error} />}
      {!canEdit && <Alert type="info" showIcon className="ss-gap-bottom" title="You can view these settings but not change them." />}
      {!settings.budgetAlertConfirmed && !settings.reminderDaysConfirmed && <Alert type="warning" showIcon className="ss-gap-bottom" title="Defaults not confirmed by the agency" />}
      <Form form={form} layout="vertical" disabled={!canEdit} requiredMark="optional" className="wf-fund-settings-form">
        <Form.Item name="budgetAlertPercent" label="Budget alert (% of budget)"><InputNumber min={1} max={200} suffix="%" className="ss-full" /></Form.Item>
        <Form.Item name="budgetAlertConfirmed" valuePropName="checked"><Checkbox>Budget alert confirmed</Checkbox></Form.Item>
        <Form.Item name="reminderDays" label="Deliverable reminder days"><Select mode="tags" tokenSeparators={[',']} open={false} placeholder="Enter days" /></Form.Item>
        <Form.Item name="reminderDaysConfirmed" valuePropName="checked"><Checkbox>Reminder days confirmed</Checkbox></Form.Item>
        {canEdit && <Button type="primary" loading={busy} onClick={() => void save()}>Save settings</Button>}
      </Form>
    </Card>
  );
}

function SourcesCard({ canEdit }: { canEdit: boolean }) {
  const { can } = useMeta();
  const { message, modal } = App.useApp();
  const refresh = useFundingRefresh();
  const remove = useDeleteRecord('funding_source');
  const [editing, setEditing] = useState<RecordRow | null>(null);
  const [adding, setAdding] = useState(false);
  const query = useRecords('funding_source', { sort: [{ field: 'name', dir: 'asc' }], pageSize: 200 }, can('funding_source.view'));
  if (!can('funding_source.view')) return null;
  const askDelete = (r: RecordRow) => modal.confirm({
    title: `Delete funding source “${String(r.name)}”?`, okText: 'Delete', okButtonProps: { danger: true },
    onOk: async () => { try { await remove.mutateAsync(r.id); message.success('Funding source deleted'); refresh(); } catch (e) { message.error(errorText(e)); } },
  });
  return (
    <Card size="small" title="Funding sources" extra={canEdit && can('funding_source.create') ? <Button size="small" icon={<PlusOutlined />} onClick={() => setAdding(true)}>Add funding source</Button> : undefined}>
      <Loaded query={query} rows={3}>
        {(data) => (
          <DataTable<RecordRow> opens={{ run: (r) => setEditing(r), when: () => canEdit }}
            size="small" rowKey="id" dataSource={data.records} pagination={false} scroll={{ x: 'max-content' }} locale={{ emptyText: <NothingHere text="No funding sources" /> }}
            columns={[
              { title: 'Name', dataIndex: 'name', sorter: (a, b) => String(a.name).localeCompare(String(b.name)) },
              { title: 'Type', dataIndex: 'type', render: (v: string) => <PickTag list="funding_source_type" value={v} /> },
              { title: 'Payer', key: 'payer', render: (_, r) => r._labels?.payer_id ?? '—' },
              { title: 'Cost code', dataIndex: 'cost_code', render: (v: string | null) => v ?? '—' },
              { title: 'Active', dataIndex: 'active', render: (v: boolean | null) => (v === false ? <Tag variant="filled">Inactive</Tag> : <Tag color="green" variant="filled">Active</Tag>) },
              ...(canEdit ? [{
                title: 'Actions', key: 'actions', align: 'right' as const,
                render: (_: unknown, r: RecordRow) => (
                  <Space size={0}>
                    <Button type="text" size="small" icon={<EditOutlined />} aria-label={`Edit ${String(r.name)}`} onClick={() => setEditing(r)} />
                    {!r.system_created && <Button type="text" size="small" danger icon={<DeleteOutlined />} aria-label={`Delete ${String(r.name)}`} onClick={() => askDelete(r)} />}
                  </Space>
                ),
              }] : []),
            ]}
          />
        )}
      </Loaded>
      <RecordModal object="funding_source" fields={SOURCE_FIELDS} open={adding || Boolean(editing)} record={editing} title={editing ? 'Edit funding source' : 'Add funding source'} onClose={() => { setAdding(false); setEditing(null); }} onSaved={refresh} />
    </Card>
  );
}
