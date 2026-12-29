// Admin, Roles and permissions: the roles of the agency, and one page for each with what it may do.
// Precedent: the profile and permission set pages of the leading CRM, with access by area first and single functions inside it.
import { useQuery } from '@tanstack/react-query';
import { Button, Dropdown, Input } from 'antd';
import { useState } from 'react';
import { Route, Routes, useNavigate } from 'react-router';
import { api } from '../../lib/api';
import { DataTable } from '../../platform/DataTable';
import { useOrigin } from '../../platform/origin';
import { Icon } from '../../ui/Icon';
import { Head, Nothing, Page, Status } from '../../ui/Page';
import { RolePage } from './RolePage';

export interface Role { id: string; key: string; name: string; description: string | null; permissions: string[]; record_access: 'own' | 'team' | 'all'; system: boolean; people: number; assigned: boolean; retired: boolean; based_on: string | null; locks?: Record<string, string> }
export const REACH: Record<Role['record_access'] | 'within', string> = { own: 'Own records', team: 'Team records', within: 'Records of some programs or sites', all: 'All records' };
export const useAllRoles = () => useQuery({ queryKey: ['setup-roles', 'all'], queryFn: () => api<{ roles: Role[]; new_locks: Record<string, string> }>('/api/setup/roles?retired=1') });

function Roles() {
  const origin = useOrigin<Role>('roles', (r) => r.name);
  const navigate = useNavigate(); const { data, isLoading, error, refetch } = useAllRoles(); const [search, setSearch] = useState(''); const all = data?.roles ?? []; const term = search.trim().toLowerCase(); const rows = all.filter((r) => !term || `${r.name} ${r.description ?? ''}`.toLowerCase().includes(term));
  return (
    <Page cards parts>
      <Head title="Roles and permissions" actions={<Button type="primary" icon={<Icon name="plus" />} onClick={() => navigate('/setup/roles/new')}>New role</Button>} />
      {error ? <Nothing title="The roles could not be loaded" action={<Button onClick={() => void refetch()}>Try again</Button>} /> : <>
        <section className="pg-sheet">{all.length > 7 && <div className="ss-list-toolbar"><Input allowClear prefix={<Icon name="search" />} className="ss-list-search" placeholder="Search roles" aria-label="Search roles" value={search} onChange={(e) => setSearch(e.target.value)} /></div>}
        <DataTable<Role> className="pg-rows" opens={{ to: (r) => `/setup/roles/${r.id}` }} rowKey="id" loading={isLoading} dataSource={rows} pagination={false} cards={['about', 'people', 'reach']} locale={{ emptyText: <Nothing title={all.length ? 'No roles found' : 'No roles'} /> }} columns={[
          { title: 'Role', key: 'name', width: '24%', render: (_, r) => <><b>{r.name}</b>{r.retired && <> <Status tone="none">Retired</Status></>}</> },
          { title: 'Description', key: 'about', width: '38%', render: (_, r) => r.description },
          { title: 'Record access', key: 'reach', render: (_, r) => REACH[r.record_access] },
          ...(origin.length ? origin : [{ title: 'Type', key: 'kind', render: (_: unknown, r: Role) => (r.system ? 'Standard' : 'Custom') }]),
          { title: 'People', key: 'people', align: 'right', render: (_, r) => r.people },
          { key: 'actions', title: <span className="ss-sr-only">Actions</span>, width: 56, render: (_, r) => (r.retired ? null : <Dropdown trigger={['click']} menu={{ items: [{ key: 'copy', label: 'Copy', onClick: () => navigate(`/setup/roles/new?from=${r.id}`) }] }}><Button type="text" icon={<Icon name="more" />} aria-label={`Actions for ${r.name}`} /></Dropdown>) },
        ]} /></section>
      </>}
    </Page>
  );
}

export function RolesSetup() { return <Routes><Route index element={<Roles />} /><Route path="new" element={<RolePage key="new" />} /><Route path=":id" element={<RolePage />} /></Routes>; }
