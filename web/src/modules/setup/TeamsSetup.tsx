// Admin, Teams: each team with its lead and its people. Precedent: the group page of the leading office suite's admin console.
import { App, Button, Dropdown, Form, Input } from 'antd';
import { useState } from 'react';
import { api } from '../../lib/api';
import { count } from '../../lib/format';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';
import { UserInput } from '../../platform/FieldInput';
import { Icon } from '../../ui/Icon';
import { Head, Nothing, Page } from '../../ui/Page';
import { FormPanel } from '../programs/FormPanel';

interface Team { id: string; name: string; description?: string | null; lead_user_id: string | null }

export function TeamsSetup() {
  const { meta, refresh, personName } = useMeta(); const { message, modal } = App.useApp(); const [open, setOpen] = useState<Team | 'new' | null>(null); const [search, setSearch] = useState(''); const team = open === 'new' ? null : open;
  const people = (id: string) => meta.people.filter((p) => p.team_id === id && p.status !== 'deactivated'); const term = search.trim().toLowerCase(); const teams = [...meta.teams as Team[]].sort((a, b) => a.name.localeCompare(b.name)); const rows = teams.filter((t) => !term || `${t.name} ${t.lead_user_id ? personName(t.lead_user_id) : ''} ${people(t.id).map((p) => p.name).join(' ')}`.toLowerCase().includes(term));
  const remove = (t: Team) => modal.confirm({ title: `Delete “${t.name}”?`, content: people(t.id).length ? `${count(people(t.id).length, 'person', 'people')} will have no team. Work that goes to this team goes to nobody.` : 'Work that goes to this team goes to nobody.', okText: 'Delete team', okButtonProps: { danger: true }, onOk: async () => { try { await api(`/api/setup/teams/${t.id}`, { method: 'DELETE' }); await refresh(); message.success('Team deleted'); } catch (e) { message.error(e instanceof Error ? e.message : 'The team could not be deleted. Try again.'); } } });
  return (
    <Page cards parts>
      <Head title="Teams" actions={<Button type="primary" icon={<Icon name="plus" />} onClick={() => setOpen('new')}>New team</Button>} />
      <section className="pg-sheet">{teams.length > 7 && <div className="ss-list-toolbar"><Input allowClear prefix={<Icon name="search" />} className="ss-list-search" placeholder="Search teams or staff" aria-label="Search teams or staff" value={search} onChange={(e) => setSearch(e.target.value)} /></div>}
      <DataTable<Team> className="pg-rows" opens={{ run: setOpen }} rowKey="id" dataSource={rows} pagination={false} cards={['lead', 'people']} locale={{ emptyText: teams.length ? 'No teams found' : <Nothing sign="group" title="No teams" action={<Button onClick={() => setOpen('new')}>New team</Button>}>A team has a lead and its staff. Tasks and records can go to a team.</Nothing> }} columns={[
        { title: 'Team', key: 'name', width: '26%', render: (_, t) => <b>{t.name}</b> },
        { title: 'Team lead', key: 'lead', width: '22%', render: (_, t) => (t.lead_user_id ? personName(t.lead_user_id) : 'None') },
        { title: 'Staff', key: 'people', render: (_, t) => people(t.id).map((p) => p.name).join(', ') || 'Nobody' },
        { key: 'actions', title: <span className="ss-sr-only">Actions</span>, width: 56, render: (_, t) => <Dropdown trigger={['click']} menu={{ items: [{ key: 'delete', label: 'Delete', danger: true, onClick: () => remove(t) }] }}><Button type="text" icon={<Icon name="more" />} aria-label={`Actions for ${t.name}`} /></Dropdown> },
      ]} /></section>
      {open && <FormPanel title={team ? 'Edit team' : 'New team'} ok={team ? 'Save' : 'Create team'} done={team ? 'Team saved' : 'Team created'} onClose={() => setOpen(null)} initial={{ name: team?.name, leadUserId: team?.lead_user_id ?? undefined, people: team ? people(team.id).map((p) => p.id) : [] }} run={async (v) => { await api(team ? `/api/setup/teams/${team.id}` : '/api/setup/teams', { method: team ? 'PATCH' : 'POST', json: { name: v.name.trim(), leadUserId: v.leadUserId ?? null, people: v.people ?? [] } }); await refresh(); }}>
        <Form.Item name="name" label="Name" rules={[{ required: true, whitespace: true, message: 'Name is required.' }]}><Input maxLength={80} /></Form.Item>
        <Form.Item name="leadUserId" label="Team lead"><UserInput /></Form.Item>
        <Form.Item name="people" label="Staff" extra="Adding someone removes them from their current team."><UserInput multiple /></Form.Item>
      </FormPanel>}
    </Page>
  );
}
