// Admin › Teams. Follows Google Admin groups and Salesforce public groups: each team with its lead and its people.
// Who is on a team is set on the person's staff record, under Access.
import { DeleteOutlined, PlusOutlined } from '@ant-design/icons';
import { App, Button, Card, Form, Input, Modal, Select, Space, Typography } from 'antd';
import { useState } from 'react';
import { Link } from 'react-router';
import { api, ApiError } from '../../lib/api';
import { useMeta } from '../../lib/meta';
import { DataTable } from '../../platform/DataTable';

interface Team { id: string; name: string; lead_user_id: string | null }

export function TeamsSetup() {
  const { meta, refresh } = useMeta();
  const { message, modal } = App.useApp();
  const [editing, setEditing] = useState<Team | 'new' | null>(null);
  const [busy, setBusy] = useState(false);
  const [form] = Form.useForm<{ name: string; leadUserId?: string }>();
  const problem = (e: unknown) => void message.error(e instanceof ApiError ? e.message : 'Something went wrong.');
  const people = meta.people.filter((p) => p.status !== 'deactivated');
  const save = async (values: { name: string; leadUserId?: string }) => {
    setBusy(true);
    try {
      const json = { name: values.name.trim(), leadUserId: values.leadUserId ?? null };
      if (editing === 'new') await api('/api/setup/teams', { json }); else if (editing) await api(`/api/setup/teams/${editing.id}`, { method: 'PATCH', json });
      setEditing(null);
      await refresh();
      void message.success('Team saved');
    } catch (e) { problem(e); } finally { setBusy(false); }
  };
  const remove = (team: Team) => modal.confirm({
    title: `Delete team “${team.name}”?`, content: 'People on the team stay, but are no longer on a team.', okText: 'Delete', okButtonProps: { danger: true },
    onOk: async () => { try { await api(`/api/setup/teams/${team.id}`, { method: 'DELETE' }); await refresh(); void message.success('Team deleted'); } catch (e) { problem(e); } },
  });
  return (
    <div className="ss-page">
      <header className="ss-page-head">
        <Typography.Title level={3} className="ss-page-title">Teams</Typography.Title>
        <Button type="primary" icon={<PlusOutlined />} onClick={() => setEditing('new')}>Add team</Button>
      </header>
      <Card>
        <DataTable<Team> opens={{ run: (t) => setEditing(t) }} rowKey="id" dataSource={meta.teams as Team[]} pagination={false} locale={{ emptyText: 'No teams' }} scroll={{ x: 'max-content' }}
          columns={[
            { title: 'Team', dataIndex: 'name', sorter: (a, b) => a.name.localeCompare(b.name) },
            { title: 'Team lead', key: 'lead', render: (_, t) => (t.lead_user_id ? <Link to={`/workforce/staff/${t.lead_user_id}`}>{meta.people.find((p) => p.id === t.lead_user_id)?.name}</Link> : '') },
            { title: 'People', key: 'people', render: (_, t) => <Space wrap size={[8, 0]}>{people.filter((p) => p.team_id === t.id).map((p) => <Link key={p.id} to={`/workforce/staff/${p.id}?tab=access`}>{p.name}</Link>)}</Space> },
            { title: 'Actions', key: 'actions', render: (_, t) => <Space><Button size="small" onClick={() => setEditing(t)}>Edit</Button><Button size="small" danger icon={<DeleteOutlined />} aria-label={`Delete team ${t.name}`} onClick={() => remove(t)} /></Space> },
          ]} />
      </Card>
      <Modal open={Boolean(editing)} title={editing === 'new' ? 'Add team' : 'Edit team'} okText="Save" confirmLoading={busy} onCancel={() => setEditing(null)} onOk={() => form.submit()} destroyOnHidden>
        <Form form={form} key={editing === 'new' ? 'new' : editing?.id} layout="vertical" preserve={false} initialValues={editing && editing !== 'new' ? { name: editing.name, leadUserId: editing.lead_user_id ?? undefined } : {}} onFinish={(v) => void save(v)}>
          <Form.Item name="name" label="Team name" rules={[{ required: true, whitespace: true, message: 'Team name is required.' }]}><Input maxLength={80} autoFocus /></Form.Item>
          <Form.Item name="leadUserId" label="Team lead"><Select allowClear showSearch={{ optionFilterProp: 'label' }} options={people.map((p) => ({ value: p.id, label: p.name }))} /></Form.Item>
        </Form>
      </Modal>
    </div>
  );
}
