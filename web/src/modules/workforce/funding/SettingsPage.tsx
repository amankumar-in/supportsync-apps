// When owners of deliverables are reminded, and the list of sources that time, expenses and services are coded to.
import { App, Button, Form, Select } from 'antd';
import { useState } from 'react';
import { useMeta } from '../../../lib/meta';
import { useRecords } from '../../../lib/records';
import type { RecordRow } from '../../../lib/types';
import { DataTable } from '../../../platform/DataTable';
import { Facts, Head, Nothing, Notice, Page, Section, Status } from '../../../ui/Page';
import { fundingPaths, fundingPut, useFunding, useFundingRefresh, type FundingSettings } from './data';
import { FormDialog, Loaded, NoAccess, PickTag, RecordDialog, RowMenu, useDelete } from './shared';

const FIELDS = ['name', 'type', 'payer_id', 'cost_code', 'active', 'notes'];

export function SettingsPage() {
  const { can } = useMeta(); const allowed = can('grant.view'); const query = useFunding<{ settings: FundingSettings; can_edit: boolean }>(['settings'], '/settings', allowed);
  if (!allowed) return <Page><NoAccess what="see funding settings" /></Page>;
  return <Page><Head title="Funding settings" back={{ to: fundingPaths.home, label: 'Grants' }} /><Loaded query={query} rows={5} title="Could not load funding settings">{(d) => <><Reminders s={d.settings} canEdit={d.can_edit} /><Sources canEdit={d.can_edit} /></>}</Loaded></Page>;
}

function Reminders({ s, canEdit }: { s: FundingSettings; canEdit: boolean }) {
  const { message } = App.useApp(); const refresh = useFundingRefresh(); const [open, setOpen] = useState(false); const words = s.reminderDays.length ? `${s.reminderDays.join(', ')} days before it is due` : 'Off';
  const save = async (v: { reminderDays?: string[] }) => { await fundingPut('/settings', { budgetAlertPercent: s.budgetAlertPercent ?? null, budgetAlertConfirmed: Boolean(s.budgetAlertConfirmed), reminderDays: (v.reminderDays ?? []).map(Number), reminderDaysConfirmed: true }); message.success('Reminders saved'); refresh(); };
  return <>
    <Notice of={[canEdit && !s.reminderDaysConfirmed && { tone: 'warn', title: 'The reminder days are not confirmed yet', why: 'They are a starting value until your agency saves its own.', action: <Button size="small" onClick={() => setOpen(true)}>Set reminder days</Button> }]} />
    <Section title="Reminders" extra={canEdit && s.reminderDaysConfirmed && <Button onClick={() => setOpen(true)}>Change</Button>}><Facts items={[['Owner of a deliverable is reminded', words]]} /></Section>
    {open && <FormDialog<{ reminderDays?: string[] }> title="Set reminder days" ok="Save reminders" initial={{ reminderDays: s.reminderDays.map(String) }} onClose={() => setOpen(false)} onSave={save}>
      <Form.Item name="reminderDays" label="Days before it is due" extra="Press Enter after each number. Leave empty to turn reminders off." rules={[{ validator: async (_, v: string[] = []) => { if (v.some((x) => !/^\d{1,3}$/.test(x))) throw new Error('Enter whole days, such as 14.'); } }]}><Select mode="tags" tokenSeparators={[',', ' ']} open={false} /></Form.Item></FormDialog>}
  </>;
}

function Sources({ canEdit }: { canEdit: boolean }) {
  const { can } = useMeta(); const [open, setOpen] = useState<RecordRow | 'new' | null>(null); const allowed = can('funding_source.view'); const list = useRecords('funding_source', { sort: [{ field: 'name', dir: 'asc' }], pageSize: 200 }, allowed); const remove = useDelete('funding_source', 'funding source');
  if (!allowed) return null; const add = canEdit && can('funding_source.create') && <Button onClick={() => setOpen('new')}>Add funding source</Button>;
  return (
    <Section title="Funding sources" extra={add}>
      <Loaded query={list} rows={3} title="Could not load the funding sources">{(d) => (
        <DataTable<RecordRow> opens={{ run: setOpen, when: () => canEdit }} rowKey="id" dataSource={d.records} pagination={false} cards={['Type', 'Status']} scroll={{ x: 'max-content' }} locale={{ emptyText: <Nothing title="No funding sources" /> }} columns={[
          { title: 'Funding source', key: 'n', render: (_, r) => <b>{String(r.name)}</b> }, { title: 'Type', key: 't', render: (_, r) => <PickTag list="funding_source_type" value={r.type} /> }, { title: 'Payer', key: 'p', render: (_, r) => r._labels?.payer_id ?? 'None' }, { title: 'Cost code', key: 'c', render: (_, r) => String(r.cost_code ?? 'None') },
          { title: 'Status', key: 's', render: (_, r) => (r.active === false ? <Status tone="none">Not in use</Status> : <Status tone="good">In use</Status>) },
          ...(canEdit ? [{ title: '', key: 'x', align: 'right' as const, render: (_: unknown, r: RecordRow) => (r.system_created ? null : <RowMenu of={String(r.name)} items={[{ key: 'd', label: 'Delete', danger: true, onClick: () => remove(r.id, String(r.name)) }]} />) }] : []),
        ]} />
      )}</Loaded>
      {open && <RecordDialog object="funding_source" fields={FIELDS} record={open === 'new' ? null : open} title={open === 'new' ? 'Add funding source' : 'Edit funding source'} ok={open === 'new' ? 'Add funding source' : 'Save'} done={open === 'new' ? 'Funding source added' : 'Funding source saved'} onClose={() => setOpen(null)} />}
    </Section>
  );
}
