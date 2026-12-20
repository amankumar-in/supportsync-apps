// Admin › Security: the agency's password and session policy, whether two-step verification is required,
// who has it on, the sign-in history of every attempt, and signing a person out everywhere or resetting
// their two-step verification.
import { LogoutOutlined, ReloadOutlined, SafetyCertificateOutlined } from '@ant-design/icons';
import { useQuery } from '@tanstack/react-query';
import { Alert, App, Button, Card, Form, InputNumber, Radio, Result, Select, Skeleton, Space, Table, Tabs, Tag, Tooltip, Typography } from 'antd';
import { useState } from 'react';
import { api } from '../../lib/api';
import { phoneCells } from '../../lib/phoneTable';
import { useMeta } from '../../lib/meta';
import '../../styles/security.css';

interface Policy { minPasswordLength: number; idleMinutes: number; maxHours: number; requireTwoStep: 'off' | 'admins' | 'everyone' }
interface Person { id: string; two_factor_enabled: boolean | null; sessions: number; last_sign_in: string | null }
interface SignIn { id: string; at: string; email: string | null; user_id: string | null; user_name: string | null; outcome: 'success' | 'failed' | 'second_step'; method: string; ip: string | null; user_agent: string | null }

const device = (ua: string | null) => {
  if (!ua) return '—';
  const browser = /Edg\//.test(ua) ? 'Edge' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Mac OS X/.test(ua) ? 'macOS' : /Windows/.test(ua) ? 'Windows' : /Linux/.test(ua) ? 'Linux' : '';
  return os ? `${browser} on ${os}` : browser;
};

export function AdminSecurityPage() {
  const { can } = useMeta();
  if (!can('setup.customize') && !can('setup.users')) return <div className="ss-page"><Result status="403" title="Security settings are for administrators" /></div>;
  return (
    <div className="ss-page">
      <header className="ss-page-head">
        <div>
          <Typography.Title level={3} className="ss-page-title">Security</Typography.Title>
          <Typography.Text type="secondary">Password and session policy, two-step verification and sign-in history.</Typography.Text>
        </div>
      </header>
      <Tabs items={[
        { key: 'policy', label: 'Policy', children: <PolicyTab /> },
        { key: 'people', label: 'Users', children: <PeopleTab /> },
        { key: 'history', label: 'Sign-in history', children: <HistoryTab /> },
      ]} />
    </div>
  );
}

function PolicyTab() {
  const { message } = App.useApp();
  const { data, isPending, refetch } = useQuery({ queryKey: ['admin', 'security'], queryFn: () => api<{ policy: Policy; defaults: Policy; people: Person[]; canEdit: boolean }>('/api/admin/security') });
  const [saving, setSaving] = useState(false);
  if (isPending || !data) return <Skeleton active />;
  const on = data.people.filter((p) => p.two_factor_enabled).length;
  const save = async (values: Policy) => {
    setSaving(true);
    try { await api('/api/admin/security', { method: 'PUT', json: values }); await refetch(); void message.success('Security policy saved'); }
    catch (e) { void message.error(e instanceof Error ? e.message : 'Could not save.'); } finally { setSaving(false); }
  };
  return (
    <Card className="sec-policy">
      <Form layout="vertical" initialValues={data.policy} onFinish={(v) => void save(v)} disabled={!data.canEdit}>
        <Form.Item name="requireTwoStep" label="Require two-step verification" extra={`${on} of ${data.people.length} active users have it on. People who must use it and have not set it up can only reach the setup screen until they do.`}>
          <Radio.Group optionType="button" buttonStyle="solid" options={[{ value: 'off', label: 'Optional' }, { value: 'admins', label: 'Administrators' }, { value: 'everyone', label: 'Everyone' }]} />
        </Form.Item>
        <Form.Item name="minPasswordLength" label="Minimum password length" extra="12 characters at least; applies at the next password change.">
          <InputNumber min={12} max={64} className="sec-number" suffix="characters" />
        </Form.Item>
        <Form.Item name="idleMinutes" label="Sign out after inactivity" extra="HIPAA automatic logoff. 30 minutes at most; shorter is stricter.">
          <InputNumber min={5} max={30} className="sec-number" suffix="minutes" />
        </Form.Item>
        <Form.Item name="maxHours" label="Session length limit" extra="Every session ends this long after sign-in, however busy it is. 12 hours at most.">
          <InputNumber min={1} max={12} className="sec-number" suffix="hours" />
        </Form.Item>
        {data.canEdit && <Button type="primary" htmlType="submit" loading={saving}>Save policy</Button>}
      </Form>
    </Card>
  );
}

