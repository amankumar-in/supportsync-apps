import { CopyOutlined, DeleteOutlined, KeyOutlined, PlusOutlined, StopOutlined, UserAddOutlined } from '@ant-design/icons';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { App, Button, Card, Drawer, Form, Input, Modal, Select, Space, Table, Tabs, Tag, Tooltip, Typography } from 'antd';
import { useState } from 'react';
import { api } from '../../lib/api';
import { formatDate, fromNow } from '../../lib/format';
import { useMeta } from '../../lib/meta';

interface UserRow { id: string; user_id: string; name: string; email: string; status: string; title: string | null; credentials: string | null; npi: string | null; phone: string | null; role_id: string; role_name: string; team_id: string | null; team_name: string | null; supervisor_user_id: string | null; supervisor_name: string | null; staff_classification: string | null; last_active: string | null }
interface Invitation { id: string; email: string; name: string; role_name: string; token: string; expires_at: string }
interface Role { id: string; name: string }

export function UsersSetup() {
  const { meta, refresh, can } = useMeta();
  const { message, modal } = App.useApp();
  const client = useQueryClient();
  const { data, isLoading } = useQuery({ queryKey: ['setup-users'], queryFn: () => api<{ users: UserRow[]; invitations: Invitation[] }>('/api/setup/users') });
  const roles = useQuery({ queryKey: ['setup-roles'], queryFn: () => api<{ roles: Role[] }>('/api/setup/roles') });
  const [inviteOpen, setInviteOpen] = useState(false);
  const [editing, setEditing] = useState<UserRow | null>(null);
  const [teamOpen, setTeamOpen] = useState(false);
  const [form] = Form.useForm();
  const reload = async () => { await client.invalidateQueries({ queryKey: ['setup-users'] }); await refresh(); };
  const inviteLink = (token: string) => `${location.origin}/invite/${token}`;
  const copy = async (token: string) => { await navigator.clipboard.writeText(inviteLink(token)); message.success('Invitation link copied. Send it to the person.'); };

  const invite = async (values: { name: string; email: string; roleId: string }) => {
    try {
      const created = await api<{ token: string }>('/api/setup/invitations', { json: values });
      setInviteOpen(false);
      await reload();
      modal.success({ title: 'Invitation created', content: <><Typography.Paragraph>Send this link to {values.name}. It works for 7 days.</Typography.Paragraph><Typography.Paragraph copyable code>{inviteLink(created.token)}</Typography.Paragraph></> });
    } catch (e) { message.error(e instanceof Error ? e.message : 'Could not invite.'); }
  };
  const saveUser = async (values: Record<string, unknown>) => {
    if (!editing) return;
    try {
      await api(`/api/setup/users/${editing.id}`, { method: 'PATCH', json: { roleId: values.roleId, teamId: values.teamId ?? null, supervisorUserId: values.supervisorUserId ?? null, title: values.title || null, credentials: values.credentials || null, npi: values.npi || null, phone: values.phone || null, staffClassification: values.staffClassification ?? null } });
      message.success('Saved');
      setEditing(null);
      await reload();
    } catch (e) { message.error(e instanceof Error ? e.message : 'Could not save.'); }
  };
  const setStatus = (user: UserRow, status: 'active' | 'deactivated') => modal.confirm({
    title: status === 'deactivated' ? `Deactivate ${user.name}?` : `Reactivate ${user.name}?`,
    content: status === 'deactivated' ? 'They are signed out at once and cannot sign in. Their records and history stay.' : 'They will be able to sign in again.',
    okText: status === 'deactivated' ? 'Deactivate' : 'Reactivate', okButtonProps: { danger: status === 'deactivated' },
    onOk: async () => { try { await api(`/api/setup/users/${user.id}`, { method: 'PATCH', json: { status } }); await reload(); } catch (e) { message.error(e instanceof Error ? e.message : 'Could not change.'); } },
  });
  const sendReset = (user: UserRow) => modal.confirm({
    title: `Send ${user.name} a password reset link?`,
    content: `An email goes to ${user.email} with a link that works once, for 30 minutes. They choose the new password themselves; you never see it. They are also signed out everywhere now.`,
    okText: 'Send link',
    onOk: async () => { try { await api(`/api/setup/users/${user.id}/reset-password`, { json: { signOutEverywhere: true } }); message.success(`Reset link sent to ${user.email}`); } catch (e) { message.error(e instanceof Error ? e.message : 'Could not send the link.'); } },
  });
  const addTeam = async (values: { name: string; leadUserId?: string }) => { await api('/api/setup/teams', { json: values }); setTeamOpen(false); await refresh(); message.success('Team added'); };
  const removeTeam = (id: string, name: string) => modal.confirm({ title: `Delete the team “${name}”?`, content: 'People in it stay; they just no longer belong to a team.', okText: 'Delete', okButtonProps: { danger: true }, onOk: async () => { await api(`/api/setup/teams/${id}`, { method: 'DELETE' }); await reload(); } });

  return (
    <div className="ss-page">
      <header className="ss-page-head">
        <div><Typography.Title level={3} className="ss-page-title">Users and teams</Typography.Title><Typography.Text type="secondary">Who can sign in, what role they have, and who supervises whom.</Typography.Text></div>
        <Space><Button icon={<PlusOutlined />} onClick={() => setTeamOpen(true)}>Add team</Button><Button type="primary" icon={<UserAddOutlined />} onClick={() => setInviteOpen(true)}>Invite a person</Button></Space>
      </header>
      <Card>
        <Tabs items={[
          { key: 'users', label: `People (${data?.users.length ?? 0})`, children: (
            <Table<UserRow> rowKey="id" loading={isLoading} dataSource={data?.users ?? []} scroll={{ x: 'max-content' }} pagination={{ pageSize: 25, hideOnSinglePage: true }}
              columns={[
                { title: 'Name', dataIndex: 'name', sorter: (a, b) => a.name.localeCompare(b.name), render: (name: string, row) => <><Typography.Text strong>{name}</Typography.Text>{row.credentials ? `, ${row.credentials}` : ''}<br /><Typography.Text type="secondary">{row.email}</Typography.Text></> },
                { title: 'Role', dataIndex: 'role_name', filters: [...new Set((data?.users ?? []).map((u) => u.role_name))].map((r) => ({ text: r, value: r })), onFilter: (value, row) => row.role_name === value },
                { title: 'Job title', dataIndex: 'title' },
                { title: 'Team', dataIndex: 'team_name' },
                { title: 'Supervisor', dataIndex: 'supervisor_name' },
                { title: 'Staff type', dataIndex: 'staff_classification', render: (v: string | null) => (v === 'clinical' ? 'Clinical' : v === 'non_clinical' ? 'Non-clinical' : <span className="ss-empty">Not set</span>) },
                { title: 'Status', dataIndex: 'status', render: (s: string) => <Tag color={s === 'active' ? 'green' : 'default'}>{s === 'active' ? 'Active' : 'Deactivated'}</Tag> },
                { title: 'Last active', dataIndex: 'last_active', render: (v: string | null) => (v ? fromNow(v) : <span className="ss-empty">Never</span>) },
                { title: '', key: 'actions', fixed: 'right', render: (_, row) => (
                  <Space>
                    <Button size="small" onClick={() => { setEditing(row); form.setFieldsValue({ roleId: row.role_id, teamId: row.team_id, supervisorUserId: row.supervisor_user_id, title: row.title, credentials: row.credentials, npi: row.npi, phone: row.phone, staffClassification: row.staff_classification }); }}>Edit</Button>
                    {row.status === 'active' && <Tooltip title="Send a password reset link"><Button size="small" icon={<KeyOutlined />} aria-label={`Send ${row.name} a password reset link`} onClick={() => sendReset(row)} /></Tooltip>}
                    {row.user_id !== meta.user.id && (row.status === 'active'
                      ? <Tooltip title="Deactivate"><Button size="small" danger icon={<StopOutlined />} aria-label={`Deactivate ${row.name}`} onClick={() => setStatus(row, 'deactivated')} /></Tooltip>
                      : <Button size="small" onClick={() => setStatus(row, 'active')}>Reactivate</Button>)}
                  </Space>
                ) },
              ]}
            />
          ) },
          { key: 'invites', label: `Invitations waiting (${data?.invitations.length ?? 0})`, children: (
            <Table<Invitation> rowKey="id" dataSource={data?.invitations ?? []} pagination={false} scroll={{ x: 'max-content' }} locale={{ emptyText: 'No invitations are waiting.' }}
              columns={[
                { title: 'Name', dataIndex: 'name' }, { title: 'Email', dataIndex: 'email' }, { title: 'Role', dataIndex: 'role_name' }, { title: 'Expires', dataIndex: 'expires_at', render: (v: string) => formatDate(v) },
                { title: '', key: 'actions', render: (_, row) => <Space><Button size="small" icon={<CopyOutlined />} onClick={() => void copy(row.token)}>Copy link</Button><Button size="small" danger icon={<DeleteOutlined />} aria-label="Cancel invitation" onClick={async () => { await api(`/api/setup/invitations/${row.id}`, { method: 'DELETE' }); await reload(); }} /></Space> },
              ]}
            />
          ) },
          { key: 'teams', label: `Teams (${meta.teams.length})`, children: (
            <Table rowKey="id" dataSource={meta.teams} pagination={false} locale={{ emptyText: 'No teams yet. Teams let a role see only its own team’s records.' }}
              columns={[
                { title: 'Team', dataIndex: 'name' },
                { title: 'Team lead', dataIndex: 'lead_user_id', render: (id: string | null) => meta.people.find((p) => p.id === id)?.name ?? <span className="ss-empty">—</span> },
                { title: 'People', render: (_, team) => meta.people.filter((p) => p.team_id === team.id).length },
                { title: '', render: (_, team) => <Button size="small" danger icon={<DeleteOutlined />} aria-label={`Delete team ${team.name}`} onClick={() => removeTeam(team.id, team.name)} /> },
              ]}
            />
          ) },
        ]} />
      </Card>

      <Modal title="Invite a person" open={inviteOpen} onCancel={() => setInviteOpen(false)} footer={null} destroyOnHidden>
        <Form layout="vertical" onFinish={(v) => void invite(v)}>
          <Form.Item name="name" label="Full name" rules={[{ required: true, message: 'Enter their name.' }]}><Input maxLength={120} autoFocus /></Form.Item>
          <Form.Item name="email" label="Work email" rules={[{ required: true, message: 'Enter their email.' }, { type: 'email', message: 'Enter a valid email address.' }]}><Input inputMode="email" /></Form.Item>
          <Form.Item name="roleId" label="Role" rules={[{ required: true, message: 'Choose a role.' }]}><Select options={(roles.data?.roles ?? []).map((r) => ({ value: r.id, label: r.name }))} placeholder="Choose a role" /></Form.Item>
          <Typography.Paragraph type="secondary">You will get a link to send to them. They choose their own password.</Typography.Paragraph>
          <div className="ss-modal-actions"><Button onClick={() => setInviteOpen(false)}>Cancel</Button><Button type="primary" htmlType="submit">Create invitation</Button></div>
        </Form>
      </Modal>
      <Modal title="Add team" open={teamOpen} onCancel={() => setTeamOpen(false)} footer={null} destroyOnHidden>
        <Form layout="vertical" onFinish={(v) => void addTeam(v)}>
          <Form.Item name="name" label="Team name" rules={[{ required: true, message: 'Enter a name.' }]}><Input maxLength={80} autoFocus /></Form.Item>
          <Form.Item name="leadUserId" label="Team lead"><Select allowClear showSearch={{ optionFilterProp: 'label' }} options={meta.people.map((p) => ({ value: p.id, label: p.name }))} /></Form.Item>
          <div className="ss-modal-actions"><Button onClick={() => setTeamOpen(false)}>Cancel</Button><Button type="primary" htmlType="submit">Add team</Button></div>
        </Form>
      </Modal>
      <Drawer title={editing ? `Edit ${editing.name}` : ''} open={Boolean(editing)} onClose={() => setEditing(null)} size="default" extra={<Button type="primary" onClick={() => form.submit()}>Save</Button>}>
        <Form form={form} layout="vertical" onFinish={(v) => void saveUser(v)}>
          <Form.Item name="roleId" label="Role" rules={[{ required: true }]} extra={can('setup.roles') ? undefined : 'Only people who manage roles can change this.'}><Select disabled={!can('setup.roles')} options={(roles.data?.roles ?? []).map((r) => ({ value: r.id, label: r.name }))} /></Form.Item>
          <Form.Item name="title" label="Job title"><Input maxLength={120} /></Form.Item>
          <Form.Item name="credentials" label="Credentials" extra="Shown next to their name on signed notes, for example LCSW."><Input maxLength={120} /></Form.Item>
          <Form.Item name="staffClassification" label="Staff type for billing" tooltip="Decides which billing code applies to their services (clinical or non-clinical)."><Select allowClear options={[{ value: 'clinical', label: 'Clinical' }, { value: 'non_clinical', label: 'Non-clinical' }]} /></Form.Item>
          <Form.Item name="npi" label="Individual NPI" rules={[{ pattern: /^\d{10}$/, message: 'Enter a 10-digit NPI.' }]}><Input maxLength={10} inputMode="numeric" /></Form.Item>
          <Form.Item name="phone" label="Work phone"><Input maxLength={30} inputMode="tel" /></Form.Item>
          <Form.Item name="teamId" label="Team"><Select allowClear options={meta.teams.map((t) => ({ value: t.id, label: t.name }))} /></Form.Item>
          <Form.Item name="supervisorUserId" label="Supervisor"><Select allowClear showSearch={{ optionFilterProp: 'label' }} options={meta.people.filter((p) => p.id !== editing?.user_id).map((p) => ({ value: p.id, label: p.name }))} /></Form.Item>
        </Form>
      </Drawer>
    </div>
  );
}
