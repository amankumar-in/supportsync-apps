// The agency's public lead forms. A form opens on a page of its own.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Dropdown, Switch } from 'antd';
import { useNavigate } from 'react-router';
import { api } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { Head, Nothing, Page, Status } from '../../ui/Page';
import type { FormsAnswer, LeadForm } from './forms';

export function LeadFormsPage() {
  const { can } = useMeta(); const { message } = App.useApp(); const client = useQueryClient(); const go = useNavigate();
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ['lead-forms'], queryFn: () => api<FormsAnswer>('/api/crm/lead-forms') });
  const manage = can('setup.customize');
  const turn = async (row: LeadForm, active: boolean) => {
    try { await api(`/api/crm/lead-forms/${row.id}`, { method: 'PATCH', json: { active } }); message.success(active ? 'Form turned on' : 'Form turned off'); await client.invalidateQueries({ queryKey: ['lead-forms'] }); }
    catch (e) { message.error(e instanceof Error ? e.message : 'Could not save.'); }
  };
  const create = manage && <Dropdown trigger={['click']} menu={{ items: [{ key: 'member', label: 'For people who ask for services' }, { key: 'partner', label: 'For partners' }], onClick: ({ key }) => void go(`/crm/lead-forms/new?kind=${key}`) }}><Button type="primary">New form</Button></Dropdown>;
  return (
    <Page>
      <Head title="Web-to-lead forms" tab="Web-to-lead forms" actions={create} />
      {error ? <Nothing title="Forms could not load" action={<Button onClick={() => void refetch()}>Try again</Button>} /> : (
        <DataTable<LeadForm> opens={{ run: (row) => void go(`/crm/lead-forms/${row.id}`) }} rowKey="id" loading={isLoading} dataSource={data?.forms ?? []} pagination={false} scroll={{ x: 'max-content' }} cards={['Status', 'Leads']}
          locale={{ emptyText: <Nothing title="No forms" action={create} /> }}
          columns={[
            { title: 'Name', dataIndex: 'name', render: (name: string) => <b>{name}</b> },
            { title: 'For', key: 'kind', render: (_, r) => (r.config.kind === 'partner' ? 'Partners' : 'People') },
            { title: 'Status', key: 'status', render: (_, r) => (r.approval === 'needed' ? <Status tone="warn">Needs approval</Status> : r.active ? <Status tone="good">On</Status> : <Status tone="none">Off</Status>) },
            { title: 'Leads', dataIndex: 'submissions', align: 'right' },
            { title: 'Created', dataIndex: 'created_at', render: (v: string) => formatDate(v) },
            ...(manage ? [{ title: 'On', key: 'on', render: (_: unknown, r: LeadForm) => <span onClick={(e) => e.stopPropagation()}><Switch checked={r.active} disabled={r.approval === 'needed'} aria-label={`${r.name} on`} onChange={(on) => void turn(r, on)} /></span> }] : []),
          ]} />
      )}
    </Page>
  );
}