function PeopleTab() {
  const { meta, can } = useMeta();
  const { message, modal } = App.useApp();
  const { data, isPending, refetch } = useQuery({ queryKey: ['admin', 'security'], queryFn: () => api<{ policy: Policy; people: Person[] }>('/api/admin/security') });
  if (isPending || !data) return <Skeleton active />;
  const byId = new Map(data.people.map((p) => [p.id, p]));
  const rows = meta.people.filter((p) => p.status === 'active' && byId.has(p.id)).map((p) => ({ ...p, ...byId.get(p.id)! }));
  const when = (iso: string | null) => (iso ? new Intl.DateTimeFormat('en-US', { timeZone: meta.agency.timezone, month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(iso)) : 'Never');
  const signOut = (p: typeof rows[number]) => modal.confirm({ title: `Sign ${p.name} out everywhere?`, content: 'Every device they are signed in on is signed out now.', okText: 'Sign out', okButtonProps: { danger: true },
    onOk: async () => { const r = await api<{ ended: number }>(`/api/admin/users/${p.id}/sign-out`, { json: {} }); void message.success(`${r.ended} ${r.ended === 1 ? 'session' : 'sessions'} ended`); void refetch(); } });
  const reset = (p: typeof rows[number]) => modal.confirm({ title: `Reset two-step verification for ${p.name}?`, content: 'Their authenticator app and backup codes stop working, they are signed out, and they set it up again after signing in. Use this when someone loses their phone.', okText: 'Reset', okButtonProps: { danger: true },
    onOk: async () => { await api(`/api/admin/users/${p.id}/reset-two-step`, { json: {} }); void message.success('Two-step verification reset'); void refetch(); } });
  return (
    <div className="ss-list ss-list-embedded">
      <Table rowKey="id" dataSource={rows} pagination={false} columns={phoneCells<typeof rows[number]>([
        { title: 'User', key: 'n', render: (_, p) => <span>{p.name}<Typography.Text type="secondary"> · {p.email}</Typography.Text></span> },
        { title: 'Two-step verification', key: 't', render: (_, p) => (p.two_factor_enabled ? <Tag color="green" icon={<SafetyCertificateOutlined />}>On</Tag> : <Tag>Off</Tag>) },
        { title: 'Active sessions', dataIndex: 'sessions' },
        { title: 'Last sign-in', key: 'l', render: (_, p) => when(p.last_sign_in) },
        { title: '', key: 'a', render: (_, p) => can('setup.users') ? (
          <Space size={4}>
            <Tooltip title="End every session"><Button size="small" icon={<LogoutOutlined />} onClick={() => signOut(p)} disabled={!p.sessions}>Sign out</Button></Tooltip>
            {p.two_factor_enabled && <Button size="small" danger onClick={() => reset(p)}>Reset two-step</Button>}
          </Space>
        ) : null },
      ])} />
    </div>
  );
}

function HistoryTab() {
  const { meta } = useMeta();
  const [outcome, setOutcome] = useState<string | undefined>();
  const [userId, setUserId] = useState<string | undefined>();
  const { data, isPending, error, refetch, isFetching } = useQuery({ queryKey: ['admin', 'sign-ins', outcome, userId], queryFn: () => api<{ events: SignIn[] }>(`/api/admin/sign-ins?${new URLSearchParams({ ...(outcome ? { outcome } : {}), ...(userId ? { userId } : {}) })}`) });
  const when = (iso: string) => new Intl.DateTimeFormat('en-US', { timeZone: meta.agency.timezone, month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit' }).format(new Date(iso));
  return (
    <div className="cl-stack">
      <Space wrap>
        <Select allowClear placeholder="Any outcome" value={outcome} onChange={setOutcome} options={[{ value: 'success', label: 'Signed in' }, { value: 'failed', label: 'Failed' }, { value: 'second_step', label: 'Waiting for code' }]} aria-label="Outcome" className="tk-filter" />
        <Select allowClear showSearch={{ optionFilterProp: 'label' }} placeholder="Any user" value={userId} onChange={setUserId} options={meta.people.map((p) => ({ value: p.id, label: p.name }))} aria-label="User" className="tk-filter" />
        <Tooltip title="Refresh"><Button icon={<ReloadOutlined />} aria-label="Refresh" onClick={() => void refetch()} loading={isFetching} /></Tooltip>
      </Space>
      {error ? <Alert type="error" showIcon title="Sign-in history could not be loaded." /> : (
        <div className="ss-list ss-list-embedded">
          <Table rowKey="id" loading={isPending} dataSource={data?.events ?? []} pagination={{ pageSize: 50, hideOnSinglePage: true }} columns={phoneCells<SignIn>([
            { title: 'When', key: 'w', render: (_, e) => when(e.at) },
            { title: 'User', key: 'u', render: (_, e) => e.user_name ?? e.email ?? '—' },
            { title: 'Outcome', key: 'o', render: (_, e) => (e.outcome === 'success' ? <Tag color="green">Signed in</Tag> : e.outcome === 'failed' ? <Tag color="red">Failed</Tag> : <Tag color="gold">Waiting for code</Tag>) },
            { title: 'Method', key: 'm', render: (_, e) => ({ password: 'Password', authenticator: 'Authenticator code', backup_code: 'Backup code' }[e.method] ?? e.method) },
            { title: 'Address', dataIndex: 'ip' },
            { title: 'Device', key: 'd', render: (_, e) => device(e.user_agent) },
          ])} />
        </div>
      )}
    </div>
  );
}
